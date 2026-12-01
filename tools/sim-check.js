/* 多人共享世界模拟的自动检查。运行：node tools/sim-check.js
   检查：身体会致死、同种子结果完全一致、存档中途恢复后结果一致、多人共享同一份资源（先到先得、不会多扣）、
   AI 回答解析与回放复现、感知文字不泄露精确库存/坐标、批量实验导出。 */
'use strict';
const load = require('./sim-load.cjs');
const ctx = load();
const { SimEngine: E, SimPolicies: P, SimExperiment: X, SimBody: B, SimRules: R, IslandModel: M } = ctx;
const D = ctx.ISLAND_DATA;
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

    let returned = 0, tried = 0;
    for (const sd of [5, 6, 7, 8, 9, 10]) {
      const w2 = E.create({ seed: sd, maxHours: 48, survivors: [{ name: '丙', strategy: 'forager' }] });
      const sv = w2.survivors[0];
      const site = D.sites.find(x => w2.island.sites.find(y => y.id === x.id).pools.some(p => p.resource === 'R03' && p.amount > 2) && M.inside([x.east_m, x.north_m]));
      sv.pos = [site.east_m, site.north_m];
      const pool = () => w2.island.sites.find(y => y.id === site.id).pools.find(p => p.resource === 'R03').amount;
      const before = pool(); sv.body.water_deficit_L = R.BODY.water_lethal_L.value - 0.035;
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

  section('6g 参数校准 v5.7：椰果成熟度、脱水分级、缺水后尿量下降');
  {
    const RE = R.EAT;
    ok(RE.coconut_young.water_L === 0.31 && RE.coconut_young.meat_kg === 0.14 && RE.coconut.water_L === 0.12 && RE.coconut.meat_kg === 0.33, '嫩椰 0.31 L+0.14 kg、老椰 0.12 L+0.33 kg（同一研究成对取值）');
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
    ok(e1.ok && e1.eat.young === 1 && Math.abs(e1.eat.water - 0.43) < 1e-9 && /嫩椰1个、老椰1个/.test(e1.text), '只说“椰果”时先开嫩椰（0.31+0.12 L）');
    const e2 = E.resolve(w, sv, { type: 'eat', item: '老椰果' });
    ok(e2.ok && e2.eat.young === 0 && Math.abs(e2.eat.water - 0.12) < 1e-9, '说“老椰果”就开老椰');
    // 脱水分级
    const b = B.create(); b.water_deficit_L = 7.2;
    ok(b.alive && B.thirst(b) === 100 && /严重脱水/.test(B.feelings(b)) && B.capacity(b) < 0.5 && B.capacity(b) > 0.2, '失水 10%：严重脱水、能力降到一半以下，但还没死');
    B.step(b, 0.25, { temperature: 27, rain: 0, daylight: true }, { met: 1.3, mode: 'rest' }, 1);
    ok(b.alive, '严重脱水不会当场判死');
    const b2 = B.create(); b2.water_deficit_L = R.BODY.water_lethal_L.value - 0.001;
    B.step(b2, 0.25, { temperature: 27, rain: 0, daylight: true }, { met: 1.3, mode: 'rest' }, 1);
    ok(!b2.alive && b2.death_cause === '脱水', '失水到 15%（设定）判定死亡');
    // 尿量下降
    const loss = d => { const x = B.create(); x.water_deficit_L = d; B.step(x, 1, { temperature: 20, rain: 0, daylight: true }, { met: 1, mode: 'rest' }, 1); return x.water_deficit_L - d; };
    ok(Math.abs(loss(0) - 0.09) < 1e-9 && Math.abs(loss(3) - 0.09 * 0.65) < 1e-9, '缺水后基础失水下降（0.09 → 0.0585 L/h）');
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
