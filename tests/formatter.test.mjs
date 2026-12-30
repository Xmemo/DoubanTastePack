import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import formatterDefault, {
  buildRecommendationPrompt,
  buildRecordsCsv,
  buildRecordsJson,
  buildScenarioPrompts,
  buildTastePack,
  CSV_HEADERS,
  computeStats,
  formatCsv,
  formatJson,
  formatRecommendationPrompt,
  formatSummaryMd,
  formatTasteSummary,
  LIST_KEYS,
  LIST_LABELS,
  SCHEMA_VERSION,
} from "../src/core/formatter.mjs";
import { parseListPage } from "../src/core/parser.mjs";

const FIXED_AT = "2026-01-01T00:00:00.000Z";

function item(title, overrides = {}) {
  return {
    title,
    rating: null,
    date: null,
    info: "",
    comment: "",
    tags: [],
    poster: null,
    link: null,
    ...overrides,
  };
}

function sampleInput() {
  return {
    movieCollect: {
      expectedCount: 4,
      items: [
        item("星际漫游样本 / Sample Space Odyssey", {
          rating: 5,
          date: "2025-11-08",
          info: "2024 / 科幻 / 悬疑 / 示例导演A",
          comment: "节奏克制，收尾余韵很长。",
          tags: ["科幻", "叙事", "样本"],
          poster: "https://img1.doubanio.com/p1000001.jpg",
          link: "https://movie.douban.com/subject/1000001/",
        }),
        item("海边旧书店样本", {
          rating: null,
          date: "2025-10-02",
          info: "2023 / 剧情 / 日常 / 示例导演B",
          tags: ["日常"],
        }),
        item("雨夜侦探 & 钟表匠", {
          rating: 4,
          date: "2025-08-19",
          info: "2022 / 悬疑 / 犯罪 / 示例导演C",
          comment: "结构精巧 & 细节扎实，值得二刷。",
          tags: ["悬疑", "推理"],
        }),
        item("糟糕的样本片", {
          rating: 2,
          date: "2024-01-05",
          comment: "节奏拖沓，人物扁平。",
          tags: ["科幻", "烂片"],
        }),
      ],
      nextPageUrl: null,
    },
    movieWish: {
      expectedCount: 2,
      items: [
        item("未来之城样本", { date: "2025-11-20", tags: ["科幻"] }),
        item("午夜图书馆样本", { date: "2025-09-01", info: "2021 / 奇幻" }),
      ],
      nextPageUrl: null,
    },
    bookCollect: {
      expectedCount: 2,
      items: [
        item("城市漫步手记样本", {
          rating: 5,
          date: "2025/12/01",
          comment: "把日常写出了温度，适合周末慢读。",
          tags: ["随笔", "城市"],
        }),
        item("数据导论样本", {
          rating: 1,
          date: "2023年05月",
          comment: "例子陈旧，编排混乱。",
          tags: ["教材"],
        }),
      ],
      nextPageUrl: null,
    },
    bookWish: {
      expectedCount: 1,
      items: [item("时间简史样本集", { date: "2026-01-15", tags: ["科普", "物理"] })],
      nextPageUrl: null,
    },
    warnings: [],
  };
}

// Minimal RFC 4180 CSV parser used to verify round-trip correctness,
// including quoted fields that contain newlines.
function parseCsv(csv) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const text = csv.replace(/\r\n/g, "\n");
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

test("no external dependencies: pure native ES module", async () => {
  const source = await readFile(new URL("../src/core/formatter.mjs", import.meta.url), "utf8");
  assert.equal(/\bimport\s/.test(source), false);
  assert.equal(/\brequire\s*\(/.test(source), false);
});

test("full dataset: summary covers scope, span, distribution, highlights, tags, wishes, exclusions, warnings", () => {
  const data = sampleInput();
  const md = formatTasteSummary(data, {
    exportedAt: FIXED_AT,
    manualExclusions: "已看未标电影A\n已读未标书B、已看未标电影C",
  });

  assert.match(md, /仅反映豆瓣已标记记录/);
  assert.match(md, /不代表完整观看史或阅读史/);
  assert.match(md, /## 覆盖范围/);
  assert.match(md, /看过的电影 4 条｜想看的电影 2 条｜读过的书 2 条｜想读的书 1 条（合计 9 条）/);
  assert.match(md, /四个清单都已核对完整/);
  assert.doesNotMatch(md, /schema_version|expected_count|parsed_count|missing_count|complete|warnings:/);
  assert.match(md, /## 时间跨度/);
  assert.match(md, /2023-05 ~ 2026-01-15/);
  assert.match(md, /## 评分分布/);
  assert.match(md, /5★ 2｜4★ 1｜3★ 0｜2★ 1｜1★ 1｜未评分 4/);
  assert.match(md, /### 五星代表作/);
  assert.match(md, /星际漫游样本 \/ Sample Space Odyssey —— 节奏克制，收尾余韵很长。/);
  assert.match(md, /### 四星代表作/);
  assert.match(md, /雨夜侦探 & 钟表匠/);
  assert.match(md, /### 低分雷区（1–2★）/);
  assert.match(md, /糟糕的样本片/);
  assert.match(md, /## 标签频次/);
  assert.match(md, /科幻 ×3/);
  assert.match(md, /## 想看 \/ 想读/);
  assert.match(md, /未来之城样本、午夜图书馆样本/);
  assert.match(md, /时间简史样本集/);
  assert.match(md, /## 手动排除清单（已看过\/读过但未标豆瓣，3 项）/);
  assert.match(md, /已看未标电影A、已读未标书B、已看未标电影C/);
  assert.match(md, /## 数据提示/);
  assert.match(md, /## 看过的电影（4 部）/);
  assert.match(md, /## 读过的书（2 本）/);
  assert.match(md, /海边旧书店样本（未评分｜2023｜2025-10-02｜日常）/);
  assert.doesNotMatch(md, /img1\.doubanio\.com|movie\.douban\.com\/subject/);
});

test("JSON includes schema metadata, honest completeness and all item fields including tags", () => {
  const data = sampleInput();
  const json = buildRecordsJson(data, {
    exportedAt: FIXED_AT,
    manualExclusions: ["已看未标A", "已读未标B"],
  });
  const parsed = JSON.parse(json);

  assert.equal(parsed.schema_version, SCHEMA_VERSION);
  assert.equal(parsed.exported_at, FIXED_AT);
  assert.equal(parsed.complete, true);
  assert.equal(parsed.expected_count, 9);
  assert.equal(parsed.parsed_count, 9);
  assert.equal(parsed.missing_count, 0);
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.manual_exclusions, ["已看未标A", "已读未标B"]);
  assert.deepEqual(parsed.lists.movie_collect, {
    label: "看过的电影",
    expected_count: 4,
    parsed_count: 4,
    missing_count: 0,
  });

  assert.deepEqual(parsed.records.movie_collect[0], {
    title: "星际漫游样本 / Sample Space Odyssey",
    rating: 5,
    date: "2025-11-08",
    info: "2024 / 科幻 / 悬疑 / 示例导演A",
    comment: "节奏克制，收尾余韵很长。",
    tags: ["科幻", "叙事", "样本"],
    poster: "https://img1.doubanio.com/p1000001.jpg",
    link: "https://movie.douban.com/subject/1000001/",
  });
  assert.deepEqual(parsed.records.movie_collect[1].tags, ["日常"]);
  assert.equal(parsed.records.movie_collect[1].rating, null);
  assert.equal(parsed.items.length, 9);
  assert.equal(parsed.items[0].category, "movie_collect");
  assert.equal(JSON.parse(buildRecordsJson(data, { exportedAt: FIXED_AT })).exported_at, FIXED_AT);
});

test("CSV keeps 7 compatible columns and escapes quotes, commas, newlines and CRLF", () => {
  const data = {
    movieCollect: {
      expectedCount: 2,
      items: [
        item('标题, "带引号"', {
          rating: 5,
          date: "2025-11-08",
          info: "2024 / 科幻, 悬疑",
          comment: '第一行 "精彩"\n第二行, 依旧',
          poster: null,
          link: "https://movie.douban.com/subject/1000001/",
        }),
        item("普通片名", { rating: 4, date: "2025-10-01" }),
      ],
    },
  };
  const csv = buildRecordsCsv(data);
  assert.equal(csv.endsWith("\r\n"), true);

  const rows = parseCsv(csv);
  assert.deepEqual(rows[0], CSV_HEADERS);
  assert.deepEqual(rows[0], ["标题", "评分", "日期", "简介", "短评", "封面", "链接"]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], [
    '标题, "带引号"',
    "5",
    "2025-11-08",
    "2024 / 科幻, 悬疑",
    '第一行 "精彩"\n第二行, 依旧',
    "",
    "https://movie.douban.com/subject/1000001/",
  ]);
  assert.deepEqual(rows[2], ["普通片名", "4", "2025-10-01", "", "", "", ""]);
  assert.match(csv, /"标题, ""带引号"""/);
});

test("recommendation prompt is model-agnostic and enforces in-list vs out-of-list, exclusions and purpose", () => {
  const prompt = buildRecommendationPrompt(sampleInput(), {
    manualExclusions: "已看未标A，已读未标B",
    purpose: "周末放松",
    media: "电影",
    duration: "2 小时",
  });

  assert.match(prompt, /ChatGPT \/ Claude \/ DeepSeek/);
  assert.match(prompt, /仅反映我已标记/);
  assert.match(prompt, /不代表完整观看史或阅读史/);
  assert.match(prompt, /清单内捞片 \/ 捞书/);
  assert.match(prompt, /清单外新片 \/ 新书/);
  assert.match(prompt, /清单外新推荐/);
  assert.match(prompt, /避开雷区/);
  assert.match(prompt, /手动排除清单/);
  assert.match(prompt, /已看未标A、已读未标B/);
  assert.match(prompt, /按「当前目的」/);
  assert.match(prompt, /周末放松/);
  assert.match(prompt, /2 小时/);
  assert.match(prompt, /想看的电影：未来之城样本/);
  assert.match(prompt, /低分雷区（1–2★）：糟糕的样本片、数据导论样本/);
  // Must not contain platform-specific markup.
  assert.equal(/<system>|<<|\[INST\]/.test(prompt), false);
});

test("missing_count, explicit warnings and computed warnings are faithfully represented", () => {
  const data = {
    movieCollect: {
      expectedCount: 5,
      items: [item("仅一条", { rating: 5 })],
    },
    movieWish: { expectedCount: 4, items: [item("A"), item("B"), item("C"), item("D"), item("E")] },
    bookCollect: { items: [item("未知预期", { rating: 3 })] },
    bookWish: { expectedCount: 0, items: [] },
    warnings: ["登录态失效，部分页面重试成功", { message: "第 2 页超时" }],
  };
  const stats = computeStats(data);
  assert.equal(stats.counts.expected_count, 10);
  assert.equal(stats.counts.parsed_count, 7);
  assert.equal(stats.counts.missing_count, 4);
  assert.equal(stats.counts.complete, false);
  assert.ok(stats.warnings.includes("登录态失效，部分页面重试成功"));
  assert.ok(stats.warnings.includes("第 2 页超时"));
  assert.ok(stats.warnings.includes("看过的电影 缺少 4 条记录（预期 5，实得 1）"));
  assert.ok(stats.warnings.includes("想看的电影 解析条数(5)超过预期条数(4)"));
  assert.ok(stats.warnings.includes("读过的书 未提供 expected_count，无法核验是否缺漏"));

  const md = formatTasteSummary(data);
  assert.match(md, /本次可能有内容没抓全：看过的电影可能少了 4 条/);
  assert.match(md, /登录态失效，部分页面重试成功/);
  assert.match(md, /第 2 页超时/);
  assert.match(md, /读过的书 未提供预期总数/);
  assert.doesNotMatch(md, /schema_version|expected_count|parsed_count|missing_count|complete|warnings:/);

  const json = JSON.parse(buildRecordsJson(data, { exportedAt: FIXED_AT }));
  assert.equal(json.complete, false);
  assert.equal(json.missing_count, 4);
  assert.equal(json.warnings.length, 5);

  const prompt = buildRecommendationPrompt(data);
  assert.match(prompt, /missing_count=4，complete=false/);
  assert.match(prompt, /第 2 页超时/);
});

test("empty input produces valid deliverables with honest zeros", () => {
  const pack = buildTastePack({}, { exportedAt: FIXED_AT });
  const json = JSON.parse(pack.json);

  assert.equal(json.complete, true);
  assert.equal(json.expected_count, 0);
  assert.equal(json.parsed_count, 0);
  assert.equal(json.missing_count, 0);
  assert.deepEqual(json.warnings, []);
  assert.deepEqual(json.records.movie_collect, []);
  assert.deepEqual(pack.csv, "标题,评分,日期,简介,短评,封面,链接\r\n");
  assert.match(pack.summaryMarkdown, /合计 0 条/);
  assert.match(pack.summaryMarkdown, /无可用日期/);
  assert.match(pack.summaryMarkdown, /### 五星代表作\n- （暂无）/);
  assert.match(pack.summaryMarkdown, /手动排除清单（已看过\/读过但未标豆瓣，0 项）\n- 无/);
  assert.match(pack.prompt, /数据告警：无/);
});

test("manual exclusions parse lines, commas, Chinese separators, bullets, comments and arrays", () => {
  const multiline = [
    "# 已看过但忘了标记",
    "- 老电影A",
    "  新书B，老电影C；某片D、某书E  ",
    "",
    "// 注释行",
    "1. 某片D",
    "  老电影A  ",
  ].join("\n");
  const stats = computeStats({}, { manualExclusions: multiline });
  assert.deepEqual(stats.manual_exclusions, [
    "老电影A",
    "新书B",
    "老电影C",
    "某片D",
    "某书E",
  ]);

  const fromArray = computeStats(
    { manual_exclusions: [{ title: "已读甲" }, "已看乙", "已读甲", ""] },
    {},
  );
  assert.deepEqual(fromArray.manual_exclusions, ["已读甲", "已看乙"]);
});

test("accepts snake_case, nested movies/books, lists array and flat items input shapes", () => {
  const snake = {
    movie_collect: { expected_count: 1, items: [item("蛇形电影", { rating: 4 })] },
    book_wish: { expected_count: 1, items: [item("蛇形书")] },
  };
  const snakeStats = computeStats(snake);
  assert.equal(snakeStats.counts.parsed_count, 2);
  assert.equal(snakeStats.counts.expected_count, 2);
  assert.equal(snakeStats.lists.movie_collect.items[0].title, "蛇形电影");
  assert.equal(snakeStats.lists.book_wish.items[0].title, "蛇形书");

  const nested = {
    movies: { collect: [item("嵌套电影", { rating: 5 })], wish: [item("嵌套想看")] },
    books: { read: [item("嵌套书")], wish: [item("嵌套想读")] },
  };
  const nestedStats = computeStats(nested);
  assert.deepEqual(
    ["movie_collect", "movie_wish", "book_collect", "book_wish"].map(
      (key) => nestedStats.lists[key].items[0].title,
    ),
    ["嵌套电影", "嵌套想看", "嵌套书", "嵌套想读"],
  );

  const listArray = {
    lists: [
      { kind: "movie", status: "collect", expectedCount: 2, items: [item("数组电影")] },
      { type: "book", action: "wish", items: [item("数组想读书")] },
    ],
  };
  const arrayStats = computeStats(listArray);
  assert.equal(arrayStats.lists.movie_collect.expected_count, 2);
  assert.equal(arrayStats.lists.movie_collect.missing_count, 1);
  assert.equal(arrayStats.lists.book_wish.items[0].title, "数组想读书");

  const flat = {
    items: [
      { title: "扁平电影", rating: 3, category: "movie_collect" },
      { title: "扁平想读书", media: "book", status: "wish" },
    ],
  };
  const flatStats = computeStats(flat);
  assert.equal(flatStats.lists.movie_collect.items[0].title, "扁平电影");
  assert.equal(flatStats.lists.book_wish.items[0].title, "扁平想读书");
});

test("rating distribution, date span and tag frequency handle boundaries and per-item dedupe", () => {
  const data = {
    movieCollect: {
      items: [
        item("T1", { rating: 5, date: "2020-1-3", tags: ["科幻", "科幻", "叙事"] }),
        item("T2", { rating: "4", date: "2021/06/20", tags: ["叙事"] }),
        item("T3", { rating: 99, date: "无效日期", tags: [] }),
        item("T4", { rating: 0, date: "2022年12月", tags: "悬疑, 推理" }),
      ],
    },
  };
  const stats = computeStats(data);
  assert.deepEqual(
    stats.rating_distribution.map(({ rating, count }) => [rating, count]),
    [
      [5, 1],
      [4, 1],
      [3, 0],
      [2, 0],
      [1, 0],
      [null, 2],
    ],
  );
  assert.equal(stats.date_span.start, "2020-01-03");
  assert.equal(stats.date_span.end, "2022-12");
  assert.equal(stats.date_span.dated_count, 3);
  assert.equal(stats.date_span.missing_date_count, 1);
  assert.deepEqual(stats.tag_frequency.slice(0, 4).map(({ tag, count }) => [tag, count]), [
    ["叙事", 2],
    ["科幻", 1],
    ["悬疑", 1],
    ["推理", 1],
  ]);
});

test("limit options cap representative titles, tags and wish lists", () => {
  const many = Array.from({ length: 20 }, (_, index) =>
    item(`五星${index}`, { rating: 5, comment: "很长的短评".repeat(20), tags: [`标签${index}`] }),
  );
  const md = formatTasteSummary(
    { movieCollect: { items: many }, movieWish: { items: many } },
    { maxHighlights: 3, maxTags: 2, maxWishTitles: 4, maxCommentLength: 10 },
  );
  assert.equal((md.match(/^- 五星\d+ —— /gm) ?? []).length, 3);
  assert.match(md, /标签0 ×2、标签1 ×2/);
  assert.doesNotMatch(md, /标签2 ×2/);
  assert.match(md, /五星0、五星1、五星2、五星3（其余 16 项略）/);
  assert.match(md, /很长的短评很长的短…/);
});

test("formatter is pure: input is never mutated", () => {
  const data = sampleInput();
  const snapshot = JSON.stringify(data);
  buildTastePack(data, {
    exportedAt: FIXED_AT,
    manualExclusions: "已看未标A",
    warnings: ["额外告警"],
  });
  assert.equal(JSON.stringify(data), snapshot);
});

test("integration with parseListPage fixtures: decoded entities, tags and shortfall warnings", async () => {
  const moviePage1 = await readFile(
    new URL("./fixtures/movie-collect-page1.html", import.meta.url),
    "utf8",
  );
  const lastMissing = await readFile(
    new URL("./fixtures/movie-collect-last-missing.html", import.meta.url),
    "utf8",
  );
  const bookWish = await readFile(
    new URL("./fixtures/book-wish-normal.html", import.meta.url),
    "utf8",
  );

  const page1 = parseListPage(
    moviePage1,
    "https://movie.douban.com/people/sample-user/collect?start=0&sort=time&rating=all&filter=all&mode=list",
  );
  const lastPage = parseListPage(
    lastMissing,
    "https://movie.douban.com/people/sample-user/collect?start=3&sort=time&rating=all&filter=all&mode=list",
  );
  const wishPage = parseListPage(
    bookWish,
    "https://book.douban.com/people/sample-user/wish?start=0&sort=time&rating=all&filter=all&mode=list",
  );

  const pack = buildTastePack(
    {
      movieCollect: {
        expectedCount: page1.expectedCount + lastPage.expectedCount,
        items: [...page1.items, ...lastPage.items],
      },
      bookWish: { expectedCount: wishPage.expectedCount, items: wishPage.items },
    },
    { exportedAt: FIXED_AT },
  );
  const json = JSON.parse(pack.json);

  assert.equal(json.expected_count, 10);
  assert.equal(json.parsed_count, 8);
  assert.equal(json.missing_count, 2);
  assert.equal(json.complete, false);
  assert.ok(json.warnings.some((warning) => /看过的电影 缺少 2 条记录/.test(warning)));
  assert.equal(json.records.movie_collect[2].title, "雨夜侦探 & 钟表匠");
  assert.deepEqual(json.records.movie_collect[2].tags, ["悬疑", "推理"]);
  assert.equal(json.records.movie_collect[2].comment, "结构精巧 & 细节扎实，值得二刷。");
  assert.deepEqual(json.records.book_wish[0].tags, ["科普", "物理"]);
  assert.match(pack.summaryMarkdown, /看过的电影可能少了 2 条/);
  assert.doesNotMatch(pack.summaryMarkdown, /expected_count|parsed_count|missing_count|complete/);
  assert.match(pack.csv, /雨夜侦探 & 钟表匠,4,2025-08-19/);
});

test("default formatTasteSummary never truncates highlights, tags, wishes or rating buckets", () => {
  const make = (count, prefix, rating, extra = {}) =>
    Array.from({ length: count }, (_, index) =>
      item(`${prefix}${index}`, {
        rating,
        date: "2025-01-02",
        tags: [`${prefix}标签${index}`],
        ...extra,
      }),
    );
  const data = {
    movieCollect: {
      items: [
        ...make(12, "五星", 5),
        ...make(10, "四星", 4),
        ...make(7, "三星", 3),
        ...make(6, "低分", 2),
        ...make(9, "未评分", null),
      ],
    },
    bookCollect: { items: [...make(4, "书五星", 5), ...make(3, "书未评分", null)] },
    movieWish: { items: make(70, "想看片", null) },
    bookWish: { items: make(20, "想读书", null) },
  };
  const md = formatTasteSummary(data);

  assert.equal((md.match(/^- 五星\d+（/gm) ?? []).length, 12);
  assert.equal((md.match(/^- 四星\d+（/gm) ?? []).length, 10);
  assert.equal((md.match(/^- 三星\d+（/gm) ?? []).length, 7);
  assert.equal((md.match(/^- 低分\d+（/gm) ?? []).length, 6);
  assert.equal((md.match(/^- 未评分\d+（/gm) ?? []).length, 9);
  assert.match(md, /书未评分2（未评分｜2025-01-02｜书未评分标签2）/);
  assert.match(md, /五星标签11 ×1/);
  assert.match(md, /想读书标签19 ×1/);
  assert.match(md, /想看片0、想看片1、/);
  assert.ok(md.includes("想看片69"));
  assert.doesNotMatch(md, /其余 \d+ 项略|另有 \d+ 条未展开/);

  const clipped = formatTasteSummary(data, {
    maxHighlights: 0,
    maxTags: 0,
    maxWishTitles: 0,
  });
  assert.doesNotMatch(clipped, /^- 五星\d+/m);
  assert.match(clipped, /- （暂无标签）/);
  assert.match(clipped, /（其余 \d+ 项略）/);
});

test("wish lists merge exact duplicate titles with ×N while keeping original entry totals", () => {
  const data = {
    movieWish: {
      expectedCount: 5,
      items: [
        item("重名片"),
        item("另一部"),
        item("重名片"),
        item("重名片"),
        item("另一部"),
      ],
    },
    bookWish: {
      expectedCount: 3,
      items: [item("重名书"), item("重名书"), item("别的书")],
    },
  };
  const md = formatTasteSummary(data);
  assert.match(md, /看过的电影 0 条｜想看的电影 5 条｜读过的书 0 条｜想读的书 3 条（合计 8 条）/);
  assert.match(md, /- 想看的电影（5 条，去重后 2 个标题）：\n- 重名片 ×3、另一部 ×2/);
  assert.match(md, /- 想读的书（3 条，去重后 2 个标题）：\n- 重名书 ×2、别的书/);

  const clipped = formatTasteSummary(data, { maxWishTitles: 1 });
  assert.match(clipped, /- 重名片 ×3（其余 1 项略）/);
});

test("3★ and unrated records keep concise metadata without posters or long intros", () => {
  const longIntro = `2019 / 剧情 / ${"很长的剧情简介".repeat(30)}`;
  const data = {
    movieCollect: {
      items: [
        item("三星样本", {
          rating: 3,
          date: "2025-03-04",
          info: longIntro,
          comment: "还可以",
          tags: ["剧情"],
          poster: "https://img.example.com/cover.jpg",
          link: "https://movie.douban.com/subject/123/",
        }),
        item("未评分样本", {
          rating: null,
          date: "2025-04-05",
          comment: "随手标记",
          tags: ["日常"],
        }),
      ],
    },
    bookCollect: {
      items: [
        item("三星书样本", { rating: 3, date: "2025-05-06", tags: ["随笔"] }),
        item("未评分书样本", { rating: null, info: "2019 / 散文" }),
      ],
    },
  };
  const md = formatTasteSummary(data);
  const moviePart = md.split("## 看过的电影（2 部）")[1].split("## 读过的书（2 本）")[0];
  const bookPart = md.split("## 读过的书（2 本）")[1].split("## 标签频次")[0];

  assert.match(moviePart, /### 三星记录（3★）\n- 三星样本 —— 还可以（3★｜2019｜2025-03-04｜剧情）/);
  assert.match(moviePart, /### 未评分记录\n- 未评分样本 —— 随手标记（未评分｜2025-04-05｜日常）/);
  assert.match(bookPart, /### 三星记录（3★）\n- 三星书样本（3★｜2025-05-06｜随笔）/);
  assert.match(bookPart, /### 未评分记录\n- 未评分书样本（未评分｜2019）/);
  assert.doesNotMatch(md, /img\.example\.com|subject\/123|很长的剧情简介很长的剧情简介很长的剧情简介/);
});

test("buildScenarioPrompts returns five short scenario openers paired with the full Markdown archive", () => {
  const data = sampleInput();
  const prompts = buildScenarioPrompts(data, { manualExclusions: "已看未标A" });
  assert.deepEqual(Object.keys(prompts).sort(), [
    "annualReview",
    "backlog",
    "roast",
    "selfExplore",
    "tonight",
  ]);

  for (const [name, text] of Object.entries(prompts)) {
    assert.ok(text.length >= 150 && text.length <= 300, `${name} length=${text.length}`);
    assert.match(text, /douban-taste-summary\.md/);
    assert.doesNotMatch(text, /schema_version|expected_count|parsed_count|missing_count|<system>/);
  }
  assert.match(prompts.tonight, /想看的电影/);
  assert.match(prompts.tonight, /清单内捞片/);
  assert.match(prompts.tonight, /清单外新推荐/);
  assert.match(prompts.tonight, /看过的电影/);
  assert.match(prompts.tonight, /低分雷区/);
  assert.match(prompts.tonight, /手动排除清单/);
  assert.match(prompts.backlog, /想看的电影/);
  assert.match(prompts.backlog, /想读的书/);
  assert.match(prompts.backlog, /心情/);
  assert.match(prompts.backlog, /时间/);
  assert.match(prompts.backlog, /3 部/);
  assert.match(prompts.roast, /毒舌/);
  assert.match(prompts.roast, /盲区/);
  assert.match(prompts.roast, /高频标签/);
  assert.deepEqual(prompts, buildScenarioPrompts(data, { manualExclusions: "已看未标A" }));

  const pack = buildTastePack(data, {
    exportedAt: FIXED_AT,
    manualExclusions: "已看未标A",
  });
  assert.deepEqual(Object.keys(pack).sort(), [
    "csv",
    "json",
    "prompt",
    "scenarioPrompts",
    "stats",
    "summaryMarkdown",
  ]);
  assert.deepEqual(pack.scenarioPrompts, prompts);
  assert.equal(formatSummaryMd, formatTasteSummary);
  assert.equal(formatJson, buildRecordsJson);
  assert.equal(formatCsv, buildRecordsCsv);
  assert.equal(formatRecommendationPrompt, buildRecommendationPrompt);
  assert.equal(formatterDefault.buildScenarioPrompts, buildScenarioPrompts);
  assert.equal(formatterDefault.SCHEMA_VERSION, SCHEMA_VERSION);
  assert.deepEqual(formatterDefault.LIST_KEYS, LIST_KEYS);
  assert.equal(LIST_LABELS.movie_collect, "看过的电影");
});

test("roast sharpens into a witty critique of rating contrast, tag pickiness, wish hoarding and blind spots", () => {
  const roast = buildScenarioPrompts(sampleInput()).roast;

  assert.match(roast, /毒舌锐评/);
  assert.match(roast, /犀利幽默/);
  assert.match(roast, /评分反差/);
  assert.match(roast, /5★/);
  assert.match(roast, /1–2★/);
  assert.match(roast, /全部高频标签、评分与短评/);
  assert.doesNotMatch(roast, /科幻、叙事、样本/);
  assert.match(roast, /标签偏食/);
  assert.match(roast, /「想看 \/ 想读」囤了却不看/);
  assert.match(roast, /审美盲区/);
  assert.match(roast, /最可能真香、一个最可能打脸/);
  assert.match(roast, /只依据档案说话，别编造/);
  assert.doesNotMatch(roast, /300 字内|一两句|字以内/);
  assert.equal(/<system>|<<|\[INST\]/.test(roast), false);
});

test("annualReview asks for a private year-end report grounded in the full archive", () => {
  const annualReview = buildScenarioPrompts(sampleInput()).annualReview;

  assert.match(annualReview, /douban-taste-summary\.md/);
  assert.match(annualReview, /私人年终报告/);
  assert.match(annualReview, /时间跨度/);
  assert.match(annualReview, /口味变化轨迹/);
  assert.match(annualReview, /高频情绪与主题暗线/);
  assert.match(annualReview, /5★ 与 1–2★ 的反差/);
  assert.match(annualReview, /年度关键词/);
  assert.match(annualReview, /最值得重温的作品/);
  assert.match(annualReview, /一段总结词/);
  assert.match(annualReview, /只依据档案里的标记与短评，不编造/);
  assert.doesNotMatch(annualReview, /400 字内|一两句|字以内/);
  assert.equal(/<system>|<<|\[INST\]/.test(annualReview), false);
});

test("selfExplore separates record facts from inferences and forbids clinical diagnosis", () => {
  const selfExplore = buildScenarioPrompts(sampleInput()).selfExplore;

  assert.match(selfExplore, /douban-taste-summary\.md/);
  assert.match(selfExplore, /电影与书/);
  assert.match(selfExplore, /母题/);
  assert.match(selfExplore, /向往/);
  assert.match(selfExplore, /逃避或回避/);
  assert.match(selfExplore, /3 个值得诚实面对的自我提问/);
  assert.match(selfExplore, /「记录里的事实」与「基于标记的推测」分开标注/);
  assert.match(selfExplore, /不做临床心理诊断/);
  assert.match(selfExplore, /只依据档案说话/);
  assert.doesNotMatch(selfExplore, /300 字内|一两句|字以内/);
  assert.equal(/<system>|<<|\[INST\]/.test(selfExplore), false);
});

test("all five scenario prompts stay short and clean even with empty input", () => {
  const prompts = buildScenarioPrompts({});
  assert.deepEqual(Object.keys(prompts).sort(), [
    "annualReview",
    "backlog",
    "roast",
    "selfExplore",
    "tonight",
  ]);
  for (const [name, text] of Object.entries(prompts)) {
    assert.ok(text.length >= 150 && text.length <= 300, `${name} length=${text.length}`);
    assert.match(text, /douban-taste-summary\.md/);
    assert.doesNotMatch(text, /undefined|NaN|schema_version|expected_count|parsed_count|missing_count|<system>/);
  }
});

test("scenario prompts keep five scenes with no word or sentence limits and no hardcoded user tags", () => {
  const prompts = buildScenarioPrompts(sampleInput());
  assert.deepEqual(Object.keys(prompts), [
    "tonight",
    "backlog",
    "roast",
    "annualReview",
    "selfExplore",
  ]);
  for (const [name, text] of Object.entries(prompts)) {
    assert.doesNotMatch(text, /\d+\s*字以内|[0-9]+\s*字内|字内|一两句|句以内/, `${name} has a length limit`);
    assert.doesNotMatch(text, /科幻、叙事、样本/, `${name} hardcodes sample tags`);
  }
  assert.match(prompts.tonight, /全部高频标签、评分与短评/);
  assert.match(prompts.roast, /全部高频标签、评分与短评/);
});
