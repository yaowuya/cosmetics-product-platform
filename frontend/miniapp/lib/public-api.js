/** The mini program's only JSON transport: anonymous reads of the current public projection. */
const { resolveOrigin } = require('./config');
const { createOpeningRetry } = require('./opening-retry');
const PAGES = ['home', 'catalog', 'cases', 'contact'];
const PAGE_SIZE = 20;
const MAX_ID = '9223372036854775807';
const MEDIA_PREFIX = '/api/public/media/';

/** Match canonical positive BIGINT wire IDs without converting them to a JS number. */
function validId(id) {
  return typeof id === 'string' && id === id.trim() && /^[1-9][0-9]{0,18}$/.test(id)
    && (id.length < MAX_ID.length || id <= MAX_ID);
}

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
          url: origin + '/api/public' + path,
          method: 'GET', dataType: 'json', timeout: 12000,
          header: { Accept: 'application/json' },
          success({ statusCode, data }) {
            if (statusCode === 404 && missingMeansAbsent) reject(problem('missing', statusCode));
            else if (statusCode !== 200) reject(problem('http', statusCode));
            else if (!record(data)) reject(problem('contract'));
            else resolve(data);
          },
          fail() { reject(problem('network')); },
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
    return origin && typeof path === 'string' && path.startsWith(MEDIA_PREFIX) && validId(path.slice(MEDIA_PREFIX.length))
      ? origin + path : '';
  }

  /** Accept a variant only on the configured origin and its exact canonical route. */
  function variantUrl(value, suffix) {
    if (!origin || typeof value !== 'string') return '';
    const path = value.startsWith(origin) ? value.slice(origin.length) : value;
    if (!path.startsWith(MEDIA_PREFIX) || !path.endsWith(suffix)) return '';
    const id = path.slice(MEDIA_PREFIX.length, -suffix.length);
    return validId(id) ? origin + path : '';
  }

  function displayImage(originalPath, variantPath) {
    const original = mediaUrl(originalPath);
    const variant = variantUrl(variantPath, '/display-thumbnail');
    return original && variant === `${original}/display-thumbnail` ? variant : original;
  }

  return { opening, page, catalog, products, cases, product: id => detail('products', id), case: id => detail('cases', id), mediaUrl, displayImage,
    thumbnailUrl: value => variantUrl(value, '/thumbnail'),
    catalogThumbnailUrl: value => variantUrl(value, '/catalog-thumbnail') };
}

/** Resolve the environment at page load; unknown or unavailable account info must fail closed. */
function pageApi(platform) {
  let version;
  try { version = platform.getAccountInfoSync().miniProgram.envVersion; } catch (_) { /* Missing account info. */ }
  return createPublicApi({ origin: resolveOrigin(version), request: options => platform.request(options) });
}

module.exports = { createPublicApi, pageApi, validId };
