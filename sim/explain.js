/* 运行透明（只读，不改任何规则）：把“这一步身体、水、天气为什么这样变”翻成中文。
   做法：每推进一步前后各拍一张“快照”（只读身体模型和世界里已有的数字），两张快照相减，
   再按身体模型的公式口径写成一句句白话。这里不参与任何结算，删掉本文件模拟结果完全不变。
   用在：单局页（multi.html）每个求生者卡片里的“这一步怎么算的”、推理源码页的现场演示。 */
(function (G) {
  'use strict';
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const f1 = x => (Math.round(x * 10) / 10).toFixed(1), f2 = x => (Math.round(x * 100) / 100).toFixed(2);
  const sg = (x, d = 2) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d);

  /* ---------- 中文对照：页面上出现的英文代码名一律在这里翻成中文 ---------- */
  const ACTION_ZH = { move: '走路', goto: '去记得的地点', approach: '走近某人', forage: '采集', drink: '喝水', eat: '吃东西', build_collector: '搭集雨器', distill: '蒸馏海水', rest: '休息', sleep: '睡觉', say: '说话', give: '递东西', wait: '等待' };
  /* 身体模型里的参数名 → 中文（规则页的“怎么会死”表、源码页的名词对照用） */
  const PARAM_ZH = {
    core_temp_c: '核心体温(℃)', skin_temp_c: '皮肤温度(℃)', heat_balance_w: '身体净得热(W)', shivering_heat_w: '发抖产热(W)', shivering_ceiling_w: '发抖产热上限', sweat_rate_l_h: '出汗速度(L/小时)', evaporative_cooling_w: '出汗蒸发散热(W)', muscle_glycogen_pct: '肌糖原(%)',
    systolic_bp_mmhg: '收缩压(mmHg)', mean_arterial_pressure_mmhg: '平均动脉压(mmHg)', heart_rate_bpm: '心率(次/分)', cardiac_output_l_min: '心输出量(L/分)',
    sympathetic_tone: '交感神经张力', baroreflex_gain: '压力反射增益', heart_rate_variability_sdnn_ms: '心率变异性(ms)',
    minute_ventilation_l_min: '每分钟通气量(L)', sao2_pct: '血氧饱和度(%)', pao2_mmhg: '动脉氧分压', paco2_mmhg: '动脉二氧化碳分压', vo2_l_min: '耗氧量(L/分)',
    blood_lactate_mmol_l: '血乳酸', o2_gap_ml_min: '供氧缺口', o2_debt_ml: '氧债(mL)', fat_mass_g: '脂肪(g)', liver_glycogen_g: '肝糖原(g)', gut_kcal: '胃里待吸收热量(kcal)', energy_expended_kcal: '累计消耗热量(kcal)', metabolic_rate_w: '代谢产热(W)',
    plasma_volume_relative: '血浆量(相对正常)', egfr_ml_min_1_73m2: '肾小球滤过率', urine_output_l_day: '尿量(L/天)', bun_mg_dl: '血尿素氮', serum_potassium_mmol_l: '血钾', serum_sodium_mmol_l: '血钠', water_loss_pct_body_mass: '失水占体重(%)', total_body_water_l: '全身体液(L)', gut_water_l: '胃里待吸收的水(L)', sweat_lost_l: '累计出汗(L)',
    blood_glucose_mg_dl: '血糖(mg/dL)', cortisol_ug_dl: '皮质醇',
    do2_ml_min: '全身供氧量', o2er_pct: '氧摄取率(%)', o2er_max_pct: '氧摄取率上限', cao2_ml_o2_dl: '动脉血氧含量', pvo2_mmhg: '静脉氧分压',
    fatigue_index: '疲劳(0–1)', shivering_capacity_w: '发抖能力(W)', grip_strength_kg: '握力(kg)', sleep_pressure: '困意(0–1)', injury_index: '伤情(0–1)', gait_speed_m_s: '步速(m/s)',
    ambient_temp_c: '气温(℃)', relative_humidity_pct: '相对湿度(%)', air_velocity_m_s: '风速(m/s)', exercise_intensity_met: '活动强度(倍静坐)', clothing_wetness: '衣服湿润度', solar_load_w: '日晒吸热(W)', sleeping: '是否在睡觉', operative_temp_c: '体感温度(℃)'
  };
  const SYSTEM_ZH = { external: '外界环境', thermoregulation: '体温调节', cardiovascular: '心血管', respiratory: '呼吸', nervous_autonomic: '自主神经', metabolic: '代谢与能量', renal_fluid: '肾脏与体液', endocrine: '内分泌', hematology_oxygen: '血液与供氧', musculoskeletal: '肌肉骨骼' };
  const paramZh = ref => { const p = String(ref).split('.').pop(); return PARAM_ZH[p] || p; };
  const STRATEGY_ZH = () => Object.fromEntries(Object.entries((G.SimPolicies || {}).RULES || {}).map(([k, v]) => [k, v.label]));
  function sourceZh(src) {
    src = String(src || '');
    const [kind, rest] = [src.split(':')[0], src.split(':').slice(1).join(':')];
    const st = STRATEGY_ZH();
    if (kind === 'llm') return `AI 自己决定（模型 ${rest}）`;
    if (kind === 'rule') return `规则策略：${st[rest] || rest}`;
    if (kind === 'fallback') return `AI 回答格式不对，这步由规则代做（${st[rest] || rest}）`;
    if (kind === 'guard') return `AI 原地打转，这步由规则接管（${st[rest] || rest}）`;
    if (kind === 'replay') return `按记录回放（${sourceZh(rest)}）`;
    if (kind === 'collapse' || /倒下|collapse/.test(src)) return '身体倒下，被迫休息';
    if (kind === 'demo') return '演示用示例回答';
    return src || '—';
  }

  /* ---------- 快照：只读已有数字 ---------- */
  function snap(world, s) {
    const B = G.SimBody, b = s.body, r = k => B.read(b, k);
    const w = G.IslandModel.weather(world.island.hour, world.seed, s.pos);
    return {
      hour: world.island.hour, alive: b.alive,
      // 外界输入（身体模型这一步用到的环境，取自上一步写进去的值）
      temp: r('external.ambient_temp_c'), op: r('external.operative_temp_c'), rh: r('external.relative_humidity_pct'), wind: r('external.air_velocity_m_s'),
      solar: r('external.solar_load_w'), met: r('external.exercise_intensity_met'), sleeping: r('external.sleeping'), wet: b.wetness,
      // 水
      tbw: r('renal_fluid.total_body_water_l'), tbw0: r('renal_fluid.tbw_baseline_l'), gut: b.gut_water_L, deficit: b.water_deficit_L, lossPct: b.water_loss_pct,
      sweat: r('renal_fluid.sweat_lost_l'), absorbed: r('renal_fluid.water_absorbed_l'), urineDay: r('renal_fluid.urine_output_l_day'), sweatRate: b.sweat_rate_l_h,
      drunk: b.totals.water_in_L, sodium: b.sodium,
      // 能量
      kOut: r('metabolic.energy_expended_kcal'), kIn: r('metabolic.energy_absorbed_kcal'), eaten: b.totals.kcal_in, gutK: b.gut_kcal,
      liver: b.liver_glycogen_g, muscle: b.muscle_glycogen_pct, fat: r('metabolic.fat_mass_g'), metW: r('metabolic.metabolic_rate_w'),
      // 体温
      core: b.core_temp_c, skin: r('thermoregulation.skin_temp_c'), evapW: r('thermoregulation.evaporative_cooling_w'), balW: r('thermoregulation.heat_balance_w'), shiverW: r('thermoregulation.shivering_heat_w'),
      // 其它
      fatigue: b.fatigue, sleepP: 100 * (b.sleep_pressure || 0), injury: b.injury, hr: b.heart_rate_bpm,
      hunger: B.hunger(b), thirst: B.thirst(b), cap: B.capacity(b), feel: B.feelings(b),
      // 世界
      wLabel: w.label, wTemp: w.temperature, rain: w.rain || 0, cloud: w.cloud || 0, tide: w.tide, season: w.season, sunAlt: w.sun ? w.sun.alt : 0,
      pool: world.island.water.W01, coll: world.island.collector ? world.island.water.W02 : null,
      doing: s.current ? s.current.verb : ''
    };
  }

  /* ---------- 两张快照相减，写成白话 ---------- */
  function explain(a, z) {
    if (!a || !z) return null;
    const dt = z.hour - a.hour, mins = Math.round(dt * 60);
    const out = { mins, water: [], energy: [], heat: [], other: [], world: [] };
    // 水：全身体液变化 = 吸收进来的 − 出汗 − 尿、呼吸等
    const dAbs = z.absorbed - a.absorbed, dSweat = z.sweat - a.sweat, dTbw = z.tbw - a.tbw, dOther = dTbw - dAbs + dSweat, dDrunk = z.drunk - a.drunk;
    if (dDrunk > 1e-4) out.water.push(`喝下 ${f2(dDrunk)} L（先进胃，按吸收速度慢慢进入身体）`);
    out.water.push(`出汗 −${f2(dSweat)} L（出汗速度 ${f2(z.sweatRate)} L/小时：气温 ${f1(z.temp)}℃、湿度 ${Math.round(z.rh)}%、活动强度 ${f1(z.met)} 倍静坐${z.solar > 1 ? `、晒太阳 ${Math.round(z.solar)} W` : ''}）`);
    out.water.push(`尿和呼吸等 ${sg(dOther)} L（肾脏按缺水程度调节，现在尿量约 ${f1(z.urineDay)} L/天）`);
    if (dAbs > 1e-4) out.water.push(`从胃肠吸收进身体 +${f2(dAbs)} L`);
    out.water.push(`→ 体内缺水 ${f2(a.deficit)} → ${f2(z.deficit)} L，约体重的 ${f1(z.lossPct)}%（口渴 ${a.thirst} → ${z.thirst}；2% 起体能下降，12% 致死）`);
    // 能量
    const dOut = z.kOut - a.kOut, dIn = z.kIn - a.kIn, dEat = z.eaten - a.eaten;
    if (dEat > 0.5) out.energy.push(`吃进 ${Math.round(dEat)} kcal（先进胃，慢慢吸收）`);
    out.energy.push(`消耗 −${Math.round(dOut)} kcal（代谢 ${Math.round(z.metW)} W，活动强度 ${f1(z.met)} 倍静坐${z.sleeping ? '，睡觉' : ''}）`);
    if (dIn > 0.5) out.energy.push(`吸收 +${Math.round(dIn)} kcal`);
    out.energy.push(`→ 肝糖原 ${Math.round(a.liver)} → ${Math.round(z.liver)} g，肌糖原 ${Math.round(a.muscle)} → ${Math.round(z.muscle)}%，脂肪 ${f2(a.fat / 1000)} → ${f2(z.fat / 1000)} kg（饥饿 ${a.hunger} → ${z.hunger}：主要看肝糖原，空腹约一天耗尽）`);
    // 体温
    out.heat.push(`身体产热约 ${Math.round(z.metW)} W，出汗蒸发带走 ${Math.round(z.evapW)} W${z.shiverW > 1 ? `，发抖产热 ${Math.round(z.shiverW)} W` : ''}；体感温度 ${f1(z.op)}℃，风 ${f1(z.wind)} m/s${z.wet > 0.05 ? `，衣服湿 ${Math.round(z.wet * 100)}%` : ''}`);
    out.heat.push(`→ 核心体温 ${f1(a.core)} → ${f1(z.core)}℃（≥40℃ 中暑倒下，≥41℃ 持续 10 分钟致死；<35℃ 低体温）`);
    // 其它
    out.other.push(`疲劳 ${Math.round(a.fatigue)} → ${Math.round(z.fatigue)}，困意 ${Math.round(a.sleepP)} → ${Math.round(z.sleepP)}${z.injury > 0 ? `，伤情 ${Math.round(z.injury)}` : ''}，心率 ${Math.round(z.hr)}`);
    out.other.push(`行动能力 ${Math.round(100 * z.cap)}%（缺水、疲劳、受伤、体温异常、低血糖都会打折，乘在走路速度和采集成功率上）`);
    // 世界
    out.world.push(`天气：${z.wLabel}，${f1(z.wTemp)}℃${z.rain > 0 ? `，降雨 ${f1(z.rain)} mm/小时` : ''}，云量 ${Math.round(z.cloud * 100)}%，太阳高度 ${Math.round(z.sunAlt)}°，${z.season}`);
    const dPool = z.pool - a.pool;
    out.world.push(`岩池 ${f2(a.pool)} → ${f2(z.pool)} L（${sg(dPool)}；下雨每 mm 进 0.03 L，不下雨按气温慢慢蒸发，最多存 1 L）${z.coll != null ? `；集雨器 ${f2(a.coll ?? 0)} → ${f2(z.coll)} L` : ''}`);
    out.world.push(`潮位 ${f2(z.tide)} m（≤0 才能在礁岸抓鱼贝蟹）`);
    return out;
  }

  function html(a, z, title) {
    const e = explain(a, z);
    if (!e) return '<p class="hint">先推进一步，这里就会写出这一步每个数字为什么这样变。</p>';
    const blk = (h, arr) => `<div class="xp-b"><b>${h}</b><ul>${arr.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    return `<div class="xp"><p class="hint">${esc(title || `最近 ${e.mins} 分钟`)}${z.doing ? `，正在：${esc(z.doing)}` : ''}。数字全部由规则算出，AI 管不着。</p>
      ${blk('💧 水', e.water)}${blk('🍚 能量', e.energy)}${blk('🌡 体温', e.heat)}${blk('😮‍💨 疲劳与行动', e.other)}${blk('🌦 天气与水源', e.world)}
      <p class="hint">角色读到的只是感觉：“${esc(z.feel)}”</p></div>`;
  }

  /* ---------- 单局页用：每个求生者保留最近 5 张快照 ---------- */
  const rings = new Map();
  function record(world) { for (const s of world.survivors) { const r = rings.get(s.id) || []; if (!r.length || r[r.length - 1].hour !== world.island.hour) r.push(snap(world, s)); while (r.length > 5) r.shift(); rings.set(s.id, r); } }
  function reset() { rings.clear(); }
  function cardHtml(s) {
    const r = rings.get(s.id) || [];
    if (r.length < 2) return html(null, null);
    const last = html(r[r.length - 2], r[r.length - 1], '最近 15 分钟');
    const hour = r.length >= 5 ? `<details><summary>看最近 1 小时合计</summary>${html(r[0], r[r.length - 1], '最近 1 小时')}</details>` : '';
    return last + hour;
  }

  G.SimExplain = { snap, explain, html, record, reset, cardHtml, sourceZh, ACTION_ZH, STRATEGY_ZH, PARAM_ZH, SYSTEM_ZH, paramZh };
})(globalThis);
