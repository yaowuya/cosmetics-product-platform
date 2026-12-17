import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {editableBody,draftImage} from '../admin/src/editor.ts';
import {releaseFieldLabel} from '../admin/src/batch.ts';
import * as itemFields from '../admin/src/pages/item-fields.ts';

test('首次草稿、线上版与编辑缓存不共享对象',()=>{
 const item={live:{name:'线上',parts:['保湿']},draft:null}; const edit=editableBody(item);edit.parts.push('调整');
 assert.deepEqual(item.live.parts,['保湿']); assert.deepEqual(editableBody({...item,draft:{}}),{});
});
test('素材地址不隐式公开：保存稿走带条目和修订的私有路径',()=>{
 assert.equal(draftImage({id:'7',revision:'3',draft:{},live_id:null},'6',{}),'/api/admin/media/6?item_id=7&revision=3');
 assert.equal(draftImage(null,'6',{'6':'/api/admin/media/6'}),'/api/admin/media/6');
 assert.equal(draftImage(null,'https://unrelated.invalid',{}),'');
});
test('产品图片配置独立维护目录方图和有序详情图，兼容旧单图',()=>{
 assert.deepEqual(itemFields.productMedia.map(field=>field.key), ['thumbnail_asset_id','cover_asset_id']);
 assert.deepEqual(itemFields.productDetailAssets({detail_asset_id:'17'}), ['17']);
 assert.deepEqual(itemFields.productDetailAssets({detail_asset_ids:['43','25','99'],detail_asset_id:'17'}), ['43','25','99']);
 assert.deepEqual(itemFields.productDetailAssets({detail_asset_ids:[],detail_asset_id:'17'}), []);
});

test('二类表单使用自己的详情字段和两处独立图片栏位',()=>{
 const template='medical';
 assert.deepEqual(itemFields.productDetailFieldsFor(template).map(field=>field.key),[
  'benefit','structure','applicable_scope','registration_no','dosage_form',
 ]);
 assert.deepEqual(itemFields.productMediaFor(template).map(field=>field.key),['thumbnail_asset_id','detail_cover_asset_id']);
 const draft={product_template:template,name:'测试敷料',benefit:'示例',structure:'结构',applicable_scope:'适用',registration_no:'DEMO-01',dosage_form:'贴片型',thumbnail_asset_id:'1',detail_asset_ids:['2','3','4','5','6','7']};
 assert.deepEqual(itemFields.requiredDraftIssues('product',draft,['8']),[]);
 assert.deepEqual(itemFields.draftIssueLocations('product',[{field:'body.registration_no',reason:'必填'}],template).first,{field:'registration_no',step:1});
});

test('二类目录方图与封面使用独立栏位，封面错误定位到图片步骤',()=>{
 assert.deepEqual(itemFields.productMediaFor('medical').map(({key,label})=>[key,label]),[
  ['thumbnail_asset_id','目录方图'],['detail_cover_asset_id','产品封面图'],
 ]);
 assert.deepEqual(itemFields.draftIssueLocations('product',[{field:'body.detail_cover_asset_id',reason:'素材无效'}],'medical').first,
  {field:'detail_cover_asset_id',step:2});
 assert.equal(releaseFieldLabel('body.detail_cover_asset_id'),'产品封面图');
});

test('外贸编辑与查看只配置目录方图，海报仍独立维护',()=>{
 assert.deepEqual(itemFields.productMediaFor('export').map(({key,label})=>[key,label]),[['thumbnail_asset_id','目录方图']]);
 assert.deepEqual(itemFields.productGallery('export'),{label:'产品海报',min:3,max:20});
});

test('外贸草稿允许先于发布材料保存，通用可继续使用旧单编号或数组中的多条编号',()=>{
 const draft={product_template:'export',name:'测试外贸',benefit:'示例',formula_no:'EX-1',ingredients:'成分',description:'描述',thumbnail_asset_id:'1',detail_asset_ids:['2','3']};
 assert.deepEqual(itemFields.requiredDraftIssues('product',{product_template:'medical',name:'测试二类'},[]),[]);
 assert.deepEqual(itemFields.requiredDraftIssues('product',draft,[]),[]);
 assert.deepEqual(itemFields.requiredDraftIssues('product',{...draft,detail_asset_ids:['2','3','4']},['8']),[]);
 assert.deepEqual(itemFields.requiredDraftIssues('product',{...draft,detail_asset_ids:['2','3','4','5']},['8']),[]);
 const standard={name:'测试护肤',benefit:'功效',short_benefit:'短功效',ingredients:'成分',highlights:'亮点',production_status:'待确认',cover_asset_id:'1',detail_asset_id:'2'};
 assert.deepEqual(itemFields.requiredDraftIssues('product',{...standard,formula_no:'LEGACY-1'},['8']),[]);
 assert.deepEqual(itemFields.requiredDraftIssues('product',{...standard,formula_codes:[{label:'油相',code:'O-1'},{label:'水相',code:'W-1'}]},['8']),[]);
 assert.equal(itemFields.requiredDraftIssues('product',{...standard,formula_no:'LEGACY-1',formula_codes:[]},['8']).some(issue=>issue.field==='formula_codes'),true);
});

test('三类产品的详情图库允许 20 张，拦截第 21 张并保留发布最低张数',()=>{
 const imageIds=Array.from({length:21},(_,i)=>String(i+10));
 const standard={name:'测试护肤',benefit:'功效',short_benefit:'短功效',ingredients:'成分',highlights:'亮点',production_status:'待确认',cover_asset_id:'1',formula_no:'LEGACY-1'};
 for (const [template,min,label] of [['standard',1,'详情竖图'],['medical',1,'详情竖图'],['export',3,'产品海报']]) {
  assert.deepEqual(itemFields.productGallery(template),{label,min,max:20});
  const draft={...standard,product_template:template,detail_asset_ids:imageIds.slice(0,20)};
  assert.deepEqual(itemFields.requiredDraftIssues('product',draft,['8']),[]);
  assert.deepEqual(itemFields.requiredDraftIssues('product',{...draft,detail_asset_ids:imageIds},['8']),[
   {field:'detail_asset_ids',reason:`最多保留 20 张${label}`},
  ]);
 }
});

test('外贸后台只显示该模板使用的一个配方编码，通用资料仍能读取全部条目',()=>{
 const body={formula_no:'O-1',formula_codes:[{label:'油相',code:'O-1'},{label:'水相',code:'W-1'}]};
 assert.deepEqual(itemFields.productIdentifiers({...body,product_template:'export'}),{label:'配方编码',codes:['O-1']});
 assert.deepEqual(itemFields.productIdentifiers(body),{label:'配方编号',codes:['O-1','W-1']});
});
