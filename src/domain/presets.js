// SPDX-License-Identifier: Apache-2.0
/**
 * 预设数据、经典教学案例与规模上限。
 *
 * 集中管理：
 *  - 经典演示脚本（含死锁发生与「资源有序 / 一次性申请 / 哲学家就餐」预防对照）；
 *  - 自由配置经典教学场景（含多实例「有环非死锁」反例、多实例真死锁、双独立环、哲学家就餐）；
 *  - 银行家算法教学案例库与规模上限。
 */

// 经典四步：A、B 互抢 R1 / R2，第四步闭合成环（默认模式，保持全部原有语义）。
export const CLASSIC_ACTIONS = [
  { label: '① A 申请 R1', p: 'A', r: 'R1', desc: 'A 拿到 R1，这是"占有"' },
  { label: '② B 申请 R2', p: 'B', r: 'R2', desc: 'B 拿到 R2，双方各持有一个资源' },
  { label: '③ A 申请 R2', p: 'A', r: 'R2', desc: 'R2 在 B 手里，A 开始等待——"请求和保持"' },
  { label: '④ B 申请 R1', p: 'B', r: 'R1', desc: 'R1 在 A 手里，B 也等待——"循环等待"，死锁！' },
];

export const COND_STEPS = [[1], [1], [1, 2, 3], [1, 2, 3, 4]];

export const CONDITIONS = [
  '互斥：一个资源同一时刻只能给一个进程',
  '请求和保持：拿着资源不放，还去要别的',
  '不可剥夺：不能硬抢别人手里的资源',
  '循环等待：形成一个首尾相接的等待环',
];

/**
 * 经典演示与死锁预防对照脚本库。
 * 每个场景都通过纯确定性 replay(steps) 执行，保证任意跳步无状态漂移。
 */
export const CLASSIC_SCENARIOS = [
  {
    id: 'classic',
    name: '经典死锁（无预防）',
    tag: '死锁发生',
    layout: 'pair',
    brokenCondition: null,
    summary: 'A、B 逆序交叉申请 R1 / R2，四个必要条件依次点亮并闭合成环。',
    createProcesses: () => [
      { id: 'A', holds: [], waits: [] },
      { id: 'B', holds: [], waits: [] },
    ],
    createResources: () => [
      { id: 'R1', owner: null },
      { id: 'R2', owner: null },
    ],
    actions: CLASSIC_ACTIONS.map(a => ({ ...a, op: 'acquire' })),
    condSteps: COND_STEPS,
    hints: [
      '点 ① 步开始，或者直接按播放。A 会先拿走 R1 —— 这叫"占有"。',
      'A 已持有 R1。让 B 拿走 R2，双方各占一个资源。',
      'R2 在 B 手里，A 只能等。拿着自己的不放、还去要别人的 ——"请求和保持"。',
      '两个进程都在等对方手里的资源，循环等待闭合成环 —— 四个条件齐了。',
      '死锁已发生。可以倒回去重放，或去"检测与恢复"看怎么救。',
    ],
    finalVerdict: '死锁发生：A 占着 R1 等 R2，B 占着 R2 等 R1，循环等待闭环，两个进程永远卡住。',
  },
  {
    id: 'ordered',
    name: '预防：资源有序分配',
    tag: '破坏循环等待',
    layout: 'pair',
    brokenCondition: 4,
    summary: '强制所有进程按编号升序申请（先 R1 后 R2）。B 不能跳过 R1 先拿 R2，环路在数学上不可能形成。',
    createProcesses: () => [
      { id: 'A', holds: [], waits: [] },
      { id: 'B', holds: [], waits: [] },
    ],
    createResources: () => [
      { id: 'R1', owner: null },
      { id: 'R2', owner: null },
    ],
    actions: [
      { label: '① A 申请 R1', op: 'acquire', p: 'A', r: 'R1', desc: 'A 按序先申请编号较小的 R1，成功占有。' },
      { label: '② B 按序申请 R1', op: 'acquire', p: 'B', r: 'R1', desc: '按编号规则，B 必须先要 R1（禁止先抢 R2），因此安全等待。' },
      { label: '③ A 申请 R2 并完成', op: 'acquire', p: 'A', r: 'R2', desc: 'R2 保持空闲，A 顺利拿到 R2，集齐全部所需资源！' },
      { label: '④ A 释放全部 → B 运行', op: 'release_all', p: 'A', desc: 'A 执行完毕释放 R1、R2，等待中的 B 接管 R1 并继续完成。' },
    ],
    condSteps: [[1], [1, 3], [1, 3], [1]],
    hints: [
      '开启「资源有序分配」：规定编号 R1 < R2，进程必须按升序申请资源。',
      'A 已拿 R1。接下来 B 也需要 R1 和 R2，但规则禁止它先拿编号更大的 R2。',
      'B 只能排队等 R1，绝不占着 R2 形成反向等待边——循环等待被彻底破坏。',
      'A 轻松取得空闲的 R2，凑齐所有资源后执行完毕。',
      '预防成功！A 释放全部资源后由 B 接手执行，系统全程无死锁。',
    ],
    finalVerdict: '预防成功：按资源编号升序申请从根源破坏了「循环等待」，所有进程都能顺序完成。',
  },
  {
    id: 'atomic',
    name: '预防：一次性静态申请',
    tag: '破坏请求和保持',
    layout: 'pair',
    brokenCondition: 2,
    summary: '进程启动前必须原子性申请全部所需资源；只要缺任意一个，就一份也不占，直接等待。',
    createProcesses: () => [
      { id: 'A', holds: [], waits: [] },
      { id: 'B', holds: [], waits: [] },
    ],
    createResources: () => [
      { id: 'R1', owner: null },
      { id: 'R2', owner: null },
    ],
    actions: [
      { label: '① A 原子申请 {R1, R2}', op: 'acquire_all', p: 'A', rs: ['R1', 'R2'], desc: 'R1、R2 均空闲，A 一次性拿齐全部资源进入运行。' },
      { label: '② B 原子申请 {R1, R2}', op: 'acquire_all', p: 'B', rs: ['R1', 'R2'], desc: '资源不足，B 保持“零占有”等待，不出现边占边等。' },
      { label: '③ A 执行完毕释放全部', op: 'release_all', p: 'A', desc: 'A 释放 R1、R2，系统自动唤醒等待全部资源的 B。' },
      { label: '④ B 原子获得并完成', op: 'acquire_all', p: 'B', rs: ['R1', 'R2'], desc: 'B 一次性拿到 R1、R2，执行结束，全程未发生死锁。' },
    ],
    condSteps: [[1], [1, 3], [1], [1]],
    hints: [
      '开启「一次性静态申请」：要拿就全拿，拿不齐就一个也不占。',
      'A 一次性拿到 R1 和 R2，不存在“拿着部分资源再伸手要”的中间态。',
      'B 申请 {R1, R2} 失败时保持空手等待，「请求和保持」条件被破坏。',
      'A 执行完毕释放全部资源，不再有任何进程阻碍 B。',
      '预防成功！B 拿到全部资源顺利完成。代价是资源利用率降低、可能产生饥饿。',
    ],
    finalVerdict: '预防成功：一次性原子申请破坏了「请求和保持」，代价值得注意——资源利用率偏低。',
  },
  {
    id: 'dining_deadlock',
    name: '哲学家就餐 · 死锁版',
    tag: '5 进程环形死锁',
    layout: 'ring',
    brokenCondition: null,
    summary: '5 位哲学家同时先拿左手筷子，再拿右手筷子，最终构成 5 节点对称循环等待。',
    createProcesses: () => ['P0', 'P1', 'P2', 'P3', 'P4'].map(id => ({ id, holds: [], waits: [] })),
    createResources: () => ['C0', 'C1', 'C2', 'C3', 'C4'].map(id => ({ id, owner: null })),
    actions: [
      { label: '① P0~P2 拿起左筷 C0~C2', op: 'batch_acquire', pairs: [['P0', 'C0'], ['P1', 'C1'], ['P2', 'C2']], desc: 'P0、P1、P2 各自占有左手筷子。' },
      { label: '② P3、P4 拿起左筷 C3、C4', op: 'batch_acquire', pairs: [['P3', 'C3'], ['P4', 'C4']], desc: '全部 5 根筷子已被各占一根，无人能进餐。' },
      { label: '③ P0~P3 伸手拿右筷', op: 'batch_acquire', pairs: [['P0', 'C1'], ['P1', 'C2'], ['P2', 'C3'], ['P3', 'C4']], desc: 'P0 等 C1、P1 等 C2、P2 等 C3、P3 等 C4，形成长等待链。' },
      { label: '④ P4 申请右筷 C0 → 闭环', op: 'acquire', p: 'P4', r: 'C0', desc: 'P4 等待 P0 手里的 C0，5 元循环等待闭环，全员死锁！' },
    ],
    condSteps: [[1], [1], [1, 2, 3], [1, 2, 3, 4]],
    hints: [
      '5 位哲学家围坐一圈，每人需要左右两根筷子才能进餐。',
      '前 3 位哲学家拿起左手筷子（互斥条件生效）。',
      '5 位哲学家各自占有一根筷子，桌面已无空闲筷子。',
      'P0~P3 拿着左筷等待右筷（请求和保持 + 不可剥夺）。',
      '死锁发生！P4 申请 C0 后形成 P0→P1→P2→P3→P4→P0 五元死锁环。',
    ],
    finalVerdict: '死锁发生：5 位哲学家各持左筷互等右筷，形成 5 元闭环（P0→P1→P2→P3→P4→P0）。',
  },
  {
    id: 'dining_prevent',
    name: '哲学家就餐 · 破环预防版',
    tag: '破坏对称等待',
    layout: 'ring',
    brokenCondition: 4,
    summary: 'P0~P3 按编号先拿左筷，P4 改为先拿编号更小的右筷 C0（资源有序），打破环形对称性。',
    createProcesses: () => ['P0', 'P1', 'P2', 'P3', 'P4'].map(id => ({ id, holds: [], waits: [] })),
    createResources: () => ['C0', 'C1', 'C2', 'C3', 'C4'].map(id => ({ id, owner: null })),
    actions: [
      { label: '① P0~P3 拿较小编号左筷', op: 'batch_acquire', pairs: [['P0', 'C0'], ['P1', 'C1'], ['P2', 'C2'], ['P3', 'C3']], desc: 'P0~P3 按编号升序拿走 C0~C3，C4 保持空闲。' },
      { label: '② P0~P2 等右筷，P4 反向等 C0', op: 'batch_acquire', pairs: [['P0', 'C1'], ['P1', 'C2'], ['P2', 'C3'], ['P4', 'C0']], desc: '与死锁版同条件：P0~P2 均等右筷，唯独 P4 按编号升序先等 C0 而放弃占 C4，对称环被打破！' },
      { label: '③ P3 拿走空闲 C4 并进餐', op: 'acquire', p: 'P3', r: 'C4', desc: '由于 P4 未占 C4，P3 拿齐 C3、C4 成为首位顺利进餐的哲学家！' },
      { label: '④ P3 放下筷子 → 自动唤醒 P2', op: 'release_all', p: 'P3', desc: 'P3 吃完释放 C3、C4，等待 C3 的 P2 立刻接管 C3 拿齐双筷，整条等待链连锁解锁。' },
    ],
    condSteps: [[1], [1, 2, 3], [1, 2, 3], [1, 3]],
    hints: [
      '哲学家就餐破环方案：所有人必须先拿编号更小的筷子（P4 先拿 C0 而非 C4）。',
      'P0~P3 依次拿起 C0~C3，注意 C4 此时依然空闲。',
      '关键对照：P0~P2 同样在等右筷，但 P4 改为先等更小的 C0、不占 C4——循环等待被彻底破坏！',
      'P3 拿到空闲的 C4，凑齐双筷顺利进餐。',
      '预防成功！P3 释放 C3、C4 后，等待中的 P2 立即接管 C3 开始进餐，全员可依次完成。',
    ],
    finalVerdict: '预防成功：仅改变 P4 的申请顺序（按编号升序），就彻底打破 5 元循环等待。',
  },
];

// 银行家算法默认矩阵（5×4 储备，默认界面取前 3×3）。
export const BANKER_DEFAULTS = {
  max: [[7, 5, 3, 2], [3, 2, 2, 1], [9, 0, 2, 3], [2, 2, 2, 1], [4, 3, 3, 2]],
  allocation: [[1, 1, 0, 0], [2, 0, 0, 1], [3, 0, 2, 0], [1, 1, 1, 0], [0, 0, 2, 1]],
  available: [4, 4, 4, 4],
};

/** 银行家算法教学案例库：一键切换常见教材/考题矩阵。 */
export const BANKER_PRESETS = [
  {
    id: 'default_3x3',
    name: '课程默认 3×3',
    desc: '2 条安全路径；P1(1,0,0) 安全批准，P2(4,0,0) 不安全回滚。',
    n: 3,
    m: 3,
    max: [[7, 5, 3], [3, 2, 2], [9, 0, 2]],
    allocation: [[1, 1, 0], [2, 0, 0], [3, 0, 2]],
    available: [4, 4, 4],
  },
  {
    id: 'osc_5x3',
    name: '恐龙书经典 5×3',
    desc: 'Silberschatz 教材原题（总资源 10,5,7，Available 3,3,2），经典安全序列 P1→P3→P4→P0→P2。',
    n: 5,
    m: 3,
    max: [[7, 5, 3], [3, 2, 2], [9, 0, 2], [2, 2, 2], [4, 3, 3]],
    allocation: [[0, 1, 0], [2, 0, 0], [3, 0, 2], [2, 1, 1], [0, 0, 2]],
    available: [3, 3, 2],
  },
  {
    id: 'knife_edge',
    name: '临界安全陷阱',
    desc: 'Available 表面充裕，但仅剩 1 条安全通道；任意错误批准都将滑入不安全区。',
    n: 4,
    m: 3,
    max: [[6, 4, 3], [3, 2, 2], [5, 3, 3], [4, 3, 2]],
    allocation: [[2, 1, 1], [2, 1, 1], [1, 1, 1], [1, 0, 1]],
    available: [1, 1, 1],
  },
];

/**
 * 按指定规模生成银行家矩阵。
 * @param {number} n 进程数
 * @param {number} m 资源数
 */
export function makeBankerData(n, m) {
  const max = [];
  const allocation = [];

  for (let i = 0; i < n; i++) {
    max[i] = [];
    allocation[i] = [];
    for (let j = 0; j < m; j++) {
      max[i][j] = BANKER_DEFAULTS.max[i]?.[j] ?? 3;
      allocation[i][j] = BANKER_DEFAULTS.allocation[i]?.[j] ?? 0;
    }
  }

  const available = Array.from({ length: m }, (_, j) => BANKER_DEFAULTS.available[j] ?? 2);
  return { n, m, max, allocation, available };
}

export const createClassicProcesses = () => [
  { id: 'A', holds: null, waits: null, x: 200, y: 84 },
  { id: 'B', holds: null, waits: null, x: 520, y: 84 },
];

export const createClassicResources = () => [
  { id: 'R1', owner: null, x: 290, y: 252 },
  { id: 'R2', owner: null, x: 430, y: 252 },
];

/** 自由配置初始状态（含轻量 PCB 属性，兼容单/多实例字段）。 */
export const createFreeProcesses = () => [
  { id: 'A', holds: [], waits: [], priority: 5, cpuTime: 240, totalTime: 1000 },
  { id: 'B', holds: [], waits: [], priority: 3, cpuTime: 620, totalTime: 1000 },
];

export const createFreeResources = () => [
  { id: 'R1', owner: null, instances: 1, owners: [] },
  { id: 'R2', owner: null, instances: 1, owners: [] },
];

/** 自由配置一键教学场景库（由浅入深：经典双环 → 三元悬挂 → 多实例反例/真死锁 → 双环代价 → 哲学家 5×5）。 */
export const FREE_PRESETS = [
  {
    id: 'basic_deadlock',
    name: '经典 A↔B 死锁',
    badge: '入门',
    desc: '最简双进程双资源死锁：A 持 R1 等 R2，B 持 R2 等 R1，适合快速上手体验检测与恢复。',
    create: () => ({
      processes: [
        { id: 'A', holds: ['R1'], waits: ['R2'], priority: 5, cpuTime: 240, totalTime: 1000 },
        { id: 'B', holds: ['R2'], waits: ['R1'], priority: 3, cpuTime: 620, totalTime: 1000 },
      ],
      resources: [
        { id: 'R1', instances: 1, owners: ['A'], owner: 'A' },
        { id: 'R2', instances: 1, owners: ['B'], owner: 'B' },
      ],
    }),
  },
  {
    id: 'multi_cycle_safe',
    name: '多实例 · 有环非死锁',
    badge: '必看反例',
    desc: '经典教材反例：R1、R2 各 2 实例，等待图含 P1↔P3 环，但 P2/P4 可先完成并化简，系统实际无死锁！',
    create: () => ({
      processes: [
        { id: 'P1', holds: ['R2'], waits: ['R1'], priority: 6, cpuTime: 400, totalTime: 1000 },
        { id: 'P2', holds: ['R1'], waits: [], priority: 4, cpuTime: 820, totalTime: 1000 },
        { id: 'P3', holds: ['R1'], waits: ['R2'], priority: 7, cpuTime: 350, totalTime: 1000 },
        { id: 'P4', holds: ['R2'], waits: [], priority: 5, cpuTime: 760, totalTime: 1000 },
      ],
      resources: [
        { id: 'R1', instances: 2, owners: ['P2', 'P3'], owner: 'P2' },
        { id: 'R2', instances: 2, owners: ['P1', 'P4'], owner: 'P1' },
      ],
    }),
  },
  {
    id: 'multi_deadlock',
    name: '多实例 · 真实死锁',
    badge: '矩阵不可化简',
    desc: 'R1、R2 各 2 实例，4 个进程全部互相请求对方持有的资源，矩阵无法化简，确认全员死锁。',
    create: () => ({
      processes: [
        { id: 'P1', holds: ['R2'], waits: ['R1'], priority: 8, cpuTime: 780, totalTime: 1000 },
        { id: 'P2', holds: ['R1'], waits: ['R2'], priority: 2, cpuTime: 140, totalTime: 1000 },
        { id: 'P3', holds: ['R1'], waits: ['R2'], priority: 6, cpuTime: 520, totalTime: 1000 },
        { id: 'P4', holds: ['R2'], waits: ['R1'], priority: 5, cpuTime: 360, totalTime: 1000 },
      ],
      resources: [
        { id: 'R1', instances: 2, owners: ['P2', 'P3'], owner: 'P2' },
        { id: 'R2', instances: 2, owners: ['P1', 'P4'], owner: 'P1' },
      ],
    }),
  },
  {
    id: 'two_groups_pcb',
    name: '双环死锁 · 代价对比',
    badge: '恢复实验',
    desc: 'A↔B 与 C↔D 两组独立死锁，刻意拉开各进程持有数、优先级与已运行时间，适合对比 4 种恢复策略。',
    create: () => ({
      processes: [
        { id: 'A', holds: ['R1', 'R5'], waits: ['R2'], priority: 9, cpuTime: 860, totalTime: 1000 },
        { id: 'B', holds: ['R2'], waits: ['R1'], priority: 2, cpuTime: 120, totalTime: 1000 },
        { id: 'C', holds: ['R3'], waits: ['R4'], priority: 7, cpuTime: 740, totalTime: 1000 },
        { id: 'D', holds: ['R4'], waits: ['R3'], priority: 3, cpuTime: 180, totalTime: 1000 },
      ],
      resources: [
        { id: 'R1', instances: 1, owners: ['A'], owner: 'A' },
        { id: 'R2', instances: 1, owners: ['B'], owner: 'B' },
        { id: 'R3', instances: 1, owners: ['C'], owner: 'C' },
        { id: 'R4', instances: 1, owners: ['D'], owner: 'D' },
        { id: 'R5', instances: 1, owners: ['A'], owner: 'A' },
      ],
    }),
  },
  {
    id: 'hanging_waiter',
    name: '三元环 + 悬挂等待',
    badge: 'SCC 边界',
    desc: 'A→B→C→A 构成三元死锁环，D 等待 B 持有的 R2 但不在环内，直观演示 SCC 如何区分死锁核与阻塞进程。',
    create: () => ({
      processes: [
        { id: 'A', holds: ['R1'], waits: ['R2'], priority: 5, cpuTime: 300, totalTime: 1000 },
        { id: 'B', holds: ['R2'], waits: ['R3'], priority: 8, cpuTime: 720, totalTime: 1000 },
        { id: 'C', holds: ['R3'], waits: ['R1'], priority: 4, cpuTime: 190, totalTime: 1000 },
        { id: 'D', holds: [], waits: ['R2'], priority: 6, cpuTime: 90, totalTime: 1000 },
      ],
      resources: [
        { id: 'R1', instances: 1, owners: ['A'], owner: 'A' },
        { id: 'R2', instances: 1, owners: ['B'], owner: 'B' },
        { id: 'R3', instances: 1, owners: ['C'], owner: 'C' },
      ],
    }),
  },
  {
    id: 'dining_free',
    name: '哲学家就餐 5×5',
    badge: '经典并发',
    desc: '5 个哲学家各持 1 根筷子等待相邻筷子，构成 5 元大环，可直接切去「检测与恢复」拆环。',
    create: () => ({
      processes: [
        { id: 'P0', holds: ['C0'], waits: ['C1'], priority: 5, cpuTime: 200, totalTime: 1000 },
        { id: 'P1', holds: ['C1'], waits: ['C2'], priority: 7, cpuTime: 510, totalTime: 1000 },
        { id: 'P2', holds: ['C2'], waits: ['C3'], priority: 3, cpuTime: 110, totalTime: 1000 },
        { id: 'P3', holds: ['C3'], waits: ['C4'], priority: 8, cpuTime: 690, totalTime: 1000 },
        { id: 'P4', holds: ['C4'], waits: ['C0'], priority: 4, cpuTime: 340, totalTime: 1000 },
      ],
      resources: [
        { id: 'C0', instances: 1, owners: ['P0'], owner: 'P0' },
        { id: 'C1', instances: 1, owners: ['P1'], owner: 'P1' },
        { id: 'C2', instances: 1, owners: ['P2'], owner: 'P2' },
        { id: 'C3', instances: 1, owners: ['P3'], owner: 'P3' },
        { id: 'C4', instances: 1, owners: ['P4'], owner: 'P4' },
      ],
    }),
  },
];

export const MAX_FREE_PROCESSES = 8;
export const MAX_FREE_RESOURCES = 8;
