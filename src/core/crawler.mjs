// Sequential, single-concurrency pagination scheduler for Douban "mode=list"
// collection/wish pages. Pure native ES Modules, zero external dependencies.
// Reuses the pure string parser in ./parser.mjs so the same code runs in
// Node.js tests and inside the Chrome MV3 extension.

import {
  ERROR_CODES as PARSER_ERROR_CODES,
  ParserError,
  parseListPage,
} from "./parser.mjs";

export const MIN_DELAY_MS = 1000;
export const DEFAULT_MIN_DELAY_MS = 2000;
export const DEFAULT_MAX_DELAY_MS = 4000;
export const DEFAULT_MAX_MISSING = 5;
export const DEFAULT_MAX_PAGES = 200;

export const CRAWL_ERROR_CODES = Object.freeze({
  UNSUPPORTED_LIST: "UNSUPPORTED_LIST",
  INVALID_INPUT: "INVALID_INPUT",
  INVALID_LIST_URL: "INVALID_LIST_URL",
  REDIRECT_BLOCKED: "REDIRECT_BLOCKED",
  HTTP_BLOCKED: "HTTP_BLOCKED",
  HTTP_ERROR: "HTTP_ERROR",
  LOGIN_REQUIRED: "LOGIN_REQUIRED",
  CAPTCHA_REQUIRED: "CAPTCHA_REQUIRED",
  PAGINATION_LOOP: "PAGINATION_LOOP",
  ABORTED: "ABORTED",
});

export const SUPPORTED_LISTS = Object.freeze({
  "movie-collect": Object.freeze({
    key: "movie-collect",
    media: "movie",
    status: "collect",
    host: "movie.douban.com",
    label: "看过的电影",
  }),
  "movie-wish": Object.freeze({
    key: "movie-wish",
    media: "movie",
    status: "wish",
    host: "movie.douban.com",
    label: "想看的电影",
  }),
  "book-collect": Object.freeze({
    key: "book-collect",
    media: "book",
    status: "collect",
    host: "book.douban.com",
    label: "读过的书",
  }),
  "book-wish": Object.freeze({
    key: "book-wish",
    media: "book",
    status: "wish",
    host: "book.douban.com",
    label: "想读的书",
  }),
});

export const SUPPORTED_LIST_KEYS = Object.freeze(Object.keys(SUPPORTED_LISTS));
export const DEFAULT_LISTS = SUPPORTED_LIST_KEYS;

export class CrawlerError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "CrawlerError";
    this.code = code;
    Object.assign(this, details);
  }
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function toPositiveInt(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.floor(number));
}

function isErrorLike(value) {
  return value instanceof Error || (typeof value === "object" && value !== null);
}

/**
 * Resolve the effective inter-page delay range. The lower bound is hard-locked
 * at MIN_DELAY_MS (1000ms), so even misconfigured callers cannot hammer Douban.
 */
export function resolveDelayRange(options = {}) {
  const explicitRange = Array.isArray(options.delayRangeMs)
    ? options.delayRangeMs
    : undefined;
  const rawMin = firstDefined(
    options.minDelayMs,
    options.delayMs,
    explicitRange?.[0],
    DEFAULT_MIN_DELAY_MS,
  );
  const rawMax = firstDefined(
    options.maxDelayMs,
    options.delayMs,
    explicitRange?.[1],
    DEFAULT_MAX_DELAY_MS,
  );
  const min = Math.max(MIN_DELAY_MS, toPositiveInt(rawMin, DEFAULT_MIN_DELAY_MS));
  const max = Math.max(
    min,
    toPositiveInt(rawMax, Math.max(min, DEFAULT_MAX_DELAY_MS)),
  );
  return { minDelayMs: min, maxDelayMs: max };
}

export function computeDelayMs(range, random = Math.random) {
  const { minDelayMs, maxDelayMs } = resolveDelayRange(range);
  const sample = typeof random === "function" ? random() : 0.5;
  const ratio = Number.isFinite(sample)
    ? Math.min(1, Math.max(0, sample))
    : 0.5;
  return Math.min(
    maxDelayMs,
    minDelayMs + Math.floor(ratio * (maxDelayMs - minDelayMs + 1)),
  );
}

function abortReason(signal) {
  if (signal?.aborted && signal.reason !== undefined && signal.reason !== null) {
    const reason = signal.reason;
    if (reason instanceof Error || (typeof DOMException === "function" && reason instanceof DOMException)) {
      if (!reason.name || reason.name === "Error") {
        try {
          reason.name = "AbortError";
        } catch {
          // Read-only name (e.g. some DOMException implementations); keep reason.
        }
      }
      return reason;
    }
    const error = new Error(String(reason));
    error.name = "AbortError";
    return error;
  }
  const error = new Error("The crawl was aborted.");
  error.name = "AbortError";
  error.code = CRAWL_ERROR_CODES.ABORTED;
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}

function isAbortError(error, signal) {
  if (signal?.aborted) return true;
  return error?.name === "AbortError" || error?.code === CRAWL_ERROR_CODES.ABORTED;
}

function abortPromiseFor(signal) {
  let onAbort;
  const promise = new Promise((_, reject) => {
    onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  return {
    promise,
    cleanup: () => signal.removeEventListener("abort", onAbort),
  };
}

async function raceWithAbort(work, signal) {
  throwIfAborted(signal);
  if (!signal) return work;
  const { promise, cleanup } = abortPromiseFor(signal);
  try {
    return await Promise.race([Promise.resolve(work), promise]);
  } finally {
    cleanup();
  }
}

async function waitBetweenPages(ms, sleepImpl, signal) {
  throwIfAborted(signal);
  // Injectable sleeps may take just `ms` or `(ms, signal)`. Passing the
  // signal when accepted lets real timers cancel; racing guarantees abort
  // works even with a signal-unaware injected sleep.
  const work = Promise.resolve(
    sleepImpl.length >= 2 ? sleepImpl(ms, signal) : sleepImpl(ms),
  );
  await raceWithAbort(work, signal);
  throwIfAborted(signal);
}

export function buildListUrl(listKey, userId, query = {}) {
  const spec = SUPPORTED_LISTS[listKey];
  if (!spec) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.UNSUPPORTED_LIST,
      `Unsupported list: ${String(listKey)}. Only ${SUPPORTED_LIST_KEYS.join(", ")} are supported.`,
      { listKey },
    );
  }
  const safeUser = String(userId ?? "").trim();
  if (!safeUser) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_INPUT,
      `A non-empty userId is required to build the URL for ${listKey}.`,
      { listKey },
    );
  }
  const url = new URL(
    `https://${spec.host}/people/${encodeURIComponent(safeUser)}/${spec.status}`,
  );
  const params = {
    start: 0,
    sort: "time",
    rating: "all",
    filter: "all",
    mode: "list",
    ...query,
  };
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }
  return url.href;
}

function assertUrlMatchesSpec(rawUrl, spec) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_LIST_URL,
      `Invalid start URL for ${spec.key}: ${String(rawUrl)}`,
      { listKey: spec.key, url: String(rawUrl) },
    );
  }
  const expectedPrefix = `/people/`;
  const pathParts = url.pathname.split("/").filter(Boolean);
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== spec.host ||
    pathParts.length !== 3 ||
    pathParts[0] !== "people" ||
    pathParts[2] !== spec.status ||
    !url.pathname.startsWith(expectedPrefix)
  ) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_LIST_URL,
      `Start URL does not match ${spec.key} (expected https://${spec.host}/people/<user>/${spec.status}?...): ${url.href}`,
      { listKey: spec.key, url: url.href },
    );
  }
  return url.href;
}

function normalizeStartLists(listsInput) {
  let entries;
  if (listsInput === undefined || listsInput === null) {
    entries = [...DEFAULT_LISTS];
  } else if (typeof listsInput === "string") {
    entries = [listsInput];
  } else if (Array.isArray(listsInput)) {
    entries = listsInput;
  } else if (typeof listsInput === "object") {
    entries = Object.entries(listsInput)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([key, value]) => (typeof value === "string" ? value : key));
  } else {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_INPUT,
      "lists must be a list key, an array of keys, or an object map.",
    );
  }

  const specs = [];
  for (const entry of entries) {
    const derivedKey =
      entry && typeof entry === "object" && entry.media && entry.status
        ? `${entry.media}-${entry.status}`
        : undefined;
    const key =
      typeof entry === "string" && SUPPORTED_LISTS[entry]
        ? entry
        : entry?.key ?? derivedKey;
    const spec = SUPPORTED_LISTS[key];
    if (!spec) {
      throw new CrawlerError(
        CRAWL_ERROR_CODES.UNSUPPORTED_LIST,
        `Unsupported list: ${String(entry)}. Only ${SUPPORTED_LIST_KEYS.join(", ")} are supported.`,
        { listKey: String(entry) },
      );
    }
    if (!specs.some((existing) => existing.key === spec.key)) specs.push(spec);
  }
  return specs;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildContext(options = {}) {
  if (options === null || typeof options !== "object") {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_INPUT,
      "crawlLists expects an options object.",
    );
  }

  const fetchImpl = firstDefined(
    options.fetch,
    options.fetchFn,
    options.fetchImpl,
    globalThis.fetch,
  );
  const sleepImpl = firstDefined(
    options.sleep,
    options.sleepFn,
    options.sleepImpl,
    defaultSleep,
  );
  if (typeof fetchImpl !== "function") {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_INPUT,
      "A fetch function is required (inject options.fetch or options.fetchFn).",
    );
  }
  if (typeof sleepImpl !== "function") {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_INPUT,
      "A sleep function is required (inject options.sleep or options.sleepFn).",
    );
  }

  const signal = firstDefined(options.signal, options.abortSignal);
  if (signal !== undefined && (typeof signal !== "object" || typeof signal.aborted !== "boolean")) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.INVALID_INPUT,
      "signal must be an AbortSignal.",
    );
  }

  const listSpecs = normalizeStartLists(options.lists);
  const explicitUrls = firstDefined(options.urls, options.startUrls) ?? {};
  const userIds = options.userIds ?? {};
  const profiles = options.profiles ?? {};
  const defaultUserId = firstDefined(options.userId, options.user);

  const startUrls = new Map();
  for (const spec of listSpecs) {
    const explicit = firstDefined(
      explicitUrls[spec.key],
      explicitUrls[`${spec.media}-${spec.status}`],
    );
    if (explicit !== undefined) {
      startUrls.set(spec.key, assertUrlMatchesSpec(explicit, spec));
      continue;
    }
    const userId = firstDefined(
      userIds[spec.key],
      userIds[spec.media],
      profiles[spec.media],
      profiles[spec.key],
      defaultUserId,
    );
    if (userId === undefined || String(userId).trim() === "") {
      throw new CrawlerError(
        CRAWL_ERROR_CODES.INVALID_INPUT,
        `Missing userId or start URL for ${spec.key}.`,
        { listKey: spec.key },
      );
    }
    startUrls.set(spec.key, buildListUrl(spec.key, userId));
  }

  const maxMissing = Math.max(
    0,
    toPositiveInt(
      firstDefined(options.maxMissing, options.maxMissingCount),
      DEFAULT_MAX_MISSING,
    ),
  );
  const maxPages = Math.max(1, toPositiveInt(options.maxPages, DEFAULT_MAX_PAGES));

  return {
    listSpecs,
    startUrls,
    fetchImpl,
    sleepImpl,
    signal,
    delayRange: resolveDelayRange(options),
    maxMissing,
    maxPages,
    random: typeof options.random === "function" ? options.random : Math.random,
    onPage: typeof options.onPage === "function" ? options.onPage : null,
    onListComplete:
      typeof options.onListComplete === "function" ? options.onListComplete : null,
  };
}

function normalizeResponse(rawResponse, url) {
  if (typeof rawResponse === "string") {
    return { status: 200, ok: true, url, text: async () => rawResponse };
  }
  if (rawResponse === null || typeof rawResponse !== "object") {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.HTTP_ERROR,
      `Invalid fetch response for ${url}.`,
      { url },
    );
  }
  if (typeof rawResponse.text !== "function" && typeof rawResponse.body === "string") {
    return {
      ...rawResponse,
      text: async () => rawResponse.body,
    };
  }
  if (typeof rawResponse.text !== "function") {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.HTTP_ERROR,
      `Fetch response for ${url} has no text() method.`,
      { url },
    );
  }
  return rawResponse;
}

function assertNotRedirectedOrBlocked(response, url) {
  const status = toPositiveInt(
    firstDefined(response.status, response.statusCode, 200),
    200,
  );
  const finalUrl =
    typeof response.url === "string" && response.url ? response.url : url;

  if (
    response.redirected === true ||
    response.type === "opaqueredirect" ||
    (status >= 300 && status < 400)
  ) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.REDIRECT_BLOCKED,
      `HTTP ${status || 302} redirect blocked for ${url}; refusing to follow or retry.`,
      { status: status || 302, url, finalUrl },
    );
  }

  let parsedFinalUrl;
  try {
    parsedFinalUrl = new URL(finalUrl);
  } catch {
    parsedFinalUrl = null;
  }
  if (parsedFinalUrl) {
    const host = parsedFinalUrl.hostname.toLowerCase();
    if (host === "sec.douban.com") {
      throw new CrawlerError(
        CRAWL_ERROR_CODES.CAPTCHA_REQUIRED,
        `Security verification host (${host}) reached for ${url}; stopping immediately.`,
        { status, url, finalUrl },
      );
    }
    if (
      host === "accounts.douban.com" ||
      /\/(?:login|passport)\b/i.test(parsedFinalUrl.pathname)
    ) {
      throw new CrawlerError(
        CRAWL_ERROR_CODES.LOGIN_REQUIRED,
        `Login wall (${finalUrl}) reached for ${url}; stopping immediately.`,
        { status, url, finalUrl },
      );
    }
  }

  if (status === 401 || status === 403 || status === 429) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.HTTP_BLOCKED,
      `HTTP ${status} blocked for ${url}; stopping this list without retry.`,
      { status, url, finalUrl },
    );
  }
  if (response.ok === false || status < 200 || status >= 300) {
    throw new CrawlerError(
      CRAWL_ERROR_CODES.HTTP_ERROR,
      `HTTP ${status} error for ${url}; stopping this list without retry.`,
      { status, url, finalUrl },
    );
  }
  return finalUrl;
}

function toCrawlerError(error, url, listKey) {
  if (error instanceof CrawlerError) return error;
  if (error instanceof ParserError) {
    const code =
      error.code === PARSER_ERROR_CODES.LOGIN_REQUIRED
        ? CRAWL_ERROR_CODES.LOGIN_REQUIRED
        : error.code === PARSER_ERROR_CODES.CAPTCHA_REQUIRED
          ? CRAWL_ERROR_CODES.CAPTCHA_REQUIRED
          : error.code;
    return new CrawlerError(code, error.message, {
      url,
      listKey,
      cause: error,
    });
  }
  return new CrawlerError(
    CRAWL_ERROR_CODES.HTTP_ERROR,
    error?.message ?? String(error),
    { url, listKey, cause: error },
  );
}

function appendUniqueItems(items, incoming) {
  const seen = new Set(items.map((item) => item.link));
  for (const item of incoming) {
    if (seen.has(item.link)) continue;
    seen.add(item.link);
    items.push(item);
  }
}

function createListResult(spec, url) {
  return {
    key: spec.key,
    media: spec.media,
    status: spec.status,
    url,
    items: [],
    expectedCount: null,
    expected_count: null,
    parsedCount: 0,
    parsed_count: 0,
    missingCount: 0,
    missing_count: 0,
    complete: false,
    aborted: false,
    warnings: [],
    error: null,
    errorCode: null,
    errorStatus: null,
    pages: 0,
  };
}

function finalizeListResult(result, maxMissing, extraWarning) {
  if (extraWarning) result.warnings.push(extraWarning);
  result.expected_count = result.expectedCount;
  result.parsed_count = result.items.length;
  result.parsedCount = result.parsed_count;

  const expected = result.expectedCount;
  const shortfall = expected === null ? 0 : expected - result.parsed_count;
  result.missing_count = Math.max(0, shortfall);
  result.missingCount = result.missing_count;

  if (result.error) {
    result.errorCode = result.error.code;
    result.errorStatus = result.error.status ?? null;
  }

  if (expected === null) {
    result.warnings.push(
      "Expected count unavailable; completion inferred from the end of pagination.",
    );
  } else if (shortfall > 0) {
    const tolerance =
      shortfall <= maxMissing
        ? `within maxMissing=${maxMissing}`
        : `exceeds maxMissing=${maxMissing}`;
    result.warnings.push(
      `Missing ${shortfall} of ${expected} expected items (${tolerance}); saved ${result.parsed_count} items with complete=false.`,
    );
  } else if (shortfall < 0) {
    result.warnings.push(
      `Parsed ${result.parsed_count} items, more than expected ${expected}; marked complete=false.`,
    );
  }

  result.complete = !result.error && !result.aborted && shortfall === 0;
  return result;
}

async function runList(spec, ctx, result) {
  let currentUrl = ctx.startUrls.get(spec.key);
  const visited = new Set();

  try {
    while (true) {
      throwIfAborted(ctx.signal);
      if (visited.has(currentUrl)) {
        result.error = new CrawlerError(
          CRAWL_ERROR_CODES.PAGINATION_LOOP,
          `Pagination loop detected at ${currentUrl}; stopped.`,
          { url: currentUrl, listKey: spec.key },
        );
        break;
      }
      if (visited.size >= ctx.maxPages) {
        result.error = new CrawlerError(
          CRAWL_ERROR_CODES.PAGINATION_LOOP,
          `Reached maxPages=${ctx.maxPages} for ${spec.key}; stopped to avoid an endless crawl.`,
          { url: currentUrl, listKey: spec.key },
        );
        break;
      }
      visited.add(currentUrl);

      const response = await raceWithAbort(
        ctx.fetchImpl(currentUrl, { signal: ctx.signal }),
        ctx.signal,
      );
      throwIfAborted(ctx.signal);
      const normalized = normalizeResponse(response, currentUrl);
      const finalUrl = assertNotRedirectedOrBlocked(normalized, currentUrl);
      const html = await normalized.text();
      throwIfAborted(ctx.signal);

      const parsed = parseListPage(html, finalUrl);
      result.pages += 1;
      if (result.expectedCount === null && parsed.expectedCount !== null) {
        result.expectedCount = parsed.expectedCount;
      }
      appendUniqueItems(result.items, parsed.items);

      if (ctx.onPage) {
        ctx.onPage({
          listKey: spec.key,
          page: result.pages,
          url: currentUrl,
          items: result.items,
          nextPageUrl: parsed.nextPageUrl,
        });
      }

      const nextUrl = parsed.nextPageUrl;
      if (!nextUrl) break;
      if (nextUrl === currentUrl || visited.has(nextUrl)) {
        result.error = new CrawlerError(
          CRAWL_ERROR_CODES.PAGINATION_LOOP,
          `Next page link loops back to ${nextUrl}; stopped.`,
          { url: nextUrl, listKey: spec.key },
        );
        break;
      }

      const delayMs = computeDelayMs(ctx.delayRange, ctx.random);
      await waitBetweenPages(delayMs, ctx.sleepImpl, ctx.signal);
      currentUrl = nextUrl;
    }
  } catch (error) {
    if (isAbortError(error, ctx.signal)) {
      throw error;
    }
    result.error = toCrawlerError(error, currentUrl, spec.key);
    result.errorCode = result.error.code;
    result.errorStatus = result.error.status ?? null;
    result.warnings.push(`Stopped ${spec.key}: ${result.error.message}`);
  }

  finalizeListResult(result, ctx.maxMissing);
  if (ctx.onListComplete) ctx.onListComplete(result);
  return result;
}

function createOverallResult(ctx) {
  const lists = [];
  const byKey = {};
  for (const spec of ctx.listSpecs) {
    const result = createListResult(spec, ctx.startUrls.get(spec.key));
    lists.push(result);
    byKey[spec.key] = result;
    // Non-enumerable aliases keep JSON/array iteration clean while allowing
    // both result.lists[index] and result.lists["movie-collect"] lookups.
    Object.defineProperty(lists, spec.key, {
      value: result,
      enumerable: false,
      configurable: true,
    });
  }
  return {
    lists,
    results: lists,
    byKey,
    complete: false,
    warnings: [],
  };
}

/**
 * Crawl the requested Douban lists strictly one page at a time.
 *
 * Supported list keys: "movie-collect", "movie-wish", "book-collect",
 * "book-wish". `options.fetch` / `options.fetchFn` and `options.sleep` /
 * `options.sleepFn` are injectable for offline tests; `options.signal` is an
 * AbortSignal. Inter-page delays default to a random 2000-4000ms, with the
 * lower bound hard-locked at 1000ms. Blocking responses (302 redirect,
 * 401/403/429, login or captcha page) immediately stop only the current list
 * with no retries; other lists continue. A shortfall of 1..maxMissing items
 * (default 5) on the last page keeps the collected items and reports
 * complete: false with missing_count and warnings.
 */
export async function crawlLists(options = {}) {
  const ctx = buildContext(options);
  const overall = createOverallResult(ctx);
  let activeResult = null;

  try {
    throwIfAborted(ctx.signal);
    for (const spec of ctx.listSpecs) {
      activeResult = overall.byKey[spec.key];
      await runList(spec, ctx, activeResult);
      activeResult = null;
    }
  } catch (error) {
    if (isAbortError(error, ctx.signal)) {
      if (activeResult) {
        activeResult.aborted = true;
        finalizeListResult(
          activeResult,
          ctx.maxMissing,
          "Aborted by signal; partial data retained.",
        );
      }
      overall.warnings.push("Crawl aborted by AbortSignal.");
      // DOMException (the default AbortController.reason) exposes read-only
      // properties, so wrap rather than mutating it when attaching partial data.
      const abortError = new CrawlerError(
        CRAWL_ERROR_CODES.ABORTED,
        isErrorLike(error) && error.message
          ? error.message
          : "The crawl was aborted.",
        {
          cause: error,
          crawlResult: overall,
          partialResult: overall,
          results: overall.lists,
        },
      );
      abortError.name = "AbortError";
      throw abortError;
    }
    throw error;
  }

  overall.complete = overall.lists.every((result) => result.complete);
  overall.warnings = overall.lists.flatMap((result) => result.warnings);
  return overall;
}

export async function crawlList(listKey, options = {}) {
  const result = await crawlLists({ ...options, lists: [listKey] });
  return result.lists[0];
}

export function createCrawler(defaultOptions = {}) {
  return (overrides = {}) => crawlLists({ ...defaultOptions, ...overrides });
}

export default crawlLists;
