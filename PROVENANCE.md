# Provenance

The reconstruction is based on the public macOS release artifacts. Both
supported architectures are pinned independently; see
`scripts/lib/mac-targets.mjs` for the machine-readable descriptors.

- Product: Grok Bot
- Version: 0.18.0
- Upstream bundle ID: `com.anysphere.sand`
- Electron framework: 42.1.0 (identical on both architectures)

## macOS arm64 (Apple silicon)

- DMG URL: `https://downloads.cursor.com/sand/stable/darwin-arm64/0.18.0/Grok_Bot_0.18.0.dmg`
- DMG SHA-256: `a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb`
- DMG size: 155793020 bytes
- Main executable SHA-256: `7fcdbad6228f0b7b90078c9f81968d9246c7f904e62cc5f2bce96dc504e3383e`
- Signature-excluded Mach-O hash: `0076e3c5a6fda431b0a0c5bf25510c4b37562ff178d4f2053bac32f3885d6875`
- Mach-O CPU type: `CPU_TYPE_ARM64` (thin)
- Original `app.asar` SHA-256: `6665408168466f9cacc6087e917890c17f59d2e2e9c2404a5c4a59ad79c1de58`

## macOS x86_64 (Intel)

- DMG URL: `https://downloads.cursor.com/sand/stable/darwin-x64/0.18.0/Grok_Bot_0.18.0_x64.dmg`
- DMG SHA-256: `acb0c8ae9dc71dc1326ba70307f8ea104a3acb177792a58a5f3b5e2bd3c0f965`
- DMG size: 165469316 bytes
- Main executable SHA-256: `cafc0729eb84e1b10a13acc625d3095c11180f4f4bac99ae4c9fd9c7a783a467`
- Signature-excluded Mach-O hash: `12b5e2e5806e1741ce0c58634a9e856678075f332493af3bc85ddac871a9869d`
- Mach-O CPU type: `CPU_TYPE_X86_64` (thin)
- Original `app.asar` SHA-256: `6fe7eb6929f8b2474d76773eeb6aed873a364ec3c4be762fac82b4d33b26af54`

The Intel artifact carries an `_x64` filename suffix; the arm64 artifact is
unsuffixed. Both were verified as Developer ID signed by Anysphere Incorporated
(Team ID `DCNK4UB866`) and notarized.

The Intel DMG SHA-256 above was independently corroborated against the
`grok-bot` Homebrew cask at `Homebrew/homebrew-cask@194f6f585751`
(`Casks/g/grok-bot.rb`, commit "grok-bot 0.18.0", 2026-08-13), which pins
per-architecture digests for 0.18.0 and records the same Intel digest. That
revision matters: casks are updated in place, and the cask at `HEAD` today is
version 0.24.0 with entirely different digests. The pinned cask's arm64 digest
matches the artifact preserved in this repository byte for byte, which is what
makes its Intel digest corroboration rather than a second guess.

### Reproducing the signature and notarization claims

Every identity claim in this file is re-derivable with stock macOS tools. The
transcripts below were produced on macOS 15.7.4. Substitute your own path to the
artifact; for arm64 use the preserved copy under
`research-archives/original/0.18.0/macos-arm64/`, and for x64 use the copy
bootstrap caches at `.cache/downloads/darwin-x64/`.

#### 1. Artifact digest and size

```sh
shasum -a 256 Grok_Bot_0.18.0_x64.dmg
stat -f%z  Grok_Bot_0.18.0_x64.dmg
```

Expected: the `DMG SHA-256` and `DMG size` recorded above for that architecture.

#### 2. Notarization, checked on the DMG itself

```sh
spctl -a -t install -vv Grok_Bot_0.18.0_x64.dmg
```

```text
Grok_Bot_0.18.0_x64.dmg: accepted
source=Notarized Developer ID
origin=Developer ID Application: Anysphere Incorporated (DCNK4UB866)
```

The arm64 artifact produces the identical three lines apart from the filename.

#### 3. Mount, then verify the application bundle

```sh
mkdir -p /tmp/sandmnt
hdiutil attach -readonly -nobrowse -mountpoint /tmp/sandmnt Grok_Bot_0.18.0_x64.dmg
codesign --verify --deep --strict --verbose=2 "/tmp/sandmnt/Grok Bot.app"
```

The verbose form prints one `--prepared`/`--validated` pair per nested bundle and
finishes with:

```text
/tmp/sandmnt/Grok Bot.app: valid on disk
/tmp/sandmnt/Grok Bot.app: satisfies its Designated Requirement
```

#### 4. Signing identity and Mach-O format

```sh
codesign -dvvv "/tmp/sandmnt/Grok Bot.app"
```

x86_64 (Intel):

```text
Identifier=com.anysphere.sand
Format=app bundle with Mach-O thin (x86_64)
Authority=Developer ID Application: Anysphere Incorporated (DCNK4UB866)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
TeamIdentifier=DCNK4UB866
```

arm64 (Apple silicon):

```text
Identifier=com.anysphere.sand
Format=app bundle with Mach-O thin (arm64)
Authority=Developer ID Application: Anysphere Incorporated (DCNK4UB866)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
TeamIdentifier=DCNK4UB866
```

`codesign` also prints a `Timestamp=` line (Aug 2026 for both artifacts). It is
rendered in the reader's local time zone, so its exact text is not a stable
expectation and is omitted here.

#### 5. Gatekeeper assessment of the application

```sh
spctl -a -t exec -vv "/tmp/sandmnt/Grok Bot.app"
```

```text
/tmp/sandmnt/Grok Bot.app: accepted
source=Notarized Developer ID
origin=Developer ID Application: Anysphere Incorporated (DCNK4UB866)
```

#### 6. Thin Mach-O slice, and the two recorded component hashes

```sh
lipo -info      "/tmp/sandmnt/Grok Bot.app/Contents/MacOS/Grok Bot"
shasum -a 256   "/tmp/sandmnt/Grok Bot.app/Contents/MacOS/Grok Bot" \
                "/tmp/sandmnt/Grok Bot.app/Contents/Resources/app.asar"
```

x86_64 (Intel):

```text
Non-fat file: …/Contents/MacOS/Grok Bot is architecture: x86_64
cafc0729eb84e1b10a13acc625d3095c11180f4f4bac99ae4c9fd9c7a783a467  …/Contents/MacOS/Grok Bot
6fe7eb6929f8b2474d76773eeb6aed873a364ec3c4be762fac82b4d33b26af54  …/Contents/Resources/app.asar
```

arm64 (Apple silicon):

```text
Non-fat file: …/Contents/MacOS/Grok Bot is architecture: arm64
7fcdbad6228f0b7b90078c9f81968d9246c7f904e62cc5f2bce96dc504e3383e  …/Contents/MacOS/Grok Bot
6665408168466f9cacc6087e917890c17f59d2e2e9c2404a5c4a59ad79c1de58  …/Contents/Resources/app.asar
```

These are the `Main executable SHA-256` and `Original app.asar SHA-256` values
recorded at the top of this file, and `lipo` confirms the recorded
`Mach-O CPU type` for each.

#### 7. Unmount

```sh
hdiutil detach /tmp/sandmnt
```

### Preservation policy

`research-archives/original/0.18.0/artifacts.json` records all three 0.18.0
artifacts, each with an explicit `preserved` flag. The macOS arm64 DMG and the
Windows x64 installer are preserved in Git LFS. The macOS x64 DMG is recorded as
`preserved: false`: its size, SHA-256 and source URL are committed, but the
installer itself is not redistributed, so an Intel bootstrap downloads it and
verifies it against the recorded checksum.

`tests/research-archives.test.mjs` hashes every preserved artifact on each run,
requires a non-preserved artifact to be genuinely absent, and ties the manifest's
recorded checksum, size and URL to the descriptors in
`scripts/lib/mac-targets.mjs`, so the two cannot drift apart.

### Download path note

Earlier revisions of this file recorded these artifacts under a
`downloads.cursor.com/grokbot/...` prefix. That prefix is no longer served for
any architecture or version; upstream now publishes under `sand/...`. Because
the storage bucket denies anonymous listing, absent objects answer `403`
rather than `404`, so a failed request there is not by itself evidence that a
build never existed. The URLs recorded above were re-verified by downloading
each artifact in full and confirming its SHA-256.

## Relationship between the two architectures

Reproduce the inventory, the renderer result and the differing-file list in this
section with the command below. The residue categorization, the `lipo` analysis and
the toolchain observation further down are hand measurements against the two
mounted artifacts, not outputs of this command.

```
npm run arch:compare
```

This needs both artifacts present. The arm64 DMG is preserved in the repository via
Git LFS, but the x64 DMG is deliberately not redistributed (`preserved: false` in
`research-archives/original/0.18.0/artifacts.json`), and `assertNativeBuildHost`
refuses to bootstrap an x64 runtime on an arm64 host. On Apple silicon, download the
x64 DMG into `.cache/downloads/darwin-x64/` first; the command names the exact path
it expects and fails loudly rather than silently skipping the comparison.

`scripts/compare-mac-architectures.mjs` mounts or reads both artifacts, rebuilds
a per-file inventory of each `app.asar` — hashing packed entries from the archive
body and unpacked entries from `app.asar.unpacked/` — and exits non-zero if the
renderer is not byte-identical. It refuses to report on any shared entry for which
either side lacks a hash of real bytes, so a file it could not open can never be
counted as identical, and a short read is refused rather than hashed as zero fill.
`hashedSharedFileCount` is incremented by the diff loop itself, one per pair of real
hashes actually compared, rather than restated from the shared total. Because the
loop refuses an entry that lacks a hash of real bytes instead of skipping it, the
two counts are equal in any report the tool emits; a run that could not compare
something raises rather than quietly reporting reduced coverage. `pinnedAppAsar`
records whether each side's `app.asar` matches the pinned upstream digest, and the
tool exits non-zero rather than report a cross-architecture result when it does not.
That digest covers the archive only: entries the header marks `unpacked` are read
from the `app.asar.unpacked/` sibling, which it does not cover, so `resolvedFrom`
records whether each side came whole out of the pinned DMG or from a path the caller
supplied, and the tool says so on stderr when a side did not. The renderer verdict
also fails on any `dist/renderer/**` path present on one side only, so two renderers
that share few filenames cannot pass on their intersection. No renderer entry is
unpacked, so the renderer result is measured entirely from archive bytes.

Measured (681 arm64 entries = 145 packed + 536 unpacked; 679 x64 entries =
145 packed + 534 unpacked; 676 shared paths, all 676 byte-compared):

- The two `app.asar` archives are **not** byte-identical.
- The renderer **is** byte-identical: all 131 `dist/renderer/**` files match
  exactly, so renderer provenance is shared across architectures rather than
  weakened for either. No renderer entry is unpacked, so this is measured
  directly from archive bytes.
- 8 entries exist on one side only, all native or native-packaging related:
  `@anysphere/tree-chunk-napi` (`.darwin-arm64.node` vs `.darwin-x64.node`),
  `tree-sitter-bash` (`prebuilds/darwin-arm64` vs `prebuilds/darwin-x64`), and
  `whichlang-node`, which arm64 ships as a separate
  `whichlang-node-darwin-arm64/` package (binary plus `README.md` and
  `package.json`) and x64 ships as the binary alone inside `whichlang-node/`.
- 40 shared paths differ in bytes. `onlyBuildPathDifferences` is `false`, and the
  40 divide as follows:
  - **4 are genuinely architectural.** Three native modules are per-architecture
    Mach-O bundles (`better-sqlite3`, `cursor-proclist`, and `tree-sitter`'s
    `tree_sitter_runtime_binding.node`), and `dist/deps/runtime-deps-manifest.json`
    declares `"arch"` and lists the per-architecture native filenames.
  - **6 packed JavaScript bundles differ only by CI build path.** Each embeds
    Buildkite job paths (`buildkite-job-<uuid>/sand-release-build-<uuid>.<suffix>`)
    that differ per build; after normalizing only that pattern all six hash
    identically, reported per record as `identicalAfterNormalizingBuildPaths`.
  - **28 are build residue** shipped inside `dist/deps/**` (`build/Makefile`,
    `build/config.gypi`, `build/Release/.deps/**/*.o.d`, and npm `.bin` shims).
    **None is architecturally meaningful**: the Intel artifact's residue still records
    `"target_arch": "arm64"`, so it is stale metadata carried into the Intel build
    rather than an Intel/arm64 difference. Of the 28, `npm run arch:compare` itself
    shows **13** identical once the Buildkite job path is normalized
    (`identicalAfterNormalizingBuildPaths: true`); a further **2** become identical
    once the CI pnpm store name is normalized too, which that pattern does not cover.
    The remaining **13 differ for a reason that is not a path**: the two release
    builds used different Node toolchains, and `build/config.gypi` also records a
    different `protobufjs` override pin (`7.5.3` against `7.6.1`). Those last two
    points come from diffing the mounted artifacts by hand, not from
    `npm run arch:compare`. All 28 are build-time residue, not loadable code.
  - **2 are `dist/native/**` executables**, and their difference is *not*
    architectural — see below.

`dist/native/sand-op-launcher` and `dist/native/sand-webauthn-signer` are
already universal (`x86_64 arm64`) in both artifacts. They differ in bytes between
the two release artifacts, but not in machine code: thinning each slice with `lipo`
and comparing shows `sand-op-launcher` has zero differing bytes before its
`LC_CODE_SIGNATURE` in either slice (only the signature blob differs), and
`sand-webauthn-signer` differs only in its 16-byte `LC_UUID` and in embedded Rust
panic-path strings containing per-build Buildkite paths. Same code, two CI runs,
two signings.

Because `@anysphere/tree-chunk-napi` and `whichlang-node` are proprietary
prebuilt binaries with no buildable source in this repository, an Intel package
cannot be synthesized from the arm64 artifact: the authentic Intel release is a
hard prerequisite for Intel support.

The repository preserves the original macOS arm64 artifact and the matching
Windows x64 installer through Git LFS. The Windows artifact identity is:

- Installer URL: `https://downloads.cursor.com/sand/stable/win32-x64/0.18.0/Grok_Bot_0.18.0_Setup.exe`
  (re-verified by downloading the artifact in full and confirming its SHA-256; the
  original `grokbot/` prefix now returns 403 for this object, as it does for every
  architecture and version)
- Installer SHA-256: `464079a15ef5fa8b61ccea8fffcc78f63cfcf6df65fb0ad5e725d8b95f7e437e`
- Preservation manifest: `research-archives/original/0.18.0/artifacts.json`

The original application was Developer ID signed and notarized by Anysphere Incorporated. Reconstructed builds are intentionally given a different bundle ID and only ad-hoc signed; they do not retain or claim the upstream signature.

The shipped renderer contained optimized production bundles, not the authored
frontend source or source maps. The readable `frontend/` tree is therefore a
partial evidence-backed reconstruction, while packaged builds retain the pinned
renderer and apply only a narrow, hash-recorded settings transform.

No upstream source-code license is implied. Do not present reconstructed
material as original source or an official build, and complete an independent
rights review before public redistribution.

## Evidence-only reconstruction rule

The immutable release is the product specification. Recovered source may express
only behavior supported by at least one inspectable artifact anchor: emitted code
or source-path markers, extracted capsules/source maps, shipped strings/assets/CSS,
renderer DOM signatures, IPC/RPC contracts, or repeatable observation of the
shipped runtime.

This rule is especially strict for the renderer. Do not invent or redesign a
screen, route, control, label, selector, state, or interaction to fill an evidence
gap. A clean abstraction or test seam is acceptable only when it preserves
artifact-derived semantics and does not add product behavior. When evidence is
incomplete, record the uncertainty and leave the feature unmapped or
evidence-only instead of guessing.

Every UI-facing recovery must identify its artifact anchor in its evidence
catalog, focused test, or coverage note. Passing typecheck/build alone is not
proof of provenance; speculative behavior is a release-blocking defect.
