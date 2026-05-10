import { describe, expect, it } from "vitest";
import type { BenchmarkResult, BenchmarkRunDetail } from "./api";
import {
  coefficientOfVariation,
  compareMetricRows,
  formatDuration,
  rawRunCount,
  resultStability,
  summarizeRun,
} from "./metrics";

const baseResult: BenchmarkResult = {
  id: "r1",
  run_id: "run-a",
  started_at: "2026-05-09T10:00:00Z",
  completed_at: "2026-05-09T10:00:10Z",
  concurrency: 1,
  context_size: 0,
  prompt_size: 2048,
  response_size: 128,
  is_context_prefill_phase: false,
  pp_throughput_mean: 1200,
  pp_throughput_std: 60,
  tg_throughput_mean: 40,
  tg_throughput_std: 2,
  peak_throughput_mean: 48,
  peak_throughput_std: 1,
  ttfr_mean: 120,
  ttfr_std: 10,
  est_ppt_mean: 80,
  est_ppt_std: 4,
  e2e_ttft_mean: 180,
  e2e_ttft_std: 12,
  raw_values: { tg_throughput: [39, 40, 41], ttfr: [115, 120, 125] },
  timeseries: null,
};

function result(overrides: Partial<BenchmarkResult>): BenchmarkResult {
  return { ...baseResult, ...overrides };
}

function run(results: BenchmarkResult[]): BenchmarkRunDetail {
  return {
    id: "run-a",
    name: "fixture",
    status: "completed",
    model: "test-model",
    base_url: "imported",
    config: {
      pp: [2048],
      tg: [128],
      depth: [0],
      runs: 3,
      concurrency: [1],
      enable_prefix_caching: false,
      no_cache: false,
    },
    error_message: null,
    progress_current: 1,
    progress_total: 1,
    progress_phase: null,
    created_at: "2026-05-09T10:00:00Z",
    started_at: "2026-05-09T10:00:00Z",
    completed_at: "2026-05-09T10:02:05Z",
    results,
    raw_result: null,
    ai_analysis: null,
  };
}

describe("metric helpers", () => {
  it("formats run duration", () => {
    expect(formatDuration("2026-05-09T10:00:00Z", "2026-05-09T10:02:05Z")).toBe("2m 5s");
    expect(formatDuration(null, "2026-05-09T10:02:05Z")).toBe("-");
  });

  it("calculates coefficient of variation and stability", () => {
    expect(coefficientOfVariation(100, 8)).toBe(0.08);
    expect(resultStability(result({ tg_throughput_mean: 40, tg_throughput_std: 8 })).label).toBe("noisy");
    expect(resultStability(result({ tg_throughput_mean: null, tg_throughput_std: null })).label).toBe("n/a");
  });

  it("counts raw value samples", () => {
    expect(rawRunCount(baseResult)).toBe(3);
    expect(rawRunCount(result({ raw_values: null }))).toBe(0);
  });

  it("summarizes best and lowest run metrics", () => {
    const summary = summarizeRun(run([
      baseResult,
      result({ id: "r2", tg_throughput_mean: 44, ttfr_mean: 140, peak_throughput_mean: 55 }),
      result({ id: "r3", prompt_size: 4096, response_size: 0, tg_throughput_mean: null, pp_throughput_mean: 1800 }),
    ]));
    expect(summary.duration).toBe("2m 5s");
    expect(summary.totalTests).toBe(3);
    expect(summary.bestGeneration.value).toBe("44.00 t/s");
    expect(summary.bestPromptProcessing.value).toBe("1800.0 t/s");
    expect(summary.lowestTtfr.value).toBe("120.0 ms");
    expect(summary.highestPeak.value).toBe("55.0 t/s");
  });

  it("builds comparison deltas and missing config markers", () => {
    const rows = compareMetricRows(
      [
        { id: "a", name: "baseline", results: [baseResult] },
        { id: "b", name: "candidate", results: [result({ run_id: "b", tg_throughput_mean: 44 })] },
        { id: "c", name: "missing", results: [] },
      ],
      "tg_throughput_mean",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].values.b.delta).toBe(4);
    expect(rows[0].values.b.percent).toBe(10);
    expect(rows[0].values.b.improved).toBe(true);
    expect(rows[0].values.b.isBest).toBe(true);
    expect(rows[0].missingRunIds).toEqual(["c"]);
  });
});
