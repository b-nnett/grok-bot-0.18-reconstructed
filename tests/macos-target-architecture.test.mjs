import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CPU_TYPE_ARM64,
  CPU_TYPE_X86_64,
  assertNativeBuildHost,
  macTargetForArch,
  resolveMacTarget,
  supportedMacArches,
} from "../scripts/lib/mac-targets.mjs";
import { inspectReconstructedMacShell, parseMachO, signatureExcludedMachOHash } from "../scripts/lib/macos-shell-invariant.mjs";
import { validateRuntimeApp } from "../scripts/lib/runtime.mjs";
import { verifyOfficialMacReference, verifyUnpackedRuntimeManifest } from "../scripts/lib/macos-package-verification.mjs";
import { auditPackageArchitecture, inspectMachO } from "../scripts/audit-package-architecture.mjs";

// A minimal but structurally valid thin 64-bit Mach-O carrying a single
// LC_CODE_SIGNATURE, which is what parseMachO requires to bound the image.
function buildThinMachO({ cpuType, cpuSubtype = 0, signatureBytes = 32, magic = 0xfeedfacf }) {
  const header = Buffer.alloc(32);
  header.writeUInt32LE(magic, 0);
  header.writeInt32LE(cpuType, 4);
  header.writeInt32LE(cpuSubtype, 8);
  header.writeUInt32LE(2, 12); // MH_EXECUTE
  header.writeUInt32LE(1, 16); // ncmds
  header.writeUInt32LE(16, 20); // sizeofcmds
  header.writeUInt32LE(0, 24);
  const command = Buffer.alloc(16);
  command.writeUInt32LE(0x1d, 0); // LC_CODE_SIGNATURE
  command.writeUInt32LE(16, 4);
  command.writeUInt32LE(48, 8); // dataOffset immediately after the command
  command.writeUInt32LE(signatureBytes, 12);
  return Buffer.concat([header, command, Buffer.alloc(signatureBytes, 0xab)]);
}

// A real universal image: a fat table plus the slice payloads it points at.
// `actual` lets a test build one whose table lies about what its slices contain.
function buildFatMachO({ declared = [CPU_TYPE_X86_64, CPU_TYPE_ARM64], actual } = {}) {
  const slices = actual ?? declared;
  const entrySize = 20;
  const sliceSize = 64;
  const offsets = declared.map((_, index) => 4096 * (index + 1));
  const buffer = Buffer.alloc(offsets[offsets.length - 1] + sliceSize);
  buffer.writeUInt32BE(0xcafebabe, 0);
  buffer.writeUInt32BE(declared.length, 4);
  declared.forEach((cpuType, index) => {
    const entry = 8 + index * entrySize;
    buffer.writeInt32BE(cpuType, entry);
    buffer.writeInt32BE(0, entry + 4);
    buffer.writeUInt32BE(offsets[index], entry + 8);
    buffer.writeUInt32BE(sliceSize, entry + 12);
    buffer.writeUInt32BE(12, entry + 16);
  });
  slices.forEach((cpuType, index) => {
    buffer.writeUInt32LE(0xfeedfacf, offsets[index]);
    buffer.writeInt32LE(cpuType, offsets[index] + 4);
  });
  return buffer;
}

const PLIST = version => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleIdentifier</key><string>com.anysphere.sand</string>
</dict></plist>`;

// Builds a throwaway .app that looks like an upstream runtime.
async function makeRuntimeApp(root, { version = "0.18.0", cpuType = CPU_TYPE_X86_64, platform = "darwin", arch = "x64" } = {}) {
  const app = path.join(root, "Grok Bot.app");
  const deps = path.join(app, "Contents", "Resources", "app.asar.unpacked", "dist", "deps");
  await mkdir(path.join(app, "Contents", "MacOS"), { recursive: true });
  await mkdir(deps, { recursive: true });
  await writeFile(path.join(app, "Contents", "Info.plist"), PLIST(version));
  await writeFile(path.join(app, "Contents", "MacOS", "Grok Bot"), buildThinMachO({ cpuType }));
  await writeFile(
    path.join(deps, "runtime-deps-manifest.json"),
    JSON.stringify({ platform, arch, required: [], copied: [], nodeFiles: ["x/y.node"] }),
  );
  return app;
}

test("every supported macOS target resolves with a complete artifact identity", () => {
  assert.deepEqual([...supportedMacArches].sort(), ["arm64", "x64"]);
  for (const arch of supportedMacArches) {
    const target = macTargetForArch(arch);
    assert.equal(target.platform, "darwin");
    assert.equal(target.arch, arch);
    assert.equal(target.updatePlatform, `darwin-${arch}`);
    assert.equal(target.upstreamVersion, "0.18.0");
    for (const field of ["dmgSha256", "shellSha256", "asarSha256", "signatureExcludedMachOHash"]) {
      assert.match(target[field], /^[0-9a-f]{64}$/, `${arch}.${field} must be a sha256`);
    }
    assert.ok(Number.isInteger(target.dmgBytes) && target.dmgBytes > 0);
    assert.match(target.dmgUrl, /^https:\/\/downloads\.cursor\.com\/sand\/stable\//);
    assert.ok(target.dmgUrl.includes(`darwin-${arch}`), `${arch} DMG URL must be architecture specific`);
  }
  assert.equal(macTargetForArch("arm64").machOCpuType, CPU_TYPE_ARM64);
  assert.equal(macTargetForArch("x64").machOCpuType, CPU_TYPE_X86_64);
  assert.throws(() => macTargetForArch("riscv"), /Unsupported macOS target architecture/);
});

test("the two architectures never share an artifact identity", () => {
  const arm = macTargetForArch("arm64");
  const intel = macTargetForArch("x64");
  for (const field of ["dmgUrl", "dmgSha256", "shellSha256", "asarSha256", "signatureExcludedMachOHash", "machOCpuType"]) {
    assert.notEqual(arm[field], intel[field], `${field} must differ per architecture`);
  }
});

test("runtime and download caches are architecture-isolated", () => {
  const arm = macTargetForArch("arm64");
  const intel = macTargetForArch("x64");
  assert.notEqual(arm.cachedRuntimeApp, intel.cachedRuntimeApp);
  assert.notEqual(arm.cachedDmg, intel.cachedDmg);
  assert.ok(arm.cachedRuntimeApp.includes(`${path.sep}darwin-arm64${path.sep}`));
  assert.ok(intel.cachedRuntimeApp.includes(`${path.sep}darwin-x64${path.sep}`));
  assert.ok(arm.cachedDmg.includes(`${path.sep}darwin-arm64${path.sep}`));
  assert.ok(intel.cachedDmg.includes(`${path.sep}darwin-x64${path.sep}`));
  // Neither cache may be a prefix of the other, so one can never satisfy the other.
  assert.ok(!arm.cachedRuntimeApp.startsWith(intel.cachedRuntimeApp));
  assert.ok(!intel.cachedRuntimeApp.startsWith(arm.cachedRuntimeApp));
});

test("a non-host architecture is always refused for a native build", () => {
  // Platform independent: this holds wherever the suite runs, including CI.
  const hostTarget = macTargetForArch(process.arch);
  assert.equal(assertNativeBuildHost(hostTarget), hostTarget);
  const otherArch = process.arch === "arm64" ? "x64" : "arm64";
  assert.throws(
    () => assertNativeBuildHost(macTargetForArch(otherArch)),
    /build host architecture must equal the target architecture/,
  );
});

test("target selection derives from the host and is refused off macOS", () => {
  // Cleared so the assertion reflects the host, not whatever the developer or CI
  // happens to have exported.
  const previous = process.env.GROK_BOT_TARGET_ARCH;
  delete process.env.GROK_BOT_TARGET_ARCH;
  try {
    if (process.platform !== "darwin") {
      // macOS packaging targets must not resolve at all on another platform.
      assert.throws(() => resolveMacTarget(), /targets macOS only/);
      return;
    }
    assert.equal(resolveMacTarget().arch, process.arch);
    assert.equal(resolveMacTarget({ arch: "x64" }).arch, "x64");
    assert.equal(resolveMacTarget({ arch: "arm64" }).arch, "arm64");
    // The override is honoured when set, but never silently changes the default.
    process.env.GROK_BOT_TARGET_ARCH = "x64";
    assert.equal(resolveMacTarget().arch, "x64");
  } finally {
    if (previous === undefined) delete process.env.GROK_BOT_TARGET_ARCH;
    else process.env.GROK_BOT_TARGET_ARCH = previous;
  }
});

test("Mach-O parsing accepts each architecture only under its own expectation", () => {
  const arm = buildThinMachO({ cpuType: CPU_TYPE_ARM64 });
  const intel = buildThinMachO({ cpuType: CPU_TYPE_X86_64 });

  assert.equal(parseMachO(arm, { expectedCpuType: CPU_TYPE_ARM64 }).cpuType, CPU_TYPE_ARM64);
  assert.equal(parseMachO(intel, { expectedCpuType: CPU_TYPE_X86_64 }).cpuType, CPU_TYPE_X86_64);

  assert.throws(() => parseMachO(arm, { expectedCpuType: CPU_TYPE_X86_64 }), /expected a x86_64 Mach-O executable, got arm64/);
  assert.throws(() => parseMachO(intel, { expectedCpuType: CPU_TYPE_ARM64 }), /expected a arm64 Mach-O executable, got x86_64/);
});

test("Mach-O parsing rejects fat and non-Mach-O images instead of trusting the magic", () => {
  assert.throws(() => parseMachO(buildFatMachO(), { expectedCpuType: CPU_TYPE_X86_64 }), /fat\/universal binary/);
  assert.throws(
    () => parseMachO(buildThinMachO({ cpuType: CPU_TYPE_X86_64, magic: 0xcffaedfe }), { expectedCpuType: CPU_TYPE_X86_64 }),
    /byte-swapped image/,
  );
  assert.throws(() => parseMachO(Buffer.alloc(64), { expectedCpuType: CPU_TYPE_X86_64 }), /got magic 0x0/);
});

test("the signature-excluded hash still distinguishes architectures", () => {
  const arm = buildThinMachO({ cpuType: CPU_TYPE_ARM64 });
  const intel = buildThinMachO({ cpuType: CPU_TYPE_X86_64 });
  assert.notEqual(signatureExcludedMachOHash(arm), signatureExcludedMachOHash(intel));
  // Signature payload changes must not alter the normalized identity.
  const intelResigned = buildThinMachO({ cpuType: CPU_TYPE_X86_64, signatureBytes: 64 });
  assert.equal(signatureExcludedMachOHash(intel), signatureExcludedMachOHash(intelResigned));
});

// validateRuntimeApp reads CFBundleShortVersionString with /usr/bin/plutil, an
// absolute macOS path, so these three cannot run on a Linux CI runner. Forcing
// process.platform on a Mac does not expose that: the real binary is still
// there. Skip on the platform, the same way the ASAR test below does.
const MACOS_ONLY = { skip: process.platform !== "darwin" ? "macOS only (validateRuntimeApp spawns /usr/bin/plutil)" : false };

test("a runtime is rejected when its architecture does not match the target", MACOS_ONLY, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-arch-"));
  try {
    const intelApp = await makeRuntimeApp(root, { cpuType: CPU_TYPE_X86_64, arch: "x64" });
    await assert.doesNotReject(validateRuntimeApp(intelApp, macTargetForArch("x64")));
    await assert.rejects(validateRuntimeApp(intelApp, macTargetForArch("arm64")), /is not a arm64 build/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a runtime is rejected when its native manifest disagrees with its shell", MACOS_ONLY, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-manifest-"));
  try {
    // An Intel shell carrying an arm64 native manifest must never be accepted.
    const mixed = await makeRuntimeApp(root, { cpuType: CPU_TYPE_X86_64, arch: "arm64" });
    await assert.rejects(validateRuntimeApp(mixed, macTargetForArch("x64")), /declares darwin\/arm64, expected darwin\/x64/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a runtime is rejected when its version is wrong", MACOS_ONLY, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-version-"));
  try {
    const app = await makeRuntimeApp(root, { version: "0.24.0" });
    await assert.rejects(validateRuntimeApp(app, macTargetForArch("x64")), /Expected Grok Bot 0\.18\.0, got 0\.24\.0/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("canonical artifact verification requires a COMPLETE target descriptor", async () => {
  const complete = macTargetForArch("x64");
  const partials = [
    undefined,
    {},
    { ...complete, platform: "win32" },
    { ...complete, arch: "universal" },
    { ...complete, shellSha256: undefined },
    { ...complete, asarSha256: "not-a-hash" },
    { ...complete, signatureExcludedMachOHash: undefined },
    { ...complete, machOCpuType: undefined },
  ];
  for (const target of partials) {
    await assert.rejects(
      verifyOfficialMacReference({ runtimeApp: "/nonexistent/Grok Bot.app", target }),
      /complete macOS target descriptor is required/,
      `partial descriptor ${JSON.stringify(target && Object.keys(target).length ? "mutated" : target)} must be refused`,
    );
  }
});

test("the unpacked runtime manifest check never assumes an architecture", async () => {
  for (const arch of [undefined, null, "arm64x", "universal"]) {
    await assert.rejects(
      verifyUnpackedRuntimeManifest({ sourceUnpackedRoot: "/a", packagedUnpackedRoot: "/b", arch }),
      /An explicit target arch is required/,
      `arch=${String(arch)} must be refused rather than defaulted`,
    );
  }
});

// Builds the minimum bundle shape the architecture audit insists on covering.
async function makePackagedApp(root, { plant, emptyRoot } = {}) {
  const app = path.join(root, "Packaged.app");
  const unpacked = path.join(app, "Contents", "Resources", "app.asar.unpacked", "dist");
  const frameworks = path.join(app, "Contents", "Frameworks");
  await mkdir(path.join(app, "Contents", "MacOS"), { recursive: true });
  await mkdir(frameworks, { recursive: true });
  for (const leaf of ["deps", "native", "node-deps"]) await mkdir(path.join(unpacked, leaf), { recursive: true });
  await writeFile(path.join(app, "Contents", "MacOS", "Grok Bot"), buildThinMachO({ cpuType: CPU_TYPE_X86_64 }));
  // Every required root must hold real native code, mirroring a real bundle.
  await writeFile(path.join(frameworks, "Electron Framework"), buildThinMachO({ cpuType: CPU_TYPE_X86_64 }));
  await writeFile(path.join(unpacked, "deps", "ok.node"), buildThinMachO({ cpuType: CPU_TYPE_X86_64 }));
  await writeFile(path.join(unpacked, "node-deps", "parser.node"), buildThinMachO({ cpuType: CPU_TYPE_X86_64 }));
  // Non-native assets must never be mistaken for a problem.
  await writeFile(path.join(unpacked, "deps", "package.json"), '{"name":"x"}');
  await writeFile(path.join(unpacked, "native", "launcher"), buildFatMachO());
  if (plant) await writeFile(path.join(unpacked, "deps", plant.name), buildThinMachO({ cpuType: plant.cpuType }));
  if (emptyRoot) await rm(path.join(app, emptyRoot), { recursive: true, force: true }).then(() => mkdir(path.join(app, emptyRoot), { recursive: true }));
  return app;
}

test("the architecture audit passes a clean Intel package and ignores non-native assets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-audit-ok-"));
  try {
    const app = await makePackagedApp(root);
    const report = await auditPackageArchitecture({ appPath: app, target: macTargetForArch("x64") });
    assert.deepEqual(report.failures, []);
    assert.deepEqual(report.missingRoots, []);
    assert.equal(report.machOCount, 5);
    assert.deepEqual(report.emptyRoots, []);
    for (const [root, count] of Object.entries(report.coverage)) {
      assert.ok(count > 0, `${root} must contain audited native code`);
    }
    assert.ok(report.nonNativeFileCount >= 1, "package.json must be counted as non-native, not failed");
    // The universal launcher satisfies an Intel target because it has an x86_64 slice.
    assert.ok(report.machO.some(entry => entry.kind === "fat" && entry.slices.includes("x86_64")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the architecture audit fails an Intel package that hides an arm64 native module", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-audit-leak-"));
  try {
    // Deliberately extension-less so the audit cannot rely on the filename.
    const app = await makePackagedApp(root, { plant: { name: "sneaky-binary", cpuType: CPU_TYPE_ARM64 } });
    const report = await auditPackageArchitecture({ appPath: app, target: macTargetForArch("x64") });
    assert.equal(report.failures.length, 1);
    assert.match(report.failures[0].path, /sneaky-binary$/);
    assert.match(report.failures[0].reason, /no x86_64 slice \(found arm64\)/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the same package is judged against whichever architecture is requested", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-audit-arm-"));
  try {
    const app = await makePackagedApp(root);
    const armReport = await auditPackageArchitecture({ appPath: app, target: macTargetForArch("arm64") });
    // An all-Intel package must fail an arm64 audit, proving the audit is not hardcoded.
    assert.ok(armReport.failures.length >= 2, "Intel-only components must fail an arm64 audit");
    assert.ok(armReport.failures.every(failure => /no arm64 slice/.test(failure.reason)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Mach-O detection is content-based, not extension-based", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-detect-"));
  try {
    const nativeNoExtension = path.join(root, "helper");
    const textPretendingToBeNative = path.join(root, "fake.node");
    await writeFile(nativeNoExtension, buildThinMachO({ cpuType: CPU_TYPE_X86_64 }));
    await writeFile(textPretendingToBeNative, "#!/bin/sh\necho not native\n");
    assert.equal((await inspectMachO(nativeNoExtension)).kind, "thin");
    assert.equal(await inspectMachO(textPretendingToBeNative), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Building an ASAR is a macOS-only operation and pulls in the full build
// pipeline, so this stays scoped to macOS rather than loading that machinery on
// a non-macOS CI runner.
test("an ASAR can never be produced for a non-host architecture", { skip: process.platform !== "darwin" ? "macOS only" : false }, async () => {
  const previous = process.env.GROK_BOT_TARGET_ARCH;
  process.env.GROK_BOT_TARGET_ARCH = process.arch === "arm64" ? "x64" : "arm64";
  try {
    const builders = await import("../scripts/clean-build.mjs");
    // Off macOS the target cannot resolve at all; on macOS the host-architecture
    // assert is what refuses. Either way an ASAR must never be produced.
    // Both ASAR entry points must refuse before doing any work, so the override
    // cannot mislabel an archive's embedded provenance.
    for (const name of ["buildReconstructedAsar", "buildFidelityReconstructedAsar"]) {
      await assert.rejects(
        builders[name](),
        /build host architecture must equal the target architecture/,
        `${name} must refuse a non-host target`,
      );
    }
  } finally {
    if (previous === undefined) delete process.env.GROK_BOT_TARGET_ARCH;
    else process.env.GROK_BOT_TARGET_ARCH = previous;
  }
});

test("the shell invariant refuses an architecture-blind comparison", () => {
  const official = buildThinMachO({ cpuType: CPU_TYPE_X86_64 });
  const reconstructed = buildThinMachO({ cpuType: CPU_TYPE_X86_64, signatureBytes: 64 });
  // Omitting the expected CPU type must fail rather than silently compare
  // whatever architecture happens to be present.
  assert.throws(
    () => inspectReconstructedMacShell(official, reconstructed),
    /requires an expected Mach-O CPU type/,
  );
  const inspected = inspectReconstructedMacShell(official, reconstructed, { expectedCpuType: CPU_TYPE_X86_64 });
  assert.equal(inspected.structuralMatch, true);
  assert.equal(inspected.officialNormalizedHash, inspected.reconstructedNormalizedHash);
  // And a genuinely cross-architecture pair is still refused.
  assert.throws(
    () => inspectReconstructedMacShell(official, buildThinMachO({ cpuType: CPU_TYPE_ARM64 }), { expectedCpuType: CPU_TYPE_X86_64 }),
    /expected a x86_64 Mach-O executable, got arm64/,
  );
});

test("the architecture audit fails a package whose required root was emptied", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-audit-empty-"));
  try {
    // An emptied Frameworks tree is the exact shape that must never read as "passed":
    // in a real bundle it carries the largest native payload.
    const app = await makePackagedApp(root, { emptyRoot: "Contents/Frameworks" });
    const report = await auditPackageArchitecture({ appPath: app, target: macTargetForArch("x64") });
    assert.deepEqual(report.missingRoots, []);
    assert.deepEqual(report.emptyRoots, ["Contents/Frameworks"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the architecture audit surfaces an unreadable tree instead of skipping it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-audit-unreadable-"));
  try {
    const app = await makePackagedApp(root);
    await assert.rejects(
      auditPackageArchitecture({ appPath: path.join(app, "Contents", "DoesNotExist"), target: macTargetForArch("x64") }),
      /ENOENT/,
      "an unwalkable tree must raise, never report an empty clean audit",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a fat header that lies about its slices is rejected", async () => {
  // The defect this guards: the audit read each slice's CPU type out of the fat
  // table, which is the image's own claim about itself, and never opened the
  // slice. A universal declaring x86_64 over arm64 machine code passed as
  // "all x86_64" - the claim the audit exists to make.
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-fatlie-"));
  try {
    const honest = path.join(root, "honest");
    const lying = path.join(root, "lying");
    await writeFile(honest, buildFatMachO({ declared: [CPU_TYPE_X86_64, CPU_TYPE_ARM64] }));
    await writeFile(lying, buildFatMachO({ declared: [CPU_TYPE_X86_64], actual: [CPU_TYPE_ARM64] }));

    const inspected = await inspectMachO(honest);
    assert.equal(inspected.kind, "fat");
    assert.deepEqual(inspected.slices, [CPU_TYPE_X86_64, CPU_TYPE_ARM64]);

    await assert.rejects(inspectMachO(lying), /declares x86_64 for slice 0 but the slice itself is arm64/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
