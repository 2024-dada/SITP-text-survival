/* 共用校验器单元测试：node --test crafting/shared/validate.test.js
   覆盖字段齐全、原料/工具存在、单位、循环依赖、至少一个基用到、HARD 上限、编号不撞、查重三档。 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const V = require('./validate.js');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf8'));
const ranges = JSON.parse(fs.readFileSync(path.join(__dirname, 'ranges.json'), 'utf8'));
const aliases = JSON.parse(fs.readFileSync(path.join(__dirname, 'aliases.json'), 'utf8'));

// 最小合格批次：一条做竹筒的基 + 一条用竹筒装水的基（竹筒有人用才合格）
const goodBatch = () => [
  {
    id: 'M901', op: 'make', name: '做竹筒', hours: 0.5, met: 2.5, success: 0.7, injury: 0,
    in: { wood: 1 }, out: { 竹筒: 1 }, tools: ['石刀'], needs: [], note: '把竹节锯开做水筒，模拟设定',
    item: { 竹筒: { kind: 'container', unit: '个', L: 0.5 } }
  },
  {
    id: 'U901', op: 'use', kind: 'fill', name: '用竹筒装水', hours: 0.25, met: 1.3, success: 0.9, injury: 0,
    in: {}, out: {}, tools: ['竹筒'], needs: ['shore'], note: '把竹筒按进水里装水，模拟设定'
  }
];
// 单条基，用于只改某字段的测试
const good = () => goodBatch()[0];

test('合格条目通过，无错误', () => {
  const rep = V.validate(goodBatch(), catalog, ranges);
  assert.equal(rep.errors.length, 0, JSON.stringify(rep.errors));
});

test('字段齐全：缺字段报错误', () => {
  const c = good(); delete c.name;
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /缺字段 name/.test(e.message)));
});

test('原料不存在于主站报错误', () => {
  const c = good(); c.in = { 塑料: 1 };
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /原料不存在/.test(e.message)));
});

test('工具不存在于主站报错误', () => {
  const c = good(); c.tools = ['电锯'];
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /工具不存在/.test(e.message)));
});

test('单位用克报错误', () => {
  const c = good(); c.in = { wood: 500 }; c.note = '用 500 克木头，模拟设定';
  const rep = V.validate(goodBatch().map(x => x.id === c.id ? c : x), catalog, ranges);
  assert.ok(rep.errors.some(e => /单位/.test(e.message)));
});

test('循环依赖：同一基 in 和 out 同名报错误', () => {
  const c = good(); c.in = { 竹筒: 1 };
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /循环依赖/.test(e.message)));
});

test('至少一个基用到新物品：只产出没人用报错误', () => {
  const c = good(); c.in = { wood: 1 }; c.tools = [];
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /没有任何基用到它/.test(e.message)));
});

test('HARD 硬上限：成功率超 0.95 报错误', () => {
  const c = good(); c.success = 0.99;
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /成功率超过硬上限/.test(e.message)));
});

test('HARD 硬上限：采集倍数超 2 报错误', () => {
  const c = { id: 'G43', op: 'gather', name: '先进采集', hours: 0.5, met: 2, success: 0.9, injury: 0, in: {}, out: { raw_fish: 1 }, tools: ['手网'], needs: [], mult: 3, note: '模拟设定' };
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /采集倍数超过硬上限/.test(e.message)));
});

test('编号撞主站现有号报错误', () => {
  const c = good(); c.id = 'M01';
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /编号.*冲突/.test(e.message)));
});

test('本批次编号重复报错误', () => {
  const c1 = good(), c2 = good(); c2.id = 'M901';
  const rep = V.validate([c1, c2], catalog, ranges);
  assert.ok(rep.errors.some(e => /本批次编号重复/.test(e.message)));
});

test('新物品缺做法（没人产出）报错误', () => {
  const c = good(); c.out = { wood: 1 };
  const rep = V.validate(c, catalog, ranges);
  assert.ok(rep.errors.some(e => /没有做法/.test(e.message)));
});

test('偏离合理范围只告警不报错', () => {
  const c = good(); c.hours = 5; // 5h 在 HARD(≤8) 内但高于常见区间(max 4)
  const rep = V.validate(goodBatch().map(x => x.id === c.id ? c : x), catalog, ranges);
  assert.ok(rep.warnings.some(e => /hours.*高于常见区间/.test(e.message)));
  assert.ok(!rep.errors.some(e => /耗时超过一次上限/.test(e.message)));
});

test('查重：完全命返回“已有”', () => {
  const r = V.dedupe('石刀', catalog, aliases);
  assert.equal(r.level, '已有');
});

test('查重：别名命返回“已有”', () => {
  const r = V.dedupe('斧头', catalog, aliases);
  assert.equal(r.level, '已有');
  assert.ok(r.matches.some(m => m.name === '手斧'));
});

test('查重：查不到返回“没有”', () => {
  const r = V.dedupe('量子隐形传送装置', catalog, aliases, { threshold: 0.8 });
  assert.equal(r.level, '没有');
});

test('catalog.json 与当前主站基表同步（415 个基）', () => {
  assert.equal(catalog.bases.length, 415);
  assert.equal(catalog.ops.length, 8);
  assert.equal(catalog.hard.success_max, 0.95);
});
