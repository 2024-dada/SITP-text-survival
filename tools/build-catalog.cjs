/* 生成查重索引 crafting/shared/catalog.json：从主站 sim/effects.js、sim/rules.js、sim/referee.js 提取，
   不手写、不猜。运行：node tools/build-catalog.cjs
   查重和校验只读这份索引，不加载整套 sim；主站基表改了就重跑本脚本更新索引。 */
'use strict';
const fs = require('fs'), path = require('path');
const load = require('./sim-load.cjs');
const ctx = load();
const EF = ctx.SimEffects, R = ctx.SimRules, H = ctx.SimReferee.HARD;
const val = p => (p && typeof p === 'object' && 'value' in p) ? p.value : p;

const items = {};
for (const [k, v] of Object.entries(EF.ITEMS)) {
  items[k] = { kind: v.kind, unit: v.unit || '', ...(v.L != null ? { L: v.L } : {}), ...(v.kcal != null ? { kcal: Math.round(v.kcal) } : {}), ...(v.warm != null ? { warm: v.warm } : {}), ...(v.kg != null ? { kg: v.kg } : {}) };
}
const structs = {};
for (const [k, v] of Object.entries(EF.STRUCTS)) structs[k] = { ...v };

const bases = EF.BASES.map(b => ({
  id: b.id, op: b.op, name: b.name,
  hours: b.hours, met: b.met, success: b.success, injury: b.injury,
  in: b.in || {}, out: b.out || {}, tools: b.tools || [], needs: b.needs || [],
  ...(b.struct ? { struct: b.struct } : {}), ...(b.rid ? { rid: b.rid } : {}),
  ...(b.kind ? { kind: b.kind } : {}), ...(b.mult != null ? { mult: b.mult } : {}),
  ...(b.note ? { note: b.note } : {})
}));

const rawItems = {};
for (const [k, v] of Object.entries(R.ITEMS)) rawItems[k] = { name: v.name, unit: v.unit, from: v.from };

const ops = [...new Set(bases.map(b => b.op))].sort();
const needs = [...new Set(bases.flatMap(b => b.needs))].sort();
const useKinds = [...new Set(bases.filter(b => b.op === 'use').map(b => b.kind))].sort();
const prefixes = {};
for (const b of bases) {
  const p = b.id.match(/^[A-Z]+/)[0], n = parseInt(b.id.slice(p.length), 10);
  prefixes[p] = Math.max(prefixes[p] || 0, n);
}

const catalog = {
  _note: '自动从主站代码生成，勿手改。主站基表变动后运行 node tools/build-catalog.cjs 重建。',
  source: { effects: 'sim/effects.js', rules: 'sim/rules.js', referee: 'sim/referee.js', effectsVersion: EF.version, rulesVersion: R.version },
  generated: new Date().toISOString().slice(0, 10),
  rules_version: R.version,
  items, structs, bases, rawItems, ops, needs, useKinds, prefixes,
  hard: {
    hours_min: val(H.hours_min), hours_max: val(H.hours_max),
    met_min: val(H.met_min), met_max: val(H.met_max),
    success_min: val(H.success_min), success_max: val(H.success_max),
    injury_max: val(H.injury_max), amount_max: val(H.amount_max),
    make_count_max: val(H.make_count_max), make_kg_max: val(H.make_kg_max),
    harvest_mult_tool: val(H.harvest_mult_tool), harvest_mult_no_tool: val(H.harvest_mult_no_tool)
  },
  // 浏览器端校验器 ctx：Crafting 页面不加载整套 sim，用这份数据让浏览器和 Node 跑同一个 validate.js。
  // 字段对齐 tools/validate-candidates.mjs 构造的 ctxBase。
  ctx: {
    effects: { ITEMS: EF.ITEMS, STRUCTS: EF.STRUCTS, BASES: EF.BASES, BY_ID: EF.BY_ID, ANIMALS: EF.ANIMALS },
    rules: { HARVEST: R.HARVEST, ITEMS: R.ITEMS, EAT: R.EAT, MET: R.MET },
    hard: Object.fromEntries(Object.entries(H).map(([k, v]) => [k, val(v)]))
  }
};

const out = path.resolve(__dirname, '..', 'crafting', 'shared', 'catalog.json');
fs.writeFileSync(out, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
console.log('已生成 ' + path.relative(process.cwd(), out));
console.log('  ITEMS ' + Object.keys(items).length + ' 项，STRUCTS ' + Object.keys(structs).length + ' 项，基 ' + bases.length + ' 条');
console.log('  op: ' + ops.join(' ') + ' | needs: ' + needs.join(' ') + ' | use kind: ' + useKinds.join(' '));
console.log('  编号前缀最大值: ' + JSON.stringify(prefixes));
