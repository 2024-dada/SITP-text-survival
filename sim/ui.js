/* 多人共享岛屿实验台页面逻辑。所有结算都在 SimEngine 里；这里只负责界面、存档和调用。 */
(function (G) {
  'use strict';
  const E = G.SimEngine, P = G.SimPolicies, X = G.SimExperiment, R = G.SimRules, M = G.IslandModel, D = M.D, V = G.SimReview;
  const LESSONS_KEY = 'olorua.multi.lessons.' + R.version, RUNS_KEY = 'olorua.multi.runs.' + R.version;
  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch { return d; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };
  const $ = id => document.getElementById(id);
  const SAVE_KEY = 'olorua.multi.world.' + R.version;
  const SETUP_KEY = 'olorua.multi.setup.v1';
  const COLORS = ['#ff6b6b', '#ffd166', '#06d6a0', '#4cc9f0', '#c77dff', '#f78c6b', '#90be6d', '#f15bb5'];
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let world = null, running = false, lastPercepts = {}, batchOut = null;
  const XP = G.SimExplain; let xpWorld = null; // 运行透明（sim/explain.js，只读）
  const usage = { calls: 0, prompt: 0, completion: 0, errors: 0, thinking: new Set() };

  /* ---------- 设置表 ---------- */
  const strategyOptions = () => Object.entries(P.RULES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('') + '<option value="ai">AI（模型决策）</option>';
  function apiProfileOptions(selected) {
    const items = (G.ApiProfiles && typeof G.ApiProfiles.list === 'function') ? G.ApiProfiles.list() : [];
    const opts = ['<option value="">共用主连接</option>'].concat(items.map(p => {
      const meta = [p.model, p.provider === 'ollama' ? '本地' : p.key ? '' : '未存Key'].filter(Boolean).join(' · ');
      return `<option value="${esc(p.name)}">${esc(meta ? `${p.name}（${meta}）` : p.name)}</option>`;
    }));
    if (selected && !items.some(p => p.name === selected)) opts.push(`<option value="${esc(selected)}">${esc(selected)}（已删除）</option>`);
    return opts.join('');
  }
  function syncAllApiSelects() {
    const rows = $('survivorRows');
    if (!rows) return;
    for (const sel of rows.querySelectorAll('.sApi')) {
      const keep = sel.value;
      sel.innerHTML = apiProfileOptions(keep);
      sel.value = keep;
    }
  }
  function addRow(c = {}) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input class="sName" type="text" maxlength="12" value="${esc(c.name || '求生者' + ($('survivorRows').children.length + 1))}"></td><td><select class="sStrat">${strategyOptions()}</select></td><td><select class="sApi" title="选 AI 时可为该求生者单独指定主页创建的 API 配置">${apiProfileOptions(c.apiProfile || '')}</select></td><td><input class="sPersona" type="text" maxlength="120" value="${esc(c.persona || '')}" placeholder="例如：谨慎，优先找水，愿意分享"></td><td><button type="button" class="del">删除</button></td>`;
    const stratSel = tr.querySelector('.sStrat'), apiSel = tr.querySelector('.sApi');
    stratSel.value = c.ai ? 'ai' : (c.strategy || 'forager');
    apiSel.value = c.apiProfile || '';
    const syncApi = () => { apiSel.disabled = stratSel.value !== 'ai'; };
    stratSel.onchange = syncApi;
    syncApi();
    tr.querySelector('.del').onclick = () => { tr.remove(); };
    $('survivorRows').appendChild(tr);
  }
  function readSetup() {
    return {
      seed: parseInt($('seed').value, 10), maxDays: Math.max(1, Math.min(60, Number($('maxDays').value) || 14)),
      survivors: [...$('survivorRows').children].map(tr => {
        const st = tr.querySelector('.sStrat').value;
        const apiProfile = st === 'ai' ? (tr.querySelector('.sApi')?.value || '') : '';
        return { name: tr.querySelector('.sName').value.trim(), strategy: st === 'ai' ? 'forager' : st, ai: st === 'ai', apiProfile, persona: tr.querySelector('.sPersona').value.trim() };
      })
    };
  }
  function loadConn() {
    const g = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
    $('baseUrl').value = g('olorua.multi.base') || g('olorua.sitp.model-api-base-url');
    $('modelName').value = g('olorua.multi.model') || g('olorua.sitp.model-api-model');
    $('apiKey').value = g('olorua.sitp.model-api-key');
  }
  /* 本地 Ollama：地址 127.0.0.1/localhost，不需要 Key、不花钱。 */
  const OLLAMA_BASE = 'http://127.0.0.1:11434/v1', OLLAMA_MODEL = 'qwen3:8b';
  function isLocalBase() { return P.isLocalEndpoint($('baseUrl').value.trim()); }
  /* 模型来源：在线 API（DeepSeek 等）、同济大学 AGI、本地 Ollama。各自记住上一次用的地址和模型（不含 Key）。 */
  const TONGJI_BASE = 'https://agi.tongji.edu.cn/v1', TONGJI_MODEL = 'DeepSeek-V4.1-Flash';
  const providerOf = base => P.isLocalEndpoint(base) ? 'ollama' : /(^|\/\/)agi\.tongji\.edu\.cn/i.test(base) ? 'tongji' : 'remote';
  const PROVIDER_DEFAULT = { remote: ['https://api.deepseek.com/v1', 'deepseek-chat'], tongji: [TONGJI_BASE, TONGJI_MODEL], ollama: [OLLAMA_BASE, OLLAMA_MODEL] };
  const PROVIDER_KEY = { remote: 'olorua.multi.remote', tongji: 'olorua.multi.tongji', ollama: 'olorua.multi.local' };
  function switchProvider() {
    const cur = { base: $('baseUrl').value.trim(), model: $('modelName').value.trim() }, was = providerOf(cur.base), want = $('provider').value;
    try { if (cur.base) localStorage.setItem(PROVIDER_KEY[was], JSON.stringify(cur)); } catch { }
    let prev = null; try { prev = JSON.parse(localStorage.getItem(PROVIDER_KEY[want]) || 'null'); } catch { }
    if (prev && providerOf(prev.base || '') !== want) prev = null;
    $('baseUrl').value = (prev && prev.base) || PROVIDER_DEFAULT[want][0]; $('modelName').value = (prev && prev.model) || PROVIDER_DEFAULT[want][1];
  }
  /* 读取模型列表（OpenAI 兼容 /models；同济 AGI、DeepSeek、Ollama 都支持）。只把 Key 放在请求头里。 */
  async function listModels() {
    const base = $('baseUrl').value.trim().replace(/\/+$/, ''), local = P.isLocalEndpoint(base), key = local || $('apiKey').dataset.providerPending ? '' : $('apiKey').value.trim();
    if (!base) { $('connMsg').textContent = '请先填 Base URL。'; return; }
    if (!key && !local) { $('connMsg').textContent = '请先填 Key 再获取模型列表。'; return; }
    $('connMsg').textContent = '正在读取模型列表……';
    try {
      const r = await fetch(base.replace(/\/chat\/completions$/, '') + '/models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
      if (!r.ok) throw Error(r.status === 401 ? 'Key 无效（HTTP 401）' : 'HTTP ' + r.status);
      const j = await r.json(), ids = (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean).sort();
      $('modelList').innerHTML = ids.map(id => `<option value="${String(id).replace(/"/g, '&quot;')}"></option>`).join('');
      $('connMsg').textContent = ids.length ? `读到 ${ids.length} 个模型：${ids.slice(0, 8).join('、')}${ids.length > 8 ? '……' : ''}（点模型框可选）` : '服务没有返回模型。';
    } catch (e) { $('connMsg').textContent = '读取模型列表失败：' + e.message + (/HTTP/.test(e.message) ? '' : '（可能是网络、校园 VPN 或跨域 CORS 限制）'); }
  }

  function syncProvider() {
    const local = isLocalBase();
    $('provider').value = providerOf($('baseUrl').value.trim());
    $('apiKey').disabled = local; $('apiKey').placeholder = local ? '本地模型不需要 Key' : '';
    $('ollamaHelp').hidden = !local;
  }
  function conn() {
    const base = $('baseUrl').value.trim().replace(/\/+$/, ''), model = $('modelName').value.trim(), local = P.isLocalEndpoint(base);
    const key = local || $('apiKey').dataset.providerPending ? '' : $('apiKey').value.trim();
    try { localStorage.setItem('olorua.multi.base', base); localStorage.setItem('olorua.multi.model', model); } catch { }
    if (!base || !model || (!key && !local)) return null;
    return { endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model, apiKey: key, local, maxTokens: 800, historyTurns: 4, improvise: !!(G.SimReferee && G.SimReferee.uiOn()), thinking: !!(G.SimPolicies && G.SimPolicies.thinkingOn && G.SimPolicies.thinkingOn()),
      onStart: sv => { usage.thinking.add(sv.name); showUsage(); },
      onCall: (sv, u, err) => { G.CostMeter?.addUsage(u, { local, model }); G.Qwen4Meter?.record(u, { model, local }); usage.thinking.delete(sv.name); usage.calls += u.calls; usage.prompt += u.prompt_tokens; usage.completion += u.completion_tokens; if (err) usage.errors++; showUsage(); } };
  }

  /* ---------- 决策器 ---------- */
  function connForProfile(name) {
    const p = G.ApiProfiles && typeof G.ApiProfiles.get === 'function' ? G.ApiProfiles.get(name) : null;
    if (!p) throw Error(`找不到 API 配置「${name}」，请回主页 API 配置库检查。`);
    const base = String(p.base || '').trim().replace(/\/+$/, '');
    const model = String(p.model || '').trim() || $('modelName').value.trim();
    const local = p.provider === 'ollama' || P.isLocalEndpoint(base);
    const key = local ? '' : String(p.key || '').trim();
    if (!base) throw Error(`API 配置「${name}」缺少接口地址，请回主页 API 配置库补充。`);
    if (!model) throw Error(`请先在本页“模型”框填写或获取一个模型名（配置「${name}」未预设模型）。`);
    if (!key && !local) throw Error(`API 配置「${name}」缺少 Key（未勾选“记住 Key”且不在原标签页），请回主页 API 配置库重新填入或勾选记住 Key。`);
    return { endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model, apiKey: key, local, maxTokens: 800, historyTurns: 4, improvise: !!(G.SimReferee && G.SimReferee.uiOn()), thinking: !!(G.SimPolicies && G.SimPolicies.thinkingOn && G.SimPolicies.thinkingOn()),
      onStart: sv => { usage.thinking.add(sv.name); showUsage(); },
      onCall: (sv, u, err) => { G.CostMeter?.addUsage(u, { local, model }); G.Qwen4Meter?.record(u, { model, local }); usage.thinking.delete(sv.name); usage.calls += u.calls; usage.prompt += u.prompt_tokens; usage.completion += u.completion_tokens; if (err) usage.errors++; showUsage(); } };
  }
  function decider() {
    const aiSv = world.survivors.filter(s => s.ai && s.body.alive);
    const rule = P.rulePolicy(world);
    const setupMap = new Map(readSetup().survivors.map(x => [x.name, x.apiProfile || '']));
    let mainLlm = null;
    const profLlms = new Map();
    for (const s of aiSv) {
      const pname = s.apiProfile || setupMap.get(s.name) || '';
      if (pname) {
        if (!profLlms.has(pname)) {
          const pc = connForProfile(pname);
          profLlms.set(pname, P.llmPolicy(pc));
        }
      } else if (!mainLlm) {
        const c = conn();
        if (!c) throw Error('有 AI 求生者使用“共用主连接”，请先在“AI 模型连接”里填写 Base URL、模型和 Key（本地 Ollama 不用 Key）。');
        mainLlm = P.llmPolicy(c);
        world.llm_settings = mainLlm.settings();
      }
    }
    if (!world.llm_settings && profLlms.size) {
      world.llm_settings = [...profLlms.values()][0].settings();
    }
    const guard = $('guardStuck').checked;
    return (s, p, ctx) => {
      lastPercepts[s.id] = p.text;
      const pname = s.apiProfile || setupMap.get(s.name) || '';
      const llm = pname ? profLlms.get(pname) : mainLlm;
      // 兜底（可选）：AI 原地打转两小时没有任何收获时，这一步由规则策略接管，记为 guard，不算模型的决定、不进训练数据。
      if (s.ai && llm && guard && p.facts && p.facts.stuck) {
        const r = rule(s, p, ctx);
        return { action: r.action, meta: { source: 'guard:' + s.strategy, thought: '（原地打转没有收获，或同一个动作连续失败 3 次，这一步由规则策略接管）' } };
      }
      return s.ai && llm ? llm(s, p, ctx) : rule(s, p, ctx);
    };
  }

  /* ---------- 存档 ---------- */
  function autosave() {
    try { localStorage.setItem(SAVE_KEY, E.serialize(world)); $('saveMsg').textContent = `已自动存档（模拟第 ${world.island.hour} 小时）。刷新页面不会丢。`; }
    catch (e) { $('saveMsg').textContent = '自动存档失败（浏览器存储已满或被禁用）：请用“导出存档 JSON”手动保存。'; }
  }
  function download(name, text, type = 'text/plain') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- 运行 ---------- */
  /* 暂停：点了以后等当前这 15 分钟算完（正在等的模型回复也会等回来）再停，世界状态完整存档；
     “继续”接着跑到原来的目标时刻。目标时刻也存在本机，刷新页面后仍可继续。 */
  let pauseRequested = false;
  const RESUME_KEY = 'olorua.multi.resume.v1';
  function resumeTarget() { try { const t = Number(localStorage.getItem(RESUME_KEY)); return world && t > world.island.hour + 1e-9 && !world.finished ? t : 0; } catch { return 0; } }
  function setResumeTarget(t) { try { if (t) localStorage.setItem(RESUME_KEY, String(t)); else localStorage.removeItem(RESUME_KEY); } catch { } }
  function updatePauseControls() {
    $('pause').disabled = !running || pauseRequested;
    $('pause').textContent = pauseRequested ? '正在停下…' : '暂停';
    const t = !running && resumeTarget();
    $('resume').hidden = !t;
    if (t) $('resume').textContent = `继续（跑到 ${hourLabel(t)}）`;
  }
  async function advance(hours, absoluteTarget) {
    if (!world) { status('请先新建一局。'); return; }
    if (running) return;
    let decide; try { decide = decider(); } catch (e) { status(e.message); return; }
    running = true; pauseRequested = false; setBusy(true);
    const target = absoluteTarget || world.island.hour + hours;
    setResumeTarget(target); updatePauseControls();
    const aiRun = world.survivors.some(s => s.ai && s.body.alive);
    if (aiRun) { G.CostMeter?.startRun('本次运行'); refreshBalance(true); }
    let paused = false;
    try {
      XP && XP.record(world);
      await E.runUntil(world, decide, target, async w => {
        XP && XP.record(w); // 运行透明：每 15 分钟拍一张快照（只读，不影响结算）
        if (Math.abs(w.island.hour % 1) < 1e-9 || hours <= 0.25) {
          // 最后一步由下方的存档和渲染统一刷新。
          if (w.island.hour < target - 1e-9) {
            render();
            if (world.survivors.some(s => s.ai)) refreshBalance(false);
          }
          await (G.KeepAlive ? G.KeepAlive.tick() : new Promise(r => setTimeout(r, 0)));
        }
        if (pauseRequested) { paused = true; return false; }
        return running;
      });
      if (paused) status(`已暂停在 ${hourLabel(world.island.hour)}，进度已存档。点“继续”接着跑。`);
      else status(world.finished ? (world.survivors.every(s => !s.body.alive) ? '所有求生者都已死亡，本局结束。' : '已到最长模拟时长，本局结束。') : '');
    } catch (e) { paused = true; status('运行出错：' + e.message); }
    if (!paused && (world.finished || world.island.hour >= target - 1e-9)) setResumeTarget(0);
    try {
      autosave(); render(); renderReview();
      if (world.survivors.some(s => s.ai)) refreshBalance(true);
    } finally {
      running = false; pauseRequested = false; setBusy(false); updatePauseControls();
      if (aiRun) G.CostMeter?.endRun();
    }
    return !paused && world.island.hour >= target - 1e-9;
  }
  function showUsage() {
    $('usage').textContent = `模型调用 ${usage.calls} 次 · 输入 ${usage.prompt} tokens · 输出 ${usage.completion} tokens${usage.errors ? ` · 失败后改用规则 ${usage.errors} 次` : ''}${usage.thinking.size ? ` · 正在思考：${[...usage.thinking].join('、')}` : ''}`;
  }
  async function testConn() {
    const c = conn(); if (!c) { $('connMsg').textContent = isLocalBase() ? '请填写模型名（如 qwen3:8b）。' : '请填写 Base URL、模型和 Key。'; return; }
    $('connMsg').textContent = c.local ? '测试中……（本地模型第一次要把模型载入显存，可能要十几秒）' : '测试中……';
    const t0 = Date.now();
    try {
      const r = await P.makeCaller({ ...c, maxTokens: 60 })([{ role: 'user', content: '只回复 JSON：{"ok":true}' }]);
      refreshBalance(true);
      let parsed = false; try { parsed = JSON.parse((r.text.match(/\{[\s\S]*\}/) || ['{}'])[0].replace(/<think>[\s\S]*?<\/think>/g, '')).ok === true; } catch { }
      $('connMsg').textContent = `连接正常（${((Date.now() - t0) / 1000).toFixed(1)} 秒${parsed ? '' : '，但回答不是规定的 JSON，小模型可能常需重试'}），可以运行 AI 求生者。${c.local ? '本地模型不花钱。' : ''}`;
    } catch (e) {
      const keyHint = !c.local && /HTTP 40[13]/.test(e.message) ? '。请回主页 API 配置库核对所选配置的 Key 是否有效，或展开“手动填写 Key”临时覆盖' : '';
      $('connMsg').textContent = '连接失败：' + e.message + keyHint + (c.local ? '。多半是 Ollama 没在运行，或未设置允许当前网站跨域的 OLLAMA_ORIGINS。' : /HTTP/.test(e.message) ? '' : '（可能是网络或跨域 CORS 限制）');
    }
  }
  const refreshBalance = force => G.KeyBalance?.refresh(force);

  function setBusy(b) {
    const continuous = !!$('auto').dataset.on;
    for (const id of ['step', 'hour', 'day', 'newWorld', 'runBatch', 'loadFile', 'replayFile', 'resume']) $(id).disabled = b || continuous;
    $('auto').disabled = b && !continuous;
  }
  function status(t) { $('status').textContent = t; }

  /* ---------- 绘制 ---------- */
  function project(cv) {
    const [x0, y0, x1, y1] = D.bounds, pad = 16, s = Math.min((cv.width - 2 * pad) / (x1 - x0), (cv.height - 2 * pad) / (y1 - y0));
    return p => [pad + (p[0] - x0) * s, cv.height - pad - (p[1] - y0) * s];
  }
  /* 地图配色取自页面主题（sim/multi.css 的 --map-* 变量，theme.js 切换主题时重画）；取不到时用原来的深色配色。只影响画面。 */
  function mapColors() {
    const cs = getComputedStyle(document.documentElement), v = (k, d) => (cs.getPropertyValue(k) || '').trim() || d;
    return { sea: v('--map-sea', '#0b2233'), land: v('--map-land', '#2e4a32'), coast: v('--map-coast', '#e9d8a6'), dot: v('--map-dot', 'rgba(220,220,220,.35)'), water: v('--map-water', '#4cc9f0'), label: v('--map-label', '#fff'), edge: v('--map-label-edge', '#000') };
  }
  function drawMap() {
    const cv = $('map'), g = cv.getContext('2d'), T = project(cv), C = mapColors();
    g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = C.sea; g.fillRect(0, 0, cv.width, cv.height);
    g.beginPath(); D.ring.forEach((p, i) => { const q = T(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.closePath(); g.fillStyle = C.land; g.fill(); g.strokeStyle = C.coast; g.lineWidth = 1.5; g.stroke();
    for (const site of D.sites) {
      const q = T([site.east_m, site.north_m]);
      if (site.id === '08') { g.strokeStyle = C.water; g.lineWidth = 2; g.beginPath(); g.arc(q[0], q[1], 6, 0, 7); g.stroke(); continue; }
      if (site.id === '01') { g.strokeStyle = world && world.island.collector ? C.water : C.dot; g.strokeRect(q[0] - 5, q[1] - 5, 10, 10); continue; }
      g.fillStyle = C.dot; g.fillRect(q[0] - 1, q[1] - 1, 2, 2);
    }
    if (!world) return;
    world.survivors.forEach((s, i) => {
      const col = COLORS[i % COLORS.length], pts = world.timeline.filter(t => t.sid === s.id);
      g.strokeStyle = col; g.globalAlpha = .55; g.lineWidth = 1; g.beginPath(); pts.forEach((t, k) => { const q = T([t.e, t.n]); k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.stroke(); g.globalAlpha = 1;
      const q = T(s.pos); g.fillStyle = s.body.alive ? col : '#666'; g.beginPath(); g.arc(q[0], q[1], 5, 0, 7); g.fill(); g.strokeStyle = C.edge; g.stroke();
      g.font = '12px sans-serif'; g.lineWidth = 3; g.strokeStyle = C.edge; g.strokeText(s.name + (s.body.alive ? '' : '✝'), q[0] + 7, q[1] - 6); g.lineWidth = 1;
      g.fillStyle = C.label; g.fillText(s.name + (s.body.alive ? '' : '✝'), q[0] + 7, q[1] - 6);
    });
  }
  const bar = (label, v, max, warn, unit = '') => { const pct = Math.max(0, Math.min(100, v / max * 100)); return `<div class="bar ${v >= warn ? 'warn' : ''}"><span>${label}</span><i style="width:${pct}%"></i><b>${unit ? v.toFixed(unit === '℃' ? 1 : 2) + unit : Math.round(v)}</b></div>`; };
  function renderCards() {
    const open = new Set([...$('cards').querySelectorAll('details[open][data-k]')].map(d => d.dataset.k)); // 重画时保留展开状态
    $('cards').innerHTML = world.survivors.map((s, i) => {
      const b = s.body, H = G.SimBody;
      const inv = Object.entries(s.inventory).map(([k, v]) => `${(R.ITEMS[k] && R.ITEMS[k].name) || k}${Math.round(v * 10) / 10}${(R.ITEMS[k] && R.ITEMS[k].unit) || ''}`).join('、') || '空手';
      const craftedParts = Object.entries(s.crafted || {}).filter(([, v]) => v > 1e-6).map(([k, v]) => {
        const info = G.SimEffects && G.SimEffects.ITEMS && G.SimEffects.ITEMS[k];
        return `${k}${Math.round(v * 100) / 100}${info ? info.unit : ''}`;
      });
      if ((s.water_L || 0) > 1e-4) craftedParts.push(`随身淡水${s.water_L.toFixed(2)}L`);
      const evts = s.memory.events.slice(-8).reverse().map(e => `<li><time>${hourLabel(e.hour)}</time>${esc(e.text)}</li>`).join('');
      let dec;
      for (let k = world.decisions.length - 1; k >= 0; k--) {
        if (world.decisions[k].sid === s.id) { dec = world.decisions[k]; break; }
      }
      return `<article class="sv" style="--c:${COLORS[i % COLORS.length]}"><h3>${esc(s.name)} <small>${esc(s.ai ? 'AI' : (P.RULES[s.strategy] || {}).label || s.strategy || '')}</small> ${b.alive ? '' : `<em>✝ ${esc(b.death_cause)}（第${b.death_hour}小时）</em>`}</h3>
        <p class="now">${b.alive ? (s.current ? `正在：${esc(s.current.verb)}（到第${s.current.end}小时）` : '等待决策') : '已死亡'}</p>
        ${bar('饥饿', H.hunger(b), 100, 70)}${bar('口渴', H.thirst(b), 100, 50)}${bar('疲劳', b.fatigue, 100, 80)}${bar('核心体温', b.core_temp_c, 42, 39.5, '℃')}${bar('伤情', b.injury, 100, 50)}${bar('困意', Math.round(100 * (b.sleep_pressure || 0)), 100, 85)}
        <p class="meta">失水 ${b.water_deficit_L.toFixed(2)} L · 糖原 ${Math.round(b.glycogen_kcal)} kcal · 脂肪 ${Math.round(b.reserve_kcal)} kcal · 心率 ${Math.round(b.heart_rate_bpm || 0)} · 湿润 ${Math.round(b.wetness * 100)}% · 已走 ${Math.round(s.stats.distance_m)} m</p>
        <p class="meta">物品：${esc(inv)}</p>
        ${craftedParts.length ? `<p class="meta">自制与容器：${esc(craftedParts.join('、'))}</p>` : ''}
        ${dec ? `<p class="meta">这步谁决定的：${esc(XP ? XP.sourceZh(dec.source) : dec.source)}</p>` : ''}${dec && dec.thought ? `<p class="meta">最近想法：${esc(dec.thought)}</p>` : ''}${dec && dec.error ? `<p class="meta err">模型调用问题：${esc(dec.error)}（本步改用规则策略）</p>` : ''}
        ${(s.memory.notes || []).length ? `<details data-k="nt-${s.id}"><summary>自己记下的笔记（${s.memory.notes.length}）</summary><ol class="log">${s.memory.notes.map(n => `<li>第${n.day}天：${esc(n.text)}</li>`).join('')}</ol></details>` : ''}
        ${XP ? `<details data-k="xp-${s.id}" class="xpd"><summary><b>这一步怎么算的</b>（水、能量、体温、天气逐项拆开）</summary>${XP.cardHtml(s)}</details>` : ''}
        <details data-k="pc-${s.id}"><summary>角色收到的文字（最近一次决策）</summary><pre>${esc(lastPercepts[s.id] || E.perceive(world, s, { consume: false }).text)}</pre></details>
        <details data-k="ev-${s.id}"><summary>最近经历</summary><ol class="log">${evts}</ol></details></article>`;
    }).join('');
    for (const d of $('cards').querySelectorAll('details[data-k]')) if (open.has(d.dataset.k)) d.open = true;
  }
  function hourLabel(h) { const d = E.dayIndex(h) - E.dayIndex(0) + 1, hh = ((h + 9) % 24 + 24) % 24; return `第${d}天 ${String(Math.floor(hh)).padStart(2, '0')}:${String(Math.round(hh % 1 * 60)).padStart(2, '0')}`; }
  function render() {
    drawMap();
    const lockOpts = running || (!!world && !world.finished);
    for (const id of ['improvise', 'thinking', 'useLessons', 'guardStuck']) {
      if ($(id)) $(id).disabled = lockOpts;
    }
    if (!world) { $('cards').innerHTML = '<p class="hint">还没有实验。先在上方设置并点“新建这一局”。</p>'; return; }
    if (XP && xpWorld !== world) { XP.reset(); XP.record(world); xpWorld = world; }
    const w = M.weather(world.island.hour, world.seed, world.survivors[0].pos);
    $('clock').textContent = `${hourLabel(world.island.hour)} · ${w.label} · ${w.temperature.toFixed(1)}℃${w.weatherBase ? ' · 2 米风 ' + w.wind2_ms.toFixed(1) + ' m/s · 湿度 ' + Math.round(w.humidity) + '% · 天气底板：' + w.weatherBase.label : ''} · 岩池 ${world.island.water.W01.toFixed(2)} L${world.island.collector ? ` · 集雨器 ${world.island.water.W02.toFixed(2)} L` : ''} · 种子 ${world.seed}`;
    renderCards();
    const opts = '<option value="">全体</option>' + world.survivors.filter(s => s.body.alive).map(s => `<option>${esc(s.name)}</option>`).join('');
    if ($('sayTo').dataset.opts !== opts) { const keep = $('sayTo').value; $('sayTo').innerHTML = opts; $('sayTo').dataset.opts = opts; $('sayTo').value = keep; }
    $('worldLog').innerHTML = world.log.slice(-60).reverse().map(e => `<li><time>${hourLabel(e.hour)}</time>${esc(world.survivors.find(s => s.id === e.sid)?.name || '')}：${esc(e.text)}</li>`).join('');
  }

  /* ---------- 复盘与反思 ---------- */
  function renderReview() {
    if (!world) { $('reviewSummary').innerHTML = '<p class="hint">还没有实验。</p>'; $('reviewDetail').innerHTML = ''; return; }
    const rows = V.summaryRows(world);
    $('reviewSummary').innerHTML = `<table class="review"><thead><tr><th>求生者</th><th>类型</th><th>结局</th><th>喝到水</th><th>吃进</th><th>口渴/饥饿</th><th>走了</th><th>动作/失败</th><th>最常见失败</th><th>模型调用</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.kind)}${r.lessons ? ' · 带经验' : ''}</td><td>${r.alive ? `存活（${r.survived_h}h）` : '✝ ' + esc(r.death)}</td><td>${r.water_in_L} L</td><td>${r.kcal_in} kcal</td><td>${r.thirst}/${r.hunger}</td><td>${r.distance_m} m</td><td>${r.decisions}/${r.failed}</td><td>${esc(r.top_failure)}</td><td>${r.calls}</td></tr>`).join('')}</tbody></table>`;
    const who = $('reviewWho'), opts = world.survivors.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    if (who.dataset.opts !== opts) { const keep = who.value; who.innerHTML = opts; who.dataset.opts = opts; if (keep && world.survivors.some(s => s.id === keep)) who.value = keep; }
    const s = world.survivors.find(x => x.id === who.value) || world.survivors[0];
    const fails = V.failures(world, s.id), refl = (world.reflections || {})[s.name];
    let dr = V.decisionRows(world, s.id);
    if ($('onlyFails').checked) dr = dr.filter(r => r.failed);
    $('reviewDetail').innerHTML = `<div class="chart">${V.chartSVG(world, s.id)}</div>
      <div class="reviewCols"><div><h3>失败原因</h3><ul>${fails.map(f => `<li>${esc(f.verb)}：${esc(f.reason)}${f.category ? `［${esc(f.category)}］` : ''} <b>×${f.n}</b></li>`).join('') || '<li>没有失败</li>'}</ul></div>
      <div>${s.lessons ? `<h3>开局带着的经验</h3><pre class="lessons">${esc(s.lessons)}</pre>` : ''}${refl ? `<h3>这一局后的反思</h3><pre class="lessons">${esc(refl)}</pre>` : s.ai ? '<p class="hint">还没写反思。</p>' : ''}</div></div>
      <h3>决策时间线（${dr.length} 步）</h3><div class="tlWrap"><table class="review tl"><thead><tr><th>时间</th><th>动作</th><th>想法</th><th>结果</th></tr></thead><tbody>${dr.map(r => `<tr class="${r.failed ? 'f' : ''}"><td>${r.time}</td><td>${esc(V.actionText(r.action))}<br><small>${esc(XP ? XP.sourceZh(r.source) : r.source)}</small></td><td>${esc(r.thought)}${r.note ? `<br><small>记下：${esc(r.note)}</small>` : ''}${r.error ? `<br><small class="err">${esc(r.error)}</small>` : ''}</td><td>${esc(r.result)}${r.record ? `<details class="rec"><summary>结果记录 · ${esc((G.SimResult && G.SimResult.outcomeLabel(r.record.outcome)) || r.record.outcome)}</summary><pre>${esc(G.SimResult ? G.SimResult.digest(r.record) : '')}</pre></details>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }
  /* 导出训练数据：按同一种子重放本局（不调用模型），还原每次 AI 决策时看到的完整对话 + 它的回答。 */
  async function exportTraining() {
    if (!world) return;
    const rec = { seed: world.seed, maxHours: world.config.maxHours, rules_version: world.rules_tag || world.rules_version, config: world.config, params: world.params || null,
      survivors: world.survivors.map(s => ({ id: s.id, name: s.name, strategy: s.strategy, ai: s.ai, persona: s.persona, lessons: s.lessons || '', ...(s.role ? { role: s.role } : {}), ...(s.characterProfile ? { characterProfile: s.characterProfile } : {}), ...(s.rules ? { rules: s.rules } : {}), ...(s.recall ? { recall: s.recall } : {}) })),
      instructions: world.instructions || [], decisions: world.decisions };
    if (!rec.decisions.some(d => /^llm:/.test(d.source || ''))) { $('saveMsg').textContent = '这一局没有模型亲自做的决定，没有训练数据可导出。'; return; }
    $('saveMsg').textContent = '正在重放本局、整理训练数据……';
    try {
      const only = $('trainOnlyAlive').checked;
      const ex = await P.trainingExamples(rec, { onlySurvivors: only });
      if (!ex.length) { $('saveMsg').textContent = only ? '活到最后的人里没有 AI 决策；取消“只要活下来的人”再试。' : '没有可导出的决策。'; return; }
      download(`olorua-train-seed${world.seed}-h${world.island.hour}.jsonl`, P.toJSONL(ex), 'application/x-ndjson');
      $('saveMsg').textContent = `已导出 ${ex.length} 条训练样本（每行一条 {"messages":[…]}：系统设定、最近 4 轮经历、此刻感知 → 当时模型的 JSON 回答）。`;
    } catch (e) { $('saveMsg').textContent = '导出训练数据失败：' + e.message; }
  }
  async function reflectAll() {
    if (!world) return;
    const ais = world.survivors.filter(s => s.ai);
    if (!ais.length) { $('reviewMsg').textContent = '这一局没有 AI 求生者。'; return; }
    const c = conn(); if (!c) { $('reviewMsg').textContent = '请先在“AI 模型连接”里填好 Base URL、模型和 Key（本地 Ollama 不用 Key）。'; return; }
    const call = P.makeCaller(c), store = readJSON(LESSONS_KEY, {});
    world.reflections = world.reflections || {};
    $('reflectBtn').disabled = true; $('reviewMsg').textContent = `正在请 ${ais.length} 个 AI 写反思……`;
    const done = await Promise.all(ais.map(async s => {
      try {
        const r = await call(V.reflectionMessages(world, s), { maxTokens: 600, json: false });
        const u = r.usage ? { ...r.usage, calls: r.retried ? 2 : 1 } : null;
        G.CostMeter?.addUsage(u, { local: c.local, model: c.model });
        G.Qwen4Meter?.record(u, { model: c.model, local: c.local });
        const text = V.cleanLessons(P.stripThinking(r.text));
        if (!text) throw Error('没有返回可用的经验条目');
        world.reflections[s.name] = text;
        store[s.name] = { text, seed: world.seed, hour: world.island.hour, date: new Date().toLocaleString() };
        return s.name;
      } catch (e) { return `${s.name}失败（${e.message}）`; }
    }));
    writeJSON(LESSONS_KEY, store); autosave(); renderLessonsInfo(); renderReview(); refreshBalance(true);
    $('reflectBtn').disabled = false; $('reviewMsg').textContent = `反思完成：${done.join('、')}。下一局勾选“AI 带上自己上一局的反思”即可带入。`;
  }
  function renderLessonsInfo() {
    const store = readJSON(LESSONS_KEY, {}), names = Object.keys(store);
    $('lessonsInfo').textContent = names.length ? `已存经验：${names.join('、')}` : '还没有存下的经验（跑完一局后在“复盘与反思”里让 AI 写）';
    if (!$('lessonsView').hidden) $('lessonsView').textContent = names.map(n => { const e = store[n]; const txt = (e && typeof e === 'object') ? (e.text || '') : String(e || ''); const meta = (e && typeof e === 'object') ? `（种子 ${e.seed ?? '?'}，${e.date || ''}）` : ''; return `【${n}】${meta}\n${txt}`; }).join('\n\n') || '（空）';
  }
  function renderCompare() {
    const runs = readJSON(RUNS_KEY, []), rows = V.compareRows(runs);
    $('compareTable').innerHTML = rows.length ? `<table class="review"><thead><tr><th>记录时间</th><th>种子</th><th>模拟到</th><th>求生者</th><th>类型</th><th>带经验</th><th>结局</th><th>存活小时</th><th>喝到水</th><th>吃进</th><th>走了</th><th>动作/失败</th><th>模型调用</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.date)}</td><td>${r.seed}</td><td>${r.hours}h</td><td>${esc(r.name)}</td><td>${esc(r.kind)}</td><td>${r.lessons ? '是' : ''}</td><td>${r.alive ? '存活' : '✝ ' + esc(r.death)}</td><td>${r.survived_h}</td><td>${r.water_in_L} L</td><td>${r.kcal_in}</td><td>${r.distance_m} m</td><td>${r.decisions}/${r.failed}</td><td>${r.calls}</td><td><button type="button" data-del="${r.run}" title="删除这一局的记录">×</button></td></tr>`).join('')}</tbody></table>` : '<p class="hint">还没有记录。</p>';
    $('compareTable').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { writeJSON(RUNS_KEY, readJSON(RUNS_KEY, []).filter(r => r.id !== b.dataset.del)); renderCompare(); });
  }

  /* ---------- 批量 ---------- */
  function parseSeeds(t) {
    const out = [];
    for (const part of String(t).split(/[,，\s]+/).filter(Boolean)) {
      const m = part.match(/^(-?\d+)-(-?\d+)$/);
      if (m) { const a = +m[1], b = +m[2]; for (let i = Math.min(a, b); i <= Math.max(a, b) && out.length < 200; i++) out.push(i); }
      else if (/^-?\d+$/.test(part)) out.push(+part);
    }
    return [...new Set(out)];
  }
  async function runBatch() {
    const seeds = parseSeeds($('batchSeeds').value), hours = Math.max(1, Math.min(60, +$('batchDays').value || 10)) * 24;
    const zh = Object.fromEntries(Object.entries(P.RULES).map(([k, v]) => [v.label, k])); // 允许直接写中文策略名
    const groups = $('batchGroups').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split(/[+＋]/).map(x => x.trim()).map(x => zh[x] || zh[x + '型'] || x));
    const bad = groups.flat().filter(g => !P.RULES[g]);
    if (bad.length) { $('batchMsg').textContent = '不认识的策略：' + bad.join('、'); return; }
    if (!seeds.length || !groups.length) { $('batchMsg').textContent = '请填写种子和分组。'; return; }
    setBusy(true); const total = seeds.length * groups.length;
    try {
      batchOut = await X.runBatch({ seeds, groups, hours }, async n => { $('batchMsg').textContent = `进行中 ${n}/${total} 局……`; await (G.KeepAlive ? G.KeepAlive.tick() : new Promise(r => setTimeout(r, 0))); });
    } catch (error) {
      $('batchMsg').textContent = '批量实验已停止：' + error.message;
      return;
    } finally { setBusy(false); }
    $('batchCsv').disabled = $('batchTimeline').disabled = false;
    const agg = X.aggregate(batchOut.rows);
    $('batchMsg').textContent = `完成 ${total} 局、${batchOut.rows.length} 人次（规则版本 ${R.version}）。`;
    $('batchResult').innerHTML = `<table class="agg"><thead><tr><th>策略｜单/多人</th><th>人次</th><th>结束时仍存活</th><th>平均存活(小时)</th><th>中位数(小时)</th><th>死因</th><th>平均摄入热量</th><th>平均摄入水(L)</th></tr></thead><tbody>${agg.map(a => `<tr><td>${esc((P.RULES[a.strategy.split('｜')[0]] || {}).label || a.strategy)}｜${a.strategy.split('｜')[1]}</td><td>${a.n}</td><td>${Math.round(a.alive_rate * 100)}%</td><td>${a.mean_survived_h}</td><td>${a.median_survived_h}</td><td>${esc(a.death_causes)}</td><td>${a.mean_kcal_in}</td><td>${a.mean_water_in_L}</td></tr>`).join('')}</tbody></table>`;
  }

  /* 参数代码名 → 中文（只用于显示） */
  const RULE_ZH = {
    coconut_water: '每个椰果的椰子水波动', coconut_meat: '每个椰果的椰肉波动', animal_meat: '每份鱼贝蟹等肉量波动', drink_sip: '每口喝水量波动', distill: '每次蒸馏水量波动',
    body_mass_kg: '体重', water_impair_pct: '缺水开始影响体能', water_severe_pct: '严重脱水', water_lethal_pct: '脱水致死线', core_hypo_impair_c: '低体温线', core_hyper_impair_c: '体温过高线', wet_gain_h: '淋雨变湿速度', wet_dry_h: '变干速度', humidity_rh: '空气湿度', wind_m_s: '风速', solar_w: '日晒吸热',
    sleep: '睡觉', rest: '坐着休息', walk_base: '平地走路', walk_slope: '上坡加的强度', forage_land: '陆地采集', forage_shore: '礁岸抓取', craft: '手工制作', eat: '进食',
    coconut_meat_kcal_kg: '老椰肉热量', coconut_young_meat_kcal_kg: '嫩椰肉热量', coconut_water_kcal_L: '椰子水热量', fish_kcal_kg: '生鱼肉热量', shellfish_kcal_kg: '贝肉热量', crab_kcal_kg: '蟹肉热量',
    snail_kcal_kg: '生蜗牛肉热量', grub_kcal_kg: '甲虫幼虫热量', termite_kcal_kg: '白蚁热量', lizard_kcal_kg: '石龙子肉热量', egg_kcal_kg: '鸟蛋热量', goat_offal_kcal_kg: '羊内脏热量', tuber_kcal_kg: '野生块茎热量', wild_fruit_kcal_kg: '野生热带果热量', seaweed_kcal_kg: '沿岸海草热量', raw_risk: '生食致病风险',
    open_coconut_no_stone_success: '没石块时开椰成功率', coconut_young_frac: '嫩椰占比', drink_L_per_15min: '一次最多喝多少', move_max_hours: '一次最多走多久', move_night_factor: '夜间步速', move_rain_factor: '雨天步速', move_surface: '地表对步速的影响', fall_prob_per_100m: '每 100 米摔倒概率', fall_injury: '摔一次的伤情', shore_fail_wet: '礁岸失手变湿', collector_wood_kg: '集雨器要的枯木', collector_fiber_kg: '集雨器要的纤维', collector_hours: '搭集雨器耗时', hear_day_m: '白天听得见的距离', hear_rain_m: '雨天听得见的距离', see_person_day_m: '白天看得见人的距离', see_person_night_m: '夜里察觉人的距离', give_m: '递东西的最远距离', max_rest_hours: '一次最长休息',
    distill_wood_kg: '蒸馏海水要的枯木', distill_fiber_kg: '蒸馏引火要的纤维', distill_hours: '蒸馏海水耗时', distill_yield_L: '蒸馏一次得水量', distill_fire_success: '干燥时生火成功率', distill_fire_success_rain: '雨天生火成功率', distill_shore_m: '取海水离岸距离',
    goat_trap_p_adult_day: '成年山羊每日被卡概率', goat_trap_hours: '山羊被卡持续时长', goat_trap_radius_m: '山羊被卡位置半径', goat_hear_m: '听到咩叫的距离', goat_see_day_m: '白天看到被卡山羊距离', goat_see_night_m: '夜间看到被卡山羊距离', goat_close_m: '看清并能宰杀山羊距离',
    wood_wet_burn_max: '柴能点火的最大湿润度', wood_wet_rain_h: '淋雨时柴变湿速度', wood_dry_h: '平时柴变干速度', wood_dry_sun_h: '晴天暴晒柴变干速度', wood_dry_fire_h: '火边烘烤柴变干速度'
  };
  const WHEN_ZH = { wet_or_night: '需下过雨（湿润≥0.5）、正在下雨或夜里', night: '仅夜间', sun: '需白天且无雨', day: '需白天' };
  function harvestNote(h) {
    const out = [];
    if (h.shore) out.push('需白天且低潮');
    if (h.when && WHEN_ZH[h.when]) out.push(WHEN_ZH[h.when]);
    if (h.tool) out.push('需石块或硬工具');
    if (h.cost) out.push('每采一次毁掉 ' + Object.entries(h.cost).map(([r, v]) => `${v} kg ${R.HARVEST[r] ? R.HARVEST[r].label : r}`).join('、'));
    return out.join('；');
  }
  function renderRules() {
    const groups = [['身体', R.BODY], ['活动强度', R.MET], ['食物热量', R.FOOD], ['吃喝效果波动（2.1）', R.VARY || {}], ['行动', R.ACTION]];
    const A = R.ASSUMPTIONS;
    let html = `<h3>模型假设与版本</h3><p class="hint">规则版本 <code>${esc(R.version)}</code> · 引擎 <code>${esc(E.VERSION)}</code> · 每步 ${E.STEP * 60} 分钟</p><ul class="assume">${[['时钟', A.clock], ['开局日期', A.calendar], ['潮汐', A.tide], ['走路', A.movement], ['信息边界', A.info], ['身体', A.body], ['校准', A.calibration]].map(([k, v]) => `<li><b>${k}：</b>${esc(v)}</li>`).join('')}<li><b>未模拟：</b>${A.not_modelled.map(esc).join('；')}。</li></ul>`;
    for (const [name, tab] of groups) html += `<h3>${name}</h3><table class="rules"><thead><tr><th>参数</th><th>值</th><th>单位</th><th>来源类别</th><th>依据/限制</th></tr></thead><tbody>${Object.entries(tab).map(([k, p]) => `<tr><td>${esc(RULE_ZH[k] || k)}<br><small><code>${k}</code></small></td><td>${typeof p.value === 'object' ? esc(JSON.stringify(p.value)) : p.value}</td><td>${esc(p.unit)}</td><td class="k-${esc(p.kind)}">${esc(p.kind)}</td><td>${esc(p.note)}</td></tr>`).join('')}</tbody></table>`;
    const V1 = (G.BodyV1Core || {}).V1_CHANGES || [];
    if (V1.length) html += `<h3>身体模型 v1（${esc((G.BodyV1Core || {}).MODEL_VERSION || '')}，计算核心指纹 ${esc((G.BodyV1Core || {}).hash || '')}）</h3><table class="rules"><thead><tr><th>编号</th><th>内容</th><th>改了什么</th><th>依据</th><th>类别</th></tr></thead><tbody>${V1.map(c => `<tr><td>${esc(c.id)}</td><td>${esc(c['题目'])}</td><td>${esc(c['改了什么'])}</td><td>${esc(c['依据'])}</td><td>${esc(c['类别'])}</td></tr>`).join('')}</tbody></table>`;
    html += `<h3>进食（每份）</h3><table class="rules"><thead><tr><th>食物</th><th>每份</th><th>水分</th><th>可食肉</th><th>肉的热量</th><th>说明</th></tr></thead><tbody>${Object.entries(R.EAT).map(([k, e]) => `<tr><td><code>${k}</code></td><td>${e.per}</td><td>${e.water_L ? e.water_L + ' L' : '—'}</td><td>${e.meat_kg} kg</td><td>${R.FOOD[e.kcal_key].value} kcal/kg</td><td>${esc(e.note || '')}</td></tr>`).join('')}</tbody></table><p class="hint">椰果数值来自外地样本（Appaiah 等 2014，印度；嫩椰未注明月龄），不是本岛实测；每个地点嫩椰占比在 ${R.ACTION.coconut_young_frac.value.join('–')} 之间按种子抽取，属情景设定。</p>`;
    html += `<h3>采集</h3><table class="rules"><thead><tr><th>资源</th><th>每次产量</th><th>每人每日上限</th><th>成功率</th><th>耗时</th><th>说明</th></tr></thead><tbody>${Object.entries(R.HARVEST).map(([k, h]) => `<tr><td>${k} ${h.label}</td><td>${h.yield}（${h.yieldKind}）</td><td>${h.dayCap ?? '—'}</td><td>${h.success}（${esc(h.successKind)}）</td><td>${h.minutes} 分钟（模拟设定）</td><td>${esc(harvestNote(h))}</td></tr>`).join('')}</tbody></table><p class="hint">山羊、陆鸟在固定动作下不开放猎取；成年山羊偶有角卡树根事件（模拟设定），自由行动走近 10 米内可宰杀。生食和原水的致病风险未模拟（不代表安全），结果偏乐观。</p>`;
    $('ruleTable').innerHTML = html;
    $('strategyList').textContent = Object.entries(P.RULES).map(([k, v]) => `${v.label}（${k}）`).join('，') + '。中文名或英文代码名都可以写';
  }

  /* ---------- 绑定 ---------- */
  function init() {
    let setup = null; try { setup = JSON.parse(localStorage.getItem(SETUP_KEY) || 'null'); } catch { }
    (setup && setup.survivors && setup.survivors.length ? setup.survivors : [{ name: '阿岩', strategy: 'forager' }, { name: '小林', strategy: 'builder' }, { name: '海生', strategy: 'cooperative' }]).forEach(addRow);
    if (setup) { $('seed').value = setup.seed; $('maxDays').value = setup.maxDays; }
    loadConn(); renderRules();
    try { const saved = localStorage.getItem(SAVE_KEY); if (saved) { world = E.restore(saved); $('saveMsg').textContent = `已从本机自动存档恢复（模拟第 ${world.island.hour} 小时）。`; } } catch (e) { $('saveMsg').textContent = '自动存档无法读取，已忽略：' + e.message; }
    $('testConn').onclick = testConn;
    $('listModels').onclick = listModels;
    syncProvider();
    // 切换来源时各自记住上一次用的地址和模型（不含 Key）。
    $('provider').onchange = () => {
      switchProvider();
      conn(); syncProvider(); refreshBalance(true); $('connMsg').textContent = '';
    };
    $('baseUrl').addEventListener('input', syncProvider);
    $('trainJsonl').onclick = exportTraining;
    $('refreshBalance').onclick = () => refreshBalance(true);
    G.CostMeter?.mount($('costMeter'));
    $('presetAI').onclick = () => { $('survivorRows').innerHTML = ''; [['阿岩', 'ai', '谨慎，先找水源和遮蔽，再考虑食物'], ['小林', 'ai', '外向，喜欢和别人合作、分享发现'], ['海生', 'ai', '大胆，愿意走远探索'], ['对照-觅食', 'forager', ''], ['对照-原地', 'passive', '']].forEach(([name, st, persona]) => addRow({ name, strategy: st === 'ai' ? 'forager' : st, ai: st === 'ai', persona })); };
    $('addSurvivor').onclick = () => { if ($('survivorRows').children.length < 8) addRow(); };
    $('newWorld').onclick = () => {
      const cfg = readSetup();
      try {
        if (!Number.isInteger(cfg.seed)) throw Error('种子需要是整数');
        if (cfg.survivors.some(x => x.ai && !x.apiProfile) && !conn()) throw Error('有 AI 求生者使用“共用主连接”，请先展开“AI 模型连接”填写 Base URL、模型和 Key，或在该行“API 配置”里选一个已存配置。');
        for (const x of cfg.survivors) if (x.ai && x.apiProfile) connForProfile(x.apiProfile);
        const lessons = readJSON(LESSONS_KEY, {});
        const withLessons = $('useLessons').checked ? cfg.survivors.map(x => x.ai && lessons[x.name] ? { ...x, lessons: lessons[x.name].text } : x) : cfg.survivors;
        world = E.create({ seed: cfg.seed, maxHours: cfg.maxDays * 24, survivors: withLessons });
        try { localStorage.setItem(SETUP_KEY, JSON.stringify(cfg)); } catch { }
        lastPercepts = {};
        setResumeTarget(0); updatePauseControls();
        const carried = world.survivors.filter(s => s.lessons).map(s => s.name);
        $('setupMsg').textContent = `已新建：${world.survivors.length} 人，种子 ${world.seed}。${carried.length ? `带上了上一局反思：${carried.join('、')}。` : ''}`; autosave(); render(); renderReview();
      } catch (e) { $('setupMsg').textContent = '无法新建：' + e.message; }
    };
    $('pause').onclick = () => { if (running) { pauseRequested = true; updatePauseControls(); status('收到暂停：等这 15 分钟算完就停……'); } };
    $('resume').onclick = () => { const t = resumeTarget(); if (t) advance(t - world.island.hour, t); };
    updatePauseControls();
    $('step').onclick = () => advance(0.25); $('hour').onclick = () => advance(1); $('day').onclick = () => advance(24);
    const auto = $('auto');
    auto.onclick = async () => {
      if (auto.dataset.on) {
        auto.dataset.on = 'stopping';
        auto.textContent = '正在停下…';
        if (running) $('pause').click();
        return;
      }
      if (!world || world.finished) { status('请先新建一局。'); return; }
      auto.dataset.on = 'running';
      auto.textContent = '停止连续运行';
      setBusy(false);
      try {
        while (auto.dataset.on === 'running' && !world.finished) {
          if (!await advance(1) || auto.dataset.on !== 'running') break;
          await new Promise(r => setTimeout(r, 150));
        }
      } finally {
        delete auto.dataset.on;
        auto.textContent = '连续运行';
        setBusy(false);
      }
    };
    $('saveFile').onclick = () => world && download(`olorua-multi-seed${world.seed}-h${world.island.hour}.json`, E.serialize(world), 'application/json');
    $('loadFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { world = E.restore(await f.text()); lastPercepts = {}; autosave(); render(); renderReview(); status('存档已载入。'); } catch (err) { status('载入失败：' + err.message); } e.target.value = ''; };
    $('csvSummary').onclick = () => world && download(`olorua-multi-summary-seed${world.seed}.csv`, E.toCSV(world.survivors.map(s => ({ seed: world.seed, rules_version: R.version, ...E.survivorSummary(world, s), ai: s.ai }))), 'text/csv');
    $('csvTimeline').onclick = () => world && download(`olorua-multi-timeline-seed${world.seed}.csv`, E.toCSV(world.timeline.map(t => ({ seed: world.seed, name: world.survivors.find(s => s.id === t.sid).name, ...t }))), 'text/csv');
    $('jsonDecisions').onclick = () => world && download(`olorua-multi-decisions-seed${world.seed}.json`, JSON.stringify({ kind: 'olorua-multi-decisions', seed: world.seed, maxHours: world.config.maxHours, rules_version: world.rules_tag || R.version, config: world.config || null, params: world.params || null, referee: world.referee || null, survivors: world.survivors.map(s => ({ id: s.id, name: s.name, strategy: s.strategy, ai: s.ai, persona: s.persona, lessons: s.lessons || '', ...(s.role ? { role: s.role } : {}), ...(s.characterProfile ? { characterProfile: s.characterProfile } : {}), ...(s.rules ? { rules: s.rules } : {}), ...(s.recall ? { recall: s.recall } : {}) })), instructions: world.instructions || [], reflections: world.reflections || {}, llm_settings: world.llm_settings || null, model_assumptions: R.ASSUMPTIONS, decisions: world.decisions, results: world.results || [] }, null, 1), 'application/json');
    $('replayFile').onchange = async e => {
      const f = e.target.files[0]; if (!f) return; e.target.value = '';
      try {
        const j = JSON.parse(await f.text());
        if (j.kind !== 'olorua-multi-decisions') throw Error('不是决策记录文件');
        const recVer = String(j.rules_version || '');
        if (recVer !== R.version && !recVer.startsWith(R.version + '+')) throw Error(`提醒：记录的规则版本 ${j.rules_version} 与当前 ${R.version} 不同，请在原版回放。`);
        // 策略名称只接受已知规则策略，避免导入文件里的任意文字进入页面
        const survivors = (j.survivors || []).map(x => ({ ...x, strategy: typeof x.strategy === 'string' && Object.prototype.hasOwnProperty.call(P.RULES, x.strategy) ? x.strategy : 'forager' }));
        const scenario = j.config?.scenario || (/[+]last-human-v1(?:[+]|$)/.test(recVer) ? 'last-human-v1' : undefined);
        world = E.create({ seed: j.seed, maxHours: j.maxHours, survivors, ...(j.params ? { params: j.params } : {}), scenario });
        const until = Math.max(0, ...j.decisions.map(d => d.hour)) + 0.25;
        // 研究者的话按原来的时刻重新说出，回放才与原局一致。
        const said = (j.instructions || []).slice().sort((a, b) => a.hour - b.hour);
        const sayDue = () => { while (said.length && said[0].hour <= world.island.hour + 1e-9) { const i = said.shift(); try { E.instruct(world, i.to === '全体' ? '' : i.to, i.text); } catch { } } };
        sayDue();
        if (j.reflections) world.reflections = j.reflections;
        setBusy(true); await E.runUntil(world, P.replayPolicy(j.decisions, P.rulePolicy(world)), until, () => { sayDue(); return true; }); setBusy(false);
        lastPercepts = {}; autosave(); render(); renderReview(); status(`已按记录回放到第 ${world.island.hour} 小时（没有调用模型）。`);
      } catch (err) { setBusy(false); status('回放失败：' + err.message); }
    };
    $('clearSave').onclick = () => { localStorage.removeItem(SAVE_KEY); $('saveMsg').textContent = '已清除本机自动存档（当前页面中的实验仍在，刷新后消失）。'; };
    $('runBatch').onclick = runBatch;
    $('sayBtn').onclick = () => {
      if (!world) { status('请先新建一局。'); return; }
      try { const n = E.instruct(world, $('sayTo').value, $('sayText').value); $('sayText').value = ''; autosave(); render(); status(`研究者的话已传给 ${n} 人，他们下一次决定时会在【听到】里看到。`); }
      catch (e) { status(e.message); }
    };
    $('reviewRefresh').onclick = renderReview; $('reviewWho').onchange = renderReview; $('onlyFails').onchange = renderReview;
    $('reflectBtn').onclick = reflectAll;
    $('saveRun').onclick = () => { if (!world) return; const runs = readJSON(RUNS_KEY, []); runs.push(V.runRecord(world)); writeJSON(RUNS_KEY, runs.slice(-200)); renderCompare(); $('reviewMsg').textContent = '已记入多局对比。'; };
    $('reportHtml').onclick = () => world && download(`olorua-multi-review-seed${world.seed}-h${world.island.hour}.html`, V.reportHTML(world, world.reflections || {}), 'text/html');
    $('compareCsv').onclick = () => download('olorua-multi-compare.csv', E.toCSV(V.compareRows(readJSON(RUNS_KEY, []))), 'text/csv');
    $('compareClear').onclick = () => { if (confirm('清空多局对比表？')) { writeJSON(RUNS_KEY, []); renderCompare(); } };
    $('viewLessons').onclick = () => {
      const v = $('lessonsView');
      v.hidden = !v.hidden;
      $('viewLessons').textContent = v.hidden ? '查看已存经验' : '收起经验';
      if (!v.hidden) renderLessonsInfo();
    };
    if ($('exportLessons')) $('exportLessons').onclick = () => {
      const lessons = readJSON(LESSONS_KEY, {});
      const keys = Object.keys(lessons);
      if (!keys.length) { $('lessonsInfo').textContent = '还没有已存的反思经验可导出。'; return; }
      const txt = keys.map(k => `# ${k}\n${(lessons[k] && lessons[k].text) || lessons[k] || ''}`).join('\n\n');
      download(`olorua-多人反思经验-${new Date().toISOString().slice(0, 10)}.txt`, '\uFEFF' + txt + '\n', 'text/plain;charset=utf-8');
      $('lessonsInfo').textContent = `已导出 ${keys.length} 位求生者的反思经验。`;
    };
    if ($('clearLessons')) $('clearLessons').onclick = () => {
      if (confirm('清空所有 AI 已存的反思经验？')) { try { localStorage.removeItem(LESSONS_KEY); } catch { } renderLessonsInfo(); }
    };
    renderLessonsInfo(); renderCompare(); renderReview();
    $('batchCsv').onclick = () => batchOut && download('olorua-batch-results.csv', E.toCSV(batchOut.rows), 'text/csv');
    $('batchTimeline').onclick = () => batchOut && download('olorua-batch-timeline.csv', E.toCSV(batchOut.timelines), 'text/csv');
    G.addEventListener('olorua:profiles-change', syncAllApiSelects);
    G.addEventListener('storage', e => { if (e.key === 'olorua.api.profiles.v1' || e.key === null) syncAllApiSelects(); });
    syncAllApiSelects();
    render();
  }
  G.MultiUI = { conn: () => conn(), download, isLocal: () => isLocalBase() };   // 供生存日记（story.js）与批量跑局（sim/batchrun.js）使用
  document.addEventListener('DOMContentLoaded', init);
  /* 换主题后重画地图（字体等样式可能晚一点到，稍等一下再画） */
  window.addEventListener('olorua-theme', () => setTimeout(() => { if ($('map')) drawMap(); }, 30));
})(globalThis);
