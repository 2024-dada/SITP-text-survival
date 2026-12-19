'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const catalog = require('./materials.js');
const core = require('./core.js');

test('清单覆盖要求的自然材料、虚构资源和加工材料', () => {
  const expected = {
    natural: ['stone', 'sharp_fracture_stone', 'impact_resistant_stone', 'grindstone', 'wood', 'branch', 'bark', 'fiber', 'vine', 'bone', 'shell', 'clay', 'sand', 'water'],
    fictional: ['ore', 'iron_ore', 'copper_ore', 'other_mineral', 'fictional_fuel'],
    processed: ['stone_flake', 'plank', 'charcoal', 'cord', 'ceramic', 'metal', 'worked_metal']
  };
  for (const [category, ids] of Object.entries(expected)) {
    for (const id of ids) assert.equal(catalog.getMaterial(id)?.category, category, id);
  }
  assert.equal(new Set(catalog.materials.map(item => item.id)).size, catalog.materials.length);
});

test('32 个目录条目标明核心粗分类映射，不等于真实物性或专属工具已实现', () => {
  const all = catalog.listMaterials({ status: 'implemented' });
  assert.equal(all.length, 31);
  for (const item of all) { assert.ok(item.coreKey); assert.ok(Object.hasOwn(core.materials, item.coreKey) || Object.hasOwn(core.properties, item.coreKey), item.id); }
  for (const id of ['iron_ore', 'copper_ore', 'water', 'branch', 'ceramic', 'grindstone', 'stone_flake', 'worked_metal']) {
    assert.equal(catalog.getMaterial(id).statusLabel, '核心粗分类可用', id);
  }
  assert.equal(catalog.getMaterial('grindstone').coreKey, 'grindstone');
  assert.equal(catalog.getMaterial('worked_metal').coreKey, 'metal');
  assert.equal(catalog.listMaterials({ status: 'planned' }).length, 1);
  assert.equal(catalog.getMaterial('other_mineral').coreKey, null);
  assert.equal(core.create().body.water, 'unlimited');
  assert.equal(core.act(core.create(), { type: 'gather', material: 'water', amount: 1 }).ok, true);
});

test('每个属性都是未确认的占位值，有完整元数据并且不混淆库存单位', () => {
  for (const item of catalog.materials) {
    assert.ok(item.description, item.id);
    assert.equal(item.simulate, true, item.id);
    assert.equal(item.reviewStatus, '待审', item.id);
    assert.ok(item.simulationTags.includes('模拟分类'), item.id);
    assert.ok(Object.keys(item.properties).length, item.id);
    for (const [name, property] of Object.entries(item.properties)) {
      const label = `${item.id}.${name}`;
      assert.equal(property.value, null, label);
      assert.equal(property.unit, null, label);
      assert.equal(property.unitStatus, '单位未知', label);
      assert.equal(property.source, '来源待查', label);
      assert.equal(property.conditions, '适用条件待查', label);
      assert.equal(property.confidence, '可信度待查', label);
      assert.equal(property.simulate, true, label);
      assert.equal(property.reviewStatus, '待审', label);
    }
  }
});

test('32 种材料的模拟分级具有一致的定义和完整的待审元数据', () => {
  assert.equal(catalog.materials.length, 32);
  const names = Object.keys(catalog.simulationPropertyDefinitions);
  assert.deepEqual(names, ['density', 'hardness', 'toughness', 'brittleness', 'sharpFracture',
    'wearResistance', 'waterContent', 'flammability', 'heatResistance', 'thermalConductivity',
    'plasticity', 'workDifficulty', 'purity', 'strength', 'flexibility', 'impactResistance']);
  for (const item of catalog.materials) {
    assert.deepEqual(Object.keys(item.simulationProperties), names, item.id);
    for (const name of names) {
      const property = catalog.getSimulationProperty(item.id, name);
      const label = `${item.id}.${name}`;
      assert.equal(property, item.simulationProperties[name], label);
      assert.ok(property.value === null || (Number.isInteger(property.value) && property.value >= 0 && property.value <= 5), label);
      assert.equal(property.unit, '模拟分级（0—5）', label);
      assert.equal(property.source, '模拟设定', label);
      assert.match(property.conditions, /仅适用于.*不可外推到现实/, label);
      assert.equal(property.confidence, '未经验证，仅供模拟', label);
      assert.equal(property.reviewStatus, '待审', label);
      assert.equal(property.simulate, true, label);
      assert.equal(item.properties[name].value, null, label);
    }
  }
  for (const id of ['ore', 'iron_ore', 'copper_ore', 'other_mineral', 'fictional_fuel', 'metal', 'worked_metal']) {
    assert.ok(catalog.getMaterial(id).simulationTags.includes('非本岛实测'), id);
  }
  assert.equal(catalog.getSimulationProperty('water', 'hardness').value, null);
  assert.equal(catalog.getSimulationProperty('other_mineral', 'density').value, null);
  assert.equal(catalog.getSimulationProperty('oxygen', 'flammability').value, 0);
  assert.match(catalog.simulationPropertyDefinitions.flammability, /不代表助燃能力/);
});

test('模拟分级可按同一指标比较，未知或不适用不可比较', () => {
  const compare = catalog.compareSimulationProperty;
  assert.equal(compare('sharp_fracture_stone', 'impact_resistant_stone', 'sharpFracture'), 1);
  assert.equal(compare('sharp_fracture_stone', 'impact_resistant_stone', 'impactResistance'), -1);
  assert.equal(compare('cord', 'fiber', 'flexibility'), 0);
  assert.equal(compare('ceramic', 'wood', 'heatResistance'), 1);
  assert.equal(compare('wood', 'ceramic', 'flammability'), 1);
  assert.equal(compare('clay', 'stone', 'plasticity'), 1);
  assert.equal(compare('worked_metal', 'ore', 'purity'), 1);
  assert.equal(compare('water', 'stone', 'hardness'), null);
  assert.equal(compare('other_mineral', 'stone', 'density'), null);
  assert.equal(compare('absent', 'stone', 'density'), null);
  assert.equal(compare('stone', 'wood', '__proto__'), null);
  assert.equal(catalog.getSimulationProperty('absent', 'density'), null);
  assert.equal(catalog.getSimulationProperty('stone', 'missing'), null);
  assert.equal(catalog.getSimulationProperty('stone', '__proto__'), null);
  assert.notEqual(catalog.getSimulationProperty('stone', 'hardness'), catalog.getSimulationProperty('grindstone', 'hardness'));
});

test('来源可机器读取，适用范围与未支持的结论均明确', () => {
  assert.equal(catalog.references.length, 3);
  assert.equal(new Set(catalog.references.map(ref => ref.id)).size, catalog.references.length);
  for (const ref of catalog.references) {
    assert.equal(catalog.getReference(ref.id), ref);
    for (const field of ['title', 'author', 'publisher', 'url', 'location', 'scope', 'limits', 'status']) {
      assert.ok(ref[field], `${ref.id}.${field}`);
    }
    assert.match(ref.url, /^https:\/\//);
    assert.equal(ref.status, '待审');
  }
  assert.match(catalog.getReference('juleff-1996').location, /摘要/);
  assert.equal(catalog.getReference('juleff-1996').doi, '10.1038/379060a0');
  assert.match(catalog.getReference('juleff-1996').limits, /不证明/);
  assert.match(catalog.getReference('nature-mass-conservation').limits, /产率/);
  for (const item of catalog.materials) {
    for (const id of item.referenceIds) assert.ok(catalog.getReference(id), `${item.id}: ${id}`);
  }
  assert.equal(catalog.getReference('unknown'), null);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify({ materials: catalog.materials, references: catalog.references })));
});

test('检索、筛选和浏览器独立全局导出', () => {
  assert.equal(catalog.getMaterial('not-a-material'), null);
  assert.equal(catalog.getMaterial('__proto__'), null);
  assert.ok(catalog.searchMaterials('石').some(item => item.id === 'stone_flake'));
  assert.ok(catalog.searchMaterials('CHARCOAL').some(item => item.id === 'charcoal'));
  assert.deepEqual(catalog.searchMaterials(''), []);
  assert.deepEqual(catalog.searchMaterials(null), []);
  const results = catalog.listMaterials({ category: 'fictional', status: 'planned', tag: '非本岛实测' });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 'other_mineral');
  assert.equal(catalog.listMaterials({ category: 'fictional', status: 'implemented' }).length, 4);
  assert.equal(catalog.listMaterials({ category: 'fictional', tag: '非本岛实测' }).length, 5);
  assert.equal(catalog.listMaterials({ category: 'fictional', status: 'implemented', tag: '非本岛实测' }).length, 4);
  assert.ok(results.every(item => item.category === 'fictional' && item.status === 'planned'));
  assert.deepEqual(catalog.listMaterials({ status: 'missing' }), []);
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('./materials.js'), 'utf8'), context);
  assert.equal(context.LabMaterials.materials.length, catalog.materials.length);
  assert.equal(context.LabMaterials.getMaterial('ore').coreKey, 'ore');
  assert.equal(context.LabMaterials.getMaterial('iron_ore').status, 'implemented');
  assert.equal(context.LabMaterials.compareSimulationProperty('stone', 'wood', 'hardness'), 1);
  assert.equal(context.LabMaterials.getSimulationProperty('water', 'hardness').value, null);
  assert.equal(context.LabCore, undefined);
  context.LabMaterials.materials.push({ id: 'extra', name: '扩展', description: '模拟', simulationTags: ['模拟分类'] });
  assert.equal(context.LabMaterials.getMaterial('extra').name, '扩展');
});
