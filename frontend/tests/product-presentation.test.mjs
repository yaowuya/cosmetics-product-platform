import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getFormulaCodes, getProductTemplate } from '../shared/product-presentation.ts';

test('无版型的旧资料使用常规展示，已声明的版型保持不变', () => {
  assert.equal(getProductTemplate({}), 'standard');
  assert.equal(getProductTemplate({ product_template: 'medical' }), 'medical');
  assert.equal(getProductTemplate({ product_template: 'export' }), 'export');
});

test('多条配方编码保留顺序，显式空数组不恢复旧编码', () => {
  const formula_codes = [{ label: '油相', code: 'PHASE-01' }, { code: 'PHASE-02' }];
  assert.deepEqual(getFormulaCodes({ formula_codes, formula_no: 'OLD-1' }), formula_codes);
  assert.deepEqual(getFormulaCodes({ formula_codes: [], formula_no: 'OLD-1' }), []);
  assert.deepEqual(getFormulaCodes({ formula_no: 'OLD-1' }), [{ code: 'OLD-1' }]);
});
