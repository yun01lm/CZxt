// SPDX-License-Identifier: Apache-2.0
/**
 * 银行家算法领域层。
 *
 * 职责：计算 Need、执行安全性检查、枚举全部安全序列。
 * 全部是纯函数，输入矩阵、输出结果，不修改调用方数据。
 */

/**
 * 计算 Need = Max − Allocation。
 *
 * 防御性处理：
 *  1. 非数字（undefined / null / 字符串）按 0 处理；
 *  2. Max < Allocation 时差值记为 0，不抛异常；
 *  3. 行数取 n、max.length、allocation.length 三者的最小值，
 *     避免外部传入的 n 比真实数据大时越界。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number} [n]
 * @param {number} [m]
 * @returns {number[][]}
 */
export function computeNeed(max, allocation, n = max?.length ?? 0, m = max?.[0]?.length ?? 0) {
  const rows = Math.min(toCount(n), max?.length ?? 0, allocation?.length ?? 0);
  const cols = toCount(m);
  const need = [];

  for (let i = 0; i < rows; i++) {
    need[i] = [];
    for (let j = 0; j < cols; j++) {
      const mx = Number(max[i]?.[j]) || 0;
      const al = Number(allocation[i]?.[j]) || 0;
      need[i][j] = Math.max(0, mx - al);
    }
  }

  return need;
}

/**
 * 把输入转成非负整数；非法值或 0 统一返回 0。
 * @param {unknown} v
 * @returns {number}
 */
function toCount(v) {
  const num = Number.parseInt(v, 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * 安全性检查：判断是否存在一种顺序，让所有进程都能跑完。
 *
 * 使用 Work / Finish / sequence 的经典写法：
 *  - Work 是当前可用资源的副本；
 *  - 反复扫描未完成的进程，Need ≤ Work 就假定它完成并归还 Allocation；
 *  - 一轮里可以连续完成多个进程，顺序会影响返回的序列；
 *  - 扫描到没有任何进展为止。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number[]} available
 * @param {number} [n]
 * @param {number} [m]
 * @returns {{safe:boolean, sequence:string[]}}
 */
export function safetyCheck(max, allocation, available, n = max?.length ?? 0, m = max?.[0]?.length ?? 0) {
  const need = computeNeed(max, allocation, n, m);
  const rows = need.length;
  const cols = Number.isFinite(Number(m)) ? Number(m) : (max?.[0]?.length ?? 0);
  const work = Array.from({ length: cols }, (_, j) => Number(available?.[j]) || 0);
  const finished = Array(rows).fill(false);
  const sequence = [];
  let changed = true;

  while (changed) {
    changed = false;
    for (let i = 0; i < rows; i++) {
      if (!finished[i] && need[i].every((v, j) => v <= work[j])) {
        for (let j = 0; j < cols; j++) work[j] += Number(allocation[i]?.[j]) || 0;
        finished[i] = true;
        sequence.push('P' + i);
        changed = true;
      }
    }
  }

  // 所有进程都能完成才是安全状态；0 个进程时 sequence 为空且视为安全。
  return { safe: sequence.length === rows, sequence };
}

/**
 * 枚举全部安全序列（用于界面上的「全部安全通道」）。
 *
 * 采用回溯 DFS：每一步挑一个 Need ≤ Work 的未完成进程，完成后归还资源再递归。
 * 规模限制：界面最多 5 个进程，最多 120 条路径；这里再加一层硬上限，
 * 防止被算法层测试或异常输入拖入指数爆炸。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number[]} available
 * @param {number} [n]
 * @param {number} [m]
 * @param {number} [limit] 最多返回多少条完整路径
 * @returns {{sequences:string[][], total:number, truncated:boolean}}
 */
export function allSafeSequences(max, allocation, available, n = max?.length ?? 0, m = max?.[0]?.length ?? 0, limit = 60) {
  const need = computeNeed(max, allocation, n, m);
  const rows = need.length;
  const cols = Number.isFinite(Number(m)) ? Number(m) : (max?.[0]?.length ?? 0);
  const work0 = Array.from({ length: cols }, (_, j) => Number(available?.[j]) || 0);

  const sequences = [];
  const path = [];
  const done = Array(rows).fill(false);
  let total = 0;
  const hardCap = 5000; // total 达到上限后停止搜索，避免极端输入长时间占用主线程

  function walk(work, depth) {
    if (total >= hardCap) return;

    if (depth === rows) {
      total++;
      if (sequences.length < limit) sequences.push([...path]);
      return;
    }

    for (let i = 0; i < rows; i++) {
      if (done[i]) continue;
      if (!need[i].every((v, j) => v <= work[j])) continue;

      done[i] = true;
      path.push('P' + i);

      // 每个分支复制一份 Work，回溯时不会污染兄弟分支。
      const nextWork = work.map((w, j) => w + (Number(allocation?.[i]?.[j]) || 0));
      walk(nextWork, depth + 1);

      path.pop();
      done[i] = false;
      if (total >= hardCap) return;
    }
  }

  walk(work0, 0);

  return {
    sequences,
    total,
    // total 是真实计数（到达硬上限后不再增长）；sequences 只保留前 limit 条。
    truncated: total > sequences.length,
  };
}