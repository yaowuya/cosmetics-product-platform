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
const skincareProducts = [
  { name: '验收舒缓精华', code: 'QA-SK-001', short: '舒缓干燥紧绷，帮助维持肌肤屏障' },
  { name: '验收净澈凝露', code: 'QA-SK-002', short: '温和清洁，保留水润肤感' },
  { name: '验收保湿乳', code: 'QA-SK-003', short: '轻盈保湿，适合日常护理' },
];
const makeupProduct = { name: '验收彩妆精华', code: 'QA-MK-001', short: '轻薄贴肤，呈现自然光泽' };
const freezeDriedProduct = { name: '验收冻干精华', code: 'QA-FD-001', short: '低温锁鲜，帮助保持活性' };
const exportProduct = { name: '验收外贸洁面', code: 'QA-EX-001', short: '温和清洁，适合外贸订单' };
const products = [...skincareProducts, makeupProduct, freezeDriedProduct, exportProduct];
let detailProductId, makeupProductId, visitor;
const productIds = new Map();

/** 业务板块经「新增板块」抽屉创建，返回节点 ID。 */
async function addBoard(page, name) {
  await button(page, '新增板块').click();
  const drawer = page.getByRole('dialog', { name: '新建业务板块', exact: true });
  await field(drawer, '名称').fill(name);
  const response = await h.observe(page, 'POST', '/api/admin/directory/nodes', () => button(drawer, '添加到草稿').click(), 201);
  return (await response.json()).id;
}

/** 分类先选中左侧板块行，再用页头「新增分类」抽屉创建，返回节点 ID。 */
async function addChild(page, parentName, name) {
  await page.locator('.sector-row').filter({ has: page.getByText(parentName, { exact: true }) }).locator('.sector-select').click();
  await button(page, '新增分类').click();
  const drawer = page.getByRole('dialog', { name: '新建分类', exact: true });
  await field(drawer, '名称').fill(name);
  const response = await h.observe(page, 'POST', '/api/admin/directory/nodes', () => button(drawer, '添加到草稿').click(), 201);
  return (await response.json()).id;
}

/** 从已登录且同源的访客页读取发布数据，先确认响应成功再解析。 */
async function published(page, route) {
  assert.equal(new URL(page.url()).origin, base);
  return page.evaluate(async route => {
    const response = await fetch(route, { redirect: 'error' });
    if (!response.ok) throw new Error(`GET ${new URL(route, location.origin).pathname}: ${response.status}`);
    return response.json();
  }, route);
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
  const boardLayout = [
    ['a', '护肤', '基础'], ['b', '彩妆', '色彩'], ['c', '香氛', '香调'],
    ['d', '冻干', '冻干粉'], ['e', '二类', '医用敷料'], ['f', '外贸', '外贸分类'],
  ];
  const missingBoards = boardLayout.filter(([key]) => !h.boards?.[key]);
  if (missingBoards.length) {
    await h.open(e, '/admin/directory');
    await button(e, '新增板块').waitFor();
    h.boards = h.boards ?? {};
    for (const [key, board, category] of missingBoards) {
      h.boards[key] = await addBoard(e, board);
      await addChild(e, board, category);
    }
    await h.save(e);
    await h.publish(p, '/admin/directory');
    h.write('nodes.json', { boards: h.boards });
  }
  visitor = await h.issueVisitor(h.visitorPhone());
  await h.enableVisitor(visitor, true);
  await h.loginVisitor(h.V, visitor);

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
  for (const definition of products) {
    const boardKey = definition === makeupProduct ? 'b' : definition === freezeDriedProduct ? 'd' : definition === exportProduct ? 'f' : 'a';
    const categoryName = definition === makeupProduct ? '色彩' : definition === freezeDriedProduct ? '冻干粉' : definition === exportProduct ? '外贸分类' : '基础';
    const category = tree.nodes.find(node => node.parent_id === h.boards[boardKey] && node.name === categoryName);
    assert.ok(category, `未找到验收板块的分类：${categoryName}`);
    const q = new URLSearchParams({ board_id: h.boards[boardKey], q: definition.code });
    const visible = (await published(h.V, `/api/public/products?${q}`)).items.find(item => item.body.name === definition.name);
    let id = visible?.id;
    if (!id) {
      const draft = await h.createProduct(e, { ...definition, places: [category.id], detailFiles: [h.files.long, h.files.service] });
      id = draft.id;
      await h.publishRow(p, 'products', id);
    }
    productIds.set(definition.code, id);
    if (definition === products[0]) detailProductId = id;
    if (definition === makeupProduct) makeupProductId = id;
  }
  return '账号、目录、3 张海报、联系邮箱和 6 款公开产品已就绪';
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

/** 无编辑权限时，私有预览接口拒绝访问，页面只显示错误。 */
async function expectPrivatePreviewDenied(page, route, id) {
  await h.observe(page, 'GET', `/api/admin/items/${id}/preview`, () => h.open(page, route), 401);
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('.detail-view,.preview-stamp').count(), 0);
}

/** 通过后台按钮打开隔离租户的真实访客页面。 */
async function openLiveSitePreview(page, address, route) {
  await h.open(page, address);
  await button(page, '线上版本').click();
  const live = page.locator('iframe[title="线上 H5"]');
  const src = new URL(await live.getAttribute('src'), base);
  assert.equal(src.origin, base);
  assert.equal(src.pathname, route);
  assert.ok(!src.search && !src.hash, '访客页面的线上入口无需附加参数');
  return live.contentFrame();
}

async function verify() {
  await h.runCase('HOME-STATIC', async () => {
    const page = h.V;
    const api = watchApi(page);
    try {
      await h.open(page, '/');
      await page.locator('.home-brands img').first().waitFor();
      assert.deepEqual(api.paths.filter(path => path !== '/api/public/access/me'), [], '首页仅允许访客会话检查');
      assert.deepEqual(await page.locator('main > section').evaluateAll(nodes => nodes.map(node => node.className)),
        ['home-hero', 'home-metrics', 'home-bases', 'home-lines', 'home-brands']);
      assert.deepEqual(await page.locator('.home-hero h1 span').allTextContents(),
        ['医研共创 · 妆械联合', '依托医科大学团队领衔']);
      assert.equal(await page.locator('.home-hero-copy p').textContent(), '——专注超级功效护肤制造');
      assert.equal(await page.locator('.home-lines h2').textContent(), '四大品类');
      assert.equal(await page.locator('.home-brands h2').textContent(), '部分合作品牌');
      assert.equal(await page.locator('.home-metric').count(), 4);
      assert.equal(await page.locator('.home-base-card').count(), 4);
      assert.equal(await page.locator('.home-line-card').count(), 4);
      assert.equal(await page.locator('.home-brand-cell img').count(), 21);
      await page.locator('.home-brand-cell').last().scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.querySelectorAll('main img')].every(image => image.complete && image.naturalWidth > 0));
      assert.equal(await page.locator('main img').count(), 26);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(250, 248, 253)');
      return '真实运行时提供五个区块与 26 张图片，允许访客会话检查';
    } finally { api.stop(); }
  });

  await h.runCase('HOME-LINES', async () => {
    const page = h.V;
    const nav = page.getByRole('navigation', { name: '主导航' });
    const cards = page.locator('.home-line-card');
    await h.open(page, '/');
    assert.equal(await cards.count(), 4);
    // 第一次从完整页面进入非默认板块，覆盖 load() 消费首页请求；其余覆盖已挂载 tab。
    for (const [name, board] of [['锁鲜冻干', '冻干'], ['功效护肤', '护肤'], ['医疗器械', '二类'], ['外贸定制', '外贸']]) {
      await cards.filter({ hasText: name }).click();
      await page.waitForURL(`${base}/catalog`);
      const active = page.locator('.board-tabs button[aria-pressed="true"]');
      await active.filter({ hasText: board }).waitFor();
      assert.equal((await active.textContent()).trim(), board);
      if (board === '冻干') {
        await page.locator('.catalog-results .product-card').filter({ hasText: freezeDriedProduct.name }).waitFor();
      }
      if (board === '外贸') {
        // 目录隐藏期间已换到外贸板块；重新显示后编号读取器必须能补齐可见编号。
        const exportCard = page.locator('.catalog-results .product-card').filter({ hasText: exportProduct.name });
        await exportCard.waitFor();
        await exportCard.getByText(exportProduct.code, { exact: true }).waitFor();
      }
      await nav.getByRole('link', { name: '首页', exact: true }).click();
      await page.locator('.home-hero').waitFor();
      assert.equal(new URL(page.url()).pathname, '/');
    }

    // 先在同一板块留下搜索，再从首页进入应回到该板块的完整列表。
    await cards.filter({ hasText: '功效护肤' }).click();
    await page.waitForURL(`${base}/catalog`);
    await page.locator('.catalog-results .product-card').first().waitFor();
    const search = page.locator('.h5-search input');
    await search.fill('QA-SK-001');
    await page.getByRole('status').filter({ hasText: '找到 1 款' }).waitFor();
    assert.equal(await page.locator('.catalog-results .product-card').count(), 1);
    await nav.getByRole('link', { name: '首页', exact: true }).click();
    await page.locator('.home-hero').waitFor();
    await cards.filter({ hasText: '功效护肤' }).click();
    await page.waitForURL(`${base}/catalog`);
    await page.locator('.catalog-results .product-card').nth(skincareProducts.length - 1).waitFor();
    assert.equal(await page.locator('.catalog-results .product-card').count(), skincareProducts.length, '首页进入板块时清除旧筛选');
    assert.equal(await search.inputValue(), '');

    await h.open(page, '/');
    await page.getByRole('link', { name: '全部品类', exact: true }).click();
    await page.waitForURL(`${base}/catalog`);
    await page.locator('.board-tabs button').first().waitFor();
    return '四张品类卡片分别进入护肤、冻干、二类和外贸板块，外贸编号可读，旧筛选被清除，「全部品类」进入产品目录';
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
    await h.loginVisitor(page, visitor);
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
      const anonymous = await h.newPage('V-anonymous');
      try {
        await expectPrivatePreviewDenied(anonymous, path, item.id);
      } finally {
        await anonymous.context().close();
      }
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
    return '海报、目录封面、联系资料与案例页头的授权草稿可预览';
  });

  await h.runCase('PREVIEW-LIVE-SITE', async () => {
    const targets = [
      ['/admin/directory', '/catalog', '.board-tabs button'],
      ['/admin/pages/home_posters', '/hot-new', '.poster-slide img'],
      ['/admin/pages/business_contact', '/contact', '.contact-business-card'],
    ];
    // 编辑会话单独打开访客页时仍须经过访客身份校验。
    for (const [address, route, ready] of targets) {
      const live = await openLiveSitePreview(h.E, address, route);
      await live.getByRole('heading', { name: '登录查看产品目录', exact: true }).waitFor();
      assert.equal(await live.locator(ready).count(), 0);
    }

    const editorWithVisitor = await h.newPage('E');
    try {
      await h.loginVisitor(editorWithVisitor, visitor);
      for (const [address, route, ready] of targets) {
        const live = await openLiveSitePreview(editorWithVisitor, address, route);
        await live.locator(ready).first().waitFor();
      }
    } finally {
      await editorWithVisitor.context().close();
    }
    return '目录、海报和联系配置的线上入口进入真实访客页，访客登录后显示已发布内容';
  });

  await h.runCase('CATALOG', async () => {
    const page = h.V;
    const api = watchApi(page);
    try {
      await h.open(page, '/catalog');
      await page.locator('.board-tabs button').first().waitFor();
      await page.getByRole('button', { name: '护肤', exact: true }).click();
      const cards = page.locator('.catalog-results .product-card');
      await cards.first().waitFor();
      // 等卡片可见后的异步编号读取也有机会触发，再断言没有详情请求。
      await page.waitForTimeout(300);
      assert.equal(await cards.count(), skincareProducts.length);
      assert.equal(await page.locator('.catalog-results .product-code').count(), 0, '护肤目录卡片不展示配方编号');
      const skincareProductIds = skincareProducts.map(item => productIds.get(item.code));
      assert.equal(api.paths.filter(path => skincareProductIds.some(id => path === `/api/public/products/${id}`)).length, 0,
        '隐藏编号时不读取产品详情');
      assert.equal(await page.locator('.catalog-cover').count(), 0);
      assert.ok(!api.paths.includes('/api/public/pages/catalog'));

      await page.getByRole('button', { name: '冻干', exact: true }).click();
      const frozenCard = page.locator('.catalog-results .product-card').filter({ hasText: freezeDriedProduct.name });
      await frozenCard.waitFor();
      await page.waitForTimeout(300);
      assert.equal(await frozenCard.locator('.product-code').count(), 0, '冻干目录卡片不展示配方编号');
      const freezeDriedId = productIds.get(freezeDriedProduct.code);
      assert.equal(api.paths.filter(path => path === `/api/public/products/${freezeDriedId}`).length, 0,
        '冻干目录隐藏编号时不读取详情');

      await page.getByRole('button', { name: '彩妆', exact: true }).click();
      const makeupCard = cards.filter({ hasText: makeupProduct.name });
      await makeupCard.getByText(makeupProduct.code, { exact: true }).waitFor();
      assert.equal(await cards.count(), 1);
      assert.equal(api.paths.filter(path => path === `/api/public/products/${makeupProductId}`).length, 1,
        '其他板块仍从现有详情接口补齐编号');

      const query = page.locator('.h5-search input');
      await query.fill(makeupProduct.code);
      await page.getByRole('status').filter({ hasText: '找到 1 款' }).waitFor();
      assert.equal(await cards.count(), 1);
      await makeupCard.getByText(makeupProduct.code, { exact: true }).waitFor();
      assert.equal(api.paths.filter(path => path === `/api/public/products/${makeupProductId}`).length, 1,
        '同一次浏览中筛选回已加载的商品不会重复读取详情');
      await makeupCard.click();
      await page.getByRole('heading', { name: makeupProduct.name, exact: true }).waitFor();
      await button(page, '返回产品目录').click();
      await page.getByRole('status').filter({ hasText: '找到 1 款' }).waitFor();
      assert.equal(await query.inputValue(), makeupProduct.code);
      await button(page, '清空搜索').click();
      await cards.first().waitFor();
      assert.equal(await query.inputValue(), '');
      assert.ok(!api.paths.includes('/api/public/pages/catalog'), '目录返回后也不读取封面');
      return '护肤目录不显示编号且不读取详情；彩妆等板块仍显示编号，搜索和返回状态正常，目录不读取封面';
    } finally { api.stop(); }
  });

  await h.runCase('CONTACT', async () => {
    const page = h.V;
    await h.observe(page, 'GET', '/api/public/pages/contact', () => h.open(page, '/contact'));
    await page.getByRole('heading', { name: '服务与合作', exact: true }).waitFor();
    assert.equal(await page.locator('.contact-service').count(), 3);
    assert.equal(await button(page, '合作咨询').count(), 0);
    assert.deepEqual(await page.locator('.contact-service-label').allTextContents(), ['研发与共创', '品牌与产品', '专家背书']);
    assert.deepEqual(await page.locator('.contact-service h2').allTextContents(),
      ['产品想法，变成样品', '梳理品牌，提升颜值', '医科大学团队，医研共创']);
    const cardPoints = [
      ['专属配方', '快速打样', '功效检测', '优化迭代'],
      ['产品规划', '视觉设计', '系列开发', '备案支持'],
      ['专家站台', '配方研发', '品质把控', '原料定制'],
    ];
    for (const [index, card] of (await page.locator('.contact-service').all()).entries()) {
      assert.deepEqual(await card.locator('.contact-points li').allTextContents(), cardPoints[index], '服务卡用小点列出四项能力');
    }
    assert.equal(await page.locator('.contact-business-copy h3').textContent(), '商务合作对接');
    assert.equal(await page.locator('.contact-business-points').count(), 0, '没有二维码时不显示公众号说明');
    assert.equal((await page.locator('.contact-business-copy p').textContent()).trim(), '欢迎沟通配方方案与样品寄送');
    for (const [index, title] of ['配方研发与打样', '品牌与包装支持', '专家与品质支持'].entries()) {
      const card = button(page, title);
      await card.click();
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await dialog.locator('.contact-service-preview').waitFor();
      assert.deepEqual(await dialog.locator('.contact-service-preview .contact-points li').allTextContents(), cardPoints[index]);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await card.evaluate(element => element === document.activeElement), true);
    }
    assert.equal(await button(page, '预约配方师沟通').count(), 0, '公开联系页不再提供预约按钮');
    return '三张服务卡都能打开和关闭预览，公开联系页不再显示预约按钮';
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

  await h.runCase('EXPORT-GALLERY', async () => {
    const editor = h.E;
    const name = '验收无封面外贸产品';
    await h.open(editor, '/admin/products');
    await button(editor, '新增产品').click();
    const form = editor.getByRole('dialog', { name: '新增产品', exact: true });
    await field(form, '展示模板').selectOption('export');
    await field(form, '产品名称').fill(name);
    await button(form, '下一步').click();
    for (const [label, value] of [['功效', '验收功效'], ['配方编码', `QA-EX-${Date.now().toString(36)}`],
      ['核心成分', '验收成分'], ['产品描述', '仅用目录方图和下方海报发布']]) {
      await field(form, label).fill(value);
    }
    await button(form, '下一步').click();
    assert.equal(await field(form, '产品封面图').count(), 0);
    const square = await h.upload(editor, field(form, '目录方图'), h.files.square);
    const gallery = [];
    for (const file of [h.files.poster1, h.files.poster2, h.files.poster3]) {
      gallery.push((await h.upload(editor, field(form, '添加产品海报'), file)).id);
    }
    await form.locator('.place-cascader').click();
    const choices = editor.locator('.el-cascader-menu');
    await choices.nth(0).getByText('外贸', { exact: true }).click();
    await choices.nth(1).locator('.el-cascader-node').filter({ hasText: '外贸分类' }).locator('label.el-checkbox').click();
    await form.locator('.el-drawer__title').click();
    const saved = await h.observe(editor, 'POST', '/api/admin/products', () => button(form.locator('footer'), '保存').click(), 201);
    const { id, draft } = await saved.json();
    assert.equal(draft.product_template, 'export');
    assert.equal(draft.thumbnail_asset_id, square.id);
    assert.deepEqual(draft.detail_asset_ids, gallery);
    assert.ok(!Object.hasOwn(draft, 'cover_asset_id') && !Object.hasOwn(draft, 'detail_cover_asset_id'));
    await form.waitFor({ state: 'hidden' });

    const row = editor.locator('.el-table__row').filter({ has: editor.locator(`button[data-item-id="${id}"]`) });
    await button(row, '查看').click();
    const viewer = editor.getByRole('dialog', { name: '查看产品', exact: true });
    await viewer.locator('.viewer-assets figure').first().waitFor();
    assert.deepEqual(await viewer.locator('.viewer-assets figcaption').allTextContents(), ['目录方图', '产品海报 1', '产品海报 2', '产品海报 3']);
    await button(viewer.locator('.viewer-footer'), '关闭').click();

    const address = `/admin/products/${id}`;
    await h.open(editor, address);
    const preview = editor.frameLocator('iframe[title="当前保存草稿的 H5 私有预览"]');
    await preview.getByRole('heading', { name, exact: true }).waitFor();
    assert.equal(await preview.locator('.detail-photo').count(), 0);
    assert.equal(await preview.locator('.detail-long').count(), gallery.length);

    const release = await h.publish(h.P, address);
    assert.equal(release.id, id);
    await h.open(editor, address);
    const draftName = `${name}（未发布修订）`;
    await field(editor, '产品名称').fill(draftName);
    const savedDraft = await h.save(editor);
    assert.equal(savedDraft.draft.name, draftName);
    await preview.getByRole('heading', { name: draftName, exact: true }).waitFor();
    await button(editor, '列表卡片').click();
    await preview.locator('.product-card').getByText(draftName, { exact: true }).waitFor();

    await button(editor, '线上版本').click();
    const live = editor.locator('iframe[title="线上 H5"]');
    const liveUrl = new URL(await live.getAttribute('src'), base);
    assert.equal(liveUrl.origin, base);
    assert.equal(liveUrl.pathname, '/preview');
    assert.equal(liveUrl.searchParams.get('id'), id);
    assert.equal(liveUrl.searchParams.get('seq'), String(release.seq));
    assert.equal(liveUrl.searchParams.get('mode'), 'detail');
    assert.ok(!liveUrl.searchParams.has('revision'));
    const liveFrame = live.contentFrame();
    await liveFrame.getByRole('heading', { name, exact: true }).waitFor();
    assert.equal(await liveFrame.getByRole('heading', { name: draftName, exact: true }).count(), 0);
    const livePoster = liveFrame.locator('.detail-long').first();
    await livePoster.evaluate(image => image.decode());
    const mediaUrl = new URL(await livePoster.getAttribute('src'), base);
    assert.equal(mediaUrl.pathname, `/api/admin/media/${gallery[0]}`);
    assert.equal(mediaUrl.searchParams.get('item_id'), id);
    assert.equal(mediaUrl.searchParams.get('seq'), String(release.seq));

    const liveRoute = liveUrl.pathname + liveUrl.search;
    const anonymous = await h.newPage('V-anonymous-live');
    try {
      await expectPrivatePreviewDenied(anonymous, liveRoute, id);
    } finally {
      await anonymous.context().close();
    }
    const page = h.V;
    await expectPrivatePreviewDenied(page, liveRoute, id);
    await h.open(page, `/products?id=${id}`);
    await page.getByRole('heading', { name, exact: true }).waitFor();
    assert.equal(await page.locator('.detail-photo').count(), 0);
    const posters = page.locator('.detail-long-slot');
    assert.equal(await posters.count(), gallery.length);
    for (const [index, imageId] of gallery.entries()) {
      const poster = posters.nth(index);
      await poster.scrollIntoViewIfNeeded();
      const img = poster.locator('img');
      await img.evaluate(node => node.decode());
      assert.equal(await img.getAttribute('src'), `/api/public/media/${imageId}`);
    }
    return '外贸仅传目录方图和三张海报即可保存、预览和发布；查看页无封面栏，公开详情按顺序显示三张海报。';
  });

  await h.runCase('RESPONSIVE', async () => {
    const page = h.V2;
    await page.setViewportSize({ width: 360, height: 620 });
    await h.loginVisitor(page, visitor);
    for (const [route, ready] of [['/', '.home-hero'], ['/hot-new', '.poster-track'], ['/catalog', '.product-card'], ['/contact', '.contact-business-card']]) {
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
  try {
    if (visitor) await h.runCase('VISITOR-CLEANUP', () => h.enableVisitor(visitor, false));
  } finally {
    await h.browser.close();
  }
  if (h.results.some(result => result.status !== 'PASS')) process.exitCode = 1;
}
