// SPDX-License-Identifier: Apache-2.0
/**
 * 根组件：一级导航 + 四阶段切换 + 深浅主题 + Sonner 风格通知 + 跨阶段共享状态。
 *
 * 顶部保持「死锁仿真器 / 银行家算法」两个一级入口；
 * 死锁仿真器内部按教学链路分为：
 *   「经典演示（含预防对照） → 自由配置（单/多实例） → 检测与恢复（多维代价） → 实验闯关（自动判题）」。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import ClassicDemo from './features/simulator/ClassicDemo';
import FreeSimulator from './features/simulator/FreeSimulator';
import DetectRecover from './features/simulator/DetectRecover';
import BankerAlgorithm from './features/banker/BankerAlgorithm';
import LabChallenges from './features/labs/LabChallenges';
import Icon from './components/Icon';
import ToastHost from './components/ToastHost';
import { createFreeProcesses, createFreeResources, makeBankerData } from './domain/presets';

const STAGE_META = {
  classic: {
    eyebrow: '模块 01',
    tag: '死锁发生与预防',
    title: '死锁仿真器',
    desc: '对照「无预防死锁」与「资源有序 / 一次性申请 / 哲学家破环」，直观观察四个必要条件如何成立或被打破。',
  },
  free: {
    eyebrow: '模块 01',
    tag: '单 / 多实例建模',
    title: '死锁仿真器',
    desc: '自由配置进程、多实例资源与申请顺序，实时对比「等待图 Tarjan 找环」与「多实例 RAG 矩阵化简」，支持撤销与场景快照。',
  },
  detect: {
    eyebrow: '模块 03',
    tag: '死锁检测与恢复',
    title: '检测与恢复',
    desc: '直接读取自由配置的实时状态：支持单实例 SCC 与多实例矩阵化简，按多维 PCB 代价模型对比撤销进程与抢占资源。',
  },
  lab: {
    eyebrow: '模块 04',
    tag: '课程实验与评测',
    title: '实验闯关中心',
    desc: '紧扣操作系统课程实验：实时自动校验你在仿真器与银行家模块构造的系统状态，并支持浏览器端一键运行算法验收套件。',
  },
};

export default function App() {
  const [tab, setTab] = useState('happen');
  const [subMode, setSubMode] = useState('classic');
  const [theme, setTheme] = useState('light');

  const [freeProcesses, setFreeProcesses] = useState(createFreeProcesses);
  const [freeResources, setFreeResources] = useState(createFreeResources);
  const [recoveryEvents, setRecoveryEvents] = useState([]);
  const [bankerSnapshot, setBankerSnapshot] = useState(() => makeBankerData(3, 3));

  const [toasts, setToasts] = useState([]);
  const toastSeq = useRef(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const dismissToast = useCallback(id => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const notify = useCallback((text, tone = 'info') => {
    if (!text) return;
    const id = ++toastSeq.current;
    setToasts(prev => [...prev.slice(-2), { id, text, tone }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3200);
  }, []);

  const meta = STAGE_META[subMode] || STAGE_META.classic;

  const goStage = useCallback(mode => {
    if (mode === 'banker') {
      setTab('banker');
      return;
    }
    setSubMode(mode);
    setTab('happen');
  }, []);

  function backToSimulator() {
    setSubMode(m => (m === 'detect' || m === 'lab' ? 'free' : m));
    setTab('happen');
  }

  const recordRecoveryEvent = useCallback(evt => {
    setRecoveryEvents(prev => [...prev.slice(-19), evt]);
  }, []);

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <svg width="20" height="20" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <path d="M12.5 15.5a6 6 0 0 1 10.6-2.4" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M21.2 10.5l2.4 2.7-3.5.5" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M23.5 20.5a6 6 0 0 1-10.6 2.4" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity=".92" />
              <path d="M14.8 25.5l-2.4-2.7 3.5-.5" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" opacity=".92" />
              <circle cx="11.8" cy="18" r="2.5" fill="#fff" />
              <circle cx="24.2" cy="18" r="2.5" fill="#BAE6FD" />
            </svg>
          </div>
          <div className="brand-text">
            <h1>LockLab · 死锁实验室</h1>
            <p>操作系统死锁仿真与课程实验平台</p>
          </div>
        </div>

        <nav className="tabs">
          <button className={'tab' + (tab === 'happen' ? ' active' : '')} onClick={backToSimulator}>死锁仿真器</button>
          <button className={'tab' + (tab === 'banker' ? ' active' : '')} onClick={() => setTab('banker')}>银行家算法</button>
        </nav>

        <div className="topbar-meta">
          <button
            type="button"
            className="theme-toggle"
            id="theme-toggle"
            onClick={() => setTheme(t => (t === 'light' ? 'dark' : 'light'))}
            aria-label={theme === 'light' ? '切换深色主题' : '切换浅色主题'}
            title={theme === 'light' ? '切换深色 OLED 主题' : '切换浅色主题'}
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={14} />
            <span>{theme === 'light' ? '深色' : '浅色'}</span>
          </button>
          <span className="meta-chip"><i />纯前端离线 · 实时引擎</span>
        </div>
      </header>

      <main className="shell">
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
              <button className={'mode-btn' + (subMode === 'lab' ? ' active' : '')}
                onClick={() => goStage('lab')}>实验闯关</button>
            </div>
          </div>

          <ClassicDemo active={tab === 'happen' && subMode === 'classic'} theme={theme} notify={notify} onGoStage={goStage} />
          <FreeSimulator
            active={tab === 'happen' && subMode === 'free'}
            theme={theme}
            notify={notify}
            processes={freeProcesses}
            resources={freeResources}
            setProcesses={setFreeProcesses}
            setResources={setFreeResources}
            onGoDetect={() => goStage('detect')}
          />
          <DetectRecover
            active={tab === 'happen' && subMode === 'detect'}
            theme={theme}
            notify={notify}
            processes={freeProcesses}
            resources={freeResources}
            setProcesses={setFreeProcesses}
            setResources={setFreeResources}
            onBackToFree={() => setSubMode('free')}
            onRecoveryRecord={recordRecoveryEvent}
          />
          <LabChallenges
            active={tab === 'happen' && subMode === 'lab'}
            notify={notify}
            freeProcesses={freeProcesses}
            freeResources={freeResources}
            recoveryEvents={recoveryEvents}
            bankerSnapshot={bankerSnapshot}
            onNavigate={goStage}
            onLoadFreeState={(ps, rs) => {
              setFreeProcesses(ps);
              setFreeResources(rs);
            }}
          />
        </section>

        <BankerAlgorithm active={tab === 'banker'} notify={notify} onSnapshotChange={setBankerSnapshot} />
      </main>

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
