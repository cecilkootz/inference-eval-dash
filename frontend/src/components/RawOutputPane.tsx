import { useEffect, useState, useRef, useCallback } from "react";
import { getLogs, streamBenchmark } from "../api";

interface Props {
  runId: string;
  status: string;
}

export default function RawOutputPane({ runId, status }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [autoScroll, setAutoScroll] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Fetch logs from API (used on first expand and on SSE reconnect)
  const fetchLogs = useCallback(() => {
    getLogs(runId)
      .then((logs) => {
        setLines(logs);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [runId]);

  // Fetch historical logs on first expand
  useEffect(() => {
    if (!expanded || loaded) return;
    fetchLogs();
  }, [expanded, loaded, runId, fetchLogs]);

  // Subscribe to live log events while active
  useEffect(() => {
    if (!expanded) return;
    const isActive = status === "running" || status === "pending";
    if (!isActive) return;

    const unsub = streamBenchmark(runId, (event) => {
      if (event.type === "log" && event.message) {
        setLines((prev) => {
          if (prev.length >= 10_000) return prev;
          return [...prev, event.message as string];
        });
      }
    }, () => {
      // SSE gave up - re-fetch logs and bump retryKey to reconnect
      fetchLogs();
      setRetryKey((k) => k + 1);
    });

    return unsub;
  }, [expanded, runId, status, retryKey, fetchLogs]);

  // Auto-scroll to bottom
  useEffect(() => {
    if (autoScroll && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [lines, autoScroll]);

  const handleScroll = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    setAutoScroll(atBottom);
  }, []);

  const isActive = status === "running" || status === "pending";

  return (
    <div className="card">
      <button
        className="raw-output-toggle"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="raw-output-chevron" data-expanded={expanded}>
          {"\u25B6"}
        </span>
        <span>Raw Output</span>
        {lines.length > 0 && (
          <span className="raw-output-count">{lines.length} lines</span>
        )}
      </button>

      {expanded && (
        <div className="raw-output-body-wrapper">
          <div
            ref={bodyRef}
            className="raw-output-body"
            onScroll={handleScroll}
          >
            {lines.length === 0 && !isActive && (
              <div className="text-muted" style={{ padding: "12px" }}>
                No output recorded.
              </div>
            )}
            {lines.length === 0 && isActive && (
              <div className="text-muted" style={{ padding: "12px" }}>
                Waiting for output...
              </div>
            )}
            {lines.map((line, i) => (
              <div key={i} className="log-line">
                {line}
              </div>
            ))}
          </div>
          {!autoScroll && (
            <button
              className="raw-output-jump"
              onClick={() => {
                setAutoScroll(true);
                if (bodyRef.current) {
                  bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
                }
              }}
            >
              Jump to bottom
            </button>
          )}
        </div>
      )}
    </div>
  );
}
