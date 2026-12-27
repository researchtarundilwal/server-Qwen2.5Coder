#!/usr/bin/env bash
set -euo pipefail

: "${BASE_URL:?set BASE_URL=https://<name>.trycloudflare.com/v1}"
: "${LLM_API_KEY:?set LLM_API_KEY}"
MODEL="${MODEL:-qwen2.5-coder:7b}"
ROOT="${BASE_URL%/v1}"

echo "1. health"
curl -sf "$ROOT/health"
echo

echo "2. no auth -> expect 401"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/models")
if [ "$code" != "401" ]; then
  echo "FAIL: expected 401, got $code"
  exit 1
fi
echo "ok (401)"

echo "3. models"
curl -sf -H "Authorization: Bearer $LLM_API_KEY" "$BASE_URL/models" | head -c 300
echo

echo "4. streaming -> expect 400"
code=$(curl -s -o /dev/null -w '%{http_code}' \
  -H "Authorization: Bearer $LLM_API_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}" \
  "$BASE_URL/chat/completions")
if [ "$code" != "400" ]; then
  echo "FAIL: expected 400, got $code"
  exit 1
fi
echo "ok (400)"

echo "5. chat (stream:false)"
start=$(date +%s)
curl -sf -H "Authorization: Bearer $LLM_API_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL\",\"stream\":false,\"messages\":[{\"role\":\"user\",\"content\":\"Write a JS function to reverse a string. Code only.\"}]}" \
  "$BASE_URL/chat/completions"
echo
echo "elapsed: $(( $(date +%s) - start ))s"
