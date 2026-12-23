// SPDX-License-Identifier: Apache-2.0
/**
 * 银行家算法领域层。
 *
 * 职责：
 *  1. 计算 Need = Max − Allocation；
 *  2. 执行安全性检查并输出完整逐步推演轨迹（Trace）与阻塞诊断；
 *  3. 回溯枚举全部安全序列；
 *  4. 校验矩阵一致性（如 Allocation > Max 告警）。
 *
 * 约束：全部为纯函数，不修改调用方数组，不依赖 React / DOM。
 */

/**
 * 把输入转成非负整数；非法值或 <= 0 统一返回 0。
 * @param {unknown} v
 * @returns {number}
 */
function toCount(v) {
  const num = Number.parseInt(v, 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * 计算 Need = Max − Allocation。
 *
 * 防御性处理：
 *  1. 非数字（undefined / null / 字符串）按 0 处理；
 *  2. Max < Allocation 时差值记为 0，不抛异常；
 *  3. 行数取 n、max.length、allocation.length 三者的最小值。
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
 * 校验银行家矩阵的数据一致性（如 Allocation 是否超过 Max）。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number} [n]
 * @param {number} [m]
 * @returns {{valid:boolean, issues:{proc:string, res:string, procIndex:number, resIndex:number, alloc:number, max:number}[]}}
 */
export function validateBankerMatrix(max, allocation, n = max?.length ?? 0, m = max?.[0]?.length ?? 0) {
  const rows = Math.min(toCount(n), max?.length ?? 0, allocation?.length ?? 0);
  const cols = toCount(m);
  const issues = [];

  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const mx = Number(max[i]?.[j]) || 0;
      const al = Number(allocation[i]?.[j]) || 0;
      if (al > mx) {
        issues.push({
          proc: 'P' + i,
          res: 'R' + j,
          procIndex: i,
          resIndex: j,
          alloc: al,
          max: mx,
        });
      }
    }
  }

  return { valid: issues.length === 0, issues };
}

/**
 * 安全性检查：判断是否存在安全序列，并输出逐步推演轨迹与阻塞原因。
 *
 * 使用 Work / Finish / Sequence 的经典迭代扫描写法：
 *  - Work 初始化为 Available 副本；
 *  - 每轮依次扫描未完成进程，Need[i] ≤ Work 则完成并回收 Allocation[i]；
 *  - 规模 ≤ 32（所有教学与交互场景）时自动记录完整 trace，大矩阵压测时可跳过以维持亚毫秒耗时。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number[]} available
 * @param {number} [n]
 * @param {number} [m]
 * @param {{recordTrace?:boolean}} [options]
 * @returns {{
 *   safe: boolean,
 *   sequence: string[],
 *   trace: {step:number, round:number, procIndex:number, proc:string, need:number[], allocation:number[], workBefore:number[], workAfter:number[], passed:boolean, deficit:{resIndex:number, need:number, work:number}[]}[],
 *   blocked: {procIndex:number, proc:string, need:number[], work:number[], deficit:{resIndex:number, need:number, work:number}[]}[],
 *   finalWork: number[],
 * }}
 */
export function safetyCheck(
  max,
  allocation,
  available,
  n = max?.length ?? 0,
  m = max?.[0]?.length ?? 0,
  options = {},
) {
  const need = computeNeed(max, allocation, n, m);
  const rows = need.length;
  const cols = Number.isFinite(Number(m)) ? Number(m) : (max?.[0]?.length ?? 0);
  const work = Array.from({ length: cols }, (_, j) => Number(available?.[j]) || 0);
  const finished = Array(rows).fill(false);
  const sequence = [];
  const recordTrace = options.recordTrace ?? rows <= 32;
  const trace = [];

  let changed = true;
  let round = 0;

  while (changed) {
    changed = false;
    round++;
    for (let i = 0; i < rows; i++) {
      if (finished[i]) continue;

      const deficit = [];
      for (let j = 0; j < cols; j++) {
        if (need[i][j] > work[j]) {
          deficit.push({ resIndex: j, need: need[i][j], work: work[j] });
        }
      }

      if (deficit.length === 0) {
        const workBefore = recordTrace ? [...work] : null;
        const allocRow = recordTrace
          ? Array.from({ length: cols }, (_, j) => Number(allocation[i]?.[j]) || 0)
          : null;

        for (let j = 0; j < cols; j++) work[j] += Number(allocation[i]?.[j]) || 0;
        finished[i] = true;
        sequence.push('P' + i);
        changed = true;

        if (recordTrace) {
          trace.push({
            step: trace.length + 1,
            round,
            procIndex: i,
            proc: 'P' + i,
            need: [...need[i]],
            allocation: allocRow,
            workBefore,
            workAfter: [...work],
            passed: true,
            deficit: [],
          });
        }
      } else if (recordTrace) {
        trace.push({
          step: trace.length + 1,
          round,
          procIndex: i,
          proc: 'P' + i,
          need: [...need[i]],
          allocation: Array.from({ length: cols }, (_, j) => Number(allocation[i]?.[j]) || 0),
          workBefore: [...work],
          workAfter: [...work],
          passed: false,
          deficit,
        });
      }
    }
  }

  const safe = sequence.length === rows;
  const blocked = [];
  if (!safe) {
    for (let i = 0; i < rows; i++) {
      if (finished[i]) continue;
      const deficit = [];
      for (let j = 0; j < cols; j++) {
        if (need[i][j] > work[j]) {
          deficit.push({ resIndex: j, need: need[i][j], work: work[j] });
        }
      }
      blocked.push({
        procIndex: i,
        proc: 'P' + i,
        need: [...need[i]],
        work: [...work],
        deficit,
      });
    }
  }

  return { safe, sequence, trace, blocked, finalWork: [...work] };
}

/**
 * 枚举全部安全序列（用于界面上的「全部安全通道」）。
 *
 * 采用回溯 DFS，对大规模异常输入施加 hardCap = 5000 硬上限防止主线程卡死。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number[]} available
 * @param {number} [n]
 * @param {number} [m]
 * @param {number} [limit]
 * @returns {{sequences:string[][], total:number, truncated:boolean}}
 */
export function allSafeSequences(
  max,
  allocation,
  available,
  n = max?.length ?? 0,
  m = max?.[0]?.length ?? 0,
  limit = 60,
) {
  const need = computeNeed(max, allocation, n, m);
  const rows = need.length;
  const cols = Number.isFinite(Number(m)) ? Number(m) : (max?.[0]?.length ?? 0);
  const work0 = Array.from({ length: cols }, (_, j) => Number(available?.[j]) || 0);

  const sequences = [];
  const path = [];
  const done = Array(rows).fill(false);
  let total = 0;
  const hardCap = 5000;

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
    truncated: total > sequences.length,
  };
}
