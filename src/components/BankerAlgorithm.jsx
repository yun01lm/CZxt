// SPDX-License-Identifier: Apache-2.0
/**
 * 银行家算法面板。
 *
 * 支持 n × m 矩阵编辑：Need 自动计算，发出请求后先试分配，
 * 再做安全性检查；安全才真正写入 Allocation / Available，不安全则回滚。
 * 右侧同时枚举当前系统的全部安全序列，方便对比「为什么批准/拒绝」。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { allSafeSequences, computeNeed, safetyCheck } from '../domain/banker';
import { makeBankerData } from '../domain/presets';
import PseudoCode from './PseudoCode';

// 伪代码展示；数组下标和 cue() 里的行号一一对应。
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

const PATH_VISIBLE = 5; // 默认折叠时最多展示几条安全路径

// 把 1~99 转成中文序号，用于「第一条 / 第二条」。
const CN_DIGITS = '一二三四五六七八九';
function cnNumber(k) {
  if (k <= 9) return CN_DIGITS[k - 1];
  if (k < 20) return '十' + (k % 10 ? CN_DIGITS[k % 10 - 1] : '');
  const tens = Math.floor(k / 10);
  const ones = k % 10;
  if (tens > 9) return String(k);
  return CN_DIGITS[tens - 1] + '十' + (ones ? CN_DIGITS[ones - 1] : '');
}

// 把输入框的值夹到 [lo, hi]；非法输入回退到默认值。
const clampInt = (v, lo, hi, dflt) => {
  const num = Number.parseInt(v, 10);
  if (!Number.isFinite(num)) return dflt;
  return Math.min(hi, Math.max(lo, num));
};

/** 只读单元格：值变化时短暂闪一下蓝/绿，提示这是算法算出来的结果。 */
function FlashCell({ value }) {
  const prev = useRef(value);
  const [dir, setDir] = useState('');
  useEffect(() => {
    if (prev.current === value) return;
    setDir(value > prev.current ? 'up' : 'down');
    prev.current = value;
    const t = setTimeout(() => setDir(''), 760);
    return () => clearTimeout(t);
  }, [value]);
  return <td className={dir ? 'cell-delta ' + dir : ''}>{value}</td>;
}

/**
 * 矩阵表格：只读时渲染 FlashCell，可编辑时渲染 number 输入框。
 * prefix 用来告诉 onChange 改的是 max / alloc / avail / req 哪张表。
 */
function MatrixTable({ data, prefix, rowLabels, colLabels, onChange, containerId, readonly }) {
  return (
    <div className={'matrix' + (readonly ? ' is-readonly' : '')} id={containerId}>
      <table>
        <thead>
          <tr><th></th>{colLabels.map((c, j) => <th key={j}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {data.map((row, i) => {

            const ro = readonly;
            return (
              <tr key={i}>
                <th>{rowLabels[i]}</th>
                {row.map((v, j) => (
                  ro ? <FlashCell key={j} value={v} /> : (
                    <td key={j}>
                      <input type="number" min="0" max="999" value={v}
                        onChange={e => onChange(prefix, i, j, Math.min(999, Math.max(0, parseInt(e.target.value) || 0)))} />
                    </td>
                  )
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function BankerAlgorithm({ active }) {
  // 初始 3×3 矩阵；n / m 输入框允许临时是字符串，真正计算前用 clampInt 归一化。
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

  const runRef = useRef(0);

  // 归一化后的规模；表格和算法始终用安全值，避免输入框的中间态把布局撑坏。
  const nSafe = clampInt(n, 1, 5, 3);
  const mSafe = clampInt(m, 1, 4, 3);
  const pLabels = Array.from({ length: nSafe }, (_, i) => 'P' + i);
  const rLabels = Array.from({ length: mSafe }, (_, j) => 'R' + j);
  const need = computeNeed(max, allocation, nSafe, mSafe);

  // 系统总资源 = 当前可用 + 已分配；用户改任意一边都会实时更新。
  const totalRes = useMemo(
    () => Array.from({ length: mSafe }, (_, j) =>
      (Number(available?.[j]) || 0) +
      allocation.reduce((sum, row) => sum + (Number(row?.[j]) || 0), 0)),
    [allocation, available, mSafe],
  );

  // 全部安全序列：矩阵或规模一变就重新枚举（最多 120 条，开销可控）。
  const paths = useMemo(
    () => allSafeSequences(max, allocation, available, nSafe, mSafe),
    [max, allocation, available, nSafe, mSafe],
  );

  const pathShown = showAllPaths ? paths.sequences : paths.sequences.slice(0, PATH_VISIBLE);
  const pathHidden = paths.sequences.length - pathShown.length;

  /** 逐行播放伪代码高亮；my 是本次请求的编号，用来丢弃过期动画。 */
  async function cue(my, plan) {
    for (const s of plan) {
      if (runRef.current !== my) return;
      setPc({ lines: s.lines, tone: s.tone || '' });
      if (s.ms) await sleep(s.ms);
    }
  }

  // 统一处理四张表的单元格编辑，保持其他行列不变。
  function setCell(prefix, i, j, v) {
    if (prefix === 'max') setMax(max.map((row, ri) => ri === i ? row.map((x, cj) => cj === j ? v : x) : row));
    else if (prefix === 'alloc') setAllocation(allocation.map((row, ri) => ri === i ? row.map((x, cj) => cj === j ? v : x) : row));
    else if (prefix === 'avail') setAvailable(available.map((x, cj) => cj === j ? v : x));
    else if (prefix === 'req') setRequest(request.map((x, cj) => cj === j ? v : x));
  }

  // 按输入框里的进程数/资源数重新生成默认矩阵，并清空上一次请求结果。
  function init() {
    const nn = clampInt(n, 1, 5, 3);
    const mm = clampInt(m, 1, 4, 3);
    const d = makeBankerData(nn, mm);
    setN(nn); setM(mm);
    setMax(d.max); setAllocation(d.allocation); setAvailable(d.available);
    setRequest(Array(mm).fill(0)); setReqProc(0);
    setResult('表格已生成，填数字后发请求。');
    setResultKind('');
    setSequence([]);
    setPc({ lines: [], tone: '' });
    runRef.current++;
  }

  /**
   * 发出请求：
   *  1. 请求量不能超过 Need，否则直接拒绝；
   *  2. 请求量不能超过 Available，否则拒绝；
   *  3. 先做一次试分配，再跑安全性检查；
   *  4. 安全才提交，不安全则保留原矩阵（回滚）。
   */
  function doRequest() {
    const my = ++runRef.current;
    const idx = Math.min(Math.max(0, Number(reqProc) || 0), Math.max(0, nSafe - 1));

    const req = Array.from({ length: mSafe }, (_, j) => Number(request[j]) || 0);

    if (!need[idx]) {
      setResult('请先点「生成表格」应用新的进程数，再发请求。');
      setResultKind('error');
      setSequence([]);
      return;
    }

    if (!req.every((v, j) => v <= need[idx][j])) {
      setResult('请求被拒：申请量超过 P' + idx + ' 的 Need。');
      setResultKind('error');
      setSequence([]);
      cue(my, [{ lines: [1], tone: 'bad', ms: 900 }, { lines: [1], tone: 'bad', ms: 1200 }]);
      return;
    }

    if (!req.every((v, j) => v <= (Number(available[j]) || 0))) {
      setResult('请求被拒：系统当前没有足够资源。');
      setResultKind('error');
      setSequence([]);
      cue(my, [{ lines: [2], tone: 'bad', ms: 900 }, { lines: [2], tone: 'bad', ms: 1200 }]);
      return;
    }

    const trialAlloc = allocation.map(r => [...r]);
    const trialAvail = [...available];
    for (let j = 0; j < mSafe; j++) {
      trialAlloc[idx][j] = (Number(trialAlloc[idx][j]) || 0) + req[j];
      trialAvail[j] = (Number(trialAvail[j]) || 0) - req[j];
    }
    const check = safetyCheck(max, trialAlloc, trialAvail, nSafe, mSafe);

    if (check.safe) {
      setAllocation(trialAlloc);
      setAvailable(trialAvail);
      setRequest(Array(mSafe).fill(0));
      setResult('请求批准，试分配已生效，系统仍处于安全状态。');
      setResultKind('ok');
      setSequence(check.sequence);
    } else {
      setResult('请求被拒（回滚）：试分配后找不到安全序列，若批准可能导致所有进程无法完成。数据已恢复。');
      setResultKind('error');
      setSequence([]);
    }

    cue(my, [
      { lines: [0, 1], ms: 210 },
      { lines: [2], ms: 190 },
      { lines: [3, 4, 5], ms: 260 },
      { lines: [6, 7, 8], ms: 420 },
      { lines: [check.safe ? 9 : 10], tone: check.safe ? 'good' : 'bad', ms: 0 },
    ]);
  }

  return (
    <section id="banker" className={'panel' + (active ? ' active' : '')}>
      <div className="intro">
        <div className="intro-main">
          <div className="eyebrow"><b>模块 02</b>死锁避免</div>
          <h2>银行家算法</h2>
          <p>完整的 n 进程 × m 资源仿真。改表格里的数字，发一个请求，算法先算一遍安全序列，安全才批准。</p>
        </div>
      </div>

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
                <MatrixTable data={need} prefix="need" rowLabels={pLabels} colLabels={rLabels} containerId="need-table" readonly />
                <p className="stage-caption">Need ≤ Work 才能排进安全序列。</p>
              </div>

              <div className="split-aside">
                <div className="aside-head">
                  <span className="block-title-inline">本次判定</span>
                  <span className={'judge-badge' + (resultKind || '')}>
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

          <PseudoCode
            id="banker-pseudo"
            title="安全性检查 · 伪代码"
            lines={PSEUDO}
            active={pc.lines}
            tone={pc.tone}
            foot="发请求后逐行执行"
            foldable
          />

          <details className="fold-card">
            <summary>演示提示与原理</summary>
            <div className="fold-body">
              <h3>怎么演示</h3>
              <ul>
                <li>选 <b>P1</b>，Req 填 <b>1 0 0</b> → 批准，本次采纳 P1 → P2 → P0。</li>
                <li>选 <b>P2</b>，Req 填 <b>4 0 0</b> → 找不到安全序列，拒绝并回滚。</li>
                <li>Req 全填 0 可以「空跑」一次安全性检查，只刷新右侧全部安全通道。</li>
              </ul>
              <h3>为什么非要安全序列</h3>
              <p>安全序列的意思是：存在一种执行顺序，让每个进程都能拿到它还缺的资源、跑完、再归还。只要这种顺序存在，系统就不会死锁；找不到，说明批准之后可能全部卡住，所以宁可拒绝。</p>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
