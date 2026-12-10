/** Project published wire data into small values safe for Page.setData. */
const { validId } = require('./public-api');
const rows = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value, fallback = '') => typeof value === 'string' && value.trim() ? value.trim() : fallback;
const offset = value => Number.isFinite(value) && value > 0 ? value : 0;
const inputText = (value, max) => typeof value === 'string' ? Array.from(value).slice(0,max).join('') : '';

/** Keep valid linked tiers in server order; omit orphans and normalize published counts. */
function projectCatalog(tree, mediaUrl) {
  const boards = [], categories = Object.create(null), fine = Object.create(null), counts = Object.create(null);
  const serverCounts = object(tree.counts);
  const valid = new Map();
  for (const raw of rows(tree.nodes).map(object)) {
    if (!validId(raw.id) || valid.has(raw.id)) continue;
    valid.set(raw.id, raw);
  }
  // Iterate in server order for each tier without assuming children follow parents.
  for (const level of ['board','category','subcategory']) {
    for (const raw of valid.values()) {
      if (raw.level !== level) continue;
      const view = { id: raw.id, name: text(raw.name,'未命名'), icon: mediaUrl(raw.icon_url) };
      if (level === 'board' && raw.parent_id === null) {
        boards.push(view);
        categories[raw.id] = [];
      } else if (level === 'category' && validId(raw.parent_id) && categories[raw.parent_id]) {
        categories[raw.parent_id].push(view);
        fine[raw.id] = [];
      } else if (level === 'subcategory' && validId(raw.parent_id) && fine[raw.parent_id]) {
        fine[raw.parent_id].push(view);
      } else continue;
      const count = serverCounts[raw.id];
      counts[raw.id] = Number.isSafeInteger(count) && count >= 0 ? count : 0;
    }
  }
  return { boards, categories, fine, counts };
}

/** Restore selection and offsets only within the selected board's current tree. */
function selectBoard(tree, board, saved = {}) {
  const categories = tree.categories[board] || [];
  const category = categories.some(node => node.id === saved.category) ? saved.category : (categories.length ? categories[0].id : '');
  const fine = (tree.fine[category] || []).some(node => node.id === saved.fine) ? saved.fine : '';
  return { category, fine, q: inputText(saved.q,250), left: offset(saved.left), right: offset(saved.right) };
}

function homeView(body, mediaUrl) {
  return [...new Set(rows(body.poster_asset_urls).map(mediaUrl).filter(Boolean))];
}

/** Use the same public template identities and ordered identifiers as H5. */
function productTemplate(body) {
  return body.product_template === 'medical' || body.product_template === 'export' ? body.product_template : 'standard';
}

function displayedProductCodes(body) {
  const template = productTemplate(body);
  if (template === 'standard' && Array.isArray(body.formula_codes)) {
    return rows(body.formula_codes).map(object).flatMap(row => {
      const code = text(row.code), label = text(row.label);
      return code ? [label ? {label,code} : {code}] : [];
    });
  }
  // An explicit standard array, even an empty one, never reactivates the old single code.
  const code = text(template === 'medical' ? body.registration_no : body.formula_no);
  return code ? [{code}] : [];
}

/** Cards display the first code and the number of remaining codes, never the whole detail body. */
function cardCode(body) {
  const codes = displayedProductCodes(body);
  return { code:codes[0]?.code || '', extra:Math.max(0,codes.length - 1) };
}

/** Keep an independent card image ahead of the generated-only thumbnail for older listings. */
function productCard(item, { mediaUrl, thumbnailUrl, catalogThumbnailUrl }) {
  const body = object(item.body);
  const cover = mediaUrl(body.cover_asset_url);
  const square = mediaUrl(body.catalog_image_url);
  const legacy = mediaUrl(body.thumbnail_asset_url);
  // The current card payload aliases cover_asset_url to the square; only the legacy fallback can be the wide cover.
  const image = square || (legacy !== cover ? legacy : '');
  // Older servers used cover_thumbnail_url for the wide cover. Trust only this square's variant.
  const variant = square ? thumbnailUrl(body.cover_thumbnail_url) : '';
  const thumbnail = variant === `${square}/thumbnail` ? variant : '';
  return {
    id: item.id, name: text(body.name,'未命名产品'), short: text(body.short_benefit), image, ...cardCode(body),
    // Returning an empty original for this case lets the image error handler show the placeholder.
    thumbnail: image ? thumbnail : catalogThumbnailUrl(body.catalog_thumbnail_url),
  };
}

const DETAIL_FIELDS = {
  standard: [['benefit','功效'],['ingredients','核心成分'],['highlights','产品亮点'],['codes','配方编号'],['production_status','是否生产过']],
  medical: [['benefit','功效'],['structure','结构组成'],['applicable_scope','适用范围'],['codes','医疗器械注册证编号'],['dosage_form','剂型']],
  export: [['benefit','功效'],['codes','配方编码'],['ingredients','核心成分'],['description','产品描述']],
};

/** Project each detail template without fetching or showing an unused export cover. */
function productView(item, { mediaUrl, catalogThumbnailUrl }) {
  const body = object(item.body);
  const template = productTemplate(body);
  let image = '';
  let squareCover = false;
  if (template === 'standard') image = mediaUrl(body.cover_asset_url);
  if (template === 'medical') {
    const dedicated = mediaUrl(body.detail_cover_asset_url);
    squareCover = !dedicated;
    image = dedicated || mediaUrl(body.catalog_image_url) || catalogThumbnailUrl(body.catalog_thumbnail_url);
  }
  const originals = Array.isArray(body.detail_asset_urls) ? body.detail_asset_urls : [body.detail_asset_url];
  return {
    id:item.id, name:text(body.name,'未命名产品'), template, image, squareCover,
    gallery:[...new Set(originals.map(mediaUrl).filter(Boolean))].slice(0,20),
    fields:DETAIL_FIELDS[template].map(([key,label]) => ({key,label,value:text(body[key],key === 'production_status' ? '待确认' : '—')})),
    codes:displayedProductCodes(body).map((entry,index) => ({...entry,key:String(index)})),
  };
}

/** Use only published business-contact values; absent fields stay empty. */
function contactView(body, mediaUrl) {
  const contact = object(body.business_contact);
  return { qr: mediaUrl(contact.qr_asset_url), wechat: text(contact.wechat_id), phone: text(contact.phone), email: text(contact.email) };
}

module.exports = { inputText, projectCatalog, selectBoard, homeView, productCard, productView, displayedProductCodes, cardCode, contactView };
