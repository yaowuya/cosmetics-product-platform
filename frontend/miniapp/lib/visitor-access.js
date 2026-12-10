/** The native client keeps one server-issued visitor session and only temporary media files. */
const { resolveOrigin } = require('./config');

const STORAGE = 'showcase/visitor-session';
const HOME = '/pages/home/index';
const PRODUCT = '/pages/product/index';
const TABS = new Set([HOME, '/pages/hot-new/index', '/pages/catalog/index', '/pages/contact/index']);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MEDIA = /^\/api\/public\/media\/([1-9][0-9]{0,18})(?:\/(?:thumbnail|catalog-thumbnail|display-thumbnail))?$/;
const MAX_ID = '9223372036854775807';
const clients = new WeakMap();

/** Validate decimal wire identifiers without rounding a BIGINT in JS. */
function validId(id) {
  return typeof id === 'string' && id === id.trim() && /^[1-9][0-9]{0,18}$/.test(id)
    && (id.length < MAX_ID.length || id <= MAX_ID);
}

/** Keep only a registered tab or the exact product detail link. */
function safeVisitorTarget(value) {
  if (typeof value !== 'string') return HOME;
  if (TABS.has(value)) return value;
  const [path, query, extra] = value.split('?');
  if (path !== PRODUCT || extra !== undefined || !query?.startsWith('id=')) return HOME;
  const id = query.slice(3);
  return validId(id) ? `${PRODUCT}?id=${id}` : HOME;
}

/** Use native tab semantics while restoring an ordinary product as its own page. */
function restoreVisitorTarget(platform, value) {
  const url = safeVisitorTarget(value);
  if (TABS.has(url)) platform.switchTab({ url });
  else platform.redirectTo({ url });
}

function issue(kind, status, message) {
  return Object.assign(new Error(message || kind), { kind, status });
}

function denied(status) { return status === 401 || status === 403; }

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

/** Bind a visitor to one configured HTTPS origin; credentials never accompany raw URLs. */
function createVisitorAccess(platform, origin) {
  origin = typeof origin === 'string' && /^https:\/\/[^/?#@\\\s]+$/.test(origin) ? origin : '';
  let saved;
  try { saved = platform.getStorageSync(STORAGE); } catch (_) { /* Storage may be unavailable. */ }
  let session = saved?.origin === origin && TOKEN.test(saved.token) && Date.parse(saved.expiresAt) > Date.now() ? saved : null;
  let epoch = 0;
  let pending;
  let loginAttempt = 0;
  let expiryTimer;
  let redirecting = false;
  const files = new Set();
  const subscribers = new Set();

  function removeFile(path) {
    if (typeof path !== 'string' || !path) return;
    try { platform.getFileSystemManager().unlink({ filePath: path, fail() {} }); } catch (_) { /* Temp files are also cleared by WeChat. */ }
  }

  function release(path) { if (files.delete(path)) removeFile(path); }

  function clearVisitorSession(observed = epoch) {
    if (observed !== epoch) return;
    epoch++;
    session = null;
    pending = undefined;
    clearTimeout(expiryTimer);
    try { platform.removeStorageSync(STORAGE); } catch (_) { /* The live session is already cleared. */ }
    for (const path of files) release(path);
    for (const listener of subscribers) listener();
  }

  function armExpiry() {
    clearTimeout(expiryTimer);
    if (!session) return;
    const observed = epoch;
    expiryTimer = setTimeout(() => clearVisitorSession(observed), Math.min(0x7fffffff, Math.max(0, Date.parse(session.expiresAt) - Date.now())));
    expiryTimer.unref?.();
  }
  armExpiry();

  function setVisitorToken(token, expiresAt) {
    if (!origin || typeof token !== 'string' || !TOKEN.test(token) || !(Date.parse(expiresAt) > Date.now())) {
      throw issue('contract', 0, '登录响应无效，请重试。');
    }
    epoch++;
    pending = undefined;
    for (const path of files) release(path);
    session = { token, expiresAt, origin };
    redirecting = false;
    try { platform.setStorageSync(STORAGE, session); } catch (_) { /* This launch can still use the token. */ }
    armExpiry();
  }

  function credential() {
    if (session && Date.parse(session.expiresAt) <= Date.now()) clearVisitorSession();
    return session?.token;
  }

  function exchange(path, method, token, data) {
    if (!origin) return Promise.reject(issue('config', 0, '当前环境暂不可登录。'));
    const header = { Accept: 'application/json' };
    if (token) header.Authorization = `Bearer ${token}`;
    if (data) header['Content-Type'] = 'application/json';
    return new Promise((resolve, reject) => platform.request({
      url: `${origin}/api/public/access/${path}`, method, header, data, dataType: 'json', timeout: 12000,
      success: resolve, fail: () => reject(issue('network', 0, '网络连接失败，请稍后重试。')),
    }));
  }

  /** Install a session only while the initiating login view and attempt are still current. */
  async function signIn(login, password, isCurrent = () => true) {
    const token = credential();
    const observed = epoch;
    const attempt = ++loginAttempt;
    const result = await exchange('login', 'POST', token, { login, password, client: 'miniapp' });
    if (observed !== epoch || attempt !== loginAttempt || !isCurrent()) return false;
    if (result.statusCode !== 200) throw issue('http', result.statusCode, signInMessage(result));
    setVisitorToken(result.data?.access_token, result.data?.expires_at);
    return true;
  }

  /** Recheck access when entering or returning to a protected native page. */
  function verify() {
    const token = credential();
    if (!token) return Promise.resolve(false);
    if (pending) return pending;
    const observed = epoch;
    pending = exchange('me', 'GET', token).then(result => {
      if (observed !== epoch) return false;
      if (denied(result.statusCode)) {
        clearVisitorSession(observed);
        return false;
      }
      if (result.statusCode !== 200) throw issue('http', result.statusCode);
      return true;
    }).finally(() => { if (observed === epoch) pending = undefined; });
    return pending;
  }

  async function signOut() {
    const token = credential();
    if (!token) return;
    const observed = epoch;
    const result = await exchange('logout', 'POST', token);
    if (result.statusCode !== 204 && !denied(result.statusCode)) throw issue('http', result.statusCode);
    clearVisitorSession(observed);
  }

  function read(options) {
    const token = credential();
    if (!token || !origin || !options.url.startsWith(`${origin}/api/public/`)) {
      options.success({ statusCode: 401, data: {} });
      return;
    }
    const observed = epoch;
    return platform.request({ ...options, header: { ...options.header, Authorization: `Bearer ${token}` },
      success(result) {
        if (observed !== epoch) return options.fail(issue('cancelled'));
        if (result.statusCode === 401) clearVisitorSession(observed);
        options.success(result);
      },
      fail(error) { options.fail(observed === epoch ? error : issue('cancelled')); },
    });
  }

  /** Download only a canonical original or variant and keep its path in this session. */
  function download(url) {
    const path = origin && typeof url === 'string' && url.startsWith(`${origin}/`) ? url.slice(origin.length) : '';
    const match = MEDIA.exec(path);
    if (!match || match[0] !== path || !validId(match[1])) return Promise.reject(issue('input'));
    const token = credential();
    if (!token) return Promise.reject(issue('http', 401));
    const observed = epoch;
    return new Promise((resolve, reject) => platform.downloadFile({
      url, header: { Authorization: `Bearer ${token}` }, timeout: 15000,
      success({ statusCode, tempFilePath }) {
        if (observed !== epoch) {
          removeFile(tempFilePath);
          return reject(issue('cancelled'));
        }
        // Phones request the whole file with Range and report 206. The temp file is still complete.
        if ((statusCode !== 200 && statusCode !== 206) || !tempFilePath) {
          removeFile(tempFilePath);
          if (statusCode === 401) clearVisitorSession(observed);
          return reject(issue('http', statusCode));
        }
        files.add(tempFilePath);
        resolve(tempFilePath);
      },
      fail: () => reject(issue(observed === epoch ? 'network' : 'cancelled')),
    }));
  }

  function goLogin(target) {
    if (redirecting) return;
    redirecting = true;
    const url = `/pages/login/index?next=${encodeURIComponent(safeVisitorTarget(target))}`;
    platform.reLaunch({ url, fail: () => { redirecting = false; } });
  }

  function subscribe(listener) {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  }

  return { origin, signIn, signOut, verify, read, download, release, goLogin, subscribe, setVisitorToken, clearVisitorSession };
}

/** Share the configured visitor client across pages and downloads on this platform. */
function getVisitorAccess(platform) {
  if (!clients.has(platform)) {
    let version;
    try { version = platform.getAccountInfoSync().miniProgram.envVersion; } catch (_) { /* Fail closed. */ }
    clients.set(platform, createVisitorAccess(platform, resolveOrigin(version)));
  }
  return clients.get(platform);
}

/** Initialize each page after authorization and clear its data on a session rejection. */
function guardVisitorPage(route, page) {
  function stop(instance, gate) {
    if (!gate.started) return;
    try { page.onUnload?.call(instance); }
    finally { gate.started = false; }
  }

  function activate(instance, gate) {
    if (gate.closed || !gate.visible) return;
    if (gate.opening) return gate.opening;
    const observed = gate.epoch;
    instance.setData({ visitorReady: false, visitorMessage: '' });
    // Do not hold the access check open during page loading. A paused page may need onShow to resume its retry.
    const verification = gate.access.verify();
    gate.opening = verification;
    return verification.then(async allowed => {
      if (gate.opening === verification) gate.opening = undefined;
      if (gate.closed || observed !== gate.epoch || !gate.visible) return;
      if (!allowed) { gate.access.goLogin(gate.target); return; }
      instance.setData({ visitorLoaded: true, visitorReady: true });
      let initialLoad;
      if (!gate.started) {
        gate.started = true;
        initialLoad = page.onLoad?.call(instance, gate.options);
      }
      // Release the page's normal onShow even when its first authorization needed a retry.
      const show = gate.showPending;
      gate.showPending = false;
      await Promise.all([initialLoad, show ? page.onShow?.call(instance) : undefined]);
    }).catch(() => {
      if (gate.opening === verification) gate.opening = undefined;
      if (!gate.closed && observed === gate.epoch) instance.setData({ visitorReady: false, visitorMessage: '暂时无法确认访问权限。' });
    });
  }

  return { ...page, data: { ...page.data, visitorLoaded: false, visitorReady: false, visitorMessage: '' },
    onLoad(options = {}) {
      const target = route === PRODUCT ? safeVisitorTarget(`${route}?id=${options.id ?? ''}`) : safeVisitorTarget(route);
      const gate = { access: getVisitorAccess(wx), target, options, epoch: 0, visible: true };
      this._visitorGate = gate;
      gate.unsubscribe = gate.access.subscribe(() => {
        gate.epoch++;
        const visible = gate.visible;
        stop(this, gate);
        gate.visible = visible;
        this.setData({ ...page.data, visitorLoaded: false, visitorReady: false, visitorMessage: '' });
        if (visible && !gate.closed) gate.access.goLogin(target);
      });
      return activate(this, gate);
    },
    onShow() {
      const gate = this._visitorGate;
      if (!gate) return;
      gate.visible = true;
      const first = !gate.shown;
      gate.shown = true;
      if (first && gate.started) return page.onShow?.call(this);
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
      gate.unsubscribe();
      stop(this, gate);
    },
    onVisitorRetry() { return activate(this, this._visitorGate); },
    async onVisitorLogout() {
      try { await this._visitorGate.access.signOut(); }
      catch (_) { wx.showToast({ title: '退出失败，请重试', icon: 'none' }); }
    },
  };
}

module.exports = { createVisitorAccess, getVisitorAccess, guardVisitorPage, safeVisitorTarget, restoreVisitorTarget, validId };
