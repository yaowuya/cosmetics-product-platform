<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElDrawer } from 'element-plus';
import { message, rows, withQuery, type CatalogNode } from '../../../shared/contracts.ts';
import { boardIconPaths } from '../../../shared/board-icons.ts';
import { draftImage, moveWithinParent, nodePath, useEditor } from '../editor.ts';
import { h5Path } from '../visitor.ts';
import { request } from '../session.ts';
import History from '../panels/History.vue';
import Release from '../panels/Release.vue';

const {item,body,pending,busy,error,note,conflict,dirty,accept,load,save,choose}=useEditor();
const route=useRoute();
const tab=ref(route.query.tab==='release'?'release':route.query.tab==='history'?'history':'edit');
const levels={board:'业务板块',category:'分类',subcategory:'细分类'};
const all=computed(()=>rows(body.value.nodes).map(row=>row as unknown as CatalogNode));
const byId=computed(()=>new Map(all.value.map(node=>[node.id,node])));
/** Group siblings once so the board list, the category table and the order controls share one ordering. */
const childrenByParent=computed(()=>{
  const map=new Map<string|null,CatalogNode[]>();
  for(const node of all.value){const parent=node.parent_id||null;const siblings=map.get(parent);if(siblings)siblings.push(node);else map.set(parent,[node]);}
  for(const siblings of map.values())siblings.sort((a,b)=>a.sort_order-b.sort_order);
  return map;
});
const childrenOf=(id:string|null)=>childrenByParent.value.get(id)??[];
const boards=computed(()=>childrenOf(null));
/** Keep the chosen board while it exists; a reload, save or restore falls back to the first one. */
const selected=ref('');
const activeBoard=computed(()=>boards.value.find(board=>board.id===selected.value)??boards.value[0]??null);
const categories=computed(()=>activeBoard.value?childrenOf(activeBoard.value.id):[]);
const expanded=ref(new Set<string>());
const query=ref('');
const keyword=computed(()=>query.value.trim());
interface TableRow{node:CatalogNode;nested:boolean;position:number;last:boolean;children:number;open:boolean;forced:boolean}
/** Show a category when it or one of its subcategories matches; a matching subcategory opens its parent. */
const visibleRows=computed<TableRow[]>(()=>{
  const list:TableRow[]=[];
  for(const [position,category] of categories.value.entries()){
    const children=childrenOf(category.id);
    const selfMatches=!keyword.value||category.name.includes(keyword.value);
    const childMatches=children.filter(child=>child.name.includes(keyword.value));
    if(keyword.value&&!selfMatches&&!childMatches.length)continue;
    // A parent opened only to reveal a matching subcategory cannot be collapsed, so it gets no toggle.
    const forced=Boolean(keyword.value)&&!selfMatches;
    const open=forced||expanded.value.has(category.id);
    list.push({node:category,nested:false,position,last:position===categories.value.length-1,children:children.length,open,forced});
    if(!open)continue;
    for(const [childPosition,child] of children.entries()){
      if(keyword.value&&!selfMatches&&!child.name.includes(keyword.value))continue;
      list.push({node:child,nested:true,position:childPosition,last:childPosition===children.length-1,children:0,open:false,forced:false});
    }
  }
  return list;
});
const categoryCount=computed(()=>visibleRows.value.filter(row=>!row.nested).length);

type DrawerState={mode:'create';parentId:string|null}|{mode:'edit';nodeId:string;iconAssetId?:string};
const drawer=ref<DrawerState|null>(null),drawerOpen=ref(false);
const name=ref(''),enabled=ref(true),drawerError=ref('');
const editState=computed(()=>drawer.value?.mode==='edit'?drawer.value:undefined);
const editing=computed(()=>editState.value?byId.value.get(editState.value.nodeId):undefined);
const drawerIcon=computed(()=>draftImage(item.value,editState.value?.iconAssetId,pending.value));
const parentNode=computed(()=>drawer.value?.mode==='create'&&drawer.value.parentId?byId.value.get(drawer.value.parentId):undefined);
const targetLevel=computed(()=>{
  if(drawer.value?.mode==='edit')return editing.value?.level??'board';
  return parentNode.value?.level==='board'?'category':parentNode.value?.level==='category'?'subcategory':'board';
});
const drawerTitle=computed(()=>drawer.value?`${drawer.value.mode==='edit'?'编辑':'新建'}${levels[targetLevel.value]}`:'');
const drawerEyebrow=computed(()=>targetLevel.value==='board'?'SECTOR RECORD':'CATEGORY RECORD');
const drawerLocation=computed(()=>{
  if(!drawer.value)return '';
  const anchor=drawer.value.mode==='edit'?drawer.value.nodeId:drawer.value.parentId;
  return anchor?`位置：${nodePath(all.value,anchor)}`:'位置：顶层';
});

const previewSource=ref<'draft'|'live'>('draft');
const preview=computed(()=>{
  // 线上版本使用访客页面及其独立登录。编辑预览只读取指定的草稿修订。
  if(previewSource.value==='live')return item.value?.live_id?h5Path('/catalog'):'';
  return item.value?.draft?h5Path(withQuery('/preview',{id:item.value.id,revision:item.value.revision})):'';
});

function toggle(id:string){const next=new Set(expanded.value);if(next.has(id))next.delete(id);else next.add(id);expanded.value=next;}
function shift(id:string,step:-1|1){body.value.nodes=moveWithinParent(all.value,id,step);}
function openCreate(parentId:string|null){drawer.value={mode:'create',parentId};name.value='';enabled.value=true;drawerError.value='';drawerOpen.value=true;}
function closeDrawer(){drawerOpen.value=false;}
/** Save the icon reference in this drawer's working copy until the user confirms. */
function openEdit(node:CatalogNode){
  drawer.value={mode:'edit',nodeId:node.id,iconAssetId:node.icon_asset_id};
  name.value=node.name;enabled.value=Boolean(node.enabled);drawerError.value='';drawerOpen.value=true;
}

/** Reserve a stable node ID and apply it to the working copy while the submitting drawer is open. */
async function add(title:string,parentId:string|null){
  const parent=parentId?byId.value.get(parentId):undefined;
  if(!item.value||parent?.level==='subcategory')return;
  const state=drawer.value;
  const stillOpen=()=>drawerOpen.value&&drawer.value===state;
  busy.value=true;drawerError.value='';error.value='';
  try{
    const result=await request<{id:string}>('/api/admin/directory/nodes','POST',{});
    if(!stillOpen())return;
    const level=parent?.level==='board'?'category':parent?.level==='category'?'subcategory':'board';
    body.value.nodes=[...all.value,{id:result.id,parent_id:parentId,level,name:title,enabled:enabled.value,sort_order:childrenOf(parentId).length}];
    query.value='';
    if(level==='board')selected.value=result.id;
    else{const next=new Set(expanded.value);next.add(parentId!);expanded.value=next;}
    drawerOpen.value=false;
  }catch(cause){if(stillOpen())drawerError.value=message(cause);}
  finally{busy.value=false;}
}
/** Apply a drawer submission to the working copy; only the page-level save persists it. */
async function submit(){
  const state=drawer.value;
  if(!state||!drawerOpen.value||busy.value)return;
  const title=name.value.trim();
  if(!title){drawerError.value='请填写名称。';return;}
  if(state.mode==='edit'){
    const node=editing.value;
    if(node){
      node.name=title;node.enabled=enabled.value;
      if(state.iconAssetId===undefined)delete node.icon_asset_id;
      else node.icon_asset_id=state.iconAssetId;
    }
    drawerOpen.value=false;
    return;
  }
  await add(title,state.parentId);
}
/** Apply the upload only to this open drawer. A failure in it is shown above the overlay. */
async function changeIcon(event:Event){
  const state=editState.value;
  // Without a new file, choose does not clear the page's prior save error.
  if(!state||busy.value||!drawerOpen.value||!(event.currentTarget as HTMLInputElement).files?.length)return;
  const stillOpen=()=>drawerOpen.value&&editState.value===state;
  drawerError.value='';
  await choose(event,id=>{if(stillOpen())state.iconAssetId=id;});
  if(error.value){
    if(stillOpen())drawerError.value=error.value;
    error.value='';
  }
}
function clearIcon(){const state=editState.value;if(state)delete state.iconAssetId;}
function refresh(){return load('/api/admin/config/directory');}
async function reset(){if(!dirty.value||globalThis.confirm('确定丢弃本地修改并重新加载？'))await refresh();}
onMounted(refresh);
onBeforeUnmount(()=>{drawer.value=null;});
</script>
<template>
 <div class="admin-directory">
 <header class="page-head">
  <div><h1>板块与分类</h1><p class="muted">维护前台产品目录的一级业务板块与二级细分功效分类，支持排序、显隐切换与草稿保存。</p></div>
  <div v-if="item" class="toolbar">
   <button type="button" class="btn" :disabled="busy" @click="save()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6"/></svg>保存草稿</button>
   <button type="button" class="btn primary" :disabled="busy||!activeBoard" @click="openCreate(activeBoard.id)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14 M5 12h14"/></svg>新增分类</button>
  </div>
 </header>
 <p v-if="note" class="notice" role="status">{{note}}</p><p v-if="error" class="inline-error" role="alert">{{error}} <button type="button" class="btn link" @click="reset">{{conflict?'重新核对':'重试'}}</button></p>
 <nav v-if="item" class="seg" aria-label="目录维护"><button v-for="[key,label] in [['edit','目录结构'],['release','发布检查'],['history','版本记录']]" :key="key" type="button" :aria-pressed="tab===key" @click="tab=key">{{label}}</button></nav>
 <div v-if="tab==='edit'&&item" class="directory-workspace">
  <section class="card sector-panel" aria-label="业务板块">
   <div class="card-head"><div><h2>业务板块</h2><small>一级大类 · 点击切换右侧分类</small></div><button type="button" class="btn small" :disabled="busy" @click="openCreate(null)">新增板块</button></div>
   <p v-if="!boards.length" class="card-empty">还没有业务板块。先新增一个板块。</p>
   <ul v-else class="sector-list">
    <li v-for="(board,index) in boards" :key="board.id" class="sector-row" :class="{active:board.id===activeBoard?.id}">
     <button type="button" class="sector-select" :aria-pressed="board.id===activeBoard?.id" @click="selected=board.id">
      <svg v-if="!draftImage(item,board.icon_asset_id,pending)" class="board-mark" viewBox="0 0 24 24" aria-hidden="true"><path v-for="(d,pathIndex) in boardIconPaths(board.name)" :key="pathIndex" :d="d"/></svg>
      <img v-else :src="draftImage(item,board.icon_asset_id,pending)" class="detail-image" alt="">
      <span class="sector-copy"><span class="sector-name"><strong>{{board.name}}</strong><span class="pill" :class="board.enabled?'live':'off'">{{board.enabled?'显示':'隐藏'}}</span></span><small>{{childrenOf(board.id).length}} 个分类</small></span>
     </button>
     <div class="sector-actions">
      <button type="button" class="icon-btn" :aria-label="`上移 ${board.name}`" :disabled="index===0" @click="shift(board.id,-1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5 M6 11l6-6 6 6"/></svg></button>
      <button type="button" class="icon-btn" :aria-label="`下移 ${board.name}`" :disabled="index===boards.length-1" @click="shift(board.id,1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14 M6 13l6 6 6-6"/></svg></button>
      <button type="button" class="btn small" :disabled="busy" @click="openEdit(board)">编辑</button>
     </div>
    </li>
   </ul>
  </section>
  <section class="card category-panel" aria-label="分类">
   <div class="card-head">
    <div class="category-title"><h2>{{activeBoard?`${activeBoard.name} · 分类`:'分类'}}</h2><span class="pill count-chip">{{categoryCount}} 项</span></div>
    <label class="category-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg><input v-model="query" type="search" placeholder="搜索分类名称" aria-label="搜索分类名称" :disabled="!activeBoard"></label>
   </div>
   <div class="table-frame">
    <table class="category-table">
     <thead><tr><th scope="col">排序</th><th scope="col">分类名称</th><th scope="col">前台展示</th><th scope="col" class="end">操作</th></tr></thead>
     <tbody>
      <tr v-for="row in visibleRows" :key="row.node.id">
       <td><div class="order-cell"><span v-if="!row.nested" class="order-no">{{String(row.position+1).padStart(2,'0')}}</span>
        <button type="button" class="icon-btn" :aria-label="`上移 ${row.node.name}`" :disabled="Boolean(keyword)||row.position===0" @click="shift(row.node.id,-1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5 M6 11l6-6 6 6"/></svg></button>
        <button type="button" class="icon-btn" :aria-label="`下移 ${row.node.name}`" :disabled="Boolean(keyword)||row.last" @click="shift(row.node.id,1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14 M6 13l6 6 6-6"/></svg></button></div></td>
       <td><div class="name-cell" :class="{nested:row.nested}">
        <button v-if="row.children&&!row.forced" type="button" class="icon-btn" :aria-expanded="row.open" :aria-label="`${row.open?'收起':'展开'} ${row.node.name} 的细分类`" @click="toggle(row.node.id)"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="row.open?'m6 9 6 6 6-6':'m9 6 6 6-6 6'"/></svg></button>
        <svg v-else-if="row.forced" class="toggle-static" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        <span v-else class="toggle-gap"></span>
        <strong>{{row.node.name}}</strong><small v-if="row.children">{{row.children}} 个细分类</small></div></td>
       <td><span class="pill" :class="row.node.enabled?'live':'off'">{{row.node.enabled?'前台显示':'已隐藏'}}</span></td>
       <td class="end"><div class="row-actions">
        <button type="button" class="btn small" @click="row.node.enabled=!row.node.enabled">{{row.node.enabled?'隐藏':'显示'}}</button>
        <button type="button" class="btn small" :disabled="busy" @click="openEdit(row.node)">编辑</button>
        <button v-if="!row.nested" type="button" class="btn small" :disabled="busy" @click="openCreate(row.node.id)">新增细分类</button></div></td>
      </tr>
     </tbody>
    </table>
   </div>
   <p v-if="!visibleRows.length" class="card-empty">{{!activeBoard?'先在左侧新增一个业务板块。':keyword?'没有匹配的分类。':'该板块下还没有分类。'}}</p>
  </section>
 </div>
 <aside v-if="tab==='edit'&&item" class="preview-panel stack">
  <h2>H5 目录预览</h2>
  <div class="seg" aria-label="预览来源"><button type="button" :aria-pressed="previewSource==='draft'" @click="previewSource='draft'">编辑预览</button><button type="button" :aria-pressed="previewSource==='live'" :disabled="!item.live_id" @click="previewSource='live'">线上版本</button></div>
  <p v-if="previewSource==='live'" class="muted">线上页面需要访客账号，请在 H5 中登录。</p>
  <iframe v-if="preview" :key="preview" :src="preview" :title="previewSource==='live'?'线上 H5':'已保存目录草稿预览'" referrerpolicy="no-referrer"></iframe>
  <p v-else class="empty">{{previewSource==='live'?'目录发布后可在此查看。':'保存目录草稿后可在此预览。'}}</p>
 </aside>
 <Release v-if="item&&tab==='release'" :item="item" :dirty="dirty" @changed="refresh"/>
 <History v-if="item&&tab==='history'" :item="item" @restored="row=>{accept(row);tab='edit';note='目录历史已恢复为草稿。'}"/>
 <ElDrawer v-model="drawerOpen" :title="drawerTitle" direction="rtl" size="min(512px, 100vw)" class="directory-drawer" :close-on-click-modal="false" append-to-body destroy-on-close @close="closeDrawer" @closed="!drawerOpen && (drawer=null)">
  <template #header="{ titleId }"><div class="drawer-heading"><span class="drawer-eyebrow">{{drawerEyebrow}}</span><strong :id="titleId" role="heading" aria-level="2">{{drawerTitle}}</strong></div></template>
  <form v-if="drawer" id="directory-node-form" class="stack" @submit.prevent="submit">
   <p class="muted">{{drawerLocation}}</p>
   <label class="field">名称<input v-model.trim="name" required :disabled="busy"></label>
   <label class="check"><input v-model="enabled" type="checkbox" :disabled="busy">在前台产品目录中公开显示</label>
   <div v-if="editing?.level==='board'" class="field">板块图标
    <div class="icon-row">
     <svg v-if="!drawerIcon" class="board-mark" viewBox="0 0 24 24" aria-hidden="true"><path v-for="(d,pathIndex) in boardIconPaths(editing.name)" :key="pathIndex" :d="d"/></svg>
     <img v-else :src="drawerIcon" class="detail-image" alt="板块图标">
     <label class="btn">更换图标<input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy" @change="changeIcon"></label>
     <button v-if="editState?.iconAssetId" type="button" class="btn link" :disabled="busy" @click="clearIcon">恢复原型图标</button>
    </div>
   </div>
   <p v-if="drawerError" class="inline-error" role="alert">{{drawerError}}</p>
  </form>
  <template #footer><div class="toolbar"><button type="button" class="btn" :disabled="busy" @click="closeDrawer">取消</button><button type="submit" form="directory-node-form" class="btn primary" :disabled="busy">{{drawer?.mode==='create'?'添加到草稿':'完成'}}</button></div></template>
 </ElDrawer>
 </div>
</template>
<style scoped>
.directory-workspace{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px;align-items:start;margin-bottom:16px}
.admin-directory > .seg{width:fit-content}
.page-head .toolbar{flex:none;flex-wrap:nowrap}
.card{border:1px solid var(--line);border-radius:var(--radius);background:#fff;overflow:hidden;min-width:0}
.sector-panel{grid-column:span 4}
.category-panel{grid-column:span 8}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 16px;background:var(--soft);border-bottom:1px solid var(--line)}
.card-head h2{font-size:17px}
.card-head small{display:block;margin-top:2px}
.category-panel .card-head{background:#fff}
.pill.off{color:var(--muted)}
.pill.count-chip{background:var(--accent);color:var(--blue)}
.card-empty{padding:28px 16px;text-align:center;color:var(--muted)}
.sector-list{list-style:none;margin:0;padding:0}
.sector-row{display:flex;align-items:center;gap:8px;padding:12px;border-bottom:1px solid var(--line);border-left:4px solid transparent}
.sector-row:last-child{border-bottom:0}
.sector-row:hover{background:var(--frame)}
.sector-row.active{background:color-mix(in srgb,var(--accent) 40%,#fff);border-left-color:var(--blue)}
.sector-select{display:flex;align-items:center;gap:10px;flex:1;min-width:0;padding:0;border:0;background:transparent;text-align:left}
.sector-copy{display:grid;gap:1px;min-width:0}
.sector-name{display:flex;align-items:center;gap:6px;min-width:0}
.sector-name strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sector-select .detail-image{width:26px;height:26px;max-height:none;flex:none}
.sector-actions{display:flex;align-items:center;gap:2px;flex:none}
.board-mark{width:22px;height:22px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.btn.small{min-height:30px;padding:3px 10px;font-size:12px}
.icon-btn{display:inline-grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--muted)}
.icon-btn:hover:not(:disabled){background:var(--soft);color:var(--blue)}
.icon-btn svg,.page-head .btn svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.category-title{display:flex;align-items:center;gap:10px;min-width:0}
.category-search{display:flex;align-items:center;gap:8px;width:min(100%,260px);padding:3px 12px;border:1px solid var(--line);border-radius:999px;background:#fff}
.category-search:focus-within{border-color:var(--blue)}
.category-search svg{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round}
.admin-directory .category-search input{width:100%;min-height:30px;padding:2px 0;border:0;border-radius:0;background:transparent;outline:0}
.category-table{width:100%;border-collapse:collapse;text-align:left}
.category-table th{padding:10px 12px;background:var(--soft);border-bottom:1px solid var(--line);color:var(--muted);font-size:13px;font-weight:600;white-space:nowrap}
.category-table td{padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:middle}
.category-table tbody tr:last-child td{border-bottom:0}
.category-table tbody tr:hover td{background:var(--frame)}
.category-table .end{text-align:right}
.order-cell,.name-cell,.row-actions{display:flex;align-items:center;gap:6px}
.order-no{width:24px;color:var(--muted);font-family:ui-monospace,Consolas,monospace}
.name-cell strong{font-weight:600}
.name-cell.nested{padding-left:32px}
.name-cell small{white-space:nowrap}
.toggle-gap{width:26px;flex:none}
.toggle-static{width:16px;height:16px;margin:5px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;color:var(--muted)}
.row-actions{justify-content:flex-end;flex-wrap:wrap}
.admin-directory > .preview-panel{position:static}
.admin-directory > .preview-panel iframe{margin-inline:auto}
.toolbar{justify-content:flex-end;margin:0}
label.btn{position:relative;overflow:hidden}label.btn input{position:absolute;inset:0;opacity:0;cursor:pointer}
.check{display:flex;align-items:center;gap:8px;font-weight:600}
.icon-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.drawer-heading{display:grid;gap:4px}
.drawer-eyebrow{font:600 11px/1.4 ui-monospace,monospace;letter-spacing:.14em;color:var(--blue)}
.drawer-heading strong{font-size:20px;font-weight:650;color:var(--ink)}
:global(.el-drawer.directory-drawer){--form-inset:24px;color:var(--ink)}
:global(.directory-drawer .el-drawer__header){margin:0;padding:18px var(--form-inset);border-bottom:1px solid var(--line)}
:global(.directory-drawer .el-drawer__body){padding:var(--form-inset)}
:global(.directory-drawer .el-drawer__footer){padding:16px var(--form-inset);border-top:1px solid var(--line)}
@media (max-width:1100px){.sector-panel,.category-panel{grid-column:1 / -1}}
</style>
