import assert from 'node:assert/strict';
import path from 'node:path';
import { button, field, createHarness } from './prd-harness.mjs';

const [directory] = process.argv.slice(2);
assert.ok(directory, 'Use a prepared disposable PRD self-test directory');
const h = await createHarness('visitor', directory);
const { base } = h;
let visitor, product, published = false;
const testLabel = `${h.prefix}-${Date.now().toString(36)}`;
const name = `${testLabel} 访问验收精华`;
const boardName = `${testLabel} 测试板块`;

async function check(id, run) {
  if (!await h.runCase(id, run)) throw new Error(`${id} failed`);
}

/** Create both directory levels by UI, then publish the exact saved revision. */
async function seedDirectory() {
  await h.open(h.E, '/admin/directory');
  await button(h.E, '新增板块').click();
  let drawer = h.E.getByRole('dialog', { name: '新建业务板块', exact: true });
  await field(drawer, '名称').fill(boardName);
  await h.observe(h.E, 'POST', '/api/admin/directory/nodes', () => button(drawer, '添加到草稿').click(), 201);
  // 新板块自动成为当前板块，页头的「新增分类」即在其下创建。
  await button(h.E, '新增分类').click();
  drawer = h.E.getByRole('dialog', { name: '新建分类', exact: true });
  await field(drawer, '名称').fill('测试分类');
  const child = await h.observe(h.E, 'POST', '/api/admin/directory/nodes', () => button(drawer, '添加到草稿').click(), 201);
  await h.save(h.E);
  await h.publish(h.P, '/admin/directory');
  return (await child.json()).id;
}

try {
  await check('VISITOR-ROLE', async () => {
    await h.firstAccounts();
    await h.open(h.E, '/admin/visitor-accounts');
    await h.E.waitForURL(`${base}/admin/`);
    assert.equal(await h.E.getByRole('link', { name: '用户管理', exact: true }).count(), 0);
    assert.equal((await h.E.request.get(`${base}/api/admin/visitor-accounts`)).status(), 403);
    await h.open(h.A, '/admin/visitor-accounts');
    await h.A.getByRole('heading', { name: '用户管理' }).waitFor();
    return '独立治理与仅编辑会话验证菜单、直达路由和 API 授权。';
  });

  await check('VISITOR-PHONE-ONLY', async () => {
    await h.open(h.V, '/catalog');
    await h.V.getByRole('heading', { name: '登录查看产品目录' }).waitFor();
    const loginInput = field(h.V, '访问账号');
    await field(h.V, '访问密码').fill('012345');
    const fromVisitor = h.events.length;
    for (const invalid of ['reader', '138 0013 8000', '138-0013-8000', '138001380001', '+8613800138000']) {
      await loginInput.fill('');
      await loginInput.focus();
      await h.V.keyboard.insertText(invalid);
      assert.equal(await loginInput.inputValue(), invalid);
      await button(h.V, '登录').click();
      const alert = h.V.getByRole('alert');
      await alert.waitFor();
      assert.equal(await alert.textContent(), '请填写手机号和六位数字密码。');
    }
    assert.equal(h.events.slice(fromVisitor).some(event => event.path === '/api/public/access/login'), false);
    await h.open(h.A, '/admin/visitor-accounts');
    await button(h.A, '开通访问账号').click();
    const form = h.A.getByRole('dialog', { name: '开通访问账号' });
    await field(form, '访问账号').fill('reader');
    const fromManager = h.events.length;
    await button(form, '确认开通').click();
    await form.getByRole('alert').waitFor();
    assert.equal(await form.getByRole('alert').textContent(), '请输入 11 位手机号。');
    assert.equal(h.events.slice(fromManager).some(event => event.method === 'POST' && event.path === '/api/admin/visitor-accounts'), false);
    await button(form, '取消').click();
    return 'H5 登录页与管理端开通表单都拒绝非手机号账号，且没有发出请求。';
  });

  await check('VISITOR-PUBLISH-SETUP', async () => {
    const place = await seedDirectory();
    product = await h.createProduct(h.E, { name, code: `${h.prefix}-01`, places: [place] });
    await h.publishRow(h.P, 'products', product.id);
    published = true;
    assert.equal((await h.V.request.get(`${base}/api/public/products/${product.id}`)).status(), 401);
    await h.open(h.E, `/admin/products/${product.id}`);
    await button(h.E, '线上版本').click();
    const live = h.E.frameLocator('iframe[title="线上 H5"]');
    await live.getByText(name, { exact: true }).first().waitFor();
    const image = await live.locator('img.detail-photo').first().getAttribute('src');
    assert.ok(image?.startsWith('/api/admin/media/') && image.includes('&seq='));
    return '经编辑和发布页面创建合成商品；匿名详情拒绝，编辑者以独立权限预览线上版本及其图片。';
  });

  await check('VISITOR-DIRECTORY-ICON-CANCEL', async () => {
    await h.open(h.E, '/admin/directory');
    const row = h.E.locator('.sector-row').filter({ hasText: boardName });
    const drawer = h.E.getByRole('dialog', { name: '编辑业务板块', exact: true });
    const edit = () => button(row, '编辑').click();
    const cancel = async () => {
      await button(drawer, '取消').click();
      await drawer.waitFor({ state: 'hidden' });
    };
    const savedIcon = async () => (await h.save(h.E)).draft.nodes.find(node => node.name === boardName)?.icon_asset_id;
    await edit();
    const original = await h.upload(h.E, field(drawer, '更换图标'), h.files.square);
    await button(drawer, '完成').click();
    await drawer.waitFor({ state: 'hidden' });
    assert.equal(await savedIcon(), original.id);

    await edit();
    const replacement = await h.upload(h.E, field(drawer, '更换图标'), h.files.cover);
    assert.notEqual(replacement.id, original.id);
    assert.equal(await drawer.getByAltText('板块图标').getAttribute('src'), replacement.url);
    await cancel();
    assert.equal(await savedIcon(), original.id);

    await edit();
    await button(drawer, '恢复原型图标').click();
    assert.equal(await drawer.getByAltText('板块图标').count(), 0);
    await cancel();
    assert.equal(await savedIcon(), original.id);
    return '在目录抽屉中预览换图和恢复图标，分别取消后保存，原图标仍被保留。';
  });

  const route = `/products?id=${product.id}`;
  await check('VISITOR-H5-CREATE-AND-OPEN', async () => {
    const phone = h.visitorPhone();
    visitor = await h.issueVisitor(` ${phone} `, '012345');
    assert.equal(visitor.login, phone);
    assert.ok(!visitor.enabled, 'New visitor must require manual enablement');
    await h.loginVisitor(h.V, visitor, route, 403);
    await h.V.screenshot({ path: path.join(h.box, 'visitor-h5-login.png'), animations: 'disabled' });
    await h.enableVisitor(visitor, true);
    await h.A.screenshot({ path: path.join(h.box, 'visitor-admin-list.png'), animations: 'disabled' });
    await h.loginVisitor(h.V, { ...visitor, login: ` ${visitor.login} ` }, route);
    await h.V.getByText(name, { exact: true }).first().waitFor();
    await h.V.locator('img.detail-photo').first().waitFor();
    await h.V.waitForFunction(() => document.querySelector('img.detail-photo')?.naturalWidth > 0);
    const image = await h.V.locator('img.detail-photo').first().getAttribute('src');
    assert.ok(image?.startsWith('/api/public/media/'));
    assert.equal((await h.S.request.get(base + image)).status(), 401);
    assert.equal((await h.V.request.get(base + image)).status(), 200);
    return '停用账号被拒，手动启用后还原同一商品直链并实际加载授权图片。';
  });

  await check('VISITOR-H5-ALIAS-DIRECT', async () => {
    await h.open(h.V2, `/Products/?id=${product.id}`);
    await h.V2.getByRole('heading', { name: '登录查看产品目录' }).waitFor();
    const login = new URL(h.V2.url());
    assert.equal(login.pathname, '/login');
    assert.equal(login.searchParams.get('next'), route);
    await field(h.V2, '访问账号').fill(visitor.login);
    await field(h.V2, '访问密码').fill(visitor.pin);
    await h.observe(h.V2, 'POST', '/api/public/access/login', () => button(h.V2, '登录').click(), 200);
    await h.V2.waitForURL(base + route);
    await h.V2.getByText(name, { exact: true }).first().waitFor();
    return '带大写和末尾斜杠的商品直链会提示登录，登录后回到同一商品。';
  });

  await check('VISITOR-H5-SHARE-AND-CATALOG-RETURN', async () => {
    const page = await h.newPage('VShare');
    // A data document adds a distinct, non-network history entry without stubbing any request.
    const link = `<a href="${base}${route}">打开产品分享</a>`;
    const source = `data:text/html;charset=utf-8,${encodeURIComponent(link)}`;
    try {
      await page.clock.setFixedTime(new Date(Date.now() + 7 * 24 * 60 * 60_000));
      await page.goto(source);
      await page.getByRole('link', { name: '打开产品分享' }).click();
      await page.getByRole('heading', { name: '登录查看产品目录' }).waitFor();
      await field(page, '访问账号').fill(visitor.login);
      await field(page, '访问密码').fill(visitor.pin);
      await h.observe(page, 'POST', '/api/public/access/login', () => button(page, '登录').click(), 200);
      await page.getByRole('heading', { name, exact: true }).waitFor();
      await button(page, '返回产品目录').click();
      await page.waitForURL(`${base}/catalog`);

      await button(page, boardName).click();
      const search = page.locator('.h5-search input');
      await search.fill(testLabel);
      await page.getByText('找到 1 款', { exact: true }).waitFor();
      await page.locator('.product-card').filter({ hasText: name }).click();
      await page.getByRole('heading', { name, exact: true }).waitFor();
      await button(page, '返回产品目录').click();
      await page.waitForURL(`${base}/catalog`);
      await page.getByText('找到 1 款', { exact: true }).waitFor();
      assert.equal(await search.inputValue(), testLabel);
      assert.equal(await button(page, boardName).getAttribute('aria-pressed'), 'true');
    } finally {
      await page.context().close();
    }
    return '设备时钟快七天仍可从跨站分享登录并返回 H5 目录，目录内查看商品后返回保留板块和搜索词。';
  });

  await check('VISITOR-WEB-LIVE-PREVIEW', async () => {
    const showLive = async route => {
      await button(h.E, '线上版本').click();
      await h.E.getByText(/需要访客账号/).waitFor();
      const live = h.E.locator('iframe[title="线上 H5"]');
      await live.waitFor();
      assert.equal(new URL(await live.getAttribute('src'), base).href, base + route);
      return live.contentFrame();
    };

    await h.open(h.E, '/admin/directory');
    const draft = h.E.frameLocator('iframe[title="已保存目录草稿预览"]');
    await draft.getByText(boardName, { exact: true }).waitFor();
    const catalog = await showLive('/catalog');
    await catalog.getByRole('heading', { name: '登录查看产品目录' }).waitFor();
    assert.equal((await h.E.request.get(`${base}/api/public/catalog`)).status(), 401);
    await field(catalog, '访问账号').fill(visitor.login);
    await field(catalog, '访问密码').fill(visitor.pin);
    await h.observe(h.E, 'POST', '/api/public/access/login', () => button(catalog, '登录').click(), 200);
    await button(catalog, boardName).waitFor();
    await button(h.E, '编辑预览').click();
    await draft.locator('.preview-stamp').waitFor();

    const home = '/admin/pages/home_posters';
    await h.open(h.E, home);
    for (const file of [h.files.poster1, h.files.poster2, h.files.poster3]) await h.upload(h.E, field(h.E, '添加海报'), file);
    await h.save(h.E);
    await h.publish(h.P, home);
    await h.open(h.E, home);
    const posters = await showLive('/hot-new');
    await posters.locator('.poster-slide img').first().waitFor();

    const cover = '/admin/pages/catalog_cover';
    await h.open(h.E, cover);
    await h.upload(h.E, 0, h.files.cover);
    await h.save(h.E);
    await h.publish(h.P, cover);
    await h.open(h.E, cover);
    await button(await showLive('/catalog'), boardName).waitFor();

    const contact = '/admin/pages/business_contact';
    await h.open(h.E, contact);
    const qr = await h.upload(h.E, 0, h.files.qrA);
    await h.save(h.E);
    const qrDraft = h.E.frameLocator('iframe[title="当前页面配置的草稿预览"]').getByAltText('商务联系二维码');
    await qrDraft.waitFor();
    assert.ok((await qrDraft.getAttribute('src'))?.startsWith('/api/admin/media/'));
    await h.publish(h.P, contact);
    await h.open(h.E, contact);
    const contactPage = await showLive('/contact');
    const qrLive = contactPage.getByAltText('商务联系二维码');
    await qrLive.waitFor();
    assert.equal(await qrLive.getAttribute('src'), `/api/public/media/${qr.id}`);
    await qrLive.evaluate(image => image.decode());
    return '目录、首页海报、目录封面和联系配置打开真实 H5，管理会话仍需独立访客登录，目录草稿预览保持可用。';
  });

  await check('VISITOR-H5-REVOKE', async () => {
    await h.enableVisitor(visitor, false);
    for (const read of [h.V, h.V2]) {
      assert.equal((await read.request.get(`${base}/api/public/products/${product.id}`)).status(), 401);
      await h.open(read, route);
      await read.getByRole('heading', { name: '登录查看产品目录' }).waitFor();
      assert.equal(await read.getByText(name, { exact: true }).count(), 0);
    }
    await h.enableVisitor(visitor, true);
    await h.loginVisitor(h.V, visitor, route);
    await h.loginVisitor(h.V2, visitor, route);
    const row = h.A.getByRole('row').filter({ has: h.A.getByText(visitor.login, { exact: true }) });
    await button(row, '重置密码').click();
    const form = h.A.getByRole('dialog', { name: '重置访问密码' });
    await h.observe(h.A, 'POST', `/api/admin/visitor-accounts/${visitor.id}/reset-password`, () => button(form, '确认重置').click(), 200);
    const result = h.A.getByRole('dialog', { name: '本次访问密码' });
    const pin = (await result.locator('.issued-pin').textContent())?.trim();
    assert.ok(/^[0-9]{6}$/.test(pin || '') && pin !== visitor.pin, 'Expected a different PIN after reset');
    await button(result, '完成').click();
    for (const read of [h.V, h.V2]) assert.equal((await read.request.get(`${base}/api/public/access/me`)).status(), 401);
    await h.loginVisitor(h.V, visitor, route, 401);
    await h.loginVisitor(h.V, { ...visitor, pin }, route);
    await h.V.getByText(name, { exact: true }).first().waitFor();
    return '停用与重置撤销两个独立 H5 会话，重置只在本次回显，新密码可访问原商品。';
  });
} catch (error) {
  console.error('Visitor browser run stopped:', error.name, error.message.split('\n')[0]);
  process.exitCode = 1;
} finally {
  await h.runCase('VISITOR-CLEANUP', async () => {
    if (visitor) await h.enableVisitor(visitor, false);
    if (published) {
      await h.open(h.P, '/admin/products');
      const row = h.P.getByRole('row').filter({ has: h.P.locator(`button[data-item-id="${product.id}"]`) });
      await h.observe(h.P, 'POST', `/api/admin/items/${product.id}/unlist`, () => button(row, '下架').click(), 200);
    }
    return '通过后台页面停用测试访客并下架合成样例，剩余测试数据留在可丢弃租户。';
  });
  await h.browser.close();
  if (h.results.some(row => row.status !== 'PASS')) process.exitCode = 1;
}
