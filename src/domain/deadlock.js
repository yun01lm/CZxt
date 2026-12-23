// SPDX-License-Identifier: Apache-2.0
/**
 * 死锁检测领域层（单实例等待图 Tarjan SCC + 多实例资源分配图矩阵化简）。
 *
 * 职责：
 *  1. 兼容单实例（owner）与多实例（instances + owners）资源模型；
 *  2. 单实例场景：构建进程等待图（WFG），用迭代 Tarjan 算法在 O(V+E) 内求强连通分量（SCC），
 *     并在分量内部做 BFS 求最短代表环；
 *  3. 多实例场景：构建 Allocation / Request / Available 矩阵，执行资源分配图（RAG）矩阵化简，
 *     记录完整化简轨迹，并区分「等待图有环但可化简（非死锁）」与「不可化简（真死锁）」。
 *
 * 约束：纯函数模块，不依赖 React、DOM 或任何浏览器 API，可直接在 Node 环境中验证与对拍。
 */

/**
 * 将单实例或多实例资源对象归一化为统一结构。
 *
 * 兼容两种输入：
 *  - 旧版单实例：{ id: 'R1', owner: 'A' }
 *  - 新版多实例：{ id: 'R1', instances: 2, owners: ['A', 'B'] }
 *
 * @param {{id:string, owner?:string|null, instances?:number, owners?:string[]}} r
 * @returns {{id:string, instances:number, owners:string[], owner:string|null, available:number}}
 */
export function normalizeResource(r) {
  const parsed = Number.parseInt(r?.instances, 10);
  const rawOwners = Array.isArray(r?.owners)
    ? r.owners.filter(Boolean)
    : r?.owner
      ? [r.owner]
      : [];
  const instances = Math.max(1, Number.isFinite(parsed) ? parsed : 1, rawOwners.length);
  const owners = rawOwners.slice(0, instances);
  return {
    id: r.id,
    instances,
    owners,
    owner: owners[0] ?? null,
    available: Math.max(0, instances - owners.length),
  };
}

/**
 * 统计进程对各资源的持有或等待次数，兼容数组、单字符串和 null。
 * @param {string[]|string|null|undefined} list
 * @returns {string[]}
 */
function toIdList(list) {
  if (Array.isArray(list)) return list.filter(Boolean);
  if (typeof list === 'string' && list) return [list];
  return [];
}

/**
 * 构建进程等待图（Wait-For Graph）。
 *
 * 边的含义：A → B 表示 A 正在等待一个目前无空闲实例、且由 B 持有的资源。
 * 规则：
 *  1. waits 兼容数组、单个字符串和 null；
 *  2. 资源仍有空闲实例（available > 0）时不建边，因为 A 可直接获得；
 *  3. 资源由自己持有时不建边，避免把「等自己」误判成环；
 *  4. 同一对进程之间只保留一条边；
 *  5. 邻接表不包含未知进程节点。
 *
 * @param {{id:string, waits?:string[]|string|null}[]} processes
 * @param {{id:string, owner?:string|null, instances?:number, owners?:string[]}[]} resources
 * @returns {Record<string, string[]>} 邻接表
 */
export function buildWaitGraph(processes, resources) {
  const graph = {};
  (processes || []).forEach(p => {
    if (p?.id) graph[p.id] = [];
  });

  const resMap = new Map();
  (resources || []).forEach(r => {
    if (r?.id) resMap.set(r.id, normalizeResource(r));
  });

  (processes || []).forEach(p => {
    if (!p?.id || !graph[p.id]) return;
    const waits = toIdList(p.waits);
    waits.forEach(rid => {
      const res = resMap.get(rid);
      if (!res || res.available > 0) return;
      for (const owner of res.owners) {
        if (owner && owner !== p.id && graph[owner] && !graph[p.id].includes(owner)) {
          graph[p.id].push(owner);
        }
      }
    });
  });

  return graph;
}

/**
 * Tarjan 强连通分量（迭代栈版本，O(V + E)）。
 *
 * 使用显式工作栈保存 [节点, 下一条待访问边下标]，
 * 即使输入数百节点的大图也不会触及 JS 调用栈深度上限。
 *
 * @param {Record<string, string[]>} graph
 * @returns {string[][]} 每个 SCC 的节点列表
 */
function stronglyConnected(graph) {
  const index = {}, low = {}, onStack = {}, stack = [], sccs = [];
  let idx = 0;

  for (const root of Object.keys(graph)) {
    if (index[root] !== undefined) continue;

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
          index[v] = low[v] = idx++;
          stack.push(v);
          onStack[v] = true;
          work.push([v, 0]);
        } else if (onStack[v]) {
          low[u] = Math.min(low[u], index[v]);
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low[parent] = Math.min(low[parent], low[u]);
        }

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
 * 在单个强连通分量内部做 BFS，求一条最短的代表环。
 *
 * @param {Record<string, string[]>} graph
 * @param {string[]} comp
 * @returns {string[]} 环上节点顺序（闭合边由展示层补齐）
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

  return best || [...comp];
}

/**
 * 找出等待图中的所有死锁组（SCC 大小 ≥ 2，或存在自环的单节点）。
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
 * 只返回每组死锁的代表环节点顺序。
 * @param {Record<string, string[]>} graph
 * @returns {string[][]}
 */
export function findCycles(graph) {
  return findDeadlockGroups(graph).map(g => g.cycle);
}

/**
 * 多实例资源分配图（RAG）矩阵化简死锁检测算法。
 *
 * 对应操作系统教材中的「多实例死锁检测 / 资源分配图化简」：
 *  - 根据资源实例与持有者构造 Total、Allocation、Request、Available 矩阵；
 *  - Work ← Available，Finish ← [false]；
 *  - 反复寻找未完成且满足 Request[i] ≤ Work 的进程 i，将其化简（Finish[i]=true）
 *    并回收其已持有资源（Work += Allocation[i]）；
 *  - 迭代至不动点后，所有无法化简的进程即为处于死锁/永久阻塞状态的进程。
 *
 * 数学性质（汇合性）：因 Allocation 非负，Work 单调不减，任意化简顺序最终得到的不动点唯一。
 *
 * @param {{id:string, holds?:string[]|string|null, waits?:string[]|string|null}[]} processes
 * @param {{id:string, owner?:string|null, instances?:number, owners?:string[]}[]} resources
 * @returns {{
 *   isMultiInstance: boolean,
 *   processIds: string[],
 *   resourceIds: string[],
 *   total: number[],
 *   available: number[],
 *   allocation: number[][],
 *   request: number[][],
 *   steps: {step:number, proc:string, request:number[], allocation:number[], workBefore:number[], workAfter:number[], trivial:boolean}[],
 *   reducedOrder: string[],
 *   deadlocked: string[],
 *   coreDeadlocked: string[],
 *   blockedOnly: string[],
 *   finalWork: number[],
 *   reducible: boolean,
 * }}
 */
export function detectMultiInstanceDeadlock(processes, resources) {
  const ps = (processes || []).filter(p => p?.id);
  const rs = (resources || []).filter(r => r?.id).map(normalizeResource);
  const n = ps.length;
  const m = rs.length;

  const pIdx = new Map(ps.map((p, i) => [p.id, i]));
  const rIdx = new Map(rs.map((r, j) => [r.id, j]));

  const allocation = Array.from({ length: n }, () => Array(m).fill(0));
  const request = Array.from({ length: n }, () => Array(m).fill(0));
  const total = rs.map(r => r.instances);

  // 持有关系以资源侧 owners 为准（保证与资源总量一致），若某进程仅在 holds 中声明且资源无记录则忽略脏引用。
  rs.forEach((r, j) => {
    r.owners.forEach(pid => {
      const i = pIdx.get(pid);
      if (i !== undefined) allocation[i][j] += 1;
    });
  });

  // 等待关系按进程侧 waits 累加（支持对同一多实例资源等待多份）。
  ps.forEach((p, i) => {
    toIdList(p.waits).forEach(rid => {
      const j = rIdx.get(rid);
      if (j !== undefined) request[i][j] += 1;
    });
  });

  const available = rs.map((r, j) => {
    let used = 0;
    for (let i = 0; i < n; i++) used += allocation[i][j];
    return Math.max(0, r.instances - used);
  });

  const work = [...available];
  const finish = Array(n).fill(false);
  const steps = [];
  const reducedOrder = [];

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (finish[i]) continue;
      let canRun = true;
      for (let j = 0; j < m; j++) {
        if (request[i][j] > work[j]) {
          canRun = false;
          break;
        }
      }
      if (!canRun) continue;

      const workBefore = [...work];
      const allocRow = [...allocation[i]];
      const reqRow = [...request[i]];
      let holdsAny = false;
      let waitsAny = false;
      for (let j = 0; j < m; j++) {
        if (allocRow[j] > 0) holdsAny = true;
        if (reqRow[j] > 0) waitsAny = true;
        work[j] += allocRow[j];
      }
      finish[i] = true;
      reducedOrder.push(ps[i].id);
      steps.push({
        step: steps.length + 1,
        proc: ps[i].id,
        request: reqRow,
        allocation: allocRow,
        workBefore,
        workAfter: [...work],
        trivial: !holdsAny && !waitsAny,
      });
      changed = true;
    }
  }

  const deadlocked = [];
  const coreDeadlocked = [];
  const blockedOnly = [];

  for (let i = 0; i < n; i++) {
    if (finish[i]) continue;
    deadlocked.push(ps[i].id);
    const holdsAny = allocation[i].some(v => v > 0);
    if (holdsAny) coreDeadlocked.push(ps[i].id);
    else blockedOnly.push(ps[i].id);
  }

  return {
    isMultiInstance: rs.some(r => r.instances > 1),
    processIds: ps.map(p => p.id),
    resourceIds: rs.map(r => r.id),
    total,
    available,
    allocation,
    request,
    steps,
    reducedOrder,
    deadlocked,
    coreDeadlocked,
    blockedOnly,
    finalWork: work,
    reducible: deadlocked.length === 0,
  };
}

/**
 * 统一系统死锁分析入口：自动衔接单实例等待图与多实例矩阵化简。
 *
 * 语义：
 *  - 单实例系统（所有资源 instances === 1）：以等待图 Tarjan SCC 为主判定引擎，
 *    deadlockedProcs 为全部死锁组节点，hangingWaiters 为等待死锁资源但不在环内的进程；
 *  - 多实例系统（存在资源 instances > 1）：以矩阵化简为最终真值判定引擎；
 *    若等待图存在环但矩阵完全可化简，标记 cycleWithoutDeadlock = true，
 *    在教学界面直观展示「多实例下有环只是必要条件，不是充分条件」。
 *
 * @param {object[]} processes
 * @param {object[]} resources
 */
export function analyzeSystemState(processes, resources) {
  const waitGraph = buildWaitGraph(processes, resources);
  const wfgGroups = findDeadlockGroups(waitGraph);
  const matrix = detectMultiInstanceDeadlock(processes, resources);
  const isMultiInstance = matrix.isMultiInstance;

  if (!isMultiInstance) {
    const deadSet = new Set(wfgGroups.flatMap(g => g.nodes));
    const hangingWaiters = matrix.deadlocked.filter(id => !deadSet.has(id));
    return {
      mode: 'single-instance',
      isMultiInstance: false,
      waitGraph,
      wfgGroups,
      groups: wfgGroups,
      deadlockedProcs: [...deadSet],
      hangingWaiters,
      hasDeadlock: deadSet.size > 0,
      hasCycleInWfg: wfgGroups.length > 0,
      cycleWithoutDeadlock: false,
      matrix,
    };
  }

  // 多实例模式：以矩阵化简结果为准。
  const deadSet = new Set(matrix.deadlocked);
  const hasDeadlock = deadSet.size > 0;
  const cycleWithoutDeadlock = wfgGroups.length > 0 && !hasDeadlock;

  // 为恢复模块构造与死锁集合一致的分组（优先复用落入死锁集的 SCC 组）。
  let groups = [];
  if (hasDeadlock) {
    const covered = new Set();
    for (const g of wfgGroups) {
      const nodesInDead = g.nodes.filter(id => deadSet.has(id));
      if (nodesInDead.length > 0) {
        const cycleInDead = g.cycle.filter(id => deadSet.has(id));
        groups.push({
          nodes: nodesInDead,
          cycle: cycleInDead.length >= 2 ? cycleInDead : nodesInDead,
        });
        nodesInDead.forEach(id => covered.add(id));
      }
    }
    const uncovered = matrix.coreDeadlocked.filter(id => !covered.has(id));
    if (uncovered.length > 0) {
      groups.push({ nodes: uncovered, cycle: uncovered });
    } else if (groups.length === 0) {
      groups.push({ nodes: [...deadSet], cycle: [...deadSet] });
    }
  }

  return {
    mode: 'multi-instance',
    isMultiInstance: true,
    waitGraph,
    wfgGroups,
    groups,
    deadlockedProcs: [...deadSet],
    hangingWaiters: matrix.blockedOnly,
    hasDeadlock,
    hasCycleInWfg: wfgGroups.length > 0,
    cycleWithoutDeadlock,
    matrix,
  };
}
