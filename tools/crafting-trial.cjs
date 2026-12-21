/* 候选物品试玩（检查第 3 项）：把候选条目注入主站引擎的内存副本，用规则策略 rulePolicy 跑
   “有这件物品 / 没有”两组固定种子对照，看产出、热量、饮水、生存时间有没有离谱变化、能不能刷产出。
   运行：node tools/crafting-trial.cjs <候选JSON路径> [--seed 42] [--hours 72]
   候选 JSON 是批次格式（olorua-candidates-1），或单个条目。用两份独立 load() 的上下文，
   只在内存里改 SimEffects，不改磁盘上的 sim/effects.js，不写任何存档。 */
'use strict';
const fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const load = require(path.join(ROOT, 'tools', 'sim-load.cjs'));

function argsParse(argv) {
  const a = { file: null, seed: 42, hours: 72 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--seed') a.seed = Number(argv[++i]);
    else if (argv[i] === '--hours') a.hours = Number(argv[++i]);
    else if (!argv[i].startsWith('--')) a.file = argv[i];
  }
  return a;
}

/* 把候选批次里的 ITEMS / STRUCTS / 基 注入 ctx.SimEffects（内存副本）。
   新编号接在现有最大号后；本函数只加不重复的东西，撞号由 validate-candidates 拦截，这里跳过。 */
function inject(ctx, batch) {
  const EF = ctx.SimEffects;
  if (!EF) throw Error('没有 SimEffects');
  // 兼容三种批次格式：单条目数组、{items,bases} 批次、B 放量版 {entries:[单条目]}。
  const entries = Array.isArray(batch) ? batch : (Array.isArray(batch.entries) ? batch.entries : [batch]);
  const items = [], structs = [], bases = [];
  for (const e of entries) {
    if (e.item) for (const [k, v] of Object.entries(e.item)) items.push([k, v]);
    if (e.struct) for (const [k, v] of Object.entries(e.struct)) structs.push([k, v]);
    if (e.id && e.op) bases.push(e);
    // 批次格式：items / structs / bases
    if (e.items) for (const [k, v] of Object.entries(e.items)) items.push([k, v]);
    if (e.structs) for (const [k, v] of Object.entries(e.structs)) structs.push([k, v]);
    if (e.bases) for (const b of e.bases) bases.push(b);
  }
  let added = { items: 0, structs: 0, bases: 0 };
  for (const [k, v] of items) if (!EF.ITEMS[k]) { EF.ITEMS[k] = v; added.items++; }
  for (const [k, v] of structs) if (!EF.STRUCTS[k]) { EF.STRUCTS[k] = v; added.structs++; }
  for (const b of bases) {
    if (EF.BY_ID[b.id]) continue; // 撞号跳过（校验器会报）
    const full = { hours: 0.5, met: 2.5, success: 0.9, injury: 0, in: {}, out: {}, tools: [], needs: [], ...b };
    EF.BASES.push(full);
    EF.BY_ID[full.id] = full;
    added.bases++;
  }
  EF.count = EF.BASES.length;
  return added;
}

async function runOnce(withCandidate, batch, seed, hours) {
  const ctx = load();
  let added = { items: 0, structs: 0, bases: 0 };
  if (withCandidate) added = inject(ctx, batch);
  const E = ctx.SimEngine, P = ctx.SimPolicies;
  const design = [{ name: '甲', strategy: 'forager' }];
  const world = E.create({ seed, survivors: design, maxHours: hours });
  await E.runUntil(world, P.rulePolicy(world), hours);
  const s = world.survivors[0];
  return {
    added,
    summary: E.survivorSummary(world, s),
    results: world.results.length,
    crafted: Object.fromEntries(Object.entries(s.crafted || {}).filter(([, v]) => v > 0)),
    harvested: s.stats.harvested || {}
  };
}

function compare(a, b) {
  const g = (x, k) => x.summary[k] || 0;
  const delta = k => +(g(b, k) - g(a, k)).toFixed(2);
  return {
    survived_hours_delta: delta('survived_hours'),
    kcal_in_delta: delta('kcal_in'),
    water_in_L_delta: delta('water_in_L'),
    actions_delta: delta('actions'),
    failed_actions_delta: delta('failed_actions')
  };
}

function looksExploitable(a, b) {
  const reasons = [];
  // 生存时间暴涨（超过 2 倍且绝对值大）
  const sa = a.summary.survived_hours || 0, sb = b.summary.survived_hours || 0;
  if (sb > sa * 2 && sb - sa > 48) reasons.push('生存时间翻倍且增加超过 48 小时');
  // 产出暴涨：热量或水超过 3 倍
  if ((b.summary.kcal_in || 0) > (a.summary.kcal_in || 0) * 3 && (b.summary.kcal_in || 0) > 5000) reasons.push('摄入热量超过对照组 3 倍');
  if ((b.summary.water_in_L || 0) > (a.summary.water_in_L || 0) * 3 && (b.summary.water_in_L || 0) > 20) reasons.push('饮水超过对照组 3 倍');
  // 自制物品无限增长：单个 crafted 数量超过 50
  for (const [k, v] of Object.entries(b.crafted || {})) if (v > 50) reasons.push('自制物品「' + k + '」数量达 ' + v + '，疑似可刷');
  return reasons;
}

async function main() {
  const a = argsParse(process.argv.slice(2));
  if (!a.file) { console.error('用法：node tools/crafting-trial.cjs <候选JSON路径> [--seed 42] [--hours 72]'); process.exitCode = 2; return; }
  const batch = JSON.parse(fs.readFileSync(path.resolve(a.file), 'utf8'));
  const without = await runOnce(false, batch, a.seed, a.hours);
  const withC = await runOnce(true, batch, a.seed, a.hours);
  const report = {
    note: '主站引擎内存副本对照（rulePolicy，不调模型）；候选 effects 只加在内存里，不改 sim/effects.js、不写存档。数字均为模拟。',
    seed: a.seed, hours: a.hours,
    injected: withC.added,
    without: { summary: without.summary, crafted: without.crafted, results: without.results },
    with_candidate: { summary: withC.summary, crafted: withC.crafted, results: withC.results },
    delta: compare(without, withC),
    exploitable: looksExploitable(without, withC)
  };
  console.log(JSON.stringify(report, null, 2));
  if (report.exploitable.length) {
    console.error('\n疑似可刷产出：' + report.exploitable.join('；'));
    process.exitCode = 1;
  }
}

if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 2; });
module.exports = { inject, runOnce, compare, looksExploitable };
