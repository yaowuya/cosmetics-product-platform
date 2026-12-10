const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { extname, resolve } = require('node:path');
const { resolveOrigin } = require('../lib/config');

const root = resolve(__dirname, '..');
const catalogUrl = '/pages/catalog/index';
const tap = dataset => ({ currentTarget: { dataset } });
const markup = route => readFileSync(resolve(root, 'pages', route, 'index.wxml'), 'utf8');

function mount(t, route, response) {
  const requests = [];
  const switches = [];
  const originalWx = global.wx;
  const originalPage = global.Page;
  const script = resolve(root, 'pages', route, 'index.js');
  let page;
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getStorageSync: () => ({ origin: resolveOrigin('develop'), token: 'T'.repeat(43), expiresAt: new Date(Date.now() + 60000).toISOString() }),
    request({ url, success }) {
      const path = new URL(url).pathname;
      if (path === '/api/public/access/me') {
        success({ statusCode: 200, data: { login: 'home-test' } });
        return;
      }
      requests.push(path);
      success(response ? { statusCode: 200, data: response } : { statusCode: 404, data: {} });
    },
    switchTab(options) {
      switches.push(options);
      options.success?.();
    },
  };
  global.Page = definition => {
    page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(patch) { Object.assign(this.data, patch); },
    };
  };
  t.after(() => {
    delete require.cache[script];
    if (originalWx === undefined) delete global.wx;
    else global.wx = originalWx;
    if (originalPage === undefined) delete global.Page;
    else global.Page = originalPage;
  });
  delete require.cache[script];
  require(script);
  return { page, requests, switches };
}

test('home opens without calling the public API', async t => {
  const { page, requests } = mount(t, 'home');
  await page.onLoad?.();
  await page.onShow?.();
  assert.deepEqual(requests, []);
});

test('home ships the same 26 photos within the WeChat image budget', t => {
  const { page } = mount(t, 'home');
  const { hero, metrics, bases, brandRows } = page.data;
  assert.equal(metrics?.length, 4);
  assert.equal(bases?.length, 4);
  assert.deepEqual(brandRows.map(row => row.brands.length), [3, 4, 3, 4, 3, 4]);
  const sourceRoot = resolve(root, '../h5/src/static/home');
  const sourceFiles = readdirSync(sourceRoot).filter(file => file.endsWith('.jpg')).sort();
  assert.equal(sourceFiles.length, 26);
  const paths = [hero.image, ...bases.map(base => base.image), ...brandRows.flatMap(row => row.brands.map(brand => brand.image))];
  assert.deepEqual([...paths].sort(), sourceFiles.map(file => `/assets/home/${file}`));
  const extensions = new Set(['.jpg', '.jpeg', '.png', '.svg', '.webp', '.gif']);
  let imageBytes = 0;
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'tests') continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (extensions.has(extname(entry.name).toLowerCase())) imageBytes += readFileSync(path).length;
    }
  };
  walk(root);
  assert.ok(imageBytes < 200 * 1024, `packaged images are ${imageBytes} bytes`);
  for (const file of sourceFiles) {
    const bytes = readFileSync(resolve(root, 'assets/home', file));
    assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8], file);
  }
});

test('all four home cards open the corresponding board once and all products opens the catalog', t => {
  const { page, switches } = mount(t, 'home');
  const { takeCatalogBoard } = require('../lib/catalog-entry');
  const template = markup('home');
  const card = template.match(/<button\b[^>]*wx:for="\{\{productLines\}\}"[^>]*>/)?.[0];
  assert.ok(card);
  assert.match(card, /data-board="\{\{item\.board\}\}"/);
  const cardHandler = card.match(/bindtap="(\w+)"/)?.[1];
  const linkHandler = template.match(/<button\b[^>]*bindtap="(\w+)"[^>]*>\s*全部品类\s*<\/button>/)?.[1];
  assert.equal(typeof page[cardHandler], 'function');
  assert.equal(typeof page[linkHandler], 'function');
  assert.deepEqual(page.data.productLines.map(item => [item.name, item.board]), [
    ['功效护肤', '护肤'], ['锁鲜冻干', '冻干'], ['医疗器械', '二类'], ['外贸定制', '外贸'],
  ]);
  for (const { board } of page.data.productLines) {
    page[cardHandler](tap({ board }));
    assert.equal(switches.at(-1).url, catalogUrl);
    assert.equal(takeCatalogBoard(), board);
    assert.equal(takeCatalogBoard(), '');
  }
  page[linkHandler](tap({}));
  assert.deepEqual(switches.map(entry => entry.url), Array(5).fill(catalogUrl));
  assert.equal(takeCatalogBoard(), '');
});

test('a failed catalog switch clears the board and allows another attempt', () => {
  const { openCatalog, takeCatalogBoard } = require('../lib/catalog-entry');
  const switches = [];
  const platform = { switchTab: options => switches.push(options) };
  openCatalog(platform, '二类');
  switches[0].fail();
  assert.equal(takeCatalogBoard(), '');

  openCatalog(platform, '冻干');
  switches[1].success();
  assert.equal(takeCatalogBoard(), '冻干');
  assert.equal(takeCatalogBoard(), '');
});

test('rapid taps keep the first board while the native catalog switch is in flight', () => {
  const { openCatalog, takeCatalogBoard } = require('../lib/catalog-entry');
  const switches = [];
  const platform = { switchTab: options => switches.push(options) };
  openCatalog(platform, '护肤');
  openCatalog(platform, '冻干');
  assert.equal(takeCatalogBoard(), '护肤');
  assert.equal(switches.length, 1);
  switches[0].success();
  assert.equal(takeCatalogBoard(), '');
});

for (const route of ['cases', 'case']) {
  test(`legacy ${route} switches to home without requesting data`, async t => {
    const { page, requests, switches } = mount(t, route);
    await page.onLoad({ id: '1' });
    await page.onShow?.();
    assert.deepEqual(requests, []);
    assert.deepEqual(switches.map(entry => entry.url), ['/pages/home/index']);
  });
}

test('hot-new reads published home posters and arrows wrap and restart the idle interval', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, requests } = mount(t, 'hot-new', {
    page: 'home',
    body: { poster_asset_urls: ['/api/public/media/1', '/api/public/media/2', '/api/public/media/3'] },
  });
  await page.onLoad();
  t.after(() => page.onUnload());
  await page.onShow();
  assert.deepEqual(requests, ['/api/public/pages/home']);
  assert.equal(page.data.phase, 'ready');
  const load = index => page.onPosterLoad(tap({ src: page.data.posters[index], version: page.data.posterVersion }));
  const controls = markup('hot-new');
  const step = direction => {
    const attributes = [...controls.matchAll(/<button\b([^>]*)>/g)].find(([, attrs]) => attrs.includes(`data-step="{{${direction}}}"`))?.[1];
    assert.ok(attributes);
    const handler = attributes.match(/bindtap="(\w+)"/)?.[1];
    page[handler](tap({ step: direction }));
  };

  load(0);
  load(1);
  t.mock.timers.tick(3000);
  step(-1);
  assert.equal(page.data.current, 2);
  load(2);
  t.mock.timers.tick(1000);
  assert.equal(page.data.current, 2);
  step(1);
  assert.equal(page.data.current, 0);
  t.mock.timers.tick(3999);
  assert.equal(page.data.current, 0);
  t.mock.timers.tick(1);
  assert.equal(page.data.current, 1);
});
