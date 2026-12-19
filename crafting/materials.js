/*
 * 研究用材料目录，与 LabCore 独立；仅描述候选条目，不修改世界或行动规则。
 * status 为 implemented 时，仅表示 core.js 中存在 coreKey 对应的粗分类，
 * 不意味着具备本目录所列性质、现实物种细分或真实岛屿分布。
 * planned 为待研发，不可直接作为已加入世界的材料。
 * properties 是现实属性待查占位；simulationProperties 是独立的虚构分级，
 * 不表示实测、文献结论或核心已使用；核心的属性是另一组独立设定，
 * 与本目录不一定一致。等级仅支持同一属性的顺序比较，不能当成真实
 * 量纲、物理比例或工艺参数；null 表示未设定/不适用。
 * 接口：materials、references、simulationPropertyDefinitions、getMaterial(id)、
 * listMaterials(filters)、searchMaterials(text)、getReference(id)、
 * getSimulationProperty(id, name)、compareSimulationProperty(leftId, rightId, name)。
 * 数组和条目可由研究者继续扩展。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LabMaterials = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var references = [
    {
      id: 'smithsonian-stone-tools', title: 'Early Stone Age Tools',
      author: 'Smithsonian Human Origins Program', publisher: 'Smithsonian Institution', year: null,
      doi: null, url: 'https://humanorigins.si.edu/evidence/behavior/stone-tools/early-stone-age-tools',
      location: '页面 Oldowan toolkit 段落',
      scope: '早期石器中石核、锋利石片及打制碎屑的概念参考。',
      limits: '不提供本岛矿物分布、材料属性数值或实验配方。', status: '待审'
    },
    {
      id: 'nature-mass-conservation', title: 'The Conservation of Mass',
      author: 'Robert W. Sterner, Gaston E. Small, James M. Hood',
      publisher: 'Nature Education Knowledge 3(10):20', year: 2011,
      doi: null, url: 'https://www.nature.com/scitable/knowledge/library/the-conservation-of-mass-17395478/',
      location: '文章开头及质量平衡讨论',
      scope: '普通化学反应和物质平衡的质量核算参考。',
      limits: '开放系统须计入跨边界输入输出；不能证明产率、各产物比例或具体实验设定。', status: '待审'
    },
    {
      id: 'juleff-1996', title: 'An ancient wind-powered iron smelting technology in Sri Lanka',
      author: 'Gill Juleff', publisher: 'Nature 379:60–63', year: 1996,
      doi: '10.1038/379060a0', url: 'https://www.nature.com/articles/379060a0',
      location: '公开摘要',
      scope: '斯里兰卡 Samanalawewa 遗址风力供风冶铁的考古背景；仅核查公开摘要。',
      limits: '不证明 Olorua 有矿产，也不能直接推算实验配方、温度、产率或虚构矿物性质。', status: '待审'
    }
  ];

  function unknownProperties(names) {
    var result = {};
    names.forEach(function (name) {
      result[name] = {
        value: null, unit: null, unitStatus: '单位未知', source: '来源待查',
        conditions: '适用条件待查', confidence: '可信度待查', simulate: true, reviewStatus: '待审'
      };
    });
    return result;
  }

  // 有序等级是为游戏推理假设的相对标签，不可解释为物理数值或线性比例。
  var simulationPropertyDefinitions = {
    density: '密度：等级越高表示模拟密度越高',
    hardness: '硬度：等级越高表示越难被划伤或压入',
    toughness: '韧性：等级越高表示越能抵抗断裂',
    brittleness: '脆性：等级越高表示越易发生脆断',
    sharpFracture: '锋利断口倾向：等级越高表示模拟断口越可能锋利',
    wearResistance: '耐磨性：等级越高表示越耐磨',
    waterContent: '含水程度：等级越高表示模拟含水程度越高',
    flammability: '可燃性：等级越高表示材料自身越容易在模拟中燃烧，不代表助燃能力',
    heatResistance: '耐热性：等级越高表示越能承受模拟加热',
    thermalConductivity: '导热性：等级越高表示模拟导热越快',
    plasticity: '塑性：等级越高表示越容易塑形而不立即断裂',
    workDifficulty: '加工难度：等级越高表示模拟加工越困难',
    purity: '纯度：等级越高表示模拟纯度越高，非实测比例',
    strength: '强度：等级越高表示模拟抗载能力越高',
    flexibility: '柔韧性：等级越高表示越容易弯曲而不立即断裂',
    impactResistance: '耐冲击性：等级越高表示越能抵抗冲击'
  };
  var simulationPropertyNames = Object.keys(simulationPropertyDefinitions);

  function entry(id, name, category, status, coreKey, description, tags, properties, referenceIds) {
    return {
      id: id, name: name, category: category, status: status,
      statusLabel: status === 'implemented' ? '核心已有粗分类' : '待研发',
      coreKey: coreKey, description: description,
      simulate: true, simulationTags: tags, properties: unknownProperties(properties),
      referenceIds: referenceIds || [], reviewStatus: '待审'
    };
  }

  var stone = ['hardness', 'brittleness', 'impactResistance', 'density'];
  var plant = ['hardness', 'strength', 'flexibility', 'flammability', 'density'];
  var mineral = ['hardness', 'brittleness', 'density', 'composition'];
  var materials = [
    entry('stone', '普通石块', 'natural', 'implemented', 'stone', '核心仅有未细分的石块库存，不区分岩种和性质。', ['模拟分类', '石材'], stone, ['smithsonian-stone-tools']),
    entry('sharp_fracture_stone', '易产生锋利断口石材', 'natural', 'planned', null, '候选石材类型；核心有刃石分类，但尚未映射或确认与本条等价。', ['模拟分类', '石材', '候选断口类型'], stone, ['smithsonian-stone-tools']),
    entry('impact_resistant_stone', '坚硬耐冲击石材', 'natural', 'planned', null, '候选石材类型；核心有硬石分类，但尚未映射或确认与本条等价。', ['模拟分类', '石材', '候选耐冲击类型'], stone),
    entry('grindstone', '磨石', 'natural', 'planned', null, '候选研磨材料，核心没有单独库存或研磨规则。', ['模拟分类', '石材', '候选研磨'], ['hardness', 'abrasiveness', 'brittleness', 'density']),
    entry('wood', '木材', 'natural', 'implemented', 'wood', '核心使用枯木粗分类，不区分树种及木材性状。', ['模拟分类', '植物材料'], plant),
    entry('branch', '树枝', 'natural', 'implemented', 'branch', '核心已有树枝库存及粗略模拟属性，不区分树种。', ['模拟分类', '植物材料'], plant),
    entry('bark', '树皮', 'natural', 'implemented', 'bark', '核心已有树皮库存及粗略模拟属性，不区分来源。', ['模拟分类', '植物材料'], plant),
    entry('fiber', '植物纤维', 'natural', 'implemented', 'fiber', '核心有植物纤维粗分类，未区分具体来源。', ['模拟分类', '植物材料'], ['strength', 'flexibility', 'flammability', 'density']),
    entry('vine', '藤蔓', 'natural', 'implemented', 'vine', '核心已有藤蔓库存及粗略模拟属性。', ['模拟分类', '植物材料'], plant),
    entry('bone', '骨头', 'natural', 'implemented', 'bone', '核心已有骨材料库存及粗略模拟属性。', ['模拟分类', '动物材料'], ['hardness', 'brittleness', 'strength', 'density']),
    entry('shell', '贝壳', 'natural', 'implemented', 'shell', '核心已有贝壳库存及粗略模拟属性。', ['模拟分类', '动物材料'], ['hardness', 'brittleness', 'density']),
    entry('clay', '黏土', 'natural', 'implemented', 'clay', '核心已有黏土库存及粗略模拟属性。', ['模拟分类', '土质材料'], ['plasticity', 'waterContent', 'density']),
    entry('sand', '沙子', 'natural', 'implemented', 'sand', '核心已有沙材料库存及粗略模拟属性。', ['模拟分类', '颗粒材料'], ['grainSize', 'hardness', 'density']),
    entry('water', '水', 'natural', 'implemented', 'water', '核心有可结算的水材料库存；角色饮用水仍为无限。', ['模拟分类', '液体'], ['density', 'boilingPoint', 'purity']),

    entry('ore', '虚构矿石', 'fictional', 'implemented', 'ore', '核心仅有通用虚构矿石，不区分铁矿、铜矿或成分。', ['模拟分类', '虚构矿物', '非本岛实测'], mineral, ['juleff-1996']),
    entry('iron_ore', '虚构铁矿', 'fictional', 'implemented', 'iron_ore', '核心已有独立虚构铁矿库存；不表示本岛存在真实矿产。', ['模拟分类', '虚构矿物', '非本岛实测'], mineral, ['juleff-1996']),
    entry('copper_ore', '虚构铜矿', 'fictional', 'implemented', 'copper_ore', '核心已有独立虚构铜矿库存；不表示本岛存在真实矿产。', ['模拟分类', '虚构矿物', '非本岛实测'], mineral),
    entry('other_mineral', '其他虚构矿物', 'fictional', 'planned', null, '其他候选虚构矿物，尚无具体类型与库存。', ['模拟分类', '虚构矿物', '非本岛实测'], mineral),
    entry('fictional_fuel', '虚构燃料', 'fictional', 'planned', null, '候选通用虚构燃料；核心已有虚构煤，但未映射为此条。', ['模拟分类', '虚构燃料', '非本岛实测'], ['flammability', 'energyContent', 'density']),

    entry('stone_flake', '石片', 'processed', 'planned', null, '核心打制产物为石工具和碎屑，并无独立石片库存。', ['模拟分类', '加工材料'], stone, ['smithsonian-stone-tools']),
    entry('plank', '木板', 'processed', 'planned', null, '候选加工材料；核心未实现木板。', ['模拟分类', '加工材料'], plant),
    entry('charcoal', '木炭', 'processed', 'implemented', 'charcoal', '核心可由枯木按模拟规则制炭并用于冶炼；不代表真实产率。', ['模拟分类', '加工材料', '模拟燃料'], ['flammability', 'energyContent', 'density'], ['nature-mass-conservation']),
    entry('cord', '纤维绳', 'processed', 'implemented', 'cord', '核心可用植物纤维制作通用绳索，未细分材质和强度。', ['模拟分类', '加工材料'], ['strength', 'flexibility', 'flammability', 'density']),
    entry('ceramic', '陶制品', 'processed', 'implemented', 'ceramic', '核心已有模拟陶制件库存及粗略属性。', ['模拟分类', '加工材料'], ['hardness', 'brittleness', 'density']),
    entry('metal', '虚构金属原料', 'processed', 'implemented', 'metal', '核心冶炼产物为通用虚构金属，未规定金属种类或性质。', ['模拟分类', '加工材料', '虚构金属', '非本岛实测'], ['hardness', 'brittleness', 'strength', 'density', 'composition'], ['juleff-1996', 'nature-mass-conservation']),
    entry('worked_metal', '加工金属', 'processed', 'planned', null, '候选进一步加工的金属；核心尚无对应加工规则和独立库存。', ['模拟分类', '加工材料', '虚构金属', '非本岛实测'], ['hardness', 'brittleness', 'strength', 'density', 'composition']),

    entry('debris', '加工碎屑', 'byproduct', 'implemented', 'debris', '核心加工后的混合固体碎屑，未细分成分。', ['模拟分类', '副产物'], ['composition', 'density'], ['nature-mass-conservation']),
    entry('wear_debris', '工具磨损碎屑', 'byproduct', 'implemented', 'wear_debris', '核心记录工具磨损去向，未细分成分。', ['模拟分类', '副产物'], ['composition', 'density'], ['nature-mass-conservation']),
    entry('ash', '灰烬', 'byproduct', 'implemented', 'ash', '核心燃烧与冶炼的模拟固体副产物。', ['模拟分类', '副产物'], ['composition', 'density'], ['nature-mass-conservation']),
    entry('slag', '炉渣', 'byproduct', 'implemented', 'slag', '核心虚构冶炼的模拟副产物。', ['模拟分类', '副产物'], ['composition', 'density'], ['nature-mass-conservation']),
    entry('oxygen', '环境氧气', 'environment', 'implemented', 'oxygen', '核心环境气体账本中的氧气，不是可搬运材料。', ['模拟分类', '环境气体'], ['density'], ['nature-mass-conservation']),
    entry('exhaust', '混合废气', 'environment', 'implemented', 'exhaust', '核心环境气体账本中的混合废气，成分未模拟。', ['模拟分类', '环境气体'], ['composition', 'density'], ['nature-mass-conservation'])
  ];

  // 顺序与 simulationPropertyNames 一致；null 为未设定或不适用，不等于零。
  // 本表全部是待审的游戏设定，不从上面的概念性参考文献推导。
  var n = null;
  var grades = {
    // 密度 硬度 韧性 脆性 锋利断口 耐磨 含水 可燃 耐热 导热 塑性 加工难度 纯度 强度 柔韧 耐冲击
    stone:                 [4, 4, 2, 3, 2, 4, 1, 0, 4, 2, 0, 4, n, 4, 0, 3],
    sharp_fracture_stone:  [4, 4, 1, 5, 5, 3, 0, 0, 4, 2, 0, 3, n, 3, 0, 1],
    impact_resistant_stone:[4, 5, 4, 2, 1, 5, 0, 0, 5, 2, 0, 5, n, 5, 0, 5],
    grindstone:            [4, 4, 2, 3, 1, 5, 1, 0, 4, 2, 0, 4, n, 4, 0, 3],
    wood:                  [2, 2, 3, 2, 1, 2, 2, 4, 1, 1, 1, 2, n, 3, 2, 3],
    branch:                [2, 2, 3, 2, 1, 2, 3, 4, 1, 1, 1, 2, n, 3, 3, 3],
    bark:                  [1, 1, 2, 2, 0, 1, 2, 4, 1, 0, 1, 1, n, 1, 3, 2],
    fiber:                 [1, 1, 3, 1, 0, 1, 2, 4, 1, 0, 1, 1, n, 3, 5, 2],
    vine:                  [2, 1, 4, 1, 0, 2, 3, 4, 1, 0, 2, 2, n, 4, 5, 4],
    bone:                  [3, 3, 2, 3, 3, 3, 1, 1, 2, 1, 0, 3, n, 3, 1, 2],
    shell:                 [3, 3, 1, 5, 4, 3, 0, 0, 3, 1, 0, 3, n, 2, 0, 1],
    clay:                  [3, n, n, n, n, n, 4, 0, 2, 1, 5, 1, n, n, n, n],
    sand:                  [3, n, n, n, n, n, 1, 0, 4, 1, 0, 2, n, n, n, n],
    water:                 [2, n, n, n, n, n, 5, 0, n, 1, n, n, n, n, n, n],
    ore:                   [4, 3, 2, 3, 2, 3, 1, 0, 4, 2, 0, 4, 2, 3, 0, 2],
    iron_ore:              [5, 4, 2, 4, 2, 4, 1, 0, 5, 2, 0, 5, 2, 4, 0, 2],
    copper_ore:            [4, 3, 2, 3, 2, 3, 1, 0, 4, 3, 0, 4, 3, 3, 0, 2],
    other_mineral:         [n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n],
    fictional_fuel:        [2, n, n, n, n, n, 1, 5, 1, 1, n, 2, n, n, n, n],
    stone_flake:           [4, 4, 1, 5, 5, 3, 0, 0, 4, 2, 0, 3, n, 2, 0, 1],
    plank:                 [2, 2, 3, 2, 1, 2, 1, 4, 1, 1, 1, 3, n, 3, 2, 3],
    charcoal:              [1, 1, 0, 5, 1, 0, 0, 5, 2, 1, 0, 1, n, 1, 0, 0],
    cord:                  [1, 1, 4, 1, 0, 2, 1, 4, 1, 0, 1, 2, n, 4, 5, 3],
    ceramic:               [3, 4, 1, 5, 3, 4, 0, 0, 5, 1, 0, 4, n, 3, 0, 1],
    metal:                 [5, 3, 4, 1, 1, 3, 0, 0, 4, 5, 4, 4, 2, 4, 2, 4],
    worked_metal:          [5, 4, 4, 1, 1, 4, 0, 0, 4, 5, 4, 5, 3, 5, 2, 4],
    debris:                [n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n],
    wear_debris:           [n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n],
    ash:                   [1, n, n, n, n, n, 0, 0, 4, 0, n, n, n, n, n, n],
    slag:                  [3, 3, 1, 4, 2, 3, 0, 0, 5, 2, 0, 4, n, 2, 0, 1],
    oxygen:                [0, n, n, n, n, n, 0, 0, n, n, n, n, n, n, n, n],
    exhaust:               [0, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n]
  };

    // 对齐研究内核的模拟动作词汇；目录中的现实属性仍为待查，不与内核等级等同。
    var coreNames = {
      sharp_fracture_stone: '刃石', impact_resistant_stone: '硬石', grindstone: '磨石',
      fictional_fuel: '虚构煤燃料', stone_flake: '石件（旧称差异）', plank: '木件（旧称差异）',
      worked_metal: '虚构金属（加工件）'
    };
    var coreStatus = {
      sharp_fracture_stone: 'flint', impact_resistant_stone: 'hard_stone', grindstone: 'grindstone',
      fictional_fuel: 'coal', stone_flake: 'stone_piece', plank: 'wood_piece', worked_metal: 'metal'
    };
    materials.forEach(function (item) {
      item.status = 'implemented';
      item.statusLabel = '核心粗分类可用';
      item.coreKey = item.coreKey || coreStatus[item.id] || item.id;
      if (item.id === 'other_mineral') {
        item.status = 'planned';
        item.statusLabel = '待研究：具体矿物类型、库存与用途未实现';
        item.coreKey = null;
      }
      if (coreNames[item.id]) item.description += ' 当前核心名：' + coreNames[item.id] + '；粒度及性质仅属模拟。';
    });
    materials.forEach(function (item) {
    var simulated = {};
    simulationPropertyNames.forEach(function (name, index) {
      if (!Object.prototype.hasOwnProperty.call(item.properties, name)) {
        item.properties[name] = unknownProperties([name])[name];
      }
      simulated[name] = {
        value: grades[item.id][index], unit: '模拟分级（0—5）',
        source: '模拟设定', conditions: '仅适用于 Olorua Crafting 的假设材料及简化状态；不可外推到现实',
        confidence: '未经验证，仅供模拟', reviewStatus: '待审', simulate: true
      };
    });
    item.simulationProperties = simulated;
  });

  function getMaterial(id) {
    return materials.find(function (item) { return item.id === id; }) || null;
  }
  function getSimulationProperty(id, name) {
    var item = getMaterial(id);
    if (!item || !item.simulationProperties ||
        !Object.prototype.hasOwnProperty.call(item.simulationProperties, name)) return null;
    return item.simulationProperties[name];
  }
  // 只比较同一模拟指标的顺序；未设定、缺失或无法比较时返回 null。
  function compareSimulationProperty(leftId, rightId, name) {
    var left = getSimulationProperty(leftId, name);
    var right = getSimulationProperty(rightId, name);
    if (!left || !right || !Number.isInteger(left.value) || !Number.isInteger(right.value) ||
        left.value < 0 || left.value > 5 || right.value < 0 || right.value > 5) return null;
    return left.value === right.value ? 0 : left.value > right.value ? 1 : -1;
  }
  function listMaterials(filters) {
    filters = filters || {};
    return materials.filter(function (item) {
      return (filters.category === undefined || item.category === filters.category) &&
        (filters.status === undefined || item.status === filters.status) &&
        (filters.tag === undefined || item.simulationTags.includes(filters.tag));
    });
  }
  function searchMaterials(text) {
    if (typeof text !== 'string' || !text.trim()) return [];
    var query = text.trim().toLowerCase();
    return materials.filter(function (item) {
      return [item.id, item.name, item.description].concat(item.simulationTags).some(function (field) {
        return field.toLowerCase().includes(query);
      });
    });
  }
  function getReference(id) {
    return references.find(function (item) { return item.id === id; }) || null;
  }

  return { materials: materials, references: references, simulationPropertyDefinitions: simulationPropertyDefinitions,
    getMaterial: getMaterial, listMaterials: listMaterials, searchMaterials: searchMaterials,
    getReference: getReference, getSimulationProperty: getSimulationProperty,
    compareSimulationProperty: compareSimulationProperty };
}));
