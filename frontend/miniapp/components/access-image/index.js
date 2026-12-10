const { getVisitorAccess } = require('../../lib/visitor-access');
const { imageUsesWebp } = require('../../lib/image-format');

/** Render only locally downloaded authorized bytes, retaining the source as the parent's event identity. */
Component({
  properties: {
    source: { type: String, observer: 'refresh' },
    mode: { type: String, value: 'aspectFit' },
    label: { type: String, value: '' },
    lazy: { type: Boolean, value: false },
  },
  data: { localPath: '', webp: false },
  lifetimes: {
    ready() { this._attached = true; this.refresh(); },
    detached() { this._attached = false; this.dispose(); },
  },
  methods: {
    dispose() {
      this._version = (this._version || 0) + 1;
      this._observer?.disconnect();
      this._observer = null;
      if (this._temp) getVisitorAccess(wx).release(this._temp);
      this._temp = '';
    },
    refresh() {
      if (!this._attached) return;
      this.dispose();
      const source = this.data.source;
      this.setData({ localPath: '', webp: false });
      if (!source) return;
      if (source.startsWith('/assets/')) {
        this.setData({ localPath: source, webp: false });
        return;
      }
      if (!this.data.lazy || typeof this.createIntersectionObserver !== 'function') {
        void this.fetchFile(source);
        return;
      }
      const version = this._version;
      const observer = this.createIntersectionObserver();
      this._observer = observer;
      observer.relativeToViewport({ top: 100, bottom: 120 }).observe('.access-media-frame', entry => {
        if (!entry.intersectionRatio || this._observer !== observer || version !== this._version) return;
        observer.disconnect();
        this._observer = null;
        void this.fetchFile(source);
      });
    },
    async fetchFile(source) {
      const version = this._version;
      const access = getVisitorAccess(wx);
      try {
        const path = await access.download(source);
        if (!this._attached || version !== this._version) { access.release(path); return; }
        this._temp = path;
        this.setData({ localPath: path, webp: imageUsesWebp(source) });
        this.triggerEvent('downloaded', { source, path });
      } catch (cause) {
        if (this._attached && version === this._version && cause.kind !== 'cancelled') this.triggerEvent('error');
      }
    },
    imageLoaded(event) {
      if (this.data.localPath && event.currentTarget.dataset.file === this.data.localPath) this.triggerEvent('load', event.detail);
    },
    imageFailed(event) {
      if (this.data.localPath && event.currentTarget.dataset.file === this.data.localPath) this.triggerEvent('error', event.detail);
    },
  },
});
