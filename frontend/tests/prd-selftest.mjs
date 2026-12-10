import assert from 'node:assert/strict';
import {createHarness,button,field} from './prd-harness.mjs';
const [stage,dir]=process.argv.slice(2);
assert.ok(['setup','public','catalog','revisions','products','item-wizards','governance','audit'].includes(stage)&&dir,'Expected a stage and private QA run directory');
const h=await createHarness(stage,dir);
let pageVisitor;

/** Use actual visitor sessions for legacy assertions about readable published material. */
async function authorizePublishedPages(){
  pageVisitor=await h.issueVisitor(h.visitorPhone());
  await h.enableVisitor(pageVisitor,true);
  await h.loginVisitor(h.V,pageVisitor);
  await h.loginVisitor(h.V2,pageVisitor);
}

/** Capture public content by navigating the actual H5 pages; keep only stable, non-secret observations. */
async function publicSummary(page,origin){
  await page.goto(origin+'/catalog');await page.locator('.board-tabs button').first().waitFor();const names=await page.locator('.board-tabs button').allTextContents();
  await page.goto(origin+'/hot-new');await page.locator('.poster-slide img').first().waitFor();
  const slides=page.locator('.poster-slide'), dots=page.locator('.poster-dots button'), posters=[];
  const count=await slides.count();
  for(let index=0;index<count;index++){
    if(count>1)await dots.nth(index).click();
    posters.push(await slides.nth(index).locator('img').getAttribute('src'));
  }
  return {names,posters};
}
async function setup(){
  await h.runCase('LAB-ACCOUNTS',async()=>{await h.firstAccounts();assert.ok(await h.E.getByRole('link',{name:'全部产品',exact:true}).isVisible());return 'A、E、P 经 UI 首次改密并进入分权工作区。';});
  await h.runCase('TENANT-SETUP',async()=>{
    h.require(h.E&&h.P,'账号前置未完成');const e=h.E,p=h.P;
    const baseline=await publicSummary(h.S,h.sample);assert.ok(baseline.names.length);h.write('sample-before.json',baseline);
    await h.open(e,'/admin/directory');await button(e,'新增板块').waitFor();assert.equal(await e.locator('li.sector-row').count(),0,'Refusing to replace an existing directory');
    const boards={},places={};async function add(name,board){if(board){await e.locator('.sector-row').filter({has:e.getByText(board,{exact:true})}).locator('.sector-select').click();await button(e,'新增分类').click();}else await button(e,'新增板块').click();const drawer=e.getByRole('dialog',{name:board?'新建分类':'新建业务板块',exact:true});await field(drawer,'名称').fill(name);const response=await h.observe(e,'POST','/api/admin/directory/nodes',()=>button(drawer,'添加到草稿').click(),201);return (await response.json()).id;}
    for(const [k,board,c] of [['a','护肤','基础'],['b','彩妆','色彩'],['c','香氛','香调']]){boards[k]=await add(board);places[k]=await add(c,board);}
    await h.save(e);await h.publish(p,'/admin/directory');Object.assign(h,{boards,places});h.write('nodes.json',{boards,places,categories:{custom:'prd_custom',other:'prd_other'}});
    for(const slot of ['home_posters','catalog_cover','case_header','business_contact']){
      const addr='/admin/pages/'+slot;await h.open(e,addr);await e.locator('.edit-layout').waitFor();
      if(slot==='home_posters'){
        await h.upload(e,0,h.files.poster1);const draft=await h.save(e);const report=await h.check(p,addr);assert.equal(report.eligible,false);assert.ok(report.issues.some(i=>i.field==='poster_asset_ids'));assert.equal(draft.live_id,null);
        await h.upload(e,0,h.files.poster2);await h.upload(e,0,h.files.poster3);
      }else if(slot==='catalog_cover'){await field(e,'封面主文案（选填）').fill('独立企业验收');await field(e,'封面次文案（选填）').fill('三板块专属目录');await h.upload(e,0,h.files.cover);}
      else if(slot==='case_header'){await field(e,'案例页标题').fill('合作案例');await field(e,'标题说明').fill('独立测试企业的案例');for(const [k,t] of [['prd_custom','定制'],['prd_other','其他']]){await field(e,'分类标识').fill(k);await field(e,'分类显示名称').fill(t);await button(e,'新增分类').click();}}
      else {await field(e,'邮箱（选填）').fill('qa-contact@example.invalid');}
      await h.save(e);await h.publish(p,addr);
    }
    await authorizePublishedPages();
    await h.open(h.V,'/catalog');await h.V.locator('.board-tabs button').first().waitFor();
    assert.deepEqual(await h.V.locator('.board-tabs button').allTextContents(),['护肤','彩妆','香氛']);
    assert.equal(await h.V.locator('.catalog-cover').count(),0);
    return '独立空库通过 UI 配置 3 板块、海报、封面、联系与案例筛选；1 张海报草稿被阻止发布，3 张后确认成功';
  });
}
async function audit(){
  await h.runCase('PRD-02',async()=>{
    const {names,posters}=h.read('sample-before.json');
    assert.deepEqual(await publicSummary(h.S,h.sample),{names,posters});
    const second=await publicSummary(h.V,h.base);
    assert.deepEqual(second.names,['护肤','彩妆','香氛']);assert.equal(second.posters.length,3);
    await h.open(h.V,'/contact');
    await h.V.getByRole('heading',{name:'服务与合作',exact:true}).waitFor();
    assert.equal(await button(h.V,'预约配方师沟通').count(),0,'公开联系页不再显示预约按钮');
    const publishedContact=await h.V.evaluate(()=>fetch('/api/public/pages/contact').then(response=>response.json()));
    assert.equal(publishedContact.body.business_contact.email,'qa-contact@example.invalid');
    return '同一构建在两个本机独立企业库：新企业 3 板块、3 张海报和自己的联系邮箱，样例企业的板块与海报未变。';
  });
}
try{
 if(['catalog','revisions','audit'].includes(stage))await authorizePublishedPages();
 if(stage==='setup')await setup();
 if(stage==='catalog')await(await import('./prd-catalog.e2e.mjs')).runCatalog(h);
 if(stage==='public')await(await import('./prd-public.e2e.mjs')).runPublic(h);
 if(stage==='revisions'){await h.roles();await(await import('./prd-revisions.e2e.mjs')).runRevisions(h);}
 if(stage==='products'||stage==='governance'){
   h.require(h.places?.a&&h.places?.b&&h.places?.c,'需要成功的一次性企业目录配置');
   h.A=await h.newPage('A');
   await h.roles();
   // Draft and unlisted-item checks require an authenticated visitor to reach the 404 response.
   await authorizePublishedPages();
   if(stage==='products')await(await import('./prd-products.e2e.mjs')).runProducts(h);else await(await import('./prd-governance.e2e.mjs')).runGovernance(h);
 }
 if(stage==='item-wizards'){
   h.E=await h.newPage('E');await(await import('./prd-item-wizards.e2e.mjs')).runItemWizards(h);
 }
 if(stage==='audit')await audit();
 if(h.results.some(r=>r.status==='FAIL'))process.exitCode=1;
}catch(e){console.error('Stage interrupted before completion:',e.name,String(e.message).replace(/(fill\()[^)]*/g,'$1[private]').slice(0,400));process.exitCode=2;}
finally{
 try{
   if(pageVisitor)await h.runCase('VISITOR-CLEANUP',()=>h.enableVisitor(pageVisitor,false));
   if(h.results.some(result=>result.status==='FAIL'))process.exitCode=1;
 }finally{await h.browser.close();}
 console.log('Terminal case records:',h.results.length, 'browser',h.version);
}
