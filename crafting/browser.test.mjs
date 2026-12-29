import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// 与其他浏览器检查同一个找法：CHROME 环境变量优先，其次 Linux Chrome、Windows Chrome、Edge；可用 CHROME 指定路径
const edgePath = [process.env.CHROME, '/usr/bin/google-chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => existsSync(p));
if (!edgePath) { console.error('未找到 Chrome/Edge（可用环境变量 CHROME 指定浏览器路径）'); process.exit(2); }
const names = ['index.html', 'style.css', 'materials.js', 'core.js', 'crafting.js', 'ai.js', 'report.js', 'island3d.js', 'verification.js', 'verification-ui.js', 'tour.js', 'app.js', 'balance.js', 'pack-ui.js', 'dedup-ui.js', 'shared/validate.js', 'shared/dedupe.js', 'shared/catalog.json', 'shared/aliases.json', 'shared/ranges.json', 'shared/gaps.json', 'shared/unit-mass.json', 'shared/candidates/batch-01.json'];
const files = new Map(await Promise.all(names.map(async name => [name, await readFile(new URL(name, import.meta.url))])));
// lab 页面通过 ../ 引用全站统一的识别脚本和岛屿底图，测试服务器需要把它们映射到根路径。
for (const rootName of ['provider-detect.js', 'provider-autofill.js', 'api-profiles.js', 'data.js']) files.set('/' + rootName, await readFile(new URL('../' + rootName, import.meta.url)));
console.log('测试 app.js SHA-256：' + createHash('sha256').update(files.get('app.js')).digest('hex'));
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const name = path === '/crafting/' ? 'index.html' : path.startsWith('/crafting/') ? path.slice('/crafting/'.length) : path;
  if (!files.has(name)) { res.writeHead(404).end(); return; }
  res.writeHead(200, {'Content-Type': name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store'}).end(files.get(name));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const sessionKey = 'olorua.lab.session.v1';
const survivorKey = 'test-survivor-secret-8271';
const judgeKey = 'test-reviewer-secret-5392';
const scienceMarker = 'SCIENCE_PRIVATE_MARKER_42';
const profile = await mkdtemp(join(tmpdir(), 'olorua-lab-cdp-'));
console.log('浏览器临时数据及下载目录：' + profile);
const browser = spawn(edgePath, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', '--user-data-dir=' + profile,
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-component-update', '--disable-sync', '--disable-extensions', 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });
browser.on('error', err => { console.error('无法启动浏览器（' + edgePath + '）：' + err.message); process.exit(2); });
let stderr = '';
browser.stderr.on('data', chunk => { stderr += chunk.toString(); });
const results = [];
const exceptions = [];
const blocked = [];
const downloads = [];
let socket;
let nextId = 0;
let pageSession;
const pending = new Map();

async function waitFor(fn, description, timeout = 12000) {
  const end = Date.now() + timeout;
  let value;
  do {
    value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 40));
  } while (Date.now() < end);
  throw Error('等待超时：' + description);
}
function command(method, params = {}, sessionId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP 超时：' + method)); }, 12000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, pageSession);
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
const js = value => JSON.stringify(value);
const click = id => evaluate(`document.getElementById(${js(id)}).click()`);
const set = (id, value) => evaluate(`(() => { const el = document.getElementById(${js(id)}); el.value = ${js(value)}; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
const saved = () => evaluate(`JSON.parse(localStorage.getItem(${js(sessionKey)}) || 'null')`);
const requests = () => evaluate('window.__mockRequests');
async function test(name, fn) {
  try { await fn(); results.push({ name, status: '通过' }); console.log('通过 ' + name); }
  catch (error) { results.push({ name, status: '失败', error: error.message }); console.error('失败 ' + name + '：' + error.message); }
}
async function waitPage() {
  await waitFor(() => evaluate("document.readyState === 'complete' && !!document.getElementById('start-btn')").catch(() => false), '页面加载');
}
const mockScript = `(() => {
  window.__mockRequests = [];
  window.__mockFail = false;
  window.__mockFailModel = null;
  window.__mockHoldModel = null;
  window.__mockRelease = null;
  window.__mockActions = [{type:'gather',material:'fiber',amount:1000},{type:'craft',product:'cord'}];
  window.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    window.__mockRequests.push({url:String(url),method:init.method,headers:init.headers,body});
    if ((body?.model || 'models') === window.__mockHoldModel) {
      window.__mockHoldModel = null;
      await new Promise(resolve => { window.__mockRelease = resolve; });
      window.__mockRelease = null;
    }
    if (window.__mockFail || body?.model === window.__mockFailModel) {
      window.__mockFail = false;
      window.__mockFailModel = null;
      return new Response(JSON.stringify({error:{message:'模拟模型失败'}}), {status:503,headers:{'Content-Type':'application/json'}});
    }
    if (['https://api.moonshot.cn/v1/users/me/balance','https://api.moonshot.ai/v1/users/me/balance'].includes(String(url))) {
      const available_balance = String(url).includes('.cn/') ? 12.345 : 0;
      return new Response(JSON.stringify({code:0,data:{available_balance,cash_balance:1,voucher_balance:2}}),{status:200});
    }
    if (String(url)==='https://openrouter.ai/api/v1/credits') {
      if (init.headers.Authorization.endsWith('KEYONLY')) return new Response(JSON.stringify({error:{message:'Forbidden'}}),{status:403});
      return new Response(JSON.stringify({data:{total_credits:25.5,total_usage:5.25}}),{status:200});
    }
    if (String(url)==='https://openrouter.ai/api/v1/key') {
      return new Response(JSON.stringify({data:{limit:10,limit_remaining:4.5,usage:5.5}}),{status:200});
    }
    if (String(url)==='https://api.deepseek.com/user/balance') {
      const amount = init.headers.Authorization.endsWith('A') ? '11.25' : '22.50';
      return new Response(JSON.stringify({is_available:true,balance_infos:[{currency:'CNY',total_balance:amount}]}));
    }
    if (!body) return new Response(JSON.stringify({data:[{id:'survivor-test'}]}), {status:200,headers:{'Content-Type':'application/json'}});
    let content;
    if (body.model === 'reviewer-test' && body.messages[0].content.includes('功能验证设计员')) content = JSON.stringify(window.__verification);
    else if (body.model === 'reviewer-test' && body.messages[0].content.includes('实验设计审查员')) content = typeof window.__proposal === 'string' ? window.__proposal : JSON.stringify(window.__proposal);
    else if (body.model === 'survivor-test') content = JSON.stringify({action:window.__mockActions.shift() || {type:'observe'},thought:'模拟决定'});
    else if (body.model === 'reviewer-test' && body.messages.some(m => m.content.includes('本次是与研究者讨论'))) content = '模拟审查员聊天回复：这是待核查的模拟记录。';
    else if (body.model === 'reviewer-test') content = JSON.stringify({items:[{severity:'黄色',step:1,description:'模拟审查意见',evidence:'行动记录',suggestion:'核对账目',priority:'P1'}]});
    else return new Response(JSON.stringify({error:{message:'未配置的模拟模型'}}), {status:400,headers:{'Content-Type':'application/json'}});
    return new Response(JSON.stringify({model:body.model,choices:[{message:{content}}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}), {status:200,headers:{'Content-Type':'application/json'}});
  };
})()`;

try {
  const wsURL = await waitFor(() => /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr)?.[1], 'Edge DevTools 地址');
  socket = new WebSocket(wsURL);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once:true }); socket.addEventListener('error', reject, { once:true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timer); pending.delete(message.id);
      if (message.error) entry.reject(Error(message.error.message)); else entry.resolve(message.result || {});
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (message.method === 'Fetch.requestPaused') {
      const url = message.params.request.url;
      const allowed = url.startsWith(origin + '/') || url === 'about:blank';
      if (!allowed) blocked.push(url);
      command(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', allowed ? {requestId:message.params.requestId} : {requestId:message.params.requestId,errorReason:'BlockedByClient'}, message.sessionId).catch(e => exceptions.push(e.message));
    }
    if (message.method === 'Browser.downloadWillBegin') downloads.push({ ...message.params, state:'started' });
    if (message.method === 'Browser.downloadProgress') {
      const item = downloads.find(x => x.guid === message.params.guid);
      if (item) item.state = message.params.state;
    }
  });
  const target = await command('Target.createTarget', {url:'about:blank'});
  pageSession = (await command('Target.attachToTarget', {targetId:target.targetId, flatten:true})).sessionId;
  await command('Page.enable', {}, pageSession);
  await command('Runtime.enable', {}, pageSession);
  await command('Fetch.enable', {patterns:[{urlPattern:'*',requestStage:'Request'}]}, pageSession);
  await command('Page.addScriptToEvaluateOnNewDocument', {source:mockScript}, pageSession);
  await command('Browser.setDownloadBehavior', {behavior:'allow',downloadPath:profile,eventsEnabled:true});
  await command('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false}, pageSession);
  await command('Page.navigate', {url:origin + '/crafting/'}, pageSession);
  await waitPage();

  const sentinels = {'olorua.ui.v1':'{"theme":"main-site-sentinel"}','olorua.story.rules':'["existing-rule"]','olorua.multi.setup.v1':'{"mainSite":"unchanged"}','olorua.cost-meter.v1':'{"cumulative":17}'};
  await evaluate(`Object.entries(${js(sentinels)}).forEach(([k,v]) => localStorage.setItem(k,v))`);
  await test('页面加载且无未捕获异常', async () => {
    assert.equal(await evaluate("document.title.includes('Olorua Crafting')"), true);
    assert.deepEqual(exceptions, []);
    assert.deepEqual(blocked, []);
  });

  await test('只读教程、空白创作、材料累加和初始总量预设', async () => {
    assert.equal(await evaluate("document.getElementById('craft-id').value"),'');
    assert.equal(await evaluate("document.querySelector('#practice-now,#craft-simulate-btn,#trial-load-harpoon,#trial-run-btn')===null"),true);
    assert.equal(await evaluate("document.getElementById('tour').open"),true);
    await click('skip-tour');
    assert.equal(await evaluate("document.getElementById('tour').open"),false);
    await evaluate("window.__tourBeforeReload=true");
    await command('Page.reload',{},pageSession);
    await waitFor(()=>evaluate("!window.__tourBeforeReload && document.readyState==='complete' && document.getElementById('tour').open"),'再次进站仍可选择');
    await click('begin-tour');
    assert.equal(await evaluate("document.querySelectorAll('#tour-screen .craft-card').length"),4);
    assert.equal(await evaluate("document.querySelectorAll('#tour-screen .tour-line').length") >= 12, true);
    assert.match(await evaluate("document.getElementById('tour-screen').textContent"), /查重/);
    assert.match(await evaluate("document.getElementById('tour-screen').textContent"), /竹筒水壶/);
    assert.equal(await evaluate("document.querySelectorAll('#tour-screen input,#tour-screen textarea,#tour-screen select').length"),0);
    for (const width of [360,1440]) {
      await command('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false},pageSession);
      assert.equal(await evaluate("document.getElementById('tour').scrollWidth<=innerWidth+2"),true,'范例超宽 '+width);
    }
    await click('finish-tour');
    assert.equal(await evaluate("document.getElementById('tour').open"),false);
    assert.equal(await evaluate("document.getElementById('craft-id').value"),'');
    await set('craft-name','保留我的设计');
    await click('learn');
    assert.equal(await evaluate("document.getElementById('tour-screen').textContent.includes('保留我的设计')"),false);
    await click('tour-back');
    await click('skip-tour');
    assert.equal(await evaluate("document.getElementById('craft-name').value"),'保留我的设计');
    await set('craft-name','');
    assert.equal(await evaluate("document.getElementById('craft-picker').options.length"),1);
    await set('craft-id','mat');
    await set('craft-name','编织垫');
    await evaluate("for (const [key,n] of [['fiber',5],['bark',4]]) for(let i=0;i<n;i++) document.querySelector('[data-material='+key+']').click()");
    await evaluate("for (const [id,v] of [['amount',1500],['time',35]]) {const el=document.getElementById('craft-'+id);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))}");
    await click('craft-balance');
    await click('craft-check-btn');
    assert.equal(await evaluate("document.getElementById('craft-waste').value"),'300');
    assert.match(await evaluate("document.getElementById('craft-check-output').textContent"),/无结算阻断项/);
    await set('craft-picker','');
    await set('craft-recipe',JSON.stringify({inputs:{vine:1600,cord:400,branch:600},amount:2200,waste:400,time:55}));
    await evaluate("document.querySelector('[data-material=vine]').click()");
    assert.equal(await evaluate("JSON.parse(document.getElementById('craft-recipe').value).inputs.vine"),1800);
    await set('craft-recipe',JSON.stringify({inputs:{vine:1600,cord:400,branch:600},amount:2200,waste:400,time:55}));
    await evaluate("document.querySelector('#stock-fields').parentElement.open=true");
    await evaluate('new Promise(resolve => setTimeout(resolve, 50))');
    await click('weave-kit');
    await evaluate("document.querySelector('#stock-fields input').value='0'");
    await click('apply-stock');
    assert.equal(await evaluate("JSON.parse(document.getElementById('material-quantities-json').value).fiber"),8000);
    assert.equal(await evaluate("JSON.parse(document.getElementById('material-quantities-json').value).wood"),0);
    assert.equal(await evaluate("JSON.parse(document.getElementById('material-quantities-json').value).stone === undefined"),true);
    await evaluate("document.querySelector('#stock-fields').parentElement.open=false");
    await set('material-quantities-json','');
  });

  await test('Crafting 工作台有清晰三步结构、移动导航和响应式排版', async () => {
    const structure = await evaluate(`(() => {
      const s=document.getElementById('crafting');
      return !!s && !!document.querySelector('.top-nav a[href="../"]') &&
        ['craft-recipe-title','craft-agreement-title','craft-export-title'].every(id=>!!document.getElementById(id)) &&
        !!s.querySelector('.crafting-grid') && !!s.querySelector('.crafting-reference-grid');
    })()`);
    assert.equal(structure, true, 'Crafting 三步工作台或导航链接缺失');
    const craftButtons = await evaluate("[...document.querySelectorAll('#crafting button')].filter(b => b.offsetParent !== null).every(b => { const r=b.getBoundingClientRect(); return r.width > 0 && r.height >= 38; })");
    assert.equal(craftButtons, true, 'Crafting 按钮触控尺寸或布局异常');
    await command('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:false},pageSession);
    await set('craft-kind','cutting');
    await set('craft-facility','kiln');
    const recipe = await evaluate("JSON.parse(document.getElementById('craft-recipe').value)");
    assert.equal(recipe.tool.kind,'cutting');
    assert.equal(recipe.facility,'kiln');
    await evaluate("document.getElementById('craft-kind').closest('details').open=true");
    await click('craft-add');
    assert.equal(await evaluate("document.querySelectorAll('.craft-row').length"),4);
    await evaluate("document.querySelector('.craft-row:last-child button').click()");
    assert.ok(await evaluate("Array.from(document.querySelectorAll('#crafting .craft-card')).every(c => c.scrollWidth <= c.clientWidth + 1)"),'手机配方卡片溢出');
    await command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false},pageSession);
  });
  await test('3D 选点核对当前配方材料', async () => {
    assert.equal(await evaluate("typeof window.OloruaIsland3D === 'object' && !!document.getElementById('island-3d-canvas')"), true);
    await click('island-3d-fish');
    const info = await evaluate("document.getElementById('island-3d-info').textContent");
    const mats = await evaluate("document.getElementById('island-3d-materials').textContent");
    assert.ok(info.includes('插值海拔') && info.includes('最近鱼点'), '3D 选点环境信息缺失：' + info);
    assert.ok(mats.includes('branch') && mats.includes('vine'), '周边原料核对缺失：' + mats);
  });
  await test('粘贴密钥先选择平台，选择前不查旧平台余额，取消清空新密钥', async () => {
    const count = (await requests()).length;
    await set('judge-base-url','https://api.deepseek.com/v1');
    const paste = () => evaluate("(()=>{const k=document.getElementById('judge-api-key');k.value='mock-platform-choice';k.dispatchEvent(new InputEvent('input',{inputType:'insertFromPaste',bubbles:true}));return document.getElementById('provider-dialog').open;})()");
    assert.ok(await paste());
    await evaluate("window.KeyBalance.refresh()");
    assert.equal((await requests()).length,count);
    await evaluate("document.querySelector('[data-provider=moonshot]').click()");
    assert.equal(await evaluate("document.getElementById('judge-base-url').value"),'https://api.moonshot.cn/v1');
    assert.ok(await paste());
    await click('pd-cancel');
    assert.equal(await evaluate("document.getElementById('judge-api-key').value"),'');
    await set('judge-model','');
  });
  await test('Kimi 国内和国际分开查询，显示可用额和零余额，仿冒地址不发送密钥', async () => {
    await evaluate("(()=>{const card=document.getElementById('survivor-api-key')?.closest('details'); if(card) card.open=true; const judge=document.getElementById('judge-api-key')?.closest('details'); if(judge) judge.open=true;})()");
    for (const [role,region] of [['survivor','cn'],['judge','ai']]) {
      await set(role+'-base-url','https://api.moonshot.'+region+'/v1');
      await set(role+'-api-key','mock-same-value');
    }
    await evaluate('window.KeyBalance.refresh()');
    await waitFor(()=>evaluate("(()=>{const t=Array.from(document.querySelectorAll('.key-balance span')).map(e=>e.textContent).join(' '); return /CNY 12[.]345/.test(t) && /USD 0（余额不足）/.test(t);})()"),'Kimi 双地区余额');
    const records=(await requests()).filter(r=>r.url.endsWith('/v1/users/me/balance'));
    assert.equal(records.length,2);
    assert.ok(records.every(r=>r.headers.Authorization==='Bearer mock-same-value'));
    const n=(await requests()).length;
    await set('survivor-base-url','https://api.moonshot.cn.example.invalid/v1');
    await set('judge-base-url','https://agi.tongji.edu.cn/v1');
    await evaluate('window.KeyBalance.refresh()');
    assert.equal((await requests()).length,n);
    assert.ok(await evaluate("!document.querySelector('.key-balance').textContent.includes('12.345')"));
  });
  await test('OpenRouter 余额支持账户总额与 403 回退 Key 余量', async () => {
    await set('survivor-base-url','https://openrouter.ai/api/v1');
    await set('survivor-api-key','mock-or-MAIN');
    await set('judge-base-url','https://openrouter.ai/api/v1');
    await set('judge-api-key','mock-or-KEYONLY');
    await evaluate('window.KeyBalance.refresh()');
    await waitFor(()=>evaluate("(()=>{const t=Array.from(document.querySelectorAll('.key-balance span')).map(e=>e.textContent).join(' '); return /USD 20[.]25/.test(t) && /USD 4[.]5（Key 余量/.test(t);})()"),'OpenRouter 余额与回退');
    await set('survivor-api-key','');
    await set('judge-api-key','');
    await set('survivor-base-url','');
    await set('judge-base-url','');
  });
  await test('两个 Key 独立显示余额，更换为其他接口不查询或残留旧余额', async () => {
    for (const [role,suffix] of [['survivor','A'],['judge','B']]) {
      await set(role+'-base-url','https://api.deepseek.com/v1');
      await set(role+'-api-key','mock-test-'+suffix);
    }
    await waitFor(()=>evaluate("(()=>{const t=Array.from(document.querySelectorAll('.key-balance span')).map(e=>e.textContent).join(' '); return /11[.]25/.test(t) && /22[.]50/.test(t);})()"),'独立余额');
    const count = (await requests()).length;
    await set('survivor-base-url','https://api.deepseek.com.example.invalid/v1');
    await waitFor(()=>evaluate("Array.from(document.querySelectorAll('.key-balance')).some(e=>e.textContent.includes('未接入'))"),'第三方服务跳过');
    assert.equal((await requests()).length,count);
    assert.equal(await saved(),null);
    await set('survivor-api-key','');
    await set('judge-api-key','');
    await set('survivor-base-url','');
    await set('judge-base-url','');
  });
  await test('建局前测试连接、讨论修改方案、拒绝越权并按方案开局', async () => {
    await set('judge-base-url',origin+'/mock-reviewer');
    await set('judge-model','reviewer-test');
    await set('judge-api-key',judgeKey);
    await click('judge-test-btn');
    await waitFor(()=>evaluate("document.getElementById('judge-connection-status').textContent.includes('连接成功')"),'建局前测试');
    await click('floating-judge-btn');
    assert.equal(await evaluate("document.getElementById('studio').open"),true);
    const pendingBudget = () => evaluate("Number(localStorage.getItem('olorua.lab.pending-calls.v1'))");
    const beforeChat = await pendingBudget();
    await set('thought','我想创造一张会漂浮的垫子');
    await click('speak');
    await waitFor(()=>evaluate("!document.getElementById('speak').disabled"),'自由回复');
    assert.equal(await pendingBudget(),beforeChat,'自由对话不占用实验预算');
    assert.match((await requests()).at(-1).body.messages[0].content,/自由对话/);
    assert.equal(await evaluate("document.querySelectorAll('#messages article').length"),3);
    await click('studio-close');
    await click('open-chat-from-bench');
    assert.equal(await evaluate("document.querySelectorAll('#messages article').length"),3);
    await click('studio-close');
    const draft = {reply:'可以对比采集次数',question:'材料有限时可以做绳吗',direction:'制作一根绳',seed:71,maxSteps:1,resourceScale:1,wear:true,regeneration:false,techLevel:'none',carry:false,reviewMode:'manual',frequency:3,quantities:{wood:500}};
    const sendPlan = async (input,data) => {
      await evaluate('window.__proposal='+js(data));
      await set('plan-input',input);
      await click('plan-send');
      await waitFor(()=>evaluate("!document.getElementById('plan-send').disabled"),'审查员回复');
    };
    await sendPlan('鱼叉，削尖的木枝和方便回收的藤蔓','藤蔓可以作为回收绳。你想先验证制作还是回收？');
    assert.ok(await evaluate("document.getElementById('plan-dialog').textContent.includes('藤蔓可以作为回收绳')"));
    await sendPlan('先做出来',{reply:'先测试能否做出来。',recipe:{id:'spear'}});
    assert.equal(await evaluate("document.getElementById('plan-preview').hidden"),true);
    assert.ok(await evaluate("document.getElementById('plan-dialog').textContent.includes('先测试能否做出来')"));
    await sendPlan('继续补充','{"reply":"还需要测试绑扎。","recipe":{');
    assert.ok(await evaluate("document.getElementById('plan-dialog').textContent.includes('还需要测试绑扎')"));
    await sendPlan('想试一个编织物品',{reply:'想测成品还是采集用时？'});
    assert.equal(await evaluate("document.getElementById('plan-preview').hidden"),true);
    assert.equal(await evaluate("document.getElementById('plan-start').disabled"),true);
    await sendPlan('试一下做绳',draft);
    assert.equal(await saved(),null);
    assert.equal(await evaluate("document.getElementById('plan-preview').hidden"),false);
    await sendPlan('更改调用上限',{...draft,callBudget:5000});
    assert.equal(await evaluate("document.getElementById('call-budget').value"),'500');
    assert.equal(await evaluate("document.getElementById('plan-start').disabled"),true);
    const recipe = {id:'trial_pack',name:'试验背篓',inputs:{fiber:100},amount:80,waste:20,time:10,effect:'节省时间',gatherMinutesSaved:3};
    await sendPlan('试不合法配方',{...draft,recipe:{...recipe,waste:200}});
    assert.equal(await evaluate("document.getElementById('plan-preview').hidden"),true);
    assert.equal(await evaluate("document.getElementById('plan-repair').hidden"),false);
    await evaluate('window.__proposal='+js({...draft,quantities:{wood:250},distribution:{camp:{wood:1}},recipe,testPlan:'核对采集时间'}));
    await click('plan-repair');
    await waitFor(()=>evaluate("!document.getElementById('plan-send').disabled"),'一键补齐方案');
    assert.ok((await requests()).at(-1).body.messages.at(-1).content.includes('补齐测试方案'));
    assert.equal(await evaluate("document.getElementById('plan-repair').hidden"),true);
    assert.ok(await evaluate("document.getElementById('plan-summary').textContent.includes('17 分钟')"));
    assert.ok((await requests()).at(-1).body.messages.some(m=>m.content.includes('试一下做绳')));
    assert.equal(await saved(),null);
    await set('survivor-base-url',origin+'/mock-survivor');
    await set('survivor-model','survivor-test');
    await click('plan-start');
    const s = await waitFor(async()=>{const x=await saved();return x?.world.steps===1 && x;},'按方案开始');
    assert.equal(s.world.config.materialQuantities.wood,250);
    assert.equal(s.settings.direction,draft.direction);
    assert.equal(s.usage.calls,10,'只计算预备和实验调用，自由对话单独统计');
    assert.equal(s.world.locations.camp.resources.wood,250);
    assert.equal(s.world.products.trial_pack.gatherMinutesSaved,3);
    assert.equal(s.crafting[0].status,'草稿');
    assert.equal(s.testPlan,'核对采集时间');
    assert.ok(await evaluate("document.getElementById('plan-dialog').textContent.includes('回收绳')"));
    await set('plan-input','结束后复盘一下');
    await click('plan-send');
    await waitFor(async()=> (await saved()).chats.at(-1)?.role==='assistant','测试结束后仍能对话');
    assert.equal((await saved()).world.steps,1);
    assert.ok((await requests()).at(-1).body.messages.some(m=>m.content.includes('回收绳')));
    assert.equal(await evaluate("document.getElementById('craft-bonus').value"),'3');
  });
  await evaluate("localStorage.removeItem('olorua.lab.session.v1');window.__wasPlanner=true");
  await command('Page.reload',{},pageSession);
  await waitFor(()=>evaluate("!window.__wasPlanner && !!window.LabCore && document.readyState==='complete'"),'重载');
  await test('创建实验并自动保存', async () => {
    await set('research-question', '模拟采集及加工测试');
    await set('review-mode', 'manual');
    await click('start-btn');
    const s = await saved();
    assert.ok(s?.id && s.world && s.world.steps === 0);
    assert.equal(s.settings.question, '模拟采集及加工测试');
    assert.equal(await evaluate("document.getElementById('status-storage').dataset.state"), 'ok');
  });
  const baseSession = await saved();
  await set('survivor-base-url', origin + '/mock-survivor');
  await set('survivor-model', 'survivor-test');
  await set('survivor-api-key', survivorKey);
  await set('judge-base-url', origin + '/mock-reviewer');
  await set('judge-model', 'reviewer-test');
  await set('judge-api-key', judgeKey);
  await set('science-input', scienceMarker + ' ' + survivorKey + ' ' + judgeKey);
  await click('science-add-btn');

  let before;
  let survivorRequest;
  await test('单步采集扣减当地资源并自动保存', async () => {
    before = await saved();
    await evaluate('window.__mockRequests.length = 0');
    await click('step-btn');
    const after = await waitFor(async () => { const s = await saved(); return s?.world.steps === 1 && s; }, '第一步完成');
    assert.equal(after.world.locations.camp.resources.fiber, before.world.locations.camp.resources.fiber - 1000);
    assert.equal(after.world.inventory.fiber, 1000);
    assert.equal(after.world.events[0].status, 'success');
    assert.equal(after.world.ledger.currentMass, before.world.ledger.currentMass);
    survivorRequest = (await requests()).find(x => x.body?.model === 'survivor-test');
    assert.ok(survivorRequest);
    assert.equal(survivorRequest.headers.Authorization, 'Bearer ' + survivorKey);
  });
  await test('单步加工扣减背包材料', async () => {
    await click('step-btn');
    const s = await waitFor(async () => { const x = await saved(); return x?.world.steps === 2 && x; }, '加工完成');
    assert.equal(s.world.inventory.fiber, 0);
    assert.equal(s.world.inventory.cord, 800);
    assert.equal(s.world.locations.camp.ground.debris, 200);
    assert.equal(s.world.events[1].status, 'success');
  });
  await test('求生者请求不包含远处库存、科学资料和研发路线', async () => {
    assert.ok(before && survivorRequest, '前置求生者请求未完成');
    const text = JSON.stringify(survivorRequest.body.messages);
    const observation = survivorRequest.body.messages.find(x => x.role === 'user').content;
    for (const forbidden of [scienceMarker, 'Early Stone Age Tools', '材料科学调研、材料底板', 'grove', 'quarry', '"locations"', '"reserve"']) assert.equal(text.includes(forbidden), false, forbidden);
    const localAmounts = Object.values(before.world.locations.camp.resources);
    const remoteAmounts = [...Object.values(before.world.locations.grove.resources), ...Object.values(before.world.locations.quarry.resources)].filter(x => x > 1000 && !localAmounts.includes(x));
    assert.ok(remoteAmounts.length > 0);
    for (const amount of remoteAmounts) assert.equal(observation.includes(String(amount)), false, '远处资源数量 ' + amount);
  });
  await test('审查员使用独立模拟请求', async () => {
    const n = (await requests()).length;
    await click('review-btn');
    const s = await waitFor(async () => { const x = await saved(); return x?.reviews.length && x; }, '审查结果');
    const added = (await requests()).slice(n);
    assert.equal(added.length, 1);
    assert.equal(added[0].body.model, 'reviewer-test');
    assert.equal(added[0].headers.Authorization, 'Bearer ' + judgeKey);
    assert.ok(added[0].url.includes('/mock-reviewer/'));
    assert.equal(s.reviews[0].description, '模拟审查意见');
    assert.ok(JSON.stringify(added[0].body.messages).includes(scienceMarker));
    assert.ok(JSON.stringify(added[0].body.messages).includes('认识环节'), '首次审查未先读取认识环节说明');
    assert.equal(s.reviewerOnboarded, true, '首次审查后未标记已认识网站');
    assert.ok((await evaluate("document.getElementById('judge-onboarding-status').textContent")).includes('已完成认识环节'), '认识状态未更新');
  });
  await test('聊天使用独立模拟请求并保存对话', async () => {
    const n = (await requests()).length;
    await evaluate("document.querySelector('#log-output [data-step=\"1\"]').click()");
    assert.equal(await evaluate("document.getElementById('chat-step').value"), '1');
    await set('chat-input', '请解释第 1 步');
    await click('chat-send-btn');
    const s = await waitFor(async () => { const x = await saved(); return x?.chats.some(c => c.role === 'assistant') && x; }, '聊天回复');
    const added = (await requests()).slice(n);
    assert.equal(added.length, 1);
    assert.equal(added[0].body.model, 'reviewer-test');
    assert.equal(added[0].headers.Authorization, 'Bearer ' + judgeKey);
    assert.ok(added[0].body.messages.some(x => x.content.includes('引用行动：')));
    assert.ok(s.chats.some(x => x.content.includes('模拟审查员聊天回复')));
  });
  await test('API key 未进入本地存储', async () => {
    const all = await evaluate('JSON.stringify(Object.fromEntries(Object.entries(localStorage)))');
    assert.equal(all.includes(survivorKey), false);
    assert.equal(all.includes(judgeKey), false);
  });
  await test('生成报告并实际下载 Markdown 和 JSON，内容不含 API key', async () => {
    await click('report-generate-btn');
    const report = await evaluate("document.getElementById('report-output').textContent");
    assert.ok(report.includes('# Olorua Crafting'));
    assert.equal(report.includes(survivorKey), false);
    assert.equal(report.includes(judgeKey), false);
    await click('report-export-btn');
    await click('json-export-btn');
    const done = await waitFor(() => downloads.length >= 2 && downloads.every(d => d.state === 'completed') && downloads, '两个下载完成');
    const md = done.find(x => x.suggestedFilename.endsWith('.md'));
    const json = done.find(x => x.suggestedFilename.endsWith('.json'));
    assert.ok(md && json, '未找到两个下载文件');
    const mdText = await readFile(join(profile, md.suggestedFilename), 'utf8');
    const jsonText = await readFile(join(profile, json.suggestedFilename), 'utf8');
    assert.ok(mdText.includes('# Olorua Crafting'));
    assert.equal(JSON.parse(jsonText).world.steps, 2);
    for (const text of [mdText, jsonText]) for (const key of [survivorKey, judgeKey]) assert.equal(text.includes(key), false);
  });
  await test('刷新后恢复实验且密钥输入为空', async () => {
    const old = await saved();
    await evaluate("window.__testReloadMarker = 'before'");
    await command('Page.reload', {}, pageSession);
    await waitFor(async () => await evaluate("!window.__testReloadMarker && document.readyState === 'complete' && document.getElementById('status-storage')?.dataset.state === 'ok'").catch(() => false), '刷新恢复');
    assert.equal((await saved()).id, old.id);
    assert.equal((await saved()).world.steps, old.world.steps);
    assert.ok((await evaluate("document.getElementById('world-time').textContent")).includes('第 2 步'));
    assert.equal(await evaluate("document.getElementById('survivor-api-key').value"), '');
    assert.equal(await evaluate("document.getElementById('judge-api-key').value"), '');
  });
  await set('survivor-api-key', survivorKey);
  await set('judge-api-key', judgeKey);
  await test('勾选记住 Key 后刷新自动恢复，不进入实验存档，可一键清除', async () => {
    await click('remember-keys');
    const stored = await evaluate("localStorage.getItem('olorua.lab.remembered-keys.v1')");
    assert.ok(stored && stored.includes(survivorKey) && stored.includes(judgeKey));
    const sessionRaw = await evaluate("localStorage.getItem('olorua.lab.session.v1') || ''");
    assert.equal(sessionRaw.includes(survivorKey), false);
    assert.equal(sessionRaw.includes(judgeKey), false);
    await evaluate("window.__testReloadMarker = 'remember'");
    await command('Page.reload', {}, pageSession);
    await waitFor(async () => await evaluate("!window.__testReloadMarker && document.readyState === 'complete' && document.getElementById('status-storage')?.dataset.state === 'ok'").catch(() => false), '记住Key刷新恢复');
    assert.equal(await evaluate("document.getElementById('remember-keys').checked"), true);
    assert.equal(await evaluate("document.getElementById('survivor-api-key').value"), survivorKey);
    assert.equal(await evaluate("document.getElementById('judge-api-key').value"), judgeKey);
    await click('clear-remembered-keys');
    assert.equal(await evaluate("localStorage.getItem('olorua.lab.remembered-keys.v1')"), null);
    assert.equal(await evaluate("document.getElementById('remember-keys').checked"), false);
    assert.equal(await evaluate("document.getElementById('survivor-api-key').value"), '');
    assert.equal(await evaluate("document.getElementById('judge-api-key').value"), '');
  });
  await set('survivor-api-key', survivorKey);
  await set('judge-api-key', judgeKey);
  await test('模型请求失败不推进世界', async () => {
    const old = await saved();
    await evaluate('window.__mockFail = true');
    await click('step-btn');
    await waitFor(() => evaluate("document.getElementById('run-status').textContent.includes('单步未完成')"), '失败提示');
    const now = await saved();
    assert.deepEqual(now.world, old.world);
    assert.equal(now.usage.calls, old.usage.calls + 1);
  });
  await test('调用预算耗尽阻止请求和推进', async () => {
    const old = await saved();
    await set('call-budget', String(old.usage.calls));
    const n = (await requests()).length;
    await click('step-btn');
    await waitFor(() => evaluate("document.getElementById('run-status').textContent.includes('预算')"), '预算提示');
    assert.equal((await requests()).length, n);
    assert.deepEqual((await saved()).world, old.world);
    assert.equal((await saved()).usage.calls, old.usage.calls);
  });
  await test('既有主站 localStorage 样例键保持不变', async () => {
    const actual = await evaluate(`Object.fromEntries(Object.keys(${js(sentinels)}).map(k => [k,localStorage.getItem(k)]))`);
    assert.deepEqual(actual, sentinels);
  });
  await test('桌面和窄屏关键布局可见且无水平溢出', async () => {
    for (const size of [{width:1440,height:900},{width:375,height:812}]) {
      await command('Emulation.setDeviceMetricsOverride', {...size,deviceScaleFactor:1,mobile:false}, pageSession);
      const geometry = await evaluate(`(() => {
        document.querySelectorAll('dialog[open]').forEach(d => d.close());
        const inventory = document.getElementById('world-view').closest('details');
        if (inventory && !inventory.open) inventory.querySelector('summary').click();
        const survivorCard = document.getElementById('survivor-api-key') && document.getElementById('survivor-api-key').closest('details');
        if (survivorCard && !survivorCard.open) survivorCard.open = true;
        const judgeManual = document.getElementById('judge-api-key') && document.getElementById('judge-api-key').closest('details');
        if (judgeManual && !judgeManual.open) judgeManual.open = true;
        const advanced = document.getElementById('advanced-settings');
        if (advanced && !advanced.open) advanced.open = true;
        const ids = ['hero-title','judge-model','judge-api-key','pack-parse-btn','dedup-query','dedup-search','learn'];
        return {viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('*')].map(e => ({tag:e.tagName,id:e.id,className:typeof e.className === 'string' ? e.className : '',right:e.getBoundingClientRect().right + scrollX})).filter(e => e.right > document.documentElement.clientWidth + 2).slice(0,12),items:ids.map(id => {
          const e=document.getElementById(id);
          for (let n=e; n; n=n.parentElement) if (n.tagName==='DETAILS') n.open = true;
          e.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});
          const r=e.getBoundingClientRect(); const s=getComputedStyle(e);
          return {id,left:r.left,right:r.right,width:r.width,height:r.height,visible:s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0};
        })};
      })()`);
      assert.ok(geometry.scroll <= geometry.viewport + 2, JSON.stringify({size,geometry}));
      for (const item of geometry.items) assert.ok(item.visible && item.width > 0 && item.height > 0 && item.left >= -2 && item.right <= geometry.viewport + 2, JSON.stringify({size,item}));
    }
  });
  const archiveKey = 'olorua.lab.archives.v1';
  const archiveFixture = JSON.stringify([{id:'LAB-existing-archive', note:'已有 LAB 存档内容'}]);
  async function freshSession({ maxSteps = 10, reviewMode = 'manual' } = {}) {
    const fixture = structuredClone(baseSession);
    fixture.world.config.maxSteps = maxSteps;
    fixture.initialWorld.config.maxSteps = maxSteps;
    fixture.settings.reviewMode = reviewMode;
    await evaluate(`(() => {
      window.__testReloadMarker = true;
      localStorage.setItem(${js(sessionKey)}, ${js(JSON.stringify(fixture))});
      localStorage.setItem(${js(archiveKey)}, ${js(archiveFixture)});
    })()`);
    await command('Page.reload', {}, pageSession);
    await waitFor(() => evaluate("!window.__testReloadMarker && document.readyState === 'complete' && document.getElementById('status-storage')?.dataset.state === 'ok'").catch(() => false), '重置隔离实验');
    await set('survivor-base-url', origin + '/mock-survivor');
    await set('survivor-model', 'survivor-test');
    await set('survivor-api-key', survivorKey);
    await set('judge-base-url', origin + '/mock-reviewer');
    await set('judge-model', 'reviewer-test');
    await set('judge-api-key', judgeKey);
    await set('review-mode', reviewMode);
    await set('call-budget', '50');
    await evaluate("window.__mockRequests.length = 0; window.__mockActions = [{type:'observe'}, {type:'observe'}]; window.confirm = () => true");
  }
  const settle = () => evaluate('new Promise(resolve => setTimeout(resolve, 300))');
  const waitForHeldRequest = () => waitFor(() => evaluate('typeof window.__mockRelease === "function"'), '模拟请求进入等待');
  const releaseRequest = () => evaluate('if (window.__mockRelease) window.__mockRelease()');

  await test('端到端完整创造新物品（藤蔓鱼叉）：3D选点→建局→采集→制造→轨迹→定稿→导出评估包', async () => {
    await freshSession({ maxSteps: 5, reviewMode: 'manual' });
    await click('island-3d-fish');
    const harpoon = { id:'vine_harpoon', name:'藤蔓回收鱼叉', inputs:{ branch:600, vine:200 }, amount:700, waste:100, time:30, effect:'近岸插鱼可回收' };
    await evaluate('document.getElementById("products-json").value=' + js(JSON.stringify({ vine_harpoon: harpoon })));
    await click('new-btn');
    await evaluate("window.__mockActions = [{type:'gather',material:'branch',amount:600},{type:'gather',material:'vine',amount:200},{type:'craft',product:'vine_harpoon'}]");
    for (let stepIdx = 1; stepIdx <= 3; stepIdx++) {
      await click('step-btn');
      await waitFor(async () => (await saved())?.world.steps === stepIdx, '藤蔓鱼叉第 ' + stepIdx + ' 步');
    }
    const s = await saved();
    assert.equal(s.world.inventory.vine_harpoon, 700, '鱼叉成品未入背包');
    assert.equal(s.world.ledger.currentMass, s.world.ledger.initialMass, '造鱼叉后质量账不平');
    const trailText = await evaluate("document.getElementById('ai-trail-log').textContent");
    assert.ok(trailText.includes('vine_harpoon') && trailText.includes('branch'), '3D 轨迹日志未记录造鱼叉过程：' + trailText);
    await set('craft-id', 'vine_harpoon');
    await set('craft-name', '藤蔓回收鱼叉');
    await set('craft-recipe', JSON.stringify({ inputs:{ branch:600, vine:200 }, amount:700, waste:100, time:30, effect:'近岸插鱼可回收' }));
    await click('craft-register-btn');
    await evaluate("document.getElementById('craft-researcher-ok').checked=true; document.getElementById('craft-reviewer-ok').checked=true;");
    await click('craft-finalize-btn');
    const prevDl = downloads.length;
    await click('craft-candidate');
    const file = await waitFor(() => downloads.slice(prevDl).find(d => d.suggestedFilename.includes('candidate_vine_harpoon') && d.state === 'completed'), '鱼叉评估包下载');
    const bundle = JSON.parse(await readFile(join(profile, file.suggestedFilename), 'utf8'));
    assert.equal(bundle.status, '已定稿');
    assert.equal(bundle.evidence.length, 1);
    assert.equal(bundle.evidence[0].status, 'success');
  });
  await test('通用前缀不选默认服务商，手选同济或目录中其他平台', async () => {
    await freshSession();
    await evaluate("(()=>{const card=document.getElementById('survivor-api-key')?.closest('details'); if(card) card.open=true;})()");
    await set('survivor-base-url','');
    await evaluate("(()=>{const k=document.getElementById('survivor-api-key');k.value='mock-ambiguous-key';k.dispatchEvent(new InputEvent('input',{inputType:'insertFromPaste',bubbles:true}));})()");
    assert.equal(await evaluate("document.getElementById('survivor-base-url').value"),'');
    await evaluate("document.querySelector('[data-provider=tongji]').click()");
    assert.equal(await evaluate("document.getElementById('survivor-base-url').value"),'https://agi.tongji.edu.cn/v1');
    await evaluate("document.getElementById('survivor-api-key').closest('details, .connections, label').parentElement.querySelector('.pd-open').click()");
    await set('pd-provider','mistral');
    await click('pd-apply');
    assert.equal(await evaluate("document.getElementById('survivor-base-url').value"),'https://api.mistral.ai/v1');
  });
  await test('材料目录、模拟物性与来源限制可读，真实数值标待查', async () => {
    await freshSession();
    const catalog = await evaluate("document.getElementById('material-catalog').textContent");
    const props = await evaluate("document.getElementById('material-properties').textContent");
    assert.ok(catalog.includes('待查') && catalog.includes('内核粗分类'), '材料目录未标注待查与粗分类');
    assert.ok(props.includes('真实物性') && props.includes('待查') && props.includes('模拟分级'), '物性展示缺少真实/模拟区分');
    assert.ok(props.includes('非实测') && props.includes('不一定一致'), '缺少模拟边界声明');
  });
  await test('研究方向与初始技术进入存档并参与求生者提示', async () => {
    await freshSession();
    await evaluate("document.getElementById('research-direction').value = '石片加工与磨损对照'; document.getElementById('initial-tech-level').value = 'basic';");
    await click('new-btn');
    const s = await saved();
    assert.equal(s.settings.direction, '石片加工与磨损对照');
    assert.equal(s.settings.techLevel, 'basic');
    assert.ok((await evaluate("document.getElementById('current-direction').textContent")).includes('石片加工'));
    await click('step-btn');
    const after = await waitFor(() => saved().then(x => x?.world.steps === 1 && x), '研究条件单步');
    const survivor = (await requests()).find(x => x.body?.model === 'survivor-test');
    assert.ok(survivor, '未发出求生者请求');
    const prompt = JSON.stringify(survivor.body.messages);
    assert.ok(prompt.includes('石片加工与磨损对照'), '研究方向未进入提示');
    assert.ok(prompt.includes('基础技术'), '初始技术未进入提示');
    assert.equal(after.settings.techLevel, 'basic');
  });
  await test('每日自动统计含进度、异常、来源、对照与建议', async () => {
    await freshSession();
    const text = await evaluate("document.getElementById('daily-output').textContent");
    for (const word of ['本版规则', '自动统计', '进度：第', '异常：', '来源：', '对照：', '建议：', '待核查']) assert.ok(text.includes(word), word);
  });
  await test('自动统计只把 MASS- 回滚标记算作回滚，并列出步号', async () => {
    await freshSession();
    await evaluate(`(() => {
      const key='olorua.lab.session.v1';
      const s=JSON.parse(localStorage.getItem(key));
      s.reviews = s.reviews || [];
      s.reviews.push({ id:'R1', step:2, severity:'红色', description:'普通红色审查意见', status:'待研究者复核' });
      s.reviews.push({ id:'MASS-3', step:3, severity:'红色', description:'质量账本不平，行动已回滚', status:'待研究者复核' });
      localStorage.setItem(key, JSON.stringify(s));
    })()`);
    await click('restore-btn');
    const text = await evaluate("document.getElementById('daily-output').textContent");
    assert.ok(text.includes('质量账回滚记录 1 条（第 3 步）'), '回滚统计未只计 MASS- 并带步号：' + text.slice(0, 400));
  });
  await test('内置产物目录可读，自定义产物在新建实验后生效并进入背包', async () => {
    await freshSession();
    const catalog = await evaluate("document.getElementById('product-catalog').textContent");
    for (const name of ['编织鱼笼', '编织篮', '纤维网', '陶罐', '木碗']) assert.ok(catalog.includes(name), '内置产物目录缺少 ' + name);
    // 自定义一个产物（质量守恒）
    await evaluate("document.getElementById('products-json').value = JSON.stringify({fish_basket:{name:'试验鱼篓',inputs:{fiber:900,vine:300},amount:1000,waste:200,time:20}})");
    await click('new-btn');
    const s = await saved();
    assert.equal(s.world.products.fish_basket.name, '试验鱼篓');
    assert.equal(s.world.config.products.fish_basket.name, '试验鱼篓');
    const known = await evaluate("JSON.stringify(window.LabCore.perceive(JSON.parse(localStorage.getItem('olorua.lab.session.v1')).world).knownProducts)");
    assert.ok(known.includes('fish_basket') && known.includes('试验鱼篓'), '自定义产物未进入感知');
    // 通过单步之外直接调用内核验证产物入背包与质量守恒（不触发模型）
    const made = await evaluate(`(() => {
      const w = JSON.parse(localStorage.getItem('olorua.lab.session.v1')).world;
      const C = window.LabCore;
      const g = (m,a) => C.act(w, {type:'gather',material:m,amount:a});
      g('fiber',900); g('vine',300);
      const before = w.ledger.currentMass;
      const r = C.act(w, {type:'craft',product:'fish_basket'});
      return JSON.stringify({ok:r.ok, inv:w.inventory.fish_basket, before, after:w.ledger.currentMass});
    })()`);
    const m = JSON.parse(made);
    assert.equal(m.ok, true);
    assert.equal(m.inv, 1000);
    assert.equal(m.before, m.after, '自定义产物破坏质量账');
  });
  await test('crafting 工作台：检查给意见、双方确认定稿、一键导出不被系统拦截', async () => {
    await freshSession();
    assert.equal(await evaluate("typeof window.LabCrafting === 'object' && window.LabCrafting.VERSION === 'lab-crafting-1.2.0'"), true, 'crafting 接口未加载');
    await set('craft-recipe',JSON.stringify({inputs:{vine:1600,cord:400,branch:600},amount:2200,waste:400,time:55}));
    assert.equal(await evaluate("document.querySelectorAll('.craft-row').length"),3);
    await set('craft-amount','2100');
    await click('craft-balance');
    assert.equal(await evaluate("document.getElementById('craft-waste').value"),'500');
    await set('craft-id', 'woven_fish_trap');
    await set('craft-name', '编织鱼笼');
    await set('craft-recipe', JSON.stringify({ inputs:{ vine:1600, cord:400, branch:600 }, amount:2200, waste:400, time:55, note:'虚构编织设定' }));
    await click('craft-check-btn');
    const check = await evaluate("document.getElementById('craft-check-output').textContent");
    assert.ok(check.includes('无结算阻断项'), '检查未通过：' + check);
    await click('craft-register-btn');
    let st = await saved();
    assert.equal(st.crafting.find(x => x.id === 'woven_fish_trap').status, '草稿');
    // 只勾研究员：仍为草稿
    await evaluate("document.getElementById('craft-researcher-ok').checked = true");
    await click('craft-finalize-btn');
    st = await saved();
    assert.equal(st.crafting.find(x => x.id === 'woven_fish_trap').status, '草稿');
    // 双方都确认：定稿
    await evaluate("document.getElementById('craft-reviewer-ok').checked = true");
    await click('craft-finalize-btn');
    st = await saved();
    assert.equal(st.crafting.find(x => x.id === 'woven_fish_trap').status, '已定稿');
    await click('craft-candidate');
    const file = await waitFor(()=>downloads.find(d=>d.suggestedFilename.includes('candidate_woven_fish_trap') && d.state==='completed'),'评估包下载');
    const bundle = JSON.parse(await readFile(join(profile,file.suggestedFilename),'utf8'));
    assert.equal(bundle.status,'已定稿');
    assert.equal(bundle.experiment,null);
    assert.deepEqual(bundle.evidence,[]);
    assert.ok(!JSON.stringify(bundle).includes(judgeKey));
    await set('craft-picker','draft:woven_fish_trap');
    assert.equal(await evaluate("document.getElementById('craft-reviewer-ok').checked"),true);
    await evaluate("const amt=document.getElementById('craft-amount'); amt.value=100; amt.dispatchEvent(new Event('input'))");
    await click('craft-finalize-btn');
    assert.equal(await evaluate("document.getElementById('craft-reviewer-ok').checked"),false);
    assert.equal((await saved()).crafting.find(x=>x.id==='woven_fish_trap').status,'已定稿');
    // 质量账不平的配方：检查给 error 意见，但导出仍可用（系统不硬性拦截）
    await set('craft-id', 'bad_recipe');
    await set('craft-name', '坏配方');
    await set('craft-recipe', JSON.stringify({ inputs:{ fiber:1000 }, amount:100, waste:100, time:30 }));
    await click('craft-check-btn');
    const bad = await evaluate("document.getElementById('craft-check-output').textContent");
    assert.ok(bad.includes('质量账不平'), '未提示质量账风险：' + bad);
    const n = downloads.length;
    await click('craft-export-src-btn');
    await waitFor(() => downloads.length > n && downloads.slice(n).some(d => d.suggestedFilename.includes('crafting') && d.state === 'completed'), '源码片段导出完成');
    const srcFile = downloads.slice(n).find(d => d.suggestedFilename.includes('crafting') && d.state === 'completed');
    const src = await readFile(join(profile, srcFile.suggestedFilename), 'utf8');
    assert.ok(src.includes('bad_recipe: Object.freeze') && src.includes('质量账不平'), '导出源码缺少产物或意见');
    // 形式优化：分级摘要、按类别分组、源码预览
    const graded = await evaluate("document.getElementById('craft-check-output').textContent");
    assert.ok(graded.includes('结算风险') && graded.includes('结算风险（'), '检查意见未分级渲染：' + graded);
    await set('craft-id', 'preview_item');
    await set('craft-name', '预览物');
    await set('craft-recipe', JSON.stringify({ inputs:{ fiber:1000 }, amount:800, waste:200, time:30, category:'容器', tags:['试验'], effect:'盛放' }));
    await click('craft-preview-btn');
    const preview = await evaluate("document.getElementById('craft-source-preview').value");
    // 内容优化：依赖图与效果链可见
    assert.ok((await evaluate("document.getElementById('craft-graph').textContent")).includes('依赖边'), '依赖图未渲染');
    // 有合格工具时自动带上并试跑成功（浏览器内 API 验证）
    const toolSim = await evaluate(`(() => {
      const w = LabCore.create({ seed: 31, wear: 0 });
      w.inventory.fiber = 1000;
      w.tools.push({ id: w.nextToolId++, type:'stone_tool', mass:800, durability:100, head:'stone', components:{ stone:800 } });
      const r = LabCrafting.simulate({ id:'need_tool', name:'需工具物', inputs:{ fiber:1000 }, amount:800, waste:200, time:30, tool:{ kind:'cutting', min:5 } }, w);
      return JSON.stringify({ ok:r.ok, usedToolId:r.usedToolId, assumptions:r.assumptions });
    })()`);
    const ts = JSON.parse(toolSim);
    assert.equal(ts.ok, true, '有工具时试跑应成功：' + toolSim);
    assert.ok(ts.assumptions.some(x => x.includes('自动选用')), '未说明自动选用工具：' + toolSim);
    // 显式跳过工具门槛时标明未验证
    const skipSim = await evaluate(`(() => {
      const w = LabCore.create({ seed: 32, wear: 0 });
      w.inventory.fiber = 1000;
      const r = LabCrafting.simulate({ id:'skip_tool', name:'跳过工具', inputs:{ fiber:1000 }, amount:800, waste:200, time:30, tool:{ kind:'cutting', min:5 } }, w, { skipTool:true });
      return JSON.stringify({ ok:r.ok, skipTool:r.skipTool, assumptions:r.assumptions });
    })()`);
    const ss = JSON.parse(skipSim);
    assert.equal(ss.ok, true, '显式跳过工具门槛应能试跑：' + skipSim);
    assert.equal(ss.skipTool, true);
    assert.ok(ss.assumptions.some(x => x.includes('跳过工具门槛')), '未标明跳过工具门槛：' + skipSim);
  });

  await test('报告第 19 节含自动统计、结束三重点与研发阶段本局记录', async () => {
    await freshSession();
    await click('report-generate-btn');
    const report = await evaluate("document.getElementById('report-output').textContent");
    for (const word of ['19. 单人研究自动总结与结束要点', '结束三重点核查', '一 最值得关注的三条意见', '研发六阶段本局记录', '本版边界']) assert.ok(report.includes(word), word);
  });

  await test('已有实验时无效配置不会自动运行旧实验', async () => {
    await freshSession();
    const old = await saved();
    await set('action-budget', '0');
    await click('start-btn');
    await settle();
    assert.equal((await requests()).length, 0, '无效行动上限触发了模型请求');
    const now = await saved();
    assert.equal(now.id, old.id);
    assert.deepEqual(now.world, old.world, '旧实验世界被推进');
    assert.equal(now.usage.calls, old.usage.calls, '旧实验调用计数被改变');
  });
  await test('模型请求等待时不能恢复覆盖调用计数', async () => {
    await freshSession();
    const old = await saved();
    await evaluate("window.__mockHoldModel = 'survivor-test'");
    try {
      await click('step-btn');
      await waitForHeldRequest();
      const charged = await saved();
      assert.equal(charged.usage.calls, old.usage.calls + 1, '请求前调用计数未持久化');
      // 将隔离 profile 中的恢复目标回退到请求前，验证内存中的计数不会被覆盖。
      await evaluate(`localStorage.setItem(${js(sessionKey)}, ${js(JSON.stringify(old))})`);
      await click('restore-btn');
      await releaseRequest();
      await waitFor(async () => (await saved()).world.steps === 1 && await evaluate("!document.getElementById('step-btn').disabled"), '等待中的单步结束');
      assert.equal((await saved()).usage.calls, charged.usage.calls);
      await click('step-btn');
      await waitFor(async () => (await saved()).world.steps === 2 && await evaluate("!document.getElementById('step-btn').disabled"), '后续单步结束');
      assert.equal((await saved()).usage.calls, old.usage.calls + 2, '后续计数被恢复操作覆盖');
    } finally { await releaseRequest(); }
  });
  for (const [button, hold, label] of [['survivor-test-btn', 'survivor-test', '连接测试'], ['survivor-models-btn', 'models', '模型列表']]) {
    await test(label + '请求等待时不能恢复存档', async () => {
      await freshSession();
      const old = await saved();
      await evaluate(`window.__mockHoldModel = ${js(hold)}`);
      try {
        await click(button);
        await waitForHeldRequest();
        assert.equal((await saved()).usage.calls, old.usage.calls + 1, '请求前调用计数未持久化');
        await evaluate(`localStorage.setItem(${js(sessionKey)}, ${js(JSON.stringify(old))})`);
        await click('restore-btn');
        await releaseRequest();
        await waitFor(() => evaluate("document.getElementById('survivor-connection-status').textContent.includes('成功') || document.getElementById('survivor-connection-status').textContent.includes('获取到')"), label + '结束');
        assert.equal((await saved()).usage.calls, old.usage.calls + 1, label + '恢复了旧存档并覆盖了计数');
      } finally { await releaseRequest(); }
    });
  }
  await test('运行中发送问题，等本步结束自动暂停，顶部和日志共享对话', async () => {
    await freshSession();
    await evaluate("window.__mockHoldModel='survivor-test'");
    try {
      await click('run-btn');
      await waitForHeldRequest();
      await set('plan-input','刚才做了什么？');
      await click('plan-send');
      assert.equal((await requests()).length,1);
      await releaseRequest();
      await waitFor(async()=> (await saved()).chats.at(-1)?.role==='assistant','等待审查员回答');
      await settle();
      assert.equal((await saved()).world.steps,1);
      assert.deepEqual((await requests()).map(x=>x.body.model),['survivor-test','reviewer-test']);
      assert.ok(await evaluate("document.getElementById('chat-messages').textContent.includes('刚才做了什么')"));
    } finally { await releaseRequest(); }
  });
  await test('自动请求等待时暂停不会自动发起审查', async () => {
    await freshSession({reviewMode:'step'});
    await evaluate("window.__mockHoldModel = 'survivor-test'");
    try {
      await click('run-btn');
      await waitForHeldRequest();
      await click('pause-btn');
      await releaseRequest();
      await waitFor(async () => (await saved()).world.steps === 1 && await evaluate("!document.getElementById('step-btn').disabled"), '暂停后单步结束');
      await settle();
      assert.deepEqual((await requests()).map(x => x.body.model), ['survivor-test'], '暂停后仍发起了审查或额外行动');
      assert.equal((await saved()).world.steps, 1);
    } finally { await releaseRequest(); }
  });
  await test('短密钥不会破坏或覆盖当前存档和历史存档', async () => {
    await freshSession();
    const before = await evaluate(`({session:localStorage.getItem(${js(sessionKey)}), archive:localStorage.getItem(${js(archiveKey)})})`);
    await set('survivor-api-key', 'LAB');
    await click('save-btn');
    assert.equal(await evaluate("document.getElementById('status-storage').dataset.state"), 'error', '短密钥保存未报错');
    assert.deepEqual(await evaluate(`({session:localStorage.getItem(${js(sessionKey)}), archive:localStorage.getItem(${js(archiveKey)})})`), before);
    await click('new-btn');
    const after = await evaluate(`({session:localStorage.getItem(${js(sessionKey)}), archive:localStorage.getItem(${js(archiveKey)})})`);
    assert.deepEqual(after, before, '短密钥新建实验改写了当前或历史存档');
    assert.deepEqual(await requests(), []);
  });
  await test('存储写入失败显示保存失败且禁止发送模型请求', async () => {
    await freshSession();
    const old = await saved();
    await evaluate(`window.__originalSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function(k,v) { if (k === ${js(sessionKey)}) throw new DOMException('模拟存储写入失败', 'QuotaExceededError'); return window.__originalSetItem.call(this,k,v); }`);
    try {
      await click('save-btn');
      assert.equal(await evaluate("document.getElementById('status-storage').dataset.state"), 'error');
      assert.ok((await evaluate("document.getElementById('run-status').textContent")).includes('保存失败'));
      await click('step-btn');
      await waitFor(() => evaluate("document.getElementById('run-status').textContent.includes('单步未完成')"), '写入失败后单步停止');
      assert.equal(await evaluate("document.getElementById('status-storage').dataset.state"), 'error');
      assert.deepEqual(await requests(), [], '保存调用计数失败后仍发送模型请求');
      assert.deepEqual(await saved(), old, '存档在模拟写入失败后发生改变');
    } finally { await evaluate('Storage.prototype.setItem = window.__originalSetItem'); await click('save-btn'); assert.equal(await evaluate("document.getElementById('status-storage').dataset.state"), 'ok'); }
  });
  await test('每步审查且行动上限为一时最后一步只审查一次', async () => {
    await freshSession({maxSteps:1, reviewMode:'step'});
    await click('run-btn');
    await waitFor(async () => (await saved()).endReviewed === true && await evaluate("document.getElementById('run-status').textContent.includes('行动上限')"), '结束审查完成');
    await settle();
    assert.deepEqual((await requests()).map(x => x.body.model), ['survivor-test', 'reviewer-test']);
    const s = await saved();
    assert.equal(s.world.steps, 1);
    assert.equal(s.reviews.length, 1);
    assert.equal(s.usage.calls, 2);
  });
  await test('结束审查失败后可以手动补审', async () => {
    await freshSession({maxSteps:1, reviewMode:'step'});
    await evaluate("window.__mockFailModel = 'reviewer-test'");
    await click('run-btn');
    await waitFor(() => evaluate("document.getElementById('run-status').textContent.includes('实验已暂停')"), '结束审查失败');
    const failed = await saved();
    assert.equal(failed.world.steps, 1);
    assert.equal(failed.endReviewed, false);
    assert.equal(failed.reviews.length, 0);
    assert.deepEqual((await requests()).map(x => x.body.model), ['survivor-test', 'reviewer-test']);
    await click('review-btn');
    const reviewed = await waitFor(async () => { const s = await saved(); return s?.endReviewed && s; }, '手动补审完成');
    assert.equal(reviewed.reviews.length, 1);
    assert.equal(reviewed.usage.calls, 3);
    assert.deepEqual((await requests()).map(x => x.body.model), ['survivor-test', 'reviewer-test', 'reviewer-test']);
  });
  await test('每日记录保存、同日期更新并恢复，报告纳入每日记录和归档比较', async () => {
    await freshSession();
    await set('daily-date', '2026-12-19');
    await set('daily-progress', '检查本地采集记录与质量账');
    await set('daily-questions', '什么来源能支持材料性质？');
    await click('daily-save-btn');
    let s = await saved();
    assert.equal(s.daily.length, 1);
    assert.ok(s.daily[0].auto.includes('第 0 步'));
    assert.equal(await evaluate("document.getElementById('daily-output').textContent.includes('检查本地采集记录')"), true);
    await set('daily-progress', '已复核采集记录（更新）');
    await click('daily-save-btn');
    s = await saved();
    assert.equal(s.daily.length, 1);
    assert.equal(s.daily[0].progress, '已复核采集记录（更新）');
    const archive = [{id:'LAB-old',world:{version:'lab-core-2.0.0',steps:1,config:{seed:2}},settings:{knowledgeCondition:'A'}}];
    await evaluate(`localStorage.setItem(${js(archiveKey)}, ${js(JSON.stringify(archive))})`);
    await click('report-generate-btn');
    const report = await evaluate("document.getElementById('report-output').textContent");
    assert.ok(report.includes('已复核采集记录（更新）'));
    assert.ok(report.includes('LAB-old'));
    assert.ok(report.includes('版本或参数不同'));
    await command('Page.reload', {}, pageSession);
    await waitPage();
    assert.equal(await evaluate("document.getElementById('daily-output').textContent.includes('已复核采集记录（更新）')"), true);
  });
  await test('防潮对照不建局、不写库存，新增任意搭法后缺值不计算',async()=>{
    await freshSession();
    await click('skip-tour');
    const before=await saved();
    await click('verify-moisture');
    await click('verify-run');
    const result=await evaluate("document.getElementById('verify-result').textContent");
    for (const expected of ['20 g','5.15 ～ 13.25','2.9 ～ 6.7','重叠']) assert.ok(result.includes(expected),result);
    await click('verify-add');
    await evaluate("(()=>{const n=document.querySelector('#verify-cases section:last-child input');n.value='架在碎石上';n.dispatchEvent(new Event('input'))})()");
    await click('verify-run');
    assert.match(await evaluate("document.getElementById('verify-result').textContent"),/待测/);
    assert.equal((await requests()).length,0);
    assert.deepEqual(await saved(),before);
  });
  await test('审查员设计外部结构的压强对照，确认前不替换方案，计算和导出不执行世界动作',async()=>{
    await freshSession();
    await click('skip-tour');
    const before=await saved();
    const plan={metric:'平均压强',unit:'Pa',better:'lower',method:'同载荷测印迹',limits:'非强度',groups:['裸放','垫木片'],
      inputs:[{id:'load',label:'力',unit:'N',values:[10],source:'假设'},{id:'area',label:'面积',unit:'cm²',values:[10,20],source:'假设'}],
      steps:[['out','压强','div','load','area']]};
    await evaluate('window.__verification='+js(plan));
    await set('verify-idea','随手在箱子下面垫一块木片');
    await set('verify-goal','会不会减小对地面的压强？');
    await click('verify-design');
    await waitFor(()=>evaluate("!document.getElementById('verify-design').disabled"),'审查员给出方法');
    assert.equal(await evaluate("document.getElementById('verify-work').hidden"),true);
    await click('verify-accept');
    await click('verify-run');
    const result=await evaluate("document.getElementById('verify-result').textContent");
    assert.match(result,/5000 Pa/);
    const req=(await requests()).at(-1).body;
    assert.ok(req.messages.at(-1).content.includes('垫一块木片'));
    assert.equal((await saved()).usage.calls,before.usage.calls+1);
    assert.deepEqual((await saved()).world,before.world);
    await click('verify-export');
    const file=await waitFor(()=>downloads.find(d=>d.suggestedFilename.includes('功能验证') && d.state==='completed'),'验证记录下载');
    const raw=await readFile(join(profile,file.suggestedFilename),'utf8');
    assert.ok(!raw.includes(judgeKey) && !raw.includes(survivorKey));
    assert.deepEqual(JSON.parse(raw).prediction[1].result,[5000,5000]);
  });
  await test('现场观察独立记录：读数可空，差值不混入方案，手机不溢出',async()=>{
    await freshSession();
    await click('skip-tour');
    await evaluate("document.getElementById('verify-field').open=true");
    await evaluate(`(()=>{
      const send=(el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
      send(document.getElementById('field-unit'),'克');
      const inputs=document.querySelectorAll('#field-groups input');
      send(inputs[0],'直接放置');send(inputs[1],'100');send(inputs[2],'103.5');
      send(inputs[4],'架叶');send(inputs[7],'没有看见水痕');
    })()`);
    assert.match(await evaluate("document.querySelector('#field-groups output').textContent"),/3.5 克/);
    await click('field-export');
    const file=await waitFor(()=>downloads.find(d=>d.suggestedFilename.includes('现场观察') && d.state==='completed'),'现场记录下载');
    const data=JSON.parse(await readFile(join(profile,file.suggestedFilename),'utf8'));
    assert.equal(data.groups[0].change,3.5);
    assert.equal(data.groups[1].change,null);
    assert.equal(data.groups[1].note,'没有看见水痕');
    await click('verify-moisture');
    await click('verify-run');
    await command('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:false},pageSession);
    assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth+2"),true);
    await command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false},pageSession);
    assert.equal((await requests()).length,0);
  });
  await test('缺少物理依据时保留观察方法，拒绝单位冲突的方案',async()=>{
    await freshSession();
    await click('skip-tour');
    await set('verify-idea','把叶子搭在枝条上');
    await set('verify-goal','会不会更舒服？');
    await evaluate("window.__verification={method:'保持环境一致，分别记录感受',limits:'缺少可比较的量'}");
    await click('verify-design');
    await waitFor(()=>evaluate("!document.getElementById('verify-design').disabled"),'观察方法返回');
    assert.match(await evaluate("document.getElementById('verify-summary').textContent"),/分别记录感受/);
    assert.equal(await evaluate("document.getElementById('verify-accept').hidden"),true);
    await evaluate("window.__verification={...LabVerification.moisture(),unit:'Pa'}");
    await click('verify-design');
    await waitFor(()=>evaluate("!document.getElementById('verify-design').disabled"),'错误方案被拒绝');
    assert.match(await evaluate("document.getElementById('verify-notice').textContent"),/不相容/);
    assert.equal(await evaluate("document.getElementById('verify-accept').hidden"),true);
  });
  await test('审查员认识环节：按钮先读取说明并更新状态', async () => {
    await freshSession();
    assert.ok((await evaluate("document.getElementById('judge-onboarding-status').textContent")).includes('尚未完成认识环节'));
    await click('judge-onboard-btn');
    const s = await waitFor(async () => { const x = await saved(); return x?.reviewerOnboarded === true && x; }, '认识环节完成');
    assert.equal(s.reviewerOnboarded, true);
    const req = (await requests()).at(-1);
    assert.equal(req.body.model, 'reviewer-test');
    assert.ok(JSON.stringify(req.body.messages).includes('认识环节'));
    assert.ok(JSON.stringify(req.body.messages).includes('crafting 全套配置'));
    assert.ok((await evaluate("document.getElementById('judge-onboarding-status').textContent")).includes('已完成认识环节'));
  });
  await test('异常旧版原始存档和不存在的 World 均保留，且不覆盖或发送模型请求', async () => {
    await freshSession();
    const old = await saved();
    const damaged = '{private-old-raw-lab-record';
    await evaluate(`localStorage.setItem(${js(sessionKey)}, ${js(damaged)})`);
    assert.ok(await evaluate(`!!document.getElementById('restore-btn')`));
    await set('seed', '2');
    await click('new-btn');
    await settle();
    assert.equal(await evaluate(`localStorage.getItem(${js(sessionKey)})`), damaged);
    const exportBtn = await evaluate(`(() => { const b = document.getElementById('old-save-export-btn'); return b && !b.hidden && !b.disabled; })()`);
    assert.equal(exportBtn, true, '原生旧档导出按钮不可用');
    const nDownloads = downloads.length;
    await click('old-save-export-btn');
    await waitFor(() => downloads.length > nDownloads && downloads.slice(nDownloads).some(d => d.state === 'completed'), '旧档下载完成');
    const oldFile = downloads.slice(nDownloads).find(d => d.suggestedFilename.includes('旧版'));
    assert.ok(oldFile, '未找到旧档下载文件');
    assert.equal(await readFile(join(profile, oldFile.suggestedFilename), 'utf8'), damaged);
    assert.deepEqual(await requests(), []);
    await evaluate(`localStorage.setItem(${js(sessionKey)}, ${js(JSON.stringify(old))})`);
    await command('Page.reload', {}, pageSession);
    await waitPage();
  });
  await test('同一浏览器两页面共享档案时，调用中不允许重复扣预算或覆盖保存', async () => {
    await freshSession();
    const task = await command('Target.createTarget', {url:'about:blank'});
    const second = (await command('Target.attachToTarget', {targetId:task.targetId, flatten:true})).sessionId;
    const secondPage = async expression => { const r = await command('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true}, second); if (r.exceptionDetails) throw Error(r.exceptionDetails.text); return r.result.value; };
    try {
      await command('Page.enable', {}, second); await command('Runtime.enable', {}, second);
      await command('Fetch.enable', {patterns:[{urlPattern:'*',requestStage:'Request'}]}, second);
      await command('Page.addScriptToEvaluateOnNewDocument', {source:mockScript}, second);
      await command('Page.navigate', {url:origin + '/crafting/'}, second);
      await waitFor(() => secondPage("document.readyState === 'complete' && !!document.getElementById('step-btn')"), '第二页加载');
      await command('Page.bringToFront', {}, pageSession);
      const old = await saved();
      await evaluate("window.__mockHoldModel = 'survivor-test'");
      await click('step-btn');
      await waitForHeldRequest();
      const inFlight = await secondPage(`localStorage.getItem('olorua.lab.in-flight-call')`);
      assert.ok(inFlight, '等待状态没有跨页面共享');
      assert.equal(JSON.parse(inFlight).owner, await evaluate("localStorage.getItem('olorua.lab.in-flight-call') ? JSON.parse(localStorage.getItem('olorua.lab.in-flight-call')).owner : null"), '两页租约属主不一致');
      const oldCalls = (await saved()).usage.calls;
      await secondPage("document.getElementById('step-btn').click()"); await settle();
      const secondState = await secondPage(`JSON.stringify({status:document.getElementById('run-status').textContent, requests:window.__mockRequests.length, lease:localStorage.getItem('olorua.lab.in-flight-call'), saved:JSON.parse(localStorage.getItem(${js(sessionKey)})).usage})`);
      assert.equal((await saved()).usage.calls, oldCalls, '第二页在调用中又扣预算:' + secondState);
      // 查重补缺界面加载时会 fetch shared/*.json 本地只读数据（无 body、不调模型、不扣预算）；
      // 这里只约束“第二页没有发模型请求”，与“不重复扣预算”的测试原意一致。
      assert.equal(await secondPage("window.__mockRequests.filter(r => !!r.body && !!r.body.model).length"), 0, '第二页未受调用中保护：不应发模型请求');
      await secondPage("document.getElementById('action-budget').value='60'; document.getElementById('save-btn').click()");
      assert.equal(await secondPage("document.getElementById('status-storage').dataset.state"), 'error', '第二页必须阻止覆盖保存');
      await set('action-budget', '60'); await click('save-btn');
      assert.equal(await evaluate("document.getElementById('status-storage').dataset.state"), 'ok', '持有调用锁的本页应能保存');
      assert.equal((await saved()).world.config.maxSteps, old.world.config.maxSteps, '另一实验运行时改写了配置');
      await releaseRequest();
      const current = await waitFor(async () => { const s = await saved(); return s?.world.steps === 1 && s?.usage.unmeasuredCalls === 0 && s?.usage.calls === oldCalls && s; }, '第一页调用完成' 
      );
      assert.equal(current.usage.calls, oldCalls);
      await secondPage("document.getElementById('restore-btn').click()");
      assert.equal(await secondPage(`JSON.parse(localStorage.getItem(${js(sessionKey)})).world.steps`), 1);
    } finally { await releaseRequest(); await command('Target.closeTarget', {targetId:task.targetId}); }
  });
  await test('清空当前日志、底部成功实验记录（最多10条带时间）、复原查看与单独移除', async () => {
    const cur = await saved();
    assert.ok(cur && cur.world.steps >= 1);
    const listBefore = await evaluate("JSON.parse(localStorage.getItem('olorua.lab.success-history.v1') || '[]')");
    assert.ok(listBefore.length >= 1 && listBefore.some(x => x.id === cur.id));
    assert.ok(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(await evaluate("document.getElementById('success-history-list').textContent")));
    const rawHistory = await evaluate("localStorage.getItem('olorua.lab.success-history.v1') || ''");
    assert.equal(rawHistory.includes(survivorKey), false);
    assert.equal(rawHistory.includes(judgeKey), false);
    await evaluate(`(() => {
      const list = JSON.parse(localStorage.getItem('olorua.lab.success-history.v1') || '[]');
      const base = list[0];
      const filled = [];
      for (let i = 0; i < 11; i++) filled.push({ ...base, id: i === 0 ? base.id : 'MOCK-OK-' + i, savedAt: new Date(Date.now() - i * 60000).toISOString() });
      localStorage.setItem('olorua.lab.success-history.v1', JSON.stringify(filled));
    })()`);
    await click('save-success-btn');
    const capped = await evaluate("JSON.parse(localStorage.getItem('olorua.lab.success-history.v1') || '[]')");
    assert.equal(capped.length, 10);
    const oldConfirm = await evaluate('window.confirm');
    await evaluate('window.confirm = () => true');
    await click('clear-log-btn');
    assert.equal((await saved()).world.steps, 0);
    assert.equal(await evaluate("document.querySelectorAll('#log-output [data-step]').length"), 0);
    await evaluate(`document.querySelector('#success-history-list [data-success-id="' + ${js(cur.id)} + '"] button.primary').click()`);
    assert.equal((await saved()).world.steps, cur.world.steps);
    assert.ok(await evaluate("document.querySelectorAll('#log-output [data-step]').length >= 1"));
    await evaluate(`document.querySelector('#success-history-list [data-success-id="MOCK-OK-1"] button:not(.primary)').click()`);
    const afterRemove = await evaluate("JSON.parse(localStorage.getItem('olorua.lab.success-history.v1') || '[]')");
    assert.equal(afterRemove.length, 9);
    assert.equal(afterRemove.some(x => x.id === 'MOCK-OK-1'), false);
    if (oldConfirm) await evaluate('delete window.confirm');
  });
  await test('测试全过程无未捕获页面异常或外部页面请求', async () => {
    assert.deepEqual(exceptions, []);
    assert.deepEqual(blocked, []);
  });
} catch (error) {
  results.push({name:'测试基础设施或前置条件',status:'失败',error:error.stack || error.message});
  console.error('测试中断：' + (error.stack || error.message));
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    try { await command('Browser.close'); } catch { /* Edge 已退出时无需再次关闭 */ }
    if (socket) socket.close();
  }
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
  if (browser.exitCode === null) { browser.kill(); await new Promise(resolve => browser.once('exit', resolve)); }
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(Error('浏览器已关闭')); }
  await new Promise(resolve => server.close(resolve));
  if (results.some(x => x.status !== '通过')) await new Promise(resolve => setTimeout(resolve, 300));
  const failures = results.filter(x => x.status === '失败');
  if (results.some(x => x.status !== '通过')) {
    try { console.error('失败状态快照：' + await evaluate("JSON.stringify({status:document.getElementById('run-status').textContent,requestWake:typeof window.__mockRelease,lease:localStorage.getItem('olorua.lab.in-flight-call'),requests:window.__mockRequests.map(x=>x.body?.model),storage:document.getElementById('status-storage').dataset.state,survivor:document.getElementById('survivor-connection-status').textContent,stack:exceptions})")); } catch (_) {}
  }
  console.log(`测试结果：${results.length - failures.length} 通过，${failures.length} 失败`);
  if (failures.length) process.exitCode = 1;
}
