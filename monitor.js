/* 监管裁判（临时模块，2026-12-18 组长要求；裁判完善后下线）。
   做什么：裁判每做一次判定（把求生者的话翻成固定动作，或裁决一个自由做法），这里就请另一个 AI（监管员，用研究者自己填的 Key）
   看一眼这次判定，标成“合理 / 可疑 / 错误”，并写出哪里不对、应该怎么判。监管员只给研究者看，不改任何结算、存档和训练数据。
   数据从哪来：sim/policies.js 和 sim/referee.js 里各有一个 judgeEvent()，把判定广播成网页事件 'olorua:judge'，本文件只监听这个事件。
   bug 清单（12-18 组长：“罗列某一次生存日志里面所有的裁判程序的 bug，然后我转交给修复的 AI”）：面板里选一份生存日志（一局 = 一个岛屿世界，
   按种子区分），点“复制 bug 清单”或“导出 .md”，得到这一局所有“错误 / 可疑”判定的清单：第几步、求生者原话、当时看到的、裁判怎么判、
   错在哪、建议怎么改、可能相关的代码位置。清单是监管员 AI 的初筛，交给修复的 AI 前最好抽查几条。
   显示：每页右侧一个面板，宽屏沿用展开偏好，窄屏默认收起；点“收起”缩成右边一个小标签，再点展开。展开/收起、设置记在本机浏览器。
   Key：只存在本机浏览器（勾“记住 Key”才存），不进存档、记录和导出。
   下线方法：删掉本文件，再删掉 index.html、story.html、multi.html 里的 <script defer src="monitor.js"></script> 一行；
   policies.js / referee.js 里的 judgeEvent() 没人监听时什么也不做，可留可删。 */
(function (G) {
  'use strict';
  if (typeof document === 'undefined') return;
  const LS = 'olorua.monitor.v1', LSK = 'olorua.monitor.key', LSV = 'olorua.monitor.verdicts', LSD = 'olorua.monitor.data.v1';
  const PROV = { tongji: ['https://agi.tongji.edu.cn/v1', 'DeepSeek-V4.1-Flash'], remote: ['https://api.deepseek.com/v1', 'deepseek-chat'], ollama: ['http://127.0.0.1:11434/v1', 'qwen3:8b'] };
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };
  const cfg = Object.assign({ open: true, on: true, base: PROV.tongji[0], model: PROV.tongji[1], fixed: true, free: true, onlyBad: false, keep: false }, load(LS, {}));
  if (!cfg.keep) { try { localStorage.removeItem(LSK); } catch { } }
  let key = ''; try { key = cfg.keep ? (localStorage.getItem(LSK) || '') : ''; } catch { }
  const cache = load(LSV, {});
  let logMap = new WeakMap();
  const recs = [], queue = [], logs = [];
  let pick = 0;   // 选中的生存日志编号；0 = 跟着最新的一局
  let busy = false, seq = 0, calls = 0, tokens = 0, el = null, saveTimer = 0, gen = 0, activeAbort = null;
  const MAX_DATA_BYTES = 1100000;
  function slimRec(r) {
    const o = { id: r.id, at: r.at, status: r.status, run_id: r.run_id, sid: r.sid, step: r.step, seed: r.seed, tag: r.tag, rules_tag: r.rules_tag, log: r.log, who: r.who, hour: r.hour, type: r.type, intent: String(r.intent || '').slice(0, 500), problem: r.problem, advice: r.advice, cached: r.cached, fromLibrary: r.fromLibrary, fromCache: r.fromCache, crafts: r.crafts, tr: r.tr, ruling: r.ruling };
    if (r.thought) o.thought = String(r.thought).slice(0, 300);
    if (r.view) o.view = String(r.view).slice(0, 1200);
    if (r.raw) o.raw = JSON.stringify(r.raw).slice(0, 600);
    return o;
  }
  function pickForSave(arr, cap) {
    if (arr.length <= cap) return arr;
    const bad = arr.filter(isBad).slice(-cap), good = arr.filter(r => !isBad(r));
    return bad.concat(good.slice(-Math.max(0, cap - bad.length))).sort((a, b) => (a.id || 0) - (b.id || 0));
  }
  function saveCacheBounded() {
    const ks = Object.keys(cache);
    if (ks.length > 250) for (const k of ks.slice(0, ks.length - 250)) delete cache[k];
    try { localStorage.setItem(LSV, JSON.stringify(cache)); }
    catch {
      const rem = Object.keys(cache);
      for (const k of rem.slice(0, Math.ceil(rem.length / 2))) delete cache[k];
      try { localStorage.setItem(LSV, JSON.stringify(cache)); } catch { }
    }
  }
  function saveDataNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    try {
      let keepLogs = logs.map(lg => ({ id: lg.id, seed: lg.seed, tag: lg.tag, at: lg.at, first: lg.first, obj: false }));
      let slice = pickForSave(recs, 300).map(slimRec);
      for (let attempt = 0; attempt < 24; attempt++) {
        const json = JSON.stringify({ logs: keepLogs, recs: slice, seq, pick, calls, tokens });
        if (json.length <= MAX_DATA_BYTES || (!slice.length && keepLogs.length <= 1)) {
          try { localStorage.setItem(LSD, json); break; } catch { }
        }
        if (slice.length > 0) {
          const goodIdx = slice.findIndex(x => !isBad(x));
          if (goodIdx >= 0) {
            const bad = slice.filter(isBad), good = slice.filter(x => !isBad(x));
            slice = good.length > 1 ? bad.concat(good.slice(Math.ceil(good.length / 2))).sort((a, b) => (a.id || 0) - (b.id || 0)) : bad;
          } else {
            slice = slice.slice(Math.ceil(slice.length / 2));
          }
        } else if (keepLogs.length > 1) keepLogs = keepLogs.slice(Math.ceil(keepLogs.length / 2));
        else break;
      }
    } catch { }
  }
  function saveData() { if (saveTimer) return; saveTimer = setTimeout(saveDataNow, 250); }
  function loadData() {
    const d = load(LSD, null); if (!d || typeof d !== 'object') return;
    if (Array.isArray(d.logs)) logs.push(...d.logs.map(lg => ({ ...lg, obj: false })));
    if (Array.isArray(d.recs)) recs.push(...d.recs.map(r => {
      if (r.status === 'checking' || r.status === 'queue' || r.status === 'wait') {
        const inferred = r.type || (r.ruling || (r.tr && r.tr.kind !== 'fixed') ? 'free' : 'fixed');
        return { ...r, type: inferred, status: 'skip', problem: r.problem || '页面刷新前尚未完成检查，可点“补查未检查”' };
      }
      return r;
    }));
    if (isFinite(d.seq)) seq = d.seq;
    if (isFinite(d.pick) && (d.pick === 0 || logs.some(x => x.id === d.pick))) pick = d.pick;
    if (isFinite(d.calls)) calls = d.calls;
    if (isFinite(d.tokens)) tokens = d.tokens;
  }
  function clearAll() {
    gen++;
    if (activeAbort) { try { activeAbort.abort(); } catch { } activeAbort = null; }
    for (const r of recs) clearTimeout(r.timer);
    recs.splice(0); queue.splice(0); logs.splice(0); logMap = new WeakMap();
    pick = 0; seq = 0; calls = 0; tokens = 0;
    clearTimeout(saveTimer); saveTimer = 0;
    try { localStorage.removeItem(LSD); } catch { }
    if (el) { el.lm.textContent = ''; el.msg.textContent = ''; }
    paint();
    if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:monitor-change'));
  }
  loadData();
  if (typeof G.addEventListener === 'function') G.addEventListener('pagehide', saveDataNow);
  const LABEL = { wait: '等裁决', queue: '排队中', checking: '检查中', ok: '合理', doubt: '可疑', wrong: '错误', skip: '未检查', error: '出错' };
  const P = () => G.SimPolicies;

  /* ---------- 监管员的提示词 ---------- */
  const SYS = [
    '你是荒岛文字生存模拟 Olorua 的“监管员”，专门检查“裁判”AI 的判定是否合理。你不参与游戏，也不改任何结果，你的意见只给研究者看。',
    '背景：求生者只能用一句话说想做什么。裁判先把这句话翻译成固定动作（走动、前往、走近、采集、喝水、吃、搭集雨器、蒸馏海水、休息、睡觉、等待、说话、给东西）；翻不了就交“自由做法裁决”：从效果基表里挑基的编号和份数，耗时、成功率、产出全部来自基表，再被程序按硬上限截住（被截的地方会列出来）。',
    '项目约定：求生者只知道自己看到的文字，没有的东西不能凭空用，脚边有的原料可以先捡；岛上资源都可以获取，但获取方式不一定容易，难的事应该更久、更难成功；只要是干的木头都能烧；裁判不能编造见闻或数字。',
    '正常设计（不要误判为错误）：① 先走后做——一句话里“先往某方向走 X 米，到达后再观察/检查/采集”时，翻译只先执行 move（带 observeFirst:true）是故意设计，防止人还在远处就原地结算目的地的东西；到达后下一轮会自动重新观察，不叫“漏步骤”。② 内部编号——翻译动作里的 resource（如 R01–R24）和基里的 rid 是只给引擎和日志看的内部字段，不会泄漏给求生者角色，不叫“错误”。③ 自动先捡与跳过已有工具/容器——脚边有缺的原料（含 R01–R24 各类天然植物、石块、贝壳、黏土等）时程序会自动先插一步补采，不算“凭空得物”；身上已有的工具或未明确要求“再做一个”的容器会自动跳过不重做；配方要求“纤维绳”而身上不够时，引擎允许等量消耗天然藤蔓（vine）替代。④ 物理与新机制（sim-rules-2.6.0 至 2.12.0）——湿柴点不着火；卡住的山羊走近 10 米内可宰；穿戴物支持 warm/sun_shade/rainproof/guard，床铺/吊床/地铺/简易枯木睡台（S51，需在遮雨棚旁）支持 sleep_bonus；1 只椰壳碗可摆单碗接雨器（S50），U35 可从可拆集雨设施拆回容器并降容/移除，U36 可把随身水倒入集雨设施，W11 可在清晨把露水挤进集雨设施；S52 蜗牛盖板陷阱在林地夜间或雨天被动捕蜗牛并用 U02 收取；M148 树脂封缝黏土小水罐可盛 0.4L 低温水（不能烧煮）；已审核角色设定（+character-v2）允许影响开局七项身体参数与做法选择，但不绕过材料工具门槛。⑤ 多步顺序链与自然副产物——前一步从地点真实库存扣取进背包，后一步消耗它，不算凭空新增；劈老椰（M17/M18）自然产出两半椰壳碗、椰肉和椰子水。有【程序硬上限截断记录】时以截断后结果为准。',
    '请逐项检查：1. 翻译是否忠实：动作、对象、地点是否与求生者原话一致，有没有漏掉原地该做的步骤或篡改意图。2. 条件是否对得上：材料、工具、地点（岸边/林中）、白天黑夜、天气，和求生者看到的文字是否矛盾。3. 挑的效果基是不是求生者想做的事，份数是否合理。4. 结果是否违背常识或能被钻空子（过快、过易、产出过多、凭空得到东西），或者明显过难、把能做的事判成做不到。5. 理由文字有没有编造。',
    '判定只有三种：“合理”（没发现问题）、“可疑”（可能有问题，需要人看）、“错误”（明确判错）。信息不够时不要判“错误”。',
    '只输出一个 JSON：{"判定":"合理或可疑或错误","问题":"一句话说哪里不对，合理时留空","建议":"应该怎么判，合理时留空"}'
  ].join('\n');

  const when = h => { if (h == null || !isFinite(h)) return ''; try { if (G.SimReview && G.SimReview.hourLabel) return G.SimReview.hourLabel(h); } catch { } const d = Math.floor(h / 24) + 1, m = Math.round((h % 24) * 60); return `第${d}天 ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const TN = { move: '走动', goto: '前往', approach: '走近', forage: '采集', drink: '喝水', eat: '吃', build_collector: '搭集雨器', distill: '蒸馏海水', rest: '休息', sleep: '睡觉', wait: '等待', say: '说话', give: '给东西', improvise: '自由做法' };
  const actText = a => !a ? '' : (TN[a.type] || a.type) + Object.entries(a).filter(([k]) => !['type', 'observeFirst', 'resource'].includes(k)).map(([, v]) => ' ' + (typeof v === 'object' ? JSON.stringify(v) : v)).join('');
  const lean = r => { if (!r) return r; const o = {}; for (const k in r) if (!['from_library', 'ruled_by', 'version'].includes(k)) o[k] = r[k]; return o; };
  const baseText = id => { const E = G.SimEffects, b = E && E.BY_ID && E.BY_ID[id]; if (!b) return id + '（基表里没有）'; return id + ' ' + JSON.stringify(b, (k, v) => typeof v === 'function' ? undefined : v).slice(0, 600); };
  function judgeText(r) {
    if (r.ruling) {
      const u = r.ruling, bs = Array.isArray(u.bases) ? u.bases.map(b => `${b.id}×${b.times || 1}`).join('、') : '';
      return u.feasible === false ? `判做不到：${u.reason || ''}` : `判能做，约 ${u.hours ?? '?'} 小时，成功率 ${u.success ?? '?'}${bs ? '，用 ' + bs : ''}${u.reason ? '。' + u.reason : ''}${r.fromLibrary ? '（做法库里的旧裁决）' : ''}`;
    }
    if (r.tr) return r.tr.kind === 'fixed' ? `翻成固定动作：${actText(r.tr.action)}${r.tr.why ? '（' + r.tr.why + '）' : ''}` : `交自由做法裁决${r.tr.why ? '（' + r.tr.why + '）' : ''}`;
    return '';
  }
  function caseText(r) {
    const stepNo = r.step != null && isFinite(r.step) ? r.step : '?';
    const L = [`【索引】run_id=${r.run_id || (r.seed != null ? 'seed-' + r.seed : '?')} / sid=${r.sid || '?'} / step=${stepNo} / rules_tag=${r.rules_tag || r.tag || '?'}`, `【要检查的】${r.type === 'fixed' ? '固定动作翻译' : '自由做法裁决'}${r.fromLibrary ? '（做法库里已有的旧裁决，本次直接沿用）' : ''}`, `【时间】${when(r.hour)}　【求生者】${r.who || ''}`];
    if (r.view) L.push('【求生者此刻看到的】\n' + String(r.view).slice(0, 2600));
    L.push('【求生者想做】' + (r.intent || ''));
    if (r.thought) L.push('【求生者的想法】' + String(r.thought).slice(0, 300));
    if (r.tr) L.push('【裁判的翻译】' + (r.tr.kind === 'fixed' ? '固定动作 ' + JSON.stringify(r.tr.action) : '交自由做法裁决') + (r.tr.why ? '；理由：' + r.tr.why : ''));
    if (r.ruling) {
      L.push('【裁判的裁决（已按硬上限截过）】' + JSON.stringify(lean(r.ruling)).slice(0, 2200));
      if (Array.isArray(r.ruling.clamped) && r.ruling.clamped.length) L.push('【程序硬上限截断记录】' + r.ruling.clamped.join('；'));
      if (Array.isArray(r.ruling.bases) && r.ruling.bases.length) L.push('【裁决用到的效果基（按执行顺序，前一步产出可供后一步使用）】\n' + r.ruling.bases.map(b => '×' + (b.times || 1) + ' ' + baseText(b.id)).join('\n'));
      if (r.raw) L.push('【裁判原始回答】' + (typeof r.raw === 'string' ? r.raw.slice(0, 1200) : JSON.stringify(r.raw).slice(0, 1200)));
      if (r.fromCache) L.push('（说明：命中本局缓存，沿用了本局前面的裁决）');
    }
    if (r.crafts && r.crafts.length) L.push('【本局已经会做的东西】' + r.crafts.join('、'));
    return L.join('\n');
  }
  function parse(text) {
    const t = String(text || '');
    let j = null;
    if (G.SimReferee && typeof G.SimReferee.looseParse === 'function') {
      try { j = G.SimReferee.looseParse(t); } catch { }
    }
    if (!j) { const m = t.match(/\{[\s\S]*\}/); if (m) try { j = JSON.parse(m[0]); } catch { } }
    if (!j) {
      // 兜底：模型在“问题/建议”里写了未转义的英文双引号导致 JSON.parse 失败时，按字段名锚点抽取
      const vm = t.match(/["']?(?:判定|verdict)["']?\s*[:：]\s*["']?(错误|可疑|合理|wrong|doubt|suspicious|ok|correct)/i);
      if (vm) {
        const grab = (re) => {
          const m = t.match(re);
          return m ? m[1].trim().replace(/\\"/g, '"').replace(/["']?\s*[,}]?\s*$/, '').trim() : '';
        };
        const problem = grab(/["']?(?:问题|problem)["']?\s*[:：]\s*"([\s\S]*?)(?="\s*,\s*["']?(?:建议|advice|判定|verdict)["']?\s*[:：]|"\s*}\s*|$)/i);
        const advice = grab(/["']?(?:建议|advice)["']?\s*[:：]\s*"([\s\S]*?)(?="\s*,\s*["']?(?:问题|problem|判定|verdict)["']?\s*[:：]|"\s*}\s*|$)/i);
        j = { 判定: vm[1], 问题: problem, 建议: advice };
      }
    }
    const jv = j && (j.判定 || j.verdict);
    const jvs = jv != null ? String(jv).trim() : '';
    const status = /^(错误|wrong)$/i.test(jvs) ? 'wrong' : /^(可疑|doubt|suspicious)$/i.test(jvs) ? 'doubt' : /^(合理|ok|correct)$/i.test(jvs) ? 'ok' : 'doubt';
    return { status, problem: String((j && (j.问题 || j.problem)) || (j ? '' : '监管员没按格式回答：' + t.slice(0, 120))).slice(0, 300), advice: String((j && (j.建议 || j.advice)) || '').slice(0, 300) };
  }

  /* ---------- 收判定、排队、检查 ---------- */
  /* 一局 = 一个岛屿世界对象（刷新页面后续跑算新的一段，种子相同）。没有世界对象时按种子分。 */
  function logOf(d) {
    const isObj = !!(d.world && typeof d.world === 'object');
    const tag = d.rules_tag || d.tag || '';
    let lg = isObj ? logMap.get(d.world) : logs.find(x => !x.obj && x.seed === d.seed);
    if (!lg && isObj) {
      lg = [...logs].reverse().find(x => !x.obj && x.seed === d.seed && (x.tag || '') === tag);
      if (lg) { lg.obj = true; logMap.set(d.world, lg); }
    }
    if (!lg) {
      lg = { id: logs.length ? Math.max(...logs.map(x => x.id)) + 1 : 1, seed: d.seed, tag, at: new Date().toLocaleString(), first: d.hour, obj: isObj };
      logs.push(lg); if (isObj) logMap.set(d.world, lg);
    }
    if (tag) lg.tag = tag;
    return lg.id;
  }
  const isBad = r => r.status === 'doubt' || r.status === 'wrong';
  function add(o) {
    const r = { id: ++seq, at: new Date().toLocaleTimeString(), status: 'wait', ...o }; recs.push(r);
    if (recs.length > 3000) { const i = recs.findIndex(x => !isBad(x)); const [old] = recs.splice(i < 0 ? 0 : i, 1); if (old && old.timer) clearTimeout(old.timer); }   // 有问题的判定留着，给 bug 清单用
    saveData();
    if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:monitor-change'));
    return r;
  }
  const meta = d => ({ run_id: d.run_id || (d.seed != null ? 'seed-' + d.seed : ''), sid: d.sid || '', step: d.step, seed: d.seed, tag: d.rules_tag || d.tag || '', rules_tag: d.rules_tag || d.tag || '', log: logOf(d) });
  const strHash = s => { let h = 2166136261; const t = String(s || ''); for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  const ckey = r => (cfg.model || '') + '|' + (r.tag || '') + '|' + r.type + '|' + (r.fromLibrary ? 'L' : '') + '|' + (r.intent || '') + '|' + strHash(r.view) + '|' + strHash((r.crafts || []).join(',')) + '|' + JSON.stringify(r.ruling ? lean(r.ruling) : r.tr && r.tr.action);
  const ready = () => !!(cfg.base && cfg.model && (key || (P() && P().isLocalEndpoint(cfg.base))));
  function enqueue(r, type) {
    r.type = type;
    if ((type === 'fixed' && !cfg.fixed) || (type === 'free' && !cfg.free)) { r.status = 'skip'; r.problem = '这类判定设置为不检查'; saveData(); return paint(); }
    const hit = cache[ckey(r)];
    if (hit) { Object.assign(r, hit, { cached: true }); saveData(); return paint(); }
    if (!cfg.on) { r.status = 'skip'; r.problem = '监管已暂停'; saveData(); return paint(); }
    if (!ready()) { r.status = 'skip'; r.problem = '还没配置监管员（点设置选用主页 API，或展开手动填写）'; saveData(); return paint(); }
    r.status = 'queue'; queue.push(r);
    while (queue.length > 40) { const x = queue.shift(); x.status = 'skip'; x.problem = '排队太多，跳过'; }
    saveData(); paint(); pump();
  }
  function caller() {
    const p = P(), base = cfg.base.trim().replace(/\/+$/, ''), local = p.isLocalEndpoint(base);
    return p.makeCaller({ endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model: cfg.model.trim(), apiKey: local ? '' : key, local, maxTokens: 700, thinking: false, temperature: 0 });
  }
  async function pump() {
    if (busy || !P()) return; busy = true;
    let ctrl = null;
    try {
      while (queue.length) {
        if (!cfg.on || !ready()) break;
        const myGen = gen;
        const r = queue.shift(); r.status = 'checking'; paint();
        ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        activeAbort = ctrl;
        try {
          const callFn = caller();
          const res = await callFn([{ role: 'system', content: SYS }, { role: 'user', content: caseText(r) }], { maxTokens: 700, ...(ctrl ? { signal: ctrl.signal } : {}) });
          if (myGen !== gen) continue;
          calls++; if (res.usage) { tokens += (res.usage.prompt_tokens || 0) + (res.usage.completion_tokens || 0); if (!callFn.local && G.Qwen4Meter) try { G.Qwen4Meter.record(res.usage, { model: cfg.model, local: false }); } catch { } }
          Object.assign(r, parse(P().stripThinking(res.text)));
          cache[ckey(r)] = { status: r.status, problem: r.problem, advice: r.advice }; saveCacheBounded();
        } catch (e) { if (myGen !== gen) continue; r.status = 'error'; r.problem = '这次没能检查：' + String(e.message || e).slice(0, 120); }
        saveData();
        paint();
      }
    } finally { if (activeAbort === ctrl) activeAbort = null; busy = false; }
  }
  G.addEventListener('olorua:judge', e => {
    const d = e.detail || {};
    if (d.kind === 'translate') {
      const r = add({ ...meta(d), who: d.who, hour: d.hour, intent: d.intent, thought: d.thought, view: d.view, tr: { kind: d.result, action: d.action, why: d.why } });
      if (d.result === 'fixed') enqueue(r, 'fixed');
      else { paint(); r.timer = setTimeout(() => { if (r.status === 'wait') enqueue(r, 'free'); }, 90000); }   // 本局已裁决过的做法不会再发裁决，等一会儿只检查翻译
    } else if (d.kind === 'ruling') {
      const lid = logOf(d);
      let r = null;
      for (let i = recs.length - 1; i >= 0; i--) {
        const x = recs[i];
        if (x.status === 'wait' && x.log === lid && x.who === d.who && x.step === d.step && x.intent === d.intent) { r = x; break; }
      }
      if (!r) r = add({ ...meta(d), who: d.who, hour: d.hour, intent: d.intent });
      clearTimeout(r.timer);
      Object.assign(r, { ruling: d.ruling, raw: d.raw, fromLibrary: !!d.fromLibrary, fromCache: !!d.fromCache, crafts: d.crafts || [] });
      enqueue(r, 'free');
    }
  });

  /* ---------- bug 清单（给负责修复的 AI 看） ---------- */
  const stepText = r => r.step != null && isFinite(r.step) ? `第 ${r.step} 步` : '步数不详';
  function bugReport(id) {
    const lg = logs.find(x => x.id === id); if (!lg) return '';
    const all = recs.filter(r => r.log === id), bad = all.filter(isBad).sort((a, b) => (a.step ?? 0) - (b.step ?? 0) || a.id - b.id);
    const n = s => all.filter(r => r.status === s).length, unchecked = all.filter(r => ['skip', 'error', 'wait', 'queue', 'checking'].includes(r.status)).length;
    const L = ['# 裁判 bug 清单（监管员 AI 初筛，待核对）', '',
      `- 生存日志：第 ${lg.id} 局（\`run_id: ${lg.seed != null ? 'seed-' + lg.seed : '?'}\`），种子 ${lg.seed ?? '不详'}，\`rules_tag: ${lg.tag || '不详'}\`，本页开始记录于 ${lg.at}`,
      `- 监管模型：${cfg.model}；导出时间：${new Date().toLocaleString()}`,
      `- 这一局共记下 ${all.length} 次裁判判定：错误 ${n('wrong')}、可疑 ${n('doubt')}、合理 ${n('ok')}、没检查或还在等 ${unchecked}${unchecked ? '（没填 Key、关了这类检查、出错，或同一做法本局已裁决过、正在等；可点“补查未检查”）' : ''}`,
      '- 代码位置（网站仓库）：固定动作翻译 → `sim/policies.js` 的 translatorMessages / parseTranslation / firstFieldAction；自由做法裁决 → `sim/referee.js` 的 refereePrompt / normalize / HARD，效果基 → `sim/effects.js`（按编号找）。',
      '- 修复要求：数字只能改在效果基表或 HARD 里，裁判不许编数字；改了规则或感知文字要同时升规则号，并记进 `1_说明文档/改动记录.md`。', ''];
    if (!bad.length) L.push('这一局没有标成“错误”或“可疑”的判定。');
    bad.forEach((r, i) => {
      L.push(`## ${i + 1}. 【${LABEL[r.status]}】${stepText(r)} · ${when(r.hour)} · ${r.type === 'fixed' ? '固定动作翻译' : '自由做法裁决'}${r.cached ? '（沿用之前同样判定的结论）' : ''}`, '');
      L.push(`- 索引键：\`run_id=${r.run_id || (r.seed != null ? 'seed-' + r.seed : '?')}\` / \`sid=${r.sid || '?'}\` / \`step=${r.step ?? '?'}\` / \`rules_tag=${r.rules_tag || r.tag || '?'}\``);
      L.push(`- 求生者原话：${r.intent || '（没有）'}`);
      if (r.thought) L.push(`- 求生者的想法：${String(r.thought).slice(0, 200)}`);
      if (r.view) L.push(`- 求生者当时看到的（节选）：${String(r.view).replace(/\s+/g, ' ').slice(0, 400)}`);
      L.push(`- 裁判怎么判：${judgeText(r)}`);
      if (r.tr && r.tr.kind === 'fixed') L.push('- 翻译结果：`' + JSON.stringify(r.tr.action) + '`');
      if (r.ruling) {
        L.push('- 裁决（程序截过之后）：`' + JSON.stringify(lean(r.ruling)).slice(0, 1500) + '`');
        if (Array.isArray(r.ruling.clamped) && r.ruling.clamped.length) L.push('- 被程序截掉的：' + r.ruling.clamped.join('；'));
        if (Array.isArray(r.ruling.bases) && r.ruling.bases.length) L.push('- 用到的效果基：' + r.ruling.bases.map(b => { const e = G.SimEffects && G.SimEffects.BY_ID[b.id]; return `${b.id}${e ? ' ' + e.name : ''}×${b.times || 1}`; }).join('、'));
      }
      L.push(`- 错在哪：${r.problem || '（监管员没写）'}`, `- 建议怎么改：${r.advice || '（监管员没写）'}`, '');
    });
    return L.join('\n');
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch { }
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { } ta.remove(); return ok;
  }
  const curLog = () => pick || (logs.length ? logs[logs.length - 1].id : 0);

  /* ---------- 界面 ---------- */
  const CSS = `
#monPanel{position:fixed;top:64px;right:12px;bottom:12px;width:min(360px,calc(100vw - 24px));z-index:900;display:flex;flex-direction:column;background:var(--card,#fff);color:var(--ink,#123);border:1px solid var(--line,#ccd);border-radius:var(--radius,6px);box-shadow:0 4px 16px #0000001a;font-size:.86rem;line-height:1.5}
:root[data-theme="cyber"] #monPanel{background:rgba(4,12,28,.93);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#monPanel[hidden],#monTab[hidden]{display:none}
#monPanel .mh{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--line,#ccd)}
#monPanel .mh b{font-size:.93rem}#monPanel .tag{font-size:.74rem;color:var(--mute,#678)}
#monPanel .mh .sp{flex:1}#monPanel button{font-size:.8rem;padding:2px 8px;cursor:pointer;border-radius:4px}
#monPanel .cnt{padding:4px 10px;color:var(--mute,#678);font-size:.8rem;border-bottom:1px solid var(--line,#ccd)}
#monPanel .set{padding:6px 10px;border-bottom:1px solid var(--line,#ccd);display:flex;flex-direction:column;gap:5px;max-height:48vh;overflow:auto}
#monPanel .set[hidden]{display:none}#monPanel .set label{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#monPanel .set input[type=text],#monPanel .set input[type=password],#monPanel .set select{flex:1;min-width:120px}
#monPanel .list{flex:1;overflow:auto;padding:6px 8px}
#monPanel .lg{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:5px 10px;border-bottom:1px solid var(--line,#ccd)}#monPanel .lg select{flex:1;min-width:150px;font-size:.8rem}
#monPanel .lg .lm{width:100%;color:var(--mute,#678);font-size:.76rem}
#monPanel .it{border-left:3px solid var(--line,#ccd);background:var(--sunk,#f4f7fa);border-radius:6px;padding:6px 8px;margin:0 0 6px}
#monPanel .it.ok{border-left-color:var(--green,#2b7a4b)}#monPanel .it.doubt{border-left-color:var(--gold,#9a6400)}#monPanel .it.wrong{border-left-color:var(--warn,#c4552f)}
#monPanel .bd{display:inline-block;font-size:.72rem;border-radius:5px;padding:0 5px;margin-right:4px;background:var(--line,#ccd)}
#monPanel .ok .bd{background:var(--green-soft,#e3f1e7);color:var(--green,#2b7a4b)}#monPanel .doubt .bd{background:var(--gold-soft,#f8eed8);color:var(--gold,#9a6400)}#monPanel .wrong .bd{background:var(--warn-soft,#fbe9e1);color:var(--warn,#c4552f)}
#monPanel .meta{color:var(--mute,#678);font-size:.76rem}#monPanel .pb{margin-top:3px}#monPanel .empty{color:var(--mute,#678);text-align:center;margin-top:30px}
#monTab{position:fixed;right:0;top:45%;z-index:900;writing-mode:vertical-rl;padding:10px 5px;border:1px solid var(--line,#ccd);border-right:0;border-radius:8px 0 0 8px;background:var(--card,#fff);color:var(--ink,#123);cursor:pointer;font-size:.85rem;box-shadow:var(--shadow,0 4px 12px #0002)}
#monTab .n{writing-mode:horizontal-tb;display:inline-block;margin-top:6px;background:var(--warn,#c4552f);color:var(--acc-ink,#fff);border-radius:var(--radius,3px);padding:0 5px;font-size:.72rem;font-weight:700}
@media (min-width:1300px) and (max-width:1599px){body.mon-open:not(.res-open){padding-right:380px}}
@media (min-width:1600px){body.mon-open{padding-right:380px}}
@media(max-width:1299px){
  header #monTab{position:static;writing-mode:horizontal-tb;white-space:nowrap;padding:5px 8px;border:1px solid var(--line);border-radius:9px;box-shadow:none}
  #monTab .n{margin:0 0 0 4px}
  #monPanel{top:10px;bottom:10px;right:10px;width:min(390px,calc(100% - 20px));overflow:hidden}
  #monPanel .mh{flex-shrink:0;background:var(--card)}
  #monPanel .set{flex-shrink:0;max-height:42dvh}
  #monPanel .list{flex:1;min-height:0;overflow:auto}
  #monPanel button{min-height:34px}
}
@media(max-width:1100px){
  :root body>header:has(#monTab):not(:has(#resTab)){grid-template-columns:minmax(0,1fr) auto auto}
  :root body>header:has(#monTab):not(:has(#resTab)) #monTab{grid-area:1/2}
  :root body>header:has(#monTab):not(:has(#resTab)) .uiWrap{grid-area:1/3}
  :root body>header:has(#resTab):has(#monTab){grid-template-columns:minmax(0,1fr) auto auto auto}
  :root body>header:has(#resTab):has(#monTab) #resTab{grid-area:1/2}
  :root body>header:has(#resTab):has(#monTab) #monTab{grid-area:1/3}
  :root body>header:has(#resTab):has(#monTab) .uiWrap{grid-area:1/4}
}`;
  function build() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const p = document.createElement('aside'); p.id = 'monPanel'; p.hidden = true; p.setAttribute('aria-label', '监管裁判');
    p.innerHTML = `<div class="mh"><b>监管裁判</b><span class="tag" title="裁判完善后会下线">临时</span><span class="sp"></span><button type="button" data-a="set" title="监管员的连接和选项">设置</button><button type="button" data-a="hide" title="收起到右边，随时可以再展开">收起</button></div>
<div class="set" hidden>
<label><input type="checkbox" data-k="on"> 开启监管（关掉后不再调用监管员）</label>
<label>模型 <input type="text" id="monModel" data-k="model" placeholder="点这里选模型"> <button type="button" data-a="test">测试</button></label>
<details><summary>手动填写 Key / 改来源或地址</summary>
<label>来源 <select data-k="prov"><option value="tongji">同济大学 AGI</option><option value="remote">在线 API（DeepSeek 等）</option><option value="ollama">本地 Ollama（免费）</option></select></label>
<label>接口地址 <input type="text" id="monBase" data-k="base"></label>
<label>Key <input type="password" id="monKey" data-k="key" autocomplete="off"></label>
<label><input type="checkbox" data-k="keep"> 记住 Key（仅本机浏览器）</label>
</details>
<label><input type="checkbox" data-k="fixed"> 检查固定动作翻译（每步一次，调用较多）</label>
<label><input type="checkbox" data-k="free"> 检查自由做法裁决</label>
<label><input type="checkbox" data-k="onlyBad"> 只显示可疑和错误</label>
<div><button type="button" data-a="export">导出记录</button> <button type="button" data-a="clear">清空列表</button> <button type="button" data-a="forget" title="清空检查结果缓存，下次遇到相同情况会重新调用 AI 检查（不删当前列表）">清空缓存</button></div>
<div class="msg meta"></div></div>
<div class="cnt"></div>
<div class="lg"><select data-k="log" title="选一份生存日志（一局）"></select><button type="button" data-a="copyBugs" title="复制这一局所有错误和可疑判定的清单，直接贴给修复的 AI">复制 bug 清单</button><button type="button" data-a="saveBugs">导出 .md</button><button type="button" data-a="recheck" title="这一局里没检查的判定（没填 Key、出错等）现在补查">补查未检查</button><div class="lm"></div></div>
<div class="list"></div>`;
    const tab = document.createElement('button'); tab.type = 'button'; tab.id = 'monTab'; tab.title = '展开监管裁判面板'; tab.setAttribute('aria-expanded', 'false');
    document.body.append(p, tab);
    el = { p, tab, sel: p.querySelector('[data-k="log"]'), lm: p.querySelector('.lg .lm'), set: p.querySelector('.set'), list: p.querySelector('.list'), cnt: p.querySelector('.cnt'), msg: p.querySelector('.msg') };
    const f = k => p.querySelector(`[data-k="${k}"]`);
    for (const k of ['on', 'keep', 'fixed', 'free', 'onlyBad']) f(k).checked = !!cfg[k];
    f('base').value = cfg.base; f('model').value = cfg.model; f('key').value = key;
    const syncProv = () => { const b = f('base').value.trim(); f('prov').value = P() && P().isLocalEndpoint(b) ? 'ollama' : /agi\.tongji\.edu\.cn/i.test(b) ? 'tongji' : 'remote'; f('key').disabled = f('prov').value === 'ollama'; };
    const store = () => { cfg.base = f('base').value.trim(); cfg.model = f('model').value.trim(); key = f('key').dataset.providerPending ? '' : f('key').value.trim(); for (const k of ['on', 'keep', 'fixed', 'free', 'onlyBad']) cfg[k] = f(k).checked; save(LS, cfg); try { if (cfg.keep && key) localStorage.setItem(LSK, key); else localStorage.removeItem(LSK); } catch { } };
    p.addEventListener('change', e => { const k = e.target.dataset.k; if (k === 'log') { const lastId = logs.length ? logs[logs.length - 1].id : 0; pick = +e.target.value === lastId ? 0 : +e.target.value; saveData(); return paint(); } if (k === 'prov' && !e.target.dataset.apiProfileApplying) { const v = PROV[e.target.value]; if (v) { f('base').value = v[0]; f('model').value = v[1]; } } store(); syncProv(); if (k === 'onlyBad') paint(); if (k === 'on' && cfg.on) pump(); });
    f('key').addEventListener('input', store);
    f('key').addEventListener('providerselected', store);
    p.addEventListener('click', async e => {
      const a = e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'set') el.set.hidden = !el.set.hidden;
      else if (a === 'hide') { setOpen(false); tab.focus(); }
      else if (a === 'copyBugs' || a === 'saveBugs') {
        const id = curLog(); if (!id) { el.lm.textContent = '还没有生存日志：开始跑局后才有。'; return; }
        const t = bugReport(id), nb = recs.filter(r => r.log === id && isBad(r)).length;
        if (a === 'copyBugs') el.lm.textContent = (await copyText(t)) ? `已复制第 ${id} 局的 bug 清单（${nb} 条），可以直接贴给修复的 AI。` : '浏览器不让复制，请点“导出 .md”。';
        else { const lg = logs.find(x => x.id === id); const url = URL.createObjectURL(new Blob(['\uFEFF' + t], { type: 'text/markdown;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = `裁判bug清单_第${id}局_种子${lg && lg.seed != null ? lg.seed : ''}.md`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000); el.lm.textContent = `已导出第 ${id} 局的 bug 清单（${nb} 条）。`; }
      }
      else if (a === 'recheck') {
        const id = curLog(), todo = recs.filter(r => r.log === id && (r.status === 'skip' || r.status === 'error') && r.type);
        if (!ready()) { el.lm.textContent = '先打开设置并选用主页 API（或展开手动填写）。'; return; }
        if (!cfg.on) { el.lm.textContent = '监管已暂停，先在设置里打开。'; return; }
        for (const r of todo) { r.status = 'wait'; r.problem = ''; r.advice = ''; enqueue(r, r.type); }
        el.lm.textContent = todo.length ? `已把 ${todo.length} 条加进检查队列。` : '这一局没有未检查的判定。';
      }
      else if (a === 'clear') { if (!recs.length && !logs.length) return; if (!confirm('清空列表和已保存的监管裁判记录？')) return; clearAll(); }
      else if (a === 'forget') { for (const k in cache) delete cache[k]; save(LSV, cache); el.msg.textContent = '已忘掉旧结论。'; }
      else if (a === 'export') {
        if (!recs.length) { el.msg.textContent = '还没有记录可导出。'; return; }
        const out = recs.map(r => ({ run_id: r.run_id || (r.seed != null ? 'seed-' + r.seed : ''), sid: r.sid || '', step: r.step, rules_tag: r.rules_tag || r.tag || '', 时间: when(r.hour), 求生者: r.who, 类型: r.type === 'fixed' ? '固定动作翻译' : '自由做法裁决', 想做: r.intent, 裁判: judgeText(r), 裁决: r.ruling ? lean(r.ruling) : undefined, 监管结论: LABEL[r.status], 问题: r.problem || '', 建议: r.advice || '' }));
        const url = URL.createObjectURL(new Blob([JSON.stringify({ 导出时间: new Date().toLocaleString(), 监管模型: cfg.model, 记录: out }, null, 2)], { type: 'application/json;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `监管裁判记录_${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
        el.msg.textContent = `已导出 ${out.length} 条监管裁判记录。`;
      } else if (a === 'test') {
        store(); if (!ready()) { el.msg.textContent = '请先填好地址、模型和 Key。'; return; }
        if (!P()) { el.msg.textContent = '缺少策略模块 SimPolicies。'; return; }
        const btn = p.querySelector('[data-a="test"]'); if (btn) btn.disabled = true;
        el.msg.textContent = '正在测试……';
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : 0;
        try { const res = await caller()([{ role: 'user', content: '只回答：好' }], { maxTokens: 20, json: false, ...(ctrl ? { signal: ctrl.signal } : {}) }); el.msg.textContent = '连接正常：' + String(P().stripThinking(res.text)).slice(0, 30); }
        catch (err) { el.msg.textContent = (err && err.name === 'AbortError') ? '连接超时（15s）' : '连接失败：' + String(err.message || err).slice(0, 100); }
        finally { if (timer) clearTimeout(timer); if (btn) btn.disabled = false; }
      }
    });
    tab.setAttribute('aria-controls', 'monPanel');
    tab.addEventListener('click', () => { setOpen(true); p.querySelector('[data-a="hide"]').focus(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !el.p.hidden && !e.defaultPrevented && !document.querySelector('dialog[open]')) { setOpen(false); tab.focus(); }
    });
    syncProv();
    if (G.ModelPicker) try { G.ModelPicker.attach('monModel', 'monBase'); } catch { }
    const narrow = window.matchMedia('(max-width:1299px)');
    function dock() {
      const host = narrow.matches ? document.querySelector('header') : document.body;
      (host || document.body).append(tab);
      setOpen(!narrow.matches && cfg.open, false);
    }
    narrow.addEventListener('change', dock);
    dock();
  }
  function setOpen(value, remember = true) {
    const open = !!value;
    const isNarrow = window.matchMedia('(max-width:1299px)').matches;
    const needMutex = window.matchMedia('(max-width:1599px)').matches;
    if (open && needMutex && G.ResourceMonitor && typeof G.ResourceMonitor.open === 'function') {
      try { G.ResourceMonitor.open(false, false); } catch { }
    }
    if (!open && el.p.contains(document.activeElement)) { try { el.tab.focus(); } catch { } }
    if (remember && !isNarrow) {
      cfg.open = open;
      save(LS, cfg);
    }
    el.p.hidden = !open;
    el.tab.hidden = open;
    el.tab.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('mon-open', open);
    paint();
  }
  function openSettings() {
    setOpen(true);
    if (el && el.set) el.set.hidden = false;
  }
  function paint() {
    if (!el) return;
    const n = { ok: 0, doubt: 0, wrong: 0 }; for (const r of recs) if (n[r.status] != null) n[r.status]++;
    const bad = n.doubt + n.wrong;
    el.tab.textContent = '监管裁判'; if (bad) { const s = document.createElement('span'); s.className = 'n'; s.textContent = bad; el.tab.appendChild(s); }
    el.tab.setAttribute('aria-label', bad ? `监管裁判（${bad} 条异常）` : '监管裁判');
    if (el.p.hidden) return;
    const cur = curLog();
    if (el.sel.dataset.logs != logs.length || el.sel.dataset.cur != cur || el.sel.dataset.n != recs.length || el.sel.dataset.bad != bad) {
      el.sel.textContent = '';
      if (!logs.length) { const o = document.createElement('option'); o.textContent = '（还没有生存日志）'; o.value = 0; el.sel.appendChild(o); }
      const byLog = new Map();
      for (const r of recs) {
        const x = byLog.get(r.log) || { total: 0, bad: 0 };
        x.total++; if (isBad(r)) x.bad++; byLog.set(r.log, x);
      }
      for (const lg of logs) { const o = document.createElement('option'); const st = byLog.get(lg.id) || { total: 0, bad: 0 }; o.value = lg.id; o.textContent = `第 ${lg.id} 局 · 种子 ${lg.seed ?? '?'} · ${st.total} 次判定 · 问题 ${st.bad}${lg.id === logs.length ? '（最新）' : ''}`; el.sel.appendChild(o); }
      el.sel.value = cur; el.sel.dataset.logs = logs.length; el.sel.dataset.cur = cur; el.sel.dataset.n = recs.length; el.sel.dataset.bad = bad;
    }
    el.cnt.textContent = `合理 ${n.ok} · 可疑 ${n.doubt} · 错误 ${n.wrong}${queue.length ? ` · 排队 ${queue.length}` : ''}　|　本页监管调用 ${calls} 次，约 ${tokens} tokens`;
    const follow = el.list.scrollTop < 30;
    el.list.textContent = '';
    const show = recs.filter(r => (!cur || r.log === cur) && (!cfg.onlyBad || r.status === 'doubt' || r.status === 'wrong')).slice(-80).reverse();
    if (!show.length) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = recs.length ? '没有可疑或错误的判定。' : (ready() ? '还没有判定。开始跑局后，裁判的每次判定都会出现在这里。' : '点设置，填监管员的模型和 Key。开始跑局后，裁判的每次判定会出现在这里。'); el.list.appendChild(d); return; }
    for (const r of show) {
      const d = document.createElement('div'); d.className = 'it ' + r.status;
      const h = document.createElement('div'); const bd = document.createElement('span'); bd.className = 'bd'; bd.textContent = LABEL[r.status] + (r.cached ? '（沿用）' : r.fromCache ? '（本局缓存）' : '');
      const m = document.createElement('span'); m.className = 'meta'; m.textContent = [r.log ? `第${r.log}局 ${stepText(r)}` : '', when(r.hour), r.who, r.type === 'fixed' ? '翻译' : r.type === 'free' ? '自由做法' : ''].filter(Boolean).join(' · ');
      h.append(bd, m);
      const q = document.createElement('div'); q.textContent = '想做：' + (r.intent || '');
      const j = document.createElement('div'); j.className = 'meta'; j.textContent = '裁判：' + judgeText(r);
      d.append(h, q, j);
      if (r.problem || r.advice) { const pb = document.createElement('div'); pb.className = 'pb'; pb.textContent = (r.problem ? '问题：' + r.problem : '') + (r.advice ? (r.problem ? '　' : '') + '建议：' + r.advice : ''); d.appendChild(pb); }
      el.list.appendChild(d);
    }
    if (follow) el.list.scrollTop = 0;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  G.Monitor = { records: () => recs.slice(), logs: () => logs.slice(), bugReport, open: setOpen, openSettings, clearAll };
})(globalThis);
