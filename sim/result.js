/* 统一结果记录 result-record v1（2026-12-21，按组长审查意见：主站交互反馈太粗，先定统一的“结果记录”）。
   主站每个动作（固定动作与自由行动/效果基）结算后都写一条同构的结构化记录，角色看到的文字由这条记录生成：
     outcome   结果：success 成功 / partial 部分成功 / failure 失败 / interrupted 中断
     reason    失败或中断的原因：{ code 大类, key 细分, label, sub, text 给角色看的说明, detail 研究者看的补充 }
     checks    判定过程中检查过的前置条件（未开工的失败至少留一条不通过的检查）
     rate      成功率逐项怎么算：base 基础值、factors 各项乘数（工具/天气/身体行动能力等）、final 最终值、roll 掷骰值、pass 是否通过、seed_key 随机键
     variance  按种子上下浮动的项（耗时/产量/水量等，±比例）
     ledger    消耗与产出的账：consume 实际扣掉、produce 实际得到、waste 扣掉但没产出（如生火失败用掉的引火纤维）
     state     状态变化：设施、火堆燃料、水源、随身水量、湿润度、柴干湿、待办等（before/after/delta）
     steps     效果基链的每一步（各自带 outcome/reason/rate/variance/ledger/state/events）
     returned  中断时退回的预占资源（采集物、水、建造资格）
     policy    失败/部分成功/中断时材料怎么算的统一口径（见 POLICIES）
     text      角色实际看到的那句话（由 render() 从上面这些字段拼出，不单独手写）
   所有概率计算只记录不改变结算：rate 里的 final 与结算用的是同一个数，roll 是结算当时那次随机数。 */
(function (G) {
  'use strict';
  const V = 1;

  /* 失败原因大类（研究者统计与界面筛选用）。 */
  const CATS = {
    material: '缺材料',
    tool: '缺工具',
    condition: '条件不符',
    resource: '资源不足',
    limit: '规则上限',
    luck: '运气失手',
    stamina: '体力不支',
    blocked: '地形阻挡',
    invalid: '动作无效',
    not_feasible: '裁判判不可行',
    interrupted: '中途打断',
    other: '其他'
  };
  /* 条件不符等的细分标签（真正给角色看的说明在 reason.text，这里只做短标签）。 */
  const SUBS = {
    night: '天黑了', daylight: '天黑了', rain: '下雨', dry: '下雨', sun: '不是白天晴天', shore: '不在海边', woods: '不在树林',
    camp: '地点不平缓', terrain: '地形不合适', fire: '身边没有火', hearth: '身边没有火塘', rack: '身边没有架子', no_rain: '没下雨',
    dawn: '不是清晨', tide: '潮水太高', wet_wood: '柴是湿的', container: '没有容器', full: '容器已满', no_trap: '附近没有笼子或套子',
    no_goat: '附近没有被卡住的山羊', site: '附近没有合适的资源点', water_unverified: '没有确认过的饮用水', cannot_eat: '不能吃',
    already_built: '已经建过', busy: '别人正在做', roll: '掷骰未中', weak: '身体太虚', hard_tool: '缺少硬工具', missing_tool: '缺少工具',
    missing_material: '材料不够', empty_intent: '没有说清想做什么', no_referee: '没有裁判', not_feasible: '裁判认为行不通',
    absent: '附近没有', depleted: '已经采光', not_here: '脚边没有', day_cap: '今天已到上限', hours_max: '一次最多 8 小时',
    once: '一次只能做一次', no_water_source: '附近没有能喝的水', empty: '里面没有水', item: '身上没有这样东西',
    open_coconut: '徒手开椰果', fire_start: '生火失败', collapse: '身体不支倒下', death: '中途死亡', unknown_place: '不记得这个地方',
    not_visible: '看不到这个人', already_there: '已经在身边了', too_far: '离得太远', blocked_sea: '前面是海', blocked_time: '走太久停下',
    direction: '方向无法理解', target: '不是能采/能吃的东西', water_source: '附近没有能喝的水', water_place: '不在水边', no_collector: '还没有集雨器',
    say_empty: '没有说出内容', weather: '天气或时机不对', no_fire: '没有火'
  };

  /* 材料/产出在失败、部分成功、中断时怎么算的统一口径。 */
  const POLICIES = {
    none: '顺利完成：按账扣除材料、产出物品、更新状态。',
    precheck: '前置条件不满足（未开工）：不扣材料、不产出、不改变设施或工具状态。',
    luck: '掷骰失手：失败的这一步不扣材料、不产出，只计耗时；已经做成的步骤照常记账。',
    luck_starter: '掷骰失手（生火失败）：引火纤维已经用掉（算废料），枯木没烧、不扣；不产出淡水，耗时照计。',
    partial: '部分成功：做成的步骤照常扣料、产出；失败的步骤按失手规则（不扣料、不产出，只计耗时）；余下的步骤记进“没做完的事”。',
    partial_limit: '到达一次 8 小时上限：做成的步骤照常记账；余下的步骤记进“没做完的事”。',
    partial_other: '部分完成：只做到能做的部分（例如走到水边或时限前停下），按实际完成的部分记账，未做的部分不扣材料、不产出。',
    interrupted: '中途被打断：开始时预占的采集物、水、建造资格原样退回；本步不扣材料、不产出。'
  };

  const r2 = v => Math.round(Number(v) * 100) / 100;
  const r4 = v => Math.round(Number(v) * 10000) / 10000;
  const n2 = v => +Number(v).toFixed(2);
  const n4 = v => +Number(v).toFixed(4);

  function reason(code, key, text, detail) {
    const c = CATS[code] ? code : 'other';
    return { code: c, key: key || null, label: CATS[c], sub: key ? (SUBS[key] || key) : '', text: String(text == null ? '' : text), detail: String(detail || '') };
  }

  function mk(verb, opts = {}) {
    return {
      v: V, kind: opts.kind || 'engine', verb: String(verb || ''),
      outcome: opts.outcome || 'success', ok: true,
      reason: null, checks: [], rate: null, variance: [],
      events: [], steps: [],
      ledger: { consume: [], produce: [], waste: [] },
      state: [], returned: [],
      policy: opts.policy || '', policy_text: '',
      hours: opts.hours, met: opts.met, mode: opts.mode || 'active',
      text: ''
    };
  }

  /* 未开工的失败记录（前置条件不满足）。cat 可以是 { code, key, detail } 或大类字符串。 */
  function failure(verb, cat, text, opts = {}) {
    const rec = mk(verb, { ...opts, outcome: 'failure' });
    const c = typeof cat === 'string' ? { code: cat } : (cat || {});
    rec.reason = reason(c.code || 'other', c.key, text != null ? text : (c.text || ''), c.detail);
    rec.ok = false;
    rec.policy = opts.policy || ((rec.reason.code === 'luck' || rec.reason.code === 'stamina') ? 'luck' : 'precheck');
    finalize(rec);
    return rec;
  }

  /* 成功率逐项计算：base × factors（可在第 after 个因子后应用上限 caps）→ final。
     exact 是结算代码实际使用的那个概率值（避免显示四舍五入影响通过判断）；roll 是结算时的随机数。 */
  function rate(o) {
    const base = Number(o.base) || 0;
    const factors = (o.factors || []).map(f => ({ key: f.key, label: f.label, value: f.value == null ? 1 : Number(f.value), note: f.note || '' }));
    const caps = (o.caps || []).map(c => ({ key: c.key, label: c.label, value: Number(c.value), after: c.after == null ? factors.length : c.after, note: c.note || '' }));
    let v = base;
    for (let i = 0; i < factors.length; i++) {
      v *= factors[i].value;
      for (const c of caps) if (c.after === i + 1 && v > c.value) v = c.value;
    }
    if (!factors.length) for (const c of caps) if (c.after === 0 && v > c.value) v = c.value;
    const final = o.exact != null ? Number(o.exact) : v;
    const roll = o.roll == null ? null : Number(o.roll);
    return {
      kind: o.kind || 'success', base, base_label: o.base_label || '基础成功率',
      factors, caps, final: n4(final), final_text: (final * 100).toFixed(1) + '%',
      roll: roll == null ? null : n4(roll), pass: roll == null ? null : roll < final,
      seed_key: o.seed_key || ''
    };
  }

  function vary(key, label, frac, factor, note) {
    return { key, label, frac, factor: n4(factor), note: note || `按种子在 ±${Math.round(frac * 100)}% 内浮动` };
  }

  function consume(target, key, label, qty, unit, note) {
    target.ledger.consume.push({ key, label, qty: n4(qty), unit: unit || '', ...(note ? { note } : {}) });
  }
  function produce(target, key, label, qty, unit, note) {
    target.ledger.produce.push({ key, label, qty: n4(qty), unit: unit || '', ...(note ? { note } : {}) });
  }
  function waste(target, key, label, qty, unit, note) {
    target.ledger.waste.push({ key, label, qty: n4(qty), unit: unit || '', ...(note ? { note } : {}) });
  }
  function state(target, targetKey, targetLabel, key, label, before, after, unit, note, delta) {
    const b = before == null ? null : n4(before), a = after == null ? null : n4(after);
    target.state.push({ target: targetKey, target_label: targetLabel, key, label, before: b, after: a, delta: delta != null ? n4(delta) : (b != null && a != null ? n4(a - b) : null), unit: unit || '', ...(note ? { note } : {}) });
  }
  function ev(target, type, data) { const e = { type, ...(data || {}) }; target.events.push(e); return e; }
  function check(target, ok, code, key, label, detail) {
    target.checks.push({ code: CATS[code] ? code : 'other', key: key || null, label: label || CATS[code] || '', ok: !!ok, detail: detail || '' });
    return ok;
  }

  /* ---------- 把结构化记录翻成角色看到的文字 ---------- */
  function fmtItem(it) { return `${it.label}${n2(it.qty)}${it.unit || ''}`; }
  function renderEvent(e) {
    switch (e.type) {
      case 'text': return e.text || '';
      case 'move': {
        let s = `走了约${Math.round(e.d / 5) * 5}米，用时${e.minutes}分钟`;
        if (e.stopped) s += '；' + e.stopped;
        if (e.fell) s += '；途中滑倒摔伤';
        if (e.tail) s += '；' + e.tail;
        return s;
      }
      case 'forage': {
        if (e.young != null) return `采到椰果${Math.round(e.qty)}个（${[e.young ? `嫩椰${e.young}个` : '', e.old ? `老椰${e.old}个` : ''].filter(Boolean).join('、')}）`;
        return `采到${e.label}${n2(e.qty)}${e.unit}${e.note || ''}`;
      }
      case 'gather': {
        let s = `采到${e.label}${n2(e.qty)}${e.unit}${e.note || ''}`;
        if (e.young != null) s += `（嫩椰${e.young}个、老椰${e.old}个）`;
        return s;
      }
      case 'drink': return `从${e.source}喝了约${Number(e.L).toFixed(2)}升水${e.note || ''}`;
      case 'eat_coconut': return `${e.pick ? '从脚边捡起椰果，' : ''}开了${[e.young ? `嫩椰${e.young}个` : '', e.old ? `老椰${e.old}个` : ''].filter(Boolean).join('、')}，喝到约${Number(e.water).toFixed(2)}升椰子水，吃了椰肉`;
      case 'eat_item': return `${e.pick ? '先在附近采集，' : ''}吃了${e.qty}${e.unit}${e.name}${e.water > 0 ? `，补充了约${Number(e.water).toFixed(2)}升水分` : '（生食）'}`;
      case 'eat_craft': return `吃了${n2(e.used)}${e.unit}${e.name}`;
      case 'collector': return '用枯木和纤维搭好了一个简易集雨器，完工后才开始接雨';
      case 'distill': return `在海边生火烧石块煮海水，用纤维团收水汽拧出约${Number(e.L).toFixed(2)}升淡水，当场喝了`;
      case 'rest': return `${e.sleep ? '睡' : '休息'}了${e.hours}小时`;
      case 'say': return `说：“${e.text}”`;
      case 'give': return `把${e.amt}${e.unit}${e.name}递给了${e.to}`;
      case 'produce': return `得到${(e.items || []).map(fmtItem).join('、')}${e.water ? `，顺手喝了约${Number(e.water).toFixed(2)}升椰子水` : ''}`;
      case 'build': return e.fuel != null ? `生起${e.struct}（烧着${n2(e.fuel)}kg柴，约能烧${e.burnH}小时）` : `在原地搭好了${e.struct}`;
      case 'fuel': return e.names && e.names.length ? `把${e.names.join('、')}丢进火里当柴（约${n2(e.wood)}kg）` : `往火里添了${n2(e.wood)}kg柴`;
      case 'dry_wood': return e.wetBefore > 0.2 ? '把柴弄干了些' : '柴本来就是干的';
      case 'collect_traps': return e.hold ? '从笼子、套子里取出了东西' : '笼子、套子里还是空的';
      case 'fill': return `装了约${Number(e.L).toFixed(2)}升水带在身上`;
      case 'drink_carried': return `喝了随身带的水约${Number(e.L).toFixed(2)}升`;
      case 'drink_catch': return `喝了${e.name}里的雨水约${Number(e.L).toFixed(2)}升`;
      case 'dry_clothes': return '在火边把衣服烤干了些';
      case 'soak': return '下海泡了一会儿，全身湿透，凉快了';
      case 'hunt': return e.trapped ? `宰了那只被卡住的山羊，剥皮分割，得到${e.out}` : `猎到一只${e.animal}，得到${e.out}`;
      case 'water': return `喝到约${Number(e.L).toFixed(2)}升淡水`;
      case 'scout': return `看清了周围${e.radius}米内的地方`;
      case 'improv_success': return e.text || '';
      case 'fire': return `生起一堆火（烧着${n2(e.wood)}kg柴，大约能烧${e.burnH}小时）`;
      case 'trap': return `把${e.name}放进了礁岸，等${e.label}进去`;
      case 'makes': return `得到${e.name}${e.count > 1 ? e.count + '个' : ''}`;
      case 'transform': return `把${n2(e.amt)}${e.unit}${e.from}${e.by === 'fire' ? '烤成了' : '晒成了'}${e.to}`;
      case 'collect_legacy': return e.empty ? `${e.trapName}里还是空的` : e.animal ? `从${e.trapName}里取出${e.name}${e.qty}只` : `从${e.trapName}里取出${e.label}${e.qty}`;
      case 'pickup': return `先在脚边捡起${(e.items || []).map(fmtItem).join('、')}`;
      case 'hurt': return '不过弄伤了手';
      case 'legacy_water': return `喝到约${Number(e.L).toFixed(2)}升淡水`;
      case 'legacy_harvest': return `采到${e.label}${n2(e.qty)}${e.unit}`;
      case 'skip': return `已经有${(e.names || []).join('、')}，不用再做`;
      case 'eat_meal': return e.text || '';
      default: return e.text || '';
    }
  }
  function renderEvents(events, sep) { return (events || []).map(renderEvent).filter(Boolean).join(sep || '，'); }

  function render(rec) {
    if (rec.outcome === 'failure') return `${rec.verb}失败：${rec.reason ? rec.reason.text : '没有做成'}`;
    if (rec.outcome === 'interrupted') {
      const r = rec.reason || {};
      if (r.key === 'collapse') return `${rec.verb}到一半倒下了：${r.detail || r.text || ''}`;
      if (r.key === 'death') return `${rec.verb}到一半，人死了${r.detail ? '（' + r.detail + '）' : ''}`;
      if (r.key === 'forced') return `${rec.verb}失败：${r.text || ''}`;
      return `${rec.verb}被打断：${r.text || ''}`;
    }
    if (rec.kind === 'bases') {
      const parts = [];
      for (const st of rec.steps || []) {
        if (st.skipped) parts.push(renderEvents(st.events || [], '，'));
        else parts.push(`${st.name}：${renderEvents(st.events || [], '，')}`);
      }
      if (rec.stopText) parts.push(`接下来${rec.stopText}，停了下来`);
      if (rec.hurt > 0) parts.push('不过弄伤了手');
      if (rec.todo && rec.todo.length) parts.push(`还有${rec.todo.map(x => x.name || x.id).join('、')}没做完（想继续就说“接着做”）`);
      return parts.filter(Boolean).join('；');
    }
    return renderEvents(rec.events, '，');
  }

  function finalize(rec) {
    if (rec.kind === 'bases' && rec.outcome !== 'interrupted') {
      const L = { consume: [], produce: [], waste: [] }, S = [];
      for (const st of rec.steps || []) {
        if (!st.ledger) continue;
        for (const k of ['consume', 'produce', 'waste']) for (const e of st.ledger[k] || []) L[k].push({ ...e, step: st.id, step_name: st.name });
        for (const e of st.state || []) S.push({ ...e, step: st.id, step_name: st.name });
      }
      rec.ledger = L; rec.state = S.concat(rec.state || []);
    }
    rec.ok = rec.outcome === 'success' || rec.outcome === 'partial';
    if (!rec.policy) rec.policy = rec.outcome === 'success' ? 'none' : rec.outcome === 'failure' ? ((rec.reason && (rec.reason.code === 'luck' || rec.reason.code === 'stamina')) ? 'luck' : 'precheck') : rec.outcome === 'interrupted' ? 'interrupted' : 'partial';
    rec.policy_text = POLICIES[rec.policy] || '';
    rec.text = render(rec);
    return rec;
  }

  /* 中断：把已经算好但还没执行完的记录改成 interrupted，并记下退回的预占资源。
     中断时动作没有执行到 apply 阶段：结算时算出的计划消耗/产出/状态都还没发生，移到 planned 里备查；
     实际账本（ledger）只记真正发生的（中断时为空），预占资源原样退回并写进 returned/state。 */
  function interrupt(rec, info = {}) {
    rec.outcome = 'interrupted'; rec.ok = false;
    rec.reason = reason('interrupted', info.key || 'collapse', info.text || '', info.detail || '');
    rec.policy = 'interrupted';
    rec.planned = { consume: rec.ledger.consume.slice(), produce: rec.ledger.produce.slice(), waste: rec.ledger.waste.slice(), state: rec.state.slice() };
    rec.ledger = { consume: [], produce: [], waste: [] };
    rec.state = [];
    rec.returned = (info.returned || []).map(x => ({ ...x }));
    rec.end_hour = info.hour;
    for (const x of rec.returned) rec.state.push({ target: x.kind === 'water' ? 'water' : x.kind === 'build' ? 'build' : 'pool', target_label: x.kind === 'water' ? '水源' : x.kind === 'build' ? '建造资格' : '资源点', key: 'returned', label: '中断退回', before: null, after: null, delta: x.qty != null ? n4(x.qty) : null, unit: x.unit || '', note: x.label || x.key });
    finalize(rec);
    return rec;
  }

  /* 给研究者看的成功率逐项文字。 */
  function formatRate(r) {
    if (!r) return '不掷骰（确定结果）';
    const ps = [`${r.base_label} ${n4(r.base)}`];
    for (const f of r.factors) {
      const v = f.value === 1 ? '×1' : `×${n3(f.value)}`;
      ps.push(`${f.label}${v}${f.note ? '（' + f.note + '）' : ''}`);
    }
    for (const c of r.caps) ps.push(`${c.label} ≤ ${c.value}`);
    let s = `${ps.join(' → ')} = ${r.final_text}`;
    if (r.roll != null) s += `；掷骰 ${n3(r.roll)} → ${r.pass ? '通过' : '未中'}`;
    return s;
  }
  function n3(v) { return +Number(v).toFixed(3); }

  function outcomeLabel(o) { return { success: '成功', partial: '部分成功', failure: '失败', interrupted: '中断' }[o] || o; }
  function reasonLabel(r) { if (!r) return ''; return r.sub && r.sub !== r.label ? `${r.label}·${r.sub}` : r.label; }

  /* 研究者面板用的一行摘要。 */
  function digest(rec) {
    if (!rec) return '';
    const bits = [`【${outcomeLabel(rec.outcome)}】${rec.verb}`];
    if (rec.reason) bits.push(`原因：${reasonLabel(rec.reason)}${rec.reason.text ? '（' + rec.reason.text + '）' : ''}`);
    if (rec.rate) bits.push('成功率：' + formatRate(rec.rate));
    if (rec.variance && rec.variance.length) bits.push('浮动：' + rec.variance.map(v => `${v.label}×${n3(v.factor)}`).join('、'));
    const L = rec.ledger || {};
    if (L.consume && L.consume.length) bits.push('消耗：' + L.consume.map(x => `${x.label}${x.qty}${x.unit}`).join('、'));
    if (L.waste && L.waste.length) bits.push('废料：' + L.waste.map(x => `${x.label}${x.qty}${x.unit}`).join('、'));
    if (L.produce && L.produce.length) bits.push('产出：' + L.produce.map(x => `${x.label}${x.qty}${x.unit}`).join('、'));
    if (rec.state && rec.state.length) bits.push('状态：' + rec.state.map(s => `${s.label}${s.before != null && s.after != null ? ` ${s.before}→${s.after}` : s.delta != null ? ` ${s.delta >= 0 ? '+' : ''}${s.delta}` : ''}${s.unit}`).join('、'));
    if (rec.returned && rec.returned.length) bits.push('退回：' + rec.returned.map(x => `${x.label || x.key}${x.qty != null ? x.qty + (x.unit || '') : ''}`).join('、'));
    if (rec.steps && rec.steps.length > 1) bits.push('步骤：' + rec.steps.map(s => `${s.name}=${outcomeLabel(s.outcome)}${s.reason ? '(' + reasonLabel(s.reason) + ')' : ''}`).join('、'));
    if (rec.failedStep) bits.push(`失败步：${rec.failedStep.name || rec.failedStep.id}${rec.failedStep.rate ? '（' + formatRate(rec.failedStep.rate) + '）' : ''}`);
    if (rec.policy_text) bits.push('口径：' + rec.policy_text);
    return bits.join('\n');
  }

  G.SimResult = { V, CATS, SUBS, POLICIES, reason, mk, failure, rate, vary, consume, produce, waste, state, ev, check, finalize, interrupt, render, renderEvent, formatRate, outcomeLabel, reasonLabel, digest, r2, r4 };
})(globalThis);
