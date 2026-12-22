/* 批量单人跑局器（batch.html）：攒训练数据、做评测。
   给一个种子列表，每个种子开一个独立世界，只放 1 个 AI，跑到死亡或上限，自动跑下一个；可以几个种子并行。
   模型用本页“1 模型连接”里选的（DeepSeek 等在线 API，或本地 Ollama）。
   训练数据导出：按存活筛选、可去掉失败/不合法的动作，每条带种子、规则版本、模型和筛选原因；
   验证种子 71–85、测试种子 1001–1100 一律不导出成训练数据（只能用来评测）。
   底层共用 SimLives.runJob；规则冻结在当前版本。 */
(function (G) {
  'use strict';
  const E = G.SimEngine, P = G.SimPolicies, L = G.SimLives, R = G.SimRules;
  const HELD_OUT = [[71, 85, '验证种子'], [1001, 1100, '测试种子']];
  const heldOut = seed => (HELD_OUT.find(([a, b]) => seed >= a && seed <= b) || [])[2] || '';

  function parseSeeds(text) {
    const out = [];
    for (const part of String(text || '').split(/[,，;；\s]+/).filter(Boolean)) {
      const m = part.match(/^(-?\d+)\s*[-–~～]\s*(-?\d+)$/);
      if (m) { let a = +m[1], b = +m[2]; if (a > b) [a, b] = [b, a]; for (let x = a; x <= b && out.length < 2000; x++) out.push(x); }
      else if (/^-?\d+$/.test(part)) out.push(+part);
    }
    return [...new Set(out)];
  }
  function config(c = {}) {
    const seeds = Array.isArray(c.seeds) ? c.seeds : parseSeeds(c.seeds || '1-70');
    const maxDays = Math.max(1, Math.min(30, Number(c.maxDays) || 5));
    return { seeds, seedsText: c.seedsText || (typeof c.seeds === 'string' ? c.seeds : ''), maxDays, maxHours: maxDays * 24, persona: c.persona || '', concurrency: Math.max(1, Math.min(8, Math.round(c.concurrency) || 4)),
      randomize: !!c.randomize, hints: !!c.hints, paramSalt: String(c.paramSalt || '').slice(0, 20) };
  }
  /* 每局的参数：不随机化时为 null（完全按当前规则版本）；随机化时按种子在文献/合理范围里抽一组；hints 把参数换成角色能感知的估计写进感知。 */
  function paramsFor(cfg, seed) {
    if (!cfg.randomize && !cfg.hints) return null;
    const p = cfg.randomize ? G.SimParams.draw(seed, cfg.paramSalt) : { source: 'default' };
    if (cfg.hints) p.hints = true;
    return p;
  }
  function newBatch(c) {
    const cfg = config(c);
    return { kind: 'batch', id: 'B' + Date.now().toString(36), created: new Date().toLocaleString(), rules_version: R.version + (G.SimReferee && G.SimReferee.uiOn() ? '+referee-v3' : ''), cfg,
      jobs: cfg.seeds.map((seed, i) => ({ arm: 'plain', life: i + 1, seed, params: paramsFor(cfg, seed) })), status: cfg.seeds.map(() => 'todo'), rows: [], lib: { items: [] } };
  }
  function estimate(cfg, opts = {}) {
    const perDay = opts.callsPerDay || 60, sec = opts.secPerCall || 4, tok = opts.tokensPerCall || 2800, outTok = opts.outPerCall || 320;   // 2026-12-01 同济 DeepSeek-V4.1-Flash seed 86：每次约 2800 输入 / 310 输出 tokens、每天约 42 次
    const calls = Math.round(cfg.seeds.length * cfg.maxDays * perDay);
    return { games: cfg.seeds.length, calls, inTok: calls * tok, outTok: calls * outTok, hours: calls * sec / 3600 / cfg.concurrency, perDay, sec };
  }

  /* 并发闸门：同时在路上的模型请求最多 max 个；服务返回 429（限流）时减半（最少 1），连续 20 次成功后加回 1。 */
  function makeLimiter(max) {
    const L = { max, limit: max, inflight: 0, ok: 0, drops: 0, q: [] };
    const next = () => { while (L.inflight < L.limit && L.q.length) { L.inflight++; L.q.shift()(); } };
    L.acquire = () => new Promise(r => { L.q.push(r); next(); });
    L.release = () => { L.inflight = Math.max(0, L.inflight - 1); next(); };
    L.onRateLimit = () => { L.ok = 0; L.drops++; L.limit = Math.max(1, Math.floor(L.limit / 2)); };
    L.onSuccess = () => { if (++L.ok >= 20 && L.limit < L.max) { L.limit++; L.ok = 0; next(); } };
    return L;
  }

  /* 并行跑：最多 concurrency 个种子同时跑；暂停时各自在当前 15 分钟结束后停下并存档。
     deps: { llm, shouldPause(), onStep(w, job), saveWorld(i, json), loadWorld(i), saveRecord(key, rec), onDone(row), llm_settings } */
  async function runPool(exp, deps) {
    // 开跑时把上次暂停的局放回待跑；本次运行中暂停的局不再被别的并行位接着跑（等用户点“继续”）。
    exp.status = exp.status.map(st => st === 'paused' || st === 'running' ? 'todo' : st);
    const pick = () => { const i = exp.status.indexOf('todo'); if (i >= 0) exp.status[i] = 'running'; return i; };
    let anyPaused = false;
    const worker = async () => {
      for (;;) {
        if (deps.shouldPause && deps.shouldPause()) return;
        const i = pick();
        if (i < 0) return;
        const job = exp.jobs[i];
        let r;
        try { r = await L.runJob(exp, i, deps); }
        catch (e) { exp.status[i] = 'paused'; throw e; }
        if (r.status === 'paused') { exp.status[i] = 'paused'; anyPaused = true; return; }
        const row = L.lifeRow(r.world, job);
        row.model = deps.llm_settings ? deps.llm_settings.model : '';
        row.held_out = heldOut(job.seed);
        if (deps.saveRecord) await deps.saveRecord(`${exp.id}:${job.seed}`, L.decisionsRecord(r.world, job, { llm_settings: deps.llm_settings }));
        exp.rows.push(row); exp.status[i] = 'done';
        if (deps.onDone) await deps.onDone(row);
      }
    };
    await Promise.all(Array.from({ length: exp.cfg.concurrency }, worker));
    return exp.status.every(st => st === 'done') ? 'finished' : anyPaused || exp.status.some(st => st === 'paused') ? 'paused' : 'stopped';
  }

  /* 选出要进训练数据的局。mode: all | survived（活到上限）| top（存活时间前 topPct%）。验证/测试种子永远排除。 */
  function selectGames(exp, opt = {}) {
    const mode = opt.mode || 'survived', pct = Math.max(1, Math.min(100, Number(opt.topPct) || 20));
    const rows = exp.rows.slice().sort((a, b) => a.seed - b.seed);
    const blocked = rows.filter(r => heldOut(r.seed)), ok = rows.filter(r => !heldOut(r.seed));
    let chosen, reason;
    if (mode === 'all') { chosen = ok; reason = () => '全部局'; }
    else if (mode === 'top') {
      const sorted = ok.slice().sort((a, b) => b.survived_h - a.survived_h || b.water_in_L - a.water_in_L);
      const k = Math.max(1, Math.ceil(sorted.length * pct / 100)), cut = sorted[k - 1] ? sorted[k - 1].survived_h : 0;
      chosen = sorted.slice(0, k); reason = r => `存活时间前 ${pct}%（${r.survived_h} 小时 ≥ ${cut}）`;
    } else { chosen = ok.filter(r => r.alive_at_end); reason = r => `活到上限（${r.survived_h} 小时）`; }
    return { chosen: chosen.map(r => ({ row: r, reason: reason(r) })), blocked, total: rows.length };
  }
  /* recs: 种子 → 决策记录。返回 { examples, games, blockedSeeds, droppedFailed }。 */
  async function trainingExport(exp, getRecord, opt = {}) {
    const sel = selectGames(exp, opt), examples = [];
    let droppedFailed = 0, droppedFallback = 0;
    for (const { row, reason } of sel.chosen) {
      if (heldOut(row.seed)) continue;   // 双保险
      const rec = await getRecord(row.seed);
      if (!rec) continue;
      const ex = await P.trainingExamples(rec, { markFailed: true });
      for (const x of ex) {
        if (opt.skipFailed !== false && x.meta.failed) { droppedFailed++; continue; }
        examples.push({ messages: x.messages, meta: { seed: row.seed, rules_version: rec.rules_version, model: x.meta.model, model_settings: rec.llm_settings || null, params: rec.params || null, survived_h: row.survived_h, alive_at_end: row.alive_at_end, death: row.death, hour: x.meta.hour, decision: x.meta.n, filter: reason + (opt.skipFailed !== false ? '；已去掉失败或不合法的动作' : '') } });
      }
      droppedFallback += (rec.decisions || []).filter(d => /^(fallback|guard)/.test(d.source || '')).length;
    }
    return { examples, games: sel.chosen.length, blockedSeeds: sel.blocked.map(r => r.seed), droppedFailed, droppedFallback };
  }
  function summary(exp) {
    const rs = exp.rows;
    if (!rs.length) return null;
    const mean = k => +(rs.reduce((a, r) => a + (Number(r[k]) || 0), 0) / rs.length).toFixed(1);
    const deaths = {}; for (const r of rs) deaths[r.death] = (deaths[r.death] || 0) + 1;
    return { n: rs.length, survived: rs.filter(r => r.alive_at_end).length, mean_survived_h: mean('survived_h'), mean_water_L: mean('water_in_L'), mean_kcal: mean('kcal_in'), calls: rs.reduce((a, r) => a + r.calls, 0),
      deaths: Object.entries(deaths).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join('、') };
  }

  G.SimBatchRun = { HELD_OUT, heldOut, parseSeeds, config, paramsFor, newBatch, estimate, makeLimiter, runPool, selectGames, trainingExport, summary };

  /* ---------- 页面（batch.html 批量跑局） ---------- */
  if (typeof document === 'undefined') return;
  const KEY = 'olorua.batchrun.' + G.SimRules.version;
  const $ = id => document.getElementById(id);
  let exp = null, running = false, pauseReq = false;
  const idb = () => G.SimLives.idb;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(exp)); } catch { } };
  const load = () => { try { const x = JSON.parse(localStorage.getItem(KEY) || 'null'); if (x) x.status = x.status.map(st => st === 'running' ? 'paused' : st); return x; } catch { return null; } };
  const readCfg = () => config({ seeds: $('brSeeds').value, seedsText: $('brSeeds').value, maxDays: +$('brDays').value, concurrency: +$('brConc').value, persona: $('brPersona').value.trim(), randomize: $('brRandom').checked, hints: $('brHints').checked, paramSalt: $('brSalt').value.trim() });
  function showEstimate() {
    const cfg = readCfg(), e = estimate(cfg), local = G.MultiUI && G.MultiUI.isLocal();
    const pin = +$('brPriceIn').value || 0, pout = +$('brPriceOut').value || 0, cost = (e.inTok * pin + e.outTok * pout) / 1e6;
    const held = cfg.seeds.filter(heldOut);
    $('brEstimate').textContent = `${e.games} 个种子 × 每局最多 ${cfg.maxDays} 天：预计最多 ${e.calls.toLocaleString()} 次模型调用（约 ${e.perDay} 次/天），约 ${(e.inTok / 1e6).toFixed(0)} 百万输入 + ${(e.outTok / 1e6).toFixed(1)} 百万输出 tokens；${local ? '本地模型不花钱' : `按上面的单价最多约 ¥${cost.toFixed(0)}`}；${cfg.concurrency} 局并行、每次调用约 ${e.sec} 秒时最长约 ${e.hours.toFixed(1)} 小时。AI 早死会少很多。${held.length ? `其中 ${held.length} 个是验证/测试种子：可以跑来评测，但不会导出成训练数据。` : ''}`;
  }
  function render() {
    showEstimate();
    const has = !!exp;
    const allDone = has && exp.status.every(st => st === 'done');
    const lockOpts = running || (has && !allDone);
    for (const id of ['improvise', 'thinking', 'brRandom', 'brHints', 'brSeeds', 'brDays', 'brConc', 'brPersona', 'brSalt']) {
      if ($(id)) $(id).disabled = lockOpts;
    }
    ['brPause'].forEach(id => $(id).disabled = !running || pauseReq);
    $('brPause').textContent = pauseReq ? '正在停下…' : '暂停';
    $('brResume').disabled = running || !has || allDone;
    $('brStart').disabled = running;
    ['brCsv', 'brRecords', 'brExport'].forEach(id => $(id).disabled = !has || !exp.rows.length);
    $('brClear').disabled = running || !has;
    if (!has) { $('brStatus').textContent = '还没有批量跑局。'; $('brTable').innerHTML = ''; return; }
    const done = exp.status.filter(st => st === 'done').length, sm = summary(exp);
    if (!running) $('brStatus').textContent = `批次 ${exp.id}（规则 ${exp.rules_version}）：已完成 ${done}/${exp.jobs.length} 局${done === exp.jobs.length ? '。' : '，点“继续”接着跑。'}`;
    const rows = exp.rows.slice().sort((a, b) => a.seed - b.seed);
    $('brTable').innerHTML = (sm ? `<p class="hint">已完成 ${sm.n} 局：活到上限 ${sm.survived} 局；平均存活 ${sm.mean_survived_h} 小时，平均喝水 ${sm.mean_water_L} L，平均吃进 ${sm.mean_kcal} 千卡；死因 ${V().esc(sm.deaths)}；模型调用 ${sm.calls} 次。</p>` : '')
      + (rows.length ? `<div class="tlWrap"><table class="review"><thead><tr><th>种子</th><th>存活小时</th><th>结局</th><th>喝水 L</th><th>千卡</th><th>动作/失败</th><th>改用规则</th><th>模型调用</th><th>参数</th><th>用途</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.seed}</td><td>${r.survived_h}</td><td>${V().esc(r.death)}</td><td>${r.water_in_L}</td><td>${r.kcal_in}</td><td>${r.actions}/${r.failed}</td><td>${r.fallback}</td><td>${r.calls}</td><td class="small">${V().esc(r.params || '默认')}</td><td>${r.held_out || '训练'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">尚未完成任何局。</p>');
  }
  const V = () => G.SimReview;
  async function loop() {
    if (running || !exp) return;
    const c = G.MultiUI.conn();
    if (!c) { $('brStatus').textContent = '请先在上面“1 模型连接”里填好模型（本地 Ollama 不用 Key）。'; return; }
    const limiter = makeLimiter(exp.cfg.concurrency);
    c.limiter = limiter;
    const llm = P.llmPolicy(c), settings = llm.settings ? llm.settings() : { model: c.model };
    running = true; pauseReq = false; render();
    if (!c.local) G.CostMeter?.startRun('批量跑局');
    let lastPaint = 0, out = '';
    const live = {};
    try {
      out = await runPool(exp, {
        llm, llm_settings: settings, shouldPause: () => pauseReq,
        onStep: async (w, job) => { live[job.seed] = w.island.hour; if (Date.now() - lastPaint > 500) { lastPaint = Date.now(); $('brStatus').textContent = `批次 ${exp.id}：已完成 ${exp.status.filter(st => st === 'done').length}/${exp.jobs.length} 局；${limiter.drops ? `服务限流过 ${limiter.drops} 次，同时请求数现为 ${limiter.limit}/${limiter.max}；` : ''}正在跑 ${Object.entries(live).map(([sd, h]) => `种子${sd}@${h}h`).join('、')}`; await (G.KeepAlive ? G.KeepAlive.tick() : new Promise(r => setTimeout(r, 0))); } },
        saveWorld: (i, j) => idb().set(`${exp.id}:current:${i}`, j), loadWorld: async i => { const j = await idb().get(`${exp.id}:current:${i}`).catch(() => null); if (j) await idb().del(`${exp.id}:current:${i}`).catch(() => { }); return j; },
        saveRecord: (k, rec) => idb().set(k, rec),
        onDone: async row => { delete live[row.seed]; save(); render(); }
      });
    } catch (e) { $('brStatus').textContent = '运行出错：' + e.message + '（进度已保存，可以点“继续”）'; }
    running = false; pauseReq = false;
    if (!c.local) G.CostMeter?.endRun();
    save(); render();
    if (out === 'paused') $('brStatus').textContent += ' 已暂停，正在跑的局已存档（刷新页面也不丢）。';
  }
  function init() {
    if (!$('batchRun')) return;
    exp = load();
    if (exp) { $('brSeeds').value = exp.cfg.seedsText || $('brSeeds').value; $('brDays').value = exp.cfg.maxDays; $('brConc').value = exp.cfg.concurrency; $('brPersona').value = exp.cfg.persona || ''; $('brRandom').checked = !!exp.cfg.randomize; $('brHints').checked = !!exp.cfg.hints; $('brSalt').value = exp.cfg.paramSalt || ''; }
    for (const id of ['brSeeds', 'brDays', 'brConc', 'brPriceIn', 'brPriceOut']) $(id).addEventListener('input', showEstimate);
    if ($('brParamInfo') && G.SimParams) $('brParamInfo').innerHTML = '<ul>' + Object.values(G.SimParams.KEYS).map(d => `<li><b>${V().esc(d.label)}</b>：${d.range.join('–')}${d.width ? `（上限＝下限+${d.width}）` : '倍'}。${V().esc(d.note)}</li>`).join('') + '</ul><p>不勾选时完全按 ' + V().esc(G.SimRules.version) + ' 默认值（身体模型 v1 原样计算，出汗量 ×1、椰水量 ×1、采集成功率 ×1，嫩椰比例 0.2–0.8 由各地点按种子抽）。每局抽到的参数显示在汇总表的“参数”列，并写进决策记录和导出样本的 meta.params。</p>';
    $('brMode').onchange = () => { $('brTopWrap').hidden = $('brMode').value !== 'top'; };
    $('brStart').onclick = () => {
      const cfg = readCfg();
      if (!cfg.seeds.length) { $('brStatus').textContent = '种子列表是空的，例如填 1-70。'; return; }
      if (!G.MultiUI || !G.MultiUI.conn()) { $('brStatus').textContent = '请先在上面“1 模型连接”里填好模型（本地 Ollama 不用 Key）。'; return; }
      if (exp && exp.status.some(st => st !== 'done') && !confirm('当前批次还没跑完，开始新批次会替换它（本机保存的决策记录仍在，可先导出）。继续？')) return;
      exp = newBatch(cfg);
      save(); render(); loop();
    };
    $('brPause').onclick = () => { if (running) { pauseReq = true; render(); } };
    $('brResume').onclick = loop;
    $('brCsv').onclick = () => G.MultiUI.download(`olorua-batchrun-${exp.id}.csv`, E.toCSV(exp.rows.slice().sort((a, b) => a.seed - b.seed).map(r => ({ batch: exp.id, max_hours: exp.cfg.maxHours, ...r }))), 'text/csv');
    $('brRecords').onclick = async () => {
      const recs = []; for (const r of exp.rows) { const rec = await idb().get(`${exp.id}:${r.seed}`).catch(() => null); if (rec) recs.push(rec); }
      G.MultiUI.download(`olorua-batchrun-${exp.id}-decisions.json`, JSON.stringify({ kind: 'olorua-batchrun-decisions', batch: exp.id, rules_version: exp.rules_version, cfg: exp.cfg, games: recs }, null, 1), 'application/json');
    };
    $('brExport').onclick = async () => {
      $('brExportMsg').textContent = '正在按种子重放、整理训练数据……';
      try {
        const opt = { mode: $('brMode').value, topPct: +$('brTop').value, skipFailed: $('brSkipFailed').checked };
        const out = await trainingExport(exp, seed => idb().get(`${exp.id}:${seed}`), opt);
        const blocked = out.blockedSeeds.length ? `；验证/测试种子 ${out.blockedSeeds.length} 局没有导出` : '';
        if (!out.examples.length) { $('brExportMsg').textContent = `没有符合条件的样本（选中 ${out.games} 局${blocked}）。`; return; }
        G.MultiUI.download(`olorua-train-${exp.id}-${opt.mode}.jsonl`, P.toJSONL(out.examples, true), 'application/x-ndjson');
        $('brExportMsg').textContent = `已导出 ${out.examples.length} 条样本，来自 ${out.games} 局；去掉失败或不合法的动作 ${out.droppedFailed} 条，规则兜底的步骤 ${out.droppedFallback} 步本来就不算${blocked}。每行是 {"messages":[…],"meta":{种子、规则版本、模型、筛选原因…}}，给 Unsloth 用时去掉 meta 列即可。`;
      } catch (e) { $('brExportMsg').textContent = '导出失败：' + e.message; }
    };
    $('brClear').onclick = async () => {
      if (!exp || !confirm('清除这个批次（进度和本机保存的决策记录）？先导出需要的文件。')) return;
      const keys = await idb().keys().catch(() => []);
      for (const k of keys) if (String(k).startsWith(exp.id + ':')) await idb().del(k).catch(() => { });
      exp = null; localStorage.removeItem(KEY); render();
    };
    render();
  }
  document.addEventListener('DOMContentLoaded', init);
})(globalThis);
