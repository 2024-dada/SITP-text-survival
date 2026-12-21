'use strict';
/* 只维护当前页面的候选方法与计算记录。模型接口、预算、密钥清理由主控制器提供。 */
function mountVerification({ask, discuss, clean, saveFile, describe}) {

  const engine=window.LabVerification;
  const el = key => document.getElementById('verify-'+key);
  const text = (key,v) => { el(key).textContent=v; };
  const notice = v => text('notice',v);
  const brief = () => ({idea:el('idea').value.trim(),goal:el('goal').value.trim()});
  const result = el('result');
  let plan, origin, proposal, output, revision=0, busy=false;
  function node(parent,tag,label) {
    const n=document.createElement(tag);
    if (label!==undefined) n.textContent=label;
    parent.append(n);
    return n;
  }
  function edit(parent,label,value,update) {
    const wrap=node(parent,'label',label);
    const input=node(wrap,'input');
    input.value=value??'';
    input.placeholder='待测';
    input.oninput=()=>{
      update(input.value);
      output=null;
      result.textContent='内容已改变，请重新计算。';
    };
    return input;
  }
  function invalidate() {
    revision++;
    proposal=null;
    el('proposal').hidden=true;
    notice('');
  }
  for (const id of ['idea','goal']) el(id).oninput=invalidate;
  el('recipe').onclick=()=>{
    const info=describe();
    if (!info) return notice('请先填写配方，或直接描述手边材料。');
    el('idea').value = [el('idea').value,info].filter(Boolean).join('\n');
    invalidate();
  };
  el('discuss').onclick=()=>discuss(brief(),plan,output);
  el('design').onclick=async()=>{
    if (busy) return;
    const request=brief();
    if (!request.idea || !request.goal) return notice('请写下搭法和想验证的问题。材料可以只用日常语言描述。');
    invalidate();
    const current=revision;
    busy=el('design').disabled=true;
    notice('审查员正在拟定测量方法与计算关系…');
    try {
      const reply=await ask(request);
      if (current!==revision) return notice('描述已改变，未采用上次请求的建议。');
      let p;
      try { p=JSON.parse(reply.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')); }
      catch { throw Error('回复无法解析，未更改当前方案。请重试或改用自由讨论。'); }
      if (typeof p?.method!=='string' || !p.method.trim() || typeof p.limits!=='string' || !p.limits.trim()) throw Error('缺少测量方法或适用限制，请补充条件后重试。');
      el('proposal').hidden=false;
      el('accept').hidden=true;
      text('summary',p.method+'\n限制：'+p.limits);
      if (!p.steps && !p.inputs) return notice('目前只能设计测量方法，不能给出数值预测。');
      engine.check(p);
      text('summary',p.metric+'（'+p.unit+'） · '+p.groups.join(' / ')+'\n'+p.method+'\n限制：'+p.limits+'\n需核实：'+p.inputs.map(x=>x.label).join('、'));
      proposal={plan:p,request};
      el('accept').hidden=false;
      notice('单位与计算步骤已检查。物理假设及参数仍需研究者审核。');
    } catch(e) {
      if (current===revision) notice('未生成可计算方案：'+clean(e.message));
    } finally { busy=el('design').disabled=false; }
  };
  el('reject').onclick=invalidate;
  el('accept').onclick=()=>{if(proposal) use(proposal.plan,{type:'审查员建议，未经实测',...proposal.request});};
  el('moisture').onclick=()=>use(engine.moisture(),{type:'教学假设 · 未经实测',idea:'编织垫与枝条架叶',goal:'比较地面防潮效果'});
  function use(next,meta) {
    if (plan && !confirm('替换本页验证方案、参数与观察记录？如需保留，请先导出。')) return;
    engine.check(next);
    invalidate();
    plan=next;
    origin=meta;
    el('work').hidden=false;
    text('origin',meta.type+' ｜ '+meta.idea+' ｜ '+meta.goal);
    text('metric',plan.metric+'（'+plan.unit+'） · '+(plan.better==='lower'?'越低越好':'越高越好'));
    text('method','测量方法：'+plan.method);
    text('limits','适用限制：'+plan.limits);
    el('notes').value='';
    const labels=new Map([['one','1']]);
    for (const p of plan.inputs) labels.set(p.id,p.label+' ('+p.unit+')');
    el('equations').replaceChildren();
    for (const [id,label,op,x,y] of plan.steps) {
      labels.set(id,label);
      node(el('equations'),'li',label+' = '+labels.get(x)+' '+engine.ops[op]+' '+labels.get(y));
    }
    render();
    el('work').scrollIntoView({block:'start'});
  }
  function render() {
    output=null;
    result.textContent='请核对各组条件后计算。';
    const shared=el('shared'), cases=el('cases'), sources=el('sources');
    for (const container of [shared,cases,sources]) container.replaceChildren();
    const parameter=(parent,p,i)=>edit(parent,p.label+'（'+p.unit+'）',p.values[i],v=>{p.values[i]=v;});
    for (const p of plan.inputs) {
      if (p.values.length===1) parameter(shared,p,0);
      edit(sources,p.label+' · 依据或测量方法',p.source,v=>{p.source=v;});
    }
    plan.groups.forEach((group,i)=>{
      const card=node(cases,'section');
      node(card,'h4',i===0?'对照组':'搭法 '+i);
      edit(card,'材料、结构与放置方式',group,v=>{plan.groups[i]=v;});
      for (const p of plan.inputs) if (p.values.length>1) parameter(card,p,i);
      if (i && plan.groups.length>2) {
        const remove=node(card,'button','移除这组');
        remove.type='button';
        remove.onclick=()=>{
          plan.groups.splice(i,1);
          for (const p of plan.inputs) if (p.values.length>1) p.values.splice(i,1);
          render();
        };
      }
    });
    el('add').disabled=plan.groups.length>=12;
  }
  el('add').onclick=()=>{
    plan.groups.push('');
    for (const p of plan.inputs) if (p.values.length>1) p.values.push(null);
    render();
    el('cases').lastChild.querySelector('input').focus();
  };
  el('run').onclick=()=>{
    output=null;
    result.replaceChildren();
    try {
      if (plan.groups.some(x=>!x.trim())) throw Error('请补充每组的搭法名称。');
      output=engine.evaluate(plan);
      node(result,'h4','条件预测 · '+plan.metric+'（'+plan.unit+'）');
      for (const [i,g] of output.entries()) {
        const row=node(result,'div');
        node(row,'span',g.name);
        node(row,'strong',[...new Set(g.result)].join(' ～ ')+' '+plan.unit);
        node(row,'span',i===0?'对照组':g.comparison);
      }
      const overlap=output.slice(1).some((g,i)=>output.slice(i+2).some(h=>h.result[0]<=g.result[1] && g.result[0]<=h.result[1]));
      node(result,'p',(overlap?'部分搭法范围重叠，不能据此确定优劣。':'')+'范围按输入上下限保守估计，不是实测值或统计置信区间。比较只对当前假设成立。');
    } catch(e) { result.textContent='无法计算：'+e.message; }
  };
  el('export').onclick=()=>{
    const report=clean({version:'physical-comparison-1',origin,plan,prediction:output,
      status:output?'假设下的条件预测，未验证真实效果':'尚无有效计算结果',observations:el('notes').value,
      convention:'第一组为对照；输入单位按标注，运算换算为 SI；~ 表示上下限；one 为 1。',operators:engine.ops});
    saveFile('Olorua_功能验证.json',JSON.stringify(report,null,2),'application/json');
  };
  // 现场原始读数和假设预测相互独立，不能用演示值补齐读数。
  const field=id=>document.getElementById('field-'+id);
  const observations=[];
  function addObservation() {
    const group={name:'',before:'',after:'',note:''};
    observations.push(group);
    field('add').disabled=observations.length>=12;
    const card=node(field('groups'),'section');
    node(card,'h4',observations.length===1?'对照组':'观察组 '+(observations.length-1));
    for (const [property,label] of [['name','怎么放、用了什么'],['before','开始读数（可空）'],['after','结束读数（可空）'],['note','看到什么（可只写现象）']]) {
      const input=node(node(card,'label',label),'input');
      input.oninput=()=>{ group[property]=input.value.trim(); };
    }
    node(card,'output','未填读数').setAttribute('aria-live','polite');
  }
  function updateObservations() {
    const unit=field('unit').value.trim();
    observations.forEach((group,i)=>{
      const output=field('groups').children[i].querySelector('output');
      group.change=null;
      if (!group.before && !group.after) output.textContent='仅保留现象';
      else if (!unit || !group.before || !group.after) output.textContent='需统一单位及前后读数';
      else {
        const diff=Number(group.after)-Number(group.before);
        if (![group.before,group.after].every(s=>/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) || !Number.isFinite(diff)) {
          output.textContent='读数无效，变化量未计算';
        } else {
          group.change=Number(diff.toPrecision(12));
          output.textContent='变化量 '+(diff>0?'＋':'')+group.change+' '+unit;
        }
      }
    });
  }
  addObservation();
  addObservation();
  el('field').oninput=updateObservations;
  field('add').onclick=addObservation;
  field('export').onclick=()=>{
    updateObservations();
    const rows=observations.filter(g=>g.name||g.before||g.after||g.note);
    if (!rows.length) {field('status').textContent='请先填写观察内容。';return;}
    const record=clean({type:'研究者填写的观察，未审核',metric:field('metric').value,
      unit:field('unit').value,context:field('context').value,groups:observations,
      rule:'变化量 = 结束读数 − 开始读数，null 表示未计算。第 1 组为对照。'});
    saveFile('Olorua_现场观察.json',JSON.stringify(record,null,2),'application/json');
    field('status').textContent='已生成独立记录，未计算的变化量留空。';
  };
}
