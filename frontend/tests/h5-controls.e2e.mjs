import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// This read-only smoke test needs a local instance with published posters and categories.
const origin = new URL(process.argv[2]);
assert.ok(origin.protocol === 'https:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'zh-CN', ignoreHTTPSErrors: true });
  for (const [route, selector, expectedHeight] of [
    ['/', '.home-line-card', 66], ['/hot-new', '.poster-dots button', 24], ['/catalog', '.category-rail button', 48],
  ]) {
    await page.goto(new URL(route, origin).href);
    const control = page.locator(selector).first();
    await control.waitFor();
    assert.equal(Math.round((await control.boundingBox()).height), expectedHeight, `${selector}: hit area`);
    if (route !== '/') assert.equal(await control.evaluate(el => getComputedStyle(el).borderTopWidth), '0px', `${selector}: browser-default border`);
    if (route === '/catalog') {
      assert.equal(await page.locator('.board-tabs button').first().evaluate(el => getComputedStyle(el).flexDirection), 'column');
    }
  }

  // The product-line card border is the design token, not a browser default.
  await page.goto(new URL('/', origin).href);
  assert.equal(await page.locator('.home-line-card').first().evaluate(el => getComputedStyle(el).borderTopColor), 'rgb(196, 198, 208)');

  // Four fixed entries; the current page is the only highlighted link and every entry keeps an inline icon.
  await page.goto(new URL('/hot-new', origin).href);
  const nav = page.getByRole('navigation', { name: '主导航' });
  assert.deepEqual(await nav.getByRole('link').allTextContents(), ['首页', '热门新品', '产品目录', '联系我们']);
  assert.deepEqual(await nav.locator('a[aria-current="page"]').allTextContents(), ['热门新品']);
  assert.equal(await nav.locator('.mobile-nav-icon svg').count(), 4);
  assert.equal(await nav.locator('a[aria-current="page"]').evaluate(el => getComputedStyle(el).color), 'rgb(0, 51, 84)', 'active entry uses the on-secondary-container token');

  // The arrow advances the same snapped track the dots follow; it is centred on the image area and works from the keyboard.
  const dots = page.locator('.poster-dots button');
  if (await dots.count() > 1) {
    const next = page.locator('.poster-next');
    const offset = await next.evaluate(el => {
      const box = el.getBoundingClientRect(), icon = el.querySelector('svg').getBoundingClientRect();
      return Math.abs(icon.x + icon.width / 2 - (box.x + box.width / 2)) + Math.abs(icon.y + icon.height / 2 - (box.y + box.height / 2));
    });
    assert.ok(offset <= 1, `arrow icon is centred in its button: ${offset}px`);
    const vertical = await page.evaluate(() => {
      const track = document.querySelector('.poster-track').getBoundingClientRect();
      const arrow = document.querySelector('.poster-next').getBoundingClientRect();
      return Math.abs(arrow.y + arrow.height / 2 - (track.y + track.height / 2));
    });
    assert.ok(vertical <= 1, `arrow is vertically centred on the image area: ${vertical}px`);
    await next.focus();
    assert.equal(await next.evaluate(el => document.activeElement === el), true, 'arrow takes keyboard focus');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.poster-dots button')[1]?.getAttribute('aria-current') === 'true');
  }
  console.log('H5 native controls: home cards, poster dots, filter sizes and four-entry navigation passed.');
} finally {
  await browser.close();
}
