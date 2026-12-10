import type { KeyValue } from '@grafana/data';

export type SiteGroup = { group_id: string; group_name: string };
export type Site = {
  serial_no: string;
  site_name: string;
  ip_address: string;
  group_id: string;
  latitude: number | null;
  longitude: number | null;
};
export type SiteSelection =
  | { kind: 'all'; id: 'all' }
  | { kind: 'group'; id: string }
  | { kind: 'site'; id: string };
export type QueryRow = Record<string, unknown>;
export type AlarmSeverity = 'critical' | 'major' | 'minor' | 'warning' | 'info';
export type AlarmSeverityCounts = Record<AlarmSeverity, number>;
export type SensorVisualization = 'gauge' | 'stat' | 'status' | 'timeseries' | 'timeline';
export type SensorPanelCategory = 'fuel' | 'door' | 'generator' | 'battery' | 'electrical' | 'environmental' | 'status' | 'general';
export type SensorStateMapping = {
  value: number;
  label: string;
  tone: 'good' | 'critical' | 'warning' | 'neutral';
};
export type SensorThreshold = {
  value: number;
  tone: 'good' | 'critical' | 'warning' | 'neutral';
};
export type SensorPanelDefinition = {
  category: SensorPanelCategory;
  title: string;
  visualization: SensorVisualization;
  displayUnit: string | null;
  valueScale: number;
  valueOffset: number;
  latestValueLabel: string;
  showTrend: boolean;
  preferTimeSeries?: boolean;
  gaugeRange?: { min: number; max: number };
  thresholds?: SensorThreshold[];
  stateMappings?: SensorStateMapping[];
};
export type SensorDefinition = {
  code: number;
  name: string;
  unit: string | null;
  sensorType: string | null;
  configuredSites: number;
  metadataMissing: boolean;
  metadataConflict: boolean;
  inactiveMetadataName?: string | null;
  inactiveMetadataNameVariants?: number;
  identityUnverified?: boolean;
  liveCatalogMismatch?: boolean;
  catalogConflictFields: string[];
  panel: SensorPanelDefinition;
};
export type SiteHealth = Site & {
  city: string | null;
  lastReadingAt: string | null;
  activeAlarmCount: number;
  criticalAlarmCount: number;
  highestAlarmSeverity: number | null;
  status: 'online' | 'offline' | 'stale' | 'missing';
};
export type DashboardSummary = {
  siteCount: number;
  onlineSites: number;
  offlineSites: number;
  staleSites: number;
  missingSites: number;
  activeAlarms: number;
};
export type DashboardQueryResults = {
  sensors: SensorDefinition[];
  equipmentStatus: QueryRow[];
  activeAlarms: QueryRow[];
  siteHealth: SiteHealth[];
  summary: DashboardSummary;
  alarmSeverityCounts: AlarmSeverityCounts;
};
export type SensorPanelResults = {
  snapshots: QueryRow[];
  trends: QueryRow[];
};
export type MultiSitePanelResults = {
  current: QueryRow[];
  trends: QueryRow[];
  equipment: QueryRow[];
  fuelEvents: QueryRow[];
};
export type SiteAlarmResults = { counts: AlarmSeverityCounts; alarms: QueryRow[] };
export type SiteBossPluginSettings = KeyValue & {
  datasourceUid?: string;
  enableDashboardLoader?: boolean;
};
