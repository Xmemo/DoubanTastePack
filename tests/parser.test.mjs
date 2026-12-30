import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { ParserError, parseListPage } from "../src/core/parser.mjs";

async function loadFixture(name) {
  return readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

const MOVIE_COLLECT_URL =
  "https://movie.douban.com/people/sample-user/collect?start=0&sort=time&rating=all&filter=all&mode=list";
const BOOK_WISH_URL =
  "https://book.douban.com/people/sample-user/wish?start=0&sort=time&rating=all&filter=all&mode=list";

test("normal movie page: expectedCount, full items with rating/tags/comment/poster, and next page", async () => {
  const html = await loadFixture("movie-collect-page1.html");
  const result = parseListPage(html, MOVIE_COLLECT_URL);

  assert.equal(result.expectedCount, 4);
  assert.equal(result.items.length, 3);
  assert.equal(
    result.nextPageUrl,
    "https://movie.douban.com/people/sample-user/collect?start=3&sort=time&rating=all&filter=all&mode=list",
  );

  assert.deepEqual(result.items[0], {
    title: "星际漫游样本 / Sample Space Odyssey",
    rating: 5,
    date: "2025-11-08",
    info: "2024 / 科幻 / 悬疑 / 示例导演A",
    comment: "节奏克制，收尾余韵很长。",
    tags: ["科幻", "叙事", "样本"],
    poster:
      "https://img1.doubanio.com/view/photo/s_ratio_poster/public/p1000001.jpg",
    link: "https://movie.douban.com/subject/1000001/",
  });

  // HTML entities in titles/comments must be decoded.
  assert.equal(result.items[2].title, "雨夜侦探 & 钟表匠");
  assert.equal(result.items[2].rating, 4);
  assert.deepEqual(result.items[2].tags, ["悬疑", "推理"]);
  assert.equal(result.items[2].comment, "结构精巧 & 细节扎实，值得二刷。");
});

test("no rating: unrated item has rating null and empty tags/comment", async () => {
  const html = await loadFixture("movie-collect-page1.html");
  const result = parseListPage(html, MOVIE_COLLECT_URL);

  assert.deepEqual(result.items[1], {
    title: "海边旧书店样本",
    rating: null,
    date: "2025-10-02",
    info: "2023 / 剧情 / 日常 / 示例导演B",
    comment: "",
    tags: [],
    poster:
      "https://img1.doubanio.com/view/photo/s_ratio_poster/public/p1000002.jpg",
    link: "https://movie.douban.com/subject/1000002/",
  });
});

test("book wish page: book subject links, tags/comment, no next page", async () => {
  const html = await loadFixture("book-wish-normal.html");
  const result = parseListPage(html, BOOK_WISH_URL);

  assert.equal(result.expectedCount, 2);
  assert.equal(result.items.length, 2);
  assert.equal(result.nextPageUrl, null);

  assert.deepEqual(result.items[0], {
    title: "时间简史样本集",
    rating: null,
    date: "2025-11-20",
    info: "示例作者甲 / 示例出版社 / 2024-05",
    comment: "留到周末慢慢读。",
    tags: ["科普", "物理"],
    poster:
      "https://img2.doubanio.com/view/subject/s/public/s2000001.jpg",
    link: "https://book.douban.com/subject/2000001/",
  });
  assert.equal(result.items[1].title, "城市漫步手记样本");
  assert.equal(result.items[1].rating, null);
  assert.deepEqual(result.items[1].tags, []);
  assert.equal(result.items[1].comment, "");
});

test("invalid links are filtered: only the canonical subject link survives", async () => {
  const html = await loadFixture("invalid-links.html");
  const result = parseListPage(html, MOVIE_COLLECT_URL);

  assert.equal(result.expectedCount, 3);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, "合法链接样本电影");
  assert.equal(result.items[0].rating, 4);
  assert.equal(
    result.items[0].link,
    "https://movie.douban.com/subject/1000099/",
  );
});

test("other non-canonical subject links are filtered (http, other subdomain, bad id, extra path/query)", () => {
  const item = (href, title) => `
    <li class="item">
      <div class="item-show">
        <div class="title"><a href="${href}">${title}</a></div>
        <div class="date">2025-11-01</div>
      </div>
    </li>`;
  const html = `<!DOCTYPE html><html><head><title>sample-user 看过的电影(6)</title></head><body>
    <h1>sample-user 看过的电影(6)</h1>
    <ul class="list-view">
      ${item("https://movie.douban.com/subject/1000100/", "合法样本")}
      ${item("http://movie.douban.com/subject/1000101/", "明文协议样本")}
      ${item("https://music.douban.com/subject/1000102/", "错误子域样本")}
      ${item("https://movie.douban.com/subject/abc/", "非数字编号样本")}
      ${item("https://movie.douban.com/subject/1000103/extra", "额外路径样本")}
      ${item("https://movie.douban.com/subject/1000104/?from=feed", "查询串样本")}
    </ul></body></html>`;

  const result = parseListPage(html, MOVIE_COLLECT_URL);
  assert.deepEqual(
    result.items.map((entry) => entry.title),
    ["合法样本"],
  );
});

test("login wall throws ParserError with LOGIN_REQUIRED code", async () => {
  const html = await loadFixture("login-wall.html");

  assert.throws(
    () => parseListPage(html, MOVIE_COLLECT_URL),
    (error) => {
      assert.ok(error instanceof ParserError);
      assert.equal(error.code, "LOGIN_REQUIRED");
      return true;
    },
  );
});

test("captcha / security verification page throws ParserError with CAPTCHA_REQUIRED code", async () => {
  const html = await loadFixture("captcha-wall.html");

  assert.throws(
    () => parseListPage(html, MOVIE_COLLECT_URL),
    (error) => {
      assert.ok(error instanceof ParserError);
      assert.equal(error.code, "CAPTCHA_REQUIRED");
      return true;
    },
  );

  // The same wall served from sec.douban.com is also a captcha error.
  assert.throws(
    () =>
      parseListPage(
        html,
        "https://sec.douban.com/misc/sorry?mode=list",
      ),
    (error) => {
      assert.ok(error instanceof ParserError);
      assert.equal(error.code, "CAPTCHA_REQUIRED");
      return true;
    },
  );
});

test("cross-origin next page throws ParserError with INVALID_NEXT_PAGE_URL code", async () => {
  const html = await loadFixture("external-next-page.html");

  assert.throws(
    () => parseListPage(html, MOVIE_COLLECT_URL),
    (error) => {
      assert.ok(error instanceof ParserError);
      assert.equal(error.code, "INVALID_NEXT_PAGE_URL");
      assert.equal(error.reason, "origin_mismatch");
      return true;
    },
  );
});

test("cross-path next page throws ParserError with INVALID_NEXT_PAGE_URL code", async () => {
  const html = await loadFixture("cross-path-next-page.html");

  assert.throws(
    () => parseListPage(html, MOVIE_COLLECT_URL),
    (error) => {
      assert.ok(error instanceof ParserError);
      assert.equal(error.code, "INVALID_NEXT_PAGE_URL");
      assert.equal(error.reason, "path_mismatch");
      return true;
    },
  );
});

test("last page missing 1 item: expectedCount=4 but only 3 items and no next page", async () => {
  const html = await loadFixture("movie-collect-last-missing.html");
  const result = parseListPage(html, MOVIE_COLLECT_URL);

  assert.equal(result.expectedCount, 4);
  assert.equal(result.items.length, 3);
  // No next link on the last page, so the shortfall is detectable by
  // comparing expectedCount against items.length.
  assert.equal(result.nextPageUrl, null);
  assert.notEqual(result.items.length, result.expectedCount);
  assert.equal(result.items[0].title, "北风列车样本");
  assert.equal(result.items[0].rating, 5);
  assert.deepEqual(result.items[0].tags, ["公路片"]);
  assert.equal(result.items[1].rating, 3);
  assert.equal(result.items[2].poster, null);
});

test("manifest keeps MV3 minimal permissions and douban-only host access", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../manifest.json", import.meta.url), "utf8"),
  );

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(new Set(manifest.permissions), new Set(["storage", "downloads"]));
  assert.deepEqual(manifest.host_permissions, ["https://*.douban.com/*"]);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.equal(manifest.content_scripts, undefined);
});
