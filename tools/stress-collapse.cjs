/* 高强度压力测试：直接驱动身体模型，跑到第一次力竭停下、倒下、睡着或死亡就停。
   用法：node tools/stress-collapse.cjs [场景] [MET] [气温℃]
   场景：all（默认，全部跑一遍）| fatigue | max | heavy | nosleep | heat | custom
   例：node tools/stress-collapse.cjs max
       node tools/stress-collapse.cjs custom 9 34
   只读模型，不改任何规则数值。 */
'use strict';
const ctx = require('./sim-load.cjs')();
const B = ctx.SimBody;
const [which = 'all', metArg, tempArg] = process.argv.slice(2);
const S = {
  max:     { name: '极限冲刺：MET 12，25℃ 阴天，不停', met: 12, env: { temperature: 25, rain: 0, daylight: false, sheltered: true } },
  fatigue: { name: '最快累垮：MET 8.5，22℃ 阴凉处，一直干', met: 8.5, env: { temperature: 22, rain: 0, daylight: false, sheltered: true } },
  heavy:   { name: '重体力劳动：MET 7，28℃ 白天，不睡', met: 7, env: { temperature: 28, rain: 0, daylight: true, sheltered: false } },
  nosleep: { name: '不睡觉：MET 2 轻活动，24℃ 一直醒着', met: 2, env: { temperature: 24, rain: 0, daylight: true, sheltered: true } },
  heat:    { name: '烈日暴晒干重活：MET 8，36℃ 白天无遮挡', met: 8, env: { temperature: 36, rain: 0, daylight: true, sheltered: false } },
  custom:  { name: `自定义：MET ${metArg || 8}，${tempArg || 30}℃ 白天无遮挡`, met: +(metArg || 8), env: { temperature: +(tempArg || 30), rain: 0, daylight: true, sheltered: false } },
};
const run = k => {
  const s = S[k], b = B.create(), dt = 0.25, maxH = 24 * 10;
  let h = 0;
  for (; h < maxH && b.alive && !b.collapse; h += dt) B.step(b, dt, s.env, { met: s.met, mode: 'active' }, h);
  const end = !b.alive ? `死亡：${b.death_cause}` : b.collapse ? `${b.collapse.some(c => c.rule_id === 'heat_collapse') ? '倒下' : b.collapse.some(c => c.rule_id === 'sleep_collapse') ? '睡着' : '力竭停下'}：${b.collapse.map(c => c.reason.replace(/；当时数值.*/, '')).join('、')}` : '10 天内没倒下';
  console.log(`\n【${k}】${s.name}\n  ${end}，用时 ${h.toFixed(2)} 小时（${(h * 60).toFixed(0)} 分钟）`);
  const r = p => { try { const v = B.read(b, p); return typeof v === 'number' ? +v.toFixed(3) : v; } catch { return '—'; } };
  console.log(`  疲劳 ${r('musculoskeletal.fatigue_index')}  握力 ${r('musculoskeletal.grip_strength_kg')} kg  寒战能力 ${r('musculoskeletal.shivering_capacity_w')} W  困意 ${r('musculoskeletal.sleep_pressure')}  核心体温 ${r('thermoregulation.core_temp_c')}℃  氧债 ${r('hematology_oxygen.o2_debt_ml')} mL  乳酸 ${r('metabolic.blood_lactate_mmol_l')}`);
};
(which === 'all' ? ['fatigue', 'max', 'heavy', 'heat', 'nosleep'] : [which]).forEach(k => { if (!S[k]) { console.log('没有这个场景：' + k); process.exit(1); } run(k); });
