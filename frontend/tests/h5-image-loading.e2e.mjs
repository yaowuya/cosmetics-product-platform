import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Run the real H5 build with only synthetic, intercepted responses. No server or database is required.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const bundle = new URL('../h5/dist/build/h5/', import.meta.url);
const site = 'https://showcase.test';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64');
const tallImage = '<svg xmlns="http://www.w3.org/2000/svg" width="390" height="1200"><rect width="100%" height="100%" fill="lightblue"/></svg>';
const media = id => `/api/public/media/${id}`;
const posterPaths = [media(1), media(2), media(3)];
const cover = media(8);
const longPaths = [media(9), media(10), media(11)];
const square = media(12);
const thumbnail = `${square}/thumbnail`;
const generatedCatalog = `${cover}/catalog-thumbnail`;
const catalogBanner = media(14);
const bannerThumbnail = `${catalogBanner}/display-thumbnail`;
const privateMedia = (id, item = 1) => `/api/admin/media/${id}?item_id=${item}&revision=2`;
const product = { id: '1', body: {
  name: '验证用产品', benefit: '用于留出真实滚动的图文详情。'.repeat(240),
  cover_asset_url: cover, detail_asset_urls: longPaths,
  formula_codes: [{ code: 'WT-SK-018' }, { code: 'WT-SK-019' }],
} };
const listing = { id: '1', body: {
  name: product.body.name, catalog_image_url: square, cover_asset_url: square, cover_thumbnail_url: thumbnail,
  catalog_thumbnail_url: generatedCatalog,
} };

function holdResponse() {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  return { pending, release };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 520 } });
const imageRequests = [];
let posterOne = holdResponse();
const posterTwo = holdResponse();
let failThumbnail = false;
let failGeneratedCatalog = false;
let failSquare = false;
let failPosters = false;
const api = {
  '/api/public/pages/home': { page: 'home', body: { poster_asset_urls: posterPaths } },
  '/api/public/pages/catalog': { page: 'catalog', body: {} },
  '/api/public/pages/contact': { page: 'contact', body: { business_contact: { qr_asset_url: media(30) } } },
  '/api/public/catalog': { nodes: [{ id: '1', parent_id: null, level: 'board', name: '彩妆' }], counts: { 1: 1 } },
  '/api/public/products': { items: [listing], total: 1, page: 1, page_size: 20 },
  '/api/public/products/1': product,
  '/api/admin/items/2/preview': { id: '2', revision: '2', kind: 'case', config_slot: null, place_ids: [], body: {
    brand_name: '验证用案例', product_name: '验证用案例产品', image_asset_id: '13',
  }, media_urls: { 13: privateMedia(13, 2) } },
  '/api/admin/items/3/preview': { id: '3', revision: '2', kind: 'config', config_slot: 'catalog_cover', place_ids: [], body: {
    cover_asset_id: '14', slogan_top: '仅草稿可见的目录封面',
  }, media_urls: { 14: privateMedia(14, 3) } },
  '/api/admin/items/1/preview': { id: '1', revision: '2', kind: 'product', config_slot: null, place_ids: [], body: {
    name: '验证用预览', thumbnail_asset_id: '12', cover_asset_id: '8', detail_asset_ids: ['9', '10', '11'],
  }, media_urls: Object.fromEntries([8, 9, 10, 11, 12].map(id => [id, privateMedia(id)])) },
};

try {
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== site) return route.abort();
    if (api[pathname]) return route.fulfill({ json: api[pathname] });
    if (/^\/api\/(?:public|admin)\/media\//.test(pathname)) {
      imageRequests.push(pathname);
      if (pathname === media(1)) await posterOne.pending;
      if (pathname === media(2)) await posterTwo.pending;
      if (pathname === thumbnail && failThumbnail) return route.fulfill({ status: 404 });
      if (pathname === generatedCatalog && failGeneratedCatalog) return route.fulfill({ status: 404 });
      if (pathname === square && failSquare) return route.fulfill({ status: 404 });
      if (posterPaths.includes(pathname)) {
        if (failPosters) return route.fulfill({ status: 404 });
        return route.fulfill({ contentType: 'image/svg+xml', headers: { 'Cache-Control': 'no-store' }, body: tallImage });
      }
      if (longPaths.includes(pathname)) return route.fulfill({ contentType: 'image/svg+xml', body: tallImage });
      return route.fulfill({ contentType: 'image/png', headers: { 'Cache-Control': 'no-store' }, body: image });
    }
    if (pathname.startsWith('/assets/')) return route.fulfill({ path: fileURLToPath(new URL(pathname.slice(1), bundle)) });
    return route.fulfill({ contentType: 'text/html', body: await readFile(new URL('index.html', bundle)) });
  });

  await page.goto(`${site}/hot-new`, { waitUntil: 'domcontentloaded' });
  const dots = page.locator('.poster-dots button');
  await dots.first().waitFor();
  await page.waitForTimeout(150);
  assert.deepEqual(imageRequests, [media(1)], '首张未加载完成时只有其原图请求');
  const secondRequest = page.waitForRequest(`${site}${media(2)}`);
  posterOne.release();
  await secondRequest;
  await page.waitForTimeout(4200);
  assert.equal(await dots.first().getAttribute('aria-current'), 'true', '下一张仍在请求时不得自动切换');
  assert.deepEqual(imageRequests, [media(1), media(2)], '只预取一张');
  const firstSlide = page.locator('.poster-slide').first();
  await firstSlide.evaluate(slide => { slide.scrollTop = 160; });
  await page.waitForFunction(() => document.querySelector('.poster-slide')?.scrollTop >= 100);
  posterTwo.release();
  await page.locator('.poster-slide').nth(1).locator('img').evaluate(node => node.decode());
  await page.waitForTimeout(4200);
  assert.equal(await dots.first().getAttribute('aria-current'), 'true', '长图阅读期间继续暂停');
  await firstSlide.evaluate(slide => { slide.scrollTop = 0; });
  const thirdRequest = page.waitForRequest(`${site}${media(3)}`);
  await page.waitForFunction(() => document.querySelectorAll('.poster-dots button')[1]?.getAttribute('aria-current') === 'true');
  await thirdRequest;
  await dots.nth(2).click();
  await page.waitForFunction(() => {
    const track = document.querySelector('.poster-track');
    const active = document.querySelectorAll('.poster-dots button')[2];
    return active?.getAttribute('aria-current') === 'true' && Math.abs(track.scrollLeft - 2 * track.clientWidth) <= 2;
  });

  failPosters = true;
  imageRequests.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  const posterError = page.getByRole('alert').filter({ hasText: '海报加载失败' });
  await posterError.waitFor();
  assert.deepEqual(imageRequests, Array.from({ length: 6 }, () => posterPaths).flat(),
    '所有海报连续失败时，初始请求和五轮重试均结束才显示错误');

  imageRequests.length = 0;
  const lastPoster = page.waitForRequest(`${site}${media(3)}`);
  await posterError.getByRole('button', { name: '重试' }).click();
  await lastPoster;
  await page.getByRole('status').filter({ hasText: '正在加载海报' }).waitFor();
  failPosters = false;
  await page.locator('.poster-track img').first().evaluate(node => node.decode());
  assert.equal(imageRequests.filter(pathname => pathname === media(1)).length, 2,
    '手动重试开启新周期，短暂失败后自动恢复');

  posterOne = holdResponse();
  imageRequests.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dots.first().waitFor();
  const manualRequest = page.waitForRequest(`${site}${media(3)}`, { timeout: 2500 });
  await dots.nth(2).click();
  await manualRequest;
  await page.locator('.poster-slide').nth(2).locator('img').evaluate(node => node.decode());
  assert.deepEqual(imageRequests, [media(1), media(3)], '手动翻页可在首张仍下载时立即加载目标原图');
  posterOne.release();

  // 左右箭头与圆点共用同一条吸附轨道：下一张、上一张和首尾循环都落到对应圆点。
  assert.equal(await page.locator('.poster-prev').getAttribute('aria-label'), '上一张');
  assert.equal(await page.locator('.poster-next').getAttribute('aria-label'), '下一张');
  await page.locator('.poster-prev').click();
  await page.waitForFunction(() => document.querySelectorAll('.poster-dots button')[1]?.getAttribute('aria-current') === 'true');
  await page.locator('.poster-prev').click();
  await page.waitForFunction(() => document.querySelectorAll('.poster-dots button')[0]?.getAttribute('aria-current') === 'true');
  await page.locator('.poster-prev').click();
  await page.waitForFunction(() => document.querySelectorAll('.poster-dots button')[2]?.getAttribute('aria-current') === 'true', null, { timeout: 5000 });
  await page.locator('.poster-next').click();
  await page.waitForFunction(() => document.querySelectorAll('.poster-dots button')[0]?.getAttribute('aria-current') === 'true', null, { timeout: 5000 });

  imageRequests.length = 0;
  await page.goto(`${site}/catalog`, { waitUntil: 'domcontentloaded' });
  const card = page.locator('img.product-thumb').first();
  await card.evaluate(node => node.decode());
  assert.equal(await card.getAttribute('src'), thumbnail);
  assert.equal(await card.evaluate(node => getComputedStyle(node).objectFit), 'contain');
  assert.deepEqual(imageRequests, [thumbnail], '目录只请求由独立方图生成的缩略图');

  imageRequests.length = 0;
  failThumbnail = true;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(expected => document.querySelector('.product-thumb')?.getAttribute('src') === expected, square);
  await card.evaluate(node => node.decode());
  assert.deepEqual(imageRequests, [thumbnail, square], '缩略图失败只回退独立方图原图');

  imageRequests.length = 0;
  failSquare = true;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.product-thumb.no-image').waitFor();
  assert.deepEqual(imageRequests, [thumbnail, square], '方图原图失败后展示占位，不尝试宽封面');
  failSquare = false;

  imageRequests.length = 0;
  delete listing.body.catalog_image_url;
  delete listing.body.catalog_thumbnail_url;
  listing.body.cover_asset_url = cover;
  listing.body.cover_thumbnail_url = `${cover}/thumbnail`;
  listing.body.thumbnail_asset_url = cover;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.product-thumb.no-image').waitFor();
  assert.deepEqual(imageRequests, [], '旧 API 的封面别名和宽图派生不用于目录');

  imageRequests.length = 0;
  listing.body.thumbnail_asset_url = square;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await card.evaluate(node => node.decode());
  assert.deepEqual(imageRequests, [square], '旧版 API 真实的独立缩略图可继续展示');

  imageRequests.length = 0;
  listing.body.thumbnail_asset_url = cover;
  listing.body.catalog_thumbnail_url = generatedCatalog;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await card.evaluate(node => node.decode());
  assert.deepEqual(imageRequests, [generatedCatalog], '旧产品只请求生成后的目录缩略图');

  imageRequests.length = 0;
  failGeneratedCatalog = true;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.product-thumb.no-image').waitFor();
  assert.deepEqual(imageRequests, [generatedCatalog], '生成后的目录缩略图缺失时直接展示占位');

  imageRequests.length = 0;
  listing.body.catalog_thumbnail_url = `${generatedCatalog}?v=1`;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.product-thumb.no-image').waitFor();
  assert.deepEqual(imageRequests, [], '生成缩略图只接受规范公开路径');

  imageRequests.length = 0;
  await page.goto(`${site}/products?id=1`, { waitUntil: 'domcontentloaded' });
  await page.locator('.detail-photo').evaluate(node => node.decode());
  assert.deepEqual(imageRequests, [cover], '远离视口的详情长图不在首屏下载');
  const slots = page.locator('.detail-long-slot');
  assert.equal(await slots.count(), 3);
  for (const [index, expected] of longPaths.entries()) {
    await slots.nth(index).evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - innerHeight + 100));
    const shown = slots.nth(index).locator('.detail-long');
    await shown.evaluate(node => node.decode());
    assert.equal(await shown.getAttribute('src'), expected);
    assert.deepEqual(imageRequests, [cover, ...longPaths.slice(0, index + 1)], '详情图片按各自视口位置请求，保留顺序和原图');
  }

  imageRequests.length = 0;
  delete product.body.detail_asset_urls;
  product.body.detail_asset_url = longPaths[0];
  await page.goto(`${site}/products?id=1`, { waitUntil: 'domcontentloaded' });
  await slots.first().scrollIntoViewIfNeeded();
  await page.locator('.detail-long').evaluate(node => node.decode());
  assert.deepEqual(imageRequests, [cover, longPaths[0]], '旧单图详情仍加载原图');

  imageRequests.length = 0;
  api['/api/public/pages/catalog'].body = { cover_asset_url: catalogBanner, cover_thumbnail_url: bannerThumbnail };
  const catalogRequests = [];
  const record = request => catalogRequests.push(new URL(request.url()).pathname);
  page.on('request', record);
  await page.goto(`${site}/catalog`, { waitUntil: 'domcontentloaded' });
  const code = page.locator('.product-card .product-code');
  await code.waitFor();
  assert.equal((await code.textContent()).trim().replace(/\s+/g, ' '), 'WT-SK-018 +1', '从公开详情补齐列表响应没有提供的编号');
  assert.equal(await page.locator('.catalog-cover').count(), 0);
  assert.ok(!catalogRequests.includes('/api/public/pages/catalog'), '公开目录不读取目录封面配置');
  assert.ok(catalogRequests.includes('/api/public/products/1'));
  page.off('request', record);
  assert.ok(!imageRequests.includes(bannerThumbnail), '公开目录不请求封面缩略图');

  imageRequests.length = 0;
  await page.goto(`${site}/preview?id=2&revision=2`, { waitUntil: 'domcontentloaded' });
  const casePhoto = page.locator('.detail-photo');
  await casePhoto.evaluate(node => node.decode());
  assert.equal(await casePhoto.getAttribute('src'), privateMedia(13, 2), '案例草稿仍使用授权原图');
  assert.deepEqual(imageRequests, ['/api/admin/media/13']);
  imageRequests.length = 0;
  await page.goto(`${site}/preview?id=3&revision=2`, { waitUntil: 'domcontentloaded' });
  const coverPreview = page.locator('.catalog-cover img');
  await coverPreview.evaluate(node => node.decode());
  await page.getByText('仅草稿可见的目录封面', { exact: true }).waitFor();
  assert.equal(await coverPreview.getAttribute('src'), privateMedia(14, 3), '目录封面草稿仍使用授权原图');
  assert.deepEqual(imageRequests, ['/api/admin/media/14']);

  await page.goto(`${site}/preview?id=1&revision=2&mode=card`, { waitUntil: 'domcontentloaded' });
  await card.evaluate(node => node.decode());
  assert.equal(await card.getAttribute('src'), privateMedia(12), '草稿卡片展示授权的独立方图');
  await page.goto(`${site}/preview?id=1&revision=2`, { waitUntil: 'domcontentloaded' });
  await page.locator('.detail-long').last().waitFor();
  assert.equal(await page.locator('.detail-photo').getAttribute('src'), privateMedia(8));
  assert.deepEqual(await page.locator('.detail-long').evaluateAll(nodes => nodes.map(node => node.getAttribute('src'))),
    [9, 10, 11].map(id => privateMedia(id)), '草稿详情保留授权原图、顺序和立即挂载');
  // 旧版 WebView 也只为滚入目录可见区域的卡片读取编号。
  await page.addInitScript(() => { Object.defineProperty(window, 'IntersectionObserver', { value: undefined }); });
  const more = Array.from({ length: 8 }, (_, index) => ({ id: String(index + 2), body: listing.body }));
  api['/api/public/products'] = { items: [listing, ...more], total: more.length + 1, page: 1, page_size: 20 };
  for (const item of more) api[`/api/public/products/${item.id}`] = { ...product, id: item.id };
  const requestedDetails = new Set();
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/public\/products\/\d+$/.test(path)) requestedDetails.add(path);
  });
  await page.goto(`${site}/catalog`);
  const codes = page.locator('.product-card .product-code');
  await codes.first().waitFor();
  const last = page.locator('.product-card').last();
  const lastPath = `/api/public/products/${more.at(-1).id}`;
  assert.ok(!requestedDetails.has(lastPath));
  await last.scrollIntoViewIfNeeded();
  await last.locator('.product-code').waitFor();
  assert.ok(requestedDetails.has(lastPath));
  // 联系页只在配置二维码时展示公众号说明，避免无码时出现无法扫描的文案。
  await page.goto(`${site}/contact`, { waitUntil: 'domcontentloaded' });
  await page.locator('.contact-service').first().waitFor();
  assert.deepEqual(await page.locator('.contact-service-label').allTextContents(), ['研发与共创', '品牌与产品', '专家背书']);
  assert.deepEqual(await page.locator('.contact-service h2').allTextContents(),
    ['产品想法，变成样品', '梳理品牌，提升颜值', '医科大学团队，医研共创']);
  const contactPoints = [
    ['专属配方', '快速打样', '功效检测', '优化迭代'],
    ['产品规划', '视觉设计', '系列开发', '备案支持'],
    ['专家站台', '配方研发', '品质把控', '原料定制'],
  ];
  for (const [index, card] of (await page.locator('.contact-service').all()).entries()) {
    assert.deepEqual(await card.locator('.contact-points li').allTextContents(), contactPoints[index]);
  }
  assert.equal(await page.locator('.contact-business-copy h3').textContent(), '欢迎咨询');
  assert.deepEqual(await page.locator('.contact-business-points li').allTextContents(), ['扫码关注公众号', '解锁更多新品资讯']);
  const pointTops = await page.locator('.contact-business-points li').evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  assert.ok(pointTops[1] > pointTops[0], '解锁更多新品资讯另起一行');
  const contactQr = page.locator('.contact-business-card img');
  await contactQr.evaluate(image => image.decode());
  assert.equal(await contactQr.getAttribute('src'), media(30));
  assert.equal(await page.getByRole('button', { name: '预约配方师沟通', exact: true }).count(), 0, '公开联系页不再显示预约按钮');
  console.log('H5 poster rotation, catalog cards, original detail images, private previews, and contact QR copy passed.');
} finally {
  posterOne.release();
  posterTwo.release();
  await browser.close();
}
