import path from "node:path";
import { cacheDir, repoRoot, upstreamVersion } from "./config.mjs";

// Mach-O CPU types (mach/machine.h). CPU_ARCH_ABI64 (0x01000000) | base type.
export const CPU_TYPE_X86_64 = 0x01000007;
export const CPU_TYPE_ARM64 = 0x0100000c;

// Pinned upstream Grok Bot 0.18.0 macOS release artifacts, one descriptor per
// architecture. Every hash below was measured directly from the signed,
// notarized upstream artifact; see PROVENANCE.md for how each was obtained.
//
// Upstream serves these under the `sand/` download prefix. The older `grokbot/`
// prefix that earlier revisions of this repository recorded is no longer served
// for any architecture, so it is deliberately not referenced here.
const TARGETS = {
  arm64: {
    platform: "darwin",
    arch: "arm64",
    updatePlatform: "darwin-arm64",
    upstreamVersion,
    dmgUrl: `https://downloads.cursor.com/sand/stable/darwin-arm64/${upstreamVersion}/Grok_Bot_${upstreamVersion}.dmg`,
    dmgSha256: "a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb",
    dmgBytes: 155793020,
    archivedDmg: path.join(repoRoot, "research-archives", "original", upstreamVersion, "macos-arm64", `Grok_Bot_${upstreamVersion}.dmg`),
    shellSha256: "7fcdbad6228f0b7b90078c9f81968d9246c7f904e62cc5f2bce96dc504e3383e",
    asarSha256: "6665408168466f9cacc6087e917890c17f59d2e2e9c2404a5c4a59ad79c1de58",
    signatureExcludedMachOHash: "0076e3c5a6fda431b0a0c5bf25510c4b37562ff178d4f2053bac32f3885d6875",
    machOCpuType: CPU_TYPE_ARM64,
  },
  x64: {
    platform: "darwin",
    arch: "x64",
    updatePlatform: "darwin-x64",
    upstreamVersion,
    // Intel artifacts carry an `_x64` filename suffix; the arm64 name is unsuffixed.
    dmgUrl: `https://downloads.cursor.com/sand/stable/darwin-x64/${upstreamVersion}/Grok_Bot_${upstreamVersion}_x64.dmg`,
    dmgSha256: "acb0c8ae9dc71dc1326ba70307f8ea104a3acb177792a58a5f3b5e2bd3c0f965",
    dmgBytes: 165469316,
    archivedDmg: path.join(repoRoot, "research-archives", "original", upstreamVersion, "macos-x64", `Grok_Bot_${upstreamVersion}_x64.dmg`),
    shellSha256: "cafc0729eb84e1b10a13acc625d3095c11180f4f4bac99ae4c9fd9c7a783a467",
    asarSha256: "6fe7eb6929f8b2474d76773eeb6aed873a364ec3c4be762fac82b4d33b26af54",
    signatureExcludedMachOHash: "12b5e2e5806e1741ce0c58634a9e856678075f332493af3bc85ddac871a9869d",
    machOCpuType: CPU_TYPE_X86_64,
  },
};

export const supportedMacArches = Object.freeze(Object.keys(TARGETS));

// Caches are architecture-isolated so a previously bootstrapped runtime for one
// architecture can never satisfy a bootstrap for the other.
function withPaths(target) {
  const slug = `${target.platform}-${target.arch}`;
  return Object.freeze({
    ...target,
    slug,
    cachedDmg: path.join(cacheDir, "downloads", slug, path.basename(new URL(target.dmgUrl).pathname)),
    cachedRuntimeApp: path.join(cacheDir, "runtime", slug, "Grok Bot.app"),
  });
}

export function macTargetForArch(arch) {
  const target = TARGETS[arch];
  if (target == null) {
    throw new Error(`Unsupported macOS target architecture "${arch}". Supported: ${supportedMacArches.join(", ")}`);
  }
  return withPaths(target);
}

// The build compiles native Node/Electron addons locally, so the default target
// is always the host architecture. GROK_BOT_TARGET_ARCH exists for inspection
// and tests; it never enables cross-architecture native packaging - callers that
// produce a package must additionally call assertNativeBuildHost().
export function resolveMacTarget({ arch = process.env.GROK_BOT_TARGET_ARCH?.trim() || process.arch } = {}) {
  if (process.platform !== "darwin") {
    throw new Error(`Grok Bot 0.18 packaging targets macOS only; this host reports platform "${process.platform}"`);
  }
  return macTargetForArch(arch);
}

// Shared contract check: every consumer that trusts a descriptor's identity
// fields must reject a partial or hand-rolled object rather than compare
// against undefined.
const SHA256 = /^[0-9a-f]{64}$/;
export function assertCompleteTarget(target, label = "macOS target descriptor") {
  const invalid = target == null
    || target.platform !== "darwin"
    || !supportedMacArches.includes(target.arch)
    || !Number.isInteger(target.machOCpuType)
    || !SHA256.test(target.shellSha256 ?? "")
    || !SHA256.test(target.asarSha256 ?? "")
    || !SHA256.test(target.signatureExcludedMachOHash ?? "");
  if (invalid) throw new TypeError(`A complete ${label} is required (see scripts/lib/mac-targets.mjs)`);
  return target;
}

export function assertNativeBuildHost(target) {
  if (target.arch !== process.arch) {
    throw new Error(
      `Refusing to build a ${target.arch} package on a ${process.arch} host. ` +
        "Native Node/Electron addons are compiled locally, so the build host architecture must equal the target architecture. " +
        "Run this build on a matching Mac."
    );
  }
  return target;
}
