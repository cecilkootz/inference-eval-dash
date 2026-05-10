from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.orm import DeclarativeBase
import os

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./data/llama_benchy.db")

engine = create_async_engine(DATABASE_URL, echo=False)
async_session = async_sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncSession:
    async with async_session() as session:
        yield session


async def init_db():
    from . import models  # noqa: F401 — register model tables on Base.metadata

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # create_all does not modify existing tables, so we apply additive
        # SQLite schema upgrades needed by newer app versions.
        if engine.dialect.name == "sqlite":
            pragma = await conn.exec_driver_sql("PRAGMA table_info(benchmark_runs)")
            existing_columns = {row[1] for row in pragma.fetchall()}
            if "log_output" not in existing_columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE benchmark_runs ADD COLUMN log_output JSON"
                )
            if "ai_analysis" not in existing_columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE benchmark_runs ADD COLUMN ai_analysis TEXT"
                )
            if "ai_analysis_context_hash" not in existing_columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE benchmark_runs ADD COLUMN ai_analysis_context_hash VARCHAR(64)"
                )

            pragma = await conn.exec_driver_sql("PRAGMA table_info(benchmark_results)")
            existing_columns = {row[1] for row in pragma.fetchall()}
            if "started_at" not in existing_columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE benchmark_results ADD COLUMN started_at DATETIME"
                )
            if "completed_at" not in existing_columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE benchmark_results ADD COLUMN completed_at DATETIME"
                )
