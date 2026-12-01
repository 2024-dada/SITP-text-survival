/* v5.9 参数随机化（域随机化）：按局覆盖少数关键参数。
   world.params 为空时一切按 sim-rules-1.3 默认值；主页面、多人页从不设置它，行为不变。
   只在“模型训练（高阶）”页使用：每个训练种子在下面的范围里抽一组参数，写进该局记录和导出数据。
   范围是“文献范围或合理范围”的设定，见各项 note；不是本岛实测。 */
(function (G) {
  'use strict';
  const KEYS = {
    sweat_mult: { range: [0.6, 1.6], label: '出汗系数缩放', note: '出汗系数本身无依据（规则表 sweat_coeff_L_h），热带劳作出汗约 0.84–0.98 L/h 只是量级参考；取 ×0.6–1.6 覆盖个体与适应差异' },
    base_loss_mult: { range: [0.75, 1.25], label: '基础失水缩放', note: '成人日尿量个体差异很大（均值约 2.2 L/日），取 ×0.75–1.25' },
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
  const get = (world, k, dflt) => (world && world.params && world.params[k] != null ? world.params[k] : dflt);
  /* 把参数换算成角色能感知的估计（可选写进感知）。 */
  function hintText(world, s, temperature) {
    const R = G.SimRules, B = R.BODY, base = B.water_base_loss_L_h.value * get(world, 'base_loss_mult', 1);
    const sw = met => B.sweat_coeff_L_h.value * get(world, 'sweat_mult', 1) * Math.max(0, temperature - B.sweat_ref_c.value) * Math.max(1, met);
    const rest = base + sw(R.MET.rest.value), work = base + sw(R.MET.walk_base.value);
    const wm = get(world, 'coconut_water_mult', 1), sm = get(world, 'harvest_success_mult', 1);
    const co = Math.min(1, R.HARVEST.R03.success * sm);
    return `按你这几天的体感估计：现在这个气温，坐着每小时大约失水${rest.toFixed(2)}升，走路干活每小时大约${work.toFixed(2)}升；开一个嫩椰大约能喝到${(R.EAT.coconut_young.water_L * wm).toFixed(2)}升水，老椰约${(R.EAT.coconut.water_L * wm).toFixed(2)}升；找椰果大约十次能成${Math.round(co * 10)}次。`;
  }
  function describe(p) {
    if (!p) return '默认（sim-rules-1.3）';
    return Object.entries(KEYS).map(([k, d]) => `${d.label}${Array.isArray(p[k]) ? p[k].join('–') : '×' + p[k]}`).join('，') + (p.hints ? '；感知里写入估计' : '');
  }
  G.SimParams = { KEYS, draw, get, hintText, describe };
})(globalThis);
