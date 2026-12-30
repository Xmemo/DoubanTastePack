#!/usr/bin/env node
// Zero-dependency packaging script for DoubanTastePack.
//
// Produces:
//   dist/                            clean Chrome "Load unpacked" extension directory
//   release/douban-taste-pack.zip    Chrome Web Store upload package (manifest.json at zip root)
//
// Only Node.js built-in modules are used (node:fs, node:path, node:zlib, node:url).

import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = join(ROOT, "dist");
const RELEASE_DIR = join(ROOT, "release");
const ZIP_PATH = join(RELEASE_DIR, "douban-taste-pack.zip");
const MANIFEST_NAME = "manifest.json";
const APP_PAGE_NAME = "app.html";
const SRC_DIR_NAME = "src";
const ICONS_DIR_NAME = "icons";

const IGNORED_NAMES = new Set([".DS_Store", "__MACOSX", "Thumbs.db"]);

// Fixed DOS timestamp (2024-01-01 00:00:00) keeps the archive reproducible.
const DOS_TIME = 0x0000;
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;
const VERSION_MADE_BY = (3 << 8) | 20; // UNIX, ZIP 2.0
const VERSION_NEEDED = 20;
const UTF8_FLAG = 0x0800;
const EXTERNAL_ATTR_FILE = (0o100644 << 16) >>> 0;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toPosixPath(path) {
  return path.split(sep).join("/");
}

async function collectFiles(dir, baseDir = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath, baseDir)));
    } else if (entry.isFile()) {
      files.push(toPosixPath(relative(baseDir, fullPath)));
    }
  }
  return files;
}

async function copyTree(sourceDir, targetDir) {
  await mkdir(targetDir, { recursive: true });
  const entries = await readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const source = join(sourceDir, entry.name);
    const target = join(targetDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      await copyTree(source, target);
    } else if (entry.isFile()) {
      await copyFile(source, target);
    }
  }
}

async function assertManifestReferences(distDir) {
  const manifestPath = join(distDir, MANIFEST_NAME);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.manifest_version !== 3) {
    throw new Error("manifest.json must declare manifest_version: 3");
  }
  const references = new Set();
  const addIfString = (value) => {
    if (typeof value === "string" && value && !value.includes("*")) {
      references.add(value.replace(/^\.?\//, ""));
    }
  };
  addIfString(manifest.background?.service_worker);
  if (typeof manifest.action?.default_icon === "string") {
    addIfString(manifest.action.default_icon);
  } else if (manifest.action?.default_icon && typeof manifest.action.default_icon === "object") {
    for (const icon of Object.values(manifest.action.default_icon)) addIfString(icon);
  }
  addIfString(manifest.action?.default_popup);
  addIfString(manifest.options_page);
  addIfString(manifest.options_ui?.page);
  addIfString(manifest.devtools_page);
  addIfString(manifest.side_panel?.default_path);
  for (const icon of Object.values(manifest.icons ?? {})) addIfString(icon);
  for (const script of manifest.content_scripts ?? []) {
    for (const file of [...(script.js ?? []), ...(script.css ?? [])]) {
      addIfString(file);
    }
  }
  for (const ref of references) {
    const target = resolve(distDir, ref);
    if (!target.startsWith(distDir + sep)) {
      throw new Error(`Manifest reference escapes dist/: ${ref}`);
    }
    const info = await stat(target).catch(() => null);
    if (!info?.isFile()) {
      throw new Error(`Manifest references missing file: ${ref}`);
    }
  }
  return manifest;
}

/**
 * Build a standard ZIP archive (no directory entries, UTF-8 names, deflate or
 * store per file) entirely with Node built-ins.
 */
function createZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : data;
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(VERSION_NEEDED, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(VERSION_MADE_BY, 4);
    central.writeUInt16LE(VERSION_NEEDED, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(EXTERNAL_ATTR_FILE, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

async function main() {
  // 1. Clean dist/ so stale or private files can never leak into a build.
  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });

  await copyFile(join(ROOT, MANIFEST_NAME), join(DIST_DIR, MANIFEST_NAME));
  await copyFile(join(ROOT, APP_PAGE_NAME), join(DIST_DIR, APP_PAGE_NAME));
  await copyTree(join(ROOT, SRC_DIR_NAME), join(DIST_DIR, SRC_DIR_NAME));
  await copyTree(join(ROOT, ICONS_DIR_NAME), join(DIST_DIR, ICONS_DIR_NAME));

  const manifest = await assertManifestReferences(DIST_DIR);
  const files = (await collectFiles(DIST_DIR)).sort();
  if (!files.includes(MANIFEST_NAME) || !files.includes(APP_PAGE_NAME)) {
    throw new Error("dist/ is missing required extension entry files");
  }

  // 2. Package dist/ into release/douban-taste-pack.zip (manifest.json at root).
  const zipEntries = await Promise.all(
    files.map(async (name) => ({
      name,
      data: await readFile(join(DIST_DIR, name)),
    })),
  );
  const zip = createZip(zipEntries);
  await mkdir(RELEASE_DIR, { recursive: true });
  await rm(ZIP_PATH, { force: true });
  await writeFile(ZIP_PATH, zip);

  console.log(`Build complete: ${manifest.name} v${manifest.version}`);
  console.log(`dist/ (${files.length} files):`);
  for (const name of files) console.log(`  - ${name}`);
  console.log(`ZIP: ${toPosixPath(relative(ROOT, ZIP_PATH))} (${zip.length} bytes)`);
}

main().catch((error) => {
  console.error("Build failed:", error?.message ?? error);
  process.exitCode = 1;
});
