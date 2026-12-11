// SPDX-License-Identifier: Apache-2.0
/**
 * 根组件：一级导航 + 三阶段切换 + 跨阶段共享状态。
 *
 * 顶部只有「死锁仿真器 / 银行家算法」两个一级入口；
 * 死锁仿真器内部再分「经典演示 → 自由配置 → 检测与恢复」三个阶段。
 * 自由配置的进程/资源状态放在这里，检测与恢复直接复用，不需要复制数据。
 */
import { useState } from 'react';
import ClassicDemo from './components/ClassicDemo';
import FreeSimulator from './components/FreeSimulator';
import BankerAlgorithm from './components/BankerAlgorithm';
import DetectRecover from './components/DetectRecover';
import { createFreeProcesses, createFreeResources } from './domain/presets';

// 每个阶段的标题、说明和模块编号；切换子模式时只换文案，不重建组件。
const STAGE_META = {
  classic: {
    eyebrow: '模块 01', tag: '死锁发生',
    title: '死锁仿真器',
    desc: '四步走完死锁发生的四个必要条件：一步一个动作，画布上直接看见「持有 → 等待 → 成环」。',
  },
  free: {
    eyebrow: '模块 01', tag: '死锁发生',
    title: '死锁仿真器',
    desc: '自己加进程、加资源、配申请顺序，底层实时检测死锁。造的这张图会原样交给「检测与恢复」。',
  },
  detect: {
    eyebrow: '模块 03', tag: '死锁检测与恢复',
    title: '检测与恢复',
    desc: '读的是刚才自由配置那张图的实时状态：用图论找环定位死锁，再对比两种恢复策略的代价。',
  },
};

export default function App() {
  // tab 控制一级入口，subMode 控制死锁仿真器内部的三个阶段。
  const [tab, setTab] = useState('happen');
  const [subMode, setSubMode] = useState('classic');

  // 自由配置与检测恢复共用这一份状态，保证切换阶段后画布完全一致。
  const [freeProcesses, setFreeProcesses] = useState(createFreeProcesses);
  const [freeResources, setFreeResources] = useState(createFreeResources);

  const meta = STAGE_META[subMode];

  // 切换阶段时统一回到「死锁仿真器」一级入口。
  function goStage(mode) {
    setSubMode(mode);
    setTab('happen');
  }

  // 点顶部「死锁仿真器」：如果刚才在检测阶段，回到自由配置；否则停留在原阶段。
  function backToSimulator() {
    setSubMode(m => (m === 'detect' ? 'free' : m));
    setTab('happen');
  }

  return (
    <>
      {/* 顶部：品牌 + 一级导航 + 运行状态 */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden="true">
              <circle cx="4.2" cy="4.2" r="2.3" fill="#fff" />
              <circle cx="12.8" cy="12.8" r="2.3" fill="#fff" />
              <path d="M5.9 5.9 11.1 11.1" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" opacity=".9" />
            </svg>
          </div>
          <div className="brand-text">
            <h1>死锁实验室</h1>
            <p>操作系统死锁可视化</p>
          </div>
        </div>

        <nav className="tabs">
          <button className={'tab' + (tab === 'happen' ? ' active' : '')} onClick={backToSimulator}>死锁仿真器</button>
          <button className={'tab' + (tab === 'banker' ? ' active' : '')} onClick={() => setTab('banker')}>银行家算法</button>
        </nav>

        <div className="topbar-meta">
          <span className="meta-chip"><i />本地运行 · 无后端</span>
        </div>
      </header>

      <main className="shell">
        {/* 模块 01/03：经典演示、自由配置、检测与恢复共用一块 panel */}
        <section id="happen" className={'panel' + (tab === 'happen' ? ' active' : '')}>
          <div className="intro">
            <div className="intro-main">
              <div className="eyebrow"><b>{meta.eyebrow}</b>{meta.tag}</div>
              <h2>{meta.title}</h2>
              <p>{meta.desc}</p>
            </div>
            <div className="mode-switch">
              <button className={'mode-btn' + (subMode === 'classic' ? ' active' : '')}
                onClick={() => goStage('classic')}>经典演示</button>
              <button className={'mode-btn' + (subMode === 'free' ? ' active' : '')}
                onClick={() => goStage('free')}>自由配置</button>
              <button className={'mode-btn' + (subMode === 'detect' ? ' active' : '')}
                onClick={() => goStage('detect')}>检测与恢复</button>
            </div>
          </div>

          {/* 三个子面板始终挂载，用 active 控制显示/隐藏，保留各自状态 */}
          <ClassicDemo active={subMode === 'classic'} />
          <FreeSimulator
            active={subMode === 'free'}
            processes={freeProcesses} resources={freeResources}
            setProcesses={setFreeProcesses} setResources={setFreeResources} />
          <DetectRecover
            active={subMode === 'detect'}
            processes={freeProcesses} resources={freeResources}
            setProcesses={setFreeProcesses} setResources={setFreeResources}
            onBackToFree={() => setSubMode('free')} />
        </section>

        {/* 模块 02：银行家算法是独立入口 */}
        <BankerAlgorithm active={tab === 'banker'} />
      </main>

      <footer>
        <p>React + Vite · Apache-2.0 · 源码与文档见仓库根目录</p>
      </footer>
    </>
  );
}