// tests/api/unit.test.ts — the dependency-free upload and repo-proof helpers,
// run under bun without a tracker:
//   src/lib/multipart.ts  the streaming multipart parser (chunk boundaries,
//                         fields, the file part, limits, malformed bodies)
//   src/lib/sniff.ts      magic bytes and image sizes
//   src/lib/repoproof.ts  the .iosonand-verify check, with a stubbed fetch
//                         (the success path needs no GitHub push here)
//   src/lib/ratebuckets.ts which rate-limit bucket a request counts against,
//                         and that its limits match wrangler.jsonc
//   src/lib/releaseCounts.ts the release download counts per asset kind
//                         (checksums left out) and the cached summary read back

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MultipartError, boundaryOf, indexOfBytes, parseMultipart } from '../../src/lib/multipart';
import { imageSize, sniff } from '../../src/lib/sniff';
import { checkProofFile } from '../../src/lib/repoproof';
import { BUCKETS, bucketFor } from '../../src/lib/ratebuckets';
import { gpuFamily, gpuInfo, gpuMatches, gpuOfSoc } from '../../src/lib/gpu';
import { classifyUse, groupUses, shortUseRole } from '../../src/lib/repoUses';
import { newerVersion } from '../../src/lib/version';
import { assetKind, parseCachedReleases, summarizeReleases } from '../../src/lib/releaseCounts';
import { agentPrompt, continuePrompt, portPrompt, trackerSupportPrompt } from '../../src/lib/agentPrompt';
import { PROJECTS } from '../../src/lib/projects';

describe('GPU from the chip', () => {
  test('chips map to their GPU by part number or name; unknown chips stay empty', () => {
    expect(gpuOfSoc('Snapdragon 695 (SM6375)')).toBe('Adreno 619');
    expect(gpuOfSoc('Snapdragon 860 (SM8150-AC)')).toBe('Adreno 640');
    expect(gpuOfSoc('Snapdragon 865+ (SM8250-AB)')).toBe('Adreno 650');
    expect(gpuOfSoc('Snapdragon 8s Gen 3 (SM8635)')).toBe('Adreno 735');
    expect(gpuOfSoc('Snapdragon 8 Elite Gen 5 for Galaxy (SM8850)')).toBe('Adreno 840');
    expect(gpuOfSoc('Tensor G2 (GS201)')).toBe('Mali-G710 MP7');
    expect(gpuOfSoc('Helio P35 (MT6765)')).toBe('PowerVR GE8320');
    expect(gpuOfSoc('Exynos 2400')).toBe('Xclipse 940');
    expect(gpuOfSoc('Snapdragon 712 (SDM710)')).toBe('Adreno 616');
    expect(gpuOfSoc('Snapdragon 7s Gen 3 (SM7635)')).toBe('Adreno 810');
    expect(gpuOfSoc('MediaTek')).toBe('');
    expect(gpuOfSoc('')).toBe('');
  });
  test('families and drivers', () => {
    expect(gpuFamily('Adreno 619')).toEqual({ family: 'Adreno 6xx', driver: 'freedreno / Turnip (msm)' });
    expect(gpuFamily('Adreno 506').driver).toBe('freedreno (msm)');
    expect(gpuFamily('Mali-G57 MC2').family).toBe('Mali Valhall (JM)');
    expect(gpuFamily('Mali-G710 MP7')).toEqual({ family: 'Mali Valhall (CSF)', driver: 'Panthor' });
    expect(gpuFamily('Mali-G310 V2').family).toBe('Mali Valhall (CSF)');
    expect(gpuFamily('Mali-G52 MC2').family).toBe('Mali Bifrost');
    expect(gpuFamily('Mali-400 MP4').driver).toBe('Lima');
    expect(gpuFamily('Immortalis-G720 MC12').family).toBe('Mali 5th gen and later');
  });
  test("the device's own gpu wins; matching by model or family", () => {
    expect(gpuInfo({ soc: 'Snapdragon 845 (SDM845)' })).toMatchObject({ gpu: 'Adreno 630', gpu_source: 'chip', gpu_family: 'Adreno 6xx' });
    expect(gpuInfo({ soc: 'Snapdragon 845', gpu: 'Adreno 999' }).gpu_source).toBe('device');
    expect(gpuInfo({ soc: 'MediaTek' })).toMatchObject({ gpu: '', gpu_source: '', gpu_family: '' });
    const i = gpuInfo({ soc: 'Snapdragon 695' });
    for (const q of ['Adreno 619', 'adreno 6xx', 'adreno']) expect(gpuMatches(i, q)).toBe(true);
    for (const q of ['Adreno 618', 'Mali', '']) expect(gpuMatches(i, q)).toBe(false);
  });
});

describe('rate-limit buckets', () => {
  test('each request type lands in the right bucket', () => {
    expect(bucketFor('GET', '/api/devices')).toBe('read');
    expect(bucketFor('HEAD', '/api/auth/me')).toBe('read');
    for (const p of ['login', 'signup', 'register', 'link', 'password', 'password-reset', 'password-reset/confirm', 'gh-verify']) {
      expect(bucketFor('POST', `/api/auth/${p}`)).toBe('auth');
    }
    expect(bucketFor('POST', '/api/reddit/fetch')).toBe('expensive');
    expect(bucketFor('POST', '/api/repos/claim')).toBe('expensive');
    expect(bucketFor('POST', '/api/repos/claim/12/verify')).toBe('expensive');
    expect(bucketFor('POST', '/api/media')).toBe('upload');
    expect(bucketFor('DELETE', '/api/media/3')).toBe('write');
    expect(bucketFor('PUT', '/api/status/s24/display')).toBe('write');
    expect(bucketFor('POST', '/api/auth/logout')).toBe('write');
  });

  test('BUCKETS match the ratelimits bindings in wrangler.jsonc', () => {
    const text = readFileSync(path.join(import.meta.dir, '..', '..', 'wrangler.jsonc'), 'utf8');
    const bindings = new Map<string, number>();
    for (const m of text.matchAll(/"name":\s*"(RL_[A-Z_]+)"[^}]*?"limit":\s*(\d+),\s*"period":\s*(\d+)/g)) {
      expect(m[3]).toBe('60');
      bindings.set(m[1], Number(m[2]));
    }
    for (const { binding, limit } of Object.values(BUCKETS)) expect(bindings.get(binding)).toBe(limit);
    expect(bindings.size).toBe(Object.keys(BUCKETS).length);
  });
});

/** A stream that yields `bytes` in pieces of `size` (to cross every boundary). */
function streamOf(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let o = 0;
  return new ReadableStream({
    pull(c) {
      if (o >= bytes.length) return c.close();
      c.enqueue(bytes.slice(o, o + size));
      o += size;
    },
  });
}

async function encode(fd: FormData): Promise<{ bytes: Uint8Array; boundary: string }> {
  const r = new Response(fd);
  const boundary = boundaryOf(r.headers.get('content-type'))!;
  return { bytes: new Uint8Array(await r.arrayBuffer()), boundary };
}

async function parse(bytes: Uint8Array, boundary: string, size: number, limits = {}) {
  const fields: Record<string, string> = {};
  const files: Array<{ name: string; filename: string; type: string; data: number[] }> = [];
  await parseMultipart(
    streamOf(bytes, size),
    boundary,
    {
      field: (n, v) => void (fields[n] = v),
      fileStart: (p) => void files.push({ name: p.name, filename: p.filename, type: p.contentType, data: [] }),
      fileData: (c) => void files[files.length - 1].data.push(...c),
      fileEnd: () => {},
    },
    limits,
  );
  return { fields, files };
}

describe('multipart parser', () => {
  test('fields and a binary file survive any chunking', async () => {
    const payload = new Uint8Array(5000).map((_, i) => (i * 7) % 256);
    // Put the delimiter's own bytes inside the file to test false matches.
    payload.set(new TextEncoder().encode('\r\n--not-the-boundary'), 100);
    const fd = new FormData();
    fd.append('device', 's24-ultra');
    fd.append('caption', 'héllo "quoted"\r\nline two');
    fd.append('file', new Blob([payload], { type: 'image/png' }), 'shot.png');
    const { bytes, boundary } = await encode(fd);
    for (const size of [1, 2, 3, 7, 64, 1000, bytes.length]) {
      const { fields, files } = await parse(bytes, boundary, size);
      expect(fields, `chunk ${size}`).toEqual({ device: 's24-ultra', caption: 'héllo "quoted"\r\nline two' });
      expect(files.length).toBe(1);
      expect(files[0]).toMatchObject({ name: 'file', filename: 'shot.png', type: 'image/png' });
      expect(files[0].data.length).toBe(payload.length);
      expect(Buffer.from(files[0].data).equals(Buffer.from(payload))).toBe(true);
    }
  });

  test('limits and malformed bodies are 400 MultipartError', async () => {
    const fd = new FormData();
    fd.append('caption', 'x'.repeat(100));
    const { bytes, boundary } = await encode(fd);
    await expect(parse(bytes, boundary, 16, { maxFieldBytes: 50 })).rejects.toBeInstanceOf(MultipartError);
    await expect(parse(bytes.slice(0, bytes.length - 10), boundary, 16)).rejects.toThrow(/ends early/);
    await expect(parse(new TextEncoder().encode('no boundary here'), boundary, 4)).rejects.toThrow(/boundary/);
    const many = new FormData();
    for (let i = 0; i < 5; i++) many.append(`f${i}`, 'v');
    const m = await encode(many);
    await expect(parse(m.bytes, m.boundary, 32, { maxParts: 3 })).rejects.toThrow(/more than 3/);
  });

  test('boundaryOf and indexOfBytes', () => {
    expect(boundaryOf('multipart/form-data; boundary=abc')).toBe('abc');
    expect(boundaryOf('multipart/form-data; boundary="a b"')).toBe('a b');
    expect(boundaryOf('application/json')).toBeNull();
    expect(boundaryOf(null)).toBeNull();
    const hay = new TextEncoder().encode('aab--xab--x');
    expect(indexOfBytes(hay, new TextEncoder().encode('b--x'))).toBe(2);
    expect(indexOfBytes(hay, new TextEncoder().encode('b--x'), 3)).toBe(7);
    expect(indexOfBytes(hay, new TextEncoder().encode('zz'))).toBe(-1);
  });
});

describe('sniff', () => {
  const b = (...x: Array<number | string>) =>
    new Uint8Array(x.flatMap((v) => (typeof v === 'string' ? [...v].map((c) => c.charCodeAt(0)) : [v])));
  test('allowed types by magic bytes', () => {
    expect(sniff(b(0xff, 0xd8, 0xff, 0xe0))?.type).toBe('image/jpeg');
    expect(sniff(b(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))?.type).toBe('image/png');
    expect(sniff(b('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))?.type).toBe('image/webp');
    expect(sniff(b(0, 0, 0, 0x1c, 'ftypavif', 0, 0, 0, 0, 'avifmif1miaf'))?.type).toBe('image/avif');
    expect(sniff(b(0, 0, 0, 0x18, 'ftypisom', 0, 0, 2, 0, 'isomiso2'))?.type).toBe('video/mp4');
    expect(sniff(b(0, 0, 0, 0x14, 'ftypqt  ', 0, 0, 0, 0, 'qt  '))?.type).toBe('video/quicktime');
    expect(sniff(b(0, 0, 0, 8, 'moov'))?.type).toBe('video/quicktime');
    expect(sniff(b(0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84, 'webm'))?.type).toBe('video/webm');
  });
  test('everything else is refused', () => {
    expect(sniff(b('GIF89a'))).toBeNull();
    expect(sniff(b('<svg xmlns'))).toBeNull();
    expect(sniff(b(0, 0, 0, 0x18, 'ftypheic', 0, 0, 0, 0, 'mif1heic'))).toBeNull();
    expect(sniff(b(0x1a, 0x45, 0xdf, 0xa3, 'matroska'))).toBeNull();
    expect(sniff(b('%PDF-1.7'))).toBeNull();
    expect(sniff(new Uint8Array(0))).toBeNull();
  });
  test('image sizes', () => {
    const png = b(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 'IHDR', 0, 0, 5, 0, 0, 0, 2, 0xd0);
    expect(imageSize('image/png', png)).toEqual({ width: 1280, height: 720 });
    // SOI, APP0 (len 16), SOF0: height 0x0438 = 1080, width 0x0780 = 1920.
    const jpg = b(0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, 0x04, 0x38, 0x07, 0x80, 3);
    expect(imageSize('image/jpeg', jpg)).toEqual({ width: 1920, height: 1080 });
    const vp8x = b('RIFF', 0, 0, 0, 0, 'WEBPVP8X', 10, 0, 0, 0, 0, 0, 0, 0, 0x7f, 0x02, 0, 0xdf, 0x01, 0);
    expect(imageSize('image/webp', vp8x)).toEqual({ width: 640, height: 480 });
    expect(imageSize('image/png', b(1, 2, 3))).toBeNull();
  });
});

describe('repo proof file (stubbed fetch)', () => {
  const NONCE = 'iosonand-verify-abc123';
  const stub = (answers: Record<string, () => Response>) => {
    const seen: string[] = [];
    const f = async (url: string) => {
      seen.push(url);
      for (const [k, v] of Object.entries(answers)) if (url.startsWith(k)) return v();
      return new Response('Not Found', { status: 404 });
    };
    return { f, seen };
  };

  test('the raw file with the nonce (and a trailing newline) proves the claim', async () => {
    const { f, seen } = stub({ 'https://raw.githubusercontent.com/me/port/HEAD/.iosonand-verify': () => new Response(`${NONCE}\n`) });
    const r = await checkProofFile('me/port', NONCE, { fetch: f });
    expect(r.ok).toBe(true);
    expect(seen).toEqual(['https://raw.githubusercontent.com/me/port/HEAD/.iosonand-verify']);
  });

  test('a stale raw answer falls back to the contents API', async () => {
    const { f, seen } = stub({
      'https://raw.githubusercontent.com/': () => new Response('old-code'),
      'https://api.github.com/repos/me/port/contents/.iosonand-verify': () => new Response(NONCE),
    });
    const r = await checkProofFile('me/port', NONCE, { fetch: f, apiHeaders: { authorization: 'Bearer x' } });
    expect(r.ok).toBe(true);
    expect(seen.length).toBe(2);
  });

  test('the file on a throwaway iosonand-verify branch proves the claim (nothing on the default branch)', async () => {
    const { f, seen } = stub({ 'https://raw.githubusercontent.com/me/port/iosonand-verify/.iosonand-verify': () => new Response(`${NONCE}\n`) });
    const r = await checkProofFile('me/port', NONCE, { fetch: f });
    expect(r.ok).toBe(true);
    expect(seen[seen.length - 1]).toBe('https://raw.githubusercontent.com/me/port/iosonand-verify/.iosonand-verify');
  });

  test('a missing or wrong file is not a proof', async () => {
    expect((await checkProofFile('me/port', NONCE, { fetch: stub({}).f })).ok).toBe(false);
    const wrong = await checkProofFile('me/port', NONCE, { fetch: stub({ 'https://': () => new Response('someone-else') }).f });
    expect(wrong).toMatchObject({ ok: false, found: 'someone-else' });
    const big = await checkProofFile('me/port', NONCE, { fetch: stub({ 'https://': () => new Response(`${NONCE}${'x'.repeat(100000)}`) }).f });
    expect(big.ok).toBe(false);
  });

  test('GitHub unreachable throws (the route answers 502)', async () => {
    await expect(checkProofFile('me/port', NONCE, { fetch: async () => { throw new Error('ECONNREFUSED'); } })).rejects.toThrow('ECONNREFUSED');
  });
});

describe('device version from a status', () => {
  test('a later version replaces an older one, never the reverse', () => {
    expect(newerVersion('iOS 27.2.1 (24B156)', 'iOS 16.5')).toBe(true);
    expect(newerVersion('iOS 16.5', 'iOS 27.2.1')).toBe(false);
    expect(newerVersion('iOS 27.2', 'iOS 27.2')).toBe(false);
    expect(newerVersion('iOS 27.2.1', 'iOS 27.2')).toBe(true);
    expect(newerVersion('iOS 16.7.16 (20H392)', 'iOS 16.7.2')).toBe(true);
    expect(newerVersion('iOS 16', '')).toBe(true);
    expect(newerVersion('beta', 'iOS 16.5')).toBe(false);
  });
});

describe('SKILL.md and agent prompts', () => {
  test('SKILL.md has valid frontmatter, preferences, image consent rule, and accurate CLI usage', () => {
    const skill = readFileSync(path.join(import.meta.dir, '..', '..', 'SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: iosonand-tracker\ndescription: /);
    expect(skill).toContain('~/.config/iosonand/agent-prefs.json');
    expect(skill).toContain('Ask before every image or video upload');
    expect(skill).toContain('iosonand-verify');
    expect(skill).toContain('--new-device');
    expect(skill).toContain('Reddit links ONLY');
    expect(skill).toContain('/docs/rust-crates');
    expect(skill).toContain('/docs/gpu-drivers');
    expect(skill).toContain('UniXNU/NativeMetal');
  });

  test('all four agent prompts reference /SKILL.md, agent-prefs.json, and asking before images', () => {
    const site = 'https://hackios.appaiproxy.com';
    const prompts = [
      agentPrompt({ site, repo: 'me/port', device: 's24-ultra' }),
      trackerSupportPrompt({ site, repo: 'me/port', device: 's24-ultra' }),
      portPrompt({ site, device: 's24-ultra', deviceName: 'Galaxy S24 Ultra' }),
      continuePrompt({ site, device: 's24-ultra', deviceName: 'Galaxy S24 Ultra', repo: 'me/port' }),
    ];
    for (const p of prompts) {
      expect(p).toContain(`${site}/SKILL.md`);
      expect(p).toContain(`${site}/docs/gpu-drivers`);
      expect(p).not.toContain('AdrenoMetal -> metal2vulkan -> Turnip');
      expect(p).not.toContain('--fps 40-58');
      expect(p).toContain('.claude/skills/iosonand-tracker/SKILL.md');
      expect(p).toContain('agent-prefs.json');
      expect(p).toMatch(/ask.*images? (?:or|and) videos?|images? (?:or|and) videos?.*ask/i);
    }
  });

  test('generic and Adreno 740 port prompts distinguish the mainline driver from legacy builds', () => {
    const site = 'https://tracker.example';
    const device = { site, device: 'sheng', deviceName: 'Xiaomi Pad 6S Pro', soc: 'SM8550' };
    const prompts = [portPrompt({ site: site + '/' }), portPrompt(device), continuePrompt(device)];
    for (const p of prompts) {
      expect(p).toContain(`${site}/docs/gpu-drivers`);
      expect(p).toMatch(/Adreno 740 .*UniXNU\/NativeMetal .*AIR -> NIR -> IR3 .*UniXNU\/Adreno740/);
      expect(p).toContain('no metal2vulkan, Vulkan or Turnip');
      expect(p).toMatch(/UniXNU\/AdrenoMetal .*deprecated/);
      expect(p).toContain('porting --area gpu --status device-verified');
      expect(p).toContain('porting-get <record>');
      expect(p).toContain('gpu, metal and gles separately');
      expect(p).toContain('completed GPU submission');
    }
    for (const p of prompts.slice(1)) {
      expect(p).toContain('references --gpu "Adreno 740"');
      expect(p).toContain('UniXNU/UniXNU-sm8550-common');
      expect(p).toContain('ArmSmmu4K');
    }
  });

  test('locked Galaxy guidance checks temporary root and proposes a hosted OneiOS fork before native work', () => {
    const site = 'https://tracker.example';
    const phone = { site, device: 's24-ultra', deviceName: 'Galaxy S24 Ultra', soc: 'SM8650', base: 'oneios' };
    const generic = portPrompt({ site });
    expect(generic.indexOf('recommend hosted OneiOS first')).toBeLessThan(generic.indexOf('UniXNU/NativeMetal'));
    for (const p of [generic, portPrompt(phone), continuePrompt({ ...phone, repo: 'akshaynexus/OneiOS' })]) {
      expect(p).toMatch(/Samsung Galaxy.*locked bootloader.*no OEM unlocking.*recommend hosted OneiOS first.*temporary root/);
      expect(p).toContain('hosted testing is blocked');
      expect(p).toContain('fork akshaynexus/OneiOS from main');
      expect(p).toContain('docs/porting.md');
      expect(p).toContain('runtime/bridges/hw/host_device.rs');
      expect(p).toContain('regenerate devices.json');
      expect(p).toContain('session-mode=hosted');
      expect(p).toContain('return to One UI');
    }
    expect(PROJECTS.find(p => p.id === 'oneios')?.startAPort).toContain('fork akshaynexus/OneiOS');
  });

  test('OneiOS on the same GPU uses the Android host path, including an existing device fork', () => {
    const phone = { site: 'https://tracker.example', device: 's23', deviceName: 'Galaxy S23', soc: 'SM8550' };
    for (const p of [portPrompt({ ...phone, base: 'OneiOS' }), continuePrompt({ ...phone, repo: 'user/OneiOS-S23' })]) {
      expect(p).toContain('references --gpu "Adreno 740"');
      expect(p).toContain('Android host bridge');
      expect(p).toContain('gpu=auto can fall back to 2D');
      expect(p).not.toContain('UniXNU/Adreno740');
    }
    const otherPort = continuePrompt({ ...phone, repo: 'me/native' });
    expect(otherPort).toContain('skip its boot steps');
    expect(otherPort).toContain('gh repo fork <chosen-upstream>');
    expect(otherPort).toContain('--base <chosen-upstream> --relation fork-of');
    expect(otherPort).toContain('UniXNU/Adreno740');
  });

  test.each([
    ['Adreno 630', 'UniXNU-blueline'],
    ['Adreno 640', 'HakiosMetal'],
    ['Adreno 650', 'drivers/Adreno650'],
    ['Adreno 660', 'UniXNU-venus'],
    ['Adreno 730', 'LiuqinAdreno'],
    ['Adreno732', 'UniXNU-uke'],
    ['Adreno (TM) 750', 'matching SM8650 kernel driver'],
    ['Adreno 810', 'UniXNU-amethyst'],
    ['Adreno 830', 'Shad0w23333/Adreno830'],
    ['Adreno 840', 'package/adreno840'],
    ['Mali-G52 MC2', 'UniXNU-merlinx'],
    ['Mali-G72 MP18', 'scion-starlte'],
    ['Mali-G610 MC4', 'PanVK'],
    ['Mali-G720 MC7', 'keep acceleration unknown'],
    ['Adreno 7400', 'keep acceleration unknown'],
    ['Xclipse 940', 'keep acceleration unknown'],
  ])('both prompts prefer the explicit %s over chip inference', (gpu, cue) => {
    const device = { site: 'https://tracker.example', device: 'test', deviceName: 'Test', soc: 'SM8550', gpu };
    for (const p of [portPrompt(device), continuePrompt(device)]) {
      expect(p).toContain(`references --gpu "${gpu}"`);
      expect(p).toContain(cue);
      expect(p).not.toContain('UniXNU/Adreno740');
      expect(p).not.toContain('UniXNU/UniXNU-sheng');
    }
  });

  test('new and existing ports use library APIs without depending on either upstream CLI', () => {
    const site = 'https://tracker.example';
    const prompts = [
      portPrompt({ site: site + '/' }),
      portPrompt({ site, device: 's24-ultra', deviceName: 'Galaxy S24 Ultra' }),
      continuePrompt({ site, device: 's24-ultra', deviceName: 'Galaxy S24 Ultra', repo: 'me/port' }),
    ];
    for (const p of prompts) {
      expect(p).toContain(`${site}/docs/rust-crates`);
      expect(p).toContain('do not rewrite logic that already exists');
      expect(p).toContain('Do not wrap op10tool or oneios-tool');
      expect(p).toContain('both binaries absent from PATH');
      expect(p).not.toMatch(/cargo install --git|one central debug CLI|wraps both existing CLIs|call the wrapped CLIs/i);
      expect(p).toContain('oneios-log = { git = "https://github.com/akshaynexus/OneiOS", rev = ');
      expect(p).toContain('oneios_log::parse::parse');
      expect(p).toMatch(/oneios-phone .*phone::stage/);
      expect(p).toMatch(/oneios-ksym .*panic::blocks/);
      expect(p).toMatch(/oneios-image .*remotezip::RemoteZip/);
      expect(p).toMatch(/op10tool is binary-only.*android-sparse/);
      expect(p).toContain('std::net::UdpSocket');
      expect(p).toContain('onebridges');
    }
  });

  test('portPrompt searches the CLI from the device out, falls back to similar specs, and combines the references in the directory', () => {
    const p = portPrompt({ site: 'https://hackios.appaiproxy.com', device: 's24-ultra', deviceName: 'Galaxy S24 Ultra' });
    // device first, then similar specs (chip, chip family, GPU) when the tracker has nothing
    expect(p).toContain('references --device <slug>');
    expect(p).toMatch(/Nothing for my device: .*similar specs/);
    // the found repos and references are gathered in the working directory before code is written
    expect(p).toMatch(/Gather the port, repos and references .* in this directory first/);
    expect(p).toContain('start the project from that combined set');
  });

  test('portPrompt wires the reference projects boot-debugging into the plan', () => {
    const p = portPrompt({ site: 'https://hackios.appaiproxy.com', device: 's24-ultra', deviceName: 'Galaxy S24 Ultra' });
    expect(p).toContain('kernel debug patch and USB-based logging');
    // native boot: iOSPlus10's bootlog patch and USB console log
    expect(p).toContain('0367-negroni-bootlog.patch');
    expect(p).toContain('usblog.sh');
    expect(p).toContain('op10tool ctl');
    // hosted boot: OneiOS over adb, for One UI 8+ Samsungs without OEM unlocking
    expect(p).toContain('no OEM unlocking');
    expect(p).toContain('phone log --follow');
    expect(p).toContain('oneios-hosted');
    // raw GitHub content links for every named patch, script and README
    expect(p).toContain('https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/README-bootlog.md');
    expect(p).toContain('https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/0367-negroni-bootlog.patch');
    expect(p).toContain('https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/scripts/debug/usblog.sh');
    expect(p).toContain('https://raw.githubusercontent.com/akshaynexus/OneiOS/main/tools/oneios-tool/README.md');
    expect(p).toContain('https://github.com/akshaynexus/iOSPlus10');
    expect(p).toContain('https://github.com/akshaynexus/OneiOS');
    expect(p).toContain('manual reference checks');
  });
});

describe('import scripts never make a phone look worse', () => {
  // scripts/import-rules.mjs: the write rule sync-hakios and sync-hackiosx share.
  const load = () => import('../../scripts/import-rules.mjs');
  test('registry results use only the named report and refuse an ambiguous target', async () => {
    const { reportRepo, importReport } = await load();
    const device = { slug: 'phone', main_repo: 'old/port', statuses: [{ area_slug: 'boot', state: 'works' }] };
    expect(reportRepo(device, ['other/app', 'new/port'])).toBeNull();
    expect(reportRepo(device, ['old/port', 'other/app'])).toBe('old/port');
    expect(reportRepo(device, ['new/port'])).toBe('new/port');
    const calls: Array<[string, string, unknown]> = [];
    const api = async (method: string, path: string, body: unknown) => {
      calls.push([method, path, body]);
      return { device: { result_repo: 'New/Port', statuses: [{ area_slug: 'touch', state: 'broken', detail: 'Manual test' }] } };
    };
    const cell = { state: 'in-progress', detail: 'Local build', source: 'fixture' };
    const input = {
      api, device, repo: 'new/port', apply: true, tag: 'HakiOS registry',
      cells: new Map([['boot', cell], ['touch', cell]]), summary: { ios_version: 'iOS 18' },
      report: { devices: [], statuses: [], errors: [], skipped: [] },
    };
    await importReport(input);
    expect(calls).toEqual([
      ['GET', '/api/devices/phone?repo=new%2Fport', undefined],
      ['PATCH', '/api/devices/phone', { repo: 'new/port', ios_version: 'iOS 18' }],
      ['PUT', '/api/status', { device: 'phone', repo: 'new/port', area: 'boot', ...cell }],
    ]);
    expect(input.report.skipped).toHaveLength(1);
    await importReport({ ...input, repo: 'unlinked/repo' });
    expect(calls).toHaveLength(4);
    expect(input.report.errors).toHaveLength(1);
  });
  test('fills empty and unknown cells', async () => {
    const { decide } = await load();
    expect(decide(undefined, { state: 'broken', detail: 'HakiOS registry: x' }, 'HakiOS registry').write).toBe(true);
    expect(decide({ state: 'unknown', detail: 'anything' }, { state: 'broken', detail: 'HakiOS registry: x' }, 'HakiOS registry').write).toBe(true);
  });
  test('never lowers a state, even on its own earlier row', async () => {
    const { decide } = await load();
    const r = decide({ state: 'works', detail: 'HakiOS registry: gpu yes (repo)' }, { state: 'in-progress', detail: 'HakiOS registry: gpu partial (repo)' }, 'HakiOS registry');
    expect(r.write).toBe(false);
    expect(r.why).toContain('not lowered');
    expect(decide({ state: 'works', detail: 'reddit claim (2026-11-21): Metal' }, { state: 'broken', detail: 'hackiosx.dev: no Metal' }, 'hackiosx.dev').write).toBe(false);
  });
  test('raises an imported row, refreshes its own, never touches a person', async () => {
    const { decide } = await load();
    expect(decide({ state: 'in-progress', detail: 'reddit claim (2026-11-01): wip' }, { state: 'works', detail: 'HakiOS registry: wifi yes' }, 'HakiOS registry').write).toBe(true);
    expect(decide({ state: 'works', detail: 'HakiOS registry: wifi yes (a)' }, { state: 'works', detail: 'HakiOS registry: wifi yes (b)' }, 'HakiOS registry').why).toBe('resync');
    expect(decide({ state: 'works', detail: 'reddit claim: wifi' }, { state: 'works', detail: 'HakiOS registry: wifi yes' }, 'HakiOS registry').write).toBe(false);
    expect(decide({ state: 'broken', detail: 'Measured 2026-11-28: glReadPixels each swipe' }, { state: 'works', detail: 'hackiosx.dev: GLES' }, 'hackiosx.dev').write).toBe(false);
    expect(decide({ state: 'in-progress', detail: 'Wi-Fi joins (OneiOS maintainer, 2026-11-24)' }, { state: 'works', detail: 'HakiOS registry: wifi yes' }, 'HakiOS registry').write).toBe(false);
  });
});

describe('release download counts', () => {
  test('asset kinds: APK, runtime package, oneios-tool, other; checksums are not downloads', () => {
    expect(assetKind('OneOS-oneios-0.5.163-debug.apk')).toBe('apk');
    expect(assetKind('oneios-runtime-0.1.80-arm64.tar.zst')).toBe('runtime');
    expect(assetKind('oneios-tool-0.1.80-android-arm64')).toBe('tool');
    expect(assetKind('sapd-kit.tar.gz')).toBe('other');
    expect(assetKind('OneOS-oneios-0.5.163-debug.apk.sha256')).toBeNull();
    expect(assetKind('oneios-runtime-0.1.80-arm64.tar.zst.SHA256')).toBeNull();
  });

  test('releases are summed per kind, drafts dropped, newest first, and the summary reads back unchanged', () => {
    const list = [
      { tag_name: 'v1', name: 'One', html_url: 'https://github.com/a/b/releases/tag/v1', published_at: '2026-01-01T00:00:00Z', assets: [{ name: 'x.apk', download_count: 5 }, { name: 'x.apk.sha256', download_count: 9 }] },
      { tag_name: 'v2', html_url: 'javascript:alert(1)', published_at: '2026-02-01T00:00:00Z', assets: [{ name: 'oneios-runtime-2.tar.zst', download_count: 3 }, { name: 'oneios-tool-2', download_count: 2 }, { name: 'notes.txt', download_count: 1 }] },
      { tag_name: 'draft', draft: true, assets: [{ name: 'x.apk', download_count: 100 }] },
    ];
    const out = summarizeReleases(list);
    expect(out.map((r) => r.tag)).toEqual(['v2', 'v1']);
    expect(out[0]).toMatchObject({ name: 'v2', url: '', apk: 0, runtime: 3, tool: 2, other: 1, total: 6 });
    expect(out[1]).toMatchObject({ name: 'One', apk: 5, total: 5 });
    expect(parseCachedReleases(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect(parseCachedReleases({})).toEqual([]);
    expect(parseCachedReleases([null, { tag: 1 }])).toEqual([]);
    expect(summarizeReleases({ message: 'API rate limit exceeded' })).toEqual([]);
  });
});

describe('repo uses categorization', () => {
  test('groups dependencies into functional layers and cleans role notes', () => {
    const items = [
      { base: 'Droid-VM/UniXNU', base_repo_url: null, relation: 'uses', note: 'kernel/pins.sh:20: the kernel base' },
      { base: 'UniXNU/DarwinBoot', base_repo_url: null, relation: 'ported-from', note: 'docs/booter.md:1784: DarwinBoot.c -> macho.c' },
      { base: 'steelbrain/metal2vulkan', base_repo_url: null, relation: 'uses', note: 'docs/references.md:54: the Metal translator' },
      { base: 'UniXNU/QcaBluetooth', base_repo_url: null, relation: 'ported-from', note: 'docs/references.md:106: bluetooth driver' },
      { base: 'akshaynexus/OneOS', base_repo_url: null, relation: 'uses', note: 'docs/architecture.md:46: the switcher app' },
      { base: 'Droid-VM/applebox', base_repo_url: null, relation: 'uses', note: 'docs/references.md:119: debug tools in the guest' },
      { base: 'akshaynexus/OneiOS', base_repo_url: null, relation: 'uses', note: 'reference: see REFS.md' },
    ];
    expect(items.map((i) => classifyUse(i))).toEqual([
      'Kernel',
      'Boot & Loader',
      'GPU & Metal',
      'Drivers',
      'App & Image',
      'Tools',
      'References',
    ]);
    const grouped = groupUses(items);
    expect(grouped.map((g) => g.category)).toEqual([
      'Kernel',
      'Boot & Loader',
      'GPU & Metal',
      'Drivers',
      'App & Image',
      'Tools',
      'References',
    ]);
    expect(shortUseRole('docs/references.md:51: the guest accelerator, Direct')).toBe('the guest accelerator');
  });
});
