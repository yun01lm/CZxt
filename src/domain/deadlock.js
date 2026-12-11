// SPDX-License-Identifier: Apache-2.0
/**
 * 死锁检测领域层。
 *
 * 职责：把「进程 / 资源」的当前状态转成等待图，再用强连通分量（SCC）找出死锁环。
 * 这一层是纯函数，不依赖 React、DOM 或浏览器 API，可以直接在 Node 里测试。
 */

/**
 * 构建进程等待图。
 *
 * 边的含义：A → B 表示 A 正在等待一个由 B 持有的资源。
 * 规则：
 *  1. waits 兼容数组、单个字符串和 null（历史数据里三种都出现过）；
 *  2. 资源空闲时不建边，因为 A 可以直接拿到；
 *  3. 资源由自己持有时不建边，避免把「等自己」误判成死锁；
 *  4. 同一对进程之间只保留一条边。
 *
 * @param {{id:string, waits?:string[]|string|null}[]} processes
 * @param {{id:string, owner:string|null}[]} resources
 * @returns {Record<string, string[]>} 邻接表
 */
export function buildWaitGraph(processes, resources) {
  const graph = {};
  processes.forEach(p => (graph[p.id] = []));

  // 先建立「资源 → 持有者」索引，避免后面每个等待关系都线性扫描资源数组。
  const ownerOf = {};
  resources.forEach(r => { ownerOf[r.id] = r.owner; });

  processes.forEach(p => {
    const waits = Array.isArray(p.waits) ? p.waits : p.waits ? [p.waits] : [];
    waits.forEach(rid => {
      const owner = ownerOf[rid];
      if (owner && owner !== p.id && graph[owner] && !graph[p.id].includes(owner)) {
        graph[p.id].push(owner);
      }
    });
  });

  return graph;
}

/**
 * Tarjan 强连通分量（迭代版）。
 *
 * 为什么不用递归：进程数虽然限制在 8 个，但算法层被测试用来跑 300 节点的大图，
 * 递归写法在极端情况下会受调用栈限制；这里用显式栈模拟递归。
 *
 * @param {Record<string, string[]>} graph
 * @returns {string[][]} 每个 SCC 的节点列表
 */
function stronglyConnected(graph) {
  const index = {}, low = {}, onStack = {}, stack = [], sccs = [];
  let idx = 0;

  for (const root of Object.keys(graph)) {
    if (index[root] !== undefined) continue;

    // 栈帧格式：[节点, 下一条待访问边的下标]
    const work = [[root, 0]];
    index[root] = low[root] = idx++;
    stack.push(root);
    onStack[root] = true;

    while (work.length) {
      const frame = work[work.length - 1];
      const [u, i] = frame;
      const nbrs = graph[u] || [];

      if (i < nbrs.length) {
        frame[1]++;
        const v = nbrs[i];
        if (!(v in graph)) continue;

        if (index[v] === undefined) {
          // 树边：继续深入
          index[v] = low[v] = idx++;
          stack.push(v);
          onStack[v] = true;
          work.push([v, 0]);
        } else if (onStack[v]) {
          // 回边：用 v 的 index 更新当前节点的 low
          low[u] = Math.min(low[u], index[v]);
        }
      } else {
        // 当前节点的边访问完，回溯并合并 low 值
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low[parent] = Math.min(low[parent], low[u]);
        }

        // low == index 说明 u 是这个 SCC 的根，弹栈收集整组
        if (low[u] === index[u]) {
          const comp = [];
          let w;
          do {
            w = stack.pop();
            onStack[w] = false;
            comp.push(w);
          } while (w !== u);
          sccs.push(comp.reverse());
        }
      }
    }
  }

  return sccs;
}

/**
 * 在一个强连通分量里找一条最短的代表环。
 *
 * 从 comp[0] 出发做 BFS，第一次回到起点时得到的就是最短环。
 * BFS 只允许在分量内部走，保证环不会被其他分支带偏。
 *
 * @param {Record<string, string[]>} graph
 * @param {string[]} comp
 * @returns {string[]} 环上的节点顺序（闭合边由调用方补上）
 */
function shortestCycle(graph, comp) {
  const inComp = new Set(comp);
  const start = comp[0];
  const dist = { [start]: 0 }, prev = {};
  const queue = [start];
  let head = 0, best = null;

  while (head < queue.length) {
    const u = queue[head++];
    for (const v of graph[u] || []) {
      if (!inComp.has(v)) continue;

      if (v === start) {
        // 回到起点，沿 prev 回溯出路径
        const path = [];
        for (let x = u; x !== undefined; x = prev[x]) path.push(x);
        path.reverse();
        if (!best || path.length < best.length) best = path;
      } else if (dist[v] === undefined) {
        dist[v] = dist[u] + 1;
        prev[v] = u;
        queue.push(v);
      }
    }
  }

  // 理论上 SCC 一定含环；兜底返回整组，避免异常输入导致 null。
  return best || [...comp];
}

/**
 * 找出所有死锁组。
 *
 * 一个大小大于 1 的 SCC 必然含环；大小为 1 的分量只有存在自环时才算死锁。
 * 返回的 nodes 是该组涉及的全部进程，cycle 是其中一条真实闭合环。
 *
 * @param {Record<string, string[]>} graph
 * @returns {{nodes:string[], cycle:string[]}[]}
 */
export function findDeadlockGroups(graph) {
  const groups = [];
  for (const comp of stronglyConnected(graph)) {
    if (comp.length > 1) {
      groups.push({ nodes: comp, cycle: shortestCycle(graph, comp) });
    } else if ((graph[comp[0]] || []).includes(comp[0])) {
      groups.push({ nodes: comp, cycle: [comp[0]] });
    }
  }
  return groups;
}

/**
 * 只返回每条死锁环的节点顺序，适合只需要「有没有环」的场景。
 * @param {Record<string, string[]>} graph
 * @returns {string[][]}
 */
export function findCycles(graph) {
  return findDeadlockGroups(graph).map(g => g.cycle);
}