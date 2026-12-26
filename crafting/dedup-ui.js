/* A 任务：查重补缺四步（查重→创造→检查→导出）的前端逻辑。
   独立模块，不读取/修改原有实验存档、不写主站文件。数据来自 shared/ 的 catalog/aliases/ranges/gaps，
   校验与查重复用 shared/validate.js、shared/dedupe.js（同一份逻辑，和命令行一致）。
   审查员语义查/拟参数通过页面现有的“请审查员”聊天室承载（data-ask），不在本模块重复造模型调用。 */
(function () {
  'use strict';
  // 新四步元素优先在 #dedup-flow 作用域内查找，避免受其他节点影响。
  const $ = id => {
    const flow = document.getElementById('dedup-flow');
    return (flow && flow.querySelector('#' + id)) || document.getElementById(id);
  };
  let idNumDirty = false;
  const DRAFT_KEY = 'olorua.crafting.dedup.draft.v1';
  const GAP_KEY = 'olorua.crafting.dedup.gaps.v1';
  const OPS = ['make', 'build', 'use', 'gather', 'water', 'scout', 'hunt', 'eat'];
  const PREFIX = { make: 'M', build: 'S', use: 'U', gather: 'G', water: 'W', scout: 'X', hunt: 'H', eat: 'E' };
  const NEEDS = ['fire', 'sun', 'dry', 'daylight', 'shore', 'woods', 'camp', 'shelter', 'rack:dry', 'rack:smoke', 'hearth', 'rain', 'dawn', 'night_ok'];
  const USE_KINDS = ['fuel', 'collect', 'fill', 'drink_carried', 'drink_catch', 'dry_clothes', 'soak', 'rain_fill', 'dry_wood', 'dismantle', 'pour_catch', 'dew_catch'];
  const KIND_ALIAS = { 工具: 'tool', 容器: 'container', 食物: 'food', 材料: 'material', 穿戴: 'wear', 装备: 'wear', 器具: 'tool' };
  const OP_ALIAS = { 制造: 'make', 制作: 'make', 建造: 'build', 搭建: 'build', 使用: 'use', 采集: 'gather', 取水: 'water', 进食: 'eat', 狩猎: 'hunt', 侦察: 'scout' };
  const STRUCT_FIELDS = { effect: ['fire', 'hearth', 'trap', 'rack', 'catch'], rack: ['dry', 'smoke'] };

  let catalog = null, aliases = null, ranges = null, gaps = null, validator = null, deduper = null;

  const text = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  const val = id => { const e = $(id); return e ? String(e.value).trim() : ''; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function loadData() {
    try {
      const [c, a, r, g] = await Promise.all([
        fetch('shared/catalog.json?v=20261226c', { cache: 'no-cache' }).then(x => x.json()),
        fetch('shared/aliases.json?v=20261226c', { cache: 'no-cache' }).then(x => x.json()),
        fetch('shared/ranges.json?v=20261226c', { cache: 'no-cache' }).then(x => x.json()),
        fetch('shared/gaps.json?v=20261226c', { cache: 'no-cache' }).then(x => x.json())
      ]);
      catalog = c; aliases = a; ranges = r; gaps = g;
      validator = window.CandidateValidator || null;
      deduper = window.CandidateDedupe || null;
      if (!validator || !deduper) throw Error('校验器或查重模块未加载');
      fillMenus();
      restoreDraft();
      text('dedup-search-hint', '本地查重已就绪（主站 ' + catalog.bases.length + ' 条基）。不调模型、不花钱。');
    } catch (e) {
      text('dedup-search-hint', '数据加载失败：' + e.message + '。请用本地服务器打开（python -m http.server），不要直接双击 HTML。');
    }
  }

  function fillMenus() {
    const opSel = $('dedup-op');
    if (opSel) {
      opSel.innerHTML = (catalog.ops || OPS).map(o => '<option value="' + esc(o) + '">' + esc(o) + '</option>').join('');
      if (opSel.value !== 'make') opSel.value = 'make'; // 默认 make，避免 op 与编号前缀错配
    }
    const pre = $('dedup-id-prefix');
    if (pre) pre.innerHTML = Object.values(PREFIX).map(k => '<option value="' + k + '">' + k + '</option>').join(''); // 显示 M/S/U 字母前缀
    const needs = $('dedup-needs');
    if (needs) needs.innerHTML = '<option value="">无</option>' + (catalog.needs || NEEDS).map(n => '<option value="' + esc(n) + '">' + esc(n) + '</option>').join('');
    const uk = $('dedup-use-kind');
    if (uk) uk.innerHTML = '<option value="">不需要</option>' + (catalog.useKinds || USE_KINDS).map(k => '<option value="' + esc(k) + '">' + esc(k) + '</option>').join('');
    const st = $('dedup-struct');
    if (st) st.innerHTML = '<option value="">新设施（暂不支持表单新建，请在 JSON 手填或先问审查员）</option>' + Object.keys(catalog.structs || {}).map(s => '<option value="' + esc(s) + '">' + esc(s) + '</option>').join('');
    setPrefix('make');
  }

  function setPrefix(op, forceNum = false) {
    const pre = $('dedup-id-prefix');
    if (pre && PREFIX[op]) {
      pre.value = PREFIX[op];
      const num = $('dedup-id-num');
      const max = (catalog && catalog.prefixes && catalog.prefixes[PREFIX[op]]) || 0;
      if (num && (forceNum || !num.value || !idNumDirty)) num.value = String(max + 1); // 默认接在现有最大号后，不撞号
    }
  }

  function parsePairs(s) {
    const out = {};
    for (const part of String(s || '').split(/[,，]/)) {
      const p = part.trim(); if (!p) continue;
      const i = p.search(/[:：]/); if (i < 0) continue;
      const k = p.slice(0, i).trim(), v = Number(p.slice(i + 1).trim());
      if (k && isFinite(v)) out[k] = v;
    }
    return out;
  }

  /* 从表单构造一个标准候选批次（olorua-candidates-1 / entries 格式），供校验、试玩和导出共用。 */
  function buildBatch() {
    const name = val('dedup-name');
    const op = val('dedup-op') || 'make';
    const prefix = val('dedup-id-prefix') || PREFIX[op];
    const num = val('dedup-id-num') || '1';
    const id = prefix + String(num).padStart(2, '0');
    const kind = val('dedup-kind') || 'tool';
    const unit = val('dedup-unit') || '个';
    const note = val('dedup-note') || '模拟设定';
    const itemDef = { kind, unit, status: '候选', note };
    if (kind === 'container' && val('dedup-L')) itemDef.L = Number(val('dedup-L'));
    if (kind === 'food' && val('dedup-kcal')) itemDef.kcal = Number(val('dedup-kcal'));
    if (val('dedup-kg')) itemDef.kg = Number(val('dedup-kg'));
    const parsedOut = parsePairs(val('dedup-out'));
    const out = Object.keys(parsedOut).length ? parsedOut : (op === 'make' && name ? { [name]: 1 } : {});
    const vs = val('dedup-vs');
    const entry = {
      status: '候选', id, op, name: name || '未命名物品',
      hours: val('dedup-hours') !== '' ? Number(val('dedup-hours')) : 0.5,
      met: val('dedup-met') !== '' ? Number(val('dedup-met')) : 2.5,
      success: val('dedup-success') !== '' ? Number(val('dedup-success')) : 0.8,
      injury: val('dedup-injury') !== '' ? Number(val('dedup-injury')) : 0,
      in: parsePairs(val('dedup-in')),
      out,
      tools: val('dedup-tools').split(/[,，]/).map(s => s.trim()).filter(Boolean),
      needs: val('dedup-needs') ? [val('dedup-needs')] : [],
      note
    };
    if (name) entry.item = { [name]: itemDef };
    if (op === 'use' && val('dedup-use-kind')) entry.kind = val('dedup-use-kind');
    if (op === 'build' && val('dedup-struct')) entry.struct = val('dedup-struct');
    if (vs) entry.vs = vs;
    const today = new Date().toISOString().slice(0, 10);
    return {
      schema: 'olorua-candidates-1', batch: 99, theme: 'Crafting 补缺',
      created: today,
      rule_version: (catalog && catalog.source && catalog.source.rulesVersion) || '',
      status: '候选', note: 'Crafting 补缺生成，全部模拟设定；人审核后才并入主站。',
      entries: [entry],
      status_log: [{ date: today, from: null, to: '候选', by: '研究者（Crafting 补缺）', note: '本地草稿，未复核、未试玩、未入主站' }]
    };
  }

  function dedupeSearch() {
    const q = val('dedup-query');
    if (!q) { text('dedup-result', '请先写一句物品描述。'); return; }
    if (!deduper || !catalog) { text('dedup-result', '数据还没加载好。'); return; }
    const r = deduper.dedupe(q, catalog, aliases);
    const out = $('dedup-result');
    if (r.level === '已有') {
      out.innerHTML = '<div class="dedup-hit ok"><b>已有，不用重造。</b>主站/候选库里找到：' + r.matches.map(m => esc(m.name)).join('、') + '。可直接在主站用。</div>';
    } else if (r.level === '相似') {
      out.innerHTML = '<div class="dedup-hit warn"><b>有相似物品，先看差在哪。</b><ul>' + r.matches.map(m => '<li>' + esc(m.name) + '（' + esc(m.why) + (m.id ? '，' + esc(m.id) : '') + '）</li>').join('') + '</ul>要么“就用这个”，要么在下面②的“和已有物品的区别”里写清为什么单列。</div>';
    } else {
      out.innerHTML = '<div class="dedup-hit none"><b>没有，可以创造。</b>主站和候选库都没找到相同或相近的。到下面②按主站格式填。</div>';
    }
    saveDraft();
  }

  function askJudge(kind) {
    const thought = $('thought'), studio = $('studio');
    const hintId = kind === 'fill' ? 'dedup-export-status' : 'dedup-search-hint';
    if (!thought) { text(hintId, '找不到审查员聊天室，请先打开“和审查员自由聊”。'); return; }
    if (studio && !studio.open && typeof studio.showModal === 'function') studio.showModal();
    const q = val('dedup-query') || val('dedup-name');
    const prefix = kind === 'fill' ? '请只按主站已有字段帮我拟一份候选物品的数字和措辞（不要自创字段或公式），我确认后才写入：\n' : '请帮我查主站和候选库里有没有下面这件物品、有没有相似的，说明差在哪：\n';
    thought.value = (thought.value ? thought.value + '\n' : '') + prefix + (q || '（未填写）');
    thought.focus();
  }

  function addGap() {
    const name = val('dedup-name') || '未命名物品';
    const want = prompt('想要的效果（主站结算不了的，例如“防感染”“提高获救概率”）：', '');
    if (!want) return;
    const why = prompt('为什么需要这个效果？', '') || '';
    let list = [];
    try { list = JSON.parse(localStorage.getItem(GAP_KEY) || '[]'); if (!Array.isArray(list)) list = []; } catch (_) { list = []; }
    list.push({ id: 'GAP-UI-' + String(list.length + 1).padStart(3, '0'), item: name, kind: '缺效果类型', want, why, suggest: '', source: 'Crafting 补缺', status: '待定' });
    try { localStorage.setItem(GAP_KEY, JSON.stringify(list)); } catch (_) { text('dedup-export-status', '浏览器存储已满，效果缺口暂未能持久化保存，请先下载候选 JSON 备份。'); return; }
    text('dedup-export-status', '已记进效果缺口清单（本机 ' + list.length + ' 条）。可点“下载候选 JSON”一起带走；不会硬凑成别的效果。');
  }

  function runCheck() {
    if (!validator || !catalog) { text('dedup-check-1-out', '数据未就绪。'); return; }
    const batch = buildBatch();
    const r = validator.validate(batch.entries, catalog, ranges);
    const fmt = item => (item.at ? '[' + esc(item.at) + '] ' : '') + esc(item.message);
    const errHtml = r.errors.length ? '<ul>' + r.errors.map(e => '<li>' + fmt(e) + '</li>').join('') + '</ul>' : '<b class="ok">没有错误。</b>';
    const warnHtml = r.warnings.length ? '<ul>' + r.warnings.map(w => '<li>' + fmt(w) + '</li>').join('') + '</ul>' : '<b class="ok">没有偏离。</b>';
    $('dedup-check-1-out').innerHTML = '错误 ' + r.errors.length + ' 条' + errHtml;
    $('dedup-check-2-out').innerHTML = '警告 ' + r.warnings.length + ' 条（只提醒，不拦导出）' + warnHtml;
    text('dedup-check-3-out', '检查通过后导出候选 JSON，在仓库运行：node tools/crafting-trial.cjs <候选.json> --seed 42 --hours 72。本浏览器不跑引擎试玩；它只查“会不会把游戏玩坏/刷产出”，不证明效果好。');
    window.__dedupLastCheck = r;
    saveDraft();
  }

  function effectsCode(batch) {
    const b = (batch.entries && batch.entries[0]) || (batch.bases && batch.bases[0]) || {};
    const itemsObj = b.item || batch.items || {};
    const structsObj = (b.struct && typeof b.struct === 'object' ? b.struct : null) || batch.structs || {};
    const lines = [];
    if (Object.keys(itemsObj).length) {
      const items = Object.entries(itemsObj).map(([k, v]) => {
        const parts = ["kind: '" + v.kind + "'", "unit: '" + v.unit + "'"];
        if (v.L != null) parts.push('L: ' + v.L);
        if (v.kcal != null) parts.push('kcal: ' + v.kcal);
        if (v.kg != null) parts.push('kg: ' + v.kg);
        if (v.warm != null) parts.push('warm: ' + v.warm);
        if (v.sun_shade != null) parts.push('sun_shade: ' + v.sun_shade);
        if (v.rainproof != null) parts.push('rainproof: ' + v.rainproof);
        if (v.guard != null) parts.push('guard: ' + v.guard);
        return '    ' + JSON.stringify(k) + ': { ' + parts.join(', ') + ' }';
      });
      lines.push('// ITEMS（加进 sim/effects.js 的 ITEMS）：', items.join(',\n'));
    }
    if (Object.keys(structsObj).length) {
      lines.push('// STRUCTS（加进 STRUCTS）：', Object.entries(structsObj).map(([k, v]) => '    ' + JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n'));
    }
    const bparts = [
      "'" + b.id + "'", "'" + b.op + "'", "'" + String(b.name || '').replace(/'/g, "\\'") + "'",
      JSON.stringify({ hours: b.hours, met: b.met, success: b.success, injury: b.injury, in: b.in, out: b.out, tools: b.tools, needs: b.needs, ...(b.kind ? { kind: b.kind } : {}), ...(typeof b.struct === 'string' ? { struct: b.struct } : {}), note: b.note })
    ];
    lines.push('// 基（加进 B，编号接现有最大号后，不撞号）：', '  add(' + bparts.join(', ') + ');');
    lines.push('// 以上全部为模拟设定；并入主站须由人修改 sim/effects.js、升规则版本号、记改动记录。');
    return lines.join('\n');
  }

  function doExport() {
    const batch = buildBatch();
    const r = window.__dedupLastCheck;
    let gapsLocal = [];
    try { gapsLocal = JSON.parse(localStorage.getItem(GAP_KEY) || '[]'); if (!Array.isArray(gapsLocal)) gapsLocal = []; } catch (_) { gapsLocal = []; }
    const pkg = {
      note: 'A 任务 Crafting 补缺导出包。全部模拟设定；不是本岛实测；并入主站须人审核。',
      candidate: batch,
      check: r ? { errors: r.errors, warnings: r.warnings } : null,
      trial: '未跑（浏览器不跑引擎试玩）。在仓库运行 node tools/crafting-trial.cjs <候选.json> --seed 42 --hours 72',
      gaps: gapsLocal,
      confirm: { researcher: false, reviewer: false, note: '双方确认须由研究者在主站流程完成，本导出包不代替。' },
      effects_code: effectsCode(batch)
    };
    const out = $('dedup-export-out');
    if (out) out.value = JSON.stringify(pkg, null, 2);
    window.__dedupLastExport = pkg;
    text('dedup-export-status', '导出包已生成（含检查三项结果与“模拟设定”标注）；哪项没过写在 check 里。并入主站要人来做。');
    saveDraft();
    try { window.dispatchEvent(new CustomEvent('olorua:dedup-exported', { detail: { name: batch.entries[0].name, id: batch.entries[0].id } })); } catch (_) {}
  }

  function formatPairs(v) {
    if (!v) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'object') return Object.entries(v).map(([k, n]) => k + ':' + n).join(', ');
    return '';
  }
  function applyDraftFields(obj, opts) {
    if (!obj || typeof obj !== 'object') return false;
    const o = opts || {};
    const set = (id, v) => {
      const e = $(id);
      if (!e || v == null) return;
      const s = String(v);
      if (e.tagName === 'SELECT') {
        if ([...e.options].some(opt => opt.value === s)) e.value = s;
      } else e.value = s;
    };
    const itemKeys = (obj.item && typeof obj.item === 'object' && !Array.isArray(obj.item)) ? Object.keys(obj.item) : [];
    const rawName = obj.name || obj.物品名称 || obj.名称 || (itemKeys.length === 1 ? itemKeys[0] : '');
    const partial = o.partial === true || (o.partial !== false && !rawName && !!val('dedup-name'));
    const name = rawName || (partial ? val('dedup-name') : '');
    const itemDef = (name && obj.item && typeof obj.item === 'object' && obj.item[name])
      || (itemKeys.length === 1 ? obj.item[itemKeys[0]] : null) || {};
    const rawOp = obj.op ?? obj.效果类型;
    const hasOp = rawOp != null && rawOp !== '';
    const normOp = hasOp ? (OP_ALIAS[String(rawOp).trim()] || String(rawOp).trim()) : '';
    const op = normOp || (partial ? (val('dedup-op') || 'make') : 'make');
    if (rawName || !partial) {
      set('dedup-name', rawName);
      set('dedup-query', rawName);
    }
    if (hasOp || !partial) {
      set('dedup-op', op);
      idNumDirty = false;
      setPrefix(op, true);
    }
    const rawItemKind = itemDef.kind || (op !== 'use' ? (obj.kind || obj.物品种类 || obj.种类) : '') || '';
    const itemKind = rawItemKind ? (KIND_ALIAS[String(rawItemKind).trim()] || String(rawItemKind).trim()) : '';
    const useKind = op === 'use' ? (obj.kind || obj.use_kind || obj.useKind || '') : (obj.use_kind || obj.useKind || '');
    if (itemKind || !partial) set('dedup-kind', itemKind || 'tool');
    const unitVal = itemDef.unit || obj.unit || obj.单位;
    if (unitVal != null || !partial) set('dedup-unit', unitVal || '个');
    const lVal = itemDef.L ?? obj.L ?? obj.容量;
    if (lVal != null || !partial) set('dedup-L', lVal ?? '');
    const kcalVal = itemDef.kcal ?? obj.kcal ?? obj.热量;
    if (kcalVal != null || !partial) set('dedup-kcal', kcalVal ?? '');
    const kgVal = itemDef.kg ?? obj.kg ?? obj.质量;
    if (kgVal != null || !partial) set('dedup-kg', kgVal ?? '');
    if (useKind || !partial) set('dedup-use-kind', useKind);
    const rawStruct = obj.struct ?? obj.设施;
    if (rawStruct !== undefined || !partial) {
      const structName = (rawStruct && typeof rawStruct === 'object') ? (Object.keys(rawStruct)[0] || '') : (rawStruct || '');
      set('dedup-struct', structName);
    }
    const rawIn = obj.in ?? obj.原料;
    if (rawIn !== undefined || !partial) set('dedup-in', formatPairs(rawIn));
    const rawOut = obj.out ?? obj.产出;
    if (rawOut !== undefined || !partial) set('dedup-out', formatPairs(rawOut));
    const t = obj.tools ?? obj.工具;
    if (t !== undefined || !partial) set('dedup-tools', t == null ? '' : (Array.isArray(t) ? t.join(', ') : String(t)));
    const n = obj.needs ?? obj.条件;
    let extraNeedsNote = '';
    if (n !== undefined || !partial) {
      if (Array.isArray(n) && n.length > 1) extraNeedsNote = '（提示：参数含多项条件 ' + n.join('、') + '，表单仅保留首项 ' + (n[0] || '') + '）';
      set('dedup-needs', n == null ? '' : (Array.isArray(n) ? (n[0] || '') : String(n)));
    }
    const hVal = obj.hours ?? obj.耗时;
    if (hVal != null || !partial) set('dedup-hours', hVal ?? '0.5');
    const metVal = obj.met ?? obj.MET;
    if (metVal != null || !partial) set('dedup-met', metVal ?? '2.5');
    const sucVal = obj.success ?? obj.成功率;
    if (sucVal != null || !partial) set('dedup-success', sucVal ?? '0.8');
    const injVal = obj.injury ?? obj.受伤率;
    if (injVal != null || !partial) set('dedup-injury', injVal ?? '0');
    const noteVal = obj.note ?? obj.说明 ?? itemDef.note;
    if (noteVal !== undefined || !partial) set('dedup-note', noteVal || '');
    const vsVal = obj.vs ?? obj.区别;
    if (vsVal !== undefined || !partial) set('dedup-vs', vsVal || '');
    // 清空上一件物品的过期检查/导出结果，避免误看旧结论
    window.__dedupLastExport = null;
    window.__dedupLastCheck = null;
    text('dedup-check-1-out', '参数已更新，请重新点“跑检查”。');
    text('dedup-check-2-out', '参数已更新，请重新点“跑检查”。');
    const expOut = $('dedup-export-out'); if (expOut) expOut.value = '';
    text('dedup-export-status', '已填入最新参数。' + extraNeedsNote + '导出不受检查意见限制。');
    saveDraft();
    return true;
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type: type || 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function saveDraft() {
    try {
      const ids = ['dedup-query', 'dedup-name', 'dedup-kind', 'dedup-unit', 'dedup-L', 'dedup-kcal', 'dedup-kg', 'dedup-id-prefix', 'dedup-id-num', 'dedup-op', 'dedup-use-kind', 'dedup-struct', 'dedup-in', 'dedup-out', 'dedup-tools', 'dedup-needs', 'dedup-hours', 'dedup-met', 'dedup-success', 'dedup-injury', 'dedup-note', 'dedup-vs'];
      const d = {}; for (const id of ids) { const e = $(id); if (e) d[id] = e.value; }
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch (_) {}
  }
  function restoreDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!d) return;
      for (const [id, v] of Object.entries(d)) { const e = $(id); if (e) e.value = v; }
      const pre = d['dedup-id-prefix'] || PREFIX[d['dedup-op'] || 'make'];
      const suggested = String(((catalog && catalog.prefixes && catalog.prefixes[pre]) || 0) + 1);
      if (d['dedup-id-num'] && String(d['dedup-id-num']) !== suggested) idNumDirty = true;
    } catch (_) {}
  }

  function bind() {
    if (!$('dedup-flow')) return;
    const on = (id, fn) => { const e = $(id); if (e) e.addEventListener('click', fn); };
    on('dedup-search', dedupeSearch);
    on('dedup-ask-judge', () => askJudge('dedup'));
    on('dedup-ask-judge-fill', () => askJudge('fill'));
    on('dedup-add-gap', addGap);
    on('dedup-check', runCheck);
    on('dedup-export', doExport);
    on('dedup-download-candidate', () => {
      const pkg = window.__dedupLastExport || { candidate: buildBatch() };
      const ent = pkg.candidate.entries[0];
      download('olorua-dedup-candidate-' + ent.id + '.json', JSON.stringify(pkg, null, 2), 'application/json');
      try { window.dispatchEvent(new CustomEvent('olorua:dedup-exported', { detail: { name: ent.name, id: ent.id } })); } catch (_) {}
    });
    on('dedup-copy-code', () => {
      const pkg = window.__dedupLastExport || { effects_code: effectsCode(buildBatch()) };
      const t = $('dedup-export-out'); if (t) { t.value = pkg.effects_code; t.select(); }
      if (navigator.clipboard) navigator.clipboard.writeText(pkg.effects_code).catch(() => {});
      text('dedup-export-status', '已把 effects.js 代码行放进预览框并尝试复制，请检查后粘贴。');
    });
    const opSel = $('dedup-op'); if (opSel) opSel.addEventListener('change', () => setPrefix(opSel.value, !idNumDirty));
    const numEl = $('dedup-id-num'); if (numEl) numEl.addEventListener('input', () => { idNumDirty = !!numEl.value; });
    const flow = $('dedup-flow');
    if (flow) flow.addEventListener('change', e => {
      if (e.target && e.target.matches && e.target.matches('input, select, textarea')) {
        window.__dedupLastExport = null;
        window.__dedupLastCheck = null;
        saveDraft();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { bind(); loadData(); });
  else { bind(); loadData(); }
  window.OloruaDedup = { buildBatch, dedupeSearch, runCheck, doExport, effectsCode, applyDraftFields };
}());
