import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { listBenchmarks, deleteBenchmark, importBenchmark, getBenchmark } from "../api";
import type { BenchmarkRun, BenchmarkRunDetail } from "../api";
import ProgressIndicator from "../components/ProgressIndicator";
import { useMemo, useRef, useState } from "react";
import { formatDuration, formatNumber, runDisplayName, summarizeRun } from "../metrics";

type StatusFilter = "all" | "running" | "completed" | "failed";
type SortKey = "created" | "duration" | "bestGen" | "ttfr";
type SortDirection = "asc" | "desc";

interface DashboardRow {
  run: BenchmarkRun;
  name: string;
  testLabel: string;
  testDetail: string;
  testKind: "tool-eval" | "throughput" | "imported";
  bestGen: number | null;
  ttfr: number | null;
  tests: number | null;
  durationSeconds: number | null;
  createdMs: number;
}

const STATUS_FILTERS: Array<{ key: StatusFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "running", label: "Running" },
  { key: "completed", label: "Completed" },
  { key: "failed", label: "Failed" },
];

function metricNumber(value: string | undefined): number | null {
  if (!value || value === "-") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function durationSeconds(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round(ms / 1000);
}

function benchmarkTestInfo(run: BenchmarkRun): Pick<DashboardRow, "testLabel" | "testDetail" | "testKind"> {
  if (run.base_url === "imported") {
    return { testLabel: "Imported", testDetail: "JSON result", testKind: "imported" };
  }

  if (run.config.benchmark_type === "tool_eval_bench") {
    const mode = run.config.tool_eval_short ? "Core 15" : "Full suite";
    const hardMode = run.config.tool_eval_hardmode ? " + hard mode" : "";
    return { testLabel: "Tool eval", testDetail: `${mode}${hardMode}`, testKind: "tool-eval" };
  }

  const pp = run.config.pp?.join(",") ?? "-";
  const tg = run.config.tg?.join(",") ?? "-";
  return { testLabel: "Throughput", testDetail: `pp ${pp} / tg ${tg}`, testKind: "throughput" };
}

export default function Dashboard() {
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("created");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [selectedRunIds, setSelectedRunIds] = useState<string[]>([]);
  const { data: runs, isLoading, refetch } = useQuery({
    queryKey: ["benchmarks"],
    queryFn: listBenchmarks,
    refetchInterval: 5000,
  });
  const completedRuns = runs?.filter((run) => run.status === "completed") ?? [];
  const runDetailQueries = useQueries({
    queries: completedRuns.map((run) => ({
      queryKey: ["benchmark", run.id],
      queryFn: () => getBenchmark(run.id),
      staleTime: 30000,
    })),
  });
  const detailByRunId = useMemo(() => {
    const map = new Map<string, BenchmarkRunDetail>();
    runDetailQueries.forEach((query) => {
      if (query.data) map.set(query.data.id, query.data);
    });
    return map;
  }, [runDetailQueries]);

  const rows = useMemo<DashboardRow[]>(() => {
    return (runs ?? []).map((run) => {
      const detail = detailByRunId.get(run.id) ?? null;
      const summary = detail ? summarizeRun(detail) : null;
      const testInfo = benchmarkTestInfo(run);
      return {
        run,
        name: runDisplayName(run),
        ...testInfo,
        bestGen: metricNumber(summary?.bestGeneration.value),
        ttfr: metricNumber(summary?.lowestTtfr.value),
        tests: summary?.totalTests ?? null,
        durationSeconds: durationSeconds(run.started_at, run.completed_at),
        createdMs: run.created_at ? new Date(run.created_at).getTime() : 0,
      };
    });
  }, [runs, detailByRunId]);

  const statusCounts = useMemo(() => {
    return rows.reduce(
      (acc, row) => {
        acc.total += 1;
        if (row.run.status === "completed") acc.completed += 1;
        if (row.run.status === "running" || row.run.status === "pending") acc.running += 1;
        if (row.run.status === "failed") acc.failed += 1;
        return acc;
      },
      { total: 0, completed: 0, running: 0, failed: 0 },
    );
  }, [rows]);

  const fastestRun = useMemo(() => {
    return rows
      .filter((row) => row.bestGen != null)
      .sort((a, b) => (b.bestGen ?? 0) - (a.bestGen ?? 0))[0] ?? null;
  }, [rows]);

  const lowestTtfrRun = useMemo(() => {
    return rows
      .filter((row) => row.ttfr != null)
      .sort((a, b) => (a.ttfr ?? Infinity) - (b.ttfr ?? Infinity))[0] ?? null;
  }, [rows]);

  const latestRun = useMemo(() => {
    return [...rows].sort((a, b) => b.createdMs - a.createdMs)[0] ?? null;
  }, [rows]);

  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const statusMatches = (run: BenchmarkRun) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "running") return run.status === "running" || run.status === "pending";
      return run.status === statusFilter;
    };
    const filtered = rows.filter((row) => {
      const searchable = `${row.name} ${row.run.model} ${row.testLabel} ${row.testDetail}`.toLowerCase();
      return statusMatches(row.run) && (!query || searchable.includes(query));
    });
    const sortMultiplier = sortDirection === "asc" ? 1 : -1;
    return filtered.sort((a, b) => {
      const value = (row: DashboardRow): number | null => {
        switch (sortKey) {
          case "duration":
            return row.durationSeconds;
          case "bestGen":
            return row.bestGen;
          case "ttfr":
            return row.ttfr;
          case "created":
          default:
            return row.createdMs;
        }
      };
      const aValue = value(a);
      const bValue = value(b);
      if (aValue == null && bValue == null) return a.name.localeCompare(b.name);
      if (aValue == null) return 1;
      if (bValue == null) return -1;
      return (aValue - bValue) * sortMultiplier;
    });
  }, [rows, search, sortDirection, sortKey, statusFilter]);

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this benchmark run?")) return;
    await deleteBenchmark(id);
    setSelectedRunIds((ids) => ids.filter((runId) => runId !== id));
    refetch();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const run = await importBenchmark({ name: file.name.replace(".json", ""), json_data: json });
      navigate(`/runs/${run.id}`);
    } catch (err) {
      alert(`Import failed: ${err}`);
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  const formatDate = (d: string | null) => {
    if (!d) return "-";
    return new Date(d).toLocaleString();
  };

  const formatShortDate = (d: string | null) => {
    if (!d) return "-";
    return new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  };

  const formatCompactDateTime = (d: string | null) => {
    if (!d) return "-";
    return new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  };

  const changeSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDirection((direction) => direction === "asc" ? "desc" : "asc");
      return;
    }
    setSortKey(key);
    setSortDirection(key === "ttfr" ? "asc" : "desc");
  };

  const sortLabel = (key: SortKey, label: string) => (
    <button className="table-sort" onClick={() => changeSort(key)}>
      {label}{sortKey === key ? (sortDirection === "asc" ? " ↑" : " ↓") : ""}
    </button>
  );

  const toggleSelected = (id: string) => {
    setSelectedRunIds((ids) =>
      ids.includes(id) ? ids.filter((runId) => runId !== id) : [...ids, id],
    );
  };

  const toggleAllVisible = () => {
    const visibleIds = visibleRows.map((row) => row.run.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedRunIds.includes(id));
    setSelectedRunIds((ids) => {
      if (allVisibleSelected) return ids.filter((id) => !visibleIds.includes(id));
      return Array.from(new Set([...ids, ...visibleIds]));
    });
  };

  const compareSelected = () => {
    if (selectedRunIds.length < 2) return;
    navigate(`/compare?ids=${selectedRunIds.join(",")}`);
  };

  if (isLoading) return <div className="text-muted">Loading...</div>;

  return (
    <div>
      <div className="flex-between mb-4">
        <h1 style={{ fontSize: "20px" }}>Benchmark Runs</h1>
        <div className="flex gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".json"
            onChange={handleImport}
            style={{ display: "none" }}
          />
          <button className="btn" onClick={() => fileInput.current?.click()}>
            Import JSON
          </button>
          <Link to="/new" className="btn btn-primary">
            New Benchmark
          </Link>
        </div>
      </div>

      {!runs?.length ? (
        <div className="card">
          <p className="text-muted">
            No benchmark runs yet. Start a new benchmark or import a JSON result file.
          </p>
        </div>
      ) : (
        <>
          <div className="dashboard-summary-band">
            <div className="dashboard-stat">
              <span className="dashboard-stat-label">Runs</span>
              <span className="dashboard-stat-value">{statusCounts.total}</span>
              <span className="dashboard-stat-detail">
                {statusCounts.completed} completed · {statusCounts.running} running · {statusCounts.failed} failed
              </span>
            </div>
            <div className="dashboard-stat">
              <span className="dashboard-stat-label">Fastest generation</span>
              <span className="dashboard-stat-value">
                {fastestRun?.bestGen != null ? `${formatNumber(fastestRun.bestGen)} t/s` : "-"}
              </span>
              <span className="dashboard-stat-detail">{fastestRun?.name ?? "No completed data"}</span>
            </div>
            <div className="dashboard-stat">
              <span className="dashboard-stat-label">Lowest TTFR</span>
              <span className="dashboard-stat-value">
                {lowestTtfrRun?.ttfr != null ? `${formatNumber(lowestTtfrRun.ttfr, 1)} ms` : "-"}
              </span>
              <span className="dashboard-stat-detail">{lowestTtfrRun?.name ?? "No latency data"}</span>
            </div>
            <div className="dashboard-stat">
              <span className="dashboard-stat-label">Latest run</span>
              <span className="dashboard-stat-value">{formatShortDate(latestRun?.run.created_at ?? null)}</span>
              <span className="dashboard-stat-detail">{latestRun?.name ?? "No runs"}</span>
            </div>
          </div>

          <div className="dashboard-controls">
            <div className="dashboard-search">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search runs or models"
                aria-label="Search runs or models"
              />
            </div>
            <div className="dashboard-filter-chips" aria-label="Status filters">
              {STATUS_FILTERS.map((filter) => (
                <button
                  key={filter.key}
                  className={`filter-chip ${statusFilter === filter.key ? "filter-chip-active" : ""}`}
                  onClick={() => setStatusFilter(filter.key)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            <button
              className="btn btn-primary"
              disabled={selectedRunIds.length < 2}
              onClick={compareSelected}
            >
              Compare selected
            </button>
          </div>

          <div className="dashboard-table-wrapper">
            <table className="table dashboard-table">
              <thead>
                <tr>
                  <th className="dashboard-select-col">
                    <input
                      type="checkbox"
                      aria-label="Select all visible runs"
                      checked={visibleRows.length > 0 && visibleRows.every((row) => selectedRunIds.includes(row.run.id))}
                      onChange={toggleAllVisible}
                    />
                  </th>
                  <th>Name</th>
                  <th>Test</th>
                  <th>Model</th>
                  <th>Status</th>
                  <th className="text-right">{sortLabel("bestGen", "Best gen")}</th>
                  <th className="text-right">{sortLabel("ttfr", "Lowest TTFR")}</th>
                  <th className="text-right">Tests</th>
                  <th className="text-right">{sortLabel("duration", "Duration")}</th>
                  <th>Progress</th>
                  <th>{sortLabel("created", "Created")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const run = row.run;
                  const isActive = run.status === "running" || run.status === "pending";
                  return (
                    <tr
                      key={run.id}
                      className="dashboard-row"
                      onClick={() => navigate(`/runs/${run.id}`)}
                    >
                      <td className="dashboard-select-col" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.name}`}
                          checked={selectedRunIds.includes(run.id)}
                          onChange={() => toggleSelected(run.id)}
                        />
                      </td>
                      <td>
                        <Link
                          to={`/runs/${run.id}`}
                          className="dashboard-run-link"
                          title={row.name}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {row.name}
                        </Link>
                        {run.status === "failed" && run.error_message && (
                          <div className="failure-preview">{run.error_message}</div>
                        )}
                      </td>
                      <td>
                        <span className={`benchmark-kind benchmark-kind-${row.testKind}`}>{row.testLabel}</span>
                        <span className="dashboard-test-detail">{row.testDetail}</span>
                      </td>
                      <td className="dashboard-model-cell text-muted text-sm" title={run.model}>
                        {run.model}
                      </td>
                      <td>
                        <span className={`status status-${run.status} dashboard-status`}>{run.status}</span>
                      </td>
                      <td className="mono text-right">
                        {row.bestGen != null ? `${formatNumber(row.bestGen)} t/s` : "-"}
                      </td>
                      <td className="mono text-right">
                        {row.ttfr != null ? `${formatNumber(row.ttfr, 1)} ms` : "-"}
                      </td>
                      <td className="mono text-right">{row.tests ?? "-"}</td>
                      <td className="mono text-right">{formatDuration(run.started_at, run.completed_at)}</td>
                      <td className="dashboard-progress-cell">
                        {isActive ? (
                          <ProgressIndicator
                            runId={run.id}
                            initialCurrent={run.progress_current}
                            initialTotal={run.progress_total}
                            initialPhase={run.progress_phase}
                            startedAt={run.started_at}
                            status={run.status}
                            onStatusChange={() => refetch()}
                          />
                        ) : (
                          <span className="text-muted text-sm">-</span>
                        )}
                      </td>
                      <td className="text-muted text-sm" title={formatDate(run.created_at)}>
                        {formatCompactDateTime(run.created_at)}
                      </td>
                      <td onClick={(event) => event.stopPropagation()}>
                        <button
                          className="row-action row-action-danger"
                          onClick={() => handleDelete(run.id)}
                          aria-label={`Delete ${row.name}`}
                          title="Delete run"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {visibleRows.length === 0 && (
            <div className="card dashboard-empty-filter">
              <p className="text-muted">No runs match the current search and status filters.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
