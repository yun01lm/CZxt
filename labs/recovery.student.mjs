// SPDX-License-Identifier: Apache-2.0
// 学生练习骨架 · 代价最小化恢复
// 实验四任务 A 配套。通过标准：node labs/run-tests.mjs 的 recovery 组 5 项全 PASS。

/**
 * 在所有死锁组里挑一个「代价最小」的受害者来撤销。
 *
 * 规则：
 *  1. 代价定义为「该进程当前持有的资源数量」（holds.length），越少越便宜；
 *  2. 在所有组的所有进程里找全局最小值；
 *  3. 并列时：组序号小的优先；同一组内，代表环 cycle 里位置靠前的优先；
 *  4. 没有死锁（groups 为空）返回 null；
 *  5. 返回的 released 是该进程 holds 的副本（不要直接引用原数组）。
 *
 * 思考（写进报告）：只按「持有资源数」衡量代价合理吗？如果进程已经运行了
 * 很久、或者马上就能完成，代价应该怎么算？需要系统提供哪些额外信息？
 *
 * @param {{nodes:string[], cycle:string[]}[]} groups
 * @param {{id:string, holds:string[], waits:string[]}[]} processes
 * @returns {{groupIndex:number, victim:string, released:string[]} | null}
 */
export function pickVictim(groups, processes) {
  // TODO: 实现
  return null;
}
