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
(Team ID `DCNK4UB866`) and notarized: `codesign --verify --deep --strict`
succeeds and `spctl -a -t install` reports `source=Notarized Developer ID`.

The Intel DMG SHA-256 above was independently corroborated against the
`grok-bot` Homebrew cask as published for 0.18.0, which records the same digest.
The same cask records the arm64 digest, which matches the artifact preserved in
this repository byte for byte.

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

Reproduce everything in this section with:

```
npm run arch:compare
```

`scripts/compare-mac-architectures.mjs` mounts or reads both artifacts, rebuilds
a complete per-file inventory of each `app.asar`, and exits non-zero if the
renderer is not byte-identical. Measured (681 arm64 entries, 679 x64 entries):

- The two `app.asar` archives are **not** byte-identical.
- The renderer **is** byte-identical: all 131 `dist/renderer/**` files match
  exactly, so renderer provenance is shared across architectures rather than
  weakened for either.
- 8 files differ by architecture, all native or native-packaging related:
  `@anysphere/tree-chunk-napi` (`.darwin-arm64.node` vs `.darwin-x64.node`),
  `tree-sitter-bash` (`prebuilds/darwin-arm64` vs `prebuilds/darwin-x64`), and
  `whichlang-node`, which arm64 ships as a separate
  `whichlang-node-darwin-arm64/` package and x64 ships inside `whichlang-node/`.
- 6 JavaScript bundles differ in bytes but not in meaning. Each embeds
  Buildkite CI job paths (`buildkite-job-<uuid>/sand-release-build-<uuid>.<suffix>`)
  that differ per build. After normalizing only that pattern, all six hash
  identically, which `npm run arch:compare` reports as
  `onlyBuildPathDifferences: true`.

`dist/native/sand-op-launcher` and `dist/native/sand-webauthn-signer` are
already universal (`x86_64 arm64`) in both artifacts.

Because `@anysphere/tree-chunk-napi` and `whichlang-node` are proprietary
prebuilt binaries with no buildable source in this repository, an Intel package
cannot be synthesized from the arm64 artifact: the authentic Intel release is a
hard prerequisite for Intel support.

The repository preserves the original macOS arm64 artifact and the matching
Windows x64 installer through Git LFS. The Windows artifact identity is:

- Installer URL: `https://downloads.cursor.com/grokbot/stable/win32-x64/0.18.0/Grok_Bot_0.18.0_Setup.exe`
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
