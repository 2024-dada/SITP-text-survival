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
    humidity_rh: P('局地相对湿度', '%', '模拟设定', '中心格点水汽压与 1.5 米局地气温换算'),
    wind_m_s: P('2 米风', 'm/s', '模拟设定', '10 米区域风经地形与树冠修正一次'),
    solar_w: P('短波辐射 × 0.20 m²', 'W', '模拟设定', '林地和棚下直晒按零计，0.20 m² 为有效吸收投影面积'),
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
    crab_kcal_kg: P(900, 'kcal/kg', '一般参考', '生蟹肉约80–100 kcal/100 g；出处：USDA FoodData Central FDC ID 174204（Crustaceans, crab, blue, raw，https://fdc.nal.usda.gov/fdc-app.html#/food-details/174204/nutrients ：每100 g可食部 87 kcal、蛋白 18.06 g、脂肪 1.08 g、水分 79.1 g）及 FAO/SPC《The Pacific Islands Food Composition Tables》第2版（2004，https://www.fao.org/4/y5483e/y5483e00.htm ，J005/J047 熟蟹肉 102–109 kcal/100 g）；陆蟹与寄居蟹沿用此项，本岛蟹种实测营养待查'),
    /* 2.4.0（12-18，组长：猎奇食物“都可以加，越丰富越好，获取不那么容易”）。概率和数量均为模拟设定；热量与营养标明权威数据库出处，无对应物种条目的标明待查。 */
    snail_kcal_kg: P(900, 'kcal/kg', '一般参考', '出处：USDA FoodData Central FDC ID 167744（Mollusks, snail, raw，https://fdc.nal.usda.gov/fdc-app.html#/food-details/167744/nutrients ：每100 g可食生肉 90 kcal、蛋白 16.1 g、脂肪 1.4 g、水分 79.2 g）；本岛陆生蜗牛具体种属与营养待查，以食用蜗牛生肉作一般参考'),
    grub_kcal_kg: P(1500, 'kcal/kg', '模拟设定', '文献范围参考：FAO Forestry Paper 171（Van Huis 等 2013，《Edible insects: future prospects for food and feed security》，https://www.fao.org/3/i3253e/i3253e.pdf 第6章）及 FAO/INFOODS BioFoodComp（https://www.fao.org/infoods/infoods/food-biodiversity/en/ ），棕榈象甲（Rhynchophorus spp.）与犀角甲（Oryctes spp.）幼虫鲜重约 180–310 kcal/100 g（随虫种、龄期及50%–70%含水量波动很大）；本岛朽木甲虫具体种属与实测营养待查，程序暂取保守模拟设定值 1500 kcal/kg'),
    termite_kcal_kg: P(1500, 'kcal/kg', '模拟设定', '文献范围参考：白蚁营养随品级悬殊——有翅繁殖蚁（Macrotermes spp.，FAO Forestry Paper 171，https://www.fao.org/3/i3253e/i3253e.pdf ）鲜重约 340–500+ kcal/100 g（蛋白约 20–36 g、脂肪约 28–45 g）；朽木工蚁（Nasutitermes spp.，Oyarzun 等 1996，干物质 25%、粗蛋白 67% DM、脂肪 2% DM）折鲜重约 70–80 kcal/100 g（蛋白约 16.7 g、脂肪约 0.5 g、水分约 75 g）；本岛朽木白蚁具体种属与品级营养数据待查，程序暂取模拟设定值 1500 kcal/kg'),
    lizard_kcal_kg: P(1100, 'kcal/kg', '模拟设定', '待查：已查 USDA FoodData Central 与 FAO/SPC《The Pacific Islands Food Composition Tables》第2版（2004）均无石龙子（Scincidae）/壁虎（Gekkonidae）条目，权威热量与营养数据留空待查；程序运行暂用模拟设定占位值 1100 kcal/kg（仅参照新热带大型爬行类绿鬣蜥生肉文献约 115–120 kcal/100 g 量级，非石龙子实测）'),
    egg_kcal_kg: P(1430, 'kcal/kg', '一般参考', '出处：USDA FoodData Central FDC ID 171287（Egg, whole, raw, fresh，https://fdc.nal.usda.gov/fdc-app.html#/food-details/171287/nutrients ：每100 g可食全蛋 143 kcal、蛋白 12.56 g、脂肪 9.51 g、水分 76.15 g）；本岛野鸟蛋种类未知、实测成分待查，以生全鸡蛋作一般参考代理'),
    goat_offal_kcal_kg: P(1250, 'kcal/kg', '一般参考', '出处：USDA FoodData Central（https://fdc.nal.usda.gov/ ，无单独生山羊内脏条目，以绵羊/羔羊生内脏 Lamb, variety meats and by-products, raw 作一般参考代理：肝 FDC ID 172531 为 139 kcal/100 g、蛋白 20.38 g、脂肪 5.02 g、水分 71.37 g；心 122 kcal/100 g、蛋白 16.56 g、脂肪 5.68 g、水分 74.6 g；肾 97 kcal/100 g、蛋白 15.74 g、脂肪 2.95 g、水分 79.2 g）；山羊专属生内脏成分待查，按心肝肾混合食用取 1250 kcal/kg（混合比例为模拟设定）'),
    /* 2026-12-23：丰富热带海岛植被（均标注为一般参考或模拟设定，不冒充本岛实测）。 */
    tuber_kcal_kg: P(1180, 'kcal/kg', '一般参考', '参照生山药/薯蓣约 118 kcal/100 g（USDA/FAO 一般参考）；本岛野生块茎物种与毒性待查'),
    wild_fruit_kcal_kg: P(430, 'kcal/kg', '一般参考', '参照生木瓜约 43 kcal/100 g（USDA 一般参考）；本岛野果种属与含水量待查'),
    seaweed_kcal_kg: P(450, 'kcal/kg', '模拟设定', '参照常见食用海藻鲜重约 40–50 kcal/100 g 量级；本岛潮间带海草种属与盐分待查'),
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
    R10: { label: '空壳碎屑', yield: 0.5, dayCap: null, success: 1, minutes: 15, met: 'forage_land', yieldKind: '岛屿数据', successKind: '模拟设定' },
    /* 2.4.0：猎奇小食物。组长 12-18 要求获取不容易：成功率低、有时间/天气条件、有的要工具。全部模拟设定。
       when：wet_or_night 下过雨（所在地点湿润指数≥0.5）、正在下雨或天黑；night 只在夜里；sun 白天且不下雨；day 白天。
       tool：要石块或硬工具（石刀、石锤、手斧、骨刀、挖掘棒、撬棍）；cost：每采一次毁掉同一地点多少枯木（朽木被砸碎，不能再当柴）。 */
    R11: { label: '蜗牛', yield: 2, dayCap: 10, success: 0.5, minutes: 30, met: 'forage_land', when: 'wet_or_night', yieldKind: '模拟设定', successKind: '模拟设定，无依据（2013 采访只说靠吃蜗牛过日子，没给数量）' },
    R12: { label: '甲虫幼虫', yield: 2, dayCap: 8, success: 0.35, minutes: 45, met: 'forage_land', tool: true, cost: { R01: 0.5 }, yieldKind: '模拟设定', successKind: '模拟设定，无依据（砸开一段朽木不一定有虫）' },
    R13: { label: '陆蟹', yield: 1, dayCap: 4, success: 0.3, minutes: 45, met: 'forage_shore', when: 'night', yieldKind: '模拟设定', successKind: '模拟设定，无依据（摸黑在岸边追蟹）' },
    R14: { label: '白蚁', yield: 0.05, dayCap: 0.3, success: 0.4, minutes: 45, met: 'forage_land', tool: true, cost: { R01: 0.2 }, yieldKind: '模拟设定', successKind: '模拟设定，无依据' },
    R15: { label: '石龙子', yield: 1, dayCap: 3, success: 0.12, minutes: 30, met: 'forage_shore', when: 'sun', yieldKind: '模拟设定', successKind: '模拟设定，无依据（徒手扑蜥蜴很难）' },
    R16: { label: '鸟蛋', yield: 1, dayCap: 4, success: 0.3, minutes: 45, met: 'forage_shore', when: 'day', yieldKind: '模拟设定', successKind: '模拟设定，无依据（要爬树找窝）' },
    /* 2026-12-23：丰富岛上热带植被与天然植物基础物资（全部模拟设定，非本岛普查）。 */
    R17: { label: '露兜树叶', yield: 2, dayCap: 12, success: 0.95, minutes: 15, met: 'forage_land', yieldKind: '模拟设定', successKind: '模拟设定（滨海长叶草本/露兜树属）' },
    R18: { label: '野生块茎', yield: 0.3, dayCap: 2, success: 0.5, minutes: 45, met: 'forage_land', tool: true, yieldKind: '模拟设定', successKind: '模拟设定（需石块或挖掘工具）' },
    R19: { label: '野生热带果', yield: 1, dayCap: 6, success: 0.65, minutes: 30, met: 'forage_land', when: 'day', yieldKind: '模拟设定', successKind: '模拟设定（白天采摘）' },
    R20: { label: '天然藤蔓', yield: 1, dayCap: 6, success: 0.85, minutes: 20, met: 'forage_land', yieldKind: '模拟设定', successKind: '模拟设定（林下攀援藤本）' },
    R21: { label: '树胶树脂', yield: 0.1, dayCap: 0.5, success: 0.45, minutes: 30, met: 'forage_land', tool: true, yieldKind: '模拟设定', successKind: '模拟设定（需石块或刀具刮取）' },
    R22: { label: '沿岸海草', yield: 0.3, dayCap: 1.5, success: 0.75, minutes: 30, met: 'forage_shore', shore: true, yieldKind: '模拟设定', successKind: '模拟设定（白天退潮礁岸捞取）' },
    /* 2026-12-23（sim-rules-2.8.0，组长拍板）：完整大贝壳与黏土，均标模拟设定。 */
    R23: { label: '完整大贝壳', yield: 1, dayCap: 3, success: 0.65, minutes: 20, met: 'forage_shore', shore: true, yieldKind: '模拟设定', successKind: '模拟设定（白天退潮礁岸捡拾）' },
    R24: { label: '黏土', yield: 0.5, dayCap: 3, success: 0.7, minutes: 30, met: 'forage_land', tool: true, yieldKind: '模拟设定', successKind: '模拟设定（需石块或挖掘工具）' }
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
    shell_debris: { name: '空壳碎屑', unit: 'kg', from: 'R10' },
    snail: { name: '蜗牛', unit: '个', from: 'R11' },
    grub: { name: '甲虫幼虫', unit: '条', from: 'R12' },
    land_crab: { name: '陆蟹', unit: '只', from: 'R13' },
    termite: { name: '白蚁', unit: 'kg', from: 'R14' },
    lizard: { name: '石龙子', unit: '只', from: 'R15' },
    bird_egg: { name: '鸟蛋', unit: '个', from: 'R16' },
    pandanus_leaf: { name: '露兜树叶', unit: '片', from: 'R17' },
    wild_tuber: { name: '野生块茎', unit: 'kg', from: 'R18' },
    wild_fruit: { name: '野生热带果', unit: '个', from: 'R19' },
    vine: { name: '天然藤蔓', unit: '根', from: 'R20' },
    resin: { name: '树胶树脂', unit: 'kg', from: 'R21' },
    seaweed: { name: '沿岸海草', unit: 'kg', from: 'R22' },
    large_shell: { name: '完整大贝壳', unit: '个', from: 'R23' },
    clay: { name: '黏土', unit: 'kg', from: 'R24' }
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
    crab: { per: 1, meat_kg: 0.05, kcal_key: 'crab_kcal_kg', minutes: 5 },
    /* 2.4.0：每份可食净重与进食耗时均为模拟设定（本岛个体大小无实测资料）。 */
    snail: { per: 1, meat_kg: 0.01, kcal_key: 'snail_kcal_kg', minutes: 3, note: '每个可食净肉 0.01 kg 为模拟设定（本岛蜗牛个体大小无资料）' },
    grub: { per: 1, meat_kg: 0.012, kcal_key: 'grub_kcal_kg', minutes: 2, note: '每条可食重 0.012 kg 为模拟设定（量级参考末龄椰子犀角甲幼虫体长约 10 cm，无本岛称重）' },
    land_crab: { per: 1, meat_kg: 0.04, kcal_key: 'crab_kcal_kg', minutes: 5, note: '每只可食净肉 0.04 kg 为模拟设定（本岛陆蟹/寄居蟹大小无资料）' },
    termite: { per: 0.05, meat_kg: 0.05, kcal_key: 'termite_kcal_kg', minutes: 5, note: '每份 0.05 kg 为模拟设定（本岛蚁巢采获量无资料）' },
    lizard: { per: 1, meat_kg: 0.008, kcal_key: 'lizard_kcal_kg', minutes: 5, note: '每只可食净肉 0.008 kg 为模拟设定（本岛石龙子/壁虎个体大小无资料）' },
    bird_egg: { per: 1, meat_kg: 0.04, kcal_key: 'egg_kcal_kg', minutes: 2, note: '每个可食蛋液 0.04 kg 为模拟设定（参考小型海鸟/陆鸟蛋约 20–60 g，无本岛鸟种区分）' },
    wild_tuber: { per: 0.3, meat_kg: 0.25, kcal_key: 'tuber_kcal_kg', minutes: 10, note: '每份 0.3 kg 块茎去皮可食约 0.25 kg 为模拟设定；生熟毒性差异未建模' },
    wild_fruit: { per: 1, water_L: 0.12, meat_kg: 0.25, kcal_key: 'wild_fruit_kcal_kg', minutes: 5, note: '每个野果含水分 0.12 L、果肉 0.25 kg 为模拟设定（参考小型木瓜/海岛果）' },
    seaweed: { per: 0.3, meat_kg: 0.3, kcal_key: 'seaweed_kcal_kg', minutes: 5, note: '每份 0.3 kg 鲜海草为模拟设定；盐分与种属安全性未建模' }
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
    distill_shore_m: P(25, 'm', '模拟设定', '离岸线多近才能取海水蒸馏'),
    /* 2.4.0：被卡住的山羊（依据：2013 采访第 5 页，约第 43 天一只吃树叶的山羊角卡在树底，作者用蛤蜊壳砸了约 15 分钟）。概率、时长全是模拟设定。 */
    goat_trap_p_adult_day: P(0.0006, '1/只/天', '模拟设定', '每只成年山羊每天被树根藤蔓卡住的概率；30 只成年羊时约 55 天一次，与采访“60 天里碰上一次”同量级'),
    goat_trap_hours: { value: [6, 36], unit: 'h', kind: '模拟设定', note: '卡住多久，按种子在范围里抽；到时间没人来就自己挣脱跑掉' },
    goat_trap_radius_m: P(70, 'm', '模拟设定', '卡住的位置在山羊活动区中心多远以内（避开岸带）'),
    goat_hear_m: P(60, 'm', '模拟设定', '咩叫声能传多远（下雨时减半）；声音不受树挡'),
    goat_see_day_m: P(35, 'm', '模拟设定', '白天在多远能看到树根下“像浮木的东西”（大雨时 20 米）'),
    goat_see_night_m: P(6, 'm', '模拟设定', '夜里多近才看得到'),
    goat_close_m: P(10, 'm', '模拟设定', '多近才看清是只卡住的山羊、能动手'),
    /* 2.4.0：木头分干湿（组长 12-18：“所有的木头只要是干的都能烧”）。 */
    wood_wet_burn_max: P(0.5, '0–1', '模拟设定', '身上的柴湿润度超过它就点不着火（已经烧着的火可以添湿柴）'),
    wood_wet_rain_h: P(0.5, '1/h', '模拟设定', '在雨里没遮挡时柴每小时变湿（与地点材料湿润指数同一速度）'),
    wood_dry_h: P(0.05, '1/h', '模拟设定', '平时每小时变干（与地点材料湿润指数同一速度）'),
    wood_dry_sun_h: P(0.15, '1/h', '模拟设定', '白天晴、不在林荫下时每小时变干'),
    wood_dry_fire_h: P(0.8, '1/h', '模拟设定', '在正烧着的火边每小时变干')
  };

  /* 模型假设与口径（v5.6，依据 2026-12-01 规则审查）：显示在规则页、复盘报告和导出里，避免把模拟值当成事实。 */
  const ASSUMPTIONS = {
    clock: '当地 09:00 开始，每步 15 分钟。展示采用固定 UTC+12，太阳与潮位按真实 UTC 步中点推算。',
    tide: 'Suva 站调和常数推算代理潮位。白天潮位不高于平均海平面时才可采礁岸，属于模拟门槛。礁坪浪供研究者观察。',
    movement: '走路按每 5 米一段、用走到那里时的天气算步速和摔倒风险；途中每 15 分钟更新一次位置（别人看见的、身体所处天气都按途中位置），到达时才记入走过的距离。',
    info: '求生者只能看到别人此刻的位置和正在做的事，不知道别人要去哪；两人同一时刻互相走近时按物理结果在中间会合。',
    body: '身体用 Olorua 身体模型 v1（sim-rules-2.0 起）：在身体组人体数据包 v0.1 的 10 个系统公式上按文献改了 16 处（运动供氧、全身体液与血钠、湿度限制出汗、吸热与日晒、Gagge 两节点体温调节、能量与饥饿、劳累、睡眠、受伤），每 5 分钟一轮，32 条阈值规则判定死亡或“倒下”（中暑 ≥40℃、困到撑不住、力竭时被迫休息，正在做的事被打断）。出处多为 AI 检索整理、组内尚未核对原文；湿度、风速、日晒、体脂、吸收速度、恢复速度等是我们的设定。它比 1.x 的简化模型更接近生理常识，但仍不是临床模型，不能当成真实的存活时间。',
    calendar: '开局按种子从 2021–2025 年 ERA5 中选择连续时段，斐济当地 09:00 开始。地形与植被参与局地推算，潮位使用 Suva 代理。',
    not_modelled: ['生食鱼贝蟹的致病风险和热带鱼毒素（当前风险记为 0，结果偏乐观）', '生吃蜗牛、虫子、蜥蜴、鸟蛋的寄生虫和病菌（例如蜗牛可能带广州管圆线虫；风险记为 0）', '生肉、内脏放久了变质', '岩池水、雨水等原水的水质和致病风险', '短时间大量饮水和电解质', '伤口感染与伤情类别', '背包负重', '昼夜节律（只模拟了睡眠压力，没有生物钟）', '胃容量（一次吃得再多也只是慢慢吸收）', '椰果只分嫩/老两档，每个椰果的水、肉再按种子 ±25%/±20% 波动（真实成熟度连续变化，各地点比例是随机设定）'],
    calibration: '采集成功率、产量、生态库存与再生、天气与潮汐参数都是模拟设定或区域代理数据，不是本岛测量；数值校准待岛屿组、身体组确认。'
  };

  G.SimRules = { BODY, MET, FOOD, HARVEST, ITEMS, RESOURCE_ITEM, EAT, VARY, ACTION, ASSUMPTIONS, version: 'sim-rules-2.13.0' }; // 2.13.0（12-28，组长拍板先下调出汗负荷）：身体框架 M18 在 Gagge 1986 目标出汗率 sweatT 上乘缩放系数 0.75（模拟设定，下调 25%），不与 2.12.0 及以前混训； 2.12.0（12-26，组长要求增加高效获取水源方式）：新增露兜叶宽面集雨棚（S53，2.0 m² / 4.0 L / 0.5%/h）、阳光蒸发凝水坑（W12，晴天 2h 得 0.8 L，免生火）、宽露兜叶清晨导露饮水（W13，0.5h 得 0.45 L，直饮）、椰壳水罐封闭蒸煮海水（W14，1h 得 0.7 L）（共 421 条基、173 项物品、41 项设施）；不与 2.11.0 及以前混训； 2.11.0（12-25，工单包 olorua-maintenance-pack-2026-12-25）：新增蜗牛盖板陷阱（S52，夜间/雨天被动捕蜗牛，林地落叶区，复用 U02 收取）、树脂封缝黏土小水罐（M148，0.4 L 低温临时盛水，不能烧煮）（共 417 条基、173 项物品、40 项设施）；修复裁判 times:0 被截成 1 误执行（pk-14）、遮雨斜棚误换 S51（pk-8）、R11 陷阱文案写错为礁岸与白天误捕获，并收紧多项裁判选基约束；不与 2.10.0 及以前混训； 2.10.0（12-24，工单包）：修复藤蔓库存提示遗漏、拦截无撬棍意图误套 M10 与棚下避雨误套 U17/M80；新增简易枯木睡台（S51，需已有遮雨棚、sleep_bonus 0.05，共 415 条基 / 39 设施）；不与 2.9.0 及以前混训； 2.8.0（12-23，组长拍板）：移除导出行为包 JSON 的 UTF-8 BOM；明确禁止拧湿衣服喝水；新增模拟设定 R23 完整大贝壳、R24 黏土及大贝壳碗/泥衬集雨坑/内陆林地浅渗水坑（W10），新增 5 条效果基（G64–G65、M147、S49、W10，共 410 条）；青绿软枝取汁暂缓；生食与未煮沸积水风险仍属身体组边界仅做文本提示；不与 2.7.0 及以前混训； 2.7.0（12-22，组长定）：新增炭砂滤水器、简易过滤袋、海水蒸馏套件、简易蒸馏灶、炭砂滤水架及 9 条基（M144–M146、S47–S48、U33–U34、W08–W09，共 396 条基）；可选喝前过滤/蒸馏，水质与致病风险仍未模拟（待疾病系统接入后生效），不与 2.6.0 及以前混训； 2.6.0（12-21，组长定）：并入第 1–10 批 111 件新物品、13 个新设施、190 条基（basis-2，共 387 条基），接通穿戴防晒/挡雨/防护与床铺助眠结算，不与 2.5.1 及以前混训； 2.5.1（12-20，修裁判采集超池、收动物套子崩溃等，见改动记录第 53 条）： 2.4.0（12-18，组长定）：加蜗牛、甲虫幼虫、陆蟹、白蚁、石龙子、鸟蛋六种猎奇食物（获取有条件、成功率低）；山羊偶尔被卡住，走近能宰；木头分干湿，干的木头和木制品都能当柴烧。2.3.5： 2.3.5（12-17 夜，组长定）：热射病致死 42→41℃；长期饥饿加代谢适应（最多 −30%）与蛋白质供能 15%，有水无食约 47 天（身体框架 M17）。2.3.4： 2.3.4（12-17 夜，科学性审查采纳）：平地步行 3.0→3.5 MET；岩池、集雨器蒸发按参考蒸散重算（0.02→0.14、0.05→0.45 L/天）；集雨器接雨乘收集效率 0.8（0.35→0.28 L/mm）。2.3.3： 2.3.3（12-17 夜，日记复查）：旧格式做物品/接雨改按效果基、嫩椰劈开按嫩椰算、石刀可当石块、已有工具不重做、吃按要的量向上取整、采椰果取整。 2.3.2：老椰椰子水 0.12→0.2 L、底板开阔处风速 ×0.6（组长 12-17 定），集雨器按实际选址建造和接雨，地点标签改为“有集雨器的地方”（改动记录第 39 条）； // 2.3.1：就地进食先采集、清晨判定等（第 34 条）； 2.3：天气换成组员做的 4 套全年天气底板，每局按种子随机选一套；湿度、风速也取自底板（改动记录第 33 条）； // 2.2：新增蒸馏海水（热石法）； // 2.1：每个椰果、每份食物、每口水的效果按种子波动（VARY）； // 2.0：身体换成 Olorua 身体模型 v1（sim/body.js），开局日期按种子随机；与 1.x 的局不能混训
})(globalThis);
