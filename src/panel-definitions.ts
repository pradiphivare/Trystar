import type {
  AlarmSeverity,
  DashboardSummary,
  SensorDefinition,
  SensorPanelCategory,
  SensorPanelDefinition,
  SensorStateMapping,
  SensorThreshold,
} from './types';
import sensorRulesJson from './config/sensorRules.js';

type CatalogVisualization = 'gauge' | 'timeseries' | 'state-timeline' | 'status' | 'stat';

type CatalogRule = {
  id: string;
  match: { sensorCode: string; sensorName: string };
  visualization: CatalogVisualization;
  preferTimeSeries?: boolean;
  unit?: string;
  decimals?: number;
  thresholds?: Array<{ value: number; color: string; label?: string }>;
  valueMappings?: Record<string, string>;
  metadata: {
    sensorName: string;
    group: string | null;
    sensorType: string | null;
    unit: string | null;
    exampleState: string | null;
    stateOptions: string[];
    telemetryOnly: boolean | null;
    disabled: boolean | null;
    conflictFields: string[];
    verifyInactiveIdentity?: boolean;
  };
};

const catalogRules = sensorRulesJson.rules as CatalogRule[];
const catalogRulesByCode = new Map<number, CatalogRule>(
  catalogRules.map(rule => [Number(rule.match.sensorCode), rule] as const)
);

export function isCatalogSensorCode(code: number): boolean {
  return catalogRulesByCode.has(code);
}

export function usesEquipmentStatusCard(sensor: SensorDefinition, hasEquipmentStatus: boolean): boolean {
  return hasEquipmentStatus && !sensor.liveCatalogMismatch && !sensor.panel.preferTimeSeries;
}

export function timeSeriesAxisLabel(unit: string, sensorName = ''): string {
  const rawUnit = unit.trim();
  const name = sensorName.toLowerCase();
  const units: Record<string, [string, string]> = {
    V: ['Voltage', 'V'],
    mV: ['Voltage', 'mV'],
    kV: ['Voltage', 'kV'],
    A: ['Current', 'A'],
    mA: ['Current', 'mA'],
    kA: ['Current', 'kA'],
    W: ['Power', 'W'],
    kW: ['Power', 'kW'],
    MW: ['Power', 'MW'],
    VA: ['Apparent power', 'VA'],
    kVA: ['Apparent power', 'kVA'],
    var: ['Reactive power', 'var'],
    kvar: ['Reactive power', 'kvar'],
    Hz: ['Frequency', 'Hz'],
    '%': ['Percentage', '%'],
    PF: ['Power factor', 'PF'],
    L: ['Volume', 'L'],
    'L/h': ['Flow', 'L/h'],
    rpm: ['Speed', 'rpm'],
    psi: ['Pressure', 'psi'],
    h: ['Time', 'h'],
    '°C': ['Temperature', '°C'],
    '°F': ['Temperature', '°F'],
  };
  const aliases: Record<string, [string, string]> = {
    v: ['Voltage', 'V'], volt: ['Voltage', 'V'], volts: ['Voltage', 'V'],
    a: ['Current', 'A'], amp: ['Current', 'A'], amps: ['Current', 'A'], ampere: ['Current', 'A'], amperes: ['Current', 'A'],
    w: ['Power', 'W'], watt: ['Power', 'W'], watts: ['Power', 'W'], kw: ['Power', 'kW'],
    wh: ['Energy', 'Wh'], kwh: ['Energy', 'kWh'],
    hz: ['Frequency', 'Hz'], hertz: ['Frequency', 'Hz'],
    liters: ['Volume', 'L'], litres: ['Volume', 'L'], liter: ['Volume', 'L'], litre: ['Volume', 'L'],
    gallons: ['Volume', 'gal'], gallon: ['Volume', 'gal'],
    percent: ['Percentage', '%'], percentage: ['Percentage', '%'],
    rpm: ['Speed', 'rpm'], psi: ['Pressure', 'psi'],
  };
  const normalized = rawUnit.toLowerCase();
  const temperature = /\b(?:temp|temperature)\b/.test(name);
  const entry = units[rawUnit] ?? aliases[normalized]
    ?? (temperature && ['c', 'celsius'].includes(normalized) ? ['Temperature', '°C'] : undefined)
    ?? (temperature && ['f', 'fahrenheit'].includes(normalized) ? ['Temperature', '°F'] : undefined);
  if (entry) {
    return `${entry[0]} (${entry[1]})`;
  }
  if (rawUnit) {
    return `Value (${rawUnit})`;
  }
  if (/\b(?:voltage|volt)\b/.test(name)) {
    return 'Voltage';
  }
  if (/\b(?:current|amps?)\b/.test(name)) {
    return 'Current';
  }
  if (/\bfrequency\b/.test(name)) {
    return 'Frequency';
  }
  if (/\bpower factor\b|\bpf\b/.test(name)) {
    return 'Power factor';
  }
  return 'Value';
}

export interface SummaryPanelDefinition {
  id: string;
  title: string;
  field: keyof DashboardSummary;
  tone: 'neutral' | 'good' | 'warning' | 'critical';
}

export const SUMMARY_PANEL_DEFINITIONS: SummaryPanelDefinition[] = [
  { id: 'site-count', title: 'Sites in selection', field: 'siteCount', tone: 'neutral' },
  { id: 'online-sites', title: 'Online', field: 'onlineSites', tone: 'good' },
  { id: 'offline-sites', title: 'Offline', field: 'offlineSites', tone: 'critical' },
  { id: 'stale-sites', title: 'Stale data', field: 'staleSites', tone: 'warning' },
  { id: 'missing-sites', title: 'No readings', field: 'missingSites', tone: 'neutral' },
  { id: 'active-alarms', title: 'Active alarms', field: 'activeAlarms', tone: 'warning' },
];

export const ALARM_SEVERITY_DEFINITIONS: Array<{
  id: AlarmSeverity;
  label: string;
  code: number;
}> = [
  { id: 'critical', label: 'Critical', code: 5 },
  { id: 'major', label: 'Major', code: 4 },
  { id: 'minor', label: 'Minor', code: 3 },
  { id: 'warning', label: 'Warning', code: 2 },
  { id: 'info', label: 'Info', code: 0 },
];

function catalogCategory(rule: CatalogRule): SensorPanelCategory {
  const name = rule.metadata.sensorName.toLowerCase();
  const group = rule.metadata.group?.toLowerCase() ?? '';
  if (/\b(fuel|diesel|propane|gasoline|tank)\b/.test(name)) {
    return 'fuel';
  }
  if (/\bdoor\b|access control|intrusion|lock/.test(name)) {
    return 'door';
  }
  if (/\b(generator|genset|engine|run hours?|runtime|coolant|oil)\b/.test(`${group} ${name}`)) {
    return 'generator';
  }
  if (/\b(battery|charge)\b/.test(name)) {
    return 'battery';
  }
  if (group === 'environment' || /\b(humidity|temperature|temp|pressure|smoke|fire|water leak)\b/.test(name)) {
    return 'environmental';
  }
  if (group === 'ac meter' || /\b(voltage|volt|current|amps?|power|frequency|energy)\b/.test(name)) {
    return 'electrical';
  }
  if (['status', 'state-timeline'].includes(rule.visualization)) {
    return 'status';
  }
  return 'general';
}

function normalizeCatalogValue(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function thresholdTone(color: string): SensorThreshold['tone'] {
  const normalized = color.trim().toLowerCase();
  if (['good', 'green', '#73bf69'].includes(normalized)) {
    return 'good';
  }
  if (['warning', 'orange', '#ff9830'].includes(normalized)) {
    return 'warning';
  }
  if (['critical', 'red', '#f2495c'].includes(normalized)) {
    return 'critical';
  }
  return 'neutral';
}

function catalogPanelDefinition(
  sensor: Pick<SensorDefinition, 'name' | 'unit'>
    & Partial<Pick<SensorDefinition, 'metadataMissing'>>,
  rule: CatalogRule
): SensorPanelDefinition {
  const visualization = rule.visualization === 'state-timeline' ? 'timeline' : rule.visualization;
  const displayUnit = sensor.unit?.trim() || rule.unit?.trim() || rule.metadata.unit?.trim() || null;
  const stateMappings: SensorStateMapping[] = [];

  for (const [rawValue, label] of Object.entries(rule.valueMappings ?? {})) {
    const value = Number(rawValue);
    if (Number.isFinite(value)) {
      stateMappings.push({ value, label, tone: 'neutral' });
    }
  }

  const thresholds = rule.thresholds?.map(({ value, color }) => ({ value, tone: thresholdTone(color) }));
  const isState = visualization === 'timeline' || visualization === 'status';
  return {
    category: catalogCategory(rule),
    title: sensor.metadataMissing ? rule.metadata.sensorName : sensor.name.trim() || rule.metadata.sensorName,
    visualization,
    displayUnit,
    valueScale: 1,
    valueOffset: 0,
    latestValueLabel: isState
      ? stateMappings.length > 0 ? 'Latest state' : 'Latest reading'
      : visualization === 'stat' ? 'Current total' : 'Latest value',
    showTrend: visualization !== 'status' && visualization !== 'stat',
    ...(rule.preferTimeSeries ? { preferTimeSeries: true } : {}),
    ...(visualization === 'gauge' && displayUnit === '%' ? { gaugeRange: { min: 0, max: 100 } } : {}),
    ...(thresholds?.length ? { thresholds } : {}),
    ...(stateMappings.length ? { stateMappings } : {}),
  };
}

function inferredUnit(name: string): string | null {
  const normalized = name.toLowerCase();
  if (/\bpower factor\b|\bpf(?:\s+(?:phase\s+[abc]|total))?\b/.test(normalized)) {
    return 'PF';
  }
  if (/\bfuel\s*(?:tank\s*)?temp(?:erature)?\b|\btemperature\b|\btemp\b/.test(normalized)) {
    return '°C';
  }
  if (/fuel sensor integer|\bfuel level\b|\bdiesel\b|\btank level\b/.test(normalized)) {
    return 'L';
  }
  if (/\b(fuel consumption|fuel rate)\b/.test(normalized)) {
    return 'L/h';
  }
  if (/\b(voltage|volt)\b/.test(normalized)) {
    return 'V';
  }
  if (/\b(current|amps?)\b/.test(normalized)) {
    return 'A';
  }
  if (/\b(power|load)\b/.test(normalized)) {
    return /%|percent/.test(normalized) ? '%' : 'kW';
  }
  if (/\b(run ?hours?|runtime)\b/.test(normalized)) {
    return 'h';
  }
  if (/\bhumidity\b/.test(normalized)) {
    return '%';
  }
  return null;
}

type SensorPanelSource = Pick<SensorDefinition, 'name' | 'unit' | 'sensorType'>
  & Partial<Pick<SensorDefinition, 'code'>>;

export function inferSensorPanelDefinition(sensor: SensorPanelSource): SensorPanelDefinition {
  const catalogRule = sensor.code === undefined ? undefined : catalogRulesByCode.get(sensor.code);
  if (catalogRule) {
    return catalogPanelDefinition(sensor, catalogRule);
  }

  const name = sensor.name.trim();
  const normalizedName = name.toLowerCase();
  const sensorTypeAndName = `${sensor.sensorType ?? ''} ${name}`.toLowerCase();
  const displayUnit = sensor.unit?.trim() || inferredUnit(name);
  const defaults: SensorPanelDefinition = {
    category: 'general',
    title: name,
    visualization: 'timeseries',
    displayUnit,
    valueScale: 1,
    valueOffset: 0,
    latestValueLabel: 'Latest value',
    showTrend: true,
  };

  if (
    /\b(?:low fuel|fuel low|fuel alarm|fuel warning)\b/.test(normalizedName)
    || /\bfuel\b.*\b(?:alarm|disconnect|fault|failure|low|warning|status|slow change|sudden change)\b/.test(normalizedName)
  ) {
    return {
      ...defaults,
      category: 'fuel',
      visualization: 'status',
      displayUnit: null,
      latestValueLabel: 'Latest state',
    };
  }

  if (/\bfuel\s*(?:tank\s*)?temp(?:erature)?\b/.test(normalizedName)) {
    return {
      ...defaults,
      category: 'fuel',
      title: 'Fuel temperature',
      displayUnit: sensor.unit?.trim() || '°C',
      valueScale: 0.1,
    };
  }

  if (/fuel sensor integer/.test(normalizedName)) {
    return {
      ...defaults,
      category: 'fuel',
      title: 'Fuel level',
      displayUnit: sensor.unit?.trim() || 'L',
      valueScale: 0.1,
      thresholds: [
        { value: 0, tone: 'critical' },
        { value: 100, tone: 'warning' },
        { value: 250, tone: 'good' },
      ],
    };
  }

  if (/\b(?:fuel|diesel|tank|refuel)\b/.test(normalizedName)) {
    return {
      ...defaults,
      category: 'fuel',
      visualization: 'timeseries',
      displayUnit: sensor.unit?.trim() || inferredUnit(name),
    };
  }

  const isGenerator = /\b(?:dg\d*|genset\d*|generator)\b/.test(sensorTypeAndName);
  const isPowerFactor = /\bpower factor\b|\bpf(?:\s+(?:phase\s+[abc]|total))?\b/.test(sensorTypeAndName);
  const unit = sensor.unit?.trim().toLowerCase() ?? '';
  const hasPowerFactorUnit = ['', 'pf', 'power factor', 'ratio', '1', 'unitless'].includes(unit);
  if (isPowerFactor && hasPowerFactorUnit) {
    return {
      ...defaults,
      category: 'electrical',
      visualization: 'gauge',
      displayUnit: sensor.unit?.trim() || 'PF',
      gaugeRange: { min: 0, max: 1 },
      thresholds: [
        { value: 0, tone: 'critical' },
        { value: 0.8, tone: 'warning' },
        { value: 0.9, tone: 'good' },
      ],
    };
  }
  if (isGenerator && /battery voltage/.test(normalizedName)) {
    return {
      ...defaults,
      category: 'generator',
      title: 'Generator battery voltage',
      displayUnit: sensor.unit?.trim() || 'V',
      valueScale: 0.1,
    };
  }
  const isGeneratorSignal = isGenerator && /\b(?:relay|running|status|start|stop|engine)\b|on.?off/.test(sensorTypeAndName);
  if (isGeneratorSignal) {
    const generatorNumber = sensorTypeAndName.match(/\b(?:dg|genset|generator)\s*(\d+)/)?.[1]
      ?? (/^dg\b/.test(sensorTypeAndName.trim()) ? '1' : null);
    const isSensingRelay = sensorTypeAndName.includes('sensing relay');
    return {
      ...defaults,
      category: 'generator',
      title: `Generator${generatorNumber ? ` ${generatorNumber}` : ''} status`,
      visualization: 'timeline',
      displayUnit: null,
      valueOffset: isSensingRelay ? -1 : 0,
      latestValueLabel: 'Latest state',
      stateMappings: isSensingRelay
        ? [
          { value: 0, label: 'OFF', tone: 'critical' },
          { value: 1, label: 'ON', tone: 'good' },
        ]
        : undefined,
    };
  }

  if (/\bdoor\b|access control|intrusion|lock/.test(sensorTypeAndName)) {
    const asentriaDoor = normalizedName.includes('door open asentria');
    return {
      ...defaults,
      category: 'door',
      title: /event/.test(normalizedName) ? name : 'Door state',
      visualization: 'timeline',
      displayUnit: null,
      valueScale: asentriaDoor ? -1 : 1,
      valueOffset: asentriaDoor ? 2 : 0,
      latestValueLabel: 'Latest state',
    };
  }

  if (/\b(?:run ?hours?|runtime|counter)\b|\benergy\b.*\b(?:total|counter)\b/.test(sensorTypeAndName)) {
    return {
      ...defaults,
      category: isGenerator ? 'generator' : 'electrical',
      visualization: 'stat',
      latestValueLabel: 'Current total',
      showTrend: false,
    };
  }

  const isPercentage = ['%', 'percent', 'percentage'].includes(sensor.unit?.trim().toLowerCase() ?? '')
    || /%|percent(?:age)?/.test(normalizedName);
  if (isPercentage) {
    return {
      ...defaults,
      category: isGenerator
        ? 'generator'
        : /\bbattery\b|\bcharge\b/.test(sensorTypeAndName) ? 'battery' : 'general',
      visualization: 'gauge',
      displayUnit: sensor.unit?.trim() || '%',
      gaugeRange: { min: 0, max: 100 },
    };
  }

  if (/\b(digital|boolean|binary|discrete|status|alarm|motion|smoke|water leak|presence|on\/off|breaker|fire|heartbeat)\b/.test(sensorTypeAndName)) {
    return {
      ...defaults,
      category: 'status',
      visualization: /\b(?:alarm|fault|failure|offline|disconnect)\b/.test(sensorTypeAndName)
        ? 'status'
        : 'timeline',
      latestValueLabel: 'Latest state',
    };
  }

  if (isGenerator) {
    return { ...defaults, category: 'generator' };
  }

  if (/\b(battery|charge)\b/.test(normalizedName)) {
    return { ...defaults, category: 'battery' };
  }
  if (/\b(voltage|volt|current|amps?|power|frequency|energy)\b/.test(normalizedName)) {
    return { ...defaults, category: 'electrical' };
  }
  if (/\b(temperature|temp|humidity|pressure)\b/.test(normalizedName)) {
    return { ...defaults, category: 'environmental' };
  }
  if (isPowerFactor) {
    return { ...defaults, category: 'electrical' };
  }

  return defaults;
}

export function withSensorPanelDefinition(
  sensor: Omit<SensorDefinition, 'panel' | 'catalogConflictFields'>
): SensorDefinition {
  const catalogRule = catalogRulesByCode.get(sensor.code);
  const catalogConflictFields = new Set(catalogRule?.metadata.conflictFields ?? []);
  const identityUnverified = Boolean(catalogRule?.metadata.verifyInactiveIdentity && sensor.metadataMissing && sensor.inactiveMetadataName
    && (normalizeCatalogValue(sensor.inactiveMetadataName) !== normalizeCatalogValue(catalogRule.metadata.sensorName)
      || (sensor.inactiveMetadataNameVariants ?? 0) > 1));
  if (identityUnverified) {
    catalogConflictFields.add('sensorName');
  }
  if (catalogRule && !sensor.metadataMissing
      && normalizeCatalogValue(sensor.name) !== normalizeCatalogValue(catalogRule.metadata.sensorName)) {
    catalogConflictFields.add('sensorName');
  }
  const catalogUnit = catalogRule?.unit ?? catalogRule?.metadata.unit;
  const actualUnit = sensor.unit?.trim();
  const liveCatalogMismatch = Boolean(catalogRule && !sensor.metadataMissing
    && (normalizeCatalogValue(sensor.name) !== normalizeCatalogValue(catalogRule.metadata.sensorName)
      || (actualUnit && catalogUnit?.trim() && normalizeCatalogValue(actualUnit) !== normalizeCatalogValue(catalogUnit))));
  if (actualUnit && catalogUnit?.trim()
      && normalizeCatalogValue(actualUnit) !== normalizeCatalogValue(catalogUnit)) {
    catalogConflictFields.add('unit');
  }
  return {
    ...sensor,
    identityUnverified,
    liveCatalogMismatch,
    catalogConflictFields: [...catalogConflictFields],
    panel: liveCatalogMismatch ? {
      category: 'general',
      title: sensor.name,
      visualization: 'timeseries',
      displayUnit: sensor.unit?.trim() || null,
      valueScale: 1,
      valueOffset: 0,
      latestValueLabel: 'Latest value',
      showTrend: true,
    } : catalogRule ? catalogPanelDefinition(sensor, catalogRule) : inferSensorPanelDefinition(sensor),
  };
}
