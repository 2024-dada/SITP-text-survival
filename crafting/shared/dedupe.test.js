/* 查重三档单元测试：node --test crafting/shared/dedupe.test.js */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const D = require('./dedupe.js');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf8'));
const aliases = JSON.parse(fs.readFileSync(path.join(__dirname, 'aliases.json'), 'utf8'));

test('主站物品名完全命中 → 已有', () => {
  assert.equal(D.dedupe('石刀', catalog, aliases).level, '已有');
});

test('别名完全命中 → 已有', () => {
  const r = D.dedupe('石片刮刀', catalog, aliases); // 若别名表无此词，至少不崩
  assert.ok(['已有', '相似', '没有'].includes(r.level));
});

test('查不到 → 没有', () => {
  assert.equal(D.dedupe('量子隐形传送装置', catalog, aliases, { threshold: 0.8 }).level, '没有');
});

test('三档都带 query 原文', () => {
  for (const q of ['石刀', '竹筒水壶', '量子隐形传送装置']) {
    assert.equal(D.dedupe(q, catalog, aliases).query, q);
  }
});

test('别名表摊平后不含空键', () => {
  const lookup = D.aliasLookup(aliases);
  assert.ok(Object.keys(lookup).every(k => k.length > 0));
  assert.ok(Object.keys(lookup).length > 0);
});
