/* 行为包解析与补缺工作台（crafting/pack-ui.js）：
   把生存日志页（story.html）底部导出的 olorua-behavior-pack-1 JSON 丢进来，
   1) 进度条展示解析步骤；2) 筛出真缺口（可结合审查员 AI 深度分析）；
   3) 生成待创造物品列表，点哪项就把该项带进下方创造区；
   4) 导出新物品数据包后自动给该项打 ✓，继续下一项；
   5) 在自由对话弹窗 #studio 内也可一键把审查员回复里的 JSON 参数填入创造表单。 */
(function (G) {
  'use strict';
  const LS_KEY = 'olorua.crafting.pack.v1';
  const $ = id => G.document && G.document.getElementById(id);

  let state = { fileName: '', summary: '', items: [], activeId: '' };
  try {
    const saved = JSON.parse(G.localStorage.getItem(LS_KEY) || 'null');
    if (saved && Array.isArray(saved.items)) {
      state = { fileName: String(saved.fileName || ''), summary: String(saved.summary || ''), activeId: String(saved.activeId || ''), items: saved.items.filter(x => x && typeof x === 'object' && x.name) };
    }
  } catch (_) {}

  const save = () => { try { G.localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (_) {} };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CSS = `
#pack-flow .pack-bar-wrap{height:10px;border-radius:999px;background:var(--surface-2,rgba(128,128,128,.2));overflow:hidden;margin:8px 0 4px}
#pack-flow .pack-bar{height:100%;width:0%;background:linear-gradient(90deg,#2d9d78,#7fd1a8);transition:width .25s ease}
#pack-flow .pack-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;margin:10px 0}
#pack-flow .pack-item{display:flex;align-items:flex-start;gap:8px;text-align:left;padding:9px 11px;border:1px solid var(--border,rgba(160,180,170,.35));border-radius:10px;background:var(--surface,rgba(255,255,255,.03));color:inherit;cursor:pointer}
#pack-flow .pack-item.active{border-color:#7fd1a8;box-shadow:0 0 0 2px rgba(127,209,168,.25)}
#pack-flow .pack-item.done{opacity:.78}
#pack-flow .pack-ck{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;flex:0 0 20px;border-radius:6px;border:1px solid currentColor;font-size:12px;font-weight:700}
#pack-flow .pack-item.done .pack-ck{background:#2d9d78;border-color:#2d9d78;color:#fff}
#pack-flow .pack-active{margin-top:10px;padding:12px;border:1px solid rgba(127,209,168,.45);border-radius:10px;background:rgba(45,157,120,.08)}
#pack-flow .pack-active h4{margin:0 0 6px}
#pack-flow .pack-meta{font-size:.82rem;opacity:.82;line-height:1.55;margin:4px 0}`;

  function setProgress(pct, label) {
    const bar = $('pack-bar'), txt = $('pack-progress-text');
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (txt) txt.textContent = label || '';
  }

  /* 判断是否属于“正常失败”（背包缺料/下雨/潮涨/运气不好等），绝不当成系统缺口 */
  function isNormalFailure(r) {
    const ru = (r && r.ruling) || {};
    const txt = [r.problem, r.advice, r.intent, r.reason, r.text, ru.reason, ru.note, ru.why].filter(Boolean).join(' ');
    return /(材料不够|身上没有|脚边也没有|被采光|采光了|下雨|天黑了|涨潮|湿柴|点不着|运气|失手|体力不支|冷却)/.test(txt)
      && !/(没有这个物品|没有对应|缺规则|做不到|不支持|无此基|缺少效果|未覆盖)/.test(txt);
  }

  /* 判断是否属于纯姿态/走动/喝水/否定/观察等“非新物品”行为 */
  const GAP_SIGNAL_RE = /(没有这个物品|没有对应|无此基|缺少效果|缺少对应|未覆盖|缺规则|不支持|不存在.*基|需要新)/;
  const CREATE_VERB_RE = /(做|造|编|搓|搭|建|缝|劈|削|绑|挖|磨|制作|制造|编织|打造|扎|削出|砸出)/;
  const NON_GAP_START_RE = /^(不再|不造|不要|停止|放弃|留在原地|就地|蹲在|蹲下|坐下|站起|躺下|躺进|背靠|转身|向.{0,6}走|往.{0,6}走|走去|走到|走向|喝完|喝掉|饮用|观察|查看|翻检|留意|等待|休息|睡觉)/;

  function cleanIntentName(intent) {
    let s = String(intent || '').trim();
    // 去掉开头的位置/姿态子句，如“留在原地，”“蹲在脚边，”
    s = s.replace(/^(我想|我要|试着|尝试)\s*/, '');
    const parts = s.split(/[，,；;。！？]/).map(x => x.trim()).filter(Boolean);
    const hit = parts.find(p => CREATE_VERB_RE.test(p) && !/^(不再|不造|不要)/.test(p));
    const pick = hit || parts.find(p => !NON_GAP_START_RE.test(p)) || parts[0] || '';
    return pick.replace(/^(先|再|然后|接着|用.+?(做|造|搭|建|编|劈|挖|绑))/, '').trim().slice(0, 22);
  }

  /* 从行为包本地提取候选缺口列表（无需调模型即可先做粗筛；真正判断是不是新东西需点 AI 深度分析） */
  function extractLocal(pack) {
    const items = [];
    const seen = new Set();
    const pushItem = (name, meta) => {
      const clean = String(name || '').trim().slice(0, 40);
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      items.push({
        id: 'pk-' + (items.length + 1),
        name: clean,
        op: meta.op || 'make',
        kind: meta.kind || 'tool',
        reason: String(meta.reason || '').slice(0, 260),
        source: meta.source || '',
        fields: meta.fields || null,
        done: false
      });
    };

    const jRecs = (pack && pack.judge_monitor && Array.isArray(pack.judge_monitor.records)) ? pack.judge_monitor.records : [];
    for (const r of jRecs) {
      if (!r || (r.status !== 'doubt' && r.status !== 'wrong' && r.ruling?.feasible !== false)) continue;
      if (isNormalFailure(r)) continue;
      const intent = String(r.intent || '').trim();
      const diagText = [r.problem, r.advice, r.ruling && r.ruling.reason].filter(Boolean).join(' ');
      const hasGapSignal = GAP_SIGNAL_RE.test(diagText);
      const hasCreateVerb = CREATE_VERB_RE.test(intent) && !/^(不再|不造|不要)/.test(intent);
      // 没有明确缺规则/缺基提示，也没有造物动作时，大概率是走动/姿态/喝水/翻译瑕疵，不当成新物品
      if (!hasGapSignal && (!hasCreateVerb || NON_GAP_START_RE.test(intent))) continue;
      const shortName = cleanIntentName(intent);
      if (!shortName || NON_GAP_START_RE.test(shortName)) continue;
      pushItem(shortName, {
        op: /搭|建|修|盖|铺|架|挖/.test(shortName) ? 'build' : 'make',
        kind: /穿|戴|帽|衣|裙|鞋|套|垫|床/.test(shortName) ? 'wear' : /碗|壶|袋|篮|筒|桶|坑/.test(shortName) ? 'container' : /肉|鱼|蟹|蛋|干|饭/.test(shortName) ? 'food' : 'tool',
        reason: `原话：${intent || '（无）'}${r.problem ? '｜监管指出：' + r.problem : ''}${r.advice ? '｜建议：' + r.advice : ''}`,
        source: `${r.run_id || pack.run_id || '?'} · 第 ${r.step ?? '?'} 步`,
        fields: { name: shortName, note: `来源行为包 ${r.run_id || pack.run_id || '?'} 第 ${r.step ?? '?'} 步（模拟设定，需先确认是否真为新物品）。` }
      });
    }

    const rRecs = (pack && pack.resource_monitor && Array.isArray(pack.resource_monitor.records)) ? pack.resource_monitor.records : [];
    for (const r of rRecs) {
      if (!r || (r.status !== 'doubt' && r.status !== 'wrong')) continue;
      if (isNormalFailure(r)) continue;
      const diagText = [r.problem, r.advice].filter(Boolean).join(' ');
      if (!GAP_SIGNAL_RE.test(diagText)) continue;
      const rec = r.record || {};
      const title = String(rec.verb || '').trim().slice(0, 20);
      if (!title || NON_GAP_START_RE.test(title)) continue;
      pushItem(title, {
        op: 'make',
        kind: 'tool',
        reason: `资源监管：${r.problem || ''}${r.advice ? '｜建议：' + r.advice : ''}`,
        source: `${r.run_id || pack.run_id || '?'} · 第 ${r.step ?? '?'} 步`,
        fields: { name: title, note: `来源行为包资源异常第 ${r.step ?? '?'} 步（模拟设定，需先确认是否真为新物品）。` }
      });
    }

    return items.slice(0, 30);
  }

  function extractJsonBlock(text) {
    const raw = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
    const blocks = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
    for (let i = blocks.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(blocks[i][1]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }
    const m = raw.match(/(\{[\s\S]*\})/);
    if (!m) return null;
    try { const parsed = JSON.parse(m[1]); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null; } catch (_) { return null; }
  }

  function render() {
    const listEl = $('pack-list'), activeEl = $('pack-active'), sumEl = $('pack-summary');
    if (!listEl) return;
    if (sumEl) {
      const doneCnt = state.items.filter(x => x.done).length;
      sumEl.textContent = state.fileName
        ? `当前数据包：${state.fileName}　|　初筛出 ${state.items.length} 项候选（已完成 ${doneCnt} 项）${state.summary ? '　·　' + state.summary : ''}　·　注意：本地规则仅做粗筛，可能含裁判翻译/姿态记录；要精准挑出真正缺的新物品，请点「请审查员深度分析（会调用模型）」。`
        : '还没有导入行为包。去「生存日记」页面最底部点“一键导出本局行为包 JSON”，再在这里上传解析。';
    }
    listEl.textContent = '';
    if (!state.items.length) return;

    for (const it of state.items) {
      const btn = G.document.createElement('button');
      btn.type = 'button';
      btn.className = 'pack-item' + (it.done ? ' done' : '') + (state.activeId === it.id ? ' active' : '');
      const ck = G.document.createElement('span');
      ck.className = 'pack-ck';
      ck.textContent = it.done ? '✓' : '';
      const body = G.document.createElement('div');
      const nm = G.document.createElement('div');
      nm.innerHTML = `<b>${esc(it.name)}</b> <small style="opacity:.75">[${esc(it.op)} / ${esc(it.kind)}]</small>`;
      const sr = G.document.createElement('div');
      sr.className = 'pack-meta';
      sr.textContent = it.source || '';
      body.append(nm, sr);
      btn.append(ck, body);
      btn.addEventListener('click', () => {
        state.activeId = it.id;
        save();
        render();
      });
      listEl.appendChild(btn);
    }

    if (!activeEl) return;
    const cur = state.items.find(x => x.id === state.activeId);
    if (!cur) { activeEl.hidden = true; return; }
    activeEl.hidden = false;
    activeEl.innerHTML = `
      <h4>当前处理：${esc(cur.name)} ${cur.done ? '<span style="color:#2d9d78">（✓ 已导出）</span>' : ''}</h4>
      <div class="pack-meta">${esc(cur.source)}｜类型：${esc(cur.op)} / ${esc(cur.kind)}</div>
      <div class="pack-meta">${esc(cur.reason)}</div>
      <div class="button-row" style="margin-top:8px">
        <button type="button" class="primary" id="pack-fill-btn">填入下方创造区</button>
        <button type="button" id="pack-discuss-btn">请审查员讨论并拟参数</button>
        <button type="button" id="pack-apply-reply-btn">应用审查员最新回复参数</button>
        <button type="button" id="pack-toggle-done-btn">${cur.done ? '取消打勾' : '标记为已导出 ✓'}</button>
      </div>`;

    $('pack-fill-btn').onclick = () => {
      const f = Object.assign({ name: cur.name, op: cur.op, kind: cur.kind, note: String(cur.reason || '').slice(0, 120) + '（模拟设定）' }, cur.fields || {});
      if (G.OloruaDedup && typeof G.OloruaDedup.applyDraftFields === 'function') {
        G.OloruaDedup.applyDraftFields(f);
      }
      const target = $('dedup-step-2');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    $('pack-discuss-btn').onclick = () => {
      const studio = $('studio'), thought = $('thought');
      if (studio && !studio.open && typeof studio.showModal === 'function') studio.showModal();
      if (thought) {
        thought.value = `我想处理生存日志行为包里的待补缺项「${cur.name}」：\n来源：${cur.source}\n说明：${cur.reason}\n请先用大白话和我讨论它该怎么设计，如果你觉得可以补进主站，请在回复末尾附上一个 \`\`\`json 代码块（包含 name/kind/unit/op/in/out/tools/needs/hours/met/success/injury/note 字段，不要自创公式），方便我一键填入创造表单。`;
        thought.focus();
      }
    };
    $('pack-apply-reply-btn').onclick = applyLatestReplyToForm;
    $('pack-toggle-done-btn').onclick = () => {
      cur.done = !cur.done;
      save();
      render();
    };
  }

  function applyReplyText(rawText, opts) {
    const o = opts || {};
    const j = extractJsonBlock(rawText || '');
    if (!j || !(j.name || j.物品名称 || j.op || j.效果类型 || j.in || j.原料)) return null;
    if (G.OloruaDedup && typeof G.OloruaDedup.applyDraftFields === 'function') {
      G.OloruaDedup.applyDraftFields(j);
      const hint = $('pack-progress-text');
      if (hint) hint.textContent = `已自动将审查员参数（${j.name || j.物品名称 || '草案'}）填入下方创造区！`;
      if (o.closeAndScroll) {
        const studio = $('studio');
        if (studio && studio.open && typeof studio.close === 'function') studio.close();
        const target = $('dedup-step-2');
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return j;
    }
    return null;
  }

  function applyLatestReplyToForm() {
    const msgs = G.document.querySelectorAll('#messages article.assistant, #messages .bubble.assistant, #messages [data-role="assistant"], #messages > div');
    for (let i = msgs.length - 1; i >= 0; i--) {
      const applied = applyReplyText(msgs[i].textContent || '', { closeAndScroll: true });
      if (applied) return true;
    }
    const hint = $('pack-progress-text');
    if (hint) hint.textContent = '最新对话回复里没有找到可填入的 JSON 参数，先请审查员给出 JSON 参数再试。';
    return false;
  }

  async function parseFile(file) {
    if (!file) { setProgress(0, '请先选择一个行为包 JSON 文件。'); return; }
    setProgress(20, '1/4 正在读取数据包……');
    let pack = null;
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '');
      pack = JSON.parse(text);
      if (!pack || typeof pack !== 'object' || Array.isArray(pack)) throw Error('根节点必须是 JSON 对象');
    } catch (e) {
      setProgress(0, '读取失败：不是合法的行为包 JSON 文件（' + e.message + '）。');
      return;
    }
    await new Promise(r => setTimeout(r, 80));
    setProgress(50, '2/4 正在筛选可疑/错误与未满足步骤（自动剔除正常失败）……');
    await new Promise(r => setTimeout(r, 80));
    const items = extractLocal(pack);
    setProgress(85, '3/4 正在生成待创造清单……');
    await new Promise(r => setTimeout(r, 80));
    state = {
      fileName: file.name,
      summary: `来源 ${pack.run_id || '未知'} / ${pack.rules_tag || '未知规则'}`,
      items,
      activeId: items[0] ? items[0].id : ''
    };
    save();
    render();
    setProgress(100, items.length
      ? `4/4 解析完成：提取出 ${items.length} 项待补缺候选。点击下方任意一项即可填入创造区，也可点“请审查员深度分析”。`
      : '4/4 解析完成：未发现明显的系统缺口（可能多为正常失败或本局记录较短）。也可点“请审查员深度分析”。');
  }

  function injectStudioApplyBtn() {
    const composer = $('composer');
    if (!composer || $('studio-apply-fields')) return;
    const ideas = composer.querySelector('.ideas:last-of-type') || composer;
    const btn = G.document.createElement('button');
    btn.type = 'button';
    btn.id = 'studio-apply-fields';
    btn.textContent = '把最新回复参数填入表单';
    btn.title = '从审查员最近一次带 JSON 的回复中提取参数，一键填入下方创造区';
    btn.addEventListener('click', () => {
      const ok = applyLatestReplyToForm();
      const rs = $('reply-status');
      if (rs) rs.textContent = ok ? '已填入创造表单！' : '未找到可填入的 JSON 参数。';
    });
    const status = $('reply-status');
    const parent = (status && status.parentElement) || composer.querySelector('.ideas:last-of-type') || composer;
    if (status && status.parentElement === parent) parent.insertBefore(btn, status);
    else parent.appendChild(btn);
  }

  function init() {
    if (!$('pack-flow')) return;
    const st = G.document.createElement('style');
    st.textContent = CSS;
    G.document.head.appendChild(st);
    const fileIn = $('pack-file');
    const parseBtn = $('pack-parse-btn');
    const aiBtn = $('pack-ai-btn');
    const clearBtn = $('pack-clear-btn');
    if (parseBtn) parseBtn.addEventListener('click', () => parseFile(fileIn && fileIn.files && fileIn.files[0]));
    if (fileIn) fileIn.addEventListener('change', () => { if (fileIn.files && fileIn.files[0]) parseFile(fileIn.files[0]); });
    if (aiBtn) aiBtn.addEventListener('click', () => {
      const studio = $('studio'), thought = $('thought');
      if (studio && !studio.open && typeof studio.showModal === 'function') studio.showModal();
      const digest = state.items.map((x, i) => `${i + 1}. ${x.name}（${x.source}）：${x.reason}`).join('\n');
      if (thought) {
        thought.value = `请帮我深度分析这份行为包初筛出来的待补缺清单（当前文件：${state.fileName || '未上传'}）：\n${digest || '（尚未提取到条目）'}\n请严格剔除正常失败，排出真正需要补进主站的 Top 10 缺口；如果要我先造其中一件，请给出它的 JSON 参数块（name/kind/unit/op/in/out/tools/needs/hours/met/success/injury/note）。`;
        thought.focus();
      }
    });
    if (clearBtn) clearBtn.addEventListener('click', () => {
      if (!confirm('清空当前行为包清单与打勾进度？')) return;
      state = { fileName: '', summary: '', items: [], activeId: '' };
      save();
      setProgress(0, '已清空。');
      render();
    });
    // 导出新物品数据包后自动给当前选中的行为包项打勾 ✓
    G.addEventListener('olorua:dedup-exported', e => {
      const nm = e && e.detail && e.detail.name;
      const cur = state.items.find(x => x.id === state.activeId);
      if (cur && !cur.done && (!nm || cur.name === nm)) {
        cur.done = true;
        save();
        render();
        setProgress(100, `已自动将「${cur.name}」标记为 ✓ 已导出，可以点下一个继续创造。`);
      }
    });
    injectStudioApplyBtn();
    render();
  }

  G.OloruaPack = { extractLocal, isNormalFailure, parseFile, applyReplyText, applyLatestReplyToForm };
  if (G.document) {
    if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(globalThis);
