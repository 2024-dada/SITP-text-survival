/* 实验室报告：只整理已有记录，导出前递归清理凭据。 */
(function (G) {
  'use strict';

  const SOURCE_FIELDS = {
    title: '标题', author: '作者', publisher: '出版方', year: '年份', doi: 'DOI', url: '链接',
    page: '页码', material: '材料', parameter: '参数', original: '原文', limits: '适用限制', status: '核查状态'
  };
  const REVIEW_FIELDS = {
    id: '编号', number: '编号', step: '步数', steps: '步数', evidence: '依据', basis: '依据',
    suggestion: '建议', recommendation: '建议', priority: '优先级', acceptance: '验收',
    acceptanceCriteria: '验收标准', status: '状态'
  };

  function credentialName(name, value) {
    const n = String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (typeof value === 'number' && /^(?:prompt|completion|input|output|total|cached|cache|reasoning|local|used|usage|request)?tokens?(?:count|used|usage|total)?$/.test(n) && n !== 'token') return false;
    return /^(?:key|token|authorization|authentication|password|passwd|passphrase|secret|credential|credentials|auth|bearer|jwt|signature|sig)$/.test(n) ||
      /(?:apikey|apitoken|accesskey|secretkey|privatekey|clientsecret|accesstoken|refreshtoken|authtoken|idtoken|sessiontoken|authorization|password|passwd|passphrase|credential|secret)$/.test(n) ||
      /(?:[_-](?:key|token)|(?:Key|Token))$/.test(String(name));
  }

  function sanitize(data) {
    const secrets = new Set();
    const seen = new WeakSet(), secretSeen = new WeakSet();
    function collectLeaves(value) {
      if (typeof value === 'string' && value) {
        secrets.add(value);
        if (value.trim()) secrets.add(value.trim());
        const bearer = /^Bearer\s+(.+)$/i.exec(value.trim());
        if (bearer) secrets.add(bearer[1]);
      } else if (value && typeof value === 'object') {
        if (secretSeen.has(value)) return;
        secretSeen.add(value);
        Object.values(value).forEach(collectLeaves);
      }
    }
    function collect(value) {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      for (const [key, item] of Object.entries(value)) {
        if (credentialName(key, item)) collectLeaves(item);
        else collect(item);
      }
    }
    collect(data);
    const variants = new Set();
    for (const secret of secrets) {
      variants.add(secret);
      try { variants.add(encodeURIComponent(secret)); variants.add(encodeURI(secret)); } catch (_) { /* 字符串可能包含未配对代理项 */ }
      variants.add(JSON.stringify(secret).slice(1, -1));
    }
    const ordered = [...variants].filter(Boolean).sort((a, b) => b.length - a.length);
    const marker = ['[已隐藏]', '[已移除]', '※', ''].find(candidate => !ordered.some(secret => candidate.includes(secret)));
    function cleanString(input) {
      let text = input.replace(/(https?:\/\/)[^/@\s]+@/gi, '$1' + marker + '@');
      text = text.replace(/([?&;])([^=&#;\s?]+)=([^&#;\s]*)/g, (match, separator, name) => {
        let decoded = name;
        try { decoded = decodeURIComponent(name.replace(/\+/g, ' ')); } catch (_) { /* 保留原名继续判断 */ }
        return credentialName(decoded) ? separator + name + '=' + marker : match;
      });
      text = text.replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, 'Bearer ' + marker);
      text = text.replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|passwd|client[_-]?secret|secret)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}&]+)/gi, '$1=' + marker);
      for (const secret of ordered) {
        if (/%[0-9a-f]{2}/i.test(secret)) {
          const pattern = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          text = text.replace(new RegExp(pattern, 'gi'), () => marker);
        } else text = text.split(secret).join(marker);
      }
      return text;
    }
    const ancestors = new WeakSet();
    function copy(value) {
      if (typeof value === 'string') return cleanString(value);
      if (typeof value === 'bigint') return String(value);
      if (!value || typeof value !== 'object') return value;
      if (ancestors.has(value)) return '[循环引用]';
      ancestors.add(value);
      let result;
      if (Array.isArray(value)) result = value.map(copy);
      else {
        result = {};
        for (const [key, item] of Object.entries(value)) {
          if (credentialName(key, item)) continue;
          Object.defineProperty(result, cleanString(key), { value: copy(item), enumerable: true, configurable: true, writable: true });
        }
      }
      ancestors.delete(value);
      return result;
    }
    return copy(data);
  }

  function safeData(data) {
    const clean = sanitize(data == null ? {} : data);
    return clean && typeof clean === 'object' && !Array.isArray(clean) ? clean : {};
  }
  function present(value) {
    if (value == null || value === '') return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
  }
  function pick(object, names) {
    if (!object || typeof object !== 'object') return undefined;
    for (const name of names) if (present(object[name])) return object[name];
    return undefined;
  }
  function items(value) {
    if (Array.isArray(value)) return value;
    if (value && Array.isArray(value.items)) return value.items;
    return present(value) ? [value] : [];
  }
  function done(status) {
    return /^(?:已完成|完成|已解决|已通过|已核查|已核对|已采纳|resolved|done|closed|verified|approved)$/i.test(String(status || '').trim());
  }
  function priorityRank(review) {
    const p = String(review && review.priority != null ? review.priority : '').trim().toLowerCase();
    if (/^(?:p0|0|紧急|最高)$/.test(p)) return 0;
    if (/^(?:p1|1|高)$/.test(p)) return 1;
    if (/^(?:p2|2|中)$/.test(p)) return 2;
    if (/^(?:p3|3|低)$/.test(p)) return 3;
    return 4;
  }
  function summarizeClean(data) {
    const facts = [];
    for (const [name, label] of [
      ['experiment', '实验记录'], ['world', '模拟世界'], ['config', '配置'], ['reviews', '审查意见'],
      ['chat', '对话记录'], ['sources', '科学资料'], ['usage', '用量'], ['roadmap', '研发进度']
    ]) if (present(data[name])) facts.push({ label, value: data[name] });
    const reviews = items(data.reviews).filter(review => !done(review && review.status) &&
      !/^(?:已拒绝|rejected)$/i.test(String(review && review.status || '').trim()));
    const sources = items(data.sources).filter(source => !done(source && source.status));
    const needsReview = reviews.map(value => ({ type: '审查意见', value }))
      .concat(sources.map(value => ({ type: '科学资料', value })))
      .concat(items(data.world && data.world.pendingResearch).map(value => ({ type: '待研究', value })));
    const priorities = reviews.map((value, index) => ({ value, index }))
      .sort((a, b) => priorityRank(a.value) - priorityRank(b.value) || a.index - b.index)
      .slice(0, 3).map(item => item.value);
    return { facts, needsReview, priorities };
  }
  function summarize(data) { return summarizeClean(safeData(data)); }
  function json(data) {
    const result = sanitize(data == null ? {} : data);
    return JSON.stringify(result === undefined ? null : result, null, 2);
  }
  function block(value, empty) {
    if (!present(value)) return empty || '未提供';
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    return String(text).split(/\r?\n/).map(line => '    ' + line).join('\n');
  }
  function labelledRecords(value, fields) {
    const records = items(value);
    if (!records.length) return '未提供';
    return records.map((record, index) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) return `记录 ${index + 1}\n${block(record)}`;
      const lines = [];
      for (const [key, label] of Object.entries(fields)) {
        if (fields === SOURCE_FIELDS || Object.prototype.hasOwnProperty.call(record, key)) {
          lines.push(`${label}：\n${block(record[key])}`);
        }
      }
      const other = {};
      for (const [key, item] of Object.entries(record)) if (!(key in fields)) other[key] = item;
      if (present(other)) lines.push('其他记录：\n' + block(other));
      return `记录 ${index + 1}\n${lines.join('\n')}`;
    }).join('\n\n');
  }
  function eventAnalysis(world) {
    const eventField = ['events', 'timeline', 'log', 'decisions'].find(key => Object.prototype.hasOwnProperty.call(world, key) && world[key] != null);
    const raw = eventField ? world[eventField] : undefined;
    const events = items(raw), known = raw !== undefined;
    const totals = {
      actions: known ? events.length : null,
      success: known ? 0 : null, failed: known ? 0 : null, unknown: known ? 0 : null,
      recordedMinutes: known ? 0 : null, unknownDuration: known ? 0 : null,
      input_g: Object.create(null), output_g: Object.create(null), waste_g: Object.create(null), wear_g: Object.create(null),
      incompleteFlows: known ? 0 : null
    };
    const timeline = [], balances = [], failures = [], unknownMechanisms = [];
    for (const event of events) {
      if (!event || typeof event !== 'object') { totals.unknown++; totals.unknownDuration++; totals.incompleteFlows++; continue; }
      if (event.status === 'success') totals.success++;
      else if (event.status === 'failed') totals.failed++;
      else totals.unknown++;
      if (event.time && event.time.unit === 'min' && Number.isFinite(event.time.duration) && event.time.duration >= 0) totals.recordedMinutes += event.time.duration;
      else totals.unknownDuration++;
      let incomplete = false;
      for (const [field, target] of [['inputs','input_g'], ['outputs','output_g'], ['waste','waste_g'], ['wear','wear_g']]) {
        if (!Array.isArray(event[field])) { incomplete = true; continue; }
        for (const row of event[field]) {
          if (!row || typeof row.material !== 'string' || !row.material || !Number.isFinite(row.mass) || row.mass < 0) { incomplete = true; continue; }
          totals[target][row.material] = (totals[target][row.material] || 0) + row.mass;
        }
      }
      if (incomplete) totals.incompleteFlows++;
      if (event.action && event.action.type && !['observe', 'move'].includes(event.action.type)) {
        timeline.push({ step: event.step, time: event.time, action: event.action, status: event.status, reason: event.reason,
          inputs: event.inputs, outputs: event.outputs, waste: event.waste, wear: event.wear, tools: event.tools, position: event.position });
      }
      balances.push({ step: event.step, massBalance: event.massBalance || '未记录，待查' });
      if (event.status === 'failed') failures.push({ step: event.step, action: event.action, reason: event.reason || '未记录，待查' });
      if (event.status !== 'success' && event.status !== 'failed') unknownMechanisms.push({ step: event.step, action: event.action, status: event.status || '未记录', reason: event.reason || '待查' });
    }
    return { events, timeline, totals, balances, failures, unknownMechanisms };
  }
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
    return value;
  }
  function comparisons(d, world, analysis) {
    const archives = items(d.archives).filter(archive => archive && typeof archive === 'object' && archive.world);
    if (!archives.length) return '本机归档未提供，无法比较；不同版本或参数不能直接作因果推断。';
    const current = { id: d.experiment && d.experiment.id, world, settings: d.config };
    const row = (session, stats) => ({ id: session.id || '未提供', version: session.world.version || '待查',
      worldParameters: session.world.config || '待查', experimentParameters: session.settings || '待查',
      actions: stats.totals.actions, success: stats.totals.success, failed: stats.totals.failed, unknown: stats.totals.unknown,
      recordedMinutes: stats.totals.recordedMinutes, unknownDuration: stats.totals.unknownDuration });
    const currentRow = row(current, analysis);
    return block({ 当前实验: currentRow, 本机归档: archives.map(archive => {
      const old = row(archive, eventAnalysis(archive.world));
      const missing = [current.world.version, archive.world.version, current.world.config, archive.world.config, current.settings, archive.settings].some(value => !present(value));
      const same = !missing && current.world.version === archive.world.version &&
        JSON.stringify(stable(current.world.config)) === JSON.stringify(stable(archive.world.config)) &&
        JSON.stringify(stable(current.settings)) === JSON.stringify(stable(archive.settings));
      return { ...old, 可比条件: missing ? '版本或参数缺失，待查' : same ? '已记录版本和参数相同，仍需核对实验条件' : '版本或参数不同，不能直接比较因果' };
    }), 注意: '仅描述已有记录；不同版本或参数不能直接作因果推断，即使参数相同也需对照设计与重复验证。' });
  }
  function generate(data) {
    const d = safeData(data), exp = d.experiment || {}, world = d.world || {}, summary = summarizeClean(d);
    const analysis = eventAnalysis(world), { events, timeline, totals, balances, failures, unknownMechanisms } = analysis;
    const priorities = summary.priorities.map(review => ({
      id: review && review.id, step: review && review.step, priority: review && review.priority,
      problem: pick(review, ['description', 'problem', 'reason', 'suggestion', 'recommendation']) || '问题描述待查',
      evidence: pick(review, ['evidence', 'basis']) || '依据待查', status: review && review.status || '状态待查'
    }));
    const next = summary.priorities.filter(review => review && pick(review, ['suggestion', 'recommendation']) && pick(review, ['evidence', 'basis']))
      .map(review => ({ id: review.id, step: review.step, suggestion: pick(review, ['suggestion', 'recommendation']), evidence: pick(review, ['evidence', 'basis']), status: review.status }));
    const sections = [
      ['1. 实验基本信息', block(d.experiment)],
      ['2. 本次研究目的', block(pick(exp, ['purpose', 'objective', 'goal', 'description']))],
      ['3. 模型与参数配置', block({ config: d.config, usage: d.usage })],
      ['4. 初始环境与材料条件', '以下为虚构模拟环境，不代表本岛实测。\n\n' + block(exp.initialWorld || { config: world.config, initialMass: world.ledger && world.ledger.initialMass }) + '\n\n产物目录（配方与产率均为模拟设定，非现实工艺）：\n' + block(d.products, '未提供产物目录')],
      ['5. 实验过程概述', '按事件记录统计；未知状态和缺失时间不作为失败或零时长。\n\n' + block({ totals, failures, unknownMechanisms }) + '\n\n原始行动记录：\n' + block(events, '尚无行动记录')],
      ['6. 关键技术发展时间线', '采集、搬运、加工、工具与设施相关行动，按原记录顺序列出（包括失败）。\n\n' + block(timeline, '尚无相关记录')],
      ['7. AI 自主发现与创新行为', '待研究不等于已发现或已验证的机制。\n\n' + block(world.pendingResearch, '未记录待研究行为；不能推断不存在创新')],
      ['8. 工具及设施演化过程', '演化时间线中的工具与设施来自行动记录；当前状态不等于历史。\n\n' + block({ timeline: timeline.filter(e => e.action && (!['gather', 'pickup', 'dig', 'transport'].includes(e.action.type) || (Array.isArray(e.tools) && e.tools.length))), tools: world.tools, locations: world.locations })],
      ['9. 材料消耗与生产效率分析', '流入、产出、废料和磨损为逐步累计流量，同一材料可能重复计入，不等于净消耗；磨损单列，不应与废料重复相加。缺失记录不视为零。质量前后是全世界模拟账本，不代表材料品质或真实产率。\n\n' + block({ ledger: world.ledger, totals, massBalanceByEvent: balances })],
      ['10. 科学合理性审查', labelledRecords(d.reviews, REVIEW_FIELDS)],
      ['11. 发现的程序及规则问题', block(summary.needsReview, '待查')],
      ['12. 科学依据与参考文献', '以下资料须核对原文及适用范围。\n\n' + labelledRecords(d.sources, SOURCE_FIELDS)],
      ['13. 研究者与审查员讨论结论', block(d.chat, '尚无讨论记录') + '\n\n研究过程每日记录（研究者手记与当日自动统计分开）：\n' + block(d.daily, '未提供每日记录') + '\n\n研究者干预记录（不等于已提供给求生者）：\n' + block(d.notes, '未提供干预记录')],
      ['14. 优化建议', labelledRecords(d.reviews, REVIEW_FIELDS)],
      ['15. 建议修改的参数与规则', '以下保留审查原字段与研究者状态；意见不代表已执行。\n\n' + labelledRecords(d.reviews, REVIEW_FIELDS)],
      ['16. 优先级与研发路线', '前三项来自已有、尚待处理的审查意见（含已同意但未执行）；优先级缺失时按原顺序，均需人工核对。\n\n' + block(priorities, '暂无已有待处理审查意见，待查') + '\n\n研发路线原记录：\n' + block(d.roadmap, '待查') + '\n\n本机实验比较：\n' + comparisons(d, world, analysis)],
      ['17. 尚未解决的问题', block(summary.needsReview, '待查')],
      ['18. 下一轮实验设计', '仅列出前三项中同时记录了建议和依据的审查意见；依据是否成立及是否执行须由研究者核对。\n\n' + block(next, '没有同时记录建议与依据的审查意见，下一轮实验设计待查。') + '\n\n研究路线原有计划（不等于已验证建议）：\n' + block(pick(d.roadmap, ['next', 'nextSteps', 'plan', 'acceptance']), '待研究者与审查员确定')],
      ['19. 单人研究自动总结与结束要点', (() => {
        const highlights = {
          '一 最值得关注的三条意见': priorities.length ? priorities : '暂无待处理审查意见，待查',
          '二 本局自动统计要点': items(d.autoSummary).slice(0, 3),
          '三 尚需研究者决定': summary.needsReview.slice(0, 3).map(x => x.value)
        };
        const noData = !priorities.length && !items(d.autoSummary).length && !summary.needsReview.length;
        return '以下为程序按已有记录自动统计，未经科学验收；每日进度由研究者手记填写，自动统计与手记分开。\n\n' + block(d.autoSummary, '未提供自动统计') + '\n\n每日进度与待解决事项：\n' + block(d.daily, '未提供每日记录') + '\n\n研发六阶段本局记录（不代表阶段已完成）：\n' + block(pick(d.roadmap, ['phases']), '未提供阶段状态') + '\n\n本版边界：\n' + block(d.boundary, '未提供') + '\n\n结束三重点核查：\n' + block(highlights, '实验尚未结束或记录不足，待查') + (noData ? '\n实验尚未结束或记录不足，待查' : '');
      })()],
      ['20. 产物设计与双方立场（crafting）', '产物指标由研究员与审查员共同决定；系统只给检查意见，不替双方拍板，也不因意见拦截导出。以下记录草案、双方意见与定稿状态，均为虚构模拟设定。\n\n' + '测试约定：' + (d.testPlan || '未指定') + '\n\n设计讨论：\n' + block(d.designDiscussion, '未记录') + '\n\n实际触发：\n' + block(events.filter(e=>e?.productEffect).map(e=>({step:e.step, effect:e.productEffect, duration:e.time?.duration})), '无已记录触发') + '\n\n' + block(d.crafting, '未提供产物设计记录') + '\n\n本局产物目录（配方/产率均为模拟设定）：\n' + block(pick(d, ['products']), '未提供产物目录')]
    ];
    const output = '# Olorua Crafting 实验研究报告\n\n' + sections.map(([title, body]) => `## ${title}\n\n${body}`).join('\n\n') + '\n';
    return sanitize({ input: data, output }).output;
  }
  const api = { generate, json, sanitize, summarize };
  G.LabReport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
