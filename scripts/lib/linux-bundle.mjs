// Linux distributables.
//
// Two artifacts are produced from the assembled application directory:
//
//   1. a `.tar.gz` with install/uninstall scripts, which works on any
//      distribution and needs no FUSE, and
//   2. an AppImage, the single-file format users expect for a desktop app.
//
// Both carry the same `.desktop` entry. It declares
// `MimeType=x-scheme-handler/sand` so the `sand://` auth callback and plugin
// deep links resolve to this application; macOS expresses the same claim through
// `CFBundleURLTypes` in the packaged Info.plist.

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { cacheDir, outputDir, repoRoot, upstreamVersion } from "./config.mjs";
import { linuxExecutableName, linuxOutputDir } from "./build-linux.mjs";
import { largestIcnsPng } from "./icns.mjs";
import { linuxRuntimeApp } from "./runtime-linux.mjs";
import { capture, run } from "./process.mjs";

export const bundleName = "GrokBot-0.18-Reconstructed";
export const desktopFileName = "grok-bot-reconstructed.desktop";
export const desktopIconName = "grok-bot-reconstructed";
// Icon sizes the hicolor theme is expected to provide. The upstream ICNS tops
// out at 256px, so nothing larger is synthesised.
const ICON_SIZES = [16, 32, 48, 64, 128, 256];

const APPIMAGETOOL_URL = "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage";

function desktopEntry({ exec, icon = desktopIconName }) {
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Grok Bot 0.18 (Reconstructed)",
    "GenericName=AI Agent Workspace",
    "Comment=Your team of always-on agents that you can give real work to",
    `Exec=${exec} %U`,
    `Icon=${icon}`,
    "Terminal=false",
    // A single main category keeps the entry from appearing twice in menus.
    "Categories=Development;",
    "StartupWMClass=Grok Bot",
    // Claims the auth-callback / deep-link scheme registered by
    // registerAuthCallbackProtocol() at runtime.
    "MimeType=x-scheme-handler/sand;",
    "",
  ].join("\n");
}

/** Render the upstream icon into the sizes a Linux icon theme expects. */
export async function stageIcons(destinationRoot, { icnsPath } = {}) {
  const source = icnsPath ?? path.join(linuxRuntimeApp, "Contents", "Resources", "icon.icns");
  const largest = await largestIcnsPng(source);
  const originalPath = path.join(destinationRoot, `${desktopIconName}-original.png`);
  await mkdir(destinationRoot, { recursive: true });
  await writeFile(originalPath, largest.data);

  const written = [];
  for (const size of ICON_SIZES) {
    const target = path.join(destinationRoot, "hicolor", `${size}x${size}`, "apps", `${desktopIconName}.png`);
    await mkdir(path.dirname(target), { recursive: true });
    if (size === largest.width) {
      await copyFile(originalPath, target);
    } else {
      await run("/usr/bin/magick", [originalPath, "-resize", `${size}x${size}`, target]);
    }
    written.push(target);
  }
  return { source, originalPath, largestWidth: largest.width, written };
}

async function sha256(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

/**
 * Tarball layout mirrors what the install script lays down: the application
 * tree plus the desktop/icon assets, with the scripts wiring them into the
 * user's ~/.local prefix. Installing per-user avoids needing root.
 */
export async function buildTarball({ appDir = linuxOutputDir, destination = outputDir } = {}) {
  const stageRoot = path.join(cacheDir, "linux-bundle", bundleName);
  await rm(stageRoot, { recursive: true, force: true });
  await mkdir(stageRoot, { recursive: true });

  const tarPayload = path.join(stageRoot, "app");
  await mkdir(tarPayload, { recursive: true });
  await run("/bin/cp", ["-a", `${appDir}/.`, tarPayload]);
  const icons = await stageIcons(path.join(stageRoot, "icons"));
  // $APP_DIR is resolved by the install script at install time.
  await writeFile(path.join(stageRoot, desktopFileName), desktopEntry({ exec: "__EXEC__" }));

  const install = `#!/bin/sh
# Install Grok Bot 0.18 (Reconstructed) into the current user's ~/.local prefix.
# No root required; nothing outside \$HOME is modified.
set -eu
PREFIX="\${PREFIX:-\$HOME/.local}"
HERE="\$(cd "\$(dirname "\$0")" && pwd)"
APP_DIR="\$PREFIX/lib/${bundleName}"

echo "Installing to \$APP_DIR"
rm -rf "\$APP_DIR"
mkdir -p "\$APP_DIR" "\$PREFIX/bin" "\$PREFIX/share/applications"
cp -a "\$HERE/app/." "\$APP_DIR/"

ln -sfn "\$APP_DIR/${linuxExecutableName}" "\$PREFIX/bin/${linuxExecutableName}"

sed "s|__EXEC__|\$APP_DIR/${linuxExecutableName}|" "\$HERE/${desktopFileName}" \\
  > "\$PREFIX/share/applications/${desktopFileName}"

for size in ${ICON_SIZES.join(" ")}; do
  target="\$PREFIX/share/icons/hicolor/\${size}x\${size}/apps"
  mkdir -p "\$target"
  cp "\$HERE/icons/hicolor/\${size}x\${size}/apps/${desktopIconName}.png" "\$target/"
done

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "\$PREFIX/share/applications" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "\$PREFIX/share/icons/hicolor" >/dev/null 2>&1 || true
fi

echo "Installed. Launch from your app menu or run: \$PREFIX/bin/${linuxExecutableName}"
echo "If \$PREFIX/bin is not on your PATH, add it to your shell profile."
`;

  const uninstall = `#!/bin/sh
# Remove everything install.sh created. User data under ~/.config is left alone.
set -eu
PREFIX="\${PREFIX:-\$HOME/.local}"
rm -rf "\$PREFIX/lib/${bundleName}"
rm -f "\$PREFIX/bin/${linuxExecutableName}"
rm -f "\$PREFIX/share/applications/${desktopFileName}"
for size in ${ICON_SIZES.join(" ")}; do
  rm -f "\$PREFIX/share/icons/hicolor/\${size}x\${size}/apps/${desktopIconName}.png"
done
echo "Uninstalled. Application data in ~/.config and ~/.sand was not removed."
`;

  for (const [name, body] of [["install.sh", install], ["uninstall.sh", uninstall]]) {
    const file = path.join(stageRoot, name);
    await writeFile(file, body);
    await chmod(file, 0o755);
  }

  await mkdir(destination, { recursive: true });
  const tarball = path.join(destination, `${bundleName}-linux-x64.tar.gz`);
  await rm(tarball, { force: true });
  await run("/bin/tar", ["-czf", tarball, "-C", path.dirname(stageRoot), path.basename(stageRoot)]);
  return { tarball, stageRoot, icons, sha256: await sha256(tarball) };
}

async function ensureAppImageTool() {
  const toolPath = path.join(cacheDir, "tools", "appimagetool-x86_64.AppImage");
  await mkdir(path.dirname(toolPath), { recursive: true });
  try {
    await capture(toolPath, ["--version"]);
    return toolPath;
  } catch {
    // Not present (or not runnable) yet; fetch it below.
  }
  console.log(`Downloading ${APPIMAGETOOL_URL}`);
  const response = await fetch(APPIMAGETOOL_URL, { redirect: "follow" });
  if (!response.ok || response.body == null) {
    throw new Error(`appimagetool download failed: HTTP ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(toolPath, { mode: 0o755 }));
  await chmod(toolPath, 0o755);
  return toolPath;
}

/**
 * AppImage assembly. The AppDir contract is: an `AppRun` entry point, a
 * top-level `.desktop`, and a top-level icon matching its `Icon=` key.
 */
export async function buildAppImage({ appDir = linuxOutputDir, destination = outputDir } = {}) {
  const appRoot = path.join(cacheDir, "linux-bundle", `${bundleName}.AppDir`);
  await rm(appRoot, { recursive: true, force: true });
  await mkdir(appRoot, { recursive: true });

  const payloadRoot = path.join(appRoot, "usr", "lib", bundleName);
  await mkdir(payloadRoot, { recursive: true });
  await run("/bin/cp", ["-a", `${appDir}/.`, payloadRoot]);
  const icons = await stageIcons(path.join(appRoot, "usr", "share", "icons"));
  await copyFile(icons.originalPath, path.join(appRoot, `${desktopIconName}.png`));

  const relativeExec = path.posix.join("usr", "lib", bundleName, linuxExecutableName);
  const desktop = desktopEntry({ exec: relativeExec });
  await writeFile(path.join(appRoot, desktopFileName), desktop);
  await mkdir(path.join(appRoot, "usr", "share", "applications"), { recursive: true });
  await writeFile(path.join(appRoot, "usr", "share", "applications", desktopFileName), desktop);

  // AppRun resolves the payload relative to the mounted AppDir so the image is
  // location independent.
  const appRun = `#!/bin/sh
set -eu
HERE="\$(dirname "\$(readlink -f "\$0")")"
exec "\$HERE/${relativeExec}" "\$@"
`;
  const appRunPath = path.join(appRoot, "AppRun");
  await writeFile(appRunPath, appRun);
  await chmod(appRunPath, 0o755);

  const tool = await ensureAppImageTool();
  await mkdir(destination, { recursive: true });
  const image = path.join(destination, `${bundleName}-x86_64.AppImage`);
  await rm(image, { force: true });
  // ARCH is required by appimagetool and is not inferred from the payload.
  await run(tool, [appRoot, image], { env: { ...process.env, ARCH: "x86_64" } });
  await chmod(image, 0o755);
  return { image, appRoot, tool, toolSha256: await sha256(tool), sha256: await sha256(image) };
}

export async function buildLinuxDistributables(options = {}) {
  const tarball = await buildTarball(options);
  let appImage = null;
  let appImageError = null;
  try {
    appImage = await buildAppImage(options);
  } catch (error) {
    // The tarball is the guaranteed artifact; AppImage assembly additionally
    // needs network access for appimagetool and a usable FUSE setup.
    appImageError = error instanceof Error ? error.message : String(error);
  }

  const record = {
    kind: "grok-bot-reconstructed-linux-distributables",
    upstreamVersion,
    tarball: { path: path.relative(repoRoot, tarball.tarball), sha256: tarball.sha256 },
    appImage: appImage == null
      ? { built: false, reason: appImageError }
      : { built: true, path: path.relative(repoRoot, appImage.image), sha256: appImage.sha256, appimagetoolSha256: appImage.toolSha256 },
    desktopEntry: { file: desktopFileName, scheme: "x-scheme-handler/sand" },
    icon: { source: path.relative(repoRoot, tarball.icons.source), largestWidth: tarball.icons.largestWidth, sizes: ICON_SIZES },
  };
  const recordPath = path.join(outputDir, "linux-distributables.json");
  await writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  return { tarball, appImage, appImageError, record, recordPath };
}
