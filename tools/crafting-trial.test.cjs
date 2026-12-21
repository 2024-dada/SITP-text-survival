/* 试玩脚本单元测试：node --test tools/crafting-trial.test.cjs */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const T = require('./crafting-trial.cjs');
const batch = {
  schema: 'olorua-candidates-1',
  entries: [
    {
      id: 'M901', op: 'make', name: '做测试竹筒', hours: 0.5, met: 2.5, success: 0.8, injury: 0,
      in: { wood: 1 }, out: { 测试竹筒: 1 }, tools: ['石刀'], needs: [], note: '模拟设定',
      item: { 测试竹筒: { kind: 'container', unit: '个', L: 0.5 } }
    }
  ]
};

test('注入：候选物品/基只加进内存副本，撞号跳过', () => {
  const ctx = require('./sim-load.cjs')();
  const before = { items: Object.keys(ctx.SimEffects.ITEMS).length, bases: ctx.SimEffects.BASES.length };
  const added = T.inject(ctx, batch);
  // 期望值从批次动态算，不写死数量（兼容 A 样品版与 B 放量版 {entries:[...]}）
  const entries = Array.isArray(batch) ? batch : (batch.entries || [batch]);
  const newItems = new Set(); for (const e of entries) for (const k of Object.keys(e.item || {})) newItems.add(k);
  const newBases = entries.filter(e => e.id && e.op).length;
  assert.equal(added.items, newItems.size);
  assert.equal(added.bases, newBases);
  assert.equal(Object.keys(ctx.SimEffects.ITEMS).length, before.items + newItems.size);
  assert.equal(ctx.SimEffects.BASES.length, before.bases + newBases);
  // 磁盘上的 effects.js 不受影响：重新 load 一份是干净的
  const fresh = require('./sim-load.cjs')();
  assert.equal(fresh.SimEffects.BASES.length, before.bases);
});

test('注入撞现有编号：跳过、不覆盖主站基', () => {
  const ctx = require('./sim-load.cjs')();
  const main = ctx.SimEffects.BASES[0];
  const orig = JSON.stringify(main);
  T.inject(ctx, [{ id: main.id, op: 'make', name: '撞号', out: { 石刀: 1 }, in: {} }]);
  assert.equal(JSON.stringify(ctx.SimEffects.BY_ID[main.id]), orig);
});

test('looksExploitable：正常对照不报可疑', () => {
  const a = { summary: { survived_hours: 72, kcal_in: 20000, water_in_L: 7 }, crafted: {} };
  const b = { summary: { survived_hours: 72, kcal_in: 20000, water_in_L: 7 }, crafted: {} };
  assert.deepEqual(T.looksExploitable(a, b), []);
});

test('looksExploitable：生存翻倍、自制物品过多会报可疑', () => {
  const a = { summary: { survived_hours: 72, kcal_in: 20000, water_in_L: 7 }, crafted: {} };
  const b = { summary: { survived_hours: 200, kcal_in: 20000, water_in_L: 7 }, crafted: { 石刀: 999 } };
  const why = T.looksExploitable(a, b);
  assert.ok(why.some(s => /生存时间/.test(s)));
  assert.ok(why.some(s => /石刀/.test(s)));
});

test('compare：算有/无两组的差值', () => {
  const a = { summary: { survived_hours: 70, kcal_in: 100, water_in_L: 5, actions: 10, failed_actions: 2 } };
  const b = { summary: { survived_hours: 72, kcal_in: 130, water_in_L: 6, actions: 12, failed_actions: 1 } };
  const d = T.compare(a, b);
  assert.equal(d.survived_hours_delta, 2);
  assert.equal(d.kcal_in_delta, 30);
  assert.equal(d.failed_actions_delta, -1);
});
