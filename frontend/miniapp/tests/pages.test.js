const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const id = '9007199254740999';
const origin = require('../lib/config').resolveOrigin('develop');
const token = 'a'.repeat(43);
const expiry = () => new Date(Date.now() + 3600_000).toISOString();
const pendingTick = () => new Promise(resolve => setImmediate(resolve));
const visitorState = () => ({ id: '1', login: '13000000000', expires_at: expiry() });
const response = (page, ids, total = ids.length) => ({ page, page_size:20, total, items:ids.map(value => ({id:value,body:{name:`产品${value}`,brand_name:`案例${value}`}})) });
const event = dataset => ({ currentTarget:{dataset} });

function harness(route, decide, { signedIn = true, verify = visitorState, ...overrides } = {}) {
  const calls = [], actions = [], requests = [];
  let saved = signedIn ? { token, origin, expiresAt: expiry() } : undefined;
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram:{envVersion:'develop'} }),
    getStorageSync: () => saved,
    setStorageSync: (_, session) => { saved = session; },
    removeStorageSync: () => { saved = undefined; },
    request(options) {
      const url = new URL(options.url);
      const checking = url.pathname === '/api/public/access/me';
      requests.push(options);
      if (!url.pathname.startsWith('/api/public/access/')) calls.push(url);
      Promise.resolve().then(() => checking ? verify() : decide(url, options)).then(result => {
        if (result instanceof Error) options.fail();
        else if (typeof result === 'number') options.success({statusCode:result,data:{}});
        else if (result?.statusCode) options.success(result);
        else options.success({statusCode:200,data:result});
      },() => options.fail());
    },
    reLaunch: options => actions.push(['reLaunch',options.url]),
    redirectTo: options => actions.push(['redirectTo',options.url]),
    navigateTo: options => actions.push(['navigateTo',options.url]),
    navigateBack: options => { actions.push(['navigateBack',options.delta]); options.fail(); },
    switchTab: options => actions.push(['switchTab',options.url]),
    pageScrollTo: () => {}, stopPullDownRefresh: () => {},
    setClipboardData: options => { actions.push(['clipboard',options.data]); options.fail(); },
    showToast: options => actions.push(['toast',options.title]),
    makePhoneCall: options => actions.push(['phone',options.phoneNumber]),
    previewImage: options => actions.push(['preview',options.current]),
    ...overrides,
  };
  let page;
  global.Page = definition => {
    page = {...definition,data:structuredClone(definition.data),setData(patch,after) {
      // Support mini-program data-path patches without depending on the WXML runtime.
      for (const [key,value] of Object.entries(patch)) {
        const segments = key.replace(/\[(\d+)\]/g,'.$1').split('.');
        let target = this.data;
        for (const part of segments.slice(0,-1)) target = target[part];
        target[segments.at(-1)] = value;
      }
      if (after) after();
    }};
  };
  const script = resolve(__dirname,'../pages',route,'index.js');
  delete require.cache[script];
  require(script);
  return { page, calls, actions, requests, saved: () => saved };
}

function loginTarget(actions) {
  assert.equal(actions[0]?.[0], 'reLaunch');
  const url = new URL(actions[0][1], origin);
  assert.equal(url.pathname, '/pages/login/index');
  return url.searchParams.get('next');
}

test('each original entry denies unsigned content reads and retains its own safe return route', async () => {
  const routes = ['home', 'catalog', 'cases', 'contact', 'product', 'case'];
  for (const route of routes) {
    const { page, requests, actions } = harness(route, () => 404, { signedIn: false });
    await page.onLoad({ id });
    await page.onShow?.();
    page.onUnload();
    assert.equal(requests.length, 0, route);
    assert.equal(loginTarget(actions), `/pages/${route}/index${['product','case'].includes(route) ? `?id=${id}` : ''}`);
    assert.equal(actions.length, 1, 'only one login navigation');
  }
});

test('case pull-down ends without reading content until the visitor check opens', async () => {
  let verification = Promise.withResolvers();
  let stopped = 0;
  const { page, calls } = harness('cases', url => url.pathname.endsWith('/pages/cases')
    ? { page: 'cases', body: {} } : response(1, []), {
    verify: () => verification.promise, stopPullDownRefresh: () => { stopped++; },
  });
  try {
    const initial = page.onLoad();
    await page.onPullDownRefresh();
    assert.equal(stopped, 1);
    assert.equal(calls.length, 0);
    verification.resolve(visitorState());
    await initial;
    await page.onShow();
    const initialCalls = calls.length;
    assert.ok(initialCalls > 0);

    page.onHide();
    verification = Promise.withResolvers();
    const resumed = page.onShow();
    await page.onPullDownRefresh();
    assert.equal(stopped, 2);
    assert.equal(calls.length, initialCalls);
    verification.resolve(visitorState());
    await resumed;
  } finally {
    verification.resolve(401);
    page.onUnload();
  }
});

test('a denied case recheck clears the session and drops the pending case response', async () => {
  let denied = false, finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const { page, actions, requests, saved } = harness('case', () => pending, { verify: () => denied ? 401 : visitorState() });
  const loading = page.onLoad({ id });
  page.onShow?.();
  await pendingTick();
  assert.equal(requests.filter(req => req.url.endsWith(`/cases/${id}`)).length, 1);
  denied = true;
  await page.onShow?.();
  finish({ id, body: { brand_name: '示例案例' } });
  await loading;
  assert.equal(page.data.detail, null);
  assert.equal(saved(), undefined);
  assert.equal(loginTarget(actions), `/pages/case/index?id=${id}`);
  assert.equal(requests.filter(req => req.url.endsWith(`/cases/${id}`)).length, 1);
  page.onUnload();
});

test('repeated logout while revocation is pending sends one request and resets contact data', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const { page, requests, actions } = harness('contact', url => url.pathname.endsWith('/logout') ? pending
    : { page: 'contact', body: { business_contact: { email: 'fixture@example.test' } } });
  await page.onLoad();
  assert.equal(typeof page.onVisitorLogout, 'function');
  const first = page.onVisitorLogout();
  const second = page.onVisitorLogout();
  await pendingTick();
  assert.equal(requests.filter(req => req.url.endsWith('/logout')).length, 1);
  finish(204);
  await Promise.all([first, second]);
  assert.equal(page.data.contact.email, '');
  assert.equal(loginTarget(actions), '/pages/contact/index');
  page.onUnload();
});

function enterFixtureCredentials(login) {
  login.inputLogin({ detail: { value: ' 13000000000 ' } });
  login.inputPassword({ detail: { value: '00-1234' } });
}

test('opening the login page directly clears a cold expired session without signing in', () => {
  let stored = { token, origin, expiresAt: new Date(Date.now() - 60_000).toISOString() };
  const { page, requests } = harness('login', () => assert.fail('unexpected login request'), {
    getStorageSync: () => stored,
    removeStorageSync: () => { stored = undefined; },
  });
  page.onLoad();
  assert.equal(stored, undefined);
  assert.equal(requests.length, 0);
  page.onUnload();
});

test('native login sends JSON with a leading zero and restores a real tab or the original case share', async () => {
  const destinations = [
    ['/pages/cases/index', ['switchTab', '/pages/cases/index']],
    [`/pages/case/index?id=${id}`, ['redirectTo', `/pages/case/index?id=${id}`]],
    ['/pages/case/index?id=9223372036854775808', ['switchTab', '/pages/home/index']],
    ['/pages/hot-new/index', ['switchTab', '/pages/home/index']],
    ['https://other.example.test/return', ['switchTab', '/pages/home/index']],
  ];
  for (const [next, destination] of destinations) {
    const { page, actions, requests, saved } = harness('login', () => ({ ...visitorState(), access_token: token }), { signedIn: false });
    page.onLoad({ next: encodeURIComponent(next) });
    enterFixtureCredentials(page);
    await page.submit();
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request.url, `${origin}/api/public/access/login`);
    assert.equal(request.method, 'POST');
    assert.equal(request.header.Authorization, undefined);
    assert.equal(request.header['Content-Type'], 'application/json');
    assert.ok(request.data.login === '13000000000' && request.data.password === '001234' && request.data.client === 'miniapp');
    assert.ok(saved()?.token === token && !Object.hasOwn(saved(), 'password'));
    assert.equal(page.data.password, '');
    assert.deepEqual(actions, [destination]);
    page.onUnload();
  }
});

test('login shows a rate-limit delay and clears the entered PIN without saving a session', async () => {
  const { page, actions, requests, saved } = harness('login', () => ({ statusCode: 429, header: { 'Retry-After': '17' }, data: {} }), { signedIn: false });
  page.onLoad();
  await page.submit();
  assert.equal(requests.length, 0);
  enterFixtureCredentials(page);
  await page.submit();
  assert.match(page.data.message, /17 秒/);
  assert.equal(page.data.password, '');
  assert.equal(saved(), undefined);
  assert.deepEqual(actions, []);
  page.onUnload();
});

test('a late successful login does not persist a session after its page unloads', async () => {
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const { page, actions, requests, saved } = harness('login', () => response, { signedIn: false });
  page.onLoad();
  enterFixtureCredentials(page);
  const signIn = page.submit();
  await pendingTick();
  assert.equal(requests.length, 1);
  page.onUnload();
  finish({ ...visitorState(), access_token: token });
  await signIn;
  assert.equal(saved(), undefined);
  assert.deepEqual(actions, []);
});

test('a temporary access-check failure conceals mounted content until retry without revoking it', async () => {
  let offline = false;
  const { page, calls, actions, saved } = harness('contact', () => ({ page: 'contact', body: { business_contact: { email: 'fixture@example.test' } } }),
    { verify: () => offline ? 503 : visitorState() });
  await page.onLoad();
  await page.onShow();
  page.onHide();
  offline = true;
  await page.onShow();
  assert.equal(page.data.visitorLoaded, true);
  assert.equal(page.data.visitorReady, false);
  assert.ok(page.data.visitorMessage);
  assert.equal(calls.length, 1);
  assert.ok(saved());
  assert.deepEqual(actions, []);
  offline = false;
  await page.onVisitorRetry();
  assert.equal(page.data.visitorReady, true);
  assert.equal(page.data.contact.email, 'fixture@example.test');
  page.onUnload();
});

function directory(url) {
  if (url.pathname.endsWith('/pages/catalog')) return {page:'catalog',body:{slogan_top:'精选'}};
  if (url.pathname.endsWith('/catalog')) return { nodes:[
    {id:'1',parent_id:null,level:'board',name:'护肤'}, {id:'2',parent_id:'1',level:'category',name:'霜'},
    {id:'3',parent_id:'2',level:'subcategory',name:'面霜'}, {id:'4',parent_id:null,level:'board',name:'身体'},
  ], counts:{'1':21,'2':21,'3':2,'4':1} };
  const page = Number(url.searchParams.get('page'));
  if (url.searchParams.get('board_id') === '4') return response(page,['44']);
  return response(page,page === 1 ? Array.from({length:20},(_,i)=>String(100+i)) : [id],21);
}

test('catalog keeps appended rows and scroll on tab-detail return and board round-trip', async () => {
  const { page,calls,actions } = harness('catalog',directory);
  await page.onLoad();
  assert.equal(page.data.category,'2');
  assert.equal(page.data.count,21);
  await page.onLoadMore();
  assert.equal(page.data.items.length,21);
  page.onRightScroll({detail:{scrollTop:470}});
  page.onOpenProduct(event({id}));
  assert.deepEqual(actions.at(-1),['navigateTo',`/pages/product/index?id=${id}`]);
  const before = calls.length;
  if (page.onShow) page.onShow();
  assert.equal(calls.length,before);
  await page.onBoard(event({id:'4'}));
  await page.onBoard(event({id:'1'}));
  assert.equal(calls.length,before+1);
  assert.equal(page.data.items.length,21);
  assert.equal(page.data.rightTop,470);
  await page.onFine(event({id:'3'}));
  assert.equal(calls.at(-1).searchParams.get('node_id'),'3');
  await page.onSearch({detail:{value:' 晚霜 '}});
  assert.equal(calls.at(-1).searchParams.get('node_id'),null);
  assert.equal(calls.at(-1).searchParams.get('q'),'晚霜');
  page.onUnload();
});

test('medical and export boards retain the square image, product name and supplied short benefit', async t => {
  const cards = [
    { board:'51', boardName:'二类', id:'81', template:'medical', name:'示例敷料', short:'示例护理功效', image:'/api/public/media/91' },
    { board:'52', boardName:'外贸', id:'82', template:'export', name:'示例洁面乳', short:'示例清洁功效', image:'/api/public/media/92' },
  ];
  const { page } = harness('catalog', url => {
    if (url.pathname.endsWith('/pages/catalog')) return {page:'catalog',body:{}};
    if (url.pathname.endsWith('/catalog')) return {
      nodes:cards.map(({board,boardName}) => ({id:board,parent_id:null,level:'board',name:boardName})), counts:{'51':1,'52':1},
    };
    const card = cards.find(({board}) => board === url.searchParams.get('board_id'));
    return {...response(1,[card.id]),items:[{id:card.id,body:{
      product_template:card.template,name:card.name,short_benefit:card.short,catalog_image_url:card.image,
    }}]};
  });
  t.after(() => page.onUnload());
  await page.onLoad();
  for (const card of cards) {
    await page.onBoard(event({id:card.board}));
    assert.equal(page.data.board,card.board);
    assert.equal(page.data.items.length,1);
    const { id,name,short,image } = page.data.items[0];
    assert.deepEqual({id,name,short,image},{id:card.id,name:card.name,short:card.short,image:card.image});
  }
});

test('catalog keeps mounted cards on tab return and removes unpublished results after revalidating', async () => {
  let published = true;
  const { page } = harness('catalog', url => {
    if (url.pathname.endsWith('/pages/catalog')) return {page:'catalog',body:{
      cover_asset_url:'/api/public/media/61', cover_thumbnail_url:'/api/public/media/61/display-thumbnail',
    }};
    if (!url.pathname.endsWith('/products')) return directory(url);
    return { ...response(1,published ? [id] : []), items: published ? [{ id, body: {
      name: '产品', catalog_thumbnail_url: '/api/public/media/62/catalog-thumbnail',
    } }] : [] };
  });
  await page.onLoad();
  await page.onShow?.();
  const cover = page.data.cover;
  assert.equal(cover.image,'/api/public/media/61/display-thumbnail');
  page.onRightScroll({detail:{scrollTop:470}});
  const cards = page.data.items;
  await page.onShow?.();
  assert.equal(page.data.items,cards);
  assert.equal(page.data.cover,cover);
  assert.equal(page.currentView().right,470);

  page.onCoverError(event({src:cover.image}));
  page.onImageError(event({id,src:cards[0].thumbnail,version:cards[0].imageVersion}));
  assert.equal(page.data.failedThumbnails[id],cards[0].thumbnail);
  await page.onShow();
  assert.equal(page.data.items,cards);
  assert.equal(page.data.coverFailed,false);
  assert.equal(page.data.failedThumbnails[id],undefined);

  published = false;
  const refreshing = page.onShow?.();
  assert.equal(page.data.items,cards);
  assert.equal(page.data.configPhase,'ready');
  await refreshing;
  assert.deepEqual(page.data.items,[]);
  assert.equal(page.data.phase,'empty');
  page.onUnload();
});

test('catalog treats whitespace as category browsing while retaining the text being typed', async () => {
  const { page,calls } = harness('catalog',directory);
  await page.onLoad();
  await page.onFine(event({id:'3'}));
  await page.onSearch({detail:{value:' 晚霜 '}});
  assert.equal(page.data.searchActive,true);
  await page.onSearch({detail:{value:' \u3000'}});
  assert.equal(page.data.q,' \u3000');
  assert.equal(page.data.searchActive,false);
  assert.equal(calls.at(-1).searchParams.get('node_id'),'3');
  assert.equal(calls.at(-1).searchParams.has('q'),false);
  page.onUnload();
});

test('catalog uses bundled board icons and falls back when the current upload fails', async () => {
  let uploaded = '/api/public/media/61';
  const names = ['护肤','冻干','二类','洗护','外贸','其他'];
  const { page } = harness('catalog', url => {
    if (!url.pathname.endsWith('/catalog') || url.pathname.endsWith('/pages/catalog')) return directory(url);
    return { nodes:names.map((name,index) => ({
      id:String(index+1), parent_id:null, level:'board', name, icon_url:index === 0 ? uploaded : '',
    })), counts:{} };
  });
  await page.onLoad();
  const oldUpload = uploaded;
  assert.equal(page.data.boards[0].displayIcon,oldUpload);
  assert.deepEqual(page.data.boards.slice(1).map(board => board.displayIcon),
    ['snowflake','shield','bubbles','globe','briefcase'].map(name => `/assets/catalog/${name}.png`));

  uploaded = '/api/public/media/62';
  await page.onRefresh();
  const currentUpload = uploaded;
  page.onBoardIconError(event({id:'1',src:oldUpload}));
  assert.equal(page.data.boards[0].displayIcon,currentUpload);
  page.onBoardIconError(event({id:'1',src:currentUpload}));
  assert.equal(page.data.boards[0].displayIcon,'/assets/catalog/droplets.png');
  assert.equal(page.data.boards[0].icon,currentUpload);
  page.onUnload();
});

test('catalog ignores media errors from a previous published image', async () => {
  let media = '1';
  const { page } = harness('catalog', url => {
    if (url.pathname.endsWith('/pages/catalog')) return {page:'catalog',body:{cover_asset_url:`/api/public/media/${media}`}};
    if (url.pathname.endsWith('/catalog')) return directory(url);
    return {items:[{id,body:{name:'面霜',catalog_image_url:`/api/public/media/1${media}`}}],total:1,page:1,page_size:20};
  });
  await page.onLoad();
  const stale = page.data.cover.image;
  const staleImage = page.data.items[0].image;
  const staleVersion = page.data.imageVersion;
  media = '2';
  await page.onRefresh();
  page.onCoverError(event({src:stale}));
  page.onImageError(event({id,src:staleImage,version:staleVersion}));
  assert.equal(page.data.coverFailed,false);
  assert.equal(page.data.broken[id],undefined);
  const current = page.data.cover.image;
  const currentImage = page.data.items[0].image;
  page.onCoverError(event({src:current}));
  page.onImageError(event({id,src:currentImage,version:page.data.imageVersion}));
  assert.equal(page.data.coverFailed,true);
  assert.equal(page.data.broken[id],currentImage);
  page.onUnload();
});

test('catalog falls back from a thumbnail only to its independent square original', async () => {
  const originalPath = '/api/public/media/62';
  const thumbnailPath = `${originalPath}/thumbnail`;
  const wideCover = '/api/public/media/63';
  const generatedPath = `${wideCover}/catalog-thumbnail`;
  const { page } = harness('catalog', url => {
    if (url.pathname.endsWith('/catalog')) return directory(url);
    return { ...response(1,[id,'72','73','74','75','76']), items:[
      {id,body:{name:'面霜',cover_asset_url:originalPath,thumbnail_asset_url:originalPath,catalog_image_url:originalPath,cover_thumbnail_url:thumbnailPath,catalog_thumbnail_url:generatedPath}},
      {id:'72',body:{name:'面膜',cover_asset_url:wideCover,thumbnail_asset_url:wideCover,cover_thumbnail_url:`${wideCover}/thumbnail`}},
      {id:'73',body:{name:'乳液',cover_asset_url:wideCover,thumbnail_asset_url:originalPath,cover_thumbnail_url:`${wideCover}/thumbnail`}},
      {id:'74',body:{name:'精华',cover_asset_url:wideCover,catalog_image_url:originalPath,cover_thumbnail_url:`${wideCover}/thumbnail`}},
      {id:'75',body:{name:'洁面',cover_asset_url:wideCover,thumbnail_asset_url:wideCover,catalog_image_url:`https://untrusted.example.cn${wideCover}`,cover_thumbnail_url:`${wideCover}/thumbnail`}},
      {id:'76',body:{name:'旧商品',cover_asset_url:wideCover,thumbnail_asset_url:wideCover,catalog_thumbnail_url:generatedPath}},
    ] };
  });
  await page.onLoad();
  assert.deepEqual(page.data.items.map(({image,thumbnail}) => ({image,thumbnail})), [
    {image:originalPath,thumbnail:thumbnailPath},
    {image:'',thumbnail:''},
    {image:originalPath,thumbnail:''},
    {image:originalPath,thumbnail:''},
    {image:'',thumbnail:''},
    {image:'',thumbnail:generatedPath},
  ]);

  const firstVersion = page.data.imageVersion;
  const firstNodeKey = page.data.items[0].imageKey;
  assert.equal(page.data.items[0].imageVersion,firstVersion);
  const oldThumbnailError = event({id,src:thumbnailPath,version:firstVersion});
  await page.onFine(event({id:'3'}));
  assert.notEqual(page.data.imageVersion,firstVersion);
  assert.notEqual(page.data.items[0].imageKey,firstNodeKey);
  assert.equal(page.data.items[0].imageVersion,page.data.imageVersion);
  page.onImageError(oldThumbnailError);
  assert.equal(page.data.failedThumbnails[id],undefined);

  const currentVersion = page.data.imageVersion;
  page.onImageError(event({id:'76',src:generatedPath,version:currentVersion}));
  assert.equal(page.data.failedThumbnails['76'],generatedPath);
  assert.equal(page.data.items.find(item => item.id === '76').image,'');
  const thumbnailError = event({id,src:thumbnailPath,version:currentVersion});
  page.onImageError(thumbnailError);
  assert.equal(page.data.failedThumbnails[id],thumbnailPath);
  assert.equal(page.data.broken[id],undefined);
  page.onImageError(event({id,src:wideCover,version:currentVersion}));
  assert.equal(page.data.broken[id],undefined);
  page.onImageError(event({id,src:originalPath,version:currentVersion}));
  assert.equal(page.data.broken[id],originalPath);
  page.onImageError(thumbnailError);
  assert.equal(page.data.broken[id],originalPath);

  await page.onRefresh();
  page.onImageError(thumbnailError);
  assert.equal(page.data.failedThumbnails[id],undefined);
  assert.equal(page.data.broken[id],undefined);
  page.onUnload();
});

test('product re-reads the current publication and never substitutes the previous detail for 404', async () => {
  let live = true;
  const originalCover = '/api/public/media/62';
  const { page,calls,actions } = harness('product', () => live ? {id,body:{
    name:'面霜',formula_no:'A-44',cover_asset_url:originalCover,cover_thumbnail_url:`${originalCover}/thumbnail`,
  }} : 404);
  await page.onLoad({id});
  assert.equal(page.data.detail.formula,'A-44');
  assert.equal(page.data.detail.image,originalCover);
  page.onCopyFormula();
  assert.equal(page.data.fallback,'A-44');
  live = false;
  await page.onRetry();
  assert.equal(page.data.phase,'missing');
  assert.equal(page.data.detail,null);
  assert.equal(calls.length,2);
  page.onBack();
  assert.deepEqual(actions.at(-1),['switchTab','/pages/catalog/index']);
  page.onUnload();
});

test('the twentieth gallery original can fail independently and reset on retry', async () => {
  const urls = Array.from({length:20}, (_, index) => `/api/public/media/${67 + index}`);
  const { page } = harness('product', () => ({id,body:{
    cover_asset_url:'/api/public/media/66',detail_asset_urls:urls,
  }}));
  await page.onLoad({id});
  assert.deepEqual(page.data.detail.gallery,urls);
  const lastImage = urls[19];
  const error = event({src:lastImage,version:page.data.galleryVersion});
  page.onLongError(error);
  assert.deepEqual(page.data.failedGallery,{[lastImage]:true});
  assert.equal(page.data.coverFailed,false);
  await page.onRetry();
  page.onLongError(error);
  assert.deepEqual(page.data.failedGallery,{});
  assert.deepEqual(page.data.detail.gallery,urls);
  page.onUnload();
});

test('cases request current tags, append in order, and retain tab state when opening detail', async () => {
  const { page,calls,actions } = harness('cases', url => {
    if (url.pathname.endsWith('/pages/cases')) return { page:'cases', body:{title:'案例集',filters:[{key:'lab',label:'实验室'}]} };
    const number = Number(url.searchParams.get('page'));
    return response(number,number === 1 ? Array.from({length:20},(_,i)=>String(200+i)) : [id],21);
  });
  await page.onLoad();
  await page.onSearch({detail:{value:' \u3000'}});
  assert.equal(page.data.searchActive,false);
  assert.equal(calls.at(-1).searchParams.has('q'),false);
  await page.onSelectTag(event({tag:'lab'}));
  assert.equal(calls.at(-1).searchParams.get('tag'),'lab');
  await page.onSearch({detail:{value:'品牌'}});
  assert.equal(page.data.searchActive,true);
  assert.equal(calls.at(-1).searchParams.get('q'),'品牌');
  await page.onLoadMore();
  assert.equal(page.data.items.length,21);
  assert.equal(page.data.items[0].id,'200');
  page.onOpenCase(event({id}));
  assert.deepEqual(actions.at(-1),['navigateTo',`/pages/case/index?id=${id}`]);
  const before = calls.length;
  if (page.onShow) page.onShow();
  assert.equal(calls.length,before);
  assert.equal(page.data.tag,'lab');
  await page.onClear();
  assert.equal(calls.at(-1).searchParams.get('tag'),null);
  assert.equal(calls.at(-1).searchParams.get('q'),null);
  page.onUnload();
});

test('case cards use their own thumbnails, stay mounted on tab return, and drop withdrawn cases', async () => {
  let published = true;
  const original = '/api/public/media/62';
  const thumbnail = `${original}/display-thumbnail`;
  const { page } = harness('cases', url => {
    if (url.pathname.endsWith('/pages/cases')) return {page:'cases',body:{}};
    const body = {brand_name:'品牌',image_asset_url:original};
    const items = [{id,body:{...body,image_thumbnail_url:thumbnail}},
      {id:'72',body:{...body,image_thumbnail_url:'/api/public/media/63/display-thumbnail'}}];
    const visible = published ? items : items.slice(1);
    return {...response(1,visible.map(item => item.id)),items:visible};
  });
  await page.onLoad();
  await page.onShow();
  const cards = page.data.items;
  assert.deepEqual(cards.map(item => item.image),[thumbnail,original]);
  await page.onShow();
  assert.equal(page.data.items,cards);
  page.onCardImageError(event({id,src:cards[0].image}));
  assert.equal(page.data.brokenImages[id],cards[0].image);
  await page.onShow();
  assert.equal(page.data.items,cards);
  assert.equal(page.data.brokenImages[id],undefined);
  published = false;
  const refreshing = page.onShow();
  assert.equal(page.data.items,cards);
  await refreshing;
  assert.deepEqual(page.data.items.map(item => item.id),['72']);
  page.onUnload();
});

test('case distinguishes retryable connection errors from withdrawn detail', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let outcome = new Error('offline');
  const { page,calls,actions } = harness('case', () => outcome);
  const opening = page.onLoad({id});
  for (let retry = 0; retry < 5; retry++) {
    await new Promise(setImmediate);
    t.mock.timers.tick(1000);
  }
  await opening;
  assert.equal(page.data.phase,'error');
  outcome = 404;
  await page.onRetry();
  assert.equal(page.data.phase,'missing');
  assert.equal(page.data.detail,null);
  await page.onRetry();
  assert.equal(calls.length,7);
  page.onBack();
  assert.deepEqual(actions.at(-1),['switchTab','/pages/cases/index']);
  page.onUnload();
});

test('direct product entry can recover on the fifth retry and stops waiting when unloaded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let remaining = 5;
  const { page, calls } = harness('product', () => remaining-- ? 503 : { id, body: { name: '产品' } });
  const opening = page.onLoad({ id });
  for (let attempt = 1; attempt <= 5; attempt++) {
    await new Promise(setImmediate);
    assert.equal(calls.length, attempt);
    assert.equal(page.data.phase, 'loading');
    t.mock.timers.tick(1000);
  }
  await opening;
  assert.equal(page.data.phase, 'ready');
  assert.equal(calls.length, 6);
  page.onUnload();

  const offline = harness('case', () => new Error('offline'));
  const pending = offline.page.onLoad({ id });
  await new Promise(setImmediate);
  offline.page.onUnload();
  t.mock.timers.tick(10000);
  await pending;
  assert.equal(offline.calls.length, 1);
  assert.equal(offline.page.data.phase, 'loading');
});

test('catalog retries the initial list after metadata succeeds and leaves later paging single-attempt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let listReads = 0;
  const { page } = harness('catalog', url => {
    if (url.pathname.endsWith('/products') && ++listReads !== 2) return new Error('offline');
    return directory(url);
  });
  const opening = page.onLoad();
  await new Promise(setImmediate);
  assert.equal(page.data.configPhase, 'ready');
  assert.equal(page.data.phase, 'loading');
  t.mock.timers.tick(1000);
  await opening;
  assert.equal(page.data.phase, 'ready');
  await page.onLoadMore();
  assert.equal(page.data.phase, 'append-error');
  assert.equal(listReads, 3);
  page.onUnload();
});

test('contact retries a gateway response that does not contain the requested publication', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = [{ message: 'upstream unavailable' }, { page: 'contact', body: {} }];
  const { page, calls } = harness('contact', () => replies.shift());
  const opening = page.onLoad();
  await new Promise(setImmediate);
  assert.equal(page.data.phase, 'loading');
  t.mock.timers.tick(1000);
  await opening;
  assert.equal(page.data.phase, 'empty');
  assert.equal(calls.length, 2);
  page.onUnload();
});

test('home keeps loading until the published page recovers and stops retrying once it opens', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failures = [new Error('offline'), 503, '<html>gateway</html>'];
  const { page, calls } = harness('home', () => failures.length
    ? failures.shift() : { page: 'home', body: { poster_asset_urls: ['/api/public/media/1'] } });
  const opening = page.onLoad();
  await new Promise(setImmediate);
  page.onShow();
  page.onHide();
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 1);
  await page.onShow();
  for (let attempts = 1; attempts <= 3; attempts++) {
    assert.equal(page.data.phase, 'loading');
    t.mock.timers.tick(999);
    assert.equal(calls.length, attempts);
    t.mock.timers.tick(1);
    await new Promise(setImmediate);
  }
  await opening;
  assert.equal(page.data.phase, 'ready');
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 4);
  page.onUnload();
});

test('home offers manual retry after six failed page requests and cancels retries on unload', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = harness('home', () => 503);
  const opening = page.onLoad();
  await new Promise(setImmediate);
  for (let retry = 0; retry < 5; retry++) {
    assert.equal(page.data.phase, 'loading');
    t.mock.timers.tick(1000);
    await new Promise(setImmediate);
  }
  await opening;
  assert.equal(page.data.phase, 'error');
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 6);
  const manual = page.retry();
  await new Promise(setImmediate);
  assert.equal(page.data.phase, 'loading');
  page.onUnload();
  t.mock.timers.tick(10000);
  await manual;
  assert.equal(calls.length, 7);
});

test('home does not retry a missing published page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = harness('home', () => 404);
  await page.onLoad();
  assert.equal(page.data.phase, 'error');
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 1);
  page.onUnload();
});

test('home retries failed poster rounds without reloading page data and ignores old image events', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = harness('home', () => ({page:'home',body:{poster_asset_urls:['/api/public/media/1']}}));
  await page.onLoad();
  page.onShow();
  const src = page.data.posters[0];
  const currentImage = () => event({ src, version: page.data.posterVersion });
  for (let retry = 0; retry < 5; retry++) {
    const failed = currentImage();
    page.onPosterError(failed);
    assert.equal(page.data.phase, 'loading');
    t.mock.timers.tick(1000);
    await new Promise(setImmediate);
    assert.equal(page.data.phase, 'ready');
    assert.equal(page.data.mountedPosters[src], true);
    page.onPosterError(failed);
    assert.equal(page.data.phase, 'ready');
  }
  page.onPosterError(currentImage());
  t.mock.timers.tick(10000);
  assert.equal(page.data.phase, 'error');
  assert.match(page.data.message, /图片/);
  assert.equal(calls.length, 1);
  await page.retry();
  page.onPosterError(currentImage());
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  page.onPosterLoad(currentImage());
  t.mock.timers.tick(10000);
  assert.equal(page.data.phase, 'ready');
  assert.equal(calls.length, 2);
  page.onUnload();
});

test('home rotates only while idle at the top and drops broken posters without reviving stale images', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const poster = number => `/api/public/media/${number}`;
  const { page } = harness('home', () => ({page:'home',body:{poster_asset_urls:[poster(1),poster(2)]}}));
  await page.onLoad();
  page.onShow();
  assert.equal(page.data.phase,'ready');
  assert.equal(page.data.posters.length,2);
  const posterEvent = (index, scrollTop) => ({ ...event({src:page.data.posters[index],version:page.data.posterVersion}), detail:{scrollTop} });
  page.onPosterLoad(posterEvent(0,0));
  page.onPosterLoad(posterEvent(1,0));
  page.onPosterScroll(posterEvent(0,120));
  t.mock.timers.tick(4001);
  assert.equal(page.data.current,0);
  page.onPosterScroll(posterEvent(0,0));
  page.onTouchStart();
  t.mock.timers.tick(4001);
  assert.equal(page.data.current,0);
  page.onTouchEnd({touches:[]});
  t.mock.timers.tick(4000);
  assert.equal(page.data.current,1);
  page.onHide();
  t.mock.timers.tick(4000);
  assert.equal(page.data.current,1);
  const stale = posterEvent(0,0);
  page.onPosterError(posterEvent(1,0));
  page.onPosterError(posterEvent(0,0));
  assert.equal(page.data.phase,'error');
  assert.match(page.data.message,/图片/);
  await page.retry();
  page.onPosterError(stale);
  assert.equal(page.data.posters.length,2);
  const second = page.data.posters[1];
  page.onPosterError(posterEvent(0,0));
  assert.deepEqual(Object.keys(page.data.mountedPosters),[second]);
  page.onUnload();
});

test('home prefetches only the next poster and waits for it before rotating', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const posters = [1,2,3,4].map(number => `/api/public/media/${number}`);
  const { page } = harness('home', () => ({page:'home',body:{poster_asset_urls:posters}}));
  await page.onLoad();
  page.onShow();
  const [first,second,third,fourth] = page.data.posters;
  const completed = src => event({src,version:page.data.posterVersion});
  const mounted = () => Object.keys(page.data.mountedPosters);
  assert.deepEqual(mounted(),[first]);
  t.mock.timers.tick(8000);
  assert.equal(page.data.current,0);
  page.onPosterLoad(completed(first));
  assert.deepEqual(mounted(),[first,second]);
  t.mock.timers.tick(8000);
  assert.equal(page.data.current,0);
  page.onPosterLoad(completed(second));
  assert.deepEqual(mounted(),[first,second]);
  t.mock.timers.tick(3999);
  assert.equal(page.data.current,0);
  t.mock.timers.tick(1);
  assert.equal(page.data.current,1);
  assert.deepEqual(mounted(),[first,second,third]);
  page.selectPoster(event({index:3}));
  assert.equal(page.data.current,3);
  assert.deepEqual(mounted(),[first,second,fourth]);
  page.onUnload();
});

test('home reuses mounted posters on tab return and removes withdrawn ones after a fresh response', async () => {
  let posters = ['/api/public/media/1','/api/public/media/2'];
  let offline = false;
  const { page } = harness('home', () => offline ? new Error('offline') : {page:'home',body:{poster_asset_urls:posters}});
  await page.onLoad();
  await page.onShow();
  const first = page.data.posters[0];
  const second = page.data.posters[1];
  page.onPosterLoad(event({src:first,version:page.data.posterVersion}));
  page.selectPoster(event({index:1}));
  const mounted = page.data.mountedPosters;

  page.onHide();
  await page.onShow();
  assert.equal(page.data.mountedPosters,mounted);
  assert.equal(page.data.current,1);
  offline = true;
  page.onHide();
  await page.onShow();
  assert.equal(page.data.mountedPosters,mounted);
  assert.equal(page.data.phase,'ready');

  offline = false;
  posters = [posters[1]];
  page.onHide();
  const refreshing = page.onShow();
  assert.equal(page.data.mountedPosters,mounted);
  await refreshing;
  assert.deepEqual(page.data.posters,[second]);
  assert.deepEqual(Object.keys(page.data.mountedPosters),[second]);

  posters = [];
  page.onHide();
  await page.onShow();
  assert.equal(page.data.phase,'empty');
  assert.deepEqual(page.data.posters,[]);
  page.onUnload();
});

function mountImage(source, triggerEvent, overrides = {}) {
  const script = resolve(__dirname, '../components/access-image/index.js');
  let definition;
  const previous = global.Component;
  global.Component = next => { definition = next; };
  delete require.cache[script];
  try { require(script); } finally { global.Component = previous; }
  const image = {
    ...definition.methods, ...overrides, data: { ...definition.data, source, lazy: false }, triggerEvent,
    setData(patch) { Object.assign(this.data, patch); },
  };
  definition.lifetimes.ready.call(image);
  return { image, detach: () => definition.lifetimes.detached.call(image) };
}

// Deliver component events through the binding and dataset actually declared for this QR.
function mountContactQr(page, size) {
  const template = readFileSync(resolve(__dirname, '../pages/contact/index.wxml'), 'utf8');
  const [, tag] = template.match(new RegExp(`qr-${size}"[^>]*>\\s*(<access-image\\b[^>]*>)`));
  const handlers = Object.fromEntries(['downloaded', 'error'].map(kind => [kind, tag.match(new RegExp(`\\bbind${kind}="(\\w+)"`))?.[1]]));
  const placement = tag.match(/\bdata-placement="(\w+)"/)?.[1];
  const src = page.data.contact.qr;
  return mountImage(src, (kind, detail) => {
    if (handlers[kind]) page[handlers[kind]]({ ...event({ placement, src }), detail });
  });
}

test('a failed inline QR does not hide or unbind the ready contact popup QR', async () => {
  const downloads = [];
  const { page, actions } = harness('contact', () => ({
    page: 'contact', body: { business_contact: { qr_asset_url: '/api/public/media/98' } },
  }), { downloadFile: options => downloads.push(options) });
  await page.onLoad();
  const inline = mountContactQr(page, 'small');
  page.openContact();
  const popup = mountContactQr(page, 'large');
  try {
    const popupPath = 'wxfile://popup-qr';
    downloads[1].success({ statusCode: 200, tempFilePath: popupPath });
    await pendingTick();
    downloads[0].fail();
    await pendingTick();
    assert.equal(page.data.qrFailed, true);
    assert.equal(page.data.dialog, 'contact');
    page.previewQr();
    assert.deepEqual(actions, [['preview', popupPath]]);
    const template = readFileSync(resolve(__dirname, '../pages/contact/index.wxml'), 'utf8');
    assert.match(template, /wx:if="\{\{contact\.qr && !dialogQrFailed\}\}" class="qr-button qr-large"/);
  } finally {
    popup.detach();
    inline.detach();
    page.onUnload();
  }
});

test('the contact popup previews its own authorized QR while the inline image is downloading', async () => {
  const downloads = [];
  const inlinePath = 'wxfile://inline-qr';
  const popupPath = 'wxfile://popup-qr';
  const { page, actions } = harness('contact', () => ({
    page: 'contact', body: { business_contact: { qr_asset_url: '/api/public/media/98' } },
  }), { downloadFile: options => downloads.push(options) });
  await page.onLoad();
  const inline = mountContactQr(page, 'small');
  page.openContact();
  const popup = mountContactQr(page, 'large');
  try {
    downloads[1].success({ statusCode: 200, tempFilePath: popupPath });
    await pendingTick();
    assert.equal(popup.image.data.localPath, popupPath);
    assert.equal(inline.image.data.localPath, '');
    page.previewQr();
    assert.deepEqual(actions, [['preview', popupPath]]);

    downloads[0].success({ statusCode: 200, tempFilePath: inlinePath });
    await pendingTick();
    page.previewQr();
    assert.deepEqual(actions.at(-1), ['preview', popupPath]);

    page.closeDialog();
    page.previewQr();
    assert.deepEqual(actions.at(-1), ['preview', inlinePath]);
  } finally {
    popup.detach();
    inline.detach();
    page.onUnload();
  }
});

test('the contact popup refreshes its QR source without losing its open state on tab return', async () => {
  let source = '/api/public/media/98';
  const { page, actions } = harness('contact', () => ({
    page: 'contact', body: { business_contact: { qr_asset_url: source } },
  }), { downloadFile: ({ success }) => success({ statusCode: 200, tempFilePath: 'wxfile://previous-qr' }) });
  await page.onLoad();
  await page.onShow();
  page.openContact();
  const popup = mountContactQr(page, 'large');
  try {
    await pendingTick();
    page.previewQr();
    assert.deepEqual(actions, [['preview', 'wxfile://previous-qr']]);

    page.onHide();
    source = '/api/public/media/99';
    await page.onShow();
    assert.equal(page.data.dialog, 'contact');
    assert.equal(page.data.contact.qr, source);
    // The old component has yet to process the new source when the page handler runs.
    page.previewQr();
    assert.equal(actions.length, 1);
  } finally {
    popup.detach();
    page.onUnload();
  }
});

test('a temporary media file completed after logout is deleted rather than exposed to the component', async () => {
  const removed = [], events = [];
  let download;
  const { page, actions } = harness('contact', url => url.pathname.endsWith('/logout') ? 204
    : { page: 'contact', body: { business_contact: { qr_asset_url: '/api/public/media/98' } } }, {
    downloadFile(options) { download = options; },
    getFileSystemManager: () => ({ unlink: ({ filePath }) => removed.push(filePath) }),
  });
  await page.onLoad();
  const media = mountImage(page.data.contact.qr, kind => events.push(kind));
  assert.equal(download.url, `${origin}/api/public/media/98`);
  await page.onVisitorLogout();
  const tempFilePath = 'wxfile://late-qr';
  download.success({ statusCode: 200, tempFilePath });
  await pendingTick();
  assert.deepEqual(removed, [tempFilePath]);
  assert.deepEqual(events, []);
  assert.equal(media.image.data.localPath, '');
  assert.equal(loginTarget(actions), '/pages/contact/index');
  media.detach();
  page.onUnload();
});

test('contact uses only published values for clipboard, dial and preview, with no actions for missing fields', async () => {
  const tempFilePath = 'wxfile://tmp-qr';
  const { page,actions } = harness('contact', () => ({page:'contact',body:{business_contact:{qr_asset_url:'/api/public/media/98',wechat_id:'qa-wechat',phone:'020-12345678',email:'qa@example.cn'}}}), {
    downloadFile({ url, header, success }) {
      assert.equal(url, `${origin}/api/public/media/98`);
      assert.ok(header.Authorization === `Bearer ${token}`);
      assert.equal(header.Cookie, undefined);
      success({ statusCode: 200, tempFilePath });
    },
  });
  await page.onLoad();
  assert.equal(page.data.phase,'ready');
  page.openContact();
  assert.equal(page.data.dialog,'contact');
  page.copyWechat();
  assert.equal(page.data.fallback,'qa-wechat');
  page.copyEmail();
  assert.equal(page.data.fallback,'qa@example.cn');
  page.dialPhone();
  page.previewQr();
  assert.equal(actions.some(([kind]) => kind === 'preview'), false, 'a URL alone cannot start native QR preview');
  const media = mountContactQr(page, 'small');
  await pendingTick();
  assert.equal(media.image.data.localPath, tempFilePath);
  page.previewQr();
  assert.deepEqual(actions,[['clipboard','qa-wechat'],['clipboard','qa@example.cn'],['phone','02012345678'],['preview',tempFilePath]]);
  page.onQrError(event({src:page.data.contact.qr}));
  page.previewQr();
  assert.equal(actions.length,4);
  page.closeDialog();
  assert.equal(page.data.fallback,'');
  media.detach();
  page.onUnload();

  const empty = harness('contact', () => ({page:'contact',body:{}}));
  await empty.page.onLoad();
  assert.equal(empty.page.data.phase,'empty');
  empty.page.openContact();
  empty.page.copyEmail();
  empty.page.dialPhone();
  empty.page.previewQr();
  assert.equal(empty.page.data.dialog,'');
  assert.equal(empty.page.data.services.length,3);
  assert.deepEqual(empty.actions,[]);
  empty.page.onUnload();
});
