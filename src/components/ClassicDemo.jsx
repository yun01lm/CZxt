// SPDX-License-Identifier: Apache-2.0
/**
 * 经典四步演示。
 *
 * 用 A、B 两个进程和 R1、R2 两个资源，按固定脚本重放死锁发生过程。
 * step 是唯一的状态源：0 表示初始，1~4 对应四条申请动作；
 * 每次 step 变化都重新 replay 一遍，保证任意跳步都能得到一致状态。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildWaitGraph, findCycles } from '../domain/deadlock';
import { CLASSIC_ACTIONS, COND_STEPS, CONDITIONS, createClassicProcesses, createClassicResources } from '../domain/presets';
import { drawClassic } from '../rendering/canvas';
import useDprTick from './useDprTick';

// 每一步的旁白；step 到 4 后一直显示最后一条。
const STEP_HINTS = [
  '点 ① 步开始，或者直接按播放。A 会先拿走 R1 —— 这叫"占有"。',
  'A 已持有 R1。让 B 拿走 R2，双方各占一个资源。',
  'R2 在 B 手里，A 只能等。拿着自己的不放、还去要别人的 ——"请求和保持"。',
  '两个进程都在等对方手里的资源，循环等待闭合成环 —— 四个条件齐了。',
  '死锁已发生。可以倒回去重放，或去"检测与恢复"看怎么救。',
];

// 三档自动播放速度：标签用于 UI，ms 是每一步的间隔。
const SPEEDS = [
  { label: '0.5×', ms: 1500 },
  { label: '1×', ms: 950 },
  { label: '2×', ms: 500 },
];

const TOTAL = CLASSIC_ACTIONS.length;

/**
 * 从初始状态重放到第 steps 步。
 *
 * 不保存中间状态，而是每次从头执行前 steps 条动作：
 * 这样点进度条任意位置、按左右键，都不会出现状态漂移。
 *
 * @param {number} steps 0 ~ TOTAL
 * @returns {{processes:object[], resources:object[], deadlocked:boolean, lastDesc:string}}
 */
function replay(steps) {
  const processes = createClassicProcesses();
  const resources = createClassicResources();
  let lastDesc = '';
  for (let i = 0; i < steps && i < TOTAL; i++) {
    const a = CLASSIC_ACTIONS[i];
    const res = resources.find(r => r.id === a.r);
    const proc = processes.find(p => p.id === a.p);
    if (!res || !proc) continue;
    if (res.owner === null) {
      res.owner = a.p;
      proc.holds = a.r;
    } else {
      proc.waits = a.r;
    }
    lastDesc = a.desc;
  }
  const deadlocked = steps > 0 && findCycles(buildWaitGraph(processes, resources)).length > 0;
  return { processes, resources, deadlocked, lastDesc };
}

/** 播放控制条用的小图标；name 决定 SVG 路径。 */
function TransportIcon({ name }) {
  if (name === 'pause') {
    return (
      <svg width="13" height="13" viewBox="0 0 18 16" aria-hidden="true">
        <path d="M6.5 3.2v9.6M11.5 3.2v9.6" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      </svg>
    );
  }
  const d = {
    start: 'M5.5 3v10M13.5 2.6 6.6 8l6.9 5.4z',
    prev: 'M13.4 2.6 6.5 8l6.9 5.4z',
    play: 'M6 2.6 14.4 8 6 13.4z',
    next: 'M4.6 2.6 11.5 8 4.6 13.4zM14 2.8v10.4',
  }[name];
  return (
    <svg width="13" height="13" viewBox="0 0 18 16" aria-hidden="true">
      <path d={d} fill="currentColor" />
    </svg>
  );
}

export default function ClassicDemo({ active }) {
  // step 是唯一状态源；playing / speed 只控制自动推进，不参与状态计算。
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const canvasRef = useRef(null);
  const dprTick = useDprTick();

  // 每次 step 变化都从初始状态重放，避免维护中间状态。
  const scene = useMemo(() => replay(step), [step]);
  const { processes, resources, deadlocked, lastDesc } = scene;

  // 重绘依赖：节点/资源引用、死锁状态，以及 DPR 变化。
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) drawClassic(ctx, processes, resources, deadlocked);
  }, [processes, resources, deadlocked, dprTick]);

  // 切换到其他模块时停止播放，避免后台定时器继续跑。
  useEffect(() => {
    if (!active) setPlaying(false);
  }, [active]);

  // 自动播放：每次只推进一步，到末尾自动暂停。
  useEffect(() => {
    if (!playing || !active) return;
    if (step >= TOTAL) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setStep(v => Math.min(TOTAL, v + 1)), SPEEDS[speed].ms);
    return () => clearTimeout(t);
  }, [playing, active, step, speed]);

  // 键盘快捷键：空格播放/暂停，左右方向键单步。
  // 输入框/下拉框获得焦点时不拦截，避免影响正常输入。
  useEffect(() => {
    if (!active) return;
    const onKey = e => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === ' ') {
        e.preventDefault();
        if (step >= TOTAL) { setStep(0); setPlaying(true); }
        else setPlaying(p => !p);
      } else if (e.key === 'ArrowRight') {
        setPlaying(false);
        setStep(v => Math.min(TOTAL, v + 1));
      } else if (e.key === 'ArrowLeft') {
        setPlaying(false);
        setStep(v => Math.max(0, v - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, step]);

  // 当前步骤点亮哪些必要条件；step=0 时全部不亮。
  const lit = step === 0 ? [] : COND_STEPS[step - 1] || [];

  // 播放按钮：已在末尾时从头开始，否则切换播放/暂停。
  function togglePlay() {
    if (step >= TOTAL) {
      setStep(0);
      setPlaying(true);
      return;
    }
    setPlaying(p => !p);
  }

  // 跳到指定步骤，并停止自动播放。
  function go(v) {
    setPlaying(false);
    setStep(Math.max(0, Math.min(TOTAL, v)));
  }

  return (
    <div id="classic-mode" className={'mode-panel' + (active ? ' active' : '')}>
      {/* 左侧：操作序列 + 旁白 + 进度；右侧：资源分配画布 + 播放控制 */}
      <div className="workspace">
        <div className="rail">
          <div className="rail-title"><span>操作序列</span><span>4 步</span></div>

          <ol className="stepper" id="classic-controls">
            {CLASSIC_ACTIONS.map((a, i) => {
              const state = i < step ? 'done' : i === step ? 'current' : 'todo';
              return (
                <li key={i} className={'step-item ' + state}>
                  <button className="step-body" onClick={() => go(i + 1)}>
                    <span className="step-dot">{i < step ? '✓' : ''}</span>
                    <span className="step-text">{a.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className={'hint-box' + (deadlocked ? ' danger' : '')} id="classic-hint">
            <span className="hint-label">旁白</span>
            {STEP_HINTS[Math.min(step, 4)]}
          </div>

          <div className="rail-foot">
            <div className="progress">
              <div className="progress-seg">
                {[0, 1, 2, 3].map(i => <i key={i} className={i < step ? 'on' : ''} />)}
              </div>
              <span className="progress-num"><b>{step}</b> / 4</span>
            </div>
            <button className="btn btn-ghost btn-xs" id="classic-reset" onClick={() => go(0)}>重置</button>
          </div>
        </div>

        <div className="stage">
          <div className="stage-head">
            <div className="stage-title"><span className="k">FIG.01</span>资源分配图</div>
            <div className="legend">
              <span className="legend-item"><span className="legend-line" />持有</span>
              <span className="legend-item"><span className="legend-line wait" />等待</span>
              <span className="legend-item kbd-hint"><kbd>空格</kbd>播放 <kbd>←</kbd><kbd>→</kbd>单步</span>
            </div>
          </div>
          <div className="stage-body">
            <canvas id="classic-canvas" ref={canvasRef} width="1040" height="400" />
          </div>
          <div className="stage-foot">
            <div id="classic-status" className="readout">
              {processes.map(p => (
                <div className="readout-row" key={p.id}>
                  <span className="readout-k">进程 {p.id}</span>
                  <span className="readout-v">持有 {p.holds || '—'} · 等待 {p.waits || '—'}</span>
                </div>
              ))}
              {deadlocked && (
                <div className="readout-row is-danger">
                  <span className="readout-k">状态</span>
                  <span className="readout-v">系统已死锁</span>
                </div>
              )}
            </div>
          </div>

          <div className="transport" id="classic-transport">
            <div className="tp-left">
              <button className="tp-btn" onClick={() => go(0)} disabled={step === 0}
                aria-label="回到开头" title="回到开头"><TransportIcon name="start" /></button>
              <button className="tp-btn" onClick={() => go(step - 1)} disabled={step === 0}
                aria-label="上一步" title="上一步（←）"><TransportIcon name="prev" /></button>
              <button className={'tp-btn tp-play' + (playing ? ' is-on' : '')} onClick={togglePlay}
                aria-label={playing ? '暂停' : '播放'} title="播放 / 暂停（空格）">
                <TransportIcon name={playing ? 'pause' : 'play'} />
              </button>
              <button className="tp-btn" onClick={() => go(step + 1)} disabled={step === TOTAL}
                aria-label="下一步" title="下一步（→）"><TransportIcon name="next" /></button>
            </div>

            <div className="tp-track" id="classic-track">
              {Array.from({ length: TOTAL + 1 }, (_, i) => (
                <button key={i} className={'tp-tick' + (i <= step ? ' on' : '') + (i === step ? ' cur' : '')}
                  onClick={() => go(i)} aria-label={'跳到第 ' + i + ' 步'} />
              ))}
            </div>

            <div className="tp-right">
              <span className="tp-label">{step} / {TOTAL}</span>
              <div className="tp-speed">
                {SPEEDS.map((sp, i) => (
                  <button key={sp.label} className={'tp-sp' + (i === speed ? ' on' : '')}
                    onClick={() => setSpeed(i)}>{sp.label}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="cond-card">
        {/* 四个必要条件随步骤点亮；死锁时全部变红 */}
        <div className="block-title">四个必要条件 <span className="hint">随步骤点亮</span></div>
        <ol className="cond-list">
          {CONDITIONS.map((text, i) => {
            const n = i + 1;
            const cls = deadlocked && lit.includes(n) ? 'cond-item all-lit'
              : lit.includes(n) ? 'cond-item lit' : 'cond-item';
            return <li key={n} id={'cond-' + n} className={cls}>{text}</li>;
          })}
        </ol>
        <p id="classic-verdict" className={deadlocked ? 'verdict deadlock' : 'verdict'}>
          {deadlocked
            ? '死锁发生：A 占着 R1 等 R2，B 占着 R2 等 R1，循环等待闭环，两个进程永远卡住。'
            : step > 0 ? lastDesc : '点播放或任意一步，一步步走到死锁。'}
        </p>
      </div>
    </div>
  );
}
