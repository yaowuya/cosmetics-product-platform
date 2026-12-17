const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveOrigin } = require('../lib/config');
const { createPublicApi, pageApi } = require('../lib/public-api');

const origin = 'https://showcase.example.com';
const largeId = '9007199254740993';

function client(respond) {
  const calls = [];
  const api = createPublicApi({ origin, request(options) { calls.push(options); respond(options); } });
  return { api, calls };
}

for (const envVersion of ['develop', 'trial', 'release']) {
  test(`${envVersion} reads published posters and catalog anonymously from the configured HTTPS origin`, async () => {
    const onlineOrigin = 'https://www.zhongwuya.site';
    const posters = { poster_asset_urls: ['/api/public/media/6'] };
    const catalog = { nodes: [], counts: {} };
    const calls = [];
    const api = pageApi({
      getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
      request({ method, url, header, success }) {
        calls.push({ method, url, header });
        success({ statusCode: 200, data: url.endsWith('/pages/home') ? { page: 'home', body: posters } : catalog });
      },
    });

    assert.deepEqual(await api.page('home'), posters);
    assert.deepEqual(await api.catalog(), catalog);
    assert.deepEqual(calls, [
      { method: 'GET', url: `${onlineOrigin}/api/public/pages/home`, header: { Accept: 'application/json' } },
      { method: 'GET', url: `${onlineOrigin}/api/public/catalog`, header: { Accept: 'application/json' } },
    ]);
    assert.equal(api.mediaUrl(posters.poster_asset_urls[0]), `${onlineOrigin}/api/public/media/6`);
  });
}

test('a misconfigured release does not inherit develop or use IP, paths or arbitrary ports', () => {
  const config = { develop: 'http://127.0.0.1:5155', trial: origin };
  assert.equal(resolveOrigin('develop', config), config.develop);
  assert.equal(resolveOrigin('trial', config), origin);
  assert.equal(resolveOrigin('release', config), '');
  assert.equal(resolveOrigin('release', { release: origin }), origin);
  assert.equal(resolveOrigin(undefined, config), '');
  assert.equal(resolveOrigin('preview', { preview: origin }), '');
  for (const value of ['', 'https://127.0.0.1', 'http://showcase.example.com', `${origin}/api`, `${origin}:5155`,
    'https://user@showcase.example.com', `${origin}?path=`, 'https://demo.localhost', 'https://127.0.0.1.nip.io:123']) {
    assert.equal(resolveOrigin('release', { release: value }), '', value);
  }
});

test('the native transport preserves a legacy server denial without consulting a stored token', async () => {
  const calls = [];
  let storageReads = 0;
  const api = pageApi({
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getStorageSync() {
      storageReads++;
      return { origin: resolveOrigin('develop'), token: 'T'.repeat(43), expiresAt: new Date(Date.now() + 60000).toISOString() };
    },
    request({ url, header, success }) {
      calls.push({ url, header });
      success({ statusCode: 401, data: {} });
    },
  });
  await assert.rejects(api.product(largeId), { kind: 'http', status: 401 });
  assert.deepEqual(calls, [{ url: `${resolveOrigin('develop')}/api/public/products/${largeId}`, header: { Accept: 'application/json' } }]);
  assert.equal(storageReads, 0);
});

test('unrecognized native environments cannot issue public requests', async () => {
  const api = pageApi({
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'preview' } }),
    request() { assert.fail('unknown environment made a request'); },
  });
  await assert.rejects(api.page('home'), { kind: 'config' });
  assert.equal(api.mediaUrl('/api/public/media/6'), '');
});

test('product search only sends bounded public GET parameters and preserves decimal IDs', async () => {
  const data = { page: 2, page_size: 20, total: 24, items: [{ id: largeId, body: { name: '有效' } }] };
  const { api, calls } = client(({ success }) => success({ statusCode: 200, data }));
  assert.deepEqual(await api.products({ board_id: largeId, node_id: '2', q: '  美白/组合  ', revision: '9' }, 2), data);
  const req = calls[0];
  assert.equal(req.method, 'GET');
  const url = new URL(req.url);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, '/api/public/products');
  assert.deepEqual(Object.fromEntries(url.searchParams), { board_id: largeId, q: '美白/组合', page: '2', page_size: '20' });
  assert.equal(req.header.Authorization, undefined);
  assert.equal(req.header.Cookie, undefined);
  await assert.rejects(api.products({ board_id: 'bad' }, 1), { kind: 'input' });
  await assert.rejects(api.product('9223372036854775808'), { kind: 'input' });
  await assert.rejects(api.page('../manage'), { kind: 'input' });
  assert.equal(calls.length, 1);
});

test('detail distinguishes not public, transport failure and invalid responses', async () => {
  const missing = client(({ success }) => success({ statusCode: 404, data: {} }));
  await assert.rejects(missing.api.product(largeId), { kind: 'missing' });
  assert.equal(missing.calls[0].url, `${origin}/api/public/products/${largeId}`);
  await assert.rejects(client(({ fail }) => fail()).api.case('1'), { kind: 'network' });
  await assert.rejects(client(({ success }) => success({ statusCode: 302 })).api.case('1'), { kind: 'http' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { id: 1, body: {} } })).api.case('1'), { kind: 'contract' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { id: '2', body: {} } })).api.case('1'), { kind: 'contract' });
  await assert.rejects(createPublicApi({ origin: '', request() { assert.fail('no fallback'); } }).page('home'), { kind: 'config' });
});

test('known page and case list use different endpoints and strict envelope shapes', async () => {
  const { api, calls } = client(({ url, success }) => success({ statusCode: 200, data: url.endsWith('/home')
    ? { page: 'home', body: {} } : { items: [], total: 0, page: 1, page_size: 20 } }));
  assert.deepEqual(await api.page('home'), {});
  await api.cases({ tag: '护理 + 样例', q: '  亮泽 ' }, 1);
  assert.deepEqual(Object.fromEntries(new URL(calls[1].url).searchParams), { tag: '护理 + 样例', q: '亮泽', page: '1', page_size: '20' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { nodes: [], counts: [] } })).api.catalog(), { kind: 'contract' });
  await assert.rejects(client(({ success }) => success({ statusCode: 200, data: { items: [], total: 0, page: 2, page_size: 20 } })).api.cases({}, 1), { kind: 'contract' });
});

test('remote images accept only canonical same-origin published media paths', () => {
  const { api } = client(() => assert.fail('media URL resolution is pure'));
  assert.equal(api.mediaUrl(`/api/public/media/${largeId}`), `${origin}/api/public/media/${largeId}`);
  for (const path of [`${origin}/api/public/media/2`, '//elsewhere.test/p.jpg', '/api/admin/media/2', '/api/public/media/02',
    '/api/public/media/2?preview=1', '/api/public/media/%32', '/api/public/media/2#sample', '/api/public/media/2\n']) {
    assert.equal(api.mediaUrl(path), '', path);
  }
});

test('cover thumbnails accept only canonical thumbnail paths from the configured origin', () => {
  const { api } = client(() => assert.fail('thumbnail URL resolution is pure'));
  const path = `/api/public/media/${largeId}/thumbnail`;
  assert.equal(api.thumbnailUrl(path), origin + path);
  assert.equal(api.thumbnailUrl(origin + path), origin + path);
  assert.equal(api.mediaUrl(path), '');
  for (const invalid of [undefined, `${origin}.outside.test${path}`, `//showcase.example.com${path}`,
    `https://other.example.com${path}`, '/api/public/media/42', '/api/public/media/042/thumbnail',
    '/api/public/media/9223372036854775808/thumbnail', `/api/admin/media/${largeId}/thumbnail`,
    `${path}?size=96`, `${path}#poster`, `${path}/`, `${path}\n`, path.replace(largeId, '%34')]) {
    assert.equal(api.thumbnailUrl(invalid), '', invalid);
  }
  assert.equal(createPublicApi({ origin: '', request() {} }).thumbnailUrl(path), '');
});

test('generated-only catalog thumbnails accept their own canonical same-origin route', () => {
  const { api } = client(() => assert.fail('thumbnail URL resolution is pure'));
  const path = `/api/public/media/${largeId}/catalog-thumbnail`;
  assert.equal(api.catalogThumbnailUrl(path), origin + path);
  assert.equal(api.catalogThumbnailUrl(origin + path), origin + path);
  assert.equal(api.thumbnailUrl(path), '');
  assert.equal(api.mediaUrl(path), '');
  for (const invalid of [`${origin}.outside.test${path}`, `https://other.example.com${path}`,
    path.replace(largeId, '04'), path.replace(largeId, '9223372036854775808'), `${path}?v=1`,
    `${path}\n`, `/api/admin/media/${largeId}/catalog-thumbnail`, `/api/public/media/${largeId}/thumbnail`]) {
    assert.equal(api.catalogThumbnailUrl(invalid), '', invalid);
  }
});
