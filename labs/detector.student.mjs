// SPDX-License-Identifier: Apache-2.0
// 学生练习骨架 · 死锁检测
// 实验三 / 实验四配套。只有签名和规则，实现留给你。
// 通过标准：node labs/run-tests.mjs 的 detector 组 10 项全 PASS。

/**
 * 构建等待图：进程 → 它等待的资源的持有者。
 *
 * 规则（测例会逐条检查）：
 *  1. 每个进程都要作为键出现在返回对象里，即使它没有出边（值为空数组）。
 *  2. 等待的资源没有持有者（owner 为 null / 空）→ 不建这条边。
 *  3. 资源由进程自己持有 → 不建边（自己等自己没有意义）。
 *  4. 同一进程对同一持有者的重复等待，只保留一条边。
 *  5. 邻接表里不要出现未知节点（不在 processes 里的 id）。
 *
 * @param {{id:string, waits:string[]|string|null}[]} processes
 *        waits 可能是数组，也可能是单个字符串或 null，要兼容。
 * @param {{id:string, owner:string|null}[]} resources
 * @returns {Record<string, string[]>} 邻接表，如 { A: ['B'], B: ['A'] }
 */
export function buildWaitGraph(processes, resources) {
  // TODO: 实现
  return {};
}

/**
 * 死锁分组：每个大小 ≥ 2 的强连通分量（SCC）就是一组互相等待的进程。
 * 每组附一条最短代表环，用于在界面上指出「谁和谁互相卡住」。
 *
 * 要求：
 *  - 用 Tarjan（或等价的线性算法）求 SCC，复杂度 O(V+E)；
 *  - 不要用「DFS 枚举所有环」——K10 完全图上环有 1013 个，会退化成阶乘复杂度；
 *  - 代表环从分量内任一点出发均可，但必须是图中真实存在的边闭合而成，
 *    且不重复经过同一节点；
 *  - 单节点自环（进程等自己持有的资源）按一组死锁处理，返回 cycle: [id]。
 *
 * @param {Record<string, string[]>} graph 邻接表
 * @returns {{nodes:string[], cycle:string[]}[]}
 */
export function findDeadlockGroups(graph) {
  // TODO: 先求强连通分量，再对 size ≥ 2 的分量用 BFS 找最短环
  return [];
}
