import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { HOME_IMAGE_ROOT, hero, metrics, bases, productLines, brandRows } from '../h5/src/home-content.ts';

const images = [hero.image, ...bases.map(base => base.image), ...brandRows.flat().map(brand => brand.image)];

test('首页数据覆盖设计稿的五个区块', () => {
  assert.equal(hero.titleLines.length, 2);
  assert.equal(metrics.length, 4);
  assert.equal(bases.length, 4);
  assert.equal(productLines.length, 4);
  assert.deepEqual(brandRows.map(row => row.length), [3, 4, 3, 4, 3, 4]);
  assert.equal(new Set(images).size, 26);
  assert.ok(images.every(src => src.startsWith(HOME_IMAGE_ROOT)));
  assert.ok(productLines.every(line => line.href === '/catalog'));
  assert.ok(productLines.every(line => line.board.length > 0 && line.description.length > 0));
  assert.ok(brandRows.flat().every(brand => brand.alt.length > 0));
});

test('首页主视觉文案与当前品牌定位一致', () => {
  assert.deepEqual(hero.titleLines, ['医研共创 · 妆械联合', '依托医科大学团队领衔']);
  assert.equal(hero.subtitle, '——专注超级功效护肤制造');
});

test('每个素材文件都存在于 static 目录', async () => {
  const root = new URL('../h5/src/static/home/', import.meta.url);
  for (const src of images) await access(new URL(src.slice(HOME_IMAGE_ROOT.length), root));
});
