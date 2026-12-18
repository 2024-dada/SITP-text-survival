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
    椰壳集雨阵: { effect: 'catch', area_m2: 0.12, cap_L: 1.2, note: '4 个椰壳碗摆开，接雨面约 0.12 m²；1 mm 雨落在 1 m² 上是 1 L' },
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
  build('S18', '摆开椰壳接雨', '椰壳集雨阵', { in: { 椰壳碗: 4 }, hours: 0.25, met: 1.5, success: 0.95 });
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
  use('U08', '下雨时把随身容器摆出来接雨', 'rain_fill', { hours: 1, met: 1.2, success: 0.95, area_per_L: 0.1, note: '每 1 L 容量约 0.1 m² 接雨面' });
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
  eat('E05', '吃烤鱼', '烤鱼'); eat('E06', '吃烤贝', '烤贝'); eat('E07', '吃烤蟹', '烤蟹'); eat('E08', '吃鱼干', '鱼干'); eat('E09', '吃熏鱼', '熏鱼');
  eat('E10', '吃椰肉', '椰肉'); eat('E11', '吃烤椰肉', '烤椰肉'); eat('E12', '吃椰干', '椰干'); eat('E13', '吃烤羊肉', '烤羊肉'); eat('E14', '吃烤鸟肉', '烤鸟肉');
  eat('E15', '生吃蜗牛', '蜗牛'); eat('E16', '生吃甲虫幼虫', '甲虫幼虫'); eat('E17', '生吃陆蟹', '陆蟹'); eat('E18', '吃白蚁', '白蚁'); eat('E19', '生吃石龙子', '石龙子'); eat('E20', '生吃鸟蛋', '鸟蛋');
  eat('E21', '吃熟蜗牛', '熟蜗牛'); eat('E22', '吃烤幼虫', '烤幼虫'); eat('E23', '吃熟陆蟹', '熟陆蟹'); eat('E24', '吃烤白蚁', '烤白蚁'); eat('E25', '吃烤石龙子', '烤石龙子'); eat('E26', '吃烤鸟蛋', '烤鸟蛋');
  eat('E27', '吃生羊肉', '生羊肉'); eat('E28', '吃羊内脏', '羊内脏'); eat('E29', '吃烤羊内脏', '烤羊内脏'); eat('E30', '吃羊肉干', '羊肉干');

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

  const BY_ID = Object.fromEntries(B.map(b => [b.id, b]));
  G.SimEffects = { ITEMS, STRUCTS, ANIMALS, TRAPPED_GOAT, BASES: B, BY_ID, version: 'basis-1', count: B.length };
})(globalThis);
