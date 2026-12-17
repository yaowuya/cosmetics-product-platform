import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { publicGet } from '../h5/src/public-api.ts';

function source(path) {
  return readFileSync(new URL(`../h5/src/${path}`, import.meta.url), 'utf8');
}

test('a direct public product read does not first check a visitor session', async t => {
  const path = '/api/public/products/2';
  const detail = { id: '2', body: { name: '公开商品' } };
  const location = { origin: 'https://showcase.test', pathname: '/products', search: '?id=2', replace: t.mock.fn() };
  Object.defineProperty(globalThis, 'window', { value: { location }, configurable: true });
  t.after(() => delete globalThis.window);
  const calls = t.mock.method(globalThis, 'fetch', async url => url === path
    ? Response.json(detail) : new Response(null, { status: 401 }));
  assert.deepEqual(await publicGet(path), detail);
  assert.deepEqual(calls.mock.calls.map(call => call.arguments[0]), [path]);
  assert.equal(location.replace.mock.callCount(), 0);
});

test('the public pages do not mount visitor login or exit controls', () => {
  for (const name of ['Home', 'HotNew', 'Catalog', 'Product', 'Contact']) {
    assert.doesNotMatch(source(`pages/${name}.vue`), /VisitorGate|visitor-access|退出登录/);
  }
  assert.doesNotMatch(source('pages.json'), /pages\/Login/);
  assert.doesNotMatch(source('main.ts'), /registerVisitorRecovery/);
});

test('detail prioritizes its original cover while gallery images remain lazy', () => {
  assert.match(source('views/ProductView.vue'), /<img\b[^>]*:src="detailPhoto"[^>]*fetchpriority="high"/);
  assert.match(source('views/ProductDetailImage.vue'), /<img\b[^>]*:src="src"[^>]*decoding="async"/);
});
