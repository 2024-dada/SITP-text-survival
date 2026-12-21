/* 候选物品校验器：Crafting（提示词 A）和批量生产（提示词 B）共用同一份逻辑。
   浏览器用 <script src="shared/validate.js"> 挂到 window.CandidateValidator；
   Node 用 require('./crafting/shared/validate.js')。输入候选条目和 catalog.json，输出 errors / warnings。
   错误 = 不合格（字段缺、原料/工具不存在、单位错、循环依赖、没基用到、超 HARD、编号撞）；
   警告 = 偏离合理范围表，交审查员和人看，不拦截导出。 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CandidateValidator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const OP_ALLOWED = ['make', 'build', 'use', 'gather', 'water', 'scout', 'hunt', 'eat'];
  const NEEDS_ALLOWED = ['fire', 'sun', 'dry', 'daylight', 'shore', 'woods', 'camp', 'rack:dry', 'rack:smoke', 'hearth', 'rain', 'dawn', 'night_ok'];
  const STRUCT_FIELDS = { effect: ['fire', 'hearth', 'trap', 'rack', 'catch'], rack: ['dry', 'smoke'] };
  const WEAR_LIMITS = { sun_shade: [0, 0.8], rainproof: [0, 0.8], guard: [0, 0.5] };
  const USE_KINDS = ['fuel', 'collect', 'fill', 'drink_carried', 'drink_catch', 'dry_clothes', 'soak', 'rain_fill', 'dry_wood'];
  const STATUSES = ['候选', 'AI已复核', '组内已确认', '已并入主站'];

  const num = v => typeof v === 'number' && isFinite(v);
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const keys = o => isObj(o) ? Object.keys(o) : [];

  function makeReport() {
    return {
      errors: [], warnings: [],
      error(m, at) { this.errors.push({ message: m, at: at || '' }); },
      warn(m, at) { this.warnings.push({ message: m, at: at || '' }); },
      get ok() { return this.errors.length === 0; }
    };
  }

  /* candidate 的格式（一个条目 = 一件物品 + 至少一条用到它的基）：
     {
       id: 'M33', op: 'make', name: '做竹筒',
       hours: 0.5, met: 2.5, success: 0.7, injury: 0,
       in: { wood: 1 }, out: { 竹筒: 1 }, tools: [], needs: [], note: '……模拟设定',
       item: { 竹筒: { kind: 'container', unit: '个', L: 0.5 } },   // 新物品定义（可选，已在主站的可以不写）
       struct: { 竹架: { effect: 'rack', rack: 'dry' } },           // 新设施定义（build 时）
       gap: null                                                    // 主站结算不了的效果写这里，不硬凑
     }
     batch 可以是单个条目或条目数组。 */
  function validate(candidate, catalog, ranges) {
    const rep = makeReport();
    const list = Array.isArray(candidate) ? candidate : [candidate];
    catalog = catalog || {};
    ranges = ranges || {};
    const items = catalog.items || {}, rawItems = catalog.rawItems || {}, structs = catalog.structs || {};
    const hard = catalog.hard || {}, bases = catalog.bases || [], prefixes = catalog.prefixes || {};
    const knownItem = k => Object.prototype.hasOwnProperty.call(items, k) || Object.prototype.hasOwnProperty.call(rawItems, k);
    const declaredItem = new Set();
    const declaredDefs = {};
    const declaredStruct = new Set();
    const producedByBase = new Set();
    const usedByBase = new Set();

    // 先扫一遍所有条目的 item / struct 定义，后面的基可以先用前面或后面条目声明的物品（批次内顺序不影响）
    for (const c of list) {
      if (!isObj(c)) continue;
      for (const k of keys(c.item)) {
        declaredItem.add(k);
        if (isObj(c.item[k])) { declaredDefs[k] = c.item[k]; if (c.item[k].kind === 'wear') usedByBase.add(k); }
      }
      for (const k of keys(c.struct)) declaredStruct.add(k);
    }
    for (const c of list) {
      const at = c && c.id ? '基 ' + c.id : '条目';
      if (!isObj(c)) { rep.error('条目必须是对象', at); continue; }

      // 新增物品/设施定义先登记，供后面的基引用
      for (const k of keys(c.item)) {
        declaredItem.add(k);
        const d = c.item[k];
        if (!isObj(d)) rep.error('物品 ' + k + ' 的定义必须是对象', at);
        else {
          declaredDefs[k] = d;
          if (d.status != null && !STATUSES.includes(d.status)) rep.error('物品 ' + k + ' 的 status 不在四档（候选/AI已复核/组内已确认/已并入主站）：' + d.status, at);
          if (d.kind === 'wear') usedByBase.add(k); // 穿戴物品由主站 warmth() 按 kind=wear 自动生效，不需要单独基引用
          if (!['food', 'tool', 'container', 'material', 'wear'].includes(d.kind)) rep.error('物品 ' + k + ' 的 kind 无效：' + d.kind, at);
          if (!d.unit) rep.error('物品 ' + k + ' 缺 unit', at);
          if (d.kind === 'food' && !num(d.kcal)) rep.error('食物 ' + k + ' 缺 kcal', at);
          if (d.kind === 'container' && !num(d.L)) rep.error('容器 ' + k + ' 缺 L（容量）', at);
          if (d.kind === 'wear') {
            for (const [wf, [lo, hi]] of Object.entries(WEAR_LIMITS)) {
              if (d[wf] != null && (!num(d[wf]) || d[wf] < lo || d[wf] > hi)) rep.error('穿戴物 ' + k + ' 的 ' + wf + ' 应在 ' + lo + '–' + hi + ' 之间', at);
            }
          }
        }
      }
      for (const k of keys(c.struct)) declaredStruct.add(k);

      // 1. 字段齐全
      for (const f of ['id', 'op', 'name']) if (!c[f]) rep.error('缺字段 ' + f, at);
      if (!OP_ALLOWED.includes(c.op)) rep.error('op 不在菜单里：' + c.op + '（想要的效果主站结算不了就写进 gap，不要硬凑）', at);
      if (!/^[A-Z]+\d{2,3}$/.test(String(c.id || ''))) rep.error('编号格式应为字母前缀+两位或三位数字，如 M33 或 M100；收到 ' + c.id, at);
      for (const f of ['hours', 'met', 'success', 'injury']) if (!num(c[f])) rep.error('缺数字字段 ' + f, at);
      if (!isObj(c.in)) rep.error('缺 in（原料）对象', at);
      if (!isObj(c.out)) rep.error('缺 out（产出）对象', at);
      if (c.tools != null && !Array.isArray(c.tools)) rep.error('tools 必须是数组', at);
      if (c.needs != null && !Array.isArray(c.needs)) rep.error('needs 必须是数组', at);

      // 2. 原料 / 工具 / 设施存在性
      for (const k of keys(c.in)) {
        if (!knownItem(k) && !declaredItem.has(k)) rep.error('原料不存在于主站：' + k + '（岛上没有的原料要写进缺口清单，不要自己加）', at);
        if (!num(c.in[k]) || c.in[k] <= 0) rep.error('原料 ' + k + ' 的量必须是正数', at);
        if (hard.amount_max != null && c.in[k] > hard.amount_max) rep.error('原料 ' + k + ' 超过一次上限 ' + hard.amount_max, at);
      }
      for (const k of keys(c.out)) {
        if (!knownItem(k) && !declaredItem.has(k)) rep.error('产出物品未在 item 里定义，也不在主站：' + k, at);
        if (!num(c.out[k]) || c.out[k] <= 0) rep.error('产出 ' + k + ' 的量必须是正数', at);
        producedByBase.add(k);
      }
      for (const t of (c.tools || [])) {
        if (!knownItem(t) && !declaredItem.has(t)) rep.error('工具不存在于主站：' + t, at);
        usedByBase.add(t);
      }
      for (const k of keys(c.in)) usedByBase.add(k);
      if (c.op === 'eat' && c.food) usedByBase.add(c.food); // 吃基的 food 字段也算用到该食物
      if (c.struct) {
        const sn = typeof c.struct === 'string' ? c.struct : Object.keys(c.struct)[0];
        if (!Object.prototype.hasOwnProperty.call(structs, sn) && !declaredStruct.has(sn)) rep.error('设施不存在于主站：' + sn, at);
        if (isObj(c.struct[sn])) {
          const sd = c.struct[sn];
          for (const [f, v] of Object.entries(sd)) {
            if (STRUCT_FIELDS[f] && !STRUCT_FIELDS[f].includes(v)) rep.error('设施字段 ' + f + ' 的值无效：' + v, at);
            if (f === 'sleep_bonus' && (!num(v) || v < 0 || v > 0.3)) rep.error('设施字段 sleep_bonus 应在 0–0.3 之间', at);
          }
        }
      }
      if (c.status != null && !STATUSES.includes(c.status)) rep.error('status 不在四档（候选/AI已复核/组内已确认/已并入主站）：' + c.status, at);
      if (c.op === 'use' && c.kind && !USE_KINDS.includes(c.kind)) rep.error('use 的 kind 不在菜单里：' + c.kind, at);
      for (const n of (c.needs || [])) if (!NEEDS_ALLOWED.includes(n)) rep.error('needs 不在菜单里：' + n, at);

      // 3. 单位（不允许克/毫升）：检查 item 的 unit 字段和 note 里的独立单位词
      const badUnit = /(?:^|[^千])克|(?<![a-zA-Z])g(?![a-zA-Z])|毫升|(?<![a-zA-Z])ml(?![a-zA-Z])/i;
      for (const [k, d] of Object.entries(c.item || {})) {
        if (isObj(d) && d.unit && badUnit.test(String(d.unit))) rep.error('物品 ' + k + ' 的单位用了主站不用的单位：' + d.unit + '（主站用 kg 或 个/把/根）', at);
      }
      if (badUnit.test(String(c.note || ''))) rep.error('note 里用了主站不用的单位（克/g/ml/毫升）', at);

      // 4. 循环依赖：同一个基里 in 和 out 有同名物品（自己变成自己）
      for (const k of keys(c.in)) if (Object.prototype.hasOwnProperty.call(c.out || {}, k)) rep.error('循环依赖：' + k + ' 同时出现在 in 和 out', at);

      // 5. HARD 硬上限
      if (hard.hours_min != null && c.hours < hard.hours_min) rep.error('耗时低于世界步长 ' + hard.hours_min + ' h', at);
      if (hard.hours_max != null && c.hours > hard.hours_max) rep.error('耗时超过一次上限 ' + hard.hours_max + ' h', at);
      if (hard.met_min != null && c.met < hard.met_min) rep.error('MET 低于下限 ' + hard.met_min, at);
      if (hard.met_max != null && c.met > hard.met_max) rep.error('MET 超过上限 ' + hard.met_max, at);
      if (hard.success_min != null && c.success < hard.success_min) rep.error('成功率低于 ' + hard.success_min, at);
      if (hard.success_max != null && c.success > hard.success_max && c.op !== 'eat') rep.error('成功率超过硬上限 ' + hard.success_max, at);
      if (hard.injury_max != null && c.injury > hard.injury_max) rep.error('受伤率超过硬上限 ' + hard.injury_max, at);
      if (c.op === 'gather' && c.mult != null && hard.harvest_mult_tool != null && c.mult > hard.harvest_mult_tool) rep.error('采集倍数超过硬上限 ' + hard.harvest_mult_tool, at);

      // 6. 编号撞号
      const p = String(c.id || '').match(/^[A-Z]+/);
      if (p && prefixes[p[0]] != null && parseInt(String(c.id).slice(p[0].length), 10) <= prefixes[p[0]]) {
        rep.error('编号 ' + c.id + ' 与主站现有编号冲突（该前缀最大 ' + p[0] + prefixes[p[0]] + '）', at);
      }
      const seen = new Set();
      for (const x of list) { if (seen.has(x.id)) rep.error('本批次编号重复：' + x.id, at); seen.add(x.id); }

      // 7. note 写明模拟设定
      if (!c.note || !/模拟设定/.test(c.note)) rep.warn('note 建议写明‘模拟设定’', at);

      // 8. 合理范围警告
      const chk = (field, v) => {
        const r = ranges[field];
        if (!r || !num(v)) return;
        if (r.min != null && v < r.min) rep.warn(field + ' ' + v + ' 低于常见区间 ' + r.min + '–' + r.max, at);
        if (r.max != null && v > r.max) rep.warn(field + ' ' + v + ' 高于常见区间 ' + r.min + '–' + r.max, at);
      };
      chk('hours', c.hours); chk('met', c.met); if (c.op !== 'eat') chk('success', c.success); chk('injury', c.injury);
      if (c.op === 'gather') chk('gather_mult', c.mult);
      if (c.op === 'build' && c.struct) {
        const sd = isObj(c.struct) ? Object.values(c.struct)[0] : null;
        if (sd && sd.effect === 'trap') chk('trap_p_h', sd.p_h);
        if (sd && sd.effect === 'catch') { chk('catch_area_m2', sd.area_m2); chk('catch_cap_L', sd.cap_L); }
        if (sd && sd.effect === 'fire') chk('fire_fuel_max', sd.fuel_max);
      }
    }

    // 9. 至少有一个基用到每件新物品（当工具或原料）
    for (const k of declaredItem) {
      if (!usedByBase.has(k)) rep.error('物品 ' + k + ' 没有任何基用到它（只被产出、没人用 = 没用，不合格）', k);
    }
    // 10. 产出物品若既不在主站也不在本批次产出，视为孤儿已在上面查过；这里查新物品是否有人产出
    for (const k of declaredItem) {
      if (!producedByBase.has(k) && !knownItem(k)) rep.error('新物品 ' + k + ' 没有做法（没有基产出它）', k);
    }

    // 11. 质量账（模拟设定单位质量）：make 成品 ≤ 原料；fuel 的 fuel_kg ≤ 烧掉物品质量
    const um = (ranges && ranges.unit_mass) || { raw: {}, items: {} };
    const massOf = k => {
      if (rawItems[k]) return um.raw && num(um.raw[k]) ? um.raw[k] : undefined;
      if (declaredDefs[k] && num(declaredDefs[k].kg)) return declaredDefs[k].kg;
      if (items[k] && num(items[k].kg)) return items[k].kg;
      if (um.items && num(um.items[k])) return um.items[k];
      return undefined;
    };
    for (const c of list) {
      if (!isObj(c)) continue;
      const at = c.id ? '基 ' + c.id : '条目';
      if (c.op === 'make') {
        let inM = 0, outM = 0, known = true;
        for (const [k, v] of Object.entries(c.in || {})) { const m = massOf(k); if (!num(m)) { known = false; break; } inM += m * v; }
        for (const [k, v] of Object.entries(c.out || {})) { const m = massOf(k); if (!num(m)) { known = false; break; } outM += m * v; }
        if (known && inM > 0) {
          if (outM > inM + 1e-9) rep.error('质量账不平：成品 ' + outM.toFixed(3) + ' kg 比原料 ' + inM.toFixed(3) + ' kg 还重（不能凭空造物）', at);
          else if (outM / inM < 0.15) rep.warn('成品只占原料质量 ' + (outM / inM).toFixed(2) + '，废料偏多，检查数量', at);
        }
      }
      if (c.op === 'use' && c.kind === 'fuel' && num(c.fuel_kg)) {
        let inM = 0, known = true;
        for (const [k, v] of Object.entries(c.in || {})) { const m = massOf(k); if (!num(m)) { known = false; break; } inM += m * v; }
        if (known && c.fuel_kg > inM + 1e-9) rep.error('当柴烧的 fuel_kg=' + c.fuel_kg + ' 比用掉的东西（' + inM.toFixed(3) + ' kg）还重', at);
      }
      // 热量守恒（加工不凭空多出热量）：仅在全部原料和全部产出都标了 kcal 时核对
      if (c.op === 'make') {
        const kcalOf = k => {
          const d = declaredDefs[k] || items[k] || rawItems[k];
          return d && num(d.kcal) ? d.kcal : undefined;
        };
        const inKeys = Object.keys(c.in || {}), outKeys = Object.keys(c.out || {});
        if (inKeys.length && outKeys.length) {
          let inK = 0, outK = 0, allIn = true, allOut = true;
          for (const k of inKeys) { const kc = kcalOf(k); if (!num(kc)) { allIn = false; break; } inK += kc * c.in[k]; }
          for (const k of outKeys) { const kc = kcalOf(k); if (!num(kc)) { allOut = false; break; } outK += kc * c.out[k]; }
          if (allIn && allOut && outK > inK + 1) rep.error('热量不守恒：成品 ' + Math.round(outK) + ' kcal 比原料 ' + Math.round(inK) + ' kcal 还高（加工不凭空增热）', at);
        }
      }
    }

    // 12. 近似重复：同 op、同原料/产物（或同设施/同资源/同 use kind/同食物）的基，没写 vs 就发警告
    const norm = o => JSON.stringify(Object.keys(o || {}).sort().map(k => [k, o[k]]));
    const sig = b => [b.op, norm(b.in), norm(b.out), typeof b.struct === 'string' ? b.struct : (b.struct ? Object.keys(b.struct)[0] : ''), b.rid || '', b.kind || '', b.food || ''].join('|');
    const allBases = (catalog.bases || []).concat(list.filter(isObj));
    for (const c of list) {
      if (!isObj(c)) continue;
      const at = c.id ? '基 ' + c.id : '条目';
      for (const e of allBases) {
        if (e === c) continue;
        if (sig(e) === sig(c)) {
          if (!c.vs) rep.warn('与 ' + (e.id || '同批基') + ' ' + (e.name || '') + ' 结构接近（同 op、同原料/产物或设施，只差工具或数字），请在 vs 写明差异', at);
          break;
        }
      }
    }
    return rep;
  }

  /* 查重：输入一句话，返回 已有 / 相似 / 没有 三档。纯本地规则，不调模型。
     相似度用名称/别名命中 + 字段重合；阈值可用 opts.threshold 调。 */
  function dedupe(query, catalog, aliasTable, opts) {
    opts = opts || {};
    const threshold = opts.threshold != null ? opts.threshold : 0.45;
    catalog = catalog || {}; aliasTable = aliasTable || {};
    const bases = catalog.bases || [], items = catalog.items || {};
    const q = String(query || '').trim().toLowerCase();
    const found = [];
    for (const [name, alts] of Object.entries(aliasTable)) {
      const all = [name].concat(Array.isArray(alts) ? alts : []);
      if (all.some(a => q === String(a).toLowerCase())) found.push({ name, why: '名称/别名完全相同', exact: true });
      else if (all.some(a => String(a).toLowerCase().includes(q) || q.includes(String(a).toLowerCase()))) found.push({ name, why: '名称/别名部分包含', exact: false });
    }
    for (const k of Object.keys(items)) {
      if (q.includes(k.toLowerCase()) || k.toLowerCase().includes(q)) found.push({ name: k, why: '与主站物品名重合', exact: q === k.toLowerCase() });
    }
    if (found.some(f => f.exact)) return { level: '已有', matches: found.filter(f => f.exact), query };
    // 相似：按 op 和原料/工具重合粗判
    const qChars = new Set(q.split(''));
    const similar = bases.map(b => {
      const s = (b.name + ' ' + Object.keys(b.in || {}).join(' ') + ' ' + (b.tools || []).join(' ')).toLowerCase();
      let hit = 0;
      for (const ch of qChars) if (ch.trim() && s.includes(ch)) hit++;
      const score = qChars.size ? hit / qChars.size : 0;
      return { id: b.id, name: b.name, op: b.op, score: Math.round(score * 100) / 100, why: '用途/原料/工具接近' };
    }).filter(x => x.score >= threshold).sort((a, b) => b.score - a.score).slice(0, 6);
    if (found.length || similar.length) return { level: '相似', matches: found.concat(similar), query };
    return { level: '没有', matches: [], query };
  }

  return { validate, dedupe, makeReport, OP_ALLOWED, NEEDS_ALLOWED, USE_KINDS, STRUCT_FIELDS };
});
