/* 多人生存模拟：身体与行动规则参数表。
   每个参数都带 kind（来源类别）和 note（依据或限制）。
   kind 取值：
     岛屿数据   —— 直接取自 data.js / 规则.md 的岛屿组现有设定（本身也可能是标注过的模拟设定）
     一般参考   —— 一般生理/营养/步行规律，不是 Olorua 本岛测量
     模拟设定   —— 为让实验能跑起来而设的值，未经本岛或身体组校准，待组内确认
   程序只读 value；改参数请改这里，并同步说明。 */
(function (G) {
  'use strict';
  const P = (value, unit, kind, note) => ({ value, unit, kind, note });

  const BODY = {
    body_mass_kg: P(70, 'kg', '模拟设定', '统一的成人体重假设；身体组可替换'),
    bmr_kcal_h: P(70, 'kcal/h', '一般参考', '约1680 kcal/日静息代谢，成人一般量级'),
    glycogen_max_kcal: P(1800, 'kcal', '一般参考', '肝+肌糖原约400–500 g×4 kcal/g 的一般量级'),
    glycogen_start_kcal: P(1500, 'kcal', '模拟设定', '开局时已吃过一顿的假设'),
    reserve_start_kcal: P(80000, 'kcal', '模拟设定', '可动员脂肪/蛋白储备；约10 kg脂肪×7700 kcal/kg 的量级'),
    absorb_kcal_h: P(300, 'kcal/h', '模拟设定', '进食后热量进入身体的速度上限'),
    water_base_loss_L_h: P(0.09, 'L/h', '模拟设定', '待校准的初始情景值：静息时尿液+不显性失水约2.2 L/日（成人尿量研究均值约2.2 L/日、个体差异很大，不能直接当荒岛失水）'),
    water_base_min_frac: P(0.65, '1', '模拟设定', '缺水后尿量下降：失水达到“开始影响行动”的量时，基础失水降到原来的65%（约相当于尿量减半），中间线性过渡；无文献可直接换算'),
    sweat_coeff_L_h: P(0.012, 'L/(h·MET·℃)', '模拟设定', '设定，无依据：气温超过24℃后出汗随活动强度和气温线性增加。热带作业、高温运动研究的出汗约0.84–0.98 L/h，但那是特定活动下的量，不能反推这个系数；待按休息/轻/重活动分别校准'),
    sweat_ref_c: P(24, '℃', '模拟设定', '开始明显出汗的参考气温'),
    water_impair_L: P(1.4, 'L', '一般参考', '失水约体重2%时行动能力开始下降'),
    water_severe_L: P(7.0, 'L', '一般参考', '失水约体重10%：严重脱水（WHO 临床分级），行动能力大幅下降，但不等于必然死亡'),
    water_lethal_L: P(10.5, 'L', '模拟设定', '设定：失水约体重15%判定死亡。文献没有统一致死值，待身体组按生理模型确定'),
    fatigue_awake_h: P(2.2, '点/h', '模拟设定', '清醒状态下疲劳累积（0–100刻度）'),
    fatigue_met_h: P(1.5, '点/(h·MET)', '模拟设定', '活动强度超过1.5 MET 的部分额外累积疲劳'),
    fatigue_rest_h: P(-4.0, '点/h', '模拟设定', '休息时疲劳下降'),
    fatigue_sleep_h: P(-11.0, '点/h', '模拟设定', '睡眠时疲劳下降'),
    fatigue_collapse: P(100, '点', '模拟设定', '疲劳到顶时强制倒下休息，行动失败'),
    core_tau_h: P(1.0, 'h', '模拟设定', '核心体温向平衡温度靠拢的时间常数'),
    core_met_gain_c: P(0.3, '℃/MET', '模拟设定', '活动产热使平衡体温升高'),
    core_heat_gain_c: P(0.06, '℃/(℃·MET)', '模拟设定', '气温超过30℃时高温叠加'),
    core_wet_cool_c: P(0.18, '℃/℃', '模拟设定', '全身湿透时，气温每低于26℃一度带走的平衡体温'),
    core_dehyd_gain_c: P(0.12, '℃/L', '模拟设定', '活动中每失水1 L 平衡体温额外升高'),
    core_hypo_impair_c: P(35.0, '℃', '一般参考', '低于35℃为低体温'),
    core_hyper_impair_c: P(39.5, '℃', '一般参考', '高于约39.5℃热应激明显'),
    core_hypo_lethal_c: P(30.0, '℃', '模拟设定', '低于此值视为致死'),
    core_hyper_lethal_c: P(42.0, '℃', '模拟设定', '高于此值视为致死'),
    wet_gain_h: P(0.6, '1/h', '模拟设定', '淋雨时全身湿润度每小时增加（树冠下减半）'),
    wet_dry_h: P(0.25, '1/h', '模拟设定', '无雨时每小时变干'),
    injury_heal_h: P(0.5, '点/h', '模拟设定', '伤情每小时自然恢复'),
    injury_lethal: P(100, '点', '模拟设定', '伤情到100视为致死')
  };

  /* 活动强度（MET）。1 MET≈静坐代谢。 */
  const MET = {
    sleep: P(0.95, 'MET', '一般参考', '睡眠'),
    rest: P(1.3, 'MET', '一般参考', '坐着休息'),
    walk_base: P(3.0, 'MET', '一般参考', '平地步行'),
    walk_slope: P(12, 'MET/坡度', '模拟设定', '上坡每1的坡度增加的强度'),
    forage_land: P(3.0, 'MET', '一般参考', '弯腰拾取、搬运'),
    forage_shore: P(4.0, 'MET', '模拟设定', '礁岸徒手抓取'),
    craft: P(2.5, 'MET', '一般参考', '手工制作'),
    eat: P(1.5, 'MET', '一般参考', '坐着进食')
  };

  /* 食物热量（每 kg 可食部分）。均为一般营养参考，不是本岛样品分析。 */
  const FOOD = {
    coconut_meat_kcal_kg: P(3540, 'kcal/kg', '一般参考', '生椰肉（成熟）约354 kcal/100 g'),
    coconut_young_meat_kcal_kg: P(1570, 'kcal/kg', '模拟设定', '嫩椰肉：按干物质比例由成熟椰肉折算（Appaiah 等 2014 表2：嫩椰肉含水78.2%、成熟椰肉51.0%，干基脂肪50.2% vs 54.5%），354×21.8/49≈157 kcal/100 g；推算值，非实测'),
    coconut_water_kcal_L: P(190, 'kcal/L', '一般参考', '椰子水约19 kcal/100 mL'),
    fish_kcal_kg: P(1000, 'kcal/kg', '一般参考', '生鱼肉约80–120 kcal/100 g，取中值'),
    shellfish_kcal_kg: P(800, 'kcal/kg', '一般参考', '生贝肉约70–90 kcal/100 g'),
    crab_kcal_kg: P(900, 'kcal/kg', '一般参考', '生蟹肉约80–100 kcal/100 g'),
    raw_risk: P(0, '—', '模拟设定', '未模拟：生食鱼贝蟹的致病风险和热带鱼毒素、原水水质都没有建模（记为 0 不代表安全），结果偏乐观')
  };

  /* 采集规则：每次产量、每日上限取自 data.js pools.harvest 文本（岛屿数据）；
     成功率、耗时为模拟设定。 */
  const HARVEST = {
    R01: { label: '枯木', yield: 1, dayCap: 5, success: 0.95, minutes: 15, met: 'forage_land', yieldKind: '岛屿数据', successKind: '模拟设定' },
    R02: { label: '草叶纤维', yield: 0.5, dayCap: 2, success: 0.95, minutes: 15, met: 'forage_land', yieldKind: '岛屿数据', successKind: '模拟设定' },
    R03: { label: '椰果', yield: 1, dayCap: null, success: 0.7, minutes: 30, met: 'forage_land', yieldKind: '岛屿数据', successKind: '模拟设定，无依据（徒手够取掉落或低处果；没有同条件的成功率资料）' },
    R05: { label: '鱼', yield: 0.5, dayCap: null, success: 0.2, minutes: 60, met: 'forage_shore', yieldKind: '岛屿数据', successKind: '模拟设定，无依据（徒手；FAO 太平洋浅礁手线钓 0.4–3.5 kg/h 不能换算成徒手成功率）', shore: true },
    R06: { label: '贝类', yield: 2, dayCap: 6, success: 0.75, minutes: 30, met: 'forage_shore', yieldKind: '岛屿数据', successKind: '模拟设定，无依据（成功率、日上限、每个净肉量都无可换算资料）', shore: true },
    R07: { label: '小型甲壳类', yield: 1, dayCap: 4, success: 0.45, minutes: 30, met: 'forage_shore', yieldKind: '岛屿数据', successKind: '模拟设定，无依据（需先定蟹种、大小、工具）', shore: true },
    R09: { label: '石块', yield: 1, dayCap: null, success: 1, minutes: 15, met: 'forage_land', yieldKind: '岛屿数据', successKind: '模拟设定' },
    R10: { label: '空壳碎屑', yield: 0.5, dayCap: null, success: 1, minutes: 15, met: 'forage_land', yieldKind: '岛屿数据', successKind: '模拟设定' }
    /* R04 山羊、R08 陆鸟：没有工具和火，当前不开放猎取。 */
  };

  /* 物品：采集得到的原料；可食部分按 data.js 的转换规则（岛屿数据）。 */
  const ITEMS = {
    coconut: { name: '椰果', unit: '个', from: 'R03' },
    raw_fish: { name: '生鱼', unit: 'kg', from: 'R05' },
    shellfish: { name: '贝类', unit: '个', from: 'R06' },
    crab: { name: '小型甲壳类', unit: '个', from: 'R07' },
    wood: { name: '枯木', unit: 'kg', from: 'R01' },
    fiber: { name: '草叶纤维', unit: 'kg', from: 'R02' },
    stone: { name: '石块', unit: 'kg', from: 'R09' },
    shell_debris: { name: '空壳碎屑', unit: 'kg', from: 'R10' }
  };
  const RESOURCE_ITEM = Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [v.from, k]));

  const EAT = {
    /* 开1个椰果：液体0.50 L（2026-11-30 组长核对后由0.30改为0.50）、果肉0.15 kg（data.js R03 harvest 文本）。 */
    /* v5.7 按成熟度区分（Appaiah 等 2014，J Food Sci Technol 52:5196，表1：嫩椰 TC2 椰水 308 g、鲜肉 142 g；成熟椰 椰水 117 g、果肉 330 g，水和肉成对取自同一组样本）。
       1 g 椰水按 1 mL 计。样本来自印度、未注明月龄，不是本岛实测；斯里兰卡饮用椰 6/7/8 个月椰水约 0.29/0.38/0.47 L，品种间趋势不一致。 */
    coconut_young: { per: 1, water_L: 0.31, meat_kg: 0.14, kcal_key: 'coconut_young_meat_kcal_kg', minutes: 15, note: '嫩椰：水多肉少，肉的热量低' },
    coconut: { per: 1, water_L: 0.12, meat_kg: 0.33, kcal_key: 'coconut_meat_kcal_kg', minutes: 15, note: '老椰（成熟）：水少肉多；开椰耗时为模拟设定；无石块时成功率降低' },
    /* 单人页不区分成熟度：取嫩椰、老椰的平均。 */
    coconut_mixed: { per: 1, water_L: 0.215, meat_kg: 0.196, kcal_key: 'coconut_meat_kcal_kg', minutes: 15, note: '单人页：嫩椰与老椰平均（肉按热量折成老椰肉当量）' },
    /* 0.5 kg 原鱼 → 0.25 kg 鱼肉（R05）。 */
    raw_fish: { per: 0.5, meat_kg: 0.25, kcal_key: 'fish_kcal_kg', minutes: 15 },
    /* 每个贝类 0.03 kg 净肉（R06）。 */
    shellfish: { per: 1, meat_kg: 0.03, kcal_key: 'shellfish_kcal_kg', minutes: 5 },
    /* 每个甲壳类 0.05 kg 净肉（R07）。 */
    crab: { per: 1, meat_kg: 0.05, kcal_key: 'crab_kcal_kg', minutes: 5 }
  };

  const ACTION = {
    open_coconut_no_stone_success: P(0.5, '1', '模拟设定', '手边没有石块时开椰成功率'),
    coconut_young_frac: { value: [0.2, 0.8], unit: '1', kind: '模拟设定', note: '每个椰果地点里嫩椰所占比例，按种子在此范围内抽取；采到的每个椰果按这个比例决定是嫩是老。本岛实际成熟度分布无依据' },
    drink_L_per_15min: P(0.5, 'L/15min', '模拟设定', '一次饮水动作最多喝下的量'),
    move_max_hours: P(2, 'h', '模拟设定', '单次移动最长时长，超出则走到一半停下重新决策'),
    move_night_factor: P(0.45, '1', '模拟设定', '夜间步速系数'),
    move_rain_factor: P(0.85, '1', '模拟设定', '降雨时步速系数'),
    move_surface: { value: { shore: 0.85, scrub: 0.8, woodland: 0.7, open: 0.9 }, unit: '1', kind: '模拟设定', note: '地表/植被对步速的系数' },
    fall_prob_per_100m: P(0.003, '1/100m', '模拟设定', '平地白天干燥时每100米摔倒概率；湿滑×3，夜间×3'),
    fall_injury: P(25, '点', '模拟设定', '一次摔倒的伤情'),
    shore_fail_wet: P(0.3, '1', '模拟设定', '单人页：礁岸采集失手时全身湿润度增加量'),
    collector_wood_kg: P(3, 'kg', '模拟设定', '搭集雨器所需枯木'),
    collector_fiber_kg: P(2, 'kg', '模拟设定', '搭集雨器所需纤维'),
    collector_hours: P(3, 'h', '模拟设定', '搭集雨器耗时'),
    hear_day_m: P(40, 'm', '模拟设定', '白天能听清说话的距离'),
    hear_rain_m: P(15, 'm', '模拟设定', '下雨时能听清说话的距离'),
    see_person_day_m: P(120, 'm', '模拟设定', '白天能看见另一个人的距离（还需视线不被挡）'),
    see_person_night_m: P(10, 'm', '模拟设定', '夜间能察觉另一个人的距离'),
    give_m: P(5, 'm', '模拟设定', '递交物品的最大距离'),
    max_rest_hours: P(8, 'h', '模拟设定', '单次休息/睡觉最长时长')
  };

  /* 模型假设与口径（v5.6，依据 2026-12-01 规则审查）：显示在规则页、复盘报告和导出里，避免把模拟值当成事实。 */
  const ASSUMPTIONS = {
    clock: '模拟时钟＝岛上当地太阳时：第 0 小时是第 1 天 09:00，每步 15 分钟；太阳高度按这个钟算（12:00 太阳最高）。程序内部用一个标着 UTC 的日期对象存储，那只是容器，不是真实世界时间，没有做时区或经度换算。',
    tide: '潮位是周期 12.42 小时、振幅 0.5 米、相位固定的模拟潮位，不是 Olorua 潮汐预报；“潮位≤0 才能采礁岸”的 0 是模拟零点，不是实测礁面高程。',
    movement: '走路按每 5 米一段、用走到那里时的天气算步速和摔倒风险；途中每 15 分钟更新一次位置（别人看见的、身体所处天气都按途中位置），到达时才记入走过的距离。',
    info: '求生者只能看到别人此刻的位置和正在做的事，不知道别人要去哪；两人同一时刻互相走近时按物理结果在中间会合。',
    body: '身体模型（统一体重 70 kg、失水 7 L（10%）为严重脱水、10.5 L（15%）判定死亡、体温 30/42 ℃即死亡、糖原先耗完再动用储备等）是固定设定，未经身体组校准，只能用于比较不同策略，不能当成真实的存活时间。',
    not_modelled: ['生食鱼贝蟹的致病风险和热带鱼毒素（当前风险记为 0，结果偏乐观）', '岩池水、雨水等原水的水质和致病风险', '短时间大量饮水和电解质', '伤口感染与伤情类别', '背包负重', '睡眠质量与昼夜节律', '椰果只分嫩/老两档（真实成熟度连续变化，各地点比例是随机设定）'],
    calibration: '采集成功率、产量、生态库存与再生、天气与潮汐参数都是模拟设定或区域代理数据，不是本岛测量；数值校准待岛屿组、身体组确认。'
  };

  G.SimRules = { BODY, MET, FOOD, HARVEST, ITEMS, RESOURCE_ITEM, EAT, ACTION, ASSUMPTIONS, version: 'sim-rules-1.3' };
})(globalThis);
