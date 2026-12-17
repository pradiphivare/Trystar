type SensorGroup = 'stat' | 'chart' | 'visual';
type GroupablePanel = { group?: SensorGroup };

export function siteStatusPanelIds(
  order: string[],
  panels: ReadonlyMap<string, GroupablePanel>
): string[] {
  return order.filter(id => panels.get(id)?.group === 'stat');
}

export function orderGlobalPanels<T extends { id: string }>(panels: T[]): T[] {
  const order = [
    'total-fuel', 'average-fuel', 'power-draw', 'power-factor', 'power-reporting', 'ac-availability',
    'dc-availability',
    'fuel-trend', 'power-trend', 'measurement-battery-voltage',
    'measurement-phase-voltage', 'measurement-phase-current', 'measurement-phase-voltage-imbalance',
    'measurement-phase-current-imbalance', 'measurement-frequency',
    'fuel-by-site', 'power-by-site', 'ac-energy-by-site', 'battery-voltage-by-site',
    'generator-sites', 'measurement-runtime',
    'measurement-temperature-c', 'measurement-temperature-f',
  ];
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...panels].sort((left, right) => (rank.get(left.id) ?? order.length) - (rank.get(right.id) ?? order.length));
}

export function canCombineSiteLayouts(
  measurements: { start: number; end: number } | undefined,
  sensors: { start: number; split: number; end: number } | undefined
): boolean {
  return !!measurements && !!sensors && measurements.end === sensors.start && sensors.end > sensors.split;
}

export function measurementRowRange(
  order: string[],
  panels: ReadonlyMap<string, { rowGroup?: string; columns: number }>,
  sizes: Readonly<Record<string, { columns: number; customWidth?: boolean }>>
): { start: number; end: number } | undefined {
  const start = order.findIndex(id => panels.get(id)?.rowGroup === 'site-measurements');
  if (start < 0) {
    return undefined;
  }
  let end = start;
  while (panels.get(order[end])?.rowGroup === 'site-measurements') {
    const panel = panels.get(order[end])!;
    const size = sizes[order[end]];
    if (size && (size.customWidth || size.columns !== panel.columns)) {
      return undefined;
    }
    end++;
  }
  return end > start ? { start, end } : undefined;
}

export function reconcilePanelOrder(
  savedOrder: string[],
  panels: Array<{ id: string; insertAfter?: string }>
): string[] {
  const ids = new Set(panels.map(panel => panel.id));
  const order = savedOrder.filter(id => ids.has(id));
  panels.forEach(panel => {
    if (!order.includes(panel.id)) {
      const anchor = panel.insertAfter ? order.indexOf(panel.insertAfter) : -1;
      if (anchor >= 0) {
        order.splice(anchor + 1, 0, panel.id);
      } else {
        order.push(panel.id);
      }
    }
  });
  return order;
}

const sensorCategoryOrder = ['electrical', 'battery', 'generator', 'fuel', 'environmental', 'door', 'status', 'general'];

export function compareSensorCategories(left: string, right: string): number {
  const rank = (category: string) => {
    const index = sensorCategoryOrder.indexOf(category);
    return index < 0 ? sensorCategoryOrder.length : index;
  };
  return rank(left) - rank(right);
}

export function sensorPanelColumns(visualization: 'stat' | 'status' | 'timeseries' | 'timeline' | 'gauge', visualCount: number): number {
  if (visualization === 'stat' || visualization === 'status') {
    return 2;
  }
  if (visualCount <= 4) {
    return Math.floor(12 / Math.max(visualCount, 1));
  }
  return 2;
}

export function sensorLayoutRange(
  order: string[],
  panels: ReadonlyMap<string, GroupablePanel>,
  sizes: Readonly<Record<string, { columns: number }>>
): { start: number; split: number; end: number } | undefined {
  const start = order.findIndex(id => panels.get(id)?.group !== undefined);
  if (start < 0 || panels.get(order[start])?.group !== 'stat') {
    return undefined;
  }
  let split = start;
  while (panels.get(order[split])?.group === 'stat') {
    if (sizes[order[split]] && sizes[order[split]].columns !== 2) {
      return undefined;
    }
    split++;
  }
  let end = split;
  while (panels.get(order[end])?.group === 'chart' || panels.get(order[end])?.group === 'visual') {
    end++;
  }
  if (order.slice(end).some(id => panels.get(id)?.group !== undefined)) {
    return undefined;
  }
  return { start, split, end };
}
