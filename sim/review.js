/* 复盘与反思：一局跑完（或暂停）后，逐个求生者看决策时间线、失败原因、身体曲线；
   AI 求生者可以写反思（第一人称经验），带进下一局；每局结果可存入多局对比表。
   只读世界状态，不改变模拟结果。 */
(function (G) {
  'use strict';
  const E = G.SimEngine, R = G.SimRules, Body = G.SimBody;
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const round1 = x => Math.round(x * 10) / 10;
  function hourLabel(h) { const d = E.dayIndex(h) - E.dayIndex(0) + 1, hh = ((h + 9) % 24 + 24) % 24; return `第${d}天 ${String(Math.floor(hh)).padStart(2, '0')}:${String(Math.round(hh % 1 * 60)).padStart(2, '0')}`; }

  function logsOf(world, sid) { return world.log.filter(e => e.sid === sid); }
  /* 统一结果记录（sim/result.js）：按人取全部记录、按“人:第几次决策”建索引。旧存档没有 world.results 时返回空。 */
  function recordsOf(world, sid) { return (world.results || []).filter(r => r.sid === sid); }
  function recordMap(world) { const m = new Map(); for (const r of world.results || []) if (r.sid != null && r.n != null) m.set(r.sid + ':' + r.n, r); return m; }

  /* 失败原因统计：优先用统一结果记录的失败类别；旧存档没有记录时退回按日志文本计数。 */
  function failures(world, sid) {
    const recs = recordsOf(world, sid).filter(r => r.outcome === 'failure');
    const tally = new Map();
    if (recs.length) {
      for (const r of recs) {
        const reason = r.reason ? r.reason.text : '没有做成';
        const category = r.reason ? (G.SimResult ? G.SimResult.reasonLabel(r.reason) : r.reason.label) : '其他';
        const key = `${r.verb}｜${reason}｜${category}`;
        tally.set(key, (tally.get(key) || 0) + 1);
      }
      return [...tally.entries()].map(([k, n]) => { const [verb, reason, category] = k.split('｜'); return { verb, reason, category, n }; }).sort((a, b) => b.n - a.n);
    }
    for (const e of logsOf(world, sid)) {
      const m = /^(.+?)失败：(.+?)。?$/.exec(e.text);
      if (!m) continue;
      const key = `${m[1]}｜${m[2]}`;
      tally.set(key, (tally.get(key) || 0) + 1);
    }
    return [...tally.entries()].map(([k, n]) => { const [verb, reason] = k.split('｜'); return { verb, reason, category: '', n }; }).sort((a, b) => b.n - a.n);
  }
  /* 失败/中断类别统计：{ code, label, n }，按次数从多到少。 */
  function categoryTally(world, sid) {
    const tally = new Map();
    for (const r of recordsOf(world, sid)) {
      if (!r.reason || (r.outcome !== 'failure' && r.outcome !== 'partial' && r.outcome !== 'interrupted')) continue;
      const key = r.reason.code + '｜' + (G.SimResult ? G.SimResult.reasonLabel(r.reason) : r.reason.label);
      tally.set(key, (tally.get(key) || 0) + 1);
    }
    return [...tally.entries()].map(([k, n]) => { const [code, label] = k.split('｜'); return { code, label, n }; }).sort((a, b) => b.n - a.n);
  }
  /* 结果构成统计：成功/部分成功/失败/中断各多少次。 */
  function outcomeTally(world, sid) {
    const t = { success: 0, partial: 0, failure: 0, interrupted: 0 };
    for (const r of recordsOf(world, sid)) if (t[r.outcome] != null) t[r.outcome]++;
    return t;
  }

  /* 决策时间线：每次决策 + 这次动作的结果（世界日志里该求生者在这次与下次决策之间的记录）。
     12-20：日志按时间有序，用二分找区间，避免原先每个决策都 logs.filter 一遍（长局 O(n²)）。 */
  function decisionRows(world, sid) {
    const ds = world.decisions.filter(d => d.sid === sid), logs = logsOf(world, sid), recs = recordMap(world);
    const upper = h => { let lo = 0, hi = logs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (logs[m].hour <= h) lo = m + 1; else hi = m; } return lo; };
    return ds.map((d, i) => {
      const next = i + 1 < ds.length ? ds[i + 1].hour : Infinity;
      const end = upper(next), begin = upper(d.hour);
      const texts = [];
      for (let k = begin - 1; k >= 0 && logs[k].hour === d.hour; k--) if (/^说：/.test(logs[k].text)) texts.unshift(logs[k].text);
      for (let k = begin; k < end; k++) texts.push(logs[k].text);
      const res = texts, rec = recs.get(sid + ':' + d.n) || null;
      return { hour: d.hour, time: hourLabel(d.hour), source: d.source, action: d.action, thought: d.thought || '', note: d.note || '', error: d.error || '', result: res.join(' '), failed: res.some(t => /失败/.test(t)) || !!(rec && rec.outcome === 'failure'), outcome: rec ? rec.outcome : null, record: rec };
    });
  }

  function actionText(a) {
    if (!a) return '';
    const t = a.type;
    if (t === 'move') return `走 ${a.direction || ''} ${a.distance_m || ''} 米`;
    if (t === 'goto') return `前往 ${a.place || ''}`;
    if (t === 'approach') return `走近 ${a.person || ''}`;
    if (t === 'forage') return `采集 ${a.target || ''}`;
    if (t === 'drink') return `喝 ${a.source || ''}`;
    if (t === 'eat') return `吃 ${a.item || ''}${a.amount ? ' ×' + a.amount : ''}`;
    if (t === 'build_collector') return '搭集雨器';
    if (t === 'distill') return '蒸馏海水';
    if (t === 'rest' || t === 'sleep') return `${t === 'sleep' ? '睡' : '休息'} ${a.hours || ''} 小时`;
    if (t === 'say') return `说：“${a.text || ''}”`;
    if (t === 'give') return `给 ${a.person || ''} ${a.item || ''}${a.amount ? ' ×' + a.amount : ''}`;
    return t;
  }

  function usageOf(world, sid) {
    const u = { calls: 0, prompt: 0, completion: 0 };
    for (const d of world.decisions) if (d.sid === sid && d.usage) { u.calls += d.usage.calls || 1; u.prompt += d.usage.prompt_tokens || 0; u.completion += d.usage.completion_tokens || 0; }
    return u;
  }

  function summaryRows(world) {
    return world.survivors.map(s => {
      const b = s.body, fails = failures(world, s.id), u = usageOf(world, s.id);
      const actions = {}; for (const d of world.decisions) if (d.sid === s.id) actions[d.action.type] = (actions[d.action.type] || 0) + 1;
      const outs = outcomeTally(world, s.id), cats = categoryTally(world, s.id);
      return {
        id: s.id, name: s.name, kind: s.ai ? 'AI' : ((G.SimPolicies.RULES[s.strategy] || {}).label || s.strategy), ai: s.ai, lessons: !!s.lessons,
        alive: b.alive, death: b.alive ? '' : `${b.death_cause}（第${b.death_hour}小时）`, survived_h: b.alive ? world.island.hour : b.death_hour,
        water_in_L: round1(b.totals.water_in_L), kcal_in: Math.round(b.totals.kcal_in), thirst: Body.thirst(b), hunger: Body.hunger(b),
        distance_m: Math.round(s.stats.distance_m), decisions: s.decisions, failed: s.stats.failed, top_failure: fails[0] ? `${fails[0].verb}：${fails[0].reason}（${fails[0].n}次）` : '',
        outcomes: outs, top_category: cats[0] ? `${cats[0].label}（${cats[0].n}次）` : '',
        actions, calls: u.calls, prompt_tokens: u.prompt, completion_tokens: u.completion
      };
    });
  }

  /* 身体曲线（SVG）：口渴、饥饿、疲劳 0–100，横轴为模拟小时。 */
  function chartSVG(world, sid, opts = {}) {
    const W = opts.width || 640, H = opts.height || 200, pad = 28;
    const rows = world.timeline.filter(t => t.sid === sid);
    const maxH = Math.max(24, world.island.hour);
    const x = h => pad + (W - pad - 8) * h / maxH, y = v => H - pad - (H - pad - 10) * v / 100;
    const line = (key, col) => rows.length ? `<polyline fill="none" stroke="${col}" stroke-width="2" points="${rows.map(r => `${x(r.hour).toFixed(1)},${y(r[key]).toFixed(1)}`).join(' ')}"/>` : '';
    const grid = [0, 25, 50, 75, 100].map(v => `<line x1="${pad}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="#8884" /><text x="2" y="${y(v) + 4}" font-size="10" fill="#999">${v}</text>`).join('');
    const days = []; for (let h = 0; h <= maxH; h += 24) days.push(`<line x1="${x(h)}" x2="${x(h)}" y1="10" y2="${H - pad}" stroke="#8883"/><text x="${x(h) + 2}" y="${H - 10}" font-size="10" fill="#999">${h}h</text>`);
    const s = world.survivors.find(q => q.id === sid);
    const death = s && !s.body.alive ? `<line x1="${x(s.body.death_hour)}" x2="${x(s.body.death_hour)}" y1="10" y2="${H - pad}" stroke="#e63946" stroke-dasharray="4 3"/><text x="${x(s.body.death_hour) + 3}" y="20" font-size="11" fill="#e63946">✝ ${esc(s.body.death_cause)}</text>` : '';
    const legend = `<text x="${W - 190}" y="14" font-size="11" fill="#f4a261">■ 口渴</text><text x="${W - 130}" y="14" font-size="11" fill="#e9c46a">■ 饥饿</text><text x="${W - 70}" y="14" font-size="11" fill="#2a9d8f">■ 疲劳</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="身体曲线" xmlns="http://www.w3.org/2000/svg">${grid}${days.join('')}${line('thirst', '#f4a261')}${line('hunger', '#e9c46a')}${line('fatigue', '#2a9d8f')}${death}${legend}</svg>`;
  }

  /* 反思：把这一局的经历压缩成一段材料，请这个 AI 自己用第一人称写下下一局的经验。 */
  function reflectionMessages(world, s) {
    const sum = summaryRows(world).find(r => r.id === s.id);
    const fails = failures(world, s.id).slice(0, 8).map(f => `${f.verb}失败：${f.reason} ×${f.n}`);
    const rows = decisionRows(world, s.id);
    const pick = rows.filter((r, i) => r.failed || i % Math.max(1, Math.floor(rows.length / 20)) === 0).slice(-30)
      .map(r => `${r.time}｜${actionText(r.action)}｜想法：${r.thought.slice(0, 60)}｜结果：${r.result.slice(0, 60)}`);
    const material = [
      `结局：${sum.alive ? `活到了第 ${world.island.hour} 小时` : `死于${sum.death}`}；一共喝到约 ${sum.water_in_L} 升，吃进约 ${sum.kcal_in} 千卡；走了 ${sum.distance_m} 米；做了 ${sum.decisions} 个动作，失败 ${sum.failed} 次。`,
      `最常见的失败：${fails.join('；') || '无'}`,
      `动作次数：${Object.entries(sum.actions).map(([k, n]) => `${k} ${n}`).join('、')}`,
      `部分经过（时间｜动作｜当时的想法｜结果）：\n${pick.join('\n')}`,
      s.lessons ? `你这局开始前带着的经验：\n${s.lessons}` : '',
      s.recall ? `你这局开始前记得的反思：\n${s.recall}` : ''
    ].filter(Boolean).join('\n\n');
    return [
      { role: 'system', content: `你是荒岛求生者“${s.name}”，一局求生刚结束。请回顾自己的经历，用第一人称写下下一局要记住的经验：3 到 6 条，每条一句话，具体到“什么情况下该做什么、别做什么”。只写从这次经历里真正学到的，不要编造没发生的事，不要写坐标、编号或具体数字地点（下一局的岛可能不一样）。直接输出这几条，每条一行，以“- ”开头。` },
      { role: 'user', content: material }
    ];
  }
  function cleanLessons(text) {
    return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(l => /^[-•*\d]/.test(l)).map(l => '- ' + l.replace(/^[-•*\d.、)\s]+/, '')).slice(0, 6).join('\n').slice(0, 1200);
  }

  /* 多局对比表的一条记录。 */
  function runRecord(world, extra = {}) {
    return {
      id: `${Date.now().toString(36)}`, date: new Date().toLocaleString(), seed: world.seed, hours: world.island.hour, rules_version: world.rules_version,
      instructions: (world.instructions || []).length, label: extra.label || '',
      members: summaryRows(world).map(r => ({ name: r.name, kind: r.kind, ai: r.ai, lessons: r.lessons, alive: r.alive, survived_h: r.survived_h, death: r.death, water_in_L: r.water_in_L, kcal_in: r.kcal_in, distance_m: r.distance_m, failed: r.failed, decisions: r.decisions, calls: r.calls }))
    };
  }
  function compareRows(records) {
    return records.flatMap(rec => rec.members.map(m => ({ run: rec.id, date: rec.date, label: rec.label, seed: rec.seed, hours: rec.hours, ...m })));
  }

  /* 可打印的复盘报告（自包含 HTML，浏览器里“打印→另存为 PDF”即可得到 PDF）。 */
  function assumptionsHTML() {
    const A = (G.SimRules || {}).ASSUMPTIONS;
    if (!A) return '';
    return `<h2>模型假设（读结果前请看）</h2><ul><li>${esc(A.clock)}</li><li>${esc(A.body)}</li><li>${esc(A.calibration)}</li><li>未模拟：${A.not_modelled.map(esc).join('；')}。</li></ul>`;
  }
  function reportHTML(world, reflections = {}) {
    const rows = summaryRows(world);
    const tbl = `<table><tr><th>求生者</th><th>类型</th><th>结局</th><th>喝到水</th><th>吃进</th><th>走了</th><th>动作/失败</th><th>最常见失败</th><th>模型调用</th></tr>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.kind)}${r.lessons ? '（带经验）' : ''}</td><td>${r.alive ? '存活' : '✝ ' + esc(r.death)}</td><td>${r.water_in_L} L</td><td>${r.kcal_in} kcal</td><td>${r.distance_m} m</td><td>${r.decisions}/${r.failed}</td><td>${esc(r.top_failure)}</td><td>${r.calls}</td></tr>`).join('')}</table>`;
    const per = world.survivors.map(s => {
      const fails = failures(world, s.id), cats = categoryTally(world, s.id), outs = outcomeTally(world, s.id), dr = decisionRows(world, s.id);
      const digest = r => (G.SimResult && r.record) ? G.SimResult.digest(r.record) : '';
      return `<section><h2>${esc(s.name)} <small>${s.ai ? 'AI' : esc((G.SimPolicies.RULES[s.strategy] || {}).label || s.strategy)}</small></h2>${chartSVG(world, s.id)}
        ${reflections[s.name] ? `<h3>这一局后的反思</h3><pre>${esc(reflections[s.name])}</pre>` : ''}
        ${s.lessons ? `<h3>开局时带着的经验</h3><pre>${esc(s.lessons)}</pre>` : ''}
        <h3>结果构成</h3><p>成功 ${outs.success} · 部分成功 ${outs.partial} · 失败 ${outs.failure} · 中断 ${outs.interrupted}</p>
        <h3>失败类别</h3><ul>${cats.map(c => `<li>${esc(c.label)} ×${c.n}</li>`).join('') || '<li>无</li>'}</ul>
        <h3>失败原因</h3><ul>${fails.map(f => `<li>${esc(f.verb)}：${esc(f.reason)}${f.category ? `［${esc(f.category)}］` : ''} ×${f.n}</li>`).join('') || '<li>无</li>'}</ul>
        <h3>决策时间线</h3><table><tr><th>时间</th><th>动作</th><th>想法</th><th>结果与记录</th></tr>${dr.map(r => `<tr class="${r.failed ? 'f' : ''}"><td>${r.time}</td><td>${esc(actionText(r.action))}<br><small>${esc(r.source)}</small></td><td>${esc(r.thought)}</td><td>${esc(r.result)}${r.record ? `<details><summary>结果记录（${esc((G.SimResult && G.SimResult.outcomeLabel(r.record.outcome)) || r.record.outcome)}）</summary><pre>${esc(digest(r))}</pre></details>` : ''}</td></tr>`).join('')}</table></section>`;
    }).join('');
    const instr = (world.instructions || []).map(i => `<li>${hourLabel(i.hour)} 对${esc(i.to)}：“${esc(i.text)}”</li>`).join('');
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>多人岛屿实验复盘 · 种子 ${world.seed}</title><style>body{font:14px/1.6 system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#222}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #ccc;padding:4px 6px;vertical-align:top;text-align:left}tr.f td{background:#fff3f0}pre{white-space:pre-wrap;background:#f6f6f6;padding:8px}svg{background:#1b2a35;border-radius:6px}section{page-break-inside:avoid;margin-top:28px}small{color:#777}</style></head><body>
      <h1>多人岛屿实验复盘</h1><p>种子 ${world.seed} · 规则版本 ${esc(world.rules_version)} · 模拟到 ${hourLabel(world.island.hour)}（第 ${world.island.hour} 小时）· 导出于 ${new Date().toLocaleString()}</p>
      ${tbl}${instr ? `<h2>研究者说过的话</h2><ul>${instr}</ul>` : ''}${per}
      ${assumptionsHTML()}
      <p><small>说明：结果由规则按种子计算；AI 只决定动作。标为“模拟设定”的参数见网页“规则参数与来源”。</small></p></body></html>`;
  }

  G.SimReview = { failures, categoryTally, outcomeTally, recordsOf, recordMap, decisionRows, actionText, summaryRows, chartSVG, reflectionMessages, cleanLessons, runRecord, compareRows, reportHTML, hourLabel, esc };
})(globalThis);
