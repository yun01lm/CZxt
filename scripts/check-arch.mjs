// SPDX-License-Identifier: Apache-2.0
/**
 * 架构边界与工程规范守护检查脚本（零外部依赖）。
 *
 * 检查项：
 *  1. 分层纯度：src/domain/ 禁止 import React / components / rendering 或访问 window/document；
 *  2. 渲染纯度：src/rendering/ 禁止 import React 或 components；
 *  3. 协议合规：所有源码与测试文件包含 SPDX-License-Identifier: Apache-2.0 声明；
 *  4. 代码卫生：src/ 下无残留 debugger 语句；
 *  5. 离线直开完整性：根目录 deadlock-lab.html（若存在）不含任何外部 script/stylesheet 请求。
 *
 * 运行：npm run check:arch
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, exts) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some(ext => name.endsWith(ext))) out.push(full);
  }
  return out;
}

let pass = 0;
let fail = 0;
const errors = [];

function check(name, ok, detail = '') {
  if (ok) {
    pass++;
    console.log('PASS ' + name + (detail ? ' | ' + detail : ''));
  } else {
    fail++;
    errors.push(name + (detail ? ' :: ' + detail : ''));
    console.log('FAIL ' + name + (detail ? ' | ' + detail : ''));
  }
}

const domainFiles = walk(join(ROOT, 'src/domain'), ['.js']);
const renderFiles = walk(join(ROOT, 'src/rendering'), ['.js']);
const allSourceFiles = [
  ...walk(join(ROOT, 'src'), ['.js', '.jsx', '.css']),
  ...walk(join(ROOT, 'labs'), ['.mjs']),
  ...walk(join(ROOT, 'tests'), ['.mjs']),
  ...walk(join(ROOT, 'scripts'), ['.mjs']),
  join(ROOT, 'vite.config.js'),
];

// 1. 领域层纯度
const domainViolations = [];
for (const file of domainFiles) {
  const txt = readFileSync(file, 'utf8');
  if (/from\s+['"](react|react-dom|\.\.\/components|\.\.\/features|\.\.\/hooks|\.\.\/rendering)/.test(txt)) {
    domainViolations.push(`${relative(ROOT, file)}: 非法导入 UI/渲染层`);
  }
  if (/\b(window|document)\./.test(txt)) {
    domainViolations.push(`${relative(ROOT, file)}: 访问浏览器 DOM 对象`);
  }
}
check('领域层纯度：src/domain/ 零 React / DOM 依赖', domainViolations.length === 0,
  domainViolations.join('; ') || `已检查 ${domainFiles.length} 个文件`);

// 2. 渲染层纯度
const renderViolations = [];
for (const file of renderFiles) {
  const txt = readFileSync(file, 'utf8');
  if (/from\s+['"](react|react-dom|\.\.\/components|\.\.\/features|\.\.\/hooks)/.test(txt)) {
    renderViolations.push(`${relative(ROOT, file)}: 渲染层反向导入 React/组件`);
  }
}
check('渲染层纯度：src/rendering/ 不反向依赖 React 组件', renderViolations.length === 0,
  renderViolations.join('; ') || `已检查 ${renderFiles.length} 个文件`);

// 3. SPDX 协议头
const missingSpdx = [];
for (const file of allSourceFiles) {
  if (!existsSync(file)) continue;
  const head = readFileSync(file, 'utf8').slice(0, 200);
  if (!head.includes('SPDX-License-Identifier: Apache-2.0')) {
    missingSpdx.push(relative(ROOT, file));
  }
}
check('开源规范：全部源码与测试文件含 Apache-2.0 SPDX 头', missingSpdx.length === 0,
  missingSpdx.join(', ') || `已检查 ${allSourceFiles.length} 个文件`);

// 4. 无残留 debugger
const debugHits = [];
for (const file of walk(join(ROOT, 'src'), ['.js', '.jsx'])) {
  const txt = readFileSync(file, 'utf8');
  if (/\bdebugger\b/.test(txt)) debugHits.push(relative(ROOT, file));
}
check('代码卫生：src/ 下无残留 debugger 语句', debugHits.length === 0);

// 5. 单文件离线直开产物校验
const standalone = join(ROOT, 'deadlock-lab.html');
if (existsSync(standalone)) {
  const html = readFileSync(standalone, 'utf8');
  const hasExternalScript = /<script\b[^>]*\bsrc=/i.test(html);
  const hasExternalCss = /<link\b[^>]*rel=["']stylesheet["']/i.test(html);
  const hasInlineStyle = html.includes('<style>') && html.includes('</style>');
  const hasInlineScript = html.includes('<script>') && html.includes('</script>');
  check('单文件直开完整性：deadlock-lab.html 零外链且内联完备',
    !hasExternalScript && !hasExternalCss && hasInlineStyle && hasInlineScript,
    `${(html.length / 1024).toFixed(1)} KB`);
} else {
  check('单文件直开完整性：deadlock-lab.html 存在', false, '请先执行 npm run build');
}

console.log(`\n=== 架构守护检查：${pass}/${pass + fail} passed ===`);
if (fail) {
  console.log('失败项：\n' + errors.join('\n'));
  process.exitCode = 1;
}
