import asyncio
import json
import logging
import os
import re
import signal
import tempfile
from datetime import datetime, timezone

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .database import async_session
from .models import BenchmarkRun, BenchmarkResult

logger = logging.getLogger("llama_benchy.runner")

# Track running processes for cancellation
_running_processes: dict[str, asyncio.subprocess.Process] = {}
# SSE subscribers per benchmark run
_subscribers: dict[str, list[asyncio.Queue]] = {}
# Log buffers per benchmark run (for raw output pane)
_log_buffers: dict[str, list[str]] = {}
_LOG_BUFFER_MAX = 10_000

# Patterns to detect test and individual run progress lines from llama-benchy stdout
_TEST_LINE_RE = re.compile(
    r"^\s*Running test: pp=(?P<pp>\d+), tg=(?P<tg>\d+), "
    r"depth=(?P<depth>\d+), concurrency=(?P<concurrency>\d+)"
)
_RUN_LINE_RE = re.compile(r'^\s*Run \d+/\d+')
_RESULTS_OUTPUT_RE = re.compile(r"^\s*(Saving results|Printing results)")

ResultTimingKey = tuple[int, int, int, int, bool]
ResultTimings = dict[ResultTimingKey, dict[str, datetime]]


def _result_timing_key(
    concurrency: int,
    context_size: int,
    prompt_size: int,
    response_size: int,
    is_context_prefill_phase: bool,
) -> ResultTimingKey:
    return (
        concurrency,
        context_size,
        prompt_size,
        response_size,
        is_context_prefill_phase,
    )


def _parse_datetime(value):
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def subscribe(run_id: str) -> asyncio.Queue:
    if run_id not in _subscribers:
        _subscribers[run_id] = []
    q: asyncio.Queue = asyncio.Queue()
    _subscribers[run_id].append(q)
    logger.debug("Subscriber added for run %s (total=%d)", run_id, len(_subscribers[run_id]))
    return q


def unsubscribe(run_id: str, q: asyncio.Queue):
    if run_id in _subscribers:
        _subscribers[run_id] = [s for s in _subscribers[run_id] if s is not q]
        logger.debug("Subscriber removed for run %s (remaining=%d)", run_id, len(_subscribers.get(run_id, [])))
        if not _subscribers[run_id]:
            del _subscribers[run_id]


async def _broadcast(run_id: str, event: dict):
    subs = _subscribers.get(run_id, [])
    if event.get("type") != "log":
        logger.debug("Broadcasting %s to %d subscribers for run %s", event.get("type"), len(subs), run_id)
    for q in subs:
        await q.put(event)


def _build_llama_benchy_command(config: dict, output_path: str) -> list[str]:
    cmd = ["uvx", "llama-benchy"]
    cmd.extend(["--base-url", config["base_url"]])
    cmd.extend(["--model", config["model"]])

    if config.get("pp"):
        cmd.append("--pp")
        cmd.extend(str(v) for v in config["pp"])
    if config.get("tg"):
        cmd.append("--tg")
        cmd.extend(str(v) for v in config["tg"])
    if config.get("depth"):
        cmd.append("--depth")
        cmd.extend(str(v) for v in config["depth"])
    if config.get("runs"):
        cmd.extend(["--runs", str(config["runs"])])
    if config.get("concurrency"):
        cmd.append("--concurrency")
        cmd.extend(str(v) for v in config["concurrency"])
    if config.get("latency_mode"):
        cmd.extend(["--latency-mode", config["latency_mode"]])
    if config.get("enable_prefix_caching"):
        cmd.append("--enable-prefix-caching")
    if config.get("no_cache"):
        cmd.append("--no-cache")
    if config.get("api_key"):
        cmd.extend(["--api-key", config["api_key"]])

    cmd.extend(["--format", "json"])
    cmd.extend(["--save-result", output_path])
    cmd.append("--save-all-throughput-timeseries")

    return cmd


def _extend_optional_value(cmd: list[str], flag: str, value):
    if value is not None and value != "":
        cmd.extend([flag, str(value)])


def _build_tool_eval_bench_command(config: dict, output_path: str) -> list[str]:
    cmd = ["tool-eval-bench"]
    cmd.extend(["--base-url", config["base_url"]])
    cmd.extend(["--model", config["model"]])
    cmd.extend(["--backend", config.get("tool_eval_backend") or "vllm"])
    cmd.extend(["--json-file", output_path])
    cmd.append("--no-live")

    if config.get("api_key"):
        cmd.extend(["--api-key", config["api_key"]])
    scenarios = config.get("tool_eval_scenarios") or []
    categories = config.get("tool_eval_categories") or []
    if config.get("tool_eval_short", True) and not scenarios and not categories:
        cmd.append("--short")
    if config.get("tool_eval_hardmode"):
        cmd.append("--hardmode")
    if config.get("tool_eval_perf"):
        cmd.append("--perf")
    if config.get("tool_eval_no_warmup"):
        cmd.append("--no-warmup")

    if scenarios:
        cmd.append("--scenarios")
        cmd.extend(str(v) for v in scenarios)

    if categories:
        cmd.append("--categories")
        cmd.extend(str(v).upper() for v in categories)

    _extend_optional_value(cmd, "--trials", config.get("tool_eval_trials"))
    _extend_optional_value(cmd, "--parallel", config.get("tool_eval_parallel"))
    _extend_optional_value(cmd, "--timeout", config.get("tool_eval_timeout"))
    _extend_optional_value(cmd, "--max-turns", config.get("tool_eval_max_turns"))
    _extend_optional_value(cmd, "--seed", config.get("tool_eval_seed"))
    _extend_optional_value(cmd, "--temperature", config.get("tool_eval_temperature"))

    return cmd


def _build_command(config: dict, output_path: str) -> list[str]:
    if config.get("benchmark_type") == "tool_eval_bench":
        return _build_tool_eval_bench_command(config, output_path)
    return _build_llama_benchy_command(config, output_path)


def _server_root_url(base_url: str) -> str:
    root = base_url.rstrip("/")
    if root.endswith("/v1"):
        return root[:-3]
    return root


async def _enrich_tool_eval_result(raw_result: dict, config: dict) -> dict:
    metadata = raw_result.setdefault("metadata", {})
    if not isinstance(metadata, dict):
        metadata = {}
        raw_result["metadata"] = metadata

    if metadata.get("engine_name") and metadata.get("engine_version"):
        return raw_result

    base_url = config.get("base_url")
    if not base_url:
        return raw_result

    headers = {}
    if config.get("api_key"):
        headers["Authorization"] = f"Bearer {config['api_key']}"

    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.get(f"{_server_root_url(str(base_url))}/version", headers=headers)
            response.raise_for_status()
            data = response.json()
    except Exception as exc:
        logger.debug("Tool-eval engine enrichment failed for %s: %s", base_url, exc)
        return raw_result

    version = data.get("version") if isinstance(data, dict) else None
    if version:
        metadata.setdefault("engine_name", "vLLM")
        metadata.setdefault("engine_version", version)
    return raw_result


def _count_total_tests(config: dict) -> int:
    if config.get("benchmark_type") == "tool_eval_bench":
        scenarios = config.get("tool_eval_scenarios") or []
        if scenarios:
            base_count = len(scenarios)
        elif config.get("tool_eval_categories"):
            # Category sizes can change upstream; use a conservative visible total until JSONL reports.
            base_count = 0
        elif config.get("tool_eval_short", True):
            base_count = 15
        else:
            base_count = 69
        if config.get("tool_eval_hardmode"):
            base_count += 5
        return max(1, base_count)

    pp = len(config.get("pp", [2048]))
    tg = len(config.get("tg", [128]))
    depth = len(config.get("depth", [0]))
    concurrency = len(config.get("concurrency", [1]))
    runs = config.get("runs", 3)
    # Each combo runs N times; prefix caching adds extra phases per depth > 0
    combos = pp * tg * concurrency
    depth_combos = 0
    for d in config.get("depth", [0]):
        if d > 0 and config.get("enable_prefix_caching"):
            depth_combos += 2  # prefill + generation
        else:
            depth_combos += 1
    return combos * depth_combos * runs


def _parse_results(data: dict, run_id: str, test_timings: ResultTimings | None = None) -> list[BenchmarkResult]:
    results = []
    for b in data.get("benchmarks", []):
        key = _result_timing_key(
            b["concurrency"],
            b["context_size"],
            b["prompt_size"],
            b["response_size"],
            b.get("is_context_prefill_phase", False),
        )
        timing = (test_timings or {}).get(key, {})
        result = BenchmarkResult(
            run_id=run_id,
            started_at=(
                _parse_datetime(b.get("started_at"))
                or _parse_datetime(b.get("start_time"))
                or timing.get("started_at")
            ),
            completed_at=(
                _parse_datetime(b.get("completed_at"))
                or _parse_datetime(b.get("end_time"))
                or timing.get("completed_at")
            ),
            concurrency=b["concurrency"],
            context_size=b["context_size"],
            prompt_size=b["prompt_size"],
            response_size=b["response_size"],
            is_context_prefill_phase=b.get("is_context_prefill_phase", False),
        )
        for metric in ["pp_throughput", "tg_throughput", "peak_throughput", "ttfr", "est_ppt", "e2e_ttft"]:
            val = b.get(metric)
            if val and isinstance(val, dict):
                setattr(result, f"{metric}_mean", val.get("mean"))
                setattr(result, f"{metric}_std", val.get("std"))

        # Store raw per-iteration values
        raw = {}
        for metric in ["pp_throughput", "tg_throughput", "peak_throughput", "ttfr", "est_ppt", "e2e_ttft"]:
            val = b.get(metric)
            if val and isinstance(val, dict) and "values" in val:
                raw[metric] = val["values"]
        result.raw_values = raw

        # Store timeseries if available
        ts = b.get("requests_throughput_over_time") or b.get("throughput_over_time")
        if ts:
            result.timeseries = ts

        results.append(result)
    return results


async def _handle_tool_eval_progress(run_id: str, text: str):
    try:
        event = json.loads(text)
    except json.JSONDecodeError:
        return

    if not isinstance(event, dict):
        return

    event_name = event.get("event")
    if event_name == "scenario_start":
        current = max(0, int(event.get("index", 1)) - 1)
        total = int(event.get("total") or 0)
        scenario_id = event.get("scenario_id", "scenario")
        phase = f"Running {scenario_id}"
    elif event_name == "scenario_result":
        current = int(event.get("index") or 0)
        total = int(event.get("total") or 0)
        scenario_id = event.get("scenario_id", "scenario")
        status = event.get("status", "done")
        points = event.get("points")
        phase = f"{scenario_id}: {status}" + (f" ({points}/2)" if points is not None else "")
    else:
        return

    async with async_session() as session:
        run = await session.get(BenchmarkRun, run_id)
        if run:
            if total:
                run.progress_total = total
            run.progress_current = min(current, run.progress_total or total or current)
            run.progress_phase = phase[:200]
            await session.commit()

    await _broadcast(run_id, {
        "type": "progress",
        "current": current,
        "total": total,
        "phase": phase[:200],
    })


async def run_benchmark(run_id: str):
    async with async_session() as session:
        run = await session.get(BenchmarkRun, run_id)
        if not run:
            return

        config = run.config
        config["base_url"] = run.base_url
        config["model"] = run.model

        total_tests = _count_total_tests(config)
        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        run.progress_total = total_tests
        run.progress_current = 0
        await session.commit()
        await _broadcast(run_id, {"type": "status", "status": "running", "total": total_tests})

    # Run llama-benchy as subprocess
    output_dir = tempfile.mkdtemp()
    output_path = os.path.join(output_dir, "result.json")
    cmd = _build_command(config, output_path)
    logger.info("Starting subprocess for run %s: %s", run_id, " ".join(cmd))

    timeout_seconds = int(os.getenv("BENCHMARK_TIMEOUT", "14400"))  # 4h default
    logger.debug("Timeout set to %ds for run %s", timeout_seconds, run_id)

    try:
        env = {**os.environ, "PYTHONUNBUFFERED": "1"}
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        _running_processes[run_id] = process

        completed_tests = 0
        _log_buffers[run_id] = []
        current_test: dict[str, int] | None = None
        pending_test_started_at: datetime | None = None
        active_timing_key: ResultTimingKey | None = None
        test_timings: ResultTimings = {}

        logger.debug("Subprocess started: pid=%s for run %s", process.pid, run_id)

        def _append_log(text: str):
            buf = _log_buffers.get(run_id)
            if buf is not None and len(buf) < _LOG_BUFFER_MAX:
                buf.append(text)
            elif buf is not None and len(buf) == _LOG_BUFFER_MAX:
                logger.warning("Log buffer full (%d lines) for run %s, further lines not buffered", _LOG_BUFFER_MAX, run_id)

        def _close_active_timing(at: datetime):
            nonlocal active_timing_key
            if active_timing_key is None:
                return
            test_timings.setdefault(active_timing_key, {})["completed_at"] = at
            active_timing_key = None

        def _start_timing(key: ResultTimingKey, at: datetime):
            nonlocal active_timing_key
            if active_timing_key == key:
                return
            _close_active_timing(at)
            test_timings.setdefault(key, {}).setdefault("started_at", at)
            active_timing_key = key

        async def read_stderr():
            async for line in process.stderr:
                text = line.decode("utf-8", errors="replace").strip()
                if not text:
                    continue
                logger.debug("[stderr][%s] %s", run_id[:8], text[:200])
                _append_log(text)
                await _broadcast(run_id, {"type": "log", "message": text[:500]})
                if config.get("benchmark_type") == "tool_eval_bench":
                    await _handle_tool_eval_progress(run_id, text)

        async def read_stdout():
            nonlocal completed_tests, current_test, pending_test_started_at
            async for line in process.stdout:
                text = line.decode("utf-8", errors="replace").strip()
                if not text:
                    continue
                now = datetime.now(timezone.utc)
                logger.debug("[stdout][%s] %s", run_id[:8], text[:200])
                _append_log(text)
                await _broadcast(run_id, {"type": "log", "message": text[:500]})

                test_match = _TEST_LINE_RE.match(text)
                if test_match:
                    _close_active_timing(now)
                    current_test = {
                        "prompt_size": int(test_match.group("pp")),
                        "response_size": int(test_match.group("tg")),
                        "context_size": int(test_match.group("depth")),
                        "concurrency": int(test_match.group("concurrency")),
                    }
                    pending_test_started_at = now

                if _RESULTS_OUTPUT_RE.match(text):
                    _close_active_timing(now)

                # Detect progress: each "Run X/Y ..." line = 1 completed test
                if _RUN_LINE_RE.match(text):
                    if current_test:
                        is_context_phase = "Context Load" in text
                        key = _result_timing_key(
                            current_test["concurrency"],
                            current_test["context_size"],
                            current_test["prompt_size"],
                            current_test["response_size"],
                            is_context_phase,
                        )
                        _start_timing(key, pending_test_started_at or now)
                        pending_test_started_at = None

                    completed_tests += 1
                    logger.info("Progress: %d/%d for run %s - %s", completed_tests, total_tests, run_id[:8], text[:100])
                    async with async_session() as session:
                        run = await session.get(BenchmarkRun, run_id)
                        if run:
                            run.progress_current = min(completed_tests, total_tests)
                            run.progress_phase = text[:200]
                            await session.commit()
                    await _broadcast(run_id, {
                        "type": "progress",
                        "current": min(completed_tests, total_tests),
                        "total": total_tests,
                        "phase": text[:200],
                    })

        try:
            await asyncio.wait_for(
                asyncio.gather(read_stderr(), read_stdout(), process.wait()),
                timeout=timeout_seconds,
            )
        except asyncio.TimeoutError:
            logger.error("Benchmark timed out after %ds: run %s", timeout_seconds, run_id)
            _close_active_timing(datetime.now(timezone.utc))
            process.kill()
            async with async_session() as session:
                run = await session.get(BenchmarkRun, run_id)
                if run:
                    run.status = "failed"
                    run.error_message = f"Benchmark timed out after {timeout_seconds}s"
                    run.completed_at = datetime.now(timezone.utc)
                    run.log_output = _log_buffers.get(run_id, [])
                    await session.commit()
            await _broadcast(run_id, {"type": "status", "status": "failed", "error": "Timeout"})
            return

        logger.info("Subprocess exited with code %d for run %s", process.returncode, run_id[:8])
        _close_active_timing(datetime.now(timezone.utc))

        if process.returncode != 0:
            stderr_remaining = await process.stderr.read() if process.stderr else b""
            error_msg = stderr_remaining.decode("utf-8", errors="replace")[:1000]
            if not error_msg:
                error_msg = "\n".join(_log_buffers.get(run_id, [])[-20:])[:1000]
            logger.error("Benchmark failed (exit %d) for run %s: %s", process.returncode, run_id[:8], error_msg[:200])
            async with async_session() as session:
                run = await session.get(BenchmarkRun, run_id)
                if run:
                    run.status = "failed"
                    run.error_message = f"Exit code {process.returncode}: {error_msg}"
                    run.completed_at = datetime.now(timezone.utc)
                    run.log_output = _log_buffers.get(run_id, [])
                    await session.commit()
            await _broadcast(run_id, {"type": "status", "status": "failed", "error": error_msg[:200]})
            return

        # Parse results
        if os.path.exists(output_path):
            logger.info("Parsing results from %s for run %s", output_path, run_id[:8])
            with open(output_path) as f:
                raw_result = json.load(f)
            if config.get("benchmark_type") == "tool_eval_bench" and isinstance(raw_result, dict):
                raw_result = await _enrich_tool_eval_result(raw_result, config)

            async with async_session() as session:
                run = await session.get(BenchmarkRun, run_id)
                if run:
                    run.status = "completed"
                    run.completed_at = datetime.now(timezone.utc)
                    run.raw_result = raw_result
                    run.progress_current = run.progress_total
                    run.log_output = _log_buffers.get(run_id, [])
                    results = []
                    if config.get("benchmark_type") != "tool_eval_bench":
                        results = _parse_results(raw_result, run_id, test_timings)
                        session.add_all(results)
                    await session.commit()
                    logger.info("Benchmark completed: run %s, %d results saved", run_id[:8], len(results))
            await _broadcast(run_id, {"type": "status", "status": "completed"})
        else:
            logger.error("No output file at %s for run %s", output_path, run_id[:8])
            async with async_session() as session:
                run = await session.get(BenchmarkRun, run_id)
                if run:
                    run.status = "failed"
                    run.error_message = "No output file generated"
                    run.completed_at = datetime.now(timezone.utc)
                    run.log_output = _log_buffers.get(run_id, [])
                    await session.commit()
            await _broadcast(run_id, {"type": "status", "status": "failed", "error": "No output"})

    except asyncio.CancelledError:
        logger.info("Benchmark cancelled: run %s", run_id[:8])
        if run_id in _running_processes:
            _running_processes[run_id].terminate()
        async with async_session() as session:
            run = await session.get(BenchmarkRun, run_id)
            if run:
                run.status = "cancelled"
                run.completed_at = datetime.now(timezone.utc)
                run.log_output = _log_buffers.get(run_id, [])
                await session.commit()
        await _broadcast(run_id, {"type": "status", "status": "cancelled"})
    finally:
        _running_processes.pop(run_id, None)
        _log_buffers.pop(run_id, None)
        logger.debug("Cleaned up resources for run %s", run_id[:8])


async def cancel_benchmark(run_id: str) -> bool:
    process = _running_processes.get(run_id)
    if process and process.returncode is None:
        process.terminate()
        try:
            await asyncio.wait_for(process.wait(), timeout=10)
        except asyncio.TimeoutError:
            process.kill()
        async with async_session() as session:
            run = await session.get(BenchmarkRun, run_id)
            if run:
                run.status = "cancelled"
                run.completed_at = datetime.now(timezone.utc)
                await session.commit()
        await _broadcast(run_id, {"type": "status", "status": "cancelled"})
        _running_processes.pop(run_id, None)
        return True
    return False
