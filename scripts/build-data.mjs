#!/usr/bin/env node
// 从 holiday-cn 子模块生成 src/holidays.generated.js。
// 用法: node scripts/build-data.mjs
//
// 子模块：https://github.com/NateScarlet/holiday-cn
// 数据格式：{ year, papers: string[], days: [{ name, date, isOffDay }] }
//
// 说明（来自 holiday-cn README）：年份按国务院文件标题年份归档，12 月的日期
// 可能写在下一年文件里。因此这里把所有年份按日期合并，并优先采用“日期所属
// 年份”的文件；冲突时记录 warning。

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const submoduleDir = path.join(root, "vendor", "holiday-cn");
const outFile = path.join(root, "src", "holidays.generated.js");
const SOURCE = "https://github.com/NateScarlet/holiday-cn";

function fail(message) {
  console.error(`[build-data] ${message}`);
  process.exit(1);
}

if (!fs.existsSync(submoduleDir)) {
  fail("缺少子模块 vendor/holiday-cn，请先运行 git submodule update --init");
}

const yearFiles = fs
  .readdirSync(submoduleDir)
  .filter((name) => /^\d{4}\.json$/.test(name))
  .sort();

if (yearFiles.length === 0) {
  fail("vendor/holiday-cn 中没有 YYYY.json 数据文件");
}

const files = [];
for (const name of yearFiles) {
  const full = path.join(submoduleDir, name);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (error) {
    fail(`${name} 不是合法 JSON: ${error.message}`);
  }
  if (!Number.isInteger(data.year) || !Array.isArray(data.days)) {
    fail(`${name} 缺少 year/days 字段`);
  }
  for (const day of data.days) {
    if (
      typeof day.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
      typeof day.isOffDay !== "boolean"
    ) {
      fail(`${name} 中存在非法日期条目: ${JSON.stringify(day)}`);
    }
  }
  files.push({
    year: data.year,
    papers: Array.isArray(data.papers) ? data.papers : [],
    days: data.days,
    file: name,
  });
}

files.sort((a, b) => a.year - b.year);

const byDate = new Map();
const warnings = [];

for (const file of files) {
  for (const day of file.days) {
    const dateYear = Number(day.date.slice(0, 4));
    const entry = {
      off: day.isOffDay,
      name: day.name || "",
      fileYear: file.year,
    };
    const prev = byDate.get(day.date);
    if (!prev) {
      byDate.set(day.date, entry);
      continue;
    }
    if (prev.off === entry.off) {
      if (!prev.name && entry.name) prev.name = entry.name;
      continue;
    }
    const prevMatches = prev.fileYear === dateYear;
    const curMatches = file.year === dateYear;
    if (!prevMatches && curMatches) {
      byDate.set(day.date, entry);
      warnings.push(
        `${day.date}: 采用 ${file.year}.json 的“${entry.off ? "休息" : "补班"}”，覆盖 ${prev.fileYear}.json 的冲突值`,
      );
    } else if (!prevMatches && !curMatches && file.year > prev.fileYear) {
      byDate.set(day.date, entry);
      warnings.push(
        `${day.date}: 两个文件冲突，采用较新的 ${file.year}.json（${entry.off ? "休息" : "补班"}）`,
      );
    } else {
      warnings.push(
        `${day.date}: 保留 ${prev.fileYear}.json 的“${prev.off ? "休息" : "补班"}”，忽略 ${file.year}.json 的冲突值`,
      );
    }
  }
}

function readSubmoduleHead(dir) {
  // 子模块的 .git 是一个 gitfile：gitdir: ../../.git/modules/vendor/holiday-cn
  try {
    const dotGit = path.join(dir, ".git");
    if (fs.existsSync(dotGit)) {
      const content = fs.readFileSync(dotGit, "utf8").trim();
      const match = content.match(/^gitdir:\s*(.+)$/m);
      if (match) {
        const gitDir = path.resolve(dir, match[1].trim());
        const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
        if (head.startsWith("ref: ")) {
          const ref = head.slice("ref: ".length).trim();
          const refFile = path.join(gitDir, ref);
          if (fs.existsSync(refFile)) {
            return fs.readFileSync(refFile, "utf8").trim();
          }
        }
        return head;
      }
    }
  } catch {
    /* 落到下面的 git 命令 */
  }
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

const commit = readSubmoduleHead(submoduleDir);
const dates = [...byDate.keys()].sort();

const days = {};
const names = {};
for (const date of dates) {
  const entry = byDate.get(date);
  days[date] = entry.off ? 0 : 1; // 0 = 休息日, 1 = 调休补班日
  if (entry.name) names[date] = entry.name;
}

const papers = {};
for (const file of files) {
  if (file.papers.length > 0) papers[file.year] = file.papers;
}

const meta = {
  source: SOURCE,
  submodule: "vendor/holiday-cn",
  commit,
  generatedAt: new Date().toISOString(),
  years: files.map((file) => file.year),
  papers,
  warnings,
};

const banner = `// AUTO-GENERATED FILE — do not edit by hand.
// 由 scripts/build-data.mjs 从 vendor/holiday-cn 生成。
// 数据源：${SOURCE}
// 子模块提交：${commit}
// 生成时间：${meta.generatedAt}
// 覆盖年份：${meta.years[0]}–${meta.years[meta.years.length - 1]}
// HOLIDAY_DAYS: 0 = 法定休息日, 1 = 调休补班工作日; 未列出的日期按普通周末/工作日规则。
`;

const body = `${banner}
export const HOLIDAY_META = Object.freeze(${JSON.stringify(meta, null, 2)});

export const HOLIDAY_DAYS = Object.freeze(${JSON.stringify(days, null, 2)});

export const HOLIDAY_NAMES = Object.freeze(${JSON.stringify(names, null, 2)});

export default { HOLIDAY_META, HOLIDAY_DAYS, HOLIDAY_NAMES };
`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, body, "utf8");

console.log(
  `[build-data] 写入 ${path.relative(root, outFile)}：` +
    `${files.length} 个年份文件, ${dates.length} 个日期条目, ${warnings.length} 条冲突警告, commit ${commit.slice(0, 12)}`,
);
if (warnings.length > 0) {
  for (const warning of warnings) console.warn(`  ! ${warning}`);
}
