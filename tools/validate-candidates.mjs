/* 候选物品校验器命令行入口。运行：node tools/validate-candidates.mjs [--json]
   校验 crafting/shared/candidates/ 下所有批次 JSON；错误清零才算通过，警告逐条列出、不拦截。
   与 Crafting 浏览器端共用 crafting/shared/validator.js（B 原型）的同一份逻辑。
   退出码：有 error 为 1，否则 0。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = path.join(ROOT, 'crafting', 'shared');
const load = require(path.join(ROOT, 'tools', 'sim-load.cjs'));
const G = load();
const V = require(path.join(SHARED, 'validator.js'));
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

const EF = G.SimEffects, R = G.SimRules, F = G.SimReferee;
const hard = Object.fromEntries(Object.entries(F.HARD).map(([k, v]) => [k, v.value]));
const ctxBase = {
  effects: { ITEMS: EF.ITEMS, STRUCTS: EF.STRUCTS, BASES: EF.BASES, BY_ID: EF.BY_ID, ANIMALS: EF.ANIMALS },
  rules: { HARVEST: R.HARVEST, ITEMS: R.ITEMS, EAT: R.EAT, MET: R.MET },
  hard,
  aliases: readJson(path.join(SHARED, 'aliases.json')),
  ranges: readJson(path.join(SHARED, 'ranges.json')),
  unitMass: readJson(path.join(SHARED, 'unit-mass.json'))
};
const gaps = readJson(path.join(SHARED, 'gaps.json'));
const dir = path.join(SHARED, 'candidates');
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort() : [];
const batches = [];
for (const f of files) {
  try { batches.push(readJson(path.join(dir, f))); }
  catch (e) { console.log('  FAIL ' + f + '：JSON 解析失败 ' + e.message); process.exitCode = 1; }
}

const results = batches.map(b => V.validateBatch(b, { ...ctxBase, otherBatches: batches.filter(x => x !== b) }));
const totalE = results.reduce((n, r) => n + r.errors.length, 0);
const totalW = results.reduce((n, r) => n + r.warnings.length, 0);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ validator: V.VERSION, mainRule: R.version, batches: results, gaps: gaps.gaps.length }, null, 2));
} else {
  console.log('候选物品库校验（' + V.VERSION + '；主站规则 ' + R.version + '；主站基表 ' + EF.BASES.length + ' 条）');
  for (const r of results) {
    console.log('\n=== 第 ' + r.batch + ' 批：' + r.stats.items + ' 件物品 / ' + r.stats.structs + ' 个设施 / ' + r.stats.bases + ' 条基 ===');
    console.log('错误 ' + r.errors.length + ' 条，警告 ' + r.warnings.length + ' 条，提示 ' + r.infos.length + ' 条');
    for (const e of r.errors) console.log('  [错误 ' + e.code + '] ' + e.where + '：' + e.msg);
    for (const w of r.warnings) console.log('  [警告 ' + w.code + '] ' + w.where + '：' + w.msg);
    for (const i of r.infos) console.log('  [提示 ' + i.code + '] ' + i.where + '：' + i.msg);
  }
  console.log('\n效果缺口清单：' + gaps.gaps.length + ' 条（' + gaps.gaps.map(g => g.id).join('、') + '）');
  console.log('\n合计：错误 ' + totalE + ' 条，警告 ' + totalW + ' 条');
  if (!files.length) console.log('（candidates/ 暂无批次 JSON）');
}
process.exitCode = totalE ? 1 : (process.exitCode || 0);
