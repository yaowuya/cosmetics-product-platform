const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const root = resolve(__dirname,'..');
const read = file => readFileSync(resolve(root,file),'utf8');
const json = file => JSON.parse(read(file));

test('native tabs ship local PNG icons for both selection states', () => {
  const signature = Buffer.from([137,80,78,71,13,10,26,10]);
  for (const { text, iconPath, selectedIconPath } of json('app.json').tabBar.list) {
    assert.match(iconPath || '', /^assets\/tab-bar\/.+\.png$/, text);
    assert.match(selectedIconPath || '', /^assets\/tab-bar\/.+\.png$/, text);
    assert.notEqual(iconPath,selectedIconPath,text);
    for (const path of [iconPath, selectedIconPath]) {
      const image = readFileSync(resolve(root,path));
      assert.deepEqual(image.subarray(0,8),signature,path);
      assert.ok(image.length <= 40 * 1024,path);
    }
  }
});

test('product details eagerly display the cover and lazily load each original gallery image', () => {
  const template = read('pages/product/index.wxml');
  const cover = template.match(/<access-image\b[^>]+source="\{\{detail\.image\}\}"[^>]*>/)?.[0] || '';
  const longImage = template.match(/<access-image\b[^>]+source="\{\{item\}\}"[^>]*>/)?.[0] || '';
  assert.ok(cover);
  assert.doesNotMatch(cover,/\blazy-load\b/);
  assert.match(template,/wx:for="\{\{detail\.gallery\}\}"/);
  assert.match(longImage,/\blazy="\{\{true\}\}"/);
  assert.match(longImage,/\bmode="widthFix"/);
});

test('local and original images are not forced through the webp decoder', () => {
  const markup = read('components/access-image/index.wxml');
  assert.match(markup, /webp="\{\{webp\}\}"/);
  const { imageUsesWebp } = require(resolve(root, 'lib/image-format.js'));
  const origin = 'https://reader.example.cn';
  assert.equal(imageUsesWebp('/assets/catalog/droplets.png'), false);
  assert.equal(imageUsesWebp(`${origin}/api/public/media/9`), false);
  assert.equal(imageUsesWebp(`${origin}/api/public/media/9/thumbnail`), true);
  assert.equal(imageUsesWebp(`${origin}/api/public/media/9/catalog-thumbnail`), true);
  assert.equal(imageUsesWebp(`${origin}/api/public/media/9/display-thumbnail`), true);
  assert.equal(imageUsesWebp(`${origin}/api/public/media/9/thumbnail/extra`), false);
});

test('catalog renders both directory image variants as white square contain', () => {
  const template = read('pages/catalog/index.wxml');
  for (const source of ['thumbnail','image']) {
    const binding = `source="{{item.${source}}}"`;
    const image = template.match(/<access-image\b[^>]+class="product-thumb"[^>]*>/g)?.find(tag => tag.includes(binding)) || '';
    assert.match(image,/\bmode="aspectFit"/);
  }
  assert.match(read('pages/catalog/index.wxss'),/access-image\.product-thumb\s*\{[^}]*background:\s*#fff\b/);
});

test('project registers the public native pages and four tabs without a login screen', () => {
  const config = json('project.config.example.json');
  assert.equal(config.appid,'touristappid');
  assert.equal(config.compileType,'miniprogram');
  assert.equal(config.miniprogramRoot,'./');
  assert.equal(config.setting.urlCheck,true);
  assert.equal(config.setting.minified,true);
  assert.deepEqual(Object.keys(json('package.json').dependencies || {}),[]);
  const app = json('app.json');
  assert.equal(app.lazyCodeLoading,'requiredComponents');
  assert.deepEqual(app.tabBar.list.map(item=>item.text),['首页','热门新品','产品目录','联系我们']);
  assert.deepEqual(app.tabBar.list.map(item=>item.pagePath),['home','hot-new','catalog','contact'].map(name=>`pages/${name}/index`));
  assert.deepEqual(app.pages.map(route=>route.split('/')[1]),['home','hot-new','catalog','product','cases','case','contact','agreement','privacy']);
  for (const route of app.pages) {
    assert.equal(existsSync(resolve(root,`${route}.js`)),true,route);
    assert.equal(existsSync(resolve(root,`${route}.wxss`)),true,route);
    assert.ok(json(`${route}.json`).navigationBarTitleText,route);
    const wxml = read(`${route}.wxml`);
    assert.doesNotMatch(wxml,/<web-view\b/);
    assert.doesNotMatch(wxml,/visitorLoaded|visitorReady|visitorMessage|onVisitor(?:Retry|Logout)/);
    let registered;
    const savedPage = global.Page;
    global.Page = definition => { registered = definition; };
    try { require(resolve(root,`${route}.js`)); } finally {
      delete require.cache[resolve(root,`${route}.js`)];
      if (savedPage === undefined) delete global.Page;
      else global.Page = savedPage;
    }
    assert.ok(registered,route);
    for (const [,handler] of wxml.matchAll(/\b(?:bind|catch):?[a-z]+="([\w]+)"/g)) {
      assert.equal(typeof registered[handler],'function',`${route}: ${handler}`);
    }
  }
});
