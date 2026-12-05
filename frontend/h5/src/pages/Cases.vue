<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref } from 'vue';
import { CASE_KEY, inputText, prefs, queryValue, refreshVisibleItems, remember } from '../browse.ts';
import { publicGet } from '../public-api.ts';
import { useOpeningGet } from '../use-published-page.ts';
import { ApiError, message, rows, text, withQuery, type Body, type Page, type PublicItem, type PublicPage } from '../../../shared/contracts.ts';
import CaseView from '../views/CaseView.vue';
import PageContent from '../views/PageContent.vue';
import ShowcaseNav from '../views/ShowcaseNav.vue';

const detailRoute=location.pathname.replace(/\/$/,'')==='/cases/detail', detail=ref<PublicItem|null>(null);
const header=ref<Body>({}), filter=ref(''),q=ref(''),items=ref<PublicItem[]>([]),total=ref(0),page=ref(1),content=ref<HTMLElement|null>(null);
const choices=computed(()=>rows(header.value.filters)), loading=ref(true),error=ref('');
const saved=prefs(CASE_KEY,{filter:'',q:'',scroll:0});let generation=0,timer:ReturnType<typeof setTimeout>|undefined;
let rechecking=false;
let listRequest: AbortController | undefined;
const casePageSize=20;
const openingGet = useOpeningGet();
function persist(){if(!detailRoute)remember(CASE_KEY,{filter:filter.value,q:q.value,scroll:content.value?.scrollTop??0});}
function casePagePath(tag:string,keyword:string,position:number,size=casePageSize){
  return withQuery('/api/public/cases',{tag,q:keyword.trim(),page:position,page_size:size});
}
async function list(append = false, get = publicGet) {
  clearTimeout(timer);
  const run = ++generation;
  listRequest?.abort();
  listRequest = new AbortController();
  loading.value = true;
  error.value = '';
  const target = append ? page.value + 1 : 1;
  if (!append) {
    items.value = [];
    page.value = 1;
    total.value = 0;
  }
  try {
    const response = await get<Page<PublicItem>>(casePagePath(filter.value, q.value, target), listRequest.signal);
    if (run !== generation || !response) return;
    items.value = append ? [...items.value, ...response.items] : response.items;
    total.value = response.total;
    page.value = target;
  } catch (cause) {
    if (run === generation) error.value = message(cause);
  } finally {
    if (run === generation) loading.value = false;
  }
}
async function load() {
  const run = generation;
  error.value = '';
  loading.value = true;
  try {
    if (detailRoute) {
      const id = queryValue('id');
      if (!/^[1-9]\d*$/.test(id)) throw new ApiError(404, 'not_found', '内容不存在');
      detail.value = await openingGet<PublicItem>(`/api/public/cases/${id}`) ?? null;
      return;
    }
    header.value = (await openingGet<PublicPage>('/api/public/pages/cases'))?.body ?? {};
    if (run !== generation) return;
    filter.value = choices.value.some(row => row.key === saved.filter) ? saved.filter : '';
    q.value = saved.q;
    const initialList = list(false, openingGet);
    const listRun = generation;
    await initialList;
    await nextTick();
    if (listRun === generation && content.value) content.value.scrollTop = saved.scroll;
  } catch (cause) {
    if (run === generation) error.value = message(cause);
  } finally {
    // Once the list starts, its current search owns the loading indicator.
    if (run === generation) loading.value = false;
  }
}

/** Refresh the visible slice in place, unless the visitor chooses a newer filter or search. */
async function refresh(){
  if(detailRoute||loading.value||rechecking)return;
  if(error.value){await load();return;}
  rechecking=true;
  const run=generation;
  try{
    const nextHeader=(await publicGet<PublicPage>('/api/public/pages/cases'))?.body??{};
    if(run!==generation)return;
    const tag=rows(nextHeader.filters).some(row=>row.key===filter.value)?filter.value:'';
    const lastPage=tag===filter.value?page.value:1;
    const keyword=q.value;
    const result=await refreshVisibleItems(lastPage*casePageSize,
      (position,size)=>publicGet<Page<PublicItem>>(casePagePath(tag,keyword,position,size)),()=>run===generation);
    if(!result||run!==generation)return;
    header.value=nextHeader;
    filter.value=tag;
    items.value=result.items;
    total.value=result.total;
    page.value=Math.max(1,Math.min(lastPage,Math.ceil(result.total/casePageSize)));
    persist();
  }catch{/* Keep the current case results available when a background check fails. */}
  finally{rechecking=false;}
}
function search(event: InputEvent | CompositionEvent) {
  // 只用已确认的词查询；部分浏览器在 compositionend 后还会发送同值的 input。
  if ('isComposing' in event && event.isComposing) return;
  const value = inputText(event);
  if (q.value === value) return;
  ++generation; listRequest?.abort(); clearTimeout(timer); q.value = value; loading.value = true; items.value = []; persist();
  timer = setTimeout(() => void list(), 160);
}
function select(value:string){filter.value=value;persist();void list();}
function reset(){q.value='';select('');}
onMounted(load);onActivated(refresh);onBeforeUnmount(()=>{++generation;listRequest?.abort();clearTimeout(timer);persist();});
</script>
<template>
 <div class="mobile-page"><main ref="content" class="mobile-main cases-page" @scroll="persist">
  <template v-if="detailRoute"><CaseView v-if="detail" :item="detail" mode="detail"/><div v-else class="h5-empty" :role="error?'alert':'status'">{{error||'正在加载案例…'}} <a v-if="error" href="/cases" class="h5-soft">返回品牌案例</a></div></template>
  <template v-else><PageContent section="cases" :body="header"/><div class="cases-tools"><label class="h5-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/></svg>
    <!-- uni-input 延迟同步外部 value；原生绑定让可见文字与恢复或清空后的查询条件同步。 -->
    <component :is="'input'" :value="q" type="text" role="searchbox" inputmode="search" enterkeyhint="search" maxlength="140"
      aria-label="搜索品牌、产品或功效案例" placeholder="搜索品牌、产品或功效案例" @input="search" @compositionend="search" />
    <component :is="'button'" v-if="q" type="button" aria-label="清空案例搜索" @click.prevent="reset">×</component></label>
  <nav class="case-filters" aria-label="案例分类"><component :is="'button'" type="button" :aria-pressed="!filter" @click="select('')">全部案例</component><component :is="'button'" v-for="entry in choices" :key="text(entry.key)" type="button" :aria-pressed="filter===entry.key" @click="select(text(entry.key))">{{text(entry.label)}}</component></nav></div>
  <section class="case-results"><div v-if="error" class="h5-empty" role="alert">{{error}} <component :is="'button'" type="button" class="h5-soft" @click="load">重试</component></div><template v-else><CaseView v-if="items[0]" mode="featured" :item="items[0]"/><template v-if="items.length>1"><h2 class="cases-grid-title">更多品牌案例</h2><div class="case-grid"><CaseView v-for="entry in items.slice(1)" :key="entry.id" :item="entry" mode="card"/></div></template><p v-if="loading" class="h5-empty" role="status">正在加载案例…</p><div v-else-if="!items.length" class="h5-empty"><strong>{{q?'没有找到相关案例':'暂无展示案例'}}</strong><component :is="'button'" v-if="q||filter" type="button" class="h5-soft" @click="reset">重新查找</component></div><component :is="'button'" v-else-if="items.length<total" class="h5-more" type="button" @click="list(true)">加载更多</component></template></section></template>
 </main><ShowcaseNav v-if="!detailRoute" current="cases"/></div>
</template>
