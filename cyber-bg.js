/* 赛博朋克主题的动态背景（v7.4，仿真美术版）：
   底图是一张手绘级的霓虹未来城（assets/neon-city.webp，取自本组 mathmodeling-paper-checking 项目，MIT），
   上面叠一层 canvas 动画，光效都“贴”在画里真实的位置上：
   · 弯曲的霓虹扶手上有光脉冲流过；塔楼的竖向灯带有光扫过；环形廊桥偶尔闪过一道高光；
   · 玻璃幕墙的窗灯随机明灭；细雨；两层薄雾慢慢飘；整张画有很慢的镜头推移。
   只在“外观 → 赛博朋克”时运行；最高 30 帧，页面切到后台停帧；系统“减少动态效果”或外观里关特效时只显示静态底图。
   纯装饰，不读写任何实验数据。 */
(function () {
  'use strict';
  const root = document.documentElement;
  const IMG = { w: 2560, h: 1707 };
  /* 画中光路（坐标是占整张图宽高的比例） */
  const SPEC = {
    // 主扶手：从中景廊桥一路弯到右下角
    pipe: [[0.60, 0.615], [0.65, 0.608], [0.70, 0.613], [0.75, 0.625], [0.78, 0.645], [0.80, 0.672], [0.796, 0.70], [0.81, 0.738], [0.85, 0.768], [0.90, 0.80], [0.95, 0.83], [1.0, 0.862]],
    // 竖向灯带：主塔、副塔、中景塔
    strips: [[[0.815, 0.06], [0.815, 0.43]], [[0.832, 0.15], [0.832, 0.45]], [[0.735, 0.25], [0.735, 0.47]], [[0.66, 0.33], [0.665, 0.58]]],
    // 偶尔闪过高光的环廊与阳台
    rails: [[[0.69, 0.395], [0.71, 0.372], [0.75, 0.362], [0.80, 0.36], [0.84, 0.365]], [[0.765, 0.49], [0.80, 0.472], [0.85, 0.462], [0.90, 0.455]], [[0.91, 0.255], [0.95, 0.22], [1.0, 0.185]], [[0.60, 0.985], [0.66, 0.948], [0.72, 0.915], [0.78, 0.893]]],
    // 窗灯闪烁区域 [x0,y0,x1,y1]
    windows: [[0.88, 0.30, 1.0, 0.70], [0.645, 0.30, 0.675, 0.58], [0.80, 0.12, 0.84, 0.44], [0.72, 0.26, 0.745, 0.46]],
    // 远处空中航道（飞行器沿着飞，近大远小）
    lanes: [[[0.50, 0.30], [0.62, 0.27], [0.76, 0.255], [0.90, 0.25], [1.02, 0.24]], [[1.02, 0.40], [0.88, 0.41], [0.74, 0.43], [0.60, 0.46], [0.48, 0.48]], [[0.52, 0.18], [0.66, 0.16], [0.80, 0.145], [1.02, 0.13]]],
    // 室内樱花树（会飘下发光的花瓣）
    trees: [[0.935, 0.40, 0.06], [0.81, 0.635, 0.06], [0.77, 0.85, 0.035]],
    // 湿地面（雨点溅起的小涟漪）
    floor: [0.62, 0.88, 1.0, 1.0],
    // 主塔顶的航标闪光
    beacons: [[0.815, 0.035], [0.735, 0.245], [0.665, 0.325]]
  };
  let host, cv, ctx, W = 0, H = 0, DPR = 1, map = null, raf = 0, last = 0, running = false, built = false;
  let pulses = [], sweeps = [], glints = [], twinkles = [], drops = [], nextGlint = 0, crafts = [], lanes = [], petals = [], ripples = [], bokeh = [], beacons = [];
  const reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const active = () => root.dataset.theme === 'cyber';
  const animated = () => root.dataset.fx !== 'off' && !reduce.matches;
  const rnd = (a, b) => a + Math.random() * (b - a);

  function sprite(rgb, size = 64) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'), r = size / 2, grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, `rgba(${rgb},1)`); grd.addColorStop(0.25, `rgba(${rgb},0.45)`); grd.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grd; g.fillRect(0, 0, size, size); return c;
  }
  let GLOW = null;

  function line(pts) {
    const P = pts.map(([x, y]) => [map.x + x * map.w, map.y + y * map.h]), L = [0];
    for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    return { P, L, len: L[L.length - 1] };
  }
  function at(l, s) {
    s = Math.max(0, Math.min(l.len, s)); let i = 1;
    while (i < l.L.length - 1 && l.L[i] < s) i++;
    const k = (s - l.L[i - 1]) / (l.L[i] - l.L[i - 1] || 1);
    return [l.P[i - 1][0] + (l.P[i][0] - l.P[i - 1][0]) * k, l.P[i - 1][1] + (l.P[i][1] - l.P[i - 1][1]) * k];
  }
  function layout() {
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = host.clientWidth; H = host.clientHeight; if (!W || !H) return;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    // 和 CSS 的 background-size:cover; background-position:right center 一致
    const s = Math.max(W / IMG.w, H / IMG.h), w = IMG.w * s, h = IMG.h * s;
    map = { x: W - w, y: (H - h) / 2, w, h, s };
    const pipe = line(SPEC.pipe);
    pulses = Array.from({ length: 4 }, (_, i) => ({ l: pipe, s: pipe.len * (i / 4), v: rnd(0.05, 0.08) * pipe.len, tail: rnd(0.12, 0.2) * pipe.len, a: rnd(0.8, 1) }));
    sweeps = SPEC.strips.map(p => { const l = line(p); return { l, s: rnd(-l.len, l.len), v: rnd(0.15, 0.28) * l.len, tail: l.len * 0.45, a: 0.75 }; });
    glints = SPEC.rails.map(p => ({ l: line(p), s: -1 }));
    twinkles = [];
    for (const [x0, y0, x1, y1] of SPEC.windows) for (let i = 0; i < 26; i++)
      twinkles.push({ x: map.x + rnd(x0, x1) * map.w, y: map.y + rnd(y0, y1) * map.h, ph: rnd(0, 6.28), sp: rnd(0.15, 0.6), sz: rnd(1.4, 2.6) * Math.max(0.7, map.s * 1.6), warm: Math.random() < 0.6 });
    lanes = SPEC.lanes.map(line);
    crafts = Array.from({ length: 7 }, (_, i) => ({ l: lanes[i % lanes.length], s: rnd(0, 1), v: rnd(0.03, 0.06), z: i % lanes.length }));
    petals = Array.from({ length: 26 }, () => newPetal(true));
    ripples = [];
    bokeh = Array.from({ length: 14 }, () => ({ x: rnd(0, W), y: rnd(0, H), r: rnd(30, 110), vx: rnd(-6, 6), vy: rnd(-4, 2), ph: rnd(0, 6.28), c: Math.random() < 0.5 ? 'cyan' : 'magenta' }));
    beacons = SPEC.beacons.map(([x, y], i) => ({ x: map.x + x * map.w, y: map.y + y * map.h, ph: i * 1.7 }));
    drops = Array.from({ length: Math.min(200, Math.round(W * H / 11000)) }, () => ({ x: rnd(0, W), y: rnd(0, H), l: rnd(10, 24), v: rnd(7, 12) }));
  }
  function newPetal(anywhere) {
    const [tx, ty, tr] = SPEC.trees[(Math.random() * SPEC.trees.length) | 0];
    return { x: map.x + (tx + rnd(-tr, tr)) * map.w, y: map.y + (ty + (anywhere ? rnd(-0.03, 0.12) : rnd(-0.03, 0.02))) * map.h, vy: rnd(8, 18), vx: rnd(-14, -4), ph: rnd(0, 6.28), rot: rnd(0, 6.28), vr: rnd(-1.5, 1.5), sz: rnd(2, 4) * Math.max(0.8, map.s * 1.8), life: 0, max: rnd(6, 12), c: Math.random() < 0.5 ? '#ffb3d9' : '#ff8fc8' };
  }
  function comet(c, glow, width) {
    const n = 12; let prev = at(c.l, c.s - c.tail);
    for (let i = n - 1; i >= 0; i--) {
      const p = at(c.l, c.s - c.tail * i / n), k = 1 - i / n, a = (c.a ?? 0.8) * k * k, gs = width * (5 + 9 * k);
      ctx.globalAlpha = a * 0.7; ctx.drawImage(glow, p[0] - gs, p[1] - gs, gs * 2, gs * 2);
      ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); prev = p;
    }
  }
  function frame(t) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (t - last < 33) return;
    const dt = Math.min(0.1, (t - last) / 1000 || 0.033); last = t;
    if (!map) layout(); if (!map) return;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    const sc = Math.max(0.8, map.s * 2);
    // 主扶手上的光脉冲
    ctx.strokeStyle = '#eafdff'; ctx.lineWidth = 2.2 * sc;
    for (const p of pulses) { p.s += p.v * dt; if (p.s - p.tail > p.l.len) { p.s = rnd(-0.2, 0) * p.l.len; p.v = rnd(0.045, 0.075) * p.l.len; } comet(p, GLOW.cyan, 2.6 * sc); }
    // 塔楼灯带的扫光
    ctx.strokeStyle = '#ffe6f7'; ctx.lineWidth = 1.2 * sc;
    for (const w of sweeps) { w.s += w.v * dt; if (w.s - w.tail > w.l.len) w.s = rnd(-1.5, -0.2) * w.l.len; comet(w, GLOW.magenta, 1.8 * sc); }
    // 环廊高光：每隔几秒挑一条闪过
    if (t > nextGlint && glints.every(g => g.s < 0)) { const g = glints[(Math.random() * glints.length) | 0]; g.s = 0; g.tail = g.l.len * 0.22; g.v = g.l.len * 0.45; g.a = 0.9; }
    ctx.strokeStyle = '#eafdff';
    for (const g of glints) if (g.s >= 0) { g.s += g.v * dt; comet(g, GLOW.ice, 2 * sc); if (g.s - g.tail > g.l.len) { g.s = -1; nextGlint = t + rnd(3000, 7000); } }
    // 窗灯明灭
    const ts = t / 1000;
    for (const k of twinkles) { const v = Math.sin(ts * k.sp + k.ph); if (v < 0.55) continue; const a = Math.min(1, (v - 0.55) * 2.2), gs = k.sz * 5; ctx.globalAlpha = a * 0.85; ctx.drawImage(k.warm ? GLOW.warm : GLOW.magenta, k.x - gs, k.y - gs, gs * 2, gs * 2); }
    // 塔顶航标：慢呼吸 + 偶尔的十字星芒
    for (const b of beacons) {
      const v = 0.5 + 0.5 * Math.sin(ts * 1.6 + b.ph), gs = (10 + 18 * v) * Math.max(0.8, map.s * 2);
      ctx.globalAlpha = 0.35 + 0.5 * v; ctx.drawImage(GLOW.magenta, b.x - gs, b.y - gs, gs * 2, gs * 2);
      if (v > 0.92) { ctx.globalAlpha = (v - 0.92) * 8; ctx.strokeStyle = '#ffd6f0'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(b.x - gs * 2.2, b.y); ctx.lineTo(b.x + gs * 2.2, b.y); ctx.moveTo(b.x, b.y - gs * 1.4); ctx.lineTo(b.x, b.y + gs * 1.4); ctx.stroke(); }
    }
    // 空中航道上的飞行器：白色前灯、红色尾灯、淡淡的光尾
    for (const c of crafts) {
      c.s += c.v * dt * 0.25; if (c.s > 1.05) { c.s = -0.05; c.v = rnd(0.03, 0.06); }
      const L = c.l, p = at(L, c.s * L.len), q = at(L, (c.s - 0.04) * L.len), k = 0.6 + 0.25 * (2 - c.z), gs = 6 * k * Math.max(0.8, map.s * 2);
      ctx.globalAlpha = 0.35; ctx.strokeStyle = '#9fe8ff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
      ctx.globalAlpha = 0.9; ctx.drawImage(GLOW.ice, p[0] - gs, p[1] - gs, gs * 2, gs * 2);
      if (Math.sin(ts * 7 + c.z) > 0.3) { ctx.globalAlpha = 0.8; ctx.drawImage(GLOW.red, q[0] - gs * 0.6, q[1] - gs * 0.6, gs * 1.2, gs * 1.2); }
    }
    // 地面雨点涟漪
    if (Math.random() < 0.5) { const [x0, y0, x1, y1] = SPEC.floor; ripples.push({ x: map.x + rnd(x0, x1) * map.w, y: map.y + rnd(y0, y1) * map.h, r: 0, a: rnd(0.25, 0.5) }); }
    ctx.lineWidth = 1;
    for (let i = ripples.length - 1; i >= 0; i--) { const r = ripples[i]; r.r += 18 * dt; r.a -= 0.5 * dt; if (r.a <= 0) { ripples.splice(i, 1); continue; } ctx.globalAlpha = r.a; ctx.strokeStyle = '#bff6ff'; ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.28, 0, 0, 7); ctx.stroke(); }
    ctx.globalCompositeOperation = 'source-over';
    // 室内樱花树飘下的发光花瓣
    for (let i = 0; i < petals.length; i++) {
      const p = petals[i]; p.life += dt; p.y += p.vy * dt; p.x += (p.vx + Math.sin(ts * 1.3 + p.ph) * 10) * dt; p.rot += p.vr * dt;
      if (p.life > p.max) { petals[i] = newPetal(false); continue; }
      const fade = Math.min(1, p.life / 1.2, (p.max - p.life) / 1.5), s = p.sz;
      ctx.globalAlpha = 0.35 * fade; ctx.drawImage(GLOW.magenta, p.x - s * 3, p.y - s * 3, s * 6, s * 6);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.max(0.25, Math.abs(Math.cos(ts * 2 + p.ph))));
      ctx.globalAlpha = 0.9 * fade; ctx.fillStyle = p.c; ctx.beginPath();
      ctx.moveTo(0, s); ctx.bezierCurveTo(-s * 0.82, s * 0.45, -s * 0.92, -s * 0.55, -s * 0.24, -s); ctx.lineTo(0, -s * 0.72); ctx.lineTo(s * 0.24, -s); ctx.bezierCurveTo(s * 0.92, -s * 0.55, s * 0.82, s * 0.45, 0, s); ctx.fill(); ctx.restore();
    }
    // 镜头前的失焦光斑（景深感）
    ctx.globalCompositeOperation = 'lighter';
    for (const b of bokeh) {
      b.x += b.vx * dt; b.y += b.vy * dt; if (b.x < -b.r) b.x = W + b.r; if (b.x > W + b.r) b.x = -b.r; if (b.y < -b.r) b.y = H + b.r; if (b.y > H + b.r) b.y = -b.r;
      ctx.globalAlpha = 0.05 + 0.04 * Math.sin(ts * 0.5 + b.ph); ctx.drawImage(GLOW[b.c], b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
    }
    // 细雨
    ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = '#d8dcff'; ctx.lineWidth = 1; ctx.beginPath();
    for (const d of drops) { d.y += d.v * dt * 60; d.x -= d.v * dt * 9; if (d.y > H) { d.y = -20; d.x = rnd(0, W + 60); } ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.l * 0.15, d.y + d.l); }
    ctx.globalAlpha = 0.08; ctx.stroke(); ctx.globalAlpha = 1;
  }

  function build() {
    host = document.createElement('div'); host.className = 'cyScene'; host.setAttribute('aria-hidden', 'true');
    host.innerHTML = '<div class="fog"></div><div class="fog b"></div>';
    cv = document.createElement('canvas'); host.appendChild(cv); ctx = cv.getContext('2d');
    document.body.prepend(host);
    GLOW = { cyan: sprite('111,231,251'), ice: sprite('200,248,255'), warm: sprite('255,207,134'), magenta: sprite('255,92,175'), red: sprite('255,60,80') };
    let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (running) layout(); }, 150); });
    document.addEventListener('visibilitychange', sync);
    built = true;
  }
  function stop() { running = false; cancelAnimationFrame(raf); if (ctx) ctx.clearRect(0, 0, cv.width, cv.height); }
  function sync() {
    if (!active()) { if (built) { stop(); host.style.display = 'none'; } return; }
    if (!built) build();
    host.style.display = '';
    root.classList.toggle('cy-still', !animated());
    if (animated() && !document.hidden) { if (!running) { running = true; map = null; last = 0; raf = requestAnimationFrame(frame); } }
    else stop();
  }
  function init() {
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-fx'] });
    if (reduce.addEventListener) reduce.addEventListener('change', sync);
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
