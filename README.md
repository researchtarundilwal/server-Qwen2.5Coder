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
2. Open the Actions tab, select **serve-qwen**, click **Run workflow**.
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

## Limits

- Job runs for at most 6 hours. The workflow keeps the tunnel alive for 5h45m, then exits.
- A new run gets a new `trycloudflare.com` URL.
- Streaming (`stream:true`) is rejected with HTTP 400 because Cloudflare Quick Tunnels do not support Server-Sent Events. Send `stream:false`.
- One chat request is processed at a time; concurrent requests get HTTP 429.
- The model is downloaded fresh on every run (about 4.7 GB, a few minutes on the runner).
- `/health` is unauthenticated so the workflow can monitor the tunnel. Everything under `/v1/` requires `Authorization: Bearer <LLM_API_KEY>`.

## Local check

Proxy tests use a mock upstream and do not need Ollama:

```bash
node --test proxy.test.mjs
```
