# Grok Bot 0.18 — reconstructed and extended

![Grok Bot Router settings with Codex selected and local usage totals](docs/assets/router-settings.png)

This repository is an unofficial, source-oriented reconstruction of the
publicly shipped Grok Bot 0.18.0 macOS app.

The project began as an attempt to understand how the desktop app was put
together. It now contains readable TypeScript implementations of its Electron,
host, coordinator, local-execution, protocol, and renderer boundaries, plus a
deterministic toolchain for turning those sources back into a working macOS
application.

It also adds a few practical experiments:

- an inference router for Cursor, Claude Code, Codex, and OpenRouter;
- Grok Bot plugin/MCP tools across the routed providers;
- local usage tracking for routed inference;
- an optional local Docker sandbox in place of the remote box; and
- a reconstructed settings surface integrated into the polished shipped UI.

This is a hacking and research project, not Anysphere's original monorepo and
not an official Grok Bot release. Names and module boundaries inferred from a
compiled application may differ from the original source.

## What is in the repository?

The checked-in tree contains the reviewed reconstruction, tests, manifests,
build scripts, and Git LFS preservation copies of the original macOS arm64 and
Windows x64 installers. It deliberately does **not** commit the extracted
upstream application, build output, local credentials, or the large forensic
recovery workspace.

The public Grok Bot 0.18.0 application is instead treated as a pinned build
input. During bootstrap, the toolchain downloads it, verifies its SHA-256
identity, and extracts the pieces required to assemble the reconstruction.

The resulting app is a hybrid by design:

- application runtimes are compiled from the readable sources under `source/`;
- the polished shipped renderer remains the UI baseline;
- a narrow deterministic transform adds the reconstructed Router settings UI;
- original and patched renderer chunk hashes are recorded and verified; and
- the finished app uses a separate bundle identifier and an ad-hoc signature.

The upstream app installed on the machine is never overwritten.

### Why retain the shipped renderer?

The distributed application did not include the original frontend source or
source maps. It contained optimized, minified production JavaScript and CSS
chunks: enough to inspect behavior and recover contracts, but not the authored
React components, names, comments, file structure, or design-system source.

Recreating the complete frontend with the same polish and behavior would have
been a separate, much larger reverse-engineering project. It was not a realistic
goal for a weekend build. The practical choice was therefore to reconstruct the
runtime and control-plane code, retain the checksum-pinned shipped renderer,
and make the smallest auditable UI patch needed for the new Router settings.

`frontend/` is a readable partial reconstruction and design workspace. It is
useful for understanding UI contracts and experimenting with clean components,
but it should not be mistaken for Anysphere's missing original frontend source
or a pixel-perfect replacement for the packaged renderer.

## Preserved original installers

Research copies of the exact 0.18.0 installers live under
`research-archives/original/0.18.0/` and are stored with Git LFS:

| Platform | File | SHA-256 |
| --- | --- | --- |
| macOS arm64 | `macos-arm64/Grok_Bot_0.18.0.dmg` | `a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb` |
| Windows x64 | `windows-x64/Grok_Bot_0.18.0_Setup.exe` | `464079a15ef5fa8b61ccea8fffcc78f63cfcf6df65fb0ad5e725d8b95f7e437e` |

See [research-archives/README.md](research-archives/README.md) for source URLs,
sizes, verification commands, and the machine-readable artifact manifest.

## Current features

### Inference Router

Open **Settings → Router** to choose the backend used for new turns:

| Provider | Authentication | Tool support |
| --- | --- | --- |
| Cursor | Existing Grok Bot/Cursor session | Native Grok Bot tools and plugins |
| Claude Code | Existing Claude Code login | Routed Grok Bot MCP tools |
| Codex | Existing local ChatGPT/Codex login | Direct Responses transport with Grok Bot tools |
| OpenRouter | API key saved through the desktop secrets bridge | Grok Bot tool-execution loop |

Cursor is the default. Claude Code and Codex do not require separate API keys
when their local clients are already authenticated. The application preserves
streaming responses, thinking state, reactions, rich plugin mentions, and MCP
tool execution across routed conversations. Of these, only streaming through a
routed conversation has been re-verified since the architecture refactor, and
only on Intel; see [Architecture support status](#architecture-support-status).

**Usage & Billing** shows the locally recorded request and token totals for
providers that return usage data. These figures are activity records, not an
authoritative provider invoice.

### Local Docker sandbox

The Router page also has a **Use local Docker VM** toggle. When enabled, Grok
Bot runs its box host and execution daemon in an owned local container instead
of connecting to the remote sandbox.

The container:

- is bound only to loopback ports;
- mounts content-addressed host and daemon artifacts read-only;
- reuses the user's existing provider authentication where needed;
- is validated before the coordinator connects; and
- is stopped or replaced through the same settings lifecycle.

Docker Desktop, or another compatible local Docker daemon, must be running.
Remote mode remains the default.

## Requirements

- macOS, either:
  - Apple silicon (arm64), or
  - Intel (x86_64)

  The build compiles native Node/Electron addons locally and bootstraps the
  matching pinned upstream runtime, so builds are per-architecture and must run
  on a Mac of the architecture being targeted. There is no universal build and
  no Rosetta path. See [PROVENANCE.md](PROVENANCE.md) for each architecture's
  pinned artifact identity, and "Architecture support status" below for exactly
  what has been verified on Intel.
- Node.js 26.5.x
- Xcode Command Line Tools
- Git LFS
- Docker Desktop (optional, only for the local sandbox)
- local Claude Code or Codex authentication for those router choices

## Quick start

```sh
git clone <your-repository-url>
cd grok-bot-0.18-reconstructed
git lfs install
git lfs pull
npm ci
npm run bootstrap
npm run check
npm run package
open "dist/Grok Bot 0.18 Reconstructed.app"
```

`npm run bootstrap` first uses the Git LFS preservation copy of the pinned
0.18.0 DMG. If that archive is absent, it falls back to the original public URL;
`GROK_BOT_018_APP` can also point to an existing application copy. Bootstrap
verifies both the DMG and `app.asar`, caches the matching Electron runtime, and
hydrates the ignored `src/app/dist` build input.

#### Existing checkouts: the bootstrap caches moved

Bootstrap caches are now architecture-scoped, so a cached runtime of one
architecture can never satisfy a bootstrap for the other:

| | before | now |
| --- | --- | --- |
| DMG | `.cache/downloads/Grok_Bot_0.18.0.dmg` | `.cache/downloads/darwin-<arch>/…` |
| runtime | `.cache/runtime/Grok Bot.app` | `.cache/runtime/darwin-<arch>/Grok Bot.app` |

A checkout that was bootstrapped before this change still has files at the old
paths, and nothing reads them any more. The next `npm run bootstrap` therefore
repopulates the new paths from scratch: it re-copies the pinned DMG from the Git
LFS archive (155,793,020 bytes on arm64) — or re-downloads it from the public URL
if that archive is absent — and extracts the runtime again. Measured on an Intel
checkout, the two arch-scoped caches occupy 158 MB and 399 MB.

The old files are inert but not removed automatically. Delete them by hand:

```sh
rm -rf ".cache/downloads/Grok_Bot_0.18.0.dmg" ".cache/runtime/Grok Bot.app"
```

`npm run package` compiles the reconstructed runtimes, applies the narrow
renderer/settings transform, creates the app bundle, assigns the reconstructed
bundle identity, ad-hoc signs it, and verifies the result. Output is written to:

```text
dist/Grok Bot 0.18 Reconstructed.app
```

Reconstructed packages disable the upstream updater at the packaging boundary
and default upstream Sentry and telemetry emission off. Explicitly supplied
environment configuration is still respected.

## Architecture

```text
polished shipped renderer
          │
          │ desktop preload / RPC
          ▼
     Electron main
          │
          ├── settings, secrets, auth and plugin lifecycle
          ├── remote box connector
          └── owned local Docker connector
                       │
                       ▼
              coordinator + host
                       │
              inference router
           ┌───────────┼───────────┐
        Cursor      Claude       Codex / OpenRouter
                       │
                 Grok Bot MCP tools
```

The main source areas are:

- `source/electron-main/` — desktop lifecycle, settings, auth, box connectors,
  coordinator ownership, and RPC handlers;
- `source/electron-preload/` — the narrow trusted bridge exposed to the UI;
- `source/host/` — inference, tools, MCP, settings, and turn execution;
- `source/node-agent-coordinator/` — transcript routing, streaming activity,
  reactions, and the routed MCP bridge;
- `source/shared/` — shared contracts, settings, protocol, and provider helpers;
- `frontend/` — readable React/TypeScript renderer reconstruction and design
  workspace;
- `scripts/` — bootstrap, compilation, renderer patching, packaging, signing,
  and verification; and
- `tests/` — publication and router regressions.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for more detail.

## Development commands

```sh
npm test                  # focused regression tests
npm run typecheck         # renderer TypeScript
npm run source:typecheck  # runtime TypeScript
npm run frontend:build    # build the readable renderer reconstruction
npm run package           # build, sign, and verify the macOS app
npm run verify            # verify an existing packaged app
npm run arch:audit        # prove every native component matches the target arch
npm run arch:compare      # compare the two pinned upstream artifacts
npm run smoke             # bounded native smoke check (see "Known issues")
npm run publication:check # prove a fresh-history export is lossless
```

Generated directories including `.cache`, `.build`, `dist`, `src/app/dist`,
`recovered`, `recovery`, and local probe roots are ignored.

## Project status

The app launches and the core reconstructed flows are usable, including routed
inference, connected plugins, and the local Docker sandbox. That description
reflects the arm64 path as it stood before the architecture refactor; read
[Architecture support status](#architecture-support-status) for what has actually
been measured since, on which architecture, and what has not. In particular,
plugin and sandbox flows have not been exercised on Intel, and no
GUI-driven turn has been completed on either architecture since the refactor.
This is still an experimental reconstruction: it targets one pinned macOS release per
architecture, depends on external provider sessions, and does not promise
compatibility with future Grok Bot versions.

### Architecture support status

Both macOS architectures are supported and pinned independently. Apple silicon
(arm64) remains the originally developed path; Intel (x86_64) support was added
later and is the architecture on which the evidence below was gathered.

#### Verified on Intel (x86_64)

Measured on a real Intel Mac (Core i7-8700B, macOS 15.7.4):

- The build is anchored to the authentic upstream `darwin-x64` 0.18.0 artifact:

  | | |
  | --- | --- |
  | URL | `https://downloads.cursor.com/sand/stable/darwin-x64/0.18.0/Grok_Bot_0.18.0_x64.dmg` |
  | SHA-256 | `acb0c8ae9dc71dc1326ba70307f8ea104a3acb177792a58a5f3b5e2bd3c0f965` |
  | Size | 165469316 bytes |
  | Signature | Developer ID Application: Anysphere Incorporated (`DCNK4UB866`), notarized |

  `spctl -a -t install` reports `source=Notarized Developer ID` and
  `codesign --verify --deep --strict` succeeds. See
  [PROVENANCE.md](PROVENANCE.md) for the commands and their expected output.

- `npm ci`, `npm run check`, `npm run frontend:build`, `npm run bootstrap`,
  `npm run package`, `npm run verify` and `npm run publication:check` all
  succeed.
- The architecture audit — run as part of `npm run package`, and standalone as
  `npm run arch:audit` — walks the finished package and reports **41 Mach-O
  components: 39 thin x86_64, plus the two upstream launchers
  (`dist/native/sand-op-launcher` and `dist/native/sand-webauthn-signer`) that
  ship universal (`x86_64 arm64`) in both upstream artifacts**. There is no
  arm64-only executable code in the package. The audit fails the build on a
  missing root, an empty root, or a component that does not carry a slice for the
  target, and it reads each slice's own Mach-O header rather than trusting the
  fat table, so a universal that misdeclares its payload is rejected.
  It holds no expected inventory, so it measures the architecture of what is
  present rather than that everything is present: deleting a native component, or
  replacing one with a non-Mach-O file, audits clean at a lower count. `npm run
  verify` does not cover that case either, so nothing in this pipeline currently
  detects a removed native binary. Measured, not assumed.
- The renderer is not weakened for Intel. `npm run arch:compare` shows all 131
  `dist/renderer/**` files are byte-identical between the upstream arm64 and x64
  artifacts, so renderer provenance is shared across architectures.
- The packaged app is ad-hoc signed, passes `codesign --verify --deep --strict`,
  and launches natively with its full Electron process tree
  (Electron 42.1.0 / Node 24.15.0 / `process.arch` = `x64`).
- Of the ten native modules in the package, nine load cleanly under the packaged
  Electron runtime. The tenth, `better_sqlite3.node`, does not — see
  "Known issues" below.

#### Inference: verified through the coordinator path

A real OpenRouter turn was driven through the packaged Intel runtime and streamed
back: the shipped coordinator bundle was executed out of `app.asar`, the shipped
inference router took the turn, a real streaming HTTPS request reached OpenRouter,
and the response arrived incrementally through the app's own transcript pipeline
and was persisted along with real token accounting. The model was
`stealth/ox-alpha`, pinned through the documented `SAND_OPENROUTER_MODEL`
override; no product default was changed and no shipped byte was patched. The
result was reproduced across two independently built harnesses — one against a
stubbed gateway, one against a real booted host — with matching token accounting.

Scope, stated precisely. That run exercised the coordinator and router path. It
did **not** exercise:

- the Electron renderer or any UI;
- the electron-main process and its `ipcRenderer` hop;
- the genuine `utilityProcess` + `MessageChannelMain` carrier (the equivalent
  fork-IPC carrier branch was exercised instead; everything downstream of the
  carrier choice is the same code);
- provider paths other than `openrouter`;
- tool-calling or MCP, which was a genuine no-tool single-step turn.

Those gaps exist because the desktop application requires a Cursor account. The
renderer's boot gate yields the application shell only when
`getCursorAuthStatus()` reports `logged-in`; it reads no provider term, and there
is no shipped bypass. Settings → Router therefore cannot be opened before signing
in, and no GUI-driven turn could be reached without an account. After sign-in,
OpenRouter is a first-class provider selected from Settings → Router. This is
upstream product behaviour in upstream renderer code, it contains nothing
architecture-specific, and — because the upstream renderer is byte-identical
across arm64 and x64 — it is identical on Apple silicon. It is not an Intel
defect.

Consistent with that gate, across two real app launches on Intel startup never
reached coordinator creation: no coordinator process appeared and a stubbed
gateway logged zero requests.

#### Not verified on Intel

- **`npm run smoke` reports `PREREQUISITE` and exits 2**, rather than `PASS`.
  This is pre-existing and architecture-independent: the native smoke check
  requires the clean-source renderer composition
  (`dist/renderer/renderer-source-provenance.json`), while `npm run package`
  produces the default checksum-pinned renderer, which does not contain that
  file. The same result occurs on arm64. It is not an Intel defect and it is not
  fixed here. Note also that the clean-source renderer composition is not
  currently equivalent to the shipped one — its Router panel does not persist a
  provider change — so packaging it to make smoke pass would be a functional
  regression rather than a scope change.
- The GUI-driven inference path, for the reason given above.

#### Apple silicon (arm64) regression status

**Verified statically only.** No Apple silicon machine was available, so after
the architecture refactor arm64 was never re-run through a native bootstrap,
package, launch or smoke cycle. What was exercised is the unit and
target-descriptor level: the test suite, and negative controls confirming that an
arm64-targeted `npm run verify` and `npm run arch:audit` correctly *reject* an
x86_64 package. Checksums for arm64 are unchanged and no verification was
relaxed, but that is an argument from the code, not a measurement on the
hardware. Treat arm64 as untested at runtime since the refactor.

### Known issues

- `dist/deps/better-sqlite3/build/Release/better_sqlite3.node` is shipped
  compiled against `NODE_MODULE_VERSION` 127 and cannot load under the Electron
  42 runtime, which requires 146. Nothing loads it: the host bundle contains no
  reference to `better-sqlite3` and persists through Node 24's built-in
  `node:sqlite` instead. Databases are created and written normally with the
  module unloadable. This is dead weight rather than a blocker, on either
  architecture.
- The box exec daemon cannot be spawned from inside `app.asar`. It spawns with
  `cwd` set to the directory of its entry path, which inside an asar is a file,
  so the spawn fails with `ENOTDIR`. This blocks turns that need shell or exec
  tools. It is architecture-independent.

For changes, read [CONTRIBUTING.md](CONTRIBUTING.md). For the clean-history
export procedure, see [docs/PUBLISHING.md](docs/PUBLISHING.md). Technical
provenance and retained upstream boundaries are described in
[PROVENANCE.md](PROVENANCE.md) and [NOTICE.md](NOTICE.md).
