# 改动索引

本文档按模块整理提交历史与验证命令。当前目录原先没有 `.git`，为了提交与评审，按功能边界重新初始化了仓库；下面的提交是整理后的逻辑历史，不是开发过程中的原始时间线。

## 1. 提交历史

| 提交 | 类型 | 内容 |
|---|---|---|
| `8d5b605` | chore | 初始化 Vite + React 工程：`package.json`、`package-lock.json`、`index.html`、Vite 配置、Dockerfile、nginx、许可证 |
| `e37e140` | feat | 实现死锁仿真、银行家算法、检测与恢复；包含 Canvas 渲染、中文注释、favicon、窄屏单栏布局 |
| `d93a90f` | test | 算法对拍 33 项、端到端 69 项、浏览器压测 12 项；新增窄屏银行家单栏断言 |
| `2855675` | feat(labs) | 学生练习骨架、参考实现、23 项验收测例 |
| `aa5084a` | docs | 设计文档、实验指导书、需求方案、AI 使用披露、许可证说明、本索引 |
| `66b6e14` | docs | 补全改动索引中的文档提交号 |
| `c548222` | docs | 补充参考实现注释并对齐实验任务编号 |
| `397be95` | docs | 修正提交仓库地址 |
| `9f5f154` | chore | 增加 `.nvmrc`（Node 22），与 Dockerfile 对齐 |
| `d9c9e75` | docs | 补充相关工作分析、改进说明与关键代码走读 |
| `d47b04d` | docs | 声明 AI 工具与模型、补充提交信息规范 |
| `5f5b2b3` | docs | 更新提交索引哈希 |
| `1a99d4e` | chore | 明确源码 Apache-2.0、文档/PPT/视频 CC BY-SA 4.0 |

查看当前历史：

```bash
git log --oneline --decorate
```

## 2. 功能索引

### 2.1 死锁发生

| 功能 | 主要文件 | 说明 |
|---|---|---|
| 经典四步演示 | `src/components/ClassicDemo.jsx` | 按步骤重放 A/B 互抢 R1/R2，点亮四个必要条件 |
| 播放控制 | `ClassicDemo.jsx` | 播放/暂停、单步、进度条、0.5×/1×/2× |
| 键盘快捷键 | `ClassicDemo.jsx` | 空格播放，左右方向键单步 |
| 自由配置 | `src/components/FreeSimulator.jsx` | 添加进程/资源，申请/释放，节点浮条 |
| 实时检测 | `src/domain/deadlock.js` | 等待图 + Tarjan SCC，画布标红 |
| 画布渲染 | `src/rendering/canvas.js` | 网格、节点、边、光晕、死锁印章、DPR |

### 2.2 死锁避免

| 功能 | 主要文件 | 说明 |
|---|---|---|
| Need 计算 | `src/domain/banker.js` | `Max − Allocation`，负数夹 0 |
| 安全性检查 | `banker.js` | Work / Finish / Sequence，迭代扫描 |
| 全部安全序列 | `banker.js` | 回溯 DFS，界面最多 120 条，硬上限 5000 |
| 请求与回滚 | `src/components/BankerAlgorithm.jsx` | 先试分配，安全才提交 |
| 伪代码高亮 | `BankerAlgorithm.jsx`、`PseudoCode.jsx` | 逐行显示 COMMIT / ROLLBACK |
| 路径折叠 | `BankerAlgorithm.jsx` | 默认 5 条，可展开/收起 |

### 2.3 检测与恢复

| 功能 | 主要文件 | 说明 |
|---|---|---|
| 读取共享状态 | `src/App.jsx`、`DetectRecover.jsx` | 与自由配置共用同一份进程/资源 |
| 撤销进程 | `DetectRecover.jsx` | 每组选持有资源最少的受害者 |
| 抢占资源 | `DetectRecover.jsx` | 每个环抢一条环内等待边 |
| 代价说明 | `DetectRecover.jsx` | 对比两种策略的影响面 |
| 恢复后复检 | `DetectRecover.jsx` | 重新构图，提示剩余死锁组数 |

### 2.4 教学配套

| 功能 | 主要文件 | 说明 |
|---|---|---|
| 学生骨架 | `labs/*.student.mjs` | 三个待实现函数 + TODO |
| 参考实现 | `src/domain/*.js`、`labs/recovery.reference.mjs` | 可用于对拍 |
| 验收测例 | `labs/run-tests.mjs` | banker 8 / detector 10 / recovery 5 |
| 实验文档 | `实验指导书.md` | 四个实验、评分、常见问题 |

## 3. 本次整理修复

| 问题 | 处理 | 位置 |
|---|---|---|
| README 测试数量过期（104 / 59） | 改为 114 / 69 | `README.md` |
| 缺少站点图标 | 新增与品牌一致的双节点 favicon | `public/favicon.svg` |
| 缺少 lock 文件，`npm ci` 会失败 | 生成并提交 `package-lock.json` | 根目录 |
| 银行家窄屏仍按 344px 两栏 | 980px 以下改为单栏，并补 e2e 断言 | `styles.css`、`tests/e2e.mjs` |
| 重复 CSS 规则 | 合并 `#banker .stage-split`、`#banker .split-aside`、`.node-pop.up` | `styles.css` |
| 死代码 / 多余参数 | 移除 `NODE_BOX`、`deadlockedNodes`、`accent2`、`readonlyRows`、`editable` | `canvas.js`、`deadlock.js`、`BankerAlgorithm.jsx` |
| 每次渲染重复构图 | `FreeSimulator`、`DetectRecover` 改用 `useMemo` | 两个组件 |
| 同名函数语义混淆 | 本地改为 `pickVictimInGroup`，与 labs 的全局 `pickVictim` 区分 | `DetectRecover.jsx` |
| 源码几乎无注释 | 领域层、渲染层、组件、测试补中文注释；CSS 补分节注释 | `src/`、`tests/` |
| 文档缺失 | 补齐 5 份文档 + 文档许可证 | 根目录 |
| AI 表述不统一 | Dockerfile 改为「AI 辅助完成」，新增披露文档 | `Dockerfile`、`AI-USAGE.md` |

## 4. 验证记录

```bash
npm install
npm run build
npm run test:algo
npm run test:e2e
npm run test:browser
```

最近一次结果：

| 命令 | 结果 |
|---|---|
| `npm run build` | 成功，37 modules，JS 197.34 kB（gzip 64.79 kB） |
| `npm run test:algo` | 33/33 |
| `npm run test:e2e` | 69/69 |
| `npm run test:browser` | 12/12 |
| 合计 | **114/114** |

浏览器测试需要本机安装 Chrome 或 Edge；不在默认位置时用 `CHROME_PATH` 指定。

## 5. 复现方式

```bash
git clone <仓库地址>
cd deadlock-lab
npm ci
npm run test:all
npm run dev
```

容器方式：

```bash
docker build -t deadlock-lab .
docker run -p 8080:80 deadlock-lab
```

## 6. 说明

- `dist/`、`node_modules/`、`tests/e2e-result.json` 已在 `.gitignore` 中排除；
- 文档中的测试数量以当前提交为准；
- 如果后续新增功能，请同步更新本索引和 `README.md` 的测试数量。

## 7. 提交信息规范

每次提交都必须写清楚「改了什么、为什么改、怎么验证」，不能只写 `update`、`fix` 这类无法复盘的信息。

推荐格式：

```text
<type>(<scope>): <一句话摘要>

改动：
- 具体新增/修改/删除的内容

原因 / 影响：
- 为什么改，是否影响已有行为

验证：
- 执行的命令与结果
```

`type` 使用 `feat`、`fix`、`test`、`docs`、`chore` 之一；`scope` 可选，例如 `labs`、`domain`、`ui`。

示例（文档提交）：

```text
docs: 补充相关工作分析与关键代码走读

改动：
- DESIGN.md 增加算法来源、已有工作对比和改进说明
- 增加关键函数实现走读
- README 补充 .nvmrc 用法

原因 / 影响：
- 满足比赛对设计文档「借鉴说明与改进分析」的要求
- 不影响运行时代码

验证：
- 人工通读 DESIGN.md 与 README.md
- npm run test:algo / test:e2e / test:browser 均通过
```

提交前检查：

- [ ] 提交信息能说明新增功能或修复的 Bug；
- [ ] 涉及行为变化时，写清影响范围和回滚方式；
- [ ] 附上实际执行过的验证命令，不写未运行的测试；
- [ ] 文档、注释与代码保持一致。