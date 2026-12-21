/* 统一结果记录（result-record v1）检查。运行：node tools/result-check.js
   检查：固定动作与自由行动/效果基的每条记录都有结果、失败类别、成功率逐项、消耗产出账、状态变化与统一口径；
   失败类别能区分缺材料/缺工具/条件/资源/运气/体力；角色文字确实由记录生成（重新 render 与记录一致、日志与记录一致）；
   部分成功、中断退回、蒸馏生火失败只耗引火纤维等口径符合统一规定。 */
'use strict';
const load = require('./sim-load.cjs');
const ctx = load();
const E = ctx.SimEngine, R = ctx.SimRules, F = ctx.SimReferee, SR = ctx.SimResult, B = ctx.SimBody, M = ctx.IslandModel, D = ctx.ISLAND_DATA, V = ctx.SimReview;
let pass = 0, fail = 0; const failures = [];
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; failures.push(m); console.log('  FAIL ' + m); } };
const section = t => console.log('\n## ' + t);
const REQUIRED = ['outcome', 'reason', 'rate', 'ledger', 'state', 'policy', 'policy_text', 'text'];
const hasAll = r => !!r && REQUIRED.every(k => k in r) && ['success', 'partial', 'failure', 'interrupted'].includes(r.outcome) && r.ledger && Array.isArray(r.ledger.consume) && Array.isArray(r.ledger.produce) && Array.isArray(r.ledger.waste);
const siteNear = (w, pos, rid, min = 3) => D.sites.find(st => Math.hypot(st.east_m - pos[0], st.north_m - pos[1]) <= (st.radius_m || 24) + 5 && w.island.sites.find(y => y.id === st.id).pools.some(a => a.resource === rid && a.amount > min));
const hourWhen = (seed, pos, pred) => { for (let h = 0; h < 48; h += 0.25) { const w = M.weather(h, seed, pos); if (pred(w)) return h; } return null; };

(async () => {
  section('1 记录结构与失败类别字典');
  {
    ok(SR && SR.V === 1 && Object.keys(SR.CATS).length >= 10, '统一结果记录模块已载入，含失败类别字典');
    ok(['material', 'tool', 'condition', 'resource', 'limit', 'luck', 'stamina', 'blocked', 'invalid', 'not_feasible', 'interrupted'].every(k => SR.CATS[k]), '缺材料/缺工具/条件不符/资源不足/规则上限/运气失手/体力不支/地形阻挡/无效/不可行/中断 都有独立类别');
    ok(Object.values(SR.POLICIES).every(t => /不扣|扣|退回|记账/.test(t)) && SR.POLICIES.luck_starter && SR.POLICIES.interrupted, '统一口径写明未开工不扣料、失手只计耗时、部分成功分步记账、中断退回预占');
    const r = SR.failure('测试动作', { code: 'material', key: 'missing_material' }, '材料不够', { hours: 0.25, met: 1.3 });
    ok(hasAll(r) && r.outcome === 'failure' && !r.ok && r.reason.code === 'material' && r.policy === 'precheck' && r.text === '测试动作失败：材料不够', '失败记录带原因大类、口径与由记录生成的文字');
    const rate = SR.rate({ base: 0.7, factors: [{ key: 'a', label: '甲', value: 0.5 }, { key: 'b', label: '乙', value: 1.2 }], caps: [{ key: 'cap', label: '上限', value: 1, after: 1 }], roll: 0.4 });
    ok(rate.final === 0.42 && rate.pass === true && rate.factors.length === 2 && rate.caps.length === 1 && rate.caps[0].after === 1, `成功率逐项计算：0.7×0.5=0.35（先封顶 1）×1.2=${rate.final}，掷骰 0.4 通过`);
  }

  section('2 固定采集：成功率逐项、失败类别、消耗产出账');
  {
    const w = E.create({ seed: 8, survivors: [{ name: '甲' }] }), s = w.survivors[0];
    const site = w.island.sites.find(x => x.pools.some(a => a.resource === 'R03' && a.amount > 5));
    const sd = D.sites.find(x => x.id === site.id); s.pos = [sd.east_m, sd.north_m]; w.island.hour = 9;
    let okRes = null, failRes = null;
    for (let d = 0; d < 40 && (!okRes || !failRes); d++) { s.decisions = d; const r = E.resolve(w, s, { type: 'forage', target: '椰果' }); if (r.ok && !okRes) okRes = r; if (!r.ok && !failRes) failRes = r; }
    ok(okRes && hasAll(okRes.record) && okRes.record.outcome === 'success' && okRes.text === okRes.record.text && SR.render(okRes.record) === okRes.record.text, '采集成功：结果记录完整，角色文字等于记录重新生成的文字');
    ok(okRes.record.rate && okRes.record.rate.base === R.HARVEST.R03.success && okRes.record.rate.factors.some(f => f.key === 'body' && Math.abs(f.value - B.capacity(s.body)) < 1e-9) && okRes.record.rate.roll != null && okRes.record.rate.pass === true, '成功率记录基础值、本局缩放、身体行动能力乘数、掷骰值');
    ok(okRes.record.ledger.produce.some(x => x.key === 'coconut' && x.qty === 1) && okRes.record.state.some(x => x.target === 'pool' && x.delta === -1), '产出账（椰果 1 个）与资源点存量状态变化（−1）都有记录');
    ok(failRes && failRes.record.outcome === 'failure' && failRes.record.reason.code === 'luck' && failRes.record.rate.pass === false && failRes.record.ledger.consume.length === 0 && failRes.record.policy === 'luck', '采集失手：类别=运气失手，成功率记录未中，不扣材料，口径=失手');
    // 资源不足 / 地点条件 / 规则上限 / 缺工具 / 体力不支
    const w2 = E.create({ seed: 8, survivors: [{ name: '乙' }] }), s2 = w2.survivors[0];
    const far = E.resolve(w2, s2, { type: 'forage', target: '椰果' });
    ok(!far.ok && far.record.reason.code === 'resource' && far.record.reason.key === 'not_here' && far.record.policy === 'precheck' && far.record.ledger.consume.length === 0, '脚边没有资源：类别=资源不足·脚边没有，未开工不扣料');
    const s3 = w2.survivors[0];
    const fibSite = w2.island.sites.find(x => x.pools.some(a => a.resource === 'R02' && a.amount > 2));
    const sdf = D.sites.find(x => x.id === fibSite.id); s3.pos = [sdf.east_m, sdf.north_m];
    s3.daily = { day: E.dayIndex(w2.island.hour), counts: { R02: 999 } };
    const capRes = E.resolve(w2, s3, { type: 'forage', target: '草叶纤维' });
    ok(!capRes.ok && capRes.record.reason.code === 'limit' && capRes.record.reason.key === 'day_cap', '日上限：类别=规则上限·今天已到上限');
    // 陆蟹白天不出 → 条件不符·天黑了
    let crabSite = null; for (let seed = 1; seed <= 30 && !crabSite; seed++) { const ww = E.create({ seed, survivors: [{ name: 'x' }] }); const st = ww.island.sites.find(x => x.pools.some(a => a.resource === 'R13' && a.amount > 1)); const sdd = st && D.sites.find(q => q.id === st.id); if (sdd) crabSite = { seed, sd: sdd }; }
    if (crabSite) {
      const ww = E.create({ seed: crabSite.seed, survivors: [{ name: 'x' }] }), sx = ww.survivors[0]; sx.pos = [crabSite.sd.east_m, crabSite.sd.north_m];
      const hDay = hourWhen(crabSite.seed, sx.pos, w => w.daylight);
      ww.island.hour = hDay != null ? hDay : 12;
      const cr = E.resolve(ww, sx, { type: 'forage', target: '陆蟹' });
      ok(!cr.ok && cr.record.reason.code === 'condition' && cr.record.reason.key === 'night', '陆蟹白天不出：类别=条件不符·天黑了（不是笼统的“失败”）');
    }
    // 缺工具：甲虫幼虫要硬工具
    let grubSite = null; for (let seed = 1; seed <= 30 && !grubSite; seed++) { const ww = E.create({ seed, survivors: [{ name: 'x' }] }); const st = ww.island.sites.find(x => x.pools.some(a => a.resource === 'R12' && a.amount > 1) && x.pools.some(a => a.resource === 'R01' && a.amount > 1)); const sdd = st && D.sites.find(q => q.id === st.id); if (sdd) grubSite = { seed, sd: sdd }; }
    if (grubSite) {
      const ww = E.create({ seed: grubSite.seed, survivors: [{ name: 'x' }] }), sx = ww.survivors[0]; sx.pos = [grubSite.sd.east_m, grubSite.sd.north_m]; sx.inventory = {};
      ww.island.hour = 12;
      const gr = E.resolve(ww, sx, { type: 'forage', target: '甲虫幼虫' });
      ok(!gr.ok && (gr.record.reason.code === 'tool' || gr.record.reason.code === 'condition'), '甲虫幼虫缺硬工具或时机不对：给出明确类别（' + (gr.record.reason.code + '/' + gr.record.reason.key) + '）');
    }
    // 体力不支：失水到行动能力 < 0.6 时失手记为 stamina
    let weakRes = null;
    const ww = E.create({ seed: 8, survivors: [{ name: '丙' }] }), sw = ww.survivors[0]; sw.pos = [sd.east_m, sd.north_m];
    B.setWaterDeficit(sw.body, 7);
    for (let d = 0; d < 60 && !weakRes; d++) { sw.decisions = d; const r = E.resolve(ww, sw, { type: 'forage', target: '椰果' }); if (!r.ok && r.record.reason.code === 'stamina') weakRes = r; }
    ok(!!weakRes && /身体太虚/.test(weakRes.reason) && weakRes.record.rate.factors.some(f => f.key === 'body' && f.value < 0.6), '身体行动能力低于 0.6 时失手：类别=体力不支，成功率记录里身体乘数 < 0.6');
  }

  section('3 开椰果、蒸馏、搭集雨器、走路');
  {
    const w = E.create({ seed: 8, survivors: [{ name: '甲' }] }), s = w.survivors[0];
    const site = w.island.sites.find(x => x.pools.some(a => a.resource === 'R03' && a.amount > 3));
    const sd = D.sites.find(x => x.id === site.id); s.pos = [sd.east_m, sd.north_m]; s.inventory = { coconut: 2 }; s.crafted = {};
    let openFail = null;
    for (let d = 0; d < 40 && !openFail; d++) { s.decisions = d; const r = E.resolve(w, s, { type: 'eat', item: '椰果' }); if (!r.ok && /砸了半天没打开/.test(r.reason)) openFail = r; }
    ok(openFail && openFail.record.reason.code === 'luck' && openFail.record.reason.key === 'open_coconut' && openFail.record.rate.base === R.ACTION.open_coconut_no_stone_success.value && openFail.record.rate.factors[0].key === 'tool' && /没有石块/.test(openFail.record.rate.factors[0].note) && openFail.record.ledger.consume.length === 0, '徒手开椰失败：成功率基础 0.5、工具因子注明没有硬工具，未扣椰果');
    s.inventory.stone = 1;
    const openOk = E.resolve(w, s, { type: 'eat', item: '椰果' });
    ok(openOk.ok && openOk.record.rate.base === 1 && openOk.record.rate.roll == null && openOk.record.ledger.consume.some(x => x.key === 'coconut') && openOk.record.ledger.produce.some(x => x.key === 'water') && openOk.record.variance.length >= 2, '有石块开椰必定成功：成功率记录为 1 且不掷骰，消耗椰果、产出椰子水与热量，并记录每个椰果的水/肉浮动因子');
    ok(openOk.text === openOk.record.text && SR.render(openOk.record) === openOk.record.text, '开椰文字由记录生成');

    // 蒸馏
    let shore = null;
    for (let r = 5; r < 320 && !shore; r += 1) for (let a = 0; a < 360 && !shore; a += 5) { const p = [r * Math.cos(a * Math.PI / 180), r * Math.sin(a * Math.PI / 180)]; if (M.inside(p) && M.edgeDist(p) <= 10) shore = p; }
    const wd = E.create({ seed: 8, survivors: [{ name: '丁' }] }), sdd = wd.survivors[0]; sdd.pos = shore; sdd.inventory = { wood: 1, fiber: 0.1, stone: 1 };
    let df = null, dok = null;
    for (let d = 0; d < 400 && (!df || !dok); d++) { sdd.decisions = d; const r = E.resolve(wd, sdd, { type: 'distill' }); if (!r.ok && !df) df = r; if (r.ok && !dok) dok = r; }
    ok(df && df.record.outcome === 'failure' && df.record.reason.code === 'luck' && df.record.policy === 'luck_starter' && df.record.ledger.consume.length === 1 && df.record.ledger.consume[0].key === 'fiber' && df.record.ledger.waste.some(x => x.key === 'fiber' && x.qty === R.ACTION.distill_fiber_kg.value) && !df.record.ledger.consume.some(x => x.key === 'wood'), '蒸馏生火失败：口径=生火失败，只消耗并报废引火纤维，枯木没烧');
    ok(df.record.rate.base === R.ACTION.distill_fire_success.value && df.record.rate.factors.some(f => f.key === 'weather') && df.record.rate.pass === false, '生火成功率记录基础值、天气因子与掷骰未中');
    ok(dok && dok.record.outcome === 'success' && dok.record.rate.pass === true && dok.record.variance.some(v => v.key === 'distill') && dok.record.ledger.consume.some(x => x.key === 'wood') && dok.record.ledger.consume.some(x => x.key === 'fiber') && dok.record.ledger.produce.some(x => x.key === 'water' && x.qty > 0), '蒸馏成功：记录烧掉的柴、引火纤维、出水量及其 ±30% 浮动因子');
    ok(dok.text === dok.record.text && SR.render(dok.record) === dok.record.text, '蒸馏文字由记录生成');

    // 搭集雨器
    const wc = E.create({ seed: 8, survivors: [{ name: '戊' }] }), sc = wc.survivors[0];
    sc.inventory = { wood: 3, fiber: 2 };
    const bc = E.resolve(wc, sc, { type: 'build_collector' });
    ok(bc.ok && bc.record.outcome === 'success' && bc.record.ledger.consume.length === 2 && bc.record.state.some(x => x.key === 'collector' && x.after === 1) && bc.text === bc.record.text, '搭集雨器：消耗枯木/纤维入账，状态记录集雨器 0→1');
    const bcNo = E.resolve(wc, Object.assign(sc, { inventory: {} }), { type: 'build_collector' });
    ok(!bcNo.ok && bcNo.record.reason.code === 'material' && bcNo.record.ledger.consume.length === 0 && bcNo.record.policy === 'precheck', '搭集雨器缺材料：类别=缺材料，未开工不扣料');

    // 走路：摔倒风险逐项 + 走到海边被挡记为部分完成
    const wm = E.create({ seed: 8, survivors: [{ name: '己' }] }), sm = wm.survivors[0];
    let coast = null;
    for (let r = 5; r < 320 && !coast; r += 1) for (let a = 0; a < 360 && !coast; a += 5) { const p = [r * Math.cos(a * Math.PI / 180), r * Math.sin(a * Math.PI / 180)]; if (M.inside(p) && M.edgeDist(p) <= 2) coast = p; }
    sm.pos = coast; wm.island.hour = 9;
    let blocked = null;
    for (const dir of ['前', '右前', '右', '右后', '后', '左后', '左', '左前']) { const r = E.resolve(wm, sm, { type: 'move', direction: dir, distance_m: 500 }); if (r.ok && r.record.outcome === 'partial' && r.record.reason && r.record.reason.code === 'blocked') { blocked = r; break; } }
    ok(blocked && blocked.record.reason.key === 'blocked_sea' && blocked.record.policy === 'partial_other' && blocked.record.rate && blocked.record.rate.kind === 'hazard' && blocked.record.rate.factors.length === 2, '走到海边被挡：结果=部分成功，原因=地形阻挡·前面是海，并记录摔倒风险逐项（路程天气 × 爬升）');
  }

  section('4 自由行动（旧格式裁决）与效果基链');
  {
    const w = E.create({ seed: 8, survivors: [{ name: '庚' }] }), s = w.survivors[0];
    s.inventory = { wood: 4, fiber: 1 }; F.attach(w, null);
    const intent = '用枯木和纤维搭一个挡雨的棚子';
    w.referee.cache[F.keyOf(intent)] = F.normalize({ feasible: true, reason: '斜顶棚', verb: '搭棚子', hours: 2, met: 3, consumes: { 枯木: 4, 草叶纤维: 1 }, makes: { name: '棚子', count: 1, kg: 4, shelter: true, placed: true }, success: 0.8, success_text: '搭好了棚子' }, intent, {});
    const env = (o = {}) => ({ fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: true, inWoods: true, atCamp: true, canBuild: true, capacity: 0.9, rng: () => 0, vary: () => 1, harvestSpot: () => ({ err: 'x' }), siteFor: () => null, ...o });
    let res = F.settle(w, s, { intent }, env());
    ok(res.ok && res.record.outcome === 'success' && res.record.rate.base === 0.8 && res.record.rate.factors.some(f => f.key === 'body' && f.value === 0.9) && res.record.ledger.consume.length === 2 && res.record.state.some(x => x.target === 'structure') && res.text === res.record.text, '旧格式自由行动成功：成功率逐项（基础 0.8 × 身体 0.9）、消耗账与设施状态都记录');
    const failRoll = F.settle(w, s, { intent }, env({ rng: () => 0.99 }));
    ok(!failRoll.ok && failRoll.record.reason.code === 'luck' && failRoll.record.rate.pass === false && failRoll.record.ledger.consume.length === 0 && failRoll.record.policy === 'luck', '旧格式自由行动失手：类别=运气失手，不扣材料');
    const noMat = F.settle(w, s, { intent }, env({}));
    const sNo = w.survivors[0]; const save = sNo.inventory; sNo.inventory = {};
    const noMat2 = F.settle(w, sNo, { intent }, env({}));
    ok(!noMat2.ok && noMat2.record.reason.code === 'material' && noMat2.record.reason.key === 'missing_material' && noMat2.record.policy === 'precheck' && noMat2.record.ledger.consume.length === 0, '旧格式自由行动缺材料：类别=缺材料，未开工不扣料');
    sNo.inventory = save;

    // 效果基链：第 1 步成、第 2 步失手 → 部分成功
    const w2 = E.create({ seed: 8, survivors: [{ name: '辛' }] }), s2 = w2.survivors[0];
    s2.inventory = { stone: 2, fiber: 1, wood: 3 }; s2.crafted = {};
    let k = 0; const rolls = [];
    const benv = (o = {}) => ({ fail: (v, r) => ({ ok: false, verb: v, reason: r }), weather: { daylight: true, rain: 0, tide: -0.3 }, atShore: false, inWoods: true, atCamp: false, capacity: 0.9,
      rng: key => /^improv:/.test(key) ? (rolls[k++] ?? 0) : 1, vary: () => 1, harvestSpot: () => ({ err: 'x' }), siteFor: () => null, ...o });
    const runB = (intent2, bases, rr, o) => { rolls.length = 0; rolls.push(...rr); k = 0; F.attach(w2, null); w2.referee.cache[F.keyOf(intent2)] = F.normalize({ feasible: true, verb: '做东西', bases }, intent2, {}); return F.settle(w2, s2, { intent: intent2 }, benv(o)); };
    res = runB('打石刀搓绳做长竿', [{ id: 'M01' }, { id: 'M13' }, { id: 'M09' }], [0, 0.99, 0]);
    const rec = res.record;
    ok(res.ok && rec.outcome === 'partial' && rec.policy === 'partial' && rec.steps.length === 1 && rec.steps[0].outcome === 'success' && rec.steps[0].rate && rec.failedStep && rec.failedStep.name === '搓纤维绳' && rec.failedStep.reason.code === 'luck' && rec.failedStep.rate.pass === false, '效果基第 2 步失手：总结果=部分成功，成功步骤与失败步骤各自带成功率与原因类别');
    ok(rec.ledger.consume.length === 1 && rec.ledger.consume[0].key === 'stone' && rec.ledger.produce.some(x => x.key === '石刀') && rec.todo.map(x => x.id).join() === 'M13,M09' && rec.policy_text === SR.POLICIES.partial, '部分成功的账：只扣第 1 步材料、只产出第 1 步成品；未做步骤进待办并写明口径');
    ok(res.text === rec.text && SR.render(rec) === rec.text && /没做成/.test(res.text) && /没做完/.test(res.text), '部分成功文字由记录生成（含失败步骤与待办）');
    // 前置条件失败：没有火
    res = runB('烤鱼', [{ id: 'F01' }], [0]);
    ok(!res.ok && res.record.outcome === 'failure' && res.record.reason.code === 'condition' && res.record.reason.key === 'fire' && res.record.policy === 'precheck' && res.record.ledger.consume.length === 0, '效果基前置条件失败（没火）：类别=条件不符·身边没有火，不扣料');
    // 缺工具
    s2.inventory = { stone: 2, fiber: 1, wood: 3 }; s2.crafted = {};
    res = runB('用尖矛扎鱼', [{ id: 'G01' }], [0]);
    ok(!res.ok && res.record.reason.code === 'tool' && res.record.reason.key === 'missing_tool' && res.record.policy === 'precheck', '效果基缺工具：类别=缺工具');
    // 缺材料
    s2.inventory = {}; s2.crafted = {};
    res = runB('打制石刀', [{ id: 'M01' }], [0]);
    ok(!res.ok && res.record.reason.code === 'material' && res.record.reason.key === 'missing_material' && res.record.policy === 'precheck', '效果基缺材料：类别=缺材料');
    // 已有工具跳过
    s2.inventory = { stone: 2, wood: 1 }; s2.crafted = { 纤维绳: 1, 石刀: 1 };
    res = runB('打石刀', [{ id: 'M01' }], [0]);
    ok(res.ok && res.record.outcome === 'success' && res.record.steps.length === 1 && res.record.steps[0].skipped && /已经有石刀/.test(res.text), '已有工具：步骤记为跳过（skipped），文字由记录生成');
    // 8 小时上限：部分成功·规则上限
    s2.inventory = { wood: 20, fiber: 4, stone: 0 }; s2.crafted = { 纤维绳: 6, 茅草片: 4, 石刀: 1 };
    res = runB('盖小屋再搭架子', [{ id: 'S09' }, { id: 'S16' }, { id: 'S17' }, { id: 'S07' }], [0, 0, 0, 0]);
    ok(res.ok && res.record.outcome === 'partial' && res.record.reason.code === 'limit' && res.record.reason.key === 'hours_max' && res.record.policy === 'partial_limit' && res.record.todo.length >= 1, '超过 8 小时：总结果=部分成功，类别=规则上限·一次最多 8 小时，余下步骤进待办');
  }

  section('5 主站步进：world.results 落盘、文字与日志一致、中断退回');
  {
    const w = E.create({ seed: 8, survivors: [{ name: '甲' }, { name: '乙' }] });
    const site = w.island.sites.find(x => x.pools.some(a => a.resource === 'R03' && a.amount > 5));
    const sd = D.sites.find(x => x.id === site.id);
    w.survivors[0].pos = [sd.east_m, sd.north_m];
    const acts = [{ type: 'forage', target: '椰果' }, { type: 'wait' }, { type: 'rest', hours: 0.5 }, { type: 'eat', item: '椰果' }, { type: 'wait' }];
    let i = 0;
    for (let n = 0; n < 14; n++) await E.step(w, s => s.id === 'S1' ? acts[Math.min(i++, acts.length - 1)] : { type: 'wait' });
    ok(w.results.length === w.decisions.length && w.results.every(hasAll), `每次决策都落一条结果记录（${w.results.length}/${w.decisions.length}）`);
    ok(w.results.every(r => r.sid && r.hour != null && r.n != null && r.action), '每条记录都带人、开始时刻、第几次决策和动作类型');
    const bad = w.results.filter(r => SR.render(r) !== r.text);
    ok(bad.length === 0, '所有记录重新 render 与角色文字完全一致（文字确实由记录生成）');
    const logs = w.log.filter(e => e.sid).map(e => e.text.replace(/。$/, ''));
    const recTexts = w.results.map(r => r.text);
    ok(recTexts.every(t => logs.includes(t)), '世界日志里每条角色看到的文字都能在结果记录中找到原文');
    const dr = V.decisionRows(w, 'S1');
    ok(dr.length > 0 && dr.every(r => r.record) && dr.some(r => r.record.rate), '复盘时间线挂上了对应结果记录');
    const sum = V.summaryRows(w).find(r => r.id === 'S1');
    ok(sum.outcomes && sum.outcomes.success + sum.outcomes.failure + sum.outcomes.partial + sum.outcomes.interrupted === w.results.filter(r => r.sid === 'S1').length && V.reportHTML(w).includes('结果构成') && V.reportHTML(w).includes('失败类别'), '复盘汇总与报告输出结果构成、失败类别和结果记录明细');
    ok(V.failures(w, 'S1').length === 0 || V.failures(w, 'S1').every(f => 'category' in f), '失败原因统计带类别字段');
    // 中断：搭集雨器做到一半困倒 → 退回建造资格、不扣材料
    const w2 = E.create({ seed: 8, survivors: [{ name: '丙' }] }), s2 = w2.survivors[0];
    s2.inventory = { wood: 3, fiber: 2 };
    await E.step(w2, () => ({ type: 'build_collector' }));
    const sp = s2.body.v1.systems.find(x => x.system_id === 'musculoskeletal').parameters.find(p => p.param === 'sleep_pressure');
    sp.value = 0.97;
    await E.step(w2, () => ({ type: 'wait' }));
    const irec = w2.results[w2.results.length - 1];
    ok(irec.outcome === 'interrupted' && irec.reason.code === 'interrupted' && irec.reason.key === 'collapse' && irec.policy === 'interrupted' && irec.returned.some(x => x.kind === 'build') && irec.ledger.consume.length === 0 && s2.inventory.wood === 3 && w2.collectorBy === null, '中断：结果=中断，原因=中途打断·倒下，退回建造资格，不扣材料不产出');
    ok(irec.text === '搭集雨器到一半倒下了：困得撑不住，睡着了' && w2.log.filter(e => e.sid === 'S1').slice(-1)[0].text === irec.text + '。', '中断记录文字由记录生成并与日志一致');
    await E.step(w2, () => ({ type: 'wait' }));
    const frec = s2.current && s2.current.res && s2.current.res.record;
    ok(frec && frec.outcome === 'interrupted' && frec.reason.code === 'interrupted' && frec.reason.key === 'forced' && frec.policy === 'interrupted' && SR.render(frec) === frec.text && /失败：/.test(frec.text), '身体撑不住被迫休息/睡着：同样有统一结果记录（中断·被迫），文字由记录生成');
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：\n- ' + failures.join('\n- ')); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
