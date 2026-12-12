/* 赛博朋克主题的动态背景（v7.3）：只在“外观 → 赛博朋克”时运行，其它主题完全不画。
   画面：星空 → 三层视差的远近城市（窗灯闪烁、霓虹灯牌、楼顶航标灯）→ 地平线辉光与雾 → 湿地面上的透视网格和霓虹倒影 → 飞行器光轨 → 雨丝 → 扫描光带。
   性能：最高 30 帧、像素比上限 1.5、页面切到后台自动暂停；系统设了“减少动态效果”或外观里关了特效时只画一帧静态图。
   纯装饰，不读写任何实验数据。 */
(function () {
  'use strict';
  const root = document.documentElement;
  let cv, g, W = 0, H = 0, HZ = 0, dpr = 1, raf = 0, last = 0, running = false;
  let stars = [], layers = [], cars = [], drops = [], signs = [], beacons = [];
  let mx = 0, my = 0, tmx = 0, tmy = 0;
  const reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const active = () => root.dataset.theme === 'cyber';
  const animated = () => root.dataset.fx !== 'off' && !reduce.matches;
  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const NEON = ['#ff2bd6', '#00f0ff', '#fcee0a', '#7b5cff', '#ff4d6d'];

  /* ---------- 预先画好三层城市（每次窗口大小变化重画一次） ---------- */
  function buildLayer(d, R) {
    const LW = Math.ceil(W * (1.12 + d * 0.06)), c = document.createElement('canvas');
    c.width = LW * dpr; c.height = HZ * dpr;
    const x2 = c.getContext('2d'); x2.setTransform(dpr, 0, 0, dpr, 0, 0);
    const hMin = [0.08, 0.12, 0.10][d], hMax = [0.34, 0.52, 0.72][d];
    const body = [['#1a1140', '#120a2e'], ['#120a2a', '#0b061c'], ['#08041a', '#040210']][d];
    const winA = [0.45, 0.7, 0.85][d], ws = [1, 1.4, 1.9][d];
    const sg = [], bc = [];
    let x = -20;
    while (x < LW) {
      const w = (24 + R() * 70) * (1 + d * 0.55), h = HZ * (hMin + Math.pow(R(), 1.6) * (hMax - hMin)), top = HZ - h;
      const grd = x2.createLinearGradient(0, top, 0, HZ); grd.addColorStop(0, body[0]); grd.addColorStop(1, body[1]);
      x2.fillStyle = grd;
      // 楼体（偶尔带退台）
      x2.fillRect(x, top, w, h);
      if (R() < 0.35) { const sw = w * (0.4 + R() * 0.3), sh = h * (0.08 + R() * 0.12); x2.fillRect(x + (w - sw) / 2, top - sh, sw, sh); }
      // 边缘霓虹反光
      const rim = NEON[(R() * 2) | 0];
      x2.fillStyle = rim; x2.globalAlpha = 0.18 + d * 0.08; x2.fillRect(R() < 0.5 ? x : x + w - 1.2, top, 1.2, h); x2.globalAlpha = 1;
      // 窗灯
      const gx = ws * 2.3, gy = ws * 3, cols = Math.floor((w - ws * 2) / gx), rows = Math.floor((h - ws * 3) / gy), lit = (0.08 + R() * 0.32) * (d === 2 ? 0.7 : 1);
      const warm = R() < 0.55;
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        if (R() > lit) continue;
        x2.fillStyle = warm ? (R() < 0.8 ? '#ffcf7a' : '#ff9a5a') : (R() < 0.7 ? '#7fe8ff' : '#c9b6ff');
        x2.globalAlpha = winA * (0.35 + R() * 0.65);
        x2.fillRect(x + ws + i * gx, top + ws * 2 + j * gy, ws * 1.4, ws * 1.7);
      }
      x2.globalAlpha = 1;
      // 楼顶天线 + 航标灯
      if (R() < 0.3) { const ah = 10 + R() * 40 * (1 + d); x2.fillStyle = body[0]; x2.fillRect(x + w / 2 - 0.8, top - ah, 1.6, ah); bc.push({ x: x + w / 2, y: top - ah, p: R() * 6.28, s: 1.2 + d }); }
      // 霓虹灯牌（近两层）
      if (d > 0 && R() < 0.22 + d * 0.1) {
        const vertical = R() < 0.6, col = NEON[(R() * NEON.length) | 0];
        const sw = vertical ? 4 + d * 3 : w * 0.6, sh = vertical ? h * (0.15 + R() * 0.25) : 5 + d * 3;
        sg.push({ x: x + (vertical ? (R() < 0.5 ? 2 : w - sw - 2) : w * 0.2), y: top + h * (0.1 + R() * 0.4), w: sw, h: sh, c: col, p: R() * 100, fl: R() < 0.25 });
      }
      x = x + w + R() * 10 * (1 + d);
    }
    // 城市底部被霓虹照亮的光（只染楼体）
    x2.globalCompositeOperation = 'source-atop';
    const ug = x2.createLinearGradient(0, HZ * 0.55, 0, HZ); ug.addColorStop(0, 'rgba(255,43,214,0)'); ug.addColorStop(1, `rgba(255,43,214,${0.08 + d * 0.04})`);
    x2.fillStyle = ug; x2.fillRect(0, 0, LW, HZ);
    const tg = x2.createLinearGradient(0, 0, 0, HZ * 0.5); tg.addColorStop(0, `rgba(0,240,255,${0.05 + d * 0.03})`); tg.addColorStop(1, 'rgba(0,240,255,0)');
    x2.fillStyle = tg; x2.fillRect(0, 0, LW, HZ);
    x2.globalCompositeOperation = 'source-over';
    return { c, LW, d, signs: sg, beacons: bc };
  }
  function build() {
    W = innerWidth; H = innerHeight; dpr = Math.min(window.devicePixelRatio || 1, 1.5); HZ = Math.round(H * 0.64);
    cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const R = rng(20261212);
    stars = Array.from({ length: Math.round(W * H / 6000) }, () => ({ x: R() * W, y: R() * HZ * 0.85, r: R() * 1.2 + 0.2, p: R() * 6.28, c: R() < 0.15 ? '#9fe8ff' : R() < 0.1 ? '#ffb3f0' : '#ffffff' }));
    layers = [0, 1, 2].map(d => buildLayer(d, R));
    cars = Array.from({ length: 14 }, () => newCar(R, true));
    drops = Array.from({ length: Math.round(W / 9) }, () => ({ x: R() * W, y: R() * H, l: 8 + R() * 18, v: 9 + R() * 8, a: 0.05 + R() * 0.12 }));
  }
  function newCar(R, anywhere) {
    const dir = R() < 0.5 ? 1 : -1, depth = R();
    return { x: anywhere ? R() * W : dir > 0 ? -60 : W + 60, y: HZ * (0.18 + depth * 0.55), v: dir * (0.6 + depth * 2.2), s: 0.6 + depth * 1.4, c: R() < 0.5 ? '#ff4d6d' : R() < 0.5 ? '#ffffff' : '#00f0ff', blink: R() < 0.4 };
  }

  /* ---------- 每帧 ---------- */
  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 33) return;
    last = now; draw(now / 1000);
  }
  function draw(t) {
    mx += (tmx - mx) * 0.05; my += (tmy - my) * 0.05;
    // 天空
    let s = g.createLinearGradient(0, 0, 0, H);
    s.addColorStop(0, '#03020a'); s.addColorStop(0.45, '#0b0526'); s.addColorStop(0.64, '#2a0a45'); s.addColorStop(0.66, '#150628'); s.addColorStop(1, '#05030d');
    g.fillStyle = s; g.fillRect(0, 0, W, H);
    // 远处极光一样的天光
    for (const [cx, cy, r, col] of [[W * 0.78 + mx * 10, H * 0.1, W * 0.55, 'rgba(255,43,214,0.16)'], [W * 0.15 + mx * 6, H * 0.3, W * 0.5, 'rgba(0,240,255,0.10)']]) {
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, W, H);
    }
    // 星
    for (const st of stars) { g.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(t * 0.8 + st.p)); g.fillStyle = st.c; g.fillRect(st.x + mx * 3, st.y + my * 2, st.r, st.r); }
    g.globalAlpha = 1;
    // 地平线辉光
    let hg = g.createLinearGradient(0, HZ - H * 0.25, 0, HZ + 10); hg.addColorStop(0, 'rgba(255,43,214,0)'); hg.addColorStop(1, 'rgba(255,43,214,0.35)'); g.fillStyle = hg; g.fillRect(0, HZ - H * 0.25, W, H * 0.25 + 10);
    // 三层城市（越近视差越大），每层之间加一层雾
    for (const L of layers) {
      const k = [8, 20, 40][L.d], ox = -(L.LW - W) / 2 + mx * k, oy = my * k * 0.3;
      g.drawImage(L.c, ox, oy, L.LW, HZ);
      // 霓虹灯牌：辉光 + 本体，少数会闪
      for (const n of L.signs) {
        const on = !n.fl || Math.sin(t * 9 + n.p) > -0.6 || Math.random() < 0.3;
        if (!on) continue;
        const x = n.x + ox, y = n.y + oy, a = 0.75 + 0.25 * Math.sin(t * 2 + n.p);
        g.fillStyle = n.c; g.shadowColor = n.c; g.shadowBlur = 14 + L.d * 6;
        g.globalAlpha = 0.95 * a; g.fillRect(x, y, n.w, n.h); g.shadowBlur = 0;
        g.globalAlpha = 0.6 * a; g.fillStyle = '#ffffff'; g.fillRect(x + n.w * 0.3, y + n.h * 0.3, Math.max(1, n.w * 0.4), Math.max(1, n.h * 0.4));
      }
      for (const b of L.beacons) { const on = Math.sin(t * 2.2 + b.p) > 0.4; if (!on) continue; const x = b.x + ox, y = b.y + oy; g.globalAlpha = 0.25; g.fillStyle = '#ff3355'; g.beginPath(); g.arc(x, y, 5 * b.s, 0, 7); g.fill(); g.globalAlpha = 1; g.fillRect(x - 1, y - 1, 2, 2); }
      g.globalAlpha = 1;
      if (L.d < 2) { const fg = g.createLinearGradient(0, HZ * 0.45, 0, HZ); fg.addColorStop(0, 'rgba(40,10,70,0)'); fg.addColorStop(1, `rgba(60,15,90,${L.d ? 0.35 : 0.45})`); g.fillStyle = fg; g.fillRect(0, HZ * 0.45, W, HZ * 0.55); }
    }
    // 探照灯：几束光从城市里扫向天空
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const bx = W * (0.2 + i * 0.3) + mx * 20, ang = Math.sin(t * (0.15 + i * 0.05) + i * 2) * 0.5 - Math.PI / 2, len = H * 0.9, half = 0.035;
      const ex1 = bx + Math.cos(ang - half) * len, ey1 = HZ + Math.sin(ang - half) * len, ex2 = bx + Math.cos(ang + half) * len, ey2 = HZ + Math.sin(ang + half) * len;
      const bg = g.createLinearGradient(bx, HZ, (ex1 + ex2) / 2, (ey1 + ey2) / 2); bg.addColorStop(0, i === 1 ? 'rgba(255,43,214,0.16)' : 'rgba(0,240,255,0.13)'); bg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = bg; g.beginPath(); g.moveTo(bx, HZ * 0.98); g.lineTo(ex1, ey1); g.lineTo(ex2, ey2); g.closePath(); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    // 低空雾带（慢慢飘，上下都渐隐，没有硬边）
    for (let i = 0; i < 2; i++) {
      const fy = HZ * (0.74 + i * 0.13) + Math.sin(t * 0.2 + i) * 6, fh = H * 0.12, a = 0.10 - i * 0.03;
      const fg2 = g.createLinearGradient(0, fy - fh, 0, fy + fh); fg2.addColorStop(0, 'rgba(120,60,200,0)'); fg2.addColorStop(0.5, `rgba(120,60,200,${a})`); fg2.addColorStop(1, 'rgba(120,60,200,0)');
      g.fillStyle = fg2; g.fillRect(0, fy - fh, W, fh * 2);
    }
    // 飞行器光轨
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i]; c.x += c.v;
      if (c.x < -80 || c.x > W + 80) { cars[i] = newCar(Math.random, false); continue; }
      const x = c.x + mx * 25 * c.s, y = c.y + my * 6, tail = -c.v * 22;
      const lg = g.createLinearGradient(x, y, x + tail, y); lg.addColorStop(0, c.c); lg.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 0.55; g.strokeStyle = lg; g.lineWidth = c.s; g.beginPath(); g.moveTo(x, y); g.lineTo(x + tail, y); g.stroke();
      if (!c.blink || Math.sin(t * 6 + i) > 0) { g.globalAlpha = 0.9; g.fillStyle = c.c; g.fillRect(x - c.s, y - c.s / 2, c.s * 2, c.s); }
    }
    g.globalAlpha = 1;
    // 湿地面：暗底 + 城市霓虹倒影
    let fl = g.createLinearGradient(0, HZ, 0, H); fl.addColorStop(0, '#1a0630'); fl.addColorStop(0.15, '#0a0318'); fl.addColorStop(1, '#030108'); g.fillStyle = fl; g.fillRect(0, HZ, W, H - HZ);
    for (const L of layers) if (L.d) {
      const ox = -(L.LW - W) / 2 + mx * [8, 20, 40][L.d];
      for (const n of L.signs) {
        const x = n.x + ox, len = (H - HZ) * (0.35 + L.d * 0.2), wob = Math.sin(t * 3 + n.p) * 1.5;
        const rg = g.createLinearGradient(0, HZ, 0, HZ + len); rg.addColorStop(0, n.c); rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = 0.18; g.fillStyle = rg; g.fillRect(x + wob - 2, HZ, n.w + 4, len);
      }
    }
    g.globalAlpha = 1;
    // 透视网格（向观众滚动）
    const vx = W / 2 + mx * 30, depth = H - HZ, ph = (t * 0.35) % 1;
    g.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      const z = (i + ph) / 26, y = HZ + depth * z * z;
      g.strokeStyle = `rgba(255,43,214,${0.08 + 0.5 * z})`; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }
    for (let i = -24; i <= 24; i++) {
      const xb = vx + i * W * 0.09;
      g.strokeStyle = `rgba(0,240,255,${0.32 - Math.abs(i) * 0.008})`; g.beginPath(); g.moveTo(vx + i * 6, HZ); g.lineTo(xb + (xb - vx) * 1.5, H); g.stroke();
    }
    let hl = g.createLinearGradient(0, HZ - 2, 0, HZ + 18); hl.addColorStop(0, 'rgba(255,120,240,0.9)'); hl.addColorStop(1, 'rgba(255,43,214,0)'); g.fillStyle = hl; g.fillRect(0, HZ - 1, W, 19);
    // 雨丝
    g.strokeStyle = '#bfe9ff'; g.lineWidth = 1;
    for (const d of drops) {
      d.y += d.v; d.x -= d.v * 0.18; if (d.y > H) { d.y = -d.l; d.x = Math.random() * W * 1.2; }
      g.globalAlpha = d.a; g.beginPath(); g.moveTo(d.x, d.y); g.lineTo(d.x + d.l * 0.18, d.y - d.l); g.stroke();
    }
    g.globalAlpha = 1;
    // 扫描光带（每 9 秒扫一次）
    const sy = ((t % 9) / 9) * (H + 200) - 100;
    const sb = g.createLinearGradient(0, sy - 60, 0, sy + 4); sb.addColorStop(0, 'rgba(0,240,255,0)'); sb.addColorStop(1, 'rgba(0,240,255,0.07)'); g.fillStyle = sb; g.fillRect(0, sy - 60, W, 64);
    // 暗角，让中间的文字区更稳
    const vg = g.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.3, W / 2, H * 0.45, Math.max(W, H) * 0.8); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)'); g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  /* ---------- 开关 ---------- */
  function start() {
    if (!cv) {
      cv = document.createElement('canvas'); cv.id = 'cyberBg'; cv.setAttribute('aria-hidden', 'true');
      cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:-1;pointer-events:none';
      document.body.prepend(cv); g = cv.getContext('2d');
      addEventListener('resize', () => { if (active()) { build(); if (!running) draw(performance.now() / 1000); } });
      addEventListener('pointermove', e => { tmx = e.clientX / innerWidth - 0.5; tmy = e.clientY / innerHeight - 0.5; }, { passive: true });
      document.addEventListener('visibilitychange', sync);
      build();
    }
    cv.style.display = '';
    stop();
    if (animated() && !document.hidden) { running = true; raf = requestAnimationFrame(frame); }
    else draw(performance.now() / 1000);
  }
  function stop() { running = false; cancelAnimationFrame(raf); }
  function sync() {
    if (active()) start();
    else if (cv) { stop(); cv.style.display = 'none'; }
  }
  function init() {
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-fx'] });
    if (reduce.addEventListener) reduce.addEventListener('change', sync);
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
