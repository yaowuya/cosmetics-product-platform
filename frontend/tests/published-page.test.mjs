import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createRenderer, h } from 'vue';
import { usePublishedPage } from '../h5/src/use-published-page.ts';

// Mount the real page lifecycle with a comment node in place of the browser DOM.
function openHome(t, respond) {
  const request = t.mock.fn(respond);
  t.mock.method(globalThis, 'fetch', (...args) => {
    if (args[0] !== '/api/public/access/me') return request(...args);
    const now = Date.now();
    return Promise.resolve(Response.json({ id: '1', login: 'local-test-reader', expires_at: new Date(now + 60_000).toISOString() },
      { headers: { Date: new Date(now).toUTCString() } }));
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  let page;
  const container = {};
  renderer.render(h({
    setup() {
      page = usePublishedPage('home');
      return () => null;
    },
  }), container);
  const close = () => renderer.render(null, container);
  t.after(close);
  async function advance(ms = 1000) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { page, request, advance, close };
}

test('首页遇到网关拒绝或拦截页时保持加载，数据恢复后停止重试', async t => {
  const responses = [
    new Response('Forbidden', { status: 403 }),
    new Response('<html>暂时不可用</html>'),
    Response.json({ page: 'home', body: { title: '已发布' } }),
  ];
  const { page, request, advance } = openHome(t, () => Promise.resolve(responses.shift()));
  await setImmediate();
  assert.equal(page.loading.value, true);
  assert.equal(page.error.value, '');
  await advance(999);
  assert.equal(request.mock.callCount(), 1);
  await advance(1);
  assert.equal(request.mock.callCount(), 2);
  assert.equal(request.mock.calls[1].arguments[1].cache, 'no-store');
  assert.equal(page.error.value, '');
  await advance();
  assert.deepEqual(page.body.value, { title: '已发布' });
  assert.equal(page.loading.value, false);
  await advance(10_000);
  assert.equal(request.mock.callCount(), 3);
});

test('首页连续失败六次才显示错误，手动重试可重新获取数据', async t => {
  let online = false;
  const { page, request, advance } = openHome(t, async () => {
    if (!online) throw new TypeError('Failed to fetch');
    return Response.json({ page: 'home', body: {} });
  });
  await setImmediate();
  for (let retry = 0; retry < 5; retry++) {
    assert.equal(page.loading.value, true);
    assert.equal(page.error.value, '');
    await advance();
  }
  assert.equal(page.loading.value, false);
  assert.ok(page.error.value);
  await advance(10_000);
  assert.equal(request.mock.callCount(), 6);
  const retry = page.retry();
  await setImmediate();
  assert.equal(page.loading.value, true);
  assert.equal(page.error.value, '');
  online = true;
  await advance();
  await retry;
  assert.equal(request.mock.callCount(), 8);
  assert.equal(page.error.value, '');
});

test('离开首页时取消等待中的重试', async t => {
  const { close, request, advance } = openHome(t, async () => { throw new TypeError('offline'); });
  await setImmediate();
  close();
  await advance();
  assert.equal(request.mock.callCount(), 1);
});

test('已撤下的页面立即反馈缺失', async t => {
  const { page, request, advance } = openHome(t, async () => new Response(null, { status: 404 }));
  await setImmediate();
  assert.equal(page.error.value, 'HTTP 404');
  await advance(10_000);
  assert.equal(request.mock.callCount(), 1);
});
