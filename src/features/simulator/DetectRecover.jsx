// SPDX-License-Identifier: Apache-2.0
/**
 * 死锁检测与恢复面板（双引擎检测 + 多维 PCB 代价评估 + 策略量化预演 + 恢复快照回滚）。
 *
 * 直接读取自由配置共享状态，调用领域层纯函数 analyzeSystemState 与 recovery.js：
 *  - 单实例系统展示 Tarjan SCC 伪代码与环定位；
 *  - 多实例系统展示 RAG 矩阵化简伪代码与逐步化简轨迹；
 *  - 支持 4 种受害者代价策略并同屏量化对比「撤销进程」与「抢占资源」，支持一键撤销恢复以便反复演示。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeSystemState, normalizeResource } from '../../domain/deadlock';
import { FREE_PRESETS } from '../../domain/presets';
import {
  RECOVERY_STRATEGIES,
  compareRecoveryStrategies,
  evaluateVictimCandidates,
  recoverByKill,
  recoverByPreempt,
} from '../../domain/recovery';
import { drawGraph, exportCanvasPng, getNodeLayout } from '../../rendering/canvas';
import PseudoCode from '../../components/PseudoCode';
import Icon from '../../components/Icon';
import useDprTick from '../../hooks/useDprTick';

const TARJAN_PSEUDO = [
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

const RAG_PSEUDO = [
  { code: '构造 Total / Allocation / Request / Available 矩阵' },
  { code: 'Work ← Available;   Finish ← [false]' },
  { code: 'repeat:' },
  { code: '    寻找未完成进程 i 满足 Request[i] ≤ Work' },
  { code: '    if 找到:' },
  { code: '        Work ← Work + Allocation[i]' },
  { code: '        Finish[i] ← true  // 节点成功化简' },
  { code: 'until 本轮无进程可化简' },
  { code: 'Deadlocked ← { i | Finish[i] == false }' },
  { code: 'if Deadlocked == ∅ → 无死锁（即使等待图有环）' },
  { code: 'else → 输出不可化简的死锁进程集合' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

function snapshotOf(processes, resources) {
  return {
    processes: processes.map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] })),
    resources: resources.map(r => {
      const norm = normalizeResource(r);
      return { ...r, instances: norm.instances, owners: [...norm.owners], owner: norm.owner };
    }),
  };
}

export default function DetectRecover({
  processes,
  resources,
  setProcesses,
  setResources,
  active,
  theme = 'light',
  notify,
  onBackToFree,
  onRecoveryRecord,
}) {
  const analysis = useMemo(
    () => analyzeSystemState(processes, resources),
    [processes, resources],
  );
  const { groups, wfgGroups, deadlockedProcs, hangingWaiters, isMultiInstance, hasDeadlock, cycleWithoutDeadlock, matrix } = analysis;

  const [strategy, setStrategy] = useState('min_holds');
  const [result, setResult] = useState('等待检测...');
  const [cost, setCost] = useState('先在死锁仿真器里造一个死锁，再回来检测。');
  const [pc, setPc] = useState({ lines: [], tone: '' });
  const [liveFlow, setLiveFlow] = useState(false);
  const [hoverId, setHoverId] = useState(null);
  const [recoveryBackup, setRecoveryBackup] = useState(null);

  const canvasRef = useRef(null);
  const runRef = useRef(0);
  const internalMutRef = useRef(false);
  const dprTick = useDprTick();

  // 当用户在「自由配置」修改拓扑后，清除过期的恢复快照，避免误点回退覆盖新图
  useEffect(() => {
    if (internalMutRef.current) {
      internalMutRef.current = false;
      return;
    }
    setRecoveryBackup(null);
  }, [processes, resources]);

  const deadProcs = useMemo(() => new Set(deadlockedProcs), [deadlockedProcs]);
  const hangingSet = useMemo(() => new Set(hangingWaiters), [hangingWaiters]);
  const wfgCycleNodes = useMemo(() => new Set(wfgGroups.flatMap(g => g.nodes)), [wfgGroups]);

  const candidates = useMemo(
    () => evaluateVictimCandidates(processes, deadlockedProcs, strategy),
    [processes, deadlockedProcs, strategy],
  );

  const simCompare = useMemo(
    () => (hasDeadlock ? compareRecoveryStrategies(processes, resources, analysis, strategy) : null),
    [processes, resources, analysis, hasDeadlock, strategy],
  );

  const ringText = g => g.cycle.join(' → ') + ' → ' + g.cycle[0];
  const strategyMeta = RECOVERY_STRATEGIES.find(s => s.id === strategy) || RECOVERY_STRATEGIES[0];

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      drawGraph(ctx, processes, resources, deadProcs, null, {
        cycleWithoutDeadlock,
        hangingWaiters: hangingSet,
        wfgCycleNodes,
        liveFlow: liveFlow && active,
        hoverId: active ? hoverId : null,
        theme,
      });
    }
  }, [processes, resources, deadProcs, hangingSet, wfgCycleNodes, cycleWithoutDeadlock, liveFlow, hoverId, active, theme, dprTick]);

  async function cue(my, plan) {
    for (const s of plan) {
      if (runRef.current !== my) return;
      setPc({ lines: s.lines, tone: s.tone || '' });
      if (s.ms) await sleep(s.ms);
    }
  }

  function find() {
    const my = ++runRef.current;

    if (cycleWithoutDeadlock) {
      setResult(
        `多实例 RAG 矩阵化简完成：当前无死锁。\n` +
        `（注：等待图存在环 ${wfgGroups.map(ringText).join('；')}，但化简序列 ${matrix.reducedOrder.join(' → ')} 证明资源可顺利回收）`,
      );
      setCost('无真实死锁，无需触发撤销或抢占恢复。');
    } else if (hasDeadlock) {
      const n = deadProcs.size;
      const lines = isMultiInstance
        ? [
            `多实例矩阵化简停滞：检测到 ${groups.length} 个死锁环，${n} 个进程无法推进`,
            `不可化简进程：${deadlockedProcs.join('、')}（剩余可用 Work = [${matrix.finalWork.join(', ')}]）`,
          ]
        : [
            `检测到 ${groups.length} 个死锁环，${n} 个进程互相等待`,
            ...groups.map(x => ringText(x)),
          ];
      setResult(lines.join('\n'));
      setCost(
        `当前死锁涉及进程：${[...deadProcs].join('、')}。当前代价策略「${strategyMeta.label}」，请对比下方评分表并选择恢复方式。`,
      );
    } else {
      setResult('当前无死锁。');
      setCost('无死锁，无需恢复。');
    }

    if (isMultiInstance) {
      cue(my, [
        { lines: [0, 1], ms: 200 },
        { lines: [2, 3, 4, 5, 6], ms: 340 },
        { lines: [7, 8], ms: 220 },
        { lines: [hasDeadlock ? 10 : 9], tone: hasDeadlock ? 'bad' : 'good', ms: 0 },
      ]);
    } else {
      cue(my, [
        { lines: [0, 1], ms: 220 },
        { lines: [2, 3, 4], ms: 260 },
        { lines: [5, 6, 7, 8, 9], ms: 380 },
        { lines: [10], tone: hasDeadlock ? 'bad' : 'good', ms: 0 },
      ]);
    }
  }

  function kill() {
    if (!hasDeadlock) return;
    runRef.current++;
    setRecoveryBackup(snapshotOf(processes, resources));

    const out = recoverByKill(processes, resources, analysis, strategy);
    if (!out.changed) return;

    internalMutRef.current = true;
    setProcesses(out.processes);
    setResources(out.resources);

    const left = out.remaining.groups.length;
    setResult(
      `已撤销进程 ${out.victims.join('、')}（策略：${strategyMeta.label}），释放资源 ${out.releasedResources.join('、') || '—'}。` +
      (out.remaining.hasDeadlock ? `仍有 ${left} 组死锁未解开。` : '死锁已全部解除。'),
    );
    setCost(
      `代价：进程 ${out.victims.join('、')} 的工作作废（预计损失已运行 CPU 时间 ${out.lostCpuMs} ms），但其他进程得以继续推进。`,
    );
    setPc({ lines: [], tone: '' });
    notify?.(out.remaining.hasDeadlock ? `已撤销 ${out.victims.join('、')}，仍余 ${left} 组死锁` : `已撤销 ${out.victims.join('、')}，死锁全部解除`, 'ok');

    onRecoveryRecord?.({
      action: '撤销进程',
      strategy,
      strategyLabel: strategyMeta.label,
      victims: out.victims,
      resolved: !out.remaining.hasDeadlock,
      at: Date.now(),
    });
  }

  function preempt() {
    if (!hasDeadlock) return;
    runRef.current++;
    setRecoveryBackup(snapshotOf(processes, resources));

    const out = recoverByPreempt(processes, resources, analysis, strategy);
    if (!out.changed) {
      setResult('未找到可抢占资源，请检查等待关系。');
      return;
    }

    internalMutRef.current = true;
    setProcesses(out.processes);
    setResources(out.resources);

    const left = out.remaining.groups.length;
    setResult(
      out.moves.map(m => `已抢占资源 ${m.target}，从 ${m.holder} 手里抢走给 ${m.waiter}。`).join('\n') +
      (out.remaining.hasDeadlock ? `\n仍有 ${left} 组死锁未解开。` : '\n死锁已全部解除。'),
    );
    setCost(
      `代价：进程 ${out.affectedHolders.join('、')} 失去一份资源，需回滚到最近检查点；但不必像撤销那样全部作废。`,
    );
    setPc({ lines: [], tone: '' });
    notify?.(out.remaining.hasDeadlock ? `已抢占资源，仍余 ${left} 组死锁` : '资源抢占完成，死锁全部解除', 'ok');

    onRecoveryRecord?.({
      action: '抢占资源',
      strategy,
      strategyLabel: strategyMeta.label,
      moves: out.moves,
      resolved: !out.remaining.hasDeadlock,
      at: Date.now(),
    });
  }

  function rollbackRecovery() {
    if (!recoveryBackup) return;
    internalMutRef.current = true;
    setProcesses(recoveryBackup.processes);
    setResources(recoveryBackup.resources);
    setRecoveryBackup(null);
    setResult('已回滚至恢复前死锁快照，可切换策略重新演示对比。');
    setCost('已恢复到上一次执行撤销/抢占前的系统状态。');
    notify?.('已回退至恢复前死锁快照', 'info');
  }

  function handleHoverMove(e) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const lw = Number(canvas.dataset.lw) || canvas.width;
    const scale = rect.width / lw;
    const px = (e.clientX - rect.left) / scale;
    const py = (e.clientY - rect.top) / scale;
    const L = getNodeLayout(canvas);
    const inside = n => Math.abs(px - n.x) <= n.w / 2 + 8 && Math.abs(py - n.y) <= n.h / 2 + 8;
    const hit = L.p.find(inside) || L.r.find(inside) || null;
    setHoverId(prev => (prev === (hit?.id || null) ? prev : (hit?.id || null)));
  }

  function loadSampleDeadlock() {
    const sample = FREE_PRESETS.find(p => p.id === 'two_groups_pcb');
    if (!sample) return;
    const data = sample.create();
    internalMutRef.current = false;
    setProcesses(data.processes);
    setResources(data.resources);
    setResult('已载入双环示例死锁（A↔B、C↔D），可直接点「检测死锁环」或对比恢复策略。');
    setCost('当前已载入含不同 PCB 优先级与运行时间的示例死锁，便于对比 4 种代价策略。');
    notify?.('已一键生成双环示例死锁', 'info');
  }

  return (
    <section id="detect" className={'panel' + (active ? ' active' : '')}>
      <div className="workspace">
        <div className="rail">
          <div className="detect-top-row">
            <button className="back-link" id="detect-back" onClick={onBackToFree}>
              <Icon name="arrowLeft" size={12} />回自由配置改状态
            </button>
            {recoveryBackup && (
              <button className="back-link is-undo" id="detect-rollback" onClick={rollbackRecovery}>
                <Icon name="undo" size={12} />回退恢复
              </button>
            )}
          </div>

          {!hasDeadlock && !recoveryBackup && (
            <button type="button" className="quick-sample-btn" id="detect-load-sample" onClick={loadSampleDeadlock}>
              <Icon name="sparkles" size={13} />
              <span>当前无死锁 · 一键生成示例死锁</span>
            </button>
          )}

          <div className="rail-title">
            <span>检测引擎</span>
            <span>{isMultiInstance ? '多实例 RAG 化简' : '单实例 Tarjan SCC'}</span>
          </div>

          <button className="action-card primary" id="detect-find" onClick={find}>
            <span className="ac-icon"><Icon name="search" size={15} /></span>
            <span className="ac-body">
              <b>检测死锁环</b>
              <small>{isMultiInstance ? '执行多实例矩阵化简并与等待图对照' : '构建等待图，用强连通分量定位环'}</small>
            </span>
          </button>

          <div className="strategy-box">
            <div className="rail-title" style={{ marginBottom: 6 }}>
              <span>受害者代价策略</span>
              <span>PCB 评分</span>
            </div>
            <div className="strategy-pills" id="detect-strategy">
              {RECOVERY_STRATEGIES.map(st => (
                <button
                  key={st.id}
                  type="button"
                  className={'strategy-pill' + (strategy === st.id ? ' active' : '')}
                  onClick={() => setStrategy(st.id)}
                  title={st.desc}
                >
                  {st.short}
                </button>
              ))}
            </div>
            <p className="strategy-desc">{strategyMeta.desc}</p>
          </div>

          <button className="action-card" id="detect-kill" onClick={kill} disabled={!hasDeadlock}>
            <span className="ac-icon"><Icon name="skull" size={15} /></span>
            <span className="ac-body">
              <b>策略一：撤销进程</b>
              <small>
                {simCompare
                  ? `预计撤销 ${simCompare.kill.victims.join('、')} · 损 ${simCompare.kill.lostCpuMs}ms`
                  : '每组各杀一个当前策略下代价最小的进程'}
              </small>
            </span>
          </button>

          <button className="action-card" id="detect-preempt" onClick={preempt} disabled={!hasDeadlock}>
            <span className="ac-icon"><Icon name="swap" size={15} /></span>
            <span className="ac-body">
              <b>策略二：抢占资源</b>
              <small>
                {simCompare && simCompare.preempt.moves.length
                  ? `预计夺取 ${simCompare.preempt.moves.map(m => `${m.holder}→${m.waiter}(${m.target})`).join('、')}`
                  : '每组各夺走一份资源给等待者'}
              </small>
            </span>
          </button>

          <div className="rail-divider" style={{ margin: '10px 0 8px' }} />

          <div className="block-title">恢复代价</div>
          <div id="detect-cost" className="status-box">{cost}</div>
        </div>

        <div className="right-col">
          <div className="stage">
            <div className="stage-head">
              <div className="stage-title">
                <span className="k">FIG.04</span>
                {isMultiInstance ? '多实例资源分配图 · 实时状态' : '等待图 · 实时状态'}
              </div>
              <div className="legend">
                <span className="legend-item"><span className="legend-line" />持有</span>
                <span className="legend-item"><span className="legend-line wait" />等待</span>
                <button
                  type="button"
                  className={'stage-pill-btn' + (liveFlow ? ' is-live' : '')}
                  id="detect-live-toggle"
                  onClick={() => setLiveFlow(v => !v)}
                >
                  <i />{liveFlow ? '动态流 Live' : '静止 Still'}
                </button>
                <button
                  type="button"
                  className="stage-pill-btn"
                  onClick={() => {
                    if (exportCanvasPng(canvasRef.current, 'deadlock-lab-detect.png')) {
                      notify?.('已导出当前画布高清 PNG', 'ok');
                    }
                  }}
                >
                  <Icon name="image" size={12} />PNG
                </button>
              </div>
            </div>
            <div className="stage-body">
              <canvas
                id="detect-canvas"
                ref={canvasRef}
                width="1040"
                height="460"
                onMouseMove={handleHoverMove}
                onMouseLeave={() => setHoverId(null)}
              />
            </div>
            <div className="stage-foot">
              <div id="detect-result" className="status-box" style={{ whiteSpace: 'pre-line' }}>{result}</div>
            </div>
          </div>

          {/* 候选受害者多维 PCB 评分表（死锁出现时展示） */}
          {candidates.length > 0 && (
            <div className="note-card" id="detect-candidates">
              <div className="block-title" style={{ marginBottom: 8 }}>
                <span>候选受害者代价评估表 · {strategyMeta.label}</span>
                <span className="hint">分值越低越优先被选中</span>
              </div>
              <div className="table-scroll">
                <table className="cmp-table score-table">
                  <thead>
                    <tr>
                      <th>进程</th>
                      <th>持有资源</th>
                      <th>优先级</th>
                      <th>已运行 / 进度</th>
                      <th>策略代价</th>
                      <th>判定</th>
                    </tr>
                  </thead>
                  <tbody>
                    {candidates.map(c => (
                      <tr key={c.id} className={c.recommended ? 'is-picked' : ''}>
                        <td><b>{c.id}</b></td>
                        <td className="mono-cell">{c.holdsCount}（{c.holds.join('、') || '—'}）</td>
                        <td className="mono-cell">P{c.priority}</td>
                        <td className="mono-cell">{c.cpuTime}ms ({c.progressPct}%)</td>
                        <td className="mono-cell"><b>{c.score}</b></td>
                        <td>
                          {c.recommended
                            ? <span className="badge-mini danger">优先受害者</span>
                            : <span className="badge-mini">保留</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="note-grid code-grid">
        <PseudoCode
          id="detect-pseudo"
          title={isMultiInstance ? '多实例 RAG 矩阵化简 · 伪代码' : '环检测 · 伪代码'}
          lines={isMultiInstance ? RAG_PSEUDO : TARJAN_PSEUDO}
          active={pc.lines}
          tone={pc.tone}
          foot={isMultiInstance ? '矩阵化简 O(n²·m)' : 'Tarjan 求强连通分量 O(V+E)'}
        />
        <div className="note-card">
          <h3>两种恢复策略怎么选{simCompare ? '（含当前实时预估）' : ''}</h3>
          <table className="cmp-table">
            <thead>
              <tr><th></th><th>撤销进程</th><th>抢占资源</th></tr>
            </thead>
            <tbody>
              <tr>
                <th>代价</th>
                <td>该进程全部工作作废{simCompare ? `（约损 ${simCompare.kill.lostCpuMs}ms）` : ''}</td>
                <td>被抢进程回滚到检查点</td>
              </tr>
              <tr>
                <th>影响面</th>
                <td>{simCompare ? `撤销 ${simCompare.kill.victims.join('、')}，释放 ${simCompare.kill.releasedCount} 份` : '大，一次清空'}</td>
                <td>{simCompare ? `影响 ${simCompare.preempt.affectedHolders.join('、') || '—'}，转移 ${simCompare.preempt.transferredCount} 份` : '小，只丢一份资源'}</td>
              </tr>
              <tr>
                <th>预估结果</th>
                <td>{simCompare ? (simCompare.kill.resolved ? '全部解除（残留 0）' : `残留 ${simCompare.kill.remainingDeadlocks} 进程`) : '按组破环'}</td>
                <td>{simCompare ? (simCompare.preempt.resolved ? '全部解除（残留 0）' : `残留 ${simCompare.preempt.remainingDeadlocks} 进程`) : '按边破环'}</td>
              </tr>
              <tr><th>适合</th><td>进程短、优先级低、可重跑</td><td>进程长、接近完成、支持检查点</td></tr>
            </tbody>
          </table>
          <p className="card-foot">死锁没有无损解法，工业系统常综合持有资源数、进程优先级与已运行进度加权决策。</p>
        </div>
      </div>
    </section>
  );
}
