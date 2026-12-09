const { getVisitorAccess, restoreVisitorTarget, safeVisitorTarget } = require('../../lib/visitor-access');

/** Obtain a native visitor session without persisting the PIN or accepting an arbitrary return URL. */
Page({
  data: { login: '', password: '', visible: false, submitting: false, message: '' },
  onLoad({ next = '' } = {}) {
    // A cold start directly on this page must also discard an expired saved session.
    getVisitorAccess(wx);
    try { this._target = safeVisitorTarget(decodeURIComponent(next)); }
    catch (_) { this._target = safeVisitorTarget(''); }
    this._active = true;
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
