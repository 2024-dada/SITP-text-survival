/* Key 花费显示（主页面与多人页共用）。
   - 金额以 DeepSeek、Kimi 官方余额的下降为准：每次查到余额，比上次低多少就记为花了多少；余额变多（充值）只更新基准，不算花费。
   - “本次”从点运行开始算，“累计”存在本机浏览器（localStorage），可以清零。
   - 同时累计 tokens 数，作为参考。不记录 Key 本身，只存一个 8 位校验码，用来分辨换了 Key（换 Key 时只重设基准，不把差额算成花费）。
   - 不支持余额查询的服务只显示 tokens。
   - 本机模型（如本地 Ollama）不花钱：用 addUsage(u, {local:true}) 记，只计入“本次”的本地 tokens，金额显示 0，不进累计。 */
(function (G) {
  'use strict';
  const STORE = 'olorua.cost-meter.v1';
  const fresh = () => ({ spent: 0, prompt: 0, completion: 0, calls: 0, currency: '', localCalls: 0, localTokens: 0 });
  let store = { cumulative: fresh(), lastBalance: null, keyTag: '', since: '' };
  try { const j = JSON.parse(localStorage.getItem(STORE) || 'null'); if (j && j.cumulative) store = Object.assign(store, j); } catch { }
  let run = fresh(), runActive = false, runLabel = '本次';
  const boxes = [];

  function tag(key) {
    let h = 2166136261;
    for (const c of String(key || '')) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(store)); } catch { } }
  const money = (v, cur) => `${cur === 'CNY' ? '¥' : cur === 'USD' ? '$' : (cur ? cur + ' ' : '')}${v.toFixed(4)}`;
  const tokens = r => `${r.calls} 次请求 · 输入 ${r.prompt.toLocaleString()} / 输出 ${r.completion.toLocaleString()} tokens`;

  function spentText(record, currency) {
    if (!currency) return '—';
    const other = currency === 'USD' ? 'CNY' : 'USD';
    return money(record.spent, currency) + (record.otherSpent ? ' / ' + money(record.otherSpent, other) : '');
  }

  function render() {
    const cur = store.cumulative.currency || run.currency;
    for (const box of boxes) {
      const loc = run.localCalls ? ` · 本地模型 ${run.localCalls} 次请求 / ${run.localTokens.toLocaleString()} tokens（免费）` : '';
      const paid = run.calls ? `${spentText(run, run.currency || cur)} · ${tokens(run)}` : (run.localCalls ? money(0, cur || 'CNY') : `${spentText(run, run.currency || cur)} · ${tokens(run)}`);
      box.run.textContent = `${runLabel}：${paid}${loc}${runActive ? ' · 进行中' : ''}`;
      box.total.textContent = `累计：${spentText(store.cumulative, cur)} · ${tokens(store.cumulative)}${store.since ? ` · 自 ${store.since} 起` : ''}`;
    }
  }

  function mount(container) {
    if (!container) return;
    container.classList.add('costMeter');
    container.innerHTML = '';
    const title = document.createElement('strong'); title.textContent = 'Key 花费';
    const runEl = document.createElement('span'); runEl.setAttribute('aria-live', 'polite');
    const totalEl = document.createElement('span');
    const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = '累计清零';
    const note = document.createElement('small');
    note.textContent = '金额按 DeepSeek 或 Kimi 账户余额下降估算，人民币和美元分开显示（其他服务只显示 tokens；本地模型不花钱，记 0），运行中约每 30 秒更新一次。';
    reset.onclick = () => { if (confirm('把累计花费清零？“本次”不受影响。')) { store.cumulative = fresh(); store.since = new Date().toLocaleString(); save(); render(); } };
    container.append(title, runEl, totalEl, reset, note);
    const oldIdx = boxes.findIndex(b => b.container === container);
    if (oldIdx >= 0) boxes[oldIdx] = { container, run: runEl, total: totalEl };
    else boxes.push({ container, run: runEl, total: totalEl });
    render();
  }

  function startRun(label) { run = fresh(); runActive = true; runLabel = label || '本次'; render(); }
  function endRun() { runActive = false; render(); }
  function addUsage(u, opts = {}) {
    if (!u) return;
    const p = Number(u.prompt_tokens) || 0, c = Number(u.completion_tokens) || 0;
    const n = Number.isFinite(Number(u.calls)) ? Number(u.calls) : 1;
    if (opts.local || u.local) { run.localCalls += n; run.localTokens += p + c; render(); return; }
    run.prompt += p; run.completion += c; run.calls += n;
    store.cumulative.prompt += p; store.cumulative.completion += c; store.cumulative.calls += n;
    if (!store.since) store.since = new Date().toLocaleString();
    save(); render();
  }
  function observeBalance(total, currency, key, origin = 'https://api.deepseek.com') {
    const value = Number(total);
    if (!Number.isFinite(value)) return;
    if (!['CNY','USD'].includes(currency)) return;
    for (const record of [store.cumulative,run]) {
      if (record.currency && record.currency !== currency) {
        [record.spent, record.otherSpent] = [record.otherSpent || 0, record.spent];
      }
      record.currency = currency;
    }
    const t = tag(key);
    const balKey = `${t}|${origin}|${currency}`;
    if (!store.lastBalances || typeof store.lastBalances !== 'object') store.lastBalances = {};
    const prevBal = Object.prototype.hasOwnProperty.call(store.lastBalances, balKey)
      ? store.lastBalances[balKey]
      : (store.lastBalance !== null && store.keyTag === t && store.lastOrigin === origin && store.lastCurrency === currency ? store.lastBalance : null);
    if (prevBal !== null && value < prevBal - 1e-9) {
      const d = prevBal - value;
      store.cumulative.spent += d; run.spent += d;
    }
    store.lastBalances[balKey] = value;
    store.lastBalance = value; store.keyTag = t;
    store.lastOrigin = origin; store.lastCurrency = currency;
    if (!store.since) store.since = new Date().toLocaleString();
    save(); render();
  }
  G.CostMeter = { mount, startRun, endRun, addUsage, observeBalance, snapshot: () => ({ run: { ...run }, cumulative: { ...store.cumulative } }) };
})(globalThis);
