import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModules() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-custom-providers-"));
  const output = path.join(temporary, "sand-settings-store.mjs");
  await build({
    entryPoints: [path.join(repoRoot, "source/shared/node/settings/sand-settings-store.ts")],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("custom providers round-trip and gate the persisted inference provider", async () => {
  const { module, dispose } = await loadModules();
  const directory = await mkdtemp(path.join(os.tmpdir(), "grok-custom-providers-store-"));
  try {
    const settingsPath = path.join(directory, "settings.json");
    const store = new module.SandSettingsStore(settingsPath);
    store.setCustomProviders({ MY_GATEWAY: { label: "My Gateway", baseUrl: "https://gw.example.test/v1", model: "model-x" } });
    assert.deepEqual(store.getCustomProviders().MY_GATEWAY, { label: "My Gateway", baseUrl: "https://gw.example.test/v1", model: "model-x" });

    store.setInferenceProvider("MY_GATEWAY");
    assert.equal(new module.SandSettingsStore(settingsPath).getInferenceProvider(), "MY_GATEWAY");
    assert.equal(new module.SandSettingsStore(settingsPath).customProviderIds().includes("MY_GATEWAY"), true);

    assert.throws(() => store.setCustomProviders({ "bad-id": { label: "x" } }));
    assert.throws(() => store.setCustomProviders({ SAND: { label: "reserved" } }));
    assert.throws(() => store.setCustomProviders({ OPENROUTER: { label: "builtin collision" } }));
    assert.throws(() => store.setCustomProviders({ OK_ONE: "not an object" }));
  } finally {
    await dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("unknown persisted provider ids fall back to cursor while custom ones survive a reload", async () => {
  const { module, dispose } = await loadModules();
  const directory = await mkdtemp(path.join(os.tmpdir(), "grok-custom-providers-fallback-"));
  try {
    const settingsPath = path.join(directory, "settings.json");
    const store = new module.SandSettingsStore(settingsPath);
    store.setCustomProviders({ GATE_A: { label: "A" } });
    store.setInferenceProvider("GATE_A");
    const raw = JSON.parse(await (await import("node:fs/promises")).readFile(settingsPath, "utf8"));
    raw.inferenceProvider = "GHOST_PROVIDER";
    raw.inferenceRouterUsage = { schemaVersion: 1, providers: { GATE_A: { requests: 3, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, lastUsedAt: null } } };
    await (await import("node:fs/promises")).writeFile(settingsPath, JSON.stringify(raw));

    const reloaded = new module.SandSettingsStore(settingsPath);
    assert.equal(reloaded.getInferenceProvider(), "cursor");
    reloaded.setCustomProviders({ GATE_A: { label: "A" } });
    reloaded.setInferenceProvider("GATE_A");
    reloaded.recordInferenceUsage("GATE_A", { inputTokens: 2, outputTokens: 1 });
    const usage = reloaded.getInferenceRouterUsage().providers.GATE_A;
    assert.equal(usage.requests, 4);
    assert.equal(usage.inputTokens, 12);
  } finally {
    await dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
