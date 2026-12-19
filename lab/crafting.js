/* Olorua Lab · crafting 通用接口。
   一个产物（product）就是一条配方：原料 → 产物 + 废料，附耗时、工具/设施门槛与说明。
   本模块只做三件事：登记（register）、检查并给出意见（review）、导出源码/JSON（export）。
   设计原则（与用户约定）：
   - 指标由研究员与审查员共同决定；本模块只按已有规则给出意见，不替他们拍板。
   - 检查（review）只报告问题与建议，不阻止任何导出；能否导出由研究员与审查员判断。
   - 内核质量守恒是结算底线，但导出接口不因此拒绝输出源码——意见里如实写明，供双方判断。
   - 所有数值仍是虚构模拟设定，不是现实工艺或 Olorua 实测。
   接口：LabCrafting.VERSION、register(recipe)、unregister(id)、get(id)、list()、review(recipe)、
        toSource(recipe)、toJSON(recipes)、fromJSON(text)、resetBuiltin()。
   Node 与浏览器双导出。 */
(function (root, factory) {
  'use strict';
  var api = factory(root && root.LabCore ? root.LabCore : (typeof require === 'function' ? require('./core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LabCrafting = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (LabCore) {
  'use strict';
  var VERSION = 'lab-crafting-1.0.0';
  var registry = Object.create(null);
  var ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
  var KINDS = ['impact', 'cutting', 'edge'];

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o || {}, k); }
  function record(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  // 载入内核内置产物作为初始登记（如果内核未提供则为空，接口仍可用）。
  function resetBuiltin() {
    registry = Object.create(null);
    var builtin = LabCore && LabCore.BUILTIN_PRODUCTS ? LabCore.BUILTIN_PRODUCTS : {};
    Object.keys(builtin).forEach(function (id) { registry[id] = clone(builtin[id]); registry[id].id = id; });
    return list();
  }

  /* 登记一条产物。recipe: { id, name, inputs:{材料:整数克}, amount, waste, time,
     output?, tool?:{kind,min}, facility?, note?, status?, researcher?, reviewer? }
     返回归一化的产物对象；抛出仅用于“结构完全不可解析”，指标问题一律走 review 意见。 */
  function register(recipe) {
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
      name: typeof recipe.name === 'string' && recipe.name.trim() ? recipe.name.trim().slice(0, 60) : id,
      inputs: cleanInputs,
      output: typeof recipe.output === 'string' && recipe.output ? recipe.output : id,
      amount: recipe.amount, waste: recipe.waste === undefined ? 0 : recipe.waste, time: recipe.time,
      note: recipe.note === undefined ? '' : String(recipe.note).slice(0, 500),
      status: typeof recipe.status === 'string' ? recipe.status : '草稿',
      researcher: recipe.researcher === undefined ? null : recipe.researcher,
      reviewer: recipe.reviewer === undefined ? null : recipe.reviewer
    };
    if (recipe.tool !== undefined) {
      if (!record(recipe.tool) || KINDS.indexOf(recipe.tool.kind) < 0 || !Number.isSafeInteger(recipe.tool.min) || recipe.tool.min < 0 || recipe.tool.min > 5) throw new TypeError('工具门槛无效');
      out.tool = { kind: recipe.tool.kind, min: recipe.tool.min };
    }
    if (recipe.facility !== undefined) {
      if (typeof recipe.facility !== 'string' || !recipe.facility.trim()) throw new TypeError('设施要求无效');
      out.facility = recipe.facility.trim();
    }
    registry[id] = out;
    return out;
  }

  function unregister(id) { if (own(registry, id)) { delete registry[id]; return true; } return false; }
  function get(id) { return own(registry, id) ? clone(registry[id]) : null; }
  function list() { return Object.keys(registry).map(function (id) { return clone(registry[id]); }); }

  /* 检查产物，返回意见；不修改登记、不阻止导出。
     意见分级：error（结算会失败）、warn（需双方确认）、info（提示）。 */
  function review(recipe) {
    var issues = [];
    function add(level, text) { issues.push({ level: level, text: text }); }
    var id = recipe && recipe.id;
    var inputs = recipe && recipe.inputs;
    if (!record(inputs) || !Object.keys(inputs).length) add('error', '缺少原料配方 inputs');
    var inSum = record(inputs) ? Object.keys(inputs).reduce(function (n, m) { return n + (Number.isSafeInteger(inputs[m]) ? inputs[m] : 0); }, 0) : 0;
    var amount = recipe && recipe.amount, waste = recipe && recipe.waste || 0;
    if (!Number.isSafeInteger(amount) || amount < 1) add('error', '产量 amount 必须是正整数克');
    if (!Number.isSafeInteger(waste) || waste < 0) add('error', '废料 waste 必须是非负整数克');
    if (!Number.isSafeInteger(recipe && recipe.time) || recipe.time < 1) add('warn', '耗时 time 建议为正整数分钟');
    if (Number.isSafeInteger(amount) && Number.isSafeInteger(waste) && inSum !== amount + waste) {
      add('error', '质量账不平：原料合计 ' + inSum + ' g，产量 ' + amount + ' g + 废料 ' + waste + ' g = ' + (amount + waste) + ' g；结算时会记红色账本异常并回滚，请研究员与审查员确认后调整');
    }
    var materials = LabCore && LabCore.materials ? LabCore.materials : {};
    if (record(inputs)) Object.keys(inputs).forEach(function (m) { if (!own(materials, m)) add('warn', '原料 ' + m + ' 不在内核已登记材料中'); });
    if (recipe && recipe.output && !own(materials, recipe.output)) add('warn', '产物 ' + recipe.output + ' 不在内核已登记材料中');
    if (recipe && recipe.tool) {
      if (KINDS.indexOf(recipe.tool.kind) < 0) add('error', '工具能力种类无效');
      else if (!Number.isSafeInteger(recipe.tool.min) || recipe.tool.min < 0 || recipe.tool.min > 5) add('warn', '工具门槛建议为 0–5 的整数等级');
    }
    var agree = (recipe && recipe.researcher) && (recipe && recipe.reviewer);
    if (!agree) add('info', '尚未双方确认：研究员与审查员都给出意见后，才可标为“已定稿”；导出本身不受此限制');
    else add('info', '研究员与审查员均已给出意见，是否定稿由双方判断');
    var errors = issues.filter(function (x) { return x.level === 'error'; });
    return { id: id, ok: errors.length === 0, issues: issues,
      summary: errors.length ? '有 ' + errors.length + ' 项结算风险，需双方确认' : '无结算阻断项，指标仍由双方决定' };
  }

  /* 导出为可直接加入内核 BUILTIN_PRODUCTS 的源码片段。
     只生成源码文本，不写文件、不替研究员决定；质量账问题已在 review 里说明。 */
  function toSource(recipe) {
    var id = recipe.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new TypeError('产物编号无效，无法导出源码');
    var inputs = Object.keys(recipe.inputs || {}).map(function (m) { return m + ':' + recipe.inputs[m]; }).join(', ');
    var parts = ['name:' + JSON.stringify(recipe.name || id), 'inputs:{' + inputs + '}',
      'amount:' + (Number.isSafeInteger(recipe.amount) ? recipe.amount : 'null'),
      'waste:' + (Number.isSafeInteger(recipe.waste) ? recipe.waste : 0),
      'time:' + (Number.isSafeInteger(recipe.time) ? recipe.time : 30)];
    if (recipe.output && recipe.output !== id) parts.push('output:' + JSON.stringify(recipe.output));
    if (recipe.tool) parts.push('tool:{kind:' + JSON.stringify(recipe.tool.kind) + ',min:' + recipe.tool.min + '}');
    if (recipe.facility) parts.push('facility:' + JSON.stringify(recipe.facility));
    if (recipe.note) parts.push('note:' + JSON.stringify(recipe.note));
    return id + ': Object.freeze({ ' + parts.join(', ') + ' })';
  }

  function toJSON(recipes) { return JSON.stringify(recipes && recipes.length ? recipes : list(), null, 2); }
  function fromJSON(text) {
    var data = typeof text === 'string' ? JSON.parse(text) : text;
    var arr = Array.isArray(data) ? data : (record(data) ? Object.keys(data).map(function (id) { return Object.assign({ id: id }, data[id]); }) : null);
    if (!arr) throw new TypeError('产物 JSON 必须是数组或以 id 为键的对象');
    return arr.map(function (r) { return register(r); });
  }

  resetBuiltin();
  return Object.freeze({ VERSION: VERSION, register: register, unregister: unregister, get: get, list: list,
    review: review, toSource: toSource, toJSON: toJSON, fromJSON: fromJSON, resetBuiltin: resetBuiltin });
}));
