import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.PORT || 8080);
const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const API_KEY = process.env.LLM_API_KEY || '';
const MAX_BODY = 5 * 1024 * 1024;
let busy = false;

if (!API_KEY) {
  console.error('LLM_API_KEY is required');
  process.exit(1);
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const errorBody = (message, type) => ({ error: { message, type } });

const authorized = (header) => {
  const token = (header || '').startsWith('Bearer ') ? header.slice(7) : '';
  const a = Buffer.from(token);
  const b = Buffer.from(API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
};

const server = http.createServer((req, res) => {
  const path = req.url?.split('?')[0] || '/';

  if (req.method === 'GET' && path === '/health') {
    return json(res, 200, { ok: true, busy });
  }

  if (!authorized(req.headers.authorization)) {
    return json(res, 401, errorBody('Invalid API key', 'authentication_error'));
  }

  if (req.method === 'GET' && path === '/v1/models') {
    const up = http.request(new URL('/v1/models', OLLAMA), { method: 'GET' }, (upRes) => {
      res.writeHead(upRes.statusCode || 502, {
        'content-type': upRes.headers['content-type'] || 'application/json',
      });
      upRes.pipe(res);
    });
    up.on('error', () => {
      json(res, 502, errorBody('Ollama unreachable', 'upstream_error'));
    });
    up.end();
    return;
  }

  if (req.method === 'POST' && path === '/v1/chat/completions') {
    if (busy) {
      return json(res, 429, errorBody('Model busy, retry shortly', 'rate_limit_error'));
    }

    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        json(res, 413, errorBody('Request body too large', 'invalid_request_error'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;

      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json(res, 400, errorBody('Invalid JSON body', 'invalid_request_error'));
      }

      if (body.stream === true) {
        return json(
          res,
          400,
          errorBody('Streaming is not supported over the quick tunnel. Set stream:false.', 'invalid_request_error')
        );
      }

      const payload = Buffer.from(JSON.stringify({ ...body, stream: false }));
      busy = true;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        busy = false;
      };

      const up = http.request(
        new URL('/v1/chat/completions', OLLAMA),
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': payload.length,
          },
        },
        (upRes) => {
          res.writeHead(upRes.statusCode || 502, {
            'content-type': upRes.headers['content-type'] || 'application/json',
          });
          upRes.pipe(res);
          upRes.on('end', release);
          upRes.on('error', release);
        }
      );

      up.on('error', () => {
        release();
        if (res.headersSent) res.end();
        else json(res, 502, errorBody('Ollama unreachable', 'upstream_error'));
      });

      res.on('close', () => {
        if (!res.writableEnded) up.destroy();
        release();
      });

      up.end(payload);
    });

    req.on('error', () => {
      if (!res.headersSent) json(res, 400, errorBody('Request error', 'invalid_request_error'));
    });
    return;
  }

  json(res, 404, errorBody('Not found', 'invalid_request_error'));
});

server.requestTimeout = 600_000;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`proxy listening on http://127.0.0.1:${PORT} -> ${OLLAMA}`);
});
