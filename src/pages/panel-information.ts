import type { DashboardSummary, SensorDefinition } from '../types';

export type PanelInformation = { shows: string; source: string; sensorCodes?: string; note?: string };

export const summaryInformation: Record<keyof DashboardSummary, PanelInformation> = {
  siteCount: { shows: 'Number of sites in the current selection.', source: 'Non-deleted sites in the configured PostgreSQL datasource.' },
  onlineSites: { shows: 'Sites with a reading within 30 minutes and no active connectivity alarm.', source: 'Latest sensor reading and active alarms; independent of the selected time range.' },
  offlineSites: { shows: 'Sites with an active connectivity alarm.', source: 'Active alarm state for sensor code 99; independent of the selected time range.' },
  staleSites: { shows: 'Sites whose latest reading is over 30 minutes old, excluding sites with an active connectivity alarm.', source: 'Latest sensor reading and active alarms; independent of the selected time range.' },
  missingSites: { shows: 'Sites with no sensor reading, excluding sites with an active connectivity alarm.', source: 'Sensor readings and active alarms; independent of the selected time range.' },
  activeAlarms: { shows: 'Total active alarms above informational severity across selected sites.', source: 'Current alarm list; independent of the selected time range.' },
};

export const panelInformation = {
  globe: { shows: 'Site locations, health, equipment and alarm details.', source: 'Selected sites, latest sensor readings and current alarm states.' },
  attention: { shows: 'Offline, stale, missing or alarmed sites, ordered by status and active alarms.', source: 'Latest sensor readings and active alarms.' },
  siteMap: { shows: 'Selected site location, health, equipment and active alarms.', source: 'Site coordinates, latest sensor readings and current alarm states.' },
  sites: { shows: 'Site health, fuel, power source, power draw, last reading and critical alarm counts.', source: 'Latest sensor and alarm data. Fuel and power use the last 20 minutes.' },
  totalFuel: { shows: 'Sum of reported fuel in litres, using one qualifying sensor per site.', source: 'Latest qualifying readings from the last 20 minutes; sites with multiple qualifying sensors are excluded.' },
  averageFuel: { shows: 'Average reported fuel in litres per reporting site.', source: 'Latest qualifying readings from the last 20 minutes; sites with multiple qualifying sensors are excluded.' },
  generatorSites: { shows: 'Count of sites with a recognized running generator state.', source: 'Latest recorded generator alarm states; frequency alone does not determine generator status.' },
  powerDraw: { shows: 'Sum of the latest power buckets for sites with exactly one reporting sensor.', source: 'Power draw by site in the selected time range; W values are converted to kW.', note: 'Sites with multiple reporting sensors are excluded. Site buckets can have different timestamps; this is not necessarily a live or simultaneous total.' },
  powerReporting: { shows: 'Number of distinct sites represented in the power draw by site chart.', source: 'Latest valid power bucket per reporting sensor in the selected time range.' },
  powerFactor: { shows: 'Average valid power factor across reporting sites.', source: 'Latest dimensionless readings from the last 3 hours; one qualifying sensor per site.' },
  acEnergy: { shows: 'Cumulative AC energy readings converted from WH to kWh.', source: 'AC meter WH-total sensors averaged in time buckets within the selected range.' },
  powerFactorComparison: { shows: 'Power factor for each reporting site and sensor.', source: 'Valid readings from 0 to 1, averaged in time buckets within the selected range.', sensorCodes: 'Enabled live power-factor sensor names and compatible dimensionless units must match; codes vary by site.' },
  fuelTrend: { shows: 'Total fuel level in litres over time.', source: 'Bucket averages in the selected time range; one qualifying litre sensor per site. Other units and duplicate qualifying sensors are excluded.' },
  powerTrend: { shows: 'Total power draw in kW over time.', source: 'Bucket averages in the selected time range; sites with multiple reporting sensors in the range are excluded. W values are converted to kW.' },
  fuelBySite: { shows: 'Latest reported fuel reading for each qualifying sensor, displayed in litres.', source: 'Readings from the last 20 minutes; gallons are converted at 1 US gallon = 3.785411784 litres. Conflicting metadata and missing units are excluded.', note: 'Scroll to see all sites.' },
  powerBySite: { shows: 'Latest valid power bucket average for each reporting site and sensor.', source: 'Selected time range; W values are converted to kW. An empty unit is treated as kW only for the exact sensor name Total Power KW.', note: 'Multiple sensors are shown separately; sites with multiple reporting sensors are excluded from total power.' },
  fuelEvents: { shows: 'Fuel refill and sudden-decrease events detected from consecutive valid fuel readings.', source: 'Fuel sensor codes 145, 151, 232 and 234 over the last 24 hours; gallon readings are converted to litres.', note: 'A change of at least 50 litres is shown only when both readings are above zero. Sudden decreases are not classified as theft until an approved threshold is configured.' },
  acEnergyBySite: { shows: 'Estimated AC energy for the selected time range and per reporting site.', source: 'Cumulative WH-total AC meter readings converted to kWh using the first and last reading for each sensor.' },
  acAvailability: { shows: 'Percentage of selected sites with a recent AC-energy sensor reading.', source: 'Reporting availability only; not mains availability or grid uptime.' },
  dcAvailability: { shows: 'Percentage of selected sites with a recent battery/DC sensor reading.', source: 'Reporting availability only; not rectifier uptime or DC service availability.' },
  batteryVoltageBySite: { shows: 'Latest battery voltage available for reporting sites.', source: 'Battery-voltage sensor readings averaged in time buckets within the selected range.' },
  stateTimeline: { shows: 'Recorded sensor alarm and clear transitions over time.', source: 'Alarm and cleared-alarm events within the selected time range.' },
};

export function measurementInformation(title: string, singleSite: boolean): PanelInformation {
  return {
    shows: `${title} for ${singleSite ? 'the selected site' : 'each reporting site and sensor'}.`,
    source: 'Sensor readings averaged in time buckets within the selected range.',
    sensorCodes: 'Enabled live sensor names and compatible units must match; codes vary by site.',
  };
}

export function sensorInformation(sensor: SensorDefinition, equipmentStatus: boolean): PanelInformation {
  const note = sensor.identityUnverified ? `Sensor identity is unverified; ${equipmentStatus ? 'check sensor metadata.' : 'readings are withheld.'}`
    : sensor.metadataConflict ? `Conflicting live metadata; ${equipmentStatus ? 'check sensor metadata.' : 'values are withheld.'}`
      : sensor.liveCatalogMismatch ? 'Live metadata differs from the sensor catalog.' : undefined;
  return {
    sensorCodes: String(sensor.code),
    shows: equipmentStatus ? 'Equipment state and severity.'
      : `${sensor.panel.title || sensor.name}${sensor.panel.displayUnit ? ` (${sensor.panel.displayUnit})` : ''}.`,
    source: equipmentStatus
      ? 'Latest active or cleared alarm state, independent of the selected time range. No alarm history is shown as Normal.'
      : sensor.panel.showTrend
        ? 'Latest reading and time-bucket averages within the selected time range.'
        : 'Latest reading within the selected time range.',
    ...(note ? { note } : {}),
  };
}
