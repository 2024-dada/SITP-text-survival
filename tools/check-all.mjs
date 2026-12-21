/* 一键离线检查：按顺序跑完所有不需要浏览器、不联网、不花钱的测试；任一组失败最后退出码 1。
   运行：node tools/check-all.mjs（需要 Node 22+，零依赖，Windows / macOS / Linux 都能跑）
   浏览器类检查（需要本机 Chrome/Edge，不进这里）：
     node tools/multi-browser-check.mjs
     node tools/story-check.mjs
     node crafting/browser.test.mjs
     node tools/online-observation-check.mjs（联网检查线上 GitHub Pages） */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const steps = [
  ['模拟引擎检查 sim-check', ['tools/sim-check.js']],
  ['裁判基结算检查 referee-check', ['tools/referee-check.js']],
  ['统一结果记录检查 result-check', ['tools/result-check.js']],
  ['六向观测检查 observation-check', ['tools/observation-check.js']],
  ['天气技能检查 weather-skills-check', ['tools/weather-skills-check.cjs']],
  ['Crafting 单元测试', ['--test', 'crafting/core.test.js', 'crafting/ai.test.js', 'crafting/materials.test.js', 'crafting/crafting.test.js', 'crafting/report.test.js']],
  ['A 校验器测试 validator', ['--test', 'crafting/shared/validate.test.mjs']],
  ['B 校验器测试 validate', ['--test', 'crafting/shared/validate.test.js']],
  ['查重三档测试 dedupe', ['--test', 'crafting/shared/dedupe.test.js']],
  ['查重补缺界面测试 dedup-ui', ['--test', 'crafting/dedup-ui.test.js']],
  ['候选批次校验 validate-candidates', ['tools/validate-candidates.mjs']],
  ['引擎副本试玩测试 crafting-trial', ['--test', 'tools/crafting-trial.test.cjs']],
  ['服务商识别测试 provider-detect', ['provider-detect.test.js']]
];

const t0 = Date.now();
let failed = 0;
for (const [name, args] of steps) {
  console.log('\n=== ' + name + ' ===');
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  if (r.error) { console.error(name + ' 启动失败：' + r.error.message); failed++; continue; }
  if (r.status !== 0) { console.error(name + ' 失败（退出码 ' + r.status + '）'); failed++; }
  else console.log('通过：' + name);
}
console.log('\n========== 结果 ==========');
console.log(failed ? ('共 ' + steps.length + ' 组，失败 ' + failed + ' 组') : ('全部 ' + steps.length + ' 组通过'));
console.log('用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
process.exitCode = failed ? 1 : 0;
