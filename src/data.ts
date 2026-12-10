import { SQL, queryRows } from './query';
import type { Site, SiteGroup } from './types';

function requiredQueryField(row: Record<string, unknown>, field: string): string {
  const value = row[field];
  if (value === undefined || value === null) {
    throw new Error(`Query result is missing required field "${field}"`);
  }
  return String(value);
}

function optionalNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function loadSiteGroups(datasourceUid?: string): Promise<SiteGroup[]> {
  const rows = await queryRows(SQL.groups, datasourceUid);
  return rows.map(row => ({
    group_id: requiredQueryField(row, '__value'),
    group_name: requiredQueryField(row, '__text'),
  }));
}

export async function loadSites(datasourceUid?: string): Promise<Site[]> {
  const rows = await queryRows(SQL.sites, datasourceUid);
  return rows.map(row => {
    const ipAddress = row.ip_address == null ? '' : String(row.ip_address);
    const siteName = row.site_name == null ? ipAddress : String(row.site_name);
    return {
      serial_no: requiredQueryField(row, 'serial_no'),
      site_name: siteName || requiredQueryField(row, 'serial_no'),
      ip_address: ipAddress || siteName,
      group_id: requiredQueryField(row, 'group_id'),
      latitude: optionalNumber(row.latitude),
      longitude: optionalNumber(row.longitude),
    };
  });
}
