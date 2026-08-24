# Original release archive

This directory preserves the publicly distributed Grok Bot 0.18.0 installers
used by the reconstruction. The large binaries are tracked with Git LFS.

## Artifacts

| Platform | Architecture | Bytes | SHA-256 | Original URL |
| --- | --- | ---: | --- | --- |
| macOS | arm64 | 155,793,020 | `a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb` | `https://downloads.cursor.com/sand/stable/darwin-arm64/0.18.0/Grok_Bot_0.18.0.dmg` |
| Windows | x64 | 125,825,552 | `464079a15ef5fa8b61ccea8fffcc78f63cfcf6df65fb0ad5e725d8b95f7e437e` | `https://downloads.cursor.com/sand/stable/win32-x64/0.18.0/Grok_Bot_0.18.0_Setup.exe` |
| macOS | x64 | 165,469,316 | `acb0c8ae9dc71dc1326ba70307f8ea104a3acb177792a58a5f3b5e2bd3c0f965` | `https://downloads.cursor.com/sand/stable/darwin-x64/0.18.0/Grok_Bot_0.18.0_x64.dmg` |

The macOS x64 DMG is listed for identity only and is **not** redistributed here
(`preserved: false` in `artifacts.json`); its bytes are absent from the repository.

Each `sand/` URL above was verified by downloading the artifact in full and
confirming its SHA-256 against the digest recorded here. Earlier revisions recorded
a `grokbot/` prefix that upstream no longer serves. Both macOS checksums also match
the independent pin used by the build toolchain (`scripts/lib/mac-targets.mjs`).

## Fetching and verification

```sh
git lfs install
git lfs pull
(cd research-archives/original/0.18.0 && shasum -a 256 -c SHA256SUMS)
```

`artifacts.json` is the machine-readable source, size, and digest inventory.
These files are preservation inputs, not reconstructed build outputs.
