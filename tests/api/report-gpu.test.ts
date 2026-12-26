import { expect, test } from 'bun:test';
import { hasGpuRefusal, knownUnsupportedDevice, unsupportedGpuReport } from '../../src/lib/reportGpu';
import { scanBundleArchive, scanChunk } from '../../src/lib/reportscan';

const report = { deviceModel: 'unknown', deviceSlug: null, works: '', broken: '', changed: '' };
const preflight = 'hardware Metal preflight failed: Could not open module param file ... | ... reims-vgpu: MTLCreateSystemDefaultDevice: ';
const refusal = "metal2vulkan-runtime refused it (Mali-G68 MC4: the device is below the runtime's floor: it lacks VkPhysicalDeviceVulkan12Features.shaderOutputLayer; maxComputeWorkGroupInvocations 512, below 1024; maxCom";
const clipped = "metal2vulkan-runtime refused it (Mali-G57 MC2: the device is below the runtime's fl";

test('OneiOS blocks confirmed models, region codes and exact codenames without a log', () => {
  for (const model of [
    'SM-A346', 'Samsung SM-A346E/DS · Android 16 (36)', 'A346E', 'SM_A346B', 'sm-a266u1',
    'A266B/DS', 'X115', 'SM-X510', 'SM-X115', 'SM-A155F', 'SM-A165F', 'SM-A175F', 'SM-A336B', 'moto g(60)s (lagos)',
  ]) expect(unsupportedGpuReport({ ...report, deviceModel: model }), model).toBe(true);
  for (const deviceSlug of ['a34x', 'a26x', 'gts9fewifi', 'gta9', 'a15', 'a16', 'a17', 'a33x', 'lagos']) {
    expect(unsupportedGpuReport({ ...report, deviceSlug }), deviceSlug).toBe(true);
    expect(knownUnsupportedDevice(deviceSlug.toUpperCase()), deviceSlug).toBe(true);
  }
  expect(unsupportedGpuReport({ ...report, profileInfo: { codename: 'a34x' } })).toBe(true);
  expect(unsupportedGpuReport({ ...report, profileInfo: { model: 'SM-X115' } })).toBe(true);
});

test('old OneOS settings and private profiles require both Mali and a known Vulkan version below 1.3', () => {
  const from = (...settings: string[]) => unsupportedGpuReport({ ...report, settings });
  expect(from('auto-model=SM-A346E')).toBe(true);
  expect(from('auto-codename=gta9')).toBe(true);
  expect(from('auto-gpu-probe=mali-proprietary', 'auto-vulkan=1.1.0,level=1')).toBe(true);
  expect(from('auto-gpu-renderer=Mali-G68 MC4', 'auto-vulkan=1.2')).toBe(true);
  expect(unsupportedGpuReport({ ...report, profileInfo: { gpu_probe: 'drm-mali', vulkan_version: '1.2.0' } })).toBe(true);
  for (const version of ['1.3.0', '1.10.0', 'level=1', '1.2?', 'unknown']) {
    expect(from('auto-gpu-probe=mali-proprietary', 'auto-vulkan=' + version)).toBe(false);
  }
  expect(from('auto-gpu-probe=drm-amdgpu', 'auto-vulkan=1.1.0,level=1')).toBe(false);
  expect(from('previous-auto-model=SM-A346E', 'auto-vulkan=1.1.0')).toBe(false);
});

test('marker and explicit old capability refusals can be the only evidence', () => {
  expect(unsupportedGpuReport({ ...report, broken: 'OneOS: ONEIOS_GPU_UNSUPPORTED' })).toBe(true);
  expect(unsupportedGpuReport({ ...report, broken: preflight + refusal })).toBe(true);
  expect(unsupportedGpuReport({ ...report, changed: clipped })).toBe(true);
  expect(unsupportedGpuReport({ ...report, metrics: { failed: [{ part: 'boot', detail: clipped }] } })).toBe(true);
  expect(unsupportedGpuReport({ ...report, sessionInfo: { last_return: { reason: refusal } } })).toBe(true);
  expect(unsupportedGpuReport({ ...report, profileInfo: { gpu_probe: { error: 'ONEIOS_GPU_UNSUPPORTED' } } })).toBe(true);
  expect(hasGpuRefusal(preflight + 'it lacks VkPhysicalDeviceVulkan12Features.shaderOutputLayer')).toBe(true);
  expect(hasGpuRefusal(preflight + 'it lacks VkPhysicalDeviceFeatures.shaderInt64')).toBe(true);
  expect(hasGpuRefusal(preflight + 'maxComputeWorkGroupInvocations 512, below 1024')).toBe(true);
});

test('other models, Mali and SoC names, driver errors and unrelated failures remain reportable', () => {
  for (const model of [
    'SM-A156B (a15x)', 'SM-A166B', 'SM-A176', 'SM-A3467', 'SM-X516B', 'SM-X110', 'gta9p',
    'OPPO A15', 'lagos2', 'SM-S928B (e3q)', 'Mali-G57 MC2', 'Dimensity 1080', 'Exynos 1380',
    'fork-SM-A346E', 'SM-A346EXXUGGZJ9',
  ]) expect(knownUnsupportedDevice(model), model).toBe(false);
  for (const broken of [
    'SM-A346E was the previous phone. Wi-Fi drops on this one.',
    'Mali-G68 MC4 display artifacts', 'ONEIOS_GPU_UNSUPPORTED_EXTRA',
    preflight + 'vkCreateDevice failed: VK_ERROR_DEVICE_LOST',
    preflight + 'metal2vulkan-runtime refused it (Mali-G57 MC2: failed to load driver)',
    'maxComputeWorkGroupInvocations 512, below 1024',
    'hardware Metal preflight failed: dlopen\nunrelated: missing shaderOutputLayer',
  ]) expect(unsupportedGpuReport({ ...report, broken }), broken).toBe(false);
});

test('the archive inspector sees split refusals and leaves the privacy-only scan unchanged', async () => {
  let found = false;
  const inspect = (text: string) => { found ||= hasGpuRefusal(text); };
  const first = scanChunk(preflight + clipped.slice(0, 20), '', inspect);
  expect(found).toBe(false);
  scanChunk(clipped.slice(20), first.carry, inspect);
  expect(found).toBe(true);
  found = false;
  const bytes = Bun.gzipSync(new TextEncoder().encode('x'.repeat(65530) + ' ONEIOS_GPU_UNSUPPORTED\n'));
  expect(await scanBundleArchive(bytes, 'gzip', inspect)).toEqual([]);
  expect(found).toBe(true);
  expect(await scanBundleArchive(bytes, 'gzip')).toEqual([]);
});
