/* 各页面共用：在 API Key 旁加“同济 AGI”复选框和“选服务商”下拉，填 Key 时按前缀自动识别并填好接口地址。
   不填写 Key 不改动任何东西；同济复选框勾选时无条件按同济处理（避免 sk- 混淆）；
   前缀认不出的服务商在“选服务商”里一键选官方地址。
   识别逻辑在 provider-detect.js；本文件只管生成界面并接线，不碰结算、不上传 Key、不写存档。
   加载顺序：provider-detect.js 先于本文件；本文件 defer 等 DOM 就绪即可。 */
(function (G) {
  'use strict';
  var doc = G.document;
  if (!doc || !G.ProviderDetect) return;
  var D = G.ProviderDetect;

  // 自包含样式：下拉与复选框在窄屏换行，不撑破布局；各站主题变量优先，缺失时用中性色。
  if (!doc.getElementById('provider-autofill-style')) {
    var style = doc.createElement('style');
    style.id = 'provider-autofill-style';
    style.textContent = '.tongji-auto,.provider-catalog{display:inline-flex;align-items:center;gap:4px;margin:4px 8px 0 0;font-size:.9em;white-space:nowrap}' +
      '.provider-catalog select{max-width:210px;min-width:120px}' +
      '@media(max-width:520px){.tongji-auto,.provider-catalog{white-space:normal;margin-right:0}.provider-catalog select{max-width:100%}}';
    (doc.head || doc.documentElement).appendChild(style);
  }

  // 每个连接组：key 输入框 → 接口地址框、模型框、状态提示、同济复选框、服务商下拉。
  // 主站主页/多人/日记：apiKey + baseUrl + modelName；
  // lab：survivor-api-key / judge-api-key + 对应 base/model/status。
  var GROUPS = [
    { key:'apiKey', base:'baseUrl', model:'modelName', status:'connMsg', tongji:'tongjiAuto', catalog:'providerCatalog' },
    { key:'survivor-api-key', base:'survivor-base-url', model:'survivor-model', status:'survivor-connection-status', tongji:'survivor-tongji-auto', catalog:'survivor-provider-catalog' },
    { key:'judge-api-key', base:'judge-base-url', model:'judge-model', status:'judge-connection-status', tongji:'judge-tongji-auto', catalog:'judge-provider-catalog' }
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

  function addCatalog(key, id) {
    var sel = doc.getElementById(id);
    if (sel) return sel;
    var label = doc.createElement('label');
    label.className = 'provider-catalog';
    label.title = 'Key 前缀认不出或想换服务商时，在这里直接选，自动填官方 OpenAI 兼容接口地址。';
    label.innerHTML = '选服务商 <select id="' + id + '"><option value="">自动识别 / 手动</option>' + D.CATALOG.map(function (p) {
      return '<option value="' + p.id + '">' + p.region + ' · ' + p.name + '</option>';
    }).join('') + '</select>';
    var anchor = key.closest('label') || key;
    if (anchor.parentNode) anchor.parentNode.insertBefore(label, anchor.nextSibling);
    return doc.getElementById(id);
  }

  function wire(group) {
    var key = doc.getElementById(group.key), base = doc.getElementById(group.base);
    if (!key || !base || key.dataset.pd) return;
    key.dataset.pd = '1';
    var tongji = addCheckbox(key, group.tongji);
    var catalog = addCatalog(key, group.catalog);
    D.attach({
      keyId: group.key, baseId: group.base, modelId: group.model,
      tongjiId: group.tongji, catalogId: group.catalog, statusId: group.status
    });
  }

  function init() { for (var i = 0; i < GROUPS.length; i++) wire(GROUPS[i]); }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
  G.ProviderAutofill = { init:init, groups:GROUPS };
})(globalThis);
