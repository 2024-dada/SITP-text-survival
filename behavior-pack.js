/* 一键导出本局行为包（behavior-pack.js）：
   把“生存日志 + 右侧监管裁判记录 + 左侧资源记录 AI（含实时分类）”合并成单个只读 JSON 文件。
   不调用模型、不花钱、不包含任何 API Key。
   统一主键：run_id / sid / step（1 起步）/ rules_tag，方便直接丢给 AI 筛选 Top 10 真缺口。 */
(function (G) {
  'use strict';

  const countBy = arr => {
    const out = { total: arr.length, ok: 0, doubt: 0, wrong: 0, other: 0 };
    for (const r of arr) {
      if (r && r.status === 'ok') out.ok++;
      else if (r && r.status === 'doubt') out.doubt++;
      else if (r && r.status === 'wrong') out.wrong++;
      else out.other++;
    }
    return out;
  };

  const stripTimer = r => {
    if (!r || typeof r !== 'object') return r;
    const o = { ...r };
    delete o.timer;
    return o;
  };

  function build(opts) {
    const o = opts || {};
    const st = o.storyState || (G.StoryPage && G.StoryPage.state) || null;
    const cfg = (st && st.cfg) || {};
    const targetLife = Number.isInteger(o.life) && o.life > 0 ? o.life : null;
    const rawEntries = st && Array.isArray(st.entries) ? st.entries : [];
    const talk = st && Array.isArray(st.talk) ? st.talk : [];

    // 为每条日志标出实际所属命号、该命种子与规则标签，确保全自动连跑（每条命换种子）单命导出时精准隔离
    let curLife = 0, stepNo = 0, curSeed = cfg.seed ?? null;
    let baseTag = (rawEntries.map(e => (String(e && e.environment || '').match(/sim-rules-[\w.+-]+/) || [])[0]).find(Boolean))
      || (G.SimRules && G.SimRules.version) || '';
    const createOn = cfg.creativeMode ?? cfg.allowCreate;
    if (createOn && baseTag && !/\+create-v1(?:\+|$)/.test(baseTag)) baseTag += '+create-v1';
    let curTag = baseTag;
    const lifeSeedMap = new Map();
    const lifeTagMap = new Map();
    const taggedEntries = rawEntries.map((e, i) => {
      const ev = e || {};
      if (ev.k === 'life') {
        curLife++;
        stepNo = 0;
        const m = String(ev.environment || '').match(/种子\s*(-?\d+)/);
        if (m) curSeed = Number(m[1]);
        else if (G.SimLives && typeof G.SimLives.seedFor === 'function' && st && st.cfg) curSeed = G.SimLives.seedFor(st.cfg, curLife);
        const tm = String(ev.environment || '').match(/sim-rules-[\w.+-]+/);
        if (tm) {
          curTag = tm[0];
          if (createOn && !/\+create-v1(?:\+|$)/.test(curTag)) curTag += '+create-v1';
        }
        if (curSeed != null) lifeSeedMap.set(curLife, curSeed);
        if (curTag) lifeTagMap.set(curLife, curTag);
      }
      const assignedLife = ev.life ?? (curLife || 1);
      const isStep = ev.k === 'step' || ev.k === 'prose';
      if (isStep) stepNo++;
      let rTag = (String(ev.environment || '').match(/sim-rules-[\w.+-]+/) || [])[0] || curTag;
      if (createOn && rTag && !/\+create-v1(?:\+|$)/.test(rTag)) rTag += '+create-v1';
      const lSeed = lifeSeedMap.has(assignedLife) ? lifeSeedMap.get(assignedLife) : curSeed;
      return {
        idx: i + 1,
        k: ev.k || 'step',
        life: assignedLife,
        _seed: lSeed,
        run_id: lSeed != null ? 'seed-' + lSeed : (o.run_id || 'unknown'),
        sid: ev.sid || '',
        step: ev.step ?? (isStep ? stepNo : null),
        rules_tag: rTag,
        t: ev.t || '',
        environment: ev.environment || ''
      };
    });

    const filteredEntries = targetLife
      ? taggedEntries.filter(e => e.life === targetLife || (e.k === 'setup' && e.life === 1)).map(({ _seed, ...rest }, idx) => ({ ...rest, idx: idx + 1 }))
      : taggedEntries.map(({ _seed, ...rest }) => rest);

    const seed = targetLife
      ? (lifeSeedMap.get(targetLife) ?? ((G.SimLives && typeof G.SimLives.seedFor === 'function' && st && st.cfg) ? G.SimLives.seedFor(st.cfg, targetLife) : (cfg.seed ?? null)))
      : (cfg.seed ?? null);
    const run_id = seed != null ? 'seed-' + seed : (o.run_id || 'unknown');
    const rules_tag = (targetLife && lifeTagMap.get(targetLife)) || curTag || baseTag;

    const seeds = new Set();
    if (targetLife) {
      if (seed != null) seeds.add(seed);
    } else {
      if (seed != null) seeds.add(seed);
      for (const sVal of lifeSeedMap.values()) if (sVal != null) seeds.add(sVal);
    }

    const safeGet = fn => { try { const v = typeof fn === 'function' ? fn() : []; return Array.isArray(v) ? v : []; } catch { return []; } };
    const monRecs = (G.Monitor ? safeGet(() => G.Monitor.records()) : []).filter(r => r && typeof r === 'object').map(stripTimer);
    const monLogs = (G.Monitor ? safeGet(() => G.Monitor.logs()) : []).filter(x => x && typeof x === 'object');
    const resRecs = (G.ResourceMonitor ? safeGet(() => G.ResourceMonitor.records()) : []).filter(r => r && typeof r === 'object').map(stripTimer);
    const resLogs = (G.ResourceMonitor ? safeGet(() => G.ResourceMonitor.logs()) : []).filter(x => x && typeof x === 'object');
    const resCats = (G.ResourceMonitor ? safeGet(() => G.ResourceMonitor.categories()) : []).filter(x => x && typeof x === 'object');

    const matchSeed = r => st ? (seeds.size ? (r.seed != null && seeds.has(r.seed)) : false) : false;
    const jRecs = monRecs.filter(matchSeed);
    const rRecs = resRecs.filter(matchSeed);
    const allResults = (st && Array.isArray(st.results)) ? st.results : [];
    const results = targetLife ? allResults.filter(r => r && r.life === targetLife) : allResults;

    return {
      schema: 'olorua-behavior-pack-1',
      exported_at: new Date().toISOString(),
      exported_local: new Date().toLocaleString(),
      page: o.page || 'story',
      ...(targetLife ? { life: targetLife } : {}),
      run_id,
      seed,
      ...(seeds.size > 1 ? { seeds: [...seeds] } : {}),
      rules_tag,
      log_mode: cfg.logMode || 'template',
      scenario: cfg.scenario || '',
      created: (st && st.created) || '',
      finished: !!(st && st.finished),
      guide_for_ai: [
        '这是一份 Olorua 荒岛生存模拟的“本局行为包”，已合并生存日志、监管裁判记录与资源记录 AI。',
        '请按以下规则帮研究者分析 Top 10 真缺口：',
        '1) 用 run_id / sid / step（统一 1 起步）/ rules_tag 回查每一步的原话、现场条件与结算结果；',
        '2) 严格区分“真缺口（求生者想做合情合理的事，但系统没有对应物品/效果基/判定）”与“正常失败（背包缺料、下雨点不着火、涨潮天黑、掷骰失手等）”；正常失败绝不当缺口；',
        '3) 输出按出现频次和影响排序的 Top 10 真缺口：原话摘要、步骤号、原因判断、建议去 Crafting 补哪种类型（make/build/use/gather/water/eat/hunt/scout）。'
      ].join('\n'),
      summary: {
        story_entries: filteredEntries.length,
        talk_messages: talk.length,
        judge_monitor: countBy(jRecs),
        resource_monitor: countBy(rRecs),
        resource_categories: resCats.length
      },
      story: {
        persona: cfg.persona || '',
        character_audit: st && st.characterAudit ? JSON.parse(JSON.stringify(st.characterAudit)) : null,
        results,
        entries: filteredEntries,
        talk: talk.slice(-300)
      },
      judge_monitor: {
        logs: monLogs.filter(matchSeed),
        records: jRecs
      },
      resource_monitor: {
        logs: resLogs.filter(matchSeed),
        categories: resCats,
        records: rRecs
      }
    };
  }

  function downloadPack(opts) {
    const pack = build(opts);
    const json = JSON.stringify(pack, (k, v) => k === 'timer' ? undefined : v, 2);
    const date = new Date().toISOString().slice(0, 10);
    const lifeTag = (opts && opts.life) ? `-L${opts.life}` : '';
    const fname = `olorua-行为包-${pack.run_id}${lifeTag}-${date}.json`;
    const bytes = new Blob([json], { type: 'application/json;charset=utf-8' });
    if (G.document) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(bytes);
      a.download = fname;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    return { pack, fname, size: bytes.size };
  }

  function init() {
    if (!G.document) return;
    const btn = G.document.getElementById('exportBehaviorPack');
    const msg = G.document.getElementById('behaviorPackMsg');
    if (!btn) return;
    btn.addEventListener('click', () => {
      try {
        const { pack, fname, size } = downloadPack({ page: 'story' });
        const sizeLabel = size >= 1048576 ? (size / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB';
        const s = pack.summary;
        const empty = !s.story_entries && !s.judge_monitor.total && !s.resource_monitor.total;
        if (msg) {
          msg.textContent = empty
            ? `已导出空行为包 ${fname}（${sizeLabel}；当前还没有日志或侧栏记录，先跑几步再导出更有用）。`
            : `已导出 ${fname}（${sizeLabel}）：日志 ${s.story_entries} 条 · 裁判 ${s.judge_monitor.total} 条（异常 ${s.judge_monitor.doubt + s.judge_monitor.wrong}）· 资源 ${s.resource_monitor.total} 条（${s.resource_categories} 类）。可导入 Crafting 分流审查。`;
        }
      } catch (e) {
        if (msg) msg.textContent = '导出失败：' + (e.message || e);
      }
    });
  }

  G.BehaviorPack = { build, downloadPack };
  if (G.document) {
    if (G.document.readyState === 'loading') G.document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(globalThis);
