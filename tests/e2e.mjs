// SPDX-License-Identifier: Apache-2.0
/**
 * 端到端交互测试。
 *
 * 通过 Chrome DevTools Protocol 驱动无头浏览器，覆盖：
 *  - 经典四步演示、键盘/播放控制；
 *  - 银行家请求、回滚、全部安全路径折叠；
 *  - 自由配置造环、节点浮条、恢复策略；
 *  - 375px 窄屏、DPR=2、规模输入等边界。
 *
 * 运行：npm run test:e2e（会自动构建并启动 4173 预览服务）
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { resolveBrowser, profileDir, ensureServer, stopServer } from './lib/env.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = 9229;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = await ensureServer(process.env.APP_URL || 'http://127.0.0.1:4173/');
const CHROME = resolveBrowser();
console.log(`· 浏览器 ${CHROME}`);
console.log(`· 目标 ${server.url}`);

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profileDir('e2e')}`,
  'about:blank',
], { stdio: 'ignore' });

async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      const j = await r.json();
      if (j.webSocketDebuggerUrl) return j.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error('CDP not ready');
}

let ws, msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
ws = new WebSocket(await getWsUrl());
await new Promise(r => (ws.onopen = r));
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  }
};

const { targetId } = await cdp('Target.createTarget', { url: server.url });
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
await send('Page.enable');
await send('Runtime.enable');
await sleep(2000);

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}
async function clickText(text) {
  return evaluate(`(() => {
    const els = [...document.querySelectorAll('button')];
    const el = els.find(e => e.textContent.trim() === ${JSON.stringify(text)} || e.textContent.includes(${JSON.stringify(text)}));
    if (!el) return 'NOT_FOUND:' + ${JSON.stringify(text)};
    if (el.disabled) return 'DISABLED';
    el.click(); return 'OK';
  })()`);
}
const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' | ' + detail : ''));
}

async function isVisible(selector) {
  return evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && el.offsetHeight > 0;
  })()`);
}



for (let i = 0; i < 60; i++) {
  if (await evaluate(`!!document.getElementById('classic-verdict')`)) break;
  await sleep(250);
}
check('经典演示初始无死锁', await evaluate(`!document.getElementById('classic-verdict').textContent.includes('死锁发生')`));

check('播放控制条存在', await isVisible('#classic-transport'));
const tp0 = await evaluate(`document.querySelector('#classic-transport .tp-label').textContent.trim()`);
await evaluate(`document.querySelector('#classic-transport .tp-play').click()`);
await sleep(1250);
const tp1 = await evaluate(`document.querySelector('#classic-transport .tp-label').textContent.trim()`);
check('点播放会自动推进', tp0 === '0 / 4' && tp1 !== tp0, tp0 + ' → ' + tp1);
await evaluate(`document.querySelector('#classic-transport .tp-play').click()`);
await sleep(120);
await clickText('重置');
await sleep(150);
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
await sleep(200);
check('方向键推进一格', await evaluate(`document.querySelector('#classic-transport .tp-label').textContent.includes('1 / 4')`),
  await evaluate(`document.querySelector('#classic-transport .tp-label').textContent.trim()`));
await clickText('重置');
await sleep(150);

for (const t of ['① A 申请 R1', '② B 申请 R2', '③ A 申请 R2', '④ B 申请 R1']) {
  const r = await clickText(t);
  await sleep(150);
  check('点击 ' + t, r === 'OK', r);
}
check('四步后系统已死锁', await evaluate(`document.getElementById('classic-status').textContent.includes('系统已死锁')`));
check('死锁判词出现', await evaluate(`document.getElementById('classic-verdict').textContent.includes('死锁发生')`));
const litCount = await evaluate(`document.querySelectorAll('.cond-item.all-lit').length`);
check('四个条件全亮(红)', litCount === 4, '亮了 ' + litCount + ' 个');
await clickText('重置');
await sleep(150);
check('重置后恢复初始', await evaluate(`!document.getElementById('classic-status').textContent.includes('系统已死锁')`));


await clickText('银行家算法');
await sleep(200);
check('银行家面板可见', await isVisible('#banker'));
check('死锁面板已隐藏', !(await isVisible('#happen')));
check('银行家默认有安全序列提示', await evaluate(`document.getElementById('banker-result').textContent.includes('表格')`));

const totalRow = await evaluate(`[...document.querySelectorAll('#banker-total .res-chip .num')].map(el => el.textContent.trim()).join(',')`);
check('顶部标注资源总数 10,5,6', totalRow === '10,5,6', totalRow);


const pathsInfo = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('#banker-paths .path-item')];
  return {
    count: rows.length,
    first: rows[0] ? rows[0].querySelector('.path-seq').textContent.trim() : '',
    second: rows[1] ? rows[1].querySelector('.path-seq').textContent.trim() : '',
    verdict: document.getElementById('banker-paths-verdict').textContent.replace(/\\s+/g, ' ').trim(),
  };
})()`);
check('默认系统全量列出 2 条安全通道', pathsInfo.count === 2, String(pathsInfo.count));
check('第一条路径为 P1 → P0 → P2', pathsInfo.first === 'P1→P0→P2', pathsInfo.first);
check('第二条路径为 P1 → P2 → P0', pathsInfo.second === 'P1→P2→P0', pathsInfo.second);
check('结论标注符合安全性不会死锁', pathsInfo.verdict.includes('不会死锁'), pathsInfo.verdict);

const p1Req = await evaluate(`(() => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const sel = document.getElementById('req-proc');
  const selSetter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  selSetter.call(sel, '1');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const inputs = [...document.querySelectorAll('#req-inputs input')];
  setter.call(inputs[0], '1');
  inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
  return inputs.length;
})()`);
await sleep(200);
await clickText('发出请求');
await sleep(200);
check('P1 请求(1,0,0) 被批准', await evaluate(`document.getElementById('banker-result').textContent.includes('请求批准')`),
  await evaluate(`document.getElementById('banker-result').textContent`));


await sleep(1200);
const bankerOn = await evaluate(`(() => {
  const el = document.querySelector('#banker-pseudo .pseudo-line.on');
  return el ? el.textContent : '';
})()`);
check('伪代码高亮到 COMMIT', bankerOn.includes('COMMIT'), bankerOn.trim());

await clickText('检测与恢复');
await sleep(200);
check('检测面板可见', await isVisible('#detect'));
check('检测阶段并入死锁仿真器面板', await isVisible('#happen'));
check('一级导航只剩两个入口', (await evaluate(`document.querySelectorAll('.tabs .tab').length`)) === 2,
  String(await evaluate(`document.querySelectorAll('.tabs .tab').length`)));
check('银行家面板已隐藏', !(await isVisible('#banker')));
check('检测模块按钮存在', await evaluate(`!!document.getElementById('detect-find')`));
check('检测初始提示', await evaluate(`document.getElementById('detect-result').textContent.includes('等待检测')`));


await evaluate(`document.getElementById('detect-back').click()`);
await sleep(250);
check('一键回到自由配置', await isVisible('#free-mode'));
check('回去后检测面板收起', !(await isVisible('#detect')));

await clickText('死锁仿真器');
await sleep(150);
await clickText('自由配置');
await sleep(200);
check('自由配置面板可见', await isVisible('#free-mode'));
check('经典演示面板已隐藏', !(await isVisible('#classic-mode')));
check('自由配置操作列表出现', await evaluate(`document.querySelectorAll('#free-actions .action-row').length === 2`));

await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  rows[0].querySelector('button').click();
})()`);
await sleep(120);
await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  const sel = rows[1].querySelector('select');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'R2'); sel.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await sleep(120);
await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  rows[1].querySelector('button').click();
})()`);
await sleep(120);

await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  const sel = rows[0].querySelector('select');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'R2'); sel.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await sleep(120);
await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  rows[0].querySelector('button').click();
})()`);
await sleep(120);
await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  const sel = rows[1].querySelector('select');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'R1'); sel.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await sleep(120);
await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row');
  rows[1].querySelector('button').click();
})()`);
await sleep(150);
check('自由配置造出死锁', await evaluate(`document.getElementById('free-verdict').textContent.includes('死锁环')`),
  await evaluate(`document.getElementById('free-verdict').textContent`));



await evaluate(`(() => {
  const c = document.getElementById('free-canvas');
  const r = c.getBoundingClientRect();
  const s = r.width / (Number(c.dataset.lw) || c.width);
  c.dispatchEvent(new MouseEvent('click', {
    clientX: r.left + 355 * s, clientY: r.top + 118 * s, bubbles: true
  }));
})()`);
await sleep(220);
check('点节点弹出操作条', await isVisible('#node-pop'));
check('操作条指向进程 A', await evaluate(`document.getElementById('node-pop').textContent.includes('进程 A')`));

await clickText('检测与恢复');
await sleep(200);
await clickText('检测死锁环');
await sleep(200);
check('检测模块读到共享状态', await evaluate(`document.getElementById('detect-result').textContent.includes('死锁环')`),
  await evaluate(`document.getElementById('detect-result').textContent`));


await sleep(1100);
const detectOn = await evaluate(`(() => {
  const el = document.querySelector('#detect-pseudo .pseudo-line.on');
  return el ? el.textContent : '';
})()`);
check('检测伪代码高亮到结论行', detectOn.includes('死锁进程'), detectOn.trim());


await clickText('策略一：撤销进程');
await sleep(200);
check('撤销进程后恢复', await evaluate(`document.getElementById('detect-result').textContent.includes('已撤销进程')`),
  await evaluate(`document.getElementById('detect-result').textContent`));


await send('Page.navigate', { url: server.url });
await sleep(1600);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('classic-verdict')`)) break;
  await sleep(200);
}




await clickText('死锁仿真器');
await sleep(200);
await clickText('自由配置');
await sleep(250);
const freeRow = (i, action) => evaluate(`(() => {
  const row = document.querySelectorAll('#free-actions .action-row')[${i}];
  row.querySelectorAll('button')[${action === '申请' ? 0 : 1}].click();
})()`);
const freeState = i => evaluate(`document.querySelectorAll('#free-actions .action-row')[${i}]
  .querySelector('.proc-state').textContent.trim()`);
await freeRow(0, '申请');                       
await sleep(150);
await freeRow(1, '申请');                       
await sleep(200);
check('重复申请同一资源转为等待', (await freeState(1)).includes('等 R1'), await freeState(1));
check('申请被占资源时给出提示',
  (await evaluate(`document.getElementById('free-notice')?.textContent || ''`)).includes('开始等待'),
  await evaluate(`document.getElementById('free-notice')?.textContent || '(无提示)'`));
await freeRow(0, '释放');                       
await sleep(250);
check('释放后资源转交给等待者', (await freeState(1)).includes('持 R1') && (await freeState(1)).includes('等 —'),
  await freeState(1));
check('释放后原持有者清空', (await freeState(0)).includes('持 —'), await freeState(0));
check('转交后不产生死锁', await evaluate(`document.getElementById('free-verdict').textContent.includes('当前无死锁')`),
  await evaluate(`document.getElementById('free-verdict').textContent`));
await evaluate(`document.getElementById('free-reset').click()`);
await sleep(200);

await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
await sleep(600);
const dpr2 = await evaluate(`(() => {
  const c = document.getElementById('classic-canvas');
  return { w: c.width, lw: Number(c.dataset.lw), dpr: window.devicePixelRatio };
})()`);
check('DPR=2 时位图按 2 倍放大、逻辑宽度不变', dpr2.dpr === 2 && dpr2.w === dpr2.lw * 2,
  `canvas.width ${dpr2.w}，逻辑宽 ${dpr2.lw}，dpr ${dpr2.dpr}`);
await send('Emulation.clearDeviceMetricsOverride');
await sleep(400);

await clickText('死锁仿真器');
await sleep(200);
await clickText('自由配置');
await sleep(300);
const addNode = (inputIdx, name) => evaluate(`(() => {
  const inp = [...document.querySelectorAll('#free-mode input[type=text]')][${inputIdx}];
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(name)});
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  const btn = [...inp.parentElement.querySelectorAll('button')].find(b => b.textContent.trim() === '添加');
  const wasDisabled = btn.disabled;
  btn.click();
  return { wasDisabled };
})()`);
await addNode(0, 'A');
await sleep(200);
check('重名进程被拒绝并给出提示', await evaluate(
  `document.getElementById('free-notice')?.textContent.includes('已存在')`),
  await evaluate(`document.getElementById('free-notice')?.textContent || '(无提示)'`));
for (const n of ['C', 'D', 'E', 'F', 'G', 'H']) { await addNode(0, n); await sleep(70); }
await sleep(150);
const cap = await evaluate(`(() => {
  const rows = document.querySelectorAll('#free-actions .action-row').length;
  const btn = [...document.querySelectorAll('#free-mode input[type=text]')][0]
    .parentElement.querySelector('button');
  return { rows, disabled: btn.disabled };
})()`);
const over = await addNode(0, 'I');
await sleep(200);
check('进程数到上限后按钮禁用、再加也不生效', cap.rows === 8 && cap.disabled && over.wasDisabled &&
  (await evaluate(`document.querySelectorAll('#free-actions .action-row').length`)) === 8,
  `当前 ${cap.rows} 个，按钮禁用 ${cap.disabled}`);
await evaluate(`document.getElementById('free-reset').click()`);
await sleep(250);

const setSel = (row, res) => evaluate(`(() => {
  const r = document.querySelectorAll('#free-actions .action-row')[${row}];
  const sel = r.querySelector('select');
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(res)});
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return 1;
  })()`);
const act = row => evaluate(`(() => {
  document.querySelectorAll('#free-actions .action-row')[${row}].querySelector('button').click();
  return 1;
})()`);

const rel = row => evaluate(`(() => {
  document.querySelectorAll('#free-actions .action-row')[${row}].querySelectorAll('button')[1].click();
  return 1;
})()`);
await setSel(0, 'R1'); await act(0); await sleep(120);
await setSel(1, 'R2'); await act(1); await sleep(120);
await setSel(0, 'R2'); await act(0); await sleep(120);
await setSel(1, 'R1'); await act(1); await sleep(280);
check('自由配置可造出死锁', await evaluate(`document.getElementById('free-verdict').textContent.includes('死锁环')`));

await evaluate(`(() => {
  const c = document.getElementById('free-canvas');
  const r = c.getBoundingClientRect();
  const s = r.width / (Number(c.dataset.lw) || c.width);
  c.dispatchEvent(new MouseEvent('click', { clientX: r.left + 355 * s, clientY: r.top + 118 * s, bubbles: true }));
})()`);
await sleep(260);
check('点节点弹出浮条', await isVisible('#node-pop'));
await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await sleep(320);
check('Esc 可关闭浮条', !(await isVisible('#node-pop')));

await clickText('检测与恢复');
await sleep(250);
await evaluate(`document.getElementById('detect-find').click()`);
await sleep(1500);
check('检测页读到死锁', await evaluate(`document.getElementById('detect-result').textContent.includes('死锁环')`));
await evaluate(`document.getElementById('detect-preempt').click()`);
await sleep(800);
check('抢占资源有响应', await evaluate(`/已抢占资源/.test(document.getElementById('detect-result').textContent)`),
  await evaluate(`document.getElementById('detect-result').textContent.trim()`));
await evaluate(`document.getElementById('detect-find').click()`);
await sleep(1500);
check('抢占后死锁已解除', await evaluate(`!document.getElementById('detect-result').textContent.includes('死锁环')`),
  await evaluate(`document.getElementById('detect-result').textContent.trim()`));

await send('Page.navigate', { url: server.url });
await sleep(1600);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('classic-verdict')`)) break;
  await sleep(200);
}
await clickText('死锁仿真器');
await sleep(200);
await clickText('自由配置');
await sleep(300);
await setSel(0, 'R1'); await act(0); await sleep(120);
await setSel(1, 'R2'); await act(1); await sleep(120);
await setSel(0, 'R2'); await act(0); await sleep(120);
await setSel(1, 'R1'); await act(1); await sleep(250);
await clickText('检测与恢复');
await sleep(300);
await evaluate(`document.getElementById('detect-find').click()`);
await sleep(400);
const staleBefore = await evaluate(`({
  result: document.getElementById('detect-result').textContent,
  killDisabled: document.getElementById('detect-kill').disabled
})`);
check('检测到死锁时恢复按钮可用', !staleBefore.killDisabled && staleBefore.result.includes('死锁环'),
  staleBefore.result.trim().split('\n')[0]);

await clickText('死锁仿真器');
await sleep(250);
await setSel(0, 'R1'); await rel(0); await sleep(350);
check('释放资源后仿真器显示无死锁', await evaluate(
  `!document.getElementById('free-verdict').textContent.includes('死锁环')`),
  await evaluate(`document.getElementById('free-verdict').textContent.trim()`));
await clickText('检测与恢复');
await sleep(350);
const staleAfter = await evaluate(`({
  killDisabled: document.getElementById('detect-kill').disabled,
  preemptDisabled: document.getElementById('detect-preempt').disabled
})`);
check('状态变更后恢复按钮自动禁用（不沿用过期死锁组）', staleAfter.killDisabled && staleAfter.preemptDisabled,
  `撤销禁用 ${staleAfter.killDisabled}，抢占禁用 ${staleAfter.preemptDisabled}`);

await send('Page.navigate', { url: server.url });
await sleep(1600);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('classic-verdict')`)) break;
  await sleep(200);
}
await clickText('死锁仿真器');
await sleep(200);
await clickText('自由配置');
await sleep(300);

await addNode(0, 'C'); await sleep(80);
await addNode(0, 'D'); await sleep(80);
await addNode(1, 'R3'); await sleep(80);
await addNode(1, 'R4'); await sleep(120);
await setSel(0, 'R1'); await act(0); await sleep(90);
await setSel(1, 'R2'); await act(1); await sleep(90);
await setSel(0, 'R2'); await act(0); await sleep(90);
await setSel(1, 'R1'); await act(1); await sleep(90);
await setSel(2, 'R3'); await act(2); await sleep(90);
await setSel(3, 'R4'); await act(3); await sleep(90);
await setSel(2, 'R4'); await act(2); await sleep(90);
await setSel(3, 'R3'); await act(3); await sleep(300);
const twoGroups = await evaluate(`document.getElementById('free-verdict').textContent`);
check('造出两组独立死锁', /2 个死锁环/.test(twoGroups), twoGroups.trim());
await clickText('检测与恢复');
await sleep(300);
await evaluate(`document.getElementById('detect-find').click()`);
await sleep(400);
check('检测页报出 2 组', await evaluate(
  `/2 个死锁环/.test(document.getElementById('detect-result').textContent)`),
  await evaluate(`document.getElementById('detect-result').textContent.trim().replace(/\\n/g, ' / ')`));
await evaluate(`document.getElementById('detect-kill').click()`);
await sleep(500);
const afterKill = await evaluate(`document.getElementById('detect-result').textContent`);
check('撤销一次即解开全部死锁组', /已撤销进程/.test(afterKill) && /全部解除/.test(afterKill) && !/仍有/.test(afterKill),
  afterKill.trim());
check('撤销后无残留死锁（恢复按钮随之禁用）', await evaluate(
  `document.getElementById('detect-kill').disabled && document.getElementById('detect-preempt').disabled`),
  `撤销禁用 ${await evaluate(`document.getElementById('detect-kill').disabled`)}`);

await send('Page.navigate', { url: server.url });
await sleep(1500);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('banker-init')`)) break;
  await sleep(200);
}
await clickText('银行家算法');
await sleep(400);
await evaluate(`(() => {
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  set(document.getElementById('banker-n'), 4);
  set(document.getElementById('banker-m'), 3);
  document.getElementById('banker-init').click();
  return 1;
})()`);
await sleep(350);

await evaluate(`(() => {
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const alloc = [...document.querySelectorAll('#alloc-table input')];
  const max = [...document.querySelectorAll('#max-table input')];
  alloc.forEach((a, i) => set(max[i], a.value));
  return alloc.length;
})()`);
await sleep(350);

const foldPaths = await evaluate(`({
  shown: document.querySelectorAll('#banker-paths .path-item').length,
  verdict: document.getElementById('banker-paths-verdict').textContent.replace(/\\s+/g, ' ').trim(),
  btn: (document.getElementById('banker-paths-toggle') || {}).textContent ? document.getElementById('banker-paths-toggle').textContent.trim() : '',
})`);
check('路径 24 条时默认只列 5 条', foldPaths.shown === 5, `实际 ${foldPaths.shown} 条`);
check('折叠时有展开剩余按钮并标出条数', /展开剩余 19 条/.test(foldPaths.btn), foldPaths.btn || '（无按钮）');
check('折叠不影响结论条数', foldPaths.verdict.includes('24'), foldPaths.verdict);

await evaluate(`document.getElementById('banker-paths-toggle').click()`);
await sleep(300);
const openPaths = await evaluate(`({
  shown: document.querySelectorAll('#banker-paths .path-item').length,
  btn: document.getElementById('banker-paths-toggle').textContent.trim(),
})`);
check('展开后 24 条全部列出', openPaths.shown === 24, `实际 ${openPaths.shown} 条`);
check('展开后按钮转为收起', /收起/.test(openPaths.btn), openPaths.btn);


await send('Page.navigate', { url: server.url });
await sleep(1500);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('banker-init')`)) break;
  await sleep(200);
}
await clickText('银行家算法');
await sleep(400);
await evaluate(`(() => {
  const el = document.querySelector('input[min="1"][max="5"]');
  el.focus();
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, '99');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.blur();
  return 1;
})()`);
await sleep(400);
const alive = await evaluate(`({
  body: document.body.innerText.length,
  btn: !!document.getElementById('banker-init'),
  val: document.querySelector('input[min="1"][max="5"]')?.value,
  rows: document.querySelectorAll('#max-table tbody tr').length
})`);
check('规模输入手打 99 不崩且归一化', alive.body > 300 && alive.btn && alive.val === '5',
  `bodyLen ${alive.body}，输入框 ${alive.val}，表格 ${alive.rows} 行`);


await send('Page.navigate', { url: server.url });
await sleep(1500);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('banker-init')`)) break;
  await sleep(200);
}
await clickText('银行家算法');
await sleep(500);
const allocBefore = await evaluate(`[...document.querySelectorAll('#alloc-table tbody tr')].map(r => r.textContent.trim()).join('|')`);
await evaluate(`(() => {
  const sel = document.getElementById('req-proc');
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(sel, '2');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const ins = [...document.querySelectorAll('#req-inputs input')];
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  set(ins[0], 4); set(ins[1], 0); set(ins[2], 0);
  return 1;
})()`);
await sleep(320);
await evaluate(`document.getElementById('banker-request').click()`);
await sleep(800);
const rejectMsg = await evaluate(`document.getElementById('banker-result').textContent.trim()`);
const allocAfter = await evaluate(`[...document.querySelectorAll('#alloc-table tbody tr')].map(r => r.textContent.trim()).join('|')`);
check('P2 请求(4,0,0) 被拒绝且矩阵回滚', /拒/.test(rejectMsg) && allocBefore === allocAfter, rejectMsg.slice(0, 36));

await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
await sleep(700);
const of1 = await evaluate(`({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })`);
check('375 宽无横向溢出', of1.s <= of1.c + 2, `scrollWidth ${of1.s} / client ${of1.c}`);

const bankerCols = await evaluate(`getComputedStyle(document.querySelector('#banker .workspace')).gridTemplateColumns.split(' ').filter(Boolean).length`);
check('375 宽银行家切换为单栏', bankerCols === 1, `列数 ${bankerCols}`);
await send('Emulation.clearDeviceMetricsOverride');
await sleep(300);

// ========== 扩展特性与离线直开端到端验证 ==========

// 1. 银行家：阻塞诊断与教材 5×3 预设 + 推演轨迹
const blockedText = await evaluate(`document.getElementById('banker-blocked')?.textContent.trim() || ''`);
check('银行家拒绝请求后显示阻塞缺口诊断', blockedText.includes('不安全阻塞诊断') && blockedText.includes('R0'), blockedText.slice(0, 48));

await evaluate(`[...document.querySelectorAll('#banker-presets button')].find(b => b.textContent.includes('恐龙书经典'))?.click()`);
await sleep(250);
const oscRows = await evaluate(`document.querySelectorAll('#need-table tbody tr').length`);
const traceRows = await evaluate(`document.querySelectorAll('#banker-trace tbody tr').length`);
check('银行家加载恐龙书 5×3 案例并生成推演轨迹', oscRows === 5 && traceRows >= 5, `Need ${oscRows} 行，Trace ${traceRows} 步`);

// 2. 经典演示：预防策略（资源有序分配）、哲学家就餐与 Live 动态流切换
await clickText('死锁仿真器');
await sleep(200);
await clickText('经典演示');
await sleep(200);
await evaluate(`[...document.querySelectorAll('#classic-scenarios button')].find(b => b.textContent.includes('资源有序分配'))?.click()`);
await sleep(200);
await evaluate(`[...document.querySelectorAll('#classic-controls button')].at(-1)?.click()`);
await sleep(220);
const brokenCond = await evaluate(`document.getElementById('cond-4')?.classList.contains('broken')`);
const orderedVerdict = await evaluate(`document.getElementById('classic-verdict')?.textContent || ''`);
check('预防策略「资源有序分配」打破循环等待且无死锁', brokenCond && orderedVerdict.includes('预防成功'), orderedVerdict.slice(0, 36));

await evaluate(`[...document.querySelectorAll('#classic-scenarios button')].find(b => b.textContent.includes('哲学家就餐 · 死锁版'))?.click()`);
await sleep(200);
await evaluate(`[...document.querySelectorAll('#classic-controls button')].at(-1)?.click()`);
await sleep(220);
const diningDead = await evaluate(`document.getElementById('classic-status')?.textContent.includes('系统已死锁')`);
check('哲学家就餐死锁版 4 步闭环触发死锁', diningDead);

await evaluate(`document.getElementById('classic-live-toggle')?.click()`);
await sleep(150);
const liveOn = await evaluate(`document.getElementById('classic-live-toggle')?.classList.contains('is-live')`);
await evaluate(`document.getElementById('classic-live-toggle')?.click()`);
await sleep(120);
check('画布 Live / Still 动态流切换正常', liveOn === true);

// 3. 自由配置：多实例「有环非死锁」反例 + RAG 化简轨迹 + 撤销/重做
await clickText('自由配置');
await sleep(200);
await evaluate(`[...document.querySelectorAll('#free-presets button')].find(b => b.textContent.includes('有环非死锁'))?.click()`);
await sleep(250);
const multiVerdict = await evaluate(`document.getElementById('free-verdict')?.textContent || ''`);
const ragChips = await evaluate(`document.querySelectorAll('#free-rag-steps .rag-step-chip').length`);
check('多实例反例正确判定「等待图有环但无死锁」并输出化简轨迹',
  multiVerdict.includes('等待图存在环') && multiVerdict.includes('当前无死锁') && ragChips === 4,
  `化简步数 ${ragChips}`);

await evaluate(`document.getElementById('free-undo')?.click()`);
await sleep(200);
const undoCount = await evaluate(`document.querySelectorAll('#free-actions .action-row').length`);
await evaluate(`document.getElementById('free-redo')?.click()`);
await sleep(200);
const redoCount = await evaluate(`document.querySelectorAll('#free-actions .action-row').length`);
check('自由配置支持撤销与重做状态栈', undoCount === 2 && redoCount === 4, `撤销后 ${undoCount} 进程，重做后 ${redoCount} 进程`);

// 4. 检测与恢复：多维 PCB 代价评分表 + 策略切换 + 恢复回滚
await evaluate(`[...document.querySelectorAll('#free-presets button')].find(b => b.textContent.includes('双环死锁'))?.click()`);
await sleep(250);
await clickText('检测与恢复');
await sleep(250);
const candRows = await evaluate(`document.querySelectorAll('#detect-candidates tbody tr').length`);
check('检测与恢复展示候选受害者 PCB 评分表', candRows === 4, `${candRows} 个候选进程`);

await evaluate(`[...document.querySelectorAll('#detect-strategy button')].find(b => b.textContent.includes('综合加权'))?.click()`);
await sleep(150);
await evaluate(`document.getElementById('detect-kill')?.click()`);
await sleep(250);
const hasRollback = await isVisible('#detect-rollback');
await evaluate(`document.getElementById('detect-rollback')?.click()`);
await sleep(250);
const killEnabledAgain = await evaluate(`!document.getElementById('detect-kill').disabled`);
check('多维策略撤销后可一键回退至死锁快照', hasRollback && killEnabledAgain);

// 5. 实验闯关中心：自动判题累计得分 + 浏览器端算法自动验收
await clickText('实验闯关');
await sleep(250);
const labCards = await evaluate(`document.querySelectorAll('#lab-challenges .challenge-card').length`);
const labScore = await evaluate(`Number(document.querySelector('#lab-summary .lab-score-num b')?.textContent || 0)`);
check('实验闯关中心展示 6 项关卡并实时累计已达成得分', labCards === 6 && labScore >= 20, `${labCards} 关，当前得分 ${labScore}`);

await evaluate(`document.getElementById('lab-run-audit')?.click()`);
await sleep(250);
const auditVerdict = await evaluate(`document.querySelector('#lab-audit-panel .verdict')?.textContent || ''`);
check('浏览器端核心算法验收套件 8/8 全通过', auditVerdict.includes('8 / 8'), auditVerdict.trim().slice(0, 40));

// 5b. 深浅主题切换与 Sonner Toast 通知验证
await evaluate(`document.getElementById('theme-toggle')?.click()`);
await sleep(150);
const darkSet = await evaluate(`document.documentElement.dataset.theme === 'dark'`);
await evaluate(`document.getElementById('theme-toggle')?.click()`);
await sleep(150);
const lightRestored = await evaluate(`document.documentElement.dataset.theme === 'light'`);
check('深浅 OLED 主题切换正常', darkSet && lightRestored);

// 6. 单文件离线直开（file:// 协议）端到端验证
const standaloneFile = resolve(__dirname, '..', 'deadlock-lab.html');
const fileUrl = pathToFileURL(standaloneFile).href;
await send('Page.navigate', { url: fileUrl });
await sleep(1500);
for (let i = 0; i < 40; i++) {
  if (await evaluate(`!!document.getElementById('classic-verdict')`)) break;
  await sleep(150);
}
const fileProto = await evaluate(`location.protocol`);
const fileBrand = await evaluate(`document.querySelector('.brand-text h1')?.textContent.trim() || ''`);
await clickText('④ B 申请 R1');
await sleep(200);
const fileDead = await evaluate(`document.getElementById('classic-status')?.textContent.includes('系统已死锁')`);
check('单文件 deadlock-lab.html 支持 file:// 本地双击零服务运行',
  fileProto === 'file:' && fileBrand === 'LockLab · 死锁实验室' && fileDead,
  `protocol=${fileProto}, brand=${fileBrand}`);

const passed = results.filter(r => r.pass).length;
console.log(`\n=== ${passed}/${results.length} passed ===`);
writeFileSync(join(__dirname, 'e2e-result.json'), JSON.stringify(results, null, 2));

ws.close();
chrome.kill();
stopServer(server);
process.exit(passed === results.length ? 0 : 1);
