/* 轮回实验（v5.8）：单个 AI 求生者一条命接一条命地活。
   每条命跑到死亡或观察上限 → 让 AI 回顾这条命写经验 → 经验并入“经验库”（合并、精简、标明来自第几条命）→ 带着经验库开始下一条命。
   同时跑两组参照（各自独立的世界，不共享资源）：
     - 不带反思的 AI：同样的种子、同样的条数，每条命都从零开始（证明是反思起了作用）；
     - 规则觅食者：同样的种子，免费，作为环境难度的参照。
   世界规则冻结在当前版本（sim-rules-2.0），结果仍按种子确定性结算；AI 只决定动作。
   本文件只含逻辑，可在 Node 里测试；页面部分在文件末尾，只在浏览器里挂载。 */
(function (G) {
  'use strict';
  const E = G.SimEngine, P = G.SimPolicies, V = G.SimReview, R = G.SimRules;
  const NAME = '阿岩';
  const ARMS = { reflect: '带反思的 AI', plain: '不带反思的 AI（对照）', rule: '规则觅食者（参照）' };
  const DEFAULTS = { lives: 8, seed: 1, seedMode: 'same', maxDays: 10, control: true, maxItems: 10, maxChars: 1000, persona: '' };

  function config(c = {}) {
    const x = { ...DEFAULTS, ...c };
    x.lives = Math.max(1, Math.min(50, Math.round(x.lives) || 1));
    x.maxDays = Math.max(1, Math.min(x.scenario === 'last-human-v1' ? 365 : 30, Number(x.maxDays) || 10));
    x.maxHours = x.maxDays * 24;
    x.seed = Math.round(Number(x.seed) || 1);
    x.maxItems = Math.max(3, Math.min(20, Math.round(x.maxItems) || 10));
    x.maxChars = Math.max(300, Math.min(1200, Math.round(x.maxChars) || 1000));
    return x;
  }
  const seedFor = (cfg, life) => cfg.seedMode === 'vary' ? cfg.seed + life - 1 : cfg.seed;
  /* 运行顺序：按条数交错（第1条命的三组都跑完再跑第2条），中途暂停时三组的曲线长度一致，便于比较。 */
  function plan(cfg) {
    const jobs = [];
    for (let i = 1; i <= cfg.lives; i++) {
      const seed = seedFor(cfg, i);
      jobs.push({ arm: 'reflect', life: i, seed });
      if (cfg.control) jobs.push({ arm: 'plain', life: i, seed });
      jobs.push({ arm: 'rule', life: i, seed });
    }
    return jobs;
  }
  /* 预计调用次数（上限）：每条 AI 命都活满观察上限时的调用次数，加上反思和经验合并。callsPerDay 取实测量级。 */
  function estimate(cfg, opts = {}) {
    const perDay = opts.callsPerDay || 60, tokPerCall = opts.tokensPerCall || 2700, outPerCall = opts.outPerCall || 80;
    const aiLives = cfg.lives * (cfg.control ? 2 : 1);
    const decide = Math.round(aiLives * cfg.maxDays * perDay);
    const reflect = cfg.lives, merge = Math.ceil(cfg.lives / 2);
    const calls = decide + reflect + merge;
    const inTok = decide * tokPerCall + (reflect + merge) * 2000, outTok = decide * outPerCall + (reflect + merge) * 300;
    return { aiLives, decide, reflect, merge, calls, inTok, outTok, perLifeDay: perDay };
  }

  /* ---------- 经验库 ---------- */
  const stripTag = t => String(t).replace(/[（(]第[\d、,，\s]+条命[)）]\s*$/, '').trim();
  const norm = t => stripTag(t).replace(/[\s，。、；：！？“”"'‘’（）()…·-]/g, '');
  function libraryText(lib) { return (lib.items || []).map(x => `- ${x.text}（第${x.lives.join('、')}条命）`).join('\n'); }
  function libraryChars(lib) { return libraryText(lib).length; }
  /* 并入一条命写的新经验：去掉重复（相同的经验只记一次、合并来源），超出条数或字数时先删最旧的。 */
  function addLessons(lib, text, life, cfg) {
    const items = (lib.items || []).map(x => ({ text: x.text, lives: x.lives.slice() }));
    for (const line of String(text || '').split('\n')) {
      const t = stripTag(line.replace(/^[-•*\d.、)\s]+/, ''));
      if (!t) continue;
      const k = norm(t), same = items.find(x => norm(x.text) === k || (k.length > 8 && (norm(x.text).includes(k) || k.includes(norm(x.text)))));
      if (same) { if (!same.lives.includes(life)) same.lives.push(life); if (t.length > same.text.length && t.length <= 120) same.text = t; }
      else items.push({ text: t.slice(0, 120), lives: [life] });
    }
    const out = { items };
    trim(out, cfg);
    return out;
  }
  function trim(lib, cfg) {
    const latest = x => Math.max(...x.lives);
    while (lib.items.length > cfg.maxItems || (lib.items.length > 1 && libraryChars(lib) > cfg.maxChars)) {
      let k = 0;
      lib.items.forEach((x, i) => { const a = lib.items[k]; if (latest(x) < latest(a) || (latest(x) === latest(a) && x.lives.length < a.lives.length)) k = i; });
      lib.items.splice(k, 1);
    }
    return lib;
  }
  const needsMerge = (lib, cfg) => lib.items.length > Math.max(3, cfg.maxItems - 2) || libraryChars(lib) > cfg.maxChars * 0.8;
  function mergeMessages(lib, cfg) {
    return [
      { role: 'system', content: `你是荒岛求生者“${NAME}”。下面是你在前几条命里写下的经验。请把它们整理成一份更短的经验清单：合并说的是同一件事的条目，删掉互相矛盾或已被后来证明不对的，保留最管用的。不超过 ${Math.max(3, cfg.maxItems - 2)} 条，每条一句话，以“- ”开头；每条末尾保留来源，写成“（第2、5条命）”这样，合并时把来源合在一起。不要编新的经验，不要写坐标或编号。` },
      { role: 'user', content: libraryText(lib) }
    ];
  }
  function parseMerged(text, lib, cfg) {
    const items = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const l = raw.trim();
      if (!/^[-•*]/.test(l)) continue;
      const m = l.match(/[（(]第([\d、,，\s]+)条命[)）]\s*$/);
      const lives = m ? [...new Set(m[1].split(/[、,，\s]+/).map(Number).filter(n => n >= 1))].sort((a, b) => a - b) : [];
      const t = stripTag(l.replace(/^[-•*\s]+/, ''));
      if (t && lives.length) items.push({ text: t.slice(0, 120), lives });
    }
    if (!items.length) return null;
    return trim({ items }, cfg);
  }

  /* ---------- 一条命 ---------- */
  function newWorld(job, cfg, lib) {
    return E.create({ seed: job.seed, maxHours: cfg.maxHours, survivors: [{ name: NAME, ai: job.arm !== 'rule', strategy: 'forager', persona: job.arm === 'rule' ? '' : cfg.persona, lessons: job.arm === 'reflect' ? libraryText(lib) : '' }], params: job.params || null });
  }
  function lifeRow(world, job) {
    const s = world.survivors[0], sm = E.survivorSummary(world, s);
    const ds = world.decisions.filter(d => d.sid === s.id);
    const u = ds.reduce((a, d) => { if (d.usage) { a.calls += d.usage.calls || 0; a.prompt += d.usage.prompt_tokens || 0; a.completion += d.usage.completion_tokens || 0; } return a; }, { calls: 0, prompt: 0, completion: 0 });
    return {
      arm: job.arm, arm_label: ARMS[job.arm] || job.arm, life: job.life, seed: job.seed, rules_version: R.version + (G.SimReferee && G.SimReferee.uiOn() ? '+referee-v3' : ''), params: world.params ? (G.SimParams ? G.SimParams.describe(world.params) : JSON.stringify(world.params)) : '默认',
      alive_at_end: sm.alive_at_end, survived_h: sm.survived_hours, death: sm.death_cause || (sm.alive_at_end ? '活到上限' : ''),
      water_in_L: sm.water_in_L, kcal_in: sm.kcal_in, distance_m: sm.distance_m, actions: sm.actions, failed: sm.failed_actions,
      fallback: ds.filter(d => /^fallback/.test(d.source)).length, calls: u.calls, prompt_tokens: u.prompt, completion_tokens: u.completion,
      lessons_in: job.arm === 'reflect' ? (s.lessons ? s.lessons.split('\n').length : 0) : 0
    };
  }
  function decisionsRecord(world, job, extra = {}) {
    return { kind: 'olorua-multi-decisions', lives: { arm: job.arm, life: job.life }, seed: world.seed, maxHours: world.config.maxHours, rules_version: world.rules_tag || R.version, params: world.params || null,
      // 12-20：记下情景设置，训练数据重放与回放才能还原（普通多人局 scenario 为空）
      config: { scenario: world.config?.scenario || undefined, label: world.config?.label || '' },
      survivors: world.survivors.map(s => ({ id: s.id, name: s.name, strategy: s.strategy, ai: s.ai, persona: s.persona, lessons: s.lessons || '', ...(s.role ? { role: s.role } : {}), ...(s.characterProfile ? { characterProfile:s.characterProfile } : {}), ...(s.rules ? { rules: s.rules } : {}), ...(s.recall ? { recall: s.recall } : {}) })),
      instructions: [], reflections: extra.reflection ? { [NAME]: extra.reflection } : {}, llm_settings: extra.llm_settings || null, decisions: world.decisions, results: world.results || [] };
  }

  /* 实验状态（可整个存进 localStorage）：cfg、jobs、next（下一个要跑的）、rows（已完成的命）、lib（经验库）、history（每条命后的经验库）。 */
  function newExperiment(c) {
    const cfg = config(c);
    return { id: 'L' + Date.now().toString(36), created: new Date().toLocaleString(), cfg, jobs: plan(cfg), next: 0, rows: [], lib: { items: [] }, history: [], current: null };
  }

  /* 跑一个任务（一条命/一个种子）。deps: { llm, shouldPause(), onStep(world, job), saveWorld(idx, json), loadWorld(idx) }。
     返回 { status: 'paused' | 'done', world }。各任务的世界互相独立，可以并行跑。 */
  async function runJob(exp, idx, deps) {
    const job = exp.jobs[idx], cfg = exp.cfg;
    let world = null;
    const saved = deps.loadWorld ? await deps.loadWorld(idx) : null;
    if (saved) world = E.restore(saved);
    if (!world) world = newWorld(job, cfg, exp.lib || { items: [] });
    if (deps.onWorld) deps.onWorld(world, job);
    const decide = job.arm === 'rule' ? P.rulePolicy(world) : deps.llm;
    let paused = false;
    await E.runUntil(world, decide, cfg.maxHours, async w => {
      if (deps.onStep) await deps.onStep(w, job);
      if (deps.shouldPause && deps.shouldPause()) { paused = true; return false; }
      return true;
    });
    if (paused && !world.finished) { if (deps.saveWorld) await deps.saveWorld(idx, E.serialize(world)); return { status: 'paused', world }; }
    return { status: 'done', world };
  }

  /* 轮回实验：按顺序跑下一个任务；反思组跑完一条命后写反思、更新经验库。返回 'paused' | 'done' | 'finished'。 */
  async function runNext(exp, deps) {
    if (exp.next >= exp.jobs.length) return 'finished';
    const job = exp.jobs[exp.next], cfg = exp.cfg;
    const idx = exp.next;
    const r0 = await runJob(exp, idx, { ...deps, loadWorld: exp.current && exp.current.job === idx ? () => deps.loadWorld(idx) : null, saveWorld: (i, j) => deps.saveWorld(i, j) });
    const world = r0.world;
    if (r0.status === 'paused') { exp.current = { job: idx, hour: world.island.hour }; return 'paused'; }
    const row = lifeRow(world, job);
    let reflection = '';
    if (job.arm === 'reflect') {
      try {
        const r = await deps.call(V.reflectionMessages(world, world.survivors[0]), { maxTokens: 600, json: false });
        if (deps.onUsage) deps.onUsage(r);
        reflection = V.cleanLessons(P.stripThinking(r.text));
      } catch (e) { row.reflect_error = String(e.message || e).slice(0, 160); }
      if (reflection) {
        let lib = addLessons(exp.lib, reflection, job.life, cfg);
        if (needsMerge(lib, cfg)) {
          try {
            const r = await deps.call(mergeMessages(lib, cfg), { maxTokens: 700, json: false });
            if (deps.onUsage) deps.onUsage(r);
            const merged = parseMerged(P.stripThinking(r.text), lib, cfg);
            if (merged) { lib = merged; row.merged = true; }
          } catch (e) { row.merge_error = String(e.message || e).slice(0, 160); }
        }
        exp.lib = lib;
      }
      row.reflection = reflection;
      row.lessons_after = libraryText(exp.lib);
      exp.history.push({ life: job.life, lessons: row.lessons_after });
    }
    if (deps.saveRecord) await deps.saveRecord(`${exp.id}:${job.arm}:${job.life}`, decisionsRecord(world, job, { reflection, llm_settings: deps.llm_settings }));
    exp.rows.push(row);
    exp.current = null;
    exp.next++;
    return exp.next >= exp.jobs.length ? 'finished' : 'done';
  }

  /* ---------- 汇总与输出 ---------- */
  const METRICS = { survived_h: '存活时间（小时）', water_in_L: '喝到的水（升）', kcal_in: '吃进的热量（千卡）' };
  const COLORS = { reflect: '#e8a23a', plain: '#7aa6d6', rule: '#7fbf7f' };
  function curve(rows, arm, metric) { return rows.filter(r => r.arm === arm).sort((a, b) => a.life - b.life).map(r => [r.life, Number(r[metric]) || 0]); }
  function chartSVG(exp, metric = 'survived_h', w = 640, h = 260) {
    const rows = exp.rows, n = exp.cfg.lives, arms = Object.keys(ARMS).filter(a => a !== 'plain' || exp.cfg.control);
    const maxY = Math.max(metric === 'survived_h' ? exp.cfg.maxHours : 1, ...rows.map(r => Number(r[metric]) || 0)) * 1.05;
    const L = 52, B = 34, T = 14, Rr = 12, x = i => L + (n === 1 ? 0.5 : (i - 1) / (n - 1)) * (w - L - Rr), y = v => T + (1 - v / maxY) * (h - T - B);
    let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${METRICS[metric]}学习曲线" style="max-width:${w}px;background:var(--chart-bg,#1b2a35);border-radius:6px">`;
    /* 颜色用页面主题变量（网页里跟随深浅色）；导出的独立报告没有这些变量，回落到原来的深色配色。 */
    const ink = 'style="fill:var(--chart-ink,#cbd5dc)"', grid = 'style="stroke:var(--chart-grid,#ffffff22)"';
    for (let k = 0; k <= 4; k++) { const v = maxY * k / 4; s += `<line x1="${L}" x2="${w - Rr}" y1="${y(v)}" y2="${y(v)}" ${grid}/><text x="${L - 6}" y="${y(v) + 4}" ${ink} font-size="11" text-anchor="end">${Math.round(v)}</text>`; }
    for (let i = 1; i <= n; i++) s += `<text x="${x(i)}" y="${h - 12}" ${ink} font-size="11" text-anchor="middle">${i}</text>`;
    s += `<text x="${(w + L) / 2}" y="${h - 1}" ${ink} opacity=".75" font-size="10" text-anchor="middle">第几条命</text>`;
    if (metric === 'survived_h') s += `<line x1="${L}" x2="${w - Rr}" y1="${y(exp.cfg.maxHours)}" y2="${y(exp.cfg.maxHours)}" style="stroke:var(--chart-ink,#ffffff55)" opacity=".45" stroke-dasharray="4 4"/>`;
    arms.forEach((a, ai) => {
      const pts = curve(rows, a, metric);
      if (pts.length) {
        s += `<polyline fill="none" stroke="${COLORS[a]}" stroke-width="2" points="${pts.map(([i, v]) => `${x(i)},${y(v)}`).join(' ')}"/>`;
        for (const [i, v] of pts) s += `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${COLORS[a]}"><title>${ARMS[a]} 第${i}条命：${v}</title></circle>`;
      }
      s += `<rect x="${L + 8 + ai * 170}" y="${T + 2}" width="10" height="10" fill="${COLORS[a]}"/><text x="${L + 22 + ai * 170}" y="${T + 11}" ${ink} font-size="11">${ARMS[a]}</text>`;
    });
    return s + '</svg>';
  }
  function armStats(rows, arm) {
    const rs = rows.filter(r => r.arm === arm);
    if (!rs.length) return null;
    const mean = k => +(rs.reduce((a, r) => a + (Number(r[k]) || 0), 0) / rs.length).toFixed(1);
    const half = Math.ceil(rs.length / 2), early = rs.slice(0, half), late = rs.slice(half);
    const m = (xs, k) => xs.length ? +(xs.reduce((a, r) => a + (Number(r[k]) || 0), 0) / xs.length).toFixed(1) : null;
    const deaths = {}; for (const r of rs) deaths[r.death] = (deaths[r.death] || 0) + 1;
    return { arm, label: ARMS[arm], n: rs.length, mean_survived_h: mean('survived_h'), mean_water_L: mean('water_in_L'), mean_kcal: mean('kcal_in'),
      early_survived_h: m(early, 'survived_h'), late_survived_h: m(late, 'survived_h'), deaths: Object.entries(deaths).map(([k, v]) => `${k}×${v}`).join('、'), calls: rs.reduce((a, r) => a + r.calls, 0) };
  }
  function csvRows(exp) { return exp.rows.map(r => ({ experiment: exp.id, seed_mode: exp.cfg.seedMode, max_hours: exp.cfg.maxHours, ...r, lessons_after: r.lessons_after || '', reflection: r.reflection || '' })); }
  function reportHTML(exp, extra = {}) {
    const esc = V.esc, st = Object.keys(ARMS).map(a => armStats(exp.rows, a)).filter(Boolean);
    const A = R.ASSUMPTIONS || {};
    const tbl = `<table><tr><th>第几条命</th><th>种子</th>${Object.keys(ARMS).filter(a => a !== 'plain' || exp.cfg.control).map(a => `<th>${ARMS[a]}<br><small>存活小时 · 水 L · 千卡 · 死因</small></th>`).join('')}</tr>${Array.from({ length: exp.cfg.lives }, (_, i) => i + 1).map(i => `<tr><td>${i}</td><td>${seedFor(exp.cfg, i)}</td>${Object.keys(ARMS).filter(a => a !== 'plain' || exp.cfg.control).map(a => { const r = exp.rows.find(x => x.arm === a && x.life === i); return `<td>${r ? `${r.survived_h} · ${r.water_in_L} · ${r.kcal_in} · ${esc(r.death)}` : '—'}</td>`; }).join('')}</tr>`).join('')}</table>`;
    const hist = exp.history.map(h => `<h3>第 ${h.life} 条命之后的经验库</h3><pre>${esc(h.lessons)}</pre>`).join('');
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>轮回实验报告 · ${esc(exp.id)}</title><style>body{font:14px/1.6 system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#222}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}pre{white-space:pre-wrap;background:#f6f6f6;padding:8px}small{color:#777}</style></head><body>
      <h1>轮回实验报告</h1>
      <p>实验 ${esc(exp.id)} · 建于 ${esc(exp.created)} · 规则版本 ${esc(R.version)} · ${exp.cfg.lives} 条命 · ${exp.cfg.seedMode === 'vary' ? `每条命换种子（从 ${exp.cfg.seed} 起）` : `每条命同一个种子 ${exp.cfg.seed}`} · 每条命最多 ${exp.cfg.maxDays} 天 · 已完成 ${exp.next}/${exp.jobs.length} 个任务${extra.llm_settings ? ` · 模型 ${esc(extra.llm_settings.model)}（${esc(extra.llm_settings.api || '')}，温度 ${extra.llm_settings.temperature}）` : ''}</p>
      <h2>学习曲线</h2>${Object.keys(METRICS).map(k => `<h3>${METRICS[k]}</h3>${chartSVG(exp, k)}`).join('')}
      <h2>各组汇总</h2><table><tr><th>组</th><th>命数</th><th>平均存活（小时）</th><th>前一半 → 后一半</th><th>平均喝水 L</th><th>平均千卡</th><th>死因</th><th>模型调用</th></tr>${st.map(s => `<tr><td>${esc(s.label)}</td><td>${s.n}</td><td>${s.mean_survived_h}</td><td>${s.early_survived_h} → ${s.late_survived_h ?? '—'}</td><td>${s.mean_water_L}</td><td>${s.mean_kcal}</td><td>${esc(s.deaths)}</td><td>${s.calls}</td></tr>`).join('')}</table>
      <h2>每条命</h2>${tbl}
      <h2>经验库的变化</h2>${hist || '<p>还没有反思。</p>'}
      <h2>读结果前请看</h2><ul><li>三组各在独立的世界里跑，同一条命用同一个种子，不共享资源。</li><li>“不带反思的 AI”每条命都从零开始，用来区分“反思起了作用”和“模型本身的随机波动”。</li>${A.body ? `<li>${esc(A.body)}</li>` : ''}${A.not_modelled ? `<li>未模拟：${A.not_modelled.map(esc).join('；')}。</li>` : ''}</ul>
    </body></html>`;
  }

  function showMap(data) {
    if (!$('mapBar')) return;
    if (data?.places) delete data.places['01'];
    $('mapBar').hidden = !data;
    $('mapSummary').textContent = data ? data.summary : '';
    G.storyMap = data;
    G.dispatchEvent(new Event('story-map'));
  }
  function recordMap(st, world, title) {
    const s = world.survivors[0], hour = world.island.hour;
    const m = st.map || (st.map = { trail: [], places: {} });
    const last = m.trail[m.trail.length - 1];
    if (!last || last[0] !== s.pos[0] || last[1] !== s.pos[1]) {
      m.trail.push(s.pos.slice());
      if (m.trail.length > 25) m.trail.shift();
    }
    for (const p of s.memory.places) {
      if (p.site && p.site !== '01') m.places[p.site] = { pos: p.pos.slice(), name: p.name.replace(/^地点\d+：/, '') };
    }
    m.buildings = (world.structures || []).map(x => ({ pos: x.pos.slice(), name: x.name, shelter: x.shelter }));
    if (world.island.collector) {
      m.buildings.push({ pos: E.collectorPos(world.island).slice(), name: '集雨器' });
    }
    m.hour = hour;
    m.person = s.name + (s.body.alive ? '' : ' · 最后位置');
    m.summary = `${title} · 已探索 ${Object.keys(m.places).length} 处 · 建成 ${m.buildings.length} 处`;
    showMap(m);
  }

  G.SimLives = { showMap, recordMap, NAME, ARMS, METRICS, DEFAULTS, config, plan, seedFor, estimate, addLessons, libraryText, libraryChars, needsMerge, mergeMessages, parseMerged, newWorld, lifeRow, newExperiment, runJob, runNext, chartSVG, armStats, csvRows, reportHTML, decisionsRecord };

  /* ---------- 页面（多人页“7 轮回实验”） ---------- */
  if (typeof document === 'undefined') return;
  const KEY = 'olorua.lives.' + G.SimRules.version;
  const $ = id => document.getElementById(id);
  let exp = null, running = false, pauseReq = false;
  /* 每条命的决策记录和暂停时的世界存进 IndexedDB（体积大，不放 localStorage）。 */
  const idb = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('olorua-lives-' + G.SimRules.version, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
    const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('kv', mode), st = t.objectStore('kv'), q = fn(st); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
    return { get: k => tx('readonly', st => st.get(k)), set: (k, v) => tx('readwrite', st => st.put(v, k)), del: k => tx('readwrite', st => st.delete(k)), keys: () => tx('readonly', st => st.getAllKeys()) };
  })();
  G.SimLives.idb = idb;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(exp)); } catch { } };
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const readCfg = () => config({ lives: +$('lvLives').value, seed: +$('lvSeed').value, seedMode: $('lvSeedMode').value, maxDays: +$('lvDays').value, control: $('lvControl').checked, maxItems: +$('lvItems').value, maxChars: +$('lvChars').value, persona: $('lvPersona').value.trim() });
  function showEstimate() {
    const cfg = readCfg(), e = estimate(cfg);
    const pin = +$('lvPriceIn').value || 0, pout = +$('lvPriceOut').value || 0, local = G.MultiUI && G.MultiUI.isLocal();
    const cost = (e.inTok * pin + e.outTok * pout) / 1e6;
    $('lvEstimate').textContent = `预计最多 ${e.calls.toLocaleString()} 次模型调用（${e.aiLives} 条 AI 命 × 每条最多 ${cfg.maxDays} 天 × 约 ${e.perLifeDay} 次/天，加反思 ${e.reflect} 次、经验合并约 ${e.merge} 次），约 ${(e.inTok / 1e6).toFixed(1)} 百万输入 + ${(e.outTok / 1e6).toFixed(2)} 百万输出 tokens。${local ? '当前是本地模型，不花钱。' : `按上面的单价估计最多约 ¥${cost.toFixed(2)}；AI 早死会少很多。`}规则参照组免费。`;
  }
  function render() {
    showEstimate();
    if (!exp) { $('lvStatus').textContent = '还没有实验。'; $('lvChart').innerHTML = ''; $('lvTable').innerHTML = ''; $('lvLib').textContent = ''; ['lvPause', 'lvResume', 'lvCsv', 'lvReport', 'lvRecords', 'lvClear'].forEach(id => $(id).disabled = true); return; }
    const job = exp.jobs[exp.next];
    $('lvStatus').textContent = exp.next >= exp.jobs.length ? `实验 ${exp.id} 已完成：${exp.cfg.lives} 条命。` : `实验 ${exp.id}：已完成 ${exp.next}/${exp.jobs.length} 个任务${running ? `，正在跑第 ${job.life} 条命 · ${ARMS[job.arm]}` : exp.current ? `，暂停在第 ${job.life} 条命 · ${ARMS[job.arm]}（第 ${exp.current.hour} 小时）` : ''}。`;
    $('lvChart').innerHTML = chartSVG(exp, $('lvMetric').value);
    const st = Object.keys(ARMS).map(a => armStats(exp.rows, a)).filter(Boolean);
    $('lvTable').innerHTML = `<table class="review"><thead><tr><th>组</th><th>命数</th><th>平均存活（小时）</th><th>前一半 → 后一半</th><th>平均喝水 L</th><th>平均千卡</th><th>死因</th><th>模型调用</th></tr></thead><tbody>${st.map(s => `<tr><td>${V.esc(s.label)}</td><td>${s.n}</td><td>${s.mean_survived_h}</td><td>${s.early_survived_h} → ${s.late_survived_h ?? '—'}</td><td>${s.mean_water_L}</td><td>${s.mean_kcal}</td><td>${V.esc(s.deaths)}</td><td>${s.calls}</td></tr>`).join('')}</tbody></table>
      <details><summary>每条命明细</summary><table class="review"><thead><tr><th>命</th><th>组</th><th>种子</th><th>存活小时</th><th>结局</th><th>水 L</th><th>千卡</th><th>动作/失败</th><th>改用规则</th><th>带着经验条数</th></tr></thead><tbody>${exp.rows.map(r => `<tr><td>${r.life}</td><td>${V.esc(r.arm_label)}</td><td>${r.seed}</td><td>${r.survived_h}</td><td>${V.esc(r.death)}</td><td>${r.water_in_L}</td><td>${r.kcal_in}</td><td>${r.actions}/${r.failed}</td><td>${r.fallback}</td><td>${r.lessons_in}</td></tr>`).join('')}</tbody></table></details>`;
    $('lvLib').textContent = libraryText(exp.lib) || '（经验库还是空的）';
    $('lvPause').disabled = !running || pauseReq; $('lvPause').textContent = pauseReq ? '正在停下…' : '暂停';
    $('lvResume').disabled = running || exp.next >= exp.jobs.length;
    $('lvNew').disabled = running;
    ['lvCsv', 'lvReport', 'lvRecords'].forEach(id => $(id).disabled = !exp.rows.length);
    $('lvClear').disabled = running;
  }
  async function loop() {
    if (running || !exp) return;
    const c = G.MultiUI.conn();
    if (!c) { $('lvStatus').textContent = '请先在“1 设置 → AI 模型连接”里填好模型（本地 Ollama 不用 Key）。'; return; }
    const llm = P.llmPolicy(c), call = P.makeCaller(c), settings = llm.settings ? llm.settings() : null;
    running = true; pauseReq = false; render();
    if (!c.local) G.CostMeter?.startRun('轮回实验');
    let out = 'done', lastPaint = 0;
    const mapStep = (w, job) => {
      const key = job.arm + ':' + job.life;
      if (exp.mapJob !== key) { exp.map = null; exp.mapJob = key; }
      recordMap(exp, w, `第 ${job.life} 次 · ${ARMS[job.arm]} · ${E.clockWords(w.island.hour)}`);
    };
    try {
      while (out === 'done') {
        out = await runNext(exp, {
          llm, call, llm_settings: settings,
          shouldPause: () => pauseReq,
          onUsage: r => G.CostMeter?.addUsage(r.usage ? { ...r.usage, calls: 1 } : null, { local: c.local }),
          onWorld: mapStep,
          onStep: async (w, job) => { mapStep(w, job); if (Date.now() - lastPaint > 400) { lastPaint = Date.now(); $('lvStatus').textContent = `实验 ${exp.id}：第 ${job.life}/${exp.cfg.lives} 条命 · ${ARMS[job.arm]} · 第 ${w.island.hour} 小时${w.survivors[0].body.alive ? '' : '（已死亡）'}`; await (G.KeepAlive ? G.KeepAlive.tick() : new Promise(r => setTimeout(r, 0))); } },
          saveWorld: (i, j) => idb.set(exp.id + ':current', j), loadWorld: () => idb.get(exp.id + ':current'),
          saveRecord: (k, rec) => idb.set(k, rec)
        });
        save(); render();
      }
    } catch (e) { $('lvStatus').textContent = '运行出错：' + e.message + '（进度已保存，可以点“继续”）'; }
    running = false; pauseReq = false;
    if (!c.local) G.CostMeter?.endRun();
    save(); render();
    if (out === 'paused') $('lvStatus').textContent += ' 已暂停，进度已保存（刷新页面也不丢），点“继续”接着跑。';
  }
  function init() {
    if (!$('lives')) return;
    exp = load();
    showMap(exp?.map || null);
    if ($('mapOpen')) $('mapOpen').onclick = () => G.dispatchEvent(new Event('story-locate'));
    if (exp?.current && !exp.map) {
      const old = exp;
      idb.get(exp.id + ':current').then(json => {
        if (json && old === exp && !running && !exp.map) recordMap(exp, E.restore(json), '已暂停');
      }).catch(() => {});
    }
    if (exp) { const c = exp.cfg; $('lvLives').value = c.lives; $('lvSeed').value = c.seed; $('lvSeedMode').value = c.seedMode; $('lvDays').value = c.maxDays; $('lvControl').checked = c.control; $('lvItems').value = c.maxItems; $('lvChars').value = c.maxChars; $('lvPersona').value = c.persona || ''; }
    for (const id of ['lvLives', 'lvSeed', 'lvSeedMode', 'lvDays', 'lvControl', 'lvItems', 'lvChars', 'lvPriceIn', 'lvPriceOut']) $(id).addEventListener('input', showEstimate);
    $('lvMetric').onchange = render;
    $('lvNew').onclick = async () => {
      if (exp && exp.next < exp.jobs.length && !confirm('当前实验还没跑完，开始新实验会替换它（已导出的文件不受影响）。继续？')) return;
      if (exp) await idb.del(exp.id + ':current').catch(() => { });
      showMap(null); exp = newExperiment(readCfg()); save(); render(); loop();
    };
    $('lvPause').onclick = () => { if (running) { pauseReq = true; render(); } };
    $('lvResume').onclick = loop;
    $('lvCsv').onclick = () => G.MultiUI.download(`olorua-lives-${exp.id}.csv`, E.toCSV(csvRows(exp)), 'text/csv');
    $('lvReport').onclick = async () => { const rec = await idb.get(`${exp.id}:reflect:1`).catch(() => null); G.MultiUI.download(`olorua-lives-${exp.id}-report.html`, reportHTML(exp, { llm_settings: rec && rec.llm_settings }), 'text/html'); };
    $('lvRecords').onclick = async () => {
      const recs = [];
      for (const r of exp.rows) { const rec = await idb.get(`${exp.id}:${r.arm}:${r.life}`).catch(() => null); if (rec) recs.push(rec); }
      G.MultiUI.download(`olorua-lives-${exp.id}-decisions.json`, JSON.stringify({ kind: 'olorua-lives-decisions', experiment: exp.id, cfg: exp.cfg, rules_version: R.version, lives: recs }, null, 1), 'application/json');
    };
    $('lvClear').onclick = async () => {
      if (!exp || !confirm('清除这个轮回实验（进度、经验库和本机保存的决策记录）？先导出需要的文件。')) return;
      const keys = await idb.keys().catch(() => []);
      for (const k of keys) if (String(k).startsWith(exp.id + ':')) await idb.del(k).catch(() => { });
      showMap(null); exp = null; localStorage.removeItem(KEY); render();
    };
    render();
  }
  document.addEventListener('DOMContentLoaded', init);
})(globalThis);
