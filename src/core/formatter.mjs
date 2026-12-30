// Pure, dependency-free formatters for DoubanTastePack.
//
// Input is the aggregated result of several parseListPage() calls (the four
// Douban lists: movie collect/wish and book collect/wish), plus optional
// statistics, warnings and a manual exclusion list of titles already seen or
// read but not marked on Douban.
//
// Exports pure functions that only read their arguments and return strings or
// plain data; no DOM, filesystem, network or browser APIs are used.

export const SCHEMA_VERSION = "1.0.0";

export const LIST_KEYS = Object.freeze([
  "movie_collect",
  "movie_wish",
  "book_collect",
  "book_wish",
]);

export const LIST_LABELS = Object.freeze({
  movie_collect: "看过的电影",
  movie_wish: "想看的电影",
  book_collect: "读过的书",
  book_wish: "想读的书",
});

export const CSV_HEADERS = Object.freeze([
  "标题",
  "评分",
  "日期",
  "简介",
  "短评",
  "封面",
  "链接",
]);

const FLAT_ALIASES = Object.freeze({
  movie_collect: [
    "movie_collect",
    "movieCollect",
    "movieCollected",
    "movie_collected",
    "movieCollectList",
    "watchedMovies",
    "watched_movies",
    "seenMovies",
    "moviesCollect",
    "movies_collect",
  ],
  movie_wish: [
    "movie_wish",
    "movieWish",
    "movieWishlist",
    "movie_wishlist",
    "wishMovies",
    "wish_movies",
    "wantToWatchMovies",
    "want_to_watch",
    "moviesWish",
    "movies_wish",
  ],
  book_collect: [
    "book_collect",
    "bookCollect",
    "bookCollected",
    "book_collected",
    "bookCollectList",
    "readBooks",
    "read_books",
    "booksCollect",
    "books_collect",
  ],
  book_wish: [
    "book_wish",
    "bookWish",
    "bookWishlist",
    "book_wishlist",
    "wishBooks",
    "wish_books",
    "wantToReadBooks",
    "want_to_read",
    "booksWish",
    "books_wish",
  ],
});

const NESTED_ALIASES = Object.freeze({
  movie_collect: [
    ["movies", "collect"],
    ["movies", "collected"],
    ["movies", "watched"],
    ["movies", "seen"],
    ["film", "collect"],
  ],
  movie_wish: [
    ["movies", "wish"],
    ["movies", "wishlist"],
    ["movies", "wantToWatch"],
    ["film", "wish"],
  ],
  book_collect: [
    ["books", "collect"],
    ["books", "collected"],
    ["books", "read"],
  ],
  book_wish: [
    ["books", "wish"],
    ["books", "wishlist"],
    ["books", "wantToRead"],
  ],
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function firstDefined(source, keys) {
  if (!isPlainObject(source)) return undefined;
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) {
      return source[key];
    }
  }
  return undefined;
}

function asNonNegativeInteger(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return null;
}

function asText(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

function asTrimmedOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function normalizeRating(value) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) {
    return value;
  }
  if (typeof value === "string" && /^[1-5]$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return null;
}

function normalizeTags(value) {
  if (Array.isArray(value)) {
    return value
      .map((tag) => (tag === null || tag === undefined ? "" : String(tag).trim()))
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[\s,，、;；]+/)
      .map((tag) => tag.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeItem(raw, category) {
  if (typeof raw === "string") {
    return {
      title: raw.trim(),
      rating: null,
      date: null,
      info: "",
      comment: "",
      tags: [],
      poster: null,
      link: null,
      category,
    };
  }
  const item = isPlainObject(raw) ? raw : {};
  return {
    title: asText(
      firstDefined(item, ["title", "name", "subject_title", "subjectTitle"]),
    ).trim(),
    rating: normalizeRating(item.rating ?? item.star ?? item.score),
    date: asTrimmedOrNull(
      firstDefined(item, ["date", "markDate", "mark_date", "collectDate"]),
    ),
    info: asText(firstDefined(item, ["info", "intro", "summary"])),
    comment: asText(
      firstDefined(item, ["comment", "shortComment", "short_comment", "review"]),
    ),
    tags: normalizeTags(item.tags),
    poster: asTrimmedOrNull(firstDefined(item, ["poster", "cover", "image"])),
    link: asTrimmedOrNull(firstDefined(item, ["link", "url", "subjectUrl"])),
    category,
  };
}

function normalizeListData(value, category) {
  let expected = null;
  let rawItems = [];
  let warnings = [];

  if (Array.isArray(value)) {
    rawItems = value;
  } else if (isPlainObject(value)) {
    rawItems = firstDefined(value, ["items", "records", "entries", "data", "list"]) ?? [];
    expected = asNonNegativeInteger(
      firstDefined(value, [
        "expectedCount",
        "expected_count",
        "expected",
        "total",
        "totalCount",
        "total_count",
      ]),
    );
    const rawWarnings = firstDefined(value, ["warnings", "warn", "alerts"]);
    if (Array.isArray(rawWarnings)) warnings = rawWarnings;
  }

  const items = (Array.isArray(rawItems) ? rawItems : []).map((entry) =>
    normalizeItem(entry, category),
  );
  return { items, expectedCount: expected, warnings };
}

function classifyListEntry(entry) {
  const description = [
    entry?.kind,
    entry?.type,
    entry?.media,
    entry?.category,
    entry?.list,
    entry?.name,
    entry?.key,
    entry?.status,
    entry?.action,
    entry?.label,
  ]
    .filter((part) => typeof part === "string")
    .join(" ")
    .toLowerCase();

  const isMovie = /movie|film|电影|影视|剧/.test(description);
  const isBook = /book|书|阅读/.test(description);
  const isWish = /wish|want|想看|想读|收藏夹|pending/.test(description);
  const isCollect = /collect|watched|seen|read|看过|读过|done|rated/.test(description);

  if (isMovie) return isWish ? "movie_wish" : "movie_collect";
  if (isBook) return isWish ? "book_wish" : "book_collect";
  return null;
}

function normalizeLists(input) {
  const source = isPlainObject(input) ? input : {};
  const lists = {};

  for (const key of LIST_KEYS) {
    let found;
    for (const alias of FLAT_ALIASES[key]) {
      if (source[alias] !== undefined && source[alias] !== null) {
        found = source[alias];
        break;
      }
    }
    if (found === undefined) {
      for (const [containerKey, nestedKey] of NESTED_ALIASES[key]) {
        const container = source[containerKey];
        if (isPlainObject(container) && container[nestedKey] !== undefined) {
          found = container[nestedKey];
          break;
        }
      }
    }
    if (found === undefined && isPlainObject(source.lists)) {
      for (const alias of FLAT_ALIASES[key]) {
        if (source.lists[alias] !== undefined && source.lists[alias] !== null) {
          found = source.lists[alias];
          break;
        }
      }
    }
    lists[key] = normalizeListData(found, key);
  }

  // Support lists supplied as an array of descriptors.
  if (Array.isArray(source.lists)) {
    for (const entry of source.lists) {
      const key = classifyListEntry(entry);
      if (!key) continue;
      const data = normalizeListData(
        entry.items ?? entry.records ?? entry.data ?? entry,
        key,
      );
      if (isPlainObject(entry)) {
        const expected = asNonNegativeInteger(
          firstDefined(entry, ["expectedCount", "expected_count", "expected", "total"]),
        );
        if (expected !== null) data.expectedCount = expected;
        if (Array.isArray(entry.warnings)) data.warnings = entry.warnings;
      }
      lists[key].items.push(...data.items);
      lists[key].expectedCount =
        (lists[key].expectedCount ?? 0) + (data.expectedCount ?? data.items.length);
      lists[key].warnings.push(...data.warnings);
    }
  }

  // Support a single flat items array with category fields.
  const hasListData = LIST_KEYS.some(
    (key) => lists[key].items.length > 0 || lists[key].expectedCount !== null,
  );
  if (!hasListData && Array.isArray(source.items)) {
    for (const raw of source.items) {
      const key =
        (isPlainObject(raw) && LIST_KEYS.includes(raw.category) && raw.category) ||
        (isPlainObject(raw) && classifyListEntry(raw)) ||
        "movie_collect";
      lists[key].items.push(normalizeItem(raw, key));
    }
  }

  return lists;
}

function parseManualExclusions(input, options) {
  const source = options ?? {};
  const raw =
    firstDefined(source, ["manualExclusions", "manual_exclusions", "exclusions", "excludeTitles"]) ??
    firstDefined(input, [
      "manualExclusions",
      "manual_exclusions",
      "exclusions",
      "excluded",
      "excludedTitles",
      "excludeTitles",
      "watchedUnmarked",
      "manual_exclude",
    ]);

  if (raw === undefined || raw === null || raw === "") return [];

  const parts = Array.isArray(raw)
    ? raw.map((entry) =>
        isPlainObject(entry)
          ? firstDefined(entry, ["title", "name", "text", "value"]) ?? ""
          : entry,
      )
    : String(raw).split(/[\r\n,，、;；]+/);

  const seen = new Set();
  const result = [];
  for (const part of parts) {
    let text = asText(part).trim();
    if (!text) continue;
    if (/^(?:#|\/\/)/.test(text)) continue;
    text = text.replace(/^(?:[-*•]\s+|\d+[.)、]\s+)/, "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function normalizeWarning(value) {
  if (typeof value === "string") return value.trim();
  if (isPlainObject(value)) {
    return asText(
      firstDefined(value, ["message", "text", "warning", "reason", "code"]),
    ).trim();
  }
  return asText(value).trim();
}

function dedupeStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const text = asText(value).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function normalizeDate(value) {
  const text = asText(value);
  const dash = text.match(/(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (dash) {
    return [dash[1], dash[2].padStart(2, "0"), dash[3]?.padStart(2, "0")]
      .filter(Boolean)
      .join("-");
  }
  const slash = text.match(/(\d{4})[/.](\d{1,2})(?:[/.](\d{1,2}))?/);
  if (slash) {
    return [slash[1], slash[2].padStart(2, "0"), slash[3]?.padStart(2, "0")]
      .filter(Boolean)
      .join("-");
  }
  const chinese = text.match(/(\d{4})年(\d{1,2})月(?:(\d{1,2})日?)?/);
  if (chinese) {
    return [
      chinese[1],
      chinese[2].padStart(2, "0"),
      chinese[3]?.padStart(2, "0"),
    ]
      .filter(Boolean)
      .join("-");
  }
  const year = text.match(/\b(\d{4})\b/);
  return year ? year[1] : null;
}

function collapseWhitespace(text) {
  return asText(text).replace(/\s+/g, " ").trim();
}

function shortText(text, maxLength) {
  const clean = collapseWhitespace(text);
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function uniqueTags(tags) {
  return Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean)));
}

/**
 * Derive all statistics and normalized data from an aggregated scrape result.
 *
 * @param {object} input Aggregated lists (see module header for accepted shapes).
 * @param {object} [options] Optional overrides (manualExclusions, warnings, exportedAt, limits).
 */
export function computeStats(input = {}, options = {}) {
  const source = isPlainObject(input) ? input : {};
  const opts = isPlainObject(options) ? options : {};
  const rawLists = normalizeLists(source);
  const manualExclusions = parseManualExclusions(source, opts);


  const allItems = [];
  const lists = {};
  const computedWarnings = [];

  for (const key of LIST_KEYS) {
    const { items, expectedCount, warnings } = rawLists[key];
    const label = LIST_LABELS[key];
    const effectiveExpected = expectedCount ?? items.length;
    const parsedCount = items.length;
    const missingCount = Math.max(0, effectiveExpected - parsedCount);

    if (expectedCount === null && parsedCount > 0) {
      computedWarnings.push(`${label} 未提供 expected_count，无法核验是否缺漏`);
    }
    if (expectedCount !== null && parsedCount > expectedCount) {
      computedWarnings.push(
        `${label} 解析条数(${parsedCount})超过预期条数(${expectedCount})`,
      );
    }
    if (missingCount > 0) {
      computedWarnings.push(
        `${label} 缺少 ${missingCount} 条记录（预期 ${expectedCount}，实得 ${parsedCount}）`,
      );
    }

    lists[key] = {
      label,
      expected_count: effectiveExpected,
      expected_known: expectedCount !== null,
      parsed_count: parsedCount,
      missing_count: missingCount,
      items,
    };
    allItems.push(...items);
  }

  const expected_count = LIST_KEYS.reduce(
    (sum, key) => sum + lists[key].expected_count,
    0,
  );
  const parsed_count = allItems.length;
  const missing_count = LIST_KEYS.reduce(
    (sum, key) => sum + lists[key].missing_count,
    0,
  );

  const warnings = dedupeStrings([
    ...(Array.isArray(opts.warnings) ? opts.warnings : []),
    ...(Array.isArray(source.warnings) ? source.warnings : []),
    ...(Array.isArray(source.warn) ? source.warn : []),
    ...LIST_KEYS.flatMap((key) => rawLists[key].warnings),
    ...computedWarnings,
  ].map(normalizeWarning));

  const explicitComplete = opts.complete ?? source.complete;
  const complete =
    missing_count === 0 && warnings.length === 0 && explicitComplete !== false;

  const ratingCounts = new Map([
    [5, 0],
    [4, 0],
    [3, 0],
    [2, 0],
    [1, 0],
    [null, 0],
  ]);
  const tagCounts = new Map();
  const dates = [];

  for (const item of allItems) {
    ratingCounts.set(item.rating, (ratingCounts.get(item.rating) ?? 0) + 1);
    const normalizedDate = normalizeDate(item.date);
    if (normalizedDate) dates.push(normalizedDate);
    for (const tag of uniqueTags(item.tags)) {
      const entry = tagCounts.get(tag) ?? { tag, count: 0 };
      entry.count += 1;
      tagCounts.set(tag, entry);
    }
  }

  dates.sort();
  const rating_distribution = [5, 4, 3, 2, 1, null].map((rating) => ({
    rating,
    count: ratingCounts.get(rating) ?? 0,
  }));
  const tag_frequency = Array.from(tagCounts.values()).sort(
    (a, b) => b.count - a.count,
  );

  return {
    lists,
    counts: {
      expected_count,
      parsed_count,
      missing_count,
      complete,
    },
    warnings,
    manual_exclusions: manualExclusions,
    date_span: {
      start: dates[0] ?? null,
      end: dates[dates.length - 1] ?? null,
      dated_count: dates.length,
      missing_date_count: parsed_count - dates.length,
    },
    rating_distribution,
    tag_frequency,
    highlights: {
      five_star: allItems.filter((item) => item.rating === 5),
      four_star: allItems.filter((item) => item.rating === 4),
      low_rated: allItems.filter((item) => item.rating === 1 || item.rating === 2),
    },
    items: allItems,
  };
}

// An omitted or non-integer limit means "no truncation"; callers opt into
// clipping by explicitly passing a non-negative integer.
function limitArray(items, max) {
  if (!Number.isInteger(max) || max < 0) return items;
  return items.slice(0, max);
}

function mergeDuplicateTitles(titles) {
  const counts = new Map();
  const order = [];
  for (const title of titles) {
    const text = asText(title).trim();
    if (!text) continue;
    if (!counts.has(text)) {
      counts.set(text, 0);
      order.push(text);
    }
    counts.set(text, counts.get(text) + 1);
  }
  return order.map((title) =>
    counts.get(title) > 1 ? `${title} ×${counts.get(title)}` : title,
  );
}

function formatTitleList(titles, max, emptyText = "- （暂无）") {
  const merged = mergeDuplicateTitles(titles);
  if (!merged.length) return emptyText;
  const shown = limitArray(merged, max);
  const line = `- ${shown.join("、")}`;
  return merged.length > shown.length
    ? `${line}（其余 ${merged.length - shown.length} 项略）`
    : line;
}

function extractYear(item) {
  const fromInfo = asText(item.info).match(/\b(?:19|20)\d{2}\b/);
  if (fromInfo) return fromInfo[0];
  const fromDate = normalizeDate(item.date);
  return fromDate && /^\d{4}/.test(fromDate) ? fromDate.slice(0, 4) : null;
}

function formatRecordLine(item, maxCommentLength) {
  const title = item.title || "（无标题）";
  const metaParts = [item.rating ? `${item.rating}★` : "未评分"];
  const year = extractYear(item);
  const dateYear = item.date ? normalizeDate(item.date)?.slice(0, 4) : null;
  if (year && year !== dateYear) metaParts.push(year);
  if (item.date) metaParts.push(item.date);
  const tags = uniqueTags(item.tags);
  if (tags.length) metaParts.push(tags.join("、"));
  const comment = shortText(item.comment, maxCommentLength);
  return comment
    ? `- ${title} —— ${comment}（${metaParts.join("｜")}）`
    : `- ${title}（${metaParts.join("｜")}）`;
}

function formatCollectedGroup(title, items, maxHighlights, maxCommentLength, capped) {
  const shown = capped ? limitArray(items, maxHighlights) : items;
  const lines = [title];
  if (shown.length > 0) {
    lines.push(shown.map((item) => formatRecordLine(item, maxCommentLength)).join("\n"));
  } else if (items.length === 0) {
    lines.push("- （暂无）");
  }
  if (items.length > shown.length) {
    lines.push(`- （另有 ${items.length - shown.length} 条未展开）`);
  }
  return lines.join("\n");
}

function formatCollectedSection(heading, items, maxHighlights, maxCommentLength) {
  const groups = [
    ["### 五星代表作", (item) => item.rating === 5, true],
    ["### 四星代表作", (item) => item.rating === 4, true],
    ["### 三星记录（3★）", (item) => item.rating === 3, false],
    ["### 低分雷区（1–2★）", (item) => item.rating === 1 || item.rating === 2, true],
    ["### 未评分记录", (item) => item.rating === null, false],
  ];
  return [
    heading,
    ...groups.map(([title, predicate, capped]) =>
      formatCollectedGroup(
        title,
        items.filter(predicate),
        maxHighlights,
        maxCommentLength,
        capped,
      ),
    ),
  ].join("\n\n");
}

function humanizeWarning(warning) {
  return collapseWhitespace(warning)
    .replace(/未提供 expected_count/g, "未提供预期总数")
    .replace(/expected_count/g, "预期条数")
    .replace(/parsed_count/g, "实得条数")
    .replace(/missing_count/g, "缺少条数")
    .replace(/complete/g, "是否完整")
    .replace(/(\S+) 解析条数\((\d+)\)超过预期条数\((\d+)\)/g, "$1 实际读到 $2 条，比预期的 $3 条还多")
    .replace(/(\S+) 缺少 (\d+) 条记录（预期 (\d+)，实得 (\d+)）/g, "$1 可能少了 $2 条（预期 $3 条，实际 $4 条）");
}

function formatDataNote(stats) {
  const missingTotal = stats.counts.missing_count;
  if (missingTotal === 0 && stats.warnings.length === 0) {
    return ["## 数据提示", "- 四个清单都已核对完整，没有发现缺漏或异常。"].join("\n");
  }
  const notes = [];
  if (missingTotal > 0) {
    const details = LIST_KEYS.filter((key) => stats.lists[key].missing_count > 0).map(
      (key) => `${stats.lists[key].label}可能少了 ${stats.lists[key].missing_count} 条`,
    );
    notes.push(`本次可能有内容没抓全：${details.join("；")}（合计约 ${missingTotal} 条）`);
  }
  notes.push(...stats.warnings.map(humanizeWarning));
  return [
    "## 数据提示",
    "- 以下情况请留个心眼，可能影响推荐准确度：",
    ...dedupeStrings(notes).map((note) => `- ${note}`),
  ].join("\n");
}

/**
 * Build the full, chat-friendly Markdown taste archive (douban-taste-summary.md).
 * Limits are opt-in: by default every collected, rated/unrated and wish item is included.
 */
export function formatTasteSummary(input = {}, options = {}) {
  const stats = computeStats(input, options);
  const opts = isPlainObject(options) ? options : {};
  const maxHighlights = opts.maxHighlights;
  const maxTags = opts.maxTags;
  const maxWishTitles = opts.maxWishTitles;
  const maxCommentLength = opts.maxCommentLength ?? 100;

  const distribution = stats.rating_distribution
    .map(({ rating, count }) => `${rating === null ? "未评分" : `${rating}★`} ${count}`)
    .join("｜");

  const dateSpan = stats.date_span.start
    ? `${stats.date_span.start} ~ ${stats.date_span.end}（有日期 ${stats.date_span.dated_count} 条，缺日期 ${stats.date_span.missing_date_count} 条）`
    : `无可用日期（${stats.counts.parsed_count} 条记录均缺日期）`;

  const tagTop = limitArray(stats.tag_frequency, maxTags);
  const tagLine = tagTop.length
    ? `- ${tagTop.map(({ tag, count }) => `${tag} ×${count}`).join("、")}`
    : "- （暂无标签）";

  const movieWish = stats.lists.movie_wish;
  const bookWish = stats.lists.book_wish;
  const movieWishTitles = movieWish.items.map((item) => item.title);
  const bookWishTitles = bookWish.items.map((item) => item.title);
  const movieWishUnique = mergeDuplicateTitles(movieWishTitles).length;
  const bookWishUnique = mergeDuplicateTitles(bookWishTitles).length;

  const sections = [
    "# 豆瓣品味档案",
    "",
    "> 说明：本档案仅反映豆瓣已标记记录（看过 / 想看 / 读过 / 想读），不代表完整观看史或阅读史；未标记、已看过但未打分的内容不在统计范围内。上传本文件后，可直接让豆包、ChatGPT、DeepSeek 等聊天 AI 帮你挑片、选书或点评品味。",
    "",
    "## 覆盖范围",
    `- ${LIST_KEYS.map((key) => `${stats.lists[key].label} ${stats.lists[key].parsed_count} 条`).join("｜")}（合计 ${stats.counts.parsed_count} 条）`,
    "",
    "## 时间跨度",
    `- ${dateSpan}`,
    "",
    "## 评分分布",
    `- ${distribution}`,
    "",
    formatCollectedSection(
      `## 看过的电影（${stats.lists.movie_collect.parsed_count} 部）`,
      stats.lists.movie_collect.items,
      maxHighlights,
      maxCommentLength,
    ),
    "",
    formatCollectedSection(
      `## 读过的书（${stats.lists.book_collect.parsed_count} 本）`,
      stats.lists.book_collect.items,
      maxHighlights,
      maxCommentLength,
    ),
    "",
    "## 标签频次",
    tagLine,
    "",
    "## 想看 / 想读",
    `- 想看的电影（${movieWish.parsed_count} 条${movieWishUnique < movieWish.parsed_count ? `，去重后 ${movieWishUnique} 个标题` : ""}）：`,
    formatTitleList(movieWishTitles, maxWishTitles),
    `- 想读的书（${bookWish.parsed_count} 条${bookWishUnique < bookWish.parsed_count ? `，去重后 ${bookWishUnique} 个标题` : ""}）：`,
    formatTitleList(bookWishTitles, maxWishTitles),
    "",
    `## 手动排除清单（已看过/读过但未标豆瓣，${stats.manual_exclusions.length} 项）`,
    formatTitleList(stats.manual_exclusions, maxWishTitles, "- 无"),
    "",
    formatDataNote(stats),
    "",
  ];

  return sections.join("\n");
}

/**
 * Build the complete structured JSON export (douban-records.json).
 */
export function buildRecordsJson(input = {}, options = {}) {
  const stats = computeStats(input, options);
  const opts = isPlainObject(options) ? options : {};
  const source = isPlainObject(input) ? input : {};
  const exportedAt =
    opts.exportedAt ?? source.exported_at ?? new Date().toISOString();

  const records = {};
  const listMetadata = {};
  const items = [];
  for (const key of LIST_KEYS) {
    const { label, expected_count, parsed_count, missing_count, items: listItems } =
      stats.lists[key];
    records[key] = listItems.map(({ category, ...fields }) => fields);
    listMetadata[key] = { label, expected_count, parsed_count, missing_count };
    items.push(...listItems);
  }

  const payload = {
    schema_version: SCHEMA_VERSION,
    exported_at: exportedAt,
    complete: stats.counts.complete,
    expected_count: stats.counts.expected_count,
    parsed_count: stats.counts.parsed_count,
    missing_count: stats.counts.missing_count,
    warnings: stats.warnings,
    manual_exclusions: stats.manual_exclusions,
    lists: listMetadata,
    records,
    items,
  };

  const indent = opts.pretty === false ? 0 : 2;
  return `${JSON.stringify(payload, null, indent)}\n`;
}

function escapeCsvField(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Build a UTF-8 RFC 4180 CSV with the 7 compatible columns:
 * 标题, 评分, 日期, 简介, 短评, 封面, 链接.
 */
export function buildRecordsCsv(input = {}, options = {}) {
  const stats = computeStats(input, options);
  const opts = isPlainObject(options) ? options : {};
  const headers = Array.isArray(opts.csvHeaders) ? opts.csvHeaders : CSV_HEADERS;
  const rows = [headers.map(escapeCsvField).join(",")];

  for (const item of stats.items) {
    rows.push(
      [
        item.title,
        item.rating ?? "",
        item.date ?? "",
        item.info,
        item.comment,
        item.poster ?? "",
        item.link ?? "",
      ]
        .map(escapeCsvField)
        .join(","),
    );
  }

  return `${rows.join("\r\n")}\r\n`;
}

function promptList(items, max, mapper) {
  const shown = limitArray(items, max);
  if (!shown.length) return "（暂无）";
  return shown.map(mapper).join("、");
}

/**
 * Build a one-click-copy, model-agnostic recommendation prompt that is
 * self-contained (includes the condensed taste profile and exclusions).
 */
export function buildRecommendationPrompt(input = {}, options = {}) {
  const stats = computeStats(input, options);
  const opts = isPlainObject(options) ? options : {};
  const maxHighlights = opts.maxPromptItems ?? 8;
  const maxTags = opts.maxTags ?? 12;
  const maxTitles = opts.maxWishTitles ?? 40;

  const topTags = limitArray(stats.tag_frequency, maxTags)
    .map(({ tag, count }) => `${tag}(${count})`)
    .join("、") || "（暂无）";
  const fiveStar = promptList(
    stats.highlights.five_star,
    maxHighlights,
    (item) => item.title,
  );
  const fourStar = promptList(
    stats.highlights.four_star,
    maxHighlights,
    (item) => item.title,
  );
  const lowRated = promptList(
    stats.highlights.low_rated,
    maxHighlights,
    (item) => item.title,
  );
  const movieWish = promptList(
    stats.lists.movie_wish.items,
    maxTitles,
    (item) => item.title,
  );
  const bookWish = promptList(
    stats.lists.book_wish.items,
    maxTitles,
    (item) => item.title,
  );
  const exclusions = promptList(
    stats.manual_exclusions,
    maxTitles,
    (title) => title,
  );

  const warningNote = stats.warnings.length
    ? `数据告警：${stats.warnings.join("；")}`
    : "数据告警：无";

  return [
    "你是一位熟悉电影与书籍的推荐顾问（通用 Prompt，可直接用于 ChatGPT / Claude / DeepSeek 等对话模型）。请仅依据下方「我的豆瓣标记口味档案」推荐，并严格按当前目的筛选。",
    "",
    "【重要前提】",
    "该档案仅反映我已标记（看过 / 想看 / 读过 / 想读）的记录，不代表完整观看史或阅读史；未标记不等于没看过，也不等于喜欢。如不确定某部作品是否已被我消费，请先询问，不要硬推。",
    "",
    "【当前目的（按本次需求筛选）】",
    `- 目的 / 心情：${opts.purpose || "（待填写：放松 / 烧脑 / 深度思考 / 通勤 / 周末沉浸 / 学习 / 情绪陪伴 / 与人共赏）"}`,
    `- 媒介：${opts.media || "（电影 / 书 / 均可）"}`,
    `- 可用时长：${opts.duration || "（待填写）"}`,
    "- 若以上信息未填写，请先提 1–2 个最关键的问题确认目的、媒介与时间，再给出推荐。",
    "",
    "【口味画像（来自豆瓣标记记录）】",
    `- 高频标签：${topTags}`,
    `- 五星偏爱：${fiveStar}`,
    `- 四星也喜欢：${fourStar}`,
    `- 低分雷区（1–2★）：${lowRated}`,
    `- 想看的电影：${movieWish}`,
    `- 想读的书：${bookWish}`,
    `- 手动排除清单（已看过 / 读过但未在豆瓣标记，必须视为已消费并避开）：${exclusions}`,
    `- 完整性：expected_count=${stats.counts.expected_count}，parsed_count=${stats.counts.parsed_count}，missing_count=${stats.counts.missing_count}，complete=${stats.counts.complete}；${warningNote}`,
    "",
    "【推荐规则（必须区分两类并严格执行）】",
    "1. 清单内捞片 / 捞书：只能从「想看 / 想读」中挑选，或从我已标记的高分记录中给出「重温候选」并明确标注；不得把已标记看过/读过的作品当作新推荐。每条说明它为何契合「当前目的」及我的口味标签。",
    "2. 清单外新片 / 新书：必须完全不在我的任何标记清单、也不在手动排除清单中，明确标注「清单外新推荐」，并说明它与我的五星/四星代表作或高频标签的相似点，以及可能的口味风险。",
    "3. 避开雷区：不推荐 1–2★ 作品及其同类型/同创作者的高密度相似项；不推荐手动排除清单中的任何片名/书名；不推荐已标记看过/读过的内容（除非我明确要求重温）。",
    "4. 按「当前目的」优先排序并筛选（放松、烧脑、通勤、学习、深度、陪伴等）；每条给 1–2 句理由，不剧透，不使用平台专属语法或插件，每类控制在 2–3 条，简洁可复制。",
    "",
    "【输出格式】",
    "- 一句话复述当前目的与限制；",
    "- 「清单内捞片 / 捞书」：标题 + 匹配当前目的的理由 + 口味关联；",
    "- 「清单外新片 / 新书」：标注「清单外新推荐」+ 标题 + 理由 + 风险提示；",
    "- 末尾附「避开项核对」：确认已避开低分雷区、已标记记录与手动排除清单。",
    "",
  ].join("\n");
}

/**
 * Build short, copy-paste scenario openers meant to be used together with
 * the uploaded full Markdown archive (douban-taste-summary.md).
 */
export function buildScenarioPrompts(input = {}, options = {}) {
  const stats = computeStats(input, options);
  const topTags = dedupeStrings(
    stats.tag_frequency.slice(0, 3).map(({ tag }) => tag),
  ).join("、");
  const tasteHint = topTags ? `${topTags}这类` : "";
  const tagNote = topTags ? `（${topTags}）` : "";
  const exclusionsNote = stats.manual_exclusions.length
    ? "和「手动排除清单」"
    : "以及我口头告诉你已看过/读过的作品";

  const tonight = [
    "我上传了完整的豆瓣品味档案（douban-taste-summary.md），今晚想看部片子，请按下面的规则帮我挑：",
    `1）先从「想看的电影」里捞 1–2 部，说明它为什么适合今晚、和我偏爱的${tasteHint}哪里对味（清单内捞片）；`,
    "2）再给 1 部「清单外新推荐」，必须明确标出这四个字，并说清相似点和可能的口味风险；",
    `3）严格避开「看过的电影」「1–2★ 低分雷区」${exclusionsNote}里的任何片名，拿不准就先问我。`,
    "先问一句我今晚有多少时间、想放松还是烧脑，再给结论；别剧透，每条一两句理由。",
  ].join("\n");

  const backlog = [
    "我上传了豆瓣品味全量档案（douban-taste-summary.md）。这次别往外找新作品，只从「想看的电影」和「想读的书」里，按我现在的心情和可用时间挑 3 部（电影和书可以混搭）：",
    "先问一句我是想放松、烧脑、沉浸还是通勤随手翻，以及大概有多少时间；再给出 3 部，各配一两句「为什么是现在」的理由，标清是电影还是书。",
    "已经看过、读过的一律不算，低分雷区同导演或同作者的相似项也绕开；清单里凑不齐 3 部就直说，别硬凑。",
  ].join("\n");

  const roast = [
    "我上传了完整的豆瓣品味档案（douban-taste-summary.md），请毒舌锐评但别刻薄：",
    `结合我的 5★、1–2★ 与高频标签${tagNote}，犀利幽默地拆穿我的评分反差：嘴上给谁五星、在哪类上翻车最狠；再点出标签偏食、「想看 / 想读」囤了却不看的习惯，和 1–2 个几乎没碰过的审美盲区。`,
    "顺手从「想看 / 想读」里挑一个最可能真香、一个最可能打脸的。",
    "只依据档案说话，别编造我没标过的作品，不用平台黑话，300 字内，好笑但条条有证据。",
  ].join("\n");

  const annualReview = [
    "我上传了全量豆瓣品味档案（douban-taste-summary.md），请像写私人年终报告那样梳理：",
    "按「时间跨度」讲清我的口味变化轨迹，点出高频情绪与主题暗线、5★ 与 1–2★ 的反差，提炼 3–5 个年度关键词，并列出 2–3 部最值得重温的作品。",
    "最后给一句总结词，犀利又贴切。只依据档案里的标记与短评，不编造没记录的作品，不堆术语，400 字内。",
  ].join("\n");

  const selfExplore = [
    "我上传了全量豆瓣品味档案（douban-taste-summary.md），请借我标记过的电影与书，做一次温和的自我探索：",
    "找出反复出现的母题、我可能向往的生活与一直在逃避或回避的东西，再提 3 个值得诚实面对的自我提问。",
    "务必把「记录里的事实」与「基于标记的推测」分开标注；推测留有余地，不做临床心理诊断，也不贴人格标签。只依据档案说话，300 字内。",
  ].join("\n");

  return { tonight, backlog, roast, annualReview, selfExplore };
}

/**
 * Build all deliverables in one call.
 */
export function buildTastePack(input = {}, options = {}) {
  const stats = computeStats(input, options);
  return {
    stats,
    summaryMarkdown: formatTasteSummary(input, options),
    json: buildRecordsJson(input, options),
    csv: buildRecordsCsv(input, options),
    prompt: buildRecommendationPrompt(input, options),
    scenarioPrompts: buildScenarioPrompts(input, options),
  };
}

export const formatSummaryMd = formatTasteSummary;
export const formatJson = buildRecordsJson;
export const formatCsv = buildRecordsCsv;
export const formatRecommendationPrompt = buildRecommendationPrompt;

export default {
  SCHEMA_VERSION,
  LIST_KEYS,
  LIST_LABELS,
  CSV_HEADERS,
  computeStats,
  formatTasteSummary,
  buildRecordsJson,
  buildRecordsCsv,
  buildRecommendationPrompt,
  buildScenarioPrompts,
  buildTastePack,
};
