import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SensorThreshold } from '../types';

export type ChartOptions = {
  unit: string;
  colorMode: 'palette' | 'single' | 'thresholds';
  color: string;
  lineWidth: number;
  fillOpacity: number;
  showPoints: boolean;
  yMin: string;
  yMax: string;
  decimals: string;
  showGrid: boolean;
  showSummary: boolean;
  showLegend?: boolean;
  thresholdStyle: 'lines+bands' | 'lines' | 'bands' | 'off';
  thresholds?: SensorThreshold[];
};

export const DEFAULT_CHART_OPTIONS: ChartOptions = {
  unit: '',
  colorMode: 'palette',
  color: '#5798e5',
  lineWidth: 2,
  fillOpacity: 0.15,
  showPoints: false,
  yMin: '',
  yMax: '',
  decimals: '',
  showGrid: true,
  showSummary: true,
  thresholdStyle: 'lines+bands',
};

const STORAGE_PREFIX = 'siteboss.chartOptions.';

function loadOptions(id: string): ChartOptions {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + id);
    return raw ? { ...DEFAULT_CHART_OPTIONS, ...JSON.parse(raw) } : DEFAULT_CHART_OPTIONS;
  } catch {
    return DEFAULT_CHART_OPTIONS;
  }
}

export function useChartOptions(id: string) {
  const [options, setOptions] = useState<ChartOptions>(() => loadOptions(id));
  useEffect(() => setOptions(loadOptions(id)), [id]);
  const update = useCallback((patch: Partial<ChartOptions>) => {
    setOptions(current => {
      const next = { ...current, ...patch };
      try {
        window.localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(next));
      } catch {
        // Storage can be unavailable; the options still apply for this session.
      }
      return next;
    });
  }, [id]);
  const reset = useCallback(() => {
    setOptions(DEFAULT_CHART_OPTIONS);
    try {
      window.localStorage.removeItem(STORAGE_PREFIX + id);
    } catch {
      // Ignore storage failures.
    }
  }, [id]);
  return { options, update, reset };
}

export function ChartMenu({ title, options, defaultThresholds, defaultUnit, defaultShowLegend, onChange, onReset }: {
  title: string;
  options: ChartOptions;
  defaultThresholds: SensorThreshold[];
  defaultUnit: string;
  defaultShowLegend: boolean;
  onChange: (patch: Partial<ChartOptions>) => void;
  onReset: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const close = () => setMenuOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuOpen]);

  return <>
    <div className="sb-chart-menu" onPointerDown={event => event.stopPropagation()}>
      <button type="button" className="sb-chart-menu-button" aria-label={`Panel menu for ${title}`}
        aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>⋮</button>
      {menuOpen && <div className="sb-chart-menu-list" role="menu">
        <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setEditing(true); }}>Edit</button>
        <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onReset(); }}>Reset to defaults</button>
      </div>}
    </div>
    {editing && createPortal(<ChartEditorDrawer title={title} options={options} defaultThresholds={defaultThresholds}
      defaultUnit={defaultUnit} defaultShowLegend={defaultShowLegend} onChange={onChange} onReset={onReset}
      onClose={() => setEditing(false)} />, document.body)}
  </>;
}

function ChartEditorDrawer({ title, options, defaultThresholds, defaultUnit, defaultShowLegend, onChange, onReset, onClose }: {
  title: string;
  options: ChartOptions;
  defaultThresholds: SensorThreshold[];
  defaultUnit: string;
  defaultShowLegend: boolean;
  onChange: (patch: Partial<ChartOptions>) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const thresholds = options.thresholds ?? defaultThresholds;
  const setThreshold = (index: number, patch: Partial<SensorThreshold>) =>
    onChange({ thresholds: thresholds.map((item, position) => position === index ? { ...item, ...patch } : item) });
  const number = (value: string, fallback: number) => {
    const parsed = Number(value);
    return value.trim() !== '' && Number.isFinite(parsed) ? parsed : fallback;
  };

  return <aside className="sb-chart-editor" role="dialog" aria-label={`Edit ${title}`}>
    <header>
      <h3>Edit panel · {title}</h3>
      <button type="button" aria-label="Close editor" onClick={onClose}>✕</button>
    </header>
    <div className="sb-chart-editor-body">
      <section>
        <h4>Standard options</h4>
        <label>Unit
          <input type="text" value={options.unit} placeholder={defaultUnit || 'none'}
            onChange={event => onChange({ unit: event.target.value })} />
        </label>
        <label>Decimals
          <input type="number" min="0" max="10" value={options.decimals} placeholder="auto"
            onChange={event => onChange({ decimals: event.target.value })} />
        </label>
        <div className="sb-chart-editor-row">
          <label>Y-axis min
            <input type="number" value={options.yMin} placeholder="auto" onChange={event => onChange({ yMin: event.target.value })} />
          </label>
          <label>Y-axis max
            <input type="number" value={options.yMax} placeholder="auto" onChange={event => onChange({ yMax: event.target.value })} />
          </label>
        </div>
      </section>
      <section>
        <h4>Graph styles</h4>
        <label>Line width: {options.lineWidth}
          <input type="range" min="1" max="5" step="0.5" value={options.lineWidth}
            onChange={event => onChange({ lineWidth: number(event.target.value, 2) })} />
        </label>
        <label>Fill opacity: {Math.round(options.fillOpacity * 100)}%
          <input type="range" min="0" max="1" step="0.05" value={options.fillOpacity}
            onChange={event => onChange({ fillOpacity: number(event.target.value, 0.15) })} />
        </label>
        <label className="sb-chart-editor-check">
          <input type="checkbox" checked={options.showPoints} onChange={event => onChange({ showPoints: event.target.checked })} />
          Show points
        </label>
      </section>
      <section>
        <h4>Colour</h4>
        <label>Colour scheme
          <select value={options.colorMode} onChange={event => onChange({ colorMode: event.target.value as ChartOptions['colorMode'] })}>
            <option value="palette">Classic palette (by series)</option>
            <option value="single">Single colour</option>
            <option value="thresholds">From thresholds</option>
          </select>
        </label>
        {options.colorMode === 'single' && <label>Colour
          <input type="color" value={options.color} onChange={event => onChange({ color: event.target.value })} />
        </label>}
      </section>
      <section>
        <h4>Thresholds</h4>
        <label>Show thresholds
          <select value={options.thresholdStyle}
            onChange={event => onChange({ thresholdStyle: event.target.value as ChartOptions['thresholdStyle'] })}>
            <option value="lines+bands">As lines and filled regions</option>
            <option value="lines">As lines</option>
            <option value="bands">As filled regions</option>
            <option value="off">Off</option>
          </select>
        </label>
        {thresholds.map((threshold, index) => <div className="sb-chart-editor-row" key={index}>
          <input type="number" aria-label={`Threshold ${index + 1} value`} value={threshold.value}
            onChange={event => setThreshold(index, { value: number(event.target.value, threshold.value) })} />
          <select aria-label={`Threshold ${index + 1} colour`} value={threshold.tone}
            onChange={event => setThreshold(index, { tone: event.target.value as SensorThreshold['tone'] })}>
            <option value="good">Green</option>
            <option value="warning">Orange</option>
            <option value="critical">Red</option>
            <option value="neutral">Grey</option>
          </select>
          <button type="button" aria-label={`Remove threshold ${index + 1}`}
            onClick={() => onChange({ thresholds: thresholds.filter((_, position) => position !== index) })}>🗑</button>
        </div>)}
        <button type="button" className="sb-chart-editor-add" onClick={() => onChange({
          thresholds: [...thresholds, { value: thresholds.at(-1)?.value ?? 0, tone: 'warning' }],
        })}>+ Add threshold</button>
      </section>
      <section>
        <h4>Display</h4>
        <label className="sb-chart-editor-check">
          <input type="checkbox" checked={options.showLegend ?? defaultShowLegend}
            onChange={event => onChange({ showLegend: event.target.checked })} />
          Show legend table
        </label>
        <label className="sb-chart-editor-check">
          <input type="checkbox" checked={options.showSummary} onChange={event => onChange({ showSummary: event.target.checked })} />
          Show min / max / mean
        </label>
        <label className="sb-chart-editor-check">
          <input type="checkbox" checked={options.showGrid} onChange={event => onChange({ showGrid: event.target.checked })} />
          Show grid lines
        </label>
      </section>
    </div>
    <footer>
      <button type="button" onClick={onReset}>Reset to defaults</button>
      <button type="button" className="sb-chart-editor-done" onClick={onClose}>Done</button>
    </footer>
  </aside>;
}
