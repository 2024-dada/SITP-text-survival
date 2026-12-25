/* AI 裁判 referee-v1 的离线检查：不联网、不花钱（用假的模型回复）。
   node tools/referee-check.js            跑检查
   node tools/referee-check.js --demo     另外打印几条样例裁决经过硬上限后的结果 */
'use strict';
const load = require('./sim-load.cjs');
const G = load(), E = G.SimEngine, P = G.SimPolicies, F = G.SimReferee, R = G.SimRules, D = G.IslandModel.D;
let pass = 0, fail = 0; const failures = [];
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; failures.push(m); console.log('  FAIL ' + m); } };
const section = t => console.log('\n## ' + t);

/* 假裁判：按意图里的关键词给出“AI 会给的原始 JSON”（故意有几条越界，看硬上限能不能截住）。 */
const RAW = {
  '在树根旁拿起老椰用石块打开取水肉': { feasible: true, reason: '石块砸开椰壳', verb: '砸开椰果', hours: 0.25, met: 2, tools: ['石块'], consumes: { 椰果: 1 }, makes: { name: '椰肉', count: 1, kg: 0.3 }, success: 0.9 },
  '用纤维和枯木编一个鱼笼': { feasible: true, reason: '纤维搓绳把细枝绑成漏斗笼', verb: '编鱼笼', hours: 2, met: 2, where: 'any', consumes: { 草叶纤维: 1, 枯木: 1 }, makes: { name: '鱼笼', count: 1, kg: 1.5 }, success: 0.7, injury_risk: 0.02, success_text: '编好了一个鱼笼' },
  '用枯木和纤维做一根长竿': { feasible: true, reason: '绑接两根枯枝', verb: '做长竿', hours: 0.5, met: 2, consumes: { 枯木: 1, 草叶纤维: 0.2 }, makes: { name: '长竿', count: 1, kg: 1 }, success: 0.95 },
  '用长竿打树上的椰果': { feasible: true, reason: '长竿能够到低处的果', verb: '竿打椰果', hours: 0.5, met: 3.5, tools: ['长竿'], harvest: { target: '椰果', qty: 5 }, success: 0.99, injury_risk: 0.05 },
  '用枯木和纤维搭一个挡雨的棚子': { feasible: true, reason: '斜顶棚', verb: '搭棚子', hours: 12, met: 3, consumes: { 枯木: 4, 草叶纤维: 1 }, makes: { name: '棚子', count: 1, kg: 50, shelter: true, placed: true }, success: 0.8 },
  '做一个太阳能蒸馏器': { feasible: false, reason: '没有塑料布和容器，做不了太阳能蒸馏器' },
  '用铁刀砍树': { feasible: true, verb: '砍树', hours: 1, tools: ['铁刀'], success: 0.9 },
  '在海边煮海水接很多淡水': { feasible: true, verb: '煮海水', hours: 1, where: 'any', consumes: { 枯木: 1 }, water: { source: 'sea', L: 3 }, success: 0.9 },
  '凭空变出一把石斧': { feasible: true, verb: '做石斧', hours: 1, makes: { name: '石斧', count: 1, kg: 2 }, success: 0.9 },
  '徒手在礁岸摸很多贝': { feasible: true, verb: '摸贝', hours: 0.5, where: 'shore', harvest: { target: '贝类', qty: 10 }, success: 0.99 }
};
function fakeRefereeReply(intent) { return RAW[intent] || { feasible: false, reason: '样例里没有' }; }

section('硬上限（normalize）');
{
  const n = i => F.normalize(RAW[i], i, {});
  const trap = n('用纤维和枯木编一个鱼笼');
  ok(trap.feasible && trap.makes.name === '鱼笼' && trap.consumes.fiber === 1 && trap.consumes.wood === 1 && trap.makes.kg === 1.5, '正常的做法原样通过：鱼笼用纤维1kg+枯木1kg，重1.5kg');
  {
    const legacy = F.normalize({ feasible: true, verb: '做碗', hours: 0.5, consumes: { 椰果: 1 }, makes: { name: '椰壳碗', count: 2 }, success: 0.9 }, '把椰果劈开做两个碗', {});
    ok(legacy.bases && legacy.bases.length === 1 && G.SimEffects.BY_ID[legacy.bases[0].id].out.椰壳碗, '12-17：旧格式“做椰壳碗”改按劈椰壳的基结算（有肉有水、会扣椰果）');
    const rc = F.normalize({ feasible: true, verb: '做集雨器', hours: 1, consumes: { 椰果: 2 }, makes: { name: '椰壳集雨器' }, water: { source: 'rain', L: 1 }, success: 0.9 }, '用椰壳做集雨器', {});
    ok(rc.bases && rc.bases[0].id === 'S18', '12-17：旧格式“椰壳集雨器”改按椰壳接雨的基（S18），建好后真的会接雨');
    const rs = F.normalize({ feasible: false, reason: '不是表里的动作。' }, 'x', {});
    ok(!/表里/.test(rs.reason) && !/。$/.test(rs.reason), '12-17：裁判理由里不再出现“表里”这种内部说法，句末不留句号（免得“。。”）：' + rs.reason);
  }
  const shed = n('用枯木和纤维搭一个挡雨的棚子');
  ok(shed.hours === 8 && shed.makes.kg === 5 && shed.makes.shelter && shed.clamped.length >= 2, '棚子：耗时 12h 截到 8h，50kg 截到用掉的材料 5kg，仍能遮雨');
  ok(!n('做一个太阳能蒸馏器').feasible, '裁判说做不到的（没有塑料布）就是做不到');
  ok(!n('用铁刀砍树').feasible && /铁刀/.test(n('用铁刀砍树').reason), '用到岛上没有的东西（铁刀）→ 程序判不可行，就算裁判说可行');
  const sea = n('在海边煮海水接很多淡水');
  ok(sea.where === 'shore' && sea.water.L === 0.25, '海水变淡水：地点改成海边，3 L 截到 0.25 L（烧 1 kg 枯木最多 0.25 L）');
  ok(!n('凭空变出一把石斧').feasible, '没用掉任何材料不能凭空做出东西');
  const pole = n('用长竿打树上的椰果');
  ok(pole.harvest.qty === 2 && pole.success === 0.95, '带工具采椰果：产量 5 截到 2（固定采集的 2 倍），成功率 0.99 截到 0.95');
  const shell = n('徒手在礁岸摸很多贝');
  ok(shell.harvest.qty === 2 && shell.success === 0.75, '不带工具：产量、成功率都不能超过固定“采集贝类”（2 个、0.75）');
  ok(F.keyOf('用纤维和枯木，编一个鱼笼。') === F.keyOf('用纤维和枯木编一个鱼笼'), '缓存键去掉空格标点：同一句话换了标点还是同一个裁决');
}

section('提示词');
{
  const w = E.create({ seed: 3, survivors: [{ name: '甲', ai: true }] });
  const p = E.perceive(w, w.survivors[0]);
  const off = P.buildMessages(w.survivors[0], p, {})[0].content, on = P.buildMessages(w.survivors[0], p, { improvise: true })[0].content;
  ok(off === off.replace(/improvise/g, '') && off.includes(P.ACTION_GUIDE), '不打开自由行动时提示词与 2.2 一字不差（没有 improvise）');
  ok(on.includes('"type":"improvise"') && on.length > off.length, '打开后动作清单多一条 improvise');
  const pr = F.refereePrompt({ 鱼笼: { kg: 1.5 } });
  ok(/没有：金属、塑料/.test(pr) && /鱼笼/.test(pr) && /校准样例/.test(pr), '裁判提示词含岛上没有的东西、已做出的东西和固定动作校准样例');
}

/* 假模型：求生者按剧本出动作；裁判按 RAW 回答。统计裁判被请求的次数。 */
function fakeWorld(script, seed = 5) {
  let refCalls = 0, agentCalls = 0;
  const fetchImpl = async (url, opt) => {
    const body = JSON.parse(opt.body), sys = body.messages[0].content;
    let content;
    if (/裁判/.test(sys.slice(0, 20))) { refCalls++; content = JSON.stringify(fakeRefereeReply(body.messages[1].content.replace('求生者想做：', ''))); }
    else { const a = script[Math.min(agentCalls, script.length - 1)]; agentCalls++; content = JSON.stringify({ 想法: '试试', 记下: '', action: a }); }
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
  };
  const w = E.create({ seed, survivors: [{ name: '甲', ai: true }], maxHours: 200 });
  const pol = P.llmPolicy({ endpoint: 'https://example.invalid/v1/chat/completions', apiKey: 'x', model: 'fake', fetchImpl, improvise: true });
  return { w, pol, refCalls: () => refCalls };
}
async function runActs(w, pol, n) { for (let i = 0; i < n && !w.finished; i++) { const s = w.survivors[0], d0 = s.decisions; while (!w.finished && s.decisions === d0) await E.step(w, pol); while (!w.finished && s.busy_until > w.island.hour + 1e-9) await E.step(w, pol); } }

(async () => {
  section('接进引擎：做工具、用工具、搭棚子、缓存');
  {
    const trap = { type: 'improvise', intent: '用纤维和枯木编一个鱼笼' };
    const { w, pol, refCalls } = fakeWorld([trap, trap, { type: 'improvise', intent: '用枯木和纤维搭一个挡雨的棚子' }, { type: 'build_shelter' }]);
    const s = w.survivors[0];
    s.inventory = { wood: 8, fiber: 4 };
    await runActs(w, pol, 1);
    const d0 = w.decisions[0];
    ok(d0.action.type === 'improvise' && d0.ruling && d0.ruling.verb === '编鱼笼', '决策记录里存着这次的裁决');
    const made1 = (s.crafted && s.crafted.鱼笼) || 0;
    ok(made1 === 1 ? s.inventory.wood === 7 && s.inventory.fiber === 3 : s.inventory.wood === 8, `编鱼笼按种子${made1 ? '成功：做出鱼笼、扣掉材料' : '失败：材料没扣'}`);
    await runActs(w, pol, 1);
    ok(refCalls() === 1, '同一句做法第二次直接用缓存，不再请裁判（共请求 1 次）');
    ok(/鱼笼/.test(E.perceive(w, s).text) || !s.crafted, '做出的鱼笼出现在【随身物品】里');
    await runActs(w, pol, 1);
    const shed = (w.structures || []).find(x => x.name === '棚子');
    const last = w.log.filter(e => e.sid === s.id).slice(-1)[0].text;
    ok(shed ? shed.shelter && /棚子/.test(E.perceive(w, s).text) : /失败/.test(last), shed ? '棚子搭在原地、能遮雨，脚边看得到' : '棚子这次按种子没搭成（记为失败）');
    await runActs(w, pol, 1);
    const d3 = w.decisions[w.decisions.length - 1];
    ok(d3.action.type === 'improvise' && d3.action.intent, '模型编出清单外的动作类型（build_shelter）时，自动当成一句自由行动交给裁判');
    ok(w.rules_tag === P.REFEREE_TAG, '打开自由行动的局标成 ' + P.REFEREE_TAG + '（不能与 2.2 混训）');

    section('回放：同一种子 + 同样决策 + 记下的裁决 → 同样结果（不请裁判）');
    const r = E.create({ seed: 5, survivors: [{ name: '甲', ai: true }], maxHours: 200 });
    r.survivors[0].inventory = { wood: 8, fiber: 4 };
    await E.runUntil(r, P.replayPolicy(w.decisions), w.island.hour);
    ok(JSON.stringify(r.survivors[0].inventory) === JSON.stringify(s.inventory) && JSON.stringify(r.survivors[0].crafted || {}) === JSON.stringify(s.crafted || {}) && JSON.stringify(r.structures || []) === JSON.stringify(w.structures || []), '回放后背包、做出的东西、搭的棚子完全一致');
    ok(Math.abs(r.survivors[0].body.water_deficit_L - s.body.water_deficit_L) < 1e-9, '回放后身体状态一致');
    const json = E.serialize(w), back = E.restore(json);
    ok(back.referee && Object.keys(back.referee.cache).length >= 2, '存档里带着裁决缓存，读档后同样的做法还是同样的裁决');
  }

  section('结算时检查条件');
  {
    const { w, pol } = fakeWorld([{ type: 'improvise', intent: '用长竿打树上的椰果' }]);
    const s = w.survivors[0]; s.inventory = {};
    await runActs(w, pol, 1);
    ok(/身上没有长竿/.test(w.log.filter(e => e.sid === s.id).slice(-1)[0].text), '没有工具时失败：身上没有长竿');
    ok(/还没人做出来过，得先想办法做出来/.test(w.log.filter(e => e.sid === s.id).slice(-1)[0].text), '缺的东西还没人做出来过时，提示要先做出来（v7.9.2）');
    const { w: w2, pol: p2 } = fakeWorld([{ type: 'improvise', intent: '用枯木和纤维做一根长竿' }]);
    w2.survivors[0].inventory = {};
    await runActs(w2, p2, 1);
    ok(/材料不够/.test(w2.log.filter(e => e.sid === 'S1').slice(-1)[0].text), '没有材料时失败：材料不够');
    // 找一个有椰果的地点，带着长竿去打
    const coSite = D.sites.find(x => w.island.sites.find(y => y.id === x.id).pools.some(a => a.resource === 'R03' && a.amount > 2));
    s.pos = [coSite.east_m, coSite.north_m]; s.crafted = { 长竿: 1 };
    const before = w.island.sites.find(y => y.id === coSite.id).pools.find(a => a.resource === 'R03').amount;
    let got = 0;
    for (let i = 0; i < 6; i++) { await runActs(w, pol, 1); got = s.inventory.coconut || 0; }
    const after = w.island.sites.find(y => y.id === coSite.id).pools.find(a => a.resource === 'R03').amount;
    ok(got > 0 && Math.abs((before - after) - got) < 1e-9, `带长竿打椰果：采到 ${got} 个，地点库存正好少了这么多（不会凭空多出来）`);
    ok(s.crafted.长竿 === 1, '工具用了不消耗');
    ok(!w2.referee || !Object.values(w2.referee.cache).some(x => x.makes && x.makes.name === '长竿' && x.makes.kg > 1.2), '长竿重量不超过用掉的材料（1.2 kg）');
  }

  section('referee-v2 基本效果库：火堆、烤/晒、鱼笼、添柴、收取、做法库');
  {
    const N = (raw, i) => F.normalize(raw, i, {});
    const fire = N({ feasible: true, verb: '生火', hours: 0.5, met: 2.5, consumes: { 枯木: 0.2, 草叶纤维: 0.1 }, makes: { name: '火堆', effect: 'fire', kg: 0.3 }, success: 0.9 }, '生一堆火');
    ok(fire.feasible && fire.makes.effect === 'fire' && fire.makes.placed && fire.consumes.wood === F.HARD.fire_min_wood_kg.value && fire.success === F.HARD.fire_success_max.value && fire.needs_dry, '生火：柴补到至少 0.5 kg、成功率截到 0.6、要不下雨、火堆固定在原地');
    const trapR = N({ feasible: true, verb: '放鱼笼', hours: 1, where: 'any', consumes: { 草叶纤维: 1, 枯木: 1 }, makes: { name: '鱼笼', effect: 'trap', catches: '贝类', kg: 1.5 }, success: 0.9 }, '编鱼笼放进礁岸抓贝');
    ok(trapR.feasible && trapR.makes.effect === 'trap' && trapR.makes.catches === 'R06' && trapR.where === 'shore', '鱼笼：地点改成海边、只抓礁岸的贝类');
    ok(!N({ feasible: true, consumes: { 枯木: 2 }, makes: { name: '套索', effect: 'trap', catches: '山羊', kg: 1 }, success: 0.5 }, '套山羊').feasible, '陷阱抓山羊：没有数量资料，不开放');
    const roast = N({ feasible: true, verb: '烤鱼', hours: 1, transform: { from: '生鱼', to: '烤鱼', amount: 5, by: 'fire' }, success: 0.9 }, '把鱼烤熟');
    ok(roast.transform && roast.transform.amount === F.HARD.cook_kg_per_h.value && roast.transform.from === 'raw_fish', '烤鱼：一次 5 kg 截到每小时 1 kg');
    const dry = N({ feasible: true, verb: '晒鱼干', hours: 1, transform: { from: '生鱼', to: '鱼干', amount: 0.5, by: 'sun' }, success: 0.9 }, '晒鱼干');
    ok(dry.hours === F.HARD.sun_dry_min_h.value && dry.needs_daylight && dry.needs_dry, '晒鱼干：至少晒 6 小时，要白天、不下雨');
    ok(!N({ feasible: true, transform: { from: '椰果', to: '烤椰', amount: 1 }, success: 0.9 }, '烤椰子').feasible, '只能烤/晒鱼贝蟹，别的东西不认');
    ok(JSON.stringify({ ...F.normalize(trapR, '编鱼笼放进礁岸抓贝', {}), clamped: 0 }) === JSON.stringify({ ...trapR, clamped: 0 }),'裁决再过一遍硬上限结果不变（回放、读档时一致）');

    // 火堆随时间烧、取暖、熄灭
    const w = E.create({ seed: 4, survivors: [{ name: '甲' }] }), s = w.survivors[0];
    w.structures = [{ id: 'st1', name: '火堆', pos: s.pos.slice(), shelter: false, by: s.id, hour: 0, effect: 'fire', fuel: 1 }];
    ok(/火堆.*正在烧/.test(E.perceive(w, s).text) && F.warmth(w, s.pos) === F.HARD.fire_warm_c.value, '火堆在脚边：感知里写着正在烧、还能烧多久；身体感受到的气温 +4 ℃');
    for (let i = 0; i < 16 && w.structures[0].fuel > 0; i++) await E.step(w, () => ({ type: 'wait' }));
    ok(w.structures[0].fuel === 0 && F.warmth(w, s.pos) === 0 && /熄了/.test(E.perceive(w, s).text), '1 kg 柴烧完火就熄了，不再取暖，感知里写着熄了');

    // 鱼笼按真实存量进东西
    const shSite = D.sites.find(x => w.island.sites.find(y => y.id === x.id).pools.some(a => a.resource === 'R06' && a.amount > 10));
    const pool = w.island.sites.find(y => y.id === shSite.id).pools.find(a => a.resource === 'R06'), p0 = pool.amount, l0 = w.island.ledger.harvest.R06 || 0;
    w.structures.push({ id: 'st2', name: '鱼笼', pos: [shSite.east_m, shSite.north_m], shelter: false, by: s.id, hour: w.island.hour, effect: 'trap', rid: 'R06', site: shSite.id, hold: 0 });
    for (let i = 0; i < 4 * 72; i++) await E.step(w, () => ({ type: 'wait' }));
    const tr = w.structures[1], got = tr.hold * R.HARVEST.R06.yield;
    ok(tr.hold > 0 && tr.hold <= F.HARD.trap_hold_max.value, `鱼笼放 72 小时进了 ${tr.hold} 份（最多 ${F.HARD.trap_hold_max.value} 份）`);
    ok(Math.abs((p0 - pool.amount) - got) < 1e-6 || pool.amount > p0 - got, '进笼的贝从这个地点的存量里扣（不会凭空多出来）');
    ok(Math.abs(((w.island.ledger.harvest.R06 || 0) - l0) - got) < 1e-9, '进笼的贝记进岛屿采集账');

    // 收鱼笼、烤、吃（直接调结算，rng 固定为 0 = 一定成功）
    s.pos = tr.pos.slice();
    const env = { fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0 }, atShore: true, inWoods: false, atCamp: false, capacity: 1, rng: () => 0, vary: () => 1, harvestSpot: () => ({ err: 'x' }), siteFor: () => shSite.id };
    const put = (intent, raw) => { F.attach(w, null); w.referee.cache[F.keyOf(intent)] = F.normalize(raw, intent, {}); };
    put('收鱼笼', { feasible: true, verb: '收鱼笼', hours: 0.25, collect: '鱼笼', success: 0.95 });
    const before = s.inventory.shellfish || 0, held = tr.hold;
    let res = F.settle(w, s, { intent: '收鱼笼' }, env); F.apply(w, s, res, G.SimBody, s.pos);
    ok(res.ok && (s.inventory.shellfish || 0) - before === held * R.HARVEST.R06.yield && tr.hold === 0, `收鱼笼：取出 ${held * R.HARVEST.R06.yield} 个贝，笼子空了`);
    put('烤贝', { feasible: true, verb: '烤贝', hours: 0.5, transform: { from: '贝类', to: '烤贝', amount: 4, by: 'fire' }, success: 0.95 });
    res = F.settle(w, s, { intent: '烤贝' }, env);
    ok(!res.ok && /没有正在烧的火/.test(res.reason), '没有火时不能烤');
    w.structures.push({ id: 'st3', name: '火堆', pos: s.pos.slice(), shelter: false, by: s.id, hour: w.island.hour, effect: 'fire', fuel: 2 });
    const sh0 = s.inventory.shellfish;
    res = F.settle(w, s, { intent: '烤贝' }, env); F.apply(w, s, res, G.SimBody, s.pos);
    const baked = s.crafted && s.crafted.烤贝;
    ok(res.ok && baked > 0 && Math.abs(sh0 - (s.inventory.shellfish || 0) - baked) < 1e-9, `有火时烤好 ${baked} 个烤贝，生贝正好少了这么多`);
    ok(/烤贝.*烤熟的，能吃/.test(E.perceive(w, s).text), '烤好的东西出现在随身物品里，写着能吃');
    put('添柴', { feasible: true, verb: '添柴', hours: 0.25, consumes: { 枯木: 3 }, fuel: true, success: 0.95 });
    s.inventory.wood = 3; const f0 = w.structures[2].fuel;
    res = F.settle(w, s, { intent: '添柴' }, env); F.apply(w, s, res, G.SimBody, s.pos);
    ok(res.ok && Math.abs(w.structures[2].fuel - f0 - 3) < 1e-9 && !s.inventory.wood, '往火里添 3 kg 柴，火能多烧 3 小时，身上的柴扣掉');
    const k0 = s.stats.eaten_kcal;
    await E.step(w, () => ({ type: 'eat', item: '烤贝', amount: 2 }));
    while (s.busy_until > w.island.hour + 1e-9) await E.step(w, () => ({ type: 'wait' }));
    ok(s.stats.eaten_kcal > k0 && (s.crafted ? (s.crafted.烤贝 || 0) : 0) === baked - 2, '能吃烤贝（固定动作“吃”），按贝肉算热量，吃掉 2 个');

    // 跨局做法库（浏览器里用 localStorage；这里用假的）
    const mem = {}; G.localStorage = { getItem: k => mem[k] == null ? null : mem[k], setItem: (k, v) => { mem[k] = v; }, removeItem: k => { delete mem[k]; } };
    let calls = 0; const fn = async () => { calls++; return { raw: { feasible: true, verb: '生火', hours: 0.5, consumes: { 枯木: 1 }, makes: { name: '火堆', effect: 'fire', kg: 1 }, success: 0.6 } }; };
    const dayIndex = h => Math.floor(h / 24);
    const a = E.create({ seed: 1, survivors: [{ name: '甲' }] }); F.attach(a, fn);
    const ra = await F.prepare(a, a.survivors[0], { intent: '钻木生一堆火' }, {}, dayIndex);
    const b = E.create({ seed: 2, survivors: [{ name: '乙' }] }); F.attach(b, fn);
    const rb = await F.prepare(b, b.survivors[0], { intent: '钻木，生一堆火' }, {}, dayIndex);
    ok(calls === 1 && rb.from_library && rb.hours === ra.hours && rb.success === ra.success, '做法库：同一句做法第二局直接用库里的结果，不再请裁判，数字完全一样');
    delete G.localStorage;
  }

  section('效果基表（sim/effects.js）：裁判只挑编号，数字来自表');
  {
    const EF = G.SimEffects;
    ok(EF.count >= 100, `基表共 ${EF.count} 个基（组长要求上百个起步）`);
    const bad = EF.BASES.filter(b => Object.keys({ ...b.in, ...(b.out || {}) }).concat(b.tools || []).some(k => !R.ITEMS[k] && !EF.ITEMS[k]) || (b.struct && !EF.STRUCTS[b.struct]) || (b.rid && !R.HARVEST[b.rid] && !EF.ANIMALS[b.rid]));
    ok(!bad.length, '每个基用到的物品、设施、资源都有定义' + (bad.length ? '：' + bad.map(b => b.id).join('、') : ''));
    ok(new Set(EF.BASES.map(b => b.id)).size === EF.count, '基的编号不重复');
    ok(/M01 打制石刀/.test(F.refereePrompt({})) && /"bases"/.test(F.refereePrompt({})), '裁判提示词里列着整张基表和返回格式');
    const n = F.normalize({ feasible: true, verb: '生火烤鱼', hours: 99, success: 1, bases: [{ id: 's01', times: 1 }, { id: 'F01', times: 2 }, { id: 'ZZ9' }] }, '生火烤鱼', {});
    ok(n.feasible && n.bases.length === 2 && n.hours === 1.5 && n.success === 0.54 && n.met === 2.2, '裁判报的 99 小时、成功率 1 都不算：按基表估计 1.5 小时、两步都成 0.6×0.9=0.54、强度按时间加权 2.2');
    ok(n.clamped.some(x => /ZZ9/.test(x)), '不存在的基编号被去掉并记下');
    const many = F.normalize({ feasible: true, bases: ['M01', 'M13', 'M13', 'M09', 'M10', 'M11', 'M05', 'S07'].map(id => ({ id })) }, '一口气做一堆东西', {});
    ok(many.bases.length === 8, '一句话投到 8 个基也全部保留（不再只留前 4 个）');

    // 直接结算（rng=0 一定成功），环境按真实世界给
    const w = E.create({ seed: 6, survivors: [{ name: '甲' }] }), s = w.survivors[0];
    const siteNear = rid => { const x = D.sites.find(st => Math.hypot(st.east_m - s.pos[0], st.north_m - s.pos[1]) <= (st.radius_m || 24) + 5 && w.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === rid)); return x ? x.id : null; };
    const env = (o = {}) => ({ fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: true, inWoods: true, atCamp: false, capacity: 1, rng: () => 0, vary: () => 1,
      harvestSpot: (rid, qty) => { const id = siteNear(rid); return id ? { site: id } : { err: '这附近没有' }; }, siteFor: siteNear,
      poolAt: (site, rid) => w.island.sites.find(y => y.id === site).pools.find(a => a.resource === rid), waterNear: () => ({ key: 'W01', L: w.island.water.W01 }), ...o });
    const run = (intent, bases, o) => { F.attach(w, null); w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, verb: intent.slice(0, 6), bases }, intent, {}); const res = F.settle(w, s, { intent }, env(o)); if (res.ok) { if (res.harvest) { const it = R.RESOURCE_ITEM[res.harvest.rid]; s.inventory[it] = (s.inventory[it] || 0) + res.harvest.qty; } F.apply(w, s, res, G.SimBody, s.pos); } return res; };
    s.inventory = { stone: 3, fiber: 2, wood: 6, raw_fish: 1 }; s.crafted = {};
    let res = run('砸石刀搓绳做长竿', [{ id: 'M01' }, { id: 'M13' }, { id: 'M09' }]);
    ok(res.ok && s.crafted.石刀 === 1 && s.crafted.长竿 === 1 && !s.crafted.纤维绳 && Math.abs(s.inventory.fiber - 1.7) < 1e-9, '一句话连做三件：石刀、纤维绳、长竿；前一步做出的绳子后一步接着用掉');
    res = run('烤鱼', [{ id: 'F01' }]);
    ok(!res.ok && /火/.test(res.reason), '没有火时烤鱼失败：身边要有正在烧的火');
    res = run('生火烤鱼', [{ id: 'S01' }, { id: 'F01', times: 2 }]);
    ok(res.ok && s.crafted.烤鱼 === 1 && !s.inventory.raw_fish && w.structures.some(x => x.effect === 'fire' && x.fuel === 1), '生火（烧 1 kg 柴）再烤 2 份鱼：1 kg 生鱼全变成烤鱼');
    res = run('下雨生火', [{ id: 'S01' }], { weather: { daylight: true, rain: 2, tide: 0 } });
    ok(!res.ok && /下着雨/.test(res.reason), '下雨时钻木生火不行');
    const k0 = s.stats.eaten_kcal;
    await E.step(w, () => ({ type: 'eat', item: '烤鱼', amount: 0.5 })); while (s.busy_until > w.island.hour + 1e-9) await E.step(w, () => ({ type: 'wait' }));
    ok(s.stats.eaten_kcal - k0 > 150 && Math.abs(s.crafted.烤鱼 - 0.5) < 1e-9, `吃 0.5 kg 烤鱼得到约 ${Math.round(s.stats.eaten_kcal - k0)} kcal（按鱼肉算）`);
    // 容器装水、喝水
    s.inventory.coconut = 2;
    res = run('劈椰壳做碗', [{ id: 'M17', times: 2 }]);
    ok(res.ok && s.crafted.椰壳碗 === 4 && Math.abs(s.crafted.椰肉 - 0.6) < 1e-9, '劈 2 个椰果：4 个椰壳碗、0.6 kg 椰肉');
    // 12-17 日记：身上只有嫩椰时按嫩椰的水和肉算，并且嫩椰个数跟着减
    {
      const bowls = s.crafted.椰壳碗, meat = s.crafted.椰肉;
      s.inventory.coconut = 1; s.coconut_young = 1;
      res = run('劈嫩椰做碗', [{ id: 'M17', times: 1 }]);
      ok(res.ok && !s.coconut_young && s.crafted.椰肉 - meat < 0.2 && s.crafted.椰肉 - meat > 0.05 && /椰子水/.test(res.text), '12-17：劈嫩椰按嫩椰算（肉 ' + R.EAT.coconut_young.meat_kg + ' kg、多喝到椰子水），嫩椰个数减为 0：' + res.text.slice(0, 60));
      s.crafted.椰壳碗 = bowls; s.crafted.椰肉 = meat;
    }
    // 12-17 日记：身上有石刀时，要“石块”当工具的步骤不再报缺石块；已有的工具不重做
    {
      const inv0 = { ...s.inventory }, cr0 = { ...s.crafted };
      s.inventory = { wood: 2 }; s.crafted = { 石刀: 1, 纤维绳: 1, 钻火弓: 1 };
      res = run('做钻火弓', [{ id: 'M12' }]);
      ok(res.ok && s.crafted.钻火弓 === 1 && s.crafted.纤维绳 === 1 && /已经有钻火弓/.test(res.text), '12-17：已经有钻火弓时不再重做，材料不扣：' + (res.text || res.reason || '').slice(0, 60));
      s.inventory = inv0; s.crafted = cr0;
    }
    const W0 = w.island.water.W01;
    res = run('装水', [{ id: 'U03' }]);
    ok(res.ok && Math.abs(s.water_L - Math.min(1.2, W0)) < 1e-9 && Math.abs(w.island.water.W01 - (W0 - s.water_L)) < 1e-9, `从岩池装水：4 个碗装满 ${s.water_L.toFixed(2)} 升，岩池正好少了这么多`);
    ok(/随身容器里的水约/.test(E.perceive(w, s).text), '感知里写着随身带了多少水');
    G.SimBody.setWaterDeficit(s.body, 2);
    const d0 = s.body.water_deficit_L, c0 = s.water_L;
    res = run('喝带的水', [{ id: 'U04' }]);
    ok(res.ok && (s.water_L || 0) < c0 && s.body.water_deficit_L < d0, '喝随身带的水：容器里的水少了，缺水也少了' + (res.ok ? '' : '（' + res.reason + '）') + ` ${c0}→${s.water_L} ${d0}→${s.body.water_deficit_L}`);
    // 集雨设施随降雨蓄水
    res = run('摆椰壳接雨', [{ id: 'S18' }]);
    const cat = w.structures.find(x => x.effect === 'catch');
    ok(res.ok && cat && !s.crafted.椰壳碗 && s.water_L <= 1e-9 || (s.water_L || 0) === 0, '椰壳碗摆出去当集雨阵后不在身上了，随身的水也跟着清零（没有容器）');
    F.tick(w, 1, { rainAt: () => 5, tideAt: () => 0, pool: () => null, rng: () => 1, event: () => {}, ledger: () => {} });
    ok(Math.abs(cat.water - 0.3) < 1e-9, '下 1 小时 5 mm 雨：0.06 m² 的集雨阵接到 0.3 L');
    // 猎山羊、下鸟套
    const goat = D.sites.find(st => w.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === 'R04'));
    s.pos = [goat.east_m, goat.north_m]; s.crafted.尖矛 = 1;
    const gp = w.island.sites.find(y => y.id === goat.id).pools.find(a => a.resource === 'R04'), g0 = gp.amount;
    res = run('围猎山羊', [{ id: 'H01' }]);
    ok(res.ok && gp.amount === g0 - 1 && s.crafted.生羊肉 === 4 && s.crafted.羊皮 === 1 && s.crafted.骨头 === 2, '在有山羊的地方拿尖矛、石刀围猎：山羊少 1 只，得到羊肉 4 kg、羊皮 1、骨头 2 kg');
    ok(F.normalize({ feasible: true, bases: [{ id: 'H01' }] }, 'x', {}).success === 0.12, '围猎山羊的成功率按表是 0.12（很难）');
    res = run('磨骨针缝披风', [{ id: 'M27' }, { id: 'M13' }, { id: 'M13' }, { id: 'M29' }]);
    ok(res.ok && s.crafted.羊皮披风 === 1, '磨骨针、搓绳、缝羊皮披风');
    ok(F.warmth(w, s.pos, s, 24) === 2 && F.warmth(w, s.pos, s, 30) === 0, '披着羊皮披风：气温 24 ℃ 时体感 +2 ℃，30 ℃ 时不加（不会热上加热）');
    // 侦察
    const w2 = E.create({ seed: 6, survivors: [{ name: '乙' }] }), s2 = w2.survivors[0];
    F.attach(w2, null); w2.referee.cache[F.keyOf('爬上高处眺望')] = F.normalize({ feasible: true, bases: [{ id: 'X02' }] }, '爬上高处眺望', {});
    while (!w2.island.daylight && !E.perceive(w2, s2).text.includes('白天') && w2.island.hour < 30) { await E.step(w2, () => ({ type: 'wait' })); if (G.IslandModel.weatherAt ? false : true) break; }
    let k0p = s2.memory.places.length, grew = false;
    for (let i = 0; i < 40 && !grew; i++) { await E.step(w2, () => ({ type: 'improvise', intent: '爬上高处眺望' })); while (s2.busy_until > w2.island.hour + 1e-9) await E.step(w2, () => ({ type: 'wait' })); grew = s2.memory.places.length > k0p; }
    ok(grew, `爬上高处眺望：记得的地点从 ${k0p} 个变成 ${s2.memory.places.length} 个（只记有什么资源，不看存量）`);
  }

  section('referee-v3：投到的所有基按顺序逐个结算');
  {
    const w = E.create({ seed: 8, survivors: [{ name: '丙' }] }), s = w.survivors[0];
    let k = 0; const rolls = [];
    const env = (o = {}) => ({ fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: false, inWoods: true, atCamp: false, capacity: 1,
      rng: key => { const r = /^improv:/.test(key) ? (rolls[k++] ?? 0) : 1; return r; }, vary: () => 1, harvestSpot: () => ({ err: 'x' }), siteFor: () => null, ...o });
    const run = (intent, bases, rr, o) => { rolls.length = 0; rolls.push(...rr); k = 0; F.attach(w, null); w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, verb: '做东西', bases }, intent, {}); const res = F.settle(w, s, { intent }, env(o)); F.apply(w, s, res, G.SimBody, s.pos); return res; };
    s.inventory = { stone: 2, fiber: 1, wood: 3 }; s.crafted = {};
    // 第 1 步成，第 2 步掷骰失败：石刀保留，后面的不做，时间只算到失败那一步
    let res = run('打石刀搓绳做长竿', [{ id: 'M01' }, { id: 'M13' }, { id: 'M09' }], [0, 0.99, 0]);
    ok(res.ok && s.crafted.石刀 === 1 && !s.crafted.纤维绳 && !s.crafted.长竿 && Math.abs(s.inventory.fiber - 1) < 1e-9, '第 2 步（搓绳）失败：第 1 步做成的石刀保留，搓绳和做长竿都没做，纤维没扣');
    ok(res.hours === 0.75 && /没做成/.test(res.text), `时间只算到失败那一步：0.5 + 0.25 = ${res.hours} 小时`);
    ok(s.todo && s.todo.bases.map(x => x.id).join() === 'M13,M09' && /没做完的事】搓纤维绳、做长竿/.test(E.perceive(w, s).text), '失败的那一步和后面的记成“没做完的事”，感知里看得到');
    // 接着做
    F.attach(w, null);
    const act = { type: 'improvise', intent: '接着做' };
    const ru = await F.prepare(w, s, act, {}, h => Math.floor(h / 24));
    rolls.length = 0; k = 0; res = F.settle(w, s, act, env()); F.apply(w, s, res, G.SimBody, s.pos);
    ok(ru && res.ok && s.crafted.长竿 === 1 && !s.todo, '说“接着做”：把没做完的搓绳、做长竿做完，“没做完的事”清空');
    ok(!w.referee.cache[F.keyOf('接着做')], '“接着做”不进缓存（每个人没做完的事不一样）');
    // 超过 8 小时：先做 8 小时内的，剩下的留到下次
    s.inventory = { wood: 20, fiber: 4, stone: 0 }; s.crafted = { 纤维绳: 6, 茅草片: 4, 石刀: 1 };
    res = run('盖小屋再搭架子', [{ id: 'S09' }, { id: 'S16' }, { id: 'S17' }, { id: 'S07' }], [0, 0, 0, 0]);
    ok(res.ok && res.hours <= 8 && w.structures.some(x => x.name === '树叶小屋') && s.todo && s.todo.bases.length >= 1, `超过 8 小时的部分不砍掉：这次做了 ${res.hours} 小时，剩下 ${s.todo ? s.todo.bases.length : 0} 个基留到下次`);
    // 强度按时间加权、受伤每步单独算
    ok(res.met < 3.01 && res.met > 2.9, '强度按时间加权（三个基都是 3 MET 左右）');
    // 波动：同一个动作的耗时和产量浮动不超过 ±15%
    const E2 = E.create({ seed: 9, survivors: [{ name: '丁' }] }), s2 = E2.survivors[0];
    const hs = [];
    for (let d = 0; d < 30; d++) { s2.decisions = d; s2.inventory = { stone: 1 }; s2.crafted = {}; F.attach(E2, null); E2.referee.cache[F.keyOf('打石刀')] = F.normalize({ feasible: true, bases: [{ id: 'M04', times: 1 }] }, '打石刀', {});
      s2.inventory = { stone: 2, wood: 1 }; s2.crafted = { 纤维绳: 1, 石刀: 1 };
      const r = F.settle(E2, s2, { intent: '打石刀' }, { ...env(), rng: () => 0, vary: (key, f) => 1 + f * (2 * ((key.length * 7919 + d * 104729) % 1000) / 1000 - 1) }); hs.push(r.hours); }
    ok(Math.min(...hs) >= 1.25 && Math.max(...hs) <= 1.75, `做手斧（1.5 小时）30 次的耗时在 ${Math.min(...hs)}–${Math.max(...hs)} 小时之间（±15% 再取整到 15 分钟）`);
  }

  section('一整句多步：捡石头、砸椰子吃喝、捡椰果抱柴、搭棚（组长 12-17 实跑的例子）');
  {
    const P = G.SimPolicies;
    const sys = P.translatorMessages ? P.translatorMessages('…', '用石块砸开脚边一个嫩椰喝掉椰水吃掉椰肉；再捡三四个嫩椰、抱一捆干枯枝和草叶纤维，去空地搭个矮窝棚')[0].content : '';
    ok((/整句交给裁判/.test(sys) && !/只翻第一个/.test(sys)), '翻译员不再只翻多步骤里的第一步，整句交给裁判');
    const rp = F.refereePrompt ? F.refereePrompt('x') : '';
    ok(rp && !/徒手采集上面列出的资源、喝岩池/.test(rp), '裁判提示词不再把含捡东西的整句话推回“请用固定动作”');
    // 在椰林、身上什么都没有：G27 捡石块 → G23 摘椰果 → E01 砸开喝 → G21 捡枯木 → G22 扯纤维 → S…
    let found = null;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      const w = E.create({ seed, survivors: [{ name: '甲' }] }), s = w.survivors[0];
      const site = w.island.sites.find(x => ['R03', 'R09', 'R01', 'R02'].every(r => x.pools.some(a => a.resource === r && a.amount > 3)));
      if (!site) continue;
      const sd = D.sites.find(x => x.id === site.id); if (!sd) continue;
      s.pos = [sd.east_m, sd.north_m]; s.inventory = {}; s.crafted = {};
      w.island.hour = 9; found = { w, s };
    }
    ok(found, '找到一个同时有椰果、石块、枯木、纤维的地方');
    if (found) {
      const { w, s } = found; F.attach(w, null);
      const intent = '砸开嫩椰喝水吃肉再捡椰果抱柴';
      w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, verb: '吃喝备料', bases: [{ id: 'G27' }, { id: 'G23' }, { id: 'E01' }] }, intent, {});
      s.decisions = 5; s.inventory = {}; s.body.water_deficit_L = 1.5;
      const kc0 = s.stats.eaten_kcal, dr0 = s.stats.drunk_L;
      const r = E.step ? null : null;
      s.current = null;
      const act = { type: 'improvise', intent };
      const res = E.resolve ? E.resolve(w, s, act) : null;
      ok((res.ok && res.eat && res.eat.item === 'coconut'), '捡石块→摘椰果→砸开吃喝：前面采到的石块和椰果，后面那一步能用上' + (res && !res.ok ? '（' + res.reason + '）' : res && !res.eat ? '（' + res.text + '）' : ''));
    }
  }

  section('裁判回“请用 S07”时照基去做、给人看的文字不带编号（组长 12-17 实跑）');
  {
    const n = F.normalize({ feasible: false, reason: '请用固定动作：走路/前往；搭斜顶棚请用S07' }, '在这里搭个斜顶棚', {});
    ok(n.feasible && n.bases && n.bases[0].id === 'S07', '裁判拒绝但点了 S07：照 S07 搭斜顶棚');
    const m = F.normalize({ feasible: false, reason: '请用固定动作：吃椰果' }, '吃椰子', {});
    ok(!/请用固定动作|[A-Z]\d{2}/.test(m.reason), '拒绝理由里不出现“请用固定动作”和编号：' + m.reason);
    ok(!/请用固定动作/.test(F.refereePrompt({})), '裁判提示词不再让它回“请用固定动作”');
  }

  section('脚边有的东西自动先捡起来、搭东西不限营地、每天新办法上限（组长 12-17 日记）');
  {
    let spot = null;
    for (let seed = 1; seed <= 40 && !spot; seed++) {
      const w = E.create({ seed, survivors: [{ name: '乙' }] }), s = w.survivors[0];
      const site = w.island.sites.find(x => ['R03', 'R01'].every(r => x.pools.some(p => p.resource === r && p.amount > 6)));
      const sd = site && D.sites.find(x => x.id === site.id);
      if (sd) { s.pos = [sd.east_m, sd.north_m]; s.inventory = {}; s.crafted = { 石刀: 1 }; w.island.hour = 9; spot = { w, s }; }
    }
    ok(spot, '找到一个脚边有椰果和枯木的地方');
    if (spot) {
      const { w, s } = spot; F.attach(w, null);
      const go = (intent, bases) => { w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, verb: 'x', bases }, intent, {}); s.decisions++; return E.resolve(w, s, { type: 'improvise', intent }); };
      let res = go('砸开脚边的椰子喝', [{ id: 'E01' }]);
      ok((res.ok && res.eat && /徒手摘捡椰果/.test(res.text)) || /徒手摘捡椰果没做成/.test(res.reason || ''), '只说“砸开脚边的椰子喝”：自动先捡椰果再吃' + (res.ok ? '' : '（' + res.reason + '）'));
      s.decisions++;
      res = go('搭个斜顶棚', [{ id: 'S07' }]);
      ok(res.ok && /徒手捡枯木/.test(res.text) && /搭斜顶棚：在原地搭好/.test(res.text), '搭棚缺枯木：自动先在脚边捡枯木' + (res.ok ? '：' + res.text.slice(0, 60) : '（' + res.reason + '）'));
    }
    const n = F.normalize({ feasible: true, hours: 2, met: 3, where: 'camp', consumes: { 枯木: 3 }, makes: { name: '集雨架', kg: 2, placed: true } }, '在这里搭集雨架', {});
    ok(n.where === 'any', '裁判写“要在营地”也不再限定位置');
    ok(F.HARD.new_rulings_per_day.value >= 100, '每天新办法上限放宽（自由模式几乎每句都是新的）');
    ok(G.SimEffects.BY_ID.S24 && G.SimEffects.BY_ID.S24.tools.length === 0, '有不用容器、不用营地的集雨坑（S24）');
  }

  section('固定“吃”：身上没有、脚边有就先捡再吃（组长 12-17 日记里 20 次“身上没有椰果”）');
  {
    let got = null;
    for (let seed = 1; seed <= 40 && !got; seed++) {
      const w = E.create({ seed, survivors: [{ name: '戊' }] }), s = w.survivors[0];
      const site = w.island.sites.find(x => x.pools.some(p => p.resource === 'R03' && p.amount > 3));
      const sd = site && D.sites.find(x => x.id === site.id);
      if (!sd) continue;
      s.pos = [sd.east_m, sd.north_m]; s.inventory = { stone: 1 }; w.island.hour = 9;
      for (let d = 0; d < 10 && !got; d++) { s.decisions = d; const r = E.resolve(w, s, { type: 'eat', item: '嫩椰果' }); if (r.ok) got = r; }
    }
    ok(got && got.harvest && got.harvest.rid === 'R03' && got.eat && got.eat.water > 0 && /从脚边捡起椰果/.test(got.text), '脚边有椰果时“吃椰果”直接捡起来开了吃：' + (got ? got.text : '没成功'));
    const w2 = E.create({ seed: 3, survivors: [{ name: '己' }] }), s2 = w2.survivors[0]; s2.inventory = {}; s2.pos = [9999, 9999];
    const r2 = E.resolve(w2, s2, { type: 'eat', item: '椰果' });
    ok(!r2.ok && /脚边也没有/.test(r2.reason), '脚边也没有时照样失败：' + r2.reason);
    ok(G.SimEffects.BY_ID.W05 && G.SimEffects.BY_ID.W07, '有挖渗水坑、翻树洞积水的基');
  }

  section('自由行动要用的原料脚边就有时先捡（组长 12-17：“在树根旁拿起老椰……打开”报“材料不够，需要椰果1个”）');
  {
    const { w, pol } = fakeWorld([{ type: 'improvise', intent: '在树根旁拿起老椰用石块打开取水肉' }], 7);
    const s = w.survivors[0];
    const site = D.sites.find(x => G.IslandModel.inside([x.east_m, x.north_m]) && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R03' && p.amount >= 3) && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R09' && p.amount >= 2));
    s.pos = [site.east_m, site.north_m]; s.inventory = {}; s.coconut_young = 0;
    await runActs(w, pol, 1);
    const last = w.log.filter(e => e.sid === s.id).slice(-1)[0].text;
    ok(!/材料不够|身上没有/.test(last), '脚边有椰果和石块：先捡起来再打开，不再报材料不够：' + last.slice(0, 60));
    ok(/先在脚边捡起|捡椰果|摘捡椰果/.test(last) || /失败/.test(last), '结果里说明先捡了什么（或按种子没做成）');
    ok(/椰肉/.test(last) || /失败/.test(last), '12-17：旧格式“打开取水肉”改按劈椰壳的基结算，得到椰肉而不是只有碗');
    ok((s.coconut_young || 0) <= Math.round(s.inventory.coconut || 0), '用掉椰果后嫩椰个数不超过剩下的椰果数');
  }

  section('裁判一口气写几样采集（组长 12-17：“枯木、石块、草叶纤维”被判成不是岛上能采的东西）');
  {
    const a = F.normalize({ feasible: true, harvest: { target: '枯木、石块、草叶纤维', qty: 1 } }, '捡枯木石块纤维', {});
    ok(a.feasible && (a.bases || []).map(x => x.id).join() === 'G21,G27,G22', '拆成徒手捡枯木、捡石块、扯纤维三个基逐样结算');
    const b = F.normalize({ feasible: true, harvest: { target: '海龟蛋' } }, 'x', {});
    ok(!b.feasible && !/山羊|陆鸟|不开放/.test(b.reason), '真采不到时说明能采什么，不漏出内部说法：' + b.reason);
  }

  section('没接裁判时');
  {
    const w = E.create({ seed: 2, survivors: [{ name: '甲' }] });
    await E.step(w, () => ({ type: 'improvise', intent: '编鱼笼' }));
    while (w.survivors[0].busy_until > w.island.hour) await E.step(w, () => ({ type: 'wait' }));
    ok(/没有裁判/.test(w.log.slice(-1)[0].text), '没有接 AI 裁判时自由行动直接失败并说明原因，不会卡住');
  }

  section('sim-rules-2.4.0：猎奇食物加工进食、宰杀被卡山羊、木制工具当柴与晒柴烤柴');
  {
    const w = E.create({ seed: 21, survivors: [{ name: '甲' }] }), s = w.survivors[0];
    const siteNear = rid => { const x = D.sites.find(st => Math.hypot(st.east_m - s.pos[0], st.north_m - s.pos[1]) <= (st.radius_m || 24) + 5 && w.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === rid && a.amount > 0.5)); return x ? x.id : null; };
    const env = (o = {}) => ({ fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: true, inWoods: true, atCamp: true, canBuild: true, capacity: 1, rng: () => 0, vary: () => 1,
      woodWet: s.wood_wet || 0,
      harvestSpot: (rid) => { const id = siteNear(rid); return id ? { site: id } : { err: '这附近没有' }; }, siteFor: siteNear,
      poolAt: (site, rid) => w.island.sites.find(y => y.id === site).pools.find(a => a.resource === rid),
      trappedGoat: () => w.goat_trap && w.goat_trap.on && Math.hypot(w.goat_trap.pos[0] - s.pos[0], w.goat_trap.pos[1] - s.pos[1]) <= R.ACTION.goat_close_m.value ? w.goat_trap : null,
      meal: (food, amount, inv, cr, young) => { const keep = [s.inventory, s.crafted, s.coconut_young]; s.inventory = { ...inv }; s.crafted = { ...cr }; s.coconut_young = young;
        try { return E.resolve(w, s, { type: 'eat', item: food, amount }); } finally { [s.inventory, s.crafted, s.coconut_young] = keep; if (s.crafted === undefined) delete s.crafted; } },
      ...o });
    const run = (intent, bases, o) => {
      F.attach(w, null); w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, verb: intent.slice(0, 6), bases }, intent, {});
      s.decisions++;
      const res = F.settle(w, s, { intent }, env(o));
      if (res.ok) {
        for (const hv of (res.harvests || (res.harvest ? [res.harvest] : []))) {
          const st = w.island.sites.find(y => y.id === hv.site), pool = st.pools.find(a => a.resource === hv.rid);
          pool.amount -= hv.qty;
          if (hv.rid === 'R01' && Number.isFinite(st.wet)) {
            const old = s.inventory.wood || 0;
            s.wood_wet = +((old * (s.wood_wet || 0) + hv.qty * st.wet) / (old + hv.qty)).toFixed(4);
          }
          const it = R.RESOURCE_ITEM[hv.rid]; s.inventory[it] = (s.inventory[it] || 0) + hv.qty;
        }
        F.apply(w, s, res, G.SimBody, s.pos);
        if (res.eat) {
          if (!s.crafted) s.crafted = {};
          if (res.eat.craft) { s.crafted[res.eat.craft] = (s.crafted[res.eat.craft] || 0) - res.eat.used; if (s.crafted[res.eat.craft] < 1e-9) delete s.crafted[res.eat.craft]; }
          else s.inventory[res.eat.item] -= res.eat.used;
          G.SimBody.eat(s.body, res.eat.kcal); s.stats.eaten_kcal += res.eat.kcal;
        }
      } else if (res.improv) F.apply(w, s, res, G.SimBody, s.pos);
      return res;
    };

    // 1) 湿柴点不着火（效果基 + 旧格式 + 潮湿处捡柴连着生火）→ 晒柴/烤柴变干后能生火 → 木制工具折了当柴
    s.inventory = { wood: 2, fiber: 0.5 }; s.crafted = { 钻火弓: 1, 尖矛: 1, 椰壳碗: 1 }; s.wood_wet = 0.8;
    let res = run('湿柴钻木生火', [{ id: 'S01' }]);
    ok(!res.ok && /柴是湿的/.test(res.reason), '湿柴（湿润度 0.8）用 S01 钻木生火失败');
    F.attach(w, null); w.referee.cache[F.keyOf('旧格式湿柴生火')] = F.normalize({ feasible: true, verb: '生火', hours: 0.5, consumes: { 枯木: 1 }, makes: { name: '火堆', effect: 'fire', kg: 1 }, success: 0.6 }, '旧格式湿柴生火', {});
    const legWet = F.settle(w, s, { intent: '旧格式湿柴生火' }, env());
    ok(!legWet.ok && /柴是湿的/.test(legWet.reason), '旧格式裁决下湿柴同样点不着火');
    const wetWoodSite = D.sites.find(st => w.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === 'R01' && a.amount >= 3));
    w.island.sites.find(y => y.id === wetWoodSite.id).wet = 0.9;
    s.pos = [wetWoodSite.east_m, wetWoodSite.north_m]; s.inventory = { fiber: 0.5 }; delete s.wood_wet;
    res = run('潮湿处捡柴直接生火', [{ id: 'G21' }, { id: 'S01' }]);
    ok(res.ok && (s.inventory.wood || 0) > 0 && (s.wood_wet || 0) > 0.5 && !w.structures && s.todo && s.todo.bases[0].id === 'S01', '在潮湿地点“捡柴生火”：捡起湿柴后在生火一步停下，不会用刚捡的湿柴生起火');
    res = run('太阳底下晒柴两次', [{ id: 'U17', times: 2 }]);
    ok(res.ok && (s.wood_wet || 0) <= 0.2, `太阳底下晒柴（U17×2）：湿润度降到 ${s.wood_wet || 0}`);
    res = run('晒干后生火', [{ id: 'S01' }]);
    const fire = (w.structures || []).find(x => x.effect === 'fire');
    ok(res.ok && fire && fire.fuel > 0, '柴晒干后成功生起火堆');
    s.inventory.wood = 2; s.wood_wet = 0.85;
    res = run('火边烤柴', [{ id: 'U18' }]);
    ok(res.ok && !s.wood_wet, '在火边烤柴（U18）：湿柴一次烤到全干');
    const fBefore = fire.fuel;
    res = run('折尖矛和椰壳碗添柴', [{ id: 'U09' }, { id: 'U15' }]);
    ok(res.ok && !s.crafted.尖矛 && !s.crafted.椰壳碗 && Math.abs(fire.fuel - (fBefore + 1.15)) < 1e-9, `木制工具和椰壳容器都能折了当柴烧（U09+U15 添柴 1.15 kg，燃料 ${fBefore}→${fire.fuel} kg）`);

    // 2) 猎奇食物带工具采集、烤熟与进食
    const crabSite = D.sites.find(st => w.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === 'R13' && a.amount >= 2));
    s.pos = [crabSite.east_m, crabSite.north_m]; s.crafted.火把 = 1;
    res = run('夜里举火把抓陆蟹', [{ id: 'G38' }], { weather: { daylight: false, rain: 0, tide: -0.2 } });
    ok(res.ok && Number.isInteger(s.inventory.land_crab) && s.inventory.land_crab >= 1, `夜里举火把抓陆蟹（G38）：抓到整数只（${s.inventory.land_crab} 只）`);
    s.pos = fire.pos.slice(); s.inventory.snail = 10; s.inventory.bird_egg = 4;
    const kc0 = s.stats.eaten_kcal;
    res = run('烤蜗牛焖鸟蛋再吃熟蜗牛', [{ id: 'F23' }, { id: 'F28' }, { id: 'E21', times: 3 }]);
    ok(res.ok && (s.crafted.熟蜗牛 || 0) === 7 && (s.crafted.烤鸟蛋 || 0) === 4 && s.stats.eaten_kcal > kc0, '火边烤熟蜗牛（F23）、火灰焖鸟蛋（F28）并吃掉熟蜗牛（E21）增加热量');
    // 经真实 E.step 结算链复核“先烤熟再吃”（防止 applyEnd 先扣后给变成 NaN）
    delete s.crafted.熟蜗牛; s.inventory.snail = 10; fire.fuel = 4;
    w.referee.cache[F.keyOf('引擎一步烤蜗牛并吃两个')] = F.normalize({ feasible: true, verb: '烤吃蜗牛', bases: [{ id: 'F23' }, { id: 'E21', times: 2 }] }, '引擎一步烤蜗牛并吃两个', {});
    await E.step(w, () => ({ type: 'improvise', intent: '引擎一步烤蜗牛并吃两个' }));
    while (s.busy_until > w.island.hour + 1e-9) await E.step(w, () => ({ type: 'wait' }));
    ok(s.crafted.熟蜗牛 === 8 && !s.inventory.snail, `引擎真实结算一步内“先烤熟再吃”：10 个蜗牛烤熟吃掉 2 个，余 8 个（${s.crafted.熟蜗牛}）`);

    // 3) 被卡住的山羊：不在身边不能宰；走近 10 米内宰杀得肉 18 kg、内脏 2 kg、皮 1 张、骨 5 kg，种群减 1 且不重复宰；烤肉干与烤内脏
    const gSite = D.sites.find(x => x.id === '09'), gPool = w.island.sites.find(x => x.id === '09').pools.find(p => p.resource === 'R04');
    const g0 = gPool.amount, l0 = w.island.ledger.harvest.R04 || 0;
    s.crafted.石刀 = 1;
    res = run('没山羊时割喉', [{ id: 'H11' }]);
    ok(!res.ok && /身边没有卡住动不了的山羊/.test(res.reason), '身边没有被卡山羊时 H11 拒绝执行');
    w.goat_trap = { id: 'goat-d3', pos: [gSite.east_m + 3, gSite.north_m], start: 0, end: 100, on: true };
    s.pos = [gSite.east_m + 25, gSite.north_m];
    res = run('离太远宰羊', [{ id: 'H11' }]);
    ok(!res.ok && /10 米内/.test(res.reason), '离被卡山羊超过 10 米时不能动手');
    s.pos = [gSite.east_m, gSite.north_m];
    res = run('走近用石刀宰被卡山羊', [{ id: 'H11' }]);
    ok(res.ok && s.crafted.生羊肉 === 18 && s.crafted.羊内脏 === 2 && s.crafted.羊皮 === 1 && s.crafted.骨头 === 5, '走近 10 米内用石刀宰被卡山羊（H11）：得生羊肉 18 kg、羊内脏 2 kg、羊皮 1 张、骨头 5 kg');
    ok(gPool.amount === g0 - 1 && (w.island.ledger.harvest.R04 || 0) === l0 + 1 && w.goat_trap === null, '宰杀被卡山羊从 09 点山羊种群扣 1 只、记入采集账，并清空本次被卡事件');
    res = run('再宰一次同一只羊', [{ id: 'H11' }]);
    ok(!res.ok, '被卡山羊宰完后不能重复宰杀');
    s.pos = fire.pos.slice();
    const kc1 = s.stats.eaten_kcal;
    res = run('烤羊内脏和海水烤羊肉干再吃内脏', [{ id: 'F29' }, { id: 'F30' }, { id: 'E29' }], { atShore: true });
    ok(res.ok && (s.crafted.羊肉干 || 0) === 2 && (s.crafted.生羊肉 || 0) === 16 && s.stats.eaten_kcal > kc1 + 200, '羊内脏烤熟（F29）、生羊肉蘸海水烤成肉干（F30，2 kg）并进食烤羊内脏（E29）');
  }

  section('12-20 修：效果基采集按资源池截断、收动物套子不崩溃');
  {
    let spot = null;
    for (let seed = 1; seed <= 60 && !spot; seed++) {
      const w0 = E.create({ seed, survivors: [{ name: '甲' }] }), s0 = w0.survivors[0];
      const sd = D.sites.find(st => w0.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === 'R09' && a.amount > 0.5));
      if (sd) spot = { w: w0, s: s0, sd };
    }
    ok(!!spot, '找到一个有石块的地点');
    if (spot) {
      const { w, s, sd } = spot;
      const st = w.island.sites.find(y => y.id === sd.id), pool = st.pools.find(a => a.resource === 'R09');
      pool.amount = 1;
      s.pos = [sd.east_m, sd.north_m]; s.inventory = {}; s.crafted = {}; s.decisions = 0; w.island.hour = 9;
      F.attach(w, null);
      const intent = '捡三块石头打三把石刀';
      w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, verb: '打石刀', bases: [{ id: 'G27', times: 3 }, { id: 'M01', times: 3 }] }, intent, {});
      const env = (o = {}) => ({ fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: false, inWoods: false, atCamp: true, canBuild: true, capacity: 1, rng: () => 0, vary: () => 1,
        harvestSpot: () => ({ site: sd.id }), siteFor: () => sd.id, poolAt: (site, rid) => { const x = w.island.sites.find(y => y.id === site); return x && x.pools.find(a => a.resource === rid); }, ...o });
      const res = F.settle(w, s, { intent }, env());
      const steps = (res.improv && res.improv.basis) || [];
      ok(res.ok && steps.length === 1 && steps[0].id === 'G27' && res.todo && res.todo.bases.some(x => x.id === 'M01') && /采到石块1/.test(res.text),
        '资源池只有 1 kg 石块、却要做 3 把石刀：只采到 1 kg，石刀做不成留作“接着做”，不再凭空多出产物');
    }
    const w2 = E.create({ seed: 6, survivors: [{ name: '乙' }] }), s2 = w2.survivors[0]; s2.inventory = {}; s2.crafted = {};
    w2.structures = [{ id: 'st1', name: '鸟套', effect: 'trap', rid: 'R08', pos: s2.pos.slice(), hold: 1, by: s2.id }];
    F.attach(w2, null);
    w2.referee.cache[F.keyOf('收鸟套')] = F.normalize({ feasible: true, verb: '收套子', hours: 0.25, met: 2, collect: '鸟套', success: 1 }, '收鸟套', {});
    const env2 = { fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: false, inWoods: false, atCamp: false, canBuild: true, capacity: 1, rng: () => 0, vary: () => 1 };
    let r2, err = '';
    try { r2 = F.settle(w2, s2, { intent: '收鸟套' }, env2); if (r2.ok) F.apply(w2, s2, r2, G.SimBody, s2.pos); } catch (e) { err = String(e && e.message || e); }
    ok(!err && r2 && r2.ok && /陆鸟/.test(r2.text) && Math.abs((s2.inventory['生鸟肉'] || 0) - 0.15) < 1e-9, '通用格式“收鸟套”（R08 不在 R.HARVEST 里）不再抛 TypeError，取出陆鸟并得到生鸟肉 0.15 kg' + (err ? '：' + err : ''));
  }

  section('角色背景与裁决缓存隔离');
  {
    const world=E.create({seed:77,survivors:[{name:'角色甲',strategy:'passive'}]}), actor=world.survivors[0];
    const profile={decision:'approved',role:'我是熟悉绳结的普通人',body:{endurance:50},impacts:['熟悉绑扎']};
    actor.characterProfile=profile;
    let prompts=[], calls=0;
    F.attach(world,F.makeReferee(async msgs=>{calls++;prompts.push(msgs[0].content);return {text:JSON.stringify({feasible:false,reason:'仍需合适材料'})};}));
    const a={type:'improvise',intent:'检查角色专属做法'};
    const first=await F.prepare(world,actor,a,{},E.dayIndex);
    ok(prompts[0].includes(profile.role)&&prompts[0].includes('不能替代缺失的材料'),'裁判参考已审核角色并保留材料工具门槛');
    ok(F.lookup(world,a)===first,'角色专属裁决进入当次实际结算');
    await F.prepare(world,actor,{...a},{},E.dayIndex);
    ok(calls===1,'同一角色同一做法可复用裁决');
    actor.characterProfile={...profile,role:'我是缺乏经验的普通人'};
    await F.prepare(world,actor,{...a},{},E.dayIndex);
    ok(calls===2,'不同角色不会误用彼此的裁决');
    ok(await F.prepare(world,actor,{type:'improvise',intent:''},{},E.dayIndex)===null,'角色存在时空行动仍被拒绝');
    const bare={type:'improvise',intent:'检查角色专属做法'};
    actor.characterProfile=profile;
    ok(F.lookup(world,bare,actor) && F.lookup(world,bare,actor).reason==='仍需合适材料','lookup 使用角色后缀缓存键，无 _ruling 时也能命中');
  }

  section('llmPolicy 把角色传给裁判并保留 character-v2 标签');
  {
    const world=E.create({seed:77,maxHours:2,survivors:[{name:'角色甲',ai:true,strategy:'forager'}]});
    const actor=world.survivors[0];
    actor.characterProfile={decision:'approved',role:'我是熟悉绳结的普通人',body:{endurance:50},impacts:['熟悉绑扎']};
    actor.role='我是熟悉绳结的普通人';
    world.rules_tag=R.version+'+last-human-v1+ground-v1+character-v2+mind-v1';
    const prompts=[];
    const fakeFetch=async(url,init)=>{
      const b=JSON.parse(init.body), sys=(b.messages[0]||{}).content||'', last=(b.messages[b.messages.length-1]||{}).content||'';
      prompts.push(sys);
      let content;
      if(/动作翻译员/.test(sys)) content=JSON.stringify({理由:'自由',类别:'自由'});
      else if(/求生者想做/.test(last)) content=JSON.stringify({feasible:false,reason:'仍需合适材料'});
      else content=JSON.stringify({想法:'试试',记下:'',计划:'',做什么:'检查角色专属做法'});
      return {ok:true,status:200,headers:{get:()=>null},json:async()=>({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1}})};
    };
    const policy=P.llmPolicy({endpoint:'https://example.invalid/v1',apiKey:'k',model:'fake',maxTokens:800,fetchImpl:fakeFetch,freeform:true,improvise:true,scenario:'last-human-v1',allowCreate:true});
    await E.step(world, policy);
    ok(prompts.some(x=>/已审核的角色背景/.test(x)&&x.includes('熟悉绳结')),'经 llmPolicy 挂上的裁判能收到已审核角色背景');
    ok(/\+character-v2(?:\+|$)/.test(world.rules_tag||''),'第一步决策后规则标签仍保留 +character-v2');
  }

  if (process.argv.includes('--demo')) {
    section('样例裁决（假裁判原始 JSON 经硬上限后的结果）');
    for (const [k, v] of Object.entries(RAW)) { const n = F.normalize(v, k, {}); console.log(`\n【${k}】\n  ${n.feasible ? '可行' : '不可行：' + n.reason}；${n.hours}h、${n.met}MET、地点 ${F.WHERE[n.where]}、成功率 ${n.success}${Object.keys(n.consumes).length ? '、消耗 ' + JSON.stringify(n.consumes) : ''}${n.makes ? '、做出 ' + JSON.stringify(n.makes) : ''}${n.water ? '、得水 ' + n.water.L + 'L' : ''}${n.harvest ? '、采 ' + JSON.stringify(n.harvest) : ''}\n  被截：${n.clamped.join('；') || '无'}`); }
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：\n- ' + failures.join('\n- ')); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
