/* 决策策略：只读角色的感知（percept），只输出标准动作；结果由 SimEngine 按规则结算。
   规则策略不花钱、可批量跑；AI 策略把文字感知交给模型，让模型返回标准动作 JSON。 */
(function (G) {
  'use strict';
  const has = (inv, k, n = 1e-9) => (inv[k] || 0) >= n;
  const strip = d => String(d).replace(/方$/, '');
  const COAST_RE = /走到水边/;

  function explore(s, p, ctx) {
    const dirs = ['前', '右前', '右', '右后', '后', '左后', '左', '左前'];
    let i = Math.floor(ctx.rnd('dir') * 8);
    const lastText = (s.memory.events[s.memory.events.length - 1] || {}).text || '';
    if (COAST_RE.test(lastText) && s._lastDir != null) i = (s._lastDir + 3 + Math.floor(ctx.rnd('turn') * 3)) % 8;
    s._lastDir = i;
    return { type: 'move', direction: dirs[i], distance_m: 60 + Math.round(ctx.rnd('len') * 90) };
  }
  function seenWith(p, rid) { return p.facts.seen.filter(x => x.kinds.includes(rid)).sort((a, b) => a.d - b.d)[0]; }
  // 只看“地带”前面列的现存资源，不把“（…已采光）”里的名字当成还有。
  function placeWith(p, re) { return p.facts.places.filter(x => re.test(x.name.replace(/（[^）]*已采光）/, '')) && x.d > 5).sort((a, b) => a.d - b.d)[0]; }
  const night = p => !p.facts.daylight;

  function drinkPlan(s, p, ctx) {
    const f = p.facts;
    if (f.poolWater) return { type: 'drink', source: '岩池' };
    if (f.collectorWater) return { type: 'drink', source: '集雨器' };
    if (has(f.inventory, 'coconut')) return { type: 'eat', item: '椰果' };
    if (f.here.includes('椰果')) return { type: 'forage', target: '椰果' };
    const pool = placeWith(p, /岩池/); if (pool && !s._poolDry) return { type: 'goto', place: pool.name };
    if (f.collector) { const c = placeWith(p, /候选营地/); if (c) return { type: 'goto', place: c.name }; }
    const seen = seenWith(p, 'R03'); if (seen) return { type: 'move', direction: strip(seen.dir), distance_m: seen.d };
    const known = placeWith(p, /椰果/); if (known) return { type: 'goto', place: known.name };
    return explore(s, p, ctx);
  }
  function foodPlan(s, p, ctx) {
    const f = p.facts, inv = f.inventory;
    for (const [k, n] of [['coconut', '椰果'], ['raw_fish', '生鱼'], ['crab', '甲壳类'], ['shellfish', '贝类']]) if (has(inv, k, k === 'raw_fish' ? 0.5 : 1)) return { type: 'eat', item: n, amount: k === 'shellfish' ? 4 : 1 };
    if (f.here.includes('椰果')) return { type: 'forage', target: '椰果' };
    if (f.daylight && f.here.includes('贝类')) return { type: 'forage', target: '贝类' };
    if (f.daylight && f.here.includes('小型甲壳类')) return { type: 'forage', target: '甲壳类' };
    const seen = seenWith(p, 'R03'); if (seen) return { type: 'move', direction: strip(seen.dir), distance_m: seen.d };
    const known = placeWith(p, /椰果/); if (known) return { type: 'goto', place: known.name };
    return explore(s, p, ctx);
  }

  const RULES = {
    /* 原地等待型：不主动探索，靠身边能拿到的东西。 */
    passive: {
      label: '原地等待型', note: '留在原地休息，只用伸手可及的东西',
      decide(s, p) {
        const f = p.facts;
        if (f.thirst > 30 && f.poolWater) return { type: 'drink', source: '岩池' };
        if ((f.thirst > 30 || f.hunger > 60) && has(f.inventory, 'coconut')) return { type: 'eat', item: '椰果' };
        if ((f.thirst > 30 || f.hunger > 60) && f.here.includes('椰果')) return { type: 'forage', target: '椰果' };
        return night(p) ? { type: 'sleep', hours: 2 } : { type: 'rest', hours: 1 };
      }
    },
    /* 觅食优先型：先解决水和食物，夜里睡觉，白天探索并囤椰果。 */
    forager: {
      label: '觅食优先型', note: '路过石块先捡一块（开椰用），口渴/饥饿时优先找水和食物，夜间睡觉，白天探索囤椰果',
      decide(s, p, ctx) {
        const f = p.facts;
        if (night(p) && f.fatigue > 50 && f.thirst < 60) return { type: 'sleep', hours: 2 };
        if (!has(f.inventory, 'stone') && f.here.includes('石块') && f.thirst < 60) return { type: 'forage', target: '石块' };
        if (f.thirst > 25) return drinkPlan(s, p, ctx);
        if (f.hunger > 45) return foodPlan(s, p, ctx);
        if (f.fatigue > 75) return { type: 'rest', hours: 1 };
        if (night(p)) return { type: 'sleep', hours: 2 };
        if (f.here.includes('椰果') && (f.inventory.coconut || 0) < 4) return { type: 'forage', target: '椰果' };
        return explore(s, p, ctx);
      }
    },
    /* 建设型：先攒枯木和纤维回营地搭集雨器，再按觅食型生活。 */
    builder: {
      label: '集雨建设型', note: '先攒材料在营地搭集雨器，之后以营地为中心活动',
      decide(s, p, ctx) {
        const f = p.facts, inv = f.inventory, R = G.SimRules.ACTION;
        if (night(p) && f.fatigue > 50 && f.thirst < 60) return { type: 'sleep', hours: 2 };
        if (!has(inv, 'stone') && f.here.includes('石块') && f.thirst < 60) return { type: 'forage', target: '石块' };
        if (f.thirst > 35) return drinkPlan(s, p, ctx);
        if (f.hunger > 55) return foodPlan(s, p, ctx);
        if (f.fatigue > 75) return { type: 'rest', hours: 1 };
        if (night(p)) return { type: 'sleep', hours: 2 };
        if (!f.collector) {
          const needWood = (inv.wood || 0) < R.collector_wood_kg.value, needFiber = (inv.fiber || 0) < R.collector_fiber_kg.value;
          if (!needWood && !needFiber) { if (f.nearCamp) return { type: 'build_collector' }; const c = placeWith(p, /候选营地/); if (c) return { type: 'goto', place: c.name }; }
          if (needWood && f.here.includes('枯木')) return { type: 'forage', target: '枯木' };
          if (needFiber && f.here.includes('草叶纤维')) return { type: 'forage', target: '纤维' };
          const want = needWood ? 'R01' : 'R02', seen = seenWith(p, want);
          if (seen) return { type: 'move', direction: strip(seen.dir), distance_m: seen.d };
        }
        if (f.here.includes('椰果') && (inv.coconut || 0) < 4) return { type: 'forage', target: '椰果' };
        return explore(s, p, ctx);
      }
    },
    /* 协作型：觅食型 + 喊话求助、把多余椰果分给说自己渴/饿的人。 */
    cooperative: {
      label: '协作型', note: '在觅食型基础上，渴/饿时喊话，听到别人求助时把多余椰果送过去',
      decide(s, p, ctx) {
        const f = p.facts, inv = f.inventory;
        const asker = f.heard.find(h => /渴|饿|帮/.test(h.text));
        if (asker) s._helpTarget = asker.from;
        if (s._helpTarget && (inv.coconut || 0) >= 2 && f.thirst < 40) {
          const o = f.people.find(x => x.name === s._helpTarget && x.alive);
          if (o && o.d <= 5) { s._helpTarget = null; return { type: 'give', person: o.name, item: '椰果', amount: 1 }; }
          if (o) return { type: 'approach', person: o.name };
        }
        if ((f.thirst > 50 || f.hunger > 70) && f.people.length && !s._asked) { s._asked = true; return { type: 'say', text: '我又渴又饿，谁有椰果或者知道哪里有水？' }; }
        if (f.thirst < 30) s._asked = false;
        if ((f.seen.some(x => x.water) || f.nearPool) && f.people.length && !s._toldWater) { s._toldWater = true; return { type: 'say', text: '这边有岩池积水，可以过来喝。' }; }
        return RULES.forager.decide(s, p, ctx);
      }
    },
    /* 随机游走型：对照组，每次随机走一段，只在极渴时喝水。 */
    wanderer: {
      label: '随机游走型', note: '对照组：随机走动，只在极渴极饿时就地处理',
      decide(s, p, ctx) {
        const f = p.facts;
        if (f.thirst > 50 && (f.poolWater || has(f.inventory, 'coconut'))) return f.poolWater ? { type: 'drink', source: '岩池' } : { type: 'eat', item: '椰果' };
        if (f.here.includes('椰果') && ctx.rnd('pick') < 0.5) return { type: 'forage', target: '椰果' };
        if (f.fatigue > 80) return { type: 'sleep', hours: 2 };
        return explore(s, p, ctx);
      }
    }
  };
  /* 规则策略在求生者对象上记少量临时字段（_lastDir、_helpTarget 等），它们随存档一起保存，
     所以从存档恢复后继续跑，结果与不中断时一致。 */

  function rulePolicy(world) {
    return (s, p, ctx) => {
      const r = RULES[s.strategy] || RULES.forager;
      if (p.facts.nearPool) s._poolDry = !p.facts.poolWater;
      let action = r.decide(s, p, ctx);
      // 同一个动作连续失败两次就换个地方，避免原地反复撞墙。
      const key = JSON.stringify(action);
      s._failStreak = p.facts.lastFailed && s._lastKey === key ? (s._failStreak || 0) + 1 : 0;
      s._lastKey = key;
      if (s._failStreak >= 2 && !['rest', 'sleep'].includes(action.type)) { action = explore(s, p, ctx); s._failStreak = 0; }
      return { action, meta: { source: 'rule:' + s.strategy } };
    };
  }

  /* 回放：按 (求生者, 第几次决策) 取出记录过的动作，用来精确复现一次含 AI 的实验。 */
  function replayPolicy(decisions, fallback) {
    const map = new Map(decisions.map(d => [d.sid + ':' + d.n, d]));
    return (s, p, ctx) => {
      const d = map.get(s.id + ':' + s.decisions);
      if (d) return { action: d.action, meta: { source: 'replay:' + d.source, thought: d.thought, note: d.note } };
      return fallback ? fallback(s, p, ctx) : { action: { type: 'wait' }, meta: { source: 'replay:missing' } };
    };
  }

  /* ---------- AI 策略：每个求生者是一个独立 Agent ----------
     - 每次空闲时调用一次模型：输入=系统设定+自己最近几轮的“看到什么→我做了什么→结果”+此刻的感知文字。
     - 模型返回 {"想法","记下","action"}；“记下”写进自己的长期笔记，以后每轮都会看到。
     - 模型只给出标准动作，结果由 SimEngine 规则结算；格式错误重试一次，仍失败则这一步改用规则策略并记录原因。 */
  const ACTION_GUIDE = [
    '每次只做一个动作。返回严格 JSON，不要输出其他文字：',
    '{"想法":"一两句：你在想什么、为什么这样做","记下":"（可选）想长期记住的事，如地点、计划、和谁的约定；没有就留空","action":{...}}',
    'action 只能是下面之一：',
    '- {"type":"move","direction":"前|右前|右|右后|后|左后|左|左前","distance_m":数字}  方向以你“面前”为准，与眼前描述的方位一致；最多走2小时，遇到海会停下',
    '- {"type":"goto","place":"记得的地点名称，如 地点2"}',
    '- {"type":"approach","person":"看到的人的名字"}',
    '- {"type":"forage","target":"椰果|枯木|纤维|鱼|贝类|甲壳类|石块|空壳碎屑"}  只能采【脚边可动手】列出的东西；礁岸的鱼贝蟹要白天且潮水退下',
    '- {"type":"drink","source":"岩池|集雨器"}  人要在旁边',
    '- {"type":"eat","item":"椰果|生鱼|贝类|甲壳类","amount":数字}  开椰果会同时喝到椰子水；身上有石块更容易打开',
    '- {"type":"build_collector"}  在开阔空地，用枯木3kg+纤维2kg搭集雨器，所有人都能用',
    '- {"type":"rest","hours":数字} / {"type":"sleep","hours":数字}  0.25–8小时',
    '- {"type":"say","text":"说的话"}  附近的人能听到',
    '- {"type":"give","person":"名字","item":"物品名","amount":数字}  对方要在5米内',
    '常识（任何人都知道的，不是攻略）：开一个椰果能喝到约半升椰子水，是岛上最稳的水源；集雨器只有下过雨才会有水；岛上只能搭一个集雨器。',
    '贝类、螃蟹、鱼能充饥，但几乎不解渴；口渴要靠椰子水或淡水。',
    '“记得的地点”是你上次亲眼看到的样子；标着“已采光”的东西那里已经没有了。附近找不到，就得自己往没去过的方向走远些去找，别人不一定知道。',
    '能否成功、花多久、消耗多少由世界规则决定，你无法决定结果，也不要假设结果。'
  ].join('\n');

  function historyMessages(s, maxTurns) {
    const out = [];
    for (const t of (s.agentLog || []).slice(-maxTurns)) {
      out.push({ role: 'user', content: t.p });
      out.push({ role: 'assistant', content: t.a });
    }
    return out;
  }
  function buildMessages(s, p, opts = {}) {
    const persona = s.persona ? `\n你的性格与做事倾向：${s.persona}` : '';
    const lessons = s.lessons ? `\n\n你在之前几局之后自己总结的经验（这是一座新的岛上的新一局，地点和资源分布可能不同）：\n${s.lessons}` : '';
    return [
      { role: 'system', content: `你是荒岛上的求生者“${s.name}”。你只知道描述里写到的东西：没有地图、没有罗盘、没有精确数字，别人的情况只能靠看和听。你的目标是尽量活下去。${persona}${lessons}\n\n${ACTION_GUIDE}` },
      ...historyMessages(s, opts.historyTurns ?? 4),
      { role: 'user', content: p.text + '\n\n现在你要做什么？' }
    ];
  }
  function parseAction(text) {
    const m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) throw Error('模型没有返回 JSON');
    const j = JSON.parse(m[0]);
    const action = j.action || j.动作 || j;
    if (!action || typeof action.type !== 'string') throw Error('JSON 里没有 action.type');
    return { action, thought: String(j.想法 || j.thought || '').slice(0, 300), note: String(j.记下 || j.note || '').slice(0, 120) };
  }
  /* 压缩“上一轮”记入自己的对话记忆：感知只留时间、身体和最近经历，避免越来越长。 */
  function compactPercept(text) {
    return text.split('\n【').filter(x => /^(【)?(时间|身体|脚边可动手|看到的人|听到|最近经历)/.test(x)).map((x, i) => (i ? '【' : '') + x).join('\n').slice(0, 600);
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const sumUsage = (a, b) => ({ prompt_tokens: ((a && a.prompt_tokens) || 0) + ((b && b.prompt_tokens) || 0), completion_tokens: ((a && a.completion_tokens) || 0) + ((b && b.completion_tokens) || 0) });

  /* conn: {endpoint, apiKey, model, maxTokens, historyTurns, fetchImpl, onCall, onStart}。 */
  /* 通用模型请求（AI 求生者决策、复盘反思共用）。 */
  function makeCaller(conn) {
    const fx = conn.fetchImpl || G.fetch.bind(G);
    const isDeepSeek = (() => { try { return new URL(conn.endpoint).hostname === 'api.deepseek.com'; } catch { return false; } })();
    async function call(messages, opts = {}) {
      const body = { model: conn.model, messages, temperature: 0, max_tokens: opts.maxTokens || conn.maxTokens || 800 };
      if (opts.noThinking && isDeepSeek) body.thinking = { type: 'disabled' };
      for (let attempt = 0; ; attempt++) {
        const r = await fx(conn.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + conn.apiKey }, body: JSON.stringify(body) });
        if (r.ok) {
          const j = await r.json(), c = j.choices && j.choices[0], text = (c && c.message && c.message.content) || '';
          // 推理型模型把输出上限全花在思考上时：关闭思考、提高上限再请求一次。
          if (!text.trim() && c && c.finish_reason === 'length' && !opts.noThinking) {
            const again = await call(messages, { noThinking: true, maxTokens: Math.min(8192, body.max_tokens * 3) });
            return { text: again.text, usage: sumUsage(j.usage, again.usage), retried: true };
          }
          return { text, usage: j.usage || null };
        }
        if ((r.status === 429 || r.status >= 500) && attempt < 3) { await sleep(1500 * (attempt + 1) * (attempt + 1)); continue; }
        throw Error('HTTP ' + r.status + (r.status === 401 ? '（Key 无效）' : r.status === 402 ? '（余额不足）' : r.status === 404 ? '（地址或模型名不对）' : ''));
      }
    }
    return call;
  }

  function llmPolicy(conn, fallbackStrategy = 'forager') {
    const call = makeCaller(conn);
    return async (s, p, ctx) => {
      if (!s.ai) return { action: (RULES[s.strategy] || RULES.forager).decide(s, p, ctx), meta: { source: 'rule:' + s.strategy } };
      if (conn.onStart) conn.onStart(s);
      const messages = buildMessages(s, p, conn);
      let usage = { prompt_tokens: 0, completion_tokens: 0, calls: 0 };
      const add = (u, extra = 0) => { usage.calls += 1 + extra; if (u) { usage.prompt_tokens += u.prompt_tokens || 0; usage.completion_tokens += u.completion_tokens || 0; } };
      try {
        let res = await call(messages); add(res.usage, res.retried ? 1 : 0);
        let out;
        try { out = parseAction(res.text); }
        catch (e1) {
          res = await call([...messages, { role: 'assistant', content: res.text.slice(0, 800) }, { role: 'user', content: `上面的回答无法使用（${e1.message}）。请只返回一个符合格式的 JSON。` }]);
          add(res.usage, res.retried ? 1 : 0); out = parseAction(res.text);
        }
        if (!s.agentLog) s.agentLog = [];
        s.agentLog.push({ p: compactPercept(p.text), a: JSON.stringify({ 想法: out.thought, action: out.action }) });
        if (s.agentLog.length > 8) s.agentLog.shift();
        if (conn.onCall) conn.onCall(s, usage);
        return { action: out.action, meta: { source: 'llm:' + conn.model, thought: out.thought, note: out.note, usage } };
      } catch (e) {
        if (conn.onCall) conn.onCall(s, usage, e);
        const r = RULES[fallbackStrategy] || RULES.forager;
        return { action: r.decide(s, p, ctx), meta: { source: 'fallback:' + fallbackStrategy, error: String(e.message || e).slice(0, 200), usage } };
      }
    };
  }

  G.SimPolicies = { RULES, rulePolicy, replayPolicy, llmPolicy, makeCaller, buildMessages, parseAction, ACTION_GUIDE };
})(globalThis);
