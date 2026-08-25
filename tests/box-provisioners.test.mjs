import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("box provisioner registry contains both built-ins and validates credentials", async () => {
  const source = await readFile(path.join(repoRoot, "source/shared/node/box-provisioners.ts"), "utf8");
  assert.match(source, /export const LocalDockerProvisioner: BoxProvisioner/);
  assert.match(source, /export const GenericSshProvisioner: BoxProvisioner/);
  assert.match(source, /registerBoxProvisioner\(LocalDockerProvisioner\)/);
  assert.match(source, /registerBoxProvisioner\(GenericSshProvisioner\)/);
  assert.match(source, /const API_KEY_PATTERN = \/\^\[A-Za-z0-9_-\]\{32,256\}\$\//);
  assert.match(source, /const HOSTNAME_PATTERN/);
});
