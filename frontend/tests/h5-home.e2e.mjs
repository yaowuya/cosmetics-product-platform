import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Run the real H5 build with only its own static files. No server, database or API response is involved.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const bundle = new URL('../h5/dist/build/h5/', import.meta.url);
const site = 'https://showcase.test';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  const apiRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== site) return route.abort();
    if (pathname.startsWith('/assets/') || pathname.startsWith('/static/')) {
      return route.fulfill({ path: fileURLToPath(new URL(pathname.slice(1), bundle)) });
    }
    return route.fulfill({ contentType: 'text/html', body: await readFile(new URL('index.html', bundle)) });
  });

  await page.goto(site, { waitUntil: 'domcontentloaded' });
  await page.locator('.home-brands img').first().waitFor();
  assert.deepEqual(apiRequests, [], '首页不发起任何接口请求');
  assert.deepEqual(await page.locator('main > section').evaluateAll(nodes => nodes.map(node => node.className)),
    ['home-hero', 'home-metrics', 'home-bases', 'home-lines', 'home-brands'], '五个区块按设计稿顺序排列');
  assert.deepEqual(await page.locator('.home-hero h1 span').allTextContents(),
    ['医研共创 · 妆械联合', '依托医科大学团队领衔'], '主视觉使用新的品牌定位');
  assert.equal(await page.locator('.home-hero-copy p').textContent(), '——专注超级功效护肤制造');
  assert.equal(await page.locator('.home-lines h2').textContent(), '四大品类');
  assert.equal(await page.locator('.home-lines .home-section-head a').textContent(), '全部品类');
  assert.equal(await page.locator('.home-brands h2').textContent(), '部分合作品牌');
  assert.equal(await page.locator('.home-metrics > div').count(), 4);
  assert.equal(await page.locator('.home-base-card').count(), 4);
  assert.equal(await page.locator('.home-line-card').count(), 4);
  assert.deepEqual(await page.locator('.home-brand-row').evaluateAll(rows => rows.map(row => row.children.length)), [3, 4, 3, 4, 3, 4]);
  assert.equal(await page.locator('.home-brand-cell img').count(), 21);

  // Lazy images below the fold only start downloading once they approach the viewport.
  await page.locator('.home-brand-cell').last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('main img')].every(image => image.complete && image.naturalWidth > 0));
  assert.equal(await page.locator('main img').count(), 26, '首页共 26 张图片');
  assert.ok((await page.locator('main img').evaluateAll(images => images.map(image => new URL(image.currentSrc).pathname)))
    .every(pathname => pathname.startsWith('/static/home/')), '图片来自 static/home');
  const piyeshuang = page.locator('.home-brand-cell img[alt="皮业双"]');
  assert.deepEqual(await piyeshuang.evaluate(image => [image.naturalWidth, image.naturalHeight]), [1200, 424], '皮业双使用新 Logo');
  assert.equal(await piyeshuang.evaluate(image => getComputedStyle(image).objectFit), 'contain');

  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(250, 248, 253)', '页面底色使用设计 token');
  assert.deepEqual(await page.locator('.home-line-card strong').allTextContents(),
    ['功效护肤', '锁鲜冻干', '医疗器械', '外贸定制'], '四张品类卡文案与顺序');
  assert.deepEqual(await page.locator('.home-line-card').evaluateAll(nodes => nodes.map(node => new URL(node.getAttribute('href'), location.href).pathname)),
    ['/catalog', '/catalog', '/catalog', '/catalog'], '品类卡进入产品目录');
  assert.equal(new URL(await page.locator('.home-lines .home-section-head a').getAttribute('href'), page.url()).pathname, '/catalog');
  assert.deepEqual(await page.locator('.home-line-card .home-line-icon svg path').count() > 0, true, '产线卡片带板块图标');
  console.log('H5 homepage: static sections, 26 local images and no API requests passed.');
} finally {
  await browser.close();
}
