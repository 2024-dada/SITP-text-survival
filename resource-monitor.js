/* 资源记录与监管 AI（右侧栏隐式抽屉，独立于监管裁判 monitor.js）。
   每一步结算完成后监听 olorua:step：
   1) 纯本地维护一份“随身/背包/原地设施/营地”资源位置台账（不花钱、实时可见）；
   2) 打开监管并配置独立 Key 后，由 AI 检查每步资源变化：防止瞬间转移、无中生有、凭空消失及其他不现实情况；
   3) 支持复制 bug 清单、导出 .md / JSON。独立配置与独立 Key（仅在用户主动勾选“记住 Key”时写入本机 localStorage）。
   只读观察，不改任何世界结算、存档和训练数据。 */
(function (G) {
  'use strict';
  const LS_CFG = 'olorua.resmon.cfg.v1';
  const LS_KEY = 'olorua.resmon.key.v1';
  const LS_CACHE = 'olorua.resmon.cache.v1';
  const PROV = { tongji: ['https://agi.tongji.edu.cn/v1', 'DeepSeek-V4.1-Flash'], remote: ['https://api.deepseek.com/v1', 'deepseek-chat'], ollama: ['http://127.0.0.1:11434/v1', 'qwen3:8b'] };
  const LABEL = { wait: '待查', queue: '排队中', checking: '核对中', ok: '合理', doubt: '可疑', wrong: '错误', skip: '未检查', error: '出错' };

  const load = (k, d) => { try { const v = G.localStorage && G.localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const save = (k, v) => { try { if (G.localStorage) G.localStorage.setItem(k, JSON.stringify(v)); } catch { } };
  const del = k => { try { if (G.localStorage) G.localStorage.removeItem(k); } catch { } };

  const LS_DATA = 'olorua.resmon.data.v1';
  const cfg = { on: true, base: PROV.tongji[0], model: PROV.tongji[1], keep: false, onlyBad: false, open: false, ...load(LS_CFG, {}) };
  let key = cfg.keep ? String(load(LS_KEY, '') || '') : '';
  const cache = load(LS_CACHE, {});
  const logs = [], logMap = new WeakMap(), recs = [], queue = [], prevSnap = new Map();
  let latestSnap = null, seq = 0, pick = 0, busy = false, calls = 0, tokens = 0, el = null, saveTimer = 0, gen = 0;
  function saveDataNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    try {
      const keepLogs = logs.map(lg => ({ id: lg.id, seed: lg.seed, tag: lg.tag, at: lg.at, obj: false }));
      let slice = recs.slice(-300);
      const prevArr = [...prevSnap.entries()].slice(-10);
      while (slice.length >= 0) {
        try {
          if (G.localStorage) G.localStorage.setItem(LS_DATA, JSON.stringify({ logs: keepLogs, recs: slice, seq, pick, calls, tokens, latestSnap, prevSnaps: prevArr }));
          break;
        } catch { if (!slice.length) break; slice = slice.slice(Math.ceil(slice.length / 2)); }
      }
    } catch { }
  }
  function saveData() { if (saveTimer) return; saveTimer = setTimeout(saveDataNow, 250); }
  function loadData() {
    const d = load(LS_DATA, null); if (!d || typeof d !== 'object') return;
    if (Array.isArray(d.logs)) logs.push(...d.logs.map(lg => ({ ...lg, obj: false })));
    if (Array.isArray(d.recs)) recs.push(...d.recs.map(r => r.status === 'checking' || r.status === 'queue' ? { ...r, status: 'skip', problem: r.problem || '页面刷新前尚未完成核对' } : r));
    if (Array.isArray(d.prevSnaps)) for (const [k, v] of d.prevSnaps) prevSnap.set(k, v);
    if (d.latestSnap) latestSnap = d.latestSnap;
    if (isFinite(d.seq)) seq = d.seq;
    if (isFinite(d.pick) && (d.pick === 0 || logs.some(x => x.id === d.pick))) pick = d.pick;
    if (isFinite(d.calls)) calls = d.calls;
    if (isFinite(d.tokens)) tokens = d.tokens;
  }
  function clearAll() {
    gen++;
    recs.splice(0); queue.splice(0); logs.splice(0); prevSnap.clear();
    latestSnap = null; pick = 0; seq = 0; calls = 0; tokens = 0;
    clearTimeout(saveTimer); saveTimer = 0;
    del(LS_DATA);
    if (el) { el.lm.textContent = ''; el.msg.textContent = ''; }
    paint();
    if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:resmon-change'));
  }
  loadData();
  if (typeof G.addEventListener === 'function') G.addEventListener('pagehide', saveDataNow);

  const P = () => G.SimPolicies;
  const R = () => G.SimRules;
  const itemName = k => (R() && R().ITEMS && R().ITEMS[k]) ? R().ITEMS[k].name : k;
  const itemUnit = k => {
    if (R() && R().ITEMS && R().ITEMS[k]) return R().ITEMS[k].unit;
    if (G.SimEffects && G.SimEffects.ITEMS && G.SimEffects.ITEMS[k]) return G.SimEffects.ITEMS[k].unit;
    return '';
  };
  const invText = o => {
    const es = Object.entries(o || {}).filter(([, v]) => v > 1e-9);
    return es.length ? es.map(([k, v]) => `${itemName(k)}${+Number(v).toFixed(2)}${itemUnit(k)}`).join('、') : '空';
  };
  const structText = list => {
    if (!list || !list.length) return '无';
    return list.map(x => {
      const p = x.pos ? `(${Math.round(x.pos[0])},${Math.round(x.pos[1])})` : '';
      const extra = [
        x.effect === 'fire' ? `柴${+(x.fuel || 0).toFixed(2)}kg` : '',
        x.effect === 'catch' ? `水${+(x.water || 0).toFixed(2)}L` : '',
        x.effect === 'trap' ? `存${x.hold || 0}份` : ''
      ].filter(Boolean).join('，');
      return `${x.name}${x.id ? '[' + x.id + ']' : ''}${p}${extra ? '·' + extra : ''}`;
    }).join('；');
  };
  const when = h => {
    if (h == null || !isFinite(h)) return '';
    try { if (G.SimReview && G.SimReview.hourLabel) return G.SimReview.hourLabel(h); } catch { }
    const d = Math.floor(h / 24) + 1, m = Math.round((h % 24) * 60);
    return `第${d}天 ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };

  /* ---------- 系统提示词 ---------- */
  const SYS = [
    '你是荒岛文字生存模拟 Olorua 的“资源记录与监管 AI”。你不参与游戏，也不修改任何数值，你的任务是：',
    '1) 详细核对并记录求生者每一种资源、工具、容器、穿戴物、食物和设施的当前位置（如：随身/背包、手里使用、原地/营地/设施坐标）；',
    '2) 严格监管每一步前后变化，捕捉：资源瞬间转移（例如人在A处却拿了B处原地设施里的东西）、无中生有（没采集/没制作却凭空多出物品或水）、凭空消失（未消耗未损坏却少东西）、账实不符（消耗/产出账与前后快照对不上），以及其他不现实的物理/逻辑情况（不限于资源）。',
    '说明：自动先捡（脚边有缺料时引擎自动插入徒手采集并入账）、跳过已有工具、劈老椰自然得两半碗+椰肉+椰子水，都属正常设计，不要误报。',
    '判定只有三种：“合理”、“可疑”、“错误”。信息不够时不要判“错误”。',
    '只输出一个 JSON：{"判定":"合理或可疑或错误","位置摘要":"一句话列出关键物品/工具/设施现在各自在哪里","问题":"有问题时一句话说清哪一项异常，合理时留空","建议":"修复或核查建议，合理时留空"}'
  ].join('\n');

  function snapKey(d) { return (d.world ? 'w' + logOf(d) : 's' + d.seed) + ':' + d.sid; }
  function logOf(d) {
    const isObj = !!(d.world && typeof d.world === 'object');
    let lg = isObj ? logMap.get(d.world) : logs.find(x => !x.obj && x.seed === d.seed);
    if (!lg && isObj) {
      lg = [...logs].reverse().find(x => !x.obj && x.seed === d.seed && (x.tag || '') === (d.tag || ''));
      if (lg) { lg.obj = true; logMap.set(d.world, lg); }
    }
    if (!lg) {
      lg = { id: logs.length ? Math.max(...logs.map(x => x.id)) + 1 : 1, seed: d.seed, tag: d.tag || '', at: new Date().toLocaleString(), obj: isObj };
      logs.push(lg);
      if (isObj) logMap.set(d.world, lg);
    }
    if (d.tag) lg.tag = d.tag;
    return lg.id;
  }

  function caseText(r) {
    const prev = r.prev || {}, cur = r.cur || {}, rec = r.record || {};
    const stepNo = cur.step != null && isFinite(cur.step) ? cur.step + 1 : '?';
    const L = [
      `【时间】${when(cur.hour)}　【求生者】${cur.who || ''}　【步骤】第 ${stepNo} 步`,
      `【位置变化】${prev.pos ? `(${Math.round(prev.pos[0])},${Math.round(prev.pos[1])})` : '（开局）'} → (${Math.round((cur.pos || [0, 0])[0])},${Math.round((cur.pos || [0, 0])[1])})`,
      `【动作】${rec.verb || ''}　【结果】${rec.outcome || ''}${rec.reason ? '（' + rec.reason + '）' : ''}　${rec.text || ''}`
    ];
    if (rec.ledger) {
      const ld = rec.ledger;
      if (ld.consume && ld.consume.length) L.push('【消耗账】' + ld.consume.map(x => `${x.label || x.key}${x.qty}${x.unit || ''}`).join('、'));
      if (ld.produce && ld.produce.length) L.push('【产出账】' + ld.produce.map(x => `${x.label || x.key}${x.qty}${x.unit || ''}`).join('、'));
      if (ld.waste && ld.waste.length) L.push('【废料账】' + ld.waste.map(x => `${x.label || x.key}${x.qty}${x.unit || ''}`).join('、'));
    }
    if (rec.state) L.push('【状态变化】' + JSON.stringify(rec.state).slice(0, 400));
    L.push(`【上一步随身】原料：${invText(prev.inventory)}；自制：${invText(prev.crafted)}；随身水：${prev.water_L || 0}L；柴湿：${+(prev.wood_wet || 0).toFixed(2)}`);
    L.push(`【当前随身】原料：${invText(cur.inventory)}；自制：${invText(cur.crafted)}；随身水：${cur.water_L || 0}L；柴湿：${+(cur.wood_wet || 0).toFixed(2)}`);
    L.push(`【上一步原地设施】${structText(prev.structures)}`);
    L.push(`【当前原地设施】${structText(cur.structures)}`);
    return L.join('\n');
  }

  function parse(text) {
    let j = null;
    if (G.SimReferee && typeof G.SimReferee.looseParse === 'function') {
      try { j = G.SimReferee.looseParse(text); } catch { }
    }
    if (!j) { const m = String(text || '').match(/\{[\s\S]*\}/); if (m) try { j = JSON.parse(m[0]); } catch { } }
    const jv = j && (j.判定 || j.verdict);
    const jvs = jv != null ? String(jv).trim() : '';
    const status = /^(错误|wrong)$/i.test(jvs) ? 'wrong' : /^(可疑|doubt|suspicious)$/i.test(jvs) ? 'doubt' : /^(合理|ok|correct)$/i.test(jvs) ? 'ok' : 'doubt';
    return {
      status,
      loc: String((j && (j.位置摘要 || j.locations)) || '').slice(0, 300),
      problem: String((j && (j.问题 || j.problem)) || (j ? '' : '资源监管 AI 没按格式回答：' + String(text || '').slice(0, 120))).slice(0, 300),
      advice: String((j && (j.建议 || j.advice)) || '').slice(0, 300)
    };
  }

  const isBad = r => r.status === 'doubt' || r.status === 'wrong';
  const ready = () => !!(cfg.base && cfg.model && (key || (P() && P().isLocalEndpoint(cfg.base))));
  const strHash = s => { let h = 2166136261; const t = String(s || ''); for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  const ckey = r => (cfg.model || '') + '|' + strHash(caseText(r));

  function enqueue(r) {
    const hit = cache[ckey(r)];
    if (hit) { Object.assign(r, hit, { cached: true }); saveData(); return paint(); }
    if (!cfg.on) { r.status = 'skip'; r.problem = '资源监管已暂停'; saveData(); return paint(); }
    if (!ready()) { r.status = 'skip'; r.problem = '还没填独立模型和 Key（点 ⚙ 设置）'; saveData(); return paint(); }
    r.status = 'queue'; queue.push(r);
    while (queue.length > 30) { const x = queue.shift(); x.status = 'skip'; x.problem = '排队太多，跳过'; }
    saveData(); paint(); pump();
  }

  function caller() {
    const p = P(), base = cfg.base.trim().replace(/\/+$/, ''), local = p.isLocalEndpoint(base);
    return p.makeCaller({ endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model: cfg.model.trim(), apiKey: local ? '' : key, local, maxTokens: 600, thinking: false, temperature: 0 });
  }

  async function pump() {
    if (busy || !P()) return;
    busy = true;
    try {
      while (queue.length) {
        if (!cfg.on || !ready()) break;
        const myGen = gen;
        const r = queue.shift(); r.status = 'checking'; paint();
        try {
          const res = await caller()([{ role: 'system', content: SYS }, { role: 'user', content: caseText(r) }], { maxTokens: 600 });
          if (myGen !== gen) continue;
          calls++; if (res.usage) tokens += (res.usage.prompt_tokens || 0) + (res.usage.completion_tokens || 0);
          Object.assign(r, parse(P().stripThinking(res.text)));
          const ks = Object.keys(cache); if (ks.length > 400) delete cache[ks[0]];
          cache[ckey(r)] = { status: r.status, loc: r.loc, problem: r.problem, advice: r.advice }; save(LS_CACHE, cache);
        } catch (e) { if (myGen !== gen) continue; r.status = 'error'; r.problem = '核对失败：' + String(e.message || e).slice(0, 120); }
        saveData();
        paint();
      }
    } finally { busy = false; }
  }

  if (typeof G.addEventListener === 'function') G.addEventListener('olorua:step', e => {
    const d = e.detail || {};
    const sk = snapKey(d), prev = prevSnap.get(sk) || null;
    const cur = {
      hour: d.hour, step: d.step, who: d.who, pos: d.pos,
      inventory: d.inventory || {}, crafted: d.crafted || {},
      water_L: d.water_L || 0, wood_wet: d.wood_wet || 0,
      structures: d.structures || []
    };
    prevSnap.set(sk, cur);
    latestSnap = { ...cur, log: logOf(d), seed: d.seed, tag: d.tag || '' };
    const r = { id: ++seq, log: latestSnap.log, seed: d.seed, tag: d.tag || '', hour: d.hour, step: d.step, who: d.who, prev, cur, record: d.record || {}, status: 'wait' };
    recs.push(r);
    if (recs.length > 2000) { const i = recs.findIndex(x => !isBad(x)); recs.splice(i < 0 ? 0 : i, 1); }
    saveData();
    if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:resmon-change'));
    enqueue(r);
  });

  /* ---------- 导出 ---------- */
  const curLog = () => pick || (logs.length ? logs[logs.length - 1].id : 0);
  function bugReport(id) {
    const lg = logs.find(x => x.id === id);
    if (!lg) return '还没有资源记录。';
    const all = recs.filter(r => r.log === id), bad = all.filter(isBad).sort((a, b) => (a.step ?? 0) - (b.step ?? 0) || a.id - b.id);
    const L = [
      `# 资源监管 bug 清单 · 第 ${lg.id} 局（种子 ${lg.seed ?? '?'}）`,
      `- 规则标签：${lg.tag || '未知'}　导出时间：${new Date().toLocaleString()}　监管模型：${cfg.model || '未填'}`,
      `- 本局记录 ${all.length} 步：错误 ${all.filter(r => r.status === 'wrong').length}、可疑 ${all.filter(r => r.status === 'doubt').length}、合理 ${all.filter(r => r.status === 'ok').length}`,
      ''
    ];
    if (latestSnap && latestSnap.log === id) {
      const lp = latestSnap.pos || [0, 0];
      L.push('## 当前资源位置台账',
        `- 位置：(${Math.round(lp[0])}, ${Math.round(lp[1])})`,
        `- 随身原料：${invText(latestSnap.inventory)}`,
        `- 随身自制（工具/容器/穿戴/食物）：${invText(latestSnap.crafted)}`,
        `- 随身容器水：${latestSnap.water_L || 0} L`,
        `- 柴湿：${+(latestSnap.wood_wet || 0).toFixed(2)}`,
        `- 原地/营地设施：${structText(latestSnap.structures)}`, '');
    }
    if (!bad.length) L.push('本局没有标成“错误”或“可疑”的资源异常。');
    bad.forEach((r, i) => {
      L.push(`## ${i + 1}. 【${LABEL[r.status]}】第 ${(r.step ?? 0) + 1} 步 · ${when(r.hour)} · ${r.who || ''}`,
        `- 动作：${(r.record && r.record.verb) || ''}（${(r.record && r.record.outcome) || ''}）`,
        `- 位置摘要：${r.loc || '（未填）'}`,
        `- 问题：${r.problem || '（未填）'}`,
        `- 建议：${r.advice || '（未填）'}`, '');
    });
    return L.join('\n');
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch { }
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { } ta.remove(); return ok;
  }

  /* ---------- 界面（右侧栏隐式抽屉，与监管裁判样式统一） ---------- */
  const CSS = `
#resPanel{position:fixed;top:64px;right:12px;bottom:12px;width:min(360px,calc(100vw - 24px));z-index:901;display:flex;flex-direction:column;background:var(--card,#fff);color:var(--ink,#123);border:1px solid var(--line,#ccd);border-radius:12px;box-shadow:var(--shadow,0 8px 24px #0003);font-size:.86rem;line-height:1.5}
#resPanel[hidden],#resTab[hidden]{display:none}
#resPanel .rh{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--line,#ccd)}
#resPanel .rh b{font-size:.95rem}#resPanel .tag{font-size:.72rem;color:var(--mute,#678);border:1px solid var(--line,#ccd);border-radius:6px;padding:0 5px}
#resPanel .rh .sp{flex:1}#resPanel button{font-size:.8rem;padding:2px 8px;cursor:pointer}
#resPanel .cnt{padding:4px 10px;color:var(--mute,#678);font-size:.8rem;border-bottom:1px solid var(--line,#ccd)}
#resPanel .ledger{padding:6px 10px;border-bottom:1px solid var(--line,#ccd);background:var(--sunk,#f4f7fa);font-size:.8rem;max-height:140px;overflow:auto}
#resPanel .set{padding:6px 10px;border-bottom:1px solid var(--line,#ccd);display:flex;flex-direction:column;gap:5px;max-height:46vh;overflow:auto}
#resPanel .set[hidden]{display:none}#resPanel .set label{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#resPanel .set input[type=text],#resPanel .set input[type=password],#resPanel .set select{flex:1;min-width:120px}
#resPanel .lg{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:5px 10px;border-bottom:1px solid var(--line,#ccd)}#resPanel .lg select{flex:1;min-width:140px;font-size:.8rem}
#resPanel .lg .lm{width:100%;color:var(--mute,#678);font-size:.76rem}
#resPanel .list{flex:1;overflow:auto;padding:6px 8px}
#resPanel .it{border-left:3px solid var(--line,#ccd);background:var(--sunk,#f4f7fa);border-radius:6px;padding:6px 8px;margin:0 0 6px}
#resPanel .it.ok{border-left-color:var(--green,#2b7a4b)}#resPanel .it.doubt{border-left-color:var(--gold,#9a6400)}#resPanel .it.wrong{border-left-color:var(--warn,#c4552f)}
#resPanel .bd{display:inline-block;font-size:.72rem;border-radius:5px;padding:0 5px;margin-right:4px;background:var(--line,#ccd)}
#resPanel .ok .bd{background:var(--green-soft,#e3f1e7);color:var(--green,#2b7a4b)}#resPanel .doubt .bd{background:var(--gold-soft,#f8eed8);color:var(--gold,#9a6400)}#resPanel .wrong .bd{background:var(--warn-soft,#fbe9e1);color:var(--warn,#c4552f)}
#resPanel .meta{color:var(--mute,#678);font-size:.76rem}#resPanel .pb{margin-top:3px}#resPanel .empty{color:var(--mute,#678);text-align:center;margin-top:24px}
#resTab{position:fixed;right:0;top:67%;z-index:901;writing-mode:vertical-rl;padding:10px 5px;border:1px solid var(--line,#ccd);border-right:0;border-radius:8px 0 0 8px;background:var(--card,#fff);color:var(--ink,#123);cursor:pointer;font-size:.85rem;box-shadow:var(--shadow,0 4px 12px #0002)}
#resTab .n{writing-mode:horizontal-tb;display:inline-block;margin-top:6px;background:var(--warn,#c4552f);color:#fff;border-radius:9px;padding:0 5px;font-size:.72rem}
@media(max-width:1299px){
  header #resTab{position:static;writing-mode:horizontal-tb;white-space:nowrap;padding:5px 8px;border:1px solid var(--line);border-radius:9px;box-shadow:none}
  #resTab .n{margin:0 0 0 4px}
  #resPanel{top:10px;bottom:10px;right:10px;width:min(390px,calc(100% - 20px))}
}`;

  function build() {
    const stEl = document.createElement('style'); stEl.textContent = CSS; document.head.appendChild(stEl);
    const p = document.createElement('aside'); p.id = 'resPanel'; p.hidden = !cfg.open; p.setAttribute('aria-label', '资源记录 AI');
    p.innerHTML = `<div class="rh"><b>资源记录 AI</b><span class="tag">独立监管</span><span class="sp"></span><button type="button" data-a="set">⚙ 设置</button><button type="button" data-a="hide">收起 ›</button></div>
<div class="set" hidden>
<label><input type="checkbox" data-k="on"> 开启资源 AI 核对（关掉后仍保留本地台账）</label>
<label>来源 <select data-k="prov"><option value="tongji">同济大学 AGI</option><option value="remote">在线 API（DeepSeek 等）</option><option value="ollama">本地 Ollama（免费）</option></select></label>
<label>接口地址 <input type="text" id="resBase" data-k="base"></label>
<label>模型 <input type="text" id="resModel" data-k="model" placeholder="点这里选模型"></label>
<label>独立 Key <input type="password" id="resKey" data-k="key" autocomplete="off"> <button type="button" data-a="test">测试</button></label>
<label><input type="checkbox" data-k="keep"> 记住 Key（仅本机浏览器）</label>
<label><input type="checkbox" data-k="onlyBad"> 只显示可疑和错误</label>
<div><button type="button" data-a="export">导出 JSON</button> <button type="button" data-a="clear">清空列表</button> <button type="button" data-a="forget">忘掉旧结论</button></div>
<div class="msg meta"></div></div>
<div class="cnt"></div>
<div class="ledger"><b>当前资源位置台账</b><div class="ldBody meta">等待第一步结算…</div></div>
<div class="lg"><select data-k="log"></select><button type="button" data-a="copyBugs">复制 bug 清单</button><button type="button" data-a="saveBugs">导出 .md</button><div class="lm"></div></div>
<div class="list"></div>`;
    const tab = document.createElement('button'); tab.type = 'button'; tab.id = 'resTab'; tab.title = '展开资源记录 AI 面板'; tab.setAttribute('role', 'button');
    document.body.append(p, tab);
    el = { p, tab, set: p.querySelector('.set'), cnt: p.querySelector('.cnt'), ld: p.querySelector('.ldBody'), sel: p.querySelector('[data-k="log"]'), lm: p.querySelector('.lg .lm'), list: p.querySelector('.list'), msg: p.querySelector('.msg') };

    const f = k => p.querySelector(`[data-k="${k}"]`);
    for (const k of ['on', 'keep', 'onlyBad']) f(k).checked = !!cfg[k];
    f('base').value = cfg.base; f('model').value = cfg.model; f('key').value = key;
    const syncProv = () => { const b = f('base').value.trim(); f('prov').value = P() && P().isLocalEndpoint(b) ? 'ollama' : /agi\.tongji\.edu\.cn/i.test(b) ? 'tongji' : 'remote'; f('key').disabled = f('prov').value === 'ollama'; };
    const store = () => {
      cfg.on = f('on').checked; cfg.keep = f('keep').checked; cfg.onlyBad = f('onlyBad').checked;
      cfg.base = f('base').value.trim(); cfg.model = f('model').value.trim();
      key = f('key').dataset.providerPending ? '' : f('key').value.trim();
      save(LS_CFG, cfg); if (cfg.keep && key) save(LS_KEY, key); else del(LS_KEY);
      syncProv();
    };
    f('key').addEventListener('input', store);
    f('key').addEventListener('providerselected', store);
    f('prov').addEventListener('change', () => { const v = PROV[f('prov').value]; if (v) { f('base').value = v[0]; f('model').value = v[1]; } store(); });
    for (const k of ['on', 'keep', 'onlyBad', 'base', 'model', 'key']) f(k).addEventListener('change', () => { store(); paint(); });
    f('log').addEventListener('change', () => { pick = +f('log').value || 0; saveData(); paint(); });

    p.addEventListener('click', async e => {
      const a = e.target && e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'set') el.set.hidden = !el.set.hidden;
      else if (a === 'hide') setOpen(false);
      else if (a === 'copyBugs') { const ok = await copyText(bugReport(curLog())); el.lm.textContent = ok ? '已复制资源 bug 清单（可直接贴给 AI 修复）。' : '复制失败，请点“导出 .md”。'; }
      else if (a === 'saveBugs') {
        const md = bugReport(curLog()), lg = logs.find(x => x.id === curLog());
        const url = URL.createObjectURL(new Blob(['\uFEFF' + md], { type: 'text/markdown;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `资源监管bug清单_种子${lg ? lg.seed : 'x'}_${new Date().toISOString().slice(0, 10)}.md`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } else if (a === 'export') {
        const url = URL.createObjectURL(new Blob([JSON.stringify({ 导出时间: new Date().toLocaleString(), 独立模型: cfg.model, 当前台账: latestSnap, 记录: recs }, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = `资源监管记录_${new Date().toISOString().slice(0, 10)}.json`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } else if (a === 'clear') { clearAll(); }
      else if (a === 'forget') { for (const k in cache) delete cache[k]; save(LS_CACHE, cache); el.msg.textContent = '已忘掉旧结论。'; }
      else if (a === 'test') {
        store(); if (!ready()) { el.msg.textContent = '请先填好独立地址、模型和 Key。'; return; }
        el.msg.textContent = '正在测试……';
        try { const res = await caller()([{ role: 'user', content: '只回答：好' }], { maxTokens: 20, json: false }); el.msg.textContent = '连接正常：' + String(P().stripThinking(res.text)).slice(0, 30); }
        catch (err) { el.msg.textContent = '连接失败：' + String(err.message || err).slice(0, 100); }
      }
    });
    tab.addEventListener('click', () => setOpen(true));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el.p.hidden) setOpen(false); });
    syncProv();
    if (G.ModelPicker) try { G.ModelPicker.attach('resModel', 'resBase'); } catch { }
    const narrow = window.matchMedia('(max-width:1299px)');
    function dock() {
      const host = narrow.matches ? document.querySelector('header') : document.body;
      (host || document.body).append(tab);
      setOpen(!narrow.matches && cfg.open, false);
    }
    narrow.addEventListener('change', dock);
    dock();
  }

  function setOpen(v, remember = true) {
    const open = !!v;
    if (open && G.Monitor && typeof G.Monitor.open === 'function') G.Monitor.open(false, false);
    if (remember && !window.matchMedia('(max-width:1299px)').matches) { cfg.open = open; save(LS_CFG, cfg); }
    if (!el) return;
    el.p.hidden = !open; el.tab.hidden = open;
    document.body.classList.toggle('mon-open', open || (document.getElementById('monPanel') && !document.getElementById('monPanel').hidden));
    paint();
  }

  function paint() {
    if (!el) return;
    const n = { ok: 0, doubt: 0, wrong: 0 }; for (const r of recs) if (n[r.status] != null) n[r.status]++;
    const bad = n.doubt + n.wrong;
    el.tab.textContent = '资源记录';
    if (bad) { const sp = document.createElement('span'); sp.className = 'n'; sp.textContent = bad; el.tab.appendChild(sp); }
    el.tab.hidden = cfg.open; el.p.hidden = !cfg.open;
    if (el.p.hidden) return;
    el.cnt.textContent = `合理 ${n.ok} · 可疑 ${n.doubt} · 错误 ${n.wrong}${queue.length ? ` · 排队 ${queue.length}` : ''}　|　调用 ${calls} 次，约 ${tokens} tokens`;
    if (latestSnap) {
      const lp = latestSnap.pos || [0, 0];
      el.ld.textContent = `位置 (${Math.round(lp[0])},${Math.round(lp[1])})｜随身原料：${invText(latestSnap.inventory)}｜自制：${invText(latestSnap.crafted)}｜水：${latestSnap.water_L || 0}L｜柴湿：${+(latestSnap.wood_wet || 0).toFixed(2)}｜原地设施：${structText(latestSnap.structures)}`;
    } else el.ld.textContent = '等待第一步结算…';
    const cur = curLog();
    if (el.sel.options.length !== logs.length || el.sel.dataset.cur != cur || el.sel.dataset.n != recs.length || el.sel.dataset.bad != bad) {
      el.sel.textContent = '';
      if (!logs.length) { const o = document.createElement('option'); o.textContent = '（还没有记录）'; o.value = 0; el.sel.appendChild(o); }
      for (const lg of logs) { const o = document.createElement('option'); const rs = recs.filter(r => r.log === lg.id); o.value = lg.id; o.textContent = `第 ${lg.id} 局 · 种子 ${lg.seed ?? '?'} · ${rs.length} 步 · 问题 ${rs.filter(isBad).length}`; el.sel.appendChild(o); }
      el.sel.value = cur; el.sel.dataset.cur = cur; el.sel.dataset.n = recs.length; el.sel.dataset.bad = bad;
    }
    el.list.textContent = '';
    const show = recs.filter(r => (!cur || r.log === cur) && (!cfg.onlyBad || isBad(r))).slice(-60).reverse();
    if (!show.length) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = recs.length ? '没有可疑或错误的资源记录。' : '开始跑局后，每步资源位置与异常检查都会出现在这里。'; el.list.appendChild(d); return; }
    for (const r of show) {
      const d = document.createElement('div'); d.className = 'it ' + r.status;
      const h = document.createElement('div');
      const bd = document.createElement('span'); bd.className = 'bd'; bd.textContent = LABEL[r.status] + (r.cached ? '（沿用）' : '');
      const m = document.createElement('span'); m.className = 'meta'; m.textContent = `第${(r.step ?? 0) + 1}步 · ${when(r.hour)} · ${r.who || ''}`;
      h.append(bd, m);
      const q = document.createElement('div'); q.textContent = '动作：' + ((r.record && r.record.verb) || '') + '（' + ((r.record && r.record.outcome) || '') + '）';
      d.append(h, q);
      if (r.loc) { const loc = document.createElement('div'); loc.className = 'meta'; loc.textContent = '位置：' + r.loc; d.appendChild(loc); }
      if (r.problem || r.advice) { const pb = document.createElement('div'); pb.className = 'pb'; pb.textContent = (r.problem ? '问题：' + r.problem : '') + (r.advice ? (r.problem ? '　' : '') + '建议：' + r.advice : ''); d.appendChild(pb); }
      el.list.appendChild(d);
    }
  }

  if (G.document) {
    if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', build);
    else build();
  }
  G.ResourceMonitor = { records: () => recs.slice(), logs: () => logs.slice(), bugReport, parse, caseText, open: setOpen, clearAll };
})(globalThis);
