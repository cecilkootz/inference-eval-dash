import type { BenchmarkResult, BenchmarkRun, BenchmarkRunDetail } from "./api";

export type MetricKey =
  | "tg_throughput"
  | "pp_throughput"
  | "peak_throughput"
  | "ttfr"
  | "est_ppt"
  | "e2e_ttft";

export type MetricField =
  | "tg_throughput_mean"
  | "pp_throughput_mean"
  | "peak_throughput_mean"
  | "ttfr_mean"
  | "est_ppt_mean"
  | "e2e_ttft_mean";

export interface MetricValue {
  mean: number | null;
  std: number | null;
}

export interface SummaryMetric {
  label: string;
  value: string;
  detail?: string;
}

export interface RunSummary {
  duration: string;
  totalTests: number;
  bestGeneration: SummaryMetric;
  bestPromptProcessing: SummaryMetric;
  lowestTtfr: SummaryMetric;
  lowestE2eTtft: SummaryMetric;
  highestPeak: SummaryMetric;
}

export interface StabilityInfo {
  label: "stable" | "variable" | "noisy" | "n/a";
  coefficient: number | null;
  className: string;
}

export interface ComparisonDelta {
  value: number | null;
  delta: number | null;
  percent: number | null;
  improved: boolean | null;
  isBest: boolean;
  isWorst: boolean;
}

export interface ComparisonRow {
  key: string;
  label: string;
  values: Record<string, ComparisonDelta>;
  missingRunIds: string[];
}

export interface ScalingPoint {
  label: string;
  value: string;
  detail: string;
  status: "good" | "warning" | "neutral";
}

const HIGHER_IS_BETTER: Record<MetricField, boolean> = {
  tg_throughput_mean: true,
  pp_throughput_mean: true,
  peak_throughput_mean: true,
  ttfr_mean: false,
  est_ppt_mean: false,
  e2e_ttft_mean: false,
};

export function metricValue(result: BenchmarkResult, metric: MetricKey): MetricValue {
  return {
    mean: result[`${metric}_mean`],
    std: result[`${metric}_std`],
  };
}

export function coefficientOfVariation(mean: number | null, std: number | null): number | null {
  if (mean == null || std == null || mean === 0) return null;
  return Math.abs(std / mean);
}

export function stabilityForMetric(mean: number | null, std: number | null): StabilityInfo {
  const coefficient = coefficientOfVariation(mean, std);
  if (coefficient == null) return { label: "n/a", coefficient: null, className: "stability-na" };
  if (coefficient >= 0.15) return { label: "noisy", coefficient, className: "stability-noisy" };
  if (coefficient >= 0.05) return { label: "variable", coefficient, className: "stability-variable" };
  return { label: "stable", coefficient, className: "stability-stable" };
}

export function resultPrimaryMetric(result: BenchmarkResult): MetricValue {
  if (result.is_context_prefill_phase || (result.prompt_size > 0 && result.response_size === 0)) {
    return metricValue(result, "pp_throughput");
  }
  return metricValue(result, "tg_throughput");
}

export function resultStability(result: BenchmarkResult): StabilityInfo {
  const primary = resultPrimaryMetric(result);
  return stabilityForMetric(primary.mean, primary.std);
}

export function rawRunCount(result: BenchmarkResult): number {
  if (!result.raw_values) return 0;
  return Math.max(0, ...Object.values(result.raw_values).map((values) => values.length));
}

export function formatDuration(start: string | null, end: string | null): string {
  if (!start || !end) return "-";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "-";
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return value.toFixed(decimals);
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${value.toFixed(decimals)}%`;
}

export function testKey(result: BenchmarkResult): string {
  return [
    result.concurrency,
    result.context_size,
    result.prompt_size,
    result.response_size,
    result.is_context_prefill_phase ? "prefill" : "generate",
  ].join("|");
}

export function testLabel(result: BenchmarkResult): string {
  const phase = result.is_context_prefill_phase ? "prefill" : "generate";
  return `${phase} c${result.concurrency} d${result.context_size} pp${result.prompt_size} tg${result.response_size}`;
}

function bestResult(
  results: BenchmarkResult[],
  metric: MetricKey,
  higherIsBetter: boolean,
): BenchmarkResult | null {
  let best: BenchmarkResult | null = null;
  for (const result of results) {
    const value = metricValue(result, metric).mean;
    if (value == null) continue;
    if (!best) {
      best = result;
      continue;
    }
    const bestValue = metricValue(best, metric).mean;
    if (bestValue == null || (higherIsBetter ? value > bestValue : value < bestValue)) {
      best = result;
    }
  }
  return best;
}

function summaryMetric(
  label: string,
  result: BenchmarkResult | null,
  metric: MetricKey,
  unit: string,
  decimals = 2,
): SummaryMetric {
  if (!result) return { label, value: "-", detail: "No data" };
  const value = metricValue(result, metric).mean;
  return {
    label,
    value: value == null ? "-" : `${formatNumber(value, decimals)} ${unit}`,
    detail: testLabel(result),
  };
}

export function summarizeRun(run: BenchmarkRunDetail): RunSummary {
  const nonPrefill = run.results.filter((result) => !result.is_context_prefill_phase);
  return {
    duration: formatDuration(run.started_at, run.completed_at),
    totalTests: run.results.length,
    bestGeneration: summaryMetric("Best generation", bestResult(nonPrefill, "tg_throughput", true), "tg_throughput", "t/s"),
    bestPromptProcessing: summaryMetric("Best prompt processing", bestResult(run.results, "pp_throughput", true), "pp_throughput", "t/s", 1),
    lowestTtfr: summaryMetric("Lowest TTFR", bestResult(nonPrefill, "ttfr", false), "ttfr", "ms", 1),
    lowestE2eTtft: summaryMetric("Lowest E2E TTFT", bestResult(nonPrefill, "e2e_ttft", false), "e2e_ttft", "ms", 1),
    highestPeak: summaryMetric("Highest peak", bestResult(run.results, "peak_throughput", true), "peak_throughput", "t/s", 1),
  };
}

export function dashboardSummary(run: BenchmarkRunDetail): string {
  const summary = summarizeRun(run);
  return `${summary.totalTests} tests · ${summary.bestGeneration.value} gen · ${summary.lowestTtfr.value} TTFR`;
}

export function compareMetricRows(
  runs: Array<{ id: string; name: string | null; results: BenchmarkResult[] }>,
  metric: MetricField,
): ComparisonRow[] {
  const orderedKeys: string[] = [];
  const samples = new Map<string, BenchmarkResult>();
  for (const run of runs) {
    for (const result of run.results.filter((item) => !item.is_context_prefill_phase)) {
      const key = testKey(result);
      if (!samples.has(key)) {
        samples.set(key, result);
        orderedKeys.push(key);
      }
    }
  }

  const baseline = runs[0];
  const higherIsBetter = HIGHER_IS_BETTER[metric];
  return orderedKeys.map((key) => {
    const values: Record<string, ComparisonDelta> = {};
    const numericValues: Array<{ runId: string; value: number }> = [];
    const baselineValue = baseline?.results.find((result) => testKey(result) === key)?.[metric] ?? null;
    const missingRunIds: string[] = [];

    for (const run of runs) {
      const value = run.results.find((result) => !result.is_context_prefill_phase && testKey(result) === key)?.[metric] ?? null;
      if (value == null) {
        missingRunIds.push(run.id);
      } else {
        numericValues.push({ runId: run.id, value });
      }
      const delta = value != null && baselineValue != null ? value - baselineValue : null;
      const percent = delta != null && baselineValue !== 0 && baselineValue != null ? (delta / baselineValue) * 100 : null;
      const improved = delta == null ? null : higherIsBetter ? delta > 0 : delta < 0;
      values[run.id] = { value, delta, percent, improved, isBest: false, isWorst: false };
    }

    if (numericValues.length > 0) {
      const sorted = [...numericValues].sort((a, b) => higherIsBetter ? b.value - a.value : a.value - b.value);
      values[sorted[0].runId].isBest = true;
      values[sorted[sorted.length - 1].runId].isWorst = true;
    }

    return {
      key,
      label: samples.get(key) ? testLabel(samples.get(key)!) : key,
      values,
      missingRunIds,
    };
  });
}

export function concurrencyScaling(results: BenchmarkResult[]): ScalingPoint[] {
  const byConfig = new Map<string, BenchmarkResult[]>();
  for (const result of results.filter((item) => !item.is_context_prefill_phase && item.tg_throughput_mean != null)) {
    const key = `${result.context_size}|${result.prompt_size}|${result.response_size}`;
    byConfig.set(key, [...(byConfig.get(key) ?? []), result]);
  }

  const points: ScalingPoint[] = [];
  for (const group of byConfig.values()) {
    const baseline = group.find((result) => result.concurrency === 1);
    if (!baseline?.tg_throughput_mean) continue;
    for (const result of group.filter((item) => item.concurrency > 1 && item.tg_throughput_mean != null)) {
      const expected = baseline.tg_throughput_mean * result.concurrency;
      const efficiency = expected > 0 ? (result.tg_throughput_mean! / expected) * 100 : null;
      if (efficiency == null) continue;
      points.push({
        label: `c${result.concurrency} d${result.context_size} pp${result.prompt_size} tg${result.response_size}`,
        value: formatPercent(efficiency),
        detail: `${formatNumber(result.tg_throughput_mean)} t/s vs ideal ${formatNumber(expected)} t/s`,
        status: efficiency >= 75 ? "good" : efficiency >= 50 ? "warning" : "neutral",
      });
    }
  }
  return points;
}

export function contextDepthDegradation(results: BenchmarkResult[]): ScalingPoint[] {
  const byConfig = new Map<string, BenchmarkResult[]>();
  for (const result of results.filter((item) => !item.is_context_prefill_phase && item.tg_throughput_mean != null)) {
    const key = `${result.concurrency}|${result.prompt_size}|${result.response_size}`;
    byConfig.set(key, [...(byConfig.get(key) ?? []), result]);
  }

  const points: ScalingPoint[] = [];
  for (const group of byConfig.values()) {
    const baseline = group.find((result) => result.context_size === 0);
    if (!baseline?.tg_throughput_mean) continue;
    for (const result of group.filter((item) => item.context_size > 0 && item.tg_throughput_mean != null)) {
      const retained = (result.tg_throughput_mean! / baseline.tg_throughput_mean) * 100;
      points.push({
        label: `d${result.context_size} c${result.concurrency} pp${result.prompt_size} tg${result.response_size}`,
        value: formatPercent(retained),
        detail: `${formatNumber(result.tg_throughput_mean)} t/s vs d0 ${formatNumber(baseline.tg_throughput_mean)} t/s`,
        status: retained >= 85 ? "good" : retained >= 65 ? "warning" : "neutral",
      });
    }
  }
  return points;
}

export function prefixCachingBenefit(results: BenchmarkResult[]): ScalingPoint[] {
  const prefill = results.filter((result) => result.is_context_prefill_phase);
  return prefill.map((result) => ({
    label: `prefill d${result.context_size} c${result.concurrency}`,
    value: result.pp_throughput_mean == null ? "-" : `${formatNumber(result.pp_throughput_mean, 1)} t/s`,
    detail: `${rawRunCount(result) || "No"} raw samples captured`,
    status: result.pp_throughput_mean != null ? "good" : "neutral",
  }));
}

export function runDisplayName(run: Pick<BenchmarkRun, "id" | "name">): string {
  return run.name || run.id.slice(0, 8);
}
