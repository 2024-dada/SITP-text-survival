/* v8.0.1：浏览器标签页在后台时跑局不停。
   组长 2026-12-16 反馈：批量跑局时把浏览器放到后台，跑局会自己停下，切回页面才继续。原因有两个：
   1) 各个跑局循环每步用 setTimeout(0) 让一下界面。后台标签页里 Chrome / Edge 会把 setTimeout 节流：
      先压到每秒最多一次，后台超过 5 分钟后连续的定时器被压到每分钟一次，看起来就像停了。
   2) Edge 的“睡眠标签页”、Chrome 的省内存模式会把后台页面整个冻结，直到切回来。
   做法：
   - tick()：用 MessageChannel 让出一次（不受后台定时器节流），代替 setTimeout(0)；
   - 跑局期间持有一把 Web Lock（navigator.locks）。Chromium 不会冻结持有 Web Lock 的页面；
     最后一次 tick() 之后 60 秒没有新的 tick 就自动释放，跑完或暂停后页面照常可以被浏览器休眠。
   只影响“让出界面”的方式，不改任何结算，跑局结果一字不变。 */
(function (G) {
  'use strict';
  let ch = null, queue = [];
  function yieldNow() {
    if (typeof MessageChannel === 'undefined') return new Promise(r => setTimeout(r, 0));
    if (!ch) { ch = new MessageChannel(); ch.port1.onmessage = () => { const q = queue; queue = []; q.forEach(f => f()); }; }
    return new Promise(r => { queue.push(r); ch.port2.postMessage(0); });
  }
  let release = null, lastTick = 0, timer = null, activeCount = 0;
  function ensureLock() {
    lastTick = Date.now();
    if (release || !(G.navigator && G.navigator.locks && G.navigator.locks.request)) return;
    let r0 = null; release = () => { if (r0) r0(); else r0 = 'done'; };   // 先占位，避免锁还没拿到时重复申请
    G.navigator.locks.request('olorua-run-' + Math.random().toString(36).slice(2), () => new Promise(r => { if (r0 === 'done') r(); else r0 = r; })).catch(() => {
      release = null;
      if (timer) { clearInterval(timer); timer = null; }
    });
    // 用页面可见时的普通定时器检查“没有活跃 AI 请求且 60 秒没 tick 就放锁”
    timer = setInterval(() => { if (activeCount === 0 && Date.now() - lastTick > 60000) stop(); }, 15000);
  }
  function hold() { ensureLock(); }
  function stop(force = false) {
    if (!force && activeCount > 0) return;
    if (release) { release(); release = null; }
    if (timer) { clearInterval(timer); timer = null; }
  }
  // 引用计数锁：单次 AI 请求 / 流式输出 / 自动重试期间持续持有 Web Lock，避免超过 60 秒被后台释放导致标签页休眠
  function begin() {
    activeCount++;
    ensureLock();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      activeCount = Math.max(0, activeCount - 1);
      lastTick = Date.now();
    };
  }
  async function withLock(fn) {
    const end = begin();
    try { return await fn(); } finally { end(); }
  }
  async function tick() { hold(); await yieldNow(); }
  G.KeepAlive = { tick, yieldNow, stop, begin, withLock, get holding() { return !!release; }, get activeCount() { return activeCount; } };
})(globalThis);
