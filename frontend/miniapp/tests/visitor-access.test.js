const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveOrigin } = require('../lib/config');
const { createVisitorAccess, guardVisitorPage, safeVisitorTarget } = require('../lib/visitor-access');

const origin = 'https://reader.example.cn';
const media = `${origin}/api/public/media/9/thumbnail`;
const old = 'A'.repeat(43), current = 'B'.repeat(43);
const future = () => new Date(Date.now() + 60_000).toISOString();

function platform() {
  const downloads = [], requests = [], removed = [];
  let stored;
  const api = {
    getStorageSync: () => stored,
    setStorageSync: (_, value) => { stored = value; },
    removeStorageSync: () => { stored = undefined; },
    request: options => { requests.push(options); },
    downloadFile: options => { downloads.push(options); },
    getFileSystemManager: () => ({ unlink: ({ filePath }) => removed.push(filePath) }),
  };
  return { api, downloads, requests, removed };
}

test('native access validates return targets and keeps detail identifiers intact', () => {
  assert.equal(safeVisitorTarget('/pages/product/index?id=9223372036854775807'), '/pages/product/index?id=9223372036854775807');
  assert.equal(safeVisitorTarget('/pages/catalog/index'), '/pages/catalog/index');
  for (const value of ['//external.invalid', '/pages/login/index', '/pages/product/index?id=0', '/pages/product/index?id=3&next=/']) {
    assert.equal(safeVisitorTarget(value), '/pages/home/index');
  }
});

test('bearer is bound to trusted protected requests and images', async () => {
  const { api, requests, downloads, removed } = platform();
  const access = createVisitorAccess(api, origin);
  access.setVisitorToken(old, future());
  const me = access.verify();
  assert.equal(requests[0].header.Authorization, `Bearer ${old}`);
  assert.equal(requests[0].url, `${origin}/api/public/access/me`);
  requests[0].success({ statusCode: 200, data: { login: 'reader', expires_at: future() } });
  assert.equal(await me, true);
  await assert.rejects(access.download('https://external.invalid/api/public/media/9'));
  const image = access.download(media);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].header.Authorization, `Bearer ${old}`);
  downloads[0].success({ statusCode: 200, tempFilePath: 'wxfile://image-9' });
  assert.equal(await image, 'wxfile://image-9');
  const partial = access.download(media);
  downloads[1].success({ statusCode: 206, tempFilePath: 'wxfile://image-206' });
  assert.equal(await partial, 'wxfile://image-206');
  access.clearVisitorSession();
  assert.equal(api.getStorageSync(), undefined);
  assert.deepEqual(removed, ['wxfile://image-9', 'wxfile://image-206']);
});

test('a stale download cannot display files or revoke a later login', async () => {
  const { api, downloads, removed } = platform();
  const access = createVisitorAccess(api, origin);
  let invalidations = 0;
  access.subscribe(() => { invalidations++; });
  access.setVisitorToken(old, future());
  const staleDenied = access.download(media);
  const staleSuccess = access.download(media);
  access.setVisitorToken(current, future());
  downloads[0].success({ statusCode: 401 });
  downloads[1].success({ statusCode: 200, tempFilePath: 'wxfile://outdated' });
  await assert.rejects(staleDenied);
  await assert.rejects(staleSuccess);
  assert.deepEqual(removed, ['wxfile://outdated']);
  assert.equal(api.getStorageSync().token, current);
  assert.equal(invalidations, 0);
  const rejected = access.download(media);
  downloads[2].success({ statusCode: 401 });
  await assert.rejects(rejected);
  assert.equal(invalidations, 1);
  assert.equal(api.getStorageSync(), undefined);
});

test('a login reply from a departed view does not install a visitor session', async () => {
  const { api, requests } = platform();
  const access = createVisitorAccess(api, origin);
  let active = true;
  const handoff = access.signIn('reader', '012345', () => active);
  active = false;
  requests[0].success({ statusCode: 200, data: { access_token: old, expires_at: future() } });
  assert.equal(await handoff, false);
  assert.equal(api.getStorageSync(), undefined);
});

test('foreground retry starts the page only after access and denial runs its cleanup', async t => {
  const { api, requests } = platform();
  const events = [];
  api.getAccountInfoSync = () => ({miniProgram:{envVersion:'develop'}});
  api.reLaunch = ({url}) => events.push(url);
  api.setStorageSync('test', {origin:resolveOrigin('develop'), token:old, expiresAt:future()});
  const savedWx = global.wx;
  global.wx = api;
  t.after(() => { global.wx = savedWx; });
  const page = guardVisitorPage('/pages/catalog/index', {
    data:{ rows:[] },
    onLoad() { events.push('load'); this.setData({rows:['visible']}); },
    onShow() { events.push('show'); },
    onHide() { events.push('hide'); },
    onUnload() { this.onHide(); events.push('cleanup'); },
  });
  page.setData = patch => Object.assign(page.data, patch);
  const first = page.onLoad();
  page.onShow();
  requests[0].fail();
  await first;
  assert.deepEqual(events, []);
  assert.equal(page.data.visitorLoaded, false);
  const retry = page.onVisitorRetry();
  requests[1].success({ statusCode: 200, data: { expires_at: future() } });
  await retry;
  assert.deepEqual(events, ['load','show']);
  assert.deepEqual(page.data.rows, ['visible']);
  page.onHide();
  const returning = page.onShow();
  assert.equal(page.data.visitorReady, false);
  requests[2].success({ statusCode: 401 });
  await returning;
  assert.deepEqual(events.slice(2, 5), ['hide','hide','cleanup']);
  assert.match(events.at(-1), /^\/pages\/login\/index\?/);
  assert.deepEqual(page.data.rows, []);
  assert.equal(page.data.visitorLoaded, false);
  page.onUnload();
});
