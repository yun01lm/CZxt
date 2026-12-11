# 死锁实验室

> 2026 全国大学生计算机系统能力大赛 · 操作系统设计赛（华北赛区）功能挑战赛道
> 题目编号：**proj54** — 面向操作系统课程的操作系统竞赛和实验
> 队伍 ID：T2026142029913809
> 提交仓库：https://gitlab.eduxiji.net/T2026142029913809/project3328605-428900

操作系统死锁的交互式仿真器。把「死锁怎么发生、怎么避免、发生了怎么救」做成能亲手操作的东西，而不是一张静态图。

打开页面就能用：不需要装环境、不需要后端、不需要账号。

## 两个入口、三个阶段

顶部只有两个一级入口：**死锁仿真器** 与 **银行家算法**。检测与恢复不是第三个平行入口，而是死锁仿真器的第三步——它读的就是自由配置那张图的实时状态。

| 入口 / 阶段 | 做什么 |
|---|---|
| 死锁仿真器 · 经典演示 | 四步走完四个必要条件：A、B 互抢资源，画布上逐步点亮「互斥 → 请求和保持 → 不可剥夺 → 循环等待」 |
| 死锁仿真器 · 自由配置 | 自己加进程和资源，点画布节点申请/释放，底层实时检测死锁并给出结论 |
| 死锁仿真器 · 检测与恢复 | 直接读自由配置那张图：等待图找环定位死锁，执行撤销进程或抢占资源，并显示各自的代价 |
| 银行家算法 | 独立的避免策略：n 进程 × m 资源矩阵，Need 自动计算，发请求后走「试分配 → 安全性检查」，安全才批准、不安全回滚 |

后三个阶段共用同一份画布状态：造出死锁后点一下「检测与恢复」，环会立刻标出来；解完点「回自由配置改状态」又能继续改图，不用两个标签页来回切。

## 技术栈

React 18 + Vite 7，原生 Canvas 绘图。运行时依赖只有 `react` 和 `react-dom`，没有 UI 组件库、没有图表库、没有后端。

## 目录结构

```
src/
├── main.jsx                入口，挂载 React
├── App.jsx                 根组件：一级导航 + 三阶段切换 + 跨阶段共享状态
├── styles.css              全局样式（浅色主题，设计令牌收在 :root）
├── domain/                 领域层：纯算法，不碰 UI，可脱离浏览器测试
│   ├── deadlock.js         等待图构建 + Tarjan 强连通分量
│   ├── banker.js           Need 计算 + 安全性检查
│   └── presets.js          预设数据与规模上限
├── rendering/
│   └── canvas.js           Canvas 绘图原语、设备像素比适配、节点布局
└── components/
    ├── ClassicDemo.jsx     经典四步演示
    ├── FreeSimulator.jsx   自由配置仿真器
    ├── BankerAlgorithm.jsx 银行家算法面板
    ├── DetectRecover.jsx   检测与恢复面板
    ├── PseudoCode.jsx      伪代码逐行高亮
    └── useDprTick.js       设备像素比变化时触发画布重绘
labs/                       学生练习骨架（三个待填模块 + 23 项测例）
tests/                      自动化测试（114 项）
```

分层原则：**算法和界面分离**。`domain/` 是纯函数，不知道界面存在；`rendering/` 只负责把数据画出来，不改状态；`components/` 负责交互。

## 运行

需要 Node 18 以上；仓库提供 `.nvmrc`（Node 22），用 nvm 时可以先 `nvm use`。

```bash
npm install
npm run dev        # 开发服务器
npm run build      # 构建到 dist/
npm run preview    # 预览构建产物
```

不用 Node 也可以，容器里有完整环境：

```bash
docker build -t deadlock-lab .
docker run -p 8080:80 deadlock-lab
# 浏览器打开 http://localhost:8080
```

镜像用多阶段构建：Node 阶段编译，nginx 阶段托管静态产物并开启 gzip，最终镜像只有 nginx 和静态文件。

## 测试

共 114 项，浏览器相关的两项需要本机装有 Chrome 或 Edge。

```bash
npm run test:algo      # 算法对拍 + 压测，33 项，纯 Node
npm run test:e2e       # 端到端交互，69 项
npm run test:browser   # 浏览器压测，12 项
npm run test:all       # 三项全跑
```

浏览器相关的脚本会自己构建并起一个临时预览服务，跑完自动关掉，不需要手动开服务器。如果本机浏览器不在默认位置，用环境变量 `CHROME_PATH` 指定。

算法层用「对拍」而不是只断言结果：银行家安全性与回溯搜索比对 3000 组随机矩阵，死锁检测与「枚举子集 × 全排列」的暴力解法比对 800 张随机图，两者都必须零差异。

## 学生练习

`labs/` 里是三份待填的练习骨架，配套 `实验指导书.md` 使用：

```bash
node labs/run-tests.mjs                    # 测你的实现（初始会大面积 FAIL）
node labs/run-tests.mjs --impl=reference   # 测参考实现，确认测例本身没写错
```

| 文件 | 要实现的函数 |
|---|---|
| `detector.student.mjs` | `buildWaitGraph`、`findDeadlockGroups` |
| `banker.student.mjs` | `computeNeed`、`safetyCheck` |
| `recovery.student.mjs` | `pickVictim` |

通过标准：banker 8 项、detector 10 项、recovery 5 项，各组全部 PASS。

## 文档

| 文件 | 内容 |
|---|---|
| `DESIGN.md` | 设计文档：架构、算法实现、测试结果、边界处理 |
| `实验指导书.md` | 面向操作系统课程的实验指导（四个实验、测例、评分、教学建议） |
| `AI-USAGE.md` | AI 工具使用披露 |
| `COMMITS.md` | 改动索引：功能构建与缺陷修复清单、验证命令 |
| `需求方案.md` | 功能需求与选型理由 |

## AI 使用

AI 工具为 **OpenCode**，模型为 **DeepSeek V4.1 Flash**（提供方 `newapi`，模型 ID `deepseek-v4.1-flash-1017`）。仅辅助文档整理、报错排查、测试结果解读与代码审查；核心算法与业务逻辑由作者完成。详细范围见 `AI-USAGE.md`。

## 开源协议

- 源码：Apache License 2.0，见 `LICENSE`
- 文档：CC BY-SA 4.0，见 `LICENSE-DOCS.md`
- 答辩 PPT、演示视频（如提交）：CC BY-SA 4.0，见 `LICENSE-DOCS.md`
