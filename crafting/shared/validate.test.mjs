/* 候选物品校验器自测：node --test crafting/shared/validate.test.mjs
   共用部分已从候选物品原型搬入仓库 crafting/shared/，路径按仓库结构。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const REPO = path.resolve(__dirname, '..', '..');
const load = require(path.join(REPO, 'tools', 'sim-load.cjs'));
const G = load();
const V = require('./validator.js');
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

const EF = G.SimEffects, R = G.SimRules, F = G.SimReferee;
const hard = Object.fromEntries(Object.entries(F.HARD).map(([k, v]) => [k, v.value]));
const ctx = {
  effects: { ITEMS: EF.ITEMS, STRUCTS: EF.STRUCTS, BASES: EF.BASES, BY_ID: EF.BY_ID, ANIMALS: EF.ANIMALS },
  rules: { HARVEST: R.HARVEST, ITEMS: R.ITEMS, EAT: R.EAT, MET: R.MET },
  hard,
  aliases: readJson(path.join(__dirname, 'aliases.json')),
  ranges: readJson(path.join(__dirname, 'ranges.json')),
  unitMass: readJson(path.join(__dirname, 'unit-mass.json')),
  otherBatches: []
};
// 兼容 B 放量版 batch-01：{schema,batch,entries:[单条目]} → validator.js 期望的 {bases,items}。
const sample = () => {
  const b = readJson(path.join(__dirname, 'candidates', 'batch-01.json'));
  if (Array.isArray(b.entries)) {
    const items = {}, bases = [];
    for (const e of b.entries) {
      for (const [k, v] of Object.entries(e.item || {})) items[k] = v;
      const { item, ...base } = e; bases.push(base);
    }
    return { schema: b.schema, batch: b.batch, status: b.status || '候选', rule_version: b.rule_version, status_log: b.status_log || [{ date: '2026-12-21', from: null, to: '候选', by: '测试', note: '样例' }], items, bases };
  }
  return b;
};
const run = b => V.validateBatch(b, ctx);
const codes = r => r.errors.map(e => e.code);
const wcodes = r => r.warnings.map(w => w.code);

test('自带最小样例：0 错误、条目数正确', () => {
  // 自带样例（不读 B 的 batch-01）：两套校验器标准不同，B 数据按 B 校验器（validate.js）验收，
  // 这里只验证 validator.js 自身能正常工作。
  const s = {
    schema: 'olorua-candidates-1', batch: 99, status: '候选', rule_version: 'sim-rules-2.5.1',
    status_log: [{ date: '2026-12-21', from: null, to: '候选', by: '测试', note: '单元测试' }],
    items: { 竹筒: { kind: 'container', unit: '个', L: 0.5, status: '候选', note: '竹节做的水筒，模拟设定' } },
    bases: [
      { id: 'M33', op: 'make', name: '做竹筒', hours: 0.5, met: 2.5, success: 0.7, injury: 0, in: { wood: 1 }, out: { 竹筒: 1 }, tools: ['石刀'], needs: [], status: '候选', note: '把竹节锯开做水筒，模拟设定' },
      { id: 'U19', op: 'use', kind: 'fill', name: '用竹筒装水', hours: 0.25, met: 1.3, success: 0.9, injury: 0, in: {}, out: {}, tools: ['竹筒'], needs: ['shore'], status: '候选', note: '把竹筒按进水里装水，模拟设定' }
    ]
  };
  const r = run(s);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stats.items, 1);
  assert.equal(r.stats.bases, 2);
});

test('质量账不平（成品比原料重）报 MASS_GAIN', () => {
  const b = sample();
  b.items['重石头'] = { kind: 'tool', unit: '个', kg: 2, status: '候选', note: '测试用，模拟设定。' };
  b.bases.push({ id: 'M41', op: 'make', name: '做重石头', hours: 0.5, met: 2.5, success: 0.9, injury: 0, in: { stone: 1 }, out: { 重石头: 1 }, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  const r = run(b);
  assert.ok(codes(r).includes('MASS_GAIN'));
});

test('编号撞号、没接在最大号后面、前缀不对都报错', () => {
  const b = sample();
  b.bases[0].id = 'M01'; b.bases[1].id = 'M20'; b.bases[2].id = 'S99';
  const r = run(b);
  assert.ok(codes(r).includes('ID_EXISTS'));
  assert.ok(codes(r).includes('ID_NOT_NEXT'));
  assert.ok(codes(r).includes('ID_PREFIX'));
});

test('不存在的原料键 / 中文原料名报错', () => {
  const b = sample();
  b.bases[0].in = { bamboo: 1 };
  b.bases[1].in = { 枯木: 1 };
  const r = run(b);
  assert.ok(codes(r).includes('REF_UNKNOWN'));
  assert.ok(codes(r).includes('IN_RAW_NAME'));
});

test('gather 倍率超 2、成功率超 0.95 报硬上限错误', () => {
  const b = sample();
  b.bases.find(x => x.id === 'G43').mult = 3;
  b.bases.find(x => x.id === 'G44').success = 0.99;
  const r = run(b);
  assert.ok(codes(r).includes('HARD_MULT'));
  assert.ok(codes(r).includes('HARD_SUCCESS'));
});

test('只有配方没有用途的物品报 NO_USE', () => {
  const b = sample();
  b.items['没用刀'] = { kind: 'tool', unit: '把', kg: 0.3, status: '候选', note: '测试用，模拟设定。' };
  b.bases.push({ id: 'M41', op: 'make', name: '做没用刀', hours: 0.5, met: 2.5, success: 0.9, injury: 0, in: { stone: 1 }, out: { 没用刀: 1 }, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  const r = run(b);
  assert.ok(codes(r).includes('NO_USE'));
});

test('循环依赖报 CYCLE', () => {
  const b = sample();
  b.items['甲刀'] = { kind: 'tool', unit: '把', kg: 0.3, status: '候选', note: '测试用，模拟设定。' };
  b.items['乙刀'] = { kind: 'tool', unit: '把', kg: 0.3, status: '候选', note: '测试用，模拟设定。' };
  b.bases.push({ id: 'M41', op: 'make', name: '做甲刀', hours: 0.5, met: 2.5, success: 0.9, injury: 0, in: { 乙刀: 1 }, out: { 甲刀: 1 }, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  b.bases.push({ id: 'M42', op: 'make', name: '做乙刀', hours: 0.5, met: 2.5, success: 0.9, injury: 0, in: { 甲刀: 1 }, out: { 乙刀: 1 }, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  const r = run(b);
  assert.ok(codes(r).includes('CYCLE'));
});

test('棚子用料不足 3 kg、生火枯木不足 0.5 kg 报硬上限错误', () => {
  const b = sample();
  b.bases.push({ id: 'S26', op: 'build', name: '薄棚子', hours: 1, met: 2, success: 0.8, injury: 0, struct: '斜顶棚', in: { wood: 1 }, out: {}, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  b.bases.push({ id: 'S27', op: 'build', name: '小火', hours: 0.5, met: 2, success: 0.6, injury: 0, struct: '火堆', in: { wood: 0.2 }, out: {}, tools: [], needs: ['dry'], status: '候选', note: '测试，模拟设定。' });
  const r = run(b);
  assert.ok(codes(r).includes('HARD_SHELTER'));
  assert.ok(codes(r).includes('HARD_FIRE_WOOD'));
});

test('和现有基几乎一样但没写 vs 发 NEAR_DUP 警告；完全一样报 BASE_DUP', () => {
  const b = sample();
  b.bases.push({ id: 'M41', op: 'make', name: '再削一根尖矛', hours: 1.1, met: 3, success: 0.85, injury: 0, in: { wood: 1 }, out: { 尖矛: 1 }, tools: ['石刀'], needs: [], status: '候选', note: '测试，模拟设定。' });
  b.bases.push({ id: 'G45', op: 'gather', name: '再砍枯枝', hours: 0.25, met: 4.5, success: 0.95, injury: 0.03, rid: 'R01', mult: 1.5, tools: ['贝壳斧'], needs: [], status: '候选', note: '测试，模拟设定。' });
  const r = run(b);
  assert.ok(wcodes(r).includes('NEAR_DUP'));
  assert.ok(codes(r).includes('BASE_DUP'));
});

test('禁用材料名、接雨缺 rain、未知食物名报错', () => {
  const b = sample();
  b.items['铁刀'] = { kind: 'tool', unit: '把', kg: 0.5, status: '候选', note: '测试，模拟设定。' };
  b.bases.push({ id: 'W08', op: 'water', name: '接露水', hours: 1, met: 2, success: 0.7, injury: 0, L_per_h: 0.2, in: {}, out: {}, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  b.bases.push({ id: 'E31', op: 'eat', name: '吃石头', hours: 0.25, met: 1.5, success: 1, injury: 0, food: '石头', in: {}, out: {}, tools: [], needs: [], status: '候选', note: '测试，模拟设定。' });
  const r = run(b);
  assert.ok(codes(r).includes('FORBIDDEN'));
  assert.ok(codes(r).includes('WATER_RAIN_NEEDS'));
  assert.ok(codes(r).includes('REF_UNKNOWN'));
});
