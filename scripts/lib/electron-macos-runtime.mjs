import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import {
  cachedElectronX64App,
  cachedElectronX64Zip,
  electronRuntimeCacheDir,
  electronRuntimeVersion,
  electronRuntimeX64Sha256,
  electronRuntimeX64Url,
} from "./config.mjs";
import { macosArchitecture } from "./macos-target.mjs";
import { run } from "./process.mjs";
import { SYSTEM_TOOLS } from "./system-tools.mjs";

const ELECTRON_X64_SHELL = path.join(cachedElectronX64App, "Contents", "MacOS", "Electron");
const ELECTRON_X64_FRAMEWORK = path.join(
  cachedElectronX64App,
  "Contents",
  "Frameworks",
  "Electron Framework.framework",
  "Versions",
  "A",
  "Electron Framework",
);

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function sha256File(target) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return hash.digest("hex");
}

async function downloadElectronZip() {
  await mkdir(electronRuntimeCacheDir, { recursive: true });
  if (await exists(cachedElectronX64Zip)) {
    const digest = await sha256File(cachedElectronX64Zip);
    if (digest === electronRuntimeX64Sha256) return cachedElectronX64Zip;
    await rm(cachedElectronX64Zip, { force: true });
  }

  console.log(`Downloading ${electronRuntimeX64Url}`);
  const response = await fetch(electronRuntimeX64Url, { redirect: "follow" });
  if (!response.ok || response.body == null) {
    throw new Error(`Electron ${electronRuntimeVersion} x64 download failed: HTTP ${response.status}`);
  }
  const partial = `${cachedElectronX64Zip}.partial`;
  await rm(partial, { force: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { mode: 0o600 }));
  const digest = await sha256File(partial);
  if (digest !== electronRuntimeX64Sha256) {
    await rm(partial, { force: true });
    throw new Error(`Electron x64 checksum mismatch: expected ${electronRuntimeX64Sha256}, got ${digest}`);
  }
  await rename(partial, cachedElectronX64Zip);
  return cachedElectronX64Zip;
}

export function macosMachOArchitecture(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.byteLength < 8) return "unknown";
  const littleEndianMagic = bytes.readUInt32LE(0);
  const bigEndianMagic = bytes.readUInt32BE(0);
  if (littleEndianMagic === 0xfeedfacf || littleEndianMagic === 0xfeedface) {
    const cpuType = bytes.readUInt32LE(4);
    if (cpuType === 0x01000007) return "x64";
    if (cpuType === 0x0100000c) return "arm64";
    return "unknown";
  }
  if (bigEndianMagic === 0xfeedfacf || bigEndianMagic === 0xfeedface) {
    const cpuType = bytes.readUInt32BE(4);
    if (cpuType === 0x01000007) return "x64";
    if (cpuType === 0x0100000c) return "arm64";
    return "unknown";
  }
  const fatMagic = bigEndianMagic;
  const littleEndian = fatMagic === 0xbebafeca || fatMagic === 0xbfbafeca;
  if (!littleEndian && fatMagic !== 0xcafebabe && fatMagic !== 0xcafebabf) return "unknown";
  const is64 = littleEndian ? fatMagic === 0xbfbafeca : fatMagic === 0xcafebabf;
  const readUInt32 = littleEndian ? bytes.readUInt32LE.bind(bytes) : bytes.readUInt32BE.bind(bytes);
  const architectureCount = readUInt32(4);
  const architectures = new Set();
  let offset = 8;
  const recordSize = is64 ? 32 : 20;
  for (let index = 0; index < architectureCount; index += 1) {
    if (offset + recordSize > bytes.byteLength) return "unknown";
    const cpuType = readUInt32(offset);
    if (cpuType === 0x01000007) architectures.add("x64");
    if (cpuType === 0x0100000c) architectures.add("arm64");
    offset += recordSize;
  }
  return architectures.size === 2 ? "universal" : architectures.values().next().value ?? "unknown";
}

async function validateElectronApp(appPath, expectedArchitecture = "x64") {
  const shell = path.join(appPath, "Contents", "MacOS", "Electron");
  const framework = path.join(
    appPath,
    "Contents",
    "Frameworks",
    "Electron Framework.framework",
    "Versions",
    "A",
    "Electron Framework",
  );
  if (!(await stat(shell)).isFile() || !(await stat(framework)).isFile()) {
    throw new Error(`Incomplete Electron ${expectedArchitecture} runtime at ${appPath}`);
  }
  const [shellBytes, frameworkBytes] = await Promise.all([readFile(shell), readFile(framework)]);
  for (const [name, bytes] of [["shell", shellBytes], ["framework", frameworkBytes]]) {
    const architecture = macosMachOArchitecture(bytes);
    if (architecture !== expectedArchitecture && architecture !== "universal") {
      throw new Error(`Electron ${name} architecture mismatch: expected ${expectedArchitecture}, got ${architecture}`);
    }
  }
  return appPath;
}

export async function ensureElectronX64Runtime() {
  if (process.platform !== "darwin") {
    throw new Error("The x64 macOS Electron runtime can only be prepared on macOS.");
  }
  if (macosArchitecture !== "x64") {
    throw new Error("The x64 Electron runtime was requested without GROK_BOT_MACOS_ARCH=x64.");
  }

  const configured = process.env.GROK_BOT_ELECTRON_X64_APP?.trim();
  if (configured) return validateElectronApp(path.resolve(configured));
  if (await exists(ELECTRON_X64_SHELL) && await exists(ELECTRON_X64_FRAMEWORK)) {
    return validateElectronApp(cachedElectronX64App);
  }

  const archive = process.env.GROK_BOT_ELECTRON_X64_ZIP?.trim()
    ? path.resolve(process.env.GROK_BOT_ELECTRON_X64_ZIP)
    : await downloadElectronZip();
  const archiveDigest = await sha256File(archive);
  if (archiveDigest !== electronRuntimeX64Sha256) {
    throw new Error(`Electron x64 checksum mismatch: expected ${electronRuntimeX64Sha256}, got ${archiveDigest}`);
  }

  await mkdir(electronRuntimeCacheDir, { recursive: true });
  const extractionRoot = await mkdtemp(path.join(electronRuntimeCacheDir, "extract-"));
  try {
    await run(SYSTEM_TOOLS.ditto, ["-x", "-k", archive, extractionRoot]);
    const extractedApp = path.join(extractionRoot, "Electron.app");
    await validateElectronApp(extractedApp);
    await rm(cachedElectronX64App, { recursive: true, force: true });
    await rename(extractedApp, cachedElectronX64App);
  } finally {
    await rm(extractionRoot, { recursive: true, force: true });
  }
  return validateElectronApp(cachedElectronX64App);
}
