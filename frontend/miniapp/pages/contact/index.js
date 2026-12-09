/** 联系页沿用 H5 的静态服务示例；所有联系动作仅使用当前公开投影。 */
const { getVisitorAccess, guardVisitorPage } = require('../../lib/visitor-access');
const { pageApi } = require('../../lib/public-api');
const { contactView } = require('../../lib/model');
const { createResource, afterFirstShow, copyValue } = require('../../lib/page-feedback');

const SERVICES = [
  {
    tone: 'blue', title: '配方研发与打样', eyebrow: '研发与共创',
    headline: '让产品想法\n成为可用样品', points: '配方定制 · 样品开发\n应用测试 · 方案优化',
  },
  {
    tone: 'silver', title: 'OEM / ODM 生产合作', eyebrow: '生产与交付',
    headline: '从样品确认\n到成品交付', points: '包材协同 · 生产灌装\n成品交付 · 项目跟进',
  },
  {
    tone: 'mint', title: '品牌与包装支持', eyebrow: '品牌与产品',
    headline: '形成清晰的\n系列产品形象', points: '产品规划 · 包装设计\n系列开发 · 资料协同',
  },
];

function hasTextContact({ wechat, phone, email }) {
  return Boolean(wechat || phone || email);
}

function dialNumber(phone) {
  // 只移除常见格式符，避免把多个号码或分机说明合并成另一个号码。
  const number = phone.replace(/[\s().-]/g, '');
  return /^\+?\d+$/.test(number) ? number : '';
}

function showFailure(message, error) {
  if (!/cancel/i.test(error && error.errMsg || '')) wx.showToast({ title: message, icon: 'none' });
}

Page(guardVisitorPage('/pages/contact/index', {
  data: {
    phase: 'loading', message: '', services: SERVICES,
    contact: { qr: '', wechat: '', phone: '', email: '' }, qrFailed: false, dialogQrFailed: false, canContact: false,
    dialNumber: '', dialog: '', selectedCard: null, fallback: '',
  },

  /** 服务示例不依赖网络；联系资料只读已发布的 business_contact。 */
  onLoad() {
    const api = pageApi(wx);
    this._opening = api.opening;
    this._copyAttempt = 0;
    this._qrFiles = {};
    this._resource = createResource({
      load: async () => {
        const contact = contactView(await api.page('contact'), api.mediaUrl);
        return contact.qr || hasTextContact(contact) ? contact : null;
      },
      onReady: contact => {
        const previous = this.data.contact;
        if (!this.data.qrFailed && !this.data.dialogQrFailed && Object.keys(contact).every(key => contact[key] === previous[key])) return;
        if (contact.qr !== previous.qr) this._qrFiles = {};
        this.setData({ contact, qrFailed: false, dialogQrFailed: false, canContact: true,
          dialNumber: dialNumber(contact.phone), fallback: '' });
        this._copyAttempt += 1;
      },
      onEmpty: () => {
        this._qrFiles = {};
        if (this.data.dialog === 'contact') this.closeDialog();
        if (this.data.canContact || this.data.contact.qr) this.setData({
          contact: { qr: '', wechat: '', phone: '', email: '' }, qrFailed: false, dialogQrFailed: false, canContact: false, dialNumber: '',
        });
      },
      render: patch => this.setData(patch),
    });
    this._refreshOnShow = afterFirstShow(() => this._resource.refresh({quiet:true}));
    return this._opening.run(() => this._resource.refresh());
  },

  onShow() { return this._refreshOnShow(); },

  /** 忽略离开页面后可能到达的请求和复制回调。 */
  onUnload() {
    this._opening.cancel();
    this._qrFiles = {};
    this._copyAttempt += 1;
    this._resource.dispose();
  },

  /** 显式重试临时失败，不以示例或本地资料代替发布结果。 */
  retry() {
    this.closeDialog();
    return this._resource.refresh();
  },

  /** 仅在有可显示的公开联系渠道时打开咨询弹层。 */
  openContact() {
    if (this.data.phase !== 'ready' || !this.data.canContact) return;
    this._showDialog('contact', null);
  },

  /** 打开指定静态服务示例的详情，而不改变公开联系方式。 */
  openService(event) {
    const { index } = event.currentTarget.dataset;
    if (Number.isInteger(index) && SERVICES[index]) this._showDialog('service', SERVICES[index]);
  },

  /** 点击遮罩或关闭按钮，清理本次弹层的选择和复制回退。 */
  closeDialog() {
    this._showDialog('', null);
  },

  /** 遮罩拦截拖动，避免操作弹层外的页面。 */
  blockBackgroundScroll() {},

  /** 拨打公开号码；失败时已展示的号码仍可手动选中。 */
  dialPhone() {
    const { phase, dialNumber: phoneNumber } = this.data;
    if (phase !== 'ready' || !phoneNumber) return;
    const fail = error => showFailure('无法拨号，请手动拨打', error);
    if (typeof wx.makePhoneCall === 'function') wx.makePhoneCall({ phoneNumber, fail });
    else fail();
  },

  /** 复制完整的公开微信号，不构造微信内跳转。 */
  copyWechat() {
    this._copyContact(this.data.contact.wechat);
  },

  /** 复制完整的公开邮箱，不启动外部邮件应用。 */
  copyEmail() {
    this._copyContact(this.data.contact.email);
  },

  /** Keep each QR component's download only while it matches the published source and session. */
  onQrReady({ currentTarget, detail: { source, path } }) {
    if (source !== this.data.contact.qr || !getVisitorAccess(wx).hasFile(path)) return;
    const placement = currentTarget.dataset.placement === 'dialog' ? 'dialog' : 'inline';
    if (placement === 'dialog' && this.data.dialog !== 'contact') return;
    this._qrFiles[placement] = path;
  },

  /** Prefer the open popup's QR and use only temporary files owned by the current session. */
  previewQr() {
    const { phase, visitorReady, dialog } = this.data;
    if (!visitorReady || phase !== 'ready') return;
    const inline = this._qrFiles.inline;
    const candidates = dialog === 'contact' ? [this._qrFiles.dialog, inline] : [inline];
    const access = getVisitorAccess(wx);
    const file = candidates.find(path => access.hasFile(path));
    if (!file) return;
    const fail = error => showFailure('二维码预览失败，请稍后重试', error);
    if (typeof wx.previewImage === 'function') wx.previewImage({ current: file, urls: [file], fail });
    else fail();
  },

  /** A failed download ends previews for that instance, not for a valid copy in the other view. */
  onQrError(event) {
    const { contact, qrFailed, dialog } = this.data;
    const { src, placement } = event.currentTarget.dataset;
    if (src !== contact.qr) return;
    if (placement === 'dialog') {
      if (dialog !== 'contact') return;
      delete this._qrFiles.dialog;
      this.setData({ dialogQrFailed: true });
    } else if (!qrFailed) {
      delete this._qrFiles.inline;
      this.setData({ qrFailed: true, canContact: hasTextContact(contact) });
    }
  },

  _showDialog(dialog, selectedCard) {
    if (dialog !== 'contact') delete this._qrFiles.dialog;
    this._copyAttempt += 1;
    this.setData({ dialog, selectedCard, dialogQrFailed: false, fallback: '' });
  },

  _copyContact(value) {
    if (this.data.phase !== 'ready' || this.data.dialog !== 'contact' || !value) return;
    const attempt = ++this._copyAttempt;
    this.setData({ fallback: '' });
    copyValue(wx, value, exact => {
      // 复制回调可能在关闭、重新打开或下一次复制之后到达。
      if (attempt === this._copyAttempt) this.setData({ fallback: exact });
    });
  },
}));
