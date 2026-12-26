'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const AI = require('./ai.js');

const base = 'https://example.invalid/v1';
const config = { base, key: 'secret-test-key', model: 'test-model' };
const messages = [{ role: 'user', content: '你好' }];
const reply = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const completion = (text = '你好', extra = {}) => ({ choices: [{ message: { content: text } }], ...extra });

function mock(data, status = 200) {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return reply(data, status); };
  return { fetch, calls };
}

test('浏览器全局与 Node 模块均导出接口', () => {
  const context = vm.createContext({ URL, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(require.resolve('./ai.js'), 'utf8'), context);
  for (const name of ['models', 'chat', 'parseAction', 'survivorSystemPrompt', 'reviewerSystemPrompt', 'reviewerOnboarding']) {
    assert.equal(typeof AI[name], 'function');
    assert.equal(typeof context.LabAI[name], 'function');
  }
});

test('模型列表保留 /v1、去除尾斜杠并只发送一次请求', async () => {
  const fake = mock({ data: [{ id: 'model-a' }, { id: 'model-b' }] });
  const states = [];
  const result = await AI.models({ ...config, base: base + '///' }, { fetch: fake.fetch, onStatus: s => states.push(s) });
  assert.deepEqual(result, ['model-a', 'model-b']);
  assert.deepEqual(states, ['start', 'success']);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].url, base + '/models');
  assert.equal(fake.calls[0].init.headers.Authorization, 'Bearer ' + config.key);
  assert.equal(fake.calls[0].init.redirect, 'error');
});

test('对话透传参数和用量，不重复追加 /v1', async () => {
  const fake = mock(completion('结果', { model: 'model-real', usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } }));
  const result = await AI.chat({ ...config, temperature: 0, maxTokens: 100 }, messages, { fetch: fake.fetch });
  assert.deepEqual(result, { text: '结果', usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 }, model: 'model-real' });
  assert.equal(fake.calls[0].url, base + '/chat/completions');
  assert.deepEqual(JSON.parse(fake.calls[0].init.body), { model: 'test-model', messages, stream: false, temperature: 0, max_tokens: 100 });
  assert.equal(fake.calls.length, 1);
});

test('缺少用量保持未知，只有已知输入输出时才计算总量', async () => {
  const unknown = await AI.chat(config, messages, { fetch: mock(completion()).fetch });
  assert.deepEqual(unknown.usage, { prompt_tokens: null, completion_tokens: null, total_tokens: null });
  const known = await AI.chat(config, messages, { fetch: mock(completion('x', { usage: { prompt_tokens: 3, completion_tokens: 2 } })).fetch });
  assert.equal(known.usage.total_tokens, 5);
});

test('DeepSeek、同济、本地使用各自的思考开关', async () => {
  for (const [server, expected] of [
    ['https://api.deepseek.com/v1', { thinking: { type: 'disabled' } }],
    ['https://agi.tongji.edu.cn/v1', { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } }],
    ['http://127.0.0.1:11434/v1', { think: false }]
  ]) {
    const fake = mock(completion());
    await AI.chat({ ...config, base: server, thinking: false }, messages, { fetch: fake.fetch });
    const actual = JSON.parse(fake.calls[0].init.body);
    for (const [k, v] of Object.entries(expected)) assert.deepEqual(actual[k], v);
  }
  const fake = mock(completion());
  await AI.chat({ ...config, base: 'https://api.deepseek.com/v1', thinking: true }, messages, { fetch: fake.fetch });
  assert.deepEqual(JSON.parse(fake.calls[0].init.body).thinking, { type: 'enabled' });
});

test('允许本机 HTTP 与远端 HTTPS，但阻止所有其他明文 HTTP', async () => {
  for (const address of ['http://localhost:11434/v1', 'http://127.0.0.1:11434/v1', 'http://[::1]:11434/v1', 'https://example.invalid/v1']) {
    assert.deepEqual(await AI.models({ base: address }, { fetch: mock({ data: [] }).fetch }), []);
  }
  for (const address of ['http://192.168.1.1/v1', 'http://localhost.example.invalid/v1', 'http://localhost.evil.invalid/v1', 'http://[::2]/v1', 'ftp://localhost/v1']) {
    let calls = 0;
    await assert.rejects(AI.models({ base: address }, { fetch: () => { calls++; } }), { code: 'INSECURE_URL' });
    assert.equal(calls, 0);
  }
});

test('拒绝 URL 用户信息、查询参数、片段及无效地址', async () => {
  for (const address of ['https://user:password@example.invalid/v1', 'https://example.invalid/v1?key=x', 'https://example.invalid/v1#x', 'not-a-url']) {
    await assert.rejects(AI.models({ base: address }, { fetch: mock({ data: [] }).fetch }), { code: 'INVALID_URL' });
  }
});

test('密钥不能放进模型地址路径', async () => {
  let calls = 0;
  await assert.rejects(AI.models({ ...config, base: 'https://example.invalid/' + config.key }, { fetch: () => { calls++; } }), { code: 'INVALID_URL' });
  assert.equal(calls, 0);
});

test('HTTP 错误保留服务细节和状态，密钥出现多次时全部隐藏且不重试', async () => {
  const fake = mock({ error: { message: 'bad secret-test-key / secret-test-key' } }, 401);
  const states = [];
  await assert.rejects(AI.chat(config, messages, { fetch: fake.fetch, onStatus: s => states.push(s) }), error => {
    assert.equal(error.code, 'HTTP_ERROR');
    assert.equal(error.status, 401);
    assert.match(error.message, /HTTP 401/);
    assert.match(error.message, /bad/);
    assert.doesNotMatch(error.message, /secret-test-key/);
    return true;
  });
  assert.deepEqual(states, ['start', 'error']);
  assert.equal(fake.calls.length, 1);
});

test('百分号编码中的不同大小写也不会泄漏密钥', async () => {
  const special = 'fake key/+x';
  const encoded = encodeURIComponent(special).toLowerCase();
  const fake = mock({ error: { message: 'blocked ' + encoded } }, 401);
  await assert.rejects(AI.chat({ ...config, key:special }, messages, { fetch:fake.fetch }), e => {
    assert.equal(e.message.includes(encoded), false);
    return true;
  });
});

test('网络错误提示 CORS，且脱敏网络异常', async () => {
  const fetch = async () => { throw new TypeError('blocked secret-test-key'); };
  await assert.rejects(AI.chat(config, messages, { fetch }), error => {
    assert.equal(error.code, 'NETWORK_ERROR');
    assert.match(error.message, /CORS/);
    assert.doesNotMatch(error.message, /secret-test-key/);
    return true;
  });
});

test('服务反射密钥时模型列表、正文和模型名均不返回密钥', async () => {
  const list = await AI.models(config, { fetch: mock({ data: [{ id: config.key }] }).fetch });
  assert.doesNotMatch(JSON.stringify(list), /secret-test-key/);
  const result = await AI.chat(config, messages, { fetch: mock(completion('值 ' + config.key, { model: config.key })).fetch });
  assert.doesNotMatch(JSON.stringify(result), /secret-test-key/);
});

test('不合法的响应不会报告成功', async () => {
  const states = [];
  await assert.rejects(AI.models(config, { fetch: mock({ wrong: [] }).fetch, onStatus: s => states.push(s) }), { code: 'INVALID_RESPONSE' });
  assert.deepEqual(states, ['start', 'error']);
  await assert.rejects(AI.chat(config, messages, { fetch: mock({ choices: [] }).fetch }), { code: 'INVALID_RESPONSE' });
  await assert.rejects(AI.chat(config, messages, { fetch: async () => ({ ok: true, json: async () => { throw Error('bad'); } }) }), { code: 'INVALID_RESPONSE' });
});

test('超时会中断请求，状态和错误明确', async () => {
  const states = [];
  let signal;
  await assert.rejects(AI.chat(config, messages, { timeoutMs: 10, onStatus: s => states.push(s), fetch: (_url, init) => {
    signal = init.signal;
    return new Promise(() => {});
  } }), { code: 'TIMEOUT' });
  assert.equal(signal.aborted, true);
  assert.deepEqual(states, ['start', 'timeout']);
});

test('读取响应正文时也可超时', async () => {
  await assert.rejects(AI.models(config, { timeoutMs: 10, fetch: async () => ({ ok: true, json: () => new Promise(() => {}) }) }), { code: 'TIMEOUT' });
});

test('取消生效且不会泄露 AbortSignal 的自定义原因', async () => {
  const controller = new AbortController(), states = [];
  let signal;
  const request = AI.chat(config, messages, { signal: controller.signal, onStatus: s => states.push(s), fetch: (_url, init) => {
    signal = init.signal;
    return new Promise(() => {});
  } });
  controller.abort('secret-test-key');
  await assert.rejects(request, error => error.code === 'ABORTED' && !error.message.includes(config.key));
  assert.equal(signal.aborted, true);
  assert.deepEqual(states, ['start', 'cancelled']);
});

test('已取消和开始状态回调中取消都不会发送请求', async () => {
  const first = new AbortController(); first.abort();
  let calls = 0;
  await assert.rejects(AI.models(config, { signal: first.signal, fetch: () => { calls++; } }), { code: 'ABORTED' });
  const second = new AbortController();
  await assert.rejects(AI.models(config, { signal: second.signal, onStatus: s => { if (s === 'start') second.abort(); }, fetch: () => { calls++; } }), { code: 'ABORTED' });
  assert.equal(calls, 0);
});

test('状态回调自身抛错不影响网络结果', async () => {
  assert.deepEqual(await AI.models(config, { fetch: mock({ data: [] }).fetch, onStatus: () => { throw Error('UI'); } }), []);
});

test('仅解析完整 JSON 对象，支持纯代码块包裹，不虚构行动', () => {
  assert.deepEqual(AI.parseAction('{"action":{"type":"rest"}}'), { value: { action: { type: 'rest' } }, error: null });
  assert.deepEqual(AI.parseAction('```json\n{"action":{"type":"observe"}}\n```'), { value: { action: { type: 'observe' } }, error: null });
  for (const input of ['', '   ', null, '文字', '{"action":', '前缀 {"action":"rest"}', '[]', 'null']) {
    const result = AI.parseAction(input);
    assert.equal(result.value, null);
    assert.equal(typeof result.error, 'string');
  }
});

test('提示词区分预训练和隐藏信息，审查只读并要求实验 ID 与步号', () => {
  const survivor = AI.survivorSystemPrompt(), reviewer = AI.reviewerSystemPrompt();
  assert.match(survivor, /预训练/);
  assert.match(survivor, /不要.*泄露/);
  assert.match(reviewer, /只读/);
  for (const word of ['事实', '推测', '模拟', '待查', 'experimentId', 'step', '不得伪造来源']) assert.ok(reviewer.includes(word));
});

test('审查员认识环节说明覆盖 crafting 全套配置与模拟环境设置', () => {
  const guide = AI.reviewerOnboarding();
  assert.match(AI.freeGuide(),/只读编织垫范例.*浅红色.*进入创作/);
  assert.match(AI.freeGuide(),/多轮对话持续带最新完整参数/);
  for (const word of ['认识环节', 'Olorua Crafting', '模拟设定', 'camp', 'grove', 'quarry', '质量账', 'LabCrafting v1.2.0', 'inputs', 'amount', 'waste', 'time', 'tool', 'facility', '配方检查', '正式实验', 'toSource', '已定稿', '内置 12 种产物', '只读', 'kind', 'unit', 'op', 'needs', 'met', 'success', 'injury', '自动提取并直接填入创造表单']) assert.ok(guide.includes(word), word);
});

test('Kimi 官方、同济和中转模型不传固定温度或禁用推理参数', async () => {
  for (const [base,model] of [['https://api.moonshot.cn/v1','kimi-k3.1-pro'],['https://api.moonshot.ai/v1','alias'],['https://agi.tongji.edu.cn/v1','Kimi-K3.1-Pro'],['https://example.invalid/v1','moonshotai/kimi-k2.5']]) {
    const fake=mock(completion('连接成功'));
    await AI.chat({...config,base,model,temperature:0.3,thinking:false},messages,{fetch:fake.fetch});
    const body=JSON.parse(fake.calls[0].init.body);
    for (const key of ['temperature','reasoning_effort','chat_template_kwargs']) assert.ok(!(key in body));
  }
});

test('思考模型不传过小的 max_tokens，且所有提示词不强制限制100字以内', async () => {
  const kimiSmall = mock(completion('ok'));
  await AI.chat({ ...config, base: 'https://api.moonshot.cn/v1', model: 'kimi-k2.5', maxTokens: 1000 }, messages, { fetch: kimiSmall.fetch });
  assert.equal('max_tokens' in JSON.parse(kimiSmall.calls[0].init.body), false);

  const thinkSmall = mock(completion('ok'));
  await AI.chat({ ...config, base: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner', thinking: true, maxTokens: 1000 }, messages, { fetch: thinkSmall.fetch });
  assert.equal('max_tokens' in JSON.parse(thinkSmall.calls[0].init.body), false);

  const thinkLarge = mock(completion('ok'));
  await AI.chat({ ...config, base: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner', thinking: true, maxTokens: 16000 }, messages, { fetch: thinkLarge.fetch });
  assert.equal(JSON.parse(thinkLarge.calls[0].init.body).max_tokens, 16000);

  for (const text of [AI.survivorSystemPrompt(), AI.designGuide(), AI.discussionGuide(), AI.reviewerSystemPrompt()]) {
    assert.equal(/100\s*字/.test(text), false, '仍残留100字正文限制：' + text);
  }
});

test('审查员可从任意搭法设计功能对照，未知参数不以猜测代填',()=>{
  const guide=AI.verificationGuide(require('./verification.js'));
  for(const phrase of ['不要求配方','未知参数填 null','测量方法','单位须匹配','物理关系']) assert.ok(guide.includes(phrase));
  assert.match(AI.freeGuide(),/功能验证/);
});
