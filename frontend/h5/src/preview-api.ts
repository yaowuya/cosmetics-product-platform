import { readResponse, sameOriginApiPath, type Body, type PreviewSnapshot, type PublicItem } from '../../shared/contracts.ts';

/** Reject incomplete or malformed item and revision parameters without sending a request. */
export function validSelection(id:string,revision:string):boolean {
  return /^[1-9]\d{0,18}$/.test(id)&&/^(0|[1-9]\d{0,18})$/.test(revision)&&BigInt(id)<=9223372036854775807n&&BigInt(revision)<=9223372036854775807n;
}

/** Limit published preview selectors to the positive sequence range used by the backend. */
export function validPublishedSelection(id: string, seq: string): boolean {
  return validSelection(id, '0') && seq === seq.trim() && /^[1-9][0-9]{0,9}$/.test(seq) && Number(seq) <= 2147483647;
}

/** A stale response is ignored even when the user switches away and back to the same snapshot. */
export function requestMatches(current:{id:string;revision:string;seq?:string;generation:number}, delivered:typeof current):boolean {
  return current.id===delivered.id && current.revision===delivered.revision && current.seq===delivered.seq && current.generation===delivered.generation;
}

/** Use the protected same-origin route and never fall back to the public client. */
export async function loadPreview(id:string,revision:string,signal?:AbortSignal,seq=''):Promise<PreviewSnapshot> {
  if(seq ? revision || !validPublishedSelection(id,seq) : !validSelection(id,revision)) {
    throw new TypeError('指定版本无效，请从后台重新打开预览。');
  }
  const selection = seq ? `seq=${seq}` : `revision=${revision}`;
  const path=sameOriginApiPath(`/api/admin/items/${id}/preview?${selection}`,'/api/admin/');
  const data=await readResponse<PreviewSnapshot>(await fetch(path,{method:'GET',credentials:'same-origin',redirect:'error',cache:'no-store',signal}));
  if(!data || data.id!==id || (seq ? data.seq!==Number(seq) : data.revision!==revision || data.seq!==undefined)) {
    throw new TypeError('预览响应和请求的版本不一致。');
  }
  return data;
}

/** Map saved asset IDs to the same view shape as public data without widening their permissions. */
export function previewItem(snapshot:PreviewSnapshot):PublicItem {
  function remap(record:Body):Body {
    const output:Body={};
    for(const [key,val] of Object.entries(record)){
      if(key.endsWith('_asset_id')&&typeof val==='string')output[key.slice(0,-3)+'_url']=snapshot.media_urls[val];
      else if(key.endsWith('_asset_ids')&&Array.isArray(val))output[key.slice(0,-4)+'_urls']=val.flatMap(id=>typeof id==='string'&&snapshot.media_urls[id]?[snapshot.media_urls[id]]:[]);
      else if(Array.isArray(val))output[key]=val.map(row=>row&&typeof row==='object'&&!Array.isArray(row)?remap(row as Body):row);
      else output[key]=val;
    }
    return output;
  }
  return {id:snapshot.id,body:remap(snapshot.body)};
}
