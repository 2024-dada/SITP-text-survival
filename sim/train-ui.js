/* “模型训练（高阶）”页 train.html 的公共部分：模型连接、花费表。
   给批量跑局器（sim/batchrun.js）和轮回实验（sim/lives.js）提供 G.MultiUI = { conn, download, isLocal }。
   Key 只从本机浏览器读（与主页面/多人页同一处），不写进任何进度、记录或导出。 */
(function (G) {
  'use strict';
  if (typeof document === 'undefined') return;
  const P = G.SimPolicies, $ = id => document.getElementById(id);
  const OLLAMA_BASE = 'http://127.0.0.1:11434/v1', OLLAMA_MODEL = 'qwen3:8b';
  const ls = { get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { } } };
  const isLocal = () => P.isLocalEndpoint($('baseUrl').value.trim());
  /* 模型来源：在线 API（DeepSeek 等）、同济大学 AGI、本地 Ollama。各自记住上一次用的地址和模型（不含 Key）。 */
  const TONGJI_BASE = 'https://agi.tongji.edu.cn/v1', TONGJI_MODEL = 'DeepSeek-V4.1-Flash';
  const providerOf = base => P.isLocalEndpoint(base) ? 'ollama' : /(^|\/\/)agi\.tongji\.edu\.cn/i.test(base) ? 'tongji' : 'remote';
  const PROVIDER_DEFAULT = { remote: ['https://api.deepseek.com/v1', 'deepseek-chat'], tongji: [TONGJI_BASE, TONGJI_MODEL], ollama: [OLLAMA_BASE, OLLAMA_MODEL] };
  const PROVIDER_KEY = { remote: 'olorua.multi.remote', tongji: 'olorua.multi.tongji', ollama: 'olorua.multi.local' };
  function switchProvider() {
    const cur = { base: $('baseUrl').value.trim(), model: $('modelName').value.trim() }, was = providerOf(cur.base), want = $('provider').value;
    try { if (cur.base) localStorage.setItem(PROVIDER_KEY[was], JSON.stringify(cur)); } catch { }
    let prev = null; try { prev = JSON.parse(localStorage.getItem(PROVIDER_KEY[want]) || 'null'); } catch { }
    if (prev && providerOf(prev.base || '') !== want) prev = null;
    $('baseUrl').value = (prev && prev.base) || PROVIDER_DEFAULT[want][0]; $('modelName').value = (prev && prev.model) || PROVIDER_DEFAULT[want][1];
  }
  /* 读取模型列表（OpenAI 兼容 /models；同济 AGI、DeepSeek、Ollama 都支持）。只把 Key 放在请求头里。 */
  async function listModels() {
    const base = $('baseUrl').value.trim().replace(/\/+$/, ''), local = P.isLocalEndpoint(base), key = local ? '' : $('apiKey').value.trim();
    if (!base) { $('connMsg').textContent = '请先填 Base URL。'; return; }
    if (!key && !local) { $('connMsg').textContent = '请先填 Key 再获取模型列表。'; return; }
    $('connMsg').textContent = '正在读取模型列表……';
    try {
      const r = await fetch(base.replace(/\/chat\/completions$/, '') + '/models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
      if (!r.ok) throw Error(r.status === 401 ? 'Key 无效（HTTP 401）' : 'HTTP ' + r.status);
      const j = await r.json(), ids = (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean).sort();
      $('modelList').innerHTML = ids.map(id => `<option value="${String(id).replace(/"/g, '&quot;')}"></option>`).join('');
      $('connMsg').textContent = ids.length ? `读到 ${ids.length} 个模型：${ids.slice(0, 8).join('、')}${ids.length > 8 ? '……' : ''}（点模型框可选）` : '服务没有返回模型。';
    } catch (e) { $('connMsg').textContent = '读取模型列表失败：' + e.message + (/HTTP/.test(e.message) ? '' : '（可能是网络、校园 VPN 或跨域 CORS 限制）'); }
  }

  function syncProvider() {
    const local = isLocal();
    $('provider').value = providerOf($('baseUrl').value.trim());
    $('apiKey').disabled = local; $('apiKey').placeholder = local ? '本地模型不需要 Key' : '';
    $('ollamaHelp').hidden = !local;
  }
  function conn() {
    const base = $('baseUrl').value.trim().replace(/\/+$/, ''), model = $('modelName').value.trim(), local = P.isLocalEndpoint(base);
    const key = local ? '' : $('apiKey').value.trim();
    ls.set('olorua.multi.base', base); ls.set('olorua.multi.model', model);
    if (!base || !model || (!key && !local)) return null;
    return { endpoint: /\/chat\/completions$/.test(base) ? base : base + '/chat/completions', model, apiKey: key, local, maxTokens: 800, historyTurns: 4, improvise: !!(G.SimReferee && G.SimReferee.uiOn()), thinking: !!(G.SimPolicies && G.SimPolicies.thinkingOn && G.SimPolicies.thinkingOn()),
      onCall: (sv, u) => G.CostMeter?.addUsage(u, { local }) };
  }
  function download(name, text, type = 'text/plain') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function testConn() {
    const c = conn(); if (!c) { $('connMsg').textContent = isLocal() ? '请填写模型名（如 qwen3:8b）。' : '请填写 Base URL、模型和 Key。'; return; }
    $('connMsg').textContent = c.local ? '测试中……（本地模型第一次要载入显存，可能要十几秒）' : '测试中……';
    const t0 = Date.now();
    try {
      await P.makeCaller({ ...c, maxTokens: 60 })([{ role: 'user', content: '只回复 JSON：{"ok":true}' }]);
      $('connMsg').textContent = `连接正常（${((Date.now() - t0) / 1000).toFixed(1)} 秒）。${c.local ? '本地模型不花钱。' : ''}`;
    } catch (e) { $('connMsg').textContent = '连接失败：' + e.message + (c.local ? '。多半是 Ollama 没在运行，或没把本网站加进 OLLAMA_ORIGINS（设置步骤见多人页）。' : ''); }
  }
  G.MultiUI = G.MultiUI || { conn, download, isLocal };
  function init() {
    if (!$('trainConn')) return;
    $('baseUrl').value = ls.get('olorua.multi.base') || ls.get('olorua.sitp.model-api-base-url') || 'https://api.deepseek.com/v1';
    $('modelName').value = ls.get('olorua.multi.model') || ls.get('olorua.sitp.model-api-model') || 'deepseek-chat';
    $('apiKey').value = ls.get('olorua.sitp.model-api-key');
    syncProvider();
    $('provider').onchange = () => {
      switchProvider();
      conn(); syncProvider(); $('connMsg').textContent = '';
      for (const id of ['brDays', 'lvDays']) $(id)?.dispatchEvent(new Event('input'));
    };
    $('baseUrl').addEventListener('input', syncProvider);
    // v7.1：粘贴 Key 时按开头自动识别运营商、填好地址并读模型列表（只在“在线 API”来源下；同济、Ollama 不动）。
    let keyTimer = null;
    $('apiKey').addEventListener('input', () => {
      if ($('provider').value !== 'remote') return;
      const hit = P.detectProvider($('apiKey').value);
      if (!hit) return;
      if ($('baseUrl').value.trim().replace(/\/+$/, '') !== hit.base) {
        $('baseUrl').value = hit.base;
        $('modelName').value = /deepseek/.test(hit.base) ? 'deepseek-chat' : '';
        syncProvider();
      }
      $('connMsg').textContent = `已按 Key 识别为 ${hit.name}，地址已填好，正在读取模型列表……`;
      clearTimeout(keyTimer); keyTimer = setTimeout(listModels, 900);
    });    $('testConn').onclick = testConn;
    $('listModels').onclick = listModels;
    G.CostMeter?.mount($('costMeter'));
  }
  document.addEventListener('DOMContentLoaded', init);
})(globalThis);
