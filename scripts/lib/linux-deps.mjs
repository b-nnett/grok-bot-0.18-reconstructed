// Runtime shared-library preflight for the Linux port.
//
// The macOS build ships a self-contained `.app` whose frameworks are embedded in
// the bundle. Electron on Linux instead links against system libraries that the
// distribution is expected to provide (GTK, NSS, ALSA, GBM, libsecret, ...).
// A missing library surfaces at launch as an opaque loader failure, so the Linux
// build resolves them up front and reports the exact apt packages to install.

import { access } from "node:fs/promises";
import path from "node:path";

import { repoRoot } from "./config.mjs";
import { capture } from "./process.mjs";

export const linuxElectronBinary = path.join(repoRoot, "node_modules", "electron", "dist", "electron");

// Library soname -> the Ubuntu/Debian package that provides it. Only libraries
// Electron 42 actually dlopen()s or links are listed; the loader reports the
// soname, which is what a user needs mapped back to an installable package.
const APT_PACKAGE_BY_SONAME = new Map([
  ["libgtk-3.so.0", "libgtk-3-0"],
  ["libgdk-3.so.0", "libgtk-3-0"],
  ["libnss3.so", "libnss3"],
  ["libnssutil3.so", "libnss3"],
  ["libsmime3.so", "libnss3"],
  ["libasound.so.2", "libasound2t64 (or libasound2)"],
  ["libgbm.so.1", "libgbm1"],
  ["libsecret-1.so.0", "libsecret-1-0"],
  ["libnotify.so.4", "libnotify4"],
  ["libcups.so.2", "libcups2t64 (or libcups2)"],
  ["libatk-1.0.so.0", "libatk1.0-0t64 (or libatk1.0-0)"],
  ["libatk-bridge-2.0.so.0", "libatk-bridge2.0-0t64 (or libatk-bridge2.0-0)"],
  ["libdrm.so.2", "libdrm2"],
  ["libxkbcommon.so.0", "libxkbcommon0"],
  ["libpango-1.0.so.0", "libpango-1.0-0"],
  ["libcairo.so.2", "libcairo2"],
  ["libX11.so.6", "libx11-6"],
  ["libXcomposite.so.1", "libxcomposite1"],
  ["libXdamage.so.1", "libxdamage1"],
  ["libXext.so.6", "libxext6"],
  ["libXfixes.so.3", "libxfixes3"],
  ["libXrandr.so.2", "libxrandr2"],
  ["libxcb.so.1", "libxcb1"],
  ["libexpat.so.1", "libexpat1"],
  ["libdbus-1.so.3", "libdbus-1-3"],
]);

/**
 * Resolve every dynamic dependency of the Electron binary. `ldd` prints one line
 * per needed object; unresolved ones end in "=> not found".
 */
export async function resolveLinuxRuntimeLibraries(binary = linuxElectronBinary) {
  await access(binary);
  const output = await capture("/usr/bin/ldd", [binary]);
  const missing = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\S+)\s*=>\s*not found/.exec(line);
    if (match != null) missing.push(match[1]);
  }
  return { binary, missing };
}

export function aptPackagesForMissing(missing) {
  const packages = new Set();
  for (const soname of missing) {
    packages.add(APT_PACKAGE_BY_SONAME.get(soname) ?? `(unknown package for ${soname})`);
  }
  return [...packages].sort();
}

/**
 * Fail closed before a build or launch that would otherwise die inside the
 * dynamic loader with no actionable message.
 */
export async function assertLinuxRuntimeLibraries(binary = linuxElectronBinary) {
  const { missing } = await resolveLinuxRuntimeLibraries(binary);
  if (missing.length === 0) return { ok: true, missing: [] };
  const packages = aptPackagesForMissing(missing);
  throw new Error(
    `Electron cannot start: ${missing.length} shared librar${missing.length === 1 ? "y is" : "ies are"} missing.\n`
    + `  missing: ${missing.join(", ")}\n`
    + `  install: sudo apt-get install -y ${packages.join(" ")}`,
  );
}
