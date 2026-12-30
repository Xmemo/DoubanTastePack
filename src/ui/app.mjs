// Standalone extension tab UI for DoubanTastePack.
// Everything runs locally in this tab: guarded douban-only GET requests,
// sequential pagination via core/crawler.mjs, and local rendering/export via
// core/formatter.mjs. No third-party code, no CDN, no telemetry, no account writes.

import {
  crawlLists,
  MIN_DELAY_MS,
  SUPPORTED_LISTS,
} from "../core/crawler.mjs";
import { buildTastePack } from "../core/formatter.mjs";

const DOUBAN_HOST_RE = /^(?:[a-z0-9-]+\.)*douban\.com$/i;
const SLUG_RE = /^[\p{L}\p{N}_.-]{1,64}$/u;

export const LIST_UI = Object.freeze({
  "movie-collect": { label: "电影 · 看过", shortLabel: "看过的电影" },
  "movie-wish": { label: "电影 · 想看", shortLabel: "想看的电影" },
  "book-collect": { label: "读书 · 读过", shortLabel: "读过的书" },
  "book-wish": { label: "读书 · 想读", shortLabel: "想读的书" },
});

const SCENARIO_UI = Object.freeze({
  tonight: "今晚看什么",
  backlog: "捞想看清单",
  roast: "毒舌锐评",
  annualReview: "年度总结版",
  selfExplore: "深度自我探索",
});

export class UserInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "UserInputError";
  }
}

function assertSlug(slug) {
  if (!SLUG_RE.test(slug)) {
    throw new UserInputError(
      "用户 ID 格式不正确：仅支持字母、数字、下划线、点或连字符（最长 64 字符）。",
    );
  }
  return slug;
}

/**
 * Recognize a Douban user slug or a Douban homepage / list URL.
 * Rejects non-douban.com hosts and non-HTTPS URLs before any request is made.
 */
export function parseUserInput(raw) {
  const text = String(raw ?? "").trim();
  if (!text) {
    throw new UserInputError("请输入豆瓣用户主页链接或用户 ID。");
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.startsWith("//")) {
    let url;
    try {
      url = new URL(text.startsWith("//") ? `https:${text}` : text);
    } catch {
      throw new UserInputError("链接格式无法识别，请粘贴完整的豆瓣用户主页 URL。");
    }
    if (url.protocol !== "https:") {
      throw new UserInputError(
        "仅支持 https:// 的豆瓣链接（扩展只申请了 https://*.douban.com/* 权限）。",
      );
    }
    if (!DOUBAN_HOST_RE.test(url.hostname)) {
      throw new UserInputError(
        "检测到非 douban.com 域名；本扩展禁止向豆瓣以外的站点发起请求。",
      );
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "people" || !parts[1]) {
      throw new UserInputError(
        "请填写包含 /people/<用户ID>/ 的豆瓣用户主页或清单页链接。",
      );
    }
    let slug;
    try {
      slug = decodeURIComponent(parts[1]).trim();
    } catch {
      throw new UserInputError("链接中的用户 ID 编码无效。");
    }
    return { slug: assertSlug(slug), source: "url" };
  }

  return { slug: assertSlug(text.replace(/^@/, "").trim()), source: "slug" };
}

/**
 * Resolve the inter-page delay in ms. The hard lower bound is MIN_DELAY_MS (1s),
 * matching core/crawler.mjs so callers cannot configure faster polling.
 */
export function resolveIntervals(minSeconds, maxSeconds) {
  const minNum = Number(minSeconds);
  const maxNum = Number(maxSeconds);
  if (!Number.isFinite(minNum) || !Number.isFinite(maxNum)) {
    throw new UserInputError("请填写有效的请求间隔秒数。");
  }
  if (minNum <= 0 || maxNum <= 0) {
    throw new UserInputError("请求间隔必须大于 0 秒（硬下限 1 秒）。");
  }
  const requestedMinMs = Math.round(minNum * 1000);
  const requestedMaxMs = Math.round(maxNum * 1000);
  const minDelayMs = Math.max(MIN_DELAY_MS, requestedMinMs);
  const maxDelayMs = Math.max(minDelayMs, requestedMaxMs);
  return {
    minDelayMs,
    maxDelayMs,
    clamped: minDelayMs !== requestedMinMs || maxDelayMs !== requestedMaxMs,
  };
}

/** Fail closed before issuing any HTTPS request. */
export function assertDoubanRequestUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new Error(`拒绝非豆瓣请求：${String(value)}`);
  }
  if (url.protocol !== "https:" || !DOUBAN_HOST_RE.test(url.hostname)) {
    throw new Error(`拒绝非豆瓣或非 HTTPS 请求：${url.href}`);
  }
  return url.href;
}

/**
 * Fetch implementation injected into crawlLists(). GET-only, manual redirects
 * (so the crawler blocks any redirect to login/captcha hosts), fresh cache, and
 * ambient read-only session cookies for the granted douban.com origin.
 */
export function createGuardedFetch() {
  return async function doubanFetch(url, init = {}) {
    const safeUrl = assertDoubanRequestUrl(url);
    const response = await fetch(safeUrl, {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      signal: init.signal,
    });
    assertDoubanRequestUrl(response.url || safeUrl);
    return response;
  };
}

export function buildCopyPayload(pack) {
  return `${pack.prompt.trim()}\n\n---\n\n${pack.summaryMarkdown.trim()}\n`;
}

function explainCrawlError(error) {
  const status = error?.status;
  switch (error?.code) {
    case "LOGIN_REQUIRED":
      return {
        title: "需要登录豆瓣",
        detail: "豆瓣返回了登录页。请先在浏览器中登录豆瓣账号后重试；本扩展只读取页面，不会修改账号。",
      };
    case "CAPTCHA_REQUIRED":
      return {
        title: "触发豆瓣安全验证 / 风控",
        detail: "页面要求安全验证或跳转 sec.douban.com。建议稍后重试，并把请求间隔调大（例如 4–8 秒）。",
      };
    case "HTTP_BLOCKED":
      if (status === 429) {
        return {
          title: "被豆瓣限流（HTTP 429）",
          detail: "请求过于频繁，已立即停止且不重试。请调大请求间隔，稍后再试。",
        };
      }
      return {
        title: `访问被拒绝（HTTP ${status ?? "未知"}）`,
        detail: "可能未登录或触发风控；请确认浏览器中的豆瓣登录状态后重试。",
      };
    case "REDIRECT_BLOCKED":
      return {
        title: "检测到跳转，已安全停止",
        detail: `HTTP ${status ?? 302} 重定向被拦截，未跟随跳转以避免登录 / 验证页；可稍后重试或核对用户 ID。`,
      };
    case "PAGINATION_LOOP":
      return {
        title: "分页异常，已停止该列表",
        detail: error.message || "检测到分页循环或达到页数上限。",
      };
    case "ABORTED":
      return {
        title: "抓取已取消",
        detail: "已保留取消前解析到的局部数据，导出时会如实标注不完整。",
      };
    default:
      return {
        title: `请求失败（${error?.code ?? "HTTP_ERROR"}）`,
        detail: error?.message || "该列表已停止，未做重试。",
      };
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setHidden(node, hidden) {
  if (node) node.hidden = Boolean(hidden);
}

function initApp() {
  const form = document.getElementById("crawl-form");
  const userInput = document.getElementById("user-input");
  const userHint = document.getElementById("user-hint");
  const minDelayInput = document.getElementById("min-delay");
  const maxDelayInput = document.getElementById("max-delay");
  const delayHint = document.getElementById("delay-hint");
  const exclusionsInput = document.getElementById("exclusions");
  const startBtn = document.getElementById("start-btn");
  const cancelBtn = document.getElementById("cancel-btn");
  const formError = document.getElementById("form-error");
  const statusLine = document.getElementById("status-line");
  const progressList = document.getElementById("progress-list");
  const alertsBox = document.getElementById("alerts");
  const summaryStats = document.getElementById("summary-stats");
  const downloadMdBtn = document.getElementById("download-md");
  const scenarioPills = Array.from(
    document.querySelectorAll("#scenario-pills [data-scenario]"),
  );
  const scenarioText = document.getElementById("scenario-text");
  const copyScenarioBtn = document.getElementById("copy-scenario");
  const copyBtn = document.getElementById("copy-btn");
  const downloadJsonBtn = document.getElementById("download-json");
  const downloadCsvBtn = document.getElementById("download-csv");
  const exportStatus = document.getElementById("export-status");
  const preview = document.getElementById("preview");
  const previewText = document.getElementById("preview-text");
  const selectAllBtn = document.getElementById("select-all");
  const selectNoneBtn = document.getElementById("select-none");

  const progressRows = new Map();
  const state = {
    running: false,
    controller: null,
    pack: null,
    copyText: "",
    scenario: "tonight",
    startedAt: 0,
  };

  function showFormError(message) {
    formError.textContent = message || "";
    setHidden(formError, !message);
  }

  function setExportEnabled(enabled) {
    for (const btn of [
      downloadMdBtn,
      copyScenarioBtn,
      ...scenarioPills,
      copyBtn,
      downloadJsonBtn,
      downloadCsvBtn,
    ]) {
      btn.disabled = !enabled;
    }
    if (!enabled) {
      setHidden(preview, true);
      setHidden(summaryStats, true);
      state.pack = null;
      state.copyText = "";
      scenarioText.textContent = "";
    }
  }

  function renderScenario() {
    for (const pill of scenarioPills) {
      const active = pill.dataset.scenario === state.scenario;
      pill.classList.toggle("active", active);
      pill.setAttribute("aria-pressed", String(active));
    }
    scenarioText.textContent = state.pack?.scenarioPrompts?.[state.scenario] ?? "";
  }

  function ensureProgressRow(key) {
    let row = progressRows.get(key);
    if (row) return row;
    const meta = LIST_UI[key] ?? { label: key, shortLabel: key };
    const item = el("li", "progress-row");
    const head = el("div", "progress-row-head");
    const label = el("span", "progress-label", meta.label);
    const tag = el("span", "status-tag", "等待中");
    const right = el("span");
    right.append(tag);
    const count = el("span", "progress-meta", "0 条");
    right.append(" ", count);
    head.append(label, right);
    const bar = el("div", "progress-bar");
    const fill = el("div", "progress-bar-fill");
    bar.append(fill);
    item.append(head, bar);
    row = { key, item, tag, count, fill, data: { pages: 0, parsed: 0 } };
    progressRows.set(key, row);
    progressList.append(item);
    return row;
  }

  function renderProgressRow(row) {
    const data = row.data;
    let tagText = data.status ?? "等待中";
    let tagClass = "status-tag";
    if (data.error) {
      tagText = "已停止";
      tagClass += " error";
    } else if (data.expected !== null && data.expected !== undefined && data.missing > 0) {
      tagText = "存在差额";
      tagClass += " warn";
    } else if (data.done) {
      tagText = data.complete ? "完成" : "已完成（有告警）";
      if (!data.complete) tagClass += " warn";
    }
    row.tag.className = tagClass;
    row.tag.textContent = tagText;

    const parts = [`${data.parsed} 条`];
    if (data.pages > 0) parts.push(`${data.pages} 页`);
    if (data.expected !== null && data.expected !== undefined) {
      parts.push(`预期 ${data.expected}`);
      if (data.missing > 0) parts.push(`差额 ${data.missing}`);
    }
    row.count.textContent = parts.join(" · ");

    const pct =
      data.expected && data.expected > 0
        ? Math.min(100, Math.round((data.parsed / data.expected) * 100))
        : data.done
          ? 100
          : 0;
    row.fill.style.width = `${pct}%`;
    row.item.classList.toggle("has-error", Boolean(data.error));
    row.item.classList.toggle("has-shortfall", !data.error && data.missing > 0);
    row.item.classList.toggle("inactive", Boolean(data.inactive));
  }

  function resetProgress(selectedKeys) {
    progressList.replaceChildren();
    progressRows.clear();
    for (const key of Object.keys(SUPPORTED_LISTS)) {
      const row = ensureProgressRow(key);
      row.data = {
        pages: 0,
        parsed: 0,
        expected: null,
        missing: 0,
        done: false,
        complete: false,
        error: null,
        inactive: !selectedKeys.includes(key),
        status: selectedKeys.includes(key) ? "等待中" : "未勾选",
      };
      renderProgressRow(row);
    }
  }

  function renderAlerts(result, pack, { aborted = false } = {}) {
    alertsBox.replaceChildren();
    const blocking = [];
    const blockedKeys = new Set();

    for (const list of result?.lists ?? []) {
      if (!list.error || (aborted && list.error.code === "ABORTED")) continue;
      const label = LIST_UI[list.key]?.shortLabel ?? list.key;
      const key = `${list.key}:${list.error.code}:${list.error.status ?? ""}`;
      if (blockedKeys.has(key)) continue;
      blockedKeys.add(key);
      const info = explainCrawlError(list.error);
      blocking.push({ ...info, title: `${label}：${info.title}` });
    }

    if (aborted) {
      blocking.push(explainCrawlError({ code: "ABORTED" }));
    }

    if (blocking.length > 0) {
      const card = el("div", "alert error");
      card.append(el("p", "alert-title", "限流 / 登录 / 访问告警"));
      for (const item of blocking) {
        card.append(el("p", undefined, `${item.title} — ${item.detail}`));
      }
      alertsBox.append(card);
    }

    const warnings = Array.from(
      new Set(
        [
          ...(pack?.stats?.warnings ?? []),
          ...(result?.warnings ?? []),
        ]
          .map((w) => String(w ?? "").trim())
          .filter(Boolean),
      ),
    );

    const counts = pack?.stats?.counts;
    if (warnings.length > 0 || (counts && counts.missing_count > 0)) {
      const card = el("div", "alert warn");
      card.append(el("p", "alert-title", "差额与完整性告警"));
      if (counts) {
        card.append(
          el(
            "p",
            undefined,
            `预期 ${counts.expected_count} 条，实得 ${counts.parsed_count} 条，差额 ${counts.missing_count} 条；完整性：${counts.complete ? "完整" : "不完整"}。`,
          ),
        );
      }
      if (warnings.length > 0) {
        const listNode = el("ul");
        for (const warning of warnings) listNode.append(el("li", undefined, warning));
        card.append(listNode);
      }
      alertsBox.append(card);
    }

    setHidden(alertsBox, alertsBox.childElementCount === 0);
  }

  function renderStats(pack) {
    summaryStats.replaceChildren();
    const counts = pack.stats.counts;
    const entries = [
      { label: "预期", value: counts.expected_count },
      { label: "实得", value: counts.parsed_count },
      { label: "差额", value: counts.missing_count },
      { label: "完整性", value: counts.complete ? "完整" : "不完整" },
      { label: "手动排除", value: pack.stats.manual_exclusions.length },
    ];
    for (const entry of entries) {
      const item = el("div", "stat");
      if (entry.label === "差额" && counts.missing_count > 0) item.classList.add("incomplete");
      if (entry.label === "完整性" && !counts.complete) item.classList.add("incomplete");
      item.append(document.createTextNode(entry.label), el("strong", undefined, entry.value));
      summaryStats.append(item);
    }
    setHidden(summaryStats, false);
  }

  function syncProgressFromResult(result) {
    for (const list of result?.lists ?? []) {
      const row = ensureProgressRow(list.key);
      row.data.pages = list.pages ?? row.data.pages;
      row.data.parsed = list.parsed_count ?? list.parsedCount ?? row.data.parsed;
      row.data.expected = list.expectedCount ?? list.expected_count ?? null;
      row.data.missing = list.missing_count ?? list.missingCount ?? 0;
      row.data.done = true;
      row.data.complete = Boolean(list.complete);
      row.data.error = list.error ?? null;
      row.data.status = list.aborted
        ? "已取消"
        : list.error
          ? "已停止"
          : list.complete
            ? "完成"
            : "存在差额";
      renderProgressRow(row);
    }
  }

  function finalize(result, { aborted = false } = {}) {
    syncProgressFromResult(result);
    const manualExclusions = exclusionsInput.value;
    const pack = buildTastePack(result ?? {}, { manualExclusions });
    const copyText = buildCopyPayload(pack);

    state.pack = pack;
    state.copyText = copyText;
    state.scenario = "tonight";

    const counts = pack.stats.counts;
    const elapsed = ((Date.now() - state.startedAt) / 1000).toFixed(1);
    statusLine.textContent = aborted
      ? `已取消（耗时 ${elapsed}s），保留 ${counts.parsed_count} 条局部数据；预期 ${counts.expected_count} 条，差额 ${counts.missing_count} 条。`
      : `抓取结束（耗时 ${elapsed}s）：预期 ${counts.expected_count} 条，实得 ${counts.parsed_count} 条，差额 ${counts.missing_count} 条，${counts.complete ? "完整" : "不完整"}。`;

    renderStats(pack);
    renderAlerts(result, pack, { aborted });
    previewText.textContent = copyText;
    setHidden(preview, false);
    renderScenario();

    const hasData = counts.parsed_count > 0 || pack.stats.manual_exclusions.length > 0;
    setExportEnabled(hasData);
    if (!hasData) {
      exportStatus.textContent = "暂无可导出记录；请检查用户 ID、登录状态与限流告警后重试。";
    } else {
      exportStatus.textContent = `已生成完整 AI 档案（零截断，共 ${counts.parsed_count} 条记录）；下载后拖进豆包 / ChatGPT / DeepSeek 对话框，再复制下方场景开场白。`;
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (state.running) return;
    showFormError("");
    exportStatus.textContent = "";
    setExportEnabled(false);
    setHidden(alertsBox, true);

    let slug;
    let interval;
    const selectedKeys = Array.from(
      form.querySelectorAll('input[name="list"]:checked'),
    ).map((node) => node.value);

    try {
      const parsed = parseUserInput(userInput.value);
      slug = parsed.slug;
      userInput.value = slug;
      userHint.textContent = `识别到豆瓣用户 ID：${slug}`;
      if (selectedKeys.length === 0) {
        throw new UserInputError("请至少勾选一个标记清单。");
      }
      interval = resolveIntervals(minDelayInput.value, maxDelayInput.value);
      if (interval.clamped) {
        minDelayInput.value = String(interval.minDelayMs / 1000);
        maxDelayInput.value = String(interval.maxDelayMs / 1000);
        delayHint.textContent = `已按硬下限 1 秒调整：实际间隔 ${interval.minDelayMs / 1000}–${interval.maxDelayMs / 1000} 秒。`;
      } else {
        delayHint.textContent = `实际间隔 ${interval.minDelayMs / 1000}–${interval.maxDelayMs / 1000} 秒（硬下限 1 秒）。`;
      }
    } catch (error) {
      showFormError(error.message || String(error));
      return;
    }

    const controller = new AbortController();
    state.controller = controller;
    state.running = true;
    state.startedAt = Date.now();
    startBtn.disabled = true;
    cancelBtn.disabled = false;
    resetProgress(selectedKeys);
    statusLine.textContent = `开始抓取 ${slug}（${selectedKeys.length} 个清单，间隔 ${interval.minDelayMs / 1000}–${interval.maxDelayMs / 1000} 秒）…`;

    try {
      const result = await crawlLists({
        lists: selectedKeys,
        userId: slug,
        minDelayMs: interval.minDelayMs,
        maxDelayMs: interval.maxDelayMs,
        fetch: createGuardedFetch(),
        signal: controller.signal,
        onPage: ({ listKey, page, items, nextPageUrl }) => {
          const row = ensureProgressRow(listKey);
          row.data.pages = page;
          row.data.parsed = items.length;
          row.data.status = nextPageUrl ? "抓取中" : "末页已解析";
          renderProgressRow(row);
          statusLine.textContent = `正在抓取 ${LIST_UI[listKey]?.label ?? listKey} · 第 ${page} 页 · 已解析 ${items.length} 条`;
        },
        onListComplete: (listResult) => {
          const row = ensureProgressRow(listResult.key);
          row.data.pages = listResult.pages;
          row.data.parsed = listResult.parsed_count;
          row.data.expected = listResult.expectedCount;
          row.data.missing = listResult.missing_count;
          row.data.done = true;
          row.data.complete = listResult.complete;
          row.data.error = listResult.error;
          row.data.status = listResult.error
            ? "已停止"
            : listResult.complete
              ? "完成"
              : "存在差额";
          renderProgressRow(row);
        },
      });
      finalize(result);
    } catch (error) {
      if (error?.code === "ABORTED") {
        finalize(error.partialResult ?? { lists: [], warnings: [] }, { aborted: true });
      } else {
        statusLine.textContent = "抓取失败。";
        const card = el("div", "alert error");
        card.append(el("p", "alert-title", "抓取失败"));
        card.append(el("p", undefined, error?.message || String(error)));
        alertsBox.append(card);
        setHidden(alertsBox, false);
        showFormError(error?.message || String(error));
      }
    } finally {
      state.running = false;
      state.controller = null;
      startBtn.disabled = false;
      cancelBtn.disabled = true;
    }
  }

  function downloadText(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = el("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall back to the legacy selection-based copy below.
    }
    const temp = el("textarea");
    temp.value = text;
    temp.style.position = "fixed";
    temp.style.opacity = "0";
    document.body.append(temp);
    temp.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    temp.remove();
    return ok;
  }

  form.addEventListener("submit", (event) => void handleSubmit(event));
  cancelBtn.addEventListener("click", () => {
    if (state.controller) {
      state.controller.abort(new DOMException("用户已取消抓取", "AbortError"));
      cancelBtn.disabled = true;
      statusLine.textContent = "正在取消…";
    }
  });
  selectAllBtn.addEventListener("click", () => {
    for (const node of form.querySelectorAll('input[name="list"]')) node.checked = true;
  });
  selectNoneBtn.addEventListener("click", () => {
    for (const node of form.querySelectorAll('input[name="list"]')) node.checked = false;
  });

  for (const pill of scenarioPills) {
    pill.addEventListener("click", () => {
      state.scenario = pill.dataset.scenario;
      renderScenario();
      const label = SCENARIO_UI[state.scenario] ?? state.scenario;
      exportStatus.textContent = `已切换到「${label}」；点击「一键复制当前场景开场白」即可使用。`;
    });
  }

  copyScenarioBtn.addEventListener("click", async () => {
    const text = state.pack?.scenarioPrompts?.[state.scenario];
    if (!text) return;
    const ok = await copyText(text);
    const label = SCENARIO_UI[state.scenario] ?? state.scenario;
    exportStatus.textContent = ok
      ? `已复制「${label}」开场白（${text.length} 字符）；把完整 .md 档案拖进同一对话框后粘贴发送。`
      : "复制失败；可在上方开场白文本框中手动全选复制。";
  });

  copyBtn.addEventListener("click", async () => {
    if (!state.copyText) return;
    const ok = await copyText(state.copyText);
    exportStatus.textContent = ok
      ? `已复制「推荐 Prompt + 品味摘要」（${state.copyText.length} 字符）。`
      : "复制失败；可在下方预览中手动全选复制。";
  });

  downloadMdBtn.addEventListener("click", () => {
    if (!state.pack) return;
    downloadText("douban-taste-summary.md", state.pack.summaryMarkdown, "text/markdown;charset=utf-8");
    exportStatus.textContent = "已下载完整 AI 档案 douban-taste-summary.md（零截断）；直接拖进豆包 / ChatGPT / DeepSeek 对话框即可。";
  });
  downloadJsonBtn.addEventListener("click", () => {
    if (!state.pack) return;
    downloadText("douban-records.json", state.pack.json, "application/json;charset=utf-8");
    exportStatus.textContent = "已下载 douban-records.json";
  });
  downloadCsvBtn.addEventListener("click", () => {
    if (!state.pack) return;
    downloadText("douban-records.csv", state.pack.csv, "text/csv;charset=utf-8");
    exportStatus.textContent = "已下载 douban-records.csv";
  });

  resetProgress(Object.keys(SUPPORTED_LISTS));
}

if (typeof document !== "undefined") {
  initApp();
}
