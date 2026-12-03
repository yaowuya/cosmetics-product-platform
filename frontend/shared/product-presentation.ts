import { rows, text, type Body } from './contracts.ts';

export type ProductTemplate = 'standard' | 'medical' | 'export';
export interface FormulaCode { label?: string; code: string }

/** Resolve an explicit product template while keeping older bodies on the standard view. */
export function getProductTemplate(body: Body): ProductTemplate {
  const template = body.product_template;
  return template === 'medical' || template === 'export' ? template : 'standard';
}

/** Keep authored formula order. Only a missing array falls back to an older single-code field. */
export function getFormulaCodes(body: Body): FormulaCode[] {
  if (!Array.isArray(body.formula_codes)) {
    const code = text(body.formula_no).trim();
    return code ? [{ code }] : [];
  }
  return rows(body.formula_codes).flatMap(row => {
    const code = text(row.code).trim();
    const label = text(row.label).trim();
    if (!code) return [];
    return [label ? { label, code } : { code }];
  });
}
