// SPDX-License-Identifier: Apache-2.0
/**
 * 算法层测试与随机对拍套件（纯 Node，无浏览器）。
 *
 * 覆盖：
 *  1. 银行家安全性检查与独立回溯实现对拍 3000 组 + Trace 数学一致性校验 500 组；
 *  2. 全量安全序列计数与暴力枚举对拍 1500 组；
 *  3. 单实例死锁检测与「枚举子集 × 全排列」暴力解法对拍 800 张随机图；
 *  4. 多实例 RAG 矩阵化简与独立状态空间搜索对拍 1500 组（含「有环非死锁」反例）；
 *  5. 多维 PCB 恢复引擎 4 策略校验、资源守恒不变量与实验判题器自检；
 *  6. 边界输入与 10~500 节点大规模性能。
 *
 * 运行：npm run test:algo
 */
import {
  analyzeSystemState,
  buildWaitGraph,
  detectMultiInstanceDeadlock,
  findCycles,
  findDeadlockGroups,
} from '../src/domain/deadlock.js';
import {
  allSafeSequences,
  computeNeed,
  safetyCheck,
  validateBankerMatrix,
} from '../src/domain/banker.js';
import {
  compareRecoveryStrategies,
  evaluateVictimCandidates,
  pickVictimInGroup,
  recoverByKill,
  recoverByPreempt,
} from '../src/domain/recovery.js';
import { FREE_PRESETS, makeBankerData } from '../src/domain/presets.js';
import { evaluateAllChallenges, runBuiltInAlgorithmAudit } from '../src/domain/challenges.js';

let pass = 0, fail = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' | ' + detail : '')); }
  else { fail++; fails.push(name + ' :: ' + detail); console.log('FAIL ' + name + (detail ? ' | ' + detail : '')); }
}
const rnd = n => Math.floor(Math.random() * n);
const ms = fn => { const t = process.hrtime.bigint(); const r = fn(); return [Number(process.hrtime.bigint() - t) / 1e6, r]; };

function refSafety(max, alloc, avail, n, m) {
  const need = max.map((row, i) => row.map((v, j) => v - alloc[i][j]));
  const memo = new Set();
  function go(work, done) {
    if (done === (1 << n) - 1) return true;
    const key = done + ':' + work.join(',');
    if (memo.has(key)) return false;
    memo.add(key);
    for (let i = 0; i < n; i++) {
      if (done & (1 << i)) continue;
      if (!need[i].every((v, j) => v <= work[j])) continue;
      if (go(work.map((x, j) => x + alloc[i][j]), done | (1 << i))) return true;
    }
    return false;
  }
  return go([...avail], 0);
}

function refPathCount(max, alloc, avail, n, m) {
  const need = max.map((row, i) => row.map((v, j) => v - alloc[i][j]));
  let count = 0;
  const done = Array(n).fill(false);
  function go(work, depth) {
    if (depth === n) { count++; return; }
    for (let i = 0; i < n; i++) {
      if (done[i]) continue;
      if (!need[i].every((v, j) => v <= work[j])) continue;
      done[i] = true;
      go(work.map((x, j) => x + alloc[i][j]), depth + 1);
      done[i] = false;
    }
  }
  go([...avail], 0);
  return count;
}

function sequenceValid(max, alloc, avail, seq, n, m) {
  if (seq.length !== n) return false;
  const need = max.map((row, i) => row.map((v, j) => v - alloc[i][j]));
  const work = [...avail];
  const done = new Set();
  for (const label of seq) {
    const i = Number(String(label).replace('P', ''));
    if (!Number.isInteger(i) || i < 0 || i >= n || done.has(i)) return false;
    if (!need[i].every((v, j) => v <= work[j])) return false;
    for (let j = 0; j < m; j++) work[j] += alloc[i][j];
    done.add(i);
  }
  return done.size === n;
}

function refCycles(graph, nodes) {
  const set = new Set();
  const has = (a, b) => (graph[a] || []).includes(b);
  const perm = (arr, k, cb) => {
    if (k === arr.length) return cb(arr);
    for (let i = k; i < arr.length; i++) {
      [arr[k], arr[i]] = [arr[i], arr[k]];
      perm(arr, k + 1, cb);
      [arr[k], arr[i]] = [arr[i], arr[k]];
    }
  };
  const combos = (arr, k, start, cur, cb) => {
    if (cur.length === k) return cb(cur);
    for (let i = start; i < arr.length; i++) combos(arr, k, i + 1, [...cur, arr[i]], cb);
  };
  for (let k = 2; k <= nodes.length; k++) {
    combos(nodes, k, 0, [], combo => {
      perm([...combo], 0, p => {
        let ok = true;
        for (let i = 0; i < p.length; i++) if (!has(p[i], p[(i + 1) % p.length])) { ok = false; break; }
        if (ok) set.add([...p].sort().join('|'));
      });
    });
  }
  return set;
}

/** 独立暴力参考实现：在状态空间枚举所有合法化简子集，找出能到达的最大完成集合。 */
function refMultiInstanceDeadlocked(processes, resources) {
  const n = processes.length;
  const m = resources.length;
  const pIdx = new Map(processes.map((p, i) => [p.id, i]));
  const rIdx = new Map(resources.map((r, j) => [r.id, j]));
  const alloc = Array.from({ length: n }, () => Array(m).fill(0));
  const req = Array.from({ length: n }, () => Array(m).fill(0));
  resources.forEach((r, j) => {
    (r.owners || []).forEach(pid => { if (pIdx.has(pid)) alloc[pIdx.get(pid)][j]++; });
  });
  processes.forEach((p, i) => {
    (p.waits || []).forEach(rid => { if (rIdx.has(rid)) req[i][rIdx.get(rid)]++; });
  });
  const avail = resources.map((r, j) => Math.max(0, r.instances - alloc.reduce((s, row) => s + row[j], 0)));

  let maxMask = 0;
  let maxBits = -1;
  const seen = new Set();

  function dfs(mask, work) {
    if (seen.has(mask)) return;
    seen.add(mask);
    let bits = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) bits++;
    if (bits > maxBits) { maxBits = bits; maxMask = mask; }
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) continue;
      if (req[i].every((v, j) => v <= work[j])) {
        dfs(mask | (1 << i), work.map((w, j) => w + alloc[i][j]));
      }
    }
  }
  dfs(0, avail);
  const dead = [];
  for (let i = 0; i < n; i++) if (!(maxMask & (1 << i))) dead.push(processes[i].id);
  return dead.sort();
}

console.log('\n=== 1. 银行家算法：随机对拍 3000 组 ===');
{
  let mismatch = 0, badSeq = 0, safeCount = 0;
  const t0 = Date.now();
  for (let t = 0; t < 3000; t++) {
    const n = 2 + rnd(5), m = 1 + rnd(3);
    const max = [], alloc = [];
    for (let i = 0; i < n; i++) {
      max[i] = []; alloc[i] = [];
      for (let j = 0; j < m; j++) {
        const v = rnd(6);
        max[i][j] = v;
        alloc[i][j] = rnd(v + 1);
      }
    }
    const avail = Array.from({ length: m }, () => rnd(6));
    const got = safetyCheck(max, alloc, avail, n, m);
    const want = refSafety(max, alloc, avail, n, m);
    if (got.safe !== want) mismatch++;
    if (got.safe) {
      safeCount++;
      if (!sequenceValid(max, alloc, avail, got.sequence, n, m)) badSeq++;
    }
  }
  check('3000 组随机用例与回溯参考实现结论一致', mismatch === 0, `不一致 ${mismatch} 组，其中安全态 ${safeCount} 组`);
  check('返回的安全序列全部可逐步执行', badSeq === 0, `非法序列 ${badSeq} 条`);
  console.log(`     耗时 ${Date.now() - t0}ms`);
}

console.log('\n=== 1b. 银行家逐步推演 Trace 数学一致性校验（500 组） ===');
{
  let traceErr = 0, blockedErr = 0;
  for (let t = 0; t < 500; t++) {
    const n = 2 + rnd(4), m = 1 + rnd(3);
    const max = [], alloc = [];
    for (let i = 0; i < n; i++) {
      max[i] = []; alloc[i] = [];
      for (let j = 0; j < m; j++) {
        const v = rnd(6);
        max[i][j] = v;
        alloc[i][j] = rnd(v + 1);
      }
    }
    const avail = Array.from({ length: m }, () => rnd(5));
    const got = safetyCheck(max, alloc, avail, n, m);
    let curWork = [...avail];
    const passedSeq = [];
    for (const st of got.trace) {
      if (JSON.stringify(st.workBefore) !== JSON.stringify(curWork)) traceErr++;
      const shouldPass = st.need.every((v, j) => v <= curWork[j]);
      if (st.passed !== shouldPass) traceErr++;
      if (st.passed) {
        passedSeq.push(st.proc);
        curWork = curWork.map((w, j) => w + st.allocation[j]);
        if (JSON.stringify(st.workAfter) !== JSON.stringify(curWork)) traceErr++;
      } else if (st.deficit.length === 0) {
        traceErr++;
      }
    }
    if (JSON.stringify(passedSeq) !== JSON.stringify(got.sequence)) traceErr++;
    if (JSON.stringify(curWork) !== JSON.stringify(got.finalWork)) traceErr++;
    if (!got.safe && got.blocked.length !== n - got.sequence.length) blockedErr++;
    if (got.safe && got.blocked.length !== 0) blockedErr++;
  }
  check('500 组随机矩阵的 Trace Work 演进与序列严格一致', traceErr === 0, `异常 ${traceErr}`);
  check('不安全态阻塞缺口诊断与未完成进程数一致', blockedErr === 0, `异常 ${blockedErr}`);
  const valBad = validateBankerMatrix([[2, 2]], [[3, 1]], 1, 2);
  check('validateBankerMatrix 检出 Allocation > Max 异常格', !valBad.valid && valBad.issues.length === 1);
}

console.log('\n=== 1c. 全量安全路径：与暴力枚举计数对拍 1500 组 ===');
{
  let countMismatch = 0, badPath = 0, truncated = 0, maxTotal = 0;
  const t0 = Date.now();
  for (let t = 0; t < 1500; t++) {
    const n = 2 + rnd(4), m = 1 + rnd(3);
    const max = [], alloc = [];
    for (let i = 0; i < n; i++) {
      max[i] = []; alloc[i] = [];
      for (let j = 0; j < m; j++) {
        const v = rnd(6);
        max[i][j] = v;
        alloc[i][j] = rnd(v + 1);
      }
    }
    const avail = Array.from({ length: m }, () => rnd(6));

    const got = allSafeSequences(max, alloc, avail, n, m, 500);
    const want = refPathCount(max, alloc, avail, n, m);
    if (got.total !== want) countMismatch++;
    if (got.total > 500) truncated++;
    maxTotal = Math.max(maxTotal, got.total);

    const seen = new Set();
    for (const seq of got.sequences) {
      if (!sequenceValid(max, alloc, avail, seq, n, m)) badPath++;
      const key = seq.join('|');
      if (seen.has(key)) badPath++;
      seen.add(key);
    }
  }
  check('全量路径条数与暴力枚举完全一致', countMismatch === 0, `不一致 ${countMismatch} 组，最大 ${maxTotal} 条`);
  check('每条返回路径都可逐步执行且互不重复', badPath === 0, `非法或重复 ${badPath} 条`);
  check('5 进程规模内不发生截断', truncated === 0, `被截断 ${truncated} 组`);
  console.log(`     耗时 ${Date.now() - t0}ms`);
}

console.log('\n=== 2. 单实例死锁检测：随机图对拍 800 组 ===');
{
  let setMismatch = 0, badCycle = 0, totalRingPaths = 0;
  const t0 = Date.now();
  for (let t = 0; t < 800; t++) {
    const n = 2 + rnd(4);
    const nodes = 'ABCDE'.slice(0, n).split('');
    const graph = {};
    nodes.forEach(a => (graph[a] = []));
    for (const a of nodes) for (const b of nodes) {
      if (a !== b && Math.random() < 0.45) graph[a].push(b);
    }

    const wantSet = new Set();
    for (const key of refCycles(graph, nodes)) key.split('|').forEach(x => wantSet.add(x));

    const groups = findDeadlockGroups(graph);
    const gotSet = new Set(groups.flatMap(g => g.nodes));
    if (gotSet.size !== wantSet.size || [...wantSet].some(x => !gotSet.has(x))) setMismatch++;
    totalRingPaths += groups.length;

    for (const g of groups) {
      const c = g.cycle;
      const simple = new Set(c).size === c.length;
      let closed = c.length > 1;
      for (let i = 0; i < c.length; i++) {
        if (!(graph[c[i]] || []).includes(c[(i + 1) % c.length])) closed = false;
      }
      const inGroup = c.every(x => g.nodes.includes(x));
      if (!simple || !closed || !inGroup) badCycle++;
    }
  }
  check('800 张随机图死锁进程集合与暴力枚举一致', setMismatch === 0,
    `不一致 ${setMismatch} 张，共识别 ${totalRingPaths} 组死锁`);
  check('每组代表环都是真实简单环且落在组内', badCycle === 0, `非法环 ${badCycle} 条`);
  console.log(`     耗时 ${Date.now() - t0}ms`);
}

console.log('\n=== 2b. 多实例 RAG 矩阵化简：状态空间对拍 1500 组 ===');
{
  let mismatch = 0, cycleSafeFound = 0, deadFound = 0;
  const t0 = Date.now();
  for (let t = 0; t < 1500; t++) {
    const n = 2 + rnd(4);
    const m = 1 + rnd(3);
    const ps = Array.from({ length: n }, (_, i) => ({ id: 'P' + i, holds: [], waits: [] }));
    const rs = Array.from({ length: m }, (_, j) => ({ id: 'R' + j, instances: 1 + rnd(3), owners: [], owner: null }));

    // 随机分配实例
    rs.forEach(r => {
      const used = rnd(r.instances + 1);
      for (let k = 0; k < used; k++) {
        const owner = ps[rnd(n)];
        r.owners.push(owner.id);
        owner.holds.push(r.id);
      }
      r.owner = r.owners[0] ?? null;
    });

    // 随机生成等待请求（仅对无空闲实例或低概率生成等待）
    ps.forEach(p => {
      rs.forEach(r => {
        if (Math.random() < 0.42) p.waits.push(r.id);
      });
    });

    const got = detectMultiInstanceDeadlock(ps, rs);
    const want = refMultiInstanceDeadlocked(ps, rs);
    if (JSON.stringify([...got.deadlocked].sort()) !== JSON.stringify(want)) mismatch++;
    if (got.deadlocked.length > 0) deadFound++;

    const analysis = analyzeSystemState(ps, rs);
    if (analysis.cycleWithoutDeadlock) cycleSafeFound++;
  }
  check('1500 组多实例随机系统与暴力状态搜索零差异', mismatch === 0,
    `不一致 ${mismatch} 组，死锁态 ${deadFound} 组，捕获「有环非死锁」${cycleSafeFound} 组`);

  // 经典教材反例显式校验
  const anti = FREE_PRESETS.find(p => p.id === 'multi_cycle_safe').create();
  const antiRes = analyzeSystemState(anti.processes, anti.resources);
  check('经典多实例反例判定为「有环但可化简无死锁」',
    antiRes.isMultiInstance && antiRes.hasCycleInWfg && !antiRes.hasDeadlock && antiRes.cycleWithoutDeadlock,
    `化简序 ${antiRes.matrix.reducedOrder.join('→')}`);

  const multiDead = FREE_PRESETS.find(p => p.id === 'multi_deadlock').create();
  const multiDeadRes = analyzeSystemState(multiDead.processes, multiDead.resources);
  check('多实例全员互锁判定为真死锁',
    multiDeadRes.isMultiInstance && multiDeadRes.hasDeadlock && multiDeadRes.deadlockedProcs.length === 4,
    `死锁进程 ${multiDeadRes.deadlockedProcs.join(',')}`);
  console.log(`     耗时 ${Date.now() - t0}ms`);
}

console.log('\n=== 2c. 多维 PCB 恢复引擎与实验判题器校验 ===');
{
  const two = FREE_PRESETS.find(p => p.id === 'two_groups_pcb').create();
  const analysis = analyzeSystemState(two.processes, two.resources);
  const g0 = analysis.groups[0];
  check('min_holds 策略选持有最少资源的 B', pickVictimInGroup(g0, two.processes, 'min_holds') === 'B');
  check('low_priority 策略选最低优先级的 B', pickVictimInGroup(g0, two.processes, 'low_priority') === 'B');
  check('min_work 策略选已运行时间最短的 B', pickVictimInGroup(g0, two.processes, 'min_work') === 'B');
  check('weighted 综合代价表首项推荐且有序',
    evaluateVictimCandidates(two.processes, analysis.deadlockedProcs, 'weighted')[0].recommended === true);

  const cmp = compareRecoveryStrategies(two.processes, two.resources, analysis, 'weighted');
  check('策略预演对比给出双方案零残留量化指标', cmp.kill.resolved && cmp.preempt.resolved && cmp.kill.lostCpuMs > 0);

  // 多实例恢复与资源守恒 + 无悬空等待校验
  const multiDead = FREE_PRESETS.find(p => p.id === 'multi_deadlock').create();
  const killOut = recoverByKill(multiDead.processes, multiDead.resources, null, 'low_priority');
  const sumHolds = killOut.processes.reduce((s, p) => s + p.holds.length, 0);
  const sumOwners = killOut.resources.reduce((s, r) => s + r.owners.length, 0);
  const hasDanglingWait = killOut.resources.some(r => {
    const avail = r.instances - r.owners.length;
    return avail > 0 && killOut.processes.some(p => p.waits.includes(r.id));
  });
  check('多实例撤销恢复保持 holds/owners 守恒、无悬空等待且消除死锁',
    killOut.changed && sumHolds === sumOwners && !hasDanglingWait && killOut.remaining.deadlockedProcs.length === 0,
    `撤销 ${killOut.victims.join(',')}，残留 ${killOut.remaining.deadlockedProcs.length}`);

  const preemptOut = recoverByPreempt(two.processes, two.resources, analysis, 'low_priority');
  const sumH2 = preemptOut.processes.reduce((s, p) => s + p.holds.length, 0);
  const sumO2 = preemptOut.resources.reduce((s, r) => s + r.owners.length, 0);
  check('抢占恢复零残留且保持资源守恒', !preemptOut.remaining.hasDeadlock && sumH2 === sumO2);

  const audit = runBuiltInAlgorithmAudit();
  check('内置浏览器验收套件 8/8 全通过', audit.passed === audit.total && audit.total === 8, `${audit.passed}/${audit.total}`);

  const anti = FREE_PRESETS.find(p => p.id === 'multi_cycle_safe').create();
  const chEval = evaluateAllChallenges({
    freeProcesses: anti.processes,
    freeResources: anti.resources,
    recoveryEvents: [],
    bankerSnapshot: makeBankerData(3, 3),
  });
  check('实验闯关自动判题准确识别「多实例有环非死锁」关卡',
    chEval.items.find(x => x.id === 'ch-multi-cycle-safe')?.passed === true);
}

console.log('\n=== 3. 边界用例 ===');
{
  check('空图无环', findCycles({}).length === 0);
  check('单节点无自环边', findCycles({ A: [] }).length === 0);
  check('A→B→A 识别为 1 环', findCycles({ A: ['B'], B: ['A'] }).length === 1);
  check('三元环 + 悬挂点', findCycles({ A: ['B'], B: ['C'], C: ['A'], D: ['A'] }).length === 1);
  check('两条独立环都报出', findCycles({ A: ['B'], B: ['A'], C: ['D'], D: ['C'] }).length === 2);

  const p = [{ id: 'A', waits: ['R1'] }];
  const r = [{ id: 'R1', owner: 'A' }];
  check('进程等自己持有的资源不算死锁', findCycles(buildWaitGraph(p, r)).length === 0,
    JSON.stringify(buildWaitGraph(p, r)));

  check('等待空闲资源不成边', Object.values(buildWaitGraph([{ id: 'A', waits: ['R1'] }], [{ id: 'R1', owner: null }]))[0].length === 0);

  check('waits 为 null 不崩', Object.values(buildWaitGraph([{ id: 'A', waits: null }], [])).length === 1);
  check('资源 id 不存在不崩', Object.values(buildWaitGraph([{ id: 'A', waits: ['RX'] }], [])).length === 1);

  const need = computeNeed([[3, 2], [1, 1]], [[1, 0], [1, 1]], 2, 2);
  check('Need = Max − Allocation', JSON.stringify(need) === '[[2,2],[0,0]]', JSON.stringify(need));
  const noRes = safetyCheck([[0, 0]], [[0, 0]], [0, 0], 1, 2);
  check('零需求进程可直接完成', noRes.safe === true && noRes.sequence[0] === 'P0');
  const empty = safetyCheck([], [], [], 0, 0);
  check('0 进程视为安全', empty.safe === true);
}

console.log('\n=== 4. 大规模性能 ===');

for (const n of [10, 30, 50, 100, 300]) {
  const procs = [], res = [];
  for (let i = 0; i < n; i++) {
    procs.push({ id: 'P' + i, waits: ['R' + ((i + 1) % n)] });
    res.push({ id: 'R' + i, owner: 'P' + i });
  }
  const [t1, g] = ms(() => buildWaitGraph(procs, res));
  const [t2, c] = ms(() => findCycles(g));
  check(`${n} 节点单环（全环）耗时可控`, t2 < 2000, `构图 ${t1.toFixed(2)}ms，找环 ${t2.toFixed(2)}ms，环数 ${c.length}`);
}

for (const n of [50, 200]) {
  const procs = [], res = [];
  for (let i = 0; i < n; i++) {
    procs.push({ id: 'P' + i, waits: i + 1 < n ? ['R' + (i + 1)] : [] });
    res.push({ id: 'R' + i, owner: 'P' + i });
  }
  const [t, c] = ms(() => findCycles(buildWaitGraph(procs, res)));
  check(`${n} 节点长链无环不误报`, c.length === 0 && t < 2000, `${t.toFixed(2)}ms`);
}

for (const n of [6, 8, 10]) {
  const nodes = Array.from({ length: n }, (_, i) => 'N' + i);
  const graph = {};
  nodes.forEach(a => (graph[a] = nodes.filter(b => b !== a)));
  const t0 = performance.now();
  const c = findCycles(graph);
  const t = performance.now() - t0;
  const huge = t > 3000;
  check(`完全图 K${n}（${n} 节点全连通）不卡死`, !huge,
    `${t.toFixed(0)}ms，环数 ${c.length}${huge ? ' ← 指数爆炸风险' : ''}`);
}

for (const [n, m] of [[50, 10], [200, 10], [500, 8]]) {
  const { max, allocation, available } = makeBankerData(n, m);
  const [t, r] = ms(() => safetyCheck(max, allocation, available, n, m));
  check(`银行家 ${n}×${m} 安全性检查`, t < 1000, `${t.toFixed(2)}ms，安全=${r.safe}，序列长度 ${r.sequence.length}`);
}

{
  const procs = [{ id: 'A', waits: ['R2'] }, { id: 'B', waits: ['R1'] }];
  const res = [{ id: 'R1', owner: 'A' }, { id: 'R2', owner: 'B' }];
  const [t, c] = ms(() => {
    let k = 0;
    for (let i = 0; i < 10000; i++) k += findCycles(buildWaitGraph(procs, res)).length;
    return k;
  });
  check('连续检测 1 万次', t < 3000, `${t.toFixed(0)}ms（每次 ${(t / 10000 * 1000).toFixed(1)}µs），累计环 ${c}`);
}

console.log(`\n=== ${pass}/${pass + fail} passed ===`);
if (fail) { console.log('失败项：\n' + fails.join('\n')); process.exitCode = 1; }
