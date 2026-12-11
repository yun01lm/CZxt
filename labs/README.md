# labs · 学生练习骨架

这个目录不是应用，是**实验四的填空题**。三个 `.student.mjs` 里只有函数签名、规则说明和 `TODO`，没有实现；`run-tests.mjs` 是验收测例。

## 怎么用

```bash
# 测你的实现（初始状态会大面积 FAIL，这是故意的）
node labs/run-tests.mjs

# 测参考实现，确认测例本身没写错
node labs/run-tests.mjs --impl=reference
```

参考实现就是仓库的 `src/domain/`：`detector.student.mjs` 对应 `deadlock.js`，`banker.student.mjs` 对应 `banker.js`。**建议先自己写，卡住再看**——实验四考的是你能不能把算法讲清楚，不是能不能复制粘贴。

## 三个文件

| 文件 | 要实现的函数 | 对应实验 |
|---|---|---|
| `detector.student.mjs` | `buildWaitGraph`、`findDeadlockGroups` | 实验三原理 + 实验四 |
| `banker.student.mjs` | `computeNeed`、`safetyCheck` | 实验二原理 + 实验四 |
| `recovery.student.mjs` | `pickVictim` | 实验四任务 B |

## 通过标准

| 组 | 项数 | 全部 PASS 才算完成 |
|---|---|---|
| banker | 8 | Need 计算、安全 / 不安全、空系统、边界 |
| detector | 10 | 建图规则、SCC、代表环合法性、边界 |
| recovery | 5 | 代价最小化选择、并列规则、无死锁 |

`findDeadlockGroups` 返回的 `cycle` **不要求**与参考实现的起点一致，只要是一条真实存在、不重复经过节点的闭合环即可。测例会逐边校验。

## 注意

- 不要修改 `run-tests.mjs` 来「通过」测试，验收时会用原始版本重跑。
- 接线到界面（实验四任务 B）时才动 `src/components/DetectRecover.jsx`，并且要保证 `npm run test:e2e` 仍然全绿。
- 学生版是独立的纯函数文件，不 import React，也不 import `src/`——保持可移植，方便单独评分。
