/* 生存日记小说风 PDF 导出（零依赖、无外部请求、纯矢量打印）：
   点击“导出 PDF（小说排版）”打开排好版的文学阅读页面并自动唤起浏览器打印对话框（选择“另存为 PDF”）。
   前面按“封面 → 卷/命 → 天/章 → 正文”排成纸质小说质感，末尾另起一页附“复核资料”，兼顾阅读与研究复核。 */
(function (G) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function formatStep(t) {
    const lines = String(t || '').split('\n').filter(Boolean);
    if (!lines.length) return '';
    const out = [];
    const first = lines[0];
    if (/^第\d+天/.test(first)) {
      out.push(`<div class="st-time">${esc(first)}</div>`);
      lines.shift();
    }
    for (const raw of lines) {
      const l = raw.trim();
      if (!l) continue;
      if (/^[　\s]*→/.test(raw)) {
        const clean = raw.replace(/^[　\s]*→\s*/, '');
        const bad = /没成|失败|采光了|做不到|不够|采不了|点不着|没找到|倒下了|中断/.test(clean);
        out.push(`<p class="st-res${bad ? ' bad' : ''}"><span>→</span>${esc(clean)}</p>`);
      } else if (l.startsWith('心想：')) {
        out.push(`<blockquote class="st-thought">${esc(l.slice(3))}</blockquote>`);
      } else if (l.startsWith('记在心里：')) {
        out.push(`<p class="st-memo"><em>记：</em>${esc(l.slice(5))}</p>`);
      } else if (l.startsWith('定下计划：')) {
        out.push(`<p class="st-plan"><em>计划：</em>${esc(l.slice(5))}</p>`);
      } else if (l.startsWith('于是')) {
        out.push(`<p class="st-act">${esc(l)}</p>`);
      } else if (/^(看见|脚边|身上带着|看到有人|听到|说要)：/.test(l)) {
        const idx = l.indexOf('：');
        out.push(`<p class="st-obs"><span class="lb">${esc(l.slice(0, idx))}</span>${esc(l.slice(idx + 1))}</p>`);
      } else {
        out.push(`<p class="st-p">${esc(l)}</p>`);
      }
    }
    return `<article class="st-step">${out.join('\n')}</article>`;
  }

  function renderEntries(entries) {
    const html = [];
    const envNotes = [];
    let lifeCount = 0;
    for (let i = 0; i < (entries || []).length; i++) {
      const e = entries[i] || {};
      const k = e.k || 'step', t = String(e.t || '');
      if (k === 'life') lifeCount++;
      if (e.environment) envNotes.push({ idx: i + 1, life: lifeCount || 1, text: e.environment });
      if (k === 'life') {
        const nl = t.indexOf('\n');
        const head = (nl >= 0 ? t.slice(0, nl) : t).replace(/^[═\s]+|[═\s]+$/g, '');
        const intro = nl >= 0 ? t.slice(nl + 1).trim() : '';
        html.push(`<section class="ch-life${lifeCount > 1 ? ' page-break' : ''}"><div class="ch-life-mark">卷 ${lifeCount}</div><h2>${esc(head)}</h2>${intro ? `<p class="ch-life-intro">${esc(intro).replace(/\n/g, '<br>')}</p>` : ''}</section>`);
      } else if (k === 'day') {
        html.push(`<h3 class="ch-day">${esc(t.replace(/^[—\s]+|[—\s]+$/g, ''))}</h3>`);
      } else if (k === 'island') {
        html.push(`<p class="st-island">${esc(t.replace(/^〔岛上〕/, ''))}</p>`);
      } else if (k === 'prose') {
        html.push(`<p class="st-prose">${esc(t).replace(/\n/g, '<br>')}</p>`);
      } else if (k === 'step') {
        html.push(formatStep(t));
      } else if (k === 'death') {
        html.push(`<div class="st-ending death">${esc(t).replace(/\n/g, '<br>')}</div>`);
      } else if (k === 'alive') {
        html.push(`<div class="st-ending alive">${esc(t).replace(/\n/g, '<br>')}</div>`);
      } else if (k === 'reflect') {
        const parts = t.split('\n');
        const title = parts.shift() || '反思';
        html.push(`<aside class="st-reflect"><div class="rf-title">${esc(title)}</div><p>${esc(parts.join('\n')).replace(/\n/g, '<br>')}</p></aside>`);
      } else if (k === 'setup') {
        html.push(`<aside class="st-setup">${esc(t).replace(/\n/g, '<br>')}</aside>`);
      } else if (k === 'end') {
        html.push(`<section class="st-final"><h3>终章记录</h3><p>${esc(t.replace(/═+/g, '').trim()).replace(/\n/g, '<br>')}</p></section>`);
      } else {
        html.push(`<p class="st-p">${esc(t)}</p>`);
      }
    }
    return { bodyHtml: html.join('\n'), envNotes };
  }

  function buildHtml(st, name, rulesText) {
    st = st || {};
    const cfg = st.cfg || {};
    const scenario = cfg.scenario || '默认情景';
    const { bodyHtml, envNotes } = renderEntries(st.entries);
    const rules = st.rulesSnap || [];
    const total = (st.entries || []).length;
    const stepCnt = (st.entries || []).filter(e => e && (e.k === 'step' || e.k === 'prose')).length;
    const deathCnt = (st.entries || []).filter(e => e && e.k === 'death').length;
    const aliveCnt = (st.entries || []).filter(e => e && e.k === 'alive').length;
    const dateStr = new Date().toISOString().slice(0, 10);
    const title = `Olorua 荒岛生存日记 · ${name} · ${dateStr}`;

    const envHtml = envNotes.length
      ? `<h4>各条命环境与种子记录</h4><table class="rv-tbl"><thead><tr><th>#</th><th>卷</th><th>实验记录</th></tr></thead><tbody>${envNotes.map(n => `<tr><td>${n.idx}</td><td>${n.life}</td><td>${esc(n.text)}</td></tr>`).join('')}</tbody></table>`
      : '';
    const rulesHtml = rules.length
      ? `<h4>本局规则（${rules.length} 条）</h4><pre class="rv-pre">${esc(rulesText || rules.join('\n'))}</pre>`
      : '';

    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  @page { size: A4; margin: 22mm 20mm 22mm 20mm; @bottom-center { content: counter(page); font-family: Georgia, "Songti SC", "STSong", serif; font-size: 9pt; color: #8c8273; } }
  @page :first { @bottom-center { content: ""; } }
  :root { --paper:#fbf8f2; --ink:#2b2620; --muted:#6f6659; --soft:#968b7a; --line:#ded5c6; --accent:#5f4b32; --bad:#943c32; --ok:#2f6246; --card:#f3ede2; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #e8e2d7; color: var(--ink); font-family: Georgia, "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif; font-size: 10.8pt; line-height: 1.85; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .toolbar { position: sticky; top: 0; z-index: 9; background: #26211c; color: #f6efe4; padding: 10px 18px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; font-family: system-ui, "Microsoft YaHei", sans-serif; font-size: 13px; }
  .toolbar button { background: #c5a46d; color: #1d1712; border: 0; padding: 6px 14px; border-radius: 4px; font-weight: 600; cursor: pointer; }
  .book { max-width: 210mm; margin: 20px auto; background: var(--paper); padding: 22mm 20mm; box-shadow: 0 12px 36px rgba(0,0,0,.16); }
  .cover { min-height: 220mm; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; border: 1px solid var(--line); padding: 24mm 16mm; position: relative; break-after: page; page-break-after: always; }
  .cover::before { content: ""; position: absolute; inset: 8px; border: 1px solid rgba(95,75,50,.28); pointer-events: none; }
  .cover .kicker { letter-spacing: .32em; font-size: 9.5pt; color: var(--soft); text-transform: uppercase; margin-bottom: 14mm; }
  .cover h1 { font-size: 30pt; font-weight: 600; letter-spacing: .12em; margin: 0 0 6mm; color: #201a14; }
  .cover .sub { font-size: 13pt; color: var(--accent); margin: 0 0 16mm; letter-spacing: .08em; }
  .cover .orn { width: 54px; height: 1px; background: var(--accent); margin: 0 auto 14mm; }
  .cover .meta { font-size: 10pt; color: var(--muted); line-height: 2.1; }
  .cover .foot { margin-top: 22mm; font-size: 8.8pt; color: var(--soft); max-width: 120mm; line-height: 1.7; }
  .page-break { break-before: page; page-break-before: always; }
  .ch-life { text-align: center; margin: 14mm 0 8mm; padding: 6mm 0 5mm; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); break-after: avoid; page-break-after: avoid; }
  .ch-life-mark { font-size: 9pt; letter-spacing: .28em; color: var(--soft); margin-bottom: 2mm; }
  .ch-life h2 { font-size: 15pt; font-weight: 600; margin: 0; letter-spacing: .06em; color: var(--accent); }
  .ch-life-intro { margin: 4mm auto 0; max-width: 145mm; font-size: 10.1pt; line-height: 1.85; color: #463f36; text-align: left; text-indent: 2em; font-weight: 400; letter-spacing: 0; }
  .ch-day { text-align: center; font-size: 12.5pt; font-weight: 600; color: var(--accent); letter-spacing: .16em; margin: 10mm 0 5mm; padding-bottom: 2mm; border-bottom: 1px dashed var(--line); break-after: avoid; page-break-after: avoid; }
  .st-island { margin: 3mm 0 4.5mm; text-indent: 2em; color: #463f36; font-size: 10.4pt; }
  .st-prose { margin: 0 0 4.2mm; text-indent: 2em; line-height: 1.95; color: #2b2620; font-size: 10.8pt; text-align: justify; orphans: 2; widows: 2; }
  .st-step { margin: 0 0 5.5mm; padding: 0 0 4mm; border-bottom: 1px dotted #e3dacb; break-inside: avoid; page-break-inside: avoid; }
  .st-time { font-size: 9.2pt; color: var(--soft); letter-spacing: .06em; margin-bottom: 1.8mm; font-family: system-ui, "Microsoft YaHei", sans-serif; }
  .st-step p, .st-thought { margin: 1.2mm 0; }
  .st-obs { font-size: 9.8pt; color: var(--muted); line-height: 1.7; }
  .st-obs .lb { display: inline-block; font-size: 8.6pt; color: var(--accent); background: var(--card); border-radius: 3px; padding: 0 5px; margin-right: 6px; font-family: system-ui, "Microsoft YaHei", sans-serif; }
  .st-thought { margin: 2mm 0 2mm 0; padding: 1.2mm 0 1.2mm 3.6mm; border-left: 2px solid #c5b498; color: #4e4539; font-style: italic; font-size: 10.2pt; }
  .st-memo, .st-plan { font-size: 9.6pt; color: #5c503e; background: var(--card); padding: 1.2mm 3mm; border-radius: 3px; }
  .st-memo em, .st-plan em { font-style: normal; font-weight: 600; color: var(--accent); margin-right: 2px; }
  .st-act { text-indent: 2em; color: #201a14; font-weight: 500; margin-top: 2mm !important; }
  .st-res { font-size: 9.9pt; color: #36453a; padding-left: 1.6em; position: relative; }
  .st-res span { position: absolute; left: .4em; color: var(--soft); }
  .st-res.bad { color: var(--bad); }
  .st-res.bad span { color: var(--bad); }
  .st-ending { margin: 7mm auto; padding: 5mm 8mm; max-width: 140mm; text-align: center; border-radius: 4px; font-size: 11pt; font-weight: 600; break-inside: avoid; }
  .st-ending.death { border: 1px solid #d7b4ae; background: #fbf1ef; color: var(--bad); }
  .st-ending.alive { border: 1px solid #b5cfb9; background: #eff6f0; color: var(--ok); }
  .st-reflect { margin: 6mm 0; padding: 4mm 5.5mm; background: var(--card); border-left: 3px solid var(--accent); break-inside: avoid; }
  .st-reflect .rf-title { font-weight: 600; font-size: 10pt; color: var(--accent); margin-bottom: 1.5mm; }
  .st-reflect p { margin: 0; font-size: 9.8pt; color: #3e362d; }
  .st-setup { margin: 4mm 0 6mm; padding: 3mm 5mm; border: 1px solid var(--line); background: #f8f4ec; font-size: 9.4pt; color: var(--muted); break-inside: avoid; }
  .st-final { margin: 8mm 0 4mm; padding: 5mm 6mm; border-top: 2px solid var(--accent); border-bottom: 2px solid var(--accent); text-align: center; break-inside: avoid; }
  .st-final h3 { margin: 0 0 2mm; color: var(--accent); letter-spacing: .16em; font-size: 11.5pt; }
  .st-final p { margin: 0; font-size: 10pt; color: var(--ink); }
  .appendix { break-before: page; page-break-before: always; font-family: system-ui, "Microsoft YaHei", sans-serif; font-size: 9.3pt; line-height: 1.65; color: #363029; }
  .appendix h2 { font-family: Georgia, "Songti SC", serif; font-size: 15pt; color: var(--accent); border-bottom: 1px solid var(--line); padding-bottom: 2mm; margin: 0 0 5mm; }
  .appendix h4 { margin: 5mm 0 2mm; color: var(--accent); font-size: 10pt; }
  .rv-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 4mm; }
  .rv-card { border: 1px solid var(--line); background: var(--card); border-radius: 4px; padding: 7px 10px; }
  .rv-card b { display: block; font-size: 8pt; color: var(--soft); font-weight: 500; }
  .rv-tbl { width: 100%; border-collapse: collapse; font-size: 8.6pt; }
  .rv-tbl th, .rv-tbl td { border: 1px solid var(--line); padding: 5px 7px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  .rv-tbl th { background: var(--card); color: var(--accent); }
  .rv-pre { white-space: pre-wrap; overflow-wrap: anywhere; background: var(--card); border: 1px solid var(--line); padding: 8px 10px; border-radius: 4px; font-size: 8.6pt; }
  @media print {
    body { background: #fff; }
    .no-print { display: none !important; }
    .book { max-width: none; margin: 0; padding: 0; box-shadow: none; background: #fff; }
    .cover { min-height: 230mm; border-color: #d8cfc0; }
  }
</style>
</head>
<body>
<div class="toolbar no-print">
  <span>Olorua 生存日记 · 小说阅读排版（矢量文字，可搜索复制，适合阅读与复核）</span>
  <div>
    <button type="button" onclick="window.print()">打印 / 另存为 PDF</button>
    <button type="button" onclick="window.close()" style="background:#463d34;color:#f6efe4;margin-left:6px">关闭</button>
  </div>
</div>
<main class="book">
  <section class="cover">
    <div class="kicker">Olorua Island · Survival Log</div>
    <h1>荒岛生存日记</h1>
    <div class="sub">${esc(name)} · ${esc(scenario)}</div>
    <div class="orn"></div>
    <div class="meta">
      记录条数：${total} 条（行动 ${stepCnt} 步）<br>
      规划局数：${cfg.autoLoop ? `全自动连跑（已跑 ${esc((st.results || []).length || st.life || 1)} 条命）` : `${esc(cfg.lives || 1)} 条命`}　·　每条上限 ${esc(cfg.maxDays || '?')} 天<br>
      结局统计：死亡 ${deathCnt} 次　·　期满存活 ${aliveCnt} 次<br>
      开局时间：${esc(st.created || '')}　·　导出日期：${dateStr}
    </div>
    <div class="foot">本文为基于规则与模拟设定的荒岛生存实验记录，非真实事件或本岛实测；末尾附录保留规则、种子与环境记录以供复核。</div>
  </section>

  <section class="novel">${bodyHtml}</section>

  <section class="appendix">
    <h2>附录 · 实验复核资料</h2>
    <div class="rv-grid">
      <div class="rv-card"><b>求生者 / 情景</b>${esc(name)} · ${esc(scenario)}</div>
      <div class="rv-card"><b>规则版本</b>${esc([...new Set(envNotes.map(n => (String(n.text || '').match(/sim-rules-[\w.+-]+/) || [])[0]).filter(Boolean))].join(' / ') || (G.SimRules && G.SimRules.version) || '未知')}</div>
      <div class="rv-card"><b>日志模式</b>${cfg.logMode === 'prose' ? '散文模式（小说风）' : '固定模板（结构化）'}</div>
      <div class="rv-card"><b>种子设置</b>${cfg.autoSeed ? `${esc(cfg.seed ?? '随机')}（随机生成）` : esc(cfg.seed)}（${cfg.seedMode === 'vary' ? '每命换种' : '固定种子'}）</div>
      <div class="rv-card"><b>日记条目</b>${total} 条 / ${stepCnt} 步行动</div>
      <div class="rv-card"><b>状态</b>${st.finished ? '已全部结束' : '进行中 / 暂停'}</div>
      <div class="rv-card"><b>导出时间</b>${esc(new Date().toLocaleString())}</div>
    </div>
    ${cfg.persona ? `<h4>性格特长</h4><pre class="rv-pre">${esc(cfg.persona)}${st.role && (!st.roleFor || st.roleFor === cfg.persona) ? '\n\n【求生者自述】\n' + esc(st.role) : ''}</pre>` : ''}
    ${rulesHtml}
    ${envHtml}
    <p style="color:#8c8273;margin-top:8mm;font-size:8.3pt">说明：本 PDF 由浏览器原生打印引擎生成，正文为可选中、可检索的矢量文本，直接用于阅读或交给研究者/AI 复核优化。如需保留浅米纸底色与标签底纹，请在打印设置中勾选“背景图形”。</p>
  </section>
</main>
<script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},260);});</script>
</body>
</html>`;
  }

  function exportPdf(st, name, rulesText) {
    if (!st || !st.entries || !st.entries.length) return;
    const html = buildHtml(st, name || '阿岩', rulesText || '');
    const downloadFallback = () => {
      const url = URL.createObjectURL(new Blob(['\uFEFF' + html], { type: 'text/html;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = `olorua-生存日记-小说排版-${new Date().toISOString().slice(0, 10)}.html`;
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      return 'downloaded';
    };
    const win = G.open('', '_blank');
    if (!win) return downloadFallback();
    try {
      win.document.open();
      win.document.write(html);
      win.document.close();
      return 'opened';
    } catch {
      return downloadFallback();
    }
  }

  G.StoryPDF = { exportPdf, buildHtml, formatStep };
})(globalThis);
