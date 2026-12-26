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
  await test('多轮对话直接应用：后续多聊纯文字仍能回溯提取并直接应用最新清单修改与表单参数', async () => {
    const result = await evaluate(`(() => {
      const pack = window.OloruaPack;
      const rows = Array.from({length:30},(_,i)=>({id:'pk-'+(i+1),name:'行动'+(i+1)}));
      const key = 'olorua.crafting.pack.v1';
      const read = () => JSON.parse(localStorage.getItem(key)).items;
      // 验证无需 window.confirm 弹窗，点击即直接应用对话最新修改
      window.confirm = () => { throw new Error('应用参数不应弹 confirm 拦截'); };
      pack.previewReply(JSON.stringify({replace:rows}));
      const initial = read().every(x=>x.category==='unclassified');
      const update = rows.map(({id},i)=>({id,category:i===18||i===5?'new_item':i<5?'drop':'bug',
        decision:i===5?'hold':i<5?'rejected':'approved'}));
      const first = JSON.stringify({update});
      const second = JSON.stringify({remove:['pk-1','pk-2','pk-3','pk-4','pk-5','pk-6'],
        update:[{id:'pk-19',name:'简易受露叶架',op:'build'}]});
      const messages = document.getElementById('messages');
      messages.replaceChildren();
      // 模拟：第 1 轮给批量修改，第 2 轮给增量修改，第 3、4 轮继续多聊几句纯文字（无 JSON）
      for (const raw of [first, second, '我同意修裁判，这样需要升规则版本号吗？', '新增了设施所以建议升规则版本号，没别的问题可以直接点应用。']) {
        const item = document.createElement('article');
        item.className = 'assistant';
        item.dataset.raw = raw;
        messages.append(item);
      }
      document.getElementById('studio-apply-patch').click();
      const actual = read();
      // 再次点击（且后面又多聊了一句纯文字）幂等不重复套用
      const extraMsg = document.createElement('article');
      extraMsg.className = 'assistant';
      extraMsg.dataset.raw = '好的，随时可以导出。';
      messages.append(extraMsg);
      const repeat = pack.applyLatestPatch();
      // 再来一轮新补丁 + 纯文字闲聊，只增量应用新补丁
      const thirdMsg = document.createElement('article');
      thirdMsg.className = 'assistant';
      thirdMsg.dataset.raw = '已按你说的调整：\\n\`\`\`json\\n' + JSON.stringify({update:[{id:'pk-7',decision:'hold'},{id:'pk-999',category:'bug'}]}) + '\\n\`\`\`';
      const fourthMsg = document.createElement('article');
      fourthMsg.className = 'assistant';
      fourthMsg.dataset.raw = '还有别想改的吗？';
      messages.append(thirdMsg, fourthMsg);
      const changed = pack.applyLatestPatch();
      document.getElementById('pk-undo-btn').click();
      const restored = JSON.stringify(actual) === JSON.stringify(read());

      // 验证表单参数多轮回溯 + 增量微调合并 + 后续多轮纯文字仍能填入表单
      messages.replaceChildren();
      for (const raw of [
        '给你拟好了初稿（注意 {示例花括号} 不会干扰提取）：\\n\`\`\`json\\n{"name":"露兜叶储水筒","kind":"container","unit":"个","L":0.5,"op":"make","in":{"wood":0.8,"pandanus_leaf":2},"out":{"露兜叶储水筒":1},"tools":["石刀"],"hours":0.75,"met":2.5,"success":0.85,"injury":0.01,"note":"模拟设定"}\\n\`\`\`',
        '好的，把容量改成 0.65 升、耗时缩短到 0.4 小时：\\n\`\`\`json\\n{"L":0.65,"hours":0.4}\\n\`\`\`',
        '这样检查三项不会报错，硬上限也在 0.95 以内。',
        '不客气！你直接点下面的填入表单按钮就行。'
      ]) {
        const item = document.createElement('article');
        item.className = 'assistant';
        item.dataset.raw = raw;
        messages.append(item);
      }
      document.getElementById('studio-apply-fields').click();
      const formName = document.querySelector('#dedup-flow #dedup-name').value;
      const formL = document.querySelector('#dedup-flow #dedup-L').value;
      const formHours = document.querySelector('#dedup-flow #dedup-hours').value;
      const formIn = document.querySelector('#dedup-flow #dedup-in').value;

      // 验证 [hidden] 元素（停止生成按钮与隐藏文件上传框）不泄露显示
      const stopHidden = getComputedStyle(document.getElementById('stop-stream')).display === 'none';
      const fileHidden = getComputedStyle(document.getElementById('thought-images')).display === 'none';

      // 验证：单条回复含多段补丁时全部依次应用（不丢前段）
      const multiRaw = '\`\`\`json\\n' + JSON.stringify({update:[{id:'pk-8',decision:'hold'}]}) + '\\n\`\`\`\\n再补一条\\n\`\`\`json\\n' + JSON.stringify({update:[{id:'pk-9',decision:'rejected'}]}) + '\\n\`\`\`';
      const multiRes = pack.previewReply(multiRaw);
      const pk8 = read().find(x=>x.id==='pk-8').decision;
      const pk9 = read().find(x=>x.id==='pk-9').decision;

      // 验证：中文 kind/op 别名映射、清空旧检查/导出、多项 needs 提示
      window.OloruaDedup.applyDraftFields({ name: '新测试水罐', op: '制作', kind: '容器', L: 0.45, needs: ['woods', 'daylight'] }, { partial: false });
      const aliasOp = document.querySelector('#dedup-flow #dedup-op').value;
      const aliasKind = document.querySelector('#dedup-flow #dedup-kind').value;
      const needsHint = document.querySelector('#dedup-flow #dedup-export-status').textContent;
      const staleExportCleared = document.querySelector('#dedup-flow #dedup-export-out').value === '';

      // 验证：较新的补丁 fields 优先于较旧的单件表单 JSON
      messages.replaceChildren();
      const oldForm = document.createElement('article');
      oldForm.className = 'assistant';
      oldForm.dataset.raw = '\`\`\`json\\n{"name":"旧水碗","op":"make","kind":"container","L":0.2}\\n\`\`\`';
      const newerPatch = document.createElement('article');
      newerPatch.className = 'assistant';
      newerPatch.dataset.raw = '\`\`\`json\\n{"add":[{"id":"pk-new1","name":"新藤篮","category":"new_item","decision":"approved","op":"make","kind":"container","fields":{"name":"新藤篮","op":"make","kind":"container","L":1.2}}]}\\n\`\`\`';
      messages.append(oldForm, newerPatch);
      pack.applyLatestReplyToForm({ closeAndScroll: false });
      const newerWon = document.querySelector('#dedup-flow #dedup-name').value === '新藤篮' && document.querySelector('#dedup-flow #dedup-L').value === '1.2';

      // 验证：applyLatestConversationParams 走表单回退时不把 cur.fields 覆盖回去
      messages.replaceChildren();
      const onlyForm = document.createElement('article');
      onlyForm.className = 'assistant';
      onlyForm.dataset.raw = '\`\`\`json\\n{"name":"独立竹杯","op":"make","kind":"container","L":0.3}\\n\`\`\`';
      messages.append(onlyForm);
      pack.applyLatestConversationParams();
      const fallbackKept = document.querySelector('#dedup-flow #dedup-name').value === '独立竹杯';

      return {
        initial,
        count: actual.length,
        bugs: actual.filter(x=>x.category==='bug'&&x.decision==='approved').length,
        kind: actual.find(x=>x.id==='pk-19').kind,
        repeat: repeat.changed,
        missing: changed.message.includes('pk-999'),
        restored,
        formName,
        formL,
        formHours,
        hasWoodIn: formIn.includes('wood:0.8'),
        stopHidden,
        fileHidden,
        multiApplied: multiRes.changed >= 2 && pk8 === 'hold' && pk9 === 'rejected',
        aliasOp,
        aliasKind,
        needsWarned: needsHint.includes('多项条件'),
        staleExportCleared,
        newerWon,
        fallbackKept
      };
    })()`);
    assert.deepEqual(result, {
      initial: true,
      count: 24,
      bugs: 23,
      kind: '',
      repeat: 0,
      missing: true,
      restored: true,
      formName: '露兜叶储水筒',
      formL: '0.65',
      formHours: '0.4',
      hasWoodIn: true,
      stopHidden: true,
      fileHidden: true,
      multiApplied: true,
      aliasOp: 'make',
      aliasKind: 'container',
      needsWarned: true,
      staleExportCleared: true,
      newerWon: true,
      fallbackKept: true
    });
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
