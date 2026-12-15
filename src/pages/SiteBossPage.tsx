import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dateMath, makeTimeRange, type AppRootProps, type TimeRange, type TimeZone } from '@grafana/data';
import { Alert, Card, Input, RefreshPicker, Spinner, TimeRangePicker, useTheme2 } from '@grafana/ui';
import { locationService } from '@grafana/runtime';
import { loadSiteGroups, loadSites } from '../data';
import { SUMMARY_PANEL_DEFINITIONS, timeSeriesAxisLabel, usesEquipmentStatusCard } from '../panel-definitions';
import { equipmentSeverity } from '../equipment-status';
import { queryDashboard, queryMultiSitePanels, querySensorPanels, querySiteAlarms, querySiteEquipment, queryStateTimeline } from '../query';
import { DashboardPanelGrid, type DashboardPanel } from './DashboardPanelGrid';
import { compareSensorCategories, orderGlobalPanels, sensorPanelColumns } from './dashboard-layout';
import { formatHoverTime, nearestSeriesPoint, nearestTimePoint, type ChartPoint } from './chart-hover';
import { measurementInformation, panelInformation, sensorInformation, summaryInformation } from './panel-information';
import { SiteGlobe } from './SiteGlobe';
import { GlobalAttentionPanel, GlobalGlobePanel, GlobalSitesPanel, SiteAlarmDetails, SiteDetailsCard } from './GlobalOverview';
import { fuelSiteBars, generatorSiteCounts, latestPowerSiteBars, powerSiteSummary, type PowerSiteBar, type SiteBar } from './global-sites';
import { stateAtTime, stateTimelineRows, timelineFraction, type StateTimelineRow, type StateTransition } from './state-timeline';
import { DashboardLoader } from './DashboardLoader';
import { ChartMenu, useChartOptions } from './ChartEditor';
import type {
  DashboardQueryResults,
  MultiSitePanelResults,
  QueryRow,
  SensorDefinition,
  SensorThreshold,
  SensorPanelResults,
  Site,
  SiteAlarmResults,
  SiteBossPluginSettings,
  SiteGroup,
  SiteHealth,
  SiteSelection,
} from '../types';
import './siteboss.css';
import './siteboss-selector.css';

const REFRESH_INTERVALS = ['5s', '6s', '7s', '10s', '30s', '1m', '5m'];
const DEFAULT_TIME_RANGE = { from: 'now-12h', to: 'now' };
const DEFAULT_REFRESH_INTERVAL = '5s';
const REFRESH_INTERVAL_MS: Record<string, number> = {
  '5s': 5_000,
  '6s': 6_000,
  '7s': 7_000,
  '10s': 10_000,
  '30s': 30_000,
  '1m': 60_000,
  '5m': 300_000,
};
const SITE_PAGE_SIZE = 40;

function searchValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined;
}

function getTimeRange(search = locationService.getSearchObject()): TimeRange {
  const requestedFrom = searchValue(search.from);
  const requestedTo = searchValue(search.to);
  const parsedFrom = requestedFrom ? dateMath.parse(requestedFrom, false) : undefined;
  const parsedTo = requestedTo ? dateMath.parse(requestedTo, true) : undefined;
  const useRequestedFrom = !!parsedFrom?.isValid();
  const useRequestedTo = !!parsedTo?.isValid();
  const fromRaw = useRequestedFrom && requestedFrom ? requestedFrom : DEFAULT_TIME_RANGE.from;
  const toRaw = useRequestedTo && requestedTo ? requestedTo : DEFAULT_TIME_RANGE.to;
  const from = useRequestedFrom ? parsedFrom : dateMath.parse(fromRaw, false);
  const to = useRequestedTo ? parsedTo : dateMath.parse(toRaw, true);

  if (!from?.isValid() || !to?.isValid()) {
    throw new Error('Grafana could not parse the dashboard time range.');
  }
  return { from, to, raw: { from: fromRaw, to: toRaw } };
}

function getRefreshInterval(search = locationService.getSearchObject()): string {
  const requested = searchValue(search.refresh);
  if (requested === 'off') {
    return '';
  }
  return requested && REFRESH_INTERVAL_MS[requested] ? requested : DEFAULT_REFRESH_INTERVAL;
}

function timeRangeValue(value: TimeRange['raw']['from']): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function sameTimeRange(left: TimeRange, right: TimeRange): boolean {
  return timeRangeValue(left.raw.from) === timeRangeValue(right.raw.from)
    && timeRangeValue(left.raw.to) === timeRangeValue(right.raw.to);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return String(error);
}

function numericValue(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return undefined;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function displayedSensorValue(value: unknown, valueScale = 1, valueOffset = 0): number | undefined {
  const numeric = numericValue(value);
  return numeric === undefined ? undefined : numeric * valueScale + valueOffset;
}

function sensorThresholdTone(value: number | undefined, thresholds?: SensorThreshold[]): SensorThreshold['tone'] | undefined {
  if (value === undefined || !thresholds?.length) {
    return undefined;
  }
  const sortedThresholds = [...thresholds].sort((left, right) => left.value - right.value);
  let matched = sortedThresholds[0];
  for (const threshold of sortedThresholds) {
    if (value < threshold.value) {
      break;
    }
    matched = threshold;
  }
  return matched.tone;
}

function toneColor(tone: SensorThreshold['tone']): string {
  if (tone === 'good') {
    return '#73bf69';
  }
  if (tone === 'warning') {
    return '#ff9830';
  }
  if (tone === 'critical') {
    return '#f2495c';
  }
  return '#8e9ba8';
}

function timestampValue(value: unknown): number | undefined {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number') {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    if (/^\d+$/.test(value)) {
      const numeric = Number(value);
      return numeric < 1e12 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

function useChartHover<T>() {
  const [hover, setHoverState] = useState<T | null>(null);
  const source = useRef(Symbol('chart-hover'));
  useEffect(() => {
    const clearOtherHover = (event: Event) => {
      if (event instanceof CustomEvent && event.detail !== source.current) {
        setHoverState(null);
      }
    };
    window.addEventListener('siteboss-chart-hover', clearOtherHover);
    return () => window.removeEventListener('siteboss-chart-hover', clearOtherHover);
  }, []);
  const setHover = useCallback((value: T | null) => {
    if (value !== null) {
      window.dispatchEvent(new CustomEvent('siteboss-chart-hover', { detail: source.current }));
    }
    setHoverState(value);
  }, []);
  return [hover, setHover] as const;
}

function useTooltipColors(): React.CSSProperties {
  const theme = useTheme2();
  return {
    '--sb-tooltip-background': theme.components.tooltip.background,
    '--sb-tooltip-text': theme.components.tooltip.text,
    '--sb-tooltip-muted': theme.colors.text.secondary,
    '--sb-tooltip-border': theme.colors.border.medium,
  } as React.CSSProperties;
}

function formatTimestamp(value: unknown): string {
  const milliseconds = timestampValue(value);
  return milliseconds === undefined ? String(value ?? '—') : new Date(milliseconds).toLocaleString();
}

function formatNumber(value: unknown): string {
  const number = numericValue(value);
  return number === undefined ? String(value ?? '—') : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(number);
}

function selectionKey(selection: SiteSelection | null): string {
  return selection ? `${selection.kind}:${selection.id}` : 'none';
}

function rowsBySensorCode(rows: QueryRow[]): Map<number, QueryRow[]> {
  const grouped = new Map<number, QueryRow[]>();
  rows.forEach(row => {
    const code = numericValue(row.code);
    if (code !== undefined) {
      const entries = grouped.get(code) ?? [];
      entries.push(row);
      grouped.set(code, entries);
    }
  });
  return grouped;
}

function sensorPanelKey(
  selection: SiteSelection | null,
  datasourceUid: string | undefined,
  timeRange: TimeRange,
  sensorCodes: number[]
): string {
  return [
    datasourceUid ?? '',
    selectionKey(selection),
    timeRangeValue(timeRange.raw.from),
    timeRangeValue(timeRange.raw.to),
    sensorCodes.join(','),
  ].join('|');
}

function multiSitePanelKey(
  selection: SiteSelection | null,
  datasourceUid: string | undefined,
  timeRange: TimeRange
): string {
  return [
    datasourceUid ?? '',
    selectionKey(selection),
    timeRangeValue(timeRange.raw.from),
    timeRangeValue(timeRange.raw.to),
  ].join('|');
}

type Selection = SiteSelection | null;

export function SiteBossPage({ meta }: AppRootProps<SiteBossPluginSettings>) {
  const theme = useTheme2();
  const datasourceUid = meta.jsonData?.datasourceUid;
  const dashboardLoaderEnabled = meta.jsonData?.enableDashboardLoader !== false;
  const [groups, setGroups] = useState<SiteGroup[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [allSitesLoaded, setAllSitesLoaded] = useState(false);
  const [loadingAllSites, setLoadingAllSites] = useState(false);
  const [selected, setSelected] = useState<Selection>({ kind: 'all', id: 'all' });
  const [expanded, setExpanded] = useState<string[]>([]);
  const [siteSearch, setSiteSearch] = useState('');
  const [visibleSiteCounts, setVisibleSiteCounts] = useState<Record<string, number>>({});
  const [selectorOpen, setSelectorOpen] = useState(false);
  const selectorRef = useRef<HTMLDivElement>(null);
  const siteLoadSequence = useRef(0);
  const siteLoadInFlight = useRef(false);
  const [dashboard, setDashboard] = useState<DashboardQueryResults | null>(null);
  const [loadedDashboardKey, setLoadedDashboardKey] = useState('');
  const [sensorPanels, setSensorPanels] = useState<SensorPanelResults | null>(null);
  const [multiSitePanels, setMultiSitePanels] = useState<{ key: string; data: Partial<MultiSitePanelResults> } | null>(null);
  const [siteEquipment, setSiteEquipment] = useState<{ key: string; rows: QueryRow[] }>();
  const [siteEquipmentError, setSiteEquipmentError] = useState<{ key: string; message: string }>();
  const [stateTimeline, setStateTimeline] = useState<{ key: string; rows: QueryRow[]; from: number; to: number }>();
  const [stateTimelineError, setStateTimelineError] = useState<{ key: string; message: string }>();
  const [focusedAlarms, setFocusedAlarms] = useState<{ key: string; data: SiteAlarmResults }>();
  const [focusedAlarmError, setFocusedAlarmError] = useState<{ key: string; message: string }>();
  const [loadedSensorPanelKey, setLoadedSensorPanelKey] = useState('');
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [loadingSensorPanels, setLoadingSensorPanels] = useState(false);
  const [loadingMultiSitePanels, setLoadingMultiSitePanels] = useState(false);
  const [loadingSiteEquipment, setLoadingSiteEquipment] = useState(false);
  const [loadingStateTimeline, setLoadingStateTimeline] = useState(false);
  const [loadingFocusedAlarms, setLoadingFocusedAlarms] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [sensorError, setSensorError] = useState('');
  const [multiSiteError, setMultiSiteError] = useState('');
  const [siteError, setSiteError] = useState('');
  const [timeRange, setTimeRange] = useState<TimeRange>(getTimeRange);
  const [timeZone, setTimeZone] = useState<TimeZone>('browser');
  const [timeRangeHistory, setTimeRangeHistory] = useState<TimeRange[]>([]);
  const [refreshRequest, setRefreshRequest] = useState({ key: 0, forceTrends: false });
  const [refreshInterval, setRefreshInterval] = useState(getRefreshInterval);
  const [focusedSiteId, setFocusedSiteId] = useState<string>();

  const ensureAllSitesLoaded = useCallback(() => {
    if (allSitesLoaded || siteLoadInFlight.current || groups.length === 0) {
      return;
    }
    const requestId = ++siteLoadSequence.current;
    siteLoadInFlight.current = true;
    setLoadingAllSites(true);
    setSiteError('');
    loadSites(datasourceUid).then(data => {
      if (siteLoadSequence.current === requestId) {
        setSites(data);
        setAllSitesLoaded(true);
      }
    }).catch(error => {
      if (siteLoadSequence.current === requestId) {
        setSiteError(`Site query failed: ${errorMessage(error)}`);
      }
    }).finally(() => {
      if (siteLoadSequence.current === requestId) {
        siteLoadInFlight.current = false;
        setLoadingAllSites(false);
      }
    });
  }, [allSitesLoaded, datasourceUid, groups.length]);

  useEffect(() => {
    let active = true;
    siteLoadSequence.current += 1;
    siteLoadInFlight.current = false;
    setGroups([]);
    setSites([]);
    setAllSitesLoaded(false);
    setLoadingAllSites(false);
    setSelected({ kind: 'all', id: 'all' });
    setExpanded([]);
    setSiteError('');
    loadSiteGroups(datasourceUid).then(data => {
      if (active) {
        setGroups(data);
        if (data.length > 0) {
          setExpanded([data[0].group_id]);
        }
      }
    }).catch(error => {
      if (active) {
        setSiteError(errorMessage(error));
      }
    });
    return () => {
      active = false;
      siteLoadSequence.current += 1;
    };
  }, [datasourceUid]);

  useEffect(() => {
    if (selectorOpen) {
      ensureAllSitesLoaded();
    }
  }, [selectorOpen, ensureAllSitesLoaded]);

  useEffect(() => {
    if (!selectorOpen) {
      return;
    }
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (event.target instanceof Node && !selectorRef.current?.contains(event.target)) {
        setSelectorOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [selectorOpen]);

  const sitesByGroup = useMemo(() => {
    const grouped = new Map<string, Site[]>();
    sites.forEach(site => {
      const groupSites = grouped.get(site.group_id) ?? [];
      groupSites.push(site);
      grouped.set(site.group_id, groupSites);
    });
    return grouped;
  }, [sites]);

  const filteredGroups = useMemo(() => {
    const query = siteSearch.trim().toLowerCase();
    if (!query) {
      return groups;
    }
    return groups.filter(group => group.group_name.toLowerCase().includes(query)
      || (sitesByGroup.get(group.group_id) ?? []).some(site =>
        `${site.site_name} ${site.serial_no} ${site.ip_address}`.toLowerCase().includes(query)
      ));
  }, [groups, siteSearch, sitesByGroup]);

  const selectedSite = selected?.kind === 'site' ? sites.find(site => site.serial_no === selected.id) : undefined;
  const selectedGroup = selected?.kind === 'group' ? groups.find(group => group.group_id === selected.id) : undefined;
  const selectedHealth = selected?.kind === 'site'
    ? dashboard?.siteHealth.find(site => site.serial_no === selected.id)
    : undefined;
  const selectedGroupSiteCount = selected?.kind === 'group'
    ? dashboard?.siteHealth.length ?? (sitesByGroup.get(selected.id)?.length ?? 0)
    : 0;
  const selectionLabel = selectedSite?.ip_address || selectedSite?.site_name
    || selectedHealth?.ip_address || selectedHealth?.site_name
    || selectedGroup?.group_name
    || (selected?.kind === 'all' ? 'All Sites' : 'Select a site or group');
  const selectionDescription = selectedSite || selectedHealth
    ? `Serial No: ${selectedSite?.serial_no ?? selectedHealth?.serial_no}`
    : selected?.kind === 'group'
      ? `${selectedGroupSiteCount} sites in this group and its child groups`
      : selected?.kind === 'all'
        ? `${groups.length} site groups`
        : 'Choose a site or group from the filter above';

  const selectorButtonStyle: React.CSSProperties = {
    backgroundColor: theme.colors.background.primary,
    borderColor: theme.colors.border.weak,
    color: theme.colors.text.primary,
  };
  const selectorPopoverStyle: React.CSSProperties = {
    backgroundColor: theme.colors.background.elevated,
    borderColor: theme.colors.border.weak,
    color: theme.colors.text.primary,
  };

  const currentSelectionKey = selectionKey(selected);
  const dashboardKey = `${datasourceUid ?? ''}|${currentSelectionKey}`;
  useEffect(() => { setFocusedSiteId(undefined); }, [currentSelectionKey, datasourceUid]);
  const previousDashboardKey = useRef('');
  useEffect(() => {
    let active = true;
    const selectionChanged = previousDashboardKey.current !== dashboardKey;
    previousDashboardKey.current = dashboardKey;
    if (selectionChanged) {
      setDashboard(null);
      setSensorPanels(null);
      setLoadedSensorPanelKey('');
    }
    if (!selected) {
      setDashboard(null);
      setLoadingDashboard(false);
      return () => { active = false; };
    }

    setLoadingDashboard(true);
    setDashboardError('');
    queryDashboard(selected, datasourceUid)
      .then(data => {
        if (active) {
          setDashboard(data);
          setLoadedDashboardKey(dashboardKey);
        }
      })
      .catch(error => {
        if (active) {
          setDashboardError(errorMessage(error));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingDashboard(false);
        }
      });
    return () => { active = false; };
  }, [dashboardKey, datasourceUid, refreshRequest.key, selected]);

  const statuses = useMemo(
    () => new Map((dashboard?.equipmentStatus ?? []).map(row => [numericValue(row.code), row])),
    [dashboard?.equipmentStatus]
  );
  const sensors = useMemo(() => dashboard?.sensors ?? [], [dashboard?.sensors]);
  const sensorCodes = useMemo(() => sensors.filter(sensor => !usesEquipmentStatusCard(sensor, statuses.has(sensor.code))).map(sensor => sensor.code), [sensors, statuses]);
  const panelDataKey = sensorPanelKey(selected, datasourceUid, timeRange, sensorCodes);
  const multiSiteDataKey = multiSitePanelKey(selected, datasourceUid, timeRange);
  const siteEquipmentKey = `${datasourceUid ?? ''}|${currentSelectionKey}`;
  const stateTimelineKey = multiSitePanelKey(selected, datasourceUid, timeRange);
  const focusedAlarmKey = `${dashboardKey}|${focusedSiteId ?? ''}`;

  useEffect(() => {
    let active = true;
    if (!selected || selected.kind === 'site' || !focusedSiteId) {
      setLoadingFocusedAlarms(false);
      return () => { active = false; };
    }
    setLoadingFocusedAlarms(true);
    setFocusedAlarmError(undefined);
    querySiteAlarms({ kind: 'site', id: focusedSiteId }, datasourceUid)
      .then(data => {
        if (active) {
          setFocusedAlarms({ key: focusedAlarmKey, data });
        }
      })
      .catch(error => {
        if (active) {
          setFocusedAlarmError({ key: focusedAlarmKey, message: errorMessage(error) });
        }
      })
      .finally(() => {
        if (active) {
          setLoadingFocusedAlarms(false);
        }
      });
    return () => { active = false; };
  }, [selected, focusedSiteId, datasourceUid, focusedAlarmKey, refreshRequest.key]);

  useEffect(() => {
    let active = true;
    if (!selected || selected.kind !== 'site') {
      setLoadingSiteEquipment(false);
      return () => { active = false; };
    }
    setLoadingSiteEquipment(true);
    setSiteEquipmentError(undefined);
    querySiteEquipment(selected, datasourceUid)
      .then(rows => {
        if (active) {
          setSiteEquipment({ key: siteEquipmentKey, rows });
        }
      })
      .catch(error => {
        if (active) {
          setSiteEquipmentError({ key: siteEquipmentKey, message: errorMessage(error) });
        }
      })
      .finally(() => {
        if (active) {
          setLoadingSiteEquipment(false);
        }
      });
    return () => { active = false; };
  }, [selected, datasourceUid, siteEquipmentKey, refreshRequest.key]);

  useEffect(() => {
    let active = true;
    if (!selected || selected.kind !== 'site') {
      setLoadingStateTimeline(false);
      return () => { active = false; };
    }
    setLoadingStateTimeline(true);
    setStateTimelineError(undefined);
    queryStateTimeline(selected, datasourceUid, timeRange)
      .then(rows => {
        if (active) {
          setStateTimeline({ key: stateTimelineKey, rows, from: timeRange.from.valueOf(), to: timeRange.to.valueOf() });
        }
      })
      .catch(error => {
        if (active) {
          setStateTimelineError({ key: stateTimelineKey, message: errorMessage(error) });
        }
      })
      .finally(() => {
        if (active) {
          setLoadingStateTimeline(false);
        }
      });
    return () => { active = false; };
  }, [selected, datasourceUid, stateTimelineKey, timeRange, refreshRequest.key]);

  useEffect(() => {
    let active = true;
    if (!selected || !dashboard || sensorCodes.length === 0) {
      setSensorPanels(null);
      setLoadedSensorPanelKey(panelDataKey);
      setLoadingSensorPanels(false);
      return () => { active = false; };
    }
    if (loadingDashboard || loadedDashboardKey !== dashboardKey) {
      setLoadingSensorPanels(false);
      return () => { active = false; };
    }

    setLoadingSensorPanels(true);
    setSensorError('');
    querySensorPanels(selected, datasourceUid, timeRange, sensorCodes, refreshRequest.forceTrends)
      .then(data => {
        if (active) {
          setSensorPanels(data);
          setLoadedSensorPanelKey(panelDataKey);
        }
      })
      .catch(error => {
        if (active) {
          setSensorError(errorMessage(error));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingSensorPanels(false);
        }
      });
    return () => { active = false; };
  }, [
    dashboard,
    dashboardKey,
    loadedDashboardKey,
    loadingDashboard,
    datasourceUid,
    sensorCodes,
    panelDataKey,
    refreshRequest.forceTrends,
    refreshRequest.key,
    selected,
    timeRange,
  ]);

  useEffect(() => {
    let active = true;
    if (!selected) {
      setMultiSitePanels(null);
      setLoadingMultiSitePanels(false);
      return () => { active = false; };
    }

    setLoadingMultiSitePanels(true);
    setMultiSiteError('');
    queryMultiSitePanels(selected, datasourceUid, timeRange, refreshRequest.forceTrends, data => {
      if (active) {
        setMultiSitePanels(current => ({
          key: multiSiteDataKey,
          data: { ...(current?.key === multiSiteDataKey ? current.data : {}), ...data },
        }));
      }
    })
      .then(data => {
        if (active) {
          setMultiSitePanels({ key: multiSiteDataKey, data });
        }
      })
      .catch(error => {
        if (active) {
          setMultiSiteError(errorMessage(error));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingMultiSitePanels(false);
        }
      });
    return () => { active = false; };
  }, [
    datasourceUid,
    multiSiteDataKey,
    refreshRequest.forceTrends,
    refreshRequest.key,
    selected,
    timeRange,
  ]);

  useEffect(() => {
    const query = {
      from: timeRangeValue(timeRange.raw.from),
      to: timeRangeValue(timeRange.raw.to),
      refresh: refreshInterval || 'off',
    };
    const current = locationService.getSearchObject();
    if (
      searchValue(current.from) !== query.from
      || searchValue(current.to) !== query.to
      || searchValue(current.refresh) !== query.refresh
    ) {
      locationService.partial(query, true);
    }
  }, [refreshInterval, timeRange.raw.from, timeRange.raw.to]);

  useEffect(() => {
    const subscription = locationService.getLocationObservable().subscribe(() => {
      const nextRange = getTimeRange();
      const nextRefreshInterval = getRefreshInterval();
      setTimeRange(current => sameTimeRange(current, nextRange) ? current : nextRange);
      setRefreshInterval(current => current === nextRefreshInterval ? current : nextRefreshInterval);
    });
    return () => subscription.unsubscribe();
  }, []);

  const refreshDashboard = useCallback((forceTrends = true) => {
    const from = dateMath.parse(timeRangeValue(timeRange.raw.from), false);
    const to = dateMath.parse(timeRangeValue(timeRange.raw.to), true);
    if (!from?.isValid() || !to?.isValid()) {
      setDashboardError('Grafana could not refresh using the selected time range.');
      return;
    }

    setLoadingDashboard(true);
    setTimeRange({ ...timeRange, from, to });
    setRefreshRequest(current => ({ key: current.key + 1, forceTrends }));
  }, [timeRange]);

  useEffect(() => {
    const intervalMs = REFRESH_INTERVAL_MS[refreshInterval];
    if (!selected || loadingDashboard || loadingSensorPanels || loadingMultiSitePanels || loadingSiteEquipment || loadingFocusedAlarms || loadingStateTimeline || intervalMs === undefined) {
      return;
    }
    const timeout = window.setTimeout(() => refreshDashboard(false), intervalMs);
    return () => window.clearTimeout(timeout);
  }, [loadingDashboard, loadingSensorPanels, loadingMultiSitePanels, loadingSiteEquipment, loadingFocusedAlarms, loadingStateTimeline, refreshDashboard, refreshInterval, selected]);

  const toggleGroup = (group: SiteGroup) => {
    const isOpen = expanded.includes(group.group_id);
    setExpanded(old => isOpen ? old.filter(id => id !== group.group_id) : [...old, group.group_id]);
  };
  const chooseSite = (site: Site) => {
    setSelected({ kind: 'site', id: site.serial_no });
    setExpanded(old => old.includes(site.group_id) ? old : [...old, site.group_id]);
    setSelectorOpen(false);
  };
  const chooseHealthSite = (site: SiteHealth) => {
    setSelected({ kind: 'site', id: site.serial_no });
    setSiteSearch('');
    setExpanded(old => old.includes(site.group_id) ? old : [...old, site.group_id]);
    setSelectorOpen(false);
  };
  const chooseGroup = (group: SiteGroup) => {
    setSelected({ kind: 'group', id: group.group_id });
    setSelectorOpen(false);
  };
  const chooseAll = () => {
    setSelected({ kind: 'all', id: 'all' });
    setSelectorOpen(false);
  };
  const showMoreSites = (groupId: string) => {
    setVisibleSiteCounts(current => ({
      ...current,
      [groupId]: (current[groupId] ?? SITE_PAGE_SIZE) + SITE_PAGE_SIZE,
    }));
  };
  const moveTimeRange = (direction: -1 | 1) => {
    setTimeRange(current => {
      const duration = current.to.valueOf() - current.from.valueOf();
      const offset = duration * direction;
      return makeTimeRange(
        new Date(current.from.valueOf() + offset).toISOString(),
        new Date(current.to.valueOf() + offset).toISOString()
      );
    });
  };
  const changeTimeRange = (next: TimeRange) => {
    setTimeRangeHistory(history => [timeRange, ...history].slice(0, 10));
    setTimeRange(next);
  };
  const selectDashboardTimeRange = (startTime: number, endTime: number) => {
    const from = Math.min(startTime, endTime);
    const to = Math.max(startTime, endTime);
    if (to - from < 1_000) {
      return;
    }
    changeTimeRange(makeTimeRange(new Date(from).toISOString(), new Date(to).toISOString()));
  };

  const visiblePanelData = loadedSensorPanelKey === panelDataKey ? sensorPanels : null;
  const snapshotsByCode = useMemo(() => rowsBySensorCode(visiblePanelData?.snapshots ?? []), [visiblePanelData]);
  const trendsByCode = useMemo(() => rowsBySensorCode(visiblePanelData?.trends ?? []), [visiblePanelData]);
  const visibleMultiSitePanels = multiSitePanels?.key === multiSiteDataKey ? multiSitePanels.data : null;
  const measurements = selected
    ? measurementPanelsForLayout(visibleMultiSitePanels?.trends, selected.kind === 'site', selectDashboardTimeRange, !!multiSiteError)
    : [];
  const isStatusPanel = (sensor: SensorDefinition) =>
    usesEquipmentStatusCard(sensor, statuses.has(sensor.code)) || sensor.panel.visualization === 'stat' || sensor.panel.visualization === 'status';
  const arrangedSensors = [...sensors].sort((left, right) => {
    const leftStatus = isStatusPanel(left);
    const rightStatus = isStatusPanel(right);
    if (leftStatus !== rightStatus) {
      return leftStatus ? -1 : 1;
    }
    return leftStatus
      ? (numericValue(statuses.get(right.code)?.severity) ?? -1) - (numericValue(statuses.get(left.code)?.severity) ?? -1)
      : compareSensorCategories(left.panel.category, right.panel.category);
  });
  const visualSensorCount = sensors.filter(sensor => !isStatusPanel(sensor)).length;
  const focusedSite = dashboard?.siteHealth.find(site => site.serial_no === focusedSiteId);
  const focusGlobalSite = (site: SiteHealth) => {
    setFocusedSiteId(site.serial_no);
    document.getElementById('sb-global-globe')?.scrollIntoView({ block: 'start' });
  };
  const dashboardPanels: DashboardPanel[] = dashboard && selected ? [
    ...(selected.kind !== 'site' ? [
      { id: 'global-globe', title: 'Global site globe', columns: 8, info: panelInformation.globe, content: <GlobalGlobePanel
        sites={dashboard.siteHealth} summary={dashboard.summary} alarmCounts={dashboard.alarmSeverityCounts}
        focusedAlarms={focusedAlarms?.key === focusedAlarmKey ? focusedAlarms.data : undefined}
        focusedAlarmError={focusedAlarmError?.key === focusedAlarmKey ? focusedAlarmError.message : undefined}
        equipment={visibleMultiSitePanels?.equipment}
        equipmentUnavailable={!!multiSiteError} selectionLabel={selectionLabel}
        selectionDescription={selected.kind === 'all'
          ? `${selectionDescription} · ${dashboard.summary.siteCount.toLocaleString()} sites in selection` : selectionDescription}
        focused={focusedSite}
        onFocus={site => setFocusedSiteId(site.serial_no)} onClear={() => setFocusedSiteId(undefined)} onOpen={chooseHealthSite}
      /> },
      { id: 'global-attention', title: 'Sites that need attention', columns: 4, info: panelInformation.attention,
        content: <GlobalAttentionPanel sites={dashboard.siteHealth} focusedId={focusedSiteId} onFocus={focusGlobalSite} /> },
    ] : []),
    ...(selected.kind === 'site' ? [{
      id: 'site-map', title: 'Site map', columns: 12, info: panelInformation.siteMap,
      content: <Card className="sb-dashboard-panel sb-stacked-panel">
        <div className="sb-panel-title"><div><h3>Site map</h3><p>Site status uses live telemetry and active connectivity alarms.</p></div></div>
        <div className="sb-global-hero sb-site-map-hero">
          <div className="sb-global-map">
            <SiteGlobe sites={dashboard.siteHealth} selected={selected} onSelect={chooseHealthSite}
              focusSiteId={selected.id} showControls={false}
              equipment={siteEquipment?.key === siteEquipmentKey ? siteEquipment.rows : undefined}
              equipmentUnavailable={siteEquipmentError?.key === siteEquipmentKey} />
          </div>
          <div className="sb-site-map-side">
            {selectedHealth ? <SiteDetailsCard site={selectedHealth} alarms={dashboard.activeAlarms}
              equipment={siteEquipment?.key === siteEquipmentKey ? siteEquipment.rows : undefined}
              equipmentError={siteEquipmentError?.key === siteEquipmentKey ? siteEquipmentError.message : undefined} />
              : <aside className="sb-global-details" aria-label="Site details">Site health is unavailable.</aside>}
            <SiteAlarmDetails counts={dashboard.alarmSeverityCounts} alarms={dashboard.activeAlarms} />
          </div>
        </div>
      </Card>,
    }] : []),
    ...(selected.kind !== 'site'
      ? orderGlobalPanels([...multiSitePanelsForLayout(visibleMultiSitePanels ?? {}, dashboard.siteHealth, selectDashboardTimeRange, !!multiSiteError), ...measurements])
      : []),
    ...(selected.kind === 'site' ? measurements.filter(panel => panel.rowGroup === 'site-measurements') : []),
    ...(selected.kind !== 'site' ? [{
      id: 'global-sites', title: 'All sites', columns: 12, info: panelInformation.sites,
      content: <GlobalSitesPanel sites={dashboard.siteHealth} equipment={visibleMultiSitePanels?.equipment}
        equipmentUnavailable={!!multiSiteError} focusedId={focusedSiteId} onFocus={focusGlobalSite} />,
    }] : []),
    ...(selected.kind === 'site' ? arrangedSensors.map(sensor => ({
      id: `sensor-${sensor.code}`,
      title: String((usesEquipmentStatusCard(sensor, statuses.has(sensor.code)) && statuses.get(sensor.code)?.name) || sensor.panel.title || sensor.name || `Sensor ${sensor.code}`),
      info: sensorInformation(sensor, usesEquipmentStatusCard(sensor, statuses.has(sensor.code))),
      columns: sensorPanelColumns(isStatusPanel(sensor) ? 'status' : sensor.panel.visualization, visualSensorCount),
      group: isStatusPanel(sensor)
        ? 'stat' as const : sensor.panel.visualization === 'timeseries' ? 'chart' as const : 'visual' as const,
      content: <SensorPanel
        sensor={sensor}
        selection={selected}
        snapshots={snapshotsByCode.get(sensor.code) ?? []}
        trends={trendsByCode.get(sensor.code) ?? []}
        equipmentStatus={usesEquipmentStatusCard(sensor, statuses.has(sensor.code)) ? statuses.get(sensor.code) : undefined}
        onTimeRangeSelect={selectDashboardTimeRange}
      />,
    })) : []),
    ...(selected.kind === 'site' ? measurements.filter(panel => panel.rowGroup !== 'site-measurements') : []),
    ...(selected.kind === 'site' ? [{
      id: 'state-timeline', title: 'Sensor state timeline', columns: 12, info: panelInformation.stateTimeline,
      content: <Card className="sb-dashboard-panel sb-stacked-panel">
        <div className="sb-panel-title"><div><h3>Sensor state timeline</h3>
          <p>Drag across the timeline to update the dashboard time range. Hover for state details.</p></div></div>
        {stateTimelineError?.key === stateTimelineKey
          ? <Alert title="State timeline query failed" severity="error">{stateTimelineError.message}</Alert>
          : stateTimeline?.key === stateTimelineKey
            ? <StateTimeline rows={stateTimeline.rows} from={stateTimeline.from} to={stateTimeline.to}
                onTimeRangeSelect={selectDashboardTimeRange} />
            : <div className="sb-no-data"><Spinner size="sm" />Loading state timeline…</div>}
      </Card>,
    }] : []),
  ] : [];

  return <div className="sb-page">
    <header className="sb-header">
      <div className="sb-header-title">
        <h1>SiteBoss Dynamic Dashboard</h1>
      </div>
      {dashboardLoaderEnabled && <DashboardLoader />}
      <div className="sb-time-controls">
        <div className="sb-time-range">
          <TimeRangePicker
            value={timeRange}
            timeZone={timeZone}
            history={timeRangeHistory}
            onChange={changeTimeRange}
            onChangeTimeZone={setTimeZone}
            onMoveBackward={() => moveTimeRange(-1)}
            onMoveForward={() => moveTimeRange(1)}
            onZoom={() => undefined}
          />
        </div>
        <RefreshPicker
          intervals={REFRESH_INTERVALS}
          value={refreshInterval}
          onIntervalChanged={interval => setRefreshInterval(interval === 'off' ? '' : interval)}
          onRefresh={() => refreshDashboard(true)}
          isLoading={loadingDashboard || loadingSensorPanels || loadingMultiSitePanels || loadingStateTimeline}
          text="Refresh"
          tooltip="Refresh dashboard values and sensor trends"
        />
      </div>
    </header>
    {siteError && <Alert title="Site selector error" severity="error">{siteError}</Alert>}
    <div className="sb-layout">
      <div className="sb-dashboard-toolbar">
        <aside className="sb-sidebar">
          <div className="sb-selector-bar">
            <span className="sb-selector-label">Site Group</span>
            <div className="sb-selector-wrap" ref={selectorRef}>
              <button type="button" className="sb-selector-button" style={selectorButtonStyle} aria-expanded={selectorOpen} aria-controls="sb-site-selector" onClick={() => setSelectorOpen(open => !open)}>
                <span>{selectionLabel}</span><span aria-hidden="true">▾</span>
              </button>
              {selectorOpen && <div className="sb-selector-popover" id="sb-site-selector" style={selectorPopoverStyle}>
                <Input value={siteSearch} onChange={event => setSiteSearch(event.currentTarget.value)} placeholder="Filter by name, serial no or IP..." prefix={<span>⌕</span>} />
                {loadingAllSites && <div className="sb-site-loading"><Spinner size="sm" />Loading all sites…</div>}
                <div className="sb-tree">
                  <button
                    type="button"
                    className={`sb-all-row ${selected?.kind === 'all' ? 'selected' : ''}`}
                    disabled={loadingAllSites || groups.length === 0}
                    onClick={chooseAll}
                  >
                    <span className="sb-all-icon" aria-hidden="true">◎</span>
                    <span className="sb-all-label">All Sites</span>
                    <small>{allSitesLoaded ? `${sites.length} sites` : `${groups.length} groups`}</small>
                  </button>
                  {filteredGroups.map(group => {
                    const groupSites = sitesByGroup.get(group.group_id) ?? [];
                    const query = siteSearch.trim().toLowerCase();
                    const groupMatches = !!query && group.group_name.toLowerCase().includes(query);
                    const matchingSites = query && !groupMatches
                      ? groupSites.filter(site => `${site.site_name} ${site.serial_no} ${site.ip_address}`.toLowerCase().includes(query))
                      : groupSites;
                    const isOpen = expanded.includes(group.group_id) || (!!query && matchingSites.length > 0);
                    const siteLimit = visibleSiteCounts[group.group_id] ?? SITE_PAGE_SIZE;
                    const visibleSites = matchingSites.slice(0, siteLimit);
                    if (selectedSite?.group_id === group.group_id && !visibleSites.some(site => site.serial_no === selectedSite.serial_no)) {
                      const selectedGroupSite = matchingSites.find(site => site.serial_no === selectedSite.serial_no);
                      if (selectedGroupSite && visibleSites.length > 0) {
                        visibleSites[visibleSites.length - 1] = selectedGroupSite;
                      }
                    }
                    return <div key={group.group_id} className="sb-tree-group">
                      <div className={`sb-group-row ${selected?.kind === 'group' && selected.id === group.group_id ? 'selected' : ''}`}>
                        <button type="button" className="sb-chevron" aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${group.group_name}`} onClick={() => toggleGroup(group)}>{isOpen ? '▾' : '▸'}</button>
                        <button type="button" className="sb-tree-label" disabled={loadingAllSites} onClick={() => chooseGroup(group)}>
                          {group.group_name}
                          <small>({allSitesLoaded ? groupSites.length : loadingAllSites ? '…' : ''})</small>
                        </button>
                      </div>
                      {isOpen && allSitesLoaded && visibleSites.map(site => <button type="button" key={site.serial_no} title={`${site.site_name} · ${site.serial_no}`} className={`sb-site-row ${selected?.kind === 'site' && selected.id === site.serial_no ? 'active' : ''}`} onClick={() => chooseSite(site)}>
                        <span className="sb-pin sb-selector-pin" aria-hidden="true">●</span><span className="sb-site-text">{site.ip_address || site.site_name}</span>
                      </button>)}
                      {isOpen && allSitesLoaded && matchingSites.length > visibleSites.length && <button type="button" className="sb-load-more-sites" onClick={() => showMoreSites(group.group_id)}>
                        Show {Math.min(SITE_PAGE_SIZE, matchingSites.length - visibleSites.length)} more sites ({matchingSites.length - visibleSites.length} remaining)
                      </button>}
                      {isOpen && allSitesLoaded && matchingSites.length === 0 && <div className="sb-selector-empty">{query ? 'No matching sites' : 'No sites'}</div>}
                    </div>;
                  })}
                  {filteredGroups.length === 0 && <div className="sb-selector-empty">{allSitesLoaded ? 'No matching groups or sites' : 'No matching groups'}</div>}
                </div>
              </div>}
            </div>
          </div>
        </aside>
      </div>
      <main className="sb-main">
        {dashboardError && <Alert title="Dashboard query failed" severity="error">{dashboardError}</Alert>}
        {!selected
          ? <div className="sb-empty"><h2>Select a site or group</h2><p>Choose an item from the filter to load live dashboard data.</p></div>
          : !dashboard && loadingDashboard
            ? <div className="sb-dashboard-loading"><Spinner />Loading live site health and alarms…</div>
            : dashboard && <>
              {selected.kind !== 'site' && <>
                {multiSiteError && <Alert title="Multi-site panels failed to load" severity="error">{multiSiteError}</Alert>}
                {loadingMultiSitePanels && <div className="sb-panel-refreshing"><Spinner size="sm" />Updating multi-site panels…</div>}
              </>}
              {selected.kind === 'site' && <>
                {multiSiteError && <Alert title="Measurement comparisons failed to load" severity="error">{multiSiteError}</Alert>}
                {loadingMultiSitePanels && <div className="sb-panel-refreshing"><Spinner size="sm" />Updating measurement comparisons…</div>}
                {sensorError && <Alert title="Sensor panel query failed" severity="error">{sensorError}</Alert>}
                {loadingSensorPanels && <div className="sb-panel-refreshing"><Spinner size="sm" />Updating sensor panels…</div>}
                {sensors.length === 0 && <div className="sb-no-data">No sensors were found for this selection.</div>}
              </>}
              <div style={{
                '--sb-global-text': theme.colors.text.primary,
                '--sb-global-muted': theme.colors.text.secondary,
                '--sb-global-background': theme.colors.background.secondary,
                '--sb-global-border': theme.colors.border.medium,
              } as React.CSSProperties}>
                <DashboardPanelGrid
                  key={`${datasourceUid ?? ''}|${currentSelectionKey}`}
                  storageKey={`siteboss-panel-layout:${datasourceUid ?? ''}:${currentSelectionKey}${selected.kind === 'site' ? '' : ':global-v4'}`}
                  globalView={selected.kind !== 'site'}
                  panels={dashboardPanels}
                />
              </div>
            </>}
      </main>
    </div>
  </div>;
}

function SummaryPanel({ title, value, tone }: { title: string; value: number; tone: string }) {
  return <Card className={`sb-dashboard-panel sb-summary-panel sb-tone-${tone}`}>
    <span>{title}</span>
    <strong>{formatNumber(value)}</strong>
  </Card>;
}

function multiSitePanelsForLayout(
  data: Partial<MultiSitePanelResults>,
  sites: SiteHealth[],
  onTimeRangeSelect: (startTime: number, endTime: number) => void,
  failed: boolean
): DashboardPanel[] {
  const current = data.current?.[0];
  const fuelTotal = current?.fuel_total_l;
  const fuelAverage = current?.fuel_average_l;
  const generator = generatorSiteCounts(data.equipment ?? []);
  const generatorSites = generator.reporting > 0 ? generator.running : undefined;
  const powerBars = latestPowerSiteBars(data.trends ?? [], sites);
  const powerSummary = powerSiteSummary(powerBars);
  const powerFactor = numericValue(current?.average_power_factor);
  const powerFactorTone = sensorThresholdTone(powerFactor ?? undefined, [
    { value: 0, tone: 'critical' },
    { value: 0.8, tone: 'warning' },
    { value: 0.9, tone: 'good' },
  ]);
  const fuelTrends = (data.trends ?? []).filter(row => row.metric === 'Total Fuel Level (L)');
  const powerTrends = (data.trends ?? []).filter(row => row.metric === 'Total Power Draw (kW)');

  const panels: DashboardPanel[] = [
    { id: 'total-fuel', title: 'Reported fuel total', columns: 3, rowGroup: 'summary', info: panelInformation.totalFuel, content: <MultiSiteMetricPanel title="Reported fuel total" value={fuelTotal} unit="L" detail="One qualifying litre sensor per site, last 20 minutes" /> },
    { id: 'average-fuel', title: 'Average reported fuel per site', columns: 3, rowGroup: 'summary', info: panelInformation.averageFuel, content: <MultiSiteMetricPanel title="Average reported fuel per site" value={fuelAverage} unit="L" detail="One qualifying litre sensor per reporting site" /> },
    { id: 'power-draw', title: 'Total power draw', columns: 3, rowGroup: 'summary', info: panelInformation.powerDraw, content: <MultiSiteMetricPanel title="Total power draw" value={powerSummary.total} unit="kW" detail="Unambiguous site buckets, selected range" /> },
    { id: 'power-reporting', title: 'Sites reporting power', columns: 3, rowGroup: 'summary', insertAfter: 'power-factor', info: panelInformation.powerReporting,
      content: <MultiSiteMetricPanel title="Sites reporting power" value={powerSummary.sites} detail="Valid site buckets, selected range" /> },
    { id: 'ac-availability', title: 'AC reporting availability', columns: 2, rowGroup: 'summary', info: panelInformation.acAvailability,
      content: <ReportingAvailabilityPanel title="AC reporting availability" rows={data.trends ?? []} kind="ac-energy" totalSites={sites.length} /> },
    { id: 'dc-availability', title: 'Battery/DC reporting availability', columns: 2, rowGroup: 'summary', info: panelInformation.dcAvailability,
      content: <ReportingAvailabilityPanel title="Battery/DC reporting availability" rows={data.trends ?? []} kind="battery-voltage" totalSites={sites.length} /> },
    { id: 'ac-energy-by-site', title: 'Daily AC energy by site', columns: 2, rowGroup: 'bar-chart', group: 'chart', info: panelInformation.acEnergyBySite,
      content: <ACEnergyBySiteChart rows={data.trends ?? []} sites={sites} /> },
    { id: 'battery-voltage-by-site', title: 'Battery voltage by site', columns: 2, rowGroup: 'bar-chart', group: 'chart', info: panelInformation.batteryVoltageBySite,
      content: <BatteryVoltageBySiteChart rows={data.trends ?? []} sites={sites} /> },
    { id: 'fuel-events', title: 'Fuel refill / sudden-loss events', columns: 12, rowGroup: 'full', group: 'chart', info: panelInformation.fuelEvents,
      content: <FuelEventTable rows={data.fuelEvents ?? []} /> },
    { id: 'fuel-trend', title: 'Total fuel level trend', columns: 2, rowGroup: 'timeseries', group: 'chart', info: panelInformation.fuelTrend, content: <Card className="sb-dashboard-panel sb-multisite-trend">
        <div className="sb-panel-title">
          <div>
            <h3>Total fuel level trend</h3>
          </div>
        </div>
        <TimeSeriesChart rows={fuelTrends} unit="L" chartId="Total fuel level trend" onTimeRangeSelect={onTimeRangeSelect} compact />
      </Card> },
    { id: 'fuel-by-site', title: 'Fuel level by site', columns: 2, rowGroup: 'bar-chart', group: 'chart', info: panelInformation.fuelBySite,
      content: <FuelBySiteChart equipment={data.equipment ?? []} sites={sites} /> },
    { id: 'power-trend', title: 'Total power draw trend', columns: 2, rowGroup: 'timeseries', group: 'chart', info: panelInformation.powerTrend, content: <Card className="sb-dashboard-panel sb-multisite-trend">
        <div className="sb-panel-title">
          <div>
            <h3>Total power draw trend</h3>
          </div>
        </div>
        <TimeSeriesChart rows={powerTrends} unit="kW" chartId="Total power draw trend" onTimeRangeSelect={onTimeRangeSelect} compact />
      </Card> },
    { id: 'power-by-site', title: 'Power draw by site', columns: 2, rowGroup: 'bar-chart', group: 'chart', info: panelInformation.powerBySite,
      content: <PowerBySiteChart bars={powerBars} ambiguousSites={powerSummary.ambiguousSites} /> },
  ];
  return panels.map(panel => {
    const needsTrends = ['power-draw', 'power-reporting', 'fuel-trend', 'power-trend', 'power-by-site', 'ac-energy-by-site', 'ac-availability', 'dc-availability', 'battery-voltage-by-site'].includes(panel.id);
    const ready = panel.id === 'fuel-events'
      ? data.fuelEvents !== undefined
      : needsTrends ? data.trends !== undefined : data.current !== undefined && data.equipment !== undefined;
    return ready ? panel : { ...panel, content: pendingPanel(panel.title, failed) };
  });
}

function pendingPanel(title: string, failed: boolean): React.ReactNode {
  return <Card className="sb-dashboard-panel sb-multisite-trend">
    <div className="sb-panel-title"><div><h3>{title}</h3></div></div>
    <div className="sb-chart-empty">{failed ? 'Data unavailable. See the query error above.' : 'Loading readings…'}</div>
  </Card>;
}

function phaseImbalanceRows(rows: QueryRow[], kind: 'phase-voltage-imbalance' | 'phase-current-imbalance'): QueryRow[] {
  const sourceKind = kind === 'phase-voltage-imbalance' ? 'phase-voltage' : 'phase-current';
  const phaseRows = rows.filter(row => row.kind === sourceKind);
  const grouped = new Map<string, Map<number, QueryRow>>();
  for (const row of phaseRows) {
    if (!row.serial_no || row.time == null) {
      continue;
    }
    const text = `${String(row.metric ?? '')} ${String(row.sensor_code ?? '')}`.toLowerCase();
    let phase: 'a' | 'b' | 'c' | undefined;
    if (/\bphase a\b|phase1| \(a\)|\ba\b voltage|\ba\b current/.test(text)) {
      phase = 'a';
    } else if (/\bphase b\b|phase2|\(b\)|\bb\b voltage|\bb\b current/.test(text)) {
      phase = 'b';
    } else if (/\bphase c\b|phase3|\(c\)|\bc\b voltage|\bc\b current/.test(text)) {
      phase = 'c';
    }
    if (!phase) {
      continue;
    }
    const time = numericValue(row.time);
    if (time === undefined) {
      continue;
    }
    const key = `${String(row.serial_no)}|${time}`;
    const entries = grouped.get(key) ?? new Map<number, QueryRow>();
    entries.set(phase === 'a' ? 1 : phase === 'b' ? 2 : 3, row);
    grouped.set(key, entries);
  }

  const output: QueryRow[] = [];
  for (const [key, phases] of grouped) {
    if (!phases.has(1) || !phases.has(2) || !phases.has(3)) {
      continue;
    }
    const values = [phases.get(1), phases.get(2), phases.get(3)]
      .map(row => numericValue(row?.value)).filter((value): value is number => value !== undefined);
    if (values.length !== 3) {
      continue;
    }
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    if (average === 0) {
      continue;
    }
    const imbalance = (Math.max(...values) - Math.min(...values)) / average * 100;
    const [serialNo, timeText] = key.split('|');
    output.push({
      time: Number(timeText),
      kind: kind,
      serial_no: serialNo,
      sensor_code: kind,
      metric: serialNo,
      value: imbalance,
    });
  }
  return output;
}

function measurementPanelsForLayout(rows: QueryRow[] | undefined, singleSite: boolean,
  onTimeRangeSelect: (startTime: number, endTime: number) => void, failed: boolean): DashboardPanel[] {
  const definitions = [
    { kind: 'phase-voltage', title: 'Phase voltage comparison', unit: 'V' },
    { kind: 'phase-current', title: 'Phase current comparison', unit: 'A' },
    { kind: 'phase-voltage-imbalance', title: 'Phase voltage imbalance', unit: '%' },
    { kind: 'phase-current-imbalance', title: 'Phase current imbalance', unit: '%' },
    { kind: 'ac-energy', title: 'AC energy trend', unit: 'kWh' },
    { kind: 'frequency', title: 'Frequency comparison', unit: 'Hz' },
    { kind: 'runtime', title: 'Generator runtime', unit: 'h' },
    { kind: 'battery-voltage', title: 'Battery voltage', unit: 'V' },
    { kind: 'temperature-c', title: 'Temperature comparison', unit: '°C' },
    { kind: 'temperature-f', title: 'Temperature comparison', unit: '°F' },
  ];
  return definitions.filter(({ kind }) => (singleSite || ['phase-voltage', 'phase-current', 'phase-voltage-imbalance', 'phase-current-imbalance'].includes(kind))
    && !kind.startsWith('temperature-')
    || rows?.some(row => row.kind === kind && row.serial_no != null)).filter(({ kind }) =>
      kind !== 'ac-energy'
        || (singleSite && rows?.some(row => row.kind === kind && row.serial_no != null))
      ).filter(({ kind }) => !(singleSite && kind === 'battery-voltage')).map(({ kind, title, unit }) => ({
    id: `measurement-${kind}`,
    title,
    info: kind === 'power-factor' ? panelInformation.powerFactorComparison : measurementInformation(title, singleSite),
    ...(kind === 'power-factor' ? { insertAfter: 'measurement-phase-voltage' } : {}),
    columns: 2,
    ...(!singleSite ? { group: 'chart' as const, rowGroup: 'timeseries' as const } : {}),
    ...(singleSite && ['phase-voltage', 'phase-current', 'phase-voltage-imbalance', 'phase-current-imbalance', 'frequency', 'ac-energy', 'runtime'].includes(kind)
      ? { rowGroup: 'site-measurements' as const } : {}),
    content: rows ? <Card className="sb-dashboard-panel sb-multisite-trend">
      <div className="sb-panel-title"><div><h3>{title}</h3>
      </div></div>
    <TimeSeriesChart rows={kind === 'phase-voltage-imbalance' || kind === 'phase-current-imbalance'
      ? phaseImbalanceRows(rows, kind)
      : rows.filter(row => row.kind === (kind === 'ac-energy' ? 'ac-energy' : kind) && row.serial_no != null)}
      unit={unit}
        chartId={title}
        onTimeRangeSelect={onTimeRangeSelect} compact showLegend />
    </Card> : pendingPanel(title, failed),
  }));
}

function ACEnergyBySiteChart({ rows, sites }: { rows: QueryRow[]; sites: SiteHealth[] }) {
  const bars = useMemo(() => {
    const names = new Map(sites.map(site => [site.serial_no, site.ip_address || site.site_name || site.serial_no]));
    const readings = new Map<string, Array<{ time: number; value: number }>>();
    for (const row of rows) {
      if (row.kind !== 'ac-energy' || typeof row.serial_no !== 'string') {
        continue;
      }
      const time = numericValue(row.time);
      const value = numericValue(row.value);
      if (time === undefined || value === undefined) {
        continue;
      }
      const entries = readings.get(row.serial_no) ?? [];
      entries.push({ time, value });
      readings.set(row.serial_no, entries);
    }
    const result: SiteBar[] = [];
    for (const [serialNo, entries] of readings) {
      const ordered = [...entries].sort((left, right) => left.time - right.time);
      if (ordered.length < 2) {
        continue;
      }
      const first = ordered[0];
      const last = ordered[ordered.length - 1];
      const elapsedHours = (last.time - first.time) / 3_600_000;
      if (elapsedHours <= 0) {
        continue;
      }
      const increase = last.value - first.value;
      if (!Number.isFinite(increase) || increase < 0) {
        continue;
      }
      result.push({
        key: serialNo,
        site: names.get(serialNo) ?? serialNo,
        sensor: 'AC energy',
        unit: 'kWh',
        value: increase / elapsedHours * 24,
        time: last.time,
      });
    }
    return result.sort((left, right) => left.site.localeCompare(right.site, undefined, { numeric: true }));
  }, [rows, sites]);
  return <Card className="sb-dashboard-panel sb-multisite-trend">
    <div className="sb-panel-title"><div><h3>Daily AC energy by site</h3></div></div>
    <SiteBarChart bars={bars} axisLabel="AC energy (kWh/day)" emptyMessage="Not enough cumulative AC energy readings to calculate daily values." />
  </Card>;
}

function BatteryVoltageBySiteChart({ rows, sites }: { rows: QueryRow[]; sites: SiteHealth[] }) {
  const bars = useMemo(() => {
    const names = new Map(sites.map(site => [site.serial_no, site.ip_address || site.site_name || site.serial_no]));
    const latest = new Map<string, { time: number; value: number }>();
    for (const row of rows) {
      if (row.kind !== 'battery-voltage' || typeof row.serial_no !== 'string') {
        continue;
      }
      const time = numericValue(row.time);
      const value = numericValue(row.value);
      if (time === undefined || value === undefined) {
        continue;
      }
      const previous = latest.get(row.serial_no);
      if (!previous || time > previous.time) {
        latest.set(row.serial_no, { time, value });
      }
    }
    return [...latest.entries()].map(([serialNo, reading]) => ({
      key: serialNo,
      site: names.get(serialNo) ?? serialNo,
      sensor: 'Battery voltage',
      unit: 'V',
      value: reading.value,
      time: reading.time,
    })).sort((left, right) => left.site.localeCompare(right.site, undefined, { numeric: true }));
  }, [rows, sites]);
  return <Card className="sb-dashboard-panel sb-multisite-trend">
    <div className="sb-panel-title"><div><h3>Battery voltage by site</h3></div></div>
    <SiteBarChart bars={bars} axisLabel="Battery voltage (V)" emptyMessage="No battery-voltage readings in the selected range." />
  </Card>;
}

function ReportingAvailabilityPanel({ title, rows, kind, totalSites }: {
  title: string;
  rows: QueryRow[];
  kind: 'ac-energy' | 'battery-voltage';
  totalSites: number;
}) {
  const reportingSites = new Set(rows.filter(row => row.kind === kind && typeof row.serial_no === 'string').map(row => String(row.serial_no))).size;
  const percent = totalSites > 0 ? reportingSites / totalSites * 100 : undefined;
  return <Card className="sb-dashboard-panel sb-multisite-metric">
    <h3>{title}</h3>
    <strong>{percent === undefined ? '—' : `${formatNumber(percent)}%`}</strong>
    <small>{reportingSites} of {totalSites} sites report this measurement in the selected range</small>
  </Card>;
}

type FuelEventSortKey = 'site' | 'time' | 'before_l' | 'after_l' | 'change_l' | 'event';

function FuelEventTable({ rows }: { rows: QueryRow[] }) {
  const [sort, setSort] = useState<{ key: FuelEventSortKey; direction: 'asc' | 'desc' }>({ key: 'time', direction: 'desc' });
  const sortedRows = useMemo(() => {
    const value = (row: QueryRow): string | number => {
      if (sort.key === 'time') {
        return timestampValue(row.time) ?? 0;
      }
      if (sort.key === 'site' || sort.key === 'event') {
        return String(row[sort.key] ?? '').toLowerCase();
      }
      return numericValue(row[sort.key]) ?? 0;
    };
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((left, right) => {
      const a = value(left);
      const b = value(right);
      if (typeof a === 'string' || typeof b === 'string') {
        return String(a).localeCompare(String(b), undefined, { numeric: true }) * factor;
      }
      return (a - b) * factor;
    });
  }, [rows, sort]);
  const columns: Array<[FuelEventSortKey, string]> = [
    ['site', 'Site'], ['time', 'Time'], ['before_l', 'Before'], ['after_l', 'After'], ['change_l', 'Change'], ['event', 'Event'],
  ];
  const toggleSort = (key: FuelEventSortKey) => setSort(current => ({
    key,
    direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
  }));
  return <Card className="sb-dashboard-panel sb-stacked-panel">
    <div className="sb-panel-title">
      <div><h3>Fuel refill / sudden-loss events</h3><p>Consecutive readings on the same fuel sensor; changes are normalized to litres.</p></div>
    </div>
    {rows.length === 0
      ? <div className="sb-no-data">No fuel changes of more than 50 L found in the last 24 hours.</div>
      : <div className="sb-fuel-events-table">
        <table>
          <thead><tr>{columns.map(([key, label]) => <th key={key} aria-sort={sort.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
            <button type="button" className="sb-sort-button" onClick={() => toggleSort(key)} title={`Sort by ${label}`}>
              {label}<span aria-hidden="true">{sort.key === key ? (sort.direction === 'asc' ? ' ▲' : ' ▼') : ' ↕'}</span>
            </button>
          </th>)}</tr></thead>
          <tbody>{sortedRows.map((row, index) => <tr key={`${String(row.site)}-${String(row.time)}-${index}`}>
            <td>{String(row.site ?? '—')}</td>
            <td>{formatTimestamp(row.time)}</td>
            <td>{formatNumber(row.before_l)} L</td>
            <td>{formatNumber(row.after_l)} L</td>
            <td className={numericValue(row.change_l) !== undefined && numericValue(row.change_l)! > 0 ? 'sb-fuel-refill' : 'sb-fuel-loss'}>
              {numericValue(row.change_l) !== undefined && numericValue(row.change_l)! > 0 ? '+' : ''}{formatNumber(row.change_l)} L
            </td>
            <td><span className={`sb-fuel-event-badge ${String(row.event).toLowerCase().includes('refill') ? 'refill' : 'loss'}`}>{String(row.event ?? '—')}</span></td>
          </tr>)}</tbody>
        </table>
      </div>}
  </Card>;
}

function FuelBySiteChart({ equipment, sites }: { equipment: QueryRow[]; sites: SiteHealth[] }) {
  const { bars, omitted } = useMemo(() => fuelSiteBars(equipment, sites), [equipment, sites]);
  return <Card className="sb-dashboard-panel sb-multisite-trend">
    <div className="sb-panel-title"><div>
      <h3>Fuel level by site</h3>
    </div></div>
    <SiteBarChart bars={bars} axisLabel="Fuel (L)"
      emptyMessage="No verified recent fuel readings with units." />
  </Card>;
}

function PowerBySiteChart({ bars, ambiguousSites }: { bars: PowerSiteBar[]; ambiguousSites: number }) {
  return <Card className="sb-dashboard-panel sb-multisite-trend">
    <div className="sb-panel-title"><div>
      <h3>Power draw by site</h3>
    </div></div>
    <SiteBarChart bars={bars} axisLabel="Power (kW)" emptyMessage="No power readings in this time range." />
  </Card>;
}

function SiteBarChart({ bars, axisLabel, showUnits = false, emptyMessage }: {
  bars: SiteBar[];
  axisLabel: string;
  showUnits?: boolean;
  emptyMessage: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(300);
  const [hover, setHover] = useChartHover<{ bar: SiteBar; x: number; y: number }>();
  useEffect(() => {
    const element = scrollerRef.current;
    if (!element || !bars.length) {
      return;
    }
    const update = () => setAvailableWidth(element.clientWidth);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [bars.length]);
  const min = Math.min(0, ...bars.map(bar => bar.value));
  const max = Math.max(0, ...bars.map(bar => bar.value)) || (min === 0 ? 1 : 0);
  const span = max - min;
  const tickDecimals = Math.min(12, Math.max(0, 1 - Math.floor(Math.log10(span / 2))));
  const tickFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: tickDecimals });
  const valueFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });
  const left = Math.max(52, Math.max(...[min, max].map(value => tickFormat.format(value).length)) * 7 + 22);
  const width = Math.max(availableWidth, 300, left + 6 + bars.length * 46);
  const slot = (width - left - 6) / Math.max(bars.length, 1);
  const barWidth = slot * 0.65;
  const top = 14;
  const plotHeight = 110;
  const baseline = top + (max / span) * plotHeight;
  const y = (value: number) => top + ((max - value) / span) * plotHeight;
  return bars.length === 0 ? <div className="sb-no-data">{emptyMessage}</div>
      : <div ref={scrollerRef} className="sb-site-bar-scroller" role="region" aria-label={`${axisLabel} by site`} tabIndex={0}
          onScroll={() => setHover(null)}>
        <svg className="sb-site-bar-chart" width={width} height="230" role="img"
          aria-label={`${axisLabel} by site. Scroll horizontally for more sites.`}>
          {[max, (max + min) / 2, min].map((value, index) => <g key={index}>
            <line x1={left} x2={width - 4} y1={y(value)} y2={y(value)} className="sb-chart-grid" />
            <text x={left - 5} y={y(value) + 4} textAnchor="end" className="sb-chart-label">{tickFormat.format(value)}</text>
          </g>)}
          <line x1={left} x2={left} y1={top} y2={top + plotHeight} className="sb-chart-axis" />
          <line x1={left} x2={width - 4} y1={baseline} y2={baseline} className="sb-chart-axis" />
          <text x="10" y={top + plotHeight / 2} textAnchor="middle"
            transform={`rotate(-90 10 ${top + plotHeight / 2})`} className="sb-chart-axis-label"
            textLength={axisLabel.length * 6.5 > plotHeight ? plotHeight : undefined} lengthAdjust="spacingAndGlyphs">
            {axisLabel}
          </text>
          {bars.map((bar, index) => {
            const x = left + 6 + index * slot + (slot - barWidth) / 2;
            const center = x + barWidth / 2;
            const valueY = y(bar.value);
            const valueText = valueFormat.format(bar.value);
            return <g key={bar.key} tabIndex={0} role="img"
              aria-label={`${bar.site}, ${bar.sensor}: ${valueText} ${bar.unit}${bar.time === undefined ? '' : `, ${formatTimestamp(bar.time)}`}`}
              onPointerMove={event => setHover({ bar, x: event.clientX, y: event.clientY })}
              onPointerLeave={() => setHover(null)}
              onFocus={event => {
                const rect = event.currentTarget.getBoundingClientRect();
                setHover({ bar, x: rect.left + rect.width / 2, y: rect.top });
              }}
              onBlur={() => setHover(null)}>
              <rect x={x} y={Math.min(valueY, baseline)} width={barWidth}
                height={Math.max(1, Math.abs(baseline - valueY))} fill="#5794f2" />
              <rect x={left + 6 + index * slot} y={top} width={slot} height={plotHeight} fill="transparent" />
              <text x={center} y={bar.value >= 0 ? Math.max(10, valueY - 4) : Math.min(top + plotHeight + 10, valueY + 10)}
                textAnchor="middle" className="sb-chart-label" textLength={valueText.length * 6 > slot - 4 ? slot - 4 : undefined}
                lengthAdjust="spacingAndGlyphs">{valueText}</text>
              <text x={center} y={top + plotHeight + 8} transform={`rotate(90 ${center} ${top + plotHeight + 8})`}
                className="sb-chart-label" textLength={`${bar.site}${showUnits ? ` (${bar.unit})` : ''}`.length * 6 > 88 ? 88 : undefined}
                lengthAdjust="spacingAndGlyphs">{bar.site}{showUnits ? ` (${bar.unit})` : ''}</text>
            </g>;
          })}
        </svg>
        {hover && <ChartTooltip x={hover.x} y={hover.y} title={hover.bar.site} detail={hover.bar.sensor}
          value={`${new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 }).format(hover.bar.value)} ${hover.bar.unit}`}
          time={hover.bar.time} timeLabel={axisLabel === 'Power (kW)' ? 'Bucket average' : 'Reading'} color="#5794f2" />}
      </div>;
}

function ChartTooltip({ x, y, title, detail, value, time, timeLabel = 'Reading', color = '#5798e5' }: {
  x: number;
  y: number;
  title: string;
  detail?: string;
  value: string;
  time?: number;
  timeLabel?: string;
  color?: string;
}) {
  const colors = useTooltipColors();
  return createPortal(<div className="sb-chart-tooltip" role="tooltip" style={{
    ...colors,
    left: Math.max(8, Math.min(x + 14, window.innerWidth - 340)),
    top: Math.max(8, Math.min(y + 14, window.innerHeight - 150)),
  }}>
    <div className="sb-chart-tooltip-header">
      {time === undefined ? <strong>Time unavailable</strong>
        : <time dateTime={new Date(time).toISOString()}>{formatHoverTime(time)}</time>}
      <small>{timeLabel}</small>
    </div>
    <div className="sb-chart-tooltip-row">
      <i aria-hidden="true" style={{ backgroundColor: color }} />
      <div className="sb-chart-tooltip-label"><span>{title}</span>{detail && <small>{detail}</small>}</div>
      <strong>{value}</strong>
    </div>
  </div>, document.body);
}

function MultiSiteMetricPanel({
  title,
  value,
  unit,
  detail,
}: {
  title: string;
  value: unknown;
  unit?: string;
  detail: string;
}) {
  const number = numericValue(value);
  return <Card className="sb-dashboard-panel sb-multisite-metric">
    <h3>{title}</h3>
    <strong>{number === undefined ? '—' : `${formatNumber(number)}${unit ? ` ${unit}` : ''}`}</strong>
    <small>{detail}</small>
  </Card>;
}

function SensorPanel({
  sensor,
  selection,
  snapshots,
  trends,
  equipmentStatus,
  onTimeRangeSelect,
}: {
  sensor: SensorDefinition;
  selection: Selection;
  snapshots: QueryRow[];
  trends: QueryRow[];
  equipmentStatus?: QueryRow;
  onTimeRangeSelect: (startTime: number, endTime: number) => void;
}) {
  if (equipmentStatus) {
    const severity = equipmentSeverity(numericValue(equipmentStatus.severity));
    const name = String(equipmentStatus.name || sensor.panel.title || sensor.name || `Sensor ${sensor.code}`);
    const state = String(equipmentStatus.state ?? 'Unknown');
    const stateTitle = state.trim().toLowerCase() === severity.label.toLowerCase() ? state : `${state} · ${severity.label}`;
    return <Card className="sb-dashboard-panel sb-sensor-panel sb-sensor-status sb-equipment-status"
      style={{ '--sb-severity-color': severity.color } as React.CSSProperties}>
      <div className="sb-equipment-line">
        <h3 title={name}>{name}</h3>
        <strong className="sb-equipment-state" aria-label={`${state}, ${severity.label} severity`}
          title={`${stateTitle} · ${equipmentStatus.since ? `Since ${formatTimestamp(equipmentStatus.since)}` : 'No alarm history'}`}>
          {state}
        </strong>
        {equipmentStatus.disabled === true && <span className="sb-equipment-disabled" role="img"
          aria-label="Inactive configuration" title="Inactive configuration">!</span>}
      </div>
    </Card>;
  }
  const matchingSnapshots = snapshots;
  const units = new Set(matchingSnapshots.map(row => row.unit == null ? '' : String(row.unit)));
  const conflicting = sensor.metadataConflict || units.size > 1;
  const snapshot = matchingSnapshots[0];
  const value = displayedSensorValue(snapshot?.value, sensor.panel.valueScale, sensor.panel.valueOffset);
  const sensorTrend = trends;
  const stateMapping = sensor.panel.visualization === 'timeseries'
    ? undefined : sensor.panel.stateMappings?.find(mapping => mapping.value === value);
  const valueTone = stateMapping?.tone ?? sensorThresholdTone(value, sensor.panel.thresholds);
  const reportingSites = numericValue(snapshot?.reporting_sites) ?? 0;
  const aggregateStatus = ['status', 'timeline'].includes(sensor.panel.visualization) && selection?.kind !== 'site';
  const displayUnit = sensor.panel.displayUnit ? ` ${sensor.panel.displayUnit}` : '';
  const compactStat = sensor.panel.visualization === 'stat' || sensor.panel.visualization === 'status';

  return <Card className={`sb-dashboard-panel sb-sensor-panel sb-sensor-${sensor.panel.visualization} sb-sensor-category-${sensor.panel.category}`}>
    <div className="sb-panel-title">
      <div>
        <h3>{sensor.panel.title || sensor.name || `Sensor ${sensor.code}`}</h3>
      </div>
    </div>
    {conflicting && <span className="sb-metadata-flag sb-metadata-conflict">Conflicting metadata</span>}
    {sensor.catalogConflictFields.length > 0 && <span
      className="sb-metadata-flag sb-metadata-conflict"
      title={`Catalog fields to review: ${sensor.catalogConflictFields.join(', ')}`}
    >
      Catalog review: {sensor.catalogConflictFields.join(', ')}
    </span>}
    {sensor.identityUnverified
      ? <div className="sb-sensor-current">
        <strong>—</strong>
        <span title={`Disabled database metadata names this code ${sensor.inactiveMetadataName}; verify the sensor identity before interpreting readings.`}>Identity unverified</span>
      </div>
      : conflicting
      ? <div className="sb-no-data sb-sensor-value-message">Cross-site value withheld until names and units are consistent.</div>
      : aggregateStatus
        ? <div className="sb-sensor-current">
          <strong>{formatNumber(reportingSites)} sites reporting</strong>
          <span>Per-site status is listed in the latest readings table.</span>
        </div>
      : sensor.panel.visualization === 'gauge'
        ? <ThresholdGauge
          value={value}
          unit={sensor.panel.displayUnit ?? ''}
          range={sensor.panel.gaugeRange ?? { min: 0, max: 100 }}
          tone={valueTone}
        />
        : <div className="sb-sensor-current">
          <strong className={valueTone ? `sb-sensor-state sb-sensor-state-${valueTone}` : undefined}>
            {stateMapping?.label ?? (value === undefined ? '—' : `${formatNumber(value)}${displayUnit}`)}
          </strong>
          {compactStat && !snapshot && <span title="No reading in the selected time range.">No data</span>}
        </div>}
    {sensor.panel.showTrend && !sensor.identityUnverified && !conflicting && !aggregateStatus && (sensor.panel.visualization === 'timeline'
      ? <TimelineChart
        rows={sensorTrend}
        sensorName={sensor.panel.title || sensor.name}
        unit={sensor.panel.displayUnit ?? ''}
        valueScale={sensor.panel.valueScale}
        valueOffset={sensor.panel.valueOffset}
        stateMappings={sensor.panel.stateMappings}
      />
      : <TimeSeriesChart
        rows={sensorTrend}
        unit={sensor.panel.displayUnit ?? ''}
        sensorName={sensor.panel.title}
        chartId={sensor.panel.title || sensor.name || `Sensor ${sensor.code}`}
        valueScale={sensor.panel.valueScale}
        valueOffset={sensor.panel.valueOffset}
        thresholds={sensor.panel.thresholds}
        onTimeRangeSelect={onTimeRangeSelect}
        compact
      />)}
    {!snapshot && !sensor.identityUnverified && !conflicting && !compactStat && sensor.panel.visualization !== 'gauge'
      && <div className="sb-sensor-no-reading">No reading in the selected time range.</div>}
  </Card>;
}

function ThresholdGauge({
  value,
  unit,
  range,
  tone,
}: {
  value: number | undefined;
  unit: string;
  range: { min: number; max: number };
  tone?: SensorThreshold['tone'];
}) {
  if (value === undefined) {
    return <div className="sb-sensor-current"><strong>—</strong><span>No reading in range</span></div>;
  }
  if (value < range.min || value > range.max) {
    return <div className="sb-sensor-current sb-out-of-range">
      <strong>{formatNumber(value)} {unit}</strong>
      <span>Outside the expected {range.min}–{range.max} range; not scaled as a gauge.</span>
    </div>;
  }
  const percentage = ((value - range.min) / (range.max - range.min)) * 100;
  return <div className={`sb-percent-gauge ${tone ? `sb-gauge-tone-${tone}` : ''}`} role="img" aria-label={`Gauge value ${formatNumber(value)} ${unit}`}>
    <div className="sb-percent-track"><div style={{ width: `${percentage}%` }} /></div>
    <strong>{formatNumber(value)} {unit}</strong>
  </div>;
}

function TimelineChart({
  rows,
  sensorName,
  unit,
  valueScale,
  valueOffset,
  stateMappings,
}: {
  rows: QueryRow[];
  sensorName: string;
  unit: string;
  valueScale: number;
  valueOffset: number;
  stateMappings?: SensorDefinition['panel']['stateMappings'];
}) {
  const [hover, setHover] = useChartHover<{ point: ChartPoint; x: number; y: number }>();
  const points = useMemo(() => rows.map(row => ({
    time: timestampValue(row.time),
    value: displayedSensorValue(row.value, valueScale, valueOffset),
  })).filter((point): point is ChartPoint =>
    point.time !== undefined && point.value !== undefined
  ).sort((left, right) => left.time - right.time), [rows, valueScale, valueOffset]);
  if (points.length === 0) {
    return <div className="sb-chart-empty">No state changes in this time range.</div>;
  }

  const width = 720;
  const height = 118;
  const left = 8;
  const right = 8;
  const top = 14;
  const bottom = 24;
  const minTime = points[0].time;
  const maxTime = points[points.length - 1].time;
  const minValue = Math.min(...points.map(point => point.value));
  const maxValue = Math.max(...points.map(point => point.value));
  const valueSpan = maxValue - minValue || 1;
  const x = (time: number) => left + ((time - minTime) / (maxTime - minTime || 1)) * (width - left - right);
  const y = (value: number) => top + ((maxValue + valueSpan * 0.1 - value) / (valueSpan * 1.2)) * (height - top - bottom);
  const path = points.slice(1).reduce(
    (result, point) => `${result} H ${x(point.time)} V ${y(point.value)}`,
    `M ${x(points[0].time)} ${y(points[0].value)}`
  );
  const stateValues = [...new Set(points.map(point => point.value))].sort((left, right) => left - right);
  const hasUnmappedValues = stateValues.length > 4;

  return <div className="sb-chart-wrap sb-chart-compact sb-timeline-wrap">
    <svg className="sb-chart sb-timeline-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Discrete sensor state timeline"
      onPointerMove={event => {
        const matrix = event.currentTarget.getScreenCTM();
        if (!matrix) {
          return;
        }
        const position = event.currentTarget.createSVGPoint();
        position.x = event.clientX;
        position.y = event.clientY;
        const local = position.matrixTransform(matrix.inverse());
        if (local.x < left || local.x > width - right || local.y < top || local.y > height - bottom) {
          setHover(null);
          return;
        }
        const time = minTime + (local.x - left) / (width - left - right) * (maxTime - minTime);
        const point = nearestTimePoint(points, time);
        setHover(point ? { point, x: event.clientX, y: event.clientY } : null);
      }}
      onPointerLeave={() => setHover(null)}>
      <line x1={left} y1={height - bottom} x2={width - right} y2={height - bottom} className="sb-chart-grid" />
      <path d={path} className="sb-timeline-path" />
      <circle cx={x(points[points.length - 1].time)} cy={y(points[points.length - 1].value)} r="3" className="sb-timeline-current" />
      {hover && <>
        <line x1={x(hover.point.time)} x2={x(hover.point.time)} y1={top} y2={height - bottom} className="sb-chart-hover-line" />
        <circle cx={x(hover.point.time)} cy={y(hover.point.value)} r="4" className="sb-chart-hover-point" />
      </>}
      <text x={left} y={height - 5} className="sb-chart-label">{new Date(minTime).toLocaleString()}</text>
      <text x={width - right} y={height - 5} textAnchor="end" className="sb-chart-label">{new Date(maxTime).toLocaleString()}</text>
    </svg>
    {stateValues.length > 0 && <div className="sb-timeline-legend">
      {hasUnmappedValues
        ? <span>{formatNumber(stateValues.length)} distinct readings - review state mapping</span>
        : stateValues.map(state => (
          <span key={state}>{stateMappings?.find(mapping => mapping.value === state)?.label ?? formatNumber(state)}</span>
        ))}
    </div>}
    {hover && <ChartTooltip x={hover.x} y={hover.y} title={sensorName}
      value={`${stateMappings?.find(mapping => mapping.value === hover.point.value)?.label ?? new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 }).format(hover.point.value)}${unit ? ` ${unit}` : ''}`}
      time={hover.point.time} timeLabel="Nearest bucket" />}
  </div>;
}

const MAX_CHART_SERIES = 40;
const MAX_POINTS_PER_SERIES = 300;

function TimeSeriesChart({
  rows,
  unit: defaultUnit,
  sensorName,
  chartId,
  valueScale = 1,
  valueOffset = 0,
  compact = false,
  showLegend: defaultShowLegend = false,
  thresholds: defaultThresholds,
  onTimeRangeSelect,
}: {
  rows: QueryRow[];
  unit: string;
  sensorName?: string;
  chartId?: string;
  valueScale?: number;
  valueOffset?: number;
  compact?: boolean;
  showLegend?: boolean;
  thresholds?: SensorThreshold[];
  onTimeRangeSelect: (startTime: number, endTime: number) => void;
}) {
  const theme = useTheme2();
  const menuTitle = chartId ?? sensorName ?? 'Time series';
  const { options, update: updateOptions, reset: resetOptions } = useChartOptions(`${menuTitle}|${defaultUnit}`);
  const unit = options.unit || defaultUnit;
  const decimals = options.decimals.trim() === '' ? undefined : Math.min(10, Math.max(0, Math.round(Number(options.decimals))));
  const formatValue = (value: number) => decimals !== undefined && Number.isFinite(decimals)
    ? new Intl.NumberFormat(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value)
    : formatNumber(value);
  const activeThresholds = options.thresholds ?? defaultThresholds;
  const legendVisible = options.showLegend ?? (!compact || defaultShowLegend);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [hover, setHover] = useChartHover<{ metric: string; point: ChartPoint; x: number; y: number }>();
  const dragStart = useRef<number | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(720);
  const { points, series, bounds, hiddenSeries } = useMemo(() => {
    const points = rows.map(row => ({
      time: timestampValue(row.time),
      metric: String(row.metric ?? 'Series'),
      value: displayedSensorValue(row.value, valueScale, valueOffset),
    })).filter((point): point is { time: number; metric: string; value: number } =>
      point.time !== undefined && point.value !== undefined
    );
    const allSeries = new Map<string, ChartPoint[]>();
    points.forEach(point => {
      const values = allSeries.get(point.metric) ?? [];
      values.push({ time: point.time, value: point.value });
      allSeries.set(point.metric, values);
    });
    // Bound the work: charts with hundreds of per-site series, each with many points,
    // exhaust browser memory and make hover/rendering unusable. Keep aggregate
    // ("Total ...") series first, then cap the series count and thin out dense series.
    const isAggregate = (name: string) => /^(Total|AC Energy)/.test(name);
    const keptNames = [...allSeries.keys()]
      .sort((left, right) => Number(isAggregate(right)) - Number(isAggregate(left)))
      .slice(0, MAX_CHART_SERIES);
    const series = new Map<string, ChartPoint[]>();
    const keptPoints: Array<{ time: number; metric: string; value: number }> = [];
    keptNames.forEach(name => {
      const sorted = allSeries.get(name)!.sort((left, right) => left.time - right.time);
      const stride = Math.max(1, Math.ceil(sorted.length / MAX_POINTS_PER_SERIES));
      const thinned = stride === 1
        ? sorted
        : sorted.filter((_, index) => index % stride === 0 || index === sorted.length - 1);
      series.set(name, thinned);
      thinned.forEach(point => keptPoints.push({ ...point, metric: name }));
    });
    const bounds = keptPoints.reduce((result, point) => ({
      minTime: Math.min(result.minTime, point.time),
      maxTime: Math.max(result.maxTime, point.time),
      minValue: Math.min(result.minValue, point.value),
      maxValue: Math.max(result.maxValue, point.value),
      total: result.total + point.value,
    }), { minTime: Infinity, maxTime: -Infinity, minValue: Infinity, maxValue: -Infinity, total: 0 });
    return { points: keptPoints, series, bounds, hiddenSeries: Math.max(0, allSeries.size - keptNames.length) };
  }, [rows, valueScale, valueOffset]);
  const hasPoints = points.length > 0;
  useEffect(() => {
    const element = chartRef.current;
    if (!element || !hasPoints) {
      return;
    }
    const updateWidth = () => setChartWidth(Math.max(140, Math.round(element.clientWidth)));
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    updateWidth();
    return () => observer.disconnect();
  }, [hasPoints]);
  if (points.length === 0) {
    return <div className="sb-chart-wrap">
      <ChartMenu title={menuTitle} options={options} defaultThresholds={defaultThresholds ?? []} defaultUnit={defaultUnit}
        defaultShowLegend={!compact || defaultShowLegend} onChange={updateOptions} onReset={resetOptions} />
      <div className={compact ? 'sb-chart-empty' : 'sb-no-data'}>No readings in this time range.</div>
    </div>;
  }

  const { minTime, maxTime, minValue, maxValue } = bounds;
  const meanValue = bounds.total / points.length;
  const sortedThresholds = [...(activeThresholds ?? [])].sort((left, right) => left.value - right.value);
  const drawnThresholds = options.thresholdStyle === 'off' ? [] : sortedThresholds;
  const firstThreshold = drawnThresholds[0]?.value;
  const lastThreshold = drawnThresholds.at(-1)?.value;
  const domainMin = firstThreshold === undefined ? minValue : Math.min(minValue, firstThreshold);
  const thresholdPadding = lastThreshold === undefined
    ? 0
    : Math.max(Math.abs(lastThreshold - (firstThreshold ?? lastThreshold)) * 0.08, Math.abs(lastThreshold) * 0.05, 1);
  const domainMax = lastThreshold === undefined ? maxValue : Math.max(maxValue, lastThreshold + thresholdPadding);
  const valueSpan = domainMax - domainMin || Math.max(Math.abs(domainMax) * 0.1, 1);
  const axisPadding = valueSpan * 0.04;
  const customMin = options.yMin.trim() === '' ? undefined : Number(options.yMin);
  const customMax = options.yMax.trim() === '' ? undefined : Number(options.yMax);
  let axisMin = customMin !== undefined && Number.isFinite(customMin) ? customMin : domainMin - axisPadding;
  let axisMax = customMax !== undefined && Number.isFinite(customMax) ? customMax : domainMax + axisPadding;
  if (axisMax <= axisMin) {
    axisMin = domainMin - axisPadding;
    axisMax = domainMax + axisPadding;
  }
  const axisSpan = axisMax - axisMin;
  const rowCount = compact ? 3 : 5;
  const tickStep = axisSpan / (rowCount - 1);
  const tickDecimals = decimals !== undefined && Number.isFinite(decimals)
    ? decimals : Math.min(12, Math.max(0, 1 - Math.floor(Math.log10(tickStep))));
  const tickFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: tickDecimals });
  const tickLabels = Array.from({ length: rowCount }, (_, index) =>
    tickFormat.format(axisMax - (axisSpan * index) / (rowCount - 1))
  );
  const chart = {
    width: chartWidth,
    height: compact ? 180 : 240,
    left: Math.min(chartWidth - 60, Math.max(58, Math.max(...tickLabels.map(label => label.length)) * 6.5 + 28)),
    right: 10,
    top: 12,
    bottom: 44,
  };
  const plotWidth = chart.width - chart.left - chart.right;
  const plotHeight = chart.height - chart.top - chart.bottom;
  const axisLabel = timeSeriesAxisLabel(unit, sensorName);
  const x = (time: number) => chart.left + ((time - minTime) / (maxTime - minTime || 1)) * plotWidth;
  const y = (value: number) => chart.top + ((axisMax - value) / axisSpan) * plotHeight;
  const colors = ['#73bf69', '#5798e5', '#f2cc0c', '#ff9830', '#b877d9', '#56d2d2'];
  const thresholdBands = (options.thresholdStyle === 'lines' ? [] : drawnThresholds).map((threshold, index) => ({
    from: index === 0 ? axisMin : threshold.value,
    to: drawnThresholds[index + 1]?.value ?? axisMax,
    tone: threshold.tone,
  })).filter(band => band.to > band.from);
  const thresholdLines = options.thresholdStyle === 'bands' ? [] : drawnThresholds;
  const thresholdTones = [...new Set(drawnThresholds.map(threshold => threshold.tone))];
  const seriesColor = (name: string, index: number) => {
    if (options.colorMode === 'single') {
      return options.color;
    }
    if (options.colorMode === 'thresholds') {
      return toneColor(sensorThresholdTone(series.get(name)?.at(-1)?.value, sortedThresholds) ?? 'neutral');
    }
    return colors[index % colors.length];
  };
  const canSelectRange = maxTime - minTime >= 1_000;
  const formatTime = (time: number) => new Date(time).toLocaleString(undefined,
    chart.width < 480
      ? maxTime - minTime >= 24 * 60 * 60 * 1000
        ? { month: 'short', day: 'numeric' }
        : maxTime - minTime < 2 * 60 * 1000
          ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
          : { hour: '2-digit', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
  );
  const pointerPosition = (event: React.PointerEvent<SVGSVGElement>) => {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) {
      return undefined;
    }
    const point = event.currentTarget.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const localPoint = point.matrixTransform(matrix.inverse());
    return {
      x: Math.max(chart.left, Math.min(chart.width - chart.right, localPoint.x)),
      y: localPoint.y,
    };
  };
  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!canSelectRange) {
      return;
    }
    const position = pointerPosition(event);
    if (!position || position.y < chart.top || position.y > chart.height - chart.bottom) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = position.x;
    setHover(null);
    setSelection({ start: position.x, end: position.x });
  };
  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const position = pointerPosition(event);
    if (!position) {
      return;
    }
    if (dragStart.current !== null) {
      setSelection({ start: dragStart.current, end: position.x });
      return;
    }
    if (position.y < chart.top || position.y > chart.height - chart.bottom) {
      setHover(null);
      return;
    }
    const time = minTime + ((position.x - chart.left) / plotWidth) * (maxTime - minTime);
    const nearest = nearestSeriesPoint(series, time, position.x, position.y, x, y);
    setHover(nearest ? { ...nearest, x: event.clientX, y: event.clientY } : null);
  };
  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    const start = dragStart.current;
    dragStart.current = null;
    setSelection(null);
    setHover(null);
    if (start === null) {
      return;
    }
    const position = pointerPosition(event);
    if (!position || Math.abs(position.x - start) < 8) {
      return;
    }
    const from = Math.min(start, position.x);
    const to = Math.max(start, position.x);
    onTimeRangeSelect(
      minTime + ((from - chart.left) / plotWidth) * (maxTime - minTime),
      minTime + ((to - chart.left) / plotWidth) * (maxTime - minTime)
    );
  };
  const clearPointerSelection = () => {
    dragStart.current = null;
    setSelection(null);
    setHover(null);
  };
  const selectionStart = selection ? Math.min(selection.start, selection.end) : 0;
  const selectionWidth = selection ? Math.abs(selection.end - selection.start) : 0;

  return <div ref={chartRef} className={`sb-chart-wrap ${compact ? 'sb-chart-compact' : ''} ${options.showGrid ? '' : 'sb-chart-no-grid'}`} style={{
    '--sb-chart-text': theme.colors.text.primary,
    '--sb-chart-grid': theme.colors.border.medium,
  } as React.CSSProperties}>
    <ChartMenu title={menuTitle} options={options} defaultThresholds={defaultThresholds ?? []} defaultUnit={defaultUnit}
      defaultShowLegend={!compact || defaultShowLegend} onChange={updateOptions} onReset={resetOptions} />
    <svg
      className="sb-chart sb-chart-interactive"
      viewBox={`0 0 ${chart.width} ${chart.height}`}
      role="img"
      aria-label={`Time series chart, ${axisLabel}${unit ? '' : ', unit unknown'}. Drag across the plot to update the dashboard time range.`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={clearPointerSelection}
      onPointerLeave={() => { if (dragStart.current === null) { setHover(null); } }}
    >
      {thresholdBands.map((band, index) => (
        <rect
          key={`band-${index}`}
          x={chart.left}
          y={y(band.to)}
          width={plotWidth}
          height={Math.max(0, y(band.from) - y(band.to))}
          fill={toneColor(band.tone)}
          fillOpacity="0.11"
          className="sb-chart-threshold-band"
        />
      ))}
      {tickLabels.map((label, index) => {
        const gridY = chart.top + (plotHeight * index) / (rowCount - 1);
        return <g key={index}>
          <line x1={chart.left} y1={gridY} x2={chart.width - chart.right} y2={gridY} className="sb-chart-grid" />
          <text x={chart.left - 6} y={gridY + 4} textAnchor="end" className="sb-chart-label">{label}</text>
        </g>;
      })}
      {[0, 0.5, 1].map(fraction => <line key={fraction}
        x1={chart.left + plotWidth * fraction} y1={chart.top}
        x2={chart.left + plotWidth * fraction} y2={chart.height - chart.bottom} className="sb-chart-grid" />)}
      <line x1={chart.left} y1={chart.top} x2={chart.left} y2={chart.height - chart.bottom} className="sb-chart-axis" />
      <line x1={chart.left} y1={chart.height - chart.bottom} x2={chart.width - chart.right} y2={chart.height - chart.bottom} className="sb-chart-axis" />
      {thresholdLines.map(threshold => (
        <line
          key={threshold.value}
          x1={chart.left}
          y1={y(threshold.value)}
          x2={chart.width - chart.right}
          y2={y(threshold.value)}
          stroke={toneColor(threshold.tone)}
          strokeDasharray="4 3"
          strokeWidth="1.5"
        />
      ))}
      {minTime === maxTime
        ? <text x={chart.left + plotWidth / 2} y={chart.height - 25} textAnchor="middle" className="sb-chart-label">{formatTime(minTime)}</text>
        : <>
          <text x={chart.left} y={chart.height - 25} className="sb-chart-label">{formatTime(minTime)}</text>
          {plotWidth >= 300 && <text x={chart.left + plotWidth / 2} y={chart.height - 25} textAnchor="middle" className="sb-chart-label">{formatTime((minTime + maxTime) / 2)}</text>}
          <text x={chart.width - chart.right} y={chart.height - 25} textAnchor="end" className="sb-chart-label">{formatTime(maxTime)}</text>
        </>}
      <text x={(chart.left + chart.width - chart.right) / 2} y={chart.height - 7} textAnchor="middle" className="sb-chart-axis-label">Time</text>
      <text
        x={10}
        y={chart.top + plotHeight / 2}
        textAnchor="middle"
        transform={`rotate(-90 10 ${chart.top + plotHeight / 2})`}
        className="sb-chart-axis-label"
        textLength={axisLabel.length * 6.5 > plotHeight ? plotHeight : undefined}
        lengthAdjust="spacingAndGlyphs"
      >
        {axisLabel}
      </text>
      <ChartSeries series={series} minTime={minTime} maxTime={maxTime} axisMax={axisMax} axisSpan={axisSpan}
        left={chart.left} top={chart.top} bottom={chart.height - chart.bottom} plotWidth={plotWidth} plotHeight={plotHeight}
        colorMode={options.colorMode} singleColor={options.color} thresholds={sortedThresholds}
        lineWidth={options.lineWidth} fillOpacity={options.fillOpacity} showPoints={options.showPoints} />
      {hover && !selection && <>
        <line x1={x(hover.point.time)} x2={x(hover.point.time)} y1={chart.top} y2={chart.height - chart.bottom}
          className="sb-chart-hover-line" />
        <circle cx={x(hover.point.time)} cy={y(hover.point.value)} r="4" className="sb-chart-hover-point" />
      </>}
      {selection && selectionWidth >= 1 && <rect
        x={selectionStart}
        y={chart.top}
        width={selectionWidth}
        height={plotHeight}
        className="sb-chart-selection"
      />}
    </svg>
    {options.showSummary && <div className="sb-chart-summary" aria-label="Time series summary">
      {[
        ['Min', minValue],
        ['Max', maxValue],
        ['Mean', meanValue],
      ].map(([label, value]) => <div key={label}>
        <span>{label}</span>
        <strong>{formatValue(Number(value))}{unit ? ` ${unit}` : ''}</strong>
      </div>)}
    </div>}
    {thresholdTones.length > 0 && <div className="sb-threshold-key">
      {thresholdTones.map(tone => <span key={tone}>
        <i className={`sb-threshold-swatch sb-threshold-${tone}`} />
        {tone}
      </span>)}
    </div>}
    {legendVisible && <div className="sb-chart-legend sb-chart-legend-table" role="region" aria-label="Chart series" tabIndex={0}>
      <table>
        <thead>
          <tr><th>Name</th><th>Min</th><th>Mean</th><th>Max</th><th>Last</th></tr>
        </thead>
        <tbody>
          {[...series.entries()].map(([name, seriesPoints], index) => {
            const values = seriesPoints.map(point => point.value);
            const sum = values.reduce((total, value) => total + value, 0);
            const format = (value: number | undefined) =>
              value === undefined ? '—' : `${formatValue(value)}${unit ? ` ${unit}` : ''}`;
            return <tr key={name}>
              <td title={name}><i style={{ backgroundColor: seriesColor(name, index) }} />{name}</td>
              <td>{format(values.length ? Math.min(...values) : undefined)}</td>
              <td>{format(values.length ? sum / values.length : undefined)}</td>
              <td>{format(values.length ? Math.max(...values) : undefined)}</td>
              <td>{format(values.at(-1))}</td>
            </tr>;
          })}
        </tbody>
      </table>
      {hiddenSeries > 0 && <span>+{hiddenSeries} more series not drawn (showing the first {MAX_CHART_SERIES})</span>}
    </div>}
    {hover && !selection && <ChartTooltip x={hover.x} y={hover.y} title={hover.metric}
      value={`${new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 }).format(hover.point.value)}${unit ? ` ${unit}` : ''}`}
      time={hover.point.time} timeLabel="Nearest bucket"
      color={seriesColor(hover.metric, [...series.keys()].indexOf(hover.metric))} />}
  </div>;
}

const ChartSeries = React.memo(function ChartSeries({ series, minTime, maxTime, axisMax, axisSpan, left, top, bottom, plotWidth, plotHeight,
  colorMode, singleColor, thresholds, lineWidth, fillOpacity, showPoints }: {
  series: ReadonlyMap<string, readonly ChartPoint[]>;
  minTime: number;
  maxTime: number;
  axisMax: number;
  axisSpan: number;
  left: number;
  top: number;
  bottom: number;
  plotWidth: number;
  plotHeight: number;
  colorMode: 'palette' | 'single' | 'thresholds';
  singleColor: string;
  thresholds: SensorThreshold[];
  lineWidth: number;
  fillOpacity: number;
  showPoints: boolean;
}) {
  const x = (time: number) => left + ((time - minTime) / (maxTime - minTime || 1)) * plotWidth;
  const y = (value: number) => top + ((axisMax - value) / axisSpan) * plotHeight;
  const colors = ['#73bf69', '#5798e5', '#f2cc0c', '#ff9830', '#b877d9', '#56d2d2'];
  const thresholdColor = (value: number) => toneColor(sensorThresholdTone(value, thresholds) ?? 'neutral');
  return <>{[...series.entries()].map(([name, values], index) => {
    const color = colorMode === 'single' ? singleColor
      : colorMode === 'thresholds' ? thresholdColor(values[values.length - 1].value)
        : colors[index % colors.length];
    const coordinates = values.map(point => `${x(point.time)},${y(point.value)}`).join(' ');
    return <g key={name}>
      {values.length > 1 && fillOpacity > 0 && <polygon
        points={`${x(values[0].time)},${bottom} ${coordinates} ${x(values[values.length - 1].time)},${bottom}`}
        fill={color} fillOpacity={fillOpacity}
      />}
      {colorMode === 'thresholds' && values.length > 1
        ? values.slice(1).map((point, position) => <line key={position}
          x1={x(values[position].time)} y1={y(values[position].value)} x2={x(point.time)} y2={y(point.value)}
          stroke={thresholdColor((point.value + values[position].value) / 2)} strokeWidth={lineWidth} strokeLinecap="round" />)
        : <polyline points={coordinates} fill="none" stroke={color} strokeWidth={lineWidth} strokeLinejoin="round" strokeLinecap="round" />}
      {(showPoints || values.length === 1) && values.map((point, position) => <circle key={position}
        cx={x(point.time)} cy={y(point.value)} r={values.length === 1 ? 3 : lineWidth + 1}
        fill={colorMode === 'thresholds' ? thresholdColor(point.value) : color} />)}
    </g>;
  })}</>;
});

function StateTimeline({ rows, from, to, onTimeRangeSelect }: {
  rows: QueryRow[];
  from: number;
  to: number;
  onTimeRangeSelect: (startTime: number, endTime: number) => void;
}) {
  const tooltipColors = useTooltipColors();
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [hover, setHover] = useChartHover<{ code: number; fraction: number; time: number; x: number; y: number }>();
  const drag = useRef<{ start: number; left: number; width: number; from: number; to: number } | null>(null);
  const transitions: StateTransition[] = [];
  let invalid = 0;
  for (const row of rows) {
    const time = timestampValue(row.time);
    const code = numericValue(row.code);
    if (time === undefined || !Number.isFinite(time) || code === undefined || !Number.isSafeInteger(code)) {
      invalid++;
      continue;
    }
    transitions.push({
      code, time,
      name: typeof row.metric === 'string' && row.metric.trim() ? row.metric : `Sensor ${code}`,
      state: typeof row.state === 'string' && row.state.trim() ? row.state.trim() : 'Unknown state',
      severity: numericValue(row.severity),
    });
  }
  const timeline = stateTimelineRows(transitions, from, to);
  const span = to - from;
  if (!Number.isFinite(span) || span <= 0) {
    return <Alert title="State timeline" severity="error">The selected time range is invalid.</Alert>;
  }
  const multipleDays = new Date(from).toDateString() !== new Date(to).toDateString();
  const tickLabel = (time: number) => multipleDays
    ? new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const movePointer = (event: React.PointerEvent<HTMLDivElement>, row: StateTimelineRow) => {
    if (drag.current) {
      const { start, left, width } = drag.current;
      setSelection({ start, end: timelineFraction(event.clientX, left, width) });
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = timelineFraction(event.clientX, rect.left, rect.width);
    setHover({ code: row.code, fraction, time: from + fraction * span, x: event.clientX, y: event.clientY });
  };
  const startSelection = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = timelineFraction(event.clientX, rect.left, rect.width);
    drag.current = { start, left: rect.left, width: rect.width, from, to };
    setHover(null);
    setSelection({ start, end: start });
  };
  const finishSelection = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    drag.current = null;
    setSelection(null);
    if (!current) {
      return;
    }
    const end = timelineFraction(event.clientX, current.left, current.width);
    if (Math.abs(end - current.start) * current.width >= 8) {
      onTimeRangeSelect(
        current.from + current.start * (current.to - current.from),
        current.from + end * (current.to - current.from)
      );
    }
  };
  const cancelSelection = () => {
    drag.current = null;
    setSelection(null);
  };
  const hoveredRow = hover ? timeline.find(row => row.code === hover.code) : undefined;
  const hoveredState = hover && hoveredRow ? stateAtTime(hoveredRow, hover.time) : undefined;
  return <>
    {invalid > 0 && <Alert title="State timeline data" severity="warning">
      {invalid.toLocaleString()} transitions could not be displayed because their sensor code or time is invalid.
    </Alert>}
    {timeline.length === 0 ? <div className="sb-no-data">No state changes in the selected time range.</div>
      : <div className="sb-state-timeline-scroll" role="region" aria-label="Sensor state timeline"
          tabIndex={0} onScroll={() => setHover(null)}>
        <div className="sb-state-timeline">
          {timeline.map(row => <div className="sb-state-timeline-row" key={row.code}>
            <div className="sb-state-timeline-name" title={`${row.name} [${row.code}]`}>{row.name}</div>
            <div className="sb-state-timeline-track" onPointerDown={startSelection}
              onPointerMove={event => movePointer(event, row)} onPointerUp={finishSelection}
              onPointerCancel={cancelSelection} onLostPointerCapture={cancelSelection}
              onPointerLeave={() => { if (!drag.current) { setHover(null); } }}>
              {row.segments.map((segment, index) => {
                const severity = equipmentSeverity(segment.severity);
                const label = `${segment.state} · ${severity.label}`;
                const title = `${row.name} [${row.code}]: ${label} · ${new Date(segment.start).toLocaleString()} – ${new Date(segment.end).toLocaleString()}`;
                return <div key={index} className="sb-state-timeline-segment" tabIndex={0} aria-label={title}
                  style={{
                    left: `min(${((segment.start - from) / span) * 100}%, calc(100% - 2px))`,
                    width: `max(2px, ${((segment.end - segment.start) / span) * 100}%)`,
                    backgroundColor: segment.severity === 2 ? '#783cd8' : severity.color,
                    color: segment.severity === 2 ? '#fff' : undefined,
                  }}><span>{label}</span></div>;
              })}
              {selection && <div className="sb-state-timeline-selection" style={{
                left: `${Math.min(selection.start, selection.end) * 100}%`,
                width: `${Math.abs(selection.end - selection.start) * 100}%`,
              }} />}
              {hover?.code === row.code && !selection
                && <div className="sb-state-timeline-crosshair" style={{ left: `${hover.fraction * 100}%` }} />}
            </div>
          </div>)}
          <div className="sb-state-timeline-axis">
            <div />
            <div>{Array.from({ length: 5 }, (_, index) =>
              <span key={index}>{tickLabel(from + span * index / 4)}</span>)}</div>
          </div>
        </div>
      </div>}
    {hover && hoveredRow && !selection && createPortal(
      <div className="sb-state-timeline-tooltip" role="tooltip" style={{
        ...tooltipColors,
        left: Math.max(8, Math.min(hover.x + 14, window.innerWidth - 240)),
        top: Math.max(8, Math.min(hover.y + 14, window.innerHeight - 110)),
      }}>
        <strong>{hoveredRow.name}</strong>
        <span>{hoveredState ? `${hoveredState.state} · ${equipmentSeverity(hoveredState.severity).label}` : 'No recorded state'}</span>
        <time>{new Date(hover.time).toLocaleString()}</time>
      </div>, document.body)}
  </>;
}
