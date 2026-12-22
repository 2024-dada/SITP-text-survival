/* 外观设置（v6.4）：主题、字号、密度、特效。四页共用。
   只改外观，不碰任何实验数据；设置存在本机浏览器（localStorage，读写失败时照常显示默认外观）。
   本文件在 <head> 里同步执行（不加 defer），先把设置写到 <html> 上，避免页面先闪一下默认配色。 */
(function () {
  'use strict';
  var KEY = 'olorua.ui.v1';
  var RELEASE = '20261222f';   // 与各页 HTML 里的 ?v= 保持一致，发版时一起改
  var THEMES = [
    { id: 'auto', name: '跟随系统', note: '白天浅色，晚上深色', sw: ['#eef4fa', '#050b18', '#38bdf8'] },
    { id: 'light', name: '晨岛', note: '浅海蓝', sw: ['#eef4fa', '#ffffff', '#0b5fc7'] },
    { id: 'dark', name: '夜海', note: '深海蓝', sw: ['#050b18', '#0b1628', '#38bdf8'] },
    { id: 'cyber', name: '赛博朋克', note: '原创：夜海上的全息岛（动态）', sw: ['#07040f', '#ff2bd6', '#00f0ff'] },
    { id: 'terminal', name: '绿屏终端', note: '老式荧光终端', sw: ['#030803', '#0b170b', '#39ff14'] }
  ];
  var DEF = { theme: 'auto', size: 'm', density: 'cozy', fx: 'on' };
  var root = document.documentElement;

  function load() {
    try { var s = JSON.parse(localStorage.getItem(KEY) || '{}'); return Object.assign({}, DEF, s); } catch (e) { return Object.assign({}, DEF); }
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* 隐私模式等：只是不记住 */ } }

  function ensureFont(theme) {
    if (theme !== 'cyber' || document.getElementById('cyberFont')) return;
    var l = document.createElement('link');
    l.id = 'cyberFont'; l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700;900&family=Share+Tech+Mono&display=swap';
    (document.head || root).appendChild(l);
  }
  function apply(s) {
    if (s.theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', s.theme);
    root.setAttribute('data-size', s.size);
    root.setAttribute('data-density', s.density);
    root.setAttribute('data-fx', s.fx);
    ensureFont(s.theme);
    try { window.dispatchEvent(new CustomEvent('olorua-theme', { detail: s })); } catch (e) { /* 老浏览器 */ }
  }

  var state = load();
  apply(state);
  /* 跟随系统时，系统深浅色一变就通知页面（地图要重画） */
  try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (state.theme === 'auto') apply(state); }); } catch (e) { /* 老浏览器 */ }

  function seg(name, key, opts) {
    return '<div class="uiRow"><span class="uiLabel">' + name + '</span><div class="uiSeg" role="radiogroup" aria-label="' + name + '">' +
      opts.map(function (o) { return '<button type="button" role="radio" data-k="' + key + '" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div></div>';
  }
  function build() {
    var header = document.querySelector('header'); if (!header || document.getElementById('uiBtn')) return;
    var activeLink = header.querySelector('nav [aria-current="page"]');
    if (activeLink) {
      var nav = activeLink.parentElement;
      if (nav.scrollWidth > nav.clientWidth) nav.scrollLeft = activeLink.offsetLeft - nav.offsetLeft - 48;
    }
    var wrap = document.createElement('div'); wrap.className = 'uiWrap';
    wrap.innerHTML = '<button type="button" id="uiBtn" class="uiBtn" aria-haspopup="dialog" aria-expanded="false" title="外观设置">◐ 外观</button>' +
      '<div id="uiPanel" class="uiPanel" role="dialog" aria-label="外观设置" hidden>' +
      '<div class="uiTitle">外观设置 <small>只存在本机浏览器</small></div>' +
      '<div class="uiThemes" role="radiogroup" aria-label="外观主题">' + THEMES.map(function (t) {
        return '<button type="button" role="radio" class="uiTheme" data-k="theme" data-v="' + t.id + '" title="' + t.note + '"><span class="uiSw">' +
          t.sw.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') + '</span><b>' + t.name + '</b><small>' + t.note + '</small></button>';
      }).join('') + '</div>' +
      seg('字号', 'size', [['s', '小'], ['m', '标准'], ['l', '大']]) +
      seg('间距', 'density', [['cozy', '舒适'], ['compact', '紧凑']]) +
      seg('特效', 'fx', [['on', '开'], ['off', '关']]) +
      '<div class="uiFoot"><button type="button" id="uiReset">恢复默认</button></div></div>';
    header.appendChild(wrap);
    var btn = wrap.querySelector('#uiBtn'), panel = wrap.querySelector('#uiPanel');
    function mark() {
      wrap.querySelectorAll('[data-k]').forEach(function (b) {
        var on = state[b.getAttribute('data-k')] === b.getAttribute('data-v');
        b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    function open(v) { panel.hidden = !v; btn.setAttribute('aria-expanded', v ? 'true' : 'false'); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); open(panel.hidden); });
    panel.addEventListener('click', function (e) {
      e.stopPropagation();
      var b = e.target.closest('[data-k]');
      if (b) { state[b.getAttribute('data-k')] = b.getAttribute('data-v'); save(state); apply(state); mark(); }
      if (e.target.id === 'uiReset') { state = Object.assign({}, DEF); save(state); apply(state); mark(); }
    });
    document.addEventListener('click', function () { open(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { open(false); btn.focus(); } });
    mark();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.OloruaUI = { THEMES: THEMES, RELEASE: RELEASE, get: function () { return Object.assign({}, state); } };
})();
/* v7.3：赛博朋克主题的动态背景（cyber-bg.js）。每页都加载，脚本自己判断只在赛博朋克主题下才画。 */
(function () { try { var me = document.currentScript, s = document.createElement('script'); s.defer = true; s.src = new URL('cyber-bg.js', me ? me.src : location.href).href + '?v=' + ((window.OloruaUI && window.OloruaUI.RELEASE) || '20261220'); document.head.appendChild(s); } catch (e) { } })();
