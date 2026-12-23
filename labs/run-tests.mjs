// SPDX-License-Identifier: Apache-2.0
/**
 * 实验四验收测例（29 项：banker 8 / detector 10 / recovery 5 / multi-instance 6）。
 *
 * 默认测试 labs/*.student.mjs；加 --impl=reference 时改为测试参考实现，
 * 用于确认测例本身无误且与主应用领域层保持一致。
 *
 * 用法：
 *   node labs/run-tests.mjs
 *   node labs/run-tests.mjs --impl=reference
 */
const useReference = process.argv.includes('--impl=reference');

const [detector, banker, recovery, multi] = useReference
  ? await Promise.all([
      import('../src/domain/deadlock.js'),
      import('../src/domain/banker.js'),
      import('./recovery.reference.mjs'),
      import('../src/domain/deadlock.js'),
    ])
  : await Promise.all([
      import('./detector.student.mjs'),
      import('./banker.student.mjs'),
      import('./recovery.student.mjs'),
      import('./multi-instance.student.mjs'),
    ]);

const implName = useReference ? 'reference（参考实现）' : 'student（学生版）';

let pass = 0;
const fails = [];
const cases = [];
const test = (name, fn) => cases.push({ name, fn });

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function eq(actual, expected, label = '') {
  if (!same(actual, expected)) {
    throw new Error(`${label} 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}

function normGraph(g) {
  const out = {};
  for (const k of Object.keys(g || {}).sort()) out[k] = [...(g[k] || [])].sort();
  return out;
}

function eqGraph(actual, expected) {
  const a = normGraph(actual), b = normGraph(expected);
  if (!same(a, b)) {
    throw new Error(`图不符\n  期望 ${JSON.stringify(b)}\n  实际 ${JSON.stringify(a)}`);
  }
}

function isValidCycle(graph, group) {
  const { cycle, nodes } = group;
  if (!Array.isArray(cycle) || !Array.isArray(nodes)) return '结构不合法';
  if (nodes.length === 1 && cycle.length === 1 && cycle[0] === nodes[0]) return null;
  if (cycle.length < 2) return '环长度小于 2';
  if (new Set(cycle).size !== cycle.length) return '环内节点重复';
  for (const id of cycle) if (!nodes.includes(id)) return `环内节点 ${id} 不属于该组`;
  for (let i = 0; i < cycle.length; i++) {
    const from = cycle[i], to = cycle[(i + 1) % cycle.length];
    if (!(graph[from] || []).includes(to)) return `缺少边 ${from} → ${to}`;
  }
  return null;
}

function eqGroups(actual, expectedNodesList, graph) {
  if (!Array.isArray(actual)) throw new Error('返回值不是数组');
  if (actual.length !== expectedNodesList.length) {
    throw new Error(`组数期望 ${expectedNodesList.length}，实际 ${actual.length}`);
  }
  const key = arr => [...arr].sort().join('+');
  const want = expectedNodesList.map(key).sort();
  const got = actual.map(g => key(g.nodes || [])).sort();
  if (!same(want, got)) {
    throw new Error(`分组不符\n  期望 ${JSON.stringify(want)}\n  实际 ${JSON.stringify(got)}`);
  }
  for (const g of actual) {
    const bad = isValidCycle(graph, g);
    if (bad) throw new Error(`代表环不合法：${bad}（${JSON.stringify(g.cycle)}）`);
  }
}

const B = {
  max: [[7, 5, 3], [3, 2, 2], [9, 0, 2]],
  allocation: [[1, 1, 0], [2, 0, 0], [3, 0, 2]],
  available: [4, 4, 4],
};

function trial({ max, allocation, available }, i, req) {
  const alloc = allocation.map(r => [...r]);
  const avail = [...available];
  for (let j = 0; j < req.length; j++) { alloc[i][j] += req[j]; avail[j] -= req[j]; }
  return { allocation: alloc, available: avail };
}

const procs = (list) => list.map(([id, holds, waits]) => ({ id, holds, waits }));

// ==================== 1. banker（8 项） ====================
test('banker/Need 默认数据', () => {
  eq(banker.computeNeed(B.max, B.allocation, 3, 3), [[6, 4, 3], [1, 2, 2], [6, 0, 0]]);
});

test('banker/Need 已满足时为 0', () => {
  eq(banker.computeNeed([[2, 2], [1, 1]], [[2, 2], [0, 0]], 2, 2), [[0, 0], [1, 1]]);
});

test('banker/Need 负数夹到 0', () => {
  eq(banker.computeNeed([[1, 1]], [[2, 3]], 1, 2), [[0, 0]]);
});

test('banker/默认状态安全且序列为 P1→P2→P0', () => {
  const r = banker.safetyCheck(B.max, B.allocation, B.available, 3, 3);
  eq(r.safe, true, 'safe');
  eq(r.sequence, ['P1', 'P2', 'P0'], 'sequence');
});

test('banker/P1 请求(1,0,0) 试分配后仍安全', () => {
  const t = trial(B, 1, [1, 0, 0]);
  const r = banker.safetyCheck(B.max, t.allocation, t.available, 3, 3);
  eq(r.safe, true, 'safe');
  eq(r.sequence, ['P1', 'P2', 'P0'], 'sequence');
  eq(t.available, [3, 4, 4], '试分配后 Available');
});

test('banker/P2 请求(4,0,0) 试分配后不安全', () => {
  eq(banker.computeNeed(B.max, B.allocation, 3, 3), [[6, 4, 3], [1, 2, 2], [6, 0, 0]], '前置 Need');
  const t = trial(B, 2, [4, 0, 0]);
  const r = banker.safetyCheck(B.max, t.allocation, t.available, 3, 3);
  eq(r.safe, false, 'safe');
  eq(r.sequence, [], 'sequence');
});

test('banker/空系统视为安全', () => {
  const r = banker.safetyCheck([], [], [], 0, 0);
  eq(r.safe, true, 'safe');
  eq(r.sequence, [], 'sequence');
});

test('banker/单进程可完成', () => {
  const r = banker.safetyCheck([[3, 3]], [[1, 1]], [2, 2], 1, 2);
  eq(r.safe, true, 'safe');
  eq(r.sequence, ['P0'], 'sequence');
});

// ==================== 2. detector（10 项） ====================
test('detector/建图：两进程互等', () => {
  const g = detector.buildWaitGraph(
    procs([['A', ['R1'], ['R2']], ['B', ['R2'], ['R1']]]),
    [{ id: 'R1', owner: 'A' }, { id: 'R2', owner: 'B' }]);
  eqGraph(g, { A: ['B'], B: ['A'] });
});

test('detector/建图：waits 兼容字符串且去重', () => {
  const g = detector.buildWaitGraph(
    [{ id: 'A', holds: [], waits: 'R2' }, { id: 'B', holds: ['R2'], waits: ['R2', 'R2'] }],
    [{ id: 'R2', owner: 'B' }]);
  eqGraph(g, { A: ['B'], B: [] });
});

test('detector/建图：空闲资源的等待不建边', () => {
  const g = detector.buildWaitGraph(
    procs([['A', ['R1'], ['R2']], ['B', ['R2'], ['R3']], ['C', [], []]]),
    [{ id: 'R1', owner: 'A' }, { id: 'R2', owner: 'B' }, { id: 'R3', owner: null }]);
  eqGraph(g, { A: ['B'], B: [], C: [] });
});

test('detector/建图：自己持有的资源不建边', () => {
  const g = detector.buildWaitGraph(
    [{ id: 'A', holds: ['R1'], waits: ['R1'] }],
    [{ id: 'R1', owner: 'A' }]);
  eqGraph(g, { A: [] });
});

test('detector/两节点环 → 1 组', () => {
  const graph = { A: ['B'], B: ['A'] };
  eqGroups(detector.findDeadlockGroups(graph), [['A', 'B']], graph);
});

test('detector/三角环 → 1 组 3 节点', () => {
  const graph = { A: ['B'], B: ['C'], C: ['A'] };
  eqGroups(detector.findDeadlockGroups(graph), [['A', 'B', 'C']], graph);
});

test('detector/两组独立死锁 → 2 组', () => {
  const graph = { A: ['B'], B: ['A'], C: ['D'], D: ['C'] };
  eqGroups(detector.findDeadlockGroups(graph), [['A', 'B'], ['C', 'D']], graph);
});

test('detector/链式等待不成环 → 0 组', () => {
  eqGroups(detector.findDeadlockGroups({ A: ['B'], B: ['A'] }), [['A', 'B']], { A: ['B'], B: ['A'] });
  const graph = { A: ['B'], B: [], C: [] };
  eqGroups(detector.findDeadlockGroups(graph), [], graph);
});

test('detector/SCC 边界：等待但不在环内的 D 不算死锁', () => {
  const graph = { A: ['B'], B: ['C'], C: ['A'], D: ['B'] };
  eqGroups(detector.findDeadlockGroups(graph), [['A', 'B', 'C']], graph);
});

test('detector/五节点大环 → 1 组', () => {
  const graph = { A: ['B'], B: ['C'], C: ['D'], D: ['E'], E: ['A'] };
  const groups = detector.findDeadlockGroups(graph);
  eqGroups(groups, [['A', 'B', 'C', 'D', 'E']], graph);
  eq(groups[0].cycle.length, 5, '代表环应含全部 5 个节点');
});

// ==================== 3. recovery（5 项） ====================
test('recovery/A-1 并列时取组内靠前', () => {
  const groups = [{ nodes: ['A', 'B'], cycle: ['A', 'B'] }];
  const ps = procs([['A', ['R1'], ['R2']], ['B', ['R2'], ['R1']]]);
  const r = recovery.pickVictim(groups, ps);
  eq(r?.victim, 'A', 'victim');
  eq(r?.groupIndex, 0, 'groupIndex');
  eq(r?.released, ['R1'], 'released');
});

test('recovery/A-2 选持有资源更少的', () => {
  const groups = [{ nodes: ['A', 'B'], cycle: ['A', 'B'] }];
  const ps = procs([['A', ['R1', 'R2', 'R3'], ['R4']], ['B', ['R4'], ['R1']]]);
  eq(recovery.pickVictim(groups, ps)?.victim, 'B', 'victim');
});

test('recovery/A-3 两组时全局最小且组序号优先', () => {
  const groups = [
    { nodes: ['A', 'B'], cycle: ['A', 'B'] },
    { nodes: ['C', 'D'], cycle: ['C', 'D'] },
  ];
  const ps = procs([
    ['A', ['R1', 'R2'], ['R3']], ['B', ['R3'], ['R1']],
    ['C', ['R5'], ['R6']], ['D', ['R6'], ['R5']],
  ]);
  const r = recovery.pickVictim(groups, ps);
  eq(r?.victim, 'B', 'victim');
  eq(r?.groupIndex, 0, 'groupIndex');
});

test('recovery/A-4 无死锁返回 null', () => {
  const groups = [{ nodes: ['A', 'B'], cycle: ['A', 'B'] }];
  const ps = procs([['A', ['R1'], ['R2']], ['B', ['R2'], ['R1']]]);
  if (!recovery.pickVictim(groups, ps)) throw new Error('前置：有死锁时不应返回 null');
  eq(recovery.pickVictim([], procs([['A', ['R1'], []]])), null);
});

test('recovery/A-5 五节点并列时取代表环起点', () => {
  const groups = [{ nodes: ['A', 'B', 'C', 'D', 'E'], cycle: ['A', 'B', 'C', 'D', 'E'] }];
  const ps = procs(['A', 'B', 'C', 'D', 'E'].map(id => [id, ['R' + id], ['R' + id + '2']]));
  eq(recovery.pickVictim(groups, ps)?.victim, 'A', 'victim');
});

// ==================== 4. multi-instance（6 项） ====================
test('multi/经典反例：有环但可化简（无死锁）', () => {
  const ps = procs([
    ['P1', ['R2'], ['R1']],
    ['P2', ['R1'], []],
    ['P3', ['R1'], ['R2']],
    ['P4', ['R2'], []],
  ]);
  const rs = [
    { id: 'R1', instances: 2, owners: ['P2', 'P3'] },
    { id: 'R2', instances: 2, owners: ['P1', 'P4'] },
  ];
  const r = multi.detectMultiInstanceDeadlock(ps, rs);
  eq(r.reducible, true, 'reducible');
  eq(r.deadlocked, [], 'deadlocked');
  eq(r.reducedOrder.length, 4, '化简进程数');
});

test('multi/多实例全员互锁（真死锁）', () => {
  const ps = procs([
    ['P1', ['R2'], ['R1']],
    ['P2', ['R1'], ['R2']],
    ['P3', ['R1'], ['R2']],
    ['P4', ['R2'], ['R1']],
  ]);
  const rs = [
    { id: 'R1', instances: 2, owners: ['P2', 'P3'] },
    { id: 'R2', instances: 2, owners: ['P1', 'P4'] },
  ];
  const r = multi.detectMultiInstanceDeadlock(ps, rs);
  eq(r.reducible, false, 'reducible');
  eq([...r.deadlocked].sort(), ['P1', 'P2', 'P3', 'P4'], 'deadlocked');
});

test('multi/级联释放解锁（需多轮迭代化简）', () => {
  const ps = procs([
    ['A', ['R1'], ['R2']],
    ['B', ['R2'], ['R3']],
    ['C', ['R3'], []],
  ]);
  const rs = [
    { id: 'R1', instances: 1, owners: ['A'] },
    { id: 'R2', instances: 1, owners: ['B'] },
    { id: 'R3', instances: 1, owners: ['C'] },
  ];
  const r = multi.detectMultiInstanceDeadlock(ps, rs);
  eq(r.reducible, true, 'reducible');
  eq(r.reducedOrder, ['C', 'B', 'A'], '级联顺序');
});

test('multi/资源有空闲实例可直接满足请求', () => {
  const ps = procs([
    ['A', ['R1'], ['R2']],
    ['B', ['R2'], ['R1']],
  ]);
  const rs = [
    { id: 'R1', instances: 2, owners: ['A'] },
    { id: 'R2', instances: 1, owners: ['B'] },
  ];
  const r = multi.detectMultiInstanceDeadlock(ps, rs);
  eq(r.reducible, true, 'reducible');
  eq(r.deadlocked, [], 'deadlocked');
});

test('multi/兼容单实例 owner 字段', () => {
  const ps = procs([['A', ['R1'], ['R2']], ['B', ['R2'], ['R1']]]);
  const rs = [{ id: 'R1', owner: 'A' }, { id: 'R2', owner: 'B' }];
  const r = multi.detectMultiInstanceDeadlock(ps, rs);
  eq(r.reducible, false, 'reducible');
  eq([...r.deadlocked].sort(), ['A', 'B'], 'deadlocked');
});

test('multi/空系统视为可化简无死锁', () => {
  const r = multi.detectMultiInstanceDeadlock([], []);
  eq(r.reducible, true, 'reducible');
  eq(r.deadlocked, [], 'deadlocked');
});

console.log(`\n=== 死锁实验室 · 实验四测例（${implName}）===\n`);

for (const c of cases) {
  try {
    await c.fn();
    pass++;
    console.log('PASS ' + c.name);
  } catch (e) {
    fails.push(c.name + ' :: ' + e.message);
    console.log('FAIL ' + c.name + ' | ' + e.message);
  }
}

console.log('\n----------------------------------------');
console.log(`${cases.length} 项：${pass} PASS / ${fails.length} FAIL`);

if (fails.length) {
  console.log('\n未通过：');
  for (const f of fails) console.log('  - ' + f);
  if (!useReference) {
    console.log('\n提示：初始状态失败是正常的。实现 labs/*.student.mjs 里的 TODO 后再跑。');
    console.log('     想确认测例本身对不对，跑：node labs/run-tests.mjs --impl=reference');
  }
  process.exitCode = 1;
} else {
  console.log(useReference
    ? '\n参考实现 29 项全通过，测例有效。现在去实现你的学生版。'
    : '\n全部 29 项通过。实验四编程任务完成。');
}
