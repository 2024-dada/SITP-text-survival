/*
 * Olorua Crafting：独立、离线的最小实验世界，不读取主站状态或调用模型。
 * 所有材料、数量、位置、时间、工艺、损耗和再生参数均为模拟设定；
 * 虚构矿石和金属并非 Olorua 的真实矿产，不可用于现实工艺或资源判断。
 *
 * 接口：LabCore.VERSION、materials、create(config)、perceive(state)、
 * act(state, action)。浏览器以全局 LabCore 使用，Node 以 module.exports 使用。
 * create 配置：seed（字符串或有限数字）、maxSteps（正整数，默认 1000）、
 * wear（0..1 或布尔值，默认 0.05）、regeneration（每次成功行动从有限
 * 储备转移的克数，或布尔值，默认 0）、resourceScale（0..100，默认 1）。
 * 质量以整数克计；时间以模拟分钟计。食物、水和体力不结算。
 * 世界是 JSON 对象，JSON 序列化再解析即可独立存档。state.locations
 * 和 state.events 是研究者后台；不要直接作为角色感知发送。
 * perceive 只给当前位置、当地表面物品、出口、自身库存和随身工具。
 *
 * 行动可附 purpose 字符串，未提供时事件明确记为“未提供”，不猜测目的。
 * 行动（质量为整数克；各规则和属性都是可审计的无量纲模拟设定）：
 * {type:'move',direction}；{type:'observe'}；
 * {type:'gather'|'pickup'|'dig',material,amount,toolId?}；
 * {type:'transport',direction:'drop'|'take'|'store'|'retrieve',material,amount}；
 * {type:'knap'}；{type:'bind',toolId,material?}；{type:'repair',toolId} 或 {type:'repair',facility}；
 * {type:'craft',product:'cord'|'wood_tool',toolId?}；{type:'assemble',head,handle,binding}；
 * {type:'dismantle',toolId}；{type:'test',toolId} 或 {type:'test',facility}；
 * {type:'strike'|'cut'|'crush'|'grind'|'shape'|'dry'|'cool',material,amount,toolId?}；
 * {type:'heat',material:'dry_clay',amount,fuel?}；{type:'build',facility}；
 * {type:'burn',mode:'fire'|'charcoal',facility?}；{type:'smelt',material?,fuel?}。
 * 有效加工及新式冶炼有 20% 种子决定的失败率，失败会消耗部分原料；
 * 失败过程仍耗时且记录随机值、损耗及副产物；无效输入不消耗材料、随机数或时间。
 * 成功加工输出 80%，剩余为碎屑；加热另消耗 200 g 燃料及 200 g 氧。
 * 工具能力由头、柄、绑材的模拟属性及耐久计算；设施分两阶段并可损坏、维修。
 * 默认再生关闭；启用时仅转移有限储备。氧和气体也保留在世界质量账内。
 * 这是总质量账，不模拟真实元素组成、化学、承重、热量或材料性质。
 * 旧版本存档不可继续运行。未知行动记为待研究；达到步数上限不增加步数和时间。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LabCore = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = 'lab-core-2.0.0';
  var RULE = VERSION + ' / 全部为模拟设定，非现实工艺参数';
  var materials = Object.freeze({
    wood: Object.freeze({ name: '枯木', unit: 'g', source: '模拟设定' }),
    fiber: Object.freeze({ name: '植物纤维', unit: 'g', source: '模拟设定' }),
    stone: Object.freeze({ name: '石块', unit: 'g', source: '模拟设定' }),
    ore: Object.freeze({ name: '虚构矿石', unit: 'g', source: '虚构，非 Olorua 实测' }),
    branch: Object.freeze({ name: '树枝', unit: 'g', source: '模拟设定' }),
    bark: Object.freeze({ name: '树皮', unit: 'g', source: '模拟设定' }),
    vine: Object.freeze({ name: '藤蔓', unit: 'g', source: '模拟设定' }),
    bone: Object.freeze({ name: '骨', unit: 'g', source: '模拟设定' }),
    shell: Object.freeze({ name: '贝壳', unit: 'g', source: '模拟设定' }),
    clay: Object.freeze({ name: '黏土', unit: 'g', source: '模拟设定' }),
    sand: Object.freeze({ name: '沙', unit: 'g', source: '模拟设定' }),
    water: Object.freeze({ name: '水', unit: 'g', source: '模拟设定' }),
    flint: Object.freeze({ name: '刃石', unit: 'g', source: '模拟设定' }),
    hard_stone: Object.freeze({ name: '硬石', unit: 'g', source: '模拟设定' }),
    soft_stone: Object.freeze({ name: '软石', unit: 'g', source: '模拟设定' }),
    iron_ore: Object.freeze({ name: '虚构铁矿', unit: 'g', source: '虚构模拟设定，非实测' }),
    copper_ore: Object.freeze({ name: '虚构铜矿', unit: 'g', source: '虚构模拟设定，非实测' }),
    coal: Object.freeze({ name: '虚构煤燃料', unit: 'g', source: '虚构模拟设定，非实测' }),
    shaped_clay: Object.freeze({ name: '成形湿坯', unit: 'g', source: '模拟设定' }),
    dry_clay: Object.freeze({ name: '干燥坯', unit: 'g', source: '模拟设定' }),
    ceramic: Object.freeze({ name: '陶制件', unit: 'g', source: '模拟设定' }),
    wood_piece: Object.freeze({ name: '木件', unit: 'g', source: '模拟设定' }),
    stone_piece: Object.freeze({ name: '石件', unit: 'g', source: '模拟设定' }),
    powder: Object.freeze({ name: '加工粉料', unit: 'g', source: '模拟设定' }),
    crushed_iron_ore: Object.freeze({ name: '碎虚构铁矿', unit: 'g', source: '虚构模拟设定' }),
    crushed_copper_ore: Object.freeze({ name: '碎虚构铜矿', unit: 'g', source: '虚构模拟设定' }),
    hot_iron: Object.freeze({ name: '热虚构铁', unit: 'g', source: '虚构模拟设定' }),
    hot_copper: Object.freeze({ name: '热虚构铜', unit: 'g', source: '虚构模拟设定' }),
    iron: Object.freeze({ name: '虚构铁', unit: 'g', source: '虚构模拟设定' }),
    copper: Object.freeze({ name: '虚构铜', unit: 'g', source: '虚构模拟设定' }),
    cord: Object.freeze({ name: '绳索', unit: 'g', source: '模拟设定' }),
    charcoal: Object.freeze({ name: '木炭', unit: 'g', source: '模拟设定' }),
    metal: Object.freeze({ name: '虚构金属', unit: 'g', source: '虚构，非 Olorua 实测' }),
    debris: Object.freeze({ name: '加工碎屑', unit: 'g', source: '模拟设定' }),
    wear_debris: Object.freeze({ name: '工具磨损碎屑', unit: 'g', source: '模拟设定' }),
    ash: Object.freeze({ name: '灰烬', unit: 'g', source: '模拟设定' }),
    slag: Object.freeze({ name: '炉渣', unit: 'g', source: '模拟设定' }),
    oxygen: Object.freeze({ name: '环境氧气', unit: 'g', source: '模拟设定' }),
    exhaust: Object.freeze({ name: '混合废气', unit: 'g', source: '模拟设定' }),
    grindstone: Object.freeze({ name: '模拟磨石原料（粗分类）', unit: 'g', source: '模拟设定，未建成独立磨石工具' }),
    basket: Object.freeze({ name: '编织篮', unit: 'g', source: '模拟产物，编织设定' }),
    fish_trap: Object.freeze({ name: '编织鱼笼', unit: 'g', source: '模拟产物，不代表本岛有可捕鱼资源' }),
    net: Object.freeze({ name: '纤维网', unit: 'g', source: '模拟产物' }),
    mat: Object.freeze({ name: '编织垫', unit: 'g', source: '模拟产物' }),
    rope_ladder: Object.freeze({ name: '绳梯', unit: 'g', source: '模拟产物' }),
    wooden_bowl: Object.freeze({ name: '木碗', unit: 'g', source: '模拟产物' }),
    stone_blade: Object.freeze({ name: '石刃', unit: 'g', source: '模拟产物' }),
    bone_awl: Object.freeze({ name: '骨锥', unit: 'g', source: '模拟产物' }),
    shell_knife: Object.freeze({ name: '贝壳刀', unit: 'g', source: '模拟产物' }),
    clay_pot: Object.freeze({ name: '陶罐', unit: 'g', source: '模拟产物，虚构烧制设定' })
  });
  // 属性是 0..5 的无量纲模拟等级，不代表实测物理性质。
  var properties = Object.freeze({
    wood: { hardness: 2, toughness: 3, edge: 1, fuel: 3 },
    branch: { hardness: 2, toughness: 3, edge: 1, fuel: 3 },
    bark: { binding: 2, toughness: 2, fuel: 2 }, fiber: { binding: 2, toughness: 2, fuel: 2 },
    vine: { binding: 3, toughness: 3, fuel: 2 }, cord: { binding: 5, toughness: 4, fuel: 2 },
    bone: { hardness: 3, toughness: 2, edge: 2 }, shell: { hardness: 2, toughness: 1, edge: 3 },
    stone: { hardness: 3, toughness: 3, edge: 3 }, flint: { hardness: 4, toughness: 2, edge: 5 },
    hard_stone: { hardness: 5, toughness: 4, edge: 2 }, soft_stone: { hardness: 2, toughness: 2, edge: 1 },
    clay: { plasticity: 5 }, sand: { hardness: 2 }, water: {}, coal: { fuel: 5 }, charcoal: { fuel: 4 },
    ore: { hardness: 4 }, iron_ore: { hardness: 4 }, copper_ore: { hardness: 3 },
    wood_piece: { hardness: 2, toughness: 4, edge: 1, fuel: 3 },
    stone_piece: { hardness: 4, toughness: 3, edge: 4 },
    shaped_clay: { plasticity: 3 }, dry_clay: { hardness: 1 }, ceramic: { hardness: 3, toughness: 1, edge: 2 },
    iron: { hardness: 5, toughness: 5, edge: 4 }, copper: { hardness: 3, toughness: 4, edge: 3 },
    metal: { hardness: 4, toughness: 4, edge: 3 },
    basket: { toughness: 2 }, fish_trap: { toughness: 2 }, net: { toughness: 2 }, mat: { toughness: 2 },
    rope_ladder: { toughness: 4 }, wooden_bowl: {}, stone_blade: { hardness: 4, edge: 4 },
    bone_awl: { hardness: 3, edge: 3 }, shell_knife: { hardness: 2, edge: 3 }, clay_pot: { hardness: 3 }
  });
  Object.keys(properties).forEach(function (key) { Object.freeze(properties[key]); });
  // 每个转换输出 80%，余量为碎屑。行动风险为 20%，失败消耗 10% 为碎屑。
  var processes = Object.freeze({
    strike: Object.freeze({ stone: 'stone_piece', flint: 'stone_piece', hard_stone: 'stone_piece' }),
    cut: Object.freeze({ wood: 'wood_piece', branch: 'wood_piece', bark: 'cord', vine: 'cord' }),
    crush: Object.freeze({ stone: 'powder', soft_stone: 'powder', shell: 'powder', iron_ore: 'crushed_iron_ore', copper_ore: 'crushed_copper_ore' }),
    grind: Object.freeze({ stone: 'powder', hard_stone: 'powder', ceramic: 'powder', bone: 'powder' }),
    shape: Object.freeze({ clay: 'shaped_clay' }),
    dry: Object.freeze({ shaped_clay: 'dry_clay' }),
    cool: Object.freeze({ hot_iron: 'iron', hot_copper: 'copper' })
  });

  /* 产物目录：所有条目都是模拟设定，工艺、配比、产率、耗时均为虚构，不代表现实。
     每个产物：name、inputs（材料→整数克）、output（产物材料编号）、waste（碎屑克）、time（分钟）、
     tool?（所需工具能力 min 与 kind）、facility?（需要完工的设施）。质量账按输入=输出+废料+工具磨损守恒。
     builtin 为内置产物；研究者可用 config.products 增补或覆盖（同 id 覆盖），见 create。 */
  var BUILTIN_PRODUCTS = Object.freeze({
    cord:        Object.freeze({ name:'绳索', inputs:{ fiber:1000 }, output:'cord', amount:800, waste:200, time:25 }),
    basket:      Object.freeze({ name:'编织篮', inputs:{ fiber:1200, vine:600 }, output:'basket', amount:1500, waste:300, time:40, tool:{ kind:'cutting', min:0 } }),
    fish_trap:   Object.freeze({ name:'编织鱼笼', inputs:{ vine:1600, cord:400, branch:600 }, output:'fish_trap', amount:2200, waste:400, time:55, note:'虚构编织设定，不代表本岛有可捕鱼资源' }),
    net:         Object.freeze({ name:'纤维网', inputs:{ cord:1200, fiber:800 }, output:'net', amount:1700, waste:300, time:45 }),
    mat:         Object.freeze({ name:'编织垫', inputs:{ fiber:1000, bark:800 }, output:'mat', amount:1500, waste:300, time:35 }),
    rope_ladder: Object.freeze({ name:'绳梯', inputs:{ cord:1600, branch:1000 }, output:'rope_ladder', amount:2200, waste:400, time:60 }),
    wooden_bowl: Object.freeze({ name:'木碗', inputs:{ wood:1000 }, output:'wooden_bowl', amount:700, waste:300, time:30, tool:{ kind:'cutting', min:6 } }),
    stone_blade: Object.freeze({ name:'石刃', inputs:{ flint:1000 }, output:'stone_blade', amount:800, waste:200, time:35, tool:{ kind:'impact', min:6 } }),
    bone_awl:    Object.freeze({ name:'骨锥', inputs:{ bone:800 }, output:'bone_awl', amount:600, waste:200, time:30, tool:{ kind:'cutting', min:6 } }),
    shell_knife: Object.freeze({ name:'贝壳刀', inputs:{ shell:1000 }, output:'shell_knife', amount:700, waste:300, time:30, tool:{ kind:'cutting', min:6 } }),
    clay_pot:    Object.freeze({ name:'陶罐', inputs:{ dry_clay:1200 }, output:'clay_pot', amount:900, waste:300, time:40, facility:'kiln', note:'需完工窑；虚构烧制设定' }),
    charcoal:    Object.freeze({ name:'木炭', inputs:{ wood:1000 }, output:'charcoal', amount:300, waste:700, time:30, facility:'charcoal_pit', note:'模拟产物；与 burn 模式不同，此配方把余量全部记为碎屑以保持质量账' })
  });
  var own = function (object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  var finite = function (number) { return typeof number === 'number' && Number.isFinite(number); };

  function configNumber(value, fallback, min, max, integer, name) {
    if (value === undefined) return fallback;
    if (!finite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      throw new RangeError(name + ' 不在允许范围内');
    }
    return value;
  }

  function hashSeed(seed) {
    var text = String(seed), n = 2166136261;
    for (var i = 0; i < text.length; i++) {
      n = Math.imul(n ^ text.charCodeAt(i), 16777619) >>> 0;
    }
    return n;
  }

  function create(config) {
    config = config === undefined ? {} : config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new TypeError('配置必须是对象');
    var seed = config.seed === undefined ? 1 : config.seed;
    if (!(typeof seed === 'string' || finite(seed))) throw new TypeError('seed 必须是字符串或有限数字');
    var wear = config.wear === true ? 0.05 : config.wear === false ? 0 : config.wear;
    var regeneration = config.regeneration === true ? 100 : config.regeneration === false ? 0 : config.regeneration;
    var settings = {
      seed: seed,
      maxSteps: configNumber(config.maxSteps, 1000, 1, 1000000, true, 'maxSteps'),
      wear: configNumber(wear, 0.05, 0, 1, false, 'wear'),
      regeneration: configNumber(regeneration, 0, 0, 1000000, true, 'regeneration'),
      resourceScale: configNumber(config.resourceScale, 1, 0, 100, false, 'resourceScale')
    };
    // 自定义产物：{ id: { name, inputs:{材料:克}, output, amount, waste, time, tool?, facility?, note? } }
    // 同 id 覆盖内置；只增补产物，不改其他内核规则。全部为模拟设定。
    var isPlain = function (v) { return v && typeof v === 'object' && !Array.isArray(v); };
    var products = {};
    Object.keys(BUILTIN_PRODUCTS).forEach(function (id) { products[id] = JSON.parse(JSON.stringify(BUILTIN_PRODUCTS[id])); });
    if (config.products !== undefined) {
      if (!isPlain(config.products)) throw new TypeError('自定义产物必须是对象');
      Object.keys(config.products).forEach(function (id) {
        if (!/^[a-z][a-z0-9_]{0,39}$/.test(id)) throw new TypeError('产物编号须为 1–40 位小写英文/数字/下划线');
        var r = config.products[id];
        if (!isPlain(r) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 60) throw new TypeError('产物 ' + id + ' 缺少合法名称');
        if (!isPlain(r.inputs) || !Object.keys(r.inputs).length) throw new TypeError('产物 ' + id + ' 缺少原料配方');
        var inputs = {};
        Object.keys(r.inputs).forEach(function (m) {
          var g = r.inputs[m];
          if (!/^[a-z][a-z0-9_]{0,39}$/.test(m) || !Number.isSafeInteger(g) || g < 1 || g > 1000000) throw new TypeError('产物 ' + id + ' 的原料 ' + m + ' 克数无效');
          inputs[m] = g;
        });
        var amount = r.amount === undefined ? Math.max(1, Math.round(Object.keys(inputs).reduce(function (n, m) { return n + inputs[m]; }, 0) * 0.8)) : r.amount;
        var waste = r.waste === undefined ? 0 : r.waste;
        var time = r.time === undefined ? 30 : r.time;
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000 || !Number.isSafeInteger(waste) || waste < 0 || waste > 1000000 ||
            !Number.isSafeInteger(time) || time < 1 || time > 10000) throw new TypeError('产物 ' + id + ' 的产量/废料/耗时无效');
        var outputId = typeof r.output === 'string' && r.output ? r.output : id;
        if (!/^[a-z][a-z0-9_]{0,39}$/.test(outputId) || ['constructor', 'prototype'].includes(outputId)) throw new TypeError('产物 ' + id + ' 的产物编号无效');
        var recipe = { name:r.name.trim(), inputs:inputs, output: outputId, amount:amount, waste:waste, time:time };
        if (r.tool !== undefined) {
          if (!isPlain(r.tool) || !['impact','cutting','edge'].includes(r.tool.kind) || !Number.isSafeInteger(r.tool.min) || r.tool.min < 0 || r.tool.min > 6) throw new TypeError('产物 ' + id + ' 的工具要求无效');
          recipe.tool = { kind:r.tool.kind, min:r.tool.min };
        }
        if (r.facility !== undefined) {
          if (typeof r.facility !== 'string' || !r.facility.trim()) throw new TypeError('产物 ' + id + ' 的设施要求无效');
          recipe.facility = r.facility.trim();
        }
        if (typeof r.effect === 'string') recipe.effect = r.effect.slice(0,500);
        if (r.gatherMinutesSaved !== undefined) {
          if (!Number.isInteger(r.gatherMinutesSaved) || r.gatherMinutesSaved < 1 || r.gatherMinutesSaved > 10 ||
              recipe.output !== id || own(materials,id) || id === 'wood_tool') throw Error('采集加速需独立的新产物编号，节省时间为 1–10 整数分钟');
          recipe.gatherMinutesSaved = r.gatherMinutesSaved;
        }
        if (r.note !== undefined) recipe.note = String(r.note).slice(0, 500);
        var inputSum = Object.keys(inputs).reduce(function (n, m) { return n + inputs[m]; }, 0);
        if (inputSum !== amount + waste) throw new TypeError('产物 ' + id + ' 质量不守恒：原料 ' + inputSum + ' g 应等于产量 ' + amount + ' + 废料 ' + waste + ' g');
        products[id] = recipe;
      });
      Object.keys(products).forEach(function (id) {
        var p = products[id];
        if (p.gatherMinutesSaved && Object.keys(products).some(function (other) {
          return other !== id && products[other].output === id;
        })) throw Error('加速产物不能与其他配方共用输出编号');
      });
    }
    var rng = hashSeed(seed);
    function amount(base) {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return Math.round(base * settings.resourceScale * (90 + rng % 21) / 100);
    }
    function place(name, exits, wood, fiber, stone, ore) {
      return {
        name: name, exits: exits,
        resources: {
          wood: amount(wood), fiber: amount(fiber), stone: amount(stone), ore: amount(ore),
          branch: amount(wood / 2), bark: amount(wood / 3), vine: amount(fiber / 2),
          bone: amount(1000), shell: amount(1000), clay: amount(4000), sand: amount(4000), water: amount(8000),
          flint: amount(stone / 3), hard_stone: amount(stone / 3), soft_stone: amount(stone / 3),
          iron_ore: amount(ore / 2), copper_ore: amount(ore / 2), coal: amount(ore / 2)
        },
        reserve: { wood: amount(wood * 2), fiber: amount(fiber * 2) },
        ground: {}, atmosphere: { oxygen: 10000000, exhaust: 0 }, facilities: []
      };
    }
    var state = {
      version: VERSION,
      assumptions: '全部属性与参数均为模拟设定；矿产虚构，非 Olorua 实测。',
      config: settings, products: products, steps: 0, timeMinutes: 0, position: 'camp',
      body: { energy: 'unlimited', food: 'unlimited', water: 'unlimited' },
      inventory: {}, tools: [], nextToolId: 1,
      locations: {
        camp: place('营地', { north: 'grove', east: 'quarry' }, 12000, 8000, 16000, 0),
        grove: place('林地', { south: 'camp' }, 20000, 16000, 4000, 0),
        quarry: place('岩地', { west: 'camp' }, 4000, 4000, 24000, 12000)
      },
      events: [], pendingResearch: [], ledger: { unit: 'g', initialMass: 0, currentMass: 0 }
    };
    // 随机失败掷骰的初始状态必须来自种子（以前从未初始化，所有种子序列相同且首次掷骰固定成功）
    state.rngState = hashSeed(String(seed) + ':risk');
    // 可选的研究者配置只改变初始模拟库存；所有新规则按新版本记录，不自动迁移旧局。
    var siteIds = Object.keys(state.locations), allowed = Object.keys(state.locations.camp.resources);
    var isRecord = function (v) { return v && typeof v === 'object' && !Array.isArray(v); };
    var types = config.materialTypes;
    if (types !== undefined && (!Array.isArray(types) || types.some(function (id) { return typeof id !== 'string' || !allowed.includes(id); }))) throw new TypeError('材料种类必须是可采资源英文编号的数组');
    if (types && new Set(types).size !== types.length) throw new TypeError('材料种类不能重复');
    if (types) {
      siteIds.forEach(function (id) { var p = state.locations[id]; allowed.forEach(function (key) { if (!types.includes(key)) p.resources[key] = 0; });
        ['wood', 'fiber'].forEach(function (key) { if (!types.includes(key)) p.reserve[key] = 0; }); });
      settings.materialTypes = types.slice();
    }
    var quantities = config.materialQuantities;
    var distribution = config.materialDistribution;
    if (quantities !== undefined && !isRecord(quantities)) throw new TypeError('初始数量必须是对象');
    if (distribution !== undefined && !isRecord(distribution)) throw new TypeError('材料分布必须是对象');
    var distByMaterial = Object.create(null);
    if (distribution) Object.keys(distribution).forEach(function (id) {
      if (!siteIds.includes(id) || !isRecord(distribution[id])) throw new TypeError('材料分布包含未知地点或无效对象');
      Object.keys(distribution[id]).forEach(function (key) {
        var weight = distribution[id][key];
        if (!allowed.includes(key) || (types && !types.includes(key)) || !finite(weight) || weight < 0 || weight > 1) throw new TypeError('材料分布包含未知材料或无效比例');
        if (!distByMaterial[key]) distByMaterial[key] = Object.create(null);
        distByMaterial[key][id] = weight;
      });
    });
    Object.keys(distByMaterial).forEach(function (key) {
      var sum = siteIds.reduce(function (n, id) { return n + (distByMaterial[key][id] || 0); }, 0);
      if (Math.abs(sum - 1) > 1e-9) throw new RangeError('材料 ' + key + ' 的地点分布比例之和须为 1');
    });
    if (quantities) Object.keys(quantities).forEach(function (key) {
      var total = quantities[key];
      if (!allowed.includes(key) || (types && !types.includes(key)) || !Number.isSafeInteger(total) || total < 0 || total > 100000000) throw new RangeError('材料初始总量必须是 0–100000000 的整数克，且材料已启用');
    });
    var adjusted = new Set(Object.keys(quantities || {}).concat(Object.keys(distByMaterial)));
    adjusted.forEach(function (key) {
      var total = quantities && own(quantities, key) ? quantities[key] : siteIds.reduce(function (n, id) { return n + state.locations[id].resources[key]; }, 0);
      var weights = distByMaterial[key];
      if (!weights) {
        var oldSum = siteIds.reduce(function (n, id) { return n + state.locations[id].resources[key]; }, 0);
        weights = Object.create(null);
        siteIds.forEach(function (id) { weights[id] = oldSum ? state.locations[id].resources[key] / oldSum : 1 / siteIds.length; });
      }
      var parts = siteIds.map(function (id) { var exact = total * (weights[id] || 0); return { id:id, value:Math.floor(exact), remainder:exact - Math.floor(exact) }; });
      var left = total - parts.reduce(function (n, p) { return n + p.value; }, 0);
      parts.slice().sort(function (a,b) { return b.remainder - a.remainder || siteIds.indexOf(a.id) - siteIds.indexOf(b.id); }).forEach(function (p) { if (left > 0) { p.value++; left--; } });
      parts.forEach(function (p) { state.locations[p.id].resources[key] = p.value; });
    });
    if (quantities) settings.materialQuantities = JSON.parse(JSON.stringify(quantities));
    if (distribution) settings.materialDistribution = JSON.parse(JSON.stringify(distribution));
    if (config.products !== undefined) settings.products = JSON.parse(JSON.stringify(config.products));
    state.ledger.initialMass = totalMass(state);
    state.ledger.currentMass = state.ledger.initialMass;
    return state;
  }

  function totalMass(state) {
    var sum = 0;
    function stock(items) { Object.keys(items).forEach(function (key) { sum += items[key]; }); }
    stock(state.inventory);
    state.tools.forEach(function (tool) { sum += tool.mass; });
    Object.keys(state.locations).forEach(function (key) {
      var location = state.locations[key];
      stock(location.resources); stock(location.reserve); stock(location.ground); stock(location.atmosphere);
      location.facilities.forEach(function (facility) { sum += facility.mass; if (facility.storage) stock(facility.storage); });
    });
    return sum;
  }

  function nonzero(stock) {
    var result = {};
    Object.keys(stock).forEach(function (key) { if (stock[key] > 0) result[key] = stock[key]; });
    return result;
  }

  function requireVersion(state) {
    if (!state || state.version !== VERSION) throw new Error('存档规则版本不匹配，请创建新实验');
  }

  function capability(tool) {
    var parts = tool.components || {};
    var head = parts[tool.head] > 0 ? properties[tool.head] || {} : {};
    var handle = parts[tool.handle] > 0 ? properties[tool.handle] || {} : {};
    var binding = parts[tool.binding] > 0 ? properties[tool.binding] || {} : {};
    var factor = tool.durability / 100;
    return {
      impact: Math.floor(((head.hardness || 0) * 2 + (handle.toughness || 0) + (binding.binding || 0)) * factor),
      cutting: Math.floor(((head.edge || 0) * 2 + (handle.toughness || 0) + (binding.binding || 0)) * factor),
      edge: head.edge || 0,
      connection: tool.binding ? ((binding.binding || 0) + (handle.toughness || 0)) / 2 : 0,
      structure: tool.head ? [tool.head, tool.handle || null, tool.binding || null] : [tool.type]
    };
  }

  function perceive(state) {
    requireVersion(state);
    var here = state.locations[state.position];
    var toolView = function (t) {
      var cap = capability(t);
      var usable = t.mass > 0 && t.durability > 0;
      return { id: t.id, type: t.type, mass: t.mass, durability: t.durability,
        head: t.head, handle: t.handle || null, binding: t.binding || null,
        condition: t.durability <= 0 || t.mass <= 0 ? '完全损耗' : t.durability <= 60 ? '明显磨损' : '工作状态',
        capabilities: usable ? { impact: cap.impact, cutting: cap.cutting, edge: cap.edge, connection: Math.round(cap.connection) } : { impact: 0, cutting: 0, edge: 0, connection: 0 },
        operations: usable ? ['test', 'repair'].concat(cap.impact >= 4 ? ['strike', 'crush', 'grind', 'dig'] : [], cap.cutting >= 6 ? ['craft wood_tool', 'cut'] : []) : [] };
    };
    return {
      location: { name: here.name, resources: nonzero(here.resources), ground: nonzero(here.ground),
        exits: Object.keys(here.exits), facilities: here.facilities.map(function (f) {
          return { type: f.type, stage: f.stage, complete: f.stage === 2 && (f.durability === undefined || f.durability > 0),
            durability: f.durability === undefined ? 100 : f.durability, storage: nonzero(f.storage || {}) };
        }) },
      inventory: nonzero(state.inventory),
      tools: state.tools.map(toolView),
      // 可做产物：只给编号、名称、所需原料和工具/设施要求，让求生者知道能造什么；数值为模拟设定。
      knownProducts: Object.keys(state.products || BUILTIN_PRODUCTS).map(function (id) {
        var r = (state.products || BUILTIN_PRODUCTS)[id];
        return { id:id, name:r.name, inputs:r.inputs, tool:r.tool || null, facility:r.facility || null, gatherMinutesSaved:r.gatherMinutesSaved || 0 };
      }),
      timeMinutes: state.timeMinutes, steps: state.steps,
      body: { energy: state.body.energy, food: state.body.food, water: state.body.water }
    };
  }

  function add(stock, material, amount) { stock[material] = (stock[material] || 0) + amount; }
  function subtract(stock, material, amount) { stock[material] -= amount; }
  function has(stock, material, amount) { return own(stock, material) && stock[material] >= amount; }
  function validAmount(amount) { return Number.isSafeInteger(amount) && amount > 0; }
  function safeAction(action) {
    try {
      var serialized = JSON.stringify(action);
      return serialized === undefined ? null : JSON.parse(serialized);
    } catch (_) { return null; }
  }

  function act(state, action) {
    requireVersion(state);
    var here = state.locations[state.position];
    var before = totalMass(state);
    var savedAction = safeAction(action);
    var validAction = savedAction && typeof savedAction === 'object' && !Array.isArray(savedAction) &&
      typeof savedAction.type === 'string' && savedAction.type.length > 0;
    var event = {
      step: state.steps, action: savedAction,
      purpose: validAction && typeof savedAction.purpose === 'string' && savedAction.purpose.trim() ? savedAction.purpose : '未提供',
      inputs: [], tools: [], time: { start: state.timeMinutes, duration: 0, end: state.timeMinutes, unit: 'min' },
      status: 'failed', outputs: [], waste: [], wear: [], reason: '', ruleSource: RULE,
      position: state.position, regeneration: [], massBalance: { before: before, after: before, unit: 'g' }
    };
    var message = '', ok = false, duration = 0;
    function record(list, material, mass, place) { list.push({ material: material, mass: mass, place: place }); }
    function take(material, mass) {
      subtract(state.inventory, material, mass);
      record(event.inputs, material, mass, 'inventory');
    }
    function produce(material, mass) {
      add(state.inventory, material, mass);
      record(event.outputs, material, mass, 'inventory');
    }
    function discard(material, mass) {
      add(here.ground, material, mass);
      record(event.waste, material, mass, 'ground');
    }
    function gas(mass) {
      add(here.atmosphere, 'exhaust', mass);
      record(event.waste, 'exhaust', mass, 'atmosphere');
    }
    function oxygen(mass) {
      subtract(here.atmosphere, 'oxygen', mass);
      record(event.inputs, 'oxygen', mass, 'atmosphere');
    }
    function toolById(id) {
      return state.tools.filter(function (t) { return t.id === id; })[0];
    }
    function useTool(tool) {
      var lost = Math.min(tool.mass, Math.ceil(tool.mass * state.config.wear));
      event.tools.push({ id: tool.id, type: tool.type, durabilityBefore: tool.durability });
      tool.mass -= lost;
      if (lost) {
        var remaining = lost;
        Object.keys(tool.components).forEach(function (part) {
          var removed = Math.min(tool.components[part], remaining);
          tool.components[part] -= removed; remaining -= removed;
        });
        tool.durability = Math.max(0, tool.durability - Math.ceil(state.config.wear * 100));
        add(here.ground, 'wear_debris', lost);
        record(event.wear, 'wear_debris', lost, 'ground');
      }
      event.tools[event.tools.length - 1].durabilityAfter = tool.durability;
    }
    function fail(reason) { message = reason; }
    function success(text, minutes) { ok = true; message = text; duration = minutes; }
    function facilityByType(type) {
      return here.facilities.filter(function (f) { return f.type === type; })[0];
    }
    function ready(type) {
      var facility = facilityByType(type);
      return !!facility && facility.stage === 2 && (facility.durability === undefined || facility.durability > 0);
    }
    function useFacility(facility) {
      var beforeDurability = facility.durability === undefined ? 100 : facility.durability;
      var lost = Math.min(facility.mass, Math.ceil(facility.mass * state.config.wear));
      facility.durability = Math.max(0, beforeDurability - (lost ? Math.ceil(state.config.wear * 100) : 0));
      facility.mass -= lost;
      event.facility = { type: facility.type, durabilityBefore: beforeDurability, durabilityAfter: facility.durability };
      if (lost) { add(here.ground, 'wear_debris', lost); record(event.wear, 'wear_debris', lost, 'ground'); }
    }
    function risk() {
      state.rngState = (Math.imul(state.rngState, 1664525) + 1013904223) >>> 0;
      event.random = { roll: state.rngState % 100, failureBelow: 20, source: '种子驱动的模拟设定' };
      return event.random.roll < 20;
    }

    if (state.steps >= state.config.maxSteps) {
      fail('已达到行动步数上限');
    } else {
      state.steps += 1;
      event.step = state.steps;
      if (!validAction) {
        fail('行动必须是可序列化且包含 type 的对象');
      } else {
        action = savedAction;
        switch (action.type) {
          case 'observe': {
            success('观察当前位置；发现线索不等于确认材料性质', 5);
            if (here.facilities.length) {
              event.outputs.push({ material: 'observation', note: '研究者可看设施状态；同处一地的求生者不能凭此读取远地或隐藏库存', facilities: here.facilities.map(function (f) { return { type: f.type, stage: f.stage, mass: f.mass, durability: f.durability === undefined ? '未登记' : f.durability }; }) });
            }
            break;
          }
          case 'move': {
            if (typeof action.direction !== 'string' || !own(here.exits, action.direction)) { fail('没有这个方向的出口'); break; }
            state.position = here.exits[action.direction];
            success('移动完成，随身物品一同运输', 15);
            break;
          }
          case 'pickup':
          case 'dig':
          case 'gather': {
            if (typeof action.material !== 'string' || !own(here.resources, action.material) || !validAmount(action.amount)) {
              fail('采集材料或数量无效'); break;
            }
            if (!has(here.resources, action.material, action.amount)) { fail('当地资源不足'); break; }
            var gatherTool = null;
            var buried = ['ore', 'iron_ore', 'copper_ore', 'coal'].includes(action.material);
            if (action.type === 'pickup' && buried) { fail('埋藏资源不能直接拾取'); break; }
            if (buried || action.type === 'dig') {
              gatherTool = toolById(action.toolId);
              if (!gatherTool || gatherTool.mass <= 0 || gatherTool.durability <= 0 || capability(gatherTool).impact < (buried ? 9 : 6)) {
                fail('挖掘需要冲击能力达标的完好工具'); break;
              }
            }
            subtract(here.resources, action.material, action.amount);
            record(event.inputs, action.material, action.amount, 'local resource');
            produce(action.material, action.amount);
            if (gatherTool) useTool(gatherTool);
            // 只有带足一份成品时才生效。不叠加，不改变材料产量或挖掘门槛。
            var bonus = 0, sourceId = null;
            if (action.type === 'gather') Object.keys(state.products || {}).forEach(function (id) {
              var p = state.products[id];
              if (p.gatherMinutesSaved > bonus && has(state.inventory, id, p.amount)) {
                bonus = p.gatherMinutesSaved; sourceId = id;
              }
            });
            if (bonus) event.productEffect = {id:sourceId, baseMinutes:20, savedMinutes:bonus};
            success(bonus ? '采集完成，' + state.products[sourceId].name + ' 节省 ' + bonus + ' 分钟' : '采集完成', 20 - bonus);
            break;
          }
          case 'transport': {
            if (typeof action.material !== 'string' || !own(materials, action.material) || action.material === 'oxygen' || action.material === 'exhaust' ||
                !validAmount(action.amount) || !['take', 'drop', 'store', 'retrieve'].includes(action.direction)) {
              fail('运输材料、方向或数量无效'); break;
            }
            var isStorage = ['store', 'retrieve'].includes(action.direction);
            if (isStorage && !ready('storage')) { fail('需要完好的储存设施'); break; }
            var storage = isStorage ? facilityByType('storage') : null;
            var storageStock = storage ? (storage.storage || {}) : null;
            var source = action.direction === 'drop' || action.direction === 'store' ? state.inventory : (isStorage ? storageStock : here.ground);
            var destination = action.direction === 'take' || action.direction === 'retrieve' ? state.inventory : (isStorage ? storageStock : here.ground);
            if (!has(source, action.material, action.amount)) { fail('来源处材料不足'); break; }
            if (isStorage && !storage.storage) storage.storage = storageStock;
            subtract(source, action.material, action.amount); add(destination, action.material, action.amount);
            record(event.inputs, action.material, action.amount, source === state.inventory ? 'inventory' : (isStorage ? 'storage' : 'ground'));
            record(event.outputs, action.material, action.amount, destination === state.inventory ? 'inventory' : (isStorage ? 'storage' : 'ground'));
            success('搬运完成', 5);
            break;
          }
          case 'knap': {
            if (!has(state.inventory, 'stone', 1000)) { fail('打制需要 1000 g 石块'); break; }
            take('stone', 1000); discard('debris', 200);
            var madeTool = { id: state.nextToolId++, type: 'stone_tool', mass: 800, durability: 100, head: 'stone', components: { stone: 800 } };
            state.tools.push(madeTool);
            record(event.outputs, 'stone_tool', 800, 'tool:' + madeTool.id);
            success('打制石工具完成', 30);
            break;
          }
          case 'bind': {
            var bindTool = toolById(action.toolId);
            var bindingMaterial = action.material === undefined ? 'cord' : action.material;
            if (!bindTool || bindTool.binding || bindTool.mass <= 0 || bindTool.durability <= 0) {
              fail('需要未绑扎的完好工具'); break;
            }
            if (typeof bindingMaterial !== 'string' || !own(properties, bindingMaterial) || !properties[bindingMaterial].binding ||
                !has(state.inventory, bindingMaterial, 200)) { fail('绑扎需要 200 g 可绑扎材料'); break; }
            event.inputs.push({ toolId: bindTool.id, type: bindTool.type, mass: bindTool.mass, binding: bindingMaterial, structure: '绑扎增加连接与握持结构，非万能加固' });
            event.tools.push({ id: bindTool.id, type: bindTool.type, durabilityBefore: bindTool.durability, durabilityAfter: bindTool.durability });
            take(bindingMaterial, 200); if (bindTool.type === 'stone_tool') bindTool.type = 'tied_tool'; bindTool.mass += 200;
            bindTool.binding = bindingMaterial; add(bindTool.components, bindingMaterial, 200);
            record(event.outputs, bindTool.type, bindTool.mass, 'tool:' + bindTool.id);
            success('绑扎完成', 15);
            break;
          }
          case 'repair': {
            if (action.facility !== undefined) {
              var repairFacility = typeof action.facility === 'string' ? facilityByType(action.facility) : null;
              if (!repairFacility || repairFacility.durability === undefined || repairFacility.durability >= 100) { fail('设施不存在或无需维修'); break; }
              if (!has(state.inventory, 'stone', 200) || !has(state.inventory, 'wood', 100)) { fail('设施维修需要 200 g 石块与 100 g 木材'); break; }
              take('stone', 200); take('wood', 100);
              record(event.inputs, repairFacility.type, repairFacility.mass, 'facility');
              repairFacility.mass += 300;
              var facilityBefore = repairFacility.durability;
              repairFacility.durability = Math.min(100, repairFacility.durability + 30);
              event.facility = { type: repairFacility.type, durabilityBefore: facilityBefore, durabilityAfter: repairFacility.durability };
              record(event.outputs, repairFacility.type, repairFacility.mass, 'facility');
              success('设施维修完成', 20); break;
            }
            var repairTool = toolById(action.toolId);
            if (!repairTool || repairTool.mass <= 0 || repairTool.durability >= 100) { fail('工具不存在、已完全损毁或无需修理'); break; }
            var repairMaterial = repairTool.head === 'wood_piece' ? 'wood_piece' : (repairTool.head || 'stone');
            if (!has(state.inventory, repairMaterial, 200) || !has(state.inventory, 'cord', 100)) {
              fail('修理需要 200 g 同种工具头材料和 100 g 绳索'); break;
            }
            record(event.inputs, repairTool.type, repairTool.mass, 'tool:' + repairTool.id);
            event.tools.push({ id: repairTool.id, type: repairTool.type, durabilityBefore: repairTool.durability });
            take(repairMaterial, 200); take('cord', 100); repairTool.mass += 300;
            add(repairTool.components, repairMaterial, 200); add(repairTool.components, 'cord', 100);
            repairTool.durability = Math.min(100, repairTool.durability + 30);
            event.tools[event.tools.length - 1].durabilityAfter = repairTool.durability;
            record(event.outputs, repairTool.type, repairTool.mass, 'tool:' + repairTool.id);
            success('修理完成', 20);
            break;
          }
          case 'assemble': {
            if (typeof action.head !== 'string' || !own(properties, action.head) || !properties[action.head].hardness ||
                typeof action.handle !== 'string' || !own(properties, action.handle) || !properties[action.handle].toughness ||
                typeof action.binding !== 'string' || !own(properties, action.binding) || !properties[action.binding].binding) {
              fail('组合需要具硬度的工具头、韧性柄与可绑扎材料'); break;
            }
            if (['iron', 'copper', 'metal'].includes(action.head) && !ready('metal_workshop')) { fail('金属工具需要完好金属工坊'); break; }
            var parts = {};
            add(parts, action.head, 400); add(parts, action.handle, 400); add(parts, action.binding, 200);
            if (!Object.keys(parts).every(function (part) { return has(state.inventory, part, parts[part]); })) { fail('组合材料不足'); break; }
            Object.keys(parts).forEach(function (part) { take(part, parts[part]); });
            var combined = { id: state.nextToolId++, type: 'composite_tool', mass: 1000, durability: 100,
              head: action.head, handle: action.handle, binding: action.binding, components: parts };
            state.tools.push(combined);
            record(event.outputs, combined.type, combined.mass, 'tool:' + combined.id);
            success('组合工具完成', 30); break;
          }
          case 'dismantle': {
            var disassembled = toolById(action.toolId);
            if (!disassembled || disassembled.mass <= 0) { fail('工具不存在或已经耗尽'); break; }
            record(event.inputs, disassembled.type, disassembled.mass, 'tool:' + disassembled.id);
            Object.keys(disassembled.components).forEach(function (part) {
              if (disassembled.components[part]) produce(part, disassembled.components[part]);
            });
            state.tools.splice(state.tools.indexOf(disassembled), 1);
            success('拆卸工具完成', 15); break;
          }
          case 'test': {
            if (action.facility !== undefined) {
              var testedFacility = typeof action.facility === 'string' ? facilityByType(action.facility) : null;
              if (!testedFacility || !ready(action.facility)) { fail('设施不存在或未完工、已损坏'); break; }
              useFacility(testedFacility);
              success('设施测试完成', 10); break;
            }
            var tested = toolById(action.toolId);
            if (!tested || tested.mass <= 0 || tested.durability <= 0) { fail('需要完好的工具'); break; }
            event.measurement = { capabilities: capability(tested), source: '模拟等级，非实测' };
            useTool(tested);
            success('工具测试完成', 10); break;
          }
          case 'strike':
          case 'cut':
          case 'crush':
          case 'grind':
          case 'shape':
          case 'dry':
          case 'cool':
          case 'heat': {
            var isHeat = action.type === 'heat';
            var table = isHeat ? { dry_clay: 'ceramic' } : processes[action.type];
            if (typeof action.material !== 'string' || !own(table, action.material) || !validAmount(action.amount) || action.amount < 5) {
              fail('材料与工序不匹配或数量少于 5 g'); break;
            }
            if (!has(state.inventory, action.material, action.amount)) { fail('加工材料不足'); break; }
            var processingTool = null;
            if (['strike', 'cut', 'crush', 'grind'].includes(action.type)) {
              processingTool = toolById(action.toolId);
              var metric = action.type === 'cut' ? 'cutting' : 'impact';
              var targetHardness = (properties[action.material] || {}).hardness || 0;
              var threshold = (action.type === 'grind' ? 6 : 4) + targetHardness;
              if (!processingTool || processingTool.mass <= 0 || processingTool.durability <= 0 || capability(processingTool)[metric] < threshold) {
                fail('工具性能不足，无法执行此工序'); break;
              }
            }
            if (action.type === 'grind' && !ready('workbench')) { fail('打磨需要完好工作台'); break; }
            var heatFuel = action.fuel === undefined ? 'charcoal' : action.fuel;
            if (isHeat && (!ready('kiln') || typeof heatFuel !== 'string' || !own(properties, heatFuel) ||
                (properties[heatFuel].fuel || 0) < 3 || !has(state.inventory, heatFuel, 200) || !has(here.atmosphere, 'oxygen', 200))) {
              fail('加热需要完好窑、200 g 燃料和 200 g 环境氧气'); break;
            }
            var failedProcess = risk();
            if (action.type === 'knap') {
              processingTool = toolById(action.toolId);
              if (!processingTool || processingTool.mass <= 0 || processingTool.durability <= 0 || capability(processingTool).impact < 7) { fail('打制需要完好且冲击能力达标的石锤，尚无工具时需先探索石核直接加工'); break; }
            }
            if (processingTool) useTool(processingTool);
            if (action.type === 'grind') useFacility(facilityByType('workbench'));
            if (isHeat) {
              take(heatFuel, 200); oxygen(200); discard('ash', 50); gas(350);
              useFacility(facilityByType('kiln'));
            }
            if (failedProcess) {
              var loss = Math.ceil(action.amount / 10);
              take(action.material, loss); discard('debris', loss);
              duration = 20; fail('模拟工序失败，部分材料变为碎屑'); break;
            }
            take(action.material, action.amount);
            var outputMass = Math.floor(action.amount * 0.8);
            produce(table[action.material], outputMass); discard('debris', action.amount - outputMass);
            success('模拟加工完成', 20); break;
          }
          case 'craft': {
            if (action.product === 'wood_tool') {
              if (!has(state.inventory, 'wood', 1000)) { fail('加工木制工具需要 1000 g 木材'); break; }
              if (action.useTool !== false) {
                var cutter = toolById(action.toolId);
                if (!cutter || cutter.mass <= 0 || cutter.durability <= 0 || capability(cutter).cutting < 6) { fail('加工木制工具需要切割能力达标的工具'); break; }
                useTool(cutter);
              }
              take('wood', 1000); discard('debris', 200);
              var woodTool = { id: state.nextToolId++, type: 'wood_tool', mass: 800, durability: 100, head: 'wood_piece', components: { wood_piece: 800 } };
              state.tools.push(woodTool); record(event.outputs, 'wood_tool', 800, 'tool:' + woodTool.id);
              success('木制工具加工完成', 30); break;
            }
            var catalog = state.products || BUILTIN_PRODUCTS;
            var recipe = typeof action.product === 'string' && Object.prototype.hasOwnProperty.call(catalog, action.product) ? catalog[action.product] : null;
            if (!recipe) { fail('该产物配方待研究'); state.pendingResearch.push({ step: state.steps, action: savedAction, reason: message }); break; }
            var missing = Object.keys(recipe.inputs).filter(function (m) { return !has(state.inventory, m, recipe.inputs[m]); });
            if (missing.length) { fail('制造' + recipe.name + '缺少原料：' + missing.join('、')); break; }
            if (recipe.facility && !ready(recipe.facility)) { fail('制造' + recipe.name + '需要完工的' + recipe.facility); break; }
            if (recipe.tool) {
              var makingTool = toolById(action.toolId);
              if (!makingTool || makingTool.mass <= 0 || makingTool.durability <= 0 || capability(makingTool)[recipe.tool.kind] < recipe.tool.min) {
                fail('制造' + recipe.name + '需要能力达标的完好工具'); break;
              }
              useTool(makingTool);
            }
            Object.keys(recipe.inputs).forEach(function (m) { take(m, recipe.inputs[m]); });
            produce(recipe.output, recipe.amount);
            if (recipe.waste) discard('debris', recipe.waste);
            success('制造' + recipe.name + '完成', recipe.time);
            break;
          }
          case 'build': {
            var buildings = {
              hearth: [{ stone: 2000 }, { stone: 1000, cord: 500 }],
              furnace: [{ stone: 3000 }, { stone: 2000, cord: 500 }],
              workbench: [{ wood: 1500 }, { wood: 1000, cord: 500 }],
              storage: [{ wood: 1000 }, { wood: 1000, cord: 500 }],
              charcoal_pit: [{ stone: 1500 }, { stone: 1000, cord: 200 }],
              kiln: [{ stone: 2000, clay: 1000 }, { stone: 1000, clay: 1000 }],
              metal_workshop: [{ wood: 1500, stone: 1000 }, { wood: 1000, cord: 500 }]
            };
            if (typeof action.facility !== 'string' || !own(buildings, action.facility)) {
              fail('该设施待研究'); state.pendingResearch.push({ step: state.steps, action: savedAction, reason: message }); break;
            }
            var facility = facilityByType(action.facility);
            if (facility && facility.stage === 2) { fail('设施已经完工'); break; }
            if (action.facility === 'metal_workshop' && !ready('furnace')) { fail('金属工坊需要完工炉'); break; }
            var stageMaterials = buildings[action.facility][facility ? 1 : 0];
            if (!Object.keys(stageMaterials).every(function (material) { return has(state.inventory, material, stageMaterials[material]); })) {
              fail('当前建造阶段材料不足'); break;
            }
            Object.keys(stageMaterials).forEach(function (material) { take(material, stageMaterials[material]); });
            if (!facility) { facility = { type: action.facility, stage: 0, mass: 0 }; here.facilities.push(facility); }
            if (facility.mass) record(event.inputs, action.facility + '_partial', facility.mass, 'facility');
            facility.mass += Object.keys(stageMaterials).reduce(function (sum, material) { return sum + stageMaterials[material]; }, 0); facility.stage += 1;
            record(event.outputs, action.facility + (facility.stage === 1 ? '_partial' : ''), facility.mass, 'facility');
            success(facility.stage === 1 ? '设施第一阶段完成' : '设施完工', 45);
            break;
          }
          case 'burn': {
            if (!['fire', 'charcoal'].includes(action.mode)) { fail('燃烧模式无效'); break; }
            var burnFacility = action.facility === undefined ? 'hearth' : action.facility;
            if (!['hearth', 'charcoal_pit'].includes(burnFacility) || (burnFacility === 'charcoal_pit' && action.mode !== 'charcoal') || !ready(burnFacility)) {
              fail('燃烧需要完好火塘，制炭也可使用制炭坑'); break;
            }
            var oxygenMass = action.mode === 'fire' ? 1000 : 300;
            if (!has(state.inventory, 'wood', 1000) || !has(here.atmosphere, 'oxygen', oxygenMass)) {
              fail('燃料或环境氧气不足'); break;
            }
            take('wood', 1000); oxygen(oxygenMass);
            if (action.mode === 'fire') { discard('ash', 200); gas(1800); }
            else { produce('charcoal', 300); discard('ash', 100); gas(900); }
            if (burnFacility === 'charcoal_pit') useFacility(facilityByType('charcoal_pit'));
            success(action.mode === 'fire' ? '燃烧完成' : '模拟制炭完成', 30);
            break;
          }
          case 'smelt': {
            if (!ready('furnace')) { fail('冶炼需要完工炉'); break; }
            var smeltMaterial = action.material === undefined ? 'ore' : action.material;
            var smeltFuel = action.fuel === undefined ? 'charcoal' : action.fuel;
            var smeltProducts = { ore: 'metal', iron_ore: 'hot_iron', crushed_iron_ore: 'hot_iron', copper_ore: 'hot_copper', crushed_copper_ore: 'hot_copper' };
            if (typeof smeltMaterial !== 'string' || !own(smeltProducts, smeltMaterial) || !['charcoal', 'coal'].includes(smeltFuel) ||
                !has(state.inventory, smeltMaterial, 1000) || !has(state.inventory, smeltFuel, 500) || !has(here.atmosphere, 'oxygen', 1000)) {
              fail('矿石、燃料或环境氧气不足'); break;
            }
            var modernSmelt = action.material !== undefined || action.fuel !== undefined;
            var smeltFailed = modernSmelt && risk();
            take(smeltFuel, 500); oxygen(1000);
            if (modernSmelt) useFacility(facilityByType('furnace'));
            if (smeltFailed) {
              take(smeltMaterial, 100); discard('slag', 100); discard('ash', 100); gas(1400);
              duration = 60; fail('模拟冶炼失败，部分矿石变为炉渣'); break;
            }
            take(smeltMaterial, 1000);
            produce(smeltProducts[smeltMaterial], 400); discard('slag', 600); discard('ash', 100); gas(1400);
            success('虚构矿石的简化冶炼完成', 60);
            break;
          }
          default:
            fail('未知行动，记为待研究');
            state.pendingResearch.push({ step: state.steps, action: savedAction, reason: message });
        }
      }
    }

    state.timeMinutes += duration;
    if (ok) {
      if (state.config.regeneration) {
        Object.keys(state.locations).forEach(function (locationId) {
          var location = state.locations[locationId];
          ['wood', 'fiber'].forEach(function (material) {
            var mass = Math.min(location.reserve[material], state.config.regeneration);
            if (mass > 0) {
              subtract(location.reserve, material, mass); add(location.resources, material, mass);
              event.regeneration.push({ location: locationId, material: material, mass: mass, from: 'reserve', to: 'resource' });
            }
          });
        });
      }
      event.status = 'success';
    }
    var nonInventory = event.outputs.some(function (o) { return o.material === 'observation'; });
    if (!finite(duration) || duration < 0 || (!ok && !nonInventory && event.action && typeof event.action === 'object' && event.action.type === 'observe')) duration = 5;
    event.time.duration = duration; event.time.end = state.timeMinutes;
    event.reason = message; event.massBalance.after = totalMass(state);
    state.ledger.currentMass = event.massBalance.after;
    state.events.push(event);
    return { ok: ok, message: message, event: event };
  }

  return Object.freeze({ VERSION: VERSION, materials: materials, properties: properties, processes: processes,
    BUILTIN_PRODUCTS: BUILTIN_PRODUCTS, create: create, perceive: perceive, act: act });
}));
