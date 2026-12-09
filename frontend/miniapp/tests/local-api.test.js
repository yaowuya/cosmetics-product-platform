const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createLocalApiServer } = require('../../tools/miniapp-local.cjs');

async function listen(t, server, protocol = 'http') {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `${protocol}://127.0.0.1:${server.address().port}`;
}

function testTls(t) {
  const dir = mkdtempSync(join(tmpdir(), 'miniapp-test-tls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, 'fixture.key');
  const cert = join(dir, 'fixture.crt');
  const generated = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert,
  ], { stdio: 'ignore' });
  if (generated.error?.code === 'ENOENT') {
    t.skip('OpenSSL is unavailable for a disposable TLS certificate');
    return null;
  }
  assert.equal(generated.status, 0, 'generate disposable TLS certificate');
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

function requestTls(url, ca, { method = 'GET', body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { ca, method, headers }, response => {
      response.resume();
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers }));
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('HTTPS bridge forwards native access methods and JSON, with only allowlisted headers', async t => {
  const tls = testTls(t);
  if (!tls) return;
  const calls = [];
  const upstream = https.createServer(tls, (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      calls.push({ method: req.method, path: req.url, headers: req.headers, body });
      if (req.url.endsWith('/login')) res.writeHead(429, { 'Retry-After': '17', 'Set-Cookie': 'ignored=1' }).end();
      else res.writeHead(req.url.endsWith('/logout') ? 204 : 200).end();
    });
  });
  const target = await listen(t, upstream, 'https');
  const bridge = await listen(t, createLocalApiServer((path, receive, options) =>
    https.request(target + path, { ca: tls.cert, ...options }, receive), tls), 'https');
  const access = `${bridge}/api/public/access`;
  const body = JSON.stringify({ client: 'miniapp', login: '13000000000', password: '000001' });
  const headers = { Authorization: `Bearer ${'a'.repeat(43)}`, Cookie: 'fixture=1', 'Content-Type': 'application/json' };

  const result = await requestTls(`${access}/login`, tls.cert, { method: 'POST', headers, body });
  assert.equal(result.status, 429);
  assert.equal(result.headers['retry-after'], '17');
  assert.equal(result.headers['set-cookie'], undefined);
  assert.equal((await requestTls(`${access}/me`, tls.cert, { headers })).status, 200);
  assert.equal((await requestTls(`${access}/logout`, tls.cert, { method: 'POST', headers })).status, 204);
  assert.equal((await requestTls(`${bridge}/api/public/media/42`, tls.cert, { headers })).status, 200);
  assert.equal((await requestTls(`${access}/logout`, tls.cert, { headers })).status, 405);
  assert.equal((await requestTls(`${access}/login`, tls.cert, { headers })).status, 405);
  const browser = JSON.stringify({ client: 'h5', login: '13000000000', password: '000001' });
  assert.equal((await requestTls(`${access}/login`, tls.cert, { method: 'POST', headers, body: browser })).status, 422);
  assert.equal((await requestTls(`${access}/unknown`, tls.cert, { headers })).status, 404);
  assert.equal((await requestTls(`${bridge}/api/admin/accounts`, tls.cert, { headers })).status, 404);
  assert.deepEqual(calls.map(({ method, path }) => [method, path]), [
    ['POST', '/api/public/access/login'], ['GET', '/api/public/access/me'],
    ['POST', '/api/public/access/logout'], ['GET', '/api/public/media/42'],
  ]);
  assert.deepEqual(JSON.parse(calls[0].body), JSON.parse(body));
  assert.equal(calls[0].headers['content-type'], 'application/json');
  for (const call of calls) {
    assert.equal(call.headers.authorization, headers.Authorization);
    assert.equal(call.headers.cookie, undefined);
  }
});

test('local HTTP bridge preserves published responses but excludes admin, non-GET and credentials', async t => {
  const calls = [];
  const upstream = http.createServer((req, res) => {
    calls.push({ url: req.url, headers: req.headers });
    if (req.url.endsWith('/products/42')) {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"code":"not_found"}');
    } else if (req.url.endsWith('/media/42/thumbnail')) {
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' }).end('thumbnail');
    } else if (req.url.endsWith('/media/42/catalog-thumbnail')) {
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' }).end('catalog thumbnail');
    } else if (req.url.endsWith('/media/42/display-thumbnail')) {
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' }).end('display thumbnail');
    } else if (req.url.endsWith('/media/42')) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(Buffer.from([137, 80, 78, 71]));
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'ignored=1' }).end('{"items":[]}');
    }
  });
  const target = await listen(t, upstream);
  const bridge = await listen(t, createLocalApiServer((path, receive) => http.request(target + path, receive)));

  const list = await fetch(`${bridge}/api/public/products?q=%E7%94%A8`, {
    headers: { Authorization: 'Bearer test-only', Cookie: 'test-only=1' },
  });
  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), { items: [] });
  assert.equal(list.headers.get('set-cookie'), null);
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[0].headers.cookie, undefined);

  const media = await fetch(`${bridge}/api/public/media/42`);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(media.headers.get('cache-control'), 'no-store');
  assert.deepEqual([...new Uint8Array(await media.arrayBuffer())], [137, 80, 78, 71]);
  const thumbnail = await fetch(`${bridge}/api/public/media/42/thumbnail`);
  assert.equal(thumbnail.status, 200);
  assert.equal(thumbnail.headers.get('content-type'), 'image/webp');
  assert.equal(await thumbnail.text(), 'thumbnail');
  const generated = await fetch(`${bridge}/api/public/media/42/catalog-thumbnail`);
  assert.equal(generated.status, 200);
  assert.equal(generated.headers.get('content-type'), 'image/webp');
  assert.equal(await generated.text(), 'catalog thumbnail');
  const displayThumbnail = await fetch(`${bridge}/api/public/media/42/display-thumbnail`);
  assert.equal(displayThumbnail.status, 200);
  assert.equal(displayThumbnail.headers.get('content-type'), 'image/webp');
  assert.equal(await displayThumbnail.text(), 'display thumbnail');
  const missing = await fetch(`${bridge}/api/public/products/42`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { code: 'not_found' });

  assert.equal((await fetch(`${bridge}/api/admin/accounts`)).status, 404);
  assert.equal((await fetch(`${bridge}/api/public/%2e%2e%2fadmin/accounts`)).status, 404);
  assert.equal((await fetch(`${bridge}/api/public/products`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${bridge}/api/public/media/42/thumbnail`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${bridge}/api/public/media/42/catalog-thumbnail`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${bridge}/api/public/media/42/detail`)).status, 404);
  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/public/products?q=%E7%94%A8', '/api/public/media/42', '/api/public/media/42/thumbnail',
    '/api/public/media/42/catalog-thumbnail', '/api/public/media/42/display-thumbnail', '/api/public/products/42',
  ]);
});
