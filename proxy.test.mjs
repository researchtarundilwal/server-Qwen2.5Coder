import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KEY = 'test-key';
const dir = fileURLToPath(new URL('.', import.meta.url));
let upstream, child, upPort, proxyPort;

const freePort = () =>
  new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });

before(async () => {
  upPort = await freePort();
  proxyPort = await freePort();

  upstream = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder:7b' }] }));
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ echo: body }));
    });
  });
  await new Promise((resolve) => upstream.listen(upPort, '127.0.0.1', resolve));

  child = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: {
      ...process.env,
      PORT: String(proxyPort),
      OLLAMA_URL: `http://127.0.0.1:${upPort}`,
      LLM_API_KEY: KEY,
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${proxyPort}/health`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('proxy did not start');
});

after(() => {
  child?.kill();
  upstream?.close();
});

test('health is open, models needs key', async () => {
  assert.equal((await fetch(`http://127.0.0.1:${proxyPort}/health`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${proxyPort}/v1/models`)).status, 401);
});

test('models passthrough with key', async () => {
  const r = await fetch(`http://127.0.0.1:${proxyPort}/v1/models`, {
    headers: { authorization: `Bearer ${KEY}` },
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).data[0].id, 'qwen2.5-coder:7b');
});

test('chat forwards with stream:false', async () => {
  const r = await fetch(`http://127.0.0.1:${proxyPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'm', stream: false, messages: [] }),
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).echo.stream, false);
});

test('stream:true rejected', async () => {
  const r = await fetch(`http://127.0.0.1:${proxyPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'm', stream: true, messages: [] }),
  });
  assert.equal(r.status, 400);
});

test('invalid json rejected', async () => {
  const r = await fetch(`http://127.0.0.1:${proxyPort}/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: 'not json',
  });
  assert.equal(r.status, 400);
});
