// Linux counterpart to `scripts/package-macos.mjs`.
//
// macOS packaging copies the signed upstream bundle and re-signs it ad hoc.
// Linux has no bundle to copy and no signing step, so packaging reduces to
// assembling the Electron runtime + reconstructed payload into a runnable
// application directory.

import { buildLinuxApplication } from "./lib/build-linux.mjs";

const { destination, executable, electronVersion } = await buildLinuxApplication();

console.log(`Packaged Linux application: ${destination}`);
console.log(`  executable: ${executable}`);
console.log(`  electron:   ${electronVersion}`);
console.log("Launch it with `npm run start:linux` (or run the executable directly).");
