/* 确定性身体模型：饥饿（糖原+储备）、口渴（失水）、疲劳、核心体温、伤情，可致死。
   同样的输入一定得到同样的输出；没有随机数。参数见 sim/rules.js。 */
(function (G) {
  'use strict';
  const R = G.SimRules, B = R.BODY;
  const v = k => B[k].value;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  function create() {
    return {
      alive: true, death_cause: null, death_hour: null,
      glycogen_kcal: v('glycogen_start_kcal'), reserve_kcal: v('reserve_start_kcal'), gut_kcal: 0,
      water_deficit_L: 0, fatigue: 10, core_temp_c: 37.0, wetness: 0, injury: 0,
      totals: { kcal_in: 0, kcal_out: 0, water_in_L: 0, water_out_L: 0, sleep_h: 0, awake_h: 0 },
      extremes: { min_core_c: 37, max_core_c: 37, max_deficit_L: 0, max_fatigue: 10 }
    };
  }

  /* 0–100 的“感觉”指标，供文字描述与导出。 */
  function hunger(b) { return Math.round(100 * (1 - clamp(b.glycogen_kcal / v('glycogen_max_kcal'), 0, 1))); }
  // 口渴 0–100：100 = 严重脱水（失水约体重10%）。再往上到致死线之间都显示 100。
  function thirst(b) { return Math.round(100 * clamp(b.water_deficit_L / v('water_severe_L'), 0, 1)); }

  /* 行动能力系数（0.2–1）：失水、疲劳、体温、伤情、饥饿都会拖慢速度、降低成功率。 */
  function capacity(b) {
    let c = 1;
    const imp = v('water_impair_L');
    // 失水 2%→10%：能力从 1 降到 0.5；10%（严重脱水）→15%（致死设定）：再从 0.5 降到 0.2。
    const sev = v('water_severe_L'), dl = b.water_deficit_L;
    if (dl > imp) c *= dl <= sev ? 1 - 0.5 * (dl - imp) / (sev - imp) : 0.5 - 0.3 * clamp((dl - sev) / (v('water_lethal_L') - sev), 0, 1);
    if (b.fatigue > 60) c *= 1 - 0.5 * clamp((b.fatigue - 60) / 40, 0, 1);
    if (b.core_temp_c < v('core_hypo_impair_c')) c *= 0.6;
    if (b.core_temp_c > v('core_hyper_impair_c')) c *= 0.6;
    if (b.glycogen_kcal <= 0) c *= 0.75;
    c *= 1 - 0.5 * clamp(b.injury / 100, 0, 1);
    return clamp(c, 0.2, 1);
  }

  /* 推进 dt 小时。env: {temperature, rain, daylight, sheltered}；act: {met, mode:'sleep'|'rest'|'active'} */
  function step(b, dt, env, act, hourNow) {
    if (!b.alive) return b;
    const met = act.met;
    // 能量：消耗先扣糖原，再扣储备；肠道热量按吸收速度进入糖原，溢出进储备。
    const burn = v('bmr_kcal_h') * met * dt;
    const absorb = Math.min(b.gut_kcal, v('absorb_kcal_h') * dt);
    b.gut_kcal -= absorb;
    let g = b.glycogen_kcal + absorb - burn;
    if (g > v('glycogen_max_kcal')) { b.reserve_kcal += g - v('glycogen_max_kcal'); g = v('glycogen_max_kcal'); }
    if (g < 0) { b.reserve_kcal += g; g = 0; }
    b.glycogen_kcal = g;
    b.totals.kcal_out += burn;
    // 水：基础失水 + 出汗。
    const pm = env.params || {}, sweat = (pm.sweat_mult ?? 1) * v('sweat_coeff_L_h') * Math.max(0, env.temperature - v('sweat_ref_c')) * Math.max(1, met) * dt;
    // v5.7：缺水后尿量下降——基础失水随失水量线性降到 water_base_min_frac。
    const baseFrac = 1 - (1 - v('water_base_min_frac')) * clamp(b.water_deficit_L / v('water_impair_L'), 0, 1);
    const loss = (pm.base_loss_mult ?? 1) * v('water_base_loss_L_h') * baseFrac * dt + sweat;
    b.water_deficit_L += loss;
    b.totals.water_out_L += loss;
    // 湿润度。
    if (env.rain > 0) b.wetness = clamp(b.wetness + v('wet_gain_h') * (env.sheltered ? 0.5 : 1) * dt, 0, 1);
    else b.wetness = clamp(b.wetness - v('wet_dry_h') * dt, 0, 1);
    // 疲劳。
    if (act.mode === 'sleep') { b.fatigue += v('fatigue_sleep_h') * dt; b.totals.sleep_h += dt; }
    else if (act.mode === 'rest') { b.fatigue += v('fatigue_rest_h') * dt; b.totals.awake_h += dt; }
    else { b.fatigue += (v('fatigue_awake_h') + v('fatigue_met_h') * Math.max(0, met - 1.5)) * dt; b.totals.awake_h += dt; }
    if (b.glycogen_kcal <= 0 && act.mode === 'active') b.fatigue += 2 * dt;
    b.fatigue = clamp(b.fatigue, 0, 100);
    // 核心体温向平衡温度靠拢。
    let eq = 37 + v('core_met_gain_c') * (met - 1)
      + v('core_heat_gain_c') * Math.max(0, env.temperature - 30) * met
      - v('core_wet_cool_c') * b.wetness * Math.max(0, 26 - env.temperature) * (act.mode === 'sleep' ? 1.3 : 1);
    if (met > 2) eq += v('core_dehyd_gain_c') * b.water_deficit_L;
    const k = 1 - Math.exp(-dt / v('core_tau_h'));
    b.core_temp_c += (eq - b.core_temp_c) * k;
    // 伤情恢复。
    b.injury = Math.max(0, b.injury - v('injury_heal_h') * dt);
    // 极值。
    const e = b.extremes;
    e.min_core_c = Math.min(e.min_core_c, b.core_temp_c); e.max_core_c = Math.max(e.max_core_c, b.core_temp_c);
    e.max_deficit_L = Math.max(e.max_deficit_L, b.water_deficit_L); e.max_fatigue = Math.max(e.max_fatigue, b.fatigue);
    // 死亡判定（按固定顺序，结果可复现）。
    let cause = null;
    if (b.water_deficit_L >= v('water_lethal_L')) cause = '脱水';
    else if (b.reserve_kcal <= 0) cause = '饥饿';
    else if (b.core_temp_c <= v('core_hypo_lethal_c')) cause = '低体温';
    else if (b.core_temp_c >= v('core_hyper_lethal_c')) cause = '热射病';
    else if (b.injury >= v('injury_lethal')) cause = '伤重';
    if (cause) { b.alive = false; b.death_cause = cause; b.death_hour = hourNow; }
    return b;
  }

  function drink(b, L) {
    const took = Math.max(0, L);
    b.water_deficit_L = Math.max(0, b.water_deficit_L - took);
    b.totals.water_in_L += took;
    return took;
  }
  function eat(b, kcal) { b.gut_kcal += kcal; b.totals.kcal_in += kcal; return kcal; }
  function injure(b, pts) { b.injury = clamp(b.injury + pts, 0, 100); }

  /* 只给角色的“感受”文字——不报精确数值。 */
  function feelings(b) {
    if (!b.alive) return '（已死亡）';
    const out = [];
    const h = hunger(b), t = thirst(b);
    if (b.glycogen_kcal <= 0) out.push('饿得发虚，手脚没力气');
    else if (h > 70) out.push('非常饿');
    else if (h > 40) out.push('有些饿');
    if (b.water_deficit_L >= v('water_severe_L')) out.push('严重脱水：头晕眼花、几乎迈不动腿、尿不出来');
    else if (t > 70) out.push('渴得厉害，头晕、嘴唇干裂');
    else if (t > 35) out.push('明显口渴');
    else if (t > 15) out.push('有点口渴');
    if (b.fatigue > 85) out.push('累得快撑不住了');
    else if (b.fatigue > 60) out.push('很疲惫');
    else if (b.fatigue > 35) out.push('有些累');
    if (b.core_temp_c < 35.5) out.push('浑身发冷、止不住打颤');
    else if (b.core_temp_c < 36.3) out.push('有点冷');
    else if (b.core_temp_c > 39) out.push('身体发烫、心跳很快');
    else if (b.core_temp_c > 38) out.push('很热，汗流不止');
    if (b.wetness > 0.6) out.push('衣服湿透了');
    else if (b.wetness > 0.2) out.push('身上有些潮');
    if (b.injury > 50) out.push('伤处剧痛，行动困难');
    else if (b.injury > 10) out.push('身上有擦伤，隐隐作痛');
    return out.length ? out.join('；') + '。' : '身体状况尚可。';
  }

  /* 映射到身体组交接字段与人体框架参数名（供对照，不回写框架）。 */
  function handoff(b, met) {
    return {
      core_temp_c: +b.core_temp_c.toFixed(2),
      heart_rate_bpm: Math.round(70 + 12 * (met - 1) + 4 * b.water_deficit_L + Math.max(0, b.core_temp_c - 37) * 10),
      exercise_intensity_met: +met.toFixed(2)
    };
  }

  G.SimBody = { create, step, drink, eat, injure, hunger, thirst, capacity, feelings, handoff };
})(globalThis);
