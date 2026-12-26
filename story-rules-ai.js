/* 规则栏 AI 优化表达 + 全屏流式对峙工作台（story-rules-ai.js）。
   复用求生者 Agent 当前连接（G.MultiUI.conn()），不另存 Key，不改任何模拟规则或结算。
   - 一键“AI 优化表达”：只优化勾选的规则（未勾选则优化全部非空规则），可反复优化，支持撤销。
   - “与优化 AI 对峙”：全屏流式对话，支持思考过程折叠、实时输入/输出 token 估算、停止生成、
     上翻阅读不强制拉回；点击“应用对话最新规则”可跨多轮对话回溯并应用商定的某 X 条规则（带撤销）。 */
(function (G) {
  'use strict';
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  const SR = () => G.StoryRules;
  const estTok = s => {
    const str = String(s || ''); if (!str) return 0;
    let cjk = 0;
    for (let i = 0; i < str.length; i++) if (str.charCodeAt(i) > 127) cjk++;
    return Math.ceil(cjk * 0.9 + (str.length - cjk) * 0.28);
  };

  const CSS = `
#rulesList .ruleSel{margin:7px 2px 0 0;cursor:pointer;flex:0 0 auto}
#ruleAiDialog{box-sizing:border-box;width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;margin:0;padding:0;border:0;background:var(--bg,#0f1614);color:var(--ink,#e8f0ec);display:flex;flex-direction:column}
#ruleAiDialog:not([open]){display:none!important}
#ruleAiDialog::backdrop{background:rgba(0,0,0,.65)}
#ruleAiDialog header{display:flex;align-items:center;gap:10px;padding:12px 18px;border-bottom:1px solid var(--line,#2e3c38);background:var(--card,#141d1a);flex-shrink:0}
#ruleAiDialog header strong{font-size:1.02rem;flex:1}
#ruleAiDialog header button{padding:5px 12px}
#ruleAiMsgs{flex:1;overflow:auto;padding:18px max(18px,calc((100vw - 880px)/2));display:flex;flex-direction:column;gap:14px}
#ruleAiMsgs .msg{padding:12px 14px;border-radius:8px;line-height:1.68;white-space:pre-wrap;word-break:break-word;border:1px solid var(--line,#2e3c38);background:var(--card,#141d1a)}
#ruleAiMsgs .msg.user{align-self:flex-end;max-width:85%;background:var(--acc-soft,rgba(45,157,120,.15));border-color:var(--acc,#2d9d78)}
#ruleAiMsgs .msg.assistant{align-self:stretch}
#ruleAiMsgs .msg .who{font-size:.78rem;color:var(--mute,#8aa);margin-bottom:4px;font-weight:600}
#ruleAiMsgs .msg details.rthink{margin:0 0 8px;padding:6px 10px;border:1px dashed var(--line,#3a4a45);border-radius:6px;background:var(--sunk,rgba(0,0,0,.15));font-size:.84rem;color:var(--mute,#9ab)}
#ruleAiMsgs .msg details.rthink summary{cursor:pointer}
#ruleAiMsgs .msg .rjson-note{margin-top:8px;padding:6px 10px;border-radius:6px;background:var(--sunk,rgba(255,255,255,.04));border:1px solid var(--line,#2e3c38);font-size:.82rem;color:var(--mute,#9ab);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#ruleAiToBottom{align-self:flex-end;margin:0 max(18px,calc((100vw - 880px)/2)) 6px 0;flex-shrink:0;z-index:2;border:1px solid var(--acc,#2d9d78);background:var(--card,#141d1a);color:var(--acc,#5bd1a2);border-radius:6px;padding:4px 12px;font-size:.82rem}
#ruleAiToBottom[hidden]{display:none!important}
#ruleAiForm{flex-shrink:0;padding:12px max(18px,calc((100vw - 880px)/2)) 16px;border-top:1px solid var(--line,#2e3c38);background:var(--card,#141d1a);display:flex;flex-direction:column;gap:8px}
#ruleAiForm textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:68px;max-height:200px;font:inherit;line-height:1.55;padding:9px 11px;border-radius:6px;border:1px solid var(--line,#354844);background:var(--bg,#0f1614);color:var(--ink,#e8f0ec)}
#ruleAiForm .bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#ruleAiForm .quick{display:flex;gap:6px;flex-wrap:wrap}
#ruleAiForm .quick button{font-size:.8rem;padding:3px 9px}
#ruleAiStatus{font-size:.82rem;color:var(--mute,#9ab);font-variant-numeric:tabular-nums}`;

  const history = [];
  const undoStack = [];
  let dlg = null, busy = false, optBusy = false, abortCtrl = null, tokTotal = { p: 0, c: 0 };

  function getConn() {
    if (!G.MultiUI || typeof G.MultiUI.conn !== 'function') return null;
    return G.MultiUI.conn();
  }

  function ruleTargets() {
    const rApi = SR();
    const raw = rApi.rawList();
    const sel = rApi.selectedIndices();
    if (sel.length) return sel.map(i => ({ num: i + 1, index: i, text: String(raw[i] || '') }));
    return raw.map((t, i) => ({ num: i + 1, index: i, text: String(t || '') })).filter(x => x.text.trim());
  }

  function sysPrompt(targets, allRules, mode) {
    const allText = allRules.length
      ? allRules.map((t, i) => `第 ${i + 1} 条：${String(t || '').trim() || '（空）'}`).join('\n')
      : '（当前规则栏为空）';
    const tgtText = targets.length
      ? targets.map(x => `第 ${x.num} 条：${x.text.trim() || '（空）'}`).join('\n')
      : '（未指定特定条目）';
    const base = [
      '你是荒岛文字生存模拟 Olorua 的「规则表达优化师」（提示词加强助手）。',
      '你的任务是把研究者写给求生者 AI 的大白话规则，润色得更清晰、具体、可执行、少歧义、优先级明确，同时**绝对忠实于研究者的原意**，不得偷偷塞入不存在的游戏数值或内部编号（如 S53/W12/R01）。',
      '当前全部规则：\n' + allText,
      '本次重点针对的规则：\n' + tgtText,
      '返回格式要求：给出简洁说明 + 一个标准 ```json 代码块，格式为：',
      '```json\n{"updates":[{"index":1,"text":"优化后的第 1 条规则完整正文"}]}\n```',
      '其中 index 为 1 起始的规则序号（如果想新增一条规则，index 可写现有总条数+1）。'
    ];
    if (mode === 'oneshot') base.push('本次为一键优化：请直接返回简洁理由和 ```json 代码块，只改本次重点针对的规则，不要多余寒暄。');
    else base.push('本次为自由对峙模式：你可以和研究者反复讨论、反问漏洞、给出多版对比；**每次给出修改建议或定稿时，都必须附带一个完整可应用的 ```json 代码块**，只含本次要更新的规则条目。');
    return base.join('\n\n');
  }

  function extractJsonUpdates(text) {
    const s = String(text || '');
    const blocks = [];
    const re = /```(?:json)?\s*([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(s)) !== null) blocks.push(m[1]);
    if (!blocks.length) {
      let start = -1, depth = 0, inStr = false, esc = false;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\' && inStr) { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{') { if (depth === 0) start = i; depth++; }
        else if (ch === '}' && depth > 0) {
          depth--;
          if (depth === 0 && start >= 0) { blocks.push(s.slice(start, i + 1)); start = -1; }
        }
      }
    }
    const found = [];
    for (const blk of blocks) {
      try {
        const j = JSON.parse(blk.trim().replace(/,\s*([}\]])/g, '$1'));
        if (j && Array.isArray(j.updates) && j.updates.length) {
          for (const u of j.updates) {
            if (!u || typeof u.text !== 'string' || !u.text.trim()) continue;
            const n = Number(u.index);
            found.push({ index: Number.isInteger(n) && n >= 1 ? n - 1 : -1, text: u.text.trim() });
          }
        } else if (j && Array.isArray(j.rules) && j.rules.length) {
          j.rules.forEach((t, k) => {
            if (typeof t === 'string' && t.trim()) found.push({ index: k, text: t.trim() });
          });
        } else if (j && typeof j.text === 'string' && j.text.trim()) {
          const n = Number(j.index);
          found.push({ index: Number.isInteger(n) && n >= 1 ? n - 1 : -1, text: j.text.trim() });
        }
      } catch { }
    }
    return found;
  }

  function syncUndoBtns() {
    const empty = !undoStack.length;
    if ($('ruleAiUndo')) $('ruleAiUndo').hidden = empty;
    if ($('ruleAiOptUndo')) $('ruleAiOptUndo').hidden = empty;
  }

  function undoLast(statusEl) {
    if (!undoStack.length) return;
    SR().restoreSnapshot(undoStack.pop());
    syncUndoBtns();
    if (statusEl) statusEl.textContent = '已撤销上次应用的规则修改。';
  }

  function applyUpdatesWithUndo(updates, statusEl) {
    if (!updates || !updates.length) {
      if (statusEl) statusEl.textContent = '没有找到可应用的规则 JSON（需含 updates 数组）。';
      return false;
    }
    const rApi = SR();
    undoStack.push(rApi.snapshot());
    if (undoStack.length > 20) undoStack.shift();
    const applied = rApi.applyUpdates(updates);
    syncUndoBtns();
    if (statusEl) statusEl.textContent = applied.length ? `已应用第 ${applied.join('、')} 条规则（不满意可继续优化或点“撤销”）。` : '没有可写入的规则内容。';
    return applied.length > 0;
  }

  async function streamChat(conn, messages, opts) {
    const kaDone = G.KeepAlive && typeof G.KeepAlive.begin === 'function' ? G.KeepAlive.begin() : null;
    const isTongji = (() => { try { return new URL(conn.endpoint).hostname === 'agi.tongji.edu.cn'; } catch { return false; } })();
    const local = !!conn.local;
    const headers = { 'Content-Type': 'application/json' };
    if (conn.apiKey) headers.Authorization = 'Bearer ' + conn.apiKey;
    const body = { model: conn.model, messages, stream: true, temperature: local ? 0.7 : 0.4 };
    if (!local) body.stream_options = { include_usage: true };
    if (isTongji && !conn.thinking) { body.reasoning_effort = 'none'; body.chat_template_kwargs = { enable_thinking: false }; }
    try {
      const resp = await fetch(conn.endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: opts && opts.signal });
      if (!resp.ok) throw Error('HTTP ' + resp.status);
      const ctype = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || '';
      if (/application\/json/i.test(ctype) || !resp.body || typeof resp.body.getReader !== 'function') {
        const j = await resp.json();
        const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
        const text = msg.content || '', reasoning = msg.reasoning_content || msg.reasoning || '';
        return { text, reasoning, usage: j.usage || null };
      }
      const reader = resp.body.getReader(), decoder = new TextDecoder('utf-8');
      let buf = '', text = '', reasoning = '', usage = null;
      const processLine = (line) => {
        const t = line.trim();
        if (!t.startsWith('data:')) return;
        const payload = t.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        try {
          const j = JSON.parse(payload);
          const d = j.choices && j.choices[0] && j.choices[0].delta;
          if (d) {
            if (typeof d.reasoning_content === 'string') reasoning += d.reasoning_content;
            else if (typeof d.reasoning === 'string') reasoning += d.reasoning;
            if (typeof d.content === 'string') text += d.content;
          }
          if (j.usage && typeof j.usage === 'object') usage = j.usage;
          if (opts && typeof opts.onStream === 'function') opts.onStream({ text, reasoning, usage });
        } catch { }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          buf += decoder.decode();
          if (buf.trim()) processLine(buf);
          break;
        }
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/); buf = lines.pop() || '';
        for (const line of lines) processLine(line);
      }
      return { text, reasoning, usage };
    } finally {
      if (kaDone) kaDone();
    }
  }

  function rulesMsg(t) { const el = $('rulesMsg'); if (el) el.textContent = t; }

  async function optimizeSelectedOnce() {
    if (optBusy || busy) return;
    const conn = getConn();
    if (!conn) { rulesMsg('请先在上方第 1 节选好求生者模型连接（API Key 与模型名）。'); return; }
    const targets = ruleTargets();
    if (!targets.length) { rulesMsg('请先新建并填写至少一条规则，再点“AI 优化表达”。'); return; }
    optBusy = true;
    const btn = $('ruleAiOpt'); if (btn) btn.disabled = true;
    const inEst = targets.reduce((s, x) => s + estTok(x.text), 0) + 180;
    const startAt = Date.now();
    let timer = setInterval(() => {
      const s = Math.floor((Date.now() - startAt) / 1000);
      rulesMsg(`正在优化第 ${targets.map(x => x.num).join('、')} 条规则… ${s}s（约输入 ${inEst} tok）`);
    }, 500);
    rulesMsg(`正在优化第 ${targets.map(x => x.num).join('、')} 条规则…`);
    try {
      const msgs = [
        { role: 'system', content: sysPrompt(targets, SR().rawList(), 'oneshot') },
        { role: 'user', content: '请在不改变原意的前提下，强化这几条规则的表达清晰度与可执行性。' }
      ];
      let lastMsgPaint = 0;
      const out = await streamChat(conn, msgs, {
        onStream: ch => {
          const now = Date.now();
          if (now - lastMsgPaint < 220) return;
          lastMsgPaint = now;
          const outTok = estTok((ch.text || '') + (ch.reasoning || ''));
          rulesMsg(`AI 优化生成中… 约输入 ${inEst} / 输出 ${outTok} tok`);
        }
      });
      clearInterval(timer); timer = 0;
      const updates = extractJsonUpdates(out.text);
      if (!updates.length) {
        rulesMsg('AI 没按 JSON 格式返回优化结果，请重试或点“与优化 AI 对峙”直接交流。');
        return;
      }
      applyUpdatesWithUndo(updates, $('rulesMsg'));
    } catch (e) {
      clearInterval(timer); timer = 0;
      rulesMsg('AI 优化失败：' + String(e && e.message || e).slice(0, 100));
    } finally {
      if (timer) clearInterval(timer);
      optBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  function ensureDialog() {
    if (dlg) return dlg;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    dlg = document.createElement('dialog');
    dlg.id = 'ruleAiDialog';
    dlg.setAttribute('aria-labelledby', 'ruleAiTitle');
    dlg.innerHTML = `<header><strong id="ruleAiTitle">与提示词优化 AI 对峙（全屏流式）</strong><button type="button" id="ruleAiApplyLatest" class="primary">应用对话最新规则</button><button type="button" id="ruleAiClear">清空对话</button><button type="button" id="ruleAiClose">返回日志 ×</button></header>
<div id="ruleAiMsgs" role="log" aria-live="polite"></div>
<button type="button" id="ruleAiToBottom" hidden>回到底部 ↓</button>
<form id="ruleAiForm">
  <div class="quick">
    <button type="button">把我勾选的规则改成更狠、更不容易被忽略的表达</button>
    <button type="button">帮我找出这些规则里前后矛盾或太笼统的地方</button>
    <button type="button">压缩精简一点，少占 token 但不丢重点</button>
  </div>
  <textarea id="ruleAiInput" placeholder="告诉优化 AI 你哪里不满意、想怎么改…（Ctrl/⌘ + Enter 发送）"></textarea>
  <div class="bar">
    <button type="submit" class="primary" id="ruleAiSend">发送</button>
    <button type="button" id="ruleAiStop" hidden>停止生成</button>
    <button type="button" id="ruleAiUndo" hidden>撤销上次应用</button>
    <span id="ruleAiStatus" role="status"></span>
  </div>
</form>`;
    document.body.appendChild(dlg);
    const box = $('ruleAiMsgs'), toBot = $('ruleAiToBottom'), input = $('ruleAiInput');
    const nearBot = () => box.scrollHeight - box.scrollTop - box.clientHeight < 96;
    toBot.onclick = () => { box.scrollTop = box.scrollHeight; toBot.hidden = true; };
    box.addEventListener('scroll', () => { toBot.hidden = nearBot(); }, { passive: true });
    $('ruleAiClose').onclick = () => dlg.close();
    dlg.addEventListener('close', () => { if (abortCtrl) { try { abortCtrl.abort(); } catch { } } });
    $('ruleAiClear').onclick = () => { if (history.length && !confirm('清空本页对峙对话？')) return; history.length = 0; paintWelcome(); $('ruleAiStatus').textContent = ''; };
    $('ruleAiUndo').onclick = () => undoLast($('ruleAiStatus'));
    $('ruleAiApplyLatest').onclick = () => {
      const items = [...box.querySelectorAll('.msg.assistant')].reverse();
      for (const node of items) {
        const ups = extractJsonUpdates(node.dataset.raw || '');
        if (ups.length) { applyUpdatesWithUndo(ups, $('ruleAiStatus')); return; }
      }
      $('ruleAiStatus').textContent = '对话里还没有找到可应用的规则 JSON。';
    };
    for (const b of dlg.querySelectorAll('.quick button')) {
      b.onclick = () => { input.value += (input.value ? '\n' : '') + b.textContent; input.focus(); };
    }
    input.addEventListener('keydown', e => { if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('ruleAiForm').requestSubmit(); } });
    $('ruleAiForm').addEventListener('submit', e => { e.preventDefault(); sendTurn(); });
    paintWelcome();
    return dlg;
  }

  function paintWelcome() {
    const box = $('ruleAiMsgs'); if (!box) return;
    const targets = ruleTargets();
    const tgtInfo = targets.length ? `当前锁定第 ${targets.map(x => x.num).join('、')} 条规则（可随时回规则栏增删勾选）。` : '当前规则栏为空，也可以直接在这里和我商量拟定新规则。';
    box.innerHTML = `<div class="msg assistant"><div class="who">优化 AI</div>${tgtInfo}\n使用求生者 Agent 同一个模型连接，不额外存 Key。你说哪里不满意我就改哪里，谈妥后点右上角「应用对话最新规则」直接写入规则栏。</div>`;
  }

  function renderFinalMsg(node, rawText, reasoning) {
    node.textContent = '';
    node.dataset.raw = rawText;
    const who = document.createElement('div'); who.className = 'who'; who.textContent = '优化 AI';
    node.appendChild(who);
    if (reasoning) {
      const det = document.createElement('details'); det.className = 'rthink';
      const sum = document.createElement('summary'); sum.textContent = `思考过程（${reasoning.length} 字）`;
      const pre = document.createElement('div'); pre.textContent = reasoning;
      det.append(sum, pre); node.appendChild(det);
    }
    const body = document.createElement('div');
    body.textContent = rawText.replace(/```(?:json)?\s*[\s\S]*?```/gi, '\n（已生成可应用规则补丁）\n').trim() || '（空回复）';
    node.appendChild(body);
    const ups = extractJsonUpdates(rawText);
    if (ups.length) {
      const bar = document.createElement('div'); bar.className = 'rjson-note';
      const txt = document.createElement('span'); txt.textContent = `含 ${ups.length} 条可应用规则（第 ${ups.map(u => u.index >= 0 ? u.index + 1 : '新').join('、')} 条）`;
      const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = '应用这条回复';
      btn.onclick = () => applyUpdatesWithUndo(ups, $('ruleAiStatus'));
      bar.append(txt, btn);
      node.appendChild(bar);
    }
  }

  async function sendTurn() {
    if (busy || optBusy) return;
    const input = $('ruleAiInput'), box = $('ruleAiMsgs'), status = $('ruleAiStatus'), sendBtn = $('ruleAiSend'), stopBtn = $('ruleAiStop');
    const text = input.value.trim();
    if (!text) return;
    const conn = getConn();
    if (!conn) { status.textContent = '请先在主页面第 1 节配置求生者模型连接（Key 与模型名）。'; return; }

    busy = true; sendBtn.disabled = input.disabled = true;
    const userNode = document.createElement('div'); userNode.className = 'msg user';
    userNode.innerHTML = '<div class="who">你</div><div></div>'; userNode.lastChild.textContent = text;
    box.appendChild(userNode);
    const aiNode = document.createElement('div'); aiNode.className = 'msg assistant';
    const who = document.createElement('div'); who.className = 'who'; who.textContent = '优化 AI';
    const liveBody = document.createElement('div'); liveBody.textContent = '（正在思考……）';
    aiNode.append(who, liveBody); box.appendChild(aiNode);

    let follow = true;
    const onScroll = () => { follow = box.scrollHeight - box.scrollTop - box.clientHeight < 96; $('ruleAiToBottom').hidden = follow; };
    box.addEventListener('scroll', onScroll, { passive: true });
    box.scrollTop = box.scrollHeight;

    const msgs = [{ role: 'system', content: sysPrompt(ruleTargets(), SR().rawList(), 'chat') }, ...history, { role: 'user', content: text }];
    const inEst = msgs.reduce((s, m) => s + estTok(m.content), 0);
    const startAt = Date.now();
    abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    if (abortCtrl) { stopBtn.hidden = false; stopBtn.disabled = false; stopBtn.onclick = () => { stopBtn.disabled = true; abortCtrl.abort(); }; }

    let lastPaint = 0, livePartial = '', liveReason = '';
    const paintLive = (force) => {
      if (document.hidden && !force) return;
      const now = Date.now();
      if (!force && now - lastPaint < 80) return;
      lastPaint = now;
      liveBody.textContent = livePartial
        ? (livePartial.replace(/```(?:json)?\s*([\s\S]*?)(?:```|$)/gi, '\n（正在生成规则 JSON……）\n').trim() || '（正在生成……）')
        : (liveReason ? '（思考中）' + liveReason.slice(-260) : '（正在思考……）');
      const sec = Math.floor((now - startAt) / 1000);
      const outEst = estTok(livePartial + liveReason);
      status.textContent = `${livePartial ? '流式输出中' : '思考中'} · ${sec}s · 本轮约 输入 ${inEst} / 输出 ${outEst} tok · 累计 ${tokTotal.p}/${tokTotal.c} tok`;
      if (follow) box.scrollTop = box.scrollHeight;
    };
    const onVis = () => { if (!document.hidden) paintLive(true); };
    document.addEventListener('visibilitychange', onVis);

    try {
      const out = await streamChat(conn, msgs, {
        signal: abortCtrl ? abortCtrl.signal : undefined,
        onStream: ch => { livePartial = ch.text || ''; liveReason = ch.reasoning || ''; paintLive(false); }
      });
      const pTok = Number(out.usage && out.usage.prompt_tokens) || inEst;
      const cTok = Number(out.usage && out.usage.completion_tokens) || estTok((out.text || '') + (out.reasoning || ''));
      tokTotal.p += pTok; tokTotal.c += cTok;
      history.push({ role: 'user', content: text }, { role: 'assistant', content: out.text || '' });
      renderFinalMsg(aiNode, out.text || '', out.reasoning || '');
      input.value = '';
      const sec = ((Date.now() - startAt) / 1000).toFixed(1);
      status.textContent = `完成 ${sec}s · 本轮 输入 ${pTok} / 输出 ${cTok} tok · 累计 ${tokTotal.p}/${tokTotal.c} tok`;
      if (follow) box.scrollTop = box.scrollHeight;
    } catch (e) {
      if (e && e.name === 'AbortError') {
        renderFinalMsg(aiNode, livePartial || '（已停止生成）', liveReason);
        status.textContent = '已停止生成（输入已保留）。';
      } else {
        aiNode.remove();
        status.textContent = '发送失败：' + String(e && e.message || e).slice(0, 120);
      }
    } finally {
      document.removeEventListener('visibilitychange', onVis);
      box.removeEventListener('scroll', onScroll);
      stopBtn.hidden = true; stopBtn.onclick = null; abortCtrl = null;
      busy = false; sendBtn.disabled = input.disabled = false;
      if (dlg.open) input.focus({ preventScroll: true });
    }
  }

  function init() {
    if (!$('rulesBox')) return;
    const optBtn = $('ruleAiOpt');
    const optUndoBtn = $('ruleAiOptUndo');
    const chatBtn = $('ruleAiChat');
    if (optBtn) optBtn.addEventListener('click', optimizeSelectedOnce);
    if (optUndoBtn) optUndoBtn.addEventListener('click', () => undoLast($('rulesMsg')));
    if (chatBtn) chatBtn.addEventListener('click', () => { const d = ensureDialog(); if (!history.length) paintWelcome(); if (!d.open) d.showModal(); $('ruleAiInput').focus(); });
    G.addEventListener('story-rules-clear', () => { undoStack.length = 0; syncUndoBtns(); if ($('ruleAiMsgs') && !history.length) paintWelcome(); });
  }
  document.addEventListener('DOMContentLoaded', init);
  G.StoryRulesAI = { extractJsonUpdates, optimizeSelectedOnce, openChat: () => { const d = ensureDialog(); if (!d.open) d.showModal(); } };
})(globalThis);
