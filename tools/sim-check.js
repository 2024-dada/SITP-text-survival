/* 多人共享世界模拟的自动检查。运行：node tools/sim-check.js
   检查：身体会致死、同种子结果完全一致、存档中途恢复后结果一致、多人共享同一份资源（先到先得、不会多扣）、
   AI 回答解析与回放复现、感知文字不泄露精确库存/坐标、批量实验导出。 */
'use strict';
const load = require('./sim-load.cjs');
const ctx = load();
const { SimEngine: E, SimPolicies: P, SimExperiment: X, SimBody: B, SimRules: R, IslandModel: M } = ctx;
let pass = 0, fail = 0; const failures = [];
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; failures.push(m); console.log('  FAIL ' + m); } };
const section = t => console.log('\n## ' + t);
const strip = w => { const j = JSON.parse(E.serialize(w)); return JSON.stringify(j); };

(async () => {
  section('1 身体模型');
  {
    const b = B.create();
    for (let i = 0; i < 4 * 24 * 5 && b.alive; i++) B.step(b, 0.25, { temperature: 28, rain: 0, daylight: true, sheltered: false }, { met: 1.3, mode: 'rest' }, i / 4);
    ok(!b.alive && b.death_cause === '脱水', `不喝水静息于28℃会脱水死亡（${b.death_hour} 小时）`);
    ok(b.death_hour > 40 && b.death_hour < 96, '脱水致死时间落在 40–96 小时的模拟设定区间');
    const c = B.create(); B.drink(c, 1); ok(c.water_deficit_L === 0 && c.totals.water_in_L === 1, '喝水不会让失水变成负数，但计入摄入');
    const h = B.create(); for (let i = 0; i < 40; i++) B.step(h, 0.25, { temperature: 18, rain: 10, daylight: false, sheltered: false }, { met: 0.95, mode: 'sleep' }, i / 4);
    ok(h.core_temp_c < 37 && h.wetness > 0.9, `夜间冷雨中淋湿睡觉核心体温下降（${h.core_temp_c.toFixed(2)}℃）`);
    const a = B.create(), z = B.create();
    for (let i = 0; i < 20; i++) { B.step(a, 0.25, { temperature: 30, rain: 0 }, { met: 1.3, mode: 'rest' }, 0); B.step(z, 0.25, { temperature: 30, rain: 0 }, { met: 5, mode: 'active' }, 0); }
    ok(z.water_deficit_L > a.water_deficit_L && z.fatigue > a.fatigue && z.glycogen_kcal < a.glycogen_kcal, '高强度活动比休息更耗水、更累、更耗能');
    ok(/渴|饿|累|冷|热|湿/.test(B.feelings(z)) && !/\d/.test(B.feelings(z)), '身体感受是文字，不含精确数字');
    const allKinds = Object.values(R.BODY).concat(Object.values(R.MET), Object.values(R.FOOD)).every(p => ['一般参考', '模拟设定', '岛屿数据'].includes(p.kind) && p.note);
    ok(allKinds, '所有身体/强度/食物参数都标注了来源类别和说明');
  }

  section('2 确定性');
  const design = [{ name: '甲', strategy: 'forager' }, { name: '乙', strategy: 'builder' }, { name: '丙', strategy: 'cooperative' }];
  const w1 = E.create({ seed: 7, survivors: design }); await E.runUntil(w1, P.rulePolicy(w1), 48);
  const w2 = E.create({ seed: 7, survivors: design }); await E.runUntil(w2, P.rulePolicy(w2), 48);
  ok(strip(w1) === strip(w2), '同种子、同策略跑 48 小时，世界状态逐字节一致');
  const w3 = E.create({ seed: 8, survivors: design }); await E.runUntil(w3, P.rulePolicy(w3), 48);
  ok(strip(w1) !== strip(w3), '换种子结果不同');
  ok(w1.island.hour === 48 && w1.survivors.every(s => s.body.alive), '三人连续跑完 2 个模拟日（共享同一时钟）');

  section('3 存档中途恢复');
  {
    const a = E.create({ seed: 11, survivors: design }); await E.runUntil(a, P.rulePolicy(a), 30);
    const b = E.restore(E.serialize(a));
    const full = E.create({ seed: 11, survivors: design }); await E.runUntil(full, P.rulePolicy(full), 60);
    await E.runUntil(b, P.rulePolicy(b), 60);
    ok(strip(b) === strip(full), '第 30 小时存档→恢复→继续到 60 小时，与一口气跑完完全一致');
    let bad = false; try { E.restore('{"version":"x"}'); } catch { bad = true; }
    ok(bad, '版本不匹配的存档被拒绝');
  }

  section('4 多人共享资源');
  {
    const site = M.D.sites.find(x => x.id === '02'); // 北侧椰果点
    const pos = [site.east_m, site.north_m];
    const w = E.create({ seed: 3, survivors: [{ name: 'A', pos }, { name: 'B', pos }] });
    const pool = w.island.sites.find(x => x.id === '02').pools[0];
    const before = pool.amount;
    const always = () => ({ action: { type: 'forage', target: '椰果' } });
    await E.runUntil(w, always, 12);
    const got = w.survivors.reduce((a, s) => a + (s.stats.harvested.R03 || 0), 0);
    ok(got > 0 && got <= before + 1, `两人在同一椰果点共采 ${got} 个，没有超过存量+再生`);
    ok(Math.abs(w.island.ledger.harvest.R03 - got) < 1e-9, '岛屿采集账本与两人物品增量一致（一份库存）');
    ok(w.survivors.some(s => s.memory.events.some(e => /采光|没有收获/.test(e.text))), '库存不足时有人采不到（先到先得）');
    const pA = w.survivors[0].memory.places.find(x => x.site === '02');
    const emptyNow = pool.amount <= 1e-9;
    ok(pA && (emptyNow ? /椰果已采光/.test(pA.name) && !/^地点\d+：[^（]*椰果/.test(pA.name) : /椰果/.test(pA.name)), `记得的地点按亲眼所见更新：${pA && pA.name}`);
    const num = pA.name.match(/^地点\d+/)[0];
    const goRes = E.resolve(w, w.survivors[0], { type: 'goto', place: num + '：枯木、草叶纤维、椰果地带' });
    ok(!/不记得/.test(goRes.reason || ''), '地点标签改了以后，用旧名字或编号仍能前往');
    const w0 = E.create({ seed: 3, survivors: [{ name: 'A' }, { name: 'B' }] });
    const say = (s) => ({ action: s.name === 'A' ? { type: 'say', text: '这边有椰果' } : { type: 'rest', hours: 0.25 } });
    await E.step(w0, say);
    const pB = E.perceive(w0, w0.survivors[1]);
    ok(/A：“这边有椰果”/.test(pB.text), '附近的人能听到说话');
    ok(/A在.+约\d+米/.test(pB.text), '能看到附近的人和相对方位');
  }

  section('5 感知边界');
  {
    const w = E.create({ seed: 5, survivors: [{ name: 'A' }] });
    const t = E.perceive(w, w.survivors[0]).text;
    ok(!/R0\d|W0\d|-?\d+\.\d+\s*,|库存|east_m|north_m|\d+ ?kcal/.test(t), '角色文字里没有资源编号、坐标、精确库存或热量');
    ok(/【眼前】/.test(t) && /【身体】/.test(t) && /【记得的地点】/.test(t), '角色文字包含眼前、身体、记得的地点');
  }

  section('6 AI 动作翻译与回放');
  {
    const p = P.parseAction('好的。{"想法":"先找水","action":{"type":"move","direction":"左前","distance_m":40}}');
    ok(p.action.type === 'move' && p.thought === '先找水', '能从模型回复里取出标准动作 JSON');
    let calls = 0, sawHistory = false, sawNote = false;
    const fakeFetch = async (url, opt) => {
      calls++; const body = JSON.parse(opt.body); const sys = body.messages[0].content, last = body.messages[body.messages.length - 1].content;
      if (calls === 1) ok(/标准动作|action 只能是/.test(sys) && /【眼前】/.test(last) && body.temperature === 0, '发给模型的是角色文字+标准动作说明，温度为0');
      if (body.messages.some(m => m.role === 'assistant')) sawHistory = true;
      if (/我自己记下的笔记/.test(last) && /南边可能有水/.test(last)) sawNote = true;
      if (calls === 2) return { ok: false, status: 429, json: async () => ({}) };
      const bad = calls % 5 === 0 || (calls % 7 === 0) || (calls % 7 === 1 && calls > 7);
      const content = bad ? '乱写' : '{"想法":"走走","记下":"南边可能有水","action":{"type":"move","direction":"前","distance_m":30}}';
      return { ok: true, json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) };
    };
    const w = E.create({ seed: 9, survivors: [{ name: 'AI', ai: true }, { name: '规则', strategy: 'passive' }] });
    const pol = P.llmPolicy({ endpoint: 'http://local', apiKey: 'x', model: 'fake', fetchImpl: fakeFetch });
    ctx.setTimeout = (f) => setTimeout(f, 0);
    await E.runUntil(w, pol, 6);
    ok(w.decisions.some(d => d.source === 'llm:fake') && w.decisions.some(d => d.source.startsWith('fallback')), 'AI 正常回答被采用；格式错误重试一次仍失败时改用规则策略并记下原因');
    ok(w.decisions.some(d => d.source === 'rule:passive'), '同一局里 AI 与规则求生者可以混合');
    ok(sawHistory, 'AI 求生者能看到自己前几轮的经历（对话记忆）');
    ok(sawNote && w.survivors[0].memory.notes.length > 0, 'AI 写下的笔记存进自己的长期记忆，以后每轮都能看到');
    ok(w.decisions.filter(d => d.sid === 'S1').every(d => d.usage), '每次 AI 决策都记录 token 用量');
    {
      let n = 0, sawDisabled = false, secondMax = 0;
      const f2 = async (url, opt) => { n++; const b = JSON.parse(opt.body);
        if (n === 1) return { ok: true, json: async () => ({ choices: [{ message: { content: '', reasoning_content: '想了很久……' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 800 } }) };
        sawDisabled = !!(b.thinking && b.thinking.type === 'disabled'); secondMax = b.max_tokens;
        return { ok: true, json: async () => ({ choices: [{ message: { content: '{"想法":"喝水","action":{"type":"rest","hours":1}}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20 } }) }; };
      const w2 = E.create({ seed: 4, survivors: [{ name: 'AI', ai: true }] });
      await E.step(w2, P.llmPolicy({ endpoint: 'https://api.deepseek.com/v1/chat/completions', apiKey: 'x', model: 'deepseek-chat', maxTokens: 800, fetchImpl: f2 }));
      const d = w2.decisions[0];
      ok(d.source === 'llm:deepseek-chat' && sawDisabled && secondMax >= 2400 && d.usage.calls === 2, '输出上限被思考用光、正文为空时：自动关闭思考并提高上限重发，不再作废这一步');
    }
    const r = E.create({ seed: 9, survivors: [{ name: 'AI', ai: true }, { name: '规则', strategy: 'passive' }] });
    await E.runUntil(r, P.replayPolicy(w.decisions), 6);
    const sig = x => JSON.stringify([x.island, x.survivors.map(s => [s.pos, s.body, s.inventory])]);
    ok(sig(r) === sig(w), '用记录的决策回放，不再调用模型也能得到完全相同的结果');
  }

  section('7 批量实验与导出');
  {
    const out = await X.runBatch({ seeds: [1, 2], groups: [['passive'], ['forager'], ['forager', 'cooperative']], hours: 24 * 6 });
    ok(out.rows.length === 2 * (1 + 1 + 2), '每局每人一行结果');
    const agg = X.aggregate(out.rows);
    const pas = agg.find(a => a.strategy.startsWith('passive')), forg = agg.find(a => a.strategy === 'forager｜单人');
    ok(pas && forg && forg.mean_survived_h > pas.mean_survived_h, `觅食型平均存活（${forg && forg.mean_survived_h}h）长于原地等待型（${pas && pas.mean_survived_h}h）`);
    const csv = E.toCSV(out.rows);
    ok(csv.startsWith('﻿') && /survived_hours/.test(csv) && /death_cause/.test(csv), 'CSV 带 BOM（Excel 不乱码），含存活时长和死因');
    ok(out.timelines.length > 0 && 'thirst' in out.timelines[0], '逐小时身体时间线可导出');
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：\n- ' + failures.join('\n- ')); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
