const API_BASE = import.meta.env.VITE_API_URL || "";

export interface BenchmarkConfig {
  benchmark_type?: "llama_benchy" | "tool_eval_bench";
  pp: number[];
  tg: number[];
  depth: number[];
  runs: number;
  concurrency: number[];
  latency_mode?: string;
  enable_prefix_caching: boolean;
  no_cache: boolean;
  api_key?: string;
  tool_eval_backend?: string;
  tool_eval_short?: boolean;
  tool_eval_hardmode?: boolean;
  tool_eval_perf?: boolean;
  tool_eval_no_warmup?: boolean;
  tool_eval_scenarios?: string[];
  tool_eval_categories?: string[];
  tool_eval_trials?: number;
  tool_eval_parallel?: number;
  tool_eval_timeout?: number;
  tool_eval_max_turns?: number;
  tool_eval_seed?: number;
  tool_eval_temperature?: number;
}

export interface BenchmarkRun {
  id: string;
  name: string | null;
  status: string;
  model: string;
  base_url: string;
  config: BenchmarkConfig;
  error_message: string | null;
  progress_current: number;
  progress_total: number;
  progress_phase: string | null;
  created_at: string | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface BenchmarkResult {
  id: string;
  run_id: string;
  started_at: string | null;
  completed_at: string | null;
  concurrency: number;
  context_size: number;
  prompt_size: number;
  response_size: number;
  is_context_prefill_phase: boolean;
  pp_throughput_mean: number | null;
  pp_throughput_std: number | null;
  tg_throughput_mean: number | null;
  tg_throughput_std: number | null;
  peak_throughput_mean: number | null;
  peak_throughput_std: number | null;
  ttfr_mean: number | null;
  ttfr_std: number | null;
  est_ppt_mean: number | null;
  est_ppt_std: number | null;
  e2e_ttft_mean: number | null;
  e2e_ttft_std: number | null;
  raw_values: Record<string, number[]> | null;
  timeseries: number[][][][] | null;
}

export interface BenchmarkRunDetail extends BenchmarkRun {
  results: BenchmarkResult[];
  raw_result: Record<string, unknown> | null;
  log_output?: string[] | null;
  ai_analysis?: string | null;
}

export async function listBenchmarks(): Promise<BenchmarkRun[]> {
  const res = await fetch(`${API_BASE}/api/benchmarks`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function getBenchmark(id: string): Promise<BenchmarkRunDetail> {
  const res = await fetch(`${API_BASE}/api/benchmarks/${id}`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function startBenchmark(data: {
  name?: string;
  base_url: string;
  model: string;
  config?: Partial<BenchmarkConfig>;
}): Promise<BenchmarkRun> {
  const res = await fetch(`${API_BASE}/api/benchmarks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function cancelBenchmark(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/benchmarks/${id}/cancel`, {
    method: "POST",
  });
  if (!res.ok) throw new Error(await res.text());
}

export async function deleteBenchmark(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/benchmarks/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await res.text());
}

export async function importBenchmark(data: {
  name?: string;
  json_data: Record<string, unknown>;
}): Promise<BenchmarkRun> {
  const res = await fetch(`${API_BASE}/api/benchmarks/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function compareBenchmarks(
  ids: string[]
): Promise<{
  runs: Array<{ id: string; name: string; model: string; created_at: string; results: BenchmarkResult[] }>;
  ai_analysis?: string | null;
}> {
  const res = await fetch(
    `${API_BASE}/api/benchmarks/compare?ids=${ids.join(",")}`
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export function streamBenchmark(
  id: string,
  onEvent: (event: { type: string; [key: string]: unknown }) => void,
  onError?: () => void
): () => void {
  const source = new EventSource(`${API_BASE}/api/benchmarks/${id}/stream`);
  let consecutiveErrors = 0;
  const MAX_ERRORS = 5;

  const handler = (e: MessageEvent) => {
    consecutiveErrors = 0;
    try {
      onEvent(JSON.parse(e.data));
    } catch {
      return;
    }
  };

  source.addEventListener("status", handler);
  source.addEventListener("progress", handler);
  source.addEventListener("log", handler);
  source.addEventListener("heartbeat", () => { consecutiveErrors = 0; });
  source.onerror = () => {
    consecutiveErrors++;
    if (consecutiveErrors >= MAX_ERRORS) {
      source.close();
      onError?.();
    }
    // Otherwise let the browser auto-reconnect
  };

  return () => source.close();
}

export async function getLogs(id: string): Promise<string[]> {
  const res = await fetch(`${API_BASE}/api/benchmarks/${id}/logs`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function fetchModels(base_url: string, api_key?: string): Promise<string[]> {
  const res = await fetch(`${API_BASE}/api/fetch-models`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base_url, api_key: api_key || undefined }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text);
  }
  const data = await res.json();
  return data.models;
}

export async function getAppConfig(): Promise<{ ai_configured: boolean; ai_model: string }> {
  const res = await fetch(`${API_BASE}/api/config`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function explainResults(
  context: string,
  options?: {
    runId?: string;
    compareRunIds?: string[];
    regenerate?: boolean;
  }
): Promise<{ explanation: string }> {
  const body: Record<string, unknown> = { context };
  if (options?.runId) body.run_id = options.runId;
  if (options?.compareRunIds?.length) body.compare_run_ids = options.compareRunIds;
  if (options?.regenerate) body.regenerate = true;
  const res = await fetch(`${API_BASE}/api/explain`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export function describeTest(r: BenchmarkResult): string {
  const parts: string[] = [];

  if (r.is_context_prefill_phase) {
    parts.push(`Prefill ${r.context_size.toLocaleString()} tokens of cached context`);
  } else if (r.context_size > 0) {
    parts.push(`Generate ${r.response_size} tokens with ${r.context_size.toLocaleString()}-token context`);
  } else {
    parts.push(`Generate ${r.response_size} tokens from a ${r.prompt_size.toLocaleString()}-token prompt`);
  }

  if (r.concurrency > 1) {
    parts.push(`${r.concurrency} concurrent requests`);
  } else {
    parts.push("single request");
  }

  return parts.join(", ");
}

export function cliTestName(r: BenchmarkResult): string {
  let name: string;
  if (r.is_context_prefill_phase) {
    name = `prefill d${r.context_size}`;
  } else if (r.prompt_size > 0 && r.response_size === 0) {
    name = `pp${r.prompt_size}`;
    if (r.context_size > 0) name += ` @ d${r.context_size}`;
  } else if (r.response_size > 0 && r.prompt_size === 0) {
    name = `tg${r.response_size}`;
    if (r.context_size > 0) name += ` @ d${r.context_size}`;
  } else {
    name = `pp${r.prompt_size}+tg${r.response_size}`;
    if (r.context_size > 0) name += ` @ d${r.context_size}`;
  }
  if (r.concurrency > 1) name += ` x${r.concurrency}`;
  return name;
}

export function describeCliTest(r: BenchmarkResult): string {
  const parts: string[] = [];
  if (r.is_context_prefill_phase) {
    parts.push(`Prefill ${r.context_size.toLocaleString()} tokens of cached context`);
  } else if (r.prompt_size > 0 && r.response_size === 0) {
    parts.push(`Prompt processing ${r.prompt_size.toLocaleString()} tokens`);
    if (r.context_size > 0) parts.push(`at context depth ${r.context_size.toLocaleString()}`);
  } else if (r.response_size > 0 && r.prompt_size === 0) {
    parts.push(`Generate ${r.response_size} tokens`);
    if (r.context_size > 0) parts.push(`at context depth ${r.context_size.toLocaleString()}`);
  } else {
    parts.push(`Process ${r.prompt_size.toLocaleString()} prompt tokens, generate ${r.response_size} tokens`);
    if (r.context_size > 0) parts.push(`at context depth ${r.context_size.toLocaleString()}`);
  }
  if (r.concurrency > 1) parts.push(`with ${r.concurrency} concurrent requests`);
  return parts.join(" ");
}

export function isPpTest(r: BenchmarkResult): boolean {
  return r.is_context_prefill_phase || (r.prompt_size > 0 && r.response_size === 0);
}

export function fmtVal(mean: number | null, std: number | null, decimals = 2): string {
  if (mean == null) return "";
  const m = mean.toFixed(decimals);
  if (std != null && std > 0) return `${m} \u00b1 ${std.toFixed(decimals)}`;
  return m;
}

export function formatResultsForAI(
  results: BenchmarkResult[],
  runName?: string | null,
  model?: string
): string {
  let text = "";
  if (runName) text += `Benchmark: ${runName}\n`;
  if (model) text += `Model: ${model}\n`;
  text += "\nResults:\n";
  for (const r of results) {
    text += `\n- ${describeTest(r)}:\n`;
    if (r.pp_throughput_mean != null)
      text += `  Prompt processing: ${r.pp_throughput_mean.toFixed(1)} t/s (±${(r.pp_throughput_std || 0).toFixed(1)})\n`;
    if (r.tg_throughput_mean != null)
      text += `  Token generation: ${r.tg_throughput_mean.toFixed(2)} t/s (±${(r.tg_throughput_std || 0).toFixed(2)})\n`;
    if (r.ttfr_mean != null)
      text += `  Time to first response: ${r.ttfr_mean.toFixed(1)} ms (±${(r.ttfr_std || 0).toFixed(1)})\n`;
    if (r.e2e_ttft_mean != null)
      text += `  End-to-end TTFT: ${r.e2e_ttft_mean.toFixed(1)} ms (±${(r.e2e_ttft_std || 0).toFixed(1)})\n`;
    if (r.peak_throughput_mean != null)
      text += `  Peak throughput: ${r.peak_throughput_mean.toFixed(1)} t/s\n`;
  }
  return text;
}
