import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-turn-recovery-"));
  const output = path.join(temporary, "turn-run-shell.mjs");
  await build({
    entryPoints: [path.join(repoRoot, "source/host/runner/turn-run-shell.ts")],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("turn shell recovers the transcript mirror before running the first checkpointed turn", async () => {
  const loaded = await loadModule();
  try {
    const order = [];
    const expected = new Error("stop after recovery assertion");
    const baseState = { summaryArchives: [], turnTimings: [] };
    const shell = loaded.module.createTurnRunShell({
      isSubagentRunner: false,
      subagents: {},
      getConversationId: () => "agent",
      runGeneration: () => 1,
      setActiveTurnRequestSource() {},
      beginAutoReviewUserMessageEpoch() {},
      setActiveRunInterrupted() {},
      setAwaitingUserSelection() {},
      isAwaitingUserSelection: () => false,
      emitRunLifecycle() {},
      async prepareTurn() {
        return {
          action: {},
          baseState,
          transcriptPersistenceEnabled: true,
          session: {},
        };
      },
      async runPreparedTurn() {
        order.push("run");
        throw expected;
      },
      createSettleHost: () => ({
        isSubagentRunner: false,
        transcriptMirror: {
          async recover(_context, transcriptId, checkpoint, blobStore) {
            order.push("recover");
            assert.equal(transcriptId, "agent");
            assert.equal(checkpoint, baseState);
            assert.equal(blobStore, "blob-store");
          },
          async prepareCheckpoint() {},
          async abortCheckpoint() {},
          async commitCheckpoint() {},
          async skipCheckpoint() {},
        },
        getTranscriptId: () => "agent",
        getBlobStore: () => "blob-store",
        agentStore: () => null,
        setLocalState() {},
        ownsRunner: () => true,
        isRunSuperseded: () => false,
        latestPromptMessages: () => [],
        persistAnnouncedAgentProfile() {},
      }),
      profilePromptSnapshots: () => ({}),
    });
    await assert.rejects(shell.run("hello"), error => error === expected);
    assert.deepEqual(order, ["recover", "run"]);
  } finally {
    await loaded.dispose();
  }
});
