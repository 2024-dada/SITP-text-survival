/* Olorua Crafting · crafting 通用接口。
   一个产物（product）就是一条配方：原料 → 产物 + 废料，附耗时、工具/设施门槛与说明。
   本模块只做三件事：登记（register）、检查并给出意见（review）、导出源码/JSON（export）。
   设计原则（与用户约定）：
   - 指标由研究员与审查员共同决定；本模块只按已有规则给出意见，不替他们拍板。
   - 检查（review）只报告问题与建议，不阻止任何导出；能否导出由研究员与审查员判断。
   - 内核质量守恒是结算底线，但导出接口不因此拒绝输出源码——意见里如实写明，供双方判断。
   - 所有数值仍是虚构模拟设定，不是现实工艺或 Olorua 实测。

   v1.2.0 修复：simulate 之前不传 toolId 也不传 useTool，凡是带工具门槛的配方必然报“未造出”，
   看不出是缺工具还是配方有问题。现在会自动挑选本局随身工具里能力达标的完好工具再试跑；
   找不到就明确报告缺什么工具、现有工具能力（reason:'missing_tool'），不再把缺工具伪装成“配方不可行”；
   只有显式传 options.skipTool:true 才传 useTool:false 跳过工具门槛，并在 assumptions 里写明未验证。
   设施门槛不能跳过，未完工时返回 reason:'missing_facility'。所有结果带 assumptions 说明试跑前提。

   v1.1.0 优化（形式/功能/内容各三项，保持旧接口兼容）：
   形式：① review 返回 counts/grouped/headline 分级结构；② toSource 支持 pretty 头注释与对齐字段、
         toSourceBlock 生成可粘贴整块；③ formatList 按类别分组、标状态与双方确认，formatReview 分级渲染。
   功能：④ simulate 在克隆世界上真实试跑 craft（不改动本局）；⑤ diff + fromJSON 支持 dryRun/merge，
         先看差异再导入；⑥ fingerprint + manifest 版本化，产出可比对摘要。
   内容：⑦ register 支持 category/tags/depends/effect 元数据；⑧ review 增加语义检查（产率异常、循环依赖、
         依赖缺失、效果需确认）；⑨ dependencyGraph/effectsOf 给出依赖图与效果链，供后续工具继承。

   接口：VERSION、register、unregister、get、list、review、formatReview、formatList、toSource、
        toSourceBlock、toJSON、fromJSON、diff、fingerprint、manifest、simulate、dependencyGraph、
        effectsOf、resetBuiltin()。Node 与浏览器双导出。 */
(function (root, factory) {
  'use strict';
  var api = factory(root && root.LabCore ? root.LabCore : (typeof require === 'function' ? require('./core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LabCrafting = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (LabCore) {
  'use strict';
  var VERSION = 'lab-crafting-1.2.0';
  var registry = Object.create(null);
  var ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
  var KINDS = ['impact', 'cutting', 'edge'];
  var CATEGORIES = ['材料', '工具', '容器', '结构', '其它'];
  // 内置产物的展示元数据（不修改内核，仅用于分类与依赖展示）。
  var BUILTIN_META = {
    cord: { category:'材料', tags:['纤维', '捆扎'], effect:'作为绑扎/连接材料' },
    charcoal: { category:'材料', tags:['燃料'], effect:'燃料' },
    basket: { category:'容器', tags:['编织'], effect:'盛放与搬运' },
    clay_pot: { category:'容器', tags:['陶', '需窑'], effect:'盛放', depends:[] },
    wooden_bowl: { category:'容器', tags:['木作'], effect:'盛放' },
    net: { category:'结构', tags:['编织'], effect:'围挡/捕获', depends:['cord'] },
    mat: { category:'结构', tags:['编织'], effect:'铺垫' },
    rope_ladder: { category:'结构', tags:['绳'], effect:'攀爬', depends:['cord'] },
    fish_trap: { category:'结构', tags:['编织'], effect:'诱捕装置（不代表本岛有可捕鱼资源）', depends:['cord'] },
    stone_blade: { category:'工具', tags:['石作', '刃'], effect:'切割' },
    bone_awl: { category:'工具', tags:['骨作', '锥'], effect:'穿刺' },
    shell_knife: { category:'工具', tags:['贝作', '刃'], effect:'切割' }
  };

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o || {}, k); }
  function record(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function text(v, max) { return typeof v === 'string' && v.trim() ? v.trim().slice(0, max || 500) : ''; }

  // 载入内核内置产物作为初始登记；元数据只在缺省时补上，不覆盖研究者改动。
  function resetBuiltin() {
    registry = Object.create(null);
    var builtin = LabCore && LabCore.BUILTIN_PRODUCTS ? LabCore.BUILTIN_PRODUCTS : {};
    Object.keys(builtin).forEach(function (id) {
      var r = clone(builtin[id]); r.id = id;
      var meta = BUILTIN_META[id] || {};
      r.category = r.category || meta.category || '其它';
      r.tags = Array.isArray(r.tags) ? r.tags.slice() : (meta.tags || []).slice();
      r.effect = r.effect || meta.effect || '';
      r.depends = Array.isArray(r.depends) ? r.depends.slice() : (meta.depends || []).slice();
      r.status = r.status || '内置';
      registry[id] = r;
    });
    return list();
  }

  /* 归一化一条产物。结构不可解析时抛错；指标问题一律交给 review 报告。 */
  function normalize(recipe) {
    if (!record(recipe)) throw new TypeError('产物必须是对象');
    var id = recipe.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new TypeError('产物编号须为 1–40 位小写英文/数字/下划线');
    var inputs = recipe.inputs;
    if (!record(inputs) || !Object.keys(inputs).length) throw new TypeError('产物 ' + id + ' 缺少原料配方 inputs');
    var cleanInputs = {};
    Object.keys(inputs).forEach(function (m) {
      var g = inputs[m];
      if (!ID_RE.test(m) || !Number.isSafeInteger(g) || g < 1) throw new TypeError('原料 ' + m + ' 的克数无效');
      cleanInputs[m] = g;
    });
    var out = {
      id: id,
      name: text(recipe.name, 60) || id,
      inputs: cleanInputs,
      output: typeof recipe.output === 'string' && recipe.output ? recipe.output : id,
      amount: recipe.amount, waste: recipe.waste === undefined ? 0 : recipe.waste, time: recipe.time,
      note: text(recipe.note, 500),
      category: CATEGORIES.indexOf(recipe.category) >= 0 ? recipe.category : '其它',
      tags: Array.isArray(recipe.tags) ? recipe.tags.filter(function (t) { return typeof t === 'string'; }).slice(0, 12).map(function (t) { return t.slice(0, 24); }) : [],
      depends: Array.isArray(recipe.depends) ? recipe.depends.filter(function (d) { return typeof d === 'string' && ID_RE.test(d); }).slice(0, 20) : [],
      effect: text(recipe.effect, 500),
      status: typeof recipe.status === 'string' ? recipe.status : '草稿',
      researcher: recipe.researcher === undefined ? null : recipe.researcher,
      reviewer: recipe.reviewer === undefined ? null : recipe.reviewer
    };
    if (recipe.gatherMinutesSaved !== undefined) out.gatherMinutesSaved = recipe.gatherMinutesSaved;
    if (recipe.tool !== undefined) {
      if (!record(recipe.tool) || KINDS.indexOf(recipe.tool.kind) < 0 || !Number.isSafeInteger(recipe.tool.min) || recipe.tool.min < 0 || recipe.tool.min > 6) throw new TypeError('工具门槛无效');
      out.tool = { kind: recipe.tool.kind, min: recipe.tool.min };
    }
    if (recipe.facility !== undefined) {
      if (typeof recipe.facility !== 'string' || !recipe.facility.trim()) throw new TypeError('设施要求无效');
      out.facility = recipe.facility.trim();
    }
    return out;
  }

  function register(recipe) { var out = normalize(recipe); registry[out.id] = out; return clone(out); }
  function unregister(id) { if (own(registry, id)) { delete registry[id]; return true; } return false; }
  function get(id) { return own(registry, id) ? clone(registry[id]) : null; }
  function list() { return Object.keys(registry).map(function (id) { return clone(registry[id]); }); }

  /* 检查产物，返回意见；不修改登记、不阻止导出。
     分级：error 结算会失败、warn 需双方确认、info 提示。 */
  function review(recipe) {
    var issues = [];
    function add(level, textValue) { issues.push({ level: level, text: textValue }); }
    var id = recipe && recipe.id, inputs = recipe && recipe.inputs;
    if (typeof id !== 'string' || !ID_RE.test(id) || id === 'wood_tool') add('error','请使用字母开头的有效编号，避开专用编号 wood_tool');
    if (record(inputs)) Object.keys(inputs).forEach(function (m) {
      if (!ID_RE.test(m) || !Number.isSafeInteger(inputs[m]) || inputs[m] < 1 || inputs[m] > 1000000) add('error','原料编号或克数无效：' + m);
    });
    if (!record(inputs) || !Object.keys(inputs).length) add('error', '缺少原料配方 inputs');
    var inSum = record(inputs) ? Object.keys(inputs).reduce(function (n, m) { return n + (Number.isSafeInteger(inputs[m]) ? inputs[m] : 0); }, 0) : 0;
    var amount = recipe && recipe.amount, waste = recipe && (recipe.waste === undefined ? 0 : recipe.waste);
    if (!Number.isSafeInteger(amount) || amount < 1) add('error', '产量 amount 必须是正整数克');
    if (!Number.isSafeInteger(waste) || waste < 0) add('error', '废料 waste 必须是非负整数克');
    if (!Number.isSafeInteger(recipe && recipe.time) || recipe.time < 1 || recipe.time > 10000) add('error', '耗时应为 1–10000 整数分钟');
    if (amount > 1000000 || waste > 1000000) add('error', '成品或废料不能超过 1000000 克');
    if (Number.isSafeInteger(amount) && Number.isSafeInteger(waste) && inSum !== amount + waste) {
      add('error', '质量账不平：原料合计 ' + inSum + ' g，产量 ' + amount + ' g + 废料 ' + waste + ' g = ' + (amount + waste) + ' g；结算时会记红色账本异常并回滚，请研究员与审查员确认后调整');
    }
    var materials = LabCore && LabCore.materials ? LabCore.materials : {};
    if (record(inputs)) Object.keys(inputs).forEach(function (m) { if (!own(materials, m)) add('warn', '原料 ' + m + ' 不在内核已登记材料中'); });
    if (recipe && recipe.output && !own(materials, recipe.output)) add('warn', '产物 ' + recipe.output + ' 不在内核已登记材料中');
    if (recipe && recipe.gatherMinutesSaved !== undefined &&
        (!Number.isInteger(recipe.gatherMinutesSaved) || recipe.gatherMinutesSaved < 1 || recipe.gatherMinutesSaved > 10 ||
         own(materials,id) || (recipe.output && recipe.output !== id))) add('error','采集加速需要独立的新产物编号和 1–10 整数分钟');
    if (recipe && recipe.tool) {
      if (KINDS.indexOf(recipe.tool.kind) < 0) add('error', '工具能力种类无效');
      else if (!Number.isSafeInteger(recipe.tool.min) || recipe.tool.min < 0 || recipe.tool.min > 6) add('error', '工具门槛应为 0–6 的整数等级');
    }
    // 语义检查（内容优化）：产率、依赖与效果。
    if (Number.isSafeInteger(amount) && amount > 0 && inSum > 0) {
      var ratio = amount / inSum;
      if (ratio > 0.95) add('warn', '产率 ' + Math.round(ratio * 100) + '% 偏高（接近原料全量），请双方确认是否符合模拟设定');
      else if (ratio < 0.2) add('warn', '产率 ' + Math.round(ratio * 100) + '% 偏低，请双方确认废料设定');
    }
    if (recipe && recipe.depends) {
      if (recipe.depends.indexOf(id) >= 0) add('error', '循环依赖：产物把自身列为依赖');
      recipe.depends.forEach(function (d) { if (d !== id && !own(registry, d)) add('warn', '依赖的产物 ' + d + ' 尚未登记'); });
    }
    if (recipe && recipe.effect) add('info', '声明了模拟效果「' + recipe.effect + '」：效果是否成立由研究员与审查员判断，系统不验证现实工艺');
    var agree = (recipe && recipe.researcher) && (recipe && recipe.reviewer);
    if (!agree) add('info', '尚未双方确认：研究员与审查员都给出意见后，才可标为「已定稿」；导出本身不受此限制');
    else add('info', '研究员与审查员均已给出意见，是否定稿由双方判断');
    var counts = { error:0, warn:0, info:0 };
    issues.forEach(function (x) { counts[x.level] = (counts[x.level] || 0) + 1; });
    var grouped = { error:[], warn:[], info:[] };
    issues.forEach(function (x) { grouped[x.level].push(x.text); });
    return { id: id, ok: counts.error === 0, issues: issues, counts: counts, grouped: grouped,
      headline: counts.error ? counts.error + ' 项结算风险，需双方确认' : '无结算阻断项，指标仍由双方决定',
      summary: counts.error ? counts.error + ' 项结算风险，需双方确认' : '无结算阻断项，指标仍由双方决定' };
  }

  // 形式：分级渲染检查意见，带计数摘要。
  function formatReview(r) {
    if (!r) return '';
    var lines = ['【检查摘要】' + r.headline + '（风险 ' + (r.counts.error || 0) + ' / 提醒 ' + (r.counts.warn || 0) + ' / 提示 ' + (r.counts.info || 0) + '）'];
    [['error', '结算风险'], ['warn', '需双方确认'], ['info', '提示']].forEach(function (pair) {
      var arr = r.grouped[pair[0]] || [];
      if (arr.length) lines.push('\n' + pair[1] + '（' + arr.length + '）：\n' + arr.map(function (x) { return '  - ' + x; }).join('\n'));
    });
    return lines.join('\n');
  }

  // 形式：按类别分组、标状态与双方确认的产物清单。
  function formatList(items) {
    var rows = items && items.length ? items : list();
    if (!rows.length) return '暂无产物。';
    var groups = {}, order = [];
    rows.forEach(function (p) {
      var c = p.category || '其它';
      if (!groups[c]) { groups[c] = []; order.push(c); }
      groups[c].push(p);
    });
    order.sort(function (a, b) { var ia = CATEGORIES.indexOf(a), ib = CATEGORIES.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    return order.map(function (c) {
      return '【' + c + '】\n' + groups[c].map(function (p) {
        var flag = (p.researcher ? '研究✓' : '研究✗') + ' / ' + (p.reviewer ? '审查✓' : '审查✗');
        var inputs = Object.keys(p.inputs || {}).map(function (m) { return m + ':' + p.inputs[m]; }).join('、');
        return '  ' + p.id + '｜' + (p.name || p.id) + '｜' + (p.status || '草稿') + '｜' + flag +
          '\n    原料 ' + inputs + ' → ' + (p.amount || '?') + 'g（废料 ' + (p.waste || 0) + 'g，' + (p.time || '?') + ' 分钟）' +
          (p.effect ? '\n    模拟效果：' + p.effect : '') +
          (p.judgeOpinion ? '\n    审查员：' + String(p.judgeOpinion).slice(0, 100) : '');
      }).join('\n');
    }).join('\n\n');
  }

  // 内容：稳定指纹（字段排序后序列化再取哈希），供版本化与差异比对。
  function fingerprint(recipe) {
    var core = { gatherMinutesSaved:recipe.gatherMinutesSaved, id:recipe.id, name:recipe.name, inputs:recipe.inputs, output:recipe.output, amount:recipe.amount,
      waste:recipe.waste, time:recipe.time, tool:recipe.tool || null, facility:recipe.facility || null,
      category:recipe.category || '其它', tags:(recipe.tags || []).slice(), depends:(recipe.depends || []).slice(), effect:recipe.effect || '' };
    var s = JSON.stringify(core, function (k, v) {
      if (Array.isArray(v)) return v.slice().map(function (x) { return x && typeof x === 'object' ? JSON.parse(JSON.stringify(x, function (kk, vv) { return vv && typeof vv === 'object' && !Array.isArray(vv) ? Object.keys(vv).sort().reduce(function (o, key) { o[key] = vv[key]; return o; }, {}) : vv; })) : x; }).sort();
      if (v && typeof v === 'object') { var o = {}; Object.keys(v).sort().forEach(function (kk) { o[kk] = v[kk]; }); return o; }
      return v;
    });
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function manifest() {
    var items = list();
    return { version: VERSION, rules: LabCore && LabCore.VERSION ? LabCore.VERSION : '未提供', count: items.length,
      products: items.map(function (p) { return { id:p.id, name:p.name, category:p.category, status:p.status, fingerprint:fingerprint(p) }; }) };
  }

  // 功能：与当前登记比较差异（按指纹），不修改任何状态。
  function diff(recipes) {
    var incoming = (recipes || []).map(function (r) { return normalize(r); });
    var out = { added:[], changed:[], unchanged:[], removed:[] };
    var seen = {};
    incoming.forEach(function (r) {
      seen[r.id] = true;
      var old = registry[r.id];
      if (!old) out.added.push(r.id);
      else if (fingerprint(old) !== fingerprint(r)) out.changed.push(r.id);
      else out.unchanged.push(r.id);
    });
    Object.keys(registry).forEach(function (id) { if (!seen[id]) out.removed.push(id); });
    return out;
  }

  /* 功能：dryRun 只返回将要发生的差异；mode=merge（保留未提及的）或 replace（移除未提及的）。
     默认 replace + 实际写入，保持旧 fromJSON 行为兼容。 */
  function fromJSON(text, options) {
    options = options || {};
    var data = typeof text === 'string' ? JSON.parse(text) : text;
    var arr = Array.isArray(data) ? data : (record(data) ? Object.keys(data).map(function (id) { return Object.assign({ id: id }, data[id]); }) : null);
    if (!arr) throw new TypeError('产物 JSON 必须是数组或以 id 为键的对象');
    var normalized = arr.map(normalize);
    var report = diff(normalized);
    if (options.dryRun) return report;
    if (options.mode === 'merge') {
      normalized.forEach(function (r) { registry[r.id] = r; });
    } else {
      registry = Object.create(null);
      normalized.forEach(function (r) { registry[r.id] = r; });
    }
    return report;
  }

  /* 功能：在克隆世界上真实试跑 craft，核对能否造出、账本是否平、耗时多少，不改动本局。
     options: { toolId?, skipTool? }
     - 配方有工具门槛时：优先用 options.toolId；否则在本局随身工具里自动挑一件能力达标的完好工具带上；
       找不到就明确报告缺什么工具、现有工具能力，不把“缺工具”伪装成“配方不可行”。
     - 只有显式 skipTool:true 才传 useTool:false 跳过工具门槛，并在 assumptions 里写明“工具门槛未验证”，
       绝不默认跳过——否则会误报“能造”，实际造不出来。
     - 设施门槛不会被跳过；未完工时明确报告缺哪座设施。 */
  function simulate(recipe, world, options) {
    options = options || {};
    if (!LabCore || !record(world)) return { ok:false, message:'缺少内核或世界状态', issues:review(recipe).issues };
    var copy = clone(world);
    var r = normalize(recipe);
    var catalog = {};
    Object.keys(copy.products || LabCore.BUILTIN_PRODUCTS || {}).forEach(function (id) { catalog[id] = clone((copy.products || LabCore.BUILTIN_PRODUCTS)[id]); });
    catalog[r.id] = clone(r);
    copy.products = catalog;

    var check = review(r);
    if (check.counts.error) {
      return { ok:false, reason:'invalid_recipe', message:r.id === 'wood_tool' ? 'wood_tool 是内核专用编号，请更换编号' : '请修正配方，质量上限 1000000 克，耗时 1–10000 分钟', review:check };
    }
    var assumptions = [], action = { type:'craft', product:r.id, purpose:'crafting 试跑验证' };
    if (options.supplyMaterials === true) {
      var added = [];
      Object.keys(r.inputs || {}).forEach(function (m) {
        var needAmt = r.inputs[m], haveAmt = Number(copy.inventory[m]) || 0;
        if (haveAmt < needAmt) {
          var diff = needAmt - haveAmt;
          copy.inventory[m] = needAmt;
          if (copy.ledger) {
            copy.ledger.initialMass = (copy.ledger.initialMass || 0) + diff;
            copy.ledger.currentMass = (copy.ledger.currentMass || 0) + diff;
          }
          added.push((LabCore.materials && LabCore.materials[m] ? LabCore.materials[m].name : m) + ' ' + diff + 'g');
        }
      });
      if (added.length) assumptions.push('试跑已在克隆世界中临时补足背包原料（' + added.join('、') + '），不改动本局库存');
    }
    var perception = null;
    try { perception = LabCore.perceive(copy); }
    catch (e) { return { ok:false, message:'无法读取克隆世界：' + e.message, assumptions:assumptions, issues:review(r).issues }; }
    // 工具门槛：挑一件达标的完好工具，或用显式指定的工具；缺工具则如实报告。
    if (r.tool) {
      var need = r.tool.kind + ' ≥ ' + r.tool.min;
      if (options.skipTool === true) {
        delete catalog[r.id].tool;
        action.useTool = false;
        assumptions.push('显式跳过工具门槛：只验证原料/账本/耗时，工具要求（' + need + '）未验证');
      } else {
        var usable = perception.tools.filter(function (t) { return t.mass > 0 && t.durability > 0; });
        var chosen = options.toolId ? usable.filter(function (t) { return t.id === options.toolId; })[0] : null;
        if (options.toolId && !chosen) {
          return { ok:false, message:'指定的工具不在本局随身工具里或已损耗', reason:'tool_not_found',
            required:{ kind:r.tool.kind, min:r.tool.min }, toolId:options.toolId, assumptions:assumptions,
            available:usable.map(function (t) { return { id:t.id, capabilities:t.capabilities }; }), issues:review(r).issues };
        }
        if (!chosen) chosen = usable.filter(function (t) { return t.capabilities[r.tool.kind] >= r.tool.min; })[0];
        if (!chosen) {
          return { ok:false, message:'缺少合格工具：试跑需要 ' + need + '，本局没有达标的完好工具', reason:'missing_tool',
            required:{ kind:r.tool.kind, min:r.tool.min }, assumptions:assumptions,
            available:usable.map(function (t) { return { id:t.id, capabilities:t.capabilities }; }), issues:review(r).issues };
        }
        action.toolId = chosen.id;
        assumptions.push('自动选用随身工具「' + (chosen.type || chosen.id) + '」（' + need + '）');
      }
    }
    // 设施门槛：不能跳过，未完工就明确报告。
    if (r.facility) {
      var fac = perception.location.facilities.filter(function (f) { return f.type === r.facility && f.complete; })[0];
      if (!fac) {
        return { ok:false, message:'缺少完工设施：试跑需要 ' + r.facility, reason:'missing_facility',
          required:{ facility:r.facility }, assumptions:assumptions, issues:review(r).issues };
      }
      assumptions.push('使用本局已完工设施「' + r.facility + '」');
    }

    var result;
    try { result = LabCore.act(copy, action); }
    catch (e) { return { ok:false, message:'试跑异常：' + e.message, assumptions:assumptions, issues:review(r).issues }; }
    var bal = result.event && result.event.massBalance ? result.event.massBalance : null;
    return { ok:!!result.ok, message:result.message, before:bal ? bal.before : null, after:bal ? bal.after : null,
      massBalanced:!!bal && bal.before === bal.after, time:result.event && result.event.time ? result.event.time.duration : null,
      outputs:result.event ? result.event.outputs : [], usedToolId:action.toolId || null, skipTool:action.useTool === false,
      assumptions:assumptions, review:review(r) };
  }

  // 内容：依赖图与效果链，供后续工具继承效果时查询。
  function dependencyGraph() {
    var items = list(), nodes = items.map(function (p) { return p.id; }), edges = [];
    items.forEach(function (p) {
      var deps = (p.depends || []).slice();
      Object.keys(p.inputs || {}).forEach(function (m) {
        var producer = items.find(function (q) { return q.output === m && q.id !== p.id; });
        if (producer) deps.push(producer.id);
      });
      deps.filter(function (d, i) { return nodes.indexOf(d) >= 0 && deps.indexOf(d) === i; })
        .forEach(function (d) { edges.push({ from:p.id, to:d }); });
    });
    return { nodes:nodes, edges:edges };
  }
  function effectsOf(id) {
    var graph = dependencyGraph();
    var direct = graph.edges.filter(function (e) { return e.to === id; }).map(function (e) { return e.from; });
    var effects = direct.map(function (pid) { var p = get(pid); return { id:pid, name:p && p.name, effect:p && p.effect }; });
    var self = get(id);
    return { id:id, effect:self && self.effect, downstream:effects };
  }

  // 形式：源码导出——默认单行保持兼容；pretty 输出带头注释与对齐字段；toSourceBlock 生成整块。
  function toSource(recipe, options) {
    options = options || {};
    var id = recipe.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new TypeError('产物编号无效，无法导出源码');
    var inputs = Object.keys(recipe.inputs || {}).map(function (m) { return (ID_RE.test(m) ? m : JSON.stringify(m)) + ':' + JSON.stringify(recipe.inputs[m]); }).join(', ');
    var parts = ['name:' + JSON.stringify(recipe.name || id), 'inputs:{' + inputs + '}',
      'amount:' + (Number.isSafeInteger(recipe.amount) ? recipe.amount : 'null'),
      'waste:' + (Number.isSafeInteger(recipe.waste) ? recipe.waste : 0),
      'time:' + (Number.isSafeInteger(recipe.time) ? recipe.time : 30)];
    parts.push('output:' + JSON.stringify(recipe.output || id));
    if (recipe.tool) parts.push('tool:{kind:' + JSON.stringify(recipe.tool.kind) + ',min:' + JSON.stringify(recipe.tool.min) + '}');
    if (recipe.facility) parts.push('facility:' + JSON.stringify(recipe.facility));
    if (recipe.category && recipe.category !== '其它') parts.push('category:' + JSON.stringify(recipe.category));
    if (recipe.tags && recipe.tags.length) parts.push('tags:' + JSON.stringify(recipe.tags));
    if (recipe.depends && recipe.depends.length) parts.push('depends:' + JSON.stringify(recipe.depends));
    if (recipe.gatherMinutesSaved !== undefined) parts.push('gatherMinutesSaved:' + JSON.stringify(recipe.gatherMinutesSaved));
    if (recipe.effect) parts.push('effect:' + JSON.stringify(recipe.effect));
    if (recipe.note) parts.push('note:' + JSON.stringify(recipe.note));
    if (!options.pretty) return id + ': Object.freeze({ ' + parts.join(', ') + ' })';
    var indent = '    ';
    return id + ': Object.freeze({\n' + parts.map(function (p) { return indent + p; }).join(',\n') + '\n  })';
  }
  function toSourceBlock(recipes, options) {
    options = options || {};
    var items = recipes && recipes.length ? recipes : list();
    var r = review(items[0] || {});
    var header = ['// Olorua Crafting 产物片段 · ' + VERSION + ' · 规则 ' + (LabCore && LabCore.VERSION ? LabCore.VERSION : '未提供'),
      '// 全部为虚构模拟设定，非现实工艺；指标由研究员与审查员共同决定，系统不替双方拍板。',
      '// 检查意见（不拦截导出）：' + r.headline].concat((r.issues || []).map(function (x) { return '// [' + x.level + '] ' + x.text.replace(/[\r\n\u2028\u2029]/g, ' '); }));
    return header.join('\n') + '\n' + items.map(function (p) { return '  ' + toSource(p, { pretty:true }) + ','; }).join('\n');
  }

  function toJSON(recipes) { return JSON.stringify(recipes && recipes.length ? recipes : list(), null, 2); }

  resetBuiltin();
  return Object.freeze({ VERSION: VERSION, normalize: normalize, register: register, unregister: unregister, get: get, list: list,
    review: review, formatReview: formatReview, formatList: formatList, toSource: toSource, toSourceBlock: toSourceBlock,
    toJSON: toJSON, fromJSON: fromJSON, diff: diff, fingerprint: fingerprint, manifest: manifest, simulate: simulate,
    dependencyGraph: dependencyGraph, effectsOf: effectsOf, resetBuiltin: resetBuiltin });
}));
