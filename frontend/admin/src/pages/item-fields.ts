import { rows, text, type Body, type Issue } from '../../../shared/contracts.ts';
import { getFormulaCodes, getProductTemplate, type FormulaCode, type ProductTemplate } from '../../../shared/product-presentation.ts';

// The editor and read-only viewer use the same field captions and asset slots.
type DetailField = {key:string;label:string;rows?:number};
export const basicFields=[{key:'name',label:'产品名称'},{key:'english_name',label:'英文名称（选填）'}];
const detailFields:readonly DetailField[]=[
  {key:'benefit',label:'功效',rows:6},
  {key:'ingredients',label:'核心成分',rows:8},
  {key:'highlights',label:'产品亮点',rows:10},
];
export const productTemplateLabels:Record<ProductTemplate,string>={standard:'通用',medical:'二类',export:'外贸'};

/** Staff lists use the relevant identifier while keeping all authored entries available for review. */
export function productIdentifiers(body:Body={}) {
  const template=getProductTemplate(body);
  if(template==='medical')return {label:'医疗器械注册证编号',codes:[text(body.registration_no)].filter(Boolean)};
  const codes=getFormulaCodes(body).map(row=>row.code);
  if(template==='export')return {label:'配方编码',codes:[text(body.formula_no).trim()||codes[0]].filter(Boolean)};
  return {label:'配方编号',codes};
}

/** Show the authored label while leaving the identifier unchanged. */
export const formatFormulaCode = (row:FormulaCode) => row.label ? `（${row.label}）${row.code}` : row.code;
const productDetailFields:Record<ProductTemplate,readonly DetailField[]>={
  standard:detailFields,
  medical:[
    {key:'benefit',label:'功效',rows:3},
    {key:'structure',label:'结构组成',rows:3},
    {key:'applicable_scope',label:'适用范围',rows:3},
    {key:'registration_no',label:'医疗器械注册证编号'},
    {key:'dosage_form',label:'剂型'},
  ],
  export:[
    {key:'benefit',label:'功效',rows:3},
    {key:'formula_no',label:'配方编码'},
    {key:'ingredients',label:'核心成分',rows:3},
    {key:'description',label:'产品描述',rows:4},
  ],
};

/** Use the same template-specific field order for editing and review. */
export const productDetailFieldsFor = (template:ProductTemplate) => productDetailFields[template];
export const caseBasicFields=[{key:'brand_name',label:'品牌名称'},{key:'product_name',label:'案例产品名称'}];
export const caseExtraFields=[{key:'case_no',label:'案例编号（选填）'},{key:'series',label:'系列（选填）'}];
export const caseDetails=[{key:'highlight',label:'案例亮点'},{key:'description',label:'案例说明（选填）'}];

/** 发布对照和版本记录按模板读取已保存的封面字段。 */
export const productCoverField = (template:ProductTemplate) => template==='standard'?'cover_asset_id':'detail_cover_asset_id';
const catalogPhoto={key:'thumbnail_asset_id',label:'目录方图',hint:'用于产品目录卡片，建议上传 1:1 白底产品图。'};
const squareCatalogPhoto={...catalogPhoto,hint:'用于产品目录卡片，请上传 1:1 方图。',stageClass:'square-stage'};
const detailCover={label:'产品封面图',hint:'用于产品详情页顶部，建议使用 16:9 横图。'};
export const productMedia=[
  {...catalogPhoto,stageClass:''},
  {key:productCoverField('standard'),...detailCover,stageClass:''},
];
const productMediaByTemplate={
  standard:productMedia,
  medical:[squareCatalogPhoto,{key:productCoverField('medical'),...detailCover,stageClass:'wide-stage'}],
  export:[squareCatalogPhoto],
};
/** 编辑和查看共用这套图片栏位；外贸旧封面仍随历史保留，海报由独立图库维护。 */
export const productMediaFor = (template:ProductTemplate) => productMediaByTemplate[template];
export const caseMedia=[{key:'image_asset_id',label:'案例图片'}];

/** All products share one gallery capacity. Export keeps its three-image publication minimum. */
export function productGallery(template:ProductTemplate) {
  const exportProduct=template==='export';
  return {label:exportProduct?'产品海报':'详情竖图',min:exportProduct?3:1,max:20};
}

/** Read the saved order, treating an explicitly empty gallery as a removal of the old image. */
export function productDetailAssets(body: Body | null | undefined): string[] {
  const images = Array.isArray(body?.detail_asset_ids) ? body.detail_asset_ids : [body?.detail_asset_id];
  return images.filter((id): id is string => typeof id === 'string' && /^[1-9][0-9]*$/.test(id));
}

type ItemKind = 'product' | 'case';
const caseEditorFields = [
  [...caseBasicFields.map(field => field.key), 'category_key', 'related_product_id', ...caseExtraFields.map(field => field.key)],
  [...caseDetails.map(field => field.key), ...caseMedia.map(field => field.key), 'sort_order'],
];
const standardBasics = ['formula_codes','production_status','short_benefit'];
const caseRequired = [...caseBasicFields.map(field=>field.key),'highlight','image_asset_id'];

function requiredEditorFields(kind:ItemKind,template:ProductTemplate):string[] {
  if(kind==='case')return caseRequired;
  if(template!=='standard')return ['name'];
  return ['name',...standardBasics,...detailFields.map(field=>field.key),'cover_asset_id','detail_asset_ids','place_ids'];
}

/** Identify the saved-draft fields that need a value, including grouped controls. */
export function isDraftFieldRequired(kind:ItemKind,field:string,template:ProductTemplate='standard'):boolean {
  return requiredEditorFields(kind,template).includes(field);
}

/** Check missing draft fields before a request. Image and directory validity still belong to the API. */
export function requiredDraftIssues(kind: ItemKind, body: Body, placements: readonly string[]): Issue[] {
  const template=getProductTemplate(body);
  const missing: Record<string, string> = {};
  for (const field of requiredEditorFields(kind,template)) {
    if (!text(body[field]).trim()) missing[field] = '请填写此必填项';
  }
  if (kind==='product'&&template!=='standard') {
    // These templates can save incomplete drafts. Publishing remains subject to the API checks.
    const gallery=productGallery(template);
    if(productDetailAssets(body).length>gallery.max)missing.detail_asset_ids=`最多保留 ${gallery.max} 张${gallery.label}`;
  } else if (kind === 'product') {
    const gallery=productGallery(template);
    const count=productDetailAssets(body).length;
    if(count>=gallery.min&&count<=gallery.max)delete missing.detail_asset_ids;
    else if(count>gallery.max)missing.detail_asset_ids=`最多保留 ${gallery.max} 张${gallery.label}`;
    else missing.detail_asset_ids=`请上传至少 ${gallery.min} 张${gallery.label}`;
    if (placements.length) delete missing.place_ids;
    else missing.place_ids = '请选择至少 1 个展示位置';
    if (missing.cover_asset_id) missing.cover_asset_id = '请上传产品封面图';
    if(getFormulaCodes(body).length)delete missing.formula_codes;
    else missing.formula_codes='请至少填写 1 条配方编号';
    const incomplete=rows(body.formula_codes).findIndex(row=>text(row.label).trim()&&!text(row.code).trim());
    if(incomplete>=0)missing.formula_codes=`请填写第 ${incomplete+1} 条配方编号`;
  } else if (missing.image_asset_id) {
    missing.image_asset_id = '请上传案例图片';
  }
  return Object.entries(missing).map(([field, reason]) => ({field, reason}));
}

/** Match API paths to their editor controls, including indexed issues in the legacy/current gallery. */
export function draftIssueLocations(kind:ItemKind,issues:readonly Issue[],template:ProductTemplate='standard') {
  const fields = kind==='case' ? caseEditorFields : [
    ['product_template',...basicFields.map(field=>field.key),...(template==='standard'?standardBasics:[])],
    productDetailFieldsFor(template).map(field=>field.key),
    [...productMediaFor(template).map(field=>field.key),'detail_asset_ids','place_ids'],
  ];
  const errors: Record<string, string> = {};
  const unmapped: Issue[] = [];
  for (const issue of issues) {
    const root = issue.field.replace(/^(?:body\.)+/, '').split('.')[0];
    const field = root==='detail_asset_id' ? 'detail_asset_ids'
      : kind==='product'&&template==='standard'&&root==='formula_no' ? 'formula_codes' : root;
    if (fields.some(step => step.includes(field))) errors[field] ??= issue.reason;
    else unmapped.push(issue);
  }
  for (const [step, keys] of fields.entries()) {
    const field = keys.find(key => errors[key]);
    if (field) return {errors, unmapped, first: {field, step}};
  }
  return {errors, unmapped, first: null};
}
