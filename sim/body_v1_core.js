/* 自动生成，请勿手改（改动记录第 8 条）。
 * 来源：olorua-framework-js 的 src/sim/matheval.js、src/sim/failure.js、src/body/model_v1.js、resource/snapshots/olorua_body_v1.json；生成命令 node tools/build_web_body.js
 * 内容指纹 d001a3975c98。身体模型 v1：按文献科学化的人体模型（出处见 V1_CHANGES），每 5 分钟一轮，由 sim/body.js 调用。 */
(function (G) {
'use strict';
// 替代原版的 C 库 libmatheval（src/matheval/matheval.lib）。
// 只做一件事：把 "a*exp(-b/2)+c^2" 这样的式子按给定变量值算出数。
// 支持：+ - * / ^（乘方，右结合，优先级高于负号），括号，数字（含 1e-3 写法），
// 常数 e、pi 等，以及 libmatheval 的同名函数。不执行任何代码，只做四则和函数计算。

const CONSTANTS = {
  e: Math.E, log2e: Math.LOG2E, log10e: Math.LOG10E, ln2: Math.LN2, ln10: Math.LN10,
  pi: Math.PI, pi_2: Math.PI / 2, pi_4: Math.PI / 4, '1_pi': 1 / Math.PI, '2_pi': 2 / Math.PI,
  '2_sqrtpi': 2 / Math.sqrt(Math.PI), sqrt2: Math.SQRT2, sqrt1_2: Math.SQRT1_2,
};

// erf 用 Abramowitz–Stegun 7.1.26 近似（误差约 1.5e-7）；libmatheval 用的是系统 C 库，结果在第 7 位小数可能略有差别。
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

const FUNCTIONS = {
  exp: Math.exp, log: Math.log, sqrt: Math.sqrt,
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  cot: (x) => 1 / Math.tan(x), sec: (x) => 1 / Math.cos(x), csc: (x) => 1 / Math.sin(x),
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  acot: (x) => Math.atan(1 / x), asec: (x) => Math.acos(1 / x), acsc: (x) => Math.asin(1 / x),
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  coth: (x) => 1 / Math.tanh(x), sech: (x) => 1 / Math.cosh(x), csch: (x) => 1 / Math.sinh(x),
  asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
  acoth: (x) => Math.atanh(1 / x), asech: (x) => Math.acosh(1 / x), acsch: (x) => Math.asinh(1 / x),
  abs: Math.abs,
  step: (x) => (x < 0 ? 0 : 1),
  delta: (x) => (x === 0 ? Infinity : 0),
  nandelta: (x) => (x === 0 ? NaN : 0),
  erf,
};

function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    if ('+-*/^(),'.includes(ch)) { tokens.push({ type: 'op', value: ch }); i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(i));
    if (num) { tokens.push({ type: 'num', value: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_0-9][A-Za-z_0-9]*/.exec(text.slice(i));
    if (id) { tokens.push({ type: 'id', value: id[0] }); i += id[0].length; continue; }
    throw new SyntaxError(`unexpected character ${ch}`);
  }
  return tokens;
}

// 递归下降解析，得到一棵式子树。
function parse(text) {
  const tokens = tokenize(text);
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = (value) => {
    const t = tokens[pos];
    if (!t || t.value !== value) throw new SyntaxError(`expected ${value}`);
    pos++;
  };

  function expr() {
    let node = term();
    while (peek() && (peek().value === '+' || peek().value === '-')) {
      const op = tokens[pos++].value;
      node = { op, a: node, b: term() };
    }
    return node;
  }
  function term() {
    let node = unary();
    while (peek() && (peek().value === '*' || peek().value === '/')) {
      const op = tokens[pos++].value;
      node = { op, a: node, b: unary() };
    }
    return node;
  }
  function unary() {
    if (peek() && peek().value === '-') { pos++; return { op: 'neg', a: unary() }; }
    if (peek() && peek().value === '+') { pos++; return unary(); }
    return power();
  }
  function power() {
    const base = primary();
    if (peek() && peek().value === '^') { pos++; return { op: '^', a: base, b: unary() }; }
    return base;
  }
  function primary() {
    const t = tokens[pos];
    if (!t) throw new SyntaxError('unexpected end');
    if (t.type === 'num') { pos++; return { num: t.value }; }
    if (t.type === 'op' && t.value === '(') { pos++; const node = expr(); eat(')'); return node; }
    if (t.type === 'id') {
      pos++;
      if (peek() && peek().value === '(') {
        if (!FUNCTIONS[t.value]) throw new SyntaxError(`unknown function ${t.value}`);
        pos++;
        const arg = expr();
        eat(')');
        return { fn: t.value, a: arg };
      }
      if (/^\d/.test(t.value) && !(t.value in CONSTANTS)) throw new SyntaxError(`bad identifier ${t.value}`);
      if (t.value in CONSTANTS) return { num: CONSTANTS[t.value] };
      return { variable: t.value };
    }
    throw new SyntaxError(`unexpected token ${t.value}`);
  }

  const tree = expr();
  if (pos !== tokens.length) throw new SyntaxError('trailing input');
  return tree;
}

function collect(node, out) {
  if (node.variable && !out.includes(node.variable)) out.push(node.variable);
  if (node.a) collect(node.a, out);
  if (node.b) collect(node.b, out);
  return out;
}

function evaluate(node, values) {
  if ('num' in node) return node.num;
  if (node.variable) return values[node.variable];
  if (node.fn) return FUNCTIONS[node.fn](evaluate(node.a, values));
  const a = evaluate(node.a, values);
  switch (node.op) {
    case 'neg': return -a;
    case '+': return a + evaluate(node.b, values);
    case '-': return a - evaluate(node.b, values);
    case '*': return a * evaluate(node.b, values);
    case '/': return a / evaluate(node.b, values);
    case '^': return Math.pow(a, evaluate(node.b, values));
    default: throw new Error(`bad node ${node.op}`);
  }
}

// 与原版 tool_math_eval 的返回一致：{ok:true,value} 或 {ok:false,error}。
function mathEval(expression, variables = []) {
  let tree;
  try {
    tree = parse(String(expression));
  } catch {
    return { ok: false, error: 'expression syntax error' };
  }
  const values = {};
  for (const name of collect(tree, [])) {
    const found = variables.find((v) => v.name === name);
    if (!found) return { ok: false, error: `missing variable: ${name}` };
    values[name] = Number(found.value ?? 0);
  }
  return { ok: true, value: evaluate(tree, values) };
}

// 程序判定衰竭（JS 版新增，改动记录第 3、5 条）。
// 原版由每个系统的 AI 自己调用 mark_failure 宣布衰竭；这里改成：阈值写在档案的 failure_rules 里，
// 程序在每轮全部命令生效后逐条对表，命中就记一条 SetSystemFailure 命令（和其他改动一样可撤销、可回放）。
//
// 一条规则长这样：
// {
//   "id": "thermo_F1",                       规则编号，全档案唯一
//   "system_id": "thermoregulation",         命中时判哪个系统衰竭
//   "when": [ 条件, ... ],                   所有条件同时成立才算命中（“且”）；要表达“或”就写成两条规则
//   "consecutive_rounds": 2,                 要连续命中几轮才判衰竭，默认 1
//   "reason": "核心体温过低",
//   "lethal": true,                         false 表示不致死：命中只报告“倒下”（被迫休息），不判系统衰竭（改动记录第 7 条）
//   "source": "出处与核对情况（只给人看，程序不用）"
// }
// 条件有五种写法（param 一律写成 系统id.参数名）：
//   1. 固定阈值   { "param": "...", "op": "<=", "value": 30 }
//   2. 相对阈值   { "param": "...", "op": ">=", "ref": "另一个参数", "scale": 0.95 }        阈值 = ref 当前值 × scale
//   3. 公式阈值   { "param": "...", "op": "<", "expr": "0.5 * vo2 / cao2", "vars": { "vo2": "respiratory.vo2_l_min", ... } }
//   4. 近 N 轮最大值 { "param": "...", "op": "<=", "window_max": 12, "scale": 0.8 }       阈值 = 近 N 轮（含本轮）该参数最大值 × scale
//   5. 逐轮下降   { "param": "...", "falling_rounds": 3 }                                 最近 N 轮每一轮都比上一轮低
// 写法 4、5 要用过去的数值：程序把这些参数每轮的值存进档案顶层 failure_history（AI 看不到）。
//
// 连续命中轮数存在 failure_streaks，历史值存在 failure_history，分别用 SetFailureStreaks、SetFailureHistory 命令修改，
// 所以撤销、跳转和回放都正确。


const OPS = ['<', '<=', '>', '>=', '==', '!='];

function splitRef(ref) {
  const dot = typeof ref === 'string' ? ref.indexOf('.') : -1;
  if (dot <= 0 || dot === ref.length - 1) return null;
  return { system_id: ref.slice(0, dot), param: ref.slice(dot + 1) };
}

function readParam(fw, ref) {
  const where = splitRef(ref);
  if (!where) return undefined;
  const system = fw.systems.find((s) => s.system_id === where.system_id);
  const param = system?.parameters.find((p) => p.param === where.param);
  return param ? param.value : undefined;
}

function compare(a, op, b) {
  switch (op) {
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '==': return a === b;
    case '!=': return a !== b;
    default: return false;
  }
}

function normalizeFailureRule(r) {
  return {
    id: String(r?.id ?? ''),
    system_id: String(r?.system_id ?? ''),
    when: (r?.when ?? []).map((c) => {
      const out = { param: String(c?.param ?? '') };
      if (c?.falling_rounds !== undefined) {
        out.falling_rounds = Number(c.falling_rounds);
        return out;
      }
      out.op = String(c?.op ?? '');
      if (c?.ref !== undefined) {
        out.ref = String(c.ref);
        out.scale = c.scale === undefined ? 1 : Number(c.scale);
      } else if (c?.window_max !== undefined) {
        out.window_max = Number(c.window_max);
        out.scale = c.scale === undefined ? 1 : Number(c.scale);
      } else if (c?.expr !== undefined) {
        out.expr = String(c.expr);
        out.vars = Object.fromEntries(Object.entries(c.vars ?? {}).map(([k, v]) => [k, String(v)]));
      } else {
        out.value = Number(c?.value);
      }
      return out;
    }),
    consecutive_rounds: r?.consecutive_rounds === undefined ? 1 : Number(r.consecutive_rounds),
    lethal: r?.lethal === undefined ? true : Boolean(r.lethal),
    reason: String(r?.reason ?? ''),
    source: String(r?.source ?? ''),
  };
}

function normalizeHistory(h) {
  return { param: String(h?.param ?? ''), values: (h?.values ?? []).map(Number) };
}

// 每个要记历史的参数需要保留几轮：window_max 要 N 个值，falling_rounds 要 N+1 个值。
function historyNeeds(fw) {
  const need = new Map();
  for (const r of fw.failure_rules ?? []) {
    for (const c of r.when) {
      const n = c.window_max !== undefined ? c.window_max : c.falling_rounds !== undefined ? c.falling_rounds + 1 : 0;
      if (n > 0) need.set(c.param, Math.max(need.get(c.param) ?? 0, n));
    }
  }
  return need;
}

function evalExpr(fw, c) {
  const variables = [];
  for (const [name, ref] of Object.entries(c.vars)) {
    const value = readParam(fw, ref);
    if (value === undefined) return { ok: false, error: `missing ${ref}` };
    variables.push({ name, value });
  }
  return mathEval(c.expr, variables);
}

// 载入时检查：编号唯一、系统存在、参数在开局档案里存在、比较符合法、数值有限。返回 null 或中文错误。
function validateFailureRules(fw) {
  const rules = fw.failure_rules ?? [];
  const ids = new Set();
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    const at = `failure_rules[${i}]`;
    if (!r.id) return `${at}.id 不能为空`;
    if (ids.has(r.id)) return `${at}.id 重复: ${r.id}`;
    ids.add(r.id);
    if (!fw.systems.some((s) => s.system_id === r.system_id)) return `${at}（${r.id}）的 system_id 不存在: ${r.system_id}`;
    if (!r.when.length) return `${at}（${r.id}）至少要有一个条件`;
    if (!Number.isInteger(r.consecutive_rounds) || r.consecutive_rounds < 1) return `${at}（${r.id}）consecutive_rounds 必须是不小于 1 的整数`;
    if (!r.reason) return `${at}（${r.id}）reason 不能为空`;
    for (let j = 0; j < r.when.length; j++) {
      const c = r.when[j];
      const cat = `${at}（${r.id}）.when[${j}]`;
      if (readParam(fw, c.param) === undefined) return `${cat}.param 在档案里找不到: ${c.param}（写成 系统id.参数名）`;
      if (c.falling_rounds !== undefined) {
        if (!Number.isInteger(c.falling_rounds) || c.falling_rounds < 1) return `${cat}.falling_rounds 必须是不小于 1 的整数`;
        continue;
      }
      if (!OPS.includes(c.op)) return `${cat}.op 必须是 ${OPS.join(' ')} 之一`;
      if (c.ref !== undefined) {
        if (readParam(fw, c.ref) === undefined) return `${cat}.ref 在档案里找不到: ${c.ref}`;
        if (!Number.isFinite(c.scale)) return `${cat}.scale 必须是有限数值`;
      } else if (c.window_max !== undefined) {
        if (!Number.isInteger(c.window_max) || c.window_max < 1) return `${cat}.window_max 必须是不小于 1 的整数`;
        if (!Number.isFinite(c.scale)) return `${cat}.scale 必须是有限数值`;
      } else if (c.expr !== undefined) {
        for (const ref of Object.values(c.vars)) if (readParam(fw, ref) === undefined) return `${cat}.vars 里的参数在档案里找不到: ${ref}`;
        const test = evalExpr(fw, c);
        if (!test.ok) return `${cat}.expr 算不出来: ${test.error}`;
      } else if (!Number.isFinite(c.value)) {
        return `${cat}.value 必须是有限数值`;
      }
    }
  }
  for (const s of fw.failure_streaks ?? []) {
    if (!Number.isFinite(s.value)) return `failure_streaks 里 ${s.param} 的值必须是有限数值`;
  }
  for (const h of fw.failure_history ?? []) {
    if (!h.values.every(Number.isFinite)) return `failure_history 里 ${h.param} 有非数值`;
  }
  return null;
}

function streakOf(fw, id) {
  return (fw.failure_streaks ?? []).find((s) => s.param === id)?.value ?? 0;
}

const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(4))));

// 本轮更新后的历史：把每个需要的参数的当前值接到末尾，只留需要的轮数。
function nextHistory(fw) {
  const out = [];
  for (const [param, keep] of historyNeeds(fw)) {
    const old = (fw.failure_history ?? []).find((h) => h.param === param)?.values ?? [];
    const value = readParam(fw, param);
    out.push({ param, values: [...old, value].slice(-keep) });
  }
  return out;
}

// 检查一个条件，返回 null（不成立）或给人看的说明。
function checkCondition(fw, c, history) {
  const value = readParam(fw, c.param);
  if (value === undefined) return null;
  const past = history.find((h) => h.param === c.param)?.values ?? [];
  if (c.falling_rounds !== undefined) {
    const seq = past.slice(-(c.falling_rounds + 1));
    if (seq.length < c.falling_rounds + 1) return null;
    for (let i = 1; i < seq.length; i++) if (!(seq[i] < seq[i - 1])) return null;
    return `${c.param} 连续 ${c.falling_rounds} 轮下降（${seq.map(fmt).join('→')}）`;
  }
  let threshold;
  let text;
  if (c.ref !== undefined) {
    threshold = readParam(fw, c.ref) * c.scale;
    text = `${fmt(c.scale)}×${c.ref}=${fmt(threshold)}`;
  } else if (c.window_max !== undefined) {
    const win = past.slice(-c.window_max);
    if (!win.length) return null;
    threshold = Math.max(...win) * c.scale;
    text = `${fmt(c.scale)}×近${win.length}轮最大值${fmt(Math.max(...win))}=${fmt(threshold)}`;
  } else if (c.expr !== undefined) {
    const r = evalExpr(fw, c);
    if (!r.ok) return null;
    threshold = r.value;
    text = `${c.expr}=${fmt(threshold)}`;
  } else {
    threshold = c.value;
    text = fmt(threshold);
  }
  if (threshold === undefined || Number.isNaN(threshold) || !compare(value, c.op, threshold)) return null;
  return `${c.param}=${fmt(value)}（阈值 ${c.op} ${text}）`;
}

const sameHistory = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 对当前状态逐条检查一遍。返回本轮要记的东西：历史值更新、连续轮数更新、新命中的衰竭。
function evaluateFailureRules(fw) {
  const rules = fw.failure_rules ?? [];
  const history = nextHistory(fw);
  const historyChange = sameHistory(history, fw.failure_history ?? []) ? null : history;
  const streakChanges = [];
  const failures = [];
  const collapses = [];
  const failingNow = new Set();
  for (const rule of rules) {
    const details = [];
    let hit = true;
    for (const c of rule.when) {
      const d = checkCondition(fw, c, history);
      if (d === null) { hit = false; break; }
      details.push(d);
    }
    const old = streakOf(fw, rule.id);
    const next = hit ? old + 1 : 0;
    if (next !== old) streakChanges.push({ param: rule.id, value: next });
    if (!hit || next < rule.consecutive_rounds) continue;
    if (!rule.lethal) {
      collapses.push({ rule_id: rule.id, system_id: rule.system_id, reason: `[${rule.id}] ${rule.reason}；当时数值：${details.join('，')}` });
      continue;
    }
    const index = fw.systems.findIndex((s) => s.system_id === rule.system_id);
    if (index < 0 || fw.systems[index].failed || failingNow.has(index)) continue;
    failingNow.add(index);
    const rounds = rule.consecutive_rounds > 1 ? `；已连续 ${next} 轮（要求 ${rule.consecutive_rounds} 轮）` : '';
    failures.push({
      rule_id: rule.id,
      system_index: index,
      reason: `[${rule.id}] ${rule.reason}；当时数值：${details.join('，')}${rounds}`,
    });
  }
  return { historyChange, streakChanges, failures, collapses };
}

// Olorua 身体模型 v1（改动记录第 7 条）：在身体组 人体数据包 v0.1 的公式（formulas.js，原样保留作对照）基础上，
// 按文献改掉放到热带荒岛上不成立的部分，并补上饥饿、劳累、睡眠、受伤。
// 每处修改在代码里标【v1-Mx】，出处和“是文献值还是我们的设定”写在 V1_CHANGES 里，文档自动从这里生成。
// 用法：sim.bind(modelV1Generate, null)；档案要先用 tools/make_body_v1.js 加上 v1 的新参数。


const ROUND_MINUTES = 5;
const MODEL_VERSION = 'olorua-body-v1';

const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const toward = (cur, target, rate) => cur + (target - cur) * rate;
const psat = (t) => 0.6108 * Math.exp((17.27 * t) / (t + 237.3)); // 饱和水汽压 kPa（Tetens 公式）

// v1 在档案里新增的参数（初值）。kind：文献值 / 推算 / 我们的设定。
const V1_PARAMS = {
  external: {
    solar_load_w: 0, sleeping: 0,
  },
  metabolic: {
    vo2_l_min: 0.2521, gut_kcal: 0, liver_glycogen_g: 100, fat_mass_g: 10800, energy_expended_kcal: 0, energy_absorbed_kcal: 0,
  },
  renal_fluid: {
    total_body_water_l: 44.06, tbw_baseline_l: 44.06, gut_water_l: 0, water_loss_pct_body_mass: 0,
    water_absorbed_l: 0, sweat_lost_l: 0,
  },
  musculoskeletal: {
    sleep_pressure: 0.2, injury_index: 0,
  },
  cardiovascular: {
    co_required_l_min: 4.73,
  },
};

const V1_CHANGES = [
  { id: 'M1', 题目: '运动时心脏多泵血', 改了什么: '心输出量的需要量 = 静息 4.73 L/min + 5.8 ×（耗氧 − 静息耗氧）+（皮肤血流 − 静息皮肤血流）；心率目标取原公式与“需要量 ÷ 每搏量”的较大值，上限 208 − 0.7×年龄', 依据: '恒定负荷运动中心输出量随耗氧线性上升，斜率约 5–6（Stringer 等 2005, Eur J Appl Physiol, doi:10.1007/s00421-004-1258-3）；最大心率 Tanaka 2001；皮肤血流计入心输出量为 Rowell 热应激循环的基本关系', 类别: '文献值 + 推算' },
  { id: 'M2', 题目: '氧债会偿还', 改了什么: '供氧充足时氧债按时间常数 10 分钟指数偿还（原公式只累加不偿还）；氧债 >1200 mL 由“致死”改为“力竭倒下”', 依据: '运动后过量氧耗（EPOC）在运动结束后数分钟至数十分钟内偿还（Børsheim & Bahr 2003, Sports Med 33:1037）；10 分钟是取值，属我们的设定', 类别: '文献机制 + 我们的设定' },
  { id: 'M3', 题目: '全身体液', 改了什么: '新增全身体液（Watson 公式：18 岁、178 cm、72 kg 男性 44.06 L）；喝水先进胃肠，每小时最多吸收 0.8 L；出汗、尿、不显性失水都从全身体液扣；血浆容量按全身体液同比例变化（原公式全部从 3.1 L 血浆扣）', 依据: 'Watson 1980 Am J Clin Nutr 33:27；“血浆容量随全身体液减少成比例下降”见脱水生理综述（如 Sawka 等对 Costill 1976 的引述）；0.8 L/h 吸收上限属我们按胃排空量级取的设定', 类别: '文献值 + 我们的设定' },
  { id: 'M4', 题目: '失水时血钠升高', 改了什么: '血钠 = 140 × 基线体液 ÷ 当前体液（原公式失水时血钠反而下降）', 依据: '临床自由水缺失公式（Adrogué & Madias 2000, NEJM 342:1493 “Hypernatremia”）；把汗当作纯水是简化', 类别: '文献公式 + 简化' },
  { id: 'M5', 题目: '尿能浓缩到 1200', 改了什么: 'ADH 指数上限从 1.0 放宽到 2.0（渗透压升高时可继续上升），尿渗透压上限 1200 mOsm/kg；基线行为不变', 依据: '人肾最大尿浓缩约 1200 mOsm/kg（生理学教科书通用值）', 类别: '文献值' },
  { id: 'M6', 题目: '脱水致死线', 改了什么: '失水达体重 12% 判死亡（新规则 renal_dehydration）', 依据: '多数医学教科书认为失水 11–12% 体重不可存活（Discover 引述 ASU 水合研究者）；生存极限受气温和活动影响大，见 Tipton 等 2025 Exp Physiol “The physiology of survival: fluid and food”', 类别: '文献量级（取上限附近）' },
  { id: 'M7', 题目: '气温高于皮肤时身体吸热', 改了什么: '干热交换去掉 max(0, …)，环境比皮肤热时为负值（吸热）；加辐射换热系数 4.7 W/m²K 与日晒热负荷', 依据: '人体热平衡方程（ASHRAE Fundamentals 第 9 章；ISO 7933）；辐射系数 4.7 为常用近似；日晒热负荷取值属我们的设定', 类别: '文献公式 + 我们的设定' },
  { id: 'M8', 题目: '出汗散热受湿度限制', 改了什么: '蒸发散热不超过 Emax = 16.5 × h_c × (皮肤饱和水汽压 − 空气水汽压) × 有效面积；蒸发不掉的汗照样失水', 依据: 'Lewis 关系 16.5 K/kPa 与最大蒸发量定义（ASHRAE Fundamentals 第 9 章）', 类别: '文献公式' },
  { id: 'M9', 题目: '热应激下心率上升', 改了什么: '已由 M1 的皮肤血流项体现：皮肤血管扩张需要更多心输出量；每搏量随血浆容量下降（沿用原式），心率因此上升', 依据: 'Rowell 1974 Physiol Rev 54:75', 类别: '文献机制' },
  { id: 'M10', 题目: '能量与饥饿', 改了什么: '新增肝糖原 100 g、脂肪 10.8 kg（体脂 15%）、胃肠热量；每轮消耗 = 代谢率×时长；碳水比例随运动强度上升（静息约 40%）；运动多出的碳水来自肌糖原，静息部分来自肝糖原，耗尽后由脂肪/糖异生顶上；进食热量每小时最多吸收 250 kcal，先补肝糖原、再补肌糖原、余下存脂肪', 依据: '饥饿燃料代谢（Cahill 2006, Annu Rev Nutr 26:1）；运动强度与供能比例的“交叉概念”（Brooks & Mercier 1994, J Appl Physiol 76:2253）；体脂 15% 与吸收速度属我们的设定', 类别: '文献机制 + 我们的设定' },
  { id: 'M11', 题目: '饥饿时血糖缓慢下降、血液浓缩只按比例升高', 改了什么: '血糖目标加 −20×(1 − 肝糖原比例)，禁食 2–3 天降到约 68 mg/dL；“血液浓缩”项由 250×(1−PV) 改为 88×(1/PV − 1)（浓度与容量成反比）', 依据: 'Cahill 2006：禁食数日后血糖稳定在约 65–70 mg/dL', 类别: '文献值 + 推算' },
  { id: 'M12', 题目: '干活会累、休息会恢复', 改了什么: '疲劳按相对强度累积：相对强度 r =（耗氧 − 静息）÷（最大摄氧 − 静息），r = 0.33 时约 8 小时累到 1；休息（r<0.1）时按时间常数 2 小时恢复，睡眠 1 小时；肌糖原见底时累得更快；寒战通过耗氧自动计入（原公式只算寒战）', 依据: '8 小时可持续工作强度约为最大摄氧的 30–40%（Åstrand 1960；Bink 1962）；恢复时间常数属我们的设定', 类别: '文献量级 + 我们的设定' },
  { id: 'M13', 题目: '睡眠', 改了什么: '新增睡眠压力：醒着按时间常数 18.2 小时上升，睡着按 4.2 小时下降（Borbély 两过程模型的过程 S）；≥ 0.95 时会不由自主睡着（约连续清醒 2 天多）', 依据: 'Daan, Beersma & Borbély 1984（时间常数 18.18 h / 4.2 h）；0.95 门槛属我们的设定', 类别: '文献值 + 我们的设定' },
  { id: 'M14', 题目: '受伤', 改了什么: '新增受伤指数 0–1，由岛屿摔倒等送入；降低步速和握力，每小时自然好转 0.005；≥ 1 判死亡', 依据: '量化方式属我们的设定（沿用网站规则 1.3 的伤情点数换算）', 类别: '我们的设定' },
  { id: 'M15', 题目: '不致死的“倒下”', 改了什么: '肌肉力竭（musc_1/musc_2）、氧债过大（hema_b）、无氧失控（metab_M1/M2）改为“倒下”：被迫原地休息，不判死亡；新增核心体温 ≥ 40℃“热衰竭倒下”与睡眠压力 ≥ 0.95“撑不住睡着”', 依据: '力竭、乳酸堆积、高强度运动后的氧亏本身不致死；热射病以核心体温 > 40℃ 并有中枢神经功能障碍为特征（Bouchama & Knochel 2002, NEJM 346:1978）', 类别: '文献机制' },
  { id: 'M16', 题目: '“力竭停下”和“倒下”分开、阈值放宽', 改了什么: '肌肉力竭门槛 fatigue 0.60→0.85；氧债门槛 1200→3500 mL 且要持续 10 分钟；中暑倒下 ≥40℃ 单轮→≥40.5℃ 连续 10 分钟；热射病致死 41℃→42℃。力竭（肌肉、氧债、无氧）只是被迫停下休息（氧债 30 分钟、肌肉 1 小时），中暑才算倒下（2 小时）', 依据: '未训练成年男性最大累积氧亏约 50 mL/kg（Medbø 1988）；马拉松完赛者核心体温常达 40–41℃（Byrne 2006）；8 小时可持续强度约 33% 最大摄氧（M12 的标定）；42℃ 以上热损伤加重（Bouchama & Knochel 2002）；具体取值属我们的设定', 类别: '文献机制 + 我们的设定' },
  { id: 'M17', 题目: '长期饥饿：代谢适应与蛋白质供能；热射病致死线回到 41℃', 改了什么: '静息耗能随脂肪消耗按比例下降，脂肪耗尽时最多降 30%；肝糖原低于 20 g（禁食超过约一天）后，本该由脂肪出的能量有 15% 改由肌肉蛋白提供（蛋白质不单独记账）；热射病致死 42℃→41℃（连续 10 分钟）', 依据: 'Keys 等 1950 明尼苏达饥饿实验：半饥饿 24 周后基础代谢下降约 40%（含体重减少）；Cahill 2006 Annu Rev Nutr 26:1：禁食早期蛋白质约供能 15–20%，长期降到约 5%；绝食者有水无食一般存活 45–75 天（Leiter & Marliss 1982 JAMA 248:2306 等综述量级）；具体取 30%、15% 是让有水无食的存活时间落进该区间的我们的设定。热射病见 Bouchama & Knochel 2002；科学性审查 T1-12、T2-06', 类别: '文献机制 + 我们的设定' },
  { id: 'M18', 题目: '下调出汗负荷系数（×0.75）', 改了什么: '在 Gagge 1986 目标出汗率 sweatT 上乘以缩放系数 0.75（出汗负荷下调 25%），保留原上限公式结构', 依据: '组长 2026-12-28 拍板暂不等待身体组核对、先下调出汗失水负荷，使岛屿生存实验更可测；非实测校准值，后续可随身体组结论回调', 类别: '模拟设定（我们的设定）' },
];

function reader(fw) {
  const map = new Map();
  for (const s of fw.systems) map.set(s.system_id, new Map(s.parameters.map((p) => [p.param, p.value])));
  return (sid, name, fallback) => {
    const v = map.get(sid)?.get(name);
    if (v === undefined) {
      if (fallback === undefined) throw new Error(`身体模型 v1 缺参数 ${sid}.${name}（先用 tools/make_body_v1.js 生成档案）`);
      return fallback;
    }
    return v;
  };
}

function computeRoundV1(fw, dtMin, timeClockS) {
  if (Math.abs(dtMin - ROUND_MINUTES) > 1e-9) throw new Error(`身体模型 v1 按 ${ROUND_MINUTES} 分钟一轮标定，收到 ${dtMin} 分钟`);
  const raw = reader(fw);
  const own = new Map();
  for (const s of fw.systems) {
    const m = new Map(s.parameters.map((p) => [p.param, p.value]));
    for (const e of s.events ?? []) for (const d of e.delta_parameters) m.set(d.param, (m.get(d.param) ?? 0) + d.value);
    own.set(s.system_id, m);
  }
  const self = (sid, name, fallback) => {
    const v = own.get(sid)?.get(name);
    return v === undefined ? raw(sid, name, fallback) : v;
  };
  const S = raw;
  const sec = dtMin * 60;
  const hours = dtMin / 60;
  const out = {};
  const AREA = 1.364; // 0.72 × 1.894 m²，沿用原规则的有效散热面积
  const massKg = S('musculoskeletal', 'body_mass_kg');
  const age = S('musculoskeletal', 'age_years');
  const vo2Rest = 87.8 / 348.3;
  const vo2Max = (S('metabolic', 'vo2max_ml_kg_min') * massKg) / 1000;
  const sleeping = self('external', 'sleeping', 0) >= 0.5;

  // ---------- external ----------
  {
    const v = self('external', 'air_velocity_m_s');
    const T = self('external', 'ambient_temp_c');
    // 【v1-M7】身体活动带来的相对风速（ISO 7730：v_ar = v + 0.0052(M − 58)，M 单位 W/m²，额外部分上限 0.7 m/s）
    // 与静止空气的自然对流下限 3.1 W/m²K（ASHRAE Fundamentals 第 9 章，坐姿静止空气）
    const vAr = Math.max(v, 0) + clip(0.0052 * (self('external', 'exercise_intensity_met') * 58.15 - 58), 0, 0.7);
    const h = Math.max(3.1, 8.3 * Math.pow(vAr, 0.6));
    const vk = v * 3.6;
    const wc = T <= 10 && vk >= 4.8 ? 13.12 + 0.6215 * T - 11.37 * Math.pow(vk, 0.16) + 0.3965 * T * Math.pow(vk, 0.16) : T;
    const wet = clip(self('external', 'clothing_wetness', 0), 0, 1);
    const Icl = 0.155 * self('external', 'clothing_insulation_clo') * (1 - 0.5 * wet);
    out.external = {
      ambient_temp_c: T, air_velocity_m_s: v, clothing_wetness: wet,
      exercise_intensity_met: self('external', 'exercise_intensity_met'),
      fluid_intake_l_day: self('external', 'fluid_intake_l_day'),
      clothing_insulation_clo: self('external', 'clothing_insulation_clo'),
      relative_humidity_pct: clip(self('external', 'relative_humidity_pct'), 0, 100),
      solar_load_w: Math.max(0, self('external', 'solar_load_w', 0)), sleeping: sleeping ? 1 : 0,
      h_conv_w_m2k: h, wind_chill_c: wc, dry_loss_attenuation: 1 / (1 + (h + 4.7) * Icl), operative_temp_c: wc,
      last_ambient_temp_c: T, last_exercise_intensity_met: self('external', 'exercise_intensity_met'),
      last_fluid_intake_l_day: self('external', 'fluid_intake_l_day'), last_operative_temp_c: wc,
      pending_ambient_delta_c: 0, sim_time_s: self('external', 'sim_time_s', 0) + sec,
    };
  }

  const met = S('external', 'exercise_intensity_met');
  const E = clip((met - 1) / 12.4, 0, 1);

  // ---------- metabolic（原 ③④⑤ + 【v1-M10】能量账）----------
  {
    // 【v1-M17】长期饥饿的代谢适应：静息产热随脂肪消耗下降，脂肪耗尽（10800→2200 g）时最多降 30%
    const fatNow = self('metabolic', 'fat_mass_g');
    const adapt = 1 - 0.3 * clip((10800 - fatNow) / (10800 - 2200), 0, 1);
    const nonshiv = 87.8 * adapt + 1089.5 * E;
    const shiv = S('thermoregulation', 'shivering_heat_w');
    const mr = nonshiv + shiv;
    const vo2 = clip(mr / 348.3, 0.15, 3.8);
    const rq = clip(0.85 + 0.12 * Math.min(1, shiv / 400) + 0.03 * E, 0.80, 1.00);
    const vo2act = S('hematology_oxygen', 'vo2_actual_ml_min');
    const lacT = clip(1.0 + 3.0 * E ** 3 + 2.5 * clip(1 - vo2act / (1000 * vo2 + 1e-6), 0, 1), 0.5, 15);
    // 【v1-M10】能量：消耗、吸收、燃料分配
    const kcal = (mr * sec) / 4184;
    const restKcal = (87.8 * adapt * sec) / 4184;
    const exKcal = Math.max(0, kcal - restKcal);
    const r = clip((vo2 - vo2Rest) / (vo2Max - vo2Rest), 0, 1);
    // 运动多出部分的碳水比例（交叉概念）；肝糖原耗尽（禁食）时低强度运动更多烧脂肪：基础比例由 0.4 降到 0.15（禁食后脂肪氧化上升，量级为我们的设定）
    let liver = self('metabolic', 'liver_glycogen_g');
    const choShareEx = clip(0.15 + 0.25 * clip(liver / 100, 0, 1) + 0.6 * r, 0.15, 0.95);
    let fat = self('metabolic', 'fat_mass_g');
    let gut = self('metabolic', 'gut_kcal', 0);
    let muscleG = (S('thermoregulation', 'muscle_glycogen_pct') / 100) * 400;
    // 静息部分：40% 碳水来自肝糖原（大脑葡萄糖），其余脂肪；肝糖原耗尽后由糖异生/脂肪顶上
    const liverUse = Math.min(liver, (0.4 * restKcal) / 4);
    liver -= liverUse;
    // 【v1-M17】肝糖原快耗尽（禁食超过约一天）后，本该由脂肪出的能量有 15% 改由肌肉蛋白分解提供（蛋白质不单独记账，简化）
    const fatShare = liver < 20 ? 0.85 : 1;
    fat -= fatShare * (restKcal - liverUse * 4) / 9.4;
    // 运动多出部分：碳水来自肌糖原（寒战另由原规则的 glycogen_burn 扣，这里不重复）
    const exOnly = Math.max(0, exKcal - (shiv * sec) / 4184);
    const muscleWant = (choShareEx * exOnly) / 4;
    const muscleUse = Math.min(muscleWant, Math.max(0, muscleG));
    fat -= fatShare * (exKcal - muscleUse * 4) / 9.4;
    // 吸收：每小时最多 250 kcal；先补肝糖原到 100 g，再补肌糖原到 400 g，余下存脂肪
    const absorbed = Math.min(gut, 250 * hours);
    gut -= absorbed;
    let left = absorbed;
    const toLiver = Math.min(left / 4, 100 - liver);
    liver += toLiver; left -= toLiver * 4;
    muscleG -= muscleUse;
    const toMuscle = Math.min(left / 4, Math.max(0, 400 - muscleG));
    left -= toMuscle * 4;
    fat += left / 9.4;
    out.metabolic = {
      exercise_intensity_met: met, nonshivering_heat_w: nonshiv, metabolic_rate_w: mr, vo2_l_min: vo2,
      respiratory_quotient: rq, vco2_l_min: vo2 * rq, o2_gap_ml_min: Math.max(0, 1000 * vo2 - vo2act),
      blood_lactate_mmol_l: toward(self('metabolic', 'blood_lactate_mmol_l'), lacT, 0.40),
      sim_time_s: self('metabolic', 'sim_time_s', 0) + sec,
      gut_kcal: gut, liver_glycogen_g: Math.max(0, liver), fat_mass_g: Math.max(0, fat),
      energy_expended_kcal: self('metabolic', 'energy_expended_kcal', 0) + kcal,
      energy_absorbed_kcal: self('metabolic', 'energy_absorbed_kcal', 0) + absorbed,
      // 肌糖原的增减交给体温调节系统（原规则糖原单账本），这里只给出本轮净变化（g）
      _muscle_glycogen_delta_g: toMuscle - muscleUse,
    };
  }

  // ---------- thermoregulation（原 ③–⑨ + 【v1-M7】【v1-M8】）----------
  {
    const T = S('external', 'ambient_temp_c');
    const op = S('external', 'operative_temp_c');
    const hc = S('external', 'h_conv_w_m2k');
    const att = S('external', 'dry_loss_attenuation');
    const rh = S('external', 'relative_humidity_pct');
    const solar = S('external', 'solar_load_w', 0);
    const nonshiv = S('metabolic', 'nonshivering_heat_w');
    const vo2 = S('metabolic', 'vo2_l_min');
    const shivCap = S('musculoskeletal', 'shivering_capacity_w');
    const burn = S('musculoskeletal', 'glycogen_burn_g_per_round');
    const do2 = S('hematology_oxygen', 'do2_ml_min', 900);
    const o2erMax = S('hematology_oxygen', 'o2er_max_pct', 72.6);
    const core = self('thermoregulation', 'core_temp_c');
    const skin = self('thermoregulation', 'skin_temp_c');
    const sweat = self('thermoregulation', 'sweat_rate_l_h');
    const skbf = self('thermoregulation', 'skin_blood_flow_l_min');
    const shiv = self('thermoregulation', 'shivering_heat_w');
    const glyc = self('thermoregulation', 'muscle_glycogen_pct');
    const Pprod = nonshiv + shiv + solar; // 【v1-M7】日晒热负荷当作额外的得热
    const Cdry = (hc + 4.7) * att * AREA; // 【v1-M7】对流 + 辐射
    // 【v1-M8】最大蒸发量：16.5 × h_c × (Psk − Pa) × 面积 × 衣着衰减（用干热衰减近似透湿）
    const Pa = (rh / 100) * psat(T);
    const Emax = Math.max(0, 16.5 * hc * (psat(skin) - Pa) * AREA * att);
    const Qevap = Math.min(700, 674 * sweat, Emax);
    const Kcs = 9.0 * 1.364 + 58.3 * skbf;
    const Ktot = Kcs + Cdry;
    const Teq = (Kcs * core + Cdry * op + solar - Qevap) / Ktot; // 【v1-M7】日晒热量落在皮肤上，再经皮肤血流传入核心
    const g = (Ktot * sec) / 40000;
    const decay = Math.exp(-g);
    let Tbar = Teq + (skin - Teq) * ((1 - decay) / g);
    Tbar = clip(Tbar, Math.min(op, core, Teq), Math.max(op, core, Teq));
    const skinNew = Teq + (skin - Teq) * decay;
    const Qdry = Cdry * (Tbar - op); // 【v1-M7】可为负（吸热）
    const Qcs = Kcs * (core - Tbar);
    const VE = 26 * vo2;
    const Qresp = VE * (0.0202 * (core - T) + 1.75 * clip((psat(34) - Pa) / (psat(34) - 0.6), 0, 1.2)); // 呼吸潜热随湿度
    const coreNew = core + ((nonshiv + shiv - Qcs - Qresp) * sec) / 216000;
    const heatBalance = Pprod - (Qdry + Qevap + Qresp);
    // 【v1-M16】皮肤血流与出汗的调节改用 Gagge 两节点模型（Gagge, Fobelets & Berglund 1986, ASHRAE Trans 92(2B):709；
    // ASHRAE 55 标准有效温度 SET 的计算核心）。原公式按冷暴露标定，热环境下皮肤血流偏低、皮肤偏凉，导致出汗偏多。
    // 每平方米体表：SKBF = (6.3 + 200·WARMcr)/(1 + 0.5·COLDsk) L/h；REGSW = 170·WARMb·exp(WARMsk/10.7) g/h。体表面积 1.894 m²（DuBois）。
    const ADU = 1.894;
    const warmCr = Math.max(0, coreNew - 36.8), coldSk = Math.max(0, 33.7 - skinNew), warmSk = skinNew - 33.7;
    const skbfM2 = clip((6.3 + 200 * warmCr) / (1 + 0.5 * coldSk), 0.5, 90);
    const alpha = 0.0418 + 0.745 / (skbfM2 + 0.585);
    const Tbody = alpha * skinNew + (1 - alpha) * coreNew;
    const skbfNew = toward(skbf, (skbfM2 * ADU) / 60, 0.35);
    // 【v1-M18】按组长 2026-12-28 要求下调出汗负荷 25%（模拟设定，待身体组后续复核）
    const SWEAT_SCALE = 0.75;
    const sweatT = clip((170 * Math.max(0, Tbody - 36.49) * Math.exp(warmSk / 10.7) * ADU * SWEAT_SCALE) / 1000, 0, (500 * ADU * SWEAT_SCALE) / 1000);
    const sweatNew = toward(sweat, sweatT, 0.30);
    const drive = 40 * Math.max(0, 36.5 - coreNew) + 15 * Math.max(0, 32.0 - skinNew);
    const capO2 = 400 * clip((o2erMax / 100 * do2 - 1000 * vo2) / 401, 0, 1);
    const ceiling = Math.min(400, 400 * clip((glyc - 15) / 25, 0, 1), 400 * clip((coreNew - 31.0) / 4.0, 0, 1), shivCap, capO2);
    const shivNew = clip(toward(shiv, Math.min(drive, ceiling), 0.5), 0, ceiling);
    // 糖原单账本：原规则的寒战消耗（肌糖原在同一轮由代谢系统算出的净变化记到这里，同一本账，不算跨系统读取） + 【v1-M10】运动消耗与进食补充
    const glycNew = clip(glyc - (burn / 400) * 100 + (out.metabolic._muscle_glycogen_delta_g / 400) * 100, 0, 100);
    const coldDeficit = heatBalance <= -100 && shiv >= 0.9 * ceiling && coreNew <= 33.5;
    out.thermoregulation = {
      core_temp_c: coreNew, skin_temp_c: skinNew, sweat_rate_l_h: sweatNew, skin_blood_flow_l_min: skbfNew,
      shivering_heat_w: shivNew, evaporative_cooling_w: Qevap, ambient_temp_c: T, muscle_glycogen_pct: glycNew,
      heat_balance_w: heatBalance, cold_deficit_rounds: coldDeficit ? self('thermoregulation', 'cold_deficit_rounds', 0) + 1 : 0,
      shivering_ceiling_w: ceiling, q_dry_w: Qdry, q_resp_w: Qresp, sim_time_s: self('thermoregulation', 'sim_time_s', 0) + sec,
      evap_max_w: Emax,
    };
  }

  // ---------- respiratory（原样）----------
  {
    const vco2 = S('metabolic', 'vco2_l_min');
    const rq = S('metabolic', 'respiratory_quotient');
    const core = S('thermoregulation', 'core_temp_c');
    const p50 = S('hematology_oxygen', 'p50_mmhg');
    let fCold = clip((core - 26) / 11, 0, 1);
    if (fCold < 0.04) fCold = 0.04;
    const pao2Prev = self('respiratory', 'pao2_mmhg');
    const M = 1 + (0.5 * fCold * Math.max(0, 60 - pao2Prev)) / 60;
    const Mex = 1 + 0.9 * E;
    const k = 1.1 * fCold * M * Mex;
    const m = fCold * M * Mex * (6.6 - 44);
    const C = (863 * vco2) / 0.70;
    const paco2Eq = (-m + Math.sqrt(m * m + 4 * k * C)) / (2 * k);
    const ve = clip(k * paco2Eq + m, 2.2, 108);
    const paco2 = (863 * vco2) / (0.70 * ve);
    let rr = clip(12 + 0.35 * (paco2 - 40) + 10 * E, 6, 45);
    let vt = (ve * 1000) / rr;
    if (vt > 2400) { vt = 2400; rr = (ve * 1000) / 2400; } else if (vt < 350) { vt = 350; rr = (ve * 1000) / 350; }
    const PAO2 = 0.21 * (760 - 47) - paco2 / rq;
    const Aa = clip(8 + 2.0 * Math.max(0, 34 - core) + 0.05 * Math.max(0, 450 - vt), 5, 45);
    const pao2 = clip(PAO2 - Aa, 25, 105);
    const r = pao2 / p50;
    out.respiratory = {
      respiratory_rate_bpm: rr, tidal_volume_ml: vt, minute_ventilation_l_min: (rr * vt) / 1000,
      pao2_mmhg: pao2, paco2_mmhg: paco2, sao2_pct: (100 * r ** 2.7) / (1 + r ** 2.7),
      vo2_l_min: S('metabolic', 'vo2_l_min'), vco2_l_min: vco2,
    };
  }

  // ---------- nervous_autonomic（原样）----------
  {
    const core = S('thermoregulation', 'core_temp_c');
    const skin = S('thermoregulation', 'skin_temp_c');
    const map = S('cardiovascular', 'mean_arterial_pressure_mmhg');
    const pv = S('renal_fluid', 'plasma_volume_relative');
    const csi = clip(0.65 * clip((36.8 - core) / 6.0, 0, 1) + 0.35 * clip((33.5 - skin) / 18.0, 0, 1), 0, 1);
    const shock = clip(1 - timeClockS / 900, 0, 1);
    const B = clip((88 - map) / 15, -0.40, 1.00);
    const sympT = clip(0.35 + 0.85 * csi + 0.20 * shock + 0.35 * E + 0.30 * B, 0.20, 1.00);
    const paraT = clip(0.45 - 0.35 * csi - 0.25 * E + 0.10 * clip((map - 100) / 25, 0, 1), 0.05, 0.85);
    const symp = toward(self('nervous_autonomic', 'sympathetic_tone'), sympT, 0.55);
    const para = toward(self('nervous_autonomic', 'parasympathetic_tone'), paraT, 0.45);
    const eff = clip((core - 26.0) / 7.0, 0.10, 1.00);
    const gain = toward(self('nervous_autonomic', 'baroreflex_gain'), clip(12 * eff * (1 - 0.40 * clip(symp - 0.50, 0, 1)), 1.0, 12), 0.50);
    out.nervous_autonomic = {
      sympathetic_tone: symp, parasympathetic_tone: para, baroreflex_gain: gain, cold_stimulus_index: csi,
      heart_rate_variability_sdnn_ms: toward(self('nervous_autonomic', 'heart_rate_variability_sdnn_ms'), clip(70 * eff ** 2 * (1 - 0.50 * clip(symp - 0.35, 0, 1)), 5, 100), 0.40),
      orthostatic_sbp_drop_mmhg: toward(self('nervous_autonomic', 'orthostatic_sbp_drop_mmhg'), clip(5 + 20 * (1 - gain / 12) + 30 * (1 - pv), 5, 45), 0.40),
      effector_coupling_factor: eff,
    };
  }

  // ---------- cardiovascular（原 ③–⑧ + 【v1-M1】【v1-M9】）----------
  {
    const core = S('thermoregulation', 'core_temp_c');
    const skbf = S('thermoregulation', 'skin_blood_flow_l_min');
    const symp = S('nervous_autonomic', 'sympathetic_tone');
    const para = S('nervous_autonomic', 'parasympathetic_tone');
    const eff = S('nervous_autonomic', 'effector_coupling_factor');
    const pv = S('renal_fluid', 'plasma_volume_relative');
    const hct = S('hematology_oxygen', 'hematocrit_pct');
    const do2 = S('hematology_oxygen', 'do2_ml_min');
    // 【v1-M1】耗氧-心输出量-供氧这条链的反应时间（约 30–60 秒）远短于 5 分钟一轮，所以读本轮刚算出的耗氧，不滞后一轮
    const vo2 = out.metabolic.vo2_l_min;
    const rEx = clip((vo2 - vo2Rest) / (vo2Max - vo2Rest), 0, 1);
    const fQ10 = clip(2 ** (-Math.max(0, 34.5 - core) / 3.6), 0.15, 1.00);
    const dS = clip(symp - 0.35, 0, 1);
    const fSym = clip(1 + 0.95 * (1 - 2 ** (-1.8 * dS * eff)), 1.00, 2.10);
    const fPara = clip(1 - 0.50 * (para - 0.45), 0.65, 1.20);
    const fVaso = clip(1 - 0.12 * Math.max(0, 31.0 - core), 0.30, 1.00);
    const svrT = (1556 + 900 * dS * eff) * (1 + 0.012 * (hct - 44)) * fVaso;
    const fC = clip(1 - 0.045 * Math.max(0, 34.5 - core), 0.35, 1.00);
    const fA = clip(1 - 0.00022 * (svrT - 1556), 0.55, 1.10);
    const fO2 = clip(0.70 + 0.30 * Math.min(1, (0.95 * do2) / Math.max(vo2 * 1000, 50)), 0.70, 1.00);
    // 【v1-M1】直立运动时每搏量比静息高约 30–40%，在约 40% 最大摄氧时到顶（Åstrand 等 1964；Higginbotham 等 1986）
    const svT = 74 * Math.max(pv, 0) ** 1.25 * fC * fA * fO2 * (1 + 0.35 * Math.min(1, rEx / 0.4));
    // 【v1-M1】运动与皮肤血流需要的心输出量 → 心率至少要到“需要量 ÷ 每搏量”，并受低温抑制 f_Q10
    // 皮肤血流增加的部分约六成靠心输出量增加，其余靠内脏、肾血管收缩腾出（Rowell 1974 的量级，取 0.6 属我们的设定）
    const coReq = 4.73 + 5.8 * Math.max(0, vo2 - vo2Rest) + 0.6 * Math.max(0, skbf - 0.27);
    const hrMax = 208 - 0.7 * age;
    const hrT = clip(Math.max(64 * fQ10 * fSym * fPara, ((coReq * 1000) / Math.max(svT, 30)) * fQ10), 20, hrMax);
    // 心率上升的时间常数约 30–60 秒，5 分钟一轮内基本到位：上升时按 0.9 逼近，下降沿用原来的 0.55（推算）
    const hrOld = self('cardiovascular', 'heart_rate_bpm');
    const hr = clip(toward(hrOld, hrT, hrT > hrOld ? 0.9 : 0.55), 20, hrMax);
    const sv = clip(toward(self('cardiovascular', 'stroke_volume_ml'), svT, 0.50), 30, 130);
    // 运动时肌肉血管扩张，体循环阻力下降，保持血压不过高：SVR 目标按心输出量需要量反比修正（欧姆定律反推，推算）
    const svrEx = svrT * clip(4.73 / coReq, 0.35, 1.0);
    const svr = clip(toward(self('cardiovascular', 'svr_dyn_s_cm5'), svrEx, 0.50), 300, 3000);
    const co = clip((hr * sv) / 1000, 1.0, 25);
    const map = clip((co * svr) / 80, 20, 140);
    const pp = sv / 2.2;
    out.cardiovascular = {
      heart_rate_bpm: hr, stroke_volume_ml: sv, svr_dyn_s_cm5: svr, cardiac_output_l_min: co, mean_arterial_pressure_mmhg: map,
      systolic_bp_mmhg: clip(map + (2 / 3) * pp, 40, 200), diastolic_bp_mmhg: clip(map - (1 / 3) * pp, 20, 130),
      co_required_l_min: coReq,
    };
  }

  // ---------- renal_fluid（原 ③–⑫ + 【v1-M3】【v1-M4】【v1-M5】【v1-M6】）----------
  {
    const core = S('thermoregulation', 'core_temp_c');
    const skbf = S('thermoregulation', 'skin_blood_flow_l_min', 0.27);
    const sweat = S('thermoregulation', 'sweat_rate_l_h', 0.02);
    const map = S('cardiovascular', 'mean_arterial_pressure_mmhg', 92);
    const glu = S('endocrine', 'blood_glucose_mg_dl', 88);
    const osm = self('renal_fluid', 'serum_osmolality_mosm_kg');
    const osmExcr = self('renal_fluid', 'osmolar_excretion_mosm_day');
    const svc = clip((0.30 - skbf) / 0.30, 0, 1);
    const adh = clip(1 - 2.5 * 0.12 * svc - 0.05 * Math.max(0, 36.8 - core) + 0.10 * (osm - 290), 0.22, 2.0); // 【v1-M5】上限 2.0
    const uOsm = toward(self('renal_fluid', 'urine_osmolality_mosm_kg'), Math.min(1200, 60 + 540 * adh ** 1.15), 0.40);
    const egfrOld = self('renal_fluid', 'egfr_ml_min_1_73m2');
    const urine = clip(toward(self('renal_fluid', 'urine_output_l_day'), (osmExcr / uOsm) * clip(egfrOld / 127, 0.35, 1.05), 0.50), 0.25, 3.6);
    const insens = 0.5 + 0.5 * clip((36.8 - core) / 4.8, 0, 1);
    // 【v1-M3】全身体液：胃肠吸收（≤0.8 L/h）进来，尿、汗、不显性失水出去
    let gutW = self('renal_fluid', 'gut_water_l', 0);
    const absorb = Math.min(gutW, 0.8 * hours);
    gutW -= absorb;
    const sweatL = sweat * hours;
    const tbw0 = self('renal_fluid', 'tbw_baseline_l');
    // 代谢水：氧化食物/体内储备时生成的水，约 0.12 mL/kcal（每天约 0.25–0.35 L 的一般量级）
    const metWater = (0.12 / 1000) * ((S('metabolic', 'metabolic_rate_w') * sec) / 4184);
    const tbw = Math.max(1, self('renal_fluid', 'total_body_water_l') + absorb + metWater - (urine / 24) * hours - sweatL - (insens / 24) * hours);
    const pv = clip(tbw / tbw0, 0.5, 1.15); // 血浆容量随全身体液同比例变化
    const egfr = clip(toward(egfrOld, 127 * clip(map / 92, 0.30, 1.08) * clip(pv, 0.75, 1.05), 0.50), 12, 135);
    const na = clip(toward(self('renal_fluid', 'serum_sodium_mmol_l'), (140 * tbw0) / tbw - 0.5 * Math.max(0, 36.8 - core), 0.20), 110, 200); // 【v1-M4】
    const kk = clip(toward(self('renal_fluid', 'serum_potassium_mmol_l'), 4.2 + 0.12 * Math.max(0, 34 - core) + 0.6 * (1 - pv), 0.20), 3.0, 7.0);
    const bun = clip(toward(self('renal_fluid', 'bun_mg_dl'), 14 * (1 / pv) ** 1.2 * clip(127 / egfr, 1, 2.2) ** 0.7, 0.20), 5, 80);
    out.renal_fluid = {
      plasma_volume_relative: pv, urine_output_l_day: urine, egfr_ml_min_1_73m2: egfr, serum_sodium_mmol_l: na,
      serum_potassium_mmol_l: kk, serum_osmolality_mosm_kg: 2 * na + glu / 18 + bun / 2.8,
      fluid_intake_l_day: S('external', 'fluid_intake_l_day'),
      bun_mg_dl: bun, adh_index: adh, urine_osmolality_mosm_kg: uOsm, osmolar_excretion_mosm_day: osmExcr,
      free_water_clearance_l_day: urine - osmExcr / 290, sim_time_s: self('renal_fluid', 'sim_time_s', 0) + sec,
      total_body_water_l: tbw, tbw_baseline_l: tbw0, gut_water_l: gutW,
      water_loss_pct_body_mass: Math.max(0, ((tbw0 - tbw) / massKg) * 100), // 【v1-M6】1 L 水 ≈ 1 kg
      water_absorbed_l: self('renal_fluid', 'water_absorbed_l', 0) + absorb,
      sweat_lost_l: self('renal_fluid', 'sweat_lost_l', 0) + sweatL,
    };
  }

  // ---------- endocrine（原 ②–⑧ + 【v1-M11】）----------
  {
    const core = S('thermoregulation', 'core_temp_c');
    const shiv = S('thermoregulation', 'shivering_heat_w');
    const glyc = S('thermoregulation', 'muscle_glycogen_pct', 100);
    const pv = S('renal_fluid', 'plasma_volume_relative');
    const symp = S('nervous_autonomic', 'sympathetic_tone');
    const liver = S('metabolic', 'liver_glycogen_g');
    const t = self('endocrine', 'sim_time_s', 0) + sec;
    const cold = clip((36.8 - core) / 4.8, 0, 1);
    const cat = 1 + 0.55 * cold + 0.45 * clip((symp - 0.35) / 0.47, 0, 1);
    const cort = clip(toward(self('endocrine', 'cortisol_ug_dl'), 12 + 26 * cold + 3.0 * clip(shiv / 400, 0, 1) - 2.0 * clip((t - 1800) / 5400, 0, 1), 0.30), 4, 40);
    const gluT = 88 - 8 * E + 88 * (1 / Math.max(pv, 0.5) - 1) + 0.55 * (cort - 12) - 10 * clip((60 - glyc) / 60, 0, 1) - 20 * (1 - clip(liver / 100, 0, 1));
    const glu = clip(toward(self('endocrine', 'blood_glucose_mg_dl'), gluT, 0.25), 40, 300);
    const ins = clip(toward(self('endocrine', 'insulin_uiu_ml'), 7 * (1 - 0.20 * (cat - 1)) * (1 - 0.045 * Math.max(0, 36.8 - core)) - 1.5 * E + 25 * (1 - pv), 0.25), 0.8, 30);
    const tsh = clip(toward(self('endocrine', 'tsh_miu_l'), 1.8 * (1 + 0.18 * clip((36.8 - core) / 1.8, 0, 1)) * clip(1 - 0.30 * Math.max(0, 34.5 - core), 0.40, 1.0), 0.30), 0.05, 6.0);
    out.endocrine = {
      blood_glucose_mg_dl: glu, insulin_uiu_ml: ins, hba1c_pct: self('endocrine', 'hba1c_pct'), homa_ir: (glu * ins) / 405,
      cortisol_ug_dl: cort, tsh_miu_l: tsh, catecholamine_fold: cat, sim_time_s: t,
    };
  }

  // ---------- hematology_oxygen（原 ③–⑪ + 【v1-M2】）----------
  {
    const sao2 = S('respiratory', 'sao2_pct');
    const pao2 = S('respiratory', 'pao2_mmhg');
    const paco2 = S('respiratory', 'paco2_mmhg');
    // 【v1-M1】同上：读本轮刚算出的心输出量和耗氧
    const co = out.cardiovascular.cardiac_output_l_min;
    const vo2 = out.metabolic.vo2_l_min;
    const lac = S('metabolic', 'blood_lactate_mmol_l');
    const core = S('thermoregulation', 'core_temp_c');
    const pv = S('renal_fluid', 'plasma_volume_relative');
    const hco3 = clip(24.4 - 0.9 * Math.max(0, lac - 1.0), 8, 28);
    const ph = clip(6.10 + Math.log10(hco3 / (0.0307 * paco2)), 6.6, 7.7);
    const p50 = clip(26.6 * 10 ** (0.024 * (core - 37) - 0.48 * (ph - 7.40)), 12, 40);
    const hb = clip(15.0 / pv, 12, 20);
    const cao2 = 1.34 * hb * (sao2 / 100) + 0.003 * pao2;
    const do2 = co * cao2 * 10;
    const rf = (18 / p50) ** 2.7;
    const cvo2Floor = 1.34 * hb * ((100 * rf) / (1 + rf) / 100) + 0.003 * 18;
    const o2erMax = clip((100 * (cao2 - cvo2Floor)) / cao2, 35, 85);
    const demand = vo2 * 1000;
    const supply = (do2 * o2erMax) / 100;
    const actual = Math.min(demand, supply);
    // 【v1-M2】氧债：欠下的累加；有余量时按时间常数 10 分钟偿还（偿还的氧算在实际摄氧里，不超过供氧上限）
    let debt = self('hematology_oxygen', 'o2_debt_ml') + (demand - actual) * dtMin;
    const repay = Math.min(debt * (1 - Math.exp(-dtMin / 10)), Math.max(0, supply - actual) * dtMin);
    debt -= repay;
    const actualWithRepay = actual + repay / dtMin;
    const cvO2 = cao2 - actualWithRepay / (co * 10);
    const svPct = clip((100 * (cvO2 - 0.003 * 40)) / (1.34 * hb), 1, 99);
    out.hematology_oxygen = {
      hemoglobin_g_dl: hb, hematocrit_pct: clip(2.95 * hb, 20, 62), rbc_million_ul: (5.2 * hb) / 15.0,
      wbc_1e9_l: self('hematology_oxygen', 'wbc_1e9_l'), platelet_1e9_l: self('hematology_oxygen', 'platelet_1e9_l'),
      cao2_ml_o2_dl: cao2, do2_ml_min: do2, o2er_pct: clip((100 * actualWithRepay) / do2, 0, 100), p50_mmhg: p50, arterial_ph_units: ph,
      o2er_max_pct: o2erMax, vo2_actual_ml_min: actual, o2_debt_ml: Math.max(0, debt),
      pvo2_mmhg: clip(p50 * (svPct / (100 - svPct)) ** (1 / 2.7), 5, 90),
    };
  }

  // ---------- musculoskeletal（原 ②④⑤⑥⑦ + 【v1-M12】【v1-M13】【v1-M14】）----------
  {
    const skin = S('thermoregulation', 'skin_temp_c');
    const P = S('thermoregulation', 'shivering_heat_w');
    const glyc = S('thermoregulation', 'muscle_glycogen_pct', 100);
    const glu = S('endocrine', 'blood_glucose_mg_dl');
    const vo2 = S('metabolic', 'vo2_l_min');
    const r = clip((vo2 - vo2Rest) / (vo2Max - vo2Rest), 0, 1);
    // 【v1-M12】疲劳：r=0.33 时 8 小时累到 1（相对强度平方加权）；休息/睡眠按时间常数恢复
    let fat = self('musculoskeletal', 'fatigue_index');
    const glycFactor = glyc < 20 ? 1 + (20 - glyc) / 10 : 1; // 肌糖原见底累得更快（我们的设定）
    if (r >= 0.1) fat += ((r / 0.33) ** 2 / 8) * hours * glycFactor;
    else fat *= Math.exp(-hours / (sleeping ? 1 : 2));
    if (glu < 60) fat += 0.1 * hours; // 低血糖时更易疲劳（我们的设定：每小时 +0.1）
    fat = clip(fat, 0, 1);
    // 【v1-M13】睡眠压力（Borbély 过程 S）
    let sp = self('musculoskeletal', 'sleep_pressure', 0.2);
    sp = sleeping ? sp * Math.exp(-hours / 4.2) : 1 - (1 - sp) * Math.exp(-hours / 18.2);
    // 【v1-M14】受伤：每小时好转 0.005
    const inj = clip(self('musculoskeletal', 'injury_index', 0) - 0.005 * hours, 0, 1);
    const tempF = clip(1 - 0.012 * (30 - skin), 0.55, 1.08);
    const gluF = clip((glu - 40) / 48, 0.55, 1.0);
    out.musculoskeletal = {
      body_mass_kg: massKg, height_cm: self('musculoskeletal', 'height_cm'), age_years: age, muscle_mass_kg: self('musculoskeletal', 'muscle_mass_kg'),
      glycogen_burn_g_per_round: (P * 0.65 * 0.75 * sec) / 1000 / 17.6, fatigue_index: fat,
      shivering_capacity_w: clip(400 * (0.35 + 0.65 * glyc / 100) * (1 - 0.55 * fat), 40, 400),
      grip_strength_kg: clip(toward(self('musculoskeletal', 'grip_strength_kg'), 45 * tempF * (1 - 0.40 * fat) * gluF * (1 - 0.6 * inj), 0.30), 8, 55),
      gait_speed_m_s: clip(toward(self('musculoskeletal', 'gait_speed_m_s'), 1.3 * (1 - 0.30 * fat) * clip(1 - 0.02 * Math.max(0, 32 - skin), 0.45, 1.0) * (1 - 0.7 * inj), 0.30), 0.1, 1.5),
      mechanical_efficiency: clip(toward(self('musculoskeletal', 'mechanical_efficiency'), 0.20 * (1 - 0.25 * fat) * clip(1 - 0.015 * Math.max(0, 30 - skin), 0.60, 1.0), 0.30), 0.08, 0.24),
      weekly_activity_min: self('musculoskeletal', 'weekly_activity_min') + (met > 1.5 ? 1 : 0),
      sim_time_s: self('musculoskeletal', 'sim_time_s', 0) + sec,
      sleep_pressure: clip(sp, 0, 1), injury_index: inj,
    };
  }

  delete out.metabolic._muscle_glycogen_delta_g;
  return out;
}


const INITIAL = {"systems":[{"system_id":"external","parameters":[{"param":"ambient_temp_c","value":22},{"param":"relative_humidity_pct","value":50},{"param":"air_velocity_m_s","value":0.2},{"param":"exercise_intensity_met","value":1},{"param":"clothing_insulation_clo","value":0.36},{"param":"fluid_intake_l_day","value":2},{"param":"last_ambient_temp_c","value":22},{"param":"last_exercise_intensity_met","value":1},{"param":"last_fluid_intake_l_day","value":2},{"param":"sim_time_s","value":0},{"param":"wind_chill_c","value":22},{"param":"operative_temp_c","value":22},{"param":"h_conv_w_m2k","value":8.6},{"param":"dry_loss_attenuation","value":0.86},{"param":"pending_ambient_delta_c","value":0},{"param":"clothing_wetness","value":0},{"param":"last_operative_temp_c","value":22},{"param":"solar_load_w","value":0},{"param":"sleeping","value":0}],"events":[],"failed":false,"failure_reason":""},{"system_id":"thermoregulation","parameters":[{"param":"core_temp_c","value":36.701134},{"param":"skin_temp_c","value":31.849064},{"param":"sweat_rate_l_h","value":0.019},{"param":"skin_blood_flow_l_min","value":0.266981},{"param":"shivering_heat_w","value":0},{"param":"evaporative_cooling_w","value":12.806},{"param":"ambient_temp_c","value":22},{"param":"muscle_glycogen_pct","value":100},{"param":"sim_time_s","value":0},{"param":"heat_balance_w","value":0},{"param":"cold_deficit_rounds","value":0},{"param":"shivering_ceiling_w","value":400},{"param":"q_dry_w","value":0},{"param":"q_resp_w","value":0}],"events":[],"failed":false,"failure_reason":""},{"system_id":"cardiovascular","parameters":[{"param":"heart_rate_bpm","value":64},{"param":"systolic_bp_mmhg","value":116.6482},{"param":"diastolic_bp_mmhg","value":79.6759},{"param":"mean_arterial_pressure_mmhg","value":92},{"param":"cardiac_output_l_min","value":4.732448},{"param":"stroke_volume_ml","value":73.9445},{"param":"svr_dyn_s_cm5","value":1487.6022},{"param":"co_required_l_min","value":4.73}],"events":[],"failed":false,"failure_reason":""},{"system_id":"respiratory","parameters":[{"param":"respiratory_rate_bpm","value":12},{"param":"tidal_volume_ml","value":549.91},{"param":"minute_ventilation_l_min","value":6.59895},{"param":"pao2_mmhg","value":94.69},{"param":"paco2_mmhg","value":39.98},{"param":"sao2_pct","value":96.93},{"param":"vo2_l_min","value":0.2518},{"param":"vco2_l_min","value":0.214}],"events":[],"failed":false,"failure_reason":""},{"system_id":"nervous_autonomic","parameters":[{"param":"sympathetic_tone","value":0.35},{"param":"parasympathetic_tone","value":0.4526666666666667},{"param":"baroreflex_gain","value":12},{"param":"heart_rate_variability_sdnn_ms","value":70},{"param":"orthostatic_sbp_drop_mmhg","value":5},{"param":"effector_coupling_factor","value":1},{"param":"cold_stimulus_index","value":0.04}],"events":[],"failed":false,"failure_reason":""},{"system_id":"metabolic","parameters":[{"param":"exercise_intensity_met","value":1},{"param":"metabolic_rate_w","value":87.7716},{"param":"vo2max_ml_kg_min","value":46.9},{"param":"respiratory_quotient","value":0.85},{"param":"blood_lactate_mmol_l","value":1},{"param":"bmr_kcal_day","value":1748},{"param":"vco2_l_min","value":0.2142},{"param":"sim_time_s","value":0},{"param":"nonshivering_heat_w","value":87.8},{"param":"o2_gap_ml_min","value":0},{"param":"vo2_l_min","value":0.2521},{"param":"gut_kcal","value":0},{"param":"liver_glycogen_g","value":100},{"param":"fat_mass_g","value":10800},{"param":"energy_expended_kcal","value":0},{"param":"energy_absorbed_kcal","value":0}],"events":[],"failed":false,"failure_reason":""},{"system_id":"renal_fluid","parameters":[{"param":"plasma_volume_relative","value":1},{"param":"urine_output_l_day","value":1.5333333333333332},{"param":"egfr_ml_min_1_73m2","value":127},{"param":"serum_sodium_mmol_l","value":140},{"param":"serum_potassium_mmol_l","value":4.2},{"param":"serum_osmolality_mosm_kg","value":289.8888888888889},{"param":"fluid_intake_l_day","value":2},{"param":"bun_mg_dl","value":14},{"param":"sim_time_s","value":0},{"param":"adh_index","value":1},{"param":"urine_osmolality_mosm_kg","value":600},{"param":"osmolar_excretion_mosm_day","value":920},{"param":"free_water_clearance_l_day","value":0},{"param":"total_body_water_l","value":44.06},{"param":"tbw_baseline_l","value":44.06},{"param":"gut_water_l","value":0},{"param":"water_loss_pct_body_mass","value":0},{"param":"water_absorbed_l","value":0},{"param":"sweat_lost_l","value":0}],"events":[],"failed":false,"failure_reason":""},{"system_id":"endocrine","parameters":[{"param":"blood_glucose_mg_dl","value":88},{"param":"insulin_uiu_ml","value":7},{"param":"hba1c_pct","value":5.2},{"param":"homa_ir","value":1.520987654321},{"param":"cortisol_ug_dl","value":12},{"param":"tsh_miu_l","value":1.8},{"param":"sim_time_s","value":0},{"param":"catecholamine_fold","value":1}],"events":[],"failed":false,"failure_reason":""},{"system_id":"hematology_oxygen","parameters":[{"param":"hemoglobin_g_dl","value":15},{"param":"hematocrit_pct","value":44},{"param":"rbc_million_ul","value":5.2},{"param":"wbc_1e9_l","value":6.5},{"param":"platelet_1e9_l","value":250},{"param":"cao2_ml_o2_dl","value":19.761},{"param":"do2_ml_min","value":944.576},{"param":"o2er_pct","value":26.679},{"param":"p50_mmhg","value":26.6},{"param":"arterial_ph_units","value":7.4},{"param":"o2er_max_pct","value":72.6},{"param":"vo2_actual_ml_min","value":251.8},{"param":"o2_debt_ml","value":0},{"param":"pvo2_mmhg","value":36.6}],"events":[],"failed":false,"failure_reason":""},{"system_id":"musculoskeletal","parameters":[{"param":"body_mass_kg","value":72},{"param":"height_cm","value":178},{"param":"age_years","value":18},{"param":"muscle_mass_kg","value":35},{"param":"grip_strength_kg","value":45},{"param":"gait_speed_m_s","value":1.3},{"param":"mechanical_efficiency","value":0.2},{"param":"weekly_activity_min","value":300},{"param":"sim_time_s","value":0},{"param":"fatigue_index","value":0},{"param":"shivering_capacity_w","value":400},{"param":"glycogen_burn_g_per_round","value":0},{"param":"sleep_pressure","value":0.2},{"param":"injury_index","value":0}],"events":[],"failed":false,"failure_reason":""}],"failure_rules":[{"id":"thermo_F1","system_id":"thermoregulation","when":[{"param":"thermoregulation.core_temp_c","op":"<=","value":30}],"consecutive_rounds":1,"lethal":true,"reason":"核心体温过低（F1）","source":"thermoregulation rule：(F1) core_temp_c≤30.0℃；依据待核"},{"id":"thermo_F2","system_id":"thermoregulation","when":[{"param":"thermoregulation.heat_balance_w","op":"<=","value":-100},{"param":"thermoregulation.shivering_heat_w","op":">=","ref":"thermoregulation.shivering_ceiling_w","scale":0.9},{"param":"thermoregulation.core_temp_c","op":"<=","value":33.5}],"consecutive_rounds":2,"lethal":true,"reason":"持续热亏损且寒战已到上限（F2）","source":"thermoregulation rule：(F2) 连续≥2 轮 heat_balance_w≤−100W、shivering_heat_w≥0.90 ceiling_w、core_temp_c≤33.5℃；heat_balance_w、ceiling_w 取档案参数值；依据待核"},{"id":"cardio_a","system_id":"cardiovascular","when":[{"param":"cardiovascular.systolic_bp_mmhg","op":"<","value":60},{"param":"cardiovascular.mean_arterial_pressure_mmhg","op":"<","value":50}],"consecutive_rounds":2,"lethal":true,"reason":"血压崩溃","source":"cardiovascular rule：(a) systolic_bp_mmhg<60 且 mean_arterial_pressure_mmhg<50，连续 2 轮；依据待核"},{"id":"cardio_d","system_id":"cardiovascular","when":[{"param":"cardiovascular.heart_rate_bpm","op":"<","value":35}],"consecutive_rounds":1,"lethal":true,"reason":"严重心动过缓","source":"cardiovascular rule：(d) heart_rate_bpm<35 bpm，单轮；依据待核"},{"id":"cardio_b","system_id":"cardiovascular","when":[{"param":"thermoregulation.core_temp_c","op":"<","value":33},{"param":"cardiovascular.heart_rate_bpm","op":"<=","window_max":12,"scale":0.8},{"param":"cardiovascular.cardiac_output_l_min","op":"<=","value":3.6}],"consecutive_rounds":2,"lethal":true,"reason":"重度失温低输出泵衰","source":"cardiovascular rule：(b) core_temp_c<33.0 且 heart_rate_bpm≤0.80×近 12 轮内最大心率 且 cardiac_output_l_min≤3.60，连续 2 轮；依据待核"},{"id":"cardio_c","system_id":"cardiovascular","when":[{"param":"thermoregulation.core_temp_c","op":"<","value":33},{"param":"hematology_oxygen.do2_ml_min","op":"<","expr":"0.60 * vo2 * 1000","vars":{"vo2":"respiratory.vo2_l_min"}},{"param":"cardiovascular.cardiac_output_l_min","op":"<","expr":"0.50 * vo2 * 1000 / (0.95 * cao2 * 10)","vars":{"vo2":"respiratory.vo2_l_min","cao2":"hematology_oxygen.cao2_ml_o2_dl"}}],"consecutive_rounds":2,"lethal":true,"reason":"缺血性泵衰","source":"cardiovascular rule：(c) core_temp_c<33.0 且 do2_ml_min<0.60×vo2_l_min×1000 且 cardiac_output_l_min<0.50×co_req_l_min，连续 2 轮；co_req_l_min 按心血管 rule 第 7 步定义计算；依据待核"},{"id":"nervous_b","system_id":"nervous_autonomic","when":[{"param":"nervous_autonomic.sympathetic_tone","op":">=","value":0.95},{"param":"cardiovascular.mean_arterial_pressure_mmhg","op":"<=","value":70},{"param":"cardiovascular.mean_arterial_pressure_mmhg","falling_rounds":3}],"consecutive_rounds":1,"lethal":true,"reason":"交感代偿耗竭、血压持续下滑","source":"nervous_autonomic rule：(b) sympathetic_tone≥0.95 且 mean_arterial_pressure_mmhg≤70，且连续 3 轮 MAP 逐轮下降；依据待核"},{"id":"thermo_heat","system_id":"thermoregulation","when":[{"param":"thermoregulation.core_temp_c","op":">=","value":41}],"consecutive_rounds":2,"lethal":true,"reason":"核心体温过高（热射病，≥ 41℃ 持续 10 分钟）","source":"M17：组长 2026-12-17 定由 42℃ 降回 41℃——热射病临床以核心体温 > 40℃ 伴中枢神经功能障碍为特征（Bouchama & Knochel 2002, NEJM 346:1978），野外无降温救治时 41℃ 持续即危及生命（科学性审查 T1-12）；具体取值属我们的设定"},{"id":"nervous_a","system_id":"nervous_autonomic","when":[{"param":"nervous_autonomic.baroreflex_gain","op":"<=","value":3},{"param":"thermoregulation.core_temp_c","op":"<=","value":30}],"consecutive_rounds":2,"lethal":true,"reason":"压力反射弧失活","source":"nervous_autonomic rule：(a) baroreflex_gain≤3.0 ms/mmHg 且 core_temp_c≤30.0，连续 2 轮；依据待核"},{"id":"nervous_c","system_id":"nervous_autonomic","when":[{"param":"nervous_autonomic.heart_rate_variability_sdnn_ms","op":"<=","value":10},{"param":"cardiovascular.heart_rate_bpm","op":"<","value":45},{"param":"thermoregulation.core_temp_c","op":"<","value":31}],"consecutive_rounds":2,"lethal":true,"reason":"自主神经调节丧失","source":"nervous_autonomic rule：(c) SDNN≤10 ms 且 heart_rate_bpm<45 且 core_temp_c<31.0，连续 2 轮；依据待核"},{"id":"resp_a","system_id":"respiratory","when":[{"param":"respiratory.minute_ventilation_l_min","op":"<","value":3}],"consecutive_rounds":2,"lethal":true,"reason":"呼吸驱动丧失","source":"respiratory rule：(a) minute_ventilation_l_min < 3.0 连续 2 轮；依据待核"},{"id":"resp_b","system_id":"respiratory","when":[{"param":"respiratory.sao2_pct","op":"<","value":75},{"param":"respiratory.pao2_mmhg","op":"<","value":45}],"consecutive_rounds":2,"lethal":true,"reason":"严重低氧","source":"respiratory rule：(b) sao2_pct < 75 且 pao2_mmhg < 45 连续 2 轮；依据待核"},{"id":"resp_c","system_id":"respiratory","when":[{"param":"respiratory.paco2_mmhg","op":">","value":70},{"param":"hematology_oxygen.arterial_ph_units","op":"<","value":7.1}],"consecutive_rounds":1,"lethal":true,"reason":"高碳酸血症伴酸中毒","source":"respiratory rule：(c) paco2_mmhg > 70 且 hematology 的 arterial_ph_units < 7.10；依据待核"},{"id":"resp_d","system_id":"respiratory","when":[{"param":"respiratory.paco2_mmhg","op":">","value":90}],"consecutive_rounds":1,"lethal":true,"reason":"极重度高碳酸血症","source":"respiratory rule：(d) paco2_mmhg > 90；依据待核"},{"id":"metab_M1","system_id":"metabolic","when":[{"param":"metabolic.blood_lactate_mmol_l","op":">=","value":12},{"param":"hematology_oxygen.o2_debt_ml","op":">","value":3000},{"param":"respiratory.vo2_l_min","op":">=","value":3.42}],"consecutive_rounds":1,"lethal":false,"reason":"无氧代谢失控（M1）","source":"metabolic rule：(M1) blood_lactate_mmol_l ≥ 12 且 o2_debt_ml > 3000 且 vo2_l_min ≥ 0.9×3.8（=3.42）；o2_debt_ml 在 hematology_oxygen、vo2_l_min 在 respiratory；依据待核"},{"id":"metab_M2","system_id":"metabolic","when":[{"param":"respiratory.vo2_l_min","op":">=","value":3.8},{"param":"metabolic.o2_gap_ml_min","op":">","value":800}],"consecutive_rounds":3,"lethal":false,"reason":"摄氧到顶仍供不应求（M2）","source":"metabolic rule：(M2) 连续≥3 轮 vo2_l_min 达到生理上限 3.8 L/min 仍 o2_gap_ml_min > 800；依据待核"},{"id":"renal_1","system_id":"renal_fluid","when":[{"param":"renal_fluid.plasma_volume_relative","op":"<=","value":0.88},{"param":"renal_fluid.egfr_ml_min_1_73m2","op":"<=","value":45},{"param":"renal_fluid.urine_output_l_day","op":"<=","value":0.7},{"param":"renal_fluid.bun_mg_dl","op":">=","value":45}],"consecutive_rounds":1,"lethal":true,"reason":"急性肾功能衰竭（容量）","source":"renal_fluid rule：PV ≤ 0.88 且 eGFR ≤ 45 且 尿量 ≤ 0.7 L/day 且 BUN ≥ 45 mg/dL；依据待核"},{"id":"renal_2","system_id":"renal_fluid","when":[{"param":"renal_fluid.serum_potassium_mmol_l","op":">=","value":6.2},{"param":"renal_fluid.urine_output_l_day","op":"<=","value":0.5}],"consecutive_rounds":1,"lethal":true,"reason":"高钾伴少尿","source":"renal_fluid rule：K ≥ 6.2 mmol/L 且 尿量 ≤ 0.5 L/day；依据待核"},{"id":"endo_1","system_id":"endocrine","when":[{"param":"endocrine.blood_glucose_mg_dl","op":"<=","value":45},{"param":"endocrine.cortisol_ug_dl","op":">=","value":30}],"consecutive_rounds":1,"lethal":true,"reason":"应激下严重低血糖","source":"endocrine rule：blood_glucose_mg_dl ≤ 45 且 cortisol_ug_dl ≥ 30；依据待核"},{"id":"endo_2","system_id":"endocrine","when":[{"param":"thermoregulation.core_temp_c","op":"<=","value":30},{"param":"endocrine.blood_glucose_mg_dl","op":"<=","value":55}],"consecutive_rounds":1,"lethal":true,"reason":"低体温伴低血糖","source":"endocrine rule：core_temp_c ≤ 30 且 blood_glucose_mg_dl ≤ 55；依据待核"},{"id":"endo_3","system_id":"endocrine","when":[{"param":"endocrine.cortisol_ug_dl","op":"<=","value":4},{"param":"endocrine.blood_glucose_mg_dl","op":"<=","value":60}],"consecutive_rounds":1,"lethal":true,"reason":"肾上腺皮质耗竭伴低血糖","source":"endocrine rule：cortisol_ug_dl ≤ 4 且 blood_glucose_mg_dl ≤ 60；依据待核"},{"id":"hema_a","system_id":"hematology_oxygen","when":[{"param":"hematology_oxygen.do2_ml_min","op":"<","value":480},{"param":"hematology_oxygen.o2er_pct","op":">=","ref":"hematology_oxygen.o2er_max_pct","scale":0.95}],"consecutive_rounds":2,"lethal":true,"reason":"供氧低于临界值","source":"hematology_oxygen rule：(a) do2_ml_min < 480 且 o2er_pct ≥ 0.95×o2er_max_pct 连续 2 轮；依据待核"},{"id":"hema_b","system_id":"hematology_oxygen","when":[{"param":"hematology_oxygen.o2_debt_ml","op":">","value":3500}],"consecutive_rounds":2,"lethal":false,"reason":"喘不上气，被迫停下","source":"M16：门槛由 1200 改为 3500 mL，按未训练成年男性最大累积氧亏约 50 mL/kg×72 kg（Medbø et al. 1988, J Appl Physiol 64:50）；连续 2 轮（10 分钟），起步那一轮心率还没跟上的氧亏不算；hematology_oxygen rule：(b) o2_debt_ml > 3500"},{"id":"hema_c","system_id":"hematology_oxygen","when":[{"param":"hematology_oxygen.cao2_ml_o2_dl","op":"<","value":7}],"consecutive_rounds":1,"lethal":true,"reason":"动脉血氧含量过低","source":"hematology_oxygen rule：(c) cao2_ml_o2_dl < 7；依据待核"},{"id":"hema_d","system_id":"hematology_oxygen","when":[{"param":"hematology_oxygen.pvo2_mmhg","op":"<","value":15},{"param":"hematology_oxygen.o2er_pct","op":">","value":60}],"consecutive_rounds":2,"lethal":true,"reason":"组织缺氧","source":"hematology_oxygen rule：(d) pvo2_mmhg < 15 且 o2er_pct > 60 连续 2 轮；依据待核"},{"id":"musc_1","system_id":"musculoskeletal","when":[{"param":"musculoskeletal.fatigue_index","op":">=","value":0.85},{"param":"musculoskeletal.shivering_capacity_w","op":"<=","value":260},{"param":"musculoskeletal.grip_strength_kg","op":"<=","value":30}],"consecutive_rounds":1,"lethal":false,"reason":"肌肉力竭，被迫停下","source":"M16：fatigue 门槛由 0.60 提到 0.85（M12 的设定是 r=0.33 干 8 小时才累到 1，0.60 会让正常劳动量提前倒下）；musculoskeletal rule：fatigue ≥ 0.85 且 shivering_capacity_w ≤ 260 W 且 grip_strength_kg ≤ 30 kg；依据待核"},{"id":"musc_2","system_id":"musculoskeletal","when":[{"param":"musculoskeletal.grip_strength_kg","op":"<=","value":12}],"consecutive_rounds":1,"lethal":false,"reason":"握力丧失","source":"musculoskeletal rule：grip_strength_kg ≤ 12 kg；依据待核"},{"id":"renal_dehydration","system_id":"renal_fluid","when":[{"param":"renal_fluid.water_loss_pct_body_mass","op":">=","value":12}],"consecutive_rounds":1,"lethal":true,"reason":"严重脱水（失水达体重 12%）","source":"M6：教科书常称失水 11–12% 体重不可存活；取 12"},{"id":"starvation","system_id":"metabolic","when":[{"param":"metabolic.fat_mass_g","op":"<=","value":2200}],"consecutive_rounds":1,"lethal":true,"reason":"饥饿：脂肪储备耗尽（剩约 3% 体重的必需脂肪）","source":"M10：必需脂肪约占男性体重 3%（72 kg × 3% ≈ 2.2 kg），属我们的设定；M17：禁食时静息耗能下降、部分能量由蛋白质提供，见 V1_CHANGES"},{"id":"injury_fatal","system_id":"musculoskeletal","when":[{"param":"musculoskeletal.injury_index","op":">=","value":1}],"consecutive_rounds":1,"lethal":true,"reason":"伤重","source":"M14：我们的设定，沿用网站规则 1.3 伤情 100 点致死"},{"id":"heat_collapse","system_id":"thermoregulation","when":[{"param":"thermoregulation.core_temp_c","op":">=","value":40.5}],"consecutive_rounds":2,"lethal":false,"reason":"中暑倒下（核心体温 ≥ 40.5℃ 持续 10 分钟）","source":"M16：由 ≥40℃ 单轮改为 ≥40.5℃ 连续 2 轮——马拉松完赛者常见 40–41℃ 而无症状（Maron et al. 1977; Byrne et al. 2006）；M15：热射病以核心体温 > 40℃ 伴中枢神经功能障碍为特征（Bouchama & Knochel 2002, NEJM）"},{"id":"sleep_collapse","system_id":"musculoskeletal","when":[{"param":"musculoskeletal.sleep_pressure","op":">=","value":0.95}],"consecutive_rounds":1,"lethal":false,"reason":"困得撑不住，睡着了","source":"M13：门槛 0.95 属我们的设定（约连续清醒 2 天多）"}],"failure_streaks":[],"failure_history":[]};
G.BodyV1Core = { computeRoundV1, evaluateFailureRules, V1_CHANGES, MODEL_VERSION, ROUND_MINUTES, hash: 'd001a3975c98', initial: () => JSON.parse(JSON.stringify(INITIAL)) };
})(globalThis);
