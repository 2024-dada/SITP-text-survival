/* 只观察实际执行。同步公式在下一帧显示完成脉冲，异步请求按 Promise 生命周期显示。 */
(function (G) {
  'use strict';
  const root = document.getElementById('weatherMonitor');
  if (!root) return;
  root.style.cssText = 'margin:14px 0;padding:12px;border:1px solid #85999c55;border-radius:12px;font-size:13px';
  root.innerHTML = '<b>岛屿天气 · 调用监视</b><div style="margin:4px 0 9px;opacity:.8">红灯待机，绿灯表示正在调用或刚算完。下方为本页累计次数，读取缓存不重复计数。</div>';
  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr));gap:6px 12px';
  root.append(grid);
  const items = new Map();
  function add(key, name, remote = false) {
    const el = document.createElement('div');
    el.style.cssText = 'padding:6px 0;border-top:1px solid #85999c33;overflow-wrap:anywhere';
    el.innerHTML = '<span aria-hidden="true" style="display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px"></span><b></b><div style="margin-left:16px;font-variant-numeric:tabular-nums"></div>';
    el.children[1].textContent = name;
    el.dataset.weather = key;
    (remote ? root : grid).append(el);
    items.set(key, { el, count: 0 });
    show(key, '待机', false);
  }
  function show(key, label, green) {
    const { el, count } = items.get(key);
    el.firstChild.style.background = green ? '#19b67b' : '#dc5555';
    el.dataset.active = String(green);
    el.lastChild.textContent = label + ' · ' + count + ' 次';
  }
  if (document.getElementById('iOn')) add('agent', '岛屿 Agent · 环境描述', true);
  const caption = document.createElement('div');
  caption.textContent = '本地天气计算 · 无需联网';
  caption.style.cssText = 'font-weight:600;margin:8px 0';
  root.insertBefore(caption, grid);
  for (const [key, name] of Object.entries({ boundary:'ERA5 边界', rain:'局地降雨', radiation:'太阳辐射', localWind:'地形风', microclimate:'微气候', evaporation:'水面蒸发', thermalIndex:'热舒适度', tide:'潮位', reefWave:'礁区波浪' })) add(key, name);
  const dirty = new Set();
  function flush() {
    for (const key of dirty) {
      const item = items.get(key);
      show(key, '刚刚使用', true);
      clearTimeout(item.timer);
      item.timer = setTimeout(() => show(key, '待机', false), 1400);
    }
    dirty.clear();
  }
  function hit(key) {
    const item = items.get(key);
    if (!item) return;
    item.count++;
    if (!dirty.size) requestAnimationFrame(flush);
    dirty.add(key);
  }
  async function request(config, run) {
    const item = items.get('agent');
    if (!item) return run();
    let host = '模型服务';
    try { host = new URL(config && config.endpoint).host; } catch {}
    item.el.children[1].textContent = '岛屿 Agent · 环境描述 · ' + host + ' / ' + ((config && config.model) || '');
    item.count++;
    show('agent', '正在使用', true);
    try {
      const result = await run();
      show('agent', '待机 · 上次完成', false);
      return result;
    } catch (err) {
      show('agent', '上次调用失败', false);
      throw err;
    }
  }
  function reset() {
    for (const [key, item] of items) {
      clearTimeout(item.timer);
      item.count = 0;
      if (key === 'agent') item.el.children[1].textContent = '岛屿 Agent · 环境描述';
      show(key, '待机', false);
    }
    dirty.clear();
  }
  G.WeatherMonitor = { hit, request, reset };
})(globalThis);
