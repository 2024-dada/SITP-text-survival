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

  let state = { fileName: '', summary: '', rulesTag: '', runId: '', items: [], activeId: '' };
  let undoStack = [];
  let catalogSnap = null;
  try {
    const saved = JSON.parse(G.localStorage.getItem(LS_KEY) || 'null');
    if (saved && Array.isArray(saved.items)) {
      state = {
        fileName: String(saved.fileName || ''),
        summary: String(saved.summary || ''),
        rulesTag: String(saved.rulesTag || ''),
        runId: String(saved.runId || ''),
        activeId: String(saved.activeId || ''),
        items: saved.items.filter(x => x && typeof x === 'object' && x.name).map(normItem)
      };
    }
  } catch (_) {}

  const CAT_LABEL = { unclassified: '待分类', new_item: '新物品/设施', mechanic: '通用机制', bug: 'Bug/误判', drop: '排除/暂缓' };
  const DEC_LABEL = { pending: '待审', approved: '同意做', hold: '暂缓', rejected: '拒绝' };

  function normItem(x, idx) {
    const cat = ['new_item', 'mechanic', 'bug', 'drop'].includes(x.category) ? x.category : 'unclassified';
    const dec = ['pending', 'approved', 'hold', 'rejected'].includes(x.decision) ? x.decision : 'pending';
    return {
      id: String(x.id || ('pk-' + ((idx || 0) + 1))),
      name: String(x.name || '').trim().slice(0, 60),
      category: cat,
      decision: dec,
      userNote: String(x.userNote || '').slice(0, 300),
      op: String(x.op || 'make'),
      kind: x.op === 'build' ? '' : String(x.kind || 'tool'),
      reason: String(x.reason || '').slice(0, 500),
      source: String(x.source || '').slice(0, 120),
      suggestion: String(x.suggestion || '').slice(0, 500),
      needsVersionBump: typeof x.needsVersionBump === 'boolean' ? x.needsVersionBump : (cat === 'new_item' || cat === 'mechanic'),
      fields: x.fields && typeof x.fields === 'object' ? x.fields : null,
      done: !!x.done
    };
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(state));
    if (undoStack.length > 10) undoStack.shift();
  }

  async function loadCatalogSummary() {
    if (catalogSnap !== null) return catalogSnap;
    try {
      const r = await fetch('shared/catalog.json', { cache: 'no-cache' });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const c = await r.json();
      const items = Object.keys(c.items || {});
      const structs = Object.keys(c.structs || {});
      const bases = (c.bases || []).map(b => `${b.id}:${b.name}`);
      catalogSnap = {
        rules_version: c.rules_version || (c.rules && c.rules.version) || (G.SimRules && G.SimRules.version) || '',
        item_count: items.length,
        struct_count: structs.length,
        base_count: bases.length,
        structs,
        items_sample: items,
        bases_list: bases.join('；')
      };
    } catch (_) {
      catalogSnap = { rules_version: (G.SimRules && G.SimRules.version) || '', error: '无法读取 shared/catalog.json' };
    }
    return catalogSnap;
  }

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
#pack-flow .pack-meta{font-size:.82rem;opacity:.82;line-height:1.55;margin:4px 0}
#pack-flow .pk-badge{display:inline-block;font-size:.7rem;padding:1px 6px;border-radius:999px;margin-right:4px;font-weight:600}
#pack-flow .pk-cat-new_item{background:rgba(45,157,120,.22);color:#7fd1a8}
#pack-flow .pk-cat-mechanic{background:rgba(51,140,237,.22);color:#8ac2ff}
#pack-flow .pk-cat-bug{background:rgba(223,130,105,.24);color:#ffb09c}
#pack-flow .pk-cat-drop{background:rgba(150,150,150,.22);color:inherit;opacity:.75}
#pack-flow .pk-dec-approved{background:rgba(45,157,120,.28);color:#b7f0d3}
#pack-flow .pk-dec-hold{background:rgba(214,171,101,.25);color:#f2d18c}
#pack-flow .pk-dec-rejected{background:rgba(180,60,60,.25);color:#ffa8a8}
#pack-flow.pk-drop{outline:2px dashed #7fd1a8;outline-offset:-4px;background:rgba(45,157,120,.08)}
#pack-flow .pack-toolbar{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 6px;align-items:center}
#pack-flow .pk-dec-bar{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
#pack-flow .pk-dec-bar button.on{outline:2px solid var(--acc,#2d9d78);font-weight:700}
#pack-flow .pk-note{width:100%;box-sizing:border-box;margin-top:4px;font-size:.84rem}`;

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
      items.push(normItem({
        id: 'pk-' + (items.length + 1),
        name: clean,
        category: meta.category || 'unclassified',
        decision: 'pending',
        op: meta.op || 'make',
        kind: meta.kind || 'tool',
        reason: String(meta.reason || '').slice(0, 400),
        source: meta.source || '',
        suggestion: meta.suggestion || '',
        fields: meta.fields || null,
        done: false
      }, items.length));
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
    const approvedCnt = state.items.filter(x => x.decision === 'approved' && x.category !== 'unclassified').length;
    const counts = Object.keys(CAT_LABEL).map(cat => {
      const rows = state.items.filter(x => x.category === cat);
      return CAT_LABEL[cat] + ' ' + rows.filter(x => x.decision === 'approved').length + '/' + rows.length;
    }).join(' · ');
    if (sumEl) {
      const doneCnt = state.items.filter(x => x.done).length;
      sumEl.textContent = state.fileName
        ? `当前数据包：${state.fileName}　|　共 ${state.items.length} 项（已同意 ${approvedCnt} / 待审 ${state.items.filter(x=>x.decision==='pending').length} / 已完成 ${doneCnt}） · 各类同意数/总数：${counts}${state.summary ? '　·　' + state.summary : ''}`
        : '还没有导入行为包。去「生存日记」页面最底部点“导出行为包 JSON”，再在这里上传解析。';
    }
    let toolbar = $('pack-export-bar');
    if (!toolbar && listEl.parentElement) {
      toolbar = G.document.createElement('div');
      toolbar.id = 'pack-export-bar';
      toolbar.className = 'pack-toolbar';
      listEl.parentElement.insertBefore(toolbar, listEl);
    }
    if (toolbar) {
      toolbar.hidden = !state.items.length;
      toolbar.innerHTML = state.items.length ? `
        <button type="button" class="primary" id="pk-export-json">导出维护工单包 JSON（${approvedCnt} 项已同意）</button>
        <button type="button" id="pk-export-md">导出 Markdown 摘要</button>
        <button type="button" id="pk-undo-btn"${undoStack.length ? '' : ' disabled'}>撤销上次修改</button>
        <span>每轮只应用所选回复。多轮修改请按先后顺序逐次预览。待审项不导出。</span>
        <button type="button" id="pk-chat-edit-btn">找审查员继续讨论/直接改清单</button>
      ` : '';
      const ej = $('pk-export-json'), em = $('pk-export-md'), ub = $('pk-undo-btn'), cb = $('pk-chat-edit-btn');
      if (ej) ej.onclick = () => exportMaintenancePack('json');
      if (em) em.onclick = () => exportMaintenancePack('md');
      if (ub) ub.onclick = () => {
        if (!undoStack.length) return;
        try { state = JSON.parse(undoStack.pop()); save(); render(); setProgress(100, '已撤销上一次清单修改。'); } catch (_) {}
      };
      if (cb) cb.onclick = () => openTriageChat(false);
    }
    listEl.textContent = '';
    if (!state.items.length) { if (activeEl) activeEl.hidden = true; return; }

    for (const it of state.items) {
      const btn = G.document.createElement('button');
      btn.type = 'button';
      btn.className = 'pack-item' + (it.done ? ' done' : '') + (state.activeId === it.id ? ' active' : '');
      const ck = G.document.createElement('span');
      ck.className = 'pack-ck';
      ck.textContent = it.done ? '✓' : (it.decision === 'approved' ? '●' : '');
      const body = G.document.createElement('div');
      const nm = G.document.createElement('div');
      nm.innerHTML = `<span class="pk-badge pk-cat-${esc(it.category)}">${esc(CAT_LABEL[it.category] || it.category)}</span><span class="pk-badge pk-dec-${esc(it.decision)}">${esc(DEC_LABEL[it.decision] || it.decision)}</span><b>${esc(it.name)}</b>`;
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
      <h4><span class="pk-badge pk-cat-${esc(cur.category)}">${esc(CAT_LABEL[cur.category])}</span> ${esc(cur.name)} ${cur.done ? '<span style="color:#2d9d78">（✓ 已导出）</span>' : ''}</h4>
      <div class="pack-meta">${esc(cur.source)}｜建议类型：${cur.op === 'build' ? '建设设施' : esc(cur.op)+' / '+esc(cur.kind)}｜${cur.needsVersionBump ? '建议升规则版本号' : '无需升规则版本号'}</div>
      <div class="pack-meta">${esc(cur.reason)}</div>
      ${cur.suggestion ? `<div class="pack-meta"><b>建议改法：</b>${esc(cur.suggestion)}</div>` : ''}
      <label>工单分类 <select id="pk-category">${Object.entries(CAT_LABEL).map(([k,v])=>`<option value="${k}" ${k===cur.category?'selected':''}>${v}</option>`).join('')}</select></label>
      <div class="pk-dec-bar" role="group" aria-label="人工拍板">
        <button type="button" data-dec="approved" class="${cur.decision === 'approved' ? 'on' : ''}">✓ 同意做</button>
        <button type="button" data-dec="hold" class="${cur.decision === 'hold' ? 'on' : ''}">⏸ 暂缓</button>
        <button type="button" data-dec="rejected" class="${cur.decision === 'rejected' ? 'on' : ''}">✕ 拒绝</button>
      </div>
      <textarea class="pk-note" id="pk-user-note" rows="2" placeholder="可选：写一句你的批注或修改要求…"></textarea>
      <div class="button-row" style="margin-top:8px">
        <button type="button" class="primary" id="pack-fill-btn">填入下方创造区</button>
        <button type="button" id="pack-discuss-btn">让审查员讨论/直接改这条</button>
        <button type="button" id="pack-apply-reply-btn">应用审查员最新回复</button>
        <button type="button" id="pack-toggle-done-btn">${cur.done ? '取消打勾' : '标记为已导出 ✓'}</button>
      </div>`;

    const noteEl = $('pk-user-note');
    if (noteEl) {
      noteEl.value = cur.userNote || '';
      noteEl.addEventListener('input', () => { cur.userNote = noteEl.value.slice(0, 300); save(); });
    }
    $('pk-category').onchange = e => {
      pushUndo();
      cur.category = e.target.value;
      cur.needsVersionBump = ['mechanic','new_item'].includes(cur.category);
      if (cur.category === 'unclassified') cur.decision = 'pending';
      save();
      render();
    };
    activeEl.querySelectorAll('[data-dec]').forEach(b => {
      b.disabled = b.dataset.dec === 'approved' && cur.category === 'unclassified';
      b.onclick = () => { cur.decision = b.dataset.dec; save(); render(); };
    });
    $('pack-fill-btn').onclick = () => {
      const f = Object.assign({ name: cur.name, op: cur.op, kind: cur.kind, note: String(cur.reason || '').slice(0, 120) + '（模拟设定）' }, cur.fields || {});
      if (G.OloruaDedup && typeof G.OloruaDedup.applyDraftFields === 'function') {
        G.OloruaDedup.applyDraftFields(f);
      }
      const target = $('dedup-step-2');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    $('pack-discuss-btn').onclick = () => openTriageChat(false, cur);
    $('pack-apply-reply-btn').onclick = () => {
      if (!applyLatestPatch()) applyLatestReplyToForm();
    };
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
    const msgs = G.document.querySelectorAll('#messages .assistant, #messages [data-role="assistant"]');
    const msg = msgs[msgs.length - 1];
    if (msg && msg.dataset.incomplete === '1') {
      const hint = $('pack-progress-text');
      if (hint) hint.textContent = '最新回复尚未生成完成，不能当作可应用补丁。请等完整回复，或重新发送。';
      return false;
    }
    if (msg && applyReplyText(msg.dataset.raw || msg.textContent || '', { closeAndScroll:true })) return true;
    const hint = $('pack-progress-text');
    if (hint) hint.textContent = '最新对话回复里没有找到可填入的 JSON 参数，先请审查员给出 JSON 参数再试。';
    return false;
  }

  /* 批量导入：一次可选/拖入多个 JSON，合并成一张清单（同名缺口合并来源，不重复列）。 */
  async function parseFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) { setProgress(0, '请先选择或拖入行为包 JSON 文件。'); return; }
    const total = files.length;
    const packs = [], failed = [];
    for (let i = 0; i < total; i++) {
      const f = files[i];
      setProgress(5 + Math.round(35 * i / total), `1/4 正在读取数据包 ${i + 1}/${total}：${f.name}……`);
      try {
        const text = (await f.text()).replace(/^\uFEFF/, '');
        const pack = JSON.parse(text);
        if (!pack || typeof pack !== 'object' || Array.isArray(pack)) throw Error('根节点必须是 JSON 对象');
        packs.push({ name: f.name, pack });
      } catch (e) {
        failed.push(`${f.name}（${e.message}）`);
      }
    }
    if (!packs.length) {
      setProgress(0, '读取失败：没有一个合法的行为包 JSON。' + (failed.length ? '问题文件：' + failed.join('；') : ''));
      return;
    }
    await new Promise(r => setTimeout(r, 60));
    setProgress(55, `2/4 正在筛选 ${packs.length} 个数据包里的可疑/错误与未满足步骤（自动剔除正常失败）……`);
    await new Promise(r => setTimeout(r, 60));
    const merged = [], byName = new Map();
    let rawCount = 0;
    for (const { pack } of packs) {
      for (const it of extractLocal(pack)) {
        rawCount++;
        const key = it.name;
        const hit = byName.get(key);
        if (hit) {
          if (it.source && !hit.source.includes(it.source) && hit.source.length < 100) hit.source = (hit.source + ' ＋ ' + it.source).slice(0, 120);
          hit.reason = hit.reason.length < 380 ? (hit.reason + '\n｜另一局：' + it.reason).slice(0, 500) : hit.reason;
          continue;
        }
        const x = normItem({ ...it, id: 'pk-' + (merged.length + 1) }, merged.length);
        byName.set(key, x);
        merged.push(x);
      }
    }
    let items = merged.slice(0, 60);
    setProgress(85, '3/4 正在生成待创造清单……');
    await new Promise(r => setTimeout(r, 60));
    const tags = [...new Set(packs.map(p => String(p.pack.rules_tag || '')).filter(Boolean))];
    const runs = [...new Set(packs.map(p => String(p.pack.run_id || '')).filter(Boolean))];
    const incomingName = packs.length === 1 ? packs[0].name : `${packs.length} 个行为包（${packs.slice(0, 3).map(p => p.name).join('、')}${packs.length > 3 ? ' 等' : ''}）`;
    const incomingSummary = packs.length === 1 ? `来源 ${runs[0] || '未知'} / ${tags[0] || '未知规则'}` : `来源 ${runs.length || packs.length} 局 / ${tags.length > 1 ? tags.length + ' 种规则标签' : (tags[0] || '未知规则')}`;
    if (state.items.length) {
      const replace = G.confirm('当前已有 ' + state.items.length + ' 项审查清单。确定用新导入覆盖？取消则合并到现有清单，保留已分类和已拍板结果。');
      if (!replace) {
        pushUndo();
        const byName = new Map(state.items.map(x => [x.name, x]));
        for (const it of items) {
          const hit = byName.get(it.name);
          if (hit) {
            if (it.source && !String(hit.source || '').includes(it.source) && String(hit.source || '').length < 100)
              hit.source = ((hit.source || '') + ' ＋ ' + it.source).slice(0, 120);
            if (it.reason && String(hit.reason || '').length < 380)
              hit.reason = ((hit.reason || '') + '\n｜另一局：' + it.reason).slice(0, 500);
            continue;
          }
          const x = normItem({ ...it, id: 'pk-' + (state.items.length + 1) }, state.items.length);
          state.items.push(x);
          byName.set(x.name, x);
        }
        state.fileName = (state.fileName ? state.fileName + ' ＋ ' : '') + incomingName;
        state.summary = incomingSummary;
        if (tags.length) state.rulesTag = [...new Set([state.rulesTag, ...tags].filter(Boolean))].join(' | ');
        if (runs.length) state.runId = [...new Set([state.runId, ...runs].filter(Boolean))].join(', ');
        if (!state.activeId && state.items[0]) state.activeId = state.items[0].id;
        save();
        render();
        setProgress(100, `已合并导入 ${packs.length} 个数据包，当前清单共 ${state.items.length} 项。`);
        return;
      }
    }
    state = {
      fileName: incomingName,
      summary: incomingSummary,
      rulesTag: tags.join(' | '),
      runId: runs.join(', '),
      items,
      activeId: items[0] ? items[0].id : ''
    };
    undoStack = [];
    save();
    render();
    const dup = rawCount - merged.length;
    const tail = (dup > 0 ? `其中 ${dup} 项与其他局重复已合并；` : '') + (failed.length ? `有 ${failed.length} 个文件读不出来已跳过：${failed.join('；')}；` : '');
    setProgress(100, items.length
      ? `4/4 解析完成：共读入 ${packs.length} 个数据包，提取出 ${items.length} 项待补缺候选。${tail}点击下方任意一项即可填入创造区，也可点“请审查员深度分析”。`
      : `4/4 解析完成：${packs.length} 个数据包里未发现明显的系统缺口（可能多为正常失败或记录较短）。${tail}也可点“请审查员深度分析”。`);
  }
  const parseFile = file => parseFiles(file ? [file] : []);

  function applyPatchObject(j) {
    if (!j || !['replace','update','add','remove'].some(k => Array.isArray(j[k]))) return null;
    const fail = message => { throw new Error(message); };
    const current = new Map(state.items.map(x => [x.id,x]));
    const missing = [], seen = new Set();
    const updated = new Map();
    for (const key of ['replace','update','add','remove']) {
      if (key in j && !Array.isArray(j[key])) fail(key+' 格式错误，请重新生成清单。');
    }
    if (j.replace && (j.update || j.add || j.remove)) fail('全量替换不能混合其他修改。');
    function merge(item, old) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) fail('条目格式错误');
      if (item.category !== undefined && !Object.hasOwn(CAT_LABEL,item.category)) fail('未知分类：'+item.category);
      if (item.decision !== undefined && !Object.hasOwn(DEC_LABEL,item.decision)) fail('未知审核状态：'+item.decision);
      const next = normItem({...old,...item},updated.size);
      if (!next.name || seen.has(next.id)) fail('条目缺少名称或编号重复：'+next.id);
      if (next.category === 'unclassified' && next.decision === 'approved') fail(next.id+' 需先明确分类');
      if (old && next.category !== old.category && item.needsVersionBump === undefined)
        next.needsVersionBump = ['new_item','mechanic'].includes(next.category);
      seen.add(next.id);
      updated.set(next.id,next);
    }
    const removed = new Set();
    for (const ref of j.remove || []) {
      const old = current.get(ref) || state.items.find(x=>x.name===ref);
      if (old) removed.add(old.id);
      else missing.push(String(ref));
    }
    for (const u of j.update || []) {
      const old = u?.id ? current.get(u.id) : state.items.find(x=>x.name===u?.name);
      if (!old) { missing.push(String(u?.id || u?.name || '?')); continue; }
      if (removed.has(old.id)) fail(old.id+' 同时要求删除和更新，请核对。');
      merge(u,old);
    }
    for (const item of j.replace || []) merge(item,current.get(item?.id));
    for (const item of j.add || []) {
      if (item?.id && current.has(item.id)) fail('新增编号已存在：'+item.id);
      merge({...item,id:item?.id || 'pk-'+G.crypto.randomUUID()});
    }
    const next = j.replace ? [...updated.values()] : [
      ...state.items.filter(x=>!removed.has(x.id)).map(x=>updated.get(x.id)||x),
      ...[...updated.values()].filter(x=>!current.has(x.id))
    ];
    if (next.some(x=>!x.name) || new Set(next.map(x=>x.id)).size !== next.length) fail('编号重复或名称为空，清单未修改。');
    const touched = next.filter(x=>JSON.stringify(current.get(x.id))!==JSON.stringify(x));
    const deleted = state.items.filter(x=>!next.some(y=>y.id===x.id));
    const changed = touched.length + deleted.length;
    const summary = Object.entries(CAT_LABEL).map(([k,v])=>v+' '+next.filter(x=>x.category===k && x.decision==='approved').length).join('、');
    const note = missing.length ? '未匹配 '+missing.length+' 项：'+missing.join('、')+'。' : '';
    const message = '实际修改或新增 '+touched.length+' 项，移除 '+deleted.length+' 项。'+note+'预览结果（同意做）：'+summary;

    if ((!changed && JSON.stringify(next) === JSON.stringify(state.items)) || !G.confirm([message, ...touched.map(x=>x.id+' '+x.name+' · '+CAT_LABEL[x.category]+' · '+DEC_LABEL[x.decision]), ...deleted.map(x=>'移除 '+x.id+' '+x.name),'确认应用这条回复？'].join('\n'))) {
      setProgress(100,'清单未修改。'+message);
      return {changed:0,message:'清单未修改。'+message};
    }
    pushUndo();
    state.items = next;
    if (!next.some(x=>x.id===state.activeId)) state.activeId=next[0]?.id || '';
    save();
    render();
    setProgress(100,message);
    return {changed,message};
  }

  function previewReply(raw) {
    try { return applyPatchObject(extractJsonBlock(raw)); }
    catch(e) { setProgress(100,e.message); return {changed:0,message:e.message}; }
  }

  function applyLatestPatch() {
    const msg = G.document.querySelectorAll('#messages .assistant, #messages [data-role="assistant"]');
    const last = msg[msg.length-1];
    if (last && last.dataset.incomplete === '1') {
      setProgress(100, '最新回复尚未生成完成，清单未修改。请等完整回复，或选择对应历史回复下的预览按钮。');
      return { changed: 0, message: '最新回复尚未生成完成，清单未修改。' };
    }
    const res = last && previewReply(last.dataset.raw || last.textContent);
    if (!res) setProgress(100,'最新回复没有可用的清单数据。请展开聊天，选择对应回复下的预览按钮。');
    return res;
  }

  function buildMaintenancePack() {
    const approved = state.items.filter(x => x.decision === 'approved' && x.category !== 'unclassified');
    const grouped = {
      bugs: approved.filter(x => x.category === 'bug'),
      mechanics: approved.filter(x => x.category === 'mechanic'),
      new_items: approved.filter(x => x.category === 'new_item'),
      dropped_notes: approved.filter(x => x.category === 'drop')
    };
    const needBump = approved.some(x => x.needsVersionBump);
    return {
      schema: 'olorua-maintenance-pack-1',
      exported_at: new Date().toISOString(),
      source_file: state.fileName || '',
      run_id: state.runId || '',
      source_rules_tag: state.rulesTag || '',
      current_rules_version: (catalogSnap && catalogSnap.rules_version) || (G.SimRules && G.SimRules.version) || '',
      bump_rules_recommended: needBump,
      guide_for_maintainer: [
        '这是一份已经由人类审核拍板（decision=approved）的 Olorua 维护工单包，分为 bugs / mechanics / new_items 三块。',
        '请按模块严格落地：new_items 加进 sim/effects.js 并运行 node tools/build-catalog.cjs；mechanics 改通用引擎/裁判逻辑不硬造冗余配方；bugs 修复根因并补验证。',
        '只要包含 new_items 或 mechanics，必须升规则版本号（sim-rules-x.y.z），新旧跑局不能混训，并同步改动记录、AI快速交接、readme、PROJECT_CONTEXT。'
      ].join('\n'),
      summary: {
        total_approved: approved.length,
        bugs: grouped.bugs.length,
        mechanics: grouped.mechanics.length,
        new_items: grouped.new_items.length
      },
      ...grouped
    };
  }

  function exportMaintenancePack(fmt) {
    const pack = buildMaintenancePack();
    const pending = state.items.filter(x => x.decision === 'pending').length;
    if (pending && pack.summary.total_approved && !G.confirm('还有 '+pending+' 项待审。此次仅导出已同意的 '+pack.summary.total_approved+' 项。确认部分导出？')) return;
    const date = new Date().toISOString().slice(0, 10);
    if (!pack.summary.total_approved) {
      setProgress(100, '还没有标为“✓ 同意做”的条目。请先在每条卡片下点“同意做”，再导出。');
      return;
    }
    if (fmt === 'md') {
      const lines = [
        `# Olorua 维护工单包（${date}）`,
        `- 来源：\`${pack.source_file || '—'}\` / \`${pack.source_rules_tag || pack.current_rules_version || '—'}\``,
        `- 已同意：${pack.summary.total_approved} 项（Bug ${pack.summary.bugs} / 机制 ${pack.summary.mechanics} / 新物品或设施 ${pack.summary.new_items}）`,
        `- 建议升规则版本号：${pack.bump_rules_recommended ? '是' : '否'}`,
        ''
      ];
      for (const [k, label] of [['bugs', '一、Bug 修复清单'], ['mechanics', '二、通用机制改造'], ['new_items', '三、新增物品/设施']]) {
        lines.push(`## ${label}（${pack[k].length} 项）`);
        for (const it of pack[k]) {
          lines.push(`- **${it.name}**（${it.source || '—'}）\n  - 说明：${it.reason}${it.suggestion ? '\n  - 建议：' + it.suggestion : ''}${it.userNote ? '\n  - 人工批注：' + it.userNote : ''}`);
        }
        lines.push('');
      }
      const a = G.document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
      a.download = `olorua-维护工单-${date}.md`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      setProgress(100, `已导出 Markdown 维护摘要（${pack.summary.total_approved} 项）。`);
      return;
    }
    const a = G.document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' }));
    a.download = `olorua-maintenance-pack-${date}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    setProgress(100, `已导出维护工单包 JSON（${pack.summary.total_approved} 项已同意），可直接交给维护 AI 执行。`);
  }

  async function openTriageChat(fullAudit, focusItem) {
    const studio = $('studio'), thought = $('thought');
    if (studio && !studio.open && typeof studio.showModal === 'function') studio.showModal();
    const cat = await loadCatalogSummary();
    const catLine = cat && !cat.error
      ? `主站当前规则 ${cat.rules_version}，已有 ITEMS ${cat.item_count} 项、STRUCTS ${cat.struct_count} 项（${cat.structs.join('、')}）、基 ${cat.base_count} 条。已有基列表：${cat.bases_list}`
      : `主站当前规则 ${(G.SimRules && G.SimRules.version) || '未知'}`;
    const curJson = JSON.stringify(state.items.map(({ id, name, category, decision, userNote, source, reason, suggestion }) => ({ id, name, category, decision, userNote, source, reason, suggestion })));
    const head = fullAudit
      ? `请帮我把当前行为包清单做一次【四类分流审查】（先对照下方主站真实基表查重，不要推荐已有功能）：`
      : (focusItem ? `我想讨论并修改当前清单里的「${focusItem.name}」（id=${focusItem.id}）：` : `我想和你继续讨论并直接修改当前这份审核清单：`);
    const proto = [
      '【回复格式要求（必须严格遵守）】',
      '我导出数据包后不会看 JSON，所以请严格按两段式排版（每段之间空行，不要挤成一坨）：',
      '',
      '### 先看结论',
      '1. 简短中文名 —— 不做 / 要做 / 先放着 / 这是 Bug，要修',
      '（每条一行，一眼扫完）',
      '',
      '### 逐条说明',
      '### 1. 简短中文名（结论）',
      '- **发生了什么：** 一句话讲清求生者想做什么、系统给了什么结果。',
      '- **为什么这样定：** 一两句话讲清游戏里已经有什么、真正缺什么。',
      '- **改完会怎样：** 一句话讲清改完后的实际变化。',
      '',
      '硬禁令：',
      '- 正文里不要写内部编号（M78/S44/U17/pk-1）、不要写英文键名、不要写零碎数字（如 0.7kg、1.1根、22:45、第18步——改说“身上带着”“半夜下雨”）；',
      '- 不要写“回归测试/前置检查/机制草案”等程序员黑话；',
      '- 不要跑题去提“藤蔓回收鱼叉”等无关旧示范配方；',
      '- 如果有需要我拍板的小决定，单独写一行简单的二选一；没有就说“没别的问题，满意可以直接点应用并导出”。',
      '',
      '全量审查请逐个保留所有原始 id 并写明分类和决定。修裁判用 bug，复用已有能力且无需修改用 drop，新增设施用 new_item 和 op=build。继续讨论请给出累计的完整 update，口头同意无法写入清单。只有在回复最末尾才放一个 ```json 代码块给程序改清单（页面会自动折叠隐藏），支持 replace / add / update / remove 键：',
      '{"update":[{"id":"pk-1","category":"new_item|mechanic|bug|drop","decision":"approved|hold|rejected","reason":"大白话原因","suggestion":"大白话建议","needsVersionBump":true}]}',
      '全量重分类用 {"replace":[{id,name,category,decision,reason,suggestion,source,op,kind,needsVersionBump,fields}]}。category 只能是 new_item / mechanic / bug / drop。'
    ].join('\n');
    if (thought) {
      thought.value = `${head}\n\n【主站真实能力快照（防盲审）】\n${catLine}\n\n【当前清单（${state.fileName || '未上传'}）】\n${curJson}\n\n${proto}`;
      thought.focus();
    }
  }

  function injectStudioApplyBtn() {
    const composer = $('composer');
    if (!composer || $('studio-apply-fields')) return;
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
    const patchBtn = G.document.createElement('button');
    patchBtn.type = 'button';
    patchBtn.id = 'studio-apply-patch';
    patchBtn.className = 'primary';
    patchBtn.textContent = '预览最新回复的修改';
    patchBtn.title = '把审查员最新回复中的 replace/add/update/remove JSON 直接改到顶部维护清单（可撤销）';
    patchBtn.addEventListener('click', () => {
      const res = applyLatestPatch();
      const rs = $('reply-status');
      if (rs) rs.textContent = res ? res.message : '最新回复只有说明或数据无效。清单未修改。请在对应历史回复下预览，或要求审查员重新给出完整清单。';
    });
    const status = $('reply-status');
    const parent = (status && status.parentElement) || composer.querySelector('.ideas:last-of-type') || composer;
    if (status && status.parentElement === parent) { parent.insertBefore(patchBtn, status); parent.insertBefore(btn, status); }
    else { parent.append(patchBtn, btn); }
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
    if (fileIn) fileIn.multiple = true;
    if (parseBtn) parseBtn.addEventListener('click', () => parseFiles(fileIn && fileIn.files));
    if (fileIn) fileIn.addEventListener('change', () => { if (fileIn.files && fileIn.files.length) parseFiles(fileIn.files); });
    // 拖拽批量导入：把一个或多个 .json 直接拖到整个第一部分区域
    const flow = $('pack-flow');
    const hasFiles = e => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files');
    if (flow) {
      let depth = 0;
      flow.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; flow.classList.add('pk-drop'); });
      flow.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
      flow.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) flow.classList.remove('pk-drop'); });
      flow.addEventListener('drop', e => {
        if (!hasFiles(e)) return;
        e.preventDefault(); depth = 0; flow.classList.remove('pk-drop');
        const js = Array.from(e.dataTransfer.files).filter(f => /\.json$/i.test(f.name) || f.type === 'application/json');
        if (!js.length) { setProgress(0, '拖入的不是 .json 文件，请拖行为包 JSON。'); return; }
        parseFiles(js);
      });
    }
    loadCatalogSummary();
    if (aiBtn) aiBtn.addEventListener('click', () => openTriageChat(true));
    if (clearBtn) clearBtn.addEventListener('click', () => {
      if (!confirm('清空当前行为包清单与打勾进度？')) return;
      state = { fileName: '', summary: '', rulesTag: '', runId: '', items: [], activeId: '' };
      undoStack = [];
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

  G.OloruaPack = { previewReply, extractLocal, isNormalFailure, parseFile, parseFiles, applyReplyText, applyLatestReplyToForm };
  if (G.document) {
    if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(globalThis);
