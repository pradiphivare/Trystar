const MAX_SENSOR_CODES_PER_REQUEST = 32;

export function sensorCodeBatches(sensorCodes: number[]): number[][] {
  const codes = [...new Set(sensorCodes)];
  if (codes.some(code => !Number.isSafeInteger(code) || code < 0 || code > 32767)) {
    throw new Error('Sensor queries require non-negative PostgreSQL smallint sensor codes.');
  }
  const batches: number[][] = [];
  for (let index = 0; index < codes.length; index += MAX_SENSOR_CODES_PER_REQUEST) {
    batches.push(codes.slice(index, index + MAX_SENSOR_CODES_PER_REQUEST));
  }
  return batches;
}
