/* 只处理可检查的物理量及其区间，不执行模型返回的代码或按物品名选效果。 */
(function (G) {
  'use strict';
  // 质量 kg、长度 m、时间 s、温差 K。第一列为换算到 SI 的倍数。
  const units = {
    ratio:[1,0,0,0,0], '%':[.01,0,0,0,0], g:[.001,1,0,0,0], kg:[1,1,0,0,0],
    m:[1,0,1,0,0], cm:[.01,0,1,0,0], mm:[.001,0,1,0,0], 'm²':[1,0,2,0,0],
    'cm²':[.0001,0,2,0,0], L:[.001,0,3,0,0], mL:[.000001,0,3,0,0], 'm³':[1,0,3,0,0],
    s:[1,0,0,1,0], min:[60,0,0,1,0], h:[3600,0,0,1,0], K:[1,0,0,0,1],
    'g/m²':[.001,1,-2,0,0], 'g/(m²·h)':[.001/3600,1,-2,-1,0],
    'g/h':[.001/3600,1,0,-1,0], 'L/h':[.001/3600,0,3,-1,0], 'm/s':[1,0,1,-1,0],
    'm/s²':[1,0,1,-2,0], N:[1,1,1,-2,0], Pa:[1,1,-1,-2,0], J:[1,1,2,-2,0],
    W:[1,1,2,-3,0], 'W/(m²·K)':[1,1,0,-3,-1], 'J/(kg·K)':[1,0,2,-2,-1]
  };
  const ops = {add:'＋', sub:'−', mul:'×', div:'÷', min:'取较小值', max:'取较大值', remain:'扣减后最低为 0'};
  const fail = msg => { throw Error(msg); };
  function range(raw, unit, label) {
    if (raw == null || String(raw).trim() === '') fail(label+' 待测，请补充数值或范围');
    const parts = String(raw).trim().split(/[~～]/).map(s=>s.trim());
    if (parts.length>2 || parts.some(s=>!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s))) fail(label+' 请用数字或下限~上限');
    const lo = Number(parts[0]), hi = Number(parts.at(-1));
    if (lo<0 || lo>hi || !Number.isFinite(hi) || (unit==='%' && hi>100)) fail(label+' 范围无效，输入非负数，百分比不超过 100');
    return [lo,hi].map(v=>v*units[unit][0]);
  }
  function calc(op,[a,b],[c,d]) {
    if (op==='add') return [a+c,b+d];
    if (op==='sub') return [a-d,b-c];
    if (op==='remain') return [Math.max(0,a-d),Math.max(0,b-c)];
    if (op==='min' || op==='max') return [Math[op](a,c),Math[op](b,d)];
    if (op==='div' && c<=0 && d>=0) fail('分母范围包含 0，不能计算');
    const vals = op==='mul' ? [a*c,a*d,b*c,b*d] : [a/c,a/d,b/c,b/d];
    return [Math.min(...vals), Math.max(...vals)];
  }
  function check(plan) {
    const string = (v,n=1600) => typeof v==='string' && v.trim() && v.length<=n;
    const list = (v,min,max) => Array.isArray(v) && v.length>=min && v.length<=max;
    if (!plan || !string(plan.metric,100) || !string(plan.method) || !string(plan.limits) ||
        !['lower','higher'].includes(plan.better) || typeof plan.unit!=='string' || !Object.hasOwn(units,plan.unit) ||
        !list(plan.groups,2,12) || plan.groups.some(v=>!string(v,400)) ||
        !list(plan.inputs,1,32) || !list(plan.steps,1,64)) fail('方案需包含指标、单位、测量方法、限制、对照与设计组、参数和计算步骤');
    const dims = new Map([['one',[0,0,0,0]]]), depends = new Map();
    const validId = id => typeof id==='string' && /^[a-z][a-z0-9_]{0,31}$/.test(id) && !dims.has(id);
    for (const p of plan.inputs) {
      if (!p || !validId(p.id) || !string(p.label,100) || typeof p.unit!=='string' || !Object.hasOwn(units,p.unit) ||
          !Array.isArray(p.values) || ![1,plan.groups.length].includes(p.values.length) ||
          p.values.some(v=>v!==null && !Number.isFinite(v) && (typeof v!=='string' || v.length>80)) ||
          !string(p.source,500)) fail('参数需有唯一编号、名称、支持的单位、依据及一项共用值或每组各一项');
      dims.set(p.id,units[p.unit].slice(1));
    }
    for (const step of plan.steps) {
      if (!list(step,5,5)) fail('每个计算步骤需有五项');
      const [id,label,op,x,y] = step;
      if (!validId(id) || !string(label,100) || typeof op!=='string' || !Object.hasOwn(ops,op) ||
          !dims.has(x) || !dims.has(y)) fail('计算步骤含重复编号、未知运算或未定义的参数');
      const a=dims.get(x), b=dims.get(y);
      if (op==='mul' || op==='div') dims.set(id,a.map((v,i)=>v+(op==='mul'?1:-1)*b[i]));
      else {
        if (String(a)!==String(b)) fail(label+' 的两个物理量单位不相容');
        dims.set(id,a);
      }
      depends.set(id,[x,y]);
    }
    const last=plan.steps.at(-1)[0], used=new Set([last]);
    for (const id of used) for (const x of depends.get(id)||[]) used.add(x);
    if (plan.inputs.some(p=>!used.has(p.id)) || plan.steps.some(s=>!used.has(s[0])) ||
        !plan.inputs.some(p=>p.values.length>1)) fail('所有参数和步骤须参与结果计算，且至少有一个分组参数');
    if (String(dims.get(last))!==String(units[plan.unit].slice(1))) fail('计算结果与目标单位不相容');
    return plan;
  }
  function evaluate(plan) {
    check(plan);
    const groups=plan.groups.map((name,i)=>{
      const values=new Map([['one',[1,1]]]);
      for (const p of plan.inputs) values.set(p.id,range(p.values[p.values.length===1?0:i],p.unit,p.label+'（'+(p.values.length===1?'共用':name)+'）'));
      for (const [id,label,op,x,y] of plan.steps) {
        const result=calc(op,values.get(x),values.get(y));
        if (!result.every(Number.isFinite)) fail(label+' 超出数值范围');
        values.set(id,result);
      }
      const result=values.get(plan.steps.at(-1)[0]).map(v=>Number((v/units[plan.unit][0]).toPrecision(12)));
      if (!result.every(Number.isFinite)) fail('结果超出数值范围');
      return {name,result};
    });
    const [baseLo,baseHi]=groups[0].result;
    for (const g of groups.slice(1)) {
      const [lo,hi]=g.result;
      const sign=hi<baseLo?-1:lo>baseHi?1:0;
      g.comparison=sign===0 ? (lo===hi && lo===baseLo && hi===baseHi?'与对照相同':'范围重叠，无法区分') :
        ((sign<0)===(plan.better==='lower')?'优于对照':'弱于对照');
    }
    return groups;
  }
  function moisture() {
    const input=(id,label,unit,values)=>({id,label,unit,values,source:'教学假设，待测'});
    return {
      metric:'被保护物新增水量',unit:'g',better:'lower',
      groups:['直接放在湿地上','干编织垫平铺在地面','几根枝条架空，上覆一张大芭蕉叶'],
      method:'同一湿地、相同面积、载荷及时间，分别放置相同干燥吸水片。称量前后质量差，交换位置并重复。另测裸地供水量、接触面积、漏边比例和材料剩余吸水量。与预测分开记录。',
      limits:'仅估计地面接触供水。漏边直接受水，其余面积先由垫层吸收，饱和后多余水全部到达上层。未模拟降雨、蒸发、侧向毛细爬升、塌陷或吸水片饱和。各参数为虚构教学范围，不能据此断言哪种真实材料更好。',
      inputs:[input('area','物品覆盖面积','m²',[0.25]),input('time','接触时间','h',[2]),
        input('flux','湿地单位面积供水速率','g/(m²·h)',[40]),
        input('edge','直接碰地的漏边面积占比','%',[100,10,5]),
        input('contact','其余区域与湿地有效接触比例','%',[0,'80~100','10~30']),
        input('storage','每平方米垫层剩余吸水量','g/m²',[0,'30~50',0]),
        input('release','原有湿材料向上释放的水量','g',[0,0,0])],
      steps:[
        ['dose','单位面积供水','mul','flux','time'],
        ['direct','漏边供水','mul','dose','edge'],
        ['covered','被垫层保护的比例','sub','one','edge'],
        ['incoming','垫层接触供水','mul','dose','contact'],
        ['excess','扣除垫层吸水','remain','incoming','storage'],
        ['through','透过垫层的水','mul','covered','excess'],
        ['perarea','单位面积到水量','add','direct','through'],
        ['ground','来自地面的水量','mul','perarea','area'],
        ['total','总增水量','add','ground','release']]
    };
  }
  const api={evaluate,check,moisture,units:Object.keys(units),ops};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  else G.LabVerification=api;
})(globalThis);
