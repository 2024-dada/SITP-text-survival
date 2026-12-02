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

  /* ---------- 存档：状态和暂停时的世界存进 IndexedDB，刷新页面不丢 ---------- */
  const db = (() => {
    let p = null;
    const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open('olorua-story', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
    const tx = async (mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
    return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) };
  })();

  let st = null, world = null, running = false, pauseReq = false, lastSave = 0, nodes = [];
  const percepts = new Map();

  function readCfg() {
    return L.config({ lives: +$('stLives').value, maxDays: +$('stDays').value, seed: +$('stSeed').value, seedMode: $('stVary').checked ? 'vary' : 'same', persona: $('stPersona').value.trim(), control: false });
  }
  function newState(cfg) {
    return { v: 1, created: new Date().toLocaleString(), cfg, life: 1, phase: 'live', finished: false, lib: { items: [] }, entries: [], open: -1, cur: { d: 0, l: 0 }, last: {}, day: 0, results: [] };
  }
  async function persist(withWorld = true) {
    lastSave = Date.now();
    try {
      await db.set('state', JSON.parse(JSON.stringify(st)));
      if (withWorld) { if (world) await db.set('world', E.serialize(world)); else await db.del('world'); }
    } catch { }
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
    const sky = lines[0];
    const tidy = x => x.replace(/[；，]?(看到不等于[^；。]*|仍需靠近[^；。]*|不能只看外壳判断|这不代表[^；。]*)/g, '').replace(/[；，]+。?$/, '').replace(/([^。])$/, '$1。');
    const useful = lines.slice(1).filter(x => /椰|枯枝|倒木|纤维|鱼|贝|蟹|岩池|积水|石块|淡水/.test(x) && !/不能分辨|没有配置|不能凭|暂未看到|只有零散/.test(x)).slice(0, 2).map(tidy);
    return [sky, ...useful].join(' ');
  }
  const placeName = p => String(p || '').replace(/^地点\d+：/, '').replace(/（[^）]*）/g, '');
  function actionPhrase(a) {
    if (!a) return '愣了一会儿';
    switch (a.type) {
      case 'move': return `往${String(a.direction || '前').replace(/方$/, '')}方走${a.distance_m ? '约' + Math.round(a.distance_m) + '米' : ''}`;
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
      default: return '不知道该做什么，愣在原地';
    }
  }
  function fmtHours(h) { const d = Math.floor(h / 24), r = Math.round(h - d * 24); return d ? `${d}天${r ? r + '小时' : ''}` : `${r}小时`; }

  /* ---------- 叙事条目 ---------- */
  function push(k, t) { st.entries.push({ k, t }); paint(st.entries.length - 1); return st.entries.length - 1; }
  function edit(i, t) { st.entries[i].t = t; paint(i); }

  /* 把世界里新增的决定和结果转成文字。每一步之后调用：先处理新的决定，再处理新的结果（与引擎写入顺序一致）。 */
  function digest() {
    if (!world) return;
    const s = world.survivors[0];
    while (st.cur.d < world.decisions.length) {
      const d = world.decisions[st.cur.d++];
      if (d.sid !== s.id) continue;
      const day = dayOf(d.hour);
      if (day !== st.day) { st.day = day; push('day', `—— 第 ${day} 天 ——`); }
      const sec = sections(percepts.get(d.n) || '');
      percepts.delete(d.n);
      const lines = [`${timeLabel(d.hour)}　｜　${bodyShort(sec['身体'])}`];
      const see = seeText(sec['眼前']);
      if (see && see !== st.last.see) lines.push('看见：' + see);
      st.last.see = see || st.last.see;
      const foot = (sec['脚边可动手'] || '').trim();
      if (foot && foot !== st.last.foot) lines.push('脚边：' + foot);
      st.last.foot = foot;
      if (sec['看到的人'] && !/没有看到别人/.test(sec['看到的人'])) lines.push('看到有人：' + sec['看到的人']);
      if (sec['听到']) lines.push('听到：' + sec['听到']);
      const inv = (sec['随身物品'] || '').trim();
      if (inv && inv !== st.last.inv) lines.push('身上带着：' + inv);
      st.last.inv = inv;
      if (/^fallback/.test(d.source || '')) lines.push('心想：（脑子发懵，理不出头绪，只凭本能行事。）');
      else if (d.thought) lines.push('心想：' + d.thought);
      if (d.note) lines.push('记在心里：' + d.note);
      lines.push('于是' + actionPhrase(d.action) + '。');
      st.open = push('step', lines.join('\n'));
    }
    while (st.cur.l < world.log.length) {
      const e = world.log[st.cur.l++];
      if (e.sid !== s.id) continue;
      const m = e.text.match(/死亡（(.+)）/);
      if (m) {
        const lived = s.body.death_hour != null ? s.body.death_hour : e.hour;
        push('death', `✝ ${timeLabel(e.hour)}，${NAME}死了。死因：${m[1]}。\n这条命活了 ${fmtHours(lived)}。`);
        st.open = -1;
        continue;
      }
      const f = e.text.match(/^(.+?)失败：(.+)$/);
      const t = '　→ ' + (f ? (/体力不支/.test(f[1]) ? '体力不支，倒下了：' : '没成：') + f[2] : e.text);
      if (st.open >= 0) { edit(st.open, st.entries[st.open].t + '\n' + t); }
      else push('step', t.trim());
    }
  }

  function startLife() {
    const cfg = st.cfg, seed = L.seedFor(cfg, st.life);
    world = L.newWorld({ arm: 'reflect', life: st.life, seed }, cfg, st.lib);
    st.cur = { d: 0, l: 0 }; st.last = {}; st.day = 0; st.open = -1;
    const lessons = L.libraryText(st.lib);
    let t = `════════　第 ${st.life} 条命　════════\n`;
    if (st.life === 1) t += `${NAME}被海浪推上一座陌生的小岛。四下无人，身上什么也没有。`;
    else t += `${NAME}又一次在海岸上睁开眼。${cfg.seedMode === 'vary' ? '这一回，岛上的东西分布得不太一样。' : '还是那片海滩。'}` + (lessons ? `\n上一条命留下的教训，还记在心里：\n${lessons}` : '\n上一条命什么也没留下。');
    if (cfg.persona) t += `\n（性格：${cfg.persona}）`;
    push('life', t);
  }
  function endLife() {
    const s = world.survivors[0], sm = E.survivorSummary(world, s);
    if (s.body.alive) push('alive', `${timeLabel(world.island.hour)}，观察期满（${st.cfg.maxDays} 天），${NAME}还活着。`);
    st.results.push({ life: st.life, hours: sm.survived_hours, alive: sm.alive_at_end, cause: sm.death_cause });
    st.open = -1;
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
  function finish() {
    st.finished = true;
    const lines = st.results.map(r => `第 ${r.life} 条命：${r.alive ? `活满 ${fmtHours(r.hours)}` : `活了 ${fmtHours(r.hours)}，死于${r.cause}`}`);
    push('end', `════════　全部 ${st.cfg.lives} 条命结束　════════\n${lines.join('\n')}`);
  }

  /* ---------- 花费与余额（复用 cost-meter.js；DeepSeek 查余额，同济只记 tokens，本地 Ollama 免费） ---------- */
  function meter(r) { if (r && G.CostMeter) G.CostMeter.addUsage(r.usage ? { ...r.usage, calls: 1 } : null, { local: !!r.local }); }
  const provider = () => { const b = ($('baseUrl').value || '').trim(); return P.isLocalEndpoint(b) ? 'ollama' : /agi\.tongji\.edu\.cn/i.test(b) ? 'tongji' : /api\.deepseek\.com/i.test(b) ? 'deepseek' : 'other'; };
  async function balance() {
    const el = $('balance'); if (!el) return;
    const pv = provider(), key = ($('apiKey').value || '').trim();
    if (pv === 'ollama') { el.textContent = '本地模型，免费。'; return; }
    if (pv === 'tongji') { el.textContent = '同济 AGI 不提供余额查询，下面只记用量。'; return; }
    if (pv !== 'deepseek') { el.textContent = '这个服务不支持查余额，下面只记用量。'; return; }
    if (!key) { el.textContent = '填好 Key 后显示 DeepSeek 余额。'; return; }
    try {
      const r = await fetch('https://api.deepseek.com/user/balance', { headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' } });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const j = await r.json(), b = (j.balance_infos || [])[0];
      if (!b) throw Error('没有余额信息');
      if (G.CostMeter) G.CostMeter.observeBalance(b.total_balance, b.currency, key);
      el.textContent = `DeepSeek 余额：${b.currency === 'CNY' ? '¥' : b.currency === 'USD' ? '$' : b.currency + ' '}${b.total_balance}（${new Date().toLocaleTimeString()} 查询）`;
    } catch (e) { el.textContent = '余额查询失败（' + String(e.message || e).slice(0, 60) + '），下面只记用量。'; }
  }

  /* ---------- 运行 ---------- */
  async function loop() {
    if (running || !st || st.finished) return;
    const c = G.MultiUI && G.MultiUI.conn();
    if (!c) { setStatus(G.MultiUI && G.MultiUI.isLocal() ? '请先填模型名（如 qwen3-olorua）。' : '请先填好模型和 API Key。'); return; }
    if (c.local) c.maxTokens = 800;
    const llm = P.llmPolicy(c), call = P.makeCaller(c);
    running = true; pauseReq = false; ui();
    if (!c.local && G.CostMeter) G.CostMeter.startRun('本次故事');
    balance();
    const bt = setInterval(balance, 30000);
    const decide = async (s, p, ctx) => {
      percepts.set(s.decisions, p.text);
      setStatus(`第 ${st.life} 条命 · ${timeLabel(world.island.hour)} · ${NAME}在想下一步……`);
      return llm(s, p, ctx);
    };
    try {
      while (!st.finished && !pauseReq) {
        if (st.phase === 'live') {
          if (!world) { const saved = await db.get('world').catch(() => null); if (saved) { try { world = E.restore(saved); } catch { world = null; } } }
          if (!world) { startLife(); await persist(); }
          await E.runUntil(world, decide, st.cfg.maxHours, async () => {
            digest();
            if (Date.now() - lastSave > 8000) await persist();
            if (pauseReq) return false;
            await new Promise(r => setTimeout(r, 0));
            return true;
          });
          digest();
          if (!world.finished) break;
          endLife(); st.phase = 'reflect'; await persist();
        }
        if (st.phase === 'reflect' && !pauseReq) {
          await reflect(call);
          if (st.life >= st.cfg.lives) finish();
          else { st.life++; st.phase = 'live'; world = null; }
          await persist();
        }
      }
    } catch (e) {
      clearInterval(bt); if (!c.local && G.CostMeter) G.CostMeter.endRun(); balance();
      running = false; await persist(); ui();
      setStatus('出错停下了：' + String(e.message || e).slice(0, 120) + '。进度已保存，检查连接后点“继续”。');
      return;
    }
    clearInterval(bt); if (!c.local && G.CostMeter) G.CostMeter.endRun(); balance();
    running = false; await persist(); ui();
  }

  /* ---------- 页面 ---------- */
  function setStatus(t) { $('stStatus').textContent = t; }
  function paint(i) {
    const box = $('story'), e = st.entries[i];
    const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    let n = nodes[i];
    if (!n) { n = document.createElement('div'); nodes[i] = n; box.appendChild(n); }
    n.className = 'e ' + e.k; n.textContent = e.t;
    if (follow) box.scrollTop = box.scrollHeight;
  }
  function paintAll() {
    $('story').innerHTML = ''; nodes = [];
    if (!st || !st.entries.length) { $('story').innerHTML = '<div class="empty">还没有故事。填好模型，点“开始”。</div>'; return; }
    st.entries.forEach((_, i) => paint(i));
    $('story').scrollTop = $('story').scrollHeight;
  }
  function ui() {
    const has = !!st, done = has && st.finished;
    $('stStart').disabled = running;
    $('stPause').disabled = !running || pauseReq; $('stPause').textContent = pauseReq && running ? '正在停下…' : '暂停';
    $('stResume').disabled = running || !has || done;
    $('stExport').disabled = !has || !st.entries.length;
    $('stClear').disabled = running || !has;
    for (const id of ['stLives', 'stDays', 'stSeed', 'stVary', 'stPersona']) $(id).disabled = running;
    if (!running) setStatus(!has ? '准备好了。' : done ? `全部 ${st.cfg.lives} 条命已结束。可以导出全文。` : `已暂停：第 ${st.life}/${st.cfg.lives} 条命${world ? ' · ' + timeLabel(world.island.hour) : ''}。点“继续”接着看。`);
  }
  function exportTxt() {
    const head = `OLORUA 荒岛生存日记\n求生者：${NAME}　·　${st.cfg.lives} 条命　·　每条命最多 ${st.cfg.maxDays} 天　·　开始于 ${st.created}\n\n`;
    const body = st.entries.map(e => e.t).join('\n\n');
    G.MultiUI.download(`olorua-生存日记-${new Date().toISOString().slice(0, 10)}.txt`, '﻿' + head + body + '\n', 'text/plain;charset=utf-8');
  }

  async function init() {
    if (!$('story')) return;
    st = await db.get('state').catch(() => null) || null;
    if (st && st.v !== 1) st = null;
    if (st) {
      const c = st.cfg;
      $('stLives').value = c.lives; $('stDays').value = c.maxDays; $('stSeed').value = c.seed; $('stVary').checked = c.seedMode === 'vary'; $('stPersona').value = c.persona || '';
    }
    paintAll(); ui();
    $('stStart').onclick = async () => {
      if (st && !st.finished && st.entries.length && !confirm('当前故事还没结束。重新开始会清掉它（已导出的文件不受影响）。继续？')) return;
      st = newState(readCfg()); world = null; percepts.clear();
      await db.del('world').catch(() => { });
      paintAll(); loop();
    };
    $('stPause').onclick = () => { if (running) { pauseReq = true; ui(); setStatus('正在停下……（等这一步想完）'); } };
    $('stResume').onclick = () => loop();
    $('stExport').onclick = exportTxt;
    $('stClear').onclick = async () => {
      if (!confirm('清空这段故事？先导出需要的文字。')) return;
      st = null; world = null; percepts.clear();
      await db.del('state').catch(() => { }); await db.del('world').catch(() => { });
      paintAll(); ui();
    };
    balance();
    $('provider').addEventListener('change', () => setTimeout(balance, 0));
    $('apiKey').addEventListener('change', balance);
    $('baseUrl').addEventListener('change', balance);
    /* 本地 Ollama 的模型名提示：可直接选正在训练的微调模型 qwen3-olorua。 */
    const dl = $('modelList');
    if (dl && !dl.children.length) dl.innerHTML = '<option value="qwen3-olorua"></option><option value="qwen3:8b"></option><option value="deepseek-chat"></option><option value="DeepSeek-V4.1-Flash"></option>';
  }
  G.StoryPage = { sections, bodyShort, seeText, actionPhrase, get state() { return st; } };
  document.addEventListener('DOMContentLoaded', init);
})(globalThis);
