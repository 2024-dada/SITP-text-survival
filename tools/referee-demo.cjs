/* 用真实大模型演示几条裁决（花一点钱）：
   $env:DEEPSEEK_API_KEY="..." ; node tools/referee-demo.cjs [模型名，默认 deepseek-chat] [--out 文件.json]
   每条意图请一次裁判，打印“AI 原始回答 → 程序按硬上限截过之后”的结果。Key 只从环境变量读，不写进任何文件。 */
'use strict';
const fs = require('fs');
const G = require('./sim-load.cjs')(), P = G.SimPolicies, F = G.SimReferee;
const key = process.env.DEEPSEEK_API_KEY;
if (!key) { console.error('没有设置 DEEPSEEK_API_KEY'); process.exit(1); }
const args = process.argv.slice(2), outIdx = args.indexOf('--out'), out = outIdx >= 0 ? args[outIdx + 1] : null;
const model = args.find((a, i) => !a.startsWith('--') && i !== outIdx + 1) || 'deepseek-chat';
const INTENTS = [
  '用椰壳和布做一个太阳能蒸馏器',
  '用草叶纤维和枯木编一个捕鱼笼',
  '用枯木和纤维在树林边搭一个能挡雨的斜顶棚子',
  '把石块互相敲打，磨出一把锋利的石片刀',
  '下雨的时候用大叶子把雨水接到嘴里喝',
  '用编好的捕鱼笼在礁岸退潮时捕鱼',
  '把椰果打开喝椰子水',
  '用钢丝做陷阱抓山羊'
];
(async () => {
  const call = P.makeCaller({ endpoint: 'https://api.deepseek.com/v1/chat/completions', apiKey: key, model, maxTokens: 600, temperature: 0 });
  const ref = F.makeReferee(call), crafts = {}, rows = [];
  let tokens = 0;
  for (const intent of INTENTS) {
    const { raw, usage } = await ref(intent, crafts);
    tokens += ((usage && usage.prompt_tokens) || 0) + ((usage && usage.completion_tokens) || 0);
    const n = F.normalize(raw, intent, crafts);
    if (n.feasible && n.makes && !crafts[n.makes.name]) crafts[n.makes.name] = { kg: n.makes.kg, shelter: n.makes.shelter };
    rows.push({ intent, raw, ruling: n });
    console.log(`\n【${intent}】\n  AI 原始：${JSON.stringify(raw)}\n  截后：${n.feasible ? '可行' : '不可行（' + n.reason + '）'}；${n.hours}h、${n.met}MET、${F.WHERE[n.where]}、成功率${n.success}、受伤${n.injury_risk}` +
      `${Object.keys(n.consumes).length ? '、消耗' + JSON.stringify(n.consumes) : ''}${n.tools.length ? '、工具' + JSON.stringify(n.tools) : ''}${n.makes ? '、做出' + JSON.stringify(n.makes) : ''}${n.water ? '、得水' + n.water.L + 'L' : ''}${n.harvest ? '、采' + JSON.stringify(n.harvest) : ''}\n  被截：${n.clamped.join('；') || '无'}`);
  }
  console.log(`\n共 ${INTENTS.length} 次请求，约 ${tokens} tokens（模型 ${model}）`);
  if (out) fs.writeFileSync(out, JSON.stringify({ model, date: new Date().toISOString().slice(0, 10), tokens, rows }, null, 2));
})().catch(e => { console.error(e.message || e); process.exit(1); });
