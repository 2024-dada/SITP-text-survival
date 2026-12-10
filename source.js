/* 推理框架源码页（source.html）：只读展示，不调用模型、不改任何推理逻辑。
   1) 现场演示：用 sim/ 里的同一套代码开一座岛，生成第一步真实提示词，再用示例回答走一遍解析与规则结算；
   2) 源码查看器：直接读取本站正在运行的文件，带行号，可跳到关键函数，并链接到 GitHub 对应行。 */
(function () {
  'use strict';
  const GH = 'https://github.com/2024-dada/SITP-text-survival/blob/main/';
  const $ = id => document.getElementById(id);
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* 推理相关文件（按一次推理经过的顺序），以及每个文件里值得先看的函数。 */
  const FILES = [
    ['sim/engine.js', '世界主循环与规则结算：step()、perceive()、resolve()', ['async function step(', 'function perceive(', 'function resolve(', 'function create(']],
    ['sim/policies.js', '提示词、调用模型、解析回答、规则兜底、导出训练数据', ['const ACTION_GUIDE', 'function buildMessages(', 'function makeCaller(', 'function parseAction(', 'function llmPolicy(', 'const RULES', 'async function trainingExamples(']],
    ['sim/rules.js', '全部参数表，每个参数标明来源（岛屿数据 / 一般参考 / 模拟设定）', ['const BODY']],
    ['sim/body.js', '身体模型 v1 的网站接口：环境、动作、喝水进食送进身体，身体状态换成行动能力和感受文字（计算核心在 sim/body_v1_core.js）', ['function step(', 'function feelings(', 'function collapseAction(']],
    ['observation.js', '把世界状态翻成六个方向的观察文字', ['function observe(']],
    ['model.js', '岛屿模型：地形、天气、潮水、淡水、资源再生', ['function create(', 'function tick(']],
    ['sim/review.js', '复盘与反思：一条命结束后让 AI 写经验', ['function reflectionMessages(', 'function cleanLessons(']],
    ['sim/lives.js', '轮回实验：经验库的合并与精简、一条接一条地跑', ['function addLessons(', 'function mergeMessages(', 'function newWorld(', 'async function runJob(']],
    ['sim/params.js', '批量跑局时的参数随机化', []],
    ['sim/batchrun.js', '批量单人跑局', []]
  ];
  const cache = new Map();
  async function load(file) {
    if (!cache.has(file)) cache.set(file, fetch(file, { cache: 'no-cache' }).then(r => { if (!r.ok) throw Error('HTTP ' + r.status); return r.text(); }));
    return cache.get(file);
  }

  /* ---------- 源码查看器 ---------- */
  let current = '';
  async function show(file, needle) {
    const fileSel = $('srcFile'), jumpSel = $('srcJump');
    if (file !== current) {
      fileSel.value = file;
      const f = FILES.find(x => x[0] === file);
      jumpSel.innerHTML = '<option value="">（选一个函数）</option>' + (f ? f[2] : []).map(n => `<option>${esc(n)}</option>`).join('');
      $('srcMsg').textContent = '读取中…';
      let text;
      try { text = await load(file); } catch (e) { $('srcMsg').textContent = '读取失败（' + e.message + '），请用右边的 GitHub 链接'; $('code').textContent = ''; current = ''; return; }
      $('code').innerHTML = text.split('\n').map((l, i) => `<div id="L${i + 1}"><span class="n">${i + 1}</span>${esc(l)}</div>`).join('');
      $('srcMsg').textContent = `共 ${text.split('\n').length} 行`;
      current = file;
    }
    let line = 0;
    if (needle) {
      const lines = (await load(file)).split('\n');
      line = lines.findIndex(l => l.includes(needle)) + 1;
      jumpSel.value = needle;
    } else jumpSel.value = '';
    $('srcGh').href = GH + file + (line ? '#L' + line : '');
    const box = $('code');
    box.querySelectorAll('.hit').forEach(x => x.classList.remove('hit'));
    if (line) {
      const el = $('L' + line);
      el.classList.add('hit');
      box.scrollTop = el.offsetTop - box.offsetTop - 40;
    } else box.scrollTop = 0;
  }

  function initViewer() {
    $('fileTable').innerHTML = FILES.map(([f, what]) => `<tr><td><button class="jump" data-f="${esc(f)}">${esc(f)}</button></td><td class="hint">${esc(what)}</td></tr>`).join('');
    $('srcFile').innerHTML = FILES.map(([f]) => `<option>${esc(f)}</option>`).join('');
    $('srcFile').addEventListener('change', e => show(e.target.value));
    $('srcJump').addEventListener('change', e => show(current, e.target.value));
    document.addEventListener('click', e => {
      const b = e.target.closest('.jump');
      if (!b) return;
      e.preventDefault();
      if (!FILES.some(x => x[0] === b.dataset.f)) FILES.push([b.dataset.f, '', []]), $('srcFile').insertAdjacentHTML('beforeend', `<option>${esc(b.dataset.f)}</option>`);
      show(b.dataset.f, b.dataset.n || '');
      $('src').scrollIntoView({ behavior: 'smooth' });
    });
    show(FILES[0][0], FILES[0][2][0]);
  }

  /* ---------- 现场演示 ---------- */
  function sampleAnswer(p, pick) {
    // 示例回答只是为了演示后面的步骤，不是模型写的。
    if (pick === 'forage') return { 想法: '先在这里摘几个椰果解渴。', 记下: '', action: { type: 'forage', target: '椰果' } };
    if (pick === 'sleep') return { 想法: '先睡一会儿保存体力。', 记下: '', action: { type: 'sleep', hours: 2 } };
    const m = p.text.match(/(左前|右前|左后|右后|正前|左|右)方约(\d+)米[^。\n]*椰果/);
    if (m) return { 想法: `${m[1]}方约${m[2]}米能看到椰果，走过去看看。`, 记下: `${m[1]}方不远有椰果`, action: { type: 'move', direction: m[1].replace('正', ''), distance_m: Number(m[2]) } };
    return { 想法: '附近没看到吃的喝的，先往前走一段找找。', 记下: '', action: { type: 'move', direction: '前', distance_m: 150 } };
  }
  function bodyText(b, B) {
    return [
      `糖原 ${Math.round(b.glycogen_kcal)} kcal，失水 ${b.water_deficit_L.toFixed(2)} L，劳累 ${Math.round(b.fatigue)}，困意 ${Math.round(100 * (b.sleep_pressure || 0))}，心率 ${Math.round(b.heart_rate_bpm || 0)}，核心体温 ${b.core_temp_c.toFixed(1)} ℃`,
      `→ 感知里写成：${B.feelings(b)}`
    ].join('\n');
  }
  async function runDemo() {
    const E = window.SimEngine, P = window.SimPolicies, B = window.SimBody;
    const seed = Math.round(Number($('dmSeed').value) || 1);
    $('dmMsg').textContent = '生成中…';
    try {
      const world = E.create({ seed, maxHours: 48, survivors: [{ name: '阿岩', ai: true }] });
      const s = world.survivors[0];
      const p = E.perceive(world, s);
      const msgs = P.buildMessages(s, p, { historyTurns: 4 });
      $('dmMsgs').innerHTML = msgs.map(m => `<div class="msg ${m.role}"><div class="role">${m.role === 'system' ? 'system（系统设定 + 动作说明书）' : m.role === 'user' ? 'user（此刻的感知）' : m.role}</div><div class="box">${esc(m.content)}</div></div>`).join('');
      const chars = msgs.reduce((a, m) => a + m.content.length, 0);
      $('dmLen').textContent = `这次一共 ${chars} 个字符。`;

      const ans = JSON.stringify(sampleAnswer(p, $('dmPick').value), null, 1);
      $('dmAnswer').textContent = ans;
      const out = P.parseAction(ans);
      $('dmParsed').textContent = `action = ${JSON.stringify(out.action)}\n想法 = ${out.thought}\n记下 = ${out.note || '（空）'}`;

      const before = bodyText(s.body, B), h0 = world.island.hour, n0 = world.log.length;
      let first = true;
      const decide = () => first ? (first = false, { action: out.action, meta: { source: 'demo', thought: out.thought, note: out.note } }) : { action: { type: 'rest', hours: 0.25 }, meta: { source: 'demo' } };
      await E.step(world, decide);
      while (!world.finished && s.current && world.island.hour < h0 + 8) await E.step(world, decide);
      const logs = world.log.slice(n0).map(e => e.text);
      $('dmLog').textContent = (logs.length ? logs.join('\n') : '（没有新记录）') + `\n\n用时：${(world.island.hour - h0).toFixed(2)} 小时（规则算的，不是模型说的）`;
      $('dmBody').textContent = `动作前：\n${before}\n\n动作后：\n${bodyText(s.body, B)}`;
      $('dmOut').hidden = false;
      $('dmMsg').textContent = `种子 ${seed}，规则 ${world.rules_version}。换个种子，天气、潮水和资源会不同（起点相同）；同一个种子和同一个回答，每次结果都一模一样。`;
    } catch (e) {
      $('dmMsg').textContent = '演示出错：' + e.message;
    }
  }

  function init() {
    $('rulesVer').textContent = (window.SimRules && window.SimRules.version) || '未知';
    $('dmRun').addEventListener('click', runDemo);
    initViewer();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
