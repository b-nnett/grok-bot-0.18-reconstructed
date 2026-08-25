import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-secrets-mirror-"));
  const output = path.join(temporary, "secrets-ipc.mjs");
  await build({
    entryPoints: [path.join(repoRoot, "source/electron-main/secrets/secrets-ipc.ts")],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    external: ["electron"],
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("secrets mirror writes an atomic 0600 snapshot the coordinator can read", async () => {
  const { module, dispose } = await loadModule();
  const directory = await mkdtemp(path.join(os.tmpdir(), "grok-secrets-mirror-target-"));
  try {
    const target = path.join(directory, "box-secrets.json");
    await module.writeLocalSecretsMirror(target, { ASTREE_API_KEY: "value-1", ASTREE_BASE_URL: "https://example.test/v1" });
    const parsed = JSON.parse(await readFile(target, "utf8"));
    assert.equal(parsed.version, 1);
    assert.deepEqual(parsed.secrets, { ASTREE_API_KEY: "value-1", ASTREE_BASE_URL: "https://example.test/v1" });
    assert.equal((await stat(target)).mode & 0o777, 0o600);
    const leftovers = (await readdir(directory)).filter(name => name.includes(".tmp"));
    assert.deepEqual(leftovers, []);

    await module.writeLocalSecretsMirror(target, {});
    const cleared = JSON.parse(await readFile(target, "utf8"));
    assert.deepEqual(cleared.secrets, {});
    assert.equal((await stat(target)).mode & 0o777, 0o600);
  } finally {
    await dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("secrets mirror keeps the previous snapshot when a write fails and leaves no temp files", async () => {
  const { module, dispose } = await loadModule();
  const directory = await mkdtemp(path.join(os.tmpdir(), "grok-secrets-mirror-fail-"));
  try {
    const target = path.join(directory, "box-secrets.json");
    await module.writeLocalSecretsMirror(target, { KEEP: "yes" });
    await chmod(directory, 0o500);
    await assert.rejects(() => module.writeLocalSecretsMirror(target, { KEEP: "replaced" }));
    await chmod(directory, 0o700);
    const parsed = JSON.parse(await readFile(target, "utf8"));
    assert.deepEqual(parsed.secrets, { KEEP: "yes" });
    const leftovers = (await readdir(directory)).filter(name => name.includes(".tmp"));
    assert.deepEqual(leftovers, []);
  } finally {
    await dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
