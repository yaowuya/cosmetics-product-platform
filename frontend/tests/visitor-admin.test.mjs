import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftImage } from '../admin/src/editor.ts';

test('visitor management has its own management route gate', () => {
  const routes = readFileSync(new URL('../admin/src/routes.ts', import.meta.url), 'utf8');
  assert.ok(/path:'\/visitor-accounts'.*meta:\{manage:true\}/.test(routes), 'route requires management');
  assert.ok(/to\.meta\.manage\s*&&\s*!account\.value\?\.can_manage/.test(routes), 'guard checks actual management permission');
});

test('a released image uses the exact loaded version under editor authority', () => {
  const item = { id: '2', draft: null, live_id: '8', live_seq: 3, revision: '6' };
  assert.equal(draftImage(item, '5', {}), '/api/admin/media/5?item_id=2&seq=3');
  assert.equal(draftImage({ ...item, live_seq: null }, '5', {}), '');
  assert.equal(draftImage({ ...item, draft: {} }, '5', {}), '/api/admin/media/5?item_id=2&revision=6');
});
