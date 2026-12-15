/* 命令行跑一局含 AI 求生者的多人实验（不经过网页）。
   Key 只从环境变量读取，不写进任何文件或输出。
   Windows PowerShell：
     $env:OLORUA_API_KEY="你的Key"; node tools/run-ai.cjs
   可选环境变量：OLORUA_BASE_URL（默认 https://api.deepseek.com/v1）、OLORUA_MODEL（默认 deepseek-chat）、
   OLORUA_DAYS（默认 1）、OLORUA_SEED（默认 42）、OLORUA_OUT（默认 ai-run-out）、OLORUA_IMPROVISE=1（允许自由行动，AI 裁判 referee-v1）、OLORUA_THINKING=0（不让模型先思考，默认思考）。
   阵容固定为网页上的“3 AI + 2 对照”预设。输出：存档 JSON（可在 multi.html 载入）、决策记录 JSON、每人结果 CSV。 */
'use strict';
const fs = require('fs'), path = require('path');
const ctx = require('./sim-load.cjs')();
const E = ctx.SimEngine, P = ctx.SimPolicies;
const key = (process.env.OLORUA_API_KEY || '').trim();
if (!key) { console.error('请先设置环境变量 OLORUA_API_KEY'); process.exit(2); }
const base = (process.env.OLORUA_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const model = process.env.OLORUA_MODEL || 'deepseek-chat';
const days = Number(process.env.OLORUA_DAYS || 1), seed = Number(process.env.OLORUA_SEED || 42);
const out = process.env.OLORUA_OUT || 'ai-run-out';
const improvise = process.env.OLORUA_IMPROVISE === '1', thinking = process.env.OLORUA_THINKING !== '0';   // v7.9.3：默认让模型先思考，OLORUA_THINKING=0 关
const survivors = [['阿岩', 'ai', '谨慎，先找水源和遮蔽，再考虑食物'], ['小林', 'ai', '外向，喜欢和别人合作、分享发现'], ['海生', 'ai', '大胆，愿意走远探索'], ['对照-觅食', 'forager', ''], ['对照-原地', 'passive', '']]
  .map(([name, st, persona]) => ({ name, strategy: st === 'ai' ? 'forager' : st, ai: st === 'ai', persona }));
const usage = { calls: 0, prompt: 0, completion: 0, errors: 0, streak: 0 };
(async () => {
  const world = E.create({ seed, maxHours: days * 24, survivors });
  const pol = P.llmPolicy({ endpoint: base + '/chat/completions', apiKey: key, model, maxTokens: 800, historyTurns: 4, improvise, thinking,
    onCall: (s, u, err) => { usage.calls += u.calls; usage.prompt += u.prompt_tokens; usage.completion += u.completion_tokens; if (err) { usage.errors++; usage.streak++; if (usage.streak >= 5) { console.error('\n模型连续 5 次调用失败，已停止（避免白白继续）：' + String(err.message || err).replace(key, '***') + '\n请检查 Key、Base URL、模型名和网络。'); process.exit(1); } } else usage.streak = 0; } });
  const rule = P.rulePolicy(world);
  const decide = (s, p, c) => s.ai ? pol(s, p, c) : rule(s, p, c);
  const t0 = Date.now();
  await E.runUntil(world, decide, days * 24, w => { if (w.island.hour % 1 === 0) process.stdout.write(`\r模拟第 ${w.island.hour} 小时 · 模型调用 ${usage.calls} 次 · 失败改规则 ${usage.errors} 次   `); });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `world-seed${seed}.json`), E.serialize(world));
  fs.writeFileSync(path.join(out, `decisions-seed${seed}.json`), JSON.stringify({ kind: 'olorua-multi-decisions', seed, maxHours: world.config.maxHours, rules_version: world.rules_tag || ctx.SimRules.version, model, survivors, referee: world.referee || null, decisions: world.decisions }, null, 1));
  fs.writeFileSync(path.join(out, `summary-seed${seed}.csv`), E.toCSV(world.survivors.map(s => ({ seed, model, ai: s.ai, ...E.survivorSummary(world, s) }))));
  console.log(`\n完成：${((Date.now() - t0) / 1000).toFixed(0)} 秒；调用 ${usage.calls} 次，输入 ${usage.prompt} / 输出 ${usage.completion} tokens；结果在 ${out}${path.sep}`);
  for (const s of world.survivors) console.log(`${s.name}${s.ai ? '(AI)' : ''}：${s.body.alive ? '存活' : '死亡-' + s.body.death_cause}，走 ${Math.round(s.stats.distance_m)} m，口渴 ${ctx.SimBody.thirst(s.body)}，饥饿 ${ctx.SimBody.hunger(s.body)}，笔记 ${(s.memory.notes || []).length} 条`);
})().catch(e => { console.error('出错：' + String(e.message || e).replace(key, '***')); process.exit(1); });
