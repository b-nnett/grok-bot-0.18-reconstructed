// Recursively proves that every executable native component inside a packaged
// reconstruction carries a slice for the target architecture.
//
// Mach-O files are identified by their magic bytes rather than by filename, so
// extension-less helper executables and mislabelled payloads are still audited.
// Non-native assets (scripts, images, JSON) are reported as skipped, never as
// failures.
import { readdir, open, stat } from "node:fs/promises";
import path from "node:path";

import { outputApp } from "./lib/config.mjs";
import { CPU_TYPE_ARM64, CPU_TYPE_X86_64, resolveMacTarget } from "./lib/mac-targets.mjs";

const MH_MAGIC_64 = 0xfeedfacf;
const MH_CIGAM_64 = 0xcffaedfe;
const MH_MAGIC_32 = 0xfeedface;
const MH_CIGAM_32 = 0xcefaedfe;
const FAT_MAGIC = 0xcafebabe;
const FAT_MAGIC_64 = 0xcafebabf;

const CPU_NAMES = new Map([
  [CPU_TYPE_ARM64, "arm64"],
  [CPU_TYPE_X86_64, "x86_64"],
  [0x00000007, "i386"],
  [0x0000000c, "arm"],
]);

const cpuName = cpuType => CPU_NAMES.get(cpuType >>> 0) ?? `0x${(cpuType >>> 0).toString(16)}`;

// Every root that must exist AND must actually contain native code. Requiring a
// non-zero count is what stops an emptied or relocated payload from passing.
const REQUIRED_ROOTS = [
  "Contents/MacOS",
  "Contents/Frameworks",
  "Contents/Resources/app.asar.unpacked/dist/deps",
  "Contents/Resources/app.asar.unpacked/dist/native",
  "Contents/Resources/app.asar.unpacked/dist/node-deps",
];

async function readAt(file, offset, length) {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const readHead = (file, length) => readAt(file, 0, length);

// Reads the CPU type out of a thin Mach-O header at `offset`, or null when
// there is no Mach-O header there.
async function machOCpuTypeAt(file, offset) {
  const head = await readAt(file, offset, 8);
  if (head.length < 8) return null;
  const magic = head.readUInt32LE(0);
  if (magic !== MH_MAGIC_64 && magic !== MH_CIGAM_64 && magic !== MH_MAGIC_32 && magic !== MH_CIGAM_32) return null;
  const swapped = magic === MH_CIGAM_64 || magic === MH_CIGAM_32;
  return {
    cpuType: swapped ? head.readInt32BE(4) : head.readInt32LE(4),
    bits: magic === MH_MAGIC_64 || magic === MH_CIGAM_64 ? 64 : 32,
  };
}

// Returns null for anything that is not a Mach-O image.
export async function inspectMachO(file) {
  const head = await readHead(file, 8);
  if (head.length < 8) return null;
  const beMagic = head.readUInt32BE(0);
  const leMagic = head.readUInt32LE(0);

  if (beMagic === FAT_MAGIC || beMagic === FAT_MAGIC_64) {
    const wide = beMagic === FAT_MAGIC_64;
    const count = head.readUInt32BE(4);
    if (count === 0 || count > 64) throw new Error(`implausible fat arch count ${count} in ${file}`);
    const entrySize = wide ? 32 : 20;
    const headerLength = 8 + count * entrySize;
    const table = await readHead(file, headerLength);
    if (table.length < headerLength) throw new Error(`truncated fat header in ${file}`);
    const slices = [];
    for (let index = 0; index < count; index += 1) {
      const entry = 8 + index * entrySize;
      const declared = table.readInt32BE(entry);
      const offset = wide ? Number(table.readBigUInt64BE(entry + 8)) : table.readUInt32BE(entry + 8);
      // A fat table is the image's own claim about its payload. Read each
      // slice's real Mach-O header and audit that instead, so a crafted table
      // cannot present arm64 machine code as an x86_64 slice.
      const actual = await machOCpuTypeAt(file, offset);
      if (actual == null) throw new Error(`fat slice ${index} at offset ${offset} is not a Mach-O image in ${file}`);
      if (actual.cpuType !== declared) {
        throw new Error(`fat header declares ${cpuName(declared)} for slice ${index} but the slice itself is ${cpuName(actual.cpuType)} in ${file}`);
      }
      slices.push(actual.cpuType);
    }
    return { kind: "fat", slices };
  }
  if (leMagic === MH_MAGIC_64 || leMagic === MH_CIGAM_64 || leMagic === MH_MAGIC_32 || leMagic === MH_CIGAM_32) {
    const thin = await machOCpuTypeAt(file, 0);
    return { kind: "thin", bits: thin.bits, slices: [thin.cpuType] };
  }
  return null;
}

// Deliberately does not swallow readdir failures: an unreadable directory must
// surface as an error, never as "nothing to audit here".
async function* walk(root) {
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const target = path.join(root, entry.name);
    if (entry.isSymbolicLink()) continue; // frameworks alias Versions/Current
    if (entry.isDirectory()) yield* walk(target);
    else if (entry.isFile()) yield target;
  }
}

export async function auditPackageArchitecture({ appPath = outputApp, target = resolveMacTarget() } = {}) {
  const expected = target.machOCpuType;
  const machO = [];
  const failures = [];
  let skipped = 0;

  for await (const file of walk(appPath)) {
    let inspected;
    try {
      inspected = await inspectMachO(file);
    } catch (error) {
      failures.push({ path: path.relative(appPath, file), reason: error.message });
      continue;
    }
    if (inspected == null) {
      skipped += 1;
      continue;
    }
    const relative = path.relative(appPath, file);
    const record = {
      path: relative,
      kind: inspected.kind,
      bits: inspected.bits ?? null,
      slices: inspected.slices.map(cpuName),
    };
    machO.push(record);
    if (!inspected.slices.includes(expected)) {
      failures.push({
        path: relative,
        reason: `no ${cpuName(expected)} slice (found ${record.slices.join(", ") || "none"})`,
      });
    }
  }

  const coverage = {};
  for (const relative of REQUIRED_ROOTS) {
    coverage[relative] = machO.filter(record => record.path.startsWith(`${relative}/`)).length;
  }

  const missingRoots = [];
  const emptyRoots = [];
  for (const relative of REQUIRED_ROOTS) {
    let present = false;
    try {
      present = (await stat(path.join(appPath, relative))).isDirectory();
    } catch {
      present = false;
    }
    if (!present) missingRoots.push(relative);
    else if (coverage[relative] === 0) emptyRoots.push(relative);
  }

  return {
    schemaVersion: 1,
    app: path.basename(appPath),
    platform: target.platform,
    arch: target.arch,
    expectedCpuType: cpuName(expected),
    machOCount: machO.length,
    nonNativeFileCount: skipped,
    coverage,
    missingRoots,
    emptyRoots,
    machO: machO.sort((left, right) => left.path.localeCompare(right.path)),
    failures,
  };
}

if (import.meta.filename === process.argv[1]) {
  const target = resolveMacTarget();
  const report = await auditPackageArchitecture({ target });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.missingRoots.length > 0) {
    console.error(`Architecture audit could not find required roots: ${report.missingRoots.join(", ")}`);
    process.exit(1);
  }
  if (report.emptyRoots.length > 0) {
    console.error(`Architecture audit found no native code in required roots: ${report.emptyRoots.join(", ")}`);
    process.exit(1);
  }
  if (report.failures.length > 0) {
    console.error(`Architecture audit failed for ${report.failures.length} component(s):`);
    for (const failure of report.failures) console.error(`  ${failure.path}: ${failure.reason}`);
    process.exit(1);
  }
  const universal = report.machO.filter(record => record.kind === "fat");
  const detail = universal.length === 0
    ? `all thin ${report.expectedCpuType}`
    : `${report.machOCount - universal.length} thin ${report.expectedCpuType} + ${universal.length} universal carrying a verified ${report.expectedCpuType} slice (${universal.map(record => record.path).join(", ")})`;
  console.error(`Architecture audit passed: ${report.machOCount} Mach-O components, ${detail}.`);
  console.error(`Scope: every Mach-O found carries a slice for the target, and each required root holds at least one. The audit does not hold an expected inventory, so a package with a native component deleted, or replaced by a non-Mach-O file, audits clean at a lower count (${report.machOCount} here). Nothing else in the pipeline covers that either.`);
}
