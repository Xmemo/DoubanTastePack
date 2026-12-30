import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  CRAWL_ERROR_CODES,
  DEFAULT_MAX_MISSING,
  MIN_DELAY_MS,
  SUPPORTED_LIST_KEYS,
  buildListUrl,
  computeDelayMs,
  crawlList,
  crawlLists,
  resolveDelayRange,
} from "../src/core/crawler.mjs";

async function loadFixture(name) {
  return readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

function makeListPage({
  host = "movie.douban.com",
  path = "/people/sample-user/collect",
  heading,
  count,
  items,
  nextHref = null,
}) {
  const itemMarkup = items
    .map(
      ({ link, name }) => `
      <li class="item">
        <div class="item-show">
          <div class="title"><a href="${link}">${name}</a></div>
          <div class="date">2025-11-01</div>
        </div>
      </li>`,
    )
    .join("");
  const nextMarkup = nextHref
    ? `<span class="next"><a href="${nextHref}">后页&gt;</a></span>`
    : `<span class="next">后页&gt;</span>`;
  return `<!DOCTYPE html><html><head><title>${heading}(${count})</title></head><body>
    <h1>${heading}(${count})</h1>
    <ul class="list-view">${itemMarkup}</ul>
    <div class="paginator">
      ${nextMarkup}
      <span class="count">(共${count}条)</span>
    </div>
  </body></html>`;
}

function makeTwoPageRoutes(listKey, heading, count, page1Titles, page2Titles) {
  const url1 = buildListUrl(listKey, "sample-user", { start: 0 });
  const url2 = buildListUrl(listKey, "sample-user", { start: 2 });
  const parsedUrl2 = new URL(url2);
  const nextHref = `${parsedUrl2.pathname}${parsedUrl2.search}`;

  const media = listKey.startsWith("movie") ? "movie" : "book";
  const item = (title, index) => ({
    name: title,
    link: `https://${media}.douban.com/subject/${1000000 + index}/`,
  });

  return {
    urls: [url1, url2],
    routes: {
      [url1]: makeListPage({
        host: `${media}.douban.com`,
        path: `/people/sample-user/${listKey.split("-")[1]}`,
        heading,
        count,
        items: page1Titles.map((title, index) => item(title, index + 1)),
        nextHref,
      }),
      [url2]: makeListPage({
        host: `${media}.douban.com`,
        path: `/people/sample-user/${listKey.split("-")[1]}`,
        heading,
        count,
        items: page2Titles.map((title, index) =>
          item(title, page1Titles.length + index + 1),
        ),
      }),
    },
  };
}

function createMockFetch(resolveResponse) {
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const fetchImpl = async (url, init) => {
    const href = typeof url === "string" ? url : url.href;
    calls.push({ url: href, init });
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (init?.signal?.aborted) {
        throw init.signal.reason ?? new DOMException("Aborted", "AbortError");
      }
      const entry = await resolveResponse(href, init);
      if (entry === undefined) {
        return { status: 404, ok: false, url: href, text: async () => "Not Found" };
      }
      if (typeof entry === "string") {
        return { status: 200, ok: true, url: href, text: async () => entry };
      }
      if (typeof entry === "function") return entry(href, init);
      return { url: href, ...entry };
    } finally {
      inFlight -= 1;
    }
  };

  return { fetchImpl, calls, get maxInFlight() { return maxInFlight; } };
}

function createMockSleep(onSleep) {
  const delays = [];
  const sleepImpl = async (ms, signal) => {
    delays.push(ms);
    if (onSleep) await onSleep({ ms, count: delays.length, signal });
  };
  return { sleepImpl, delays };
}

function blockedResponse(status, extra = {}) {
  return {
    status,
    ok: false,
    text: async () => "",
    ...extra,
  };
}

const MOVIE_COLLECT_START =
  "https://movie.douban.com/people/sample-user/collect?start=0&sort=time&rating=all&filter=all&mode=list";
const BOOK_WISH_START =
  "https://book.douban.com/people/sample-user/wish?start=0&sort=time&rating=all&filter=all&mode=list";

test("multi-page normal crawl: strictly sequential across all four lists with 2-4s delays", async () => {
  const headings = {
    "movie-collect": "sample-user 看过的电影",
    "movie-wish": "sample-user 想看的电影",
    "book-collect": "sample-user 读过的书",
    "book-wish": "sample-user 想读的书",
  };
  const routes = {};
  const expectedUrls = [];
  for (const key of SUPPORTED_LIST_KEYS) {
    const twoPage = makeTwoPageRoutes(
      key,
      headings[key],
      3,
      [`${key} 第一条`, `${key} 第二条`],
      [`${key} 第三条`],
    );
    Object.assign(routes, twoPage.routes);
    expectedUrls.push(...twoPage.urls);
  }

  const mockFetch = createMockFetch((url) => routes[url]);
  const mockSleep = createMockSleep();

  const result = await crawlLists({
    userId: "sample-user",
    fetch: mockFetch.fetchImpl,
    sleep: mockSleep.sleepImpl,
    minDelayMs: 2000,
    maxDelayMs: 4000,
    random: () => 0.5,
  });

  assert.equal(result.complete, true);
  assert.equal(mockFetch.maxInFlight, 1);
  assert.deepEqual(
    mockFetch.calls.map((call) => call.url),
    expectedUrls,
  );
  assert.equal(mockSleep.delays.length, 4);
  for (const delay of mockSleep.delays) {
    assert.ok(delay >= 2000 && delay <= 4000, `delay out of range: ${delay}`);
  }

  assert.equal(result.lists.length, 4);
  for (const key of SUPPORTED_LIST_KEYS) {
    const list = result.byKey[key];
    assert.equal(list.key, key);
    assert.equal(list.complete, true);
    assert.equal(list.expected_count, 3);
    assert.equal(list.parsed_count, 3);
    assert.equal(list.missing_count, 0);
    assert.equal(list.pages, 2);
    assert.deepEqual(list.warnings, []);
    assert.equal(list.error, null);
    assert.deepEqual(
      list.items.map((item) => item.title),
      [`${key} 第一条`, `${key} 第二条`, `${key} 第三条`],
    );
    // Array and keyed lookups refer to the same per-list record.
    assert.equal(result.lists[key], list);
  }
});

test("delay lower bound is hard-locked at 1000ms even with misconfigured options", async () => {
  assert.equal(MIN_DELAY_MS, 1000);
  assert.deepEqual(resolveDelayRange({ minDelayMs: 0, maxDelayMs: 500 }), {
    minDelayMs: 1000,
    maxDelayMs: 1000,
  });
  assert.deepEqual(resolveDelayRange({ minDelayMs: -200, maxDelayMs: 2000 }), {
    minDelayMs: 1000,
    maxDelayMs: 2000,
  });
  assert.deepEqual(resolveDelayRange({ minDelayMs: 2500, maxDelayMs: 1500 }), {
    minDelayMs: 2500,
    maxDelayMs: 2500,
  });
  assert.equal(computeDelayMs({ minDelayMs: 0, maxDelayMs: 100 }, () => 0), 1000);
  assert.equal(computeDelayMs({ minDelayMs: 0, maxDelayMs: 100 }, () => 1), 1000);

  const twoPage = makeTwoPageRoutes(
    "movie-collect",
    "sample-user 看过的电影",
    3,
    ["第一条", "第二条"],
    ["第三条"],
  );
  const mockFetch = createMockFetch((url) => twoPage.routes[url]);
  const mockSleep = createMockSleep();

  const result = await crawlLists({
    lists: ["movie-collect"],
    userId: "sample-user",
    fetch: mockFetch.fetchImpl,
    sleep: mockSleep.sleepImpl,
    minDelayMs: 0,
    maxDelayMs: 100,
    random: () => 0,
  });

  assert.equal(result.complete, true);
  assert.deepEqual(mockSleep.delays, [1000]);
});

test("AbortSignal cancels during sleep and before fetch with partial data retained", async () => {
  const twoPage = makeTwoPageRoutes(
    "movie-collect",
    "sample-user 看过的电影",
    3,
    ["第一条", "第二条"],
    ["第三条"],
  );
  const controller = new AbortController();
  const mockFetch = createMockFetch((url) => twoPage.routes[url]);
  const mockSleep = createMockSleep(() => controller.abort());

  await assert.rejects(
    () =>
      crawlLists({
        lists: ["movie-collect", "book-wish"],
        userId: "sample-user",
        fetch: mockFetch.fetchImpl,
        sleep: mockSleep.sleepImpl,
        signal: controller.signal,
      }),
    (error) => {
      assert.equal(error.name, "AbortError");
      assert.equal(error.crawlResult.lists[0].complete, false);
      assert.equal(error.crawlResult.lists[0].items.length, 2);
      assert.ok(
        error.crawlResult.lists[0].warnings.some((warning) => /Aborted/i.test(warning)),
      );
      assert.equal(error.crawlResult.lists[1].pages, 0);
      return true;
    },
  );

  assert.equal(mockFetch.calls.length, 1);
  assert.equal(mockFetch.maxInFlight, 1);

  const preAborted = new AbortController();
  preAborted.abort();
  const unusedFetch = createMockFetch((url) => twoPage.routes[url]);
  const unusedSleep = createMockSleep();
  await assert.rejects(
    () =>
      crawlLists({
        lists: ["movie-collect"],
        userId: "sample-user",
        fetch: unusedFetch.fetchImpl,
        sleep: unusedSleep.sleepImpl,
        signal: preAborted.signal,
      }),
    (error) => error.name === "AbortError",
  );
  assert.equal(unusedFetch.calls.length, 0);
  assert.equal(unusedSleep.delays.length, 0);

  // Abort also interrupts a signal-unaware injected fetch that never settles.
  const hangingController = new AbortController();
  const hangingFetch = createMockFetch(async (url) => {
    if (url === MOVIE_COLLECT_START) {
      return new Promise(() => {});
    }
    return twoPage.routes[url];
  });
  const hangingSleep = createMockSleep();
  const abortTimer = setTimeout(() => hangingController.abort(), 0);
  try {
    await assert.rejects(
      () =>
        crawlLists({
          lists: ["movie-collect"],
          userId: "sample-user",
          fetch: hangingFetch.fetchImpl,
          sleep: hangingSleep.sleepImpl,
          signal: hangingController.signal,
        }),
      (error) => {
        assert.equal(error.name, "AbortError");
        assert.equal(error.crawlResult.lists[0].complete, false);
        return true;
      },
    );
  } finally {
    clearTimeout(abortTimer);
  }
  assert.equal(hangingFetch.calls.length, 1);
});

test("HTTP 302 / 401 / 403 / 429 and login/captcha walls stop the current list immediately without retry", async () => {
  const loginHtml = await loadFixture("login-wall.html");
  const captchaHtml = await loadFixture("captcha-wall.html");
  const bookWishHtml = await loadFixture("book-wish-normal.html");

  const cases = [
    {
      name: "302 redirect",
      response: blockedResponse(302, {
        headers: { get: (name) => (name.toLowerCase() === "location" ? "https://sec.douban.com/misc/sorry" : null) },
      }),
      code: CRAWL_ERROR_CODES.REDIRECT_BLOCKED,
      status: 302,
    },
    {
      name: "401 unauthorized",
      response: blockedResponse(401),
      code: CRAWL_ERROR_CODES.HTTP_BLOCKED,
      status: 401,
    },
    {
      name: "403 forbidden",
      response: blockedResponse(403),
      code: CRAWL_ERROR_CODES.HTTP_BLOCKED,
      status: 403,
    },
    {
      name: "429 too many requests",
      response: blockedResponse(429),
      code: CRAWL_ERROR_CODES.HTTP_BLOCKED,
      status: 429,
    },
    {
      name: "login wall HTML",
      response: loginHtml,
      code: CRAWL_ERROR_CODES.LOGIN_REQUIRED,
      status: null,
    },
    {
      name: "captcha wall HTML",
      response: captchaHtml,
      code: CRAWL_ERROR_CODES.CAPTCHA_REQUIRED,
      status: null,
    },
    {
      name: "auto-followed redirect to security host",
      response: {
        status: 200,
        ok: true,
        redirected: true,
        url: "https://sec.douban.com/misc/sorry",
        text: async () => captchaHtml,
      },
      code: CRAWL_ERROR_CODES.REDIRECT_BLOCKED,
      status: 200,
    },
  ];

  for (const { name, response, code, status } of cases) {
    const mockFetch = createMockFetch((url) =>
      url === MOVIE_COLLECT_START ? response : bookWishHtml,
    );
    const mockSleep = createMockSleep();

    const result = await crawlLists({
      lists: ["movie-collect", "book-wish"],
      userId: "sample-user",
      fetch: mockFetch.fetchImpl,
      sleep: mockSleep.sleepImpl,
      minDelayMs: 2000,
      maxDelayMs: 4000,
    });

    const failed = result.byKey["movie-collect"];
    assert.equal(failed.complete, false, name);
    assert.equal(failed.error.code, code, name);
    assert.equal(failed.errorStatus, status, name);
    assert.equal(failed.items.length, 0, name);
    assert.equal(
      mockFetch.calls.filter((call) => call.url === MOVIE_COLLECT_START).length,
      1,
      `${name} must not retry`,
    );
    assert.equal(mockSleep.delays.length, 0, `${name} must not sleep/retry`);

    const healthy = result.byKey["book-wish"];
    assert.equal(healthy.complete, true, name);
    assert.equal(healthy.parsed_count, 2, name);
    assert.equal(healthy.items[0].title, "时间简史样本集", name);
    assert.equal(result.complete, false, name);
  }
});

test("missing tolerance on last page saves collected items with complete=false, missing_count and warnings", async () => {
  const lastMissingHtml = await loadFixture("movie-collect-last-missing.html");
  const mockFetch = createMockFetch(() => lastMissingHtml);
  const mockSleep = createMockSleep();

  const result = await crawlLists({
    lists: ["movie-collect"],
    userId: "sample-user",
    fetch: mockFetch.fetchImpl,
    sleep: mockSleep.sleepImpl,
  });

  const list = result.byKey["movie-collect"];
  assert.equal(list.expected_count, 4);
  assert.equal(list.parsed_count, 3);
  assert.equal(list.missing_count, 1);
  assert.equal(DEFAULT_MAX_MISSING, 5);
  assert.equal(list.complete, false);
  assert.equal(list.error, null);
  assert.equal(list.items.length, 3);
  assert.equal(list.items[0].title, "北风列车样本");
  assert.ok(list.warnings.some((warning) => /missing 1 of 4/i.test(warning)));
  assert.ok(
    list.warnings.some((warning) => /within maxMissing=5/i.test(warning)),
  );
  assert.equal(mockFetch.calls.length, 1);

  // Multi-page shortfall: 2 + 3 = 5 parsed against expected 6 (missing 1).
  const page1 = makeListPage({
    heading: "sample-user 看过的电影",
    count: 6,
    items: [
      { name: "第一页甲", link: "https://movie.douban.com/subject/3000001/" },
      { name: "第一页乙", link: "https://movie.douban.com/subject/3000002/" },
    ],
    nextHref: "/people/sample-user/collect?start=2&mode=list",
  });
  const page2 = makeListPage({
    heading: "sample-user 看过的电影",
    count: 6,
    items: [
      { name: "第二页甲", link: "https://movie.douban.com/subject/3000003/" },
      { name: "第二页乙", link: "https://movie.douban.com/subject/3000004/" },
      { name: "第二页丙", link: "https://movie.douban.com/subject/3000005/" },
    ],
  });
  const routes = {
    [MOVIE_COLLECT_START]: page1,
    "https://movie.douban.com/people/sample-user/collect?start=2&mode=list": page2,
  };
  const multiFetch = createMockFetch((url) => routes[url]);
  const multiSleep = createMockSleep();

  const multi = await crawlList("movie-collect", {
    userId: "sample-user",
    fetch: multiFetch.fetchImpl,
    sleep: multiSleep.sleepImpl,
    random: () => 0,
  });
  assert.equal(multi.expected_count, 6);
  assert.equal(multi.parsed_count, 5);
  assert.equal(multi.missing_count, 1);
  assert.equal(multi.complete, false);
  assert.equal(multi.warnings.length, 1);
  assert.deepEqual(multiSleep.delays, [2000]);

  // Shortfall larger than maxMissing is still reported honestly.
  const strict = await crawlList("movie-collect", {
    userId: "sample-user",
    fetch: createMockFetch(() => lastMissingHtml).fetchImpl,
    sleep: createMockSleep().sleepImpl,
    maxMissing: 0,
  });
  assert.equal(strict.missing_count, 1);
  assert.equal(strict.complete, false);
  assert.ok(strict.warnings.some((warning) => /exceeds maxMissing=0/i.test(warning)));
});

test("single list failure keeps partial items from that list and all other completed lists", async () => {
  const firstPage = makeListPage({
    heading: "sample-user 看过的电影",
    count: 4,
    items: [
      { name: "容错甲", link: "https://movie.douban.com/subject/4000001/" },
      { name: "容错乙", link: "https://movie.douban.com/subject/4000002/" },
    ],
    nextHref: "/people/sample-user/collect?start=2&mode=list",
  });
  const bookWishHtml = await loadFixture("book-wish-normal.html");
  const bookCollectHtml = makeListPage({
    host: "book.douban.com",
    path: "/people/sample-user/collect",
    heading: "sample-user 读过的书",
    count: 3,
    items: [
      { name: "读书甲", link: "https://book.douban.com/subject/6000001/" },
      { name: "读书乙", link: "https://book.douban.com/subject/6000002/" },
      { name: "读书丙", link: "https://book.douban.com/subject/6000003/" },
    ],
  });
  const routes = {
    [MOVIE_COLLECT_START]: firstPage,
    "https://movie.douban.com/people/sample-user/collect?start=2&mode=list":
      blockedResponse(429),
    [BOOK_WISH_START]: bookWishHtml,
    [buildListUrl("book-collect", "sample-user")]: bookCollectHtml,
  };

  const mockFetch = createMockFetch((url) => routes[url]);
  const mockSleep = createMockSleep();

  const result = await crawlLists({
    lists: ["movie-collect", "book-collect", "book-wish"],
    userId: "sample-user",
    fetch: mockFetch.fetchImpl,
    sleep: mockSleep.sleepImpl,
  });

  const movieCollect = result.byKey["movie-collect"];
  assert.equal(movieCollect.complete, false);
  assert.equal(movieCollect.error.code, CRAWL_ERROR_CODES.HTTP_BLOCKED);
  assert.equal(movieCollect.errorStatus, 429);
  assert.equal(movieCollect.items.length, 2);
  assert.equal(movieCollect.missing_count, 2);
  assert.ok(movieCollect.warnings.some((warning) => /429/.test(warning)));

  const bookCollect = result.byKey["book-collect"];
  assert.equal(bookCollect.complete, true);
  assert.equal(bookCollect.parsed_count, 3);
  assert.equal(bookCollect.items[0].title, "读书甲");

  const bookWish = result.byKey["book-wish"];
  assert.equal(bookWish.complete, true);
  assert.equal(bookWish.parsed_count, 2);
  assert.equal(bookWish.items[0].title, "时间简史样本集");

  assert.equal(result.complete, false);
  assert.equal(mockFetch.calls.length, 4);
  assert.equal(mockFetch.maxInFlight, 1);
});

test("unsupported lists, mismatched URLs and pagination loops are rejected safely", async () => {
  const mockFetch = createMockFetch(() =>
    makeListPage({
      heading: "sample-user 看过的电影",
      count: 1,
      items: [
        { name: "样本", link: "https://movie.douban.com/subject/5000001/" },
      ],
      nextHref: "/people/sample-user/collect?start=0&mode=list",
    }),
  );
  const mockSleep = createMockSleep();

  await assert.rejects(
    () =>
      crawlLists({
        lists: ["movie-note"],
        userId: "sample-user",
        fetch: mockFetch.fetchImpl,
        sleep: mockSleep.sleepImpl,
      }),
    (error) => error.code === CRAWL_ERROR_CODES.UNSUPPORTED_LIST,
  );

  await assert.rejects(
    () =>
      crawlLists({
        lists: ["book-wish"],
        urls: { "book-wish": MOVIE_COLLECT_START },
        fetch: mockFetch.fetchImpl,
        sleep: mockSleep.sleepImpl,
      }),
    (error) => error.code === CRAWL_ERROR_CODES.INVALID_LIST_URL,
  );

  const loopResult = await crawlList("movie-collect", {
    userId: "sample-user",
    fetch: mockFetch.fetchImpl,
    sleep: mockSleep.sleepImpl,
  });
  assert.equal(loopResult.complete, false);
  assert.equal(loopResult.error.code, CRAWL_ERROR_CODES.PAGINATION_LOOP);
  assert.equal(loopResult.items.length, 1);
  assert.equal(mockFetch.calls.length, 2);
});
