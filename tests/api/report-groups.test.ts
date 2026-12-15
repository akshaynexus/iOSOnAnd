import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TelemetryTrends } from "../../src/components/SessionTrends";
import { PerformanceSection } from '../../src/components/ReportsDashboard';
import { PHONE_KEY, RUNTIME_VERSION } from '../../src/lib/reportGroups';
import { phoneGroupKey, phoneReportLabel, runtimeLabel } from '../../src/lib/reportLabels';

test('model families and legacy filters agree with D1, without guessing unknown model names', () => {
  const db = new Database(':memory:');
  try {
    const sql = db.prepare(`SELECT ${PHONE_KEY} AS k FROM (SELECT ? AS device_slug, ? AS device_model)`);
    for (const [model, key, label] of [
      ['SM-S931U1 (pa1q) · Android 17 (build)', 's25', 'Galaxy S25'],
      ['sm_s931u', 's25', 'Galaxy S25'],
      ['SM-S942W (m1q)', 's26', 'Galaxy S26'],
      ['SM-A556E (a55x)', 'a55', 'Galaxy A55'],
      ['SM-S911N', 's23', 'Galaxy S23'],
      ['SM-S931012', 'SM-S931012', 'SM-S931012'],
      ['Other phone · Android 17 (build)', 'Other phone', 'Other phone'],
      ['', 'unknown', 'Unknown phone'],
    ]) {
      expect(phoneGroupKey(model)).toBe(key);
      expect(sql.get(null, model)).toEqual({ k: key });
      expect(phoneReportLabel({ device_model: model })).toBe(label);
    }
    expect(sql.get('tracked', 'SM-S931U')).toEqual({ k: 'tracked' });
  } finally {
    db.close();
  }
});

test('aggregate the original sessions, deduplicating installs across build changes and preserving zero FPS', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`CREATE TABLE runs(device_slug, device_model, runtime_version, fp, fps);
      INSERT INTO runs VALUES
      ('s25', 'SM-S931B', '0.1.91', 'a', 60),
      (NULL, 'SM-S931U · Android 17 (a)', '0.1.91 / iOS 27 / k:xnu', 'b', 30),
      (NULL, 'SM-S931U · Android 17 (b)', '0.1.91', 'b', 0),
      (NULL, 'SM-S931U1', '0.1.91-beta', 'c', NULL);`);
    expect(db.query(`SELECT ${RUNTIME_VERSION} AS release, COUNT(*) AS sessions, COUNT(DISTINCT fp) AS installs,
      AVG(fps) AS avg, MIN(fps) AS min FROM runs WHERE ${PHONE_KEY} = ? GROUP BY release ORDER BY release`).all('s25')).toEqual([
      { release: '0.1.91', sessions: 3, installs: 2, avg: 30, min: 0 },
      { release: '0.1.91-beta', sessions: 1, installs: 1, avg: null, min: null },
    ]);
    expect(runtimeLabel('0.1.91 / iOS 27 / k:xnu')).toBe('0.1.91');
  } finally {
    db.close();
  }
});

test('performance comparisons rank rows, paginate and switch to releases for one phone', () => {
  const phones = Array.from({ length: 12 }, (_, i) => ({
    label: `Phone ${i}`, key: String(i), sessions: 4, fps_avg: i, fps_min: 0, installs: 2,
    panics: 0, kernel_faults: 0, host_faults: 0, jetsam: 0, crashes: 0,
  }));
  const render = (device: string | null) => renderToStaticMarkup(createElement(PerformanceSection, {
    stats: { phones, device, runtimes: [{ runtime_version: '0.1.91', sessions: 4, fps_avg: 0, fps_min: 0 }], totals: { sessions: 48 } } as any,
    summary: [],
  }));
  const all = render(null);
  expect(all).toContain('1–8 of 12 phones');
  expect(all.indexOf('Phone 11')).toBeLessThan(all.indexOf('Phone 10'));
  expect(all).not.toContain('Phone 0');
  expect(all).not.toContain('<table');
  expect(render('s25')).toContain('0.1.91');
  expect(render('s25')).toContain('0 FPS');
});

test('recent runs include case-only sessions and compare sensor readings for the same upload', () => {
  const base = { device_slug: null, device_model: 'SM-S942U1 (m1q)', created_at: '2026-12-01T12:00:00Z', runtime_version: '0.1.91 / iOS 27' };
  const reports = [
    { ...base, id: 12, metrics: { temp: { case_max_c: 37.4, battery_max_c: 0 } } },
    { ...base, id: 11, metrics: { temp: { soc_max_c: 62.3 } } },
  ];
  const html = renderToStaticMarkup(createElement(TelemetryTrends, { reports, label: 'sessions' }));
  expect(html).toContain('Peak temperature across sessions');
  expect(html).toContain('Case');
  expect(html).toContain('Battery');
  expect(html).toContain('SoC');
  expect(html).toContain('Galaxy S26');
  expect(html).toContain('37.4 °C');
  expect(html).toContain('0 °C');
  expect(html).toContain('No reading');
  expect(html).not.toContain('62.3 °C');
  const single = renderToStaticMarkup(createElement(TelemetryTrends, { reports: [{...base, id: 13, metrics: { temp: { case_max_c: 42 } } }] }));
  expect(single).toContain('42 °C');
  expect(single).not.toContain('type="range"');
});
