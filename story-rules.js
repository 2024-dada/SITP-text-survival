/* 生存日记页（story.html）的“规则栏”和“下一轮记忆”。
   规则栏：研究者写给求生者的规则，点“新建规则”加一条带序号的栏，拖左边的 ⠿ 上下调整顺序；
   可按专门格式导出、导入（一次可选多个文件，导入后只显示规则文字，格式标记去掉）。
   下一轮记忆：研究者审过（可改过）的死后反思。下一条命开始时带给求生者。
   两样都存在本机浏览器（localStorage）；点生存日记页的“清空”按钮会一并清空。
   只管界面和存取；什么时候读入、怎样拼进提示词由 story.js 和 sim/policies.js 决定。 */
(function (G) {
  'use strict';
  const HEAD = '# OLORUA 规则 v1';
  const SEP = /^\[规则\s*([1-9]\d*)\]$/;

  /* ---------- 文件格式（纯函数，node 里也能测） ---------- */
  function format(rules, when) {
    const out = [HEAD, `# 导出时间：${when || new Date().toLocaleString()}　共 ${rules.length} 条。每条以 [规则 N] 开头，导入时按出现顺序编号。`];
    rules.forEach((t, i) => { out.push('', `[规则 ${i + 1}]`, String(t).trim()); });
    return out.join('\n') + '\n';
  }
  /* 返回规则文字数组；不是这个格式时返回 null。 */
  function parse(text) {
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const first = lines.findIndex(l => l.trim());
    if (first < 0 || lines[first].trim() !== HEAD) return null;
    const rules = []; let cur = null;
    for (const l of lines.slice(first + 1)) {
      if (SEP.test(l.trim())) { if (cur) rules.push(cur.join('\n').trim()); cur = []; continue; }
      if (!cur && l.trim() && !l.trim().startsWith('#')) return null;
      if (cur) cur.push(l);
    }
    if (cur) rules.push(cur.join('\n').trim());
    return rules.length ? rules.filter(Boolean) : null;
  }
  /* 拼进提示词的样子（也用于判断规则有没有改过）。 */
  const promptText = rules => rules.map((t, i) => `${i + 1}. ${String(t).trim().replace(/\n+/g, '\n   ')}`).join('\n');
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

  const api = { HEAD, format, parse, promptText, hash };
  G.StoryRules = api;
  if (typeof document === 'undefined') return;

  const $ = id => document.getElementById(id);
  const LS_RULES = 'olorua.story.rules', LS_RECALL = 'olorua.story.recall';
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v : d; } catch { return d; } };
  let rules = load(LS_RULES, []).map(String);
  let recall = load(LS_RECALL, []).filter(x => x && String(x.text || '').trim());
  const selected = new Set();   // 勾选要 AI 优化表达的规则下标（0-based）
  const saveRules = () => { try { localStorage.setItem(LS_RULES, JSON.stringify(rules)); } catch (e) { if ($('rulesBox')) $('rulesBox').open = true; if ($('rulesMsg')) msg('规则保存失败（浏览器存储已满或被禁用）：' + (e.message || e)); } paintHead(); G.dispatchEvent(new Event('story-rules-change')); };
  const saveRecall = () => { try { localStorage.setItem(LS_RECALL, JSON.stringify(recall)); } catch (e) { if ($('rulesBox')) $('rulesBox').open = true; if ($('rulesMsg')) msg('记忆保存失败（浏览器存储已满或被禁用）：' + (e.message || e)); } paintRecallHead(); G.dispatchEvent(new Event('story-rules-change')); };

  /* ---------- 规则栏 ---------- */
  let progress = { done: 0, total: 0, note: '' };
  function paintHead() {
    const n = rules.filter(t => t.trim()).length;
    $('rulesCount').textContent = n ? `（${n} 条）` : '（还没有）';
    paintProgress();
  }
  function paintProgress() {
    const bar = $('readBar'), lab = $('readLabel'); if (!bar) return;
    const { done, total, note } = progress, pct = total ? Math.round(100 * done / total) : 0;
    bar.firstElementChild.style.width = pct + '%';
    bar.hidden = !total;
    lab.textContent = total ? `读入进度 ${pct}%（${done}/${total} 条）${note ? '　' + note : ''}` : (note || '');
  }
  function autosize(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 320) + 'px'; }
  function batchAutosize(ol) { requestAnimationFrame(() => ol.querySelectorAll('textarea').forEach(autosize)); }
  function moveRule(i, delta) {
    const j = i + delta; if (j < 0 || j >= rules.length) return;
    const si = selected.has(i), sj = selected.has(j);
    if (sj) selected.add(i); else selected.delete(i);
    if (si) selected.add(j); else selected.delete(j);
    [rules[i], rules[j]] = [rules[j], rules[i]];
    saveRules(); paintRules();
    const tas = $('rulesList').querySelectorAll('textarea');
    if (tas[j]) tas[j].focus();
  }
  function paintRules() {
    const ol = $('rulesList'); ol.innerHTML = '';
    for (const k of [...selected]) if (k < 0 || k >= rules.length) selected.delete(k);
    rules.forEach((t, i) => {
      const li = document.createElement('li'); li.dataset.i = i;
      li.innerHTML = '<span class="grip" title="按住拖动，调整顺序" aria-hidden="true">⠿</span><input type="checkbox" class="ruleSel" title="勾选后可用“AI 优化表达”或“与优化 AI 对峙”" aria-label="勾选这条规则"><span class="no"></span><textarea rows="1" placeholder="写一条规则"></textarea><button type="button" class="del" title="删除这条">×</button>';
      const ck = li.querySelector('.ruleSel');
      ck.checked = selected.has(i);
      ck.addEventListener('change', () => { if (ck.checked) selected.add(i); else selected.delete(i); });
      li.querySelector('.no').textContent = (i + 1) + '.';
      const ta = li.querySelector('textarea'); ta.value = t;
      ta.setAttribute('aria-label', `第 ${i + 1} 条规则`);
      ta.addEventListener('input', () => { rules[i] = ta.value; autosize(ta); saveRules(); });
      ta.addEventListener('keydown', e => {
        if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); moveRule(i, -1); }
        else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); moveRule(i, 1); }
      });
      li.querySelector('.del').onclick = () => { if (ta.value.trim() && !confirm(`删除第 ${i + 1} 条规则？`)) return; rules.splice(i, 1); selected.delete(i); const next = new Set(); for (const k of selected) next.add(k > i ? k - 1 : k); selected.clear(); for (const k of next) selected.add(k); saveRules(); paintRules(); };
      const grip = li.querySelector('.grip');
      grip.addEventListener('mousedown', () => { li.draggable = true; });
      grip.addEventListener('mouseup', () => { li.draggable = false; });
      grip.addEventListener('touchstart', () => { li.draggable = true; }, { passive: true });
      grip.addEventListener('touchend', () => { li.draggable = false; }, { passive: true });
      li.addEventListener('dragstart', e => { li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); });
      li.addEventListener('dragend', () => { li.draggable = false; li.classList.remove('dragging'); renumber(); });
      ol.appendChild(li);
    });
    batchAutosize(ol);
    paintHead();
  }
  /* 拖动时实时移动节点，松手后按新顺序重写 rules。 */
  function initDrag() {
    const ol = $('rulesList');
    const clearDrag = () => ol.querySelectorAll('li[draggable="true"]').forEach(li => { li.draggable = false; });
    document.addEventListener('mouseup', clearDrag);
    document.addEventListener('touchend', clearDrag, { passive: true });
    document.addEventListener('touchcancel', clearDrag, { passive: true });
    ol.addEventListener('dragover', e => {
      const drag = ol.querySelector('.dragging'); if (!drag) return;
      e.preventDefault();
      const after = [...ol.querySelectorAll('li:not(.dragging)')].find(li => { const r = li.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      if (after) ol.insertBefore(drag, after); else ol.appendChild(drag);
      [...ol.children].forEach((li, k) => { li.querySelector('.no').textContent = (k + 1) + '.'; });
    });
    ol.addEventListener('drop', e => e.preventDefault());
  }
  function renumber() {
    const ol = $('rulesList'), order = [...ol.children].map(li => +li.dataset.i);
    if (order.every((v, k) => v === k)) return;
    const nextSel = new Set();
    order.forEach((oldIdx, newIdx) => { if (selected.has(oldIdx)) nextSel.add(newIdx); });
    selected.clear(); for (const k of nextSel) selected.add(k);
    rules = order.map(k => rules[k]); saveRules(); paintRules();
  }
  function addRule(text = '') {
    rules.push(text); saveRules(); paintRules();
    const tas = $('rulesList').querySelectorAll('textarea'); if (!text && tas.length) tas[tas.length - 1].focus();
  }
  function exportRules() {
    const list = rules.map(t => t.trim()).filter(Boolean);
    if (!list.length) { msg('还没有规则可以导出。'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + format(list)], { type: 'text/plain;charset=utf-8' }));
    a.download = `olorua-规则-${new Date().toISOString().slice(0, 10)}.rules.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    msg(`已导出 ${list.length} 条。`);
  }
  async function importRules(files) {
    let ok = 0, n = 0; const bad = [];
    for (const f of files) {
      let text = '';
      try { text = await f.text(); } catch { bad.push(f.name); continue; }
      const got = parse(text);
      if (!got) { bad.push(f.name); continue; }
      ok++; n += got.length; for (const t of got) rules.push(t);
    }
    let removed = 0;
    const nextRules = [], nextSel = new Set();
    rules.forEach((t, i) => {
      if (t.trim()) { if (selected.has(i)) nextSel.add(nextRules.length); nextRules.push(t); }
      else removed++;
    });
    if (removed) { rules = nextRules; selected.clear(); for (const k of nextSel) selected.add(k); }
    saveRules(); paintRules();
    msg((ok ? `导入 ${ok} 个文件，共 ${n} 条，接在原有规则后面。` : '未导入任何规则。') + (bad.length ? `　${bad.length} 个文件不是规则格式（第一行应为“${HEAD}”），没导入：${bad.join('、')}` : ''));
  }
  const msg = t => { $('rulesMsg').textContent = t; };

  /* ---------- 下一轮记忆 ---------- */
  function paintRecallHead() {
    const box = $('recallBox'); if (!box) return;
    box.hidden = !recall.length;
    const chars = recall.reduce((a, x) => a + x.text.length, 0);
    $('recallCount').textContent = `（${recall.length} 段，${chars} 字${chars > 3000 ? '，偏长：每一步都要带上，会更慢更贵' : ''}）`;
  }
  function paintRecall() {
    const ol = $('recallList'); if (!ol) return; ol.innerHTML = '';
    recall.forEach((x, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="no"></span><textarea rows="2"></textarea><button type="button" class="del" title="不再带进下一轮">×</button>';
      li.querySelector('.no').textContent = x.from || '';
      const ta = li.querySelector('textarea'); ta.value = x.text;
      ta.setAttribute('aria-label', `${x.from || '反思'} 记忆内容`);
      ta.addEventListener('input', () => { x.text = ta.value; autosize(ta); saveRecall(); });
      ta.addEventListener('change', () => { if (!x.text.trim()) { recall.splice(i, 1); saveRecall(); paintRecall(); } });
      li.querySelector('.del').onclick = () => { recall.splice(i, 1); saveRecall(); paintRecall(); };
      ol.appendChild(li);
    });
    batchAutosize(ol);
    paintRecallHead();
  }

  function init() {
    if (!$('rulesList')) return;
    initDrag(); paintRules(); paintRecall();
    $('ruleNew').onclick = () => addRule();
    $('ruleExport').onclick = exportRules;
    $('ruleImportBtn').onclick = () => $('ruleImport').click();
    $('ruleImport').onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) await importRules(fs); };
    if ($('recallExport')) $('recallExport').onclick = () => {
      const list = recall.filter(x => String(x.text || '').trim());
      if (!list.length) return;
      const body = list.map(x => x.from ? `# ${x.from}\n${x.text.trim()}` : x.text.trim()).join('\n\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + body + '\n'], { type: 'text/plain;charset=utf-8' }));
      a.download = `olorua-反思经验-${new Date().toISOString().slice(0, 10)}.txt`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    if ($('recallToRules')) $('recallToRules').onclick = () => {
      const list = recall.map(x => String(x.text || '').trim()).filter(Boolean);
      if (!list.length) return;
      const exist = new Set(rules.map(t => t.trim()));
      const fresh = [];
      for (const t of list) { if (!exist.has(t)) { exist.add(t); fresh.push(t); } }
      if (!fresh.length) { if ($('rulesBox')) $('rulesBox').open = true; msg('这些反思已经在规则栏里了，没有重复添加。'); return; }
      if (!confirm(`把 ${fresh.length} 段新反思加入规则栏末尾（已去重）？之后每条命都会按规则读入。`)) return;
      for (const t of fresh) rules.push(t);
      const nextRules = [], nextSel = new Set();
      rules.forEach((t, i) => { if (t.trim()) { if (selected.has(i)) nextSel.add(nextRules.length); nextRules.push(t); } });
      rules = nextRules; selected.clear(); for (const k of nextSel) selected.add(k);
      saveRules(); paintRules();
      if ($('rulesBox')) $('rulesBox').open = true;
      msg(`已把 ${fresh.length} 段新反思加入规则栏（共去重保留）。`);
    };
  }

  Object.assign(api, {
    list: () => rules.map(t => t.trim()).filter(Boolean),
    rawList: () => rules.slice(),
    selectedIndices: () => [...selected].filter(i => i >= 0 && i < rules.length).sort((a, b) => a - b),
    snapshot: () => rules.slice(),
    restoreSnapshot(snap) {
      if (!Array.isArray(snap)) return;
      rules = snap.map(String);
      saveRules();
      if ($('rulesList')) paintRules();
    },
    applyUpdates(updates) {
      const applied = [];
      for (const u of (Array.isArray(updates) ? updates : [])) {
        const text = String((u && u.text) || '').trim();
        if (!text) continue;
        const idx = Number.isInteger(u.index) ? u.index : -1;
        if (idx >= 0 && idx < rules.length) {
          rules[idx] = text;
          applied.push(idx + 1);
        } else {
          rules.push(text);
          applied.push(rules.length);
        }
      }
      if (applied.length) {
        saveRules();
        if ($('rulesList')) paintRules();
      }
      return applied;
    },
    setProgress(done, total, note) { progress = { done, total, note: note || '' }; if ($('readBar')) paintProgress(); },
    recall: () => recall.map(x => x.text.trim()).filter(Boolean),
    recallText: () => recall.map(x => x.text.trim()).filter(Boolean).map(t => t.split('\n').map(l => l.trim()).filter(Boolean).map(l => /^[-•]/.test(l) ? l : '- ' + l).join('\n')).join('\n'),
    addRecall(text, from) { recall.push({ text: String(text).trim(), from: from || '' }); saveRecall(); paintRecall(); },
    clearAll() { rules.splice(0); selected.clear(); recall.splice(0); progress = { done: 0, total: 0, note: '' }; saveRules(); saveRecall(); if ($('rulesList')) paintRules(); if ($('recallList')) paintRecall(); if ($('rulesMsg')) msg(''); G.dispatchEvent(new Event('story-rules-clear')); }
  });
  document.addEventListener('DOMContentLoaded', init);
})(globalThis);
