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

  section('没接裁判时');
  {
    const w = E.create({ seed: 2, survivors: [{ name: '甲' }] });
    await E.step(w, () => ({ type: 'improvise', intent: '编鱼笼' }));
    while (w.survivors[0].busy_until > w.island.hour) await E.step(w, () => ({ type: 'wait' }));
    ok(/没有裁判/.test(w.log.slice(-1)[0].text), '没有接 AI 裁判时自由行动直接失败并说明原因，不会卡住');
  }

  if (process.argv.includes('--demo')) {
    section('样例裁决（假裁判原始 JSON 经硬上限后的结果）');
    for (const [k, v] of Object.entries(RAW)) { const n = F.normalize(v, k, {}); console.log(`\n【${k}】\n  ${n.feasible ? '可行' : '不可行：' + n.reason}；${n.hours}h、${n.met}MET、地点 ${F.WHERE[n.where]}、成功率 ${n.success}${Object.keys(n.consumes).length ? '、消耗 ' + JSON.stringify(n.consumes) : ''}${n.makes ? '、做出 ' + JSON.stringify(n.makes) : ''}${n.water ? '、得水 ' + n.water.L + 'L' : ''}${n.harvest ? '、采 ' + JSON.stringify(n.harvest) : ''}\n  被截：${n.clamped.join('；') || '无'}`); }
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：\n- ' + failures.join('\n- ')); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
