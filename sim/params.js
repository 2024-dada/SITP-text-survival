/* v5.9 参数随机化（域随机化）：按局覆盖少数关键参数。
   world.params 为空时一切按当前规则版本（sim-rules-2.0）默认值；主页面、多人页从不设置它，行为不变。
   只在“模型训练（高阶）”页使用：每个训练种子在下面的范围里抽一组参数，写进该局记录和导出数据。
   范围是“文献范围或合理范围”的设定，见各项 note；不是本岛实测。 */
(function (G) {
  'use strict';
  const KEYS = {
    sweat_mult: { range: [0.6, 1.6], label: '出汗量个人差异', note: '身体模型 v1 算出的出汗量再乘这个系数（多出少出的汗从全身体液加减）；同样条件下不同人的出汗率可相差一倍以上（个体、热适应差异），取 ×0.6–1.6 为我们的设定' },
    young_frac: { range: [0.1, 0.5], width: 0.3, label: '嫩椰比例范围', note: '本岛成熟度分布无依据；整岛下限在 0.1–0.5 抽取，上限＝下限+0.3，各地点再在这个范围里按种子抽' },
    coconut_water_mult: { range: [0.9, 1.5], label: '椰水量缩放', note: '默认嫩椰 0.31 L（Appaiah 2014）；斯里兰卡饮用椰 6–8 个月约 0.29–0.47 L，取 ×0.9–1.5（老椰同比缩放）' },
    harvest_success_mult: { range: [0.7, 1.2], label: '采集成功率缩放', note: '各项采集成功率都是无依据的模拟设定，取 ×0.7–1.2，乘后不超过 1' }
  };
  const r3 = x => Math.round(x * 1000) / 1000;
  /* 按种子确定地抽一组参数；salt 用来在同一种子上换一组。 */
  function draw(seed, salt = '') {
    const M = G.IslandModel, u = k => M.rnd(seed, 'param:' + salt + k);
    const p = {};
    for (const [k, d] of Object.entries(KEYS)) {
      const [a, b] = d.range, x = r3(a + (b - a) * u(k));
      p[k] = k === 'young_frac' ? [x, r3(x + d.width)] : x;
    }
    p.source = 'random:' + seed + (salt ? ':' + salt : '');
    return p;
  }
  const probeCache = new Map();
  const get = (world, k, dflt) => (world && world.params && world.params[k] != null ? world.params[k] : dflt);
  /* 把参数换算成角色能感知的估计（可选写进感知）。 */
  function hintText(world, s, temperature) {
    // sim-rules-2.0：用身体模型 v1 估算——在当前气温、树荫下分别坐着、走路推演 1 小时，看全身失水多少（含本局出汗系数）。结果按气温缓存。
    const R = G.SimRules, Body = G.SimBody, sm0 = get(world, 'sweat_mult', 1);
    const probe = met => {
      const key = met + ':' + Math.round(temperature * 2) / 2 + ':' + sm0;
      if (!probeCache.has(key)) {
        const b = Body.create();
        Body.step(b, 1, { temperature: Math.round(temperature * 2) / 2, rain: 0, daylight: true, sheltered: true, params: { sweat_mult: sm0 } }, { met, mode: 'rest' }, 1);
        probeCache.set(key, Body.read(b, 'renal_fluid.tbw_baseline_l') - Body.read(b, 'renal_fluid.total_body_water_l'));
      }
      return probeCache.get(key);
    };
    const rest = probe(R.MET.rest.value), work = probe(R.MET.walk_base.value);    const wm = get(world, 'coconut_water_mult', 1), sm = get(world, 'harvest_success_mult', 1);
    const co = Math.min(1, R.HARVEST.R03.success * sm);
    return `按你这几天的体感估计：现在这个气温，坐着每小时大约失水${rest.toFixed(2)}升，走路干活每小时大约${work.toFixed(2)}升；开一个嫩椰大约能喝到${(R.EAT.coconut_young.water_L * wm).toFixed(2)}升水，老椰约${(R.EAT.coconut.water_L * wm).toFixed(2)}升；找椰果大约十次能成${Math.round(co * 10)}次。`;
  }
  function describe(p) {
    if (!p) return '默认（' + G.SimRules.version + '）';
    return Object.entries(KEYS).map(([k, d]) => `${d.label}${Array.isArray(p[k]) ? p[k].join('–') : '×' + p[k]}`).join('，') + (p.hints ? '；感知里写入估计' : '');
  }
  G.SimParams = { KEYS, draw, get, hintText, describe };
})(globalThis);
