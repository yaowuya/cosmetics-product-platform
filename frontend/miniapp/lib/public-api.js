/** Validate the published JSON projection and keep media references relative until download. */
const { getVisitorAccess, validId, mediaPath } = require('./visitor-access');
const { createOpeningRetry } = require('./opening-retry');
const PAGES = ['home', 'catalog', 'cases', 'contact'];
const PAGE_SIZE = 20;

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function problem(kind, status) {
  const error = new Error(kind);
  error.kind = kind;
  if (status) error.status = status;
  return error;
}

function trimmed(value, max) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, max).join('') : '';
}

function query(values) {
  return Object.entries(values).filter(([, value]) => value !== '' && value != null)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&');
}

/** Bind a trusted configured origin to fixed JSON routes; reject invalid input before any network call. */
function createPublicApi({ request, origin }) {
  const opening = createOpeningRetry();
  function requestOnce(path, missingMeansAbsent) {
    return new Promise((resolve, reject) => {
      try {
        request({
          path: '/api/public' + path,
          success({ statusCode, data }) {
            if (statusCode === 404 && missingMeansAbsent) reject(problem('missing', statusCode));
            else if (statusCode !== 200) reject(problem('http', statusCode));
            else if (!record(data)) reject(problem('contract'));
            else resolve(data);
          },
          fail(error) { reject(error?.kind ? error : problem('network')); },
        });
      } catch (_) {
        reject(problem('network'));
      }
    });
  }

  function get(path, valid, missingMeansAbsent = false) {
    if (!origin) return Promise.reject(problem('config'));
    return opening.read(path.split('?')[0], async () => {
      const result = await requestOnce(path, missingMeansAbsent);
      if (!valid(result)) throw problem('contract');
      return result;
    });
  }

  async function page(name) {
    if (!PAGES.includes(name)) throw problem('input');
    const result = await get(`/pages/${name}`, data => data.page === name && record(data.body));
    return result.body;
  }

  function catalog() {
    return get('/catalog', data => Array.isArray(data.nodes) && record(data.counts));
  }

  async function listing(path, filter, number) {
    if (!Number.isSafeInteger(number) || number < 1) throw problem('input');
    return get(`/${path}?${query({ ...filter, page: number, page_size: PAGE_SIZE })}`, result =>
      result.page === number && result.page_size === PAGE_SIZE && Number.isSafeInteger(result.total)
      && result.total >= 0 && Array.isArray(result.items) && result.items.length <= PAGE_SIZE
      && result.items.every(item => record(item) && validId(item.id) && record(item.body)));
  }

  async function products(filter, number) {
    const { board_id, node_id } = filter;
    const q = trimmed(filter.q, 250);
    if (!validId(board_id) || (!q && node_id && !validId(node_id))) throw problem('input');
    // Search spans the selected board, not the category that was selected before typing.
    return listing('products', { board_id, node_id: q ? '' : node_id, q }, number);
  }

  function cases(filter, number) {
    return listing('cases', { tag: trimmed(filter.tag, 80), q: trimmed(filter.q, 250) }, number);
  }

  async function detail(path, id) {
    if (!validId(id)) throw problem('input');
    return get(`/${path}/${id}`, data => data.id === id && record(data.body), true);
  }

  function mediaUrl(path) {
    return origin ? mediaPath(path, '') : '';
  }

  /** Keep a display variant only if it belongs to that same published original. */
  function displayImage(originalPath, variantPath) {
    const original = mediaUrl(originalPath);
    return original && variantPath === `${original}/display-thumbnail` ? variantPath : original;
  }

  return { opening, page, catalog, products, cases, product: id => detail('products', id), case: id => detail('cases', id), mediaUrl, displayImage,
    thumbnailUrl: path => origin ? mediaPath(path, 'thumbnail') : '',
    catalogThumbnailUrl: path => origin ? mediaPath(path, 'catalog-thumbnail') : '' };
}

/** Bind published reads to the same visitor transport that verified the current page. */
function pageApi(platform) {
  const access = getVisitorAccess(platform);
  return createPublicApi({ origin: access.origin, request: access.read });
}

module.exports = { createPublicApi, pageApi, validId };
