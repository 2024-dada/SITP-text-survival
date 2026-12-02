/* “记住 Key”：在 #apiKey 旁加一个勾选框。勾上后把 Key 存进本机浏览器（localStorage），
   主页和多人页共用同一个存储项；取消勾选就删掉。旧主页删除后由这里接手（原先只有旧主页能保存 Key）。
   Key 只在本机，不进存档、记录和导出。 */
(function () {
  'use strict';
  const KEY = 'olorua.sitp.model-api-key';
  const ls = {
    get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
    set: (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); return true; } catch { return false; } }
  };
  function init() {
    const input = document.getElementById('apiKey');
    if (!input || document.getElementById('rememberKey')) return;
    const label = document.createElement('label');
    label.title = '把 Key 存在这台电脑的浏览器里，刷新后自动填好。共享电脑不要勾。';
    label.innerHTML = '<input id="rememberKey" type="checkbox"> 记住 Key';
    (input.closest('label') || input).after(label);
    const box = label.querySelector('input');
    box.checked = !!ls.get(KEY);
    const save = () => { if (box.checked && !input.disabled) ls.set(KEY, input.value.trim()); };
    box.addEventListener('change', () => { if (box.checked) save(); else ls.set(KEY, ''); });
    input.addEventListener('input', save);
    input.addEventListener('change', save);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
