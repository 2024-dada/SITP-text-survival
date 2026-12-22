/* 按 API Key 前缀识别服务商并自动填接口地址（全站统一，主站各页与 lab 共用）。
   设计原则：
   - 只看 Key 的开头格式，不把 Key 发给任何服务、不写进存档或报告；识别失败就保持原样，不猜数字。
   - 前缀能可靠区分的服务商自动识别；前缀不唯一（很多家用 sk- 或随机串）的放进“服务商目录”，
     由研究者一键选官方地址，绝不根据模棱两可的前缀猜一家。
   - sk- 裸开头被 DeepSeek、OpenAI、Kimi、百炼、同济等共用，分不出；默认按项目常用的 DeepSeek
     兜底并明确提示可手改/勾选同济/在目录里选。
   - 同济复选框勾选时无条件优先（解决 sk- 混淆）；自动识别只改接口地址和空模型名，
     用户已填的地址不覆盖。
   接口：ProviderDetect.PROVIDERS、CATALOG、detect(key, options)、suggest(key, options)、
        byId(id)、attach(options)。
   Node 与浏览器双导出。地址均来自各服务商官方文档或 LiteLLM 提供者文档。 */
(function (G) {
  'use strict';

  // 能按 Key 前缀可靠识别的服务商。forced=tongji 专用；fallback=兜底，标 ambiguous。
  // 顺序：特殊前缀在前，裸 sk- 兜底放最后，避免被泛化规则先吃掉。
  var PROVIDERS = [
    { id: 'tongji', name: '同济 AGI', base: 'https://agi.tongji.edu.cn/v1', models: ['DeepSeek-V4.1-Flash'], forced: true },
    { id: 'opencode', name: 'OpenCode Zen', base: 'https://opencode.ai/zen/v1', models: [], test: /^oc_sk_[A-Za-z0-9_-]{12,}$/ },
    { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', models: [], test: /^sk-or-v1-[A-Za-z0-9]+$/ },
    { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', models: [], test: /^gsk_[A-Za-z0-9]+$/ },
    { id: 'modelgo', name: 'ModelGo', base: 'https://api.modelgo.ai/v1', models: [], test: /^mgk_[A-Za-z0-9]+$/ },
    { id: 'anthropic', name: 'Anthropic', base: 'https://api.anthropic.com/v1', models: [], test: /^sk-ant-[A-Za-z0-9_-]+$/ },
    { id: 'xai', name: 'xAI / Grok', base: 'https://api.x.ai/v1', models: [], test: /^xai-[A-Za-z0-9_-]{16,}$/ },
    { id: 'huggingface', name: 'Hugging Face', base: 'https://router.huggingface.co/v1', models: [], test: /^hf_[A-Za-z0-9]{20,}$/ },
    { id: 'nvidia', name: 'NVIDIA NIM', base: 'https://integrate.api.nvidia.com/v1', models: [], test: /^nvapi-[A-Za-z0-9_-]{20,}$/ },
    { id: 'replicate', name: 'Replicate', base: 'https://api.replicate.com/v1', models: [], test: /^r8_[A-Za-z0-9]{20,}$/ },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', models: [], test: /^sk-proj-[A-Za-z0-9_-]{20,}$/ },
    { id: 'google', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [], test: /^AIza[0-9A-Za-z_-]{30,}$/ },
    { id: 'zhipu', name: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4', models: [], test: /^[0-9a-z]{16,}\.[0-9a-z]{16,}$/i },
    { id: 'moonshot', name: 'Moonshot Kimi', base: 'https://api.moonshot.cn/v1', models: [], test: /^sk-kimi-[A-Za-z0-9_-]+$/i },
    { id: 'dashscope', name: '阿里云百炼（通义）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: [], test: /^sk-[0-9a-f]{32}$/i },
    { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', models: ['deepseek-chat'], test: /^sk-[A-Za-z0-9]{16,}$/, fallback: true }
  ];
  var TONGJI = PROVIDERS[0];

  // 服务商目录：Key 前缀不唯一或无法识别时，研究者一键选官方兼容地址。
  // 只列有公开 OpenAI 兼容地址的服务商；不确定的地址不编造，研究者仍可手动填。
  var CATALOG = [
    { id: 'tongji', name: '同济 AGI', base: 'https://agi.tongji.edu.cn/v1', region: '国内', note: '校园平台，勾选同济复选框优先' },
    { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', region: '国内', note: 'sk- 开头，多家共用' },
    { id: 'zhipu', name: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4', region: '国内', note: 'Key 形如 id.secret' },
    { id: 'dashscope', name: '阿里云百炼（通义）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', region: '国内', note: '地域不同地址不同，北京为默认' },
    { id: 'moonshot', name: 'Kimi · 国内', base: 'https://api.moonshot.cn/v1', region: '国内', note: '' },
    { id: 'moonshot-global', name: 'Kimi · 国际', base: 'https://api.moonshot.ai/v1', region: '国际', note: '' },
    { id: 'minimax', name: 'MiniMax', base: 'https://api.minimaxi.com/v1', region: '国内', note: '' },
    { id: 'siliconflow', name: '硅基流动 SiliconFlow', base: 'https://api.siliconflow.cn/v1', region: '国内', note: '中转平台，Key 多为 sk- 开头' },
    { id: 'modelgo', name: 'ModelGo', base: 'https://api.modelgo.ai/v1', region: '国内', note: 'mgk_ 开头可自动识别' },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', region: '国外', note: 'sk-proj- 开头可自动识别' },
    { id: 'anthropic', name: 'Anthropic Claude', base: 'https://api.anthropic.com/v1', region: '国外', note: 'sk-ant- 开头可自动识别' },
    { id: 'google', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', region: '国外', note: 'AIza 开头可自动识别' },
    { id: 'xai', name: 'xAI / Grok', base: 'https://api.x.ai/v1', region: '国外', note: 'xai- 开头可自动识别' },
    { id: 'opencode', name: 'OpenCode Zen', base: 'https://opencode.ai/zen/v1', region: '中转', note: 'oc_sk_ 开头可自动识别；若浏览器报跨域 CORS 属服务端限制' },
    { id: 'opencode-go', name: 'OpenCode Go', base: 'https://opencode.ai/zen/go/v1', region: '中转', note: 'OpenCode Go 订阅入口' },
    { id: 'openrouter', name: 'OpenRouter（中转）', base: 'https://openrouter.ai/api/v1', region: '中转', note: 'sk-or-v1- 开头可自动识别' },
    { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', region: '国外', note: 'gsk_ 开头可自动识别' },
    { id: 'mistral', name: 'Mistral AI', base: 'https://api.mistral.ai/v1', region: '国外', note: 'Key 前缀不公开，请在目录里选' },
    { id: 'together', name: 'Together AI', base: 'https://api.together.xyz/v1', region: '国外', note: 'Key 前缀不公开，请在目录里选' },
    { id: 'fireworks', name: 'Fireworks AI', base: 'https://api.fireworks.ai/inference/v1', region: '国外', note: 'Key 前缀不公开，请在目录里选' },
    { id: 'cerebras', name: 'Cerebras', base: 'https://api.cerebras.ai/v1', region: '国外', note: 'Key 前缀不公开，请在目录里选' },
    { id: 'sambanova', name: 'SambaNova', base: 'https://api.sambanova.ai/v1', region: '国外', note: 'Key 前缀不公开，请在目录里选' },
    { id: 'nvidia', name: 'NVIDIA NIM', base: 'https://integrate.api.nvidia.com/v1', region: '国外', note: 'nvapi- 开头可自动识别' },
    { id: 'huggingface', name: 'Hugging Face', base: 'https://router.huggingface.co/v1', region: '国外', note: 'hf_ 开头可自动识别' },
    { id: 'replicate', name: 'Replicate', base: 'https://api.replicate.com/v1', region: '国外', note: 'r8_ 开头可自动识别' },
    { id: 'cohere', name: 'Cohere', base: 'https://api.cohere.com/compatibility/v1', region: '国外', note: 'OpenAI 兼容地址，Key 前缀请按官方' }
  ];

  function detect(key, options) {
    options = options || {};
    var k = String(key == null ? '' : key).trim();
    if (!k) return null;
    if (options.tongji === true) return copy(TONGJI); // 勾选同济：无条件优先，避免 sk- 混淆
    for (var i = 0; i < PROVIDERS.length; i++) {
      var p = PROVIDERS[i];
      if (!p.forced && p.test && p.test.test(k)) {
        var out = copy(p);
        out.ambiguous = !!p.fallback;
        return out;
      }
    }
    return null; // 无法识别：不猜、不改地址
  }

  function suggest(key, options) {
    var hit = detect(key, options);
    if (!hit) return null;
    return {
      id: hit.id, name: hit.name, base: hit.base, models: hit.models.slice(),
      ambiguous: !!hit.ambiguous,
      note: hit.ambiguous
        ? '这个 Key 以 sk- 开头，多家服务商共用，分不出是哪家；先按项目常用的 DeepSeek 填地址。如果不是 DeepSeek，可在“选服务商”里直接选，或手动改地址、勾选“同济 AGI”。'
        : '已按 Key 开头识别为 ' + hit.name + ' 并填好接口地址；模型名如需要请点“获取模型列表”或手动改。'
    };
  }

  function byId(id) {
    for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === id) {
      var p = CATALOG[i];
      return { id:p.id, name:p.name, base:p.base, models:[] };
    }
    for (var j = 0; j < PROVIDERS.length; j++) if (PROVIDERS[j].id === id) return copy(PROVIDERS[j]);
    return null;
  }

  function copy(p) { return { id: p.id, name: p.name, base: p.base, models: (p.models || []).slice(), forced: !!p.forced, fallback: !!p.fallback }; }

  /* 把一个识别入口接到指定输入框。options: { keyId, baseId, modelId, tongjiId, catalogId, statusId, onChange }
     catalogId 是“选服务商”下拉框 id：选一项就按它的官方地址填，并同步同济复选框。 */
  function attach(options) {
    if (typeof document === 'undefined') return null;
    options = options || {};
    var doc = document;
    var key = doc.getElementById(options.keyId), base = doc.getElementById(options.baseId);
    if (!key || !base) return null;
    var tongji = options.tongjiId ? doc.getElementById(options.tongjiId) : null;
    var catalog = options.catalogId ? doc.getElementById(options.catalogId) : null;
    var status = options.statusId ? doc.getElementById(options.statusId) : null;
    var model = options.modelId ? doc.getElementById(options.modelId) : null;
    var timer = null;
    function setStatus(text) { if (status) status.textContent = text; }
    function fill(p, note) {
      base.value = p.base; base.dataset.pd = '1';
      base.dispatchEvent(new Event('input', { bubbles:true }));
      base.dispatchEvent(new Event('change', { bubbles:true }));
      if (model && !model.value.trim() && p.models.length) model.value = p.models[0];
      setStatus(note || ('已按 ' + p.name + ' 填好接口地址；模型名请点“获取模型列表”或手动填。'));
      if (typeof options.onChange === 'function') options.onChange(p);
    }
    function apply() {
      if (key.dataset.apiProfileApplying === '1') return null;
      var s = suggest(key.value, { tongji: !!(tongji && tongji.checked) });
      if (!s) { setStatus('无法从 Key 开头识别服务商：请在“选服务商”里选一家，或手动填接口地址。'); return null; }
      if (catalog) catalog.value = s.id;
      // 勾选同济或用户未填地址才覆盖；地址已是别的值时保留，避免误改用户选择。
      var force = !!(tongji && tongji.checked);
      if (force || !base.value.trim() || base.dataset.pd === '1') fill(s, s.note);
      else setStatus(s.note);
      return s;
    }
    function schedule() { if (key.dataset.apiProfileApplying === '1') return; clearTimeout(timer); timer = setTimeout(apply, 350); }
    key.addEventListener('input', schedule);
    key.addEventListener('change', schedule);
    if (tongji) tongji.addEventListener('change', function () {
      if (tongji.checked) { if (catalog) catalog.value = 'tongji'; fill(byId('tongji'), '同济 AGI：已按官方地址处理，忽略 Key 前缀。'); }
      else apply();
    });
    if (catalog) catalog.addEventListener('change', function () {
      var p = byId(catalog.value);
      if (!p) return;
      if (tongji) tongji.checked = (p.id === 'tongji');
      fill(p);
    });
    if (key.value.trim()) apply();
    return { apply: apply };
  }

  var api = { PROVIDERS: PROVIDERS, CATALOG: CATALOG, detect: detect, suggest: suggest, byId: byId, attach: attach };
  G.ProviderDetect = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
