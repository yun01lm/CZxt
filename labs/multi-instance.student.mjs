// SPDX-License-Identifier: Apache-2.0
// 学生练习骨架 · 多实例资源分配图（RAG）矩阵化简死锁检测
// 实验四进阶任务配套。只有签名和规则，实现留给你。
// 通过标准：node labs/run-tests.mjs 的 multi 组 6 项全 PASS。

/**
 * 多实例资源分配图（RAG）矩阵化简死锁检测算法。
 *
 * 为什么不能只用等待图找环：
 *   当资源拥有多个实例（instances ≥ 2）时，「等待图存在环」只是死锁的必要条件，
 *   而不是充分条件——环内进程所等待的资源，可能由环外其他持有者完成释放后得到满足。
 *
 * 算法步骤：
 *  1. 对每个资源统计总实例数 instances、各进程持有量 Allocation[i][j]，
 *     以及 Available[j] = max(0, instances - Σ Allocation[i][j])；
 *  2. 统计各进程的等待需求 Request[i][j]（waits 兼容数组、单字符串或 null）；
 *  3. 初始化 Work = [...Available]，Finish = [false, ...]；
 *  4. 反复扫描：寻找未完成且满足 ∀j: Request[i][j] ≤ Work[j] 的进程 i，
 *     标记 Finish[i] = true，并将 Allocation[i] 回收累加至 Work，记录化简顺序 reducedOrder；
 *  5. 迭代至本轮无新进程可化简为止；
 *  6. 返回：{
 *       deadlocked: 所有未完成进程的 id 数组,
 *       reducedOrder: 依次完成化简的进程 id 数组,
 *       reducible: deadlocked.length === 0
 *     }。
 *
 * @param {{id:string, holds?:string[]|string|null, waits?:string[]|string|null}[]} processes
 * @param {{id:string, owner?:string|null, instances?:number, owners?:string[]}[]} resources
 * @returns {{deadlocked:string[], reducedOrder:string[], reducible:boolean}}
 */
export function detectMultiInstanceDeadlock(processes, resources) {
  // TODO: 实现多实例 RAG 矩阵化简算法
  return { deadlocked: [], reducedOrder: [], reducible: false };
}
