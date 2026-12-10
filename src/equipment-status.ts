export const EQUIPMENT_STATUS_CODES = [
  84, 85, 86, 87, 88, 89, 90, 91, 92, 96, 97, 98, 99, 112, 113,
  142, 144, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 157, 158, 159, 160, 161, 162, 163,
  164, 165, 166, 167, 168, 169, 171, 172, 173, 174, 175, 177, 179, 181, 183, 188, 189, 190, 191, 192,
  193, 195, 197, 199, 200, 201, 202, 204, 205, 208, 209, 210, 211, 213, 221, 222, 223, 224, 226, 227,
  228, 230, 231, 323, 324, 325, 327, 356,
];

const SEVERITIES = [
  { label: 'Info', color: '#5794f2' },
  { label: 'Normal', color: '#73bf69' },
  { label: 'Warning', color: '#a352cc' },
  { label: 'Minor', color: '#f2cc0c' },
  { label: 'Major', color: '#ff9830' },
  { label: 'Critical', color: '#f2495c' },
];

export function equipmentSeverity(code: number | undefined): { label: string; color: string } {
  return code !== undefined && Number.isInteger(code) && SEVERITIES[code]
    ? SEVERITIES[code]
    : { label: 'Unknown', color: '#8e9ba8' };
}

