/* 浏览器端检查：真实加载 index.html，检查地图交互、Agent/报告结算、
   报告失败重试、实验数据脱敏与 PDF 导出；模型请求仅由本地假接口响应。
   运行：node tools/browser-check.mjs
   需要本机 Chrome；可用环境变量 CHROME 指定路径。 */
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CANDIDATES=[process.env.CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
const chrome=CANDIDATES.find(p=>existsSync(p));
if(!chrome){console.error('未找到 Chrome/Edge；设置 CHROME 环境变量后重试。');process.exit(2);}
let port;
const profile=mkdtempSync(path.join(tmpdir(),'olorua-browser-'));
const child=spawn(chrome,['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files',
  '--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let pass=0,fail=0;const failures=[];
const ok=(cond,msg)=>{if(cond){pass++;console.log('  ok  '+msg);}else{fail++;failures.push(msg);console.log('  FAIL '+msg);}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function targets(){const r=await fetch(`http://127.0.0.1:${port}/json/list`);return r.json();}
let page=null;
for(let i=0;i<60&&!page;i++){
  try{
    port=Number(readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);
    if(port){const list=await targets();page=list.find(t=>t.type==='page');}
  }catch{}
  if(!page)await sleep(250);
}
if(!page){console.error('Chrome 调试端口未就绪');child.kill();process.exit(2);}

const ws=new WebSocket(page.webSocketDebuggerUrl);
let id=0;const pending=new Map();const errors=[];
ws.onmessage=e=>{
  const m=JSON.parse(e.data);
  if(m.id&&pending.has(m.id)){const {res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result);}
  else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails?.text||'exception');
  else if(m.method==='Log.entryAdded'&&m.params.entry.level==='error')errors.push(m.params.entry.text);
};
await new Promise(r=>ws.onopen=r);
const send=(method,params={})=>new Promise((res,rej)=>{const i=++id;pending.set(i,{res,rej});ws.send(JSON.stringify({id:i,method,params}));});
const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text||JSON.stringify(r.exceptionDetails));return r.result.value;};
const mockSource=`(()=>{
  const nativeFetch=window.fetch.bind(window);
  window.__mockRequests=[];window.__mockScenario='';window.__mockSummaryFailed=false;window.__mockPlanFailed=false;
  window.fetch=async(input,init={})=>{
    const raw=typeof input==='string'?input:input.url;
    const url=new URL(raw,location.href);
    if(url.hostname==='mock.invalid'){
      if(url.pathname.endsWith('/models'))return new Response(JSON.stringify({data:[]}),{status:200,headers:{'Content-Type':'application/json'}});
      const payload=JSON.parse(init.body||'{}'),system=payload.messages?.find(item=>item.role==='system')?.content||'';
      let type='agent',content='按当前系统状态完成本轮核对。',finish='stop';
      if(system.includes('本轮行动时间线模拟器')){
        const compact=system.includes('紧凑重试');type=compact?'plan-compact-retry':'plan';content=JSON.stringify({title:'营地观察',summary:'按研究者任务整理一个行动时段。',steps:[{time_label:'09:00',start_offset_minutes:0,duration_minutes:30,activity:'在营地观察周边',point_id:null,resource_id:null,probability_percent:100,success_result:'完成周边观察。',failure_result:'观察未完成。',assumption:'按当前营地位置和研究者任务估计。',point_reason:'从当前位置开始。'}]});
        if(window.__mockScenario==='walkFar')content=JSON.stringify({title:'去岸边捡贝',summary:'走到岸边采贝，再原地休息。',steps:[{time_label:'07:00',start_offset_minutes:0,duration_minutes:30,activity:'到岸边采集贝类',point_id:null,resource_id:'R06',probability_percent:0,success_result:'捡到贝类。',failure_result:'没捡到贝类。',assumption:'检查失败后果。',point_reason:'最近的贝类点。'},{time_label:'07:30',start_offset_minutes:30,duration_minutes:15,activity:'原地休息',point_id:'observer',resource_id:null,probability_percent:100,success_result:'歇了一会。',failure_result:'没歇好。',assumption:'检查顺延。',point_reason:'原地。'}]});
        if(window.__mockScenario==='planFailOnce'&&!compact&&!window.__mockPlanFailed){window.__mockPlanFailed=true;content='本次注入的计划格式失败';}
        if(['planFallback','planRows'].includes(window.__mockScenario)){
          const internalRecovery=payload.messages.some(item=>item.role==='user'&&String(item.content).includes('上次行动计划被截断'));
          if(compact||internalRecovery){content='';finish='stop';}
          else {content='{"title":"截断';finish='length';}
        }
      }else if(system.includes('将研究者要求和求生者的行动方案')){
        type='plan-compact-retry';
        content=['planFallback','planRows'].includes(window.__mockScenario)?'{"steps":':JSON.stringify({steps:[['09:00',0,30,'营地观察','observer',null,100,'观察完成','观察未完成','按当前营地位置估计']]});
      }else if(system.includes('把整个任务转为岛屿行动')){
        type='plan-rows';
        content='09:00|0|30|营地观察|observer|-|100|观察完成|观察未完成|按当前位置估计';
        if(window.__mockScenario==='planRows')content+=String.fromCharCode(10)+'END';
      }else if(system.includes('你是研究者的模拟结果记录助手')){
        type='summary';
        const recovery=payload.messages.some(item=>item.role==='user'&&String(item.content).includes('上次报告续写为空'));
        if(window.__mockScenario==='summaryLengthRecovered'&&recovery){type='summary-rebuild';content=JSON.stringify({human_summary:'恢复后的完整报告摘要。',body_summary:'我完成了半小时观察，身体负荷较轻。',before_scene:'开始时人在营地。',after_scene:'结束后仍在营地。',island_summary:'模拟时钟推进30分钟，资源没有变化。'});finish='length';}
        else if(window.__mockScenario==='summaryAlwaysEmpty'&&recovery){type='summary-rebuild';content='';}
        else if(window.__mockScenario==='summaryLengthRecovered'||window.__mockScenario==='summaryAlwaysEmpty'){content='报告初稿因输出长度上限被截断。';finish='length';}
        else if(window.__mockScenario==='bodySummaryEmpty'){content='求生者完成了本轮观察。岛屿时钟推进30分钟，资源没有变化。';}
        else if(window.__mockScenario==='summaryFailOnce'&&!window.__mockSummaryFailed){window.__mockSummaryFailed=true;content='本次注入的格式失败';}
        else content=['清晨的风从营地边吹过。','求生者完成了半小时周边观察；本轮模拟的身体负荷较轻。岛屿时钟推进30分钟，现有资源没有变化。'].join(String.fromCharCode(10));
      }else if(system.includes('请为研究者写求生者身体感受简报')){type='body-summary';content=window.__mockScenario==='bodySummaryEmpty'?'':'我在营地观察了半小时，身体负荷较轻；这是结合本轮行动作出的模拟感受。';
      }else if(system.includes('你正在续写')&&(window.__mockScenario==='summaryLengthRecovered'||window.__mockScenario==='summaryAlwaysEmpty'||['planFallback','planRows'].includes(window.__mockScenario))){type='report-continuation';content='';}
      if(type==='agent')window.__lastAgentPayload=JSON.stringify(payload.messages);
      window.__mockRequests.push({type,url:url.href,model:payload.model});
      return new Response(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:finish}],usage:{prompt_tokens:100,completion_tokens:20}}),{status:200,headers:{'Content-Type':'application/json'}});
    }
    if(url.protocol==='blob:'||url.protocol==='file:'||url.hostname==='127.0.0.1')return nativeFetch(input,init);
    throw new Error('browser-check blocked a non-mock network request: '+url.host);
  };
})()`;

console.log('Olorua 浏览器检查 · '+chrome);
try{
  await send('Page.enable');await send('Runtime.enable');await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1200,deviceScaleFactor:1,mobile:false});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:mockSource});
  const url='file:///'+ROOT.replace(/\\/g,'/').replace(/ /g,'%20')+'/index.html';
  await send('Page.navigate',{url});await sleep(2200);
  ok(await ev(`document.title.includes('Agent 交互实验')`),'页面标题加载');
  ok(await ev(`(()=>{const ids=[...document.querySelectorAll('[id]')].map(node=>node.id);return ids.length===new Set(ids).size;})()`),'页面元素 ID 没有重复');
  ok(await ev(`(()=>{const panel=document.querySelector('.visibleConnection');return Boolean(panel&&panel.compareDocumentPosition(document.getElementById('agentChatHeading'))&Node.DOCUMENT_POSITION_FOLLOWING);})()`),'模型连接面板位于实验交互之前');
  ok(await ev(`(()=>{const l=document.querySelector('.tongjiProviderLabel');return !!l&&!l.textContent.includes('不可用')&&!document.getElementById('tongjiProvider').disabled;})()`),'同济 AGI 重新开放，可以勾选');
  ok(await ev(`document.querySelectorAll('.viewCard').length===6`),'六张方向卡同时呈现');
  ok(await ev(`document.getElementById('background').textContent.includes('可辨上限')`),'公共背景出现在六向卡上方');
  ok(await ev(`Array.from(document.querySelectorAll('.viewCard p')).every(p=>p.textContent.trim().length>0)`),'六张卡都有文字');
  const pos=()=>ev(`document.getElementById('position').textContent`);
  const parse=s=>{const m=/E\s+(-?\d+)\s+\/\s+N\s+(-?\d+)/.exec(s);return m?[Number(m[1]),Number(m[2])]:null;};
  await ev(`document.documentElement.style.scrollBehavior='auto';document.getElementById('map').scrollIntoView({block:'center',behavior:'instant'});true`);await sleep(150);
  const pt=await ev(`(()=>{const m=document.getElementById('map');const p=m.createSVGPoint();p.x=0;p.y=0;const s=p.matrixTransform(m.getScreenCTM());return {x:s.x,y:s.y};})()`);
  const cameraBefore=await ev(`(()=>{const m=document.getElementById('map'),v=m.viewBox.baseVal;return {x:v.x,y:v.y,width:v.width,height:v.height,world:JSON.stringify({position:position.slice(),hour:state.hour,stocks:state.sites.map(s=>s.pools.map(p=>p.amount))})};})()`);
  const anchorBefore=await ev(`(()=>{const m=document.getElementById('map'),p=m.createSVGPoint();p.x=${pt.x};p.y=${pt.y};const q=p.matrixTransform(m.getScreenCTM().inverse());return{x:q.x,y:q.y};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:pt.x,y:pt.y,deltaY:-120,deltaX:0});await sleep(100);
  const zoomed=await ev(`(()=>{const m=document.getElementById('map'),v=m.viewBox.baseVal,p=m.createSVGPoint();p.x=${pt.x};p.y=${pt.y};const q=p.matrixTransform(m.getScreenCTM().inverse());return {x:v.x,y:v.y,width:v.width,height:v.height,anchor:{x:q.x,y:q.y},world:JSON.stringify({position:position.slice(),hour:state.hour,stocks:state.sites.map(s=>s.pools.map(p=>p.amount))})};})()`);
  ok(zoomed.width<cameraBefore.width,'地图滚轮向上缩放视口');
  const anchorError=Math.hypot(zoomed.anchor.x-anchorBefore.x,zoomed.anchor.y-anchorBefore.y);
  ok(anchorError<.5,'滚轮缩放以指针位置为中心（屏幕像素量化下锚点误差 '+anchorError.toFixed(3)+' 米）');
  ok(zoomed.world===cameraBefore.world,'缩放不改变观察点、时间或资源库存');
  await ev(`document.getElementById('resetView').click()`);
  const reset=await ev(`(()=>{const v=document.getElementById('map').viewBox.baseVal;return{x:v.x,y:v.y,width:v.width,height:v.height};})()`);
  ok(Math.abs(reset.width-820)<.001&&Math.abs(reset.height-1030)<.001&&Math.abs(reset.x+380)<.001&&Math.abs(reset.y+525)<.001,'“全岛”按钮恢复完整地图视图');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:pt.x,y:pt.y,button:'none'});await sleep(250);
  const moved=parse(await pos());
  ok(moved&&Math.abs(moved[0])<=1&&Math.abs(moved[1])<=1,'鼠标米制预览改变了观察位置');
  const firstCardText=await ev(`document.querySelectorAll('.viewCard p')[0].textContent`);
  ok(firstCardText.includes('米'),'预览后方向卡仍含方向事实文字');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:pt.x,y:pt.y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:pt.x,y:pt.y,button:'left',clickCount:1});await sleep(250);
  ok((await ev(`document.getElementById('viewStatus').textContent`)).includes('点击已固定'),'点击固定观察点');
  const before=parse(await pos());
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});await sleep(250);
  const after=parse(await pos());
  ok(before&&after&&after[0]===before[0]+1&&after[1]===before[1],'方向键每次移动1米');
  const role=await ev(`document.getElementById('roleText').textContent`);
  ok((role.match(/可辨上限|视线能及|视线受雨|视线只及/g)||[]).length===1,'角色文本包含且只包含一次公共背景');
  ok(role.includes('面前：')&&!role.includes('北：'),'角色文本使用相对方位，不直接给罗盘');

  await ev(`(()=>{const set=(id,value,event='input')=>{const item=document.getElementById(id);item.value=value;item.dispatchEvent(new Event(event,{bubbles:true}));};set('aiProvider','custom','change');set('aiApiKey','browser-check-only-secret');set('aiBaseUrl','https://mock.invalid/v1');set('aiModelName','mock-model');set('agentRoundPrompt','在营地观察周边环境。');return true;})()`);
  let ready=false;for(let i=0;i<50&&!ready;i++){ready=await ev(`!document.getElementById('runAgentRound').disabled`);if(!ready)await sleep(100);}
  ok(ready,'隔离模型连接完成配置且运行按钮可用');
  await ev(`document.getElementById('runAgentRound').click();true`);
  let first=null;for(let i=0;i<100;i++){first=await ev(`(()=>{const a=SurvivalAgent.getExperimentArchive();return {round:Number(document.getElementById('agentRoundCount').textContent),reports:document.querySelectorAll('#eventReportList .eventReportCard').length,hour:IslandApp.getWorldState().hour,points:document.getElementById('eventMarkers').childElementCount,card:document.querySelector('#eventReportList .eventReportCard')?.textContent||'',archive:a?JSON.stringify(a.rounds[0]?.model_responses||[]):''};})()`);if(first.round===1&&first.reports===1)break;await sleep(100);}
  ok(first?.round===1&&first.reports===1&&Math.abs(first.hour-.5)<1e-9,'假模型跑完整 Agent→报告→状态结算，时钟推进30分钟');
  ok(first?.card?.includes('清晨的风从营地边吹过')&&!first?.card?.includes('模型简报没有完整返回'),'自由体中文报告可以不按固定 JSON 栏目直接生成和展示');
  ok(first?.points===1,'行动点位写入地图');
  const focus=await ev(`(()=>{const b=document.querySelector('#eventPointControls [data-event-point-index]');if(!b)return null;b.click();const v=document.getElementById('map').viewBox.baseVal;return {count:document.querySelectorAll('#eventPointControls [data-event-point-index]').length,east:Number(b.dataset.east),north:Number(b.dataset.north),x:v.x+v.width/2,y:v.y+v.height/2,zoom:document.getElementById('zoomLevel').textContent,pressed:b.getAttribute('aria-pressed')};})()`);
  ok(focus?.count===1&&focus.pressed==='true'&&focus.zoom==='4.0×'&&Math.abs(focus.x-focus.east)<.001&&Math.abs(focus.y+focus.north)<.001,'地图点位按钮将视口定位并高亮本轮点位');
  await ev(`document.getElementById('resetView').click()`);
  ok(first?.archive.includes('event_report_plan')&&first?.archive.includes('event_report_summary'),'完整归档包含报告模型的原始返回');
  const units=await ev(`(()=>{const a=SurvivalAgent.getExperimentArchive();const frames=[a.initial,a.current.frame,...a.rounds.flatMap(r=>[r.frame_before,r.frame_after_agent])];const codes=[...new Set(frames.flatMap(f=>f.systems.flatMap(s=>s.parameters.map(p=>p.param))))];const missing=codes.filter(code=>typeof a.parameter_units[code]!=='string'||!a.parameter_units[code].trim());return {count:codes.length,missing};})()`);
  ok(units.count>0&&units.missing.length===0,'实验框架全部参数均有单位且纳入 PDF 单位表（'+units.count+'项）');
  const secretInArchive=await ev(`JSON.stringify(SurvivalAgent.getExperimentArchive()).includes('browser-check-only-secret')`);
  ok(secretInArchive===false,'完整导出脱敏 API Key');

  await ev(`(()=>{window.__mockScenario='summaryAlwaysEmpty';const p=document.getElementById('agentRoundPrompt');p.value='再次检查营地与周边环境。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  let recovered=null;for(let i=0;i<120;i++){recovered=await ev(`(()=>{const a=SurvivalAgent.getExperimentArchive();return {round:Number(document.getElementById('agentRoundCount').textContent),reports:document.querySelectorAll('#eventReportList .eventReportCard').length,hour:IslandApp.getWorldState().hour,pending:Boolean(a?.current.pending_report),card:document.querySelector('#eventReportList .eventReportCard')?.textContent||'',archive:JSON.stringify(a?.rounds[1]?.model_responses||[])};})()`);if(recovered.round===2&&recovered.reports===2&&!recovered.pending)break;await sleep(100);}
  ok(recovered?.reports===2&&Math.abs(recovered.hour-1)<1e-9&&!recovered.pending,'摘要续写和紧凑重建均为空时仍自动整理报告并完成结算');
  ok(recovered?.card.includes('报告整理')&&recovered.card.includes('自动补全'),'自动整理的报告明确说明并展示本轮依据');
  ok(recovered?.archive.includes('截断'),'空续写前收到的原始片段仍保留在模型记录');

  await ev(`(()=>{window.__mockScenario='summaryLengthRecovered';const p=document.getElementById('agentRoundPrompt');p.value='继续观察营地周边。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  let retried=null;for(let i=0;i<120;i++){retried=await ev(`(()=>{const a=SurvivalAgent.getExperimentArchive();return {round:Number(document.getElementById('agentRoundCount').textContent),reports:document.querySelectorAll('#eventReportList .eventReportCard').length,hour:IslandApp.getWorldState().hour,pending:Boolean(a?.current.pending_report),card:document.querySelector('#eventReportList .eventReportCard')?.textContent||''};})()`);if(retried.round===3&&retried.reports===3&&!retried.pending)break;await sleep(100);}
  ok(retried?.reports===3&&Math.abs(retried.hour-1.5)<1e-9&&!retried.pending,'完整报告 JSON 即使 finish_reason=length 也能恢复并只结算一次');
  ok(retried?.card.includes('恢复后的完整报告摘要')&&!retried.card.includes('模型简报没有完整返回'),'恢复出来的完整模型报告按原结果展示');

  await ev(`(()=>{window.__mockScenario='bodySummaryEmpty';const p=document.getElementById('agentRoundPrompt');p.value='继续观察营地周边。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  let bodyRecovered=null;for(let i=0;i<120;i++){bodyRecovered=await ev(`(()=>{const a=SurvivalAgent.getExperimentArchive();return {round:Number(document.getElementById('agentRoundCount').textContent),reports:document.querySelectorAll('#eventReportList .eventReportCard').length,hour:IslandApp.getWorldState().hour,pending:Boolean(a?.current.pending_report),card:document.querySelector('#eventReportList .eventReportCard')?.textContent||''};})()`);if(bodyRecovered.round===4&&bodyRecovered.reports===4&&!bodyRecovered.pending)break;await sleep(100);}
  ok(bodyRecovered?.reports===4&&Math.abs(bodyRecovered.hour-2)<1e-9&&!bodyRecovered.pending,'人体感受模型无文本时仍整理报告并完成一次结算');
  ok(bodyRecovered?.card.includes('身体感受（身体模型计算）')&&bodyRecovered.card.includes('身体数值（仅研究者可见）')&&!bodyRecovered.card.includes('身体感受（身体模型计算）身体数值'),'身体感受由身体模型给出，不会为空，并附研究者可见数值');

  await ev(`(()=>{window.__mockScenario='planFailOnce';window.__mockPlanFailed=false;const p=document.getElementById('agentRoundPrompt');p.value='再检查一次营地。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  let planRetried=null;for(let i=0;i<120;i++){planRetried=await ev(`(()=>{const a=SurvivalAgent.getExperimentArchive();return {round:Number(document.getElementById('agentRoundCount').textContent),reports:document.querySelectorAll('#eventReportList .eventReportCard').length,hour:IslandApp.getWorldState().hour,pending:Boolean(a?.current.pending_report),requests:window.__mockRequests.filter(request=>request.type.startsWith('plan')) .map(request=>request.type),card:document.querySelector('#eventReportList .eventReportCard')?.textContent||''};})()`);if(planRetried.round===5&&planRetried.reports===5&&!planRetried.pending)break;await sleep(100);}
  ok(planRetried?.reports===5&&Math.abs(planRetried.hour-2.5)<1e-9&&!planRetried.pending,'时间线首次返回无效内容后自动用精简上下文重试并完成报告');
  ok(planRetried?.requests.includes('plan-compact-retry')&&planRetried?.card.includes('营地观察'),'计划自动重试采用结构化结算数据并正常完成一次结算');

  await ev(`(()=>{window.__mockScenario='planFallback';const p=document.getElementById('agentRoundPrompt');p.value='再检查一次营地并描述周边。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  const inspectPlan = `(()=>{const a=SurvivalAgent.getExperimentArchive();return {round:Number(document.getElementById('agentRoundCount').textContent),reports:document.querySelectorAll('#eventReportList .eventReportCard').length,hour:IslandApp.getWorldState().hour,pending:Boolean(a?.current.pending_report),points:document.querySelectorAll('#eventMarkers .eventMarker').length,retry:!document.getElementById('retryEventReport').hidden,agentRequests:window.__mockRequests.filter(request=>request.type==='agent').length};})()`;
  let blocked;for(let i=0;i<140;i++){blocked=await ev(inspectPlan);if(blocked.round===6&&blocked.pending&&blocked.retry)break;await sleep(100);}
  ok(blocked?.reports===5&&Math.abs(blocked.hour-2.5)<1e-9&&blocked.pending&&blocked.points===1,'三种计划均不完整时保留本轮，时钟不推进，地图继续显示上一轮已结算点位');

  await ev(`(()=>{window.__mockScenario='planRows';document.getElementById('retryEventReport').click();return true;})()`);
  let planRecovered;for(let i=0;i<140;i++){planRecovered=await ev(inspectPlan);if(planRecovered.reports===6&&!planRecovered.pending)break;await sleep(100);}
  ok(planRecovered?.reports===6&&Math.abs(planRecovered.hour-3)<1e-9&&!planRecovered.pending&&planRecovered.points===1&&planRecovered.agentRequests===blocked.agentRequests,'重试同轮只结算一次，并恢复地图点位，无需重跑 Agent');

  await ev(`(()=>{window.__mockScenario='walkFar';const p=document.getElementById('agentRoundPrompt');p.value='07:00 去岸边采集贝类，然后原地休息。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  const inspectWalk=`(()=>{const a=SurvivalAgent.getExperimentArchive();const card=document.querySelector('#eventReportList .eventReportCard')?.textContent||'';return {reports:document.querySelectorAll('#eventReportList .eventReportCard').length,pending:Boolean(a?.current.pending_report),card,polylines:document.querySelectorAll('#eventMarkers polyline').length,status:[...document.querySelectorAll('.monitorStatus')].map(n=>n.textContent),progress:document.getElementById('agentModelCallCount').textContent};})()`;
  let walked;for(let i=0;i<140;i++){walked=await ev(inspectWalk);if(walked.reports===7&&!walked.pending)break;await sleep(100);}
  const walkMeters=Number((/步行 (\d+) 米/.exec(walked?.card||'')||[])[1]||0);
  ok(walked?.reports===7&&walkMeters>30&&walked.polylines>=2,'去远处的点位先按地形步行（'+walkMeters+' 米），地图画出每15分钟的路线');
  ok(/计划 07:00/.test(walked?.card||'')&&/晚了 \d+ 分钟/.test(walked?.card||''),'时间线显示实际岛上时刻、计划时刻，路上耗时让后面的活动顺延');
  ok((walked?.card||'').includes('岛上时间')&&!(walked?.card||'').includes('UTC'),'报告统一使用岛上时间，不再混用 UTC');
  ok((walked?.card||'').includes('后果：')&&(walked?.card||'').includes('白花了'),'失败有后果：时间和体力照花，并写明');
  ok((walked?.card||'').includes('这段结束时身体：')&&(walked?.card||'').includes('身体数值（仅研究者可见）'),'每个时段都有身体模型给出的身体感受');
  ok(walked?.status.length>0&&walked.status.every(text=>!text.includes('正在推理')),'结束后状态卡不再停在“正在推理”（'+(walked?.status||[]).join('/')+'）');
  ok(walked?.progress==='模型请求 '+(await ev(`document.getElementById('modelCallCount').textContent`)),'进度提示在结束后恢复为请求计数');
  await ev(`(()=>{window.__mockScenario='';const p=document.getElementById('agentRoundPrompt');p.value='继续。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('runAgentRound').click();return true;})()`);
  let history;for(let i=0;i<140;i++){history=await ev(`(()=>({reports:document.querySelectorAll('#eventReportList .eventReportCard').length,payload:window.__lastAgentPayload||''}))()`);if(history.reports===8)break;await sleep(100);}
  ok(history?.payload.includes('实际结算结果')&&history.payload.includes('计划不代表已经发生'),'下一轮 Agent 收到上一轮实际结算结果，并被告知计划不等于已发生');
  const noKey=await ev(`(async()=>{const set=(id,value)=>{const item=document.getElementById(id);item.value=value;item.dispatchEvent(new Event('input',{bubbles:true}));};set('aiApiKey','');await new Promise(r=>setTimeout(r,200));const b=document.getElementById('runAgentRound');b.disabled=false;b.click();await new Promise(r=>setTimeout(r,100));const e=document.getElementById('agentRunError');const out={visible:!e.hidden,text:e.textContent,nearButton:e.previousElementSibling?.classList.contains('agentChatActions')};set('aiApiKey','browser-check-only-secret');return out;})()`);
  ok(noKey?.visible&&noKey.nearButton&&noKey.text.length>0,'没填 Key 时错误提示出现在运行按钮旁边（'+(noKey?.text||'')+'）');
  const cost=await ev(`(()=>{const t=document.getElementById('costMeter').textContent;const snap=CostMeter.snapshot();return {t,run:snap.run.calls,total:snap.cumulative.calls,tokens:snap.cumulative.prompt};})()`);
  ok(/本轮|第 \d+ 轮/.test(cost.t)&&/累计/.test(cost.t)&&cost.total>=cost.run&&cost.run>0&&cost.tokens>0,'花费框显示本轮和累计（累计 '+cost.total+' 次请求，本轮 '+cost.run+' 次）');

  const downloaded=await ev(`(async()=>{
    const click=HTMLAnchorElement.prototype.click;
    let name='',url='';
    HTMLAnchorElement.prototype.click=function(){name=this.download;url=this.href;};
    try{document.getElementById('exportExperimentPdf').click();}
    finally{HTMLAnchorElement.prototype.click=click;}
    if(!url)return null;
    const response=await fetch(url);
    const pdf=await response.text();
    return {name,type:response.headers.get('Content-Type'),signature:pdf.startsWith('%PDF-'),
      hasArchive:pdf.includes('(experiment.json)'),length:pdf.length};
  })()`);
  ok(downloaded?.name.endsWith('.pdf')&&downloaded.type==='application/pdf'&&downloaded.signature,'导出按钮在当前页直接发起 PDF 下载');
  ok(downloaded?.hasArchive&&downloaded.length>1000,'PDF 包含完整实验 JSON 附件');

  const ms=await ev(`(()=>{const t=performance.now();for(let i=0;i<12;i++){position=[0+i,0];render();}return (performance.now()-t)/12;})()`);
  ok(ms<30,'浏览器渲染平均 '+ms.toFixed(2)+' ms（阈值30 ms）');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(150);
  const mobile=await ev(`(()=>({viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,connection:document.querySelector('.visibleConnection').getBoundingClientRect().width,workspace:document.querySelector('.eventWorkspace')?.getBoundingClientRect().width||0}))()`);
  ok(mobile.document<=mobile.viewport+1,'390px 窄屏没有横向溢出（文档 '+mobile.document+' / 视口 '+mobile.viewport+' px）');
  ok(mobile.connection>0&&mobile.connection<=mobile.viewport,'窄屏模型连接区保持在视口内');
  ok(errors.length===0,'无浏览器脚本错误'+(errors.length?'：'+errors.join(' | '):''));
}catch(e){
  fail++;failures.push('浏览器检查异常：'+e.message);console.error('  FAIL 浏览器检查异常：'+e.message);
}finally{
  ws.close();child.kill();
  await sleep(300);
  try{rmSync(profile,{recursive:true,force:true});}catch{}
}
console.log('\n通过 '+pass+' 项，失败 '+fail+' 项');
if(fail){for(const f of failures)console.log(' - '+f);process.exitCode=1;}
else console.log('浏览器检查全部通过。');
