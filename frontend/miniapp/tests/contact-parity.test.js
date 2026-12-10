const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { resolveOrigin } = require('../lib/config');

const directory = resolve(__dirname, '../pages/contact');
const script = resolve(directory, 'index.js');
const markup = readFileSync(resolve(directory, 'index.wxml'), 'utf8');
const origin = resolveOrigin('develop');
const qrPath = '/api/public/media/98';
const qr = origin + qrPath;
const event = dataset => ({ currentTarget: { dataset } });
const published = business_contact => ({ page: 'contact', body: { business_contact } });

function mount(t, response) {
  const requests = [], previews = [], toasts = [];
  const originalPage = global.Page;
  const originalWx = global.wx;
  let page;
  global.Page = definition => {
    page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(patch) { Object.assign(this.data, patch); },
    };
  };
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getStorageSync: () => ({ origin, token: 'Q'.repeat(43), expiresAt: new Date(Date.now() + 60000).toISOString() }),
    request({ url, method, success }) {
      if (url.endsWith('/access/me')) { success({ statusCode: 200, data: { login: 'contact-test' } }); return; }
      requests.push({ url, method });
      const reply = response();
      success(typeof reply === 'number' ? { statusCode: reply, data: {} } : { statusCode: 200, data: reply });
    },
    previewImage(options) { previews.push(options); },
    showToast(options) { toasts.push(options); },
  };
  t.after(() => {
    page.onUnload();
    delete require.cache[script];
    if (originalPage === undefined) delete global.Page;
    else global.Page = originalPage;
    if (originalWx === undefined) delete global.wx;
    else global.wx = originalWx;
  });
  delete require.cache[script];
  require(script);
  return { page, requests, previews, toasts };
}

const services = [
  { title: '配方研发与打样', eyebrow: '研发与共创', headline: '产品想法，变成样品', points: ['专属配方', '快速打样', '功效检测', '优化迭代'] },
  { title: '品牌与包装支持', eyebrow: '品牌与产品', headline: '梳理品牌，提升颜值', points: ['产品规划', '视觉设计', '系列开发', '备案支持'] },
  { title: '专家与品质支持', eyebrow: '专家背书', headline: '医科大学团队，医研共创', points: ['专家站台', '配方研发', '品质把控', '原料定制'] },
];

test('contact shows the three current H5 services with individual points', async t => {
  const { page } = mount(t, () => published({}));
  await page.onLoad();
  assert.deepEqual(page.data.services.map(({ title, eyebrow, headline, points }) => ({ title, eyebrow, headline, points })), services);
  assert.ok(markup.includes('全链路智造'));
  assert.ok(markup.includes('wx:for="{{card.points}}"'), 'service points render as separate items');
});

test('each service button opens its details and closing clears the selection', async t => {
  const { page, requests } = mount(t, () => published({}));
  await page.onLoad();
  const trigger = markup.match(/<button\b[^>]*wx:for="\{\{services\}\}"[^>]*>/)?.[0];
  assert.ok(trigger);
  assert.match(trigger, /data-index="\{\{index\}\}"/);
  const open = trigger.match(/bindtap="(\w+)"/)?.[1];
  const close = markup.match(/<button\b[^>]*bindtap="(\w+)"[^>]*aria-label="关闭弹层"/)?.[1];
  assert.ok(markup.includes('wx:if="{{selectedCard}}"'), 'the overlay depends on the selected service');
  assert.ok(markup.includes('data="{{card: selectedCard}}"'), 'the dialog renders the selected service details');
  assert.equal(page.data.selectedCard, null);
  for (const [index, service] of services.entries()) {
    page[open](event({ index }));
    const { title, eyebrow, headline, points } = page.data.selectedCard;
    assert.deepEqual({ title, eyebrow, headline, points }, service);
    page[close]();
    assert.equal(page.data.selectedCard, null);
  }
  page[open](event({ index: services.length }));
  assert.equal(page.data.selectedCard, null);
  assert.equal(requests.length, 1);
});

test('published QR shows two current H5 lines and uses native preview', async t => {
  const { page, requests, previews } = mount(t, () => published({ qr_asset_url: qrPath }));
  await page.onLoad();
  await page.onShow();
  assert.deepEqual(requests, [{ url: `${origin}/api/public/pages/contact`, method: 'GET' }]);
  assert.equal(page.data.phase, 'ready');
  assert.deepEqual(page.data.contact, { qr, hasText: false });
  assert.ok(markup.includes('欢迎咨询'));
  assert.deepEqual([...markup.matchAll(/<view class="contact-point">([^<{]+)<\/view>/g)].map(match => match[1]),
    ['扫码关注公众号', '解锁更多新品资讯']);
  const trigger = markup.match(/<button\b[^>]*aria-label="预览商务联系二维码"[^>]*>/)?.[0];
  assert.ok(trigger);
  assert.match(trigger, /wx:if="\{\{contact\.qr && !qrFailed\}\}"/);
  const preview = trigger.match(/bindtap="(\w+)"/)?.[1];
  page[preview]();
  assert.equal(previews.length, 0, 'never preview a bare protected URL');
  const local = 'wxfile://qr-test';
  page.onQrReady({ detail: { source: qr, path: local } });
  page[preview]();
  assert.deepEqual(previews.map(({ current, urls }) => ({ current, urls })), [{ current: local, urls: [local] }]);
});

for (const [field, value] of Object.entries({ wechat_id: 'public-account', phone: '020-12345678', email: 'contact@example.test' })) {
  test(`published ${field} alone enables the text fallback`, async t => {
    const { page, previews } = mount(t, () => published({ [field]: value }));
    await page.onLoad();
    assert.equal(page.data.phase, 'ready');
    assert.deepEqual(page.data.contact, { qr: '', hasText: true });
    assert.ok(markup.includes('企业微信'));
    assert.ok(markup.includes('商务合作对接'));
    assert.ok(markup.includes('wx:elif="{{contact.hasText}}" class="business-description">欢迎沟通配方方案与样品寄送'));
    page.previewQr();
    assert.equal(previews.length, 0);
  });
}

test('empty publication shows the H5 empty fallback and cannot preview', async t => {
  const { page, previews } = mount(t, () => published({}));
  await page.onLoad();
  assert.equal(page.data.phase, 'empty');
  assert.deepEqual(page.data.contact, { qr: '', hasText: false });
  assert.ok(markup.includes('wx:if="{{phase === \'ready\' || phase === \'empty\'}}" class="business-card"'));
  assert.ok(markup.includes('暂无已发布的联系方式'));
  page.previewQr();
  assert.equal(previews.length, 0);
});

test('a QR outside the canonical public media route is absent', async t => {
  const { page, previews } = mount(t, () => published({ qr_asset_url: `https://elsewhere.example.test${qrPath}` }));
  await page.onLoad();
  assert.equal(page.data.phase, 'empty');
  assert.equal(page.data.contact.qr, '');
  page.previewQr();
  assert.equal(previews.length, 0);
});

test('QR image failure blocks preview until revalidation and ignores superseded images', async t => {
  let path = qrPath;
  const { page, previews } = mount(t, () => published({ qr_asset_url: path, email: 'contact@example.test' }));
  await page.onLoad();
  await page.onShow();
  path = '/api/public/media/99';
  await page.onShow();
  const current = origin + path;
  const image = markup.match(/<access-image\b[^>]*data-src="\{\{contact\.qr\}\}"[^>]*>/)?.[0];
  assert.ok(image);
  const onError = image.match(/binderror="(\w+)"/)?.[1];
  page[onError](event({ src: qr }));
  assert.equal(page.data.qrFailed, false);
  page[onError](event({ src: current }));
  assert.equal(page.data.qrFailed, true);
  assert.ok(markup.includes('二维码加载失败'));
  page.previewQr();
  assert.equal(previews.length, 0);
  await page.onShow();
  assert.equal(page.data.qrFailed, false);
  const local = 'wxfile://qr-current';
  page.onQrReady({ detail: { source: current, path: local } });
  page.previewQr();
  assert.deepEqual(previews.map(preview => preview.current), [local]);
});

test('visible QR retry loads the current publication and clears a withdrawn QR', async t => {
  let path = qrPath;
  const {page, requests, previews} = mount(t, () => published({qr_asset_url:path}));
  await page.onLoad();
  page.onQrError(event({src:qr}));
  assert.equal(page.data.phase, 'ready');
  assert.equal(page.data.qrFailed, true);
  const failure = markup.match(/<view\b[^>]*wx:if="\{\{qrFailed\}\}"[^>]*>([\s\S]*?)<\/view>/)?.[1];
  assert.match(failure, /二维码加载失败/);
  const retry = failure.match(/<button\b[^>]*\bbindtap="(\w+)"[^>]*>\s*重试\s*<\/button>/)?.[1];
  assert.ok(retry, 'the visible QR failure branch must offer retry');

  path = '/api/public/media/99';
  await page[retry]();
  const current = origin + path;
  assert.equal(page.data.phase, 'ready');
  assert.equal(page.data.qrFailed, false);
  const local = 'wxfile://qr-current';
  page.onQrReady({ detail: { source: current, path: local } });
  page.previewQr();
  assert.deepEqual(previews.map(preview => preview.current), [local]);

  page.onQrError(event({src:current}));
  path = '';
  await page[retry]();
  assert.equal(page.data.phase, 'empty');
  assert.equal(page.data.contact.qr, '');
  assert.equal(page.data.qrFailed, false);
  assert.deepEqual(requests, Array(3).fill({url:`${origin}/api/public/pages/contact`,method:'GET'}));
});

test('native preview reports failures and ignores cancellation', async t => {
  const { page, previews, toasts } = mount(t, () => published({ qr_asset_url: qrPath }));
  await page.onLoad();
  page.onQrReady({ detail: { source: qr, path: 'wxfile://qr-current' } });
  page.previewQr();
  previews[0].fail({ errMsg: 'previewImage:fail cancel' });
  assert.deepEqual(toasts, []);
  page.previewQr();
  previews[1].fail({ errMsg: 'previewImage:fail unavailable' });
  assert.deepEqual(toasts, [{ title: '二维码预览失败，请稍后重试', icon: 'none' }]);
});

test('unavailable publication can be retried from the error state', async t => {
  let reply = 404;
  const { page, requests } = mount(t, () => reply);
  const opening = page.onLoad();
  assert.equal(page.data.phase, 'loading');
  await opening;
  assert.equal(page.data.phase, 'error');
  assert.equal(requests.length, 1);
  assert.ok(markup.includes('商务联系方式加载失败'));
  reply = published({ phone: '020-12345678' });
  await page.retry();
  assert.equal(page.data.phase, 'ready');
  assert.equal(requests.length, 2);
});

test('Contact places logout after its content and outside the service dialog', () => {
  const screen = markup.split('<view wx:if="{{selectedCard}}"', 1)[0].trimEnd();
  assert.match(screen, /<\/view>\s*<button\b[^>]*bindtap="onVisitorLogout"[^>]*>退出登录<\/button>\s*<\/view>$/);
});

test('Contact centers the logout button horizontally', () => {
  const styles = readFileSync(resolve(directory, 'index.wxss'), 'utf8');
  assert.ok(/\.contact-screen\s*>\s*\.visitor-exit\s*\{[^}]*\bmargin:\s*20rpx\s+auto\s+0;/.test(styles),
    'both horizontal margins should be auto on the Contact page');
});

test('Contact only exposes service, QR and visitor account actions', () => {
  const buttons = [...markup.matchAll(/<button\b[^>]*\bbindtap="(\w+)"[^>]*>/g)].map(match => match[1]);
  assert.deepEqual(new Set(buttons), new Set(['openService', 'previewQr', 'retry', 'closeDialog', 'onVisitorLogout', 'onVisitorRetry']));
  assert.equal(/预约配方师|合作咨询|查看联系方式|复制|拨打|tel:|mailto:/.test(markup), false);
});
