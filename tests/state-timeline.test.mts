import assert from 'node:assert/strict';
import test from 'node:test';
import { stateAtTime, stateTimelineRows, timelineFraction } from '../src/pages/state-timeline.ts';

test('shows only sensors with transitions in range and extends each state until the next transition', () => {
  const rows = stateTimelineRows([
    { code: 112, name: 'Door', time: 20, state: 'Open', severity: 4 },
    { code: 112, name: 'Door', time: 40, state: 'Closed', severity: 1 },
    { code: 112, name: 'Door', time: 5, state: 'Closed', severity: 1 },
    { code: 113, name: 'Motion', time: 101, state: 'Motion', severity: 2 },
  ], 10, 100);
  assert.deepEqual(rows, [{
    code: 112, name: 'Door', segments: [
      { start: 20, end: 40, state: 'Open', severity: 4 },
      { start: 40, end: 100, state: 'Closed', severity: 1 },
    ],
  }]);
});

test('merges consecutive equal states and keeps same-named sensor codes separate', () => {
  const rows = stateTimelineRows([
    { code: 2, name: 'Relay', time: 15, state: 'On', severity: 1 },
    { code: 2, name: 'Relay', time: 20, state: 'On', severity: 1 },
    { code: 2, name: 'Relay', time: 30, state: 'On', severity: 2 },
    { code: 1, name: 'Relay', time: 25, state: 'Off', severity: undefined },
  ], 10, 40);
  assert.deepEqual(rows.map(row => row.code), [1, 2]);
  assert.deepEqual(rows[1].segments, [
    { start: 15, end: 30, state: 'On', severity: 1 },
    { start: 30, end: 40, state: 'On', severity: 2 },
  ]);
});

test('finds the state at the hovered time without inventing a state before the first event', () => {
  const [row] = stateTimelineRows([
    { code: 112, name: 'Door', time: 20, state: 'Open', severity: 4 },
    { code: 112, name: 'Door', time: 40, state: 'Closed', severity: 1 },
  ], 10, 100);
  assert.equal(stateAtTime(row, 19), undefined);
  assert.equal(stateAtTime(row, 39)?.state, 'Open');
  assert.equal(stateAtTime(row, 40)?.state, 'Closed');
  assert.equal(stateAtTime(row, 100)?.state, 'Closed');
});

test('maps pointer positions to the track and clamps outside drags', () => {
  assert.equal(timelineFraction(50, 100, 200), 0);
  assert.equal(timelineFraction(150, 100, 200), 0.25);
  assert.equal(timelineFraction(350, 100, 200), 1);
  assert.equal(timelineFraction(100, 100, 0), 0);
});
