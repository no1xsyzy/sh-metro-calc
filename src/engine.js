// 上海地铁计次票规划器 —— 纯计算引擎（不依赖 DOM）
//
// 核心模型：把区间内所有“行程”按时间排成 1..R（同一天两程日期相同），
// 求「从第 r 次行程覆盖到区间结束」的最低支出 h[r]，每个转移 = 买一张票 + 用掉它。
//
//   h[R+1] = 0
//   单程票边： h[r]        = min(h[r],        x + h[r+1])
//   计次票边： h[r]        = min(h[r],        p_k + h[r + m_k(r)])
//     m_k(r) = min(c_k, max{ m : t_{r+m-1} <= t_r + V_k - 1 })  // 这张票最多覆盖几次
//
// 从后往前递推后，再从 h[1] 正向重建：优先走计次票边（覆盖次数多者优先），
// 没有计次票落在最优路径上时才用单程票 —— 等价于「单程票后置」。
// 因为 h 只依赖「还没覆盖的行程」，单程票边可以单独推进 r，所以下一张计次票
// 不必从紧接着的行程开始：可以先付几次单程票，过完长假再开新票。
// 复杂度 O(R * K * c_max)，c_max = 45，即 O(n)。

import { money } from "./format.js";

export { money };

export const DAY_MS = 86_400_000;
export const START_FLOOR = "2026-12-01";
export const SINGLE_ID = "S";
/** 计次票默认有效期：首次使用当天起 31 个自然日（购买日 + 30 天）。 */
export const DEFAULT_VALIDITY_DAYS = 31;

export const DEFAULT_PACKS = Object.freeze([
  Object.freeze({
    id: "A",
    label: "A · 190 元 / 35 次",
    priceCents: 19_000,
    rides: 35,
    validityDays: DEFAULT_VALIDITY_DAYS,
  }),
  Object.freeze({
    id: "B",
    label: "B · 210 元 / 45 次",
    priceCents: 21_000,
    rides: 45,
    validityDays: DEFAULT_VALIDITY_DAYS,
  }),
]);

export function defaultPacks() {
  return DEFAULT_PACKS.map((pack) => ({ ...pack }));
}

/* ------------------------------------------------------------------ */
/* 日期工具：全部用 YYYY-MM-DD + UTC 正午做算术，避免时区/DST 问题      */
/* ------------------------------------------------------------------ */

export function isISODate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseISO(iso) {
  if (!isISODate(iso)) throw new Error(`非法日期: ${iso}`);
  return {
    y: Number(iso.slice(0, 4)),
    m: Number(iso.slice(5, 7)),
    d: Number(iso.slice(8, 10)),
  };
}

export function toISO(y, m, d) {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function addDays(iso, days) {
  const { y, m, d } = parseISO(iso);
  const date = new Date(Date.UTC(y, m - 1, d) + days * DAY_MS);
  return toISO(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function diffDays(from, to) {
  const a = parseISO(from);
  const b = parseISO(to);
  return Math.round(
    (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / DAY_MS,
  );
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addYears(iso, years) {
  const { y, m, d } = parseISO(iso);
  const nextYear = y + years;
  return toISO(nextYear, m, Math.min(d, daysInMonth(nextYear, m)));
}

/** 0 = 周日, 1 = 周一, ... 6 = 周六 */
export function weekdayIndex(iso) {
  const { y, m, d } = parseISO(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function formatDateCN(iso) {
  const { m, d } = parseISO(iso);
  return `${m} 月 ${d} 日`;
}

/** 按 Asia/Shanghai 取“今天”，返回 YYYY-MM-DD */
export function todayInShanghai(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** 默认起点 = max(今天, 2026-12-01) */
export function defaultStartDate(today = todayInShanghai()) {
  return today > START_FLOOR ? today : START_FLOOR;
}

/* ------------------------------------------------------------------ */
/* 配置校验                                                           */
/* ------------------------------------------------------------------ */

export function normalizePacks(packs) {
  const errors = [];
  const seen = new Set();
  const normalized = [];

  if (!Array.isArray(packs) || packs.length === 0) {
    return { packs: [], errors: ["至少需要一个计次票票种。"] };
  }

  packs.forEach((pack, index) => {
    const id = String(pack.id ?? `P${index + 1}`).trim() || `P${index + 1}`;
    const rides = Number(pack.rides);
    const priceCents = Math.round(Number(pack.priceCents));
    const validityDays = Number(pack.validityDays);

    if (id === SINGLE_ID) {
      errors.push(`票种 id 不能使用保留值 ${SINGLE_ID}。`);
      return;
    }
    if (seen.has(id)) {
      errors.push(`票种 id 重复：${id}。`);
      return;
    }
    if (!Number.isInteger(rides) || rides < 1 || rides > 500) {
      errors.push(`票种 ${id} 的次数必须是 1–500 的整数。`);
      return;
    }
    if (!Number.isInteger(priceCents) || priceCents <= 0 || priceCents > 100_000_000) {
      errors.push(`票种 ${id} 的价格必须大于 0。`);
      return;
    }
    if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 365) {
      errors.push(`票种 ${id} 的有效期必须是 1–365 天的整数。`);
      return;
    }

    seen.add(id);
    normalized.push({
      id,
      label: String(pack.label ?? `${money(priceCents)} / ${rides} 次`),
      priceCents,
      rides,
      validityDays,
    });
  });

  return { packs: normalized, errors };
}

export function validateConfig({
  singleFareCents,
  packs,
  ridesPerWorkday = 2,
  years = 1,
  startDate,
  today,
}) {
  const errors = [];
  if (!Number.isInteger(singleFareCents) || singleFareCents <= 0) {
    errors.push("单程票价必须大于 0。");
  }
  if (!Number.isInteger(ridesPerWorkday) || ridesPerWorkday < 1 || ridesPerWorkday > 6) {
    errors.push("每日乘车次数必须是 1–6 的整数。");
  }
  if (!Number.isInteger(years) || years < 1 || years > 10) {
    errors.push("统计年限必须是 1–10 年。");
  }
  if (!isISODate(startDate)) {
    errors.push("起始日期格式不正确。");
  } else if (today && startDate < today) {
    errors.push("起始日期不能早于今天（无法为过去买票）。");
  }

  const { errors: packErrors } = normalizePacks(packs);
  errors.push(...packErrors);
  return errors;
}

/* ------------------------------------------------------------------ */
/* 日历：法定工作日 + 每天行程                                          */
/* ------------------------------------------------------------------ */

/**
 * @param {object} options
 * @param {string} options.startDate
 * @param {string} [options.endDate] 提供时优先于 years（测试用）
 * @param {number} [options.years]
 * @param {Record<string, 0|1>} [options.holidays] 0=休, 1=补班；未列出按周末规则
 * @param {number[]} [options.dataYears] 有完整官方数据的年份
 * @param {number[]} [options.partialYears] 只导入了部分日期的年份（仍算未知年份）
 * @param {number} [options.ridesPerWorkday]
 * @param {string[]} [options.manualRestDays] 手动标记的年假休息日（YYYY-MM-DD）
 */
export function buildCalendar({
  startDate,
  endDate: explicitEndDate,
  years = 1,
  holidays = {},
  dataYears = [],
  partialYears = [],
  ridesPerWorkday = 2,
  manualRestDays = [],
}) {
  if (!isISODate(startDate)) throw new Error("起始日期格式不正确。");
  if (!Number.isInteger(ridesPerWorkday) || ridesPerWorkday < 1) {
    throw new Error("每日乘车次数必须是正整数。");
  }

  const endDate = explicitEndDate
    ? explicitEndDate
    : addDays(addYears(startDate, years), -1);
  if (!isISODate(endDate)) throw new Error("结束日期格式不正确。");
  if (endDate < startDate) throw new Error("结束日期不能早于起始日期。");

  const knownYears = new Set(dataYears.map(Number));
  const partialYearSet = new Set(partialYears.map(Number));
  const hasHoliday = (date) => Object.prototype.hasOwnProperty.call(holidays, date);
  // 年假只记录日期；非法日期直接忽略，重复日期自然去重。
  const leaveDays = new Set(
    (Array.isArray(manualRestDays) ? manualRestDays : []).filter(isISODate),
  );

  const days = [];
  const trips = [];
  const unknownYears = new Set();
  const partialInRange = new Set();
  let workdays = 0;
  let holidayOffDays = 0;
  let makeupWorkdays = 0;
  let manualLeaveDays = 0;

  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    const dateYear = Number(date.slice(0, 4));
    const dow = weekdayIndex(date);
    const markerKnown = hasHoliday(date);
    const marker = markerKnown ? holidays[date] : undefined;
    const yearKnown = knownYears.has(dateYear);
    const leave = leaveDays.has(date);

    // 先按法定节假日/补班/周末规则算“基础工作日”，年假只在此基础上做减法。
    let kind;
    let baseIsWorkday;
    if (marker === 0) {
      kind = "holiday";
      baseIsWorkday = false;
    } else if (marker === 1) {
      kind = "makeup";
      baseIsWorkday = true;
    } else if (dow === 0 || dow === 6) {
      kind = "weekend";
      baseIsWorkday = false;
    } else {
      kind = "weekday";
      baseIsWorkday = true;
    }

    if (!yearKnown) {
      unknownYears.add(dateYear);
      if (partialYearSet.has(dateYear)) partialInRange.add(dateYear);
      if (kind === "weekday") kind = "unknown-weekday";
      else if (kind === "weekend") kind = "unknown-weekend";
    }

    const isWorkday = baseIsWorkday && !leave;
    if (leave && baseIsWorkday) kind = "leave";

    if (marker === 0) holidayOffDays += 1;
    if (marker === 1 && isWorkday) makeupWorkdays += 1;
    if (leave && baseIsWorkday) manualLeaveDays += 1;
    if (isWorkday) workdays += 1;

    const dayIndex = days.length;
    days.push({
      date,
      index: dayIndex,
      dow,
      kind,
      isWorkday,
      yearKnown,
      leave,
      trips: isWorkday ? ridesPerWorkday : 0,
    });

    if (isWorkday) {
      for (let seq = 1; seq <= ridesPerWorkday; seq += 1) {
        trips.push({ date, dayIndex, seq });
      }
    }
  }

  const stats = {
    days: days.length,
    workdays,
    trips: trips.length,
    holidayOffDays,
    makeupWorkdays,
    manualLeaveDays,
    unknownYears: [...unknownYears].sort((a, b) => a - b),
    partialYears: [...partialInRange].sort((a, b) => a - b),
    dataComplete: unknownYears.size === 0,
    ridesPerWorkday,
    firstTripDate: trips[0]?.date ?? null,
    lastTripDate: trips[trips.length - 1]?.date ?? null,
  };

  return { startDate, endDate, days, trips, stats };
}

/* ------------------------------------------------------------------ */
/* DP                                                                 */
/* ------------------------------------------------------------------ */

/** 从第 startIndex 次行程当天开票，V 天窗口 + 票面次数内最多连续覆盖几次。 */
function maxCoverFrom(tripDates, startIndex, pack) {
  if (startIndex >= tripDates.length) return 0;
  const lastDate = addDays(tripDates[startIndex], pack.validityDays - 1);
  let covered = 0;
  while (
    covered < pack.rides &&
    startIndex + covered < tripDates.length &&
    tripDates[startIndex + covered] <= lastDate
  ) {
    covered += 1;
  }
  return covered;
}

function emptyResult(dayCount, reason = null) {
  return {
    feasible: reason === null,
    reason,
    trips: 0,
    dayCount,
    totalCents: 0,
    packCostCents: 0,
    singleCostCents: 0,
    singlesCount: 0,
    purchases: [],
    trace: [],
    byPack: {},
    totalUsedRides: 0,
    totalWastedRides: 0,
    costPerTripCents: 0,
    costPerDayCents: 0,
    startDate: null,
    endDate: null,
  };
}

/**
 * @param {object} options
 * @param {string[]} options.trips 行程日期（升序，一次行程一个元素）
 * @param {Array<{id:string,label:string,priceCents:number,rides:number,validityDays:number}>} options.packs
 * @param {number} options.dayCount 统计区间自然日数（用于日均）
 * @param {number} [options.singleFareCents]
 * @param {boolean} [options.allowSingle]
 *
 * 同价取舍：在保证总价最低的前提下，逐段优先买计次票（同一时点取覆盖行程更多
 * 的那张），只有在没有任何计次票能落在最优路径上时才用单程票。于是单程票会被
 * 推到后面（例如 46 程得到 B(45) + 单程(1)，而不是 单程 + B）。
 */
export function solve({
  trips,
  packs,
  dayCount,
  singleFareCents = 0,
  allowSingle = true,
}) {
  const R = trips.length;
  const inputPacks = Array.isArray(packs) ? packs : [];
  const { packs: validPacks, errors } = normalizePacks(inputPacks);
  const singlePrice =
    allowSingle && Number.isInteger(singleFareCents) && singleFareCents > 0
      ? singleFareCents
      : null;

  if (R === 0) return emptyResult(dayCount);
  // “没有计次票”本身不算错误：只要单程票可用，仍然可以计算。
  const blockingErrors = inputPacks.length === 0 ? [] : errors;
  if (blockingErrors.length > 0) {
    return emptyResult(dayCount, blockingErrors.join(" "));
  }
  if (validPacks.length === 0 && singlePrice === null) {
    return {
      ...emptyResult(dayCount, "没有可用的票种：至少需要一个计次票，或允许单程票。"),
      trips: R,
      dayCount,
    };
  }

  // 反向 DP：h[r] = 覆盖第 r..R-1 次行程的最低支出。
  const h = new Float64Array(R + 1);
  h.fill(Number.POSITIVE_INFINITY);
  h[R] = 0;

  for (let r = R - 1; r >= 0; r -= 1) {
    let best = singlePrice === null ? Number.POSITIVE_INFINITY : singlePrice + h[r + 1];
    for (const pack of validPacks) {
      const m = maxCoverFrom(trips, r, pack);
      if (m === 0) continue;
      const cost = pack.priceCents + h[r + m];
      if (cost < best) best = cost;
    }
    h[r] = best;
  }

  if (!Number.isFinite(h[0])) {
    return {
      ...emptyResult(dayCount, "在给定票种下无法覆盖全部行程。"),
      trips: R,
    };
  }

  // 正向重建：每一步都走「当前在最优路径上」的边；计次票优先、覆盖更多者优先。
  const trace = [];
  let cursor = 0;
  let spent = 0;
  while (cursor < R) {
    let pick = null;
    for (const pack of validPacks) {
      const m = maxCoverFrom(trips, cursor, pack);
      if (m === 0) continue;
      if (pack.priceCents + h[cursor + m] !== h[cursor]) continue;
      if (!pick || m > pick.m) pick = { pack, m };
    }

    if (pick) {
      trace.push({
        rBefore: cursor,
        rAfter: cursor + pick.m,
        used: pick.m,
        kind: "pack",
        pack: pick.pack,
        priceCents: pick.pack.priceCents,
        fBeforeCents: spent,
        fAfterCents: spent + pick.pack.priceCents,
      });
      spent += pick.pack.priceCents;
      cursor += pick.m;
      continue;
    }

    if (singlePrice !== null && singlePrice + h[cursor + 1] === h[cursor]) {
      trace.push({
        rBefore: cursor,
        rAfter: cursor + 1,
        used: 1,
        kind: "single",
        pack: null,
        priceCents: singlePrice,
        fBeforeCents: spent,
        fAfterCents: spent + singlePrice,
      });
      spent += singlePrice;
      cursor += 1;
      continue;
    }

    return {
      ...emptyResult(dayCount, "DP 回溯失败。"),
      trips: R,
    };
  }

  const purchases = trace.map((step, index) => {
    const isSingle = step.kind === "single";
    const pack = step.pack;
    const purchaseDate = trips[step.rBefore];
    return {
      seq: index + 1,
      kind: step.kind,
      packId: isSingle ? SINGLE_ID : pack.id,
      label: isSingle ? "单程票" : pack.label,
      priceCents: step.priceCents,
      rides: isSingle ? 1 : pack.rides,
      validityDays: isSingle ? 1 : pack.validityDays,
      purchaseDate,
      validUntil: isSingle
        ? purchaseDate
        : addDays(purchaseDate, pack.validityDays - 1),
      firstTrip: step.rBefore + 1,
      lastTrip: step.rAfter,
      firstTripDate: purchaseDate,
      lastTripDate: trips[step.rAfter - 1],
      used: step.used,
      wasted: isSingle ? 0 : pack.rides - step.used,
    };
  });

  const byPack = {};
  for (const pack of validPacks) {
    byPack[pack.id] = {
      id: pack.id,
      label: pack.label,
      count: 0,
      used: 0,
      wasted: 0,
      costCents: 0,
    };
  }
  byPack[SINGLE_ID] = {
    id: SINGLE_ID,
    label: "单程票",
    count: 0,
    used: 0,
    wasted: 0,
    costCents: 0,
  };

  let packCostCents = 0;
  let singleCostCents = 0;
  let singlesCount = 0;
  let totalUsedRides = 0;
  let totalWastedRides = 0;

  for (const purchase of purchases) {
    const bucket = byPack[purchase.packId];
    bucket.count += 1;
    bucket.used += purchase.used;
    bucket.wasted += purchase.wasted;
    bucket.costCents += purchase.priceCents;
    totalUsedRides += purchase.used;
    totalWastedRides += purchase.wasted;
    if (purchase.kind === "single") {
      singleCostCents += purchase.priceCents;
      singlesCount += 1;
    } else {
      packCostCents += purchase.priceCents;
    }
  }

  // 票种按输入顺序展示，单程票放最后。
  const orderedByPack = {};
  for (const pack of validPacks) orderedByPack[pack.id] = byPack[pack.id];
  orderedByPack[SINGLE_ID] = byPack[SINGLE_ID];

  const totalCents = h[0];

  return {
    feasible: true,
    reason: null,
    trips: R,
    dayCount,
    totalCents,
    packCostCents,
    singleCostCents,
    singlesCount,
    purchases,
    trace,
    byPack: orderedByPack,
    totalUsedRides,
    totalWastedRides,
    costPerTripCents: totalCents / R,
    costPerDayCents: totalCents / dayCount,
    startDate: trips[0],
    endDate: trips[R - 1],
  };
}

/* ------------------------------------------------------------------ */
/* 方案对比、敏感性、洞察                                              */
/* ------------------------------------------------------------------ */

function runWithConfig(calendar, packs, singleFareCents, allowSingle) {
  return solve({
    trips: calendar.trips.map((trip) => trip.date),
    packs,
    dayCount: calendar.stats.days,
    singleFareCents,
    allowSingle,
  });
}

function singleRunGroups(purchases) {
  const groups = [];
  for (const purchase of purchases) {
    const last = groups[groups.length - 1];
    if (purchase.kind === "single") {
      if (last && last.kind === "single") {
        last.items.push(purchase);
        last.used += purchase.used;
        last.costCents += purchase.priceCents;
      } else {
        groups.push({
          kind: "single",
          items: [purchase],
          used: purchase.used,
          costCents: purchase.priceCents,
          startDate: purchase.purchaseDate,
          endDate: purchase.purchaseDate,
        });
      }
      const group = groups[groups.length - 1];
      group.endDate = purchase.purchaseDate;
    } else {
      groups.push({ kind: "pack", purchase });
    }
  }
  return groups;
}

function holidayNamesBetween(holidayNames, fromDate, toDate) {
  if (!holidayNames) return [];
  const names = new Set();
  for (let date = fromDate; date <= toDate; date = addDays(date, 1)) {
    if (holidayNames[date]) names.add(holidayNames[date]);
  }
  return [...names];
}

/** 统计 [fromDate, toDate] 内最长的一段连续非工作日。 */
function longestNonWorkGap(calendar, fromDate, toDate) {
  let best = { days: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  for (const day of calendar.days) {
    if (day.date < fromDate || day.date > toDate) continue;
    if (!day.isWorkday) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > best.days) best = { days: run, start: runStart, end: day.date };
    } else {
      run = 0;
    }
  }
  return best;
}

/** 长假窗口里 A/B 混用通常比硬塞大票更省；找一张“用更小票”的购票记录来解释。 */
function findHolidayMixInsight({ calendar, best, packs, holidayNames }) {
  if (!packs || packs.length < 2) return null;
  const tripDates = calendar.trips.map((trip) => trip.date);
  let candidate = null;

  for (const purchase of best.purchases) {
    if (purchase.kind !== "pack" || purchase.wasted <= 0) continue;
    const gap = longestNonWorkGap(calendar, purchase.purchaseDate, purchase.validUntil);
    if (gap.days < 5) continue;

    const startIndex = purchase.firstTrip - 1;
    for (const pack of packs) {
      if (pack.id === purchase.packId) continue;
      const otherUsed = maxCoverFrom(tripDates, startIndex, pack);
      const otherWasted = pack.rides - otherUsed;
      if (otherWasted > purchase.wasted) {
        const diff = otherWasted - purchase.wasted;
        if (!candidate || diff > candidate.diff) {
          candidate = {
            purchase,
            pack,
            otherUsed,
            otherWasted,
            diff,
            gap,
          };
        }
      }
    }
  }

  if (!candidate) return null;
  const names = holidayNamesBetween(
    holidayNames,
    candidate.gap.start,
    candidate.gap.end,
  );
  const holidayText = names.length ? `（${names.join("、")}）` : "";
  return {
    tone: "info",
    title: `长假窗口用 ${candidate.purchase.packId} 票更省`,
    text:
      `${formatDateCN(candidate.purchase.purchaseDate)} 开的「${candidate.purchase.label}」` +
      `在 ${candidate.gap.days} 天无通勤${holidayText}的窗口里用掉 ` +
      `${candidate.purchase.used}/${candidate.purchase.rides} 次；` +
      `同一时点改开「${candidate.pack.label}」会浪费 ${candidate.otherWasted} 次，` +
      `多浪费 ${candidate.diff} 次。`,
  };
}

export function buildInsights({
  calendar,
  best,
  packsOnly,
  payPerRide,
  allowSingle,
  packs,
  holidayNames,
}) {
  const insights = [];
  const R = calendar.stats.trips;

  if (R === 0) {
    insights.push({
      tone: "warn",
      title: "区间内没有工作日",
      text: "当前起点/年限下没有任何法定工作日行程，换一个区间再试。",
    });
    return insights;
  }

  if (!best?.feasible) {
    insights.push({
      tone: "warn",
      title: "无可行方案",
      text: best?.reason ?? "当前票种无法覆盖全部行程。",
    });
    return insights;
  }

  if (payPerRide && best.totalCents >= payPerRide.totalCents) {
    insights.push({
      tone: "info",
      title: "单程票更划算",
      text: `全程单程票约 ${money(payPerRide.totalCents)}，不高于最优购票方案 ${money(
        best.totalCents,
      )}，不建议购买计次票。`,
    });
  } else if (payPerRide) {
    const saved = payPerRide.totalCents - best.totalCents;
    const pct = (saved / payPerRide.totalCents) * 100;
    insights.push({
      tone: "good",
      title: `比全程单程票省 ${money(saved)}`,
      text: `单程票总价 ${money(payPerRide.totalCents)}，最优方案 ${money(
        best.totalCents,
      )}，省 ${pct.toFixed(1)}%。`,
    });
  }

  if (allowSingle && best.singlesCount > 0) {
    const groups = singleRunGroups(best.purchases);
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (group.kind !== "single") continue;
      const next = groups[i + 1];

      // 这段单程票里最长的一段“无通勤间隔”：可能落在连续单程票之间，
      // 也可能落在最后一张单程票与下一张计次票之间。
      const dates = group.items.map((item) => item.purchaseDate);
      let bestGap = { days: 0, from: null, to: null };
      for (let j = 1; j < dates.length; j += 1) {
        const gap = diffDays(dates[j - 1], dates[j]) - 1;
        if (gap > bestGap.days) {
          bestGap = { days: gap, from: dates[j - 1], to: dates[j] };
        }
      }
      if (next && next.kind === "pack") {
        const gap = diffDays(dates[dates.length - 1], next.purchase.purchaseDate) - 1;
        if (gap > bestGap.days) {
          bestGap = {
            days: gap,
            from: dates[dates.length - 1],
            to: next.purchase.purchaseDate,
          };
        }
      }

      if (next && next.kind === "pack" && bestGap.days >= 5) {
        const names = holidayNamesBetween(holidayNames, bestGap.from, bestGap.to);
        const holidayText = names.length ? `（${names.join("、")}）` : "";
        insights.push({
          tone: "good",
          title: "单程票过渡，避开长假窗口",
          text:
            `用 ${group.used} 次单程票（${money(group.costCents)}）覆盖 ` +
            `${formatDateCN(group.startDate)} 到 ${formatDateCN(group.endDate)} 的零星行程，` +
            `中间有 ${bestGap.days} 天无通勤${holidayText}；` +
            `等到 ${formatDateCN(next.purchase.purchaseDate)} 再开「${next.purchase.label}」，` +
            `不让 ${next.purchase.validityDays} 天有效期消耗在假期里。`,
        });
      } else if (!next) {
        insights.push({
          tone: "good",
          title: "期末单程票收尾",
          text:
            `最后 ${group.used} 次行程用单程票（${money(group.costCents)}）收尾，` +
            "不再为少量剩余行程买整张计次票。",
        });
      }
    }
  }

  const mixInsight = findHolidayMixInsight({ calendar, best, packs, holidayNames });
  if (mixInsight) insights.push(mixInsight);

  if (best.totalWastedRides > 0) {
    const lastPack = [...best.purchases].reverse().find((p) => p.kind === "pack");
    insights.push({
      tone: "info",
      title: `计次票共剩 ${best.totalWastedRides} 次未用`,
      text:
        `有效期内坐不完的次数按已付成本计入` +
        (lastPack ? `（最后一张「${lastPack.label}」剩 ${lastPack.wasted} 次）` : "") +
        "；这是计次票有效期与假期共同造成的，属于正常损耗。",
    });
  }

  if (allowSingle && packsOnly?.feasible && packsOnly.totalCents > best.totalCents) {
    const saved = packsOnly.totalCents - best.totalCents;
    insights.push({
      tone: "good",
      title: `单程票过渡比纯计次票省 ${money(saved)}`,
      text: `纯计次票（只用 A/B）总价 ${money(packsOnly.totalCents)}，允许单程票后 ${money(
        best.totalCents,
      )}。`,
    });
  }

  if (best.singlesCount === 0 && packsOnly?.feasible) {
    insights.push({
      tone: "info",
      title: "全程计次票覆盖",
      text: "没有出现「用单程票过渡」的必要，A/B 组合已覆盖全部行程。",
    });
  }

  return insights.slice(0, 5);
}

/**
 * 一次完整分析：日历 + 最优 + 纯计次票 + 单票种对比 + 年限敏感性。
 */
export function analyze({
  startDate,
  years = 1,
  holidays = {},
  dataYears = [],
  partialYears = [],
  holidayNames = {},
  ridesPerWorkday = 2,
  manualRestDays = [],
  packs,
  singleFareCents = 1000,
  allowSingle = true,
}) {
  const { packs: normalizedPacks, errors } = normalizePacks(packs);
  if (errors.length > 0) throw new Error(errors.join(" "));

  const calendar = buildCalendar({
    startDate,
    years,
    holidays,
    dataYears,
    partialYears,
    ridesPerWorkday,
    manualRestDays,
  });

  const best = runWithConfig(calendar, normalizedPacks, singleFareCents, allowSingle);
  const packsOnly = allowSingle
    ? runWithConfig(calendar, normalizedPacks, singleFareCents, false)
    : best;

  const variants = normalizedPacks.map((pack) => ({
    pack,
    result: runWithConfig(calendar, [pack], singleFareCents, false),
  }));

  const payPerRide = {
    totalCents: calendar.stats.trips * singleFareCents,
    costPerTripCents: singleFareCents,
    costPerDayCents:
      calendar.stats.days > 0
        ? (calendar.stats.trips * singleFareCents) / calendar.stats.days
        : 0,
    trips: calendar.stats.trips,
  };

  const sensitivityYears = [1, 2, 3, 5];
  const sensitivity = sensitivityYears.map((horizonYears) => {
    const horizonCalendar = buildCalendar({
      startDate,
      years: horizonYears,
      holidays,
      dataYears,
      partialYears,
      ridesPerWorkday,
      manualRestDays,
    });
    const result = runWithConfig(
      horizonCalendar,
      normalizedPacks,
      singleFareCents,
      allowSingle,
    );
    return {
      years: horizonYears,
      calendar: horizonCalendar,
      result,
    };
  });

  const insights = buildInsights({
    calendar,
    best,
    packsOnly,
    payPerRide,
    allowSingle,
    packs: normalizedPacks,
    holidayNames,
  });

  return {
    config: {
      startDate,
      years,
      ridesPerWorkday,
      packs: normalizedPacks,
      singleFareCents,
      allowSingle,
    },
    calendar,
    best,
    packsOnly,
    variants,
    payPerRide,
    sensitivity,
    insights,
  };
}
