/* 在 Node 里载入岛屿模型与多人模拟（供检查脚本和命令行批量实验使用）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
module.exports = function load() {
  const ROOT = path.resolve(__dirname, '..');
  const ctx = { atob: globalThis.atob, console, fetch: globalThis.fetch, URL, setTimeout, clearTimeout }; vm.createContext(ctx); ctx.window = ctx; ctx.globalThis = ctx;
  for (const f of ['data.js', 'model.js', 'sim/vendor/tide-predictor.js', 'sim/weather-skills.js', 'sim/weather-lookup.js', 'sim/weather-data.js', 'sim/weather-boundary.js', 'sim/weather-local.js', 'observation.js', 'sim/rules.js', 'sim/body_v1_core.js', 'sim/character.js', 'sim/body.js', 'sim/params.js', 'sim/result.js', 'sim/engine.js', 'sim/effects.js', 'sim/referee.js', 'sim/policies.js', 'sim/experiment.js', 'sim/review.js', 'sim/lives.js', 'sim/batchrun.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  return ctx;
};
