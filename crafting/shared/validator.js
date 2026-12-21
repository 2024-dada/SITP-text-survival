/* Olorua 候选物品库共用校验器（草案，2026-12-21）
   同一份逻辑给两处用：
     1) 命令行：candidates/validate-cli.mjs（接入 node tools/check-all.mjs）
     2) 浏览器：Crafting 页面用 <script src="../candidates/validator.js"> 后读 window.CandidateValidator
   主站数据（ITEMS / STRUCTS / BASES / HARVEST / HARD）由调用方传入，本文件不读文件、不联网。
   校验结果分三级：errors（必须清零）、warnings（逐条解释，可由组长决定放行）、infos（提示）。 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CandidateValidator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = 'candidates-validator-0.1';
  var STATUSES = ['候选', 'AI已复核', '组内已确认', '已并入主站'];
  var OPS = ['make', 'build', 'use', 'gather', 'water', 'scout', 'hunt', 'eat'];
  var PREFIX = { make: 'M', build: 'S', use: 'U', gather: 'G', water: 'W', scout: 'X', hunt: 'H', eat: 'E' };
  var NEEDS = ['fire', 'sun', 'dry', 'daylight', 'shore', 'woods', 'camp', 'rack:dry', 'rack:smoke', 'hearth', 'rain', 'dawn', 'night_ok'];
  var USE_KINDS = ['fuel', 'collect', 'fill', 'drink_carried', 'drink_catch', 'dry_clothes', 'soak', 'rain_fill', 'dry_wood'];
  var ITEM_KINDS = ['food', 'tool', 'container', 'material', 'wear'];
  var UNITS = ['kg', '个', '把', '根', '套', '支', '张', '副', '片', '条', '只', '件'];
  var STRUCT_FIELDS = ['effect', 'fuel_max', 'shelter', 'warm', 'rid', 'p_h', 'hold_max', 'rack', 'area_m2', 'cap_L', 'leak_h', 'note'];
  var FORBIDDEN = /金属|铁|钢|铝|铜|塑料|玻璃|打火机|火柴|尼龙|胶带|手机|布料|帆布|塑料布|锅|水壶|瓶子/;
  var NIGHT_OK_RIDS = ['R04', 'R05', 'R06', 'R07', 'R08', 'R11', 'R13'];

  var inRange = function (v, r) { return !r || (v >= r[0] - 1e-9 && v <= r[1] + 1e-9); };
  var dec = function (v) { var s = String(v); var i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
  var fmt = function (v) { return typeof v === 'number' ? (Math.round(v * 1000) / 1000) : String(v); };
  var isNum = function (v) { return typeof v === 'number' && isFinite(v); };

  function validateBatch(batch, ctx) {
    var errors = [], warnings = [], infos = [];
    var E = function (code, where, msg) { errors.push({ code: code, where: where, msg: msg }); };
    var W = function (code, where, msg) { warnings.push({ code: code, where: where, msg: msg }); };
    var I = function (code, where, msg) { infos.push({ code: code, where: where, msg: msg }); };
    var out = function (stats) { return { batch: batch && batch.batch, errors: errors, warnings: warnings, infos: infos, stats: stats || {} }; };

    if (!batch || typeof batch !== 'object') { E('SCHEMA', 'batch', '批次不是对象'); return out(); }
    if (batch.schema !== 'olorua-candidates-1') E('SCHEMA', 'batch', 'schema 应为 olorua-candidates-1');
    if (!(Number.isInteger(batch.batch) && batch.batch >= 1)) E('SCHEMA', 'batch', 'batch 应为正整数');
    if (STATUSES.indexOf(batch.status) < 0) E('STATUS', 'batch', '批次状态“' + batch.status + '”不在四档（候选/AI已复核/组内已确认/已并入主站）里');
    if (!batch.rule_version) W('SCHEMA', 'batch', '没写 rule_version（对应的主站规则版本，例如 sim-rules-2.5.1）');
    if (!Array.isArray(batch.status_log) || !batch.status_log.length) W('STATUS_LOG', 'batch', '缺 status_log（状态变化记录）');

    var EF = ctx.effects, R = ctx.rules, hard = ctx.hard, ranges = ctx.ranges || {}, typical = ranges.typical || {}, itemR = ranges.item || {}, structR = ranges.struct || {};
    var rawNames = {}; Object.keys(R.ITEMS).forEach(function (k) { rawNames[R.ITEMS[k].name] = k; });
    var rawKeys = {}; Object.keys(R.ITEMS).forEach(function (k) { rawKeys[k] = true; });
    var mainItems = EF.ITEMS || {}, mainStructs = EF.STRUCTS || {}, mainBases = EF.BASES || [], byId = EF.BY_ID || {};
    var candItems = batch.items || {}, candStructs = batch.structs || {};
    var candItemNames = Object.keys(candItems), candStructNames = Object.keys(candStructs);
    var bases = Array.isArray(batch.bases) ? batch.bases : [];
    if (!Array.isArray(batch.bases)) E('SCHEMA', 'batch', 'bases 应为数组');

    var isRaw = function (k) { return !!rawKeys[k]; };
    var isMainItem = function (k) { return Object.prototype.hasOwnProperty.call(mainItems, k); };
    var isCandItem = function (k) { return Object.prototype.hasOwnProperty.call(candItems, k); };
    var isItem = function (k) { return isMainItem(k) || isCandItem(k); };

    function unitMass(k) {
      if (isRaw(k)) return ctx.unitMass && ctx.unitMass.raw ? ctx.unitMass.raw[k] : undefined;
      if (isCandItem(k) && isNum(candItems[k].kg)) return candItems[k].kg;
      if (ctx.unitMass && ctx.unitMass.items && isNum(ctx.unitMass.items[k])) return ctx.unitMass.items[k];
      if (isMainItem(k) && mainItems[k].unit === 'kg') return 1;
      return undefined;
    }
    function sumMass(map) {
      var t = 0, missing = [];
      Object.keys(map || {}).forEach(function (k) {
        var m = unitMass(k);
        if (!isNum(m)) { missing.push(k); return; }
        t += m * map[k];
      });
      return { kg: t, missing: missing };
    }

    /* ---------- 别名与查重索引 ---------- */
    var aliasOwner = {};
    Object.keys(mainItems).forEach(function (n) { aliasOwner[n] = '主站物品'; });
    Object.keys(mainStructs).forEach(function (n) { aliasOwner[n] = '主站设施'; });
    var aliases = ctx.aliases || {};
    Object.keys(aliases.main || {}).forEach(function (n) { (aliases.main[n] || []).forEach(function (a) { if (!aliasOwner[a]) aliasOwner[a] = '主站别名（' + n + '）'; }); });
    Object.keys(aliases.candidates || {}).forEach(function (n) {
      (aliases.candidates[n] || []).forEach(function (a) { if (!aliasOwner[a]) aliasOwner[a] = '候选别名（' + n + '）'; });
    });
    (ctx.otherBatches || []).forEach(function (ob) {
      Object.keys((ob && ob.items) || {}).forEach(function (n) { aliasOwner[n] = '第' + (ob.batch || '?') + '批物品'; });
    });
    var candNames = {}; candItemNames.forEach(function (n) { candNames[n] = true; });
    var candAliases = {};
    candItemNames.forEach(function (n) { (candItems[n].aliases || []).forEach(function (a) { if (!candAliases[a]) candAliases[a] = n; }); });

    /* ---------- 1. 物品 ---------- */
    candItemNames.forEach(function (name) {
      var it = candItems[name], where = '物品 ' + name;
      if (!it || typeof it !== 'object') { E('ITEM_SCHEMA', where, '条目不是对象'); return; }
      if (isMainItem(name)) E('ITEM_EXISTS', where, '主站已有同名物品，直接复用，不要重复定义');
      if (Object.prototype.hasOwnProperty.call(mainStructs, name)) E('ITEM_STRUCT_CLASH', where, '和主站设施同名，请换名');
      if (FORBIDDEN.test(name)) E('FORBIDDEN', where, '名字里有岛上没有的东西（金属/塑料/布/玻璃等）');
      if (ITEM_KINDS.indexOf(it.kind) < 0) E('ITEM_KIND', where, 'kind“' + it.kind + '”不认识（只能是 food/tool/container/material/wear）');
      if (UNITS.indexOf(it.unit) < 0) E('ITEM_UNIT', where, 'unit“' + it.unit + '”不在主站单位表里（' + UNITS.join('/') + '）');
      if (!it.status || STATUSES.indexOf(it.status) < 0) E('STATUS', where, 'status 必须是四档之一，新条目一律填“候选”');
      else if (it.status !== batch.status) W('STATUS_MIX', where, '条目状态“' + it.status + '”与批次状态“' + batch.status + '”不同');
      if (!it.note || String(it.note).trim().length < 6) E('ITEM_NOTE', where, '缺 note（一句大白话）');
      else if (!/模拟设定/.test(it.note)) W('ITEM_NOTE_SIM', where, 'note 里没写“模拟设定”');
      if (isNum(it.kg)) {
        if (it.kg <= 0) E('ITEM_KG', where, 'kg 必须大于 0');
        else if (!inRange(it.kg, itemR.unit_mass_kg)) W('RANGE_ITEM_MASS', where, '单位质量 ' + it.kg + ' kg 超出合理区间 ' + JSON.stringify(itemR.unit_mass_kg));
      } else if (it.kind === 'material') E('ITEM_KG', where, 'material 必须写 kg（每单位多少 kg）');
      else W('ITEM_KG_MISSING', where, '没写 kg（单位质量），质量账会被跳过；建议补上估算值');
      if (it.kind === 'food') {
        if (!isNum(it.kcal) || it.kcal <= 0) E('ITEM_FOOD', where, 'food 要有 kcal > 0');
        else if (!inRange(it.kcal, itemR.food_kcal)) W('RANGE_FOOD_KCAL', where, 'kcal=' + it.kcal + ' 超出合理区间 ' + JSON.stringify(itemR.food_kcal));
        if (!isNum(it.minutes) || it.minutes <= 0) E('ITEM_FOOD', where, 'food 要有 minutes > 0');
        else if (!inRange(it.minutes, itemR.food_minutes)) W('RANGE_FOOD_MIN', where, 'minutes=' + it.minutes + ' 超出合理区间 ' + JSON.stringify(itemR.food_minutes));
      }
      if (it.kind === 'container') {
        if (!isNum(it.L) || it.L <= 0) E('ITEM_CONTAINER', where, 'container 要有 L > 0');
        else if (!inRange(it.L, itemR.container_L)) W('RANGE_CONTAINER_L', where, 'L=' + it.L + ' 超出合理区间 ' + JSON.stringify(itemR.container_L));
      }
      if (it.kind === 'wear') {
        if (!isNum(it.warm) || it.warm <= 0) E('ITEM_WEAR', where, 'wear 要有 warm > 0');
        else if (!inRange(it.warm, itemR.wear_warm)) W('RANGE_WEAR_WARM', where, 'warm=' + it.warm + ' 超出合理区间 ' + JSON.stringify(itemR.wear_warm));
      }
      // 别名
      if (it.aliases != null && !Array.isArray(it.aliases)) E('ITEM_ALIAS', where, 'aliases 应为数组');
      var seen = {};
      (Array.isArray(it.aliases) ? it.aliases : []).forEach(function (a) {
        if (typeof a !== 'string' || !a.trim()) { E('ITEM_ALIAS', where, '别名必须是非空字符串'); return; }
        if (a === name) { E('ITEM_ALIAS_SELF', where, '别名不能等于物品名本身'); return; }
        if (seen[a]) { E('ITEM_ALIAS_DUP', where, '别名重复：' + a); return; }
        seen[a] = true;
        if (FORBIDDEN.test(a)) E('FORBIDDEN', where, '别名“' + a + '”里有岛上没有的东西');
        if (aliasOwner[a] && !(candAliases[a] === name)) E('ALIAS_CLASH', where, '别名“' + a + '”已被' + aliasOwner[a] + '占用');
        if (candNames[a]) E('ALIAS_CLASH', where, '别名“' + a + '”和候选物品名重复');
      });
      var reg = aliases.candidates && aliases.candidates[name];
      if (!reg || !reg.length) W('ALIAS_TABLE', where, '别名表（aliases.json 的 candidates）里还没有这件物品的常见叫法');
    });

    /* ---------- 2. 设施 ---------- */
    candStructNames.forEach(function (name) {
      var s = candStructs[name], where = '设施 ' + name;
      if (!s || typeof s !== 'object') { E('STRUCT_SCHEMA', where, '条目不是对象'); return; }
      if (Object.prototype.hasOwnProperty.call(mainStructs, name)) E('STRUCT_EXISTS', where, '主站已有同名设施');
      if (Object.prototype.hasOwnProperty.call(mainItems, name)) E('STRUCT_ITEM_CLASH', where, '和主站物品同名，请换名');
      Object.keys(s).forEach(function (k) { if (STRUCT_FIELDS.indexOf(k) < 0) E('STRUCT_FIELD', where, '不认识的字段“' + k + '”'); });
      if (s.effect != null && ['fire', 'hearth', 'trap', 'catch'].indexOf(s.effect) < 0) E('STRUCT_EFFECT', where, 'effect 只能是 fire/hearth/trap/catch（或留空）');
      if (s.shelter != null && typeof s.shelter !== 'boolean') E('STRUCT_SHELTER', where, 'shelter 应为 true/false');
      if (s.warm != null) { if (!isNum(s.warm) || s.warm < 0) E('STRUCT_WARM', where, 'warm 应为 ≥0 的数字'); else if (!inRange(s.warm, structR.shelter_warm)) W('RANGE_STRUCT', where, 'warm=' + s.warm + ' 超出合理区间'); }
      if (s.rack != null && ['dry', 'smoke'].indexOf(s.rack) < 0) E('STRUCT_RACK', where, 'rack 只能是 dry 或 smoke');
      if (s.effect == null && s.shelter == null && s.rack == null) E('STRUCT_EMPTY', where, '设施至少要有一种效果（effect/shelter/rack）');
      if (s.effect === 'fire' && s.fuel_max != null && !inRange(s.fuel_max, structR.fire && structR.fire.fuel_max)) W('RANGE_STRUCT', where, 'fuel_max=' + s.fuel_max + ' 超出合理区间');
      if (s.effect === 'trap') {
        if (!s.rid || !(R.HARVEST[s.rid] || (EF.ANIMALS && EF.ANIMALS[s.rid]))) E('STRUCT_TRAP_RID', where, 'trap 的 rid 必须是 HARVEST 或 ANIMALS 里有的资源');
        if (!isNum(s.p_h) || s.p_h <= 0) E('STRUCT_TRAP_PH', where, 'trap 要有 p_h > 0');
        else if (!inRange(s.p_h, structR.trap && structR.trap.p_h)) W('RANGE_STRUCT', where, 'p_h=' + s.p_h + ' 超出合理区间 ' + JSON.stringify(structR.trap && structR.trap.p_h));
        if (!isNum(s.hold_max) || s.hold_max < 1) E('STRUCT_TRAP_HOLD', where, 'trap 要有 hold_max ≥ 1');
        else if (!inRange(s.hold_max, structR.trap && structR.trap.hold_max)) W('RANGE_STRUCT', where, 'hold_max=' + s.hold_max + ' 超出合理区间');
      }
      if (s.effect === 'catch') {
        if (!isNum(s.area_m2) || s.area_m2 <= 0) E('STRUCT_CATCH_AREA', where, 'catch 要有 area_m2 > 0');
        else if (!inRange(s.area_m2, structR.catch && structR.catch.area_m2)) W('RANGE_STRUCT', where, 'area_m2=' + s.area_m2 + ' 超出合理区间');
        if (!isNum(s.cap_L) || s.cap_L <= 0) E('STRUCT_CATCH_CAP', where, 'catch 要有 cap_L > 0');
        else if (!inRange(s.cap_L, structR.catch && structR.catch.cap_L)) W('RANGE_STRUCT', where, 'cap_L=' + s.cap_L + ' 超出合理区间');
        if (s.leak_h != null && !inRange(s.leak_h, structR.catch && structR.catch.leak_h)) W('RANGE_STRUCT', where, 'leak_h=' + s.leak_h + ' 超出合理区间');
      }
    });

    /* ---------- 3. 基：逐条检查 ---------- */
    var mainMax = {};
    mainBases.forEach(function (b) { var m = /^([A-Z])(\d{2})$/.exec(b.id || ''); if (m) mainMax[m[1]] = Math.max(mainMax[m[1]] || 0, +m[2]); });
    var seenIds = {}, seenNames = {};
    var baseInfo = [];

    function checkMap(map, where, label, kind) {
      // kind: 'in' | 'out'
      var res = {};
      if (map == null) return res;
      if (typeof map !== 'object' || Array.isArray(map)) { E('MAP_TYPE', where, label + ' 应为对象，如 {"wood": 1}'); return res; }
      Object.keys(map).forEach(function (k) {
        var v = map[k];
        if (!isNum(v) || v <= 0) { E('MAP_VALUE', where, label + ' 里“' + k + '”的数量必须是大于 0 的数字'); return; }
        if (v > hard.amount_max + 1e-9) E('HARD_AMOUNT', where, label + ' 里“' + k + '”=' + v + ' 超过单次上限 ' + hard.amount_max);
        if (dec(v) > 3) W('ROUND', where, label + ' 里“' + k + '”=' + v + ' 小数超过 3 位');
        if (kind === 'out') {
          if (isRaw(k)) { E('OUT_RAW', where, 'out 不能直接写原料键“' + k + '”，做出来的东西要用中文物品名（并先在 items 里定义）'); return; }
          if (!isItem(k)) { E('REF_UNKNOWN', where, 'out 里的“' + k + '”既不在主站 ITEMS 里，也没在本批 items 里定义'); return; }
          res[k] = v;
        } else {
          if (rawNames[k] && !isRaw(k)) { E('IN_RAW_NAME', where, 'in 里的原料要用键名“' + rawNames[k] + '”，不要写中文名“' + k + '”'); return; }
          if (!isRaw(k) && !isItem(k)) { E('REF_UNKNOWN', where, 'in 里的“' + k + '”不是岛上原料键，也不是已知物品'); return; }
          res[k] = v;
        }
      });
      return res;
    }

    function checkTools(arr, where) {
      if (arr == null) return [];
      if (!Array.isArray(arr)) { E('TOOLS_TYPE', where, 'tools 应为数组'); return []; }
      var seen = {}, list = [];
      arr.forEach(function (t) {
        if (typeof t !== 'string' || !t) { E('TOOLS_ITEM', where, 'tools 里只能写物品名或原料键'); return; }
        if (seen[t]) { E('TOOLS_DUP', where, 'tools 里重复写了“' + t + '”'); return; }
        seen[t] = true;
        if (FORBIDDEN.test(t)) { E('FORBIDDEN', where, '工具“' + t + '”是岛上没有的东西'); return; }
        if (!isRaw(t) && !isItem(t)) { E('REF_UNKNOWN', where, '工具“' + t + '”不存在（不是原料键，也不是主站/候选物品）'); return; }
        if (rawNames[t] && !isRaw(t)) { E('IN_RAW_NAME', where, '工具里的原料要用键名“' + rawNames[t] + '”'); return; }
        list.push(t);
      });
      var toolsCap = (ranges.hard && ranges.hard.tools_max) || 3;
      if (list.length > toolsCap) E('HARD_TOOLS', where, '工具最多 ' + toolsCap + ' 件，现在 ' + list.length + ' 件');
      else if (list.length > (typical.make && typical.make.tools_max || 2)) W('RANGE_TOOLS', where, '带了 ' + list.length + ' 件工具，超过常见上限 ' + (typical.make && typical.make.tools_max || 2));
      return list;
    }

    function checkNeeds(arr, where) {
      if (arr == null) return [];
      if (!Array.isArray(arr)) { E('NEEDS_TYPE', where, 'needs 应为数组'); return []; }
      var seen = {}, list = [];
      arr.forEach(function (n) {
        if (NEEDS.indexOf(n) < 0) { E('NEEDS_VALUE', where, 'needs 里的“' + n + '”不认识（可选：' + NEEDS.join('、') + '）'); return; }
        if (seen[n]) { E('NEEDS_DUP', where, 'needs 里重复写了“' + n + '”'); return; }
        seen[n] = true; list.push(n);
      });
      if (seen.rain && seen.dry) W('NEEDS_CONFLICT', where, 'needs 同时要“下雨”和“不下雨”，永远做不了');
      if (seen['rack:dry'] && seen['rack:smoke']) W('NEEDS_CONFLICT', where, 'needs 同时要晾晒架和熏架，几乎做不了');
      return list;
    }

    bases.forEach(function (b, idx) {
      var where = (b && b.id) ? b.id : ('bases[' + idx + ']');
      if (!b || typeof b !== 'object') { E('BASE_SCHEMA', where, '基不是对象'); return; }
      if (!/^[A-Z]\d{2}$/.test(b.id || '')) E('ID', where, '编号要像 M33 这样（1 个大写字母 + 2 位数字）');
      else {
        if (PREFIX[b.op] && b.id[0] !== PREFIX[b.op]) E('ID_PREFIX', where, b.op + ' 的编号应以 ' + PREFIX[b.op] + ' 开头');
        if (byId[b.id]) E('ID_EXISTS', where, '编号 ' + b.id + ' 已被主站占用');
        if (seenIds[b.id]) E('ID_DUP', where, '编号 ' + b.id + ' 在本批重复');
        var mm = /^([A-Z])(\d{2})$/.exec(b.id);
        if (mm && mainMax[mm[1]] != null && +mm[2] <= mainMax[mm[1]]) E('ID_NOT_NEXT', where, '编号 ' + b.id + ' 没接在主站现有最大号 ' + mm[1] + mainMax[mm[1]] + ' 后面');
        (ctx.otherBatches || []).forEach(function (ob) {
          if (((ob && ob.bases) || []).some(function (x) { return x.id === b.id; })) E('ID_DUP_OTHER', where, '编号 ' + b.id + ' 已在第' + ob.batch + '批使用');
        });
        seenIds[b.id] = true;
      }
      if (OPS.indexOf(b.op) < 0) { E('OP', where, '不认识的 op“' + b.op + '”（只能是 ' + OPS.join('/') + '）'); return; }
      if (!b.name || typeof b.name !== 'string') E('FIELD', where, '缺 name');
      else {
        if (seenNames[b.name]) E('BASE_NAME_DUP', where, '本批有重名的基：' + b.name);
        if (mainBases.some(function (x) { return x.name === b.name; })) E('BASE_NAME_DUP', where, '和主站已有的基重名：' + b.name);
        seenNames[b.name] = true;
        if (FORBIDDEN.test(b.name)) E('FORBIDDEN', where, '基的名字里有岛上没有的东西');
      }
      if (!b.status) E('FIELD', where, '缺 status（一律填“候选”）');
      else if (STATUSES.indexOf(b.status) < 0) E('STATUS', where, 'status 不在四档里');
      else if (b.status !== batch.status) W('STATUS_MIX', where, '条目状态“' + b.status + '”与批次状态“' + batch.status + '”不同');

      // 数字字段与硬上限
      [['hours', hard.hours_min, hard.hours_max], ['met', hard.met_min, hard.met_max], ['success', hard.success_min, hard.success_max], ['injury', 0, hard.injury_max]].forEach(function (f) {
        var k = f[0], v = b[k];
        if (!isNum(v)) { E('FIELD', where, k + ' 缺失或不是数字'); return; }
        if (v < f[1] - 1e-9 || v > f[2] + 1e-9) E('HARD', where, k + '=' + v + ' 超出硬上限 [' + f[1] + ', ' + f[2] + ']');
        if (dec(v) > 3) W('ROUND', where, k + '=' + v + ' 小数超过 3 位');
      });
      if (isNum(b.hours) && Math.abs(b.hours * 4 - Math.round(b.hours * 4)) > 1e-9) E('ROUND_HOURS', where, 'hours=' + b.hours + ' 不是 0.25 的整数倍（世界一步 15 分钟，引擎会取整）');
      if (b.injury != null && isNum(b.injury) && b.injury < 0) E('FIELD', where, 'injury 不能是负数');
      if (!b.note || String(b.note).trim().length < 6) E('NOTE', where, '缺 note（一句大白话：怎么做、为什么是这个数）');
      else if (!/模拟设定/.test(b.note)) W('NOTE_SIM', where, 'note 里没写“模拟设定”');

      // 未知字段
      var allowed = { id: 1, op: 1, name: 1, hours: 1, met: 1, success: 1, injury: 1, in: 1, out: 1, tools: 1, needs: 1, note: 1, status: 1, vs: 1, night_ok: 1, fuel_from: 1 };
      var opExtra = { make: ['water_L'], build: ['struct'], use: ['kind', 'fuel_kg', 'dry_per_h', 'area_per_L', 'dry'], gather: ['rid', 'mult'], water: ['L', 'L_per_h'], scout: ['radius'], hunt: ['rid', 'trapped'], eat: ['food'] };
      (opExtra[b.op] || []).forEach(function (k) { allowed[k] = 1; });
      Object.keys(b).forEach(function (k) { if (!allowed[k]) E('FIELD_UNKNOWN', where, '不认识的字段“' + k + '”（拼错了，或主站没有这个字段）'); });

      var ins = checkMap(b.in, where, 'in', 'in');
      var outs = checkMap(b.out, where, 'out', 'out');
      var tools = checkTools(b.tools, where);
      var needs = checkNeeds(b.needs, where);
      if (b.night_ok != null && typeof b.night_ok !== 'boolean') E('FIELD', where, 'night_ok 应为 true/false');

      var info = { b: b, where: where, op: b.op, ins: ins, outs: outs, tools: tools, needs: needs };

      /* ---- make ---- */
      if (b.op === 'make') {
        if (!Object.keys(ins).length) E('MAKE_NO_IN', where, 'make 没有原料（不能凭空造物）');
        if (!Object.keys(outs).length) E('MAKE_NO_OUT', where, 'make 没有产出');
        Object.keys(outs).forEach(function (k) {
          if (outs[k] > hard.make_count_max + 1e-9) E('HARD_COUNT', where, '一次做 ' + k + ' ' + outs[k] + ' 个，超过上限 ' + hard.make_count_max);
          if (tools.indexOf(k) >= 0) E('SELF_TOOL', where, '工具里写了要自己做出来的“' + k + '”，做不出来');
        });
        if (Object.keys(outs).length > (typical.make && typical.make.distinct_out_max || 2)) W('RANGE_OUT', where, '一次产出 ' + Object.keys(outs).length + ' 种东西，种类偏多');
        var mi = sumMass(ins), mo = sumMass(outs);
        if (mi.missing.length || mo.missing.length) W('MASS_UNKNOWN', where, '缺单位质量，质量账没算全（' + mi.missing.concat(mo.missing).join('、') + '）');
        else if (mi.kg > 0) {
          if (mo.kg > mi.kg + 1e-9) E('MASS_GAIN', where, '质量账不平：原料 ' + fmt(mi.kg) + ' kg < 成品 ' + fmt(mo.kg) + ' kg（不能凭空造物）');
          else {
            var ratio = mo.kg / mi.kg;
            info.mass = { in: +mi.kg.toFixed(3), out: +mo.kg.toFixed(3), ratio: +ratio.toFixed(3) };
            if (ratio < ((typical.make && typical.make.mass_ratio) || [0.15, 1])[0] - 1e-9) W('MASS_WASTE', where, '成品只占原料质量 ' + fmt(ratio) + '，废料偏多，检查是否写错数量');
          }
        }
        if (b.water_L != null) {
          if (!isNum(b.water_L) || b.water_L <= 0 || b.water_L > 0.5) E('WATER_L', where, 'water_L 应在 (0, 0.5] L');
          else if (!ins.coconut) W('WATER_L_NO_COCONUT', where, 'water_L 目前只用于劈椰果顺手喝椰子水，没有 in.coconut 时请确认');
          else if (b.water_L > 0.3) W('RANGE_WATER', where, 'water_L=' + b.water_L + ' 偏多（老椰按 0.2 L 记）');
        }
        var tm = typical.make || {};
        if (isNum(b.hours) && !inRange(b.hours, tm.hours)) W('RANGE_MAKE_HOURS', where, 'hours=' + b.hours + ' 超出做东西的常见区间 ' + JSON.stringify(tm.hours));
        if (isNum(b.met) && !inRange(b.met, tm.met)) W('RANGE_MAKE_MET', where, 'met=' + b.met + ' 超出做东西的常见区间 ' + JSON.stringify(tm.met));
        if (isNum(b.success) && !inRange(b.success, tm.success)) W('RANGE_MAKE_SUCCESS', where, 'success=' + b.success + ' 超出做东西的常见区间 ' + JSON.stringify(tm.success));
        if (isNum(b.injury) && !inRange(b.injury, tm.injury)) W('RANGE_MAKE_INJURY', where, 'injury=' + b.injury + ' 超出做东西的常见区间 ' + JSON.stringify(tm.injury));
      }

      /* ---- build ---- */
      if (b.op === 'build') {
        var S = (b.struct && (mainStructs[b.struct] || candStructs[b.struct])) || null;
        if (!b.struct) E('BUILD_STRUCT', where, 'build 要写 struct（搭什么设施）');
        else if (!S) E('REF_UNKNOWN', where, '设施“' + b.struct + '”既不在主站 STRUCTS 里，也没在本批 structs 里定义');
        if (S) {
          if (S.effect === 'fire') {
            if (!(ins.wood >= hard.fire_min_wood_kg - 1e-9)) E('HARD_FIRE_WOOD', where, '生火至少要用 ' + hard.fire_min_wood_kg + ' kg 枯木（现在 in.wood=' + (ins.wood || 0) + '）');
          }
          if (S.shelter) {
            var sm = sumMass(ins);
            if (sm.missing.length) W('MASS_UNKNOWN', where, '缺单位质量，棚子用料质量没算全');
            else if (sm.kg < hard.shelter_min_kg - 1e-9) E('HARD_SHELTER', where, '能遮雨的棚子至少要用 ' + hard.shelter_min_kg + ' kg 材料（现在 ' + fmt(sm.kg) + ' kg）');
          }
          if (S.effect === 'trap' && ['R05', 'R06', 'R07'].indexOf(S.rid) >= 0 && needs.indexOf('shore') < 0) W('BUILD_TRAP_SHORE', where, '放在礁岸的笼子/鱼梁通常要写 needs: ["shore"]');
        }
        var tb = typical.build || {};
        if (isNum(b.hours) && !inRange(b.hours, tb.hours)) W('RANGE_BUILD_HOURS', where, 'hours=' + b.hours + ' 超出搭设施的常见区间 ' + JSON.stringify(tb.hours));
        if (isNum(b.met) && !inRange(b.met, tb.met)) W('RANGE_BUILD_MET', where, 'met=' + b.met + ' 超出常见区间 ' + JSON.stringify(tb.met));
        if (isNum(b.success) && !inRange(b.success, tb.success)) W('RANGE_BUILD_SUCCESS', where, 'success=' + b.success + ' 超出常见区间 ' + JSON.stringify(tb.success));
        if (isNum(b.injury) && !inRange(b.injury, tb.injury)) W('RANGE_BUILD_INJURY', where, 'injury=' + b.injury + ' 超出常见区间 ' + JSON.stringify(tb.injury));
      }

      /* ---- use ---- */
      if (b.op === 'use') {
        if (USE_KINDS.indexOf(b.kind) < 0) E('USE_KIND', where, 'use 的 kind“' + b.kind + '”不认识（只能是 ' + USE_KINDS.join('/') + '）');
        var tu = typical.use || {};
        if (isNum(b.hours) && !inRange(b.hours, tu.hours)) W('RANGE_USE_HOURS', where, 'hours=' + b.hours + ' 超出用设施/随身物品的常见区间 ' + JSON.stringify(tu.hours));
        if (b.kind === 'fuel') {
          if (needs.indexOf('fire') < 0) E('USE_FUEL_NEEDS', where, '添柴（kind=fuel）必须写 needs: ["fire"]');
          if (!Object.keys(ins).length) E('USE_FUEL_IN', where, '添柴要写在 in 里（烧掉什么）');
          var fk = b.fuel_kg != null ? b.fuel_kg : ins.wood;
          if (b.fuel_kg != null) {
            if (!isNum(b.fuel_kg) || b.fuel_kg <= 0) E('USE_FUEL_KG', where, 'fuel_kg 应大于 0');
            var fm = sumMass(ins);
            if (!fm.missing.length && fm.kg > 0 && b.fuel_kg > fm.kg + 1e-9) E('MASS_GAIN', where, '当柴烧的 fuel_kg=' + b.fuel_kg + ' kg 比用掉的东西（' + fmt(fm.kg) + ' kg）还重');
            if (isNum(b.fuel_kg) && b.fuel_kg > 2) W('RANGE_FUEL', where, '一次添 ' + b.fuel_kg + ' kg 柴偏多');
          } else if (!(ins.wood > 0)) W('USE_FUEL_WOOD', where, '没写 fuel_kg，也没烧 wood，请确认烧的是什么');
        }
        if (b.kind === 'collect' && isNum(b.hours) && b.hours > 0.5) W('RANGE_USE_HOURS', where, '收笼子通常 15–30 分钟');
        if (b.kind === 'dry_clothes') {
          if (needs.indexOf('fire') < 0) E('USE_DRY_NEEDS', where, '烘干衣服要写 needs: ["fire"]');
          if (!isNum(b.dry_per_h) || b.dry_per_h <= 0 || b.dry_per_h > 1) E('USE_DRY_PER_H', where, 'dry_per_h 应在 (0, 1]');
        }
        if (b.kind === 'soak') {
          if (needs.indexOf('shore') < 0 || needs.indexOf('daylight') < 0) E('USE_SOAK_NEEDS', where, '下海泡水要写 needs: ["shore", "daylight"]');
        }
        if (b.kind === 'rain_fill' && (!isNum(b.area_per_L) || b.area_per_L <= 0 || b.area_per_L > 0.5)) E('USE_RAIN_AREA', where, 'rain_fill 要有 area_per_L（0–0.5）');
        if (b.kind === 'dry_wood') {
          if (needs.indexOf('sun') < 0 && needs.indexOf('fire') < 0) E('USE_DRYWOOD_NEEDS', where, '晒柴/烤柴要写 needs: ["sun"] 或 ["fire"]');
          if (!isNum(b.dry) || b.dry <= 0 || b.dry > 1) E('USE_DRY', where, 'dry 应在 (0, 1]');
        }
      }

      /* ---- gather ---- */
      if (b.op === 'gather') {
        var hr = R.HARVEST[b.rid];
        if (!b.rid || !hr) { E('REF_UNKNOWN', where, 'gather 的 rid“' + b.rid + '”不在主站 HARVEST 里'); }
        else {
          if (b.rid === 'R04' || b.rid === 'R08') E('GATHER_HUNT_ONLY', where, b.rid + '（山羊/陆鸟）只能用 hunt，不能用 gather');
          var baseMult = hr.yield ? 1 : 1;
          if (!isNum(b.mult) || b.mult <= 0) E('GATHER_MULT', where, 'gather 要有 mult > 0');
          else if (b.mult > hard.harvest_mult_tool + 1e-9) E('HARD_MULT', where, 'mult=' + b.mult + ' 超过硬上限 ' + hard.harvest_mult_tool + ' 倍');
          if (b.mult != null && isNum(b.mult)) info.mult = b.mult;
          if (!tools.length) {
            if (isNum(b.mult) && Math.abs(b.mult - 1) > 1e-9) E('HARD_NO_TOOL_MULT', where, '不带工具的采集 mult 必须是 1（现在 ' + b.mult + '）');
            if (isNum(b.success) && b.success > hr.success + 1e-9) E('HARD_NO_TOOL_SUCCESS', where, '不带工具的采集成功率不能高于固定采集 ' + hr.success + '（现在 ' + b.success + '）');
          } else {
            if (isNum(b.success) && b.success > hard.success_max + 1e-9) E('HARD_SUCCESS', where, '带工具的成功率上限是 ' + hard.success_max);
            if (isNum(b.success) && b.success < hr.success - 1e-9) W('WORSE_THAN_BARE', where, '带了工具成功率 ' + b.success + ' 反而低于徒手 ' + hr.success);
            if (isNum(b.mult) && b.mult === 1 && !b.night_ok) I('NO_GAIN', where, '带工具但 mult=1，只有成功率/条件可能不同，确认不是白做');
          }
          var defH = hr.minutes / 60;
          if (isNum(b.hours) && Math.abs(b.hours - defH) > 1e-9) W('GATHER_HOURS', where, 'hours=' + b.hours + ' 和 HARVEST 默认耗时 ' + defH + ' h 不同，请确认');
          if (b.night_ok && NIGHT_OK_RIDS.indexOf(b.rid) < 0) W('NIGHT_OK_ODD', where, 'night_ok 只对礁岸/夜里出的资源有意义，' + b.rid + ' 不是');
        }
        var tg = typical.gather || {};
        if (isNum(b.met) && !inRange(b.met, tg.met)) W('RANGE_GATHER_MET', where, 'met=' + b.met + ' 超出采集常见区间 ' + JSON.stringify(tg.met));
        if (isNum(b.injury) && !inRange(b.injury, tg.injury)) W('RANGE_GATHER_INJURY', where, 'injury=' + b.injury + ' 超出采集常见区间 ' + JSON.stringify(tg.injury));
        if (isNum(b.success) && !inRange(b.success, tg.success)) W('RANGE_GATHER_SUCCESS', where, 'success=' + b.success + ' 超出采集常见区间 ' + JSON.stringify(tg.success));
        if (isNum(b.hours) && !inRange(b.hours, tg.hours)) W('RANGE_GATHER_HOURS', where, 'hours=' + b.hours + ' 超出采集常见区间 ' + JSON.stringify(tg.hours));
      }

      /* ---- water ---- */
      if (b.op === 'water') {
        var hasL = b.L != null, hasRate = b.L_per_h != null;
        if (hasL === hasRate) E('WATER_FIELD', where, 'water 要么写 L（一次得多少升），要么写 L_per_h（每小时多少升），二选一');
        if (hasL) {
          if (!isNum(b.L) || b.L <= 0) E('WATER_L', where, 'L 必须大于 0');
          else if (b.L > (hard.rain_water_L_max || 1) + 1e-9) E('HARD_WATER', where, 'L=' + b.L + ' 超过单次 ' + (hard.rain_water_L_max || 1) + ' L');
          else if (!inRange(b.L, typical.water && typical.water.L)) W('RANGE_WATER_L', where, 'L=' + b.L + ' 超出常见区间 ' + JSON.stringify(typical.water && typical.water.L));
        }
        if (hasRate) {
          if (!isNum(b.L_per_h) || b.L_per_h <= 0) E('WATER_RATE', where, 'L_per_h 必须大于 0');
          else if (b.L_per_h > hard.rain_water_L_per_h + 1e-9) E('HARD_WATER_RATE', where, 'L_per_h=' + b.L_per_h + ' 超过接雨上限 ' + hard.rain_water_L_per_h + ' L/h');
          if (needs.indexOf('rain') < 0) E('WATER_RAIN_NEEDS', where, '按小时接雨（L_per_h）必须写 needs: ["rain"]');
          if (isNum(b.L_per_h) && isNum(b.hours) && b.L_per_h * b.hours > 1 + 1e-9) W('WATER_RATE_TOTAL', where, '一次按小时接雨总量 ' + fmt(b.L_per_h * b.hours) + ' L 超过 1 L，确认上限');
        }
        if (ins.wood > 0) {
          if (needs.indexOf('shore') < 0) E('WATER_SEA_SHORE', where, '烧柴从海水取淡水必须写 needs 里含 "shore"（海边）');
          if (ins.wood > ((typical.water && typical.water.wood_in) || [0, 1])[1] + 1e-9) W('RANGE_WATER_WOOD', where, '一次烧 ' + ins.wood + ' kg 柴取水偏多（现有蒸馏 1 kg）');
        }
        if (needs.indexOf('rain') < 0 && needs.indexOf('dawn') < 0 && needs.indexOf('shore') < 0) W('WATER_SOURCE', where, '没写水的来源条件（rain/dawn/shore），请确认');
        var tw = typical.water || {};
        if (isNum(b.met) && !inRange(b.met, tw.met)) W('RANGE_WATER_MET', where, 'met=' + b.met + ' 超出取水常见区间 ' + JSON.stringify(tw.met));
        if (isNum(b.success) && !inRange(b.success, tw.success)) W('RANGE_WATER_SUCCESS', where, 'success=' + b.success + ' 超出取水常见区间 ' + JSON.stringify(tw.success));
        if (isNum(b.hours) && !inRange(b.hours, tw.hours)) W('RANGE_WATER_HOURS', where, 'hours=' + b.hours + ' 超出取水常见区间 ' + JSON.stringify(tw.hours));
      }

      /* ---- scout ---- */
      if (b.op === 'scout') {
        if (!isNum(b.radius) || b.radius <= 0) E('SCOUT_RADIUS', where, 'scout 要有 radius > 0');
        else if (b.radius > 250 || b.radius < 20) W('RANGE_SCOUT_RADIUS', where, 'radius=' + b.radius + ' 超出常见区间 [20, 200]（主站最大 200）');
        if (needs.indexOf('daylight') < 0) W('SCOUT_DAYLIGHT', where, '眺望通常要写 needs: ["daylight"]');
        if (isNum(b.met) && b.met > 6.5) W('RANGE_SCOUT_MET', where, 'met=' + b.met + ' 偏高');
      }

      /* ---- hunt ---- */
      if (b.op === 'hunt') {
        var known = (EF.ANIMALS && EF.ANIMALS[b.rid]) || b.rid === 'R04' || b.rid === 'R08';
        if (!b.rid || !known) E('REF_UNKNOWN', where, 'hunt 的 rid“' + b.rid + '”不在主站 ANIMALS 里');
        if (b.trapped && b.rid !== 'R04') E('HUNT_TRAPPED', where, 'trapped 只用于被卡住的山羊（R04）');
        var th = typical.hunt || {};
        if (isNum(b.success)) {
          var sr = b.trapped ? th.success_trapped : th.success_wild;
          if (!inRange(b.success, sr)) W('RANGE_HUNT_SUCCESS', where, 'success=' + b.success + ' 超出' + (b.trapped ? '宰杀被卡山羊' : '狩猎') + '常见区间 ' + JSON.stringify(sr));
        }
        if (!b.trapped && !tools.length) W('HUNT_NO_TOOL', where, '徒手猎捕大型动物/鸟，确认不是漏写工具');
        if (b.night_ok && !b.trapped && b.rid !== 'R08') W('NIGHT_OK_ODD', where, 'night_ok 只用于被卡山羊或夜里抓栖鸟');
        if (isNum(b.met) && !inRange(b.met, th.met)) W('RANGE_HUNT_MET', where, 'met=' + b.met + ' 超出狩猎常见区间 ' + JSON.stringify(th.met));
        if (isNum(b.injury) && !inRange(b.injury, th.injury)) W('RANGE_HUNT_INJURY', where, 'injury=' + b.injury + ' 超出狩猎常见区间 ' + JSON.stringify(th.injury));
        if (isNum(b.hours) && !inRange(b.hours, th.hours)) W('RANGE_HUNT_HOURS', where, 'hours=' + b.hours + ' 超出狩猎常见区间 ' + JSON.stringify(th.hours));
      }

      /* ---- eat ---- */
      if (b.op === 'eat') {
        var fk = b.food;
        var rawKey = fk && rawNames[fk];
        var okRaw = rawKey && R.EAT && R.EAT[rawKey];
        var okCraft = fk && isItem(fk) && (isCandItem(fk) ? candItems[fk].kind === 'food' : mainItems[fk].kind === 'food');
        if (!fk) E('EAT_FOOD', where, 'eat 要写 food（吃什么）');
        else if (!okRaw && !okCraft) E('REF_UNKNOWN', where, 'food“' + fk + '”不是主站能吃的原料，也不是 kind=food 的物品');
        if (isNum(b.hours) && b.hours !== 0.25) W('RANGE_EAT_HOURS', where, '吃一份通常是 0.25 h，现在 ' + b.hours);
        if (isNum(b.success) && b.success !== 1) W('RANGE_EAT_SUCCESS', where, 'eat 基的 success 一般是 1');
      }

      baseInfo.push(info);
    });

    /* ---------- 4. 跨条检查：用途、配方、循环依赖 ---------- */
    var allBases = mainBases.concat(bases);
    candItemNames.forEach(function (name) {
      var it = candItems[name] || {}, where = '物品 ' + name;
      var produced = allBases.some(function (b) { return b.op === 'make' && b.out && b.out[name] > 0; });
      if (!produced) E('NO_RECIPE', where, '没有任何 make 基能做出它（只有用途没有配方）');
      var usedBy = allBases.filter(function (b) {
        return (b.in && b.in[name] > 0) || (b.tools && b.tools.indexOf(name) >= 0) || (b.op === 'eat' && b.food === name);
      });
      if (!usedBy.length) {
        if (it.kind === 'container') I('USED_GENERIC', where, '没有单独的基引用它；主站按 kind=container 的 L 自动用于装水/喝水/接雨（U03/U04/U08）');
        else if (it.kind === 'wear') I('USED_GENERIC', where, '没有单独的基引用它；主站按 kind=wear 的 warm 自动在气温<27℃时保暖');
        else if (it.kind === 'food') I('USED_GENERIC', where, '没有 eat 基；主站固定动作“吃”仍可按 kind=food 吃它，建议补一条 eat 基让一句话也能投到');
        else E('NO_USE', where, '没有任何基用到它（当工具、原料或设施）——只有配方没有用途，不合格');
      }
    });
    candStructNames.forEach(function (name) {
      var built = allBases.some(function (b) { return b.op === 'build' && b.struct === name; });
      if (!built) E('STRUCT_NO_BUILD', '设施 ' + name, '没有任何 build 基能搭出它');
    });

    // 循环依赖（按 in 和工具连边：做 X 需要 Y / 用 Y 当工具）
    (function () {
      var graph = {};
      bases.forEach(function (b) {
        if (b.op !== 'make' || !b.out) return;
        Object.keys(b.out).forEach(function (o) {
          if (!isCandItem(o)) return;
          graph[o] = graph[o] || {};
          Object.keys(b.in || {}).forEach(function (k) { if (isCandItem(k)) graph[o][k] = true; });
          (b.tools || []).forEach(function (k) { if (isCandItem(k)) graph[o][k] = true; });
        });
      });
      var state = {};
      var visit = function (n, path) {
        if (state[n] === 2) return false;
        if (state[n] === 1) { E('CYCLE', '物品 ' + n, '循环依赖：' + path.concat(n).join(' → ')); return true; }
        state[n] = 1;
        var hit = false;
        Object.keys(graph[n] || {}).forEach(function (m) { if (visit(m, path.concat(n))) hit = true; });
        state[n] = 2;
        return hit;
      };
      Object.keys(graph).forEach(function (n) { if (!state[n]) visit(n, []); });
    })();

    /* ---------- 5. 查重：和主站/同批/其他批比对 ---------- */
    function sig(b) {
      var norm = function (o) { return Object.keys(o || {}).sort().map(function (k) { return k + ':' + o[k]; }).join(','); };
      return [b.op, norm(b.in), norm(b.out), b.struct || '', b.rid || '', b.kind || '', b.food || '', (b.tools || []).slice().sort().join('+')].join('|');
    }
    function sameExceptNumbers(a, b) {
      return a.op === b.op && JSON.stringify(a.in || {}) === JSON.stringify(b.in || {}) && JSON.stringify(a.out || {}) === JSON.stringify(b.out || {}) && (a.struct || '') === (b.struct || '') && (a.rid || '') === (b.rid || '') && (a.kind || '') === (b.kind || '') && (a.food || '') === (b.food || '');
    }
    bases.forEach(function (b) {
      var where = b.id + ' ' + b.name;
      var all = mainBases.concat(bases.filter(function (x) { return x !== b; }));
      all.forEach(function (e) {
        if (!e || e === b) return;
        if (sameExceptNumbers(b, e)) {
          var sameTools = (b.tools || []).slice().sort().join('+') === (e.tools || []).slice().sort().join('+');
          var exact = sameTools && sig(b) === sig(e);
          var gatherExact = b.op === 'gather' && sameTools && b.rid === e.rid && b.mult === e.mult && b.success === e.success && (b.night_ok || false) === (e.night_ok || false);
          var buildExact = b.op === 'build' && sameTools && b.struct === e.struct && JSON.stringify(b.in || {}) === JSON.stringify(e.in || {});
          if (gatherExact || buildExact) { E('BASE_DUP', where, '和 ' + e.id + ' ' + e.name + ' 完全一样（同资源/设施、同工具、同倍率/成功率）'); return; }
          if (b.vs) I('NEAR_DUP_EXPLAINED', where, '和 ' + e.id + ' ' + e.name + ' 结构接近（已用 vs 写明差异）：' + b.vs);
          else W('NEAR_DUP', where, '和 ' + e.id + ' ' + e.name + ' 结构接近（' + (exact ? '只差数字' : '工具或数字不同') + '），请加 vs 字段写清差在哪、为什么值得单列');
        }
      });
    });

    var stats = { items: candItemNames.length, structs: candStructNames.length, bases: bases.length };
    return out(stats);
  }

  return { VERSION: VERSION, STATUSES: STATUSES, OPS: OPS, NEEDS: NEEDS, USE_KINDS: USE_KINDS, ITEM_KINDS: ITEM_KINDS, UNITS: UNITS, validateBatch: validateBatch };
});
