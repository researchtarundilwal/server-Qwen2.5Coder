# server-Qwen2.5Coder

Run **Qwen2.5-Coder 7B** on a GitHub Actions runner and reach it through a Cloudflare Quick Tunnel as an OpenAI-compatible, Bearer-protected endpoint.

Intended for single-user experiments and testing, not as a public service.

## Architecture

```
client -> https://<random>.trycloudflare.com  (Quick Tunnel, no SSE)
       -> auth proxy 127.0.0.1:8080 (Bearer token, one request at a time)
       -> Ollama 127.0.0.1:11434 (qwen2.5-coder:7b, Q4_K_M, 4.7 GB)
```

The workflow runs on `ubuntu-latest` (4 vCPU, 16 GB RAM, 14 GB SSD for public repos), so expect CPU-speed generation (roughly 3-8 tokens/sec for 7B Q4).

## Setup

1. Add the repository secret `LLM_API_KEY` (Settings -> Secrets and variables -> Actions -> New repository secret). Use a long random value.
2. Open the Actions tab, select **serve-qwen**, click **Run workflow** (only needed once; `serve-watchdog` keeps it running after that).
3. Wait for the run to reach **Start Cloudflare Quick Tunnel**. Open the run summary and copy `BASE_URL`. The URL looks like `https://<random>.trycloudflare.com/v1` and changes on every run.
4. Test:

```bash
BASE_URL="https://<random>.trycloudflare.com/v1" LLM_API_KEY="<secret>" bash test.sh
```

Or with curl:

```bash
curl -s https://<random>.trycloudflare.com/v1/chat/completions \
  -H "Authorization: Bearer $LLM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen2.5-coder:7b","stream":false,"messages":[{"role":"user","content":"Hello"}]}'
```

## Automation

Two workflows keep the endpoint up with no manual runs:

- `serve-watchdog` runs every 10 minutes and also whenever `serve-qwen` finishes. If no `serve-qwen` run is active or queued, it dispatches a new one. Fast failures are throttled so a broken run does not loop every minute.
- `serve-qwen` caches the Ollama model (`~/.ollama/models`) so restarts skip the 4.7 GB download, and it publishes the current URL to the `live` branch as `endpoint.json`.

### Stable endpoint pointer

The tunnel URL changes on every restart. Always read the current URL from:

```
https://raw.githubusercontent.com/researchtarundilwal/server-Qwen2.5Coder/live/endpoint.json
```

Response:

```json
{
  "base_url": "https://<random>.trycloudflare.com/v1",
  "model": "qwen2.5-coder:7b",
  "updated_at": "2026-12-28T00:00:00Z",
  "run_id": "12345678901"
}
```

The raw CDN can serve a stale copy for a few minutes after a restart. On connection errors, re-fetch and retry.

Python:

```python
import json, urllib.request
from openai import OpenAI

cfg = json.load(urllib.request.urlopen(
    "https://raw.githubusercontent.com/researchtarundilwal/server-Qwen2.5Coder/live/endpoint.json"))
client = OpenAI(base_url=cfg["base_url"], api_key="<LLM_API_KEY>", max_retries=2)
resp = client.chat.completions.create(
    model=cfg["model"],
    messages=[{"role": "user", "content": "Hello"}],
    stream=False,
)
print(resp.choices[0].message.content)
```

## Limits

- Job runs for at most 6 hours. The workflow keeps the tunnel alive for 5h45m, then exits; the watchdog dispatches the next run automatically.
- A new run gets a new `trycloudflare.com` URL, published to `live/endpoint.json`.
- Streaming (`stream:true`) is rejected with HTTP 400 because Cloudflare Quick Tunnels do not support Server-Sent Events. Send `stream:false`.
- One chat request is processed at a time; concurrent requests get HTTP 429.
- The first run downloads the model fresh (about 4.7 GB, a few minutes); later runs restore it from the Actions cache.
- `/health` is unauthenticated so the workflow can monitor the tunnel. Everything under `/v1/` requires `Authorization: Bearer <LLM_API_KEY>`.

## Local check

Proxy tests use a mock upstream and do not need Ollama:

```bash
node --test proxy.test.mjs
```