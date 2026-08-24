// Regenerates the cross-architecture measurements recorded in PROVENANCE.md.
//
// The claim that the shipped renderer is byte-identical across architectures is
// load bearing: it is why one renderer provenance is shared by both targets.
// This script recomputes it from the artifacts themselves rather than leaving it
// asserted in prose.
//
// Usage:
//   node scripts/compare-mac-architectures.mjs [--arm64 <App.app>] [--x64 <App.app>]
//
// Each side defaults to that architecture's bootstrapped runtime cache, falling
// back to mounting its cached or preserved DMG read-only.
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { openSync, readSync, closeSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { macTargetForArch, supportedMacArches } from "./lib/mac-targets.mjs";
import { run } from "./lib/process.mjs";
import { SYSTEM_TOOLS } from "./lib/system-tools.mjs";

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// Upstream embeds its CI job path in emitted bundles. It differs per build and
// carries no product meaning, so it is normalized before comparison.
const BUILDKITE = /buildkite-job-[0-9a-f-]{36}\/sand-release-build-[0-9a-f-]{36}\.[A-Za-z0-9]{8}/g;

const exists = async target => access(target).then(() => true, () => false);

const SHA256_HEX = /^[0-9a-f]{64}$/;

// Reads an ASAR into a path -> {bytes, sha256, buffer} inventory. The data
// section starts at a 4-byte aligned offset recorded in the pickle header, not
// simply after the JSON, so it is read from the header rather than assumed.
//
// Entries the header marks `unpacked` carry no bytes inside the archive: they
// live beside it under `app.asar.unpacked/`. Those bytes are read from there so
// that every entry in the inventory carries a hash of real bytes. An entry that
// cannot be hashed is never recorded - a comparison that could not be performed
// must surface as an error, never as a pair of absent hashes that compare equal.
function readAsarInventory(archive, unpackedRoot) {
  const fd = openSync(archive, "r");
  try {
    const head = Buffer.alloc(16);
    readSync(fd, head, 0, 16, 0);
    const base = 8 + head.readUInt32LE(4);
    const jsonLength = head.readUInt32LE(12);
    const raw = Buffer.alloc(jsonLength);
    readSync(fd, raw, 0, jsonLength, 16);
    const inventory = new Map();
    const unreadable = [];
    (function walk(node, prefix) {
      for (const [name, entry] of Object.entries(node.files ?? {})) {
        const relative = prefix ? `${prefix}/${name}` : name;
        if (entry.files) {
          walk(entry, relative);
          continue;
        }
        if (entry.unpacked) {
          const source = path.join(unpackedRoot, ...relative.split("/"));
          let buffer;
          try {
            buffer = readFileSync(source);
          } catch (cause) {
            unreadable.push(`${relative} (unpacked, expected at ${source}: ${cause.code ?? cause.message})`);
            continue;
          }
          inventory.set(relative, { bytes: buffer.length, sha256: sha256(buffer), buffer, unpacked: true });
          continue;
        }
        // Anything else must be a packed regular file with a real extent. A
        // symlink or a size-less node has no bytes here, and guessing is worse
        // than refusing.
        if (!Number.isInteger(entry.size) || !Number.isFinite(Number(entry.offset))) {
          unreadable.push(`${relative} (packed entry has no readable extent in the archive header)`);
          continue;
        }
        const buffer = Buffer.alloc(entry.size);
        readSync(fd, buffer, 0, entry.size, base + Number(entry.offset));
        inventory.set(relative, { bytes: entry.size, sha256: sha256(buffer), buffer, unpacked: false });
      }
    })(JSON.parse(raw.toString("utf8")), "");
    if (unreadable.length > 0) {
      throw new Error(
        `${unreadable.length} entr${unreadable.length === 1 ? "y" : "ies"} of ${archive} could not be read, so no ` +
          `cross-architecture comparison of this archive is possible:\n  ${unreadable.slice(0, 20).join("\n  ")}` +
          `${unreadable.length > 20 ? `\n  ... and ${unreadable.length - 20} more` : ""}`
      );
    }
    return inventory;
  } finally {
    closeSync(fd);
  }
}

async function resolveApp(arch, override, mounts) {
  if (override) return override;
  const target = macTargetForArch(arch);
  if (await exists(target.cachedRuntimeApp)) return target.cachedRuntimeApp;
  for (const image of [target.cachedDmg, target.archivedDmg]) {
    if (!(await exists(image))) continue;
    const mount = await mkdtemp(path.join(tmpdir(), `grok-bot-compare-${arch}-`));
    await run(SYSTEM_TOOLS.hdiutil, ["attach", "-readonly", "-nobrowse", "-mountpoint", mount, image]);
    mounts.push(mount);
    return path.join(mount, "Grok Bot.app");
  }
  throw new Error(
    `No ${arch} artifact available. Bootstrap on a ${arch} Mac, or place its DMG at ${target.cachedDmg} or ${target.archivedDmg}.`
  );
}

function readArgument(argv, flag) {
  const index = argv.indexOf(flag);
  if (index === -1) return null;
  const value = argv[index + 1];
  if (value == null || value.startsWith("--")) throw new Error(`${flag} requires a path`);
  return path.resolve(value);
}

export async function compareMacArchitectures({ apps } = {}) {
  const inventories = {};
  for (const arch of supportedMacArches) {
    const archive = path.join(apps[arch], "Contents", "Resources", "app.asar");
    const unpackedRoot = path.join(apps[arch], "Contents", "Resources", "app.asar.unpacked");
    inventories[arch] = {
      app: apps[arch],
      archive,
      asarSha256: sha256(await readFile(archive)),
      files: readAsarInventory(archive, unpackedRoot),
    };
  }
  const [left, right] = supportedMacArches;
  const leftFiles = inventories[left].files;
  const rightFiles = inventories[right].files;
  const leftOnly = [...leftFiles.keys()].filter(key => !rightFiles.has(key)).sort();
  const rightOnly = [...rightFiles.keys()].filter(key => !leftFiles.has(key)).sort();
  const shared = [...leftFiles.keys()].filter(key => rightFiles.has(key)).sort();

  const differing = [];
  for (const relative of shared) {
    const a = leftFiles.get(relative);
    const b = rightFiles.get(relative);
    // Belt and braces: "no hash" must never be able to masquerade as "equal
    // hashes". readAsarInventory already refuses to record an unhashed entry.
    if (!SHA256_HEX.test(a.sha256 ?? "") || !SHA256_HEX.test(b.sha256 ?? "")) {
      throw new Error(`Refusing to report on "${relative}": one or both sides carry no hash of real bytes.`);
    }
    if (a.sha256 === b.sha256) continue;
    const record = {
      path: relative,
      unpacked: a.unpacked === true || b.unpacked === true,
      [`${left}Sha256`]: a.sha256,
      [`${right}Sha256`]: b.sha256,
    };
    if (a.buffer && b.buffer) {
      const normalizedA = sha256(Buffer.from(a.buffer.toString("binary").replace(BUILDKITE, "<BUILDKITE>"), "binary"));
      const normalizedB = sha256(Buffer.from(b.buffer.toString("binary").replace(BUILDKITE, "<BUILDKITE>"), "binary"));
      record.identicalAfterNormalizingBuildPaths = normalizedA === normalizedB;
    }
    differing.push(record);
  }

  const rendererShared = shared.filter(relative => relative.startsWith("dist/renderer/"));
  const rendererDiffering = differing.filter(record => record.path.startsWith("dist/renderer/"));

  return {
    // 2: unpacked entries are hashed from app.asar.unpacked/ instead of being
    // recorded with a null hash that compared equal to the other side's null.
    schemaVersion: 2,
    architectures: Object.fromEntries(supportedMacArches.map(arch => [arch, {
      app: inventories[arch].app,
      asarSha256: inventories[arch].asarSha256,
      entryCount: inventories[arch].files.size,
      packedEntryCount: [...inventories[arch].files.values()].filter(entry => !entry.unpacked).length,
      unpackedEntryCount: [...inventories[arch].files.values()].filter(entry => entry.unpacked).length,
    }])),
    asarIdentical: inventories[left].asarSha256 === inventories[right].asarSha256,
    sharedFileCount: shared.length,
    // Every shared entry reaches the diff loop with a hash of real bytes, so
    // this is the whole shared inventory, not the subset that was readable.
    hashedSharedFileCount: shared.length,
    [`${left}Only`]: leftOnly,
    [`${right}Only`]: rightOnly,
    differing,
    onlyBuildPathDifferences: differing.length > 0 && differing.every(record => record.identicalAfterNormalizingBuildPaths === true),
    renderer: {
      sharedFileCount: rendererShared.length,
      differingFileCount: rendererDiffering.length,
      byteIdentical: rendererShared.length > 0 && rendererDiffering.length === 0,
    },
  };
}

if (import.meta.filename === process.argv[1]) {
  const argv = process.argv.slice(2);
  const mounts = [];
  try {
    const apps = {};
    for (const arch of supportedMacArches) apps[arch] = await resolveApp(arch, readArgument(argv, `--${arch}`), mounts);
    const report = await compareMacArchitectures({ apps });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.renderer.byteIdentical) {
      console.error(`Renderer is NOT byte-identical across architectures: ${report.renderer.differingFileCount} file(s) differ.`);
      console.error("Sharing one renderer provenance between targets is only valid while this holds.");
      process.exit(1);
    }
    console.error(
      `Renderer byte-identical across architectures (${report.renderer.sharedFileCount} files). ` +
        `${report.differing.length} of ${report.sharedFileCount} shared file(s) differ overall` +
        `${report.onlyBuildPathDifferences ? ", all only by embedded CI build paths" : ""}.`
    );
  } finally {
    for (const mount of mounts) {
      await run(SYSTEM_TOOLS.hdiutil, ["detach", mount]).catch(() => {});
      await rm(mount, { recursive: true, force: true }).catch(() => {});
    }
  }
}
