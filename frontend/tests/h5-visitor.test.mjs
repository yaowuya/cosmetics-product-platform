import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createRenderer, h } from 'vue';
import { compileScript, parse } from 'vue/compiler-sfc';
import { goBack } from '../h5/src/platform.ts';
import { loginFeedback, registerVisitorRecovery, safeVisitorNext } from '../h5/src/visitor-access.ts';
import { readResponse } from '../shared/contracts.ts';

const origin = 'https://h5.invalid';
const serverTime = Date.UTC(2026, 11, 9, 10);
const sessionPath = '/api/public/access/me';
const detailPath = '/api/public/products/2';

function browser(t, options = {}) {
  const location = {
    origin, pathname: options.pathname ?? '/products', search: options.search ?? '?id=2',
    assign: t.mock.fn(), replace: t.mock.fn(),
  };
  const window = Object.assign(new EventTarget(), { location });
  const document = Object.assign(new EventTarget(), { referrer: options.referrer ?? '' });
  const history = { length: 2, back: t.mock.fn() };
  for (const [key, value] of Object.entries({ window, document, history })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  return { window, location, history };
}

function useClock(t, wallTime) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let elapsed = 0;
  t.mock.method(Date, 'now', () => wallTime + elapsed);
  t.mock.method(performance, 'now', () => elapsed);
  return async ms => {
    elapsed += ms;
    t.mock.timers.tick(ms);
    await setImmediate();
  };
}

function activeSession(expiry = serverTime + 60_000, date = new Date(serverTime).toUTCString()) {
  return Response.json({
    id: '1', login: '13800138000', expires_at: new Date(expiry).toISOString(), csrf_token: 'fixture',
  }, { headers: date ? { Date: date } : {} });
}

// Run Vue lifecycle and render functions while stubbing only the DOM host operations.
function mount(t, component, slots) {
  const node = (tag = '', text = '') => ({ tag, text, props: {}, children: [] });
  const root = node();
  function remove(child) {
    const siblings = child.parent?.children;
    if (siblings) siblings.splice(siblings.indexOf(child), 1);
    child.parent = undefined;
  }
  const renderer = createRenderer({
    createElement: tag => node(tag), createComment: () => node(), createText: text => node('', text),
    setText(child, text) { child.text = text; },
    setElementText(child, text) { child.text = text; child.children.length = 0; },
    patchProp(child, key, _previous, value) { child.props[key] = value; },
    insert(child, parent, anchor) {
      remove(child);
      parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, child);
      child.parent = parent;
    },
    remove,
    parentNode: child => child.parent,
    nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null,
  });
  renderer.render(h(component, null, slots), root);
  const unmount = () => renderer.render(null, root);
  t.after(unmount);
  return { root, unmount };
}

function containsText(node, text) {
  return node.text.includes(text) || node.children.some(child => containsText(child, text));
}

async function importProduct() {
  const sourceRoot = new URL('../h5/src/', import.meta.url).href;
  const hook = registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith(sourceRoot) || !url.endsWith('.vue')) return nextLoad(url, context);
      const { descriptor } = parse(readFileSync(new URL(url), 'utf8'), { filename: new URL(url).pathname });
      const script = compileScript(descriptor, { id: url, inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
      return { format: 'module-typescript', source: script.content, shortCircuit: true };
    },
  });
  try { return (await import('../h5/src/pages/Product.vue')).default; }
  finally { hook.deregister(); }
}

test('retain only approved display routes and canonical product ids', () => {
  for (const value of ['https://elsewhere.invalid', '//elsewhere.invalid', '/\\elsewhere.invalid', '/preview?id=2&revision=1',
    '/admin/', '/unknown', '/products?id=0', '/products?id=1%0A', '/products?id=9223372036854775808', '/products?id=1&id=2']) {
    assert.equal(safeVisitorNext(value), '/', value);
  }
  assert.equal(safeVisitorNext('/products?id=2'), '/products?id=2');
  assert.equal(safeVisitorNext('/pages/Product?id=9223372036854775807&next=/login'), '/products?id=9223372036854775807');
  assert.equal(safeVisitorNext('/catalog'), '/catalog');
});

test('match the router case-insensitively with one optional trailing slash and preserve product IDs', () => {
  for (const [link, expected] of [
    ['/catalog/', '/catalog'], ['/CATALOG/', '/catalog'], ['/pages/HotNew/#top', '/hot-new'], ['/pages/cOnTaCt/', '/contact'],
    ['/Products/?id=9007199254740993&source=qr', '/products?id=9007199254740993'],
    ['/pages/Product/?id=9223372036854775807', '/products?id=9223372036854775807'],
  ]) assert.equal(safeVisitorNext(link), expected, link);

  for (const link of ['//products/?id=2', '/%2fproducts/?id=2', '/products//?id=2', '/products/../catalog/',
    '/unknown/', '/products/?id=9223372036854775808', '/products/?id=2&id=3']) {
    assert.equal(safeVisitorNext(link), '/', link);
  }
});

test('a denied visitor on a mixed-case product link is sent to login with the same product id', async t => {
  const { location } = browser(t, { pathname: '/Products/', search: '?id=9007199254740993' });
  const { verifyVisitor } = await import('../h5/src/visitor-access.ts?denied');
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  assert.equal(await verifyVisitor(), false);
  assert.deepEqual(location.replace.mock.calls.map(call => call.arguments), [['/login?next=%2Fproducts%3Fid%3D9007199254740993']]);
});

test('a fast device clock does not reject a current server session', async t => {
  const { location } = browser(t);
  useClock(t, serverTime + 7 * 24 * 60 * 60_000);
  t.mock.method(globalThis, 'fetch', async () => activeSession());
  const { verifyVisitor } = await import('../h5/src/visitor-access.ts?clock-skew');
  assert.equal(await verifyVisitor(), true);
  assert.equal(location.replace.mock.callCount(), 0);
});

test('the gate hides content while the server confirms expiry despite a slow device clock', async t => {
  const { location } = browser(t);
  const advance = useClock(t, serverTime - 7 * 24 * 60 * 60_000);
  const confirmation = Promise.withResolvers();
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async () => ++checks === 1
    ? activeSession(serverTime + 4_000) : confirmation.promise);
  const { VisitorGate, verifyVisitor } = await import('../h5/src/visitor-access.ts?expiry');
  const { root } = mount(t, VisitorGate, { default: () => h('article', '授权产品') });
  assert.equal(await verifyVisitor(), true);
  await setImmediate();
  assert.equal(root.children.find(child => containsText(child, '授权产品'))?.props.inert, false);
  await advance(4_000);
  assert.equal(checks, 2);
  assert.equal(root.children.find(child => containsText(child, '授权产品'))?.props.style.visibility, 'hidden');
  assert.equal(location.replace.mock.callCount(), 0);
  confirmation.resolve(new Response(null, { status: 401 }));
  await setImmediate();
  assert.equal(containsText(root, '授权产品'), false);
  assert.deepEqual(location.replace.mock.calls.map(call => call.arguments), [['/login?next=%2Fproducts%3Fid%3D2']]);
});

test('an uncertain expiry at HTTP Date precision waits for the server to confirm a renewed session', async t => {
  const { location } = browser(t);
  const advance = useClock(t, serverTime);
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async () => ++checks === 1
    ? activeSession(serverTime + 250) : activeSession());
  const { VisitorGate } = await import('../h5/src/visitor-access.ts?near-expiry');
  const { root } = mount(t, VisitorGate, { default: () => h('article', '授权产品') });
  await setImmediate();
  assert.equal(containsText(root, '授权产品'), false);
  assert.equal(location.replace.mock.callCount(), 0);
  await advance(1_001);
  assert.equal(checks, 2);
  assert.equal(containsText(root, '授权产品'), true);
});

test('a server check without a usable Date shows a retryable error, not content or a login redirect', async t => {
  const { location } = browser(t);
  useClock(t, serverTime + 7 * 24 * 60 * 60_000);
  let date = '';
  t.mock.method(globalThis, 'fetch', async () => activeSession(undefined, date));
  const { VisitorGate, verifyVisitor } = await import('../h5/src/visitor-access.ts?missing-date');
  const { root } = mount(t, VisitorGate, { default: () => h('article', '授权产品') });
  await setImmediate();
  assert.equal(containsText(root, '授权产品'), false);
  assert.equal(containsText(root, '暂时无法确认访问权限'), true);
  assert.equal(location.replace.mock.callCount(), 0);
  date = new Date(serverTime).toUTCString();
  assert.equal(await verifyVisitor(true), true);
  await setImmediate();
  assert.equal(containsText(root, '授权产品'), true);
});

test('browser cache restore reloads a product whose earlier request was discarded', async t => {
  const { window } = browser(t);
  useClock(t, serverTime);
  const first = Promise.withResolvers();
  let loads = 0;
  t.mock.method(globalThis, 'fetch', async path => {
    if (path === sessionPath) return activeSession();
    assert.equal(path, detailPath);
    return ++loads === 1 ? first.promise : Response.json({ id: '2', body: { name: '恢复后的产品' } });
  });
  registerVisitorRecovery();
  const { root, unmount } = mount(t, await importProduct());
  try {
    await setImmediate();
    assert.equal(loads, 1);
    window.dispatchEvent(new Event('pagehide'));
    const show = Object.assign(new Event('pageshow'), { persisted: true });
    window.dispatchEvent(show);
    await setImmediate();
    assert.equal(loads, 2);
    assert.equal(containsText(root, '恢复后的产品'), true);
    first.resolve(Response.json({ id: '2', body: { name: '已丢弃的请求' } }));
    await setImmediate();
    assert.equal(containsText(root, '恢复后的产品'), true);
    assert.equal(containsText(root, '已丢弃的请求'), false);
  } finally {
    unmount();
  }
});

test('a product opened after share login returns to the H5 catalog instead of browser history', t => {
  const { location, history } = browser(t, { referrer: `${origin}/login?next=%2Fproducts%3Fid%3D2` });
  goBack('/catalog');
  assert.equal(history.back.mock.callCount(), 0);
  assert.deepEqual(location.assign.mock.calls.map(call => call.arguments), [['/catalog']]);
});

test('a product opened from the catalog returns to its existing history entry', t => {
  const { location, history } = browser(t, { referrer: `${origin}/pages/Catalog/?section=essence` });
  goBack('/catalog');
  assert.equal(history.back.mock.callCount(), 1);
  assert.equal(location.assign.mock.callCount(), 0);
});

test('visitor login is an independent H5 page', () => {
  const pages = JSON.parse(readFileSync(new URL('../h5/src/pages.json', import.meta.url), 'utf8'));
  assert.ok(pages.pages.some(page => page.path === 'pages/Login'));
  assert.ok(pages.tabBar.list.every(tab => tab.pagePath !== 'pages/Login'));
});

test('登录页在服务端故障时显示可读文案而非 HTTP 状态', async () => {
  const error = await readResponse(new Response('Internal Server Error', { status: 500 })).then(() => undefined, cause => cause);
  assert.equal(loginFeedback(error), '服务暂时不可用，请稍后重试。');
  assert.equal(loginFeedback(new TypeError('x')), '暂时无法登录，请稍后重试。');
});
