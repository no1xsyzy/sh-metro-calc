#!/usr/bin/env node
// 命令行版报告：node scripts/report.mjs
// 用于快速核对默认参数下的结果，页面本身不依赖这个文件。

import {
  HOLIDAY_DAYS,
  HOLIDAY_META,
  HOLIDAY_NAMES,
} from "../src/holidays.generated.js";
import {
  analyze,
  defaultPacks,
  money,
} from "../src/engine.js";

const startDate = process.argv[2] ?? "2026-12-01";
const years = Number(process.argv[3] ?? 1);
const singleFareCents = Math.round(Number(process.argv[4] ?? 10) * 100);

const analysis = analyze({
  startDate,
  years,
  holidays: HOLIDAY_DAYS,
  dataYears: HOLIDAY_META.years,
  holidayNames: HOLIDAY_NAMES,
  ridesPerWorkday: 2,
  packs: defaultPacks(),
  singleFareCents,
  allowSingle: true,
});

const { calendar, best, packsOnly, payPerRide } = analysis;

console.log(
  `区间 ${calendar.startDate} → ${calendar.endDate}：` +
    `${calendar.stats.days} 天 / ${calendar.stats.workdays} 个工作日 / ${calendar.stats.trips} 次行程`,
);
console.log(
  `最优：${money(best.totalCents)}，日均 ${money(best.costPerDayCents)}，` +
    `每程 ${money(best.costPerTripCents)}，余票 ${best.totalWastedRides} 次`,
);
console.log(
  `票种：${Object.values(best.byPack)
    .filter((bucket) => bucket.count > 0)
    .map((bucket) => `${bucket.id} × ${bucket.count}（用 ${bucket.used}，余 ${bucket.wasted}）`)
    .join("；")}`,
);
console.log(
  `对比：全程单程票 ${money(payPerRide.totalCents)}；纯计次票 ${money(packsOnly.totalCents)}`,
);
console.log("\n购票顺序：");
for (const purchase of best.purchases) {
  console.log(
    `  ${String(purchase.seq).padStart(2, " ")}. ${purchase.purchaseDate} → ${purchase.lastTripDate} ` +
      `${purchase.kind === "single" ? "单程票" : `${purchase.packId} 票`} ` +
      `用 ${purchase.used}/${purchase.rides} 次，余 ${purchase.wasted}，${money(purchase.priceCents)}`,
  );
}

console.log("\nDP 前 5 步：");
for (let index = 0; index < Math.min(5, best.trace.length); index += 1) {
  const step = best.trace[index];
  console.log(
    `  r=${step.rBefore} + ${step.used} → r=${step.rAfter}，` +
      `${step.kind === "single" ? "单程票" : `${step.pack.id} 票`}，` +
      `f ${money(step.fBeforeCents)} + ${money(step.priceCents)} = ${money(step.fAfterCents)}`,
  );
}

console.log("\n方案解读：");
for (const insight of analysis.insights) {
  console.log(`  · ${insight.title}：${insight.text}`);
}

console.log("\n年限敏感性：");
for (const row of analysis.sensitivity) {
  const result = row.result;
  console.log(
    `  ${row.years} 年：${money(result.totalCents)}，日均 ${money(result.costPerDayCents)}，` +
      `每程 ${money(result.costPerTripCents)}，余票 ${result.totalWastedRides}，单程 ${result.singlesCount}`,
  );
}
