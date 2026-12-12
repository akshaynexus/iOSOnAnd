// The average of the reported peak for a sensor, across matching opt-in sessions.
export const THERMAL_SENSORS = ['soc', 'case', 'battery'] as const;
export type ThermalSensor = (typeof THERMAL_SENSORS)[number];
export const THERMAL_MIN_DEVICES = 3;
type ThermalPeak = { avg_peak_c: number; sessions: number };
export type ThermalPeaks = Record<ThermalSensor, ThermalPeak | null>;

// Use the same projection for phone and runtime groups. Gate each sensor separately:
// another install in the group without that sensor must not make its peak public.
export const THERMAL_PEAKS_SQL = THERMAL_SENSORS.flatMap((sensor) => {
  const path = `'$.temp.${sensor}_max_c'`;
  const value = `json_extract(metrics, ${path})`;
  const valid = `device_fp != '' AND json_type(metrics, ${path}) IN ('integer', 'real') AND ${value} BETWEEN 0 AND 150`;
  const min = `COUNT(DISTINCT CASE WHEN ${valid} THEN device_fp END) >= ${THERMAL_MIN_DEVICES}`;
  return [
    `CASE WHEN ${min} THEN AVG(CASE WHEN ${valid} THEN ${value} END) END AS thermal_${sensor}_avg`,
    `CASE WHEN ${min} THEN COUNT(CASE WHEN ${valid} THEN 1 END) END AS thermal_${sensor}_sessions`,
  ];
}).join(', ');

export function thermalPeaks(row: Record<string, unknown> = {}): ThermalPeaks {
  const peak = (sensor: ThermalSensor): ThermalPeak | null => {
    const avg = row[`thermal_${sensor}_avg`];
    const sessions = row[`thermal_${sensor}_sessions`];
    return typeof avg === 'number' && Number.isFinite(avg) && typeof sessions === 'number' && sessions >= THERMAL_MIN_DEVICES
      ? { avg_peak_c: Math.round(avg * 10) / 10, sessions }
      : null;
  };
  return { soc: peak('soc'), case: peak('case'), battery: peak('battery') };
}
