import React, { useState } from 'react';
import { Alert, Button, Icon, Modal, Tooltip } from '@grafana/ui';
import { canCombineSiteLayouts, measurementRowRange, reconcilePanelOrder, sensorLayoutRange, siteStatusPanelIds } from './dashboard-layout';
import type { PanelInformation } from './panel-information';
import './dashboard-panel-grid.css';

export type DashboardPanel = {
  id: string;
  title: string;
  columns: number;
  content: React.ReactNode;
  info: PanelInformation;
  group?: 'stat' | 'chart' | 'visual';
  rowGroup?: 'site-measurements' | 'summary' | 'timeseries' | 'bar-chart' | 'full';
  insertAfter?: string;
};

type PanelSize = { columns: number; height?: number; customWidth?: boolean };
type PanelLayout = { order: string[]; sizes: Record<string, PanelSize> };

function PanelInfoButton({ panel, expanded = false }: { panel: DashboardPanel; expanded?: boolean }) {
  return <div className={expanded ? 'sb-panel-info-expanded' : 'sb-panel-info'}>
    <Tooltip placement="bottom" content={<div className="sb-panel-info-content">
      {panel.info.sensorCodes && <div><strong>Sensor codes:</strong> {panel.info.sensorCodes}</div>}
      <div><strong>Shows:</strong> {panel.info.shows}</div>
      <div><strong>Source:</strong> {panel.info.source}</div>
      {panel.info.note && <div><strong>Note:</strong> {panel.info.note}</div>}
    </div>}>
      <button type="button" className="sb-panel-info-button" aria-label={`Information about ${panel.title}`}><Icon name="info-circle" size="sm" /></button>
    </Tooltip>
  </div>;
}

const emptyLayout = (): PanelLayout => ({ order: [], sizes: {} });

function readLayout(key: string): { layout: PanelLayout; error: string } {
  try {
    const saved = window.localStorage.getItem(key);
    if (!saved) {
      return { layout: emptyLayout(), error: '' };
    }
    const value: unknown = JSON.parse(saved);
    if (!value || typeof value !== 'object' || !('order' in value) || !('sizes' in value)
        || !Array.isArray(value.order) || !value.order.every(id => typeof id === 'string')
        || !value.sizes || typeof value.sizes !== 'object' || Array.isArray(value.sizes)) {
      throw new Error('The saved panel layout has an invalid format.');
    }
    const sizes: Record<string, PanelSize> = {};
    for (const [id, size] of Object.entries(value.sizes)) {
      if (!size || typeof size !== 'object' || !('columns' in size)
          || typeof size.columns !== 'number' || !Number.isInteger(size.columns)
          || size.columns < 2 || size.columns > 12
          || ('customWidth' in size && typeof size.customWidth !== 'boolean')
          || ('height' in size && (typeof size.height !== 'number' || !Number.isFinite(size.height)
            || size.height < 56 || size.height > 1200))) {
        throw new Error(`The saved size for panel ${id} is invalid.`);
      }
      sizes[id] = {
        columns: size.columns,
        ...('height' in size ? { height: size.height as number } : {}),
        ...('customWidth' in size ? { customWidth: size.customWidth as boolean } : {}),
      };
    }
    return { layout: { order: [...new Set(value.order)], sizes }, error: '' };
  } catch (error) {
    return { layout: emptyLayout(), error: `Could not load the saved layout: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function DashboardPanelGrid({ panels, storageKey, globalView = false }: {
  panels: DashboardPanel[];
  storageKey: string;
  globalView?: boolean;
}) {
  const [initial] = useState(() => readLayout(storageKey));
  const [layout, setLayout] = useState(initial.layout);
  const [error, setError] = useState(initial.error);
  const [editing, setEditing] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const panelById = new Map(panels.map(panel => [panel.id, panel]));
  const visibleOrder = reconcilePanelOrder(layout.order, panels);
  const expandedPanel = expanded ? panelById.get(expanded) : undefined;

  const saveLayout = () => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify({
        ...layout,
        order: [...layout.order, ...visibleOrder.filter(id => !layout.order.includes(id))],
      }));
      setError('');
      setEditing(false);
    } catch (saveError) {
      setError(`Could not save the layout: ${saveError instanceof Error ? saveError.message : String(saveError)}`);
    }
  };
  const movePanel = (source: string, target: string) => {
    if (source === target) {
      return;
    }
    setLayout(current => {
      const order = [...current.order, ...visibleOrder.filter(id => !current.order.includes(id))];
      order.splice(order.indexOf(source), 1);
      order.splice(order.indexOf(target), 0, source);
      return { ...current, order };
    });
  };
  const resizePanel = (panel: DashboardPanel, dimension: 'columns' | 'height', change: number, currentHeight: number, currentColumns: number) => {
    setLayout(current => {
      const size = current.sizes[panel.id] ?? { columns: panel.columns };
      return {
        ...current,
        sizes: {
          ...current.sizes,
          [panel.id]: dimension === 'columns'
            ? {
              ...size,
              columns: Math.min(12, Math.max(2, (size.customWidth || size.columns !== panel.columns ? size.columns : currentColumns) + change)),
              customWidth: true,
            }
            : { ...size, height: Math.min(1200, Math.max(56, (size.height ?? currentHeight) + change)) },
        },
      };
    });
  };

  const renderPanel = (id: string) => {
    const panel = panelById.get(id);
    if (!panel) {
      return null;
    }
    const size = layout.sizes[id];
    const style = {
      '--panel-columns': size?.columns ?? panel.columns,
      ...(size?.height ? { height: size.height } : {}),
    } as React.CSSProperties;
    const resize = (event: React.MouseEvent<HTMLButtonElement>, dimension: 'columns' | 'height', change: number) => {
      const frame = event.currentTarget.closest('.sb-panel-frame');
      if (frame) {
        const span = getComputedStyle(frame).gridColumnEnd.match(/span (\d+)/);
        const columns = frame.parentElement?.classList.contains('sb-measurement-row')
          ? panel.columns : span ? Number(span[1]) : panel.columns;
        resizePanel(panel, dimension, change, Math.round(frame.getBoundingClientRect().height), columns);
      }
    };
    return <div
      key={id}
      data-panel-id={id}
      className={`sb-panel-frame${editing ? ' sb-panel-editing' : ''}${panel.group === 'chart' || panel.group === 'visual' ? ' sb-panel-sensor-visual' : ''}${size && (size.customWidth || size.columns !== panel.columns) ? ' sb-panel-custom-width' : ''}${size?.height ? ' sb-panel-fixed-height' : ''}`}
      style={style}
      onDragOver={event => { if (editing && dragged) { event.preventDefault(); } }}
      onDrop={event => { event.preventDefault(); if (dragged) { movePanel(dragged, id); } setDragged(null); }}
      onDoubleClick={event => {
        if (!(event.target instanceof Element) || !event.target.closest('button, input, select, a')) {
          setExpanded(id);
        }
      }}
    >
      <PanelInfoButton panel={panel} />
      <div className="sb-panel-actions">
        {editing && <>
          <button
            type="button"
            draggable
            aria-label={`Move ${panel.title}`}
            title="Drag to move"
            onDragStart={event => { event.dataTransfer.setData('text/plain', id); setDragged(id); }}
            onDragEnd={() => setDragged(null)}
          >Move</button>
          <button type="button" aria-label={`Make ${panel.title} narrower`} onClick={event => resize(event, 'columns', -1)}>W−</button>
          <button type="button" aria-label={`Make ${panel.title} wider`} onClick={event => resize(event, 'columns', 1)}>W+</button>
          <button type="button" aria-label={`Make ${panel.title} shorter`} onClick={event => resize(event, 'height', -40)}>H−</button>
          <button type="button" aria-label={`Make ${panel.title} taller`} onClick={event => resize(event, 'height', 40)}>H+</button>
        </>}
        <button type="button" aria-label={`Expand ${panel.title}`} title="Expand panel" onClick={() => setExpanded(id)}>⛶</button>
      </div>
      {panel.content}
    </div>;
  };
  const items: React.ReactNode[] = [];
  const summaryIds = visibleOrder.filter(id => panelById.get(id)?.rowGroup === 'summary');
  const siteStatusIds = panelById.has('site-map') ? siteStatusPanelIds(visibleOrder, panelById) : [];
  const siteStatusSet = new Set(siteStatusIds);
  const contentOrder = visibleOrder.filter(id => panelById.get(id)?.rowGroup !== 'summary' && !siteStatusSet.has(id));
  const sensorRange = sensorLayoutRange(contentOrder, panelById, layout.sizes);
  const measurementRange = measurementRowRange(contentOrder, panelById, layout.sizes);
  const combineSiteLayouts = !panelById.has('site-map') && canCombineSiteLayouts(measurementRange, sensorRange);
  const mapThenSummary = contentOrder[0] === 'global-globe' && contentOrder[1] === 'global-attention';
  const summaryRow = summaryIds.length > 0
    ? <div className="sb-summary-row" key={`summary-${summaryIds.join('-')}`}>{summaryIds
        .filter(id => ['total-fuel', 'average-fuel', 'power-draw', 'power-reporting', 'ac-availability', 'dc-availability'].includes(id))
        .map(renderPanel)}</div>
    : null;
  if (summaryRow && !mapThenSummary) {
    items.push(summaryRow);
  }
  for (let index = 0; index < contentOrder.length;) {
    const startIndex = index;
    if (items.length > contentOrder.length + 2) {
      // Safety net: never build more rows than there are panels.
      break;
    }
    if (mapThenSummary && index === 2 && summaryRow) {
      items.push(summaryRow);
    }
    if (contentOrder[index] === 'site-map' && siteStatusIds.length > 0) {
      items.push(<div className="sb-site-map-status-layout" key="site-map-status">
        {renderPanel('site-map')}
        <aside className="sb-site-status-panel">
          <div className="sb-sensor-sidebar-heading">Status sensors</div>
          <div className="sb-site-status-list" role="region" aria-label="Status sensors" tabIndex={0}>
            {siteStatusIds.map(renderPanel)}
          </div>
        </aside>
      </div>);
      index++;
      continue;
    }
    const chartPanel = panelById.get(contentOrder[index]);
    // Full-width panels must be handled before chart rows. A panel can be both
    // group 'chart' and rowGroup 'full' (e.g. fuel-events); the chart loop below
    // stops at full panels, so handling it there would never advance `index`.
    if (chartPanel?.rowGroup !== 'full' && (chartPanel?.group === 'chart' || chartPanel?.group === 'visual')) {
      const ids: string[] = [];
      // Global view: 4 per row (4 time-series, 4 time-series, then 4 bar charts).
      const perRow = globalView ? 4 : 6;
      while (ids.length < perRow && index < contentOrder.length) {
        const candidate = panelById.get(contentOrder[index]);
        if (candidate?.rowGroup === 'full'
          || (candidate?.group !== 'chart' && candidate?.group !== 'visual')) {
          break;
        }
        ids.push(contentOrder[index]);
        index++;
      }
      if (ids.length === 0) {
        ids.push(contentOrder[index]);
        index++;
      }
      items.push(<div className={`sb-six-chart-row sb-chart-row-${perRow}`} key={`chart-${ids.join('-')}`}>{ids.map(renderPanel)}</div>);
      continue;
    }
    const fullPanel = panelById.get(contentOrder[index]);
    if (fullPanel?.rowGroup === 'full') {
      const ids: string[] = [];
      while (index < contentOrder.length && panelById.get(contentOrder[index])?.rowGroup === 'full') {
        ids.push(contentOrder[index]);
        index++;
      }
      items.push(<div className="sb-full-row" key={`full-${ids.join('-')}`}>{ids.map(renderPanel)}</div>);
      continue;
    }
    const barPanel = panelById.get(contentOrder[index]);
    if (barPanel?.rowGroup === 'bar-chart') {
      const ids: string[] = [];
      const barPerRow = globalView ? 4 : 6;
      while (ids.length < barPerRow && index < contentOrder.length && panelById.get(contentOrder[index])?.rowGroup === 'bar-chart') {
        ids.push(contentOrder[index]);
        index++;
      }
      items.push(<div className={`sb-six-chart-row sb-chart-row-${barPerRow}`} key={`bar-${ids.join('-')}`}>{ids.map(renderPanel)}</div>);
      continue;
    }
    if (combineSiteLayouts && measurementRange && sensorRange && index === measurementRange.start) {
      items.push(<div className="sb-custom-grid sb-site-sensors-with-measurements" key="site-sensors-with-measurements">
        <div className="sb-sensor-sidebar">
          <div className="sb-sensor-sidebar-heading">Status sensors</div>
          <div className="sb-sensor-sidebar-list" role="region" aria-label="Status sensor panels" tabIndex={0}>
            {contentOrder.slice(sensorRange.start, sensorRange.split).map(renderPanel)}
          </div>
        </div>
        <div className="sb-measurement-row">
          {contentOrder.slice(index, Math.min(index + 5, measurementRange.end)).map(renderPanel)}
        </div>
        {contentOrder.slice(Math.min(index + 5, measurementRange.end), measurementRange.end).map(renderPanel)}
        {contentOrder.slice(sensorRange.split, sensorRange.end).map(renderPanel)}
      </div>);
      index = Math.max(sensorRange.end, startIndex + 1);
      continue;
    }
    if (measurementRange && index === measurementRange.start) {
      items.push(<div className="sb-measurement-row" key="site-measurements">
        {contentOrder.slice(index, measurementRange.end).map(renderPanel)}
      </div>);
      index = Math.max(measurementRange.end, startIndex + 1);
      continue;
    }
    if (sensorRange && index === sensorRange.start) {
      const flowCharts = sensorRange.end - sensorRange.split > 4;
      items.push(<div className={`sb-sensor-layout${flowCharts ? ' sb-custom-grid sb-sensor-flow' : ''}`} key="sensor-layout">
        <div className="sb-sensor-sidebar">
          <div className="sb-sensor-sidebar-heading">Status sensors</div>
          <div className="sb-sensor-sidebar-list" role="region" aria-label="Status sensor panels" tabIndex={0}>
            {contentOrder.slice(index, sensorRange.split).map(renderPanel)}
          </div>
        </div>
        {flowCharts
          ? contentOrder.slice(sensorRange.split, sensorRange.end).map(renderPanel)
          : <div className="sb-custom-grid sb-sensor-chart-grid">{contentOrder.slice(sensorRange.split, sensorRange.end).map(renderPanel)}</div>}
      </div>);
      index = Math.max(sensorRange.end, startIndex + 1);
      continue;
    }
    items.push(renderPanel(contentOrder[index]));
    index++;
  }

  return <>
    <div className="sb-layout-controls">
      <div className="sb-layout-actions">
        {editing ? <>
          <Button size="sm" onClick={saveLayout}>Save layout</Button>
          <Button size="sm" variant="secondary" onClick={() => setLayout(emptyLayout())}>Reset layout</Button>
          <Button size="sm" variant="secondary" onClick={() => {
            const saved = readLayout(storageKey);
            setLayout(saved.layout);
            setError(saved.error);
            setEditing(false);
          }}>Cancel</Button>
        </> : <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>Edit layout</Button>}
      </div>
    </div>
    {error && <Alert title="Panel layout" severity="error">{error}</Alert>}
    <div className="sb-custom-grid">
      {items}
    </div>
    <Modal title={expandedPanel?.title ?? 'Panel'} isOpen={!!expandedPanel} onDismiss={() => setExpanded(null)} className="sb-panel-modal">
      {expandedPanel && <PanelInfoButton panel={expandedPanel} expanded />}
      {expandedPanel?.content}
      {editing && <Modal.ButtonRow>
        <Button onClick={saveLayout}>Save layout</Button>
        <Button variant="secondary" onClick={() => setLayout(emptyLayout())}>Reset layout</Button>
      </Modal.ButtonRow>}
    </Modal>
  </>;
}
