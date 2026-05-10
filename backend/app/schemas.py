from pydantic import BaseModel, Field
from typing import Optional
from datetime import datetime


class BenchmarkConfig(BaseModel):
    benchmark_type: str = Field(default="llama_benchy")
    pp: list[int] = Field(default=[2048])
    tg: list[int] = Field(default=[128])
    depth: list[int] = Field(default=[0])
    runs: int = Field(default=3, ge=1, le=100)
    concurrency: list[int] = Field(default=[1])
    latency_mode: Optional[str] = Field(default=None)
    enable_prefix_caching: bool = False
    no_cache: bool = False
    api_key: Optional[str] = None
    tool_eval_backend: str = "vllm"
    tool_eval_short: bool = True
    tool_eval_hardmode: bool = False
    tool_eval_perf: bool = False
    tool_eval_no_warmup: bool = False
    tool_eval_scenarios: list[str] = Field(default=[])
    tool_eval_categories: list[str] = Field(default=[])
    tool_eval_trials: int = Field(default=1, ge=1, le=20)
    tool_eval_parallel: int = Field(default=1, ge=1, le=32)
    tool_eval_timeout: float = Field(default=60.0, gt=0)
    tool_eval_max_turns: int = Field(default=8, ge=1, le=50)
    tool_eval_seed: Optional[int] = None
    tool_eval_temperature: float = Field(default=0.0, ge=0)


class StartBenchmarkRequest(BaseModel):
    name: Optional[str] = None
    base_url: str
    model: str
    config: BenchmarkConfig = BenchmarkConfig()


class BenchmarkRunResponse(BaseModel):
    id: str
    name: Optional[str]
    status: str
    model: str
    base_url: str
    config: dict
    error_message: Optional[str]
    progress_current: int
    progress_total: int
    progress_phase: Optional[str]
    created_at: Optional[datetime]
    started_at: Optional[datetime]
    completed_at: Optional[datetime]

    class Config:
        from_attributes = True


class BenchmarkResultResponse(BaseModel):
    id: str
    run_id: str
    started_at: Optional[datetime]
    completed_at: Optional[datetime]
    concurrency: int
    context_size: int
    prompt_size: int
    response_size: int
    is_context_prefill_phase: bool
    pp_throughput_mean: Optional[float]
    pp_throughput_std: Optional[float]
    tg_throughput_mean: Optional[float]
    tg_throughput_std: Optional[float]
    peak_throughput_mean: Optional[float]
    peak_throughput_std: Optional[float]
    ttfr_mean: Optional[float]
    ttfr_std: Optional[float]
    est_ppt_mean: Optional[float]
    est_ppt_std: Optional[float]
    e2e_ttft_mean: Optional[float]
    e2e_ttft_std: Optional[float]
    raw_values: Optional[dict]
    timeseries: Optional[list]

    class Config:
        from_attributes = True


class BenchmarkRunDetail(BenchmarkRunResponse):
    results: list[BenchmarkResultResponse] = []
    raw_result: Optional[dict] = None
    log_output: Optional[list[str]] = None
    ai_analysis: Optional[str] = None


class ImportRequest(BaseModel):
    name: Optional[str] = None
    json_data: dict
