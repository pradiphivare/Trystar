declare const sensorRules: {
  version: number;
  rules: Array<{
    id: string;
    match: { sensorCode: string; sensorName: string };
    visualization: 'gauge' | 'timeseries' | 'state-timeline' | 'status' | 'stat';
    preferTimeSeries?: boolean;
    unit?: string;
    decimals?: number;
    thresholds?: Array<{ value: number; color: string; label?: string }>;
    valueMappings?: Record<string, string>;
    metadata: {
      sensorName: string;
      group: string | null;
      sensorType: string | null;
      unit: string | null;
      exampleState: string | null;
      stateOptions: string[];
      telemetryOnly: boolean | null;
      disabled: boolean | null;
      conflictFields: string[];
      verifyInactiveIdentity?: boolean;
    };
  }>;
  fallback: Record<string, unknown>;
  notes: string[];
};

export = sensorRules;
