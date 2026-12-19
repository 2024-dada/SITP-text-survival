'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('./core.js');
const C = require('./crafting.js');

test('浏览器全局与 Node 导出一致，内置产物自动登记', () => {
  const ctx = { LabCore: core };
  vm.runInNewContext(fs.readFileSync(require.resolve('./crafting.js'), 'utf8'), ctx);
  for (const m of ['VERSION', 'register', 'list', 'review', 'toSource', 'toJSON', 'fromJSON']) assert.equal(typeof ctx.LabCrafting[m], typeof C[m]);
  assert.equal(C.VERSION, 'lab-crafting-1.0.0');
  assert.equal(C.list().length, Object.keys(core.BUILTIN_PRODUCTS).length);
  assert.ok(C.get('fish_trap').name === '编织鱼笼');
});

test('register 规范化产物，get/list/unregister 生效且不泄漏内部对象', () => {
  const p = C.register({ id: 'new_basket', name: '新篮', inputs: { fiber: 1000 }, amount: 800, waste: 200, time: 30, note: '测试' });
  assert.equal(p.name, '新篮');
  assert.equal(C.get('new_basket').inputs.fiber, 1000);
  C.get('new_basket').inputs.fiber = 999;
  assert.equal(C.get('new_basket').inputs.fiber, 1000, 'get 返回副本，不污染登记');
  assert.ok(C.list().some(x => x.id === 'new_basket'));
  assert.equal(C.unregister('new_basket'), true);
  assert.equal(C.get('new_basket'), null);
  assert.equal(C.unregister('new_basket'), false);
});

test('review 只给意见不阻止：质量账不平仍返回导出所需信息', () => {
  const bad = { id: 'bad', name: '坏配方', inputs: { fiber: 1000 }, amount: 100, waste: 100, time: 30 };
  const r = C.review(bad);
  assert.equal(r.ok, false);
  assert.ok(r.issues.some(x => x.level === 'error' && /质量账不平/.test(x.text)));
  // 即使质量账不平，toSource 仍导出源码——能否导出由研究员与审查员决定，系统不硬性拦截
  assert.match(C.toSource(bad), /bad: Object\.freeze/);
  assert.match(C.toSource(bad), /amount:100/);
  const good = { id: 'good', name: '好配方', inputs: { fiber: 1000 }, amount: 800, waste: 200, time: 30 };
  assert.equal(C.review(good).ok, true);
  assert.ok(C.review(good).issues.some(x => x.level === 'info' && /双方/.test(x.text)));
});

test('review 提示未双方确认与未知材料，确认后信息更新', () => {
  const draft = { id: 'draft', name: '草稿', inputs: { fiber: 1000, unknown_mat: 100 }, amount: 800, waste: 300, time: 30 };
  const r1 = C.review(draft);
  assert.ok(r1.issues.some(x => /不在内核已登记材料/.test(x.text)));
  assert.ok(r1.issues.some(x => /尚未双方确认/.test(x.text)));
  const agreed = Object.assign({}, draft, { researcher: '研究员A', reviewer: '审查员B' });
  const r2 = C.review(agreed);
  assert.ok(r2.issues.some(x => /均已给出意见/.test(x.text)));
  assert.ok(!r2.issues.some(x => /尚未双方确认/.test(x.text)));
});

test('toSource 生成可粘贴的源码片段，含工具/设施/说明字段', () => {
  const src = C.toSource({ id: 'clay_bowl', name: '陶碗', inputs: { dry_clay: 1200 }, amount: 900, waste: 300, time: 40, facility: 'kiln', tool: { kind: 'cutting', min: 6 }, note: '虚构' });
  assert.match(src, /clay_bowl: Object\.freeze\(\{/);
  assert.match(src, /inputs:\{dry_clay:1200\}/);
  assert.match(src, /facility:"kiln"/);
  assert.match(src, /tool:\{kind:"cutting",min:6\}/);
  assert.match(src, /note:"虚构"/);
});

test('toJSON / fromJSON 往返，fromJSON 接受数组与 id 映射对象', () => {
  const a = C.register({ id: 'rope2', name: '绳2', inputs: { fiber: 1000 }, amount: 800, waste: 200, time: 25 });
  const json = C.toJSON([a]);
  const back = C.fromJSON(json);
  assert.equal(back[0].id, 'rope2');
  assert.equal(back[0].name, '绳2');
  const obj = C.fromJSON({ rope3: { name: '绳3', inputs: { fiber: 500 }, amount: 400, waste: 100, time: 20 } });
  assert.equal(obj[0].id, 'rope3');
  assert.equal(C.get('rope3').name, '绳3');
});

test('register 结构非法抛错，但指标问题不抛错走 review', () => {
  assert.throws(() => C.register({ id: 'BAD', name: 'x', inputs: { fiber: 1 } }), /编号/);
  assert.throws(() => C.register({ id: 'ok', name: 'x', inputs: {} }), /原料配方/);
  assert.throws(() => C.register({ id: 'ok', name: 'x', inputs: { fiber: 1 }, tool: { kind: 'laser', min: 1 } }), /工具门槛/);
  // 质量不守恒也能登记，交由 review 给意见、由人决定
  assert.doesNotThrow(() => C.register({ id: 'odd', name: '怪配方', inputs: { fiber: 100 }, amount: 999, waste: 0, time: 30 }));
});
