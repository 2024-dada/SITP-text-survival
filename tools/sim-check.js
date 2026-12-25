/* 多人共享世界模拟的自动检查。运行：node tools/sim-check.js
   检查：身体会致死、同种子结果完全一致、存档中途恢复后结果一致、多人共享同一份资源（先到先得、不会多扣）、
   AI 回答解析与回放复现、感知文字不泄露精确库存/坐标、批量实验导出。 */
'use strict';
const load = require('./sim-load.cjs');
const ctx = load();
const { SimEngine: E, SimPolicies: P, SimExperiment: X, SimBody: B, SimRules: R, IslandModel: M } = ctx;
const D = ctx.ISLAND_DATA;
if (!P.ACTION_GUIDE.includes('文字字段自由表达') || !P.ACTION_GUIDE.includes('记忆写完整'))
  throw Error('格式输出应支持自然完整表达');
const completeNote = '地点记录'.repeat(100)+'头顶树冠完整结束';
for (const parser of ['parseFree','parseAction']) {
  const parsed=P[parser](JSON.stringify({想法:'思考'.repeat(200)+'完整结束',记下:completeNote,做什么:'休息',action:{type:'rest',hours:1}}));
  if (parsed.note!==completeNote || !parsed.thought.endsWith('完整结束')) throw Error(parser+' 截断日志');
}
// 验证审核参数进入身体的实际字段，并能改变后续消耗与行动能力。
{
  const review={decision:'approved',explanation:'模拟设定',role:'我会谨慎行动',body:{endurance:30,fatigue:0.3,injury:0.2,waterDeficit:1,sleepPressure:0.7,liverGlycogen:40,muscleGlycogen:45},impacts:['改变身体状态']};
  const body=B.create();
  B.applyCharacter(body,review);
  if (B.read(body,'metabolic.vo2max_ml_kg_min')!==30 || body.water_deficit_L!==1 || body.injury!==20 || body.fatigue!==30 || !(B.capacity(body)<B.capacity(B.create()))) throw Error('审核参数未影响身体结算');
  const restored=JSON.parse(JSON.stringify(body));
  if (restored.characterApplied.endurance!==30) throw Error('身体参数未保存');
  if (body.sleep_pressure!==0.7 || body.liver_glycogen_g!==40 || body.muscle_glycogen_pct!==45 || !(B.hunger(body)>B.hunger(B.create()))) throw Error('睡眠与糖原未接入');
  let blocked=0;
  for(const a of [{...review,decision:'rejected'}, {...review,body:{...review.body,endurance:10000}}, {...review,body:{...review.body,magic:1}}, {...review,explanation:'{乱七八糟的JSON}'}]) {
    try { B.applyCharacter(B.create(),a); } catch { blocked++; }
  }
  if (blocked!==4) throw Error('角色审核未拦截非法参数或技术数据混入正文');
  const detailed={...review,explanation:'解释人物影响。'.repeat(80),role:'我了解常见绳结的用途。'.repeat(80),impacts:Array.from({length:6},()=> '说明做法与限制。'.repeat(30))};
  if(ctx.SimCharacter.validate(detailed).explanation!==detailed.explanation) throw Error('完整解释不应被字数或条数限制拒绝或截断');
  const looseProse={...review,explanation:'体能 endurance: 默认即可，按模拟设定理解。'};
  if(ctx.SimCharacter.validate(looseProse).explanation!==looseProse.explanation) throw Error('正常中文夹带字段说明不应被审核过滤误杀');
  const wrapped=P.parseJSONObject('审核如下：\n{"decision":"approved","explanation":"可采用。","role":"我是普通人。","body":{"endurance":46.9,"fatigue":0,"injury":0,"waterDeficit":0,"sleepPressure":0.2,"liverGlycogen":100,"muscleGlycogen":100},"impacts":["无额外影响。"]}');
  if(wrapped.decision!=='approved') throw Error('审核回复应能从带前言的文本中提取 JSON');
  try { B.applyCharacter(body,review);throw Error('重复应用'); } catch(e) {if(e.message==='重复应用')throw e;}
  const normal=B.create();
  const env={temperature:25,rain:0,daylight:true};
  B.step(body,0.25,env,{met:4,mode:'walk'},0.25);
  B.step(normal,0.25,env,{met:4,mode:'walk'},0.25);
  if (body.gait_speed_m_s===normal.gait_speed_m_s || B.read(body,'metabolic.vo2max_ml_kg_min')!==30) throw Error('身体差异未持续结算');
}
let pass = 0, fail = 0; const failures = [];
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; failures.push(m); console.log('  FAIL ' + m); } };
const section = t => console.log('\n## ' + t);
const strip = w => { const j = JSON.parse(E.serialize(w)); return JSON.stringify(j); };

(async () => {
  section('1 身体模型');
  {
    const b = B.create();
    for (let i = 0; i < 4 * 24 * 7 && b.alive; i++) B.step(b, 0.25, { temperature: 28, rain: 0, daylight: true, sheltered: false }, { met: 1.3, mode: 'rest' }, i / 4);
    ok(!b.alive && b.death_cause === '脱水', `不喝水静息于28℃会脱水死亡（${b.death_hour} 小时）`);
    ok(b.death_hour > 72 && b.death_hour < 168, `脱水致死时间落在 3–7 天（身体模型 v1：热环境断水约 3 天，凉爽处可更久）`);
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

  section('4b 互相走近与礁岸提示');
  {
    const c = M.D.sites.find(x => x.id === '01'), a = [c.east_m, c.north_m], b = [c.east_m + 60, c.north_m];
    const w = E.create({ seed: 4, survivors: [{ name: 'A', pos: a }, { name: 'B', pos: b }] });
    const d0 = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const meet = s => ({ action: { type: 'approach', person: s.name === 'A' ? 'B' : 'A' } });
    for (let i = 0; i < 4; i++) await E.step(w, meet);
    const [A, Bv] = w.survivors, d1 = Math.hypot(A.pos[0] - Bv.pos[0], A.pos[1] - Bv.pos[1]);
    ok(d1 < d0 / 3, `两人同时互相走近会在中间会合（${Math.round(d0)}→${Math.round(d1)} 米），不再交换位置`);
    const shore = M.D.sites.find(x => x.stocks && x.stocks.some(k => k.resource === 'R06') && M.inside([x.east_m, x.north_m]));
    const ws = E.create({ seed: 4, survivors: [{ name: 'C', pos: [shore.east_m, shore.north_m] }] });
    let found = null;
    for (let i = 0; i < 96 && !found; i++) { const t = E.perceive(ws, ws.survivors[0]).text; if (/贝类（(天黑看不清礁岸|潮水盖着礁岸)，现在采不了）/.test(t)) found = t; await E.step(ws, () => ({ action: { type: 'rest', hours: 0.25 } })); }
    ok(!!found, '天黑或涨潮时，脚边的贝类标明“现在采不了”');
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
      const content = bad ? '乱写' : JSON.stringify({想法:'走走',记下:'南边可能有水'+completeNote,action:{type:'move',direction:'前',distance_m:30}});
      return { ok: true, json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) };
    };
    const w = E.create({ seed: 9, survivors: [{ name: 'AI', ai: true }, { name: '规则', strategy: 'passive' }] });
    const pol = P.llmPolicy({ endpoint: 'http://local', apiKey: 'x', model: 'fake', fetchImpl: fakeFetch });
    ctx.setTimeout = (f) => setTimeout(f, 0);
    await E.runUntil(w, pol, 6);
    ok(w.decisions.some(d => d.source === 'llm:fake') && w.decisions.some(d => d.source.startsWith('fallback')), 'AI 正常回答被采用；格式错误重试一次仍失败时改用规则策略并记下原因');
    ok(w.decisions.some(d => d.source === 'rule:passive'), '同一局里 AI 与规则求生者可以混合');
    ok(sawHistory, 'AI 求生者能看到自己前几轮的经历（对话记忆）');
    ok(w.decisions.some(d=>d.note.endsWith('头顶树冠完整结束')), '长笔记完整写入决策记录');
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
    {   // v7.9.2：勾选“让模型先思考”（同济）
      const bodies = [];
      const f3 = async (url, opt) => { const b = JSON.parse(opt.body); bodies.push(b);
        const forcedCall = b.reasoning_effort === 'none';
        if (!forcedCall) return { ok: true, json: async () => ({ choices: [{ message: { content: '', reasoning_content: `第${bodies.length}次：很渴。去开椰果。去开椰果。去开椰果。去开椰果。` }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 4000 } }) };
        return { ok: true, json: async () => ({ choices: [{ message: { content: '{"想法":"按刚才想的休息","action":{"type":"rest","hours":0.25}}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20 } }) }; };
      const w3 = E.create({ seed: 4, survivors: [{ name: 'AI', ai: true }] });
      const pol3 = P.llmPolicy({ endpoint: 'https://agi.tongji.edu.cn/v1/chat/completions', apiKey: 'x', model: 'DeepSeek-V4.1-Flash', maxTokens: 800, thinking: true, fetchImpl: f3 });
      for (let i = 0; i < 5; i++) await E.step(w3, pol3);
      const d = w3.decisions[0], first = bodies[0], forced = bodies[1], lastThink = bodies[bodies.length - 2];
      ok(first.max_tokens >= 4000 && first.reasoning_effort === undefined, '勾选思考时同济不关思考，输出上限放大到 4000');
      ok(d.forced && /很渴/.test(d.reasoning) && d.action.type === 'rest' && /你刚才的思考如下/.test(forced.messages[forced.messages.length - 1].content), '思考用光上限时：把思考交回给它、关思考再要一次动作，思考写进决策记录');
      ok((forced.messages[forced.messages.length - 1].content.match(/去开椰果。/g) || []).length === 2, '交回的思考去掉了反复重复的句子');
      const mem = lastThink.messages[lastThink.messages.length - 1].content;
      ok(/【我最近几步的思考（更早的已删掉）】/.test(mem) && (mem.match(/^第[\d.]+小时：/gm) || []).length === 3 && !/第1次/.test(mem), '最近 3 步的思考带进下一步，更早的自动删掉');
      // v7.9.4：导出训练数据时，输入与当时发给模型的一字不差，回答前面带 <think> 思考
      const ex = await P.trainingExamples({ seed: 4, maxHours: w3.maxHours, survivors: [{ name: 'AI', ai: true }], decisions: w3.decisions });
      const live = bodies.filter(b => b.reasoning_effort !== 'none').map(b => b.messages);
      ok(ex.length === 5 && ex.every((e, i) => JSON.stringify(e.messages.slice(0, -1)) === JSON.stringify(live[i])), '开思考的局导出训练数据：每步输入（含思考记忆）与当时发给模型的完全一致');
      ok(ex.every(e => /^<think>\n第\d+次：很渴/.test(e.messages[e.messages.length - 1].content) && e.meta.thinking && e.meta.forced), '导出的回答前面带 <think> 思考，并标出是否是被逼出的结论');
    }
    {
      // v8.0.0 自由模式：求生者只说一句话，裁判（单独的连接）翻成固定动作；清单外的事交 referee-v1
      const sv = [], jd = [], talks = [];
      const fs = async (url, opt) => { const b = JSON.parse(opt.body); sv.push(b); const say = sv.length === 1 ? '坐下来歇一会儿' : '用纤维搓一根绳子';
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ 想法: '先缓一缓', 记下: '', ...(sv.length === 1 ? { 计划: '先摸清四周，再搭集雨器' } : {}), 做什么: say }) } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }) }; };
      const fj = async (url, opt) => { const b = JSON.parse(opt.body); jd.push(b); const u = b.messages[b.messages.length - 1].content;
        const out = /动作翻译员/.test(b.messages[0].content) ? (/歇/.test(u) ? { 理由: '就是休息', 类别: '固定', action: { type: 'rest', hours: 0.5 } } : { 理由: '清单里没有搓绳', 类别: '自由' })
          : { feasible: false, reason: '身上没有纤维', verb: '搓绳', hours: 0.5, met: 1.5, where: 'any' };
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }) }; };
      const wf = E.create({ seed: 5, survivors: [{ name: 'AI', ai: true }] });
      const pf = P.llmPolicy({ endpoint: 'https://api.deepseek.com/v1/chat/completions', apiKey: 'a', model: 'S', freeform: true, fetchImpl: fs, onTalk: t => talks.push(t),
        judgeConn: { endpoint: 'https://agi.tongji.edu.cn/v1/chat/completions', apiKey: 'b', model: 'J', fetchImpl: fj } });
      for (let i = 0; i < 8 && wf.decisions.length < 2; i++) await E.step(wf, pf);
      const [d1, d2] = wf.decisions;
      ok(!/"type":"move"/.test(sv[0].messages[0].content) && /做什么/.test(sv[0].messages[0].content), '自由模式：求生者看不到动作清单，只回答一句“做什么”');
      ok(d1 && d1.action.type === 'rest' && d1.intent === '坐下来歇一会儿' && d1.translated === 'fixed' && jd[0].model === 'J', '裁判用自己的连接，把清单里有的事翻成固定动作，照规则结算');
      ok(d2 && d2.action.type === 'improvise' && /搓/.test(d2.action.intent) && wf.rules_tag === P.FREE_TAG, '清单外的事交给 referee-v1 裁决，这一局标成 ' + P.FREE_TAG);
      ok(talks.some(t => t.from === 'survivor' && t.to === 'judge') && talks.some(t => t.from === 'judge' && /裁决/.test(t.text)), '求生者与裁判的来往都发到沟通框');
      const exf = await P.trainingExamples({ seed: 5, maxHours: wf.maxHours, survivors: [{ name: 'AI', ai: true }], decisions: wf.decisions, rules_tag: wf.rules_tag });
      const lastIn = m => m.messages[m.messages.length - 1].content;
      ok(/【我的生存计划】还没定/.test(lastIn(sv[0])) && /【我的生存计划】先摸清四周，再搭集雨器/.test(lastIn(sv[1])) && d1.plan && wf.survivors[0].plan === '先摸清四周，再搭集雨器', '自由模式：求生者定下的生存计划记住，以后每一步都给它看');
      ok(exf.length === 2 && JSON.stringify(exf[1].messages.slice(0, -1)) === JSON.stringify(sv[1].messages) && /"计划":"先摸清四周/.test(exf[0].messages[2].content), '导出训练数据时计划也一模一样带上');
      ok(exf.length === 2 && JSON.stringify(exf[0].messages.slice(0, -1)) === JSON.stringify(sv[0].messages) && /"做什么":"坐下来歇一会儿"/.test(exf[0].messages[2].content), '自由模式的局导出训练数据：输入与当时一致，回答是那句“做什么”');
    }
    const r = E.create({ seed: 9, survivors: [{ name: 'AI', ai: true }, { name: '规则', strategy: 'passive' }] });
    await E.runUntil(r, P.replayPolicy(w.decisions), 6);
    const sig = x => JSON.stringify([x.island, x.survivors.map(s => [s.pos, s.body, s.inventory])]);
    ok(sig(r) === sig(w), '用记录的决策回放，不再调用模型也能得到完全相同的结果');
  }

  section('6c 研究者喊话、反思经验与复盘');
  {
    const w = E.create({ seed: 8, survivors: [{ name: 'A', ai: true, lessons: '- 渴了先找椰果' }, { name: 'B', strategy: 'forager' }] });
    ok(w.survivors[0].lessons.includes('椰果') && !w.survivors[1].lessons, 'AI 求生者可以带上一局的经验（规则求生者不带）');
    const msgs = P.buildMessages(w.survivors[0], E.perceive(w, w.survivors[0]));
    ok(/之前几局之后自己总结的经验[\s\S]*渴了先找椰果/.test(msgs[0].content), '经验写进 AI 的系统说明');
    E.instruct(w, '', '注意找水');
    ok(/研究者（岛外传来的声音）：“注意找水”/.test(E.perceive(w, w.survivors[1]).text) && w.instructions.length === 1, '研究者的话出现在每个人的【听到】里，并记下时刻');
    await E.runUntil(w, P.rulePolicy(w), 24);
    const V = ctx.SimReview, rows = V.summaryRows(w);
    ok(rows.length === 2 && rows.every(r => typeof r.water_in_L === 'number'), '复盘汇总每人一行');
    const dr = V.decisionRows(w, 'S2');
    ok(dr.length === w.decisions.filter(d => d.sid === 'S2').length && dr.some(r => r.result), '决策时间线逐步对应结果');
    ok(/<svg[\s\S]*polyline/.test(V.chartSVG(w, 'S2')), '身体曲线可画出');
    ok(/多人岛屿实验复盘/.test(V.reportHTML(w, { A: '- 测试' })) && V.reportHTML(w).includes('注意找水'), '复盘报告含汇总、研究者的话');
    ok(V.cleanLessons('好的：\n1. 先找椰果\n- 别在涨潮时去礁岸\n总结完毕') === '- 先找椰果\n- 别在涨潮时去礁岸', '反思只保留经验条目');
    const msg = V.reflectionMessages(w, w.survivors[0]);
    ok(msg.length === 2 && /第一人称/.test(msg[0].content) && /结局/.test(msg[1].content), '反思请求包含这一局的结局与经过');
  }

  section('6d 本地模型（Ollama）与训练数据');
  {
    const pa = P.parseAction;
    ok(pa('<think>先想想……{"x":1}</think>\n```json\n{"想法":"渴了","action":{"type":"forage","target":"椰果"}}\n```').action.target === '椰果', '去掉 <think> 思考段和代码块后能解析');
    ok(pa('好的，{"想法":"走","action":{"type":"move","direction":"前","distance_m":100,},} 以上').action.distance_m === 100, '结尾多余逗号能容错');
    ok(pa('{“想法”：“休息”，“action”：{“type”：“rest”，“hours”：1}}').action.type === 'rest', '中文引号和冒号能容错');
    ok(pa('{"想法":"喝","action":{"type":"喝水","source":"岩池"}}').action.type === 'drink', '中文动作名映射到标准动作');
    ok(pa('{"想法":"睡","action":{"type":"sleep","hours":2}').action.type === 'sleep', '回复被截断时补齐括号');
    ok(P.isLocalEndpoint('http://127.0.0.1:11434/v1/chat/completions') && P.isLocalEndpoint('http://localhost:11434/v1') && !P.isLocalEndpoint('https://api.deepseek.com/v1'), '识别本机地址');
    ok(P.detectProvider('sk-or-v1-abc').base === 'https://openrouter.ai/api/v1' && P.detectProvider('gsk_x').base === 'https://api.groq.com/openai/v1' && P.detectProvider('mgk_1').base === 'https://api.modelgo.ai/v1' && P.detectProvider('sk-0123456789abcdef0123').base === 'https://api.deepseek.com/v1' && !P.detectProvider('abc'), '按 Key 开头自动识别运营商地址（v7.1 恢复）');
    const seen = [];
    const fake = async (url, init) => { const b = JSON.parse(init.body); seen.push({ b, auth: init.headers.Authorization }); if (seen.length === 1) return { ok: false, status: 400 }; return { ok: true, json: async () => ({ choices: [{ message: { content: '<think></think>{"想法":"ok","action":{"type":"rest","hours":1}}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) }; };
    const call = P.makeCaller({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'qwen3:8b', apiKey: '', native: false, fetchImpl: fake });
    const r = await call([{ role: 'user', content: '现在你要做什么？' }]);
    ok(call.local && r.local && !seen[0].auth, '本地调用不带 Key、标记为本地');
    ok(seen[0].b.reasoning_effort === 'none' && seen[0].b.response_format && /\/no_think$/.test(seen[0].b.messages[0].content), 'Qwen3 本地调用关闭思考并要求 JSON');
    ok(seen.length === 2 && !('reasoning_effort' in seen[1].b), '服务不认识这些参数（400）时去掉参数重试');
    ok(P.parseAction(r.text).action.type === 'rest', '本地回复可解析');
    ok(seen[0].b.temperature === 0.7 && seen[0].b.top_p === 0.8, '本地小模型不用贪心解码（温度 0.7，防复读）');
    {
      const nat = [];
      const fakeN = async (url, init) => { const b = JSON.parse(init.body); nat.push({ url, b }); return { ok: true, status: 200, json: async () => ({ message: { role: 'assistant', content: '{"想法":"渴","action":{"type":"forage","target":"椰果"}}' }, prompt_eval_count: 900, eval_count: 30, done_reason: 'stop' }) }; };
      const cn = P.makeCaller({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'qwen3:8b', apiKey: '', fetchImpl: fakeN });
      const rn = await cn([{ role: 'user', content: '现在你要做什么？' }]);
      const o = nat[0].b.options || {};
      ok(nat[0].url === 'http://127.0.0.1:11434/api/chat' && nat[0].b.think === false && nat[0].b.format === 'json' && nat[0].b.stream === false, '本机 Ollama 走原生 /api/chat：think:false、format:json');
      ok(o.temperature === 0.7 && o.top_k === 20 && o.repeat_penalty === 1.1 && o.num_ctx === 8192, '采样参数放进 options（温度、top_k、repeat_penalty、num_ctx 真正生效）');
      ok(rn.usage.prompt_tokens === 900 && P.parseAction(rn.text).action.target === '椰果' && /ollama-native/.test(cn.settings().api), '原生接口的回答和 tokens 能读出，设置可记入导出');
      const fb = []; const fake404 = async (url, init) => { fb.push(url); if (/api\/chat/.test(url)) return { ok: false, status: 404 }; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"action":{"type":"rest","hours":1}}' }, finish_reason: 'stop' }] }) }; };
      const c404 = P.makeCaller({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'qwen3:8b', fetchImpl: fake404 });
      await c404([{ role: 'user', content: 'x' }]);
      ok(fb.length === 2 && /v1\/chat\/completions/.test(fb[1]), '原生接口不可用时退回 /v1');
    }
    {
      const w2 = E.create({ seed: 86, maxHours: 48, survivors: [{ name: '甲', ai: true, strategy: 'forager' }] });
      const s2 = w2.survivors[0];
      const txt = E.perceive(w2, s2).text;
      const back = (txt.match(/身后：[\s\S]*?(?=\n左侧：|$)/) || [''])[0];
      ok(!/正前方|右前方|左前方/.test(back) && !/正前方|右前方|左前方/.test((txt.match(/右侧：[\s\S]*?(?=\n身后：)/) || [''])[0]), '侧面和身后那几段的方向换成相对自己身体的说法');
      const lab = s2.memory.places[0].name;
      const g = E.resolve(w2, s2, { type: 'goto', place: lab });
      ok(!g.ok && /已经在/.test(g.reason), '前往脚下这个地点时说明“已经在这里”');
      s2.memory.events.push({ hour: 1, text: '向右前走失败：走到水边，前面是海，只能停下。' }, { hour: 1.25, text: '向右前走失败：走到水边，前面是海，只能停下。' }, { hour: 1.5, text: '向右前走失败：走到水边，前面是海，只能停下。' });
      const pf = E.perceive(w2, s2);
      ok(/【注意】刚才同样的做法已经连续3次都失败了/.test(pf.text) && pf.text.split('\n')[2].startsWith('【注意】') && pf.facts.stuck, '同一件事连续失败 3 次：提醒放在感知最上面，并可触发规则接管');
    }
    // 训练数据：用一个“假模型”跑一小局，再按决策记录重放导出
    const mk = () => async (url, init) => { const b = JSON.parse(init.body); const t = b.messages[b.messages.length - 1].content; const thirsty = /口渴|渴/.test(t); const content = JSON.stringify({ 想法: thirsty ? '去找水' : '歇一下', 记下: '', action: { type: 'rest', hours: 0.5 } }); return { ok: true, json: async () => (/api\/chat/.test(url) ? { message: { content }, prompt_eval_count: 1, eval_count: 1 } : { choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) }; };
    const w = E.create({ seed: 7, maxHours: 48, survivors: [{ name: '甲', ai: true, strategy: 'forager' }, { name: '乙', strategy: 'forager' }] });
    const llm = P.llmPolicy({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'qwen3:8b', apiKey: '', fetchImpl: mk() }), rule = P.rulePolicy(w);
    const livePercepts = [];
    await E.runUntil(w, (s, p, c) => { if (s.ai) livePercepts.push(p.text + '\n\n现在你要做什么？'); return s.ai ? llm(s, p, c) : rule(s, p, c); }, 6);
    const nLLM = w.decisions.filter(d => /^llm:/.test(d.source)).length;
    const rec = { seed: w.seed, maxHours: w.config.maxHours, survivors: w.survivors.map(s => ({ id: s.id, name: s.name, strategy: s.strategy, ai: s.ai, persona: s.persona })), decisions: w.decisions };
    const ex = await P.trainingExamples(rec);
    ok(nLLM > 3 && ex.length === nLLM, `每个模型亲自做的决定导出一条样本（${ex.length}/${nLLM}）`);
    const m = ex[2] && ex[2].messages;
    ok(m && m[0].role === 'system' && m[m.length - 1].role === 'assistant' && m.length === 1 + 2 * 2 + 2, '样本含系统设定、之前几轮经历、此刻感知和回答');
    ok(ex.every((x, i) => x.messages[x.messages.length - 2].content === livePercepts[i]) && JSON.parse(m[m.length - 1].content).action.type === 'rest', '重放还原的感知与当时模型看到的一字不差，回答是当时的 JSON');
    const line = P.toJSONL(ex).split('\n')[0];
    ok(JSON.parse(line).messages && !('meta' in JSON.parse(line)), 'JSONL 每行一个 {"messages":[...]}');
  }

  section('6e 规则审查修正：并发建造、途中死亡、途中位置、信息边界');
  {
    const camp = D.sites.find(x => x.id === '01');
    const w = E.create({ seed: 5, maxHours: 48, survivors: [{ name: '甲', strategy: 'forager' }, { name: '乙', strategy: 'forager' }] });
    for (const sv of w.survivors) { sv.pos = [camp.east_m, camp.north_m]; sv.inventory = { wood: 3, fiber: 2 }; }
    await E.runUntil(w, () => ({ type: 'build_collector' }), 3.25);
    const used = w.survivors.filter(sv => !(sv.inventory.wood > 0));
    ok(w.island.collector && used.length === 1, `两人同时搭集雨器：只建成一个、只扣一份材料（扣了 ${used.length} 份）`);
    ok(w.survivors.some(sv => sv.memory.events.some(e => /正在这里搭集雨器/.test(e.text))), '后到的人被告知“别人正在这里搭”');
    {
      const camp1 = sv => sv.memory.places.find(p => p.site === '01');
      ok(w.survivors.every(sv => camp1(sv) && /有集雨器/.test(camp1(sv).name) && !/候选营地/.test(camp1(sv).name)), '集雨器建成后，记得的营地标成“有集雨器”，不再是“候选营地”（RSI-01）');
      const sv = w.survivors[0]; const before = camp1(sv).name;
      sv.pos = [camp.east_m + 200, camp.north_m]; w.island.water.W02 = 2; E.perceive(w, sv);
      ok(camp1(sv).name === before, '离开营地后，标签保持上次亲眼看到的状态，不显示远处实时水量');
      ok(E.perceive(w, sv).text.includes(before), '【记得的地点】里能看到这个标签');
    }
    {   // v7.9.1：材料差一点时不再被四舍五入成“够了”
      const w3 = E.create({ seed: 5, maxHours: 4, survivors: [{ name: '丁', strategy: 'forager' }] });
      const sv = w3.survivors[0]; sv.pos = [camp.east_m, camp.north_m]; sv.inventory = { wood: 2.98, fiber: 2 };
      ok(/枯木2\.98kg/.test(E.perceive(w3, sv).text), '身上 2.98kg 枯木显示成 2.98kg，不显示成 3kg');
      await E.runUntil(w3, () => ({ type: 'build_collector' }), 0.25);
      ok(sv.memory.events.some(e => /身上有枯木2\.98kg/.test(e.text)), '材料不够时说清身上实际有多少');
    }

    let returned = 0, tried = 0;
    for (const sd of [5, 6, 7, 8, 9, 10]) {
      const w2 = E.create({ seed: sd, maxHours: 48, survivors: [{ name: '丙', strategy: 'forager' }] });
      const sv = w2.survivors[0];
      const site = D.sites.find(x => w2.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R03' && p.amount > 2) && M.inside([x.east_m, x.north_m]));
      sv.pos = [site.east_m, site.north_m];
      const pool = () => w2.island.sites.find(y => y.id === site.id).pools.find(p => p.resource === 'R03').amount;
      const before = pool(); B.setWaterDeficit(sv.body, B.LETHAL_WATER_L - 0.02);
      await E.runUntil(w2, () => ({ type: 'forage', target: '椰果' }), 1);
      tried++; if (!sv.body.alive && pool() === before && !(sv.inventory.coconut > 0)) returned++;
    }
    ok(returned === tried, `采到一半死亡：占用的椰果放回原处，不会凭空消失（${returned}/${tried}）`);

    const w3 = E.create({ seed: 3, maxHours: 48, survivors: [{ name: '走', strategy: 'forager' }, { name: '看', strategy: 'passive' }] });
    const [a3, b3] = w3.survivors, start = a3.pos.slice();
    let dir = null;
    for (const d of ['前', '右', '后', '左', '右前', '左前', '右后', '左后']) { const r = E.resolve(w3, a3, { type: 'move', direction: d, distance_m: 1500 }); if (r.ok && r.hours >= 0.5) { dir = d; break; } }
    let once = false;
    await E.runUntil(w3, sv => sv === a3 && !once ? (once = true, { type: 'move', direction: dir, distance_m: 1500 }) : { type: 'rest', hours: 0.25 }, 0.25);
    const mid = Math.hypot(a3.pos[0] - start[0], a3.pos[1] - start[1]);
    ok(dir && a3.busy_until > 0.25 && mid > 50, `走长路时每 15 分钟更新到途中位置（还在路上，已离开出发点 ${Math.round(mid)} 米）`);
    const back = [start[0] - a3.pos[0], start[1] - a3.pos[1]], bl = Math.hypot(...back);
    b3.pos = [a3.pos[0] + back[0] / bl * 40, a3.pos[1] + back[1] / bl * 40];   // 在他身后 40 米
    const r3 = E.resolve(w3, b3, { type: 'approach', person: '走' });
    const kk = Math.round((w3.island.hour - a3.current.start) / 0.25), ahead = a3.current.res.track[kk] || a3.current.res.moveTo;
    ok(r3.ok && /跟上/.test(r3.verb) && r3.hours <= 0.25 + 1e-9 && Math.hypot(r3.moveTo[0] - ahead[0], r3.moveTo[1] - ahead[1]) < 5, '跟着正在走的人：一路看着他走 15 分钟（跟到他 15 分钟后的位置），不会知道他最终去哪');
  }

  section('6f 小模型原地打转：提醒与可选的规则接管');
  {
    const w = E.create({ seed: 86, maxHours: 48, survivors: [{ name: '甲', ai: true, strategy: 'forager' }] });
    const sv = w.survivors[0]; let flip = false, last = null;
    await E.runUntil(w, (x, p) => { last = p; flip = !flip; return { action: { type: 'move', direction: flip ? '左前' : '右后', distance_m: 15 }, meta: { source: 'llm:fake' } }; }, 2.5);
    const p2 = E.perceive(w, sv);
    ok(/【注意】过去两小时你做了\d+件事（走动\d+次），离两小时前的位置只有约\d+米/.test(p2.text) && p2.facts.stuck, '来回挪两小时没有收获：感知顶部出现【注意】，并标记 stuck');
    const w4 = E.create({ seed: 86, maxHours: 48, survivors: [{ name: '乙', ai: true, strategy: 'forager' }] });
    await E.runUntil(w4, () => ({ type: 'rest', hours: 0.25 }), 2.5);
    ok(!E.perceive(w4, w4.survivors[0]).facts.stuck, '休息不算打转');
    const site = D.sites.find(x => x.id !== '01' && x.id !== '08' && M.inside([x.east_m, x.north_m]) && (x.radius_m || 24) > 12);
    const w5 = E.create({ seed: 86, maxHours: 48, survivors: [{ name: '丙', ai: true, strategy: 'forager' }] });
    const s5 = w5.survivors[0]; s5.pos = [site.east_m + 8, site.north_m]; E.resolve(w5, s5, { type: 'rest', hours: 0.25 });
    s5.memory.places.push({ name: '地点9：测试地带', site: site.id, pos: [site.east_m, site.north_m] });
    ok(/地点9：测试地带（就在这一带/.test(E.perceive(w5, s5).text), '人在某地点范围内时说“就在这一带”，不再报 5–10 米的方位');
  }

  section('6k 规则 2.2：AI 求生者可以蒸馏海水');
  {
    const shoreSite = D.sites.filter(x => M.inside([x.east_m, x.north_m]) && M.edgeDist([x.east_m, x.north_m]) >= 5).sort((a, b) => M.edgeDist([a.east_m, a.north_m]) - M.edgeDist([b.east_m, b.north_m]))[0];
    const w = E.create({ seed: 5, survivors: [{ name: '海', pos: [shoreSite.east_m, shoreSite.north_m] }, { name: '陆', pos: [D.sites.find(x => x.id === '01').east_m, D.sites.find(x => x.id === '01').north_m] }] });
    const [a, b] = w.survivors;
    ok(/蒸馏海水|distill/.test(P.ACTION_GUIDE.join ? P.ACTION_GUIDE.join('\n') : String(P.ACTION_GUIDE)) && P.parseAction('{"想法":"渴了","action":{"type":"蒸馏海水"}}').action.type === 'distill', 'AI 动作说明里有蒸馏海水，中文写法也能解析成 distill');
    ok(/海水（有枯木、纤维、石块就能生火蒸馏）/.test(E.perceive(w, a).text), '站在海边时感知里写着可以蒸馏海水');
    ok(/材料不够/.test(E.resolve(w, a, { type: 'distill' }).reason), '没带材料时蒸馏失败并说明缺什么');
    b.inventory.wood = 2; b.inventory.fiber = 1; b.inventory.stone = 1;
    ok(M.edgeDist(b.pos) <= R.ACTION.distill_shore_m.value || /离海太远/.test(E.resolve(w, b, { type: 'distill' }).reason), '离海远时不能蒸馏');
    a.inventory.wood = 5; a.inventory.fiber = 1; a.inventory.stone = 1;
    let got = 0, tries = 0;
    for (let i = 0; i < 12 && got === 0; i++) { const r = E.resolve(w, a, { type: 'distill' }); tries++; if (r.ok) got = r.distill.L; a.decisions = (a.decisions || 0) + 1; }
    ok(got >= 0.2 * 0.7 - 1e-9 && got <= 0.2 * 1.3 + 1e-9, `海边带齐材料能蒸出淡水（第 ${tries} 次生火成功，约 ${got.toFixed(2)} L）`);
  }

  section('6h 规则 2.1：吃喝效果按种子波动');
  {
    ok(/^sim-rules-2\.\d+(?:\.\d+)?$/.test(R.version) && !('coconut_mixed' in R.EAT) && R.VARY && R.VARY.coconut_water.value === 0.25, '规则 2.1：去掉嫩老平均值，新增波动参数');
    const openN = (seed, n) => { const w = E.create({ seed, maxHours: 48, survivors: [{ name: '甲', strategy: 'forager' }] }), s = w.survivors[0], out = [];
      for (let i = 0; i < n; i++) { s.inventory = { coconut: 1, stone: 1 }; s.coconut_young = 1; const r = E.resolve(w, s, { type: 'eat', item: '嫩椰果' }); s.decisions++; out.push(r.eat); } return out; };
    const a = openN(5, 200), b = openN(5, 200), c = openN(6, 200);
    const ws = a.map(x => x.water), mean = ws.reduce((p, q) => p + q, 0) / ws.length;
    ok(ws.every(x => x >= 0.31 * 0.75 - 1e-9 && x <= 0.31 * 1.25 + 1e-9), '每个嫩椰的椰子水都在 0.31 L ±25% 内');
    ok(Math.abs(mean - 0.31) < 0.02 && new Set(ws.map(x => x.toFixed(4))).size > 150, `平均值不变、每个椰果各不相同（200 个平均 ${mean.toFixed(3)} L）`);
    ok(JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) !== JSON.stringify(c), '同一种子结果完全相同，换种子就不同');
    const ks = a.map(x => x.kcal - x.water * R.FOOD.coconut_water_kcal_L.value), km = 0.14 * R.FOOD.coconut_young_meat_kcal_kg.value;
    ok(ks.every(k => k >= km * 0.8 - 1e-6 && k <= km * 1.2 + 1e-6), '每个嫩椰的椰肉热量在 ±20% 内');
    const w = E.create({ seed: 7, maxHours: 48, survivors: [{ name: '乙', strategy: 'forager' }] }), s = w.survivors[0], fish = [];
    for (let i = 0; i < 50; i++) { s.inventory = { shellfish: 1 }; const r = E.resolve(w, s, { type: 'eat', item: '贝类' }); s.decisions++; fish.push(r.eat.kcal); }
    ok(fish.every(k => k >= 24 * 0.8 - 1e-6 && k <= 24 * 1.2 + 1e-6) && new Set(fish.map(k => k.toFixed(3))).size > 30, '每个贝类的热量在 24 kcal ±20% 内，各不相同');
    const w8 = E.create({ seed: 8, maxHours: 48, survivors: [{ name: '丙', strategy: 'forager' }] }), s8 = w8.survivors[0], site = D.sites.find(x => x.id === '08'), sips = [];
    for (let i = 0; i < 40; i++) { s8.pos = [site.east_m, site.north_m]; w8.island.water.W01 = 5; s8.body.water_deficit_L = 3; const r = E.resolve(w8, s8, { type: 'drink', source: '岩池' }); s8.decisions++; sips.push(r.drink.L); }
    ok(sips.every(L => L >= 0.4 - 1e-9 && L <= 0.6 + 1e-9) && new Set(sips.map(L => L.toFixed(3))).size > 20, '每口喝水 0.5 L ±20%，不超过水源存量');
  }

  section('6g 参数校准 v5.7：椰果成熟度、脱水分级、缺水后尿量下降');
  {
    const RE = R.EAT;
    ok(RE.coconut_young.water_L === 0.31 && RE.coconut_young.meat_kg === 0.14 && RE.coconut.water_L === 0.2 && RE.coconut.meat_kg === 0.33, '嫩椰 0.31 L+0.14 kg、老椰 0.2 L（组长 12-17 定）+0.33 kg');
    ok(R.FOOD.coconut_young_meat_kcal_kg.value < R.FOOD.coconut_meat_kcal_kg.value, '嫩椰肉热量密度低于老椰肉');
    // 采椰：每个椰果是嫩是老按地点比例决定；开椰时先开嫩椰
    const w = E.create({ seed: 11, maxHours: 200, survivors: [{ name: '甲', strategy: 'forager' }] });
    const sv = w.survivors[0];
    const sites = D.sites.filter(x => M.inside([x.east_m, x.north_m]) && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R03' && p.amount >= 4));
    let young = 0, total = 0, saw = false;
    for (const site of sites.slice(0, 6)) {
      sv.pos = [site.east_m, site.north_m];
      saw = saw || /椰果（(这一片多是嫩椰|这一片多是老椰|嫩椰老椰都有)/.test(E.perceive(w, sv).text);
      for (let i = 0; i < 4; i++) { const r = E.resolve(w, sv, { type: 'forage', target: '椰果' }); sv.decisions++; if (r.ok) { total += Math.round(r.harvest.qty); young += r.harvest.young; } }
    }
    ok(saw && total > 5 && young > 0 && young < total, `脚边写明这一片多是嫩椰还是老椰；采到的椰果有嫩有老（${young}/${total} 个嫩椰）`);
    sv.inventory = { coconut: 3, stone: 1 }; sv.coconut_young = 1;
    ok(/嫩椰1个、老椰2个/.test(E.perceive(w, sv).text), '随身物品分别写嫩椰、老椰个数');
    const e1 = E.resolve(w, sv, { type: 'eat', item: '椰果', amount: 2 });
    ok(e1.ok && e1.eat.young === 1 && e1.eat.water >= 0.51 * 0.75 - 1e-9 && e1.eat.water <= 0.51 * 1.25 + 1e-9 && /嫩椰1个、老椰1个/.test(e1.text), `只说“椰果”时先开嫩椰（0.31+0.2 L，每个 ±25%，本次 ${e1.eat.water.toFixed(3)} L）`);
    const e2 = E.resolve(w, sv, { type: 'eat', item: '老椰果' });
    ok(e2.ok && e2.eat.young === 0 && e2.eat.water >= 0.15 - 1e-9 && e2.eat.water <= 0.25 + 1e-9, '说“老椰果”就开老椰（0.2 L ±25%）');
    // 脱水分级
    const b = B.create(); B.setWaterDeficit(b, 7.2);
    ok(b.alive && B.thirst(b) === 100 && /严重脱水/.test(B.feelings(b)) && B.capacity(b) < 0.5 && B.capacity(b) > 0.2, '失水 10%：严重脱水、能力降到一半以下，但还没死');
    B.step(b, 0.25, { temperature: 27, rain: 0, daylight: true }, { met: 1.3, mode: 'rest' }, 1);
    ok(b.alive, '严重脱水不会当场判死');
    const b2 = B.create(); B.setWaterDeficit(b2, B.LETHAL_WATER_L - 0.001);
    B.step(b2, 0.25, { temperature: 27, rain: 0, daylight: true }, { met: 1.3, mode: 'rest' }, 1);
    ok(!b2.alive && b2.death_cause === '脱水', '失水到体重 12% 判定死亡（身体模型 v1）');
    // 尿量下降
    const urine = d => { const x = B.create(); B.setWaterDeficit(x, d); B.step(x, 2, { temperature: 20, rain: 0, daylight: true }, { met: 1, mode: 'rest' }, 2); return B.read(x, 'renal_fluid.urine_output_l_day'); };
    const u0 = urine(0), u3 = urine(3);
    ok(u3 < u0 * 0.8, `缺水后肾脏浓缩尿、尿量下降（${u0.toFixed(2)} → ${u3.toFixed(2)} L/天）`);
  }

  section('6h 轮回实验：死后反思、经验库、对照');
  {
    const L = ctx.SimLives;
    const cfg = L.config({ lives: 3, seed: 5, seedMode: 'vary', maxDays: 1, control: true, maxItems: 4, maxChars: 400 });
    const jobs = L.plan(cfg);
    ok(jobs.length === 9 && jobs[0].arm === 'reflect' && jobs[1].arm === 'plain' && jobs[2].arm === 'rule' && jobs[3].seed === 6 && L.plan(L.config({ lives: 2, seed: 5 }))[3].seed === 5, '任务按条数交错：每条命三组（反思/无反思/规则），换种子模式种子递增，同种子模式不变');
    const est = L.estimate(cfg);
    ok(est.aiLives === 6 && est.calls === 6 * 1 * 60 + 3 + 2, `预计调用次数上限可算（${est.calls} 次）`);
    let lib = L.addLessons({ items: [] }, '- 渴了先开嫩椰\n- 天黑别去礁岸', 1, cfg);
    lib = L.addLessons(lib, '- 渴了先开嫩椰。\n- 身上有椰果就别空着肚子走远路', 2, cfg);
    ok(lib.items.length === 3 && lib.items[0].lives.join() === '1,2' && /（第1、2条命）/.test(L.libraryText(lib)), '经验库去重合并来源，每条标明来自第几条命');
    lib = L.addLessons(lib, '- 甲\n- 乙乙乙乙乙\n- 丙丙丙丙丙丙', 3, cfg);
    ok(lib.items.length <= 4 && L.libraryChars(lib) <= 400 && lib.items.some(x => x.lives.includes(3)), '超出条数/字数时删最旧的，不会越来越长');
    const merged = L.parseMerged('好的：\n- 口渴就开嫩椰，别走远（第1、2条命）\n- 天黑不下礁岸（第1条命）\n说明文字', lib, cfg);
    ok(merged && merged.items.length === 2 && merged.items[0].lives.join() === '1,2', 'AI 合并精简后的经验库能读回，保留来源');
    // 用假模型跑完整的 2 条命（每条最多 1 天）
    const fk = async (url, init) => { const b = JSON.parse(init.body); const last = b.messages[b.messages.length - 1].content; const sys = b.messages[0].content;
      const content = /一局求生刚结束/.test(sys) ? '- 口渴就先开嫩椰\n- 天黑别乱走' : /经验清单/.test(sys) ? '- 口渴就先开嫩椰（第1、2条命）' : JSON.stringify({ 想法: '歇', action: /脚边可动手】[^\n]*椰果/.test(last) ? { type: 'forage', target: '椰果' } : { type: 'rest', hours: 1 } });
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) }; };
    const conn = { endpoint: 'https://mock.invalid/v1/chat/completions', model: 'fake', apiKey: 'k', fetchImpl: fk };
    const exp = L.newExperiment({ lives: 2, seed: 7, seedMode: 'same', maxDays: 1, control: true });
    const store = new Map(); let pauseOnce = true, steps = 0;
    const deps = { llm: P.llmPolicy(conn), call: P.makeCaller(conn), shouldPause: () => { steps++; if (pauseOnce && steps === 10) { pauseOnce = false; return true; } return false; },
      saveWorld: (i, j) => store.set('cur', j), loadWorld: () => store.get('cur'), saveRecord: (k, v) => store.set(k, v) };
    let r1 = await L.runNext(exp, deps);
    ok(r1 === 'paused' && exp.current && exp.next === 0 && store.has('cur'), '可以在一条命中途暂停，世界存下来');
    const saved = JSON.parse(JSON.stringify(exp));
    let out; do { out = await L.runNext(saved, deps); } while (out === 'done');
    ok(out === 'finished' && saved.rows.length === 6, '续跑到底：2 条命 × 3 组');
    const rf = saved.rows.filter(r => r.arm === 'reflect'), pl = saved.rows.filter(r => r.arm === 'plain');
    ok(rf[0].lessons_in === 0 && rf[1].lessons_in > 0 && pl.every(r => r.lessons_in === 0) && /口渴就先开嫩椰/.test(rf[0].lessons_after), '第 2 条命带着第 1 条命的经验；无反思对照组始终不带经验');
    const recAi = store.get(`${saved.id}:reflect:2`), recRule = store.get(`${saved.id}:rule:1`);
    ok(recAi && recAi.kind === 'olorua-multi-decisions' && /口渴就先开嫩椰/.test(recAi.survivors[0].lessons) && recRule && recRule.survivors[0].ai === false, '每条命的决策记录都保留（可回放，含开局经验）');
    const ruleRows = saved.rows.filter(r => r.arm === 'rule');
    ok(ruleRows[0].survived_h === ruleRows[1].survived_h && ruleRows[0].water_in_L === ruleRows[1].water_in_L, '同种子模式下规则参照两条命结果完全一样（世界确定、互不共享）');
    const html = L.reportHTML(saved), csv = E.toCSV(L.csvRows(saved));
    ok(/轮回实验报告/.test(html) && /<svg/.test(html) && /经验库的变化/.test(html) && /survived_h/.test(csv) && csv.split('\n').length >= 7, '学习曲线、复盘报告和 CSV 可导出');
  }

  section('6i 参数随机化（按局覆盖参数，默认不变）');
  {
    const PR = ctx.SimParams;
    const a = PR.draw(5), a2 = PR.draw(5), b = PR.draw(5, 'b');
    ok(JSON.stringify(a) === JSON.stringify(a2) && JSON.stringify(a) !== JSON.stringify(b), '同一种子抽到同一组参数，换 salt 换一组');
    const inR = (x, [lo, hi]) => x >= lo - 1e-9 && x <= hi + 1e-9;
    ok(Array.from({ length: 30 }, (_, i) => PR.draw(i + 1)).every(p => inR(p.sweat_mult, PR.KEYS.sweat_mult.range) && inR(p.coconut_water_mult, PR.KEYS.coconut_water_mult.range) && inR(p.harvest_success_mult, PR.KEYS.harvest_success_mult.range) && p.young_frac[0] >= 0.1 && p.young_frac[1] <= 0.8 + 1e-9), '抽到的参数都在设定范围内（30 个种子）');
    const mk = params => E.create({ seed: 9, maxHours: 48, survivors: [{ name: '甲', strategy: 'forager' }], params });
    const w0 = mk(null);
    ok(!('params' in w0), '不给参数时世界里没有 params（主页面、多人页行为不变）');
    const env = { temperature: 32, rain: 0, daylight: true, sheltered: false };
    const b1 = B.create(), b2 = B.create(), b3 = B.create();
    B.step(b1, 1, env, { met: 3, mode: 'active' }, 1); B.step(b2, 1, { ...env, params: { sweat_mult: 2 } }, { met: 3, mode: 'active' }, 1);
    ok(b2.water_deficit_L > b1.water_deficit_L + 0.1, '出汗系数生效（2.0 起基础失水由身体模型的肾脏和不显性失水决定，base_loss_mult 不再使用）');
    const eatOne = async params => { const w = mk(params), s = w.survivors[0]; s.inventory.coconut = 1; s.coconut_young = 1; s.inventory.stone = 1; let first = true;
      await E.runUntil(w, () => { const r = first ? { action: { type: 'eat', item: '椰果' } } : { action: { type: 'rest', hours: 1 } }; first = false; return r; }, 0.5); return s.body.totals.water_in_L; };
    const wDef = await eatOne(null), wMore = await eatOne({ coconut_water_mult: 1.5 });
    ok(wDef >= 0.31 * 0.75 - 1e-6 && wDef <= 0.31 * 1.25 + 1e-6 && Math.abs(wMore / wDef - 1.5) < 1e-6, `椰水量缩放生效（同一种子同一个椰果：嫩椰 ${wDef.toFixed(3)} → ${wMore.toFixed(3)} L）`);
    const wh = mk({ hints: true, sweat_mult: 1.2 });
    ok(/【估计】[^\n]*每小时大约失水/.test(E.perceive(wh, wh.survivors[0]).text) && !/【估计】/.test(E.perceive(w0, w0.survivors[0]).text), '可选：参数换成角色能感知的估计写进感知；默认不写');
    const ws = mk({ harvest_success_mult: 0.0001 }), ss = ws.survivors[0]; let fails = 0;
    for (let i = 0; i < 4; i++) { const r = E.resolve(ws, ss, { type: 'forage', target: '枯木' }); if (!r.ok) fails++; ss.decisions++; }
    ok(fails === 4, '采集成功率缩放生效');
    const r1 = E.restore(E.serialize(wh));
    ok(r1.params && r1.params.hints === true, '参数随存档保存，续跑不丢');
  }

  section('6j 批量单人跑局器：种子、暂停续跑、训练数据导出');
  {
    const BR = ctx.SimBatchRun;
    ok(JSON.stringify(BR.parseSeeds('1-3, 5，5 10~8')) === '[1,2,3,5,8,9,10]', '种子列表支持范围和去重');
    ok(BR.heldOut(70) === '' && BR.heldOut(71) === '验证种子' && BR.heldOut(85) === '验证种子' && BR.heldOut(1001) === '测试种子' && BR.heldOut(1100) === '测试种子' && BR.heldOut(86) === '', '71–85 验证、1001–1100 测试种子能识别');
    const e70 = BR.estimate(BR.config({ seeds: '1-70', maxDays: 5, concurrency: 4 }));
    ok(e70.games === 70 && e70.calls === 21000 && e70.hours > 5 && e70.hours < 6, `70 个种子 × 5 天预计最多 ${e70.calls} 次调用、${e70.hours.toFixed(1)} 小时（4 并行）`);
    let nCall = 0;
    const fk = async (url, init) => { const bd = JSON.parse(init.body), last = bd.messages[bd.messages.length - 1].content; nCall++;
      const act = /随身物品】[^\n]*椰果/.test(last) ? { type: 'eat', item: '椰果' } : /脚边可动手】[^\n]*椰果/.test(last) ? { type: 'forage', target: '椰果' } : nCall % 2 ? { type: 'rest', hours: 0.5 } : { type: 'forage', target: '椰果' };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ 想法: '先弄水', action: act }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) }; };
    const conn = { endpoint: 'https://mock.invalid/v1/chat/completions', model: 'fake-ds', apiKey: 'k', fetchImpl: fk };
    const llm = P.llmPolicy(conn);
    const exp = BR.newBatch({ seeds: '3, 72, 4', maxDays: 1, concurrency: 2, randomize: true, hints: true });
    ok(exp.jobs.every(j => j.params && j.params.hints && j.params.sweat_mult), '勾选随机化后每局带一组参数');
    const store = new Map(); let steps = 0, pauseNow = true;
    const deps = { llm, llm_settings: llm.settings(), shouldPause: () => { steps++; return pauseNow && steps >= 30; },
      saveWorld: (i, j) => store.set('cur:' + i, j), loadWorld: async i => { const j = store.get('cur:' + i); store.delete('cur:' + i); return j; }, saveRecord: (k, v) => store.set(k, v) };
    const o1 = await BR.runPool(exp, deps);
    ok(o1 === 'paused' && exp.status.includes('paused') && [...store.keys()].some(k => k.startsWith('cur:')), '并行跑局可以暂停，正在跑的局存档');
    pauseNow = false;
    const saved = JSON.parse(JSON.stringify(exp));
    const o2 = await BR.runPool(saved, deps);
    ok(o2 === 'finished' && saved.rows.length === 3 && saved.status.every(s => s === 'done'), '续跑到底：3 个种子各一局');
    const r72 = saved.rows.find(r => r.seed === 72);
    ok(r72.held_out === '验证种子' && saved.rows.every(r => r.model === 'fake-ds' && r.rules_version === R.version && /出汗量个人差异/.test(r.params)), '汇总行带模型、规则版本、参数，验证种子标出');
    const sm = BR.summary(saved);
    ok(sm.n === 3 && typeof sm.mean_water_L === 'number' && sm.deaths, '汇总：存活、死因、平均喝水和热量');
    const get = seed => store.get(`${saved.id}:${seed}`);
    ok(get(3) && get(3).params && get(3).params.sweat_mult === exp.jobs[0].params.sweat_mult, '决策记录里存着这一局的参数');
    const all = await BR.trainingExport(saved, get, { mode: 'all', skipFailed: true });
    const raw = await BR.trainingExport(saved, get, { mode: 'all', skipFailed: false });
    ok(all.examples.length > 0 && all.blockedSeeds.join() === '72' && all.examples.every(x => x.meta.seed !== 72), '验证种子 72 不会进训练数据');
    ok(all.examples.every(x => x.meta.seed && x.meta.rules_version === R.version && x.meta.model === 'fake-ds' && /全部局/.test(x.meta.filter) && x.meta.params && x.meta.params.sweat_mult), '每条样本带种子、规则版本、模型、参数和筛选原因');
    ok(raw.examples.length === all.examples.length + all.droppedFailed && all.droppedFailed > 0, `失败/不合法的动作被去掉（${all.droppedFailed} 条）`);
    ok(all.examples.some(x => /【估计】/.test(x.messages[x.messages.length - 2].content)), '回放出的感知和当时一样（带参数估计）');
    const top = await BR.trainingExport(saved, get, { mode: 'top', topPct: 50 });
    ok(top.games === 1 && /存活时间前 50%/.test(top.examples[0]?.meta.filter || '存活时间前 50%'), '“存活时间前 X%”只选最好的局');
    {
      const lim = BR.makeLimiter(4); let n429 = 0, inflight = 0, peak = 0;
      const f = async () => { inflight++; peak = Math.max(peak, inflight); await new Promise(r => setTimeout(r, 5)); inflight--;
        if (n429 < 2) { n429++; return { ok: false, status: 429, headers: { get: k => k === 'retry-after' ? '0.01' : null } }; }
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"action":{"type":"rest","hours":1}}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) }; };
      const call = P.makeCaller({ endpoint: 'https://mock.invalid/v1/chat/completions', model: 'm', apiKey: 'k', fetchImpl: f, limiter: lim });
      const rs = await Promise.all(Array.from({ length: 6 }, () => call([{ role: 'user', content: 'x' }])));
      ok(rs.every(r => /rest/.test(r.text)) && lim.drops === 2 && lim.limit === 1 && peak <= 4 && lim.inflight === 0, `服务限流（429）时自动重试，同时请求数从 4 降到 ${lim.limit}，请求都成功`);
      for (let i = 0; i < 20; i++) { await lim.acquire(); lim.release(); lim.onSuccess(); }
      ok(lim.limit === 2, '连续成功 20 次后同时请求数加回 1');
    }
    const sel = BR.selectGames({ rows: [{ seed: 1, survived_h: 120, alive_at_end: true }, { seed: 2, survived_h: 50, alive_at_end: false }, { seed: 1005, survived_h: 120, alive_at_end: true }] }, { mode: 'survived' });
    ok(sel.chosen.length === 1 && sel.chosen[0].row.seed === 1 && sel.blocked[0].seed === 1005, '“只要活到上限”只选活下来的训练种子，测试种子 1005 排除');
  }

  section('7 批量实验与导出');
  {
    const out = await X.runBatch({ seeds: [1, 2], groups: [['passive'], ['forager'], ['forager', 'cooperative']], hours: 24 * 6 });
    ok(out.rows.length === 2 * (1 + 1 + 2), '每局每人一行结果');
    const agg = X.aggregate(out.rows);
    const pas = agg.find(a => a.strategy.startsWith('passive')), forg = agg.find(a => a.strategy === 'forager｜单人');
    // 2.1 改：原来检查“觅食型平均存活长于原地等待型”，但身体模型 v1 下规则机器人觅食型一直干活、只喝椰水，出汗多于喝进的水，
    // 种子 1–6 里旧规则 2.0 也有 4 个种子觅食型先死，原检查只是种子 1、2 碰巧成立。改为检查两组都按策略行动，存活时长只打印不判定。
    ok(pas && forg && forg.mean_water_in_L > 0 && forg.mean_kcal_in > 0 && pas.mean_water_in_L === 0, `觅食型会吃喝、原地等待型不吃不喝（存活：觅食型 ${forg && forg.mean_survived_h}h，原地等待型 ${pas && pas.mean_survived_h}h，仅供参考）`);
    const csv = E.toCSV(out.rows);
    ok(csv.startsWith('﻿') && /survived_hours/.test(csv) && /death_cause/.test(csv), 'CSV 带 BOM（Excel 不乱码），含存活时长和死因');
    ok(out.timelines.length > 0 && 'thirst' in out.timelines[0], '逐小时身体时间线可导出');
  }

  section('2.5 五年边界与岛内天气');
  {
    const seed = 7, B = ctx.WeatherBoundary, pos = [-10,-10], shore = [150,130];
    const wx = M.weather(0,seed,pos), base = B.sample(0.125,seed);
    ok(wx.date.getUTCHours() === 9 && wx.weatherBase.startIndex === B.startIndex(seed) && wx.time_utc === base.time, '当地九点开局，计算用真实 UTC 步中点');
    ok(M.weather(8760,seed,pos).weatherBase.id === 'ERA5-2021-2025', '连续 365 天可读取结束时刻');
    let diff = false, rainy = false, conserved = true, energy = true;
    for (let h=0; h<240; h++) {
      const a=B.sample(h,seed);
      let local=0,watts=0;
      for(let i=0;i<4;i++){
        const q=M.weather(h+i/4,seed,pos), r=M.weather(h+i/4,seed,shore);
        local+=q.rain/4; watts+=q.ghi_Wm2/4;
        if(q.wind2_ms!==r.wind2_ms && q.temperature!==r.temperature)diff=true;
        if(q.rain>0)rainy=true;
        if(!q.daylight && q.ghi_Wm2>0)energy=false;
      }
      if(Math.abs(local-a.rain_mm_h)>1e-8)conserved=false;
      if(!Number.isFinite(watts))energy=false;
    }
    ok(diff && rainy && conserved && energy,'林岸温风有别，逐时雨量守恒，夜间无日晒');
    const I=M.create(seed), site=M.D.sites.find(x=>x.id==='08');
    I.collector=true; I.collectorPos=shore; I.water.W02=1;
    let correct=true;
    for(let i=0;i<96;i++){
      const wanted={};
      for(const [key,p,area] of [['W01',[site.east_m,site.north_m],0.03],['W02',shore,0.10]]){
        const q=M.weather(I.hour+.125,seed,p), c=M.D.water[key];
        wanted[key]=Math.min(c.capacity_L, Math.max(0,I.water[key]-(q.rain?0:q.open_water_mm_h*area/4))+q.rain*c.rain_L_per_mm/4);
      }
      M.tick(I,.25);
      for(const key of Object.keys(wanted))if(!(Math.abs(I.water[key]-wanted[key])<1e-8))correct=false;
    }
    ok(correct,'岩池和异地集雨器逐步扣蒸发、接雨、限制容量');
    const w=E.create({seed,survivors:[{name:'复核'}]});
    w.weather_start++;
    let rejected=false;try{E.restore(E.serialize(w))}catch(e){rejected=/天气/.test(e.message)}
    ok(rejected,'开局行不符时拒绝续跑');
  }

  section('8 天气底板（sim-rules-2.3）');
  {
    M.setCalendar({mode:'seeded', legacy:true});  // 仅此段检查历史四套年景
    const IM = M, bases = IM.weatherBases();
    ok(bases.length === 4 && bases.every(b => b.id && b.label), '4 套天气底板都已载入');
    const seen = new Set(); for (let s = 1; s <= 60; s++) seen.add(IM.weatherBaseOf(s).id);
    ok(seen.size === 4, '按种子随机选底板，60 个种子里 4 套都会出现');
    ok(IM.weatherBaseOf(17).id === IM.weatherBaseOf(17).id, '同一种子总是同一套底板（可复现）');
    const byId = Object.fromEntries(IM.D.weatherBases.map(b => [b.id, b]));
    let allMatch = true;
    for (const b of IM.D.weatherBases) for (const r of b.days) if (r[13] && Math.abs(r[13].reduce((a, x) => a + x, 0) / 100 - r[1]) > 0.006) allMatch = false;
    ok(allMatch, '每个雨日的逐小时雨量加起来等于底板日雨量');
    IM.setWeatherBase('B2023'); let tot = 0; for (let h = 0; h < 24 * 365; h += 0.25) tot += IM.weather(h, 3).rain * 0.25;
    const want = byId.B2023.days.reduce((a, r) => a + r[1], 0);
    ok(Math.abs(tot - want) / want < 0.03, `强制用 2023 底板跑一整年，雨量 ${tot.toFixed(0)} mm ≈ 底板 ${want.toFixed(0)} mm（雨日 ±2 天平移，误差 <3%）`);
    const w = IM.weather(10, 3, [0, 0]);
    ok(Number.isFinite(w.humidity) && Number.isFinite(w.wind) && w.weatherBase.id === 'B2023', '天气里带底板湿度、风速和底板名');
    IM.setWeatherBase(null);
    IM.setCalendar({ mode: 'fixed' }); const wf = IM.weather(10, 3, [0, 0]);
    ok(!wf.weatherBase && wf.humidity === undefined, 'fixed 日历（1.3 兼容）不用底板，仍是旧天气表');
    IM.setCalendar({ mode: 'seeded' });
  }

  section('9 规则 2.4.0：猎奇小食物、被卡山羊与干湿木头');
  {
    const newRids = ['R11', 'R12', 'R13', 'R14', 'R15', 'R16'];
    const newItems = ['snail', 'grub', 'land_crab', 'termite', 'lizard', 'bird_egg'];
    const newActs = ['goat_trap_p_adult_day', 'goat_trap_hours', 'goat_trap_radius_m', 'goat_hear_m', 'goat_see_day_m', 'goat_see_night_m', 'goat_close_m', 'wood_wet_burn_max', 'wood_wet_rain_h', 'wood_dry_h', 'wood_dry_sun_h', 'wood_dry_fire_h'];
    ok(newRids.every(k => R.HARVEST[k].yieldKind === '模拟设定' && /^模拟设定/.test(R.HARVEST[k].successKind)) && newItems.every(k => /模拟设定/.test(R.EAT[k].note || '')) && newActs.every(k => R.ACTION[k].kind === '模拟设定'), '新食物、被卡山羊、干湿木头的所有概率与数量均标明“模拟设定”');
    ok(['snail_kcal_kg', 'egg_kcal_kg', 'goat_offal_kcal_kg'].every(k => /USDA/.test(R.FOOD[k].note)) && ['grub_kcal_kg', 'termite_kcal_kg'].every(k => /FAO/.test(R.FOOD[k].note) && /待查/.test(R.FOOD[k].note)) && R.FOOD.lizard_kcal_kg.kind === '模拟设定' && /待查/.test(R.FOOD.lizard_kcal_kg.note), '新增热量数据均注明权威出处，无对应物种条目的标明“待查”');

    const w = E.create({ seed: 12, maxHours: 400, survivors: [{ name: '甲', strategy: 'forager' }] }), s = w.survivors[0];
    const findSite = (rid, extra = () => true) => D.sites.find(x => M.inside([x.east_m, x.north_m]) && extra(x, w.island.sites.find(y => y.id === x.id)) && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === rid && p.amount >= 2));
    const findHour = pred => { for (let h = 0; h < 24 * 60; h += 0.25) if (pred(M.weather(h, w.seed, s.pos), h)) return h; return 0; };
    const tryForage = (target, n = 40) => { for (let i = 0; i < n; i++) { s.decisions++; const r = E.resolve(w, s, { type: 'forage', target }); if (r.ok) return r; } return null; };

    // 1) 蜗牛 R11：白天干燥采不到，雨后湿润能采到整数个并能生吃
    const s11 = findSite('R11'), st11 = w.island.sites.find(y => y.id === s11.id);
    s.pos = [s11.east_m, s11.north_m];
    w.island.hour = findHour(wx => wx.daylight && !(wx.rain > 0));
    st11.wet = 0.1;
    ok(!E.resolve(w, s, { type: 'forage', target: '蜗牛' }).ok && /白天太干/.test(E.resolve(w, s, { type: 'forage', target: '蜗牛' }).reason), '蜗牛：白天干燥时缩起来采不到');
    st11.wet = 0.7;
    const rSnail = tryForage('蜗牛');
    ok(rSnail && Number.isInteger(rSnail.harvest.qty) && rSnail.harvest.qty >= 1, `蜗牛：雨后地面湿润时可采到整数个（${rSnail && rSnail.harvest.qty} 个）`);
    s.inventory.snail = 2;
    const eSnail = E.resolve(w, s, { type: 'eat', item: '蜗牛', amount: 2 });
    ok(eSnail.ok && eSnail.eat.used === 2 && eSnail.eat.kcal > 10, `蜗牛：可生吃补热量（2 个约 ${eSnail.eat && eSnail.eat.kcal.toFixed(1)} kcal）`);

    // 2) 甲虫幼虫 R12 与白蚁 R14：需石块或硬工具，采集同时砸毁同一地点枯木 R01
    const s12 = findSite('R12', (x, st) => st.pools.some(p => p.resource === 'R01' && p.amount >= 3)), st12 = w.island.sites.find(y => y.id === s12.id);
    s.pos = [s12.east_m, s12.north_m]; s.inventory = {}; s.crafted = {};
    ok(/徒手弄不开/.test(E.resolve(w, s, { type: 'forage', target: '甲虫幼虫' }).reason), '甲虫幼虫：没有石块或硬工具时徒手采不了');
    s.inventory = { stone: 1 };
    w.island.hour = findHour(wx => wx.daylight && !(wx.rain > 0)); s.busy_until = w.island.hour;
    let grubGot = 0, grubSite = null, wood0 = 0, wood1 = 0;
    for (let i = 0; i < 30 && !grubGot; i++) {
      s.decisions++;
      const r = E.resolve(w, s, { type: 'forage', target: '甲虫幼虫' });
      if (!r.ok) continue;
      grubSite = w.island.sites.find(y => y.id === r.harvest.site);
      wood0 = grubSite.pools.find(p => p.resource === 'R01').amount;
      s.decisions--;
      await E.step(w, () => ({ type: 'forage', target: '甲虫幼虫' }));
      while (s.busy_until > w.island.hour + 1e-9) await E.step(w, () => ({ type: 'wait' }));
      grubGot = s.inventory.grub || 0;
      wood1 = grubSite.pools.find(p => p.resource === 'R01').amount;
    }
    ok(grubGot > 0 && Number.isInteger(grubGot) && wood1 < wood0 - 0.3, `甲虫幼虫：带石块采到 ${grubGot} 条，同时砸毁地点朽木（枯木 ${wood0.toFixed(2)}→${wood1.toFixed(2)} kg）`);
    for (const st of w.island.sites) for (const p of st.pools) if (p.resource === 'R01') p.origAmt = p.amount, p.amount = 0.1;
    ok(/朽木已经被砸光/.test(E.resolve(w, s, { type: 'forage', target: '甲虫幼虫' }).reason), '甲虫幼虫：地点枯木耗尽后不能再砸朽木掏虫');
    for (const st of w.island.sites) for (const p of st.pools) if (p.resource === 'R01' && p.origAmt != null) { p.amount = p.origAmt; delete p.origAmt; }

    const s14 = D.sites.find(x => M.inside([x.east_m, x.north_m]) && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R14' && p.amount >= 0.1) && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R01' && p.amount >= 1));
    s.pos = [s14.east_m, s14.north_m]; s.inventory = {}; s.crafted = {};
    ok(/徒手弄不开/.test(E.resolve(w, s, { type: 'forage', target: '白蚁' }).reason), '白蚁：没有石块或硬工具时挖不开蚁巢');
    s.crafted = { 挖掘棒: 1 };
    const rTerm = tryForage('白蚁');
    ok(rTerm && rTerm.harvest.qty > 0, `白蚁：带硬工具（挖掘棒）可挖出白蚁（${rTerm && rTerm.harvest.qty} kg）`);

    // 3) 陆蟹 R13（仅夜间）、石龙子 R15（仅白天晴天）、鸟蛋 R16（仅白天）
    const s13 = findSite('R13');
    s.pos = [s13.east_m, s13.north_m];
    w.island.hour = findHour(wx => wx.daylight);
    ok(/白天躲在洞里/.test(E.resolve(w, s, { type: 'forage', target: '陆蟹' }).reason), '陆蟹：白天躲在洞里采不到');
    w.island.hour = findHour(wx => !wx.daylight);
    const rLcrab = tryForage('陆蟹');
    ok(rLcrab && Number.isInteger(rLcrab.harvest.qty), `陆蟹：夜里可抓到整数只（${rLcrab && rLcrab.harvest.qty} 只）`);

    const s15 = findSite('R15');
    s.pos = [s15.east_m, s15.north_m];
    w.island.hour = findHour(wx => !wx.daylight);
    ok(/白天出太阳/.test(E.resolve(w, s, { type: 'forage', target: '石龙子' }).reason), '石龙子：夜里或雨天不出来');
    w.island.hour = findHour(wx => wx.daylight && !(wx.rain > 0));
    const rLiz = tryForage('石龙子', 80);
    ok(rLiz && Number.isInteger(rLiz.harvest.qty), `石龙子：白天晴天多次尝试可抓到（${rLiz && rLiz.harvest.qty} 只）`);

    const s16 = findSite('R16');
    s.pos = [s16.east_m, s16.north_m];
    w.island.hour = findHour(wx => !wx.daylight);
    ok(/看不清高处的鸟窝/.test(E.resolve(w, s, { type: 'forage', target: '鸟蛋' }).reason), '鸟蛋：天黑看不清鸟窝采不到');
    w.island.hour = findHour(wx => wx.daylight);
    const rEgg = tryForage('鸟蛋');
    ok(rEgg && Number.isInteger(rEgg.harvest.qty), `鸟蛋：白天可掏到整数个（${rEgg && rEgg.harvest.qty} 个）`);

    // 4) 观测线索不泄漏后台编号与数字；旧存档缺 R11–R16 时读档自动补齐
    const pTxt = E.perceive(w, s).text;
    ok(/鸟窝|鸟蛋/.test(pTxt) && !/R1\d/.test(pTxt), '新食物观测只给间接线索，不泄漏资源编号');
    const oldSave = JSON.parse(E.serialize(w));
    for (const st of oldSave.island.sites) st.pools = st.pools.filter(p => !/^R(1[1-9]|2[0-4])$/.test(p.resource));
    const restored = E.restore(oldSave);
    ok(restored.island.sites.some(st => st.pools.some(p => p.resource === 'R11' && p.amount > 0)), '旧存档缺少 R11–R16 库存时，载入自动按开局值补上');

    // 5) 被卡住的山羊：远听咩叫 → 中距像浮木 → 近看卡在树根 → 超时自己挣脱不扣种群
    const wg = E.create({ seed: 15, maxHours: 200, survivors: [{ name: '猎', strategy: 'passive' }] }), sg = wg.survivors[0];
    const gSite = D.sites.find(x => x.id === '09'), gp0 = wg.island.sites.find(x => x.id === '09').pools.find(p => p.resource === 'R04').amount;
    const gPos = [gSite.east_m, gSite.north_m];
    wg.island.hour = findHour(wx => wx.daylight && !(wx.rain > 0));
    wg.goat_day = E.dayIndex(wg.island.hour);
    wg.goat_trap = { id: 'goat-test', pos: gPos, start: wg.island.hour, end: wg.island.hour + 0.5, on: true };
    sg.pos = [gPos[0] + 45, gPos[1]];
    const pgFar = E.perceive(wg, sg);
    ok(/传来咩咩的叫声.*看不见是什么/.test(pgFar.text) && pgFar.facts.goat && !pgFar.facts.goat.seen, '被卡山羊 45 米外：听到咩叫、还看不见是什么');
    sg.pos = [gPos[0] + 22, gPos[1]];
    const pgMid = E.perceive(wg, sg);
    ok(/像一段浮木/.test(pgMid.text) && pgMid.facts.goat && pgMid.facts.goat.seen && !pgMid.facts.goat.close, '被卡山羊 22 米外：白天看见树根下“像一段浮木”');
    sg.pos = [gPos[0] + 5, gPos[1]];
    const pgNear = E.perceive(wg, sg);
    ok(/成年山羊的角缠在树根和藤蔓里卡住了/.test(pgNear.text) && pgNear.facts.goat && pgNear.facts.goat.close, '被卡山羊 10 米内：看清是卡住的成年山羊');
    await E.runUntil(wg, () => ({ type: 'wait' }), wg.island.hour + 0.75);
    const gp1 = wg.island.sites.find(x => x.id === '09').pools.find(p => p.resource === 'R04').amount;
    ok(wg.goat_trap === null && gp1 === gp0 && !/附近动静/.test(E.perceive(wg, sg).text), '到时间没人宰杀：山羊自己挣脱跑掉，不扣山羊种群');

    // 6) 干湿木头：潮湿地点采到湿柴 → 点不着火蒸馏 → 晴天/火边变干后可蒸馏 → 淋雨重新变湿
    const shoreWood = D.sites.find(x => M.inside([x.east_m, x.north_m]) && M.edgeDist([x.east_m, x.north_m]) <= 20 && w.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R01' && p.amount >= 3));
    const ww = E.create({ seed: 18, maxHours: 24 * 120 + 2, survivors: [{ name: '柴', pos: [shoreWood.east_m, shoreWood.north_m] }] }), sw = ww.survivors[0];
    const swSite = ww.island.sites.find(y => y.id === shoreWood.id);
    const findHourW = pred => { for (let h = 0; h < 24 * 60; h += 0.25) if (pred(M.weather(h, ww.seed, sw.pos), h)) return h; return 0; };
    ww.island.hour = findHourW(wx => wx.daylight && !(wx.rain > 0) && !(M.weather(wx ? 0 : 0, ww.seed, sw.pos) && M.weather(0, 18, sw.pos) && false));
    for (let h = 0; h < 24 * 60; h += 0.25) if (M.weather(h, ww.seed, sw.pos).daylight && !(M.weather(h, ww.seed, sw.pos).rain > 0) && !(M.weather(h + 2, ww.seed, sw.pos).rain > 0)) { ww.island.hour = h; break; }
    sw.busy_until = ww.island.hour;
    swSite.wet = 0.85; sw.inventory = { fiber: 1, stone: 1 };
    for (let i = 0; i < 10 && !(sw.inventory.wood > 0); i++) {
      swSite.wet = 0.85;
      await E.step(ww, () => ({ type: 'forage', target: '枯木' }));
      while (sw.busy_until > ww.island.hour + 1e-9) { swSite.wet = 0.85; await E.step(ww, () => ({ type: 'wait' })); }
    }
    ok((sw.wood_wet || 0) > R.ACTION.wood_wet_burn_max.value && /湿的，点不着火/.test(E.perceive(ww, sw).text), `从潮湿地点捡到的枯木是湿的（湿润度 ${sw.wood_wet}），感知写明点不着火`);
    ok(/柴是湿的.*点不着火/.test(E.resolve(ww, sw, { type: 'distill' }).reason), '湿柴在海边不能生火蒸馏海水');
    // 在旁边放一堆火烘 1 小时 → 柴变干 → 可以蒸馏
    ww.structures = [{ id: 'st-dry', name: '火堆', pos: sw.pos.slice(), shelter: false, by: sw.id, hour: ww.island.hour, effect: 'fire', fuel: 3 }];
    for (let i = 0; i < 4; i++) await E.step(ww, () => ({ type: 'wait' }));
    ok((sw.wood_wet || 0) <= 0.2 && /枯木[\d.]+kg（干的）/.test(E.perceive(ww, sw).text), '靠近火堆后湿柴变干，随身物品显示“干的”');
    ww.structures = [];
    let distOk = false;
    for (let i = 0; i < 25 && !distOk; i++) { sw.decisions++; const r = E.resolve(ww, sw, { type: 'distill' }); if (r.ok) distOk = true; }
    ok(distOk, '柴干了以后在海边可以正常生火蒸馏');
    // 找一段开阔淋雨时刻：干柴在雨里没遮挡会变湿
    const openPos = D.zones.find(z => z.biome !== 'woodland' && M.inside(z.center)).center;
    sw.pos = openPos.slice(); delete sw.wood_wet;
    let rainH = null;
    for (let h = 0; h < 24 * 120; h += 0.25) if (Array.from({length: 6}, (_, i) => h + i / 4).every(t => M.weather(t, ww.seed, sw.pos).rain > 1)) { rainH = h; break; }
    if (rainH != null) { ww.island.hour = rainH; for (let i = 0; i < 6; i++) await E.step(ww, () => ({ type: 'wait' })); }
    ok(rainH != null && (sw.wood_wet || 0) > R.ACTION.wood_wet_burn_max.value, `无遮挡淋雨后身上的干柴变湿（湿润度 ${sw.wood_wet}）`);
  }

  section('角色回放、睡眠加成与笔记感知预算');
  {
    const review={decision:'approved',explanation:'模拟设定',role:'我会谨慎行动',body:{endurance:30,fatigue:0.3,injury:0.2,waterDeficit:1,sleepPressure:0.7,liverGlycogen:40,muscleGlycogen:45},impacts:['改变身体状态']};
    const replay=E.create({seed:4,maxHours:6,survivors:[{name:'AI',ai:true,characterProfile:review,role:review.role}]});
    ok(B.read(replay.survivors[0].body,'metabolic.vo2max_ml_kg_min')===30 && replay.survivors[0].characterProfile.body.endurance===30,'create/回放会按 characterProfile 恢复审核身体初值');
    const trained=await P.trainingExamples({seed:4,maxHours:6,survivors:[{name:'AI',ai:true,characterProfile:review}],decisions:[],rules_tag:R.version+'+character-v2'});
    ok(Array.isArray(trained),'带角色参数的训练重放可以完成');
    const sleepA=B.create(), sleepB=B.create();
    const env={temperature:25,rain:0,daylight:false,sheltered:true};
    for(let i=1;i<=8;i++) B.step(sleepA,0.25,env,{met:0.9,mode:'sleep'},i*0.25);
    for(let i=1;i<=8;i++){ B.step(sleepB,0.25,env,{met:0.9,mode:'sleep'},i*0.25); B.applySleepRelief(sleepB,0.1,0.25); }
    ok(B.read(sleepB,'musculoskeletal.sleep_pressure')<B.read(sleepA,'musculoskeletal.sleep_pressure'),'sleep_bonus 会真正降低身体核心 sleep_pressure');
    const sleepWorld=(bonus)=>{
      const w=E.create({seed:9,survivors:[{name:'甲'}]});
      const s=w.survivors[0];
      if(bonus) w.structures=[{id:'st1',name:'地铺',sleep_bonus:bonus,pos:s.pos.slice(),by:s.id}];
      return w;
    };
    const plainSleep=sleepWorld(0), bedSleep=sleepWorld(0.1);
    await E.step(plainSleep,()=>({action:{type:'sleep',hours:8}}));
    await E.step(bedSleep,()=>({action:{type:'sleep',hours:8}}));
    ok(B.read(bedSleep.survivors[0].body,'musculoskeletal.sleep_pressure')<B.read(plainSleep.survivors[0].body,'musculoskeletal.sleep_pressure'),'引擎结算睡眠时把 sleep_bonus 写入身体核心');
    const notesWorld=E.create({seed:3,survivors:[{name:'甲',ai:true}]});
    const ns=notesWorld.survivors[0];
    ns.memory.notes=Array.from({length:12},(_,i)=>({day:1,text:('很长的笔记'+i).repeat(80)}));
    const percept=E.perceive(notesWorld,ns).text;
    ok(ns.memory.notes[0].text.length>400,'长笔记仍完整保存在记忆里');
    ok(percept.length<3500 && /最近摘要|……/.test(percept),'当前感知对长笔记使用单条和总预算上限');
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：\n- ' + failures.join('\n- ')); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
