/* 身体模型（sim-rules-2.0 起）：Olorua 身体模型 v1，按文献科学化的人体模型。
   计算核心在 sim/body_v1_core.js（由 olorua-framework-js 的 tools/build_web_body.js 生成，勿手改）：
   10 个系统（环境、代谢、体温调节、呼吸、神经、心血管、肾与体液、内分泌、血液携氧、肌肉骨骼），每 5 分钟一轮；
   死亡与“倒下”由程序按 32 条阈值规则判定。公式出处见 BodyV1Core.V1_CHANGES 与外层 1_说明文档/改动记录.md 第 7、8 条。
   本文件只负责：把岛屿的环境、动作、喝水、进食、摔伤送进身体；把身体状态换成行动能力、角色感受文字和导出字段。
   同样的输入一定得到同样的输出；没有随机数。
   湿度、风速、日晒岛屿没有建模，用下面 ENV 里的设定（不是本岛实测）。 */
(function (G) {
  'use strict';
  const R = G.SimRules, B = R.BODY, C = G.BodyV1Core;
  const v = k => B[k].value;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ROUND_MIN = C.ROUND_MINUTES;

  // 岛屿没有的环境量（我们的设定）。
  const ENV = {
    rh: '相对湿度：日均 78%，下午 14 时最低约 65%、清晨最高约 91%，下雨 95%（楠迪/劳托卡多年月均约 70–86%，第三方汇编）',
    wind: '风速：2.5 直接使用地形与树冠修正后的 2 米局地风速，单位 m/s',
    solar: '日晒吸热：白天不在树林时 地面短波辐射 × 有效吸收面积 0.20 m²（模拟设定）',
  };
  // 致死规则 → 死因（给人看的）。
  const CAUSE = { renal_dehydration: '脱水', starvation: '饥饿', thermo_heat: '热射病', thermo_F1: '低体温', thermo_F2: '低体温', injury_fatal: '伤重' };

  function sys(b, id) { return b.v1.systems.find(s => s.system_id === id); }
  function get(b, id, p) { const x = sys(b, id).parameters.find(q => q.param === p); return x ? x.value : undefined; }
  function set(b, id, p, value) {
    const s = sys(b, id), x = s.parameters.find(q => q.param === p);
    if (x) x.value = value; else s.parameters.push({ param: p, value });
  }
  function addEvent(b, id, p, delta, text) { sys(b, id).events.push({ delta_parameters: [{ param: p, value: delta }], event_description: text }); }

  function applyCharacter(b, profile) {
    if (b.clock_s !== 0 || b.characterApplied) throw Error('身体设定只能在新生命开始时应用一次');
    const a = G.SimCharacter.validate(profile);
    if (a.decision !== 'approved') throw Error('角色设定尚未通过审核');
    set(b, 'metabolic', 'vo2max_ml_kg_min', a.body.endurance);
    set(b, 'musculoskeletal', 'fatigue_index', a.body.fatigue);
    set(b, 'musculoskeletal', 'injury_index', a.body.injury);
    set(b, 'musculoskeletal', 'sleep_pressure', a.body.sleepPressure);
    set(b, 'metabolic', 'liver_glycogen_g', a.body.liverGlycogen);
    set(b, 'thermoregulation', 'muscle_glycogen_pct', a.body.muscleGlycogen);
    setWaterDeficit(b, a.body.waterDeficit);
    b.characterApplied = JSON.parse(JSON.stringify(a.body));
    // 与身体核心相同的初始伤势/疲劳步速修正，后续由核心继续更新。
    set(b, 'musculoskeletal', 'gait_speed_m_s', Math.max(0.2, 1.3 * (1-0.7*a.body.injury) * (1-0.30*a.body.fatigue)));
    project(b);
  }

  function create() {
    const b = {
      alive: true, death_cause: null, death_hour: null, death_detail: '',
      wetness: 0, clock_s: 0, collapse: null, intake24: [],
      v1: C.initial(),
      totals: { kcal_in: 0, kcal_out: 0, water_in_L: 0, water_out_L: 0, sleep_h: 0, awake_h: 0 },
      extremes: { min_core_c: 37, max_core_c: 37, max_deficit_L: 0, max_fatigue: 0 }
    };
    project(b);
    return b;
  }

  /* 把身体状态投影成网站各处用的字段（单位沿用旧版，方便导出和对照）。 */
  function project(b) {
    const tbw0 = get(b, 'renal_fluid', 'tbw_baseline_l'), tbw = get(b, 'renal_fluid', 'total_body_water_l');
    b.water_loss_pct = Math.max(0, 100 * (tbw0 - tbw) / get(b, 'musculoskeletal', 'body_mass_kg'));
    b.gut_water_L = get(b, 'renal_fluid', 'gut_water_l');
    // 口渴按“已经喝下去、还在胃里的水”扣掉算：喝水后口渴先缓解，吸收要慢一些（口咽部饱足感，生理常识）
    b.water_deficit_L = Math.max(0, tbw0 - tbw - b.gut_water_L);
    b.core_temp_c = get(b, 'thermoregulation', 'core_temp_c');
    b.fatigue = clamp(100 * get(b, 'musculoskeletal', 'fatigue_index'), 0, 100);
    b.injury = clamp(100 * get(b, 'musculoskeletal', 'injury_index'), 0, 100);
    b.liver_glycogen_g = get(b, 'metabolic', 'liver_glycogen_g');
    b.muscle_glycogen_pct = get(b, 'thermoregulation', 'muscle_glycogen_pct');
    b.glycogen_kcal = 4 * (b.liver_glycogen_g + 4 * b.muscle_glycogen_pct);
    b.reserve_kcal = 9.4 * get(b, 'metabolic', 'fat_mass_g');
    b.gut_kcal = get(b, 'metabolic', 'gut_kcal');
    b.sleep_pressure = get(b, 'musculoskeletal', 'sleep_pressure');
    b.heart_rate_bpm = get(b, 'cardiovascular', 'heart_rate_bpm');
    b.blood_glucose = get(b, 'endocrine', 'blood_glucose_mg_dl');
    b.gait_speed_m_s = get(b, 'musculoskeletal', 'gait_speed_m_s');
    b.sodium = get(b, 'renal_fluid', 'serum_sodium_mmol_l');
    b.sweat_rate_l_h = get(b, 'thermoregulation', 'sweat_rate_l_h');
  }

  /* 0–100 的“感觉”指标。饥饿主要看肝糖原（空腹约一天耗尽），兼看肌糖原；口渴 100 = 失水约体重 10%。 */
  function hunger(b) { return Math.round(100 * clamp(0.75 * (1 - b.liver_glycogen_g / 100) + 0.25 * (1 - b.muscle_glycogen_pct / 100), 0, 1)); }
  function feltLossPct(b) { return 100 * b.water_deficit_L / get(b, 'musculoskeletal', 'body_mass_kg'); }
  function thirst(b) { return Math.round(100 * clamp(feltLossPct(b) / 10, 0, 1)); }

  /* 行动能力系数（0.2–1），乘在走路速度和采集成功率上。
     失水 2% 起影响体能（ACSM 立场声明 Sawka 2007），10% 降到 0.5，12%（致死线）降到 0.2；
     步速（含疲劳、受伤、皮肤冷）按 v1 的步速 ÷ 正常 1.3 m/s；核心体温 <35.5 或 >39℃、低血糖再打折（沿用旧版）。 */
  function capacity(b) {
    let c = 1;
    const loss = b.water_loss_pct;
    const i0 = v('water_impair_pct'), i1 = v('water_severe_pct'), i2 = v('water_lethal_pct');
    if (loss > i0) c *= loss <= i1 ? 1 - 0.5 * (loss - i0) / (i1 - i0) : 0.5 - 0.3 * clamp((loss - i1) / (i2 - i1), 0, 1);
    c *= clamp(b.gait_speed_m_s / 1.3, 0.2, 1);
    if (b.core_temp_c < v('core_hypo_impair_c')) c *= 0.6;
    if (b.core_temp_c > v('core_hyper_impair_c')) c *= 0.6;
    if (b.blood_glucose < 60) c *= 0.75;
    return clamp(c, 0.2, 1);
  }

  /* 推进 dt 小时（网站每步 0.25 h = 3 轮）。env: {temperature, rain, daylight, sheltered, sun_alt, cloud}；act: {met, mode}。 */
  function step(b, dt, env, act, hourNow) {
    if (!b.alive) return b;
    b.hour = hourNow;
    // 湿润度（沿用旧版）。
    if (env.rain > 0) b.wetness = clamp(b.wetness + v('wet_gain_h') * (env.sheltered ? 0.5 : 1) * dt, 0, 1);
    else b.wetness = clamp(b.wetness - v('wet_dry_h') * dt, 0, 1);
    const local = (((hourNow - dt / 2) + 9) % 24 + 24) % 24;
    // sim-rules-2.3：有天气底板时湿度、风速用底板（env.humidity / env.wind，开阔海岸风；遮蔽处 × 0.36，
    // 取自底板参考表 Lakeba 机场风速计与 ERA5 的月比值 0.34–0.39 的中间值，模拟设定）。没有底板（fixed 日历）时沿用旧设定。
    const rh = Number.isFinite(env.humidity) ? env.humidity : env.rain > 0 ? 95 : 78 - 13 * Math.cos((local - 14) * Math.PI / 12);
    // sim-rules-2.3.2（组长 12-17 定“打折”）：底板风速是 ERA5 离地 10 米的海上风，人站在地面约 1.5 米高处风小一些；
    // 按近地风速对数廓线（粗糙度约 0.03–0.1 米）10 米→1.5 米约乘 0.6–0.67，取 0.6，开阔处平均约 3.9 m/s（旧设定 3）。遮蔽处仍 × 0.36。模拟设定。
    // 2.5 已按地形、树冠换成 2 m 风，不再二次折减。保留旧的独立身体调用。
    const wind = Number.isFinite(env.wind2_ms) ? env.wind2_ms : Number.isFinite(env.wind) ? env.wind * (env.sheltered ? 0.36 : 0.6) : env.sheltered ? 0.8 : 3;
    const alt = env.sun_alt || 0;
    // 有效吸收投影面积 0.20 m² 为模拟设定，保留原有林下及棚下全遮阴假设。
    const solar = env.sheltered || !(alt > 0) ? 0 : Number.isFinite(env.ghi_Wm2)
      ? Math.max(0, env.ghi_Wm2) * 0.20
      : 200 * Math.sin(alt * Math.PI / 180) * (1 - 0.75 * (env.cloud || 0));
    b.intake24 = b.intake24.filter(x => x.h > hourNow - 24);
    const ext = {
      ambient_temp_c: env.temperature, exercise_intensity_met: act.met, clothing_wetness: b.wetness,
      relative_humidity_pct: rh, air_velocity_m_s: wind, solar_load_w: solar,
      sleeping: act.mode === 'sleep' ? 1 : 0, fluid_intake_l_day: b.intake24.reduce((a, x) => a + x.L, 0)
    };
    for (const k in ext) set(b, 'external', k, ext[k]);
    const kcal0 = get(b, 'metabolic', 'energy_expended_kcal'), sweat0 = get(b, 'renal_fluid', 'sweat_lost_l');
    const rounds = Math.max(1, Math.round(dt * 60 / ROUND_MIN));
    const collapses = new Map();
    for (let r = 0; r < rounds && b.alive; r++) {
      const values = C.computeRoundV1(b.v1, ROUND_MIN, b.clock_s);
      b.clock_s += ROUND_MIN * 60;
      for (const s of b.v1.systems) {
        const vals = values[s.system_id];
        if (vals) for (const k in vals) set(b, s.system_id, k, vals[k]);
        s.events = [];
      }
      // 按局随机的个人出汗量差异（参数随机化 sweat_mult，默认 1）：多出或少出的汗从全身体液里加减。
      const sm = env.params && env.params.sweat_mult != null ? env.params.sweat_mult : 1;
      if (sm !== 1) {
        const extra = (sm - 1) * get(b, 'thermoregulation', 'sweat_rate_l_h') * ROUND_MIN / 60;
        set(b, 'renal_fluid', 'total_body_water_l', get(b, 'renal_fluid', 'total_body_water_l') - extra);
        set(b, 'renal_fluid', 'sweat_lost_l', get(b, 'renal_fluid', 'sweat_lost_l') + extra);
      }
      const res = C.evaluateFailureRules(b.v1);
      if (res.historyChange) b.v1.failure_history = res.historyChange;
      for (const ch of res.streakChanges) {
        const x = b.v1.failure_streaks.find(q => q.param === ch.param);
        if (x) x.value = ch.value; else b.v1.failure_streaks.push({ param: ch.param, value: ch.value });
      }
      for (const c of res.collapses) collapses.set(c.rule_id, c);
      if (res.failures.length) {
        const f = res.failures[0], s = b.v1.systems[f.system_index];
        s.failed = true; s.failure_reason = f.reason;
        b.alive = false; b.death_cause = CAUSE[f.rule_id] || `身体衰竭（${s.name || s.system_id}）`; b.death_detail = f.reason; b.death_hour = hourNow;
      }
    }
    project(b);
    b.collapse = collapses.size ? [...collapses.values()] : null;
    const t = b.totals;
    t.kcal_out += get(b, 'metabolic', 'energy_expended_kcal') - kcal0;
    t.water_out_L += get(b, 'renal_fluid', 'sweat_lost_l') - sweat0;
    if (act.mode === 'sleep') t.sleep_h += dt; else t.awake_h += dt;
    const e = b.extremes;
    e.min_core_c = Math.min(e.min_core_c, b.core_temp_c); e.max_core_c = Math.max(e.max_core_c, b.core_temp_c);
    e.max_deficit_L = Math.max(e.max_deficit_L, b.water_deficit_L); e.max_fatigue = Math.max(e.max_fatigue, b.fatigue);
    return b;
  }

  /* “倒下”时被迫做的事（引擎在做决定时调用；没有倒下返回 null）。中暑：躺下休息 2 小时；力竭：停下歇 30 分钟（喘不上气）或 1 小时（肌肉）；困到撑不住：睡 4 小时。 */
  function collapseAction(b) {
    if (!b.alive || !b.collapse) return null;
    const ids = b.collapse.map(c => c.rule_id);
    const why = b.collapse.map(c => c.reason.replace(/^\[[^\]]*\]\s*/, '').replace(/；当时数值.*/, '')).join('、');
    if (ids.includes('sleep_collapse')) return { ok: false, verb: '困得撑不住睡着了', reason: why, hours: 4, met: R.MET.sleep.value, mode: 'sleep' };
    if (ids.includes('heat_collapse')) return { ok: false, verb: '中暑倒下', reason: why + '，被迫躺下休息', hours: 2, met: R.MET.rest.value, mode: 'rest' };
    // 力竭不是倒下：被迫停下歇一会儿（喘不上气 30 分钟，肌肉力竭 1 小时）
    const muscle = ids.some(i => i.startsWith('musc_'));
    return { ok: false, verb: '力竭，被迫停下休息', reason: why, hours: muscle ? 1 : 0.5, met: R.MET.rest.value, mode: 'rest' };
  }

  function drink(b, L) {
    const took = Math.max(0, L);
    if (took > 0) addEvent(b, 'renal_fluid', 'gut_water_l', took, '喝水');
    b.totals.water_in_L += took;
    b.intake24.push({ h: b.hour || 0, L: took });
    b.gut_water_L += took; b.water_deficit_L = Math.max(0, b.water_deficit_L - took);
    return took;
  }
  function eat(b, kcal) { if (kcal > 0) addEvent(b, 'metabolic', 'gut_kcal', kcal, '进食'); b.gut_kcal += kcal; b.totals.kcal_in += kcal; return kcal; }
  // 伤情点数：100 点 = 受伤指数 1.0（致死）。
  function injure(b, pts) { if (pts > 0) addEvent(b, 'musculoskeletal', 'injury_index', pts / 100, '受伤'); b.injury = clamp(b.injury + pts, 0, 100); }

  /* 只给角色的“感受”文字——不报精确数值。 */
  function feelings(b) {
    if (!b.alive) return '（已死亡）';
    const out = [];
    const h = hunger(b), t = thirst(b);
    if (b.liver_glycogen_g <= 1 && b.blood_glucose < 70) out.push('饿得发虚，手脚没力气');
    else if (h > 70) out.push('非常饿');
    else if (h > 40) out.push('有些饿');
    if (feltLossPct(b) >= 10) out.push('严重脱水：头晕眼花、几乎迈不动腿、尿不出来');
    else if (t > 70) out.push('渴得厉害，头晕、嘴唇干裂');
    else if (t > 35) out.push('明显口渴');
    else if (t > 15) out.push('有点口渴');
    if (b.fatigue > 85) out.push('累得快撑不住了');
    else if (b.fatigue > 60) out.push('很疲惫');
    else if (b.fatigue > 35) out.push('有些累');
    if (b.sleep_pressure >= 0.85) out.push('困得睁不开眼，随时可能睡着');
    else if (b.sleep_pressure >= 0.7) out.push('很困');
    if (b.core_temp_c < 35.5) out.push('浑身发冷、止不住打颤');
    else if (b.core_temp_c < 36.3) out.push('有点冷');
    else if (b.core_temp_c > 39) out.push('身体发烫、头晕、心跳很快');
    else if (b.core_temp_c > 38) out.push('很热，汗流不止');
    else if (b.heart_rate_bpm > 140) out.push('心跳很快、喘得厉害');
    if (b.wetness > 0.6) out.push('衣服湿透了');
    else if (b.wetness > 0.2) out.push('身上有些潮');
    if (b.injury > 50) out.push('伤处剧痛，行动困难');
    else if (b.injury > 10) out.push('身上有擦伤，隐隐作痛');
    return out.length ? out.join('；') + '。' : '身体状况尚可。';
  }

  /* 交接字段（身体模型 v1 的实际值）。 */
  function handoff(b, met) {
    return { core_temp_c: +b.core_temp_c.toFixed(2), heart_rate_bpm: Math.round(b.heart_rate_bpm), exercise_intensity_met: +met.toFixed(2) };
  }

  /* 检查与调试用：直接把失水量设成 L 升（改全身体液），读任意参数。 */
  const LETHAL_WATER_L = v('water_lethal_pct') / 100 * v('body_mass_kg'); // 失水达体重 12% 致死（规则 renal_dehydration）
  function setWaterDeficit(b, L) {
    set(b, 'renal_fluid', 'total_body_water_l', get(b, 'renal_fluid', 'tbw_baseline_l') - L);
    set(b, 'renal_fluid', 'gut_water_l', 0);
    project(b);
  }
  function read(b, ref) { const [s, p] = ref.split('.'); return get(b, s, p); }
  /* 床铺/睡台助眠：改底层 musculoskeletal.sleep_pressure，再投影到对外字段。body_v1_core.js 是生成文件，不在这里改公式。 */
  function applySleepRelief(b, bonus, dt) {
    if (!b || !b.v1 || !(bonus > 0) || !(dt > 0)) return b;
    const cur = get(b, 'musculoskeletal', 'sleep_pressure');
    if (!Number.isFinite(cur)) return b;
    set(b, 'musculoskeletal', 'sleep_pressure', Math.max(0, cur - bonus * dt * 0.08));
    project(b);
    return b;
  }

  G.SimBody = { applyCharacter, create, step, drink, eat, injure, hunger, thirst, capacity, feelings, handoff, collapseAction, setWaterDeficit, applySleepRelief, read, LETHAL_WATER_L, ENV, MODEL: C.MODEL_VERSION, CORE_HASH: C.hash };
})(globalThis);
