// Linux bootstrap: obtain the checksum-pinned 0.18 runtime from the DMG via 7z,
// hydrate the source payload (build inputs + activation evidence anchors), and
// stage the macOS-internal native sources that the Linux build rebuilds.
//
// This is the Linux counterpart to `scripts/bootstrap-runtime.mjs`. It does not
// mount anything with hdiutil, copy a .app with ditto, or touch the macOS shell.

import { bootstrapLinuxRuntime } from "./lib/runtime-linux.mjs";

await bootstrapLinuxRuntime();
