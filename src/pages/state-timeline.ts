export type StateTransition = {
  code: number;
  name: string;
  time: number;
  state: string;
  severity: number | undefined;
};

export type StateTimelineRow = {
  code: number;
  name: string;
  segments: Array<{ start: number; end: number; state: string; severity: number | undefined }>;
};

export function timelineFraction(clientX: number, left: number, width: number): number {
  return width > 0 ? Math.max(0, Math.min(1, (clientX - left) / width)) : 0;
}

export function stateAtTime(row: StateTimelineRow, time: number): StateTimelineRow['segments'][number] | undefined {
  for (let index = row.segments.length - 1; index >= 0; index--) {
    const segment = row.segments[index];
    if (time >= segment.start && time <= segment.end) {
      return segment;
    }
  }
  return undefined;
}

export function stateTimelineRows(transitions: StateTransition[], from: number, to: number): StateTimelineRow[] {
  const grouped = new Map<number, StateTransition[]>();
  for (const transition of transitions) {
    if (transition.time < from || transition.time > to) {
      continue;
    }
    const list = grouped.get(transition.code) ?? [];
    list.push(transition);
    grouped.set(transition.code, list);
  }
  return [...grouped.entries()].map(([code, events]) => {
    events.sort((left, right) => left.time - right.time);
    const segments: StateTimelineRow['segments'] = [];
    events.forEach((event, index) => {
      const end = events[index + 1]?.time ?? to;
      const previous = segments[segments.length - 1];
      if (previous && previous.end === event.time && previous.state === event.state && previous.severity === event.severity) {
        previous.end = end;
      } else {
        segments.push({ start: event.time, end, state: event.state, severity: event.severity });
      }
    });
    return { code, name: events[0].name, segments };
  }).sort((left, right) => left.name.localeCompare(right.name) || left.code - right.code);
}
