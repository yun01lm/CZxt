// SPDX-License-Identifier: Apache-2.0
/**
 * 应用入口。
 *
 * 用 React 18 的 createRoot 挂载；StrictMode 只在开发环境做额外检查，
 * 生产构建不会重复渲染。
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/index.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);