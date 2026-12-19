'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const report = require('./report.js');
const core = require('./core.js');

const titles = [
  '1. 实验基本信息', '2. 本次研究目的', '3. 模型与参数配置', '4. 初始环境与材料条件', '5. 实验过程概述',
  '6. 关键技术发展时间线', '7. AI 自主发现与创新行为', '8. 工具及设施演化过程', '9. 材料消耗与生产效率分析',
  '10. 科学合理性审查', '11. 发现的程序及规则问题', '12. 科学依据与参考文献', '13. 研究者与审查员讨论结论',
  '14. 优化建议', '15. 建议修改的参数与规则', '16. 优先级与研发路线', '17. 尚未解决的问题', '18. 下一轮实验设计',
  '19. 单人研究自动总结与结束要点', '20. 产物设计与双方立场（crafting）'
];

function assertNoSecrets(text, secrets) {
  for (const secret of secrets) assert.equal(text.includes(secret), false, '泄露了测试凭据');
}

test('模块在 Node 和浏览器全局提供相同接口', () => {
  for (const method of ['generate', 'json', 'sanitize', 'summarize']) assert.equal(typeof report[method], 'function');
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('./report.js'), 'utf8'), context);
  for (const method of ['generate', 'json', 'sanitize', 'summarize']) assert.equal(typeof context.LabReport[method], 'function');
  assert.equal(context.LabReport.generate({}), report.generate({}));
});

test('缺省输入有 20 个报告栏目，不凭空编造实验事实和来源', () => {
  const md = report.generate();
  assert.deepEqual([...md.matchAll(/^## (.+)$/gm)].map(match => match[1]), titles);
  assert.match(md, /未提供/);
  assert.match(md, /待查/);
  assert.match(md, /虚构模拟环境，不代表本岛实测/);
  assert.deepEqual(report.summarize(), { facts: [], needsReview: [], priorities: [] });
  assert.deepEqual(JSON.parse(report.json()), {});
  for (const input of [null, {}, { experiment: null, world: null, sources: [], reviews: [] }]) {
    assert.equal(typeof report.generate(input), 'string');
    assert.doesNotThrow(() => JSON.parse(report.json(input)));
  }
});

test('报告保留审查字段、来源元数据、研发进度及模拟边界', () => {
  const data = {
    experiment: { id: 'E-12', purpose: '验证流程', steps: ['观察'], result: 0 },
    world: { steps: 3, events: [{ step: 3, status: 'failed' }], pendingResearch: [{ step: 3, reason: '材料待查' }] },
    config: { model: 'mock-model' },
    reviews: [{ id: 'R-9', step: 3, evidence: '日志第3步', suggestion: '核对材料', priority: '高', acceptance: '重新审查' }],
    chat: [{ role: 'user', content: '记录' }],
    sources: [{ title: '用户提供文献', author: '甲', publisher: '乙', year: 2024, doi: '10.0000/test', url: 'https://example.test/article', page: '12', material: '材料甲', parameter: '参数甲', original: '原文甲', limits: '不适用于本岛', status: '待查' }],
    usage: { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 },
    roadmap: { current: '实现阶段', next: '复核阶段', acceptance: '人工检查' }
  };
  const md = report.generate(data);
  for (const value of ['E-12', 'R-9', '日志第3步', '核对材料', '重新审查', '用户提供文献', '甲', '乙', '2024', '10.0000/test', 'https://example.test/article', '12', '材料甲', '参数甲', '原文甲', '不适用于本岛', '待查', '实现阶段', '复核阶段', '人工检查', '123', '168']) assert.ok(md.includes(value), value);
  assert.match(md, /实验过程概述[\s\S]*"step": 3/);
  assert.match(md, /"result": 0/);
  assert.match(md, /资料须核对原文及适用范围/);
  const summary = report.summarize(data);
  assert.ok(summary.facts.some(item => item.label === '研发进度'));
  assert.ok(summary.needsReview.some(item => item.type === '待研究' && item.value.reason === '材料待查'));
  assert.equal(summary.priorities.length, 1);
});

test('审查重点只取已有的未完成意见，按优先级排序，最多三条', () => {
  const reviews = [
    { id: 'low', priority: '低' }, { id: 'urgent', priority: 'P0' },
    { id: 'high', priority: '高' }, { id: 'medium', priority: '中' },
    { id: 'finished', priority: 'P0', status: '已完成' }
  ];
  const summary = report.summarize({ reviews, sources: [{ title: '已核对', status: '已核对' }] });
  assert.deepEqual(summary.priorities.map(item => item.id), ['urgent', 'high', 'medium']);
  assert.deepEqual(report.summarize({ reviews: { items: reviews } }).priorities.map(item => item.id), ['urgent', 'high', 'medium']);
  assert.match(report.generate({ reviews: { items: reviews } }), /编号：\n    urgent/);
  assert.equal(summary.needsReview.some(item => item.value.id === 'finished'), false);
  assert.equal(summary.needsReview.some(item => item.type === '科学资料'), false);
});

test('嵌套凭据、已知密钥在任意字符串中的原文及编码形式均不导出', () => {
  const secret = 'fake key/+%42';
  const encoded = encodeURIComponent(secret);
  const data = {
    config: { reviewer: { key: secret, apiKey: 'fake-key-2', Authorization: 'Bearer fake-auth-3', password: 'fake-pass-4', secret: { nested: 'fake-secret-5' }, openaiKey: 'fake-key-8', customToken: 'fake-token-9' } },
    experiment: { description: `重复 ${secret}，编码 ${encoded.toLowerCase()}`, nested: { api_key: 'fake-key-6' } },
    world: { note: 'fake-key-2 / fake-auth-3 / fake-pass-4 / fake-secret-5 / fake-key-6 / fake-key-8 / fake-token-9' },
    chat: [{ content: `已知值 ${secret}` }],
    sources: [{ title: '资料', url: `https://example.test/path?x=ok&api_key=unknown-url-secret&token=unknown-token&normal=${encoded}&page=1` }],
    usage: { prompt_tokens: 11, completion_tokens: 22, total_tokens: 33, localTokens: 44, tokenCount: 55, token: 'fake-token-7' }
  };
  const original = structuredClone(data);
  const secrets = [secret, encoded, encoded.toLowerCase(), 'fake-key-2', 'fake-auth-3', 'fake-pass-4', 'fake-secret-5', 'fake-key-6', 'fake-token-7', 'fake-key-8', 'fake-token-9', 'unknown-url-secret', 'unknown-token'];
  for (const output of [report.generate(data), report.json(data), JSON.stringify(report.sanitize(data)), JSON.stringify(report.summarize(data))]) assertNoSecrets(output, secrets);
  const clean = JSON.parse(report.json(data));
  assert.equal(clean.config.reviewer.key, undefined);
  assert.equal(clean.usage.prompt_tokens, 11);
  assert.equal(clean.usage.completion_tokens, 22);
  assert.equal(clean.usage.total_tokens, 33);
  assert.equal(clean.usage.localTokens, 44);
  assert.equal(clean.usage.tokenCount, 55);
  assert.match(clean.sources[0].url, /page=1/);
  assert.deepEqual(data, original);
});

test('清理 URL 用户信息、编码查询参数和普通文本中的授权字段', () => {
  const data = {
    text: 'https://user:fake-url-password@example.test/a?%61pi_key=fake-url-key&x=1 Authorization: Bearer fake-bearer-key',
    more: 'password="fake-quoted-password"; client_secret=fake-client-secret'
  };
  const outputs = [report.json(data), report.generate({ chat: data })];
  for (const output of outputs) assertNoSecrets(output, ['fake-url-password', 'fake-url-key', 'fake-bearer-key', 'fake-quoted-password', 'fake-client-secret']);
  assert.match(report.sanitize(data).text, /x=1/);
});

test('共享引用和循环引用不会绕过脱敏，也不会修改原始输入', () => {
  const shared = { nested: 'fake-shared-secret' };
  const data = { first: shared, config: { secret: shared }, text: 'fake-shared-secret' };
  data.self = data;
  const safe = report.sanitize(data);
  assertNoSecrets(JSON.stringify(safe), ['fake-shared-secret']);
  assert.equal(safe.self, '[循环引用]');
  assert.equal(data.first.nested, 'fake-shared-secret');
  assert.doesNotThrow(() => JSON.parse(report.json(data)));
});

test('敏感值与隐藏标记或报告固定文案相同时仍不泄露', () => {
  for (const key of ['[已隐藏]', '实验概况', '已']) {
    const data = { config: { key }, chat: ['值：' + key] };
    assertNoSecrets(report.generate(data), [key]);
    assertNoSecrets(report.json(data), [key]);
  }
});

test('来源不完整时逐项标示未提供，文本不可插入额外 Markdown 标题', () => {
  const md = report.generate({ sources: [{ title: '仅有标题\n## 伪标题', year: 0 }] });
  assert.equal([...md.matchAll(/^## /gm)].length, 20);
  assert.match(md, /作者：\n未提供/);
  assert.match(md, /年份：\n    0/);
});

function section(md, number) {
  return md.split(/^## /m).find(part => part.startsWith(number + '. '));
}

test('真实本地规则事件自动整理采集、工具、设施、物料和质量账', () => {
  const world = core.create({ seed: 1, wear: false, regeneration: false });
  for (const action of [
    { type: 'gather', material: 'stone', amount: 4000 },
    { type: 'gather', material: 'fiber', amount: 1000 },
    { type: 'knap' }, { type: 'craft', product: 'cord' },
    { type: 'build', facility: 'hearth' }, { type: 'build', facility: 'hearth' },
    { type: 'unknown_recipe' }
  ]) core.act(world, action);
  const md = report.generate({ world });
  const overview = section(md, 5), timeline = section(md, 6), flow = section(md, 9);
  assert.match(overview, /"actions": 7/);
  assert.match(overview, /"success": 6/);
  assert.match(overview, /"failed": 1/);
  assert.match(overview, /"recordedMinutes": 185/);
  assert.match(overview, /未知行动，记为待研究/);
  for (const type of ['gather', 'knap', 'craft', 'build']) assert.ok(timeline.includes('"type": "' + type + '"'));
  assert.match(section(md, 7), /unknown_recipe/);
  assert.match(section(md, 8), /hearth/);
  assert.match(flow, /"input_g": \{[\s\S]*?"stone": 8000/);
  assert.match(flow, /"waste_g": \{[\s\S]*?"debris": 400/);
  assert.match(flow, /"massBalanceByEvent"/);
  assert.ok(flow.includes('"before": ' + world.ledger.initialMass));
  assert.ok(flow.includes('"after": ' + world.ledger.currentMass));
  assert.match(flow, /不等于净消耗/);
  assert.match(flow, /不代表材料品质或真实产率/);
});

test('缺失事件、未知状态、时间和流量不被当作零或失败', () => {
  const missing = section(report.generate({ world: {} }), 5);
  assert.match(missing, /"actions": null/);
  assert.match(missing, /"success": null/);
  const md = report.generate({ world: { events: [
    { step: 1, status: 'mystery', action: { type: 'gather' }, time: { duration: 2, unit: 'hour' }, inputs: [{ material: 'wood', mass: 3 }], outputs: [], waste: [], wear: [] },
    { step: 2, status: 'success', action: { type: 'craft' }, time: { duration: 5, unit: 'min' }, inputs: [{ material: 'wood', mass: null }], outputs: [], waste: [] },
    null
  ] } });
  const overview = section(md, 5);
  assert.match(overview, /"unknown": 2/);
  assert.match(overview, /"failed": 0/);
  assert.match(overview, /"recordedMinutes": 5/);
  assert.match(overview, /"unknownDuration": 2/);
  assert.match(overview, /"incompleteFlows": 2/);
  assert.match(overview, /"wood": 3/);
  assert.match(section(md, 9), /未记录，待查/);
  assert.match(section(report.generate({ world: { events: [] } }), 5), /"actions": 0/);
  const newerActions = ['pickup', 'dig', 'assemble', 'dismantle', 'test', 'strike', 'cut', 'crush', 'grind', 'shape', 'dry', 'cool', 'heat'];
  const newer = report.generate({ world: { events: newerActions.map(type => ({ action: { type } })) } });
  for (const type of newerActions) assert.ok(section(newer, 6).includes('"type": "' + type + '"'), type);
});

test('前三项来自未处理审查，保留全部字段和状态，下一轮建议需要已有依据', () => {
  const reviews = [
    { id: 'r1', description: '首要问题', priority: '高', evidence: '第 2 步记录', suggestion: '复查第 2 步', category: '推测', status: '待研究者复核', custom: { detail: '完整审查字段' } },
    { id: 'r2', priority: '中', suggestion: '无依据建议', status: '已同意（未执行）' },
    { id: 'r3', priority: '低', basis: '第 3 步', recommendation: '重复记录', status: '待复核' },
    { id: 'r4', priority: 'P0', evidence: '旧记录', suggestion: '已拒绝建议', status: '已拒绝' },
    { id: 'r5', priority: 'P0', status: '已完成' }
  ];
  const data = { reviews, sources: [{ title: '文献', limits: '不适用于本岛', status: '待核对' }] };
  const md = report.generate(data);
  assert.deepEqual(report.summarize(data).priorities.map(x => x.id), ['r1', 'r2', 'r3']);
  assert.match(section(md, 10), /完整审查字段/);
  assert.match(section(md, 15), /已同意（未执行）/);
  assert.match(section(md, 15), /已拒绝/);
  assert.match(section(md, 12), /不适用于本岛/);
  assert.match(section(md, 17), /已同意（未执行）/);
  assert.match(section(md, 18), /复查第 2 步/);
  assert.match(section(md, 18), /重复记录/);
  assert.doesNotMatch(section(md, 18), /无依据建议|已拒绝建议/);
  assert.match(section(report.generate({ reviews: [{ suggestion: '缺少依据' }] }), 18), /下一轮实验设计待查/);
});

test('第 19 节汇总自动统计、每日手记、六阶段本局记录与结束三重点，不虚构来源', () => {
  const data = {
    autoSummary: ['进度：第 3 步', '异常：待研究 1 条', '来源：1 条待核查', '对照：本机归档 2 份', '建议：核对账目'],
    daily: [{ date: '2026-12-19', progress: '手记进度', questions: '手记问题' }],
    boundary: '自动报告为研发测试，待研究者核对',
    roadmap: { phases: [{ 阶段: '材料底板建设', 本局状态: '本局有对应行动记录' }] },
    reviews: [{ id: 'R1', description: '审查意见一', priority: 'P1', status: '待研究者复核' }],
    sources: [{ title: '资料一', status: '待核查' }]
  };
  const md = report.generate(data), s19 = section(md, 19);
  for (const value of ['第 3 步', '待研究 1 条', '待核查', '本机归档 2 份', '手记进度', '手记问题', '材料底板建设', '研发测试', '审查意见一', '一 最值得关注的三条意见', '二 本局自动统计要点', '三 尚需研究者决定']) assert.ok(s19.includes(value), value);
  assert.match(section(report.generate(), 19), /未提供自动统计/);
  assert.match(section(report.generate(), 19), /实验尚未结束或记录不足，待查/);
});

test('本机归档显示版本和参数差异、缺失及因果限制并递归脱敏', () => {
  const world = { version: 'v1', config: { seed: 1 }, events: [{ status: 'success', time: { duration: 5, unit: 'min' }, inputs: [], outputs: [], waste: [], wear: [] }] };
  const data = { experiment: { id: 'current' }, world, config: { model: 'A' }, credentials: { apiKey: 'archive-secret-value' }, archives: [
    { id: 'same', world: structuredClone(world), settings: { model: 'A' } },
    { id: 'different', world: { ...world, version: 'v2', config: { seed: 2 } }, settings: { model: 'B', note: 'archive-secret-value' } },
    { id: 'missing', world: { events: [] } }
  ] };
  const compare = section(report.generate(data), 16);
  for (const value of ['current', 'same', 'different', 'missing', 'v1', 'v2', '已记录版本和参数相同', '版本或参数不同', '版本或参数缺失，待查', '不能直接作因果推断']) assert.ok(compare.includes(value), value);
  assertNoSecrets(compare, ['archive-secret-value']);
  assertNoSecrets(report.json(data), ['archive-secret-value']);
  assert.match(section(report.generate({ world }), 16), /本机归档未提供/);
});

test('第 4 节纳入产物目录，配方与产率标为模拟设定', () => {
  const md = report.generate({ products: { fish_trap: { name: '编织鱼笼', inputs: { vine: 1600 }, amount: 1200, waste: 400, time: 55, note: '虚构编织设定' } } });
  const s4 = section(md, 4);
  assert.match(s4, /产物目录/);
  assert.match(s4, /模拟设定，非现实工艺/);
  assert.match(s4, /编织鱼笼/);
  assert.match(s4, /vine 1600|虚构编织设定/);
  assert.match(section(report.generate(), 4), /未提供产物目录/);
});

test('第 20 节记录产物设计、双方立场与定稿状态，不替双方拍板', () => {
  const data = {
    crafting: [{ id:'woven_fish_trap', name:'编织鱼笼', inputs:{ vine:1600 }, amount:1200, waste:400, time:55, status:'已定稿', researcher:'研究员已确认', reviewer:'审查员已确认', judgeOpinion:'建议核对原料来源', checkSummary:'无结算阻断项' }],
    products: { woven_fish_trap: { name:'编织鱼笼', inputs:{ vine:1600 }, amount:1200, waste:400, time:55 } }
  };
  const s20 = section(report.generate(data), 20);
  for (const w of ['编织鱼笼', '已定稿', '研究员已确认', '审查员已确认', '建议核对原料来源', '共同决定', '系统只给检查意见', '不替双方拍板']) assert.ok(s20.includes(w), w);
  assert.match(section(report.generate(), 20), /未提供产物设计记录/);
});
