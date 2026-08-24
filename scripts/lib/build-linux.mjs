// Linux application assembly.
//
// The macOS packager copies Anysphere's signed `Grok Bot.app` and swaps its
// `app.asar` payload, inheriting the Mach-O Electron shell from the DMG. Linux
// has no such shell to inherit, so the port assembles a standard Electron Linux
// distribution instead: the npm `electron` package already provides an
// ABI-matched (Electron 42.1.0 / ABI 146) linux-x64 runtime, and the
// reconstruction supplies the `app.asar` payload that runs on top of it.
//
// The resulting layout is the conventional one an AppImage/tarball expects:
//
//   grok-bot-linux/
//     grok-bot                     (the Electron binary, renamed)
//     resources/app.asar           (reconstructed payload)
//     resources/app.asar.unpacked  (native + unpackable assets)
//     locales/, *.pak, *.so, ...   (Chromium runtime data)
//
// Only the runtime-sourcing and shell layers differ from macOS; the payload is
// built by the same `buildFidelityReconstructedAsar` used by `npm run package`.

import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { buildFidelityReconstructedAsar } from "../clean-build.mjs";
import { outputDir, repoRoot, upstreamVersion } from "./config.mjs";
import { assertLinuxRuntimeLibraries } from "./linux-deps.mjs";

export const linuxElectronDist = path.join(repoRoot, "node_modules", "electron", "dist");
export const linuxOutputDir = path.join(outputDir, "grok-bot-linux");
export const linuxExecutableName = "grok-bot";

/** Chromium runtime data that must sit beside the executable. */
const ELECTRON_RUNTIME_ENTRIES = [
  "chrome_100_percent.pak",
  "chrome_200_percent.pak",
  "chrome_crashpad_handler",
  "icudtl.dat",
  "libEGL.so",
  "libGLESv2.so",
  "libffmpeg.so",
  "libvk_swiftshader.so",
  "libvulkan.so.1",
  "locales",
  "resources.pak",
  "snapshot_blob.bin",
  "v8_context_snapshot.bin",
  "version",
  "vk_swiftshader_icd.json",
  "LICENSE",
  "LICENSES.chromium.html",
];

/**
 * `chrome-sandbox` needs mode 4755 and root ownership to act as the SUID
 * sandbox helper. A build run as an unprivileged user cannot grant that, and
 * shipping a non-setuid helper makes Chromium abort with a fatal trap rather
 * than fall back. Modern kernels that allow unprivileged user namespaces (as
 * Ubuntu does by default) do not need the helper at all, so it is copied for
 * completeness and the launcher prefers the namespace sandbox.
 */
async function stageElectronRuntime(destination) {
  for (const entry of ELECTRON_RUNTIME_ENTRIES) {
    const from = path.join(linuxElectronDist, entry);
    const to = path.join(destination, entry);
    await cp(from, to, { recursive: true, dereference: false, preserveTimestamps: true });
  }
  const executable = path.join(destination, linuxExecutableName);
  await cp(path.join(linuxElectronDist, "electron"), executable, { preserveTimestamps: true });
  await chmod(executable, 0o755);
  const sandbox = path.join(destination, "chrome-sandbox");
  await cp(path.join(linuxElectronDist, "chrome-sandbox"), sandbox, { preserveTimestamps: true });
  await chmod(sandbox, 0o755);
  return executable;
}

/**
 * Electron resolves an application from `resources/app.asar` next to the
 * executable. `default_app.asar` (the "no app loaded" placeholder) is
 * deliberately not staged so a payload failure surfaces instead of silently
 * booting Electron's welcome screen.
 */
async function stagePayload(destination, builtAsar, builtAsarUnpacked) {
  const resources = path.join(destination, "resources");
  await mkdir(resources, { recursive: true });
  await cp(builtAsar, path.join(resources, "app.asar"), { preserveTimestamps: true });
  await cp(builtAsarUnpacked, path.join(resources, "app.asar.unpacked"), {
    recursive: true,
    dereference: false,
    preserveTimestamps: true,
  });
  return resources;
}

export async function buildLinuxApplication({ destination = linuxOutputDir } = {}) {
  if (process.platform === "darwin") {
    throw new Error("The Linux application is assembled on Linux; use `npm run package` on macOS.");
  }
  await assertLinuxRuntimeLibraries();

  const { builtAsar, builtAsarUnpacked } = await buildFidelityReconstructedAsar();

  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  const executable = await stageElectronRuntime(destination);
  const resources = await stagePayload(destination, builtAsar, builtAsarUnpacked);

  const electronVersion = (await readFile(path.join(linuxElectronDist, "version"), "utf8")).trim();
  const record = {
    kind: "grok-bot-reconstructed-linux",
    upstreamVersion,
    electronVersion,
    assembledFrom: {
      payload: path.relative(repoRoot, builtAsar),
      electronRuntime: path.relative(repoRoot, linuxElectronDist),
    },
    // The macOS shell is never used on Linux; the payload is the only part of
    // the upstream artifact that crosses over, and it stays checksum-pinned.
    macOSShellUsed: false,
  };
  await writeFile(path.join(destination, "reconstruction-linux.json"), `${JSON.stringify(record, null, 2)}\n`);

  return { destination, executable, resources, builtAsar, builtAsarUnpacked, electronVersion };
}
