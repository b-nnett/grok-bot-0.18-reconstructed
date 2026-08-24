import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { extractAll } from "@electron/asar";
import { cacheDir, sourceAppDir, upstreamVersion } from "./config.mjs";
import { assertCompleteTarget, resolveMacTarget } from "./mac-targets.mjs";
import { machOCpuTypeName, parseMachO } from "./macos-shell-invariant.mjs";
import { capture, run } from "./process.mjs";
import { SYSTEM_TOOLS } from "./system-tools.mjs";

const RUNTIME_MANIFEST_RELATIVE = path.join("Contents", "Resources", "app.asar.unpacked", "dist", "deps", "runtime-deps-manifest.json");

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

// A runtime is only acceptable if it is the pinned upstream version AND is
// genuinely built for the requested architecture. Version and file presence
// alone would let an arm64 runtime satisfy an Intel bootstrap (and vice versa),
// which would silently produce a mixed-architecture package.
export async function validateRuntimeApp(appPath, target = resolveMacTarget()) {
  assertCompleteTarget(target);
  const infoPlist = path.join(appPath, "Contents", "Info.plist");
  const executable = path.join(appPath, "Contents", "MacOS", "Grok Bot");
  const unpacked = path.join(appPath, "Contents", "Resources", "app.asar.unpacked");
  const version = await capture(SYSTEM_TOOLS.plutil, ["-extract", "CFBundleShortVersionString", "raw", infoPlist]);
  if (version !== upstreamVersion) {
    throw new Error(`Expected Grok Bot ${upstreamVersion}, got ${version} at ${appPath}`);
  }
  if (!(await stat(executable)).isFile() || !(await stat(unpacked)).isDirectory()) {
    throw new Error(`Incomplete Grok Bot runtime at ${appPath}`);
  }

  // The shell itself must be a thin Mach-O of the expected CPU type.
  const shellBytes = await readFile(executable);
  try {
    parseMachO(shellBytes, { expectedCpuType: target.machOCpuType });
  } catch (error) {
    throw new Error(`Grok Bot runtime at ${appPath} is not a ${target.arch} build: ${error.message}`);
  }

  // The unpacked native dependency manifest must agree with the target too, so
  // a runtime cannot carry native modules for a different architecture.
  const manifestPath = path.join(appPath, RUNTIME_MANIFEST_RELATIVE);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`Grok Bot runtime at ${appPath} is missing a readable runtime-deps-manifest.json: ${error.message}`);
  }
  if (manifest.platform !== target.platform || manifest.arch !== target.arch) {
    throw new Error(
      `Grok Bot runtime at ${appPath} declares ${manifest.platform}/${manifest.arch}, expected ${target.platform}/${target.arch}`
    );
  }
  return appPath;
}

export const describeMachOCpuType = machOCpuTypeName;

export async function resolveRuntimeApp(target = resolveMacTarget()) {
  const configured = process.env.GROK_BOT_018_APP?.trim();
  if (configured) {
    return await validateRuntimeApp(path.resolve(configured), target);
  }
  if (await exists(target.cachedRuntimeApp)) {
    return await validateRuntimeApp(target.cachedRuntimeApp, target);
  }
  throw new Error(`Missing 0.18.0 ${target.arch} runtime. Run \`npm run bootstrap\` first.`);
}

export async function cacheRuntimeFromApp(source, target = resolveMacTarget()) {
  const validated = await validateRuntimeApp(path.resolve(source), target);
  await mkdir(path.dirname(target.cachedRuntimeApp), { recursive: true });
  await rm(target.cachedRuntimeApp, { recursive: true, force: true });
  await run(SYSTEM_TOOLS.ditto, [validated, target.cachedRuntimeApp]);
  return await validateRuntimeApp(target.cachedRuntimeApp, target);
}

export async function hydrateSourcePayloadFromAsar(archive, {
  destination = sourceAppDir,
  target,
  // Resolve a target only when no explicit hash was supplied. Callers that pass
  // expectedSha256 (such as fixture-based tests) must not require a macOS host.
  expectedSha256 = (target ?? resolveMacTarget()).asarSha256,
} = {}) {
  const bytes = await readFile(archive);
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new Error(`Upstream app.asar checksum mismatch: expected ${expectedSha256}, got ${actualSha256}`);
  }

  const hydrationRoot = path.join(cacheDir, "source-payloads");
  await mkdir(hydrationRoot, { recursive: true });
  const temporary = await mkdtemp(path.join(hydrationRoot, "grok-bot-018-"));
  try {
    extractAll(archive, temporary);
    for (const required of [
      "dist/electron-main/main.cjs",
      "dist/host/host-main.cjs",
      "dist/renderer/index.html",
    ]) {
      if (!(await stat(path.join(temporary, required))).isFile()) {
        throw new Error(`Upstream app.asar is missing ${required}`);
      }
    }
    await mkdir(destination, { recursive: true });
    await rm(path.join(destination, "dist"), { recursive: true, force: true });
    await cp(path.join(temporary, "dist"), path.join(destination, "dist"), {
      recursive: true,
      dereference: false,
      preserveTimestamps: true,
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return { archive, sha256: actualSha256, destination: path.join(destination, "dist") };
}

export async function hydrateSourcePayloadFromRuntime(runtimeApp, options = {}) {
  const target = options.target ?? resolveMacTarget();
  const archive = path.join(await validateRuntimeApp(runtimeApp, target), "Contents", "Resources", "app.asar");
  return hydrateSourcePayloadFromAsar(archive, { ...options, target });
}

export async function copyTree(source, destination) {
  await rm(destination, { recursive: true, force: true });
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, dereference: false, preserveTimestamps: true });
}
