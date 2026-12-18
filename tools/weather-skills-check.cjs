/* 天气 skill 自检：node tools/weather-skills-check.cjs
   对照外部标准程序的参考值（pvlib、NOAA 官方潮汐预报、thermofeel、microclimf 原始结果），并检查与岛屿模型的对接、确定性和 tool 定义。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ctx = require('./sim-load.cjs')();
const ROOT = path.resolve(__dirname, '..');
ctx.atob = globalThis.atob;
const before = JSON.stringify(ctx.IslandModel.weather(30.25, 7, [0, 0]));
for (const f of ['sim/vendor/tide-predictor.js', 'sim/weather-skills.js', 'sim/weather-lookup.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const S = ctx.WeatherSkills;
let fail = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fail++; console.log('✗ ' + msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}：得到 ${a}，参考 ${b}，允许 ±${tol}`);

// 1) 太阳位置 vs pvlib NREL SPA
for (const [t, el, az] of [['2027-05-01T00:00:00Z', 56.405883, 356.595455], ['2027-05-01T05:30:00Z', 0.765132, 285.978617], ['2027-12-21T20:00:00Z', 35.761084, 105.949099]]) {
  const p = S.sunPosition({ time: t }); near(p.elevation_deg, el, 0.02, '太阳高度 ' + t); near(p.azimuth_deg, az, 0.02, '太阳方位 ' + t);
}
// 2) 潮汐 vs NOAA CO-OPS 1910000 Suva 官方高低潮预报（MSL 基准，GMT）
const noaa = [['2027-05-01T02:43Z', 0.404], ['2027-05-01T09:01Z', -0.491], ['2027-05-01T15:23Z', 0.443], ['2027-05-01T21:31Z', -0.42]];
const tdz = S.tide({ time: '2027-05-01T00:00:00Z' }).next_extremes;
noaa.forEach(([t, v], i) => { near((new Date(tdz[i].time_utc) - new Date(t)) / 60000, 0, 10, '潮汐极值时刻（分钟）#' + i); near(tdz[i].level_m_MSL, v, 0.06, '潮汐极值潮高 #' + i); });
// 3) 体感公式 vs thermofeel 2.3
for (const [t, mrt, va, e, ref] of [[30, 40, 2, 2.5, 32.8099], [27, 55, 6, 3.0, 31.0401], [33, 33, 1, 3.5, 36.5099], [22, 25, 10, 2.0, 14.5381]]) near(S._internal.utciPoly(t, mrt, va, e), ref, 1e-3, `UTCI(${t},${mrt},${va},${e})`);
near(S._internal.heatIndexC(30, 100 * Math.exp(17.2694 * 23.9 / (23.9 + 237.3)) / Math.exp(17.2694 * 30 / (30 + 237.3))), 35.015, 0.05, '热指数');
near(S._internal.wetBulbStull(30, 70), 25.596, 0.01, '湿球温度');
near(S._internal.globeTemp(303.15, 333.15, 4) - 273.15, 36.84, 0.02, '黑球温度');
// 4) 小气候查表 vs 原始结果（格点上；1.5 m 的误差来自主成分压缩）
const ax = ctx.WEATHER_LOOKUP.micro.axes, gax = ctx.WEATHER_LOOKUP.ground.axes;
const samples = [["C0396", 10613, 0.0], ["C0632", 19708, -1.16], ["C0030", 2989, -0.04], ["C0688", 19671, -0.03], ["C0209", 6466, -0.04], ["C0727", 8778, -0.04], ["C0229", 17163, -0.91], ["C0215", 8485, -0.06], ["C0539", 11396, -0.63], ["C0072", 571, -1.42], ["C0724", 15624, 0.61], ["C0701", 11158, -1.7], ["C0684", 6837, 0.26], ["C0379", 16348, -0.96], ["C0104", 6287, 0.11], ["C0105", 9403, -0.83], ["C0817", 2779, 0.11], ["C0321", 8358, 0.22], ["C0756", 4218, 0.06], ["C0420", 5439, -0.15], ["C0017", 15559, -0.06], ["C0052", 5814, -0.07], ["C0417", 10060, -0.65], ["C0098", 20336, 0.01]];
let sumErr = 0;
for (const [cid, j, d15] of samples) {
  const h = j % 24, sc = Math.floor(j / 24), e = sc % 2, d = Math.floor(sc / 2) % 8, w = Math.floor(sc / 16) % 3, s = Math.floor(sc / 48) % 3, m = Math.floor(sc / 144);
  const r = S.microclimate({ time: new Date(Date.UTC(2019, ax.month[m] - 1, 14, h)), cell_id: cid, air_temp_C: 27, transmissivity: ax.transmissivity[s], wind10_ms: ax.wind10_ms[w], wind_dir_deg: ax.wind_dir_deg[d], soil_wet: ax.soil_wet[e] });
  near(r.offset_1_5m_C, d15, 0.7, `小气候 1.5 m 偏移 ${cid}#${j}`); sumErr += Math.abs(r.offset_1_5m_C - d15);
}
ok(sumErr / samples.length < 0.1, '小气候 1.5 m 平均误差 < 0.1 ℃（实际 ' + (sumErr / samples.length).toFixed(3) + '）');
// 地面表（NicheMapR）：按本地平均太阳时整点取格点
const firstCell = { shore: null, scrub: null, woodland: null }; ctx.WEATHER_LOOKUP.cells.biome.forEach((b, i) => { if (!firstCell[b]) firstCell[b] = ctx.WEATHER_LOOKUP.cells.ids[i]; });
for (const [b, m, s, w, e, h, d5, ds] of [[2, 5, 0, 2, 0, 12, 1.29, 4.77], [2, 1, 2, 0, 0, 23, 0.07, 0.18], [1, 3, 0, 0, 0, 14, 2.18, 15.97], [1, 4, 1, 2, 1, 22, -0.1, -0.33], [1, 0, 2, 2, 1, 11, 0.14, 0.5], [1, 0, 1, 2, 1, 20, -0.15, -0.52], [0, 3, 2, 1, 0, 20, -0.07, -0.22], [1, 3, 2, 2, 1, 18, -0.37, -1.28], [0, 0, 1, 3, 0, 16, 1.62, 6.53], [2, 4, 2, 0, 1, 19, -0.13, -0.33], [1, 1, 1, 0, 0, 20, 0.66, 1.62], [2, 5, 2, 3, 0, 11, 0.14, 0.56]]) {
  const biome = ctx.WEATHER_LOOKUP.ground.biomes[b], utcH = (h - (-178.75426615 / 15)) % 24;
  const t = new Date(Date.UTC(2019, 0, 1) + (gax.month_doy[m] - 1) * 86400000 + utcH * 3600000);
  const r = S.microclimate({ time: t, cell_id: firstCell[biome], air_temp_C: 27, transmissivity: gax.transmissivity[s], wind10_ms: gax.wind10_ms[w], wind_dir_deg: 90, soil_wet: gax.soil_wet[e] });
  near(r.offset_5cm_C, d5, 0.02, `地面表 5 cm ${biome}`); near(r.offset_surface_C, ds, 0.02, `地面表 地表 ${biome}`);
}
// 物理合理性：正午晴天林下 1.5 m 比全晒岸带凉，全晒沙面明显比气温热
const noon = { time: '2027-01-14T00:05:00Z', air_temp_C: 30, rh_pct: 70, transmissivity: 1, wind10_ms: 5, wind_dir_deg: 110, soil_wet: 0 };
const wood = S.microclimate({ ...noon, cell_id: 'C0412' }), shoreCell = firstCell.shore, sh = S.microclimate({ ...noon, cell_id: shoreCell });
ok(wood.air_temp_1_5m_C < sh.air_temp_1_5m_C, '正午林下 1.5 m 比岸带凉'); ok(sh.ground_surface_temp_C > 45, '正午全晒沙面 > 45 ℃（实际 ' + sh.ground_surface_temp_C + '）');
ok(wood.rh_1_5m_pct >= 70, '林下变凉后相对湿度不降');
// 5) 岛上风：地形比在合理范围，风速随输入线性
const w1 = S.localWind({ cell_id: 'C0412', wind10_ms: 5, wind_dir_deg: 110 }), w2 = S.localWind({ cell_id: 'C0412', wind10_ms: 10, wind_dir_deg: 110 });
near(w2.wind2_ms / w1.wind2_ms, 2, 0.02, '岛上风线性'); ok(w1.terrain_ratio > 0.5 && w1.terrain_ratio < 1.6, '地形比范围');
// 6) 与岛屿模型对接：一步拿全，逐 15 分钟跑两天，无报错、无 NaN、可复现
let bad = 0;
for (let h = 0; h < 48; h += 0.25) {
  const pos = [((h * 37) % 500) - 250, ((h * 53) % 700) - 350];
  const r = S.step({ hour: h, seed: 7, pos }), txt = JSON.stringify(r);
  for (const k of ['sun_radiation', 'tide_level', 'thermal_index', 'evaporation', 'local_wind', 'microclimate']) if (!r[k] || r[k].error) { bad++; if (bad < 4) console.log('  step', h, k, r[k] && r[k].error); }
  if (/NaN|null,"rh_1_5m/.test(txt)) bad++;
}
ok(bad === 0, '一步拿全 192 步无报错（报错 ' + bad + ' 处）');
ok(JSON.stringify(S.step({ hour: 30.25, seed: 7, pos: [10, 20] })) === JSON.stringify(S.step({ hour: 30.25, seed: 7, pos: [10, 20] })), '同输入同输出（确定性）');
ok(JSON.stringify(ctx.IslandModel.weather(30.25, 7, [0, 0])) === before, '载入 skill 不改变原有天气结果');
// 7) tool 定义
const tools = S.toTools(), tA = S.toTools('anthropic');
ok(tools.length === 8 && tools.every(t => t.function.name && t.function.parameters.type === 'object'), 'OpenAI 格式 tool 定义');
ok(tA.every(t => t.input_schema && t.input_schema.type === 'object'), 'Anthropic 格式 tool 定义');
ok(S.call('tide_level', { time: '2027-05-01T00:00:00Z' }).level_m_MSL !== undefined, 'call() 按名字调用');
console.log(fail ? `天气 skill 自检：${fail}/${n} 项失败` : `天气 skill 自检：${n} 项全部通过`);
process.exit(fail ? 1 : 0);
