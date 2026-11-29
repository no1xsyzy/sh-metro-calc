// 独立的“按天/按次状态”参照实现，用来交叉验证 engine.js 的一维 DP。
//
// 状态：当前处理到第 i 次行程；手里可能还有一张计次票，剩 rem 次、到期日 expiry。
// 每次行程有三种选择：
//   1. 用手里这张票（免费，需 i 的日期 <= expiry）
//   2. 新买一张票（付全价；手里旧票丢弃，等于允许“故意浪费”）
//   3. 买单程票（付单程价；手里旧票保留，之后仍可用）
//
// 这个参照实现允许“旧票没用完就买新票”和“用单程票插在旧票使用中间”，
// 是比 engine 的模型更宽松的搜索空间；如果 engine 的结果与它一致，说明
// “每张票连续用满 + 不提前废票”的剪枝没有丢最优解。

import { addDays } from "../src/engine.js";

export function bruteForceSolve({
  trips,
  packs,
  singleFareCents = 0,
  allowSingle = true,
}) {
  if (trips.length === 0) return 0;

  const memo = new Map();

  function rec(i, remaining, expiry) {
    if (i === trips.length) return 0;

    const key = `${i}|${remaining}|${expiry}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    const date = trips[i];
    let best = Number.POSITIVE_INFINITY;

    if (remaining > 0 && expiry >= date) {
      best = Math.min(best, rec(i + 1, remaining - 1, expiry));
    }

    for (const pack of packs) {
      best = Math.min(
        best,
        pack.priceCents +
          rec(i + 1, pack.rides - 1, addDays(date, pack.validityDays - 1)),
      );
    }

    if (allowSingle && singleFareCents > 0) {
      best = Math.min(best, singleFareCents + rec(i + 1, remaining, expiry));
    }

    memo.set(key, best);
    return best;
  }

  return rec(0, 0, "");
}

// 第二种参照：与 engine 同一个“按行程数”的 DP，但对每张票枚举所有
// 可能的使用次数 m' = 1..m（而不是只取最大 m），用来单独验证“用满不失最优”。
export function solveEnumeratingWaste({
  trips,
  packs,
  singleFareCents = 0,
  allowSingle = true,
}) {
  const R = trips.length;
  if (R === 0) return 0;

  const f = new Array(R + 1).fill(Number.POSITIVE_INFINITY);
  f[0] = 0;

  for (let r = 0; r < R; r += 1) {
    if (!Number.isFinite(f[r])) continue;

    if (allowSingle && singleFareCents > 0) {
      f[r + 1] = Math.min(f[r + 1], f[r] + singleFareCents);
    }

    for (const pack of packs) {
      const windowLast = addDays(trips[r], pack.validityDays - 1);
      let maxCover = 0;
      while (
        maxCover < pack.rides &&
        r + maxCover < R &&
        trips[r + maxCover] <= windowLast
      ) {
        maxCover += 1;
      }
      for (let used = 1; used <= maxCover; used += 1) {
        f[r + used] = Math.min(f[r + used], f[r] + pack.priceCents);
      }
    }
  }

  return f[R];
}
