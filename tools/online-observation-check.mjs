/* 线上观察测试：真实加载 GitHub Pages 上每一个已上线页面，确认加载、关键元素、无未捕获异常、无外部请求。
   运行：node tools/online-observation-check.mjs（需要本机 Edge；可用 CHROME 指定浏览器）
   观察加载、静态结构与只读范例入口，不点模型、不调用真实付费模型、不写入任何数据。 */
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].filter(Boolean).find(p => existsSync(p));
if (!chrome) { console.error('未找到 Chrome/Edge（可用环境变量 CHROME 指定浏览器路径）'); process.exit(2); }
const BASE = process.env.LAB_BASE || 'https://2024-dada.github.io/SITP-text-survival';
/* 每页检查的关键元素 id 与就绪标志集中列在这里；页面改了 id 要同步改这里（浏览器检查一跑就能发现）。 */
const PAGES = [
  { path: '/', name: '主页', ids: ['start', 'trainConn', 'brEstimate', 'apiKey'], ready: 'window.SimBatchRun' },
  { path: '/multi.html', name: '单局观察', ids: ['setup', 'seed', 'addSurvivor', 'survivorRows', 'apiKey'], ready: 'window.SimEngine' },
  { path: '/story.html', name: '生存日记', ids: ['trainConn', 'modelName', 'apiKey'], ready: 'document.readyState === "complete"' },
  { path: '/rules.html', name: '规则说明', ids: ['tldr', 'ver', 'actTable'], ready: 'document.readyState === "complete"' },
  { path: '/source.html', name: '推理框架源码', ids: ['rulesVer', 'flow', 'demo'], ready: 'document.readyState === "complete"' },
  { path: '/crafting/', name: 'Crafting', ids: ['hero-title', 'tour', 'begin-tour', 'skip-tour', 'finish-tour', 'verify-design', 'verify-moisture', 'verify-run', 'field-export', 'craft-candidate', 'plan-next', 'plan-repair', 'plan-use-recipe', 'craft-bonus', 'plan-edit', 'craft-picker', 'start-btn', 'step-btn', 'report-generate-btn', 'daily-output', 'material-properties', 'facility-status-detail', 'old-save-export-btn', 'survivor-api-key', 'dedup-flow', 'dedup-search', 'dedup-check', 'dedup-export'], ready: 'window.LabCore && window.LabAI && window.LabReport && window.OloruaDedup' },
  { path: '/effects/', name: '效果情景资料站', ids: ['search','kind','structure','count','list','download'], ready: "document.getElementById('count').textContent.includes('7200')" }
];
const profile = mkdtempSync(path.join(tmpdir(), 'olorua-online-'));
const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
child.on('error', err => { console.error('无法启动浏览器（' + chrome + '）：' + err.message); process.exit(2); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
let page, port;
for (let i = 0; i < 80 && !page; i++) {
  try { port = Number(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]); const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); page = l.find(t => t.type === 'page'); } catch {}
  if (!page) await sleep(250);
}
if (!page) { console.error('无法连接浏览器 DevTools'); child.kill(); process.exit(2); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const exceptions = []; const externals = []; const statuses = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === 'Network.requestWillBeSent') { const u = m.params.request.url; if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('about:')) externals.push(u); }
  else if (m.method === 'Network.responseReceived') { const r = m.params.response; if (r.url.startsWith(BASE)) statuses.push({ url: r.url, status: r.status }); }
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (fn, label, timeout = 15000) => { const end = Date.now() + timeout; do { const v = await fn(); if (v) return v; await sleep(150); } while (Date.now() < end); throw Error('超时：' + label); };
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

await send('Page.navigate',{url:BASE+'/lab/?old=1#crafting'});
try {
  await waitFor(()=>evaluate("location.pathname.endsWith('/crafting/') && location.search==='?old=1' && location.hash==='#crafting'").catch(()=>false),'旧链接跳转');
  ok(true,'旧链接保留查询参数和锚点');
} catch(e) { ok(false,e.message); }
console.log('线上观察测试 · ' + BASE + '\n');
for (const page of PAGES) {
  exceptions.length = 0; externals.length = 0; statuses.length = 0;
  console.log('## ' + page.name + '  ' + page.path);
  const nav = await send('Page.navigate', { url: BASE + page.path });
  ok(nav.errorText === undefined, '导航无错误' + (nav.errorText ? '：' + nav.errorText : ''));
  try {
    await waitFor(async () => { try { return await evaluate(`document.readyState === 'complete' && (${page.ready})`); } catch { return false; } }, page.name + ' 就绪');
    ok(true, '页面脚本就绪');
  } catch (e) { ok(false, e.message); }
  const title = await evaluate('document.title').catch(() => '');
  ok(!!title, '标题存在：' + title);
  if (page.path === '/crafting/') {
    // Crafting 已恢复完整工作台（含查重补缺四步），不再是暂停页。
    ok(await evaluate("document.title.includes('Crafting') && !document.body.textContent.includes('Crafting 暂停使用')"),'Crafting 品牌与标题');
  } else if (page.path !== '/effects/') {
    ok(await evaluate("!!document.querySelector('a[href=\"crafting/\"]')"),'导航指向 Crafting');
  }
  const missing = [];
  for (const el of page.ids) if (!(await evaluate(`!!document.getElementById(${JSON.stringify(el)})`).catch(() => false))) missing.push(el);
  ok(missing.length === 0, '关键元素齐全' + (missing.length ? '，缺：' + missing.join(',') : ''));
  const bad = statuses.filter(x => x.status >= 400);
  ok(bad.length === 0, '本站资源无 4xx/5xx' + (bad.length ? '：' + JSON.stringify(bad.slice(0, 3)) : ''));
  const hasModel = page.ids.includes('apiKey') || page.ids.includes('survivor-api-key');
  if (hasModel) {
    ok(await evaluate("!!document.getElementById('provider-dialog')"),'服务商弹窗就绪');
    ok(await evaluate("Array.from(document.querySelectorAll('input[type=password]')).every(k=>k.dataset.pd==='1')"),'全部 Key 输入框已接线');
    ok(await evaluate("document.querySelectorAll('#pd-provider option').length>=20 && !!document.querySelector('[data-provider=moonshot]')"),'Kimi 和其他服务商可选');
    if (page.path === '/crafting/') {
      ok(await evaluate(`(() => {
        const el = id => document.getElementById(id);
        if (!el('tour')?.open) return false;
        el('begin-tour').click();
        const example = document.querySelector('#tour-screen [data-field="craft-id"]');
        const ready = example?.textContent === 'mat' && el('finish-tour').offsetWidth > 0 &&
          document.querySelectorAll('#tour-screen .step-banner').length === 5;
        el('finish-tour').click();
        return ready && !el('tour').open && el('craft-id').value === '';
      })()`).catch(() => false), '进站选择、五步范例和从页底进入空白创作');
      ok(await evaluate("window.LabCrafting && /^lab-crafting-/.test(window.LabCrafting.VERSION) && !!document.getElementById('learn') && !!document.getElementById('studio') && !document.querySelector('#craft-simulate-btn,#trial-load-harpoon,#trial-run-btn') && !!document.getElementById('craft-preview-btn') && !!document.getElementById('craft-graph')").catch(() => false), 'crafting 教程/自由对话/预览/依赖图已接入（版本号不写死，避免升级就误报）');
      ok(await evaluate("!!document.getElementById('judge-onboard-btn') && !!document.getElementById('advanced-settings') && !!document.getElementById('judge-onboarding-status')").catch(() => false), '审查员认识环节与折叠高级设置已接入');
    }
  }
  ok(externals.length === 0, '无外部第三方请求' + (externals.length ? '：' + externals.slice(0, 3).join(',') : ''));
  ok(exceptions.length === 0, '无未捕获页面异常' + (exceptions.length ? '：' + exceptions[0].slice(0, 160) : ''));
  // 响应式巡检：检查全站页面在窄手机至桌面宽度没有整页横溢或按钮被挤出视口。
  for (const width of [360, 390, 540, 640, 768, 1024, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height:900, deviceScaleFactor:1, mobile:width < 600 });
    const metrics = await evaluate(`(() => {
      const doc=document.documentElement, body=document.body;
      const outside=[...document.querySelectorAll('button')].filter(b=>{const r=b.getBoundingClientRect();return r.width>0&&r.height>0&&(r.left < -1||r.right > innerWidth+1);}).length;
      return {viewport:innerWidth, document:Math.max(doc.scrollWidth,body.scrollWidth), outside};
    })()`);
    const clean = metrics.document <= width + 1 && metrics.outside === 0;
    ok(clean, width + 'px 响应式无横溢/按钮越界' + (clean ? '' : '：' + JSON.stringify(metrics)));
  }
  await send('Emulation.setDeviceMetricsOverride', { width:1440, height:900, deviceScaleFactor:1, mobile:false });
}

console.log('\n========== 结果 ==========');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
try { ws.close(); } catch {}
if (child.exitCode === null) child.kill();
if (fail) process.exitCode = 1;
