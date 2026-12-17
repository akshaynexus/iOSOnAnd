// Automatic upgrade reports use the existing report transport but no free
// text fields. Keep diagnostic details in the private, scanned bundle only.
import { HttpError, type AuthInfo } from './auth';
import { extractZipEntries, parseAttestation, type ReportAttestation } from './reportscan';

export const UPGRADE_MAX = 64 * 1024;
const CAUSES = new Set([
  'storage', 'timeout', 'network', 'integrity', 'companion', 'blocked',
  'unsupported', 'root', 'interrupted', 'installer', 'other',
]);
const ATTESTATION_FIELDS = ['nonce', 'sig', 'expires_at', 'difficulty', 'device_fp', 'counter'];

export function canFileUpgrade(auth: AuthInfo): boolean {
  return auth.via === 'token' && !!auth.scopes?.includes('report:write') &&
    !auth.scopes.includes('read') && !auth.scopes.includes('all');
}

export function isUpgradeField(name: string): boolean {
  return name === 'kind' || name === 'cause' || name === 'upgrade_failure';
}

function exactKeys(raw: unknown, names: string[]): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw) &&
    Object.keys(raw).length === names.length && names.every((k) => Object.hasOwn(raw, k));
}

export function upgradeMetadata(raw: Record<string, unknown>): { broken: string; attestation: ReportAttestation } {
  if (!exactKeys(raw, ['kind', 'cause', 'attestation']) || raw.kind !== 'upgrade_failure' ||
      typeof raw.cause !== 'string' || !CAUSES.has(raw.cause) || !exactKeys(raw.attestation, ATTESTATION_FIELDS)) {
    throw new HttpError(400, 'invalid upgrade report metadata');
  }
  const att = parseAttestation(JSON.stringify(raw.attestation));
  if (!att.ok || !att.value || !Number.isSafeInteger(att.value.counter) || att.value.device_fp.length !== 32) {
    throw new HttpError(400, 'invalid upgrade report attestation');
  }
  return { broken: `iOS upgrade failed: ${raw.cause}.`, attestation: att.value };
}

/** The app emits just one STORED, UTF-8 upgrade.txt. Reject a session bundle
 * even if it would pass the generic report identifier scan. */
export function checkUpgradeZip(zip: Uint8Array): void {
  const [entry] = extractZipEntries(zip, 'upgrade.txt');
  if (!entry || entry.data.length !== entry.uncompressedSize || !entry.data.length) {
    throw new Error('expected a single stored upgrade.txt');
  }
  new TextDecoder('utf-8', { fatal: true }).decode(entry.data);
}
