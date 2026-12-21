import { gpuInfo } from "./gpu";

// Pointers into the UniXNU sources and board records cited in /docs/gpu-drivers.
// A model match selects reading material only. The port supplies the runtime evidence.
const A740 = "For native XNU on Adreno 740 (SM8550), start with https://github.com/UniXNU/NativeMetal (Metal frontend, AIR -> NIR -> IR3 and PM4) and https://github.com/UniXNU/Adreno740 (kernel). This is native-metal, with no metal2vulkan, Vulkan or Turnip. UniXNU/AdrenoMetal is the deprecated --gpu-backend m2v path for reproducing older builds.";

const adreno: Record<string, string> = {
  "630": "Read Soneoylys/UniXNU-blueline for the SDM845 ring and context setup. Its device discovery alone leaves rendered frames unproven.",
  "640": "Compare shenli99/UniXNU-mh2lm (native HakiosMetal and A640 patches) with zzweiqing/UniXNU-nabu (NabuAdreno and a translated Metal path).",
  "650": "Read drivers/Adreno650 in FFT-infra/UniXNU-alioth and rui12366B/UniXNU-gts7xlwifi for SM8250 submission and fault recovery. Check the separate Metal plugin.",
  "660": "Read package/Adreno660 and build-venus-a660.py in Sulee7z/UniXNU-venus. Verify actual rendering beyond GMU and command processor startup.",
  "730": "Compare the SM8475 ports jcs66/UniXNU-liuqin-ipados27 (LiuqinAdreno, Turnip and metal2vulkan) and nagatoquin33/UniXNU-diting (DitingAdreno and DitingMetal). Recheck platform code on SM8450.",
  "732": "Read Allenwdk/UniXNU-uke for the SM7675 power, SMMU and AdrenoMetal integration. Check the pinned NativeAdreno fork.",
  "740": A740 + " Use NativeMetal's metal-plan for batch planning and backend-xnu-adreno for submission. Compare UniXNU/UniXNU-sheng and UniXNU/UniXNU-sm8550-common for AdrenoFirmware, AdrenoPM4, ArmSmmu4K and GopFramebuffer. Adapt power, firmware and scanout to this board.",
  "750": "UniXNU/NativeMetal includes A750 frontend code. Check the chip ID in schema/rust/src/resource.rs and the matching SM8650 kernel driver. Orange381/UniXNU-nx769j has partial GPU tests. Neither those tests nor Adreno 740 results establish Metal on this board.",
  "810": "Read IOS4Amethyst/UniXNU-amethyst for SM7635 firmware, its Turnip addon and the documented fence stalls.",
  "830": "Compare zenkernelsam/UniXNU_elden (EldenGpu and direct Metal via NativeAdrenoMetalV2) with Shad0w23333/UniXNU-Pagani_SM8750 (Shad0w23333/Adreno830 and legacy AdrenoMetal). These are separate board ports.",
  "840": "Read package/adreno840 in KMUIPRO/UniXNU-iceland and compare zg7681/NativeAdreno-myron. Check the actual SM8850 driver even if the archive is named libAdreno740.a.",
};

const mali: Record<string, string> = {
  G52: "Read Dracen-W/UniXNU-merlinx for MT6768 MaliG52 and MaliMetal. Check OS-specific limits and the board's power sequence.",
  G72: "Read Scion-Project/scion-starlte GPU.md for Exynos 9810 HakiosMali and Panfrost. Check OpenGL ES and Metal separately.",
  G610: "Read Ken-u/UniXNU-evb10 for RK3588 CSF firmware and package/Mali. Its NativeMaliMetal uses metal2vulkan and PanVK (metal-vulkan).",
};

function gpuSource(gpu: string): string {
  if (!gpu) return A740 + " For Adreno 750 verify a matching SM8650 kernel backend. For 830 compare elden and OnePlus 13T. For Mali check the exact model, e.g. G52 on merlinx or G610 on evb10. See the GPU guide for board sources.";
  const a = /^(?:Adreno(?:\s*(?:\(TM\)|™))?|A)\s*(\d{3})\b/i.exec(gpu);
  const m = /^Mali[- ]?(G\d+)\b/i.exec(gpu);
  const source = a ? adreno[a[1]] : m ? mali[m[1].toUpperCase()] : undefined;
  return source ?? "Find an exact GPU revision and kernel interface match. If none exists, list the missing driver, compiler or firmware work and keep acceleration unknown.";
}

/** Shared by both port prompts, including the generic prompt before a phone is chosen. */
export function gpuResearch(site: string, cli: string, hardware: { gpu?: string; soc?: string }, hosted = false): string[] {
  const { gpu } = gpuInfo(hardware);
  const query = gpu && /^[\w .()+™-]+$/.test(gpu) ? gpu : "<exact GPU>";
  return [
    `   Check ${site}/docs/gpu-drivers for the exact GPU, SoC, OS ABI and boot path. Run ${cli} references --gpu "${query}" then try the family. Read ${cli} porting --area gpu --status device-verified and ${cli} porting-get <record> for the actual test and its limits.`,
    `   Treat gpu_driver and Linux/Mesa code as hardware references. Tracker records may describe an older build. For hosted OneiOS, check docs/gpu.md and the Android host bridge. Trace guest rendering, host submission and presentation. gpu=auto can fall back to 2D. Skip native XNU driver selection for this path.`,
    ...(!hosted ? [
      `   ${gpuSource(gpu)}`,
      `   For UniXNU, read https://github.com/UniXNU/LLM-Docs and https://unixnu.com/porting/gpu. Check board.toml, soc.toml, component pins and the plugin actually packaged.`,
    ] : []),
    `   To claim Metal, cite the loaded backend, completed GPU submission and known rendered image on this device. A bundle name or a lit framebuffer alone cannot prove Metal. Report gpu, metal and gles separately. Use native-metal for direct Metal and metal-vulkan only for observed Vulkan translation. Report FPS only with a measurement and scene.`,
  ];
}
