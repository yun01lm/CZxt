// SPDX-License-Identifier: Apache-2.0
/**
 * 预设数据与规模上限。
 *
 * 这里集中放「演示脚本」和「默认矩阵」，组件只负责展示，
 * 改课程案例时不用翻 UI 代码。
 */

// 经典四步：A、B 互抢 R1 / R2，第四步闭合成环。
export const CLASSIC_ACTIONS = [
  { label: '① A 申请 R1', p: 'A', r: 'R1', desc: 'A 拿到 R1，这是"占有"' },
  { label: '② B 申请 R2', p: 'B', r: 'R2', desc: 'B 拿到 R2，双方各持有一个资源' },
  { label: '③ A 申请 R2', p: 'A', r: 'R2', desc: 'R2 在 B 手里，A 开始等待——"请求和保持"' },
  { label: '④ B 申请 R1', p: 'B', r: 'R1', desc: 'R1 在 A 手里，B 也等待——"循环等待"，死锁！' },
];

// 每一步点亮哪些必要条件（下标从 1 开始，对应 CONDITIONS）。
// 第 1 步只点亮互斥；第 3 步 A 持有一个、等待另一个，才点亮请求和保持与不可剥夺。
export const COND_STEPS = [[1], [1], [1, 2, 3], [1, 2, 3, 4]];

export const CONDITIONS = [
  '互斥：一个资源同一时刻只能给一个进程',
  '请求和保持：拿着资源不放，还去要别的',
  '不可剥夺：不能硬抢别人手里的资源',
  '循环等待：形成一个首尾相接的等待环',
];

// 银行家算法的默认矩阵（经典教材 5 进程 × 4 资源例子）。
// 界面默认只取前 3×3；用户把规模调大时用这里的行/列补全。
export const BANKER_DEFAULTS = {
  max: [[7, 5, 3, 2], [3, 2, 2, 1], [9, 0, 2, 3], [2, 2, 2, 1], [4, 3, 3, 2]],
  allocation: [[1, 1, 0, 0], [2, 0, 0, 1], [3, 0, 2, 0], [1, 1, 1, 0], [0, 0, 2, 1]],
  available: [4, 4, 4, 4],
};

/**
 * 按指定规模生成银行家矩阵。
 * 默认值不够用时，Max 补 3、Allocation 补 0、Available 补 2，保证表格始终填满。
 *
 * @param {number} n 进程数
 * @param {number} m 资源数
 * @returns {{n:number, m:number, max:number[][], allocation:number[][], available:number[]}}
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

// 经典演示的画布节点。x / y 是逻辑坐标，Canvas 会按 DPR 缩放。
export const createClassicProcesses = () => [
  { id: 'A', holds: null, waits: null, x: 200, y: 84 },
  { id: 'B', holds: null, waits: null, x: 520, y: 84 },
];

export const createClassicResources = () => [
  { id: 'R1', owner: null, x: 290, y: 252 },
  { id: 'R2', owner: null, x: 430, y: 252 },
];

// 自由配置的初始状态：2 个进程、2 个资源，全部空闲。
export const createFreeProcesses = () => [
  { id: 'A', holds: [], waits: [] },
  { id: 'B', holds: [], waits: [] },
];

export const createFreeResources = () => [
  { id: 'R1', owner: null },
  { id: 'R2', owner: null },
];

// 画布一屏能排下的上限，超过后布局会重叠，所以直接限制添加。
export const MAX_FREE_PROCESSES = 8;
export const MAX_FREE_RESOURCES = 8;