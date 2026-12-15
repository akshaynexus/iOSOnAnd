import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { verifiedEngine } from '../../scripts/restore-telemetry-engines.mjs';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const row = {
  runtime_version: '0.1.89',
  metrics: '{"temp":{"samples":[{"t":1,"soc":42}]},"fps":{"min":15,"avg":20.5}}',
};

test('restore only exact matches to attested performance JSON from the original runtime', () => {
  for (const engine of ['ikernel', 'gunyah', 'xnu']) {
    const raw = `{"fps":{"avg":20.5,"min":15.0},"runtime_engine":"${engine}","runtime_version":"0.1.89","temp":{"samples":[{"soc":42.0,"t":1}]}}`;
    const input = { ...row, metrics_sha256: digest(raw) };
    expect(verifiedEngine(input)).toBe(engine);
    expect(verifiedEngine({ ...input, runtime_version: '0.1.90' })).toBeNull();
    expect(verifiedEngine({ ...input, metrics: raw })).toBeNull();
    expect(verifiedEngine({ ...row, metrics_sha256: digest(raw.replace(`"runtime_engine":"${engine}",`, '')) })).toBeNull();
  }
});
