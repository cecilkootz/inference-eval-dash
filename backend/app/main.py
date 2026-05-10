import asyncio
import hashlib
import json
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import httpx
from fastapi import FastAPI, Depends, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sse_starlette.sse import EventSourceResponse

from .config import get_ai_config, get_log_config
from .database import get_db, init_db

logger = logging.getLogger("llama_benchy")
from .models import BenchmarkRun, BenchmarkResult, CompareAIAnalysis
from .schemas import (
    StartBenchmarkRequest,
    BenchmarkRunResponse,
    BenchmarkRunDetail,
    BenchmarkResultResponse,
    ImportRequest,
)
from .benchmark_runner import (
    run_benchmark,
    cancel_benchmark,
    subscribe,
    unsubscribe,
    _parse_results,
    _log_buffers,
)

# Only allow one benchmark at a time
_benchmark_lock = asyncio.Lock()
_current_task: asyncio.Task | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    log_cfg = get_log_config()
    log_level = getattr(logging, log_cfg["level"].upper(), logging.DEBUG)
    logging.basicConfig(
        level=logging.WARNING,
        format="%(asctime)s %(levelname)-8s [%(name)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    # Only set our app loggers to the configured level
    logging.getLogger("llama_benchy").setLevel(log_level)
    logger.info("Starting llama-benchy UI (log_level=%s)", log_cfg["level"])
    await init_db()
    yield


app = FastAPI(title="llama-benchy UI", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Static routes BEFORE parameterized routes ---

def _compare_selection_key(run_ids: list[str]) -> str:
    return ",".join(sorted({r.strip() for r in run_ids if r.strip()}))


@app.get("/api/benchmarks/compare")
async def compare_benchmarks_endpoint(ids: str, db: AsyncSession = Depends(get_db)):
    run_ids = [id.strip() for id in ids.split(",") if id.strip()]
    if len(run_ids) < 2:
        raise HTTPException(status_code=400, detail="Need at least 2 run IDs")

    runs = []
    for rid in run_ids:
        result = await db.execute(
            select(BenchmarkRun)
            .options(selectinload(BenchmarkRun.results))
            .where(BenchmarkRun.id == rid)
        )
        run = result.scalar_one_or_none()
        if not run:
            raise HTTPException(status_code=404, detail=f"Run {rid} not found")
        runs.append(run)

    selection_key = _compare_selection_key(run_ids)
    cached = await db.get(CompareAIAnalysis, selection_key)
    ai_analysis = cached.explanation if cached else None

    return {
        "runs": [
            {
                "id": run.id,
                "name": run.name,
                "model": run.model,
                "created_at": run.created_at.isoformat() if run.created_at else None,
                "results": [
                    BenchmarkResultResponse.model_validate(r).model_dump()
                    for r in run.results
                ],
            }
            for run in runs
        ],
        "ai_analysis": ai_analysis,
    }


@app.post("/api/benchmarks/import", response_model=BenchmarkRunResponse)
async def import_benchmark(req: ImportRequest, db: AsyncSession = Depends(get_db)):
    data = req.json_data

    run = BenchmarkRun(
        name=req.name or f"{data.get('model', 'unknown')} (imported)",
        model=data.get("model", "unknown"),
        base_url="imported",
        config={
            "latency_mode": data.get("latency_mode"),
            "prefix_caching_enabled": data.get("prefix_caching_enabled"),
            "max_concurrency": data.get("max_concurrency"),
        },
        status="completed",
        started_at=datetime.now(timezone.utc),
        completed_at=datetime.now(timezone.utc),
        raw_result=data,
    )
    db.add(run)
    await db.flush()

    results = _parse_results(data, run.id)
    db.add_all(results)
    await db.commit()
    await db.refresh(run)
    return run


class FetchModelsRequest(BaseModel):
    base_url: str
    api_key: str | None = None


@app.post("/api/fetch-models")
async def fetch_models(req: FetchModelsRequest):
    """Proxy a GET /models request to an OpenAI-compatible API."""
    headers: dict[str, str] = {}
    if req.api_key:
        headers["Authorization"] = f"Bearer {req.api_key}"
    base_url = req.base_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            res = await client.get(f"{base_url}/models", headers=headers)
            res.raise_for_status()
            data = res.json()
            models = [m["id"] for m in data.get("data", [])]
            return {"models": sorted(models)}
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=502, detail=f"API returned {e.response.status_code}: {e.response.text[:500]}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch models: {str(e)[:500]}")


class ExplainRequest(BaseModel):
    context: str
    run_id: str | None = None
    compare_run_ids: list[str] | None = None
    regenerate: bool = False


@app.get("/api/config")
async def get_app_config():
    """Return non-sensitive app configuration for the frontend."""
    ai = get_ai_config()
    return {
        "ai_configured": bool(ai.get("base_url") and ai.get("model")),
        "ai_model": ai.get("model", ""),
    }


def _context_hash(context: str) -> str:
    return hashlib.sha256(context.encode()).hexdigest()


async def _call_llm_explain(context: str) -> str:
    ai = get_ai_config()
    if not ai.get("base_url") or not ai.get("model"):
        raise HTTPException(
            status_code=503,
            detail="AI not configured. Set ai.base_url and ai.model in config.yaml or via environment variables.",
        )

    system_prompt = (
        "You are an expert in LLM inference performance analysis. "
        "Analyze the following benchmark results and explain them in plain language. "
        "Highlight what's good, what's concerning, and any patterns you notice. "
        "Keep it concise (3-5 paragraphs). Use specific numbers from the data."
    )

    headers = {"Content-Type": "application/json"}
    if ai.get("api_key"):
        headers["Authorization"] = f"Bearer {ai['api_key']}"

    body = {
        "model": ai["model"],
        "max_tokens": ai.get("max_tokens", 1024),
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": context},
        ],
    }

    base_url = ai["base_url"].rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            res = await client.post(f"{base_url}/chat/completions", json=body, headers=headers)
            res.raise_for_status()
            data = res.json()
            return data["choices"][0]["message"]["content"]
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=502, detail=f"AI API error: {e.response.text[:500]}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI request failed: {str(e)}")


@app.post("/api/explain")
async def explain_results(req: ExplainRequest, db: AsyncSession = Depends(get_db)):
    """Call an OpenAI-compatible endpoint to explain benchmark results; cache when scoped to a run or compare selection."""
    ctx_hash = _context_hash(req.context)

    if req.run_id and req.compare_run_ids:
        raise HTTPException(status_code=400, detail="Specify only one of run_id or compare_run_ids")

    if req.run_id:
        run = await db.get(BenchmarkRun, req.run_id)
        if not run:
            raise HTTPException(status_code=404, detail="Benchmark not found")

        if not req.regenerate and run.ai_analysis and run.ai_analysis_context_hash == ctx_hash:
            return {"explanation": run.ai_analysis}

        text = await _call_llm_explain(req.context)
        run.ai_analysis = text
        run.ai_analysis_context_hash = ctx_hash
        await db.commit()
        return {"explanation": text}

    if req.compare_run_ids is not None:
        ids = sorted({x.strip() for x in req.compare_run_ids if x.strip()})
        if len(ids) < 2:
            raise HTTPException(status_code=400, detail="compare_run_ids must contain at least 2 run IDs")

        for rid in ids:
            r = await db.get(BenchmarkRun, rid)
            if not r:
                raise HTTPException(status_code=404, detail=f"Run {rid} not found")

        selection_key = ",".join(ids)
        row = await db.get(CompareAIAnalysis, selection_key)

        if not req.regenerate and row and row.context_hash == ctx_hash:
            return {"explanation": row.explanation}

        text = await _call_llm_explain(req.context)
        if row:
            row.context_hash = ctx_hash
            row.explanation = text
        else:
            db.add(CompareAIAnalysis(selection_key=selection_key, context_hash=ctx_hash, explanation=text))
        await db.commit()
        return {"explanation": text}

    # Legacy: context only — no persistence
    text = await _call_llm_explain(req.context)
    return {"explanation": text}


# --- Parameterized routes ---

@app.post("/api/benchmarks", response_model=BenchmarkRunResponse)
async def start_benchmark(req: StartBenchmarkRequest, db: AsyncSession = Depends(get_db)):
    global _current_task

    if _benchmark_lock.locked():
        logger.warning("Rejected benchmark start: another benchmark is already running")
        raise HTTPException(status_code=409, detail="A benchmark is already running")

    run = BenchmarkRun(
        name=req.name or f"{req.model} benchmark",
        model=req.model,
        base_url=req.base_url,
        config=req.config.model_dump(),
        status="pending",
    )
    db.add(run)
    await db.commit()
    await db.refresh(run)

    async def _run_with_lock(run_id: str):
        async with _benchmark_lock:
            await run_benchmark(run_id)

    _current_task = asyncio.create_task(_run_with_lock(run.id))
    logger.info("Benchmark started: id=%s name=%s model=%s", run.id, run.name, run.model)
    return run


@app.get("/api/benchmarks", response_model=list[BenchmarkRunResponse])
async def list_benchmarks(db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(BenchmarkRun).order_by(BenchmarkRun.created_at.desc())
    )
    return result.scalars().all()


@app.get("/api/benchmarks/{run_id}", response_model=BenchmarkRunDetail)
async def get_benchmark(run_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(BenchmarkRun)
        .options(selectinload(BenchmarkRun.results))
        .where(BenchmarkRun.id == run_id)
    )
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Benchmark not found")
    return run


@app.delete("/api/benchmarks/{run_id}")
async def delete_benchmark(run_id: str, db: AsyncSession = Depends(get_db)):
    run = await db.get(BenchmarkRun, run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Benchmark not found")

    if run.status == "running":
        await cancel_benchmark(run_id)

    await db.delete(run)
    await db.commit()
    return {"ok": True}


@app.post("/api/benchmarks/{run_id}/cancel")
async def cancel_benchmark_endpoint(run_id: str, db: AsyncSession = Depends(get_db)):
    run = await db.get(BenchmarkRun, run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Benchmark not found")
    if run.status != "running":
        raise HTTPException(status_code=400, detail="Benchmark is not running")
    cancelled = await cancel_benchmark(run_id)
    if not cancelled:
        raise HTTPException(status_code=400, detail="Could not cancel benchmark")
    logger.info("Benchmark cancelled: id=%s", run_id)
    return {"ok": True}


@app.get("/api/benchmarks/{run_id}/stream")
async def stream_benchmark(run_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    run = await db.get(BenchmarkRun, run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Benchmark not found")

    q = subscribe(run_id)
    logger.debug("SSE stream subscribed: run_id=%s", run_id)

    async def event_generator():
        try:
            yield {"event": "status", "data": json.dumps({
                "status": run.status,
                "current": run.progress_current,
                "total": run.progress_total,
                "phase": run.progress_phase,
            })}

            if run.status in ("completed", "failed", "cancelled"):
                return

            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(q.get(), timeout=30)
                    yield {"event": event.get("type", "message"), "data": json.dumps(event)}
                    if event.get("type") == "status" and event.get("status") in ("completed", "failed", "cancelled"):
                        break
                except asyncio.TimeoutError:
                    yield {"event": "heartbeat", "data": "{}"}
        finally:
            logger.debug("SSE stream unsubscribed: run_id=%s", run_id)
            unsubscribe(run_id, q)

    return EventSourceResponse(event_generator())


@app.get("/api/benchmarks/{run_id}/logs")
async def get_benchmark_logs(run_id: str, db: AsyncSession = Depends(get_db)):
    run = await db.get(BenchmarkRun, run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Benchmark not found")

    # If actively running, return from in-memory buffer
    if run_id in _log_buffers:
        return _log_buffers[run_id]

    # Otherwise return persisted logs
    return run.log_output or []
