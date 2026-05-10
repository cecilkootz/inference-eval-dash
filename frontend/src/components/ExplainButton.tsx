import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import { getAppConfig, explainResults } from "../api";

interface Props {
  context: string;
  label?: string;
  runId?: string;
  compareRunIds?: string[];
  initialAnalysis?: string | null;
  invalidateBenchmarkId?: string;
  invalidateCompareSelection?: string[];
}

export default function ExplainButton({
  context,
  label,
  runId,
  compareRunIds,
  initialAnalysis,
  invalidateBenchmarkId,
  invalidateCompareSelection,
}: Props) {
  const queryClient = useQueryClient();
  const [explanation, setExplanation] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);

  const { data: config } = useQuery({
    queryKey: ["appConfig"],
    queryFn: getAppConfig,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (initialAnalysis !== undefined) {
      setExplanation(initialAnalysis || null);
    }
  }, [initialAnalysis]);

  const invalidateCaches = () => {
    if (invalidateBenchmarkId) {
      queryClient.invalidateQueries({ queryKey: ["benchmark", invalidateBenchmarkId] });
    }
    if (invalidateCompareSelection) {
      queryClient.invalidateQueries({ queryKey: ["compare", invalidateCompareSelection] });
    }
  };

  const fetchExplanation = async (regenerate: boolean): Promise<boolean> => {
    setLoading(true);
    setError("");
    try {
      const { explanation: text } = await explainResults(context, {
        runId,
        compareRunIds,
        regenerate,
      });
      setExplanation(text);
      invalidateCaches();
      return true;
    } catch (err) {
      setError(String(err));
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleExplain = async () => {
    if (explanation) {
      setOpen(true);
      return;
    }

    const ok = await fetchExplanation(false);
    if (ok) setOpen(true);
  };

  const handleRegenerate = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await fetchExplanation(true);
  };

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", handler);
    };
  }, [open]);

  if (!config?.ai_configured) return null;

  return (
    <div style={{ marginTop: "12px" }}>
      <button className="btn" onClick={handleExplain} disabled={loading}>
        {loading ? "Analyzing..." : explanation ? "View Analysis" : label || "Explain Results"}
      </button>

      {error && (
        <p style={{ color: "var(--danger)", fontSize: "13px", marginTop: "8px" }}>{error}</p>
      )}

      {open && explanation && (
        <div className="modal-overlay" onClick={() => setOpen(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>AI Analysis</h2>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  className="btn"
                  style={{ padding: "4px 10px", fontSize: "12px" }}
                  onClick={handleRegenerate}
                  disabled={loading}
                  type="button"
                >
                  {loading ? "…" : "Regenerate"}
                </button>
                <button
                  className="btn"
                  style={{ padding: "4px 10px", fontSize: "12px" }}
                  onClick={() => setOpen(false)}
                  type="button"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="markdown-body">
              <ReactMarkdown>{explanation}</ReactMarkdown>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
