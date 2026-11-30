/* 批量实验：同一套规则，不同种子 × 不同策略组合，导出每人一行的结果表与逐小时身体时间线。
   只用规则策略（不调用模型），因此免费、可在浏览器或 Node 里重复跑出相同结果。 */
(function (G) {
  'use strict';
  const E = G.SimEngine, P = G.SimPolicies;

  /* design: {seeds:[..], groups:[[策略,...],...], hours, label}
     每个 group 是一局里的求生者策略列表：['forager'] 是单人局，['forager','passive'] 是两人同岛。 */
  async function runBatch(design, onRun) {
    const rows = [], timelines = [], worlds = [];
    let runNo = 0;
    for (const seed of design.seeds) for (const group of design.groups) {
      runNo++;
      const runId = `R${String(runNo).padStart(3, '0')}`;
      const world = E.create({ seed, maxHours: design.hours, label: runId, survivors: group.map((st, i) => ({ name: `${P.RULES[st] ? P.RULES[st].label : st}${group.length > 1 ? '-' + (i + 1) : ''}`, strategy: st })) });
      await E.runUntil(world, P.rulePolicy(world), design.hours);
      const groupLabel = group.join('+');
      for (const s of world.survivors) rows.push({ run_id: runId, seed, group: groupLabel, group_size: group.length, rules_version: G.SimRules.version, ...E.survivorSummary(world, s) });
      for (const t of world.timeline) timelines.push({ run_id: runId, seed, group: groupLabel, ...t });
      if (design.keepWorlds) worlds.push(world);
      if (onRun && (await onRun(runNo, world)) === false) return { rows, timelines, worlds };
    }
    return { rows, timelines, worlds };
  }

  /* 按策略汇总：平均存活时长、存活率、死因分布。 */
  function aggregate(rows) {
    const by = new Map();
    for (const r of rows) { const k = r.strategy + '｜' + (r.group_size > 1 ? '多人' : '单人'); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    return [...by.entries()].map(([k, rs]) => {
      const causes = {}; for (const r of rs) if (r.death_cause) causes[r.death_cause] = (causes[r.death_cause] || 0) + 1;
      const hrs = rs.map(r => r.survived_hours).sort((a, b) => a - b);
      return { strategy: k, n: rs.length, alive_rate: +(rs.filter(r => r.alive_at_end).length / rs.length).toFixed(2),
        mean_survived_h: +(hrs.reduce((a, b) => a + b, 0) / hrs.length).toFixed(1), median_survived_h: hrs[Math.floor(hrs.length / 2)],
        death_causes: Object.entries(causes).map(([c, n]) => `${c}${n}`).join(' '), mean_kcal_in: Math.round(rs.reduce((a, r) => a + r.kcal_in, 0) / rs.length),
        mean_water_in_L: +(rs.reduce((a, r) => a + r.water_in_L, 0) / rs.length).toFixed(2) };
    });
  }

  G.SimExperiment = { runBatch, aggregate };
})(globalThis);
