/** Own the native visitor's origin-bound session and the temporary files it authorizes. */
const { resolveOrigin } = require('./config');

const STORAGE = 'showcase/visitor-session';
const ACCESS = '/api/public/access';
const HOME = '/pages/home/index';
const TABS = new Set([HOME, '/pages/catalog/index', '/pages/cases/index', '/pages/contact/index']);
const DETAILS = new Set(['/pages/product/index', '/pages/case/index']);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_ID = '9223372036854775807';
const CONTENT = /^\/api\/public\/(?:pages\/(?:home|catalog|cases|contact)|catalog|(?:products|cases)(?:\/([1-9][0-9]{0,18})|\?[A-Za-z0-9%=&.!~*'()_-]+)?)$/;
const MEDIA = /^\/api\/public\/media\/([1-9][0-9]{0,18})(?:\/(thumbnail|catalog-thumbnail|display-thumbnail))?$/;
const clients = new WeakMap();

/** Validate a decimal wire identifier without rounding a BIGINT in JS. */
function validId(id) {
  return typeof id === 'string' && id === id.trim() && /^[1-9][0-9]{0,18}$/.test(id)
    && (id.length < MAX_ID.length || id <= MAX_ID);
}

/** Accept only canonical relative media routes; a supplied variant must match exactly. */
function mediaPath(value, variant) {
  const match = typeof value === 'string' && MEDIA.exec(value);
  return match && match[0] === value && validId(match[1]) && (variant === undefined || (match[2] || '') === variant) ? value : '';
}

/** Keep the original registered Tabs and exact product and case share links. */
function safeVisitorTarget(value) {
  if (typeof value !== 'string') return HOME;
  if (TABS.has(value)) return value;
  const [path, query, extra] = value.split('?');
  if (!DETAILS.has(path) || extra !== undefined || !query?.startsWith('id=') || !validId(query.slice(3))) return HOME;
  return value;
}

/** Restore a real native Tab or replace login with the original standalone detail. */
function restoreVisitorTarget(platform, value) {
  const url = safeVisitorTarget(value);
  if (TABS.has(url)) platform.switchTab({ url });
  else platform.redirectTo({ url });
}

function issue(kind, status, message) {
  return Object.assign(new Error(message || kind), { kind, status });
}

function denied(status) { return status === 401 || status === 403; }

function usableToken(token) { return typeof token === 'string' && token.length === 43 && TOKEN.test(token); }
function future(expiry) { return typeof expiry === 'string' && Date.parse(expiry) > Date.now(); }

function signInMessage(response) {
  if (response.statusCode === 429) {
    const header = Object.entries(response.header || {}).find(([key]) => key.toLowerCase() === 'retry-after');
    const seconds = Number(header?.[1]);
    if (Number.isSafeInteger(seconds) && seconds > 0) {
      return `登录已暂停，请在 ${seconds >= 60 ? `${Math.ceil(seconds / 60)} 分钟` : `${seconds} 秒`}后重试。`;
    }
  }
  return typeof response.data?.message === 'string' ? response.data.message : '暂时无法登录，请稍后重试。';
}

/** Bind this client's credentials to one HTTPS origin and discard its expired saved session at startup. */
function createVisitorAccess(platform, configuredOrigin) {
  const candidate = resolveOrigin('develop', { develop: configuredOrigin });
  const origin = candidate.startsWith('https://') ? candidate : '';
  let saved;
  try { saved = platform.getStorageSync(STORAGE); } catch (_) { /* Storage may be unavailable. */ }
  let session = origin && saved?.origin === origin && usableToken(saved.token) ? saved : null;
  let generation = 0, verification, revoking, expiryTimer, redirecting = false;
  let mutation = Promise.resolve();
  const files = new Set();
  const subscribers = new Set();

  function removeFile(path) {
    if (typeof path !== 'string' || !path) return;
    try { platform.getFileSystemManager().unlink({ filePath: path, fail() {} }); } catch (_) { /* WeChat also clears temporary files. */ }
  }

  /** Release a download when its component is gone; stale callers cannot unlink unowned files. */
  function release(path) { if (files.delete(path)) removeFile(path); }

  function advanceSession(next) {
    generation++;
    verification = undefined;
    for (const path of files) release(path);
    session = next;
    armExpiry();
  }

  function clearSession(observed) {
    if (observed !== generation) return;
    advanceSession(null);
    try { platform.removeStorageSync(STORAGE); } catch (_) { /* The live session is already cleared. */ }
    for (const listener of subscribers) listener();
  }

  function armExpiry() {
    clearTimeout(expiryTimer);
    if (!session) return;
    const observed = generation;
    const remaining = Date.parse(session.expiresAt) - Date.now();
    // Native timers cannot represent an arbitrarily long lifetime; re-arm instead of expiring early.
    expiryTimer = setTimeout(() => {
      if (observed !== generation) return;
      if (future(session.expiresAt)) armExpiry();
      else clearSession(observed);
    }, Math.max(0, Math.min(0x7fffffff, remaining)));
    expiryTimer.unref?.();
  }

  function credential() {
    if (session && !future(session.expiresAt)) clearSession(generation);
    return session?.token;
  }

  // Reconcile expiry with storage before scheduling a timer for a live session.
  if (credential()) armExpiry();

  /** A response can arrive after expiry, before a suspended timer runs. */
  function sessionIsCurrent(observed) {
    return observed === generation && Boolean(credential());
  }

  function serialize(change) {
    // A native login can revoke its previous token on the server. Never overlap that rotation with logout.
    const operation = mutation.then(change);
    mutation = operation.catch(() => {});
    return operation;
  }

  function exchange(path, method, token, data) {
    if (!origin) return Promise.reject(issue('config', 0, '当前环境暂不可登录。'));
    const header = { Accept: 'application/json' };
    if (token) header.Authorization = `Bearer ${token}`;
    if (data) header['Content-Type'] = 'application/json';
    return new Promise((resolve, reject) => platform.request({
      url: `${origin}${ACCESS}/${path}`, method, header, data, dataType: 'json', timeout: 12000,
      success: resolve, fail: () => reject(issue('network', 0, '网络连接失败，请稍后重试。')),
    }));
  }

  /** Install a server-issued bearer only while the requesting login page and session are current. */
  function signIn(login, password, isCurrent = () => true) {
    return serialize(async () => {
      if (!isCurrent()) return false;
      const token = credential();
      const observed = generation;
      const result = await exchange('login', 'POST', token, { login, password, client: 'miniapp' });
      if (observed !== generation || !isCurrent()) return false;
      if (result.statusCode !== 200) throw issue('http', result.statusCode, signInMessage(result));
      const { access_token, expires_at } = result.data || {};
      if (!usableToken(access_token) || !future(expires_at)) throw issue('contract', 0, '登录响应无效，请重试。');
      advanceSession({ token: access_token, expiresAt: expires_at, origin });
      redirecting = false;
      try { platform.setStorageSync(STORAGE, session); } catch (_) { /* This launch can still use the session. */ }
      return true;
    });
  }

  /** Share a single recheck across overlapping page lifecycles; only denial clears a live session. */
  function verify() {
    const token = credential();
    if (!token) return Promise.resolve(false);
    if (verification) return verification;
    const observed = generation;
    verification = exchange('me', 'GET', token).then(result => {
      if (!sessionIsCurrent(observed)) return false;
      if (denied(result.statusCode)) {
        clearSession(observed);
        return false;
      }
      if (result.statusCode !== 200) throw issue('http', result.statusCode);
      if (!validId(result.data?.id) || !future(result.data?.expires_at)) throw issue('contract');
      return true;
    }).finally(() => { if (observed === generation) verification = undefined; });
    return verification;
  }

  /** Coalesce repeated logout taps; retain a still-valid session if revocation cannot be confirmed. */
  function signOut() {
    if (revoking) return revoking;
    revoking = serialize(async () => {
      const token = credential();
      if (!token) return;
      const observed = generation;
      const result = await exchange('logout', 'POST', token);
      if (result.statusCode !== 204 && !denied(result.statusCode)) throw issue('http', result.statusCode);
      clearSession(observed);
    }).finally(() => { revoking = undefined; });
    return revoking;
  }

  /** Send a JSON GET only for a relative published route; never use caller headers or URLs. */
  function read({ path, success, fail }) {
    const match = typeof path === 'string' && CONTENT.exec(path);
    if (!match || match[0] !== path || (match[1] && !validId(match[1]))) return fail(issue('input'));
    const token = credential();
    if (!token) return fail(issue('cancelled'));
    const observed = generation;
    return platform.request({
      url: origin + path, method: 'GET', header: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      dataType: 'json', timeout: 12000,
      success(result) {
        if (!sessionIsCurrent(observed)) return fail(issue('cancelled'));
        if (denied(result.statusCode)) { clearSession(observed); return fail(issue('cancelled')); }
        success(result);
      },
      fail() { fail(issue(sessionIsCurrent(observed) ? 'network' : 'cancelled')); },
    });
  }

  /** Fetch a canonical media route and retain its temporary file only in this generation. */
  function download(path) {
    if (!mediaPath(path)) return Promise.reject(issue('input'));
    const token = credential();
    if (!token) return Promise.reject(issue('cancelled'));
    const observed = generation;
    return new Promise((resolve, reject) => platform.downloadFile({
      url: origin + path, header: { Authorization: `Bearer ${token}` }, timeout: 15000,
      success({ statusCode, tempFilePath }) {
        if (!sessionIsCurrent(observed)) {
          removeFile(tempFilePath);
          return reject(issue('cancelled'));
        }
        if (statusCode !== 200 || !tempFilePath) {
          removeFile(tempFilePath);
          if (denied(statusCode)) { clearSession(observed); return reject(issue('cancelled')); }
          return reject(issue('http', statusCode));
        }
        files.add(tempFilePath);
        resolve(tempFilePath);
      },
      fail: () => reject(issue(sessionIsCurrent(observed) ? 'network' : 'cancelled')),
    }));
  }

  /** Use only files still owned by the current session, including for native preview. */
  function hasFile(path) { return Boolean(credential()) && files.has(path); }

  /** Drop the protected navigation stack once and remember only a safe native return route. */
  function goLogin(target) {
    if (redirecting) return;
    redirecting = true;
    const url = `/pages/login/index?next=${encodeURIComponent(safeVisitorTarget(target))}`;
    platform.reLaunch({ url, fail: () => { redirecting = false; } });
  }

  /** Notify mounted pages synchronously on denial, expiry, or confirmed logout. */
  function subscribe(listener) {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  }

  return { origin, signIn, signOut, verify, read, download, release, hasFile, goLogin, subscribe };
}

/** Share one installation's visitor session between all pages and image components. */
function getVisitorAccess(platform) {
  if (!clients.has(platform)) {
    let version;
    try { version = platform.getAccountInfoSync().miniProgram.envVersion; } catch (_) { /* Unknown environment stays closed. */ }
    clients.set(platform, createVisitorAccess(platform, resolveOrigin(version)));
  }
  return clients.get(platform);
}

/** Guard each native page without changing its normal mounted state on a valid Tab return. */
function guardVisitorPage(route, page) {
  const initialGate = { visitorLoaded: false, visitorReady: false, visitorMessage: '' };

  function stop(instance, gate) {
    if (!gate.started) return;
    try { page.onUnload?.call(instance); }
    finally { gate.started = false; }
  }

  function openPage(instance, gate) {
    instance.setData({ visitorLoaded: true, visitorReady: true });
    let firstLoad;
    if (!gate.started) {
      gate.started = true;
      firstLoad = page.onLoad?.call(instance, gate.options);
    }
    const show = gate.showPending;
    gate.showPending = false;
    return Promise.all([firstLoad, show ? page.onShow?.call(instance) : undefined]);
  }

  function activate(instance, gate) {
    if (!gate?.visible || gate.closed) return;
    if (gate.check) return gate.check;
    instance.setData({ visitorReady: false, visitorMessage: '' });
    const current = () => !gate.closed && gate.visible && gate.check === check;
    const check = gate.access.verify().then(allowed => {
      if (!current()) { if (gate.check === check) gate.check = undefined; return; }
      // Release the gate before starting content loads: onShow must be able to resume paused retries.
      gate.check = undefined;
      if (allowed) return openPage(instance, gate);
      gate.access.goLogin(gate.target);
    }, () => {
      if (current()) instance.setData({ visitorMessage: '暂时无法确认访问权限。' });
      if (gate.check === check) gate.check = undefined;
    });
    gate.check = check;
    return check;
  }

  return { ...page, data: { ...page.data, ...initialGate },
    onLoad(options = {}) {
      const target = DETAILS.has(route) && !validId(options.id) ? HOME
        : safeVisitorTarget(DETAILS.has(route) ? `${route}?id=${options.id}` : route);
      const gate = { access: getVisitorAccess(wx), target, options, visible: true };
      this._visitorGate = gate;
      gate.unsubscribe = gate.access.subscribe(() => {
        const visible = gate.visible;
        gate.check = undefined;
        stop(this, gate);
        gate.visible = visible; // An original cleanup may call onHide itself.
        this.setData({ ...page.data, ...initialGate });
        if (visible && !gate.closed) gate.access.goLogin(target);
      });
      return activate(this, gate);
    },
    onShow() {
      const gate = this._visitorGate;
      if (!gate || gate.closed) return;
      gate.visible = true;
      const first = !gate.shown;
      gate.shown = true;
      if (first && gate.started && this.data.visitorReady) return page.onShow?.call(this);
      gate.showPending = true;
      return activate(this, gate);
    },
    onHide() {
      const gate = this._visitorGate;
      if (!gate) return;
      gate.visible = false;
      if (gate.started) return page.onHide?.call(this);
    },
    onUnload() {
      const gate = this._visitorGate;
      if (!gate) return;
      gate.closed = true;
      gate.check = undefined;
      gate.unsubscribe();
      stop(this, gate);
    },
    onVisitorRetry() { return activate(this, this._visitorGate); },
    async onVisitorLogout() {
      const gate = this._visitorGate;
      if (!gate?.started || gate.closed) return;
      try { await gate.access.signOut(); }
      catch (_) { if (!gate.closed) wx.showToast({ title: '退出失败，请重试', icon: 'none' }); }
    },
  };
}

module.exports = { createVisitorAccess, getVisitorAccess, guardVisitorPage, safeVisitorTarget, restoreVisitorTarget, validId, mediaPath };
