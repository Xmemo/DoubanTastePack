// Pure string parser for Douban "mode=list" collection pages.
//
// This module intentionally uses no browser-specific global objects and no
// external dependencies, so the same code runs under Node.js (tests) and in
// a Chrome extension environment. All extraction is done with string/regex
// scanning over the HTML source passed in by the caller.

const SUBJECT_LINK_RE = /^https:\/\/(?:movie|book)\.douban\.com\/subject\/\d+\/?$/;

export const ERROR_CODES = Object.freeze({
  LOGIN_REQUIRED: "LOGIN_REQUIRED",
  CAPTCHA_REQUIRED: "CAPTCHA_REQUIRED",
  INVALID_NEXT_PAGE_URL: "INVALID_NEXT_PAGE_URL",
  INVALID_PAGE_URL: "INVALID_PAGE_URL",
  INVALID_INPUT: "INVALID_INPUT",
});

export class ParserError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ParserError";
    this.code = code;
    Object.assign(this, details);
    // Keep convenient aliases for the specific blocking reason, e.g.
    // "origin_mismatch" / "path_mismatch" / "login_title".
    if (details.reason && this.detail === undefined) {
      this.detail = details.reason;
    }
  }
}

export function isValidSubjectLink(value) {
  return typeof value === "string" && SUBJECT_LINK_RE.test(value.trim());
}

function decodeHtmlEntities(value) {
  return String(value).replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));/g,
    (whole, decimal, hex, named) => {
      if (decimal !== undefined || hex !== undefined) {
        const codePoint = Number.parseInt(
          decimal !== undefined ? decimal : hex,
          decimal !== undefined ? 10 : 16,
        );
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return whole;
        }
      }
      const namedMap = {
        amp: "&",
        lt: "<",
        gt: ">",
        quot: '"',
        apos: "'",
        nbsp: " ",
      };
      return namedMap[named] ?? whole;
    },
  );
}

function stripTags(fragment) {
  return String(fragment).replace(/<[^>]*>/g, " ");
}

function normalizeWhitespace(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

function textContent(fragment) {
  if (fragment === null || fragment === undefined || fragment === "") {
    return "";
  }
  return normalizeWhitespace(decodeHtmlEntities(stripTags(fragment)));
}

// Return the inner HTML of the first <tag class="... cls ...">...</tag>,
// or null when there is no such fragment. Only used for fragments without
// nested elements of the same tag name (title/date/pic/count/next, etc.).
function classFragmentInner(html, tagName, className) {
  const re = new RegExp(
    `<${tagName}\\b[^>]*\\bclass\\s*=\\s*(["'])[^"']*\\b${escapeRegExp(className)}\\b[^"']*\\1[^>]*>([\\s\\S]*?)<\\/${tagName}>`,
    "i",
  );
  const match = String(html).match(re);
  return match ? match[2] : null;
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function anchorHrefAndText(fragment) {
  if (!fragment) return null;
  const match = String(fragment).match(
    /<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/i,
  );
  if (!match) return null;
  return { href: decodeHtmlEntities(match[2]).trim(), text: match[3] };
}

function extractTitleText(html) {
  const match = String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return match ? textContent(match[1]) : "";
}

function assertNotBlocked(html, titleText, baseUrl) {
  const host = baseUrl ? baseUrl.hostname.toLowerCase() : "";

  if (host === "sec.douban.com") {
    throw new ParserError(
      ERROR_CODES.CAPTCHA_REQUIRED,
      "Captcha / security verification required: the page is served from sec.douban.com instead of a list page.",
      { reason: "sec_douban_host" },
    );
  }

  if (
    /\bid\s*=\s*(["'])captcha_image\1/i.test(html) ||
    html.includes("captcha_image")
  ) {
    throw new ParserError(
      ERROR_CODES.CAPTCHA_REQUIRED,
      "Captcha required: the page contains a captcha challenge instead of a list page.",
      { reason: "captcha_image" },
    );
  }

  if (html.includes("sec.douban.com")) {
    throw new ParserError(
      ERROR_CODES.CAPTCHA_REQUIRED,
      "Captcha / security verification required: the page references sec.douban.com instead of a list page.",
      { reason: "sec_douban_url" },
    );
  }

  if (titleText.includes("安全验证")) {
    throw new ParserError(
      ERROR_CODES.CAPTCHA_REQUIRED,
      "Captcha / security verification required: the page title indicates a security verification wall.",
      { reason: "security_verification_title" },
    );
  }

  if (
    host === "accounts.douban.com" ||
    (baseUrl && /\/(?:login|passport)\b/i.test(baseUrl.pathname))
  ) {
    throw new ParserError(
      ERROR_CODES.LOGIN_REQUIRED,
      "Login required: the page is a Douban login page instead of the requested list page.",
      { reason: "login_host" },
    );
  }

  if (titleText.includes("登录")) {
    throw new ParserError(
      ERROR_CODES.LOGIN_REQUIRED,
      "Login required: the page title indicates a Douban login wall instead of the requested list page.",
      { reason: "login_title" },
    );
  }
}

function countInParens(text) {
  const match = String(text).match(/[(\uFF08]\s*(\d+)\s*[)\uFF09]/);
  return match ? Number.parseInt(match[1], 10) : null;
}

function extractExpectedCount(html, titleText) {
  // 1. h1, e.g. <h1>sample-user 看过的电影(4)</h1>
  const h1Match = String(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) {
    const fromH1 = countInParens(textContent(h1Match[1]));
    if (fromH1 !== null) return fromH1;
  }

  // 2. <title>, e.g. <title>sample-user 看过的电影(4)</title>
  const fromTitle = countInParens(titleText);
  if (fromTitle !== null) return fromTitle;

  // 3. Paginator count, e.g. <span class="count">(共4条)</span>
  const countInner = classFragmentInner(html, "span", "count");
  if (countInner !== null) {
    const countText = textContent(countInner);
    const totalMatch =
      countText.match(/共\s*(\d+)\s*条/) || countText.match(/(\d+)\s*条/);
    if (totalMatch) return Number.parseInt(totalMatch[1], 10);
    const fromCountParens = countInParens(countText);
    if (fromCountParens !== null) return fromCountParens;
  }

  // 4. Last resort: a bare "共N条" anywhere in the page.
  const bare = textContent(html).match(/共\s*(\d+)\s*条/);
  if (bare) return Number.parseInt(bare[1], 10);

  return null;
}

function sliceItemChunk(html, startIndex) {
  // Find the matching </li> by counting nested <li> depth, so nested
  // intro/tags/comment list items inside the detail block do not
  // terminate the outer item early.
  const liTagRe = /<\/?li\b[^>]*>/gi;
  liTagRe.lastIndex = startIndex;
  let depth = 0;
  let match;
  while ((match = liTagRe.exec(html)) !== null) {
    const tag = match[0];
    if (tag.startsWith("</")) {
      depth -= 1;
      if (depth === 0) {
        return html.slice(startIndex, liTagRe.lastIndex);
      }
    } else if (!tag.endsWith("/>")) {
      depth += 1;
    }
  }
  return html.slice(startIndex);
}

function extractRating(chunk, dateInner) {
  const areas = [];
  if (dateInner !== null) areas.push(dateInner);
  areas.push(chunk);
  for (const area of areas) {
    const match = String(area).match(/\brating([1-5])-t\b/);
    if (match) return Number.parseInt(match[1], 10);
  }
  return null;
}

function extractTags(chunk) {
  const inner =
    classFragmentInner(chunk, "li", "tags") ??
    classFragmentInner(chunk, "span", "tags") ??
    classFragmentInner(chunk, "div", "tags");
  if (inner === null) return [];
  const raw = textContent(inner).replace(/^标签\s*[:：]?\s*/, "");
  if (!raw) return [];
  return raw.split(/[\s,，、]+/).filter(Boolean);
}

function extractPoster(chunk) {
  const picInner = classFragmentInner(chunk, "div", "pic");
  const searchArea = picInner !== null ? picInner : chunk;
  const match = String(searchArea).match(
    /<img\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/i,
  );
  if (!match) return null;
  const src = decodeHtmlEntities(match[2]).trim();
  if (!src) return null;
  if (/^https?:\/\//i.test(src)) return src;
  if (src.startsWith("//")) return `https:${src}`;
  return null;
}

function extractItems(html) {
  const itemStartRe =
    /<li\b[^>]*\bclass\s*=\s*(["'])[^"']*\bitem\b[^"']*\1[^>]*>/gi;
  const starts = [];
  let startMatch;
  while ((startMatch = itemStartRe.exec(html)) !== null) {
    starts.push(startMatch.index);
  }

  const items = [];
  for (const startIndex of starts) {
    const chunk = sliceItemChunk(html, startIndex);

    // Title + link come from the title block in item-show. Falling back
    // to the first anchor in the item keeps the parser tolerant of minor
    // markup variations while still validating the link strictly below.
    const titleInner = classFragmentInner(chunk, "div", "title");
    const anchor =
      anchorHrefAndText(titleInner) ?? anchorHrefAndText(chunk);
    if (!anchor) continue;

    const link = anchor.href;
    // Strict allow-list: only canonical movie/book subject links survive.
    // Anything else (external hosts, script URLs, other subdomains,
    // non-numeric ids, extra path segments, query strings) is filtered.
    if (!SUBJECT_LINK_RE.test(link)) continue;

    const title = textContent(anchor.text);
    if (!title) continue;

    const dateInner = classFragmentInner(chunk, "div", "date");
    let date = null;
    if (dateInner !== null) {
      const dateText = textContent(dateInner);
      const iso = dateText.match(/\d{4}-\d{2}-\d{2}/);
      date = iso ? iso[0] : dateText || null;
    }

    const infoInner = classFragmentInner(chunk, "li", "intro");
    const commentInner = classFragmentInner(chunk, "span", "comment");

    items.push({
      title,
      rating: extractRating(chunk, dateInner),
      date,
      info: infoInner !== null ? textContent(infoInner) : "",
      comment: commentInner !== null ? textContent(commentInner) : "",
      // tags/comment/info live inside the hide comment-item block of
      // this item; searching within the item chunk is equivalent here.
      tags: extractTags(chunk),
      poster: extractPoster(chunk),
      link,
    });
  }
  return items;
}

function inferBaseUrl(html) {
  const subjectMatch = String(html).match(
    /https:\/\/(movie|book)\.douban\.com\/subject\/\d+\/?/,
  );
  if (subjectMatch) {
    const host = subjectMatch[0].startsWith("https://book.")
      ? "book.douban.com"
      : "movie.douban.com";
    return new URL(`https://${host}/`);
  }
  return new URL("https://movie.douban.com/");
}

function normalizeArgs(htmlOrOptions, urlOrOptions) {
  let html = htmlOrOptions;
  let urlInput = urlOrOptions;

  if (
    htmlOrOptions !== null &&
    typeof htmlOrOptions === "object" &&
    !(htmlOrOptions instanceof URL)
  ) {
    const options = htmlOrOptions;
    html =
      options.html ?? options.markup ?? options.content ?? options.body ?? "";
    urlInput =
      urlInput ??
      options.url ??
      options.currentUrl ??
      options.pageUrl ??
      options.baseUrl ??
      options.href;
  } else if (
    urlOrOptions !== null &&
    typeof urlOrOptions === "object" &&
    !(urlOrOptions instanceof URL)
  ) {
    const options = urlOrOptions;
    urlInput =
      options.url ??
      options.currentUrl ??
      options.pageUrl ??
      options.baseUrl ??
      options.href;
  }

  return { html, urlInput };
}

function resolveExplicitBaseUrl(urlInput, html) {
  if (urlInput === undefined || urlInput === null || urlInput === "") {
    return { baseUrl: null, explicit: false };
  }

  const raw =
    urlInput instanceof URL ? urlInput.href : String(urlInput).trim();
  if (!raw) return { baseUrl: null, explicit: false };

  try {
    return { baseUrl: new URL(raw), explicit: true };
  } catch {
    // Tolerate a path-only "current page" by resolving it against the
    // douban host inferred from the page's own subject links.
    if (raw.startsWith("/")) {
      try {
        return { baseUrl: new URL(raw, inferBaseUrl(html)), explicit: true };
      } catch {
        // fall through to the explicit error below
      }
    }
    throw new ParserError(
      ERROR_CODES.INVALID_PAGE_URL,
      `Invalid current page URL: ${raw}`,
      { reason: "invalid_current_url", currentUrl: raw },
    );
  }
}

function findNextAnchorHref(html) {
  const nextInner = classFragmentInner(html, "span", "next");
  if (nextInner !== null) {
    const anchor = anchorHrefAndText(nextInner);
    return anchor ? anchor.href : null;
  }

  // Fallback shape: <a class="next" href="...">后页&gt;</a>
  const anchorRe = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(html)) !== null) {
    const tag = match[0];
    const classMatch = tag.match(/\bclass\s*=\s*(["'])(.*?)\1/i);
    if (classMatch && /\bnext\b/.test(classMatch[2])) {
      const hrefMatch = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i);
      if (hrefMatch) return decodeHtmlEntities(hrefMatch[2]).trim();
      return null;
    }
  }
  return null;
}

function extractNextPageUrl(html, baseUrl, explicitBase) {
  const href = findNextAnchorHref(html);
  if (href === null || href === "" || href === "#") return null;

  if (/^(?:javascript|data|vbscript):/i.test(href)) {
    throw new ParserError(
      ERROR_CODES.INVALID_NEXT_PAGE_URL,
      `Invalid next page URL: refusing non-http pagination link ${href}`,
      { reason: "invalid_protocol", nextPageUrl: href },
    );
  }

  let resolved;
  try {
    resolved = new URL(href, baseUrl);
  } catch {
    throw new ParserError(
      ERROR_CODES.INVALID_NEXT_PAGE_URL,
      `Invalid next page URL: cannot parse pagination link ${href}`,
      { reason: "invalid_url", nextPageUrl: href },
    );
  }

  if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
    throw new ParserError(
      ERROR_CODES.INVALID_NEXT_PAGE_URL,
      `Invalid next page URL: refusing non-http pagination link ${href}`,
      { reason: "invalid_protocol", nextPageUrl: href },
    );
  }

  if (resolved.origin !== baseUrl.origin) {
    throw new ParserError(
      ERROR_CODES.INVALID_NEXT_PAGE_URL,
      `Invalid next page URL: cross-origin pagination link is not allowed (${baseUrl.origin} -> ${resolved.origin}).`,
      {
        reason: "origin_mismatch",
        currentUrl: baseUrl.href,
        nextPageUrl: resolved.href,
      },
    );
  }

  // With an explicit current page URL the pathname must match exactly.
  // Without one there is no known current path to compare against, so
  // only the origin check above applies.
  if (explicitBase && resolved.pathname !== baseUrl.pathname) {
    throw new ParserError(
      ERROR_CODES.INVALID_NEXT_PAGE_URL,
      `Invalid next page URL: pagination link path does not match the current page path (${baseUrl.pathname} -> ${resolved.pathname}).`,
      {
        reason: "path_mismatch",
        currentUrl: baseUrl.href,
        nextPageUrl: resolved.href,
      },
    );
  }

  return resolved.href;
}

/**
 * Parse a Douban "mode=list" collection page.
 *
 * @param {string} html Raw HTML of the list page.
 * @param {string|URL|{url?: string, currentUrl?: string, pageUrl?: string, baseUrl?: string}} [urlOrOptions]
 *   Current page URL, used to validate the pagination link. Accepts a
 *   URL string, a URL instance, or an options object with one of
 *   url/currentUrl/pageUrl/baseUrl. A single options object
 *   ({ html, url }) is also accepted as the first argument.
 * @returns {{expectedCount: number|null, items: Array<{title: string, rating: number|null, date: string|null, info: string, comment: string, tags: string[], poster: string|null, link: string}>, nextPageUrl: string|null}}
 */
export function parseListPage(htmlOrOptions, urlOrOptions) {
  const { html, urlInput } = normalizeArgs(htmlOrOptions, urlOrOptions);

  if (typeof html !== "string" || html.trim() === "") {
    throw new ParserError(
      ERROR_CODES.INVALID_INPUT,
      "Invalid input: html must be a non-empty string.",
      { reason: "invalid_html" },
    );
  }

  const { baseUrl: explicitBaseUrl, explicit } = resolveExplicitBaseUrl(
    urlInput,
    html,
  );
  const titleText = extractTitleText(html);
  assertNotBlocked(html, titleText, explicitBaseUrl);

  const expectedCount = extractExpectedCount(html, titleText);
  const items = extractItems(html);

  const baseUrl = explicitBaseUrl ?? inferBaseUrl(html);
  const nextPageUrl = extractNextPageUrl(html, baseUrl, explicit);

  return { expectedCount, items, nextPageUrl };
}

export { ParserError as DoubanParseError, ParserError as ParseError };
export {
  parseListPage as parseCollectionPage,
  parseListPage as parseModeListPage,
  parseListPage as parseDoubanListPage,
};

export default parseListPage;
