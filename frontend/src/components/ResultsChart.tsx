import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ErrorBar,
  LineChart,
  Line,
} from "recharts";
import type { BenchmarkResult } from "../api";

interface Props {
  results: BenchmarkResult[];
  title?: string;
}

export function ThroughputChart({ results, title }: Props) {
  const data = results
    .map((r) => ({
      label: `c${r.concurrency} d${r.context_size} pp${r.prompt_size}`,
      "PP t/s": r.pp_throughput_mean ? Math.round(r.pp_throughput_mean) : 0,
      ppStd: r.pp_throughput_std || 0,
      "TG t/s": r.tg_throughput_mean ? Math.round(r.tg_throughput_mean * 100) / 100 : 0,
      tgStd: r.tg_throughput_std || 0,
    }));

  return (
    <div className="card chart-card">
      <h2>{title || "Throughput"}</h2>
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#2d333b" />
          <XAxis dataKey="label" tick={{ fill: "#8b949e", fontSize: 12 }} />
          <YAxis tick={{ fill: "#8b949e", fontSize: 12 }} />
          <Tooltip
            contentStyle={{ background: "#1c2128", border: "1px solid #2d333b", borderRadius: 6 }}
          />
          <Legend />
          <Bar dataKey="PP t/s" fill="#58a6ff">
            <ErrorBar dataKey="ppStd" width={4} stroke="#58a6ff" />
          </Bar>
          <Bar dataKey="TG t/s" fill="#3fb950">
            <ErrorBar dataKey="tgStd" width={4} stroke="#3fb950" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function LatencyChart({ results, title }: Props) {
  const data = results
    .map((r) => ({
      label: `c${r.concurrency} d${r.context_size} pp${r.prompt_size}`,
      "TTFR (ms)": r.ttfr_mean ? Math.round(r.ttfr_mean * 100) / 100 : 0,
      ttfrStd: r.ttfr_std || 0,
      "E2E TTFT (ms)": r.e2e_ttft_mean ? Math.round(r.e2e_ttft_mean * 100) / 100 : 0,
      ttftStd: r.e2e_ttft_std || 0,
    }));

  return (
    <div className="card chart-card">
      <h2>{title || "Latency"}</h2>
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#2d333b" />
          <XAxis dataKey="label" tick={{ fill: "#8b949e", fontSize: 12 }} />
          <YAxis tick={{ fill: "#8b949e", fontSize: 12 }} />
          <Tooltip
            contentStyle={{ background: "#1c2128", border: "1px solid #2d333b", borderRadius: 6 }}
          />
          <Legend />
          <Bar dataKey="TTFR (ms)" fill="#d29922">
            <ErrorBar dataKey="ttfrStd" width={4} stroke="#d29922" />
          </Bar>
          <Bar dataKey="E2E TTFT (ms)" fill="#f78166">
            <ErrorBar dataKey="ttftStd" width={4} stroke="#f78166" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TimeseriesChart({ result }: { result: BenchmarkResult }) {
  if (!result.timeseries || result.timeseries.length === 0) return null;

  // timeseries is array of runs, each run is array of [time, tokens] pairs
  // Flatten first run for display
  const firstRun = result.timeseries[0];
  if (!firstRun || !Array.isArray(firstRun)) return null;

  const flatData = (Array.isArray(firstRun[0]) && Array.isArray(firstRun[0][0]))
    ? firstRun[0] // nested: run -> request -> points
    : firstRun;    // flat: run -> points

  const data = (flatData as number[][]).map((point) => ({
    time: Math.round((point[0] as number) * 1000) / 1000,
    tokens: point[1] as number,
  }));

  return (
    <div className="card chart-card">
      <h2>
        Throughput Over Time (c{result.concurrency} d{result.context_size} pp{result.prompt_size})
      </h2>
      <ResponsiveContainer width="100%" height={250}>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#2d333b" />
          <XAxis dataKey="time" tick={{ fill: "#8b949e", fontSize: 12 }} label={{ value: "Time (s)", position: "bottom", fill: "#8b949e" }} />
          <YAxis tick={{ fill: "#8b949e", fontSize: 12 }} label={{ value: "Tokens", angle: -90, position: "insideLeft", fill: "#8b949e" }} />
          <Tooltip contentStyle={{ background: "#1c2128", border: "1px solid #2d333b", borderRadius: 6 }} />
          <Line type="monotone" dataKey="tokens" stroke="#58a6ff" dot={false} strokeWidth={2} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
