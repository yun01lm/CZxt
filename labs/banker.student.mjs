// SPDX-License-Identifier: Apache-2.0
// 学生练习骨架 · 银行家算法
// 实验二 / 实验四配套。只有签名和规则，实现留给你。
// 通过标准：node labs/run-tests.mjs 的 banker 组 8 项全 PASS。

/**
 * Need = Max − Allocation，即每个进程「还差多少才能跑完」。
 *
 * 规则：
 *  1. 返回 n 行 m 列的二维数组；
 *  2. 差值不允许为负：Max < Allocation 时记 0（防御脏数据，不要抛异常）；
 *  3. 非数字（undefined / null / 字符串）按 0 处理；
 *  4. 行数按 max 与 allocation 中较短的那个截断（外部传来的 n 可能比数据多）。
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number} [n] 行数，缺省取 max.length
 * @param {number} [m] 列数，缺省取 max[0].length
 * @returns {number[][]}
 */
export function computeNeed(max, allocation, n = max?.length ?? 0, m = max?.[0]?.length ?? 0) {
  // TODO: 实现
  return [];
}

/**
 * 安全性检查：能否找到一个让所有进程都跑完的顺序。
 *
 * 算法（Work / Finish / Seq）：
 *  - Work ← Available 的副本；
 *  - Finish[i] ← false，Seq ← []；
 *  - 反复扫描：若 !Finish[i] 且 Need[i] 每个分量都 ≤ Work，
 *    则 Work += Allocation[i]，Finish[i] ← true，Seq.push('P' + i)；
 *  - 直到某一轮没有任何进程能完成；
 *  - 返回 { safe: Seq.length === 进程数, sequence: Seq }。
 *
 * 注意：
 *  1. 同一轮扫描里要继续往后找，不是每轮只完成一个——结果顺序会因此不同；
 *  2. 没有进程时（n = 0）视为安全，sequence 为空；
 *  3. 不要用递归，用迭代扫描，避免大 n 时栈过深；
 *  4. 返回的进程名格式是 'P0'、'P1'……
 *
 * @param {number[][]} max
 * @param {number[][]} allocation
 * @param {number[]} available
 * @param {number} [n]
 * @param {number} [m]
 * @returns {{safe:boolean, sequence:string[]}}
 */
export function safetyCheck(max, allocation, available, n = max?.length ?? 0, m = max?.[0]?.length ?? 0) {
  // TODO: 实现
  return { safe: false, sequence: [] };
}
