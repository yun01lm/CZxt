// SPDX-License-Identifier: Apache-2.0
/**
 * Canvas 渲染层（含 Archify 风格流光彗星、节点落点涟漪、悬停意图聚焦与高清导出）。
 *
 * 只负责「把状态画出来」，不修改任何业务数据：
 *  - 逻辑坐标系固定为 1040×400 / 1040×460，按 devicePixelRatio 放大位图；
 *  - 节点位置缓动跟随，收敛后自动停止 rAF（Still 模式下空闲 0 空转）；
 *  - 每次边拓扑变化自动触发一次有界（560ms）流光彗星 + 目标落点涟漪并自然收敛；
 *  - 开启 Live 动态流模式后，边沿共享周期运行「彗星主体 + 渐隐尾迹 + 余晖 + 目标涟漪」，
 *    在死锁环上直观呈现首尾相接的循环追逐效果；自动尊重 prefers-reduced-motion 与页面可见性；
 *  - 支持单/多实例资源（实心=已占，空心=空闲，多实例附带可用/总数标注）、
 *    死锁红章 / 多实例可化简琥珀章 / 预防生效绿章，以及哲学家就餐 5×5 零交叉环形布局。
 */

const LIGHT_PALETTE = {
  bg: '#FBFBFD',
  gridMinor: '#F4F4F6',
  gridMajor: '#ECECF0',
  surface: '#FFFFFF',
  labelBg: 'rgba(255,255,255,.97)',
  labelLine: 'rgba(0,0,0,.05)',
  emptyBg: 'rgba(255,255,255,.76)',
  emptyLine: 'rgba(0,0,0,.09)',
  ink: '#1D1D1F',
  ink2: '#6E6E73',
  ink3: '#86868B',
  ink4: '#AEAEB2',
  accent: '#0071E3',
  accentLine: '#B8DBFF',
  ok: '#1D9E4B',
  okSoft: '#F1FBF4',
  okLine: '#BFE8CC',
  okInk: '#14753A',
  warn: '#C9340A',
  warnSoft: '#FFF6EE',
  warnLine: '#FFD9B8',
  warnInk: '#9A2A08',
  danger: '#E0352B',
  dangerSoft: '#FFF2F1',
  dangerLine: '#FFD3CF',
  dangerInk: '#B3261E',
  mute: '#AEAEB2',
  muteSoft: '#F5F5F7',
  muteLine: '#DEDEDF',
};

const DARK_PALETTE = {
  bg: '#0D1321',
  gridMinor: 'rgba(148,163,184,.06)',
  gridMajor: 'rgba(148,163,184,.12)',
  surface: '#162033',
  labelBg: 'rgba(15,23,42,.94)',
  labelLine: 'rgba(148,163,184,.2)',
  emptyBg: 'rgba(22,32,51,.84)',
  emptyLine: 'rgba(148,163,184,.22)',
  ink: '#F1F5F9',
  ink2: '#CBD5E1',
  ink3: '#94A3B8',
  ink4: '#64748B',
  accent: '#38BDF8',
  accentLine: 'rgba(56,189,248,.42)',
  ok: '#22C55E',
  okSoft: 'rgba(34,197,94,.14)',
  okLine: 'rgba(34,197,94,.38)',
  okInk: '#86EFAC',
  warn: '#F59E0B',
  warnSoft: 'rgba(245,158,11,.15)',
  warnLine: 'rgba(245,158,11,.4)',
  warnInk: '#FCD34D',
  danger: '#F87171',
  dangerSoft: 'rgba(248,113,113,.15)',
  dangerLine: 'rgba(248,113,113,.45)',
  dangerInk: '#FCA5A5',
  mute: '#64748B',
  muteSoft: '#1E293B',
  muteLine: 'rgba(148,163,184,.2)',
};

let C = LIGHT_PALETTE;

function applyTheme(theme) {
  C = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';
const MONO = '"SF Mono", ui-monospace, Menlo, Consolas, monospace';

const P_W = 168, P_H = 66, P_R = 20;
const R_W = 96, R_H = 96, R_R = 26;

const RP_W = 108, RP_H = 48, RP_R = 16;
const RR_W = 62, RR_H = 62, RR_R = 18;

const LIVE_CYCLE_MS = 2200; // Live 动态流共享周期
const BURST_MS = 560;       // 状态变更后的单次有界脉冲时长

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = t => 1 - Math.pow(1 - t, 3);
const easeOutBack = t => {
  const c = 1.70158;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function pageHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

const logicalSize = new WeakMap();

function logicalOf(canvas) {
  let size = logicalSize.get(canvas);
  if (!size) {
    size = { w: canvas.width, h: canvas.height };
    logicalSize.set(canvas, size);
  }
  return size;
}

function beginFrame(ctx) {
  const canvas = ctx.canvas;
  const { w, h } = logicalOf(canvas);
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);

  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }

  canvas.dataset.lw = String(w);
  canvas.dataset.lh = String(h);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { W: w, H: h };
}

const animStore = new WeakMap();

function animOf(canvas) {
  let s = animStore.get(canvas);
  if (!s) {
    s = {
      pos: new Map(),
      deadT: 0,
      stampAt: 0,
      raf: 0,
      tPrev: 0,
      pending: null,
      moving: false,
      layout: { p: [], r: [] },
      lastLayoutKey: '',
      edgeKeys: new Set(),
      bursts: new Map(), // edgeKey -> startedAt
    };
    animStore.set(canvas, s);
  }
  return s;
}

/** 供点击/悬停命中检测使用：返回上一帧实际绘制的节点位置。 */
export function getNodeLayout(canvas) {
  return animOf(canvas).layout;
}

/** 将当前画布导出为高清 PNG 文件（自动去除临时浮层，适合课程实验报告插图）。 */
export function exportCanvasPng(canvas, filename = 'deadlock-lab.png') {
  if (!canvas || typeof document === 'undefined') return false;
  try {
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

function tick(s) {
  const now = performance.now();
  const dt = s.tPrev ? Math.min(60, now - s.tPrev) : 16;
  s.tPrev = now;
  return 1 - Math.pow(0.78, dt / 16.667);
}

function follow(nodes, s, k) {
  return nodes.map(n => {
    const prev = s.pos.get(n.id);
    if (!prev) {
      s.pos.set(n.id, { x: n.x, y: n.y });
      return n;
    }

    let x = prev.x + (n.x - prev.x) * k;
    let y = prev.y + (n.y - prev.y) * k;
    if (Math.abs(n.x - x) < 0.5) x = n.x;
    if (Math.abs(n.y - y) < 0.5) y = n.y;
    s.pos.set(n.id, { x, y });
    if (x !== n.x || y !== n.y) s.moving = true;

    return { ...n, x, y };
  });
}

function approach(s, key, target, k, eps) {
  s[key] += (target - s[key]) * k;
  if (Math.abs(target - s[key]) < eps) s[key] = target;
  return s[key];
}

function schedule(canvas, ctx, args, more) {
  const s = animOf(canvas);
  s.pending = args;
  if (s.raf || !more || pageHidden()) return;

  s.raf = requestAnimationFrame(() => {
    s.raf = 0;
    const a = s.pending;
    if (!a) return;
    if (a.kind === 'classic') drawClassic(ctx, a.p, a.r, a.dead, a.opts);
    else drawGraph(ctx, a.p, a.r, a.dead, a.active, a.opts);
  });
}

function hex2rgb(h) {
  if (!h || h[0] !== '#') return [0, 113, 227];
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const A = hex2rgb(a), B = hex2rgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}

function withAlpha(color, alpha) {
  const a = clamp01(alpha);
  if (color.startsWith('#')) {
    const [r, g, b] = hex2rgb(color);
    return `rgba(${r},${g},${b},${a.toFixed(3)})`;
  }
  if (color.startsWith('rgb(')) {
    return color.replace('rgb(', 'rgba(').replace(')', `,${a.toFixed(3)})`);
  }
  return color;
}

function ownersOf(res) {
  if (!res) return { instances: 1, owners: [] };
  const raw = Array.isArray(res.owners)
    ? res.owners.filter(Boolean)
    : res.owner
      ? [res.owner]
      : [];
  const instances = Math.max(1, Number.parseInt(res.instances, 10) || 1, raw.length);
  return { instances, owners: raw.slice(0, instances) };
}

function waitsOf(proc) {
  if (!proc || !proc.waits) return [];
  return Array.isArray(proc.waits) ? proc.waits.filter(Boolean) : [proc.waits];
}

/** 记录本帧新增的边，为其触发一次有界彗星脉冲；并清理已过期脉冲。 */
function trackEdgeBursts(s, currentKeys, now, allowMotion) {
  if (!allowMotion) {
    s.bursts.clear();
    s.edgeKeys = new Set(currentKeys);
    return false;
  }

  for (const key of currentKeys) {
    if (!s.edgeKeys.has(key)) {
      s.bursts.set(key, now);
    }
  }
  s.edgeKeys = new Set(currentKeys);

  let hasActive = false;
  for (const [key, startedAt] of s.bursts.entries()) {
    if (!s.edgeKeys.has(key) || now - startedAt >= BURST_MS) {
      s.bursts.delete(key);
    } else {
      hasActive = true;
    }
  }
  return hasActive;
}

function drawGrid(ctx, W, H) {
  const minor = 32, major = minor * 5;

  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = C.gridMinor;
  ctx.beginPath();
  for (let x = 0; x <= W; x += minor) { ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, H); }
  for (let y = 0; y <= H; y += minor) { ctx.moveTo(0, y + .5); ctx.lineTo(W, y + .5); }
  ctx.stroke();

  ctx.strokeStyle = C.gridMajor;
  ctx.beginPath();
  for (let x = 0; x <= W; x += major) { ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, H); }
  for (let y = 0; y <= H; y += major) { ctx.moveTo(0, y + .5); ctx.lineTo(W, y + .5); }
  ctx.stroke();
  ctx.restore();
}

function drawCornerTicks(ctx, W, H) {
  const m = 14, len = 10;
  ctx.save();
  ctx.strokeStyle = C.ink4;
  ctx.globalAlpha = .55;
  ctx.lineWidth = 1;

  const corners = [
    [m, m, 1, 1], [W - m, m, -1, 1],
    [m, H - m, 1, -1], [W - m, H - m, -1, -1],
  ];
  corners.forEach(([x, y, sx, sy]) => {
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + len * sx, y);
    ctx.moveTo(x, y); ctx.lineTo(x, y + len * sy);
    ctx.stroke();
  });
  ctx.restore();
}

function boundaryPoint(cx, cy, hw, hh, tx, ty) {
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx ? hw / Math.abs(dx) : Infinity;
  const sy = dy ? hh / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

function arrowHead(ctx, x, y, angle, color, size = 8, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - .38), y - size * Math.sin(angle - .38));
  ctx.lineTo(x - size * Math.cos(angle + .38), y - size * Math.sin(angle + .38));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawEdge(ctx, src, dst, color, dashed, curve = null, alpha = 1) {
  const start = boundaryPoint(src.x, src.y, src.w / 2 + 3, src.h / 2 + 3, dst.x, dst.y);
  const end = boundaryPoint(dst.x, dst.y, dst.w / 2 + 9, dst.h / 2 + 9, src.x, src.y);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = alpha > 0.9 ? 1.85 : 1.5;
  ctx.lineCap = 'round';
  if (dashed) ctx.setLineDash([6, 5]);

  if (curve) {
    const cx = (start.x + end.x) / 2 + curve.x;
    const cy = (start.y + end.y) / 2 + curve.y;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(cx, cy, end.x, end.y);
    ctx.stroke();
    ctx.restore();

    const angle = Math.atan2(end.y - cy, end.x - cx);
    arrowHead(ctx, end.x, end.y, angle, color, 8, alpha);

    return {
      pointAt: t => {
        const mt = 1 - t;
        return {
          x: mt * mt * start.x + 2 * mt * t * cx + t * t * end.x,
          y: mt * mt * start.y + 2 * mt * t * cy + t * t * end.y,
        };
      },
      angleAt: t => {
        const dx = 2 * (1 - t) * (cx - start.x) + 2 * t * (end.x - cx);
        const dy = 2 * (1 - t) * (cy - start.y) + 2 * t * (end.y - cy);
        return Math.atan2(dy, dx);
      },
    };
  }

  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  ctx.restore();
  arrowHead(ctx, end.x, end.y, angle, color, 8, alpha);

  return {
    pointAt: t => ({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }),
    angleAt: () => angle,
  };
}

/**
 * Archify 风格边流光彗星（软尾迹 + 光晕 + 亮核）。
 * 沿已有几何边叠加独立流光层，不破坏原始实线/虚线与箭头语义。
 */
function drawComet(ctx, edgeGeo, phase, color, intensity = 1) {
  if (phase < 0 || phase > 1 || intensity <= 0.02) return;
  const tailLen = 0.22;
  const steps = 10;

  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < steps; i++) {
    const f0 = i / steps;
    const f1 = (i + 1) / steps;
    const t0 = Math.max(0, phase - tailLen * (1 - f0));
    const t1 = Math.max(0, phase - tailLen * (1 - f1));
    if (t1 <= t0) continue;
    const p0 = edgeGeo.pointAt(t0);
    const p1 = edgeGeo.pointAt(t1);
    const fade = Math.pow(f1, 1.8) * intensity;
    ctx.strokeStyle = withAlpha(color, 0.55 * fade);
    ctx.lineWidth = 1.6 + 2.8 * f1;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }

  const head = edgeGeo.pointAt(phase);
  // 外环柔光
  ctx.fillStyle = withAlpha(color, 0.22 * intensity);
  ctx.beginPath();
  ctx.arc(head.x, head.y, 7.5, 0, Math.PI * 2);
  ctx.fill();

  // 彗星亮核 + 白心
  ctx.fillStyle = withAlpha(color, 0.92 * intensity);
  ctx.beginPath();
  ctx.arc(head.x, head.y, 3.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = `rgba(255,255,255,${(0.92 * intensity).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(head.x, head.y, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 彗星抵达目标节点后向外扩散的一圈柔和落点涟漪。 */
function drawNodeRipple(ctx, node, r, progress, color, strength = 1) {
  if (progress <= 0 || progress >= 1) return;
  const e = easeOut(progress);
  const expand = 4 + e * 14;
  ctx.save();
  ctx.strokeStyle = withAlpha(color, (1 - e) * 0.42 * strength);
  ctx.lineWidth = 2.2 * (1 - e * 0.5);
  ctx.beginPath();
  ctx.roundRect(
    node.x - node.w / 2 - expand,
    node.y - node.h / 2 - expand,
    node.w + expand * 2,
    node.h + expand * 2,
    r + expand * 0.7,
  );
  ctx.stroke();
  ctx.restore();
}

function drawEdgeLabel(ctx, text, pt, angle, color, alpha = 1) {
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const x = pt.x + nx * 15;
  const y = pt.y + ny * 15;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `600 10.5px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 16;

  ctx.fillStyle = C.labelBg;
  ctx.shadowColor = 'rgba(0,0,0,.08)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 1;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 10, w, 20, 10);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = C.labelLine;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

const shadowPatches = new Map();

function drawShadowPatch(ctx, left, top, w, h, r) {
  const key = w + 'x' + h + 'x' + r;
  let patch = shadowPatches.get(key);

  if (patch === undefined) {
    const pad = 12;
    patch = document.createElement('canvas');
    patch.width = w + pad * 2;
    patch.height = h + pad * 2;
    const g = patch.getContext('2d');

    g.shadowColor = 'rgba(0,0,0,.07)';
    g.shadowBlur = 14;
    g.shadowOffsetY = 4;
    g.fillStyle = '#000';
    g.beginPath();
    g.roundRect(pad, pad, w, h, r);
    g.fill();

    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.roundRect(pad, pad, w, h, r);
    g.fill();

    shadowPatches.set(key, patch);
  }

  ctx.drawImage(patch, left - 12, top - 12);
}

function drawProcessNode(ctx, label, x, y, tone = 'idle', sub = null, size = null, alpha = 1) {
  const w = size?.w ?? P_W;
  const h = size?.h ?? P_H;
  const r = size?.r ?? P_R;
  const compact = w < 140;

  const palette = {
    idle: { bar: C.mute, line: C.muteLine, fill: C.muteSoft, ink: C.ink2 },
    accent: { bar: C.accent, line: C.accentLine, fill: C.surface, ink: C.ink },
    ok: { bar: C.ok, line: C.okLine, fill: C.okSoft, ink: C.okInk },
    warn: { bar: C.warn, line: C.warnLine, fill: C.warnSoft, ink: C.warnInk },
    danger: { bar: C.danger, line: C.dangerLine, fill: C.dangerSoft, ink: C.dangerInk },
  }[tone] || { bar: C.accent, line: C.accentLine, fill: C.surface, ink: C.ink };

  const left = x - w / 2, top = y - h / 2;

  ctx.save();
  ctx.globalAlpha = alpha;
  drawShadowPatch(ctx, left, top, w, h, r);

  ctx.fillStyle = palette.fill;
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, r);
  ctx.fill();

  const dotX = left + (compact ? 16 : 22);
  ctx.fillStyle = palette.bar;
  ctx.beginPath();
  ctx.arc(dotX, y, compact ? 3.5 : 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left + .5, top + .5, w - 1, h - 1, r);
  ctx.stroke();

  const textX = left + (compact ? 26 : 34);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (sub) {
    ctx.fillStyle = palette.ink;
    ctx.font = `600 ${compact ? 13 : 14.5}px ${FONT}`;
    ctx.fillText(label, textX, y - (compact ? 7 : 8));
    ctx.fillStyle = tone === 'warn' ? C.warn : C.ink3;
    ctx.font = `500 9.5px ${MONO}`;
    ctx.fillText(sub, textX, y + (compact ? 8 : 10));
  } else {
    ctx.fillStyle = palette.ink;
    ctx.font = `600 ${compact ? 13 : 14.5}px ${FONT}`;
    ctx.fillText(label, textX, y);
  }
  ctx.restore();
}

function drawResourceNode(ctx, label, x, y, tone = 'free', instances = 1, usedCount = 0, size = null, alpha = 1) {
  const w = size?.w ?? R_W;
  const h = size?.h ?? R_H;
  const r = size?.r ?? R_R;
  const compact = w < 80;

  const palette = {
    free: { line: C.muteLine, fill: C.surface, ink: C.ink2, dot: C.ink4 },
    held: { line: C.okLine, fill: C.okSoft, ink: C.ok, dot: C.ok },
    warn: { line: C.warnLine, fill: C.warnSoft, ink: C.warn, dot: C.warn },
    danger: { line: C.dangerLine, fill: C.dangerSoft, ink: C.dangerInk, dot: C.danger },
  }[tone] || { line: C.muteLine, fill: C.surface, ink: C.ink2, dot: C.ink4 };

  const left = x - w / 2, top = y - h / 2;

  ctx.save();
  ctx.globalAlpha = alpha;
  drawShadowPatch(ctx, left, top, w, h, r);

  ctx.fillStyle = palette.fill;
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, r);
  ctx.fill();

  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left + .5, top + .5, w - 1, h - 1, r);
  ctx.stroke();

  const n = Math.max(1, Math.min(4, instances));
  const used = Math.max(0, Math.min(n, usedCount));
  const gapX = compact ? 11 : 15;
  const startX = x - ((n - 1) * gapX) / 2;
  const radius = n === 1 ? (compact ? 3.8 : 4.5) : (compact ? 3.1 : 3.8);
  const dotY = y + (compact ? 13 : n > 1 ? 14 : 17);

  for (let i = 0; i < n; i++) {
    const cx = startX + i * gapX;
    ctx.beginPath();
    ctx.arc(cx, dotY, radius, 0, Math.PI * 2);
    if (i < used || (n === 1 && tone !== 'free')) {
      ctx.fillStyle = palette.dot;
      ctx.globalAlpha = .85 * alpha;
      ctx.fill();
    } else if (n === 1) {
      ctx.fillStyle = palette.dot;
      ctx.globalAlpha = .65 * alpha;
      ctx.fill();
    } else {
      ctx.fillStyle = C.surface;
      ctx.globalAlpha = alpha;
      ctx.fill();
      ctx.strokeStyle = C.ink4;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = alpha;

  ctx.fillStyle = palette.ink;
  ctx.font = `600 ${compact ? 13.5 : 15}px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y - (compact ? 10 : n > 1 ? 18 : 16));

  if (n > 1 && !compact) {
    const avail = n - used;
    ctx.fillStyle = avail > 0 ? C.ok : palette.ink;
    ctx.font = `600 9.5px ${MONO}`;
    ctx.fillText(`余 ${avail}/${n}`, x, y + 32);
  }
  ctx.restore();
}

function drawStamp(ctx, x, y, scale = 1, alpha = .58, t = 1, kind = 'deadlock') {
  const meta = {
    deadlock: { text: 'DEADLOCK · 死锁', color: C.danger, fill: 'rgba(224,53,43,.05)', width: 168 },
    reducible: { text: '有环 · 多实例可化简', color: C.warn, fill: 'rgba(201,52,10,.06)', width: 184 },
    safe: { text: 'PREVENTED · 无死锁', color: C.ok, fill: 'rgba(29,158,75,.06)', width: 182 },
  }[kind] || { text: 'DEADLOCK · 死锁', color: C.danger, fill: 'rgba(224,53,43,.05)', width: 168 };

  const halfW = meta.width / 2;

  if (t < 1 && kind === 'deadlock') {
    const e = easeOut(t);
    ctx.save();
    ctx.strokeStyle = meta.color;
    ctx.globalAlpha = (1 - e) * .26;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x - halfW - e * 34, y - 20 - e * 14, meta.width + e * 68, 40 + e * 28, 6);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-7 * Math.PI / 180);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;

  ctx.strokeStyle = meta.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-halfW, -20, meta.width, 40, 8);
  ctx.stroke();
  ctx.fillStyle = meta.fill;
  ctx.fill();

  ctx.fillStyle = meta.color;
  ctx.font = `600 13px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(meta.text, 0, 1);
  ctx.restore();
}

function drawHalo(ctx, x, y, w, h, r, color = 'rgba(224,53,43,.13)') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(x - w / 2 - 5, y - h / 2 - 5, w + 10, h + 10, r + 5);
  ctx.stroke();
  ctx.restore();
}

function drawSelect(ctx, x, y, w, h, r) {
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  ctx.shadowColor = 'rgba(0,113,227,.25)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.roundRect(x - w / 2 - 4, y - h / 2 - 4, w + 8, h + 8, r + 4);
  ctx.stroke();
  ctx.restore();
}

function drawEmptyHint(ctx, W, H, title, sub) {
  const w = 400, h = 88;

  ctx.save();
  ctx.fillStyle = C.emptyBg;
  ctx.beginPath();
  ctx.roundRect(W / 2 - w / 2, H / 2 - h / 2, w, h, 18);
  ctx.fill();

  ctx.strokeStyle = C.emptyLine;
  ctx.setLineDash([5, 5]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(W / 2 - w / 2, H / 2 - h / 2, w, h, 18);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.ink2;
  ctx.font = `600 14px ${FONT}`;
  ctx.fillText(title, W / 2, H / 2 - 12);
  ctx.fillStyle = C.ink3;
  ctx.font = `400 12.5px ${FONT}`;
  ctx.fillText(sub, W / 2, H / 2 + 13);
  ctx.restore();
}

function paintBackground(ctx, W, H, deadT, tint = 'danger') {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  if (deadT > 0.002) {
    ctx.fillStyle = tint === 'warn'
      ? `rgba(201, 52, 10, ${0.024 * deadT})`
      : `rgba(224, 53, 43, ${0.032 * deadT})`;
    ctx.fillRect(0, 0, W, H);
  }

  drawGrid(ctx, W, H);
  drawCornerTicks(ctx, W, H);
}

function index(list) {
  const m = {};
  list.forEach(n => { m[n.id] = n; });
  return m;
}

function classicPairLayout(processes, resources, W, H) {
  const px = [W * 0.3, W * 0.7];
  const py = H * 0.26;
  const ry = H * 0.76;

  return {
    p: processes.map((p, i) => ({ id: p.id, x: px[i % 2], y: py, w: P_W, h: P_H, r: P_R })),
    r: resources.map((r, i) => ({ id: r.id, x: px[i % 2], y: ry, w: R_W, h: R_H, r: R_R })),
  };
}

function classicRingLayout(processes, resources, W, H) {
  const cx = W * 0.5, cy = H * 0.51;
  const n = Math.max(1, processes.length);
  const m = Math.max(1, resources.length);
  const pRx = 318, pRy = 148;
  const rRx = 186, rRy = 96;

  return {
    p: processes.map((p, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return { id: p.id, x: cx + Math.cos(ang) * pRx, y: cy + Math.sin(ang) * pRy, w: RP_W, h: RP_H, r: RP_R };
    }),
    r: resources.map((r, i) => {
      const ang = -Math.PI / 2 + ((i - 0.5) * 2 * Math.PI) / m;
      return { id: r.id, x: cx + Math.cos(ang) * rRx, y: cy + Math.sin(ang) * rRy, w: RR_W, h: RR_H, r: RR_R };
    }),
  };
}

function graphLayout(processes, resources, W) {
  const place = (list, yTop, yBottom, w, h, maxRows) => {
    const rowCount = Math.min(maxRows, Math.max(1, Math.ceil(list.length / 4)));
    const perRow = Math.ceil(list.length / rowCount);

    return list.map((item, i) => {
      const row = Math.floor(i / perRow);
      const idx = i % perRow;
      const inRow = Math.min(perRow, list.length - row * perRow);
      const roomy = W - w - 80;
      const step = inRow > 1 ? Math.min(330, Math.max(w + 12, (roomy - w) / (inRow - 1))) : 0;
      const span = (inRow - 1) * step;

      return {
        id: item.id,
        x: W / 2 - span / 2 + idx * step,
        y: rowCount === 1 ? yTop : yTop + (yBottom - yTop) * (row / (rowCount - 1)),
        w, h,
      };
    });
  };

  return {
    p: place(processes, 118, 236, P_W, P_H, 2),
    r: place(resources, 360, 360, R_W, R_H, 1),
  };
}

/**
 * 为已绘制的边叠加 Live 连续流光或单次有界脉冲，并收集目标节点的落点涟漪。
 */
function renderFlowOverlay(ctx, s, drawnEdges, now, liveFlow, allowMotion) {
  const ripples = [];
  if (!allowMotion || drawnEdges.length === 0) return { ripples, hasBurst: false };

  const hasBurst = trackEdgeBursts(s, drawnEdges.map(e => e.key), now, allowMotion);

  drawnEdges.forEach((edge, idx) => {
    const burstStart = s.bursts.get(edge.key);

    // 1. 新增边触发的单次有界彗星 + 抵达涟漪（Still 模式下同样可用，560ms 后自动收敛）
    if (burstStart !== undefined) {
      const p = clamp01((now - burstStart) / BURST_MS);
      const cometP = clamp01(p / 0.72);
      if (p < 0.78) {
        drawComet(ctx, edge.geo, easeOut(cometP), edge.color, edge.alpha);
      }
      if (p >= 0.58) {
        const rp = clamp01((p - 0.58) / 0.42);
        ripples.push({ node: edge.dst, r: edge.dstR, progress: rp, color: edge.color, strength: edge.alpha });
      }
    }

    // 2. 用户显式开启 Live 动态流：共享周期彗星 + 较淡余晖 + 周期落点涟漪
    if (liveFlow) {
      const stagger = drawnEdges.length > 1 ? (idx / drawnEdges.length) * 0.55 : 0;
      const cycle = ((now / LIVE_CYCLE_MS) + stagger) % 1;
      // 主彗星（前 78% 周期沿边滑行，后 22% 周期在终点扩散涟漪）
      if (cycle < 0.78) {
        drawComet(ctx, edge.geo, cycle / 0.78, edge.color, 0.95 * edge.alpha);
      } else {
        const rp = (cycle - 0.78) / 0.22;
        ripples.push({ node: edge.dst, r: edge.dstR, progress: rp, color: edge.color, strength: 0.78 * edge.alpha });
      }
      // 余晖副彗星（滞后 0.44 周期，亮度更柔和）
      const echo = (cycle + 0.56) % 1;
      if (echo < 0.78) {
        drawComet(ctx, edge.geo, echo / 0.78, edge.color, 0.34 * edge.alpha);
      }
    }
  });

  return { ripples, hasBurst };
}

/**
 * 绘制经典演示与预防对照画布（支持双节点对称布局与 5×5 环形哲学家布局）。
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object[]} processes
 * @param {object[]} resources
 * @param {boolean} deadlocked
 * @param {{layout?:'pair'|'ring', prevented?:boolean, liveFlow?:boolean}} [opts]
 */
export function drawClassic(ctx, processes, resources, deadlocked, opts = {}) {
  applyTheme(opts.theme);
  const canvas = ctx.canvas;
  const { W, H } = beginFrame(ctx);
  const s = animOf(canvas);
  const k = tick(s);
  const now = performance.now();
  const allowMotion = !prefersReducedMotion();
  const liveFlow = Boolean(opts.liveFlow && allowMotion);
  s.moving = false;

  const layoutMode = opts.layout === 'ring' ? 'ring' : 'pair';
  const layoutKey = layoutMode + ':' + processes.map(p => p.id).join(',');
  if (s.lastLayoutKey !== layoutKey) {
    s.pos.clear();
    s.edgeKeys.clear();
    s.bursts.clear();
    s.lastLayoutKey = layoutKey;
  }

  const L = layoutMode === 'ring'
    ? classicRingLayout(processes, resources, W, H)
    : classicPairLayout(processes, resources, W, H);
  const ps = follow(L.p, s, k);
  const rs = follow(L.r, s, k);
  s.layout = { p: ps, r: rs };

  approach(s, 'deadT', deadlocked ? 1 : 0, k, 0.006);
  if (deadlocked) {
    if (!s.stampAt) s.stampAt = now;
  } else {
    s.stampAt = 0;
  }

  paintBackground(ctx, W, H, s.deadT);

  const pn = index(ps), rn = index(rs);
  const holdColor = mixHex(C.ok, C.danger, s.deadT);
  const showLabels = layoutMode === 'pair';
  const drawnEdges = [];

  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    const { owners } = ownersOf(res);
    owners.forEach(ownerId => {
      const p = pn[ownerId];
      if (!p) return;
      const geo = drawEdge(ctx, p, r, holdColor, false);
      if (showLabels) drawEdgeLabel(ctx, '持有', geo.pointAt(0.5), geo.angleAt(0.5), holdColor);
      drawnEdges.push({ key: `h:${ownerId}->${r.id}`, geo, color: holdColor, dst: r, dstR: r.r, alpha: 1 });
    });
  });

  ps.forEach((p, i) => {
    const proc = processes.find(x => x.id === p.id);
    const waits = waitsOf(proc);
    waits.forEach((rid, wi) => {
      const r = rn[rid];
      if (!r) return;
      const curve = layoutMode === 'pair'
        ? (i === 0 ? { x: 0, y: 58 + wi * 20 } : { x: 0, y: -58 - wi * 20 })
        : null;
      const geo = drawEdge(ctx, p, r, C.danger, true, curve);
      if (showLabels) drawEdgeLabel(ctx, '等待', geo.pointAt(0.76), geo.angleAt(0.76), C.danger);
      drawnEdges.push({ key: `w:${p.id}->${rid}`, geo, color: C.danger, dst: r, dstR: r.r, alpha: 1 });
    });
  });

  const { ripples, hasBurst } = renderFlowOverlay(ctx, s, drawnEdges, now, liveFlow, allowMotion);

  // 落点涟漪绘在节点之下、边之上，柔和不遮挡文字
  ripples.forEach(rp => drawNodeRipple(ctx, rp.node, rp.r, rp.progress, rp.color, rp.strength));

  ps.forEach(p => {
    const size = { w: p.w, h: p.h, r: p.r };
    if (s.deadT > .5) drawHalo(ctx, p.x, p.y, p.w, p.h, p.r);
    const prefix = layoutMode === 'ring' ? '' : '进程 ';
    const tone = s.deadT > .5 ? 'danger' : opts.prevented ? 'ok' : 'accent';
    drawProcessNode(ctx, prefix + p.id, p.x, p.y, tone, null, size);
  });

  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    const { instances, owners } = ownersOf(res);
    const held = owners.length > 0;
    const tone = held ? (s.deadT > .5 ? 'danger' : 'held') : 'free';
    const size = { w: r.w, h: r.h, r: r.r };
    if (s.deadT > .5 && held) drawHalo(ctx, r.x, r.y, r.w, r.h, r.r);
    drawResourceNode(ctx, r.id, r.x, r.y, tone, instances, owners.length, size);
  });

  if (s.deadT > 0.02) {
    const t = s.stampAt ? clamp01((now - s.stampAt) / 430) : 1;
    drawStamp(ctx, W - 150, H - 56, 1.55 - 0.55 * easeOutBack(t), 0.58 * clamp01(t * 2.2), t, 'deadlock');
  } else if (opts.prevented) {
    drawStamp(ctx, W - 152, H - 56, 1, 0.72, 1, 'safe');
  }

  const more = s.moving
    || hasBurst
    || (liveFlow && drawnEdges.length > 0)
    || s.deadT !== (deadlocked ? 1 : 0)
    || (s.stampAt > 0 && now - s.stampAt < 470);
  schedule(canvas, ctx, { kind: 'classic', p: processes, r: resources, dead: deadlocked, opts }, more);
}

/**
 * 绘制自由配置 / 检测恢复共用的单/多实例资源分配图。
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object[]} processes
 * @param {object[]} resources
 * @param {Set<string>} deadProcs
 * @param {string|null} [activeId]
 * @param {{
 *   cycleWithoutDeadlock?:boolean,
 *   hangingWaiters?:Set<string>,
 *   wfgCycleNodes?:Set<string>,
 *   liveFlow?:boolean,
 *   hoverId?:string|null,
 * }} [opts]
 */
export function drawGraph(ctx, processes, resources, deadProcs, activeId = null, opts = {}) {
  applyTheme(opts.theme);
  const canvas = ctx.canvas;
  const { W, H } = beginFrame(ctx);
  const s = animOf(canvas);
  const k = tick(s);
  const now = performance.now();
  const allowMotion = !prefersReducedMotion();
  const liveFlow = Boolean(opts.liveFlow && allowMotion);
  const focusId = opts.hoverId || activeId || null;
  s.moving = false;

  const L = graphLayout(processes, resources, W);
  const ps = follow(L.p, s, k);
  const rs = follow(L.r, s, k);
  s.layout = { p: ps, r: rs };

  const anyDead = deadProcs.size > 0;
  const cycleSafe = Boolean(!anyDead && opts.cycleWithoutDeadlock);
  const hangingSet = opts.hangingWaiters instanceof Set ? opts.hangingWaiters : new Set();
  const warnNodes = cycleSafe && opts.wfgCycleNodes instanceof Set ? opts.wfgCycleNodes : new Set();

  approach(s, 'deadT', anyDead ? 1 : 0, k, 0.006);
  if (anyDead) {
    if (!s.stampAt) s.stampAt = now;
  } else {
    s.stampAt = 0;
  }

  paintBackground(ctx, W, H, anyDead ? s.deadT : cycleSafe ? 1 : 0, cycleSafe ? 'warn' : 'danger');

  const pn = index(ps), rn = index(rs);

  const holdEdges = [];
  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    const { owners } = ownersOf(res);
    const byProc = new Map();
    owners.forEach(pid => byProc.set(pid, (byProc.get(pid) || 0) + 1));
    byProc.forEach((count, pid) => {
      if (pn[pid]) holdEdges.push({ p: pn[pid], r, pid, rid: r.id, count });
    });
  });

  const waitEdges = [];
  ps.forEach(p => {
    const proc = processes.find(x => x.id === p.id);
    const byRes = new Map();
    waitsOf(proc).forEach(rid => byRes.set(rid, (byRes.get(rid) || 0) + 1));
    byRes.forEach((count, rid) => {
      if (rn[rid]) waitEdges.push({ p, r: rn[rid], pid: p.id, rid, count });
    });
  });

  // 悬停意图聚焦（Intent Trace）：计算与 focusId 直接相连的节点集合
  const focusConnected = new Set();
  if (focusId) {
    focusConnected.add(focusId);
    holdEdges.forEach(e => {
      if (e.pid === focusId || e.rid === focusId) {
        focusConnected.add(e.pid);
        focusConnected.add(e.rid);
      }
    });
    waitEdges.forEach(e => {
      if (e.pid === focusId || e.rid === focusId) {
        focusConnected.add(e.pid);
        focusConnected.add(e.rid);
      }
    });
  }

  const edgeCount = holdEdges.length + waitEdges.length;
  const showLabels = edgeCount <= 8;

  if (edgeCount === 0 && !activeId) {
    drawEmptyHint(ctx, W, H, '当前没有等待关系', '点画布上的进程节点申请资源，或在左栏加载教学案例');
  }

  const drawnEdges = [];

  holdEdges.forEach(({ p, r, pid, rid, count }) => {
    const dead = deadProcs.has(pid);
    const warn = !dead && warnNodes.has(pid);
    const color = dead ? C.danger : warn ? C.warn : C.ok;
    const isHit = !focusId || pid === focusId || rid === focusId;
    const alpha = isHit ? 1 : 0.24;
    const geo = drawEdge(ctx, p, r, color, false, null, alpha);
    if ((showLabels || count > 1) && isHit) {
      drawEdgeLabel(ctx, count > 1 ? `持有 ×${count}` : '持有', geo.pointAt(0.5), geo.angleAt(0.5), color, alpha);
    }
    drawnEdges.push({ key: `h:${pid}->${rid}:${count}`, geo, color, dst: r, dstR: R_R, alpha });
  });

  const waitTotal = waitEdges.length;
  waitEdges.forEach(({ p, r, pid, rid, count }, wi) => {
    const many = waitTotal >= 2;
    const curve = many ? { x: 0, y: wi % 2 === 0 ? 48 : -48 } : null;
    const at = many ? 0.26 + (wi % 3) * 0.13 : 0.5;
    const waitColor = cycleSafe ? C.warn : hangingSet.has(pid) && !deadProcs.has(pid) ? C.warn : C.danger;
    const isHit = !focusId || pid === focusId || rid === focusId;
    const alpha = isHit ? 1 : 0.24;
    const geo = drawEdge(ctx, p, r, waitColor, true, curve, alpha);
    if ((showLabels || count > 1) && isHit) {
      drawEdgeLabel(ctx, count > 1 ? `等待 ×${count}` : '等待', geo.pointAt(at), geo.angleAt(at), waitColor, alpha);
    }
    drawnEdges.push({ key: `w:${pid}->${rid}:${count}`, geo, color: waitColor, dst: r, dstR: R_R, alpha });
  });

  const { ripples, hasBurst } = renderFlowOverlay(ctx, s, drawnEdges, now, liveFlow, allowMotion);
  ripples.forEach(rp => drawNodeRipple(ctx, rp.node, rp.r, rp.progress, rp.color, rp.strength));

  ps.forEach(p => {
    const dead = deadProcs.has(p.id);
    const hanging = !dead && hangingSet.has(p.id);
    const warn = !dead && (hanging || warnNodes.has(p.id));
    const alpha = !focusId || focusConnected.has(p.id) ? 1 : 0.42;
    if (dead && alpha > 0.5) drawHalo(ctx, p.x, p.y, p.w, p.h, P_R);
    else if (warn && alpha > 0.5) drawHalo(ctx, p.x, p.y, p.w, p.h, P_R, 'rgba(201,52,10,.12)');

    const sub = hanging ? '悬挂阻塞（不在环内）' : warnNodes.has(p.id) ? '环内 · 可化简' : null;
    drawProcessNode(ctx, '进程 ' + p.id, p.x, p.y, dead ? 'danger' : warn ? 'warn' : 'accent', sub, null, alpha);
  });

  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    const { instances, owners } = ownersOf(res);
    const held = owners.length > 0;
    const dead = held && owners.some(o => deadProcs.has(o));
    const warn = !dead && held && owners.some(o => warnNodes.has(o));
    const alpha = !focusId || focusConnected.has(r.id) ? 1 : 0.42;
    if (dead && alpha > 0.5) drawHalo(ctx, r.x, r.y, r.w, r.h, R_R);
    drawResourceNode(
      ctx,
      r.id,
      r.x,
      r.y,
      dead ? 'danger' : warn ? 'warn' : held ? 'held' : 'free',
      instances,
      owners.length,
      null,
      alpha,
    );
  });

  if (activeId) {
    const p = ps.find(n => n.id === activeId);
    if (p) drawSelect(ctx, p.x, p.y, p.w, p.h, P_R);
    const r = rs.find(n => n.id === activeId);
    if (r) drawSelect(ctx, r.x, r.y, r.w, r.h, R_R);
  }

  if (s.deadT > 0.02) {
    const t = s.stampAt ? clamp01((now - s.stampAt) / 430) : 1;
    drawStamp(ctx, W - 140, 46, 1.55 - 0.55 * easeOutBack(t), 0.58 * clamp01(t * 2.2), t, 'deadlock');
  } else if (cycleSafe) {
    drawStamp(ctx, W - 148, 46, 1, 0.76, 1, 'reducible');
  }

  const more = s.moving
    || hasBurst
    || (liveFlow && drawnEdges.length > 0)
    || s.deadT !== (anyDead ? 1 : 0)
    || (s.stampAt > 0 && now - s.stampAt < 470);
  schedule(canvas, ctx, { kind: 'graph', p: processes, r: resources, dead: deadProcs, active: activeId, opts }, more);
}
