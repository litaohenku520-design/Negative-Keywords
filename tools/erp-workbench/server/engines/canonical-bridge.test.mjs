import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(dirname, '../../../..');
const testStore = `canonical-test-${process.pid}`;
process.env.DISCOVER_STORE_ID = testStore;

const { UPLOADS_DIR } = await import('./file-io.mjs');
const { getCanonicalStatus, queueCanonicalImport } = await import('./canonical-bridge.mjs');

function safeRemove(target) {
  const absolute = path.resolve(target);
  const relative = path.relative(pluginRoot, absolute);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  fs.rmSync(absolute, { recursive: true, force: true });
}

test('uploaded ad rows reach the canonical cache without merging campaigns', async () => {
  const file = path.join(UPLOADS_DIR, 'canonical-bridge-fixture.csv');
  const storeRoot = path.join(pluginRoot, 'stores', testStore);
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(file, '广告组合名称,广告活动名称,广告组名称,广告SKU,花费\n组合1,活动1,组1,SKU1,2\n组合2,活动2,组2,SKU1,3\n', 'utf8');
    assert.equal(queueCanonicalImport(file).queued, true);
    let status;
    for (let i = 0; i < 100; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      status = getCanonicalStatus();
      if (!status.running && !status.pending.length && status.last) break;
    }
    assert.equal(status?.last?.state, 'completed', status?.last?.error);
    assert.equal(status.last.importedRows, 2);
    assert.equal(status.last.sheets[0].kind, 'ad_products');
  } finally {
    safeRemove(path.dirname(UPLOADS_DIR));
    safeRemove(storeRoot);
  }
});
