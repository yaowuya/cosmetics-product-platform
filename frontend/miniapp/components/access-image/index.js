const { getVisitorAccess } = require('../../lib/visitor-access');

/** Render a bundled board mark or a session-owned temp file, never a network URL. */
Component({
  properties: {
    source: { type: String, observer: 'refresh' },
    mode: { type: String, value: 'aspectFit' },
    label: { type: String, value: '' },
    lazy: { type: Boolean, value: false },
  },
  data: { localPath: '' },
  lifetimes: {
    ready() { this._attached = true; this.refresh(); },
    detached() { this._attached = false; this.dispose(); },
  },
  methods: {
    /** Release this view's file and invalidate old observer or download callbacks. */
    dispose() {
      this._version = (this._version || 0) + 1;
      this._observer?.disconnect();
      this._observer = null;
      if (this._temp) getVisitorAccess(wx).release(this._temp);
      this._temp = '';
    },
    /** Preserve lazy download for scroll lists and gallery images without losing eager covers. */
    refresh() {
      if (!this._attached) return;
      this.dispose();
      const source = this.data.source;
      this.setData({ localPath: '' });
      if (!source) return;
      if (/^\/assets\/catalog\/[a-z-]+\.png$/.test(source) && source === source.trim()) {
        this.setData({ localPath: source });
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
    /** Publish a path only while both this source and its authorization are still current. */
    async fetchFile(source) {
      const version = this._version;
      const access = getVisitorAccess(wx);
      try {
        const path = await access.download(source);
        if (!this._attached || version !== this._version || !access.hasFile(path)) { access.release(path); return; }
        this._temp = path;
        this.setData({ localPath: path });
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
