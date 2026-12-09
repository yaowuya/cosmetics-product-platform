const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveOrigin } = require('../lib/config');
const { createPublicApi, pageApi } = require('../lib/public-api');
const { createVisitorAccess } = require('../lib/visitor-access');

const origin = 'https://showcase.example.com';
const largeId = '9007199254740993';

function client(respond) {
  const calls = [];
  const api = createPublicApi({ origin, request(options) { calls.push(options); respond(options); } });
  return { api, calls };
}

test('login queues behind confirmed revocation so a retired bearer is not used to sign in', async () => {
  const calls = [];
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  let saved = { origin, token: 'a'.repeat(43), expiresAt };
  const access = createVisitorAccess({
    request(options) { calls.push(options); },
    getStorageSync: () => saved,
    removeStorageSync() { saved = undefined; },
    setStorageSync(_, session) { saved = session; },
  }, origin);
  const signOut = access.signOut();
  const signIn = access.signIn('13000000000', '001234');
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/logout') && calls[0].header.Authorization === `Bearer ${saved.token}`);
  calls[0].success({ statusCode: 204 });
  await signOut;
  await new Promise(setImmediate);
  assert.equal(saved, undefined);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith('/login'));
  assert.equal(calls[1].header.Authorization, undefined);
  const fresh = 'b'.repeat(43);
  calls[1].success({ statusCode: 200, data: { id: '1', login: '13000000000', access_token: fresh, expires_at: expiresAt } });
  assert.equal(await signIn, true);
  assert.ok(saved?.token === fresh);
});

test('a visitor session that expired before launch is removed from native storage immediately', async () => {
  const storage = new Map([['showcase/visitor-session', {
    origin, token: 'a'.repeat(43), expiresAt: new Date(Date.now() - 60_000).toISOString(),
  }]]);
  const access = createVisitorAccess({
    getStorageSync: key => storage.get(key),
    removeStorageSync: key => storage.delete(key),
    request() { assert.fail('an expired visitor cannot request verification'); },
  }, origin);

  assert.equal(storage.size, 0);
  assert.equal(await access.verify(), false);
});

test('native replies arriving as the local clock reaches expiry are discarded before the timer runs', async t => {
  for (const type of ['json', 'media']) await t.test(type, async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const expires = now + 60_000;
    let saved = { origin, token: 'a'.repeat(43), expiresAt: new Date(expires).toISOString() };
    let callback;
    const removed = [];
    const access = createVisitorAccess({
      getStorageSync: () => saved,
      removeStorageSync() { saved = undefined; },
      request(options) { callback = options; },
      downloadFile(options) { callback = options; },
      getFileSystemManager() { return { unlink: ({ filePath }) => removed.push(filePath) }; },
    }, origin);
    const reply = type === 'json'
      ? new Promise((success, fail) => access.read({ path: '/api/public/pages/home', success, fail }))
      : access.download('/api/public/media/42');
    const path = 'wxfile://expired-fixture';
    const cancelled = assert.rejects(reply, { kind: 'cancelled' });
    now = expires;
    callback.success({ statusCode: 200, data: {}, tempFilePath: path });
    await cancelled;
    assert.equal(saved, undefined);
    assert.deepEqual(removed, type === 'media' ? [path] : []);
  });
});

test('the credential boundary rejects absolute content or media addresses before native I/O', async () => {
  let requests = 0, downloads = 0;
  const access = createVisitorAccess({
    getStorageSync: () => ({ origin, token: 'a'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    request() { requests++; },
    downloadFile() { downloads++; },
  }, origin);
  for (const host of [origin, 'https://other.example.test']) {
    const read = new Promise((success, fail) => access.read({ path: `${host}/api/public/pages/home`, success, fail }));
    await assert.rejects(read, { kind: 'input' });
    await assert.rejects(access.download(`${host}/api/public/media/42`), { kind: 'input' });
  }
  assert.equal(requests, 0);
  assert.equal(downloads, 0);
});

for (const envVersion of ['develop', 'trial', 'release']) {
  test(`${envVersion} loads published posters and catalog from the online HTTPS origin`, async () => {
    const online = 'https://www.zhongwuya.site';
    assert.equal(resolveOrigin(envVersion), online);
    const token = 'a'.repeat(43);
    const requests = [];
    const api = pageApi({
      getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
      getStorageSync: () => ({ origin: online, token, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      request({ url, header, method, success }) {
        requests.push({ url, header, method });
        const data = url.endsWith('/pages/home') ? { page: 'home', body: {} } : { nodes: [], counts: {} };
        success({ statusCode: 200, data });
      },
    });
    assert.deepEqual(await api.page('home'), {});
    assert.deepEqual(await api.catalog(), { nodes: [], counts: {} });
    assert.deepEqual(requests.map(({ url }) => url), [`${online}/api/public/pages/home`, `${online}/api/public/catalog`]);
    for (const { header, method } of requests) {
      assert.equal(method, 'GET');
      assert.equal(header.Authorization, `Bearer ${token}`);
      assert.equal(header.Cookie, undefined);
    }
    assert.equal(api.mediaUrl('/api/public/media/6'), '/api/public/media/6');
  });
}

test('a stored visitor from another origin cannot authorize published reads', async () => {
  let count = 0;
  const api = pageApi({
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getStorageSync: () => ({ origin, token: 'b'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    request({ success }) {
      count++;
      success({ statusCode: 401, data: {} });
    },
  });
  await assert.rejects(api.page('home'));
  assert.equal(count, 0);
});

test('published JSON sends a bearer from the current origin-bound visitor session', async () => {
  const configured = resolveOrigin('develop');
  const token = 'c'.repeat(43);
  let sentBearer = false;
  const api = pageApi({
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getStorageSync: () => ({ origin: configured, token, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    request({ url, header, success }) {
      sentBearer = url === `${configured}/api/public/pages/home` && header.Authorization === `Bearer ${token}` && header.Cookie === undefined;
      success({ statusCode: 200, data: { page: 'home', body: {} } });
    },
  });
  assert.deepEqual(await api.page('home'), {});
  assert.equal(sentBearer, true);
});
test('a misconfigured release does not inherit develop or use IP, paths or arbitrary ports', () => {
  const config = { develop: 'http://127.0.0.1:5155', trial: origin };
  assert.equal(resolveOrigin('develop', config), config.develop);
  assert.equal(resolveOrigin('trial', config), origin);
  assert.equal(resolveOrigin('release', config), '');
  assert.equal(resolveOrigin(undefined, config), '');
  assert.equal(resolveOrigin(undefined), '');
  for (const value of ['https://127.0.0.1', 'http://showcase.example.com', `${origin}/api`, `${origin}:5155`,
    'https://user@showcase.example.com', `${origin}?path=`, 'https://demo.localhost', 'https://127.0.0.1.nip.io:123']) {
    assert.equal(resolveOrigin('release', { release: value }), '', value);
  }
});

test('product search only sends bounded public GET parameters and preserves decimal IDs', async () => {
  const data = { page: 2, page_size: 20, total: 24, items: [{ id: largeId, body: { name: '有效' } }] };
  const { api, calls } = client(({ success }) => success({ statusCode: 200, data }));
  assert.deepEqual(await api.products({ board_id: largeId, node_id: '2', q: '  美白/组合  ', revision: '9' }, 2), data);
  const req = calls[0];
  const url = new URL(req.path, origin);
  assert.ok(req.path.startsWith('/api/public/'));
  assert.equal(url.pathname, '/api/public/products');
  assert.deepEqual(Object.fromEntries(url.searchParams), { board_id: largeId, q: '美白/组合', page: '2', page_size: '20' });
  await assert.rejects(api.products({ board_id: 'bad' }, 1), { kind: 'input' });
  await assert.rejects(api.product('9223372036854775808'), { kind: 'input' });
  await assert.rejects(api.page('../manage'), { kind: 'input' });
  assert.equal(calls.length, 1);
});

test('detail distinguishes not public, transport failure and invalid responses', async () => {
  const missing = client(({ success }) => success({ statusCode: 404, data: {} }));
  await assert.rejects(missing.api.product(largeId), { kind: 'missing' });
  assert.equal(missing.calls[0].path, `/api/public/products/${largeId}`);
  await assert.rejects(client(({ fail }) => fail()).api.case('1'), { kind: 'network' });
  await assert.rejects(client(({ success }) => success({ statusCode: 302 })).api.case('1'), { kind: 'http' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { id: 1, body: {} } })).api.case('1'), { kind: 'contract' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { id: '2', body: {} } })).api.case('1'), { kind: 'contract' });
  await assert.rejects(createPublicApi({ origin: '', request() { assert.fail('no fallback'); } }).page('home'), { kind: 'config' });
});

test('known page and case list use different endpoints and strict envelope shapes', async () => {
  const { api, calls } = client(({ path, success }) => success({ statusCode: 200, data: path.endsWith('/home')
    ? { page: 'home', body: {} } : { items: [], total: 0, page: 1, page_size: 20 } }));
  assert.deepEqual(await api.page('home'), {});
  await api.cases({ tag: '护理 + 样例', q: '  亮泽 ' }, 1);
  assert.deepEqual(Object.fromEntries(new URL(calls[1].path, origin).searchParams), { tag: '护理 + 样例', q: '亮泽', page: '1', page_size: '20' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { nodes: [], counts: [] } })).api.catalog(), { kind: 'contract' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { items: [], total: 0, page: 2, page_size: 20 } })).api.cases({}, 1), { kind: 'contract' });
});

test('image references accept only canonical relative published media paths', () => {
  const { api } = client(() => assert.fail('media URL resolution is pure'));
  assert.equal(api.mediaUrl(`/api/public/media/${largeId}`), `/api/public/media/${largeId}`);
  for (const path of [`${origin}/api/public/media/2`, '//elsewhere.test/p.jpg', '/api/admin/media/2', '/api/public/media/02',
    '/api/public/media/2?preview=1', '/api/public/media/%32', '/api/public/media/2#sample', '/api/public/media/2\n']) {
    assert.equal(api.mediaUrl(path), '', path);
  }
});

test('cover thumbnails accept only canonical relative thumbnail paths', () => {
  const { api } = client(() => assert.fail('thumbnail URL resolution is pure'));
  const path = `/api/public/media/${largeId}/thumbnail`;
  assert.equal(api.thumbnailUrl(path), path);
  assert.equal(api.thumbnailUrl(origin + path), '');
  assert.equal(api.mediaUrl(path), '');
  for (const invalid of [undefined, `${origin}.outside.test${path}`, `//showcase.example.com${path}`,
    `https://other.example.com${path}`, '/api/public/media/42', '/api/public/media/042/thumbnail',
    '/api/public/media/9223372036854775808/thumbnail', `/api/admin/media/${largeId}/thumbnail`,
    `${path}?size=96`, `${path}#poster`, `${path}/`, `${path}\n`, path.replace(largeId, '%34')]) {
    assert.equal(api.thumbnailUrl(invalid), '', invalid);
  }
  assert.equal(createPublicApi({ origin: '', request() {} }).thumbnailUrl(path), '');
});

test('generated-only catalog thumbnails accept their own canonical relative route', () => {
  const { api } = client(() => assert.fail('thumbnail URL resolution is pure'));
  const path = `/api/public/media/${largeId}/catalog-thumbnail`;
  assert.equal(api.catalogThumbnailUrl(path), path);
  assert.equal(api.catalogThumbnailUrl(origin + path), '');
  assert.equal(api.thumbnailUrl(path), '');
  assert.equal(api.mediaUrl(path), '');
  for (const invalid of [`${origin}.outside.test${path}`, `https://other.example.com${path}`,
    path.replace(largeId, '04'), path.replace(largeId, '9223372036854775808'), `${path}?v=1`,
    `${path}\n`, `/api/admin/media/${largeId}/catalog-thumbnail`, `/api/public/media/${largeId}/thumbnail`]) {
    assert.equal(api.catalogThumbnailUrl(invalid), '', invalid);
  }
});
