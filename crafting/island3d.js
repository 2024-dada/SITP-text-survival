/* Olorua 3D 岛屿选点与 0 费用工具对照试验模块（严格只读 ../data.js，不修改主站状态） */
(function (G) {
  'use strict';

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const EX = 2.6; // 仅视觉高程拉伸，不改海拔数值
  const DEFAULT_VIEW = { yaw: 0.48, pitch: 0.62, zoom: 1.18, tx: 0, tz: 0 }; // 默认视角：岛屿占满画布、留出图例位置

  // 地形配色：岸带浅黄绿、灌草绿、林地深绿，越往高处越亮；每 5 m 一档，直接读出海拔层次
  function terrainColor(h, sl, biome) {
    const t = clamp(h / 52, 0, 1);
    let r = 44, g = 112, b = 74;
    if (biome === 'shore') { r = 150; g = 142; b = 104; }
    else if (biome === 'scrub') { r = 96; g = 144; b = 88; }
    r += (236 - r) * t * 0.34; g += (226 - g) * t * 0.30; b += (190 - b) * t * 0.24;
    const bandK = (Math.floor(h / 5) % 2 === 0) ? 1.0 : 1.07;
    const shade = clamp((0.88 + t * 0.22 - sl * 0.24) * bandK, 0.6, 1.3);
    return 'rgb(' + Math.round(clamp(r * shade, 0, 255)) + ',' + Math.round(clamp(g * shade, 0, 255)) + ',' + Math.round(clamp(b * shade, 0, 255)) + ')';
  }
  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // Crafting 材料编号到主站 data.js 资源池的近似映射（用于提示周边取材距离，模拟设定）
  const MATERIAL_TO_POOL = {
    wood: ['R01'], branch: ['R01'], bark: ['R01'], charcoal: ['R01'],
    fiber: ['R02'], vine: ['R02'], cord: ['R02'],
    stone: ['R09'], flint: ['R09'], hard_stone: ['R09'], soft_stone: ['R09'],
    shell: ['R10', 'R06'], sand: ['R10'], clay: ['R10'],
    bone: ['R04', 'R05']
  };

  const ACTION_META = {
    fishing: {
      name: '近岸捕鱼（R05）',
      pools: ['R05'],
      maxSiteDist: 55,
      baseRate: 0.18,
      baseTime: 25,
      baseYieldGrams: 320,
      unitNote: '模拟单次渔获约 320 g（基准），需在近岸鱼点 55m 内'
    },
    shellfish: {
      name: '礁岸采贝蟹（R06/R07）',
      pools: ['R06', 'R07'],
      maxSiteDist: 55,
      baseRate: 0.42,
      baseTime: 20,
      baseYieldGrams: 260,
      unitNote: '模拟单次收获约 260 g（基准），需在礁岸贝蟹点 55m 内'
    },
    gather: {
      name: '林岸采集材料（R01/R02/R09）',
      pools: ['R01', 'R02', 'R09'],
      maxSiteDist: 75,
      baseRate: 0.78,
      baseTime: 20,
      baseYieldGrams: 500,
      unitNote: '模拟单次采集约 500 g（基准），需在对应资源点 75m 内'
    }
  };

  function mulberry32(seed) {
    let a = (Number(seed) || 1) >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function inPoly(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  function distToSegment(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1);
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  }

  function coastDistance(x, z, ring) {
    let best = Infinity;
    for (let i = 0; i < ring.length - 1; i++) {
      const d = distToSegment(x, z, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
      if (d < best) best = d;
    }
    return best;
  }

  function createSampler(data) {
    const ring = data.ring || [];
    const dem = data.dem || [];
    const zones = data.zones || [];
    const sites = data.sites || [];
    const pools = data.pools || {};

    function elevation(x, z) {
      if (!dem.length) return 0;
      if (!inPoly(x, z, ring)) return 0;
      let num = 0, den = 0;
      for (let i = 0; i < dem.length; i++) {
        const dx = x - dem[i][0], dz = z - dem[i][1];
        const d2 = dx * dx + dz * dz;
        if (d2 < 1) return dem[i][2];
        const w = 1 / (d2 * Math.sqrt(d2));
        num += w * dem[i][2];
        den += w;
      }
      const cd = coastDistance(x, z, ring);
      const edgeFade = clamp(cd / 22, 0, 1);
      return (den ? num / den : 0) * edgeFade;
    }

    function slopeAt(x, z) {
      const e = 8;
      const gx = (elevation(x + e, z) - elevation(x - e, z)) / (2 * e);
      const gz = (elevation(x, z + e) - elevation(x, z - e)) / (2 * e);
      return Math.hypot(gx, gz);
    }

    function zoneAt(x, z) {
      let best = null, bestD = Infinity;
      for (let i = 0; i < zones.length; i++) {
        const c = zones[i].center;
        if (!c) continue;
        const d = Math.hypot(x - c[0], z - c[1]);
        if (d < bestD) { bestD = d; best = zones[i]; }
      }
      return bestD <= 28 ? best : null;
    }

    function nearestByPools(x, z, poolList) {
      let best = null, bestD = Infinity, bestStock = null;
      for (let i = 0; i < sites.length; i++) {
        const s = sites[i];
        const hit = (s.stocks || []).find(st => poolList.includes(st.resource));
        if (!hit) continue;
        const d = Math.hypot(x - s.east_m, z - s.north_m);
        if (d < bestD) { bestD = d; best = s; bestStock = hit; }
      }
      return best ? { site: best, stock: bestStock, dist: bestD } : null;
    }

    function inspect(x, z) {
      const onLand = inPoly(x, z, ring);
      const h = onLand ? elevation(x, z) : 0;
      const slope = onLand ? slopeAt(x, z) : 0;
      const cd = coastDistance(x, z, ring);
      const zone = onLand ? zoneAt(x, z) : null;
      const biomeMap = { shore: '岸带 / 礁滩', scrub: '灌草坡地', woodland: '林下植被' };
      const fish = nearestByPools(x, z, ['R05']);
      const shell = nearestByPools(x, z, ['R06', 'R07']);
      const wood = nearestByPools(x, z, ['R01']);
      const fiber = nearestByPools(x, z, ['R02']);
      const stone = nearestByPools(x, z, ['R09']);
      const nearby = sites
        .map(s => ({ site: s, dist: Math.hypot(x - s.east_m, z - s.north_m) }))
        .filter(item => item.dist <= 60)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 8);
      return {
        x: Math.round(x), z: Math.round(z),
        onLand, elevation: Number(h.toFixed(1)), slope: Number(slope.toFixed(2)),
        coastDist: Math.round(cd),
        zoneName: zone ? zone.name : (cd <= 35 ? '近岸浅水 / 礁缘带' : '外海深水'),
        biome: zone ? (biomeMap[zone.biome] || zone.biome) : (cd <= 35 ? '浅水礁缘' : '海域'),
        fish, shell, wood, fiber, stone, nearby, pools
      };
    }

    function checkRecipeMaterials(point, inputs) {
      const rows = [];
      for (const [mat, grams] of Object.entries(inputs || {})) {
        const poolIds = MATERIAL_TO_POOL[mat];
        if (!poolIds) {
          rows.push({ material: mat, grams, ok: false, text: mat + '（' + grams + 'g）：当前岛屿底图无对应实测资源池（模拟/虚构材料）' });
          continue;
        }
        const hit = nearestByPools(point.x, point.z, poolIds);
        if (!hit) {
          rows.push({ material: mat, grams, ok: false, text: mat + '（' + grams + 'g）：全岛底图未登记对应点' });
        } else {
          const d = Math.round(hit.dist);
          const near = d <= 60;
          const poolName = pools[hit.stock.resource]?.name || hit.stock.resource;
          rows.push({
            material: mat, grams, ok: near, dist: d, site: hit.site,
            text: mat + '（' + grams + 'g）→ 对应「' + poolName + '」：' +
              (near ? '60m 内可就地取材（' + hit.site.name + '，约 ' + d + 'm）' : '最近在 ' + d + 'm 外（' + hit.site.name + '，需往返采料）')
          });
        }
      }
      return rows;
    }

    return { elevation, slopeAt, zoneAt, nearestByPools, inspect, checkRecipeMaterials };
  }

  // 0 费用同点位、同种子对照试验（完全确定性，不调 AI）
  function runComparison(sampler, point, config) {
    const meta = ACTION_META[config.action] || ACTION_META.fishing;
    const nearest = sampler.nearestByPools(point.x, point.z, meta.pools);
    const numOr = (v, fb) => (v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v))) ? Number(v) : fb;
    const trials = clamp(Math.round(numOr(config.trials, 20)), 5, 200);
    const seed = Math.round(numOr(config.seed, 1));
    const toolRate = clamp(numOr(config.toolRate, 48) / 100, 0.01, 0.98);
    const toolTime = clamp(numOr(config.toolTime, meta.baseTime), 1, 240);
    const yieldMult = clamp(numOr(config.yieldMult, 1.2), 0.1, 10);
    const wearPerUse = clamp(numOr(config.wearPerUse, 4), 0, 50);
    const lossRisk = clamp(numOr(config.lossRisk, 0) / 100, 0, 0.9);
    const tethered = !!config.tethered;

    if (!nearest || nearest.dist > meta.maxSiteDist) {
      return {
        ok: false,
        reason: '当前选点距离最近的「' + meta.name + '」点约 ' + (nearest ? Math.round(nearest.dist) : '未知') +
          ' 米（超过 ' + meta.maxSiteDist + ' 米有效作业范围）。请在 3D 地图上点击靠近对应资源点的海岸或区域，或点「定位近岸鱼点」。',
        nearest
      };
    }

    // 距离衰减因子：越靠近核心斑块越接近基准密度
    const densityFactor = clamp(1.12 - (nearest.dist / meta.maxSiteDist) * 0.32, 0.72, 1.12);

    function simulateGroup(label, opts) {
      const rand = mulberry32(seed + opts.salt);
      let wins = 0, totalGrams = 0, totalMin = 0, lost = 0, broken = 0;
      let durability = 100, hasTool = opts.useTool;
      for (let i = 0; i < trials; i++) {
        const effectiveTool = opts.useTool && hasTool && durability > 0;
        const rate = clamp((effectiveTool ? opts.rate : meta.baseRate) * densityFactor, 0.02, 0.96);
        const stepTime = effectiveTool ? opts.time : meta.baseTime;
        totalMin += stepTime;
        const hit = rand() < rate;
        if (hit) {
          wins++;
          const jitter = 0.8 + rand() * 0.4;
          const grams = Math.round(meta.baseYieldGrams * (effectiveTool ? opts.yieldMult : 1) * densityFactor * jitter);
          totalGrams += grams;
        }
        if (effectiveTool) {
          durability = Math.max(0, durability - opts.wear);
          if (durability <= 0) broken++;
          // 未命中时发生脱手/丢失判定；绑藤蔓回收时不丢失（只额外磨一点耐久）
          if (!hit && opts.lossRisk > 0 && rand() < opts.lossRisk) {
            if (opts.tethered) {
              durability = Math.max(0, durability - Math.min(2, opts.wear * 0.5));
            } else {
              lost++;
              hasTool = false;
            }
          }
        }
      }
      const perHour = totalMin > 0 ? Math.round((totalGrams / totalMin) * 60) : 0;
      return {
        label, trials, wins,
        winRatePct: Number((wins / trials * 100).toFixed(1)),
        totalGrams, totalMin, perHour,
        durabilityLeft: opts.useTool ? (hasTool ? Math.round(durability) : 0) : null,
        lost, broken
      };
    }

    const bare = simulateGroup('对照组 · 徒手', { useTool: false, salt: 11 });
    const tool = simulateGroup('实验组 · ' + (config.toolName || '自定义工具') + (tethered ? '（绑绳回收）' : ''), {
      useTool: true, rate: toolRate, time: toolTime, yieldMult, wear: wearPerUse,
      lossRisk, tethered, salt: 11
    });
    const groups = [bare];
    if (tethered && lossRisk > 0) {
      const untethered = simulateGroup('对照 B · 同工具无回收绳', {
        useTool: true, rate: toolRate, time: toolTime, yieldMult, wear: wearPerUse,
        lossRisk, tethered: false, salt: 11
      });
      groups.push(untethered);
    }
    groups.push(tool);

    return {
      ok: true,
      actionName: meta.name,
      unitNote: meta.unitNote,
      seed, trials,
      nearestName: nearest.site.name,
      nearestDist: Math.round(nearest.dist),
      densityFactor: Number(densityFactor.toFixed(2)),
      groups
    };
  }

  function mount(options) {
    const canvas = options.canvas;
    const data = G.ISLAND_DATA;
    if (!canvas || !data) return null;
    const ctx = canvas.getContext('2d');
    const sampler = createSampler(data);
    const ring = data.ring || [];
    const zones = data.zones || [];
    const sites = data.sites || [];

    // 预计算每个细分格的中心高程与渲染信息，保证 60fps 流畅
    const cells = zones.map(z => {
      const c = z.center || [0, 0];
      const h = sampler.elevation(c[0], c[1]);
      const sl = sampler.slopeAt(c[0], c[1]);
      return { poly: z.polygon || [], cx: c[0], cz: c[1], h, sl, biome: z.biome, col: terrainColor(h, sl, z.biome) };
    });

    const markers = sites.map(s => {
      const res = (s.stocks || []).map(x => x.resource);
      const kinds = [];
      if (res.includes('R05')) kinds.push('fish');
      if (res.includes('R06') || res.includes('R07')) kinds.push('shell');
      if (res.includes('R02')) kinds.push('fiber');
      if (res.includes('R01')) kinds.push('wood');
      if (res.includes('R09')) kinds.push('stone');
      if (!kinds.length) kinds.push('other');
      return {
        id: s.id, name: s.name, x: s.east_m, z: s.north_m,
        h: sampler.elevation(s.east_m, s.north_m), kind: kinds[0], kinds, res
      };
    });

    const view = Object.assign({}, DEFAULT_VIEW);
    const defaultFish = markers.find(m => m.kinds.includes('fish')) || { x: -170, z: 217 };
    let selected = sampler.inspect(defaultFish.x, defaultFish.z);
    let hovered = null, hoverInfo = null;
    let highlightSites = [];
    let trailPoints = []; // [{x, z, step, label, status}]
    let activeLayer = 'all'; // 'all' | 'fish' | 'shell' | 'fiber' | 'wood' | 'stone'
    let W = 640, H = 500, DPR = 1, dirty = true;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      W = Math.max(260, Math.round(rect.width || 640));
      H = Math.max(240, Math.round(rect.height || 380));
      DPR = Math.min(2, G.devicePixelRatio || 1);
      if (canvas.width !== W * DPR || canvas.height !== H * DPR) {
        canvas.width = W * DPR;
        canvas.height = H * DPR;
      }
      dirty = true;
    }

    function project(x, y, z) {
      const dx = x - view.tx, dz = z - view.tz;
      const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
      const rx = dx * cy - dz * sy;
      const rz = dx * sy + dz * cy;
      const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
      const py = y * EX;
      const vy = py * cp - rz * sp;
      const vz = py * sp + rz * cp;
      const dist = 1120 / view.zoom;
      const depth = dist - vz;
      if (depth < 80) return null;
      const f = Math.min(W, H) * 1.08;
      const scale = f / depth;
      return { sx: W * 0.5 + rx * scale, sy: H * 0.54 - vy * scale, depth, scale };
    }

    // 将屏幕坐标反投影到地形表面（迭代 4 次高程收敛）
    function screenToWorld(sx, sy) {
      const f = Math.min(W, H) * 1.08;
      const dist = 1120 / view.zoom;
      const cy = Math.cos(view.yaw), syaw = Math.sin(view.yaw);
      const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
      const nx = (sx - W * 0.5) / f;
      const ny = (H * 0.54 - sy) / f;
      let yEst = 0;
      let wx = view.tx, wz = view.tz;
      for (let iter = 0; iter < 5; iter++) {
        // ny * (dist - (py*sp + rz*cp)) = py*cp - rz*sp
        const py = yEst * EX;
        const denom = sp - ny * cp;
        if (Math.abs(denom) < 0.05) break;
        const rz = (py * (cp + ny * sp) - ny * dist) / denom;
        const depth = dist - (py * sp + rz * cp);
        if (depth < 80) break;
        const rx = nx * depth;
        wx = clamp(view.tx + rx * cy + rz * syaw, -380, 380);
        wz = clamp(view.tz - rx * syaw + rz * cy, -460, 460);
        yEst = sampler.elevation(wx, wz);
      }
      return { x: wx, z: wz, h: yEst };
    }

    function draw() {
      dirty = false;
      ctx.save();
      ctx.scale(DPR, DPR);

      // 深海背景渐变
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#05121a');
      bg.addColorStop(1, '#0d2b35');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // 海面 3D 网格
      ctx.strokeStyle = 'rgba(110, 205, 224, 0.13)';
      ctx.lineWidth = 1;
      for (let g = -420; g <= 420; g += 60) {
        const a = project(-420, 0, g), b = project(420, 0, g);
        if (a && b) { ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke(); }
        const c = project(g, 0, -460), d = project(g, 0, 460);
        if (c && d) { ctx.beginPath(); ctx.moveTo(c.sx, c.sy); ctx.lineTo(d.sx, d.sy); ctx.stroke(); }
      }

      // 岸线海底底座阴影 + 浅水礁缘晕
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < ring.length; i++) {
        const p = project(ring[i][0], 0, ring[i][1]);
        if (!p) continue;
        if (!started) { ctx.moveTo(p.sx, p.sy); started = true; } else ctx.lineTo(p.sx, p.sy);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(26, 94, 102, 0.36)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 220, 230, 0.16)';   // 浅水礁缘晕
      ctx.lineWidth = 9;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(176, 242, 236, 0.92)';  // 清晰海岸线
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 按深度由远及近绘制 836 个三维高程细分格
      const projectedCells = [];
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const cp = project(c.cx, c.h, c.cz);
        if (!cp) continue;
        projectedCells.push({ c, depth: cp.depth });
      }
      projectedCells.sort((a, b) => b.depth - a.depth);

      for (let i = 0; i < projectedCells.length; i++) {
        const c = projectedCells[i].c;
        const poly = c.poly;
        if (poly.length < 3) continue;
        ctx.beginPath();
        let ok = true;
        for (let k = 0; k < poly.length; k++) {
          const vh = sampler.elevation(poly[k][0], poly[k][1]);
          const p = project(poly[k][0], vh, poly[k][1]);
          if (!p) { ok = false; break; }
          if (k === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
        }
        if (!ok) continue;
        ctx.closePath();
        ctx.fillStyle = c.col;
        ctx.fill();
        ctx.strokeStyle = 'rgba(8, 22, 18, 0.30)';
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }

      // 选中点的 60m 采集圈（贴合地形高程）
      if (selected) {
        ctx.beginPath();
        for (let a = 0; a <= 48; a++) {
          const ang = (a / 48) * Math.PI * 2;
          const rx = selected.x + Math.cos(ang) * 60;
          const rz = selected.z + Math.sin(ang) * 60;
          const p = project(rx, sampler.elevation(rx, rz) + 0.6, rz);
          if (!p) continue;
          if (a === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
        }
        ctx.strokeStyle = 'rgba(255, 224, 122, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // 连线到当前配方所需原料的最近点
        const pSel = project(selected.x, selected.elevation + 1.5, selected.z);
        for (const hs of highlightSites) {
          const pTar = project(hs.x, sampler.elevation(hs.x, hs.z) + 1.5, hs.z);
          if (pSel && pTar) {
            ctx.beginPath();
            ctx.moveTo(pSel.sx, pSel.sy);
            ctx.lineTo(pTar.sx, pTar.sy);
            ctx.strokeStyle = hs.near ? 'rgba(146, 238, 168, 0.8)' : 'rgba(255, 168, 108, 0.72)';
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
        }
      }

      // 资源斑块点位：支持按图层筛选；「全部」时复合点位微偏并列显示，避免木材/贝蟹/石块被覆盖
      const colorMap = {
        fish: '#38bdf8', shell: '#c084fc', fiber: '#86efac',
        wood: '#e8b366', stone: '#cbd5e1', other: 'rgba(210,220,210,0.45)'
      };
      const clusterOffsets = [[0, 0], [5, -3], [-5, -3], [0, 5], [6, 3.6]];
      for (let i = 0; i < markers.length; i++) {
        const m = markers[i];
        const p = project(m.x, m.h + 1.2, m.z);
        if (!p) continue;
        const showKinds = activeLayer === 'all'
          ? m.kinds
          : (m.kinds.includes(activeLayer) ? [activeLayer] : []);
        if (!showKinds.length) continue;
        for (let k = 0; k < showKinds.length; k++) {
          const kind = showKinds[k];
          const off = showKinds.length > 1 ? (clusterOffsets[k] || [0, 0]) : [0, 0];
          const rad = activeLayer !== 'all' ? 5.2 : (kind === 'fish' ? 4.2 : kind === 'other' ? 2.4 : 3.3);
          ctx.beginPath();
          ctx.arc(p.sx + off[0], p.sy + off[1], rad, 0, Math.PI * 2);
          ctx.fillStyle = colorMap[kind];
          ctx.fill();
          ctx.strokeStyle = 'rgba(6, 20, 26, 0.9)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      // 悬停预览点 + 小提示（分区、海拔）
      if (hovered) {
        const ph = project(hovered.x, hovered.h + 1, hovered.z);
        if (ph) {
          ctx.beginPath();
          ctx.arc(ph.sx, ph.sy, 6, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          const ht = (hoverInfo && hoverInfo.zoneName ? hoverInfo.zoneName + ' · ' : '') +
            '海拔 ' + (Number.isFinite(hovered.h) ? hovered.h.toFixed(1) : '0') + ' m';
          ctx.font = '11px system-ui, sans-serif';
          const tw = ctx.measureText(ht).width + 12;
          const tx = clamp(ph.sx + 10, 8, Math.max(8, W - tw - 8));
          const ty = clamp(ph.sy - 30, 8, Math.max(8, H - 24));
          roundRectPath(ctx, tx, ty, tw, 20, 5);
          ctx.fillStyle = 'rgba(8, 24, 30, 0.88)'; ctx.fill();
          ctx.fillStyle = '#eaf6f2'; ctx.fillText(ht, tx + 6, ty + 14);
        }
      }

      // 选中点的 3D 立标旗
      if (selected) {
        const baseP = project(selected.x, selected.elevation, selected.z);
        const topP = project(selected.x, selected.elevation + 22, selected.z);
        if (baseP && topP) {
          ctx.beginPath();
          ctx.arc(baseP.sx, baseP.sy, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffe07a';
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(baseP.sx, baseP.sy);
          ctx.lineTo(topP.sx, topP.sy);
          ctx.strokeStyle = '#ffe07a';
          ctx.lineWidth = 2.4;
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(topP.sx, topP.sy);
          ctx.lineTo(topP.sx + 18, topP.sy + 5);
          ctx.lineTo(topP.sx, topP.sy + 11);
          ctx.closePath();
          ctx.fillStyle = '#ff6f61';
          ctx.fill();
        }
        // 选点说明牌：在画布上直接写清“当前选点、海拔、分区”
        if (baseP) {
          const tag1 = '当前选点 · 海拔 ' + (Number.isFinite(selected.elevation) ? selected.elevation + ' m' : '—');
          const tag2 = (selected.zoneName || '') + (Number.isFinite(selected.coastDist) ? ' · 距岸 ' + selected.coastDist + ' m' : '');
          ctx.font = 'bold 12px system-ui, sans-serif';
          const w1 = ctx.measureText(tag1).width;
          ctx.font = '11px system-ui, sans-serif';
          const w2 = ctx.measureText(tag2).width;
          const bw = Math.max(w1, w2) + 16, bh = 40;
          const bx = clamp(baseP.sx + 12, 8, Math.max(8, W - bw - 8));
          const by = clamp(baseP.sy - bh - 12, 8, Math.max(8, H - bh - 8));
          roundRectPath(ctx, bx, by, bw, bh, 6);
          ctx.fillStyle = 'rgba(8, 24, 30, 0.88)'; ctx.fill();
          ctx.strokeStyle = 'rgba(255, 224, 122, 0.75)'; ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = '#ffe9a8'; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.fillText(tag1, bx + 8, by + 16);
          ctx.fillStyle = '#cfe9e4'; ctx.font = '11px system-ui, sans-serif'; ctx.fillText(tag2, bx + 8, by + 32);
        }
      }

      // AI 行动轨迹（3D 折线 + 步数节点 + 当前 AI 光柱与标签）
      if (trailPoints.length) {
        ctx.beginPath();
        let startedTrail = false;
        for (let i = 0; i < trailPoints.length; i++) {
          const tp = trailPoints[i];
          const p = project(tp.x, sampler.elevation(tp.x, tp.z) + 2.4, tp.z);
          if (!p) continue;
          if (!startedTrail) { ctx.moveTo(p.sx, p.sy); startedTrail = true; } else ctx.lineTo(p.sx, p.sy);
        }
        ctx.strokeStyle = 'rgba(5, 18, 22, 0.8)';
        ctx.lineWidth = 5.2;
        ctx.stroke();
        ctx.strokeStyle = '#ff9f43';
        ctx.lineWidth = 2.8;
        ctx.stroke();

        for (let i = 0; i < trailPoints.length; i++) {
          const tp = trailPoints[i];
          const p = project(tp.x, sampler.elevation(tp.x, tp.z) + 2.4, tp.z);
          if (!p) continue;
          const isLast = i === trailPoints.length - 1;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, isLast ? 5.5 : 3.2, 0, Math.PI * 2);
          ctx.fillStyle = isLast ? '#ff5252' : (tp.status === 'failed' ? '#ff7675' : '#ffd166');
          ctx.fill();
          ctx.strokeStyle = '#071419';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          if (isLast) {
            const topAi = project(tp.x, sampler.elevation(tp.x, tp.z) + 26, tp.z);
            if (topAi) {
              ctx.beginPath();
              ctx.moveTo(p.sx, p.sy);
              ctx.lineTo(topAi.sx, topAi.sy);
              ctx.strokeStyle = '#ff6b6b';
              ctx.lineWidth = 2;
              ctx.stroke();
              const tag = 'AI 第' + tp.step + '步：' + String(tp.label || '').slice(0, 14);
              ctx.font = 'bold 12px system-ui, sans-serif';
              const tw = ctx.measureText(tag).width + 12;
              ctx.fillStyle = 'rgba(20, 14, 18, 0.86)';
              ctx.fillRect(topAi.sx - tw / 2, topAi.sy - 20, tw, 20);
              ctx.strokeStyle = '#ff6b6b';
              ctx.lineWidth = 1;
              ctx.strokeRect(topAi.sx - tw / 2, topAi.sy - 20, tw, 20);
              ctx.fillStyle = '#fff2e8';
              ctx.fillText(tag, topAi.sx - tw / 2 + 6, topAi.sy - 6);
            }
          }
        }
      }

      // 图例（标题 + 自动换行的条目），放在左上角深色底板上
      const legend = [
        { color: '#38bdf8', text: '蓝=鱼点' },
        { color: '#c084fc', text: '紫=贝蟹' },
        { color: '#86efac', text: '绿=纤维' },
        { color: '#e8b366', text: '棕=木材' },
        { color: '#cbd5e1', text: '灰=石块' },
        { color: '#ff9f43', text: '橙线=AI 轨迹', line: true },
        { color: '#ffe07a', text: '黄虚线=60m 取材圈', dash: true },
        { color: '#ff6f61', text: '红旗=当前选点', flag: true }
      ];
      ctx.font = '12px system-ui, sans-serif';
      const padX = 12, maxW = Math.max(180, W - 24);
      const rowsL = [[]];
      let curW = 12;
      for (const item of legend) {
        const w = (item.line || item.dash ? 16 : 12) + ctx.measureText(item.text).width + padX;
        if (rowsL[rowsL.length - 1].length && curW + w > maxW) { rowsL.push([]); curW = 12; }
        rowsL[rowsL.length - 1].push({ item, w });
        curW += w;
      }
      const boxH = rowsL.length * 21 + 28;
      const boxW = Math.min(maxW, Math.max(...rowsL.map(r => r.reduce((s, x) => s + x.w, 14))));
      roundRectPath(ctx, 10, 10, boxW, boxH, 8);
      ctx.fillStyle = 'rgba(6, 18, 24, 0.86)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(140, 210, 220, 0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillStyle = '#9fe8e0';
      ctx.fillText('图例', 20, 26);
      ctx.font = '12px system-ui, sans-serif';
      rowsL.forEach((row, rIdx) => {
        let lx = 16;
        const cy = 40 + rIdx * 21;
        for (const { item } of row) {
          if (item.line || item.dash) {
            if (item.dash) ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(lx, cy); ctx.lineTo(lx + 11, cy);
            ctx.strokeStyle = item.color; ctx.lineWidth = 2.4; ctx.stroke();
            if (item.dash) ctx.setLineDash([]);
            lx += 16;
          } else if (item.flag) {
            ctx.fillStyle = item.color; ctx.fillRect(lx + 3, cy - 5, 7, 6);
            ctx.strokeStyle = item.color; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(lx + 3, cy + 1); ctx.lineTo(lx + 3, cy + 7); ctx.stroke();
            lx += 12;
          } else {
            ctx.beginPath(); ctx.arc(lx + 4, cy, 4, 0, Math.PI * 2);
            ctx.fillStyle = item.color; ctx.fill();
            lx += 12;
          }
          ctx.fillStyle = '#e6f4f0';
          ctx.fillText(item.text, lx, cy + 4);
          lx += ctx.measureText(item.text).width + padX;
        }
      });

      // 指北针：按当前视角算出“北”在屏幕上的方向；放在右下角，避开图例
      const c0 = project(view.tx, 0, view.tz);
      const cN = project(view.tx, 0, view.tz + 120);
      if (c0 && cN) {
        const nx = cN.sx - c0.sx, ny = cN.sy - c0.sy, nl = Math.hypot(nx, ny) || 1;
        const cx = W - 26, cy = H - 28;
        ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(6, 18, 24, 0.8)'; ctx.fill();
        ctx.strokeStyle = 'rgba(140, 210, 220, 0.35)'; ctx.lineWidth = 1; ctx.stroke();
        const ux = nx / nl, uy = ny / nl;
        ctx.beginPath(); ctx.moveTo(cx - ux * 8, cy - uy * 8); ctx.lineTo(cx + ux * 8, cy + uy * 8);
        ctx.strokeStyle = '#ffe07a'; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(cx + ux * 8, cy + uy * 8, 2.6, 0, Math.PI * 2); ctx.fillStyle = '#ffe07a'; ctx.fill();
        ctx.font = 'bold 10px system-ui, sans-serif'; ctx.fillStyle = '#ffe07a';
        ctx.fillText('N', cx - ux * 13 - 3, cy - uy * 13 + 3);
      }

      // 比例尺（近似）：取画面中心地面 100 m（太宽时改 50 m）的投影长度
      const s0 = project(view.tx, 0, view.tz);
      let scaleLabel = '约 100 m';
      let s1 = project(view.tx + 100, 0, view.tz);
      let scaleLen = s0 && s1 ? Math.hypot(s1.sx - s0.sx, s1.sy - s0.sy) : 0;
      if (!(scaleLen > 0) || scaleLen > W * 0.45) {
        scaleLabel = '约 50 m';
        s1 = project(view.tx + 50, 0, view.tz);
        scaleLen = s0 && s1 ? Math.hypot(s1.sx - s0.sx, s1.sy - s0.sy) : 0;
      }
      if (scaleLen >= 12) {
        const x0 = 14, y0 = H - 16;
        ctx.strokeStyle = 'rgba(230, 244, 240, 0.9)'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, y0); ctx.lineTo(x0 + scaleLen, y0);
        ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0 + 4);
        ctx.moveTo(x0 + scaleLen, y0 - 4); ctx.lineTo(x0 + scaleLen, y0 + 4);
        ctx.stroke();
        ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#d6ece8';
        ctx.fillText(scaleLabel, x0 + scaleLen + 6, y0 + 4);
      }
      ctx.restore();
    }

    function requestDraw() {
      if (!dirty) { dirty = true; G.requestAnimationFrame(draw); }
    }

    // 交互：左键拖拽旋转、Shift/右键拖拽平移、滚轮缩放、单击选点
    let dragging = false, moved = false, panMode = false, lastX = 0, lastY = 0;
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      dragging = true; moved = false;
      panMode = e.button === 2 || e.shiftKey;
      lastX = e.clientX; lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      if (!dragging) {
        hovered = screenToWorld(sx, sy);
        hoverInfo = hovered ? sampler.inspect(hovered.x, hovered.z) : null;
        requestDraw();
        return;
      }
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      if (Math.hypot(dx, dy) > 3) moved = true;
      lastX = e.clientX; lastY = e.clientY;
      if (panMode) {
        const s = 1.15 / view.zoom;
        const cy = Math.cos(view.yaw), syaw = Math.sin(view.yaw);
        view.tx = clamp(view.tx - (dx * cy - dy * syaw) * s, -340, 340);
        view.tz = clamp(view.tz + (dx * syaw + dy * cy) * s, -420, 420);
      } else {
        view.yaw -= dx * 0.008;
        view.pitch = clamp(view.pitch - dy * 0.007, 0.22, 1.48);
      }
      requestDraw();
    });
    canvas.addEventListener('pointerup', e => {
      if (dragging && !moved && e.button === 0) {
        const rect = canvas.getBoundingClientRect();
        const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        selected = sampler.inspect(w.x, w.z);
        if (typeof options.onSelect === 'function') options.onSelect(selected);
        requestDraw();
      }
      dragging = false;
    });
    canvas.addEventListener('pointerleave', () => { dragging = false; hovered = null; hoverInfo = null; requestDraw(); });
    canvas.addEventListener('pointercancel', () => { dragging = false; hovered = null; hoverInfo = null; requestDraw(); });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      view.zoom = clamp(view.zoom * (e.deltaY > 0 ? 0.9 : 1.11), 0.6, 4.5);
      requestDraw();
    }, { passive: false });

    // 键盘操作（画布聚焦时）：方向键旋转、Shift+方向键平移、＋/－缩放、0 重置视角
    function panKeys(dx, dy) {
      const s = 1.15 / view.zoom;
      const cy = Math.cos(view.yaw), syaw = Math.sin(view.yaw);
      view.tx = clamp(view.tx - (dx * cy - dy * syaw) * s, -340, 340);
      view.tz = clamp(view.tz + (dx * syaw + dy * cy) * s, -420, 420);
    }
    canvas.addEventListener('keydown', e => {
      const step = e.shiftKey ? 40 : 18;
      let handled = true;
      if (e.key === 'ArrowLeft') { if (e.shiftKey) panKeys(step, 0); else view.yaw -= step * 0.008; }
      else if (e.key === 'ArrowRight') { if (e.shiftKey) panKeys(-step, 0); else view.yaw += step * 0.008; }
      else if (e.key === 'ArrowUp') { if (e.shiftKey) panKeys(0, step); else view.pitch = clamp(view.pitch - step * 0.007, 0.22, 1.48); }
      else if (e.key === 'ArrowDown') { if (e.shiftKey) panKeys(0, -step); else view.pitch = clamp(view.pitch + step * 0.007, 0.22, 1.48); }
      else if (e.key === '+' || e.key === '=') view.zoom = clamp(view.zoom * 1.11, 0.6, 4.5);
      else if (e.key === '-' || e.key === '_') view.zoom = clamp(view.zoom * 0.9, 0.6, 4.5);
      else if (e.key === '0') { Object.assign(view, DEFAULT_VIEW); }
      else handled = false;
      if (handled) { e.preventDefault(); requestDraw(); }
    });

    G.addEventListener('resize', () => { resize(); draw(); });
    if (typeof G.ResizeObserver === 'function') {
      new G.ResizeObserver(() => { resize(); draw(); }).observe(canvas);
    }
    resize();
    draw();
    if (typeof options.onSelect === 'function') options.onSelect(selected);

    return {
      getSelected: () => selected,
      selectPoint(x, z) {
        selected = sampler.inspect(x, z);
        view.tx = clamp(selected.x * 0.6, -300, 300);
        view.tz = clamp(selected.z * 0.6, -360, 360);
        if (typeof options.onSelect === 'function') options.onSelect(selected);
        requestDraw();
        return selected;
      },
      focusFish() {
        const fishList = markers.filter(m => m.kinds.includes('fish'));
        if (!fishList.length) return selected;
        const idx = (fishList.findIndex(m => Math.hypot(m.x - selected.x, m.z - selected.z) < 5) + 1) % fishList.length;
        const m = fishList[idx];
        return this.selectPoint(m.x, m.z);
      },
      setLayer(layer) { activeLayer = layer || 'all'; requestDraw(); },
      getCounts() {
        return {
          all: markers.length,
          fish: markers.filter(m => m.kinds.includes('fish')).length,
          shell: markers.filter(m => m.kinds.includes('shell')).length,
          fiber: markers.filter(m => m.kinds.includes('fiber')).length,
          wood: markers.filter(m => m.kinds.includes('wood')).length,
          stone: markers.filter(m => m.kinds.includes('stone')).length
        };
      },
      setPitch(p) { view.pitch = clamp(p, 0.22, 1.48); requestDraw(); },
      resetView() { Object.assign(view, DEFAULT_VIEW); requestDraw(); },
      setHighlights(list) { highlightSites = list || []; requestDraw(); },
      setTrail(points) { trailPoints = Array.isArray(points) ? points : []; requestDraw(); },
      clearTrail() { trailPoints = []; requestDraw(); },
      checkRecipeMaterials: inputs => sampler.checkRecipeMaterials(selected, inputs),
      runComparison: config => runComparison(sampler, selected, config)
    };
  }

  const api = { mount, createSampler, runComparison, ACTION_META, MATERIAL_TO_POOL };
  G.OloruaIsland3D = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
