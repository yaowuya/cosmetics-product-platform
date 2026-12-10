const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

const directory = resolve(__dirname, '../pages/login');
const filename = resolve(directory, 'index.js');
const script = readFileSync(filename, 'utf8');
const markup = readFileSync(resolve(directory, 'index.wxml'), 'utf8');
const styles = readFileSync(resolve(directory, 'index.wxss'), 'utf8');

function openLogin(wx) {
  let page;
  runInNewContext(script, {
    require: createRequire(filename),
    wx,
    Page(definition) {
      page = { ...definition, setData(patch) { Object.assign(this.data, patch); } };
    },
  }, { filename });
  page.onLoad();
  return page;
}

function styleOf(className) {
  return styles.match(new RegExp(`^\\.${className}\\s*\\{([^}]+)\\}`, 'm'))?.[1] || '';
}

test('agreement text wraps beside a small checkbox, not under it', () => {
  assert.match(markup, /微肽生物/);
  assert.doesNotMatch(markup, /登录查看产品目录|CATALOG ACCESS/);
  assert.match(markup, /<view class="access-check \{\{agreed \? 'access-check-on' : ''\}\}"[\s\S]*bindtap="toggleAgree" \/>\s*<view class="access-consent-copy">/);
  assert.match(styleOf('access-consent'), /display:\s*flex/);
  assert.match(styleOf('access-consent'), /align-items:\s*flex-start/);
  assert.match(styleOf('access-check'), /width:\s*14px/);
  assert.match(styleOf('access-check'), /height:\s*14px/);
  assert.match(styleOf('access-consent-copy'), /flex:\s*1/);
});

test('login wraps the native submit form in a white block card', () => {
  assert.match(markup, /<view class="access-card">\s*<form bindsubmit="submit">[\s\S]+<button\b[^>]*form-type="submit"[^>]*>[\s\S]+<\/form>\s*<\/view>/);
  const card = styleOf('access-card');
  assert.match(card, /display:\s*block/);
  assert.match(card, /padding:\s*24px/);
  assert.match(card, /border-radius:\s*20px/);
  assert.match(card, /background:\s*#fff\b/);
});

test('login styles have fallbacks when the shared theme does not define their tokens', () => {
  const unresolved = [...styles.matchAll(/var\((--[\w-]+)(\s*,[^)]*)?\)/g)]
    .filter(([, token, fallback]) => !fallback && !styles.includes(`${token}:`))
    .map(([, token]) => token);
  assert.deepEqual([...new Set(unresolved)], []);
});

test('login gives native controls full-size tap targets on narrow screens', () => {
  assert.match(styleOf('access-input'), /\bheight:\s*44px/);
  assert.match(styleOf('access-visibility'), /\bheight:\s*44px/);
  const submit = styleOf('access-submit');
  assert.match(submit, /\bwidth:\s*100%/);
  assert.match(submit, /min-height:\s*45px/);
  assert.match(submit, /align-items:\s*center/);
  assert.match(submit, /justify-content:\s*center/);
});

test('login can grow and scroll when its brand, card and help exceed the viewport', () => {
  const screen = styleOf('access-screen');
  assert.match(screen, /min-height:\s*100vh/);
  assert.doesNotMatch(screen, /(?:^|;)\s*height:\s*|overflow(?:-y)?:\s*(?:hidden|clip)/);
});

test('login clears the native capsule and reserves the bottom safe area', () => {
  const page = openLogin({
    getWindowInfo: () => ({ statusBarHeight: 59, screenHeight: 852, safeArea: { top: 59, bottom: 818 } }),
    getMenuButtonBoundingClientRect: () => ({ top: 63, bottom: 95, height: 32 }),
  });
  assert.equal(page.data.topPadding, 107);
  assert.equal(page.data.bottomPadding, 34);
  assert.match(markup, /padding-top:\s*\{\{topPadding\}\}px/);
  assert.match(markup, /padding-bottom:\s*\{\{bottomPadding\}\}px/);
});

test('login falls back to legacy window readings when the modern API throws', () => {
  const page = openLogin({
    getWindowInfo() { throw new Error('window info unavailable'); },
    getSystemInfoSync: () => ({ statusBarHeight: 44, screenHeight: 812, safeArea: { top: 44, bottom: 778 } }),
    getMenuButtonBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }),
  });
  assert.equal(page.data.topPadding, 56);
  assert.equal(page.data.bottomPadding, 34);
});

test('login keeps baseline gutters when native window measurements are unavailable', () => {
  const page = openLogin({});
  assert.equal(page.data.topPadding, 24);
  assert.equal(page.data.bottomPadding, 20);
});

test('login shows local eye icons and preserves the numeric PIN on visibility changes', () => {
  const iconSources = markup.match(/src="\{\{visible \? '([^']+)' : '([^']+)'\}\}"/);
  assert.ok(iconSources, 'eye icon follows the PIN visibility state');
  assert.notEqual(iconSources[1], iconSources[2]);
  for (const source of iconSources.slice(1)) {
    assert.match(readFileSync(resolve(directory, source), 'utf8'), /^<svg\b/);
  }
  assert.match(markup, /<input\b[^>]*type="number"[^>]*password="\{\{!visible\}\}"/);
  assert.match(markup, /aria-label="\{\{visible \? '隐藏密码' : '显示密码'\}\}"/);
  const page = openLogin({});
  assert.equal(page.inputPassword({ detail: { value: '0x123456' } }), '012345');
  page.togglePassword();
  assert.equal(page.data.visible, true);
  assert.equal(page.data.password, '012345');
  page.togglePassword();
  assert.equal(page.data.visible, false);
  assert.equal(page.data.password, '012345');
});
