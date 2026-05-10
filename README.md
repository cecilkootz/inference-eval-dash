# llama-benchy UI

A Dockerized web UI for running, tracking, importing, and comparing LLM benchmark results.

The app combines a FastAPI backend with a Vite React frontend. It can run throughput benchmarks with `llama-benchy`, run tool-calling evaluations with `tool-eval-bench`, stream benchmark logs in real time, persist results in SQLite, and generate optional AI explanations through an OpenAI-compatible chat completions endpoint.

## Features

- Start new benchmark runs against OpenAI-compatible inference endpoints.
- Run `llama-benchy` throughput tests with presets for quick checks, concurrency scaling, context sweeps, and prefix caching.
- Run `tool-eval-bench` tool-calling evaluations.
- Stream run status, progress, and raw logs while benchmarks execute.
- Import existing JSON benchmark output.
- Compare multiple benchmark runs side by side.
- Cache AI-generated explanations for individual runs and comparisons.

## Project Structure

```text
backend/        FastAPI app, database models, schemas, and benchmark runner
frontend/       React app, route views, charts, and API client
data/           Runtime SQLite data mounted by Docker Compose
config.yaml     Local configuration file, copied from config.yaml.example
```

## Prerequisites

For the Docker workflow:

- Docker with Docker Compose
- Access to an OpenAI-compatible `/v1` inference endpoint

For local development outside Docker:

- Python 3.14+
- `uv`
- Node.js 22+
- `llama-benchy` available through `uvx`
- `tool-eval-bench` installed if running tool-calling benchmarks

## Quick Start

1. Create local configuration:

   ```sh
   cp config.yaml.example config.yaml
   ```

2. Edit `config.yaml` if you want AI explanations:

   ```yaml
   ai:
     base_url: "https://your-openai-compatible-endpoint/v1"
     api_key: ""
     model: "your-model"
     max_tokens: 32768
   ```

3. Build and start the stack:

   ```sh
   make up
   ```

4. Open the frontend:

   ```text
   http://localhost:3000
   ```

5. Stop the stack when finished:

   ```sh
   make down
   ```

## Configuration

`config.yaml` is loaded by the backend from the repository root during local runs and mounted into `/app/config.yaml` in Docker.

Supported configuration sections:

```yaml
ai:
  base_url: "https://api.openai.com/v1"
  api_key: ""
  model: "gpt-4o-mini"
  max_tokens: 32768

benchmark:
  timeout: 14400

logging:
  level: debug
```

Environment variables override file values:

- `AI_BASE_URL`
- `AI_API_KEY`
- `AI_MODEL`
- `AI_MAX_TOKENS`
- `BENCHMARK_TIMEOUT`
- `LOG_LEVEL`

The app does not require AI settings to run benchmarks. They are only needed for explanation generation.

## Docker Commands

```sh
make help      # Show available commands
make build     # Build containers without cache
make up        # Build and start containers in the background
make down      # Stop and remove containers
make restart   # Restart the stack
make rebuild   # Rebuild and start from a clean container build
make logs      # Follow container logs
```

Docker Compose exposes the frontend at `http://localhost:3000`. The frontend proxies `/api` requests to the backend service inside the compose network.

Runtime data is stored in `data/llama_benchy.db`.

## Kubernetes

A Helm chart is available at `charts/llama-benchy-ui`. It deploys separate backend and frontend workloads, stores benchmark results on a PVC, and exposes the frontend through Gateway API `HTTPRoute`.

Example install using an existing Gateway:

```sh
helm upgrade --install llama-benchy-ui ./charts/llama-benchy-ui \
  --set backend.image.repository=registry.example.com/llama-benchy-ui-backend \
  --set frontend.image.repository=registry.example.com/llama-benchy-ui-frontend \
  --set gateway.name=public-gateway \
  --set 'httpRoute.hostnames[0]=llama-benchy.example.com'
```

Example install that creates a Gateway:

```sh
helm upgrade --install llama-benchy-ui ./charts/llama-benchy-ui \
  --set backend.image.repository=registry.example.com/llama-benchy-ui-backend \
  --set frontend.image.repository=registry.example.com/llama-benchy-ui-frontend \
  --set gateway.create=true \
  --set gateway.className=standard \
  --set 'httpRoute.hostnames[0]=llama-benchy.example.com'
```

See `charts/llama-benchy-ui/README.md` for chart values and persistence options.

## Local Development

Run the backend:

```sh
cd backend
uv sync
uv run uvicorn app.main:app --reload
```

Run the frontend in another shell:

```sh
cd frontend
npm install
npm run dev
```

The Vite dev server proxies `/api` to `http://localhost:8000`.

## Benchmark Notes

Throughput benchmarks are executed through `uvx llama-benchy` with JSON output saved by the backend. Tool-calling evaluations are executed through `tool-eval-bench`.

Only one benchmark run is allowed at a time. New runs are rejected while another run is active, and active runs can be canceled from the UI.

The backend stores parsed metrics, raw benchmark output, progress state, logs, and optional AI analysis in SQLite.

## Verification

Frontend checks:

```sh
cd frontend
npm run lint
npm run test
npm run build
```

Backend smoke check:

```sh
cd backend
uv run uvicorn app.main:app --reload
```

Then visit:

```text
http://localhost:8000/api/benchmarks
```

## Security

Do not commit `config.yaml`, API keys, secrets, local benchmark data, or SQLite database files. Use `config.yaml.example` for documented defaults and keep real credentials local.
