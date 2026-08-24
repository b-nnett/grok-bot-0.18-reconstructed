// Launch the assembled Linux application.
//
// Prefers the packaged app directory (`npm run package:linux`) and falls back to
// running the built ASAR through the npm Electron binary, which is the faster
// loop while iterating on `source/`.
//
// Ozone platform: `--ozone-platform-hint=auto` lets Electron use native Wayland
// where a compositor is present and fall back to X11/XWayland otherwise. Without
// the hint Electron always takes X11, which works but forfeits native Wayland
// scaling and input handling.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { fidelityBuiltAsar, repoRoot } from "./lib/config.mjs";
import { linuxExecutableName, linuxOutputDir } from "./lib/build-linux.mjs";
import { assertLinuxRuntimeLibraries } from "./lib/linux-deps.mjs";

if (process.platform === "darwin") {
  throw new Error("`start:linux` targets Linux hosts.");
}

const packagedExecutable = path.join(linuxOutputDir, linuxExecutableName);
const npmElectron = path.join(repoRoot, "node_modules", "electron", "dist", "electron");

let command;
let args;
if (existsSync(packagedExecutable)) {
  await assertLinuxRuntimeLibraries(packagedExecutable);
  command = packagedExecutable;
  args = [];
} else if (existsSync(fidelityBuiltAsar)) {
  await assertLinuxRuntimeLibraries(npmElectron);
  console.log("Packaged app not found; running the built ASAR directly.");
  command = npmElectron;
  args = [fidelityBuiltAsar];
} else {
  throw new Error("Nothing to launch. Run `npm run package:linux` (or `npm run build`) first.");
}

const passthrough = process.argv.slice(2);
const child = spawn(command, ["--ozone-platform-hint=auto", ...args, ...passthrough], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code, signal) => {
  process.exitCode = signal != null ? 1 : code ?? 0;
});
