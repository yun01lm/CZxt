// SPDX-License-Identifier: Apache-2.0
/**
 * 自由配置仿真器。
 *
 * 维护一份共享的进程/资源状态（由 App 持有），用户可以在画布上点节点申请/释放资源。
 * 每次状态变化都重新构图并检测死锁，结果同时供「检测与恢复」模块复用。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildWaitGraph, findDeadlockGroups } from '../domain/deadlock';
import {
  MAX_FREE_PROCESSES, MAX_FREE_RESOURCES,
  createFreeProcesses, createFreeResources,
} from '../domain/presets';
import { drawGraph, getNodeLayout } from '../rendering/canvas';
import useDprTick from './useDprTick';

export default function FreeSimulator({ processes, resources, setProcesses, setResources, active }) {
  // 输入框与临时交互状态；真正的进程/资源数据放在 App，方便跨模块共享。
  const [newProc, setNewProc] = useState('');
  const [newRes, setNewRes] = useState('');
  const [selected, setSelected] = useState({}); // 每行「申请/释放」下拉框的当前资源
  const [sel, setSel] = useState(null);         // 画布上点开的节点浮条
  const [notice, setNotice] = useState('');     // 顶部短暂提示
  const canvasRef = useRef(null);
  const dprTick = useDprTick();

  // 等待图和死锁组都从当前状态推导，用 useMemo 避免每次渲染都重算。
  const graph = useMemo(() => buildWaitGraph(processes, resources), [processes, resources]);
  const groups = useMemo(() => findDeadlockGroups(graph), [graph]);
  const deadProcs = new Set(groups.flatMap(g => g.nodes));
  const ringText = g => g.cycle.join(' → ') + ' → ' + g.cycle[0];

  // 状态变化或 DPR 变化时重绘；groups 现在是稳定引用，不会无谓触发。
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) drawGraph(ctx, processes, resources, deadProcs, sel?.id || null);
  }, [processes, resources, groups, sel?.id, dprTick]);

  // 提示 2 秒后自动消失。
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 2000);
    return () => clearTimeout(t);
  }, [notice]);

  // Esc 关闭节点浮条。
  useEffect(() => {
    if (!sel) return;
    const onKey = e => { if (e.key === 'Escape') setSel(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel]);

  /**
   * 申请资源。
   * - 资源空闲：直接归当前进程；
   * - 资源被其他进程持有：把自己加入等待队列，并提示；
   * - 已持有或已在等待：不重复操作。
   * 所有修改都先复制再写回，避免直接改 props。
   */
  function request(procId, resId) {
    const np = processes.map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] }));
    const nr = resources.map(r => ({ ...r }));
    const p = np.find(x => x.id === procId);
    const r = nr.find(x => x.id === resId);
    if (!p || !r) return;
    if (r.owner === null) {
      r.owner = procId;
      p.holds.push(resId);
    } else if (r.owner !== procId && !p.waits.includes(resId)) {
      p.waits.push(resId);
      setNotice(`${resId} 已由 ${r.owner} 持有，${procId} 开始等待`);
    }
    setProcesses(np);
    setResources(nr);
  }

  /**
   * 释放资源。
   * 若队列里有其他进程正在等这个资源，直接把资源转交给第一个等待者，
   * 这样「释放」不会留下一个已经空闲却没人拿的状态。
   */
  function release(procId, resId) {
    const np = processes.map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] }));
    const nr = resources.map(r => ({ ...r }));
    const p = np.find(x => x.id === procId);
    const r = nr.find(x => x.id === resId);
    if (!p || !r) return;
    if (r.owner === procId) {
      r.owner = null;
      p.holds = p.holds.filter(x => x !== resId);
      const next = np.find(op => op.id !== procId && op.waits.includes(resId));
      if (next) {
        r.owner = next.id;
        next.holds = [...next.holds, resId];
        next.waits = next.waits.filter(x => x !== resId);
        setNotice(`${resId} 已由 ${procId} 释放，转交给等待中的 ${next.id}`);
      }
    }
    setProcesses(np);
    setResources(nr);
  }

  // 添加进程：去空格、查重、检查上限。
  function addProc() {
    const name = newProc.trim();
    if (!name) return;
    if (processes.length >= MAX_FREE_PROCESSES) {
      setNotice(`进程最多 ${MAX_FREE_PROCESSES} 个，画布排不下了`);
      return;
    }
    if (processes.some(p => p.id === name)) {
      setNotice(`进程 ${name} 已存在`);
      return;
    }
    setProcesses([...processes.map(p => ({ ...p })), { id: name, holds: [], waits: [] }]);
    setNewProc('');
  }

  // 添加资源：与进程同样的去空格/查重/上限逻辑。
  function addRes() {
    const name = newRes.trim();
    if (!name) return;
    if (resources.length >= MAX_FREE_RESOURCES) {
      setNotice(`资源最多 ${MAX_FREE_RESOURCES} 个，画布排不下了`);
      return;
    }
    if (resources.some(r => r.id === name)) {
      setNotice(`资源 ${name} 已存在`);
      return;
    }
    setResources([...resources.map(r => ({ ...r })), { id: name, owner: null }]);
    setNewRes('');
  }

  // 回到初始的 2 进程 / 2 资源状态。
  function reset() {
    setProcesses(createFreeProcesses());
    setResources(createFreeResources());
    setSel(null);
    setNotice('');
  }

  /**
   * 把鼠标坐标换算成逻辑坐标，再做矩形命中检测。
   * 画布位图被 DPR 放大过，所以要乘/除 scale；命中范围额外放宽 8px，方便点击。
   */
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

  // 点击画布：命中节点就在节点下方（空间不够时上方）弹出操作条。
  function handleCanvasClick(e) {
    const hit = pick(e);
    if (!hit) { setSel(null); return; }
    const { node, scale, rect } = hit;
    const below = (node.y + node.h / 2) * scale + 150 < rect.height;
    setSel({
      kind: hit.kind,
      id: hit.id,
      x: node.x * scale,
      y: below ? (node.y + node.h / 2) * scale + 8 : (node.y - node.h / 2) * scale - 8,
      up: !below,
    });
  }

  // 鼠标悬停到节点上时变成手型，提示可点击。
  function handleCanvasMove(e) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.style.cursor = pick(e) ? 'pointer' : 'default';
  }

  // 节点浮条内容：进程可以申请/释放资源，资源可以强制释放。
  function renderPop() {
    if (!sel) return null;

    if (sel.kind === 'p') {
      const p = processes.find(x => x.id === sel.id);
      if (!p) return null;
      const holding = p.holds || [];
      const waiting = p.waits || [];
      const idle = resources.filter(r => !holding.includes(r.id) && !waiting.includes(r.id));
      return (
        <>
          <div className="np-head">
            <b>进程 {p.id}</b>
            <button onClick={() => setSel(null)} aria-label="关闭">✕</button>
          </div>
          <div className="np-row">
            <span className="np-k">申请</span>
            {idle.length === 0
              ? <span className="np-empty">没有可申请的</span>
              : idle.map(r => (
                <button key={r.id} className="np-chip"
                  onClick={() => { request(p.id, r.id); setSel(null); }}>+ {r.id}</button>
              ))}
          </div>
          <div className="np-row">
            <span className="np-k">释放</span>
            {holding.length === 0
              ? <span className="np-empty">未持有资源</span>
              : holding.map(rid => (
                <button key={rid} className="np-chip rel"
                  onClick={() => { release(p.id, rid); setSel(null); }}>− {rid}</button>
              ))}
          </div>
        </>
      );
    }

    const r = resources.find(x => x.id === sel.id);
    if (!r) return null;
    return (
      <>
        <div className="np-head">
          <b>资源 {r.id}</b>
          <button onClick={() => setSel(null)} aria-label="关闭">✕</button>
        </div>
        <div className="np-row">
          <span className="np-k">状态</span>
          <span className="np-val">{r.owner ? '被 ' + r.owner + ' 持有' : '空闲可用'}</span>
        </div>
        {r.owner && (
          <button className="np-btn" onClick={() => { release(r.owner, r.id); setSel(null); }}>强制释放</button>
        )}
      </>
    );
  }

  return (
    <div id="free-mode" className={'mode-panel' + (active ? ' active' : '')}>
      {/* 左侧：添加节点 + 逐进程申请/释放；右侧：实时等待图 */}
      <div className="workspace">
        <div className="rail">
          <div className="rail-title"><span>添加节点</span><span>{processes.length}/{MAX_FREE_PROCESSES} 进程 · {resources.length}/{MAX_FREE_RESOURCES} 资源</span></div>
          <div className="inline-form">
            <input type="text" value={newProc} onChange={e => setNewProc(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addProc()}
              placeholder="进程名，如 C" maxLength="4" />
            <button className="btn btn-soft btn-sm" onClick={addProc}
              disabled={processes.length >= MAX_FREE_PROCESSES}>添加</button>
          </div>
          <div className="inline-form">
            <input type="text" value={newRes} onChange={e => setNewRes(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addRes()}
              placeholder="资源名，如 R3" maxLength="4" />
            <button className="btn btn-soft btn-sm" onClick={addRes}
              disabled={resources.length >= MAX_FREE_RESOURCES}>添加</button>
          </div>
          {notice && <p className="rail-notice" id="free-notice" role="status">{notice}</p>}

          <div className="rail-divider" style={{ margin: '14px 0 12px' }} />

          <div className="rail-title"><span>申请 / 释放</span><span>{processes.length} 进程 · {resources.length} 资源</span></div>
          <div className="action-list" id="free-actions">
            {processes.map(p => (
              <div className="action-row" key={p.id}>
                <span className="proc-label">{p.id}</span>
                <select value={selected[p.id] || resources[0]?.id || ''}
                  onChange={e => setSelected({ ...selected, [p.id]: e.target.value })}>
                  {resources.map(r => <option key={r.id} value={r.id}>{r.id}</option>)}
                </select>
                <button className="btn btn-soft btn-xs" onClick={() => request(p.id, selected[p.id] || resources[0]?.id)}>申请</button>
                <button className="btn btn-ghost btn-xs" onClick={() => release(p.id, selected[p.id] || resources[0]?.id)}>释放</button>
                <span className="proc-state">
                  持 {p.holds.length ? p.holds.join('、') : '—'} · 等 {p.waits.length ? p.waits.join('、') : '—'}
                </span>
              </div>
            ))}
          </div>

          <div className="rail-foot">
            <div className="progress">
              <span className="progress-num">
                死锁 <b>{groups.length}</b> 组
                {deadProcs.size > 0 && <span className="progress-sub"> · {deadProcs.size} 进程</span>}
              </span>
            </div>
            <button className="btn btn-ghost btn-xs" id="free-reset" onClick={reset}>全部重置</button>
          </div>
        </div>

        <div className="stage">
          <div className="stage-head">
            <div className="stage-title"><span className="k">FIG.02</span>实时等待图</div>
            <div className="legend">
              <span className="legend-item"><span className="legend-line" />持有</span>
              <span className="legend-item"><span className="legend-line wait" />等待</span>
              <span className="legend-item"><span className="legend-node" />进程</span>
              <span className="legend-item"><span className="legend-node res" />资源</span>
              <span className="legend-item kbd-hint">点节点直接操作</span>
            </div>
          </div>
          <div className="stage-body">
            <canvas id="free-canvas" ref={canvasRef} width="1040" height="460"
              onClick={handleCanvasClick} onMouseMove={handleCanvasMove} />
            {sel && (
              <div id="node-pop" className={'node-pop' + (sel.up ? ' up' : '')}
                style={{ left: sel.x, top: sel.y }}>
                {renderPop()}
              </div>
            )}
          </div>
          <div className="stage-foot">
            <div id="free-status" className="readout">
              {resources.map(r => (
                <div className="readout-row" key={r.id}>
                  <span className="readout-k">{r.id}</span>
                  <span className="readout-v">{r.owner ? '被 ' + r.owner + ' 持有' : '空闲'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="cond-card">
        {/* 实时检测结论：列出每个死锁环和涉及进程数 */}
        <div className="block-title">检测结果</div>
        <p id="free-verdict" className={groups.length ? 'verdict deadlock' : 'verdict'}>
          {groups.length
            ? `检测到 ${groups.length} 个死锁环，${deadProcs.size} 个进程互相等待：` +
              groups.map(g => ringText(g) +
                (g.nodes.length > g.cycle.length ? `（另有 ${g.nodes.length - g.cycle.length} 个进程在同一环网里）` : '')
              ).join('；')
            : '当前无死锁。点画布上的进程节点，直接给它申请资源。'}
        </p>
      </div>
    </div>
  );
}
