/* 候选物品校验器命令行入口。运行：node tools/validate-candidates.mjs
   校验 crafting/shared/candidates/ 下所有批次的 JSON；错误清零才算通过，警告只列出不拦截。
   与 Crafting 浏览器端共用 crafting/shared/validate.js 的同一份逻辑。
   注意：批次是累计的（后面的批次可以引用前面批次定义的物品），所以这里把所有批次的条目合并成
   一张清单交给 validate()，跨批次重复编号、循环依赖、物品有没有人用都能一起查出来。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = path.join(ROOT, 'crafting', 'shared');
const validator = require(path.join(SHARED, 'validate.js'));
const catalog = JSON.parse(fs.readFileSync(path.join(SHARED, 'catalog.json'), 'utf8'));
const ranges = JSON.parse(fs.readFileSync(path.join(SHARED, 'ranges.json'), 'utf8'));
const dir = path.join(SHARED, 'candidates');

const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort() : [];
const all = [], fileOf = {};
let totalErrors = 0, totalWarnings = 0;
const fileCount = {};
for (const f of files) {
  const raw = fs.readFileSync(path.join(dir, f), 'utf8');
  let batch;
  try { batch = JSON.parse(raw); }
  catch (e) { console.log('  FAIL ' + f + '：JSON 解析失败 ' + e.message); totalErrors++; continue; }
  if (batch && batch.status === '已并入主站') { console.log('[已并入] ' + f + '（跳过候选撞号校验）'); continue; }
  const entries = Array.isArray(batch) ? batch : (Array.isArray(batch.entries) ? batch.entries : [batch]);
  fileCount[f] = entries.length;
  for (const e of entries) {
    if (e && typeof e === 'object') {
      all.push(e);
      if (e.id) fileOf['基 ' + e.id] = f;
      if (e.item) for (const k of Object.keys(e.item)) fileOf[k] = f;
    }
  }
}
const rep = validator.validate(all, catalog, ranges);
totalErrors += rep.errors.length; totalWarnings += rep.warnings.length;

const where = at => fileOf[at] ? '（' + fileOf[at] + '）' : '';
for (const f of files) {
  const errs = rep.errors.filter(e => (fileOf[e.at] || '') === f).length;
  const warns = rep.warnings.filter(w => (fileOf[w.at] || '') === f).length;
  console.log('[' + (errs ? '不通过' : '通过') + '] ' + f + '（' + (fileCount[f] || 0) + ' 条，错误 ' + errs + '，警告 ' + warns + '）');
}
for (const e of rep.errors) console.log('  错误 ' + (e.at ? '(' + e.at + ')' + where(e.at) + ' ' : '') + e.message);
for (const w of rep.warnings) console.log('  警告 ' + (w.at ? '(' + w.at + ')' + where(w.at) + ' ' : '') + w.message);
console.log('\n候选校验：检查 ' + files.length + ' 个批次、' + all.length + ' 条；错误 ' + totalErrors + '，警告 ' + totalWarnings);
if (!files.length) console.log('（candidates/ 暂无批次 JSON；B 任务跑第 1 批后这里会有内容）');
process.exitCode = totalErrors ? 1 : 0;
