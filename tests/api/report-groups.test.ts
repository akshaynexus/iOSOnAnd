import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TelemetryTrends } from "../../src/components/SessionTrends";
import ReportDistributionCharts from '../../src/components/ReportDistributionCharts';
import ReportActivity from '../../src/components/ReportActivity';
import RuntimeFps from '../../src/components/RuntimeFps';
import { PerformanceSection, ReportFiltersBar } from '../../src/components/ReportsDashboard';
import { PHONE_KEY, RUNTIME_VERSION, GROUP_STATS_SQL, groupFilter } from '../../src/lib/reportGroups';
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

test('performance ranks one row per phone and expands all matching runtimes independently of recent engine summaries', () => {
  const phone = {
    label: 'Galaxy S25', key: 's25', sessions: 29, fps_avg: 80.1, fps_min: 0, installs: 13, reports: 2, reports_fixed: 1,
    panics: 0, kernel_faults: 0, host_faults: 0, jetsam: 0, crashes: 0,
  };
  const groups = ['0.1.91', '0.1.90', '0.1.89'].map((runtime_version, i) => ({
    ...phone, device_key: phone.key, runtime_version, sessions: [20, 9, 0][i], installs: 7, fps_avg: [82, 76, null][i],
  }));
  const render = (device: string | null) => renderToStaticMarkup(createElement(PerformanceSection, {
    stats: { phones: [phone], device, runtime: null, groups, totals: { sessions: 29, faults: 5 } } as any,
    summary: [],
  }));
  const all = render(null);
  expect(all).toContain('FPS comparison');
  expect(all).toContain('Device ranking');
  expect(all).not.toContain('role="tablist"');
  expect(all).not.toContain('aria-pressed');
  expect(all.match(/Galaxy S25/g)).toHaveLength(1);
  expect(all).toContain('29 sessions');
  expect(all).toContain('5 faults');
  expect(all).toContain('3 runtimes');
  expect(all).toContain('80.1 FPS');
  expect(all).not.toContain('0.1.91');
  expect(all).not.toContain('<table');
  const selected = render('s25');
  expect(selected).toContain('13 installs');
  expect(selected).toContain('0 FPS');
  for (const g of groups) expect(selected.split(g.runtime_version)).toHaveLength(2);
  expect(selected).toContain('2 reports (1 fixed)');
  expect(selected).not.toContain('Recent groups cover');
});

test('performance paginates devices and keeps distinct models separate', () => {
  const phones = Array.from({ length: 12 }, (_, i) => ({
    label: i === 11 ? 'Galaxy S25 Ultra' : i === 10 ? 'Galaxy S25+' : `Phone ${i}`,
    key: String(i), sessions: 4, fps_avg: i, fps_min: 0, installs: 2,
    panics: 0, kernel_faults: 0, host_faults: 0, jetsam: 0, crashes: 0,
  }));
  const all = renderToStaticMarkup(createElement(PerformanceSection, {
    stats: { phones, device: null, runtime: null, groups: [], totals: { sessions: 48, faults: 0 } } as any,
    summary: [],
  }));
  expect(all).toContain('1–9 of 12 devices');
  expect(all).toContain('Galaxy S25+');
  expect(all.indexOf('Galaxy S25 Ultra')).toBeLessThan(all.indexOf('Galaxy S25+'));
  expect(all).not.toContain('Phone 0');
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

test('pair statistics combine original measurements across engines and include report-only releases', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`CREATE TABLE telemetry(device_slug, device_model, runtime_version, device_fp, created_at, metrics);
      CREATE TABLE reports AS SELECT *, NULL AS issue_state FROM telemetry WHERE 0;
      INSERT INTO telemetry VALUES
        ('s25', 'SM-S931B', '1.0', 'a', '2026-01-01', '{"fps":{"avg":60,"min":20,"max":92.5},"runtime_engine":"xnu"}'),
        (NULL, 'SM-S931U', '1.0 / iOS 27', 'b', '2026-01-03', '{"fps":{"avg":0,"min":0,"max":0},"runtime_engine":"gunyah"}'),
        ('s25', 'SM-S931B', '1.0', 'a', '2026-01-02', '{"fps":{"avg":60,"min":20},"runtime_engine":"xnu"}'),
        ('s25', 'SM-S931B', '2.0', 'a', '2026-01-05', '{"fps":{"avg":15,"max":"bad"}}'),
        ('s26', 'SM-S942W', '1.0', 'c', '2026-01-06', '{"fps":{"avg":0,"max":0}}');
      INSERT INTO reports VALUES
        (NULL, 'SM-S931U1', '1.0 / iOS 27', 'b', '2026-01-04', '{"fps":{"avg":99,"max":200}}', 'completed'),
        ('s25', 'SM-S931B', '', '', '2026-01-08', '{}', 'open');`);
    const pairs = db.query(GROUP_STATS_SQL).all();
    expect(pairs).toHaveLength(4);
    expect(pairs[0]).toMatchObject({ device_key: 's25', runtime_version: '1.0', sessions: 3, installs: 2, fps_avg: 40, fps_min: 0, fps_max: 92.5, reports: 1, reports_fixed: 1 });
    expect(pairs[3]).toMatchObject({ runtime_version: '', sessions: 0, installs: 0, reports: 1, reports_fixed: 0, fps_avg: null, fps_max: null });
    expect(pairs.find((p: any) => p.device_key === 's26')).toMatchObject({ fps_max: 0 });
    expect(pairs.find((p: any) => p.runtime_version === '2.0')).toMatchObject({ fps_max: null });
    for (const [device, release, n] of [['s25', '1.0', 3], [null, '1.0', 4], ['s25', null, 4], ['s25', '', 0]] as const) {
      const { where, values } = groupFilter(device, release);
      expect(db.query(`SELECT COUNT(*) AS n FROM telemetry ${where}`).get(...values)).toEqual({ n });
    }
  } finally {
    db.close();
  }
});

test('FPS charts align sparse device readings and preserve genuine zeros', () => {
  const base = { device_key: 's25', label: 'Galaxy S25', runtime_version: '0.1.10', sessions: 1,
    installs: 1, reports: 0, reports_fixed: 0, fps_avg: 0, fps_min: 0, fps_max: 120.2, faults: 0, last_at: '' };
  const html = renderToStaticMarkup(createElement(RuntimeFps, { groups: [
    base,
    { ...base, device_key: 's26', label: 'Galaxy S26', runtime_version: '0.1.9' },
    { ...base, runtime_version: '0.1.9', fps_max: null },
    { ...base, runtime_version: '0.1.11', sessions: 0, reports: 1, fps_avg: null, fps_max: null },
  ] }));
  expect(html).toContain('Average FPS');
  expect(html).toContain('Highest FPS');
  expect(html).toContain('120.2');
  expect(html).toContain('No reading');
  expect(html.indexOf('0.1.9')).toBeLessThan(html.indexOf('0.1.10'));
  expect(html).not.toContain('0.1.11');
  expect(html.match(/Galaxy S25/g)).toHaveLength(1);
  expect(renderToStaticMarkup(createElement(RuntimeFps, { groups: [] }))).toContain('No FPS readings');
});

test('report filters and trend metrics are selects within the main view', () => {
  const filters = renderToStaticMarkup(createElement(ReportFiltersBar, { value: { state: 'completed' }, onChange: () => {} }));
  expect(filters).toMatch(/<select\b[^>]*\baria-label="Report status"/);
  expect(filters).toContain('value="completed" selected=""');
  expect(filters).not.toContain('aria-pressed');
  const reports = [{ id: 1, created_at: '2026-12-01T12:00:00Z', device_slug: null, device_model: 'SM-S931B', runtime_version: '1.0',
    metrics: { temp: { case_max_c: 30 }, fps: { avg: 45 } } }];
  const trends = renderToStaticMarkup(createElement(TelemetryTrends, { reports }));
  expect(trends).toContain('<select');
  expect(trends).toContain('Frame rate</option>');
  expect(trends).not.toContain('role="tablist"');
});

test('overview uses distinct phone totals and switches to runtimes for a selected phone', () => {
  const phone = { key: 's25', label: 'Galaxy S25', sessions: 23, installs: 9, fps_avg: 0, fps_max: 60 };
  const groups = ['0.1.89', '0.1.90'].map((runtime_version) => ({
    ...phone, device_key: phone.key, runtime_version, installs: 6, sessions: 12,
  }));
  const render = (device: string | null) => renderToStaticMarkup(createElement(ReportDistributionCharts, {
    stats: { phones: [phone, { ...phone, key: 's26', label: 'Galaxy S26', sessions: 1, installs: 1, fps_avg: null }],
      device, runtime: null, groups, downloads: { repo: 'owner/repo', releases: [] } } as any,
    onGroup: () => {}, onCompare: () => {},
  }));
  const overview = render(null);
  expect(overview.match(/Galaxy S25/g)).toHaveLength(1);
  expect(overview.match(/23 sessions/g)).toHaveLength(1);
  expect(overview).toContain('9 installs');
  expect(overview).toContain('0 avg FPS');
  expect(overview).toContain('No FPS data');
  expect(overview).not.toContain('role="tablist"');
  const filtered = render('s25');
  expect(filtered).toContain('Runtime activity');
  expect(filtered).not.toContain('Galaxy S25');
  for (const g of groups) expect(filtered.split(g.runtime_version)).toHaveLength(2);
});

test('daily activity combines all report states and handles an empty period', () => {
  const daily = [{ day: '2026-12-10', sessions: 13, new_installs: 7,
    reports_open: 3, reports_fixed: 2, reports_closed: 1, reports_pending: 2 }];
  const html = renderToStaticMarkup(createElement(ReportActivity, { daily, range: null }));
  expect(html).toContain('All metrics');
  expect(html).toContain('>13</dd>');
  expect(html).toContain('>7</dd>');
  expect(html).toContain('>8</dd>');
  expect(renderToStaticMarkup(createElement(ReportActivity, { daily: [], range: null }))).toContain('No activity');
});
