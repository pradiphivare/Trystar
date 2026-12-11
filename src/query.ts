import { getBackendSrv } from '@grafana/runtime';
import type { TimeRange } from '@grafana/data';
import { lastValueFrom } from 'rxjs';
import { isCatalogSensorCode, withSensorPanelDefinition } from './panel-definitions';
import { EQUIPMENT_STATUS_CODES } from './equipment-status';
import { sensorCodeBatches } from './sensor-query-batches';
import type {
  AlarmSeverityCounts,
  DashboardQueryResults,
  DashboardSummary,
  MultiSitePanelResults,
  QueryRow,
  SensorDefinition,
  SensorPanelResults,
  SiteHealth,
  SiteAlarmResults,
  SiteSelection,
} from './types';

export const POSTGRES_DATASOURCE_TYPE = 'grafana-postgresql-datasource';

export const SQL = {
  groups: `SELECT name AS __text, id::text AS __value
FROM "Groups"
WHERE type = 'site'
ORDER BY name`,
  sites: `SELECT
  "serialNo" AS serial_no,
  COALESCE(NULLIF(ip, ''), NULLIF(name, ''), "serialNo") AS ip_address,
  name AS site_name,
  "parentId"::text AS group_id,
  latitude,
  longitude
FROM "Sites"
WHERE deleted = false
  AND "parentId" IS NOT NULL
ORDER BY ip_address`,
};

type QueryFormat = 'table' | 'time_series';

interface SqlQuery {
  rawSql: string;
  format: QueryFormat;
}

interface QueryFrame {
  schema?: { fields?: Array<{ name?: string }> };
  data?: { values?: unknown[][] };
}

interface QueryResult {
  error?: unknown;
  frames?: QueryFrame[];
}

interface RunOptions {
  cacheTtlMs?: number;
  forceRefresh?: boolean;
}

export type QueryRowsByRefId = Record<string, QueryRow[]>;

const responseCache = new Map<string, { expiresAt: number; value: unknown }>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const MAX_CACHE_ENTRIES = 40;
// Hard ceiling on rows converted into objects per query, to avoid exhausting browser memory.
const MAX_RESULT_ROWS = 200_000;
const STATE_TIMELINE_CODES = [
  112, 113, 146, 147, 142, 144, 152, 153, 154, 155, 156, 157,
  143, 149, 150, 189, 190, 191, 200, 201, 202, 222, 224, 226, 227, 228, 230, 231,
  158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169,
  170, 171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181,
  182, 183, 188, 192, 193, 194, 195, 197, 199, 204, 205, 208,
  209, 210, 211, 212, 213, 221, 223, 233, 235, 236, 237, 238,
  239, 240, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250,
  251, 252, 253, 254, 255, 256, 257, 258, 259, 260, 261, 262,
  263, 264, 265, 266, 325,
];

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function selectedSitesCte(selection: SiteSelection, includeCity = false): string {
  const city = includeCity ? `, NULLIF(BTRIM(to_jsonb(st)->>'city'), '') AS city` : '';
  if (selection.kind === 'group') {
    return `WITH RECURSIVE selected_group_ids(id) AS (
  SELECT id FROM "Groups" WHERE id::text = ${sqlLiteral(selection.id)}
  UNION
  SELECT child.id
  FROM "Groups" child
  JOIN selected_group_ids parent ON child."parentId" = parent.id
  WHERE child.type = 'site'
),
selected_sites AS (
  SELECT st."serialNo", st.ip, st.name, st."parentId", st.latitude, st.longitude${city}
  FROM "Sites" st
  WHERE st.deleted = false
    AND st."parentId" IN (SELECT id FROM selected_group_ids)
)`;
  }

  const siteScope = selection.kind === 'site'
    ? `st."serialNo"::text = ${sqlLiteral(selection.id)}`
    : 'TRUE';
  return `WITH selected_sites AS (
  SELECT st."serialNo", st.ip, st.name, st."parentId", st.latitude, st.longitude${city}
  FROM "Sites" st
  WHERE st.deleted = false
    AND ${siteScope}
)`;
}

export function buildDashboardQueries(selection: SiteSelection): {
  discovery: SqlQuery;
  siteHealth: SqlQuery;
  alarmSeverity: SqlQuery;
} {
  const cte = selectedSitesCte(selection);
  return {
    discovery: {
      format: 'table',
      rawSql: `${cte},
metadata AS (
  SELECT
    n.sensorcode,
    MIN(NULLIF(BTRIM(n.name), '')) AS sensor_name,
    MIN(NULLIF(BTRIM(n.unit), '')) AS unit,
    MIN(NULLIF(BTRIM(n.sensortype), '')) AS sensor_type,
    COUNT(DISTINCT NULLIF(BTRIM(n.name), '')) AS name_variants,
    COUNT(DISTINCT NULLIF(BTRIM(n.unit), '')) AS unit_variants,
    COUNT(DISTINCT NULLIF(BTRIM(n.sensortype), '')) AS type_variants,
    COUNT(DISTINCT n."serialNo") AS configured_sites
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IS NOT NULL
    AND COALESCE(n.disabled, false) = false
  GROUP BY n.sensorcode
),
inactive_metadata AS (
  SELECT n.sensorcode,
    MIN(NULLIF(BTRIM(n.name), '')) AS sensor_name,
    COUNT(DISTINCT NULLIF(BTRIM(n.name), '')) AS name_variants
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IS NOT NULL
    AND n.disabled = true
  GROUP BY n.sensorcode
),
observed AS (
  SELECT s.sensorcode
  FROM "Sensors" s
  JOIN selected_sites st ON st."serialNo" = s."serialNo"
  WHERE s."timestamp" >= NOW() - INTERVAL '24 hours'
  GROUP BY s.sensorcode
),
sensor_codes AS (
  SELECT sensorcode FROM metadata
  UNION
  SELECT sensorcode FROM observed
  UNION
  SELECT n.sensorcode
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IN (${EQUIPMENT_STATUS_CODES.join(', ')})
    AND EXISTS (
      SELECT 1 FROM "AllowedSensorNames" allowed
      WHERE allowed.sensorcode = n.sensorcode AND allowed.sensortype IN ('c', 'r')
    )
)
SELECT
  codes.sensorcode AS code,
  COALESCE(metadata.sensor_name, 'Sensor ' || codes.sensorcode::text) AS name,
  metadata.unit,
  metadata.sensor_type,
  COALESCE(metadata.configured_sites, 0) AS configured_sites,
  (metadata.sensorcode IS NULL OR metadata.sensor_name IS NULL) AS metadata_missing,
  inactive_metadata.sensor_name AS inactive_metadata_name,
  COALESCE(inactive_metadata.name_variants, 0) AS inactive_metadata_name_variants,
  (
    COALESCE(metadata.name_variants, 0) > 1
    OR COALESCE(metadata.unit_variants, 0) > 1
    OR COALESCE(metadata.type_variants, 0) > 1
  ) AS metadata_conflict
FROM sensor_codes codes
LEFT JOIN metadata ON metadata.sensorcode = codes.sensorcode
LEFT JOIN inactive_metadata ON inactive_metadata.sensorcode = codes.sensorcode
ORDER BY LOWER(COALESCE(metadata.sensor_name, 'Sensor ' || codes.sensorcode::text)), codes.sensorcode`,
    },
    siteHealth: {
      format: 'table',
      rawSql: `${selectedSitesCte(selection, true)},
active_alarms AS (
  SELECT
    a."serialNo",
    COUNT(*) AS active_alarm_count,
    COUNT(*) FILTER (WHERE a.severity = 5) AS critical_alarm_count,
    MAX(a.severity) AS highest_alarm_severity,
    BOOL_OR(a.sensorcode = 99 AND a.severity > 1) AS connectivity_offline
  FROM "AlarmListVw2" a
  JOIN selected_sites st ON st."serialNo" = a."serialNo"
  WHERE a.severity > 1
  GROUP BY a."serialNo"
)
SELECT
  st."serialNo" AS serial_no,
  COALESCE(NULLIF(st.ip, ''), NULLIF(st.name, ''), st."serialNo") AS site_name,
  COALESCE(NULLIF(st.ip, ''), NULLIF(st.name, ''), st."serialNo") AS ip_address,
  st."parentId"::text AS group_id,
  st.latitude,
  st.longitude,
  st.city,
  latest."timestamp" AS last_reading_at,
  COALESCE(alarms.active_alarm_count, 0) AS active_alarm_count,
  COALESCE(alarms.critical_alarm_count, 0) AS critical_alarm_count,
  alarms.highest_alarm_severity,
  CASE
    WHEN COALESCE(alarms.connectivity_offline, false) THEN 'offline'
    WHEN latest."timestamp" IS NULL THEN 'missing'
    WHEN latest."timestamp" < NOW() - INTERVAL '30 minutes' THEN 'stale'
    ELSE 'online'
  END AS status
FROM selected_sites st
LEFT JOIN LATERAL (
  SELECT s."timestamp"
  FROM "Sensors" s
  WHERE s."serialNo" = st."serialNo"
  ORDER BY s."timestamp" DESC
  LIMIT 1
) latest ON TRUE
LEFT JOIN active_alarms alarms ON alarms."serialNo" = st."serialNo"
ORDER BY site_name`,
    },
    alarmSeverity: {
      format: 'table',
      rawSql: `${cte}
SELECT
  COUNT(*) FILTER (WHERE a.severity = 5) AS critical,
  COUNT(*) FILTER (WHERE a.severity = 4) AS major,
  COUNT(*) FILTER (WHERE a.severity = 3) AS minor,
  COUNT(*) FILTER (WHERE a.severity = 2) AS warning,
  COUNT(*) FILTER (WHERE a.severity = 0) AS info
FROM "AlarmListVw2" a
JOIN selected_sites st ON st."serialNo" = a."serialNo"
WHERE a.severity IN (0, 2, 3, 4, 5)`,
    },
  };
}

function timeSeriesInterval(timeRange: TimeRange, multiSite = false): string {
  const durationMs = timeRange.to.valueOf() - timeRange.from.valueOf();
  const hour = 60 * 60 * 1000;
  if (multiSite) {
    // Multi-site trends return one series per site and sensor, so use far coarser
    // buckets (~36-120 points per series) to keep the browser's row count bounded.
    return durationMs <= 6 * hour
      ? '10m'
      : durationMs <= 24 * hour
        ? '30m'
        : durationMs <= 7 * 24 * hour
          ? '3h'
          : durationMs <= 30 * 24 * hour
            ? '12h'
            : '1d';
  }
  return durationMs <= 6 * hour
    ? '1m'
    : durationMs <= 24 * hour
      ? '5m'
      : durationMs <= 7 * 24 * hour
        ? '15m'
        : durationMs <= 30 * 24 * hour
          ? '1h'
          : '6h';
}

function buildMultiSitePanelQueries(selection: SiteSelection, interval: string): {
  current: SqlQuery;
  trends: SqlQuery;
  equipment: SqlQuery;
  fuelEvents: SqlQuery;
} {
  const cte = selectedSitesCte(selection);
  const measured = `metadata AS (
  SELECT n."serialNo", n.sensorcode,
    MIN(BTRIM(n.name)) AS sensor_name,
    COALESCE(LOWER(MIN(NULLIF(BTRIM(n.unit), ''))),
      CASE WHEN LOWER(MIN(BTRIM(n.name))) = 'total power kw' THEN 'kw' END) AS unit
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IS NOT NULL AND COALESCE(n.disabled, false) = false
  GROUP BY n."serialNo", n.sensorcode
  HAVING COUNT(DISTINCT NULLIF(LOWER(BTRIM(n.name)), '')) = 1
    AND COUNT(*) FILTER (WHERE NULLIF(BTRIM(n.name), '') IS NULL) = 0
    AND (
      (COUNT(DISTINCT NULLIF(LOWER(BTRIM(n.unit)), '')) = 1
        AND COUNT(*) FILTER (WHERE NULLIF(BTRIM(n.unit), '') IS NULL) = 0)
      OR (LOWER(MIN(BTRIM(n.name))) = 'total power kw'
        AND COUNT(*) FILTER (WHERE NULLIF(BTRIM(n.unit), '') IS NOT NULL) = 0)
      OR (LOWER(MIN(BTRIM(n.name))) = 'battery voltage')
    )
),
classified AS (
  SELECT m.*,
    CASE
      WHEN LOWER(sensor_name) IN ('diesel level', 'fuel level', 'fuel x')
        AND unit IN ('l', 'liter', 'liters', 'litre', 'litres') THEN 'fuel'
      WHEN LOWER(sensor_name) IN ('diesel level', 'fuel level', 'fuel x')
        AND unit IN ('gal', 'gallon', 'gallons') THEN 'fuel'
      WHEN (LOWER(sensor_name) = 'total power kw' AND unit = 'kw')
        OR (LOWER(sensor_name) LIKE '%watts total (real)' AND unit IN ('w', 'watt', 'watts', 'kw')) THEN 'power'
      WHEN (LOWER(sensor_name) LIKE '%pf total' OR LOWER(sensor_name) = 'total power factor')
        AND unit IN ('pf', 'ratio', '1', 'unitless') THEN 'power-factor'
      WHEN LOWER(sensor_name) ~ '(^| )phase [abc] voltage$' AND unit IN ('v', 'volt', 'volts') THEN 'phase-voltage'
      WHEN LOWER(sensor_name) ~ '(^| )phase [abc] current$' AND unit IN ('a', 'amp', 'amps', 'ampere', 'amperes') THEN 'phase-current'
      WHEN LOWER(sensor_name) LIKE '%wh total' AND unit IN ('wh', 'watt-hour', 'watt hours') THEN 'ac-energy'
      WHEN (LOWER(sensor_name) = 'frequency' OR LOWER(sensor_name) LIKE '% frequency')
        AND unit IN ('hz', 'hertz') THEN 'frequency'
      WHEN LOWER(sensor_name) IN ('run hours', 'runtime', 'generator run hours')
        AND unit IN ('h', 'hr', 'hours', 'hour') THEN 'runtime'
      WHEN LOWER(sensor_name) = 'battery voltage'
        AND (unit IN ('v', 'volt', 'volts') OR unit IS NULL OR unit = '') THEN 'battery-voltage'
      WHEN LOWER(sensor_name) ~ '(^| )temperature( [0-9]+)?$'
        AND unit IN ('c', '°c', 'celsius') THEN 'temperature-c'
      WHEN LOWER(sensor_name) ~ '(^| )temperature( [0-9]+)?$'
        AND unit IN ('f', '°f', 'fahrenheit') THEN 'temperature-f'
      ELSE NULL
    END AS kind,
    CASE
      WHEN unit IN ('w', 'watt', 'watts') THEN 0.001
      WHEN unit IN ('wh', 'watt-hour', 'watt hours') THEN 0.001
      WHEN unit IN ('gal', 'gallon', 'gallons') THEN 3.785411784
      ELSE 1.0
    END AS scale
  FROM metadata m
),
measured AS (
  SELECT *, COUNT(*) OVER (PARTITION BY "serialNo", kind) AS site_kind_count
  FROM classified WHERE kind IS NOT NULL
)`;
  return {
    fuelEvents: {
      format: 'table',
      rawSql: `${cte},
fuel_metadata AS (
  SELECT n."serialNo", n.sensorcode, LOWER(MIN(NULLIF(BTRIM(n.unit), ''))) AS unit
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IN (145,151,232,234)
    AND COALESCE(n.disabled, false) = false
  GROUP BY n."serialNo", n.sensorcode
),
fuel_readings AS (
  SELECT s."serialNo", s.sensorcode, s."timestamp",
    s.value * CASE WHEN fm.unit IN ('gal','gallon','gallons') THEN 3.785411784 ELSE 1 END AS value_l
  FROM "Sensors" s
  JOIN selected_sites st ON st."serialNo" = s."serialNo"
  LEFT JOIN fuel_metadata fm ON fm."serialNo" = s."serialNo" AND fm.sensorcode = s.sensorcode
  WHERE s."timestamp" >= NOW() - INTERVAL '24 hours' AND s."timestamp" <= NOW()
    AND (s.sensorcode = 145 OR fm.sensorcode IS NOT NULL)
    AND s.sensorcode IN (145,151,232,234)
),
events AS (
  SELECT "serialNo", sensorcode, "timestamp", value_l,
    LAG(value_l) OVER (PARTITION BY "serialNo", sensorcode ORDER BY "timestamp") AS before_l
  FROM fuel_readings
),
changes AS (
  SELECT "serialNo", sensorcode, "timestamp", before_l, value_l, value_l - before_l AS change_l
  FROM events
  WHERE before_l IS NOT NULL
    AND ABS(value_l - before_l) > 50
)
SELECT st.ip AS site,
  c.sensorcode,
  c."timestamp" AS time,
  ROUND(c.before_l::numeric, 2) AS before_l,
  ROUND(c.value_l::numeric, 2) AS after_l,
  ROUND(c.change_l::numeric, 2) AS change_l,
  CASE WHEN c.change_l > 0 THEN 'Refill' ELSE 'Sudden decrease' END AS event
FROM changes c
JOIN "Sites" st ON st."serialNo" = c."serialNo"
ORDER BY c."timestamp" DESC
LIMIT 100`,
    },
    equipment: {
      format: 'table',
      rawSql: `${cte},
configured AS (
  SELECT n."serialNo", n.sensorcode,
    MIN(NULLIF(BTRIM(n.name), '')) AS sensor_name,
    MIN(NULLIF(BTRIM(n.unit), '')) AS unit,
    COUNT(DISTINCT NULLIF(LOWER(BTRIM(n.name)), '')) > 1
      OR COUNT(DISTINCT NULLIF(LOWER(BTRIM(n.unit)), '')) > 1 AS metadata_conflict,
    BOOL_OR(LOWER(BTRIM(n.name)) IN ('diesel level', 'fuel level', 'fuel x')) AS is_fuel,
    BOOL_OR(LOWER(BTRIM(n.name)) IN ('generator status', 'generator on/off', 'generator')) AS is_generator,
    BOOL_OR(LOWER(BTRIM(n.name)) IN ('power source', 'active power source', 'power supply source')) AS is_source,
    BOOL_OR(LOWER(BTRIM(n.name)) IN ('ac power', 'ac power fail', 'battery')) AS is_power_status,
    BOOL_OR(LOWER(BTRIM(n.name)) = 'gen frequency') AS is_frequency,
    BOOL_OR(LOWER(BTRIM(n.name)) = 'total power kw'
      OR LOWER(BTRIM(n.name)) LIKE '%watts total (real)') AS is_power
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IS NOT NULL AND COALESCE(n.disabled, false) = false
  GROUP BY n."serialNo", n.sensorcode
)
SELECT n."serialNo" AS serial_no, n.sensorcode AS code, n.sensor_name,
  CASE WHEN n.is_fuel THEN 'fuel' WHEN n.is_generator OR n.is_frequency THEN 'generator'
    WHEN n.is_source THEN 'power-source' WHEN n.is_power_status THEN 'power-status' ELSE 'power' END AS metric,
  (n.is_generator OR n.is_source OR n.is_power_status) AS is_state, n.metadata_conflict, n.unit,
  reading.value, reading."timestamp" AS reading_time,
  alarm.state, alarm.severity, alarm."timestamp" AS state_time
FROM configured n
LEFT JOIN LATERAL (
  SELECT s.value, s."timestamp" FROM "Sensors" s
  WHERE s."serialNo" = n."serialNo" AND s.sensorcode = n.sensorcode
    AND s."timestamp" >= NOW() - INTERVAL '20 minutes'
    AND s."timestamp" <= NOW()
  ORDER BY s."timestamp" DESC LIMIT 1
) reading ON NOT (n.is_generator OR n.is_source OR n.is_power_status)
LEFT JOIN LATERAL (
  SELECT events.state, events.severity, events."timestamp"
  FROM (
    (SELECT a.state, a.severity, a."timestamp", 0 AS source_order
     FROM "Alarms" a WHERE a."serialNo" = n."serialNo" AND a.sensorcode = n.sensorcode
     ORDER BY a."timestamp" DESC NULLS LAST LIMIT 1)
    UNION ALL
    (SELECT c.state, c.severity, c."timestamp", 1 AS source_order
     FROM "ClearedAlarms" c WHERE c."serialNo" = n."serialNo" AND c.sensorcode = n.sensorcode
     ORDER BY c."timestamp" DESC NULLS LAST LIMIT 1)
  ) events
  ORDER BY events."timestamp" DESC NULLS LAST, events.source_order
  LIMIT 1
) alarm ON n.is_generator OR n.is_source OR n.is_power_status
WHERE n.is_fuel OR n.is_generator OR n.is_frequency OR n.is_power OR n.is_source OR n.is_power_status
ORDER BY n."serialNo", n.sensor_name`,
    },
    current: {
      format: 'table',
      rawSql: `${cte},
${measured},
latest AS (
  SELECT DISTINCT ON (s."serialNo", s.sensorcode)
    s."serialNo", m.kind, s.value * m.scale AS value
  FROM "Sensors" s
  JOIN measured m ON m."serialNo" = s."serialNo" AND m.sensorcode = s.sensorcode
  WHERE m.kind IN ('fuel', 'power-factor') AND m.site_kind_count = 1
    AND s."timestamp" <= NOW()
    AND (
      (m.kind = 'power-factor' AND s."timestamp" >= NOW() - INTERVAL '3 hours')
      OR (m.kind <> 'power-factor' AND s."timestamp" >= NOW() - INTERVAL '20 minutes')
    )
  ORDER BY s."serialNo", s.sensorcode, s."timestamp" DESC
)
SELECT
  SUM(value) FILTER (WHERE kind = 'fuel') AS fuel_total_l,
  AVG(value) FILTER (WHERE kind = 'fuel') AS fuel_average_l,
  AVG(value) FILTER (WHERE kind = 'power-factor' AND value BETWEEN 0 AND 1) AS average_power_factor
FROM latest`,
    },
    trends: {
      format: 'table',
      rawSql: `${cte},
${measured},
per_site AS (
  SELECT
    s."serialNo", m.sensorcode, m.sensor_name, m.kind, m.site_kind_count,
    $__timeGroupAlias(s."timestamp", '${interval}'),
    AVG(s.value * m.scale) AS value
  FROM "Sensors" s
  JOIN measured m ON m."serialNo" = s."serialNo" AND m.sensorcode = s.sensorcode
  WHERE $__timeFilter(s."timestamp")
    AND (m.kind <> 'power-factor' OR s.value BETWEEN 0 AND 1)
  GROUP BY s."serialNo", m.sensorcode, m.sensor_name, m.kind, m.site_kind_count, 6
),
power_sensors AS (
  SELECT "serialNo", COUNT(DISTINCT sensorcode) AS sensor_count
  FROM per_site WHERE kind = 'power' AND value IS NOT NULL
  GROUP BY "serialNo"
),
totals AS (
  SELECT p."time", p.kind, SUM(p.value) AS value
  FROM per_site p
  LEFT JOIN power_sensors ps ON ps."serialNo" = p."serialNo"
  WHERE (p.kind = 'fuel' AND p.site_kind_count = 1)
    OR (p.kind = 'power' AND ps.sensor_count = 1)
  GROUP BY p."time", p.kind
)
SELECT
  "time",
  CASE
    WHEN kind = 'fuel' THEN 'Total Fuel Level (L)'
    WHEN kind = 'ac-energy' THEN 'AC Energy (kWh)'
    ELSE 'Total Power Draw (kW)'
  END AS metric,
  value, NULL::text AS serial_no, kind, NULL::text AS sensor_code
FROM totals
UNION ALL
SELECT
  per_site."time",
  COALESCE(NULLIF(st.ip, ''), NULLIF(st.name, ''), st."serialNo"::text)
    || ' (' || st."serialNo"::text || ') · ' || per_site.sensor_name || ' [' || per_site.sensorcode::text || ']' AS metric,
  per_site.value, per_site."serialNo"::text AS serial_no, per_site.kind, per_site.sensorcode::text AS sensor_code
FROM per_site
JOIN selected_sites st ON st."serialNo" = per_site."serialNo"
WHERE per_site.kind <> 'fuel'
ORDER BY "time", metric`,
    },
  };
}

function buildEquipmentStatusQuery(selection: SiteSelection): SqlQuery {
  return {
    format: 'table',
    rawSql: `${selectedSitesCte(selection)},
configured AS (
  SELECT DISTINCT ON (n."serialNo", n.sensorcode)
    n."serialNo", n.sensorcode, n.name, COALESCE(n.disabled, false) AS disabled
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IN (${EQUIPMENT_STATUS_CODES.join(', ')})
    AND EXISTS (
      SELECT 1 FROM "AllowedSensorNames" allowed
      WHERE allowed.sensorcode = n.sensorcode AND allowed.sensortype IN ('c', 'r')
    )
  ORDER BY n."serialNo", n.sensorcode, COALESCE(n.disabled, false), n.name
)
SELECT n.sensorcode AS code, n.name, n.disabled,
  CASE WHEN latest.source_order IS NULL THEN 'Normal'
    ELSE COALESCE(NULLIF(BTRIM(latest.state), ''), 'Unknown') END AS state,
  CASE WHEN latest.source_order IS NULL THEN 1 ELSE latest.severity END AS severity,
  latest."timestamp" AS since
FROM configured n
LEFT JOIN LATERAL (
  SELECT events.state, events.severity, events."timestamp", events.source_order
  FROM (
    (SELECT a.state, a.severity, a."timestamp", 0 AS source_order
     FROM "Alarms" a WHERE a."serialNo" = n."serialNo" AND a.sensorcode = n.sensorcode
     ORDER BY a."timestamp" DESC NULLS LAST LIMIT 1)
    UNION ALL
    (SELECT c.state, c.severity, c."timestamp", 1 AS source_order
     FROM "ClearedAlarms" c WHERE c."serialNo" = n."serialNo" AND c.sensorcode = n.sensorcode
     ORDER BY c."timestamp" DESC NULLS LAST LIMIT 1)
  ) events
  ORDER BY events."timestamp" DESC NULLS LAST, events.source_order
  LIMIT 1
) latest ON true
ORDER BY COALESCE(latest.severity, 1) DESC, n.name`,
  };
}

function buildSensorPanelQueries(selection: SiteSelection, sensorCodes: number[], interval: string): {
  snapshot: SqlQuery;
  trends: SqlQuery;
} {
  const cte = selectedSitesCte(selection);
  const codeList = sensorCodes.join(', ');
  const selectedCodes = `s.sensorcode IN (${codeList})`;
  const selectedMetadata = `n.sensorcode IN (${codeList})`;
  const metadataCte = `metadata AS (
  SELECT n."serialNo", n.sensorcode,
    MIN(NULLIF(BTRIM(n.name), '')) AS sensor_name,
    MIN(NULLIF(BTRIM(n.unit), '')) AS unit
  FROM "SensorNames" n
  JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE ${selectedMetadata}
    AND COALESCE(n.disabled, false) = false
  GROUP BY n."serialNo", n.sensorcode
)`;

  return {
    snapshot: {
      format: 'table',
      rawSql: `${cte},
${metadataCte},
latest AS (
  SELECT DISTINCT ON (s."serialNo", s.sensorcode)
    s."serialNo", s.sensorcode, s.value, s."timestamp"
  FROM "Sensors" s
  JOIN selected_sites st ON st."serialNo" = s."serialNo"
  WHERE ${selectedCodes}
    AND $__timeFilter(s."timestamp")
  ORDER BY s."serialNo", s.sensorcode, s."timestamp" DESC
)
SELECT
  latest.sensorcode AS code,
  COALESCE(metadata.sensor_name, 'Sensor ' || latest.sensorcode::text) AS name,
  metadata.unit,
  AVG(latest.value) AS value,
  COUNT(*) AS reporting_sites,
  MAX(latest."timestamp") AS last_reading_at
FROM latest
LEFT JOIN metadata
  ON metadata."serialNo" = latest."serialNo"
  AND metadata.sensorcode = latest.sensorcode
GROUP BY latest.sensorcode, metadata.sensor_name, metadata.unit
ORDER BY latest.sensorcode, metadata.unit`,
    },
    trends: {
      format: 'table',
      rawSql: `${cte},
${metadataCte}
SELECT
  $__timeGroupAlias(s."timestamp", '${interval}'),
  s.sensorcode AS code,
  COALESCE(metadata.sensor_name, 'Sensor ' || s.sensorcode::text)
    || ' [' || s.sensorcode::text || ']'
    || CASE WHEN metadata.unit IS NOT NULL THEN ' (' || metadata.unit || ')' ELSE '' END AS metric,
  AVG(s.value) AS value
FROM "Sensors" s
JOIN selected_sites st ON st."serialNo" = s."serialNo"
LEFT JOIN metadata
  ON metadata."serialNo" = s."serialNo"
  AND metadata.sensorcode = s.sensorcode
WHERE ${selectedCodes}
  AND $__timeFilter(s."timestamp")
GROUP BY 1, s.sensorcode, metadata.sensor_name, metadata.unit
ORDER BY 1`,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function formatQueryError(error: unknown): string {
  if (typeof error === 'string') {
    return error;
  }
  if (isRecord(error) && typeof error.message === 'string') {
    return error.message;
  }
  return String(error);
}

function rowsFromResult(result: QueryResult, refId: string, format: QueryFormat): QueryRow[] {
  if (result.error !== undefined && result.error !== null) {
    throw new Error(`PostgreSQL query ${refId} failed: ${formatQueryError(result.error)}`);
  }

  const frames = result.frames ?? [];
  const totalRows = frames.reduce((sum, frame) =>
    sum + Math.max(0, ...(frame.data?.values ?? []).map(column => column?.length ?? 0)), 0);
  if (totalRows > MAX_RESULT_ROWS) {
    throw new Error(`Query ${refId} returned ${totalRows.toLocaleString()} rows, more than the `
      + `${MAX_RESULT_ROWS.toLocaleString()} the browser can safely display. Select a shorter time range or fewer sites.`);
  }
  return frames.flatMap((frame) => {
    const fields = frame.schema?.fields;
    const values = frame.data?.values;
    if (!fields || !values) {
      return [];
    }

    if (format === 'time_series') {
      const timeIndex = fields.findIndex(field => field.name?.toLowerCase() === 'time');
      const metricIndex = fields.findIndex(field => field.name?.toLowerCase() === 'metric');
      const valueIndex = fields.findIndex(field => field.name?.toLowerCase() === 'value');
      if (timeIndex >= 0 && metricIndex >= 0 && valueIndex >= 0) {
        const rowCount = Math.max(0, ...values.map(column => column.length));
        return Array.from({ length: rowCount }, (_, index) => ({
          time: values[timeIndex]?.[index],
          metric: values[metricIndex]?.[index],
          value: values[valueIndex]?.[index],
        }));
      }

      if (timeIndex >= 0) {
        const rowCount = values[timeIndex]?.length ?? 0;
        const rows: QueryRow[] = [];
        fields.forEach((field, fieldIndex) => {
          if (fieldIndex === timeIndex || !field.name) {
            return;
          }
          for (let index = 0; index < rowCount; index += 1) {
            const value = values[fieldIndex]?.[index];
            if (value !== null && value !== undefined) {
              rows.push({ time: values[timeIndex]?.[index], metric: field.name, value });
            }
          }
        });
        return rows;
      }
    }

    const rowCount = Math.max(0, ...values.map((column) => column.length));
    return Array.from({ length: rowCount }, (_, index) => {
      const row: QueryRow = {};
      fields.forEach((field, columnIndex) => {
        if (field.name) {
          row[field.name] = values[columnIndex]?.[index];
        }
      });
      return row;
    });
  });
}

function trimResponseCache(): void {
  while (responseCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) {
      return;
    }
    responseCache.delete(oldestKey);
  }
}

async function loadCached<T>(
  key: string,
  ttlMs: number,
  forceRefresh: boolean,
  load: () => Promise<T>
): Promise<T> {
  const cached = responseCache.get(key);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }

  const inFlight = inFlightRequests.get(key);
  if (inFlight) {
    return inFlight as Promise<T>;
  }

  const request = load();
  inFlightRequests.set(key, request);
  try {
    const value = await request;
    if (ttlMs > 0) {
      responseCache.set(key, { expiresAt: Date.now() + ttlMs, value });
      trimResponseCache();
    }
    return value;
  } finally {
    inFlightRequests.delete(key);
  }
}

function rangeCacheKey(timeRange?: TimeRange): string {
  if (!timeRange) {
    return 'no-time-range';
  }
  const from = typeof timeRange.raw.from === 'string' ? timeRange.raw.from : timeRange.raw.from.toISOString();
  const to = typeof timeRange.raw.to === 'string' ? timeRange.raw.to : timeRange.raw.to.toISOString();
  return `${from}|${to}`;
}

export async function runSqlQueries(
  queriesByRefId: Record<string, SqlQuery>,
  datasourceUid?: string,
  timeRange?: TimeRange,
  options: RunOptions = {}
): Promise<QueryRowsByRefId> {
  const uid = datasourceUid?.trim();
  if (!uid) {
    throw new Error('Select a PostgreSQL datasource in the SiteBoss plugin configuration.');
  }

  const queries = Object.entries(queriesByRefId).map(([refId, query]) => ({
    refId,
    datasource: { uid, type: POSTGRES_DATASOURCE_TYPE },
    rawSql: query.rawSql,
    format: query.format,
    maxDataPoints: 1000,
  }));
  const from = timeRange ? String(timeRange.from.valueOf()) : 'now-24h';
  const to = timeRange ? String(timeRange.to.valueOf()) : 'now';
  const requestKey = JSON.stringify({ uid, queries, fromRange: rangeCacheKey(timeRange) });
  return loadCached(requestKey, options.cacheTtlMs ?? 0, options.forceRefresh ?? false, async () => {
    const response = await lastValueFrom(
      getBackendSrv().fetch({
        url: '/api/ds/query',
        method: 'POST',
        data: { from, to, queries },
      })
    );
    const payload: unknown = response.data;
    if (!isRecord(payload) || !isRecord(payload.results)) {
      throw new Error('PostgreSQL datasource returned an invalid query response.');
    }

    const results = payload.results as Record<string, QueryResult>;
    const rowsByRefId: QueryRowsByRefId = {};
    for (const { refId, format } of queries) {
      const result = results[refId];
      if (!result) {
        throw new Error(`PostgreSQL datasource returned no result for query ${refId}.`);
      }
      rowsByRefId[refId] = rowsFromResult(result, refId, format);
    }
    return rowsByRefId;
  });
}

export async function queryRows(
  sql: string,
  datasourceUid?: string,
  cacheTtlMs = 30_000
): Promise<QueryRow[]> {
  const results = await runSqlQueries(
    { A: { rawSql: sql, format: 'table' } },
    datasourceUid,
    undefined,
    { cacheTtlMs }
  );
  return results.A;
}

function numberValue(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function optionalNumberValue(value: unknown): number | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textValue(value: unknown): string | null {
  return value === undefined || value === null || value === '' ? null : String(value);
}

function booleanValue(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 't';
}

function sensorDefinitionsFromRows(rows: QueryRow[]): SensorDefinition[] {
  return rows.flatMap((row) => {
    const code = optionalNumberValue(row.code);
    if (code === null || !Number.isSafeInteger(code) || !isCatalogSensorCode(code)) {
      return [];
    }
    const sensor = withSensorPanelDefinition({
      code,
      name: textValue(row.name) ?? `Sensor ${code}`,
      unit: textValue(row.unit),
      sensorType: textValue(row.sensor_type),
      configuredSites: numberValue(row.configured_sites),
      metadataMissing: booleanValue(row.metadata_missing),
      metadataConflict: booleanValue(row.metadata_conflict),
      inactiveMetadataName: textValue(row.inactive_metadata_name),
      inactiveMetadataNameVariants: numberValue(row.inactive_metadata_name_variants),
    });
    return [sensor];
  });
}

function alarmSeverityCountsFromRows(rows: QueryRow[]): AlarmSeverityCounts {
  const row = rows[0] ?? {};
  return {
    critical: numberValue(row.critical),
    major: numberValue(row.major),
    minor: numberValue(row.minor),
    warning: numberValue(row.warning),
    info: numberValue(row.info),
  };
}

function siteHealthFromRows(rows: QueryRow[]): SiteHealth[] {
  return rows.flatMap((row) => {
    const serialNo = textValue(row.serial_no);
    if (!serialNo) {
      return [];
    }
    const status = textValue(row.status);
    if (status !== 'online' && status !== 'offline' && status !== 'stale' && status !== 'missing') {
      throw new Error(`Site health query returned an unrecognized status for site ${serialNo}.`);
    }
    return [{
      serial_no: serialNo,
      site_name: textValue(row.site_name) ?? serialNo,
      ip_address: textValue(row.ip_address) ?? serialNo,
      group_id: textValue(row.group_id) ?? '',
      latitude: optionalNumberValue(row.latitude),
      longitude: optionalNumberValue(row.longitude),
      city: textValue(row.city),
      lastReadingAt: textValue(row.last_reading_at),
      activeAlarmCount: numberValue(row.active_alarm_count),
      criticalAlarmCount: numberValue(row.critical_alarm_count),
      highestAlarmSeverity: optionalNumberValue(row.highest_alarm_severity),
      status,
    }];
  });
}

function summarizeSiteHealth(siteHealth: SiteHealth[]): DashboardSummary {
  return siteHealth.reduce<DashboardSummary>((summary, site) => {
    summary.siteCount += 1;
    summary.activeAlarms += site.activeAlarmCount;
    if (site.status === 'online') {
      summary.onlineSites += 1;
    } else if (site.status === 'offline') {
      summary.offlineSites += 1;
    } else if (site.status === 'stale') {
      summary.staleSites += 1;
    } else {
      summary.missingSites += 1;
    }
    return summary;
  }, {
    siteCount: 0,
    onlineSites: 0,
    offlineSites: 0,
    staleSites: 0,
    missingSites: 0,
    activeAlarms: 0,
  });
}

function buildActiveAlarmsQuery(selection: SiteSelection): SqlQuery {
  return {
    format: 'table',
    rawSql: `${selectedSitesCte(selection)}
SELECT a.sensorcode AS code,
  COALESCE(NULLIF(BTRIM(a."sensorName"), ''), 'Sensor ' || a.sensorcode::text, 'Unknown sensor') AS sensor_name,
  a.state, a.severity, a."timestamp" AS time
FROM "AlarmListVw2" a
JOIN selected_sites st ON st."serialNo" = a."serialNo"
WHERE a.severity > 1
ORDER BY a.severity DESC, a."timestamp" DESC NULLS LAST`,
  };
}

export async function queryDashboard(
  selection: SiteSelection,
  datasourceUid: string | undefined
): Promise<DashboardQueryResults> {
  const queries = buildDashboardQueries(selection);
  const [discoveryRows, healthResult] = await Promise.all([
    selection.kind === 'site'
      ? queryRows(queries.discovery.rawSql, datasourceUid)
      : Promise.resolve([]),
    runSqlQueries(
      {
        A: queries.siteHealth,
        B: queries.alarmSeverity,
        ...(selection.kind === 'site' ? { C: buildEquipmentStatusQuery(selection), D: buildActiveAlarmsQuery(selection) } : {}),
      },
      datasourceUid,
      undefined,
      { cacheTtlMs: 1_000 }
    ),
  ]);
  const siteHealth = siteHealthFromRows(healthResult.A);
  return {
    sensors: sensorDefinitionsFromRows(discoveryRows),
    equipmentStatus: healthResult.C ?? [],
    activeAlarms: healthResult.D ?? [],
    siteHealth,
    summary: summarizeSiteHealth(siteHealth),
    alarmSeverityCounts: alarmSeverityCountsFromRows(healthResult.B),
  };
}

export async function queryMultiSitePanels(
  selection: SiteSelection,
  datasourceUid: string | undefined,
  timeRange: TimeRange,
  forceRefresh = false,
  onProgress?: (data: Partial<MultiSitePanelResults>) => void
): Promise<MultiSitePanelResults> {
  const interval = timeSeriesInterval(timeRange, selection.kind !== 'site');
  const queries = buildMultiSitePanelQueries(selection, interval);
  // Each query is its own request so the fastest panels render immediately
  // instead of waiting for the slowest query in a combined batch.
  const runOne = (refId: string, query: SqlQuery) =>
    runSqlQueries({ [refId]: query }, datasourceUid, timeRange, { cacheTtlMs: 1_000, forceRefresh })
      .then(result => result[refId]);
  const [snapshotResult, trendResult] = await Promise.allSettled([
    Promise.all([
      runOne('A', queries.current).then(rows => { onProgress?.({ current: rows }); return rows; }),
      runOne('C', queries.equipment).then(rows => { onProgress?.({ equipment: rows }); return rows; }),
      runOne('E', queries.fuelEvents).then(rows => { onProgress?.({ fuelEvents: rows }); return rows; }),
    ]).then(([A, C, E]) => ({ A, C, E })),
    loadCached(
      JSON.stringify({
        kind: 'multi-site-trends',
        datasourceUid,
        selection,
        timeRange: rangeCacheKey(timeRange),
        interval,
      }),
      30_000,
      forceRefresh,
      () => runSqlQueries({ A: queries.trends }, datasourceUid, timeRange)
    ).then(result => {
      onProgress?.({ trends: result.A });
      return result;
    }),
  ]);

  const failures = [snapshotResult, trendResult].flatMap((result, index) =>
    result.status === 'rejected'
      ? [`${index === 0 ? 'Current readings' : 'Trends'}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`]
      : []
  );
  if (failures.length > 0) {
    throw new Error(failures.join('; '));
  }
  if (snapshotResult.status !== 'fulfilled' || trendResult.status !== 'fulfilled') {
    throw new Error('Multi-site queries did not complete.');
  }
  return {
    current: snapshotResult.value.A,
    trends: trendResult.value.A,
    equipment: snapshotResult.value.C,
    fuelEvents: snapshotResult.value.E,
  };
}

export async function querySiteAlarms(
  selection: Extract<SiteSelection, { kind: 'site' }>,
  datasourceUid: string | undefined
): Promise<SiteAlarmResults> {
  const result = await runSqlQueries({
    A: buildDashboardQueries(selection).alarmSeverity,
    B: buildActiveAlarmsQuery(selection),
  }, datasourceUid, undefined, { cacheTtlMs: 1_000 });
  return { counts: alarmSeverityCountsFromRows(result.A), alarms: result.B };
}

export async function querySiteEquipment(
  selection: Extract<SiteSelection, { kind: 'site' }>,
  datasourceUid: string | undefined
): Promise<QueryRow[]> {
  const query = buildMultiSitePanelQueries(selection, '5m').equipment;
  const result = await runSqlQueries({ A: query }, datasourceUid, undefined, { cacheTtlMs: 1_000 });
  return result.A;
}

export async function queryStateTimeline(
  selection: Extract<SiteSelection, { kind: 'site' }>,
  datasourceUid: string | undefined,
  timeRange: TimeRange
): Promise<QueryRow[]> {
  const codes = STATE_TIMELINE_CODES.join(', ');
  const query: SqlQuery = {
    format: 'table',
    rawSql: `${selectedSitesCte(selection)},
transitions AS (
  SELECT a."timestamp", a.sensorcode, a."serialNo", a.state, a.severity
  FROM "Alarms" a JOIN selected_sites st ON st."serialNo" = a."serialNo"
  WHERE a.sensorcode IN (${codes}) AND $__timeFilter(a."timestamp")
  UNION ALL
  SELECT c."timestamp", c.sensorcode, c."serialNo", c.state, c.severity
  FROM "ClearedAlarms" c JOIN selected_sites st ON st."serialNo" = c."serialNo"
  WHERE c.sensorcode IN (${codes}) AND $__timeFilter(c."timestamp")
),
names AS (
  SELECT n."serialNo", n.sensorcode, MIN(NULLIF(BTRIM(n.name), '')) AS name
  FROM "SensorNames" n JOIN selected_sites st ON st."serialNo" = n."serialNo"
  WHERE n.sensorcode IN (${codes})
  GROUP BY n."serialNo", n.sensorcode
)
SELECT t."timestamp" AS time, t.sensorcode AS code,
  COALESCE(names.name, 'Sensor ' || t.sensorcode::text) AS metric,
  t.state, t.severity
FROM transitions t
JOIN names ON names."serialNo" = t."serialNo" AND names.sensorcode = t.sensorcode
ORDER BY t."timestamp", t.sensorcode, t.severity, t.state
LIMIT 20000`,
  };
  return (await runSqlQueries({ A: query }, datasourceUid, timeRange)).A;
}

export async function querySensorPanels(
  selection: SiteSelection,
  datasourceUid: string | undefined,
  timeRange: TimeRange,
  sensorCodes: number[],
  forceTrendRefresh = false
): Promise<SensorPanelResults> {
  if (selection.kind !== 'site') {
    throw new Error('Discovered sensor panels are available only for a single-site selection.');
  }

  const batches = sensorCodeBatches(sensorCodes);
  const interval = timeSeriesInterval(timeRange);
  const result: SensorPanelResults = { snapshots: [], trends: [] };
  for (let index = 0; index < batches.length; index += 6) {
    const results = await Promise.all(batches.slice(index, index + 6).map(async codes => {
      const queries = buildSensorPanelQueries(selection, codes, interval);
      const [snapshotResults, trendResults] = await Promise.all([
        runSqlQueries({ A: queries.snapshot }, datasourceUid, timeRange),
        loadCached(
          JSON.stringify({
            kind: 'sensor-trends',
            datasourceUid,
            selection,
            timeRange: rangeCacheKey(timeRange),
            sensorCodes: codes,
          }),
          30_000,
          forceTrendRefresh,
          () => runSqlQueries({ A: queries.trends }, datasourceUid, timeRange)
        ),
      ]);
      return { snapshots: snapshotResults.A, trends: trendResults.A };
    }));
    results.forEach(batch => {
      batch.snapshots.forEach(row => result.snapshots.push(row));
      batch.trends.forEach(row => result.trends.push(row));
    });
  }
  return result;
}
