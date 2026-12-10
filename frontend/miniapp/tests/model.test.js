const test = require('node:test');
const assert = require('node:assert/strict');
const { projectCatalog, selectBoard, homeView, productView, contactView } = require('../lib/model');
const media = path => typeof path === 'string' && /^\/api\/public\/media\/[1-9]\d*$/.test(path) ? `https://public.cn${path}` : '';
const mediaApi = {mediaUrl:media,catalogThumbnailUrl:() => ''};

test('directory keeps valid linked tiers in server order and constrains a saved selection to its own board', () => {
  const tree = projectCatalog({ counts: { '1': 2, '2': 1 }, nodes: [
    {id:'3',level:'subcategory',parent_id:'2',name:'细分'}, {id:'9',level:'category',parent_id:'4'},
    {id:'1',level:'board',parent_id:null,name:'护肤'}, {id:'2',level:'category',parent_id:'1',name:'洁面'},
    {id:'4',level:'board',parent_id:null,name:'身体'}, {id:'8',level:'subcategory',parent_id:'1'},
    {id:'6',level:'category',parent_id:'99'}, {id:2,level:'category',parent_id:'4'},
  ] }, media);
  assert.deepEqual(tree.boards.map(board => board.id), ['1','4']);
  assert.deepEqual(tree.categories['1'].map(node => node.id), ['2']);
  assert.deepEqual(tree.fine['2'].map(node => node.id), ['3']);
  assert.equal(tree.counts['1'], 2);
  assert.deepEqual(selectBoard(tree,'1',{category:'9',fine:'8',q:'晚霜'}), {category:'2',fine:'',q:'晚霜',left:0,right:0});
});

test('published projections preserve string IDs and use validated media and contact values', () => {
  const path = '/api/public/media/4';
  assert.deepEqual(homeView({poster_asset_urls:[path,path,'//else.cn/image']},media),[media(path)]);
  assert.deepEqual(contactView({},media),{qr:'',wechat:'',phone:'',email:''});
  assert.equal(contactView({business_contact:{qr_asset_url:path,wechat_id:' wx-team '}},media).wechat,'wx-team');
  const item = productView({id:'9007199254740999',body:{name:'面霜',formula_no:'290',detail_asset_url:path}},mediaApi);
  assert.equal(item.id,'9007199254740999');
  assert.equal(item.codes[0].code,'290');
  assert.deepEqual(item.gallery,[media(path)]);
});

test('product gallery keeps the first twenty valid originals in their published order', () => {
  const images = [2, 1, ...Array.from({length:19}, (_, index) => index + 3)].map(id => `/api/public/media/${id}`);
  const cover = '/api/public/media/90';
  const item = {id:'1',body:{cover_asset_url:cover,detail_asset_url:cover,
    detail_asset_urls:[images[0],'//else.cn/image',images[1],images[0],...images.slice(2)]}};
  assert.deepEqual(productView(item,mediaApi).gallery,images.slice(0,20).map(media));
  assert.equal(productView(item,mediaApi).image,media(cover));
});
