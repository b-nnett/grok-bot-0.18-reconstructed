# Linux port

The upstream 0.18.0 release ships only a macOS/arm64 DMG. This document
describes the additive Linux path: how it sources the pinned runtime without
macOS tooling, what it substitutes for the Mach-O application shell, and which
features cannot be reproduced on Linux.

The macOS path is unchanged. `npm run package` remains macOS-gated, and no
Linux script is reachable from it.

## What the port replaces

| Concern | macOS | Linux |
| --- | --- | --- |
| Runtime sourcing | `hdiutil` mounts the DMG, `ditto` copies the app | `7z` extracts the DMG (`npm run bootstrap:linux`) |
| Identity check | `plutil` reads `CFBundleShortVersionString` | SHA-256 of `app.asar` against `upstreamAsarSha256` |
| Electron shell | signed Mach-O shell reused from the DMG | npm `electron` 42.1.0 linux-x64 (same ABI 146) |
| App layout | `Grok Bot.app/Contents/Resources/app.asar` | `grok-bot` + `resources/app.asar` |
| Signing | ad-hoc `codesign` + Gatekeeper | not applicable |
| Deep links | `CFBundleURLTypes` in `Info.plist` | `MimeType=x-scheme-handler/sand` in the `.desktop` |
| Distributable | `.app` bundle | `.tar.gz` (with installer) and `.AppImage` |

The **payload is identical in kind**: both platforms run the same clean-source
`electron-main`/`host` bundles built from `source/`, over the same
checksum-pinned upstream renderer. Only the shell underneath differs.

Nothing Mach-O is executed on Linux. The extracted `Grok Bot.app` tree is
retained verbatim in `.cache/linux-runtime` for provenance, but only its
`app.asar` (and the icon) are ever read.

## Prerequisites

### Building

```sh
sudo apt-get install -y p7zip-full imagemagick
```

- Node.js 26.5.x
- Git LFS (for the preserved DMG; otherwise the public URL is used)
- Docker (optional, for the local sandbox — the Linux execution path)

`npm run package:linux` and `npm run start:linux` both run a shared-library
preflight (`scripts/lib/linux-deps.mjs`) and, on a missing library, print the
exact `apt-get install` line rather than failing inside the dynamic loader.

### Running

An AppImage bundles Electron but **not** the system GTK/NSS/X11 stack, so a
machine that has never run an Electron application needs those libraries. A
normal Ubuntu desktop already has almost all of them; a container, a server, or
a minimal install does not.

```sh
sudo apt-get install -y \
  libglib2.0-0t64 libgtk-3-0t64 libnss3 libnspr4 \
  libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 \
  libcairo2 libpango-1.0-0 libcups2t64 libdbus-1-3 libexpat1 \
  libgbm1 libasound2t64 libxcb1 libxkbcommon0 \
  libx11-6 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 \
  libsecret-1-0 libnotify4
```

This list is verified, not guessed: on a bare `ubuntu:24.04` the packaged binary
reports 26 unresolved sonames and dies with
`libglib-2.0.so.0: cannot open shared object file` (exit 127). After installing
exactly the packages above — and nothing else — `ldd` resolves every linked
library and the binary runs to Ozone platform initialisation, where it then
stops only for the expected `Missing X server or $DISPLAY`.

`libsecret-1-0` and `libnotify4` are deliberately included even though `ldd`
never lists them: `safeStorage` and `Notification` load them with `dlopen` at
runtime, so a missing one fails later, at the point of use, rather than at
startup.

Package names are Ubuntu 24.04's. Older releases drop the `t64` suffix
(`libglib2.0-0`, `libgtk-3-0`, `libasound2`, …).

## Quick start

```sh
git lfs install && git lfs pull
npm ci
npm run bootstrap:linux     # extract + verify the pinned runtime via 7z
npm run check               # typechecks + regression tests
npm run package:linux       # assemble dist/grok-bot-linux/
npm run start:linux         # launch it
npm run dist:linux          # build the .tar.gz and .AppImage
```

`dist:linux` assembles the application directory first if it is missing, so it
works from a clean checkout in one step.

### Installing the tarball

```sh
tar -xzf dist/GrokBot-0.18-Reconstructed-linux-x64.tar.gz
./GrokBot-0.18-Reconstructed/install.sh      # PREFIX=~/.local by default
```

The installer is per-user and needs no root: it writes the application to
`$PREFIX/lib`, a launcher symlink to `$PREFIX/bin`, a `.desktop` entry, and
hicolor icons at 16–256px, then refreshes the desktop and icon caches.
`uninstall.sh` removes exactly what it installed, leaving user data in
`~/.config` and `~/.sand` alone.

## Feature parity

### Works

- The full reconstructed UI over the checksum-pinned upstream renderer.
- Routed inference, settings, transcripts, plugins — all platform-neutral.
- The **local Docker sandbox**, which is the Linux execution path and is
  already first-class in `source/electron-main/box` and `source/host/box`.
- `safeStorage` secrets (via libsecret), notifications, theme, power monitor,
  and the `sand://` deep-link claim.
- Tree-sitter native modules, rebuilt for the Linux Electron ABI by the
  existing platform-agnostic `native:build:electron` step.

### Degrades, with reasons

| Feature | Status | Why |
| --- | --- | --- |
| Process metrics (`cursor-proclist`) | unavailable | The shipped runtime contains only `binding.gyp` and `cursor_proclist.h`; the `.cc` sources are not published and the package is not on npm, so it cannot be rebuilt. `loadCursorProclist` returns `null` and `createNativeProcessScan` no-ops — this is the upstream-designed failure path, not a new one. |
| OS-level sandbox helper | unavailable | Anysphere's helper is a closed-source Mach-O binary with no Linux artifact. `isSandboxHelperSupported` already has a Linux branch gated on binary availability, so it reports unsupported and execution falls back to the Docker sandbox. |
| WebAuthn / passkey signing | unavailable | `sand-webauthn-signer` is macOS-only, with no Linux equivalent. |
| Auto-update | disabled | Already disabled for all reconstructed builds; there is no Squirrel channel to point at. |
| 1Password managed CLI | partial | See below. |

### 1Password on Linux

macOS provisions a vendor-managed `op` and execs it through the code-signed
`sand-op-launcher`, verifying both with `codesign`. Linux has neither a signed
launcher nor a runtime signature-verification facility, so the port:

- searches only absolute, root-owned locations (`/usr/bin/op`,
  `/usr/local/bin/op`, `/opt/1Password/op`, `/snap/bin/op`) — `PATH` is never
  consulted, so a user-writable directory cannot shadow the CLI;
- execs the CLI directly via `/usr/bin/env`, which preserves the launcher
  calling convention exactly and so needs no changes in the executor or
  provisioning bridge;
- reports candidates **without** `signature: "verified"`, because no signature
  was verified — the field is omitted rather than asserted; and
- never attempts the managed download, which only publishes `op_darwin_*`
  artifacts.

Install `op` from 1Password's own repository to use it. This surface is reachable
only from developer controls, not the shipped UI.

## Display server

Electron is launched with `--ozone-platform-hint=auto`, which uses native
Wayland where a compositor is present and falls back to X11/XWayland otherwise.
Both were verified. Pass `--ozone-platform=x11` to force X11.

No sandbox or GPU flags are needed. Ubuntu permits unprivileged user
namespaces, so Chromium uses the namespace sandbox and the bundled
`chrome-sandbox` SUID helper (which a non-root build cannot chmod 4755) is not
required.

## Troubleshooting

**`7z` missing** — `sudo apt-get install p7zip-full`. Required only by
`bootstrap:linux`.

**Electron exits immediately with a GPU fatal** — do not combine `--disable-gpu`
with `--disable-software-rasterizer`; that leaves no rasterizer at all and
Chromium aborts. Prefer no GPU flags.

**AppImage does nothing / opens a prompt** — some systems install
`AppImageLauncher`, which intercepts execution to offer desktop integration.
Run with `APPIMAGELAUNCHER_DISABLE=1` to bypass it.

**A library is missing** — the preflight prints the `apt-get install` line.
