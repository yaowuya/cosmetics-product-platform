import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createRenderer, h } from 'vue';
import { compileScript, parse } from 'vue/compiler-sfc';
import { goBack } from '../h5/src/platform.ts';

const origin = 'https://h5.invalid';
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

test('browser cache restore reloads a product whose earlier request was discarded', async t => {
  const { window } = browser(t);
  const first = Promise.withResolvers();
  let loads = 0;
  t.mock.method(globalThis, 'fetch', async path => {
    assert.equal(path, detailPath);
    return ++loads === 1 ? first.promise : Response.json({ id: '2', body: { name: '恢复后的产品' } });
  });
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

test('a directly shared product returns to the H5 catalog instead of offsite history', t => {
  const { location, history } = browser(t, { referrer: 'https://share.invalid/' });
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
