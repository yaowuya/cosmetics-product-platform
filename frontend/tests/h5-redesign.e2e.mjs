import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { createHarness, button, field } from './prd-harness.mjs';

// 隔离租户里的真实浏览器验收：数据全部经管理后台 UI 创建，公开页不拦截任何请求。
const [dir, mode] = process.argv.slice(2);
assert.ok(dir, '需要 prd-lab.py prepare 生成的隔离租户运行目录');
assert.ok(!mode || mode === '--setup-only', `未知模式 ${mode}`);
const h = await createHarness('redesign', dir);
const { base } = h;
const products = [
  { name: '验收舒缓精华', code: 'QA-SK-001', short: '舒缓干燥紧绷，帮助维持肌肤屏障' },
  { name: '验收净澈凝露', code: 'QA-SK-002', short: '温和清洁，保留水润肤感' },
  { name: '验收保湿乳', code: 'QA-SK-003', short: '轻盈保湿，适合日常护理' },
];
let detailProductId;

/** 业务板块经「新增板块」表单创建，返回节点 ID。 */
async function addBoard(page, name) {
  await button(page, '新增板块').click();
  await field(page, '板块名称').fill(name);
  const response = await h.observe(page, 'POST', '/api/admin/directory/nodes', () => button(page, '添加到草稿').click(), 201);
  return (await response.json()).id;
}

/** 分类经板块行的「新增」表单创建，返回节点 ID。 */
async function addChild(page, parentName, name) {
  const row = page.locator('.tree-row').filter({ has: page.getByText(parentName, { exact: true }) });
  await row.getByRole('button', { name: '新增', exact: true }).click();
  await row.getByLabel(`在${parentName}下新增`).fill(name);
  const response = await h.observe(page, 'POST', '/api/admin/directory/nodes', () => row.getByRole('button', { name: '添加', exact: true }).click(), 201);
  return (await response.json()).id;
}

/** 读取公开页配置，判断本轮数据是否已经准备过。页面先落到租户同源，避免从空白页发起跨源请求。 */
async function published(page, path) {
  if (new URL(page.url()).origin !== base) await h.open(page, '/');
  return page.evaluate(path => fetch(path).then(response => response.json()), path);
}

/** 账号已存在时只登录 E、P，避免重复开通。表格行出现后再判断，避免把页头用户名当成已加载。 */
async function ensureAccounts() {
  h.A = await h.newPage('A');
  await h.open(h.A, '/admin/accounts');
  const rows = h.A.locator('.el-table__row');
  await rows.filter({ hasText: h.logins.A }).waitFor();
  const actors = h.read('private.json').actors;
  for (const role of ['E', 'P']) {
    if (await rows.filter({ hasText: actors[role].login }).count()) continue;
    await button(h.A, '开通账号').click();
    await field(h.A, '登录名').fill(actors[role].login);
    await field(h.A, '临时密码').fill(actors[role].temporary);
    await field(h.A, '内容编辑').check();
    if (role === 'P') await field(h.A, '发布').check();
    await h.observe(h.A, 'POST', '/api/admin/accounts', () => button(h.A, '确认开通').click(), 201);
    await rows.filter({ hasText: actors[role].login }).waitFor();
  }
  await h.roles();
}

/** 一次性准备：账号、目录、首页海报和联系资料。重复运行时跳过已发布的内容。 */
async function setup() {
  await ensureAccounts();
  const e = h.E, p = h.P;
  if (!h.boards) {
    await h.open(e, '/admin/directory');
    await button(e, '新增板块').waitFor();
    const boards = {};
    for (const [key, board, category] of [['a', '护肤', '基础'], ['b', '彩妆', '色彩'], ['c', '香氛', '香调']]) {
      boards[key] = await addBoard(e, board);
      await addChild(e, board, category);
    }
    await h.save(e);
    await h.publish(p, '/admin/directory');
    h.write('nodes.json', { boards });
    h.boards = boards;
  }
  const home = await published(h.V, '/api/public/pages/home');
  if (!home.body?.poster_asset_urls?.length) {
    await h.open(e, '/admin/pages/home_posters');
    await e.locator('.edit-layout').waitFor();
    for (const file of [h.files.poster1, h.files.poster2, h.files.poster3]) await h.upload(e, 0, file);
    await h.save(e);
    await h.publish(p, '/admin/pages/home_posters');
  }
  const contact = await published(h.V, '/api/public/pages/contact');
  if (!contact.body?.business_contact?.email) {
    await h.open(e, '/admin/pages/business_contact');
    await e.locator('.edit-layout').waitFor();
    await field(e, '邮箱（选填）').fill('qa-contact@example.invalid');
    await h.save(e);
    await h.publish(p, '/admin/pages/business_contact');
  }
  const tree = await published(h.V, '/api/public/catalog');
  const category = tree.nodes.find(node => node.parent_id === h.boards.a && node.name === '基础');
  assert.ok(category, '未找到验收板块的基础分类');
  for (const definition of products) {
    const q = new URLSearchParams({ board_id: h.boards.a, q: definition.code });
    const visible = (await published(h.V, `/api/public/products?${q}`)).items.find(item => item.body.name === definition.name);
    let id = visible?.id;
    if (!id) {
      const draft = await h.createProduct(e, { ...definition, places: [category.id], detailFiles: [h.files.long, h.files.service] });
      id = draft.id;
      await h.publishRow(p, 'products', id);
    }
    if (definition === products[0]) detailProductId = id;
  }
  return '账号、目录、3 张海报、联系邮箱和 3 款公开产品已就绪';
}

/** 记录某个页面在本次访问中发起的全部接口请求。 */
function watchApi(page) {
  const paths = [];
  const listener = request => {
    const url = new URL(request.url());
    if (url.origin === base && url.pathname.startsWith('/api/')) paths.push(url.pathname);
  };
  page.on('request', listener);
  return { paths, stop: () => page.off('request', listener) };
}

async function verify() {
  await h.runCase('HOME-STATIC', async () => {
    const page = h.V;
    const api = watchApi(page);
    try {
      await h.open(page, '/');
      await page.locator('.home-brands img').first().waitFor();
      assert.deepEqual(api.paths, [], '首页不发起任何接口请求');
      assert.deepEqual(await page.locator('main > section').evaluateAll(nodes => nodes.map(node => node.className)),
        ['home-hero', 'home-metrics', 'home-bases', 'home-lines', 'home-brands']);
      assert.equal(await page.locator('.home-metric').count(), 4);
      assert.equal(await page.locator('.home-base-card').count(), 4);
      assert.equal(await page.locator('.home-line-card').count(), 4);
      assert.equal(await page.locator('.home-brand-cell img').count(), 21);
      await page.locator('.home-brand-cell').last().scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.querySelectorAll('main img')].every(image => image.complete && image.naturalWidth > 0));
      assert.equal(await page.locator('main img').count(), 26);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(250, 248, 253)');
      return '真实运行时提供五个区块与 26 张图片，未发起接口请求';
    } finally { api.stop(); }
  });

  await h.runCase('HOME-LINES', async () => {
    const page = h.V;
    const nav = page.getByRole('navigation', { name: '主导航' });
    const cards = page.locator('.home-line-card');
    assert.equal(await cards.count(), 4);
    const entries = [...await cards.all(), page.getByRole('link', { name: '全部产线', exact: true })];
    for (const entry of entries) {
      await h.open(page, '/');
      await entry.click();
      await page.waitForURL(`${base}/catalog`);
      await page.locator('.board-tabs button').first().waitFor();
      assert.deepEqual(await page.locator('.board-tabs button').allTextContents(), ['护肤', '彩妆', '香氛']);
      await nav.getByRole('link', { name: '首页', exact: true }).click();
      await page.locator('.home-hero').waitFor();
      assert.equal(new URL(page.url()).pathname, '/');
    }
    return '四张产线卡片和「全部产线」依次进入产品目录，底部导航可返回首页';
  });

  await h.runCase('NAV-FOUR', async () => {
    const page = h.V;
    const documents = [];
    page.on('request', request => { if (request.resourceType() === 'document') documents.push(new URL(request.url()).pathname); });
    await h.open(page, '/');
    const nav = page.getByRole('navigation', { name: '主导航' });
    await nav.getByRole('link').first().waitFor();
    assert.deepEqual(await nav.getByRole('link').allTextContents(), ['首页', '热门新品', '产品目录', '联系我们']);
    for (const [label, path] of [['热门新品', '/hot-new'], ['产品目录', '/catalog'], ['联系我们', '/contact'], ['首页', '/']]) {
      await nav.getByRole('link', { name: label, exact: true }).click();
      await page.waitForURL(`${base}${path}`);
      // 地址先变、新页面后挂载；等激活项出现再读，避免读到切换中的空导航。
      await nav.locator('a[aria-current="page"]').getByText(label, { exact: true }).waitFor();
      assert.deepEqual(await nav.locator('a[aria-current="page"]').allTextContents(), [label]);
    }
    assert.deepEqual(documents, ['/'], '导航切换不重新请求文档');
    return '底部导航 4 项，切换后地址与高亮一致';
  });

  await h.runCase('HOT-NEW', async () => {
    const page = h.V;
    await h.open(page, '/hot-new');
    const slides = page.locator('.poster-slide');
    const dots = page.locator('.poster-dots button');
    await dots.first().waitFor();
    assert.equal(await slides.count(), 3, '本轮经 UI 发布 3 张海报');
    assert.equal(await dots.count(), 3);
    const first = await slides.first().locator('img').getAttribute('src');
    const settled = index => page.waitForFunction(index => {
      const track = document.querySelector('.poster-track');
      return document.querySelectorAll('.poster-dots button')[index]?.getAttribute('aria-current') === 'true'
        && track && Math.abs(track.scrollLeft - index * track.clientWidth) <= 2;
    }, index, { timeout: 9000 });
    await button(page, '下一张').press('Enter');
    await settled(1);
    assert.notEqual(await slides.nth(1).locator('img').getAttribute('src'), first, '箭头切到下一张海报');
    await button(page, '上一张').click();
    await settled(0);
    await settled(1);

    const track = page.locator('.poster-track');
    await track.hover();
    await page.mouse.down();
    try {
      await page.waitForTimeout(4300);
      assert.equal(await dots.nth(1).getAttribute('aria-current'), 'true', '按住时暂停超过一个自动周期');
    } finally { await page.mouse.up(); }
    await settled(2);

    await page.mouse.wheel(0, 240);
    await page.waitForFunction(() => document.querySelectorAll('.poster-slide')[2]?.scrollTop > 2);
    await page.waitForTimeout(4300);
    assert.equal(await dots.nth(2).getAttribute('aria-current'), 'true', '长图阅读时暂停');
    await page.mouse.wheel(0, -300);
    await settled(0);
    return '真实海报轮播支持键盘和点击翻页，圆点与位置同步，按住或阅读时暂停，松开或回到顶部后续播';
  });

  await h.runCase('HOT-NEW-RECOVERY', async () => {
    const digest = async file => createHash('sha256').update(await readFile(file)).digest('hex');
    const hashes = new Set(await Promise.all(['poster1', 'poster2', 'poster3'].map(name => digest(h.files[name]))));
    const media = path.join(h.box, 'media');
    const originals = [];
    // 仅隔离本轮通过 UI 上传的验收原图，模拟真实素材不可读。数据库、路由和请求仍走正常流程。
    for (const file of await readdir(media, { withFileTypes: true })) {
      if (!file.isFile() || !/^[a-f0-9]{32}$/.test(file.name)) continue;
      if (hashes.has(await digest(path.join(media, file.name)))) originals.push(file.name);
    }
    assert.equal(originals.length, hashes.size, '需要一一对应的隔离验收素材');
    const page = await h.newPage('V-recovery');
    const alert = page.getByRole('alert').filter({ hasText: '海报加载失败' });
    const hold = await mkdtemp(path.join(h.box, 'poster-outage-'));
    const moved = [];
    const eventStart = h.events.length;
    try {
      for (const name of originals) {
        await rename(path.join(media, name), path.join(hold, name));
        moved.push(name);
      }
      await h.open(page, '/hot-new');
      await alert.waitFor({ timeout: 14000 });
      assert.equal(h.events.slice(eventStart).filter(event => event.actor === 'V-recovery'
        && event.path.startsWith('/api/public/media/') && event.status === 404).length, 18, '首轮与五轮重试均读取三张原图');
    } finally {
      for (const name of moved) await rename(path.join(hold, name), path.join(media, name));
      await rmdir(hold);
    }
    await button(alert, '重试').click();
    await page.locator('.poster-slide').first().locator('img').evaluate(image => image.decode());
    assert.equal(await page.locator('.poster-dots button').count(), 3);
    await page.context().close();
    return '暂时移出隔离验收原图，真实 HTTP 404 触发 5 轮重试；原图恢复后手动重试成功';
  });

  await h.runCase('CASES-REMOVED', async () => {
    const page = h.V;
    const api = watchApi(page);
    try {
      for (const path of ['/cases', '/cases/detail?id=1', '/pages/Cases']) {
        const response = await h.open(page, path);
        if (response.status() !== 404) {
          assert.ok(response.ok());
          await page.waitForFunction(() => Array.isArray(window.__uniRoutes));
          const pathname = new URL(path, base).pathname;
          assert.equal(await page.evaluate(path => window.__uniRoutes.some(route => route.path === path), pathname), false);
        }
        assert.equal(await page.locator('.case-results,.detail-view').count(), 0);
      }
      assert.deepEqual(api.paths.filter(path => path.startsWith('/api/public/cases') || path === '/api/public/pages/cases'), []);
      return '旧案例地址不再注册或渲染公开页面，访问时未请求公开案例接口';
    } finally { api.stop(); }
  });

  await h.runCase('PREVIEW-CASE', async () => {
    const item = await h.createCase(h.E, { name: 'H5 改版预览验证', brand: 'QA 品牌', highlight: '仅草稿可见' });
    try {
      const path = `/preview?id=${item.id}&revision=${item.revision}`;
      const request = `/api/admin/items/${item.id}/preview`;
      const response = await h.observe(h.E, 'GET', request, () => h.open(h.E, path));
      const snapshot = await response.json();
      await h.E.getByRole('heading', { name: item.draft.product_name, exact: true }).waitFor();
      assert.equal(await h.E.locator('.detail-info dd').first().textContent(), item.draft.highlight);
      const photo = h.E.locator('.detail-photo');
      await photo.evaluate(image => image.decode());
      assert.equal(await photo.getAttribute('src'), snapshot.media_urls[item.draft.image_asset_id]);
      await h.observe(h.V, 'GET', request, () => h.open(h.V, path), 401);
      await h.V.getByRole('alert').waitFor();
      assert.equal(await h.V.locator('.detail-view,.preview-stamp').count(), 0);
    } finally {
      await h.open(h.E, '/admin/cases');
      const row = h.E.locator('.el-table__row').filter({ has: h.E.locator(`button[data-item-id="${item.id}"]`) });
      await h.observe(h.E, 'DELETE', `/api/admin/items/${item.id}/draft`, () => button(row, '删除草稿').click(), 204);
    }
    return '编辑可读取指定修订并解码授权原图，匿名请求返回 401，测试草稿已删除';
  });

  await h.runCase('PREVIEW-LIVE-CASE', async () => {
    const item = await h.createCase(h.E, { name: 'H5 已发布案例预览验收', brand: 'QA 品牌', highlight: '发布后继续编辑' });
    const rowOn = page => page.locator('.el-table__row').filter({ has: page.locator(`button[data-item-id="${item.id}"]`) });
    const itemPath = `/api/admin/items/${item.id}`;
    let live = false;
    try {
      await h.publishRow(h.P, 'cases', item.id);
      live = true;
      await h.open(h.E, '/admin/cases');
      const row = rowOn(h.E);
      await row.waitFor();
      assert.equal(await row.getByRole('link', { name: 'H5 预览', exact: true }).count(), 0, '没有草稿时不能显示已下线的 H5 入口');
      await h.open(h.E, `/admin/cases/${item.id}`);
      await h.save(h.E);
      await h.open(h.E, '/admin/cases');
      await row.getByRole('link', { name: 'H5 预览', exact: true }).click();
      const preview = h.E.frameLocator('iframe[title="当前保存草稿的 H5 私有预览"]');
      await preview.getByRole('heading', { name: item.draft.product_name, exact: true }).waitFor();
      assert.equal(await button(h.E, '线上版本').count(), 0, '仍有发布版的案例只保留授权草稿预览');
    } finally {
      if (live) {
        await h.open(h.P, '/admin/cases');
        const row = rowOn(h.P);
        await h.observe(h.P, 'POST', `${itemPath}/unlist`, () => button(row, '下架').click());
        await h.observe(h.P, 'POST', `${itemPath}/archive`, () => button(row, '归档').click());
      } else {
        await h.open(h.E, '/admin/cases');
        await h.observe(h.E, 'DELETE', `${itemPath}/draft`, () => button(rowOn(h.E), '删除草稿').click(), 204);
      }
    }
    return '已发布案例只提供有效的草稿预览，验收案例已下架归档';
  });

  await h.runCase('PREVIEW-CONFIG', async () => {
    const page = h.E;
    const frame = page.frameLocator('iframe[title="当前页面配置的草稿预览"]');
    await h.open(page, '/admin/pages/home_posters');
    await h.save(page);
    await frame.locator('.preview-stamp').waitFor();
    assert.equal(await frame.locator('.poster-slide img').count(), 3);
    await button(page, '线上版本').click();
    const live = page.locator('iframe[title="线上 H5"]');
    await live.waitFor();
    assert.equal(new URL(await live.getAttribute('src'), base).pathname, '/hot-new');
    await live.contentFrame().locator('.poster-slide img').first().waitFor();

    await h.open(page, '/admin/pages/catalog_cover');
    const label = '仅在草稿中预览的目录封面';
    await field(page, '封面主文案（选填）').fill(label);
    await h.upload(page, 0, h.files.cover);
    await h.save(page);
    await frame.getByText(label, { exact: true }).waitFor();
    const preview = frame.locator('.catalog-cover img');
    await preview.evaluate(image => image.decode());
    assert.match(await preview.getAttribute('src'), /^\/api\/admin\/media\//);

    await h.open(page, '/admin/pages/business_contact');
    await h.save(page);
    await frame.locator('.preview-stamp').waitFor();
    const appointment = frame.getByRole('button', { name: '预约配方师沟通', exact: true });
    await appointment.click();
    await frame.getByRole('dialog').locator('a[href="mailto:qa-contact@example.invalid"]').waitFor();

    const email = field(page, '邮箱（选填）');
    try {
      await email.fill('');
      await h.save(page);
      await frame.getByText('此草稿没有填写联系方式', { exact: true }).waitFor();
      await appointment.click();
      await frame.getByRole('dialog').getByText('此草稿没有填写联系方式', { exact: true }).waitFor();
      const publishedContact = await published(h.V, '/api/public/pages/contact');
      assert.equal(publishedContact.body.business_contact.email, 'qa-contact@example.invalid');
    } finally {
      await email.fill('qa-contact@example.invalid');
      await h.save(page);
    }

    await h.open(page, '/admin/pages/case_header');
    await field(page, '案例页标题').fill('验收案例页头');
    await h.save(page);
    await frame.locator('.cases-hero').getByRole('heading', { name: '验收案例页头', exact: true }).waitFor();
    assert.equal(await button(page, '线上版本').count(), 0);
    return '海报、目录封面、联系资料与案例页头的授权草稿可预览，海报线上预览打开热门新品';
  });

  await h.runCase('CATALOG', async () => {
    const page = h.V;
    const api = watchApi(page);
    try {
      await h.open(page, '/catalog');
      const cards = page.locator('.catalog-results .product-card');
      await cards.first().waitFor();
      const expected = products[0];
      const card = cards.filter({ hasText: expected.name });
      await card.getByText(expected.code, { exact: true }).waitFor();
      assert.equal(await page.locator('.catalog-cover').count(), 0);
      assert.ok(!api.paths.includes('/api/public/pages/catalog'));
      assert.ok(api.paths.includes(`/api/public/products/${detailProductId}`), '列表缺少编号时使用现有详情接口');
      assert.equal(await cards.count(), products.length);
      const query = page.locator('.h5-search input');
      await query.fill(expected.code);
      await page.getByRole('status').filter({ hasText: '找到 1 款' }).waitFor();
      assert.equal(await cards.count(), 1);
      await card.getByText(expected.code, { exact: true }).waitFor();
      assert.equal(api.paths.filter(path => path === `/api/public/products/${detailProductId}`).length, 1,
        '同一次浏览中筛选回已加载的商品不会重复读取详情');
      await card.click();
      await page.getByRole('heading', { name: expected.name, exact: true }).waitFor();
      await button(page, '返回产品目录').click();
      await page.getByRole('status').filter({ hasText: '找到 1 款' }).waitFor();
      assert.equal(await query.inputValue(), expected.code);
      await button(page, '清空搜索').click();
      await cards.nth(products.length - 1).waitFor();
      assert.equal(await query.inputValue(), '');
      assert.ok(!api.paths.includes('/api/public/pages/catalog'), '目录返回后也不读取封面');
      return '三款产品显示编号，搜索命中一款，详情返回保留搜索，清空恢复三款，目录不读取封面';
    } finally { api.stop(); }
  });

  await h.runCase('CONTACT', async () => {
    const page = h.V;
    await h.observe(page, 'GET', '/api/public/pages/contact', () => h.open(page, '/contact'));
    await page.getByRole('heading', { name: '服务与合作', exact: true }).waitFor();
    assert.equal(await page.locator('.contact-service').count(), 3);
    assert.equal(await button(page, '合作咨询').count(), 0);
    for (const title of ['配方研发与打样', 'OEM / ODM 生产合作', '品牌与包装支持']) {
      const card = button(page, title);
      await card.click();
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await dialog.locator('.contact-service-preview').waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await card.evaluate(element => element === document.activeElement), true);
    }
    const primary = button(page, '预约配方师沟通');
    assert.equal(await primary.count(), 1);
    await primary.click();
    const dialog = page.getByRole('dialog', { name: '联系商务合作', exact: true });
    await dialog.locator('a[href="mailto:qa-contact@example.invalid"]').waitFor();
    assert.equal(await dialog.locator('img, a[download], a[href^="tel:"], .contact-qr-placeholder').count(), 0);
    assert.equal(await button(dialog, '复制').count(), 0);
    await button(dialog, '关闭弹层').click();
    await dialog.waitFor({ state: 'hidden' });
    return '三张服务卡都能打开和关闭预览，预约弹层只显示已发布的邮箱';
  });

  await h.runCase('DETAIL-TOKENS', async () => {
    const page = h.V;
    const fixture = products[0];
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await h.open(page, `/products?id=${detailProductId}`);
    const title = page.getByRole('heading', { name: fixture.name, exact: true });
    await title.waitFor();
    assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '18px');
    assert.equal(await title.evaluate(el => getComputedStyle(el).color), 'rgb(0, 22, 60)');
    assert.equal(await page.locator('.detail-header').evaluate(el => getComputedStyle(el).borderBottomColor), 'rgb(196, 198, 208)');
    assert.deepEqual(await page.locator('.detail-fields dt').allTextContents(), ['功效', '核心成分', '产品亮点', '配方编号', '是否生产过']);
    await button(page, `复制配方编号 ${fixture.code}`).click();
    await page.getByRole('status').filter({ hasText: '配方编号已复制' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), fixture.code);
    const cover = page.locator('.detail-photo');
    await cover.evaluate(image => image.decode());
    const coverBox = await cover.boundingBox();
    assert.ok(Math.abs(coverBox.width * 9 / 16 - coverBox.height) <= 1);
    const gallery = page.locator('.detail-long-slot');
    assert.equal(await gallery.count(), 2);
    for (const slot of await gallery.all()) {
      await slot.scrollIntoViewIfNeeded();
      await slot.locator('img').evaluate(image => image.decode());
    }
    return '详情采用设计 token，封面、五项字段、编号复制和两张详情长图正常';
  });

  await h.runCase('RESPONSIVE', async () => {
    const page = h.V2;
    await page.setViewportSize({ width: 360, height: 620 });
    for (const [route, ready] of [['/', '.home-hero'], ['/hot-new', '.poster-track'], ['/catalog', '.product-card'], ['/contact', '.contact-primary']]) {
      await h.open(page, route);
      await page.locator(ready).first().waitFor({ state: 'attached' });
      const fits = await page.evaluate(() => {
        const main = document.querySelector('.mobile-main');
        const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
        return main.scrollWidth <= innerWidth && main.getBoundingClientRect().bottom <= nav.top + 1 && Math.abs(nav.bottom - innerHeight) <= 1;
      });
      assert.ok(fits, `${route} 360px 视口内容适配且不遮挡底栏`);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(250, 248, 253)');
    }
    return '360px 下四个页面无横向溢出，底栏可见且不遮挡内容';
  });
}

try {
  const ready = await h.runCase('SETUP', setup);
  if (ready && mode !== '--setup-only') await verify();
} finally {
  await h.browser.close();
  if (h.results.some(result => result.status !== 'PASS')) process.exitCode = 1;
}
