import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkIntelligenceRows,
  prepareIntelligenceRows,
  persistIntelligenceSource,
} from '../supabase/functions/_shared/intelligence-cache.mjs';

test('intelligence cache keeps a user review state during automatic source refresh', () => {
  const rows = prepareIntelligenceRows('owner-1', [
    { external_id: 'same', title: '更新后的标题', status: 'candidate' },
    { external_id: 'same', title: '重复项', status: 'candidate' },
    { external_id: 'new', title: '新情报', status: 'candidate' },
  ], [{ external_id: 'same', status: 'actioned' }]);

  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.external_id === 'same').status, 'actioned');
  assert.equal(rows.find((row) => row.external_id === 'new').status, 'candidate');
  assert.ok(rows.every((row) => row.user_id === 'owner-1'));
});

test('intelligence cache chunks independent source batches', () => {
  const chunks = chunkIntelligenceRows(Array.from({ length: 81 }, (_, index) => ({ external_id: String(index) })), 50);
  assert.deepEqual(chunks.map((chunk) => chunk.length), [50, 31]);
});

test('large Feishu imports bound status lookups and retain review states across batches', async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({ external_id: String(index), title: 'Sample' }));
  const written = [];
  const readSizes = [];
  const result = await persistIntelligenceSource('owner', rows, {
    readStatuses: async (ids) => {
      readSizes.push(ids.length);
      return { data: ids.includes('100') ? [{ external_id: '100', status: 'ignored' }] : [] };
    },
    writeRows: async (batch) => { written.push(...batch); return {}; },
  });
  assert.deepEqual(readSizes, [50, 50, 1]);
  assert.equal(result.count, 101);
  assert.equal(written.at(-1).status, 'ignored');
});

test('a later cache failure reports only the rows persisted so far', async () => {
  const rows = Array.from({ length: 51 }, (_, index) => ({ external_id: String(index) }));
  const result = await persistIntelligenceSource('owner', rows, {
    readStatuses: async (ids) => ids.includes('50') ? { error: true } : { data: [] },
    writeRows: async () => ({}),
  });
  assert.deepEqual(result, { count: 50, safeCode: 'intelligence_cache_status_read_failed' });
});
