import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createRenderer, ref } from 'vue';
import { compileScript, parse } from 'vue/compiler-sfc';
import { createMemoryHistory, createRouter, matchedRouteKey, routeLocationKey, routerKey } from 'vue-router';
import { account } from '../admin/src/session.ts';

function read(path) {
  return readFileSync(new URL(`../admin/src/${path}`, import.meta.url), 'utf8');
}

test('admin shell uses local styling and the actual role-filtered router', () => {
  const app = read('App.vue');
  assert.match(app, /admin-theme\.css/);
  assert.match(app, /RouterView/);
  assert.match(app, /group\.links\.filter\(link=>visible\(link\.capability\)\)/);
  assert.doesNotMatch(app, /演示运营员|cdn\.tailwindcss/);
});

test('workbench and content pages use the design layout while retaining live actions', () => {
  assert.match(read('pages/Desk.vue'), /admin-workbench/);
  assert.doesNotMatch(read('pages/Desk.vue'), /DEMO-HY-101A/);
  assert.match(read('pages/Items.vue'), /admin-list-surface/);
  assert.match(read('pages/Items.vue'), /openItemDialog\('new'\)/);
  assert.match(read('pages/Configuration.vue'), /admin-configuration/);
  assert.match(read('pages/Governance.vue'), /admin-governance/);
  assert.match(read('pages/Governance.vue'), /@submit\.prevent="create"/);
  assert.match(read('pages/Directory.vue'), /class="directory-workspace"/);
  assert.match(read('pages/Directory.vue'), /class="sector-row"/);
  // 旧版树形行类名已从页面移除；字面量拆写，避免与过期选择器扫描互相命中。
  assert.doesNotMatch(read('pages/Directory.vue'), /tree[-]row/);
});

// 编译实际页面的 setup。子组件、样式和 H5 部署来源由浏览器验收覆盖。
async function loadPage(name) {
  const root = new URL('../admin/src/', import.meta.url);
  const page = new URL(`pages/${name}.vue`, root);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === page.href && specifier === 'element-plus') {
        const components = 'export const ElCascader = {}, ElDialog = {}, ElDrawer = {}, ElPagination = {}, ElTable = {}, ElTableColumn = {};';
        return { url: `data:text/javascript,${components}`, shortCircuit: true };
      }
      if (context.parentURL === page.href && specifier.startsWith('element-plus/') && specifier.endsWith('/style/css')) {
        return { url: 'data:text/javascript,', shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url === page.href) {
        const filename = fileURLToPath(url);
        const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename });
        return { format: 'module-typescript', shortCircuit: true, source: compileScript(descriptor, { id: name }).content };
      }
      if (url === new URL('visitor.ts', root).href) {
        return { format: 'module', shortCircuit: true, source: 'export const h5Path = path => path;' };
      }
      if (url.startsWith(new URL('panels/', root).href) && url.endsWith('.vue')) {
        return { format: 'module', shortCircuit: true, source: 'export default {};' };
      }
      return next(url, context);
    },
  });
  try { return (await import(page)).default; } finally { hook.deregister(); }
}

const fixture = {
  id: '1', revision: '8', live_id: '7', live_seq: 2, place_ids: [],
  draft: { nodes: [{ id: '2', level: 'board', name: '测试板块', enabled: true, sort_order: 0, icon_asset_id: '11' }] },
};
async function mountPage(t, name, slot, respond = path => assert.fail(`Unexpected request ${path}`), { props = {}, canManage = false } = {}) {
  const component = await loadPage(name);
  const previous = account.value;
  account.value = { id: '1', csrf_token: 'fixture-csrf', can_edit: !canManage, can_manage: canManage };
  t.mock.method(globalThis, 'fetch', async (path, init) => path === `/api/admin/config/${slot}`
    ? Response.json(fixture) : respond(path, init));
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  let page;
  const app = renderer.createApp({ setup(_, context) {
    page = component.setup(props, context);
    return () => null;
  } });
  app.provide(routeLocationKey, { params: { slot }, query: {} });
  app.provide(matchedRouteKey, ref({ leaveGuards: new Set() }));
  app.provide(routerKey, createRouter({ history: createMemoryHistory(), routes: [] }));
  app.mount({});
  t.after(() => { app.unmount(); account.value = previous; });
  await setImmediate();
  return page;
}

// Element Plus sends close before the leave transition finishes and updates modelValue.
function beginClose(page, name, component) {
  const handler = read(`pages/${name}.vue`).match(new RegExp(`<${component}\\b[^>]*\\s@close="(\\w+)"`))?.[1];
  if (handler) page[handler]();
}

const board = page => page.body.value.nodes[0];
const replaceIcon = () => ({ currentTarget: { files: [new File(['fixture'], 'icon.png', { type: 'image/png' })] } });
const uploadReply = () => Response.json({ id: '22', url: '/api/admin/media/22' }, { status: 201 });

test('目录换图或恢复图标只有确认后才会保存', async t => {
  for (const [action, confirmed] of [['上传', '22'], ['恢复', undefined]]) await t.test(action, async t => {
    const page = await mountPage(t, 'Directory', 'directory', (path, init) => {
      if (path === '/api/admin/media') return uploadReply();
      assert.equal(path, '/api/admin/items/1/draft');
      return Response.json({ ...fixture, draft: JSON.parse(init.body).body });
    });
    const change = () => action === '上传' ? page.changeIcon(replaceIcon()) : page.clearIcon();
    const saveIcon = async () => {
      const saved = await page.save();
      assert.ok(saved?.draft);
      return saved.draft.nodes[0].icon_asset_id;
    };

    page.openEdit(board(page));
    await change();
    page.drawerOpen.value = false;
    assert.equal(await saveIcon(), '11');

    page.openEdit(board(page));
    await change();
    assert.equal(board(page).icon_asset_id, '11');
    await page.submit();
    assert.equal(await saveIcon(), confirmed);
  });
});

test('关闭抽屉后到达的上传结果不改写目录图标', async t => {
  const reply = Promise.withResolvers();
  const page = await mountPage(t, 'Directory', 'directory', () => reply.promise);
  page.openEdit(board(page));
  const upload = page.changeIcon(replaceIcon());
  page.drawerOpen.value = false;
  reply.resolve(uploadReply());
  await upload;
  assert.equal(board(page).icon_asset_id, '11');
});

test('the drawer starts discarding its edit as soon as closing starts', async t => {
  const reply = Promise.withResolvers();
  const page = await mountPage(t, 'Directory', 'directory', () => reply.promise);
  page.openEdit(board(page));
  const edit = page.editState.value;
  const upload = page.changeIcon(replaceIcon());
  beginClose(page, 'Directory', 'ElDrawer');
  reply.resolve(uploadReply());
  await upload;
  assert.equal(edit.iconAssetId, '11');
  assert.equal(board(page).icon_asset_id, '11');
});

test('目录抽屉开始关闭后，节点创建回执不写入草稿', async t => {
  const reply = Promise.withResolvers();
  const requests = [];
  const page = await mountPage(t, 'Directory', 'directory', (path, init) => {
    requests.push([path, init.method]);
    return requests.length === 1 ? reply.promise : Response.json({ id: '23' }, { status: 201 });
  });
  page.query.value = '当前筛选';
  page.openCreate(null);
  page.name.value = '已取消的板块';
  const adding = page.submit();
  beginClose(page, 'Directory', 'ElDrawer');
  reply.resolve(Response.json({ id: '22' }, { status: 201 }));
  await adding;
  assert.deepEqual(page.body.value.nodes, fixture.draft.nodes);
  assert.equal(page.query.value, '当前筛选');
  assert.equal(page.activeBoard.value.id, '2');

  page.openCreate(null);
  page.name.value = '确认新增的板块';
  await page.submit();
  assert.equal(page.activeBoard.value.id, '23');
  assert.equal(page.activeBoard.value.name, '确认新增的板块');
  assert.equal(page.query.value, '');
  const reserveNode = ['/api/admin/directory/nodes', 'POST'];
  assert.deepEqual(requests, [reserveNode, reserveNode]);
});

test('目录抽屉关闭后忽略迟到的创建错误', async t => {
  const reply = Promise.withResolvers();
  const page = await mountPage(t, 'Directory', 'directory', () => reply.promise);
  page.openCreate(null);
  page.name.value = '尝试新增板块';
  const adding = page.submit();
  beginClose(page, 'Directory', 'ElDrawer');
  reply.resolve(new Response(null, { status: 500 }));
  await adding;
  assert.equal(page.drawerError.value, '');
});

test('文件选择未提交时保留页面上的保存错误', async t => {
  const page = await mountPage(t, 'Directory', 'directory', () => new Response(null, { status: 500 }));
  await page.save();
  const originalError = page.error.value;
  assert.ok(originalError);
  page.openEdit(board(page));
  await page.changeIcon({ currentTarget: { files: [] } });
  assert.equal(page.error.value, originalError);
  assert.equal(page.drawerError.value, '');
});

test('上传失败只在当前抽屉提示，目录草稿仍使用原图标', async t => {
  const page = await mountPage(t, 'Directory', 'directory', () => new Response(null, { status: 500 }));
  page.openEdit(board(page));
  await page.changeIcon(replaceIcon());
  assert.ok(page.drawerError.value);
  assert.equal(page.error.value, '');
  assert.equal(board(page).icon_asset_id, '11');
});

test('目录和配置的编辑预览保留修订号，线上版本指向访客页面', async t => {
  for (const [name, slot, expected] of [
    ['Directory', 'directory', '/catalog'],
    ['Configuration', 'home_posters', '/hot-new'],
    ['Configuration', 'catalog_cover', '/catalog'],
    ['Configuration', 'business_contact', '/contact'],
    ['Configuration', 'case_header', ''],
  ]) await t.test(slot, async t => {
    const page = await mountPage(t, name, slot);
    assert.equal(page.preview.value, '/preview?id=1&revision=8');
    page.previewSource.value = 'live';
    assert.equal(page.preview.value, expected);
  });
});

test('产品线上详情预览使用已加载的发布版本，切回时保留草稿卡片模式', async t => {
  const item = {
    ...fixture, id: '42', kind: 'product', config_slot: null, archived_at: null, has_history: true,
    draft: { name: '外贸草稿', product_template: 'export' }, live: { name: '已发布外贸', product_template: 'export' },
  };
  const page = await mountPage(t, 'ItemEditor', 'directory', (path, init) => {
    assert.equal(path, '/api/admin/items/42');
    assert.equal(init.method, 'GET');
    return Response.json(item);
  }, { props: { id: item.id } });
  page.sidebar.value = 'card';
  assert.equal(page.activePreview.value, '/preview?id=42&revision=8&mode=card');
  page.previewSource.value = 'live';
  assert.equal(page.activePreview.value, '/preview?id=42&seq=2&mode=detail');
  page.previewSource.value = 'draft';
  assert.equal(page.activePreview.value, '/preview?id=42&revision=8&mode=card');
});

const visitorUrl = '/api/admin/visitor-accounts';
const visitor = { id: '19', login: '13800138000', enabled: true };
const pin = '753941';

const visitorList = () => Response.json({ items: [visitor], total: 1, page: 1, page_size: 20 });

function mountVisitorPage(t, respond, list = visitorList) {
  return mountPage(t, 'VisitorAccounts', undefined, (path, init) => {
    if (path === `${visitorUrl}?page=1&page_size=20` && init.method === 'GET') return list();
    return respond(path, init);
  }, { canManage: true });
}

test('关闭访客弹窗后，迟到的成功响应不显示访问密码', async t => {
  const reply = Promise.withResolvers();
  const page = await mountVisitorPage(t, () => reply.promise);
  page.showForm(visitor);
  page.passwordMode.value = 'manual';
  page.password.value = pin;
  const submitting = page.submit();
  assert.equal(page.open.value, true);
  beginClose(page, 'VisitorAccounts', 'ElDialog');
  const passwordAtClose = page.password.value;
  reply.resolve(Response.json({ ...visitor, password: pin }));
  await submitting;
  assert.equal(page.issued.value, null);
  assert.equal(passwordAtClose, '');
  assert.equal(page.password.value, '');
});

test('关闭结果弹窗时立即清除已显示的访问密码', async t => {
  const page = await mountVisitorPage(t, () => Response.json({ ...visitor, password: pin }));
  page.showForm(visitor);
  await page.submit();
  assert.equal(page.issued.value?.password, pin);
  beginClose(page, 'VisitorAccounts', 'ElDialog');
  assert.equal(page.issued.value, null);
});

test('开通或重置失败时保留手动密码，重试成功后立即清除表单密码', async t => {
  for (const [action, target, path] of [['开通', null, visitorUrl], ['重置', visitor, `${visitorUrl}/${visitor.id}/reset-password`]]) {
    await t.test(action, async t => {
      const login = target ? {} : { login: '13900139000' };
      const requestBodies = [];
      const refresh = Promise.withResolvers();
      const page = await mountVisitorPage(t, (url, init) => {
        assert.equal(url, path);
        assert.equal(init.method, 'POST');
        requestBodies.push(JSON.parse(init.body));
        return requestBodies.length === 1
          ? Response.json({ code: 'fixture_error', message: '暂时无法保存' }, { status: 500 })
          : Response.json({ ...visitor, ...login, password: pin }, { status: target ? 200 : 201 });
      }, () => requestBodies.length ? refresh.promise : visitorList());
      page.showForm(target);
      if (!target) page.login.value = login.login;
      page.passwordMode.value = 'manual';
      page.password.value = pin;
      await page.submit();
      assert.equal(page.open.value, true);
      assert.equal(page.formError.value, '暂时无法保存');
      assert.equal(page.password.value, pin);

      const retry = page.submit();
      try {
        await setImmediate();
        assert.equal(page.issued.value?.password, pin);
        assert.equal(page.password.value, '');
      } finally {
        refresh.resolve(visitorList());
        await retry;
      }
      const choice = { ...login, password_mode: 'manual', password: pin };
      assert.deepEqual(requestBodies, [choice, choice]);
    });
  }
});
