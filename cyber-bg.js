/* 赛博朋克主题背景（v7.5.2 原创）：“夜海上的 Olorua 全息观测台”。
   全部用本站自己的岛屿数据现场画，不用任何外部图片：
   · 岛：data.js 的真实岸线（ring）、38 个高程点（dem，按距离加权插值，垂直放大）、836 个格子的植被类型（岸带 / 灌丛 / 林地）→ 立体点云，等高线处更亮；
   · 海：点阵海面，三组方向不同的波浪叠加；月光在海面铺出一条亮带；
   · 岸：浪推到岸边时泛起蓝色夜光藻荧光，沿岸一圈一圈地走；
   · 地点：data.js 的 219 个地点画成小亮点，营地、岩池标名字；
   · 雷达：扫描线绕岛旋转，扫过的地形和海面短暂点亮；
   · 镜头缓缓绕岛旋转，鼠标可以带一点视差；左下角一行很淡的观测读数（岛名、data.js 的经纬度、按模拟公式算的潮位、当地时间）；高度放大、波浪、月亮、雷达是美术效果。
   只在“外观 → 赛博朋克”时运行；最高 30 帧、后台停帧；系统“减少动态效果”或外观里关特效时只画一帧静态图。
   纯装饰，只读岛屿数据，不读写任何实验数据。 */
(function () {
  'use strict';
  const root = document.documentElement;
  let btn, cv, g, W = 0, H = 0, DPR = 1, raf = 0, last = 0, running = false, built = false;
  let isl = null, sea = null, ring = [], stars = [], tx = 0, mx = 0, marks = [], LATLON = '18°36′S 178°45′W';
  const reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const active = () => root.dataset.theme === 'cyber';
  const animated = () => root.dataset.fx !== 'off' && !reduce.matches;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const EX = 2.6; // 高程垂直放大倍数

  /* ---------- 由岛屿数据生成点云（只做一次） ---------- */
  function inPoly(x, y, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
  function segDist(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(px - ax - t * dx, py - ay - t * dy); }
  function coastDist(x, y, R) { let d = 1e9; for (let i = 0; i < R.length; i++) { const a = R[i], b = R[(i + 1) % R.length]; d = Math.min(d, segDist(x, y, a[0], a[1], b[0], b[1])); } return d; }
  function prepare() {
    const D = window.ISLAND_DATA;
    let R = D && D.ring && D.ring.length > 3 ? D.ring : Array.from({ length: 40 }, (_, i) => [280 * Math.cos(i / 40 * 6.283), 400 * Math.sin(i / 40 * 6.283)]);
    const dem = D && D.dem ? D.dem : [[0, 0, 40]];
    const zones = D && D.zones ? D.zones : [];
    ring = R;
    const elev = (x, y) => { let s = 0, w = 0; for (const [e, n, h] of dem) { const d2 = (e - x) ** 2 + (n - y) ** 2 + 400; const k = 1 / (d2 * d2); s += k * h; w += k; } return s / w; };
    const BIO = { shore: 0, scrub: 1, woodland: 2 };
    const pts = [];
    const step = 9;
    for (let y = -420; y <= 420; y += step) for (let x = -310; x <= 310; x += step) {
      const jx = x + (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453 % 1) * 3, jy = y + (Math.sin(x * 39.3468 + y * 11.135) * 24634.6345 % 1) * 3;
      if (!inPoly(jx, jy, R)) continue;
      const cd = coastDist(jx, jy, R), h = elev(jx, jy) * clamp(cd / 45, 0, 1);
      let bio = cd < 18 ? 0 : 1;
      for (const z of zones) { if (Math.abs(z.center[0] - jx) > 30 || Math.abs(z.center[1] - jy) > 30) continue; if (inPoly(jx, jy, z.polygon)) { bio = BIO[z.biome] ?? bio; break; } }
      const contour = Math.abs(((h + 2.5) % 5) - 2.5) < 0.45 && h > 1.5;
      pts.push(jx, h * EX, jy, bio, contour ? 1 : 0);
    }
    isl = new Float32Array(pts);
    // 地点：data.js 的 219 个真实地点坐标（东、北，米），高度按同一套地形插值；营地和岩池单独标名字
    const NAMED = { '01': '营地', '08': '岩池' };
    marks = (D && D.sites ? D.sites : []).filter(s => isFinite(s.east_m) && isFinite(s.north_m)).map(s => { const cd = coastDist(s.east_m, s.north_m, R); return { x: s.east_m, z: s.north_m, y: elev(s.east_m, s.north_m) * clamp(cd / 45, 0, 1) * EX, label: NAMED[s.id] || '' }; });
    if (D && D.origin) { const f = (v, p, n) => { const a = Math.abs(v), d = Math.floor(a), m = Math.round((a - d) * 60); return `${d}°${String(m).padStart(2, '0')}′${v < 0 ? n : p}`; }; LATLON = `${f(D.origin.latitude, 'N', 'S')} ${f(D.origin.longitude, 'E', 'W')}`; }
    // 海面网格：顺便记下离岸距离和绕岛角度（夜光藻、雷达用）
    const N = 92, span = 1150, sp = 2 * span / (N - 1), s = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x = -span + i * sp, y = -span + j * sp;
      if (inPoly(x, y, R)) continue;
      s.push(x, y, coastDist(x, y, R), Math.atan2(y, x));
    }
    sea = new Float32Array(s);
    // 近岸再补一圈密一些的点，夜光藻更细腻
    const extra = [];
    for (let i = 0; i < R.length; i++) { const a = R[i], b = R[(i + 1) % R.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = 0; t < L; t += 7) { const k = t / L, x = a[0] + (b[0] - a[0]) * k, y = a[1] + (b[1] - a[1]) * k, nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L; for (const off of [6, 16, 28]) { const ox = x + nx * off, oy = y + ny * off, ix = x - nx * off, iy = y - ny * off; const [px, py] = inPoly(ox, oy, R) ? [ix, iy] : [ox, oy]; extra.push(px, py, off, Math.atan2(py, px)); } } }
    sea = Float32Array.from([...sea, ...extra]);
  }

  /* ---------- 相机 ---------- */
  let cam = null;
  function camera(t) {
    const yaw = t * 0.035 + mx * 0.25, R = 1280, ch = 520, p = Math.atan2(ch, R);
    cam = { cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(p), sp: Math.sin(p), R, ch, f: Math.min(W, H * 1.6) * 1.05, ox: W * 0.6, oy: H * 0.5 };
  }
  // 世界坐标：x=东, y=上, z=北。返回屏幕 [x, y, 深度]
  function proj(x, y, z, o) {
    const c = cam, xr = x * c.cy - z * c.sy, zr = x * c.sy + z * c.cy;
    const yy0 = y - c.ch, zz0 = zr + c.R;
    const yy = yy0 * c.cp + zz0 * c.sp, zz = -yy0 * c.sp + zz0 * c.cp;
    if (zz < 50) return false;
    o[0] = c.ox + c.f * xr / zz; o[1] = c.oy - c.f * yy / zz; o[2] = zz; return true;
  }
  function wave(x, z, t) { return 5 * Math.sin(x * 0.012 + t * 0.9) + 3.5 * Math.sin((x * 0.6 + z * 0.8) * 0.018 - t * 1.3) + 2 * Math.sin((z - x * 0.3) * 0.03 + t * 1.9); }

  function sprite(rgb, size = 48) { const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'), r = size / 2, gr = x.createRadialGradient(r, r, 0, r, r, r); gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(0.3, `rgba(${rgb},.4)`); gr.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = gr; x.fillRect(0, 0, size, size); return c; }
  let BIOLUM = null, MOONG = null, HOLO = null;

  /* ---------- 每帧 ---------- */
  function draw(t) {
    camera(t);
    const o = [0, 0, 0];
    // 天空
    let sk = g.createLinearGradient(0, 0, 0, H); sk.addColorStop(0, '#01030a'); sk.addColorStop(0.42, '#06173a'); sk.addColorStop(0.5, '#0c2c50'); sk.addColorStop(1, '#010409');
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.fillStyle = sk; g.fillRect(0, 0, W, H);
    for (const s of stars) { g.globalAlpha = s.a * (0.6 + 0.4 * Math.sin(t * s.sp + s.p)); g.fillStyle = '#cfe6ff'; g.fillRect(s.x, s.y, s.r, s.r); }
    // 月亮与月晕
    const mxp = W * 0.86, myp = H * 0.16, mr = Math.min(W, H) * 0.035;
    g.globalAlpha = 0.5; g.drawImage(MOONG, mxp - mr * 9, myp - mr * 9, mr * 18, mr * 18);
    g.globalAlpha = 1; const mg = g.createRadialGradient(mxp - mr * 0.3, myp - mr * 0.3, 0, mxp, myp, mr); mg.addColorStop(0, '#f4f8ff'); mg.addColorStop(1, '#b9cbe6'); g.fillStyle = mg; g.beginPath(); g.arc(mxp, myp, mr, 0, 7); g.fill();
    // 地平线薄雾
    const hz = cam.oy - cam.f * ((-cam.ch) * cam.cp + (cam.R + 1400) * cam.sp) / ((cam.ch) * cam.sp + (cam.R + 1400) * cam.cp);
    let hg = g.createLinearGradient(0, hz - H * 0.12, 0, hz + H * 0.06); hg.addColorStop(0, 'rgba(40,110,170,0)'); hg.addColorStop(0.7, 'rgba(40,110,170,.22)'); hg.addColorStop(1, 'rgba(40,110,170,0)'); g.fillStyle = hg; g.fillRect(0, hz - H * 0.12, W, H * 0.18);

    g.globalCompositeOperation = 'lighter';
    const sweep = (t * 0.55) % (Math.PI * 2) - Math.PI;
    const scan = a => { let d = sweep - a; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return d >= 0 && d < 0.9 ? 1 - d / 0.9 : 0; };
    // 海面点阵
    g.fillStyle = '#4fb4ff';
    const glows = [];
    for (let i = 0; i < sea.length; i += 4) {
      const x = sea[i], z = sea[i + 1], cd = sea[i + 2], ang = sea[i + 3];
      const h = wave(x, z, t);
      if (!proj(x, h, z, o)) continue;
      const depth = clamp(1 - (o[2] - 700) / 2300, 0.08, 1);
      const crest = clamp((h + 10) / 21, 0, 1);
      const moon = Math.exp(-(((o[0] - mxp) / (W * 0.035 + (o[1] - hz) * 0.12)) ** 2)) * (o[1] > hz ? 1 : 0) * crest * crest * 1.4;
      const sc = scan(ang) * clamp(1 - cd / 700, 0, 1);
      const a = (0.1 + 0.6 * crest ** 3) * depth + moon * 1.1 + sc * 0.45;
      if (a < 0.02) continue;
      g.globalAlpha = Math.min(1, a); const s = clamp(cam.f * 2.4 / o[2], 0.6, 3); g.fillStyle = moon > 0.25 ? '#e6f2ff' : '#4fb4ff'; g.fillRect(o[0], o[1], s, s);
      // 夜光藻：浪推到近岸处时一圈一圈亮起
      if (cd < 34) { const surf = Math.max(0, Math.sin(t * 1.25 - cd * 0.16 + ang * 4 + Math.sin(ang * 7 + t * 0.3) * 1.5)); const b = surf ** 5 * (1 - cd / 34); if (b > 0.05) glows.push(o[0], o[1], b, s); }
    }
    for (let i = 0; i < glows.length; i += 4) { const gs = glows[i + 3] * 10; g.globalAlpha = Math.min(1, glows[i + 2] * 0.95); g.drawImage(BIOLUM, glows[i] - gs, glows[i + 1] - gs, gs * 2, gs * 2); }
    // 岸线
    g.lineWidth = 1.6; g.strokeStyle = '#9ff0ff'; g.globalAlpha = 0.85; g.beginPath();
    for (let i = 0; i <= ring.length; i++) { const [x, z] = ring[i % ring.length]; if (proj(x, 0.5, z, o)) i ? g.lineTo(o[0], o[1]) : g.moveTo(o[0], o[1]); }
    g.stroke();
    // 岛点云（按植被上色，等高线更亮，雷达扫过时点亮）
    const COL = ['#ffe2a6', '#7fd8ff', '#56f0c0'];
    for (let c = 0; c < 3; c++) {
      g.fillStyle = COL[c];
      for (let i = 0; i < isl.length; i += 5) {
        if (isl[i + 3] !== c) continue;
        const x = isl[i], y = isl[i + 1], z = isl[i + 2];
        if (!proj(x, y, z, o)) continue;
        const sc = scan(Math.atan2(z, x));
        const a = (isl[i + 4] ? 1 : 0.5 + y / (53 * EX) * 0.4) + sc * 0.6;
        g.globalAlpha = Math.min(1, a); const s = clamp(cam.f * (isl[i + 4] ? 3.4 : 2.7) / o[2], 1, 3.6); g.fillRect(o[0], o[1], s, s);
        if (i % 6 === 0) { const gs = s * 7; g.globalAlpha = 0.11 + sc * 0.15; g.drawImage(HOLO[c], o[0] - gs, o[1] - gs, gs * 2, gs * 2); }
      }
    }
    // 真实地点：小亮点；营地、岩池加呼吸光圈和名字
    g.globalCompositeOperation = 'lighter';
    for (const m of marks) {
      if (!proj(m.x, m.y + 3, m.z, o)) continue;
      if (!m.label) { g.globalAlpha = 0.55; g.fillStyle = '#d9fbff'; g.fillRect(o[0] - 1, o[1] - 1, 2, 2); continue; }
      const pulse = 0.5 + 0.5 * Math.sin(t * 2 + m.x), gs = 14 + pulse * 10;
      g.globalAlpha = 0.5 + pulse * 0.4; g.drawImage(HOLO[1], o[0] - gs, o[1] - gs, gs * 2, gs * 2);
      const top = [o[0], o[1]]; if (proj(m.x, m.y + 60, m.z, o)) { g.globalAlpha = 0.7; g.strokeStyle = '#bff6ff'; g.lineWidth = 1; g.beginPath(); g.moveTo(top[0], top[1]); g.lineTo(o[0], o[1]); g.stroke(); g.globalAlpha = 0.85; g.fillStyle = '#e8fdff'; g.font = '12px ui-monospace,Consolas,monospace'; g.fillText(m.label, o[0] + 5, o[1] + 4); }
    }
    // 雷达扫描线（海平面上的一道扇形亮边）
    if (proj(0, 0, 0, o)) {
      const cx = o[0], cy = o[1], ex = Math.cos(sweep) * 900, ez = Math.sin(sweep) * 900;
      if (proj(ex, 0, ez, o)) { const lg = g.createLinearGradient(cx, cy, o[0], o[1]); lg.addColorStop(0, 'rgba(120,240,255,.5)'); lg.addColorStop(1, 'rgba(120,240,255,0)'); g.strokeStyle = lg; g.globalAlpha = 0.8; g.lineWidth = 1.2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(o[0], o[1]); g.stroke(); }
    }
    g.globalCompositeOperation = 'source-over';
    // 暗角（中间文字区更稳）+ 左下观测读数
    const vg = g.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.35, W * 0.5, H * 0.5, Math.max(W, H) * 0.85); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,2,8,.3)'); g.globalAlpha = 1; g.fillStyle = vg; g.fillRect(0, 0, W, H);
    // 潮位：与模拟里同一个公式（0.5 m 振幅、12.42 小时一周期），按此刻的时钟算
    const d = new Date(), hr = d.getHours() + d.getMinutes() / 60, tide = 0.5 * Math.cos(2 * Math.PI * hr / 12.416667);
    g.globalAlpha = 0.45; g.fillStyle = '#9fe8ff'; g.font = '11px ui-monospace,Consolas,monospace';
    g.fillText(`OLORUA  ${LATLON}   模拟潮位 ${tide >= 0 ? '+' : ''}${tide.toFixed(2)} m   观测 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, 16, H - 14);
  }
  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 33) return;
    last = now; mx += (tx - mx) * 0.04;
    g.setTransform(DPR, 0, 0, DPR, 0, 0); draw(now / 1000);
  }
  function resize() {
    W = innerWidth; H = innerHeight; DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    stars = Array.from({ length: Math.round(W * H / 5000) }, () => ({ x: Math.random() * W, y: Math.random() * H * 0.5, r: Math.random() * 1.1 + 0.3, a: Math.random() * 0.6 + 0.2, sp: Math.random() * 1.5 + 0.3, p: Math.random() * 6.28 }));
    if (!running) { g.setTransform(DPR, 0, 0, DPR, 0, 0); draw(performance.now() / 1000); }
  }

  /* ---------- 开关 ---------- */
  function build() {
    cv = document.createElement('canvas'); cv.className = 'cyScene'; cv.setAttribute('aria-hidden', 'true');
    document.body.prepend(cv); g = cv.getContext('2d');
    // 右下角“看背景”按钮：按住或点一下，内容淡出，完整看全息岛；再点恢复
    btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cyPeek'; btn.textContent = '看背景';
    btn.title = '内容暂时淡出，看清背景；再点一次恢复';
    btn.addEventListener('click', () => { const on = root.classList.toggle('cy-peek'); btn.textContent = on ? '回到内容' : '看背景'; });
    document.body.appendChild(btn);
    BIOLUM = sprite('70,200,255'); MOONG = sprite('150,190,255', 96); HOLO = [sprite('255,220,160'), sprite('110,210,255'), sprite('80,240,190')];
    prepare();
    addEventListener('resize', () => { if (active()) resize(); });
    addEventListener('pointermove', e => { tx = e.clientX / innerWidth - 0.5; }, { passive: true });
    document.addEventListener('visibilitychange', sync);
    built = true; resize();
  }
  function stop() { running = false; cancelAnimationFrame(raf); }
  function sync() {
    if (!active()) { if (built) { stop(); cv.style.display = 'none'; btn.style.display = 'none'; root.classList.remove('cy-peek'); } return; }
    if (!built) build();
    cv.style.display = ''; btn.style.display = '';
    if (animated() && !document.hidden) { if (!running) { running = true; last = 0; raf = requestAnimationFrame(frame); } }
    else { stop(); g.setTransform(DPR, 0, 0, DPR, 0, 0); draw(performance.now() / 1000); }
  }
  function init() {
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-fx'] });
    if (reduce.addEventListener) reduce.addEventListener('change', sync);
    sync();
  }
  // 等岛屿数据（data.js）载入后再开始；没有数据的页面用一个椭圆岛代替
  if (document.readyState === 'complete') init(); else addEventListener('load', init);
})();
