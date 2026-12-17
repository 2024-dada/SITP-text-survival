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

  /* sim-rules-2.0：身体换成 Olorua 身体模型 v1（sim/body.js + sim/body_v1_core.js）。
     这里只留网站这一侧还在用的几个参数；身体模型本身的全部参数、公式和出处见 BodyV1Core.V1_CHANGES（规则页“身体模型 v1”表）。
     1.x 的糖原/储备、基础失水、出汗系数、疲劳点数、体温平衡式等参数已停用并删除（可在 git 历史 v6.4 及以前找回）。 */
  const BODY = {
    body_mass_kg: P(72, 'kg', '模拟设定', '身体模型 v1 档案：18 岁男性，178 cm、72 kg（身体组人体数据包 v0.1）'),
    water_impair_pct: P(2, '%体重', '一般参考', '失水约体重 2% 起体能开始下降（ACSM 立场声明，Sawka 等 2007）；行动能力系数从这里开始降'),
    water_severe_pct: P(10, '%体重', '一般参考', '失水约体重 10%：严重脱水，行动能力降到一半'),
    water_lethal_pct: P(12, '%体重', '一般参考', '失水达体重 12% 判死亡（规则 renal_dehydration；教科书常称 11–12% 不可存活）'),
    core_hypo_impair_c: P(35.0, '℃', '一般参考', '低于35℃为低体温，行动能力 ×0.6'),
    core_hyper_impair_c: P(39.5, '℃', '一般参考', '高于约39.5℃热应激明显，行动能力 ×0.6（≥40℃ 中暑倒下、≥41℃ 连续 10 分钟热射病死亡由身体模型规则判定）'),
    wet_gain_h: P(0.6, '1/h', '模拟设定', '淋雨时全身湿润度每小时增加（树冠下减半）'),
    wet_dry_h: P(0.25, '1/h', '模拟设定', '无雨时每小时变干'),
    humidity_rh: P('底板日均值 ±13%', '%', '模拟设定', '代理数据：2.3 起取天气底板的日平均相对湿度（附近站与 ERA5 订正，非本岛实测），下午 14 时最低、清晨最高，振幅 13% 为模拟设定；下雨时不低于 95%'),
    wind_m_s: P('底板日均风速 / 遮蔽处×0.36', 'm/s', '模拟设定', '代理数据：2.3 起取天气底板的开阔海岸日平均风速（ERA5 10 m 风）；树林等遮蔽处乘 0.36（底板参考表 Lakeba 站/ERA5 月比值 0.34–0.39 的中间值）'),
    solar_w: P('200×sin(高度)×(1−0.75×云量)', 'W', '模拟设定', '白天不在树林时身体吸收的日晒热量；晴天正午站立者约 100–250 W 的量级')
  };

  /* 活动强度（MET）。1 MET≈静坐代谢。 */
  const MET = {
    sleep: P(0.95, 'MET', '一般参考', '睡眠'),
    rest: P(1.3, 'MET', '一般参考', '坐着休息'),
    walk_base: P(3.5, 'MET', '一般参考', '平地步行（Compendium 2011/2024：平地 2.8–3.2 mph 约 3.5 MET；2.3.4 前为 3.0）'),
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
    /* v5.7 按成熟度区分（Appaiah 等 2014，J Food Sci Technol 52:5196，表1：嫩椰 TC2 椰水 308 g、鲜肉 142 g；成熟椰 椰水 117 g、果肉 330 g，水和肉成对取自同一组样本）。
       1 g 椰水按 1 mL 计。样本来自印度、未注明月龄，不是本岛实测；斯里兰卡饮用椰 6/7/8 个月椰水约 0.29/0.38/0.47 L，品种间趋势不一致。 */
    coconut_young: { per: 1, water_L: 0.31, meat_kg: 0.14, kcal_key: 'coconut_young_meat_kcal_kg', minutes: 15, note: '嫩椰：水多肉少，肉的热量低' },
    coconut: { per: 1, water_L: 0.2, meat_kg: 0.33, kcal_key: 'coconut_meat_kcal_kg', minutes: 15, note: '老椰（成熟）：水少肉多；椰子水原为 0.12 L（Appaiah 2014 表1），组长 12-17 定为 0.2 L（模拟设定）；开椰耗时为模拟设定；无石块时成功率降低' },
    /* 0.5 kg 原鱼 → 0.25 kg 鱼肉（R05）。 */
    raw_fish: { per: 0.5, meat_kg: 0.25, kcal_key: 'fish_kcal_kg', minutes: 15 },
    /* 每个贝类 0.03 kg 净肉（R06）。 */
    shellfish: { per: 1, meat_kg: 0.03, kcal_key: 'shellfish_kcal_kg', minutes: 5 },
    /* 每个甲壳类 0.05 kg 净肉（R07）。 */
    crab: { per: 1, meat_kg: 0.05, kcal_key: 'crab_kcal_kg', minutes: 5 }
  };

  /* sim-rules-2.1：吃喝效果的个体波动（组长 2026-12-06、12-07、12-13 要求）。
     每个椰果、每份鱼贝蟹、每一口喝水都按种子各抽一个系数 1 ± frac（均匀分布），同一种子结果可复现。
     乘在上面 EAT 的平均值（以及按局随机的椰水量缩放）之上；平均值不变，只是每次不一样。 */
  const VARY = {
    coconut_water: P(0.25, '±比例', '模拟设定', '每个椰果的椰子水 ×0.75–1.25。量级参考：斯里兰卡饮用椰 6/7/8 个月椰水约 0.29/0.38/0.47 L，约为中值 ±24%；同一棵树不同果的差异无本岛资料'),
    coconut_meat: P(0.2, '±比例', '模拟设定', '每个椰果的椰肉 ×0.8–1.2（果实大小差异，无本岛资料）'),
    animal_meat: P(0.2, '±比例', '模拟设定', '每份鱼、每个贝、每只蟹的可食肉 ×0.8–1.2（个体大小差异，无本岛资料）'),
    drink_sip: P(0.2, '±比例', '模拟设定', '一次饮水动作最多喝下的量 0.5 L ×0.8–1.2（实际不超过水源存量）'),
    distill: P(0.3, '±比例', '模拟设定', '2.2：每次蒸馏得到的淡水 ×0.7–1.3（火候、石块、风）')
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
    max_rest_hours: P(8, 'h', '模拟设定', '单次休息/睡觉最长时长'),
    /* 2.2：蒸馏海水（组长 2026-12-13 要求）。岛上没有锅和塑料布，只能用“热石法”：在海边生火烧石块，把烧红的石块丢进盛海水的椰壳/石坑里煮，
       水汽用纤维团盖住吸收、拧出淡水，当场喝掉。 */
    distill_wood_kg: P(1, 'kg', '模拟设定', '蒸馏一次烧掉的枯木'),
    distill_fiber_kg: P(0.1, 'kg', '模拟设定', '蒸馏一次用掉的引火纤维（失败也会用掉）'),
    distill_hours: P(1, 'h', '模拟设定', '蒸馏一次耗时（生火、烧石、煮、拧）；生火失败只花 30 分钟'),
    distill_yield_L: P(0.2, 'L', '模拟设定', '每次得到的淡水。估算：蒸发 1 L 水约需 2.6 MJ；1 kg 干木约 15 MJ，明火经石块传给水的效率按约 10–15%，可蒸发约 0.6–0.9 L；纤维团能收回的水汽按约 25–35% → 约 0.2 L。没有实测资料'),
    distill_fire_success: P(0.6, '1', '模拟设定', '徒手钻木（弓钻）在干燥时一次生火成功的概率；无依据'),
    distill_fire_success_rain: P(0.2, '1', '模拟设定', '下雨时生火成功的概率（柴和引火物受潮）；无依据'),
    distill_shore_m: P(25, 'm', '模拟设定', '离岸线多近才能取海水蒸馏')
  };

  /* 模型假设与口径（v5.6，依据 2026-12-01 规则审查）：显示在规则页、复盘报告和导出里，避免把模拟值当成事实。 */
  const ASSUMPTIONS = {
    clock: '模拟时钟＝岛上当地太阳时：第 0 小时是第 1 天 09:00，每步 15 分钟；太阳高度按这个钟算（12:00 太阳最高）。程序内部用一个标着 UTC 的日期对象存储，那只是容器，不是真实世界时间，没有做时区或经度换算。',
    tide: '潮位是周期 12.42 小时、振幅 0.5 米、相位固定的模拟潮位，不是 Olorua 潮汐预报；“潮位≤0 才能采礁岸”的 0 是模拟零点，不是实测礁面高程。',
    movement: '走路按每 5 米一段、用走到那里时的天气算步速和摔倒风险；途中每 15 分钟更新一次位置（别人看见的、身体所处天气都按途中位置），到达时才记入走过的距离。',
    info: '求生者只能看到别人此刻的位置和正在做的事，不知道别人要去哪；两人同一时刻互相走近时按物理结果在中间会合。',
    body: '身体用 Olorua 身体模型 v1（sim-rules-2.0 起）：在身体组人体数据包 v0.1 的 10 个系统公式上按文献改了 16 处（运动供氧、全身体液与血钠、湿度限制出汗、吸热与日晒、Gagge 两节点体温调节、能量与饥饿、劳累、睡眠、受伤），每 5 分钟一轮，32 条阈值规则判定死亡或“倒下”（中暑 ≥40℃、困到撑不住、力竭时被迫休息，正在做的事被打断）。出处多为 AI 检索整理、组内尚未核对原文；湿度、风速、日晒、体脂、吸收速度、恢复速度等是我们的设定。它比 1.x 的简化模型更接近生理常识，但仍不是临床模型，不能当成真实的存活时间。',
    calendar: '开局日期（sim-rules-2.0 起）按种子在一年 365 天里抽，时刻仍是当地 09:00；雨日平移 ±2 天、年雨量 ×0.8–1.2。1.x 所有局都在 2027-05-01 开局。',
    not_modelled: ['生食鱼贝蟹的致病风险和热带鱼毒素（当前风险记为 0，结果偏乐观）', '岩池水、雨水等原水的水质和致病风险', '短时间大量饮水和电解质', '伤口感染与伤情类别', '背包负重', '昼夜节律（只模拟了睡眠压力，没有生物钟）', '胃容量（一次吃得再多也只是慢慢吸收）', '椰果只分嫩/老两档，每个椰果的水、肉再按种子 ±25%/±20% 波动（真实成熟度连续变化，各地点比例是随机设定）'],
    calibration: '采集成功率、产量、生态库存与再生、天气与潮汐参数都是模拟设定或区域代理数据，不是本岛测量；数值校准待岛屿组、身体组确认。'
  };

  G.SimRules = { BODY, MET, FOOD, HARVEST, ITEMS, RESOURCE_ITEM, EAT, VARY, ACTION, ASSUMPTIONS, version: 'sim-rules-2.3.4' }; // 2.3.4（12-17 夜，科学性审查采纳）：平地步行 3.0→3.5 MET；岩池、集雨器蒸发按参考蒸散重算（0.02→0.14、0.05→0.45 L/天）；集雨器接雨乘收集效率 0.8（0.35→0.28 L/mm）。2.3.3： 2.3.3（12-17 夜，日记复查）：旧格式做物品/接雨改按效果基、嫩椰劈开按嫩椰算、石刀可当石块、已有工具不重做、吃按要的量向上取整、采椰果取整。 2.3.2：老椰椰子水 0.12→0.2 L、底板开阔处风速 ×0.6（组长 12-17 定），集雨器按实际选址建造和接雨，地点标签改为“有集雨器的地方”（改动记录第 39 条）； // 2.3.1：就地进食先采集、清晨判定等（第 34 条）； 2.3：天气换成组员做的 4 套全年天气底板，每局按种子随机选一套；湿度、风速也取自底板（改动记录第 33 条）； // 2.2：新增蒸馏海水（热石法）； // 2.1：每个椰果、每份食物、每口水的效果按种子波动（VARY）； // 2.0：身体换成 Olorua 身体模型 v1（sim/body.js），开局日期按种子随机；与 1.x 的局不能混训
})(globalThis);
