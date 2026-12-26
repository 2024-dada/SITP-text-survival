/* 多人共享世界引擎：一座岛、一个世界时钟、一份资源库存，多个求生者。
   - 每人有自己的身体、物品、记忆；只收到“站在那里能感知到”的文字。
   - 决策（规则策略或 AI）只给出标准动作；成功与否、耗时、消耗全部由本文件按规则和种子计算。
   - 世界状态是纯 JSON，可存档、导出、在任意时刻恢复，相同种子+相同决策 → 相同结果。 */
(function (G) {
  'use strict';
  const M = G.IslandModel, D = M.D, R = G.SimRules, Body = G.SimBody;
  const A = k => R.ACTION[k].value;
  const SR = G.SimResult;   // 统一结果记录（sim/result.js，先于本文件载入）
  const STEP = 0.25; // 世界子步：15 分钟（与岛屿模型一致）
  const VERSION = 'multi-sim-1';
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const round1 = x => Math.round(x * 10) / 10;
  const round2 = x => Math.round(x * 100) / 100;   // v7.9.1：身上材料与采到的量显示到 0.01，避免 0.98kg 显示成 1kg、蒸馏却报缺柴
  const q4 = h => Math.max(STEP, Math.ceil(h * 4 - 1e-9) / 4);
  const NOTE_PERCEPT_ONE = 400, NOTE_PERCEPT_ALL = 1600;
  function notesForPercept(notes) {
    const picked = [];
    let used = 0, omitted = 0;
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      let text = String(n.text || '');
      if (text.length > NOTE_PERCEPT_ONE) text = text.slice(0, NOTE_PERCEPT_ONE) + '……';
      const line = `（第${n.day}天）${text}`;
      if (picked.length && used + line.length > NOTE_PERCEPT_ALL) { omitted = i + 1; break; }
      picked.push(line);
      used += line.length;
    }
    picked.reverse();
    if (omitted) picked.unshift(`（另有 ${omitted} 条较早笔记已完整保存，这里只展示最近摘要）`);
    return picked;
  }

  /* 相对方位：角色没有罗盘，统一以“面前”为参照（与六向观测文字一致：面前=北卡）。 */
  const DIRS = [
    ['前', 0, 1], ['右前', Math.SQRT1_2, Math.SQRT1_2], ['右', 1, 0], ['右后', Math.SQRT1_2, -Math.SQRT1_2],
    ['后', 0, -1], ['左后', -Math.SQRT1_2, -Math.SQRT1_2], ['左', -1, 0], ['左前', -Math.SQRT1_2, Math.SQRT1_2]
  ];
  const DIR_ALIASES = { 北: '前', 东北: '右前', 东: '右', 东南: '右后', 南: '后', 西南: '左后', 西: '左', 西北: '左前', 前方: '前', 正前: '前', 后方: '后', 身后: '后', 左侧: '左', 右侧: '右', 左前方: '左前', 右前方: '右前', 左后方: '左后', 右后方: '右后' };
  function dirVec(name) { name = DIR_ALIASES[name] || name; const d = DIRS.find(x => x[0] === name); return d ? [d[1], d[2]] : null; }
  function relDir(from, to) {
    const dx = to[0] - from[0], dy = to[1] - from[1];
    if (Math.hypot(dx, dy) < 3) return '脚边';
    const ang = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360; // 0=前，顺时针
    return DIRS[Math.round(ang / 45) % 8][0] + '方';
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  /* 2.2：离自己最近的岸线点（规则机器人去海边蒸馏用），返回 {dir, d}，与“看见的东西”同样格式。 */
  function nearestShore(p) {
    let best = null, bd = Infinity;
    for (let i = 0; i < D.ring.length; i++) {
      const a = D.ring[i], b = D.ring[(i + 1) % D.ring.length], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))), q = [a[0] + t * dx, a[1] + t * dy], d = dist(p, q);
      if (d < bd) { bd = d; best = q; }
    }
    // 往岸线方向走到离岸约 10 米处（走到海里会被挡下）
    const k = bd > 10 ? (bd - 10) / bd : 0, tgt = [p[0] + (best[0] - p[0]) * k, p[1] + (best[1] - p[1]) * k];
    return { dir: relDir(p, tgt), d: Math.max(0, Math.round(bd - 10)) };
  }

  const RES_NAMES = { 细枝: 'R01', 枯枝: 'R01', 宽叶: 'R02', 树皮: 'R02', 椰果: 'R03', 椰子: 'R03', 枯木: 'R01', 木头: 'R01', 木材: 'R01', 纤维: 'R02', 草叶纤维: 'R02', 草: 'R02', 鱼: 'R05', 生鱼: 'R05', 贝: 'R06', 贝类: 'R06', 甲壳类: 'R07', 蟹: 'R07', 螃蟹: 'R07', 小型甲壳类: 'R07', 石块: 'R09', 石头: 'R09', 空壳碎屑: 'R10', 碎屑: 'R10', 空壳: 'R10',
    蜗牛: 'R11', 甲虫幼虫: 'R12', 幼虫: 'R12', 虫子: 'R12', 朽木里的虫: 'R12', 陆蟹: 'R13', 寄居蟹: 'R13', 白蚁: 'R14', 石龙子: 'R15', 壁虎: 'R15', 蜥蜴: 'R15', 鸟蛋: 'R16', 蛋: 'R16',
    露兜树叶: 'R17', 露兜叶: 'R17', 野生块茎: 'R18', 块茎: 'R18', 野薯: 'R18', 野芋: 'R18', 野生热带果: 'R19', 野果: 'R19', 热带果: 'R19', 野木瓜: 'R19', 天然藤蔓: 'R20', 藤蔓: 'R20', 藤条: 'R20', 树胶树脂: 'R21', 树脂: 'R21', 树胶: 'R21', 沿岸海草: 'R22', 海草: 'R22', 海藻: 'R22', 完整大贝壳: 'R23', 大贝壳: 'R23', 黏土: 'R24', 粘土: 'R24', 陶土: 'R24' };
  const ITEM_NAMES = Object.fromEntries(Object.entries(R.ITEMS).flatMap(([k, v]) => [[v.name, k], [k, k]]));
  Object.assign(ITEM_NAMES, { 椰子: 'coconut', 鱼: 'raw_fish', 贝: 'shellfish', 蟹: 'crab', 螃蟹: 'crab', 甲壳类: 'crab', 木头: 'wood', 纤维: 'fiber', 石头: 'stone',
    幼虫: 'grub', 虫子: 'grub', 寄居蟹: 'land_crab', 壁虎: 'lizard', 蜥蜴: 'lizard', 蛋: 'bird_egg',
    露兜叶: 'pandanus_leaf', 块茎: 'wild_tuber', 野薯: 'wild_tuber', 野芋: 'wild_tuber', 野果: 'wild_fruit', 热带果: 'wild_fruit', 野木瓜: 'wild_fruit', 藤蔓: 'vine', 藤条: 'vine', 树脂: 'resin', 树胶: 'resin', 海草: 'seaweed', 海藻: 'seaweed', 大贝壳: 'large_shell', 粘土: 'clay', 陶土: 'clay' });
  const siteById = new Map(D.sites.map(s => [s.id, s]));
  Object.assign(ITEM_NAMES, { 嫩椰果: 'coconut', 嫩椰: 'coconut', 嫩椰子: 'coconut', 老椰果: 'coconut', 老椰: 'coconut', 老椰子: 'coconut', 成熟椰果: 'coconut' });
  /* v5.7：椰果分嫩椰（水多肉少）和老椰（水少肉多）。每个椰果地点的嫩椰比例按种子抽取；
     身上的椰果总数在 inventory.coconut，其中嫩椰个数记在 s.coconut_young。 */
  const PX = (world, k, d) => (world.params && world.params[k] != null ? world.params[k] : d);   // v5.9 按局覆盖参数（默认无覆盖）
  function youngFrac(world, siteId) { const [a, b] = PX(world, 'young_frac', A('coconut_young_frac')); return a + (b - a) * M.rnd(world.seed, 'coconut-young:' + siteId); }
  function maturityWords(f) { return f >= 0.6 ? '这一片多是嫩椰，水多肉少' : f <= 0.4 ? '这一片多是老椰，水少肉多' : '嫩椰老椰都有'; }
  function youngOf(s) { return Math.min(s.coconut_young || 0, Math.floor((s.inventory.coconut || 0) + 1e-9)); }

  function rng(world, key) { return M.rnd(world.seed, key); }
  /* 2.1：按种子抽一个 1 ± frac 的均匀波动系数（同一种子、同一键结果相同）。 */
  function vary(world, key, frac) { return 1 + frac * (2 * rng(world, key) - 1); }
  function weatherAt(world, p, h = world.island.hour) { return M.weather(h, world.seed, p); }
  function sheltered(p) { const z = M.zone(p); return !!z && z.biome === 'woodland'; }
  function dayIndex(hour) { return Math.floor((hour + 9) / 24); }
  function clockWords(hour) {
    const hh = ((hour + 9) % 24 + 24) % 24;
    return hh < 5 ? '深夜' : hh < 7 ? '黎明前后' : hh < 10 ? '上午' : hh < 14 ? '中午前后' : hh < 17 ? '下午' : hh < 19 ? '傍晚' : '夜里';
  }

  /* ---------- 创建 ---------- */
  function create(config) {
    const seed = Number.isInteger(config.seed) ? config.seed : 42;
    if (!M.usesBoundary() || !G.WeatherBoundary || !G.WEATHER_LOOKUP) throw Error('2.5 天气资料未加载完整，请刷新重试');
    const island = M.create(seed);
    // 12-20：把“最后一个人类”情景传给 create 时，一并还原地表明料（ground-v1），供训练数据重放使用
    if (config.scenario === 'last-human-v1' && M.spreadMaterials) M.spreadMaterials(island);
    const start = config.start || [D.sites[0].east_m, D.sites[0].north_m];
    const survivors = (config.survivors || []).map((c, i) => {
      const off = [((i % 3) - 1) * 3, -Math.floor(i / 3) * 3];
      const pos = c.pos ? c.pos.slice() : [start[0] + off[0], start[1] + off[1]];
      if (!M.inside(pos)) throw Error('起点不在岛上：' + (c.name || i));
      return {
        id: 'S' + (i + 1), name: c.name || ('求生者' + (i + 1)), strategy: c.strategy || 'forager', persona: c.persona || '', ai: !!c.ai,
        lessons: c.ai && c.lessons ? String(c.lessons).slice(0, 1200) : '',
        // 生存日记页：读完性格特长后自己写的角色设定、研究者的规则、研究者审过的反思记忆（都可为空，空时提示词与以前一字不差）
        role: c.ai && c.role ? String(c.role) : '', rules: c.ai && c.rules ? String(c.rules) : '', recall: c.ai && c.recall ? String(c.recall) : '',
        pos, start: pos.slice(), body: Body.create(), inventory: {},
        ...(c.characterProfile ? { characterProfile: JSON.parse(JSON.stringify(c.characterProfile)) } : {}),
        memory: { events: [], places: [{ name: '醒来的地方', pos: pos.slice() }], heard: [], notes: [] },
        current: null, busy_until: 0, decisions: 0,
        stats: { distance_m: 0, actions: 0, failed: 0, harvested: {}, eaten_kcal: 0, drunk_L: 0, falls: 0 },
        daily: { day: 0, counts: {} }
      };
    });
    if (!survivors.length) throw Error('至少需要一名求生者');
    if (new Set(survivors.map(s => s.name)).size !== survivors.length) throw Error('求生者名字不能重复');
    for (const s of survivors) {
      if (!s.characterProfile) continue;
      Body.applyCharacter(s.body, s.characterProfile);
    }
    const world = {
      version: VERSION, rules_version: R.version, seed, island, survivors,
      weather_start: G.WeatherBoundary.startIndex(seed), weather_source: G.WeatherBoundary.source,
      config: { maxHours: config.maxHours || 24 * 14, label: config.label || '', ...(config.scenario ? { scenario: config.scenario } : {}) },
      decisions: [], timeline: [], log: [], results: [], finished: false
    };
    if (config.params) world.params = JSON.parse(JSON.stringify(config.params));
    for (const s of survivors) learnPlaces(world, s);
    snapshot(world);
    return world;
  }

  /* 研究者对求生者说话（岛外的声音）：下一次感知时出现在【听到】里，并记进世界日志与 instructions。
     to 为求生者名字；不填则对所有活着的人。 */
  function instruct(world, to, text) {
    const t = String(text || '').trim().slice(0, 300);
    if (!t) throw Error('研究者的话不能为空');
    const targets = world.survivors.filter(s => s.body.alive && (!to || s.name === to));
    if (!targets.length) throw Error('没有找到这个求生者（或已死亡）');
    for (const s of targets) s.memory.heard.push({ from: '研究者（岛外传来的声音）', text: t });
    if (!world.instructions) world.instructions = [];
    world.instructions.push({ hour: world.island.hour, to: to || '全体', text: t });
    addLog(world, null, `研究者对${to || '全体'}说：“${t}”`);
    return targets.length;
  }

  function addLog(world, s, text) {
    const e = { hour: world.island.hour, sid: s ? s.id : null, text };
    world.log.push(e);
    if (s) { s.memory.events.push({ hour: e.hour, text }); if (s.memory.events.length > 200) s.memory.events.shift(); }
  }

  /* 记住走到过的资源点/水源（只在亲自到过附近时学到）。
     每次走到记得的地点附近，都按“现在亲眼看到的”更新标签：采光了的资源会标成“已采光”，
     不再一直显示当初的“椰果地带”误导自己（v5.3 修：AI 反复回到被采空的“椰果地带”找不到椰果）。 */
  // 模拟判据：内陆、坡度适中。旧存档没有建造坐标时才使用原设施位置。
  function suitable(world, pos) {
    return M.inside(pos) && M.edgeDist(pos) >= 5 && M.localFields(world.island,pos).slope <= .35;
  }
  function collectorPos(I) {
    if (!I.collector) return null;
    const legacy = siteById.get('01');
    return I.collectorPos || [legacy.east_m,legacy.north_m];
  }
  function atCollector(world, pos) {
    const q = collectorPos(world.island);
    return !!q && dist(q,pos) <= 10;
  }
  function placeLabel(world, site) {
    if (site.id === '08') return '岩池';
    // v7.2 修（框架 RSI-01）：集雨器建成后，营地标签写明“有集雨器”和上次亲眼看到时里面有没有水；
    // 只在走到营地附近时更新（learnPlaces 只在附近调用），离开后不显示远处的实时水量。
    if (site.id === '01') {
      if (!world.island.collector) return null;
      const h = world.island.hour;
      return `有集雨器的地方（第${dayIndex(h) - dayIndex(0) + 1}天${clockWords(h)}来看时${world.island.water.W02 > 0.01 ? '里面有水' : '是空的'}）`;
    }
    const st = world.island.sites.find(x => x.id === site.id);
    const pools = st.pools.filter(a => R.HARVEST[a.resource]);
    const have = pools.filter(a => available(world,a) > 1e-9).map(a => R.HARVEST[a.resource].label);
    const gone = pools.filter(a => available(world,a) <= 1e-9).map(a => R.HARVEST[a.resource].label);
    if (!have.length && !gone.length) return null;
    const day = dayIndex(world.island.hour) - dayIndex(0) + 1;
    return (have.length ? have.join('、') + '地带' : '空地') + (gone.length ? `（第${day}天来看时${gone.join('、')}已采光）` : '');
  }
  function learnPlaces(world, s, far) {
    // 侦察（far>0）时从近到远看，最多新记住 6 个地点，免得把记忆塞满
    const list = far ? D.sites.slice().sort((a, b) => dist([a.east_m, a.north_m], s.pos) - dist([b.east_m, b.north_m], s.pos)) : D.sites;
    let added = 0;
    for (const site of list) {
      const q = site.id === '01' ? collectorPos(world.island) : [site.east_m, site.north_m];
      if (!q || dist(q, s.pos) > (site.id === '01' ? 10 : (site.radius_m || 24) + 5 + (far || 0))) continue;
      if (far && added >= 6 && !s.memory.places.find(p => p.site === site.id)) continue;
      if (far && !s.memory.places.find(p => p.site === site.id)) added++;
      const label = placeLabel(world, site);
      if (!label) continue;
      const known = s.memory.places.find(p => p.site === site.id);
      if (known) { known.name = known.name.replace(/：.*$/, '：' + label); continue; }
      const n = s.memory.places.length;
      s.memory.places.push({ name: `地点${n}：${label}`, site: site.id, pos: q });
      if (s.memory.places.length > 40) s.memory.places.splice(1, 1);
    }
  }

  /* ---------- 感知 ---------- */
  function visiblePeople(world, s) {
    const w = weatherAt(world, s.pos);
    const range = w.daylight ? (w.rain > 5 ? 40 : A('see_person_day_m')) : A('see_person_night_m');
    return world.survivors.filter(o => o !== s && dist(o.pos, s.pos) <= range)
      .map(o => ({ name: o.name, dir: relDir(s.pos, o.pos), d: Math.round(dist(o.pos, s.pos) / 5) * 5, alive: o.body.alive, doing: o.current ? o.current.verb : '站着' }));
  }

  /* 观察文字里，侧面和身后那几段的“正前方/右前方/左前方”是相对那个视线方向说的，
     小模型常误以为是自己的前方。这里换成相对自己身体的方向（与动作的方向词一致）。 */
  const SECTOR_DIRS = { 右侧: { 正前方: '右方', 右前方: '右后方', 左前方: '右前方' }, 身后: { 正前方: '正后方', 右前方: '左后方', 左前方: '右后方' }, 左侧: { 正前方: '左方', 右前方: '左前方', 左前方: '左后方' } };
  function bodyRelative(text) {
    if (!text) return text;
    let sector = '';
    return text.split('\n').map(line => {
      const m = line.match(/^(面前|右侧|身后|左侧|上方|脚下)：/);
      if (m) sector = m[1];
      const map = SECTOR_DIRS[sector];
      return map ? line.replace(/正前方|右前方|左前方/g, w => map[w]) : line;
    }).join('\n');
  }
  const shoreLabelSet = new Set(Object.values(R.HARVEST).filter(r => r.shore).map(r => r.label));
  const shoreNowEarly = w => !w.daylight || w.tide > 0;
  /* v5.6.1：原地打转检测。过去 2 小时做了至少 6 个决定，没有任何收获（采到、吃、喝、搭好），
     而且离 2 小时前的位置不到 60 米——求生者自己会意识到在白费力气。 */
  function stuckInfo(world, s) {
    const h = world.island.hour, from = h - 2;
    if (from < 0) return null;
    const ds = world.decisions.filter(d => d.sid === s.id && d.hour > from - 1e-9);
    if (ds.length < 6) return null;
    if (s.memory.events.some(e => e.hour > from - 1e-9 && /采到|吃了|喝了|喝到|搭好/.test(e.text))) return null;
    if (ds.some(d => ['rest', 'sleep'].includes(d.action && d.action.type))) return null;
    let then = null;
    for (const t of world.timeline) if (t.sid === s.id && t.hour <= from + 1e-9) then = t;
    if (!then) return null;
    const net = Math.round(dist([then.e, then.n], s.pos) / 5) * 5;
    if (net >= 60) return null;
    const cnt = {};
    for (const d of ds) { const k = { move: '走动', goto: '前往', approach: '走近别人', forage: '采集', build_collector: '搭集雨器', distill: '蒸馏海水', improvise: '自由行动', say: '说话', give: '递东西', drink: '喝水', eat: '吃东西' }[d.action && d.action.type] || '其他'; cnt[k] = (cnt[k] || 0) + 1; }
    return { n: ds.length, net, what: Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}${v}次`).join('、') };
  }
  /* ---------- 2.4.0：猎奇小食物的采集条件、被卡住的山羊、柴的干湿 ---------- */
  const HARD_TOOLS = ['石刀', '石锤', '手斧', '骨刀', '挖掘棒', '尖头挖掘棒', '撬棍', '木铲', '石铲', '石凿', '贝壳斧'];
  function hasHardTool(s) { return (s.inventory.stone || 0) > 1e-9 || HARD_TOOLS.some(k => ((s.crafted || {})[k] || 0) > 0); }
  function siteWet(world, id) { const x = world.island.sites.find(y => y.id === id); return x && Number.isFinite(x.wet) ? x.wet : 0; }
  /* 返回不能采的原因（null=可以）。site 为选中的地点 id；opts.tooled=自由行动的基里已经带了工具。
     返回 { code, key, text }：code/key 是统一结果记录里的失败类别，text 是给角色看的说明。 */
  function harvestGate(world, s, rid, w, site, opts) {
    const rule = R.HARVEST[rid];
    if (rule.when === 'wet_or_night' && w.daylight && !(w.rain > 0) && siteWet(world, site) < 0.5) return { code: 'condition', key: 'weather', text: `白天太干，${rule.label}都缩在落叶和石缝底下找不到；下过雨或天黑以后再来` };
    if (rule.when === 'night' && w.daylight) return { code: 'condition', key: 'night', text: `${rule.label}白天躲在洞里，天黑以后才出来` };
    if (rule.when === 'sun' && (!w.daylight || w.rain > 0)) return { code: 'condition', key: 'sun', text: `${rule.label}只在白天出太阳时出来晒，现在看不到` };
    if (rule.when === 'day' && !w.daylight) return { code: 'condition', key: 'night', text: rid === 'R16' ? '天黑了，看不清高处的鸟窝' : `天黑了，看不清${rule.label}` };
    if (rule.tool && !(opts && opts.tooled) && !hasHardTool(s)) {
      const actDesc = rid === 'R12' ? '砸开朽木掏虫' : rid === 'R14' ? '挖开蚁巢' : rid === 'R21' ? '刮取树胶树脂' : '挖掘' + rule.label;
      return { code: 'tool', key: 'hard_tool', text: `徒手弄不开，要有石块或硬工具（石刀、挖掘棒等）才能${actDesc}` };
    }
    if (rule.cost) for (const [cr, kg] of Object.entries(rule.cost)) {
      const x = siteAt(world.island, site), pool = x && x.pools.find(a => a.resource === cr);
      if (!pool || pool.amount < kg - 1e-9) return { code: 'resource', key: 'depleted', text: '这一片的朽木已经被砸光了' };
    }
    return null;
  }
  function oddHint(k, w, here, world) {
    const T = { 蜗牛: '蜗牛（白天干的时候缩着，下过雨或天黑才出来）', 甲虫幼虫: '甲虫幼虫（朽烂的倒木里也许有，要石块或硬工具砸开）', 陆蟹: '陆蟹（沙上有蟹洞和爪迹，夜里才出来）',
      白蚁: '白蚁（倒木上有泥道，要工具挖开）', 石龙子: '石龙子（晒太阳的石头上偶尔一闪，很难抓）', 鸟蛋: '鸟蛋（高处枝杈间有鸟窝，白天爬上去找）' };
    return T[k] || k;
  }
  function woodWords(x) { return x > A('wood_wet_burn_max') ? '湿的，点不着火，要先晒干或烤干' : x > 0.2 ? '有点潮' : '干的'; }
  /* 柴的干湿：每 15 分钟按所在地天气更新（雨里没遮挡变湿，晴天、火边变干）。 */
  function woodWeather(world, s, w) {
    if (!((s.inventory.wood || 0) > 1e-9)) { delete s.wood_wet; return; }
    let x = s.wood_wet || 0;
    const roof = sheltered(s.pos) || !!(world.structures && G.SimReferee && G.SimReferee.shelterNear(world, s.pos));
    if (w.rain > 0 && !roof) x += A('wood_wet_rain_h') * STEP;
    else x -= (G.SimReferee && G.SimReferee.fireNear(world, s.pos) ? A('wood_dry_fire_h') : w.daylight && !(w.rain > 0) && !sheltered(s.pos) ? A('wood_dry_sun_h') : A('wood_dry_h')) * STEP;
    x = Math.min(1, Math.max(0, x));
    if (x > 1e-6) s.wood_wet = +x.toFixed(4); else delete s.wood_wet;
  }
  /* 被卡住的山羊：每天按成年羊数掷一次；卡在山羊活动区附近的树林灌丛里，到时间没人来就挣脱。它是 data.js 山羊种群里的一只，宰了才从种群里扣。 */
  function goatTick(world) {
    const I = world.island, h = I.hour, day = dayIndex(h), g = world.goat_trap;
    if (g && g.end <= h + 1e-9) { M.event(I, `被卡住的山羊（${g.id}）自己挣脱跑了`); world.goat_trap = null; }
    else if (g && !g.on && g.start <= h + 1e-9) { g.on = true; M.event(I, `一只成年山羊的角卡在树根藤蔓里（${g.id}，位置 ${Math.round(g.pos[0])}/${Math.round(g.pos[1])}）`); }
    if (world.goat_day === day) return;
    world.goat_day = day;
    if (world.goat_trap) return;
    const site = I.sites.find(x => x.id === '09'), pool = site && site.pools.find(a => a.resource === 'R04');
    const n = pool ? Math.floor(pool.amount + 1e-9) : 0;
    if (n < 1 || rng(world, `goat-trap:${day}`) >= 1 - Math.pow(1 - A('goat_trap_p_adult_day'), n)) return;
    const c = siteById.get('09'), [h0, h1] = A('goat_trap_hours');
    let pos = null;
    for (let k = 0; k < 30 && !pos; k++) {
      const a = 2 * Math.PI * rng(world, `goat-trap-a:${day}:${k}`), r = A('goat_trap_radius_m') * Math.sqrt(rng(world, `goat-trap-r:${day}:${k}`));
      const p = [c.east_m + r * Math.cos(a), c.north_m + r * Math.sin(a)], z = M.inside(p) && M.zone(p);
      if (z && z.biome !== 'shore' && M.edgeDist(p) > 15) pos = [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
    }
    if (!pos) return;
    const start = Math.max(h, day * 24 - 9 + 7 + Math.floor(rng(world, `goat-trap-h:${day}`) * 44) / 4);   // 当天 07:00–18:00 之间卡住
    world.goat_trap = { id: 'goat-d' + day, pos, start, end: start + h0 + (h1 - h0) * rng(world, `goat-trap-len:${day}`), on: false };
  }
  function trappedGoat(world) { const g = world.goat_trap; return g && g.on && g.start <= world.island.hour + 1e-9 && g.end > world.island.hour + 1e-9 ? g : null; }
  function goatSense(world, s, w) {
    const g = trappedGoat(world); if (!g || !s.body.alive) return null;
    const d = dist(g.pos, s.pos), dir = relDir(s.pos, g.pos), dd = Math.max(1, Math.round(d));
    const hear = A('goat_hear_m') * (w.rain > 0 ? 0.5 : 1), see = w.daylight ? (w.rain > 5 ? 20 : A('goat_see_day_m')) : A('goat_see_night_m');
    if (d <= see && d <= A('goat_close_m')) return { text: `【附近动静】${dir}约${dd}米，一只成年山羊的角缠在树根和藤蔓里卡住了，正拼命挣扎、咩咩直叫。看个头有四五十公斤。它暂时挣不脱，但说不准什么时候就挣开跑了。`, fact: { d, dir, seen: true, close: true } };
    if (d <= see) return { text: `【附近动静】${dir}约${Math.round(d / 5) * 5}米，树根底下卡着一截灰褐色的东西，像一段浮木，时不时动一下${d <= hear ? '，那边断续传来咩咩的叫声' : ''}。`, fact: { d, dir, seen: true, close: false } };
    if (d <= hear) return { text: `【附近动静】${dir}断续传来咩咩的叫声，一直在同一个地方，离得不算远（看不见是什么）。`, fact: { d, dir, seen: false, close: false } };
    return null;
  }

  /* opts.consume=false：只读（界面显示用）；默认把【听到】取走清空（决策时用）。 */
  function perceive(world, s, opts) {
    const obs = M.observe(world.island, s.pos);
    const w = weatherAt(world, s.pos);
    const day = dayIndex(world.island.hour) - dayIndex(0) + 1;
    const people = visiblePeople(world, s);
    const seen = [];
    if (obs.facts) for (const d of obs.facts.directions) for (const id of d.targets) {
      const site = siteById.get(id), q = [site.east_m, site.north_m];
      const st = world.island.sites.find(x => x.id === id);
      const kinds = st.pools.filter(a => R.HARVEST[a.resource] && available(world,a) > 0).map(a => a.resource);
      seen.push({ dir: relDir(s.pos, q), d: Math.round(dist(q, s.pos)), kinds, water: id === '08' ? world.island.water.W01 > 0.2 : false, camp: id === '01' });
    }
    const here = D.sites.filter(site => dist([site.east_m, site.north_m], s.pos) <= (site.radius_m || 24) + 5);
    const hereKinds = [...new Set(here.flatMap(site => (world.island.sites.find(x => x.id === site.id).pools || []).filter(a => R.HARVEST[a.resource] && available(world, a) > 1e-9).map(a => R.HARVEST[a.resource].label)))];
    const ground = world.island.scatter?.[M.cellId(s.pos)];
    if (ground) for (const pool of ground.pools) {
      const label = R.HARVEST[pool.resource].label;
      if (pool.amount > 1e-9 && !hereKinds.includes(label)) hereKinds.push(label);
    }
    const nearPool = here.some(x => x.id === '08'), nearCamp = world.island.collector ? atCollector(world,s.pos) : suitable(world,s.pos);
    const shoreD = M.edgeDist(s.pos), nearShore = shoreD <= A('distill_shore_m');
    // v5.6.1：人已经在某个地点的范围里（与【脚边可动手】同一个范围）就说“就在这一带”，免得小模型对着 5 米外的中心点来回挪。
    const places = s.memory.places.map(p => { const st = p.site && siteById.get(p.site); return { name: p.name, dir: relDir(s.pos, p.pos), d: Math.round(dist(p.pos, s.pos) / 5) * 5, inside: p.site === '01' ? atCollector(world,s.pos) : !!st && dist(p.pos, s.pos) <= (st.radius_m || 24) + 5 }; });
    const stuck = stuckInfo(world, s);
    const FAIL_RE = /失败|没成|已被采光|已经被采光|采光了|做不到|采不了|点不着|没找到/;
    const evs = s.memory.events, failText = evs.length ? evs[evs.length - 1].text : '';
    const lastFailed = FAIL_RE.test(failText);
    let failRep = 0; if (lastFailed) for (let i = evs.length - 1; i >= 0 && evs[i].text === failText; i--) failRep++;
    const inv = Object.entries(s.inventory).filter(([, v]) => v > 1e-9).map(([k, v]) => `${R.ITEMS[k].name}${round2(v)}${R.ITEMS[k].unit}${k === 'coconut' ? `（嫩椰${youngOf(s)}个、老椰${Math.round(v) - youngOf(s)}个）` : k === 'wood' ? `（${woodWords(s.wood_wet || 0)}）` : ''}`)
      .concat(Object.entries(s.crafted || {}).filter(([, v]) => v > 1e-9).map(([k, v]) => {
        const EI = G.SimEffects && G.SimEffects.ITEMS[k], f = G.SimReferee && G.SimReferee.foodDef(world, k);
        if (EI) {
          let tip = '';
          if (EI.kind === 'food') tip = '，能吃';
          else if (EI.kind === 'container') tip = '，能装水';
          else if (EI.kind === 'wear') {
            const ws = [EI.warm ? '低温保暖' : '', EI.sun_shade ? '遮阳' : '', EI.rainproof ? '挡雨' : '', EI.guard ? '防护降伤' : ''].filter(Boolean);
            tip = ws.length ? '，穿戴：' + ws.join('/') : '，能穿戴';
          }
          return `${k}${round2(v)}${EI.unit}（自己做的${tip}）`;
        }
        return f ? `${k}${round2(v)}${f.unit}（自己${f.by === 'fire' ? '烤熟' : '晒干'}的，能吃）` : `${k}${round1(v)}个（自己做的）`;
      }))
      .concat(s.water_L > 0.005 ? [`随身容器里的水约${round2(s.water_L)}升（最多能装${round2(G.SimReferee.capacityL(s.crafted))}升）`] : []);   // referee-v1：自由行动做出的东西
    const todo = s.todo && s.todo.bases && s.todo.bases.length && G.SimEffects ? s.todo.bases.map(x => G.SimEffects.BY_ID[x.id].name + (x.times > 1 ? '×' + x.times : '')).join('、') : '';
    const structs = (world.structures || []).filter(x => dist(x.pos, s.pos) <= 10).map(x => {
      const ds = G.SimReferee ? G.SimReferee.describe(x) : '';
      return `${x.name}（${x.by === s.id ? '自己' : '别人'}搭的${x.shelter ? '，能遮雨挡晒' : ''}${ds ? '，' + ds : ''}）`;
    });
    const heard = opts && opts.consume === false ? s.memory.heard.slice() : s.memory.heard.splice(0);
    const last = s.memory.events.slice(-6).map(e => e.text);
    const lines = [];
    lines.push(`【时间】上岛第${day}天，${clockWords(world.island.hour)}。`);
    lines.push(`【身体】${Body.feelings(s.body)}`);
    if (world.params && world.params.hints && G.SimParams) lines.push(`【估计】${G.SimParams.hintText(world, s, w.temperature)}`);
    if (stuck) {
      const canHere = hereKinds.filter(k => !(shoreNowEarly(w) && [...shoreLabelSet].includes(k)));
      lines.push(`【注意】过去两小时你做了${stuck.n}件事（${stuck.what}），离两小时前的位置只有约${stuck.net}米，什么都没采到、没吃没喝。照这样下去会渴死、饿死。${canHere.length ? `脚边现在就能采：${canHere.join('、')}，不用再走。` : ''}${s.inventory.coconut > 0 ? '身上有椰果，渴了就直接吃（开椰果能喝到椰子水）。' : ''}别再重复刚才的做法。`);
    }
    lines.push(`【眼前】\n${bodyRelative(obs.role) || '（看不清周围）'}`);
    // 真实环境物理线索（不剧透规则编号或配方，只描写当下可见/可感的自然现象）
    const cues = [];
    const inShadeNow = sheltered(s.pos) || !!(world.structures && G.SimReferee && G.SimReferee.shelterNear(world, s.pos));
    if (w.rain > 0.3) cues.push('宽大的叶面上，雨水顺着叶脉汇成细流往下淌');
    else if (w.daylight && w.sun && w.sun.alt < 20 && w.date && w.date.getUTCHours() < 12) cues.push('草叶和宽叶尖上挂满沉甸甸的清晨露珠');
    if (w.daylight && !(w.rain > 0) && !inShadeNow && w.temperature >= 27) cues.push('头顶日头直晒，汗渗得比刚才快得多；树荫下凉快许多');
    if (cues.length) lines.push(`【周遭细象】${cues.join('；')}。`);
    // v5.3.3：礁岸的鱼贝蟹天黑或涨潮时标明“现在采不了”，免得摸黑、涨潮时一遍遍白试。
    const shoreNow = !w.daylight ? '天黑看不清礁岸' : w.tide > 0 ? '潮水盖着礁岸' : '';
    const shoreLabels = new Set(Object.values(R.HARVEST).filter(r => r.shore).map(r => r.label));
    const coSite = here.find(site => (world.island.sites.find(x => x.id === site.id).pools || []).some(a => a.resource === 'R03' && available(world,a) > 1e-9));
    const hereText = hereKinds.map(k => shoreNow && shoreLabels.has(k) ? `${k}（${shoreNow}，现在采不了）` : k === '椰果' && coSite ? `椰果（${maturityWords(youngFrac(world, coSite.id))}）` : oddHint(k, w, here, world));
    if (ground && hereKinds.length) {
      const loose = { R01: '细枝（可作枯木）', R02: '草叶、树皮纤维', R09: '散落石块' };
      const names = ground.pools.filter(a => a.amount > 1e-9).map(a => loose[a.resource]);
      if (names.length) lines.push('【地表散料】' + names.join('、') + '，数量有限。');
    }
    if (hereKinds.length || nearPool || nearCamp || nearShore || structs.length) lines.push(`【脚边可动手】${[...hereText, nearPool ? (world.island.water.W01 > 0.01 ? '岩池（低处有积水）' : '岩池（干了）') : '', nearCamp ? (world.island.collector ? (world.island.water.W02 > 0.01 ? '集雨器（里面有水）' : '集雨器（空的）') : '此处地势可搭集雨器') : '', nearShore ? '海水（有枯木、纤维、石块就能生火蒸馏）' : '', ...structs].filter(Boolean).join('、')}`);
    if (todo) lines.push(`【没做完的事】${todo}${lastFailed ? '（上一步刚没成，先补齐缺口或换地方，别原样硬“接着做”）' : '（想继续就说“接着做”）'}`);
    const goat = goatSense(world, s, w);
    if (goat) lines.push(goat.text);
    lines.push(`【看到的人】${people.length ? people.map(p => `${p.name}在${p.dir}约${p.d}米，${p.alive ? p.doing : '一动不动地倒在地上'}`).join('；') : '没有看到别人'}`);
    if (heard.length) lines.push(`【听到】${heard.map(h => `${h.from}：“${h.text}”`).join(' ')}`);
    lines.push(`【随身物品】${inv.length ? inv.join('、') : '空手'}`);
    const notes = s.memory.notes || [];
    if (notes.length && world.island.scatter) lines.push('【回忆提醒】笔记可能有误或已经过时，以现在观察和实际结果为准。');
    if (notes.length) lines.push(`【我自己记下的笔记】\n- ${notesForPercept(notes).join('\n- ')}`);
    lines.push(`【记得的地点】${places.map(p => `${p.name}（${p.d < 5 ? '就在这里' : p.inside ? '就在这一带，这里的东西脚边就能采' : p.dir + '约' + p.d + '米'}）`).join('；')}`);
    if (last.length) lines.push(`【最近经历】\n- ${last.join('\n- ')}`);
    // v5.5.1：同一件事接连失败时，求生者自己会意识到（小模型容易一遍遍重复同一个动作）。
    // v5.7：提醒放到感知最上面（第三局里放在末尾时小模型照样连续失败几十次）。
    // 2.6.0 补：识别裁判的“没成：……”反馈，哪怕只失败 1 次也立即提醒先反思再改策略。
    if (failRep >= 2) lines.splice(2, 0, `【注意】刚才同样的做法已经连续${failRep}次都失败了（${failText.replace(/。$/, '')}）。再照做还会一样失败，立刻反思原因，换个方向、换个地方、换办法或修改计划。`);
    else if (lastFailed) lines.splice(2, 0, `【刚才没成】上一步没有成功（${failText.replace(/。$/, '')}）。先在“想法”里反思为什么没成、差什么条件，再决定换地方找材料、换办法或改计划；不要原样硬试或盲目“接着做”。`);
    return {
      text: lines.join('\n'),
      facts: {
        day, daylight: w.daylight, raining: w.rain > 0, hunger: Body.hunger(s.body), thirst: Body.thirst(s.body), fatigue: Math.round(s.body.fatigue),
        cold: s.body.core_temp_c < 36.3, wet: s.body.wetness, seen, here: hereKinds, nearPool, nearCamp, collector: world.island.collector, nearShore, shore: nearestShore(s.pos),
        poolWater: nearPool && world.island.water.W01 > 0.01, collectorWater: nearCamp && world.island.collector && world.island.water.W02 > 0.01,
        stuck: !!stuck || failRep >= 3,   // 原地打转两小时没收获，或同一个失败连续 3 次
        failRepeat: failRep,
        lastFailed: /失败/.test((s.memory.events[s.memory.events.length - 1] || {}).text || ''),
        places: s.memory.places.map(p => ({ name: p.name, site: p.site || null, d: dist(p.pos, s.pos) })), people, goat: goat ? goat.fact : null, woodWet: s.wood_wet || 0, inventory: { ...s.inventory }, crafted: { ...(s.crafted || {}) }, structures: structs, heard
      }
    };
  }

  /* ---------- 动作结算（确定性） ---------- */
  /* 失败结果：一律带统一结果记录（原因大类 + 给角色看的文字）。cat 为 { code, key }，见 sim/result.js。 */
  function fail(verb, reason, hours = STEP, met = R.MET.rest.value, cat) {
    const rec = SR ? SR.failure(verb, cat || { code: 'other' }, reason, { hours: q4(hours), met, mode: 'active' }) : null;
    return { ok: false, verb, reason, hours: q4(hours), met, mode: 'active', ...(rec ? { record: rec, text: rec.text } : {}) };
  }

  /* 纯函数步行计算：按地形坡度、地表、昼夜、降雨和身体能力算步速（同一套规则供多人页和单人页共用）。
     返回终点、距离、耗时、强度，以及每 15 分钟所在位置 track（第 i 项是出发后 (i+1)×15 分钟的位置）。 */
  function walkPath(opts) {
    const { hour, seed, from, target, cap = 1, maxHours = A('move_max_hours'), fallKey } = opts;
    const total = dist(from, target);
    if (total < 1) return { to: from.slice(), d: 0, hours: 0, rawHours: 0, met: R.MET.rest.value, ascent: 0, descent: 0, stopped: null, fell: false, track: [] };
    // v5.6：每一小段都按“走到这里时、这个位置”的天气算步速和摔倒风险（以前整段都用出发时的天气）。
    const n = Math.max(1, Math.ceil(total / 5)), surf = R.ACTION.move_surface.value;
    let fallRisk = 0;
    let t = 0, d = 0, asc = 0, desc = 0, p = from.slice(), z = M.terrain(from), stopped = null;
    const track = [];
    let nextMark = STEP;
    for (let i = 1; i <= n; i++) {
      const q = [from[0] + (target[0] - from[0]) * i / n, from[1] + (target[1] - from[1]) * i / n];
      if (!M.inside(q)) { stopped = '走到水边，前面是海，只能停下'; break; }
      const seg = dist(p, q), zq = M.terrain(q), grade = (zq - z) / (seg || 1);
      const biome = (M.zone(q) || {}).biome || 'open';
      let kmh = 6 * Math.exp(-3.5 * Math.abs(grade + 0.05)) * (surf[biome] || surf.open) * cap;
      const wq = M.weather(hour + t, seed, p);
      if (!wq.daylight) kmh *= A('move_night_factor');
      if (wq.rain > 0) kmh *= A('move_rain_factor');
      fallRisk += (wq.rain > 0 ? 3 : 1) * (wq.daylight ? 1 : 3) * seg / 100;
      const dtH = seg / 1000 / Math.max(0.3, kmh);
      if (t + dtH > maxHours) { stopped = '走了很久，停下来喘口气'; break; }
      t += dtH; d += seg; if (zq > z) asc += zq - z; else desc += z - zq; p = q; z = zq;
      while (t >= nextMark - 1e-9) { track.push([Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]); nextMark += STEP; }
    }
    const hours = q4(t);
    while (track.length < Math.round(hours / STEP)) track.push([Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
    const fallRoll = fallKey ? M.rnd(seed, fallKey) : null;
    const fallProb = A('fall_prob_per_100m') * fallRisk * (1 + Math.min(2, asc / 20));
    const fell = fallKey ? fallRoll < fallProb : false;
    const met = R.MET.walk_base.value + R.MET.walk_slope.value * (d > 0 ? asc / d : 0);
    return { to: p, d, hours, rawHours: t, met, ascent: asc, descent: desc, stopped, fell, fallRoll, fallProb, fallRisk, track };
  }

  function planPath(world, s, target, maxHours) {
    const plan = walkPath({ hour: world.island.hour, seed: world.seed, from: s.pos.slice(), target, cap: Body.capacity(s.body), maxHours, fallKey: `fall:${s.id}:${s.decisions}` });
    if (plan.d < 1) plan.hours = STEP;
    return plan;
  }

  function moveTo(world, s, target, verb, maxHours = A('move_max_hours')) {
    const plan = planPath(world, s, target, maxHours);
    if (plan.d < 1) return fail(verb, plan.stopped || '没能往那个方向前进', STEP, R.MET.rest.value, { code: 'blocked', key: plan.stopped && /海/.test(plan.stopped) ? 'blocked_sea' : 'blocked_time' });
    const rec = SR.mk(verb, { kind: 'engine', hours: plan.hours, met: plan.met, mode: 'active', outcome: plan.stopped ? 'partial' : 'success' });
    if (plan.stopped) {
      rec.reason = SR.reason('blocked', /海/.test(plan.stopped) ? 'blocked_sea' : 'blocked_time', plan.stopped);
      rec.policy = 'partial_other';
    }
    rec.rate = SR.rate({ kind: 'hazard', base: A('fall_prob_per_100m'), base_label: '每 100 米摔倒概率', factors: [
      { key: 'exposure', label: '路程与天气风险', value: plan.fallRisk, note: '每 5 米一段累加，雨天×3、夜间×3' },
      { key: 'slope', label: '爬升', value: 1 + Math.min(2, plan.ascent / 20), note: '每爬升 20 米 +1 倍，最多 3 倍' }
    ], exact: plan.fallProb, roll: plan.fallRoll, seed_key: `fall:${s.id}:${s.decisions}` });
    if (plan.fell) SR.state(rec, 'body', '身体', 'fall_injury', '摔倒受伤', null, null, '点', '行走途中滑倒', A('fall_injury'));
    SR.ev(rec, 'move', { d: plan.d, minutes: plan.hours * 60, stopped: plan.stopped || '', fell: !!plan.fell });
    SR.finalize(rec);
    const res = { ok: true, verb, hours: plan.hours, met: plan.met, mode: 'active', moveTo: plan.to, distance: plan.d, track: plan.track, record: rec, text: rec.text,
      handoff: { action_type: 'move', distance_m: Math.round(plan.d), ascent_m: round1(plan.ascent), descent_m: round1(plan.descent), duration_min: plan.hours * 60, actual_speed_m_s: +(plan.d / (plan.hours * 3600)).toFixed(2) } };
    if (plan.fell) res.injury = A('fall_injury');
    return res;
  }

  function dailyCount(s, rid, hour) {
    const day = dayIndex(hour);
    if (s.daily.day !== day) s.daily = { day, counts: {} };
    return s.daily.counts[rid] || 0;
  }

  function visibleDestination(world, s, direction, metres, resource) {
    const dirs = M.observe(world.island, s.pos).facts?.directions || [];
    const matches = [];
    dirs.forEach((d,i) => {
      const sector = ['面前','右侧','身后','左侧'][i];
      for (const mark of d.landmarks || []) {
        const side = SECTOR_DIRS[sector]?.[mark.side] || mark.side;
        const label = side.replace(/^正/, '').replace(/方$/, '');
        if (label !== direction || Math.abs(mark.metres - metres) > 2.5) continue;
        if (resource && !mark.keys.includes(resource)) continue;
        matches.push(siteById.get(mark.id));
      }
    });
    return matches.length === 1 ? [matches[0].east_m, matches[0].north_m] : null;
  }
  function resolve(world, s, action) {
    const h = world.island.hour, type = String(action && action.type || '').trim();
    const w = weatherAt(world, s.pos);
    switch (type) {
      case 'move': {
        const v = dirVec(String(action.direction || '').trim());
        if (!v) return fail('移动', '方向无法理解（可用：前、右前、右、右后、后、左后、左、左前）', STEP, R.MET.rest.value, { code: 'invalid', key: 'direction' });
        const m = clamp(Number(action.distance_m) || 50, 5, 2000);
        if (action.observeFirst) {
          const landmark = visibleDestination(world, s, action.direction, m, action.resource);
          const dest = landmark || [s.pos[0] + v[0] * m, s.pos[1] + v[1] * m];
          const result = moveTo(world, s, dest, '走近查看');
          if (result.ok) {
            const tail = (dist(result.moveTo, dest) < 2 ? (landmark ? '已走近刚才看见的位置' : '已走到指定位置') : '尚未到达') + '，先确认脚边情况，尚未采集或制作';
            const rec = result.record;
            if (rec) { const mv = rec.events.find(e => e.type === 'move'); if (mv) mv.tail = tail; SR.finalize(rec); result.text = rec.text; }
            else result.text += '；' + tail;
          }
          return result;
        }
        return moveTo(world, s, [s.pos[0] + v[0] * m, s.pos[1] + v[1] * m], `向${DIR_ALIASES[action.direction] || action.direction}走`);
      }
      case 'goto': {
        const key = String(action.place || '').trim();
        const num = (key.match(/^(地点\d+)/) || [])[1];
        const p = s.memory.places.find(x => x.name === key) || s.memory.places.find(x => key && (x.name.startsWith(key + '：') || x.name.includes(key)))
          || (num && s.memory.places.find(x => x.name.startsWith(num + '：'))); // 地点标签会随亲眼所见更新，按编号也能认出
        if (!p) return fail('前往', `不记得“${key}”这个地方`, STEP, R.MET.rest.value, { code: 'invalid', key: 'unknown_place' });
        if (dist(p.pos, s.pos) < 1) return fail('前往', `已经在${p.name.replace(/：.*/, '')}了，就在这里`, STEP, R.MET.rest.value, { code: 'invalid', key: 'already_there' });
        return moveTo(world, s, p.pos, `前往${p.name.replace(/^地点\d+：/, '')}`);
      }
      case 'approach': {
        const o = world.survivors.find(x => x.name === String(action.person || '').trim());
        if (!o || o === s || !visiblePeople(world, s).some(p => p.name === o.name)) return fail('走近', '看不到这个人', STEP, R.MET.rest.value, { code: 'invalid', key: 'not_visible' });
        const d = dist(o.pos, s.pos);
        if (d <= 2) return fail('走近', '已经在身边了', STEP, R.MET.rest.value, { code: 'invalid', key: 'already_there' });
        // 两人在同一时刻互相走近：按物理结果在中间会合（这是结算，不是谁事先知道了对方的打算）。
        // 对方正朝自己走来（看得见他在“走向我”）：也在中间会合。
        // v5.6：对方正在往别处走时，只能看见他此刻的位置，不能知道他要去哪：朝他现在的位置跟上去，最多走 15 分钟再重新看。
        const theirs = world._chosen && world._chosen.get(o.id);
        const walking = o.current && o.current.res && o.current.res.moveTo && o.busy_until > world.island.hour + 1e-9;
        const mutual = (theirs && theirs[1] && theirs[1].type === 'approach' && String(theirs[1].person || '').trim() === s.name)
          || (walking && o.current.verb === '走向' + s.name);
        // 跟着走的时候一路看着他：目标是他 15 分钟后走到的地方（只看接下来这一段，不知道他最终去哪）。
        let ahead = o.pos;
        if (walking && !mutual) {
          const tr = o.current.res.track || [], k = Math.round((world.island.hour - o.current.start) / STEP);
          ahead = tr[k] || o.current.res.moveTo;
        }
        const goal = mutual ? [(o.pos[0] + s.pos[0]) / 2, (o.pos[1] + s.pos[1]) / 2] : ahead;
        const gd = dist(goal, s.pos);
        if (gd <= 2) return fail('走近', '已经在身边了', STEP, R.MET.rest.value, { code: 'invalid', key: 'already_there' });
        const t = mutual ? goal : [goal[0] + (s.pos[0] - goal[0]) * 2 / gd, goal[1] + (s.pos[1] - goal[1]) * 2 / gd];
        if (walking && !mutual) return moveTo(world, s, t, '跟上' + o.name, STEP);
        return moveTo(world, s, t, '走向' + o.name);
      }
      case 'forage': {
        const rid = RES_NAMES[String(action.target || '').trim()] || (R.HARVEST[action.target] ? action.target : null);
        if (!rid || !R.HARVEST[rid]) return fail('采集', `“${action.target}”不是能采集的东西（能采的是椰果、枯木、纤维、石块、空壳碎屑、礁岸的鱼贝蟹、露兜树叶、野生块茎、野生热带果、天然藤蔓、树胶树脂、沿岸海草、完整大贝壳、黏土，还有蜗牛、甲虫幼虫、陆蟹、白蚁、石龙子、鸟蛋，一次说一样）`, STEP, R.MET.rest.value, { code: 'invalid', key: 'target' });
        const rule = R.HARVEST[rid];
        const sites = sources(world, s, rid);
        if (!sites.length) return fail('采集' + rule.label, '脚边没找到可采的' + rule.label + '，远处需要先走近查看', STEP, R.MET.rest.value, { code: 'resource', key: 'not_here' });
        if (rule.shore && (!w.daylight || w.tide > 0)) return fail('采集' + rule.label, w.daylight ? '潮水太高，礁岸被水盖住' : '天黑看不清礁岸', STEP, R.MET.rest.value, { code: 'condition', key: w.daylight ? 'tide' : 'night' });
        const st = sites.find(x => available(world, x.pools.find(a => a.resource === rid)) > 1e-9);
        const met = R.MET[rule.met].value, hours = rule.minutes / 60;
        if (!st) return fail('采集' + rule.label, '这里的' + rule.label + '已经被采光了', hours, met, { code: 'resource', key: 'depleted' });
        const pool = st.pools.find(a => a.resource === rid), qty = Math.min(available(world, pool), rule.yield);
        if (!qty) return fail('采集', '这里暂时没有完整的' + rule.label, STEP, R.MET.rest.value, { code: 'resource', key: 'depleted' });
        // 12-20 修：按这次实际能采到的 qty 判日上限（池里只剩一点时以前按满额 yield 判，剩余额度永远凑不满）
        if (rule.dayCap != null && dailyCount(s, rid, h) + qty > rule.dayCap + 1e-9) return fail('采集' + rule.label, `今天${rule.label}已采到上限`, STEP, R.MET.rest.value, { code: 'limit', key: 'day_cap' });
        const gate = harvestGate(world, s, rid, w, st.id);
        if (gate) return fail('采集' + rule.label, gate.text, STEP, R.MET.rest.value, { code: gate.code, key: gate.key });
        const rollKey = `forage:${s.id}:${s.decisions}:${rid}`, roll = rng(world, rollKey);
        const mult = PX(world, 'harvest_success_mult', 1), cap = Body.capacity(s.body), p = Math.min(1, rule.success * mult) * cap;
        const rate = SR.rate({ base: rule.success, base_label: '基础成功率（规则表 ' + rid + '）', factors: [
          { key: 'param', label: '本局采集成功率缩放', value: mult, note: mult === 1 ? '默认 ×1' : '按局参数' },
          { key: 'body', label: '身体行动能力', value: cap, note: '失水、步速、体温、血糖由身体模型给出' }
        ], caps: [{ key: 'cap1', label: '成功率上限', value: 1, after: 1 }], exact: p, roll, seed_key: rollKey });
        if (roll >= p) {
          const weak = cap < 0.6, h4 = q4(hours);
          const rec = SR.mk('采集' + rule.label, { kind: 'engine', hours: h4, met, mode: 'active', outcome: 'failure' });
          rec.rate = rate;
          rec.reason = SR.reason(weak ? 'stamina' : 'luck', weak ? 'weak' : 'roll', weak ? '身体太虚，手脚不听使唤，找了一阵没有收获' : '找了一阵没有收获', `掷骰 ${SR.r4(roll)} ≥ 成功率 ${SR.r4(p)}`);
          rec.policy = 'luck'; SR.finalize(rec);
          return { ok: false, verb: '采集' + rule.label, reason: rec.reason.text, hours: h4, met, mode: 'active', record: rec, text: rec.text };
        }
        const harvest = { site: st.id, rid, qty };
        let note = qty < rule.yield - 1e-9 ? '（这里只剩这么多）' : '';
        if (rid === 'R03') {   // 采到的每个椰果按该地点的嫩椰比例决定是嫩是老（结算时确定，可复现）
          const f = youngFrac(world, st.id);
          harvest.young = Array.from({ length: Math.round(qty) }, (_, i) => rng(world, `young:${s.id}:${s.decisions}:${i}`) < f).filter(Boolean).length;
        }
        const item = R.RESOURCE_ITEM[rid], it = R.ITEMS[item], h4 = q4(hours);
        const rec = SR.mk('采集' + rule.label, { kind: 'engine', hours: h4, met, mode: 'active' });
        rec.rate = rate;
        SR.produce(rec, item, it.name, qty, it.unit, note ? '资源点余量不足，已按实际存量截断' : '');
        SR.state(rec, 'pool', '资源点存量', rid, rule.label + '存量', pool.amount, pool.amount - qty, it.unit, '采集开始时预占，动作结束入库');
        if (rule.cost) for (const [cr, kg] of Object.entries(rule.cost)) {
          const cp = st.pools.find(a => a.resource === cr); if (!cp) continue;
          const gone = Math.min(cp.amount, kg * qty / rule.yield);
          if (gone > 0) { SR.consume(rec, cr, R.HARVEST[cr] ? R.HARVEST[cr].label : cr, gone, cp.unit, '原地砸碎的朽木（不能再当柴）'); SR.waste(rec, cr, R.HARVEST[cr] ? R.HARVEST[cr].label : cr, gone, cp.unit, '采集消耗：砸毁朽木'); SR.state(rec, 'pool', '资源点存量', cr, (R.HARVEST[cr] ? R.HARVEST[cr].label : cr) + '存量', cp.amount, cp.amount - gone, cp.unit, '采集消耗'); }
        }
        if (rid === 'R03') SR.state(rec, 'inventory', '背包', 'coconut_young', '其中嫩椰', null, null, '个', null, harvest.young);
        SR.ev(rec, 'forage', rid === 'R03' ? { label: rule.label, qty, unit: it.unit, young: harvest.young, old: Math.round(qty) - harvest.young } : { label: rule.label, qty, unit: it.unit, note });
        SR.finalize(rec);
        return { ok: true, verb: '采集' + rule.label, hours: h4, met, mode: 'active', harvest, record: rec, text: rec.text };
      }
      case 'drink': {
        const src = String(action.source || '').trim();
        const near = id => { const x = siteById.get(id); return dist([x.east_m, x.north_m], s.pos) <= (x.radius_m || 24) + 5; };
        const catchList = (world.structures || []).filter(x => x.effect === 'catch' && x.pos && dist(x.pos, s.pos) <= 10);
        const matchCatch = (src && catchList.find(x => x.name && (src.includes(x.name) || x.name.includes(src) || (/集雨|接雨|坑|阵|槽|滤水|单碗|储水排/.test(src) && !/^集雨器$/.test(src)))))
          || (/集雨坑|集雨阵|集雨槽|滤水架|单碗接雨器|储水排|木槽/.test(src) ? catchList[0] : null)
          || null;
        let key = null, stCatch = null;
        if (/岩池|水池|积水|W01/.test(src)) key = 'W01';
        else if (matchCatch) stCatch = matchCatch;
        else if (/集雨|雨水|W02/.test(src)) {
          if (world.island.collector && atCollector(world, s.pos)) key = 'W02';
          else if (catchList.length) stCatch = catchList.slice().sort((a, b) => (b.water || 0) - (a.water || 0))[0];
          else key = 'W02';
        } else {
          key = near('08') ? 'W01' : (world.island.collector && atCollector(world, s.pos)) ? 'W02' : null;
          if (!key && catchList.length) stCatch = catchList.slice().sort((a, b) => (b.water || 0) - (a.water || 0))[0];
        }
        if (stCatch) {
          const sipF = vary(world, `sip:${s.id}:${s.decisions}`, R.VARY.drink_sip.value);
          const want = Math.min(A('drink_L_per_15min') * sipF, s.body.water_deficit_L + 0.2);
          const before = stCatch.water || 0;
          const got = Math.min(before, want);
          if (got < 0.01) return fail('喝水', `${stCatch.name}里没有水`, STEP, R.MET.rest.value, { code: 'resource', key: 'empty' });
          const rec = SR.mk('喝水', { kind: 'engine', hours: STEP, met: R.MET.rest.value, mode: 'active' });
          rec.variance.push(SR.vary('sip', '一次喝下的量', R.VARY.drink_sip.value, sipF));
          SR.produce(rec, 'water', '饮用水', got, 'L', '未处理的原水');
          SR.state(rec, 'water_collector', stCatch.name, 'water', '存水', before, before - got, 'L');
          SR.state(rec, 'body', '身体', 'drink_L', '喝到水', null, null, 'L', null, got);
          SR.ev(rec, 'drink', { source: stCatch.name, L: got, note: '（未处理的原水）' });
          SR.finalize(rec);
          return { ok: true, verb: '喝水', hours: STEP, met: R.MET.rest.value, mode: 'active', drink: { structId: stCatch.id, structName: stCatch.name, L: got }, record: rec, text: rec.text };
        }
        if (!key) return fail('喝水', '附近没有能喝的水', STEP, R.MET.rest.value, { code: 'condition', key: 'water_source' });
        if (key === 'W01' && !near('08')) return fail('喝水', '岩池不在身边', STEP, R.MET.rest.value, { code: 'condition', key: 'water_place' });
        if (key === 'W02' && (!world.island.collector || !atCollector(world,s.pos))) return fail('喝水', world.island.collector ? '集雨器不在身边' : '还没有集雨器', STEP, R.MET.rest.value, { code: 'condition', key: world.island.collector ? 'water_place' : 'no_collector' });
        // 2.1：一次能喝下多少按种子波动（R.VARY.drink_sip）。
        const sipF = vary(world, `sip:${s.id}:${s.decisions}`, R.VARY.drink_sip.value);
        const want = Math.min(A('drink_L_per_15min') * sipF, s.body.water_deficit_L + 0.2);
        const got = Math.min(world.island.water[key], want);
        if (got < 0.01) return fail('喝水', key === 'W01' ? '岩池里几乎没水了' : '集雨器里没有水', STEP, R.MET.rest.value, { code: 'resource', key: 'empty' });
        const rec = SR.mk('喝水', { kind: 'engine', hours: STEP, met: R.MET.rest.value, mode: 'active' });
        rec.variance.push(SR.vary('sip', '一次喝下的量', R.VARY.drink_sip.value, sipF));
        const before = world.island.water[key];
        SR.produce(rec, 'water', '饮用水', got, 'L', '未处理的原水');
        SR.state(rec, key === 'W01' ? 'water_pool' : 'water_collector', key === 'W01' ? '岩池' : '集雨器', 'water', '存水', before, before - got, 'L');
        SR.state(rec, 'body', '身体', 'drink_L', '喝到水', null, null, 'L', null, got);
        SR.ev(rec, 'drink', { source: key === 'W01' ? '岩池' : '集雨器', L: got, note: '（未处理的原水）' });
        SR.finalize(rec);
        return { ok: true, verb: '喝水', hours: STEP, met: R.MET.rest.value, mode: 'active', drink: { key, L: got }, record: rec, text: rec.text };
      }
      case 'eat': {
        const item = ITEM_NAMES[String(action.item || '').trim()];
        const rule = item && R.EAT[item];
        // referee-v2：吃自己烤熟/晒干的东西（按原料的热量算；生熟对身体的区别身体模型里还没有，待身体组）
        const cname = String(action.item || '').trim(), cf = !rule && G.SimReferee && G.SimReferee.foodDef(world, cname);
        if (cf && ((s.crafted || {})[cname] || 0) > 1e-9) {
          const hv = s.crafted[cname];
          const n = Math.max(1, Math.min(Math.ceil(hv / cf.per - 1e-9) || 1, Math.ceil((Number(action.amount) || cf.per) / cf.per - 0.05) || 1, 4));
          const used = Math.min(hv, n * cf.per);
          let kc = 0; const vf = [];
          for (let i = 0; i < n; i++) { const f = vary(world, `am:${s.id}:${s.decisions}:${i}`, R.VARY.animal_meat.value); vf.push(SR.vary('am:' + i, `第${i + 1}份可食肉`, R.VARY.animal_meat.value, f)); kc += cf.kcal * (used / n) * f; }
          const hours = q4(n * cf.minutes / 60);
          const rec = SR.mk('吃' + cname, { kind: 'engine', hours, met: R.MET.eat.value, mode: 'active' });
          rec.variance.push(...vf);
          SR.consume(rec, cname, cname, used, cf.unit, '自己做的食物');
          SR.produce(rec, 'kcal', '热量', kc, 'kcal', '按原料热量折算');
          SR.state(rec, 'body', '身体', 'eat_kcal', '摄入热量', null, null, 'kcal', null, kc);
          SR.ev(rec, 'eat_craft', { used, unit: cf.unit, name: cname });
          SR.finalize(rec);
          return { ok: true, verb: '吃' + cname, hours, met: R.MET.eat.value, mode: 'active', eat: { item: null, craft: cname, used, kcal: kc, water: 0 }, record: rec, text: rec.text };
        }
        if (!rule) return fail('进食', `“${action.item}”不能直接吃`, STEP, R.MET.rest.value, { code: 'invalid', key: 'target' });
        let have = s.inventory[item] || 0, pick = null;
        // v8.0.3：身上没有、脚边就有（岛上描述过的东西），先捡起来再吃，不用另说一句
        if (have < rule.per - 1e-9 && R.ITEMS[item].from && R.HARVEST[R.ITEMS[item].from]) {
          const rid = R.ITEMS[item].from, fr = R.HARVEST[rid], spot = harvestSpot(world, s, rid, fr.yield, w, h);
          if (spot.err) {
            const msg = spot.err.startsWith('脚边没找到')
              ? (have > 1e-4 ? `身上只剩${+have.toFixed(3)}${R.ITEMS[item].unit}${R.ITEMS[item].name}，不够一份（${rule.per}${R.ITEMS[item].unit}），脚边也没有` : '身上没有' + R.ITEMS[item].name + '，脚边也没有')
              : spot.err;
            return fail('进食', msg, STEP, R.MET.rest.value, { code: spot.code || 'resource', key: spot.key || 'not_here' });
          }
          const rollKey = `pick:${s.id}:${s.decisions}`, roll = rng(world, rollKey);
          const mult = PX(world, 'harvest_success_mult', 1), cap = Body.capacity(s.body), p = Math.min(1, fr.success * mult) * cap;
          const pickRate = SR.rate({ base: fr.success, base_label: '基础成功率（规则表 ' + rid + '）', factors: [
            { key: 'param', label: '本局采集成功率缩放', value: mult, note: mult === 1 ? '默认 ×1' : '按局参数' },
            { key: 'body', label: '身体行动能力', value: cap, note: '失水、步速、体温、血糖由身体模型给出' }
          ], caps: [{ key: 'cap1', label: '成功率上限', value: 1, after: 1 }], exact: p, roll, seed_key: rollKey });
          if (roll >= p) {
            const weak = cap < 0.6, hours = q4(fr.minutes / 60), met = R.MET[fr.met].value;
            const rec = SR.mk('捡' + R.ITEMS[item].name, { kind: 'engine', hours, met, mode: 'active', outcome: 'failure' });
            rec.rate = pickRate;
            rec.reason = SR.reason(weak ? 'stamina' : 'luck', weak ? 'weak' : 'roll', `在脚边找了一阵，没捡到能吃的${R.ITEMS[item].name}`, `掷骰 ${SR.r4(roll)} ≥ 成功率 ${SR.r4(p)}`);
            rec.policy = 'luck'; SR.finalize(rec);
            return { ok: false, verb: '捡' + R.ITEMS[item].name, reason: rec.reason.text, hours, met, mode: 'active', record: rec, text: rec.text };
          }
          const pool = world.island.sites.find(x => x.id === spot.site).pools.find(a => a.resource === rid);
          pick = { site: spot.site, rid, qty: Math.min(available(world, pool), fr.yield), minutes: fr.minutes };
          // 12-20 修：脚边捡起的椰果一律按该地点的嫩/老比例抽样，不再因为说了“老椰”就把 0 个嫩椰当成全是老椰（全是嫩椰的地点也照发老椰）
          if (rid === 'R03') { const f = youngFrac(world, spot.site); pick.young = Array.from({ length: Math.round(pick.qty) }, (_, i) => rng(world, `young:${s.id}:${s.decisions}:${i}`) < f).filter(Boolean).length; }
          have += pick.qty;
        }
        if (have < rule.per - 1e-9) {
          const msg = have > 1e-4 ? `身上只剩${+have.toFixed(3)}${R.ITEMS[item].unit}${R.ITEMS[item].name}，不够一份（${rule.per}${R.ITEMS[item].unit}），脚边也没有` : '身上没有' + R.ITEMS[item].name + '，脚边也没有';
          return fail('进食', msg, STEP, R.MET.rest.value, { code: 'material', key: 'item' });
        }
        const units = Math.max(1, Math.min(Math.floor(have / rule.per + 1e-9), Math.floor((Number(action.amount) || rule.per) / rule.per + 1e-9) || 1, 4));
        if (item === 'coconut') {
          const hard = hasHardTool(s);
          let openRate;
          if (!hard) {
            const rollKey = `open:${s.id}:${s.decisions}`, roll = rng(world, rollKey), p = A('open_coconut_no_stone_success');
            openRate = SR.rate({ base: p, base_label: '徒手开椰成功率（没有石块或硬工具）', factors: [{ key: 'tool', label: '硬工具', value: 1, note: '没有石块、石刀、石锤、手斧、骨刀（有则必定打开）' }], exact: p, roll, seed_key: rollKey });
            if (roll >= p) {
              const rec = SR.mk('开椰果', { kind: 'engine', hours: STEP, met: R.MET.craft.value, mode: 'active', outcome: 'failure' });
              rec.rate = openRate;
              rec.reason = SR.reason('luck', 'open_coconut', '没有石块，砸了半天没打开', '没有硬工具，徒手成功率 ' + Math.round(p * 100) + '%');
              rec.policy = 'luck'; SR.finalize(rec);
              return { ok: false, verb: '开椰果', reason: rec.reason.text, hours: STEP, met: R.MET.craft.value, mode: 'active', record: rec, text: rec.text };
            }
          } else {
            openRate = SR.rate({ base: 1, base_label: '有石块或硬工具，必定打开', factors: [{ key: 'tool', label: '硬工具', value: 1, note: '有石块、石刀、石锤、手斧或骨刀' }], roll: null });
          }
          // 说了“老椰”就先开老椰，否则先开嫩椰（水多）。
          const wantOld = /老|成熟/.test(String(action.item || '')), y = youngOf(s) + (pick ? pick.young || 0 : 0), o = Math.round(have) - y;
          const nOld = wantOld ? Math.min(units, o) : Math.max(0, units - y), nYoung = units - nOld;
          const RY = R.EAT.coconut_young, RO = R.EAT.coconut, kw = R.FOOD.coconut_water_kcal_L.value;
          const wm = PX(world, 'coconut_water_mult', 1);
          // 2.1：每个椰果的椰子水和椰肉各按种子波动（R.VARY），先开的是嫩椰。
          let water = 0, kcal = 0; const vf = [];
          for (let i = 0; i < units; i++) {
            const RR = i < nYoung ? RY : RO;
            const fw = vary(world, `cw:${s.id}:${s.decisions}:${i}`, R.VARY.coconut_water.value);
            const fm = vary(world, `cm:${s.id}:${s.decisions}:${i}`, R.VARY.coconut_meat.value);
            vf.push(SR.vary('cw:' + i, `第${i + 1}个椰果的椰子水`, R.VARY.coconut_water.value, fw), SR.vary('cm:' + i, `第${i + 1}个椰果的椰肉`, R.VARY.coconut_meat.value, fm));
            const w1 = RR.water_L * wm * fw;
            const m1 = RR.meat_kg * fm;
            water += w1; kcal += m1 * R.FOOD[RR.kcal_key].value + w1 * kw;
          }
          const hours = q4(units * rule.minutes / 60 + (pick ? pick.minutes / 60 : 0));
          const rec = SR.mk('开椰果吃喝', { kind: 'engine', hours, met: R.MET.eat.value, mode: 'active' });
          rec.rate = openRate;
          rec.variance.push(...vf);
          if (pick) {
            const it = R.ITEMS[item], pool = world.island.sites.find(x => x.id === pick.site).pools.find(a => a.resource === pick.rid);
            SR.produce(rec, item, it.name, pick.qty, it.unit, '脚边先捡起');
            SR.state(rec, 'pool', '资源点存量', pick.rid, R.HARVEST[pick.rid].label + '存量', pool.amount, pool.amount - pick.qty, it.unit, '先捡起再开');
          }
          SR.consume(rec, item, R.ITEMS[item].name, units, R.ITEMS[item].unit, `嫩椰${nYoung}个、老椰${nOld}个`);
          SR.produce(rec, 'water', '椰子水', water, 'L');
          SR.produce(rec, 'kcal', '热量', kcal, 'kcal');
          SR.state(rec, 'body', '身体', 'drink_L', '喝到水', null, null, 'L', null, water);
          SR.state(rec, 'body', '身体', 'eat_kcal', '摄入热量', null, null, 'kcal', null, kcal);
          SR.ev(rec, 'eat_coconut', { pick: !!pick, young: nYoung, old: nOld, water });
          SR.finalize(rec);
          return { ok: true, verb: '开椰果吃喝', hours, met: R.MET.eat.value, mode: 'active', ...(pick ? { harvest: pick } : {}), eat: { item, used: units, young: nYoung, kcal, water }, record: rec, text: rec.text };
        }
        // 2.1：每份食物的可食肉按种子波动（R.VARY.animal_meat）。
        let kcal = 0; const vf = [];
        for (let i = 0; i < units; i++) { const f = vary(world, `am:${s.id}:${s.decisions}:${i}`, R.VARY.animal_meat.value); vf.push(SR.vary('am:' + i, `第${i + 1}份可食肉`, R.VARY.animal_meat.value, f)); kcal += rule.meat_kg * f * R.FOOD[rule.kcal_key].value; }
        const eatHours = q4(units * rule.minutes / 60), pickHours = pick ? pick.minutes / 60 : 0;
        const met = pick ? (pickHours * R.MET[R.HARVEST[pick.rid].met].value + eatHours * R.MET.eat.value) / (pickHours + eatHours) : R.MET.eat.value;
        const rec = SR.mk('吃' + R.ITEMS[item].name, { kind: 'engine', hours: pickHours + eatHours, met, mode: 'active' });
        rec.variance.push(...vf);
        if (pick) {
          const it = R.ITEMS[item], pool = world.island.sites.find(x => x.id === pick.site).pools.find(a => a.resource === pick.rid);
          SR.produce(rec, item, it.name, pick.qty, it.unit, '脚边先捡起');
          SR.state(rec, 'pool', '资源点存量', pick.rid, R.HARVEST[pick.rid].label + '存量', pool.amount, pool.amount - pick.qty, it.unit, '先捡起再吃');
        }
        const water = rule.water_L ? +(units * rule.water_L).toFixed(3) : 0;
        SR.consume(rec, item, R.ITEMS[item].name, units * rule.per, R.ITEMS[item].unit);
        if (water > 0) {
          SR.produce(rec, 'water', '食物水分', water, 'L');
          SR.state(rec, 'body', '身体', 'drink_L', '喝到水', null, null, 'L', null, water);
        }
        SR.produce(rec, 'kcal', '热量', kcal, 'kcal');
        SR.state(rec, 'body', '身体', 'eat_kcal', '摄入热量', null, null, 'kcal', null, kcal);
        SR.ev(rec, 'eat_item', { pick: !!pick, qty: units * rule.per, unit: R.ITEMS[item].unit, name: R.ITEMS[item].name, ...(water > 0 ? { water } : {}) });
        SR.finalize(rec);
        return { ok: true, verb: '吃' + R.ITEMS[item].name, hours: pickHours + eatHours, met, mode: 'active', ...(pick ? { harvest: pick } : {}), eat: { item, used: units * rule.per, kcal, water }, record: rec, text: rec.text };
      }
      case 'build_collector': {
        if (!suitable(world,s.pos)) return fail('搭集雨器', '这里太靠近岸线或坡度过大，换块平缓地面', STEP, R.MET.rest.value, { code: 'condition', key: 'terrain' });
        if (world.island.collector) return fail('搭集雨器', '已经有集雨器了', STEP, R.MET.rest.value, { code: 'condition', key: 'already_built' });
        if (world.collectorBy && world.collectorBy !== s.id) return fail('搭集雨器', `${(world.survivors.find(x => x.id === world.collectorBy) || {}).name || '别人'}正在这里搭集雨器`, STEP, R.MET.rest.value, { code: 'condition', key: 'busy' });
        if ((s.inventory.wood || 0) < A('collector_wood_kg') - 1e-9 || (s.inventory.fiber || 0) < A('collector_fiber_kg') - 1e-9)
          return fail('搭集雨器', `材料不够（需要枯木${A('collector_wood_kg')}kg、纤维${A('collector_fiber_kg')}kg，身上有枯木${round2(s.inventory.wood || 0)}kg、纤维${round2(s.inventory.fiber || 0)}kg）`, STEP, R.MET.rest.value, { code: 'material', key: 'missing_material' });
        const hours = q4(A('collector_hours'));
        const rec = SR.mk('搭集雨器', { kind: 'engine', hours, met: R.MET.craft.value, mode: 'active' });
        SR.consume(rec, 'wood', '枯木', A('collector_wood_kg'), 'kg');
        SR.consume(rec, 'fiber', '草叶纤维', A('collector_fiber_kg'), 'kg');
        SR.state(rec, 'structure', '设施', 'collector', '简易集雨器', 0, 1, '座', '完工后开始接雨（W02 启用）');
        SR.ev(rec, 'collector', {});
        SR.finalize(rec);
        return { ok: true, verb: '搭集雨器', hours, met: R.MET.craft.value, mode: 'active', build: true, record: rec, text: rec.text };
      }
      case 'distill': {
        // 2.2：热石法蒸馏海水，得到的淡水当场喝掉（没有盛水容器）。
        if (M.edgeDist(s.pos) > A('distill_shore_m')) return fail('蒸馏海水', '这里离海太远，要走到岸边', STEP, R.MET.rest.value, { code: 'condition', key: 'shore' });
        const need = [];
        if ((s.inventory.wood || 0) < A('distill_wood_kg') - 1e-9) need.push(`枯木${A('distill_wood_kg')}kg（身上只有${round2(s.inventory.wood || 0)}kg）`);
        if ((s.inventory.fiber || 0) < A('distill_fiber_kg') - 1e-9) need.push(`纤维${A('distill_fiber_kg')}kg（引火，身上只有${round2(s.inventory.fiber || 0)}kg）`);
        if (!((s.inventory.stone || 0) > 0)) need.push('石块（烧热了丢进海水里煮）');
        if (need.length) return fail('蒸馏海水', '材料不够，需要' + need.join('、'), STEP, R.MET.rest.value, { code: 'material', key: 'missing_material' });
        if ((s.wood_wet || 0) > A('wood_wet_burn_max')) return fail('蒸馏海水', '身上的柴是湿的（淋过雨或从潮湿处捡的），点不着火；先晒干或在火边烤干', STEP, R.MET.rest.value, { code: 'condition', key: 'wet_wood' });
        const base = A('distill_fire_success'), rain = w.rain > 0, pFire = rain ? A('distill_fire_success_rain') : base;
        const rollKey = `fire:${s.id}:${s.decisions}`, roll = rng(world, rollKey);
        const rate = SR.rate({ base, base_label: '干燥时钻木生火成功率', factors: [{ key: 'weather', label: '天气', value: pFire / base, note: rain ? `下雨，柴和引火物受潮（${pFire}/${base}）` : '没下雨，不修正' }], exact: pFire, roll, seed_key: rollKey });
        if (roll >= pFire) {
          const rec = SR.mk('生火', { kind: 'engine', hours: 0.5, met: R.MET.craft.value, mode: 'active', outcome: 'failure' });
          rec.rate = rate;
          rec.reason = SR.reason('luck', 'fire_start', rain ? '下着雨，柴和引火的纤维都潮了，没生起火' : '钻了半天木头没生起火', `掷骰 ${SR.r4(roll)} ≥ 成功率 ${SR.r4(pFire)}`);
          rec.policy = 'luck_starter';
          SR.consume(rec, 'fiber', '草叶纤维', A('distill_fiber_kg'), 'kg', '引火纤维已用掉');
          SR.waste(rec, 'fiber', '草叶纤维', A('distill_fiber_kg'), 'kg', '生火失败，引火物耗掉');
          SR.finalize(rec);
          return { ok: false, verb: '生火', reason: rec.reason.text, hours: 0.5, met: R.MET.craft.value, mode: 'active', distill: { L: 0, wood: 0, fiber: A('distill_fiber_kg') }, record: rec, text: rec.text };
        }
        const vf = vary(world, `distill:${s.id}:${s.decisions}`, R.VARY.distill.value);
        const L = A('distill_yield_L') * vf;
        const hours = q4(A('distill_hours'));
        const rec = SR.mk('蒸馏海水', { kind: 'engine', hours, met: R.MET.craft.value, mode: 'active' });
        rec.rate = rate;
        rec.variance.push(SR.vary('distill', '出水量', R.VARY.distill.value, vf));
        SR.consume(rec, 'wood', '枯木', A('distill_wood_kg'), 'kg', '烧掉的柴');
        SR.consume(rec, 'fiber', '草叶纤维', A('distill_fiber_kg'), 'kg', '引火');
        SR.produce(rec, 'water', '淡水', L, 'L', '热石法蒸馏，当场喝掉');
        SR.state(rec, 'body', '身体', 'drink_L', '喝到水', null, null, 'L', null, L);
        SR.ev(rec, 'distill', { L });
        SR.finalize(rec);
        return { ok: true, verb: '蒸馏海水', hours, met: R.MET.craft.value, mode: 'active', distill: { L, wood: A('distill_wood_kg'), fiber: A('distill_fiber_kg') }, record: rec, text: rec.text };
      }
      case 'rest': case 'sleep': case 'wait': {
        const hrs = type === 'wait' ? STEP : clamp(Number(action.hours) || 1, STEP, A('max_rest_hours'));
        const sleep = type === 'sleep', h4 = q4(hrs), met = sleep ? R.MET.sleep.value : R.MET.rest.value, mode = sleep ? 'sleep' : 'rest';
        const rec = SR.mk(sleep ? '睡觉' : '休息', { kind: 'engine', hours: h4, met, mode });
        SR.ev(rec, 'rest', { sleep, hours: h4 });
        SR.finalize(rec);
        return { ok: true, verb: sleep ? '睡觉' : '休息', hours: h4, met, mode, record: rec, text: rec.text };
      }
      case 'say': {
        const text = String(action.text || '').trim().slice(0, 200);
        if (!text) return fail('说话', '没有说出内容', STEP, R.MET.rest.value, { code: 'invalid', key: 'say_empty' });
        const rec = SR.mk('说话', { kind: 'engine', hours: STEP, met: R.MET.rest.value, mode: 'active' });
        SR.ev(rec, 'say', { text });
        SR.finalize(rec);
        return { ok: true, verb: '说话', hours: STEP, met: R.MET.rest.value, mode: 'active', say: text, record: rec, text: rec.text };
      }
      case 'give': {
        const o = world.survivors.find(x => x.name === String(action.person || '').trim());
        const item = ITEM_NAMES[String(action.item || '').trim()];
        if (!o || o === s || !o.body.alive) return fail('递东西', '对方不在', STEP, R.MET.rest.value, { code: 'invalid', key: 'not_visible' });
        if (dist(o.pos, s.pos) > A('give_m')) return fail('递东西', '离得太远，要先走近', STEP, R.MET.rest.value, { code: 'condition', key: 'too_far' });
        const amt = Math.min(Number(action.amount) || 1, s.inventory[item] || 0);
        if (!item || amt <= 1e-9) return fail('递东西', '身上没有这个东西', STEP, R.MET.rest.value, { code: 'material', key: 'item' });
        const rec = SR.mk('递东西', { kind: 'engine', hours: STEP, met: R.MET.rest.value, mode: 'active' });
        SR.consume(rec, item, R.ITEMS[item].name, amt, R.ITEMS[item].unit);
        SR.state(rec, 'inventory', '他人背包', o.id, o.name + '的' + R.ITEMS[item].name, null, null, R.ITEMS[item].unit, '递给对方', amt);
        SR.ev(rec, 'give', { amt: round1(amt), unit: R.ITEMS[item].unit, name: R.ITEMS[item].name, to: o.name });
        SR.finalize(rec);
        return { ok: true, verb: '递东西', hours: STEP, met: R.MET.rest.value, mode: 'active', give: { to: o.id, item, amt }, record: rec, text: rec.text };
      }
      case 'improvise': {
        // referee-v1：动作清单以外的做法。裁决（要什么、花多久、多难）在 step() 里事先由 AI 裁判给出并缓存；这里按规则检查条件并掷骰。
        if (!G.SimReferee) return fail('自由行动', '没有载入裁判（sim/referee.js）');
        const canBuild = suitable(world,s.pos);
        return G.SimReferee.settle(world, s, action, { fail, weather: w, atShore: M.edgeDist(s.pos) <= A('distill_shore_m'), inWoods: sheltered(s.pos),
          atCamp: canBuild, canBuild, capacity: Body.capacity(s.body), rng: k => rng(world, k), vary: (k, f) => vary(world, k, f),
          harvestSpot: (rid, qty, o) => harvestSpot(world, s, rid, qty, w, h, o),
          dawn: w.daylight && w.sun && w.sun.alt < 20 && w.date.getUTCHours() < 12,
          youngCount: (site, qty) => { const f = youngFrac(world, site); return Array.from({ length: Math.round(qty) }, (_, i) => rng(world, `young:${s.id}:${s.decisions}:${i}`) < f).filter(Boolean).length; },
          // 链里的“吃”：在虚拟背包上照固定动作“吃”结算（前面步骤采到、做出的东西都算）
          meal: (food, amount, inv, cr, young) => { const keep = [s.inventory, s.crafted, s.coconut_young]; s.inventory = { ...inv }; s.crafted = { ...cr }; s.coconut_young = young;
            try { return resolve(world, s, { type: 'eat', item: food, amount }); } finally { [s.inventory, s.crafted, s.coconut_young] = keep; if (s.crafted === undefined) delete s.crafted; } },
          poolAt: (site, rid) => { const x = siteAt(world.island, site); return x && x.pools.find(a => a.resource === rid); },
          trappedGoat: () => { const g = trappedGoat(world); return g && dist(g.pos, s.pos) <= A('goat_close_m') ? g : null; },
          woodWet: s.wood_wet || 0,
          waterNear: () => { const nr = id => { const x = siteById.get(id); return dist([x.east_m, x.north_m], s.pos) <= (x.radius_m || 24) + 5; }; if (nr('08') && world.island.water.W01 > 0.01) return { key: 'W01', L: world.island.water.W01 }; if (world.island.collector && atCollector(world,s.pos) && world.island.water.W02 > 0.01) return { key: 'W02', L: world.island.water.W02 }; return null; },
          siteFor: rid => { const x = D.sites.filter(site => dist([site.east_m, site.north_m], s.pos) <= (site.radius_m || 24) + 5).map(site => world.island.sites.find(y => y.id === site.id)).find(st => st.pools.some(a => a.resource === rid)); return x ? x.id : null; } });
      }
      default: return fail('发呆', `无法理解的动作“${type}”`, STEP, R.MET.rest.value, { code: 'invalid', key: 'action' });
    }
  }

  function siteAt(I, id) {
    return I.scatter?.[id] || I.sites.find(x => x.id === id);
  }
  function sources(world, s, rid) {
    const I = world.island;
    const sites = D.sites.filter(site => dist([site.east_m, site.north_m], s.pos) <= (site.radius_m || 24) + 5)
      .sort((a,b) => dist(s.pos,[a.east_m,a.north_m]) - dist(s.pos,[b.east_m,b.north_m]))
      .map(site => siteAt(I, site.id));
    const cell = I.scatter?.[M.cellId(s.pos)];
    if (cell) sites.push(cell);
    return sites.filter(st => st.pools.some(a => a.resource === rid));
  }
  function available(world, pool) {
    const item = R.ITEMS[R.RESOURCE_ITEM[pool.resource]];
    return world.config?.scenario === 'last-human-v1' && ['个','只','条'].includes(item?.unit) ? Math.floor(pool.amount) : pool.amount;
  }
  function harvestSpot(world, s, rid, qty, w, h, opts) {
    const rule = R.HARVEST[rid];
    const sites = sources(world, s, rid);
    if (!sites.length) return { err: '脚边没找到可采的' + rule.label + '，远处需要先走近查看', code: 'resource', key: 'not_here' };
    if (rule.shore && !w.daylight && !(opts && opts.night)) return { err: '天黑看不清礁岸', code: 'condition', key: 'night' };
    if (rule.shore && w.tide > 0) return { err: '潮水太高，礁岸被水盖住', code: 'condition', key: 'tide' };
    if (rule.dayCap != null && dailyCount(s, rid, h) + (qty || 0) > rule.dayCap + 1e-9) return { err: `今天${rule.label}已采到上限`, code: 'limit', key: 'day_cap' };
    const st = sites.find(x => available(world, x.pools.find(a => a.resource === rid)) > 1e-9);
    if (!st) return { err: '这里的' + rule.label + '已经被采光了', code: 'resource', key: 'depleted' };
    const gate = harvestGate(world, s, rid, w, st.id, opts);
    return gate ? { err: gate.text, code: gate.code, key: gate.key } : { site: st.id };
  }

  /* referee-v3：自由行动一句话里可以采好几样（res.harvests）；固定采集仍是 res.harvest 一样。 */
  function harvestsOf(res) { return res.harvests || (res.harvest ? [res.harvest] : []); }
  /* 动作开始时立即生效的部分：占用共享资源（先到先得，顺序由种子决定）。 */
  function applyStart(world, s, res) {
    const I = world.island;
    for (const hv of harvestsOf(res)) {
      const st = siteAt(I, hv.site), pool = st.pools.find(a => a.resource === hv.rid);
      hv.day = dayIndex(world.island.hour);   // 12-20：记下开始那天的日计数桶，跨午夜结束时不会记到第二天
      const qty = Math.min(pool.amount, hv.qty);
      pool.amount -= qty; hv.qty = qty;
      I.ledger.harvest[hv.rid] = (I.ledger.harvest[hv.rid] || 0) + qty;
      M.event(I, `${s.name}在${st.id}采集${D.pools[hv.rid].name} ${round1(qty)} ${pool.unit}`);
      const cost = R.HARVEST[hv.rid] && R.HARVEST[hv.rid].cost;
      if (cost && qty > 0) for (const [cr, kg] of Object.entries(cost)) {
        const cp = st.pools.find(a => a.resource === cr); if (!cp) continue;
        const gone = Math.min(cp.amount, kg * qty / R.HARVEST[hv.rid].yield); cp.amount -= gone;
        M.event(I, `${s.name}在${st.id}砸碎朽木 ${round1(gone)} kg（${D.pools[cr].name}，不能再当柴）`);
      }
    }
    if (res.drink) {
      if (res.drink.structId) {
        const x = (world.structures || []).find(t => t.id === res.drink.structId);
        if (x) x.water = Math.max(0, (x.water || 0) - res.drink.L);
      } else I.water[res.drink.key] = Math.max(0, I.water[res.drink.key] - res.drink.L);
    }
    if (res.build) world.collectorBy = s.id;   // v5.6：占住建造资格，别人不能同时再搭一个
  }
  /* v5.6：动作做到一半人死了/倒下了，开始时占用的共享资源要有去向：没到手的采集物放回原处、没喝到的水留在水源里、建造资格释放。
     返回退回清单（统一结果记录用）。 */
  function releaseOnDeath(world, s) {
    const res = s.current && s.current.res, I = world.island, out = [];
    if (!res || !res.ok) return out;
    for (const hv of harvestsOf(res)) if (hv.qty > 0) {
      const st = siteAt(I, hv.site), pool = st.pools.find(a => a.resource === hv.rid);
      pool.amount += hv.qty;
      I.ledger.harvest[hv.rid] = (I.ledger.harvest[hv.rid] || 0) - hv.qty;
      M.event(I, `${s.name}死时没采完的${D.pools[hv.rid].name} ${round1(hv.qty)} ${pool.unit}留在${st.id}`);
      out.push({ kind: 'harvest', key: hv.rid, label: D.pools[hv.rid].name, qty: hv.qty, unit: pool.unit });
      hv.qty = 0;
    }
    if (res.drink) {
      if (res.drink.structId) {
        const x = (world.structures || []).find(t => t.id === res.drink.structId);
        if (x) x.water = (x.water || 0) + res.drink.L;
        M.event(I, `${s.name}死时没喝到的 ${res.drink.L.toFixed(2)} L 水留在${res.drink.structName || '集雨设施'}`);
        out.push({ kind: 'water', key: res.drink.structId, label: (res.drink.structName || '集雨设施') + '水', qty: res.drink.L, unit: 'L' });
      } else {
        I.water[res.drink.key] += res.drink.L;
        M.event(I, `${s.name}死时没喝到的 ${res.drink.L.toFixed(2)} L 水留在原处`);
        out.push({ kind: 'water', key: res.drink.key, label: res.drink.key === 'W01' ? '岩池水' : '集雨器水', qty: res.drink.L, unit: 'L' });
      }
      res.drink.L = 0;
    }
    if (res.build && world.collectorBy === s.id) { world.collectorBy = null; out.push({ kind: 'build', key: 'collector', label: '建造资格' }); }
    return out;
  }
  function pushResult(world, s, rec) {
    if (!rec || rec.recorded) return;
    rec.recorded = true;
    const run_id = world.run_id || ('seed-' + world.seed);
    const rules_tag = world.rules_tag || world.rules_version || '';
    const step = rec.n != null ? rec.n + 1 : (s.decisions || 0);   // 统一 1 起步
    if (!rec.run_id) rec.run_id = run_id;
    if (!rec.rules_tag) rec.rules_tag = rules_tag;
    if (rec.step == null) rec.step = step;
    if (!Array.isArray(world.results)) world.results = [];
    world.results.push(rec);
    try {
      if (typeof G.dispatchEvent === 'function' && typeof G.CustomEvent === 'function') {
        const inv = {}, cr = {};
        for (const [k, v] of Object.entries(s.inventory || {})) if (v > 1e-9) inv[k] = +Number(v).toFixed(3);
        for (const [k, v] of Object.entries(s.crafted || {})) if (v > 1e-9) cr[k] = +Number(v).toFixed(3);
        const sts = (world.structures || []).map(x => ({
          id: x.id, name: x.name, pos: x.pos ? x.pos.slice() : null, by: x.by, effect: x.effect || '',
          fuel: x.fuel, fuel_max: x.fuel_max, water: x.water, cap_L: x.cap_L, hold: x.hold,
          sleep_bonus: x.sleep_bonus, warm: x.warm, shelter: x.shelter, rack: x.rack
        }));
        const waterSnap = world.island && world.island.water ? Object.fromEntries(Object.entries(world.island.water).map(([k, v]) => [k, v && typeof v === 'object' ? { ...v } : v])) : null;
        const cp = world.island ? collectorPos(world.island) : null;
        let wx = null;
        try { const wNow = weatherAt(world, s.pos); if (wNow) wx = { label: wNow.label || '', rain_mm_h: +(wNow.rain || 0).toFixed(2) }; } catch { }
        G.dispatchEvent(new G.CustomEvent('olorua:step', { detail: {
          world, run_id, seed: world.seed, tag: rules_tag, rules_tag, hour: world.island.hour, step, who: s.name, sid: s.id,
          pos: s.pos ? s.pos.slice() : [0, 0], inventory: inv, crafted: cr,
          coconut_young: s.coconut_young > 0 ? s.coconut_young : 0,
          todo: s.todo && Array.isArray(s.todo.bases) ? { verb: s.todo.verb || '', bases: s.todo.bases.map(x => ({ id: x.id, times: x.times })) } : null,
          water_L: s.water_L > 1e-9 ? +Number(s.water_L).toFixed(3) : 0,
          wood_wet: s.wood_wet > 1e-6 ? +Number(s.wood_wet).toFixed(3) : 0,
          structures: sts, water: waterSnap, weather: wx,
          collector: cp ? { pos: cp.slice() } : null,
          record: { run_id, sid: s.id, step, rules_tag, outcome: rec.outcome, verb: rec.verb, text: rec.text, reason: rec.reason, ledger: rec.ledger, state: rec.state }
        } }));
      }
    } catch { }
  }
  /* 动作结束时生效的部分。 */
  function applyEnd(world, s, res) {
    const b = s.body;
    if (res.moveTo) { s.stats.distance_m += res.distance; s.pos = res.moveTo; }
    if (res.injury) { Body.injure(b, res.injury); s.stats.falls++; }
    for (const hv of harvestsOf(res)) {
      const item = R.RESOURCE_ITEM[hv.rid];
      if (item === 'wood' && hv.qty > 0) {   // 2.4.0：从潮湿地点捡来的柴是湿的
        const st = siteAt(world.island, hv.site), sw = st && Number.isFinite(st.wet) ? st.wet : (weatherAt(world, s.pos).rain > 0 ? 0.9 : 0.1), old = s.inventory.wood || 0;
        const x = (old * (s.wood_wet || 0) + hv.qty * sw) / (old + hv.qty);
        if (x > 1e-6) s.wood_wet = +x.toFixed(4); else delete s.wood_wet;
      }
      s.inventory[item] = (s.inventory[item] || 0) + hv.qty;
      if (hv.young) s.coconut_young = (s.coconut_young || 0) + Math.min(hv.young, Math.round(hv.qty));
      s.stats.harvested[hv.rid] = (s.stats.harvested[hv.rid] || 0) + hv.qty;
      const hd = hv.day != null ? hv.day : dayIndex(world.island.hour);
      if (s.daily.day !== hd) s.daily = { day: hd, counts: {} };
      s.daily.counts[hv.rid] = (s.daily.counts[hv.rid] || 0) + hv.qty;
    }
    if (res.drink) { Body.drink(b, res.drink.L); s.stats.drunk_L += res.drink.L; }
    if (res.distill) {
      s.inventory.wood = Math.max(0, (s.inventory.wood || 0) - res.distill.wood); s.inventory.fiber = Math.max(0, (s.inventory.fiber || 0) - res.distill.fiber);
      if (res.distill.L > 0) { Body.drink(b, res.distill.L); s.stats.drunk_L += res.distill.L; }
    }
    if (res.improv && G.SimReferee) G.SimReferee.apply(world, s, res, Body, s.pos);
    if (res.eat) {
      if (!s.crafted) s.crafted = {};
      if (res.eat.craft) { s.crafted[res.eat.craft] = (s.crafted[res.eat.craft] || 0) - res.eat.used; if (s.crafted[res.eat.craft] < 1e-9) delete s.crafted[res.eat.craft]; if (!Object.keys(s.crafted).length) delete s.crafted; }
      else s.inventory[res.eat.item] -= res.eat.used;
      if (res.eat.young) s.coconut_young = Math.max(0, (s.coconut_young || 0) - res.eat.young);
      Body.eat(b, res.eat.kcal); if (res.eat.water) Body.drink(b, res.eat.water);
      s.stats.eaten_kcal += res.eat.kcal; s.stats.drunk_L += res.eat.water;
      if (res.eat.item === 'coconut') { s.inventory.fiber = (s.inventory.fiber || 0) + 1.05; }
    }
    if (res.build) {
      world.collectorBy = null;
      if (!world.island.collector) {
        s.inventory.wood -= A('collector_wood_kg'); s.inventory.fiber -= A('collector_fiber_kg');
        world.island.collectorPos = s.pos.slice();
        world.island.collector = true; M.event(world.island, `${s.name}在这里搭起集雨器（W02启用）`);
        for (const o of world.survivors) learnPlaces(world, o);   // v7.2：在场的人当场看到集雨器建成，营地标签立刻更新（不在附近的人不变）
      }
    }
    if (res.give) {
      const o = world.survivors.find(x => x.id === res.give.to);
      const amt = Math.min(res.give.amt, s.inventory[res.give.item] || 0);
      s.inventory[res.give.item] -= amt; o.inventory[res.give.item] = (o.inventory[res.give.item] || 0) + amt;
      if (res.give.item === 'coconut') { const yg = Math.min(youngOf(s), Math.round(amt)); s.coconut_young = (s.coconut_young || 0) - yg; o.coconut_young = (o.coconut_young || 0) + yg; }
      addLog(world, o, `${s.name}递给你${round1(amt)}${R.ITEMS[res.give.item].unit}${R.ITEMS[res.give.item].name}`);
    }
    for (const k of Object.keys(s.inventory)) if (s.inventory[k] < 1e-9) delete s.inventory[k];
    if (s.coconut_young) s.coconut_young = youngOf(s);
    learnPlaces(world, s, res.ok && res.scoutRadius ? res.scoutRadius : 0);
  }

  function broadcastSay(world, s, text) {
    const w = weatherAt(world, s.pos), range = w.rain > 0 ? A('hear_rain_m') : A('hear_day_m');
    for (const o of world.survivors) if (o !== s && o.body.alive && dist(o.pos, s.pos) <= range) o.memory.heard.push({ from: s.name, text, hour: world.island.hour });
  }

  /* ---------- 时间推进 ---------- */
  function orderFor(world) {
    const h = world.island.hour;
    return world.survivors.slice().sort((a, b) => rng(world, `order:${h}:${a.id}`) - rng(world, `order:${h}:${b.id}`));
  }

  function snapshot(world) {
    const h = world.island.hour;
    for (const s of world.survivors) {
      const b = s.body;
      world.timeline.push({ hour: h, sid: s.id, alive: b.alive, e: round1(s.pos[0]), n: round1(s.pos[1]), hunger: Body.hunger(b), thirst: Body.thirst(b),
        water_deficit_L: +b.water_deficit_L.toFixed(3), glycogen_kcal: Math.round(b.glycogen_kcal), reserve_kcal: Math.round(b.reserve_kcal), fatigue: round1(b.fatigue),
        core_temp_c: +b.core_temp_c.toFixed(2), wetness: +b.wetness.toFixed(2), injury: round1(b.injury), action: s.current ? s.current.verb : (b.alive ? '' : '死亡') });
    }
  }

  /* 身体撑不住时被迫休息/睡着：也写一条统一结果记录（中断类：原打算做的事没做成，不扣料不产出）。 */
  function forcedResult(col) {
    const rec = SR.mk(col.verb, { kind: 'engine', hours: col.hours, met: col.met, mode: col.mode, outcome: 'interrupted' });
    rec.reason = SR.reason('interrupted', 'forced', col.reason || '身体撑不住，被迫停下', col.reason || '');
    rec.policy = 'interrupted';
    SR.finalize(rec);
    return { ...col, record: rec, text: rec.text };
  }
  /* 推进一个 15 分钟子步。decide(s, percept, ctx) 返回动作或 Promise<动作>。 */
  async function step(world, decide) {
    if (world.finished) return world;
    if (!M.usesBoundary()) throw Error('实验中不可切换到历史天气');
    const I = world.island, h = I.hour;
    // 1) 空闲者同时感知同一个世界，再各自决策（可并行）。
    const idle = world.survivors.filter(s => s.body.alive && s.busy_until <= h + 1e-9);
    const percepts = new Map(idle.map(s => [s.id, perceive(world, s)]));
    const choices = await Promise.all(idle.map(async s => {
      const ctx = { world, hour: h, rnd: key => rng(world, `policy:${s.id}:${s.decisions}:${key}`) };
      let action, meta = {};
      try { const out = await decide(s, percepts.get(s.id), ctx); action = out && out.action ? out.action : out; meta = (out && out.meta) || {}; }
      catch (e) { action = { type: 'wait' }; meta = { error: String(e.message || e) }; }
      return [s.id, action || { type: 'wait' }, meta];
    }));
    const chosen = new Map(choices.map(c => [c[0], c]));
    // referee-v1：有人选了自由行动（improvise），先取得裁决：本局缓存 → 回放时记录里的裁决 → 请 AI 裁判（只在接了 AI 并打开自由行动时）。
    if (G.SimReferee) for (const [sid, action, meta] of choices) if (action && action.type === 'improvise') {
      const ru = await G.SimReferee.prepare(world, world.survivors.find(x => x.id === sid), action, meta, dayIndex);
      if (ru) meta.ruling = ru;
    }
    Object.defineProperty(world, '_chosen', { value: chosen, configurable: true, enumerable: false, writable: true }); // 只在本步结算时用，不进存档
    // 2) 按种子决定的顺序逐个结算，先到先得。
    for (const s of orderFor(world)) {
      if (!chosen.has(s.id)) continue;
      const [, action, meta] = chosen.get(s.id);
      // 2.0：身体模型报告“倒下”（中暑、力竭、困到撑不住等）时，这一步只能被迫休息或睡着。
      const col = Body.collapseAction(s.body);
      const res = col && !(col.mode === 'rest' ? ['rest', 'sleep'] : ['sleep']).includes(action.type) ? forcedResult(col) : resolve(world, s, action);
      const note = typeof meta.note === 'string' ? meta.note.trim() : '';
      world.decisions.push({ hour: h, sid: s.id, n: s.decisions, action, source: meta.source || s.strategy, thought: meta.thought || '', note, error: meta.error || '', usage: meta.usage || null, percept_chars: percepts.get(s.id).text.length, ...(meta.ruling ? { ruling: meta.ruling } : {}), ...(meta.reasoning ? { reasoning: meta.reasoning, forced: !!meta.forced } : {}), ...(meta.intent ? { intent: meta.intent, translated: meta.translated || '', ...(meta.plan ? { plan: meta.plan } : {}) } : {}) });
      if (note) { if (!s.memory.notes) s.memory.notes = []; s.memory.notes.push({ day: dayIndex(h) - dayIndex(0) + 1, text: note }); if (s.memory.notes.length > 12) s.memory.notes.shift(); }
      const dn = s.decisions;
      s.decisions++; s.stats.actions++;
      if (!res.ok) s.stats.failed++;
      if (res.record) { res.record.sid = s.id; res.record.n = dn; res.record.hour = h; res.record.action = action.type; res.record.end_hour = h + res.hours; }
      applyStart(world, s, res);
      if (res.say) broadcastSay(world, s, res.say);
      s.current = { verb: res.verb, start: h, end: h + res.hours, met: res.met, mode: res.mode, res, n: dn };
      s.busy_until = h + res.hours;
      if (res.handoff) s.current.handoff = res.handoff;
    }
    // 3) 身体按各自当前动作和所在地天气推进。
    for (const s of world.survivors) {
      if (!s.body.alive) continue;
      const w = weatherAt(world, s.pos, h + STEP / 2);
      const act = s.current || { met: R.MET.rest.value, mode: 'rest' };
      const wEff = G.SimReferee && G.SimReferee.wearEffects ? G.SimReferee.wearEffects(s) : { sun_shade: 0, rainproof: 0, guard: 0 };
    const rainEff = w.rain * (1 - (wEff.rainproof || 0));
    const ghiEff = Number.isFinite(w.ghi_Wm2) ? w.ghi_Wm2 * (1 - (wEff.sun_shade || 0)) : w.ghi_Wm2;
    Body.step(s.body, STEP, { temperature: w.temperature + (G.SimReferee ? G.SimReferee.warmth(world, s.pos, s, w.temperature) : 0), rain: rainEff, daylight: w.daylight, sheltered: sheltered(s.pos) || !!(world.structures && G.SimReferee && G.SimReferee.shelterNear(world, s.pos)), sun_alt: w.sun ? w.sun.alt : 0, cloud: w.cloud || 0, humidity: w.humidity, wind: w.wind, wind2_ms: w.wind2_ms, ghi_Wm2: ghiEff, params: world.params || null }, act, h + STEP);
    if (act.mode === 'sleep' && G.SimReferee && G.SimReferee.sleepBonusNear && Body.applySleepRelief) {
      const sb = G.SimReferee.sleepBonusNear(world, s.pos);
      if (sb > 0) Body.applySleepRelief(s.body, sb, STEP);
    }
      if (!s.body.alive) {
        const ret = releaseOnDeath(world, s), rec = s.current && s.current.res && s.current.res.record;
        if (rec) { SR.interrupt(rec, { key: 'death', text: '人死了', detail: s.body.death_cause, returned: ret, hour: h + STEP }); pushResult(world, s, rec); }
        addLog(world, s, `${s.name}死亡（${s.body.death_cause}）`); M.event(I, `${s.name}死亡：${s.body.death_cause}`); s.current = null;
      }
      // 2.0：干活干到一半倒下——打断动作，开始时占用的采集物、水、建造资格照“人死时”的办法退回；下一步被迫休息。
      else if (s.body.collapse && s.current && !['rest', 'sleep'].includes(s.current.mode) && s.current.end > h + STEP + 1e-9) {
        const why = Body.collapseAction(s.body).reason;
        const ret = releaseOnDeath(world, s), rec = s.current.res && s.current.res.record;
        if (rec) { SR.interrupt(rec, { key: 'collapse', text: why, detail: why, returned: ret, hour: h + STEP }); pushResult(world, s, rec); }
        addLog(world, s, (rec ? rec.text : `${s.current.verb}到一半倒下了：${why}`) + '。'); M.event(I, `${s.name}${s.current.verb}到一半倒下：${why}`);
        s.current = null; s.busy_until = h + STEP;
      }
    }
    // 3b) 2.4.0：身上的柴按天气变干变湿。
    for (const s of world.survivors) if (s.body.alive) woodWeather(world, s, weatherAt(world, s.pos, h + STEP / 2));
    // 4) 岛屿共享时钟推进（天气、水、资源再生、生态）。
    M.tick(I, STEP);
    goatTick(world);   // 2.4.0：山羊偶尔被卡住
    // referee-v2：火堆按柴烧、鱼笼按真实存量进东西（只有自由行动做出过这些东西时才有）。
    if (world.structures && world.structures.length && G.SimReferee) G.SimReferee.tick(world, STEP, {
      rainAt: p => weatherAt(world, p, h + STEP / 2).rain, tideAt: p => weatherAt(world, p, h + STEP / 2).tide, daylightAt: p => weatherAt(world, p, h + STEP / 2).daylight,
      pool: (site, rid) => { const x = I.sites.find(y => y.id === site); return x && x.pools.find(a => a.resource === rid); },
      rng: k => rng(world, k), event: t => M.event(I, t), ledger: (rid, q) => { I.ledger.harvest[rid] = (I.ledger.harvest[rid] || 0) + q; } });
    // 4b) v5.6：走路的人每 15 分钟更新到途中的位置（别人看到的、身体所处的天气都按这里算）；到达时由 applyEnd 放到终点。
    for (const s of world.survivors) {
      const res = s.current && s.current.res;
      if (!s.body.alive || !res || !res.ok || !res.track || s.current.end <= I.hour + 1e-9) continue;
      const k = Math.round((I.hour - s.current.start) / STEP) - 1;
      if (k >= 0 && k < res.track.length) s.pos = res.track[k].slice();
    }
    // 5) 结束到期的动作。
    for (const s of world.survivors) {
      if (!s.current || !s.body.alive || s.current.end > I.hour + 1e-9) continue;
      const res = s.current.res;
      if (res.ok) applyEnd(world, s, res);
      else if (res.improv && G.SimReferee) G.SimReferee.apply(world, s, res, Body, s.pos);   // 自由行动失败时也可能受伤
      if (res.record) { res.record.end_hour = I.hour; pushResult(world, s, res.record); }
      addLog(world, s, (res.record ? res.record.text : (res.ok ? res.text : `${res.verb}失败：${res.reason}`)) + '。');
      s.current = null;
    }
    if (Math.abs(I.hour - Math.round(I.hour)) < 1e-9) snapshot(world);
    if (world.survivors.every(s => !s.body.alive) || I.hour >= world.config.maxHours) world.finished = true;
    return world;
  }

  async function runUntil(world, decide, hour, onStep) {
    while (!world.finished && world.island.hour < hour - 1e-9) {
      await step(world, decide);
      if (onStep && (await onStep(world)) === false) break;
    }
    return world;
  }

  /* ---------- 存档 ---------- */
  function serialize(world) { return JSON.stringify(world); }
  function restore(json) {
    const w = typeof json === 'string' ? JSON.parse(json) : json;
    if (!w || w.version !== VERSION) throw Error('存档版本不匹配（需要 ' + VERSION + '）');
    if (w.rules_version !== R.version) throw Error('旧版实验保留在原存档中，请用对应版本续跑，2.5 请另开新局');
    if (w.weather_start !== G.WeatherBoundary.startIndex(w.seed) || w.weather_source !== G.WeatherBoundary.source || w.island.seed !== w.seed)
      throw Error('天气资料或开局种子与存档不一致，已停止续跑');
    M.validate(w.island);
    for (const s of w.survivors || []) if (s.memory?.places) {
      s.memory.places = s.memory.places.filter(p => p.site !== '01' || w.island.collector);
    }
    if (!Array.isArray(w.survivors) || !w.survivors.length) throw Error('存档缺少求生者');
    for (const s of w.survivors) if (!s.body || !Array.isArray(s.pos) || !M.inside(s.pos)) throw Error('求生者数据不合法：' + s.name);
    if (!Array.isArray(w.results)) w.results = [];   // 旧存档（结果记录上线前）没有这个数组，续跑时补空
    return w;
  }

  /* ---------- 导出 ---------- */
  function survivorSummary(world, s) {
    const b = s.body, end = b.alive ? world.island.hour : b.death_hour;
    return {
      survivor_id: s.id, name: s.name, strategy: s.strategy, alive_at_end: b.alive, death_cause: b.death_cause || '',
      survived_hours: +end.toFixed(2), sim_hours: world.island.hour, distance_m: Math.round(s.stats.distance_m), actions: s.stats.actions, failed_actions: s.stats.failed,
      kcal_in: Math.round(b.totals.kcal_in), kcal_out: Math.round(b.totals.kcal_out), water_in_L: +b.totals.water_in_L.toFixed(2), water_out_L: +b.totals.water_out_L.toFixed(2),
      sleep_h: b.totals.sleep_h, falls: s.stats.falls, max_water_deficit_L: +b.extremes.max_deficit_L.toFixed(2), min_core_c: +b.extremes.min_core_c.toFixed(2), max_core_c: +b.extremes.max_core_c.toFixed(2),
      final_hunger: Body.hunger(b), final_thirst: Body.thirst(b), final_fatigue: Math.round(b.fatigue), final_injury: Math.round(b.injury),
      coconut_got: s.stats.harvested.R03 || 0, fish_kg_got: s.stats.harvested.R05 || 0, shellfish_got: s.stats.harvested.R06 || 0, crab_got: s.stats.harvested.R07 || 0,
      places_known: s.memory.places.length - 1
    };
  }
  function toCSV(rows) {
    if (!rows.length) return '';
    const cols = Object.keys(rows[0]);
    const esc = v => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    return '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
  }

  G.SimEngine = { collectorPos, VERSION, STEP, walkPath, instruct, create, step, runUntil, perceive, resolve, serialize, restore, survivorSummary, toCSV, relDir, dayIndex, clockWords };
})(globalThis);
