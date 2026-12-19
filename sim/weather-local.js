/* ERA5 提供区域边界。步内天气由各子系统共同计算，缓存不依赖访问先后顺序。 */
(function (G) {
  'use strict';
  const H = 3600000, frames = new Map(), cells = new Map();
  // 研究者工具和结算共用的结果只读，避免界面改动缓存后污染再现结果。
  function readonly(result) {
    for (const v of Object.values(result)) {
      if (v && typeof v === 'object' && !Object.isFrozen(v)) readonly(v);
    }
    return Object.freeze(result);
  }
  const seasons = ['湿季盛期', '湿季盛期', '湿转干过渡', '湿转干过渡', '湿转干过渡', '干季阶段', '干季阶段', '干季阶段', '干转湿过渡', '干转湿过渡', '干转湿过渡', '湿季盛期'];

  // 按 15 分钟步中点取边界。额外记住最近一次，避免两百多个资源点反复查表。
  let latest;
  function frame(hour, seed) {
    const i = Math.floor(hour * 4 + 1e-9);
    if (latest && latest.i === i && latest.seed === seed) return latest;
    const key = seed + '/' + i;
    let f = frames.get(key);
    if (!f) {
      const mid = (i + 0.5) / 4, a = G.WeatherBoundary.sample(mid, seed);
      G.WeatherMonitor?.hit('boundary');
      const dir = a.wind_dir_deg * Math.PI / 180;
      f = { i, seed, mid, a, sin: Math.sin(dir), cos: Math.cos(dir), sites: new Map() };
      if (frames.size >= 192) frames.delete(frames.keys().next().value);
      frames.set(key, f);
    }
    latest = f;
    return f;
  }

  // 模拟假设：降水越局地，雨峰在上风侧越早、下风侧越晚。沿风距离除以风速
  // 转成小时，最多偏半小时。四个步中点的线性偏差和为零，各位置小时总雨量守恒。
  function rain(f, pos) {
    G.WeatherMonitor?.hit('rain');
    const a = f.a;
    if (!pos || !a.rain_mm_h || !a.wind10_ms) return a.rain_mm_h;
    const lag = -(pos[0] * f.sin + pos[1] * f.cos) / (a.wind10_ms * 3600);
    const weight = 1 - a.regional_wet_count / 25;
    const phase = ((f.i % 4 + 4) % 4 - 1.5) / 1.5;
    return a.rain_mm_h * (1 + phase * weight * Math.max(-0.5, Math.min(0.5, lag)));
  }

  function sky(f) {
    const S = G.WeatherSkills, a = f.a;
    const radiation = S.radiation(a), solar = radiation.sun;
    G.WeatherMonitor?.hit('radiation');
    const tide = S.tide({ time: a.time, currentOnly: true });
    G.WeatherMonitor?.hit('tide');
    const reef = S.reefWave({ offshore_wave_m: a.offshore_wave_m, tide_m_MSL: tide.level_m_MSL });
    G.WeatherMonitor?.hit('reefWave');
    const local = new Date(Date.parse(a.time) + 12 * H);
    return {
      time_utc: a.time, season: seasons[local.getUTCMonth()], yearFactor: 1,
      weatherBase: { id: 'ERA5-2021-2025', label: 'ERA5 五年 · ' + local.getUTCFullYear(), startIndex: a.startIndex },
      sun: { alt: solar.elevation_deg, az: solar.azimuth_deg }, daylight: solar.daylight,
      radiation, ghi_Wm2: a.ghi_Wm2, cloud: a.cloud, wind: a.wind10_ms, windDir: a.wind_dir_deg,
      gust: a.gust10_ms, pressure: a.pressure_hPa, wave: a.offshore_wave_m,
      tide: tide.level_m_MSL, tideTrend: tide.trend, reef
    };
  }

  // 与 local_wind、microclimate 一样按最近格心定位。原始坐标仍用于雨峰平移。
  function cell(pos) {
    // 12-20：位置按 0.5 米取整做缓存键，走动时不再每次线性扫 836 格（格心结果是 836 格里的最近点，取整不影响选定）
    const key = Math.round(pos[0] * 2) + '/' + Math.round(pos[1] * 2);
    if (cells.has(key)) return cells.get(key);
    const c = G.WEATHER_LOOKUP.cells;
    let best = Infinity, id;
    for (let i = 0; i < c.ids.length; i++) {
      const d = (pos[0] - c.E[i]) ** 2 + (pos[1] - c.N[i]) ** 2;
      if (d < best) { best = d; id = c.ids[i]; }
    }
    if (!id) throw Error('无法确定天气格点');
    if (cells.size >= 4096) cells.clear();
    cells.set(key, id);
    return id;
  }

  function site(f, id) {
    const S = G.WeatherSkills, a = f.a;
    const args = { ...a, cell_id: id, soil_wet: a.rain_mm_h > 0 ? 1 : 0.5 };
    const localWind = id ? S.localWind(args) : null;
    if (id) G.WeatherMonitor?.hit('localWind');
    const microclimate = id ? S.microclimate(args) : null;
    if (id) G.WeatherMonitor?.hit('microclimate');
    const temperature = microclimate ? microclimate.air_temp_1_5m_C : a.air_temp_C;
    const humidity = microclimate ? microclimate.rh_1_5m_pct : a.rh_pct;
    const shade = !id ? 0 : localWind.biome === 'woodland' ? 0.85 : localWind.biome === 'scrub' ? 0.4 : 0;
    const env = { ...args, air_temp_C: temperature, rh_pct: humidity, shade };
    const evaporation = S.evaporation({ ...env, wind2_ms: localWind?.wind2_ms, ghi_Wm2: a.ghi_Wm2 * (1 - shade) });
    G.WeatherMonitor?.hit('evaporation');
    const thermal = S.thermalIndex(env);
    G.WeatherMonitor?.hit('thermalIndex');
    return { localWind, microclimate, temperature, humidity, humidityDry: humidity, shade,
      wind2_ms: localWind?.wind2_ms ?? evaporation.wind2_ms, thermal, evaporation,
      open_water_mm_h: evaporation.open_water_mm_h };
  }

  function at(hour, seed, pos) {
    const f = frame(hour, seed);
    if (!f.sky) f.sky = readonly(sky(f));
    const id = pos ? cell(pos) : undefined;
    if (!f.sites.has(id)) f.sites.set(id, readonly(site(f, id)));
    const amount = rain(f, pos);
    const label = amount > 5 ? '局地较强降雨' : amount > 0 ? '局地降雨' : f.sky.cloud > 0.5 ? '多云' : '晴间多云';
    // date 仅供界面显示，遵守原有“用 UTC 字段存斐济当地时间”的约定。
    const date = new Date(Date.parse(f.a.time) + Math.round((12 + hour - f.mid) * H));
    const boundaryInput = { ...f.a, rain_mm_h: amount, soil_wet: amount > 0 ? 1 : 0.5 };
    if (pos) { boundaryInput.east_m = pos[0]; boundaryInput.north_m = pos[1]; }
    return { ...f.sky, ...f.sites.get(id), date, boundaryInput, rain: amount, label };
  }
  G.WeatherLocal = { at, rainAt: (hour, seed, pos) => rain(frame(hour, seed), pos) };
})(globalThis);
