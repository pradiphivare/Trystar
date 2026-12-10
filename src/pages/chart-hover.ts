export type ChartPoint = { time: number; value: number };

export function formatHoverTime(time: number): string {
  const date = new Date(time);
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}:${twoDigits(date.getSeconds())}`;
}

export function nearestTimePoint<T extends ChartPoint>(points: readonly T[], time: number): T | undefined {
  if (!points.length) {
    return undefined;
  }
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].time < time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const before = points[Math.max(0, low - 1)];
  const after = points[Math.min(points.length - 1, low)];
  return Math.abs(before.time - time) <= Math.abs(after.time - time) ? before : after;
}

export function nearestSeriesPoint(
  series: ReadonlyMap<string, readonly ChartPoint[]>,
  time: number,
  pointerX: number,
  pointerY: number,
  x: (time: number) => number,
  y: (value: number) => number
): { metric: string; point: ChartPoint } | undefined {
  let closest: { metric: string; point: ChartPoint } | undefined;
  let distance = Infinity;
  for (const [metric, points] of series) {
    const point = nearestTimePoint(points, time);
    if (!point) {
      continue;
    }
    const candidate = (x(point.time) - pointerX) ** 2 + (y(point.value) - pointerY) ** 2;
    if (candidate < distance) {
      distance = candidate;
      closest = { metric, point };
    }
  }
  return closest;
}
