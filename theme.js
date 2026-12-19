/* 显示设置（v6.4 起叫“外观设置”；v8.2 起改名“显示设置”，加快速预设和分组）：主题、字号、间距、特效。各页共用。
   只改外观，不碰任何实验数据；设置存在本机浏览器（localStorage，读写失败时照常显示默认外观）。
   本文件在 <head> 里同步执行（不加 defer），先把设置写到 <html> 上，避免页面先闪一下默认配色。 */
(function () {
  'use strict';
  var KEY = 'olorua.ui.v1';
  var RELEASE = '20261220';   // 与各页 HTML 里的 ?v= 保持一致，发版时一起改
  var THEMES = [
    { id: 'auto', name: '跟随系统', note: '白天浅色，晚上深色', sw: ['#eef4fa', '#050b18', '#38bdf8'] },
    { id: 'light', name: '晨岛', note: '浅海蓝', sw: ['#eef4fa', '#ffffff', '#0b5fc7'] },
    { id: 'dark', name: '夜海', note: '深海蓝', sw: ['#050b18', '#0b1628', '#38bdf8'] },
    { id: 'cyber', name: '赛博朋克', note: '原创：夜海上的全息岛（动态）', sw: ['#07040f', '#ff2bd6', '#00f0ff'] },
    { id: 'terminal', name: '绿屏终端', note: '老式荧光终端', sw: ['#030803', '#0b170b', '#39ff14'] }
  ];
  var DEF = { theme: 'auto', size: 'm', density: 'cozy', fx: 'on' };
  /* 快速预设：一键把四项外观设成常用组合，第一次用的人不用逐项挑。 */
  var PRESETS = [
    { id: 'auto', name: '推荐 · 跟随系统', note: '自动深浅 · 标准字号 · 舒适', v: { theme: 'auto', size: 'm', density: 'cozy', fx: 'on' } },
    { id: 'light', name: '浅色省眼', note: '晨岛 · 标准字号 · 关特效', v: { theme: 'light', size: 'm', density: 'cozy', fx: 'off' } },
    { id: 'dark', name: '深色研究', note: '夜海 · 标准字号 · 关特效', v: { theme: 'dark', size: 'm', density: 'cozy', fx: 'off' } },
    { id: 'compact', name: '一屏多看', note: '跟随系统 · 小字号 · 紧凑', v: { theme: 'auto', size: 's', density: 'compact', fx: 'off' } }
  ];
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

  var esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); };
  function seg(name, key, opts) {
    return '<div class="uiRow"><span class="uiLabel">' + name + '</span><div class="uiSeg" role="radiogroup" aria-label="' + name + '">' +
      opts.map(function (o) { return '<button type="button" role="radio" data-k="' + key + '" data-v="' + o[0] + '"' + (o[2] ? ' title="' + esc(o[2]) + '"' : '') + '>' + o[1] + '</button>'; }).join('') + '</div></div>';
  }
  function build() {
    var header = document.querySelector('header'); if (!header || document.getElementById('uiBtn')) return;
    var activeLink = header.querySelector('nav [aria-current="page"]');
    if (activeLink) {
      var nav = activeLink.parentElement;
      if (nav.scrollWidth > nav.clientWidth) nav.scrollLeft = activeLink.offsetLeft - nav.offsetLeft - 48;
    }
    var wrap = document.createElement('div'); wrap.className = 'uiWrap';
    wrap.innerHTML = '<button type="button" id="uiBtn" class="uiBtn" aria-haspopup="dialog" aria-controls="uiPanel" aria-expanded="false" title="显示设置：主题、字号、间距、特效">◐ 显示</button>' +
      '<div id="uiPanel" class="uiPanel" role="dialog" aria-label="显示设置" hidden>' +
      '<div class="uiTitle">显示设置 <small>只改外观，不影响实验数据 · 自动记住在本机</small></div>' +
      '<div class="uiSec">快速预设（一键选好常用组合）</div>' +
      '<div class="uiPresets" role="group" aria-label="快速预设">' + PRESETS.map(function (p) {
        return '<button type="button" class="uiPreset" data-preset="' + p.id + '" aria-pressed="false"><b>' + p.name + '</b><small>' + p.note + '</small></button>';
      }).join('') + '</div>' +
      '<div class="uiSec">主题</div>' +
      '<div class="uiThemes" role="radiogroup" aria-label="外观主题">' + THEMES.map(function (t) {
        return '<button type="button" role="radio" class="uiTheme" data-k="theme" data-v="' + t.id + '" title="' + t.note + '"><span class="uiSw">' +
          t.sw.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') + '</span><b>' + t.name + '</b><small>' + t.note + '</small></button>';
      }).join('') + '</div>' +
      '<div class="uiSec">阅读与排版</div>' +
      seg('字号', 'size', [['s', '小', '一屏显示更多内容'], ['m', '标准', '推荐'], ['l', '大', '更易读']]) +
      seg('间距', 'density', [['cozy', '舒适', '留白多一点，推荐'], ['compact', '紧凑', '一屏显示更多内容']]) +
      '<div class="uiSec">动效</div>' +
      seg('特效', 'fx', [['on', '开', '赛博朋克扫描线、终端闪烁等装饰'], ['off', '关', '卡顿时关掉']]) +
      '<p class="uiNote">“特效”只控制扫描线、闪烁等装饰动画；系统打开“减少动效”时会自动停用。任何主题下都能点页面右下角的「查看 3D 岛图」旋转查看整座岛。</p>' +
      '<div class="uiFoot"><button type="button" id="uiReset">恢复默认显示</button></div></div>';
    header.appendChild(wrap);
    var btn = wrap.querySelector('#uiBtn'), panel = wrap.querySelector('#uiPanel');
    function mark() {
      wrap.querySelectorAll('[data-k]').forEach(function (b) {
        var on = state[b.getAttribute('data-k')] === b.getAttribute('data-v');
        b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      wrap.querySelectorAll('[data-preset]').forEach(function (b) {
        var p = PRESETS.filter(function (x) { return x.id === b.getAttribute('data-preset'); })[0];
        var on = !!p && ['theme', 'size', 'density', 'fx'].every(function (k) { return state[k] === p.v[k]; });
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function open(v) { panel.hidden = !v; btn.setAttribute('aria-expanded', v ? 'true' : 'false'); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); open(panel.hidden); });
    panel.addEventListener('click', function (e) {
      e.stopPropagation();
      var preset = e.target.closest('[data-preset]');
      if (preset) {
        var p = PRESETS.filter(function (x) { return x.id === preset.getAttribute('data-preset'); })[0];
        if (p) { state = Object.assign({}, state, p.v); save(state); apply(state); mark(); }
        return;
      }
      var b = e.target.closest('[data-k]');
      if (b) { state[b.getAttribute('data-k')] = b.getAttribute('data-v'); save(state); apply(state); mark(); }
      if (e.target.id === 'uiReset') { state = Object.assign({}, DEF); save(state); apply(state); mark(); }
    });
    document.addEventListener('click', function () { open(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { open(false); btn.focus(); } });
    mark();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.OloruaUI = { THEMES: THEMES, PRESETS: PRESETS, RELEASE: RELEASE, get: function () { return Object.assign({}, state); } };
})();
/* v7.3：赛博朋克主题的动态背景（cyber-bg.js）。每页都加载，脚本自己判断只在赛博朋克主题下才画。 */
(function () { try { var me = document.currentScript, s = document.createElement('script'); s.defer = true; s.src = new URL('cyber-bg.js', me ? me.src : location.href).href + '?v=' + ((window.OloruaUI && window.OloruaUI.RELEASE) || '20261220'); document.head.appendChild(s); } catch (e) { } })();
