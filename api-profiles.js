/* 共享 API 配置档案库（api-profiles.js）：
   在主页统一创建命名配置（如 api1、api2、同济主力、本地 Ollama），
   进入生存日记 / 单局观察 / 批量跑局 / Crafting / 左右侧栏监管时，
   在任意连接区选择配置名即可一键填入地址、模型与 Key（不合并各处已填值，按需主动选用）。
   Key 仅在用户勾选“记住 Key（仅本机浏览器）”时写入 localStorage；否则仅保留在当前浏览器会话（sessionStorage）。 */
(function (G) {
  'use strict';
  const LS = 'olorua.api.profiles.v1';
  const SS_KEYS = 'olorua.api.sessionKeys.v1';
  const PROV = {
    tongji: ['https://agi.tongji.edu.cn/v1', 'DeepSeek-V4.1-Flash', '同济大学 AGI'],
    remote: ['https://api.deepseek.com/v1', 'deepseek-chat', '在线 API（DeepSeek 等）'],
    ollama: ['http://127.0.0.1:11434/v1', 'qwen3:8b', '本地 Ollama（免费）']
  };
  const loadLS = () => { try { const v = JSON.parse(G.localStorage.getItem(LS) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const saveLS = a => { try { G.localStorage.setItem(LS, JSON.stringify(a)); } catch { } };
  const loadSS = () => { try { const v = JSON.parse(G.sessionStorage.getItem(SS_KEYS) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const saveSS = o => { try { G.sessionStorage.setItem(SS_KEYS, JSON.stringify(o)); } catch { } };

  function list() {
    const ss = loadSS();
    return loadLS().filter(p => p && p.name).map(p => ({
      name: String(p.name),
      provider: p.provider || 'remote',
      base: String(p.base || ''),
      model: String(p.model || ''),
      keep: !!p.keep,
      key: p.keep ? String(p.key || '') : String(ss[p.name] || '')
    }));
  }

  function upsert(prof) {
    const name = String((prof && prof.name) || '').trim();
    if (!name) throw Error('请填写配置名称（如 api1）');
    const base = String(prof.base || '').trim();
    const model = String(prof.model || '').trim();
    if (!base) throw Error('请填写接口地址');
    try {
      const u = new URL(base);
      const local = u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
      if ((u.protocol !== 'https:' && !local) || u.username || u.password || u.hash || u.search) throw Error();
    } catch {
      throw Error('接口地址须为有效的 HTTPS 地址，或本机 HTTP 地址（localhost / 127.0.0.1）');
    }
    const provider = prof.provider || (/127\.0\.0\.1|localhost/i.test(base) ? 'ollama' : /agi\.tongji\.edu\.cn/i.test(base) ? 'tongji' : 'remote');
    const keep = !!prof.keep;
    const key = provider === 'ollama' ? '' : String(prof.key || '').trim();
    const arr = loadLS().filter(p => p && p.name && p.name !== name);
    arr.push({ name, provider, base, model, keep, key: keep ? key : '' });
    arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    saveLS(arr);
    const ss = loadSS();
    if (!keep && key) ss[name] = key; else delete ss[name];
    saveSS(ss);
    notify();
    return list();
  }

  function remove(name) {
    const arr = loadLS().filter(p => p && p.name !== name);
    saveLS(arr);
    const ss = loadSS();
    delete ss[name];
    saveSS(ss);
    const picks = loadPicks();
    let changed = false;
    for (const [k, v] of Object.entries(picks)) {
      const n = v && typeof v === 'object' ? v.name : v;
      if (n === name) { delete picks[k]; changed = true; }
    }
    if (changed) savePicks(picks);
    notify();
    return list();
  }

  function get(name) {
    return list().find(p => p.name === name) || null;
  }

  function notify() {
    try { if (typeof G.dispatchEvent === 'function') G.dispatchEvent(new Event('olorua:profiles-change')); } catch { }
  }

  /* 把指定档案填入目标控件组，并触发监听事件使各模块立即同步保存 */
  function applyTo(name, ids, opts) {
    const p = get(name);
    if (!p || !G.document) return false;
    const preserveModel = !!(opts && opts.preserveModel);
    const doc = G.document;
    const el = id => typeof id === 'string' ? (doc.getElementById(id) || doc.querySelector(id)) : id;
    const provEl = ids.provider ? el(ids.provider) : null;
    const baseEl = ids.base ? el(ids.base) : null;
    const modelEl = ids.model ? el(ids.model) : null;
    const keyEl = ids.key ? el(ids.key) : null;
    if (provEl) provEl.dataset.apiProfileApplying = '1';
    if (keyEl) {
      delete keyEl.dataset.providerPending;
      keyEl.dataset.apiProfileApplying = '1';
    }
    try {
      if (provEl) {
        provEl.value = p.provider;
        provEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (baseEl && (!preserveModel || !baseEl.value.trim())) {
        baseEl.value = p.base;
        baseEl.dispatchEvent(new Event('input', { bubbles: true }));
        baseEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (modelEl && p.model && (!preserveModel || !modelEl.value.trim())) {
        modelEl.value = p.model;
        modelEl.dispatchEvent(new Event('input', { bubbles: true }));
        modelEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (keyEl) {
        keyEl.value = p.key || '';
        keyEl.dispatchEvent(new Event('input', { bubbles: true }));
        keyEl.dispatchEvent(new Event('change', { bubbles: true }));
        keyEl.dispatchEvent(new Event('providerselected', { bubbles: true }));
      }
    } finally {
      if (provEl) delete provEl.dataset.apiProfileApplying;
      if (keyEl) delete keyEl.dataset.apiProfileApplying;
    }
    return true;
  }

  const PICK_LS = 'olorua.api-picker.last.v1';
  const loadPicks = () => { try { const v = JSON.parse(localStorage.getItem(PICK_LS) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const savePicks = m => { try { localStorage.setItem(PICK_LS, JSON.stringify(m)); } catch { } };

  /* 为任意连接区挂载一个“从 API 配置库选择”下拉框（自动记住上次选用的配置名） */
  function attachPicker(container, ids, labelText) {
    if (!G.document) return null;
    const doc = G.document;
    const host = typeof container === 'string' ? doc.querySelector(container) : container;
    if (!host || host.querySelector('[data-api-picker]')) return null;
    const pickKey = ((G.location && G.location.pathname) || '/') + '|' + (ids && (ids.base || ids.key || ids.model) || (typeof container === 'string' ? container : host.id || 'default'));
    const wrap = doc.createElement('div');
    wrap.className = 'row apiPickerRow';
    wrap.dataset.apiPicker = '1';
    wrap.style.cssText = 'margin:4px 0 6px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:.86rem';
    const lab = doc.createElement('label');
    lab.textContent = labelText || '选用 API 配置 ';
    lab.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap';
    const sel = doc.createElement('select');
    sel.style.cssText = 'min-width:140px';
    const note = doc.createElement('span');
    note.className = 'hint';
    note.style.cssText = 'font-size:.78rem';
    function fill() {
      const prev = sel.value;
      const items = list();
      sel.textContent = '';
      const def = doc.createElement('option');
      def.value = '';
      def.textContent = items.length ? '— 选择主页配置 —' : '（去主页创建 API 配置）';
      sel.appendChild(def);
      for (const p of items) {
        const o = doc.createElement('option');
        o.value = p.name;
        const meta = [p.model, p.provider === 'ollama' ? '本地' : p.key ? '' : '未存Key'].filter(Boolean).join(' · ');
        o.textContent = meta ? `${p.name}（${meta}）` : p.name;
        sel.appendChild(o);
      }
      if (prev && items.some(x => x.name === prev)) sel.value = prev;
    }
    const picks = loadPicks();
    const rawSaved = picks[pickKey];
    const saved = rawSaved && typeof rawSaved === 'object' ? rawSaved.name : rawSaved;
    const savedBase = rawSaved && typeof rawSaved === 'object' ? (rawSaved.base || '') : '';
    const savedProv = rawSaved && typeof rawSaved === 'object' ? (rawSaved.provider || '') : '';
    const savedModel = rawSaved && typeof rawSaved === 'object' ? (rawSaved.model || '') : '';
    function selectProfile(name, persist) {
      const m = loadPicks();
      if (!name) {
        note.textContent = '';
        if (persist) { delete m[pickKey]; savePicks(m); }
        return;
      }
      const p = get(name);
      const profileChanged = !persist && !!p && ((savedBase && savedBase !== p.base) || (savedProv && savedProv !== p.provider) || (savedModel && savedModel !== (p.model || '')));
      if (persist || profileChanged) {
        m[pickKey] = p ? { name, base: p.base, provider: p.provider, model: p.model || '' } : name;
        savePicks(m);
      }
      if (applyTo(name, ids, { preserveModel: !persist && !profileChanged })) {
        note.textContent = p && p.provider !== 'ollama' && !p.key
          ? `已填入 ${p.name} 的地址${p.model ? '与模型' : ''}（未记住 Key，请补填）`
          : `已应用 ${name}，可在下方选择或获取可用模型`;
      } else {
        note.textContent = `未找到配置「${name}」，可能已在主页删除。`;
      }
    }
    sel.addEventListener('change', () => selectProfile(sel.value, true));
    fill();
    // 刷新页面后自动恢复上次选用的配置名（仅记住配置名与地址指纹，不另存 Key）
    if (saved && list().some(x => x.name === saved)) {
      sel.value = saved;
      selectProfile(saved, false);
      // 防止其他脚本在 DOMContentLoaded 稍后覆盖空 Key，再兜底同步一次
      setTimeout(() => {
        if (sel.value === saved && ids && ids.key) {
          const ke = doc.getElementById(ids.key) || doc.querySelector(ids.key);
          const p = get(saved);
          if (ke && p && p.key && !ke.value.trim()) selectProfile(saved, false);
        }
      }, 200);
    }
    lab.appendChild(sel);
    const manageLink = doc.createElement('a');
    manageLink.href = G.location && /\/crafting(\/|$)/.test(G.location.pathname) ? '../' : './';
    manageLink.textContent = '管理配置 ↗';
    manageLink.className = 'hint';
    manageLink.style.cssText = 'font-size:.78rem;text-decoration:none;white-space:nowrap';
    wrap.append(lab, manageLink, note);
    const firstEl = host.firstElementChild;
    if (host.tagName === 'DETAILS' && firstEl && firstEl.tagName === 'SUMMARY') firstEl.after(wrap);
    else if (firstEl && /^H[1-6]$/.test(firstEl.tagName)) firstEl.after(wrap);
    else if (host.firstChild) host.insertBefore(wrap, host.firstChild);
    else host.appendChild(wrap);
    G.addEventListener('olorua:profiles-change', fill);
    G.addEventListener('storage', e => { if (e.key === LS || e.key === null) fill(); });
    return sel;
  }

  /* 在页面中自动扫描常见连接区并挂载选择器 */
  function autoAttach() {
    if (!G.document) return;
    const doc = G.document;
    // story.html：求生者与岛屿
    if (doc.getElementById('apiKey') && doc.getElementById('modelName') && doc.getElementById('baseUrl')) {
      const host = doc.querySelector('#trainConn .agent') || doc.getElementById('trainConn') || doc.getElementById('conn');
      if (host && !host.closest('#apiProfilesCard')) {
        attachPicker(host, { provider: 'provider', base: 'baseUrl', model: 'modelName', key: 'apiKey' }, '选用 API 配置 ');
      }
    }
    if (doc.getElementById('iKey') && doc.getElementById('iModel') && doc.getElementById('iBase')) {
      const host = doc.querySelector('#islandSettings .sub');
      if (host) attachPicker(host, { provider: 'iProvider', base: 'iBase', model: 'iModel', key: 'iKey' }, '选用 API 配置 ');
    }
    // crafting/index.html：审查员与求生者
    if (doc.getElementById('judge-api-key') && doc.getElementById('judge-model') && doc.getElementById('judge-base-url')) {
      const card = doc.getElementById('judge-api-key').closest('.model-card');
      if (card) attachPicker(card, { base: 'judge-base-url', model: 'judge-model', key: 'judge-api-key' }, '选用 API 配置 ');
    }
    if (doc.getElementById('survivor-api-key') && doc.getElementById('survivor-model') && doc.getElementById('survivor-base-url')) {
      const card = doc.getElementById('survivor-api-key').closest('.model-card');
      if (card) attachPicker(card, { base: 'survivor-base-url', model: 'survivor-model', key: 'survivor-api-key' }, '选用 API 配置 ');
    }
    // monitor.js 与 resource-monitor.js
    const monSet = doc.querySelector('#monPanel .set');
    if (monSet && doc.getElementById('monKey')) {
      attachPicker(monSet, { provider: '#monPanel [data-k="prov"]', base: 'monBase', model: 'monModel', key: 'monKey' }, '选用 API 配置 ');
    }
    const resSet = doc.querySelector('#resPanel .set');
    if (resSet && doc.getElementById('resKey')) {
      attachPicker(resSet, { provider: '#resPanel [data-k="prov"]', base: 'resBase', model: 'resModel', key: 'resKey' }, '选用 API 配置 ');
    }
  }

  /* 主页 API 配置库管理界面（#apiProfilesCard） */
  function mountManager() {
    if (!G.document) return;
    const root = G.document.getElementById('apiProfilesCard');
    if (!root) return;
    const doc = G.document;
    const el = id => doc.getElementById(id);
    const provSel = el('apProv'), baseEl = el('apBase'), modelEl = el('apModel'), keyEl = el('apKey'), nameEl = el('apName'), keepEl = el('apKeep'), msgEl = el('apMsg'), listEl = el('apList');
    let editingName = '', editingModel = '';

    function nextName() {
      const used = new Set(list().map(x => x.name));
      let i = 1;
      while (used.has('api' + i)) i++;
      return 'api' + i;
    }
    function startNew(preset) {
      const wasEditing = !!editingName;
      editingName = ''; editingModel = '';
      nameEl.value = nextName();
      if (wasEditing && keepEl) keepEl.checked = true;
      if (preset) {
        provSel.value = preset.provider || 'tongji';
        baseEl.value = preset.base || PROV.tongji[0];
        if (modelEl) modelEl.value = preset.model || '';
      } else {
        syncProv();
      }
      keyEl.value = '';
      delete keyEl.dataset.providerPending;
      keyEl.disabled = provSel.value === 'ollama';
      if (msgEl) msgEl.textContent = `新建模式：当前将创建「${nameEl.value}」，填好后点“保存配置”。`;
    }

    function syncProv() {
      const v = PROV[provSel.value];
      if (v) { baseEl.value = v[0]; if (modelEl) modelEl.value = v[1]; }
      keyEl.disabled = provSel.value === 'ollama';
    }
    function render() {
      const items = list();
      listEl.textContent = '';
      if (!items.length) {
        const d = doc.createElement('p');
        d.className = 'hint';
        d.textContent = '还没有保存的 API 配置。在上方填一个名字（如 api1）并保存后，进入任意实验板块都能直接一键选用。';
        listEl.appendChild(d);
        return;
      }
      const head = doc.createElement('p');
      head.className = 'hint';
      head.style.cssText = 'margin:0 0 6px;font-weight:600';
      head.textContent = `已保存 ${items.length} 个配置（同一试验中不同角色/求生者/监控员可分别选用不同配置）：`;
      listEl.appendChild(head);
      for (const p of items) {
        const row = doc.createElement('div');
        row.style.cssText = 'display:flex;flex-direction:column;gap:5px;padding:10px 12px;border:1px solid var(--line);border-radius:4px;background:var(--sunk);margin:8px 0';
        const title = doc.createElement('b');
        title.style.cssText = 'font-size:.94rem;color:var(--ink);line-height:1.35;word-break:break-word';
        title.textContent = p.name;
        const url = doc.createElement('div');
        url.className = 'hint';
        url.style.cssText = 'font-size:.8rem;line-height:1.45;word-break:break-all';
        const status = p.provider === 'ollama' ? '本地免 Key' : p.keep ? (p.key ? '已记住 Key' : '无 Key') : '仅本次会话';
        url.textContent = [p.base, p.model, status].filter(Boolean).join(' · ');
        const actions = doc.createElement('div');
        actions.style.cssText = 'display:flex;gap:8px;align-items:center;margin-top:3px';
        const editBtn = doc.createElement('button');
        editBtn.type = 'button';
        editBtn.textContent = '编辑';
        editBtn.style.cssText = 'padding:3px 10px;font-size:.82rem';
        editBtn.onclick = () => {
          editingName = p.name;
          editingModel = p.model || '';
          nameEl.value = p.name;
          provSel.value = p.provider;
          baseEl.value = p.base;
          if (modelEl) modelEl.value = p.model || '';
          keyEl.value = p.key || '';
          delete keyEl.dataset.providerPending;
          keepEl.checked = !!p.keep;
          keyEl.disabled = p.provider === 'ollama';
          msgEl.textContent = `正在编辑「${p.name}」，修改后点“保存”。`;
          nameEl.focus();
        };
        const delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.textContent = '删除';
        delBtn.style.cssText = 'padding:3px 10px;font-size:.82rem';
        delBtn.onclick = () => {
          if (!confirm(`删除配置“${p.name}”？`)) return;
          remove(p.name);
          if (editingName === p.name) editingName = '';
          msgEl.textContent = `已删除 ${p.name}。`;
        };
        actions.append(editBtn, delBtn);
        row.append(title, url, actions);
        listEl.appendChild(row);
      }
    }
    if (el('apNew')) el('apNew').addEventListener('click', () => { startNew(); nameEl.focus(); });
    provSel.addEventListener('change', syncProv);
    el('apSave').addEventListener('click', () => {
      try {
        if (provSel.value !== 'ollama' && keyEl.dataset.providerPending === '1') {
          if (baseEl.value.trim()) {
            delete keyEl.dataset.providerPending;
          } else {
            msgEl.textContent = '请先确认这把 Key 的接口地址，再保存配置。';
            return;
          }
        }
        const savedName = nameEl.value.trim();
        if (savedName && savedName !== editingName && list().some(x => x.name === savedName)) {
          if (!confirm(`配置「${savedName}」已存在，确定覆盖它吗？（若要新建请点取消并换个名字）`)) return;
        }
        const wasKeep = keepEl.checked;
        upsert({
          name: nameEl.value,
          provider: provSel.value,
          base: baseEl.value,
          model: modelEl ? modelEl.value : (savedName === editingName ? editingModel : ''),
          key: keyEl.value,
          keep: wasKeep
        });
        editingName = ''; editingModel = '';
        if (!wasKeep && provSel.value !== 'ollama') keyEl.value = '';
        nameEl.value = nextName();
        msgEl.textContent = `已保存配置「${savedName}」。已自动准备下一个名称「${nameEl.value}」，可继续添加或进入实验板块分别选用。`;
        render();
      } catch (e) {
        msgEl.textContent = '保存失败：' + e.message;
      }
    });
    if (el('apClearAll')) el('apClearAll').addEventListener('click', () => {
      if (!confirm('清空所有已保存的 API 配置（含本地记住的 Key）？')) return;
      saveLS([]); saveSS({}); savePicks({}); keyEl.value = ''; delete keyEl.dataset.providerPending; editingName = ''; nameEl.value = nextName(); notify(); render();
      msgEl.textContent = '已清空所有 API 配置。';
    });
    G.addEventListener('olorua:profiles-change', render);
    G.addEventListener('storage', e => { if (e.key === LS || e.key === null) render(); });
    syncProv();
    if (!nameEl.value.trim()) nameEl.value = nextName();
    render();
  }

  G.ApiProfiles = { list, get, upsert, remove, applyTo, attachPicker, autoAttach, PROV };
  if (G.document) {
    const boot = () => {
      mountManager();
      autoAttach();
      // monitor.js / resource-monitor.js 可能在 defer 顺序稍后挂载 DOM，补扫一次
      setTimeout(autoAttach, 150);
    };
    if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})(globalThis);
