// ERA5 区域边界，时刻采用真实 UTC。字段与 tools/build-weather-data.py 对应。
// 此处只分配时间，不把海面格点当作岛上人物所处的局地环境。
(function (G) {
  'use strict';
  const N = 43824, stride = 21, hourMs = 3600000, epoch = Date.UTC(2021, 0, 1);
  const data = G.WeatherData;
  if (!data || data.packed.length !== N * stride / 3 * 4) throw Error('五年天气边界文件缺失或长度异常');
  // 21 字节恰好 28 个 base64 字符，无填充。Node vm 也不依赖 atob。
  const bytes = new Uint8Array(N * stride), alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  for (let i = 0, j = 0; i < data.packed.length; i += 4) {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const b = lookup[data.packed.charCodeAt(i + k)];
      if (!(b >= 0)) throw Error('天气数据编码异常');
      v = (v << 6) | b;
    }
    bytes[j++] = v >> 16;
    bytes[j++] = v >> 8;
    bytes[j++] = v;
  }
  const read = i => bytes[i] | (bytes[i + 1] << 8);
  const utc = i => new Date(epoch + i * hourMs).toISOString();

  // 21:00 UTC 对应次日当地 09:00。留够 365 天以及区间结束行。
  const starts = 1 + Math.floor((N - 1 - 365 * 24 - 21) / 24);
  function startIndex(seed) {
    if (!Number.isSafeInteger(seed)) throw Error('天气种子须为整数');
    let x = seed >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return 21 + 24 * (((x ^ (x >>> 16)) >>> 0) % starts);
  }

  // 小时平均辐射按晴空辐射权重拆分。极低太阳高度时晴空值可能全部舍入到 0。
  const powers = new Array(N);
  function solar(i, mean, slot) {
    if (!mean) return 0;
    if (!powers[i]) {
      const sun = f => G.WeatherSkills.call('sun_radiation', { time: utc(i + f), cloud: 0 });
      const weights = [0, 1, 2, 3].map(k => {
        const r = sun((k + 0.5) / 4);
        return r.sun.elevation_deg > 0 ? r.clear_sky_ghi_Wm2 : 0;
      });
      if (!weights.some(Boolean)) {
        for (let m = 0; m < 60; m++) {
          const alt = sun((m + 0.5) / 60).sun.elevation_deg;
          if (alt > 0) weights[Math.floor(m / 15)] += Math.sin(alt * Math.PI / 180);
        }
      }
      const sum = weights.reduce((a, b) => a + b, 0);
      if (!(sum > 0)) throw Error('辐射与日照不符，请核对 ' + utc(i));
      powers[i] = weights.map(w => 4 * mean * w / sum);
    }
    return powers[i][slot];
  }

  function sample(hour, seed) {
    if (!Number.isFinite(hour)) throw Error('天气时刻须为有限小时数');
    const start = startIndex(seed), h = Math.floor(hour), i = start + h;
    if (i < 0 || i >= N - 1) throw RangeError('超出五年天气资料范围，无法取得完整小时');
    const p = i * stride, q = p + stride;
    // 温湿风取小时初值。雨和辐射是前一小时累计/均值，读下一行。
    return {
      time: utc(start + hour), startIndex: start, index: i,
      air_temp_C: read(p) / 10, rh_pct: bytes[p + 2], pressure_hPa: read(p + 3) / 10,
      wind10_ms: read(p + 7) / 100, wind_dir_deg: read(p + 9), gust10_ms: read(p + 11) / 100,
      cloud: bytes[p + 15] / 100, offshore_wave_m: read(p + 16) / 100,
      rain_mm_h: read(q + 5) / 100, regional_rain_mm_h: read(q + 18) / 2500,
      regional_wet_count: bytes[q + 20],
      ghi_Wm2: solar(i, read(q + 13), Math.floor((hour - h) * 4))
    };
  }
  G.WeatherBoundary = Object.freeze({ startIndex, sample, source: data.source, hours: N });
})(globalThis);
