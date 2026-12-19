'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const D = require('./provider-detect.js');

test('浏览器全局与 Node 模块导出一致', () => {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('./provider-detect.js'), 'utf8'), ctx);
  for (const k of ['PROVIDERS', 'CATALOG', 'detect', 'suggest', 'byId', 'attach']) assert.equal(typeof ctx.ProviderDetect[k], typeof D[k]);
});

test('可区分前缀识别到官方文档给出的兼容地址', () => {
  const cases = [
    ['sk-or-v1-abc123def456', 'openrouter', 'https://openrouter.ai/api/v1'],
    ['gsk_abcdef123456', 'groq', 'https://api.groq.com/openai/v1'],
    ['mgk_abcdef123456', 'modelgo', 'https://api.modelgo.ai/v1'],
    ['sk-ant-api03-abcdefghijklmnop', 'anthropic', 'https://api.anthropic.com/v1'],
    ['sk-proj-abcdefghijklmnopqrstuvwxyz123456', 'openai', 'https://api.openai.com/v1'],
    ['AIza' + 'A'.repeat(35), 'google', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['sk-kimi-abcdef123456', 'moonshot', 'https://api.moonshot.cn/v1'],
    ['a1b2c3d4e5f6a7b8.0123456789abcdef01', 'zhipu', 'https://open.bigmodel.cn/api/paas/v4'],
    ['sk-' + 'a'.repeat(32), 'dashscope', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
    ['xai-' + 'A'.repeat(24), 'xai', 'https://api.grok.com/v1'],
    ['hf_' + 'a'.repeat(30), 'huggingface', 'https://router.huggingface.co/v1'],
    ['nvapi-' + 'A'.repeat(28), 'nvidia', 'https://integrate.api.nvidia.com/v1'],
    ['r8_' + 'a'.repeat(28), 'replicate', 'https://api.replicate.com/v1']
  ];
  for (const [key, id, base] of cases) {
    const hit = D.detect(key);
    assert.equal(hit && hit.id, id, key);
    assert.equal(hit.base, base, key);
    assert.ok(!hit.ambiguous, key + ' 不应标为不确定');
  }
});

test('裸 sk- 兜底 DeepSeek 并标为不确定，不误判为同济/OpenAI', () => {
  const hit = D.detect('sk-abcdefghijklmnopqrst');
  assert.equal(hit.id, 'deepseek');
  assert.equal(hit.base, 'https://api.deepseek.com/v1');
  assert.equal(hit.ambiguous, true);
  assert.match(D.suggest('sk-abcdefghijklmnopqrst').note, /分不出|DeepSeek|同济/);
});

test('同济复选框无条件优先，覆盖任何 sk- 混淆', () => {
  for (const key of ['sk-abcdefghijklmnopqrst', 'sk-or-v1-abc123def456', 'sk-proj-abcdefghijklmnopqrstuvwxyz123456', '随便什么key']) {
    const hit = D.detect(key, { tongji: true });
    assert.equal(hit.id, 'tongji');
    assert.equal(hit.base, 'https://agi.tongji.edu.cn/v1');
    assert.equal(hit.forced, true);
  }
});

test('无法识别或空 Key 不猜测、不返回地址', () => {
  for (const key of ['', '   ', 'abc', '123456', 'Bearer xyz']) assert.equal(D.detect(key), null, key);
  assert.equal(D.suggest(''), null);
});

test('前缀匹配严格：长度不足或含非法字符不误识别', () => {
  assert.equal(D.detect('sk-or-v1-'), null);
  assert.equal(D.detect('gsk_'), null);
  assert.equal(D.detect('sk-ant-'), null);
  assert.equal(D.detect('AIza' + 'A'.repeat(10)), null);
});

test('服务商目录覆盖主流国外与中转站，均可一键取到官方兼容地址', () => {
  const required = ['openai', 'anthropic', 'google', 'xai', 'mistral', 'together', 'fireworks', 'cerebras', 'sambanova', 'nvidia', 'huggingface', 'replicate', 'cohere', 'openrouter', 'groq', 'siliconflow', 'deepseek', 'zhipu', 'dashscope', 'moonshot', 'minimax', 'tongji'];
  const ids = D.CATALOG.map(p => p.id);
  for (const id of required) assert.ok(ids.includes(id), '目录缺少 ' + id);
  for (const p of D.CATALOG) {
    assert.ok(/^https:\/\//.test(p.base), p.id + ' 地址不是 https');
    assert.ok(p.name && p.region, p.id + ' 缺少名称或地区');
    assert.equal(D.byId(p.id).base, p.base, p.id);
  }
  assert.equal(D.byId('not-exist'), null);
  // 前缀认不出的服务商：目录能选到地址，但 detect 不会瞎猜
  assert.equal(D.detect('some-random-no-prefix-key'), null);
  assert.equal(D.byId('mistral').base, 'https://api.mistral.ai/v1');
  assert.equal(D.byId('together').base, 'https://api.together.ai/v1');
});

test('suggest 返回不可变副本，改动结果不污染服务商表', () => {
  const s = D.suggest('sk-or-v1-abc123def456');
  s.models.push('hacked');
  s.base = 'changed';
  assert.equal(D.detect('sk-or-v1-abc123def456').base, 'https://openrouter.ai/api/v1');
  assert.equal(D.detect('sk-or-v1-abc123def456').models.length, 0);
});
