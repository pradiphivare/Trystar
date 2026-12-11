import assert from 'node:assert/strict';
import test from 'node:test';
import sensorRulesJson from '../src/config/sensorRules.json' with { type: 'json' };
import { equipmentSeverity } from '../src/equipment-status.ts';
import { measurementInformation, sensorInformation } from '../src/pages/panel-information.ts';
import {
  ALARM_SEVERITY_DEFINITIONS,
  inferSensorPanelDefinition,
  isCatalogSensorCode,
  timeSeriesAxisLabel,
  usesEquipmentStatusCard,
  withSensorPanelDefinition,
} from '../src/panel-definitions.ts';

test('labels chart axes with the reported unit and preserves unknown units', () => {
  assert.equal(timeSeriesAxisLabel('V', 'Battery Voltage'), 'Voltage (V)');
  assert.equal(timeSeriesAxisLabel('Amperes', 'Average Current'), 'Current (A)');
  assert.equal(timeSeriesAxisLabel('mA', 'Current'), 'Current (mA)');
  assert.equal(timeSeriesAxisLabel('kW'), 'Power (kW)');
  assert.equal(timeSeriesAxisLabel('WH'), 'Energy (Wh)');
  assert.equal(timeSeriesAxisLabel('F', 'Oil Temperature'), 'Temperature (°F)');
  assert.equal(timeSeriesAxisLabel('Gallons'), 'Value (Gallons)');
  assert.equal(timeSeriesAxisLabel('', 'Battery Voltage'), 'Voltage');
  assert.equal(timeSeriesAxisLabel('', 'Oil Temperature'), 'Value');
  assert.equal(timeSeriesAxisLabel('custom', 'Voltage'), 'Value (custom)');
});

test('panel information distinguishes sensor readings from equipment alarm states', () => {
  const sensor = withSensorPanelDefinition({
    code: 112, name: 'Shelter Door', unit: null, sensorType: 'c', configuredSites: 1,
    metadataMissing: false, metadataConflict: false,
  });
  const status = sensorInformation(sensor, true);
  assert.equal(status.sensorCodes, '112');
  assert.match(status.source, /alarm state/);
  assert.match(status.source, /independent of the selected time range/);
  const reading = sensorInformation({ ...sensor, identityUnverified: true }, false);
  assert.match(reading.source, /within the selected time range/);
  assert.match(reading.note ?? '', /withheld/);
  assert.match(measurementInformation('Phase current comparison', false).sensorCodes ?? '', /vary by site/);
});

test('uses reference alarm severity codes', () => {
  assert.deepEqual(
    ALARM_SEVERITY_DEFINITIONS.map(({ id, code }) => [id, code]),
    [
      ['critical', 5],
      ['major', 4],
      ['minor', 3],
      ['warning', 2],
      ['info', 0],
    ]
  );
});

test('labels equipment severity including normal and unknown values', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(code => equipmentSeverity(code).label),
    ['Info', 'Normal', 'Warning', 'Minor', 'Major', 'Critical']);
  assert.equal(equipmentSeverity(undefined).label, 'Unknown');
  assert.equal(equipmentSeverity(6).label, 'Unknown');
});

test('applies fuel units, scaling, and thresholds only to defined fuel sensors', () => {
  const fuelLevel = inferSensorPanelDefinition({
    name: 'Fuel Sensor INTEGER',
    unit: null,
    sensorType: 'analog',
  });
  const genericFuel = inferSensorPanelDefinition({
    name: 'Fuel X',
    unit: null,
    sensorType: 'analog',
  });

  assert.equal(fuelLevel.visualization, 'timeseries');
  assert.equal(fuelLevel.displayUnit, 'L');
  assert.equal(fuelLevel.valueScale, 0.1);
  assert.deepEqual(fuelLevel.thresholds?.map(({ value, tone }) => [value, tone]), [
    [0, 'critical'],
    [100, 'warning'],
    [250, 'good'],
  ]);
  assert.equal(genericFuel.displayUnit, null);
});

test('builds a transformed door timeline and mapped generator status timeline', () => {
  const door = inferSensorPanelDefinition({
    name: 'Door Open Asentria',
    unit: null,
    sensorType: 'digital',
  });
  const relay = inferSensorPanelDefinition({
    name: 'DG Sensing Relay',
    unit: null,
    sensorType: 'digital',
  });

  assert.equal(door.visualization, 'timeline');
  assert.equal(door.valueScale, -1);
  assert.equal(door.valueOffset, 2);
  assert.deepEqual(relay.stateMappings?.map(({ value, label }) => [value, label]), [
    [0, 'OFF'],
    [1, 'ON'],
  ]);
});

test('selects gauge and stat panels with reference power-factor thresholds', () => {
  const factor = inferSensorPanelDefinition({
    name: 'Power Factor',
    unit: null,
    sensorType: 'analog',
  });
  const runtime = inferSensorPanelDefinition({
    name: 'Generator Run Hours',
    unit: 'h',
    sensorType: 'counter',
  });
  const referencePfName = inferSensorPanelDefinition({
    name: 'acmon_01_script PF Total',
    unit: null,
    sensorType: 'analog',
  });
  const powerUnitConflict = inferSensorPanelDefinition({
    name: 'acmon_01_script PF Total',
    unit: 'W',
    sensorType: 'analog',
  });

  assert.equal(factor.visualization, 'gauge');
  assert.deepEqual(factor.gaugeRange, { min: 0, max: 1 });
  assert.deepEqual(factor.thresholds?.map(({ value, tone }) => [value, tone]), [
    [0, 'critical'],
    [0.8, 'warning'],
    [0.9, 'good'],
  ]);
  assert.equal(referencePfName.visualization, 'gauge');
  assert.equal(referencePfName.displayUnit, 'PF');
  assert.equal(powerUnitConflict.visualization, 'timeseries');
  assert.equal(powerUnitConflict.displayUnit, 'W');
  assert.equal(runtime.visualization, 'stat');
  assert.equal(runtime.showTrend, false);
});

test('uses catalog sensor codes for visualization and preserves per-site fuel units', () => {
  const fuelWithDisconnectInName = withSensorPanelDefinition({
    code: 151,
    name: 'Fuel X Disconnect',
    unit: 'Liters',
    sensorType: 'f',
    configuredSites: 1,
    metadataMissing: false,
    metadataConflict: false,
  });
  const diesel = withSensorPanelDefinition({
    code: 145,
    name: 'Diesel Level',
    unit: 'Gallons',
    sensorType: 'f',
    configuredSites: 1,
    metadataMissing: false,
    metadataConflict: false,
  });

  assert.equal(fuelWithDisconnectInName.panel.visualization, 'timeseries');
  assert.equal(fuelWithDisconnectInName.panel.displayUnit, 'Liters');
  assert.equal(diesel.panel.visualization, 'timeseries');
  assert.equal(diesel.panel.displayUnit, 'Gallons');
  assert.ok(diesel.catalogConflictFields.includes('unit'));
});

test('live metadata conflicts do not apply a different catalog sensor mapping', () => {
  const sensor = withSensorPanelDefinition({
    code: 101, name: 'acmon_01_script Average Current', unit: 'A', sensorType: 'a',
    configuredSites: 1, metadataMissing: false, metadataConflict: false,
  });
  assert.equal(sensor.liveCatalogMismatch, true);
  assert.equal(sensor.panel.visualization, 'timeseries');
  assert.equal(sensor.panel.displayUnit, 'A');
  assert.equal(sensor.panel.valueScale, 1);
  assert.equal(sensor.panel.stateMappings, undefined);
  assert.equal(usesEquipmentStatusCard(sensor, true), false);
});

test('shows requested contact sensor readings as time series even when equipment status exists', () => {
  for (const [code, name] of [
    [146, 'Heat Detector'], [147, 'Water Leak Sensor'], [152, 'Smoke / Fire'],
    [154, 'Multiple Rectifier'], [155, 'Rectifier'], [156, 'Temperature 2'], [212, 'Airflow'],
  ] as const) {
    const sensor = withSensorPanelDefinition({
      code, name, unit: null, sensorType: 'c', configuredSites: 1,
      metadataMissing: false, metadataConflict: false,
    });
    assert.equal(sensor.panel.visualization, 'timeseries', name);
    assert.equal(sensor.panel.showTrend, true, name);
    assert.equal(sensor.panel.displayUnit, null, name);
    assert.equal(usesEquipmentStatusCard(sensor, true), false, name);
  }
  const door = withSensorPanelDefinition({
    code: 112, name: 'Shelter Door', unit: null, sensorType: 'c', configuredSites: 1,
    metadataMissing: false, metadataConflict: false,
  });
  assert.equal(usesEquipmentStatusCard(door, true), true);
  assert.equal(usesEquipmentStatusCard(door, false), false);
});

test('uses catalog state mappings and exposes unresolved catalog conflicts', () => {
  const door = withSensorPanelDefinition({
    code: 174,
    name: 'Door',
    unit: null,
    sensorType: 'c',
    configuredSites: 1,
    metadataMissing: false,
    metadataConflict: false,
  });
  const ambiguousDoor = withSensorPanelDefinition({
    code: 112,
    name: 'Shelter Door',
    unit: null,
    sensorType: 'c',
    configuredSites: 1,
    metadataMissing: false,
    metadataConflict: false,
  });
  const missingMetadataDoor = withSensorPanelDefinition({
    code: 112,
    name: 'Sensor 112',
    unit: null,
    sensorType: null,
    configuredSites: 1,
    metadataMissing: true,
    metadataConflict: false,
  });
  const mismatchedName = withSensorPanelDefinition({
    code: 98,
    name: 'Door state',
    unit: null,
    sensorType: null,
    configuredSites: 1,
    metadataMissing: false,
    metadataConflict: false,
  });

  assert.equal(door.panel.visualization, 'timeline');
  assert.deepEqual(door.panel.stateMappings?.map(({ value, label }) => [value, label]), [
    [0, 'Open'],
    [1, 'Closed'],
  ]);
  assert.equal(ambiguousDoor.panel.visualization, 'status');
  assert.equal(ambiguousDoor.panel.stateMappings, undefined);
  assert.ok(ambiguousDoor.catalogConflictFields.includes('state'));
  assert.equal(missingMetadataDoor.panel.title, 'Shelter Door');
  assert.ok(!missingMetadataDoor.catalogConflictFields.includes('sensorName'));
  assert.equal(mismatchedName.panel.title, 'Door state');
  assert.ok(mismatchedName.catalogConflictFields.includes('sensorName'));
});

test('places the three requested contact sensors in status cards and flags conflicting inactive metadata', () => {
  for (const [code, name] of [[112, 'Shelter Door'], [113, 'Motion Sensor'], [166, 'Explosive Gas']] as const) {
    const sensor = withSensorPanelDefinition({
      code, name: `Sensor ${code}`, unit: null, sensorType: null, configuredSites: 0,
      metadataMissing: true, metadataConflict: false,
      inactiveMetadataName: 'Different sensor', inactiveMetadataNameVariants: 1,
    });
    assert.equal(sensor.panel.title, name);
    assert.equal(sensor.panel.visualization, 'status');
    assert.equal(sensor.panel.showTrend, false);
    assert.equal(sensor.panel.stateMappings, undefined);
    assert.equal(sensor.identityUnverified, true);
    assert.ok(sensor.catalogConflictFields.includes('sensorName'));

    const matching = withSensorPanelDefinition({
      code, name: `Sensor ${code}`, unit: null, sensorType: null, configuredSites: 0,
      metadataMissing: true, metadataConflict: false,
      inactiveMetadataName: name, inactiveMetadataNameVariants: 1,
    });
    assert.equal(matching.identityUnverified, false);
  }
});

test('applies a catalog-backed panel definition to every listed sensor code', () => {
  assert.equal(sensorRulesJson.rules.length, 273);
  for (const rule of sensorRulesJson.rules) {
    assert.equal(isCatalogSensorCode(Number(rule.match.sensorCode)), true);
    const sensor = withSensorPanelDefinition({
      code: Number(rule.match.sensorCode),
      name: rule.match.sensorName,
      unit: rule.metadata.unit,
      sensorType: rule.metadata.sensorType,
      configuredSites: 1,
      metadataMissing: false,
      metadataConflict: false,
    });

    const expectedVisualization = rule.visualization === 'state-timeline' ? 'timeline' : rule.visualization;

    assert.equal(sensor.panel.visualization, expectedVisualization, `sensor ${rule.match.sensorCode}`);
    if (expectedVisualization === 'stat') {
      assert.equal(sensor.panel.showTrend, false, `sensor ${rule.match.sensorCode}`);
    }
    assert.deepEqual(sensor.catalogConflictFields, rule.metadata.conflictFields, `sensor ${rule.match.sensorCode}`);
  }
});

test('excludes uncatalogued readings from discovered sensor panels', () => {
  for (const code of [0, 411, 454, 455, 456, 458, 459, 460, 462, 463, 464, 466]) {
    assert.equal(isCatalogSensorCode(code), false, `sensor ${code}`);
  }
  assert.equal(isCatalogSensorCode(111), true);
  assert.equal(isCatalogSensorCode(112), true);
});
