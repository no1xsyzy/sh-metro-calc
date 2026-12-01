import {
  HOLIDAY_DAYS,
  HOLIDAY_META,
  HOLIDAY_NAMES,
} from "./holidays.generated.js";
import {
  DEFAULT_VALIDITY_DAYS,
  addDays,
  analyze,
  daysInMonth,
  defaultPacks,
  defaultStartDate,
  isISODate,
  todayInShanghai,
  toISO,
  validateConfig,
  weekdayIndex,
} from "./engine.js";
import { money, yuan } from "./format.js";

/* ------------------------------------------------------------------ */
/* 常量与状态                                                          */
/* ------------------------------------------------------------------ */

const TODAY = todayInShanghai();
const STORAGE_KEY = "sh-metro-calc:v1";
const YEAR_OPTIONS = [1, 2, 3, 5];
const RIDE_OPTIONS = [1, 2, 3, 4];
const MAX_PACKS = 6;
const SAVE_DEBOUNCE_MS = 180;

const PACK_COLORS = {
  A: "#2f6fed",
  B: "#b46a0b",
  S: "#7b857e",
};
const CUSTOM_COLORS = ["#0f7a52", "#7c3aed", "#0e7490", "#9f1239"];

const els = {
  singleFare: document.querySelector("#single-fare"),
  startDate: document.querySelector("#start-date"),
  years: document.querySelector("#years"),
  ridesPerWorkday: document.querySelector("#rides-per-workday"),
  allowSingle: document.querySelector("#allow-single"),
  packRows: document.querySelector("#pack-rows"),
  addPack: document.querySelector("#add-pack"),
  resetConfig: document.querySelector("#reset-config"),
  importFile: document.querySelector("#import-file"),
  importStatus: document.querySelector("#import-status"),
  clearImport: document.querySelector("#clear-import"),
  dataSource: document.querySelector("#data-source"),
  dataBadge: document.querySelector("#data-badge"),
  footerMeta: document.querySelector("#footer-meta"),
  errorBanner: document.querySelector("#error-banner"),
  warningBanner: document.querySelector("#warning-banner"),
  heroRange: document.querySelector("#hero-range"),
  heroMix: document.querySelector("#hero-mix"),
  kpiDaily: document.querySelector("#kpi-daily"),
  kpiDailySub: document.querySelector("#kpi-daily-sub"),
  kpiTotal: document.querySelector("#kpi-total"),
  kpiTotalSub: document.querySelector("#kpi-total-sub"),
  kpiPerTrip: document.querySelector("#kpi-per-trip"),
  kpiPerTripSub: document.querySelector("#kpi-per-trip-sub"),
  kpiSavings: document.querySelector("#kpi-savings"),
  kpiSavingsSub: document.querySelector("#kpi-savings-sub"),
  insights: document.querySelector("#insights"),
  scheduleBody: document.querySelector("#schedule-body"),
  scheduleCount: document.querySelector("#schedule-count"),
  traceBody: document.querySelector("#trace-body"),
  timeline: document.querySelector("#timeline"),
  timelineLegend: document.querySelector("#timeline-legend"),
  comparison: document.querySelector("#comparison"),
  comparisonHint: document.querySelector("#comparison-hint"),
  sensitivityBody: document.querySelector("#sensitivity-body"),
  panelSchedule: document.querySelector("#panel-schedule"),
  panelTrace: document.querySelector("#panel-trace"),
  sensitivityNote: document.querySelector("#sensitivity-note"),
  leaveSummary: document.querySelector("#leave-summary"),
  leaveCalendar: document.querySelector("#leave-calendar"),
  leaveYearChips: document.querySelector("#leave-year-chips"),
  clearLeaves: document.querySelector("#clear-leaves"),
  tabs: [...document.querySelectorAll(".tab")],
};

let state = loadState();
let imported = { days: {}, names: {}, years: [], completeYears: [], files: [] };
let saveTimer = 0;
let computeTimer = 0;
/** 重渲染后需要恢复焦点的年假日期（键盘连续切换不丢位置）。 */
let pendingLeaveFocus = "";

/* ------------------------------------------------------------------ */
/* 状态读写                                                            */
/* ------------------------------------------------------------------ */

function createDefaultState() {
  return {
    singleFareCents: 1000,
    startDate: defaultStartDate(TODAY),
    years: 1,
    ridesPerWorkday: 2,
    allowSingle: true,
    manualRestDays: [],
    packs: defaultPacks().map((pack) => ({
      id: pack.id,
      priceCents: pack.priceCents,
      rides: pack.rides,
      validityDays: pack.validityDays,
    })),
  };
}

function normalizeLeaveDays(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((date) => typeof date === "string" && isISODate(date)))].sort();
}

function validPackShape(pack) {
  return (
    pack &&
    typeof pack.id === "string" &&
    pack.id.length > 0 &&
    pack.id !== "S" &&
    Number.isInteger(pack.priceCents) &&
    pack.priceCents > 0 &&
    Number.isInteger(pack.rides) &&
    pack.rides >= 1 &&
    pack.rides <= 500 &&
    Number.isInteger(pack.validityDays) &&
    pack.validityDays >= 1 &&
    pack.validityDays <= 365
  );
}

function loadState() {
  const fallback = createDefaultState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const packs = Array.isArray(parsed.packs)
      ? parsed.packs.filter(validPackShape).slice(0, MAX_PACKS)
      : [];
    const unique = [];
    const seen = new Set();
    for (const pack of packs) {
      if (!seen.has(pack.id)) {
        seen.add(pack.id);
        unique.push(pack);
      }
    }
    return {
      singleFareCents:
        Number.isInteger(parsed.singleFareCents) && parsed.singleFareCents > 0
          ? parsed.singleFareCents
          : fallback.singleFareCents,
      startDate:
        typeof parsed.startDate === "string" && parsed.startDate >= TODAY
          ? parsed.startDate
          : fallback.startDate,
      years: YEAR_OPTIONS.includes(parsed.years) ? parsed.years : fallback.years,
      ridesPerWorkday: RIDE_OPTIONS.includes(parsed.ridesPerWorkday)
        ? parsed.ridesPerWorkday
        : fallback.ridesPerWorkday,
      allowSingle:
        typeof parsed.allowSingle === "boolean"
          ? parsed.allowSingle
          : fallback.allowSingle,
      manualRestDays: normalizeLeaveDays(parsed.manualRestDays),
      packs: unique.length > 0 ? unique : fallback.packs,
    };
  } catch {
    return fallback;
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* localStorage 不可用时静默降级 */
  }
}

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function dotDate(iso) {
  return iso.replaceAll("-", ".");
}

function slashDate(iso) {
  return iso.replaceAll("-", "/");
}

function hashString(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function packColor(packId) {
  if (PACK_COLORS[packId]) return PACK_COLORS[packId];
  return CUSTOM_COLORS[hashString(packId) % CUSTOM_COLORS.length];
}

function pillClass(purchase) {
  if (purchase.kind === "single") return "single";
  if (purchase.packId === "A") return "pack-a";
  if (purchase.packId === "B") return "pack-b";
  return "pack-custom";
}

function pillText(purchase) {
  if (purchase.kind === "single") return "单程";
  return purchase.packId;
}

function mixText(result) {
  const parts = Object.values(result.byPack)
    .filter((bucket) => bucket.count > 0)
    .map((bucket) => `${bucket.id === "S" ? "单程" : bucket.id} × ${bucket.count}`);
  if (parts.length === 0) return "—";
  return parts.join(" · ");
}

function monthStarts(start, end) {
  const months = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  while (true) {
    const iso = `${year}-${String(month).padStart(2, "0")}-01`;
    if (iso > end) break;
    if (iso >= start) months.push(iso);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/* ------------------------------------------------------------------ */
/* 参数渲染                                                            */
/* ------------------------------------------------------------------ */

function enginePacks() {
  return state.packs.map((pack) => ({
    ...pack,
    label: `${pack.id} · ${yuan(pack.priceCents)} 元 / ${pack.rides} 次`,
  }));
}

function nextPackId() {
  const used = new Set(state.packs.map((pack) => pack.id));
  // 跳过 I/L/O 等易混字符，并排除引擎保留的单程票 id "S"。
  for (const candidate of "CDEFGHJKLMNPQRTUVWXYZ") {
    if (!used.has(candidate)) return candidate;
  }
  let index = 1;
  while (used.has(`P${index}`)) index += 1;
  return `P${index}`;
}

function renderControls() {
  els.singleFare.value = yuan(state.singleFareCents);
  els.startDate.min = TODAY;
  els.startDate.value = state.startDate;
  els.years.value = String(state.years);
  els.ridesPerWorkday.value = String(state.ridesPerWorkday);
  els.allowSingle.checked = state.allowSingle;
  renderPackRows();

  const years = HOLIDAY_META.years;
  const firstYear = years[0];
  const lastYear = years[years.length - 1];
  const commit = HOLIDAY_META.commit.slice(0, 7);
  const generatedAt = HOLIDAY_META.generatedAt.slice(0, 10);

  els.dataSource.textContent =
    `holiday-cn @ ${commit} · ${firstYear}–${lastYear} · 生成 ${generatedAt}`;
  els.footerMeta.textContent = `· ${commit} · 生成 ${generatedAt}`;
  els.importStatus.textContent = imported.files.length
    ? `已导入：${imported.files
        .map((file) => `${file.name}（${file.years.join("、")}）`)
        .join("；")}`
    : "数据只到已公布年份；超出部分按“周一至周五”估算。";
  els.clearImport.hidden = imported.files.length === 0;
}

function renderPackRows() {
  els.packRows.innerHTML = state.packs
    .map(
      (pack, index) => `
      <div class="pack-row" data-index="${index}" style="--tone:${packColor(pack.id)}">
        <div class="pack-row-head">
          <span class="pack-id"><span class="pack-dot"></span>票种 ${escapeHtml(pack.id)}</span>
          <button class="icon-btn" type="button" data-action="remove-pack" data-index="${index}" ${
            state.packs.length <= 1 ? "disabled" : ""
          }>移除</button>
        </div>
        <div class="pack-fields">
          <label class="pack-field">
            <span>价格（元）</span>
            <input type="number" min="0.01" step="0.01" inputmode="decimal" data-field="price" data-index="${index}" value="${(pack.priceCents / 100).toFixed(2)}" />
          </label>
          <label class="pack-field">
            <span>次数</span>
            <input type="number" min="1" step="1" inputmode="numeric" data-field="rides" data-index="${index}" value="${pack.rides}" />
          </label>
          <label class="pack-field">
            <span>有效期（天）</span>
            <input type="number" min="1" step="1" inputmode="numeric" data-field="validity" data-index="${index}" value="${pack.validityDays}" />
          </label>
        </div>
      </div>`,
    )
    .join("");
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                            */
/* ------------------------------------------------------------------ */

function scheduleCompute(immediate = false) {
  clearTimeout(computeTimer);
  clearTimeout(saveTimer);
  if (immediate) {
    computeAndRender();
    saveState();
    return;
  }
  computeTimer = window.setTimeout(() => {
    computeAndRender();
    saveTimer = window.setTimeout(saveState, SAVE_DEBOUNCE_MS);
  }, 140);
}

/** 切换「购票安排」标签页，同时维护 aria-selected 与 roving tabindex。 */
function activateTab(tab) {
  const target = tab.dataset.tab;
  for (const item of els.tabs) {
    const active = item === tab;
    item.classList.toggle("is-active", active);
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
  }
  els.panelSchedule.hidden = target !== "schedule";
  els.panelTrace.hidden = target !== "trace";
}

function bindEvents() {
  els.singleFare.addEventListener("input", () => {
    const value = els.singleFare.valueAsNumber;
    state.singleFareCents = Number.isFinite(value) ? Math.round(value * 100) : 0;
    scheduleCompute();
  });

  els.startDate.addEventListener("change", () => {
    state.startDate = els.startDate.value;
    scheduleCompute();
  });

  els.years.addEventListener("change", () => {
    state.years = Number(els.years.value);
    scheduleCompute();
  });

  els.ridesPerWorkday.addEventListener("change", () => {
    state.ridesPerWorkday = Number(els.ridesPerWorkday.value);
    scheduleCompute();
  });

  els.allowSingle.addEventListener("change", () => {
    state.allowSingle = els.allowSingle.checked;
    scheduleCompute();
  });

  els.packRows.addEventListener("input", (event) => {
    const input = event.target.closest("input[data-field]");
    if (!input) return;
    const index = Number(input.dataset.index);
    const pack = state.packs[index];
    if (!pack) return;
    const value = input.valueAsNumber;
    if (input.dataset.field === "price") {
      pack.priceCents = Number.isFinite(value) ? Math.round(value * 100) : 0;
    } else if (input.dataset.field === "rides") {
      pack.rides = Number.isFinite(value) ? Math.round(value) : 0;
    } else {
      pack.validityDays = Number.isFinite(value) ? Math.round(value) : 0;
    }
    scheduleCompute();
  });

  els.packRows.addEventListener("click", (event) => {
    const button = event.target.closest('[data-action="remove-pack"]');
    if (!button) return;
    if (state.packs.length <= 1) return;
    state.packs.splice(Number(button.dataset.index), 1);
    renderPackRows();
    scheduleCompute(true);
  });

  els.addPack.addEventListener("click", () => {
    if (state.packs.length >= MAX_PACKS) {
      renderErrorBanner([`最多支持 ${MAX_PACKS} 个票种。`]);
      return;
    }
    state.packs.push({
      id: nextPackId(),
      priceCents: 20_000,
      rides: 40,
      validityDays: DEFAULT_VALIDITY_DAYS,
    });
    renderPackRows();
    scheduleCompute(true);
  });

  els.resetConfig.addEventListener("click", () => {
    state = createDefaultState();
    renderControls();
    scheduleCompute(true);
  });

  els.importFile.addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedHolidays(text);
      Object.assign(imported.days, parsed.days);
      Object.assign(imported.names, parsed.names);
      imported.years = [...new Set([...imported.years, ...parsed.years])];
      imported.completeYears = [
        ...new Set([...imported.completeYears, ...parsed.completeYears]),
      ];
      imported.files.push({
        name: file.name,
        years: parsed.years,
        count: Object.keys(parsed.days).length,
      });
      els.importStatus.style.color = "";
      renderControls();
      els.importStatus.textContent = `已导入：${file.name} · ${parsed.years.join("、")} 年 · ${
        Object.keys(parsed.days).length
      } 条日期`;
      scheduleCompute(true);
    } catch (error) {
      els.importStatus.style.color = "var(--danger)";
      els.importStatus.textContent = `导入失败：${error.message}`;
    }
  });

  els.clearImport.addEventListener("click", () => {
    imported = { days: {}, names: {}, years: [], completeYears: [], files: [] };
    els.importStatus.style.color = "";
    renderControls();
    scheduleCompute(true);
  });

  els.leaveCalendar.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-leave-date]");
    if (!button) return;
    const date = button.dataset.leaveDate;
    const index = state.manualRestDays.indexOf(date);
    if (index >= 0) {
      state.manualRestDays.splice(index, 1);
    } else {
      state.manualRestDays.push(date);
      state.manualRestDays.sort();
    }
    pendingLeaveFocus = date;
    scheduleCompute(true);
  });

  els.leaveYearChips.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-scroll-year]");
    if (!button) return;
    const target = els.leaveCalendar.querySelector(
      `#leave-year-${button.dataset.scrollYear}`,
    );
    if (!target) return;
    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    els.leaveCalendar.scrollTo({
      top: Math.max(0, target.offsetTop - 8),
      behavior: reduceMotion ? "auto" : "smooth",
    });
  });

  els.clearLeaves.addEventListener("click", () => {
    if (state.manualRestDays.length === 0) return;
    state.manualRestDays = [];
    scheduleCompute(true);
  });

  for (const tab of els.tabs) {
    tab.addEventListener("click", () => activateTab(tab));
    // APG tabs 键盘模式：←/→ 在标签间移动，Home/End 跳首尾。
    tab.addEventListener("keydown", (event) => {
      const index = els.tabs.indexOf(tab);
      let nextIndex = null;
      if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % els.tabs.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + els.tabs.length) % els.tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = els.tabs.length - 1;
      }
      if (nextIndex === null) return;
      event.preventDefault();
      const next = els.tabs[nextIndex];
      next.focus();
      activateTab(next);
    });
  }
}

/* ------------------------------------------------------------------ */
/* 计算                                                                */
/* ------------------------------------------------------------------ */

function computeAndRender() {
  try {
    const packs = enginePacks();
    const errors = validateConfig({
      singleFareCents: state.singleFareCents,
      packs,
      ridesPerWorkday: state.ridesPerWorkday,
      years: state.years,
      startDate: state.startDate,
      today: TODAY,
    });
    if (errors.length > 0) {
      renderError(errors);
      return;
    }

    // 只有带 papers 的年份文件才算“完整导入”；其余年份仍按未知年份处理，
    // 以免导入一天就把整年标记为已知、把警告静默关掉。
    const builtinYears = new Set(HOLIDAY_META.years);
    const completeImports = imported.completeYears.filter(
      (year) => !builtinYears.has(year),
    );
    const partialImports = imported.years.filter(
      (year) =>
        !builtinYears.has(year) && !imported.completeYears.includes(year),
    );

    const analysis = analyze({
      startDate: state.startDate,
      years: state.years,
      holidays: { ...HOLIDAY_DAYS, ...imported.days },
      dataYears: [...builtinYears, ...completeImports],
      partialYears: partialImports,
      holidayNames: { ...HOLIDAY_NAMES, ...imported.names },
      ridesPerWorkday: state.ridesPerWorkday,
      manualRestDays: state.manualRestDays,
      packs,
      singleFareCents: state.singleFareCents,
      allowSingle: state.allowSingle,
    });

    hideError();
    renderResults(analysis);
  } catch (error) {
    renderError([error instanceof Error ? error.message : String(error)]);
  }
}

function renderErrorBanner(errors) {
  els.errorBanner.hidden = false;
  els.errorBanner.innerHTML =
    `<strong>请检查输入：</strong><ul>` +
    errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("") +
    `</ul>`;
}

function renderError(errors) {
  renderErrorBanner(errors);
  els.warningBanner.hidden = true;

  for (const element of [
    els.kpiDaily,
    els.kpiTotal,
    els.kpiPerTrip,
    els.kpiSavings,
  ]) {
    element.textContent = "—";
  }
  els.dataBadge.textContent = "—";
  els.kpiDailySub.textContent = "修改参数后自动重算";
  els.kpiTotalSub.textContent = "—";
  els.kpiPerTripSub.textContent = "—";
  els.kpiSavingsSub.textContent = "—";
  els.heroRange.textContent = "—";
  els.heroMix.textContent = "—";
  els.insights.innerHTML = `<p class="field-note">修正输入后显示方案解读。</p>`;
  els.scheduleBody.innerHTML = `<tr><td colspan="8" class="empty">输入有误</td></tr>`;
  els.traceBody.innerHTML = `<tr><td colspan="9" class="empty">输入有误</td></tr>`;
  els.timeline.innerHTML = `<p class="field-note">输入有误</p>`;
  els.timelineLegend.innerHTML = "";
  els.comparison.innerHTML = `<p class="field-note">输入有误</p>`;
  els.sensitivityBody.innerHTML = `<tr><td colspan="6" class="empty">输入有误</td></tr>`;
  els.leaveSummary.textContent = "—";
  els.leaveCalendar.innerHTML = `<p class="field-note">修正输入后显示日历。</p>`;
  els.leaveYearChips.innerHTML = "";
  els.clearLeaves.hidden = state.manualRestDays.length === 0;
}

function hideError() {
  els.errorBanner.hidden = true;
  els.errorBanner.innerHTML = "";
}

/* ------------------------------------------------------------------ */
/* 渲染结果                                                            */
/* ------------------------------------------------------------------ */

function renderResults(analysis) {
  const { best, calendar } = analysis;
  const stats = calendar.stats;

  renderWarning(analysis);
  renderHero(analysis);
  renderLeaveCalendar(analysis);
  renderInsights(analysis);
  renderSchedule(best);
  renderTrace(best);
  renderTimeline(analysis);
  renderComparison(analysis);
  renderSensitivity(analysis);

  if (stats.unknownYears.length > 0) {
    const partialHint = stats.partialYears.length
      ? `（${stats.partialYears.join("、")} 年部分导入）`
      : "";
    els.dataBadge.textContent = `缺 ${stats.unknownYears.join("、")} 年数据${partialHint}`;
  } else {
    els.dataBadge.textContent = `法定节假日 ${Number(
      calendar.startDate.slice(0, 4),
    )}–${Number(calendar.endDate.slice(0, 4))} 已覆盖`;
  }

  if (best.trips === 0) {
    els.kpiDaily.textContent = "—";
    els.kpiDailySub.textContent = "区间内没有工作日";
  }
}

function renderWarning(analysis) {
  const { unknownYears, partialYears } = analysis.calendar.stats;
  if (unknownYears.length === 0) {
    els.warningBanner.hidden = true;
    els.warningBanner.innerHTML = "";
    return;
  }

  const partial = new Set(partialYears);
  const waiting = unknownYears.filter((year) => !partial.has(year));
  const partiallyImported = unknownYears.filter((year) => partial.has(year));
  const parts = [];
  if (waiting.length > 0) {
    parts.push(`${waiting.join("、")} 年的法定节假日尚未公布，按“周一至周五上班”估算。`);
  }
  if (partiallyImported.length > 0) {
    parts.push(
      `${partiallyImported.join("、")} 年只导入了部分日期，其余日期仍按“周一至周五上班”估算。`,
    );
  }

  els.warningBanner.hidden = false;
  els.warningBanner.innerHTML =
    `<strong>节假日数据不完整。</strong>${parts.join("")}` +
    "导入完整的 holiday-cn 年份文件（含 papers 字段）后可消除警告。";
}

function renderHero(analysis) {
  const { best, payPerRide, calendar } = analysis;
  const stats = calendar.stats;

  els.heroRange.textContent =
    `${dotDate(calendar.startDate)} – ${dotDate(calendar.endDate)} · ` +
    `${stats.days} 天 · ${stats.workdays} 个工作日` +
    (stats.manualLeaveDays > 0 ? ` · 年假 ${stats.manualLeaveDays} 天` : "");

  const mixParts = Object.values(best.byPack)
    .filter((bucket) => bucket.count > 0 && (bucket.id !== "S" || analysis.config.allowSingle))
    .map((bucket) => `${bucket.id === "S" ? "单程" : bucket.id} × ${bucket.count}`);
  if (mixParts.length > 0) mixParts.push(`余票 ${best.totalWastedRides} 次`);
  els.heroMix.textContent = mixParts.length > 0 ? mixParts.join(" · ") : "区间内没有行程";

  els.kpiDaily.textContent = money(best.costPerDayCents);
  els.kpiDailySub.textContent =
    `${stats.days} 天 · ${stats.trips} 程 · 每工作日 ` +
    money(stats.workdays > 0 ? best.totalCents / stats.workdays : 0);

  els.kpiTotal.textContent = money(best.totalCents);
  els.kpiTotalSub.textContent =
    best.purchases.length > 0
      ? `${best.purchases.length} 张票 · ${mixText(best)}`
      : "无购票";

  els.kpiPerTrip.textContent = money(best.costPerTripCents);
  els.kpiPerTripSub.textContent = `全程单程票 ${money(analysis.payPerRide.costPerTripCents)} / 程`;

  const saved = payPerRide.totalCents - best.totalCents;
  if (stats.trips === 0) {
    els.kpiSavings.textContent = "—";
    els.kpiSavingsSub.textContent = "区间内没有行程";
  } else if (saved > 0) {
    els.kpiSavings.textContent = money(saved);
    els.kpiSavingsSub.textContent = `省 ${((saved / payPerRide.totalCents) * 100).toFixed(
      1,
    )}% · 全程单程票 ${money(payPerRide.totalCents)}`;
  } else {
    els.kpiSavings.textContent = money(0);
    els.kpiSavingsSub.textContent = "单程票更便宜，建议不买计次票";
  }
}

function renderInsights(analysis) {
  if (!analysis.insights || analysis.insights.length === 0) {
    els.insights.innerHTML = `<p class="field-note">没有额外提示。</p>`;
    return;
  }
  els.insights.innerHTML = analysis.insights
    .map(
      (insight) => `
      <article class="insight" data-tone="${escapeHtml(insight.tone)}">
        <h3>${escapeHtml(insight.title)}</h3>
        <p>${escapeHtml(insight.text)}</p>
      </article>`,
    )
    .join("");
}

function renderSchedule(result) {
  if (!result || result.purchases.length === 0) {
    els.scheduleBody.innerHTML = `<tr><td colspan="8" class="empty">区间内没有行程</td></tr>`;
    els.scheduleCount.textContent = "—";
    return;
  }

  els.scheduleBody.innerHTML = result.purchases
    .map((purchase) => {
      const validUntil =
        purchase.kind === "single" ? "当日" : slashDate(purchase.validUntil);
      const coverage =
        purchase.kind === "single"
          ? slashDate(purchase.purchaseDate)
          : `${slashDate(purchase.firstTripDate)} – ${slashDate(purchase.lastTripDate)}`;
      return `
        <tr class="${pillClass(purchase)}">
          <td class="muted">${purchase.seq}</td>
          <td><span class="pill ${pillClass(purchase)}">${pillText(purchase)}</span></td>
          <td>${slashDate(purchase.purchaseDate)}</td>
          <td>${validUntil}</td>
          <td>${coverage} <span class="muted">#${purchase.firstTrip}–#${purchase.lastTrip}</span></td>
          <td class="num">${purchase.used} / ${purchase.rides}</td>
          <td class="num">${purchase.wasted > 0 ? purchase.wasted : "—"}</td>
          <td class="num strong">${money(purchase.priceCents)}</td>
        </tr>`;
    })
    .join("");

  els.scheduleCount.textContent =
    `${result.purchases.length} 张票 · 计次票 ${result.purchases.filter((p) => p.kind === "pack").length} 张 · ` +
    `单程票 ${result.singlesCount} 次 · 总支出 ${money(result.totalCents)} · ` +
    `余票 ${result.totalWastedRides} 次`;
}

function renderTrace(result) {
  if (!result || result.purchases.length === 0) {
    els.traceBody.innerHTML = `<tr><td colspan="9" class="empty">区间内没有行程</td></tr>`;
    return;
  }
  els.traceBody.innerHTML = result.purchases
    .map((purchase, index) => {
      const step = result.trace[index];
      return `
        <tr class="${pillClass(purchase)}">
          <td class="muted">${purchase.seq}</td>
          <td class="num">${step.rBefore}</td>
          <td><span class="pill ${pillClass(purchase)}">${pillText(purchase)}</span></td>
          <td class="num">${purchase.used}</td>
          <td>${slashDate(purchase.purchaseDate)}</td>
          <td>${slashDate(purchase.lastTripDate)} <span class="muted">#${purchase.lastTrip}</span></td>
          <td class="num">${money(step.fBeforeCents)}</td>
          <td class="num">${money(purchase.priceCents)}</td>
          <td class="num strong">${money(step.fAfterCents)}</td>
        </tr>`;
    })
    .join("");
}

function renderTimeline(analysis) {
  const { calendar, best } = analysis;
  const purchases = best.purchases;
  if (purchases.length === 0 || calendar.days.length === 0) {
    els.timeline.innerHTML = `<p class="field-note">区间内没有行程。</p>`;
    els.timelineLegend.innerHTML = "";
    return;
  }

  const N = calendar.days.length;
  const indexByDate = new Map(calendar.days.map((day, index) => [day.date, index]));
  const W = 1000;
  const padL = 8;
  const padR = 8;
  const padT = 10;
  const padB = 28;
  const laneH = 17;
  const laneGap = 9;
  const innerW = W - padL - padR;
  const dayWidth = innerW / Math.max(N, 1);

  const packIds = [];
  for (const pack of analysis.config.packs) {
    if ((best.byPack[pack.id]?.count ?? 0) > 0) packIds.push(pack.id);
  }
  if ((best.byPack.S?.count ?? 0) > 0) packIds.push("S");
  if (packIds.length === 0) return;

  const H = padT + packIds.length * (laneH + laneGap) - laneGap + padB;
  const laneIndex = new Map(packIds.map((id, index) => [id, index]));
  const svg = [`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="购票覆盖时间轴">`];

  const months = monthStarts(calendar.startDate, calendar.endDate);
  const labelStep = N <= 400 ? 3 : N <= 800 ? 6 : 12;
  months.forEach((month, index) => {
    const dateIndex = indexByDate.get(month) ?? 0;
    const x = padL + dateIndex * dayWidth;
    const showLabel = index % labelStep === 0 || month.endsWith("-01-01");
    svg.push(
      `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${H - padB + 2}" stroke="#dfe6dd" stroke-width="1" ${showLabel ? "" : 'stroke-dasharray="2 4"'} />`,
    );
    if (showLabel) {
      const label =
        N <= 400
          ? `${Number(month.slice(5, 7))}月`
          : `${month.slice(0, 4)}.${Number(month.slice(5, 7))}`;
      svg.push(
        `<text x="${x.toFixed(1)}" y="${H - 8}" fill="#5d6b63" font-size="10" text-anchor="middle">${escapeHtml(label)}</text>`,
      );
    }
  });

  for (const packId of packIds) {
    const lane = laneIndex.get(packId);
    const y = padT + lane * (laneH + laneGap);
    svg.push(
      `<rect x="${padL}" y="${y}" width="${innerW}" height="${laneH}" rx="5" fill="#ffffff" stroke="#e3e9e1" />`,
    );

    for (const purchase of purchases) {
      const purchaseKey = purchase.kind === "single" ? "S" : purchase.packId;
      if (purchaseKey !== packId) continue;
      const startIndex = indexByDate.get(purchase.purchaseDate) ?? 0;
      const endIndex = indexByDate.get(purchase.lastTripDate) ?? startIndex;
      const x = padL + startIndex * dayWidth;
      const width = Math.max(2, (endIndex - startIndex + 1) * dayWidth - 1.2);
      const color = packColor(packId);
      const title = `${purchase.kind === "single" ? "单程票" : `${packId} 票`} · ${slashDate(
        purchase.purchaseDate,
      )} 至 ${slashDate(purchase.lastTripDate)} · 用掉 ${purchase.used}/${purchase.rides} 次`;
      svg.push(
        `<rect x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" width="${width.toFixed(1)}" height="${laneH - 6}" rx="3" fill="${color}" opacity="0.9"><title>${escapeHtml(title)}</title></rect>`,
      );
      if (width > 34) {
        svg.push(
          `<text x="${(x + width / 2).toFixed(1)}" y="${(y + laneH / 2 + 3.4).toFixed(1)}" fill="#ffffff" font-size="9.5" font-weight="600" text-anchor="middle" pointer-events="none">${escapeHtml(packId)} · ${purchase.used}</text>`,
        );
      }
    }
  }

  svg.push("</svg>");
  els.timeline.innerHTML = svg.join("");
  els.timelineLegend.innerHTML = packIds
    .map((packId) => {
      const count = best.byPack[packId]?.count ?? 0;
      const label = packId === "S" ? "单程票" : `${packId} 票`;
      return `<span class="legend-item"><span class="legend-swatch" style="background:${packColor(
        packId,
      )}"></span>${escapeHtml(label)} × ${count}</span>`;
    })
    .join("");
}

function renderComparison(analysis) {
  const { best, payPerRide } = analysis;
  const trips = analysis.calendar.stats.trips;
  const dayCount = analysis.calendar.stats.days;

  if (els.comparisonHint) {
    els.comparisonHint.textContent = `同样 ${dayCount} 天`;
  }
  const rows = [
    {
      label: "全程单程票",
      sub: `${trips} 次 × ${money(analysis.config.singleFareCents)}`,
      total: payPerRide.totalCents,
      color: "#7b857e",
    },
  ];

  for (const variant of analysis.variants) {
    rows.push({
      label: `只用 ${variant.pack.id} 票`,
      sub: `${variant.pack.rides} 次 / ${money(variant.pack.priceCents)}`,
      total: variant.result.feasible ? variant.result.totalCents : Infinity,
      color: packColor(variant.pack.id),
    });
  }

  if (analysis.config.allowSingle) {
    rows.push({
      label: "纯计次票",
      sub: mixText(analysis.packsOnly),
      total: analysis.packsOnly.totalCents,
      color: "#0e7490",
    });
  }

  rows.push({
    label: analysis.config.allowSingle ? "最优组合" : "最优计次票组合",
    sub: mixText(best),
    total: best.totalCents,
    color: "#0f7a52",
    best: true,
  });

  const finite = rows.map((row) => row.total).filter(Number.isFinite);
  const maxTotal = Math.max(...finite, 1);

  els.comparison.innerHTML = rows
    .map((row) => {
      const feasible = Number.isFinite(row.total);
      const percent = feasible ? Math.max(1.5, (row.total / maxTotal) * 100) : 0;
      const badge = row.best
        ? '<span class="cmp-badge">最省</span>'
        : feasible && row.total === best.totalCents
          ? '<span class="cmp-badge">并列</span>'
          : "";
      const value = feasible ? money(row.total) : "不可行";
      const perTrip = feasible && trips > 0 ? money(row.total / trips) : "—";
      return `
        <div class="cmp-row ${row.best ? "is-best" : ""}">
          <div class="cmp-label">
            <strong>${escapeHtml(row.label)}${badge}</strong>
            <small>${escapeHtml(row.sub)}</small>
          </div>
          <div class="cmp-bar" aria-hidden="true">
            <span style="width:${percent.toFixed(1)}%;--bar:${row.color}"></span>
          </div>
          <div class="cmp-value">${value}<small>${perTrip} / 程</small></div>
        </div>`;
    })
    .join("");
}

function renderSensitivity(analysis) {
  let hasMissing = false;
  els.sensitivityBody.innerHTML = analysis.sensitivity
    .map((row) => {
      const current = row.years === state.years;
      const result = row.result;
      const missing = row.calendar.stats.unknownYears.length > 0;
      if (missing) hasMissing = true;
      const cells = result.feasible
        ? `<td class="num">${money(result.totalCents)}</td>
           <td class="num">${money(result.costPerDayCents)}</td>
           <td class="num">${money(result.costPerTripCents)}</td>
           <td class="num">${result.totalWastedRides}</td>
           <td class="num">${result.singlesCount}</td>`
        : `<td class="num" colspan="5">不可行</td>`;
      return `<tr class="${current ? "is-current" : ""}">
        <td>${row.years} 年${current ? " · 当前" : ""}${missing ? " *" : ""}</td>
        ${cells}
      </tr>`;
    })
    .join("");
  els.sensitivityNote.hidden = !hasMissing;
}

/* ------------------------------------------------------------------ */
/* 年假日历                                                            */
/* ------------------------------------------------------------------ */

const LEAVE_KIND_LABELS = {
  weekday: "工作日",
  makeup: "调休补班",
  weekend: "周末",
  holiday: "法定休息日",
  leave: "年假",
  "unknown-weekday": "工作日（年份数据未知）",
  "unknown-weekend": "周末（年份数据未知）",
};

/** 起点月到终点月之间的所有月份。 */
function monthsInRange(startDate, endDate) {
  const months = [];
  let year = Number(startDate.slice(0, 4));
  let month = Number(startDate.slice(5, 7));
  const endYear = Number(endDate.slice(0, 4));
  const endMonth = Number(endDate.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push({ year, month });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

function leaveDayAriaLabel(day, holidayNames) {
  const parts = [day.date, LEAVE_KIND_LABELS[day.kind] ?? day.kind];
  const name = holidayNames[day.date];
  if (name) parts.push(name);
  if (day.leave && day.kind !== "leave") parts.push("已标记年假（该日本来不办公）");
  else if (day.leave) parts.push("已标记年假，再点一次取消");
  else if (day.isWorkday) parts.push("点一下标为年假");
  return parts.join(" · ");
}

function renderLeaveMonth(year, month, byDate, startDate, endDate, holidayNames) {
  const first = toISO(year, month, 1);
  const total = daysInMonth(year, month);
  const lead = (weekdayIndex(first) + 6) % 7; // 周一开头
  const cells = [];
  let leaveCount = 0;
  for (let i = 0; i < lead; i += 1) {
    cells.push('<span class="cal-day is-void" aria-hidden="true"></span>');
  }
  for (let dayNumber = 1; dayNumber <= total; dayNumber += 1) {
    const iso = toISO(year, month, dayNumber);
    const day = iso >= startDate && iso <= endDate ? byDate.get(iso) : null;
    if (!day) {
      cells.push('<span class="cal-day is-void" aria-hidden="true"></span>');
      continue;
    }
    if (day.kind === "leave") leaveCount += 1;
    const classes = ["cal-day", `is-${day.kind}`];
    if (!day.yearKnown) classes.push("is-unknown");
    if (day.leave && day.kind !== "leave") classes.push("is-extra-leave");
    if (iso === TODAY) classes.push("is-today");
    const disabled = !day.isWorkday && !day.leave;
    const pressed = day.leave
      ? ' aria-pressed="true"'
      : day.isWorkday
        ? ' aria-pressed="false"'
        : "";
    const label = escapeHtml(leaveDayAriaLabel(day, holidayNames));
    cells.push(
      `<button type="button" class="${classes.join(" ")}" data-leave-date="${iso}"${disabled ? " disabled" : ""}${pressed} aria-label="${label}" title="${label}">${dayNumber}</button>`,
    );
  }
  const trailing = (7 - ((lead + total) % 7)) % 7;
  for (let i = 0; i < trailing; i += 1) {
    cells.push('<span class="cal-day is-void" aria-hidden="true"></span>');
  }
  return `<div class="cal-month">
      <h5>${month} 月${leaveCount > 0 ? `<span class="cal-month-leave">年假 ${leaveCount}</span>` : ""}</h5>
      <div class="cal-weekdays" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
      <div class="cal-grid" role="group" aria-label="${year} 年 ${month} 月">${cells.join("")}</div>
    </div>`;
}

function renderLeaveCalendar(analysis) {
  if (!analysis?.calendar) return;
  const { calendar } = analysis;
  const stats = calendar.stats;
  const ridesPerDay = analysis.config.ridesPerWorkday;
  const workdaysBefore = stats.workdays + stats.manualLeaveDays;
  const tripsBefore = stats.trips + stats.manualLeaveDays * ridesPerDay;
  const outside = state.manualRestDays.filter(
    (date) => date < calendar.startDate || date > calendar.endDate,
  ).length;

  const summary = [
    stats.manualLeaveDays > 0 ? `已用年假 ${stats.manualLeaveDays} 天` : "还没有标记年假",
    `工作日 ${workdaysBefore} → ${stats.workdays}`,
    `行程 ${tripsBefore} → ${stats.trips}`,
  ];
  if (outside > 0) summary.push(`区间外 ${outside} 天暂不生效`);
  els.leaveSummary.textContent = summary.join(" · ");
  els.clearLeaves.hidden = state.manualRestDays.length === 0;

  const byDate = new Map(calendar.days.map((day) => [day.date, day]));
  const holidayNames = { ...HOLIDAY_NAMES, ...imported.names };
  const months = monthsInRange(calendar.startDate, calendar.endDate);
  const byYear = new Map();
  for (const item of months) {
    if (!byYear.has(item.year)) byYear.set(item.year, []);
    byYear.get(item.year).push(item.month);
  }

  // 重渲染会替换整个网格：先保存滚动位置，避免点一天就跳回顶部。
  const scrollTop = els.leaveCalendar.scrollTop;
  const html = [];
  for (const [year, monthList] of byYear) {
    html.push(
      `<section class="cal-year" id="leave-year-${year}"><h4>${year} 年</h4><div class="cal-months">`,
    );
    for (const month of monthList) {
      html.push(
        renderLeaveMonth(
          year,
          month,
          byDate,
          calendar.startDate,
          calendar.endDate,
          holidayNames,
        ),
      );
    }
    html.push("</div></section>");
  }
  els.leaveCalendar.innerHTML = html.join("");
  els.leaveCalendar.scrollTop = scrollTop;

  els.leaveYearChips.innerHTML = [...byYear.keys()]
    .map(
      (year) =>
        `<button class="cal-year-chip" type="button" data-scroll-year="${year}">${year} 年</button>`,
    )
    .join("");

  if (pendingLeaveFocus) {
    const button = els.leaveCalendar.querySelector(
      `button[data-leave-date="${pendingLeaveFocus}"]`,
    );
    pendingLeaveFocus = "";
    button?.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ */
/* holiday-cn JSON 导入                                                */
/* ------------------------------------------------------------------ */

function parseImportedHolidays(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("文件不是合法 JSON。");
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const days = {};
  const names = {};
  const years = new Set();
  const completeYears = new Set();
  for (const entry of list) {
    if (
      !entry ||
      !Number.isInteger(entry.year) ||
      !Array.isArray(entry.days)
    ) {
      throw new Error("需要 holiday-cn 的 { year, days: [...] } 结构。");
    }
    years.add(entry.year);
    // holiday-cn 的官方年份文件带 papers（国务院公告链接）；只有这种文件
    // 才视为该年数据完整。手写的部分日期文件只补充日期，不解除“未知年份”警告。
    if (Array.isArray(entry.papers) && entry.papers.length > 0) {
      completeYears.add(entry.year);
    }
    for (const day of entry.days) {
      const date = String(day?.date ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error(`日期格式不对：${date || "(空)"}`);
      }
      if (typeof day.isOffDay !== "boolean") {
        throw new Error(`${date} 缺少 isOffDay 布尔值。`);
      }
      days[date] = day.isOffDay ? 0 : 1;
      if (day.name) names[date] = String(day.name);
    }
  }
  if (Object.keys(days).length === 0) {
    throw new Error("文件里没有日期数据。");
  }
  return { days, names, years: [...years], completeYears: [...completeYears] };
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

renderControls();
bindEvents();
computeAndRender();
