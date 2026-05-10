# llama-benchy-ui Helm Chart

This chart deploys the llama-benchy UI on Kubernetes with:

- a FastAPI backend deployment and service
- a React/nginx frontend deployment and service
- a PVC mounted at `/app/data` for SQLite benchmark results
- a backend `config.yaml` ConfigMap
- an optional AI API key Secret
- Gateway API `HTTPRoute` exposure, with optional Gateway creation

## Install

Build and push the backend and frontend images first, then install the chart with those image references:

```sh
helm upgrade --install llama-benchy-ui ./charts/llama-benchy-ui \
  --set backend.image.repository=registry.example.com/llama-benchy-ui-backend \
  --set backend.image.tag=latest \
  --set frontend.image.repository=registry.example.com/llama-benchy-ui-frontend \
  --set frontend.image.tag=latest \
  --set gateway.name=public-gateway \
  --set 'httpRoute.hostnames[0]=llama-benchy.example.com'
```

If you want the chart to create a Gateway, provide a GatewayClass:

```sh
helm upgrade --install llama-benchy-ui ./charts/llama-benchy-ui \
  --set backend.image.repository=registry.example.com/llama-benchy-ui-backend \
  --set frontend.image.repository=registry.example.com/llama-benchy-ui-frontend \
  --set gateway.create=true \
  --set gateway.className=standard \
  --set 'httpRoute.hostnames[0]=llama-benchy.example.com'
```

## Persistence

Result storage is persisted through a PVC by default:

```yaml
persistence:
  enabled: true
  accessModes:
    - ReadWriteOnce
  size: 10Gi
  storageClassName: ""
```

To use an existing PVC:

```yaml
persistence:
  enabled: true
  existingClaim: llama-benchy-data
```

Keep the backend replica count at `1` when using the default SQLite storage.

## AI Explanations

Non-sensitive AI settings are written to the backend config map:

```yaml
config:
  ai:
    baseUrl: "https://api.openai.com/v1"
    model: "gpt-4o-mini"
    maxTokens: 32768
```

Set the API key from values:

```yaml
ai:
  apiKey: "sk-..."
```

Or reference an existing Secret:

```yaml
ai:
  existingSecret: llama-benchy-ai
  existingSecretKey: AI_API_KEY
```

## Render Locally

```sh
helm lint charts/llama-benchy-ui
helm template llama-benchy-ui charts/llama-benchy-ui
```
