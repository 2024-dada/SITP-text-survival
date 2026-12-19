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
  for (const m of ['VERSION', 'register', 'list', 'review', 'formatReview', 'formatList', 'toSource', 'toSourceBlock', 'toJSON', 'fromJSON', 'diff', 'fingerprint', 'manifest', 'simulate', 'dependencyGraph', 'effectsOf']) assert.equal(typeof ctx.LabCrafting[m], typeof C[m]);
  assert.equal(C.VERSION, 'lab-crafting-1.2.0');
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
  C.fromJSON(json);
  assert.equal(C.get('rope2').id, 'rope2');
  assert.equal(C.get('rope2').name, '绳2');
  C.fromJSON({ rope3: { name: '绳3', inputs: { fiber: 500 }, amount: 400, waste: 100, time: 20 } });
  assert.equal(C.get('rope3').id, 'rope3');
  assert.equal(C.get('rope3').name, '绳3');
});

test('register 结构非法抛错，但指标问题不抛错走 review', () => {
  assert.throws(() => C.register({ id: 'BAD', name: 'x', inputs: { fiber: 1 } }), /编号/);
  assert.throws(() => C.register({ id: 'ok', name: 'x', inputs: {} }), /原料配方/);
  assert.throws(() => C.register({ id: 'ok', name: 'x', inputs: { fiber: 1 }, tool: { kind: 'laser', min: 1 } }), /工具门槛/);
  // 质量不守恒也能登记，交由 review 给意见、由人决定
  assert.doesNotThrow(() => C.register({ id: 'odd', name: '怪配方', inputs: { fiber: 100 }, amount: 999, waste: 0, time: 30 }));
});

// ===== v1.1.0 形式优化 =====
test('形式1：review 返回分级计数与分组，formatReview 渲染分级摘要', () => {
  const r = C.review({ id:'x', name:'X', inputs:{ fiber:1000 }, amount:100, waste:100, time:30, effect:'测试效果' });
  assert.equal(typeof r.counts.error, 'number');
  assert.ok(Array.isArray(r.grouped.error) && Array.isArray(r.grouped.warn) && Array.isArray(r.grouped.info));
  assert.ok(r.headline.includes('结算风险'));
  const t = C.formatReview(r);
  assert.match(t, /检查摘要/);
  assert.match(t, /结算风险/);
  assert.match(t, /模拟效果/);
});

test('形式2：toSource pretty 输出头注释友好字段，toSourceBlock 可整块粘贴', () => {
  const p = { id:'pretty_bowl', name:'漂亮碗', inputs:{ wood:1000 }, amount:800, waste:200, time:30, category:'容器', tags:['木作'], effect:'盛放', note:'虚构' };
  const one = C.toSource(p);
  assert.match(one, /pretty_bowl: Object\.freeze\(\{/);
  const pretty = C.toSource(p, { pretty:true });
  assert.ok(pretty.includes('\n') && pretty.includes('category:"容器"') && pretty.includes('effect:"盛放"'));
  const block = C.toSourceBlock([p]);
  assert.match(block, /\/\/ Olorua Crafting/);
  assert.match(block, /非现实工艺/);
  assert.match(block, /pretty_bowl: Object\.freeze\(\{/);
});

test('形式3：formatList 按类别分组，标状态、双方确认与效果', () => {
  C.register({ id:'z_pot', name:'陶锅', inputs:{ clay:1000 }, amount:800, waste:200, time:30, category:'容器', effect:'盛放', status:'已定稿', researcher:'研究员', reviewer:'审查员' });
  const t = C.formatList([C.get('z_pot')]);
  assert.match(t, /【容器】/);
  assert.match(t, /已定稿/);
  assert.match(t, /研究✓/);
  assert.match(t, /审查✓/);
  assert.match(t, /模拟效果：盛放/);
});

// ===== v1.1.0 功能优化 =====
test('功能4：simulate 在克隆世界试跑，不改动本局，核对账本与耗时', () => {
  const w = core.create({ seed:1, wear:0 });
  w.inventory.fiber = 1000;
  const before = JSON.stringify(w);
  const r = C.simulate({ id:'sim_cord', name:'试绳', inputs:{ fiber:1000 }, amount:800, waste:200, time:25 }, w);
  assert.equal(r.ok, true, r.message);
  assert.equal(r.massBalanced, true);
  assert.ok(r.after === r.before);
  assert.equal(JSON.stringify(w), before, '模拟不得改动原世界');
  assert.equal(r.time, 25);
});

test('功能4b：simulate 原料不足时返回失败，不影响原世界', () => {
  const w = core.create({ seed:2, wear:0 });
  w.inventory.fiber = 0;
  const r = C.simulate({ id:'fail_cord', name:'失败绳', inputs:{ fiber:1000 }, amount:800, waste:200, time:25 }, w);
  assert.equal(r.ok, false);
  assert.equal(r.massBalanced, true);
});

test('功能4c：带工具门槛的产物，有合格工具时自动带上并试跑成功', () => {
  const w = core.create({ seed:21, wear:0 });
  w.inventory.fiber = 1000;
  w.tools.push({ id: w.nextToolId++, type:'stone_tool', mass:800, durability:100, head:'stone', components:{ stone:800 } });
  const recipe = { id:'need_tool', name:'需工具物', inputs:{ fiber:1000 }, amount:800, waste:200, time:30, tool:{ kind:'cutting', min:5 } };
  const r = C.simulate(recipe, w);
  assert.equal(r.ok, true, r.message);
  assert.equal(r.usedToolId, 1, '应自动选用合格工具');
  assert.ok(r.assumptions.some(x => /自动选用/.test(x)), '应说明选用了哪件工具');
});

test('功能4d：缺工具时明确报告缺什么工具，不伪装成配方不可行', () => {
  const w = core.create({ seed:22, wear:0 });
  w.inventory.fiber = 1000;
  const recipe = { id:'need_tool2', name:'需工具物2', inputs:{ fiber:1000 }, amount:800, waste:200, time:30, tool:{ kind:'cutting', min:5 } };
  const r = C.simulate(recipe, w);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'missing_tool');
  assert.deepEqual(r.required, { kind:'cutting', min:5 });
  assert.ok(Array.isArray(r.available), '应列出本局可用工具');
  assert.match(r.message, /缺少合格工具/);
});

test('功能4e：只有显式 skipTool 才跳过工具门槛，并在 assumptions 标明未验证', () => {
  const w = core.create({ seed:23, wear:0 });
  w.inventory.fiber = 1000;
  const recipe = { id:'skip_tool', name:'跳过工具', inputs:{ fiber:1000 }, amount:800, waste:200, time:30, tool:{ kind:'cutting', min:5 } };
  const r = C.simulate(recipe, w, { skipTool:true });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.skipTool, true);
  assert.ok(r.assumptions.some(x => /跳过工具门槛/.test(x) && /未验证/.test(x)));
});

test('功能4f：设施门槛不能跳过，未完工时明确报告缺设施', () => {
  const w = core.create({ seed:24, wear:0 });
  const r = C.simulate({ id:'need_kiln', name:'需窑物', inputs:{ dry_clay:1200 }, amount:900, waste:300, time:40, facility:'kiln' }, w);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'missing_facility');
  assert.deepEqual(r.required, { facility:'kiln' });
});

test('功能5：diff 与 fromJSON dryRun 先看差异不修改登记', () => {
  C.resetBuiltin();
  const incoming = [{ id:'new_one', name:'新产物', inputs:{ fiber:100 }, amount:80, waste:20, time:10 }];
  const d = C.diff(incoming);
  assert.ok(d.added.includes('new_one'));
  assert.ok(d.removed.length > 0);
  const size = C.list().length;
  const dry = C.fromJSON(incoming, { dryRun:true });
  assert.ok(dry.added.includes('new_one'));
  assert.equal(C.list().length, size, 'dryRun 不得修改登记');
  const merged = C.fromJSON(incoming, { mode:'merge' });
  assert.ok(merged.added.includes('new_one'));
  assert.ok(C.get('new_one'));
  assert.ok(C.get('cord'), 'merge 保留未提及的内置产物');
});

test('功能6：fingerprint 稳定、manifest 带规则版本与摘要', () => {
  const a = { id:'fp', name:'指纹', inputs:{ fiber:100 }, amount:80, waste:20, time:10, tags:['a','b'] };
  const b = { tags:['b','a'], time:10, waste:20, amount:80, inputs:{ fiber:100 }, name:'指纹', id:'fp' };
  assert.equal(C.fingerprint(a), C.fingerprint(b), '字段顺序不影响指纹');
  const m = C.manifest();
  assert.equal(m.version, 'lab-crafting-1.2.0');
  assert.ok(m.rules && m.count > 0 && m.products[0].fingerprint);
});

// ===== v1.1.0 内容优化 =====
test('内容7：register 保留 category/tags/depends/effect 元数据', () => {
  C.resetBuiltin();
  const p = C.register({ id:'meta_bowl', name:'元数据碗', inputs:{ clay:1000 }, amount:800, waste:200, time:30, category:'容器', tags:['陶','需窑'], depends:['cord'], effect:'盛放液体', note:'虚构' });
  assert.equal(p.category, '容器');
  assert.deepEqual(p.tags, ['陶','需窑']);
  assert.deepEqual(p.depends, ['cord']);
  assert.equal(p.effect, '盛放液体');
  assert.equal(C.get('meta_bowl').category, '容器');
});

test('内容8：review 语义检查——产率异常、自身依赖、依赖缺失', () => {
  const self = C.review({ id:'loop', name:'环', inputs:{ fiber:100 }, amount:80, waste:20, time:10, depends:['loop'] });
  assert.ok(self.issues.some(x => x.level === 'error' && /循环依赖/.test(x.text)));
  const missing = C.review({ id:'dep', name:'缺依赖', inputs:{ fiber:100 }, amount:80, waste:20, time:10, depends:['not_registered'] });
  assert.ok(missing.issues.some(x => x.level === 'warn' && /尚未登记/.test(x.text)));
  const high = C.review({ id:'hi', name:'高产', inputs:{ fiber:100 }, amount:99, waste:1, time:10 });
  assert.ok(high.issues.some(x => /产率/.test(x.text)));
  const low = C.review({ id:'lo', name:'低产', inputs:{ fiber:100 }, amount:10, waste:90, time:10 });
  assert.ok(low.issues.some(x => /产率/.test(x.text)));
});

test('内容9：dependencyGraph 与 effectsOf 给出依赖边与效果链', () => {
  C.resetBuiltin();
  const g = C.dependencyGraph();
  assert.ok(g.nodes.includes('cord') && g.nodes.includes('fish_trap'));
  assert.ok(g.edges.some(e => e.from === 'fish_trap' && e.to === 'cord'), '鱼笼依赖绳索');
  const eff = C.effectsOf('cord');
  assert.ok(eff.downstream.some(x => x.id === 'fish_trap' || x.id === 'net'));
  assert.ok(eff.effect, '绳索自身有效果说明');
});

test('内置配方都可以编辑，实际行动不能绕过工具要求', () => {
  for (const p of C.resetBuiltin()) assert.equal(C.normalize(p).id, p.id);
  const w = core.create({seed:25});
  w.inventory.wood = 1000;
  assert.equal(core.act(w,{type:'craft',product:'wooden_bowl',useTool:false}).ok,false);
  assert.equal(w.inventory.wood,1000);
  assert.equal(C.simulate(C.get('wooden_bowl'),w,{skipTool:true}).ok,true);
  assert.equal(w.products.wooden_bowl.tool.min,6);
  assert.equal(C.simulate({...C.get('wooden_bowl'),amount:999},w,{skipTool:true}).reason,'invalid_recipe');
});

test('源码重新载入后保留默认产物编号和用料', () => {
  const p = {id:'sample', name:'样品', inputs:{fiber:100}, amount:80, waste:20, time:10};
  const block = C.toSourceBlock([p]);
  const recipe = vm.runInNewContext('({\n' + block + '\n})').sample;
  assert.equal(recipe.output, p.id);
  assert.equal(recipe.inputs.fiber, 100);
});

test('supplyMaterials 在克隆世界补足空背包原料，账本守恒且不改原世界', () => {
  const w = core.create({ seed: 26 });
  const beforeInv = JSON.stringify(w.inventory);
  const p = { id:'harpoon_demo', name:'鱼叉', inputs:{ branch:500, vine:300 }, amount:700, waste:100, time:30 };
  const failRes = C.simulate(p, w);
  assert.equal(failRes.ok, false);
  const okRes = C.simulate(p, w, { supplyMaterials: true });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.massBalanced, true);
  assert.ok(okRes.assumptions.some(x => x.includes('临时补足背包原料')));
  assert.equal(JSON.stringify(w.inventory), beforeInv);
});
