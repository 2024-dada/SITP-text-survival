/* 命令行批量实验：node tools/run-batch.cjs [种子范围] [天数] [输出目录]
   例：node tools/run-batch.cjs 1-20 10 out
   分组固定为 multi.html 默认的 5 组；输出每人结果、按策略汇总与逐小时时间线三个 CSV。 */
'use strict';
const fs = require('fs'), path = require('path');
const ctx = require('./sim-load.cjs')();
const [range = '1-10', days = '10', outDir = 'batch-out'] = process.argv.slice(2);
const m = range.match(/^(\d+)-(\d+)$/); const seeds = m ? Array.from({ length: +m[2] - +m[1] + 1 }, (_, i) => +m[1] + i) : range.split(',').map(Number);
const groups = [['passive'], ['wanderer'], ['forager'], ['builder'], ['forager', 'cooperative', 'builder']];
(async () => {
  const t0 = Date.now();
  const out = await ctx.SimExperiment.runBatch({ seeds, groups, hours: +days * 24 }, n => process.stdout.write(`\r${n}/${seeds.length * groups.length}`));
  fs.mkdirSync(outDir, { recursive: true });
  const E = ctx.SimEngine, agg = ctx.SimExperiment.aggregate(out.rows);
  fs.writeFileSync(path.join(outDir, 'results.csv'), E.toCSV(out.rows));
  fs.writeFileSync(path.join(outDir, 'summary.csv'), E.toCSV(agg));
  fs.writeFileSync(path.join(outDir, 'timeline.csv'), E.toCSV(out.timelines));
  console.log(`\n完成 ${out.rows.length} 人次，用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒；规则版本 ${ctx.SimRules.version}`);
  console.table(agg);
})();
