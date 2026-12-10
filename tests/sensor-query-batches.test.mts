import assert from 'node:assert/strict';
import test from 'node:test';
import { sensorCodeBatches } from '../src/sensor-query-batches.ts';

test('batches all unique sensor codes without exceeding the query limit', () => {
  const codes = Array.from({ length: 70 }, (_, index) => index);
  const batches = sensorCodeBatches([...codes, 2]);
  assert.deepEqual(batches.map(batch => batch.length), [32, 32, 6]);
  assert.deepEqual(batches.flat(), codes);
  assert.deepEqual(sensorCodeBatches([]), []);
});

test('rejects invalid sensor codes before querying any batch', () => {
  assert.throws(() => sensorCodeBatches([1, 32768]));
  assert.throws(() => sensorCodeBatches([1, -1]));
  assert.throws(() => sensorCodeBatches([1, 2.5]));
});
