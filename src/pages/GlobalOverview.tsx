import React, { useMemo, useState } from 'react';
import { Button, Card } from '@grafana/ui';
import type { AlarmSeverityCounts, DashboardSummary, QueryRow, SiteAlarmResults, SiteHealth } from '../types';
import { equipmentSeverity } from '../equipment-status';
import { ALARM_SEVERITY_DEFINITIONS } from '../panel-definitions';
import { SiteGlobe } from './SiteGlobe';
import { activeAlarmSummary, equipmentBySite, powerSource, readingTime, sitesNeedingAttention, sortSiteHealth, type EquipmentMetric, type SiteSort } from './global-sites';
import './global-overview.css';

function lastReading(site: SiteHealth): string {
  if (!site.lastReadingAt) {
    return 'No reading';
  }
  const time = readingTime(site.lastReadingAt);
  return time === undefined ? site.lastReadingAt : new Date(time).toLocaleString();
}

function SiteStatus({ site }: { site: SiteHealth }) {
  return <span className={`sb-global-status sb-global-status-${site.status}`}>{site.status}</span>;
}

export function SiteAlarmDetails({ counts, alarms, error }: {
  counts?: AlarmSeverityCounts;
  alarms?: QueryRow[];
  error?: string;
}) {
  const active = alarms === undefined ? undefined : activeAlarmSummary(alarms);
  return <section className="sb-global-details sb-site-alarm-details" aria-label="Alarm details">
    <h3>Alarm severity</h3>
    {error ? <p role="alert" className="sb-site-detail-error">Alarm data: {error}</p>
      : !counts ? <p>Loading alarm details…</p> : <>
        <div className="sb-site-alarm-counts">
          {ALARM_SEVERITY_DEFINITIONS.map(({ id, label }) => <div key={id} className={`sb-severity-${id}`}>
            <span>{label}{id === 'info' ? ' events' : ''}</span>
            <strong>{(id === 'info' || !active ? counts[id] : active.counts[id]).toLocaleString()}</strong>
          </div>)}
          {!!active?.unknown && <div><span>Unknown severity</span><strong>{active.unknown.toLocaleString()}</strong></div>}
        </div>
        <h3>Active alarm details</h3>
        {alarms === undefined ? <p>Select a site to see its active alarms.</p>
          : alarms.length === 0 ? <p>No active alarms.</p> : <ul className="sb-site-alarm-list">
            {alarms.map((alarm, index) => {
              const code = typeof alarm.severity === 'number' || (typeof alarm.severity === 'string' && alarm.severity.trim())
                ? Number(alarm.severity) : undefined;
              const severity = equipmentSeverity(code);
              const rawTime = alarm.time == null ? null : String(alarm.time);
              const time = readingTime(rawTime);
              return <li key={index}>
                <strong>{String(alarm.sensor_name ?? 'Unknown sensor')}</strong>
                <div className="sb-site-alarm-meta">
                  <span>{String(alarm.state || 'Unknown state')} · <span style={{ color: severity.color }}>{severity.label}</span></span>
                  <time>{rawTime === null ? 'Time unavailable' : time === undefined ? rawTime : new Date(time).toLocaleString()}</time>
                </div>
              </li>;
            })}
          </ul>}
      </>}
  </section>;
}

export function SiteDetailsCard({ site, equipment, equipmentError, alarms, alarmError, onClear, onOpen }: {
  site: SiteHealth;
  equipment?: QueryRow[];
  equipmentError?: string;
  alarms?: QueryRow[];
  alarmError?: string;
  onClear?: () => void;
  onOpen?: (site: SiteHealth) => void;
}) {
  const metricsBySite = useMemo(() => equipmentBySite(equipment ?? []), [equipment]);
  const metrics = metricsBySite.get(site.serial_no) ?? [];
  const loading = !equipment && !equipmentError;
  const metric = (kind: EquipmentMetric['metric']) => <EquipmentCell
    metrics={metrics.filter(item => item.metric === kind)} loading={loading} unavailable={!equipment && !!equipmentError} />;
  const active = alarms === undefined ? undefined : activeAlarmSummary(alarms);
  const highest = active?.highest;
  const highestLabel = highest?.severity === 'unknown' ? 'Unknown'
    : ALARM_SEVERITY_DEFINITIONS.find(definition => definition.id === highest?.severity)?.label;
  return <aside className="sb-global-details sb-site-detail-card" aria-label="Site details">
    <div className="sb-global-detail-heading">
      <h3>{site.site_name || site.ip_address}</h3>
      {onClear && <Button size="sm" variant="secondary" onClick={onClear}>Clear</Button>}
    </div>
    <SiteStatus site={site} />
    <dl>
      <div><dt>IP address</dt><dd>{site.ip_address}</dd></div>
      <div><dt>Serial number</dt><dd>{site.serial_no}</dd></div>
      <div><dt>Last reading</dt><dd>{lastReading(site)}</dd></div>
      <div><dt>Fuel</dt><dd>{metric('fuel')}</dd></div>
      <div><dt>Generator</dt><dd>{metric('generator')}</dd></div>
      <div><dt>Site power</dt><dd>{loading ? 'Loading…' : !equipment && equipmentError ? 'Unavailable' : powerSource(metrics)}</dd></div>
      <div><dt>Power draw</dt><dd>{metric('power')}</dd></div>
      <div><dt>Active alarms</dt><dd>{alarmError ? 'Unavailable' : active ? active.total.toLocaleString() : 'Loading…'}</dd></div>
      <div><dt>Highest severity</dt><dd>{alarmError ? 'Unavailable' : !active ? 'Loading…' : highest
        ? <span className={`sb-severity-${highest.severity}`}>{highest.count.toLocaleString()} {highestLabel}</span> : 'None'}</dd></div>
    </dl>
    {equipmentError && <p role="alert" className="sb-site-detail-error">Equipment data: {equipmentError}</p>}
    {(site.latitude === null || site.longitude === null || !Number.isFinite(site.latitude)
      || !Number.isFinite(site.longitude) || Math.abs(site.latitude) > 90 || Math.abs(site.longitude) > 180)
      && <p>No valid coordinates available for this site.</p>}
    {onOpen && <Button size="sm" onClick={() => onOpen(site)}>Open site dashboard</Button>}
    <p className="sb-global-note">Offline indicates an active connectivity alarm. Stale means the last reading is over 30 minutes old.</p>
  </aside>;
}

export function GlobalGlobePanel({ sites, summary, alarmCounts, focusedAlarms, focusedAlarmError, equipment, equipmentUnavailable, selectionLabel, selectionDescription, focused, onFocus, onClear, onOpen }: {
  sites: SiteHealth[];
  summary: DashboardSummary;
  alarmCounts: AlarmSeverityCounts;
  focusedAlarms?: SiteAlarmResults;
  focusedAlarmError?: string;
  equipment?: QueryRow[];
  equipmentUnavailable: boolean;
  selectionLabel: string;
  selectionDescription: string;
  focused?: SiteHealth;
  onFocus: (site: SiteHealth) => void;
  onClear: () => void;
  onOpen: (site: SiteHealth) => void;
}) {
  return <Card className="sb-dashboard-panel sb-global-panel" id="sb-global-globe">
    <div className="sb-global-hero sb-site-map-hero">
      <div className="sb-global-map">
        <div className="sb-map-status">
          <span className="sb-map-status-dot" aria-hidden="true" />
          <strong>{selectionLabel === 'All Sites' ? 'All Site' : selectionLabel}</strong>
        </div>
        <SiteGlobe sites={sites} selected={focused ? { kind: 'site', id: focused.serial_no } : null}
          focusSiteId={focused?.serial_no} onSelect={onFocus} equipment={equipment} equipmentUnavailable={equipmentUnavailable} />
      </div>
      <div className="sb-site-map-side">
        {focused ? <SiteDetailsCard site={focused} equipment={equipment}
        alarms={focusedAlarmError ? undefined : focusedAlarms?.alarms} alarmError={focusedAlarmError}
        equipmentError={equipmentUnavailable ? 'Unable to load equipment data.' : undefined} onClear={onClear} onOpen={onOpen} />
        : <aside className="sb-global-details sb-site-detail-card sb-site-summary-card" aria-label="Site details">
          <h3>Site details</h3>
          <p>Select a site on the globe, in the attention cards, or in the table to see its details.</p>
          <dl>
            <div className="sb-site-summary-online"><dt>Online</dt><dd>{summary.onlineSites.toLocaleString()}</dd></div>
            <div className="sb-site-summary-offline"><dt>Offline</dt><dd>{summary.offlineSites.toLocaleString()}</dd></div>
            <div className="sb-site-summary-stale"><dt>Stale</dt><dd>{summary.staleSites.toLocaleString()}</dd></div>
            <div className="sb-site-summary-missing"><dt>No readings</dt><dd>{summary.missingSites.toLocaleString()}</dd></div>
          </dl>
          <p className="sb-global-note">Offline indicates an active connectivity alarm. Stale means the last reading is over 30 minutes old.</p>
        </aside>}
        <SiteAlarmDetails counts={focused ? focusedAlarms?.counts : alarmCounts}
          alarms={focused ? focusedAlarms?.alarms : undefined} error={focused ? focusedAlarmError : undefined} />
      </div>
    </div>
  </Card>;
}

export function GlobalAttentionPanel({ sites, focusedId, onFocus }: { sites: SiteHealth[]; focusedId?: string; onFocus: (site: SiteHealth) => void }) {
  const attention = sitesNeedingAttention(sites);
  return <Card className="sb-dashboard-panel sb-global-panel sb-global-attention-panel">
    <div className="sb-global-section-heading">
      <h2>Sites that need attention</h2>
      <span>{attention.length.toLocaleString()} of {sites.length.toLocaleString()} sites · ordered by status and alarms</span>
    </div>
    {attention.length === 0 ? <p className="sb-global-empty">No offline, stale, missing, or alarmed sites.</p>
      : <div className="sb-global-attention" role="region" aria-label="Sites that need attention" tabIndex={0}>
        {attention.map(site => {
          const severity = site.highestAlarmSeverity === null ? undefined : equipmentSeverity(site.highestAlarmSeverity);
          return <button key={site.serial_no} type="button"
            className={`sb-global-attention-card sb-attention-${site.status}${site.serial_no === focusedId ? ' sb-attention-selected' : ''}`}
            onClick={() => onFocus(site)}>
            <span className="sb-attention-heading"><strong>{site.site_name || site.ip_address}</strong><SiteStatus site={site} /></span>
            <span className="sb-attention-metrics">
              <span>{site.activeAlarmCount.toLocaleString()} active alarms{severity && <> · Highest: <span style={{ color: severity.color }}>{severity.label}</span></>}</span>
              <span>Last reading: {lastReading(site)}</span>
            </span>
          </button>;
        })}
      </div>}
  </Card>;
}

function EquipmentCell({ metrics, loading, unavailable }: {
  metrics: EquipmentMetric[];
  loading: boolean;
  unavailable: boolean;
}) {
  if (loading) {
    return <>Loading…</>;
  }
  if (unavailable) {
    return <>Unavailable</>;
  }
  if (metrics.length === 0) {
    return <>—</>;
  }
  const available = metrics.filter(metric => metric.available);
  const visible = available.length ? available : [metrics[0]];
  return <div className="sb-global-equipment">{visible.map((metric, index) => {
    const time = readingTime(metric.time);
    const label = `${metric.name}${time === undefined ? '' : ` · ${new Date(time).toLocaleString()}`}`;
    const showName = visible.length > 1 || (metric.metric === 'generator' && !metric.isState);
    return <span key={`${metric.name}-${index}`} title={label}
      style={metric.severity === undefined ? undefined : { color: equipmentSeverity(metric.severity).color }}>
      {showName ? `${metric.name}: ` : ''}{metric.value}
    </span>;
  })}</div>;
}

function PowerCell({ metrics, loading, unavailable }: {
  metrics: EquipmentMetric[];
  loading: boolean;
  unavailable: boolean;
}) {
  if (loading) {
    return <>Loading…</>;
  }
  if (unavailable) {
    return <>Unavailable</>;
  }
  const source = powerSource(metrics);
  const sourceDetails = metrics.filter(metric => metric.metric === 'power-source' && metric.available)
    .map(metric => {
      const time = readingTime(metric.time);
      return `${metric.name}: ${metric.value}${time === undefined ? '' : ` · ${new Date(time).toLocaleString()}`}`;
    }).join('\n');
  const indicators = metrics.filter(metric => metric.metric === 'power-status' && metric.available);
  return <div className="sb-global-power">
    <span className={`sb-global-power-source sb-global-power-${source.toLowerCase()}`}
      aria-label={`Power source: ${source}`} title={sourceDetails || 'No explicit power source reported'}>{source}</span>
    {indicators.map((metric, index) => {
      const time = readingTime(metric.time);
      return <span key={`${metric.name}-${index}`} className="sb-global-power-indicator"
        title={`${metric.name}${time === undefined ? '' : ` · ${new Date(time).toLocaleString()}`}`}
        style={metric.severity === undefined ? undefined : { color: equipmentSeverity(metric.severity).color }}>
        {metric.name}: {metric.value}
      </span>;
    })}
  </div>;
}

export function GlobalSitesPanel({ sites, equipment, equipmentUnavailable, focusedId, onFocus }: {
  sites: SiteHealth[];
  equipment?: QueryRow[];
  equipmentUnavailable: boolean;
  focusedId?: string;
  onFocus: (site: SiteHealth) => void;
}) {
  const [sort, setSort] = useState<{ field: SiteSort; direction: 'asc' | 'desc' }>({ field: 'status', direction: 'asc' });
  const metricsBySite = useMemo(() => equipmentBySite(equipment ?? []), [equipment]);
  const sorted = useMemo(() => sortSiteHealth(sites, sort.field, sort.direction, metricsBySite), [sites, sort, metricsBySite]);
  const columns: Array<{ field: SiteSort; label: string }> = [
    { field: 'site', label: 'Site' },
    { field: 'status', label: 'Status' },
    { field: 'fuel', label: 'Fuel' },
    { field: 'powerSource', label: 'Power source' },
    { field: 'power', label: 'Power draw' },
    { field: 'lastReading', label: 'Last reading' },
    { field: 'alarms', label: 'Active alarms (critical)' },
  ];
  const sortHeader = (column: { field: SiteSort; label: string }) => <th key={column.field} scope="col"
    aria-sort={sort.field === column.field ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
    <button type="button" onClick={() => {
      setSort(current => ({ field: column.field, direction: current.field === column.field && current.direction === 'asc' ? 'desc' : 'asc' }));
    }}>{column.label}{sort.field === column.field ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}</button>
  </th>;
  return <Card className="sb-dashboard-panel sb-global-panel sb-sites-table-panel">
    <div className="sb-sites-table-heading">
      <div><h2>All sites</h2><p>Select a column to sort or a site to find it on the globe.</p></div>
      <span className="sb-sites-table-count">{sites.length.toLocaleString()} sites</span>
    </div>
    <div className="sb-global-table-meta">
      <span>Fuel &amp; power: last 20 minutes</span>
      <span>Power status: latest alarm state</span>
      <span>Active alarms: critical only</span>
    </div>
    <p className="sb-global-sort-note">Fuel and power sort within reported units by the lowest verified reading; missing, mixed-unit or unverified readings sort last.</p>
    {sorted.length === 0 ? <p className="sb-global-empty">No sites are available for this selection.</p>
      : <>
        <div className="sb-global-table-wrap" role="region" aria-label="All sites table" tabIndex={0}>
          <table className="sb-global-table">
            <thead><tr>{columns.map(sortHeader)}</tr></thead>
            <tbody>{sorted.map(site => {
              const metrics = metricsBySite.get(site.serial_no) ?? [];
              const cell = (kind: EquipmentMetric['metric']) => <EquipmentCell
                metrics={metrics.filter(metric => metric.metric === kind)}
                loading={!equipment && !equipmentUnavailable} unavailable={!equipment && equipmentUnavailable} />;
              return <tr key={site.serial_no} className={site.serial_no === focusedId ? 'sb-global-selected' : undefined}
                onClick={() => onFocus(site)}>
                <td><button type="button">{site.site_name || site.ip_address}</button></td>
                <td><SiteStatus site={site} /></td>
                <td>{cell('fuel')}</td>
                <td><PowerCell metrics={metrics} loading={!equipment && !equipmentUnavailable}
                  unavailable={!equipment && equipmentUnavailable} /></td>
                <td>{cell('power')}</td>
                <td>{lastReading(site)}</td>
                <td><span className={`sb-critical-count${site.criticalAlarmCount > 0 ? ' sb-critical-count-active' : ''}`}>
                  {site.criticalAlarmCount.toLocaleString()}{site.criticalAlarmCount > 0 && ' Critical'}
                </span></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </>}
  </Card>;
}
