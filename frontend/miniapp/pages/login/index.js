const { getVisitorAccess, restoreVisitorTarget, safeVisitorTarget } = require('../../lib/visitor-access');

const defaultPadding = { topPadding: 24, bottomPadding: 20 };

/** Older or restricted WeChat runtimes may omit these synchronous APIs or throw. */
function readLayout(method) {
  try { return wx[method]?.(); }
  catch (_) { return undefined; }
}

function positiveNumber(value) {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** Lay out the custom login screen below WeChat's status bar and menu button. */
function loginPadding() {
  const { statusBarHeight, safeArea, screenHeight } =
    readLayout('getWindowInfo') || readLayout('getSystemInfoSync') || {};
  const capsule = readLayout('getMenuButtonBoundingClientRect');
  const topInset = Math.max(
    positiveNumber(statusBarHeight), positiveNumber(safeArea?.top), positiveNumber(capsule?.bottom),
  );
  // The safe area's bottom is measured from the top of the screen.
  const safeBottom = positiveNumber(safeArea?.bottom);
  const bottomInset = safeBottom > 0 ? positiveNumber(screenHeight) - safeBottom : 0;
  return {
    topPadding: Math.max(defaultPadding.topPadding, topInset + 12),
    bottomPadding: Math.max(defaultPadding.bottomPadding, bottomInset),
  };
}

/** Obtain a native visitor session without persisting the PIN or accepting an arbitrary return URL. */
Page({
  data: { login: '', password: '', visible: false, submitting: false, message: '', ...defaultPadding },
  /** Read safe-area spacing when opening the login page and prepare its return target. */
  onLoad({ next = '' } = {}) {
    // A cold start directly on this page must also discard an expired saved session.
    getVisitorAccess(wx);
    try { this._target = safeVisitorTarget(decodeURIComponent(next)); }
    catch (_) { this._target = safeVisitorTarget(''); }
    this._active = true;
    this.setData(loginPadding());
  },
  onUnload() { this._active = false; },
  inputLogin(event) { this.setData({ login: event.detail.value }); },
  inputPassword(event) {
    const password = event.detail.value.replace(/[^0-9]/g, '').slice(0, 6);
    this.setData({ password });
    return password;
  },
  togglePassword() { this.setData({ visible: !this.data.visible }); },
  /** Submit the six digits as text, including a possible leading zero. */
  async submit() {
    const { login, password, submitting } = this.data;
    if (submitting) return;
    if (!/^1[3-9][0-9]{9}$/.test(login.trim()) || !/^[0-9]{6}$/.test(password)) {
      this.setData({ message: '请填写手机号和六位数字密码。' });
      return;
    }
    this.setData({ submitting: true, message: '' });
    try {
      const signedIn = await getVisitorAccess(wx).signIn(login.trim(), password, () => this._active);
      if (signedIn && this._active) restoreVisitorTarget(wx, this._target);
    } catch (cause) {
      if (this._active) this.setData({ message: cause.kind ? cause.message : '暂时无法登录，请稍后重试。' });
    } finally {
      if (this._active) this.setData({ submitting: false, visible: false, password: '' });
    }
  },
});
