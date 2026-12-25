// SPDX-License-Identifier: Apache-2.0
/**
 * 银行家算法面板（矩阵编辑 + 教学案例库 + 安全性检查逐步推演 Trace + 全部安全通道）。
 *
 * 支持 n × m 矩阵实时编辑，发出请求后执行「Need / Available 校验 → 试分配 → 安全性检查 → 提交/回滚」，
 * 并将真实的逐步推演轨迹（每轮 Work 变化、通过/跳过进程与阻塞缺口）可视化展示并联动伪代码。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { allSafeSequences, computeNeed, safetyCheck, validateBankerMatrix } from '../../domain/banker';
import { BANKER_PRESETS, makeBankerData } from '../../domain/presets';
import PseudoCode from '../../components/PseudoCode';

const PSEUDO = [
  { code: 'Request ← 请求向量' },
  { code: 'if Request > Need[i]      → ERROR' },
  { code: 'if Request > Available    → WAIT' },
  { code: '试分配   Alloc[i] += Request' },
  { code: '         Avail    −= Request' },
  { code: 'Work ← Avail;   Finish ← [false]' },
  { code: 'while ∃ i: ¬Finish[i] ∧ Need[i] ≤ Work' },
  { code: '    Work += Alloc[i]' },
  { code: '    Finish[i] ← true;  Seq.push(i)' },
  { code: 'if ∀ Finish[i]  → COMMIT    （批准）' },
  { code: 'else            → ROLLBACK  （拒绝）' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PATH_VISIBLE = 5;

const CN_DIGITS = '一二三四五六七八九';
function cnNumber(k) {
  if (k <= 9) return CN_DIGITS[k - 1];
  if (k < 20) return '十' + (k % 10 ? CN_DIGITS[k % 10 - 1] : '');
  const tens = Math.floor(k / 10);
  const ones = k % 10;
  if (tens > 9) return String(k);
  return CN_DIGITS[tens - 1] + '十' + (ones ? CN_DIGITS[ones - 1] : '');
}

const clampInt = (v, lo, hi, dflt) => {
  const num = Number.parseInt(v, 10);
  if (!Number.isFinite(num)) return dflt;
  return Math.min(hi, Math.max(lo, num));
};

function FlashCell({ value }) {
  const prev = useRef(value);
  const [dir, setDir] = useState('');
  useEffect(() => {
    if (prev.current === value) return;
    setDir(value > prev.current ? 'up' : 'down');
    prev.current = value;
    const t = setTimeout(() => setDir(''), 760);
    /** 一键填入课堂常用演示请求，降低上手门槛。 */
  function fillDemoRequest(procIndex, vec, label) {
    if (procIndex >= activeN) return;
    const padded = Array.from({ length: activeM }, (_, j) => vec[j] ?? 0);
    setReqProc(procIndex);
    setRequest(padded);
    notify?.(`已填入 ${label}，点「发出请求」查看结果`, 'info');
  }

  return () => clearTimeout(t);
  }, [value]);
  return <td className={dir ? 'cell-delta ' + dir : ''}>{value}</td>;
}

function MatrixTable({ data, prefix, rowLabels, colLabels, onChange, containerId, readonly, highlightRow = -1 }) {
  /** 一键填入课堂常用演示请求，降低上手门槛。 */
  function fillDemoRequest(procIndex, vec, label) {
    if (procIndex >= activeN) return;
    const padded = Array.from({ length: activeM }, (_, j) => vec[j] ?? 0);
    setReqProc(procIndex);
    setRequest(padded);
    notify?.(`已填入 ${label}，点「发出请求」查看结果`, 'info');
  }

  return (
    <div className={'matrix' + (readonly ? ' is-readonly' : '')} id={containerId}>
      <table>
        <thead>
          <tr><th></th>{colLabels.map((c, j) => <th key={j}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr key={i} className={highlightRow === i ? 'is-trace-row' : ''}>
              <th>{rowLabels[i]}</th>
              {row.map((v, j) => (
                readonly ? <FlashCell key={j} value={v} /> : (
                  <td key={j}>
                    <input type="number" min="0" max="999" value={v}
                      onChange={e => onChange(prefix, i, j, Math.min(999, Math.max(0, parseInt(e.target.value) || 0)))} />
                  </td>
                )
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function BankerAlgorithm({ active, notify, onSnapshotChange }) {
  const initial = makeBankerData(3, 3);
  const [n, setN] = useState(3);
  const [m, setM] = useState(3);
  const [max, setMax] = useState(initial.max);
  const [allocation, setAllocation] = useState(initial.allocation);
  const [available, setAvailable] = useState(initial.available);
  const [request, setRequest] = useState(Array(3).fill(0));
  const [reqProc, setReqProc] = useState(0);
  const [result, setResult] = useState('表格已生成，填数字后发请求。');
  const [resultKind, setResultKind] = useState('');
  const [sequence, setSequence] = useState([]);
  const [pc, setPc] = useState({ lines: [], tone: '' });
  const [showAllPaths, setShowAllPaths] = useState(false);

  // 逐步推演轨迹状态：支持发请求后实时生成，也支持随时对当前系统一键推演
  const [lastAudit, setLastAudit] = useState(() => {
    const chk = safetyCheck(initial.max, initial.allocation, initial.available, 3, 3);
    return { label: '初始状态安全性推演', ...chk };
  });
  const [traceCursor, setTraceCursor] = useState(-1); // -1 表示查看全部步骤

  const runRef = useRef(0);

  // 实际矩阵维度始终以当前数据为准，避免修改 n/m 输入框但未点「生成」时表头与数据错位
  const activeN = max.length;
  const activeM = available.length;
  const pLabels = Array.from({ length: activeN }, (_, i) => 'P' + i);
  const rLabels = Array.from({ length: activeM }, (_, j) => 'R' + j);
  const need = computeNeed(max, allocation, activeN, activeM);

  const validation = useMemo(
    () => validateBankerMatrix(max, allocation, activeN, activeM),
    [max, allocation, activeN, activeM],
  );

  const totalRes = useMemo(
    () => Array.from({ length: activeM }, (_, j) =>
      (Number(available?.[j]) || 0) +
      allocation.reduce((sum, row) => sum + (Number(row?.[j]) || 0), 0)),
    [allocation, available, activeM],
  );

  const paths = useMemo(
    () => allSafeSequences(max, allocation, available, activeN, activeM),
    [max, allocation, available, activeN, activeM],
  );

  // 向上同步当前快照给「实验闯关」实时判题
  useEffect(() => {
    onSnapshotChange?.({ n: activeN, m: activeM, max, allocation, available });
  }, [activeN, activeM, max, allocation, available, onSnapshotChange]);

  const pathShown = showAllPaths ? paths.sequences : paths.sequences.slice(0, PATH_VISIBLE);
  const pathHidden = paths.sequences.length - pathShown.length;

  const activeTraceStep = traceCursor >= 0 && lastAudit?.trace?.[traceCursor]
    ? lastAudit.trace[traceCursor]
    : null;

  async function cue(my, plan) {
    for (const s of plan) {
      if (runRef.current !== my) return;
      setPc({ lines: s.lines, tone: s.tone || '' });
      if (s.ms) await sleep(s.ms);
    }
  }

  function setCell(prefix, i, j, v) {
    if (prefix === 'req') {
      setRequest(request.map((x, cj) => cj === j ? v : x));
      return;
    }
    const nextMax = prefix === 'max' ? max.map((row, ri) => ri === i ? row.map((x, cj) => cj === j ? v : x) : row) : max;
    const nextAlloc = prefix === 'alloc' ? allocation.map((row, ri) => ri === i ? row.map((x, cj) => cj === j ? v : x) : row) : allocation;
    const nextAvail = prefix === 'avail' ? available.map((x, cj) => cj === j ? v : x) : available;
    if (prefix === 'max') setMax(nextMax);
    else if (prefix === 'alloc') setAllocation(nextAlloc);
    else if (prefix === 'avail') setAvailable(nextAvail);

    // 直接修改矩阵时自动同步刷新逐步推演轨迹，避免推演表与上方安全通道结论不一致
    const chk = safetyCheck(nextMax, nextAlloc, nextAvail, nextMax.length, nextAvail.length);
    setLastAudit({ label: '矩阵修改后实时推演', ...chk });
    setTraceCursor(-1);
  }

  function applyData(d, label = '表格已生成，填数字后发请求。') {
    setN(d.n);
    setM(d.m);
    setMax(d.max.map(r => [...r]));
    setAllocation(d.allocation.map(r => [...r]));
    setAvailable([...d.available]);
    setRequest(Array(d.m).fill(0));
    setReqProc(0);
    setResult(label);
    setResultKind('');
    setSequence([]);
    setPc({ lines: [], tone: '' });
    setTraceCursor(-1);
    const chk = safetyCheck(d.max, d.allocation, d.available, d.n, d.m);
    setLastAudit({ label: '当前矩阵基线推演', ...chk });
    runRef.current++;
  }

  function init() {
    const nn = clampInt(n, 1, 5, 3);
    const mm = clampInt(m, 1, 4, 3);
    applyData(makeBankerData(nn, mm));
  }

  function loadPreset(preset) {
    applyData(preset, `已加载案例「${preset.name}」：${preset.desc}`);
  }

  /** 对当前系统立刻跑一次逐步推演（不修改矩阵）。 */
  function traceCurrentState() {
    const chk = safetyCheck(max, allocation, available, activeN, activeM);
    setLastAudit({ label: '当前状态安全性推演', ...chk });
    setTraceCursor(chk.trace.length ? 0 : -1);
    setPc({ lines: [5, 6], tone: '' });
  }

  function stepTrace(nextIdx) {
    const list = lastAudit?.trace || [];
    if (!list.length) return;
    if (nextIdx < 0 || nextIdx >= list.length) {
      setTraceCursor(-1);
      setPc({ lines: [lastAudit.safe ? 9 : 10], tone: lastAudit.safe ? 'good' : 'bad' });
      return;
    }
    setTraceCursor(nextIdx);
    const st = list[nextIdx];
    setPc({
      lines: st.passed ? [6, 7, 8] : [6],
      tone: st.passed ? 'good' : 'bad',
    });
  }

  function doRequest() {
    const my = ++runRef.current;
    const idx = Math.min(Math.max(0, Number(reqProc) || 0), Math.max(0, activeN - 1));
    const req = Array.from({ length: activeM }, (_, j) => Number(request[j]) || 0);

    if (!need[idx]) {
      setResult('请先点「生成」应用新的进程数，再发请求。');
      setResultKind('error');
      setSequence([]);
      return;
    }

    if (!req.every((v, j) => v <= need[idx][j])) {
      setResult('请求被拒：申请量超过 P' + idx + ' 的 Need。');
      setResultKind('error');
      setSequence([]);
      notify?.(`P${idx} 请求超过 Need，已拒绝`, 'error');
      cue(my, [{ lines: [1], tone: 'bad', ms: 900 }, { lines: [1], tone: 'bad', ms: 1200 }]);
      return;
    }

    if (!req.every((v, j) => v <= (Number(available[j]) || 0))) {
      setResult('请求被拒：系统当前没有足够资源。');
      setResultKind('error');
      setSequence([]);
      notify?.(`系统可用资源不足，P${idx} 请求已拒绝`, 'warn');
      cue(my, [{ lines: [2], tone: 'bad', ms: 900 }, { lines: [2], tone: 'bad', ms: 1200 }]);
      return;
    }

    const trialAlloc = allocation.map(r => [...r]);
    const trialAvail = [...available];
    for (let j = 0; j < activeM; j++) {
      trialAlloc[idx][j] = (Number(trialAlloc[idx][j]) || 0) + req[j];
      trialAvail[j] = (Number(trialAvail[j]) || 0) - req[j];
    }
    const check = safetyCheck(max, trialAlloc, trialAvail, activeN, activeM);
    setLastAudit({
      label: `试分配推演：P${idx} 请求 (${req.join(', ')}) → ${check.safe ? '安全批准' : '不安全回滚'}`,
      ...check,
    });
    setTraceCursor(-1);

    if (check.safe) {
      setAllocation(trialAlloc);
      setAvailable(trialAvail);
      setRequest(Array(activeM).fill(0));
      setResult('请求批准，试分配已生效，系统仍处于安全状态。');
      setResultKind('ok');
      setSequence(check.sequence);
      notify?.(`P${idx} 请求已批准，安全序列 ${check.sequence.join('→')}`, 'ok');
    } else {
      setResult('请求被拒（回滚）：试分配后找不到安全序列，若批准可能导致所有进程无法完成。数据已恢复。');
      setResultKind('error');
      setSequence([]);
      notify?.(`P${idx} 请求不安全，已原子回滚`, 'error');
    }

    cue(my, [
      { lines: [0, 1], ms: 210 },
      { lines: [2], ms: 190 },
      { lines: [3, 4, 5], ms: 260 },
      { lines: [6, 7, 8], ms: 420 },
      { lines: [check.safe ? 9 : 10], tone: check.safe ? 'good' : 'bad', ms: 0 },
    ]);
  }

  /** 一键填入课堂常用演示请求，降低上手门槛。 */
  function fillDemoRequest(procIndex, vec, label) {
    if (procIndex >= activeN) return;
    const padded = Array.from({ length: activeM }, (_, j) => vec[j] ?? 0);
    setReqProc(procIndex);
    setRequest(padded);
    notify?.(`已填入 ${label}，点「发出请求」查看结果`, 'info');
  }

  return (
    <section id="banker" className={'panel' + (active ? ' active' : '')}>
      <div className="intro">
        <div className="intro-main">
          <div className="eyebrow"><b>模块 02</b>死锁避免</div>
          <h2>银行家算法</h2>
          <p>完整的 n 进程 × m 资源仿真：支持教材案例一键切换、试分配回滚、安全性逐步推演轨迹与全量安全通道。</p>
        </div>
        <div className="banker-presets" id="banker-presets">
          {BANKER_PRESETS.map(p => (
            <button key={p.id} type="button" className="preset-chip" onClick={() => loadPreset(p)} title={p.desc}>
              <b>{p.name}</b>
            </button>
          ))}
        </div>
      </div>

      {!validation.valid && (
        <div className="matrix-warn" id="banker-warn" role="alert">
          数据一致性警告：检测到 {validation.issues.length} 处 Allocation 大于 Max（如 {validation.issues[0].proc} 的 {validation.issues[0].res}：{validation.issues[0].alloc} &gt; {validation.issues[0].max}），Need 已防御性夹至 0，请核对表格输入。
        </div>
      )}

      <div className="workspace">
        <div className="rail">
          <div className="res-overview" id="banker-overview">
            <div className="res-total-row" id="banker-total">
              <span className="res-cap">系统总资源</span>
              <div className="res-chips">
                {rLabels.map((r, j) => (
                  <span className="res-chip" key={j}>
                    <i>{r}</i><b className="num">{totalRes[j]}</b>
                  </span>
                ))}
              </div>
            </div>

            <div className="res-avail-row">
              <span className="res-cap">当前可用</span>
              <div className="res-inputs" id="avail-inputs">
                {rLabels.map((r, j) => (
                  <label className="avail-cell" key={j}>
                    <i>{r}</i>
                    <input type="number" min="0" max="999" value={available[j] ?? 0}
                      onChange={e => setCell('avail', 0, j, Math.min(999, Math.max(0, parseInt(e.target.value) || 0)))} />
                  </label>
                ))}
              </div>
            </div>

            <div className="scale-row">
              <label className="field field-inline">
                <span>进程</span>
                <input type="number" value={n} min="1" max="5" id="banker-n"
                  onChange={e => setN(e.target.value)}
                  onBlur={() => setN(clampInt(n, 1, 5, 3))} />
              </label>
              <label className="field field-inline">
                <span>资源</span>
                <input type="number" value={m} min="1" max="4" id="banker-m"
                  onChange={e => setM(e.target.value)}
                  onBlur={() => setM(clampInt(m, 1, 4, 3))} />
              </label>
              <button className="btn btn-sm" id="banker-init" onClick={init}>生成</button>
            </div>
          </div>

          <details className="fold-card rail-fold" open>
            <summary>已获得 · Allocation</summary>
            <div className="fold-body fold-body-compact">
              <MatrixTable data={allocation} prefix="alloc" rowLabels={pLabels}
                colLabels={rLabels} onChange={setCell} containerId="alloc-table" />
              <p className="fold-note">各进程当前已占有的资源，可直接改。</p>
            </div>
          </details>

          <details className="fold-card rail-fold">
            <summary>需求 / 已得 · Max / Alloc</summary>
            <div className="fold-body fold-body-compact">
              <div className="matrix slash-matrix" id="max-table">
                <table>
                  <thead>
                    <tr><th></th>{rLabels.map((c, j) => <th key={j}>{c}</th>)}</tr>
                  </thead>
                  <tbody>
                    {max.map((row, i) => (
                      <tr key={i}>
                        <th>{pLabels[i]}</th>
                        {row.map((v, j) => (
                          <td key={j}>
                            <span className="slash-cell">
                              <input type="number" min="0" max="999" value={v}
                                onChange={e => setCell('max', i, j, Math.min(999, Math.max(0, parseInt(e.target.value) || 0)))} />
                              <span className="slash-sep">/</span>
                              <span className="slash-got">{allocation[i]?.[j] ?? 0}</span>
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="fold-note">斜杠左 = 总需求（可改），右 = 已获得；需求 − 已得 = Need。</p>
            </div>
          </details>

          <details className="fold-card rail-fold" open>
            <summary>发送请求 · Request</summary>
            <div className="fold-body fold-body-compact">
              <div className="req-head">
                <span className="block-title-inline">发起进程</span>
                <select id="req-proc" value={reqProc} onChange={e => setReqProc(parseInt(e.target.value))}>
                  {pLabels.map((p, i) => <option key={i} value={i}>{p}</option>)}
                </select>
              </div>
              {activeN >= 3 && activeM >= 3 && (
                <div className="req-quick-row">
                  <button type="button" className="req-quick-chip ok"
                    onClick={() => fillDemoRequest(1, [1, 0, 0], '安全示例 P1(1,0,0)')}>
                    安全示例 P1(1,0,0)
                  </button>
                  <button type="button" className="req-quick-chip err"
                    onClick={() => fillDemoRequest(2, [4, 0, 0], '不安全示例 P2(4,0,0)')}>
                    不安全 P2(4,0,0)
                  </button>
                </div>
              )}
              <MatrixTable data={[request]} prefix="req" rowLabels={['Req']}
                colLabels={rLabels} onChange={setCell} containerId="req-inputs" />
              <button className="btn btn-primary btn-block btn-compact" id="banker-request" onClick={doRequest}>发出请求</button>
            </div>
          </details>
        </div>

        <div className="right-col">
          <div className="stage">
            <div className="stage-head">
              <div className="stage-title"><span className="k">FIG.03</span>安全性检查</div>
              <div className="legend">
                <span className="legend-item">Need = Max − Allocation</span>
              </div>
            </div>
            <div className="stage-body stage-split">
              <div>
                <div className="block-title">Need · 还需要的资源</div>
                <MatrixTable
                  data={need}
                  prefix="need"
                  rowLabels={pLabels}
                  colLabels={rLabels}
                  containerId="need-table"
                  readonly
                  highlightRow={activeTraceStep ? activeTraceStep.procIndex : -1}
                />
                <p className="stage-caption">Need ≤ Work 才能排进安全序列；点下方推演步骤可联动高亮。</p>
              </div>

              <div className="split-aside">
                <div className="aside-head">
                  <span className="block-title-inline">本次判定</span>
                  <span className={'judge-badge' + (resultKind ? ' ' + resultKind : '')}>
                    {resultKind === 'ok' ? '安全 · 已批准' : resultKind === 'error' ? '不安全 · 已拒绝' : '待请求'}
                  </span>
                </div>
                <div id="banker-result" className={'status-box' + (resultKind ? ' result-' + resultKind : '')}>
                  {result}
                </div>
                {sequence.length > 0 && (
                  <div className="seq-chain" style={{ marginTop: 0 }}>
                    <span className="seq-label">本次采纳</span>
                    {sequence.map((p, i) => (
                      <span key={p + i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="seq-chip" style={{ animationDelay: (i * 70) + 'ms' }}>{p}</span>
                        {i < sequence.length - 1 && <span className="seq-arrow">→</span>}
                      </span>
                    ))}
                  </div>
                )}

                <div className="block-title" style={{ marginBottom: 0, marginTop: 4 }}>
                  当前系统 · 全部安全通道
                </div>
                <div id="banker-paths-verdict" className={'path-verdict' + (paths.total > 0 ? ' ok' : ' error')}>
                  {paths.total > 0
                    ? <>共 <b>{paths.total}</b> 条可通行路径 → 符合安全性，<b>不会死锁</b></>
                    : <>找不到可通行路径 → <b>不安全</b>，可能导致死锁</>}
                </div>
                <div className="path-list" id="banker-paths">
                  {pathShown.map((seq, i) => (
                    <div className="path-item" key={i}>
                      <span className="path-idx">第{cnNumber(i + 1)}条</span>
                      <span className="path-seq">
                        {seq.map((p, k) => (
                          <span key={p + k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span className="seq-chip">{p}</span>
                            {k < seq.length - 1 && <span className="seq-arrow">→</span>}
                          </span>
                        ))}
                      </span>
                    </div>
                  ))}
                  {paths.total === 0 && (
                    <div className="path-empty">没有任何一条执行顺序能让所有进程跑完。</div>
                  )}
                  {paths.truncated && (
                    <div className="path-more">共 {paths.total} 条，此处列出前 {paths.sequences.length} 条</div>
                  )}
                </div>
                {paths.sequences.length > PATH_VISIBLE && (
                  <button type="button" className="path-toggle" id="banker-paths-toggle"
                    onClick={() => setShowAllPaths(v => !v)}>
                    {showAllPaths
                      ? `收起，只显示前 ${PATH_VISIBLE} 条`
                      : `展开剩余 ${pathHidden} 条（共 ${paths.total} 条）`}
                  </button>
                )}
                <p className="path-foot">
                  {paths.sequences.length > PATH_VISIBLE && !showAllPaths
                    ? `先显示前 ${PATH_VISIBLE} 条，其余折叠；改动左侧任意数字会立刻重新枚举。`
                    : '改动左侧任意数字，这里会立刻重新枚举。'}
                </p>
              </div>
            </div>
          </div>

          {/* 安全性逐步推演轨迹卡片 */}
          <div className="note-card trace-card" id="banker-trace">
            <div className="trace-head">
              <div>
                <h3 style={{ marginBottom: 2 }}>安全性检查 · 逐步推演轨迹</h3>
                <p className="trace-sub">{lastAudit.label}</p>
              </div>
              <div className="trace-actions">
                <button type="button" className="btn btn-soft btn-xs" id="banker-trace-now" onClick={traceCurrentState}>
                  推演当前状态
                </button>
                <button type="button" className="btn btn-ghost btn-xs"
                  disabled={!lastAudit.trace?.length}
                  onClick={() => stepTrace(traceCursor <= 0 ? 0 : traceCursor - 1)}>
                  上一步
                </button>
                <button type="button" className="btn btn-ghost btn-xs"
                  disabled={!lastAudit.trace?.length}
                  onClick={() => stepTrace(traceCursor < 0 ? 0 : traceCursor + 1)}>
                  下一步
                </button>
                {traceCursor >= 0 && (
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => setTraceCursor(-1)}>
                    看全部
                  </button>
                )}
              </div>
            </div>

            {lastAudit.trace?.length > 0 && (
              <div className="table-scroll">
                <table className="cmp-table trace-table">
                  <thead>
                    <tr>
                      <th>轮/步</th>
                      <th>检查</th>
                      <th>当前 Work</th>
                      <th>Need[i]</th>
                      <th>判定</th>
                      <th>回收后 Work</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastAudit.trace.map((st, idx) => (
                      <tr
                        key={st.step}
                        className={(st.passed ? 'is-pass' : 'is-skip') + (traceCursor === idx ? ' is-cur' : '')}
                        onClick={() => stepTrace(idx)}
                      >
                        <td className="mono-cell">R{st.round}·#{st.step}</td>
                        <td><b>{st.proc}</b></td>
                        <td className="mono-cell">[{st.workBefore.join(', ')}]</td>
                        <td className="mono-cell">[{st.need.join(', ')}]</td>
                        <td>
                          {st.passed
                            ? <span className="badge-mini ok">Need ≤ Work · 完成</span>
                            : <span className="badge-mini warn">
                                跳过（缺 {st.deficit.map(d => `R${d.resIndex}:${d.need}>${d.work}`).join(' ')}）
                              </span>}
                        </td>
                        <td className="mono-cell">
                          {st.passed ? `[${st.workAfter.join(', ')}]` : '不变'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!lastAudit.safe && lastAudit.blocked?.length > 0 && (
              <div className="trace-blocked" id="banker-blocked">
                <b>不安全阻塞诊断：</b>
                {lastAudit.blocked.map(b => (
                  <span key={b.proc} className="blocked-pill">
                    {b.proc} 缺 {b.deficit.map(d => `R${d.resIndex}(需${d.need}>剩${d.work})`).join('、')}
                  </span>
                ))}
              </div>
            )}
          </div>

          <PseudoCode
            id="banker-pseudo"
            title="安全性检查 · 伪代码"
            lines={PSEUDO}
            active={pc.lines}
            tone={pc.tone}
            foot="发请求或点推演步联动高亮"
            foldable
          />

          <details className="fold-card">
            <summary>演示提示与原理</summary>
            <div className="fold-body">
              <h3>怎么演示</h3>
              <ul>
                <li>选 <b>P1</b>，Req 填 <b>1 0 0</b> → 批准，推演表依次完成 P1 → P2 → P0。</li>
                <li>选 <b>P2</b>，Req 填 <b>4 0 0</b> → 推演表在 Work=[0,4,4] 卡死，阻塞诊断指出 R0 缺口，拒绝并回滚。</li>
                <li>点击右上角「恐龙书经典 5×3」或「临界安全陷阱」可直接体验经典考题。</li>
              </ul>
              <h3>为什么非要安全序列</h3>
              <p>安全序列意味着存在一种执行顺序，让每个进程都能补齐剩余需求、完成并归还已占资源。只要存在一条安全序列，系统就不会陷入死锁；找不到时即使当前 Available 足够满足本次申请，也必须回滚拒绝。</p>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
