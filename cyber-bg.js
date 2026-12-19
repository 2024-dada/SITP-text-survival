/* Olorua 岛全息/地形背景可视化与交互式分级细节观测台（cyber-bg.js）
   严格只读 window.ISLAND_DATA（data.js）中的已有数据，不编造任何地物，不修改任何模拟状态或实验数据：
   · 远景（全缩放范围基底，0.55×–1.65× 为主视图）：
     - 海面网格与模拟潮位读数（D.origin 经纬度、D.ring 外部海域）
     - 礁缘浅滩带（由 D.sites 中含 R05/R06/R07 近岸海产的 57 个岸边点向 D.ring 投影外偏 9m 生成，与 observation.js 一致）
     - 岛屿闭合岸线轮廓（D.ring，37 个 OSM 岸线顶点）与基础山形（D.dem）
   · 中景（约 1.45× 起渐入，1.65×–3.0× 为主视图）：
     - 地形高程与坡度着色 + 5m/10m 等高线 + 高程采样极值点（D.dem 38 个高程点距离加权插值高程 h 与局部坡度 slope）
     - 38 个管理分区边界与区域名称（D.macroZones：A01–A38 的 polygon、name、area_m2）
     - 水源点立标与容量标注（D.water：W01 关联 site 08 岩池、W02 关联 site 01 营地集雨器点）
   · 近景（约 2.6× 起渐入，3.0×–9.0× 逐层展开）：
     - 植被类型细分格与林冠/灌草/岸带纹理（D.zones：836 个 20m 细分格 polygon 与 biome = shore/scrub/woodland）
     - 219 个资源斑块分类图标与影响半径圈（D.sites 的 east_m/north_m/radius_m/stocks 对照 D.pools R01–R10）
     - 14 个具名地标（sites 01–14，2.7× 起显示名称）、次级资源点名（4.0× 起）与细分格小地名（zones C0001–C0836，5.2× 起）
   性能与交互隔离：
   · 普通模式下画布 pointer-events:none，绝不截获任何鼠标拖动、滚轮或触屏事件；
   · 仅在视角/窗口/主题/模式变化时通过 requestAnimationFrame 按需单帧重绘，空闲时 0 CPU/GPU 占用；
   · 退出“查看背景”模式立即恢复默认背景视角。 */
(function () {
  'use strict';
  const root = document.documentElement;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a || 1), 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;

  const MIN_ZOOM = 0.85;
  const MAX_ZOOM = 9.0;
  const MIN_PITCH = 0.22;
  const MAX_PITCH = 1.48;
  const PAN_LIMIT = 480;
  const EX = 2.5; // 高程垂直显示比例（仅视觉投影，不改原始海拔数值）
  const BASE_R = 1280, BASE_H = 520;
  const BASE_DIST = Math.hypot(BASE_R, BASE_H);
  const DEFAULT_VIEW = Object.freeze({
    yaw: 0.36,
    pitch: Math.atan2(BASE_H, BASE_R),
    zoom: 1.0,
    tx: 0,
    tz: 0
  });

  let cv = null, g = null, btn = null, hud = null, hudInfo = null, hudTip = null, modeBtn = null;
  let W = 0, H = 0, DPR = 1, rafId = 0, built = false, prepared = false;
  let peekMode = false;
  let dragMode = 'rotate'; // 'rotate' | 'pan'
  let view = Object.assign({}, DEFAULT_VIEW);
  let savedBgView = Object.assign({}, DEFAULT_VIEW);

  // 预计算空间数据（只读自 window.ISLAND_DATA，初始化时算一次）
  let hasData = false;
  let LATLON = '';
  let ring3D = [];          // [[x, y, z], ...]
  let seaPts = null;        // Float32Array [x, z, coastDist, waveH]
  let reefPatches = [];     // [{cx, cz, r, coastX, coastZ, siteId}]
  let coarsePts = null;     // Float32Array [x, y, z, h, slope, bio, c5, c10]
  let finePts = null;       // Float32Array [x, y, z, bio, canopy]
  let demSamples = [];      // [{x, y, z, h, isPeak}]
  let macroZones = [];      // [{id, name, area, biome, cx, cy, cz, radius, poly3D}]
  let fineZones = [];       // [{id, name, biome, bioIdx, area, cx, cy, cz, radius, poly3D}]
  let waterMarks = [];      // [{wid, siteId, name, capL, activeAtStart, x, y, z}]
  let siteMarks = [];       // [{id, name, zone, x, y, z, h, r, cat, isLandmark, isWater, stockText}]
  let stars = [];
  let hoveredSite = null;

  const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: true };
  function currentTheme() {
    const t = root.dataset.theme;
    if (t === 'cyber' || t === 'terminal' || t === 'light' || t === 'dark') return t;
    return darkMQ.matches ? 'dark' : 'light';
  }
  function ambientActive() { return root.dataset.theme === 'cyber'; }
  function canvasVisible() { return peekMode || ambientActive(); }

  /* ---------- 几何与插值工具 ---------- */
  function inPoly(x, z, P) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const xi = P[i][0], zi = P[i][1], xj = P[j][0], zj = P[j][1];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
    }
    return c;
  }
  function nearestRing(px, pz, R) {
    let bestD = 1e9, bestX = px, bestZ = pz, bestIdx = 0;
    for (let i = 0; i < R.length; i++) {
      const a = R[i], b = R[(i + 1) % R.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const qx = a[0] + t * dx, qz = a[1] + t * dz;
      const d = Math.hypot(px - qx, pz - qz);
      if (d < bestD) { bestD = d; bestX = qx; bestZ = qz; bestIdx = i; }
    }
    return { d: bestD, qx: bestX, qz: bestZ, idx: bestIdx };
  }
  function polyCentroid(P) {
    let a = 0, cx = 0, cz = 0;
    for (let i = 0, n = P.length; i < n; i++) {
      const p0 = P[i], p1 = P[(i + 1) % n];
      const cr = p0[0] * p1[1] - p1[0] * p0[1];
      a += cr; cx += (p0[0] + p1[0]) * cr; cz += (p0[1] + p1[1]) * cr;
    }
    if (Math.abs(a) < 1e-5) {
      let sx = 0, sz = 0;
      for (const p of P) { sx += p[0]; sz += p[1]; }
      return [sx / P.length, sz / P.length];
    }
    a *= 3;
    return [cx / a, cz / a];
  }

  /* ---------- 一次性读取 data.js 并预计算分级细节几何 ---------- */
  let groundHeight, mapKey, locateBtn;
  function prepare() {
    if (prepared) return;
    prepared = true;
    const D = window.ISLAND_DATA;
    if (!D || !Array.isArray(D.ring) || D.ring.length < 4) { hasData = false; return; }
    hasData = true;

    const R = D.ring;
    const dem = Array.isArray(D.dem) && D.dem.length ? D.dem : null;
    const pools = D.pools || {};

    if (D.origin && isFinite(D.origin.latitude) && isFinite(D.origin.longitude)) {
      const fmt = (v, pos, neg) => {
        const a = Math.abs(v), d = Math.floor(a), m = Math.round((a - d) * 60);
        return `${d}°${String(m).padStart(2, '0')}′${v < 0 ? neg : pos}`;
      };
      LATLON = `${fmt(D.origin.latitude, 'N', 'S')} ${fmt(D.origin.longitude, 'E', 'W')}`;
    }

    // 高程插值函数（与原站地形公式一致，仅在有 D.dem 时计算）
    function rawElev(x, z) {
      if (!dem) return 0;
      let s = 0, w = 0;
      for (let i = 0; i < dem.length; i++) {
        const dx = dem[i][0] - x, dz = dem[i][1] - z;
        const d2 = dx * dx + dz * dz + 360;
        const k = 1 / (d2 * d2);
        s += k * dem[i][2]; w += k;
      }
      return w > 0 ? s / w : 0;
    }

    // 预建 8m 地形采样网格，供快速双线性查询高程与坡度（避免每帧重复算 38 点插值）
    const GX0 = -336, GZ0 = -440, GS = 8, GNX = 85, GNZ = 111;
    const hGrid = new Float32Array(GNX * GNZ);
    const sGrid = new Float32Array(GNX * GNZ);
    if (dem) {
      for (let iz = 0; iz < GNZ; iz++) {
        const z = GZ0 + iz * GS;
        for (let ix = 0; ix < GNX; ix++) {
          const x = GX0 + ix * GS;
          const cd = nearestRing(x, z, R).d;
          const inside = inPoly(x, z, R);
          hGrid[iz * GNX + ix] = inside ? rawElev(x, z) * clamp(cd / 42, 0, 1) : 0;
        }
      }
      for (let iz = 0; iz < GNZ; iz++) {
        for (let ix = 0; ix < GNX; ix++) {
          const hL = hGrid[iz * GNX + Math.max(0, ix - 1)], hR = hGrid[iz * GNX + Math.min(GNX - 1, ix + 1)];
          const hD = hGrid[Math.max(0, iz - 1) * GNX + ix], hU = hGrid[Math.min(GNZ - 1, iz + 1) * GNX + ix];
          sGrid[iz * GNX + ix] = Math.hypot(hR - hL, hU - hD) / (2 * GS);
        }
      }
    }
    groundHeight = (x, z) => sampleHS(x, z)[0] * EX;
    function sampleHS(x, z) {
      if (!dem) return [0, 0];
      const fx = clamp((x - GX0) / GS, 0, GNX - 1.001), fz = clamp((z - GZ0) / GS, 0, GNZ - 1.001);
      const ix = fx | 0, iz = fz | 0, ux = fx - ix, uz = fz - iz;
      const i00 = iz * GNX + ix, i10 = i00 + 1, i01 = i00 + GNX, i11 = i01 + 1;
      const h = (hGrid[i00] * (1 - ux) + hGrid[i10] * ux) * (1 - uz) + (hGrid[i01] * (1 - ux) + hGrid[i11] * ux) * uz;
      const sl = (sGrid[i00] * (1 - ux) + sGrid[i10] * ux) * (1 - uz) + (sGrid[i01] * (1 - ux) + sGrid[i11] * ux) * uz;
      return [h, sl];
    }

    // 1. 闭合岸线 3D 顶点
    ring3D = R.map(p => [p[0], 0.4, p[1]]);

    // 2. DEM 真实采样点（标出最高峰与主要控制点）
    demSamples = [];
    if (dem) {
      let maxH = -1, maxIdx = -1;
      for (let i = 0; i < dem.length; i++) {
        if (dem[i][2] > maxH && inPoly(dem[i][0], dem[i][1], R)) { maxH = dem[i][2]; maxIdx = i; }
      }
      for (let i = 0; i < dem.length; i++) {
        const [x, z, h] = dem[i];
        if (!inPoly(x, z, R) || h <= 0) continue;
        const [ih] = sampleHS(x, z);
        demSamples.push({ x, z, y: ih * EX, h, isPeak: i === maxIdx });
      }
    }

    // 3. 836 个 20m 细分格（D.zones）及快速空间索引
    const BIO = { shore: 0, scrub: 1, woodland: 2 };
    const cellMap = new Map();
    fineZones = [];
    if (Array.isArray(D.zones)) {
      for (const z of D.zones) {
        if (!Array.isArray(z.polygon) || z.polygon.length < 3 || !Array.isArray(z.center)) continue;
        const cx = z.center[0], cz = z.center[1];
        const [ch] = sampleHS(cx, cz);
        const bIdx = BIO[z.biome] ?? 1;
        const key = `${Math.floor(cx / 20)}:${Math.floor(cz / 20)}`;
        if (!cellMap.has(key)) cellMap.set(key, []);
        cellMap.get(key).push({ poly: z.polygon, bIdx });

        let rad = 0;
        const poly3D = z.polygon.map(pt => {
          const [ph] = sampleHS(pt[0], pt[1]);
          rad = Math.max(rad, Math.hypot(pt[0] - cx, pt[1] - cz));
          return [pt[0], ph * EX + 0.35, pt[1]];
        });
        fineZones.push({
          id: z.id || '',
          name: z.name || '',
          biome: z.biome || '',
          bioIdx: bIdx,
          area: z.area_m2 || 0,
          cx, cz, cy: ch * EX + 0.6,
          radius: rad || 15,
          poly3D
        });
      }
    }
    function biomeAt(x, z, cd) {
      const gx = Math.floor(x / 20), gz = Math.floor(z / 20);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const list = cellMap.get(`${gx + dx}:${gz + dz}`);
        if (!list) continue;
        for (const item of list) if (inPoly(x, z, item.poly)) return item.bIdx;
      }
      return cd < 18 ? 0 : 1;
    }

    // 4. 38 个管理父区（D.macroZones：A01–A38）
    macroZones = [];
    if (Array.isArray(D.macroZones)) {
      for (const m of D.macroZones) {
        if (!Array.isArray(m.polygon) || m.polygon.length < 3) continue;
        const [cx, cz] = polyCentroid(m.polygon);
        const [ch] = sampleHS(cx, cz);
        let rad = 0;
        const poly3D = m.polygon.map(pt => {
          const [ph] = sampleHS(pt[0], pt[1]);
          rad = Math.max(rad, Math.hypot(pt[0] - cx, pt[1] - cz));
          return [pt[0], ph * EX + 0.8, pt[1]];
        });
        macroZones.push({
          id: m.id || '',
          name: m.name || '',
          area: m.area_m2 || 0,
          biome: m.biome || '',
          cx, cz, cy: ch * EX + 4,
          radius: rad || 40,
          poly3D
        });
      }
      macroZones.sort((a, b) => b.area - a.area);
    }

    // 5. 地形点云：中远景基础层（10m 步长）+ 近景加密植被层（5.5m 步长）
    const cArr = [], fArr = [];
    for (let z = -416; z <= 416; z += 10) {
      for (let x = -308; x <= 308; x += 10) {
        const jx = x + Math.sin(x * 12.9898 + z * 78.233) * 2.2;
        const jz = z + Math.cos(x * 39.3468 + z * 11.135) * 2.2;
        if (!inPoly(jx, jz, R)) continue;
        const cd = nearestRing(jx, jz, R).d;
        const [h, sl] = sampleHS(jx, jz);
        const bio = biomeAt(jx, jz, cd);
        const c5 = dem && h > 2 && Math.abs(((h + 2.5) % 5) - 2.5) < 0.42 ? 1 : 0;
        const c10 = dem && h > 4 && Math.abs(((h + 5) % 10) - 5) < 0.48 ? 1 : 0;
        cArr.push(jx, h * EX, jz, h, sl, bio, c5, c10);
      }
    }
    coarsePts = new Float32Array(cArr);

    if (fineZones.length) {
      for (let z = -414; z <= 414; z += 5.5) {
        for (let x = -306; x <= 306; x += 5.5) {
          const jx = x + Math.sin(x * 27.1 + z * 41.7) * 1.6;
          const jz = z + Math.cos(x * 19.3 + z * 53.9) * 1.6;
          if (!inPoly(jx, jz, R)) continue;
          const cd = nearestRing(jx, jz, R).d;
          const [h] = sampleHS(jx, jz);
          const bio = biomeAt(jx, jz, cd);
          const canopy = bio === 2 ? 4.5 + (Math.sin(jx * 0.17 + jz * 0.23) * 0.5 + 0.5) * 3.5 : bio === 1 ? 1.4 : 0.3;
          fArr.push(jx, h * EX, jz, bio, canopy);
        }
      }
    }
    finePts = new Float32Array(fArr);

    // 6. 水源点（D.water 关联 D.sites）+ 219 个资源点/地标 + 57 处近岸礁缘范围
    const siteById = new Map();
    const rawSites = Array.isArray(D.sites) ? D.sites : [];
    for (const s of rawSites) if (s && s.id) siteById.set(String(s.id), s);

    const waterSiteIds = new Set();
    waterMarks = [];
    if (D.water && typeof D.water === 'object') {
      for (const [wid, wcfg] of Object.entries(D.water)) {
        if (!wcfg || !wcfg.site) continue;
        const st = siteById.get(String(wcfg.site));
        if (!st || !isFinite(st.east_m) || !isFinite(st.north_m)) continue;
        waterSiteIds.add(String(st.id));
        const [h] = sampleHS(st.east_m, st.north_m);
        waterMarks.push({
          wid,
          siteId: String(st.id),
          name: st.name || wid,
          capL: wcfg.capacity_L,
          initL: wcfg.initial_L,
          activeAtStart: wcfg.active_at_start !== false,
          x: st.east_m,
          z: st.north_m,
          y: h * EX
        });
      }
    }

    reefPatches = [];
    siteMarks = [];
    for (const s of rawSites) {
      if (!s || !isFinite(s.east_m) || !isFinite(s.north_m)) continue;
      const stocks = Array.isArray(s.stocks) ? s.stocks : [];
      const rids = stocks.map(a => a.resource).filter(Boolean);
      const [h, sl] = sampleHS(s.east_m, s.north_m);

      // 近岸礁缘（含 R05 鱼 / R06 贝类 / R07 甲壳类 的岸边作业锚点，与 observation.js buildSeaPatches 完全同源）
      if (rids.some(id => id === 'R05' || id === 'R06' || id === 'R07')) {
        const nc = nearestRing(s.east_m, s.north_m, R);
        const a = R[nc.idx], b = R[(nc.idx + 1) % R.length];
        let nx = b[1] - a[1], nz = -(b[0] - a[0]);
        const len = Math.hypot(nx, nz) || 1;
        nx /= len; nz /= len;
        if (inPoly(nc.qx + nx * 2, nc.qz + nz * 2, R)) { nx = -nx; nz = -nz; }
        let off = 9;
        while (off < 40 && inPoly(nc.qx + nx * off, nc.qz + nz * off, R)) off += 5;
        reefPatches.push({
          siteId: s.id,
          cx: nc.qx + nx * off,
          cz: nc.qz + nz * off,
          r: clamp((s.radius_m || 24) * 0.6, 12, 26),
          coastX: nc.qx,
          coastZ: nc.qz
        });
      }

      let cat = 'other';
      if (waterSiteIds.has(String(s.id))) cat = 'water';
      else if (rids.includes('R03')) cat = 'coco';
      else if (rids.some(id => id === 'R05' || id === 'R06' || id === 'R07')) cat = 'reef';
      else if (rids.some(id => id === 'R04' || id === 'R08')) cat = 'animal';
      else if (rids.some(id => id === 'R09' || id === 'R10')) cat = 'stone';
      else if (rids.some(id => id === 'R01' || id === 'R02')) cat = 'wood';

      const stockParts = [];
      for (const a of stocks) {
        const pName = pools[a.resource] && pools[a.resource].name ? pools[a.resource].name : a.resource;
        const shortName = String(pName)
          .replace('可捕获近海鱼池', '鱼')
          .replace('普通小型海岸贝类', '贝类')
          .replace('近岸小型甲壳类', '甲壳类')
          .replace('常见陆鸟合并观察群体', '陆鸟')
          .replace('枯木倒木', '枯木')
          .replace('草叶纤维', '纤维')
          .replace('可搬取石块', '石块')
          .replace('空壳与岸滩碎屑', '空壳碎屑');
        const val = isFinite(a.initial) ? `${Number(a.initial.toFixed ? a.initial.toFixed(1) : a.initial).toString()}${a.unit || ''}` : '';
        stockParts.push(val ? `${shortName}${val}` : shortName);
      }

      const isLandmark = typeof s.zone === 'string' && s.zone.startsWith('Z'); // 01–14 号原始具名地标
      siteMarks.push({
        id: String(s.id || ''),
        name: s.name || '',
        zone: s.zone || '',
        x: s.east_m,
        z: s.north_m,
        y: h * EX,
        h: Math.round(h * 10) / 10,
        slope: Math.round(sl * 100),
        r: isFinite(s.radius_m) ? s.radius_m : 24,
        cat,
        isLandmark,
        isWater: waterSiteIds.has(String(s.id)),
        stockText: stockParts.join(' · ')
      });
    }

    // 7. 海面静态点阵（无需每帧动态波浪循环，保持低端机流畅）
    const N = 78, span = 1120, sp = 2 * span / (N - 1), sArr = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const x = -span + i * sp, z = -span + j * sp;
        if (inPoly(x, z, R)) continue;
        const cd = nearestRing(x, z, R).d;
        const wh = 2.6 * Math.sin(x * 0.014 + 0.8) + 1.8 * Math.sin((x * 0.6 + z * 0.8) * 0.02 - 0.5);
        sArr.push(x, z, cd, wh);
      }
    }
    seaPts = new Float32Array(sArr);
  }

  /* ---------- 相机投影与精确光标缩放/平移 ---------- */
  let cam = null;
  function updateCamera() {
    const v = peekMode ? view : savedBgView;
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw);
    const cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const baseF = Math.min(W, H * 1.55) * 1.05;
    cam = {
      cy, sy, cp, sp,
      D0: BASE_DIST,
      zoom: v.zoom,
      f: baseF * v.zoom,
      baseF,
      tx: v.tx,
      tz: v.tz,
      ox: peekMode ? W * 0.5 : W * 0.6,
      oy: peekMode ? H * 0.52 : H * 0.5
    };
  }

  function proj(x, y, z, out) {
    const c = cam;
    const dx = x - c.tx, dz = z - c.tz;
    const xr = dx * c.cy - dz * c.sy;
    const zr = dx * c.sy + dz * c.cy;
    const yy = y * c.cp + zr * c.sp;
    const zz = c.D0 + zr * c.cp - y * c.sp;
    if (zz < 40) return false;
    out[0] = c.ox + c.f * xr / zz;
    out[1] = c.oy - c.f * yy / zz;
    out[2] = zz;
    return true;
  }

  // 屏幕像素反投到海平面基准面 y=0（带地平线安全夹紧，用于鼠标中心缩放与 1:1 地面拖拽平移）
  function screenToPlane(sx, sy, fOverride) {
    updateCamera();
    const c = cam, f = fOverride || c.f;
    const v = (c.oy - sy) / (f || 1);
    const denom = Math.max(0.16, c.sp - v * c.cp);
    const zr = clamp((v * c.D0) / denom, -1600, 1600);
    const zz = Math.max(60, c.D0 + zr * c.cp);
    const xr = ((sx - c.ox) / (f || 1)) * zz;
    return {
      xr, zr,
      wx: c.tx + xr * c.cy + zr * c.sy,
      wz: c.tz - xr * c.sy + zr * c.cy
    };
  }

  function zoomAt(sx, sy, factor) {
    const newZoom = clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(newZoom - view.zoom) < 1e-5) return;
    const before = screenToPlane(sx, sy);
    view.zoom = newZoom;
    const newF = cam.baseF * newZoom;
    const after = screenToPlane(sx, sy, newF);
    // 令缩放前光标下的世界坐标 (before.wx, before.wz) 仍落在同一屏幕像素 (sx, sy)
    const wx = before.wx, wz = before.wz;
    view.tx = clamp(wx - (after.xr * cam.cy + after.zr * cam.sy), -PAN_LIMIT, PAN_LIMIT);
    view.tz = clamp(wz - (-after.xr * cam.sy + after.zr * cam.cy), -PAN_LIMIT, PAN_LIMIT);
    requestDraw();
  }

  function panByPixels(px0, py0, px1, py1) {
    const p0 = screenToPlane(px0, py0);
    const p1 = screenToPlane(px1, py1);
    view.tx = clamp(view.tx - (p1.wx - p0.wx), -PAN_LIMIT, PAN_LIMIT);
    view.tz = clamp(view.tz - (p1.wz - p0.wz), -PAN_LIMIT, PAN_LIMIT);
    requestDraw();
  }

  function orbitByPixels(dx, dy) {
    view.yaw = (view.yaw - dx * 0.0065) % (Math.PI * 2);
    view.pitch = clamp(view.pitch + dy * 0.0055, MIN_PITCH, MAX_PITCH);
    requestDraw();
  }

  /* ---------- 主题配色（适配晨岛 / 夜海 / 赛博朋克 / 绿屏终端） ---------- */
  function getPalette(theme) {
    if (theme === 'light') {
      return {
        light: true,
        sky: ['#dbeafe', '#eff6ff', '#cfe5fa'],
        seaDot: '#3b82f6',
        reefFill: 'rgba(14,165,233,0.18)',
        reefStroke: 'rgba(2,132,199,0.55)',
        coast: '#0f4c81',
        silFill: 'rgba(155,188,148,0.52)',
        macroStroke: 'rgba(15,60,105,0.34)',
        macroText: '#0f2942',
        labelHalo: 'rgba(255,255,255,0.9)',
        contour5: 'rgba(30,64,45,0.35)',
        contour10: 'rgba(15,45,30,0.65)',
        biomes: ['#d6b87c', '#6ab06a', '#2b7a4b'],
        biomeFills: ['rgba(214,184,124,0.28)', 'rgba(106,176,106,0.24)', 'rgba(43,122,75,0.28)'],
        biomeStrokes: ['rgba(160,130,70,0.35)', 'rgba(75,140,75,0.3)', 'rgba(35,100,60,0.32)'],
        water: '#0284c7',
        coco: '#15803d',
        wood: '#92400e',
        reefRes: '#0369a1',
        stone: '#475569',
        animal: '#b45309',
        hudInk: '#1e3a5f'
      };
    }
    if (theme === 'terminal') {
      return {
        light: false,
        sky: ['#010501', '#030d03', '#020702'],
        seaDot: '#1f7a1f',
        reefFill: 'rgba(57,255,20,0.09)',
        reefStroke: 'rgba(57,255,20,0.45)',
        coast: '#39ff14',
        silFill: 'rgba(15,48,15,0.45)',
        macroStroke: 'rgba(57,255,20,0.32)',
        macroText: '#b8ffb0',
        labelHalo: 'rgba(0,10,0,0.9)',
        contour5: 'rgba(57,255,20,0.45)',
        contour10: 'rgba(184,255,176,0.85)',
        biomes: ['#9ef07a', '#4cd938', '#39ff14'],
        biomeFills: ['rgba(140,220,100,0.13)', 'rgba(57,200,30,0.13)', 'rgba(57,255,20,0.18)'],
        biomeStrokes: ['rgba(140,220,100,0.28)', 'rgba(57,200,30,0.26)', 'rgba(57,255,20,0.32)'],
        water: '#b8ffb0',
        coco: '#39ff14',
        wood: '#ffb000',
        reefRes: '#7dffb3',
        stone: '#8fd18a',
        animal: '#ffd166',
        hudInk: '#6ee768'
      };
    }
    if (theme === 'dark') {
      return {
        light: false,
        sky: ['#030814', '#071936', '#040c1a'],
        seaDot: '#38bdf8',
        reefFill: 'rgba(34,211,238,0.12)',
        reefStroke: 'rgba(56,189,248,0.48)',
        coast: '#bae6fd',
        silFill: 'rgba(22,58,56,0.48)',
        macroStroke: 'rgba(148,210,255,0.28)',
        macroText: '#e2f1ff',
        labelHalo: 'rgba(3,10,22,0.88)',
        contour5: 'rgba(125,211,252,0.4)',
        contour10: 'rgba(224,242,254,0.78)',
        biomes: ['#f3d08a', '#5bc0be', '#52b788'],
        biomeFills: ['rgba(243,208,138,0.16)', 'rgba(91,192,190,0.15)', 'rgba(82,183,136,0.19)'],
        biomeStrokes: ['rgba(243,208,138,0.3)', 'rgba(91,192,190,0.26)', 'rgba(82,183,136,0.3)'],
        water: '#38bdf8',
        coco: '#74c69d',
        wood: '#f4a261',
        reefRes: '#4cc9f0',
        stone: '#adb5bd',
        animal: '#ffd166',
        hudInk: '#93c5fd'
      };
    }
    // cyber（默认全息观测台风格）
    return {
      light: false,
      sky: ['#01030a', '#06173a', '#030613'],
      seaDot: '#4fb4ff',
      reefFill: 'rgba(0,240,255,0.11)',
      reefStroke: 'rgba(0,240,255,0.52)',
      coast: '#9ff0ff',
      silFill: 'rgba(16,46,68,0.42)',
      macroStroke: 'rgba(255,43,214,0.34)',
      macroText: '#eaf6ff',
      labelHalo: 'rgba(3,4,15,0.9)',
      contour5: 'rgba(0,240,255,0.48)',
      contour10: 'rgba(252,238,10,0.82)',
      biomes: ['#ffe2a6', '#7fd8ff', '#56f0c0'],
      biomeFills: ['rgba(255,226,166,0.15)', 'rgba(127,216,255,0.14)', 'rgba(86,240,192,0.18)'],
      biomeStrokes: ['rgba(255,226,166,0.3)', 'rgba(127,216,255,0.26)', 'rgba(86,240,192,0.32)'],
      water: '#00f0ff',
      coco: '#39ff14',
      wood: '#ffb74d',
      reefRes: '#4cc9f0',
      stone: '#c9d4ff',
      animal: '#ff2bd6',
      hudInk: '#9fe8ff'
    };
  }

  const elevColorCache = new Map();   // 量化后的 海拔+坡度+主题 → 颜色，避免每帧给上千个地形点重复算 rgb
  function elevSlopeColor(h, slope, lightMode) {
    // 海拔 0..53m 色带叠加局部坡度明暗（坡度越大立体阴影越明显）
    const ck = (lightMode ? 'L' : 'D') + Math.round(h * 8) + ':' + Math.round(slope * 40);
    const hit = elevColorCache.get(ck);
    if (hit) return hit;
    const t = clamp(h / 53, 0, 1);
    const shade = clamp(1 - slope * 0.65, 0.58, 1.06);
    let r, gg, b;
    if (lightMode) {
      if (t < 0.35) { const k = t / 0.35; r = lerp(188, 122, k); gg = lerp(212, 182, k); b = lerp(146, 110, k); }
      else if (t < 0.72) { const k = (t - 0.35) / 0.37; r = lerp(122, 158, k); gg = lerp(182, 156, k); b = lerp(110, 96, k); }
      else { const k = (t - 0.72) / 0.28; r = lerp(158, 196, k); gg = lerp(156, 134, k); b = lerp(96, 92, k); }
    } else {
      if (t < 0.35) { const k = t / 0.35; r = lerp(42, 46, k); gg = lerp(148, 198, k); b = lerp(168, 152, k); }
      else if (t < 0.72) { const k = (t - 0.35) / 0.37; r = lerp(46, 175, k); gg = lerp(198, 210, k); b = lerp(152, 98, k); }
      else { const k = (t - 0.72) / 0.28; r = lerp(175, 250, k); gg = lerp(210, 165, k); b = lerp(98, 86, k); }
    }
    const out = `rgb(${(r * shade) | 0},${(gg * shade) | 0},${(b * shade) | 0})`;
    if (elevColorCache.size > 65536) elevColorCache.clear();
    elevColorCache.set(ck, out);
    return out;
  }

  /* ---------- 屏幕文字碰撞避让与图标绘制 ---------- */
  function makeLabelPlacer() {
    const boxes = [];
    return function tryPlace(x, y, text, fontPx, pad = 4) {
      if (x < 24 || x > W - 24 || y < 24 || y > H - 36) return false;
      const w = text.length * fontPx * 0.88 + pad * 2;
      const h = fontPx + pad * 2;
      const x0 = x - w * 0.5, y0 = y - h * 0.5, x1 = x + w * 0.5, y1 = y + h * 0.5;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false;
      }
      boxes.push([x0, y0, x1, y1]);
      return true;
    };
  }

  function drawHaloText(text, x, y, fill, halo, font, align = 'center') {
    g.font = font;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.lineWidth = 3;
    g.lineJoin = 'round';
    g.strokeStyle = halo;
    g.strokeText(text, x, y);
    g.fillStyle = fill;
    g.fillText(text, x, y);
  }

  // 投射水平圆环（礁缘范围、资源斑块 radius_m、水源波纹）
  function traceGroundCircle(cx, y, cz, radius, segs) {
    const o = [0, 0, 0];
    let started = false;
    g.beginPath();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      if (proj(cx + Math.cos(a) * radius, y, cz + Math.sin(a) * radius, o)) {
        if (!started) { g.moveTo(o[0], o[1]); started = true; }
        else g.lineTo(o[0], o[1]);
      }
    }
    return started;
  }

  function drawResourceIcon(cat, sx, sy, size, pal) {
    g.lineWidth = 1.4;
    if (cat === 'coco') {
      // 椰树/椰果簇标记（R03）
      g.fillStyle = pal.coco;
      g.beginPath();
      g.arc(sx, sy - size * 0.35, size * 0.42, 0, 6.29);
      g.arc(sx - size * 0.36, sy + size * 0.25, size * 0.38, 0, 6.29);
      g.arc(sx + size * 0.36, sy + size * 0.25, size * 0.38, 0, 6.29);
      g.fill();
    } else if (cat === 'wood') {
      // 枯木与纤维交叉枝条标记（R01/R02）
      g.strokeStyle = pal.wood;
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(sx - size * 0.75, sy - size * 0.55); g.lineTo(sx + size * 0.75, sy + size * 0.55);
      g.moveTo(sx + size * 0.75, sy - size * 0.55); g.lineTo(sx - size * 0.75, sy + size * 0.55);
      g.stroke();
    } else if (cat === 'reef') {
      // 礁岸鱼贝蟹菱形标记（R05/R06/R07）
      g.fillStyle = pal.reefRes;
      g.beginPath();
      g.moveTo(sx, sy - size * 0.85);
      g.lineTo(sx + size * 0.8, sy);
      g.lineTo(sx, sy + size * 0.85);
      g.lineTo(sx - size * 0.8, sy);
      g.closePath();
      g.fill();
    } else if (cat === 'stone') {
      // 石块/岸滩碎屑方形岩块标记（R09/R10）
      g.fillStyle = pal.stone;
      g.fillRect(sx - size * 0.6, sy - size * 0.6, size * 1.2, size * 1.2);
    } else if (cat === 'animal') {
      // 山羊/鸟类活动区双环标记（R04/R08）
      g.strokeStyle = pal.animal;
      g.lineWidth = 1.6;
      g.beginPath(); g.arc(sx, sy, size * 0.85, 0, 6.29); g.stroke();
      g.fillStyle = pal.animal;
      g.beginPath(); g.arc(sx, sy, size * 0.38, 0, 6.29); g.fill();
    } else {
      g.fillStyle = pal.coast;
      g.beginPath(); g.arc(sx, sy, size * 0.5, 0, 6.29); g.fill();
    }
  }

  /* ---------- 单帧分级细节（LOD）渲染 ---------- */
  function lodTierName(z) {
    if (z < 1.65) return '远景（岸线·礁缘·海面）';
    if (z < 2.8) return '中景（高程坡度·分区·水源）';
    if (z < 4.5) return '近景（植被·资源点·地标）';
    return '特写近景（斑块范围·细分小地名）';
  }

  // 与地形使用同一相机，路线按实际记录的位置连线。
  function drawStoryMap(m) {
    const project = ([x, z]) => {
      const out = [];
      return proj(x, groundHeight(x, z) + 1.5, z, out) ? out : null;
    };
    const points = m.trail.map(project), person = points[points.length - 1];
    const label = makeLabelPlacer();
    g.save();
    g.globalAlpha = 1;
    g.lineCap = g.lineJoin = 'round';
    const disk = (x, y, r, color) => {
      g.fillStyle = color;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    };
    const line = (a, b, width, color) => {
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
      g.lineWidth = width; g.strokeStyle = color; g.stroke();
    };
    const ink = '#082738', gold = '#ffd16a', green = '#68f5ad';
    const caption = (x, y, name, color) => drawHaloText(name, x, y, color, ink, 'bold 13px system-ui');
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!a || !b) continue;
      g.globalAlpha = .52 + .48 * i / (points.length - 1);
      line(a, b, 5, ink); line(a, b, 2.6, '#63e5ff');
      disk(a[0], a[1], 3, '#ddfbff');
    }
    g.globalAlpha = 1;
    if (person) label(person[0], person[1] - 24, m.person, 16, 12);
    // 同地点设施合并，和人重叠时用引线错开。
    const groups = new Map();
    for (const b of m.buildings) {
      const key = b.pos.join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(b);
    }
    for (const group of groups.values()) {
      const pt = project(group[0].pos);
      if (!pt) continue;
      const [x, y] = pt;
      const dx = person && Math.hypot(person[0]-x, person[1]-y) < 35 ? 40 : 0;
      const name = group.map(b => b.name).join(' · ');
      if (dx) line(pt, [x+dx,y], 2, gold);
      disk(x+dx, y, 13, ink);
      g.save(); g.translate(x+dx, y);
      if (group.some(b => b.shelter)) {
        g.beginPath(); g.moveTo(-10,6); g.lineTo(0,-9); g.lineTo(10,6);
        g.lineTo(4,6); g.lineTo(0,-2); g.lineTo(-4,6); g.closePath();
        g.fillStyle = gold; g.fill();
      } else {
        line([-6,6],[-6,-4],3,gold); line([6,6],[6,-4],3,gold); line([-8,-5],[8,-5],3,gold);
      }
      g.restore();
      if (label(x+dx,y+24,name,13,3)) caption(x+dx,y+24,name,gold);
    }
    const names = new Set();
    for (const place of Object.values(m.places).reverse()) {
      const pt = project(place.pos);
      if (!pt) continue;
      const [x,y] = pt;
      if (x < 0 || x > W || y < 0 || y > H) continue;
      const name = place.name.split('（')[0];
      const color = name === '岩池' ? '#84d6ff' : green;
      if (groups.has(place.pos.join(','))) continue;
      disk(x,y,5,ink); disk(x,y,3.3,color);
      if (!peekMode || cam.zoom < 1.4 || y < 165 || (cam.zoom < 3 && names.has(name))) continue;
      const items = name.replace(/地带$/, '').split('、');
      const short = items.length > 2 ? items.slice(0,2).join('、') + ' +' + (items.length - 2) : name;
      if (label(x,y-16,short,14,6)) {
        caption(x,y-16,short,color);
        names.add(name);
      }
    }
    if (person) {
      const [x,y] = person;
      disk(x,y,21,'rgba(255,111,66,.25)'); disk(x,y,14,ink); disk(x,y,12,'#fb603b');
      disk(x,y-4,3.6,'white');
      g.beginPath(); g.arc(x,y+6,6,Math.PI,2*Math.PI); g.fill();
      caption(x,y-25,m.person,'white');
    }
    g.restore();
  }

  function locatePerson() {
    const m = window.storyMap;
    if (!m) return;
    enterPeek();
    const [x,z] = m.trail[m.trail.length-1];
    // 投影含地形高程，沿相机纵轴补偿，避免山顶人物被工具栏挡住。
    prepare();
    view.pitch = DEFAULT_VIEW.pitch;
    const offset = (groundHeight(x,z) + 1.5) / Math.tan(view.pitch);
    view.tx = x + offset * Math.sin(view.yaw);
    view.tz = z + offset * Math.cos(view.yaw);
    view.zoom = 2.1;
    requestDraw();
  }

  function refreshMap() {
    const m = window.storyMap;
    locateBtn.hidden = !m;
    mapKey.hidden = !m || !peekMode;
    if (m) {
      mapKey.querySelector('strong').textContent = m.summary;
      mapKey.querySelectorAll('span')[1].textContent = '━ 近期轨迹 ' + (m.trail.length - 1) + ' 段';
    }
    hoveredSite = null; hudTip.hidden = true;
    if (!peekMode) btn.textContent = m ? '查看 3D 探索地图' : '查看 3D 岛图';
    requestDraw();
  }

  function renderFrame() {
    rafId = 0;
    if (!built || !canvasVisible()) return;
    prepare();
    updateCamera();

    const theme = currentTheme();
    const pal = getPalette(theme);
    const z = cam.zoom;
    const o = [0, 0, 0];

    // LOD 权重（平滑过渡）
    const midAlpha = smooth(z, 1.38, 1.85);     // 中景：高程坡度、分区、水源
    const nearAlpha = smooth(z, 2.55, 3.25);    // 近景：836植被格、219资源点、14地标
    const detailAlpha = smooth(z, 4.0, 5.2);    // 深近景：次级点名、斑块半径圈、细分小地名

    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;

    // 1. 天空与海天背景（全部层级共享）
    const sk = g.createLinearGradient(0, 0, 0, H);
    sk.addColorStop(0, pal.sky[0]);
    sk.addColorStop(0.46, pal.sky[1]);
    sk.addColorStop(1, pal.sky[2]);
    g.fillStyle = sk;
    g.fillRect(0, 0, W, H);

    if (!pal.light) {
      g.fillStyle = theme === 'terminal' ? '#5fae58' : '#cfe6ff';
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        g.globalAlpha = s.a;
        g.fillRect(s.x, s.y, s.r, s.r);
      }
    }

    if (!hasData) return;

    // ===================== 【远景基底：海面、礁缘、岛屿轮廓】 =====================
    // 1a. 海面点阵（远近始终可见，视口外自动裁剪）
    g.fillStyle = pal.seaDot;
    const seaStep = z > 3.2 ? 8 : 4; // 放大特写时聚焦陆地，自动抽稀远海点保帧率
    for (let i = 0; i < seaPts.length; i += seaStep) {
      const sx = seaPts[i], sz = seaPts[i + 1], cd = seaPts[i + 2], wh = seaPts[i + 3];
      if (!proj(sx, wh, sz, o)) continue;
      if (o[0] < -10 || o[0] > W + 10 || o[1] < -10 || o[1] > H + 10) continue;
      const depth = clamp(1 - (o[2] - 600) / 2400, 0.08, 0.85);
      const nearBoost = cd < 45 ? (1 - cd / 45) * 0.35 : 0;
      g.globalAlpha = clamp(depth * 0.38 + nearBoost, 0.05, 0.78);
      const ps = clamp(cam.f * 2.1 / o[2], 0.7, 2.8);
      g.fillRect(o[0], o[1], ps, ps);
    }

    // 1b. 礁缘浅滩（来自 D.sites 中 57 个 R05/R06/R07 近岸海产斑块的真实海岸外偏范围）
    if (reefPatches.length) {
      g.fillStyle = pal.reefFill;
      g.strokeStyle = pal.reefStroke;
      g.lineWidth = 1.1;
      for (let i = 0; i < reefPatches.length; i++) {
        const rp = reefPatches[i];
        if (!proj(rp.cx, 0, rp.cz, o)) continue;
        if (o[0] < -80 || o[0] > W + 80 || o[1] < -80 || o[1] > H + 80) continue;
        if (traceGroundCircle(rp.cx, 0.15, rp.cz, rp.r, 14)) {
          g.globalAlpha = 0.75;
          g.fill();
          g.globalAlpha = 0.85;
          g.stroke();
        }
      }
    }

    // 1c. 岛屿远景整体底色轮廓 + 闭合岸线（D.ring）
    g.beginPath();
    let ringStarted = false;
    for (let i = 0; i <= ring3D.length; i++) {
      const p = ring3D[i % ring3D.length];
      if (proj(p[0], p[1], p[2], o)) {
        if (!ringStarted) { g.moveTo(o[0], o[1]); ringStarted = true; }
        else g.lineTo(o[0], o[1]);
      }
    }
    if (ringStarted) {
      g.globalAlpha = 1;
      g.fillStyle = pal.silFill;
      g.fill();
    }

    // 远景向中景过渡的地形点阵：远景为简洁单色/轻轮廓点，中景平滑切入高程+坡度着色与等高线
    for (let i = 0; i < coarsePts.length; i += 8) {
      const x = coarsePts[i], y = coarsePts[i + 1], zc = coarsePts[i + 2];
      if (!proj(x, y, zc, o)) continue;
      if (o[0] < -12 || o[0] > W + 12 || o[1] < -12 || o[1] > H + 12) continue;
      const h = coarsePts[i + 3], sl = coarsePts[i + 4], bio = coarsePts[i + 5], c5 = coarsePts[i + 6], c10 = coarsePts[i + 7];
      const sz = clamp(cam.f * (c10 ? 3.4 : 2.6) / o[2], 1.1, 4.4);

      if (midAlpha < 0.15) {
        // 纯远景：简洁全岛地貌轮廓，不杂乱分色
        g.fillStyle = pal.coast;
        g.globalAlpha = 0.28 + (h / 53) * 0.35;
        g.fillRect(o[0] - sz * 0.5, o[1] - sz * 0.5, sz, sz);
      } else if (nearAlpha < 0.65) {
        // 中景主显：按 D.dem 插值海拔 h 与局部坡度 sl 着色，并突出 5m / 10m 等高线
        if (c10) {
          g.fillStyle = pal.contour10;
          g.globalAlpha = 0.85 * midAlpha;
        } else if (c5) {
          g.fillStyle = pal.contour5;
          g.globalAlpha = 0.72 * midAlpha;
        } else {
          g.fillStyle = elevSlopeColor(h, sl, pal.light);
          g.globalAlpha = clamp(0.35 + midAlpha * 0.55, 0.3, 0.9);
        }
        g.fillRect(o[0] - sz * 0.5, o[1] - sz * 0.5, sz, sz);
      } else {
        // 近景底层：保留等高线骨架，色彩让位于 836 个真实植被细分格
        if (c10 || c5) {
          g.fillStyle = c10 ? pal.contour10 : pal.contour5;
          g.globalAlpha = c10 ? 0.65 : 0.4;
          g.fillRect(o[0] - sz * 0.5, o[1] - sz * 0.5, sz, sz);
        } else {
          g.fillStyle = pal.biomes[bio] || pal.biomes[1];
          g.globalAlpha = 0.32;
          g.fillRect(o[0] - sz * 0.5, o[1] - sz * 0.5, sz, sz);
        }
      }
    }

    // ===================== 【近景地貌层：836 个 20m 植被类型细分格（D.zones）】 =====================
    if (nearAlpha > 0.03 && fineZones.length) {
      g.lineWidth = z > 4.5 ? 0.9 : 0.6;
      for (let i = 0; i < fineZones.length; i++) {
        const fz = fineZones[i];
        if (!proj(fz.cx, fz.cy, fz.cz, o)) continue;
        const screenR = (cam.f * fz.radius) / o[2];
        if (o[0] < -screenR - 20 || o[0] > W + screenR + 20 || o[1] < -screenR - 20 || o[1] > H + screenR + 20) continue;

        const P = fz.poly3D;
        g.beginPath();
        let ok = false;
        for (let k = 0; k <= P.length; k++) {
          const pt = P[k % P.length];
          if (proj(pt[0], pt[1], pt[2], o)) {
            if (!ok) { g.moveTo(o[0], o[1]); ok = true; }
            else g.lineTo(o[0], o[1]);
          }
        }
        if (ok) {
          g.globalAlpha = nearAlpha * 0.85;
          g.fillStyle = pal.biomeFills[fz.bioIdx];
          g.fill();
          g.globalAlpha = nearAlpha * (z > 4.2 ? 0.75 : 0.45);
          g.strokeStyle = pal.biomeStrokes[fz.bioIdx];
          g.stroke();
        }
      }

      // 近景植被冠层/灌草/礁砂微纹理点
      for (let i = 0; i < finePts.length; i += 5) {
        const fx = finePts[i], fy = finePts[i + 1], fz = finePts[i + 2], bio = finePts[i + 3], can = finePts[i + 4];
        if (!proj(fx, fy + can * 0.35, fz, o)) continue;
        if (o[0] < -8 || o[0] > W + 8 || o[1] < -8 || o[1] > H + 8) continue;
        g.fillStyle = pal.biomes[bio];
        g.globalAlpha = nearAlpha * (bio === 2 ? 0.58 : 0.42);
        const r = clamp(cam.f * (bio === 2 ? 2.2 : 1.5) / o[2], 0.9, 3.5);
        if (bio === 2 && r > 1.7) {
          g.beginPath(); g.arc(o[0], o[1], r, 0, 6.29); g.fill();
        } else {
          g.fillRect(o[0] - r * 0.5, o[1] - r * 0.5, r, r);
        }
      }
    }

    // 重描闭合清晰岸线（D.ring）压边
    g.beginPath();
    ringStarted = false;
    for (let i = 0; i <= ring3D.length; i++) {
      const p = ring3D[i % ring3D.length];
      if (proj(p[0], p[1], p[2], o)) {
        if (!ringStarted) { g.moveTo(o[0], o[1]); ringStarted = true; }
        else g.lineTo(o[0], o[1]);
      }
    }
    if (ringStarted) {
      g.globalAlpha = 0.9;
      g.lineWidth = z > 2.5 ? 2.0 : 1.6;
      g.strokeStyle = pal.coast;
      g.stroke();
    }

    // ===================== 【中景矢量层：38 个管理分区边界（D.macroZones）】 =====================
    if (midAlpha > 0.04 && macroZones.length) {
      const macroFadeOut = 1 - smooth(z, 5.2, 7.2); // 极近特写时淡出粗分区线，突出 20m 细分格
      const ma = midAlpha * Math.max(0.22, macroFadeOut);
      g.strokeStyle = pal.macroStroke;
      g.lineWidth = 1.1;
      g.setLineDash([4, 4]);
      for (let i = 0; i < macroZones.length; i++) {
        const mz = macroZones[i];
        if (!proj(mz.cx, mz.cy, mz.cz, o)) continue;
        const sr = (cam.f * mz.radius) / o[2];
        if (o[0] < -sr - 40 || o[0] > W + sr + 40 || o[1] < -sr - 40 || o[1] > H + sr + 40) continue;
        const P = mz.poly3D;
        g.beginPath();
        let ok = false;
        for (let k = 0; k <= P.length; k++) {
          const pt = P[k % P.length];
          if (proj(pt[0], pt[1], pt[2], o)) {
            if (!ok) { g.moveTo(o[0], o[1]); ok = true; }
            else g.lineTo(o[0], o[1]);
          }
        }
        if (ok) { g.globalAlpha = ma; g.stroke(); }
      }
      g.setLineDash([]);
    }

    // 准备统一屏幕标签避让器（优先级：水源点 > 最高峰/高程点 > 14具名地标 > 管理分区名 > 次级资源点 > 20m细分小地名）
    const placeLabel = makeLabelPlacer();

    // ===================== 【中景+近景：水源点（D.water：W01 岩池、W02 营地集雨器点）】 =====================
    if (midAlpha > 0.05 && waterMarks.length) {
      for (let i = 0; i < waterMarks.length; i++) {
        const wm = waterMarks[i];
        if (wm.siteId === '01') continue;
        if (!proj(wm.x, wm.y + 1.5, wm.z, o)) continue;
        const bx = o[0], by = o[1];
        if (bx < -60 || bx > W + 60 || by < -60 || by > H + 60) continue;

        g.globalAlpha = midAlpha;
        if (traceGroundCircle(wm.x, wm.y + 0.8, wm.z, 18, 18)) {
          g.strokeStyle = pal.water;
          g.lineWidth = 1.6;
          g.stroke();
        }
        g.fillStyle = pal.water;
        g.beginPath(); g.arc(bx, by, 4.2, 0, 6.29); g.fill();

        const pinTop = [0, 0, 0];
        if (proj(wm.x, wm.y + 38 / Math.sqrt(z), wm.z, pinTop)) {
          g.strokeStyle = pal.water;
          g.lineWidth = 1.4;
          g.beginPath(); g.moveTo(bx, by); g.lineTo(pinTop[0], pinTop[1]); g.stroke();
          const capTxt = isFinite(wm.capL) ? ` (${wm.activeAtStart ? wm.capL + 'L' : '待建' + wm.capL + 'L'})` : '';
          const txt = `💧 ${wm.name}${z >= 2.1 ? capTxt : ''}`;
          if (placeLabel(pinTop[0], pinTop[1] - 8, txt, 12, 5)) {
            drawHaloText(txt, pinTop[0], pinTop[1] - 8, pal.water, pal.labelHalo, '600 12px system-ui,"Microsoft YaHei",sans-serif');
          }
        }
      }
    }

    // ===================== 【中景：高程采样极值/控制点（D.dem）】 =====================
    if (z >= 1.85 && demSamples.length) {
      const da = smooth(z, 1.85, 2.35);
      g.globalAlpha = da;
      for (let i = 0; i < demSamples.length; i++) {
        const dp = demSamples[i];
        if (!dp.isPeak && z < 3.4) continue; // 中景标最高点，拉近到 3.4× 后展示其余实测/插值采样高程点
        if (!proj(dp.x, dp.y + 1, dp.z, o)) continue;
        if (o[0] < 20 || o[0] > W - 20 || o[1] < 20 || o[1] > H - 20) continue;
        const txt = dp.isPeak ? `▲ ${dp.h}m` : `·${dp.h}m`;
        if (placeLabel(o[0], o[1] - 6, txt, 11, 3)) {
          drawHaloText(txt, o[0], o[1] - 6, pal.macroText, pal.labelHalo, dp.isPeak ? '700 11px ui-monospace,Consolas,monospace' : '10px ui-monospace,Consolas,monospace');
        }
      }
    }

    // ===================== 【近景：219 个资源点、斑块范围与 14 个地标（D.sites + D.pools）】 =====================
    if (nearAlpha > 0.04 && siteMarks.length) {
      const iconSize = clamp(3.2 + (z - 2.5) * 0.75, 3.2, 6.8);
      for (let i = 0; i < siteMarks.length; i++) {
        const sm = siteMarks[i];
        if (sm.id === '01') continue;
        sm._vis = false;
        if (sm.isWater) continue; // 水源点已由水文层专门绘制
        if (!proj(sm.x, sm.y + 1.5, sm.z, o)) continue;
        const sx = o[0], sy = o[1];
        if (sx < -40 || sx > W + 40 || sy < -40 || sy > H + 40) continue;
        sm._sx = sx; sm._sy = sy; sm._vis = true;

        // 4.0× 以上展示斑块作用半径（s.radius_m）
        if (detailAlpha > 0.05 && (sm.isLandmark || hoveredSite === sm || z >= 5.0)) {
          if (traceGroundCircle(sm.x, sm.y + 0.5, sm.z, sm.r, 20)) {
            g.globalAlpha = detailAlpha * (hoveredSite === sm ? 0.65 : 0.22);
            g.strokeStyle = pal.coast;
            g.lineWidth = hoveredSite === sm ? 1.6 : 0.9;
            g.stroke();
          }
        }

        g.globalAlpha = nearAlpha * (sm.isLandmark ? 0.98 : 0.85);
        drawResourceIcon(sm.cat, sx, sy, sm.isLandmark ? iconSize * 1.25 : iconSize, pal);

        // 14 个具名地标（sites 01–14）：2.7× 起即显示地标名
        if (sm.isLandmark && z >= 2.65 && sm.name) {
          const ltxt = `${sm.id} ${sm.name}`;
          if (placeLabel(sx, sy - iconSize - 8, ltxt, 11.5, 4)) {
            g.globalAlpha = smooth(z, 2.65, 3.1);
            drawHaloText(ltxt, sx, sy - iconSize - 8, pal.macroText, pal.labelHalo, '600 11.5px system-ui,"Microsoft YaHei",sans-serif');
          }
        } else if (!sm.isLandmark && z >= 4.0 && sm.name) {
          // 次级资源斑块名称与库存种类：4.0× 起按避让显示
          const stxt = sm.stockText && z >= 5.4 ? `#${sm.id} ${sm.name} (${sm.stockText})` : `#${sm.id} ${sm.name}`;
          if (placeLabel(sx, sy - iconSize - 7, stxt, 10.5, 3)) {
            g.globalAlpha = detailAlpha * 0.92;
            drawHaloText(stxt, sx, sy - iconSize - 7, pal.macroText, pal.labelHalo, '10.5px system-ui,"Microsoft YaHei",sans-serif');
          }
        }
      }
    }

    // ===================== 【中景标签：38 个管理分区名称（D.macroZones）】 =====================
    if (midAlpha > 0.1 && z < 6.4 && macroZones.length) {
      const mTextAlpha = midAlpha * (1 - smooth(z, 4.8, 6.4));
      if (mTextAlpha > 0.06) {
        g.globalAlpha = mTextAlpha;
        for (let i = 0; i < macroZones.length; i++) {
          const mz = macroZones[i];
          if (!mz.name) continue;
          if (mz.area < 4500 && z < 2.2) continue; // 小面积边缘分区在拉近到 2.2× 后再标出，防远端拥挤
          if (!proj(mz.cx, mz.cy, mz.cz, o)) continue;
          const label = z >= 2.3 ? `${mz.id} ${mz.name}` : mz.name;
          if (placeLabel(o[0], o[1], label, 11.5, 6)) {
            drawHaloText(label, o[0], o[1], pal.macroText, pal.labelHalo, '600 11.5px system-ui,"Microsoft YaHei",sans-serif');
          }
        }
      }
    }

    // ===================== 【特写近景标签：20m 细分格小地名（D.zones C0001–C0836）】 =====================
    if (z >= 5.2 && fineZones.length) {
      const fza = smooth(z, 5.2, 6.2);
      g.globalAlpha = fza * 0.86;
      for (let i = 0; i < fineZones.length; i++) {
        const fz = fineZones[i];
        if (!fz.name || fz.area < 120) continue;
        if (!proj(fz.cx, fz.cy, fz.cz, o)) continue;
        const lbl = `${fz.id} ${fz.name}`;
        if (placeLabel(o[0], o[1], lbl, 10, 4)) {
          drawHaloText(lbl, o[0], o[1], pal.hudInk, pal.labelHalo, '10px ui-monospace,Consolas,"Microsoft YaHei",sans-serif');
        }
      }
    }

    // ===================== 【查看背景模式专属方位标与暗角/状态栏】 =====================
    g.globalAlpha = 1;
    if (peekMode) {
      // 岛外围东/南/西/北真实地理方位参考字（基于世界坐标 E=+x, N=+z）
      const dirs = [[0, 465, '北 N'], [365, 0, '东 E'], [0, -465, '南 S'], [-365, 0, '西 W']];
      for (const [dx, dz, dlbl] of dirs) {
        if (proj(dx, 2, dz, o) && o[0] > 20 && o[0] < W - 20 && o[1] > 20 && o[1] < H - 20) {
          g.globalAlpha = 0.72;
          drawHaloText(dlbl, o[0], o[1], pal.coast, pal.labelHalo, '700 12px ui-monospace,Consolas,sans-serif');
        }
      }
    } else {
      const vg = g.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.35, W * 0.5, H * 0.5, Math.max(W, H) * 0.85);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,2,8,.3)');
      g.fillStyle = vg;
      g.fillRect(0, 0, W, H);
    }

    if (window.storyMap) drawStoryMap(window.storyMap);

    // 左下角真实坐标与模拟潮位读数
    const now = new Date(), hr = window.storyMap?.hour ?? (now.getHours() + now.getMinutes() / 60);
    const tide = 0.5 * Math.cos(2 * Math.PI * hr / 12.416667);
    g.globalAlpha = peekMode ? 0.78 : 0.45;
    g.font = '11px ui-monospace,Consolas,monospace';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = pal.hudInk;
    const coordPart = LATLON ? `  ${LATLON}` : '';
    g.fillText(`OLORUA${coordPart}   模拟潮位 ${tide >= 0 ? '+' : ''}${tide.toFixed(2)} m   缩放 ${z.toFixed(2)}× · ${lodTierName(z)}`, 16, H - 14);

    if (hudInfo && peekMode) {
      hudInfo.textContent = `${z.toFixed(2)}× · ${lodTierName(z).split('（')[0]}`;
    }
  }

  function requestDraw() {
    if (!built || !canvasVisible() || rafId) return;
    rafId = requestAnimationFrame(renderFrame);
  }

  function resize() {
    if (!built) return;
    W = window.innerWidth;
    H = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    stars = Array.from({ length: Math.min(180, Math.round(W * H / 7500)) }, (_, i) => ({
      x: ((Math.sin(i * 91.7) * 43758.5453) % 1 + 1) % 1 * W,
      y: ((Math.cos(i * 47.3) * 24634.6345) % 1 + 1) % 1 * H * 0.52,
      r: (i % 3) * 0.4 + 0.5,
      a: 0.25 + (i % 5) * 0.1
    }));
    requestDraw();
  }

  /* ---------- 悬停拾取（仅在查看背景模式下读取已有 site 字段展示，不编造数据） ---------- */
  function updateHover(sx, sy) {
    if (window.storyMap && peekMode) {
      let hit = null, distance = 16;
      for (const p of Object.values(window.storyMap.places)) {
        const [x,z] = p.pos, out = [];
        if (!proj(x,groundHeight(x,z)+1.5,z,out)) continue;
        const d = Math.hypot(out[0]-sx,out[1]-sy);
        if (d < distance) { hit = p; distance = d; }
      }
      if (hit) { hudTip.hidden = false; hudTip.textContent = '上次所见 · ' + hit.name; return; }
      // 没指到探索过的地点时，照常显示资源斑块的悬停信息（12-17 修：地图打开后分层细节全被隐藏）
    }
    if (!peekMode || cam.zoom < 1.5 || !hudTip) return;
    let best = null, bestD = 18;
    if (cam.zoom >= 2.55) {
      for (let i = 0; i < siteMarks.length; i++) {
        const s = siteMarks[i];
        if (s.id === '01') continue;
        if (!s._vis) continue;
        const d = Math.hypot(s._sx - sx, s._sy - sy);
        if (d < bestD) { bestD = d; best = s; }
      }
    }
    if (best !== hoveredSite) {
      hoveredSite = best;
      if (best) {
        const parts = [`#${best.id} ${best.name}`];
        if (best.zone) parts.push(`分区 ${best.zone}`);
        if (isFinite(best.h)) parts.push(`高程约 ${best.h}m`);
        if (best.stockText) parts.push(`资源：${best.stockText}`);
        hudTip.textContent = parts.join(' ｜ ');
        hudTip.hidden = false;
      } else {
        hudTip.hidden = true;
      }
      requestDraw();
    }
  }

  /* ---------- 查看背景模式开关与事件绑定（全部挂在 cv 上，普通模式零截获） ---------- */
  function setDragMode(m) {
    dragMode = m === 'pan' ? 'pan' : 'rotate';
    if (modeBtn) modeBtn.textContent = dragMode === 'pan' ? '左键：平移' : '左键：旋转';
  }

  function enterPeek() {
    if (peekMode) return;
    savedBgView = Object.assign({}, DEFAULT_VIEW);
    view = Object.assign({}, savedBgView);
    peekMode = true;
    hoveredSite = null;
    root.classList.add('cy-peek');
    cv.style.display = '';
    hud.hidden = false;
    refreshMap();
    btn.textContent = '退出地图';
    btn.setAttribute('aria-pressed', 'true');
    setPageInert(true);
    cv.tabIndex = 0;
    cv.removeAttribute('aria-hidden');
    cv.setAttribute('role', 'application');
    cv.setAttribute('aria-label', 'Olorua 岛三维背景模型：方向键旋转，Shift+方向键平移，加号减号缩放，0 重置视角，Esc 退出查看');
    try { cv.focus({ preventScroll: true }); } catch (e) { try { cv.focus(); } catch (e2) { } }
    resize();
    requestDraw();
  }

  function exitPeek() {
    if (!peekMode) return;
    peekMode = false;
    mapKey.hidden = true;
    hoveredSite = null;
    // 立即恢复原来的背景视角
    view = Object.assign({}, savedBgView);
    root.classList.remove('cy-peek');
    hud.hidden = true;
    if (hudTip) hudTip.hidden = true;
    btn.textContent = window.storyMap ? '查看 3D 探索地图' : '查看 3D 岛图';
    btn.setAttribute('aria-pressed', 'false');
    setPageInert(false);
    cv.tabIndex = -1;
    cv.setAttribute('aria-hidden', 'true');
    cv.removeAttribute('role');
    cv.removeAttribute('aria-label');
    if (cv.blur) { try { cv.blur(); } catch (e) { } }
    syncVisibility();
    try { btn.focus({ preventScroll: true }); } catch (e) { try { btn.focus(); } catch (e2) { } }
  }

  /* 查看背景时把页面正文（header/main/footer）设为 inert：键盘 Tab 和读屏只落在画布与 HUD 上；退出时恢复。 */
  function setPageInert(on) {
    const els = document.querySelectorAll('header, main, footer');
    for (let i = 0; i < els.length; i++) {
      if (on) els[i].setAttribute('inert', '');
      else els[i].removeAttribute('inert');
    }
  }

  function bindCanvasInteractions() {
    let dragging = false, action = 'rotate', lastX = 0, lastY = 0;
    let touchState = null;

    // 鼠标拖拽（仅在 peekMode 下且仅在 cv 上响应）
    cv.addEventListener('mousedown', e => {
      if (!peekMode) return;
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      e.preventDefault();
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      const wantPan = e.button === 1 || e.button === 2 || e.shiftKey || dragMode === 'pan';
      action = wantPan ? 'pan' : 'rotate';
      cv.classList.add('dragging');
    });

    window.addEventListener('mousemove', e => {
      if (!peekMode) return;
      if (!dragging) {
        if (e.target === cv) updateHover(e.clientX, e.clientY);
        return;
      }
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      if (dx === 0 && dy === 0) return;
      if (action === 'pan') panByPixels(lastX, lastY, e.clientX, e.clientY);
      else orbitByPixels(dx, dy);
      lastX = e.clientX;
      lastY = e.clientY;
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      if (cv) cv.classList.remove('dragging');
    });

    cv.addEventListener('contextmenu', e => {
      if (peekMode) e.preventDefault();
    });

    // 键盘操作（查看背景时画布可聚焦）：方向键旋转、Shift+方向键平移、＋/－缩放、0 重置
    cv.addEventListener('keydown', e => {
      if (!peekMode) return;
      const step = e.shiftKey ? 46 : 22;
      let handled = true;
      if (e.key === 'ArrowLeft') { if (e.shiftKey) panByPixels(W * 0.5, H * 0.5, W * 0.5 + step, H * 0.5); else orbitByPixels(-step, 0); }
      else if (e.key === 'ArrowRight') { if (e.shiftKey) panByPixels(W * 0.5, H * 0.5, W * 0.5 - step, H * 0.5); else orbitByPixels(step, 0); }
      else if (e.key === 'ArrowUp') { if (e.shiftKey) panByPixels(W * 0.5, H * 0.5, W * 0.5, H * 0.5 + step); else orbitByPixels(0, -step); }
      else if (e.key === 'ArrowDown') { if (e.shiftKey) panByPixels(W * 0.5, H * 0.5, W * 0.5, H * 0.5 - step); else orbitByPixels(0, step); }
      else if (e.key === '+' || e.key === '=') zoomAt(W * 0.5, H * 0.52, 1.32);
      else if (e.key === '-' || e.key === '_') zoomAt(W * 0.5, H * 0.52, 1 / 1.32);
      else if (e.key === '0') { view = Object.assign({}, DEFAULT_VIEW); requestDraw(); }
      else handled = false;
      if (handled) e.preventDefault();
    });

    // 滚轮：以鼠标所在位置为中心缩放（设定 MIN_ZOOM=0.85，MAX_ZOOM=9.0）
    cv.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) return;
      if (!peekMode) return;
      e.preventDefault();
      const raw = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
      const factor = Math.exp(-clamp(raw, -240, 240) * 0.0014);
      zoomAt(e.clientX, e.clientY, factor);
    }, { passive: false });

    // 触屏：单指拖动（旋转/平移）、双指捏合缩放 + 双指平移
    cv.addEventListener('touchstart', e => {
      if (!peekMode) return;
      e.preventDefault();
      if (e.touches.length === 1) {
        const t = e.touches[0];
        touchState = { count: 1, x: t.clientX, y: t.clientY };
      } else if (e.touches.length >= 2) {
        const t0 = e.touches[0], t1 = e.touches[1];
        touchState = {
          count: 2,
          mx: (t0.clientX + t1.clientX) * 0.5,
          my: (t0.clientY + t1.clientY) * 0.5,
          dist: Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY))
        };
      }
    }, { passive: false });

    cv.addEventListener('touchmove', e => {
      if (!peekMode || !touchState) return;
      e.preventDefault();
      if (e.touches.length === 1 && touchState.count === 1) {
        const t = e.touches[0];
        const dx = t.clientX - touchState.x, dy = t.clientY - touchState.y;
        if (dragMode === 'pan') panByPixels(touchState.x, touchState.y, t.clientX, t.clientY);
        else orbitByPixels(dx, dy);
        touchState.x = t.clientX;
        touchState.y = t.clientY;
      } else if (e.touches.length >= 2) {
        const t0 = e.touches[0], t1 = e.touches[1];
        const mx = (t0.clientX + t1.clientX) * 0.5;
        const my = (t0.clientY + t1.clientY) * 0.5;
        const dist = Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        if (touchState.count === 2) {
          if (Math.hypot(mx - touchState.mx, my - touchState.my) > 0.5) {
            panByPixels(touchState.mx, touchState.my, mx, my);
          }
          const ratio = dist / (touchState.dist || dist);
          if (Math.abs(ratio - 1) > 0.002) zoomAt(mx, my, ratio);
        }
        touchState = { count: 2, mx, my, dist };
      }
    }, { passive: false });

    const onTouchEnd = e => {
      if (!peekMode) return;
      if (e.touches.length === 0) {
        touchState = null;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        touchState = { count: 1, x: t.clientX, y: t.clientY };
      }
    };
    cv.addEventListener('touchend', onTouchEnd, { passive: true });
    cv.addEventListener('touchcancel', onTouchEnd, { passive: true });
  }

  function build() {
    if (built) return;
    cv = document.createElement('canvas');
    cv.className = 'cyScene';
    cv.tabIndex = -1;
    cv.setAttribute('aria-hidden', 'true');
    document.body.prepend(cv);
    g = cv.getContext('2d');

    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cyPeek';
    btn.textContent = window.storyMap ? '查看 3D 探索地图' : '查看 3D 岛图';
    btn.setAttribute('aria-pressed', 'false');
    btn.title = '查看 Olorua 岛背景模型：可拖拽旋转/平移、滚轮按光标缩放看分级细节';
    btn.addEventListener('click', () => { if (peekMode) exitPeek(); else enterPeek(); });
    document.body.appendChild(btn);

    hud = document.createElement('div');
    hud.className = 'cyHud';
    hud.hidden = true;
    hud.innerHTML =
      '<span class="cyHudHint">左键拖动旋转（Shift/右键平移）· 滚轮/双指缩放 · 聚焦画面后可用方向键（Shift+方向键平移、＋－缩放、0 重置）</span>' +
      '<button type="button" data-act="mode">左键：旋转</button>' +
      '<button type="button" data-act="zout" title="缩小">－</button>' +
      '<span class="cyHudZoom">1.00× · 远景</span>' +
      '<button type="button" data-act="zin" title="放大">＋</button>' +
      '<button type="button" data-act="reset">重置视角</button>' +
      '<button type="button" data-act="exit" class="cyHudExit">退出查看</button>' +
      '<div class="cyHudTip" hidden></div>';
    document.body.appendChild(hud);

    hudInfo = hud.querySelector('.cyHudZoom');
    hudTip = hud.querySelector('.cyHudTip');
    modeBtn = hud.querySelector('[data-act="mode"]');

    locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.textContent = '定位人物';
    locateBtn.dataset.act = 'locate';
    locateBtn.onclick = locatePerson;
    if (document.getElementById('mapBar')) hud.insertBefore(locateBtn, modeBtn);
    mapKey = document.createElement('div');
    mapKey.className = 'mapKey';
    mapKey.innerHTML = '<strong></strong><span>● 人物</span><span>━ 最近 24 段</span><span>● 已探索</span><span>▲ 营地设施</span>';
    if (document.getElementById('mapBar')) document.body.appendChild(mapKey);
    window.addEventListener('story-map', refreshMap);
    window.addEventListener('story-locate', locatePerson);
    refreshMap();

    hud.addEventListener('click', e => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const act = b.getAttribute('data-act');
      if (act === 'mode') setDragMode(dragMode === 'rotate' ? 'pan' : 'rotate');
      else if (act === 'zin') zoomAt(W * 0.5, H * 0.52, 1.32);
      else if (act === 'zout') zoomAt(W * 0.5, H * 0.52, 1 / 1.32);
      else if (act === 'reset') { view = Object.assign({}, DEFAULT_VIEW); requestDraw(); }
      else if (act === 'exit') exitPeek();
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && peekMode) {
        const panel = document.getElementById('uiPanel');
        if (panel && !panel.hidden) return; // 先让外观设置弹窗关闭
        exitPeek();
      }
    });

    bindCanvasInteractions();
    window.addEventListener('resize', () => { if (canvasVisible()) resize(); });
    window.addEventListener('olorua-theme', () => { if (canvasVisible()) requestDraw(); });
    try { darkMQ.addEventListener('change', () => { if (canvasVisible()) requestDraw(); }); } catch (e) { }

    built = true;
    resize();
  }

  function syncVisibility() {
    if (!built) build();
    if (canvasVisible()) {
      cv.style.display = '';
      resize();
      requestDraw();
    } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      cv.style.display = 'none';
    }
  }

  function init() {
    build();
    new MutationObserver(syncVisibility).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-fx'] });
    syncVisibility();
  }

  if (document.readyState === 'complete') init();
  else window.addEventListener('load', init);
})();
