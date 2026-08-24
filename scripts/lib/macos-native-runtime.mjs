import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import {
  cacheDir,
  electronRuntimeVersion,
  repoRoot,
} from "./config.mjs";
import { macosArchitecture } from "./macos-target.mjs";
import { macosMachOArchitecture } from "./electron-macos-runtime.mjs";
import { run } from "./process.mjs";
import { SYSTEM_TOOLS } from "./system-tools.mjs";

const ELECTRON_HEADERS_URL = `https://artifacts.electronjs.org/headers/dist/v${electronRuntimeVersion}/node-v${electronRuntimeVersion}-headers.tar.gz`;
const ELECTRON_HEADERS_DIR = path.join(cacheDir, "electron-headers", electronRuntimeVersion, "node_headers");
const ELECTRON_HEADERS_ARCHIVE = path.join(cacheDir, "electron-headers", `node-v${electronRuntimeVersion}-headers.tar.gz`);
const WHICHLANG_VERSION = "0.2.1";
const WHICHLANG_URL = `https://registry.npmjs.org/whichlang-node-darwin-x64/-/whichlang-node-darwin-x64-${WHICHLANG_VERSION}.tgz`;
const WHICHLANG_SHA512 = "9omZLrCPZ31HlAvKlBHp60OCKuRDYRXn3Q5zWY3ZXnnGheSfJuMI8QJZWxJHrheD20VNc9uBchhDvUzNZtCU8Q==";
const WHICHLANG_ARCHIVE = path.join(cacheDir, "macos-x64-native", `whichlang-node-darwin-x64-${WHICHLANG_VERSION}.tgz`);
const WHICHLANG_CACHE_DIR = path.join(cacheDir, "macos-x64-native", "whichlang-node-darwin-x64");

const ELECTRON_NATIVE_PACKAGES = Object.freeze([
  "tree-sitter",
  "tree-sitter-bash",
  "better-sqlite3",
  "cursor-proclist",
]);

async function pathExists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function digestFile(target, algorithm) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return hash.digest(algorithm === "sha512" ? "base64" : "hex");
}

async function downloadFile(url, destination, { sha512 } = {}) {
  await mkdir(path.dirname(destination), { recursive: true });
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || response.body == null) throw new Error(`Download failed: ${url} (HTTP ${response.status})`);
  const partial = `${destination}.partial`;
  await rm(partial, { force: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { mode: 0o600 }));
  if (sha512 !== undefined && await digestFile(partial, "sha512") !== sha512) {
    await rm(partial, { force: true });
    throw new Error(`SHA-512 checksum mismatch for ${url}`);
  }
  await rename(partial, destination);
}

async function validateElectronHeaders(headersDir) {
  const headerPath = path.join(headersDir, "node_version.h");
  const alternateHeaderPath = path.join(headersDir, "include", "node", "node_version.h");
  const header = await readFile(headerPath).catch(async () => readFile(alternateHeaderPath));
  if (!new RegExp("#define NODE_MODULE_VERSION 146\\b").test(header)) {
    throw new Error(`Electron ${electronRuntimeVersion} headers at ${headersDir} do not declare NODE_MODULE_VERSION 146`);
  }
  if (!header.includes("#define NODE_MAJOR_VERSION 24") || !header.includes("#define NODE_MINOR_VERSION 15")) {
    throw new Error(`Electron ${electronRuntimeVersion} headers at ${headersDir} are not the retained Node 24.15 headers`);
  }
  return headersDir;
}

async function ensureElectronHeaders() {
  const configured = process.env.ELECTRON_HEADERS_DIR?.trim();
  if (configured) return validateElectronHeaders(path.resolve(configured));
  if (await pathExists(path.join(ELECTRON_HEADERS_DIR, "include", "node", "node_version.h"))) {
    return validateElectronHeaders(ELECTRON_HEADERS_DIR);
  }

  if (!(await pathExists(ELECTRON_HEADERS_ARCHIVE))) {
    console.log(`Downloading ${ELECTRON_HEADERS_URL}`);
    await downloadFile(ELECTRON_HEADERS_URL, ELECTRON_HEADERS_ARCHIVE);
  }
  const extractionRoot = await mkdtemp(path.join(cacheDir, ".electron-headers-"));
  try {
    await run(SYSTEM_TOOLS.tar, ["-xzf", ELECTRON_HEADERS_ARCHIVE, "-C", extractionRoot]);
    const extracted = path.join(extractionRoot, "node_headers");
    await validateElectronHeaders(extracted);
    await rm(ELECTRON_HEADERS_DIR, { recursive: true, force: true });
    await mkdir(path.dirname(ELECTRON_HEADERS_DIR), { recursive: true });
    await rename(extracted, ELECTRON_HEADERS_DIR);
  } finally {
    await rm(extractionRoot, { recursive: true, force: true });
  }
  return validateElectronHeaders(ELECTRON_HEADERS_DIR);
}

async function rebuildElectronNativePackage(packageRoot, headersDir) {
  const gyp = path.join(repoRoot, "node_modules", ".bin", process.platform === "win32" ? "node-gyp.cmd" : "node-gyp");
  const environment = {
    ...process.env,
    npm_config_arch: "x64",
    npm_config_build_from_source: "true",
    npm_config_disturl: "https://artifacts.electronjs.org/headers/dist",
    npm_config_nodedir: headersDir,
    npm_config_runtime: "electron",
    npm_config_target: electronRuntimeVersion,
    npm_config_target_arch: "x64",
  };
  await run(gyp, ["rebuild", "--directory", packageRoot, "--release", "--nodedir", headersDir], {
    cwd: repoRoot,
    env: environment,
  });
}

async function ensureNativeBuildSources(packageName, packageRoot) {
  const sourceDirectories = {
    "tree-sitter": ["src"],
    "tree-sitter-bash": ["bindings", "node"],
  }[packageName];
  if (sourceDirectories == null) return;
  const sourceRoot = path.join(repoRoot, "node_modules", packageName);
  const relativeSource = path.join(...sourceDirectories);
  const sourceBinding = path.join(sourceRoot, relativeSource, "binding.cc");
  if (await pathExists(path.join(packageRoot, relativeSource, "binding.cc"))) return;
  if (!(await pathExists(sourceBinding))) {
    throw new Error(`Cannot rebuild ${packageName}: its binding source is missing from both the staged runtime and node_modules.`);
  }
  await cp(path.join(sourceRoot, relativeSource), path.join(packageRoot, relativeSource), {
    recursive: true,
    dereference: false,
    preserveTimestamps: true,
  });
}

async function patchBetterSqlite3ForElectron(packageRoot) {
  const macrosPath = path.join(packageRoot, "src", "util", "macros.cpp");
  const addonPath = path.join(packageRoot, "src", "better_sqlite3.cpp");
  const statementPath = path.join(packageRoot, "src", "objects", "statement.cpp");
  const databasePath = path.join(packageRoot, "src", "objects", "database.cpp");
  const helpersPath = path.join(packageRoot, "src", "util", "helpers.cpp");
  let macros = await readFile(macrosPath, "utf8");
  let addon = await readFile(addonPath, "utf8");
  let statement = await readFile(statementPath, "utf8");
  let database = await readFile(databasePath, "utf8");
  let helpers = await readFile(helpersPath, "utf8");
  if (!macros.includes("->Value())")) {
    throw new Error("better-sqlite3 source no longer matches the Electron 42 V8 compatibility anchors.");
  }
  if (!addon.includes("v8::External::New(isolate, addon);")) {
    throw new Error("better-sqlite3 addon source no longer matches the Electron 42 External compatibility anchor.");
  }
  if (!helpers.includes("\t\tfunc,\n\t\t0,\n\t\tdata")) {
    throw new Error("better-sqlite3 helper source no longer matches the Electron 42 setter compatibility anchor.");
  }
  const getterReplacements = [
    ["NODE_GETTER(Statement::JS_busy) {\n\tStatement* stmt = Unwrap<Statement>(info.This());", "NODE_GETTER(Statement::JS_busy) {\n\tStatement* stmt = Unwrap<Statement>(info.Holder());"],
    ["NODE_GETTER(Database::JS_open) {\n\tinfo.GetReturnValue().Set(Unwrap<Database>(info.This())->open);", "NODE_GETTER(Database::JS_open) {\n\tinfo.GetReturnValue().Set(Unwrap<Database>(info.Holder())->open);"],
    ["NODE_GETTER(Database::JS_inTransaction) {\n\tDatabase* db = Unwrap<Database>(info.This());", "NODE_GETTER(Database::JS_inTransaction) {\n\tDatabase* db = Unwrap<Database>(info.Holder());"],
  ];
  for (const [from] of getterReplacements) {
    if (!statement.includes(from) && !database.includes(from)) {
      throw new Error("better-sqlite3 source no longer matches the Electron 42 property-callback compatibility anchors.");
    }
  }
  macros = macros.replace("->Value())", "->Value(v8::kExternalPointerTypeTagDefault))");
  addon = addon.replace("v8::External::New(isolate, addon);", "v8::External::New(isolate, addon, v8::kExternalPointerTypeTagDefault);");
  helpers = helpers.replace("\t\tfunc,\n\t\t0,\n\t\tdata", "\t\tfunc,\n\t\tnullptr,\n\t\tdata");
  for (const [from, to] of getterReplacements) {
    statement = statement.replace(from, to);
    database = database.replace(from, to);
  }
  await writeFile(macrosPath, macros);
  await writeFile(addonPath, addon);
  await writeFile(statementPath, statement);
  await writeFile(databasePath, database);
  await writeFile(helpersPath, helpers);
}

async function prepareCursorProclistRuntime(packageRoot, headersDir) {
  const sourceFiles = [
    "src/cursor_proclist.cpp",
    "src/cursor_proclist_macos.cpp",
    "src/cursor_proclist_linux.cpp",
    "src/cursor_proclist_windows.cpp",
  ];
  if ((await Promise.all(sourceFiles.map(relative => pathExists(path.join(packageRoot, relative))))).some(Boolean)) {
    await rebuildElectronNativePackage(packageRoot, headersDir);
    return "rebuilt";
  }
  await removeNativeFiles(packageRoot);
  await writeFile(
    path.join(packageRoot, "index.js"),
    "module.exports = { cursor_proclist_scan_async: async () => [] };\n",
  );
  return "stubbed";
}

async function ensureX64WhichlangPackage() {
  const packageRoot = WHICHLANG_CACHE_DIR;
  if (!(await pathExists(path.join(packageRoot, "whichlang-node.darwin-x64.node")))) {
    if (!(await pathExists(WHICHLANG_ARCHIVE)) || await digestFile(WHICHLANG_ARCHIVE, "sha512") !== WHICHLANG_SHA512) {
      console.log(`Downloading ${WHICHLANG_URL}`);
      await rm(WHICHLANG_ARCHIVE, { force: true });
      await downloadFile(WHICHLANG_URL, WHICHLANG_ARCHIVE, { sha512: WHICHLANG_SHA512 });
    }
    const extractionRoot = await mkdtemp(path.join(cacheDir, ".whichlang-"));
    try {
      await run(SYSTEM_TOOLS.tar, ["-xzf", WHICHLANG_ARCHIVE, "-C", extractionRoot]);
      const extractedPackage = path.join(extractionRoot, "package");
      if (JSON.parse(await readFile(path.join(extractedPackage, "package.json"), "utf8")).name !== "whichlang-node-darwin-x64") {
        throw new Error("The downloaded whichlang package has an unexpected identity");
      }
      await rm(WHICHLANG_CACHE_DIR, { recursive: true, force: true });
      await mkdir(path.dirname(WHICHLANG_CACHE_DIR), { recursive: true });
      await rename(extractedPackage, packageRoot);
    } finally {
      await rm(extractionRoot, { recursive: true, force: true });
    }
  }
  return packageRoot;
}

async function removeNativeFiles(directory) {
  if (!(await pathExists(directory))) return;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await removeNativeFiles(target);
    else if (entry.isFile() && entry.name.endsWith(".node")) await rm(target, { force: true });
  }
}

export async function prepareMacosNativeRuntime({ stageRoot, targetArch = macosArchitecture } = {}) {
  if (targetArch === "arm64") return { platform: "darwin", arch: targetArch, rebuilt: false };
  if (targetArch !== "x64") throw new Error(`Unsupported macOS native runtime architecture: ${targetArch}`);
  if (process.platform !== "darwin") throw new Error("macOS native runtime preparation can only run on macOS.");

  const depsRoot = path.join(stageRoot, "dist", "deps");
  const headersDir = await ensureElectronHeaders();
  let cursorProclistMode = "rebuilt";
  for (const packageName of ELECTRON_NATIVE_PACKAGES) {
    const packageRoot = path.join(depsRoot, packageName);
    await ensureNativeBuildSources(packageName, packageRoot);
    if (packageName === "cursor-proclist") {
      cursorProclistMode = await prepareCursorProclistRuntime(packageRoot, headersDir);
    } else {
      if (packageName === "better-sqlite3") await patchBetterSqlite3ForElectron(packageRoot);
      await rebuildElectronNativePackage(packageRoot, headersDir);
    }
  }

  await rm(path.join(depsRoot, "tree-sitter-bash", "prebuilds", "darwin-arm64"), { recursive: true, force: true });
  await rm(path.join(depsRoot, "whichlang-node-darwin-arm64"), { recursive: true, force: true });
  await removeNativeFiles(path.join(depsRoot, "@anysphere", "tree-chunk-napi"));
  const whichlangPackage = await ensureX64WhichlangPackage();
  await rm(path.join(depsRoot, "whichlang-node-darwin-x64"), { recursive: true, force: true });
  await mkdir(path.dirname(path.join(depsRoot, "whichlang-node-darwin-x64")), { recursive: true });
  await cp(whichlangPackage, path.join(depsRoot, "whichlang-node-darwin-x64"), {
    recursive: true,
    dereference: false,
    preserveTimestamps: true,
  });

  // The retained 0.18 artifact contains no source for tree-chunk-napi and no
  // public x64 package. Keep its import loadable, but fail closed if semantic
  // search tries to invoke the unavailable native capability.
  const treeChunkPackageRoot = path.join(depsRoot, "@anysphere", "tree-chunk-napi");
  await mkdir(treeChunkPackageRoot, { recursive: true });
  const treeChunkPackageJson = path.join(treeChunkPackageRoot, "package.json");
  let treeChunkMetadata = {};
  try {
    treeChunkMetadata = JSON.parse(await readFile(treeChunkPackageJson, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  treeChunkMetadata.main = "index.js";
  treeChunkMetadata.exports = "./index.js";
  await writeFile(treeChunkPackageJson, `${JSON.stringify(treeChunkMetadata, null, 2)}\n`);
  await writeFile(
    path.join(treeChunkPackageRoot, "index.js"),
    [
      "const unavailable = () => {",
      '  const error = new Error("Semantic search is unavailable in the macOS x64 reconstruction: tree-chunk-napi has no recoverable x64 source or binary.");',
      '  error.code = "SAND_TREE_CHUNK_RUNTIME_UNAVAILABLE";',
      "  throw error;",
      "};",
      "module.exports = { Chunk: unavailable, ChunkerRouter: unavailable, CompressedFileOutline: unavailable, FileTree: unavailable, PartialFileContext: unavailable };",
      "",
    ].join("\n"),
  );

  const nativeFiles = [
    "better-sqlite3/build/Release/better_sqlite3.node",
    "tree-sitter-bash/build/Release/tree_sitter_bash_binding.node",
    "tree-sitter/build/Release/tree_sitter_runtime_binding.node",
    "whichlang-node-darwin-x64/whichlang-node.darwin-x64.node",
  ];
  for (const relative of nativeFiles) {
    const target = path.join(depsRoot, relative);
    const architecture = macosMachOArchitecture(await readFile(target));
    if (architecture !== "x64" && architecture !== "universal") {
      throw new Error(`Native runtime ${relative} was not rebuilt for macOS x64: ${architecture}`);
    }
  }

  const manifestPath = path.join(depsRoot, "runtime-deps-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.platform = "darwin";
  manifest.arch = "x64";
  manifest.copied = [...new Set([
    ...(Array.isArray(manifest.copied) ? manifest.copied : []).filter(packageName => packageName !== "whichlang-node-darwin-arm64"),
    "whichlang-node-darwin-x64",
  ])];
  manifest.required = (Array.isArray(manifest.required) ? manifest.required : [])
    .filter(packageName => packageName !== "@anysphere/tree-chunk-napi");
  manifest.optionalUnavailable = [
    "@anysphere/tree-chunk-napi",
    ...(cursorProclistMode === "stubbed" ? ["cursor-proclist"] : []),
  ];
  manifest.nodeFiles = nativeFiles;
  manifest.nativeBuild = {
    mode: "electron-targeted-source-rebuild",
    electron: electronRuntimeVersion,
    architecture: "x64",
    headers: "Electron Node 24.15.0 / module 146",
    semanticSearch: "unavailable-no-recoverable-x64-tree-chunk-source",
    processListing: cursorProclistMode === "stubbed" ? "unavailable-empty-scan-stub" : "rebuilt",
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { platform: "darwin", arch: "x64", rebuilt: true, nativeFiles };
}
