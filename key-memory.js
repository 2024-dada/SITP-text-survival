/* “记住 Key”：在 #apiKey 旁加一个勾选框。勾上后把 Key 存进本机浏览器（localStorage），取消勾选就删掉。
   v6.1 起每个页面分开存：主页用原来的存储项（olorua.sitp.model-api-key，旧 Key 不丢），
   其他页面在后面加页面名，如 olorua.sitp.model-api-key.multi、olorua.sitp.model-api-key.story。
   一个页面填的 Key 不会出现在别的页面。sim/train-ui.js 启动时会读主页那一项，这里在它之后把输入框换成本页自己的 Key。
   Key 只在本机，不进存档、记录和导出。 */
(function () {
  'use strict';
  const BASE = 'olorua.sitp.model-api-key';
  const page = (() => {
    const f = (decodeURIComponent(location.pathname).split('/').pop() || 'index.html').replace(/\.html?$/i, '');
    return f === '' || f === 'index' || f === 'train' ? '' : f;
  })();
  const KEY = BASE + (page ? '.' + page : '');
  const ls = {
    get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
    set: (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); return true; } catch { return false; } }
  };
  function init() {
    const input = document.getElementById('apiKey');
    if (!input || document.getElementById('rememberKey')) return;
    const label = document.createElement('label');
    label.title = '把 Key 存在这台电脑的浏览器里，只给本页用，刷新后自动填好。共享电脑不要勾。';
    label.innerHTML = '<input id="rememberKey" type="checkbox"> 记住 Key（仅本页）';
    (input.closest('label') || input).after(label);
    const box = label.querySelector('input');
    box.checked = !!ls.get(KEY);
    /* v6.2：输入时不再每敲一个字就写一次盘（防抖 450ms）；正在“选服务商”流程中（providerPending）先不落盘，
       等 provider-autofill 选定/取消后派发 providerselected 再统一落盘。取消时输入框被清空，这里顺手删掉已记住的旧 Key。 */
    let timer = null;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const save = () => { cancel(); if (box.checked && !input.disabled && !input.dataset.providerPending && input.dataset.apiProfileApplying !== '1') ls.set(KEY, input.value.trim()); };
    const queue = () => { if (!box.checked || input.disabled || input.dataset.providerPending || input.dataset.apiProfileApplying === '1') return; cancel(); timer = setTimeout(save, 450); };
    box.addEventListener('change', () => { if (box.checked) save(); else { cancel(); ls.set(KEY, ''); } });
    input.addEventListener('input', queue);
    input.addEventListener('change', save);
    input.addEventListener('providerselected', save);
  }
  /* 页面加载完、train-ui.js 填过主页的 Key 之后，换成本页自己的 Key（不覆盖已由 API 配置档案填入的 Key）。 */
  function fill() {
    const input = document.getElementById('apiKey');
    if (!input || !page || input.disabled) return;
    const saved = ls.get(KEY);
    if (input.value.trim()) return;   // 已由 API 配置档案或用户填入时，不覆盖
    if (!saved) return;
    input.dataset.apiProfileApplying = '1';
    try {
      input.value = saved;
      input.dispatchEvent(new Event('input'));   // 让依赖输入框的部分（如多人页余额查询）按本页的 Key 刷新
    } finally {
      delete input.dataset.apiProfileApplying;
    }
  }
  if (document.readyState === 'complete') { init(); fill(); }
  else if (document.readyState === 'interactive') { init(); document.addEventListener('DOMContentLoaded', fill); }
  else document.addEventListener('DOMContentLoaded', () => { init(); fill(); });
  window.KeyMemory = { page, storageKey: KEY };
})();
