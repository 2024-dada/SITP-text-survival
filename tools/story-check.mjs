/* 浏览器检查：生存日记页（story.html）的性格特长、规则栏、读入进度、死后反思与下一轮记忆。
   不调用真实模型：在页面里替换 fetch，按提示词返回固定回答。运行：node tools/story-check.mjs（需要本机 Chrome/Edge，可用 CHROME 指定路径） */
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const chrome=[process.env.CHROME,'/usr/bin/google-chrome','C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p=>existsSync(p));
if(!chrome){console.error('未找到 Chrome/Edge（可用环境变量 CHROME 指定浏览器路径）');process.exit(2);}
const profile=mkdtempSync(path.join(tmpdir(),'olorua-story-'));
const child=spawn(chrome,['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
child.on('error',e=>{console.error('无法启动浏览器（'+chrome+'）：'+e.message);process.exit(2);});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;const ok=(c,m)=>{if(c){pass++;console.log('  ok  '+m);}else{fail++;console.log('  FAIL '+m);}};
let page,port;
for(let i=0;i<80&&!page;i++){try{port=Number(readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);const l=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();page=l.find(t=>t.type==='page');}catch{}if(!page)await sleep(250);}
const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
let id=0;const pend=new Map();const errors=[];
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const{res,rej}=pend.get(m.id);pend.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);else if(m.method==='Log.entryAdded'&&m.params.entry.level==='error'&&!/favicon/.test(m.params.entry.text))errors.push(m.params.entry.text);};
const send=(method,params={})=>new Promise((res,rej)=>{const i=++id;pend.set(i,{res,rej});ws.send(JSON.stringify({id:i,method,params}));});
const ev=async expr=>{const r=await send('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
const waitFor=async(expr,ms=90000)=>{const t=Date.now();while(Date.now()-t<ms){if(await ev(expr))return true;await sleep(200);}return false;};
await send('Runtime.enable');await send('Log.enable');await send('Page.enable');
/* 假模型：每次加载页面前注入。决策步只休息；记下每次决策的系统提示词，供检查。 */
const FAKE=`(()=>{window.__sys=[];window.fetch=async(url,o)=>{const b=JSON.parse(o.body),sys=(b.messages[0]||{}).content||'';let t;
if(/你是荒岛 Olorua/.test(sys)){window.__lamp=document.querySelector('[data-weather=agent]').textContent;t='潮水在变化。';}
else if(/角色设定审核员/.test(sys))t=JSON.stringify(window.__characterReply||{decision:'approved',explanation:'可采用，体能为模拟设定。',role:'我是个谨慎、会打绳结的人，先找水，不冒险下海。',body:{endurance:35,fatigue:0.2,injury:0.1,waterDeficit:0.5,sleepPressure:0.6,liverGlycogen:50,muscleGlycogen:60},impacts:['谨慎改变决策，绳结知识帮助选择做法。','体能和初始疲劳、伤势、缺水进入身体结算。']});
else if(/人物设定/.test(sys))t='我是个谨慎、会打绳结的人，先找水，不冒险下海。';
else if(/研究者给你一些规则/.test(sys)){t=Array.from(b.messages[1].content.matchAll(/^(\\d+)\\./mg),m=>'第'+m[1]+'条：明白。').join('\\n');if(window.__missRule){window.__missRule=false;t='第1条：明白。';}}
else if(/一局求生刚结束/.test(sys))t='- 先找到水源再走远\\n- 天黑前回到有遮蔽的地方';
else if(/动作翻译员/.test(sys))t=JSON.stringify({理由:'休息',类别:'固定',action:{type:'rest',hours:6}});
else if(/你是荒岛生存模拟的“裁判”/.test(sys))t=JSON.stringify({feasible:false,reason:'现在先休息'});
else{window.__sys.push(sys);t=/做什么/.test(sys)?JSON.stringify({想法:'歇一会',记下:'',计划:'',做什么:'休息一会儿'}):JSON.stringify({想法:'歇一会',记下:'',action:{type:'rest',hours:6}});}
return new Response(JSON.stringify({choices:[{message:{content:t}}],usage:{prompt_tokens:10,completion_tokens:5}}),{status:200,headers:{'Content-Type':'application/json'}});};})();`;
await send('Page.addScriptToEvaluateOnNewDocument',{source:FAKE});
const url=pathToFileURL(path.join(ROOT,'story.html')).href;
const load=async()=>{await send('Page.navigate',{url});await waitFor("document.readyState==='complete'&&!!window.StoryRules&&!!window.StoryPage");await sleep(300);};
await load();
try{
  ok(await ev(`(async()=>{const el=document.querySelector('[data-weather=agent]');try{await WeatherMonitor.request({endpoint:'https://example.invalid/private?key=secret',model:'mock'},async()=>{throw Error('offline')})}catch{}return el.dataset.active==='false'&&el.textContent.includes('失败')&&!el.textContent.includes('secret')})()`),'模型失败恢复红灯且不暴露请求路径和参数');
  await ev("WeatherLocal.at(1,9876,[0,0]);true");
  ok(await waitFor("document.querySelector('[data-weather=boundary]').dataset.active==='true'",1000)&&await waitFor("document.querySelector('[data-weather=boundary]').dataset.active==='false'",3000),'边界读取后亮绿再恢复待机');
  console.log('## 规则文件格式');
  ok(await ev(`(()=>{const R=StoryRules,t=R.format(['先找水','不要\\n下海']);const back=R.parse(t);return back.length===2&&back[1]==='不要\\n下海'&&t.startsWith(R.HEAD);})()`),'导出再导入，条数和多行文字不变');
  ok(await ev(`StoryRules.parse('随便写的文字')===null`),'不是规则格式的文件不导入');
  ok(await ev("StoryRules.parse('# OLORUA 规则 v2\\n[规则 1]\\n内容')===null && StoryRules.parse('# OLORUA 规则 v1\\n缺编号')===null"),'拒绝错误版本和缺少编号的规则');
  await ev("localStorage.clear()"); await load();
  console.log('## 规则栏');
  await ev("document.getElementById('rulesBox').open=true");
  for(const t of ['第一条：先找水','第二条：不要下海','第三条：天黑前回营地']){await ev(`document.getElementById('ruleNew').click()`);await ev(`(()=>{const a=document.querySelectorAll('#rulesList textarea');const x=a[a.length-1];x.value=${JSON.stringify(t)};x.dispatchEvent(new Event('input'));})()`);}
  ok(await ev("document.querySelectorAll('#rulesList li').length===3&&[...document.querySelectorAll('#rulesList .no')].map(x=>x.textContent).join()==='1.,2.,3.'"),'新建三条，带序号 1–3');
  // 模拟把第 3 条拖到最前
  await ev(`(()=>{const ol=document.getElementById('rulesList'),li=ol.children[2];li.querySelector('.grip').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));const dt=new DataTransfer();li.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));const r=ol.children[0].getBoundingClientRect();ol.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientY:r.top+1,dataTransfer:dt}));li.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));})()`);
  ok(await ev("JSON.stringify(StoryRules.list())===JSON.stringify(['第三条：天黑前回营地','第一条：先找水','第二条：不要下海'])"),'拖动后顺序改变，序号重排');
  // 多文件导入
  await ev(`(async()=>{const R=StoryRules;const f1=new File([R.format(['A 规则','B 规则'])],'a.rules.txt'),f2=new File([R.format(['C 规则'])],'b.rules.txt'),f3=new File(['乱写'],'c.txt');const inp=document.getElementById('ruleImport');const dt=new DataTransfer();[f1,f2,f3].forEach(f=>dt.items.add(f));inp.files=dt.files;inp.dispatchEvent(new Event('change'));})()`);
  ok(await waitFor("StoryRules.list().length===6",5000),'一次导入两个规则文件，共 3 条接在后面');
  ok(await ev("/不是规则格式/.test(document.getElementById('rulesMsg').textContent)&&!StoryRules.list().some(t=>/OLORUA|\\[规则/.test(t))"),'坏文件被拒，导入后不留格式标记');
  await ev(`(()=>{const a=document.querySelectorAll('#rulesList .del');window.confirm=()=>true;a[5].click();a[4].click();a[3].click();})()`);
  ok(await ev("StoryRules.list().length===3"),'删除规则');
  ok(await ev(`(()=>{const k=document.getElementById('iKey'),b=document.getElementById('iBase'),main=document.getElementById('baseUrl').value;
    k.value='mock-island';k.dispatchEvent(new InputEvent('input',{inputType:'insertFromPaste',bubbles:true}));
    if(!document.getElementById('provider-dialog').open)return false;
    document.querySelector('[data-provider=moonshot]').click();k.value='';
    return b.value==='https://api.moonshot.cn/v1'&&document.getElementById('baseUrl').value===main;})()`),'岛屿模型可独立选择 Kimi');
  console.log('## 开局：性格特长 → 角色设定 → 读规则');
  await ev("window.__missRule=true");
  await ev(`(()=>{const $=id=>document.getElementById(id);$('provider').value='remote';$('baseUrl').value='https://example.invalid/v1';$('modelName').value='fake';$('apiKey').value='k';$('thinking').checked=false;$('creativeMode').checked=false;$('iOn').checked=true;$('stLives').value=2;$('stDays').value=1;$('stSeed').value=7;$('stPersona').value='谨慎，会打绳结。先找水源，不要冒险下海。';$('stReview').checked=true;$('stStart').click();const ack=$('pf-rules-ack'),go=$('pf-go');if($('preflightDialog')?.open&&go){if(ack){if(!go.disabled)throw Error('规则未确认前不应允许开始');ack.click();}go.click();}})()`);
  ok(await waitFor("StoryPage.state?.characterAudit?.result.decision==='approved' && !document.getElementById('characterAccept').hidden",5000),'角色审核先展示参数，等待确认');
  ok(await ev("!StoryPage.state.entries.some(e=>e.k==='life') && !window.__sys.length"),'确认前不建世界或执行行动');
  await ev("document.getElementById('characterAccept').click()");
  ok(await waitFor("StoryPage.state?.read.done===0 && /复述不完整/.test(document.getElementById('stStatus').textContent) && !window.__sys.length",5000),'漏读规则不会计入进度或提前行动');
  await ev("document.getElementById('stResume').click()");
  ok(await waitFor("StoryPage.state&&StoryPage.state.phase==='review'",120000),'第一条命结束后停在“等研究者审反思”');
  ok(await ev("/example.invalid.*fake.*正在使用/.test(window.__lamp)&&document.querySelector('[data-weather=agent]').dataset.active==='false'"),'岛屿请求显示实际服务与模型，返回后红灯待机');
  ok(await waitFor("Array.from(document.querySelectorAll('#weatherMonitor [data-weather]')).filter(e=>/[1-9]\\d* 次/.test(e.textContent)).length===10",3000),'九个本地天气环节及岛屿模型均有调用计数');
  const s1=await ev("JSON.stringify(StoryPage.state)").then(JSON.parse);
  ok(s1.entries.some(e=>e.k==='setup'&&/谨慎/.test(e.t)&&/绳结/.test(e.t)),'日志里有审核角色设定');
  ok(s1.read.done===3&&s1.read.total===3,'规则读入 3/3');
  ok(await ev("/100%/.test(document.getElementById('readLabel').textContent)&&document.getElementById('readBar').firstElementChild.style.width==='100%'"),'规则栏上方显示读入进度 100%');
  ok(s1.talk.some(t=>/读完规则第 1–3 条/.test(t.text)),'沟通框里有求生者读规则后的复述');
  const sys1=await ev("window.__sys[0]||''");
  ok(/会打绳结的人/.test(sys1)&&/1\. 第三条：天黑前回营地/.test(sys1)&&/谨慎/.test(sys1),'决策提示词里带着角色设定、按顺序的规则和性格特长');
  ok(await ev("!document.getElementById('weatherPanel').hidden && /周边有雨/.test(document.getElementById('weatherReadout').textContent) && /2 米风/.test(document.getElementById('weatherReadout').textContent)"),'研究者可对照区域边界和人物局地天气');
  ok(!/记得之前几次的经历/.test(sys1),'第一条命没有记忆');
  ok(/\+mind-v1/.test(s1.entries.find(e=>e.k==='life').environment),'实验记录标上 +mind-v1');
  ok(/character-v2/.test(s1.entries.find(e=>e.k==='life').environment),'实验包含角色参数规则标签');
  ok(s1.characterAudit.accepted && s1.characterAudit.result.body.endurance===35,'采纳记录保留审核参数');
  console.log('## 反思 → 研究者修改 → 加入下一轮记忆');
  ok(await ev("!!document.querySelector('#story .reflect textarea')"),'反思条目可编辑');
  ok(await ev("document.getElementById('stResume').disabled"),'等待审核时不能用继续按钮跳过反思');
  await ev(`(()=>{const ta=document.querySelector('#story .reflect textarea');ta.value='- 先找到水源再走远\\n- 研究者补充：别在正午赶路';ta.dispatchEvent(new Event('input'));[...document.querySelectorAll('#story .reflect button')].find(b=>/加入/.test(b.textContent)).click();})()`);
  ok(await waitFor("StoryPage.state.finished",120000),'加入后自动开第二条命并跑完');
  const s2=await ev("JSON.stringify(StoryPage.state)").then(JSON.parse);
  const sys2=await ev("window.__sys[window.__sys.length-1]||''");
  ok(/记得之前几次的经历/.test(sys2)&&/别在正午赶路/.test(sys2),'第二条命的提示词带着研究者改过的反思');
  ok(s2.entries.filter(e=>e.k==='setup').length===2,'规则没变，第二条命不重读');
  ok(await ev("!document.getElementById('recallBox').hidden&&document.querySelectorAll('#recallList li').length===1"),'“下一轮记忆”里有 1 段');
  ok(s2.entries.filter(e=>e.k==='reflect').length===2,'每条命都有反思');
  await ev("[...document.querySelectorAll('#story .reflect button')].find(b=>b.textContent==='不加入').click()");
  ok(await ev("StoryRules.recall().length===1 && StoryPage.state.entries.some(e=>e.state==='skipped')"),'选择不加入后不会多带一条记忆');
  console.log('## 刷新后保留');
  await load();
  ok(await ev("StoryRules.list().length===3&&StoryRules.recall().length===1"),'刷新后规则和记忆还在');
  ok(await ev("/100%/.test(document.getElementById('readLabel').textContent)"),'刷新后读入进度还在');
  await ev(`(()=>{const a=document.querySelectorAll('#rulesList textarea');a[0].value='改过的规则';a[0].dispatchEvent(new Event('input'));})()`);
  ok(await ev("/下一条命开始前重新读入/.test(document.getElementById('readLabel').textContent)"),'改了规则后提示下一条命前重读');
  ok(await ev("BehaviorPack.build().story.character_audit.accepted && BehaviorPack.build().story.character_audit.result.body.endurance===35"),'行为包导出包含已采用的身体参数');
  console.log('## 默认创造模式保留角色标签');
  await ev("window.confirm=()=>true;document.getElementById('stClear').click()");
  await waitFor("!StoryPage.state && !!document.querySelector('#story .empty') && document.getElementById('stResume').disabled",5000);
  await ev(`(()=>{const $=id=>document.getElementById(id);$('provider').value='remote';$('baseUrl').value='https://example.invalid/v1';$('modelName').value='fake';$('apiKey').value='k';$('thinking').checked=false;$('creativeMode').checked=true;$('iOn').checked=false;$('stLives').value=1;$('stDays').value=1;$('stSeed').value=7;$('stPersona').value='谨慎，会打绳结。';$('stReview').checked=false;$('stStart').click();if($('preflightDialog')?.open){const ack=$('pf-rules-ack');if(ack)ack.click();$('pf-go').click();}})()`);
  ok(await waitFor("StoryPage.state?.characterAudit?.result.decision==='approved' && !document.getElementById('characterAccept').hidden",5000),'创造模式同样先完成角色审核');
  await ev("document.getElementById('characterAccept').click()");
  ok(await waitFor("StoryPage.state?.entries.some(e=>e.k==='life') && StoryPage.state.entries.find(e=>e.k==='life').environment",20000),'创造模式确认后开始第一条命');
  ok(await waitFor("/character-v2/.test(StoryPage.state.entries.find(e=>e.k==='life').environment||'') && StoryPage.state.entries.some(e=>e.k==='step'||e.k==='prose')",30000),'创造模式第一步之后仍保留 +character-v2');
  console.log('## 非人类设定退回');
  await ev("window.confirm=()=>true;document.getElementById('stClear').click()");
  await waitFor("!StoryPage.state && !!document.querySelector('#story .empty') && document.getElementById('stResume').disabled",5000);
  await ev(`(()=>{
    window.__characterReply={decision:'rejected',explanation:'不能变成哥斯拉，请使用现实人类的设定'};
    const $=id=>document.getElementById(id);
    $('provider').value='remote';$('baseUrl').value='https://example.invalid/v1';$('modelName').value='fake';$('apiKey').value='k';
    $('stPersona').value='我要变成哥斯拉并力大无穷';
    $('stStart').click();if($('preflightDialog')?.open){const ack=$('pf-rules-ack');if(ack)ack.click();$('pf-go').click();}
  })()`);
  ok(await waitFor("StoryPage.state?.characterAudit?.result.decision==='rejected'",5000),'不合理设定被退回');
  ok(await ev("document.getElementById('characterAccept').hidden && !StoryPage.state.entries.some(e=>e.k==='life')"),'被退回后无法采用及行动');
  await ev("document.getElementById('characterEdit').click()");
  ok(await ev("!document.getElementById('stPersona').disabled"),'审核退回后可修改设定');
  await ev(`(()=>{
    window.__characterReply={decision:'revise',explanation:'疾病尚未接入，请改为可以结算的体能设定'};
    const input=document.getElementById('stPersona');
    input.value='患有一种严重疾病';input.dispatchEvent(new Event('change'));
    document.getElementById('stResume').click();
  })()`);
  ok(await waitFor("StoryPage.state?.characterAudit?.result.decision==='revise'",5000),'合理但不支持的设定要求修改');
  ok(await ev("!StoryPage.state.entries.some(e=>e.k==='life') && document.getElementById('characterAccept').hidden"),'需修改的设定保持未实施');
  ok(await ev("document.getElementById('stResume').disabled"),'未修改退回的角色时不会显示可继续的假入口');
  console.log('## 默认角色也必须审核');
  await ev(`(()=>{const input=document.getElementById('stPersona');input.value='';input.dispatchEvent(new Event('change'));window.__characterReply={decision:'approved',explanation:'采用默认普通人，身体保持默认状态。',role:'我是普通求生者。',body:{endurance:46.9,fatigue:0,injury:0,waterDeficit:0,sleepPressure:0.2,liverGlycogen:100,muscleGlycogen:100},impacts:['没有额外技能或身体加成。']};const valid=window.__characterReply;window.auditAttempts=0;Object.defineProperty(window,'__characterReply',{configurable:true,get(){return ++window.auditAttempts===1?{...valid,body:{...valid.body,endurance:55}}:valid}});document.getElementById('stResume').click();})()`);
  ok(await waitFor("StoryPage.state?.characterAudit?.result.decision==='approved' && !StoryPage.state.characterAudit.accepted",5000),'留空也先完成默认角色审核');
  ok(await ev("!StoryPage.state.entries.some(e=>e.k==='life') && !document.getElementById('characterAccept').hidden"),'默认角色未经确认无法开局');
  ok(await ev("!document.getElementById('characterDetails').open && !/endurance|mL|glycogen|[{}]/.test(document.getElementById('characterResult').textContent)"),'审核正文说人话，参数默认折叠');
  ok(await ev("window.auditAttempts===2 && StoryPage.state.characterAudit.result.body.endurance===46.9"),'默认参数被改动时重审一次，保留正确的默认体能');
  ok(!errors.length,'页面没有脚本错误'+(errors.length?'：'+errors.slice(0,3).join(' | '):''));
}catch(e){fail++;console.log('  FAIL 出错：'+e.message);}
console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
ws.close();child.kill();await sleep(300);try{rmSync(profile,{recursive:true,force:true});}catch{}
process.exit(fail?1:0);
