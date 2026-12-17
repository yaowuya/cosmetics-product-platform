import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const site = 'https://showcase.test';
const bundle = new URL('../h5/dist/build/h5/', import.meta.url);
const media = id => `/api/public/media/${id}`;
const privateMedia = (id, revision = '1') => `/api/admin/media/${id}?item_id=2&revision=${revision}`;
const gallery = Array.from({ length: 20 }, (_, index) => String(301 + index));
const formulaCodes = [
  { label: '油相', code: 'DWTH2026073007' }, { label: '水相', code: 'DWTH2026071003' },
  { label: '冻干粉', code: 'DWTH2026071002' }, { label: '微囊', code: 'DEMO-004' },
  { label: '凝露', code: 'DEMO-005' }, { code: 'DEMO-006' },
];
const standard = { id: '1', body: { name: '三相双仓抗醇精华', formula_codes: formulaCodes,
  formula_no: 'OLD-1', cover_asset_url: media('21'), detail_asset_urls: [media('22')] } };
const medical = { id: '2', body: { name: '示例敷料', product_template: 'medical', benefit: '敷料示例功效',
  short_benefit: '敷料示例功效',
  structure: '示例结构', applicable_scope: '示例范围', registration_no: 'MED-01', dosage_form: '贴片型',
  catalog_image_url: media('30'), detail_cover_asset_url: media('29'), cover_asset_url: media('29'),
  detail_asset_urls: gallery.map(media) } };
const exported = { id: '3', body: { name: '外贸洁面乳', product_template: 'export', benefit: '清洁',
  short_benefit: '清洁',
  formula_no: 'EX-01', formula_codes: [{ label: '旧通用模板编号', code: 'OLD-1' }, { code: 'OLD-2' }],
  ingredients: '核心成分示例', description: '描述示例', catalog_image_url: media('40'),
  detail_cover_asset_url: media('39'), cover_asset_url: media('39'),
  detail_asset_urls: ['41', '42', '43'].map(media) } };
const legacy = { id: '4', body: { name: '旧外贸产品', product_template: 'export', formula_no: 'EX-OLD',
  cover_asset_url: media('50'), catalog_thumbnail_url: `${media('50')}/catalog-thumbnail`,
  detail_asset_url: media('51') } };
const olderMedical = { id: '5', body: { name: '旧二类产品', product_template: 'medical',
  cover_asset_url: media('30'), catalog_image_url: media('30'), detail_asset_url: media('31') } };
const medDraft = { ...medical.body, short_benefit: '旧模板摘要', thumbnail_asset_id: '30',
  detail_cover_asset_id: '29', cover_asset_id: '28', detail_asset_ids: gallery };
delete medDraft.catalog_image_url;
delete medDraft.detail_cover_asset_url;
delete medDraft.cover_asset_url;
delete medDraft.detail_asset_urls;
const medDraftWithoutCover = { ...medDraft };
delete medDraftWithoutCover.detail_cover_asset_id;
const boards = ['彩妆', '二类', '外贸', '护肤', '冻干'].map((name, index) =>
  ({ id: String(index + 1), parent_id: null, level: 'board', name, sort_order: index }));
const catalogueNodes = [...boards,
  { id: '11', parent_id: '2', level: 'category', name: '医用敷料', sort_order: 0 },
  { id: '12', parent_id: '11', level: 'subcategory', name: '贴片', sort_order: 0 },
];
const standardListing = { id: '1', body: { name: standard.body.name } };
const listing = {
  '1': [standard, medical], '2': [medical], '3': [exported, legacy], '4': [standardListing], '5': [standardListing],
};
const details = new Map([standard, medical, exported, legacy, olderMedical].map(item => [item.id, item]));
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ['--disable-crash-reporter', '--disable-breakpad', '--disable-gpu'],
} : { channel: 'chrome', headless: true });

async function assertCatalogueCard(card, { name, subtitle, imageUrl, code }) {
  await card.waitFor();
  assert.deepEqual(await card.locator('.product-copy strong').allTextContents(), [name]);
  if (subtitle) assert.equal(await card.locator('.product-copy p').textContent(), subtitle);
  else assert.equal(await card.locator('.product-copy p').count(), 0);
  if (code) assert.equal((await card.locator('.product-code').textContent()).trim(), code);
  const image = card.locator('img');
  assert.equal(await image.getAttribute('src'), imageUrl);
  await image.evaluate(node => node.decode());
  const photoBox = await image.boundingBox();
  const textBox = await card.locator('.product-copy').boundingBox();
  assert.ok(Math.abs(photoBox.width - photoBox.height) <= 1, '列表图片保持方形');
  assert.ok(textBox.x > photoBox.x + photoBox.width, '产品文字显示在包装图旁边');
}

async function assertCatalogueCardSpacing(first, second) {
  const a = await first.boundingBox();
  const b = await second.boundingBox();
  assert.ok(Math.abs(b.y - a.y - a.height - 12) <= 1, '相邻卡片边框间保留 12px 间距');
}

async function assertDetailCover(image, src, heightPerWidth) {
  assert.equal(await image.getAttribute('src'), src);
  await image.evaluate(node => node.decode());
  const { width, height } = await image.boundingBox();
  assert.ok(Math.abs(height - width * heightPerWidth) <= 1);
}

try {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  page.setDefaultTimeout(6000);
  const detailRequests = [];
  const mediaRequests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === site && url.pathname.startsWith('/api/public/media/')) mediaRequests.push(url.pathname);
  });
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
    if (pathname === '/api/public/catalog') return route.fulfill({ json: { nodes: catalogueNodes, counts: {} } });
    if (pathname === '/api/public/products') {
      const q = searchParams.get('q');
      const items = (listing[searchParams.get('board_id')] || []).filter(({ body }) =>
        !q || [body.name, body.registration_no, body.formula_no].some(value => value?.includes(q)));
      return route.fulfill({ json: { items, total: items.length, page: 1, page_size: 20 } });
    }
    if (pathname.startsWith('/api/public/products/')) {
      detailRequests.push(pathname);
      return route.fulfill({ json: details.get(pathname.split('/').at(-1)) });
    }
    if (pathname === '/api/admin/items/2/preview') {
      const revision = searchParams.get('revision');
      const hasCover = revision === '1';
      const assetIds = ['28', '30', ...gallery, ...(hasCover ? ['29'] : [])];
      const media_urls = Object.fromEntries(assetIds.map(id => [id, privateMedia(id, revision)]));
      const body = hasCover ? medDraft : medDraftWithoutCover;
      return route.fulfill({ json: { id: '2', revision, kind: 'product', config_slot: null, place_ids: ['2'], body, media_urls } });
    }
    if (/^\/api\/(?:public|admin)\/media\//.test(pathname)) {
      const width = /\/(?:28|29|39|40)$/.test(pathname) ? 450 : 300;
      return route.fulfill({ contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="300"><rect width="100%" height="100%" fill="lightblue"/></svg>` });
    }
    return route.fulfill({ contentType: 'text/html', body: await readFile(new URL('index.html', bundle)) });
  });

  await page.goto(`${site}/catalog`);
  const medCard = page.locator('.product-card[href="/products?id=2"]');
  const searchInput = page.locator('.h5-search input');
  const waitForQuery = q => page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === q);
  const medicalCardCopy = { name: medical.body.name, subtitle: medical.body.short_benefit, imageUrl: media('30'), code: 'MED-01' };
  await assertCatalogueCard(medCard, medicalCardCopy);
  await page.getByRole('button', { name: '二类', exact: true }).click();
  await assertCatalogueCard(medCard, medicalCardCopy);
  const filtered = page.waitForResponse(response => new URL(response.url()).searchParams.get('node_id') === '12');
  await page.getByRole('button', { name: '贴片', exact: true }).click();
  await filtered;
  await assertCatalogueCard(medCard, medicalCardCopy);
  await Promise.all([waitForQuery('MED-01'), searchInput.fill('MED-01')]);
  await assertCatalogueCard(medCard, medicalCardCopy);
  await page.getByRole('button', { name: '外贸', exact: true }).click();
  const exportCard = page.locator('.product-card[href="/products?id=3"]');
  const exportCardCopy = {
    name: exported.body.name, subtitle: exported.body.short_benefit, imageUrl: media('40'), code: 'EX-01',
  };
  const legacyCard = page.locator('.product-card[href="/products?id=4"]');
  await assertCatalogueCard(exportCard, exportCardCopy);
  await assertCatalogueCard(legacyCard, {
    name: legacy.body.name, imageUrl: legacy.body.catalog_thumbnail_url, code: 'EX-OLD',
  });
  assert.equal(await exportCard.locator('img').evaluate(image => getComputedStyle(image).objectFit), 'contain');
  await assertCatalogueCardSpacing(exportCard, legacyCard);
  await page.getByRole('button', { name: '护肤', exact: true }).click();
  const skincareCard = page.locator('.product-card[href="/products?id=1"]');
  await skincareCard.waitFor();
  await page.waitForTimeout(250);
  assert.equal(await skincareCard.locator('.product-code').count(), 0, '护肤板块卡片不展示配方编号');
  assert.ok(!detailRequests.includes('/api/public/products/1'), '护肤板块隐藏编号时不读取详情');
  const frozen = page.waitForResponse(response => new URL(response.url()).searchParams.get('board_id') === '5');
  await page.getByRole('button', { name: '冻干', exact: true }).click();
  await frozen;
  await skincareCard.waitFor();
  await page.waitForTimeout(250);
  assert.equal(await skincareCard.locator('.product-code').count(), 0, '冻干板块卡片不展示配方编号');
  assert.ok(!detailRequests.includes('/api/public/products/1'), '冻干板块隐藏编号时不读取详情');
  await page.getByRole('button', { name: '外贸', exact: true }).click();
  await exportCard.waitFor();
  await page.setViewportSize({ width: 430, height: 760 });
  await assertCatalogueCardSpacing(exportCard, legacyCard);
  await page.setViewportSize({ width: 320, height: 760 });
  await Promise.all([waitForQuery('EX-01'), searchInput.fill('EX-01')]);
  await assertCatalogueCard(exportCard, exportCardCopy);
  assert.equal(await page.locator('.product-card').count(), 1);
  await page.getByRole('button', { name: '二类', exact: true }).click();
  await medCard.click();
  await page.getByRole('heading', { name: medical.body.name }).waitFor();
  const labels = () => page.locator('.detail-fields dt').allTextContents();
  assert.deepEqual(await labels(), ['功效', '结构组成', '适用范围', '医疗器械注册证编号', '剂型']);
  const detailCover = page.locator('.detail-photo');
  await assertDetailCover(detailCover, medical.body.detail_cover_asset_url, 9 / 16);
  assert.equal(await page.getByRole('heading', { name: '产品海报' }).count(), 1);
  const posters = page.locator('.detail-long-slot');
  assert.equal(await posters.count(), 20);
  for (const [index, poster] of (await posters.all()).entries()) {
    await poster.scrollIntoViewIfNeeded();
    assert.equal(await poster.locator('img').getAttribute('src'), media(gallery[index]));
  }

  await page.goto(`${site}/products?id=1`);
  await assertDetailCover(detailCover, standard.body.cover_asset_url, 9 / 16);
  const copyButtons = page.locator('.detail-fields').getByRole('button', { name: /复制/ });
  await copyButtons.first().waitFor();
  assert.equal(await copyButtons.count(), 6);
  const singleLine = await page.locator('.code-row > span').evaluateAll(entries => entries.every(entry => {
    // Label and monospace code can have different ascenders while occupying the same line.
    const lineHeight = Number.parseFloat(getComputedStyle(entry).lineHeight);
    return entry.getBoundingClientRect().height < lineHeight * 1.5;
  }));
  assert.ok(singleLine, '320px 窄屏中每条配方编码与相名同一行显示');
  for (const button of await copyButtons.all()) await button.click();
  assert.deepEqual(await page.evaluate(() => window.copied), formulaCodes.map(item => item.code));
  await page.evaluate(() => { window.failCopy = true; });
  await copyButtons.nth(1).click();
  assert.equal(await page.getByRole('dialog').locator('textarea').inputValue(), 'DWTH2026071003');

  mediaRequests.length = 0;
  await page.goto(`${site}/products?id=3`);
  await page.getByRole('heading', { name: exported.body.name }).waitFor();
  assert.deepEqual(await labels(), ['功效', '配方编码', '核心成分', '产品描述']);
  assert.equal(await detailCover.count(), 0, '外贸已有顶部封面也不渲染');
  assert.equal(await page.getByRole('heading', { name: '产品海报' }).count(), 1);
  assert.equal(await posters.count(), 3);
  for (const [index, src] of exported.body.detail_asset_urls.entries()) {
    const poster = posters.nth(index);
    await poster.scrollIntoViewIfNeeded();
    const image = poster.locator('img');
    await image.waitFor();
    assert.equal(await image.getAttribute('src'), src);
  }
  assert.ok(!mediaRequests.includes(exported.body.detail_cover_asset_url), '外贸详情不请求旧封面');
  assert.equal(await page.locator('.code-row').count(), 1);
  await page.getByRole('button', { name: /复制/ }).click();
  assert.deepEqual(await page.evaluate(() => window.copied), ['EX-01']);

  mediaRequests.length = 0;
  await page.goto(`${site}/products?id=4`);
  await page.getByRole('heading', { name: legacy.body.name }).waitFor();
  assert.equal(await detailCover.count(), 0, '旧外贸详情不用目录方图补位');
  assert.equal(await posters.count(), 1);
  await posters.first().scrollIntoViewIfNeeded();
  const legacyPoster = posters.first().locator('img');
  await legacyPoster.waitFor();
  assert.equal(await legacyPoster.getAttribute('src'), legacy.body.detail_asset_url);
  assert.ok(!mediaRequests.includes(legacy.body.catalog_thumbnail_url));
  await page.goto(`${site}/products?id=5`);
  await assertDetailCover(detailCover, olderMedical.body.catalog_image_url, 1);

  await page.goto(`${site}/preview?id=2&revision=1&mode=card`);
  await assertCatalogueCard(page.locator('.product-card'), { ...medicalCardCopy, imageUrl: privateMedia('30') });
  await page.goto(`${site}/preview?id=2&revision=1`);
  await assertDetailCover(detailCover, privateMedia('29'), 9 / 16);
  assert.deepEqual(await page.locator('.detail-long').evaluateAll(nodes => nodes.map(img => img.getAttribute('src'))), gallery.map(id => privateMedia(id)));

  await page.goto(`${site}/preview?id=2&revision=2`);
  await assertDetailCover(detailCover, privateMedia('30', '2'), 1);
  console.log('H5 square catalogue cards, independent wide covers, legacy fallbacks, the ordered 20-image gallery and private previews passed.');
} finally {
  await browser.close();
}
