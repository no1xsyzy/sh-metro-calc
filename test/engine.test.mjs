import test from "node:test";
import assert from "node:assert/strict";

import {
  HOLIDAY_DAYS,
  HOLIDAY_META,
  HOLIDAY_NAMES,
} from "../src/holidays.generated.js";
import {
  addDays,
  addYears,
  analyze,
  buildCalendar,
  buildInsights,
  daysInMonth,
  defaultPacks,
  defaultStartDate,
  diffDays,
  formatDateCN,
  money,
  normalizePacks,
  solve,
  todayInShanghai,
  validateConfig,
  weekdayIndex,
} from "../src/engine.js";
import {
  bruteForceSolve,
  solveEnumeratingWaste,
} from "./reference-solver.mjs";

const A = {
  id: "A",
  label: "A · 190 元 / 35 次",
  priceCents: 19_000,
  rides: 35,
  validityDays: 30,
};
const B = {
  id: "B",
  label: "B · 210 元 / 45 次",
  priceCents: 21_000,
  rides: 45,
  validityDays: 30,
};

function calendarFor(startDate, endDate, holidays = HOLIDAY_DAYS) {
  return buildCalendar({
    startDate,
    endDate,
    holidays,
    dataYears: HOLIDAY_META.years,
  });
}

function solveCalendar(calendar, packs, options = {}) {
  return solve({
    trips: calendar.trips.map((trip) => trip.date),
    packs,
    dayCount: calendar.stats.days,
    singleFareCents: options.singleFareCents ?? 1000,
    allowSingle: options.allowSingle ?? true,
  });
}

function assertPlanInvariants(result, calendar) {
  assert.equal(result.feasible, true);
  assert.equal(result.totalUsedRides, calendar.stats.trips);

  let expectedFirstTrip = 1;
  for (const purchase of result.purchases) {
    assert.equal(purchase.firstTrip, expectedFirstTrip);
    assert.equal(purchase.lastTrip, purchase.firstTrip + purchase.used - 1);
    expectedFirstTrip = purchase.lastTrip + 1;
    assert.ok(purchase.used >= 1);

    if (purchase.kind === "pack") {
      assert.equal(purchase.used + purchase.wasted, purchase.rides);
      assert.ok(purchase.used <= purchase.rides);
      assert.ok(
        purchase.lastTripDate <= purchase.validUntil,
        `${purchase.label} 的末次行程超过了有效期`,
      );
    } else {
      assert.equal(purchase.used, 1);
      assert.equal(purchase.wasted, 0);
    }
  }
  assert.equal(expectedFirstTrip, calendar.stats.trips + 1);

  const sum = result.purchases.reduce(
    (total, purchase) => total + purchase.priceCents,
    0,
  );
  assert.equal(sum, result.totalCents);
}

test("日历：2026-12-01 到 2027-11-30 的真实节假日与调休", () => {
  const calendar = calendarFor("2026-12-01", "2027-11-30");
  assert.equal(calendar.endDate, "2027-11-30");
  assert.equal(calendar.stats.days, 365);
  assert.equal(calendar.stats.workdays, 248);
  assert.equal(calendar.stats.trips, 496);
  assert.equal(calendar.stats.holidayOffDays, 29);
  assert.equal(calendar.stats.makeupWorkdays, 5);
  assert.deepEqual(calendar.stats.unknownYears, []);
  assert.equal(calendar.stats.dataComplete, true);

  const byDate = Object.fromEntries(calendar.days.map((day) => [day.date, day]));
  assert.equal(byDate["2026-12-01"].dow, 2); // 周二
  assert.equal(byDate["2026-12-01"].isWorkday, true);
  assert.equal(byDate["2026-12-05"].kind, "weekend");
  assert.equal(byDate["2027-01-01"].kind, "holiday");
  assert.equal(byDate["2027-01-31"].kind, "makeup");
  assert.equal(byDate["2027-02-05"].kind, "holiday");
  assert.equal(byDate["2027-02-13"].kind, "holiday");
  assert.equal(byDate["2027-02-14"].kind, "makeup");
  assert.equal(byDate["2027-02-15"].isWorkday, true);
  assert.equal(byDate["2027-04-05"].kind, "holiday");
  assert.equal(byDate["2027-05-08"].kind, "makeup");
  assert.equal(byDate["2027-10-01"].kind, "holiday");
  assert.equal(byDate["2027-10-09"].kind, "makeup");
});

test("日期工具与默认起点", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(diffDays("2026-12-01", "2027-11-30"), 364);
  assert.equal(addYears("2028-02-29", 1), "2029-02-28");
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(weekdayIndex("2026-12-01"), 2);
  assert.equal(formatDateCN("2027-02-04"), "2 月 4 日");
  assert.equal(money(246_000), "¥2,460.00");

  assert.equal(defaultStartDate("2026-11-29"), "2026-12-01");
  assert.equal(defaultStartDate("2025-01-01"), "2026-12-01");
  assert.equal(defaultStartDate("2027-01-15"), "2027-01-15");
  assert.match(todayInShanghai(new Date("2026-11-29T15:00:00Z")), /^2026-11-29$/);
});

test("默认参数：全年最优、A/B 混用、与参照 DP 一致", () => {
  const analysis = analyze({
    startDate: "2026-12-01",
    years: 1,
    holidays: HOLIDAY_DAYS,
    dataYears: HOLIDAY_META.years,
    holidayNames: HOLIDAY_NAMES,
    packs: defaultPacks(),
    singleFareCents: 1000,
    allowSingle: true,
  });

  assert.equal(analysis.calendar.stats.trips, 496);
  assert.equal(analysis.best.totalCents, 246_000);
  assert.equal(analysis.best.trips, 496);
  assert.equal(analysis.best.costPerDayCents, 246_000 / 365);
  assert.equal(analysis.best.costPerTripCents, 246_000 / 496);
  assert.equal(analysis.payPerRide.totalCents, 496_000);
  assert.ok(analysis.best.byPack.A.count > 0, "应混用 A 票");
  assert.ok(analysis.best.byPack.B.count > 0, "应混用 B 票");
  assert.equal(analysis.best.singlesCount, 0);
  assert.equal(analysis.best.totalWastedRides, 14);
  assertPlanInvariants(analysis.best, analysis.calendar);

  const trips = analysis.calendar.trips.map((trip) => trip.date);
  assert.equal(
    bruteForceSolve({
      trips,
      packs: defaultPacks(),
      singleFareCents: 1000,
      allowSingle: true,
    }),
    246_000,
    "与按天状态参照 DP 的总价不一致",
  );
  assert.equal(
    solveEnumeratingWaste({
      trips,
      packs: defaultPacks(),
      singleFareCents: 1000,
      allowSingle: true,
    }),
    246_000,
    "枚举所有使用次数的参照 DP 总价不一致",
  );

  assert.equal(analysis.sensitivity.length, 4);
  for (const row of analysis.sensitivity) {
    assert.equal(row.result.feasible, true);
    assert.ok(row.result.totalCents > 0);
  }
});

test("2027 春节：A 票在假期窗口里过渡，优于只用 B", () => {
  const calendar = calendarFor("2027-01-01", "2027-03-31");
  assert.equal(calendar.stats.trips, 118);

  const best = solveCalendar(calendar, [A, B]);
  assert.equal(best.totalCents, 61_000);
  assert.equal(best.singlesCount, 0);
  assertPlanInvariants(best, calendar);

  const aPurchases = best.purchases.filter((purchase) => purchase.packId === "A");
  assert.equal(aPurchases.length, 1);
  assert.equal(aPurchases[0].purchaseDate, "2027-02-02");
  assert.equal(aPurchases[0].used, 33);
  assert.equal(aPurchases[0].wasted, 2);
  assert.ok(
    best.purchases.some((purchase) => purchase.packId === "B"),
    "应混用 B",
  );

  // 只允许 B 时，春节窗口会浪费 12 次，总价更高；DP 仍选择不用单程票，
  // 因为 6 次单程票（60 元）比 12 次余票的代价更贵。
  const onlyB = solveCalendar(calendar, [B]);
  assert.equal(onlyB.totalCents, 63_000);
  assert.equal(onlyB.singlesCount, 0);
  assert.equal(
    onlyB.purchases.find((purchase) => purchase.purchaseDate === "2027-02-02").wasted,
    12,
  );

  assert.equal(
    bruteForceSolve({
      trips: calendar.trips.map((trip) => trip.date),
      packs: [A, B],
      singleFareCents: 1000,
      allowSingle: true,
    }),
    61_000,
  );
});

test("合成的 9 天假期：单程票过渡、节后开票可用于任意行程", () => {
  const syntheticHolidays = { ...HOLIDAY_DAYS };
  for (let day = 5; day <= 13; day += 1) {
    syntheticHolidays[`2027-01-${String(day).padStart(2, "0")}`] = 0;
  }

  const calendar = calendarFor("2027-01-04", "2027-03-19", syntheticHolidays);
  assert.equal(calendar.stats.trips, 88);

  const best = solveCalendar(calendar, [A, B]);
  assert.equal(best.totalCents, 49_000);
  assert.ok(best.singlesCount > 0, "应使用单程票");
  assert.equal(best.totalWastedRides, 1);
  assertPlanInvariants(best, calendar);

  const packStarts = best.purchases
    .filter((purchase) => purchase.kind === "pack")
    .map((purchase) => purchase.purchaseDate);
  assert.ok(packStarts.some((date) => date > "2027-01-13"), "假期后应开新票");
  assert.equal(
    packStarts.some((date) => date >= "2027-01-05" && date <= "2027-01-13"),
    false,
    "假期中不应开票",
  );

  const onlyB = solveCalendar(calendar, [B]);
  assert.equal(onlyB.totalCents, 50_000);
  assert.ok(onlyB.singlesCount > 0);

  assert.equal(
    bruteForceSolve({
      trips: calendar.trips.map((trip) => trip.date),
      packs: [A, B],
      singleFareCents: 1000,
      allowSingle: true,
    }),
    49_000,
  );

  const packsOnly = solveCalendar(calendar, [A, B], { allowSingle: false });
  const insights = buildInsights({
    calendar,
    best,
    packsOnly,
    payPerRide: { totalCents: 88 * 1000 },
    singleFareCents: 1000,
    allowSingle: true,
    holidayNames: {},
  });
  assert.ok(
    insights.some((insight) => insight.title.includes("单程票过渡")),
    "应生成单程票过渡解读",
  );
});

test("随机日历：一维 DP 与按状态暴力 DP 总价一致（含混用/单程票/浪费）", () => {
  function rng(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  function makeScenario(seed) {
    const random = rng(seed);
    const start = "2030-01-01";
    const days = 25 + Math.floor(random() * 25);
    const trips = [];
    for (let offset = 0; offset < days; offset += 1) {
      const date = addDays(start, offset);
      const roll = random();
      if (roll < 0.4) {
        trips.push(date, date);
      } else if (roll < 0.8) {
        trips.push(date);
      }
    }
    while (trips.length < 3) {
      trips.push(addDays(start, trips.length));
    }

    const packs = [];
    const packCount = 1 + Math.floor(random() * 3);
    for (let index = 0; index < packCount; index += 1) {
      packs.push({
        id: `P${index + 1}`,
        label: `P${index + 1}`,
        priceCents: 200 + Math.floor(random() * 1800),
        rides: 2 + Math.floor(random() * 9),
        validityDays: 2 + Math.floor(random() * 14),
      });
    }

    return {
      trips: trips.sort(),
      packs,
      dayCount: days,
      singleFareCents: 100 + Math.floor(random() * 400),
      allowSingle: random() < 0.7,
    };
  }

  for (let seed = 1; seed <= 80; seed += 1) {
    const scenario = makeScenario(seed);
    const actual = solve(scenario).totalCents;
    assert.equal(
      actual,
      bruteForceSolve(scenario),
      `seed ${seed}：与按状态参照 DP 不一致`,
    );
    assert.equal(
      actual,
      solveEnumeratingWaste(scenario),
      `seed ${seed}：与枚举使用次数的参照 DP 不一致`,
    );
  }
});

test("边界与校验", () => {
  const empty = solve({
    trips: [],
    packs: [A, B],
    dayCount: 0,
    singleFareCents: 1000,
    allowSingle: true,
  });
  assert.equal(empty.feasible, true);
  assert.equal(empty.totalCents, 0);

  const singleOnly = solve({
    trips: ["2030-01-01", "2030-01-02", "2030-01-03"],
    packs: [],
    dayCount: 3,
    singleFareCents: 500,
    allowSingle: true,
  });
  assert.equal(singleOnly.feasible, true);
  assert.equal(singleOnly.totalCents, 1500);
  assert.equal(singleOnly.singlesCount, 3);

  const impossible = solve({
    trips: ["2030-01-01"],
    packs: [],
    dayCount: 1,
    singleFareCents: 500,
    allowSingle: false,
  });
  assert.equal(impossible.feasible, false);

  assert.equal(normalizePacks([{ ...A, rides: 0 }]).errors.length, 1);
  assert.equal(normalizePacks([{ ...A, validityDays: 0 }]).errors.length, 1);
  assert.equal(
    normalizePacks([{ ...A }, { ...B, id: "A" }]).errors.length,
    1,
  );
  assert.deepEqual(
    validateConfig({
      singleFareCents: 0,
      packs: [A],
      ridesPerWorkday: 2,
      years: 1,
      startDate: "2026-12-01",
      today: "2026-11-29",
    }).length > 0,
    true,
  );

  const unknown = buildCalendar({
    startDate: "2028-01-01",
    years: 1,
    holidays: HOLIDAY_DAYS,
    dataYears: HOLIDAY_META.years,
  });
  assert.equal(unknown.stats.days, 366);
  assert.deepEqual(unknown.stats.unknownYears, [2028]);
  assert.equal(unknown.stats.dataComplete, false);
  assert.equal(
    unknown.days.some((day) => day.kind === "unknown-weekday"),
    true,
  );

  const weekendOnly = buildCalendar({
    startDate: "2026-12-05",
    endDate: "2026-12-06",
    holidays: HOLIDAY_DAYS,
    dataYears: HOLIDAY_META.years,
  });
  assert.equal(weekendOnly.stats.trips, 0);
  assert.equal(weekendOnly.stats.workdays, 0);
});

test("不再把假期窗口硬塞给新票：纯计次票对照更贵或相同", () => {
  const calendar = calendarFor("2027-01-04", "2027-03-19", (() => {
    const holidays = { ...HOLIDAY_DAYS };
    for (let day = 5; day <= 13; day += 1) {
      holidays[`2027-01-${String(day).padStart(2, "0")}`] = 0;
    }
    return holidays;
  })());

  const withSingles = solveCalendar(calendar, [A, B]);
  const packsOnly = solveCalendar(calendar, [A, B], { allowSingle: false });
  assert.ok(withSingles.totalCents <= packsOnly.totalCents);
  assert.ok(packsOnly.totalCents > withSingles.totalCents);
  assert.ok(withSingles.singlesCount > 0);
});
