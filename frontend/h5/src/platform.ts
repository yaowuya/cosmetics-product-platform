/** Use the system clipboard when permitted; display the selected-text fallback when unavailable. */
export async function copyText(value:string):Promise<boolean> {
  try{if(!value||!navigator.clipboard)return false;await navigator.clipboard.writeText(value);return true;}catch{return false;}
}

/** Return to the originating catalog entry when present, otherwise open the H5 catalog. */
export function goBack(fallback: string) {
  const source = document.referrer ? new URL(document.referrer) : undefined;
  const route = source?.pathname.replace(/\/$/, '').toLowerCase();
  // Login replaces the current entry. Its same-origin referrer can still precede offsite history.
  if (source?.origin === window.location.origin && (route === fallback || route === `/pages${fallback}`) && history.length > 1) {
    history.back();
  } else {
    window.location.assign(fallback);
  }
}

/** Only show device options for genuinely reachable telephone or email values. */
export function phoneHref(number:string):string {return `tel:${number.replace(/[^\d+]/g,'')}`;}

/** 只有普通左键点击才接管为应用内导航，保留新窗口和组合键行为。 */
export function isPlainClick(event:MouseEvent):boolean {
  return !event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

let switching = false;
/**
 * Normal clicks reuse the mounted tab. Other link gestures keep browser behavior.
 * A link to the current tab only cancels the default navigation.
 * `beforeNavigate` runs only when this click actually starts a tab switch.
 */
export function openTab(event:MouseEvent, href:string, isCurrent=false, beforeNavigate?:()=>void) {
  if (!isPlainClick(event)) return;
  event.preventDefault();
  if (isCurrent || switching) return;
  beforeNavigate?.();
  switching = true;
  uni.switchTab({
    url: href,
    fail: () => window.location.assign(href),
    complete: () => { switching = false; },
  });
}
