// SPDX-License-Identifier: Apache-2.0
/**
 * 浏览器压测。
 *
 * 在无头 Chrome 中测量首屏、空闲 rAF、120 次切换的内存/DOM、
 * 8×8 全环动画帧率、连续 60 次银行家请求以及控制台报错。
 *
 * 运行：npm run test:browser
 */
import { spawn } from 'node:child_process';
import { resolveBrowser, profileDir, ensureServer, stopServer } from './lib/env.mjs';

const PORT = 9350;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = await ensureServer(process.env.APP_URL || 'http://127.0.0.1:4173/');
const URL = server.url;
const CHROME = resolveBrowser();
console.log(`· 浏览器 ${CHROME}`);
console.log(`· 目标 ${URL}`);

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profileDir('stress')}`, 'about:blank',
], { stdio: 'ignore' });

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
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

const { targetId } = await cdp('Target.createTarget', { url: URL });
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
await send('Performance.enable');
await send('Log.enable');

const errors = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
});

await sleep(3000);

let pass = 0, fail = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' | ' + detail : '')); }
  else { fail++; fails.push(name + ' :: ' + detail); console.log('FAIL ' + name + (detail ? ' | ' + detail : '')); }
}

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result.value;
}
async function metrics() {
  const { metrics } = await send('Performance.getMetrics');
  const o = {};
  for (const m of metrics) o[m.name] = m.value;
  return o;
}
async function clickText(t) {
  return evaluate(`(() => {
    const els = [...document.querySelectorAll('button')];
    const el = els.find(e => e.textContent.trim() === ${JSON.stringify(t)});
    if (!el) return 'NOT_FOUND';
    el.click(); return 'OK';
  })()`);
}

await evaluate(`(() => {
  window.__frames = [];
  const _raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => _raf(ts => { window.__frames.push(ts); cb(ts); });
})()`);

console.log('\n=== 1. 首屏加载 ===');
{
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__t_render = 0;
      (function () {
        const obs = new MutationObserver(() => {
          const root = document.getElementById('root');
          if (!window.__t_render && root && root.children.length) {
            window.__t_render = performance.now();
            obs.disconnect();
          }
        });
        document.addEventListener('DOMContentLoaded', () => {
          obs.observe(document.body, { childList: true, subtree: true });
        });
      })();`,
  });
  await send('Page.navigate', { url: URL });
  await sleep(2500);
  const nav = await evaluate(`(() => {
    const n = performance.getEntriesByType('navigation')[0] || {};
    const p = performance.getEntriesByType('paint');
    return {
      render: Math.round(window.__t_render || 0),
      domReady: Math.round(n.domContentLoadedEventEnd || 0),
      load: Math.round(n.loadEventEnd || 0),
      fcp: Math.round((p.find(x => x.name === 'first-contentful-paint') || {}).startTime || 0),
    };
  })()`);
  check('React 首次渲染 < 1200ms', nav.render > 0 && nav.render < 1200,
    `首帧 ${nav.render}ms，DOMReady ${nav.domReady}ms，FCP ${nav.fcp}ms，load ${nav.load}ms`);
  check('FCP < 2500ms（headless 软件光栅）', nav.fcp > 0 && nav.fcp < 2500, `FCP ${nav.fcp}ms`);
  await evaluate(`(() => {
    window.__frames = [];
    const _raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => _raf(ts => { window.__frames.push(ts); cb(ts); });
  })()`);
}

console.log('\n=== 2. 空闲时动画是否空转 ===');
{
  await evaluate('window.__frames.length = 0');
  await sleep(1200);
  const n = await evaluate('window.__frames.length');
  check('无动画时 1.2s 内不重绘（不空转耗电）', n <= 2, `rAF 回调 ${n} 次`);
}

console.log('\n=== 3. 切换标签 120 次：内存与 DOM ===');
{
  const before = await metrics();
  const domBefore = await evaluate('document.querySelectorAll("*").length');
  const tabs = ['银行家算法', '检测与恢复', '死锁仿真器'];
  const t0 = Date.now();
  for (let i = 0; i < 120; i++) {
    const r = await clickText(tabs[i % 3]);
    if (r !== 'OK') { check('标签按钮存在', false, tabs[i % 3]); break; }
    await sleep(15);
  }
  const cost = Date.now() - t0;
  await evaluate('window.gc && window.gc()');
  await sleep(600);
  const after = await metrics();
  const domAfter = await evaluate('document.querySelectorAll("*").length');
  const heapDelta = (after.JSHeapUsedSize - before.JSHeapUsedSize) / 1048576;
  const domDelta = domAfter - domBefore;
  check('120 次切换后堆增长 < 12MB', Math.abs(heapDelta) < 12, `${heapDelta.toFixed(2)}MB（${(before.JSHeapUsedSize / 1048576).toFixed(1)} → ${(after.JSHeapUsedSize / 1048576).toFixed(1)}MB），耗时 ${cost}ms`);
  check('120 次切换后 DOM 节点不增长', Math.abs(domDelta) <= 30, `${domBefore} → ${domAfter}（Δ${domDelta}）`);
}

console.log('\n=== 4. 自由配置 8 进程 × 8 资源造全环 ===');
{
  await clickText('死锁仿真器');
  await sleep(200);
  await clickText('自由配置');
  await sleep(400);
  await evaluate(`document.getElementById('free-reset')?.click()`);
  await sleep(300);

  for (const name of ['C', 'D', 'E', 'F', 'G', 'H']) {
    await evaluate(`(() => {
      const inp = [...document.querySelectorAll('input[type=text]')][0];
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(inp, ${JSON.stringify(name)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '添加' && b.closest('.inline-form') === inp.parentElement).click();
    })()`);
    await sleep(90);
  }
  for (const name of ['R3', 'R4', 'R5', 'R6', 'R7', 'R8']) {
    await evaluate(`(() => {
      const inp = [...document.querySelectorAll('input[type=text]')][1];
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(inp, ${JSON.stringify(name)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '添加' && b.closest('.inline-form') === inp.parentElement).click();
    })()`);
    await sleep(90);
  }

  const counts = await evaluate(`(() => {
    const rows = document.querySelectorAll('#free-actions .action-row');
    return { rows: rows.length, opts: rows[0] ? rows[0].querySelectorAll('option').length : 0 };
  })()`);
  check('8 进程 × 8 资源添加成功', counts.rows === 8 && counts.opts === 8, JSON.stringify(counts));

  const setSelectAndApply = (i, resId) => evaluate(`(() => {
    const row = document.querySelectorAll('#free-actions .action-row')[${i}];
    const sel = row.querySelector('select');
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    set.call(sel, ${JSON.stringify(resId)});
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const btn = [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '申请');
    btn.click();
    return row.querySelector('.proc-state').textContent.trim();
  })()`);

  const t0 = Date.now();
  for (let i = 0; i < 8; i++) { await setSelectAndApply(i, 'R' + (i + 1)); await sleep(60); }
  const acquireCost = Date.now() - t0;

  await evaluate('window.__frames.length = 0');
  const t1 = Date.now();
  for (let i = 0; i < 8; i++) { await setSelectAndApply(i, 'R' + (((i + 1) % 8) + 1)); await sleep(60); }
  const waitCost = Date.now() - t1;
  await sleep(900);

  const verdict = await evaluate(`document.getElementById('free-verdict').textContent`);
  check('8 节点全环被识别', /死锁环/.test(verdict) && /8 个进程/.test(verdict), verdict);
  check('16 次申请操作无卡顿（单次 < 400ms）', acquireCost / 8 < 400 && waitCost / 8 < 400,
    `首轮均 ${(acquireCost / 8).toFixed(0)}ms，建环均 ${(waitCost / 8).toFixed(0)}ms`);

  const frames = await evaluate('window.__frames.slice(-80)');
  const deltas = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
  if (deltas.length > 5) {
    const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    const p95 = deltas[Math.floor(deltas.length * 0.95)];
    check('动画帧间隔达标（p95 < 34ms）', p95 < 34, `均值 ${avg.toFixed(1)}ms，p95 ${p95.toFixed(1)}ms，最长 ${deltas[deltas.length - 1].toFixed(1)}ms`);
  } else {
    check('动画帧间隔达标（p95 < 34ms）', false, `采样不足，仅 ${deltas.length} 帧`);
  }

  await sleep(800);
  await evaluate('window.__frames.length = 0');
  await sleep(1200);
  const idle = await evaluate('window.__frames.length');
  check('死锁动画收敛后停止重绘', idle <= 3, `1.2s 内 rAF ${idle} 次`);
}

console.log('\n=== 5. 银行家：连续 60 次请求 ===');
{
  await clickText('银行家算法');
  await sleep(500);
  const t0 = Date.now();
  let last = '';
  for (let i = 0; i < 60; i++) {
    const r = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim().includes('发出请求'));
      if (!b) return 'NO_BTN';
      b.click(); return 'OK';
    })()`);
    if (r !== 'OK') { check('请求按钮存在', false); break; }
    await sleep(30);
    last = await evaluate(`document.getElementById('banker-result').textContent.slice(0, 40)`);
  }
  const cost = Date.now() - t0;
  check('60 次请求平均 < 300ms', cost / 60 < 300, `均 ${(cost / 60).toFixed(0)}ms，末次结果：${last}`);
}

console.log('\n=== 6. 控制台报错 ===');
check('运行期间无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | ') || '无');

console.log(`\n=== ${pass}/${pass + fail} passed ===`);
if (fail) console.log('失败项：\n' + fails.join('\n'));
ws.close();
chrome.kill();
stopServer(server);
process.exitCode = fail ? 1 : 0;
