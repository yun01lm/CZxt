# LockLab · 死锁实验室

> 2026 全国大学生计算机系统能力大赛 · 操作系统设计赛（华北区域赛）功能挑战赛道
> 题目编号：**proj54** — 面向操作系统课程的操作系统竞赛和实验
> 队伍编号：`T2026142029913809` ｜ 仓库：[GitHub](https://github.com/yun01lm/CZxt) · [希冀提交库](https://gitlab.eduxiji.net/T2026142029913809/project3328605-428900)

面向操作系统原理与实验课程的交互式死锁仿真与评测平台，覆盖**死锁发生与预防、银行家算法避免、单/多实例检测与多维代价恢复、课程实验自动判题**完整链路。

## 快速开始（打开即用）

无需安装 Docker、Node.js 或任何本地服务，下载仓库后直接用浏览器双击打开根目录的 **[`deadlock-lab.html`](./deadlock-lab.html)** 即可离线运行全部功能。

如需本地开发、二次构建或运行自动化测试（需 Node.js 18+）：

```bash
npm ci               # 安装开发与构建依赖
npm run dev          # 启动开发服务器
npm run build        # 构建 dist/index.html 并同步更新根目录 deadlock-lab.html
npm run test:all     # 运行全部 176 项自动化测试
```

## 核心功能

顶部设两个一级入口（**死锁仿真器** / **银行家算法**）；死锁仿真器内部含四个共享状态的联动阶段：

| 入口 / 阶段 | 对应知识点 | 主要能力 |
| --- | --- | --- |
| **死锁仿真器 · 经典演示** | 四个必要条件、死锁预防、哲学家就餐 | 5 套场景对照：经典死锁、资源有序分配、一次性静态申请、哲学家就餐 5×5 死锁版与同条件破环版；提供「开始演示」与「下一步：自由配置」引导、倍速/键盘控制、可控动态流（Live/Still）与 PNG 导出 |
| **死锁仿真器 · 自由配置** | 单实例等待图（WFG）、多实例资源分配图（RAG） | 支持 1~4 实例资源配置、6 套由浅入深教学预设（含入门双环与多实例「有环非死锁」反例）、免打字智能命名、画布节点编辑（删节点/调实例自动唤醒等待队列）、撤销重做、JSON 快照与一键直达检测恢复 |
| **死锁仿真器 · 检测与恢复** | Tarjan SCC、RAG 矩阵化简、多维恢复代价 | 直接读取自由配置实时状态；空态支持「一键生成示例死锁」；单/多实例自动切换伪代码；支持 4 种 PCB 代价策略、候选评分表、双策略量化预演与一键回退恢复 |
| **死锁仿真器 · 实验闯关** | 课程实验自动判题 | 6 项梯度交互实验关卡（实时校验仿真器与银行家状态并计分）+ 浏览器端 8 项核心算法一键验收报告 |
| **银行家算法** | 死锁避免、安全序列、试分配回滚 | 支持 1~5 进程 × 1~4 资源编辑与 3 套教材案例（含恐龙书 5×3）；内置「安全/不安全示例」一键填数、`Allocation > Max` 一致性告警、实时同步的逐步推演轨迹（Trace）与全部安全通道枚举 |

全站内置**浅色（Apple Light）/ 深色（OLED Slate）双主题切换**（Canvas 渲染同步适配）、统一线性 SVG 图标库与 Sonner 风格堆叠 Toast 通知。

## 目录结构

运行时仅依赖 `react` 与 `react-dom`（零 UI 组件库、零图表库、零后端），领域层、渲染层与组件层严格解耦：

```text
├── deadlock-lab.html       # 单文件离线即用版（双击运行）
├── vite.config.js          # 含零依赖单文件内联构建插件
├── docs/                   # 项目核心文档（Word 正式文档 + 许可声明）
│   ├── 设计文档.docx        # 8 章标准工程结构系统设计文档（约 20 页，含 11 张 16:9 实景截图）
│   ├── 用户说明文档.docx    # 平台使用指南与 5 个梯度实验手册
│   └── LICENSE-DOCS.md     # 文档与演示材料许可证（CC BY-SA 4.0）
├── media/                  # 多媒体演示素材（PPT / 演示视频）
├── src/
│   ├── main.jsx            # 应用挂载入口
│   ├── App.jsx             # 导航与全站共享状态
│   ├── domain/             # 纯函数领域层（零 React / DOM 依赖）
│   │   ├── deadlock.js     # 等待图、迭代 Tarjan SCC、多实例 RAG 矩阵化简
│   │   ├── banker.js       # Need、安全性检查与 Trace、全安全序列、矩阵校验
│   │   ├── recovery.js     # 多维 PCB 代价评估、撤销与抢占恢复引擎
│   │   ├── presets.js      # 演示脚本与教学案例库
│   │   └── challenges.js   # 实验闯关判题器与浏览器算法验收套件
│   ├── rendering/canvas.js # Canvas 2D 引擎（DPR 适配、多实例、环形布局、流光与导出）
│   ├── hooks/useDprTick.js # React 自定义 Hook（监听跨屏 DPR 变化）
│   ├── components/         # 通用复用组件（PseudoCode / Icon / ToastHost）
│   ├── features/           # 按业务领域划分的功能视图
│   │   ├── simulator/      # 经典演示、自由配置、检测与恢复
│   │   ├── banker/         # 银行家算法
│   │   └── labs/           # 实验闯关中心
│   └── styles/             # 模块化样式（index / tokens / base / stage / modules / responsive）
├── labs/                   # 学生编程练习骨架（4 份纯函数模块 + 29 项验收测例）
└── tests/                  # 架构守护（check-arch）、算法对拍、端到端与浏览器压测
```

## 自动化验证（176 项）

```bash
npm run check:arch     # 架构边界与许可证守护（5 项）
npm run test:algo      # 算法随机对拍与大规模压测（48 项）
npm run test:labs      # 学生实验参考实现核验（29 项）
npm run test:e2e       # 端到端交互、主题切换与 file:// 直开验证（82 项）
npm run test:browser   # 首屏、空闲 rAF、内存与帧率压测（12 项）
```

> 浏览器测试依赖本机 Chrome 或 Edge；非默认安装路径时可通过环境变量 `CHROME_PATH` 指定。

## 学生编程练习

配套 [`docs/用户说明文档.docx`](./docs/用户说明文档.docx) 与 [`labs/README.md`](./labs/README.md)：

```bash
node labs/run-tests.mjs                    # 验收学生实现（banker 8 / detector 10 / recovery 5 / multi 6）
node labs/run-tests.mjs --impl=reference   # 验收参考实现（29/29 PASS）
```

## 文档与开源协议

- [`docs/设计文档.docx`](./docs/设计文档.docx)：8 章标准工程结构的系统设计与实现文档（约 20 页，含 11 张 16:9 实景截图与 AI 使用说明）
- [`docs/用户说明文档.docx`](./docs/用户说明文档.docx)：平台使用指南与面向操作系统课程的 5 个梯度实验手册、评分量规与报告模板
- [`labs/README.md`](./labs/README.md)：学生编程练习指南
- **开源协议**：源代码采用 [Apache License 2.0](./LICENSE)；文档与配套教学材料采用 [CC BY-SA 4.0](./docs/LICENSE-DOCS.md)。
