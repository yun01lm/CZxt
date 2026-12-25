# `labs/` · 学生编程练习包

本目录配套 [`docs/用户说明文档.docx`](../docs/用户说明文档.docx) 实验五（B 部分），提供 4 份独立纯函数填空骨架与 29 项自动判题测例（不依赖 React、DOM 或 `src/`）。

## 验收命令

```bash
node labs/run-tests.mjs                    # 验收学生实现（初始 TODO 状态下 FAIL 属正常）
node labs/run-tests.mjs --impl=reference   # 验收参考实现（29/29 PASS）
```

## 练习清单（29 项）

| 文件 | 待实现函数 | 测例数 | 参考实现对照 |
| --- | --- | ---: | --- |
| `banker.student.mjs` | `computeNeed`、`safetyCheck` | 8 | `src/domain/banker.js` |
| `detector.student.mjs` | `buildWaitGraph`、`findDeadlockGroups` | 10 | `src/domain/deadlock.js` |
| `recovery.student.mjs` | `pickVictim` | 5 | `labs/recovery.reference.mjs` |
| `multi-instance.student.mjs` | `detectMultiInstanceDeadlock` | 6 | `src/domain/deadlock.js` |

## 注意事项

- 请勿修改 `labs/run-tests.mjs`，验收时将以原始测例重跑；
- `findDeadlockGroups` 的代表环起点不限，测例会逐边验证其闭合性与合法性；
- 学生版保持纯函数独立性，不要导入 React 或 `src/`。
