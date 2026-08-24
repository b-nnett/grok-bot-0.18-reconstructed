import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { macTargetForArch, supportedMacArches } from "../scripts/lib/mac-targets.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const archiveRoot = path.join(repositoryRoot, "research-archives", "original", "0.18.0");

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

test("preserved 0.18.0 installers match the exact public release inventory", async () => {
  const manifest = JSON.parse(await readFile(path.join(archiveRoot, "artifacts.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest).sort(), ["artifacts", "product", "schemaVersion", "version"]);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.product, "Grok Bot");
  assert.equal(manifest.version, "0.18.0");
  assert.equal(manifest.artifacts.length, 3);

  for (const artifact of manifest.artifacts) {
    assert.deepEqual(
      Object.keys(artifact).sort(),
      ["architecture", "bytes", "path", "platform", "preserved", "sha256", "sourceUrl"],
    );
    assert.match(artifact.path, /^(macos-arm64\/[^/]+\.dmg|macos-x64\/[^/]+\.dmg|windows-x64\/[^/]+\.exe)$/);
    assert.match(artifact.sha256, /^[0-9a-f]{64}$/);
    // The `grokbot/` prefix these artifacts were first recorded under returns 403
    // for every architecture and version; upstream serves them under `sand/`.
    // Each recorded `sand/` URL was verified by downloading the artifact in full
    // and confirming its SHA-256 against the value recorded here, so this
    // assertion guards a measured fact rather than an assumed one.
    assert.match(artifact.sourceUrl, /^https:\/\/downloads\.cursor\.com\/sand\/stable\//);
    assert.equal(typeof artifact.preserved, "boolean");
    const file = path.join(archiveRoot, artifact.path);
    assert.ok(file.startsWith(`${archiveRoot}${path.sep}`));

    if (!artifact.preserved) {
      // Deliberately not redistributed. It must be genuinely absent, so the
      // manifest can never imply a file the repository does not ship.
      await assert.rejects(lstat(file), /ENOENT/, `${artifact.path} must not be committed`);
      continue;
    }
    const metadata = await lstat(file);
    assert.equal(metadata.isFile(), true);
    assert.equal(metadata.isSymbolicLink(), false);
    assert.equal(metadata.size, artifact.bytes, `${artifact.path} requires git lfs pull`);
    assert.equal(await sha256(file), artifact.sha256);
  }
});

test("the preservation manifest and the build descriptors agree on every macOS artifact", async () => {
  const manifest = JSON.parse(await readFile(path.join(archiveRoot, "artifacts.json"), "utf8"));
  for (const arch of supportedMacArches) {
    const target = macTargetForArch(arch);
    const artifact = manifest.artifacts.find(entry => entry.platform === "darwin" && entry.architecture === arch);
    assert.ok(artifact, `artifacts.json must record the darwin ${arch} artifact`);
    // Ties the hashes the build trusts to the recorded provenance manifest, so
    // neither can drift without the other.
    assert.equal(artifact.sha256, target.dmgSha256, `${arch} DMG sha256 must match the target descriptor`);
    assert.equal(artifact.bytes, target.dmgBytes, `${arch} DMG size must match the target descriptor`);
    assert.equal(artifact.sourceUrl, target.dmgUrl, `${arch} source URL must match the target descriptor`);
    assert.equal(path.basename(artifact.path), path.basename(target.archivedDmg));
  }
});

test("bootstrap prefers the hash-pinned local archive before the network", async () => {
  const [attributes, bootstrap] = await Promise.all([
    readFile(path.join(repositoryRoot, ".gitattributes"), "utf8"),
    readFile(path.join(repositoryRoot, "scripts", "bootstrap-runtime.mjs"), "utf8"),
  ]);
  assert.match(attributes, /research-archives\/original\/\*\*\/\*\.dmg filter=lfs diff=lfs merge=lfs -text/);
  assert.match(attributes, /research-archives\/original\/\*\*\/\*\.exe filter=lfs diff=lfs merge=lfs -text/);

  // Every supported architecture must point its local archive slot at a concrete
  // path inside the preserved research archive, so a checked-in artifact is
  // always preferred over the network.
  const expectedSlots = {
    arm64: path.join(repositoryRoot, "research-archives", "original", "0.18.0", "macos-arm64", "Grok_Bot_0.18.0.dmg"),
    x64: path.join(repositoryRoot, "research-archives", "original", "0.18.0", "macos-x64", "Grok_Bot_0.18.0_x64.dmg"),
  };
  assert.deepEqual([...supportedMacArches].sort(), Object.keys(expectedSlots).sort());
  for (const [arch, expected] of Object.entries(expectedSlots)) {
    assert.equal(macTargetForArch(arch).archivedDmg, expected, `${arch} archive slot path`);
  }

  assert.match(bootstrap, /const archivedDigest = await sha256\(archivedDmg\)/);
  assert.match(bootstrap, /if \(archivedDigest !== dmgSha256\)/);
  assert.match(bootstrap, /await copyFile\(archivedDmg, cachedDmg\)/);
  assert.ok(bootstrap.indexOf("await copyFile(archivedDmg, cachedDmg)") < bootstrap.indexOf("await fetch(dmgUrl"));
});
