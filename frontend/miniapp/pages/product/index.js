/** Read each product independently so withdrawing it never leaves a cached detail visible. */
const { guardVisitorPage } = require('../../lib/visitor-access');
const { pageApi } = require('../../lib/public-api');
const { productView } = require('../../lib/model');
const { createResource, backToTab, copyValue } = require('../../lib/page-feedback');

Page(guardVisitorPage('/pages/product/index', {
  data:{ phase:'loading', message:'', detail:null, coverFailed:false, failedGallery:{}, galleryVersion:0, fallback:'' },
  onLoad(options = {}) {
    const api = pageApi(wx);
    this._opening = api.opening;
    this._alive = true;
    this._resource = createResource({
      load: async () => productView(await api.product(options.id),api.mediaUrl),
      render: state => this.setData(state.phase === 'ready' ? state : {
        ...state,detail:null,fallback:'',coverFailed:false,failedGallery:{},galleryVersion:this.data.galleryVersion + 1,
      }),
      onReady: detail => this.setData({detail}),
    });
    return this._opening.run(() => this._resource.refresh());
  },
  onRetry() { return this._resource.refresh(); },
  onBack() { backToTab(wx,'/pages/catalog/index'); },
  onCoverError() { this.setData({coverFailed:true}); },
  /** Mark only the failing gallery image from the current published detail. */
  onLongError(event) {
    const {src,version} = event.currentTarget.dataset;
    const {detail,galleryVersion,failedGallery} = this.data;
    if (version === galleryVersion && detail && detail.gallery.includes(src)) {
      this.setData({failedGallery:{...failedGallery,[src]:true}});
    }
  },
  onCopyFormula() {
    if (!this.data.detail) return;
    copyValue(wx,this.data.detail.formula,fallback => {
      if (this._alive && this.data.detail && this.data.detail.formula === fallback) this.setData({fallback});
    });
  },
  onUnload() { this._alive = false; this._opening.cancel(); this._resource.dispose(); },
}));
