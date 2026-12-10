const { guardVisitorPage } = require('../../lib/visitor-access');
/** 静态服务内容与 H5 一致，商务联系只读取已发布的页面。 */
const { pageApi } = require('../../lib/public-api');
const { contactView } = require('../../lib/model');
const { createResource, afterFirstShow } = require('../../lib/page-feedback');

const SERVICES = [
  {
    symbol: 'flask', tone: 'blue', title: '配方研发与打样', eyebrow: '研发与共创',
    headline: '产品想法，变成样品', points: ['专属配方', '快速打样', '功效检测', '优化迭代'],
  },
  {
    symbol: 'layers', tone: 'mint', title: '品牌与包装支持', eyebrow: '品牌与产品',
    headline: '梳理品牌，提升颜值', points: ['产品规划', '视觉设计', '系列开发', '备案支持'],
  },
  {
    symbol: 'shield', tone: 'blue', title: '专家与品质支持', eyebrow: '专家背书',
    headline: '医科大学团队，医研共创', points: ['专家站台', '配方研发', '品质把控', '原料定制'],
  },
];
const EMPTY_CONTACT = { qr: '', hasText: false };

Page(guardVisitorPage('/pages/contact/index', {
  data: {
    phase: 'loading', message: '', services: SERVICES,
    contact: EMPTY_CONTACT, qrFailed: false, qrPath: '', selectedCard: null,
  },

  onLoad() {
    const api = pageApi(wx);
    this._opening = api.opening;
    this._resource = createResource({
      load: async () => {
        const body = await api.page('contact');
        const { qr, wechat, phone, email, hasText = Boolean(wechat || phone || email) } = contactView(body, api.mediaUrl);
        return qr || hasText ? { qr, hasText } : null;
      },
      onReady: contact => {
        const previous = this.data.contact;
        if (this.data.qrFailed || contact.qr !== previous.qr || contact.hasText !== previous.hasText) {
          this.setData({ contact, qrFailed: false, qrPath: '' });
        }
      },
      onEmpty: () => this.setData({ contact: EMPTY_CONTACT, qrFailed: false, qrPath: '' }),
      render: patch => this.setData(patch),
    });
    this._refreshOnShow = afterFirstShow(() => this._resource.refresh({ quiet: true }));
    return this._opening.run(() => this._resource.refresh());
  },

  onShow() { return this._refreshOnShow(); },

  onUnload() {
    this._opening.cancel();
    this._resource.dispose();
  },

  retry() {
    this.closeDialog();
    return this._resource.refresh();
  },

  openService(event) {
    const { index } = event.currentTarget.dataset;
    if (Number.isInteger(index) && SERVICES[index]) this.setData({ selectedCard: SERVICES[index] });
  },

  closeDialog() {
    this.setData({ selectedCard: null });
  },

  /** 拦截弹层内的拖动，避免滚动背景页面。 */
  blockBackgroundScroll() {},

  onQrReady({ detail }) {
    if (detail?.source === this.data.contact.qr && !this.data.qrFailed) this.setData({ qrPath: detail.path });
  },

  previewQr() {
    const { phase, qrPath, qrFailed } = this.data;
    if (phase !== 'ready' || !qrPath || qrFailed) return;
    const fail = error => {
      if (!/cancel/i.test(error && error.errMsg || '')) {
        wx.showToast({ title: '二维码预览失败，请稍后重试', icon: 'none' });
      }
    };
    if (typeof wx.previewImage === 'function') wx.previewImage({ current: qrPath, urls: [qrPath], fail });
    else fail();
  },

  /** 旧图片的错误事件不能隐藏本轮发布的二维码。 */
  onQrError(event) {
    const { contact: { qr }, qrFailed } = this.data;
    if (!qr || qrFailed || event.currentTarget.dataset.src !== qr) return;
    this.setData({ qrFailed: true, qrPath: '' });
  },
}));
