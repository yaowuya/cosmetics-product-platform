// Local WeChat simulator only. The regular HTTPS site stays on 5144.
const { readFileSync } = require('node:fs');
const { createServer: createHttpServer } = require('node:http');
const { createServer: createHttpsServer, request } = require('node:https');
const { resolve } = require('node:path');

const host = '127.0.0.1';
const port = 5145;
const publishedPath = /^\/api\/public\/(?:pages\/(?:home|catalog|cases|contact)|catalog|(?:products|cases)(?:\/[1-9][0-9]{0,18})?|media\/[1-9][0-9]{0,18}(?:\/(?:thumbnail|catalog-thumbnail|display-thumbnail))?)$/;
const LOGIN = '/api/public/access/login';
const sessionMethods = { [LOGIN]: 'POST', '/api/public/access/logout': 'POST', '/api/public/access/me': 'GET' };
const responseHeaders = ['content-type', 'content-length', 'cache-control', 'x-content-type-options', 'retry-after'];
const bodyLimit = 4096;

/** Receive a small native login body, with no implicit browser session or other writes. */
async function loginBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new Error('content_type');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) throw new Error('length');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (JSON.parse(body.toString('utf8'))?.client !== 'miniapp') throw new Error('client');
  return body;
}

/** Forward authenticated native routes only over loopback TLS and keep the old isolated HTTP test transport. */
function createLocalApiServer(requestUpstream, tlsOptions) {
  async function forwardPublicRequest(req, res) {
    const path = req.url.split('?')[0];
    const secure = req.socket.encrypted === true;
    const access = secure && req.url === path && Object.hasOwn(sessionMethods, path) ? sessionMethods[path] : undefined;
    const published = publishedPath.test(path);
    if (req.headers.host !== `${host}:${req.socket.localPort}` || (!published && !access)) {
      res.writeHead(404).end();
      return;
    }
    const method = published ? 'GET' : access;
    if (req.method !== method) {
      res.writeHead(405, { Allow: method }).end();
      return;
    }

    const headers = { Accept: 'application/json' };
    const authorization = req.headers.authorization;
    if (secure && /^Bearer [A-Za-z0-9_-]{43}$/i.test(authorization || '')) headers.Authorization = authorization;
    let body;
    if (path === LOGIN) {
      try { body = await loginBody(req); }
      catch { res.writeHead(422).end(); return; }
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = body.length;
    }

    const unavailable = () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"code":"local_upstream_unavailable"}');
    };
    // Only this native authorization header is forwarded. Browser cookies and redirects are excluded.
    const upstream = requestUpstream(req.url, incoming => {
      incoming.on('error', unavailable);
      if (incoming.statusCode >= 300 && incoming.statusCode < 400) {
        incoming.resume();
        unavailable();
        return;
      }
      const headers = {};
      for (const key of responseHeaders) {
        if (incoming.headers[key] !== undefined) headers[key] = incoming.headers[key];
      }
      res.writeHead(incoming.statusCode, headers);
      incoming.pipe(res);
    }, { method, headers });
    upstream.on('error', unavailable);
    upstream.setTimeout(10_000, () => upstream.destroy(new Error('Local upstream timed out')));
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    upstream.end(body);
  }
  return tlsOptions ? createHttpsServer(tlsOptions, forwardPublicRequest) : createHttpServer(forwardPublicRequest);
}

if (require.main === module) {
  const root = resolve(__dirname, '../..');
  const cert = readFileSync(resolve(root, process.env.SHOWCASE_TLS_CERT_FILE || '.local/showcase/tls.crt'));
  const key = readFileSync(resolve(root, process.env.SHOWCASE_TLS_KEY_FILE || '.local/showcase/tls.key'));
  // Verify the dedicated connection even if a developer's shell disables Node TLS checks globally.
  const upstream = { hostname: host, port: 5144, ca: cert, rejectUnauthorized: true };
  const server = createLocalApiServer((path, receive, options) => request({ ...upstream, path, ...options }, receive), { cert, key });
  server.listen(port, host, () => console.log(`WeChat simulator public API: https://${host}:${port}`));
}

module.exports = { createLocalApiServer };
