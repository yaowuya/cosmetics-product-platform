const { guardVisitorPage } = require('../../lib/visitor-access');
/** Published product directory; the Tab instance owns independent in-memory views per board. */
const { pageApi } = require('../../lib/public-api');
const { projectCatalog, selectBoard, inputText, productCard, cardCode } = require('../../lib/model');
const { createPaging } = require('../../lib/paging');
const { detailUrl } = require('../../lib/page-feedback');
const { createCardCodeReader } = require('../../lib/card-codes');
const { takeCatalogBoard } = require('../../lib/catalog-entry');

// Native image assets mirror the H5 board marks for the five standard names.
const BOARD_ICON_FILES = new Map([
  ['护肤','droplets'], ['冻干','snowflake'], ['二类','shield'], ['洗护','bubbles'], ['外贸','globe'],
]);

/** Return the packaged mark for a standard board, or the generic mark for a custom board. */
function defaultBoardIcon(name) {
  return `/assets/catalog/${BOARD_ICON_FILES.get(name) || 'briefcase'}.png`;
}

function boardPresentation(name) {
  return {
    showCardCodes:name !== '护肤' && name !== '冻干',
    searchLabel:name === '二类' ? '搜索产品或医疗器械注册证编号' : '搜索产品或配方编号',
  };
}

Page(guardVisitorPage('/pages/catalog/index', {
  data: {
    configPhase:'loading', configMessage:'',
    imageVersion:0, failedThumbnails:{}, broken:{},
    showCardCodes:false, cardCodes:{}, searchLabel:'搜索产品或配方编号',
    board:'', boards:[], category:'', categories:[], fine:'', fineChoices:[], count:0,
    q:'', searchActive:false, items:[], total:0, page:0, phase:'idle', hasMore:false,
    leftTop:0, rightTop:0, refreshing:false,
  },

  onLoad() {
    this._api = pageApi(wx);
    this._views = new Map();
    this._scroll = {left:0,right:0};
    this._bootVersion = 0;
    this._codeVersion = 0;
    this._shown = false;
    this._scrollVersions = {left:0,right:0};
    this._codeReader = createCardCodeReader(async id => cardCode((await this._api.product(id)).body));
    this._paging = createPaging({
      load: async (filter,page) => {
        const result = await this._api.products(filter,page);
        return { ...result, items:result.items.map(item => productCard(item,this._api)) };
      },
      render: (state,revalidated) => {
        const codeView = revalidated ? this.nextCodeView() : {};
        const codeVersion = this._codeVersion;
        const {imageVersion} = this.data;
        // Bind the generation to each native node so reusing the same product ID cannot relabel an old request.
        const items = state.items.map(item => ({...item,imageVersion,imageKey:`${imageVersion}:${item.id}`}));
        this.setData({...state,items,...codeView},() => this.observeCardCodes(codeVersion));
      },
    });
    return this._api.opening.run(() => this.loadDirectory());
  },

  onShow() {
    const firstShow = !this._shown;
    this._shown = true;
    this._visible = true;
    this._requestedBoard = takeCatalogBoard();
    if (this.data.configPhase === 'ready' && this._requestedBoard) {
      const target = this.data.boards.find(item => item.name === this._requestedBoard);
      if (target) {
        this._requestedBoard = '';
        // A home card starts the board at its default category, even when this tab was mounted.
        if (this.data.board && this.data.board !== target.id) this.saveCurrentView();
        this._views.delete(target.id);
        return this.enterBoard(target.id);
      }
    }
    this.observeCardCodes(this._codeVersion);
    if (!firstShow || this._requestedBoard) return this.revalidateDirectory();
  },

  onHide() {
    this._visible = false;
    this._requestedBoard = '';
    const codeView = this.nextCodeView();
    if (Object.keys(this.data.cardCodes).length) this.setData(codeView);
  },

  /** A miss in the mounted tree stays pending until we can check the published tree. */
  resolveRequestedBoard(boards) {
    const requested = this._requestedBoard;
    this._requestedBoard = '';
    return boards.find(item => item.name === requested);
  },

  /** Keep the tab and existing list mounted while checking the current directory. */
  async revalidateDirectory() {
    if (this.data.configPhase === 'loading' || (this._checkingDirectory && !this._requestedBoard)) return;
    if (this.data.configPhase === 'error') return this.loadDirectory();
    // An explicit Home entry can supersede an older background check that is still in flight.
    const check = {};
    this._checkingDirectory = check;
    const version = this.data.imageVersion;
    try {
      const tree = await this._api.catalog();
      if (!this._paging || this._checkingDirectory !== check || version !== this.data.imageVersion) return;
      const previous = this._tree;
      this._tree = projectCatalog(tree,this._api.mediaUrl);
      const {board, category, fine} = this.data;
      if (JSON.stringify(this._tree) !== JSON.stringify(previous)) {
        this._views.clear();
        const boards = this._tree.boards.map(item => {
          const prior = this.data.boards.find(row => row.id === item.id && row.icon === item.icon && row.name === item.name);
          return {...item,displayIcon:prior?.displayIcon || item.icon || defaultBoardIcon(item.name)};
        });
        this.setData({boards});
      }
      const target = this.resolveRequestedBoard(this._tree.boards);
      if (target) {
        this._views.delete(target.id);
        return await this.enterBoard(target.id);
      }
      const selected = this._tree.boards.find(item => item.id === board) || this._tree.boards[0];
      if (!selected) {
        if (!board) return;
        this._paging.invalidate();
        this.setData({board:'',category:'',fine:'',categories:[],fineChoices:[],items:[],total:0,count:0,page:0,phase:'idle',hasMore:false,showCardCodes:false,...this.nextImageView()});
        return;
      }
      const saved = selected.id === board ? this.currentView() : {};
      const selection = selectBoard(this._tree,selected.id,saved);
      if (selected.id !== board || selection.category !== category || selection.fine !== fine) {
        return await this.enterBoard(selected.id,{...saved,right:0});
      }
      const {count, fineChoices} = this.selectionPatch(category,fine);
      const categories = this._tree.categories[board] || [];
      if (count !== this.data.count || JSON.stringify([categories,fineChoices]) !== JSON.stringify([this.data.categories,this.data.fineChoices])) {
        this.setData({count,categories,fineChoices});
      }
      const presentation = boardPresentation(selected.name);
      if (presentation.showCardCodes !== this.data.showCardCodes || presentation.searchLabel !== this.data.searchLabel) {
        const codeView = this.nextCodeView();
        const codeVersion = this._codeVersion;
        this.setData({...presentation,...codeView},() => this.observeCardCodes(codeVersion));
      }
      if (this.data.phase === 'error') await this._paging.retry();
      else if (await this._paging.revalidate() && this._paging && version === this.data.imageVersion) this.retryHiddenImages();
    } catch (_) {
      // A background check should not clear an already rendered directory.
    } finally {
      if (this._checkingDirectory === check) this._checkingDirectory = null;
    }
  },

  async loadDirectory() {
    const version = ++this._bootVersion;
    const board = this.data.board;
    const activeView = board ? this.currentView() : {};
    // Manual refresh reloads publication metadata and never reuses an old content snapshot.
    this._views.clear();
    this._paging.invalidate();
    this.setData({configPhase:'loading',configMessage:'',...this.nextImageView()});
    try {
      const tree = await this._api.catalog();
      if (version !== this._bootVersion) return;
      this._tree = projectCatalog(tree,this._api.mediaUrl);
      const boards = this._tree.boards.map(item => ({...item,displayIcon:item.icon || defaultBoardIcon(item.name)}));
      const target = this.resolveRequestedBoard(boards);
      const selected = target || boards.find(item => item.id === board) || boards[0];
      this.setData({boards,configPhase:'ready'});
      if (selected) await this.enterBoard(selected.id,!target && selected.id === board ? {...activeView,right:0} : {});
      else this.setData({board:'',categories:[],fineChoices:[],items:[],total:0,hasMore:false,showCardCodes:false});
    } catch (error) {
      if (version !== this._bootVersion) return;
      this.setData({configPhase:'error',configMessage:error && error.kind === 'config'
        ? '当前版本未配置服务地址。' : '目录加载失败，请重试。'});
    }
  },

  currentView() {
    const {category,fine,q} = this.data;
    return {category,fine,q,...this._scroll};
  },

  selectionPatch(category,fine) {
    return {category,fine,fineChoices:this._tree.fine[category] || [], count:this._tree.counts[category || this.data.board] || 0};
  },

  filter() {
    const {board,category,fine,q} = this.data;
    return { board_id:board, node_id:fine || category || board, q };
  },

  async enterBoard(board,saved = {}) {
    const {category,fine,q,left,right} = selectBoard(this._tree,board,saved);
    const name = this._tree.boards.find(item => item.id === board)?.name;
    this.setData({board,q,searchActive:!!q.trim(),categories:this._tree.categories[board] || [],...this.selectionPatch(category,fine),
      count:this._tree.counts[category || board] || 0,...boardPresentation(name),...this.nextImageView()});
    this.moveScroll('left',left);
    if (this._paging.restore(this.filter(),saved.list)) this.moveScroll('right',right);
    else {
      this.moveScroll('right',0);
      await this._paging.reset(this.filter());
    }
  },

  moveScroll(side,top) {
    // A user's scroll does not change the bound value; publish the actual offset before requesting another one.
    const key = `${side}Top`;
    const version = ++this._scrollVersions[side];
    this.setData({[key]:this._scroll[side]},() => {
      if (this._scrollVersions[side] !== version) return;
      this._scroll[side] = top;
      this.setData({[key]:top});
    });
  },

  saveCurrentView() {
    this._views.set(this.data.board,{...this.currentView(),list:this._paging.snapshot()});
  },

  onBoard(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.configPhase !== 'ready' || id === this.data.board || !this.data.boards.some(item => item.id === id)) return;
    this.saveCurrentView();
    return this.enterBoard(id,this._views.get(id));
  },
  onCategory(event) {
    const id = event.currentTarget.dataset.id;
    if (!this.data.categories.some(item => item.id === id)) return;
    this.setData({q:'',searchActive:false,...this.selectionPatch(id,'')});
    return this.relist();
  },
  onFine(event) {
    const id = event.currentTarget.dataset.id || '';
    if (this.data.fine === id || (id && !this.data.fineChoices.some(item => item.id === id))) return;
    this.setData({fine:id});
    return this.relist();
  },
  onSearch(event) { return this.search(inputText(event.detail.value,250)); },
  onClear() { return this.search(''); },
  search(q) {
    if (q === this.data.q || this.data.configPhase !== 'ready' || !this.data.board) return;
    // Keep the raw input while matching the API's trimmed keyword semantics.
    const searchActive = !!q.trim();
    this.setData({q,searchActive});
    return this.relist(searchActive ? 160 : 0);
  },
  relist(delay = 0) {
    this.setData(this.nextImageView());
    this.moveScroll('right',0);
    return this._paging.reset(this.filter(),delay);
  },
  /** Each replacement rejects old image events and reloads codes for the newly visible list. */
  nextImageView() {
    return {imageVersion:this.data.imageVersion + 1,failedThumbnails:{},broken:{},...this.nextCodeView()};
  },
  /** Invalidate old detail reads without changing the mounted media or scroll. */
  nextCodeView() {
    this._codeVersion++;
    this._codeObserver?.disconnect();
    this._codeObserver = null;
    this._codeReader.reset();
    return {cardCodes:{}};
  },
  onLeftScroll(event) { this._scroll.left = event.detail.scrollTop; },
  onRightScroll(event) { this._scroll.right = event.detail.scrollTop; },
  onLoadMore() { return this._paging.append(); },
  onRetry() { return this.data.configPhase === 'error' ? this.loadDirectory() : this._paging.retry(); },
  /** Ask for identifiers only as cards enter the results viewport, not when results are listed. */
  observeCardCodes(version) {
    if (version !== this._codeVersion) return;
    this._codeObserver?.disconnect();
    this._codeObserver = null;
    if (!this._visible || !this.data.showCardCodes || typeof this.createIntersectionObserver !== 'function') return;
    const candidates = new Set(this.data.items.filter(item => !item.code && !this.data.cardCodes[item.id]).map(item => item.id));
    if (!candidates.size) return;
    const observer = this.createIntersectionObserver({observeAll:true});
    this._codeObserver = observer;
    observer.relativeTo('.catalog-results').observe('.product-row', entry => {
      if (this._codeObserver !== observer || version !== this._codeVersion || !(entry.intersectionRatio > 0)) return;
      const id = typeof entry.id === 'string' && entry.id.startsWith('product-') ? entry.id.slice(8) : '';
      if (!candidates.delete(id)) return;
      void this._codeReader.read(id).then(summary => {
        if (summary && this._visible && this.data.showCardCodes && version === this._codeVersion
            && this.data.items.some(item => item.id === id)) this.setData({[`cardCodes.${id}`]:summary});
      });
    });
  },
  /** Replace only the failed upload that the board is still displaying. */
  onBoardIconError(event) {
    const {id,src} = event.currentTarget.dataset;
    const index = this.data.boards.findIndex(item => item.id === id && item.icon === src && item.displayIcon === src);
    if (index < 0) return;
    const item = this.data.boards[index];
    this.setData({[`boards[${index}].displayIcon`]:defaultBoardIcon(item.name)});
  },
  /** A failed thumbnail opens the original once; a failed original leaves the placeholder. */
  onImageError(event) {
    const {id,src,version} = event.currentTarget.dataset;
    if (version !== this.data.imageVersion || !src) return;
    const item = this.data.items.find(item => item.id === id);
    if (!item) return;
    const thumbnail = this.data.failedThumbnails[id] !== item.thumbnail ? item.thumbnail : '';
    const state = thumbnail ? 'failedThumbnails' : 'broken';
    if (src !== (thumbnail || item.image) || this.data[state][id] === src) return;
    this.setData({[state]:{...this.data[state],[id]:src}});
  },
  /** Retry placeholders after a fresh list. Keep a successfully displayed fallback mounted. */
  retryHiddenImages() {
    const {items,failedThumbnails,broken} = this.data;
    if (!Object.keys(failedThumbnails).length && !Object.keys(broken).length) return;
    const keepFallbacks = {};
    for (const item of items) {
      if (item.thumbnail && failedThumbnails[item.id] === item.thumbnail && item.image && broken[item.id] !== item.image) {
        keepFallbacks[item.id] = item.thumbnail;
      }
    }
    if (Object.keys(broken).length || Object.keys(keepFallbacks).length !== Object.keys(failedThumbnails).length) {
      this.setData({failedThumbnails:keepFallbacks,broken:{}});
    }
  },
  async onRefresh() {
    if (this.data.configPhase === 'loading') return;
    this.setData({refreshing:true});
    await this.loadDirectory();
    if (this._paging) this.setData({refreshing:false});
  },
  onOpenProduct(event) {
    const url = detailUrl('product',event.currentTarget.dataset.id);
    if (url) wx.navigateTo({url});
  },
  onUnload() {
    this.onHide();
    this._api.opening.cancel();
    this._bootVersion++;
    this._scrollVersions.left++;
    this._scrollVersions.right++;
    this._paging.dispose();
    this._paging = null;
  },
}));
