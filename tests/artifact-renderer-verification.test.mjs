import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  REQUIRED_ARTIFACT_RENDERER_ARTIFACTS,
  REQUIRED_CLEAN_RENDERER_ARTIFACTS,
  classifyArtifactRendererEntry,
  inspectPackagedArtifacts,
} from "../scripts/native-e2e-check.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const ENTRY = "dist/renderer/assets/index-entry.js";
const SHIPPED = Buffer.from("shipped renderer chunk");
const PATCHED = Buffer.from("shipped renderer chunk + router settings");

function payloadReader(files) {
  return async (relative) => {
    const value = files[relative];
    if (value == null) throw new Error(`${relative} not found in archive`);
    return Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  };
}

function artifactProvenance(bytes) {
  return {
    schemaVersion: 1,
    mode: "checksum-pinned-artifact-runtime",
    files: [{ path: "assets/index-entry.js", bytes: bytes.byteLength, sha256: sha256(bytes) }],
  };
}

function routerExtension(original, patched) {
  return {
    schemaVersion: 1,
    mode: "original-renderer-settings-extension",
    chunks: [{
      path: ENTRY,
      role: "registry",
      original: { bytes: original.byteLength, sha256: sha256(original) },
      patched: { bytes: patched.byteLength, sha256: sha256(patched) },
    }],
  };
}

test("checksum-pinned renderer accepts the Router settings patch recorded by the packager", async () => {
  const readArtifact = payloadReader({
    "dist/renderer-artifact-provenance.json": artifactProvenance(SHIPPED),
    "dist/renderer-router-extension.json": routerExtension(SHIPPED, PATCHED),
  });
  const result = await classifyArtifactRendererEntry({ readArtifact, rendererArtifact: ENTRY, rendererBytes: PATCHED });
  assert.equal(result.status, "pass");
  assert.match(result.detail, /Router settings extension/);
});

test("checksum-pinned renderer accepts an unpatched shipped chunk", async () => {
  const readArtifact = payloadReader({ "dist/renderer-artifact-provenance.json": artifactProvenance(SHIPPED) });
  const result = await classifyArtifactRendererEntry({ readArtifact, rendererArtifact: ENTRY, rendererBytes: SHIPPED });
  assert.equal(result.status, "pass");
  assert.doesNotMatch(result.detail, /Router settings extension/);
});

test("checksum-pinned renderer still rejects drift and a mis-anchored extension", async () => {
  const readArtifact = payloadReader({
    "dist/renderer-artifact-provenance.json": artifactProvenance(SHIPPED),
    "dist/renderer-router-extension.json": routerExtension(SHIPPED, PATCHED),
  });
  const drifted = await classifyArtifactRendererEntry({
    readArtifact,
    rendererArtifact: ENTRY,
    rendererBytes: Buffer.from("tampered renderer chunk"),
  });
  assert.equal(drifted.status, "fail");
  assert.match(drifted.detail, /checksum-pinned renderer drift/);

  const misanchored = payloadReader({
    "dist/renderer-artifact-provenance.json": artifactProvenance(SHIPPED),
    "dist/renderer-router-extension.json": routerExtension(Buffer.from("some other chunk"), PATCHED),
  });
  const result = await classifyArtifactRendererEntry({ readArtifact: misanchored, rendererArtifact: ENTRY, rendererBytes: PATCHED });
  assert.equal(result.status, "fail");
  assert.match(result.detail, /not anchored to the shipped chunk/);
});

test("required packaged artifacts follow the packaged renderer mode", async () => {
  const listing = [
    "package.json",
    "dist/electron-main/main.cjs",
    "dist/renderer/index.html",
    "dist/renderer-artifact-provenance.json",
  ];
  const payload = {
    list: async () => listing,
    read: payloadReader({
      "package.json": { main: "dist/electron-main/main.cjs" },
      "dist/reconstruction-build.json": {
        runtimeComposition: [{ runtime: "renderer", mode: "checksum-pinned-artifact-runtime" }],
      },
    }),
  };
  const diagnostics = await inspectPackagedArtifacts(payload);
  const checks = diagnostics.map((entry) => entry.check);
  for (const artifact of REQUIRED_ARTIFACT_RENDERER_ARTIFACTS) assert.ok(checks.includes(`artifact:${artifact}`));
  for (const artifact of REQUIRED_CLEAN_RENDERER_ARTIFACTS) assert.ok(!checks.includes(`artifact:${artifact}`));
  assert.equal(diagnostics.find((entry) => entry.check === "artifact:dist/renderer-artifact-provenance.json")?.status, "pass");
});
