import React, { useEffect, useRef, useState } from 'react';
import { Alert, Spinner } from '@grafana/ui';
import { getBackendSrv } from '@grafana/runtime';
import { lastValueFrom } from 'rxjs';
import './dashboard-loader.css';

type GrafanaFolder = {
  uid: string;
  title: string;
  parentUid?: string;
};

type GrafanaDashboard = {
  uid: string;
  title: string;
  url?: string;
  folderUid?: string;
};

export function DashboardLoader() {
  const [folders, setFolders] = useState<GrafanaFolder[]>([]);
  const [dashboards, setDashboards] = useState<GrafanaDashboard[]>([]);
  const [open, setOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<string[]>([]);
  const [folderUid, setFolderUid] = useState('');
  const [selectedDashboardTitle, setSelectedDashboardTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      lastValueFrom(getBackendSrv().fetch<GrafanaFolder[]>({ url: '/api/folders?limit=1000' })),
      lastValueFrom(getBackendSrv().fetch<Array<{ uid: string; title: string; folderUid?: string }>>({ url: '/api/search?type=dash-folder&limit=1000' })),
      lastValueFrom(getBackendSrv().fetch<GrafanaDashboard[]>({ url: '/api/search?type=dash-db&limit=1000' })),
    ]).then(async ([folderResponse, folderSearchResponse, dashboardResponse]) => {
      if (!active) {
        return;
      }
      const dashboardsFromApi = (dashboardResponse.data ?? []).map(dashboard => ({
        uid: String(dashboard.uid),
        title: String(dashboard.title),
        url: dashboard.url,
        folderUid: dashboard.folderUid || '',
      }));
      const mergedFolders = new Map<string, GrafanaFolder>();
      for (const folder of folderResponse.data ?? []) {
        mergedFolders.set(String(folder.uid), {
          uid: String(folder.uid),
          title: String(folder.title),
          parentUid: folder.parentUid || undefined,
        });
      }
      for (const folder of folderSearchResponse.data ?? []) {
        const uid = String(folder.uid);
        mergedFolders.set(uid, {
          uid,
          title: String(folder.title),
          parentUid: folder.folderUid || undefined,
        });
      }
      for (const dashboard of dashboardsFromApi) {
        if (dashboard.folderUid && !mergedFolders.has(dashboard.folderUid)) {
          mergedFolders.set(dashboard.folderUid, {
            uid: dashboard.folderUid,
            title: dashboard.folderUid,
          });
        }
      }
      const folderIds = [...new Set([
        ...[...mergedFolders.keys()],
        ...dashboardsFromApi.map(dashboard => dashboard.folderUid).filter(Boolean),
      ])];
      const folderDetails = await Promise.all(folderIds.map(async uid => {
        try {
          const response = await lastValueFrom(getBackendSrv().fetch<GrafanaFolder>({
            url: `/api/folders/${encodeURIComponent(uid)}`
          }));
          return response.data;
        } catch {
          return undefined;
        }
      }));
      for (const detail of folderDetails) {
        if (!detail) {
          continue;
        }
        const uid = String(detail.uid);
        const existing = mergedFolders.get(uid);
        mergedFolders.set(uid, {
          uid,
          title: String(detail.title || existing?.title || uid),
          parentUid: detail.parentUid || existing?.parentUid,
        });
      }
      setFolders([...mergedFolders.values()]);
      setDashboards(dashboardsFromApi);
      setError('');
    }).catch(loadError => {
      if (active) {
        setError(`Could not load Grafana folders and dashboards: ${loadError instanceof Error ? loadError.message : String(loadError)}`);
      }
    }).finally(() => {
      if (active) {
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [open]);

  const childrenFor = (parentUid = '') => folders
    .filter(folder => (folder.parentUid ?? '') === parentUid)
    .sort((left, right) => left.title.localeCompare(right.title));
  const topFolders = childrenFor('');
  const folderName = folderUid
    ? folders.find(folder => folder.uid === folderUid)?.title ?? 'Folder'
    : 'General';
  const visibleDashboards = dashboards
    .filter(dashboard => (dashboard.folderUid ?? '') === folderUid)
    .filter(dashboard => dashboard.title.toLowerCase().includes(search.toLowerCase()))
    .sort((left, right) => left.title.localeCompare(right.title));

  const selectFolder = (uid: string) => {
    setFolderUid(uid);
  };
  const toggleFolder = (uid: string) => {
    setExpandedFolders(current => current.includes(uid)
      ? current.filter(item => item !== uid)
      : [...current, uid]);
  };

  const renderFolder = (folder: GrafanaFolder, depth = 0): React.ReactNode => {
    const children = childrenFor(folder.uid);
    const folderHasDashboards = dashboards.some(dashboard => dashboard.folderUid === folder.uid);
    const expanded = expandedFolders.includes(folder.uid);
    const folderDashboards = dashboards
      .filter(dashboard => dashboard.folderUid === folder.uid)
      .filter(dashboard => dashboard.title.toLowerCase().includes(search.toLowerCase()))
      .sort((left, right) => left.title.localeCompare(right.title));
    return <div key={folder.uid}>
      <div className="sb-dashboard-folder-row" style={{ paddingLeft: 6 + depth * 12 }}>
        {children.length > 0 || folderHasDashboards
          ? <button type="button" className="sb-dashboard-chevron" aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.title}`} onClick={() => toggleFolder(folder.uid)}>{expanded ? '▾' : '▸'}</button>
          : <span className="sb-dashboard-chevron-placeholder" />}
        <button type="button" className={`sb-dashboard-folder-name ${folderUid === folder.uid ? 'selected' : ''}`} onClick={() => selectFolder(folder.uid)}>
          <span aria-hidden="true">📁</span>{folder.title}
        </button>
      </div>
      {expanded && folderDashboards.map(dashboard => <button
        type="button"
        key={dashboard.uid}
        className="sb-dashboard-tree-item"
        style={{ paddingLeft: 32 + depth * 12 }}
        onClick={() => openDashboard(dashboard)}
      >
        <span aria-hidden="true">▦</span>{dashboard.title}
      </button>)}
      {expanded && children.map(child => renderFolder(child, depth + 1))}
    </div>;
  };

  const openDashboard = (dashboard: GrafanaDashboard) => {
    const baseUrl = dashboard.url || `/d/${encodeURIComponent(dashboard.uid)}`;
    const separator = baseUrl.includes('?') ? '&' : '?';
    setSelectedDashboardTitle(dashboard.title);
    window.open(`${baseUrl}${separator}kiosk=true`, '_blank', 'noopener,noreferrer');
    setOpen(false);
  };

  return <div className="sb-dashboard-loader-compact" ref={rootRef} aria-label="Grafana dashboard loader">
    <button type="button" className="sb-selector-button sb-dashboard-loader-button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="sb-dashboard-loader-label">Select dashboard</span>
      <span aria-hidden="true">▾</span>
    </button>
    {loading && open && <div className="sb-dashboard-loader-popover sb-dashboard-loader-loading"><Spinner size="sm" />Loading Grafana dashboards…</div>}
    {error && <Alert title="Dashboard loader unavailable" severity="error">{error}</Alert>}
    {!loading && !error && open && <div className="sb-dashboard-loader-popover">
      <input
        className="sb-dashboard-loader-search"
        value={search}
        onChange={event => setSearch(event.currentTarget.value)}
        placeholder="Search dashboards..."
      />
      <div className="sb-dashboard-folder-tree">
        <button type="button" className={`sb-dashboard-general ${folderUid === '' ? 'selected' : ''}`} onClick={() => toggleFolder('__general__')}>
          <span aria-hidden="true">{expandedFolders.includes('__general__') ? '▾' : '▸'}</span><span aria-hidden="true">📁</span><span>General</span>
          <small>{dashboards.filter(dashboard => !dashboard.folderUid).length}</small>
        </button>
        {folderUid === '' && expandedFolders.includes('__general__') && dashboards
          .filter(dashboard => !dashboard.folderUid)
          .filter(dashboard => dashboard.title.toLowerCase().includes(search.toLowerCase()))
          .sort((left, right) => left.title.localeCompare(right.title))
          .map(dashboard => <button type="button" key={dashboard.uid} className="sb-dashboard-tree-item" style={{ paddingLeft: 32 }} onClick={() => openDashboard(dashboard)}>
            <span aria-hidden="true">▦</span>{dashboard.title}
          </button>)}
        {topFolders.map(folder => renderFolder(folder))}
      </div>
    </div>}
  </div>;
}
