/* 模型选择（v7.9.5 起；v8.0.0 改成“点输入框就弹出列表”；v8.1.1 加键盘与读屏支持）。
   原来“模型”只是输入框 + datalist：列表要先填 Key 读取才有；框里已有名字时浏览器只提示包含这几个字的项，
   所以点进去看起来什么都没有（组长 2026-12-15 反馈两次）。现在：
   - 点模型输入框（或旁边的 ▾）就在下面弹出全部选项：按接口地址给的常用模型 + “获取模型列表”从服务器读到的模型；
   - 打字时按输入过滤，点一项就填进去（触发 input / change，原有保存逻辑照常工作），并记住；
   - 列表里没有的模型照样可以手填。
   - 键盘：输入框里按 ↓ / ↑ 在选项间移动、Enter 选中、Esc 关闭、Tab 关闭并离开；▾ 按钮可用 Tab 聚焦后 Enter/空格展开。
   一个页面可以有多个模型框（生存日记页的求生者、裁判、岛屿各一个）：ModelPicker.attach(输入框id, 地址框id 或取地址的函数, datalist id)。
   只改界面，不碰 sim/ 的结算。 */
(function (G) {
  'use strict';
  const PRESETS = {
    'agi.tongji.edu.cn': ['DeepSeek-V4.1-Flash', 'GLM-5.3', 'GLM-5.3-Flash', 'MiMo-V2.6-Pro', 'MiMo-V2.6-Flash', 'Kimi-K3.1-Pro', 'Qwen4-35B-A3B', 'Qwen3.8-Flash-Next', 'Qwen3.8-27B', 'MiniMax-M3.1-Flash'],
    'api.moonshot.cn': ['kimi-k3.1-pro'],
    'api.moonshot.ai': ['kimi-k3.1-pro'],
    'api.deepseek.com': ['deepseek-chat', 'deepseek-reasoner'],
    local: ['olorua-v2', 'olorua-v2.2', 'qwen3-8b-base-8k']
  };
  function presetsFor(base) {
    try {
      const h = new URL(base).hostname;
      if (PRESETS[h]) return PRESETS[h];
      if (h === '127.0.0.1' || h === 'localhost') return PRESETS.local;
    } catch { }
    return [];
  }
  let styled = false;
  function style(doc) {
    if (styled) return; styled = true;
    const s = doc.createElement('style');
    s.textContent = '.mp-wrap{position:relative;display:inline-flex;align-items:center;gap:2px}.mp-btn{padding:2px 8px;min-width:0}' +
      '.mp-pop{position:absolute;left:0;top:100%;z-index:50;min-width:230px;max-height:300px;overflow:auto;margin-top:2px;background:var(--card,#1d2330);color:var(--ink,inherit);border:1px solid var(--line,#888);border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.35);padding:4px 0;font-size:.92rem}' +
      '.mp-pop .g{padding:4px 12px;color:var(--mute,#999);font-size:.8rem}.mp-pop .o{padding:5px 14px;cursor:pointer;white-space:nowrap}.mp-pop .o:hover,.mp-pop .o.on{background:var(--acc-soft,rgba(80,160,255,.18))}.mp-pop .o.act{background:var(--acc-soft,rgba(80,160,255,.18));outline:2px solid var(--acc,#3b82f6);outline-offset:-2px}.mp-pop .none{padding:6px 14px;color:var(--mute,#999)}';
    doc.head.appendChild(s);
  }
  function attach(inputId, baseRef, listId, storeKey) {
    const doc = G.document, input = doc.getElementById(inputId);
    if (!input || input.dataset.mp) return null;
    input.dataset.mp = '1'; style(doc);
    input.removeAttribute('list');   // 不再用浏览器自带的 datalist 提示（它会按已有文字过滤，看起来像没选项）
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    const baseOf = () => typeof baseRef === 'function' ? baseRef() : ((doc.getElementById(baseRef) || {}).value || '');
    const wrap = doc.createElement('span'); wrap.className = 'mp-wrap';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    const btn = doc.createElement('button'); btn.type = 'button'; btn.className = 'mp-btn'; btn.textContent = '▾'; btn.title = '选模型';
    btn.setAttribute('aria-label', '展开模型列表'); btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
    const pop = doc.createElement('div'); pop.className = 'mp-pop'; pop.hidden = true;
    pop.id = 'mp-pop-' + inputId;
    pop.setAttribute('role', 'listbox');
    pop.setAttribute('aria-label', '模型列表');
    input.setAttribute('aria-controls', pop.id);
    btn.setAttribute('aria-controls', pop.id);
    wrap.appendChild(btn); wrap.appendChild(pop);
    let filter = false, activeIdx = -1;
    const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const setExpanded = v => {
      input.setAttribute('aria-expanded', v ? 'true' : 'false');
      btn.setAttribute('aria-expanded', v ? 'true' : 'false');
    };
    const render = () => {
      const pre = presetsFor(baseOf().trim());
      const fetched = [...(((listId && doc.getElementById(listId)) || {}).children || [])].map(o => o.value).filter(v => v && !pre.includes(v));
      const q = filter ? input.value.trim().toLowerCase() : '';
      const f = a => q ? a.filter(m => m.toLowerCase().includes(q)) : a;
      const cur = input.value.trim();
      let k = 0;
      const grp = (t, a) => a.length ? `<div class="g" role="presentation">${t}</div>` + a.map(m => `<div class="o${m === cur ? ' on' : ''}" role="option" aria-selected="${m === cur ? 'true' : 'false'}" id="${pop.id}-o${k}" data-k="${k++}" data-v="${esc(m)}">${esc(m)}</div>`).join('') : '';
      const html = grp('常用', f(pre)) + grp('服务器上读到的', f(fetched));
      pop.innerHTML = html || `<div class="none" role="presentation">${pre.length || fetched.length ? '没有匹配的，直接按你填的名字用' : '这个地址没有常用列表：先填 Key，点“获取模型列表”，或直接手填'}</div>`;
      activeIdx = -1;
      input.removeAttribute('aria-activedescendant');
    };
    const open = () => { filter = false; render(); pop.hidden = false; setExpanded(true); };
    const close = () => { pop.hidden = true; setExpanded(false); activeIdx = -1; input.removeAttribute('aria-activedescendant'); };
    const opts = () => [...pop.querySelectorAll('.o')];
    const setActive = i => {
      const a = opts(); if (!a.length) return;
      activeIdx = (i + a.length) % a.length;
      a.forEach((el, k) => el.classList.toggle('act', k === activeIdx));
      input.setAttribute('aria-activedescendant', a[activeIdx].id);
      if (a[activeIdx].scrollIntoView) a[activeIdx].scrollIntoView({ block: 'nearest' });
    };
    const choose = v => {
      input.value = v; close();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      if (storeKey) try { const b = baseOf(); if (b && storeKey.base) G.localStorage.setItem(storeKey.base, b.trim().replace(/\/+$/, '')); G.localStorage.setItem(storeKey.model, v); } catch { }
    };
    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', () => { if (!pop.hidden) { filter = true; render(); } });
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { if (!pop.hidden) { e.stopPropagation(); close(); } return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (pop.hidden) open();
        e.preventDefault();
        const a = opts(); if (!a.length) return;
        if (e.key === 'ArrowDown') setActive(activeIdx < 0 ? 0 : activeIdx + 1);
        else setActive(activeIdx < 0 ? a.length - 1 : activeIdx - 1);
      } else if (e.key === 'Enter' && !pop.hidden && activeIdx >= 0) {
        const a = opts(); if (!a[activeIdx]) return;
        e.preventDefault(); choose(a[activeIdx].dataset.v);
      } else if (e.key === 'Tab' && !pop.hidden) close();
    });
    btn.addEventListener('mousedown', e => { e.preventDefault(); });   // 鼠标点 ▾ 不抢走输入框焦点
    btn.addEventListener('click', () => { if (!pop.hidden) { close(); return; } input.focus(); if (pop.hidden) open(); });
    pop.addEventListener('mousedown', e => {
      e.preventDefault();
      const o = e.target.closest('.o'); if (!o) return;
      choose(o.dataset.v);
    });
    input.addEventListener('blur', () => setTimeout(close, 120));
    return { open, close, render };
  }
  function init() {
    // 主页、单局观察、日记页的（求生者）模型框；与 sim/ui.js、sim/train-ui.js 用同一个存储键，刷新不丢
    attach('modelName', 'baseUrl', 'modelList', { base: 'olorua.multi.base', model: 'olorua.multi.model' });
  }
  G.ModelPicker = { PRESETS, presetsFor, attach };
  if (G.document) { if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', init); else init(); }
})(globalThis);
