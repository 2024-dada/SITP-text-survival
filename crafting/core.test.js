'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('./core.js');

function countedMass(state) {
  let total = 0;
  const addStock = stock => Object.values(stock).forEach(value => {
    assert.ok(Number.isSafeInteger(value) && value >= 0, `无效质量 ${value}`);
    total += value;
  });
  addStock(state.inventory);
  state.tools.forEach(tool => { assert.ok(Number.isSafeInteger(tool.mass) && tool.mass >= 0); total += tool.mass; });
  Object.values(state.locations).forEach(location => {
    addStock(location.resources); addStock(location.reserve); addStock(location.ground); addStock(location.atmosphere);
    location.facilities.forEach(facility => {
      assert.ok(Number.isSafeInteger(facility.mass) && facility.mass >= 0);
      total += facility.mass;
      if (facility.storage) addStock(facility.storage);
    });
  });
  return total;
}

function attempt(state, action, expected = true) {
  const previous = countedMass(state);
  const result = core.act(state, action);
  assert.equal(result.ok, expected, `${JSON.stringify(result.event.action)}: ${result.message}`);
  assert.equal(state.events.at(-1), result.event);
  assert.equal(result.event.status, expected ? 'success' : 'failed');
  assert.equal(result.event.massBalance.before, previous);
  assert.equal(result.event.massBalance.after, previous);
  assert.equal(countedMass(state), previous);
  assert.equal(state.ledger.currentMass, previous);
  assert.equal(previous, state.ledger.initialMass);
  assert.match(result.event.ruleSource, /模拟设定/);
  for (const key of ['action', 'purpose', 'inputs', 'tools', 'time', 'status', 'outputs', 'waste', 'wear', 'reason', 'ruleSource']) {
    assert.ok(Object.hasOwn(result.event, key), `缺少事件字段 ${key}`);
  }
  return result;
}

function gather(state, material, amount, toolId) {
  return attempt(state, { type: 'gather', material, amount, toolId });
}

function prepareTool(state) {
  gather(state, 'stone', 1000);
  gather(state, 'fiber', 1000);
  attempt(state, { type: 'craft', product: 'cord' });
  attempt(state, { type: 'knap' });
  const id = state.tools[0].id;
  attempt(state, { type: 'bind', toolId: id });
  return id;
}

test('观察及石工具加工木制工具均记录时间、磨损与质量去向', () => {
  const state = core.create({ seed: 9, wear: true });
  attempt(state, { type: 'observe' });
  gather(state, 'stone', 1000);
  gather(state, 'wood', 1000);
  attempt(state, { type: 'knap' });
  const cutter = state.tools[0];
  attempt(state, { type: 'craft', product: 'wood_tool', toolId: cutter.id });
  assert.equal(state.tools[1].type, 'wood_tool');
  assert.ok(cutter.durability < 100);
  assert.ok(state.events.at(-1).waste.length > 0);
});

test('浏览器全局和 Node 导出一致，不依赖模型或浏览器 API', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('./core.js'), 'utf8'), context);
  assert.equal(context.LabCore.VERSION, core.VERSION);
  const state = context.LabCore.create({ seed: 7 });
  assert.equal(context.LabCore.act(state, { type: 'gather', material: 'wood', amount: 1 }).ok, true);
  assert.ok(context.LabCore.materials.ore.source.includes('虚构'));
});

test('相同种子及配置可复现，不同存档完全独立，可 JSON 续跑', () => {
  const options = { seed: '实验一', wear: 0.1, regeneration: 20, resourceScale: 0.75 };
  const a = core.create(options), b = core.create(options), other = core.create({ ...options, seed: '实验二' });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.locations, other.locations);
  attempt(a, { type: 'gather', material: 'wood', amount: 100 });
  assert.notDeepEqual(a, b);
  attempt(b, { type: 'gather', material: 'wood', amount: 100 });
  assert.deepEqual(a, b);
  const restored = JSON.parse(JSON.stringify(a));
  attempt(a, { type: 'move', direction: 'north' });
  attempt(restored, { type: 'move', direction: 'north' });
  assert.deepEqual(restored, a);
  assert.notEqual(restored.locations.camp, a.locations.camp);
});

test('局地感知不泄露远方、后台储备、气体、配方和研究队列', () => {
  const state = core.create({ seed: 17 });
  attempt(state, { type: '未知工艺', purpose: '试探' }, false);
  const view = core.perceive(state), text = JSON.stringify(view);
  for (const hidden of ['quarry', 'grove', 'reserve', 'atmosphere', 'oxygen', 'exhaust', 'pendingResearch', 'ruleSource', 'materials', 'config', '虚构矿石']) {
    assert.ok(!text.includes(hidden), `不应暴露 ${hidden}`);
  }
  assert.deepEqual(Object.keys(view.location).sort(), ['exits', 'facilities', 'ground', 'name', 'resources']);
  view.location.resources.wood = 0;
  view.location.exits.length = 0;
  assert.ok(state.locations.camp.resources.wood > 0);
  assert.equal(Object.keys(state.locations.camp.exits).length, 2);
  attempt(state, { type: 'move', direction: 'east' });
  assert.ok(core.perceive(state).location.resources.ore > 0);
});

test('采集、搬运、移动与资源不足均按实际库存结算', () => {
  const state = core.create();
  gather(state, 'wood', 500);
  attempt(state, { type: 'transport', direction: 'drop', material: 'wood', amount: 200 });
  assert.equal(state.inventory.wood, 300);
  assert.equal(state.locations.camp.ground.wood, 200);
  attempt(state, { type: 'move', direction: 'north' });
  assert.equal(state.inventory.wood, 300);
  attempt(state, { type: 'transport', direction: 'take', material: 'wood', amount: 200 }, false);
  attempt(state, { type: 'move', direction: 'south' });
  attempt(state, { type: 'transport', direction: 'take', material: 'wood', amount: 200 });
  assert.equal(state.inventory.wood, 500);
  attempt(state, { type: 'move', direction: 'south' }, false);
  attempt(state, { type: 'gather', material: 'wood', amount: 999999999 }, false);
  for (const amount of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
    attempt(state, { type: 'gather', material: 'wood', amount }, false);
  }
});

test('未知行动和未知配方登记待研究，不凭空生成材料', () => {
  const state = core.create();
  const inventory = JSON.stringify(state.inventory);
  const result = attempt(state, { type: '造飞机', purpose: '尝试' }, false);
  assert.equal(result.event.purpose, '尝试');
  attempt(state, { type: 'craft', product: '飞行器' }, false);
  attempt(state, { type: 'build', facility: '太空站' }, false);
  assert.equal(state.pendingResearch.length, 3);
  assert.equal(JSON.stringify(state.inventory), inventory);
  for (const action of [null, 'move', {}, { type: '__proto__' }, { type: 'constructor' }]) attempt(state, action, false);
  const circular = {}; circular.self = circular;
  attempt(state, circular, false);
  attempt(state, { type: 'gather', material: '__proto__', amount: 1 }, false);
  attempt(state, { type: 'move', direction: { toString: null } }, false);
  attempt(state, { type: 'transport', direction: 'drop', material: { toString: null }, amount: 1 }, false);
  assert.equal({}.polluted, undefined);
});

test('分阶段制造、采矿、修理、制炭、燃烧和冶炼全链路质量守恒', () => {
  const state = core.create({ seed: 23, wear: 0.1 });
  const initialMass = countedMass(state);
  const id = prepareTool(state);
  assert.equal(state.tools[0].mass, 1000);
  gather(state, 'stone', 8200);
  gather(state, 'fiber', 2000);
  gather(state, 'wood', 3000);
  attempt(state, { type: 'craft', product: 'cord' });
  attempt(state, { type: 'craft', product: 'cord' });
  attempt(state, { type: 'build', facility: 'hearth' });
  assert.deepEqual(state.locations.camp.facilities[0], { type: 'hearth', stage: 1, mass: 2000 });
  attempt(state, { type: 'burn', mode: 'fire' }, false);
  attempt(state, { type: 'build', facility: 'hearth' });
  assert.equal(state.locations.camp.facilities[0].mass, 3500);
  attempt(state, { type: 'build', facility: 'furnace' });
  attempt(state, { type: 'smelt' }, false);
  attempt(state, { type: 'build', facility: 'furnace' });
  assert.equal(state.locations.camp.facilities[1].mass, 5500);
  attempt(state, { type: 'build', facility: 'furnace' }, false);
  const fire = attempt(state, { type: 'burn', mode: 'fire' });
  assert.equal(fire.event.purpose, '未提供');
  assert.deepEqual(fire.event.waste.map(item => [item.material, item.mass]), [['ash', 200], ['exhaust', 1800]]);
  attempt(state, { type: 'burn', mode: 'charcoal' });
  attempt(state, { type: 'burn', mode: 'charcoal' });
  assert.equal(state.inventory.charcoal, 600);
  attempt(state, { type: 'move', direction: 'east' });
  attempt(state, { type: 'gather', material: 'ore', amount: 1000 }, false);
  const mined = gather(state, 'ore', 1000, id);
  assert.equal(mined.event.wear[0].mass, 100);
  assert.equal(state.tools[0].mass, 900);
  assert.equal(state.locations.quarry.ground.wear_debris, 100);
  attempt(state, { type: 'move', direction: 'west' });
  const repair = attempt(state, { type: 'repair', toolId: id });
  assert.equal(repair.event.tools[0].durabilityBefore, 90);
  assert.equal(state.tools[0].durability, 100);
  assert.equal(state.tools[0].mass, 1200);
  const smelt = attempt(state, { type: 'smelt' });
  assert.equal(state.inventory.metal, 400);
  assert.deepEqual(smelt.event.waste.map(item => [item.material, item.mass]), [['slag', 600], ['ash', 100], ['exhaust', 1400]]);
  assert.equal(state.locations.camp.atmosphere.oxygen, 10000000 - 1000 - 300 - 300 - 1000);
  assert.equal(state.locations.camp.atmosphere.exhaust, 1800 + 900 + 900 + 1400);
  assert.equal(countedMass(state), initialMass);
});

test('有限再生只在成功行动时转移储备，储备耗尽后停止', () => {
  const state = core.create({ resourceScale: 0.01, regeneration: 1000000 });
  const before = countedMass(state);
  const wood = state.locations.camp.resources.wood;
  const reserve = state.locations.camp.reserve.wood;
  attempt(state, { type: 'move', direction: 'not-a-direction' }, false);
  assert.equal(state.locations.camp.reserve.wood, reserve);
  const moved = attempt(state, { type: 'move', direction: 'north' });
  assert.ok(moved.event.regeneration.length > 0);
  assert.equal(state.locations.camp.resources.wood, wood + reserve);
  assert.equal(state.locations.camp.reserve.wood, 0);
  assert.equal(attempt(state, { type: 'move', direction: 'south' }).event.regeneration.length, 0);
  assert.equal(countedMass(state), before);
});

test('默认食水体力无限但资源有限，行动上限与零损耗生效', () => {
  const state = core.create({ seed: 2, maxSteps: 3, wear: false, resourceScale: 0 });
  assert.deepEqual(state.body, { energy: 'unlimited', food: 'unlimited', water: 'unlimited' });
  attempt(state, { type: 'gather', material: 'wood', amount: 1 }, false);
  attempt(state, { type: 'move', direction: 'north' });
  attempt(state, { type: 'move', direction: 'south' });
  const before = state.timeMinutes;
  attempt(state, { type: 'move', direction: 'north' }, false);
  assert.equal(state.steps, 3);
  assert.equal(state.timeMinutes, before);
  assert.equal(state.position, 'camp');
  const noWear = core.create({ wear: 0 });
  const id = prepareTool(noWear);
  attempt(noWear, { type: 'move', direction: 'east' });
  const result = gather(noWear, 'ore', 1, id);
  assert.deepEqual(result.event.wear, []);
  assert.equal(noWear.tools[0].mass, 1000);
  assert.equal(noWear.tools[0].durability, 100);
});

function succeedEventually(state, action) {
  for (let i = 0; i < 20; i++) {
    const next = (Math.imul(state.rngState, 1664525) + 1013904223) >>> 0;
    const succeeds = next % 100 >= 20;
    const result = attempt(state, action, succeeds);
    assert.equal(result.event.random.roll, next % 100);
    if (succeeds) return result;
  }
  assert.fail('模拟工序连续失败次数超限');
}

function build(state, facility) {
  attempt(state, { type: 'build', facility });
  attempt(state, { type: 'build', facility });
}

test('配置边界和失效工具不能绕过约束', () => {
  for (const config of [{ maxSteps: 0 }, { wear: -1 }, { wear: 1.1 }, { regeneration: -1 },
    { regeneration: 0.5 }, { resourceScale: -1 }, { resourceScale: Infinity }, { seed: {} }]) {
    assert.throws(() => core.create(config));
  }
  const state = core.create({ wear: 1 });
  const id = prepareTool(state);
  attempt(state, { type: 'move', direction: 'east' });
  gather(state, 'ore', 1, id);
  assert.equal(state.tools[0].mass, 0);
  assert.equal(state.tools[0].durability, 0);
  attempt(state, { type: 'gather', material: 'ore', amount: 1, toolId: id }, false);
  attempt(state, { type: 'repair', toolId: id }, false);
});

test('新旧存档隔离，材料清单涵盖自然资源及加工产物', () => {
  const s = core.create({ seed: 5 });
  assert.equal(core.VERSION, 'lab-core-2.0.0');
  for (const key of ['wood', 'branch', 'bark', 'fiber', 'vine', 'bone', 'shell', 'clay', 'sand', 'water', 'stone', 'flint', 'hard_stone', 'soft_stone', 'iron_ore', 'copper_ore', 'coal', 'charcoal', 'ceramic', 'iron', 'copper']) {
    assert.ok(core.materials[key], key);
    assert.match(core.materials[key].source, /模拟|虚构/);
  }
  for (const material of ['branch', 'bark', 'vine', 'bone', 'shell', 'clay', 'sand', 'water', 'flint', 'hard_stone', 'soft_stone']) {
    attempt(s, { type: 'pickup', material, amount: 10 });
  }
  const old = JSON.parse(JSON.stringify(s));
  old.version = 'lab-core-1.0.0';
  const before = JSON.stringify(old);
  assert.throws(() => core.act(old, { type: 'observe' }), /版本不匹配/);
  assert.throws(() => core.perceive(old), /版本不匹配/);
  assert.equal(JSON.stringify(old), before);
});

test('拾取与挖掘按埋藏及工具性能限制，虚构矿石和燃料不凭空产生', () => {
  const s = core.create({ wear: 0 });
  const id = prepareTool(s);
  attempt(s, { type: 'dig', material: 'clay', amount: 100, toolId: id });
  attempt(s, { type: 'move', direction: 'east' });
  for (const material of ['iron_ore', 'copper_ore', 'coal']) {
    attempt(s, { type: 'pickup', material, amount: 100 }, false);
    attempt(s, { type: 'gather', material, amount: 100 }, false);
    attempt(s, { type: 'dig', material, amount: 100, toolId: id });
    assert.equal(s.inventory[material], 100);
  }
});

test('材料和结构决定工具性能，组合、试验、磨损、修理和拆卸守恒', () => {
  const s = core.create({ wear: 0.1 });
  for (const [material, amount] of [['flint', 1200], ['hard_stone', 800], ['wood', 1600], ['vine', 500], ['fiber', 1000]]) gather(s, material, amount);
  attempt(s, { type: 'craft', product: 'cord' });
  attempt(s, { type: 'assemble', head: 'flint', handle: 'wood', binding: 'vine' });
  attempt(s, { type: 'assemble', head: 'hard_stone', handle: 'wood', binding: 'vine' });
  const a = s.tools[0], b = s.tools[1];
  const view = core.perceive(s);
  assert.ok(view.tools[0].capabilities.cutting > view.tools[1].capabilities.cutting);
  assert.ok(view.tools[0].capabilities.impact < view.tools[1].capabilities.impact);
  const tested = attempt(s, { type: 'test', toolId: a.id });
  assert.equal(tested.event.measurement.capabilities.cutting, 16);
  assert.equal(a.mass, 900);
  assert.equal(Object.values(a.components).reduce((x, y) => x + y, 0), a.mass);
  attempt(s, { type: 'repair', toolId: a.id });
  assert.equal(a.mass, 1200);
  assert.equal(a.durability, 100);
  const returned = { ...a.components };
  const before = { ...s.inventory };
  attempt(s, { type: 'dismantle', toolId: a.id });
  for (const key of Object.keys(returned)) assert.equal(s.inventory[key], (before[key] || 0) + returned[key]);
  assert.equal(s.tools.length, 1);
  assert.equal(s.tools[0].id, b.id);
});

test('组合重复材料时合并校验，不可超用库存或绕过材料属性', () => {
  const s = core.create();
  gather(s, 'wood', 400);
  gather(s, 'vine', 200);
  const action = { type: 'assemble', head: 'wood', handle: 'wood', binding: 'vine' };
  attempt(s, action, false);
  assert.equal(s.inventory.wood, 400);
  gather(s, 'wood', 400);
  attempt(s, action);
  assert.equal(s.tools[0].components.wood, 800);
  attempt(s, { type: 'assemble', head: '__proto__', handle: 'wood', binding: 'vine' }, false);
  attempt(s, { type: 'assemble', head: 'water', handle: 'wood', binding: 'vine' }, false);
  attempt(s, { type: 'assemble', head: { toString: null }, handle: 'wood', binding: 'vine' }, false);
  attempt(s, { type: 'assemble', head: 'stone', handle: { toString: null }, binding: 'vine' }, false);
  attempt(s, { type: 'assemble', head: 'stone', handle: 'wood', binding: { toString: null } }, false);
});

test('随机失败与副产物可由种子复现，失败耗时并记录质量', () => {
  const a = core.create({ seed: 109, wear: 0 }), b = core.create({ seed: 109, wear: 0 });
  gather(a, 'clay', 3000); gather(b, 'clay', 3000);
  let successes = 0, failures = 0;
  for (let i = 0; i < 20; i++) {
    const next = (Math.imul(a.rngState, 1664525) + 1013904223) >>> 0;
    const expected = next % 100 >= 20;
    const action = { type: 'shape', material: 'clay', amount: 100 };
    const ra = attempt(a, action, expected), rb = attempt(b, action, expected);
    assert.deepEqual(ra.event, rb.event);
    assert.equal(ra.event.time.duration, 20);
    assert.equal(ra.event.random.roll, next % 100);
    if (expected) { successes++; assert.equal(ra.event.outputs[0].mass, 80); }
    else { failures++; assert.equal(ra.event.inputs[0].mass, 10); }
    assert.equal(ra.event.waste[0].material, 'debris');
  }
  assert.ok(successes > 0 && failures > 0);
  assert.deepEqual(a, b);
  const saved = JSON.parse(JSON.stringify(a));
  succeedEventually(a, { type: 'shape', material: 'clay', amount: 100 });
  succeedEventually(saved, { type: 'shape', material: 'clay', amount: 100 });
  assert.deepEqual(saved, a);
  const rng = a.rngState, time = a.timeMinutes;
  attempt(a, { type: 'shape', material: 'water', amount: 100 }, false);
  assert.equal(a.rngState, rng);
  assert.equal(a.timeMinutes, time);
});

test('敲击、切割、破碎和打磨通过材料、工具及工作台约束', () => {
  const s = core.create({ seed: 3, wear: 0, resourceScale: 2 });
  for (const [material, amount] of [['stone', 6000], ['fiber', 1000], ['wood', 5000], ['flint', 1000], ['shell', 1000]]) gather(s, material, amount);
  attempt(s, { type: 'knap' });
  attempt(s, { type: 'craft', product: 'cord' });
  const tool = s.tools[0].id;
  attempt(s, { type: 'bind', toolId: tool });
  const grind = { type: 'grind', material: 'stone', amount: 500, toolId: tool };
  attempt(s, grind, false);
  build(s, 'workbench');
  for (const action of [
    { type: 'strike', material: 'flint', amount: 500, toolId: tool },
    { type: 'cut', material: 'wood', amount: 500, toolId: tool },
    { type: 'crush', material: 'shell', amount: 500, toolId: tool }, grind
  ]) succeedEventually(s, action);
  assert.ok(s.inventory.stone_piece > 0);
  assert.ok(s.inventory.wood_piece > 0);
  assert.ok(s.inventory.powder > 0);
  attempt(s, { type: 'cut', material: 'water', amount: 100, toolId: tool }, false);
  attempt(s, { type: 'cut', material: 'wood', amount: 100, toolId: 999 }, false);
});

test('储存、制炭设施及设施损坏维修均参与质量账', () => {
  const s = core.create({ seed: 1, wear: 0.1, resourceScale: 2 });
  for (const [material, amount] of [['wood', 6000], ['stone', 5000], ['fiber', 2000]]) gather(s, material, amount);
  attempt(s, { type: 'craft', product: 'cord' });
  attempt(s, { type: 'craft', product: 'cord' });
  build(s, 'storage');
  build(s, 'charcoal_pit');
  attempt(s, { type: 'transport', direction: 'store', material: 'wood', amount: 500 });
  assert.equal(s.locations.camp.facilities[0].storage.wood, 500);
  assert.equal(core.perceive(s).location.facilities[0].storage.wood, 500);
  attempt(s, { type: 'transport', direction: 'retrieve', material: 'wood', amount: 300 });
  attempt(s, { type: 'burn', mode: 'charcoal', facility: 'charcoal_pit' });
  const pit = s.locations.camp.facilities[1];
  assert.equal(pit.durability, 90);
  assert.equal(s.inventory.charcoal, 300);
  attempt(s, { type: 'test', facility: 'storage' });
  assert.equal(s.locations.camp.facilities[0].durability, 90);
  attempt(s, { type: 'repair', facility: 'storage' });
  assert.equal(s.locations.camp.facilities[0].durability, 100);
  attempt(s, { type: 'repair', facility: 'charcoal_pit' });
  assert.equal(pit.durability, 100);
});

test('湿坯、干坯、窑与陶工具串联，虚构铁铜可冶炼冷却并组合', () => {
  const s = core.create({ seed: 12, wear: 0, resourceScale: 3 });
  const id = prepareTool(s);
  for (const [material, amount] of [['stone', 16000], ['fiber', 3000], ['wood', 6000], ['clay', 6000], ['vine', 1000]]) gather(s, material, amount);
  for (let i = 0; i < 3; i++) attempt(s, { type: 'craft', product: 'cord' });
  build(s, 'furnace');
  build(s, 'kiln');
  build(s, 'metal_workshop');
  attempt(s, { type: 'move', direction: 'east' });
  for (const material of ['iron_ore', 'copper_ore', 'coal']) gather(s, material, 7000, id);
  attempt(s, { type: 'move', direction: 'west' });
  succeedEventually(s, { type: 'shape', material: 'clay', amount: 2000 });
  succeedEventually(s, { type: 'dry', material: 'shaped_clay', amount: 1000 });
  succeedEventually(s, { type: 'heat', material: 'dry_clay', amount: 500, fuel: 'coal' });
  assert.equal(s.inventory.ceramic, 400);
  attempt(s, { type: 'assemble', head: 'ceramic', handle: 'wood', binding: 'vine' });
  for (const material of ['iron_ore', 'copper_ore']) {
    succeedEventually(s, { type: 'smelt', material, fuel: 'coal' });
    succeedEventually(s, { type: 'smelt', material, fuel: 'coal' });
    const hot = material === 'iron_ore' ? 'hot_iron' : 'hot_copper';
    const cooled = material === 'iron_ore' ? 'iron' : 'copper';
    succeedEventually(s, { type: 'cool', material: hot, amount: 600 });
    assert.equal(s.inventory[cooled], 480);
    attempt(s, { type: 'assemble', head: cooled, handle: 'wood', binding: 'vine' });
  }
  assert.equal(s.tools.length, 4);
  assert.ok(core.perceive(s).tools[2].capabilities.impact > core.perceive(s).tools[1].capabilities.impact);
});

test('设施损坏后不可使用，维修恢复，库存仍可取回', () => {
  const s = core.create({ wear: 1, resourceScale: 2 });
  for (const [material, amount] of [['wood', 3000], ['stone', 500], ['fiber', 1000]]) gather(s, material, amount);
  attempt(s, { type: 'craft', product: 'cord' });
  build(s, 'storage');
  attempt(s, { type: 'transport', direction: 'store', material: 'wood', amount: 100 });
  attempt(s, { type: 'test', facility: 'storage' });
  const facility = s.locations.camp.facilities[0];
  assert.equal(facility.mass, 0);
  assert.equal(facility.durability, 0);
  attempt(s, { type: 'transport', direction: 'retrieve', material: 'wood', amount: 100 }, false);
  attempt(s, { type: 'repair', facility: 'storage' });
  assert.equal(facility.durability, 30);
  attempt(s, { type: 'transport', direction: 'retrieve', material: 'wood', amount: 100 });
});

test('绑扎材料影响工具性能并支持非石制工具', () => {
  const s = core.create({ wear: 0 });
  for (const [material, amount] of [['stone', 1000], ['wood', 1000], ['vine', 200]]) gather(s, material, amount);
  attempt(s, { type: 'knap' });
  attempt(s, { type: 'craft', product: 'wood_tool', toolId: s.tools[0].id });
  const tool = s.tools[1];
  const before = core.perceive(s).tools[1].capabilities.impact;
  gather(s, 'hard_stone', 100);
  attempt(s, { type: 'strike', material: 'hard_stone', amount: 100, toolId: tool.id }, false);
  attempt(s, { type: 'bind', toolId: tool.id, material: 'vine' });
  assert.ok(core.perceive(s).tools[1].capabilities.impact > before);
  attempt(s, { type: 'bind', toolId: tool.id, material: 'vine' }, false);
  attempt(s, { type: 'dismantle', toolId: tool.id });
});

test('内置产物目录：12 种产物均为模拟设定且质量守恒', () => {
  const P = core.BUILTIN_PRODUCTS;
  assert.equal(Object.keys(P).length, 12);
  for (const [id, r] of Object.entries(P)) {
    const sum = Object.values(r.inputs).reduce((a, b) => a + b, 0);
    assert.equal(sum, r.amount + r.waste, id + ' 质量不守恒');
    assert.ok(r.name && r.time >= 1, id + ' 缺少名称/耗时');
    assert.ok(core.materials[r.output], id + ' 产物材料未登记');
  }
  for (const id of ['fish_trap', 'basket', 'net', 'mat', 'rope_ladder', 'wooden_bowl', 'clay_pot']) assert.ok(P[id], '缺少产物 ' + id);
  assert.match(P.fish_trap.note, /不代表本岛/);
});

test('编织鱼笼：采集原料后造出产物，质量账守恒', () => {
  const s = core.create({ wear: 0 });
  gather(s, 'vine', 1600); gather(s, 'fiber', 400 + 1000); gather(s, 'branch', 600);
  // 先把 400 纤维用于绳索（鱼笼需要 cord 400）
  attempt(s, { type: 'craft', product: 'cord' });
  const r = attempt(s, { type: 'craft', product: 'fish_trap' });
  assert.equal(s.inventory.fish_trap, 2200);
  assert.ok(r.event.outputs.some(o => o.material === 'fish_trap' && o.mass === 2200));
  assert.ok(core.perceive(s).inventory.fish_trap === 2200);
});

test('工具与设施门槛：木碗需切割工具，陶罐需完工窑', () => {
  const s = core.create({ wear: 0 });
  gather(s, 'wood', 1000);
  attempt(s, { type: 'craft', product: 'wooden_bowl' }, false); // 无工具失败
  gather(s, 'stone', 1000); gather(s, 'fiber', 1000);
  attempt(s, { type: 'craft', product: 'cord' });
  attempt(s, { type: 'knap' });
  const toolId = s.tools[0].id;
  gather(s, 'wood', 1000);
  attempt(s, { type: 'craft', product: 'wooden_bowl', toolId }); // 有工具成功
  assert.equal(s.inventory.wooden_bowl, 700);
  gather(s, 'clay', 1200);
  attempt(s, { type: 'shape', material: 'clay', amount: 1200 });
  attempt(s, { type: 'dry', material: 'shaped_clay', amount: 960 });
  attempt(s, { type: 'craft', product: 'clay_pot' }, false); // 无窑失败
});

test('自定义产物：增补、覆盖内置、感知可见、产物入背包质量守恒', () => {
  const s = core.create({ wear: 0, products: {
    fish_basket: { name: '试验鱼篓', inputs: { fiber: 900, vine: 300 }, amount: 1000, waste: 200, time: 20 },
    cord: { name: '加强绳', inputs: { fiber: 1000 }, amount: 750, waste: 250, time: 25 }
  } });
  const p = core.perceive(s).knownProducts;
  assert.ok(p.find(x => x.id === 'fish_basket' && x.name === '试验鱼篓'));
  assert.ok(p.find(x => x.id === 'cord' && x.name === '加强绳'));
  assert.equal(s.products.cord.amount, 750);
  gather(s, 'fiber', 900); gather(s, 'vine', 300);
  attempt(s, { type: 'craft', product: 'fish_basket' });
  assert.equal(s.inventory.fish_basket, 1000);
});

test('自定义产物校验：编号、配方、质量守恒、工具要求非法时拒绝', () => {
  assert.throws(() => core.create({ products: { 'Bad-ID': { name: 'x', inputs: { fiber: 100 } } } }), /编号/);
  assert.throws(() => core.create({ products: { good: { name: 'x', inputs: {} } } }), /配方/);
  assert.throws(() => core.create({ products: { good: { name: 'x', inputs: { fiber: 100 }, amount: 90, waste: 5 } } }), /守恒/);
  assert.throws(() => core.create({ products: { good: { name: 'x', inputs: { fiber: 100 }, amount: 80, waste: 20, tool: { kind: 'heat', min: 1 } } } }), /工具/);
  assert.ok(core.create({ products: { good: { name: 'x', inputs: { fiber: 100 }, amount: 80, waste: 20 } } }));
});

test('旧存档无 products 字段时，perceive 与 craft 回退到内置产物而不报错', () => {
  const s = core.create({ seed: 7, wear: 0 });
  delete s.products; // 模拟加入产物系统之前的世界
  assert.doesNotThrow(() => core.perceive(s), 'perceive 应在无 products 字段时回退到内置产物');
  const p = core.perceive(s);
  assert.ok(p.knownProducts.some(x => x.id === 'cord'), '应回退到内置 cord 配方');
  s.inventory.fiber = 1000;
  s.ledger.currentMass = Object.values(s.inventory).reduce((a, b) => a + b, 0);
  assert.equal(core.act(s, { type: 'craft', product: 'cord' }).ok, true, 'craft 应回退到内置产物正常结算');
});

test('新局背篓先制造再携带，采集计时有对照，其他动作不加速', () => {
  const pack={name:'试验背篓',inputs:{fiber:100},amount:80,waste:20,time:10,gatherMinutesSaved:3};
  const w=core.create({seed:1,products:{trial_pack:pack},materialQuantities:{fiber:1000},materialDistribution:{camp:{fiber:1}}});
  const gather={type:'gather',material:'fiber',amount:100};
  assert.equal(core.act(w,gather).event.time.duration,20);
  assert.ok(core.act(w,{type:'craft',product:'trial_pack'}).ok);
  const e=core.act(w,gather).event;
  assert.equal(e.time.duration,17);
  assert.equal(e.productEffect.id,'trial_pack');
  assert.equal(e.massBalance.before,e.massBalance.after);
  assert.equal(core.act(w,{...gather,type:'pickup'}).event.time.duration,20);
  assert.throws(()=>core.create({seed:1,products:{trial_pack:{...pack,gatherMinutesSaved:20}}}));
});

test('随机失败掷骰由种子决定：不同种子序列不同，首掷不再固定成功', () => {
  const firstRoll = seed => {
    const s = core.create({ seed });
    return (Math.imul(s.rngState, 1664525) + 1013904223) >>> 0;
  };
  assert.ok(new Set([1, 2, 3, 99999].map(firstRoll)).size > 1, '不同种子应得到不同的随机序列');
  let below = 0, above = 0;
  for (let seed = 1; seed <= 200; seed++) (firstRoll(seed) % 100 < 20 ? below++ : above++);
  assert.ok(below > 0 && above > 0, '不同种子的首掷应既有失败也有成功（不再固定成功）');
});

test('原型链属性名不能当作产物配方，也不会抛出 TypeError', () => {
  const s = core.create({ seed: 1 });
  for (const product of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(core.act(s, { type: 'craft', product }).ok, false, product);
  }
  const bad = output => ({ test_pack: { name: '测试产物', inputs: { fiber: 100 }, output, amount: 80, waste: 20, time: 10 } });
  assert.throws(() => core.create({ seed: 1, products: bad('__proto__') }));
  assert.throws(() => core.create({ seed: 1, products: bad('constructor') }));
});

const verify = require('./verification.js');
test('自由搭建防潮：三组范围、湿垫反向供水、无接触及零供水', () => {
  const p=verify.moisture(), set=(key,values)=>{p.inputs.find(x=>x.id===key).values=values;};
  assert.deepEqual(verify.evaluate(p).map(x=>x.result),[[20,20],[5.15,13.25],[2.9,6.7]]);
  set('release',[0,20,0]);
  assert.equal(verify.evaluate(p)[1].comparison,'弱于对照');
  set('release',[0,0,0]);
  set('edge',[100,0,0]);
  set('contact',[0,0,0]);
  assert.deepEqual(verify.evaluate(p)[1].result,[0,0]);
  set('flux',[0]);
  assert.deepEqual(verify.evaluate(p).map(x=>x.result),[[0,0],[0,0],[0,0]]);
});
test('防潮假设下的水量守恒上界与材料名称无关', () => {
  const p=verify.moisture();
  p.groups[1]='任意未登记的结构';
  for (let i=0;i<=100;i++) {
    p.inputs.find(x=>x.id==='edge').values[1]=i;
    p.inputs.find(x=>x.id==='contact').values[1]=100-i;
    const [low,high]=verify.evaluate(p)[1].result;
    assert.ok(low>=0 && low<=high && high<=20);
  }
});
function pressurePlan() {
  return {metric:'平均压强',unit:'Pa',better:'lower',method:'同样的箱子随手垫木片',limits:'仅静态平均压强',groups:['裸放','铺木片'],
    inputs:[{id:'load',label:'力',unit:'N',values:[10],source:'教学假设'},{id:'area',label:'接触面积',unit:'cm²',values:[10,'20~40'],source:'教学假设'}],
    steps:[['pressure','平均压强','div','load','area']]};
}
test('独立物理关系：任意结构的受力和面积按 SI 换算，不需要原料配方',()=>{
  const p=pressurePlan();
  assert.deepEqual(verify.evaluate(p).map(x=>x.result),[[10000,10000],[2500,5000]]);
  p.inputs[1].values[1]='5~20';
  assert.match(verify.evaluate(p)[1].comparison,/重叠/);
});
test('验证计算拒绝不相容单位、循环引用、非法操作和没有依据的缺值',()=>{
  for(const bad of [null,'','0~2','9~2',-1,'1e500']) {
    const p=pressurePlan();
    p.inputs[1].values[1]=bad;
    assert.throws(()=>verify.evaluate(p));
  }
  for(const op of ['add','eval','constructor','__proto__']) {
    const p=pressurePlan();
    p.steps[0][2]=op;
    assert.throws(()=>verify.evaluate(p));
  }
  const p=pressurePlan();
  p.unit='kg';
  assert.throws(()=>verify.check(p),/单位/);
  p.steps[0][4]='pressure';
  assert.throws(()=>verify.check(p),/未定义/);
  const m=verify.moisture();
  m.inputs[3].values[1]=101;
  assert.throws(()=>verify.evaluate(m),/百分比/);
});
