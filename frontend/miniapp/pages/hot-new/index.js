const { guardVisitorPage } = require('../../lib/visitor-access');
/** 热门新品展示公开海报，切换 Tab 时保留阅读位置。 */
const { pageApi } = require('../../lib/public-api');
const { MAX_RETRIES } = require('../../lib/opening-retry');
const { homeView } = require('../../lib/model');
const { createResource, afterFirstShow } = require('../../lib/page-feedback');

const IDLE_MS = 4000;

const nextPosterIndex = (current, count) => (current + 1) % count;

Page(guardVisitorPage('/pages/hot-new/index', {
  data: { phase: 'loading', message: '', posters: [], current: 0, mountedPosters: {}, posterVersion: 0 },

  /** 启动时自动重试首页读取；成功后仅在所有首屏海报都失效时再试图片。 */
  onLoad() {
    const api = pageApi(wx);
    this._opening = api.opening;
    this._reading = new Set();
    this._loadedPosters = new Set();
    this._imageRetries = MAX_RETRIES;
    this._resource = createResource({
      load: async () => {
        const posters = homeView(await api.page('home'), api.mediaUrl);
        return posters.length ? posters : null;
      },
      onReady: posters => {
        // 接口恢复后，图片使用独立的重试次数和已经读到的海报地址。
        if (this._imageRetries !== null) this._publishedPosters = posters;
        this._applyPosters(posters);
      },
      onEmpty: () => {
        this._imageRetries = null;
        this._applyPosters([]);
      },
      render: patch => {
        if (patch.phase === 'error') this._imageRetries = null;
        this.setData(patch);
        this._schedule();
      },
    });
    this._refreshOnShow = afterFirstShow(() => {
      if (this._imageRetries === null) return this._resource.refresh({quiet:true});
    });
    return this._opening.run(() => this._resource.refresh());
  },

  /** 返回 Tab 时从完整的空闲间隔开始，原位置仍保留。 */
  onShow() {
    this._visible = true;
    this._schedule();
    this._opening.resume();
    return this._refreshOnShow();
  },

  /** 隐藏页面时暂停轮播和已排队的重试，并清除可能尚未释放的触摸状态。 */
  onHide() {
    this._visible = false;
    this._held = false;
    this._clearTimer();
    this._opening.pause();
  },

  /** 页面销毁时同时屏蔽迟到的资源结果和计时器。 */
  onUnload() {
    this.onHide();
    this._opening.cancel();
    this._resource.dispose();
    this._resource = null;
  },

  /** 用户主动重试时开启新一轮读取，允许重新加载此前失败的图片。 */
  retry() {
    this._imageRetries = MAX_RETRIES;
    this._reading.clear();
    this._loadedPosters.clear();
    this.setData({ posters: [], current: 0, mountedPosters: {}, posterVersion: this.data.posterVersion + 1 });
    return this._opening.run(() => this._resource.refresh());
  },

  /** 触碰海报或页码立即暂停，交由原生组件区分横向与纵向手势。 */
  onTouchStart() {
    this._held = true;
    this._clearTimer();
  },

  /** touchend 和 touchcancel 都可能还有其他手指留在屏幕上。 */
  onTouchEnd(event = {}) {
    this._held = Boolean(event.touches && event.touches.length);
    this._schedule();
  },

  /** 每张海报独立阅读；仅当前海报从顶部离开或回顶时改变计时。 */
  onPosterScroll(event) {
    const { src } = event.currentTarget.dataset;
    if (!this._isCurrentImage(event)) return;
    const reading = event.detail.scrollTop > 0;
    if (reading === this._reading.has(src)) return;
    if (reading) this._reading.add(src);
    else this._reading.delete(src);
    if (src === this.data.posters[this.data.current]) this._schedule();
  },

  /** 只从原生手势接收页码，忽略由 current 属性变更产生的回调。 */
  onSlideChange(event) {
    if (event.detail.source === 'touch') this._goTo(event.detail.current);
  },

  /** 点击分页点与手势翻页共享同一页码和空闲判断。 */
  selectPoster(event) {
    this._goTo(event.currentTarget.dataset.index);
  },

  /** 手动箭头首尾循环，并沿用同一轮播计时。 */
  stepPoster(event) {
    const { current, posters } = this.data;
    const { step } = event.currentTarget.dataset;
    if (posters.length > 1) this._goTo((current + step + posters.length) % posters.length);
  },

  /** 当前图加载后才预取下一张，下一张加载完成后才开启自动轮播。 */
  onPosterLoad(event) {
    const { src } = event.currentTarget.dataset;
    if (!this._isCurrentImage(event) || this._loadedPosters.has(src)) return;
    this._loadedPosters.add(src);
    this._imageRetries = null;
    const { posters, current } = this.data;
    if (src === posters[current]) {
      const { mountedPosters } = this._posterPatch(posters,current);
      this.setData({ mountedPosters });
    }
    this._schedule();
  },

  /** 跳过单张断图，首屏候选全部失败时按原发布顺序重新挂载。 */
  onPosterError(event) {
    if (!this._isCurrentImage(event)) return;
    const { src } = event.currentTarget.dataset;
    const { posters, current } = this.data;
    const remaining = posters.filter(url => url !== src);
    const retained = remaining.indexOf(posters[current]);
    const next = retained < 0 ? Math.max(0, Math.min(current, remaining.length - 1)) : retained;
    this._reading.delete(src);
    this._loadedPosters.delete(src);
    const patch = this._posterPatch(remaining,next);
    if (!remaining.length) {
      if (this._imageRetries > 0) {
        this._imageRetries--;
        patch.phase = 'loading';
        void this._retryPosters();
      } else {
        this._imageRetries = null;
        patch.phase = 'error';
        patch.message = '图片加载失败，请检查连接后重试。';
      }
    }
    this.setData(patch);
    this._schedule();
  },

  _applyPosters(posters) {
    const {posters: previous, current} = this.data;
    if (posters.length === previous.length && posters.every((src,index) => src === previous[index])) return;
    const available = new Set(posters);
    for (const src of this._loadedPosters) if (!available.has(src)) this._loadedPosters.delete(src);
    for (const src of this._reading) if (!available.has(src)) this._reading.delete(src);
    this.setData(this._posterPatch(posters,Math.max(0,posters.indexOf(previous[current]))));
  },

  /** Keep decoded posters and mount at most the current request and its next slide. */
  _posterPatch(posters,current) {
    const mountedPosters = {};
    for (const src of this._loadedPosters) mountedPosters[src] = true;
    const src = posters[current];
    if (src) {
      mountedPosters[src] = true;
      if (this._loadedPosters.has(src) && posters.length > 1) {
        mountedPosters[posters[nextPosterIndex(current,posters.length)]] = true;
      }
    }
    return { posters, current, mountedPosters };
  },

  _isCurrentImage(event) {
    const { src, version } = event.currentTarget.dataset;
    // 重试可能重新拉到同一 URL，旧节点的延迟事件不能移除新图片。
    return this._resource && version === this.data.posterVersion && !!this.data.mountedPosters[src];
  },

  async _retryPosters() {
    const version = this.data.posterVersion;
    if (!await this._opening.wait() || !this._resource || version !== this.data.posterVersion) return;
    this.setData({ ...this._posterPatch(this._publishedPosters, 0), phase: 'ready', posterVersion: version + 1 });
  },

  _goTo(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.data.posters.length) return;
    if (index !== this.data.current) this.setData(this._posterPatch(this.data.posters,index));
    this._schedule();
  },

  _canAdvance() {
    const { phase, posters, current } = this.data;
    return this._visible && !this._held && phase === 'ready' && posters.length > 1
      && this._loadedPosters.has(posters[current]) && !this._reading.has(posters[current])
      && this._loadedPosters.has(posters[nextPosterIndex(current,posters.length)]);
  },

  _clearTimer() {
    clearTimeout(this._timer);
    this._timer = undefined;
  },

  _schedule() {
    this._clearTimer();
    if (!this._canAdvance()) return;
    this._timer = setTimeout(() => {
      this._timer = undefined;
      if (this._canAdvance()) this._goTo(nextPosterIndex(this.data.current,this.data.posters.length));
    }, IDLE_MS);
  },
}));
