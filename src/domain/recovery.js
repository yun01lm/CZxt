// SPDX-License-Identifier: Apache-2.0
/**
 * 死锁恢复领域层（纯函数）。
 *
 * 职责：
 *  1. 维护多维度 PCB 代价评分模型（持有资源数、优先级、已运行工作量、综合加权代价）；
 *  2. 实现「撤销进程」与「抢占资源」两种恢复策略，兼容单实例与多实例资源；
 *  3. 提供不修改原状态的策略对比推演（dry-run），便于同屏量化比较不同方案的损失。
 *
 * 约束：纯函数模块，不依赖 React / DOM。
 */
import { analyzeSystemState, normalizeResource } from './deadlock.js';

export const RECOVERY_STRATEGIES = [
  {
    id: 'min_holds',
    label: '最少持有资源',
    short: '按持有数',
    desc: '优先牺牲持有资源最少的进程（默认教材基线，兼容实验四测例）。',
  },
  {
    id: 'low_priority',
    label: '最低优先级',
    short: '按优先级',
    desc: '优先牺牲优先级数值最低的后台/低优进程，保护高优核心任务。',
  },
  {
    id: 'min_work',
    label: '最小已投入时间',
    short: '按 CPU 时间',
    desc: '优先牺牲已运行 CPU 时间最短的进程，减少重算浪费。',
  },
  {
    id: 'weighted',
    label: '综合加权代价',
    short: '综合加权',
    desc: '综合持有资源（30%）、优先级（30%）与完成进度（40%）评估最小总损失。',
  },
];

/**
 * 为缺少 PCB 元数据的进程补齐确定性的默认值，兼容历史与简化数据结构。
 *
 * @param {object} proc
 * @param {number} [fallbackIdx]
 * @returns {{priority:number, cpuTime:number, totalTime:number}}
 */
export function pcbOf(proc, fallbackIdx = 0) {
  const priority = Number.isFinite(Number(proc?.priority))
    ? Math.min(10, Math.max(1, Number(proc.priority)))
    : Math.min(10, 3 + ((fallbackIdx * 2) % 7));
  const totalTime = Number.isFinite(Number(proc?.totalTime)) && Number(proc.totalTime) > 0
    ? Number(proc.totalTime)
    : 1000;
  const cpuTime = Number.isFinite(Number(proc?.cpuTime)) && Number(proc.cpuTime) >= 0
    ? Math.min(totalTime, Number(proc.cpuTime))
    : Math.min(totalTime, 120 + fallbackIdx * 180);
  return { priority, cpuTime, totalTime };
}

/**
 * 按策略计算单个进程的牺牲代价（越小越优先被选作受害者）。
 *
 * @param {object} proc
 * @param {string} strategy
 * @param {number} [idx]
 * @returns {number}
 */
export function computeVictimScore(proc, strategy = 'min_holds', idx = 0) {
  const holds = Array.isArray(proc?.holds) ? proc.holds.length : 0;
  const pcb = pcbOf(proc, idx);
  const progress = pcb.totalTime > 0 ? pcb.cpuTime / pcb.totalTime : 0;

  switch (strategy) {
    case 'low_priority':
      return pcb.priority * 100 + holds * 5 + progress * 10;
    case 'min_work':
      return pcb.cpuTime + holds * 0.01;
    case 'weighted':
      return Number((holds * 30 + pcb.priority * 8 + progress * 60).toFixed(1));
    case 'min_holds':
    default:
      return holds;
  }
}

/**
 * 评估所有处于死锁中的候选受害者，返回按代价升序排列的评分明细表。
 *
 * @param {object[]} processes
 * @param {string[]} deadlockedIds
 * @param {string} [strategy]
 */
export function evaluateVictimCandidates(processes, deadlockedIds, strategy = 'min_holds') {
  const deadSet = new Set(deadlockedIds || []);
  const rows = [];

  (processes || []).forEach((p, idx) => {
    if (!deadSet.has(p.id)) return;
    const holds = Array.isArray(p.holds) ? p.holds : [];
    const pcb = pcbOf(p, idx);
    const progressPct = Math.round((pcb.cpuTime / pcb.totalTime) * 100);
    const score = computeVictimScore(p, strategy, idx);
    rows.push({
      id: p.id,
      holdsCount: holds.length,
      holds: [...holds],
      priority: pcb.priority,
      cpuTime: pcb.cpuTime,
      totalTime: pcb.totalTime,
      progressPct,
      score,
    });
  });

  rows.sort((a, b) => a.score - b.score || a.holdsCount - b.holdsCount);
  const minScore = rows.length ? rows[0].score : null;
  return rows.map((r, i) => ({ ...r, recommended: i === 0 || r.score === minScore }));
}

/**
 * 在单个死锁组内按策略选出代价最小的受害者。
 * 并列时按 cycle 顺序靠前优先（在 min_holds 下与历史版本及 labs 测例严格一致）。
 *
 * @param {{nodes:string[], cycle?:string[]}} group
 * @param {object[]} processes
 * @param {string} [strategy]
 * @returns {string|null}
 */
export function pickVictimInGroup(group, processes, strategy = 'min_holds') {
  const idxMap = new Map(processes.map((p, i) => [p.id, i]));
  const byId = new Map(processes.map(p => [p.id, p]));
  const order = group.cycle?.length ? group.cycle : group.nodes;
  let best = null;

  order.forEach((id, pos) => {
    const p = byId.get(id);
    if (!p) return;
    const score = computeVictimScore(p, strategy, idxMap.get(id) ?? 0);
    if (!best || score < best.score) {
      best = { id, score, pos };
    }
  });

  return best?.id ?? null;
}

/** 深拷贝进程与资源数组，同时保持 owner 与 owners 字段同步。 */
function cloneState(processes, resources) {
  const np = processes.map(p => ({
    ...p,
    holds: Array.isArray(p.holds) ? [...p.holds] : p.holds ? [p.holds] : [],
    waits: Array.isArray(p.waits) ? [...p.waits] : p.waits ? [p.waits] : [],
  }));
  const nr = resources.map(r => {
    const norm = normalizeResource(r);
    return {
      ...r,
      instances: norm.instances,
      owners: [...norm.owners],
      owner: norm.owner,
    };
  });
  return { np, nr };
}

/** 同步更新单个资源的 owner 快捷字段。 */
function syncOwnerField(r) {
  r.owner = r.owners[0] ?? null;
}

/**
 * 策略一：撤销进程（每组各撤销一个当前策略下代价最小的受害者）。
 *
 * 兼容单实例与多实例资源：
 *  - 释放受害者持有的全部资源实例；
 *  - 单实例场景下同时清空其他进程对已释放资源的悬空等待（保持原有交互语义）；
 *  - 多实例场景下释放实例后，由矩阵化简实时评估剩余进程是否全部可推进。
 *
 * @param {object[]} processes
 * @param {object[]} resources
 * @param {object} [analysis]
 * @param {string} [strategy]
 */
export function recoverByKill(processes, resources, analysis = null, strategy = 'min_holds') {
  const info = analysis || analyzeSystemState(processes, resources);
  if (!info.hasDeadlock || !info.groups.length) {
    return {
      changed: false,
      processes,
      resources,
      victims: [],
      releasedResources: [],
      lostCpuMs: 0,
      remaining: info,
    };
  }

  const { np, nr } = cloneState(processes, resources);
  const resById = new Map(nr.map(r => [r.id, r]));
  const victims = [];
  const releasedResources = [];
  let lostCpuMs = 0;

  info.groups.forEach(group => {
    const victimId = pickVictimInGroup(group, np, strategy);
    if (!victimId || victims.includes(victimId)) return;
    const pIdx = np.findIndex(x => x.id === victimId);
    const p = np[pIdx];
    if (!p) return;

    victims.push(victimId);
    lostCpuMs += pcbOf(p, pIdx).cpuTime;

    // 释放该进程在所有资源上持有的实例。
    const releasedHere = [];
    nr.forEach(r => {
      const before = r.owners.length;
      r.owners = r.owners.filter(o => o !== victimId);
      if (r.owners.length < before) {
        const count = before - r.owners.length;
        for (let k = 0; k < count; k++) releasedHere.push(r.id);
        syncOwnerField(r);
      }
    });

    // 若进程 holds 中记录了资源，单实例下清理悬空等待；多实例下将新释放的空闲实例按队列转交给等待者
    p.holds.forEach(rid => {
      const r = resById.get(rid);
      if (!r) return;
      if (!info.isMultiInstance) {
        np.forEach(op => {
          op.waits = op.waits.filter(x => x !== rid);
        });
      }
    });

    releasedResources.push(...releasedHere);
    p.holds = [];
    p.waits = [];

    // 多实例模式：把刚刚空出的资源实例自动分配给等待该资源的其他进程，消除「资源空闲却仍画等待边」的违和
    if (info.isMultiInstance) {
      nr.forEach(r => {
        while (r.owners.length < r.instances) {
          const waiter = np.find(op => op.id !== victimId && op.waits.includes(r.id));
          if (!waiter) break;
          r.owners.push(waiter.id);
          waiter.holds.push(r.id);
          const wi = waiter.waits.indexOf(r.id);
          if (wi !== -1) waiter.waits.splice(wi, 1);
          syncOwnerField(r);
        }
      });
    }
  });

  const remaining = analyzeSystemState(np, nr);
  return {
    changed: victims.length > 0,
    processes: np,
    resources: nr,
    victims,
    releasedResources,
    lostCpuMs,
    remaining,
  };
}

/**
 * 策略二：抢占资源（在每个死锁组中寻找一条环内等待边，将一份资源实例转交给等待者）。
 *
 * 兼容单实例与多实例资源，并尽量优先从代价较低的持有者抢占，减少回滚损失。
 *
 * @param {object[]} processes
 * @param {object[]} resources
 * @param {object} [analysis]
 * @param {string} [strategy]
 */
export function recoverByPreempt(processes, resources, analysis = null, strategy = 'min_holds') {
  const info = analysis || analyzeSystemState(processes, resources);
  if (!info.hasDeadlock || !info.groups.length) {
    return {
      changed: false,
      processes,
      resources,
      moves: [],
      affectedHolders: [],
      remaining: info,
    };
  }

  const { np, nr } = cloneState(processes, resources);
  const resById = new Map(nr.map(r => [r.id, r]));
  const procIdx = new Map(np.map((p, i) => [p.id, i]));
  const moves = [];

  info.groups.forEach(group => {
    const scope = group.cycle?.length ? group.cycle : group.nodes;
    const scopeSet = new Set(scope);

    // 收集所有「等待者在组内、持有者也在组内」的可抢占候选边。
    const candidates = [];
    for (const waiterId of scope) {
      const w = np.find(x => x.id === waiterId);
      if (!w) continue;
      for (const rid of w.waits) {
        const r = resById.get(rid);
        if (!r) continue;
        const holderId = r.owners.find(o => o !== waiterId && scopeSet.has(o));
        if (!holderId) continue;
        const h = np.find(x => x.id === holderId);
        const holderScore = h ? computeVictimScore(h, strategy, procIdx.get(holderId) ?? 0) : 0;
        candidates.push({ waiterId, holderId, target: rid, holderScore });
        if (strategy === 'min_holds') break;
      }
      if (strategy === 'min_holds' && candidates.length > 0) break;
    }

    if (!candidates.length) return;
    if (strategy !== 'min_holds') {
      candidates.sort((a, b) => a.holderScore - b.holderScore);
    }

    const picked = candidates[0];
    const r = resById.get(picked.target);
    const holder = np.find(x => x.id === picked.holderId);
    const waiter = np.find(x => x.id === picked.waiterId);
    if (!r || !holder || !waiter) return;

    // 从原持有者剥夺 1 份实例转交给等待者。
    const ownerPos = r.owners.indexOf(picked.holderId);
    if (ownerPos === -1) return;
    r.owners.splice(ownerPos, 1, picked.waiterId);
    syncOwnerField(r);

    const holdPos = holder.holds.indexOf(picked.target);
    if (holdPos !== -1) holder.holds.splice(holdPos, 1);

    waiter.holds.push(picked.target);
    const waitPos = waiter.waits.indexOf(picked.target);
    if (waitPos !== -1) waiter.waits.splice(waitPos, 1);

    moves.push({
      target: picked.target,
      holder: picked.holderId,
      waiter: picked.waiterId,
    });
  });

  const remaining = analyzeSystemState(np, nr);
  return {
    changed: moves.length > 0,
    processes: np,
    resources: nr,
    moves,
    affectedHolders: [...new Set(moves.map(m => m.holder))],
    remaining,
  };
}

/**
 * 在不改动实际状态的前提下，同步推演「撤销进程」与「抢占资源」的量化代价对比。
 *
 * @param {object[]} processes
 * @param {object[]} resources
 * @param {object} [analysis]
 * @param {string} [strategy]
 */
export function compareRecoveryStrategies(processes, resources, analysis = null, strategy = 'min_holds') {
  const killSim = recoverByKill(processes, resources, analysis, strategy);
  const preemptSim = recoverByPreempt(processes, resources, analysis, strategy);
  return {
    kill: {
      victims: killSim.victims,
      releasedCount: killSim.releasedResources.length,
      lostCpuMs: killSim.lostCpuMs,
      resolved: !killSim.remaining.hasDeadlock,
      remainingDeadlocks: killSim.remaining.deadlockedProcs.length,
    },
    preempt: {
      moves: preemptSim.moves,
      affectedHolders: preemptSim.affectedHolders,
      transferredCount: preemptSim.moves.length,
      resolved: !preemptSim.remaining.hasDeadlock,
      remainingDeadlocks: preemptSim.remaining.deadlockedProcs.length,
    },
  };
}
