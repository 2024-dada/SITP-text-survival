/* 各页面共用：在 API Key 旁加“同济 AGI”复选框，填 Key 时按前缀自动识别并填好接口地址。
   不填写 Key 不改动任何东西；同济复选框勾选时无条件按同济 AGI 填地址（避免 sk- 混淆）。
   识别逻辑在 provider-detect.js；本文件只管界面接线，不碰结算、不上传 Key、不写存档。
   加载顺序：provider-detect.js 先于本文件；本文件 defer 等 DOM 就绪即可。 */
(function (G) {
  'use strict';
  var doc = G.document;
  if (!doc || !G.ProviderDetect) return;
  var D = G.ProviderDetect;

  // 每个连接组：key 输入框 → 接口地址框、模型框、状态提示、同济复选框。
  // 主站主页/多人/日记：apiKey + baseUrl + modelName；
  // lab：survivor-api-key / judge-api-key + 对应 base/model/status。
  var GROUPS = [
    { key:'apiKey', base:'baseUrl', model:'modelName', status:'connMsg', tongji:'tongjiAuto' },
    { key:'survivor-api-key', base:'survivor-base-url', model:'survivor-model', status:'survivor-connection-status', tongji:'survivor-tongji-auto' },
    { key:'judge-api-key', base:'judge-base-url', model:'judge-model', status:'judge-connection-status', tongji:'judge-tongji-auto' }
  ];

  function addCheckbox(key, id) {
    var box = doc.getElementById(id);
    if (box) return box;
    var label = doc.createElement('label');
    label.className = 'tongji-auto';
    label.title = '勾选后直接按同济 AGI 处理（地址 https://agi.tongji.edu.cn/v1），不勾选则按 Key 开头自动识别其他服务商；很多 Key 都以 sk- 开头，分不清时勾选这个。';
    label.innerHTML = '<input id="' + id + '" type="checkbox"> 同济 AGI';
    var anchor = key.closest('label') || key;
    if (anchor.parentNode) anchor.parentNode.insertBefore(label, anchor.nextSibling);
    return doc.getElementById(id);
  }

  function wire(group) {
    var key = doc.getElementById(group.key), base = doc.getElementById(group.base);
    if (!key || !base || key.dataset.pd) return;
    key.dataset.pd = '1';
    var model = group.model && doc.getElementById(group.model);
    var status = group.status && doc.getElementById(group.status);
    var tongji = addCheckbox(key, group.tongji);
    var timer = null;
    function apply(immediate) {
      var s = D.suggest(key.value, { tongji: !!(tongji && tongji.checked) });
      if (!s) { if (status && immediate) status.textContent = '无法从 Key 开头识别服务商，请手动填接口地址。'; return; }
      var want = s.base, force = !!(tongji && tongji.checked);
      if (force || !base.value.trim() || base.dataset.pd === '1') {
        if (base.value.trim().replace(/\/+$/, '') !== want.replace(/\/+$/, '')) {
          base.value = want; base.dataset.pd = '1';
          base.dispatchEvent(new Event('input', { bubbles:true }));
          base.dispatchEvent(new Event('change', { bubbles:true }));
        }
      }
      if (model && !model.value.trim() && s.models.length) model.value = s.models[0];
      if (status) status.textContent = s.note;
    }
    function schedule() { clearTimeout(timer); timer = setTimeout(function () { apply(true); }, 350); }
    key.addEventListener('input', schedule);
    key.addEventListener('change', schedule);
    if (tongji) tongji.addEventListener('change', function () { apply(true); });
    if (key.value.trim()) apply(false);
  }

  function init() { for (var i = 0; i < GROUPS.length; i++) wire(GROUPS[i]); }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
  G.ProviderAutofill = { init:init, groups:GROUPS };
})(globalThis);
