// SPDX-License-Identifier: Apache-2.0
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 零依赖单文件内联构建插件（实现「零 Docker / 零服务器 / 双击 file:// 打开即用」）。
 *
 * 原理：
 *  1. 浏览器在 file:// 本地协议下会因 CORS 策略拦截 <script type="module" src="...">；
 *  2. 本插件仅在生产构建阶段生效，将 Rollup 输出切为单文件 IIFE，把 CSS、JS 与 SVG 图标
 *     全部内联进单一 HTML（经典 <script> 放于 </body> 前），彻底消除外部资源请求与跨域限制；
 *  3. 同时在项目根目录同步生成可直接双击打开的 deadlock-lab.html，无需安装 Node 或 Docker。
 */
function singleFileOpenAndUse() {
  return {
    name: 'deadlock-lab-single-file',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const htmlAsset = bundle['index.html'];
      if (!htmlAsset || htmlAsset.type !== 'asset') return;

      const jsChunks = [];
      const cssAssets = [];

      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && item.isEntry) {
          jsChunks.push({ fileName, code: item.code });
        } else if (item.type === 'asset' && fileName.endsWith('.css')) {
          cssAssets.push({ fileName, source: String(item.source) });
        }
      }

      let html = String(htmlAsset.source);

      // 内联站点图标，避免 file:// 下外链 SVG 丢失
      try {
        const svgRaw = readFileSync(resolve(process.cwd(), 'public/favicon.svg'), 'utf8').trim();
        const dataUri = `data:image/svg+xml,${encodeURIComponent(svgRaw)}`;
        html = html.replace(
          /<link[^>]+rel=["']icon["'][^>]*>/i,
          `<link rel="icon" type="image/svg+xml" href="${dataUri}" />`,
        );
      } catch {
        // 找不到 favicon.svg 时保持原标签
      }

      // 移除 Vite 注入的外链 module 脚本与外链样式标签
      html = html.replace(/<script\b[^>]*type=["']module["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');
      html = html.replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>\s*/gi, '');
      html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, '');

      // 注入内联样式（使用回调函数避免 String.prototype.replace 误解析 CSS/JS 中的 $& / $' 符号）
      const allCss = cssAssets.map(c => c.source).join('\n');
      if (allCss) {
        const safeCss = allCss.replace(/<\/style/gi, '<\\/style');
        html = html.replace('</head>', () => `  <style>${safeCss}</style>\n  </head>`);
      }

      // 注入经典 IIFE 脚本到 </body> 之前（避免转义破坏脚本闭合标签）
      const allJs = jsChunks.map(c => c.code).join('\n');
      if (allJs) {
        const safeJs = allJs.replace(/<\/script/gi, '<\\/script');
        html = html.replace('</body>', () => `  <script>${safeJs}</script>\n  </body>`);
      }

      htmlAsset.source = html;

      // 删除已内联的外部资产，保持 dist/ 仅含单文件产物
      for (const { fileName } of jsChunks) delete bundle[fileName];
      for (const { fileName } of cssAssets) delete bundle[fileName];
      delete bundle['favicon.svg'];
    },
    closeBundle() {
      // 同步输出根目录即开即用版 deadlock-lab.html
      try {
        const builtHtml = readFileSync(resolve(process.cwd(), 'dist/index.html'), 'utf8');
        writeFileSync(resolve(process.cwd(), 'deadlock-lab.html'), builtHtml, 'utf8');
      } catch {
        // 忽略非标准目录输出场景
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), singleFileOpenAndUse()],
  base: './',
  build: {
    outDir: 'dist',
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        manualChunks: undefined,
      },
    },
  },
});
