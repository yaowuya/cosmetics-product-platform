const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { resolveOrigin } = require('../lib/config');
const publicApi = require('../lib/public-api');
const { openCatalog } = require('../lib/catalog-entry');
const id = '9007199254740999';
const response = (page, ids, total = ids.length) => ({ page, page_size:20, total, items:ids.map(value => ({id:value,body:{name:`产品${value}`,brand_name:`案例${value}`}})) });
const event = dataset => ({ currentTarget:{dataset} });

function harness(route, decide, overrides = {}) {
  const calls = [], actions = [];
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram:{envVersion:'develop'} }),
    getStorageSync: () => ({ origin: resolveOrigin('develop'), token: 'T'.repeat(43), expiresAt: new Date(Date.now() + 60000).toISOString() }),
    request(options) {
      const url = new URL(options.url);
      if (url.pathname === '/api/public/access/me') {
        options.success({ statusCode: 200, data: { login: 'page-test' } });
        return;
      }
      calls.push(url);
      Promise.resolve().then(() => decide(url)).then(result => {
        if (result instanceof Error) options.fail();
        else if (typeof result === 'number') options.success({statusCode:result,data:{}});
        else options.success({statusCode:200,data:result});
      },() => options.fail());
    },
    navigateTo: options => actions.push(['navigateTo',options.url]),
    navigateBack: options => { actions.push(['navigateBack',options.delta]); options.fail(); },
    switchTab: options => { actions.push(['switchTab',options.url]); options.success?.(); },
    pageScrollTo: () => {}, stopPullDownRefresh: () => {},
    setClipboardData: options => { actions.push(['clipboard',options.data]); options.fail(); },
    showToast: options => actions.push(['toast',options.title]),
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
  const original = publicApi.pageApi;
  // Inject a test origin only for the page registration, then restore the production export.
  publicApi.pageApi = platform => publicApi.createPublicApi({ origin:'https://published.example.cn', request: options => platform.request(options) });
  try { require(script); } finally { publicApi.pageApi = original; }
  return { page,calls,actions };
}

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
    assert.deepEqual({id,name,short,image},{id:card.id,name:card.name,short:card.short,image:`https://published.example.cn${card.image}`});
  }
});

test('catalog keeps mounted cards on tab return and removes unpublished results after revalidating', async () => {
  let published = true;
  const { page } = harness('catalog', url => {
    if (!url.pathname.endsWith('/products')) return directory(url);
    return { ...response(1,published ? [id] : []), items: published ? [{ id, body: {
      name: '产品', catalog_thumbnail_url: '/api/public/media/62/catalog-thumbnail',
    } }] : [] };
  });
  await page.onLoad();
  await page.onShow?.();
  page.onRightScroll({detail:{scrollTop:470}});
  const cards = page.data.items;
  await page.onShow?.();
  assert.equal(page.data.items,cards);
  assert.equal(page.currentView().right,470);

  page.onImageError(event({id,src:cards[0].thumbnail,version:cards[0].imageVersion}));
  assert.equal(page.data.failedThumbnails[id],cards[0].thumbnail);
  await page.onShow();
  assert.equal(page.data.items,cards);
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

test('the published directory opens without fetching a catalog cover', async () => {
  const { page, calls } = harness('catalog', directory);
  await page.onLoad();
  assert.equal(page.data.configPhase, 'ready');
  assert.deepEqual(calls.map(url => url.pathname), ['/api/public/catalog', '/api/public/products']);
  page.onUnload();
});

test('only visible cards on boards that show codes request product details', async () => {
  let registrationNo = 'MED-02';
  const { page, calls } = harness('catalog', url => {
    if (url.pathname.endsWith('/catalog')) return { nodes: ['护肤','冻干','二类'].map((name,i) => ({
      id: String(i + 1), parent_id: null, level: 'board', name,
    })), counts: {} };
    if (url.pathname.endsWith('/products/82')) return { id: '82', body: { product_template:'medical',registration_no:registrationNo } };
    return response(1,['82','83']);
  });
  let observe;
  let observedRoot;
  let disconnects = 0;
  page.createIntersectionObserver = ({ observeAll }) => {
    assert.equal(observeAll,true);
    return {
      relativeTo(selector) { observedRoot = selector; return this; },
      observe(selector, handler) { assert.equal(selector,'.product-row'); observe = handler; },
      disconnect() { disconnects++; },
    };
  };
  await page.onLoad();
  await page.onShow();
  assert.equal(observe,undefined, '护肤不观察卡片编号');
  await page.onBoard(event({id:'2'}));
  assert.equal(observe,undefined, '冻干不观察卡片编号');
  await page.onBoard(event({id:'3'}));
  assert.equal(observedRoot,'.catalog-results');
  const detailReads = () => calls.filter(url => /\/products\/\d+$/.test(url.pathname));
  assert.equal(detailReads().length,0);
  observe({id:'product-82',intersectionRatio:1});
  observe({id:'product-82',intersectionRatio:1});
  await new Promise(setImmediate);
  assert.deepEqual(detailReads().map(url => url.pathname),['/api/public/products/82']);
  assert.equal(page.data.cardCodes['82'].code,'MED-02');

  registrationNo = 'MED-03';
  await page.onRefresh();
  observe({id:'product-82',intersectionRatio:1});
  await new Promise(setImmediate);
  assert.equal(page.data.cardCodes['82'].code,'MED-03');
  assert.equal(detailReads().length,2);

  page.onHide();
  observe({id:'product-83',intersectionRatio:1});
  await new Promise(setImmediate);
  assert.equal(detailReads().length,2);
  assert.ok(disconnects > 0);
  page.onUnload();
});

for (const oldRead of ['pending','cached']) {
  test(`catalog drops a ${oldRead} card code when revalidation replaces a row with the same ID`, async t => {
    const oldDetail = Promise.withResolvers();
    const newList = Promise.withResolvers();
    const detail = registration_no => ({id,body:{product_template:'medical',registration_no}});
    const list = name => ({...response(1,[id]),items:[{id,body:{product_template:'medical',name}}]});
    let revising = false, detailReads = 0;
    const {page} = harness('catalog', url => {
      if (url.pathname.endsWith('/catalog')) return {nodes:[{id:'1',parent_id:null,level:'board',name:'二类'}],counts:{}};
      if (url.pathname.endsWith(`/products/${id}`)) return ++detailReads === 1 ? oldDetail.promise : detail('NEW');
      return revising ? newList.promise : list('旧名称');
    });
    t.after(() => page.onUnload());
    let intersect;
    page.createIntersectionObserver = () => ({
      relativeTo() { return this; },
      observe(_,handler) { intersect = handler; },
      disconnect() {},
    });
    const opening = page.onLoad();
    page.onShow();
    await opening;
    const {imageVersion} = page.data;
    const {imageKey} = page.data.items[0];
    page.onRightScroll({detail:{scrollTop:470}});
    page.onOpenProduct(event({id}));
    page.onHide();

    revising = true;
    const returning = page.onShow();
    // The authorized page must finish its foreground session check before the new observer sees a row.
    await new Promise(setImmediate);
    const visibleRow = {id:`product-${id}`,intersectionRatio:1};
    intersect(visibleRow);
    await new Promise(setImmediate);
    assert.equal(detailReads,1);
    if (oldRead === 'cached') {
      oldDetail.resolve(detail('OLD'));
      await new Promise(setImmediate);
      assert.equal(page.data.cardCodes[id].code,'OLD');
    }

    newList.resolve(list('新名称'));
    await returning;
    assert.equal(page.data.items[0].name,'新名称');
    assert.equal(page.data.items[0].imageKey,imageKey);
    assert.equal(page.data.imageVersion,imageVersion);
    assert.equal(page.currentView().right,470);
    assert.equal(page.data.cardCodes[id],undefined,'the revised row starts without the old identifier');
    if (oldRead === 'pending') {
      oldDetail.resolve(detail('OLD'));
      await new Promise(setImmediate);
      assert.equal(page.data.cardCodes[id],undefined,'the superseded detail cannot populate the revised row');
    }
    assert.equal(detailReads,1,'the revised row must enter the viewport before reading detail');
    intersect(visibleRow);
    await new Promise(setImmediate);
    assert.equal(detailReads,2);
    assert.equal(page.data.cardCodes[id].code,'NEW');
  });
}

function homeDirectory(boardName = '冻干') {
  return {nodes:[
    {id:'1',parent_id:null,level:'board',name:'护肤'},
    {id:'2',parent_id:null,level:'board',name:boardName},
    {id:'3',parent_id:'2',level:'category',name:'冻干粉'},
    {id:'4',parent_id:'2',level:'category',name:'冻干面膜'},
  ],counts:{}};
}

const productLists = calls => calls.filter(url => url.pathname === '/api/public/products');

test('a homepage category selects the published board on first and later tab opens', async t => {
  const {page,calls,actions} = harness('catalog', url => url.pathname.endsWith('/catalog') ? homeDirectory() : response(1,['82']));
  t.after(() => page.onUnload());
  openCatalog(wx,'冻干');
  const opening = page.onLoad();
  page.onShow();
  await opening;
  assert.equal(page.data.board,'2');
  assert.equal(page.data.category,'3');
  assert.deepEqual(productLists(calls).map(url => [url.searchParams.get('board_id'),url.searchParams.get('node_id')]),[['2','3']]);
  assert.deepEqual(actions.at(-1),['switchTab','/pages/catalog/index']);
  await page.onCategory(event({id:'4'}));
  await page.onSearch({detail:{value:'旧关键词'}});
  page.onHide();
  openCatalog(wx,'冻干');
  await page.onShow();
  assert.equal(page.data.category,'3');
  assert.equal(page.data.q,'');
  assert.equal(calls.at(-1).searchParams.has('q'),false);
  await page.onBoard(event({id:'1'}));
  page.onHide();
  await page.onShow();
  assert.equal(page.data.board,'1', 'ordinary returns must not replay a previous Home selection');
});

test('catalog drops a failed cold Home target before the next ordinary tab open', async t => {
  let metadata = 404;
  const {page,calls} = harness('catalog', url => url.pathname.endsWith('/catalog') ? metadata : response(1,['82']));
  t.after(() => page.onUnload());
  openCatalog(wx,'冻干');
  const opening = page.onLoad();
  page.onShow();
  await opening;
  assert.equal(page.data.configPhase,'error');
  assert.equal(productLists(calls).length,0);

  page.onHide();
  metadata = homeDirectory();
  await page.onShow();
  assert.equal(page.data.configPhase,'ready');
  assert.equal(page.data.board,'1');
  assert.deepEqual(productLists(calls).map(url => url.searchParams.get('board_id')),['1']);
});

test('catalog drops the cold Home target before a late hidden metadata response', async t => {
  const metadata = Promise.withResolvers();
  const {page,calls} = harness('catalog', url => url.pathname.endsWith('/catalog') ? metadata.promise : response(1,['82']));
  t.after(() => page.onUnload());
  openCatalog(wx,'冻干');
  const opening = page.onLoad();
  page.onShow();
  await new Promise(setImmediate);
  assert.equal(page.data.configPhase,'loading');
  assert.equal(productLists(calls).length,0);

  page.onHide();
  metadata.resolve(homeDirectory());
  await opening;
  const hiddenBoard = page.data.board;
  await page.onShow();
  assert.equal(hiddenBoard,'1');
  assert.equal(page.data.board,'1');
  assert.ok(productLists(calls).every(url => url.searchParams.get('board_id') === '1'));
});

test('catalog keeps a cold Home target for a retry during the same open', async t => {
  let metadata = 404;
  const {page,calls} = harness('catalog', url => url.pathname.endsWith('/catalog') ? metadata : response(1,['82']));
  t.after(() => page.onUnload());
  openCatalog(wx,'冻干');
  const opening = page.onLoad();
  page.onShow();
  await opening;
  assert.equal(page.data.configPhase,'error');

  metadata = homeDirectory();
  await page.onRetry();
  assert.equal(page.data.board,'2');
  assert.equal(page.data.category,'3');
  assert.deepEqual(productLists(calls).map(url => url.searchParams.get('board_id')),['2']);
});

test('catalog resolves a Home target missing from the cached tree with fresh default filters', async t => {
  const freshTree = Promise.withResolvers();
  let metadata = homeDirectory('临时板块');
  const {page,calls} = harness('catalog', url => url.pathname.endsWith('/catalog') ? metadata : response(1,['82']));
  t.after(() => page.onUnload());
  const opening = page.onLoad();
  page.onShow();
  await opening;
  await page.onBoard(event({id:'2'}));
  await page.onCategory(event({id:'4'}));
  await page.onSearch({detail:{value:'旧关键词'}});
  assert.equal(page.data.boards.some(board => board.name === '冻干'),false);
  assert.equal(page.data.category,'4');
  assert.equal(page.data.q,'旧关键词');

  page.onHide();
  metadata = freshTree.promise;
  const before = productLists(calls).length;
  openCatalog(wx,'冻干');
  const reopening = page.onShow();
  await new Promise(setImmediate);
  assert.equal(productLists(calls).length,before);
  freshTree.resolve(homeDirectory());
  await reopening;
  assert.equal(page.data.board,'2');
  assert.equal(page.data.category,'3');
  assert.equal(page.data.q,'');
  assert.equal(page.data.searchActive,false);
  assert.deepEqual(productLists(calls).slice(before).map(({searchParams}) =>
    [searchParams.get('board_id'),searchParams.get('node_id'),searchParams.get('q')]),[['2','3',null]]);
});

test('catalog resolves a Home target during an earlier ordinary list check', async t => {
  const olderList = Promise.withResolvers();
  let metadata = homeDirectory('临时板块');
  let blockNextList = false;
  const {page,calls} = harness('catalog', url => {
    if (url.pathname.endsWith('/catalog')) return metadata;
    if (!blockNextList) return response(1,['82']);
    blockNextList = false;
    return olderList.promise;
  });
  t.after(() => page.onUnload());
  const opening = page.onLoad();
  page.onShow();
  await opening;
  page.onHide();
  blockNextList = true;
  const checking = page.onShow();
  await new Promise(setImmediate);
  assert.equal(productLists(calls).length,2);

  page.onHide();
  metadata = homeDirectory();
  openCatalog(wx,'冻干');
  await page.onShow();
  olderList.resolve(response(1,['83']));
  await checking;
  assert.equal(page.data.board,'2');
  assert.equal(page.data.category,'3');
  assert.deepEqual(page.data.items.map(item => item.id),['82']);
});

test('a Home target absent from the fresh catalog leaves the ordinary view mounted', async t => {
  const {page,calls} = harness('catalog', url => url.pathname.endsWith('/catalog') ? homeDirectory() : response(1,['82']));
  t.after(() => page.onUnload());
  const opening = page.onLoad();
  page.onShow();
  await opening;
  await page.onBoard(event({id:'2'}));
  await page.onCategory(event({id:'4'}));
  await page.onSearch({detail:{value:'现有关键词'}});
  page.onRightScroll({detail:{scrollTop:470}});
  const {items,imageVersion} = page.data;

  page.onHide();
  const before = calls.length;
  openCatalog(wx,'外贸');
  await page.onShow();
  assert.deepEqual(calls.slice(before).map(url => url.pathname),['/api/public/catalog','/api/public/products']);
  assert.equal(page.data.board,'2');
  assert.equal(page.data.category,'4');
  assert.equal(page.data.q,'现有关键词');
  assert.equal(page.data.items,items);
  assert.equal(page.data.imageVersion,imageVersion);
  assert.equal(page.currentView().right,470);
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
  const oldUpload = `https://published.example.cn${uploaded}`;
  assert.equal(page.data.boards[0].displayIcon,oldUpload);
  assert.deepEqual(page.data.boards.slice(1).map(board => board.displayIcon),
    ['snowflake','shield','bubbles','globe','briefcase'].map(name => `/assets/catalog/${name}.png`));

  uploaded = '/api/public/media/62';
  await page.onRefresh();
  const currentUpload = `https://published.example.cn${uploaded}`;
  page.onBoardIconError(event({id:'1',src:oldUpload}));
  assert.equal(page.data.boards[0].displayIcon,currentUpload);
  page.onBoardIconError(event({id:'1',src:currentUpload}));
  assert.equal(page.data.boards[0].displayIcon,'/assets/catalog/droplets.png');
  assert.equal(page.data.boards[0].icon,currentUpload);
  page.onUnload();
});

test('catalog ignores errors from a superseded product image', async () => {
  let media = '11';
  const { page } = harness('catalog', url => {
    if (url.pathname.endsWith('/catalog')) return directory(url);
    return {items:[{id,body:{name:'面霜',catalog_image_url:`/api/public/media/${media}`}}],total:1,page:1,page_size:20};
  });
  await page.onLoad();
  const staleImage = page.data.items[0].image;
  const staleVersion = page.data.imageVersion;
  media = '12';
  await page.onRefresh();
  const currentImage = page.data.items[0].image;
  assert.notEqual(staleImage,currentImage);
  page.onImageError(event({id,src:staleImage,version:staleVersion}));
  assert.equal(page.data.broken[id],undefined);
  page.onImageError(event({id,src:currentImage,version:page.data.imageVersion}));
  assert.equal(page.data.broken[id],currentImage);
  page.onUnload();
});

test('catalog falls back from a thumbnail only to its independent square original', async () => {
  const originalPath = '/api/public/media/62';
  const thumbnailPath = `${originalPath}/thumbnail`;
  const wideCover = '/api/public/media/63';
  const generatedPath = `${wideCover}/catalog-thumbnail`;
  const origin = 'https://published.example.cn';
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
    {image:origin + originalPath,thumbnail:origin + thumbnailPath},
    {image:'',thumbnail:''},
    {image:origin + originalPath,thumbnail:''},
    {image:origin + originalPath,thumbnail:''},
    {image:'',thumbnail:''},
    {image:'',thumbnail:origin + generatedPath},
  ]);

  const firstVersion = page.data.imageVersion;
  const firstNodeKey = page.data.items[0].imageKey;
  assert.equal(page.data.items[0].imageVersion,firstVersion);
  const oldThumbnailError = event({id,src:origin + thumbnailPath,version:firstVersion});
  await page.onFine(event({id:'3'}));
  assert.notEqual(page.data.imageVersion,firstVersion);
  assert.notEqual(page.data.items[0].imageKey,firstNodeKey);
  assert.equal(page.data.items[0].imageVersion,page.data.imageVersion);
  page.onImageError(oldThumbnailError);
  assert.equal(page.data.failedThumbnails[id],undefined);

  const currentVersion = page.data.imageVersion;
  page.onImageError(event({id:'76',src:origin + generatedPath,version:currentVersion}));
  assert.equal(page.data.failedThumbnails['76'],origin + generatedPath);
  assert.equal(page.data.items.find(item => item.id === '76').image,'');
  const thumbnailError = event({id,src:origin + thumbnailPath,version:currentVersion});
  page.onImageError(thumbnailError);
  assert.equal(page.data.failedThumbnails[id],origin + thumbnailPath);
  assert.equal(page.data.broken[id],undefined);
  page.onImageError(event({id,src:origin + wideCover,version:currentVersion}));
  assert.equal(page.data.broken[id],undefined);
  page.onImageError(event({id,src:origin + originalPath,version:currentVersion}));
  assert.equal(page.data.broken[id],origin + originalPath);
  page.onImageError(thumbnailError);
  assert.equal(page.data.broken[id],origin + originalPath);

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
  assert.equal(page.data.detail.codes[0].code,'A-44');
  assert.equal(page.data.detail.image,`https://published.example.cn${originalCover}`);
  page.onCopyFormula(event({index:0}));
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

test('medical detail enables WebP for a generated-only square cover', async t => {
  const thumbnail = '/api/public/media/64/catalog-thumbnail';
  const {page} = harness('product', () => ({id,body:{product_template:'medical',catalog_thumbnail_url:thumbnail}}));
  t.after(() => page.onUnload());
  await page.onLoad({id});
  assert.equal(page.data.detail.image,`https://published.example.cn${thumbnail}`);
  assert.equal(page.data.detail.squareCover,true);

  const markup = readFileSync(resolve(__dirname,'../pages/product/index.wxml'),'utf8');
  const image = markup.match(/<access-image\b[^>]*\bsource="\{\{detail\.image\}\}"[^>]*>/)?.[0];
  assert.ok(image);
  const component = readFileSync(resolve(__dirname,'../components/access-image/index.wxml'),'utf8');
  assert.match(component, /src="\{\{localPath\}\}"[^>]*\bwebp="\{\{webp\}\}"/);
  assert.equal(require('../lib/image-format').imageUsesWebp(page.data.detail.image), true);
});

test('export detail does not render a stored cover or reuse the catalog square', async () => {
  const gallery = ['/api/public/media/61','/api/public/media/62','/api/public/media/63'];
  const { page } = harness('product', () => ({id,body:{
    product_template:'export',name:'验收外贸',formula_no:'EX-1',cover_asset_url:'/api/public/media/71',
    detail_cover_asset_url:'/api/public/media/71',catalog_image_url:'/api/public/media/72',detail_asset_urls:gallery,
  }}));
  await page.onLoad({id});
  assert.equal(page.data.detail.image,'');
  assert.equal(page.data.detail.squareCover,false);
  assert.deepEqual(page.data.detail.gallery,gallery.map(url => `https://published.example.cn${url}`));
  assert.deepEqual(page.data.detail.fields.map(field => field.label),['功效','配方编码','核心成分','产品描述']);
  page.onUnload();
});

test('copy selects only the chosen published formula from the standard detail', async () => {
  const { page,actions } = harness('product', () => ({id,body:{
    formula_no:'OLD',formula_codes:[{label:'油相',code:'A1'},{label:'水相',code:'B2'}],
  }}));
  await page.onLoad({id});
  page.onCopyFormula(event({index:1,code:'stale'}));
  assert.deepEqual(actions,[['clipboard','B2']]);
  assert.equal(page.data.fallback,'B2');
  page.onCopyFormula(event({index:2}));
  assert.equal(actions.length,1);
  page.onUnload();
});

test('the twentieth gallery original can fail independently and reset on retry', async () => {
  const urls = Array.from({length:20}, (_, index) => `/api/public/media/${67 + index}`);
  const origin = 'https://published.example.cn';
  const { page } = harness('product', () => ({id,body:{
    cover_asset_url:'/api/public/media/66',detail_asset_urls:urls,
  }}));
  await page.onLoad({id});
  assert.deepEqual(page.data.detail.gallery,urls.map(url => origin + url));
  const lastImage = origin + urls[19];
  const error = event({src:lastImage,version:page.data.galleryVersion});
  page.onLongError(error);
  assert.deepEqual(page.data.failedGallery,{[lastImage]:true});
  assert.equal(page.data.coverFailed,false);
  await page.onRetry();
  page.onLongError(error);
  assert.deepEqual(page.data.failedGallery,{});
  assert.deepEqual(page.data.detail.gallery,urls.map(url => origin + url));
  page.onUnload();
});

test('direct product entry can recover on the fifth retry and stops waiting when unloaded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let remaining = 5;
  const { page, calls } = harness('product', () => remaining-- ? 403 : { id, body: { name: '产品' } });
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

  const offline = harness('product', () => new Error('offline'));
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

test('Hot New keeps loading until the published page recovers and stops retrying once it opens', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failures = [new Error('offline'), 403, '<html>gateway</html>'];
  const { page, calls } = harness('hot-new', () => failures.length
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

test('Hot New offers manual retry after six failed page requests and cancels retries on unload', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = harness('hot-new', () => 403);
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

test('Hot New does not retry a missing published page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = harness('hot-new', () => 404);
  await page.onLoad();
  assert.equal(page.data.phase, 'error');
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 1);
  page.onUnload();
});

test('Hot New retries failed poster rounds without reloading page data and ignores old image events', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { page, calls } = harness('hot-new', () => ({page:'home',body:{poster_asset_urls:['/api/public/media/1']}}));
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

test('Hot New rotates only while idle at the top and drops broken posters without reviving stale images', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const poster = number => `/api/public/media/${number}`;
  const { page } = harness('hot-new', () => ({page:'home',body:{poster_asset_urls:[poster(1),poster(2)]}}));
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

test('Hot New prefetches only the next poster and waits for it before rotating', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const posters = [1,2,3,4].map(number => `/api/public/media/${number}`);
  const { page } = harness('hot-new', () => ({page:'home',body:{poster_asset_urls:posters}}));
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

/** Drive the login page with a recorded sign-in so the guard can be observed without a network call. */
function loginPage(t) {
  const visitorAccess = require('../lib/visitor-access');
  const original = visitorAccess.getVisitorAccess;
  const attempts = [];
  let granted = false;
  visitorAccess.getVisitorAccess = () => ({
    signIn(login, password) { attempts.push({ login, password }); return Promise.resolve(granted); },
  });
  t.after(() => { visitorAccess.getVisitorAccess = original; });
  const { page, actions } = harness('login', () => ({}));
  page.onLoad({});
  return { page, actions, attempts, grant() { granted = true; } };
}

test('login refuses a visitor account that is not an 11-digit mainland mobile number', async t => {
  const { page, attempts } = loginPage(t);
  for (const login of ['reader', '1380013800', '138001380001', '12800138000', '23800138000',
    '+8613800138000', '138 0013 8000', '138-0013-8000', '１３８００１３８０００']) {
    page.inputLogin({ detail: { value: login } });
    page.inputPassword({ detail: { value: '012345' } });
    await page.submit();
    assert.equal(page.data.message, '请填写手机号和六位数字密码。');
    assert.equal(page.data.submitting, false);
    assert.equal(page.data.password, '012345');
    assert.deepEqual(attempts, []);
  }
  page.onUnload();
});

test('login does not send the phone number before both agreements are accepted', async t => {
  const { page, attempts } = loginPage(t);
  page.inputLogin({ detail: { value: '13800138000' } });
  page.inputPassword({ detail: { value: '012345' } });
  await page.submit();
  assert.deepEqual(attempts, []);
  assert.match(page.data.message, /用户服务协议/);
  assert.match(page.data.message, /隐私政策/);
  assert.equal(page.data.agreed, false);
  page.toggleAgree();
  assert.equal(page.data.agreed, true);
  await page.submit();
  assert.deepEqual(attempts, [{ login: '13800138000', password: '012345' }]);
  const agreement = readFileSync(resolve(__dirname, '../pages/agreement/index.wxml'), 'utf8');
  const privacy = readFileSync(resolve(__dirname, '../pages/privacy/index.wxml'), 'utf8');
  assert.match(agreement, /手机号/);
  assert.match(privacy, /勾选同意并点击登录之前/);
  assert.match(privacy, /确认你是已授权的访问者/);
  assert.match(privacy, /不用于广告或营销推送/);
  assert.match(privacy, /48 小时/);
  page.onUnload();
});

test('login submits a trimmed 11-digit mainland mobile number with a six-digit password', async t => {
  const { page, actions, attempts, grant } = loginPage(t);
  grant();
  page.toggleAgree();
  page.inputLogin({ detail: { value: ' 13800138000 ' } });
  page.inputPassword({ detail: { value: '012345' } });
  await page.submit();
  assert.deepEqual(attempts, [{ login: '13800138000', password: '012345' }]);
  assert.equal(page.data.message, '');
  assert.deepEqual(actions.at(-1), ['switchTab', '/pages/home/index']);
  page.onUnload();
});

test('Hot New reuses mounted posters on tab return and removes withdrawn ones after a fresh response', async () => {
  let posters = ['/api/public/media/1','/api/public/media/2'];
  let offline = false;
  const { page } = harness('hot-new', () => offline ? new Error('offline') : {page:'home',body:{poster_asset_urls:posters}});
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
