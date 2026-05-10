import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { listBenchmarks, compareBenchmarks, formatResultsForAI } from "../api";
import type { BenchmarkResult } from "../api";
import {
  compareMetricRows,
  formatNumber,
  formatPercent,
  runDisplayName,
  testKey,
  testLabel,
  type MetricField,
} from "../metrics";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import ExplainButton from "../components/ExplainButton";

const COLORS = ["#58a6ff", "#3fb950", "#d29922", "#f78166", "#bc8cff", "#f0883e"];

function parseSelectedIds(searchParams: URLSearchParams): string[] {
  return (searchParams.get("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export default function Compare() {
  const [searchParams] = useSearchParams();
  const [selected, setSelected] = useState<string[]>(() => parseSelectedIds(searchParams));
  const { data: runs } = useQuery({
    queryKey: ["benchmarks"],
    queryFn: listBenchmarks,
  });

  useEffect(() => {
    setSelected(parseSelectedIds(searchParams));
  }, [searchParams]);

  const { data: comparison, error: compareError } = useQuery({
    queryKey: ["compare", selected],
    queryFn: () => compareBenchmarks(selected),
    enabled: selected.length >= 2,
  });

  const toggleRun = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const completedRuns = runs?.filter((r) => r.status === "completed") || [];

  const buildComparisonData = (metric: MetricField) => {
    if (!comparison) return [];

    const configKeys = new Set<string>();
    const labels = new Map<string, string>();
    comparison.runs.forEach((run) => {
      run.results
        .filter((r: BenchmarkResult) => !r.is_context_prefill_phase)
        .forEach((r: BenchmarkResult) => {
          const key = testKey(r);
          configKeys.add(key);
          labels.set(key, testLabel(r));
        });
    });

    return Array.from(configKeys).map((key) => {
      const point: Record<string, string | number> = { config: labels.get(key) ?? key };
      comparison.runs.forEach((run) => {
        const result = run.results.find(
          (r: BenchmarkResult) => testKey(r) === key && !r.is_context_prefill_phase
        );
        if (result) {
          const val = result[metric];
          point[runDisplayName(run)] = val != null ? Math.round(val * 100) / 100 : 0;
        }
      });
      return point;
    });
  };

  const sortedSelected = useMemo(() => [...selected].sort(), [selected]);

  const buildCompareContext = () => {
    if (!comparison) return "";
    let text = "Comparison of benchmark runs:\n";
    for (const run of comparison.runs) {
      text += `\n--- ${run.name || run.id.slice(0, 8)} (${run.model}) ---\n`;
      text += formatResultsForAI(run.results);
    }
    text += "\nPlease compare these runs, highlighting key differences in throughput, latency, and scaling behavior.";
    return text;
  };

  return (
    <div>
      <h1 style={{ fontSize: "20px", marginBottom: "16px" }}>Compare Runs</h1>

      <div className="card">
        <h2>Select runs to compare</h2>
        {completedRuns.length === 0 ? (
          <p className="text-muted text-sm mt-2">No completed runs to compare.</p>
        ) : (
          <div style={{ maxHeight: "300px", overflow: "auto", marginTop: "8px" }}>
            {completedRuns.map((run) => (
              <label key={run.id} className="checkbox-label" style={{ padding: "6px 0" }}>
                <input
                  type="checkbox"
                  checked={selected.includes(run.id)}
                  onChange={() => toggleRun(run.id)}
                />
                <span>{run.name || run.id.slice(0, 8)}</span>
                <span className="text-muted text-sm" style={{ marginLeft: "8px" }}>
                  {run.model}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      {selected.length < 2 && (
        <p className="text-muted text-sm mt-4">Select at least 2 runs to compare.</p>
      )}

      {compareError && (
        <p style={{ color: "var(--danger)", marginTop: "8px", fontSize: "13px" }}>
          Compare failed: {String(compareError)}
        </p>
      )}

      {comparison && (
        <>
          <div className="chart-grid mt-4">
            <ComparisonChart
              title="Generation Throughput (t/s)"
              data={buildComparisonData("tg_throughput_mean")}
              runs={comparison.runs}
            />
            <ComparisonChart
              title="Prompt Processing (t/s)"
              data={buildComparisonData("pp_throughput_mean")}
              runs={comparison.runs}
            />
            <ComparisonChart
              title="TTFR (ms)"
              data={buildComparisonData("ttfr_mean")}
              runs={comparison.runs}
            />
            <ComparisonChart
              title="E2E TTFT (ms)"
              data={buildComparisonData("e2e_ttft_mean")}
              runs={comparison.runs}
            />
            <ComparisonChart
              title="Peak Throughput (t/s)"
              data={buildComparisonData("peak_throughput_mean")}
              runs={comparison.runs}
            />
            <ComparisonChart
              title="Estimated Prompt Processing Time (ms)"
              data={buildComparisonData("est_ppt_mean")}
              runs={comparison.runs}
            />
          </div>

          {/* Comparison table */}
          <ComparisonTable runs={comparison.runs} />

          <div className="card mt-4">
            <ExplainButton
              context={buildCompareContext()}
              label="Explain Comparison"
              compareRunIds={sortedSelected}
              initialAnalysis={comparison.ai_analysis ?? null}
              invalidateCompareSelection={selected}
            />
          </div>
        </>
      )}
    </div>
  );
}

function ComparisonChart({
  title,
  data,
  runs,
}: {
  title: string;
  data: Record<string, string | number>[];
  runs: Array<{ id: string; name: string | null }>;
}) {
  return (
    <div className="card chart-card">
      <h2>{title}</h2>
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#2d333b" />
          <XAxis dataKey="config" tick={{ fill: "#8b949e", fontSize: 12 }} />
          <YAxis tick={{ fill: "#8b949e", fontSize: 12 }} />
          <Tooltip
            contentStyle={{ background: "#1c2128", border: "1px solid #2d333b", borderRadius: 6 }}
          />
          <Legend />
          {runs.map((run, i) => (
            <Bar
              key={run.id}
              dataKey={runDisplayName(run)}
              fill={COLORS[i % COLORS.length]}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ComparisonTable({
  runs,
}: {
  runs: Array<{ id: string; name: string | null; results: BenchmarkResult[] }>;
}) {
  const rows = compareMetricRows(runs, "tg_throughput_mean");
  const unmatchedRows = rows.filter((row) => row.missingRunIds.length > 0);

  return (
    <div className="card mt-4">
      <h2>Side-by-Side Generation Throughput</h2>
      <p className="text-muted text-sm">
        Deltas are relative to baseline {runDisplayName(runs[0])}.
      </p>
      {unmatchedRows.length > 0 && (
        <div className="unmatched-box">
          {unmatchedRows.length} unmatched test{unmatchedRows.length === 1 ? "" : "s"} across selected runs.
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="table" style={{ marginTop: "8px" }}>
          <thead>
            <tr>
              <th>Config</th>
              {runs.map((run, i) => (
                <th key={run.id} style={{ color: COLORS[i % COLORS.length] }}>
                  {runDisplayName(run)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.missingRunIds.length > 0 ? "comparison-unmatched" : undefined}>
                <td className="mono">{row.label}</td>
                {runs.map((run, index) => {
                  const value = row.values[run.id];
                  return (
                    <td key={run.id} className={value.isBest ? "comparison-best" : value.isWorst ? "comparison-worst" : undefined}>
                      <div className="mono">{formatNumber(value.value)} t/s</div>
                      {index > 0 && value.delta != null && (
                        <div className={`comparison-delta ${value.improved ? "delta-good" : "delta-bad"}`}>
                          {value.delta > 0 ? "+" : ""}{formatNumber(value.delta)} ({value.percent != null && value.percent > 0 ? "+" : ""}{formatPercent(value.percent)})
                        </div>
                      )}
                      {value.value == null && <span className="text-muted text-sm">missing</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
