/* v7.9.5：模型下拉框。
   原来“模型”只是一个输入框加 datalist：列表要先填 Key 读取才有，而且框里已有模型名时浏览器只提示包含这几个字的选项，
   点进去看起来什么都没有（组长 2026-12-15 反馈）。这里在输入框旁边加一个真正的下拉框：
   - 选项 = 按接口地址给出的常用模型 + 用“获取模型列表”从服务器读到的模型；
   - 选中后填进输入框（触发 input / change，原有的保存与换算逻辑照常工作）；输入框仍可手填别的名字。
   只改界面，不碰 sim/ 的结算。 */
(function (G) {
  'use strict';
  const PRESETS = {
    'agi.tongji.edu.cn': ['DeepSeek-V4.1-Flash', 'GLM-5.3', 'GLM-5.3-Flash', 'MiMo-V2.6-Pro', 'MiMo-V2.6-Flash', 'Kimi-K3.1-Pro', 'Qwen4-35B-A3B', 'Qwen3.8-Flash-Next', 'Qwen3.8-27B', 'MiniMax-M3.1-Flash'],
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
  function init() {
    const doc = G.document, input = doc.getElementById('modelName');
    if (!input || doc.getElementById('modelPick')) return;
    const sel = doc.createElement('select');
    sel.id = 'modelPick'; sel.title = '从列表里选模型（列表里没有的可以直接在左边框里填）';
    const host = input.closest('label') || input;
    host.insertAdjacentElement('afterend', sel);
    const fill = () => {
      const base = (doc.getElementById('baseUrl') || {}).value || '';
      const fetched = [...((doc.getElementById('modelList') || {}).children || [])].map(o => o.value).filter(Boolean);
      const pre = presetsFor(base.trim());
      const cur = input.value.trim();
      const all = [...new Set([...pre, ...fetched])];
      const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      sel.innerHTML = '<option value="">▾ 选模型</option>' +
        (pre.length ? `<optgroup label="常用">${pre.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}</optgroup>` : '') +
        (fetched.filter(m => !pre.includes(m)).length ? `<optgroup label="服务器上读到的">${fetched.filter(m => !pre.includes(m)).map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}</optgroup>` : '') +
        (!all.length ? '<option value="" disabled>（先填接口地址和 Key，点“获取模型列表”）</option>' : '');
      sel.value = all.includes(cur) ? cur : '';
    };
    sel.addEventListener('change', () => {
      if (!sel.value) return;
      input.value = sel.value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      // 记住选择（与 sim/ui.js、sim/train-ui.js 用同一个键），刷新页面不丢
      try { const b = (doc.getElementById('baseUrl') || {}).value; if (b) G.localStorage.setItem('olorua.multi.base', b.trim().replace(/\/+$/, '')); G.localStorage.setItem('olorua.multi.model', sel.value); } catch { }
    });
    sel.addEventListener('focus', fill);
    sel.addEventListener('mousedown', fill);
    input.addEventListener('input', fill);
    const base = doc.getElementById('baseUrl'); if (base) { base.addEventListener('input', fill); base.addEventListener('change', fill); }
    const prov = doc.getElementById('provider'); if (prov) prov.addEventListener('change', () => setTimeout(fill, 0));
    const dl = doc.getElementById('modelList'); if (dl && G.MutationObserver) new MutationObserver(fill).observe(dl, { childList: true });
    fill(); setTimeout(fill, 300);   // 页面脚本会在载入后填入保存的地址和模型，稍后再同步一次
  }
  G.ModelPicker = { PRESETS, presetsFor };
  if (G.document) { if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', init); else init(); }
})(globalThis);
