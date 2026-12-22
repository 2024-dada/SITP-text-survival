/* 推理框架源码页（source.html）：只读展示，不调用模型、不改任何推理逻辑。
   1) 现场演示：用 sim/ 里的同一套代码开一座岛，生成第一步真实提示词，再用示例回答走一遍解析与规则结算；
   2) 源码查看器：直接读取本站正在运行的文件，带行号，可跳到关键函数，并链接到 GitHub 对应行。 */
(function () {
  'use strict';
  const GH = 'https://github.com/2024-dada/SITP-text-survival/blob/main/';
  const $ = id => document.getElementById(id);
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* 推理相关文件（按一次推理经过的顺序）：[文件, 中文名, 一句话说明, 值得先看的函数]。 */
  const FILES = [
    ['sim/engine.js', '世界主循环', '世界每 15 分钟走一步：拼感知、问决策、结算动作、更新身体', ['async function step(', 'function perceive(', 'function resolve(', 'function create(']],
    ['sim/policies.js', '提示词与 AI 调用', '拼提示词、调用模型、读懂回答、答错时规则兜底、导出训练数据', ['const ACTION_GUIDE', 'function buildMessages(', 'function makeCaller(', 'function parseAction(', 'function llmPolicy(', 'const RULES', 'async function trainingExamples(']],
    ['sim/referee.js', 'AI 裁判（自由行动）', '清单以外的做法：请 AI 裁判翻成统一格式、按硬上限截住、结算时检查条件并掷骰（勾选“允许 AI 自由行动”才用）', ['const HARD', 'function refereePrompt(', 'function normalize(', 'function settle(']],
    ['sim/effects.js', '效果基与物品库', '主站所有基础效果基（G/M/S/U/F/E/H 等）、物品定义与设施定义（当前 sim-rules-2.6.0）', ['const ITEMS', 'const STRUCTS', 'const add =']],
    ['sim/rules.js', '参数表', '全部规则数字，每个都标了来源（岛屿数据 / 一般参考 / 模拟设定）', ['const BODY', 'const HARVEST', 'const EAT', 'const ACTION']],
    ['sim/body.js', '身体（网站接口）', '把天气和动作送进身体模型，再把身体数字翻成“有点渴”这样的感觉（计算核心在 body_v1_core.js）', ['function step(', 'function feelings(', 'function capacity(', 'function collapseAction(']],
    ['observation.js', '观察文字', '把世界状态翻成六个方向的中文描述', ['function observe(']],
    ['model.js', '岛屿模型', '地形、天气、潮水、淡水、资源再生', ['function create(', 'function weather(', 'function tick(']],
    ['sim/review.js', '复盘与反思', '一条命结束后整理结局，让 AI 写经验', ['function reflectionMessages(', 'function cleanLessons(']],
    ['sim/lives.js', '轮回实验', '经验库的合并与精简、一条命接一条命地跑', ['function addLessons(', 'function mergeMessages(', 'function newWorld(', 'async function runJob(']],
    ['sim/explain.js', '运行透明', '单局页“这一步怎么算的”：前后两张快照相减写成白话（只读，不参与结算）', ['function snap(', 'function explain(']],
    ['sim/params.js', '参数随机化', '批量跑局时每个种子抽一组参数', []],
    ['sim/batchrun.js', '批量跑局', '批量单人跑局、并行和限流重试', []],
    ['monitor.js', '监管裁判（右侧栏）', '独立 AI 审查裁判判定，支持刷新持久化、导出 bug 清单 .md', []],
    ['resource-monitor.js', '资源记录 AI（左侧栏）', '独立 AI 监控资源位置与异常，含“异常监管 / 实时分类”双小卡片与无限滚动分类列表', []],
    ['story-pdf.js', '生存日记 PDF 导出', '小说排版矢量 PDF 导出与实验复核附录（零外部依赖）', []]
  ];
  /* 关键函数的大白话说明：跳到函数时显示在代码上方。 */
  const NOTES = {
    'async function step(': '整个模拟的心脏，建议第一个读。每调用一次，世界走 15 分钟：① 手上没事的人拿到感知、做一个决定；② 规则结算这个动作（成没成、花多久）；③ 每个人的身体按天气和正在做的事更新；④ 岛上的水、资源、天气往前走。',
    'function perceive(': '把“世界的真实状态”翻成这个人能感知到的文字：时间、身体感觉、眼前、脚边、随身物品、记得的地点、最近经历。没有坐标和精确数字。',
    'function resolve(': '规则结算：AI 说要做什么，这里决定能不能做、花多久、多累、得到什么。每种动作（move、forage、drink、eat……）一个分支。',
    'function create(': '新建一局：按种子生成岛、天气日历和求生者。',
    'const ACTION_GUIDE': '动作说明书全文，原样放进发给 AI 的系统设定里。AI 只能从这里列的动作选一个，并按 JSON 格式回答。',
    'const HARD': '裁判硬上限表（模拟设定）：限制耗时、成功率、产出、伤情、燃料、存水等，防止裁判编造数值。',
    'function refereePrompt(': '给 AI 裁判看的系统提示词与分类后的效果基表，规定它只能挑选基编号和份数。',
    'function normalize(': '把裁判返回的 JSON 严格截断到 HARD 硬上限内，并记录被截断的字段。',
    'function settle(': '结算自由做法：逐个检查材料、工具、地点、天气与柴湿，按种子掷骰并记账。',
    'const ITEMS': '物品定义表（168 种自制/加工/穿戴/食物/容器物品及单位、容量、热量等）。',
    'const STRUCTS': '原地设施定义表（34 种火堆、集雨阵、棚子、鱼笼、晒架、床铺等）。',
    'const add =': '注册效果基的辅助函数，下方逐行注册全部 387 条效果基（M/F/S/U/G/E/W/X/H）。',
    'function buildMessages(': '拼提示词：系统设定（身份、性格、经验库、动作说明书）+ 最近 4 轮“看到什么→做了什么” + 此刻的感知。',
    'function makeCaller(': '真正去调用模型接口的地方（在线 API、同济 AGI 或本地 Ollama），含温度、重试、限流处理。',
    'function parseAction(': '从模型的回答里取出 JSON 动作，顺手修中文引号、多余逗号等小毛病。',
    'function llmPolicy(': 'AI 决策的完整流程：拼提示词 → 调模型 → 解析；格式不对重试一次，还不对就由规则策略代做并标成 fallback。',
    'const RULES': '五种规则策略（不用 AI 的对照组）：原地等待、觅食优先、集雨建设、协作、随机游走。',
    'async function trainingExamples(': '导出训练数据：把每次 AI 看到的提示词和它的回答配成一对。',
    'const BODY': '身体相关参数：体重、缺水几 % 开始没力气、几 % 致死、体温界限、湿度风速日晒的设定。',
    'const HARVEST': '采集规则：每种东西一次采多少、每天最多、成功率、花多久。',
    'const EAT': '吃东西的换算：一个椰果多少水、多少肉；鱼贝蟹多少可食肉。',
    'const ACTION': '行动参数：一次喝多少、走多久、夜里和雨天走多慢、摔倒概率、集雨器材料、听见看见的距离。',
    'function step(': '身体走一段时间（网站每次 15 分钟 = 3 轮 × 5 分钟）：把气温、湿度、风、日晒、活动强度写进身体模型，逐轮计算，再检查会不会死或倒下。',
    'function feelings(': '把身体数字翻成“有点渴”“很累”这样的感觉，AI 只能读到这些。',
    'function capacity(': '行动能力系数（20%–100%）：缺水、累、伤、体温异常、低血糖会打折，乘在走路速度和采集成功率上。',
    'function collapseAction(': '“倒下”时被迫做的事：中暑或力竭躺 2 小时，困到撑不住睡 4 小时。',
    'function observe(': '六个方向的观察文字：看得见什么、多远、在哪个方向。',
    'function weather(': '某时某地的天气：气温按当天最高最低走一天一个来回，下雨按日历，雨带从东往西扫过。',
    'function tick(': '岛自己往前走：岩池和集雨器进水蒸发、资源再生、生态变化。',
    'function reflectionMessages(': '一条命结束后，把结局、常见失败和部分经过交给 AI，让它写 3–6 条经验。',
    'function cleanLessons(': '把 AI 写的经验清理成整齐的条目。',
    'function addLessons(': '把新经验并进经验库，重复的合并，每条标明来自第几条命。',
    'function mergeMessages(': '经验库太长时，让 AI 精简合并。',
    'function newWorld(': '轮回实验里开下一条命的新世界。',
    'async function runJob(': '轮回实验的主循环：一条命跑到死 → 写反思 → 带着经验开下一条。',
    'function snap(': '拍快照：只读身体和世界里已有的数字。',
    'function explain(': '两张快照相减，按身体模型的口径写成一句句白话（出汗多少、尿和呼吸多少、消耗多少、体温为什么变）。'
  };
  const cache = new Map();
  async function load(file) {
    if (!cache.has(file)) cache.set(file, fetch(file, { cache: 'no-cache' }).then(r => { if (!r.ok) throw Error('HTTP ' + r.status); return r.text(); }));
    return cache.get(file);
  }

  /* ---------- 源码查看器 ---------- */
  /* 把一行代码切成“代码 + 注释”两段，注释（大多是中文说明）单独上色，方便只看说明。 */
  function colorize(lines) {
    let inBlock = false;
    return lines.map(l => {
      let code = '', cm = '', i = 0, q = null;
      while (i < l.length) {
        if (inBlock) { const e = l.indexOf('*/', i); if (e < 0) { cm += l.slice(i); i = l.length; } else { cm += l.slice(i, e + 2); i = e + 2; inBlock = false; } continue; }
        const c = l[i];
        if (q) { code += c; if (c === '\\') { code += l[i + 1] || ''; i += 2; continue; } if (c === q) q = null; i++; continue; }
        if (c === "'" || c === '"' || c === '`') { q = c; code += c; i++; continue; }
        if (c === '/' && l[i + 1] === '/') { cm += l.slice(i); break; }
        if (c === '/' && l[i + 1] === '*') { inBlock = true; cm += '/*'; i += 2; continue; }
        if (cm) { cm += c; } else code += c;
        i++;
      }
      return { code, cm, isCm: !code.trim() && !!cm.trim() };
    });
  }
  /* 从某一行开始按花括号配对，找出这个函数（或常量）到哪一行结束。 */
  function blockEnd(lines, start) {
    let depth = 0, seen = false;
    for (let i = start; i < lines.length; i++) {
      const t = lines[i].replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '');
      for (const ch of t) { if (ch === '{' || ch === '[') { depth++; seen = true; } else if (ch === '}' || ch === ']') depth--; }
      if (seen && depth <= 0) return i;
      if (i - start > 1500) break;
    }
    return lines.length - 1;
  }
  let current = '', currentNeedle = '';
  async function show(file, needle) {
    const fileSel = $('srcFile'), jumpSel = $('srcJump');
    let text;
    if (file !== current) {
      fileSel.value = file;
      const f = FILES.find(x => x[0] === file);
      jumpSel.innerHTML = '<option value="">（整个文件）</option>' + (f ? f[3] : []).map(n => `<option value="${esc(n)}">${esc(n.replace(/^(async )?function |^const /, '').replace('(', '()'))}${NOTES[n] ? ' · ' + esc(NOTES[n].slice(0, 14)) + '…' : ''}</option>`).join('');
      $('srcMsg').textContent = '读取中…';
      try { text = await load(file); } catch (e) { $('srcMsg').textContent = '读取失败（' + e.message + '），请用右边的链接去代码仓库看'; $('code').textContent = ''; current = ''; return; }
      current = file;
    }
    text = await load(file);
    currentNeedle = needle || '';
    const lines = text.split('\n'), col = colorize(lines);
    let line = 0, from = 0, to = lines.length - 1;
    if (needle) { line = lines.findIndex(l => l.includes(needle)) + 1; jumpSel.value = needle; } else jumpSel.value = '';
    const only = $('srcOnly').checked && line > 0, cmOnly = $('srcCm').checked;
    if (only) { from = line - 1; while (from > 0 && col[from - 1].isCm) from--; to = blockEnd(lines, line - 1); }
    const q = $('srcFind').value.trim();
    let hits = 0, html = '';
    for (let i = from; i <= to; i++) {
      const c = col[i];
      if (cmOnly && !c.cm.trim()) continue;
      const hit = q && lines[i].includes(q); if (hit) hits++;
      const body = cmOnly ? `<span class="cm">${esc(c.cm)}</span>` : `${esc(c.code)}${c.cm ? `<span class="cm">${esc(c.cm)}</span>` : ''}`;
      html += `<div id="L${i + 1}" class="${hit ? 'q' : ''}${i + 1 === line ? ' hit' : ''}"><span class="n">${i + 1}</span>${body}</div>`;
    }
    $('code').innerHTML = html || '<div class="hint" style="padding:8px">（这一段没有注释）</div>';
    const f = FILES.find(x => x[0] === file);
    $('srcNote').innerHTML = needle && NOTES[needle] ? `<b>${esc(needle.replace(/^(async )?function |^const /, '').replace('(', '()'))}</b>：${esc(NOTES[needle])}` : f ? `<b>${esc(f[1])}</b>（${esc(file)}）：${esc(f[2])}` : esc(file);
    $('srcMsg').textContent = `共 ${lines.length} 行${only ? `，现在只显示第 ${from + 1}–${to + 1} 行` : ''}${q ? `，“${q}”出现在 ${hits} 行（绿底）` : ''}`;
    $('srcGh').href = GH + file + (line ? '#L' + line : '');
    const box = $('code');
    const el = line && $('L' + line);
    box.scrollTop = el && !only ? el.offsetTop - box.offsetTop - 40 : 0;
  }

  function initViewer() {
    $('fileTable').innerHTML = FILES.map(([f, zh, what]) => `<tr><td><button class="jump" data-f="${esc(f)}">${esc(zh)}</button><br><small class="hint">${esc(f)}</small></td><td class="hint">${esc(what)}</td></tr>`).join('');
    $('srcFile').innerHTML = FILES.map(([f, zh]) => `<option value="${esc(f)}">${esc(zh)}（${esc(f)}）</option>`).join('');
    $('srcFile').addEventListener('change', e => show(e.target.value));
    $('srcJump').addEventListener('change', e => show(current, e.target.value));
    for (const id of ['srcOnly', 'srcCm']) $(id).addEventListener('change', () => show(current, currentNeedle));
    let t; $('srcFind').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => show(current, currentNeedle), 250); });
    $('srcNext').addEventListener('click', () => {
      const hs = [...$('code').querySelectorAll('div.q')]; if (!hs.length) return;
      const box = $('code'), top = box.scrollTop + 41;
      const nx = hs.find(h => h.offsetTop - box.offsetTop > top) || hs[0];
      box.scrollTop = nx.offsetTop - box.offsetTop - 40;
    });
    document.addEventListener('click', e => {
      const b = e.target.closest('.jump');
      if (!b) return;
      e.preventDefault();
      if (!FILES.some(x => x[0] === b.dataset.f)) FILES.push([b.dataset.f, b.dataset.f, '', []]), $('srcFile').insertAdjacentHTML('beforeend', `<option value="${esc(b.dataset.f)}">${esc(b.dataset.f)}</option>`);
      show(b.dataset.f, b.dataset.n || '');
      $('src').scrollIntoView({ behavior: 'smooth' });
    });
    show(FILES[0][0], FILES[0][3][0]);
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
      `糖原 ${Math.round(b.glycogen_kcal)} 千卡，缺水 ${b.water_deficit_L.toFixed(2)} L，劳累 ${Math.round(b.fatigue)}，困意 ${Math.round(100 * (b.sleep_pressure || 0))}，心率 ${Math.round(b.heart_rate_bpm || 0)}，核心体温 ${b.core_temp_c.toFixed(1)} ℃`,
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
      $('dmMsgs').innerHTML = msgs.map(m => `<div class="msg ${m.role}"><div class="role">${m.role === 'system' ? '系统设定 + 动作说明书（system）' : m.role === 'user' ? '此刻的感知（user）' : m.role}</div><div class="box">${esc(m.content)}</div></div>`).join('');
      const chars = msgs.reduce((a, m) => a + m.content.length, 0);
      $('dmLen').textContent = `这次一共 ${chars} 个字符。`;

      const ans = JSON.stringify(sampleAnswer(p, $('dmPick').value), null, 1);
      $('dmAnswer').textContent = ans;
      const out = P.parseAction(ans);
      $('dmParsed').textContent = `action = ${JSON.stringify(out.action)}\n想法 = ${out.thought}\n记下 = ${out.note || '（空）'}`;

      const before = bodyText(s.body, B), h0 = world.island.hour, n0 = world.log.length, X = window.SimExplain, snap0 = X && X.snap(world, s);
      let first = true;
      const decide = () => first ? (first = false, { action: out.action, meta: { source: 'demo', thought: out.thought, note: out.note } }) : { action: { type: 'rest', hours: 0.25 }, meta: { source: 'demo' } };
      await E.step(world, decide);
      while (!world.finished && s.current && world.island.hour < h0 + 8) await E.step(world, decide);
      const logs = world.log.slice(n0).map(e => e.text);
      $('dmLog').textContent = (logs.length ? logs.join('\n') : '（没有新记录）') + `\n\n用时：${(world.island.hour - h0).toFixed(2)} 小时（规则算的，不是模型说的）`;
      $('dmBody').textContent = `动作前：\n${before}\n\n动作后：\n${bodyText(s.body, B)}`;
      if (X) $('dmXp').innerHTML = X.html(snap0, X.snap(world, s), `这个动作前后（${(world.island.hour - h0).toFixed(2)} 小时）的完整账`);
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
