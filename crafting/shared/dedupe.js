/* 查重三档（Crafting 第一步）：已有 / 相似 / 没有。纯本地规则，不调模型。
   浏览器 <script src="shared/dedupe.js"> 挂 window.CandidateDedupe；Node require 使用。
   数据源：catalog.json（主站 ITEMS/STRUCTS/BASES 全量索引）、aliases.json（B 的别名表，含 main/candidates/synonyms）。
   可选“请审查员帮我查”按钮用模型做语义比对，不在这里。 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CandidateDedupe = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const norm = s => String(s == null ? '' : s).trim().toLowerCase();

  /* 把别名表摊成 { 别名: 标准名 } 查找表。兼容两种结构：
     ① A/原型版嵌套 { main:{}, candidates:{}, synonyms:{} }；
     ② B 放量版扁平 { 物品名: [别名...], _note: '...' }（当前合并后用的是这种）。 */
  function aliasLookup(aliases) {
    const owner = {};
    const add = (std, list) => {
      if (!std || !Array.isArray(list)) return;
      for (const a of list) if (norm(a)) owner[norm(a)] = std;
    };
    if (aliases && (aliases.main || aliases.candidates || aliases.synonyms)) {
      for (const [name, alts] of Object.entries(aliases.main || {})) add(name, alts);
      for (const [name, alts] of Object.entries(aliases.candidates || {})) add(name, alts);
      for (const group of Object.values(aliases.synonyms || {})) {
        if (!Array.isArray(group)) continue;
        const std = group[0];
        for (const a of group) if (norm(a)) owner[norm(a)] = std;
      }
    } else {
      // 扁平结构：每个非备注键是标准名，值是别名数组；标准名本身也算命中
      for (const [name, alts] of Object.entries(aliases || {})) {
        if (name.startsWith('_')) continue;
        if (norm(name)) owner[norm(name)] = name;
        add(name, alts);
      }
    }
    return owner;
  }

  /* 查重。query 一句话；返回 { level, matches, query }。
     matches 每项 { name, kind, why, id?, op?, exact }。 */
  function dedupe(query, catalog, aliases, opts) {
    opts = opts || {};
    const threshold = opts.threshold != null ? opts.threshold : 0.45;
    catalog = catalog || {};
    const q = norm(query);
    const items = catalog.items || {}, bases = catalog.bases || [];
    const lookup = aliasLookup(aliases);
    const found = [];

    // 1. 名称 / 别名完全相同或部分包含
    for (const [alias, std] of Object.entries(lookup)) {
      if (q === alias) found.push({ name: std, kind: '主站/候选物品', why: '名称或别名完全相同', exact: true });
      else if (q.includes(alias) || alias.includes(q)) found.push({ name: std, kind: '主站/候选物品', why: '名称或别名部分包含', exact: false });
    }
    for (const k of Object.keys(items)) {
      const nk = norm(k);
      if (q === nk) found.push({ name: k, kind: '主站物品', why: '与主站物品名完全相同', exact: true });
      else if (q.includes(nk) || nk.includes(q)) found.push({ name: k, kind: '主站物品', why: '与主站物品名部分重合', exact: false });
    }
    // 去掉重复（同名同理由）
    const seen = new Set();
    const uniq = found.filter(f => { const k = f.name + '|' + f.why; if (seen.has(k)) return false; seen.add(k); return true; });
    if (uniq.some(f => f.exact)) return { level: '已有', matches: uniq.filter(f => f.exact), query };

    // 2. 相似：按字符重合粗判（同 op、原料/工具重合多）
    const qChars = new Set(q.split('').filter(c => c.trim()));
    const similar = bases.map(b => {
      const s = norm(b.name + ' ' + Object.keys(b.in || {}).join(' ') + ' ' + (b.tools || []).join(' '));
      let hit = 0;
      for (const ch of qChars) if (s.includes(ch)) hit++;
      const score = qChars.size ? hit / qChars.size : 0;
      return { id: b.id, name: b.name, op: b.op, score: Math.round(score * 100) / 100, why: '用途/原料/工具接近', exact: false };
    }).filter(x => x.score >= threshold).sort((a, b) => b.score - a.score).slice(0, 6);
    if (uniq.length || similar.length) return { level: '相似', matches: uniq.concat(similar), query };
    return { level: '没有', matches: [], query };
  }

  return { dedupe, aliasLookup };
});
