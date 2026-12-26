/* 资源记录与监管 AI（左侧栏隐式抽屉，与右侧监管裁判 monitor.js 左右对称，独立 Key）。
   包含两张可切换的小卡片：
   1) 异常监管：每步前后变化核对（防瞬间转移、无中生有、凭空消失、账实不符等）、复制/导出 .md bug 清单；
   2) 实时分类：由 AI 动态创建大类编号与名称（如 C1 基础资源、C2 食物与水源、C3 合成工具…），
      大类下列出当前所有实时细则与位置/状态，难以描述的物品允许较长文字说明，无限向下延伸滚动查看。
   只读观察，不改任何世界结算、存档和训练数据。 */
(function (G) {
  'use strict';
  const LS_CFG = 'olorua.resmon.cfg.v1';
  const LS_KEY = 'olorua.resmon.key.v1';
  const LS_CACHE = 'olorua.resmon.cache.v1';
  const LS_DATA = 'olorua.resmon.data.v1';
  const PROV = { tongji: ['https://agi.tongji.edu.cn/v1', 'DeepSeek-V4.1-Flash'], remote: ['https://api.deepseek.com/v1', 'deepseek-chat'], ollama: ['http://127.0.0.1:11434/v1', 'qwen3:8b'] };
  const LABEL = { wait: '待查', queue: '排队中', checking: '核对中', ok: '合理', doubt: '可疑', wrong: '错误', skip: '未检查', error: '出错' };

  const load = (k, d) => { try { const v = G.localStorage && G.localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const save = (k, v) => { try { if (G.localStorage) G.localStorage.setItem(k, JSON.stringify(v)); } catch { } };
  const del = k => { try { if (G.localStorage) G.localStorage.removeItem(k); } catch { } };

  const cfg = { on: true, base: PROV.tongji[0], model: PROV.tongji[1], keep: false, onlyBad: false, open: false, tab: 'audit', ...load(LS_CFG, {}) };
  if (cfg.tab !== 'catalog') cfg.tab = 'audit';
  if (!cfg.keep) del(LS_KEY);
  let key = cfg.keep ? String(load(LS_KEY, '') || '') : '';
  const cache = load(LS_CACHE, {});
  let logMap = new WeakMap();
  const logs = [], recs = [], queue = [], prevSnap = new Map();
  let categories = [];   // AI 维护的大类列表：[{ id: 'C1', name: '基础资源', items: { [key]: { name, desc } } }]
  let latestSnap = null, seq = 0, pick = 0, busy = false, catBusy = false, calls = 0, tokens = 0, el = null, saveTimer = 0, gen = 0, isOpen = false, activeAbort = null, catAbort = null;

  const MAX_DATA_BYTES = 1100000;
  function slimSnap(sn) {
    if (!sn || typeof sn !== 'object') return null;
    const compactMap = m => {
      if (!m || typeof m !== 'object') return {};
      const out = {};
      for (const [k, v] of Object.entries(m)) { if (v) out[k] = typeof v === 'number' ? +v.toFixed(3) : v; }
      return out;
    };
    const sts = Array.isArray(sn.structures)
      ? sn.structures.slice(0, 20).map(x => x ? { id: x.id, name: x.name, water: x.water, hold: x.hold, fuel: x.fuel } : null).filter(Boolean)
      : [];
    return { pos: sn.pos, water_L: sn.water_L || 0, wood_wet: sn.wood_wet || 0, inventory: compactMap(sn.inventory), crafted: compactMap(sn.crafted), structures: sts };
  }
  function slimRec(r) {
    const o = { id: r.id, log: r.log, run_id: r.run_id, sid: r.sid, rules_tag: r.rules_tag, seed: r.seed, tag: r.tag, hour: r.hour, step: r.step, who: r.who, status: r.status, loc: r.loc, problem: r.problem, advice: r.advice, cached: r.cached };
    if (r.record && typeof r.record === 'object') o.record = { verb: r.record.verb, outcome: r.record.outcome, reason: r.record.reason };
    if (isBad(r)) {
      if (r.prev) o.prev = slimSnap(r.prev);
      if (r.cur) o.cur = slimSnap(r.cur);
    }
    return o;
  }
  function pickForSave(arr, cap) {
    if (arr.length <= cap) return arr;
    const bad = arr.filter(isBad).slice(-cap), good = arr.filter(r => !isBad(r));
    return bad.concat(good.slice(-Math.max(0, cap - bad.length))).sort((a, b) => (a.id || 0) - (b.id || 0));
  }
  function saveCacheBounded() {
    const ks = Object.keys(cache);
    if (ks.length > 200) for (const k of ks.slice(0, ks.length - 200)) delete cache[k];
    try { if (G.localStorage) G.localStorage.setItem(LS_CACHE, JSON.stringify(cache)); }
    catch {
      const rem = Object.keys(cache);
      for (const k of rem.slice(0, Math.ceil(rem.length / 2))) delete cache[k];
      try { if (G.localStorage) G.localStorage.setItem(LS_CACHE, JSON.stringify(cache)); } catch { }
    }
  }
  function saveDataNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    try {
      let keepLogs = logs.map(lg => ({ id: lg.id, seed: lg.seed, tag: lg.tag, run_id: lg.run_id || (lg.seed != null ? 'seed-' + lg.seed : ''), at: lg.at, obj: false }));
      let slice = pickForSave(recs, 250).map(slimRec);
      let prevArr = [...prevSnap.entries()].slice(-6).map(([k, v]) => [k, slimSnap(v)]);
      let keepCats = categories;
      let keepLatest = latestSnap;
      for (let attempt = 0; attempt < 24; attempt++) {
        const json = JSON.stringify({ logs: keepLogs, recs: slice, seq, pick, calls, tokens, latestSnap: keepLatest, prevSnaps: prevArr, categories: keepCats });
        if (json.length <= MAX_DATA_BYTES || (!slice.length && !prevArr.length && keepLogs.length <= 1)) {
          try { if (G.localStorage) G.localStorage.setItem(LS_DATA, json); break; } catch { }
        }
        if (slice.length > 0) {
          const goodIdx = slice.findIndex(x => !isBad(x));
          if (goodIdx >= 0) {
            const bad = slice.filter(isBad), good = slice.filter(x => !isBad(x));
            slice = good.length > 1 ? bad.concat(good.slice(Math.ceil(good.length / 2))).sort((a, b) => (a.id || 0) - (b.id || 0)) : bad;
          } else {
            slice = slice.slice(Math.ceil(slice.length / 2));
          }
        } else if (prevArr.length > 0) prevArr = [];
        else if (keepCats.some(c => Object.keys(c.items || {}).length > 0)) keepCats = keepCats.map(c => ({ id: c.id, name: c.name, items: {} }));
        else if (keepCats.length > 0) keepCats = [];
        else if (keepLatest) keepLatest = null;
        else if (keepLogs.length > 1) keepLogs = keepLogs.slice(Math.ceil(keepLogs.length / 2));
        else break;
      }
    } catch { }
  }
  function saveData() { if (saveTimer) return; saveTimer = setTimeout(saveDataNow, 250); }
  function loadData() {
    const d = load(LS_DATA, null); if (!d || typeof d !== 'object') return;
    if (Array.isArray(d.logs)) logs.push(...d.logs.map(lg => ({ ...lg, obj: false })));
    if (Array.isArray(d.recs)) recs.push(...d.recs.map(r => r.status === 'checking' || r.status === 'queue' ? { ...r, status: 'skip', problem: r.problem || '页面刷新前尚未完成核对' } : r));
    if (Array.isArray(d.prevSnaps)) for (const [k, v] of d.prevSnaps) prevSnap.set(k, v);
    if (Array.isArray(d.categories)) categories = d.categories;
    if (d.latestSnap) latestSnap = d.latestSnap;
    if (isFinite(d.seq)) seq = d.seq;
    if (isFinite(d.pick) && (d.pick === 0 || logs.some(x => x.id === d.pick))) pick = d.pick;
    if (isFinite(d.calls)) calls = d.calls;
    if (isFinite(d.tokens)) tokens = d.tokens;
  }
  function clearAll() {
    gen++;
    if (activeAbort) { try { activeAbort.abort(); } catch { } activeAbort = null; }
    if (catAbort) { try { catAbort.abort(); } catch { } catAbort = null; }
    recs.splice(0); queue.splice(0); logs.splice(0); logMap = new WeakMap(); prevSnap.clear();
    categories = []; latestSnap = null; pick = 0; seq = 0; calls = 0; tokens = 0;
    clearTimeout(saveTimer); saveTimer = 0;
    del(LS_DATA);
    if (el) { el.lm.textContent = ''; el.msg.textContent = ''; if (el.catMsg) el.catMsg.textContent = 'AI 按大类动态编号归类，往下拉可看全部。'; }
    paint();
    if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:resmon-change'));
  }
  loadData();
  if (typeof G.addEventListener === 'function') G.addEventListener('pagehide', saveDataNow);

  const P = () => G.SimPolicies;
  const R = () => G.SimRules;
  const E = () => G.SimEffects;
  const itemMeta = k => (R() && R().ITEMS && R().ITEMS[k]) || (E() && E().ITEMS && E().ITEMS[k]) || null;
  const itemName = k => { const m = itemMeta(k); return (m && m.name) || k; };
  const itemUnit = k => { const m = itemMeta(k); return (m && m.unit) || ''; };
  const fmtQty = v => { const n = Number(v); if (!(n > 1e-4)) return ''; return String(n < 0.01 ? +n.toFixed(4) : +n.toFixed(2)); };
  const invText = o => {
    const es = Object.entries(o || {}).filter(([, v]) => v > 1e-4);
    return es.length ? es.map(([k, v]) => `${itemName(k)}${fmtQty(v)}${itemUnit(k)}`).join('、') : '空';
  };
  const structText = list => {
    if (!list || !list.length) return '无';
    return list.map(x => {
      const p = x.pos ? `(${Math.round(x.pos[0])},${Math.round(x.pos[1])})` : '';
      const extra = [
        x.effect === 'fire' ? `柴${+(x.fuel || 0).toFixed(2)}kg` : '',
        x.effect === 'catch' ? `水${+(x.water || 0).toFixed(2)}L` : '',
        x.effect === 'trap' ? `存${x.hold || 0}份` : ''
      ].filter(Boolean).join('，');
      return `${x.name}${x.id ? '[' + x.id + ']' : ''}${p}${extra ? '·' + extra : ''}`;
    }).join('；');
  };
  const when = h => {
    if (h == null || !isFinite(h)) return '';
    try { if (G.SimReview && G.SimReview.hourLabel) return G.SimReview.hourLabel(h); } catch { }
    const d = Math.floor(h / 24) + 1, m = Math.round((h % 24) * 60);
    return `第${d}天 ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };

  /* 把当前快照展开成统一细则清单，供“实时分类”卡片和 AI 分类共同使用 */
  function liveEntries(snap) {
    if (!snap) return [];
    const out = [], lp = snap.pos || [0, 0], posStr = `(${Math.round(lp[0])},${Math.round(lp[1])})`;
    for (const [k, v] of Object.entries(snap.inventory || {})) {
      if (!(v > 1e-4)) continue;
      const meta = itemMeta(k);
      const extra = (k === 'wood' && snap.wood_wet > 0.01) ? `湿润度 ${+Number(snap.wood_wet).toFixed(2)}（${snap.wood_wet >= 0.4 ? '湿，难直接点着' : '微潮/接近干燥'}）` : '';
      out.push({
        key: 'inv:' + k,
        rawKey: k,
        name: itemName(k),
        qty: `${fmtQty(v)}${itemUnit(k)}`,
        loc: `随身/背包 · ${posStr}`,
        extra,
        hint: (meta && meta.desc) || ''
      });
    }
    for (const [k, v] of Object.entries(snap.crafted || {})) {
      if (!(v > 1e-4)) continue;
      const meta = itemMeta(k);
      out.push({
        key: 'craft:' + k,
        rawKey: k,
        name: itemName(k),
        qty: `${fmtQty(v)}${itemUnit(k)}`,
        loc: `随身自制/工具 · ${posStr}`,
        extra: '',
        hint: (meta && meta.use) || (meta && meta.desc) || ''
      });
    }
    if ((snap.water_L || 0) > 1e-4) {
      out.push({
        key: 'water:carry',
        rawKey: 'water_L',
        name: '随身容器水',
        qty: `${fmtQty(snap.water_L)}L`,
        loc: `随身容器 · ${posStr}`,
        extra: '装在随身容器中，可直接饮用',
        hint: ''
      });
    }
    for (let i = 0; i < (snap.structures || []).length; i++) {
      const x = snap.structures[i];
      const sp = x.pos ? `(${Math.round(x.pos[0])},${Math.round(x.pos[1])})` : posStr;
      const extra = [
        x.effect === 'fire' ? `剩余燃料 ${fmtQty(x.fuel || 0)}kg` : '',
        x.effect === 'catch' ? `当前存水 ${fmtQty(x.water || 0)}L` : '',
        x.effect === 'trap' ? `暂存猎物 ${x.hold || 0} 份` : ''
      ].filter(Boolean).join('，');
      out.push({
        key: x.id ? 'struct:' + x.id : 'struct:' + x.name + ':' + i,
        rawKey: x.id || x.name,
        name: x.name + (x.id ? ` [${x.id}]` : ''),
        qty: '1 处',
        loc: `原地/营地 · ${sp}`,
        extra,
        hint: x.effect ? `设施效果：${x.effect}` : ''
      });
    }
    return out;
  }

  /* ---------- AI 分类归并 ---------- */
  function mergeCategories(raw) {
    if (!Array.isArray(raw)) return;
    const validKeys = latestSnap ? new Set(liveEntries(latestSnap).map(x => x.key)) : null;
    const byId = new Map();
    for (const c of categories) byId.set(c.id, { id: c.id, name: c.name, items: { ...(c.items || {}) } });
    for (const g of raw) {
      if (!g || typeof g !== 'object') continue;
      const id = String(g.编号 || g.id || '').trim().slice(0, 16);
      const name = String(g.名称 || g.name || '').trim().slice(0, 32);
      if (!id || !name) continue;
      let cat = byId.get(id);
      if (!cat) { cat = { id, name, items: {} }; byId.set(id, cat); }
      else cat.name = name;
      const list = g.细则 || g.items || [];
      if (Array.isArray(list)) {
        for (const it of list) {
          if (!it || typeof it !== 'object') continue;
          const k = String(it.键 || it.key || '').trim();
          if (!k || (validKeys && !validKeys.has(k))) continue;
          // 从旧大类移走，确保同一细则只归属一个大类
          for (const other of byId.values()) if (other.id !== id && other.items[k]) delete other.items[k];
          cat.items[k] = {
            name: String(it.名称 || it.name || '').trim().slice(0, 60),
            desc: String(it.说明 || it.desc || '').trim().slice(0, 420)
          };
        }
      }
    }
    if (validKeys) {
      for (const c of byId.values()) {
        for (const k of Object.keys(c.items)) if (!validKeys.has(k)) delete c.items[k];
      }
    }
    categories = [...byId.values()].filter(c => Object.keys(c.items).length > 0);
    categories.sort((a, b) => a.id.localeCompare(b.id, 'zh-CN', { numeric: true }));
  }

  /* ---------- 系统提示词 ---------- */
  const SYS = [
    '你是荒岛文字生存模拟 Olorua 的“资源记录与监管 AI”。你不参与游戏，也不修改任何数值，你的任务是：',
    '1) 详细核对并记录求生者每一种资源、工具、容器、穿戴物、食物和设施的当前位置（如：随身/背包、手里使用、原地/营地/设施坐标）；',
    '2) 严格监管每一步前后变化，捕捉：资源瞬间转移（例如人在A处却拿了B处原地设施里的东西）、无中生有（没采集/没制作却凭空多出物品或水）、凭空消失（未消耗未损坏却少东西）、账实不符（消耗/产出账与前后快照对不上），以及其他不现实的物理/逻辑情况（不限于资源）；',
    '3) 对“当前实时资源细则”进行动态分类：由你创建简洁的大类编号和名称（如 C1 基础资源、C2 食物与水源、C3 合成工具、C4 容器与穿戴、C5 营地与设施 等，可按实际出现的东西增设），把每个细则按其“键”归入对应大类，并给出清晰“说明”；难以描述或非常规自制物品请用较充足的字数（80–250 字）讲清它是什么、当前状态与用途。',
    '说明：自动先捡（脚边有缺料时引擎自动插入补采并入账）、跳过已有工具与未要求新做的已有容器、天然藤蔓（vine）在缺少纤维绳时按规则等量替代消耗（随身扣天然藤蔓不扣纤维绳属正常替代，非账实不符）、劈老椰自然得两半碗+椰肉+椰子水、吃野生热带果自然补充果肉热量与水分、U35 从可拆集雨设施（如单碗接雨器、椰壳集雨阵）拆回椰壳碗并降容或移除设施（非凭空多碗或设施消失）、U36 随身水转入集雨设施、W11 清晨吸露水挤进集雨设施、U02 从鱼笼/套子/蜗牛盖板陷阱取出累积猎物并清零存量、火堆每小时自然烧柴约 1kg（熄灭记录在岛屿事件不在单步状态变化里）、距离自建集雨设施 10 米内即可取水、固定“集雨器”(W02)与“岩池”(W01)不列在自定义设施表里（不要误当成椰壳集雨阵），都属正常设计，不要误报。',
    '判定只有三种：“合理”、“可疑”、“错误”。信息不够时不要判“错误”。',
    '只输出一个 JSON：{"判定":"合理或可疑或错误","位置摘要":"一句话列出关键物品/工具/设施现在各自在哪里","问题":"有问题时一句话说清哪一项异常，合理时留空","建议":"修复或核查建议，合理时留空","分类":[{"编号":"C1","名称":"基础资源","细则":[{"键":"inv:wood","名称":"枯木","说明":"..."}]}]}'
  ].join('\n');

  const SYS_CAT = [
    '你是荒岛文字生存模拟 Olorua 的“资源分类与说明 AI”。你不参与游戏，也不修改任何数值。',
    '根据给出的实时资源/工具/容器/食物/设施列表，由你动态创建清晰的大类编号与名称（如 C1 基础资源、C2 食物与水源、C3 合成工具、C4 容器与穿戴、C5 营地与设施，可按需要新增），把每一条细则按给定的“键”原样归类。',
    '对于难以描述、组合自制、或有特殊状态的物品，请用较充足的字数（80–250 字）写清这是什么东西、有什么用途、当前处于什么状态，方便研究者观察。',
    '只输出一个 JSON：{"分类":[{"编号":"C1","名称":"基础资源","细则":[{"键":"原样键名","名称":"物品名","说明":"详细说明"}]}]}'
  ].join('\n');

  function snapKey(d) { return (d.world ? 'w' + logOf(d) : 's' + d.seed) + ':' + d.sid; }
  function logOf(d) {
    const isObj = !!(d.world && typeof d.world === 'object');
    const tag = d.rules_tag || d.tag || '';
    const run_id = d.run_id || (d.seed != null ? 'seed-' + d.seed : '');
    let lg = isObj ? logMap.get(d.world) : logs.find(x => !x.obj && x.seed === d.seed);
    if (!lg && isObj) {
      lg = [...logs].reverse().find(x => !x.obj && x.seed === d.seed && (x.tag || '') === tag);
      if (lg) { lg.obj = true; logMap.set(d.world, lg); }
    }
    if (!lg) {
      lg = { id: logs.length ? Math.max(...logs.map(x => x.id)) + 1 : 1, seed: d.seed, run_id, tag, at: new Date().toLocaleString(), obj: isObj };
      logs.push(lg);
      if (isObj) logMap.set(d.world, lg);
    }
    if (tag) lg.tag = tag;
    if (run_id && !lg.run_id) lg.run_id = run_id;
    return lg.id;
  }

  function caseText(r) {
    const prev = r.prev || {}, cur = r.cur || {}, rec = r.record || {};
    const stepNo = cur.step != null && isFinite(cur.step) ? cur.step : '?';
    const L = [
      `【索引】run_id=${r.run_id || cur.run_id || '?'} / sid=${r.sid || cur.sid || '?'} / step=${stepNo} / rules_tag=${r.rules_tag || cur.rules_tag || r.tag || '?'}`,
      `【时间】${when(cur.hour)}　【求生者】${cur.who || ''}　【步骤】第 ${stepNo} 步`,
      `【位置变化】${prev.pos ? `(${Math.round(prev.pos[0])},${Math.round(prev.pos[1])})` : '（开局）'} → (${Math.round((cur.pos || [0, 0])[0])},${Math.round((cur.pos || [0, 0])[1])})`,
      ...(cur.weather ? [`【本步天气】${cur.weather.label || '未知'}${cur.weather.rain_mm_h > 0 ? `（降雨 ${cur.weather.rain_mm_h} mm/h；集雨设施自然接雨涨水、枯木淋雨变湿，以及喝集雨坑水后同一步再叠加本步降雨补水导致快照高于 drink delta，均属正常物理变化与时序，不算凭空增加）` : '（火堆随时间自然烧柴、集雨设施无雨时自然蒸发/渗漏 0.01L 左右属正常物理变化）'}`] : []),
      `【动作】${rec.verb || ''}　【结果】${rec.outcome || ''}${rec.reason ? '（' + rec.reason + '）' : ''}　${rec.text || ''}`
    ];
    if (rec.ledger) {
      const ld = rec.ledger;
      if (ld.consume && ld.consume.length) L.push('【消耗账】' + ld.consume.map(x => `${x.label || x.key}${x.qty}${x.unit || ''}`).join('、'));
      if (ld.produce && ld.produce.length) L.push('【产出账】' + ld.produce.map(x => `${x.label || x.key}${x.qty}${x.unit || ''}`).join('、'));
      if (ld.waste && ld.waste.length) L.push('【废料账】' + ld.waste.map(x => `${x.label || x.key}${x.qty}${x.unit || ''}`).join('、'));
    }
    if (rec.state) L.push('【状态变化】' + JSON.stringify(rec.state).slice(0, 400));
    L.push(`【上一步随身】原料：${invText(prev.inventory)}；自制：${invText(prev.crafted)}；随身水：${prev.water_L || 0}L；柴湿：${+(prev.wood_wet || 0).toFixed(2)}`);
    L.push(`【当前随身】原料：${invText(cur.inventory)}；自制：${invText(cur.crafted)}；随身水：${cur.water_L || 0}L；柴湿：${+(cur.wood_wet || 0).toFixed(2)}`);
    L.push(`【上一步原地设施】${structText(prev.structures)}`);
    L.push(`【当前原地设施】${structText(cur.structures)}`);
    const live = liveEntries(cur);
    if (live.length) {
      L.push('【当前实时资源细则（键｜名称｜数量｜位置）】\n' + live.map(x => `- ${x.key} | ${x.name} | ${x.qty} | ${x.loc}${x.extra ? ' | ' + x.extra : ''}${x.hint ? ' | ' + x.hint : ''}`).join('\n'));
    }
    if (categories.length) {
      L.push('【已有大类编号】' + categories.map(c => `${c.id} ${c.name}`).join('、'));
    }
    return L.join('\n');
  }

  function parseJson(text) {
    let j = null;
    if (G.SimReferee && typeof G.SimReferee.looseParse === 'function') {
      try { j = G.SimReferee.looseParse(text); } catch { }
    }
    if (!j) { const m = String(text || '').match(/\{[\s\S]*\}/); if (m) try { j = JSON.parse(m[0]); } catch { } }
    return j;
  }

  function parse(text) {
    const t = String(text || '');
    let j = parseJson(t);
    if (!j) {
      // 兜底：模型回复被截断或“位置摘要/问题/建议”内含未转义双引号时，按字段锚点抽取判定与说明
      const vm = t.match(/["']?(?:判定|verdict)["']?\s*[:：]\s*["']?(错误|可疑|合理|wrong|doubt|suspicious|ok|correct)/i);
      if (vm) {
        const grab = (re) => {
          const m = t.match(re);
          return m ? m[1].trim().replace(/\\"/g, '"').replace(/["']?\s*[,}]?\s*$/, '').trim() : '';
        };
        j = {
          判定: vm[1],
          位置摘要: grab(/["']?(?:位置摘要|locations)["']?\s*[:：]\s*"([\s\S]*?)(?="\s*,\s*["']?(?:问题|problem|建议|advice|分类|categories|判定|verdict)["']?\s*[:：]|"\s*}\s*|$)/i),
          问题: grab(/["']?(?:问题|problem)["']?\s*[:：]\s*"([\s\S]*?)(?="\s*,\s*["']?(?:建议|advice|分类|categories|位置摘要|locations|判定|verdict)["']?\s*[:：]|"\s*}\s*|$)/i),
          建议: grab(/["']?(?:建议|advice)["']?\s*[:：]\s*"([\s\S]*?)(?="\s*,\s*["']?(?:分类|categories|问题|problem|位置摘要|locations|判定|verdict)["']?\s*[:：]|"\s*}\s*|$)/i)
        };
      }
    }
    const jv = j && (j.判定 || j.verdict);
    const jvs = jv != null ? String(jv).trim() : '';
    const status = /^(错误|wrong)$/i.test(jvs) ? 'wrong' : /^(可疑|doubt|suspicious)$/i.test(jvs) ? 'doubt' : /^(合理|ok|correct)$/i.test(jvs) ? 'ok' : 'doubt';
    const cats = j && (j.分类 || j.categories);
    return {
      status,
      loc: String((j && (j.位置摘要 || j.locations)) || '').slice(0, 300),
      problem: String((j && (j.问题 || j.problem)) || (j ? '' : '资源监管 AI 没按格式回答：' + t.slice(0, 120))).slice(0, 300),
      advice: String((j && (j.建议 || j.advice)) || '').slice(0, 300),
      categories: Array.isArray(cats) ? cats : null
    };
  }

  const isBad = r => r.status === 'doubt' || r.status === 'wrong';
  const ready = () => !!(cfg.base && cfg.model && (key || (P() && P().isLocalEndpoint(cfg.base))));
  const strHash = s => { let h = 2166136261; const t = String(s || ''); for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  const ckey = r => (cfg.model || '') + '|' + strHash(caseText(r));

  function enqueue(r) {
    const hit = cache[ckey(r)];
    if (hit) {
      Object.assign(r, { status: hit.status, loc: hit.loc, problem: hit.problem, advice: hit.advice, cached: true });
      saveData(); return paint();
    }
    if (!cfg.on) { r.status = 'skip'; r.problem = '资源监管已暂停'; saveData(); return paint(); }
    if (!ready()) { r.status = 'skip'; r.problem = '还没配置资源 AI（点设置选用主页 API，或展开手动填写）'; saveData(); return paint(); }
    r.status = 'queue'; queue.push(r);
    while (queue.length > 30) { const x = queue.shift(); x.status = 'skip'; x.problem = '排队太多，跳过'; }
    saveData(); paint(); pump();
  }

  function caller(maxTokens = 1400) {
    const p = P(), base = cfg.base.trim().replace(/\/+$/, ''), local = p.isLocalEndpoint(base);
    return p.makeCaller({ endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model: cfg.model.trim(), apiKey: local ? '' : key, local, maxTokens, thinking: false, temperature: 0 });
  }

  async function pump() {
    if (busy || !P()) return;
    busy = true;
    let ctrl = null;
    try {
      while (queue.length) {
        if (!cfg.on || !ready()) break;
        const myGen = gen;
        const r = queue.shift(); r.status = 'checking'; paint();
        ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        activeAbort = ctrl;
        try {
          const callFn = caller(2200);
          const res = await callFn([{ role: 'system', content: SYS }, { role: 'user', content: caseText(r) }], { maxTokens: 2200, ...(ctrl ? { signal: ctrl.signal } : {}) });
          if (myGen !== gen) continue;
          calls++; if (res.usage) { tokens += (res.usage.prompt_tokens || 0) + (res.usage.completion_tokens || 0); if (!callFn.local && G.Qwen4Meter) try { G.Qwen4Meter.record(res.usage, { model: cfg.model, local: false }); } catch { } }
          const parsed = parse(P().stripThinking(res.text));
          Object.assign(r, { status: parsed.status, loc: parsed.loc, problem: parsed.problem, advice: parsed.advice });
          if (parsed.categories) mergeCategories(parsed.categories);
          cache[ckey(r)] = { status: parsed.status, loc: parsed.loc, problem: parsed.problem, advice: parsed.advice };
          saveCacheBounded();
        } catch (e) { if (myGen !== gen) continue; r.status = 'error'; r.problem = '核对失败：' + String(e.message || e).slice(0, 120); }
        saveData();
        paint();
      }
    } finally { if (activeAbort === ctrl) activeAbort = null; busy = false; }
  }

  async function classifyNow() {
    if (catBusy || !P()) return;
    if (!ready()) { if (el && el.catMsg) el.catMsg.textContent = '先点 ⚙ 设置选用主页 API（或展开手动填写）。'; return; }
    const live = liveEntries(latestSnap);
    if (!live.length) { if (el && el.catMsg) el.catMsg.textContent = '当前还没有可分类的资源。'; return; }
    catBusy = true;
    const myGen = gen;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    catAbort = ctrl;
    if (el && el.catMsg) el.catMsg.textContent = `正在请 AI 归类 ${live.length} 项资源……`;
    try {
      const prompt = [
        categories.length ? '【已有大类（可沿用或新增）】' + categories.map(c => `${c.id} ${c.name}`).join('、') : '【已有大类】暂无，请从 C1 开始创建。',
        '【当前实时资源细则（键｜名称｜数量｜位置｜补充）】',
        ...live.map(x => `- ${x.key} | ${x.name} | ${x.qty} | ${x.loc}${x.extra ? ' | ' + x.extra : ''}${x.hint ? ' | ' + x.hint : ''}`)
      ].join('\n');
      const callFn = caller(3200);
      const res = await callFn([{ role: 'system', content: SYS_CAT }, { role: 'user', content: prompt }], { maxTokens: 3200, ...(ctrl ? { signal: ctrl.signal } : {}) });
      if (myGen !== gen) return;
      calls++; if (res.usage) { tokens += (res.usage.prompt_tokens || 0) + (res.usage.completion_tokens || 0); if (!callFn.local && G.Qwen4Meter) try { G.Qwen4Meter.record(res.usage, { model: cfg.model, local: false }); } catch { } }
      const j = parseJson(P().stripThinking(res.text));
      const cats = j && (j.分类 || j.categories);
      if (Array.isArray(cats)) {
        mergeCategories(cats);
        saveData();
        if (el && el.catMsg) el.catMsg.textContent = `已归类为 ${categories.length} 个大类。`;
      } else if (el && el.catMsg) el.catMsg.textContent = 'AI 返回格式不对，请重试。';
    } catch (err) {
      if (myGen !== gen) return;
      if (el && el.catMsg) el.catMsg.textContent = '归类失败：' + String(err.message || err).slice(0, 100);
    } finally {
      catAbort = null;
      catBusy = false;
      paint();
    }
  }

  if (typeof G.addEventListener === 'function') G.addEventListener('olorua:step', e => {
    const d = e.detail || {};
    const sk = snapKey(d), prev = prevSnap.get(sk) || null;
    const cur = {
      run_id: d.run_id || (d.seed != null ? 'seed-' + d.seed : ''),
      sid: d.sid || '', rules_tag: d.rules_tag || d.tag || '',
      hour: d.hour, step: d.step, who: d.who, pos: d.pos,
      inventory: d.inventory || {}, crafted: d.crafted || {},
      water_L: d.water_L || 0, wood_wet: d.wood_wet || 0,
      structures: d.structures || [], weather: d.weather || null
    };
    prevSnap.set(sk, cur);
    latestSnap = { ...cur, log: logOf(d), seed: d.seed, tag: cur.rules_tag };
    const r = { id: ++seq, log: latestSnap.log, run_id: cur.run_id, sid: cur.sid, rules_tag: cur.rules_tag, seed: d.seed, tag: cur.rules_tag, hour: d.hour, step: d.step, who: d.who, prev, cur, record: d.record || {}, status: 'wait' };
    recs.push(r);
    if (recs.length > 2000) { const i = recs.findIndex(x => !isBad(x)); recs.splice(i < 0 ? 0 : i, 1); }
    saveData();
    if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:resmon-change'));
    enqueue(r);
  });

  /* ---------- 导出 ---------- */
  const curLog = () => pick || (logs.length ? logs[logs.length - 1].id : 0);
  function bugReport(id) {
    const lg = logs.find(x => x.id === id);
    if (!lg) return '还没有资源记录。';
    const all = recs.filter(r => r.log === id), bad = all.filter(isBad).sort((a, b) => (a.step ?? 0) - (b.step ?? 0) || a.id - b.id);
    const L = [
      `# 资源监管 bug 清单 · 第 ${lg.id} 局（种子 ${lg.seed ?? '?'}）`,
      `- 规则标签：${lg.tag || '未知'}　导出时间：${new Date().toLocaleString()}　监管模型：${cfg.model || '未填'}`,
      `- 本局记录 ${all.length} 步：错误 ${all.filter(r => r.status === 'wrong').length}、可疑 ${all.filter(r => r.status === 'doubt').length}、合理 ${all.filter(r => r.status === 'ok').length}`,
      ''
    ];
    if (latestSnap && latestSnap.log === id) {
      const lp = latestSnap.pos || [0, 0];
      L.push('## 当前资源位置台账',
        `- 位置：(${Math.round(lp[0])}, ${Math.round(lp[1])})`,
        `- 随身原料：${invText(latestSnap.inventory)}`,
        `- 随身自制（工具/容器/穿戴/食物）：${invText(latestSnap.crafted)}`,
        `- 随身容器水：${latestSnap.water_L || 0} L`,
        `- 柴湿：${+(latestSnap.wood_wet || 0).toFixed(2)}`,
        `- 原地/营地设施：${structText(latestSnap.structures)}`, '');
    }
    if (!bad.length) L.push('本局没有标成“错误”或“可疑”的资源异常。');
    bad.forEach((r, i) => {
      L.push(`## ${i + 1}. 【${LABEL[r.status]}】第 ${r.step ?? '?'} 步 · ${when(r.hour)} · ${r.who || ''}`,
        `- 索引键：\`run_id=${r.run_id || (r.seed != null ? 'seed-' + r.seed : '?')}\` / \`sid=${r.sid || '?'}\` / \`step=${r.step ?? '?'}\` / \`rules_tag=${r.rules_tag || r.tag || '?'}\``,
        `- 动作：${(r.record && r.record.verb) || ''}（${(r.record && r.record.outcome) || ''}）`,
        `- 位置摘要：${r.loc || '（未填）'}`,
        `- 问题：${r.problem || '（未填）'}`,
        `- 建议：${r.advice || '（未填）'}`, '');
    });
    return L.join('\n');
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch { }
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { } ta.remove(); return ok;
  }

  /* ---------- 界面（左侧栏，与右侧监管裁判对称；2 张可切换小卡片；分类栏无限向下延伸） ---------- */
  const CSS = `
#resPanel{position:fixed;top:64px;left:12px;bottom:12px;width:min(360px,calc(100vw - 24px));z-index:900;display:flex;flex-direction:column;background:var(--card,#fff);color:var(--ink,#123);border:1px solid var(--line,#ccd);border-radius:var(--radius,6px);box-shadow:0 4px 16px #0000001a;font-size:.86rem;line-height:1.5}
:root[data-theme="cyber"] #resPanel{background:rgba(4,12,28,.93);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#resPanel[hidden],#resTab[hidden]{display:none}
#resPanel .rh{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--line,#ccd)}
#resPanel .rh b{font-size:.93rem}#resPanel .tag{font-size:.74rem;color:var(--mute,#678)}
#resPanel .rh .sp{flex:1}#resPanel button{font-size:.8rem;padding:2px 8px;cursor:pointer;border-radius:4px}
#resPanel .tabs{display:flex;gap:6px;padding:6px 10px;border-bottom:1px solid var(--line,#ccd);background:var(--sunk,#f4f7fa)}
#resPanel .tabs button{flex:1;padding:5px 8px;border:1px solid var(--line,#ccd);border-radius:4px;background:var(--card,#fff);color:var(--ink,#123);font-weight:500}
#resPanel .tabs button.on{background:var(--acc,#155e50);color:var(--acc-ink,#fff);border-color:var(--acc,#155e50)}
#resPanel .pane{flex:1;display:flex;flex-direction:column;min-height:0}
#resPanel .pane[hidden]{display:none}
#resPanel .cnt{padding:4px 10px;color:var(--mute,#678);font-size:.8rem;border-bottom:1px solid var(--line,#ccd)}
#resPanel .ledger{padding:6px 10px;border-bottom:1px solid var(--line,#ccd);background:var(--sunk,#f4f7fa);font-size:.8rem;max-height:130px;overflow:auto}
#resPanel .set{padding:6px 10px;border-bottom:1px solid var(--line,#ccd);display:flex;flex-direction:column;gap:5px;max-height:46vh;overflow:auto}
#resPanel .set[hidden]{display:none}#resPanel .set label{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#resPanel .set input[type=text],#resPanel .set input[type=password],#resPanel .set select{flex:1;min-width:120px}
#resPanel .lg{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:5px 10px;border-bottom:1px solid var(--line,#ccd)}#resPanel .lg select{flex:1;min-width:140px;font-size:.8rem}
#resPanel .lg .lm{width:100%;color:var(--mute,#678);font-size:.76rem}
#resPanel .list,#resPanel .catList{flex:1;overflow:auto;padding:8px 8px 20px}
#resPanel .catBar{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--line,#ccd);flex-wrap:wrap}
#resPanel .catBar .meta{flex:1;min-width:120px}
#resPanel .catGroup{border:1px solid var(--line,#ccd);border-radius:5px;margin:0 0 10px;background:var(--sunk,#f4f7fa);overflow:hidden}
#resPanel .catHead{display:flex;align-items:center;gap:6px;padding:6px 9px;background:var(--card,#fff);border-bottom:1px solid var(--line,#ccd);font-weight:600}
#resPanel .catId{display:inline-block;font-size:.74rem;padding:1px 6px;border-radius:3px;background:var(--acc,#155e50);color:var(--acc-ink,#fff);font-variant-numeric:tabular-nums}
#resPanel .catCnt{margin-left:auto;font-size:.74rem;color:var(--mute,#678);font-weight:400}
#resPanel .catItem{padding:7px 9px;border-top:1px dashed var(--line,#ccd)}
#resPanel .catItem:first-of-type{border-top:0}
#resPanel .catTop{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
#resPanel .catName{font-weight:600;font-size:.88rem}
#resPanel .catQty{margin-left:auto;font-variant-numeric:tabular-nums;font-size:.82rem;color:var(--acc,#12685b);font-weight:600}
#resPanel .catLoc{font-size:.76rem;color:var(--mute,#678);margin-top:2px}
#resPanel .catDesc{font-size:.81rem;line-height:1.6;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink,#123)}
#resPanel .it{border-left:3px solid var(--line,#ccd);background:var(--sunk,#f4f7fa);border-radius:6px;padding:6px 8px;margin:0 0 6px}
#resPanel .it.ok{border-left-color:var(--green,#2b7a4b)}#resPanel .it.doubt{border-left-color:var(--gold,#9a6400)}#resPanel .it.wrong{border-left-color:var(--warn,#c4552f)}
#resPanel .bd{display:inline-block;font-size:.72rem;border-radius:5px;padding:0 5px;margin-right:4px;background:var(--line,#ccd)}
#resPanel .ok .bd{background:var(--green-soft,#e3f1e7);color:var(--green,#2b7a4b)}#resPanel .doubt .bd{background:var(--gold-soft,#f8eed8);color:var(--gold,#9a6400)}#resPanel .wrong .bd{background:var(--warn-soft,#fbe9e1);color:var(--warn,#c4552f)}
#resPanel .meta{color:var(--mute,#678);font-size:.76rem}#resPanel .pb{margin-top:3px}#resPanel .empty{color:var(--mute,#678);text-align:center;margin-top:24px}
#resTab{position:fixed;left:0;top:45%;z-index:900;writing-mode:vertical-rl;padding:10px 5px;border:1px solid var(--line,#ccd);border-left:0;border-radius:0 8px 8px 0;background:var(--card,#fff);color:var(--ink,#123);cursor:pointer;font-size:.85rem;box-shadow:var(--shadow,0 4px 12px #0002)}
#resTab .n{writing-mode:horizontal-tb;display:inline-block;margin-top:6px;background:var(--warn,#c4552f);color:var(--acc-ink,#fff);border-radius:var(--radius,3px);padding:0 5px;font-size:.72rem;font-weight:700}
@media (min-width:1300px) and (max-width:1599px){body.res-open:not(.mon-open){padding-left:380px}}
@media (min-width:1600px){body.res-open{padding-left:380px}}
@media(max-width:1299px){
  header #resTab{position:static;writing-mode:horizontal-tb;white-space:nowrap;padding:5px 8px;border:1px solid var(--line);border-radius:9px;box-shadow:none}
  #resTab .n{margin:0 0 0 4px}
  #resPanel{top:10px;bottom:10px;left:10px;width:min(390px,calc(100% - 20px));overflow:auto}
  #resPanel .rh{position:sticky;top:0;z-index:1;background:var(--card)}
  #resPanel .list,#resPanel .catList{min-height:96px}
  #resPanel button{min-height:34px}
}
@media(max-width:1100px){
  :root body>header:has(#resTab):not(:has(#monTab)){grid-template-columns:minmax(0,1fr) auto auto}
  :root body>header:has(#resTab):not(:has(#monTab)) #resTab{grid-area:1/2}
  :root body>header:has(#resTab):not(:has(#monTab)) .uiWrap{grid-area:1/3}
}`;

  function build() {
    const stEl = document.createElement('style'); stEl.textContent = CSS; document.head.appendChild(stEl);
    const p = document.createElement('aside'); p.id = 'resPanel'; p.hidden = true; p.setAttribute('aria-label', '资源记录 AI');
    p.innerHTML = `<div class="rh"><button type="button" data-a="hide" title="收起到左边，随时可以再展开">收起</button><b>资源记录 AI</b><span class="tag">独立</span><span class="sp"></span><button type="button" data-a="set">设置</button></div>
<div class="set" hidden>
<label><input type="checkbox" data-k="on"> 开启资源 AI 核对与分类（关掉后仍保留本地台账）</label>
<label>模型 <input type="text" id="resModel" data-k="model" placeholder="点这里选模型"> <button type="button" data-a="test">测试</button></label>
<details><summary>手动填写 Key / 改来源或地址</summary>
<label>来源 <select data-k="prov"><option value="tongji">同济大学 AGI</option><option value="remote">在线 API（DeepSeek 等）</option><option value="ollama">本地 Ollama（免费）</option></select></label>
<label>接口地址 <input type="text" id="resBase" data-k="base"></label>
<label>独立 Key <input type="password" id="resKey" data-k="key" autocomplete="off"></label>
<label><input type="checkbox" data-k="keep"> 记住 Key（仅本机浏览器）</label>
</details>
<label><input type="checkbox" data-k="onlyBad"> 只显示可疑和错误</label>
<div><button type="button" data-a="export">导出 JSON</button> <button type="button" data-a="clear">清空列表</button> <button type="button" data-a="forget" title="清空检查结果缓存，下次遇到相同情况会重新调用 AI 检查（不删当前列表）">清空缓存</button></div>
<div class="msg meta"></div></div>
<div class="tabs" role="tablist">
  <button type="button" role="tab" data-tab="audit">异常监管</button>
  <button type="button" role="tab" data-tab="catalog">实时分类</button>
</div>
<div class="pane" data-pane="audit">
  <div class="cnt"></div>
  <div class="ledger"><b>当前资源位置台账</b><div class="ldBody meta">等待第一步结算…</div></div>
  <div class="lg"><select data-k="log"></select><button type="button" data-a="copyBugs">复制 bug 清单</button><button type="button" data-a="saveBugs">导出 .md</button><div class="lm"></div></div>
  <div class="list"></div>
</div>
<div class="pane" data-pane="catalog" hidden>
  <div class="catBar"><span class="catMsg meta">AI 按大类动态编号归类，往下拉可看全部。</span><button type="button" data-a="classify">AI 归类</button></div>
  <div class="catList"></div>
</div>`;
    const tab = document.createElement('button'); tab.type = 'button'; tab.id = 'resTab'; tab.title = '展开资源记录 AI 面板';
    tab.setAttribute('aria-controls', 'resPanel');
    tab.setAttribute('aria-expanded', 'false');
    document.body.append(p, tab);
    el = {
      p, tab, set: p.querySelector('.set'),
      tabs: [...p.querySelectorAll('[data-tab]')],
      panes: { audit: p.querySelector('[data-pane="audit"]'), catalog: p.querySelector('[data-pane="catalog"]') },
      cnt: p.querySelector('.cnt'), ld: p.querySelector('.ldBody'),
      sel: p.querySelector('[data-k="log"]'), lm: p.querySelector('.lg .lm'),
      list: p.querySelector('.list'), catList: p.querySelector('.catList'),
      catMsg: p.querySelector('.catMsg'), msg: p.querySelector('.msg')
    };

    const f = k => p.querySelector(`[data-k="${k}"]`);
    for (const k of ['on', 'keep', 'onlyBad']) f(k).checked = !!cfg[k];
    f('base').value = cfg.base; f('model').value = cfg.model; f('key').value = key;
    const syncProv = () => { const b = f('base').value.trim(); f('prov').value = P() && P().isLocalEndpoint(b) ? 'ollama' : /agi\.tongji\.edu\.cn/i.test(b) ? 'tongji' : 'remote'; f('key').disabled = f('prov').value === 'ollama'; };
    const store = () => {
      cfg.on = f('on').checked; cfg.keep = f('keep').checked; cfg.onlyBad = f('onlyBad').checked;
      cfg.base = f('base').value.trim(); cfg.model = f('model').value.trim();
      key = f('key').dataset.providerPending ? '' : f('key').value.trim();
      save(LS_CFG, cfg); if (cfg.keep && key) save(LS_KEY, key); else del(LS_KEY);
      syncProv();
    };
    f('key').addEventListener('input', store);
    f('key').addEventListener('providerselected', store);
    f('prov').addEventListener('change', () => { if (!f('prov').dataset.apiProfileApplying) { const v = PROV[f('prov').value]; if (v) { f('base').value = v[0]; f('model').value = v[1]; } } store(); });
    for (const k of ['on', 'keep', 'onlyBad', 'base', 'model', 'key']) f(k).addEventListener('change', () => { store(); paint(); if (cfg.on && ready() && queue.length) pump(); });
    f('log').addEventListener('change', () => { const lastId = logs.length ? logs[logs.length - 1].id : 0; pick = +f('log').value === lastId ? 0 : (+f('log').value || 0); if (el && el.lm) el.lm.textContent = ''; saveData(); paint(); });

    p.addEventListener('click', async e => {
      const tb = e.target && e.target.closest && e.target.closest('[data-tab]');
      if (tb) { cfg.tab = tb.dataset.tab === 'catalog' ? 'catalog' : 'audit'; save(LS_CFG, cfg); return paint(); }
      const actBtn = e.target && e.target.closest && e.target.closest('[data-a]');
      const a = actBtn && actBtn.dataset.a; if (!a) return;
      if (a === 'set') el.set.hidden = !el.set.hidden;
      else if (a === 'hide') { setOpen(false); tab.focus(); }
      else if (a === 'classify') classifyNow();
      else if (a === 'copyBugs') {
        const id = curLog(); if (!id) { el.lm.textContent = '还没有资源记录：开始跑局后才有。'; return; }
        const ok = await copyText(bugReport(id)); el.lm.textContent = ok ? '已复制资源记录清单。' : '复制失败，请点“导出 .md”。';
      } else if (a === 'saveBugs') {
        const id = curLog(); if (!id) { el.lm.textContent = '还没有资源记录：开始跑局后才有。'; return; }
        const md = bugReport(id), lg = logs.find(x => x.id === id);
        const url = URL.createObjectURL(new Blob(['\uFEFF' + md], { type: 'text/markdown;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `资源监管bug清单_种子${lg ? lg.seed : 'x'}_${new Date().toISOString().slice(0, 10)}.md`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        el.lm.textContent = `已导出第 ${id} 局的资源 bug 清单。`;
      } else if (a === 'export') {
        if (!recs.length && !categories.length) { el.msg.textContent = '还没有资源记录可导出。'; return; }
        const url = URL.createObjectURL(new Blob([JSON.stringify({ 导出时间: new Date().toLocaleString(), 独立模型: cfg.model, 当前台账: latestSnap, 分类目录: categories, 记录: recs }, null, 2)], { type: 'application/json;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `资源监管记录_${new Date().toISOString().slice(0, 10)}.json`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        el.msg.textContent = `已导出 ${recs.length} 条资源监管记录。`;
      } else if (a === 'clear') { if (!recs.length && !logs.length && !categories.length) return; if (!confirm('清空列表和已保存的资源监管记录？')) return; clearAll(); }
      else if (a === 'forget') { for (const k in cache) delete cache[k]; save(LS_CACHE, cache); el.msg.textContent = '已忘掉旧结论。'; }
      else if (a === 'test') {
        store(); if (!ready()) { el.msg.textContent = '请先选用主页 API 并选好模型（或展开手动填写）。'; return; }
        if (!P()) { el.msg.textContent = '缺少策略模块 SimPolicies。'; return; }
        actBtn.disabled = true;
        el.msg.textContent = '正在测试……';
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : 0;
        try { const res = await caller(40)([{ role: 'user', content: '只回答：好' }], { maxTokens: 20, json: false, ...(ctrl ? { signal: ctrl.signal } : {}) }); el.msg.textContent = '连接正常：' + String(P().stripThinking(res.text)).slice(0, 30); }
        catch (err) { el.msg.textContent = (err && err.name === 'AbortError') ? '连接超时（15s）' : '连接失败：' + String(err.message || err).slice(0, 100); }
        finally { if (timer) clearTimeout(timer); actBtn.disabled = false; }
      }
    });
    tab.addEventListener('click', () => { setOpen(true); p.querySelector('[data-a="hide"]').focus(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el.p.hidden && !e.defaultPrevented && !document.querySelector('dialog[open]')) { setOpen(false); tab.focus(); } });
    syncProv();
    if (G.ModelPicker) try { G.ModelPicker.attach('resModel', 'resBase'); } catch { }
    const narrow = window.matchMedia('(max-width:1299px)');
    function dock() {
      const host = narrow.matches ? document.querySelector('header') : document.body;
      (host || document.body).append(tab);
      setOpen(!narrow.matches && cfg.open, false);
    }
    narrow.addEventListener('change', dock);
    dock();
  }

  function setOpen(v, remember = true) {
    isOpen = !!v;
    const isNarrow = window.matchMedia('(max-width:1299px)').matches;
    const needMutex = window.matchMedia('(max-width:1599px)').matches;
    if (isOpen && needMutex && G.Monitor && typeof G.Monitor.open === 'function') {
      try { G.Monitor.open(false, false); } catch { }
    }
    if (!isOpen && el && el.p && el.p.contains(document.activeElement)) { try { el.tab.focus(); } catch { } }
    if (remember && !isNarrow) { cfg.open = isOpen; save(LS_CFG, cfg); }
    if (!el) return;
    el.p.hidden = !isOpen;
    el.tab.hidden = isOpen;
    el.tab.setAttribute('aria-expanded', String(isOpen));
    document.body.classList.toggle('res-open', isOpen);
    paint();
  }
  function openSettings() {
    setOpen(true);
    if (el && el.set) el.set.hidden = false;
  }

  function paintCatalog() {
    el.catList.textContent = '';
    const live = liveEntries(latestSnap);
    if (!live.length) {
      const d = document.createElement('div'); d.className = 'empty';
      d.textContent = '等待第一步结算后，这里会按大类实时列出每一项资源、工具、容器、食物和设施，向下无限延伸。';
      el.catList.appendChild(d);
      return;
    }
    const byKey = new Map(live.map(x => [x.key, x]));
    const placed = new Set();
    const groups = [];
    for (const c of categories) {
      const items = [];
      for (const [k, meta] of Object.entries(c.items || {})) {
        const cur = byKey.get(k);
        if (!cur) continue;
        placed.add(k);
        items.push({ ...cur, aiName: meta.name, aiDesc: meta.desc });
      }
      if (items.length) groups.push({ id: c.id, name: c.name, items });
    }
    const rest = live.filter(x => !placed.has(x.key));
    if (rest.length) {
      groups.push({ id: categories.length ? '待归' : 'C0', name: categories.length ? '待 AI 归类（新获得）' : '实时捕捉（待 AI 分类）', items: rest });
    }
    for (const g of groups) {
      const box = document.createElement('div'); box.className = 'catGroup';
      const head = document.createElement('div'); head.className = 'catHead';
      const idEl = document.createElement('span'); idEl.className = 'catId'; idEl.textContent = g.id;
      const nmEl = document.createElement('span'); nmEl.textContent = g.name;
      const ctEl = document.createElement('span'); ctEl.className = 'catCnt'; ctEl.textContent = `${g.items.length} 项`;
      head.append(idEl, nmEl, ctEl);
      box.appendChild(head);
      for (const it of g.items) {
        const row = document.createElement('div'); row.className = 'catItem';
        const top = document.createElement('div'); top.className = 'catTop';
        const nm = document.createElement('span'); nm.className = 'catName'; nm.textContent = it.aiName || it.name;
        const qt = document.createElement('span'); qt.className = 'catQty'; qt.textContent = it.qty;
        top.append(nm, qt);
        const loc = document.createElement('div'); loc.className = 'catLoc'; loc.textContent = it.loc + (it.extra ? ' · ' + it.extra : '');
        row.append(top, loc);
        const descText = it.aiDesc || it.hint || '';
        if (descText) {
          const ds = document.createElement('div'); ds.className = 'catDesc'; ds.textContent = descText;
          row.appendChild(ds);
        }
        box.appendChild(row);
      }
      el.catList.appendChild(box);
    }
  }

  function paint() {
    if (!el) return;
    const n = { ok: 0, doubt: 0, wrong: 0 }; for (const r of recs) if (n[r.status] != null) n[r.status]++;
    const bad = n.doubt + n.wrong;
    el.tab.textContent = '资源记录';
    if (bad) { const sp = document.createElement('span'); sp.className = 'n'; sp.textContent = bad; el.tab.appendChild(sp); }
    if (!isOpen || el.p.hidden) return;
    for (const b of el.tabs) {
      const on = b.dataset.tab === cfg.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    el.panes.audit.hidden = cfg.tab !== 'audit';
    el.panes.catalog.hidden = cfg.tab !== 'catalog';
    if (cfg.tab === 'catalog') return paintCatalog();

    el.cnt.textContent = `合理 ${n.ok} · 可疑 ${n.doubt} · 错误 ${n.wrong}${queue.length ? ` · 排队 ${queue.length}` : ''}　|　调用 ${calls} 次，约 ${tokens} tokens`;
    if (latestSnap) {
      const lp = latestSnap.pos || [0, 0];
      el.ld.textContent = `位置 (${Math.round(lp[0])},${Math.round(lp[1])})｜随身原料：${invText(latestSnap.inventory)}｜自制：${invText(latestSnap.crafted)}｜水：${latestSnap.water_L || 0}L｜柴湿：${+(latestSnap.wood_wet || 0).toFixed(2)}｜原地设施：${structText(latestSnap.structures)}`;
    } else el.ld.textContent = '等待第一步结算…';
    const cur = curLog();
    if (el.sel.dataset.logs != logs.length || el.sel.dataset.cur != cur || el.sel.dataset.n != recs.length || el.sel.dataset.bad != bad) {
      el.sel.textContent = '';
      if (!logs.length) { const o = document.createElement('option'); o.textContent = '（还没有记录）'; o.value = 0; el.sel.appendChild(o); }
      const byLog = new Map();
      for (const r of recs) {
        const x = byLog.get(r.log) || { total: 0, bad: 0 };
        x.total++; if (isBad(r)) x.bad++; byLog.set(r.log, x);
      }
      for (const lg of logs) { const o = document.createElement('option'); const st = byLog.get(lg.id) || { total: 0, bad: 0 }; o.value = lg.id; o.textContent = `第 ${lg.id} 局 · 种子 ${lg.seed ?? '?'} · ${st.total} 步 · 问题 ${st.bad}`; el.sel.appendChild(o); }
      el.sel.value = cur; el.sel.dataset.logs = logs.length; el.sel.dataset.cur = cur; el.sel.dataset.n = recs.length; el.sel.dataset.bad = bad;
    }
    el.list.textContent = '';
    const show = recs.filter(r => (!cur || r.log === cur) && (!cfg.onlyBad || isBad(r))).slice(-80).reverse();
    if (!show.length) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = recs.length ? '没有可疑或错误的资源记录。' : '开始跑局后，每步资源位置与异常检查都会出现在这里。'; el.list.appendChild(d); return; }
    const frag = document.createDocumentFragment();
    for (const r of show) {
      const d = document.createElement('div'); d.className = 'it ' + r.status;
      const h = document.createElement('div');
      const bd = document.createElement('span'); bd.className = 'bd'; bd.textContent = LABEL[r.status] + (r.cached ? '（沿用）' : '');
      const m = document.createElement('span'); m.className = 'meta'; m.textContent = `第${r.step ?? '?'}步 · ${when(r.hour)} · ${r.who || ''}`;
      h.append(bd, m);
      const q = document.createElement('div'); q.textContent = '动作：' + ((r.record && r.record.verb) || '') + '（' + ((r.record && r.record.outcome) || '') + '）';
      d.append(h, q);
      if (r.loc) { const loc = document.createElement('div'); loc.className = 'meta'; loc.textContent = '位置：' + r.loc; d.appendChild(loc); }
      if (r.problem || r.advice) { const pb = document.createElement('div'); pb.className = 'pb'; pb.textContent = (r.problem ? '问题：' + r.problem : '') + (r.advice ? (r.problem ? '　' : '') + '建议：' + r.advice : ''); d.appendChild(pb); }
      frag.appendChild(d);
    }
    el.list.appendChild(frag);
  }

  if (G.document) {
    if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', build);
    else build();
  }
  G.ResourceMonitor = { records: () => recs.slice(), logs: () => logs.slice(), categories: () => categories.slice(), liveEntries, bugReport, parse, caseText, open: setOpen, openSettings, clearAll };
})(globalThis);
