// SPDX-License-Identifier: Apache-2.0
/**
 * 死锁检测与恢复。
 *
 * 读取自由配置留下的实时状态，用等待图 + Tarjan 定位死锁环，
 * 再提供两种恢复策略：撤销进程、抢占资源。两种策略都会直接改写共享状态。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildWaitGraph, findDeadlockGroups } from '../domain/deadlock';
import { drawGraph } from '../rendering/canvas';
import PseudoCode from './PseudoCode';
import useDprTick from './useDprTick';

const PSEUDO = [
  { code: '构建等待图：进程 → 资源（持有）' },
  { code: '            资源 → 进程（等待）' },
  { code: 'index ← ∅;  low ← ∅;  stack ← ∅' },
  { code: 'for v in 所有节点:' },
  { code: '    if v ∉ index:  Tarjan(v)' },
  { code: 'Tarjan(v):' },
  { code: '    index[v] = low[v] = ++t;  stack.push(v)' },
  { code: '    for w in adj(v):' },
  { code: '        if w ∉ index:  Tarjan(w); low[v] = min(low[v], low[w])' },
  { code: '        else if w ∈ stack:  low[v] = min(low[v], index[w])' },
  { code: '    if low[v] == index[v]: 弹栈，这组进程 = 死锁进程' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * 在一个死锁组里挑「代价最小」的受害者。
 *
 * 代价用当前持有的资源数衡量；并列时取代表环里位置靠前的进程。
 * 注意：这是界面内部的「每组各杀一个」策略，返回进程 id；
 * labs/recovery.reference.mjs 的同名练习是「全局只挑一个」，返回结构不同。
 *
 * @param {{nodes:string[], cycle:string[]}} group
 * @param {object[]} processes
 * @returns {string|null}
 */
function pickVictimInGroup(group, processes) {
  const byId = new Map(processes.map(p => [p.id, p]));
  const order = group.cycle?.length ? group.cycle : group.nodes;
  let best = null;
  order.forEach((id, pos) => {
    const p = byId.get(id);
    if (!p) return;
    const holds = Array.isArray(p.holds) ? p.holds : [];
    if (!best || holds.length < best.n) best = { id, n: holds.length, pos };
  });
  return best?.id ?? null;
}

export default function DetectRecover({ processes, resources, setProcesses, setResources, active, onBackToFree }) {
  // 死锁组从共享状态实时推导；useMemo 保证引用稳定，避免 effect 每次渲染都触发。
  const groups = useMemo(
    () => findDeadlockGroups(buildWaitGraph(processes, resources)),
    [processes, resources],
  );

  // 文案、代价说明、伪代码高亮行；runRef 用来取消过期的异步高亮。
  const [result, setResult] = useState('等待检测...');
  const [cost, setCost] = useState('先在死锁仿真器里造一个死锁，再回来检测。');
  const [pc, setPc] = useState({ lines: [], tone: '' });
  const canvasRef = useRef(null);
  const runRef = useRef(0);
  const dprTick = useDprTick();

  const deadProcs = new Set(groups.flatMap(g => g.nodes));
  const ringText = g => g.cycle.join(' → ') + ' → ' + g.cycle[0];

  // 状态变化后重绘等待图；检测结果里的死锁节点会变红。
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) drawGraph(ctx, processes, resources, deadProcs);
  }, [processes, resources, groups, dprTick]);

  /** 按 plan 逐行高亮伪代码；runRef 变化说明用户已发起新操作，旧动画直接退出。 */
  async function cue(my, plan) {
    for (const s of plan) {
      if (runRef.current !== my) return;
      setPc({ lines: s.lines, tone: s.tone || '' });
      if (s.ms) await sleep(s.ms);
    }
  }

  /** 检测：把当前死锁组和每个环的路径写进结果区，并逐行高亮 Tarjan 伪代码。 */
  function find() {
    const my = ++runRef.current;

    if (groups.length) {
      const n = deadProcs.size;
      setResult(`检测到 ${groups.length} 个死锁环，${n} 个进程互相等待\n` +
        groups.map(x => ringText(x)).join('\n'));
      setCost('当前死锁涉及进程：' + [...deadProcs].join('、') + '。选择一种恢复策略。');
    } else {
      setResult('当前无死锁。');
      setCost('无死锁，无需恢复。');
    }

    cue(my, [
      { lines: [0, 1], ms: 220 },
      { lines: [2, 3, 4], ms: 260 },
      { lines: [5, 6, 7, 8, 9], ms: 380 },
      { lines: [10], tone: groups.length ? 'bad' : 'good', ms: 0 },
    ]);
  }

  /**
   * 策略一：每个死锁组撤销一个受害者。
   * 释放受害者持有的全部资源，同时清掉其他进程对这些资源的等待；
   * 这样撤销后不会留下「资源已空闲但进程还在等」的悬空边。
   */
  function kill() {
    if (!groups.length) return;
    runRef.current++;
    const np = processes.map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] }));
    const nr = resources.map(r => ({ ...r }));
    const victims = [];

    groups.forEach(group => {
      const victim = pickVictimInGroup(group, np);
      if (!victim || victims.includes(victim)) return;
      const p = np.find(x => x.id === victim);
      victims.push(victim);
      p.holds.forEach(rid => {
        const r = nr.find(x => x.id === rid);
        if (r) r.owner = null;
        np.forEach(op => (op.waits = op.waits.filter(x => x !== rid)));
      });
      p.holds = [];
      p.waits = [];
    });

    setProcesses(np);
    setResources(nr);
    const left = findDeadlockGroups(buildWaitGraph(np, nr)).length;
    setResult(`已撤销进程 ${victims.join('、')}，释放其全部资源。` +
      (left ? `仍有 ${left} 组死锁未解开。` : '死锁已全部解除。'));
    setCost(`代价：进程 ${victims.join('、')} 的工作全部作废，但其他进程得以继续。`);
    setPc({ lines: [], tone: '' });
  }

  /**
   * 策略二：在每个死锁环里抢一份资源。
   * 只挑「等待的资源、且持有者也在同一个环里」的那一份，
   * 这样抢过来才能打断环；抢完把资源从原持有者转给等待者。
   */
  function preempt() {
    if (!groups.length) return;
    runRef.current++;
    const np = processes.map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] }));
    const nr = resources.map(r => ({ ...r }));
    const moves = [];

    groups.forEach(group => {
      const cycle = group.cycle;
      
      for (const waiter of cycle) {
        const w = np.find(x => x.id === waiter);
        if (!w) continue;
        const target = w.waits.find(rid => {
          const r = nr.find(x => x.id === rid);
          return r && r.owner && r.owner !== waiter && cycle.includes(r.owner);
        });
        if (!target) continue;
        const r = nr.find(x => x.id === target);
        const holder = r.owner;
        const p = np.find(x => x.id === holder);
        r.owner = waiter;
        p.holds = p.holds.filter(x => x !== target);
        w.holds.push(target);
        w.waits = w.waits.filter(x => x !== target);
        moves.push({ target, holder, waiter });
        break;
      }
    });

    if (!moves.length) {
      setResult('未找到可抢占资源，请检查等待关系。');
      return;
    }

    setProcesses(np);
    setResources(nr);
    const left = findDeadlockGroups(buildWaitGraph(np, nr)).length;
    setResult(moves.map(m => `已抢占资源 ${m.target}，从 ${m.holder} 手里抢走给 ${m.waiter}。`).join('\n') +
      (left ? `\n仍有 ${left} 组死锁未解开。` : '\n死锁已全部解除。'));
    setCost(`代价：进程 ${[...new Set(moves.map(m => m.holder))].join('、')} 失去一个资源，可能需要回滚重做；` +
      '但不必像撤销那样全部作废。');
    setPc({ lines: [], tone: '' });
  }

  return (
    <section id="detect" className={'panel' + (active ? ' active' : '')}>
      {/* 左侧：检测/撤销/抢占三个动作；右侧：等待图 + 结果 */}
      <div className="workspace">
        <div className="rail">
          <button className="back-link" id="detect-back" onClick={onBackToFree}>
            ← 回自由配置改状态
          </button>
          <div className="rail-title"><span>操作</span></div>

          <button className="action-card primary" id="detect-find" onClick={find}>
            <span className="ac-icon">◎</span>
            <span className="ac-body"><b>检测死锁环</b><small>构建等待图，用强连通分量定位环</small></span>
          </button>

          <button className="action-card" id="detect-kill" onClick={kill} disabled={!groups.length}>
            <span className="ac-icon">✕</span>
            <span className="ac-body"><b>策略一：撤销进程</b><small>每组各杀一个代价最小的进程</small></span>
          </button>

          <button className="action-card" id="detect-preempt" onClick={preempt} disabled={!groups.length}>
            <span className="ac-icon">⇄</span>
            <span className="ac-body"><b>策略二：抢占资源</b><small>每组各夺走一份资源给等待者</small></span>
          </button>

          <div className="rail-divider" style={{ margin: '13px 0 11px' }} />

          <div className="block-title">恢复代价</div>
          <div id="detect-cost" className="status-box">{cost}</div>
        </div>

        <div className="stage">
          <div className="stage-head">
            <div className="stage-title"><span className="k">FIG.04</span>等待图 · 实时状态</div>
            <div className="legend">
              <span className="legend-item"><span className="legend-line" />持有</span>
              <span className="legend-item"><span className="legend-line wait" />等待</span>
            </div>
          </div>
          <div className="stage-body">
            <canvas id="detect-canvas" ref={canvasRef} width="1040" height="460" />
          </div>
          <div className="stage-foot">
            <div id="detect-result" className="status-box" style={{ whiteSpace: 'pre-line' }}>{result}</div>
          </div>
        </div>
      </div>

      <div className="note-grid code-grid">
        <PseudoCode
          id="detect-pseudo"
          title="环检测 · 伪代码"
          lines={PSEUDO}
          active={pc.lines}
          tone={pc.tone}
          foot="Tarjan 求强连通分量"
        />
        <div className="note-card">
          <h3>两种恢复策略怎么选</h3>
          <table className="cmp-table">
            <thead>
              <tr><th></th><th>撤销进程</th><th>抢占资源</th></tr>
            </thead>
            <tbody>
              <tr><th>代价</th><td>该进程全部工作作废</td><td>被抢进程回滚到检查点</td></tr>
              <tr><th>影响面</th><td>大，一次清空</td><td>小，只丢一份资源</td></tr>
              <tr><th>适合</th><td>进程短、可重跑</td><td>进程长、接近完成</td></tr>
            </tbody>
          </table>
          <p className="card-foot">死锁没有无损解法，只能挑代价小的那个。判断依据是：谁的已投入工作更少，就动谁。</p>
        </div>
      </div>
    </section>
  );
}
