// SPDX-License-Identifier: Apache-2.0
/**
 * Canvas 渲染层。
 *
 * 只负责「把状态画出来」，不修改任何业务数据：
 *  - 逻辑坐标系固定为 1040×400 / 1040×460，按 devicePixelRatio 放大位图；
 *  - 节点位置用缓动跟随，状态变化时不会瞬移；
 *  - 死锁出现时叠加红色底纹、光晕和 DEADLOCK 印章。
 */

// 与 styles.css 的 :root 设计令牌保持一致；Canvas 不能直接用 CSS 变量，所以在这里复刻一份。
const C = {
  bg: '#FBFBFD',
  gridMinor: '#F4F4F6',
  gridMajor: '#ECECF0',
  ink: '#1D1D1F',
  ink2: '#6E6E73',
  ink3: '#86868B',
  ink4: '#AEAEB2',
  accent: '#0071E3',
  accentLine: '#B8DBFF',
  ok: '#1D9E4B',
  okSoft: '#F1FBF4',
  okLine: '#BFE8CC',
  danger: '#E0352B',
  dangerSoft: '#FFF2F1',
  dangerLine: '#FFD3CF',
  mute: '#AEAEB2',
  muteSoft: '#F5F5F7',
  muteLine: '#DEDEDF',
};

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';
const MONO = '"SF Mono", ui-monospace, Menlo, Consolas, monospace';

// 节点尺寸（逻辑像素）：进程是横向卡片，资源是方形卡片。
const P_W = 168, P_H = 66, P_R = 20;
const R_W = 96, R_H = 96, R_R = 26;

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = t => 1 - Math.pow(1 - t, 3);
const easeOutBack = t => {
  const c = 1.70158;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

// canvas.width 会被 DPR 放大，这里缓存一份「逻辑宽高」，布局始终按逻辑坐标计算。
const logicalSize = new WeakMap();

function logicalOf(canvas) {
  let size = logicalSize.get(canvas);
  if (!size) {
    size = { w: canvas.width, h: canvas.height };
    logicalSize.set(canvas, size);
  }
  return size;
}

/**
 * 每帧开始前校准位图尺寸与变换矩阵。
 * 只在 DPR 变化时重设 canvas.width，避免每帧清空画布导致额外开销。
 */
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

// 每个 canvas 一份动画状态：节点当前位置、死锁过渡进度、印章出现时间、rAF 句柄等。
const animStore = new WeakMap();

function animOf(canvas) {
  let s = animStore.get(canvas);
  if (!s) {
    s = {
      pos: new Map(),      // id -> 当前缓动位置
      deadT: 0,            // 0 = 正常，1 = 完全进入死锁视觉
      stampAt: 0,          // 印章动画开始时间
      raf: 0,              // 已排队的 requestAnimationFrame
      tPrev: 0,            // 上一帧时间，用来算与帧率无关的缓动系数
      pending: null,       // 最新一帧的绘制参数
      moving: false,       // 本帧是否还有节点在移动
      layout: { p: [], r: [] },
    };
    animStore.set(canvas, s);
  }
  return s;
}

/** 供点击命中检测使用：返回上一帧实际绘制的节点位置。 */
export function getNodeLayout(canvas) {
  return animOf(canvas).layout;
}

/** 归一化时间步长，保证 60Hz / 120Hz 下的缓动速度一致。 */
function tick(s) {
  const now = performance.now();
  const dt = s.tPrev ? Math.min(60, now - s.tPrev) : 16;
  s.tPrev = now;
  return 1 - Math.pow(0.78, dt / 16.667);
}

/**
 * 让节点从上一帧位置缓动到目标位置。
 * 小于 0.5px 时直接吸附，避免长期残留微小抖动导致 rAF 空转。
 */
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

/** 让 s[key] 缓动逼近 target，并在足够接近时吸附。 */
function approach(s, key, target, k, eps) {
  s[key] += (target - s[key]) * k;
  if (Math.abs(target - s[key]) < eps) s[key] = target;
  return s[key];
}

/**
 * 动画还没收敛时，把下一帧的绘制排到 rAF。
 * 同一时间只允许一个 rAF 在排队；pending 始终保存最新状态，避免积压。
 */
function schedule(canvas, ctx, args, more) {
  const s = animOf(canvas);
  s.pending = args;
  if (s.raf || !more) return;

  s.raf = requestAnimationFrame(() => {
    s.raf = 0;
    const a = s.pending;
    if (!a) return;
    if (a.kind === 'classic') drawClassic(ctx, a.p, a.r, a.dead);
    else drawGraph(ctx, a.p, a.r, a.dead, a.active);
  });
}

function hex2rgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 两个十六进制颜色按 t 线性混合，用于「正常 → 死锁」的渐变。 */
function mixHex(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const A = hex2rgb(a), B = hex2rgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}

/** 画背景网格：32px 细线 + 160px 粗线。 */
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

/** 画布四角的小刻度，让画布看起来像一张工程图纸。 */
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

/**
 * 求从矩形中心射向目标点时，与矩形边界的交点。
 * 用于让连线停在卡片边缘，而不是穿过卡片。
 */
function boundaryPoint(cx, cy, hw, hh, tx, ty) {
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx ? hw / Math.abs(dx) : Infinity;
  const sy = dy ? hh / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

/** 在 (x, y) 处按 angle 方向画一个实心箭头。 */
function arrowHead(ctx, x, y, angle, color, size = 8) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - .38), y - size * Math.sin(angle - .38));
  ctx.lineTo(x - size * Math.cos(angle + .38), y - size * Math.sin(angle + .38));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * 画一条有向边。
 * curve 为 null 时画直线，否则用二次贝塞尔曲线绕开节点；
 * 返回 pointAt / angleAt，方便在边的任意位置放标签。
 */
function drawEdge(ctx, src, dst, color, dashed, curve = null) {
  const start = boundaryPoint(src.x, src.y, src.w / 2 + 3, src.h / 2 + 3, dst.x, dst.y);
  const end = boundaryPoint(dst.x, dst.y, dst.w / 2 + 9, dst.h / 2 + 9, src.x, src.y);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.7;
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
    arrowHead(ctx, end.x, end.y, angle, color);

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
  arrowHead(ctx, end.x, end.y, angle, color);

  return {
    pointAt: t => ({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }),
    angleAt: () => angle,
  };
}

/** 在边中点附近画一个白底小标签（「持有」/「等待」）。 */
function drawEdgeLabel(ctx, text, pt, angle, color) {
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const x = pt.x + nx * 15;
  const y = pt.y + ny * 15;

  ctx.save();
  ctx.font = `600 10.5px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 16;

  ctx.fillStyle = 'rgba(255,255,255,.97)';
  ctx.shadowColor = 'rgba(0,0,0,.06)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 1;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 10, w, 20, 10);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(0,0,0,.05)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// 阴影贴图按尺寸缓存：同一尺寸只生成一次，避免每帧重新 blur。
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

    // 挖掉中间，只留下阴影，再叠加到主画布上。
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.roundRect(pad, pad, w, h, r);
    g.fill();

    shadowPatches.set(key, patch);
  }

  ctx.drawImage(patch, left - 12, top - 12);
}

/**
 * 进程节点：左侧圆点 + 名称，可选第二行小字。
 * tone 控制配色：idle（灰）/ accent（蓝）/ danger（红）。
 */
function drawProcessNode(ctx, label, x, y, tone = 'idle', sub = null) {
  const palette = {
    idle: { bar: C.mute, line: C.muteLine, fill: C.muteSoft, ink: C.ink2 },
    accent: { bar: C.accent, line: C.accentLine, fill: '#FFFFFF', ink: C.ink },
    danger: { bar: C.danger, line: C.dangerLine, fill: C.dangerSoft, ink: '#B3261E' },
  }[tone];

  const left = x - P_W / 2, top = y - P_H / 2;

  drawShadowPatch(ctx, left, top, P_W, P_H, P_R);

  ctx.fillStyle = palette.fill;
  ctx.beginPath();
  ctx.roundRect(left, top, P_W, P_H, P_R);
  ctx.fill();

  ctx.fillStyle = palette.bar;
  ctx.beginPath();
  ctx.arc(left + 22, y, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left + .5, top + .5, P_W - 1, P_H - 1, P_R);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (sub) {
    ctx.fillStyle = palette.ink;
    ctx.font = `600 14.5px ${FONT}`;
    ctx.fillText(label, left + 34, y - 8);
    ctx.fillStyle = C.ink4;
    ctx.font = `500 9.5px ${MONO}`;
    ctx.fillText(sub, left + 34, y + 10);
  } else {
    ctx.fillStyle = palette.ink;
    ctx.font = `600 14.5px ${FONT}`;
    ctx.fillText(label, left + 34, y);
  }
}

/**
 * 资源节点：名称 + 底部小圆点。
 * instances 目前固定为 1，保留多实例的绘制能力，方便以后扩展。
 */
function drawResourceNode(ctx, label, x, y, tone = 'free', instances = 1) {
  const palette = {
    free: { line: C.muteLine, fill: '#FFFFFF', ink: C.ink2, dot: C.ink4 },
    held: { line: C.okLine, fill: C.okSoft, ink: C.ok, dot: C.ok },
    danger: { line: C.dangerLine, fill: C.dangerSoft, ink: '#B3261E', dot: C.danger },
  }[tone];

  const left = x - R_W / 2, top = y - R_H / 2;

  drawShadowPatch(ctx, left, top, R_W, R_H, R_R);

  ctx.fillStyle = palette.fill;
  ctx.beginPath();
  ctx.roundRect(left, top, R_W, R_H, R_R);
  ctx.fill();

  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left + .5, top + .5, R_W - 1, R_H - 1, R_R);
  ctx.stroke();

  const n = Math.max(1, Math.min(4, instances));
  const gapX = 14;
  const startX = x - ((n - 1) * gapX) / 2;
  const radius = n === 1 ? 4.5 : 3.6;
  ctx.fillStyle = palette.dot;
  ctx.globalAlpha = .8;
  for (let i = 0; i < n; i++) {
    ctx.beginPath();
    ctx.arc(startX + i * gapX, y + 17, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = palette.ink;
  ctx.font = `600 15px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y - 16);
}

/**
 * 死锁印章：出现时先放大回弹，再稳定在右上角。
 * t < 1 时额外画一圈向外扩散的红框，强化「刚刚检测到」的感觉。
 */
function drawStamp(ctx, x, y, scale = 1, alpha = .58, t = 1) {
  if (t < 1) {
    const e = easeOut(t);
    ctx.save();
    ctx.strokeStyle = C.danger;
    ctx.globalAlpha = (1 - e) * .26;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x - 84 - e * 34, y - 20 - e * 14, 168 + e * 68, 40 + e * 28, 6);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-7 * Math.PI / 180);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;

  ctx.strokeStyle = C.danger;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-84, -20, 168, 40, 8);
  ctx.stroke();
  ctx.fillStyle = 'rgba(224,53,43,.05)';
  ctx.fill();

  ctx.fillStyle = C.danger;
  ctx.font = `600 13.5px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('DEADLOCK · 死锁', 0, 1);
  ctx.restore();
}

/** 死锁节点外圈的红色光晕。 */
function drawHalo(ctx, x, y, w, h, r) {
  ctx.save();
  ctx.strokeStyle = 'rgba(224,53,43,.13)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(x - w / 2 - 5, y - h / 2 - 5, w + 10, h + 10, r + 5);
  ctx.stroke();
  ctx.restore();
}

/** 点击节点后的蓝色选中框。 */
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

/** 自由配置还没有任何等待关系时，画布中央的提示卡片。 */
function drawEmptyHint(ctx, W, H, title, sub) {
  const w = 400, h = 88;

  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  ctx.beginPath();
  ctx.roundRect(W / 2 - w / 2, H / 2 - h / 2, w, h, 18);
  ctx.fill();

  ctx.strokeStyle = 'rgba(0,0,0,.08)';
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

/** 背景：底色 + 死锁红色蒙层 + 网格 + 四角刻度。 */
function paintBackground(ctx, W, H, deadT) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  if (deadT > 0.002) {
    ctx.fillStyle = `rgba(224, 53, 43, ${0.032 * deadT})`;
    ctx.fillRect(0, 0, W, H);
  }

  drawGrid(ctx, W, H);
  drawCornerTicks(ctx, W, H);
}

/** 把数组按 id 建索引，绘制边时查持有者/资源更快。 */
function index(list) {
  const m = {};
  list.forEach(n => { m[n.id] = n; });
  return m;
}

/** 经典演示的固定布局：两个进程在上，两个资源在下。 */
function classicLayout(processes, resources, W, H) {
  const px = [W * 0.3, W * 0.7];
  const py = H * 0.26;
  const ry = H * 0.76;

  return {
    p: processes.map((p, i) => ({ id: p.id, x: px[i % 2], y: py, w: P_W, h: P_H })),
    r: resources.map((r, i) => ({ id: r.id, x: px[i % 2], y: ry, w: R_W, h: R_H })),
  };
}

/**
 * 自由配置的动态布局：
 *  - 进程最多 8 个，排成 1~2 行；
 *  - 资源最多 8 个，单行均分；
 *  - 同一行内根据可用宽度自动收紧间距，避免超出画布。
 */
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
 * 绘制经典四步演示。
 * 与自由配置的区别：布局固定、等待边带弧度、死锁时所有节点变红。
 */
export function drawClassic(ctx, processes, resources, deadlocked) {
  const canvas = ctx.canvas;
  const { W, H } = beginFrame(ctx);
  const s = animOf(canvas);
  const k = tick(s);
  s.moving = false;

  const L = classicLayout(processes, resources, W, H);
  const ps = follow(L.p, s, k);
  const rs = follow(L.r, s, k);
  s.layout = { p: ps, r: rs };

  approach(s, 'deadT', deadlocked ? 1 : 0, k, 0.006);
  if (deadlocked) {
    if (!s.stampAt) s.stampAt = performance.now();
  } else {
    s.stampAt = 0;
  }

  paintBackground(ctx, W, H, s.deadT);

  const pn = index(ps), rn = index(rs);
  const holdColor = mixHex(C.ok, C.danger, s.deadT);

  // 先画持有边，再画等待边，最后画节点，保证节点盖住线头。
  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    if (!res || !res.owner) return;
    const p = pn[res.owner];
    if (!p) return;
    const e = drawEdge(ctx, p, r, holdColor, false);
    drawEdgeLabel(ctx, '持有', e.pointAt(0.5), e.angleAt(0.5), holdColor);
  });

  ps.forEach((p, i) => {
    const proc = processes.find(x => x.id === p.id);
    if (!proc || !proc.waits) return;
    const r = rn[proc.waits];
    if (!r) return;
    // 两条等待边上下错开，避免重叠
    const curve = i === 0 ? { x: 0, y: 58 } : { x: 0, y: -58 };
    const e = drawEdge(ctx, p, r, C.danger, true, curve);
    drawEdgeLabel(ctx, '等待', e.pointAt(0.76), e.angleAt(0.76), C.danger);
  });

  ps.forEach(p => {
    if (s.deadT > .5) drawHalo(ctx, p.x, p.y, p.w, p.h, P_R);
    drawProcessNode(ctx, '进程 ' + p.id, p.x, p.y, s.deadT > .5 ? 'danger' : 'accent');
  });

  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    const held = res && res.owner;
    const tone = held ? (s.deadT > .5 ? 'danger' : 'held') : 'free';
    if (s.deadT > .5 && held) drawHalo(ctx, r.x, r.y, r.w, r.h, R_R);
    drawResourceNode(ctx, r.id, r.x, r.y, tone, 1);
  });

  if (s.deadT > 0.02) {
    const now = performance.now();
    const t = s.stampAt ? clamp01((now - s.stampAt) / 430) : 1;
    drawStamp(ctx, W - 150, H - 56, 1.55 - 0.55 * easeOutBack(t), 0.58 * clamp01(t * 2.2), t);
  }

  // 只要还有缓动/印章动画没结束，就继续排队下一帧。
  const more = s.moving
    || s.deadT !== (deadlocked ? 1 : 0)
    || (s.stampAt > 0 && performance.now() - s.stampAt < 470);
  schedule(canvas, ctx, { kind: 'classic', p: processes, r: resources, dead: deadlocked }, more);
}

/**
 * 绘制自由配置 / 检测恢复共用的等待图。
 * deadProcs 是处于死锁中的进程集合；activeId 是当前点选的节点。
 */
export function drawGraph(ctx, processes, resources, deadProcs, activeId = null) {
  const canvas = ctx.canvas;
  const { W, H } = beginFrame(ctx);
  const s = animOf(canvas);
  const k = tick(s);
  s.moving = false;

  const L = graphLayout(processes, resources, W);
  const ps = follow(L.p, s, k);
  const rs = follow(L.r, s, k);
  s.layout = { p: ps, r: rs };

  const anyDead = deadProcs.size > 0;
  approach(s, 'deadT', anyDead ? 1 : 0, k, 0.006);
  if (anyDead) {
    if (!s.stampAt) s.stampAt = performance.now();
  } else {
    s.stampAt = 0;
  }

  paintBackground(ctx, W, H, s.deadT);

  const pn = index(ps), rn = index(rs);

  // 边太多时省略「持有/等待」文字标签，避免画面拥挤。
  const edgeCount =
    resources.filter(r => r.owner).length +
    processes.reduce((n, p) => n + p.waits.length, 0);
  const showLabels = edgeCount <= 6;

  if (edgeCount === 0 && !activeId) {
    drawEmptyHint(ctx, W, H, '当前没有等待关系', '点画布上的进程节点，直接申请资源');
  }

  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    if (!res || !res.owner) return;
    const p = pn[res.owner];
    if (!p) return;
    const dead = deadProcs.has(res.owner);
    const color = dead ? C.danger : C.ok;
    const e = drawEdge(ctx, p, r, color, false);
    if (showLabels) drawEdgeLabel(ctx, '持有', e.pointAt(0.5), e.angleAt(0.5), color);
  });

  // 多条等待边用交替弧度和不同标签位置错开，否则会叠在一起。
  const waitTotal = processes.reduce((n, p) => n + p.waits.length, 0);
  let wi = 0;
  ps.forEach(p => {
    const proc = processes.find(x => x.id === p.id);
    if (!proc) return;
    proc.waits.forEach(rid => {
      const r = rn[rid];
      if (!r) return;
      const many = waitTotal >= 2;
      const curve = many ? { x: 0, y: wi % 2 === 0 ? 48 : -48 } : null;
      const at = many ? 0.26 + (wi % 3) * 0.13 : 0.5;
      const e = drawEdge(ctx, p, r, C.danger, true, curve);
      if (showLabels) drawEdgeLabel(ctx, '等待', e.pointAt(at), e.angleAt(at), C.danger);
      wi++;
    });
  });

  ps.forEach(p => {
    const dead = deadProcs.has(p.id);
    if (dead) drawHalo(ctx, p.x, p.y, p.w, p.h, P_R);
    drawProcessNode(ctx, '进程 ' + p.id, p.x, p.y, dead ? 'danger' : 'accent');
  });

  rs.forEach(r => {
    const res = resources.find(x => x.id === r.id);
    const held = res && res.owner;
    const dead = held && deadProcs.has(res.owner);
    if (dead) drawHalo(ctx, r.x, r.y, r.w, r.h, R_R);
    drawResourceNode(ctx, r.id, r.x, r.y, dead ? 'danger' : held ? 'held' : 'free', 1);
  });

  if (activeId) {
    const p = ps.find(n => n.id === activeId);
    if (p) drawSelect(ctx, p.x, p.y, p.w, p.h, P_R);
    const r = rs.find(n => n.id === activeId);
    if (r) drawSelect(ctx, r.x, r.y, r.w, r.h, R_R);
  }

  if (s.deadT > 0.02) {
    const now = performance.now();
    const t = s.stampAt ? clamp01((now - s.stampAt) / 430) : 1;
    drawStamp(ctx, W - 140, 46, 1.55 - 0.55 * easeOutBack(t), 0.58 * clamp01(t * 2.2), t);
  }

  const more = s.moving
    || s.deadT !== (anyDead ? 1 : 0)
    || (s.stampAt > 0 && performance.now() - s.stampAt < 470);
  schedule(canvas, ctx, { kind: 'graph', p: processes, r: resources, dead: deadProcs, active: activeId }, more);
}