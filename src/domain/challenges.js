// SPDX-License-Identifier: Apache-2.0
/**
 * 课程实验闯关与浏览器端算法自测引擎（纯函数）。
 *
 * 面向赛题 proj54（面向操作系统课程的操作系统竞赛和实验）：
 *  1. 定义 6 项梯度交互实验关卡，实时读取仿真器/银行家状态自动判题；
 *  2. 提供内置算法验收套件（等价覆盖 labs/ 全部核心测例 + 多实例测例），
 *     支持在浏览器端一键核验参考实现或学生自定义 JS 实现。
 */
import {
  analyzeSystemState,
  buildWaitGraph,
  detectMultiInstanceDeadlock,
  findDeadlockGroups,
} from './deadlock.js';
import { computeNeed, safetyCheck, allSafeSequences, validateBankerMatrix } from './banker.js';
import { pickVictimInGroup, recoverByKill } from './recovery.js';

/**
 * 6 项交互式课程实验关卡定义。
 * 每个关卡的 evaluate(ctx) 为纯函数，返回 { passed, detail }。
 */
export const LAB_CHALLENGES = [
  {
    id: 'ch-ring-3',
    level: '实验一',
    title: '构造单实例三元死锁环',
    points: 15,
    targetStage: 'free',
    goal: '在「自由配置」中配置单实例资源，使至少 3 个进程构成一条闭合成环的死锁（如 A → B → C → A）。',
    hint: '至少添加第 3 个进程与第 3 个资源，各自持有一份资源后首尾相接等待下一份资源。',
    evaluate: ({ freeProcesses, freeResources }) => {
      const info = analyzeSystemState(freeProcesses, freeResources);
      if (info.isMultiInstance) {
        return { passed: false, detail: '当前包含多实例资源；本关要求纯单实例系统（所有资源实例数 = 1）。' };
      }
      const big = info.groups.find(g => g.cycle.length >= 3);
      if (!big) {
        return {
          passed: false,
          detail: info.groups.length
            ? `当前最长死锁环仅含 ${Math.max(...info.groups.map(g => g.cycle.length))} 个进程，需要 ≥ 3。`
            : '当前未检测到死锁环，请先在「自由配置」中构造等待闭环。',
        };
      }
      return {
        passed: true,
        detail: `通过！检测到 ${big.cycle.length} 元单实例死锁环：${big.cycle.join(' → ')} → ${big.cycle[0]}。`,
      };
    },
  },
  {
    id: 'ch-scc-boundary',
    level: '实验二',
    title: '验证 SCC 边界：死锁环 + 悬挂等待',
    points: 15,
    targetStage: 'free',
    goal: '在单实例场景下同时满足：存在至少 1 个死锁环，且存在至少 1 个正在等待死锁资源、但自身不在环内的悬挂进程。',
    hint: '先造出 A↔B 或 A→B→C→A 死锁环，再让新进程 D 去申请环内某个已被占用的资源。',
    evaluate: ({ freeProcesses, freeResources }) => {
      const info = analyzeSystemState(freeProcesses, freeResources);
      if (info.isMultiInstance) {
        return { passed: false, detail: '请保持全部资源为单实例（instances = 1）以验证等待图 SCC 边界。' };
      }
      if (!info.hasDeadlock) {
        return { passed: false, detail: '尚未构造出死锁环。' };
      }
      if (info.hangingWaiters.length === 0) {
        return {
          passed: false,
          detail: '已有死锁环，但缺少“等待环内资源、自身不在环内”的悬挂进程。',
        };
      }
      return {
        passed: true,
        detail: `通过！死锁核进程 [${info.deadlockedProcs.join(', ')}]，悬挂阻塞进程 [${info.hangingWaiters.join(', ')}]。`,
      };
    },
  },
  {
    id: 'ch-multi-cycle-safe',
    level: '实验三',
    title: '多实例反例：有环但非死锁',
    points: 20,
    targetStage: 'free',
    goal: '设置至少 1 个多实例资源（实例数 ≥ 2），使等待图存在环，但经 RAG 矩阵化简后所有进程都能完成（无死锁）。',
    hint: '让某个持有该资源另一份实例的进程保持“无等待”，即可先化简并释放实例打破环路。',
    evaluate: ({ freeProcesses, freeResources }) => {
      const info = analyzeSystemState(freeProcesses, freeResources);
      if (!info.isMultiInstance) {
        return { passed: false, detail: '请先将至少一个资源的实例数调整为 ≥ 2。' };
      }
      if (!info.hasCycleInWfg) {
        return { passed: false, detail: '当前等待图无环，需要构造一个“等待图有环但矩阵可化简”的反例。' };
      }
      if (info.hasDeadlock) {
        return {
          passed: false,
          detail: `当前等待图有环且真的死锁了（不可化简进程：${info.deadlockedProcs.join('、')}），需让至少一个持有者不等待从而可化简。`,
        };
      }
      return {
        passed: true,
        detail: `通过！等待图存在环，但 RAG 矩阵化简顺序 [${info.matrix.reducedOrder.join(' → ')}] 证明系统无死锁。`,
      };
    },
  },
  {
    id: 'ch-multi-deadlock',
    level: '实验四',
    title: '构造多实例真实死锁',
    points: 15,
    targetStage: 'free',
    goal: '在包含多实例资源（实例数 ≥ 2）的系统中，构造一个 RAG 矩阵无法完全化简的真实多实例死锁。',
    hint: '让所有占有资源实例的进程全部进入互相等待，使 Available 归零且没有任何进程满足 Request ≤ Work。',
    evaluate: ({ freeProcesses, freeResources }) => {
      const info = analyzeSystemState(freeProcesses, freeResources);
      if (!info.isMultiInstance) {
        return { passed: false, detail: '当前为单实例系统，请设置至少一个多实例资源（instances ≥ 2）。' };
      }
      if (!info.hasDeadlock) {
        return { passed: false, detail: '当前多实例系统可以完全化简，尚未进入真实死锁状态。' };
      }
      return {
        passed: true,
        detail: `通过！矩阵化简在不动点停滞，确认多实例死锁进程：${info.deadlockedProcs.join('、')}。`,
      };
    },
  },
  {
    id: 'ch-recovery-verified',
    level: '实验五',
    title: '死锁检测与零残留恢复',
    points: 15,
    targetStage: 'detect',
    goal: '构造死锁后进入「检测与恢复」面板，选择任一策略执行恢复，使系统从死锁态完全恢复到 0 死锁。',
    hint: '先在自由配置造环（或加载预设），切到「检测与恢复」点击撤销进程或抢占资源即可自动计分。',
    evaluate: ({ freeProcesses, freeResources, recoveryEvents }) => {
      const info = analyzeSystemState(freeProcesses, freeResources);
      if (!recoveryEvents || recoveryEvents.length === 0) {
        return { passed: false, detail: '尚未在「检测与恢复」页面执行过一次有效恢复操作。' };
      }
      const last = recoveryEvents[recoveryEvents.length - 1];
      if (!last.resolved || info.hasDeadlock) {
        return { passed: false, detail: '已尝试恢复，但当前系统仍残留死锁，请继续解开所有死锁组。' };
      }
      return {
        passed: true,
        detail: `通过！已使用「${last.action}」（策略：${last.strategyLabel}）完成零残留恢复。`,
      };
    },
  },
  {
    id: 'ch-banker-unsafe',
    level: '实验六',
    title: '银行家算法 · 构造临界不安全态',
    points: 20,
    targetStage: 'banker',
    goal: '在「银行家算法」中配置至少 3 个进程的有效矩阵（Allocation ≤ Max 且 Available 至少有 1 项 > 0），使系统不存在任何安全序列。',
    hint: '适当调小 Available 或调大各进程 Max，使每个未完成进程的 Need 都至少在一个资源维度上超过 Available。',
    evaluate: ({ bankerSnapshot }) => {
      if (!bankerSnapshot) {
        return { passed: false, detail: '请切换到「银行家算法」并配置矩阵状态。' };
      }
      const { n, m, max, allocation, available } = bankerSnapshot;
      if (n < 3) {
        return { passed: false, detail: `当前进程数为 ${n}，本关要求至少 3 个进程。` };
      }
      const valid = validateBankerMatrix(max, allocation, n, m);
      if (!valid.valid) {
        return { passed: false, detail: `矩阵存在非法格（Allocation > Max），如 ${valid.issues[0].proc}/${valid.issues[0].res}。` };
      }
      if (!available.some(v => Number(v) > 0)) {
        return { passed: false, detail: 'Available 全为 0 过于平凡，请保持至少一种可用资源 > 0。' };
      }
      const res = allSafeSequences(max, allocation, available, n, m, 10);
      if (res.total > 0) {
        return { passed: false, detail: `当前系统仍存在 ${res.total} 条安全通道（处于安全态），尚未达到不安全态。` };
      }
      return {
        passed: true,
        detail: `通过！在有效资源配置下（Available=[${available.join(',')}]）安全通道归零，系统进入不安全状态。`,
      };
    },
  },
];

/**
 * 评估全部 6 项课程实验关卡。
 * @param {object} ctx
 */
export function evaluateAllChallenges(ctx) {
  const items = LAB_CHALLENGES.map(ch => {
    const res = ch.evaluate(ctx);
    return {
      ...ch,
      passed: Boolean(res.passed),
      detail: res.detail,
    };
  });
  const score = items.reduce((s, x) => s + (x.passed ? x.points : 0), 0);
  const totalPoints = items.reduce((s, x) => s + x.points, 0);
  const passedCount = items.filter(x => x.passed).length;
  return { items, score, totalPoints, passedCount, totalCount: items.length };
}

/**
 * 浏览器端算法自动评测套件（内置验收内核，对应 labs/ 核心测例 + 多实例扩展）。
 * 用于在浏览器课程演示与实验校验中一键展示「自动化评测报告」。
 */
export function runBuiltInAlgorithmAudit() {
  const cases = [];
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const run = (group, name, fn) => {
    const s = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const msg = fn();
      const dt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - s;
      cases.push({ group, name, passed: true, detail: msg || 'PASS', ms: Number(dt.toFixed(2)) });
    } catch (err) {
      const dt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - s;
      cases.push({ group, name, passed: false, detail: err?.message || String(err), ms: Number(dt.toFixed(2)) });
    }
  };

  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  run('等待图与 Tarjan SCC', '两进程互锁与最短代表环', () => {
    const g = buildWaitGraph(
      [{ id: 'A', waits: ['R2'] }, { id: 'B', waits: ['R1'] }],
      [{ id: 'R1', owner: 'A' }, { id: 'R2', owner: 'B' }],
    );
    const groups = findDeadlockGroups(g);
    assert(groups.length === 1 && groups[0].cycle.length === 2, '期望识别 1 组 2 元环');
    return '识别 1 组：A → B → A';
  });

  run('等待图与 Tarjan SCC', 'SCC 边界：排除悬挂等待进程 D', () => {
    const groups = findDeadlockGroups({ A: ['B'], B: ['C'], C: ['A'], D: ['B'] });
    assert(groups.length === 1 && groups[0].nodes.length === 3 && !groups[0].nodes.includes('D'), 'D 不应被判入死锁环');
    return '死锁核 = {A,B,C}，D 已准确区分';
  });

  run('等待图与 Tarjan SCC', '双独立死锁环网并行定位', () => {
    const groups = findDeadlockGroups({ A: ['B'], B: ['A'], C: ['D'], D: ['C'] });
    assert(groups.length === 2, '应识别 2 组独立死锁');
    return '准确拆分 2 组独立 SCC';
  });

  run('多实例 RAG 化简', '经典反例：有环但可化简（非死锁）', () => {
    const ps = [
      { id: 'P1', holds: ['R2'], waits: ['R1'] },
      { id: 'P2', holds: ['R1'], waits: [] },
      { id: 'P3', holds: ['R1'], waits: ['R2'] },
      { id: 'P4', holds: ['R2'], waits: [] },
    ];
    const rs = [
      { id: 'R1', instances: 2, owners: ['P2', 'P3'] },
      { id: 'R2', instances: 2, owners: ['P1', 'P4'] },
    ];
    const info = analyzeSystemState(ps, rs);
    assert(info.hasCycleInWfg && !info.hasDeadlock && info.cycleWithoutDeadlock, '应判为有环非死锁');
    return `化简序：${info.matrix.reducedOrder.join(' → ')}`;
  });

  run('多实例 RAG 化简', '多实例全员互锁（矩阵不可化简）', () => {
    const ps = [
      { id: 'P1', holds: ['R2'], waits: ['R1'] },
      { id: 'P2', holds: ['R1'], waits: ['R2'] },
      { id: 'P3', holds: ['R1'], waits: ['R2'] },
      { id: 'P4', holds: ['R2'], waits: ['R1'] },
    ];
    const rs = [
      { id: 'R1', instances: 2, owners: ['P2', 'P3'] },
      { id: 'R2', instances: 2, owners: ['P1', 'P4'] },
    ];
    const res = detectMultiInstanceDeadlock(ps, rs);
    assert(!res.reducible && res.deadlocked.length === 4, '4 个进程均应不可化简');
    return '确认 4 进程不可化简（真死锁）';
  });

  run('银行家算法与推演', '默认 3×3 Need 与安全序列 Trace 校验', () => {
    const max = [[7, 5, 3], [3, 2, 2], [9, 0, 2]];
    const alloc = [[1, 1, 0], [2, 0, 0], [3, 0, 2]];
    const avail = [4, 4, 4];
    const need = computeNeed(max, alloc, 3, 3);
    assert(JSON.stringify(need[1]) === '[1,2,2]', 'Need 计算不符');
    const chk = safetyCheck(max, alloc, avail, 3, 3);
    assert(chk.safe && chk.sequence.join('→') === 'P1→P2→P0' && chk.trace.length >= 3, '安全序列或轨迹缺失');
    return `安全序列 ${chk.sequence.join(' → ')}（${chk.trace.length} 条推演记录）`;
  });

  run('银行家算法与推演', '不安全试分配拒绝与阻塞缺口诊断', () => {
    const max = [[7, 5, 3], [3, 2, 2], [9, 0, 2]];
    const alloc = [[1, 1, 0], [2, 0, 0], [7, 0, 2]];
    const avail = [0, 4, 4];
    const chk = safetyCheck(max, alloc, avail, 3, 3);
    assert(!chk.safe && chk.blocked.length === 3, '应返回不安全并诊断全部阻塞进程');
    return `不安全：${chk.blocked.length} 个进程均在 R0 维度受阻`;
  });

  run('多维恢复引擎', '多策略受害者选择与零残留撤销', () => {
    const ps = [
      { id: 'A', holds: ['R1', 'R3'], waits: ['R2'], priority: 9, cpuTime: 900, totalTime: 1000 },
      { id: 'B', holds: ['R2'], waits: ['R1'], priority: 2, cpuTime: 100, totalTime: 1000 },
    ];
    const rs = [
      { id: 'R1', instances: 1, owners: ['A'], owner: 'A' },
      { id: 'R2', instances: 1, owners: ['B'], owner: 'B' },
      { id: 'R3', instances: 1, owners: ['A'], owner: 'A' },
    ];
    const g = { nodes: ['A', 'B'], cycle: ['A', 'B'] };
    assert(pickVictimInGroup(g, ps, 'min_holds') === 'B', 'min_holds 应选 B');
    assert(pickVictimInGroup(g, ps, 'low_priority') === 'B', 'low_priority 应选 B');
    assert(pickVictimInGroup(g, ps, 'min_work') === 'B', 'min_work 应选 B');
    const out = recoverByKill(ps, rs, null, 'weighted');
    assert(!out.remaining.hasDeadlock && out.victims[0] === 'B', '撤销 B 后应零残留');
    return '4 种代价策略一致选中 B，恢复后残留 0 组';
  });

  const totalMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
  const passed = cases.filter(c => c.passed).length;
  return { cases, passed, total: cases.length, totalMs };
}
