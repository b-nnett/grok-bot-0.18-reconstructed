// Build the Linux distributables from the assembled application directory.
//
// Runs `package:linux` first when the application directory is absent so a
// single command produces a shippable artifact from a clean checkout.

import { existsSync } from "node:fs";

import { buildLinuxApplication, linuxOutputDir } from "./lib/build-linux.mjs";
import { buildLinuxDistributables } from "./lib/linux-bundle.mjs";

if (!existsSync(linuxOutputDir)) {
  console.log("Application directory not found; assembling it first.");
  await buildLinuxApplication();
}

const { tarball, appImage, appImageError, recordPath } = await buildLinuxDistributables();

console.log(`Tarball:  ${tarball.tarball}`);
console.log(`          sha256 ${tarball.sha256}`);
if (appImage != null) {
  console.log(`AppImage: ${appImage.image}`);
  console.log(`          sha256 ${appImage.sha256}`);
} else {
  console.log(`AppImage: not built (${appImageError})`);
}
console.log(`Record:   ${recordPath}`);
