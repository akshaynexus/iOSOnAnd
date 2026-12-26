// OneiOS app reports only. A GPU family or SoC is never enough to reject a
// report. Other ports can still record their results on the same hardware.
import type { ProfileInfo, SessionInfo } from './deviceProfileVerify';
import { modelLabel } from './reportLabels';

const MODEL = /^(?:Samsung )?(?:SM[-_ ]?)?(?:A155|A165|A175|A266|A336|A346|X115|X510)(?:[A-Z]1?|0)?(?:\/DSN?)?(?:\s*\([^()]+\))?$/i;
const CODENAME = /(?:^|\()\s*(?:a15|a16|a17|a26x|a33x|a34x|gta9|gts9fewifi|lagos)\s*(?:\)|$)/i;

/** Only match identity fields. Short codenames like a15 in a marketing name
 * or in prose can refer to a different phone. */
export function knownUnsupportedDevice(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const model = modelLabel(value);
  return MODEL.test(model) || CODENAME.test(model);
}

// Old OneOS versions clipped the preflight line, sometimes mid-"floor".
// Require an actual capability failure near the Metal refusal on the same
// line. A module, loader or driver error alone is still worth reporting.
const LEGACY_REFUSAL = /\b(?:metal2vulkan-runtime refused it|hardware Metal preflight failed)\b[^\r\n"]{0,320}?\b(?:below the runtime['’]s fl(?:o|oo|oor)?|(?:lacks|missing) (?:required )?(?:VkPhysicalDevice\w*Features\.)?(?:shaderOutputLayer|shaderInt64)|maxComputeWorkGroup(?:Invocations|Size(?:\[[012]\])?) \d+, below \d+)\b/i;

export function hasGpuRefusal(text: string): boolean {
  return /\bONEIOS_GPU_UNSUPPORTED\b/i.test(text) || LEGACY_REFUSAL.test(text);
}

export interface ReportGpuEvidence {
  deviceModel: string;
  deviceSlug: string | null;
  works: string;
  broken: string;
  changed: string;
  settings?: string[];
  metrics?: Record<string, unknown>;
  profileInfo?: ProfileInfo;
  sessionInfo?: SessionInfo;
}

/** Match the same report evidence on upload and at GitHub issue creation.
 * The private profile and session fields are available on upload only. */
export function unsupportedGpuReport(report: ReportGpuEvidence): boolean {
  const { deviceModel, deviceSlug, profileInfo: profile, sessionInfo: session } = report;
  // Older OneOS clients sent the automatic profile only as settings lines.
  const setting = (key: string) => report.settings?.find(s => s.startsWith(key + '='))?.slice(key.length + 1).trim();
  if ([deviceModel, deviceSlug, profile?.model, profile?.codename, profile?.device,
       setting('auto-model'), setting('auto-codename')].some(knownUnsupportedDevice)) return true;
  const mali = [profile?.gpu_probe, setting('auto-gpu-probe'), setting('auto-gpu-renderer')]
    .some(v => typeof v === 'string' && /\bmali\b/i.test(v));
  if (mali && [profile?.vulkan_version, setting('auto-vulkan')]
    .some(v => typeof v === 'string' && /^1\.[012](?:\.\d+)?(?:,level=\d+)?$/.test(v))) return true;
  if ([report.broken, report.works, report.changed].some(hasGpuRefusal)) return true;
  // Older clients send structured failures, sometimes without report text.
  return [report.metrics?.failed, profile?.gpu_probe, profile?.raw_host_info, session?.gpu_result, session?.last_return, session?.device_checks]
    .some((v) => v != null && hasGpuRefusal(typeof v === 'string' ? v : JSON.stringify(v)));
}
