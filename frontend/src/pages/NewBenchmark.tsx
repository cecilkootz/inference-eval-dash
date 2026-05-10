import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { startBenchmark, fetchModels } from "../api";

const PRESETS: Record<string, { pp: string; tg: string; depth: string; runs: string; concurrency: string; enable_prefix_caching: boolean; no_cache: boolean }> = {
  "": { pp: "2048", tg: "128", depth: "0", runs: "3", concurrency: "1", enable_prefix_caching: false, no_cache: false },
  "Quick sanity check": { pp: "512", tg: "32", depth: "0", runs: "1", concurrency: "1", enable_prefix_caching: false, no_cache: false },
  "Standard throughput": { pp: "2048", tg: "128", depth: "0", runs: "3", concurrency: "1", enable_prefix_caching: false, no_cache: false },
  "Concurrency scaling": { pp: "2048", tg: "128", depth: "0", runs: "3", concurrency: "1,2,4,8", enable_prefix_caching: false, no_cache: false },
  "Context depth sweep": { pp: "2048", tg: "128", depth: "0,4096,8192,16384", runs: "3", concurrency: "1", enable_prefix_caching: false, no_cache: false },
  "Prefix caching test": { pp: "2048", tg: "128", depth: "0,4096", runs: "3", concurrency: "1,2", enable_prefix_caching: true, no_cache: false },
  "Full benchmark suite": { pp: "2048", tg: "128", depth: "4096,8192,16384,32768", runs: "3", concurrency: "1,2,4", enable_prefix_caching: true, no_cache: false },
};

export default function NewBenchmark() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [preset, setPreset] = useState("");

  const [models, setModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState("");
  const [manualModel, setManualModel] = useState(false);

  const [form, setForm] = useState({
    benchmark_type: "llama_benchy",
    name: "",
    base_url: "http://192.168.2.21:8000/v1",
    model: "",
    pp: "2048",
    tg: "128",
    depth: "0",
    runs: "3",
    concurrency: "1",
    enable_prefix_caching: false,
    no_cache: false,
    api_key: "",
    tool_eval_backend: "vllm",
    tool_eval_short: true,
    tool_eval_hardmode: false,
    tool_eval_perf: false,
    tool_eval_no_warmup: false,
    tool_eval_scenarios: "",
    tool_eval_categories: "",
    tool_eval_trials: "1",
    tool_eval_parallel: "1",
    tool_eval_timeout: "60",
    tool_eval_max_turns: "8",
    tool_eval_seed: "",
    tool_eval_temperature: "0",
  });

  const parseList = (s: string) => s.split(/[,\s]+/).filter(Boolean).map(Number);
  const parseStringList = (s: string) => s.split(/[,\s]+/).map((v) => v.trim()).filter(Boolean);

  const applyPreset = (name: string) => {
    setPreset(name);
    if (name && PRESETS[name]) {
      const p = PRESETS[name];
      setForm((f) => ({ ...f, ...p }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const run = await startBenchmark({
        name: form.name || undefined,
        base_url: form.base_url,
        model: form.model,
        config: form.benchmark_type === "tool_eval_bench"
          ? {
              benchmark_type: "tool_eval_bench",
              pp: [2048],
              tg: [128],
              depth: [0],
              runs: 1,
              concurrency: [1],
              enable_prefix_caching: false,
              no_cache: false,
              api_key: form.api_key || undefined,
              tool_eval_backend: form.tool_eval_backend,
              tool_eval_short: form.tool_eval_short,
              tool_eval_hardmode: form.tool_eval_hardmode,
              tool_eval_perf: form.tool_eval_perf,
              tool_eval_no_warmup: form.tool_eval_no_warmup,
              tool_eval_scenarios: parseStringList(form.tool_eval_scenarios),
              tool_eval_categories: parseStringList(form.tool_eval_categories),
              tool_eval_trials: Number(form.tool_eval_trials),
              tool_eval_parallel: Number(form.tool_eval_parallel),
              tool_eval_timeout: Number(form.tool_eval_timeout),
              tool_eval_max_turns: Number(form.tool_eval_max_turns),
              tool_eval_seed: form.tool_eval_seed ? Number(form.tool_eval_seed) : undefined,
              tool_eval_temperature: Number(form.tool_eval_temperature),
            }
          : {
              benchmark_type: "llama_benchy",
              pp: parseList(form.pp),
              tg: parseList(form.tg),
              depth: parseList(form.depth),
              runs: Number(form.runs),
              concurrency: parseList(form.concurrency),
              enable_prefix_caching: form.enable_prefix_caching,
              no_cache: form.no_cache,
              api_key: form.api_key || undefined,
            },
      });
      navigate(`/runs/${run.id}`);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const update = (field: string, value: string | boolean) =>
    setForm((f) => ({ ...f, [field]: value }));

  const handleFetchModels = async () => {
    setModelsLoading(true);
    setModelsError("");
    try {
      const result = await fetchModels(form.base_url, form.api_key || undefined);
      setModels(result);
      setManualModel(false);
      if (result.length > 0 && !form.model) {
        update("model", result[0]);
      }
    } catch (err) {
      setModelsError(String(err));
      setModels([]);
    } finally {
      setModelsLoading(false);
    }
  };

  return (
    <div>
      <h1 style={{ fontSize: "20px", marginBottom: "16px" }}>New Benchmark</h1>
      <form onSubmit={handleSubmit} className="card" style={{ maxWidth: "600px" }}>
        <div className="form-group">
          <label>Benchmark Type</label>
          <select
            value={form.benchmark_type}
            onChange={(e) => update("benchmark_type", e.target.value)}
          >
            <option value="llama_benchy">Throughput (llama-benchy)</option>
            <option value="tool_eval_bench">Tool calling (tool-eval-bench)</option>
          </select>
        </div>

        {form.benchmark_type === "llama_benchy" && (
          <div className="form-group">
          <label>Preset</label>
          <select
            value={preset}
            onChange={(e) => applyPreset(e.target.value)}
            style={{
              width: "100%",
              padding: "10px 14px",
              borderRadius: "8px",
              border: "1px solid var(--border)",
              background: "var(--bg-primary)",
              color: "var(--text-primary)",
              fontSize: "14px",
            }}
          >
            <option value="">Custom configuration</option>
            {Object.keys(PRESETS).filter(Boolean).map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>
        )}

        <div className="form-group">
          <label>Name (optional)</label>
          <input value={form.name} onChange={(e) => update("name", e.target.value)} placeholder="My benchmark run" />
        </div>

        <div className="form-row">
          <div className="form-group">
            <label>Base URL *</label>
            <input value={form.base_url} onChange={(e) => update("base_url", e.target.value)} required />
          </div>
          <div className="form-group">
            <label style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              Model *
              <button
                type="button"
                onClick={handleFetchModels}
                disabled={modelsLoading || !form.base_url}
                style={{
                  fontSize: "12px",
                  padding: "2px 8px",
                  borderRadius: "4px",
                  border: "1px solid var(--border)",
                  background: "var(--bg-primary)",
                  color: "var(--text-primary)",
                  cursor: modelsLoading ? "wait" : "pointer",
                }}
              >
                {modelsLoading ? "Fetching..." : "Fetch Models"}
              </button>
              {models.length > 0 && (
                <button
                  type="button"
                  onClick={() => setManualModel(!manualModel)}
                  style={{
                    fontSize: "12px",
                    padding: "2px 8px",
                    borderRadius: "4px",
                    border: "1px solid var(--border)",
                    background: "var(--bg-primary)",
                    color: "var(--text-primary)",
                    cursor: "pointer",
                  }}
                >
                  {manualModel ? "Use List" : "Manual"}
                </button>
              )}
            </label>
            {models.length > 0 && !manualModel ? (
              <select
                value={form.model}
                onChange={(e) => update("model", e.target.value)}
                required
              >
                {!models.includes(form.model) && <option value="">Select a model</option>}
                {models.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input value={form.model} onChange={(e) => update("model", e.target.value)} required placeholder="meta-llama/Llama-3-8B" />
            )}
            {modelsError && (
              <p style={{ color: "var(--danger)", fontSize: "12px", marginTop: "4px", wordBreak: "break-word" }}>
                {modelsError}
              </p>
            )}
          </div>
        </div>

        {form.benchmark_type === "llama_benchy" ? (
          <>
            <div className="form-row">
              <div className="form-group">
                <label>Prompt tokens (--pp)</label>
                <input value={form.pp} onChange={(e) => update("pp", e.target.value)} placeholder="2048 or 512,1024,2048" />
              </div>
              <div className="form-group">
                <label>Generation tokens (--tg)</label>
                <input value={form.tg} onChange={(e) => update("tg", e.target.value)} placeholder="128 or 32,64,128" />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Context depth (--depth)</label>
                <input value={form.depth} onChange={(e) => update("depth", e.target.value)} placeholder="0 or 0,4096,8192" />
              </div>
              <div className="form-group">
                <label>Concurrency</label>
                <input value={form.concurrency} onChange={(e) => update("concurrency", e.target.value)} placeholder="1 or 1,2,4" />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Runs per test</label>
                <input type="number" value={form.runs} onChange={(e) => update("runs", e.target.value)} min="1" max="100" />
              </div>
              <div className="form-group">
                <label>API Key (optional)</label>
                <input type="password" value={form.api_key} onChange={(e) => update("api_key", e.target.value)} placeholder="Leave empty for no auth" />
              </div>
            </div>

            <div className="form-row" style={{ marginBottom: "16px" }}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.enable_prefix_caching}
                  onChange={(e) => update("enable_prefix_caching", e.target.checked)}
                />
                Enable prefix caching
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.no_cache}
                  onChange={(e) => update("no_cache", e.target.checked)}
                />
                Disable caching (--no-cache)
              </label>
            </div>
          </>
        ) : (
          <>
            <div className="form-row">
              <div className="form-group">
                <label>Backend</label>
                <select value={form.tool_eval_backend} onChange={(e) => update("tool_eval_backend", e.target.value)}>
                  <option value="vllm">vLLM / SGLang / TGI</option>
                  <option value="litellm">LiteLLM / Ollama</option>
                  <option value="llamacpp">llama.cpp</option>
                </select>
              </div>
              <div className="form-group">
                <label>API Key (optional)</label>
                <input type="password" value={form.api_key} onChange={(e) => update("api_key", e.target.value)} placeholder="Leave empty for no auth" />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Scenarios (optional)</label>
                <input value={form.tool_eval_scenarios} onChange={(e) => update("tool_eval_scenarios", e.target.value)} placeholder="TC-01 TC-02 TC-03" />
              </div>
              <div className="form-group">
                <label>Categories (optional)</label>
                <input value={form.tool_eval_categories} onChange={(e) => update("tool_eval_categories", e.target.value)} placeholder="A K O" />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Trials</label>
                <input type="number" value={form.tool_eval_trials} onChange={(e) => update("tool_eval_trials", e.target.value)} min="1" max="20" />
              </div>
              <div className="form-group">
                <label>Parallel scenarios</label>
                <input type="number" value={form.tool_eval_parallel} onChange={(e) => update("tool_eval_parallel", e.target.value)} min="1" max="32" />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Timeout per request</label>
                <input type="number" value={form.tool_eval_timeout} onChange={(e) => update("tool_eval_timeout", e.target.value)} min="1" />
              </div>
              <div className="form-group">
                <label>Max turns</label>
                <input type="number" value={form.tool_eval_max_turns} onChange={(e) => update("tool_eval_max_turns", e.target.value)} min="1" max="50" />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Seed (optional)</label>
                <input type="number" value={form.tool_eval_seed} onChange={(e) => update("tool_eval_seed", e.target.value)} />
              </div>
              <div className="form-group">
                <label>Temperature</label>
                <input type="number" value={form.tool_eval_temperature} onChange={(e) => update("tool_eval_temperature", e.target.value)} min="0" step="0.1" />
              </div>
            </div>

            <div className="form-row" style={{ marginBottom: "16px" }}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.tool_eval_short}
                  onChange={(e) => update("tool_eval_short", e.target.checked)}
                />
                Core 15 only (--short)
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.tool_eval_hardmode}
                  onChange={(e) => update("tool_eval_hardmode", e.target.checked)}
                />
                Include hard mode
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.tool_eval_perf}
                  onChange={(e) => update("tool_eval_perf", e.target.checked)}
                />
                Include perf
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.tool_eval_no_warmup}
                  onChange={(e) => update("tool_eval_no_warmup", e.target.checked)}
                />
                Skip warmup
              </label>
            </div>
          </>
        )}

        {error && <p style={{ color: "var(--danger)", marginBottom: "12px", fontSize: "14px" }}>{error}</p>}

        <button type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? "Starting..." : "Start Benchmark"}
        </button>
      </form>
    </div>
  );
}
