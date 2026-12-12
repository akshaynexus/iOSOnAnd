import { test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { THERMAL_PEAKS_SQL, thermalPeaks } from '../../src/lib/thermalPeaks';

test('thermal aggregates count only valid readings and gate each sensor per group', () => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE telemetry (phone TEXT, runtime TEXT, device_fp TEXT, metrics TEXT)');
    const add = db.prepare('INSERT INTO telemetry VALUES (?, ?, ?, ?)');
    const row = (phone: string, runtime: string, fp: string, temp: Record<string, unknown>) =>
      add.run(phone, runtime, fp, JSON.stringify({ temp }));
    row('alpha', '1', 'a', { soc_max_c: 90, case_max_c: 41, battery_max_c: 39 });
    row('alpha', '1', 'a', { soc_max_c: 92, case_max_c: 42, battery_max_c: 40 });
    row('alpha', '1', 'b', { soc_max_c: 94, case_max_c: 43, battery_max_c: 38 });
    row('alpha', '1', 'c', { soc_max_c: 96, case_max_c: '44', battery_max_c: 37 });
    row('alpha', '1', 'd', { soc_max_c: null, case_max_c: 999, battery_max_c: false });
    row('alpha', '1', '', { soc_max_c: 120, case_max_c: 51, battery_max_c: 47 });
    row('alpha', '2', 'a', { soc_max_c: 75, case_max_c: 38, battery_max_c: 34 });
    row('beta', '2', 'e', { soc_max_c: 66, case_max_c: 40 });
    row('beta', '2', 'f', { soc_max_c: 63, case_max_c: 41 });
    const byRuntime = db.prepare(`SELECT runtime, ${THERMAL_PEAKS_SQL} FROM telemetry WHERE phone = ? GROUP BY runtime ORDER BY runtime`).all('alpha');
    assert.deepEqual(byRuntime.map((r) => thermalPeaks(r as Record<string, unknown>)), [
      { soc: { avg_peak_c: 93, sessions: 4 }, case: null, battery: { avg_peak_c: 38.5, sessions: 4 } },
      { soc: null, case: null, battery: null },
    ]);
    const byPhone = db.prepare(`SELECT phone, ${THERMAL_PEAKS_SQL} FROM telemetry GROUP BY phone ORDER BY phone`).all();
    assert.deepEqual(byPhone.map((r) => thermalPeaks(r as Record<string, unknown>)), [
      { soc: { avg_peak_c: 89.4, sessions: 5 }, case: null, battery: { avg_peak_c: 37.6, sessions: 5 } },
      { soc: null, case: null, battery: null },
    ]);
    assert.doesNotMatch(JSON.stringify(byPhone), /device_fp|metrics|soc_max_c/);
  } finally {
    db.close();
  }
});
