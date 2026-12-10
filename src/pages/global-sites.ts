import type { AlarmSeverityCounts, QueryRow, SiteHealth } from '../types';

export type SiteSort = 'site' | 'status' | 'fuel' | 'powerSource' | 'power' | 'lastReading' | 'alarms';

const STATUS_ORDER: Record<SiteHealth['status'], number> = {
  offline: 0,
  stale: 1,
  missing: 2,
  online: 3,
};

export type EquipmentMetric = {
  metric: 'fuel' | 'generator' | 'power' | 'power-source' | 'power-status';
  name: string;
  value: string;
  time: string | null;
  severity: number | undefined;
  isState: boolean;
  available: boolean;
  numericValue?: number;
  unit?: string;
};

export type SiteBar = { key: string; site: string; sensor: string; unit: string; value: number; time?: number };
export type PowerSiteBar = SiteBar & { siteId: string };

function numberValue(value: unknown): number | undefined {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function activeAlarmSummary(rows: QueryRow[]): {
  total: number;
  counts: Omit<AlarmSeverityCounts, 'info'>;
  unknown: number;
  highest?: { severity: keyof Omit<AlarmSeverityCounts, 'info'> | 'unknown'; count: number };
} {
  const counts = { critical: 0, major: 0, minor: 0, warning: 0 };
  let unknown = 0;
  for (const row of rows) {
    switch (numberValue(row.severity)) {
      case 5: counts.critical++; break;
      case 4: counts.major++; break;
      case 3: counts.minor++; break;
      case 2: counts.warning++; break;
      default: unknown++;
    }
  }
  const order = ['critical', 'major', 'minor', 'warning'] as const;
  const severity = order.find(level => counts[level] > 0);
  return {
    total: rows.length,
    counts,
    unknown,
    highest: severity ? { severity, count: counts[severity] }
      : unknown ? { severity: 'unknown', count: unknown } : undefined,
  };
}

function trueValue(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 't';
}

function normalizedUnit(unit: string): string {
  const normalized = unit.trim().toLowerCase();
  return ['l', 'liter', 'liters', 'litre', 'litres'].includes(normalized) ? 'L'
    : ['gal', 'gallon', 'gallons'].includes(normalized) ? 'gal' : unit.trim();
}

function fuelReading(value: number, unit: string): { value: number; unit: string } {
  const normalized = normalizedUnit(unit);
  return normalized === 'gal'
    ? { value: value * 3.785411784, unit: 'L' }
    : { value, unit: normalized === 'L' ? 'L' : unit.trim() };
}

export function fuelSiteBars(rows: QueryRow[], sites: SiteHealth[]): {
  bars: SiteBar[];
  omitted: number;
} {
  const names = new Map(sites.map(site => [site.serial_no, site.ip_address || site.site_name || site.serial_no]));
  const bars: SiteBar[] = [];
  let omitted = 0;
  for (const row of rows) {
    if (row.metric !== 'fuel' || typeof row.serial_no !== 'string' || !names.has(row.serial_no)) {
      continue;
    }
    const value = numberValue(row.value);
    const rawUnit = typeof row.unit === 'string' ? row.unit.trim() : '';
    const unit = normalizedUnit(rawUnit);
    if (value === undefined || !unit || trueValue(row.metadata_conflict)) {
      omitted++;
      continue;
    }
    const normalizedValue = unit === 'gal' ? value * 3.785411784 : value;
    const normalizedUnitName = 'L';
    bars.push({
      key: `${row.serial_no}:${String(row.code)}`,
      site: names.get(row.serial_no)!,
      sensor: typeof row.sensor_name === 'string' ? row.sensor_name : `Sensor ${String(row.code)}`,
      unit: normalizedUnitName,
      value: normalizedValue,
      time: row.reading_time == null ? undefined : readingTime(String(row.reading_time)),
    });
  }
  bars.sort((a, b) => a.site.localeCompare(b.site, undefined, { numeric: true }) || a.sensor.localeCompare(b.sensor));
  return { bars, omitted };
}

export function latestPowerSiteBars(rows: QueryRow[], sites: SiteHealth[]): PowerSiteBar[] {
  const names = new Map(sites.map(site => [site.serial_no, site.ip_address || site.site_name || site.serial_no]));
  const latest = new Map<string, PowerSiteBar>();
  for (const row of rows) {
    if (row.kind !== 'power' || typeof row.serial_no !== 'string'
        || (typeof row.sensor_code !== 'string' && typeof row.sensor_code !== 'number')
        || String(row.sensor_code).trim() === '') {
      continue;
    }
    const key = JSON.stringify([row.serial_no, String(row.sensor_code)]);
    const site = names.get(row.serial_no);
    const time = row.time == null ? undefined : readingTime(String(row.time));
    const value = numberValue(row.value);
    if (!site || time === undefined || value === undefined) {
      continue;
    }
    const previous = latest.get(key);
    if (!previous || time > (previous.time ?? -Infinity)) {
      latest.set(key, { key, siteId: row.serial_no, site, sensor: String(row.metric ?? 'Power bucket average'), unit: 'kW', value, time });
    }
  }
  return [...latest.values()].sort((a, b) => a.site.localeCompare(b.site, undefined, { numeric: true })
    || a.sensor.localeCompare(b.sensor, undefined, { numeric: true }));
}

export function powerSiteSummary(bars: PowerSiteBar[]): { total?: number; sites: number; ambiguousSites: number } {
  const bySite = new Map<string, PowerSiteBar[]>();
  for (const bar of bars) {
    const siteBars = bySite.get(bar.siteId) ?? [];
    siteBars.push(bar);
    bySite.set(bar.siteId, siteBars);
  }
  const unambiguous = [...bySite.values()].filter(siteBars => siteBars.length === 1);
  return {
    total: unambiguous.length ? unambiguous.reduce((sum, siteBars) => sum + siteBars[0].value, 0) : undefined,
    sites: bySite.size,
    ambiguousSites: bySite.size - unambiguous.length,
  };
}

export function generatorSiteCounts(rows: QueryRow[]): { running: number; reporting: number } {
  const grouped = equipmentBySite(rows);
  let running = 0;
  let reporting = 0;
  for (const metrics of grouped.values()) {
    const generators = metrics.filter(metric => metric.metric === 'generator' && metric.isState);
    if (generators.length !== 1 || !generators[0].available || generators[0].value === 'Unverified metadata') {
      continue;
    }
    const state = generators[0].value.trim().toLowerCase();
    if (['running', 'on', 'on generator'].includes(state)) {
      running++;
      reporting++;
    } else if (['stopped', 'off', 'not running'].includes(state)) {
      reporting++;
    }
  }
  return { running, reporting };
}

export function equipmentBySite(rows: QueryRow[]): Map<string, EquipmentMetric[]> {
  const sites = new Map<string, EquipmentMetric[]>();
  for (const row of rows) {
    if (typeof row.serial_no !== 'string' || (row.metric !== 'fuel' && row.metric !== 'generator'
        && row.metric !== 'power' && row.metric !== 'power-source' && row.metric !== 'power-status')) {
      continue;
    }
    const name = typeof row.sensor_name === 'string' ? row.sensor_name : `Sensor ${String(row.code)}`;
    const isState = trueValue(row.is_state);
    const conflict = trueValue(row.metadata_conflict);
    const numeric = numberValue(row.value);
    const unit = typeof row.unit === 'string' ? row.unit.trim() : '';
    const displayUnit = unit || (name.trim().toLowerCase() === 'total power kw' ? 'kW' : '');
    const state = typeof row.state === 'string' ? row.state.trim() : '';
    const normalizedFuel = row.metric === 'fuel' && numeric !== undefined
      ? fuelReading(numeric, displayUnit)
      : undefined;
    const value = conflict ? 'Unverified metadata' : isState
      ? state || (row.state_time == null ? 'No alarm history' : 'Unknown state')
      : numeric === undefined ? (row.reading_time == null ? 'No recent reading' : 'No valid reading')
        : `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(normalizedFuel?.value ?? numeric)}${normalizedFuel ? ` ${normalizedFuel.unit}` : displayUnit ? ` ${displayUnit}` : ''}`;
    const rawTime = isState ? row.state_time : row.reading_time;
    const metric: EquipmentMetric = {
      metric: row.metric,
      name,
      value,
      time: rawTime == null ? null : String(rawTime),
      severity: !conflict && isState && state ? numberValue(row.severity) : undefined,
      isState,
      available: conflict || (isState ? !!state || row.state_time != null : numeric !== undefined),
      ...(!conflict && !isState && numeric !== undefined
        ? { numericValue: normalizedFuel?.value ?? numeric, unit: normalizedFuel?.unit ?? displayUnit }
        : {}),
    };
    const existing = sites.get(row.serial_no) ?? [];
    existing.push(metric);
    sites.set(row.serial_no, existing);
  }
  return sites;
}

export function powerSource(metrics: EquipmentMetric[]): 'Grid' | 'Generator' | 'Battery' | 'Unknown' | 'Unverified' | 'Conflicting' {
  const sources = metrics.filter(metric => metric.metric === 'power-source' && metric.available);
  if (sources.some(metric => metric.value === 'Unverified metadata')) {
    return 'Unverified';
  }
  const mapped = sources.map(metric => {
    const state = metric.value.trim().toLowerCase();
    if (['grid', 'on grid', 'mains', 'utility'].includes(state)) {
      return 'Grid';
    }
    if (['generator', 'on generator', 'genset'].includes(state)) {
      return 'Generator';
    }
    if (['battery', 'on battery'].includes(state)) {
      return 'Battery';
    }
    return 'Unknown';
  });
  if (mapped.includes('Unknown') || mapped.length === 0) {
    return 'Unknown';
  }
  return mapped.every(source => source === mapped[0]) ? mapped[0] : 'Conflicting';
}

export function readingTime(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }
  const numeric = /^\d+$/.test(value) ? Number(value) : undefined;
  const time = numeric === undefined ? Date.parse(value) : numeric < 1e12 ? numeric * 1000 : numeric;
  return Number.isFinite(time) ? time : undefined;
}

export function sitesNeedingAttention(sites: SiteHealth[]): SiteHealth[] {
  return sites.filter(site => site.status !== 'online' || site.activeAlarmCount > 0)
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
      || b.activeAlarmCount - a.activeAlarmCount || a.ip_address.localeCompare(b.ip_address));
}

function metricSortKey(metrics: EquipmentMetric[], kind: 'fuel' | 'power'): { unit: string; value: number } | undefined {
  const available = metrics.filter(metric => metric.metric === kind && metric.available);
  if (!available.length) {
    return undefined;
  }
  let unit: string | undefined;
  let value = Infinity;
  for (const metric of available) {
    if (metric.numericValue === undefined || !metric.unit?.trim()) {
      return undefined;
    }
    const currentUnit = normalizedUnit(metric.unit).toLowerCase();
    if (unit !== undefined && unit !== currentUnit) {
      return undefined;
    }
    unit = currentUnit;
    value = Math.min(value, metric.numericValue);
  }
  return unit === undefined ? undefined : { unit, value };
}

export function sortSiteHealth(
  sites: SiteHealth[],
  field: SiteSort,
  direction: 'asc' | 'desc',
  metricsBySite: ReadonlyMap<string, EquipmentMetric[]> = new Map()
): SiteHealth[] {
  const metricKeys = new Map(sites.map(site => [site.serial_no,
    field === 'fuel' || field === 'power' ? metricSortKey(metricsBySite.get(site.serial_no) ?? [], field) : undefined]));
  const siteName = (site: SiteHealth) => site.site_name || site.ip_address;
  const tieBreak = (a: SiteHealth, b: SiteHealth) => siteName(a).localeCompare(siteName(b), undefined, { numeric: true })
    || a.serial_no.localeCompare(b.serial_no, undefined, { numeric: true });
  return [...sites].sort((a, b) => {
    let comparison: number;
    if (field === 'lastReading') {
      const aTime = readingTime(a.lastReadingAt);
      const bTime = readingTime(b.lastReadingAt);
      if (aTime === undefined || bTime === undefined) {
        return aTime !== undefined ? -1 : bTime !== undefined ? 1 : tieBreak(a, b);
      }
      comparison = aTime - bTime;
    } else if (field === 'fuel' || field === 'power') {
      const aMetric = metricKeys.get(a.serial_no);
      const bMetric = metricKeys.get(b.serial_no);
      if (!aMetric || !bMetric) {
        return aMetric ? -1 : bMetric ? 1 : tieBreak(a, b);
      }
      const unitComparison = aMetric.unit.localeCompare(bMetric.unit);
      if (unitComparison) {
        return unitComparison;
      }
      comparison = aMetric.value - bMetric.value;
    } else if (field === 'powerSource') {
      const aSource = powerSource(metricsBySite.get(a.serial_no) ?? []);
      const bSource = powerSource(metricsBySite.get(b.serial_no) ?? []);
      const aKnown = ['Grid', 'Generator', 'Battery'].includes(aSource);
      const bKnown = ['Grid', 'Generator', 'Battery'].includes(bSource);
      if (!aKnown || !bKnown) {
        return aKnown ? -1 : bKnown ? 1 : tieBreak(a, b);
      }
      comparison = aSource.localeCompare(bSource);
    } else if (field === 'site') {
      comparison = siteName(a).localeCompare(siteName(b), undefined, { numeric: true });
    } else if (field === 'status') {
      comparison = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    } else {
      comparison = a.criticalAlarmCount - b.criticalAlarmCount;
    }
    return (direction === 'asc' ? comparison : -comparison) || tieBreak(a, b);
  });
}
