/* 全站密钥余额。只访问已确认支持的官方接口，不读取模型对话。 */
(function (G) {
  'use strict';
  const byId = id => document.getElementById(id);
  const rows = [], pending = new Map();
  const services = new Map([
    ['https://api.deepseek.com', {name:'DeepSeek',path:'/user/balance'}],
    ['https://api.moonshot.cn', {name:'Kimi 国内',path:'/v1/users/me/balance',currency:'CNY'}],
    ['https://api.moonshot.ai', {name:'Kimi 国际',path:'/v1/users/me/balance',currency:'USD'}],
    ['https://openrouter.ai', {name:'OpenRouter',path:'/api/v1/credits',fallbackPath:'/api/v1/key',kind:'openrouter',currency:'USD'}]
  ]);
  const interval = 30000;

  function query(key, origin, service) {
    const requestId = origin + '|' + key;
    if (pending.has(requestId)) return pending.get(requestId);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const fetchJSON = path => fetch(origin + path, {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal
    });
    const result = fetchJSON(service.path).then(async response => {
      if (service.kind === 'openrouter') {
        if (response.ok) {
          const payload = (await response.json())?.data;
          if (payload && Number.isFinite(payload.total_credits) && Number.isFinite(payload.total_usage)) {
            const remaining = Number((payload.total_credits - payload.total_usage).toFixed(4));
            const used = Number(payload.total_usage.toFixed(4));
            return {info:{currency:'USD',total_balance:remaining},
              text:'USD ' + remaining + (remaining <= 0 ? '（余额不足）' : '') + '（已用 ' + used + '） · ' + new Date().toLocaleTimeString()};
          }
        } else if (response.status === 401) {
          return {error:'密钥无效'};
        } else if (response.status !== 403) {
          return {error:'查询失败，请稍后重试'};
        }
        const keyRes = await fetchJSON(service.fallbackPath);
        if (!keyRes.ok) return {error: keyRes.status === 401 ? '密钥无效' : '查询失败，请稍后重试'};
        const info = (await keyRes.json())?.data;
        if (!info) return {error:'OpenRouter 未返回余额信息'};
        const used = Number.isFinite(info.usage) ? Number(info.usage.toFixed(4)) : null;
        if (Number.isFinite(info.limit_remaining)) {
          const rem = Number(info.limit_remaining.toFixed(4));
          return {info:{currency:'USD',total_balance:rem},
            text:'USD ' + rem + (rem <= 0 ? '（余额不足）' : '') + '（Key 余量' + (used !== null ? '，已用 ' + used : '') + '） · ' + new Date().toLocaleTimeString()};
        }
        if (used !== null) {
          return {text:'Key 已用 USD ' + used + '（未设 Key 限额） · ' + new Date().toLocaleTimeString()};
        }
        return {error:'OpenRouter 未返回余额信息'};
      }
      if (!response.ok) return {error: response.status === 401 ? '密钥无效' : '查询失败，请稍后重试'};
      const data = await response.json();
      if (service.currency) {
        const amount = data?.data?.available_balance;
        if (data?.code !== 0 || !Number.isFinite(amount)) return {error:'Kimi 未返回可用余额'};
        return {info:{currency:service.currency,total_balance:amount},
          text:service.currency + ' ' + amount + (amount <= 0 ? '（余额不足）' : '') + ' · ' + new Date().toLocaleTimeString()};
      }
      const valid = Array.isArray(data.balance_infos) && data.balance_infos.filter(b =>
        b && ['CNY','USD'].includes(b.currency) && /^-?\d+(?:\.\d+)?$/.test(String(b.total_balance)));
      if (!valid?.length) return {error:'服务未返回余额'};
      const amount = valid.map(b => b.currency + ' ' + b.total_balance).join(' / ');
      return {info: valid[0], text: amount + (data.is_available === false ? '（余额不足）' : '') +
        ' · ' + new Date().toLocaleTimeString()};
    }).catch(() => ({error:'查询失败，请检查网络或跨域限制'}))
      .finally(() => { clearTimeout(timeout); pending.delete(requestId); });
    pending.set(requestId, result);
    return result;
  }

  function bind(key, base, container, primary = false) {
    if (!key || !base || !container) return;
    const line = document.createElement('div'), label = document.createElement('span');
    const button = document.createElement('button');
    line.className = 'key-balance';
    line.style.cssText = 'display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:5px 0;font-size:13px;line-height:1.5';
    button.type = 'button';
    button.style.cssText = 'flex:none;min-height:28px;padding:3px 9px;font-size:12px';
    button.textContent = '刷新余额';
    button.title = '页面可见时每 30 秒自动更新';
    line.append(label, button);
    container.after(line);
    let version = 0, last = 0, timer, next, baseline;
    function display(text) {
      label.textContent = '余额 · ' + text;
      if (primary && byId('balance')) byId('balance').textContent = label.textContent;
    }
    async function refresh(force = true) {
      if ((!force && document.hidden) || (!force && (timer || Date.now() - last < interval))) return;
      clearTimeout(timer);
      timer = null;
      clearTimeout(next);
      const token = key.value.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim(), address = base.value.trim();
      const id = ++version;
      button.hidden = true;
      button.disabled = false;
      let url;
      try { url = new URL(address); } catch {}
      if (key.dataset.providerPending) return display('请先选择服务商');
      if (key.id === 'iKey' && (!byId('iOn')?.checked || byId('iSame')?.checked)) return display('未启用独立连接');
      if (!url) return display('请填写接口地址');
      if (['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return display('本地模型：不花钱（无平台余额）');
      if (url.hostname === 'agi.tongji.edu.cn') return display('同济 AGI 没有余额查询接入');
      const service = services.get(url.origin);
      if (!service || url.username || url.password || url.protocol !== 'https:') {
        return display('此服务暂未接入余额查询');
      }
      if (!token || key.disabled) return display('填写 ' + service.name + ' 密钥后查询');
      button.hidden = false;
      next = setTimeout(() => refresh(), interval);
      last = Date.now();
      button.disabled = true;
      display('查询中…');
      const result = await query(token,url.origin,service);
      if (version !== id || token !== key.value.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim() || address !== base.value.trim()) return;
      button.disabled = false;
      let text = result.error || result.text;
      if (primary && result.info && byId('refreshBalance')) {
        const amount = Number(result.info.total_balance);
        if (!baseline || baseline.currency !== result.info.currency || baseline.token !== token || baseline.origin !== url.origin) baseline = {amount,token,origin:url.origin,currency:result.info.currency};
        if (baseline.amount > amount) text += ' · 本页估算已花 ' + (baseline.amount - amount).toFixed(4);
      }
      display(text);
      if (primary && result.info) G.CostMeter?.observeBalance(result.info.total_balance, result.info.currency, token, url.origin);
    }
    function changed() {
      version++; last = 0; clearTimeout(next);
      clearTimeout(timer);
      display('等待更新…');
      button.hidden = true;
      timer = setTimeout(refresh, 650);
    }
    for (const field of [base,key]) {
      field.addEventListener('input',changed);
      field.addEventListener('change',changed);
    }
    key.addEventListener('providerselected',changed);
    button.onclick = () => refresh();
    rows.push({refresh,changed});
    changed();
  }

  function init() {
    for (const [id,base] of [['apiKey','baseUrl'],['iKey','iBase'],['survivor-api-key','survivor-base-url'],['judge-api-key','judge-base-url']]) {
      const key = byId(id);
      bind(key,byId(base),key?.closest('.row, .connections'),id === 'apiKey');
    }
    const monitorKey = document.querySelector('#monPanel [data-k="key"]');
    bind(monitorKey,byId('monBase'),monitorKey?.closest('label'));
    document.addEventListener('change',event=>{
      if (event.target.matches('#provider,#iProvider,#iSame,#iOn,#monPanel [data-k="prov"]')) rows.forEach(r=>r.changed());
    });
    document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(); });
    window.addEventListener('pageshow',e=>{ if (e.persisted) refresh(); });
  }
  function refresh(force = true) { for (const row of rows) row.refresh(force); }
  G.KeyBalance = {refresh};
  window.addEventListener('load',init,{once:true});
})(window);
