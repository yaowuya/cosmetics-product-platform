import { defineComponent, h, onActivated, onMounted, ref } from 'vue';
import { ApiError, message, readResponse, sameOriginApiPath } from '../../shared/contracts.ts';

const aliases: Record<string, string> = {
  '/': '/', '/pages/home': '/',
  '/catalog': '/catalog', '/pages/catalog': '/catalog',
  '/hot-new': '/hot-new', '/pages/hotnew': '/hot-new',
  '/contact': '/contact', '/pages/contact': '/contact',
  '/products': '/products', '/pages/product': '/products',
};
const maxId = '9223372036854775807';
const HTTP_DATE_RESOLUTION_MS = 1000;
interface Profile { id: string; login: string; expires_at: string; csrf_token?: string }
const status = ref<'checking' | 'ready' | 'error' | 'denied'>('checking');
const feedback = ref('');
let verifiedUntil = 0;
let epoch = 0;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<boolean> | undefined;
let observing = false;

/** Match only registered display aliases with the same case and slash rules as the router. */
function displayPath(pathname: string): string | undefined {
  const path = pathname.replace(/([^/])\/$/, '$1').toLowerCase();
  return Object.hasOwn(aliases, path) ? aliases[path] : undefined;
}

/** Return an approved display route and retain the exact product ID as a decimal string. */
export function safeVisitorNext(value: string): string {
  if (!value.startsWith('/') || value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) return '/';
  const next = displayPath(value.split(/[?#]/, 1)[0]);
  if (!next) return '/';
  if (next !== '/products') return next;
  const picks = new URL(value, 'https://local.invalid').searchParams.getAll('id');
  const id = picks[0];
  if (picks.length !== 1 || id !== id.trim() || !/^[1-9][0-9]{0,18}$/.test(id) || (id.length === maxId.length && id > maxId)) return '/';
  return `/products?id=${id}`;
}

async function accessRequest<T>(endpoint: 'login' | 'me' | 'logout', init: RequestInit = {}) {
  const path = sameOriginApiPath(`/api/public/access/${endpoint}`, '/api/public/');
  const response = await fetch(path, { ...init, credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  const retry = Number(response.headers.get('Retry-After'));
  if (response.status === 429 && Number.isSafeInteger(retry) && retry > 0) {
    const remaining = retry >= 60 ? `${Math.ceil(retry / 60)} 分钟` : `${retry} 秒`;
    throw new ApiError(429, 'visitor_login_paused', `登录已暂停，请在 ${remaining}后重试。`);
  }
  return { data: await readResponse<T>(response), date: response.headers.get('Date') };
}

async function sessionDeadline() {
  const started = performance.now();
  const { data, date } = await accessRequest<Profile>('me');
  const expires = Date.parse(data?.expires_at ?? '');
  if (!Number.isFinite(expires)) throw new TypeError('Invalid visitor session expiry');
  const serverTime = Date.parse(date ?? '');
  // Without trusted time, do not expose content or interpret uncertainty as a denied session.
  if (!Number.isFinite(serverTime)) throw new TypeError('Missing server time for visitor session');
  // HTTP Date has second precision. Budget for its rounding and the full request duration.
  return started + expires - serverTime - HTTP_DATE_RESOLUTION_MS;
}

function clearView() {
  // A later response from this visit cannot bring the previous view back.
  epoch++;
  pending = undefined;
  clearTimeout(expiryTimer);
  verifiedUntil = 0;
  status.value = 'checking';
}

function protectedLocation() {
  return typeof window !== 'undefined' && displayPath(window.location.pathname) !== undefined;
}

/** Ignore a denial from a request that began under an already discarded session. */
export function rejectVisitor(observed: number) {
  if (observed !== epoch) return;
  clearView();
  status.value = 'denied';
  if (protectedLocation()) {
    const next = safeVisitorNext(window.location.pathname + window.location.search);
    window.location.replace(`/login?next=${encodeURIComponent(next)}`);
  }
}

/** Capture the session generation after checking authorization and before accessing content. */
export function visitorGeneration() { return epoch; }

async function confirmVisitor(observed: number) {
  for (let attempt = 0; attempt < 2; attempt++) {
    // A 200 near the deadline may have been produced before expiry. Wait for fresh server evidence.
    if (attempt) await new Promise<void>(resolve => setTimeout(resolve, HTTP_DATE_RESOLUTION_MS));
    if (observed !== epoch) return false;
    const deadline = await sessionDeadline();
    if (observed !== epoch) return false;
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      status.value = 'checking';
      continue;
    }
    verifiedUntil = deadline;
    status.value = 'ready';
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => { void verifyVisitor(true).catch(() => {}); }, remaining);
    return true;
  }
  throw new TypeError('Unable to confirm visitor session lifetime');
}

/** Check the visitor session and keep protected markup hidden while expiry is confirmed. */
export function verifyVisitor(force = false, retainView = false): Promise<boolean> {
  if (status.value === 'denied') return Promise.resolve(false);
  const fresh = verifiedUntil > performance.now();
  if (!fresh || (force && !retainView)) status.value = 'checking';
  if (pending) return pending;
  if (!force && status.value === 'ready') return Promise.resolve(true);
  const observed = epoch;
  feedback.value = '';
  pending = confirmVisitor(observed).catch(cause => {
    if (observed !== epoch) return false;
    if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
      rejectVisitor(observed);
      return false;
    }
    clearTimeout(expiryTimer);
    verifiedUntil = 0;
    feedback.value = '暂时无法确认访问权限。';
    status.value = 'error';
    throw cause;
  }).finally(() => { if (observed === epoch) pending = undefined; });
  return pending;
}

/** Obtain a new H5 challenge for each attempt and allow the server to install its own cookie. */
export async function signInVisitor(login: string, password: string) {
  const { data: challenge } = await accessRequest<{ csrf_token: string }>('login');
  if (!challenge?.csrf_token) throw new Error('无法准备登录，请重试。');
  await accessRequest<Profile>('login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': challenge.csrf_token },
    body: JSON.stringify({ login, password, client: 'h5' }),
  });
}

/** Revoke the current browser visitor session using its own CSRF token. */
export async function signOutVisitor() {
  const observed = epoch;
  try {
    const { data: current } = await accessRequest<Profile>('me');
    if (!current?.csrf_token) throw new Error('无法确认当前登录，请重试。');
    await accessRequest('logout', { method: 'POST', headers: { 'X-CSRF-Token': current.csrf_token } });
  } catch (cause) {
    if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
  }
  rejectVisitor(observed);
}

/** Recheck on browser restore and on failed protected images without disturbing admin previews. */
export function registerVisitorRecovery() {
  if (observing) return;
  observing = true;
  const recheck = () => { if (protectedLocation()) void verifyVisitor(true).catch(() => {}); };
  window.addEventListener('pagehide', () => { if (protectedLocation()) clearView(); });
  window.addEventListener('pageshow', event => { if (event.persisted) recheck(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
  window.addEventListener('error', event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.src || status.value !== 'ready') return;
    const source = new URL(image.src);
    // A missing published variant should not unmount and immediately reload the same failed image.
    if (protectedLocation() && source.origin === window.location.origin && source.pathname.startsWith('/api/public/media/')) {
      void verifyVisitor(true, true).catch(() => {});
    }
  }, true);
}

/** Mount protected markup only while the current server-validated visit is ready. */
export const VisitorGate = defineComponent({
  name: 'VisitorGate',
  setup(_props, { slots }) {
    const check = () => { void verifyVisitor(true).catch(() => {}); };
    onMounted(check);
    onActivated(check);
    return () => {
      const ready = status.value === 'ready';
      // Keep a previously authorized tab mounted during a foreground check so its scroll survives.
      const existing = verifiedUntil ? h('div', { style: { display: 'contents', visibility: ready ? undefined : 'hidden' }, inert: !ready }, slots.default?.()) : null;
      return [existing, ready ? null : h('main', { class: 'h5-empty', role: status.value === 'error' ? 'alert' : 'status' }, [
        feedback.value || '正在确认访问权限…',
        status.value === 'error' ? h('button', { class: 'h5-soft', type: 'button', onClick: () => window.location.reload() }, '重试') : null,
      ])];
    };
  },
});

/** Preserve a server's actionable login message without displaying request data. */
export function loginFeedback(error: unknown) {
  return error instanceof ApiError ? message(error) : '暂时无法登录，请稍后重试。';
}
