#!/usr/bin/env node
// Static permission / privacy security audit for the built extension in dist/.
//
// Hard-fails (non-zero exit) on any of:
//   - <all_urls> or any non-douban.com / non-HTTPS host permission or URL pattern
//   - cookies permission or direct cookie access APIs
//   - eval / new Function (dynamic code execution)
//   - non-GET requests or Douban write endpoints / CSRF write tokens
//   - missing or broken extension files / non-local module imports
//
// Zero external dependencies; only Node.js built-ins.

import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = join(ROOT, "dist");
const MANIFEST_PATH = join(DIST_DIR, "manifest.json");

const ALLOWED_PERMISSIONS = new Set(["storage", "downloads"]);
const ALLOWED_TOP_LEVEL = new Set(["manifest.json", "app.html", "src", "icons", "_locales"]);
const DOUBAN_HOST_RE = /^(?:\*\.)?douban\.com$/i;
const DOUBAN_HOST_PATTERN_RE = /^https:\/\/(?:douban\.com|(?:[a-z0-9*-]+\.)+douban\.com)(?:\/.*)?$/i;

const SOURCE_EXTENSIONS = new Set([".mjs", ".js", ".cjs", ".html", ".css", ".json", ".txt", ".svg"]);
const IGNORED_NAMES = new Set([".DS_Store", "__MACOSX", "Thumbs.db"]);

const findings = [];

function fail(file, message) {
  findings.push({ file: toPosix(relative(ROOT, file)) || "dist/", message });
}

function toPosix(path) {
  return path.split(sep).join("/");
}

function isDoubanHost(hostname) {
  return DOUBAN_HOST_RE.test(hostname) || /(?:^|\.)douban\.com$/i.test(hostname);
}

function isDoubanUrl(value, { allowWildcard = true } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "wss:") return false;
  const host = url.hostname;
  if (allowWildcard && host.startsWith("*.")) {
    return isDoubanHost(host.slice(2));
  }
  return isDoubanHost(host);
}

function checkHostPattern(pattern, location) {
  if (typeof pattern !== "string") {
    fail(MANIFEST_PATH, `${location}: host pattern must be a string`);
    return;
  }
  if (/<all_urls>/i.test(pattern)) {
    fail(MANIFEST_PATH, `${location}: forbidden <all_urls> host permission`);
    return;
  }
  if (!DOUBAN_HOST_PATTERN_RE.test(pattern)) {
    fail(
      MANIFEST_PATH,
      `${location}: forbidden host pattern "${pattern}" (only HTTPS douban.com host patterns are allowed)`,
    );
  }
}

const HOST_PATTERN_KEYS = new Set([
  "host_permissions",
  "optional_host_permissions",
  "matches",
  "exclude_matches",
]);

function auditManifestObject(value, path) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => auditManifestObject(item, `${path}[${index}]`));
    return;
  }
  if (value === null || typeof value !== "object") {
    if (typeof value === "string") {
      if (/<all_urls>/i.test(value)) {
        fail(MANIFEST_PATH, `${path}: forbidden <all_urls>`);
      }
      if (value.includes("://") || value.startsWith("*.")) {
        // Any URL-like string in the manifest must stay on douban HTTPS.
        if (!DOUBAN_HOST_PATTERN_RE.test(value)) {
          fail(MANIFEST_PATH, `${path}: forbidden non-douban / non-HTTPS pattern "${value}"`);
        }
      }
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (key === "permissions" || key === "optional_permissions") {
      if (!Array.isArray(child)) {
        fail(MANIFEST_PATH, `${childPath}: must be an array`);
      } else {
        for (const permission of child) {
          if (typeof permission === "string" && permission.toLowerCase() === "cookies") {
            fail(MANIFEST_PATH, `${childPath}: forbidden "cookies" permission`);
          } else if (!ALLOWED_PERMISSIONS.has(permission)) {
            fail(
              MANIFEST_PATH,
              `${childPath}: unexpected permission "${String(permission)}" (allowlist: ${[...ALLOWED_PERMISSIONS].join(", ")})`,
            );
          }
        }
      }
      continue;
    }
    if (HOST_PATTERN_KEYS.has(key) && Array.isArray(child)) {
      child.forEach((pattern, index) => checkHostPattern(pattern, `${childPath}[${index}]`));
    }
    auditManifestObject(child, childPath);
  }
}

async function auditManifest(distDir) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  } catch (error) {
    fail(MANIFEST_PATH, `missing or invalid JSON manifest (${error.message})`);
    return null;
  }
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    fail(MANIFEST_PATH, "manifest must be a JSON object");
    return null;
  }
  if (manifest.manifest_version !== 3) {
    fail(MANIFEST_PATH, `manifest_version must be 3 (got ${String(manifest.manifest_version)})`);
  }

  if (!Array.isArray(manifest.host_permissions) || manifest.host_permissions.length === 0) {
    fail(MANIFEST_PATH, "host_permissions must be a non-empty douban-only array");
  }
  auditManifestObject(manifest, "");

  // Surface-injection and external messaging keys are absent by design.
  for (const key of ["content_scripts", "web_accessible_resources", "externally_connectable"]) {
    const value = manifest[key];
    const isEmpty = value === undefined || value === null ||
      (typeof value === "object" && Object.keys(value).length === 0);
    if (!isEmpty) {
      fail(MANIFEST_PATH, `unexpected "${key}" declaration (extension must not inject pages or expose resources)`);
    }
  }

  // Every relative file reference in the manifest must exist inside dist/.
  const references = new Set();
  const addRef = (value) => {
    if (typeof value === "string" && value && !value.includes("*")) {
      references.add(value.replace(/^\.?\//, ""));
    }
  };
  addRef(manifest.background?.service_worker);
  addRef(manifest.action?.default_popup);
  if (typeof manifest.action?.default_icon === "string") {
    addRef(manifest.action.default_icon);
  } else if (manifest.action?.default_icon && typeof manifest.action.default_icon === "object") {
    for (const icon of Object.values(manifest.action.default_icon)) addRef(icon);
  }
  addRef(manifest.options_page);
  addRef(manifest.options_ui?.page);
  addRef(manifest.devtools_page);
  addRef(manifest.side_panel?.default_path);
  for (const icon of Object.values(manifest.icons ?? {})) addRef(icon);
  for (const script of manifest.content_scripts ?? []) {
    for (const file of [...(script.js ?? []), ...(script.css ?? [])]) addRef(file);
  }
  for (const ref of references) {
    const target = resolve(distDir, ref);
    if (!target.startsWith(distDir + sep)) {
      fail(MANIFEST_PATH, `manifest reference escapes dist/: ${ref}`);
      continue;
    }
    const info = await stat(target).catch(() => null);
    if (!info?.isFile()) fail(MANIFEST_PATH, `manifest references missing file: ${ref}`);
  }
  return manifest;
}

function auditSourceText(file, text) {
  // Unescape common regex/string escape forms so obfuscated URLs are still seen.
  const normalized = text.replace(/\\\//g, "/").replace(/\\\./g, ".");

  if (/<all_urls>/i.test(text)) {
    fail(file, "forbidden <all_urls> in source");
  }

  // Dynamic code execution.
  if (/(?:^|[^A-Za-z0-9_$])eval\s*\(/i.test(text)) {
    fail(file, "forbidden eval() call");
  }
  if (/\bnew\s+Function\s*\(/i.test(text) || /\bFunction\s*\(\s*["'`]/i.test(text)) {
    fail(file, "forbidden new Function() / Function constructor");
  }
  if (/\b(?:setTimeout|setInterval)\s*\(\s*["'`]/i.test(text)) {
    fail(file, "forbidden string-code timer callback");
  }

  // Cookie / credential access (ambient session cookies are never read or set).
  if (/\b(?:chrome|browser)\.cookies\b/i.test(text)) {
    fail(file, "forbidden chrome.cookies / browser.cookies API usage");
  }
  if (/\bdocument\.cookie\b/i.test(text)) {
    fail(file, "forbidden document.cookie access");
  }
  if (/["']Cookie["']\s*:|\bcookie\s*:\s*["'`]/i.test(text)) {
    fail(file, "forbidden manual Cookie request header");
  }

  // Read-only HTTP contract: GET only, no write endpoints or CSRF tokens.
  for (const match of text.matchAll(/\bmethod\s*:\s*["'`]([^"'`]+)["'`]/gi)) {
    if (match[1].trim().toUpperCase() !== "GET") {
      fail(file, `forbidden non-GET HTTP method "${match[1]}"`);
    }
  }
  for (const match of text.matchAll(/\.open\s*\(\s*["'`]([^"'`]+)["'`]/gi)) {
    if (match[1].trim().toUpperCase() !== "GET") {
      fail(file, `forbidden non-GET XMLHttpRequest method "${match[1]}"`);
    }
  }
  if (/\b(?:navigator\.)?sendBeacon\s*\(/i.test(text)) {
    fail(file, "forbidden navigator.sendBeacon()");
  }
  if (/\bnew\s+FormData\s*\(/i.test(text)) {
    fail(file, "forbidden FormData (write payload)");
  }
  const WRITE_ENDPOINT_PATTERNS = [
    { re: /\/j\/[a-z0-9_/-]*/i, label: "Douban /j/ write endpoint" },
    { re: /\/subject\/\d+\/(?:collect|wish|do|rate|comment|review|tag|interest|modify|delete)\b/i, label: "Douban subject write endpoint" },
    { re: /\/people\/[^/'"\s`)]+\/(?:collect|wish|do|rate|comment|review|follow|block|ignore)\b/i, label: "Douban people write endpoint" },
    { re: /[?&](?:action|op|cmd)\s*=\s*(?:collect|wish|do|rate|add|delete|remove|update|submit|post|create|follow)\b/i, label: "Douban write action parameter" },
    { re: /[?&]ck\s*=/i, label: "Douban write CSRF token parameter" },
  ];
  for (const { re, label } of WRITE_ENDPOINT_PATTERNS) {
    if (re.test(normalized)) fail(file, `forbidden ${label}`);
  }

  // External URL literals (including escaped regex/string forms).
  const URL_LITERAL_RE = /\b(?:https?|wss?|ftps?):\/\/[^\s"'`<>\\)\]}]+/gi;
  for (const match of normalized.matchAll(URL_LITERAL_RE)) {
    const raw = match[0];
    if (raw.includes("${")) continue; // template with dynamic host, checked by guarded fetch
    const schemeEnd = raw.indexOf("://") + 3;
    const authority = raw.slice(schemeEnd).split(/[/?#]/)[0];
    // Truncated host prefix (e.g. startsWith("https://book.")) has no full host.
    if (authority.endsWith(".")) continue;
    // Regex alternation / wildcard host fragments (e.g. https://(?:movie|book).douban.com/...).
    if (/[()[\]{}|$?*]/.test(authority.replace(/^\*\./, ""))) {
      // Read past regex alternation / closing parenthesis to see the real host.
      const ahead = normalized.slice(match.index, match.index + 120);
      if (!/\.douban\.com(?:\/|[^\w.]|$)/i.test(ahead)) {
        fail(file, `forbidden external / non-HTTPS request URL "${raw}"`);
      }
      continue;
    }
    if (!isDoubanUrl(raw)) {
      fail(file, `forbidden external / non-HTTPS request URL "${raw}"`);
    }
  }

  // Protocol-relative external URLs in strings or attributes.
  const PROTO_REL_RE = /(?:["'`(=])\/\/([a-z0-9*-]+(?:\.[a-z0-9*-]+)+)(?=[/"'?:#\s)]|$)/gi;
  for (const match of normalized.matchAll(PROTO_REL_RE)) {
    const host = match[1];
    const candidateHost = host.startsWith("*.") ? host.slice(2) : host;
    if (!isDoubanHost(candidateHost)) {
      fail(file, `forbidden protocol-relative external host "//${host}"`);
    }
  }

  // String literals that look like external domains (catches dynamic host construction).
  const STRING_LITERAL_RE = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
  const DOMAIN_RE = /(?<![A-Za-z0-9_$])([a-z0-9*-]+(?:\.[a-z0-9*-]+)*\.(?:com|net|org|io|cn|dev|biz|co|ru|edu|gov|me|app|xyz|top|site|online|cloud))(?=[/:\s"'?)#,]|$)/gi;
  for (const literal of normalized.matchAll(STRING_LITERAL_RE)) {
    for (const domainMatch of literal[0].matchAll(DOMAIN_RE)) {
      const host = domainMatch[1].replace(/^\*\./, "");
      if (!isDoubanHost(host)) {
        fail(file, `forbidden external domain string "${domainMatch[1]}"`);
      }
    }
  }

  // HTML resource attributes must stay local or on douban.com over HTTPS.
  const HTML_REF_RE = /<(?:script|link|img|iframe|source|video|audio|object|embed|a|form)\b[^>]*?\b(?:src|href|action)\s*=\s*["']([^"']+)["']/gi;
  for (const match of normalized.matchAll(HTML_REF_RE)) {
    const ref = match[1].trim();
    if (/^(?:https?:)?\/\//i.test(ref)) {
      const candidate = /^\/\//.test(ref) ? `https:${ref}` : ref;
      if (!isDoubanUrl(candidate)) {
        fail(file, `forbidden external resource reference "${ref}"`);
      }
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(ref) && !/^(?:blob|data):/i.test(ref)) {
      fail(file, `forbidden non-local resource scheme "${ref}"`);
    }
  }
}

/** Static ES module imports must resolve inside dist/ (zero runtime dependencies). */
async function auditImports(file, text) {
  const seenImports = new Set();
  const IMPORT_RE = /\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  for (const match of text.matchAll(IMPORT_RE)) {
    const specifier = match[1];
    if (seenImports.has(specifier)) continue;
    seenImports.add(specifier);
    if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
      fail(file, `forbidden non-local module import "${specifier}"`);
      continue;
    }
    const target = resolve(dirname(file), specifier);
    if (!target.startsWith(DIST_DIR + sep)) {
      fail(file, `module import escapes dist/: "${specifier}"`);
      continue;
    }
    const info = await stat(target).catch(() => null);
    if (!info?.isFile()) fail(file, `unresolved module import "${specifier}"`);
  }
}

async function collectFiles(dir, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      fail(fullPath, "symlink inside dist/ is not allowed");
    } else if (entry.isDirectory()) {
      await collectFiles(fullPath, files);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

async function main() {
  const distInfo = await stat(DIST_DIR).catch(() => null);
  if (!distInfo?.isDirectory()) {
    fail(MANIFEST_PATH, "dist/ does not exist; run `npm run build` first");
    return;
  }

  const topEntries = await readdir(DIST_DIR, { withFileTypes: true });
  for (const entry of topEntries) {
    if (!ALLOWED_TOP_LEVEL.has(entry.name)) {
      fail(join(DIST_DIR, entry.name), "unexpected top-level entry in dist/");
    }
  }
  const appPage = join(DIST_DIR, "app.html");
  if (!(await stat(appPage).catch(() => null))?.isFile()) {
    fail(appPage, "missing app.html in dist/");
  }
  const srcInfo = await stat(join(DIST_DIR, "src")).catch(() => null);
  if (!srcInfo?.isDirectory()) {
    fail(join(DIST_DIR, "src"), "missing src/ in dist/");
  }

  await auditManifest(DIST_DIR);

  const files = (await collectFiles(DIST_DIR)).sort();
  for (const file of files) {
    if (!SOURCE_EXTENSIONS.has(file.slice(file.lastIndexOf(".")).toLowerCase())) continue;
    const text = await readFile(file, "utf8");
    auditSourceText(file, text);
    await auditImports(file, text);
  }

  if (findings.length > 0) {
    console.error("SECURITY AUDIT FAILED:");
    for (const finding of findings) {
      console.error(`  [FAIL] ${finding.file}: ${finding.message}`);
    }
    console.error(`\n${findings.length} violation(s) found.`);
    process.exitCode = 1;
    return;
  }

  console.log(`SECURITY AUDIT PASSED: ${files.length} dist file(s), manifest permissions and all sources verified.`);
}

main().catch((error) => {
  console.error("Security audit crashed:", error?.stack ?? error);
  process.exitCode = 1;
});
