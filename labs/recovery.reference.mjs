// SPDX-License-Identifier: Apache-2.0
/**
 * pickVictim 的参考实现。
 *
 * 全局只挑一个受害者：在所有权重里找 holds.length 最小；
 * 并列时组序号小的优先，同组内 cycle 位置靠前的优先。
 * 返回 released 副本，避免调用方修改原进程数据。
 */
export function pickVictim(groups, processes) {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  const byId = new Map(processes.map(p => [p.id, p]));
  let best = null;

  groups.forEach((group, groupIndex) => {
    const order = group.cycle?.length ? group.cycle : group.nodes;
    order.forEach((id, pos) => {
      const p = byId.get(id);
      if (!p) return;
      const holds = Array.isArray(p.holds) ? p.holds : [];
      const cand = { groupIndex, victim: id, released: [...holds], n: holds.length, pos };
      if (!best) { best = cand; return; }
      if (cand.n < best.n) { best = cand; return; }
      if (cand.n === best.n && (cand.groupIndex < best.groupIndex ||
          (cand.groupIndex === best.groupIndex && cand.pos < best.pos))) {
        best = cand;
      }
    });
  });

  return best ? { groupIndex: best.groupIndex, victim: best.victim, released: best.released } : null;
}
