// SPDX-License-Identifier: Apache-2.0
/**
 * 课程实验闯关与在线算法验收中心（紧扣 proj54：面向操作系统课程的操作系统竞赛和实验）。
 *
 * 两部分闭环：
 *  1. 6 项梯度交互实验任务：实时读取自由配置、检测恢复与银行家状态自动判题，记录历史通关进度；
 *  2. 浏览器端一键算法验收套件：运行核心算法断言（单/多实例、银行家 Trace、多维恢复）并展示耗时。
 */
import { useEffect, useMemo, useState } from 'react';
import { evaluateAllChallenges, runBuiltInAlgorithmAudit } from '../../domain/challenges';
import { FREE_PRESETS } from '../../domain/presets';
import Icon from '../../components/Icon';

export default function LabChallenges({
  active,
  notify,
  freeProcesses,
  freeResources,
  recoveryEvents,
  bankerSnapshot,
  onNavigate,
  onLoadFreeState,
}) {
  // 记录本次会话中已经达成过的关卡（防止完成一关后切去做下一关时前一关掉星）
  const [unlockedIds, setUnlockedIds] = useState(() => new Set());
  const [audit, setAudit] = useState(null);

  const liveEval = useMemo(
    () => evaluateAllChallenges({ freeProcesses, freeResources, recoveryEvents, bankerSnapshot }),
    [freeProcesses, freeResources, recoveryEvents, bankerSnapshot],
  );

  useEffect(() => {
    const newlyPassed = liveEval.items.filter(x => x.passed).map(x => x.id);
    if (!newlyPassed.length) return;
    setUnlockedIds(prev => {
      if (newlyPassed.every(id => prev.has(id))) return prev;
      const next = new Set(prev);
      newlyPassed.forEach(id => next.add(id));
      return next;
    });
  }, [liveEval]);

  const mergedItems = useMemo(() => liveEval.items.map(item => ({
    ...item,
    achieved: item.passed || unlockedIds.has(item.id),
  })), [liveEval, unlockedIds]);

  const totalScore = mergedItems.reduce((s, x) => s + (x.achieved ? x.points : 0), 0);
  const achievedCount = mergedItems.filter(x => x.achieved).length;
  const pct = Math.round((totalScore / liveEval.totalPoints) * 100);

  function handleRunAudit() {
    const res = runBuiltInAlgorithmAudit();
    setAudit(res);
    notify?.(`核心算法验收完成：${res.passed}/${res.total} 通过（${res.totalMs}ms）`, res.passed === res.total ? 'ok' : 'error');
  }

  function loadDemoForChallenge(id) {
    const map = {
      'ch-scc-boundary': 'hanging_waiter',
      'ch-multi-cycle-safe': 'multi_cycle_safe',
      'ch-multi-deadlock': 'multi_deadlock',
      'ch-recovery-verified': 'two_groups_pcb',
    };
    const preset = FREE_PRESETS.find(p => p.id === map[id]);
    if (preset) {
      const data = preset.create();
      onLoadFreeState?.(data.processes, data.resources);
    }
    onNavigate?.(id === 'ch-banker-unsafe' ? 'banker' : id === 'ch-recovery-verified' ? 'detect' : 'free');
  }

  return (
    <div id="lab-mode" className={'mode-panel' + (active ? ' active' : '')}>
      {/* 总分进度卡 */}
      <div className="lab-summary-card" id="lab-summary">
        <div className="lab-summary-main">
          <div className="lab-score-num">
            <b>{totalScore}</b>
            <span>/ {liveEval.totalPoints} 分</span>
          </div>
          <div className="lab-score-meta">
            <h3>课程交互实验进度 · 已通过 {achievedCount} / {mergedItems.length} 关</h3>
            <p>所有关卡均直接读取「自由配置 / 检测恢复 / 银行家算法」实时状态自动判题，达成即永久记录本次会话得分。</p>
          </div>
        </div>
        <div className="lab-summary-right">
          <div className="lab-bar"><i style={{ width: `${pct}%` }} /></div>
          <div className="lab-summary-btns">
            <button type="button" className="btn btn-primary btn-sm" id="lab-run-audit" onClick={handleRunAudit}>
              <Icon name="sparkles" size={13} />一键运行算法验收
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setUnlockedIds(new Set())}>
              重置通关记录
            </button>
          </div>
        </div>
      </div>

      {/* 6 项梯度实验卡片 */}
      <div className="challenge-grid" id="lab-challenges">
        {mergedItems.map(item => (
          <article key={item.id} className={'challenge-card' + (item.achieved ? ' is-done' : '')}>
            <div className="ch-head">
              <span className="ch-level">{item.level} · {item.points} 分</span>
              <span className={'badge-mini ' + (item.passed ? 'ok' : item.achieved ? 'accent' : '')}>
                {item.passed ? '实时满足' : item.achieved ? '已通关' : '待完成'}
              </span>
            </div>
            <h3 className="ch-title">{item.title}</h3>
            <p className="ch-goal">{item.goal}</p>
            <p className="ch-hint">提示：{item.hint}</p>
            <div className={'ch-feedback' + (item.passed ? ' ok' : '')}>{item.detail}</div>
            <div className="ch-foot">
              <button type="button" className="btn btn-soft btn-xs" onClick={() => onNavigate?.(item.targetStage)}>
                前往操作 →
              </button>
              {['ch-scc-boundary', 'ch-multi-cycle-safe', 'ch-multi-deadlock', 'ch-recovery-verified'].includes(item.id) && (
                <button type="button" className="btn btn-ghost btn-xs" onClick={() => loadDemoForChallenge(item.id)}>
                  载入参考拓扑
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {/* 浏览器端算法自动验收报告 */}
      <div className="note-card audit-card" id="lab-audit-panel">
        <div className="trace-head">
          <div>
            <h3 style={{ marginBottom: 2 }}>核心算法在线自动验收报告</h3>
            <p className="trace-sub">
              浏览器内即时校验等待图 Tarjan SCC、多实例 RAG 化简、银行家 Trace 与多维恢复引擎；命令行完整学生填空测例请运行 <code>node labs/run-tests.mjs</code>（29 项）。
            </p>
          </div>
          <button type="button" className="btn btn-soft btn-sm" onClick={handleRunAudit}>
            {audit ? '重新验收' : '立即运行'}
          </button>
        </div>

        {audit ? (
          <>
            <div className={'verdict' + (audit.passed === audit.total ? '' : ' deadlock')} style={{ marginTop: 10 }}>
              验收完成：<b>{audit.passed} / {audit.total}</b> 项核心算法测例全部通过，总耗时 <b>{audit.totalMs} ms</b>。
            </div>
            <div className="table-scroll" style={{ marginTop: 12 }}>
              <table className="cmp-table">
                <thead>
                  <tr>
                    <th>模块</th>
                    <th>测例</th>
                    <th>结果</th>
                    <th>耗时</th>
                    <th>诊断信息</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.cases.map((c, idx) => (
                    <tr key={idx}>
                      <td><b>{c.group}</b></td>
                      <td>{c.name}</td>
                      <td>
                        <span className={'badge-mini ' + (c.passed ? 'ok' : 'danger')}>
                          {c.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </td>
                      <td className="mono-cell">{c.ms} ms</td>
                      <td className="mono-cell">{c.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="card-foot" style={{ marginTop: 8 }}>
            点击「立即运行」或上方「一键运行算法验收」，在当前页面生成核心算法验证报告。
          </p>
        )}
      </div>
    </div>
  );
}
