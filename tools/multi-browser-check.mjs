/* 浏览器检查：真实加载 multi.html，新建三人局、跑完 1 个模拟日、刷新后从自动存档恢复、跑一个小批量实验。
   不调用模型。运行：node tools/multi-browser-check.mjs（需要本机 Chrome/Edge，可用 CHROME 指定路径） */
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const chrome=[process.env.CHROME,'/usr/bin/google-chrome','C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p=>existsSync(p));
if(!chrome){console.error('未找到 Chrome/Edge');process.exit(2);}
const profile=mkdtempSync(path.join(tmpdir(),'olorua-multi-'));
const child=spawn(chrome,['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;const ok=(c,m)=>{if(c){pass++;console.log('  ok  '+m);}else{fail++;console.log('  FAIL '+m);}};
let page,port;
for(let i=0;i<80&&!page;i++){try{port=Number(readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);const l=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();page=l.find(t=>t.type==='page');}catch{}if(!page)await sleep(250);}
const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
let id=0;const pend=new Map();const errors=[];
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const{res,rej}=pend.get(m.id);pend.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);else if(m.method==='Log.entryAdded'&&m.params.entry.level==='error')errors.push(m.params.entry.text);};
const send=(method,params={})=>new Promise((res,rej)=>{const i=++id;pend.set(i,{res,rej});ws.send(JSON.stringify({id:i,method,params}));});
const ev=async expr=>{const r=await send('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
const waitFor=async(expr,ms=60000)=>{const t=Date.now();while(Date.now()-t<ms){if(await ev(expr))return true;await sleep(200);}return false;};
await send('Runtime.enable');await send('Log.enable');await send('Page.enable');
const url=pathToFileURL(path.join(ROOT,'multi.html')).href;
await send('Page.navigate',{url});await waitFor("document.readyState==='complete'&&!!window.SimEngine");
try{
  console.log('## 新建与运行');
  await ev("localStorage.clear()");
  await ev("document.getElementById('newWorld').click()");
  ok(await waitFor("document.querySelectorAll('.sv').length===3"),'新建默认三人局，显示三张求生者卡片');
  await ev("document.getElementById('day').click()");
  ok(await waitFor("/第2天 09:00/.test(document.getElementById('clock').textContent)",120000),'点“跑完 1 个模拟日”后时钟到第2天 09:00');
  const t=await ev("document.getElementById('clock').textContent");console.log('    '+t);
  ok(await ev("document.querySelectorAll('.sv details pre')[0].textContent.includes('【眼前】')"),'卡片里能看到角色收到的文字');
  console.log('## 刷新恢复');
  const before=await ev("localStorage.getItem('olorua.multi.world.v1').length");
  await send('Page.reload');await sleep(500);await waitFor("document.readyState==='complete'&&!!window.SimEngine");
  ok(await waitFor("/第2天 09:00/.test(document.getElementById('clock').textContent)"),'刷新页面后从自动存档恢复到同一时刻');
  ok(before>1000,'自动存档写入本机浏览器');
  console.log('## 批量');
  await ev("document.getElementById('batchSeeds').value='1-2';document.getElementById('batchDays').value='4';document.getElementById('batchGroups').value='passive\\nforager';document.getElementById('runBatch').click()");
  ok(await waitFor("document.querySelectorAll('#batchResult tbody tr').length===2",120000),'小批量实验完成并显示按策略汇总表');
  ok(await ev("!document.getElementById('batchCsv').disabled"),'批量结果可导出 CSV');
  ok(await ev("document.querySelectorAll('#ruleTable tr').length>40"),'规则参数表显示所有参数和来源');
  console.log('## 暂停与继续');
  await ev("localStorage.removeItem('olorua.multi.world.v1');document.getElementById('newWorld').click();true");
  await waitFor("/已新建/.test(document.getElementById('setupMsg').textContent)");
  const h0=await ev("SimEngine&&JSON.parse(localStorage.getItem('olorua.multi.world.v1')).island.hour");
  await ev("document.getElementById('day').click();true");
  await waitFor("!document.getElementById('pause').disabled",5000);
  await ev("document.getElementById('pause').click();true");
  ok(await waitFor("/已暂停/.test(document.getElementById('status').textContent)",60000),'跑模拟日时点“暂停”会停下');
  const paused=await ev("(()=>{const w=JSON.parse(localStorage.getItem('olorua.multi.world.v1'));return {hour:w.island.hour,resume:!document.getElementById('resume').hidden,step:!document.getElementById('day').disabled};})()");
  ok(paused.hour>h0&&paused.hour<h0+24&&paused.hour%0.25===0&&paused.resume&&paused.step,'暂停停在整 15 分钟、进度已存档，出现“继续”按钮（停在第 '+paused.hour+' 小时）');
  await ev("document.getElementById('resume').click();true");
  ok(await waitFor("JSON.parse(localStorage.getItem('olorua.multi.world.v1')).island.hour===" + (h0+24) + "&&document.getElementById('resume').hidden",120000),'点“继续”接着跑到原来的目标时刻，“继续”按钮随之消失');
  console.log('## Key 余额');
  await ev(`(()=>{window.__bal=10;window.__realFetch=window.__realFetch||window.fetch;window.fetch=async(u,o)=>{if(String(u)==='https://api.deepseek.com/user/balance'){if(!/Bearer balance-check-key/.test(o?.headers?.Authorization||''))return new Response('{}',{status:401});return new Response(JSON.stringify({is_available:true,balance_infos:[{currency:'CNY',total_balance:String(window.__bal),granted_balance:'0',topped_up_balance:String(window.__bal)}]}),{status:200});}return window.__realFetch(u,o);};const set=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};set('baseUrl','https://api.deepseek.com/v1');set('apiKey','balance-check-key');return true;})()`);
  ok(await waitFor("/CNY 10/.test(document.getElementById('balance').textContent)",5000),'填好 DeepSeek Key 后自动显示余额');
  await ev("window.__bal=9.5;document.getElementById('refreshBalance').click();true");
  ok(await waitFor("/CNY 9.5.*已花 0.5000/.test(document.getElementById('balance').textContent)",5000),'刷新后显示新余额和本页打开后已花的金额');
  await ev("(()=>{const e=document.getElementById('baseUrl');e.value='https://example.invalid/v1';e.dispatchEvent(new Event('input',{bubbles:true}));const k=document.getElementById('apiKey');k.value='';k.dispatchEvent(new Event('input',{bubbles:true}));return true;})()");
  ok(!(await ev("JSON.stringify(localStorage).includes('balance-check-key')")),'余额查询不把 Key 写进本机存档');
  ok(await ev("/累计：¥0.5000/.test(document.querySelector('#costMeter').textContent)"),'花费框按余额下降记下累计花费（10→9.5 记 ¥0.5000）');
  const keyless=await ev("!localStorage.getItem('olorua.cost-meter.v1').includes('balance-check-key')");
  ok(keyless,'花费记录里不存 Key');
  await ev("(()=>{window.confirm=()=>true;[...document.querySelectorAll('#costMeter button')].find(b=>b.textContent.includes('清零')).click();return true;})()");
  ok(await ev("/累计：¥0.0000/.test(document.querySelector('#costMeter').textContent)"),'累计可以清零');
  ok(errors.length===0,'页面没有脚本错误'+(errors.length?'：'+errors.join(' | '):''));
}catch(e){fail++;console.log('  FAIL '+e.message);}
ws.close();child.kill();await sleep(300);try{rmSync(profile,{recursive:true,force:true});}catch{}
console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);process.exit(fail?1:0);
