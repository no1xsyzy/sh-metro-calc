// 金额格式化 —— 全仓唯一的货币展示逻辑。
//
// money(cents)：带千分位、两位小数，例如 ¥2,460.00。README 与 CLI 报告用这个口径。
// yuan(cents)：不带货币符号、整数金额去掉 .00，用于输入框回填与票种标题，例如 190。

export function money(cents) {
  if (!Number.isFinite(cents)) return "—";
  return `¥${(cents / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function yuan(cents) {
  if (!Number.isFinite(cents)) return "—";
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}
