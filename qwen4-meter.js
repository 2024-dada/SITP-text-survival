/* 临时模块（2026-12-23）：仅在 survival story 页选中 Qwen4-35B-A3B 时记录等效 API 计价（人民币）。
   定价依据：阿里云百炼 Model Studio 官方参考基准价（2026-12 查询）
     - 输入：$0.06 / 百万 tokens（按 1 USD ≈ 6.705 CNY 换算 ≈ ¥0.4023 / 百万）
     - 输出：$0.36 / 百万 tokens（按 1 USD ≈ 6.705 CNY 换算 ≈ ¥2.4138 / 百万）
   注意：仅作等效费用感受参考，并非同济 AGI 实际扣费；本地存档永不自动清除，仅支持手动清零。
   下线方法：删掉本文件，以及 story.html 中的 <script defer src="qwen4-meter.js..."></script> 一行即可。 */
(function (G) {
  'use strict';
  if (typeof document === 'undefined') return;
  const LS = 'olorua.qwen4-meter.v1';
  const FX_CNY = 6.705;
  const PRICE_IN = 0.06 / 1e6;    // USD per prompt token
  const PRICE_OUT = 0.36 / 1e6;   // USD per completion token
  const MATCH = /qwen4[-_ ]?35b[-_ ]?a3b/i;

  const blank = () => ({ since: '', calls: 0, prompt: 0, completion: 0, cost: 0 });
  let state = blank();
  try {
    const raw = JSON.parse(localStorage.getItem(LS) || 'null');
    if (raw && typeof raw === 'object') {
      state = Object.assign(blank(), {
        since: String(raw.since || ''),
        calls: Number(raw.calls) || 0,
        prompt: Number(raw.prompt) || 0,
        completion: Number(raw.completion) || 0,
        cost: Number(raw.cost) || 0
      });
    }
  } catch { }

  const save = () => { try { localStorage.setItem(LS, JSON.stringify(state)); } catch { } };
  const MODEL_IDS = ['modelName', 'iModel', 'monModel', 'resModel'];
  const activeModel = () => {
    const el = document.getElementById('modelName');
    return el ? String(el.value || '').trim() : '';
  };
  const anyQwen4Selected = () => MODEL_IDS.some(id => {
    const el = document.getElementById(id);
    return el && MATCH.test(String(el.value || '').trim());
  });
  const isQwen4 = name => MATCH.test(String(name || activeModel()));
  const fmtCny = usd => {
    const v = (usd || 0) * FX_CNY;
    return '¥' + (v < 0.01 && v > 0 ? v.toFixed(5) : v.toFixed(4));
  };
  const fmtTok = n => Math.round(n || 0).toLocaleString();

  let wrap = null, btn = null, pop = null, body = null;

  function render() {
    if (!wrap) return;
    const show = anyQwen4Selected() || state.calls > 0;
    wrap.hidden = !show;
    if (!show) return;
    const totalTok = state.prompt + state.completion;
    btn.textContent = `Qwen4 ${fmtCny(state.cost)} · ${fmtTok(totalTok)} tok`;
    body.textContent = '';
    const lines = [
      `计价模型：Qwen4-35B-A3B（临时模块）`,
      `起始时间：${state.since || '尚未开始计费'}`,
      `调用次数：${state.calls} 次`,
      `输入：${fmtTok(state.prompt)} tokens`,
      `输出：${fmtTok(state.completion)} tokens`,
      `合计：${fmtTok(totalTok)} tokens`,
      `等效总价：${fmtCny(state.cost)}（人民币）`,
      `参考单价：输入约 ¥0.40 / 输出约 ¥2.41 每百万 tokens（阿里云百炼 $0.06/$0.36 按 1 USD ≈ ${FX_CNY} CNY 换算，仅供参考，非同济实际扣费）`
    ];
    for (const t of lines) {
      const div = document.createElement('div');
      div.textContent = t;
      body.appendChild(div);
    }
  }

  function record(u, opts) {
    if (!u || (opts && opts.local) || u.local) return;
    const modelName = (opts && opts.model) || u.model || activeModel();
    if (!isQwen4(modelName)) return;
    const p = Math.max(0, Number(u.prompt_tokens) || 0);
    const c = Math.max(0, Number(u.completion_tokens) || 0);
    const n = Number.isFinite(Number(u.calls)) ? Number(u.calls) : 1;
    if (!state.since) {
      const now = new Date();
      state.since = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0') + ' ' +
        String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    }
    state.calls += n;
    state.prompt += p;
    state.completion += c;
    state.cost += p * PRICE_IN + c * PRICE_OUT;
    save();
    render();
  }

  function hookCostMeter() {
    if (!G.CostMeter || typeof G.CostMeter.addUsage !== 'function' || G.CostMeter._qwen4Hooked) return;
    const orig = G.CostMeter.addUsage;
    G.CostMeter.addUsage = function (u, opts) {
      try { record(u, opts); } catch { }
      return orig.call(this, u, opts);
    };
    G.CostMeter._qwen4Hooked = true;
  }

  function build() {
    const header = document.querySelector('header');
    if (!header || document.getElementById('qwenMeter')) return;
    const st = document.createElement('style');
    st.textContent = `
#qwenMeter{position:relative;display:inline-flex;align-items:center;font-variant-numeric:tabular-nums}
#qwenMeter[hidden]{display:none}
#qwenMeterBtn{font-size:.82rem;padding:4px 9px;border:1px solid var(--line);border-radius:var(--radius);background:var(--sunk);color:var(--ink);cursor:pointer;white-space:nowrap}
#qwenMeterBtn:hover{border-color:var(--acc);color:var(--acc)}
#qwenMeterPop{position:absolute;right:0;top:calc(100% + 6px);width:min(320px,calc(100vw - 24px));z-index:970;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius);padding:12px;font-size:.82rem;line-height:1.65;box-shadow:0 6px 22px #00000024}
:root[data-theme="cyber"] #qwenMeterPop{background:rgba(4,12,28,.94);backdrop-filter:blur(10px);border-color:var(--acc)}
@media(max-width:520px){#qwenMeterPop{position:fixed;left:12px;right:12px;top:56px;width:auto}}
#qwenMeterPop[hidden]{display:none}
#qwenMeterPop .qmFoot{margin-top:8px;padding-top:8px;border-top:1px solid var(--line);display:flex;justify-content:flex-end}
#qwenMeterPop .qmFoot button{font-size:.8rem;padding:3px 10px}
`;
    document.head.appendChild(st);

    wrap = document.createElement('div');
    wrap.id = 'qwenMeter';
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'qwenMeterBtn';
    btn.title = '查看 Qwen4-35B-A3B 等效计价明细（不会自动清除）';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-controls', 'qwenMeterPop');
    btn.setAttribute('aria-expanded', 'false');

    pop = document.createElement('div');
    pop.id = 'qwenMeterPop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Qwen4-35B-A3B 等效计价明细');
    pop.hidden = true;
    body = document.createElement('div');
    const foot = document.createElement('div');
    foot.className = 'qmFoot';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '手动清零';
    reset.onclick = () => {
      if (!confirm('确认清零 Qwen4-35B-A3B 的累计等效计价与 token 统计？')) return;
      state = blank();
      save();
      render();
    };
    foot.appendChild(reset);
    pop.append(body, foot);
    wrap.append(btn, pop);

    const uiWrap = header.querySelector('.uiWrap');
    if (uiWrap) header.insertBefore(wrap, uiWrap);
    else header.appendChild(wrap);

    btn.addEventListener('click', e => {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
      btn.setAttribute('aria-expanded', String(!pop.hidden));
    });
    pop.addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', () => {
      if (!pop.hidden) { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !pop.hidden) { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
    });

    const bindModels = () => {
      for (const id of MODEL_IDS) {
        const el = document.getElementById(id);
        if (!el || el.dataset.qwen4Bound) continue;
        el.dataset.qwen4Bound = '1';
        el.addEventListener('input', render);
        el.addEventListener('change', render);
        el.addEventListener('blur', render);
      }
      render();
    };
    bindModels();
    setTimeout(bindModels, 250);
    document.addEventListener('providerselected', render);
    hookCostMeter();
    render();
  }

  hookCostMeter();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();

  G.Qwen4Meter = { record, snapshot: () => ({ ...state }), isQwen4 };
})(globalThis);
