// SPDX-License-Identifier: Apache-2.0
/**
 * 测试环境工具：定位本机 Chrome/Edge、创建临时 profile、按需构建并启动预览服务。
 * 浏览器测试脚本共用，避免每个文件重复写启动逻辑。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function resolveBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    '找不到 Chrome / Edge。请设置环境变量 CHROME_PATH 指向浏览器可执行文件，例如：\n' +
      '  Windows: set CHROME_PATH=C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe\n' +
      '  macOS/Linux: export CHROME_PATH=/usr/bin/google-chrome'
  );
}

export function profileDir(name) {
  const dir = join(tmpdir(), `deadlock-lab-cdp-${name}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function alive(url) {
  try {
    const r = await fetch(url, { method: 'GET' });
    return r.ok;
  } catch {
    return false;
  }
}

export async function ensureServer(baseUrl = 'http://127.0.0.1:4173/') {
  if (await alive(baseUrl)) {
    console.log(`· 复用已运行的服务 ${baseUrl}`);
    return { url: baseUrl, proc: null, reused: true };
  }

  const port = new URL(baseUrl).port || '4173';

  console.log('· 构建生产版本（vite build）');
  const b = spawnSync(process.execPath, [VITE_BIN, 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (b.status !== 0) throw new Error('vite build 失败，无法启动预览服务');

  console.log(`· 启动 vite preview（127.0.0.1:${port}）`);
  const proc = spawn(process.execPath, [VITE_BIN, 'preview', '--port', port, '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: 'ignore',
    windowsHide: true,
  });

  for (let i = 0; i < 80; i++) {
    await sleep(250);
    if (await alive(baseUrl)) return { url: baseUrl, proc, reused: false };
  }
  proc.kill();
  throw new Error(`预览服务器 20 秒内未就绪：${baseUrl}`);
}

export function stopServer(server) {
  if (server?.proc) {
    try {
      server.proc.kill();
    } catch {}
  }
}
