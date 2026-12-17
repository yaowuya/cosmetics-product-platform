import { withQuery, type CatalogNode, type Page, type PublicItem } from '../../shared/contracts.ts';
import type { FormulaCode } from '../../shared/product-presentation.ts';

export type ReadCardCodes = (id: string) => Promise<FormulaCode[] | undefined>;

/** 一次目录浏览内共用编号请求；离开目录后结束队列，下次激活重新检查发布内容。 */
export function createCardCodeReader(read: (id: string, signal: AbortSignal) => Promise<FormulaCode[] | undefined>) {
  const controller = new AbortController();
  const cached = new Map<string, FormulaCode[]>();
  const pending = new Map<string, ReturnType<ReadCardCodes>>();
  // 快速滚动时也只并行补四款，且不保留产品的完整详情。
  const slots = Array.from({ length: 4 }, () => Promise.resolve());
  let nextSlot = 0;

  const load: ReadCardCodes = id => {
    if (controller.signal.aborted) return Promise.resolve(undefined);
    const saved = cached.get(id);
    if (saved) return Promise.resolve(saved);
    const existing = pending.get(id);
    if (existing) return existing;

    const slot = nextSlot;
    nextSlot = (nextSlot + 1) % slots.length;
    const job = slots[slot].then(async () => {
      if (controller.signal.aborted) return undefined;
      const codes = await read(id, controller.signal);
      if (controller.signal.aborted) return undefined;
      if (codes) {
        cached.set(id, codes);
        // 保留最近一轮访问的 100 款，和目录刷新单批 API 上限一致。
        const oldest = cached.keys().next().value;
        if (cached.size > 100 && oldest !== undefined) cached.delete(oldest);
      }
      return codes;
    }).catch(() => undefined).finally(() => { pending.delete(id); });

    pending.set(id, job);
    slots[slot] = job.then(() => undefined);
    return job;
  };

  return { load, dispose() { controller.abort(); cached.clear(); } };
}

/** Use the current node's complete enabled path, not a guessed label or demo hierarchy. */
export function children(nodes:CatalogNode[],id:string|null) {
  return nodes.filter(node=>(node.parent_id||null)===id&&node.enabled!==false).sort((a,b)=>a.sort_order-b.sort_order);
}

export const PRODUCT_PAGE_SIZE=20;

/** Keyword search is scoped to the current board, not the previously selected category. */
export function queryFor(board:string,node:string,keyword:string,page=1,pageSize=PRODUCT_PAGE_SIZE) {
  return withQuery('/api/public/products',{board_id:board,node_id:keyword.trim()?undefined:node,q:keyword.trim(),page,page_size:pageSize});
}

/** Allow a late response to update only the request that actually triggered it. */
export function acceptResponse(previous:number,current:number):boolean {return previous===current;}

/** Refresh only the already loaded rows, fetching sequential batches up to the API's limit. */
export async function refreshVisibleItems(
  capacity:number,
  readPage:(page:number,size:number)=>Promise<Page<PublicItem>|undefined>,
  isCurrent:()=>boolean,
) {
  const size=Math.min(capacity,100);
  const items=new Map<string,PublicItem>();
  let total=0;
  for(let offset=0;offset<capacity&&isCurrent();offset+=size){
    const response=await readPage(offset/size+1,size);
    if(!response||!isCurrent())return;
    for(const item of response.items)items.set(item.id,item);
    total=response.total;
    if(response.items.length<size||offset+response.items.length>=total)break;
  }
  if(isCurrent())return {items:[...items.values()].slice(0,capacity),total};
}

/** uni-input emits detail.value rather than a native HTMLInputElement as currentTarget. */
export function inputText(event: unknown): string {
  const input = event as { detail?: { value?: unknown }; target?: { value?: unknown } };
  const value = input.detail?.value ?? input.target?.value;
  return typeof value === 'string' ? value : '';
}

/** Only effective directory nodes are ever restored when switching boards. */
export interface BoardView { category:string; fine:string; q:string; left:number; right:number }
export function selectBoard(nodes:CatalogNode[], board:string, saved?:Partial<BoardView>):BoardView {
  const list=children(nodes,board);
  const category=list.find(n=>n.id===saved?.category)?.id??list[0]?.id??'';
  const fine=children(nodes,category).find(n=>n.id===saved?.fine)?.id??'';
  const offset=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:0;
  return {category,fine,q:typeof saved?.q==='string'?saved.q:'',left:offset(saved?.left),right:offset(saved?.right)};
}

const CATALOG_BOARD_KEY='showcase/catalog-board';
let requestedCatalogBoard='';
const catalogBoardListeners=new Set<(name:string)=>void>();
/** 首页品类卡片登记目标板块；已挂载的目录立即响应，未挂载时由下次加载消费。 */
export function requestCatalogBoard(name:string){
  requestedCatalogBoard=name;
  // tab 切换失败时可能整页重载；同一标签页内保留一次目标板块。
  try{sessionStorage.setItem(CATALOG_BOARD_KEY,name);}catch{/* Storage is optional. */}
  for(const listener of catalogBoardListeners)listener(name);
}
/** 目录订阅品类跳转请求，返回取消订阅函数。 */
export function onCatalogBoardRequest(listener:(name:string)=>void){
  catalogBoardListeners.add(listener);
  return ()=>{catalogBoardListeners.delete(listener);};
}
/** 先查看目标板块，确认目录树能匹配后再消费。 */
export function peekCatalogBoard(){
  try{return sessionStorage.getItem(CATALOG_BOARD_KEY)??requestedCatalogBoard;}catch{return requestedCatalogBoard;}
}
/** 只消费一次，避免之后返回目录仍被带到旧目标。 */
export function takeCatalogBoard(){
  const name=peekCatalogBoard();
  requestedCatalogBoard='';
  try{sessionStorage.removeItem(CATALOG_BOARD_KEY);}catch{/* Storage is optional. */}
  return name;
}

export const CATALOG_KEY='showcase/catalog-view';
/** Persist only browse preferences for this tab, never content, identities or capabilities. */
export function prefs<T>(key:string,fallback:T):T {
  try { const value=sessionStorage.getItem(key);return value?{...fallback,...JSON.parse(value) as T}:fallback; } catch{return fallback;}
}
/** Keep the current tab's filters and scroll position for shallow detail return. */
export function remember(key:string,value:unknown) {try{sessionStorage.setItem(key,JSON.stringify(value));}catch{/* Storage is optional. */}}

/** Normalize query parameters from browser history aliases. */
export function queryValue(name:string):string {
  return typeof window==='undefined'?'':new URLSearchParams(window.location.search).get(name)??'';
}
