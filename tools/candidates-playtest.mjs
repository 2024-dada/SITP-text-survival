/* 候选物品在主站引擎副本里的固定种子对照试玩（不调模型、不花钱）。
   运行：node tools/candidates-playtest.mjs [--json]
   做两件事：
   A. 规则策略 rulePolicy 固定种子（7/11/23，48 小时，3 人）注入候选前后对比——rulePolicy 不调用自由行动，
      预期逐字节一致，证明新物品不干扰主站固定规则。
   B. 用脚本策略把每条候选基按“裁判已判定为这条基”的方式送进主站引擎副本，在满足条件的位置和材料下
      各跑若干固定种子，统计成功率、失败原因，并检查 make 基重复做会不会白刷产出。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const load = require(path.join(ROOT, 'tools', 'sim-load.cjs'));
const SHARED = path.join(ROOT, 'crafting', 'shared');
const CAND_DIR = path.join(SHARED, 'candidates');
const REC_DIR = path.join(SHARED, 'records');
fs.mkdirSync(REC_DIR, { recursive: true });

const files = fs.readdirSync(CAND_DIR).filter(f => f.endsWith('.json')).sort();
const entries = [];
for (const f of files) {
  const b = JSON.parse(fs.readFileSync(path.join(CAND_DIR, f), 'utf8'));
  for (const e of (b.entries || [])) entries.push({ ...e, _file: f });
}

function inject(G) {
  const EF = G.SimEffects;
  for (const e of entries) {
    if (e.item) for (const [k, d] of Object.entries(e.item)) EF.ITEMS[k] = { kind: d.kind, unit: d.unit, ...(d.L != null ? { L: d.L } : {}), ...(d.kcal != null ? { kcal: d.kcal } : {}), ...(d.warm != null ? { warm: d.warm } : {}), ...(d.kg != null ? { kg: d.kg } : {}), note: d.note || '' };
    if (e.struct && typeof e.struct === 'object') for (const [k, s] of Object.entries(e.struct)) EF.STRUCTS[k] = { ...s };
  }
  for (const e of entries) {
    const b = JSON.parse(JSON.stringify(e));
    delete b._file; delete b.item; delete b.status; delete b.vs;
    if (b.struct && typeof b.struct === 'object') b.struct = Object.keys(b.struct)[0];
    b.in = b.in || {}; b.out = b.out || {}; b.tools = b.tools || []; b.needs = b.needs || [];
    EF.BASES.push(b); EF.BY_ID[b.id] = b;
  }
  EF.count = EF.BASES.length;
  return G;
}

/* ---------- A. rulePolicy 固定种子对照 ---------- */
async function runRule(seed, hours, withCand) {
  const G = load(); if (withCand) inject(G);
  const E = G.SimEngine, P = G.SimPolicies;
  const w = E.create({ seed, survivors: [{ name: '甲', strategy: 'forager' }, { name: '乙', strategy: 'builder' }, { name: '丙', strategy: 'cooperative' }] });
  await E.runUntil(w, P.rulePolicy(w), hours);
  return { G, w, strip: JSON.stringify(JSON.parse(E.serialize(w))) };
}

/* ---------- B. 候选基脚本试玩 ---------- */
const rawKeys = G0 => G0.SimRules.ITEMS;
const rawName2Key = G0 => Object.fromEntries(Object.entries(G0.SimRules.ITEMS).map(([k, v]) => [v.name, k]));

function sitePos(G, id) { const s = G.ISLAND_DATA.sites.find(x => x.id === id); return [s.east_m, s.north_m]; }
let _sitePoolMap = null, _sitePoolG = null;
function siteWithPool(G, rid) {
  if (_sitePoolG !== G) {
    _sitePoolG = G; _sitePoolMap = {};
    const w0 = G.SimEngine.create({ seed: 1, survivors: [{ name: 'x' }] });
    for (const st of w0.island.sites) for (const p of (st.pools || [])) if (!_sitePoolMap[p.resource]) _sitePoolMap[p.resource] = st.id;
  }
  const id = _sitePoolMap[rid] || '14';
  const d = G.ISLAND_DATA.sites.find(x => x.id === id);
  return [d.east_m, d.north_m];
}

function posFor(G, base, EF) {
  const needs = base.needs || [];
  const sname = typeof base.struct === 'string' ? base.struct : (base.struct ? Object.keys(base.struct)[0] : null);
  const S = sname ? EF.STRUCTS[sname] : null;
  if (base.op === 'build' && S && S.effect === 'trap') return siteWithPool(G, S.rid);
  if ((base.op === 'gather' || base.op === 'hunt') && base.rid) return siteWithPool(G, base.rid);
  if (base.op === 'use' && base.kind === 'fill') return sitePos(G, '08');
  if (needs.includes('shore')) return sitePos(G, '14');
  if (needs.includes('woods')) return sitePos(G, '06');
  if (needs.includes('camp')) return sitePos(G, '01');
  return sitePos(G, '01');
}

function setup(G, base, seed) {
  const E = G.SimEngine, R = G.SimRules, EF = G.SimEffects;
  const world = E.create({ seed, survivors: [{ name: '测试', ai: false }] });
  const s = world.survivors[0];
  const pos = posFor(G, base, EF);
  s.pos = pos; s.start = pos;
  s.inventory = { ...(s.inventory || {}) }; s.crafted = { ...(s.crafted || {}) };
  for (const [k, q] of Object.entries(base.in || {})) {
    if (R.ITEMS[k]) s.inventory[k] = (s.inventory[k] || 0) + q + 0.5;
    else s.crafted[k] = (s.crafted[k] || 0) + q + 1;
  }
  for (const t of (base.tools || [])) {
    if (R.ITEMS[t]) s.inventory[t] = (s.inventory[t] || 0) + 1;
    else s.crafted[t] = (s.crafted[t] || 0) + 1;
  }
  if (base.op === 'eat') {
    const nm = rawName2Key(G)[base.food];
    if (nm) s.inventory[nm] = (s.inventory[nm] || 0) + 1; else s.crafted[base.food] = (s.crafted[base.food] || 0) + 1;
  }
  if (!world.structures) world.structures = [];
  if (base.op === 'use' && base.kind === 'fill' && world.island.water) world.island.water.W01 = Math.max(world.island.water.W01 || 0, 5);
  const needs = base.needs || [];
  if (needs.includes('fire')) world.structures.push({ id: 'st_fire', name: '火堆', pos, effect: 'fire', fuel: 8, fuel_max: 8 });
  if (needs.includes('hearth')) world.structures.push({ id: 'st_hearth', name: '火塘', pos, effect: 'hearth' });
  if (needs.includes('rack:dry')) world.structures.push({ id: 'st_rackd', name: '晾晒架', pos, rack: 'dry' });
  if (needs.includes('rack:smoke')) world.structures.push({ id: 'st_racks', name: '熏架', pos, rack: 'smoke' });
  return { world, s, pos };
}

function snap(s) {
  return { inv: JSON.stringify(s.inventory), cr: JSON.stringify(s.crafted || {}), water_L: s.water_L || 0, wet: s.body.wetness, wood_wet: s.wood_wet || 0, structs: JSON.stringify((s._w || {}).structures || []), kcal: s.stats.eaten_kcal, drunk: s.stats.drunk_L, harvested: JSON.stringify(s.stats.harvested) };
}

async function tryBase(G, base, seed) {
  const E = G.SimEngine, F = G.SimReferee;
  const { world, s } = setup(G, base, seed);
  const intent = '测试' + base.id;
  const ruling = F.normalize({ feasible: true, verb: base.name, bases: [{ id: base.id, times: 1 }], success_text: '测试成功', fail_text: '测试失败' }, intent, {});
  const pol = () => ({ action: { type: 'improvise', intent }, meta: { ruling } });
  const before = { inv: { ...s.inventory }, cr: { ...(s.crafted || {}) }, structs: (world.structures || []).length, kcal: s.stats.eaten_kcal, drunk: s.stats.drunk_L, harvested: { ...s.stats.harvested }, failed: s.stats.failed, water_L: s.water_L || 0, wet: s.body.wetness, wood_wet: s.wood_wet || 0, fuel: ((world.structures || []).find(x => x.effect === 'fire') || {}).fuel || 0 };
  const startH = world.island.hour;
  await E.step(world, pol);
  const endH = Math.min(24, startH + (base.hours || 0.25) * 1.2 + 0.3);
  if (world.island.hour < endH) await E.runUntil(world, () => ({ action: { type: 'wait' } }), endH);
  const logs = world.log.filter(l => l.sid === s.id && l.hour > startH + 1e-9);
  const failLog = logs.find(l => /失败/.test(l.text));
  const last = logs[logs.length - 1];
  if (failLog) {
    const reason = failLog.text.replace(/^.*?失败：/, '').replace(/。$/, '');
    const roll = /测试失败/.test(reason) || /没做成/.test(reason);
    return { ok: false, kind: roll ? 'roll' : 'precheck', reason };
  }
  // success: check output deltas
  const problems = [];
  if (base.op === 'make') {
    for (const [k, q] of Object.entries(base.out || {})) {
      const isRaw = !!G.SimRules.ITEMS[k];
      const got = isRaw ? (s.inventory[k] || 0) - (before.inv[k] || 0) : (s.crafted[k] || 0) - (before.cr[k] || 0);
      if (got < q * 0.85 - 1e-9) problems.push(`${k} 预期 +${q} 实际 +${got.toFixed(3)}`);
    }
  }
  if (base.op === 'build') { if ((world.structures || []).length <= before.structs) problems.push('设施数量没有增加'); }
  if (base.op === 'gather' || base.op === 'hunt') {
    const rid = base.rid || (EF0(G, base) || {}).rid;
    if (rid && !((s.stats.harvested[rid] || 0) > (before.harvested[rid] || 0))) problems.push(`采集账 ${rid} 没有增加`);
  }
  if (base.op === 'eat') { if (!(s.stats.eaten_kcal > before.kcal)) problems.push('热量没有增加'); }
  if (base.op === 'water') { if (!(s.stats.drunk_L > before.drunk + 1e-9)) problems.push('喝水量没有增加'); }
  return { ok: true, problems, log: last ? last.text : '' };
}
function EF0(G, base) { return base.struct ? G.SimEffects.STRUCTS[base.struct] : null; }

async function main() {
  const G = inject(load());
  const EF = G.SimEffects;
  const report = { date: '2026-12-21', rule: G.SimRules.version, items: Object.keys(EF.ITEMS).length, bases: EF.BASES.length, ruleCompare: [], smoke: [], anomalies: [] };

  // A. rulePolicy
  for (const seed of [7, 11]) {
    const a = await runRule(seed, 48, false), b = await runRule(seed, 48, true);
    const same = a.strip === b.strip;
    const sum = w => w.survivors.map(s => `${s.name}:${s.body.alive ? '活' : '死'}@${s.body.alive ? 48 : s.body.death_hour.toFixed(1)}h/采${Object.values(s.stats.harvested).reduce((x, y) => x + y, 0).toFixed(1)}`).join(' ');
    report.ruleCompare.push({ seed, same, baseline: sum(a.w), injected: sum(b.w) });
    console.log(`A rulePolicy seed=${seed}: ${same ? '注入前后逐字节一致' : '有差异'} | ${sum(a.w)}`);
  }

  // B. smoke each base
  let totalOk = 0, totalRoll = 0, totalPre = 0;
  let _bi=0;
  for (const base of entries) {
    const seeds = (base.needs || []).some(n => n === 'rain' || n === 'dawn') ? Array.from({ length: 24 }, (_, i) => i + 1) : [1, 2, 3, 4, 5, 6];
    let ok = 0, roll = 0, pre = 0; const reasons = {}; const problems = [];
    for (const seed of seeds) {
      const r = await tryBase(G, base, seed);
      if (r.ok) { ok++; if (r.problems && r.problems.length) problems.push(...r.problems); }
      else if (r.kind === 'roll') roll++;
      else { pre++; const k = r.reason.split('：').slice(1).join('：') || r.reason; reasons[k] = (reasons[k] || 0) + 1; }
    }
    totalOk += ok; totalRoll += roll; totalPre += pre;
    const attempts = seeds.length;
    const declared = base.success;
    const row = { id: base.id, op: base.op, name: base.name, declared, attempts, ok, roll, pre, preRate: +(pre / attempts).toFixed(2), successRate: +(ok / Math.max(1, ok + roll)).toFixed(2), reasons, problems: [...new Set(problems)] };
    report.smoke.push(row);
    if (ok + roll >= 5 && Math.abs(row.successRate - declared) > 0.3) report.anomalies.push(`${base.id} ${base.name}：声明成功率 ${declared}，实测 ${row.successRate}（${ok}/${ok + roll}）`);
    if (problems.length) report.anomalies.push(`${base.id} ${base.name}：成功但产出核对异常 ${[...new Set(problems)].join('；')}`);
  }
  const blocked = report.smoke.filter(r => r.ok === 0 && r.roll === 0);
  console.log(`\nB 候选基脚本试玩：${entries.length} 条基，成功 ${totalOk} 次、掷骰失败 ${totalRoll} 次、条件不满足 ${totalPre} 次`);
  console.log(`  未能触发的基（全被条件挡住）：${blocked.length} 条 ${blocked.slice(0, 30).map(r => r.id + '(' + Object.keys(r.reasons)[0] + ')').join('、')}`);
  console.log(`  成功率偏离声明 >0.3 或产出异常：${report.anomalies.length} 条`);
  for (const a of report.anomalies.slice(0, 40)) console.log('   - ' + a);

  // C. 重复做 make 基（白刷检查）：给刚够一份的原料，成功一次后再做一次，不应再产出
  let exploitChecked = 0, exploitHits = [];
  for (const base of entries.filter(e => e.op === 'make')) {
    const seeds = [1, 2, 3, 4, 5, 6];
    let firstOk = false;
    const { world, s } = setup(G, base, 1);
    // 只给刚够一份的原料
    s.inventory = {}; s.crafted = {};
    const R = G.SimRules;
    for (const [k, q] of Object.entries(base.in || {})) { if (R.ITEMS[k]) s.inventory[k] = q; else s.crafted[k] = q; }
    for (const t of (base.tools || [])) { if (R.ITEMS[t]) s.inventory[t] = 1; else s.crafted[t] = 1; }
    const F = G.SimReferee;
    const intent = '刷' + base.id;
    const ruling = F.normalize({ feasible: true, verb: base.name, bases: [{ id: base.id, times: 1 }], success_text: '成', fail_text: '败' }, intent, {});
    const pol = () => ({ action: { type: 'improvise', intent }, meta: { ruling } });
    // 第一次：尝试若干 seed 直到成功或条件失败
    let first = null;
    for (const seed of seeds) {
      const w2 = G.SimEngine.create({ seed, survivors: [{ name: '测试', ai: false }] });
      const s2 = w2.survivors[0]; const pos = posFor(G, base, G.SimEffects); s2.pos = pos; s2.start = pos;
      s2.inventory = { ...s.inventory }; s2.crafted = { ...s.crafted };
      if (!w2.structures) w2.structures = [];
      const needs = base.needs || [];
      if (needs.includes('fire')) w2.structures.push({ id: 'st_fire', name: '火堆', pos, effect: 'fire', fuel: 8, fuel_max: 8 });
      if (needs.includes('hearth')) w2.structures.push({ id: 'st_hearth', name: '火塘', pos, effect: 'hearth' });
      if (needs.includes('rack:dry')) w2.structures.push({ id: 'st_rackd', name: '晾晒架', pos, rack: 'dry' });
      if (needs.includes('rack:smoke')) w2.structures.push({ id: 'st_racks', name: '熏架', pos, rack: 'smoke' });
      const startH = w2.island.hour;
      await G.SimEngine.step(w2, pol);
      if (w2.island.hour < startH + (base.hours || 0.25) * 1.25 + 0.5) await G.SimEngine.runUntil(w2, () => ({ action: { type: 'wait' } }), startH + (base.hours || 0.25) * 1.25 + 0.5);
      const fail = w2.log.find(l => l.sid === s2.id && l.hour > startH && /失败/.test(l.text));
      if (!fail) { first = { world: w2, s: s2 }; break; }
    }
    if (!first) continue;
    exploitChecked++;
    const outBefore = JSON.stringify(first.s.crafted);
    const startH = first.world.island.hour;
    await G.SimEngine.step(first.world, pol);
    if (first.world.island.hour < startH + (base.hours || 0.25) * 1.25 + 3) await G.SimEngine.runUntil(first.world, () => ({ action: { type: 'wait' } }), startH + (base.hours || 0.25) * 1.25 + 3);
    const logs2 = first.world.log.filter(l => l.sid === first.s.id && l.hour > startH);
    const fail2 = logs2.find(l => /失败/.test(l.text));
    const gathered = logs2.some(l => /徒手|采到|先在脚边捡起/.test(l.text));
    if (!fail2) {
      const outAfter = JSON.stringify(first.s.crafted);
      if (outAfter !== outBefore && !gathered) exploitHits.push(`${base.id} ${base.name}：原料刚够一份，做完还能再做一次且产出增加`);
      else if (outAfter !== outBefore && gathered) report.autoGather = (report.autoGather || 0) + 1;
    }
  }
  console.log(`\nC 白刷检查：检查 ${exploitChecked} 条 make 基，白刷 ${exploitHits.length} 条；另有 ${report.autoGather || 0} 条靠主站自动先采集原料再做（花时间采，不算白刷）`);
  for (const h of exploitHits) console.log('   - ' + h);
  report.exploit = { checked: exploitChecked, hits: exploitHits };

  fs.writeFileSync(path.join(REC_DIR, 'playtest-result.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('\n结果已写入 crafting/shared/records/playtest-result.json');
}
main().catch(e => { console.error(e); process.exit(1); });
