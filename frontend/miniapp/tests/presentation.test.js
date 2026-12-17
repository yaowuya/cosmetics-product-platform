const test = require('node:test');
const assert = require('node:assert/strict');
const { productView, displayedProductCodes } = require('../lib/model');
const { createPublicApi } = require('../lib/public-api');

const origin = 'https://published.example.cn';
const api = createPublicApi({ origin, request() { assert.fail('Projection must not request anything'); } });
const view = body => productView({id:'1',body}, api);

test('displayed codes agree with the H5 projection for old and new template bodies', async () => {
  const { getDisplayedProductCodes } = await import('../../shared/product-presentation.ts');
  for (const body of [
    {formula_no:' OLD '}, {formula_no:'OLD',formula_codes:[]},
    {formula_no:'OLD',formula_codes:[{label:' 油相 ',code:' A1 '},{label:'水相',code:'B2'},{}]},
    {product_template:'export',formula_no:'EX',formula_codes:[{code:'OTHER'}]},
    {product_template:'medical',registration_no:'REG',formula_no:'INACTIVE'},
  ]) assert.deepEqual(displayedProductCodes(body),getDisplayedProductCodes(body));
});

test('card code reads deduplicate, cap concurrency, and drop a hidden tab queue', async () => {
  const { createCardCodeReader } = require('../lib/card-codes');
  const started = new Map();
  const reader = createCardCodeReader(id => new Promise(resolve => started.set(id,resolve)));
  const jobs = ['1','2','3','4','5','6'].map(id => reader.read(id));
  assert.equal(reader.read('1'),jobs[0]);
  await Promise.resolve();
  assert.deepEqual([...started.keys()],['1','2','3','4']);
  const result = { code:'DEMO', extra:0 };
  started.get('1')(result);
  assert.equal(await jobs[0],result);
  assert.equal(await reader.read('1'),result);
  assert.deepEqual([...started.keys()],['1','2','3','4','5']);
  reader.reset();
  assert.equal(await jobs[5],undefined);
  const reentered = reader.read('7');
  await Promise.resolve();
  assert.ok(!started.has('7'), 'the previous inflight reads still count against the limit');
  for (const id of ['2','3','4','5']) started.get(id)(result);
  assert.deepEqual(await Promise.all(jobs.slice(1,5)),[undefined,undefined,undefined,undefined]);
  started.get('7')(result);
  assert.equal(await reentered,result);
  assert.ok(!started.has('6'));
});

test('medical detail keeps its own cover and falls back only to a safe square', () => {
  const medical = {product_template:'medical',cover_asset_url:'/api/public/media/63',
    catalog_image_url:'/api/public/media/64',registration_no:'REG-1'};
  const dedicated = view({...medical,detail_cover_asset_url:'/api/public/media/65'});
  assert.equal(dedicated.image,`${origin}/api/public/media/65`);
  assert.equal(dedicated.squareCover,false);
  assert.deepEqual(dedicated.fields.map(field => field.label), ['功效','结构组成','适用范围','医疗器械注册证编号','剂型']);
  const fallback = view(medical);
  assert.equal(fallback.image,`${origin}/api/public/media/64`);
  assert.equal(fallback.squareCover,true);
  assert.equal(view({...medical,catalog_image_url:'//outside.invalid/private'}).image,'');
  assert.deepEqual(view({detail_asset_url:'/api/public/media/66',detail_asset_urls:[]}).gallery,[]);
});
