import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createPackageWithOptions } from "@electron/asar";

import { compareMacArchitectures } from "../scripts/compare-mac-architectures.mjs";
import { supportedMacArches } from "../scripts/lib/mac-targets.mjs";

// Entries matching this pattern are written beside the archive in
// app.asar.unpacked/ rather than into the archive body - the same arrangement
// upstream uses for the whole native payload under dist/deps and dist/native.
const UNPACK_GLOB = "**/*.node";

// Builds a minimal Grok Bot.app whose app.asar carries both packed and unpacked
// entries, so a comparison exercises both storage forms.
async function buildApp(root, files) {
  const staging = path.join(root, "staging");
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(staging, ...relative.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  const app = path.join(root, "Grok Bot.app");
  const resources = path.join(app, "Contents", "Resources");
  await mkdir(resources, { recursive: true });
  await createPackageWithOptions(staging, path.join(resources, "app.asar"), { unpack: UNPACK_GLOB });
  return app;
}

function baselineFiles({ nativeBytes }) {
  return {
    "dist/renderer/index.js": "renderer bundle\n",
    "dist/renderer/index.css": "body { color: black }\n",
    "dist/electron-main/main.cjs": "packed main bundle\n",
    "dist/deps/example/build/Release/example.node": nativeBytes,
  };
}

async function compareBuilds(t, { arm64Files, x64Files, mutate }) {
  const root = await mkdtemp(path.join(tmpdir(), "grok-bot-compare-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const apps = {
    arm64: await buildApp(path.join(root, "arm64"), arm64Files),
    x64: await buildApp(path.join(root, "x64"), x64Files),
  };
  if (mutate) await mutate(apps, root);
  return { apps, root };
}

test("both supported architectures are compared", () => {
  assert.deepEqual([...supportedMacArches], ["arm64", "x64"]);
});

test("an unpacked entry that differs between architectures is reported as differing", async t => {
  const { apps } = await compareBuilds(t, {
    arm64Files: baselineFiles({ nativeBytes: "arm64 native payload\n" }),
    x64Files: baselineFiles({ nativeBytes: "x64 native payload\n" }),
  });
  const report = await compareMacArchitectures({ apps });

  // The defect this guards: unpacked entries used to be recorded with a null
  // hash, and two nulls compared equal, so the entire native payload silently
  // read as identical.
  const record = report.differing.find(entry => entry.path === "dist/deps/example/build/Release/example.node");
  assert.ok(record, `unpacked native payload must be reported as differing; got ${JSON.stringify(report.differing)}`);
  assert.equal(record.unpacked, true);
  assert.match(record.arm64Sha256, /^[0-9a-f]{64}$/);
  assert.match(record.x64Sha256, /^[0-9a-f]{64}$/);
  assert.notEqual(record.arm64Sha256, record.x64Sha256);
  assert.equal(record.identicalAfterNormalizingBuildPaths, false);
  assert.equal(report.onlyBuildPathDifferences, false);

  // Every shared entry carries a hash of real bytes, packed or not.
  assert.equal(report.hashedSharedFileCount, report.sharedFileCount);
  assert.equal(report.architectures.arm64.unpackedEntryCount, 1);
  assert.equal(report.architectures.arm64.packedEntryCount, 3);
});

test("an unpacked entry with equal bytes is not reported as differing", async t => {
  const files = baselineFiles({ nativeBytes: "shared native payload\n" });
  const { apps } = await compareBuilds(t, { arm64Files: files, x64Files: files });
  const report = await compareMacArchitectures({ apps });

  assert.deepEqual(report.differing, []);
  assert.equal(report.asarIdentical, true);
  assert.equal(report.renderer.byteIdentical, true);
  assert.equal(report.renderer.sharedFileCount, 2);
});

test("a missing unpacked file is an error, never a silent pass", async t => {
  const files = baselineFiles({ nativeBytes: "shared native payload\n" });
  const { apps } = await compareBuilds(t, {
    arm64Files: files,
    x64Files: files,
    mutate: async built => {
      await rm(path.join(built.x64, "Contents", "Resources", "app.asar.unpacked"), { recursive: true, force: true });
    },
  });

  await assert.rejects(compareMacArchitectures({ apps }), error => {
    assert.match(error.message, /could not be read/);
    assert.match(error.message, /example\.node/);
    return true;
  });
});
