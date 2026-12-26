/* 生存日记页（story.html）：一个 AI 求生者在岛上自己活，死了就反思，带着教训开始下一条命。
   研究者只看到纯文本：时间、身体感受、看见听见的、心里想的、做了什么、死亡与重生。
   推理细节（提示词、JSON、token、调试信息）一律不显示。
   复用：sim/ 引擎（SimEngine）、AI 策略与模型请求（SimPolicies）、反思（SimReview）、经验库（SimLives）、
   模型连接（sim/train-ui.js 的 G.MultiUI）。这些文件都不改。 */
(function (G) {
  'use strict';
  if (typeof document === 'undefined') return;
  const E = G.SimEngine, P = G.SimPolicies, V = G.SimReview, L = G.SimLives;
  const $ = id => document.getElementById(id);
  const NAME = L.NAME;
  // 入口 5：全裸实战场地（?mode=bare）——共用同一座岛、全部基底、两侧监管与全部功能，但撤掉策略/创造引导提示（+bare-v1），独立存档。
  const BARE_MODE = typeof G.location !== 'undefined' && new URLSearchParams(G.location.search || '').get('mode') === 'bare';

  /* ---------- 存档：状态和暂停时的世界存进 IndexedDB，刷新页面不丢 ---------- */
  const db = (() => {
    let p = null;
    const open = () => p || (p = new Promise((res, rej) => {
      const r = indexedDB.open((BARE_MODE ? 'olorua-story-bare-' : 'olorua-story-') + G.SimRules.version, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => { try { d.close(); } catch { } p = null; };
        res(d);
      };
      r.onerror = () => { p = null; rej(r.error); };
      r.onblocked = () => { p = null; rej(new Error('浏览器存储被其他标签页占用，请关闭多余标签页后重试')); };
    }));
    const tx = async (mode, fn) => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction('kv', mode), q = fn(t.objectStore('kv'));
        let done = false;
        const finish = f => { if (done) return; done = true; clearTimeout(timer); f(); };
        const timer = setTimeout(() => { try { t.abort(); } catch { } finish(() => rej(new Error('浏览器存储响应超时'))); }, 10000);
        t.oncomplete = () => finish(() => res(q && q.result));
        t.onerror = () => finish(() => rej(t.error || new Error('浏览器存储错误')));
        t.onabort = () => finish(() => rej(t.error || new Error('浏览器存储事务被中止')));
      });
    };
    const setMany = async pairs => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction('kv', 'readwrite');
        let done = false;
        const finish = fn => { if (done) return; done = true; clearTimeout(timer); fn(); };
        const timer = setTimeout(() => { try { t.abort(); } catch { } finish(() => rej(new Error('浏览器存储响应超时'))); }, 10000);
        const s = t.objectStore('kv');
        for (const [k, v] of pairs) { if (v === undefined) s.delete(k); else s.put(v, k); }
        t.oncomplete = () => finish(() => res());
        t.onerror = () => finish(() => rej(t.error || new Error('浏览器存储写入失败')));
        t.onabort = () => finish(() => rej(t.error || new Error('浏览器存储事务被中止')));
      });
    };
    return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), setMany, del: k => tx('readwrite', s => s.delete(k)) };
  })();

  let st = null, world = null, running = false, pauseReq = false, editingCharacter = false, autoRetries = 0, lastSave = 0, nodes = [], lastPercept = '';
  const percepts = new Map();

  function readCfg() {
    const autoSeed = $('stSeed').value === '';
    const seed = autoSeed ? 1 + Math.floor(Math.random() * 2147483647) : +$('stSeed').value;
    const logMode = $('stLogMode') && $('stLogMode').value === 'prose' ? 'prose' : 'template';
    const creativeMode = !!($('creativeMode') && $('creativeMode').checked);
    const autoLoop = !!($('stAutoLoop') && $('stAutoLoop').checked);
    return { ...L.config({ scenario: 'last-human-v1', lives: +$('stLives').value, maxDays: +$('stDays').value, seed, autoSeed, seedMode: $('stVary').checked ? 'vary' : 'same', persona: $('stPersona').value.trim(), review: autoLoop ? false : $('stReview').checked, control: false }), logMode, creativeMode, allowCreate: creativeMode, autoLoop };
  }
  function newState(cfg) {
    return { v: 1, created: new Date().toLocaleString(), cfg, life: 1, phase: 'live', finished: false, lib: { items: [] }, entries: [], open: -1, cur: { d: 0, l: 0 }, last: {}, day: 0, results: [], talk: [], think: { survivor: [], judge: [], island: [] }, curve: [], islandAt: -1, role: '', roleFor: '', read: { hash: '', done: 0, total: 0, rules: [] }, rulesSnap: [] };
  }
  /* v8.0.0：旧存档没有这些字段，补上空的。 */
  function upgrade(s) { if (!s) return s; s.talk = s.talk || []; s.think = s.think || { survivor: [], judge: [], island: [] }; s.curve = s.curve || []; if (s.islandAt == null) s.islandAt = -1; if (s.role == null) { s.role = ''; s.roleFor = ''; } s.read = s.read || { hash: '', done: 0, total: 0, rules: [] }; s.rulesSnap = s.rulesSnap || []; if (s.cfg && !s.cfg.logMode) s.cfg.logMode = 'template'; if (s.cfg && s.cfg.allowCreate == null) s.cfg.allowCreate = false; if (s.cfg && s.cfg.creativeMode == null) s.cfg.creativeMode = !!s.cfg.allowCreate; return s; }

  /* ---------- v8.0.0：岛屿可配置独立连接，动作翻译默认沿用求生者连接 ---------- */
  const PROV = { remote: ['https://api.deepseek.com/v1', 'deepseek-chat'], tongji: ['https://agi.tongji.edu.cn/v1', 'DeepSeek-V4.1-Flash'], ollama: ['http://127.0.0.1:11434/v1', 'qwen3:8b'] };
  const LSK = 'olorua.story.agents';
  function agentConn(r) {
    if ($(r + 'Same').checked) return null;   // null = 用求生者的连接
    const base = $(r + 'Base').value.trim().replace(/\/+$/, ''), model = $(r + 'Model').value.trim(), local = P.isLocalEndpoint(base), key = local || $(r + 'Key').dataset.providerPending ? '' : $(r + 'Key').value.trim();
    if (!base || !model || (!key && !local)) return undefined;   // undefined = 没填好
    return { endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model, apiKey: key, local, maxTokens: 800, thinking: $(r + 'Think').checked };
  }
  function saveAgents() {
    const o = {};
    const r = 'i';
    o.i = { same: $(r + 'Same').checked, base: $(r + 'Base').value.trim(), model: $(r + 'Model').value.trim(), think: $(r + 'Think').checked, key: $('keepKeys').checked && !$(r + 'Key').dataset.providerPending ? $(r + 'Key').value.trim() : '' };
    o.iOn = $('iOn').checked; o.iEvery = +$('iEvery').value || 6; o.keep = $('keepKeys').checked;
    if ($('creativeMode')) { o.creativeMode = $('creativeMode').checked; o.free = o.creativeMode; o.allowCreate = o.creativeMode; }
    if ($('stLogMode')) o.logMode = $('stLogMode').value === 'prose' ? 'prose' : 'template';
    try { localStorage.setItem(LSK, JSON.stringify(o)); } catch { }
  }
  function initAgents() {
    let o = {}; try { o = JSON.parse(localStorage.getItem(LSK) || '{}'); } catch { }
    if (o.keep) $('keepKeys').checked = true;
    if (o.iOn === false) $('iOn').checked = false;
    if (o.iEvery) $('iEvery').value = o.iEvery;
    if (typeof o.creativeMode === 'boolean' && $('creativeMode')) $('creativeMode').checked = o.creativeMode;
    if ((o.logMode === 'prose' || o.logMode === 'template') && $('stLogMode')) $('stLogMode').value = o.logMode;
    {
      const r = 'i';
      const a = o[r] || {}, prov = $(r + 'Provider');
      if (a.same === false) $(r + 'Same').checked = false;
      $(r + 'Base').value = a.base || PROV.tongji[0]; $(r + 'Model').value = a.model || PROV.tongji[1]; $(r + 'Think').checked = !!a.think; if (a.key) $(r + 'Key').value = a.key;
      const sync = () => { const b = $(r + 'Base').value.trim(); prov.value = P.isLocalEndpoint(b) ? 'ollama' : /agi\.tongji\.edu\.cn/i.test(b) ? 'tongji' : 'remote'; $(r + 'Key').disabled = prov.value === 'ollama'; };
      const vis = () => { document.querySelector(`.agent[data-role="${r}"] .sub`).hidden = $(r + 'Same').checked; };
      prov.addEventListener('change', () => { if (!prov.dataset.apiProfileApplying) { $(r + 'Base').value = PROV[prov.value][0]; $(r + 'Model').value = PROV[prov.value][1]; } sync(); saveAgents(); });
      $(r + 'Same').addEventListener('change', () => { vis(); saveAgents(); });
      for (const id of ['Base', 'Model', 'Key', 'Think']) $(r + id).addEventListener('change', () => { sync(); saveAgents(); });
      $(r + 'Test').onclick = () => testAgent(r);
      sync(); vis();
      if (G.ModelPicker) G.ModelPicker.attach(r + 'Model', r + 'Base');
    }
    const islandOptions = $('islandSettings');
    const syncIsland = () => {
      const enabled = $('iOn').checked;
      $('iEvery').disabled = !enabled;
      islandOptions.hidden = !enabled;
      islandOptions.querySelector('summary').textContent = $('iSame').checked ? '岛屿连接 · 共用求生者模型' : '岛屿连接 · 独立模型';
    };
    $('iOn').addEventListener('change', syncIsland);
    $('iSame').addEventListener('change', syncIsland);
    syncIsland();
    for (const id of ['keepKeys', 'iOn', 'iEvery', 'creativeMode', 'stLogMode']) { const node = $(id); if (node) node.addEventListener('change', saveAgents); }
  }
  async function testAgent(r) {
    const c = agentConn(r), msg = $(r + 'Msg');
    if (c === undefined) { msg.textContent = '请先填好地址、模型和 Key。'; return; }
    if (c === null) { msg.textContent = '现在用的是求生者的连接，在求生者那里测试即可。'; return; }
    msg.textContent = '正在测试……';
    try { const res = await P.makeCaller({ ...c, thinking: false })([{ role: 'user', content: '只回答：好' }], { maxTokens: 20 }); msg.textContent = '连接正常：' + String(P.stripThinking(res.text)).slice(0, 30); }
    catch (e) { msg.textContent = '连接失败：' + String(e.message || e).slice(0, 100); }
  }

  /* ---------- v8.0.0：思考框、沟通框 ---------- */
  const ROLE = { survivor: '求生者', judge: '裁判', island: '岛屿' };
  const BOX = { survivor: 'thinkSurvivor', judge: 'thinkJudge', island: 'thinkIsland' };
  const clockNow = () => world ? timeLabel(world.island.hour) : '';
  function addThink(role, text) {
    const t = P.squeezeThinking(text).replace(/\s+\n/g, '\n').trim(); if (!t) return;
    const a = st.think[role]; a.push({ at: `第 ${st.life} 条命 · ${clockNow()}`, t: t.length > 1200 ? '……' + t.slice(-1200) : t });
    while (a.length > 3) a.shift();   // 只留最近 3 段，旧的删掉
    paintThink(role);
  }
  function paintThink(role) {
    const box = $(BOX[role]); if (!box) return;
    const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const a = (st && st.think[role]) || [];
    box.innerHTML = a.length ? '' : '<span class="h">（还没有）</span>';
    for (const x of a) { const d = document.createElement('div'); d.className = 't'; d.innerHTML = '<div class="h"></div><div></div>'; d.firstChild.textContent = x.at; d.lastChild.textContent = x.t; box.appendChild(d); }
    if (follow) box.scrollTop = box.scrollHeight;
  }
  function addTalk(t) {
    st.talk.push({ at: clockNow(), from: t.from, to: t.to || '', text: String(t.text || '') });
    if (st.talk.length > 300) st.talk.splice(0, st.talk.length - 300);
    paintTalk(st.talk.length - 1);
  }
  function paintTalk(i, fragment) {
    const box = $('talk'), x = st.talk[i]; if (!box || !x) return;
    const follow = !fragment && box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const d = document.createElement('div'); d.className = 'm ' + x.from;
    d.innerHTML = '<span class="h"></span> <span class="who"></span><span class="tx"></span>';
    d.children[0].textContent = x.at; d.children[1].textContent = `${ROLE[x.from] || x.from}${x.to ? ' → ' + (ROLE[x.to] || x.to) : ''}：`;
    const full = String(x.text || '');
    if (full.length > 400) {
      const det = document.createElement('details');
      const sum = document.createElement('summary');
      sum.textContent = full.slice(0, 400) + '……（展开全文）';
      const body = document.createElement('div');
      body.textContent = full;
      det.append(sum, body);
      d.children[2].appendChild(det);
    } else d.children[2].textContent = full;
    (fragment || box).appendChild(d);
    if (!fragment) while (box.children.length > 300) box.firstElementChild.remove();
    if (follow) box.scrollTop = box.scrollHeight;
  }
  function paintTalkAll() {
    const box = $('talk'), fragment = document.createDocumentFragment();
    if (!box) return;
    const list = st ? st.talk : [];
    if (!list.length) { box.innerHTML = '<span class="h" style="color:var(--mute);font-size:.86rem">（还没有沟通记录）</span>'; }
    else { list.forEach((_, i) => paintTalk(i, fragment)); box.replaceChildren(fragment); }
    box.scrollTop = box.scrollHeight;
    for (const r in BOX) paintThink(r);
  }

  /* ---------- v8.0.0：岛屿 AI 描述变化（只描述，不改任何数值；描述依据是规则算出来的环境文字） ---------- */
  async function islandNarrate(call, config) {
    const sec = sections(lastPercept);   // 用求生者最近一次收到的感知文字，不另外调用 perceive（避免改动世界状态）
    if (!lastPercept) return;
    const facts = ['时间', '眼前', '记得的地点'].filter(k => sec[k]).map(k => `【${k}】${sec[k]}`).join('\n').slice(0, 1500);
    const res = await G.WeatherMonitor.request(config, () => call([{ role: 'system', content: '你是荒岛 Olorua 的“岛屿”。下面是规则算出的岛上此刻的环境描述。用两三句平实的中文描述最近岛上的变化（天色、天气、潮水、植物和水源等），只能依据给出的描述，不要编造数字或描述里没有的东西，也不要替求生者做决定。只输出这两三句话。' }, { role: 'user', content: facts }], { maxTokens: 300, json: false }));
    meter(res, config && config.model);
    if (res.reasoning) addThink('island', res.reasoning);
    const text = P.stripThinking(res.text).trim().slice(0, 300);
    if (text) { addTalk({ from: 'island', to: '', text }); push('island', '〔岛上〕' + text); }
  }

  /* ---------- v8.0.0：生存曲线 ---------- */
  function sampleCurve() {
    if (!world || !G.SimBody) return;
    const b = world.survivors[0].body, h = world.island.hour, ended = !b.alive || world.finished;
    const last = st.curve[st.curve.length - 1];
    if (last && last.life === st.life && !ended && h - last.h < 0.99) return;   // 每小时取一个点，死亡/结束必记
    if (last && last.life === st.life && Math.abs(h - last.h) < 1e-6 && last.alive === b.alive) return;
    st.curve.push({ life: st.life, h, thirst: G.SimBody.thirst(b), hunger: G.SimBody.hunger(b), cap: Math.round(100 * G.SimBody.capacity(b)), alive: b.alive });
    if (st.curve.length > 10000) st.curve.splice(0, st.curve.length - 10000);
    scheduleCurveDraw();
  }
  const SERIES = [['thirst', '口渴', '--c-thirst', '#338ced'], ['hunger', '饥饿', '--c-hunger', '#e76624'], ['cap', '行动能力', '--c-cap', '#00a888']];
  let curvePts = [], curveRaf = 0;
  function drawCurve() {
    const cv = $('curve'); if (!cv) return;
    const dpr = G.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (!pw || !ph) return;
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const life = st ? st.life : 1, pts = st ? st.curve.filter(p => p.life === life) : [];
    curvePts = pts;
    const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue('--mute').trim() || '#999', line = css.getPropertyValue('--line').trim() || '#444';
    const L = 40, R = 12, T = 12, B = 26, x0 = pts.length ? pts[0].h : 0, x1 = Math.max(x0 + 6, pts.length ? pts[pts.length - 1].h : 6);
    const X = h => L + (W - L - R) * (h - x0) / (x1 - x0), Y = v => T + (H - T - B) * (1 - v / 100);
    g.font = '12px sans-serif'; g.fillStyle = ink; g.strokeStyle = line; g.lineWidth = 1;
    for (const v of [0, 50, 100]) { const yy = Math.round(Y(v)) + 0.5; g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke(); g.fillText(String(v), 8, Y(v) + 4); }
    const span = x1 - x0, stepH = span > 120 ? 24 : span > 48 ? 12 : 6;
    for (let h = Math.ceil(x0 / stepH) * stepH; h <= x1; h += stepH) g.fillText(`${Math.round(h - x0)}h`, X(h) - 8, H - 8);
    if (!pts.length) {
      cv._map = null;
      const tip = $('curveTip'); if (tip) tip.style.display = 'none';
      g.fillText('开始模拟后，这里每过 1 小时画一个点', L + 10, T + 20);
      return;
    }
    const maxDraw = Math.max(200, Math.round(W * 2));
    const drawPts = pts.length <= maxDraw ? pts : (() => {
      const out = [], stride = Math.ceil(pts.length / maxDraw);
      for (let i = 0; i < pts.length; i += stride) out.push(pts[i]);
      if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
      return out;
    })();
    g.lineWidth = 2; g.lineJoin = 'round';
    for (const [k, , cssVar, fallback] of SERIES) {
      g.strokeStyle = css.getPropertyValue(cssVar).trim() || fallback;
      g.beginPath();
      drawPts.forEach((p, i) => i ? g.lineTo(X(p.h), Y(p[k])) : g.moveTo(X(p.h), Y(p[k])));
      g.stroke();
    }
    cv._map = { X, x0, x1, L, R, W };
  }
  function scheduleCurveDraw() {
    if (curveRaf) return;
    curveRaf = requestAnimationFrame(() => { curveRaf = 0; drawCurve(); });
  }
  function curveHover(e) {
    const cv = $('curve'), tip = $('curveTip'); if (!cv || !tip) return;
    const m = cv._map; if (!m || !curvePts.length || m.W - m.L - m.R <= 0) { tip.style.display = 'none'; return; }
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, h = m.x0 + (x - m.L) / (m.W - m.L - m.R) * (m.x1 - m.x0);
    let best = curvePts[0]; for (const p of curvePts) if (Math.abs(p.h - h) < Math.abs(best.h - h)) best = p;
    tip.textContent = ''; tip.style.display = 'block';
    tip.append(`${timeLabel(best.h)}（第 ${Math.round(best.h - m.x0)} 小时）`);
    for (const [k, n] of SERIES) { tip.append(document.createElement('br'), `${n}：${best[k]}`); }
    const tw = tip.offsetWidth || 160;
    tip.style.left = Math.max(4, Math.min(m.X(best.h) + 10, r.width - tw - 4)) + 'px'; tip.style.top = '8px';
  }
  function paintLives() {
    const el = $('lifeTable'); if (!el) return;
    const list = st && Array.isArray(st.results) ? st.results : [];
    if (!list.length) { el.textContent = ''; return; }
    const avg = list.length >= 2 ? list.reduce((a, r) => a + (Number(r.hours) || 0), 0) / list.length : null;
    const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    el.innerHTML = `<table class="agg"><thead><tr><th>命数</th><th>结局</th><th>存活时长</th><th>死因 / 备注</th></tr></thead><tbody>` +
      list.map(r => `<tr><td>第 ${esc(r.life)} 条</td><td>${r.alive ? '期满存活' : '死亡'}</td><td>${esc(fmtHours(r.hours))}</td><td>${r.alive ? '观察期满' : esc(r.cause || '未知')}</td></tr>`).join('') +
      (avg != null ? `<tr><td colspan="2"><b>平均（${list.length} 条）</b></td><td colspan="2"><b>${esc(fmtHours(avg))}</b></td></tr>` : '') +
      `</tbody></table>`;
  }
  let saveWarned = false, saveWarnMsg = '', saving = null, saveQueued = false, saveWithWorldQueued = false;
  async function persist(withWorld = true) {
    if (saving) { saveQueued = true; saveWithWorldQueued = saveWithWorldQueued || withWorld; return saving; }
    lastSave = Date.now();
    saving = (async () => {
      try {
        const snap = typeof structuredClone === 'function' ? structuredClone(st) : JSON.parse(JSON.stringify(st));
        const pairs = [['state', snap]];
        if (withWorld) pairs.push(['world', world ? E.serialize(world) : undefined]);
        await db.setMany(pairs);
        if (saveWarned) { saveWarned = false; saveWarnMsg = ''; const el = $('stStatus'); if (el) el.textContent = ''; }
      } catch (e) {
        if (!saveWarned) {
          saveWarned = true;
          saveWarnMsg = '⚠ 自动保存失败（' + ((e && e.message) || '浏览器存储不可用或已满') + '）。请先导出日志；现在刷新页面可能丢失进度。';
          const el = $('stStatus'); if (el) el.textContent = saveWarnMsg;
        }
      }
    })();
    try { await saving; } finally {
      saving = null;
      if (saveQueued) {
        const nextWithWorld = saveWithWorldQueued;
        saveQueued = false; saveWithWorldQueued = false;
        return persist(nextWithWorld);
      }
    }
  }

  /* ---------- 文字整理 ---------- */
  const timeLabel = h => { const x = V.hourLabel(h).split(' '); return `${x[0]} ${E.clockWords(h)} ${x[1]}`; };
  const dayOf = h => E.dayIndex(h) - E.dayIndex(0) + 1;
  function sections(text) {
    const out = {};
    let key = null;
    for (const line of String(text || '').split('\n')) {
      const m = line.match(/^【(.+?)】(.*)$/);
      if (m) { key = m[1]; out[key] = m[2]; } else if (key) out[key] += (out[key] ? '\n' : '') + line;
    }
    return out;
  }
  /* “渴得厉害，头晕、嘴唇干裂；很疲惫。” → “渴得厉害、很疲惫” */
  function bodyShort(t) {
    t = String(t || '').trim().replace(/。$/, '');
    if (!t || /尚可/.test(t)) return '身体尚可';
    return t.split('；').map(x => x.split(/[，：]/)[0]).join('、');
  }
  /* 从【眼前】里挑出天色和跟生存有关的几句（资源、水），其余地形细节略去。 */
  function seeText(t) {
    const lines = String(t || '').split('\n').map(x => x.trim()).filter(Boolean);
    if (!lines.length) return '';
    const tidy = x => x.replace(/([^。！？])$/, '$1。');
    const sky = tidy(lines[0]);
    const useful = lines.slice(1).filter(x => /椰|枯枝|倒木|枯木|纤维|露兜|块茎|野果|热带果|藤蔓|树胶|树脂|海草|大贝壳|黏土|鱼|贝|蟹|蜗牛|白蚁|幼虫|石龙子|鸟蛋|山羊|咩|岩池|积水|集雨|渗水|石块|淡水|火堆|火塘|棚|陷阱|鱼笼/.test(x) && !/不能分辨|没有配置|不能凭|暂未看到|只有零散/.test(x)).slice(0, 2).map(tidy);
    return [sky, ...useful].join('');
  }
  const placeName = p => String(p || '').replace(/^地点\d+：/, '').replace(/（[^）]*）/g, '');
  function actionPhrase(a) {
    if (!a) return '愣了一会儿';
    switch (a.type) {
      case 'move': return `往${String(a.direction || '前').replace(/方$/, '')}走${a.distance_m ? '约' + Math.round(a.distance_m) + '米' : ''}`;
      case 'goto': return `去${placeName(a.place) || '记得的地方'}`;
      case 'approach': return `走向${a.person || '那个人'}`;
      case 'forage': return `动手采${a.target || '东西'}`;
      case 'drink': return `去${a.source || '水边'}喝水`;
      case 'eat': return `吃${a.item || '东西'}`;
      case 'build_collector': return '动手搭集雨器';
      case 'rest': return `坐下歇${a.hours || 1}小时`;
      case 'sleep': return `躺下睡${a.hours || 2}小时`;
      case 'say': return `开口说：“${a.text || ''}”`;
      case 'give': return `把${a.item || '东西'}递给${a.person || '别人'}`;
      case 'wait': return '原地待着';
      case 'distill': return '在海边生火蒸馏海水';
      case 'improvise': return `试着${String(a.intent || '想个新办法').replace(/[。.！!；;，,\s]+$/, '')}`;
      default: return '不知道该做什么，愣在原地';
    }
  }
  function fmtHours(h) { const d = Math.floor(h / 24), r = Math.round(h - d * 24); return d ? `${d}天${r ? r + '小时' : ''}` : `${r}小时`; }

  /* ---------- 叙事条目 ---------- */
  function push(k, t) { st.entries.push({ k, t, life: st.life }); paint(st.entries.length - 1); return st.entries.length - 1; }
  function edit(i, t) { st.entries[i].t = t; paint(i); }

  /* 把世界里新增的决定和结果转成文字。每一步之后调用：先处理新的决定，再处理新的结果（与引擎写入顺序一致）。 */
  function proseMode() { return !!(st && st.cfg && st.cfg.logMode === 'prose'); }
  const cleanEnd = s => String(s || '').replace(/[。.！!；;，,\s]+$/g, '').trim();
  const normProse = s => String(s || '').replace(/\s*\n+\s*/g, '，').trim();
  const isEmptyHint = s => !s || /^[（(]?(无|空|没有|暂无)[）)]?$/.test(String(s).trim());
  const pick = (arr, n) => arr[Math.abs(n || 0) % arr.length];
  function literaryTime(h) {
    const raw = V.hourLabel(h);
    const m = raw.match(/(\d{1,2}):(\d{2})/);
    const cw = E.clockWords(h);
    if (!m) return cw;
    const hh = +m[1], mm = +m[2];
    const h12 = hh === 0 ? 12 : (hh > 12 ? hh - 12 : hh);
    const minStr = mm === 0 ? '整' : mm === 15 ? '一刻' : mm === 30 ? '半' : mm === 45 ? '三刻' : `${mm}分`;
    return `${cw}${h12}点${minStr}`;
  }
  function weatherAtmosphere(h, s, n) {
    const w = (world && G.IslandModel && G.IslandModel.weather)
      ? G.IslandModel.weather(h, world.seed, s && s.pos)
      : null;
    if (!w) return '';
    if (w.rain > 2) return pick(['雨势陡然沉了下来，雨水连成一片白茫茫的帘子', '大雨砸在枝叶和沙地上，空气里满是湿冷的腥气', '雨点急促地敲打着四周，视线所及一片朦胧'], n);
    if (w.rain > 0) return pick(['细雨斜斜飘下来，叶尖不住地滴着水', '一阵薄雨润湿了四周，海风里带着微凉的潮意', '雨丝断断续续地落着，地面很快泛起深色的湿痕'], n + 1);
    if (!w.daylight) return pick(['夜色厚得化不开，只有远处的潮声一遍遍漫上来', '暗影笼着整座小岛，风穿过枝叶发出低低的呜咽', '天已经彻底黑了，四周静得只剩海浪翻涌的声响'], n + 2);
    if (w.wind >= 6) return pick(['海风卷着咸味横扫过来，树冠被吹得沙沙作响', '风势不小，枝叶在头顶一阵阵起伏翻滚'], n);
    if (w.temperature >= 30) return pick(['日头毒辣地悬在空中，热浪隔着海风缓缓蒸腾', '阳光灼热而明亮，空气里浮动着晒干草木的气息'], n + 1);
    return pick(['海风不疾不徐地拂过，天光显得柔和而开阔', '光线洒在林间与礁岸上，岛上暂时显得安宁'], n + 2);
  }
  function bodyFeel(rawBody, n) {
    const b = String(rawBody || '').trim();
    if (!b || /尚可|还算正常|没什么异常/.test(b)) return '';
    if (/渴得厉害|严重脱水|极渴/.test(b)) return pick(['喉咙干得像冒了烟，每咽一下都泛着苦涩', '唇皮已经干裂发紧，整个人像是被榨干了水分'], n);
    if (/口渴|有些渴|发渴/.test(b)) return pick(['口中渐渐发干，渴意悄悄爬了上来', '唇边有些发涩，身体正催着他去找点水'], n + 1);
    if (/饥饿|饿得|很饿/.test(b)) return pick(['胃里空得发慌，隐隐拧着一阵酸乏', '饿意缠在心口，连带着脚步也沉了几分'], n);
    if (/困|疲惫|累|力竭/.test(b)) return pick(['眼皮沉得直往下坠，四肢仿佛灌了铅', '倦意漫了上来，呼吸也跟着慢了半拍'], n + 1);
    if (/发冷|很冷|寒/.test(b)) return pick(['凉意顺着衣缝钻进骨头，让人忍不住微微打颤', '湿冷的风一吹，肩背顿时一阵发紧'], n);
    if (/闷热|很热|灼/.test(b)) return pick(['闷热裹在周身，额角的汗刚渗出又被风吹黏', '燥热压在胸口，连站着不动也觉得消耗'], n + 1);
    const short = cleanEnd(bodyShort(b));
    return short ? `浑身透着一股${short}的滋味` : '';
  }
  function proseStep(d, sec, see, foot, inv, s) {
    const n = d.n || 0;
    const when = literaryTime(d.hour);
    const atmo = weatherAtmosphere(d.hour, s, n);
    const feel = bodyFeel(sec['身体'], n);
    const isFb = /^fallback/.test(d.source || '');

    // 环境、人物、声响与随身物
    const sceneBits = [];
    if (see && see !== st.last.see) sceneBits.push(cleanEnd(see));
    const fClean = cleanEnd(normProse(foot));
    if (!isEmptyHint(fClean) && foot !== st.last.foot) sceneBits.push(pick([`低头看去，脚边${fClean}`, `近旁散落着${fClean}`], n));
    else if (isEmptyHint(fClean) && st.last.foot) sceneBits.push('脚边眼下空落落的，没什么能直接上手的东西');
    const peer = cleanEnd(normProse(sec['看到的人']));
    if (!isEmptyHint(peer) && !/没有看到别人/.test(peer)) sceneBits.push(`视线掠过不远处，${peer}`);
    const heard = cleanEnd(normProse(sec['听到']));
    if (!isEmptyHint(heard)) sceneBits.push(`风里隐约送来${heard}`);
    const invClean = cleanEnd(normProse(inv));
    if (!isEmptyHint(invClean) && inv !== st.last.inv) sceneBits.push(pick([`他摸了摸随身的东西——${invClean}`, `身上还带着${invClean}`], n));

    // 心理与打算
    const mindBits = [];
    if (isFb) mindBits.push('思绪乱成一团，像浸了水的木头理不清头绪，只能凭着本能挪动');
    else if (d.thought) {
      const th = cleanEnd(d.thought).replace(/^["“]|["”]$/g, '');
      mindBits.push(pick([`他在心里暗自琢磨：“${th}。”`, `一个念头掠过心头——${th}`, `他低头沉吟片刻，觉得${th}`], n));
    }
    if (d.note) mindBits.push(pick([`他把这事悄悄记进心里：${cleanEnd(d.note)}`, `记忆里又多了一笔：${cleanEnd(d.note)}`], n + 1));
    if (d.plan) mindBits.push(pick([`往后的盘算也换了模样：${cleanEnd(d.plan)}`, `他重新定下了主意——${cleanEnd(d.plan)}`], n));
    if (d.intent && d.action && d.action.type !== 'improvise') mindBits.push(`他心里打定的主意是：${cleanEnd(d.intent)}`);

    // 行动收尾
    const rawAct = actionPhrase(d.action).replace(/^试着(我想|我要|试着)/, '试着');
    const actBody = /[。！？]”$/.test(rawAct) ? rawAct : cleanEnd(rawAct) + '。';
    const actConn = isFb ? '索性先' : pick(['定下心神后，他', '念头落定，他', '片刻之后，他', '于是他不再迟疑，转身', '他吸了口气，'], n);

    const out = [];
    // 轮换开头节奏，避免每段千篇一律
    const openStyle = n % 3;
    if (openStyle === 0) {
      const head = [when, atmo].filter(Boolean).join('，');
      out.push(head + '。');
      if (feel) out.push(feel + '。');
    } else if (openStyle === 1 && feel) {
      out.push(`${feel}。此时已是${when}${atmo ? '，' + atmo : ''}。`);
    } else {
      out.push(`${when}${atmo ? '，' + atmo : ''}。`);
      if (feel) out.push(feel + '。');
    }
    if (sceneBits.length) out.push(sceneBits.join('；') + '。');
    if (mindBits.length) out.push(mindBits.join('。').replace(/。+/g, '。').replace(/。”。/g, '。”') + (mindBits[mindBits.length - 1].endsWith('。”') ? '' : '。'));
    out.push(`${actConn}${actBody}`);
    return out.join('');
  }
  function digest() {
    if (!world) return;
    const s = world.survivors[0];
    const prose = proseMode();
    while (st.cur.d < world.decisions.length) {
      const d = world.decisions[st.cur.d++];
      if (d.sid !== s.id) continue;
      const day = dayOf(d.hour);
      if (day !== st.day) { st.day = day; push('day', prose ? `第 ${day} 天` : `—— 第 ${day} 天 ——`); }
      const sec = sections(percepts.get(d.n) || '');
      percepts.delete(d.n);
      const see = seeText(sec['眼前']);
      const foot = [sec['脚边可动手'], sec['地表散料']].filter(Boolean).map(x => x.trim()).join('；');
      const inv = (sec['随身物品'] || '').trim();
      if (prose) {
        const text = proseStep(d, sec, see, foot, inv, s);
        const fClean = cleanEnd(normProse(foot));
        st.last.see = see || st.last.see;
        st.last.foot = isEmptyHint(fClean) ? '' : foot;
        st.last.inv = inv;
        st.open = push('prose', text);
        Object.assign(st.entries[st.open], { sid: s.id, step: d.n + 1, life: st.life });
        continue;
      }
      const lines = [`${timeLabel(d.hour)}　｜　${bodyShort(sec['身体'])}`];
      if (see && see !== st.last.see) lines.push('看见：' + see);
      st.last.see = see || st.last.see;
      if (foot && foot !== st.last.foot) lines.push('脚边：' + foot);
      if (!foot && st.last.foot) lines.push('脚边：当前没有确认可操作的目标。');
      st.last.foot = foot;
      if (sec['看到的人'] && !/没有看到别人/.test(sec['看到的人'])) lines.push('看到有人：' + sec['看到的人']);
      if (sec['听到']) lines.push('听到：' + sec['听到']);
      if (inv && inv !== st.last.inv) lines.push('身上带着：' + inv);
      st.last.inv = inv;
      if (/^fallback/.test(d.source || '')) lines.push('心想：（脑子发懵，理不出头绪，只凭本能行事。）');
      else if (d.thought) lines.push('心想：' + d.thought);
      if (d.note) lines.push('记在心里：' + d.note);
      if (d.plan) lines.push('定下计划：' + d.plan);
      if (d.intent && d.action && d.action.type !== 'improvise') lines.push(`说要：${d.intent}`);
      lines.push('于是' + actionPhrase(d.action) + '。');
      st.open = push('step', lines.join('\n'));
      Object.assign(st.entries[st.open], { sid: s.id, step: d.n + 1, life: st.life });
    }
    // 同步当前命的 life 条目 environment，避免 policies.js 追加 +referee-v3/+free-v1/+create-v1 后 tags 落后
    if (world.rules_tag) {
      for (let k = st.entries.length - 1; k >= 0; k--) {
        if (st.entries[k] && st.entries[k].k === 'life') {
          const base = G.IslandModel.weather(world.island.hour, world.seed).weatherBase;
          st.entries[k].environment = `${world.rules_tag} · 种子 ${world.seed} · 天气底板 ${base ? base.id + ' · 起始行 ' + base.startIndex + ' · 数据指纹 ' + world.weather_source : '旧日历'}`;
          break;
        }
      }
    }
    while (st.cur.l < world.log.length) {
      const e = world.log[st.cur.l++];
      if (e.sid !== s.id) continue;
      const m = e.text.match(/死亡（(.+)）/);
      if (m) {
        const lived = s.body.death_hour != null ? s.body.death_hour : e.hour;
        push('death', prose ? `潮声与海风依旧，可到了${literaryTime(e.hour)}，${NAME}终究合上了眼——${m[1]}。这一段孤岛岁月，就停在了 ${fmtHours(lived)}。` : `✝ ${timeLabel(e.hour)}，${NAME}死了。死因：${m[1]}。\n这条命活了 ${fmtHours(lived)}。`);
        st.open = -1;
        continue;
      }
      const f = e.text.match(/^(.+?)失败：(.+)$/);
      if (prose) {
        const rn = st.cur.l;
        const resText = f
          ? (/体力不支/.test(f[1]) ? `可一阵沉沉的黑意突然涌上来，身子终究撑不住，软软倒了下去——${cleanEnd(f[2])}。` : pick([`可惜这一回没能如愿，${cleanEnd(f[2])}。`, `忙到半途却卡住了——${cleanEnd(f[2])}。`, `到底还是差了点气候：${cleanEnd(f[2])}。`], rn))
          : pick([`不多时，${cleanEnd(e.text)}。`, `一番折腾下来，${cleanEnd(e.text)}。`, `${cleanEnd(e.text)}。`], rn);
        if (st.open >= 0) edit(st.open, st.entries[st.open].t + resText);
        else push('prose', resText);
        continue;
      }
      const t = '　→ ' + (f ? (/体力不支/.test(f[1]) ? '体力不支，倒下了：' : '没成：') + f[2] : e.text);
      if (st.open >= 0) { edit(st.open, st.entries[st.open].t + '\n' + t); }
      else push('step', t.trim());
    }
  }

  // 仅保存研究者地图所需的足迹与见闻，不传入角色的感知或提示词。
  // 仅存入研究者视图，不能塞入角色感知或记忆。
  function displayWeather(text) {
    $('weatherPanel').hidden = !text;
    $('weatherReadout').textContent = text || '';
  }
  function showMap(data) { L.showMap(data); displayWeather(data && st?.weatherView); }
  function recordMap() {
    const w = G.IslandModel && G.IslandModel.weather ? G.IslandModel.weather(world.island.hour, world.seed, world.survivors[0].pos) : null;
    if (w && w.boundaryInput) {
      const a = w.boundaryInput, localDate = w.date ? w.date.toISOString().slice(0, 16).replace('T', ' ') : '';
      st.weatherView = [
        localDate + ' 起的 15 分钟 · 岛上时间' + (w.localWind && w.localWind.cell_id ? ' · ' + w.localWind.cell_id : ''),
        '区域边界　' + a.air_temp_C + ' ℃　湿度 ' + a.rh_pct + '%　10 米风 ' + a.wind10_ms + ' m/s　周边有雨 ' + a.regional_wet_count + '/25 格',
        '人物位置　' + w.temperature + ' ℃　湿度 ' + w.humidity + '%　2 米风 ' + w.wind2_ms + ' m/s　雨强 ' + (w.rain != null ? w.rain.toFixed(2) : '?') + ' mm/h',
        '日照与水面　开阔地短波 ' + (w.ghi_Wm2 != null ? w.ghi_Wm2.toFixed(1) : '?') + ' W/m²　水面蒸发潜力 ' + (w.open_water_mm_h != null ? w.open_water_mm_h.toFixed(3) : '?') + ' mm/h',
        '体感与海岸　UTCI ' + (w.thermal ? w.thermal.utci_C : '?') + ' ℃　潮位 ' + w.tide + ' m（' + (w.tideTrend || '') + '）　礁坪浪高 ' + (w.reef ? w.reef.reef_wave_m : '?') + ' m'
      ].join('\n');
    } else if (w) {
      st.weatherView = '气温 ' + (w.temperature ?? '?') + ' ℃　雨强 ' + (w.rain != null ? w.rain.toFixed(2) : '?') + ' mm/h　潮位 ' + (w.tide ?? '?') + ' m';
    }
    displayWeather(st.weatherView);
    L.recordMap(st, world, `第 ${st.life} 次 · ${timeLabel(world.island.hour)}`);
  }

  /* ---------- 开局前：先读性格特长、写角色设定，再读规则（规则栏上方显示读入进度） ---------- */
  const SR = () => G.StoryRules;
  function paintRead() {
    const R = SR(); if (!R) return;
    const list = R.list(), h = R.hash(R.promptText(list)), rd = st && st.read;
    if (!rd || !rd.hash) { R.setProgress(0, 0, list.length ? '开始模拟时先读入' : ''); return; }
    const changed = rd.hash !== h;
    if (changed && rd.done < rd.total) R.setProgress(rd.done, rd.total, '规则有改动，下一条命开始前重新读入');
    else if (rd.done < rd.total) R.setProgress(rd.done, rd.total, running ? '正在读……' : '已暂停，点“继续”接着读');
    else R.setProgress(rd.total, rd.total, rd.total ? (changed ? '规则有改动，下一条命开始前重新读入' : (rd.at || '')) : (changed ? '新加了规则，下一条命开始前读入' : ''));
  }
  function characterText(audit) {
    const r = audit.result;
    const head = {approved:'可采用',revise:'需要修改',rejected:'退回'}[r.decision];
    const lines = [head, r.explanation];
    if (r.decision === 'approved') lines.push('实际会怎样',...r.impacts.map(x=>'• '+x),'身体拟值属于模拟设定。确认后用于新生命。');
    return lines.join('\n\n');
  }
  function showCharacterReview() {
    const audit = st?.characterAudit;
    $('characterReview').hidden = !audit;
    if (!audit) return;
    const r = audit.result;
    const adopted = audit.accepted && r.decision === 'approved';
    const result = $('characterResult');
    const heading = adopted ? '已采用' : {approved:'等待确认',revise:'需要修改',rejected:'退回'}[r.decision];
    $('characterTitle').textContent = '角色设定审核 · ' + heading;
    if (result._audit !== audit) {
      result._audit = audit;
      $('characterDetails').open = false;
      result.replaceChildren();
      const line = (tag, text, parent = result) => {
        const node = document.createElement(tag);
        node.textContent = text;
        parent.append(node);
        return node;
      };
      line('p', r.explanation);
      if (r.decision === 'approved') {
        line('strong', '实际影响');
        const list = line('ul', '');
        for (const impact of r.impacts) line('li', impact, list);
      }
    }
    $('characterDetails').hidden = audit.result.decision !== 'approved';
    $('characterParameters').textContent = audit.result.decision === 'approved' ? G.SimCharacter.describe(audit.result.body)+'\n\n'+audit.result.role : '';
    $('characterAccept').hidden = audit.accepted || audit.result.decision !== 'approved';
    $('characterEdit').hidden = !!world || running || !!st.finished || adopted;
  }
  $('characterAccept').onclick = async () => {
    if (running || world || !st?.characterAudit || st.characterAudit.result.decision !== 'approved') return;
    if (st.characterAudit.request !== st.cfg.persona) return;
    editingCharacter = false;
    st.characterAudit.accepted = true;
    await persist(false);
    showCharacterReview();
    loop();
  };
  $('characterEdit').onclick = async () => {
    if (running || world || !st || st.finished) return;
    editingCharacter = true;
    $('stPersona').disabled = false;
    $('stPersona').focus();
    ui();
    setStatus('修改角色设定后点“继续”，AI 将重新审核。');
  };
  let personaSaveTimer = 0;
  function onPersonaEdit(immediate) {
    if (!st || world || running || st.finished) return;
    const next = $('stPersona').value.trim();
    if (next === (st.cfg.persona || '')) {
      if (immediate) persist(false);
      return;
    }
    st.cfg.persona = next;
    st.characterAudit = null;
    st.role = st.roleFor = '';
    showCharacterReview();
    ui();
    clearTimeout(personaSaveTimer);
    if (immediate) persist(false);
    else personaSaveTimer = setTimeout(() => persist(false), 300);
  }
  $('stPersona').addEventListener('input', () => onPersonaEdit(false));
  $('stPersona').addEventListener('change', () => onPersonaEdit(true));
  async function prepare(call) {
    const persona = st.cfg.persona || '';
    {
      const audit = st.characterAudit;
      if (!audit || audit.request !== persona || audit.version !== 2) {
        setStatus('AI 正在审核角色设定及其实际影响……');
        let r = await call([{role:'system',content:G.SimCharacter.prompt()},
          {role:'user',content:persona || '未填写额外设定，请审核网站默认普通人。'}], {json:true,maxTokens:4096});
        meter(r);
        let parsed, result, lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            parsed = P.parseJSONObject(r.text);
            result = G.SimCharacter.validate(parsed);
            if (!persona && result.decision==='approved' && Object.entries(G.SimCharacter.fields).some(([k,f])=>result.body[k]!==f.default)) throw Error('默认角色的审核改变了身体初值，请重试');
            lastErr = null;
            break;
          } catch (e) {
            lastErr = e;
            if (pauseReq) return false;
            if (attempt === 0) {
              const again = await call([{role:'system',content:G.SimCharacter.prompt()},
                {role:'user',content:(persona || '未填写额外设定，请审核网站默认普通人。') + '\n请重新核对参数范围和格式。默认普通人必须使用全部默认值。只返回一个 JSON 对象。'}], {json:true,maxTokens:4096});
              meter(again);
              r = again;
            }
          }
        }
        if (lastErr) throw lastErr;
        editingCharacter = false;
        st.characterAudit = {version:2,request:persona,result,accepted:false};
        showCharacterReview();
        $('characterTitle').focus();
        push('setup','◆ 角色设定审核\n'+characterText(st.characterAudit));
        await persist(false);
        setStatus(result.decision === 'approved' ? '审核完成，请查看实际影响并确认采用。' : '设定需要修改，请查看审核原因。');
        return false;
      }
      if (!audit.accepted) { showCharacterReview(); return false; }
      st.role = audit.result.role;
      st.roleFor = persona;
    }
    const R = SR(), list = R ? R.list() : [], h = R ? R.hash(R.promptText(list)) : '';
    if (st.read.hash !== h) st.read = { hash: h, done: 0, total: list.length, rules: list.slice() };
    const rd = st.read;
    while (rd.done < rd.total) {
      paintRead();
      if (pauseReq) return false;
      let b = rd.done, chars = 0;
      while (b < rd.total && (b === rd.done || (b - rd.done < 5 && chars + rd.rules[b].length < 1500))) chars += rd.rules[b++].length;
      setStatus(`${NAME}在读规则（第 ${rd.done + 1}–${b} 条，共 ${rd.total} 条）……`);
      const part = rd.rules.slice(rd.done, b).map((t, k) => `${rd.done + k + 1}. ${t}`).join('\n');
      const r = await call([{ role: 'system', content: `你是荒岛上的求生者“${NAME}”。${st.role ? '你的角色设定：' + st.role : ''}实验开始前，研究者给你一些规则，序号小的优先。认真读，读完后每条用一句话说出你的理解，每条一行，以“第N条：”开头。只输出这几行。` }, { role: 'user', content: `第 ${rd.done + 1}–${b} 条（共 ${rd.total} 条）：\n${part}` }], { maxTokens: 700, json: false });
      meter(r); if (r.reasoning) addThink('survivor', r.reasoning);
      const summary = P.stripThinking(r.text).trim();
      const lines = summary.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
      if (lines.length !== b - rd.done || lines.some((line, i) => {
        const match = line.match(/^第\s*(\d+)\s*条\s*[：:]\s*(\S.*)$/);
        return !match || Number(match[1]) !== rd.done + i + 1;
      })) throw Error('规则复述不完整或序号不符，本批未计入进度');
      addTalk({ from: 'survivor', to: '研究者', text: `读完规则第 ${rd.done + 1}–${b} 条：` + summary });
      rd.done = b;
      if (rd.done === rd.total) { rd.at = `第 ${st.life} 条命开始前读完`; push('setup', `◆ 读入规则 ${rd.total} 条（100%）`); }
      paintRead(); await persist(false);
    }
    if (R && R.hash(R.promptText(R.list())) !== h) throw Error('读入期间规则已修改，请重新读入');
    st.rulesSnap = rd.rules.slice(); paintRead();
    return true;
  }

  function startLife() {
    const cfg = st.cfg, seed = L.seedFor(cfg, st.life);
    if (!st.characterAudit?.accepted || st.characterAudit.version!==2 || st.characterAudit.request!==cfg.persona || st.characterAudit.result.decision!=='approved') throw Error('请先完成角色审核并确认采用');
    editingCharacter = false;
    st.map = null;
    const solo = cfg.scenario === 'last-human-v1';
    world = L.newWorld({ arm: solo ? 'control' : 'reflect', life: st.life, seed }, cfg, st.lib);
    if (solo) {
      world.config.scenario = cfg.scenario;
      G.IslandModel.spreadMaterials(world.island);
      world.rules_tag = world.rules_version + '+' + cfg.scenario + '+ground-v1';
    }
    st.cur = { d: 0, l: 0 }; st.last = {}; st.day = 0; st.open = -1; st.islandAt = -1; lastPercept = '';
    const lessons = L.libraryText(st.lib);
    let t = `════════　第 ${st.life} 条命　════════\n`;
    if (solo) t += `${NAME}被海浪推上陌生的海岸，身无长物。他知道自己是世上最后一个人，必须靠岛上的资源长期生活。`;
    else if (st.life === 1) t += `${NAME}被海浪推上一座陌生的小岛。四下无人，身上什么也没有。`;
    else t += `${NAME}又一次在海岸上睁开眼。${cfg.seedMode === 'vary' ? '这一回，岛上的东西分布得不太一样。' : '还是那片海滩。'}` + (lessons ? `\n上一条命留下的教训，还记在心里：\n${lessons}` : '\n上一条命什么也没留下。');
    // mind-v1：角色设定、规则、研究者审过的反思记忆，交给求生者（空的不带，提示词与以前一样）
    const sv = world.survivors[0], R = SR();
    if (st.characterAudit?.accepted && st.characterAudit.request === cfg.persona) {
      const review = G.SimCharacter.validate(st.characterAudit.result);
      if (!sv.body.characterApplied) G.SimBody.applyCharacter(sv.body,review);
      sv.characterProfile = JSON.parse(JSON.stringify(review));
      if (!/\+character-v2(?:\+|$)/.test(world.rules_tag || '')) world.rules_tag += '+character-v2';
    }
    sv.role = st.role && st.roleFor === cfg.persona ? st.role : '';
    sv.rules = R && st.rulesSnap.length ? R.promptText(st.rulesSnap) : '';
    sv.recall = solo && R ? R.recallText() : '';
    sv.novelThought = cfg.logMode === 'prose';
    if (sv.role || sv.rules || sv.recall) world.rules_tag = (world.rules_tag || world.rules_version) + '+mind-v1';
    const carry = [sv.role ? '角色设定' : (cfg.persona ? '性格特长' : ''), sv.rules ? `规则 ${st.rulesSnap.length} 条` : '', sv.recall ? `记忆 ${R.recall().length} 段` : ''].filter(Boolean);
    if (carry.length) t += `\n（带着：${carry.join('、')}）`;
    recordMap();
    const entry = push('life', t);
    st.startedLife = st.life;
    const base = G.IslandModel.weather(world.island.hour, world.seed).weatherBase;
    st.entries[entry].environment = `${world.rules_tag || world.rules_version} · 种子 ${world.seed} · 天气底板 ${base ? base.id + ' · 起始行 ' + base.startIndex + ' · 数据指纹 ' + world.weather_source : '旧日历'}`;
  }
  function endLife() {
    const s = world.survivors[0], sm = E.survivorSummary(world, s);
    if (s.body.alive) push('alive', `${timeLabel(world.island.hour)}，观察期满（${st.cfg.maxDays} 天），${NAME}还活着。`);
    st.results.push({ life: st.life, hours: sm.survived_hours, alive: sm.alive_at_end, cause: sm.death_cause });
    st.open = -1; paintLives();
  }
  async function reflect(call) {
    setStatus(`${NAME}在回想这一条命……`);
    const s = world.survivors[0];
    const r = await call(V.reflectionMessages(world, s), { maxTokens: 600, json: false });
    meter(r);
    const text = V.cleanLessons(P.stripThinking(r.text));
    const title = s.body.alive ? '◆ 回顾这一条命' : '◆ 死后的反思';
    if (!text) { push('reflect', title + '\n（想了很久，什么也没想明白。）'); return; }
    let lib = L.addLessons(st.lib, text, st.life, st.cfg);
    if (L.needsMerge(lib, st.cfg)) {
      try { const m = await call(L.mergeMessages(lib, st.cfg), { maxTokens: 700, json: false }); meter(m); lib = L.parseMerged(P.stripThinking(m.text), lib, st.cfg) || lib; } catch { }
    }
    st.lib = lib;
    push('reflect', `${title}\n${text}`);
  }
  /* 最后一个人类：死后（或观察期满）的反思，研究者可以改，再决定加不加进下一轮记忆。 */
  async function reflectSolo(call) {
    setStatus(`${NAME}在回想这一条命……`);
    const s = world.survivors[0];
    const r = await call(V.reflectionMessages(world, s), { maxTokens: 600, json: false });
    meter(r); if (r.reasoning) addThink('survivor', r.reasoning);
    const text = V.cleanLessons(P.stripThinking(r.text));
    const title = s.body.alive ? '◆ 回顾这一条命' : '◆ 死后的反思';
    const i = push('reflect', `${title}\n${text || '（想了很久，什么也没想明白。）'}`);
    Object.assign(st.entries[i], { life: st.life, title, draft: text, state: text ? 'pending' : 'none' });
    if (text && (st.cfg.review === false || st.cfg.autoLoop)) settleReflect(i, true);
    else paint(i);
  }
  function settleReflect(i, add) {
    const e = st.entries[i]; if (!e || e.state !== 'pending') return;
    const text = String(e.draft || '').trim();
    if (add && text) { SR().addRecall(text, `第 ${e.life} 条命`); e.state = 'added'; e.t = `${e.title}\n${text}\n（已加入下一轮记忆）`; }
    else { e.state = 'skipped'; e.t = `${e.title}\n${text}\n（没有加入记忆）`; }
    paint(i);
  }
  async function resolveReflect(i, add) {
    settleReflect(i, add);
    if (st.phase === 'review' && !running && !st.entries.some(e => e.state === 'pending' && e.life === st.life)) { advance(); await persist(); loop(); }
    else await persist(false);
  }
  function resetForNextAutoLife() {
    // 只清上一条命的过程日志、对话/思考、曲线和两侧监管记录；保留全部记忆（st.lib / StoryRules recall）、规则、角色审核、历史结果与累计花费。
    st.entries = [];
    st.talk = [];
    st.think = { survivor: [], judge: [], island: [] };
    st.curve = [];
    st.cur = { d: 0, l: 0 };
    st.last = {};
    st.day = 0;
    st.open = -1;
    st.lastPercept = '';
    st.islandAt = -1;
    st.map = null;
    st.startedLife = 0;
    nodes = [];
    percepts.clear();
    lastPercept = '';
    if (G.Monitor && typeof G.Monitor.clearAll === 'function') G.Monitor.clearAll();
    if (G.ResourceMonitor && typeof G.ResourceMonitor.clearAll === 'function') G.ResourceMonitor.clearAll();
    paintAll(); paintTalkAll(); drawCurve(); paintLives(); showMap(null);
  }
  function advance() {
    if (!st.cfg.autoLoop && st.life >= st.cfg.lives) finish();
    else { st.life++; st.phase = 'live'; world = null; st.curve = []; drawCurve(); }
  }
  function finish() {
    st.finished = true;
    const lines = st.results.map(r => `第 ${r.life} 条命：${r.alive ? `活满 ${fmtHours(r.hours)}` : `活了 ${fmtHours(r.hours)}，死于${r.cause}`}`);
    push('end', `════════　全部 ${st.cfg.lives} 条命结束　════════\n${lines.join('\n')}`);
  }

  /* ---------- 花费与余额（复用 cost-meter.js；DeepSeek 查余额，同济只记 tokens，本地 Ollama 免费） ---------- */
  const liveTok = { prompt: 0, completion: 0, calls: 0, lastP: 0, lastC: 0, timer: null, startedAt: 0 };
  function paintLiveTok(stateText) {
    const el = $('stLiveTokenBar'); if (!el) return;
    if (stateText) { el.textContent = stateText; return; }
    if (!liveTok.calls) { el.textContent = '待机 · 输入 0 / 输出 0 tokens'; return; }
    el.textContent = `最近完成（第 ${liveTok.calls} 次）· 本次 输入 ${liveTok.lastP.toLocaleString()} / 输出 ${liveTok.lastC.toLocaleString()} tok · 本页累计 输入 ${liveTok.prompt.toLocaleString()} / 输出 ${liveTok.completion.toLocaleString()} tok`;
  }
  function startLiveTimer(label) {
    stopLiveTimer();
    liveTok.startedAt = Date.now();
    const tick = () => {
      const s = Math.max(0, Math.floor((Date.now() - liveTok.startedAt) / 1000));
      const mm = String(Math.floor(s / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0');
      paintLiveTok(`${label} · 已等待 ${mm}:${ss} · 本页累计 输入 ${liveTok.prompt.toLocaleString()} / 输出 ${liveTok.completion.toLocaleString()} tok`);
    };
    tick();
    liveTok.timer = setInterval(tick, 1000);
  }
  function stopLiveTimer() { if (liveTok.timer) { clearInterval(liveTok.timer); liveTok.timer = null; } }
  function meter(r, modelName) {
    if (!r) return;
    const u = r.usage || {};
    const p = Number(u.prompt_tokens) || 0, c = Number(u.completion_tokens) || 0;
    const n = Number.isFinite(Number(u.calls)) && Number(u.calls) > 0 ? Number(u.calls) : (r.retried ? 2 : 1);
    liveTok.calls += n; liveTok.lastP = p; liveTok.lastC = c; liveTok.prompt += p; liveTok.completion += c;
    stopLiveTimer();
    paintLiveTok();
    const mdl = modelName || r.model || ($('modelName') && $('modelName').value.trim()) || '';
    if (G.CostMeter) G.CostMeter.addUsage(r.usage ? { ...r.usage, calls: n } : null, { local: !!r.local, model: mdl });
  }
  const balance = () => G.KeyBalance?.refresh();

  /* ---------- 运行 ---------- */
  async function loop(isRetry = false) {
    if (running || !st || st.finished || st.phase === 'review') return;
    if (!world && $('stPersona') && $('stPersona').value.trim() !== (st.cfg.persona || '')) {
      st.cfg.persona = $('stPersona').value.trim();
      st.characterAudit = null;
      st.role = st.roleFor = '';
    }
    const c = G.MultiUI && G.MultiUI.conn();
    if (!c) { setStatus(G.MultiUI && G.MultiUI.isLocal() ? '请先填模型名（如 qwen3-olorua）。' : '请先填好模型和 API Key。'); return; }
    if (c.local) c.maxTokens = 800;
    // v8.0.0：裁判、岛屿各自的连接；自由行动；沟通框与思考框
    const ic = agentConn('i'), islandOn = $('iOn').checked;
    if (islandOn && ic === undefined) { $('islandSettings').open = true; setStatus('岛屿的连接没填好（或勾选“和求生者用同一个连接”，或关掉岛屿 AI）。'); return; }
    c.scenario = st.cfg.scenario;
    const cm = st && st.cfg && typeof st.cfg.creativeMode === 'boolean' ? st.cfg.creativeMode : !!($('creativeMode') && $('creativeMode').checked);
    c.freeform = BARE_MODE ? true : cm;
    c.improvise = BARE_MODE ? true : cm;
    c.allowCreate = BARE_MODE ? false : cm;
    c.bareMode = BARE_MODE;
    c.onTalk = t => { addTalk(t); if (t.from === 'judge') addThink('judge', t.text); };   // 裁判不开思考时，框里放它的理由
    c.onThink = (role, text) => addThink(role, text);
    c.onCall = (sv, u) => {
      const n = Number.isFinite(Number(u && u.calls)) ? Math.max(0, Number(u.calls)) : 1;
      if (n > 0) {
        const p = Number(u && u.prompt_tokens) || 0, comp = Number(u && u.completion_tokens) || 0;
        liveTok.calls += n; liveTok.lastP = p; liveTok.lastC = comp; liveTok.prompt += p; liveTok.completion += comp;
      }
      stopLiveTimer();
      paintLiveTok();
      if (G.CostMeter && u && n > 0) G.CostMeter.addUsage(u, { local: !!(u.local ?? c.local), model: c.model });
    };
    const islandCall = islandOn ? P.makeCaller(ic ? ic : { ...c, thinking: c.thinking }) : null;
    const islandEvery = Math.max(1, +$('iEvery').value || 6);
    const llm = P.llmPolicy(c), call = P.makeCaller(c);
    running = true; pauseReq = false; ui();
    if (!isRetry && !c.local && G.CostMeter) G.CostMeter.startRun('本次故事');
    balance();
    let fbStreak = 0, fbPauseReason = '';
    const decide = async (s, p, ctx) => {
      percepts.set(s.decisions, p.text); lastPercept = p.text; st.lastPercept = String(p.text || '').slice(0, 1500);
      setStatus(`第 ${st.life} 条命 · ${timeLabel(world.island.hour)} · ${NAME}在想下一步……`);
      startLiveTimer(`${NAME}思考/调用中`);
      try {
        const res = await llm(s, p, ctx);
        const src = String((res && res.meta && res.meta.source) || '');
        if (/^fallback/.test(src)) {
          const err = String((res && res.meta && res.meta.error) || '').trim();
          if (/HTTP 401|HTTP 402|Key 无效|余额不足/i.test(err)) {
            pauseReq = true;
            fbPauseReason = `模型鉴权或余额异常（${err.slice(0, 80)}），已自动暂停以免用本地规则假跑。`;
          } else {
            fbStreak++;
            if (fbStreak >= 3) {
              pauseReq = true;
              fbPauseReason = `求生者连续 ${fbStreak} 步因接口/网络报错退回本地规则（${(err || '未知错误').slice(0, 80)}），已自动暂停以免继续假跑；恢复连接后点“继续”即可。`;
            }
          }
        } else {
          fbStreak = 0;
        }
        return res;
      } finally { if (liveTok.timer) { stopLiveTimer(); paintLiveTok(); } }
    };
    try {
      while (!st.finished && !pauseReq) {
        if (st.phase === 'live') {
          if (!world) {
            const started = st.startedLife === st.life || st.entries.filter(e => e.k === 'life').length >= st.life;
            if (started) {
              const saved = await db.get('world');
              if (!saved) throw Error('未找到对应的岛屿存档，已停止续跑');
              const restored = E.restore(saved);
              if (restored.config.scenario !== st.cfg.scenario || restored.seed !== L.seedFor(st.cfg, st.life))
                throw Error('保存的岛屿与当前实验不匹配，已停止续跑');
              world = restored;
              recordMap();
            } else {
              if (!(await prepare(call))) break;
              startLife();
              await persist();
            }
          }
          await E.runUntil(world, decide, st.cfg.maxHours, async () => {
            recordMap(); digest(); sampleCurve();
            const slot = Math.floor(world.island.hour / islandEvery);
            if (islandCall && slot !== st.islandAt && lastPercept && world.survivors[0].body.alive) {
              st.islandAt = slot;
              try { await islandNarrate(islandCall, ic || c); } catch (e) { addTalk({ from: 'island', text: '（这次没能描述：' + String(e.message || e).slice(0, 60) + '）' }); }
            }
            // 长局里日志越来越长，每 8 秒整档写 IndexedDB 会越来越慢：条目多时自动拉长间隔（仍会在每条命结束、出结果时强制保存）
            const saveEvery = st.entries.length > 800 ? 30000 : st.entries.length > 400 ? 15000 : 8000;
            if (Date.now() - lastSave > saveEvery) await persist();
            if (pauseReq) return false;
            await (G.KeepAlive ? G.KeepAlive.tick() : new Promise(r => setTimeout(r, 0)));
            return true;
          });
          recordMap(); digest(); sampleCurve();
          if (!world.finished) break;
          endLife(); st.phase = 'reflect'; await persist();
        }
        if (st.phase === 'reflect' && !pauseReq) {
          // 刷新后也要用结束时保存的身体、行动和记忆生成反思。
          if (!world) {
            const saved = await db.get('world');
            if (!saved) throw Error('未找到反思所需的岛屿存档');
            const restored = E.restore(saved);
            if (!restored.finished || restored.config.scenario !== st.cfg.scenario || restored.seed !== L.seedFor(st.cfg, st.life))
              throw Error('反思存档与当前实验不匹配');
            world = restored;
          }
          const hasReflect = st.entries.some(e => e && e.k === 'reflect' && e.life === st.life);
          if (!hasReflect) { if (!st.cfg.scenario) await reflect(call); else await reflectSolo(call); }
          let packedOk = false;
          if (st.cfg.autoLoop && G.BehaviorPack && (typeof G.BehaviorPack.savePack === 'function' || typeof G.BehaviorPack.downloadPack === 'function')) {
            try {
              const res = typeof G.BehaviorPack.savePack === 'function'
                ? await G.BehaviorPack.savePack({ page: 'story', life: st.life, allowPrompt: false })
                : G.BehaviorPack.downloadPack({ page: 'story', life: st.life });
              const folderFallback = !!(res && res.fallbackReason);
              packedOk = !!(res && res.fname && !folderFallback);
              if (res && res.fname) {
                const locTxt = res.target === 'dir' ? `（已写入文件夹「${res.dirName}」）` : (res.fallbackReason ? `（${res.fallbackReason}）` : '');
                if (folderFallback) {
                  setStatus(`第 ${st.life} 条命行为包未能直写文件夹${locTxt}；为防丢数据已保留本命记录，请点「重新授权」后再继续连跑。`);
                } else {
                  setStatus(`第 ${st.life} 条命已结束，已自动保存行为包：${res.fname}${locTxt}，正在清空本命日志与双侧监管并继续下一条命……`);
                }
              }
            } catch (dlErr) {
              setStatus(`第 ${st.life} 条命行为包自动导出失败（${String(dlErr && dlErr.message || dlErr).slice(0, 60)}），保留本命记录并继续下一条命……`);
            }
          }
          if (!st.cfg.autoLoop && st.cfg.review !== false && st.life < st.cfg.lives && st.entries.some(e => e.state === 'pending' && e.life === st.life)) { st.phase = 'review'; await persist(); break; }
          if (st.cfg.autoLoop && packedOk) resetForNextAutoLife();
          advance();
          await persist();
          autoRetries = 0;
        }
      }
    } catch (e) {
      if (st && st.cfg && st.cfg.autoLoop && !pauseReq && autoRetries < 3) {
        autoRetries++;
        const waitSec = autoRetries === 1 ? 5 : autoRetries === 2 ? 15 : 30;
        await persist(!!world);
        setStatus(`全自动连跑遇到报错（${String(e.message || e).slice(0, 80)}），${waitSec} 秒后第 ${autoRetries}/3 次自动重试……`);
        const endAt = Date.now() + waitSec * 1000;
        const kaRetry = (G.KeepAlive && typeof G.KeepAlive.begin === 'function') ? G.KeepAlive.begin() : null;
        try {
          while (!pauseReq && Date.now() < endAt) await new Promise(r => setTimeout(r, 250));
        } finally { if (kaRetry) kaRetry(); }
        if (!pauseReq) { running = false; return loop(true); }
      }
      if (!c.local && G.CostMeter) G.CostMeter.endRun(); balance();
      running = false; await persist(!!world); ui();
      setStatus((st && st.cfg && st.cfg.autoLoop && autoRetries >= 3 ? `全自动连跑连续重试 3 次仍失败，已自动暂停：` : '出错停下了：') + String(e.message || e).slice(0, 120) + '。进度已保存，检查连接后点“继续”。');
      return;
    }
    if (!c.local && G.CostMeter) G.CostMeter.endRun(); balance();
    running = false; await persist(); ui();
    if (fbPauseReason) setStatus(fbPauseReason);
  }

  /* ---------- 页面 ---------- */
  function setStatus(t) { const el = $('stStatus'); if (el) el.textContent = saveWarned ? (saveWarnMsg + (t ? ' ' + t : '')) : t; }
  let scrollRaf = 0, reflectSaveTimer = 0;
  function updateLatestBtn() {
    const btn = $('latestEntry'), box = $('story');
    if (!btn || !box) return;
    const hasContent = !!(st && st.entries && st.entries.length);
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    btn.hidden = !hasContent || nearBottom;
  }
  function scheduleScrollBottom() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const box = $('story');
      if (box && box.scrollHeight - box.scrollTop - box.clientHeight < 80) box.scrollTop = box.scrollHeight;
      updateLatestBtn();
    });
  }
  function paint(i, fragment) {
    const box = $('story'), e = st.entries[i];
    const follow = !fragment && box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (!fragment) { const emp = box.querySelector('.empty'); if (emp) emp.remove(); }
    let n = nodes[i];
    if (!n) { n = document.createElement('div'); nodes[i] = n; (fragment || box).appendChild(n); }
    n.className = 'e ' + e.k; n.textContent = e.t;
    if (e.k === 'reflect' && e.state === 'pending') {
      n.textContent = e.title + '（可以改，改好后点“加入下一轮记忆”，或按 Ctrl+Enter）';
      const ta = document.createElement('textarea'); ta.value = e.draft || ''; ta.rows = Math.min(10, ta.value.split('\n').length + 1);
      ta.setAttribute('aria-label', '编辑反思内容');
      ta.addEventListener('input', () => {
        e.draft = ta.value;
        ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 360) + 'px';
        clearTimeout(reflectSaveTimer); reflectSaveTimer = setTimeout(() => persist(false), 400);
      });
      ta.addEventListener('change', () => { clearTimeout(reflectSaveTimer); persist(false); });
      ta.addEventListener('keydown', ev => { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); resolveReflect(i, true); } });
      const row = document.createElement('div'); row.className = 'row';
      const add = document.createElement('button'); add.type = 'button'; add.className = 'primary'; add.textContent = '加入下一轮记忆'; add.onclick = () => resolveReflect(i, true);
      const skip = document.createElement('button'); skip.type = 'button'; skip.textContent = '不加入'; skip.onclick = () => resolveReflect(i, false);
      row.append(add, skip); n.append(ta, row);
    }
    if (follow) scheduleScrollBottom();
    else if (!fragment) updateLatestBtn();
  }
  function paintAll() {
    $('story').innerHTML = ''; nodes = [];
    if (!st || !st.entries.length) { $('story').innerHTML = '<div class="empty">还没有故事。填好模型，点“开始”。</div>'; updateLatestBtn(); return; }
    const fragment = document.createDocumentFragment();
    st.entries.forEach((_, i) => paint(i, fragment));
    $('story').replaceChildren(fragment);
    $('story').scrollTop = $('story').scrollHeight;
    updateLatestBtn();
  }
  function hasOutsideRunData() {
    const mon = G.Monitor && typeof G.Monitor.records === 'function' && G.Monitor.records().length > 0;
    const res = G.ResourceMonitor && typeof G.ResourceMonitor.records === 'function' && G.ResourceMonitor.records().length > 0;
    const R = SR();
    const rules = R && ((R.list && R.list().length > 0) || (R.recall && R.recall().length > 0));
    return !!(mon || res || rules);
  }
  function ui() {
    showCharacterReview();
    const has = !!st, done = has && st.finished;
    const auditPending = has && !done && !world && (!st.characterAudit || !st.characterAudit.accepted);
    const awaitingDecision = auditPending && st.characterAudit?.version === 2 && st.characterAudit.request === (st.cfg.persona || '');
    const allowPersonaEdit = !running && (!has || done || (!world && (editingCharacter || !st.characterAudit || st.characterAudit.result.decision !== 'approved')));
    $('stStart').disabled = running;
    $('stPause').disabled = !running || pauseReq; $('stPause').textContent = pauseReq && running ? '正在停下…' : '暂停';
    $('stResume').disabled = running || !has || done || st.phase === 'review' || awaitingDecision;
    $('stExport').disabled = !has || !st.entries.length;
    if ($('stExportPdf')) $('stExportPdf').disabled = !has || !st.entries.length;
    $('stClear').disabled = running || (!has && !hasOutsideRunData());
    const lockOpts = running || (has && !done);
    const lockMode = lockOpts;
    for (const id of ['stLives', 'stDays', 'stSeed', 'stVary', 'stReview', 'creativeMode', 'thinking', 'iOn', 'iEvery', 'iSame', 'iThink', 'stAutoLoop']) {
      if ($(id)) $(id).disabled = lockOpts;
    }
    if ($('stPersona')) $('stPersona').disabled = !allowPersonaEdit;
    if ($('stLogMode')) {
      $('stLogMode').disabled = lockMode;
      if (lockMode && st && st.cfg && st.cfg.logMode) $('stLogMode').value = st.cfg.logMode;
    }
    if ($('creativeMode') && lockOpts && st && st.cfg) {
      $('creativeMode').checked = typeof st.cfg.creativeMode === 'boolean' ? st.cfg.creativeMode : !!st.cfg.allowCreate;
    }
    if (BARE_MODE && $('creativeMode')) {
      $('creativeMode').checked = false;
      $('creativeMode').disabled = true;
    }
    if ($('stLogModeHint')) $('stLogModeHint').textContent = lockMode ? `已锁定为「${st && st.cfg && st.cfg.logMode === 'prose' ? '小说日志模式' : '固定模板'}」（结束或清空前全部勾选项已锁定）。` : '运行前选定；当前故事开始后至结束前全部勾选项均锁定。';
    paintRead();
    if (!running && has && st.phase === 'review') { setStatus(`第 ${st.life} 条命的反思写好了：在生存日志里改好后点“加入下一轮记忆”或“不加入”，下一条命就会开始。`); return; }
    if (!running && auditPending) {
      if (!st.characterAudit) setStatus('已修改角色设定，点“继续”由 AI 重新审核。');
      else if (st.characterAudit.result.decision === 'approved') setStatus(editingCharacter ? '可修改角色设定后点“继续”重新审核，或直接点“确认采用并继续”。' : '审核完成，请查看上方实际影响并点“确认采用并继续”（或点“修改设定”重审）。');
      else setStatus('设定需要修改，请查看上方审核原因，修改角色设定后点“继续”重新审核。');
      return;
    }
    if (!running) setStatus(!has ? '准备好了。' : done ? `全部 ${st.cfg.lives} 条命已结束。可以导出全文。` : `已暂停：第 ${st.cfg.autoLoop ? st.life + ' 条命（全自动连跑）' : st.life + '/' + st.cfg.lives + ' 条命'}${world ? ' · ' + timeLabel(world.island.hour) : ''}。点“继续”接着看。`);
  }
  function exportPdf() {
    if (!G.StoryPDF || !st || !st.entries || !st.entries.length) return;
    const R = SR(), rules = st.rulesSnap || [];
    const rulesText = rules.length ? (R && typeof R.promptText === 'function' ? R.promptText(rules) : rules.map((t, i) => `${i + 1}. ${t}`).join('\n')) : '';
    const mode = G.StoryPDF.exportPdf(st, NAME, rulesText);
    if (mode === 'downloaded') setStatus('浏览器拦截了新窗口，已下载排版好的 HTML 文件；双击打开后按 Ctrl+P 另存为 PDF 即可。');
    else if (mode === 'opened') setStatus('已在新标签页打开小说排版预览，请在打印弹窗中选择“另存为 PDF”。');
  }
  function exportTxt() {
    if (!st || !st.entries || !st.entries.length) return;
    const R = SR(), rules = st.rulesSnap || [], cfg = st.cfg || {};
    const rulesText = rules.length ? (R && typeof R.promptText === 'function' ? R.promptText(rules) : rules.map((t, i) => `${i + 1}. ${t}`).join('\n')) : '';
    const mind = [cfg.persona ? `角色设定：${cfg.persona}` : '', rulesText ? `规则（${rules.length} 条）：\n${rulesText}` : ''].filter(Boolean).join('\n');
    const modeLabel = cfg.logMode === 'prose' ? '小说日志模式' : '固定模板';
    const seedLabel = cfg.autoSeed ? '随机' : (cfg.seed ?? '?');
    const head = `OLORUA 荒岛生存日记 · ${cfg.scenario || '默认情景'} · ${modeLabel}\n求生者：${NAME}　·　${cfg.lives || 1} 条命　·　每条命最多 ${cfg.maxDays || '?'} 天　·　种子 ${seedLabel}　·　开始于 ${st.created || ''}\n${mind ? mind + '\n' : ''}\n`;
    const body = st.entries.filter(Boolean).map(e => e.environment ? (e.t || '') + '\n【实验记录】' + e.environment : (e.t || '')).join('\n\n');
    G.MultiUI.download(`olorua-生存日记-${new Date().toISOString().slice(0, 10)}.txt`, '\uFEFF' + head + body + '\n', 'text/plain;charset=utf-8');
  }

  async function init() {
    $('latestEntry').onclick = () => {
      const box = $('story');
      box.focus({ preventScroll: true });
      box.scrollTop = box.scrollHeight;
    };
    if (!$('story')) return;
    if (BARE_MODE) {
      document.title = 'SITP · 全裸实战（0 策略提示）';
      const brandSmall = document.querySelector('header .brand small');
      if (brandSmall) brandSmall.textContent = '全裸实战 · 0 提示';
      const exp = $('experiment');
      if (exp && !document.getElementById('bareModeBanner')) {
        const note = document.createElement('p');
        note.id = 'bareModeBanner';
        note.className = 'hint';
        note.style.cssText = 'margin:4px 0 8px;padding:6px 10px;border-left:3px solid var(--acc);background:var(--sunk);border-radius:4px';
        note.textContent = '当前为【入口 5 · 全裸实战】（规则标签含 +bare-v1）：与生存日记共用同一座岛、421 条基底和两侧监管，但已撤掉所有创造/策略引导提示，仅保留纯环境物理细象与死后反思；独立存档，不与入口 1 混用。';
        const h2 = exp.querySelector('h2');
        if (h2) h2.after(note); else exp.prepend(note);
      }
      const cmEl = $('creativeMode');
      if (cmEl) {
        cmEl.checked = false;
        cmEl.disabled = true;
        if (cmEl.parentElement) cmEl.parentElement.title = '全裸实战模式下已固定关闭创造提示词（仍保留完全自由行动与全部基底）';
      }
    }
    st = upgrade(await db.get('state').catch(e => { saveWarned = true; saveWarnMsg = '⚠ 读取存档失败（' + ((e && e.message) || '存储不可用') + '）。'; return null; }) || null);
    if (st && st.v !== 1) st = null;
    initAgents();
    $('curve').addEventListener('mousemove', curveHover);
    $('curve').addEventListener('mouseleave', () => { $('curveTip').style.display = 'none'; });
    $('story').addEventListener('scroll', () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; updateLatestBtn(); }); }, { passive: true });
    if (typeof ResizeObserver === 'function') new ResizeObserver(scheduleCurveDraw).observe($('curve'));
    else G.addEventListener('resize', scheduleCurveDraw);
    G.addEventListener('olorua-theme', scheduleCurveDraw);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        if (liveTok.timer) {
          const s = Math.max(0, Math.floor((Date.now() - liveTok.startedAt) / 1000));
          const mm = String(Math.floor(s / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0');
          paintLiveTok(`${NAME}思考/调用中 · 已等待 ${mm}:${ss} · 本页累计 输入 ${liveTok.prompt.toLocaleString()} / 输出 ${liveTok.completion.toLocaleString()} tok`);
        } else {
          paintLiveTok();
        }
        scheduleCurveDraw();
        updateLatestBtn();
      }
    });
    G.addEventListener('pagehide', () => { if (reflectSaveTimer) { clearTimeout(reflectSaveTimer); reflectSaveTimer = 0; persist(false); } });
    if (st) {
      const c = st.cfg;
      lastPercept = st.lastPercept || '';
      $('stLives').value = c.lives; $('stDays').value = c.maxDays; $('stSeed').value = c.autoSeed ? '' : c.seed; $('stVary').checked = c.seedMode === 'vary'; $('stPersona').value = c.persona || ''; $('stReview').checked = c.review !== false;
      if ($('stLogMode')) $('stLogMode').value = c.logMode === 'prose' ? 'prose' : 'template';
      if ($('creativeMode')) $('creativeMode').checked = typeof c.creativeMode === 'boolean' ? c.creativeMode : !!c.allowCreate;
      if ($('stAutoLoop')) $('stAutoLoop').checked = !!c.autoLoop;
    }
    paintAll(); paintTalkAll(); drawCurve(); paintLives(); ui();
    showMap(st?.map || null);
    G.addEventListener('story-rules-change', () => { paintRead(); ui(); });
    G.addEventListener('olorua:monitor-change', ui);
    G.addEventListener('olorua:resmon-change', ui);
    $('mapOpen').onclick = () => G.dispatchEvent(new Event('story-locate'));
    $('stStart').onclick = async () => {
      if (running) return;
      const c = G.MultiUI && G.MultiUI.conn();
      if (!c) { setStatus(G.MultiUI && G.MultiUI.isLocal() ? '请先填模型名（如 qwen3-olorua）。' : '请先填好模型和 API Key。'); return; }
      const ic = agentConn('i');
      if ($('iOn').checked && ic === undefined) { $('islandSettings').open = true; setStatus('岛屿的连接没填好（或勾选“和求生者用同一个连接”，或关掉岛屿 AI）。'); return; }
      if (st && !st.finished && st.entries.length && !confirm('当前故事还没结束。重新开始会清掉它（已导出的文件不受影响）。继续？')) return;
      $('stStart').disabled = true; autoRetries = 0; editingCharacter = false;
      st = newState(readCfg()); world = null; percepts.clear(); lastPercept = '';
      showMap(null);
      await db.del('world').catch(e => setStatus('提示：清理旧世界存档失败：' + (e.message || e)));
      paintAll(); paintTalkAll(); drawCurve(); paintLives(); ui(); loop();
    };
    $('stPause').onclick = () => { if (running) { pauseReq = true; ui(); setStatus('正在停下……（等这一步想完）'); } };
    $('stResume').onclick = () => loop();
    $('stExport').onclick = exportTxt;
    if ($('stExportPdf')) $('stExportPdf').onclick = exportPdf;
    $('stClear').onclick = async () => {
      if (running) return;
      if (!confirm('清空第 1、2 部分之外的所有内容？\n（将清空对话与思考、生存日志与曲线、规则栏与下一轮记忆、监管裁判与资源记录；保留模型连接与实验设置。请先导出需要的文字。）')) return;
      $('stClear').disabled = true;
      st = null; world = null; editingCharacter = false; percepts.clear(); lastPercept = '';
      Object.assign(liveTok, { prompt: 0, completion: 0, calls: 0, lastP: 0, lastC: 0 }); stopLiveTimer(); paintLiveTok('待机 · 输入 0 / 输出 0 tokens');
      saveWarned = false; saveWarnMsg = '';
      showMap(null);
      await db.del('state').catch(e => setStatus('提示：清理状态存档失败：' + (e.message || e)));
      await db.del('world').catch(e => setStatus('提示：清理世界存档失败：' + (e.message || e)));
      if ($('behaviorPackMsg')) $('behaviorPackMsg').textContent = '';
      if (G.WeatherMonitor && typeof G.WeatherMonitor.reset === 'function') G.WeatherMonitor.reset();
      if (SR() && typeof SR().clearAll === 'function') SR().clearAll();
      if (G.Monitor && typeof G.Monitor.clearAll === 'function') G.Monitor.clearAll();
      if (G.ResourceMonitor && typeof G.ResourceMonitor.clearAll === 'function') G.ResourceMonitor.clearAll();
      paintAll(); paintTalkAll(); drawCurve(); paintLives(); ui();
    };
    /* 本地 Ollama 的模型名提示：可直接选正在训练的微调模型 qwen3-olorua。 */
    const dl = $('modelList');
    if (dl && !dl.children.length) dl.innerHTML = '<option value="qwen3-olorua"></option><option value="qwen3:8b"></option><option value="deepseek-chat"></option><option value="DeepSeek-V4.1-Flash"></option>';
  }
  G.StoryPage = { sections, bodyShort, seeText, actionPhrase, get state() { return st; } };
  document.addEventListener('DOMContentLoaded', init);
})(globalThis);
