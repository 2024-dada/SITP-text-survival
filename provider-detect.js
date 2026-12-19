/* 按 API Key 前缀识别服务商并自动填接口地址（全站统一，主站各页与 lab 共用）。
   设计原则：
   - 只看 Key 的开头格式，不把 Key 发给任何服务、不写进存档或报告；识别失败就保持原样，不猜数字。
   - sk- 开头的 Key 被 DeepSeek、OpenAI、Kimi、通义、智谱、同济等很多家共用，无法靠前缀区分；
     因此提供“同济 AGI”复选框：勾选时无条件按同济处理，不勾选时按下面的可区分前缀识别，
     只有裸 sk- 这种分不出来的才按项目常用的 DeepSeek 处理，并明确提示“可能不准，可手动改地址”。
   - 自动识别只改接口地址和模型名；用户手填过地址时默认不覆盖（除非地址为空）。
   接口：ProviderDetect.PROVIDERS、detect(key, options)、suggest(key, options)、attach(options)。
   Node 与浏览器双导出。 */
(function (G) {
  'use strict';
  // 地址均为各服务商官方文档给出的 OpenAI 兼容 base（chat/completions 直接可用）。
  // 前缀只列能可靠区分的；默认项放最后，作为兜底。
  var PROVIDERS = [
    { id: 'tongji', name: '同济 AGI', base: 'https://agi.tongji.edu.cn/v1', models: ['DeepSeek-V4.1-Flash'], prefix: null, forced: true },
    { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', models: [], test: /^sk-or-v1-[A-Za-z0-9]+$/ },
    { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', models: [], test: /^gsk_[A-Za-z0-9]+$/ },
    { id: 'modelgo', name: 'ModelGo', base: 'https://api.modelgo.ai/v1', models: [], test: /^mgk_[A-Za-z0-9]+$/ },
    { id: 'anthropic', name: 'Anthropic', base: 'https://api.anthropic.com/v1', models: [], test: /^sk-ant-[A-Za-z0-9_-]+$/ },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', models: [], test: /^sk-proj-[A-Za-z0-9_-]{20,}$/ },
    { id: 'google', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [], test: /^AIza[0-9A-Za-z_-]{30,}$/ },
    { id: 'zhipu', name: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4', models: [], test: /^[0-9a-z]{16,}\.[0-9a-z]{16,}$/i },
    { id: 'moonshot', name: 'Moonshot Kimi', base: 'https://api.moonshot.cn/v1', models: [], test: /^sk-kimi-[A-Za-z0-9_-]+$/i },
    { id: 'dashscope', name: '阿里云百炼（通义）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: [], test: /^sk-[0-9a-f]{32}$/i },
    { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', models: ['deepseek-chat'], test: /^sk-[A-Za-z0-9]{16,}$/, fallback: true }
  ];
  var TONGJI = PROVIDERS[0];

  function detect(key, options) {
    options = options || {};
    var k = String(key == null ? '' : key).trim();
    if (!k) return null;
    if (options.tongji === true) return clone(TONGJI); // 勾选同济：无条件优先，避免 sk- 混淆
    for (var i = 0; i < PROVIDERS.length; i++) {
      var p = PROVIDERS[i];
      if (!p.forced && p.test && p.test.test(k)) {
        var out = clone(p);
        out.ambiguous = !!p.fallback;
        return out;
      }
    }
    return null; // 无法识别：不猜、不改地址
  }

  // 只给出建议，不直接改 DOM；调用方决定要不要覆盖用户已填内容。
  function suggest(key, options) {
    var hit = detect(key, options);
    if (!hit) return null;
    return {
      id: hit.id, name: hit.name, base: hit.base, models: hit.models.slice(),
      ambiguous: !!hit.ambiguous,
      note: hit.ambiguous
        ? '这个 Key 以 sk- 开头，多家服务商都在用，分不出是哪家；先按项目常用的 DeepSeek 填地址。如果不是 DeepSeek，请手动改地址，或勾选“同济 AGI”。'
        : '已按 Key 开头识别为 ' + hit.name + ' 并填好接口地址；模型名如需要请点“获取模型列表”或手动改。'
    };
  }

  function clone(p) { return { id: p.id, name: p.name, base: p.base, models: (p.models || []).slice(), forced: !!p.forced, fallback: !!p.fallback }; }

  /* 把一个识别入口接到指定输入框：key 输入时自动识别并填 base（和空的 model），
     同济复选框勾选时无条件按同济处理。options: { keyId, baseId, modelId, tongjiId, statusId, onChange } */
  function attach(options) {
    if (typeof document === 'undefined') return null;
    options = options || {};
    var doc = document;
    var key = doc.getElementById(options.keyId), base = doc.getElementById(options.baseId);
    if (!key || !base) return null;
    var tongji = options.tongjiId ? doc.getElementById(options.tongjiId) : null;
    var status = options.statusId ? doc.getElementById(options.statusId) : null;
    var model = options.modelId ? doc.getElementById(options.modelId) : null;
    var applied = null;
    function apply() {
      var s = suggest(key.value, { tongji: !!(tongji && tongji.checked) });
      if (status) status.textContent = s ? s.note : '无法从 Key 开头识别服务商，请手动填写接口地址。';
      if (!s) return null;
      // 勾选同济或用户未填地址时才覆盖；地址已是别的值时保留，避免误改用户选择。
      var force = !!(tongji && tongji.checked);
      if (force || !base.value.trim()) base.value = s.base;
      if (model && !model.value.trim() && s.models.length) model.value = s.models[0];
      applied = s;
      if (typeof options.onChange === 'function') options.onChange(s);
      return s;
    }
    key.addEventListener('input', apply);
    key.addEventListener('change', apply);
    if (tongji) tongji.addEventListener('change', apply);
    var api = { apply: apply, current: function () { return applied; } };
    return api;
  }

  var api = { PROVIDERS: PROVIDERS, detect: detect, suggest: suggest, attach: attach };
  G.ProviderDetect = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
