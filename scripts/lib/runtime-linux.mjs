// Linux runtime sourcing.
//
// The macOS build mounts the pinned 0.18 DMG with `hdiutil`, copies the signed
// `Grok Bot.app` with `ditto`, and reuses its Mach-O Electron shell and native
// dependencies verbatim. None of those tools or binaries exist on Linux.
//
// On Linux the DMG is a regular archive readable by `7z`. We extract only the
// checksum-pinned `app.asar` (and the `app.asar.unpacked` tree) — never the
// Mach-O shell — and feed the platform-neutral `hydrateSourcePayloadFromAsar`
// seam. Native macOS artifacts are deliberately not copied; the few that the
// reconstruction actually needs (tree-sitter, cursor-proclist) are rebuilt for
// the Linux Electron ABI in later phases.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, copyFile, cp, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import {
  archivedDmg,
  cacheDir,
  cachedDmg,
  dmgSha256,
  dmgUrl,
  sourceAppDir,
  upstreamAsarSha256,
} from "./config.mjs";
import { hydrateSourcePayloadFromAsar } from "./runtime.mjs";
import { capture, run } from "./process.mjs";

export const linuxRuntimeRoot = path.join(cacheDir, "linux-runtime");
export const linuxRuntimeApp = path.join(linuxRuntimeRoot, "Grok Bot.app");
export const linuxRuntimeAsar = path.join(linuxRuntimeApp, "Contents", "Resources", "app.asar");
export const linuxRuntimeUnpacked = path.join(linuxRuntimeApp, "Contents", "Resources", "app.asar.unpacked");
export const linuxDepsRoot = path.join(cacheDir, "linux-deps");

const SEVEN_ZIP = "/usr/bin/7z";

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function sha256(target) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return hash.digest("hex");
}

async function ensureDmg() {
  await mkdir(path.dirname(cachedDmg), { recursive: true });
  if (await exists(cachedDmg)) {
    const digest = await sha256(cachedDmg);
    if (digest === dmgSha256) return cachedDmg;
    await rm(cachedDmg, { force: true });
  }

  if (await exists(archivedDmg)) {
    const archivedDigest = await sha256(archivedDmg);
    if (archivedDigest !== dmgSha256) {
      throw new Error(`Archived DMG checksum mismatch: expected ${dmgSha256}, got ${archivedDigest}. Run git lfs pull before bootstrapping.`);
    }
    console.log(`Using archived release ${archivedDmg}`);
    await copyFile(archivedDmg, cachedDmg);
    return cachedDmg;
  }

  console.log(`Downloading ${dmgUrl}`);
  const response = await fetch(dmgUrl, { redirect: "follow" });
  if (!response.ok || response.body == null) {
    throw new Error(`Download failed: HTTP ${response.status}`);
  }
  const partial = `${cachedDmg}.partial`;
  await rm(partial, { force: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { mode: 0o600 }));
  const digest = await sha256(partial);
  if (digest !== dmgSha256) {
    await rm(partial, { force: true });
    throw new Error(`DMG checksum mismatch: expected ${dmgSha256}, got ${digest}`);
  }
  await copyFile(partial, cachedDmg);
  await rm(partial, { force: true });
  return cachedDmg;
}

// `7z` extracts the DMG payload into a flat directory containing `Grok Bot.app`.
// We extract into a private temp root and then move the validated app into the
// cache so a partially extracted tree is never observed by later phases.
async function extractAppFromDmg(dmgPath) {
  const staging = await mkdtemp(path.join(tmpdir(), "grok-bot-018-linux-"));
  try {
    await run(SEVEN_ZIP, ["x", dmgPath, "-y", `-o${staging}`], { stdio: ["ignore", "ignore", "inherit"] });
    const appDir = path.join(staging, "Grok Bot.app");
    if (!(await exists(path.join(appDir, "Contents", "Resources", "app.asar")))) {
      throw new Error(`DMG extraction did not produce Grok Bot.app/Contents/Resources/app.asar at ${appDir}`);
    }
    await rm(linuxRuntimeRoot, { recursive: true, force: true });
    await mkdir(linuxRuntimeRoot, { recursive: true });
    // Move the extracted app into the cache. Only the asar + unpacked tree are
    // needed; the Mach-O executable and frameworks are harmless dead weight but
    // are retained verbatim to keep the extracted artifact byte-comparable to a
    // macOS mount for provenance purposes.
    await mkdir(path.dirname(linuxRuntimeApp), { recursive: true });
    await rename(appDir, linuxRuntimeApp).catch(async () => {
      // Cross-device rename is not guaranteed across cache mount boundaries.
      await cp(appDir, linuxRuntimeApp, { recursive: true, dereference: false, preserveTimestamps: true });
      await rm(appDir, { recursive: true, force: true });
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function validateLinuxRuntime() {
  if (!(await exists(linuxRuntimeAsar))) {
    throw new Error(`Missing Linux runtime asar at ${linuxRuntimeAsar}. Run \`npm run bootstrap:linux\`.`);
  }
  const digest = await sha256(linuxRuntimeAsar);
  if (digest !== upstreamAsarSha256) {
    throw new Error(`Upstream app.asar checksum mismatch: expected ${upstreamAsarSha256}, got ${digest}`);
  }
  return linuxRuntimeApp;
}

export async function resolveLinuxAsar() {
  await validateLinuxRuntime();
  return linuxRuntimeAsar;
}

// Stage the macOS-internal cursor-proclist package tree from the unpacked
// runtime. NOTE: the shipped runtime includes only `binding.gyp` + the
// `cursor_proclist.h` header — the `.cc` sources (cursor_proclist.cc /
// _linux.cc / _macos.cc / _windows.cc) are NOT present, and `cursor-proclist`
// is not published to the public npm registry. The package is therefore NOT
// source-rebuildable on Linux: `loadCursorProclist` returns null and process
// metrics degrade to a no-op (see native-scan.ts). The tree is staged anyway so
// the seam exists if a Linux prebuilt or source becomes available later.
export async function stageLinuxNativeSources() {
  await validateLinuxRuntime();
  const source = path.join(linuxRuntimeUnpacked, "dist", "deps", "cursor-proclist");
  if (!(await exists(path.join(source, "binding.gyp")))) {
    throw new Error(`cursor-proclist tree not found in unpacked runtime at ${source}`);
  }
  const destination = path.join(linuxDepsRoot, "cursor-proclist");
  await rm(destination, { recursive: true, force: true });
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, dereference: false, preserveTimestamps: true });
  return destination;
}

export async function bootstrapLinuxRuntime() {
  if (process.platform === "darwin") {
    throw new Error("bootstrap:linux is for non-Darwin hosts; use `npm run bootstrap` on macOS.");
  }
  if (await capture("/usr/bin/env", ["7z"]).catch(() => "") === "" && !(await exists(SEVEN_ZIP))) {
    throw new Error("`7z` is required to extract the DMG on Linux. Install p7zip-full (e.g. `sudo apt-get install p7zip-full`).");
  }

  const dmgPath = await ensureDmg();
  console.log(`Extracting runtime from ${dmgPath} via 7z`);
  await extractAppFromDmg(dmgPath);
  await validateLinuxRuntime();

  const asarPath = linuxRuntimeAsar;
  const hydrated = await hydrateSourcePayloadFromAsar(asarPath);
  const cursorProclist = await stageLinuxNativeSources();

  console.log(`Linux runtime ready: ${linuxRuntimeApp}`);
  console.log(`Checksum-pinned source payload ready: ${hydrated.destination} (${hydrated.sha256})`);
  console.log(`cursor-proclist source staged for Linux rebuild: ${cursorProclist}`);
  console.log("The Linux build uses the npm Electron 42 binary and rebuilds native deps for the Linux ABI; the macOS shell is not used.");
}
