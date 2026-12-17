import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { canCombineSiteLayouts, compareSensorCategories, measurementRowRange, orderGlobalPanels, reconcilePanelOrder, sensorLayoutRange, sensorPanelColumns, siteStatusPanelIds } from '../src/pages/dashboard-layout.ts';
import { formatHoverTime, nearestSeriesPoint, nearestTimePoint } from '../src/pages/chart-hover.ts';

const panels = new Map([
  ['summary', {}],
  ['stat-a', { group: 'stat' as const }],
  ['stat-b', { group: 'stat' as const }],
  ['chart-a', { group: 'chart' as const }],
  ['chart-b', { group: 'chart' as const }],
  ['timeline', { group: 'visual' as const }],
  ['other', {}],
]);

test('groups global electrical trends and places fuel and generator panels together', () => {
  const ids = ['fuel-by-site', 'measurement-frequency', 'power-by-site', 'measurement-runtime',
    'measurement-phase-current', 'fuel-trend', 'power-trend', 'measurement-phase-voltage', 'measurement-battery-voltage',
    'measurement-temperature-c', 'measurement-temperature-f', 'measurement-power-factor', 'power-reporting', 'power-factor'];
  const items = ids.map(id => ({ id }));
  assert.deepEqual(orderGlobalPanels(items).map(panel => panel.id), [
    'power-factor', 'power-reporting', 'fuel-trend', 'power-trend', 'measurement-battery-voltage',
    'measurement-phase-voltage', 'measurement-phase-current', 'measurement-frequency',
    'fuel-by-site', 'power-by-site',
    'measurement-runtime', 'measurement-temperature-c', 'measurement-temperature-f', 'measurement-power-factor',
  ]);
  assert.deepEqual(items.map(panel => panel.id), ids);
});

test('hover selects the nearest actual bucket and the closest series', () => {
  const points = [{ time: 10, value: 1 }, { time: 20, value: 3 }];
  assert.equal(nearestTimePoint([], 10), undefined);
  assert.deepEqual(nearestTimePoint(points, 0), points[0]);
  assert.deepEqual(nearestTimePoint(points, 17), points[1]);
  assert.deepEqual(nearestTimePoint(points, 30), points[1]);
  assert.deepEqual(nearestTimePoint(points, 15), points[0]);
  const series = new Map([
    ['site-a', points],
    ['site-b', [{ time: 10, value: 9 }, { time: 20, value: 8 }]],
    ['empty', []],
  ]);
  assert.deepEqual(nearestSeriesPoint(series, 18, 18, 7, time => time, value => value),
    { metric: 'site-b', point: { time: 20, value: 8 } });
  assert.equal(nearestSeriesPoint(new Map(), 10, 10, 0, time => time, value => value), undefined);
});

test('formats chart hover timestamps in local time with seconds', () => {
  assert.equal(formatHoverTime(new Date(2026, 11, 9, 5, 18, 3).getTime()), '2026-12-09 05:18:03');
});

test('groups the five site comparisons while preserving custom order and widths', () => {
  const ids = ['voltage', 'current', 'frequency', 'runtime', 'battery'];
  const measurements = new Map(ids.map(id => [id, { rowGroup: 'site-measurements' as const, columns: 6 }]));
  assert.deepEqual(measurementRowRange(['map', ...ids, 'sensor'], measurements, {}), { start: 1, end: 6 });
  assert.deepEqual(measurementRowRange(ids, measurements, { voltage: { columns: 6 } }), { start: 0, end: 5 });
  assert.deepEqual(measurementRowRange(['voltage', 'current', 'sensor', 'frequency', 'runtime', 'battery'], measurements, {}), { start: 0, end: 2 });
  assert.deepEqual(measurementRowRange(ids.slice(0, 4), measurements, {}), { start: 0, end: 4 });
  assert.equal(measurementRowRange(ids, measurements, { voltage: { columns: 5, customWidth: true } }), undefined);
  assert.equal(measurementRowRange(ids, measurements, { voltage: { columns: 6, customWidth: true } }), undefined);
});

test('places status beside comparisons only when their default groups are adjacent', () => {
  const measurements = { start: 1, end: 6 };
  const sensors = { start: 6, split: 8, end: 12 };
  assert.equal(canCombineSiteLayouts(measurements, sensors), true);
  assert.equal(canCombineSiteLayouts(measurements, { ...sensors, start: 7 }), false);
  assert.equal(canCombineSiteLayouts(measurements, { start: 6, split: 8, end: 8 }), false);
  assert.equal(canCombineSiteLayouts(undefined, sensors), false);
  assert.equal(canCombineSiteLayouts(measurements, undefined), false);
});

test('places new charts after their related panels without rearranging saved panels', () => {
  const items = [
    { id: 'fuel-trend' }, { id: 'fuel-by-site', insertAfter: 'fuel-trend' },
    { id: 'power-trend' }, { id: 'power-by-site', insertAfter: 'power-trend' }, { id: 'table' },
  ];
  assert.deepEqual(reconcilePanelOrder([], items), items.map(item => item.id));
  assert.deepEqual(reconcilePanelOrder(['power-trend', 'table', 'fuel-trend'], items),
    ['power-trend', 'power-by-site', 'table', 'fuel-trend', 'fuel-by-site']);
  assert.deepEqual(reconcilePanelOrder(['power-by-site', 'fuel-trend', 'power-trend'], items),
    ['power-by-site', 'fuel-trend', 'fuel-by-site', 'power-trend', 'table']);
});

test('groups contiguous stats and charts and supports stat-only results', () => {
  assert.deepEqual(sensorLayoutRange(['summary', 'stat-a', 'stat-b', 'chart-a', 'chart-b', 'other'], panels, {}),
    { start: 1, split: 3, end: 5 });
  assert.deepEqual(sensorLayoutRange(['summary', 'stat-a', 'other'], panels, {}), { start: 1, split: 2, end: 2 });
  assert.deepEqual(sensorLayoutRange(['stat-a', 'chart-a', 'timeline', 'other'], panels, {}),
    { start: 0, split: 1, end: 3 });
});

test('collects status panels for the site-map sidebar in saved order', () => {
  const sitePanels = new Map([
    ['map', {}],
    ['status-a', { group: 'stat' as const }],
    ['chart', { group: 'chart' as const }],
    ['status-b', { group: 'stat' as const }],
  ]);
  assert.deepEqual(siteStatusPanelIds(['map', 'status-b', 'chart', 'status-a'], sitePanels), ['status-b', 'status-a']);
});

test('preserves custom cross-group ordering and stat widths in the regular grid', () => {
  assert.equal(sensorLayoutRange(['stat-a', 'chart-a', 'stat-b', 'chart-b'], panels, {}), undefined);
  assert.equal(sensorLayoutRange(['chart-a', 'stat-a'], panels, {}), undefined);
  assert.equal(sensorLayoutRange(['stat-a', 'other', 'chart-a'], panels, {}), undefined);
  assert.equal(sensorLayoutRange(['stat-a', 'chart-a'], panels, { 'stat-a': { columns: 3 } }), undefined);
  assert.equal(sensorLayoutRange(['stat-a', 'timeline', 'stat-b'], panels, {}), undefined);
});

test('sizes sensor visualizations consistently while keeping sparse rows filled', () => {
  assert.equal(sensorPanelColumns('timeseries', 1), 12);
  assert.equal(sensorPanelColumns('timeline', 2), 6);
  assert.equal(sensorPanelColumns('timeseries', 3), 4);
  assert.equal(sensorPanelColumns('timeseries', 6), 2);
  assert.equal(sensorPanelColumns('timeline', 6), 2);
  assert.equal(sensorPanelColumns('gauge', 6), 2);
  assert.equal(sensorPanelColumns('stat', 1), 2);
});

test('groups related visual categories without disturbing sensors in the same category', () => {
  const sensors = [
    { name: 'Fuel level', category: 'fuel' },
    { name: 'Current', category: 'electrical' },
    { name: 'Generator frequency', category: 'generator' },
    { name: 'Voltage', category: 'electrical' },
    { name: 'Battery', category: 'battery' },
    { name: 'Other', category: 'general' },
  ];
  assert.deepEqual(sensors.sort((a, b) => compareSensorCategories(a.category, b.category)).map(sensor => sensor.name),
    ['Current', 'Voltage', 'Battery', 'Generator frequency', 'Fuel level', 'Other']);
  assert.ok(compareSensorCategories('general', 'unrecognized') < 0);
});
