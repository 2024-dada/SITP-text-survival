/* 查重补缺界面逻辑单元测试（本机无浏览器，用最小 DOM stub 在 vm 里加载 dedup-ui.js）：
   node --test crafting/dedup-ui.test.js
   验证 buildBatch 按主站格式构造、effectsCode 生成可粘代码行、查重三档经 shared 模块工作。 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

const DIR = __dirname;
const catalog = JSON.parse(fs.readFileSync(path.join(DIR, 'shared', 'catalog.json'), 'utf8'));
const aliases = JSON.parse(fs.readFileSync(path.join(DIR, 'shared', 'aliases.json'), 'utf8'));

function makeCtx(values) {
  const els = {};
  const ids = ['dedup-flow', 'dedup-op', 'dedup-id-prefix', 'dedup-needs', 'dedup-use-kind', 'dedup-struct', 'dedup-result', 'dedup-search-hint', 'dedup-query', 'dedup-name', 'dedup-kind', 'dedup-unit', 'dedup-L', 'dedup-kcal', 'dedup-kg', 'dedup-id-num', 'dedup-in', 'dedup-out', 'dedup-tools', 'dedup-hours', 'dedup-met', 'dedup-success', 'dedup-injury', 'dedup-note', 'dedup-vs', 'dedup-check-1-out', 'dedup-check-2-out', 'dedup-check-3-out', 'dedup-export-out', 'dedup-export-status', 'thought', 'speak'];
  for (const id of ids) els[id] = { id, value: (values && values[id]) || '', innerHTML: '', textContent: '', addEventListener() {}, click() {}, select() {}, querySelector(sel) { return els[String(sel).replace(/^#/, '')] || null; } };
  const store = {};
  const ctx = {
    console,
    document: {
      getElementById: id => els[id] || null,
      readyState: 'complete',
      addEventListener() {},
      createElement: () => ({ click() {}, set href(v) {}, set download(v) {} })
    },
    window: {},
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    fetch: () => Promise.reject(Error('no fetch in test')),
    navigator: {},
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    Blob: function () {},
    setTimeout,
    prompt: () => null,
    CandidateValidator: require(path.join(DIR, 'shared', 'validate.js')),
    CandidateDedupe: require(path.join(DIR, 'shared', 'dedupe.js'))
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(DIR, 'dedup-ui.js'), 'utf8'), ctx, { filename: 'dedup-ui.js' });
  return { ctx, els };
}

test('dedup-ui.js 在最小 DOM 下加载并暴露 API', () => {
  const { ctx } = makeCtx();
  for (const k of ['buildBatch', 'dedupeSearch', 'runCheck', 'doExport', 'effectsCode']) assert.equal(typeof ctx.OloruaDedup[k], 'function');
});

test('buildBatch 按主站标准 entries 格式构造候选条目：编号接最大号、单位 kg/个、支持 kg、不撞号', () => {
  const { ctx, els } = makeCtx({
    'dedup-name': '竹筒水壶', 'dedup-kind': 'container', 'dedup-unit': '个', 'dedup-L': '0.5', 'dedup-kg': '0.35',
    'dedup-op': 'make', 'dedup-in': 'wood:1, fiber:0.5', 'dedup-out': '竹筒水壶:1',
    'dedup-tools': '石刀', 'dedup-hours': '1', 'dedup-met': '2.5', 'dedup-success': '0.8', 'dedup-note': '模拟设定'
  });
  // loadData 因无 fetch 失败，但 setPrefix 在 fillMenus 里没走到；模拟界面填默认号
  els['dedup-id-num'].value = '33';
  const b = ctx.OloruaDedup.buildBatch();
  assert.equal(b.schema, 'olorua-candidates-1');
  const e = b.entries[0];
  assert.equal(e.item['竹筒水壶'].kind, 'container');
  assert.equal(e.item['竹筒水壶'].L, 0.5);
  assert.equal(e.item['竹筒水壶'].kg, 0.35);
  assert.equal(e.id, 'M33'); // M 最大号 32，接 33
  assert.equal(JSON.stringify(e.in), JSON.stringify({ wood: 1, fiber: 0.5 }));
  assert.equal(JSON.stringify(e.tools), JSON.stringify(['石刀']));
  assert.equal(e.status, '候选');
});

test('buildBatch：make 时 dedup-out 留空自动默认 { [name]: 1 }', () => {
  const { ctx } = makeCtx({ 'dedup-name': '竹筒水壶', 'dedup-op': 'make', 'dedup-id-num': '33', 'dedup-in': 'wood:1', 'dedup-out': '', 'dedup-note': '模拟设定' });
  const e = ctx.OloruaDedup.buildBatch().entries[0];
  assert.deepEqual(JSON.parse(JSON.stringify(e.out)), { 竹筒水壶: 1 });
});

test('buildBatch 的 num 可由调用方填最大号+1，避免撞号', () => {
  const { ctx } = makeCtx({ 'dedup-name': '新矛', 'dedup-op': 'make', 'dedup-id-num': '33', 'dedup-in': 'wood:1', 'dedup-out': '新矛:1', 'dedup-note': '模拟设定' });
  assert.equal(ctx.OloruaDedup.buildBatch().entries[0].id, 'M33');
});

test('统一 validate.js 生效：超常见范围的数字会报警告', () => {
  const V = require(path.join(DIR, 'shared', 'validate.js'));
  const ranges = JSON.parse(fs.readFileSync(path.join(DIR, 'shared', 'ranges.json'), 'utf8'));
  const { ctx } = makeCtx({ 'dedup-name': '测试刀', 'dedup-op': 'make', 'dedup-id-num': '99', 'dedup-in': 'stone:1', 'dedup-out': '', 'dedup-hours': '7.5', 'dedup-met': '7.8', 'dedup-injury': '0.25', 'dedup-note': '模拟设定' });
  const b = ctx.OloruaDedup.buildBatch();
  const r = V.validate(b.entries, catalog, ranges);
  const warns = r.warnings.map(w => w.message).join(' | ');
  assert.match(warns, /hours/);
  assert.match(warns, /met/);
  assert.match(warns, /injury/);
});

test('effectsCode 生成 ITEMS 与 add(...) 代码行，含模拟设定提示', () => {
  const { ctx } = makeCtx({ 'dedup-name': '竹筒水壶', 'dedup-kind': 'container', 'dedup-unit': '个', 'dedup-L': '0.5', 'dedup-op': 'make', 'dedup-id-num': '33', 'dedup-in': 'wood:1', 'dedup-out': '竹筒水壶:1', 'dedup-note': '模拟设定' });
  const code = ctx.OloruaDedup.effectsCode(ctx.OloruaDedup.buildBatch());
  assert.match(code, /ITEMS/);
  assert.match(code, /"竹筒水壶": \{ kind: 'container', unit: '个', L: 0.5/);
  assert.match(code, /add\('M33', 'make', '竹筒水壶'/);
  assert.match(code, /模拟设定/);
});

test('查重三档经 shared 模块工作（已有/没有）', () => {
  const D = require(path.join(DIR, 'shared', 'dedupe.js'));
  assert.equal(D.dedupe('石刀', catalog, aliases).level, '已有');
  assert.equal(D.dedupe('量子隐形传送装置', catalog, aliases, { threshold: 0.8 }).level, '没有');
});
