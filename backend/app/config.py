import os
from pathlib import Path
from typing import Any

import yaml


def _find_config_file() -> Path | None:
    """Look for config.yaml in known locations."""
    candidates = [
        Path("/app/config.yaml"),       # Docker mount
        Path("config.yaml"),            # CWD
        Path(__file__).parents[2] / "config.yaml",  # Relative to backend/
    ]
    for p in candidates:
        if p.is_file():
            return p
    return None


def load_config() -> dict[str, Any]:
    path = _find_config_file()
    if path:
        with open(path) as f:
            return yaml.safe_load(f) or {}
    return {}


_config = load_config()


def get_ai_config() -> dict[str, Any]:
    cfg = dict(_config.get("ai", {}))
    # Environment variables override config file
    if os.getenv("AI_BASE_URL"):
        cfg["base_url"] = os.getenv("AI_BASE_URL")
    if os.getenv("AI_API_KEY"):
        cfg["api_key"] = os.getenv("AI_API_KEY")
    if os.getenv("AI_MODEL"):
        cfg["model"] = os.getenv("AI_MODEL")
    if os.getenv("AI_MAX_TOKENS"):
        cfg["max_tokens"] = int(os.getenv("AI_MAX_TOKENS"))
    return cfg


def get_benchmark_config() -> dict[str, Any]:
    cfg = dict(_config.get("benchmark", {}))
    if os.getenv("BENCHMARK_TIMEOUT"):
        cfg["timeout"] = int(os.getenv("BENCHMARK_TIMEOUT"))
    return cfg


def get_log_config() -> dict[str, Any]:
    cfg = dict(_config.get("logging", {}))
    if os.getenv("LOG_LEVEL"):
        cfg["level"] = os.getenv("LOG_LEVEL")
    # Default to debug
    cfg.setdefault("level", "debug")
    return cfg


def reload_config():
    global _config
    _config = load_config()
