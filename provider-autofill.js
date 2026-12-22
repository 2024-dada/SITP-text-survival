/* 所有密钥框共用。只在用户选定服务商之后更新这一组连接。 */
(function (G) {
  'use strict';
  const doc = G.document, providers = G.ProviderDetect;
  if (!doc || !providers) return;
  const groups = [
    ['apiKey','baseUrl','modelName','主模型'],
    ['apKey','apBase',null,'主页 API 配置'],
    ['iKey','iBase','iModel','岛屿模型'],
    ['monKey','monBase','monModel','监管裁判'],
    ['resKey','resBase','resModel','资源记录 AI'],
    ['survivor-api-key','survivor-base-url','survivor-model','求生者'],
    ['judge-api-key','judge-base-url','judge-model','审查员']
  ];
  const defaults = {'moonshot-global':'kimi-k3.1-pro',moonshot:'kimi-k3.1-pro', deepseek:'deepseek-chat', tongji:'DeepSeek-V4.1-Flash'};
  const style = doc.createElement('style');
  style.textContent = `
  #provider-dialog{box-sizing:border-box;width:min(440px,94vw);max-height:90dvh;overflow:auto;margin:auto;padding:22px;border:1px solid #47645e;border-radius:14px;background:#101c1e;color:#edf5f2;text-align:left;font:15px/1.55 system-ui}
  #provider-dialog::backdrop{background:#020909ad}
  #provider-dialog h2{color:inherit;margin:0;font-size:20px}
  #provider-dialog p{color:#bed0cc;margin:8px 0 15px;font-size:13px;overflow-wrap:anywhere}
  #provider-dialog .pd-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px}
  #provider-dialog :is(button,select,input){display:block;box-sizing:border-box;width:100%;min-width:0;min-height:42px;color:inherit;background:#1c3031;border:1px solid #466061;border-radius:7px;padding:8px;font:inherit;cursor:pointer}
  #provider-dialog select{margin:6px 0}
  #provider-dialog button:hover,#provider-dialog button:focus-visible{border-color:#bddc99}
  #provider-dialog [hidden]{display:none}
  #provider-dialog #pd-apply{background:#c5dfaa;color:#142112;font-weight:700}
  #provider-dialog #pd-apply:disabled{opacity:.5}
  #provider-dialog .pd-actions{display:flex;gap:10px;margin-top:14px}
  button.pd-open{font-size:12px;min-height:32px;margin:4px 0;padding:4px 9px;max-width:100%;white-space:normal}
  `;
  doc.head.append(style);
  const dialog = doc.createElement('dialog');
  dialog.id = 'provider-dialog';
  dialog.setAttribute('aria-labelledby','pd-title');
  dialog.innerHTML = '<h2 id="pd-title">选择服务商</h2><p id="pd-info"></p><div class="pd-grid"></div>' +
    '<label for="pd-provider">全部服务商</label><select id="pd-provider"><option value="">请选择</option></select>' +
    '<input id="pd-address" type="url" aria-label="自定义接口地址" placeholder="https://…/v1" hidden>' +
    '<p id="pd-hint" role="status"></p><div class="pd-actions"><button type="button" id="pd-cancel">取消</button><button type="button" id="pd-apply" disabled>确定</button></div>';
  const get = id => dialog.querySelector('#pd-'+id);
  const list = get('provider'), address = get('address');
  for (const item of providers.CATALOG) list.add(new Option(item.name,item.id));
  list.add(new Option('自定义接口','custom'));
  let active;
  function preview() {
    const p = providers.byId(list.value);
    address.hidden = list.value !== 'custom';
    get('hint').textContent = p ? p.base : address.hidden ? '选择后自动填写接口地址。' : '请确认地址属于你的服务商。';
    get('apply').disabled = !list.value;
  }
  function finish(apply) {
    if (!active) return;
    const {key,base,model,button,source} = active;
    const p = providers.byId(list.value);
    if (apply && !p) {
      try {
        const url = new URL(address.value.trim());
        const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        if (list.value !== 'custom' || (url.protocol !== 'https:' && !local) || url.username || url.password || url.hash || url.search) throw Error();
      } catch { get('hint').textContent = '请填写有效的 HTTPS 接口地址，或本机 HTTP 地址。'; address.focus(); return; }
    }
    active = null;
    if (dialog.open) dialog.close();
    const cleared = !apply && !!key.dataset.providerPending;
    delete key.dataset.providerPending;
    if (cleared) { key.value = ''; key.dispatchEvent(new Event('input', { bubbles: true })); }   // 取消后通知监听方（如“记住 Key”同步删掉旧 Key）
    if (apply) {
      const next = p ? p.base : address.value.trim();
      const changed = next.replace(/\/+$/,'') !== base.value.trim().replace(/\/+$/,'');
      const isLocal = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(next);
      base.value = next;
      if (p && model && defaults[p.id] && (changed || !model.value.trim() || (p.id.startsWith('moonshot') && !/^(kimi|moonshot)/i.test(model.value)))) {
        model.value = defaults[p.id];
      }
      if (source) source.value = p?.id === 'tongji' || /^https:\/\/agi\.tongji\.edu\.cn\//i.test(next) ? 'tongji' : isLocal ? 'ollama' : 'remote';
      button.textContent = (p?.name || '自定义') + ' · 更换';
      base.dispatchEvent(new Event('input',{bubbles:true}));
      base.dispatchEvent(new Event('change',{bubbles:true}));
      if (model) {
        model.dispatchEvent(new Event('input',{bubbles:true}));
        model.dispatchEvent(new Event('change',{bubbles:true}));
      }
    }
    key.dispatchEvent(new Event('providerselected',{bubbles:true}));
    if (!apply && !key.value) key.focus();
    const pendingKey = groups.map(([id]) => doc.getElementById(id)).find(el => el && el.dataset.providerPending && el.value.trim());
    if (pendingKey) setTimeout(() => pendingKey.dispatchEvent(new Event('blur')), 0);
  }
  for (const id of ['moonshot','deepseek','tongji','openai']) {
    const b = doc.createElement('button');
    b.type = 'button'; b.dataset.provider = id;
    b.textContent = id === 'moonshot' ? 'Kimi · 国内' : providers.byId(id).name;
    b.onclick = () => { list.value = id; finish(true); };
    dialog.querySelector('.pd-grid').append(b);
  }
  list.onchange = preview;
  get('apply').onclick = () => finish(true);
  get('cancel').onclick = () => finish(false);
  dialog.oncancel = e => { e.preventDefault(); finish(false); };
  function wire([id,baseId,modelId,label]) {
    const key = doc.getElementById(id), base = doc.getElementById(baseId), model = modelId ? doc.getElementById(modelId) : null;
    if (!key || !base || key.dataset.pd) return;
    key.dataset.pd = '1';
    const source = id === 'monKey' ? doc.querySelector('#monPanel [data-k="prov"]') :
      id === 'resKey' ? doc.querySelector('#resPanel [data-k="prov"]') :
      doc.getElementById(id === 'apiKey' ? 'provider' : id === 'iKey' ? 'iProvider' : id === 'apKey' ? 'apProv' : '');
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'pd-open'; button.textContent = '选服务商';
    (key.closest('label') || key).after(button);
    let timer;
    function open() {
      clearTimeout(timer);
      if (key.disabled) { delete key.dataset.providerPending; return; }
      if (active || dialog.open) return;
      active = {key,base,model,button,source};
      list.value = '';
      address.value = base.value;
      get('info').textContent = label + ' · 请选择签发这把 Key 的平台。通过同济调用 Kimi，请选同济 AGI。' +
        (key.dataset.providerPending ? '取消会清空刚输入的 Key。' : '');
      preview();
      dialog.showModal();
    }
    button.onclick = open;
    key.addEventListener('input',e=>{
      clearTimeout(timer);
      if (key.dataset.apiProfileApplying === '1') { delete key.dataset.providerPending; return; }
      if (!key.value.trim()) { delete key.dataset.providerPending; return; }
      key.dataset.providerPending = '1';
      if (e.inputType === 'insertFromPaste' || e.inputType === 'insertReplacementText') open();
      else if (!e.inputType || (e.data && e.data.length > 1)) timer = setTimeout(open,50);
    },true);
    key.addEventListener('blur',()=>{ if (key.dataset.apiProfileApplying !== '1' && key.dataset.providerPending && key.value.trim()) open(); });
    key.addEventListener('change',()=>{ if (key.dataset.apiProfileApplying !== '1' && key.dataset.providerPending) open(); });
    key.addEventListener('keydown',e=>{ if (e.key === 'Enter' && key.dataset.providerPending) {e.preventDefault(); open();} });
    base.addEventListener('input',()=>{
      const match = providers.CATALOG.find(p=>p.base===base.value.trim());
      button.textContent = match ? match.name+' · 更换' : '选服务商';
    });
  }
  function init() {
    if (!dialog.isConnected) doc.body.append(dialog);
    groups.forEach(wire);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded',init); else init();
  G.ProviderAutofill = {init,groups};
})(globalThis);
