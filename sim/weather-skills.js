/* 天气 skill 库（weather-skills v1）
   给岛屿 agent / 裁判 / 研究者在推进天气时调用的确定性物理公式与查表，不含随机数、不需要服务器。
   每个 skill：输入一组“底板天气 + 时间 + 位置”，输出带单位的局地量，并标明依据与近似程度。
   ⚠ 这些都是模型推算或附近站代理，不是 Olorua 本岛实测。
   依据与许可：
   - 太阳位置：NOAA Solar Calculator 算法（Meeus），公有领域。
   - 晴空辐射 Haurwitz (1945)；云量→透过率 Kasten & Czeplak (1980)；散射比例 Erbs et al. (1982)。
   - 潮汐：@neaps/tide-predictor 0.11（MIT，sim/vendor/tide-predictor.js）+ NOAA 站 1910000 Suva 调和常数（美国政府公开数据）。
     Suva 在本岛以西约 300 km，属“附近站代理”。
   - UTCI 多项式：Bröde et al. (2012)，代码移植自 ECMWF thermofeel 2.3（Apache-2.0）；
     平均辐射温度 Di Napoli et al. (2020)；黑球温度 Guo et al. (2018)；湿球温度 Stull (2011)；热指数 NOAA/NWS Rothfusz。
   - 蒸散：FAO-56 Penman-Monteith 逐时公式（Allen et al. 1998）；开放水面 Penman (1948)。
   - 岛上风：WindNinja 3.13（美国林务局，公有领域）质量守恒风场，Copernicus GLO-30 地表高程，24 个风向预算 → sim/weather-lookup.js。
   - 小气候：microclimf 2.0（Maclean，GPL-2，只用其计算结果）1.5 m 气温按 864 种天气组合逐格预算；
     NicheMapR（Kearney，GPL-3，只用其计算结果）5 cm 气温与地表温度按 144 种天气组合、三种地表预算 → sim/weather-lookup.js。
*/
(function (G) {
  'use strict';
  const LAT = -18.6054132, LON = -178.75426615, FIJI_UTC_OFFSET_H = 12;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI, SIGMA = 5.670374e-8;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const num = (v, d) => (v === undefined || v === null || v === '' || !Number.isFinite(+v) ? d : +v);
  const round = (v, n = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n : null);

  // ---------- 时间 ----------
  // time 接受：Date（真实 UTC）、ISO 字符串（带时区）、或 {fijiLocal: Date}（项目 model.js 把斐济本地时刻存在 UTC 字段里）。
  const isDate = x => Object.prototype.toString.call(x) === '[object Date]';
  function toUTC(time) {
    if (time && isDate(time.fijiLocal)) return new Date(time.fijiLocal.getTime() - FIJI_UTC_OFFSET_H * 3600e3);
    if (isDate(time)) return new Date(time.getTime());
    if (typeof time === 'string' || typeof time === 'number') { const d = new Date(time); if (!isNaN(d)) return d; }
    throw new Error('time 需要 Date、ISO 字符串（含时区）或 {fijiLocal: Date}');
  }

  // ---------- 太阳（NOAA） ----------
  function sunPosition(a) {
    const t = toUTC(a.time), lat = num(a.lat, LAT), lon = num(a.lon, LON);
    const jd = t.getTime() / 86400000 + 2440587.5, T = (jd - 2451545) / 36525;
    const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = Math.sin(M * D2R) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * D2R) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * D2R) * 0.000289;
    const trueLong = L0 + C, omega = 125.04 - 1934.136 * T, lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * D2R);
    const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60, eps = eps0 + 0.00256 * Math.cos(omega * D2R);
    const decl = Math.asin(Math.sin(eps * D2R) * Math.sin(lambda * D2R)) * R2D;
    const y = Math.tan(eps * D2R / 2) ** 2;
    const eqTime = 4 * R2D * (y * Math.sin(2 * L0 * D2R) - 2 * e * Math.sin(M * D2R) + 4 * e * y * Math.sin(M * D2R) * Math.cos(2 * L0 * D2R) - 0.5 * y * y * Math.sin(4 * L0 * D2R) - 1.25 * e * e * Math.sin(2 * M * D2R));
    const minutesUTC = t.getUTCHours() * 60 + t.getUTCMinutes() + t.getUTCSeconds() / 60;
    let tst = (minutesUTC + eqTime + 4 * lon) % 1440; if (tst < 0) tst += 1440;
    let ha = tst / 4 - 180;
    const cosZ = clamp(Math.sin(lat * D2R) * Math.sin(decl * D2R) + Math.cos(lat * D2R) * Math.cos(decl * D2R) * Math.cos(ha * D2R), -1, 1);
    const zen = Math.acos(cosZ) * R2D, elev = 90 - zen;
    let az = Math.atan2(Math.sin(ha * D2R), Math.cos(ha * D2R) * Math.sin(lat * D2R) - Math.tan(decl * D2R) * Math.cos(lat * D2R)) * R2D + 180;
    az = (az + 360) % 360;
    // 大气折射（简式，仅高度角 > -0.575°）
    let refr = 0; if (elev > 85) refr = 0; else if (elev > 5) { const te = Math.tan(elev * D2R); refr = (58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5) / 3600; }
    else if (elev > -0.575) refr = (1735 + elev * (-518.2 + elev * (103.4 + elev * (-12.79 + elev * 0.711)))) / 3600;
    const elevApp = elev + refr;
    return { elevation_deg: round(elevApp, 3), azimuth_deg: round(az, 3), zenith_deg: round(90 - elevApp, 3), declination_deg: round(decl, 3),
      equation_of_time_min: round(eqTime, 2), solar_time_h: round(tst / 60, 3), daylight: elevApp > 0,
      method: 'NOAA Solar Calculator（Meeus），方位角从正北顺时针' };
  }

  // ---------- 辐射 ----------
  function clearSkyGHI(cosZ) { return cosZ > 0 ? 1098 * cosZ * Math.exp(-0.057 / cosZ) : 0; }
  function radiation(a) {
    const s = sunPosition(a), cosZ = Math.max(0, Math.cos(s.zenith_deg * D2R));
    const ghiCs = clearSkyGHI(cosZ);
    let ghi, tau, src;
    if (a.ghi_Wm2 !== undefined && a.ghi_Wm2 !== null) { ghi = Math.max(0, +a.ghi_Wm2); tau = ghiCs > 1 ? clamp(ghi / ghiCs, 0, 1.2) : null; src = '输入的地面总辐射'; }
    else { const c = clamp(num(a.cloud, 0.4), 0, 1); tau = 1 - 0.75 * c ** 3.4; ghi = ghiCs * tau; src = '晴空辐射 × 云量透过率（Kasten-Czeplak）'; }
    const doy = Math.floor((toUTC(a.time) - Date.UTC(toUTC(a.time).getUTCFullYear(), 0, 0)) / 86400000);
    const I0 = 1361 * (1 + 0.033 * Math.cos(2 * Math.PI * doy / 365));
    const kt = cosZ > 0.02 ? clamp(ghi / (I0 * cosZ), 0, 1) : 0;
    const fd = kt <= 0.22 ? 1 - 0.09 * kt : kt <= 0.8 ? 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4 : 0.165;
    const dhi = ghi * fd, dni = cosZ > 0.02 ? (ghi - dhi) / cosZ : 0;
    return { ghi_Wm2: round(ghi, 1), dni_Wm2: round(dni, 1), dhi_Wm2: round(dhi, 1), clear_sky_ghi_Wm2: round(ghiCs, 1),
      transmissivity: tau === null ? null : round(tau, 3), clearness_kt: round(kt, 3), sun: s, source: src + '；散射比例 Erbs (1982)' };
  }
  // 向下长波：Brutsaert 晴空 + Crawford-Duchon 云量修正
  function longwaveDown(Tc, rh, cloud) {
    const ea = satVap(Tc) * rh / 100, TK = Tc + 273.15, eClear = 1.24 * (ea / TK) ** (1 / 7), c = clamp(cloud, 0, 1);
    return (c + (1 - c) * eClear) * SIGMA * TK ** 4;
  }

  // ---------- 湿度工具 ----------
  function satVap(Tc) { return 6.1078 * Math.exp(17.2694 * Tc / (Tc + 237.3)); } // hPa（与 thermofeel 相同的 Tetens 式）
  function dewPoint(Tc, rh) { const g = Math.log(Math.max(rh, 1) / 100) + 17.27 * Tc / (237.3 + Tc); return 237.3 * g / (17.27 - g); }

  // ---------- 潮汐 ----------
  const SUVA = { id: 'NOAA 1910000', name: 'Suva, Suva Harbor, Fiji', lat: -18.1333, lon: 178.425, datum_MSL_above_MLLW_m: 0.656,
    // [name, amplitude m, phase_GMT deg, speed deg/h]，来自 NOAA CO-OPS harcon（metric）
    c: [['M2', .565, 199.5, 28.984104], ['S2', .091, 214.6, 30], ['N2', .13, 172.9, 28.43973], ['K1', .094, 57.5, 15.041069], ['O1', .046, 43.2, 13.943035],
      ['NU2', .025, 177.9, 28.512583], ['MU2', .018, 149.8, 27.968208], ['2N2', .016, 154, 27.895355], ['OO1', .004, 98.1, 16.139101], ['LAM2', .004, 219.2, 29.455626],
      ['S1', .008, 202.7, 15], ['M1', .003, 50.3, 14.496694], ['J1', .006, 62.2, 15.5854435], ['SA', .059, 289.3, 0.0410686], ['MF', .01, 32.1, 1.0980331],
      ['RHO', .002, 37.1, 13.471515], ['Q1', .007, 25.7, 13.398661], ['T2', .004, 228.8, 29.958933], ['R2', .001, 215.2, 30.041067], ['2Q1', .001, 29.1, 12.854286],
      ['P1', .028, 49.6, 14.958931], ['M3', .003, 89.2, 43.47616], ['L2', .01, 228.3, 29.528479], ['K2', .027, 205.3, 30.082138]] };
  let tidePred = null;
  function tidePredictor() {
    if (tidePred) return tidePred;
    const TP = G.TidePredictor;
    if (!TP || !TP.createTidePredictor) throw new Error('缺少 sim/vendor/tide-predictor.js');
    // 去掉季节项 SA（年周期 6 cm，主要是海温/气压，不是天文潮），并排除预测库不认识的分潮
    const known = TP.constituents || {};
    const cons = SUVA.c.filter(([n]) => n !== 'SA' && (!Object.keys(known).length || known[n])).map(([name, amplitude, phase, speed]) => ({ name, amplitude, phase, speed }));
    tidePred = TP.createTidePredictor(cons, { offset: 0 });
    return tidePred;
  }
  function tide(a) {
    const t = toUTC(a.time), p = tidePredictor();
    const level = p.getWaterLevelAtTime({ time: t }).level;
    // 岛屿按步结算只要当前潮位与趋势，研究者查询仍给出之后四次高低潮。
    const ahead = a.currentOnly ? [] : p.getExtremesPrediction({ start: new Date(t.getTime() - 1), end: new Date(t.getTime() + 26 * 3600e3) }).slice(0, 4);
    const before = p.getWaterLevelAtTime({ time: new Date(t.getTime() - 600e3) }).level;
    return { level_m_MSL: round(level, 3), trend: level > before ? '涨潮' : '落潮',
      next_extremes: ahead.map(e => ({ type: e.high ? '高潮' : '低潮', time_utc: e.time.toISOString(), level_m_MSL: round(e.level, 3) })),
      station: SUVA.name + '（' + SUVA.id + '）', label: '附近站代理：Suva 在本岛以西约 300 km，相位与振幅可能与本岛不同；未含风暴增水与气压效应',
      method: '天文潮调和预测（23 个分潮，含交点因子 f/u），@neaps/tide-predictor' };
  }

  // ---------- 体感 / 热应激 ----------
  function utciPoly(t2m, mrt, va, wvp) {

  let e_mrt = (mrt - t2m)
  let t2m2 = t2m * t2m
  let t2m3 = t2m2 * t2m
  let t2m4 = t2m3 * t2m
  let t2m5 = t2m4 * t2m
  let t2m6 = t2m5 * t2m
  let va2 = va * va
  let va3 = va2 * va
  let va4 = va3 * va
  let va5 = va4 * va
  let va6 = va5 * va
  let e_mrt2 = e_mrt * e_mrt
  let e_mrt3 = e_mrt2 * e_mrt
  let e_mrt4 = e_mrt3 * e_mrt
  let e_mrt5 = e_mrt4 * e_mrt
  let e_mrt6 = e_mrt5 * e_mrt
  let wvp2 = wvp * wvp
  let wvp3 = wvp2 * wvp
  let wvp4 = wvp3 * wvp
  let wvp5 = wvp4 * wvp
  let wvp6 = wvp5 * wvp
  let varh2 = va * wvp2
  let va2_rh = va2 * wvp
  let va2_e_mrt = va2 * e_mrt
  let e_mrt_rh = e_mrt * wvp
  let e_mrt_rh2 = e_mrt * wvp2
  let e_mrt2_rh = e_mrt2 * wvp
  let e_mrt2_rh2 = e_mrt2 * wvp2
  let e_mrt_rh3 = e_mrt * wvp3
  let va_e_mrt = va * e_mrt
  let va_e_mrt2 = va * e_mrt2
  let va_rh = va * wvp
  let t2m_va = t2m * va
  let e_mrt3_rh = e_mrt3 * wvp
  let e_mrt4_rh = e_mrt4 * wvp
  let utci = (
        t2m
        + 6.07562052e-01
        + -2.27712343e-02 * t2m
        + 8.06470249e-04 * t2m2
        + -1.54271372e-04 * t2m3
        + -3.24651735e-06 * t2m4
        + 7.32602852e-08 * t2m5
        + 1.35959073e-09 * t2m6
        + -2.25836520e00 * va
        + 8.80326035e-02 * t2m * va
        + 2.16844454e-03 * t2m2 * va
        + -1.53347087e-05 * t2m3 * va
        + -5.72983704e-07 * t2m4 * va
        + -2.55090145e-09 * t2m5 * va
        + -7.51269505e-01 * va2
        + -4.08350271e-03 * t2m * va2
        + -5.21670675e-05 * t2m2 * va2
        + 1.94544667e-06 * t2m3 * va2
        + 1.14099531e-08 * t2m4 * va2
        + 1.58137256e-01 * va3
        + -6.57263143e-05 * t2m * va3
        + 2.22697524e-07 * t2m2 * va3
        + -4.16117031e-08 * t2m3 * va3
        + -1.27762753e-02 * va4
        + 9.66891875e-06 * t2m * va4
        + 2.52785852e-09 * t2m2 * va4
        + 4.56306672e-04 * va5
        + -1.74202546e-07 * t2m * va5
        + -5.91491269e-06 * va6
        + 3.98374029e-01 * e_mrt
        + 1.83945314e-04 * t2m * e_mrt
        + -1.73754510e-04 * t2m2 * e_mrt
        + -7.60781159e-07 * t2m3 * e_mrt
        + 3.77830287e-08 * t2m4 * e_mrt
        + 5.43079673e-10 * t2m5 * e_mrt
        + -2.00518269e-02 * va_e_mrt
        + 8.92859837e-04 * t2m * va_e_mrt
        + 3.45433048e-06 * t2m2 * va_e_mrt
        + -3.77925774e-07 * t2m3 * va_e_mrt
        + -1.69699377e-09 * t2m4 * va_e_mrt
        + 1.69992415e-04 * va2_e_mrt
        + -4.99204314e-05 * t2m * va2_e_mrt
        + 2.47417178e-07 * t2m2 * va2_e_mrt
        + 1.07596466e-08 * t2m3 * va2_e_mrt
        + 8.49242932e-05 * va3 * e_mrt
        + 1.35191328e-06 * t2m * va3 * e_mrt
        + -6.21531254e-09 * t2m2 * va3 * e_mrt
        + -4.99410301e-06 * va4 * e_mrt
        + -1.89489258e-08 * t2m * va4 * e_mrt
        + 8.15300114e-08 * va5 * e_mrt
        + 7.55043090e-04 * e_mrt2
        + -5.65095215e-05 * t2m * e_mrt2
        + -4.52166564e-07 * t2m2 * e_mrt2
        + 2.46688878e-08 * t2m3 * e_mrt2
        + 2.42674348e-10 * t2m4 * e_mrt2
        + 1.54547250e-04 * va_e_mrt2
        + 5.24110970e-06 * t2m * va_e_mrt2
        + -8.75874982e-08 * t2m2 * va_e_mrt2
        + -1.50743064e-09 * t2m3 * va_e_mrt2
        + -1.56236307e-05 * va2 * e_mrt2
        + -1.33895614e-07 * t2m * va2 * e_mrt2
        + 2.49709824e-09 * t2m2 * va2 * e_mrt2
        + 6.51711721e-07 * va3 * e_mrt2
        + 1.94960053e-09 * t2m * va3 * e_mrt2
        + -1.00361113e-08 * va4 * e_mrt2
        + -1.21206673e-05 * e_mrt3
        + -2.18203660e-07 * t2m * e_mrt3
        + 7.51269482e-09 * t2m2 * e_mrt3
        + 9.79063848e-11 * t2m3 * e_mrt3
        + 1.25006734e-06 * va * e_mrt3
        + -1.81584736e-09 * t2m_va * e_mrt3
        + -3.52197671e-10 * t2m2 * va * e_mrt3
        + -3.36514630e-08 * va2 * e_mrt3
        + 1.35908359e-10 * t2m * va2 * e_mrt3
        + 4.17032620e-10 * va3 * e_mrt3
        + -1.30369025e-09 * e_mrt4
        + 4.13908461e-10 * t2m * e_mrt4
        + 9.22652254e-12 * t2m2 * e_mrt4
        + -5.08220384e-09 * va * e_mrt4
        + -2.24730961e-11 * t2m_va * e_mrt4
        + 1.17139133e-10 * va2 * e_mrt4
        + 6.62154879e-10 * e_mrt5
        + 4.03863260e-13 * t2m * e_mrt5
        + 1.95087203e-12 * va * e_mrt5
        + -4.73602469e-12 * e_mrt6
        + 5.12733497e00 * wvp
        + -3.12788561e-01 * t2m * wvp
        + -1.96701861e-02 * t2m2 * wvp
        + 9.99690870e-04 * t2m3 * wvp
        + 9.51738512e-06 * t2m4 * wvp
        + -4.66426341e-07 * t2m5 * wvp
        + 5.48050612e-01 * va_rh
        + -3.30552823e-03 * t2m * va_rh
        + -1.64119440e-03 * t2m2 * va_rh
        + -5.16670694e-06 * t2m3 * va_rh
        + 9.52692432e-07 * t2m4 * va_rh
        + -4.29223622e-02 * va2_rh
        + 5.00845667e-03 * t2m * va2_rh
        + 1.00601257e-06 * t2m2 * va2_rh
        + -1.81748644e-06 * t2m3 * va2_rh
        + -1.25813502e-03 * va3 * wvp
        + -1.79330391e-04 * t2m * va3 * wvp
        + 2.34994441e-06 * t2m2 * va3 * wvp
        + 1.29735808e-04 * va4 * wvp
        + 1.29064870e-06 * t2m * va4 * wvp
        + -2.28558686e-06 * va5 * wvp
        + -3.69476348e-02 * e_mrt_rh
        + 1.62325322e-03 * t2m * e_mrt_rh
        + -3.14279680e-05 * t2m2 * e_mrt_rh
        + 2.59835559e-06 * t2m3 * e_mrt_rh
        + -4.77136523e-08 * t2m4 * e_mrt_rh
        + 8.64203390e-03 * va * e_mrt_rh
        + -6.87405181e-04 * t2m_va * e_mrt_rh
        + -9.13863872e-06 * t2m2 * va * e_mrt_rh
        + 5.15916806e-07 * t2m3 * va * e_mrt_rh
        + -3.59217476e-05 * va2 * e_mrt_rh
        + 3.28696511e-05 * t2m * va2 * e_mrt_rh
        + -7.10542454e-07 * t2m2 * va2 * e_mrt_rh
        + -1.24382300e-05 * va3 * e_mrt_rh
        + -7.38584400e-09 * t2m * va3 * e_mrt_rh
        + 2.20609296e-07 * va4 * e_mrt_rh
        + -7.32469180e-04 * e_mrt2_rh
        + -1.87381964e-05 * t2m * e_mrt2_rh
        + 4.80925239e-06 * t2m2 * e_mrt2_rh
        + -8.75492040e-08 * t2m3 * e_mrt2_rh
        + 2.77862930e-05 * va * e_mrt2_rh
        + -5.06004592e-06 * t2m_va * e_mrt2_rh
        + 1.14325367e-07 * t2m2 * va * e_mrt2_rh
        + 2.53016723e-06 * va2 * e_mrt2_rh
        + -1.72857035e-08 * t2m * va2 * e_mrt2_rh
        + -3.95079398e-08 * va3 * e_mrt2_rh
        + -3.59413173e-07 * e_mrt3_rh
        + 7.04388046e-07 * t2m * e_mrt3_rh
        + -1.89309167e-08 * t2m2 * e_mrt3_rh
        + -4.79768731e-07 * va * e_mrt3_rh
        + 7.96079978e-09 * t2m_va * e_mrt3_rh
        + 1.62897058e-09 * va2 * e_mrt3_rh
        + 3.94367674e-08 * e_mrt4_rh
        + -1.18566247e-09 * t2m * e_mrt4_rh
        + 3.34678041e-10 * va * e_mrt4_rh
        + -1.15606447e-10 * e_mrt5 * wvp
        + -2.80626406e00 * wvp2
        + 5.48712484e-01 * t2m * wvp2
        + -3.99428410e-03 * t2m2 * wvp2
        + -9.54009191e-04 * t2m3 * wvp2
        + 1.93090978e-05 * t2m4 * wvp2
        + -3.08806365e-01 * varh2
        + 1.16952364e-02 * t2m * varh2
        + 4.95271903e-04 * t2m2 * varh2
        + -1.90710882e-05 * t2m3 * varh2
        + 2.10787756e-03 * va2 * wvp2
        + -6.98445738e-04 * t2m * va2 * wvp2
        + 2.30109073e-05 * t2m2 * va2 * wvp2
        + 4.17856590e-04 * va3 * wvp2
        + -1.27043871e-05 * t2m * va3 * wvp2
        + -3.04620472e-06 * va4 * wvp2
        + 5.14507424e-02 * e_mrt_rh2
        + -4.32510997e-03 * t2m * e_mrt_rh2
        + 8.99281156e-05 * t2m2 * e_mrt_rh2
        + -7.14663943e-07 * t2m3 * e_mrt_rh2
        + -2.66016305e-04 * va * e_mrt_rh2
        + 2.63789586e-04 * t2m_va * e_mrt_rh2
        + -7.01199003e-06 * t2m2 * va * e_mrt_rh2
        + -1.06823306e-04 * va2 * e_mrt_rh2
        + 3.61341136e-06 * t2m * va2 * e_mrt_rh2
        + 2.29748967e-07 * va3 * e_mrt_rh2
        + 3.04788893e-04 * e_mrt2_rh2
        + -6.42070836e-05 * t2m * e_mrt2_rh2
        + 1.16257971e-06 * t2m2 * e_mrt2_rh2
        + 7.68023384e-06 * va * e_mrt2_rh2
        + -5.47446896e-07 * t2m_va * e_mrt2_rh2
        + -3.59937910e-08 * va2 * e_mrt2_rh2
        + -4.36497725e-06 * e_mrt3 * wvp2
        + 1.68737969e-07 * t2m * e_mrt3 * wvp2
        + 2.67489271e-08 * va * e_mrt3 * wvp2
        + 3.23926897e-09 * e_mrt4 * wvp2
        + -3.53874123e-02 * wvp3
        + -2.21201190e-01 * t2m * wvp3
        + 1.55126038e-02 * t2m2 * wvp3
        + -2.63917279e-04 * t2m3 * wvp3
        + 4.53433455e-02 * va * wvp3
        + -4.32943862e-03 * t2m_va * wvp3
        + 1.45389826e-04 * t2m2 * va * wvp3
        + 2.17508610e-04 * va2 * wvp3
        + -6.66724702e-05 * t2m * va2 * wvp3
        + 3.33217140e-05 * va3 * wvp3
        + -2.26921615e-03 * e_mrt_rh3
        + 3.80261982e-04 * t2m * e_mrt_rh3
        + -5.45314314e-09 * t2m2 * e_mrt_rh3
        + -7.96355448e-04 * va * e_mrt_rh3
        + 2.53458034e-05 * t2m_va * e_mrt_rh3
        + -6.31223658e-06 * va2 * e_mrt_rh3
        + 3.02122035e-04 * e_mrt2 * wvp3
        + -4.77403547e-06 * t2m * e_mrt2 * wvp3
        + 1.73825715e-06 * va * e_mrt2 * wvp3
        + -4.09087898e-07 * e_mrt3 * wvp3
        + 6.14155345e-01 * wvp4
        + -6.16755931e-02 * t2m * wvp4
        + 1.33374846e-03 * t2m2 * wvp4
        + 3.55375387e-03 * va * wvp4
        + -5.13027851e-04 * t2m_va * wvp4
        + 1.02449757e-04 * va2 * wvp4
        + -1.48526421e-03 * e_mrt * wvp4
        + -4.11469183e-05 * t2m * e_mrt * wvp4
        + -6.80434415e-06 * va * e_mrt * wvp4
        + -9.77675906e-06 * e_mrt2 * wvp4
        + 8.82773108e-02 * wvp5
        + -3.01859306e-03 * t2m * wvp5
        + 1.04452989e-03 * va * wvp5
        + 2.47090539e-04 * e_mrt * wvp5
        + 1.48348065e-03 * wvp6
    )
  return utci;
  }
  function windAt(v10, h) { return v10 * Math.log(h / 0.01) / Math.log(10 / 0.01); }
  function wetBulbStull(Tc, rh) {
    return Tc * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(Tc + rh) - Math.atan(rh - 1.676331) + 0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) - 4.686035;
  }
  function globeTemp(TK, mrtK, va10) {
    const v = Math.max(windAt(va10, 1.1), 0.0);
    if (v === 0) return mrtK;
    const d = (1.1e8 * v ** 0.6) / (0.95 * 0.15 ** 0.4), e = -(mrtK ** 4) - d * TK, q = 12 * e, s = 27 * d * d;
    const delta = Math.cbrt((s + Math.sqrt(s * s - 4 * q ** 3)) / 2), Q = 0.5 * Math.sqrt((delta + q / delta) / 3);
    return -Q + 0.5 * Math.sqrt(-4 * Q * Q + d / Q);
  }
  function heatIndexC(Tc, rh) {
    const T = Tc * 9 / 5 + 32; let hi = 0.5 * (T + 61 + (T - 68) * 1.2 + rh * 0.094);
    if ((hi + T) / 2 >= 80) {
      hi = -42.379 + 2.04901523 * T + 10.14333127 * rh - 0.22475541 * T * rh - 6.83783e-3 * T * T - 5.481717e-2 * rh * rh + 1.22874e-3 * T * T * rh + 8.5282e-4 * T * rh * rh - 1.99e-6 * T * T * rh * rh;
      if (rh < 13 && T >= 80 && T <= 112) hi -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
      else if (rh > 85 && T >= 80 && T <= 87) hi += ((rh - 85) / 10) * ((87 - T) / 5);
    }
    return (hi - 32) * 5 / 9;
  }
  function thermalIndex(a) {
    const Tc = num(a.air_temp_C, NaN), rh = clamp(num(a.rh_pct, NaN), 1, 100), v10 = Math.max(0.5, num(a.wind10_ms, 2));
    if (!Number.isFinite(Tc) || !Number.isFinite(rh)) throw new Error('thermal_index 需要 air_temp_C 与 rh_pct');
    const shade = clamp(num(a.shade, 0), 0, 1), albedo = clamp(num(a.ground_albedo, 0.2), 0, 0.9), cloud = clamp(num(a.cloud, 0.4), 0, 1);
    const r = radiation(a), cosZ = Math.max(0, Math.cos(r.sun.zenith_deg * D2R));
    const dni = r.dni_Wm2 * (1 - shade), dhi = r.dhi_Wm2 * (1 - 0.6 * shade), ghi = dni * cosZ + dhi;
    const lwd = num(a.lw_down_Wm2, longwaveDown(Tc, rh, Math.max(cloud, shade * 0.9))), TK = Tc + 273.15;
    const lwu = 0.97 * SIGMA * (TK + (1 - shade) * 0.02 * r.ghi_Wm2) ** 4; // 地面比气温略热（全晒时每 100 W/m² 约 +2 K，粗略）
    const gam = Math.asin(cosZ) * R2D, fp = 0.308 * Math.cos(D2R * gam * (0.998 - gam * gam / 50000));
    const mrtK = Math.pow((0.5 * lwd + 0.5 * lwu + (0.7 / 0.97) * (0.5 * dhi + 0.5 * ghi * albedo + fp * dni)) / SIGMA, 0.25);
    const mrt = mrtK - 273.15, wvp = satVap(Tc) * rh / 100 / 10;
    const utci = utciPoly(Tc, mrt, Math.min(v10, 17), wvp);
    const tw = wetBulbStull(Tc, rh), tg = globeTemp(TK, mrtK, v10) - 273.15, wbgt = 0.7 * tw + 0.2 * tg + 0.1 * Tc;
    const ea = satVap(Tc) * rh / 100, at = Tc + 0.33 * ea - 0.7 * v10 * 0.75 - 4; // Steadman/BoM 表观温度（风速取约 2 m 高度）
    const cat = utci > 46 ? '极端热应激' : utci > 38 ? '很强热应激' : utci > 32 ? '强热应激' : utci > 26 ? '中等热应激' : utci > 9 ? '无热应激' : '冷应激';
    return { mean_radiant_temp_C: round(mrt, 1), utci_C: round(utci, 1), utci_category: cat, wbgt_C: round(wbgt, 1), wet_bulb_C: round(tw, 1), globe_temp_C: round(tg, 1),
      heat_index_C: round(heatIndexC(Tc, rh), 1), apparent_temp_C: round(at, 1), dew_point_C: round(dewPoint(Tc, rh), 1),
      note: '环境量，交给身体组使用；岛屿侧不计算身体反应。UTCI 多项式适用于风速 0.5–17 m/s、MRT−Ta 在 −30~+70 ℃。', method: 'thermofeel 2.3 公式移植（Apache-2.0）' };
  }

  // ---------- 蒸散 / 蒸发 ----------
  function evaporation(a) {
    const Tc = num(a.air_temp_C, NaN), rh = clamp(num(a.rh_pct, NaN), 1, 100), v10 = Math.max(0, num(a.wind10_ms, 2));
    if (!Number.isFinite(Tc) || !Number.isFinite(rh)) throw new Error('evaporation 需要 air_temp_C 与 rh_pct');
    const P = num(a.pressure_hPa, 1010) / 10, r = radiation(a), u2 = Math.max(0, num(a.wind2_ms, v10 * 4.87 / Math.log(67.8 * 10 - 5.42)));
    const es = 0.6108 * Math.exp(17.27 * Tc / (Tc + 237.3)), ea = es * rh / 100, delta = 4098 * es / (Tc + 237.3) ** 2, gamma = 0.000665 * P, TK = Tc + 273.15;
    const Rs = r.ghi_Wm2 * 0.0036, Rso = Math.max(r.clear_sky_ghi_Wm2 * 0.0036, 1e-6); // MJ/m²/h
    const day = r.sun.elevation_deg > 0, ratio = day ? clamp(Rs / Rso, 0.25, 1) : 0.6;
    const Rnl = 2.043e-10 * TK ** 4 * (0.34 - 0.14 * Math.sqrt(ea)) * (1.35 * ratio - 0.35);
    const Rn = 0.77 * Rs - Rnl, Gs = day ? 0.1 * Rn : 0.5 * Rn;
    const et0 = Math.max(0, (0.408 * delta * (Rn - Gs) + gamma * 37 / TK * u2 * (es - ea)) / (delta + gamma * (1 + (day ? 0.24 : 0.96) * u2)));
    const RnW = 0.94 * Rs - Rnl, lam = 2.45, Ea = 0.26 * (1 + 0.54 * u2) * (es - ea) * 10 / 24; // Penman 1948 风函数（mm/h）
    const ew = Math.max(0, (delta * RnW / lam + gamma * Ea) / (delta + gamma));
    return { reference_et0_mm_h: round(et0, 3), open_water_mm_h: round(ew, 3), net_radiation_MJ_m2_h: round(Rn, 3), wind2_ms: round(u2, 2),
      method: 'FAO-56 Penman-Monteith 逐时（草地参考）；开放水面 Penman (1948)。岩池/集雨器可用 open_water_mm_h × 遮阴系数。' };
  }

  // ---------- 查表：岛上风、小气候 ----------
  let LK = null, loading = null;
  // 查找表约 4 MB，页面打开后空闲时再加载，不拖慢首屏；ready() 返回加载完成的 Promise。
  function ready() {
    if (G.WEATHER_LOOKUP) return Promise.resolve(true);
    if (loading) return loading;
    if (typeof document === 'undefined') return Promise.reject(new Error('非浏览器环境请先 require sim/weather-lookup.js'));
    loading = new Promise((res, rej) => {
      const me = document.querySelector('script[src*="weather-skills.js"]'), base = me ? me.src.replace(/weather-skills\.js.*$/, '') : 'sim/';
      const el = document.createElement('script'); el.src = base + 'weather-lookup.js'; el.async = true;
      el.onload = () => res(true); el.onerror = () => { loading = null; rej(new Error('天气查找表加载失败')); };
      document.head.appendChild(el);
    });
    return loading;
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const kick = () => (window.requestIdleCallback || (f => setTimeout(f, 1500)))(() => ready().catch(() => {}));
    if (document.readyState === 'complete') kick(); else window.addEventListener('load', kick, { once: true });
  }
  function lookup() {
    if (LK) return LK;
    const raw = G.WEATHER_LOOKUP; if (!raw) { ready().catch(() => {}); throw new Error('天气查找表还在加载（约 4 MB），稍后再调；可 await WeatherSkills.ready()'); }
    const b64 = s => { const bin = typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary'); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
    const f32 = s => new Float32Array(b64(s)), i16 = s => new Int16Array(b64(s));
    const cellIndex = new Map(raw.cells.ids.map((id, i) => [id, i]));
    const mc = {};
    for (const [k, v] of Object.entries(raw.micro.vars)) {
      const U = f32(v.U), Vq = i16(v.Vq), sc = v.Vscale, K = v.k, n = Vq.length / K, V = new Float32Array(Vq.length);
      for (let c = 0; c < K; c++) for (let j = 0; j < n; j++) V[c * n + j] = Vq[c * n + j] * sc[c];
      mc[k] = { U, V, K, n, mean: f32(v.colMean), unit: v.unit, label: v.label };
    }
    LK = { raw, cellIndex, windRatio: i16(raw.wind.terrain_ratio_q), windDev: i16(raw.wind.dir_dev_q), mc, ground: i16(raw.ground.q) };
    return LK;
  }
  function cellOf(a) {
    const L = lookup();
    if (a.cell_id !== undefined && L.cellIndex.has(a.cell_id)) return L.cellIndex.get(a.cell_id);
    const E = num(a.east_m, NaN), N = num(a.north_m, NaN);
    if (!Number.isFinite(E) || !Number.isFinite(N)) throw new Error('需要 cell_id，或 east_m / north_m（相对岛屿原点的米）');
    const c = L.raw.cells; let best = -1, bd = Infinity;
    for (let i = 0; i < c.ids.length; i++) { const d = (c.E[i] - E) ** 2 + (c.N[i] - N) ** 2; if (d < bd) { bd = d; best = i; } }
    return best;
  }
  function localWind(a) {
    const L = lookup(), i = cellOf(a), W = L.raw.wind, nd = W.dirs.length, nc = L.raw.cells.ids.length;
    const v10 = Math.max(0, num(a.wind10_ms, NaN)), dir = ((num(a.wind_dir_deg, NaN) % 360) + 360) % 360;
    if (!Number.isFinite(v10) || !Number.isFinite(dir)) throw new Error('local_wind 需要 wind10_ms 与 wind_dir_deg');
    const step = 360 / nd, f = dir / step, d0 = Math.floor(f) % nd, d1 = (d0 + 1) % nd, w = f - Math.floor(f);
    const tr = ((1 - w) * L.windRatio[d0 * nc + i] + w * L.windRatio[d1 * nc + i]) / 1000;
    const dev = ((1 - w) * L.windDev[d0 * nc + i] + w * L.windDev[d1 * nc + i]) / 10;
    const biome = L.raw.cells.biome[i], canopy = W.canopy_factor[biome];
    const sea2 = W.sea_ratio_2m_to_10m, u2 = v10 * sea2 * tr * canopy;
    return { cell_id: L.raw.cells.ids[i], biome, wind2_ms: round(u2, 2), wind_dir_deg: round((dir + dev + 360) % 360, 0), open_sea_wind2_ms: round(v10 * sea2, 2),
      terrain_ratio: round(tr, 3), canopy_factor: canopy,
      method: 'WindNinja 质量守恒风场（GLO-30 高程，15 m 网格）给地形加速/减速比；树冠衰减系数来自 microclimf 林下风速比。风向指风的来向。',
      label: '模型推算；GLO-30 是含树冠的地表模型，树顶被当成地形，坡顶加速可能偏大' };
  }
  // 插值小工具：返回 [[下标, 权重], ...]
  const linW = (arr, x) => { if (x <= arr[0]) return [[0, 1]]; if (x >= arr[arr.length - 1]) return [[arr.length - 1, 1]]; let k = 0; while (x > arr[k + 1]) k++; const w = (x - arr[k]) / (arr[k + 1] - arr[k]); return [[k, 1 - w], [k + 1, w]]; };
  const circW = (n, x, period) => { const f = ((x % period) + period) % period / (period / n), k0 = Math.floor(f) % n, w = f - Math.floor(f); return [[k0, 1 - w], [(k0 + 1) % n, w]]; };
  function doyW(doys, doy) { // 年内日序环形插值
    let k = doys.findIndex(d => d > doy); if (k === -1) k = doys.length;
    const k0 = (k - 1 + doys.length) % doys.length, k1 = k % doys.length; let d0 = doys[k0], d1 = doys[k1]; if (d1 <= d0) d1 += 365; let x = doy; if (x < d0) x += 365;
    const w = (x - d0) / (d1 - d0); return [[k0, 1 - w], [k1, w]];
  }
  const tauW = (axis, tau) => linW(axis.slice().reverse(), tau).map(([k, w]) => [axis.length - 1 - k, w]); // 透过率轴是递减的
  function cartesian(lists) { let out = [[[], 1]]; for (const l of lists) { const nx = []; for (const [idx, w] of out) for (const [k, wk] of l) if (w * wk > 1e-9) nx.push([idx.concat(k), w * wk]); out = nx; } return out; }
  function microclimate(a) {
    const L = lookup(), i = cellOf(a), M = L.raw.micro, ax = M.axes, Gr = L.raw.ground;
    const t = toUTC(a.time), Tc = num(a.air_temp_C, NaN), rh0 = num(a.rh_pct, NaN);
    if (!Number.isFinite(Tc)) throw new Error('microclimate 需要 air_temp_C（底板气温）');
    let tau; if (a.transmissivity !== undefined && a.transmissivity !== null) tau = clamp(+a.transmissivity, 0, 1.2);
    else if (a.ghi_Wm2 !== undefined && a.ghi_Wm2 !== null) { const r = radiation(a); tau = r.transmissivity === null ? 0.65 : r.transmissivity; }
    else { const c = clamp(num(a.cloud, 0.4), 0, 1); tau = 1 - 0.75 * c ** 3.4; }
    const v10 = num(a.wind10_ms, 3), dir = num(a.wind_dir_deg, 90), wet = clamp(num(a.soil_wet, 0.5), 0, 1);
    const doy = Math.floor((t - Date.UTC(t.getUTCFullYear(), 0, 0)) / 86400000), hUTC = t.getUTCHours() + t.getUTCMinutes() / 60 + t.getUTCSeconds() / 3600;
    // 1) 1.5 m 气温：microclimf 逐格表（主成分还原）
    const v = L.mc.dT_air_1_5m, dims = M.shape;
    let dT15 = 0, ws = 0;
    for (const [[m, s, w, d, e, h], wt] of cartesian([doyW(ax.month_doy, doy), tauW(ax.transmissivity, tau), linW(ax.wind10_ms, v10), circW(ax.wind_dir_deg.length, dir, 360), linW(ax.soil_wet, wet), circW(24, hUTC, 24)])) {
      const j = ((((m * dims[1] + s) * dims[2] + w) * dims[3] + d) * dims[4] + e) * dims[5] + h;
      let val = v.mean[j]; for (let c = 0; c < v.K; c++) val += v.U[i * v.K + c] * v.V[c * v.n + j];
      dT15 += wt * val; ws += wt;
    }
    dT15 /= ws;
    // 2) 5 cm 气温与地表温度：NicheMapR 按地表类型的表（本地平均太阳时）
    const biome = L.raw.cells.biome[i], b = Gr.biomes.indexOf(biome), gd = Gr.shape, hLocal = hUTC + LON / 15;
    let g5 = 0, gs = 0, gw = 0;
    for (const [[m, s, w, e, h], wt] of cartesian([doyW(Gr.axes.month_doy, doy), tauW(Gr.axes.transmissivity, tau), linW(Gr.axes.wind10_ms, v10), linW(Gr.axes.soil_wet, wet), circW(24, hLocal, 24)])) {
      const base = (((((b * gd[1] + m) * gd[2] + s) * gd[3] + w) * gd[4] + e) * gd[5] + h) * 2;
      g5 += wt * L.ground[base] / 100; gs += wt * L.ground[base + 1] / 100; gw += wt;
    }
    g5 /= gw; gs /= gw;
    const air = Tc + dT15;
    let rhLocal = null; // 水汽压守恒：局地变冷则相对湿度升高
    if (Number.isFinite(rh0)) rhLocal = clamp(satVap(Tc) * rh0 / satVap(air), 5, 100);
    return { cell_id: L.raw.cells.ids[i], biome, air_temp_1_5m_C: round(air, 1), rh_1_5m_pct: round(rhLocal, 0), air_temp_5cm_C: round(Tc + g5, 1), ground_surface_temp_C: round(Tc + gs, 1),
      offset_1_5m_C: round(dT15, 2), offset_5cm_C: round(g5, 2), offset_surface_C: round(gs, 2), transmissivity_used: round(tau, 2),
      method: '1.5 m：microclimf 2.0 逐格能量平衡（6 个月份 × 3 种天空 × 3 档风速（低于 3 m/s 按 3 m/s）× 8 个风向 × 干/湿土 × 24 小时，主成分压缩）；5 cm 与地表：NicheMapR 按地表类型（全晒沙 / 50% 遮阴 / 85% 遮阴）；多维线性插值；湿度按水汽压守恒换算',
      label: '模型推算；植被高度/叶面积/土壤为模拟设定（林地 12 m、灌丛 2 m、岸带裸沙），偏移在 27 ℃ 参考气温下算出' };
  }

  // ---------- 礁坪浪 ----------
  function reefWave(a) {
    const H = Math.max(0, num(a.offshore_wave_m, NaN)), eta = num(a.tide_m_MSL, NaN), z = num(a.reef_flat_m_MSL, -0.3), gamma = num(a.breaker_ratio, 0.45);
    if (!Number.isFinite(H) || !Number.isFinite(eta)) throw new Error('reef_wave 需要 offshore_wave_m 与 tide_m_MSL');
    const depth = Math.max(0, eta - z), Hr = Math.min(H, gamma * depth);
    return { reef_depth_m: round(depth, 2), reef_wave_m: round(Hr, 2), reef_dry: depth <= 0.05,
      method: '深度限制破碎：礁坪浪高 ≤ 破碎比 × 水深（破碎比默认 0.45）', label: '礁坪高程默认 −0.3 m（相对平均海平面）是模拟设定，不是实测' };
  }

  // ---------- 组合：给岛屿 agent 一步拿全 ----------
  // 输入可以是项目 IslandModel.weather(...) 的输出 w（自动换算时区与字段），也可以直接给数值。
  function fromIslandWeather(w, pos) {
    if (w.boundaryInput) return { ...w.boundaryInput };
    return { time: { fijiLocal: w.date }, air_temp_C: w.temperature, rh_pct: w.humidity, wind10_ms: w.wind !== undefined ? w.wind : 4,
      wind_dir_deg: w.windDir !== undefined ? w.windDir : 110, cloud: w.cloud, pressure_hPa: w.pressure, offshore_wave_m: w.wave,
      rain_mm_h: w.rain, east_m: pos ? pos[0] : undefined, north_m: pos ? pos[1] : undefined };
  }
  function step(a) {
    let args = a;
    if (a && a.hour !== undefined && a.seed !== undefined && G.IslandModel) {
      const w = G.IslandModel.weather(a.hour, a.seed, a.pos);
      if (w.boundaryInput && !Object.keys(a.overrides || {}).length) {
        return { input: { ...w.boundaryInput }, sun_radiation: w.radiation, tide_level: tide(w.boundaryInput),
          ...(w.localWind ? { local_wind: w.localWind, microclimate: w.microclimate } : {}),
          thermal_index: w.thermal, evaporation: w.evaporation, reef_wave: w.reef };
      }
      args = { ...fromIslandWeather(w, a.pos), ...(a.overrides || {}) };
    }
    if (args.soil_wet === undefined && args.rain_mm_h !== undefined) args.soil_wet = args.rain_mm_h > 0 ? 1 : 0.5;
    const res = { input: { ...args, time: toUTC(args.time).toISOString() } };
    const tryRun = (k, f) => { try { res[k] = f(args); } catch (e) { res[k] = { error: e.message }; } };
    tryRun('sun_radiation', radiation); tryRun('tide_level', tide);
    if (args.east_m !== undefined || args.cell_id !== undefined) { tryRun('local_wind', localWind); tryRun('microclimate', microclimate); }
    const loc = res.microclimate && !res.microclimate.error ? { ...args, air_temp_C: res.microclimate.air_temp_1_5m_C, rh_pct: res.microclimate.rh_1_5m_pct ?? args.rh_pct,
      shade: res.microclimate.biome === 'woodland' ? 0.85 : res.microclimate.biome === 'scrub' ? 0.4 : 0 } : args;
    tryRun('thermal_index', () => thermalIndex(loc)); tryRun('evaporation', evaporation);
    if (args.offshore_wave_m !== undefined && res.tide_level && !res.tide_level.error) tryRun('reef_wave', () => reefWave({ ...args, tide_m_MSL: res.tide_level.level_m_MSL }));
    return res;
  }

  // ---------- skill 注册表（可直接转成大模型 tool 定义） ----------
  const T = { type: 'string', description: '时刻，ISO 8601 带时区，例如 2027-05-01T13:00:00+12:00' };
  const POS = { cell_id: { type: 'string', description: '20 米格编号，如 C0412' }, east_m: { type: 'number', description: '相对岛屿原点向东的米' }, north_m: { type: 'number', description: '相对岛屿原点向北的米' } };
  const MET = { air_temp_C: { type: 'number', description: '底板气温 ℃' }, rh_pct: { type: 'number', description: '底板相对湿度 %' }, wind10_ms: { type: 'number', description: '10 米风速 m/s' },
    wind_dir_deg: { type: 'number', description: '风的来向，度，正北为 0' }, cloud: { type: 'number', description: '总云量 0–1（没有辐射数据时用）' }, ghi_Wm2: { type: 'number', description: '地面总辐射 W/m²（有就优先用）' } };
  const SKILLS = [
    { name: 'sun_radiation', description: '算太阳高度/方位（NOAA 算法）和地面直射、散射、总辐射。', parameters: { type: 'object', properties: { time: T, cloud: MET.cloud, ghi_Wm2: MET.ghi_Wm2 }, required: ['time'] }, run: radiation },
    { name: 'tide_level', description: '天文潮位（相对平均海平面）、涨落和接下来的高低潮时刻；Suva 站调和常数代理。', parameters: { type: 'object', properties: { time: T }, required: ['time'] }, run: tide },
    { name: 'thermal_index', description: '体感与热应激：平均辐射温度、UTCI、WBGT、湿球温度、热指数、表观温度。', parameters: { type: 'object', properties: { time: T, air_temp_C: MET.air_temp_C, rh_pct: MET.rh_pct, wind10_ms: MET.wind10_ms, cloud: MET.cloud, ghi_Wm2: MET.ghi_Wm2, shade: { type: 'number', description: '遮阴比例 0–1（树下约 0.85）' } }, required: ['time', 'air_temp_C', 'rh_pct'] }, run: thermalIndex },
    { name: 'evaporation', description: 'FAO-56 参考蒸散和开放水面蒸发（mm/h），用于岩池、集雨器、晾晒。', parameters: { type: 'object', properties: { time: T, air_temp_C: MET.air_temp_C, rh_pct: MET.rh_pct, wind10_ms: MET.wind10_ms, cloud: MET.cloud, ghi_Wm2: MET.ghi_Wm2, pressure_hPa: { type: 'number' } }, required: ['time', 'air_temp_C', 'rh_pct'] }, run: evaporation },
    { name: 'local_wind', description: '把海上 10 米风换算成岛上某个格子离地 2 米的风速风向（地形 + 树冠）。', parameters: { type: 'object', properties: { ...POS, wind10_ms: MET.wind10_ms, wind_dir_deg: MET.wind_dir_deg }, required: ['wind10_ms', 'wind_dir_deg'] }, run: localWind },
    { name: 'microclimate', description: '某个格子离地 1.5 米和 5 厘米的气温、1.5 米相对湿度（树荫、坡向、地表、风、土壤干湿的影响）。', parameters: { type: 'object', properties: { time: T, ...POS, ...MET, soil_wet: { type: 'number', description: '土壤湿度 0（久旱）–1（刚下过雨）' } }, required: ['time', 'air_temp_C'] }, run: microclimate },
    { name: 'reef_wave', description: '礁坪上的浪高和是否露出（由礁外浪高和潮位算）。', parameters: { type: 'object', properties: { offshore_wave_m: { type: 'number' }, tide_m_MSL: { type: 'number' }, reef_flat_m_MSL: { type: 'number' } }, required: ['offshore_wave_m', 'tide_m_MSL'] }, run: reefWave },
    { name: 'weather_step', description: '一步拿全：给项目时刻 hour+seed+pos（或直接给底板数值），依次调用上面全部 skill。', parameters: { type: 'object', properties: { hour: { type: 'number', description: '项目模拟小时' }, seed: { type: 'number' }, pos: { type: 'array', items: { type: 'number' }, description: '[东 m, 北 m]' } } }, run: step }
  ];
  function call(name, args) { const s = SKILLS.find(x => x.name === name); if (!s) throw new Error('没有这个 skill：' + name); return s.run(args || {}); }
  function list() { return SKILLS.map(({ run, ...s }) => s); }
  // OpenAI 兼容 tools 格式；Anthropic 格式用 input_schema
  function toTools(style = 'openai') {
    return list().map(s => style === 'anthropic' ? { name: s.name, description: s.description, input_schema: s.parameters } : { type: 'function', function: { name: s.name, description: s.description, parameters: s.parameters } });
  }
  G.WeatherSkills = { version: 'weather-skills-1.0', ready, list, call, toTools, step, fromIslandWeather, sunPosition, radiation, tide, thermalIndex, evaporation, localWind, microclimate, reefWave, _internal: { utciPoly, heatIndexC, wetBulbStull, globeTemp } };
})(typeof window !== 'undefined' ? window : globalThis);
