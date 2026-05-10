import { useEffect, useState } from "react";
import { streamBenchmark } from "../api";

interface Props {
  runId: string;
  initialCurrent: number;
  initialTotal: number;
  initialPhase: string | null;
  startedAt: string | null;
  status: string;
  onStatusChange?: (status: string) => void;
}

function parseServerDateMs(value: string | null): number {
  if (!value) return NaN;
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
  return new Date(hasTimezone ? value : `${value}Z`).getTime();
}

export default function ProgressIndicator({
  runId,
  initialCurrent,
  initialTotal,
  initialPhase,
  startedAt,
  status,
  onStatusChange,
}: Props) {
  const [liveCurrent, setLiveCurrent] = useState(initialCurrent);
  const [liveTotal, setLiveTotal] = useState(initialTotal);
  const [livePhase, setLivePhase] = useState(initialPhase);
  const [eventStatus, setEventStatus] = useState(status);
  const [elapsed, setElapsed] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [localStartMs] = useState(() => Date.now());

  const displayStatus = status !== "running" && status !== "pending" ? status : eventStatus;
  const displayCurrent = Math.max(initialCurrent, liveCurrent);
  const displayTotal = Math.max(initialTotal, liveTotal);
  const displayPhase =
    initialCurrent >= liveCurrent
      ? initialPhase ?? livePhase
      : livePhase ?? initialPhase;

  useEffect(() => {
    if (displayStatus !== "running" && displayStatus !== "pending") return;

    const unsub = streamBenchmark(runId, (event) => {
      if (event.type === "progress") {
        setLiveCurrent(event.current as number);
        setLiveTotal(event.total as number);
        if (event.phase) setLivePhase(event.phase as string);
      } else if (event.type === "status") {
        const newStatus = event.status as string;
        setEventStatus(newStatus);
        if (event.current != null) setLiveCurrent(event.current as number);
        if (event.total != null) setLiveTotal(event.total as number);
        onStatusChange?.(newStatus);
      }
    }, () => {
      // SSE gave up after max errors - bump retryKey to reconnect
      setRetryKey((k) => k + 1);
    });

    return unsub;
  }, [runId, displayStatus, onStatusChange, retryKey]);

  // Elapsed timer
  useEffect(() => {
    if (displayStatus !== "running") return;
    const persistedStartMs = parseServerDateMs(startedAt);
    const startMs = Number.isNaN(persistedStartMs) ? localStartMs : persistedStartMs;
    const updateElapsed = () => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };

    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [displayStatus, localStartMs, startedAt]);

  const pct = displayTotal > 0 ? Math.round((displayCurrent / displayTotal) * 100) : 0;
  const isComplete = displayStatus === "completed";
  const isFailed = displayStatus === "failed";

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
  };

  if (displayStatus === "pending") {
    return (
      <div className="progress-container">
        <div className="progress-text">
          <span>Waiting to start...</span>
        </div>
        <div className="progress-bar-wrapper">
          <div className="progress-bar-fill" style={{ width: "0%" }} />
        </div>
      </div>
    );
  }

  return (
    <div className="progress-container">
      <div className="progress-bar-wrapper">
        <div
          className={`progress-bar-fill ${isComplete ? "complete" : ""}`}
          style={{
            width: `${isComplete ? 100 : pct}%`,
            background: isFailed ? "var(--danger)" : undefined,
          }}
        />
      </div>
      <div className="progress-text">
        <span>
          {isComplete
            ? "Completed"
            : isFailed
            ? "Failed"
            : displayStatus === "cancelled"
            ? "Cancelled"
            : `${displayCurrent} / ${displayTotal} tests (${pct}%)`}
        </span>
        {displayStatus === "running" && <span>{formatTime(elapsed)}</span>}
      </div>
      {displayPhase && displayStatus === "running" && (
        <div className="progress-phase">{displayPhase}</div>
      )}
    </div>
  );
}
