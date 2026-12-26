/**
 * src/lib/agentPrompt.ts: the prompt a maintainer pastes into their coding
 * agent to claim and manage a repo on the tracker. The text is fixed by
 * contract-v2 ("The AI prompt"); the docs page "Maintain a repo" shows the
 * same text. `site` is the tracker's origin (window.location.origin in the UI).
 */
import { gpuResearch } from "./gpuPrompt";

export interface AgentPromptInput {
  site: string;
  /** OWNER/REPO; left as a placeholder when missing. */
  repo?: string;
  /** Device slug; adds ", phone: DEVICE" and fills --device. */
  device?: string;
  /** A phone the tracker does not list yet: the claim adds it (repo-add --new-device). */
  newDevice?: { name: string; model?: string; soc?: string };
}

const q = (s: string) => `"${s.replace(/"/g, "'")}"`;

function gpuRecord(cli: string, device: string): string {
  return `Record only the observed GPU path. Read ${cli} gpu-get ${device} first, then ${cli} gpu-set ${device} --method native-metal|metal-vulkan|metal-gl|gles|virtio-gpu|cpu|other|unknown --stack "<observed components>" [--fps <measured> --fps-note "<scene>"] --repos OWNER/REPO --detail "<build and test>" --source "<link>".`;
}

export function agentPrompt({ site, repo, device, newDevice }: AgentPromptInput): string {
  const SITE = site.replace(/\/+$/, "");
  const REPO = repo?.trim() || "<OWNER/REPO>";
  const DEVICE = device?.trim() || "<device>";
  const fresh = newDevice?.name.trim() ? newDevice : undefined;
  const phone = fresh ? `, phone: ${fresh.name.trim()} (not on the tracker yet)` : device?.trim() ? `, phone: ${device.trim()}` : "";
  // Without a repo or phone the agent works them out: the repo in its folder, the phone on the tracker (or added).
  const findRepo = !repo?.trim()
    ? [`   <OWNER/REPO> is the repo in this folder: git remote get-url origin (ask me if there is none).`]
    : [];
  const findPhone = !device?.trim() && !fresh
    ? [
        `   <device> is the phone this port is for. Find its slug: node cli.mjs status-get, or node cli.mjs references --chip "<SoC>"; if the tracker does not list it, use node cli.mjs repo-add <OWNER/REPO> --new-device "<phone name>" --model <codename> --soc "<chip>" instead of repo-claim (node cli.mjs catalog "<name>" gives the name and codename).`,
      ]
    : [];
  return [
    `I maintain an iOS-on-Android port and want to manage it on the iOSOnAnd tracker at ${SITE}.`,
    repo?.trim() || phone ? `Repo: ${REPO}${phone}` : `The port's repo is the one in this folder.`,
    ``,
    `1. Read the tracker skill first (${SITE}/SKILL.md) and follow its rules (ask me once how tracker updates and release posts should go — auto, ask or off, saved in ~/.config/iosonand/agent-prefs.json; always ask and show the file and caption before uploading any image or video; no personal data or vendor files).`,
    `   Get the tracker CLI outside the repo (Node 18+, no install; read it and note its sha256 before running):`,
    `   mkdir -p ~/.local/share/iosonand && curl -fsSLo ~/.local/share/iosonand/cli.mjs ${SITE}/cli.mjs && sha256sum ~/.local/share/iosonand/cli.mjs`,
    `   Use CLI="node ~/.local/share/iosonand/cli.mjs" with TRACKER_URL=${SITE} (shown below as "node cli.mjs").`,
    `2. Sign in with my GitHub account (needs the gh CLI, logged in; gist proof only): TRACKER_URL=${SITE} node cli.mjs login`,
    ...findRepo,
    ...findPhone,
    fresh
      ? `3. Claim the repo and add the phone, which the tracker does not list yet: node cli.mjs repo-add ${REPO} --new-device ${q(fresh.name.trim())}${fresh.model?.trim() ? ` --model ${q(fresh.model.trim())}` : ""}${fresh.soc?.trim() ? ` --soc ${q(fresh.soc.trim())}` : ""}. It prints the new phone's slug: use it as <device> below.`
      : `3. Claim the repo: node cli.mjs repo-claim ${REPO} --device ${DEVICE}`,
    `   Repos under my own GitHub account are approved at once (the gist sign-in above proves the account). Only an organization's repo prints a verification code: never commit it to the main branch; push it on a throwaway branch instead: git switch --orphan iosonand-verify && printf '%s\n' '<code>' > .iosonand-verify && git add .iosonand-verify && git commit -m 'iOSOnAnd verification' && git push origin iosonand-verify && git switch -, then node cli.mjs repo-verify <claim id>, then delete the branch: git push origin --delete iosonand-verify && git branch -D iosonand-verify`,
    `4. Read the repo (README, issues, recent commits) and record what works on the phone, one area at a time:`,
    `   Use --repo ${REPO} for every report command, including queued changes, features, GPU and Apple services.`,
    `   node cli.mjs status-get --device ${DEVICE} --repo ${REPO}`,
    `   node cli.mjs areas`,
    `   node cli.mjs status-set ${DEVICE} <area> works|in-progress|broken --repo ${REPO} --detail "<what I can show>" --source "<public link>"`,
    `   Say which system it is on: --os ios (the default; iPadOS too), --os macos or --os tvos, with --version "<e.g. iOS 27.2>".`,
    `   Only claim what a log, capture or pushed doc shows. Ask me when unsure, and before changing a state set by hand.`,
    `   Something the areas don't cover, or uncommon hardware that works (an IR blaster, a stylus, a second screen): node cli.mjs feature-add ${DEVICE} "<name>" works --detail "..." --source "<link>"`,
    `   A GPU problem you can name (white widgets, black blurs, GPU faults, out of memory): node cli.mjs gpu-issue-add ${DEVICE} "<symptom>" --kind white-widgets|black-ui|gpu-fault|out-of-memory|artifacts|slow|crash|other --cause "<what causes it>" [--fix "<what fixed it>" --state fixed] --source "<log or commit>"`,
    `   ${gpuRecord("node cli.mjs", DEVICE)} See ${SITE}/docs/gpu-drivers to distinguish direct Metal from translation.`,
    `5. Attach proof only after asking me (show me the exact file and caption first, even if updates are set to auto): add --photo <file> (repeatable) to the status-set or feature-add it proves, or node cli.mjs media-upload <file> --device ${DEVICE} --area <area> --caption "..."`,
    `6. Check the result: node cli.mjs whoami`,
    `7. Set up tracker support and the skill in the repo, so its page stays current as we keep working:`,
    `   - install the skill: mkdir -p .claude/skills/iosonand-tracker && curl -fsSLo .claude/skills/iosonand-tracker/SKILL.md ${SITE}/SKILL.md`,
    `   - .gitignore: add .env, .env.*, cli.mjs, TRACKER_QUEUE.md; the key stays in TRACKER_TOKEN or the CLI's saved login, never in a tracked file`,
    `   - add an "## iOSOnAnd tracker" section to the repo's agent instructions (AGENTS.md, and CLAUDE.md / .cursorrules if the repo uses those): this port is at ${SITE}/device/${DEVICE} (repo ${REPO}, phone ${DEVICE}); follow the iosonand-tracker skill (.claude/skills/iosonand-tracker/SKILL.md; latest at ${SITE}/SKILL.md) — ask the user once how tracker updates and release posts should go (auto, ask, off in ~/.config/iosonand/agent-prefs.json), update after a phone boot or release as they chose, always ask before uploading any image or video, and only claim what a log, capture or pushed doc shows`,
    `   - commit only those files (check git status: no key, no .env, no cli.mjs). The full version of this step is "Keep the tracker updated from your repo" on ${SITE}/docs/maintain-a-repo`,
  ].join("\n");
}

/**
 * The prompt that adds tracker support to a port's repo: installs the
 * iosonand-tracker skill, keeps the key out of git, adds .gitignore lines, and
 * writes a "Tracker" section into the repo's agent instructions, so every
 * later session records progress on the tracker according to the maintainer's
 * preferences. Shown on the profile (My repos), after a claim is approved, and
 * on /docs/maintain-a-repo.
 */
export function trackerSupportPrompt({ site, repo, device }: AgentPromptInput): string {
  const SITE = site.replace(/\/+$/, "");
  const REPO = repo?.trim() || "<OWNER/REPO>";
  const DEVICE = device?.trim() || "<device>";
  const CLI = `TRACKER_URL=${SITE} node ~/.local/share/iosonand/cli.mjs`;
  return [
    `Add iOSOnAnd tracker support and the tracker skill to this repo (${REPO}, phone: ${DEVICE}), so the tracker at ${SITE} stays up to date as we make progress.`,
    ``,
    `1. Install the tracker skill into the repo and read it:`,
    `   mkdir -p .claude/skills/iosonand-tracker && curl -fsSLo .claude/skills/iosonand-tracker/SKILL.md ${SITE}/SKILL.md`,
    `2. Get the tracker CLI outside the repo (Node 18+; read it and note its sha256 before running):`,
    `   mkdir -p ~/.local/share/iosonand && curl -fsSLo ~/.local/share/iosonand/cli.mjs ${SITE}/cli.mjs && sha256sum ~/.local/share/iosonand/cli.mjs`,
    `3. The key never goes into git. Either sign in once with my GitHub account (gh logged in, gist proof): ${CLI} login`,
    `   or I make a key at ${SITE}/profile/keys (scopes status:write, fork:write, media:write) and put it in my shell profile as TRACKER_TOKEN, or in a .env file that git ignores.`,
    `   Never write the key into a tracked file, a commit, a log, an issue or a PR, and never ask me to paste a token into chat.`,
    `4. Add these lines to .gitignore (create it if missing): .env, .env.*, cli.mjs, TRACKER_QUEUE.md`,
    `5. Add this section to the repo's agent instructions (AGENTS.md, or CLAUDE.md / .cursorrules if the repo uses those), so every future session follows it:`,
    ``,
    `   ## iOSOnAnd tracker`,
    `   This port's per-phone status is on the iOSOnAnd tracker (${SITE}/device/${DEVICE}), repo ${REPO}, phone ${DEVICE}.`,
    `   Follow the iosonand-tracker skill (.claude/skills/iosonand-tracker/SKILL.md; latest at ${SITE}/SKILL.md):`,
    `   - CLI: ${CLI} (keep it outside the repo; read and check its sha256 when downloaded or updated)`,
    `   - first use: ask the user once how tracker updates and release posts should go (auto, ask or off) and save the answers in ~/.config/iosonand/agent-prefs.json (never committed)`,
    `   - use --repo ${REPO} on all report commands, including queued changes, features, GPU and Apple services`,
    `   - read first: <CLI> status-get --device ${DEVICE} --repo ${REPO}; the area slugs: <CLI> areas`,
    `   - record after a phone boot: <CLI> status-set ${DEVICE} <area> works|in-progress|broken --repo ${REPO} --detail "<phone model, build, date, log line>" --source "<public commit, doc or issue URL>" --os ios|macos|tvos --version "<e.g. iOS 27.2>"`,
    `   - Verify the GPU path with ${SITE}/docs/gpu-drivers before <CLI> gpu-set ${DEVICE}. Use <CLI> gpu-issue-add ${DEVICE} for issues and <CLI> feature-add ${DEVICE} for notable extra hardware.`,
    `   - release updates (per posts pref): <CLI> update ${DEVICE} --text "<release summary and URL>" (post-add is for Reddit links only)`,
    `   - images and videos: always ask and show the exact file and caption before any --photo, media-upload or update with files, even when updates are set to auto`,
    `   - no personal data, no vendor files, no keys in git; only claim what a log, capture or pushed doc shows; unproven stays unknown`,
    `   - tracker unreachable: <CLI> queue status-set ..., then <CLI> flush later`,
    ``,
    `6. Commit only the skill file (.claude/skills/iosonand-tracker/SKILL.md), the instructions file and .gitignore. Check git status first: no key, no .env, no cli.mjs.`,
    `7. Ask me my update preferences for ~/.config/iosonand/agent-prefs.json (auto, ask or off), then read the README, issues and recent commits, compare with status-get, and propose what to sync.`,
  ].join("\n");
}

/**
 * "Port iOS to your device": the prompt that has a coding agent use the
 * tracker (CLI or API, reads need no login) to find the existing ports for the
 * phone or its chip and what works on them, find GPU acceleration and other
 * driver code that fits its specs, pick the base project, and plan the port
 * (Rust first, C/C++ only where needed) before changing anything. Then it puts
 * the new repo and phone on the tracker as soon as the repo exists, with the
 * tracker skill and support in the repo, so the directory grows as ports make
 * progress. Shown from the "Port iOS to your device" button, the Repos tab and
 * each device page (filled in with that phone).
 */
export interface PortPromptInput {
  site: string;
  /** A tracked phone's slug. */
  device?: string;
  /** The phone's name (tracked or not). */
  deviceName?: string;
  /** Codename or model number, for a phone the tracker does not list. */
  model?: string;
  soc?: string;
  /** The device's GPU takes precedence over a lookup by chip. */
  gpu?: string;
  /** Existing tracker family, when known. */
  base?: string;
}

const oneiosChoice = `For a Samsung Galaxy with a locked bootloader and no OEM unlocking, recommend hosted OneiOS first if temporary root or existing root works on this exact model and firmware. Check this early on recent One UI devices. OneiOS runs iOS alongside Android without unlocking, flashing or wiping. If root is unavailable, explain that hosted testing is blocked. You can still develop the profile and run host tests.`;

function oneiosPort(site: string): string {
  return `Check devices.json, docs/forks.md and https://github.com/akshaynexus/OneiOS/blob/main/docs/porting.md. Match the exact model, codename, SoC and firmware. Keep Snapdragon and Exynos variants separate. If support is missing, plan to fork akshaynexus/OneiOS from main and add this device on a branch. Update runtime/bridges/hw/host_device.rs and the oneios-phone host.rs mirror, add profiles/host-<device>-<soc>.toml and docs/<device>.md, regenerate devices.json and test sibling models. Start with session-mode=hosted and gpu=2d where supported. Verify Home Screen, touch and return to One UI before acceleration. A profile alone cannot confirm a boot. Follow ${site}/docs/agents#locked-samsung-phones.`;
}

/** Keep the same tooling choices in the new-port and existing-port prompts. */
function portTooling(site: string, step: 7 | 10): string[] {
  return [
    `${step}. Import existing crates via Cargo. Start with the port's existing code and do not rewrite logic that already exists in a library. Only add a CLI if the port has a distinct workflow. If an upstream command covers a task, document that command for manual use and skip the new subcommand.`,
    `   - Do not wrap op10tool or oneios-tool. Never shell out to either binary from the port (including via std::process::Command or scripts), parse their stdout, or forward arguments to a crate's CLI dispatcher. When improving an existing wrapper, replace the forwarding you touch with typed library calls.`,
    `   - For each operation in the plan, name the Cargo package, public Rust function or type, and what the port still needs to implement. Check Cargo.toml, the library exports, target support and licenses at the chosen revision. See ${site}/docs/rust-crates for source links and a tested example.`,
    `   - Use crates.io for standard formats. The oneios-tool binary dispatches to libraries in tools/oneios-tool/crates/*. Within OneiOS use workspace or path dependencies. Elsewhere pin just the library in Cargo.toml, e.g. oneios-log = { git = "https://github.com/akshaynexus/OneiOS", rev = "<full commit SHA>" }. Call oneios_log::parse::parse("xnuhost.log", bytes) to get records in memory.`,
    `   - ADB staging and live logs → oneios-phone (phone::stage, log::log). Saved xnuhost sessions → oneios-log (parse, timeline, redact). iOS unified logs → oneios-ioslog (health::read) or macos-unifiedlogs for individual events. Kernel panics and DWARF → oneios-ksym (panic::blocks, Index::resolve). User addresses in the dyld cache → oneios-sym (Index::name).`,
    `   - IPSW ranges, IM4P and APFS → oneios-image (remotezip::RemoteZip, im4p::decode, apfs::ApfsTree). Full image sets → oneios-imagebuild. Root tweaks → oneios-tweaks. Mach-O and TBDs → oneios-ios. ARM64 analysis → oneios-a64. Kernel builds → oneios-kernel. Kernel collections → oneios-prelink. Runtime archives → oneios-package. Configuration → oneios-conf and oneios-switches.`,
    `   - Hosted runtime (runtime/*). MMIO and virtio → xh-core. Host calls → xnuhost-abi. Mach-O, device tree and boot arguments → xnuloader. Android HALs → onehal. Audio, network, sensors and power → onebridges. Cellular → onecell. Camera → onecamera. Video → oneencoder. Display → oneios-display. Use only the parts your boot path needs.`,
    `   - akshaynexus/iOSPlus10/tools/op10tool is binary-only. Android sparse images → android-sparse (Reader, Writer). ZIP ranges → oneios-image or zip and ureq. UEFI apps → uefi. NEGRONI USB logging and control use std::net::UdpSocket. The stored log format and control protocol live in src/bootlog.rs and src/ctl.rs. For a missing API, propose exposing it upstream or implement just the gap and test against a fixture.`,
    `   - Run cargo check for the target and cargo test for the affected code with both binaries absent from PATH. Record the rule against wrappers, packages, revisions and APIs in the fork's AGENTS.md.`,
    `   - Keep licenses and credit. Use Rust for new logic, C or C++ only for XNU, IOKit interfaces, existing C/C++ patches or vendor ABIs, and Python only for small development scripts.`,
  ];
}

export function portPrompt({ site, device, deviceName, model, soc, gpu, base }: PortPromptInput): string {
  const SITE = site.replace(/\/+$/, "");
  const name = deviceName?.trim();
  const slug = device?.trim();
  const PHONE = name ? `${name}${model?.trim() ? ` (${model.trim()})` : ""}${soc?.trim() ? `, ${soc.trim()}` : ""}` : "";
  const CLI = `node ~/.local/share/iosonand/cli.mjs`;
  const addRepo = slug
    ? `${CLI} repo-add OWNER/REPO --device ${slug}`
    : name
      ? `${CLI} repo-add OWNER/REPO --new-device ${q(name)}${model?.trim() ? ` --model ${q(model.trim())}` : " --model <codename>"}${soc?.trim() ? ` --soc ${q(soc.trim())}` : ` --soc "<chip>"`} (first check ${CLI} status-get and ${CLI} catalog ${q(name)}: if the tracker lists it, use --device <slug>)`
      : `${CLI} repo-add OWNER/REPO --device <slug> if the tracker lists my phone (${CLI} status-get, ${CLI} references --chip), else ${CLI} repo-add OWNER/REPO --new-device "<phone name>" --model <codename> --soc "<chip>" (it prints the new slug)`;
  const DEV = slug || "<device>";
  return [
    PHONE
      ? `I want to port Apple's iOS to my device: ${PHONE}. Help me research, plan and start it with the iOSOnAnd tracker at ${SITE}. It lists every known iOS-on-Android port, its repos and branches, and what works or is broken on which phone, each with a source.`
      : `I want to port Apple's iOS to my Android device. First ask me which device it is (brand and model). If it is plugged in with USB debugging on, read it yourself: adb shell getprop ro.product.model, ro.product.device (the codename) and ro.soc.model (the chip). Then help me research, plan and start the port with the iOSOnAnd tracker at ${SITE}. It lists every known iOS-on-Android port, its repos and branches, and what works or is broken on which phone, each with a source.`,
    ``,
    `Tools`,
    `1. Read the tracker skill (${SITE}/SKILL.md) and get the tracker CLI outside the repo (Node 18+, no install; reading needs no login; read cli.mjs and note its sha256 before running):`,
    `   mkdir -p ~/.local/share/iosonand && curl -fsSLo ~/.local/share/iosonand/cli.mjs ${SITE}/cli.mjs && sha256sum ~/.local/share/iosonand/cli.mjs && export TRACKER_URL=${SITE}`,
    `   ${CLI} --help lists every command. The HTTP API is described at ${SITE}/api/openapi.json (OpenAPI 3.1) and ${SITE}/api/docs; every GET is public JSON, so use curl when the CLI has no command for something.`,
    ``,
    `Research`,
    `2. Learn the device's hardware. Check model number, codename, SoC, CPU cores and ARM version, GPU revision, RAM, storage, panel, touch controller, Wi-Fi/Bluetooth, audio codec and modem. Check the exact firmware, bootloader lock and OEM unlock option before picking a boot path.`,
    `   ${oneiosChoice}`,
    `   Only for a native boot, check whether the device can boot a custom image and has a Mu-Silicium UEFI port.`,
    `   Good sources: the phone's Linux device tree (mainline arch/arm64/boot/dts, postmarketOS wiki, LineageOS device and kernel trees), Mu-Silicium's device list, GSMArena for the basics.`,
    `   ${CLI} catalog "<name>"   codenames and model numbers from Google Play's device list${slug ? `\n   ${CLI} references --device ${slug}   this device on the tracker, and the other phones on its chip` : ""}`,
    `3. Find the existing ports and what works on them, mainly with the CLI, starting from my device:`,
    `   ${CLI} references --device <slug>   and ${CLI} status-get --device <slug>: my phone's own repos, branches and per-area states, when the tracker lists it.`,
    `   Nothing for my device: take its specs from step 2, find phones with similar specs (same chip first, then the same chip family, then the same GPU), and search those phones' repos, status, metal acceleration and other drivers:`,
    `   ${CLI} references --chip "<SoC part number, e.g. SM7325>"   and again with the marketing name: the ports on the same or a close chip, their repos and branches, and what works on each. Same chip is best, then the same chip family, then the same GPU.`,
    `   ${CLI} porting --codename <codename> (or porting <slug>, porting --component <name>) lists UniXNU porting records per repo and area. Distinguish device verification, host tests, implementation and plans. ${CLI} components wifi (or adreno, ufs ...) lists drivers and their boards.`,
    `   ${CLI} status-get --device <slug>   every area of a close port (works, in-progress, broken, unknown) with its detail and source; ${CLI} history <slug> shows what changed and when.`,
    `4. Find GPU acceleration and other parts to reuse, matched to my specs:`,
    ...gpuResearch(SITE, CLI, { soc, gpu }, base?.toLowerCase() === "oneios"),
    `   ${CLI} references --area metal   and --area gles, --area gpu: the phones where Metal or OpenGL ES acceleration works, with the repo, branch and source to read. The same for wifi, audio, touch, battery, modem, camera (${CLI} areas lists the names).`,
    `   Search GitHub and the web for my exact chips with "XNU", "IOKit", "kext", "iOS port". Read other ports' drivers first. For registers, firmware loading and power sequencing, cross-check Adreno (freedreno, msm), Mali (Panfrost, Panthor), PowerVR (powervr) or Xclipse (RADV/amdgpu).`,
    `   Prefer the same GPU, Wi-Fi or audio chip as mine. Read their commits for that driver and reuse what fits. Check each license before copying: GPL code (most Linux drivers) is a reference unless the port's license allows it. Credit what you reuse.`,
    `   Known graphics failures, so they are not debugged from scratch (compare with ${CLI} references --area metal, --area video-encode):`,
    `   - White widgets or white snapshot placeholders: iOS writes widget and app snapshots as HEIC through CMPhoto, which asks VideoToolbox for a hardware HEVC encoder. With none, CMPhotoCompressionSessionAddImage fails (codec 'hvc1', error -12900) and the widget stays white. The fix that works: publish Apple's own AppleVideoToolboxParavirtualizationDriver service and back it with the phone's hardware encoder (Android MediaCodec), as OneiOS does; iOS 27 also needs VideoToolbox's tile session (ests, epti, etil, ecti). Read akshaynexus/OneiOS kernel/patches/oneios-hosted/codec/README.md and runtime/bridges/encoder (Rust). Record it as the video-encode area.`,
    `   - Black widgets, black blurs and materials, a black lock screen or Notification Center, Earth or dynamic wallpapers missing: a Metal path that fails (a refused heap or function, an unsupported feature or format) draws black. Check the Metal plug-in's log for what it refused, compare with phones where metal works, and keep widgets on the CPU path until Metal covers them (the Pixel 4 port does).`,
    `   - GPU faults, hangs and out-of-memory: recover and log the fault instead of hanging (the Tab S7+ port recovers after GPU faults); heavy wallpapers can run out of GPU memory on 4 GB phones.`,
    `   Check who already hit it: ${CLI} gpu-issues --kind white-widgets (or black-ui, gpu-fault, out-of-memory ...), with their cause and fix.`,
    `   Log each symptom where others can find it: ${CLI} gpu-issue-add ${DEV} "<symptom>" --kind white-widgets|black-ui|gpu-fault|out-of-memory|artifacts|slow|crash|other --cause "<what causes it>" [--fix "<what fixed it>" --state fixed] --source "<log or commit>"; when it is fixed: ${CLI} gpu-issue-set ${DEV} <id> --state fixed --fix "...". Also set the area (metal, gles, gpu, video-encode) with status-set.`,
    `5. Pick the base project by boot path first, then by chip. See ${SITE}/?tab=repos&family=<name> for each project's devices and sources.`,
    `   - OneiOS (https://github.com/akshaynexus/OneiOS) hosts XNU on Android's kernel. The OneOS app switches between One UI and iOS. ${oneiosPort(SITE)}`,
    `   Consider the following native bases only if the phone can boot a custom image.`,
    `   - HackiOS (oosexgang/hakios-xnu-kernel): native XNU; fastboot boot of a Mu-Silicium UEFI and their EFI loader, iOS runs from RAM and nothing is flashed. Best for the Snapdragon 778G (SM7325) family or a phone that has a Mu-Silicium port.`,
    `   - ios-sweet (dipa-studio/ios-sweet): native XNU with a small fastboot-boot shim; the iOS root goes into userdata (erases Android's data). Best for the Snapdragon 730/732G (SM7150) family; most community ports start here.`,
    `   - UniXNU (UniXNU/UniXNU): native XNU through UEFI (UniXNU boot manager, DarwinBoot); iPadOS; tablets and recent high-end Snapdragon.`,
    `   - Open Mapple (open-mapple/manifest): native XNU on MediaTek phones, mtkloader chained into boot; Metal on Mali through Panfrost.`,
    `   - Scion (Scion-Project/scion-kernel): native XNU on Exynos phones from TWRP; iOS 16 and iOS 27 from one kernel tree.`,
    ``,
    `Plan`,
    `6. Write the plan and show it to me before changing anything. Name the closest ports, what works, which GPU and driver code fits, the base repo and branch, and the risks of unlocking or wiping data. Plan the memory map and board details, screen, storage, touch and buttons, then GPU acceleration, Wi-Fi and audio. Cite the source files or commits and choose libraries using step 7. Gather the port, repos and references the research found in this directory first (clone them side by side or use one REFS file with branches and commits), and start the project from that combined set.`,
    `   Make the first boot diagnosable. Choose the kernel debug patch and USB-based logging or adb tracing that fit this boot path. The commands below are manual reference checks.`,
    `   - Native boot (NEGRONI, https://github.com/akshaynexus/iOSPlus10). The persistent boot log survives USB loss. See https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/README-bootlog.md and https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/0367-negroni-bootlog.patch`,
    `     Keep USB logging alive after a panic. See https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/README-panic.md and https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/0360-negroni-panic-usb.patch`,
    `     The live console streams on UDP 5140 over USB Ethernet. op10tool ctl and op10tool bootlog use UDP 5141. Read https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/patches/xnu/README-usb.md and https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/docs/usb-network.md and check the host script https://raw.githubusercontent.com/akshaynexus/iOSPlus10/main/scripts/debug/usblog.sh`,
    `   - Hosted boot (https://github.com/akshaynexus/OneiOS). Use adb with oneios-tool phone log --follow for live output, log for saved xnuhost sessions and ioslog for iOS unified logs. OneiOS Studio (tools/oneios-gui) also streams the logs. See https://raw.githubusercontent.com/akshaynexus/OneiOS/main/tools/oneios-tool/README.md`,
    `     Trace the guest console and session logs (xnuhost.log, dmesg, /data/local/tmp/oneios/logs) through https://raw.githubusercontent.com/akshaynexus/OneiOS/main/docs/booter.md and https://raw.githubusercontent.com/akshaynexus/OneiOS/main/kernel/patches/oneios-hosted/README.md`,
    ...portTooling(SITE, 7),
    ``,
    `Tracker`,
    `8. As soon as the port's repo exists on GitHub (my fork of the base, under my account), put it on the tracker. Don't wait for it to boot: the device gets a page that fills in as the port makes progress.`,
    `   - sign in with my GitHub account (gh logged in): ${CLI} login`,
    `   - add the repo and the device: ${addRepo}. My GitHub login owns the repo, so the claim is approved at once and I maintain the device.`,
    `   - record the base: ${CLI} repo-lineage OWNER/REPO --base <base OWNER/REPO> --relation fork-of (ported-from when it brings code from another port), and each repo it borrows parts from with --relation uses`,
    `   - mark the areas the plan starts on as in-progress: ${CLI} status-set ${DEV} <area> in-progress --repo OWNER/REPO --detail "<the plan step>" --source "<repo link>"`,
    `9. In the same first commit, install the tracker skill and set up tracker support in the repo so every later session keeps the page current:`,
    `   - skill: mkdir -p .claude/skills/iosonand-tracker && curl -fsSLo .claude/skills/iosonand-tracker/SKILL.md ${SITE}/SKILL.md`,
    `   - .gitignore: .env, .env.*, cli.mjs, TRACKER_QUEUE.md (the key stays in TRACKER_TOKEN or the CLI's saved login, never in a tracked file)`,
    `   - an "## iOSOnAnd tracker" section in AGENTS.md (and CLAUDE.md / .cursorrules if I use those): this port is at ${SITE}/device/${DEV}; follow the iosonand-tracker skill (.claude/skills/iosonand-tracker/SKILL.md; latest at ${SITE}/SKILL.md) — ask once how tracker updates and release posts should go (auto, ask, off in ~/.config/iosonand/agent-prefs.json), update after a phone boot or release as chosen, always ask and show the file and caption before uploading any image or video, and only claim what a log, capture or pushed doc shows. Also write the language and crate-import rule from step 7 there.`,
    `   The full version is "Keep the tracker updated from your repo" on ${SITE}/docs/maintain-a-repo.`,
    `10. Follow the iosonand-tracker skill and my preferences in ~/.config/iosonand/agent-prefs.json. After each boot that proves or breaks something, record it with a public --source (commit or pushed boot log). Always ask me before uploading any screenshot or clip (--photo, media-upload, or update with files). For uncommon hardware that works use ${CLI} feature-add ${DEV} "<name>" works --detail "..." --source "<link>". ${gpuRecord(CLI, DEV)}`,
    ``,
    `Rules: follow ${SITE}/SKILL.md — only claim what a build, log, photo or video shows; anything unproven stays unknown; no personal data or vendor files; never commit API keys; always ask before uploading any image or video, and before anything that wipes or flashes the device.`,
  ].join("\n");
}

export interface ContinuePromptInput extends PortPromptInput {
  device: string;
  deviceName: string;
  repo?: string;
}

/**
 * "Run or improve this port": for someone with this phone who wants to run the
 * existing port, or fork it and keep it going. The agent reads the phone's
 * page through the CLI (what works, history, GPU, issues, porting records),
 * builds and runs the port by its README, and, to improve it, forks the repo,
 * puts the fork on the tracker with the tracker skill and support in it, and
 * records progress as it goes. Shown in the Repos section of a phone's page.
 */
export function continuePrompt({ site, device, deviceName, repo, soc, gpu, base }: ContinuePromptInput): string {
  const SITE = site.replace(/\/+$/, "");
  const REPO = repo?.trim() || "<the port's repo>";
  const report = repo?.trim() ? ` --repo ${REPO}` : "";
  const CLI = "node ~/.local/share/iosonand/cli.mjs";
  const hw = [soc, gpu].filter(Boolean).join(", ");
  const hosted = base?.toLowerCase() === "oneios" || /\/oneios(?:$|[-_])/i.test(REPO);
  const galaxy = hosted || /\b(?:Samsung|Galaxy|SM-[A-Z]\d{3})/i.test(deviceName);
  const upstream = galaxy && !hosted ? "<chosen-upstream>" : REPO;
  return [
    `I have a ${deviceName}${hw ? ` (${hw})` : ""} and want to run the iOS port that exists for it, then help improve it. The port is ${REPO}; the iOSOnAnd tracker at ${SITE}/device/${device}${report ? "?repo=" + encodeURIComponent(REPO) : ""} lists what works on it, with sources.`,
    ``,
    `Tools`,
    `1. Read the tracker skill (${SITE}/SKILL.md) and get the tracker CLI outside the repo (Node 18+, no install; reading needs no login; read cli.mjs and note its sha256 before running):`,
    `   mkdir -p ~/.local/share/iosonand && curl -fsSLo ~/.local/share/iosonand/cli.mjs ${SITE}/cli.mjs && sha256sum ~/.local/share/iosonand/cli.mjs && export TRACKER_URL=${SITE}`,
    `   The HTTP API is described at ${SITE}/api/openapi.json; every GET is public JSON.`,
    ``,
    `Know where the port stands`,
    `2. Read the phone's page: ${CLI} status-get --device ${device}${report} (every area: works, in progress, broken, unknown, with detail and source), ${CLI} history ${device}${report} (what changed lately), ${CLI} gpu-get ${device}${report} (how GPU acceleration works, the frame rate, known GPU issues), ${CLI} porting ${device} (porting records per repo: verified on device, implemented, planned, with build steps), ${CLI} features ${device}${report}.`,
    `   Then read ${REPO}: its README, docs, open issues and recent commits. Check the exact model: the port may need a specific variant, firmware or bootloader state.`,
    ...(galaxy ? [`   ${oneiosChoice} If the listed port requires an unlock this model lacks, skip its boot steps and propose the OneiOS fork plan before changing repos.`] : []),
    `3. Tell me what works, what does not, what is risky (unlocking, erasing data, flashing) and what I need (a PC or Mac, tools, files), before changing anything.`,
    ``,
    `Run it`,
    `4. Only if this port's prerequisites are met, build and boot it as its README says, asking me before anything that unlocks, erases or flashes the phone. Keep the logs.`,
    `5. If it works or fails differently from what the tracker says, tell me; once I agree, record it (sign in first: ${CLI} login, a gist proves my GitHub account; or an API key in TRACKER_TOKEN). Always ask before uploading any screenshot or clip. If I am not a maintainer of this phone yet, the write answers 403: then open an issue on ${REPO} with the logs instead, or carry on with step 6.`,
    ``,
    `Improve it (when I want to work on it)`,
    ...(galaxy ? [`   For OneiOS, follow the hosted port guide. ${oneiosPort(SITE)}`] : []),
    ...(galaxy && !hosted ? [`   Use ${REPO} for <chosen-upstream> when continuing this port, or akshaynexus/OneiOS if we decide to start a hosted fork.`] : []),
    `6. Fork it under my account and keep the original as upstream: gh repo fork ${upstream} --clone && git remote -v. Sync with upstream before each piece of work.`,
    `7. Put the fork on the tracker for this phone with ${CLI} repo-add <MY_FORK> --device ${device}, then ${CLI} repo-lineage <MY_FORK> --base ${upstream} --relation fork-of. My GitHub login owns the fork, so the claim is approved at once. Use --repo <MY_FORK> for its report reads and writes. Never commit a verification code to the main branch.`,
    `8. In the first commit, install the tracker skill and set up tracker support in the fork: mkdir -p .claude/skills/iosonand-tracker && curl -fsSLo .claude/skills/iosonand-tracker/SKILL.md ${SITE}/SKILL.md; .gitignore (.env, .env.*, cli.mjs, TRACKER_QUEUE.md); and an "## iOSOnAnd tracker" section in AGENTS.md (and CLAUDE.md / .cursorrules if I use those) pointing to ${SITE}/device/${device} and the iosonand-tracker skill (.claude/skills/iosonand-tracker/SKILL.md; latest at ${SITE}/SKILL.md) — ask once how tracker updates and release posts should go (auto, ask, off in ~/.config/iosonand/agent-prefs.json), update after a phone boot or release as chosen, always ask before uploading any image or video, and only claim what a log, capture or pushed doc shows. Full version: ${SITE}/docs/maintain-a-repo.`,
    `9. Pick what to improve from the tracker. Check broken, in-progress or unknown areas, open GPU issues (${CLI} gpu-issues --device ${device}) and planned work. Find working code with ${CLI} references --area <area> and ${CLI} components <words>. Reuse what fits, keep licenses and credit it.`,
    ...gpuResearch(SITE, CLI, { soc, gpu }, hosted),
    ...portTooling(SITE, 10),
    `11. Follow the iosonand-tracker skill and my ~/.config/iosonand/agent-prefs.json preferences. After each boot that shows a result, record it on the tracker with a public commit or doc as --source (always ask before uploading images or videos). When a fix works on the phone, offer to open a pull request back to ${upstream} (ask me first and follow its contributing rules).`,
    ``,
    `Rules: follow ${SITE}/SKILL.md — only claim what a build, log, photo or video shows; anything unproven stays unknown; no personal data or vendor files; never commit API keys; always ask before uploading any image or video, and before anything that wipes, unlocks or flashes the phone.`,
  ].join("\n");
}
