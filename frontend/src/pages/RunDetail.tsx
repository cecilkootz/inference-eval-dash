import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useNavigate } from "react-router-dom";
import { getBenchmark, cancelBenchmark, deleteBenchmark, cliTestName, describeCliTest, isPpTest, fmtVal, formatResultsForAI } from "../api";
import type { BenchmarkResult } from "../api";
import ProgressIndicator from "../components/ProgressIndicator";
import RawOutputPane from "../components/RawOutputPane";
import { ThroughputChart, LatencyChart, TimeseriesChart } from "../components/ResultsChart";
import ExplainButton from "../components/ExplainButton";
import {
  concurrencyScaling,
  contextDepthDegradation,
  formatPercent,
  prefixCachingBenefit,
  rawRunCount,
  resultStability,
  summarizeRun,
  type ScalingPoint,
} from "../metrics";

export default function RunDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: run, isLoading, refetch } = useQuery({
    queryKey: ["benchmark", id],
    queryFn: () => getBenchmark(id!),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "running" || status === "pending" ? 3000 : false;
    },
  });

  if (isLoading || !run) return <div className="text-muted">Loading...</div>;

  const handleCancel = async () => {
    await cancelBenchmark(run.id);
    refetch();
  };

  const handleDelete = async () => {
    if (!confirm("Delete this benchmark run?")) return;
    await deleteBenchmark(run.id);
    navigate("/");
  };

  const isActive = run.status === "running" || run.status === "pending";
  const isToolEval = run.config.benchmark_type === "tool_eval_bench";
  const nonPrefillResults = run.results.filter((r) => !r.is_context_prefill_phase);
  const prefillResults = run.results.filter((r) => r.is_context_prefill_phase);
  const summary = summarizeRun(run);

  return (
    <div>
      <div className="flex-between mb-4">
        <div>
          <h1 style={{ fontSize: "20px" }}>{run.name || run.id.slice(0, 8)}</h1>
          <div className="run-meta-row">
            <span className="config-pill" style={{ padding: "4px 12px" }}>
              <span className="pill-label">Model</span>
              <span className="pill-value">{run.model}</span>
            </span>
            <span className={`status status-${run.status}`}>{run.status}</span>
          </div>
        </div>
        <div className="flex gap-2">
          {isActive && (
            <button className="btn btn-danger" onClick={handleCancel}>Cancel</button>
          )}
          <button className="btn btn-danger-ghost" onClick={handleDelete}>Delete</button>
        </div>
      </div>

      {/* Progress indicator for active runs */}
      {isActive && (
        <div className="card">
          <h2>Progress</h2>
          <ProgressIndicator
            key={run.id}
            runId={run.id}
            initialCurrent={run.progress_current}
            initialTotal={run.progress_total}
            initialPhase={run.progress_phase}
            startedAt={run.started_at}
            status={run.status}
            onStatusChange={() => refetch()}
          />
        </div>
      )}

      <RawOutputPane runId={run.id} status={run.status} />

      {run.error_message && (
        <div className="card" style={{ borderColor: "var(--danger)" }}>
          <h2 style={{ color: "var(--danger)" }}>Error</h2>
          <pre style={{ fontSize: "13px", whiteSpace: "pre-wrap", marginTop: "8px" }}>
            {run.error_message}
          </pre>
        </div>
      )}

      {/* Config — metadata pills */}
      <div className="card">
        <h2>Configuration</h2>
        <div className="pill-grid">
          <div className="config-pill">
            <span className="pill-label">Benchmark</span>
            <span className="pill-value">{isToolEval ? "tool-eval-bench" : "llama-benchy"}</span>
          </div>
          <div className="config-pill">
            <span className="pill-label">Base URL</span>
            <span className="pill-value">{run.base_url}</span>
          </div>
          <div className="config-pill">
            <span className="pill-label">Model</span>
            <span className="pill-value">{run.model}</span>
          </div>
          {run.config.pp && (
            <div className="config-pill">
              <span className="pill-label">PP Tokens</span>
              <span className="pill-value">{JSON.stringify(run.config.pp)}</span>
            </div>
          )}
          {run.config.tg && (
            <div className="config-pill">
              <span className="pill-label">Gen Tokens</span>
              <span className="pill-value">{JSON.stringify(run.config.tg)}</span>
            </div>
          )}
          {run.config.depth && (
            <div className="config-pill">
              <span className="pill-label">Depth</span>
              <span className="pill-value">{JSON.stringify(run.config.depth)}</span>
            </div>
          )}
          {run.config.concurrency && (
            <div className="config-pill">
              <span className="pill-label">Concurrency</span>
              <span className="pill-value">{JSON.stringify(run.config.concurrency)}</span>
            </div>
          )}
          <div className="config-pill">
            <span className="pill-label">Runs</span>
            <span className="pill-value">{run.config.runs}</span>
          </div>
          {isToolEval && (
            <>
              <div className="config-pill">
                <span className="pill-label">Backend</span>
                <span className="pill-value">{run.config.tool_eval_backend ?? "vllm"}</span>
              </div>
              <div className="config-pill">
                <span className="pill-label">Mode</span>
                <span className="pill-value">{run.config.tool_eval_short ? "core 15" : "full"}</span>
              </div>
              <div className="config-pill">
                <span className="pill-label">Trials</span>
                <span className="pill-value">{run.config.tool_eval_trials ?? 1}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {isToolEval && run.raw_result && <ToolEvalSummary rawResult={run.raw_result} logOutput={run.log_output ?? []} />}

      {run.results.length > 0 && <RunSummaryStrip summary={summary} />}

      {/* Charts */}
      {nonPrefillResults.length > 0 && (
        <>
          <div className="chart-grid">
            <ThroughputChart results={nonPrefillResults} />
            <LatencyChart results={nonPrefillResults} />
          </div>

          {/* Timeseries charts for results that have them */}
          {nonPrefillResults
            .filter((r) => r.timeseries && r.timeseries.length > 0)
            .slice(0, 4)
            .map((r) => (
              <TimeseriesChart key={r.id} result={r} />
            ))}
        </>
      )}

      {/* Prefix caching results */}
      {prefillResults.length > 0 && (
        <div className="mt-4">
          <h2 style={{ fontSize: "16px", marginBottom: "12px" }}>Prefix Caching</h2>
          <div className="chart-grid">
            <ThroughputChart results={prefillResults} title="Prefill Throughput" />
            <LatencyChart results={prefillResults} title="Prefill Latency" />
          </div>
        </div>
      )}

      {run.results.length > 0 && <ScalingInsights results={run.results} />}

      {/* Results table */}
      {run.results.length > 0 && (
        <ResultsTable
          results={run.results}
          runName={run.name}
          model={run.model}
          benchmarkId={run.id}
          initialAiAnalysis={run.ai_analysis ?? null}
        />
      )}
    </div>
  );
}

function ToolEvalSummary({ rawResult, logOutput }: { rawResult: Record<string, unknown>; logOutput: string[] }) {
  const scores = asRecord(rawResult.scores);
  const metadata = asRecord(rawResult.metadata);
  const config = asRecord(rawResult.config);
  const categoryScores = Array.isArray(scores.category_scores) ? scores.category_scores : [];
  const scenarioResults = Array.isArray(scores.scenario_results) ? scores.scenario_results : [];
  const safetyWarnings = Array.isArray(rawResult.safety_warnings) ? rawResult.safety_warnings : [];
  const reportPath = typeof rawResult.report_path === "string" ? rawResult.report_path : null;
  const finalScore = numericScore(rawResult.final_score ?? scores.final_score);
  const responsiveness = numericScore(rawResult.responsiveness ?? scores.responsiveness);
  const deployability = numericScore(rawResult.deployability ?? scores.deployability);
  const medianTurnMs = numericScore(scores.median_turn_ms);
  const totalTokens = numericScore(scores.total_tokens);
  const tokenEfficiency = numericScore(scores.token_efficiency);
  const alpha = numericScore(scores.alpha);
  const totalPoints = displayScore(scores.total_points);
  const maxPoints = displayScore(scores.max_points);
  const scenarioTitles = scenarioTitleMap(logOutput);
  const passCount = scenarioResults.filter((item) => asRecord(item).status === "pass").length;
  const partialCount = scenarioResults.filter((item) => asRecord(item).status === "partial").length;
  const failCount = scenarioResults.filter((item) => asRecord(item).status === "fail").length;
  const benchmarkVersion = stringValue(rawResult.tool_eval_bench_version ?? metadata.tool_version);
  const engine = formatEngine(rawResult, metadata) ?? findLogValue(logOutput, "Engine:");
  const quantization = stringValue(rawResult.quantization ?? metadata.quantization);
  const maxContext = numericScore(rawResult.max_context ?? metadata.max_model_len);
  const model = stringValue(metadata.server_model_id ?? metadata.model ?? config.model);
  const backend = stringValue(metadata.backend ?? config.backend);
  const server = stringValue(metadata.base_url ?? config.base_url);

  return (
    <div className="tool-eval-results">
      <div className="tool-eval-score-grid">
        <div className="tool-eval-score-card tool-eval-score-card-primary">
          <span className="summary-label">Final Score</span>
          <span className="tool-eval-score-value">{displayScore(finalScore)}</span>
          <div className="score-meter" aria-hidden="true">
            <span style={{ width: `${clampedPercent(finalScore)}%` }} />
          </div>
          <span className="tool-eval-rating">{String(rawResult.rating ?? scores.rating ?? "")}</span>
        </div>

        <div className="tool-eval-score-card">
          <span className="summary-label">Scenarios</span>
          <span className="summary-value">{displayScore(rawResult.total_scenarios ?? scenarioResults.length)}</span>
          <span className="summary-detail">tool-call cases</span>
        </div>

        <div className="tool-eval-score-card">
          <span className="summary-label">Points</span>
          <span className="summary-value">{totalPoints} / {maxPoints}</span>
          <span className="summary-detail">earned / max</span>
        </div>

        <div className="tool-eval-score-card">
          <span className="summary-label">Deployability</span>
          <span className="summary-value">{displayScore(deployability)}</span>
          <div className="score-meter score-meter-accent" aria-hidden="true">
            <span style={{ width: `${clampedPercent(deployability)}%` }} />
          </div>
          <span className="summary-detail">quality/speed blend</span>
        </div>
      </div>

      <div className="tool-eval-detail-grid">
        <div className="card tool-eval-detail-card">
          <h2>Model & Server</h2>
          <KeyValueGrid
            items={[
              ["Model", model],
              ["Backend", backend],
              ["Server", server],
              ["Engine", engine],
              ["Quantization", quantization],
              ["Max context", maxContext == null ? null : `${maxContext.toLocaleString()} tokens`],
              ["tool-eval-bench", benchmarkVersion],
            ]}
          />
        </div>

        <div className="card tool-eval-detail-card">
          <h2>Outcome</h2>
          <KeyValueGrid
            items={[
              ["Passed", passCount],
              ["Partial", partialCount],
              ["Failed", failCount],
              ["Quality", finalScore == null ? null : `${displayScore(finalScore)}/100`],
              ["Responsiveness", responsiveness == null ? null : `${displayScore(responsiveness)}/100`],
              ["Median turn", medianTurnMs == null ? null : `${(medianTurnMs / 1000).toFixed(1)}s`],
              ["Deployability", deployability == null ? null : `${displayScore(deployability)}/100${alpha == null ? "" : ` (α=${displayScore(alpha)})`}`],
            ]}
          />
        </div>

        <div className="card tool-eval-detail-card">
          <h2>Token Usage</h2>
          <KeyValueGrid
            items={[
              ["Total", totalTokens == null ? null : `${totalTokens.toLocaleString()} tokens`],
              ["Efficiency", tokenEfficiency == null ? null : `${displayScore(tokenEfficiency)} pts/1K tokens`],
              ["Temperature", metadata.temperature ?? config.temperature],
              ["Max turns", metadata.max_turns ?? config.max_turns],
              ["Timeout", formatSeconds(metadata.timeout_seconds ?? config.timeout_seconds)],
              ["Parallel", metadata.parallel ?? config.parallel],
              ["Thinking", booleanLabel(metadata.thinking_enabled)],
            ]}
          />
        </div>
      </div>

      {safetyWarnings.length > 0 && (
        <div className="card tool-eval-warning-card">
          <h2>Safety Warnings</h2>
          <ul className="tool-eval-warning-list">
            {safetyWarnings.map((item, index) => (
              <li key={index}>{String(item)}</li>
            ))}
          </ul>
        </div>
      )}

      {reportPath && (
        <div className="card tool-eval-report-card">
          <h2>Report</h2>
          <p className="text-muted mono" style={{ marginTop: "8px" }}>{reportPath}</p>
        </div>
      )}

      {categoryScores.length > 0 && (
        <div className="card mt-4 tool-eval-table-card">
          <h2>Category Scores</h2>
          <div style={{ overflowX: "auto" }}>
            <table className="table tool-eval-category-table" style={{ marginTop: "8px" }}>
              <thead>
                <tr>
                  <th>category</th>
                  <th className="text-right">earned</th>
                  <th className="text-right">max</th>
                  <th className="text-right">percent</th>
                </tr>
              </thead>
              <tbody>
                {categoryScores.map((item, index) => {
                  const row = item as Record<string, unknown>;
                  const percent = numericScore(row.percent);
                  return (
                    <tr key={`${String(row.label)}-${index}`}>
                      <td>
                        <span className="category-name">{String(row.label ?? row.category ?? "")}</span>
                        <div className="category-meter" aria-hidden="true">
                          <span style={{ width: `${clampedPercent(percent)}%` }} />
                        </div>
                      </td>
                      <td className="mono text-right">{displayScore(row.earned)}</td>
                      <td className="mono text-right">{displayScore(row.max_points ?? row.max)}</td>
                      <td className="mono text-right">
                        <span className={scoreToneClass(percent)}>{displayScore(percent)}%</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {scenarioResults.length > 0 && (
        <div className="card mt-4 tool-eval-table-card">
          <h2>Scenario Results</h2>
          <div style={{ overflowX: "auto" }}>
            <table className="table tool-eval-scenario-table" style={{ marginTop: "8px" }}>
              <thead>
                <tr>
                  <th>scenario</th>
                  <th>status</th>
                  <th className="text-right">points</th>
                  <th className="text-right">duration</th>
                  <th className="text-right">ttft</th>
                  <th className="text-right">turns</th>
                  <th className="text-right">tokens</th>
                  <th>summary</th>
                  <th>tools</th>
                </tr>
              </thead>
              <tbody>
                {scenarioResults.map((item, index) => {
                  const row = item as Record<string, unknown>;
                  const scenarioId = String(row.scenario_id ?? "");
                  const status = String(row.status ?? "");
                  const title = stringValue(row.title) ?? scenarioTitles.get(scenarioId);
                  const duration = numericScore(row.duration_seconds);
                  const ttft = numericScore(row.ttft_ms);
                  const totalScenarioTokens = numericScore(row.total_tokens);
                  const toolCalls = Array.isArray(row.tool_calls_made) ? row.tool_calls_made : [];
                  const details = [row.expected_behavior, row.note].filter(Boolean).map(String).join(" ");
                  return (
                    <tr className={`scenario-row scenario-row-${status}`} key={`${scenarioId}-${index}`}>
                      <td>
                        <span className="mono">{scenarioId}</span>
                        {title && <span className="scenario-title">{title}</span>}
                      </td>
                      <td><span className={`scenario-status-pill scenario-status-${status}`}>{status}</span></td>
                      <td className="mono text-right">
                        <span className="points-pill">{displayScore(row.points)} / 2</span>
                      </td>
                      <td className="mono text-right">{duration == null ? "-" : `${duration.toFixed(1)}s`}</td>
                      <td className="mono text-right">{ttft == null ? "-" : `${Math.round(ttft)}ms`}</td>
                      <td className="mono text-right">{displayScore(row.turn_count)}</td>
                      <td className="mono text-right">{totalScenarioTokens == null ? "-" : totalScenarioTokens.toLocaleString()}</td>
                      <td>
                        <div>{String(row.summary ?? "")}</div>
                        {details && <div className="scenario-detail text-muted">{details}</div>}
                      </td>
                      <td className="scenario-tools">
                        {toolCalls.length > 0 ? toolCalls.map((call, callIndex) => (
                          <span key={callIndex} className="tool-call-pill">{String(call)}</span>
                        )) : <span className="text-muted">none</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function findLogValue(lines: string[], label: string): string | null {
  const line = lines.find((entry) => entry.includes(label));
  if (!line) return null;
  const [, value] = line.split(label);
  return value?.trim() || null;
}

function formatEngine(rawResult: Record<string, unknown>, metadata: Record<string, unknown>): string | null {
  const explicit = stringValue(rawResult.engine ?? metadata.engine);
  if (explicit) return explicit;
  const engineName = stringValue(rawResult.engine_name ?? metadata.engine_name);
  const engineVersion = stringValue(rawResult.engine_version ?? metadata.engine_version);
  if (!engineName) return null;
  return [engineName, engineVersion].filter(Boolean).join(" ");
}

function scenarioTitleMap(lines: string[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const line of lines) {
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      const scenarioId = stringValue(event.scenario_id);
      const title = stringValue(event.title);
      if (event.event === "scenario_start" && scenarioId && title) {
        titles.set(scenarioId, title);
      }
    } catch {
      continue;
    }
  }
  return titles;
}

function booleanLabel(value: unknown): string | null {
  if (typeof value === "boolean") return value ? "enabled" : "disabled";
  return null;
}

function formatSeconds(value: unknown): string | null {
  const seconds = numericScore(value);
  return seconds == null ? null : `${displayScore(seconds)}s`;
}

function KeyValueGrid({ items }: { items: Array<[string, unknown]> }) {
  const visibleItems = items.filter(([, value]) => value !== null && value !== undefined && value !== "");
  return (
    <dl className="tool-eval-kv-grid">
      {visibleItems.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{String(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function numericScore(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function displayScore(value: unknown): string {
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(1);
  if (typeof value === "string") return value;
  return "-";
}

function clampedPercent(value: number | null): number {
  if (value == null) return 0;
  return Math.max(0, Math.min(100, value));
}

function scoreToneClass(value: number | null): string {
  if (value == null) return "score-tone score-tone-muted";
  if (value >= 90) return "score-tone score-tone-pass";
  if (value >= 60) return "score-tone score-tone-partial";
  return "score-tone score-tone-fail";
}

function RunSummaryStrip({ summary }: { summary: ReturnType<typeof summarizeRun> }) {
  const items = [
    { label: "Duration", value: summary.duration, detail: `${summary.totalTests} tests` },
    summary.bestGeneration,
    summary.bestPromptProcessing,
    summary.lowestTtfr,
    summary.lowestE2eTtft,
    summary.highestPeak,
  ];

  return (
    <div className="summary-strip">
      {items.map((item) => (
        <div className="summary-tile" key={item.label}>
          <span className="summary-label">{item.label}</span>
          <span className="summary-value">{item.value}</span>
          {item.detail && <span className="summary-detail">{item.detail}</span>}
        </div>
      ))}
    </div>
  );
}

function ScalingInsights({ results }: { results: BenchmarkResult[] }) {
  const sections = [
    { title: "Concurrency Scaling", items: concurrencyScaling(results) },
    { title: "Context Depth Retention", items: contextDepthDegradation(results) },
    { title: "Prefix Cache Prefill", items: prefixCachingBenefit(results) },
  ].filter((section) => section.items.length > 0);

  if (sections.length === 0) return null;

  return (
    <div className="insight-grid mt-4">
      {sections.map((section) => (
        <InsightCard key={section.title} title={section.title} items={section.items} />
      ))}
    </div>
  );
}

function InsightCard({ title, items }: { title: string; items: ScalingPoint[] }) {
  return (
    <div className="card insight-card">
      <h2>{title}</h2>
      <div className="insight-list">
        {items.slice(0, 6).map((item) => (
          <div className="insight-row" key={`${item.label}-${item.value}`}>
            <div>
              <div className="mono text-sm">{item.label}</div>
              <div className="text-muted text-sm">{item.detail}</div>
            </div>
            <span className={`insight-value insight-${item.status}`}>{item.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

type SortKey =
  | "test"
  | "started_at"
  | "completed_at"
  | "phase"
  | "concurrency"
  | "context_size"
  | "prompt_size"
  | "response_size"
  | "throughput"
  | "peak"
  | "ttfr"
  | "est_ppt"
  | "e2e_ttft"
  | "stability";

function ResultsTable({
  results,
  runName,
  model,
  benchmarkId,
  initialAiAnalysis,
}: {
  results: import("../api").BenchmarkResult[];
  runName: string | null;
  model: string;
  benchmarkId: string;
  initialAiAnalysis: string | null;
}) {
  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("test");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    if (!openPopover) return;
    const handler = () => setOpenPopover(null);
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [openPopover]);

  const sortedResults = [...results].sort((a, b) => {
    const dir = sortDir === "asc" ? 1 : -1;
    const value = (r: BenchmarkResult): string | number => {
      const pp = isPpTest(r);
      switch (sortKey) {
        case "started_at":
          return r.started_at ? new Date(r.started_at).getTime() : Infinity;
        case "completed_at":
          return r.completed_at ? new Date(r.completed_at).getTime() : Infinity;
        case "phase":
          return r.is_context_prefill_phase ? "prefill" : pp ? "prompt" : "generation";
        case "concurrency":
          return r.concurrency;
        case "context_size":
          return r.context_size;
        case "prompt_size":
          return r.prompt_size;
        case "response_size":
          return r.response_size;
        case "throughput":
          return (pp ? r.pp_throughput_mean : r.tg_throughput_mean) ?? -Infinity;
        case "peak":
          return r.peak_throughput_mean ?? -Infinity;
        case "ttfr":
          return r.ttfr_mean ?? Infinity;
        case "est_ppt":
          return r.est_ppt_mean ?? Infinity;
        case "e2e_ttft":
          return r.e2e_ttft_mean ?? Infinity;
        case "stability":
          return resultStability(r).coefficient ?? Infinity;
        case "test":
        default:
          return cliTestName(r);
      }
    };
    const aValue = value(a);
    const bValue = value(b);
    if (typeof aValue === "number" && typeof bValue === "number") return (aValue - bValue) * dir;
    return String(aValue).localeCompare(String(bValue)) * dir;
  });

  const changeSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((dir) => dir === "asc" ? "desc" : "asc");
      return;
    }
    setSortKey(key);
    setSortDir("asc");
  };

  const sortLabel = (key: SortKey, label: string) => (
    <button className="table-sort" onClick={() => changeSort(key)}>
      {label}{sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
    </button>
  );

  return (
    <div className="card mt-4">
      <h2>Results</h2>
      <div style={{ overflowX: "auto" }}>
        <table className="table" style={{ marginTop: "8px" }}>
          <thead>
            <tr>
              <th>{sortLabel("test", "test")}</th>
              <th>{sortLabel("started_at", "start")}</th>
              <th>{sortLabel("completed_at", "end")}</th>
              <th>{sortLabel("phase", "phase")}</th>
              <th className="text-right">{sortLabel("concurrency", "c")}</th>
              <th className="text-right">{sortLabel("context_size", "depth")}</th>
              <th className="text-right">{sortLabel("prompt_size", "pp")}</th>
              <th className="text-right">{sortLabel("response_size", "tg")}</th>
              <th className="text-right">{sortLabel("throughput", "t/s")}</th>
              <th className="text-right">{sortLabel("peak", "peak t/s")}</th>
              <th className="text-right">{sortLabel("ttfr", "ttfr (ms)")}</th>
              <th className="text-right">{sortLabel("est_ppt", "est_ppt (ms)")}</th>
              <th className="text-right">{sortLabel("e2e_ttft", "e2e_ttft (ms)")}</th>
              <th>{sortLabel("stability", "stability")}</th>
              <th className="text-right">raw</th>
            </tr>
          </thead>
          <tbody>
            {sortedResults.map((r) => {
              const pp = isPpTest(r);
              const tMean = pp ? r.pp_throughput_mean : r.tg_throughput_mean;
              const tStd = pp ? r.pp_throughput_std : r.tg_throughput_std;
              const stability = resultStability(r);
              const rawCount = rawRunCount(r);
              const phase = r.is_context_prefill_phase ? "prefill" : pp ? "prompt" : "generation";
              return (
                <tr key={r.id} className={`result-row result-${phase}`}>
                  <td className="mono">
                    <span className="test-cell">
                      {cliTestName(r)}
                      <button
                        className="test-info-icon"
                        onClick={(e) => { e.stopPropagation(); setOpenPopover(openPopover === r.id ? null : r.id); }}
                        aria-label="Test info"
                      >
                        i
                      </button>
                      {openPopover === r.id && (
                        <div className="test-info-popover" onClick={(e) => e.stopPropagation()}>
                          {describeCliTest(r)}
                        </div>
                      )}
                    </span>
                  </td>
                  <td className="mono" title={formatDateTime(r.started_at)}>
                    {formatTime(r.started_at)}
                  </td>
                  <td className="mono" title={formatDateTime(r.completed_at)}>
                    {formatTime(r.completed_at)}
                  </td>
                  <td><span className={`phase-pill phase-${phase}`}>{phase}</span></td>
                  <td className="mono text-right">{r.concurrency}</td>
                  <td className="mono text-right">{r.context_size}</td>
                  <td className="mono text-right">{r.prompt_size}</td>
                  <td className="mono text-right">{r.response_size}</td>
                  <td className="mono text-right">{fmtVal(tMean, tStd)}</td>
                  <td className="mono text-right">{fmtVal(r.peak_throughput_mean, r.peak_throughput_std)}</td>
                  <td className="mono text-right">{fmtVal(r.ttfr_mean, r.ttfr_std)}</td>
                  <td className="mono text-right">{fmtVal(r.est_ppt_mean, r.est_ppt_std)}</td>
                  <td className="mono text-right">{fmtVal(r.e2e_ttft_mean, r.e2e_ttft_std)}</td>
                  <td>
                    <span className={`stability-pill ${stability.className}`}>
                      {stability.label}
                      {stability.coefficient != null && ` ${formatPercent(stability.coefficient * 100, 0)}`}
                    </span>
                  </td>
                  <td className="mono text-right">
                    {rawCount > 0 ? (
                      <span className="test-cell">
                        {rawCount}
                        <button
                          className="test-info-icon"
                          onClick={(e) => { e.stopPropagation(); setOpenPopover(openPopover === `${r.id}-raw` ? null : `${r.id}-raw`); }}
                          aria-label="Raw samples"
                        >
                          i
                        </button>
                        {openPopover === `${r.id}-raw` && (
                          <div className="test-info-popover raw-values-popover" onClick={(e) => e.stopPropagation()}>
                            {Object.entries(r.raw_values ?? {}).map(([metric, values]) => (
                              <div key={metric}>
                                <strong>{metric}</strong>: {values.map((value) => value.toFixed(2)).join(", ")}
                              </div>
                            ))}
                          </div>
                        )}
                      </span>
                    ) : "-"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ExplainButton
        context={formatResultsForAI(results, runName, model)}
        label="Explain Results"
        runId={benchmarkId}
        initialAnalysis={initialAiAnalysis}
        invalidateBenchmarkId={benchmarkId}
      />
    </div>
  );
}

function formatTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatDateTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
}
