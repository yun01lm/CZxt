// SPDX-License-Identifier: Apache-2.0
/**
 * 自由配置仿真器（单/多实例统一建模 + 教学场景预设 + Undo/Redo + 快照导入导出 + 单节点编辑）。
 *
 * 维护由 App 托管的共享进程/资源状态，实时运行统一分析引擎（analyzeSystemState）：
 *  - 单实例场景：采用等待图 + Tarjan SCC 定位死锁环与悬挂等待进程；
 *  - 多实例场景：采用 RAG 矩阵化简检测，直观对比「等待图有环但可化简（非死锁）」与「真死锁」。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeSystemState, normalizeResource } from '../../domain/deadlock';
import {
  FREE_PRESETS,
  MAX_FREE_PROCESSES,
  MAX_FREE_RESOURCES,
  createFreeProcesses,
  createFreeResources,
} from '../../domain/presets';
import { pcbOf } from '../../domain/recovery';
import { drawGraph, exportCanvasPng, getNodeLayout } from '../../rendering/canvas';
import useDprTick from '../../hooks/useDprTick';
import Icon from '../../components/Icon';

function cloneSnapshot(processes, resources) {
  return {
    processes: processes.map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] })),
    resources: resources.map(r => {
      const n = normalizeResource(r);
      return { ...r, instances: n.instances, owners: [...n.owners], owner: n.owner };
    }),
  };
}

export default function FreeSimulator({ processes, resources, setProcesses, setResources, active, theme = 'light', notify, onGoDetect }) {
  const [newProc, setNewProc] = useState('');
  const [newRes, setNewRes] = useState('');
  const [newResInstances, setNewResInstances] = useState(1);
  const [selected, setSelected] = useState({});
  const [sel, setSel] = useState(null);
  const [hoverId, setHoverId] = useState(null);
  const [notice, setNotice] = useState({ text: '', tone: 'info' });
  const [liveFlow, setLiveFlow] = useState(false);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const dprTick = useDprTick();

  const analysis = useMemo(
    () => analyzeSystemState(processes, resources),
    [processes, resources],
  );
  const { groups, wfgGroups, deadlockedProcs, hangingWaiters, isMultiInstance, cycleWithoutDeadlock, matrix } = analysis;

  const deadProcs = useMemo(() => new Set(deadlockedProcs), [deadlockedProcs]);
  const hangingSet = useMemo(() => new Set(hangingWaiters), [hangingWaiters]);
  const wfgCycleNodes = useMemo(() => new Set(wfgGroups.flatMap(g => g.nodes)), [wfgGroups]);

  const ringText = g => g.cycle.join(' → ') + ' → ' + g.cycle[0];

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      drawGraph(ctx, processes, resources, deadProcs, sel?.id || null, {
        cycleWithoutDeadlock,
        hangingWaiters: hangingSet,
        wfgCycleNodes,
        liveFlow: liveFlow && active,
        hoverId: active ? hoverId : null,
        theme,
      });
    }
  }, [processes, resources, deadProcs, hangingSet, wfgCycleNodes, cycleWithoutDeadlock, sel?.id, hoverId, liveFlow, active, theme, dprTick]);

  useEffect(() => {
    if (!notice.text) return;
    const t = setTimeout(() => setNotice({ text: '', tone: 'info' }), 2400);
    return () => clearTimeout(t);
  }, [notice.text]);

  useEffect(() => {
    if (!sel) return;
    const onKey = e => { if (e.key === 'Escape') setSel(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel]);

  /** 提交一次状态变更并压入撤销历史栈（最多保留 30 步）。 */
  function commitState(nextProcesses, nextResources) {
    setUndoStack(prev => [...prev.slice(-29), cloneSnapshot(processes, resources)]);
    setRedoStack([]);
    setProcesses(nextProcesses);
    setResources(nextResources);
  }

  function undo() {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack(r => [...r.slice(-29), cloneSnapshot(processes, resources)]);
    setUndoStack(u => u.slice(0, -1));
    setProcesses(prev.processes);
    setResources(prev.resources);
    setSel(null);
    showFeedback('已撤销上一步操作', 'info');
  }

  function redo() {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack(u => [...u.slice(-29), cloneSnapshot(processes, resources)]);
    setRedoStack(r => r.slice(0, -1));
    setProcesses(next.processes);
    setResources(next.resources);
    setSel(null);
    showFeedback('已重做操作', 'info');
  }

  /** 同步写入栏内提示与全局 Sonner Toast（保留 #free-notice 兼容测试）。 */
  function showFeedback(text, tone = 'info') {
    setNotice({ text, tone });
    notify?.(text, tone);
  }

  /** 将某个资源的全部空闲实例按队列顺序自动唤醒并分配给等待进程。 */
  function dispatchWaitersForResource(snap, r) {
    const woken = [];
    while (r.owners.length < r.instances) {
      const waiter = snap.processes.find(op => op.waits.includes(r.id));
      if (!waiter) break;
      r.owners.push(waiter.id);
      waiter.holds.push(r.id);
      const wi = waiter.waits.indexOf(r.id);
      if (wi !== -1) waiter.waits.splice(wi, 1);
      woken.push(waiter.id);
    }
    r.owner = r.owners[0] ?? null;
    return woken;
  }

  /**
   * 申请资源（支持单实例与多实例）。
   */
  function request(procId, resId) {
    const snap = cloneSnapshot(processes, resources);
    const p = snap.processes.find(x => x.id === procId);
    const r = snap.resources.find(x => x.id === resId);
    if (!p || !r) return;

    const available = r.instances - r.owners.length;
    if (available > 0) {
      if (r.instances === 1 && r.owners.includes(procId)) {
        showFeedback(`进程 ${procId} 已持有单实例资源 ${resId}`, 'info');
        return;
      }
      r.owners.push(procId);
      r.owner = r.owners[0] ?? null;
      p.holds.push(resId);
      const wi = p.waits.indexOf(resId);
      if (wi !== -1) p.waits.splice(wi, 1);
      commitState(snap.processes, snap.resources);
      return;
    }

    const heldOnlyBySelf = r.owners.length > 0 && r.owners.every(o => o === procId);
    if (heldOnlyBySelf) {
      showFeedback(`${resId} 的全部实例均已由 ${procId} 自己持有`, 'info');
      return;
    }
    if (p.waits.includes(resId)) {
      showFeedback(`进程 ${procId} 已在等待 ${resId}`, 'info');
      return;
    }
    p.waits.push(resId);
    const holderText = [...new Set(r.owners)].join('、');
    showFeedback(`${resId} 已由 ${holderText} 占满，${procId} 开始等待`, 'warn');
    commitState(snap.processes, snap.resources);
  }

  /**
   * 释放一份资源实例：归还后若队列里有等待者，自动转交给首个等待者。
   */
  function release(procId, resId) {
    const snap = cloneSnapshot(processes, resources);
    const p = snap.processes.find(x => x.id === procId);
    const r = snap.resources.find(x => x.id === resId);
    if (!p || !r) return;

    const oi = r.owners.indexOf(procId);
    if (oi === -1) {
      showFeedback(`进程 ${procId} 当前未持有 ${resId}`, 'info');
      return;
    }

    r.owners.splice(oi, 1);
    const hi = p.holds.indexOf(resId);
    if (hi !== -1) p.holds.splice(hi, 1);

    const woken = dispatchWaitersForResource(snap, r);
    if (woken.length) {
      showFeedback(`${resId} 已由 ${procId} 释放，转交给等待中的 ${woken[0]}`, 'ok');
    }
    commitState(snap.processes, snap.resources);
  }

  /** 调整多实例资源的实例上限（1~4）：扩容时自动唤醒等待队列，缩容时有序回收尾部实例。 */
  function setResourceInstances(resId, nextCount) {
    const count = Math.min(4, Math.max(1, Number.parseInt(nextCount, 10) || 1));
    const snap = cloneSnapshot(processes, resources);
    const r = snap.resources.find(x => x.id === resId);
    if (!r || r.instances === count) return;

    r.instances = count;
    while (r.owners.length > count) {
      const removedOwner = r.owners.pop();
      const proc = snap.processes.find(p => p.id === removedOwner);
      if (proc) {
        const hi = proc.holds.indexOf(resId);
        if (hi !== -1) proc.holds.splice(hi, 1);
      }
    }
    const woken = dispatchWaitersForResource(snap, r);
    commitState(snap.processes, snap.resources);
    showFeedback(
      woken.length
        ? `资源 ${resId} 实例数调至 ${count}，并自动唤醒 ${woken.join('、')}`
        : `资源 ${resId} 实例数已调整为 ${count}`,
      'ok',
    );
  }

  /** 删除单个进程节点、归还其占用资源并唤醒等待该资源的其他进程。 */
  function removeProc(procId) {
    if (processes.length <= 1) {
      showFeedback('至少保留 1 个进程', 'warn');
      return;
    }
    const snap = cloneSnapshot(processes, resources);
    snap.processes = snap.processes.filter(p => p.id !== procId);
    const allWoken = [];
    snap.resources.forEach(r => {
      const before = r.owners.length;
      r.owners = r.owners.filter(o => o !== procId);
      if (r.owners.length < before) {
        allWoken.push(...dispatchWaitersForResource(snap, r));
      } else {
        r.owner = r.owners[0] ?? null;
      }
    });
    setSel(null);
    commitState(snap.processes, snap.resources);
    showFeedback(
      allWoken.length
        ? `已删除进程 ${procId}，释放的资源已转交 ${[...new Set(allWoken)].join('、')}`
        : `已删除进程 ${procId} 并回收其占用资源`,
      'ok',
    );
  }

  /** 删除单个资源节点并清理相关持有与等待记录。 */
  function removeRes(resId) {
    if (resources.length <= 1) {
      showFeedback('至少保留 1 个资源', 'warn');
      return;
    }
    const snap = cloneSnapshot(processes, resources);
    snap.resources = snap.resources.filter(r => r.id !== resId);
    snap.processes.forEach(p => {
      p.holds = p.holds.filter(x => x !== resId);
      p.waits = p.waits.filter(x => x !== resId);
    });
    setSel(null);
    commitState(snap.processes, snap.resources);
    showFeedback(`已删除资源 ${resId}`, 'ok');
  }

  /** 更新进程 PCB 元数据（优先级 / 已运行时间），供「检测与恢复」代价模型使用。 */
  function updateProcPcb(procId, patch) {
    const snap = cloneSnapshot(processes, resources);
    const p = snap.processes.find(x => x.id === procId);
    if (!p) return;
    Object.assign(p, patch);
    commitState(snap.processes, snap.resources);
  }

  /** 生成下一个不冲突的默认进程名（A..Z 或 P1..），方便课堂免打字快速添加。 */
  function nextAutoProcName() {
    const taken = new Set(processes.map(p => p.id));
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      if (!taken.has(ch)) return ch;
    }
    for (let i = 1; i <= 20; i++) {
      if (!taken.has('P' + i)) return 'P' + i;
    }
    return 'P' + (processes.length + 1);
  }

  /** 生成下一个不冲突的默认资源名（R1..R20）。 */
  function nextAutoResName() {
    const taken = new Set(resources.map(r => r.id));
    for (let i = 1; i <= 20; i++) {
      if (!taken.has('R' + i)) return 'R' + i;
    }
    return 'R' + (resources.length + 1);
  }

  function addProc() {
    if (processes.length >= MAX_FREE_PROCESSES) {
      showFeedback(`进程最多 ${MAX_FREE_PROCESSES} 个，画布排不下了`, 'warn');
      return;
    }
    const name = newProc.trim() || nextAutoProcName();
    if (processes.some(p => p.id === name)) {
      showFeedback(`进程 ${name} 已存在`, 'warn');
      return;
    }
    const snap = cloneSnapshot(processes, resources);
    const pcb = pcbOf({}, snap.processes.length);
    snap.processes.push({ id: name, holds: [], waits: [], ...pcb });
    commitState(snap.processes, snap.resources);
    setNewProc('');
  }

  function addRes() {
    if (resources.length >= MAX_FREE_RESOURCES) {
      showFeedback(`资源最多 ${MAX_FREE_RESOURCES} 个，画布排不下了`, 'warn');
      return;
    }
    const name = newRes.trim() || nextAutoResName();
    if (resources.some(r => r.id === name)) {
      showFeedback(`资源 ${name} 已存在`, 'warn');
      return;
    }
    const snap = cloneSnapshot(processes, resources);
    const inst = Math.min(4, Math.max(1, Number(newResInstances) || 1));
    snap.resources.push({ id: name, owner: null, instances: inst, owners: [] });
    commitState(snap.processes, snap.resources);
    setNewRes('');
  }

  function loadPreset(preset) {
    const data = preset.create();
    commitState(data.processes, data.resources);
    setSel(null);
    showFeedback(`已加载场景：${preset.name}`, 'ok');
  }

  function reset() {
    commitState(createFreeProcesses(), createFreeResources());
    setSel(null);
    setNotice({ text: '', tone: 'info' });
  }

  /** 导出当前拓扑为 JSON 快照文件。 */
  function exportSnapshot() {
    const payload = {
      schema: 'deadlock-lab/snapshot/v2',
      exportedAt: new Date().toISOString(),
      ...cloneSnapshot(processes, resources),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deadlock-scenario.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showFeedback('已导出场景快照 JSON', 'ok');
  }

  /** 从 JSON 文件恢复场景快照。 */
  function handleImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || '{}'));
        if (!Array.isArray(data.processes) || !Array.isArray(data.resources) || !data.processes.length || !data.resources.length) {
          throw new Error('缺少有效的 processes / resources 数组');
        }
        const ps = data.processes.slice(0, MAX_FREE_PROCESSES).map((p, i) => ({
          id: String(p.id || `P${i}`).slice(0, 6),
          holds: Array.isArray(p.holds) ? p.holds.map(String) : [],
          waits: Array.isArray(p.waits) ? p.waits.map(String) : [],
          ...pcbOf(p, i),
        }));
        const rs = data.resources.slice(0, MAX_FREE_RESOURCES).map((r, i) => {
          const norm = normalizeResource({ ...r, id: String(r.id || `R${i + 1}`).slice(0, 6) });
          return { id: norm.id, instances: Math.min(4, norm.instances), owners: norm.owners, owner: norm.owner };
        });
        commitState(ps, rs);
        setSel(null);
        showFeedback(`已导入快照（${ps.length} 进程 × ${rs.length} 资源）`, 'ok');
      } catch (err) {
        showFeedback(`导入失败：${err.message}`, 'warn');
      }
    };
    reader.readAsText(file);
  }

  function pick(e) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return null;
    const lw = Number(canvas.dataset.lw) || canvas.width;
    const scale = rect.width / lw;
    const px = (e.clientX - rect.left) / scale;
    const py = (e.clientY - rect.top) / scale;
    const L = getNodeLayout(canvas);
    const inside = n => Math.abs(px - n.x) <= n.w / 2 + 8 && Math.abs(py - n.y) <= n.h / 2 + 8;
    const p = L.p.find(inside);
    if (p) return { kind: 'p', id: p.id, node: p, scale, rect };
    const r = L.r.find(inside);
    if (r) return { kind: 'r', id: r.id, node: r, scale, rect };
    return null;
  }

  function handleCanvasClick(e) {
    const hit = pick(e);
    if (!hit) { setSel(null); return; }
    const { node, scale, rect } = hit;
    const below = (node.y + node.h / 2) * scale + 180 < rect.height;
    setSel({
      kind: hit.kind,
      id: hit.id,
      x: node.x * scale,
      y: below ? (node.y + node.h / 2) * scale + 8 : (node.y - node.h / 2) * scale - 8,
      up: !below,
    });
  }

  function handleCanvasMove(e) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const hit = pick(e);
    canvas.style.cursor = hit ? 'pointer' : 'default';
    setHoverId(prev => (prev === (hit?.id || null) ? prev : (hit?.id || null)));
  }

  function renderPop() {
    if (!sel) return null;

    if (sel.kind === 'p') {
      const pIdx = processes.findIndex(x => x.id === sel.id);
      const p = processes[pIdx];
      if (!p) return null;
      const holding = p.holds || [];
      const waiting = p.waits || [];
      const pcb = pcbOf(p, pIdx);
      const canReq = resources.filter(r => {
        const norm = normalizeResource(r);
        if (norm.instances > 1) return norm.available > 0 || !waiting.includes(r.id);
        return !holding.includes(r.id) && !waiting.includes(r.id);
      });
      const uniqueHolding = [...new Set(holding)];

      return (
        <>
          <div className="np-head">
            <b>进程 {p.id}</b>
            <button onClick={() => setSel(null)} aria-label="关闭">✕</button>
          </div>
          <div className="np-row">
            <span className="np-k">申请</span>
            {canReq.length === 0
              ? <span className="np-empty">没有可申请的</span>
              : canReq.map(r => (
                <button key={r.id} className="np-chip"
                  onClick={() => { request(p.id, r.id); setSel(null); }}>+ {r.id}</button>
              ))}
          </div>
          <div className="np-row">
            <span className="np-k">释放</span>
            {uniqueHolding.length === 0
              ? <span className="np-empty">未持有资源</span>
              : uniqueHolding.map(rid => (
                <button key={rid} className="np-chip rel"
                  onClick={() => { release(p.id, rid); setSel(null); }}>− {rid}</button>
              ))}
          </div>
          <div className="np-pcb">
            <label>
              <span>优先级</span>
              <input type="number" min="1" max="10" value={pcb.priority}
                onChange={e => updateProcPcb(p.id, { priority: Math.min(10, Math.max(1, parseInt(e.target.value, 10) || 1)) })} />
            </label>
            <label>
              <span>已运行ms</span>
              <input type="number" min="0" max="1000" step="50" value={pcb.cpuTime}
                onChange={e => updateProcPcb(p.id, { cpuTime: Math.min(1000, Math.max(0, parseInt(e.target.value, 10) || 0)) })} />
            </label>
          </div>
          {processes.length > 1 && (
            <button className="np-btn" onClick={() => removeProc(p.id)}>删除进程 {p.id}</button>
          )}
        </>
      );
    }

    const r = resources.find(x => x.id === sel.id);
    if (!r) return null;
    const norm = normalizeResource(r);
    return (
      <>
        <div className="np-head">
          <b>资源 {r.id}</b>
          <button onClick={() => setSel(null)} aria-label="关闭">✕</button>
        </div>
        <div className="np-row">
          <span className="np-k">实例</span>
          <div className="np-inst-group">
            {[1, 2, 3, 4].map(cnt => (
              <button
                key={cnt}
                type="button"
                className={'np-inst' + (norm.instances === cnt ? ' on' : '')}
                onClick={() => setResourceInstances(r.id, cnt)}
              >
                {cnt}
              </button>
            ))}
          </div>
        </div>
        <div className="np-row">
          <span className="np-k">状态</span>
          <span className="np-val">
            {norm.owners.length
              ? `已占 ${norm.owners.length}/${norm.instances}（${norm.owners.join('、')}）`
              : `空闲（余 ${norm.instances}/${norm.instances}）`}
          </span>
        </div>
        {norm.owners.length > 0 && (
          <button className="np-btn soft" onClick={() => { release(norm.owners[0], r.id); setSel(null); }}>
            释放一份（{norm.owners[0]}）
          </button>
        )}
        {resources.length > 1 && (
          <button className="np-btn" onClick={() => removeRes(r.id)}>删除资源 {r.id}</button>
        )}
      </>
    );
  }

  const verdictClass = analysis.hasDeadlock
    ? 'verdict deadlock'
    : cycleWithoutDeadlock
      ? 'verdict warn'
      : 'verdict';

  function renderVerdictText() {
    if (cycleWithoutDeadlock) {
      const rings = wfgGroups.map(ringText).join('；');
      return `等待图存在环（${rings}），但经多实例 RAG 矩阵化简判定：当前无死锁！可化简顺序：${matrix.reducedOrder.join(' → ')}（多实例场景下有环只是必要条件，并非充分条件）。`;
    }
    if (analysis.hasDeadlock) {
      if (isMultiInstance) {
        return `多实例矩阵化简停滞：检测到 ${groups.length} 个死锁环，${deadProcs.size} 个进程无法推进（${deadlockedProcs.join('、')}），可用资源已不足以满足其请求。`;
      }
      const core = `检测到 ${groups.length} 个死锁环，${deadProcs.size} 个进程互相等待：` +
        groups.map(g => ringText(g) +
          (g.nodes.length > g.cycle.length ? `（另有 ${g.nodes.length - g.cycle.length} 个进程在同一环网里）` : ''),
        ).join('；');
      return hangingWaiters.length
        ? `${core}。另有 ${hangingWaiters.length} 个悬挂等待进程（${hangingWaiters.join('、')}）受死锁波及，但不在死锁环内。`
        : core;
    }
    return isMultiInstance
      ? `当前无死锁（多实例模式，RAG 矩阵已完全化简：${matrix.reducedOrder.join(' → ')}）。`
      : '当前无死锁。点画布上的进程节点，直接给它申请资源。';
  }

  return (
    <div id="free-mode" className={'mode-panel' + (active ? ' active' : '')}>
      {/* 一键教学场景库 */}
      <div className="preset-strip" id="free-presets">
        <span className="preset-label">教学场景</span>
        <div className="preset-list">
          {FREE_PRESETS.map(p => (
            <button key={p.id} type="button" className="preset-chip" onClick={() => loadPreset(p)} title={p.desc}>
              <b>{p.name}</b>
              <small>{p.badge}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="workspace">
        <div className="rail">
          <div className="rail-title">
            <span>添加节点</span>
            <span>{processes.length}/{MAX_FREE_PROCESSES} 进程 · {resources.length}/{MAX_FREE_RESOURCES} 资源</span>
          </div>
          <div className="inline-form">
            <input type="text" value={newProc} onChange={e => setNewProc(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addProc()}
              placeholder={`进程名（留空自动 ${nextAutoProcName()}）`} maxLength="4" />
            <button className="btn btn-soft btn-sm" onClick={addProc}
              disabled={processes.length >= MAX_FREE_PROCESSES}>添加</button>
          </div>
          <div className="inline-form inline-form-res">
            <input type="text" value={newRes} onChange={e => setNewRes(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addRes()}
              placeholder={`资源名（留空 ${nextAutoResName()}）`} maxLength="4" />
            <select
              aria-label="资源实例数"
              className="inst-select"
              value={newResInstances}
              onChange={e => setNewResInstances(Number(e.target.value))}
            >
              <option value={1}>1 实例</option>
              <option value={2}>2 实例</option>
              <option value={3}>3 实例</option>
              <option value={4}>4 实例</option>
            </select>
            <button className="btn btn-soft btn-sm" onClick={addRes}
              disabled={resources.length >= MAX_FREE_RESOURCES}>添加</button>
          </div>
          {notice.text && <p className={'rail-notice tone-' + notice.tone} id="free-notice" role="status">{notice.text}</p>}

          <div className="rail-divider" style={{ margin: '10px 0 10px' }} />

          <div className="rail-title">
            <span>申请 / 释放</span>
            <span>{isMultiInstance ? '多实例 RAG' : '单实例 WFG'}</span>
          </div>
          <div className="action-list" id="free-actions">
            {processes.map(p => {
              const effRes = resources.some(r => r.id === selected[p.id]) ? selected[p.id] : (resources[0]?.id || '');
              return (
                <div className="action-row" key={p.id}>
                  <span className="proc-label">{p.id}</span>
                  <select value={effRes}
                    onChange={e => setSelected({ ...selected, [p.id]: e.target.value })}>
                    {resources.map(r => {
                      const norm = normalizeResource(r);
                      return (
                        <option key={r.id} value={r.id}>
                          {norm.instances > 1 ? `${r.id} (${norm.available}/${norm.instances})` : r.id}
                        </option>
                      );
                    })}
                  </select>
                  <button className="btn btn-soft btn-xs" onClick={() => request(p.id, effRes)}>申请</button>
                  <button className="btn btn-ghost btn-xs" onClick={() => release(p.id, effRes)}>释放</button>
                  <span className="proc-state">
                    持 {p.holds.length ? p.holds.join('、') : '—'} · 等 {p.waits.length ? p.waits.join('、') : '—'}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="rail-foot">
            <div className="progress">
              <span className="progress-num">
                死锁 <b>{analysis.hasDeadlock ? groups.length : 0}</b> 组
                {deadProcs.size > 0 && <span className="progress-sub"> · {deadProcs.size} 进程</span>}
              </span>
            </div>
            <div className="rail-foot-btns">
              <button className="btn btn-ghost btn-xs" id="free-undo" onClick={undo} disabled={!undoStack.length} title="撤销上一步">撤销</button>
              <button className="btn btn-ghost btn-xs" id="free-redo" onClick={redo} disabled={!redoStack.length} title="重做">重做</button>
              <button className="btn btn-ghost btn-xs" id="free-reset" onClick={reset}>全部重置</button>
            </div>
          </div>
        </div>

        <div className="stage">
          <div className="stage-head">
            <div className="stage-title">
              <span className="k">FIG.02</span>
              {isMultiInstance ? '多实例资源分配图（RAG）' : '实时等待图'}
            </div>
            <div className="legend">
              <span className="legend-item"><span className="legend-line" />持有</span>
              <span className="legend-item"><span className="legend-line wait" />等待</span>
              <button
                type="button"
                className={'stage-pill-btn' + (liveFlow ? ' is-live' : '')}
                id="free-live-toggle"
                onClick={() => setLiveFlow(v => !v)}
              >
                <i />{liveFlow ? '动态流 Live' : '静止 Still'}
              </button>
              <button type="button" className="stage-pill-btn" onClick={exportSnapshot}>
                <Icon name="download" size={12} />导出 JSON
              </button>
              <button type="button" className="stage-pill-btn" onClick={() => fileInputRef.current?.click()}>
                <Icon name="upload" size={12} />导入
              </button>
              <button type="button" className="stage-pill-btn"
                onClick={() => {
                  if (exportCanvasPng(canvasRef.current, 'deadlock-lab-graph.png')) {
                    notify?.('已导出当前画布高清 PNG', 'ok');
                  }
                }}>
                <Icon name="image" size={12} />PNG
              </button>
              <input ref={fileInputRef} type="file" accept="application/json,.json" hidden onChange={handleImportFile} />
            </div>
          </div>

          <div className="stage-body">
            <canvas
              id="free-canvas"
              ref={canvasRef}
              width="1040"
              height="460"
              onClick={handleCanvasClick}
              onMouseMove={handleCanvasMove}
              onMouseLeave={() => setHoverId(null)}
            />
            {sel && (
              <div id="node-pop" className={'node-pop' + (sel.up ? ' up' : '')}
                style={{ left: sel.x, top: sel.y }}>
                {renderPop()}
              </div>
            )}
          </div>

          <div className="stage-foot">
            <div id="free-status" className="readout">
              {resources.map(r => {
                const norm = normalizeResource(r);
                return (
                  <div className="readout-row" key={r.id}>
                    <span className="readout-k">{r.id}{norm.instances > 1 ? ` ×${norm.instances}` : ''}</span>
                    <span className="readout-v">
                      {norm.owners.length
                        ? (norm.instances > 1
                          ? `余 ${norm.available}/${norm.instances} · 持有：${norm.owners.join('、')}`
                          : '被 ' + norm.owners[0] + ' 持有')
                        : (norm.instances > 1 ? `空闲（${norm.instances}/${norm.instances}）` : '空闲')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="cond-card">
        <div className="block-title">
          检测结果
          <span className="hint">
            {isMultiInstance
              ? '多实例模式：RAG 矩阵化简 + 等待图对比'
              : '单实例模式：等待图 Tarjan SCC（点画布节点可改实例数 / 删节点 / 调 PCB）'}
          </span>
        </div>
        <div className="verdict-row">
          <p id="free-verdict" className={verdictClass}>{renderVerdictText()}</p>
          {analysis.hasDeadlock && onGoDetect && (
            <button
              type="button"
              className="btn btn-primary btn-sm verdict-cta"
              id="free-go-detect"
              onClick={onGoDetect}
            >
              去检测与恢复 <Icon name="arrowRight" size={13} />
            </button>
          )}
        </div>

        {isMultiInstance && matrix.steps.length > 0 && (
          <div className="rag-steps" id="free-rag-steps">
            <span className="rag-steps-k">矩阵化简轨迹</span>
            <div className="rag-steps-list">
              {matrix.steps.map(st => (
                <span className="rag-step-chip" key={st.step}>
                  <b>#{st.step} {st.proc}</b>
                  <small>Work [{st.workBefore.join(',')}] → [{st.workAfter.join(',')}]</small>
                </span>
              ))}
              {!matrix.reducible && (
                <span className="rag-step-chip is-stuck">
                  <b>停滞</b>
                  <small>不可化简：{matrix.deadlocked.join('、')}</small>
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
