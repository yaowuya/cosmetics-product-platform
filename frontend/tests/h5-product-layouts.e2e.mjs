import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const site = 'https://showcase.test';
const bundle = new URL('../h5/dist/build/h5/', import.meta.url);
const media = id => `/api/public/media/${id}`;
const privateMedia = id => `/api/admin/media/${id}?item_id=2&revision=1`;
const gallery = ['31', '32', '33', '34', '35', '36'];
const formulaCodes = [
  { label: '油相', code: 'DWTH2026073007' }, { label: '水相', code: 'DWTH2026071003' },
  { label: '冻干粉', code: 'DWTH2026071002' }, { label: '微囊', code: 'DEMO-004' },
  { label: '凝露', code: 'DEMO-005' }, { code: 'DEMO-006' },
];
const standard = { id: '1', body: { name: '三相双仓抗醇精华', formula_codes: formulaCodes,
  formula_no: 'OLD-1', cover_asset_url: media('21'), detail_asset_urls: [media('22')] } };
const medical = { id: '2', body: { name: '示例敷料', product_template: 'medical', benefit: '敷料示例功效',
  structure: '示例结构', applicable_scope: '示例范围', registration_no: 'MED-01', dosage_form: '贴片型',
  catalog_image_url: media('30'), detail_asset_urls: gallery.map(media) } };
const exported = { id: '3', body: { name: '外贸洁面乳', product_template: 'export', benefit: '清洁',
  formula_no: 'EX-01', formula_codes: [{ label: '旧通用模板编号', code: 'OLD-1' }, { code: 'OLD-2' }],
  ingredients: '核心成分示例', description: '描述示例', catalog_image_url: media('40'),
  detail_asset_urls: ['41', '42', '43'].map(media) } };
const legacy = { id: '4', body: { name: '旧外贸产品', product_template: 'export', formula_no: 'EX-OLD',
  cover_asset_url: media('50'), catalog_thumbnail_url: `${media('50')}/catalog-thumbnail`,
  detail_asset_url: media('51') } };
const medDraft = { ...medical.body, thumbnail_asset_id: '30', detail_asset_ids: gallery };
delete medDraft.catalog_image_url;
delete medDraft.detail_asset_urls;
const boards = ['护肤', '二类', '外贸'].map((name, index) =>
  ({ id: String(index + 1), parent_id: null, level: 'board', name, sort_order: index }));
const listing = { '1': [standard, medical], '2': [medical], '3': [exported, legacy] };
const details = new Map([standard, medical, exported, legacy].map(item => [item.id, item]));
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ['--disable-crash-reporter', '--disable-breakpad', '--disable-gpu'],
} : { channel: 'chrome', headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async code => {
      if (window.failCopy) throw new Error('Clipboard blocked');
      window.copied.push(code);
    } } });
  });
  await page.route('**/*', async route => {
    const { origin, pathname, searchParams } = new URL(route.request().url());
    if (origin !== site) return route.abort();
    if (pathname.startsWith('/assets/')) return route.fulfill({ path: fileURLToPath(new URL(pathname.slice(1), bundle)) });
    if (pathname === '/api/public/pages/catalog') return route.fulfill({ json: { page: 'catalog', body: {} } });
    if (pathname === '/api/public/catalog') return route.fulfill({ json: { nodes: boards, counts: {} } });
    if (pathname === '/api/public/products') {
      const items = listing[searchParams.get('board_id')] || [];
      return route.fulfill({ json: { items, total: items.length, page: 1, page_size: 20 } });
    }
    if (pathname.startsWith('/api/public/products/')) return route.fulfill({ json: details.get(pathname.split('/').at(-1)) });
    if (pathname === '/api/admin/items/2/preview') {
      const media_urls = Object.fromEntries(['30', ...gallery].map(id => [id, privateMedia(id)]));
      return route.fulfill({ json: { id: '2', revision: '1', kind: 'product', config_slot: null, place_ids: ['2'], body: medDraft, media_urls } });
    }
    if (/^\/api\/(?:public|admin)\/media\//.test(pathname)) return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="lightblue"/></svg>' });
    return route.fulfill({ contentType: 'text/html', body: await readFile(new URL('index.html', bundle)) });
  });

  await page.goto(`${site}/catalog`);
  const medCard = page.locator('.product-card[href="/products?id=2"]');
  assert.match(await medCard.innerText(), /示例敷料/, '交叉归类在护肤板块时仍显示文字');
  await page.getByRole('button', { name: '二类', exact: true }).click();
  assert.equal((await medCard.innerText()).trim(), '', '二类板块目录只显示包装图');
  assert.equal(await medCard.locator('img').getAttribute('src'), media('30'));
  await medCard.click();
  await page.getByRole('heading', { name: medical.body.name }).waitFor();
  const labels = () => page.locator('.detail-fields dt').allTextContents();
  assert.deepEqual(await labels(), ['功效', '结构组成', '适用范围', '医疗器械注册证编号', '剂型']);
  const packaging = page.locator('.detail-photo');
  assert.equal(await packaging.getAttribute('src'), media('30'));
  await packaging.evaluate(img => img.decode());
  const dimensions = await packaging.boundingBox();
  assert.ok(Math.abs(dimensions.width - dimensions.height) <= 1);
  const posters = page.locator('.detail-long-slot');
  assert.equal(await posters.count(), 6);
  for (const [index, poster] of (await posters.all()).entries()) {
    await poster.scrollIntoViewIfNeeded();
    assert.equal(await poster.locator('img').getAttribute('src'), media(gallery[index]));
  }

  await page.goto(`${site}/products?id=1`);
  const copyButtons = page.locator('.detail-fields').getByRole('button', { name: /复制/ });
  await copyButtons.first().waitFor();
  assert.equal(await copyButtons.count(), 6);
  const singleLine = await page.locator('.code-row > span').evaluateAll(entries => entries.every(entry => {
    const range = document.createRange();
    range.selectNodeContents(entry);
    const tops = [...range.getClientRects()].map(rect => rect.top);
    return Math.max(...tops) - Math.min(...tops) <= 2;
  }));
  assert.ok(singleLine, '320px 窄屏中每条配方编码与相名同一行显示');
  for (const button of await copyButtons.all()) await button.click();
  assert.deepEqual(await page.evaluate(() => window.copied), formulaCodes.map(item => item.code));
  await page.evaluate(() => { window.failCopy = true; });
  await copyButtons.nth(1).click();
  assert.equal(await page.getByRole('dialog').locator('textarea').inputValue(), 'DWTH2026071003');

  await page.goto(`${site}/products?id=3`);
  await page.getByRole('heading', { name: exported.body.name }).waitFor();
  assert.deepEqual(await labels(), ['功效', '配方编码', '核心成分', '产品描述']);
  assert.equal(await packaging.getAttribute('src'), media('40'));
  assert.equal(await posters.count(), 3);
  assert.equal(await page.locator('.code-row').count(), 1);
  await page.getByRole('button', { name: /复制/ }).click();
  assert.deepEqual(await page.evaluate(() => window.copied), ['EX-01']);

  await page.goto(`${site}/products?id=4`);
  assert.equal(await packaging.getAttribute('src'), legacy.body.catalog_thumbnail_url, '旧外贸条目的详情用既有方形派生图');
  assert.equal(await posters.count(), 1);

  await page.goto(`${site}/preview?id=2&revision=1`);
  assert.equal(await packaging.getAttribute('src'), privateMedia('30'));
  assert.deepEqual(await page.locator('.detail-long').evaluateAll(nodes => nodes.map(img => img.getAttribute('src'))), gallery.map(privateMedia));
  console.log('H5 product layouts, ordered media, per-code copy and private preview passed.');
} finally {
  await browser.close();
}
