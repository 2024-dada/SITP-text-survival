/* 查重补缺流程真实浏览器冒烟测试（需本机 Chrome/Edge，不进 check-all）。
   运行：CHROME="C:/Program Files/Google/Chrome/Application/chrome.exe" node crafting/dedup-browser.test.mjs
   验证：新 section 加载、菜单由 catalog 填充、查重三档、检查三项、导出 effects.js 代码行、无异常。 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const browserPath = [process.env.CHROME, '/usr/bin/google-chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => existsSync(p));
if (!browserPath) { console.error('未找到 Chrome/Edge（可用 CHROME 指定）'); process.exit(2); }
const DIR = new URL('.', import.meta.url).pathname.replace(/^\/(\/)/, '$1');
const names = ['index.html', 'style.css', 'materials.js', 'core.js', 'crafting.js', 'ai.js', 'report.js', 'island3d.js', 'verification.js', 'verification-ui.js', 'tour.js', 'app.js', 'balance.js', 'pack-ui.js', 'dedup-ui.js', 'shared/validate.js', 'shared/dedupe.js', 'shared/catalog.json', 'shared/aliases.json', 'shared/ranges.json', 'shared/gaps.json', 'shared/unit-mass.json', 'shared/candidates/batch-01.json'];
const files = new Map(await Promise.all(names.map(async n => [n, await readFile(new URL(n, import.meta.url))])));
for (const root of ['provider-detect.js', 'provider-autofill.js', 'api-profiles.js', 'data.js']) files.set('/' + root, await readFile(new URL('../' + root, import.meta.url)));
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://localhost').pathname;
  const name = p === '/crafting/' ? 'index.html' : p.startsWith('/crafting/') ? p.slice('/crafting/'.length) : p;
  if (!files.has(name)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(files.get(name));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

const profile = await mkdtemp(join(tmpdir(), 'olorua-dedup-cdp-'));
const browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
browser.stderr.on('data', c => { stderr += c.toString(); });
browser.on('error', e => { console.error('无法启动浏览器：' + e.message); process.exit(2); });
let socket, pageSession, nextId = 0;
const pending = new Map(), exceptions = [];
const waitFor = async (fn, desc, timeout = 12000) => { const end = Date.now() + timeout; do { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 40)); } while (Date.now() < end); throw Error('等待超时：' + desc); };
function command(method, params = {}, sessionId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP 超时: ' + method)); }, 12000); pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
}
async function evaluate(expression) { const r = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, pageSession); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
const js = v => JSON.stringify(v);
const click = id => evaluate(`document.querySelector('#dedup-flow #${id}').click()`);
const set = (id, value) => evaluate(`(() => { const el=document.querySelector('#dedup-flow #${id}'); el.value=${js(value)}; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
let pass = 0, fail = 0;
async function test(name, fn) { try { await fn(); pass++; console.log('通过 ' + name); } catch (e) { fail++; console.error('失败 ' + name + '：' + e.message); } }

try {
  const ws = await waitFor(() => /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr)?.[1], 'DevTools 地址');
  socket = new WebSocket(ws);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id) { const e = pending.get(m.id); if (!e) return; clearTimeout(e.timer); pending.delete(m.id); m.error ? e.reject(Error(m.error.message)) : e.resolve(m.result || {}); return; }
    if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  const target = await command('Target.createTarget', { url: 'about:blank' });
  pageSession = (await command('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  await command('Page.enable', {}, pageSession);
  await command('Runtime.enable', {}, pageSession);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, pageSession);
  await command('Page.navigate', { url: origin + '/crafting/?t=' + Date.now() }, pageSession);
  await waitFor(() => evaluate("document.readyState === 'complete' && !!document.getElementById('dedup-flow')").catch(() => false), '查重补缺区块加载');

  await test('页面加载、新区块存在、无未捕获异常', async () => {
    assert.equal(await evaluate("!!document.getElementById('dedup-flow')"), true);
    assert.deepEqual(exceptions, []);
  });
  await test('菜单由 catalog 填充：op/needs/编号前缀有值', async () => {
    await waitFor(() => evaluate("document.querySelector('#dedup-flow #dedup-op').options.length > 0 && document.querySelector('#dedup-flow #dedup-id-prefix').value === 'M'").catch(() => false), '菜单填充');
    assert.ok(await evaluate("document.querySelector('#dedup-flow #dedup-op').options.length >= 8"));
    assert.ok(await evaluate("document.querySelector('#dedup-flow #dedup-needs').options.length >= 11"));
    assert.equal(await evaluate("document.querySelector('#dedup-flow #dedup-id-prefix').value"), 'M');
  });
  await test('查重：已有物品返回“已有”', async () => {
    await set('dedup-query', '石刀');
    await click('dedup-search');
    const html = await evaluate("document.querySelector('#dedup-flow #dedup-result').innerHTML");
    assert.match(html, /已有/);
  });
  await test('查重：陌生物品返回“没有”', async () => {
    await set('dedup-query', '量子隐形传送装置');
    await click('dedup-search');
    const html = await evaluate("document.querySelector('#dedup-flow #dedup-result').innerHTML");
    assert.match(html, /没有/);
  });
  await test('检查：账和格式与常理范围两项有结果', async () => {
    await set('dedup-name', '竹筒水壶'); await set('dedup-kind', 'container'); await set('dedup-unit', '个'); await set('dedup-L', '0.5');
    await set('dedup-in', 'wood:1'); await set('dedup-out', '竹筒水壶:1'); await set('dedup-tools', '石刀');
    await set('dedup-id-num', '33'); await set('dedup-note', '模拟设定');
    await click('dedup-check');
    const c1 = await evaluate("document.querySelector('#dedup-flow #dedup-check-1-out').textContent");
    const c2 = await evaluate("document.querySelector('#dedup-flow #dedup-check-2-out').textContent");
    assert.match(c1, /错误/); assert.match(c2, /警告/);
  });
  await test('导出：生成含 effects.js 代码行与模拟设定的包', async () => {
    await click('dedup-export');
    const out = await evaluate("document.querySelector('#dedup-flow #dedup-export-out').value");
    assert.ok(out.includes('ITEMS'));
    assert.ok(out.includes('add('));
    assert.ok(out.includes('模拟设定'));
  });
  await test('多轮分流：先批量审查，再改单项，最后纯解释不重放旧修改', async () => {
    const result = await evaluate(`(() => {
      const pack = window.OloruaPack;
      const rows = Array.from({length:30},(_,i)=>({id:'pk-'+(i+1),name:'行动'+(i+1)}));
      const key = 'olorua.crafting.pack.v1';
      const read = () => JSON.parse(localStorage.getItem(key)).items;
      window.confirm = () => true;
      pack.previewReply(JSON.stringify({replace:rows}));
      const initial = read().every(x=>x.category==='unclassified');
      const update = rows.map(({id},i)=>({id,category:i===18||i===5?'new_item':i<5?'drop':'bug',
        decision:i===5?'hold':i<5?'rejected':'approved'}));
      const first = JSON.stringify({update});
      const second = JSON.stringify({remove:['pk-1','pk-2','pk-3','pk-4','pk-5','pk-6'],
        update:[{id:'pk-19',name:'简易受露叶架',op:'build'}]});
      const messages=document.getElementById('messages');
      for(const raw of [first,second,'我同意修裁判']) {
        const item=document.createElement('article');
        item.className='assistant';
        item.dataset.raw=raw;
        messages.append(item);
      }
      document.getElementById('studio-apply-patch').click();
      const stale=read().filter(x=>x.decision==='approved').length;
      pack.previewReply(first);
      pack.previewReply(second);
      const actual=read();
      const repeat=pack.previewReply(second);
      const changed=pack.previewReply(JSON.stringify({update:[{id:'pk-7',decision:'hold'},{id:'pk-999',category:'bug'}]}));
      document.getElementById('pk-undo-btn').click();
      return {initial,stale,count:actual.length,bugs:actual.filter(x=>x.category==='bug'&&x.decision==='approved').length,
        kind:actual.find(x=>x.id==='pk-19').kind,repeat:repeat.changed,missing:changed.message.includes('pk-999'),
        restored:JSON.stringify(actual)===JSON.stringify(read())};
    })()`);
    assert.deepEqual(result,{initial:true,stale:0,count:24,bugs:23,kind:'',repeat:0,missing:true,restored:true});
  });
  await test('再次导入行为包时可合并并保留已拍板结果', async () => {
    const result = await evaluate(`(async () => {
      const pack = window.OloruaPack;
      const key = 'olorua.crafting.pack.v1';
      window.confirm = () => true;
      pack.previewReply(JSON.stringify({replace:[{id:'pk-1',name:'旧缺口',category:'bug',decision:'approved',reason:'已拍板'}]}));
      const file = new File([JSON.stringify({schema:'olorua-behavior-pack-1',run_id:'seed-2',rules_tag:'sim-rules-2.10.0',judge_monitor:{records:[{status:'wrong',intent:'制作竹筒水壶',problem:'没有这个物品',step:1,run_id:'seed-2'}]}})], 'new.json', {type:'application/json'});
      window.confirm = () => false;
      await pack.parseFiles([file]);
      const merged = JSON.parse(localStorage.getItem(key));
      return { kept: merged.items.some(x => x.name==='旧缺口' && x.decision==='approved'), merged: merged.items.length >= 1 };
    })()`);
    assert.equal(result.kept, true);
    assert.equal(result.merged, true);
  });
  await test('全程无未捕获页面异常', async () => { assert.deepEqual(exceptions, []); });
} catch (e) { fail++; console.error('测试框架错误：' + e.message); }
finally {
  try { socket && socket.close(); } catch (_) {}
  browser.kill();
  server.close();
  console.log('\n查重补缺浏览器测试：通过 ' + pass + '，失败 ' + fail);
  process.exitCode = fail ? 1 : 0;
}
