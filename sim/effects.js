/* referee-v2 效果基表（2026-12-17，组长：“一个动作是高维向量，投影到很多维的效果基上；要尽可能丰富这个基，至少上百个起步”）。
   每一行是一个“基”：做这件事要什么（in、tools、needs）、花多久（hours）、多累（met）、多难（success）、
   得到什么（out、设施、水、采集量）。裁判只挑基的编号和做几份（times），数字全部来自这张表，裁判不能改。
   程序只实现几种通用算子（op）：
     make   配方：in 换成 out（做工具、做容器、烤、晒、熏……）
     build  搭设施：用掉 in，在原地留下一个有状态的东西（火堆、棚子、鱼笼、晾晒架、集雨阵……）
     use    用设施或随身的东西：添柴、收笼、装水、喝随身的水、烘干衣服、下海降温……
     gather 带工具采集：在固定“采集”的基础上按表里的倍数和成功率（产量最多 2 倍、成功率不超过 0.95）
     water  当场得到淡水并喝掉（蒸馏、接雨、收露水）
     scout  白天站高处看远处的地点（只看出有什么资源，不看存量）
   加新基 = 在下面加一行，不用改程序。所有数字都是模拟设定（没有本岛实测），待组内确认；每行 note 写了依据或缺口。
   物品键：岛上原料用 wood fiber stone shell_debris raw_fish shellfish crab coconut；做出来的东西用中文名（见 ITEMS）。 */
(function (G) {
  'use strict';
  const R = G.SimRules;
  const meatKcal = k => { const e = R.EAT[k]; return e.meat_kg / e.per * R.FOOD[e.kcal_key].value; };   // 每单位原料的可食热量
  const FISH = meatKcal('raw_fish'), SHELL = meatKcal('shellfish'), CRAB = meatKcal('crab'), COMEAT = R.FOOD.coconut_meat_kcal_kg.value;
  const SNAIL = meatKcal('snail'), GRUB = meatKcal('grub'), LCRAB = meatKcal('land_crab'), TERM = meatKcal('termite'), LIZ = meatKcal('lizard'), EGG = meatKcal('bird_egg');
  const SAME = '热量按原料的可食部分算（烤、晒、熏不改变热量）；生熟、干湿对身体的其他区别（病菌、毒素、保存）身体模型里还没有，待身体组';

  /* 做出来的东西。kind：food（能用固定动作“吃”）、tool（当工具，不消耗）、container（能装水）、material（当材料）。
     食物的数量按“原料当量”记：1 kg 烤鱼 = 用 1 kg 生鱼烤成的。 */
  const ITEMS = {
    烤鱼: { kind: 'food', unit: 'kg', kcal: FISH, minutes: 15, note: SAME }, 鱼干: { kind: 'food', unit: 'kg', kcal: FISH, minutes: 15, note: SAME }, 熏鱼: { kind: 'food', unit: 'kg', kcal: FISH, minutes: 15, note: SAME },
    熟贝: { kind: 'food', unit: '个', kcal: SHELL, minutes: 2, note: SAME }, 贝肉干: { kind: 'food', unit: '个', kcal: SHELL, minutes: 2, note: SAME }, 熏贝: { kind: 'food', unit: '个', kcal: SHELL, minutes: 2, note: SAME },
    熟蟹: { kind: 'food', unit: '个', kcal: CRAB, minutes: 4, note: SAME }, 蟹干: { kind: 'food', unit: '个', kcal: CRAB, minutes: 4, note: SAME }, 熏蟹: { kind: 'food', unit: '个', kcal: CRAB, minutes: 4, note: SAME },
    椰肉: { kind: 'food', unit: 'kg', kcal: COMEAT, minutes: 10, note: '取出来的老椰肉，' + SAME }, 烤椰肉: { kind: 'food', unit: 'kg', kcal: COMEAT, minutes: 10, note: SAME }, 椰干: { kind: 'food', unit: 'kg', kcal: COMEAT, minutes: 10, note: SAME },
    石刀: { kind: 'tool', unit: '把' }, 贝壳刮刀: { kind: 'tool', unit: '把' }, 手斧: { kind: 'tool', unit: '把' }, 石锤: { kind: 'tool', unit: '个' },
    尖矛: { kind: 'tool', unit: '根' }, 硬尖矛: { kind: 'tool', unit: '根' }, 鱼叉: { kind: 'tool', unit: '根' }, 长竿: { kind: 'tool', unit: '根' },
    撬棍: { kind: 'tool', unit: '根' }, 挖掘棒: { kind: 'tool', unit: '根' }, 钻火弓: { kind: 'tool', unit: '套' }, 火把: { kind: 'tool', unit: '支' },
    手网: { kind: 'tool', unit: '张' }, 篮子: { kind: 'tool', unit: '个' }, 贝壳鱼钩: { kind: 'tool', unit: '个' }, 手钓线: { kind: 'tool', unit: '副' }, 钓竿: { kind: 'tool', unit: '根' },
    椰壳碗: { kind: 'container', unit: '个', L: 0.3, note: '半个椰壳约装 0.3 L（模拟设定）' }, 椰壳水罐: { kind: 'container', unit: '个', L: 0.6, note: '两半椰壳绑成一个，约 0.6 L' }, 叶片水兜: { kind: 'container', unit: '个', L: 0.25, note: '大叶子折成兜，约 0.25 L' },
    纤维绳: { kind: 'material', unit: '根', kg: 0.3 }, 茅草片: { kind: 'material', unit: '片', kg: 0.5 },
    // 山羊、陆鸟（data.js 里有种群：山羊约 30 只在一处、陆鸟约 500 只；当前固定动作不能猎，只能通过下面的基）
    生羊肉: { kind: 'food', unit: 'kg', kcal: 1430, minutes: 15, note: '生山羊肉约 143 kcal/100 g' }, 烤羊肉: { kind: 'food', unit: 'kg', kcal: 1430, minutes: 15 }, 羊肉干: { kind: 'food', unit: 'kg', kcal: 1430, minutes: 15 }, 熏羊肉: { kind: 'food', unit: 'kg', kcal: 1430, minutes: 15 },
    生鸟肉: { kind: 'food', unit: 'kg', kcal: 1700, minutes: 10 }, 烤鸟肉: { kind: 'food', unit: 'kg', kcal: 1700, minutes: 10 },
    羊皮: { kind: 'material', unit: '张', kg: 1 }, 骨头: { kind: 'material', unit: 'kg', kg: 1 }, 套索: { kind: 'material', unit: '个', kg: 0.3 },
    骨刀: { kind: 'tool', unit: '把' }, 骨鱼钩: { kind: 'tool', unit: '个' }, 骨针: { kind: 'tool', unit: '根' }, 投石索: { kind: 'tool', unit: '副' },
    皮水袋: { kind: 'container', unit: '个', L: 1.5 }, 羊皮披风: { kind: 'wear', unit: '件', warm: 2, note: '披在身上：气温低于 27 ℃ 时体感 +2 ℃' },
    // 2.4.0：猎奇小食物烤熟以后（热量按原料算）、被卡山羊的内脏
    熟蜗牛: { kind: 'food', unit: '个', kcal: SNAIL, minutes: 2, note: SAME }, 烤幼虫: { kind: 'food', unit: '条', kcal: GRUB, minutes: 1, note: SAME },
    熟陆蟹: { kind: 'food', unit: '只', kcal: LCRAB, minutes: 4, note: SAME }, 烤白蚁: { kind: 'food', unit: 'kg', kcal: TERM, minutes: 5, note: SAME },
    烤石龙子: { kind: 'food', unit: '只', kcal: LIZ, minutes: 4, note: SAME }, 烤鸟蛋: { kind: 'food', unit: '个', kcal: EGG, minutes: 2, note: SAME },
    羊内脏: { kind: 'food', unit: 'kg', kcal: R.FOOD.goat_offal_kcal_kg.value, minutes: 15, note: '心、肝、肾；热量参考 USDA 绵羊生内脏代理（1250 kcal/kg），生吃风险和放久变质未建模' }, 烤羊内脏: { kind: 'food', unit: 'kg', kcal: R.FOOD.goat_offal_kcal_kg.value, minutes: 15, note: SAME }
  };
  /* 猎到一只能得到什么（山羊按 data.js 的转换：活重 12 kg → 肉 4、皮 1、骨 2，均为模拟设定）。 */
  const ANIMALS = { R04: { name: '山羊', out: { 生羊肉: 4, 羊皮: 1, 骨头: 2 } }, R08: { name: '陆鸟', out: { 生鸟肉: 0.15 } } };
  /* 2.4.0：被树根卡住的成年山羊（历史线索：2013 Daily Mail 采访 PDF 第 5/15 页，约第 43 天偶遇一只角卡树底的山羊，自述约 45–50 kg；产出的肉、内脏、皮、骨数量全部为模拟设定）。 */
  const TRAPPED_GOAT = { name: '被卡住的成年山羊', out: { 生羊肉: 18, 羊内脏: 2, 羊皮: 1, 骨头: 5 } };

  /* 设施种类（build 出来留在原地的东西），程序按这里的字段算它随时间的变化。 */
  const STRUCTS = {
    火堆: { effect: 'fire', fuel_max: 8, note: '每小时烧 1 kg 柴（下雨 3 倍），3 米内取暖 +4 ℃' },
    大篝火: { effect: 'fire', fuel_max: 20, note: '柴最多堆 20 kg，烧得久；被人看见、获救没有建模' },
    火塘: { effect: 'hearth', note: '石块围的火塘：3 米内的火烧得慢 30%，下雨只多烧 2 倍' },
    斜顶棚: { shelter: true, warm: 0 }, A字棚: { shelter: true, warm: 1 }, 树叶小屋: { shelter: true, warm: 2 },
    石挡风墙: { shelter: false, warm: 1 }, 木挡风墙: { shelter: false, warm: 1 },
    鱼笼: { effect: 'trap', rid: 'R05', p_h: 0.04, hold_max: 3 }, 蟹笼: { effect: 'trap', rid: 'R07', p_h: 0.08, hold_max: 3 },
    贝类石围: { effect: 'trap', rid: 'R06', p_h: 0.06, hold_max: 3, note: '在礁岸垒小石圈，退潮时圈里留下的贝（模拟设定）' },
    石砌鱼梁: { effect: 'trap', rid: 'R05', p_h: 0.10, hold_max: 6, note: '退潮时困住鱼的石墙，太平洋岛屿传统做法；进货率无本岛资料' },
    晾晒架: { rack: 'dry' }, 熏架: { rack: 'smoke' },
    椰壳集雨阵: { effect: 'catch', area_m2: 0.06, cap_L: 0.6, reclaim: { item: '椰壳碗', total: 2 }, note: '2 个椰壳碗摆开，接雨面约 0.06 m²；1 mm 雨落在 1 m² 上是 1 L（劈 1 个老椰即够）；支持拆回椰壳碗' },
    树叶集雨坑: { effect: 'catch', area_m2: 1.5, cap_L: 2, leak_h: 0.03, note: '挖浅坑铺几层大叶子、四周用枯枝撑起斜叶面导雨，约 1.5 m² 接雨、存 2 L，叶缝每小时渗掉约 3%（模拟设定）' },
    叶片集雨槽: { effect: 'catch', area_m2: 1.0, cap_L: 0.6, note: '叶子搭成斜槽把雨导进椰壳水罐，接雨面约 1 m²，装满 0.6 L' },
    大叶集雨坑: { effect: 'catch', area_m2: 2.0, cap_L: 3.0, note: '沙坑里铺多层大叶和纤维，接雨约 2 m²，存 3 L；会渗漏，每小时少 5%' , leak_h: 0.05 },
    鸟套: { effect: 'trap', rid: 'R08', p_h: 0.02, hold_max: 2 }, 羊套: { effect: 'trap', rid: 'R04', p_h: 0.004, hold_max: 1 }, 陷坑: { effect: 'trap', rid: 'R04', p_h: 0.006, hold_max: 1 }
  };

  /* 基。in/out 是做一份的量；times 份就乘 times（耗时也乘）。needs：fire 身边有火、sun 白天不下雨、dry 不下雨、daylight 白天、
     shore 海边、woods 树林、camp 营地、rack:dry/rack:smoke 身边有晾晒架/熏架、night_ok 夜里也能做。 */
  const B = [];
  const add = (id, op, name, o) => B.push({ id, op, name, hours: 0.5, met: 2.5, success: 0.9, injury: 0, in: {}, out: {}, tools: [], needs: [], ...o });

  // —— 工具、容器、材料（make）
  add('M01', 'make', '打制石刀', { in: { stone: 1 }, out: { 石刀: 1 }, met: 3, success: 0.7, injury: 0.05, note: '两块石头对敲出刃口' });
  add('M02', 'make', '磨贝壳刮刀', { in: { shell_debris: 0.2 }, out: { 贝壳刮刀: 1 }, success: 0.8, note: '在石头上磨碎贝壳的边' });
  add('M03', 'make', '做石锤', { in: { stone: 1, 纤维绳: 1, wood: 0.5 }, out: { 石锤: 1 }, success: 0.85 });
  add('M04', 'make', '做手斧', { in: { stone: 1.5, wood: 0.5, 纤维绳: 1 }, out: { 手斧: 1 }, tools: ['石刀'], hours: 1.5, met: 3, success: 0.6, injury: 0.05 });
  add('M05', 'make', '用石刀削尖矛', { in: { wood: 1 }, out: { 尖矛: 1 }, tools: ['石刀'], hours: 1, success: 0.85 });
  add('M06', 'make', '在石头上磨尖矛', { in: { wood: 1 }, out: { 尖矛: 1 }, tools: ['stone'], hours: 2, success: 0.6 });
  add('M07', 'make', '用火烤硬矛尖', { in: { 尖矛: 1 }, out: { 硬尖矛: 1 }, needs: ['fire'], hours: 0.5, met: 1.5, success: 0.85 });
  add('M08', 'make', '做多齿鱼叉', { in: { 尖矛: 1, 纤维绳: 1 }, out: { 鱼叉: 1 }, tools: ['石刀'], hours: 1, success: 0.7 });
  add('M09', 'make', '做长竿', { in: { wood: 1, 纤维绳: 1 }, out: { 长竿: 1 }, success: 0.9 });
  add('M10', 'make', '做撬棍', { in: { wood: 1 }, out: { 撬棍: 1 }, tools: ['石刀'], success: 0.9 });
  add('M11', 'make', '做挖掘棒', { in: { wood: 0.5 }, out: { 挖掘棒: 1 }, tools: ['石刀'], success: 0.9 });
  add('M12', 'make', '做钻火弓', { in: { wood: 1, 纤维绳: 1 }, out: { 钻火弓: 1 }, tools: ['石刀'], hours: 1, success: 0.7 });
  add('M13', 'make', '搓纤维绳', { in: { fiber: 0.3 }, out: { 纤维绳: 1 }, met: 1.8, success: 0.9 });
  add('M14', 'make', '编手网', { in: { 纤维绳: 3, wood: 1 }, out: { 手网: 1 }, hours: 3, met: 1.8, success: 0.6 });
  add('M15', 'make', '编篮子', { in: { fiber: 1 }, out: { 篮子: 1 }, hours: 2, met: 1.8, success: 0.8 });
  add('M16', 'make', '做火把', { in: { wood: 0.5, fiber: 0.2 }, out: { 火把: 1 }, needs: ['fire'], hours: 0.25, success: 0.9, note: '火把点着能烧约 1 小时，这里简化成做好就能用' });
  add('M17', 'make', '劈椰壳做碗', { in: { coconut: 1 }, out: { 椰壳碗: 2, 椰肉: 0.3 }, tools: ['stone'], water_L: 0.2, success: 0.8, note: '劈开老椰：两半壳当碗，取出约 0.3 kg 椰肉，椰子水当场喝掉（按老椰 0.2 L）' });
  add('M18', 'make', '用石刀劈椰壳做碗', { in: { coconut: 1 }, out: { 椰壳碗: 2, 椰肉: 0.3 }, tools: ['石刀'], water_L: 0.2, success: 0.9 });
  add('M19', 'make', '折叶片水兜', { in: { fiber: 0.1 }, out: { 叶片水兜: 1 }, met: 1.5, success: 0.7 });
  add('M20', 'make', '绑椰壳水罐', { in: { 椰壳碗: 2, 纤维绳: 1 }, out: { 椰壳水罐: 1 }, success: 0.8 });
  add('M21', 'make', '编茅草片', { in: { fiber: 0.5 }, out: { 茅草片: 1 }, hours: 1, met: 1.8, success: 0.9, note: '叶子随手可摘，纤维用来绑' });
  add('M22', 'make', '磨贝壳鱼钩', { in: { shell_debris: 0.05 }, out: { 贝壳鱼钩: 1 }, tools: ['贝壳刮刀'], hours: 1, met: 1.5, success: 0.5 });
  add('M23', 'make', '做手钓线', { in: { 纤维绳: 2, 贝壳鱼钩: 1 }, out: { 手钓线: 1 }, success: 0.9 });
  add('M24', 'make', '做钓竿', { in: { 长竿: 1, 纤维绳: 2, 贝壳鱼钩: 1 }, out: { 钓竿: 1 }, success: 0.9 });
  // —— 加工食物（make）
  const cook = (id, name, from, to, amt, o) => add(id, 'make', name, { in: { [from]: amt }, out: { [to]: amt }, met: 1.8, ...o });
  cook('F01', '架在火上烤鱼', 'raw_fish', '烤鱼', 0.5, { needs: ['fire'], hours: 0.5 });
  cook('F02', '烧热石板烤鱼', 'raw_fish', '烤鱼', 0.5, { needs: ['fire'], tools: ['stone'], hours: 0.25 });
  cook('F03', '用叶子包鱼埋进火堆焖', 'raw_fish', '烤鱼', 0.5, { needs: ['fire'], hours: 0.75, success: 0.95 });
  cook('F04', '丢进火里烤贝', 'shellfish', '熟贝', 6, { needs: ['fire'], hours: 0.25 });
  cook('F05', '烧热石板烤贝', 'shellfish', '熟贝', 6, { needs: ['fire'], tools: ['stone'], hours: 0.25, success: 0.95 });
  cook('F06', '在火上烤蟹', 'crab', '熟蟹', 3, { needs: ['fire'], hours: 0.25 });
  cook('F07', '烤椰肉', '椰肉', '烤椰肉', 0.3, { needs: ['fire'], hours: 0.25 });
  cook('F08', '把鱼摊在石头上晒鱼干', 'raw_fish', '鱼干', 0.5, { needs: ['sun'], hours: 6, met: 1.3 });
  cook('F09', '挂在晾晒架上晒鱼干', 'raw_fish', '鱼干', 0.5, { needs: ['sun', 'rack:dry'], hours: 3, met: 1.3, success: 0.95 });
  cook('F10', '剖开贝肉晒干', 'shellfish', '贝肉干', 6, { needs: ['sun'], tools: ['石刀'], hours: 6, met: 1.3 });
  cook('F11', '在晾晒架上晒贝肉', 'shellfish', '贝肉干', 6, { needs: ['sun', 'rack:dry'], tools: ['石刀'], hours: 3, met: 1.3 });
  cook('F12', '晒蟹干', 'crab', '蟹干', 3, { needs: ['sun'], hours: 6, met: 1.3 });
  cook('F13', '晒椰干', '椰肉', '椰干', 0.3, { needs: ['sun'], hours: 6, met: 1.3, success: 0.95 });
  cook('F14', '在熏架上熏鱼', 'raw_fish', '熏鱼', 0.5, { needs: ['fire', 'rack:smoke'], hours: 3, met: 1.3 });
  cook('F15', '在熏架上熏贝', 'shellfish', '熏贝', 6, { needs: ['fire', 'rack:smoke'], tools: ['石刀'], hours: 2, met: 1.3 });
  cook('F16', '在熏架上熏蟹', 'crab', '熏蟹', 3, { needs: ['fire', 'rack:smoke'], hours: 2, met: 1.3 });
  cook('F17', '把烤鱼再晒成鱼干', '烤鱼', '鱼干', 0.5, { needs: ['sun'], hours: 4, met: 1.3, success: 0.95 });
  cook('F18', '把熟贝晒成贝肉干', '熟贝', '贝肉干', 6, { needs: ['sun'], hours: 4, met: 1.3, success: 0.95 });

  // —— 搭设施（build）
  const build = (id, name, struct, o) => add(id, 'build', name, { struct, ...o });
  build('S01', '钻木生火', '火堆', { in: { wood: 1, fiber: 0.1 }, needs: ['dry'], met: 3, success: 0.6, fuel_from: 'wood', note: '与固定动作“蒸馏海水”的生火成功率相同' });
  build('S02', '用钻火弓生火', '火堆', { in: { wood: 1, fiber: 0.1 }, tools: ['钻火弓'], needs: ['dry'], hours: 0.25, success: 0.85, fuel_from: 'wood' });
  build('S03', '用火把点一堆新火', '火堆', { in: { wood: 1 }, tools: ['火把'], hours: 0.25, success: 0.95, fuel_from: 'wood' });
  build('S04', '在火塘里生火', '火堆', { in: { wood: 1, fiber: 0.1 }, needs: ['dry', 'hearth'], met: 3, success: 0.7, fuel_from: 'wood', note: '火塘挡风，比空地好生' });
  build('S05', '堆一个大篝火', '大篝火', { in: { wood: 8, fiber: 0.5 }, needs: ['dry'], hours: 1.5, met: 3.5, success: 0.6, fuel_from: 'wood' });
  build('S06', '用石块围火塘', '火塘', { in: { stone: 5 }, hours: 1, met: 3.5, success: 0.95 });
  build('S07', '搭斜顶棚', '斜顶棚', { in: { wood: 3, fiber: 1 }, hours: 2, met: 3, success: 0.85 });
  build('S08', '用茅草片搭A字棚', 'A字棚', { in: { wood: 5, 纤维绳: 2, 茅草片: 2 }, hours: 4, met: 3, success: 0.8 });
  build('S09', '搭树叶小屋', '树叶小屋', { in: { wood: 6, 纤维绳: 3, 茅草片: 4 }, hours: 6, met: 3, success: 0.7, injury: 0.03 });
  build('S10', '垒石挡风墙', '石挡风墙', { in: { stone: 10 }, hours: 2, met: 4, success: 0.95, injury: 0.03 });
  build('S11', '插木挡风墙', '木挡风墙', { in: { wood: 4, fiber: 0.5 }, hours: 1.5, met: 3, success: 0.9 });
  build('S12', '编鱼笼放进礁岸', '鱼笼', { in: { 纤维绳: 2, wood: 1 }, needs: ['shore'], hours: 2, met: 2, success: 0.75 });
  build('S13', '编蟹笼放进礁岸', '蟹笼', { in: { 纤维绳: 2, wood: 1 }, needs: ['shore'], hours: 2, met: 2, success: 0.75 });
  build('S14', '在礁岸垒贝类石围', '贝类石围', { in: { stone: 6 }, needs: ['shore', 'daylight'], hours: 2, met: 4, success: 0.8, injury: 0.05 });
  build('S15', '垒石砌鱼梁', '石砌鱼梁', { in: { stone: 20 }, needs: ['shore', 'daylight'], hours: 8, met: 4.5, success: 0.7, injury: 0.08 });
  build('S16', '搭晾晒架', '晾晒架', { in: { wood: 2, 纤维绳: 1 }, hours: 1, success: 0.9 });
  build('S17', '搭熏架', '熏架', { in: { wood: 3, 纤维绳: 1 }, hours: 1.5, success: 0.85 });
  build('S18', '摆开椰壳接雨', '椰壳集雨阵', { in: { 椰壳碗: 2 }, hours: 0.25, met: 1.5, success: 0.95 });
  build('S24', '用枯枝和大叶搭集雨坑', '树叶集雨坑', { in: { wood: 2, fiber: 1 }, hours: 1.5, met: 3.5, success: 0.85 });
  build('S19', '搭叶片集雨槽', '叶片集雨槽', { in: { wood: 1, fiber: 0.3, 椰壳水罐: 1 }, hours: 1, success: 0.85 });
  build('S20', '挖沙坑铺叶子存雨水', '大叶集雨坑', { in: { fiber: 1 }, tools: ['挖掘棒'], hours: 2, met: 4, success: 0.7 });

  // —— 用设施、照顾自己（use）
  const use = (id, name, kind, o) => add(id, 'use', name, { kind, ...o });
  use('U01', '往火里添柴', 'fuel', { in: { wood: 1 }, needs: ['fire'], hours: 0.25, met: 1.5, success: 0.95 });
  use('U02', '收鱼笼蟹笼', 'collect', { hours: 0.25, met: 2, success: 0.95 });
  use('U03', '把水装进随身容器', 'fill', { hours: 0.25, met: 1.5, success: 0.95, note: '从岩池、集雨器或自己的集雨设施装，装满为止' });
  use('U04', '喝随身带的水', 'drink_carried', { hours: 0.25, met: 1.2, success: 0.95 });
  use('U05', '喝集雨设施里的水', 'drink_catch', { hours: 0.25, met: 1.2, success: 0.95 });
  use('U06', '在火边烘干衣服', 'dry_clothes', { needs: ['fire'], hours: 0.5, met: 1.2, success: 0.95, dry_per_h: 0.6, note: '湿润度每小时多降 0.6（0–1）' });
  use('U07', '下海泡一泡降温', 'soak', { needs: ['shore', 'daylight'], hours: 0.25, met: 2, success: 0.95, injury: 0.02, note: '全身湿透（湿润度 1），靠蒸发降温；海水不解渴' });
  use('U08', '下雨时把随身容器摆出来接雨', 'rain_fill', { needs: ['rain'], hours: 1, met: 1.2, success: 0.95, area_per_L: 0.1, note: '每 1 L 容量约 0.1 m² 接雨面' });
  // 2.4.0（组长 12-18：“所有的木头只要是干的都能烧”）：木制的东西也能折了当柴；湿柴先晒干或烤干
  const burn = (id, name, item, kg) => use(id, name, 'fuel', { in: { [item]: 1 }, fuel_kg: kg, needs: ['fire'], hours: 0.25, met: 1.5, success: 0.95, note: `按约 ${kg} kg 干柴算` });
  burn('U09', '把尖矛折了丢进火里当柴', '尖矛', 1); burn('U10', '把硬尖矛折了当柴', '硬尖矛', 1); burn('U11', '把长竿折了当柴', '长竿', 1); burn('U12', '把撬棍丢进火里当柴', '撬棍', 1);
  burn('U13', '把挖掘棒丢进火里当柴', '挖掘棒', 0.5); burn('U14', '把钻火弓拆了当柴', '钻火弓', 0.5); burn('U15', '把椰壳碗丢进火里当柴', '椰壳碗', 0.15); burn('U16', '把椰壳水罐拆了当柴', '椰壳水罐', 0.3);
  use('U17', '把柴摊在太阳底下晒干', 'dry_wood', { needs: ['sun'], hours: 1, met: 1.5, success: 0.95, dry: 0.4, note: '柴的湿润度 −0.4（0–1）' });
  use('U18', '把柴架在火边烤干', 'dry_wood', { needs: ['fire'], hours: 0.5, met: 1.3, success: 0.95, dry: 1, note: '烤到全干' });

  // —— 带工具采集（gather）。mult：产量是固定采集的几倍；success：成功率（固定采集见 rules.js HARVEST）
  const gat = (id, name, rid, tool, mult, success, o) => add(id, 'gather', name, { rid, tools: [tool], mult, success, hours: (R.HARVEST[rid].minutes || 30) / 60, ...o });
  gat('G01', '用尖矛扎鱼', 'R05', '尖矛', 1.5, 0.35, { met: 4, injury: 0.03 });
  gat('G02', '用烤硬的尖矛扎鱼', 'R05', '硬尖矛', 1.5, 0.4, { met: 4, injury: 0.03 });
  gat('G03', '用鱼叉叉鱼', 'R05', '鱼叉', 2, 0.45, { met: 4, injury: 0.03 });
  gat('G04', '用手网捞鱼', 'R05', '手网', 2, 0.5, { met: 3.5 });
  gat('G05', '用手钓线钓鱼', 'R05', '手钓线', 1.5, 0.4, { met: 2, hours: 1 });
  gat('G06', '用钓竿钓鱼', 'R05', '钓竿', 2, 0.5, { met: 2, hours: 1 });
  gat('G07', '用石刀撬贝', 'R06', '石刀', 1.5, 0.85, { met: 3.5 });
  gat('G08', '用贝壳刮刀刮贝', 'R06', '贝壳刮刀', 1.5, 0.85, { met: 3.5 });
  gat('G09', '提着篮子摸贝', 'R06', '篮子', 2, 0.8, { met: 3.5 });
  gat('G10', '用撬棍翻石头抓蟹', 'R07', '撬棍', 1.5, 0.6, { met: 4 });
  gat('G11', '用手网捞蟹', 'R07', '手网', 2, 0.65, { met: 3.5 });
  gat('G12', '用长竿打椰果', 'R03', '长竿', 2, 0.9, { met: 3.5, injury: 0.02 });
  gat('G13', '用手斧砍枯枝', 'R01', '手斧', 2, 0.95, { met: 5, injury: 0.03 });
  gat('G14', '用石刀割纤维', 'R02', '石刀', 2, 0.95, { met: 3 });
  gat('G15', '用挖掘棒撬石块', 'R09', '挖掘棒', 2, 0.95, { met: 4.5 });
  gat('G16', '用撬棍撬石块', 'R09', '撬棍', 2, 0.95, { met: 4.5 });
  gat('G17', '举着火把夜里摸贝', 'R06', '火把', 1, 0.6, { met: 3.5, night_ok: true, injury: 0.05, note: '夜里也能采，但仍要退潮' });
  gat('G18', '举着火把夜里抓蟹', 'R07', '火把', 1, 0.4, { met: 4, night_ok: true, injury: 0.05 });
  gat('G19', '举着火把夜里扎鱼', 'R05', '尖矛', 1, 0.25, { met: 4, night_ok: true, injury: 0.06, tools: ['尖矛', '火把'] });
  gat('G20', '提着篮子捡空壳碎屑', 'R10', '篮子', 2, 0.95, { met: 2.5 });

  // —— 徒手采集（与固定动作“采集”的产量、成功率相同；让一句话里的“顺手捡点”也能投到基上）
  const bare = (id, name, rid) => add(id, 'gather', name, { rid, tools: [], mult: 1, success: R.HARVEST[rid].success, hours: R.HARVEST[rid].minutes / 60, met: R.MET[R.HARVEST[rid].met].value });
  bare('G21', '徒手捡枯木', 'R01'); bare('G22', '徒手扯草叶纤维', 'R02'); bare('G23', '徒手摘捡椰果', 'R03'); bare('G24', '徒手在礁岸摸鱼', 'R05');
  bare('G25', '徒手在礁岸摸贝', 'R06'); bare('G26', '徒手抓小蟹', 'R07'); bare('G27', '捡石块', 'R09'); bare('G28', '捡空壳碎屑', 'R10');
  // 2.4.0：猎奇小食物（条件见 rules.js HARVEST 的 when/tool；徒手的版本与固定“采集”相同）
  bare('G29', '翻落叶找蜗牛', 'R11'); bare('G30', '砸开朽木掏甲虫幼虫', 'R12'); bare('G31', '夜里在岸边追陆蟹', 'R13');
  bare('G32', '挖开倒木里的白蚁巢', 'R14'); bare('G33', '徒手扑石龙子', 'R15'); bare('G34', '爬树掏鸟窝找蛋', 'R16');
  // 2026-12-23：新增热带植被基础采集基
  bare('G58', '采割露兜树叶', 'R17'); bare('G59', '挖掘野生块茎', 'R18'); bare('G60', '采摘野生热带果', 'R19');
  bare('G61', '割取天然藤蔓', 'R20'); bare('G62', '刮取树胶树脂', 'R21'); bare('G63', '礁岸捞取海草', 'R22');
  gat('G35', '提着篮子雨后捡蜗牛', 'R11', '篮子', 2, 0.6, { met: 2.5, night_ok: true });
  gat('G36', '用石刀撬开朽木掏虫', 'R12', '石刀', 1.5, 0.45, { met: 3.5, injury: 0.02 });
  gat('G37', '用手斧劈开倒木掏虫', 'R12', '手斧', 2, 0.5, { met: 5, injury: 0.03 });
  gat('G38', '举着火把夜里抓陆蟹', 'R13', '火把', 1.5, 0.45, { met: 4, night_ok: true, injury: 0.03 });
  gat('G39', '用手网扣陆蟹', 'R13', '手网', 2, 0.5, { met: 3.5, night_ok: true });
  gat('G40', '用挖掘棒挖白蚁巢', 'R14', '挖掘棒', 2, 0.55, { met: 4 });
  gat('G41', '用手网扣石龙子', 'R15', '手网', 1, 0.25, { met: 3 });
  gat('G42', '用长竿把高处鸟窝挑下来', 'R16', '长竿', 1, 0.4, { met: 3, injury: 0.02, note: '蛋可能摔破，所以产量不加' });

  // —— 吃喝（eat）：与固定动作“吃”同一套算法（椰子水、椰肉、热量按规则和种子算），让一句话里的“砸开椰子喝了”也能投到基上
  const eat = (id, name, food, o = {}) => add(id, 'eat', name, { food, hours: 0.25, met: 1.5, success: 1, ...o });
  eat('E01', '砸开椰果喝水吃肉', '椰果', { note: '身上没石块等硬工具时按规则可能砸不开' }); eat('E02', '吃生贝', '贝类'); eat('E03', '吃小蟹', '小型甲壳类'); eat('E04', '吃生鱼', '生鱼');
  eat('E05', '吃烤鱼', '烤鱼'); eat('E06', '吃熟贝', '熟贝'); eat('E07', '吃熟蟹', '熟蟹'); eat('E08', '吃鱼干', '鱼干'); eat('E09', '吃熏鱼', '熏鱼');
  eat('E10', '吃椰肉', '椰肉'); eat('E11', '吃烤椰肉', '烤椰肉'); eat('E12', '吃椰干', '椰干'); eat('E13', '吃烤羊肉', '烤羊肉'); eat('E14', '吃烤鸟肉', '烤鸟肉');
  eat('E15', '生吃蜗牛', '蜗牛'); eat('E16', '生吃甲虫幼虫', '甲虫幼虫'); eat('E17', '生吃陆蟹', '陆蟹'); eat('E18', '吃白蚁', '白蚁'); eat('E19', '生吃石龙子', '石龙子'); eat('E20', '生吃鸟蛋', '鸟蛋');
  eat('E21', '吃熟蜗牛', '熟蜗牛'); eat('E22', '吃烤幼虫', '烤幼虫'); eat('E23', '吃熟陆蟹', '熟陆蟹'); eat('E24', '吃烤白蚁', '烤白蚁'); eat('E25', '吃烤石龙子', '烤石龙子'); eat('E26', '吃烤鸟蛋', '烤鸟蛋');
  eat('E27', '吃生羊肉', '生羊肉'); eat('E28', '吃羊内脏', '羊内脏'); eat('E29', '吃烤羊内脏', '烤羊内脏'); eat('E30', '吃羊肉干', '羊肉干');
  eat('E38', '吃野生块茎', '野生块茎', { note: '生熟毒性未建模；建议烤熟食用' }); eat('E39', '吃野生热带果', '野生热带果'); eat('E40', '吃沿岸海草', '沿岸海草', { note: '盐分与种属安全性未建模' });

  // —— 当场得水（water）
  add('W05', 'water', '在沙岸高潮线以上挖渗水坑', { needs: ['shore'], hours: 1.5, met: 4, success: 0.6, L: 0.4, note: '沙里渗出的水略咸、可能不干净，出水量和水质都没有依据；挖坑费力（模拟设定）' });
  add('W06', 'water', '用挖掘棒挖渗水坑', { needs: ['shore'], tools: ['挖掘棒'], hours: 1, met: 3.5, success: 0.7, L: 0.5 });
  add('W07', 'water', '翻找树洞石缝里的积水', { needs: ['woods'], hours: 0.5, met: 2, success: 0.25, L: 0.08, note: '没下过雨时多半是干的，量很少（模拟设定）' });
  add('W01', 'water', '用椰壳碗收集蒸馏水', { in: { wood: 1, fiber: 0.1 }, tools: ['stone', '椰壳碗'], needs: ['shore', 'dry'], hours: 1, met: 2.5, success: 0.6, L: 0.25, note: '热石煮海水，椰壳碗盖着收水汽，比纤维团拧（0.2 L）略多' });
  add('W02', 'water', '在火边用热石煮海水', { in: { wood: 1 }, tools: ['stone', '椰壳碗'], needs: ['shore', 'fire'], hours: 1, met: 2.5, success: 0.9, L: 0.25, note: '已有火，不用再钻木' });
  add('W03', 'water', '张开嘴和叶子接雨喝', { needs: ['rain'], hours: 0.5, met: 1.2, success: 0.95, L_per_h: 0.3 });
  add('W04', 'water', '清晨用纤维团吸叶上的露水', { in: { fiber: 0.1 }, needs: ['dawn'], hours: 1, met: 2, success: 0.7, L: 0.05, note: '热带海岛清晨露水量无本岛资料，取很小的值' });

  // —— 侦察（scout）
  add('X01', 'scout', '站在原地仔细张望四周', { needs: ['daylight'], hours: 0.25, met: 1.3, success: 0.95, radius: 60 });
  add('X02', 'scout', '爬上高处眺望', { needs: ['daylight'], hours: 0.5, met: 4, success: 0.85, injury: 0.03, radius: 150, note: '能看出远处地点有什么资源，看不出还剩多少' });
  add('X03', 'scout', '爬上椰树眺望', { needs: ['daylight', 'woods'], hours: 0.5, met: 6, success: 0.6, injury: 0.08, radius: 200 });

  // —— 山羊、陆鸟（hunt：直接猎；build：下套子；make：加工肉、皮、骨）
  add('M25', 'make', '磨骨刀', { in: { 骨头: 0.3 }, out: { 骨刀: 1 }, tools: ['stone'], hours: 1, success: 0.7 });
  add('M26', 'make', '磨骨鱼钩', { in: { 骨头: 0.05 }, out: { 骨鱼钩: 1 }, tools: ['stone'], hours: 1, met: 1.5, success: 0.7 });
  add('M27', 'make', '磨骨针', { in: { 骨头: 0.05 }, out: { 骨针: 1 }, tools: ['stone'], hours: 1, met: 1.5, success: 0.7 });
  add('M28', 'make', '缝皮水袋', { in: { 羊皮: 1, 纤维绳: 1 }, out: { 皮水袋: 1 }, tools: ['骨针'], hours: 2, met: 1.5, success: 0.7 });
  add('M29', 'make', '做羊皮披风', { in: { 羊皮: 1, 纤维绳: 1 }, out: { 羊皮披风: 1 }, tools: ['骨针'], hours: 1.5, met: 1.5, success: 0.8 });
  add('M30', 'make', '编投石索', { in: { 纤维绳: 2 }, out: { 投石索: 1 }, hours: 1, met: 1.5, success: 0.85 });
  add('M31', 'make', '做套索', { in: { 纤维绳: 2 }, out: { 套索: 1 }, met: 1.5, success: 0.9 });
  add('M32', 'make', '用骨鱼钩做手钓线', { in: { 纤维绳: 2, 骨鱼钩: 1 }, out: { 手钓线: 1 }, success: 0.9 });
  cook('F19', '在火上烤羊肉', '生羊肉', '烤羊肉', 1, { needs: ['fire'], hours: 1 });
  cook('F20', '把羊肉切条晒成肉干', '生羊肉', '羊肉干', 1, { needs: ['sun'], tools: ['石刀'], hours: 8, met: 1.5 });
  cook('F21', '在熏架上熏羊肉', '生羊肉', '熏羊肉', 1, { needs: ['fire', 'rack:smoke'], tools: ['石刀'], hours: 4, met: 1.3 });
  cook('F22', '烤鸟肉', '生鸟肉', '烤鸟肉', 0.15, { needs: ['fire'], hours: 0.25 });
  const hunt = (id, name, rid, o) => add(id, 'hunt', name, { rid, ...o });
  hunt('H01', '拿尖矛围猎山羊', 'R04', { tools: ['尖矛', '石刀'], hours: 3, met: 7, success: 0.12, injury: 0.1 });
  hunt('H02', '拿鱼叉围猎山羊', 'R04', { tools: ['鱼叉', '石刀'], hours: 3, met: 7, success: 0.15, injury: 0.1 });
  hunt('H03', '扔石块打鸟', 'R08', { tools: ['stone'], hours: 1, met: 3, success: 0.08 });
  hunt('H04', '用投石索打鸟', 'R08', { tools: ['投石索', 'stone'], hours: 1, met: 3, success: 0.18 });
  hunt('H05', '夜里爬树抓栖鸟', 'R08', { needs: ['woods'], night_ok: true, hours: 1, met: 4, success: 0.15, injury: 0.1 });
  hunt('H06', '用手网扑鸟', 'R08', { tools: ['手网'], hours: 1, met: 3.5, success: 0.15 });
  build('S21', '在林子里下套索抓鸟', '鸟套', { in: { 套索: 1 }, hours: 0.5, met: 2, success: 0.85 });
  build('S22', '在羊走的小道上下套索', '羊套', { in: { 套索: 2, wood: 1 }, hours: 1, met: 2.5, success: 0.8 });
  build('S23', '挖陷坑捉山羊', '陷坑', { in: {}, tools: ['挖掘棒'], hours: 6, met: 6, success: 0.7, injury: 0.03 });
  // 2.4.0：猎奇食物烤熟（F23–F28），被卡住的山羊（H07–H11，只有【附近动静】说山羊卡住、人走到 10 米内才能做）
  cook('F23', '把蜗牛丢进火堆里烤', 'snail', '熟蜗牛', 10, { needs: ['fire'], hours: 0.25, success: 0.95 });
  cook('F24', '在热石板上烤甲虫幼虫', 'grub', '烤幼虫', 8, { needs: ['fire'], tools: ['stone'], hours: 0.25, success: 0.95 });
  cook('F25', '在火上烤陆蟹', 'land_crab', '熟陆蟹', 3, { needs: ['fire'], hours: 0.25 });
  cook('F26', '在热石板上焙白蚁', 'termite', '烤白蚁', 0.1, { needs: ['fire'], tools: ['stone'], hours: 0.25, success: 0.9 });
  cook('F27', '把石龙子串在枝上烤', 'lizard', '烤石龙子', 2, { needs: ['fire'], hours: 0.25 });
  cook('F28', '把鸟蛋埋在火灰里焖熟', 'bird_egg', '烤鸟蛋', 4, { needs: ['fire'], hours: 0.25, success: 0.85, note: '火太旺蛋会炸开' });
  cook('F29', '烤羊心羊肝羊肾', '羊内脏', '烤羊内脏', 1, { needs: ['fire'], hours: 0.5 });
  cook('F30', '羊肉蘸海水挂在火上烤成肉干', '生羊肉', '羊肉干', 2, { needs: ['fire', 'shore'], tools: ['石刀'], hours: 3, met: 1.8, success: 0.9, note: '2013 采访第 6 页的做法：蘸海水取咸味，挂火上烤成脆肉干' });
  const trap = (id, name, o) => add(id, 'hunt', name, { rid: 'R04', trapped: true, night_ok: true, ...o });
  trap('H07', '徒手掐住被卡住的山羊', { hours: 0.5, met: 7, success: 0.15, injury: 0.15, note: '采访里掐气管没成功' });
  trap('H08', '用石块砸被卡住山羊的头', { tools: ['stone'], hours: 0.5, met: 7, success: 0.7, injury: 0.08, note: '采访里用蛤蜊壳砸，约 15 分钟，很血腥' });
  trap('H09', '用贝壳砸被卡住山羊的头', { tools: ['shell_debris'], hours: 0.5, met: 7, success: 0.6, injury: 0.08 });
  trap('H10', '用尖矛刺被卡住的山羊', { tools: ['尖矛'], hours: 0.25, met: 6, success: 0.85, injury: 0.05 });
  trap('H11', '用石刀割被卡住山羊的喉咙', { tools: ['石刀'], hours: 0.25, met: 6, success: 0.85, injury: 0.05 });


  // —— 2.6.0（2026-12-21）：并入第 1–10 批共 111 件新物品、13 个新设施、190 条基（全部模拟设定，已通过独立复核与审查修复）
  Object.assign(ITEMS, {
    "石刮刀": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.35,
      "note": "打制的厚刃石片，用来刮削木杆和骨头；和石刀（割、切）不是一回事。模拟设定。"
    },
    "石凿": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.45,
      "note": "磨出直刃的石凿，要配石锤敲，用来开槽和修整石器、木料。模拟设定。"
    },
    "贝壳斧": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.6,
      "note": "厚贝壳绑在短木柄上的斧子，能砍断枯枝，但刃口不如石手斧。模拟设定。"
    },
    "尖头挖掘棒": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.5,
      "note": "把普通挖掘棒的一头用火烤硬、磨尖，挖土挖蚁巢更省力。模拟设定。"
    },
    "骨锥": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.08,
      "note": "用羊骨磨出的粗锥子，在羊皮上扎孔穿绳；比骨针粗，缝厚皮更快。模拟设定。"
    },
    "石砧": {
      "kind": "tool",
      "unit": "个",
      "kg": 2.2,
      "note": "垫在下面敲石器的厚石块，也是砸硬东西的台面。模拟设定。"
    },
    "石锛": {
      "kind": "tool",
      "unit": "把",
      "kg": 1.3,
      "note": "太平洋岛屿常见的偏刃木工石锛，用来凿木板和木槽。模拟设定。"
    },
    "木板": {
      "kind": "material",
      "unit": "块",
      "kg": 0.6,
      "note": "用石锛刨出来的木板，用来拼桶、做床、搭集雨槽。模拟设定。"
    },
    "木楔": {
      "kind": "material",
      "unit": "个",
      "kg": 0.2,
      "note": "削尖的短木块，塞进缝里固定木架。模拟设定。"
    },
    "石钻": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.4,
      "note": "带尖的细石钻，用来在椰壳、骨头、贝壳上钻孔。模拟设定。"
    },
    "骨凿": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.15,
      "note": "磨出平口的粗骨片，比石凿软但好磨，用来凿木头。模拟设定。"
    },
    "木碗": {
      "kind": "container",
      "unit": "个",
      "L": 0.5,
      "kg": 0.4,
      "note": "整块木头掏出来的碗，约装 0.5 L，比椰壳碗大。模拟设定。"
    },
    "骨刮刀": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.1,
      "note": "钝刃骨片，专门刮软兽皮和鱼鳞。模拟设定。"
    },
    "软羊皮": {
      "kind": "material",
      "unit": "张",
      "kg": 1,
      "note": "刮软的羊皮，用来缝睡袋、坎肩、水袋。模拟设定。"
    },
    "贝壳凿": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.25,
      "note": "窄口贝壳凿，用来削木钉和小槽。模拟设定。"
    },
    "木钉": {
      "kind": "material",
      "unit": "个",
      "kg": 0.05,
      "note": "削尖的小木钉，用来固定木板和木架。模拟设定。"
    },
    "细线": {
      "kind": "material",
      "unit": "根",
      "kg": 0.15,
      "note": "搓细的纤维线，用来缝东西和织网。模拟设定。"
    },
    "粗绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.5,
      "note": "三股搓成的粗绳，用来绑木架和吊床。模拟设定。"
    },
    "双股绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.5,
      "note": "两根纤维绳合搓的结实绳子。模拟设定。"
    },
    "草席": {
      "kind": "material",
      "unit": "张",
      "kg": 1,
      "note": "茅草片缝成的席子，可铺地或盖棚。模拟设定。"
    },
    "编织袋": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.4,
      "note": "草叶纤维编的提袋，装贝类更方便。模拟设定。"
    },
    "背篓": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.8,
      "note": "带背带的编织筐，打椰果时接果、背运。模拟设定。"
    },
    "网兜": {
      "kind": "tool",
      "unit": "张",
      "kg": 0.4,
      "note": "带口的小网兜，用来捞小蟹。模拟设定。"
    },
    "绳圈": {
      "kind": "material",
      "unit": "个",
      "kg": 0.3,
      "note": "盘好的活扣绳圈，用来做绊索。模拟设定。"
    },
    "绑扎带": {
      "kind": "material",
      "unit": "条",
      "kg": 0.1,
      "note": "短编织带，用来捆扎木架接头。模拟设定。"
    },
    "吊绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.6,
      "note": "搓得较长的吊床绳，约 0.6 kg。模拟设定。"
    },
    "叶编垫": {
      "kind": "material",
      "unit": "张",
      "kg": 0.4,
      "note": "大叶子缝成的垫子，用来做防潮垫和睡垫。模拟设定。"
    },
    "撒网": {
      "kind": "tool",
      "unit": "张",
      "kg": 0.8,
      "note": "细线织的大网，撒开捕鱼；和手网（小抄网）不同。模拟设定。"
    },
    "椰壳勺": {
      "kind": "container",
      "unit": "个",
      "L": 0.15,
      "kg": 0.12,
      "note": "带柄的小椰壳勺，约装 0.15 L。模拟设定。"
    },
    "大叶水囊": {
      "kind": "container",
      "unit": "个",
      "L": 0.8,
      "kg": 0.3,
      "note": "大叶子缝的储水囊，约装 0.8 L。模拟设定。"
    },
    "叶杯": {
      "kind": "container",
      "unit": "个",
      "L": 0.2,
      "kg": 0.05,
      "note": "大叶子折的小杯，约装 0.2 L。模拟设定。"
    },
    "木桶": {
      "kind": "container",
      "unit": "个",
      "L": 1.5,
      "kg": 1.2,
      "note": "用木板箍的小桶，约装 1.5 L，木钉固定、纤维绳提手；模拟设定。"
    },
    "木盆": {
      "kind": "container",
      "unit": "个",
      "L": 1.2,
      "kg": 0.8,
      "note": "木板拼的浅盆，约装 1.2 L。模拟设定。"
    },
    "石水槽": {
      "kind": "container",
      "unit": "个",
      "L": 1,
      "kg": 3,
      "note": "凿出凹槽的石水槽，约装 1 L。模拟设定。"
    },
    "椰壳提桶": {
      "kind": "container",
      "unit": "个",
      "L": 0.5,
      "kg": 0.25,
      "note": "带提绳的椰壳桶，约装 0.5 L。模拟设定。"
    },
    "编织储物筐": {
      "kind": "container",
      "unit": "个",
      "L": 0.8,
      "kg": 0.6,
      "note": "带盖的编织筐，可装蜗牛等采集物。模拟设定。"
    },
    "椰壳漏斗": {
      "kind": "container",
      "unit": "个",
      "L": 0.15,
      "kg": 0.1,
      "note": "底部开孔的椰壳漏斗，灌水用。模拟设定。"
    },
    "叶片储水袋": {
      "kind": "container",
      "unit": "个",
      "L": 0.4,
      "kg": 0.2,
      "note": "大叶子缝的扁水袋，约装 0.4 L。模拟设定。"
    },
    "火犁": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.4,
      "note": "槽木加木棒，来回摩擦生火。模拟设定。"
    },
    "火种盒": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.2,
      "note": "椰壳做的火种盒，里面放引火物，生火更稳。模拟设定。"
    },
    "引火绒": {
      "kind": "material",
      "unit": "团",
      "kg": 0.05,
      "note": "揉松的干纤维团，生火引火用。模拟设定。"
    },
    "干草束": {
      "kind": "material",
      "unit": "束",
      "kg": 0.2,
      "note": "晒干的草束，引火或添火用。模拟设定。"
    },
    "干柴堆": {
      "kind": "material",
      "unit": "堆",
      "kg": 1,
      "note": "晒干码好的柴堆，约 1 kg，生火用。模拟设定。"
    },
    "椰壳火把": {
      "kind": "tool",
      "unit": "支",
      "kg": 0.3,
      "note": "椰壳碗加木柄的火把，夜里照得亮。模拟设定。"
    },
    "木炭": {
      "kind": "material",
      "unit": "kg",
      "kg": 1,
      "note": "闷烧出来的木炭，耐烧、烟少，可做火种和夜钓灯。模拟设定。"
    },
    "火钳": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.2,
      "note": "木制夹火钳，夹木炭和热石用。模拟设定。"
    },
    "吹火筒": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.15,
      "note": "中间凿通的吹火筒，吹旺炭火用。模拟设定。"
    },
    "火绒团": {
      "kind": "material",
      "unit": "团",
      "kg": 0.1,
      "note": "裹了木炭粉的火绒团，生火引火用。模拟设定。"
    },
    "椰奶": {
      "kind": "food",
      "unit": "kg",
      "kcal": 2000,
      "kg": 1,
      "minutes": 5,
      "note": "椰肉捶碎挤出的奶白色汁，约 2000 kcal/kg（模拟设定）。"
    },
    "椰奶鱼": {
      "kind": "food",
      "unit": "kg",
      "kcal": 1080,
      "kg": 1,
      "minutes": 10,
      "note": "椰奶煮鱼，约 1080 kcal/kg（模拟设定）。"
    },
    "骨髓": {
      "kind": "food",
      "unit": "kg",
      "kcal": 2500,
      "kg": 1,
      "minutes": 8,
      "note": "烤热敲出的骨髓，热量高，约 2500 kcal/kg（模拟设定）。"
    },
    "椰蓉": {
      "kind": "food",
      "unit": "kg",
      "kcal": 3540,
      "kg": 1,
      "minutes": 5,
      "note": "石磨磨碎的椰肉，约 3540 kcal/kg（模拟设定）。"
    },
    "熏鸟肉": {
      "kind": "food",
      "unit": "kg",
      "kcal": 1700,
      "kg": 1,
      "minutes": 10,
      "note": "烟熏过的鸟肉，约 1700 kcal/kg（模拟设定）。"
    },
    "烤网": {
      "kind": "tool",
      "unit": "张",
      "kg": 0.4,
      "note": "木框细线烤网，架在火上烤鱼用。模拟设定。"
    },
    "石磨": {
      "kind": "tool",
      "unit": "个",
      "kg": 2,
      "note": "上下两片石头做的磨，用来磨椰蓉等。模拟设定。"
    },
    "石烤板": {
      "kind": "tool",
      "unit": "个",
      "kg": 1.5,
      "note": "凿平的薄石板，架在火上烤食物。模拟设定。"
    },
    "鱼肉松": {
      "kind": "food",
      "unit": "kg",
      "kcal": 625,
      "kg": 1,
      "minutes": 5,
      "note": "捶散的鱼肉松，约 625 kcal/kg（模拟设定）。"
    },
    "熏羊内脏": {
      "kind": "food",
      "unit": "kg",
      "kcal": 1250,
      "kg": 1,
      "minutes": 15,
      "note": "烟熏的羊内脏，约 1250 kcal/kg（模拟设定）。"
    },
    "鱼篓": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.5,
      "note": "口小肚大的编织鱼篓，浅水兜鱼用。模拟设定。"
    },
    "夜钓灯": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.35,
      "note": "椰壳做的小灯，夜里钓鱼照明。模拟设定。"
    },
    "饵料团": {
      "kind": "material",
      "unit": "团",
      "kg": 0.1,
      "note": "碎贝肉和鱼杂捏的饵团，放蟹笼用。模拟设定。"
    },
    "鱼竿架": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.3,
      "note": "插在岸边的鱼竿架，撑住钓竿省力。模拟设定。"
    },
    "鱼镖": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.4,
      "note": "绑骨尖的短鱼镖，浅水扎鱼用。模拟设定。"
    },
    "鱼串绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.1,
      "note": "穿鱼挂晒的短绳。模拟设定。"
    },
    "贝耙": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.6,
      "note": "木柄木齿的贝耙，礁滩耙贝用。模拟设定。"
    },
    "鱼叉绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.2,
      "note": "绑在鱼叉尾的回收绳。模拟设定。"
    },
    "熏鱼钩": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.15,
      "note": "挂鱼熏制用的木钩。模拟设定。"
    },
    "木桩": {
      "kind": "material",
      "unit": "根",
      "kg": 0.6,
      "note": "削尖的木桩，固定鱼闸和拦鱼设施。模拟设定。"
    },
    "投矛器": {
      "kind": "tool",
      "unit": "根",
      "kg": 0.5,
      "note": "带钩木托的投矛器，能把矛掷得更远更狠。模拟设定。"
    },
    "木棍棒": {
      "kind": "tool",
      "unit": "根",
      "kg": 1,
      "note": "一头重的木棍棒，打鸟用。模拟设定。"
    },
    "绊索": {
      "kind": "material",
      "unit": "根",
      "kg": 0.2,
      "note": "绳圈加木桩的绊索，用来下陷阱套鸟。模拟设定。"
    },
    "猎网": {
      "kind": "tool",
      "unit": "张",
      "kg": 0.9,
      "note": "改小的网，用来捕鸟。模拟设定。"
    },
    "弹弓": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.2,
      "note": "木叉纤维绳弹弓，打小石子用。模拟设定。"
    },
    "石球": {
      "kind": "material",
      "unit": "个",
      "kg": 0.1,
      "note": "磨圆的小石球，投石索和弹弓的弹丸。模拟设定。"
    },
    "陷阱木桩": {
      "kind": "material",
      "unit": "根",
      "kg": 0.5,
      "note": "削尖的陷阱用木桩。模拟设定。"
    },
    "羊皮绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.15,
      "note": "羊皮割的皮绳，做陷阱机关用。模拟设定。"
    },
    "骨哨": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.05,
      "note": "钻孔骨管做的哨子，模仿鸟叫诱鸟。模拟设定。"
    },
    "猎弓": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.6,
      "note": "木条和纤维绳做的猎弓，配箭使用。模拟设定。"
    },
    "箭": {
      "kind": "material",
      "unit": "支",
      "kg": 0.08,
      "note": "配猎弓用的木箭，三支约 0.24 kg。模拟设定。"
    },
    "石矛头": {
      "kind": "material",
      "unit": "个",
      "kg": 0.15,
      "note": "打制的三角石矛头，装在矛杆上。模拟设定。"
    },
    "石矛": {
      "kind": "tool",
      "unit": "根",
      "kg": 1.1,
      "note": "绑了石矛头的矛，猎山羊更稳。模拟设定。"
    },
    "防潮垫": {
      "kind": "material",
      "unit": "张",
      "kg": 1.2,
      "note": "夹茅草的厚垫子，铺在身下防潮。模拟设定。"
    },
    "屋顶铺层": {
      "kind": "material",
      "unit": "片",
      "kg": 0.8,
      "note": "叠缝的厚茅草片，铺在棚顶用。模拟设定。"
    },
    "草帘": {
      "kind": "material",
      "unit": "张",
      "kg": 0.6,
      "note": "挂起来围棚挡风的草帘。模拟设定。"
    },
    "羊皮睡袋": {
      "kind": "wear",
      "unit": "件",
      "kg": 1.5,
      "warm": 1,
      "note": "软羊皮缝的睡袋，穿上或钻进去时气温低于 27℃ 体感 +1℃（模拟设定）。"
    },
    "木枕": {
      "kind": "material",
      "unit": "个",
      "kg": 0.25,
      "note": "凿出来的木枕，高脚床配件。模拟设定。"
    },
    "地钉": {
      "kind": "material",
      "unit": "根",
      "kg": 0.2,
      "note": "削尖的短木钉，固定棚柱用。模拟设定。"
    },
    "睡垫": {
      "kind": "material",
      "unit": "张",
      "kg": 0.8,
      "note": "叶编垫加茅草片的睡垫。模拟设定。"
    },
    "吊床网": {
      "kind": "material",
      "unit": "张",
      "kg": 0.8,
      "note": "吊床的网面，配吊绳用。模拟设定。"
    },
    "大叶棚顶": {
      "kind": "material",
      "unit": "片",
      "kg": 0.7,
      "note": "大叶子缝的棚顶片。模拟设定。"
    },
    "草棚门帘": {
      "kind": "material",
      "unit": "张",
      "kg": 0.5,
      "note": "挂在草棚口的门帘。模拟设定。"
    },
    "草裙": {
      "kind": "wear",
      "unit": "件",
      "kg": 0.4,
      "sun_shade": 0.1,
      "guard": 0.1,
      "note": "遮体防刮、略遮腿部日晒；模拟设定。"
    },
    "遮阳帽": {
      "kind": "wear",
      "unit": "个",
      "kg": 0.15,
      "sun_shade": 0.45,
      "rainproof": 0.1,
      "note": "遮头顶暴晒、略挡小雨；模拟设定。"
    },
    "树皮凉鞋": {
      "kind": "wear",
      "unit": "副",
      "kg": 0.3,
      "guard": 0.25,
      "note": "防礁石枯枝扎脚，降低受伤率；模拟设定。"
    },
    "护手": {
      "kind": "wear",
      "unit": "副",
      "kg": 0.2,
      "guard": 0.2,
      "note": "做工防割伤磨泡，降低受伤率；模拟设定。"
    },
    "绑腿": {
      "kind": "wear",
      "unit": "副",
      "kg": 0.3,
      "guard": 0.2,
      "note": "防草丛划伤，降低受伤率；模拟设定。"
    },
    "大叶雨披": {
      "kind": "wear",
      "unit": "件",
      "kg": 0.5,
      "sun_shade": 0.2,
      "rainproof": 0.6,
      "note": "主要挡雨减速淋湿，兼略遮阳；模拟设定。"
    },
    "斗笠": {
      "kind": "wear",
      "unit": "个",
      "kg": 0.25,
      "sun_shade": 0.5,
      "rainproof": 0.45,
      "note": "遮阳挡雨两用；模拟设定。"
    },
    "护膝": {
      "kind": "wear",
      "unit": "副",
      "kg": 0.25,
      "guard": 0.15,
      "note": "跪地攀爬防擦伤，降低受伤率；模拟设定。"
    },
    "腰带": {
      "kind": "wear",
      "unit": "条",
      "kg": 0.15,
      "guard": 0.05,
      "note": "固定随身物护腰，轻量防护；模拟设定。"
    },
    "羊皮坎肩": {
      "kind": "wear",
      "unit": "件",
      "kg": 0.8,
      "warm": 2,
      "guard": 0.15,
      "note": "低温保暖 + 轻微防护；模拟设定。"
    },
    "磨刀石": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.8,
      "note": "凿平的磨石，磨骨刀用。模拟设定。"
    },
    "火把架": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.3,
      "note": "插火把的小木架，夜里采集用。模拟设定。"
    },
    "晾衣绳": {
      "kind": "material",
      "unit": "根",
      "kg": 0.3,
      "note": "晾衣服用的绳子和挂棍。模拟设定。"
    },
    "挂肉钩": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.15,
      "note": "挂肉熏制用的木钩。模拟设定。"
    },
    "晒鱼网": {
      "kind": "tool",
      "unit": "张",
      "kg": 0.4,
      "note": "细线编的晒鱼网，摊鱼晒干用。模拟设定。"
    },
    "木勺": {
      "kind": "container",
      "unit": "个",
      "L": 0.15,
      "kg": 0.12,
      "note": "木头凿的勺子，约装 0.15 L。模拟设定。"
    },
    "木铲": {
      "kind": "tool",
      "unit": "把",
      "kg": 0.6,
      "note": "木板削的铲子，挖坑用。模拟设定。"
    },
    "石铲": {
      "kind": "tool",
      "unit": "把",
      "kg": 1,
      "note": "石片绑木柄的石铲，挖硬土用。模拟设定。"
    },
    "木槌": {
      "kind": "tool",
      "unit": "个",
      "kg": 0.6,
      "note": "木头做的槌子，敲打用。模拟设定。"
    },
    "木盘": {
      "kind": "container",
      "unit": "个",
      "L": 0.3,
      "kg": 0.2,
      "note": "凿出来的浅木盘，约装 0.3 L。模拟设定。"
    }
  });
  Object.assign(STRUCTS, {
    "椰壳储水排": {
      "effect": "catch",
      "area_m2": 0.3,
      "cap_L": 2,
      "leak_h": 0.01,
      "note": "6 个椰壳碗排开架在木棍上接雨，接雨面 0.3 m²、存 2 L，每小时渗漏 1%（模拟设定）"
    },
    "木槽集雨器": {
      "effect": "catch",
      "area_m2": 0.8,
      "cap_L": 1.5,
      "leak_h": 0.02,
      "note": "木板拼成斜槽把雨导进水桶或水罐，接雨面 0.8 m²、存 1.5 L，每小时渗漏 2%（模拟设定）"
    },
    "石板灶": {
      "effect": "hearth",
      "note": "石板围成的灶：3 米内的火烧得慢 30%，下雨只多烧 2 倍（同火塘，模拟设定）"
    },
    "蟹饵笼": {
      "effect": "trap",
      "rid": "R07",
      "p_h": 0.08,
      "hold_max": 3,
      "note": "放饵的蟹笼：每小时进蟹概率 10%，最多存 4 只（模拟设定）"
    },
    "鱼闸": {
      "effect": "trap",
      "rid": "R05",
      "p_h": 0.07,
      "hold_max": 4,
      "note": "木板木桩围的鱼闸：涨潮时鱼进闸，每小时进鱼概率 10%，最多存 5 份（模拟设定）"
    },
    "绊索陷阱": {
      "effect": "trap",
      "rid": "R08",
      "p_h": 0.03,
      "hold_max": 2,
      "note": "鸟道上的绊索：每小时套到陆鸟概率 3%，最多存 2 只（模拟设定）"
    },
    "落木陷阱": {
      "effect": "trap",
      "rid": "R04",
      "p_h": 0.005,
      "hold_max": 1,
      "note": "木桩支起的落木陷阱：每小时抓到山羊概率 0.5%，最多存 1 只（模拟设定）"
    },
    "高脚床": {
      "shelter": false,
      "note": "离地木床：5 米内体感 +1℃（模拟设定）",
      "sleep_bonus": 0.2
    },
    "吊床": {
      "shelter": false,
      "note": "吊床：5 米内体感 +1℃（模拟设定）",
      "sleep_bonus": 0.18
    },
    "地铺": {
      "shelter": false,
      "note": "防潮垫加草席睡垫：5 米内体感 +1℃（模拟设定）",
      "sleep_bonus": 0.1
    },
    "大叶凉棚": {
      "shelter": true,
      "warm": 0,
      "note": "四根柱子撑起大叶棚顶：5 米内遮雨挡晒（模拟设定）"
    },
    "草棚": {
      "shelter": true,
      "warm": 1,
      "note": "草帘围成的小棚：5 米内遮雨挡晒、体感 +1℃（模拟设定）"
    },
    "铺层茅草棚": {
      "shelter": true,
      "warm": 2,
      "note": "加了两层屋顶铺层的茅草棚：5 米内遮雨挡晒、体感 +2℃（模拟设定）"
    }
  });
  add("M33", "make", "打制石刮刀", {"hours":0.75,"met":3,"success":0.7,"injury":0.04,"in":{"stone":1},"out":{"石刮刀":1},"tools":["石锤"],"needs":[],"note":"用石锤从石块上敲出厚刃石片再修边，比徒手打石刀多花 15 分钟、少一点割手风险；模拟设定。"});
  add("M34", "make", "用石刮刀刮削尖矛", {"hours":0.75,"met":3,"success":0.85,"injury":0,"in":{"wood":1},"out":{"尖矛":1},"tools":["石刮刀"],"needs":[],"note":"刮刀顺着木纹把木杆刮细刮尖，比用石刀削快 15 分钟、成功率一样；模拟设定。"});
  add("M35", "make", "磨制石凿", {"hours":1,"met":3,"success":0.65,"injury":0.04,"in":{"stone":1},"out":{"石凿":1},"tools":["石锤"],"needs":[],"note":"把石块敲成坯后蘸水在石头上磨出直刃，比打石刀费时、更难；模拟设定。"});
  add("M36", "make", "用石凿修整手斧", {"hours":1.25,"met":3,"success":0.7,"injury":0.03,"in":{"stone":1.5,"wood":0.5,"纤维绳":1},"out":{"手斧":1},"tools":["石凿"],"needs":[],"note":"用石凿把斧刃修齐、把绑柄的槽凿正，比只用石刀削快半小时、成功率从 0.6 提到 0.75；模拟设定。（复核下调成功率至 0.7、耗时 1.25h）"});
  add("M37", "make", "绑贝壳斧", {"hours":1,"met":3,"success":0.65,"injury":0.04,"in":{"shell_debris":0.5,"wood":0.5,"纤维绳":1},"out":{"贝壳斧":1},"tools":["石刀"],"needs":[],"note":"挑厚贝壳用石刀修出刃口，再用纤维绳绑在短木柄上，比做石手斧省石料、容易一点；模拟设定。"});
  add("M38", "make", "用火烤硬挖掘棒尖", {"hours":0.5,"met":1.5,"success":0.85,"injury":0,"in":{"挖掘棒":1},"out":{"尖头挖掘棒":1},"tools":[],"needs":["fire"],"note":"把挖掘棒尖埋在火灰里烤硬再磨尖，和烤硬矛尖一个做法、同样耗时和成功率；模拟设定。"});
  add("M39", "make", "磨制骨锥", {"hours":1,"met":1.5,"success":0.7,"injury":0,"in":{"骨头":0.1},"out":{"骨锥":1},"tools":["石刮刀"],"needs":[],"note":"用石刮刀把骨片刮细磨尖；比磨骨针费一倍骨头、还要先有石刮刀；模拟设定。"});
  add("M40", "make", "用骨锥缝皮水袋", {"hours":1.5,"met":1.5,"success":0.8,"injury":0,"in":{"羊皮":1,"纤维绳":1},"out":{"皮水袋":1},"tools":["骨锥"],"needs":[],"note":"骨锥扎孔比骨针省力，缝厚羊皮快半小时、成功率高 0.1；模拟设定。"});
  add("S25", "build", "用尖头挖掘棒挖陷坑", {"hours":4.5,"met":5.5,"success":0.75,"injury":0.03,"in":{},"out":{},"tools":["尖头挖掘棒"],"needs":[],"note":"尖头更容易扎进沙土，比用普通挖掘棒（6 小时、成功率 0.7）省 1.5 小时、成功率高 0.05；模拟设定。","struct":"陷坑"});
  add("G43", "gather", "用贝壳斧砍枯枝", {"hours":0.25,"met":4.5,"success":0.95,"injury":0.03,"in":{},"out":{},"tools":["贝壳斧"],"needs":[],"rid":"R01","mult":1.5,"note":"贝壳斧比徒手掰柴快一半，刃口不如石斧但砍断枯枝的成功率和徒手一样 0.95，产量是徒手 1.5 倍（手斧 2 倍）；模拟设定。"});
  add("G44", "gather", "用尖头挖掘棒挖白蚁巢", {"hours":0.75,"met":4,"success":0.6,"injury":0,"in":{},"out":{},"tools":["尖头挖掘棒"],"needs":[],"rid":"R14","mult":2,"note":"尖头凿朽木更利索，和普通挖掘棒同样挖 2 倍量，成功率从 0.55 提到 0.6；模拟设定。"});
  add("M41", "make", "找一块大石当石砧", {"hours":1,"met":3.5,"success":0.85,"injury":0.03,"in":{"stone":2.5},"out":{"石砧":1},"tools":[],"needs":[],"note":"找一块平整厚重的大石搬回营地当垫砧，打制石器时垫在下面更稳；模拟设定。"});
  add("M42", "make", "打制石锛", {"hours":1.5,"met":3,"success":0.6,"injury":0.04,"in":{"stone":1.5,"wood":0.5,"纤维绳":1},"out":{"石锛":1},"tools":["石刀","石砧"],"needs":[],"note":"把石块放在石砧上敲出偏刃，再绑上木柄；比手斧更专门用来刨木；模拟设定。"});
  add("M43", "make", "用石锛凿木板", {"hours":2,"met":4,"success":0.65,"injury":0.03,"in":{"wood":2},"out":{"木板":2},"tools":["石锛"],"needs":[],"note":"把木段用石锛一点点刨平凿成板，两块板约 1.2 kg，废料当柴；模拟设定。"});
  add("M44", "make", "削木楔", {"hours":0.5,"met":2.5,"success":0.85,"injury":0.02,"in":{"wood":0.5},"out":{"木楔":2},"tools":["石刀"],"needs":[],"note":"把短木棍削成一头尖的楔子，用来塞紧榫头或做陷阱机关；模拟设定。"});
  add("M45", "make", "做石钻", {"hours":1,"met":3,"success":0.6,"injury":0.04,"in":{"stone":0.5,"wood":0.5},"out":{"石钻":1},"tools":["石锤"],"needs":[],"note":"用石锤敲出一根带尖的细石条绑在木柄上，用来钻椰壳、骨头和贝壳；模拟设定。"});
  add("M46", "make", "用石钻钻贝壳鱼钩", {"hours":0.75,"met":2.5,"success":0.75,"injury":0.02,"in":{"shell_debris":0.1},"out":{"贝壳鱼钩":1},"tools":["石钻"],"needs":[],"note":"石钻钻出穿线孔比贝壳刮刀慢慢刮快，成功率高；多用一点空壳碎屑；模拟设定。"});
  add("M47", "make", "磨制骨凿", {"hours":1,"met":2.5,"success":0.65,"injury":0.01,"in":{"骨头":0.2},"out":{"骨凿":1},"tools":["石刮刀"],"needs":[],"note":"用石刮刀把粗骨片刮出平口当凿子，用来凿木碗、木槽；模拟设定。"});
  add("M48", "make", "用骨凿凿木碗", {"hours":1.5,"met":3,"success":0.55,"injury":0.02,"in":{"wood":1},"out":{"木碗":1},"tools":["骨凿"],"needs":[],"note":"把一截木头用骨凿慢慢掏空成碗，约 0.5 L 容量；费时但能做出比椰壳大的碗；模拟设定。"});
  add("U19", "use", "用木碗装水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["木碗"],"needs":[],"kind":"fill","note":"拿木碗到海边或水边舀水，容量 0.5 L；模拟设定。"});
  add("M49", "make", "磨制骨刮刀", {"hours":0.75,"met":2,"success":0.7,"injury":0.01,"in":{"骨头":0.15},"out":{"骨刮刀":1},"tools":["石刮刀"],"needs":[],"note":"把骨片磨成钝刃刮刀，用来刮软羊皮、刮鱼鳞；模拟设定。"});
  add("M50", "make", "用骨刮刀刮软羊皮", {"hours":2,"met":2.5,"success":0.75,"injury":0,"in":{"羊皮":1},"out":{"软羊皮":1},"tools":["骨刮刀"],"needs":[],"note":"把硬羊皮反复刮软，刮掉残肉，缝起来更服帖；模拟设定。"});
  add("M51", "make", "用软羊皮缝皮水袋", {"hours":1.5,"met":1.5,"success":0.8,"injury":0,"in":{"软羊皮":1,"纤维绳":1},"out":{"皮水袋":1},"tools":["骨针"],"needs":[],"note":"软羊皮更好缝，比直接用生羊皮快半小时、成功率高 0.1；模拟设定。"});
  add("M52", "make", "绑贝壳凿", {"hours":0.75,"met":2.5,"success":0.7,"injury":0.03,"in":{"shell_debris":0.3,"wood":0.3,"纤维绳":0.5},"out":{"贝壳凿":1},"tools":["石刀"],"needs":[],"note":"把厚贝壳修成窄口绑在小木柄上当凿子，用来削木钉、开浅槽；模拟设定。"});
  add("M53", "make", "用贝壳凿削木钉", {"hours":0.75,"met":2.5,"success":0.75,"injury":0.02,"in":{"wood":0.5},"out":{"木钉":3},"tools":["贝壳凿"],"needs":[],"note":"把细木条一头削尖做成木钉，三根约 0.15 kg；模拟设定。"});
  add("M54", "make", "搓细线", {"hours":0.5,"met":2,"success":0.85,"injury":0,"in":{"fiber":0.25},"out":{"细线":1},"tools":["石刀"],"needs":[],"note":"把草叶纤维撕细搓成缝线，一根约 0.15 kg，用来缝草席、织网；模拟设定。"});
  add("M55", "make", "搓粗绳", {"hours":0.75,"met":2.5,"success":0.85,"injury":0,"in":{"fiber":0.6},"out":{"粗绳":1},"tools":["石刀"],"needs":[],"note":"三股草叶纤维搓成粗绳，一根约 0.5 kg，能绑木架和床；模拟设定。"});
  add("M56", "make", "搓双股绳", {"hours":0.5,"met":2,"success":0.9,"injury":0,"in":{"纤维绳":2},"out":{"双股绳":1},"tools":[],"needs":[],"note":"把两根纤维绳并起来搓成双股，更结实，吊床和木架受力处用；模拟设定。"});
  add("M57", "make", "编草席", {"hours":1.5,"met":2.5,"success":0.8,"injury":0,"in":{"茅草片":2,"细线":1},"out":{"草席":1},"tools":["骨针"],"needs":[],"note":"两片茅草片用细线缝成一张草席，铺地或盖棚都行；模拟设定。"});
  add("M58", "make", "编编织袋", {"hours":1,"met":2.5,"success":0.8,"injury":0,"in":{"fiber":1,"细线":1},"out":{"编织袋":1},"tools":["骨针"],"needs":[],"note":"用草叶纤维编成带提口的袋子，装贝、装杂物比手捧省事；模拟设定。"});
  add("M59", "make", "编背篓", {"hours":2,"met":3,"success":0.75,"injury":0.02,"in":{"fiber":1.5,"wood":1,"纤维绳":1},"out":{"背篓":1},"tools":["石刀"],"needs":[],"note":"编成能背在身上的筐，背椰果和柴省力；模拟设定。"});
  add("M60", "make", "编网兜", {"hours":1,"met":2,"success":0.7,"injury":0,"in":{"细线":2,"纤维绳":1},"out":{"网兜":1},"tools":["骨针"],"needs":[],"note":"细线编成带口的小网兜，捞小蟹、装零碎；模拟设定。"});
  add("M61", "make", "盘绳圈", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{"纤维绳":1},"out":{"绳圈":1},"tools":[],"needs":[],"note":"把纤维绳盘成带活扣的圈，做绊索陷阱的底子；模拟设定。"});
  add("M62", "make", "编绑扎带", {"hours":0.5,"met":2,"success":0.9,"injury":0,"in":{"fiber":0.3,"纤维绳":0.2},"out":{"绑扎带":2},"tools":[],"needs":[],"note":"编成两条短扎带，绑木架、绑床脚比长绳方便；模拟设定。"});
  add("M63", "make", "搓吊绳", {"hours":1,"met":2.5,"success":0.85,"injury":0,"in":{"纤维绳":2,"fiber":0.5},"out":{"吊绳":1},"tools":[],"needs":[],"note":"多股纤维绳加草叶纤维搓成一根吊床用的长绳，能挂住一个人；模拟设定。"});
  add("M64", "make", "编叶编垫", {"hours":0.75,"met":2,"success":0.8,"injury":0,"in":{"fiber":0.5,"细线":1},"out":{"叶编垫":1},"tools":["骨针"],"needs":[],"note":"大叶子叠齐用细线缝成垫子，防潮垫和睡垫的底子；模拟设定。"});
  add("M65", "make", "织撒网", {"hours":3,"met":2.5,"success":0.6,"injury":0.02,"in":{"细线":4,"纤维绳":1},"out":{"撒网":1},"tools":["骨针"],"needs":[],"note":"用细线织成一张能撒开的大网，比手网大但织起来费时；模拟设定。"});
  add("G45", "gather", "用编织袋装贝", {"hours":0.5,"met":3.5,"success":0.85,"injury":0,"in":{},"out":{},"tools":["编织袋"],"needs":[],"rid":"R06","mult":2,"note":"提着编织袋摸贝，比徒手多装一倍、成功率 0.85；模拟设定。"});
  add("G46", "gather", "用长竿和背篓打椰果", {"hours":0.5,"met":3.5,"success":0.95,"injury":0.01,"in":{},"out":{},"tools":["长竿","背篓"],"needs":[],"rid":"R03","mult":2,"note":"背上背篓接住打下的椰果，果子不易摔坏，成功率高一点、受伤更低；模拟设定。"});
  add("G47", "gather", "用网兜捞小蟹", {"hours":0.5,"met":3.5,"success":0.7,"injury":0,"in":{},"out":{},"tools":["网兜"],"needs":[],"rid":"R07","mult":2,"note":"用网兜扣住礁石缝里的小蟹，比手网好使一点；模拟设定。"});
  add("G48", "gather", "用撒网捕鱼", {"hours":1,"met":3.5,"success":0.55,"injury":0,"in":{},"out":{},"tools":["撒网"],"needs":[],"rid":"R05","mult":2,"note":"在礁岸浅水撒网再慢慢收，产量 2 倍、成功率 0.55，比手网和钓竿高一点；模拟设定。"});
  add("M66", "make", "削椰壳勺", {"hours":0.5,"met":2,"success":0.75,"injury":0.02,"in":{"椰壳碗":1},"out":{"椰壳勺":1},"tools":["石刀"],"needs":[],"note":"把半个椰壳削小削出勺柄，舀水舀汤方便；模拟设定。"});
  add("M67", "make", "缝大叶水囊", {"hours":1,"met":2.5,"success":0.7,"injury":0,"in":{"fiber":0.4,"纤维绳":1},"out":{"大叶水囊":1},"tools":["骨针"],"needs":[],"note":"多层大叶子缝成囊再留口扎紧，约装 0.8 L，比皮水袋省皮；模拟设定。"});
  add("M68", "make", "折叶杯", {"hours":0.25,"met":1.5,"success":0.8,"injury":0,"in":{"fiber":0.1},"out":{"叶杯":1},"tools":[],"needs":[],"note":"折几片大叶子用细纤维别住当杯子，约 0.2 L；模拟设定。"});
  add("M69", "make", "箍木桶", {"hours":2,"met":4,"success":0.6,"injury":0.03,"in":{"木板":3,"木钉":2,"纤维绳":1},"out":{"木桶":1},"tools":["石凿"],"needs":[],"note":"木板拼成桶身、木钉固定、纤维绳箍紧，约装 1.5 L，比椰壳容器大得多；模拟设定。（复核将容量调为 1.5L，与皮水袋齐平，笨重不便远带）"});
  add("M70", "make", "拼木盆", {"hours":1.5,"met":3.5,"success":0.65,"injury":0.02,"in":{"木板":2,"木钉":2},"out":{"木盆":1},"tools":["石凿"],"needs":[],"note":"两块木板拼成浅盆，约装 1.2 L，放地上接雨或洗东西；模拟设定。"});
  add("M71", "make", "凿石水槽", {"hours":2,"met":4.5,"success":0.6,"injury":0.03,"in":{"stone":3},"out":{"石水槽":1},"tools":["石凿"],"needs":[],"note":"把大石块用石凿凿出凹槽存水，重但不怕火，约装 1 L；模拟设定。"});
  add("M72", "make", "做椰壳提桶", {"hours":0.75,"met":2,"success":0.8,"injury":0.02,"in":{"椰壳碗":1,"纤维绳":1},"out":{"椰壳提桶":1},"tools":["石刀"],"needs":[],"note":"给椰壳碗穿一根提绳，装 0.5 L 水提着走；模拟设定。"});
  add("M73", "make", "编编织储物筐", {"hours":1.5,"met":3,"success":0.75,"injury":0,"in":{"fiber":1.5,"纤维绳":1},"out":{"编织储物筐":1},"tools":["石刀"],"needs":[],"note":"编一个带盖的储物筐，装蜗牛、贝壳、干东西不散落；模拟设定。"});
  add("M74", "make", "做椰壳漏斗", {"hours":0.5,"met":2,"success":0.7,"injury":0.02,"in":{"椰壳碗":1},"out":{"椰壳漏斗":1},"tools":["石刀"],"needs":[],"note":"把椰壳碗底削出小孔当漏斗，往水袋、水罐里灌水不洒；模拟设定。"});
  add("M75", "make", "缝叶片储水袋", {"hours":0.75,"met":2,"success":0.7,"injury":0,"in":{"fiber":0.3,"纤维绳":1,"细线":1},"out":{"叶片储水袋":1},"tools":["骨针"],"needs":[],"note":"大叶子缝成扁袋，约装 0.4 L，轻便但不如皮水袋耐用；模拟设定。"});
  add("S26", "build", "摆椰壳储水排", {"hours":1,"met":2.5,"success":0.85,"injury":0.02,"in":{"椰壳碗":6,"wood":1,"纤维绳":1},"out":{},"tools":[],"needs":[],"note":"把六个椰壳碗排成一排架在木棍上，接雨面约 0.3 m²、存 2 L，比椰壳集雨阵大；模拟设定。","struct":"椰壳储水排"});
  add("S27", "build", "搭木槽集雨器", {"hours":1.5,"met":3,"success":0.75,"injury":0.02,"in":{"木板":2,"木钉":2},"out":{},"tools":["石凿"],"needs":[],"note":"两块木板拼成斜槽，雨顺着槽流进水桶，接雨面 0.8 m²、存 1.5 L；模拟设定。","struct":"木槽集雨器"});
  add("U20", "use", "用椰壳勺舀水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["椰壳勺"],"needs":[],"kind":"fill","note":"用椰壳勺把水舀进随身容器；模拟设定。"});
  add("U21", "use", "用大叶水囊装水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["大叶水囊"],"needs":[],"kind":"fill","note":"把大叶水囊按进水里灌满，约 0.8 L；模拟设定。"});
  add("U22", "use", "用叶杯装水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["叶杯"],"needs":[],"kind":"fill","note":"用叶杯舀水喝或倒进容器；模拟设定。"});
  add("U23", "use", "用木桶打水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["木桶"],"needs":[],"kind":"fill","note":"提木桶到水边打水，一次能装 2 L；模拟设定。"});
  add("U24", "use", "用木盆接雨", {"hours":1,"met":1.2,"success":0.95,"injury":0,"in":{},"out":{},"tools":["木盆"],"needs":["rain"],"kind":"rain_fill","area_per_L":0.1,"note":"下雨时把木盆摆出去接雨，按容量装水；模拟设定。"});
  add("U25", "use", "用石水槽储水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["石水槽"],"needs":[],"kind":"fill","note":"把石水槽放在水边接水存着，约 1 L；模拟设定。"});
  add("U26", "use", "用椰壳提桶打水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["椰壳提桶"],"needs":[],"kind":"fill","note":"提着椰壳提桶打水，约 0.5 L；模拟设定。"});
  add("U27", "use", "用椰壳漏斗灌水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["椰壳漏斗"],"needs":[],"kind":"fill","note":"把水通过椰壳漏斗灌进随身容器；模拟设定。"});
  add("U28", "use", "用叶片储水袋装水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["叶片储水袋"],"needs":[],"kind":"fill","note":"把叶片储水袋灌满，约 0.4 L；模拟设定。"});
  add("G49", "gather", "用编织储物筐装蜗牛", {"hours":0.5,"met":2.5,"success":0.65,"injury":0,"in":{},"out":{},"tools":["编织储物筐"],"needs":[],"rid":"R11","mult":2,"note":"雨后或夜里把蜗牛捡进带盖储物筐，一次 2 倍量、成功率 0.65；模拟设定。"});
  add("M76", "make", "做火犁", {"hours":0.75,"met":2.5,"success":0.75,"injury":0.03,"in":{"wood":1},"out":{"火犁":1},"tools":["石刀"],"needs":[],"note":"削一条带槽的硬木条和一根木棒，来回摩擦生火；模拟设定。"});
  add("M77", "make", "做火种盒", {"hours":0.75,"met":2.5,"success":0.7,"injury":0.02,"in":{"椰壳碗":1,"fiber":0.2,"wood":0.2},"out":{"火种盒":1},"tools":["石刀"],"needs":[],"note":"用椰壳碗做盒，垫干纤维放木炭和引火物，保住火种；模拟设定。"});
  add("M78", "make", "做引火绒", {"hours":0.25,"met":1.5,"success":0.85,"injury":0,"in":{"fiber":0.1},"out":{"引火绒":1},"tools":[],"needs":[],"note":"把干草叶纤维撕松揉成一小团，一点就着；模拟设定。"});
  add("M79", "make", "扎干草束", {"hours":0.5,"met":1.8,"success":0.9,"injury":0,"in":{"fiber":0.3},"out":{"干草束":1},"tools":[],"needs":["sun"],"note":"晴天把干草扎成一束，烧得快、火苗大，引火用；模拟设定。"});
  add("M80", "make", "晒干柴堆", {"hours":1,"met":2,"success":0.9,"injury":0,"in":{"wood":1.2},"out":{"干柴堆":1},"tools":[],"needs":["sun"],"note":"把枯木摊开晒干码成一堆，湿柴点不着、干柴好烧；模拟设定。"});
  add("M81", "make", "做椰壳火把", {"hours":0.5,"met":2,"success":0.8,"injury":0.02,"in":{"椰壳碗":1,"fiber":0.1,"wood":0.2},"out":{"椰壳火把":1},"tools":["石刀"],"needs":[],"note":"椰壳碗里塞纤维绑在木柄上，烧得比普通火把久一点，夜里照明用；模拟设定。"});
  add("M82", "make", "闷烧木炭", {"hours":1.5,"met":3,"success":0.7,"injury":0.02,"in":{"wood":1.5},"out":{"木炭":0.5},"tools":["火钳","吹火筒"],"needs":["fire"],"note":"把柴烧透后用灰盖住闷成炭，1.5 kg 柴出 0.5 kg 木炭，耐烧、烟少；模拟设定。"});
  add("M83", "make", "做火钳", {"hours":0.75,"met":2.5,"success":0.8,"injury":0.01,"in":{"wood":1},"out":{"火钳":1},"tools":["石刀"],"needs":[],"note":"两根弯木条在一头绑紧成夹子，夹热石、夹木炭不烫手；模拟设定。"});
  add("M84", "make", "做吹火筒", {"hours":0.75,"met":2.5,"success":0.7,"injury":0.02,"in":{"wood":0.5},"out":{"吹火筒":1},"tools":["石凿"],"needs":[],"note":"把细木杆中间凿通当吹管，对着火炭吹气助燃；模拟设定。"});
  add("M85", "make", "做火绒团", {"hours":0.5,"met":2,"success":0.85,"injury":0,"in":{"fiber":0.2,"木炭":0.1},"out":{"火绒团":1},"tools":["石锤"],"needs":[],"note":"干纤维裹木炭粉捶成绒团，一点就着，比普通引火绒稳；模拟设定。"});
  add("S28", "build", "用火犁摩擦生火", {"hours":0.5,"met":3,"success":0.65,"injury":0.03,"in":{"wood":1,"fiber":0.1},"out":{},"tools":["火犁"],"needs":["dry"],"note":"用火犁槽木来回摩擦出火星点着引火物，比徒手钻木稳一点、同样 0.5 小时；模拟设定。","struct":"火堆"});
  add("S29", "build", "用火种盒生火", {"hours":0.25,"met":2,"success":0.9,"injury":0.01,"in":{"wood":1,"fiber":0.1},"out":{},"tools":["火种盒"],"needs":["dry"],"note":"从火种盒里倒出火种和引火物，轻轻吹着就生起火，省时又稳；模拟设定。","struct":"火堆"});
  add("S30", "build", "用引火绒生火", {"hours":0.25,"met":2,"success":0.75,"injury":0.02,"in":{"wood":1,"引火绒":1},"out":{},"tools":[],"needs":["dry"],"note":"把引火绒放在柴底下先点着，比干草好起火，不用额外工具；模拟设定。","struct":"火堆"});
  add("S31", "build", "用干草束引火", {"hours":0.25,"met":2,"success":0.8,"injury":0.02,"in":{"wood":1,"干草束":1},"out":{},"tools":[],"needs":["dry"],"note":"干草束火苗大，先把细柴点着再添粗柴；模拟设定。","struct":"火堆"});
  add("S32", "build", "用干柴堆生大篝火", {"hours":1,"met":3,"success":0.7,"injury":0.03,"in":{"干柴堆":8,"fiber":0.5},"out":{},"tools":[],"needs":["dry"],"note":"把晒好的干柴堆成大火堆，一点就着、少烟；模拟设定。","struct":"大篝火"});
  add("S33", "build", "用火绒团生火", {"hours":0.25,"met":2,"success":0.9,"injury":0.01,"in":{"wood":1,"火绒团":1},"out":{},"tools":[],"needs":["dry"],"note":"火绒团里裹了木炭粉，火星一碰就着，生火成功率高；模拟设定。","struct":"火堆"});
  add("U29", "use", "把木炭添进火里", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{"木炭":0.5},"out":{},"tools":[],"needs":["fire"],"kind":"fuel","fuel_kg":0.5,"note":"把 0.5 kg 木炭添进火里，约等于 0.5 kg 干柴但烧得稳、烟少；模拟设定。"});
  add("G50", "gather", "举椰壳火把夜里摸贝", {"hours":0.5,"met":3.5,"success":0.65,"injury":0.04,"in":{},"out":{},"tools":["椰壳火把"],"night_ok":true,"needs":[],"rid":"R06","mult":1.2,"note":"椰壳火把烧得久，夜里退潮能多摸一点贝；模拟设定。"});
  add("F31", "make", "榨椰奶", {"hours":0.5,"met":2.5,"success":0.8,"injury":0.02,"in":{"椰肉":0.5},"out":{"椰奶":0.4},"tools":["石锤"],"needs":[],"note":"把椰肉捶碎挤汁，0.5 kg 椰肉出 0.4 kg 椰奶；模拟设定。"});
  add("F32", "make", "椰奶煮鱼", {"hours":0.5,"met":2,"success":0.85,"injury":0.02,"in":{"raw_fish":0.5,"椰奶":0.2},"out":{"椰奶鱼":0.6},"tools":["椰壳碗"],"needs":["fire"],"note":"用椰壳碗把鱼和椰奶在火上煮，0.5 kg 鱼加 0.2 kg 椰奶出一份；模拟设定。（按主站热量守恒口径折算：650 kcal / 0.6 kg ≈ 1080）"});
  add("F33", "make", "敲骨取髓", {"hours":0.5,"met":2.5,"success":0.7,"injury":0.03,"in":{"骨头":0.5},"out":{"骨髓":0.1},"tools":["石锤"],"needs":["fire"],"note":"把骨头在火上烤热再用石锤敲开取髓，0.5 kg 骨头出 0.1 kg 骨髓；模拟设定。骨头在主站不计热量，骨髓是从中取出的新增可食部分。"});
  add("F34", "make", "用石磨磨椰蓉", {"hours":0.5,"met":2.5,"success":0.9,"injury":0,"in":{"椰肉":0.3},"out":{"椰蓉":0.3},"tools":["石磨"],"needs":[],"note":"把椰肉在石磨上磨碎成椰蓉，口感细、好入口；模拟设定。"});
  add("F35", "make", "在熏架上熏鸟肉", {"hours":1.5,"met":1.5,"success":0.9,"injury":0,"in":{"生鸟肉":0.15},"out":{"熏鸟肉":0.15},"tools":[],"needs":["fire","rack:smoke"],"note":"把鸟肉挂在熏架上用烟火熏干，和熏鱼一个做法；模拟设定。"});
  add("M86", "make", "编烤网", {"hours":1,"met":2.5,"success":0.7,"injury":0.02,"in":{"细线":2,"纤维绳":1,"wood":0.3},"out":{"烤网":1},"tools":["骨针"],"needs":[],"note":"细线编成网片绑在木框上，架在火上烤鱼不粘灰；模拟设定。"});
  add("M87", "make", "做石磨", {"hours":2,"met":4,"success":0.6,"injury":0.03,"in":{"stone":2},"out":{"石磨":1},"tools":["石凿"],"needs":[],"note":"两块石头凿出磨面叠在一起，能把椰肉、骨头磨碎；模拟设定。"});
  add("M88", "make", "做石烤板", {"hours":1.5,"met":3.5,"success":0.65,"injury":0.03,"in":{"stone":1.5},"out":{"石烤板":1},"tools":["石凿"],"needs":[],"note":"把薄石板凿平当烤板，架在火上烤鱼烤肉不直接沾灰；模拟设定。"});
  add("F36", "make", "用石烤板烤鱼", {"hours":0.25,"met":1.8,"success":0.95,"injury":0,"in":{"raw_fish":0.5},"out":{"烤鱼":0.5},"tools":["石烤板"],"needs":["fire"],"note":"把鱼放石烤板上烤，不沾灰、熟得匀，成功率高；模拟设定。"});
  add("F37", "make", "用烤网烤鱼", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{"raw_fish":0.5},"out":{"烤鱼":0.5},"tools":["烤网"],"needs":["fire"],"note":"鱼放在烤网上翻面烤，火力匀、不容易焦；模拟设定。"});
  add("F38", "make", "炒鱼肉松", {"hours":0.5,"met":2.5,"success":0.75,"injury":0.02,"in":{"鱼干":0.5},"out":{"鱼肉松":0.4},"tools":["石烤板","石锤"],"needs":["fire"],"note":"把鱼干在石烤板上烘脆再捶散成松，0.5 kg 鱼干出 0.4 kg 鱼肉松；模拟设定。（按主站热量守恒口径折算：250 kcal / 0.4 kg = 625）"});
  add("F39", "make", "在熏架上熏羊内脏", {"hours":3,"met":1.5,"success":0.9,"injury":0,"in":{"羊内脏":1},"out":{"熏羊内脏":1},"tools":[],"needs":["fire","rack:smoke"],"note":"把羊内脏挂在熏架上熏，和熏羊肉一样处理；模拟设定。"});
  add("S34", "build", "搭石板灶", {"hours":1.5,"met":4,"success":0.9,"injury":0.03,"in":{"stone":8},"out":{},"tools":["石凿"],"needs":[],"note":"用石板围一个挡风灶台，比火塘费石料但更规整；效果同火塘；模拟设定。","struct":"石板灶"});
  add("E31", "eat", "喝椰奶", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"椰奶","note":"直接喝椰奶，热量按椰奶算；模拟设定。"});
  add("E32", "eat", "吃椰奶鱼", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"椰奶鱼","note":"吃椰奶煮鱼，热量按椰奶鱼算；模拟设定。"});
  add("E33", "eat", "吃骨髓", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"骨髓","note":"吃敲出来的骨髓，热量按骨髓算；模拟设定。"});
  add("E34", "eat", "吃椰蓉", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"椰蓉","note":"吃磨碎的椰蓉，热量按椰蓉算；模拟设定。"});
  add("E35", "eat", "吃熏鸟肉", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"熏鸟肉","note":"吃熏鸟肉，热量按熏鸟肉算；模拟设定。"});
  add("E36", "eat", "吃鱼肉松", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"鱼肉松","note":"吃鱼肉松，热量按鱼肉松算；模拟设定。"});
  add("E37", "eat", "吃熏羊内脏", {"hours":0.25,"met":1.5,"success":1,"injury":0,"in":{},"out":{},"tools":[],"needs":[],"food":"熏羊内脏","note":"吃熏羊内脏，热量按熏羊内脏算；模拟设定。"});
  add("M89", "make", "编鱼篓", {"hours":1.5,"met":2.5,"success":0.75,"injury":0,"in":{"fiber":1,"纤维绳":1},"out":{"鱼篓":1},"tools":["石刀"],"needs":[],"note":"编一个口小肚大的鱼篓，放在浅水里兜鱼，也能装活鱼；模拟设定。"});
  add("M90", "make", "做夜钓灯", {"hours":0.75,"met":2.5,"success":0.7,"injury":0.02,"in":{"椰壳碗":1,"木炭":0.2,"fiber":0.1},"out":{"夜钓灯":1},"tools":["石刀"],"needs":["fire"],"note":"椰壳碗里放木炭和纤维做的小灯，夜里能照着浮漂钓鱼；模拟设定。需点火引燃木炭照明。"});
  add("M91", "make", "捏饵料团", {"hours":0.5,"met":2,"success":0.8,"injury":0.02,"in":{"shell_debris":0.2,"raw_fish":0.1},"out":{"饵料团":1},"tools":["石刀"],"needs":[],"note":"把碎贝肉和鱼杂剁碎捏成团，放蟹笼里当饵，腥味招蟹；模拟设定。"});
  add("M92", "make", "做鱼竿架", {"hours":0.5,"met":2,"success":0.8,"injury":0.01,"in":{"wood":0.5,"纤维绳":0.5,"木钉":1},"out":{"鱼竿架":1},"tools":["石刀"],"needs":[],"note":"木棍加木钉做个小架子插在岸边撑住钓竿，不用一直举着；模拟设定。"});
  add("M93", "make", "磨鱼镖", {"hours":1,"met":3,"success":0.65,"injury":0.04,"in":{"wood":0.5,"骨头":0.1,"纤维绳":0.5},"out":{"鱼镖":1},"tools":["石刮刀"],"needs":[],"note":"短木杆头上绑磨尖的骨片做鱼镖，比长矛轻，扎浅水鱼灵活；模拟设定。"});
  add("M94", "make", "搓鱼串绳", {"hours":0.25,"met":1.5,"success":0.9,"injury":0,"in":{"纤维绳":0.5},"out":{"鱼串绳":1},"tools":[],"needs":[],"note":"把纤维绳拆细搓成串鱼用的短绳，穿鱼鳃挂起来晒；模拟设定。"});
  add("M95", "make", "做贝耙", {"hours":1,"met":2.5,"success":0.75,"injury":0.02,"in":{"wood":1,"木钉":2},"out":{"贝耙":1},"tools":["石刀"],"needs":[],"note":"长木柄一头钉几根木齿，在礁滩上耙贝比手摸快；模拟设定。"});
  add("M96", "make", "搓鱼叉绳", {"hours":0.5,"met":2,"success":0.85,"injury":0,"in":{"纤维绳":0.5,"细线":0.5},"out":{"鱼叉绳":1},"tools":[],"needs":[],"note":"细而结实的绳子，一头绑鱼叉尾一头系手腕，叉到鱼能收回来；模拟设定。"});
  add("M97", "make", "做熏鱼钩", {"hours":0.5,"met":2,"success":0.75,"injury":0.01,"in":{"wood":0.3,"纤维绳":0.3},"out":{"熏鱼钩":1},"tools":["石刀"],"needs":[],"note":"削一个带钩的木钩，挂鱼挂在熏架横杆上，鱼不叠在一起熏得匀；模拟设定。"});
  add("M98", "make", "削木桩", {"hours":0.5,"met":2.5,"success":0.9,"injury":0.02,"in":{"wood":0.6},"out":{"木桩":1},"tools":["石刀"],"needs":[],"note":"把枯木削尖一头做成木桩，插在浅水里固定鱼闸和鱼梁；模拟设定。"});
  add("S35", "build", "下蟹饵笼", {"hours":1,"met":2.5,"success":0.8,"injury":0.02,"in":{"饵料团":2,"纤维绳":1,"wood":0.5},"out":{},"tools":[],"needs":["shore"],"note":"在礁岸放带饵的蟹笼，饵味招蟹进笼，比空蟹笼进得多、存得也多；模拟设定。（复核调回 0.08/3 与主站蟹笼齐平）","struct":"蟹饵笼"});
  add("S36", "build", "搭鱼闸", {"hours":2,"met":3,"success":0.7,"injury":0.04,"in":{"木板":2,"木桩":2},"out":{},"tools":[],"needs":["shore","daylight"],"note":"用木板和木桩在礁岸浅水围一道小闸，退潮困鱼，比编鱼笼存得多；模拟设定。（复核下调为 0.07/4）","struct":"鱼闸"});
  add("G51", "gather", "用鱼篓兜鱼", {"hours":1,"met":3.5,"success":0.45,"injury":0,"in":{},"out":{},"tools":["鱼篓"],"needs":[],"rid":"R05","mult":1.5,"note":"把鱼篓放在浅水鱼道里，鱼游进去再提起来，比徒手稳；模拟设定。"});
  add("G52", "gather", "用夜钓灯钓鱼", {"hours":1,"met":2,"success":0.5,"injury":0,"in":{},"out":{},"tools":["钓竿","夜钓灯"],"night_ok":true,"needs":["fire"],"rid":"R05","mult":1.5,"note":"夜里点夜钓灯照着水面钓鱼，天黑也能钓，成功率 0.5；模拟设定。需身边有火源引亮。"});
  add("G53", "gather", "用钓竿和鱼竿架钓鱼", {"hours":1,"met":1.5,"success":0.55,"injury":0,"in":{},"out":{},"tools":["钓竿","鱼竿架"],"needs":[],"rid":"R05","mult":2,"note":"钓竿架在竿架上不用一直举着，人省力、提竿更及时；模拟设定。"});
  add("G54", "gather", "用鱼镖扎鱼", {"hours":1,"met":3.5,"success":0.4,"injury":0.04,"in":{},"out":{},"tools":["鱼镖"],"needs":[],"rid":"R05","mult":1.5,"note":"短鱼镖比长矛灵活，浅水里扎鱼成功率高一点；模拟设定。"});
  add("G55", "gather", "用贝耙耙贝", {"hours":0.5,"met":3,"success":0.85,"injury":0,"in":{},"out":{},"tools":["贝耙"],"needs":[],"rid":"R06","mult":2,"note":"用贝耙在礁滩浅沙里耙贝，比手摸和篮子快、成功率高；模拟设定。（复核下调成功率至 0.85）"});
  add("G56", "gather", "用系绳鱼叉叉鱼", {"hours":1,"met":4,"success":0.5,"injury":0.02,"in":{},"out":{},"tools":["鱼叉","鱼叉绳"],"needs":[],"rid":"R05","mult":2,"note":"鱼叉尾系绳，叉中后能拉回来，少丢鱼叉也少被拖伤；模拟设定。"});
  add("F40", "make", "把鱼串在绳上挂晾晒架", {"hours":2.5,"met":1.3,"success":0.95,"injury":0,"in":{"raw_fish":0.5,"鱼串绳":1},"out":{"鱼干":0.5},"tools":[],"needs":["sun","rack:dry"],"note":"用鱼串绳穿鱼挂晾晒架，鱼分开挂干得快，比散摊快半小时；模拟设定。"});
  add("F41", "make", "用熏鱼钩挂鱼熏", {"hours":2.5,"met":1.3,"success":0.95,"injury":0,"in":{"raw_fish":0.5},"out":{"熏鱼":0.5},"tools":["熏鱼钩"],"needs":["fire","rack:smoke"],"note":"用熏鱼钩把鱼分开挂在熏架上，烟绕得匀，比直接放架上快半小时；模拟设定。"});
  add("M99", "make", "做投矛器", {"hours":1.5,"met":3,"success":0.6,"injury":0.03,"in":{"wood":1,"纤维绳":0.5},"out":{"投矛器":1},"tools":["石刀"],"needs":[],"note":"削一条带钩的木托，卡住矛尾增加掷出力量，太平洋岛屿传统狩猎工具；模拟设定。传统做法参考，具体数值为模拟设定。"});
  add("M100", "make", "削木棍棒", {"hours":0.75,"met":3,"success":0.85,"injury":0.02,"in":{"wood":1.5},"out":{"木棍棒":1},"tools":["石刀"],"needs":[],"note":"把粗树枝削成一头重的棍棒，打鸟、防身都能用；模拟设定。"});
  add("M101", "make", "编绊索", {"hours":0.5,"met":2,"success":0.8,"injury":0,"in":{"绳圈":1,"wood":0.2},"out":{"绊索":1},"tools":["石刀"],"needs":[],"note":"绳圈接一小段木桩做绊脚套，鸟走过就会被套住；模拟设定。"});
  add("M102", "make", "织猎网", {"hours":2,"met":2.5,"success":0.65,"injury":0.02,"in":{"撒网":1,"纤维绳":1},"out":{"猎网":1},"tools":["骨针"],"needs":[],"note":"把撒网改小加细绳，挂在高草或鸟道上扑鸟；模拟设定。"});
  add("M103", "make", "做弹弓", {"hours":0.75,"met":2.5,"success":0.75,"injury":0.02,"in":{"wood":0.5,"纤维绳":0.5},"out":{"弹弓":1},"tools":["石刀"],"needs":[],"note":"Y 形木叉绑上纤维绳弹筋，兜小石子打鸟；模拟设定。"});
  add("M104", "make", "磨石球", {"hours":0.75,"met":3,"success":0.7,"injury":0.02,"in":{"stone":0.5},"out":{"石球":4},"tools":["石锤"],"needs":[],"note":"把碎石块磨成圆石球，投石索甩出去比不规则石块飞得稳；模拟设定。"});
  add("M105", "make", "削陷阱木桩", {"hours":0.5,"met":2.5,"success":0.9,"injury":0.02,"in":{"wood":0.5},"out":{"陷阱木桩":1},"tools":["石刀"],"needs":[],"note":"把木棍削尖做落木陷阱的支架和坠木刺；模拟设定。"});
  add("M106", "make", "割羊皮绳", {"hours":1,"met":2.5,"success":0.7,"injury":0.02,"in":{"羊皮":1},"out":{"羊皮绳":3},"tools":["石刀"],"needs":[],"note":"把一张羊皮割成三条皮绳，韧性比草绳好，适合做陷阱机关；模拟设定。"});
  add("M107", "make", "钻骨哨", {"hours":0.75,"met":2,"success":0.7,"injury":0.01,"in":{"骨头":0.1},"out":{"骨哨":1},"tools":["石钻"],"needs":[],"note":"用石钻在骨管上钻孔做成哨子，吹声像鸟叫，诱鸟靠近；模拟设定。"});
  add("M108", "make", "做猎弓", {"hours":2,"met":3,"success":0.6,"injury":0.03,"in":{"wood":1.5,"纤维绳":1},"out":{"猎弓":1},"tools":["石刀"],"needs":[],"note":"选有弹性的木条弯成弓，纤维绳做弦，能远距离射鸟；模拟设定。"});
  add("M109", "make", "削箭", {"hours":1,"met":2.5,"success":0.75,"injury":0.02,"in":{"wood":0.3,"纤维绳":0.1,"stone":0.1},"out":{"箭":3},"tools":["石刀"],"needs":[],"note":"削细木杆装小石箭头和尾羽，一次做三支；模拟设定。"});
  add("M110", "make", "打制石矛头", {"hours":1,"met":3,"success":0.65,"injury":0.03,"in":{"stone":0.5},"out":{"石矛头":2},"tools":["石锤"],"needs":[],"note":"把石块打制成三角形尖头，绑在矛杆上比火烤木尖硬；模拟设定。"});
  add("M111", "make", "装石矛", {"hours":1,"met":2.5,"success":0.75,"injury":0.02,"in":{"尖矛":1,"石矛头":1,"纤维绳":0.5},"out":{"石矛":1},"tools":["石刀"],"needs":[],"note":"把石矛头绑在尖矛头上，比纯木尖更硬、更不容易断；模拟设定。"});
  add("S37", "build", "下绊索陷阱", {"hours":0.5,"met":2,"success":0.85,"injury":0,"in":{"绊索":1},"out":{},"tools":[],"needs":[],"note":"把绊索固定在鸟常走的草丛里，鸟经过被套住；比鸟套进得多一点；模拟设定。","struct":"绊索陷阱"});
  add("S38", "build", "搭落木陷阱", {"hours":1.5,"met":4,"success":0.7,"injury":0.05,"in":{"陷阱木桩":2,"木楔":2,"羊皮绳":2,"wood":1},"out":{},"tools":[],"needs":[],"note":"用木桩木楔和皮绳支起一根重木，山羊碰绳被压住，比挖陷坑省力；模拟设定。","struct":"落木陷阱"});
  add("H12", "hunt", "用投矛器掷矛猎山羊", {"hours":2,"met":6,"success":0.15,"injury":0.08,"in":{},"out":{},"tools":["投矛器","尖矛","石刀"],"needs":[],"rid":"R04","note":"用投矛器把尖矛掷得更远更狠，比徒手围猎省时、成功率高；模拟设定。（复核下调成功率至 0.15）"});
  add("H13", "hunt", "用木棍棒打鸟", {"hours":0.75,"met":3,"success":0.12,"injury":0.02,"in":{},"out":{},"tools":["木棍棒"],"needs":[],"rid":"R08","note":"拿木棍棒敲打低飞的陆鸟，比扔石块好中一点；模拟设定。"});
  add("H14", "hunt", "用猎网捕鸟", {"hours":1,"met":3.5,"success":0.2,"injury":0.02,"in":{},"out":{},"tools":["猎网"],"needs":[],"rid":"R08","note":"把猎网支在鸟道上，鸟飞过或走过被缠住，成功率 0.2；模拟设定。"});
  add("H15", "hunt", "用弹弓打鸟", {"hours":0.75,"met":2.5,"success":0.14,"injury":0.01,"in":{},"out":{},"tools":["弹弓","stone"],"needs":[],"rid":"R08","note":"用弹弓兜小石子打鸟，省力但准头一般；模拟设定。"});
  add("H16", "hunt", "用投石索甩石球", {"hours":1,"met":3,"success":0.22,"injury":0,"in":{},"out":{},"tools":["投石索","石球"],"needs":[],"rid":"R08","note":"磨圆的石球比随手捡的石块飞得稳，投石索命中率更高；模拟设定。"});
  add("H17", "hunt", "吹骨哨诱鸟", {"hours":0.75,"met":2,"success":0.12,"injury":0,"in":{},"out":{},"tools":["骨哨"],"needs":[],"rid":"R08","note":"吹骨哨学鸟叫把陆鸟引到近处再下手，省力但成功率不高；模拟设定。"});
  add("H18", "hunt", "用猎弓射鸟", {"hours":0.75,"met":2.5,"success":0.22,"injury":0.01,"in":{},"out":{},"tools":["猎弓","箭"],"needs":[],"rid":"R08","note":"用猎弓远距离射鸟，不用靠近惊飞鸟群；模拟设定。"});
  add("H19", "hunt", "用石矛猎山羊", {"hours":2.5,"met":6.5,"success":0.17,"injury":0.09,"in":{},"out":{},"tools":["石矛","石刀"],"needs":[],"rid":"R04","note":"绑了石矛头的矛更容易刺穿山羊，比尖矛围猎成功率高、用时短；模拟设定。（复核下调成功率至 0.17）"});
  add("M112", "make", "缝防潮垫", {"hours":2,"met":2.5,"success":0.75,"injury":0,"in":{"叶编垫":2,"茅草片":2,"纤维绳":1},"out":{"防潮垫":1},"tools":["骨针"],"needs":[],"note":"两层叶编垫夹茅草片缝成厚垫，隔开地面潮气；模拟设定。"});
  add("M113", "make", "编屋顶铺层", {"hours":1.5,"met":2.5,"success":0.8,"injury":0,"in":{"茅草片":3,"纤维绳":1},"out":{"屋顶铺层":1},"tools":["骨针"],"needs":[],"note":"三片茅草片叠缝成一层厚屋顶片，加在棚顶挡雨保温；模拟设定。"});
  add("M114", "make", "编草帘", {"hours":0.75,"met":2,"success":0.8,"injury":0,"in":{"茅草片":1,"纤维绳":0.5},"out":{"草帘":1},"tools":["骨针"],"needs":[],"note":"把茅草片缝上绳边做成能挂起来的帘子，围棚挡风；模拟设定。"});
  add("M115", "make", "缝羊皮睡袋", {"hours":2,"met":2,"success":0.75,"injury":0,"in":{"软羊皮":2,"细线":2},"out":{"羊皮睡袋":1},"tools":["骨针"],"needs":[],"note":"两张软羊皮缝成口袋，钻进去睡觉保暖；模拟设定。"});
  add("M116", "make", "凿木枕", {"hours":0.75,"met":2,"success":0.8,"injury":0.01,"in":{"wood":0.5},"out":{"木枕":1},"tools":["石凿"],"needs":[],"note":"把一小段木头凿成弯枕，睡觉垫头不落枕；模拟设定。"});
  add("M117", "make", "削地钉", {"hours":0.25,"met":2,"success":0.9,"injury":0.01,"in":{"wood":0.3},"out":{"地钉":1},"tools":["石刀"],"needs":[],"note":"把短木棍削尖做地钉，钉进土里固定棚柱和棚边；模拟设定。"});
  add("M118", "make", "缝睡垫", {"hours":1,"met":2,"success":0.8,"injury":0,"in":{"叶编垫":1,"茅草片":1},"out":{"睡垫":1},"tools":["骨针"],"needs":[],"note":"叶编垫上缝一层茅草片，软一点、隔潮；模拟设定。"});
  add("M119", "make", "织吊床网", {"hours":2,"met":2.5,"success":0.65,"injury":0.02,"in":{"细线":4,"纤维绳":1},"out":{"吊床网":1},"tools":["骨针"],"needs":[],"note":"细线织成兜住身体的网面，两头系吊绳就是吊床；模拟设定。"});
  add("M120", "make", "缝大叶棚顶", {"hours":1,"met":2.5,"success":0.8,"injury":0,"in":{"fiber":0.7,"纤维绳":0.5},"out":{"大叶棚顶":1},"tools":["骨针"],"needs":[],"note":"多层大叶子叠缝成一大片棚顶，搭凉棚遮雨挡晒；模拟设定。"});
  add("M121", "make", "缝草棚门帘", {"hours":0.5,"met":2,"success":0.8,"injury":0,"in":{"草帘":1,"纤维绳":0.3},"out":{"草棚门帘":1},"tools":["骨针"],"needs":[],"note":"把草帘裁小加挂绳做成门帘，挡住棚口的风；模拟设定。"});
  add("S39", "build", "搭高脚床", {"hours":2.5,"met":4,"success":0.7,"injury":0.03,"in":{"木板":4,"木钉":4,"木楔":2,"木枕":1,"粗绳":1,"绑扎带":2},"out":{},"tools":["石凿"],"needs":[],"note":"木板铺床面、木钉木楔固定、粗绳绑扎带加固床脚，离地防潮；模拟设定。（改为 sleep_bonus 0.2 隔潮助眠，主站 engine.js 已接）","struct":"高脚床"});
  add("S40", "build", "挂吊床", {"hours":1,"met":2.5,"success":0.8,"injury":0.02,"in":{"吊床网":1,"吊绳":1,"双股绳":1},"out":{},"tools":["骨针"],"needs":[],"note":"吊床网两头系吊绳和双股绳，绑在两棵树之间离地睡觉；模拟设定。（改为 sleep_bonus 0.18 隔潮助眠，主站 engine.js 已接）","struct":"吊床"});
  add("S41", "build", "铺地铺", {"hours":0.5,"met":2,"success":0.9,"injury":0,"in":{"防潮垫":1,"草席":1,"睡垫":1},"out":{},"tools":[],"needs":[],"note":"防潮垫铺底、草席和睡垫叠上，简单隔潮的睡处；模拟设定。（改为 sleep_bonus 0.1 隔潮助眠，主站 engine.js 已接）","struct":"地铺"});
  add("S42", "build", "搭大叶凉棚", {"hours":1,"met":2.5,"success":0.85,"injury":0.02,"in":{"wood":2,"大叶棚顶":1,"地钉":2},"out":{},"tools":["石刀"],"needs":[],"note":"四根木柱加地钉撑起大叶棚顶，能遮雨挡晒，不挡风；模拟设定。","struct":"大叶凉棚"});
  add("S43", "build", "搭草棚", {"hours":1.5,"met":2.5,"success":0.85,"injury":0.02,"in":{"wood":3,"草帘":2,"草棚门帘":1,"地钉":2},"out":{},"tools":["石刀"],"needs":[],"note":"木架挂草帘围成小棚，加门帘挡风，能遮雨挡晒；模拟设定。","struct":"草棚"});
  add("S44", "build", "给茅草棚加铺层", {"hours":2,"met":3,"success":0.8,"injury":0.03,"in":{"wood":4,"屋顶铺层":2,"纤维绳":2,"地钉":2},"out":{},"tools":["石刀"],"needs":[],"note":"木架加两层屋顶铺层和地钉，比草棚更挡风雨；模拟设定。","struct":"铺层茅草棚"});
  add("M122", "make", "编草裙", {"hours":1,"met":2,"success":0.8,"injury":0,"in":{"fiber":0.6,"细线":1},"out":{"草裙":1},"tools":["骨针"],"needs":[],"note":"草叶纤维编成围裙，遮体挡风，气温低时体感 +1℃；模拟设定。（已接入 wearEffects：遮体防刮、略遮腿部日晒）"});
  add("M123", "make", "编遮阳帽", {"hours":1,"met":2,"success":0.75,"injury":0,"in":{"fiber":0.5,"茅草片":0.5},"out":{"遮阳帽":1},"tools":["骨针"],"needs":[],"note":"草叶和茅草片编的宽檐帽，遮太阳；模拟设定。（已接入 wearEffects：遮头顶暴晒、略挡小雨）"});
  add("M124", "make", "编树皮凉鞋", {"hours":1,"met":2,"success":0.7,"injury":0,"in":{"fiber":0.4,"纤维绳":0.5},"out":{"树皮凉鞋":1},"tools":["骨针"],"needs":[],"note":"树皮纤维编的凉鞋，礁石上走路不扎脚；体感 +1℃；模拟设定。（已接入 wearEffects：防礁石枯枝扎脚，降低受伤率）"});
  add("M125", "make", "编护手", {"hours":0.75,"met":2,"success":0.75,"injury":0,"in":{"fiber":0.3,"纤维绳":0.5},"out":{"护手":1},"tools":["骨针"],"needs":[],"note":"编两只厚草护手，割草砍柴时缠在手上护手掌；体感 +1℃；模拟设定。（已接入 wearEffects：做工防割伤磨泡，降低受伤率）"});
  add("M126", "make", "缝绑腿", {"hours":0.75,"met":2,"success":0.8,"injury":0,"in":{"fiber":0.4,"细线":1},"out":{"绑腿":1},"tools":["骨针"],"needs":[],"note":"草纤维缝的绑腿，林子里走路防草叶刮腿；体感 +1℃；模拟设定。（已接入 wearEffects：防草丛划伤，降低受伤率）"});
  add("M127", "make", "缝大叶雨披", {"hours":1,"met":2,"success":0.75,"injury":0,"in":{"fiber":0.8,"纤维绳":0.5},"out":{"大叶雨披":1},"tools":["骨针"],"needs":[],"note":"大叶子叠缝成披肩，下雨披着挡雨；模拟设定。（已接入 wearEffects：主要挡雨减速淋湿，兼略遮阳）"});
  add("M128", "make", "编斗笠", {"hours":1,"met":2,"success":0.8,"injury":0,"in":{"茅草片":1,"纤维绳":0.3},"out":{"斗笠":1},"tools":["骨针"],"needs":[],"note":"茅草片编的圆锥斗笠，戴头上遮阳挡小雨；体感 +1℃；模拟设定。（已接入 wearEffects：遮阳挡雨两用）"});
  add("M129", "make", "缝护膝", {"hours":1,"met":2,"success":0.75,"injury":0,"in":{"fiber":0.4,"纤维绳":0.5},"out":{"护膝":1},"tools":["骨针"],"needs":[],"note":"草纤维缝的厚护膝，跪地挖土、爬礁石时护住膝盖；体感 +1℃；模拟设定。（已接入 wearEffects：跪地攀爬防擦伤，降低受伤率）"});
  add("M130", "make", "编腰带", {"hours":0.5,"met":2,"success":0.85,"injury":0,"in":{"纤维绳":1,"fiber":0.2},"out":{"腰带":1},"tools":["骨针"],"needs":[],"note":"纤维绳编的腰带，束住草裙、挂小工具；体感 +1℃；模拟设定。（已接入 wearEffects：固定随身物护腰，轻量防护）"});
  add("M131", "make", "缝羊皮坎肩", {"hours":1.5,"met":2,"success":0.75,"injury":0,"in":{"软羊皮":1,"细线":1},"out":{"羊皮坎肩":1},"tools":["骨针"],"needs":[],"note":"软羊皮缝的无袖坎肩，比披风好活动，保暖和披风一样；模拟设定。（已接入 wearEffects：低温保暖 + 轻微防护）"});
  add("M132", "make", "磨磨刀石", {"hours":1,"met":3,"success":0.75,"injury":0.02,"in":{"stone":1},"out":{"磨刀石":1},"tools":["石凿"],"needs":[],"note":"把石块凿平磨光做磨刀石，用来磨骨刀等骨器；模拟设定。"});
  add("M133", "make", "用磨刀石磨骨刀", {"hours":1,"met":2.5,"success":0.8,"injury":0,"in":{"骨头":0.3},"out":{"骨刀":1},"tools":["磨刀石"],"needs":[],"note":"用磨刀石把骨刀磨出细刃，比拿石块干磨成功率高；模拟设定。本基是改用磨刀石做新刀，不是修复旧刀；磨损维护仍见缺口第 1 条。"});
  add("M134", "make", "做火把架", {"hours":0.5,"met":2,"success":0.8,"injury":0.01,"in":{"wood":0.5,"木钉":1},"out":{"火把架":1},"tools":["石刀"],"needs":[],"note":"木棍加木钉做个小架子夹住火把，夜里抓蟹不用一直举着；模拟设定。"});
  add("G57", "gather", "用火把架举火把夜里抓蟹", {"hours":0.5,"met":3.5,"success":0.45,"injury":0.03,"in":{},"out":{},"tools":["火把","火把架"],"night_ok":true,"needs":[],"rid":"R07","mult":1.2,"note":"火把架夹着火把照得更稳，夜里抓蟹比手举火把多一点产量、受伤更低；模拟设定。"});
  add("M135", "make", "搓晾衣绳", {"hours":0.5,"met":2,"success":0.8,"injury":0,"in":{"纤维绳":1,"wood":0.3},"out":{"晾衣绳":1},"tools":[],"needs":[],"note":"纤维绳加一根短木棍做晾衣绳，雨天淋湿后晒干衣物；模拟设定。"});
  add("U30", "use", "用晾衣绳在太阳下晾衣服", {"hours":1,"met":1.2,"success":0.95,"injury":0,"in":{},"out":{},"tools":["晾衣绳"],"needs":["sun"],"kind":"dry_clothes","dry_per_h":0.5,"note":"晴天把湿衣服挂在晾衣绳上晒，每小时湿润度降 0.5；模拟设定。"});
  add("M136", "make", "做挂肉钩", {"hours":0.5,"met":2,"success":0.8,"injury":0.01,"in":{"wood":0.3,"纤维绳":0.2},"out":{"挂肉钩":1},"tools":["石刀"],"needs":[],"note":"削一个带钩木钩，挂羊肉条在熏架上分开熏；模拟设定。"});
  add("F42", "make", "用挂肉钩挂羊肉熏", {"hours":3,"met":1.3,"success":0.95,"injury":0,"in":{"生羊肉":1},"out":{"熏羊肉":1},"tools":["石刀","挂肉钩"],"needs":["fire","rack:smoke"],"note":"羊肉切条用挂肉钩分开挂在熏架上，烟绕得匀，比整块熏快 1 小时；模拟设定。"});
  add("M137", "make", "织晒鱼网", {"hours":1,"met":2.5,"success":0.7,"injury":0,"in":{"细线":2,"纤维绳":1,"wood":0.3},"out":{"晒鱼网":1},"tools":["骨针"],"needs":[],"note":"细线编成网面绑木框，鱼摊网上晒干得匀、不招蝇；模拟设定。"});
  add("F43", "make", "用晒鱼网晒鱼干", {"hours":2.5,"met":1.3,"success":0.95,"injury":0,"in":{"raw_fish":0.5},"out":{"鱼干":0.5},"tools":["晒鱼网"],"needs":["sun"],"note":"鱼摊在晒鱼网上，四面透风干得快，不用搭晾晒架；模拟设定。"});
  add("M138", "make", "削木勺", {"hours":1,"met":2.5,"success":0.7,"injury":0.01,"in":{"wood":0.5},"out":{"木勺":1},"tools":["石凿"],"needs":[],"note":"把木块凿出凹勺头，约 0.15 L，比椰壳勺耐用；模拟设定。"});
  add("U31", "use", "用木勺舀水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["木勺"],"needs":[],"kind":"fill","note":"用木勺舀水倒进随身容器；模拟设定。"});
  add("M139", "make", "削木铲", {"hours":1,"met":2.5,"success":0.8,"injury":0.01,"in":{"wood":1},"out":{"木铲":1},"tools":["石凿"],"needs":[],"note":"把木板削成带柄的铲子，挖沙土比挖掘棒宽、一次铲得多；模拟设定。"});
  add("S45", "build", "用木铲挖陷坑", {"hours":5.5,"met":5.5,"success":0.72,"injury":0.03,"in":{},"out":{},"tools":["木铲"],"needs":[],"note":"木铲一次铲的土比挖掘棒多，挖陷坑比用挖掘棒（6 小时、0.7）快半小时；模拟设定。","struct":"陷坑"});
  add("M140", "make", "装石铲", {"hours":1.5,"met":3.5,"success":0.6,"injury":0.04,"in":{"stone":1,"wood":0.5,"纤维绳":0.5},"out":{"石铲":1},"tools":["石刀"],"needs":[],"note":"把石片绑在木柄上做石铲，挖硬土比木铲耐用；模拟设定。"});
  add("S46", "build", "用石铲挖大叶集雨坑", {"hours":1.5,"met":3.5,"success":0.75,"injury":0.02,"in":{"fiber":1},"out":{},"tools":["石铲"],"needs":[],"note":"石铲挖沙坑比挖掘棒快半小时、成功率高 0.05；模拟设定。","struct":"大叶集雨坑"});
  add("M141", "make", "做木槌", {"hours":0.75,"met":2.5,"success":0.85,"injury":0.01,"in":{"wood":1,"纤维绳":0.3},"out":{"木槌":1},"tools":["石刀"],"needs":[],"note":"削一段粗木头当槌头绑上短柄，敲石头木头不震手，但没有石锤硬；模拟设定。"});
  add("M142", "make", "用木槌打制石刮刀", {"hours":1,"met":3,"success":0.6,"injury":0.04,"in":{"stone":1},"out":{"石刮刀":1},"tools":["木槌"],"needs":[],"note":"没有石锤时用木槌敲石片，也能打出刮刀，但慢一点、成功率低一点；模拟设定。"});
  add("M143", "make", "凿木盘", {"hours":0.75,"met":2,"success":0.75,"injury":0.01,"in":{"wood":0.5},"out":{"木盘":1},"tools":["石凿"],"needs":[],"note":"把木块凿成浅盘，约装 0.3 L，放东西或接水；模拟设定。"});
  add("U32", "use", "用木盘装水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["木盘"],"needs":[],"kind":"fill","note":"用木盘舀水，约装 0.3 L；模拟设定。"});

  // 2026-12-22（sim-rules-2.7.0，组长定）：过滤器与蒸馏装置（可选使用；水质/致病风险未模拟，待疾病系统接入后生效）
  Object.assign(ITEMS, {
    "炭砂滤水器": { kind: "tool", kg: 1.2, note: "用椰壳碗、木炭、草叶纤维和碎石做的简易过滤器，可选择在喝雨水/岩池水前过滤一遍；当前水质与致病风险未模拟，待疾病系统接入后生效。模拟设定。" },
    "简易过滤袋": { kind: "tool", kg: 0.4, note: "用草叶纤维和木炭编的便携过滤袋，滤渣除杂用；当前水质与致病风险未模拟，待疾病系统接入后生效。模拟设定。" },
    "海水蒸馏套件": { kind: "tool", kg: 1.5, note: "用椰壳水罐、椰壳碗、木板和纤维绳拼成的导汽冷凝套件，配合火堆蒸海水，比临时热石法省柴、产水略稳。模拟设定。" }
  });
  Object.assign(STRUCTS, {
    "简易蒸馏灶": { effect: "hearth", note: "搭在岸边配合火堆蒸海水或煮沸原水的固定灶台（模拟设定；杀菌/水质风险未模拟，待疾病系统接入后生效）。" },
    "炭砂滤水架": { effect: "catch", area_m2: 0.3, cap_L: 1.0, leak_h: 0.02, note: "架在原地接雨并逐层过滤的滤水架，约 0.3 m² 接雨、存 1 L、每小时渗漏约 2%（模拟设定；水质净化收益待疾病系统接入后生效）。" }
  });
  add("M144", "make", "做炭砂滤水器", {"hours":1,"met":2.5,"success":0.85,"injury":0.01,"in":{"椰壳碗":1,"木炭":0.2,"fiber":0.2,"stone":0.3},"out":{"炭砂滤水器":1},"tools":["石刀"],"needs":[],"note":"椰壳碗分层装碎石、木炭和草叶纤维制成过滤器；水质/致病未模拟，可选择喝前过滤。模拟设定。"});
  add("M145", "make", "编简易过滤袋", {"hours":0.75,"met":2,"success":0.85,"injury":0,"in":{"fiber":0.3,"木炭":0.1},"out":{"简易过滤袋":1},"tools":["骨针"],"needs":[],"note":"便携草纤维炭过滤袋；水质/致病未模拟，可选择喝前过滤。模拟设定。"});
  add("M146", "make", "拼海水蒸馏套件", {"hours":1.5,"met":2.5,"success":0.75,"injury":0.01,"in":{"椰壳水罐":1,"椰壳碗":1,"木板":1,"纤维绳":1},"out":{"海水蒸馏套件":1},"tools":["石刀","石凿"],"needs":[],"note":"导汽冷凝套件，配合火堆蒸海水比临时热石法更省柴；模拟设定。"});
  add("S47", "build", "搭简易蒸馏灶", {"hours":1.5,"met":3.5,"success":0.8,"injury":0.02,"in":{"stone":2,"wood":1},"out":{},"tools":[],"needs":["shore"],"struct":"简易蒸馏灶","note":"岸边固定蒸馏灶台，配合火堆蒸海水更稳；模拟设定。"});
  add("S48", "build", "搭炭砂滤水架", {"hours":1,"met":3,"success":0.8,"injury":0.01,"in":{"炭砂滤水器":1,"wood":1,"纤维绳":0.5},"out":{},"tools":[],"needs":[],"struct":"炭砂滤水架","note":"原地接雨过滤设施，存 1 L；模拟设定。"});
  add("U33", "use", "用炭砂滤水器过滤取水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["炭砂滤水器"],"needs":[],"kind":"fill","note":"可选在喝雨水/岩池水前过滤一遍并装进随身容器；当前水质与致病风险未模拟，待疾病系统接入后生效。模拟设定。"});
  add("U34", "use", "用简易过滤袋过滤取水", {"hours":0.25,"met":1.5,"success":0.95,"injury":0,"in":{},"out":{},"tools":["简易过滤袋"],"needs":[],"kind":"fill","note":"可选在喝雨水/岩池水前滤渣除杂并装进随身容器；当前水质与致病风险未模拟，待疾病系统接入后生效。模拟设定。"});
  add("W08", "water", "用海水蒸馏套件在火边蒸海水", {"hours":1,"met":2.2,"success":0.92,"injury":0,"in":{"wood":0.6},"out":{},"tools":["海水蒸馏套件"],"needs":["shore","fire"],"L":0.35,"note":"导汽冷凝蒸海水，比热石法（W02，1 kg 柴得 0.25 L）省柴 0.4 kg、多出 0.1 L；模拟设定。"});
  add("W09", "water", "用简易蒸馏灶在火边蒸海水", {"hours":1,"met":2,"success":0.94,"injury":0,"in":{"wood":0.5},"out":{},"tools":[],"needs":["shore","fire","hearth"],"L":0.4,"note":"岸边固定蒸馏灶导热更稳，烧 0.5 kg 柴约得 0.4 L 淡水；模拟设定。"});

  // 2026-12-23（sim-rules-2.8.0，组长拍板）：完整大贝壳、黏土、泥衬集雨坑、内陆林地浅渗水坑（均标模拟设定）
  Object.assign(ITEMS, {
    "大贝壳碗": { kind: "container", unit: "个", L: 0.25, note: "完整大贝壳略加打磨可作小水碗/舀具，约装 0.25 L（模拟设定）。" }
  });
  Object.assign(STRUCTS, {
    "泥衬集雨坑": { effect: "catch", area_m2: 1.5, cap_L: 2.5, leak_h: 0.01, note: "用黏土衬底的浅集雨坑，大幅降低渗漏（约 1%/h）；未模拟水质净化风险（模拟设定）。" }
  });
  add("G64", "gather", "在礁岸捡拾完整大贝壳", { rid: "R23", tools: [], mult: 1, success: R.HARVEST.R23.success, hours: R.HARVEST.R23.minutes / 60, met: R.MET[R.HARVEST.R23.met].value });
  add("G65", "gather", "用工具挖掘黏土", { rid: "R24", tools: [], mult: 1, success: R.HARVEST.R24.success, hours: R.HARVEST.R24.minutes / 60, met: R.MET[R.HARVEST.R24.met].value });
  add("M147", "make", "打磨大贝壳碗", { in: { large_shell: 1 }, out: { "大贝壳碗": 1 }, tools: ["stone"], hours: 0.5, met: 2, success: 0.85, note: "用石块略磨大贝壳边缘做成小容器（约 0.25 L）；模拟设定。" });
  add("S49", "build", "挖并涂抹泥衬集雨坑", { hours: 2.0, met: 3.5, success: 0.8, injury: 0.01, in: { clay: 2, fiber: 0.5 }, out: {}, tools: [], needs: ["woods"], struct: "泥衬集雨坑", note: "黏土衬底减少渗漏至约 1%/h，存 2.5 L；未模拟水质风险（模拟设定）。" });
  add("W10", "water", "在内陆林地低洼处挖浅渗水坑", { needs: ["woods"], hours: 1.5, met: 3.5, success: 0.4, L: 0.2, note: "仅雨后或湿润林地低洼处可尝试，低产不稳定且未过滤（致病风险暂属身体组边界，仅提示风险），模拟设定，不可无限刷水。" });

  // 2026-12-23（sim-rules-2.9.0，组长拍板）：单碗接雨器、通用拆返、随身水/露水定向转入集雨设施（均标模拟设定）
  Object.assign(STRUCTS, {
    "单碗接雨器": { effect: "catch", area_m2: 0.08, cap_L: 0.25, leak_h: 0.01, reclaim: { item: "椰壳碗", total: 1 }, note: "单椰壳碗入门级摆地接雨设施；小承接面、低容量，建造成功不直接产水，后续沿用既有降雨/catch 结算；支持拆回椰壳碗（模拟设定）。" }
  });
  add("S50", "build", "摆单碗接雨器", { hours: 0.25, met: 1.5, success: 0.95, injury: 0, in: { "椰壳碗": 1 }, out: {}, tools: [], needs: [], struct: "单碗接雨器", note: "1 个椰壳碗摆在平缓地面接雨（0.08 m²、0.25 L、渗漏约 1%/h）；建造不直接产水（模拟设定）。" });
  add("U35", "use", "从集雨设施拆回容器", { hours: 0.25, met: 1.5, success: 0.95, injury: 0, in: {}, out: {}, tools: [], needs: [], kind: "dismantle", note: "从身边 10m 内可拆的集雨设施取回 1 个容器（如椰壳碗），同步降低设施面积/容量，拆光移除；不能无限刷碗（模拟设定）。" });
  add("U36", "use", "把随身水倒进集雨设施", { hours: 0.25, met: 1.2, success: 0.95, injury: 0, in: {}, out: {}, tools: [], needs: [], kind: "pour_catch", note: "把随身容器里的水等量转入身边 10m 内未满的集雨设施，不凭空产水（模拟设定）。" });
  add("W11", "use", "吸露水挤进集雨设施", { hours: 0.5, met: 1.8, success: 0.85, injury: 0, in: {}, out: {}, tools: [], needs: ["dawn"], kind: "dew_catch", L: 0.15, note: "清晨把叶上露水吸取后挤入身边 10m 内未满的集雨设施（受设施剩余容量限制，模拟设定）。" });

  // 2026-12-24（sim-rules-2.10.0，工单包 olorua-maintenance-pack-2026-12-24）：低门槛简易枯木睡台（模拟设定）
  Object.assign(STRUCTS, {
    "简易枯木睡台": { shelter: false, sleep_bonus: 0.05, note: "低门槛简易隔潮睡台：枯木、草叶纤维和露兜树叶垫高隔潮，效果弱于地铺（sleep_bonus 0.05）；不附带晾干湿纤维效果（模拟设定）。" }
  });
  add("S51", "build", "搭简易枯木睡台", { hours: 1.0, met: 2.5, success: 0.9, injury: 0, in: { wood: 1.5, fiber: 0.5, pandanus_leaf: 2 }, out: {}, tools: [], needs: ["shelter"], struct: "简易枯木睡台", note: "低一档的简易隔潮铺，需站在已有遮雨棚附近搭建；仅耗枯木、草叶纤维与露兜树叶，不放宽原有高脚床/地铺条件，也不附带晾干湿纤维效果（模拟设定）。" });

  // 2026-12-25（sim-rules-2.11.0，工单包 olorua-maintenance-pack-2026-12-25）：蜗牛盖板陷阱（pk-2）、树脂封缝黏土小水罐（pk-29），均为模拟设定
  Object.assign(ITEMS, {
    "树脂封缝黏土小水罐": { kind: "container", unit: "个", L: 0.4, kg: 0.8, note: "草叶纤维混黏土捏成并用树胶树脂封缝的便携小水罐（约 0.4 L）；仅作临时低温盛水，不能烧煮，泥胎受潮可能渗漏或损坏（模拟设定）。" }
  });
  Object.assign(STRUCTS, {
    "蜗牛盖板陷阱": { effect: "trap", rid: "R11", p_h: 0.05, hold_max: 3, note: "细枝撑起的盖板诱捕陷阱，放在林地落叶区，夜间或雨天被动捕获蜗牛（R11）；搭建不直接产蜗牛，等待、查看和收取分别结算（模拟设定）。" }
  });
  add("S52", "build", "搭蜗牛盖板陷阱", { hours: 0.5, met: 2.0, success: 0.85, injury: 0, in: { wood: 0.5, pandanus_leaf: 2 }, out: {}, tools: [], needs: ["woods"], struct: "蜗牛盖板陷阱", note: "在林地落叶区用细枝和露兜树叶搭被动捕蜗牛盖板陷阱；建成不直接产蜗牛，需夜间/雨天留置并用 U02 查看收取（模拟设定）。" });
  add("M148", "make", "捏树脂封缝黏土小水罐", { hours: 1.5, met: 2.2, success: 0.7, injury: 0, in: { clay: 0.8, fiber: 0.1, resin: 0.1 }, out: { "树脂封缝黏土小水罐": 1 }, tools: [], needs: [], note: "黏土掺草叶纤维揉匀捏罐并用树胶树脂封缝（约 0.4 L）；仅作临时低温盛水，不能烧煮，受潮易渗漏或破损（模拟设定）。" });

  // 2026-12-26（sim-rules-2.12.0，组长要求增加高效获取水源方式）：4 条高效淡水来源，均为模拟设定
  Object.assign(STRUCTS, {
    "露兜叶宽面集雨棚": { effect: "catch", area_m2: 2.0, cap_L: 4.0, leak_h: 0.005, note: "枯木支架加 8 片宽露兜叶与藤蔓绑扎的大面积集雨棚（2.0 m²、容量 4.0 L、渗漏约 0.5%/h）；2 mm 小雨即可接满，是晴雨交替下的主力淡水设施（模拟设定）。" }
  });
  add("S53", "build", "搭露兜叶宽面集雨棚", { hours: 1.5, met: 2.5, success: 0.85, injury: 0.01, in: { wood: 2, pandanus_leaf: 8, vine: 2 }, out: {}, tools: [], needs: [], struct: "露兜叶宽面集雨棚", note: "2.0 m² 宽面集雨棚，容量 4.0 L、渗漏仅 0.5%/h；无需椰壳碗即可搭建，建造不直接产水（模拟设定）。" });
  add("W12", "water", "搭阳光蒸发凝水坑取水", { needs: ["sun"], tools: ["挖掘棒"], in: { pandanus_leaf: 4, wood: 0.5 }, hours: 2.0, met: 2.0, success: 0.75, L: 0.8, note: "白天晴天利用日照与宽露兜叶冷凝沙土/叶片水汽，低体力（2.0 MET）免生火，2 小时约得 0.8 L 淡水（模拟设定）。" });
  add("W13", "water", "用宽露兜叶清晨导露饮水", { needs: ["dawn"], in: { pandanus_leaf: 2 }, hours: 0.5, met: 1.5, success: 0.9, L: 0.45, note: "清晨直接用宽露兜叶导引叶面露水饮用，不依赖已有集雨设施，低强度约得 0.45 L（模拟设定）。" });
  add("W14", "water", "用椰壳水罐封闭蒸煮海水", { needs: ["shore", "fire"], tools: ["椰壳水罐", "stone"], in: { wood: 1 }, hours: 1.0, met: 1.8, success: 0.95, L: 0.7, note: "用椰壳水罐减少蒸汽散失，在火边烧 1 kg 柴 1 小时约得 0.7 L 淡水（低强度 1.8 MET，净水量收益明显高于热石法 W02；模拟设定）。" });

  const BY_ID = Object.fromEntries(B.map(b => [b.id, b]));
  G.SimEffects = { ITEMS, STRUCTS, ANIMALS, TRAPPED_GOAT, BASES: B, BY_ID, version: 'basis-2', count: B.length };
})(globalThis);
