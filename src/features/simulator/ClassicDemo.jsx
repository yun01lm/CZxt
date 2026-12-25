// SPDX-License-Identifier: Apache-2.0
/**
 * 经典演示与死锁预防对照。
 *
 * 默认加载「经典死锁（无预防）」A/B 互抢 R1/R2 四步演示（100% 兼容原有交互与测试）；
 * 同时支持一键切换 4 种进阶教学场景：
 *  - 预防：资源有序分配（破坏循环等待）
 *  - 预防：一次性静态申请（破坏请求和保持）
 *  - 哲学家就餐 · 死锁版（5×5 环形对称死锁）
 *  - 哲学家就餐 · 破环预防版（P4 反向按编号先拿 C0，打破环路）
 *
 * step 是唯一状态源，每次变化从初始态确定性重放（replay），确保任意跳步零漂移。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildWaitGraph, findCycles } from '../../domain/deadlock';
import { CLASSIC_SCENARIOS, CONDITIONS } from '../../domain/presets';
import { drawClassic, exportCanvasPng } from '../../rendering/canvas';
import useDprTick from '../../hooks/useDprTick';
import Icon from '../../components/Icon';

const SPEEDS = [
  { label: '0.5×', ms: 1500 },
  { label: '1×', ms: 950 },
  { label: '2×', ms: 500 },
];

/**
 * 确定性重放场景脚本的前 steps 条动作。
 */
function replayScenario(scenario, steps) {
  const processes = scenario.createProcesses().map(p => ({ ...p, holds: [...p.holds], waits: [...p.waits] }));
  const resources = scenario.createResources().map(r => ({ ...r }));
  let lastDesc = '';

  const procBy = id => processes.find(p => p.id === id);
  const resBy = id => resources.find(r => r.id === id);

  function acquireOne(pid, rid) {
    const p = procBy(pid);
    const r = resBy(rid);
    if (!p || !r) return;
    if (r.owner === null) {
      r.owner = pid;
      if (!p.holds.includes(rid)) p.holds.push(rid);
      p.waits = p.waits.filter(x => x !== rid);
    } else if (r.owner !== pid && !p.waits.includes(rid)) {
      p.waits.push(rid);
    }
  }

  function releaseAll(pid) {
    const p = procBy(pid);
    if (!p) return;
    const held = [...p.holds];
    p.holds = [];
    p.waits = [];
    held.forEach(rid => {
      const r = resBy(rid);
      if (!r || r.owner !== pid) return;
      r.owner = null;
      // 单资源释放时，若有等待者且非原子多资源场景，自动唤醒首个等待者
      const waiter = processes.find(op => op.id !== pid && op.waits.includes(rid));
      if (waiter && scenario.id !== 'atomic') {
        r.owner = waiter.id;
        if (!waiter.holds.includes(rid)) waiter.holds.push(rid);
        waiter.waits = waiter.waits.filter(x => x !== rid);
      }
    });
  }

  const total = scenario.actions.length;
  for (let i = 0; i < steps && i < total; i++) {
    const a = scenario.actions[i];
    if (a.op === 'acquire') {
      acquireOne(a.p, a.r);
    } else if (a.op === 'batch_acquire') {
      (a.pairs || []).forEach(([pid, rid]) => acquireOne(pid, rid));
    } else if (a.op === 'acquire_all') {
      const p = procBy(a.p);
      const rs = (a.rs || []).map(resBy).filter(Boolean);
      if (p && rs.length > 0) {
        const allFree = rs.every(r => r.owner === null || r.owner === a.p);
        if (allFree) {
          rs.forEach(r => {
            r.owner = a.p;
            if (!p.holds.includes(r.id)) p.holds.push(r.id);
          });
          p.waits = [];
        } else {
          // 一次性静态申请失败：不占任何资源，仅登记对被占资源的等待
          rs.forEach(r => {
            if (r.owner && r.owner !== a.p && !p.waits.includes(r.id)) {
              p.waits.push(r.id);
            }
          });
        }
      }
    } else if (a.op === 'release_all') {
      releaseAll(a.p);
    }
    lastDesc = a.desc;
  }

  const deadlocked = steps > 0 && findCycles(buildWaitGraph(processes, resources)).length > 0;
  const prevented = Boolean(scenario.brokenCondition && steps >= total && !deadlocked);
  return { processes, resources, deadlocked, prevented, lastDesc };
}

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

export default function ClassicDemo({ active, theme = 'light', notify, onGoStage }) {
  const [scenarioId, setScenarioId] = useState('classic');
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [liveFlow, setLiveFlow] = useState(false);
  const canvasRef = useRef(null);
  const dprTick = useDprTick();

  const scenario = useMemo(
    () => CLASSIC_SCENARIOS.find(s => s.id === scenarioId) || CLASSIC_SCENARIOS[0],
    [scenarioId],
  );
  const total = scenario.actions.length;

  const scene = useMemo(() => replayScenario(scenario, step), [scenario, step]);
  const { processes, resources, deadlocked, prevented, lastDesc } = scene;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      drawClassic(ctx, processes, resources, deadlocked, {
        layout: scenario.layout,
        prevented,
        liveFlow: liveFlow && active,
        theme,
      });
    }
  }, [processes, resources, deadlocked, prevented, scenario.layout, liveFlow, active, theme, dprTick]);

  useEffect(() => {
    if (!active) setPlaying(false);
  }, [active]);

  useEffect(() => {
    if (!playing || !active) return;
    if (step >= total) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setStep(v => Math.min(total, v + 1)), SPEEDS[speed].ms);
    return () => clearTimeout(t);
  }, [playing, active, step, speed, total]);

  useEffect(() => {
    if (!active) return;
    const onKey = e => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === ' ') {
        e.preventDefault();
        if (step >= total) { setStep(0); setPlaying(true); }
        else setPlaying(p => !p);
      } else if (e.key === 'ArrowRight') {
        setPlaying(false);
        setStep(v => Math.min(total, v + 1));
      } else if (e.key === 'ArrowLeft') {
        setPlaying(false);
        setStep(v => Math.max(0, v - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, step, total]);

  const lit = step === 0 ? [] : scenario.condSteps[step - 1] || [];

  function switchScenario(id) {
    setScenarioId(id);
    setPlaying(false);
    setStep(0);
  }

  function togglePlay() {
    if (step >= total) {
      setStep(0);
      setPlaying(true);
      return;
    }
    setPlaying(p => !p);
  }

  function go(v) {
    setPlaying(false);
    setStep(Math.max(0, Math.min(total, v)));
  }

  return (
    <div id="classic-mode" className={'mode-panel' + (active ? ' active' : '')}>
      {/* 场景与预防对照切换条 */}
      <div className="scenario-bar" id="classic-scenarios" role="tablist" aria-label="演示与预防场景">
        {CLASSIC_SCENARIOS.map(sc => (
          <button
            key={sc.id}
            type="button"
            role="tab"
            aria-selected={sc.id === scenario.id}
            className={'scenario-pill' + (sc.id === scenario.id ? ' active' : '') + (sc.brokenCondition ? ' is-prevent' : '')}
            onClick={() => switchScenario(sc.id)}
          >
            <span className="sp-name">{sc.name}</span>
            <span className="sp-tag">{sc.tag}</span>
          </button>
        ))}
      </div>

      <div className="workspace">
        <div className="rail">
          <div className="rail-title">
            <span>操作序列</span>
            <span>{total} 步 · {scenario.tag}</span>
          </div>

          <ol className="stepper" id="classic-controls">
            {scenario.actions.map((a, i) => {
              const state = i < step ? 'done' : i === step ? 'current' : 'todo';
              return (
                <li key={scenario.id + i} className={'step-item ' + state}>
                  <button className="step-body" onClick={() => go(i + 1)}>
                    <span className="step-dot">{i < step ? '✓' : ''}</span>
                    <span className="step-text">{a.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className={'hint-box' + (deadlocked ? ' danger' : prevented ? ' ok' : '')} id="classic-hint">
            <span className="hint-label">旁白</span>
            {scenario.hints[Math.min(step, scenario.hints.length - 1)]}
          </div>

          <div className="rail-foot">
            <div className="progress">
              <div className="progress-seg">
                {Array.from({ length: total }, (_, i) => (
                  <i key={i} className={i < step ? (prevented ? 'ok' : 'on') : ''} />
                ))}
              </div>
              <span className="progress-num"><b>{step}</b> / {total}</span>
            </div>
            <div className="rail-foot-btns">
              {step === 0 && !playing && (
                <button className="btn btn-primary btn-xs" id="classic-quick-start" onClick={togglePlay}>
                  开始演示
                </button>
              )}
              <button className="btn btn-ghost btn-xs" id="classic-reset" onClick={() => go(0)}>重置</button>
            </div>
          </div>
        </div>

        <div className="stage">
          <div className="stage-head">
            <div className="stage-title">
              <span className="k">FIG.01</span>
              {scenario.layout === 'ring' ? '哲学家就餐 · 环形资源图' : '资源分配图'}
            </div>
            <div className="legend">
              <span className="legend-item"><span className="legend-line" />持有</span>
              <span className="legend-item"><span className="legend-line wait" />等待</span>
              <span className="legend-item kbd-hint"><kbd>空格</kbd>播放 <kbd>←</kbd><kbd>→</kbd>单步</span>
              <button
                type="button"
                className={'stage-pill-btn' + (liveFlow ? ' is-live' : '')}
                id="classic-live-toggle"
                onClick={() => setLiveFlow(v => !v)}
                title="切换边流光彗星与落点涟漪动效"
              >
                <i />{liveFlow ? '动态流 Live' : '静止 Still'}
              </button>
              <button
                type="button"
                className="stage-pill-btn"
                onClick={() => {
                  if (exportCanvasPng(canvasRef.current, `deadlock-lab-${scenario.id}.png`)) {
                    notify?.('已导出当前画布高清 PNG', 'ok');
                  }
                }}
                title="导出当前画布为高清 PNG"
              >
                <Icon name="image" size={12} />导出 PNG
              </button>
            </div>
          </div>

          <div className="stage-body">
            <canvas id="classic-canvas" ref={canvasRef} width="1040" height="400" />
          </div>

          <div className="stage-foot">
            <div id="classic-status" className="readout">
              {processes.map(p => (
                <div className="readout-row" key={p.id}>
                  <span className="readout-k">{scenario.layout === 'ring' ? p.id : '进程 ' + p.id}</span>
                  <span className="readout-v">
                    持有 {p.holds.length ? p.holds.join('、') : '—'} · 等待 {p.waits.length ? p.waits.join('、') : '—'}
                  </span>
                </div>
              ))}
              {deadlocked && (
                <div className="readout-row is-danger">
                  <span className="readout-k">状态</span>
                  <span className="readout-v">系统已死锁</span>
                </div>
              )}
              {prevented && (
                <div className="readout-row is-ok">
                  <span className="readout-k">状态</span>
                  <span className="readout-v">预防生效 · 无死锁</span>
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
              <button className="tp-btn" onClick={() => go(step + 1)} disabled={step === total}
                aria-label="下一步" title="下一步（→）"><TransportIcon name="next" /></button>
            </div>

            <div className="tp-track" id="classic-track">
              {Array.from({ length: total + 1 }, (_, i) => (
                <button key={i} className={'tp-tick' + (i <= step ? ' on' : '') + (i === step ? ' cur' : '')}
                  onClick={() => go(i)} aria-label={'跳到第 ' + i + ' 步'} />
              ))}
            </div>

            <div className="tp-right">
              <span className="tp-label">{step} / {total}</span>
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
        <div className="block-title">
          四个必要条件
          <span className="hint">
            {scenario.brokenCondition
              ? `当前预防策略刻意打破第 ${scenario.brokenCondition} 项条件`
              : '随步骤点亮'}
          </span>
        </div>
        <ol className="cond-list">
          {CONDITIONS.map((text, i) => {
            const n = i + 1;
            const isBroken = scenario.brokenCondition === n;
            const cls = isBroken
              ? 'cond-item broken'
              : deadlocked && lit.includes(n)
                ? 'cond-item all-lit'
                : lit.includes(n)
                  ? 'cond-item lit'
                  : 'cond-item';
            return (
              <li key={n} id={'cond-' + n} className={cls}>
                <span>
                  {text}
                  {isBroken && <em className="cond-tag">已被预防打破</em>}
                </span>
              </li>
            );
          })}
        </ol>
        <div className="verdict-row">
          <p id="classic-verdict" className={deadlocked ? 'verdict deadlock' : 'verdict'}>
            {deadlocked || prevented
              ? scenario.finalVerdict
              : step > 0
                ? lastDesc
                : scenario.summary}
          </p>
          {(deadlocked || prevented) && onGoStage && (
            <button
              type="button"
              className="btn btn-soft btn-sm verdict-cta"
              onClick={() => onGoStage('free')}
            >
              下一步：自由配置 <Icon name="arrowRight" size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
