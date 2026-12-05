/** Use the system clipboard when permitted; display the selected-text fallback when unavailable. */
export async function copyText(value:string):Promise<boolean> {
  try{if(!value||!navigator.clipboard)return false;await navigator.clipboard.writeText(value);return true;}catch{return false;}
}

/** Return from an actual same-origin visit; deep links retain a reliable named fallback. */
export function goBack(fallback:string) {
  if(document.referrer && new URL(document.referrer).origin===window.location.origin && history.length>1) history.back();
  else window.location.assign(fallback);
}

/** Only show device options for genuinely reachable telephone or email values. */
export function phoneHref(number:string):string {return `tel:${number.replace(/[^\d+]/g,'')}`;}

let switching = false;
/**
 * Normal clicks reuse the mounted tab. Other link gestures keep browser behavior.
 * A link to the current tab only cancels the default navigation.
 */
export function openTab(event:MouseEvent, href:string, isCurrent=false) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (isCurrent || switching) return;
  switching = true;
  uni.switchTab({
    url: href,
    fail: () => window.location.assign(href),
    complete: () => { switching = false; },
  });
}
