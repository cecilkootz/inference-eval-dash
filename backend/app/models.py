from sqlalchemy import Column, String, Float, Integer, Boolean, DateTime, JSON, ForeignKey, Text
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
import uuid

from .database import Base


def gen_uuid():
    return str(uuid.uuid4())


class BenchmarkRun(Base):
    __tablename__ = "benchmark_runs"

    id = Column(String, primary_key=True, default=gen_uuid)
    name = Column(String, nullable=True)
    status = Column(String, default="pending")  # pending, running, completed, failed, cancelled
    model = Column(String, nullable=False)
    base_url = Column(String, nullable=False)
    config = Column(JSON, nullable=False)  # full CLI args
    error_message = Column(Text, nullable=True)
    progress_current = Column(Integer, default=0)
    progress_total = Column(Integer, default=0)
    progress_phase = Column(String, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    raw_result = Column(JSON, nullable=True)  # full llama-benchy JSON output
    log_output = Column(JSON, nullable=True)  # raw stdout/stderr lines
    ai_analysis = Column(Text, nullable=True)
    ai_analysis_context_hash = Column(String(64), nullable=True)

    results = relationship("BenchmarkResult", back_populates="run", cascade="all, delete-orphan")


class BenchmarkResult(Base):
    __tablename__ = "benchmark_results"

    id = Column(String, primary_key=True, default=gen_uuid)
    run_id = Column(String, ForeignKey("benchmark_runs.id"), nullable=False)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    concurrency = Column(Integer, nullable=False)
    context_size = Column(Integer, nullable=False)
    prompt_size = Column(Integer, nullable=False)
    response_size = Column(Integer, nullable=False)
    is_context_prefill_phase = Column(Boolean, default=False)

    pp_throughput_mean = Column(Float, nullable=True)
    pp_throughput_std = Column(Float, nullable=True)
    tg_throughput_mean = Column(Float, nullable=True)
    tg_throughput_std = Column(Float, nullable=True)
    peak_throughput_mean = Column(Float, nullable=True)
    peak_throughput_std = Column(Float, nullable=True)
    ttfr_mean = Column(Float, nullable=True)
    ttfr_std = Column(Float, nullable=True)
    est_ppt_mean = Column(Float, nullable=True)
    est_ppt_std = Column(Float, nullable=True)
    e2e_ttft_mean = Column(Float, nullable=True)
    e2e_ttft_std = Column(Float, nullable=True)

    # Store per-run values and timeseries as JSON
    raw_values = Column(JSON, nullable=True)
    timeseries = Column(JSON, nullable=True)

    run = relationship("BenchmarkRun", back_populates="results")


class CompareAIAnalysis(Base):
    """Cached AI explanation for a fixed multi-run comparison selection."""

    __tablename__ = "compare_ai_analysis"

    selection_key = Column(String, primary_key=True)
    context_hash = Column(String(64), nullable=False)
    explanation = Column(Text, nullable=False)
