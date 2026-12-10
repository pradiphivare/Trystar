import assert from 'node:assert/strict';
import test from 'node:test';
import { activeAlarmSummary, equipmentBySite, fuelSiteBars, generatorSiteCounts, latestPowerSiteBars, powerSiteSummary, powerSource, readingTime, sitesNeedingAttention, sortSiteHealth } from '../src/pages/global-sites.ts';
import type { SiteHealth } from '../src/types.ts';

function site(name: string, status: SiteHealth['status'], alarms: number, lastReadingAt: string | null): SiteHealth {
  return { serial_no: name, site_name: name, ip_address: name, group_id: 'g', latitude: null, longitude: null, city: null,
    status, activeAlarmCount: alarms, criticalAlarmCount: alarms, highestAlarmSeverity: null, lastReadingAt };
}

test('attention list prioritizes offline, stale and missing sites, then online alarms', () => {
  const sites = [
    site('healthy', 'online', 0, null), site('alarm', 'online', 2, null),
    site('stale', 'stale', 0, null), site('offline', 'offline', 0, null),
    site('missing', 'missing', 0, null),
  ];
  assert.deepEqual(sitesNeedingAttention(sites).map(row => row.serial_no), ['offline', 'stale', 'missing', 'alarm']);
});

test('alarm column sorts by critical count, not total active alarms', () => {
  const major = { ...site('major', 'online', 9, null), criticalAlarmCount: 0 };
  const critical = { ...site('critical', 'online', 2, null), criticalAlarmCount: 2 };
  assert.deepEqual(sortSiteHealth([major, critical], 'alarms', 'desc').map(row => row.serial_no), ['critical', 'major']);
});

test('counts each active severity separately and selects the highest nonzero severity', () => {
  const major = activeAlarmSummary([{ severity: 4 }, { severity: '3' }, { severity: 2 }]);
  assert.equal(major.total, 3);
  assert.deepEqual(major.counts, { critical: 0, major: 1, minor: 1, warning: 1 });
  assert.deepEqual(major.highest, { severity: 'major', count: 1 });
  const critical = activeAlarmSummary([{ severity: 5 }, { severity: '5' }, { severity: 4 }, { severity: 6 }]);
  assert.deepEqual(critical.highest, { severity: 'critical', count: 2 });
  assert.equal(critical.unknown, 1);
  assert.deepEqual(activeAlarmSummary([{ severity: 6 }]).highest, { severity: 'unknown', count: 1 });
  assert.equal(activeAlarmSummary([]).highest, undefined);
});

test('table sorts without mutating input and leaves missing timestamps last', () => {
  const sites = [site('b', 'online', 2, null), site('a', 'stale', 1, '2026-01-01T00:00:00Z')];
  assert.deepEqual(sortSiteHealth(sites, 'alarms', 'desc').map(row => row.serial_no), ['b', 'a']);
  assert.deepEqual(sortSiteHealth(sites, 'lastReading', 'desc').map(row => row.serial_no), ['a', 'b']);
  assert.deepEqual(sites.map(row => row.serial_no), ['b', 'a']);
});

test('sorts fuel and power numerically within units and leaves ambiguous readings last', () => {
  const sites = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => site(name, 'online', 0, null));
  const metrics = equipmentBySite([
    { serial_no: 'a', metric: 'fuel', value: 10, unit: 'Litres' },
    { serial_no: 'b', metric: 'fuel', value: 2, unit: 'L' },
    { serial_no: 'b', metric: 'fuel', value: 8, unit: 'Liters' },
    { serial_no: 'c', metric: 'fuel', value: 1, unit: 'Gallons' },
    { serial_no: 'd', metric: 'fuel', value: 3, unit: 'L' },
    { serial_no: 'd', metric: 'fuel', value: 4, unit: 'Gallons' },
    { serial_no: 'e', metric: 'fuel', value: 5, unit: 'L', metadata_conflict: true },
    { serial_no: 'f', metric: 'fuel', value: 6, unit: '' },
    { serial_no: 'a', metric: 'power', value: 11, unit: 'kW' },
    { serial_no: 'b', metric: 'power', value: 0, unit: 'kW' },
    { serial_no: 'c', metric: 'power', value: 2, unit: 'kW' },
  ]);
  assert.deepEqual(sortSiteHealth(sites, 'fuel', 'asc', metrics).map(row => row.serial_no), ['b', 'd', 'c', 'a', 'e', 'f']);
  assert.deepEqual(sortSiteHealth(sites, 'fuel', 'desc', metrics).map(row => row.serial_no), ['a', 'c', 'd', 'b', 'e', 'f']);
  assert.deepEqual(sortSiteHealth(sites, 'power', 'desc', metrics).map(row => row.serial_no), ['a', 'c', 'b', 'd', 'e', 'f']);
});

test('sorts displayed site names and recognized power sources in both directions', () => {
  const sites = [
    { ...site('a', 'online', 0, null), site_name: 'Site 10' },
    { ...site('b', 'online', 0, null), site_name: 'Site 2' },
    { ...site('c', 'online', 0, null), site_name: 'Site 3' },
  ];
  const metrics = equipmentBySite([
    { serial_no: 'a', metric: 'power-source', is_state: true, state: 'Grid' },
    { serial_no: 'b', metric: 'power-source', is_state: true, state: 'Battery' },
  ]);
  assert.deepEqual(sortSiteHealth(sites, 'site', 'asc').map(row => row.serial_no), ['b', 'c', 'a']);
  assert.deepEqual(sortSiteHealth(sites, 'powerSource', 'asc', metrics).map(row => row.serial_no), ['b', 'a', 'c']);
  assert.deepEqual(sortSiteHealth(sites, 'powerSource', 'desc', metrics).map(row => row.serial_no), ['a', 'b', 'c']);
});

test('handles Grafana epoch timestamps as well as ISO dates', () => {
  const expected = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(readingTime(String(expected)), expected);
  assert.equal(readingTime(String(expected / 1000)), expected);
  assert.equal(readingTime('2026-01-01T00:00:00Z'), expected);
  assert.equal(readingTime('invalid'), undefined);
  const sites = [site('earlier', 'online', 0, '1767225600000'), site('later', 'online', 0, '1767312000000')];
  assert.deepEqual(sortSiteHealth(sites, 'lastReading', 'desc').map(row => row.serial_no), ['later', 'earlier']);
});

test('formats only observed equipment values and reports conflicting metadata', () => {
  const rows = [
    { serial_no: 's1', metric: 'fuel', sensor_name: 'Diesel Level', value: 111.13, unit: 'Gallons', metadata_conflict: false },
    { serial_no: 's1', metric: 'generator', sensor_name: 'Generator Status', is_state: true, state: 'Running', severity: 3 },
    { serial_no: 's1', metric: 'power', sensor_name: 'Total Power KW', value: null, metadata_conflict: false },
    { serial_no: 's2', metric: 'fuel', sensor_name: 'Fuel X', value: 99, metadata_conflict: true },
    { serial_no: 's2', metric: 'generator', sensor_name: 'Generator Status', is_state: true, state: '', state_time: '1767225600000' },
    { serial_no: 's2', metric: 'power', sensor_name: 'Total Power KW', value: null, reading_time: '1767225600000' },
  ];
  const grouped = equipmentBySite(rows);
  assert.equal(grouped.get('s1')?.[0].value, '420.67 L');
  assert.equal(grouped.get('s1')?.[1].value, 'Running');
  assert.equal(grouped.get('s1')?.[1].severity, 3);
  assert.equal(grouped.get('s1')?.[2].value, 'No recent reading');
  assert.equal(grouped.get('s2')?.[0].value, 'Unverified metadata');
  assert.equal(grouped.get('s2')?.[1].value, 'Unknown state');
  assert.equal(grouped.get('s2')?.[2].value, 'No valid reading');
});

test('fuel bars retain each verified reading and keep incompatible or missing units separate', () => {
  const sites = [site('site2', 'online', 0, null), site('site10', 'online', 0, null)];
  const { bars, omitted } = fuelSiteBars([
    { serial_no: 'site2', metric: 'fuel', code: 145, sensor_name: 'Diesel Level', value: 10, unit: 'Gallons', reading_time: '2026-01-01T10:00:00Z' },
    { serial_no: 'site2', metric: 'fuel', code: 151, sensor_name: 'Fuel X', value: 12, unit: 'Liters' },
    { serial_no: 'site10', metric: 'fuel', code: 145, sensor_name: 'Diesel Level', value: '13', unit: 'litres' },
    { serial_no: 'site10', metric: 'fuel', code: 151, value: 20, unit: '' },
    { serial_no: 'site10', metric: 'fuel', code: 232, value: 40, unit: 'L', metadata_conflict: true },
    { serial_no: 'site10', metric: 'fuel', code: 234, value: null, unit: 'L' },
    { serial_no: 'outside', metric: 'fuel', code: 145, value: 1, unit: 'L' },
  ], sites);
  assert.deepEqual(bars.map(({ site: name, sensor, unit, value }) => [name, sensor, unit, value]), [
    ['site2', 'Diesel Level', 'L', 37.85411784],
    ['site2', 'Fuel X', 'L', 12],
    ['site10', 'Diesel Level', 'L', 13],
  ]);
  assert.equal(omitted, 3);
  assert.equal(bars[0].time, Date.parse('2026-01-01T10:00:00Z'));
  assert.equal(bars[1].time, undefined);
});

test('power bars show each sensor and exclude ambiguous sites from the total', () => {
  const sites = [site('site2', 'online', 0, null), site('site10', 'online', 0, null)];
  const bars = latestPowerSiteBars([
    { kind: 'power', serial_no: 'site2', sensor_code: '1', metric: 'sensor 1', time: '2026-01-01T10:00:00Z', value: 4 },
    { kind: 'power', serial_no: 'site2', sensor_code: '1', metric: 'sensor 1', time: '2026-01-01T11:00:00Z', value: 0 },
    { kind: 'power', serial_no: 'site2', sensor_code: '2', metric: 'sensor 2', time: '2026-01-01T11:00:00Z', value: 7 },
    { kind: 'phase-voltage', serial_no: 'site2', time: '2026-01-01T12:00:00Z', value: 230 },
    { kind: 'power', serial_no: 'site2', sensor_code: '1', time: '2026-01-01T12:00:00Z', value: null },
    { kind: 'power', serial_no: 'site10', sensor_code: '1', time: '2026-01-01T10:00:00Z', value: '1.5' },
    { kind: 'power', serial_no: 'site10', sensor_code: '1', time: 'invalid', value: 100 },
    { kind: 'power', serial_no: 'other', sensor_code: '1', time: '2026-01-01T10:00:00Z', value: 8 },
    { kind: 'power', serial_no: 'site10', time: '2026-01-01T10:00:00Z', value: 8 },
    { time: '2026-01-01T12:00:00Z', value: 9 },
  ], sites);
  assert.deepEqual(bars.map(({ site: name, value, unit }) => [name, value, unit]),
    [['site2', 0, 'kW'], ['site2', 7, 'kW'], ['site10', 1.5, 'kW']]);
  assert.equal(bars[0].time, Date.parse('2026-01-01T11:00:00Z'));
  assert.deepEqual(powerSiteSummary(bars), { total: 1.5, sites: 2, ambiguousSites: 1 });
  assert.deepEqual(powerSiteSummary([]), { total: undefined, sites: 0, ambiguousSites: 0 });
  assert.equal(powerSiteSummary(bars.slice(0, 2)).total, undefined);
  assert.equal(powerSiteSummary([bars[0]]).total, 0);
});

test('generator count requires one explicit recognized state per site, not frequency', () => {
  const rows = [
    { serial_no: 'a', metric: 'generator', is_state: true, state: 'Running' },
    { serial_no: 'b', metric: 'generator', is_state: true, state: 'Off' },
    { serial_no: 'c', metric: 'generator', value: 60 },
    { serial_no: 'd', metric: 'generator', is_state: true, state: 'Running', metadata_conflict: true },
    { serial_no: 'e', metric: 'generator', is_state: true, state: 'Running' },
    { serial_no: 'e', metric: 'generator', is_state: true, state: 'Off' },
  ];
  assert.deepEqual(generatorSiteCounts(rows), { running: 1, reporting: 2 });
  assert.deepEqual(generatorSiteCounts([]), { running: 0, reporting: 0 });
});

test('power source requires a recognized explicit state and rejects conflicts', () => {
  const rows = [
    { serial_no: 'grid', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: 'Mains' },
    { serial_no: 'generator', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: 'On Generator' },
    { serial_no: 'battery', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: 'On Battery' },
    { serial_no: 'indicators', metric: 'generator', sensor_name: 'Gen Frequency', value: 60 },
    { serial_no: 'indicators', metric: 'power-status', sensor_name: 'AC Power', is_state: true, state: 'Okay' },
    { serial_no: 'unverified', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: 'Grid', metadata_conflict: true },
    { serial_no: 'conflict', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: 'Grid' },
    { serial_no: 'conflict', metric: 'power-source', sensor_name: 'Active Power Source', is_state: true, state: 'Battery' },
    { serial_no: 'unrecognized', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: 'Normal' },
    { serial_no: 'no-history', metric: 'power-source', sensor_name: 'Power Source', is_state: true, state: '' },
  ];
  const grouped = equipmentBySite(rows);
  assert.equal(powerSource(grouped.get('grid') ?? []), 'Grid');
  assert.equal(powerSource(grouped.get('generator') ?? []), 'Generator');
  assert.equal(powerSource(grouped.get('battery') ?? []), 'Battery');
  assert.equal(powerSource(grouped.get('indicators') ?? []), 'Unknown');
  assert.equal(powerSource(grouped.get('unverified') ?? []), 'Unverified');
  assert.equal(powerSource(grouped.get('conflict') ?? []), 'Conflicting');
  assert.equal(powerSource(grouped.get('unrecognized') ?? []), 'Unknown');
  assert.equal(powerSource(grouped.get('no-history') ?? []), 'Unknown');
});
