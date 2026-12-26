/* 启动前勾选确认弹窗（preflight.js）：
   不管在哪个实验页面（生存日记 / 单局观察 / 批量跑局），点“开始 / 新建”之前都会弹窗列出
   全部关键勾选框与模式选项的当前状态，研究者可在弹窗里直接改好，点“我已确认，开始运行”后才真正启动。
   通过捕获阶段拦截点击，零侵入现有运行逻辑。 */
(function (G) {
  'use strict';
  if (typeof document === 'undefined') return;

  const VER = () => (G.SimRules && G.SimRules.version) || 'sim-rules-2.12.0';
  const PRESETS = [
    {
      btn: 'stStart',
      title: '启动前确认 · 生存日记',
      items: [
        { id: 'creativeMode', label: '创造模式（+free-v1+create-v1）', note: '自由行动、组合材料试做新物品/设施、提出合理缺失的自然物资；取消则退回固定动作清单；开始即锁定' },
        { id: 'stAutoLoop', label: '全自动连跑', note: '每条命自动带记忆续跑并自动下载行为包，不设上限，直到手动暂停/清空' },
        { id: 'iOn', label: '启用岛屿 AI 描述', note: '定期由岛屿 AI 用文字描述天气与环境变化' },
        { id: 'thinking', label: '先思考再行动', note: '保留模型思考过程（更慢、更费 token）' },
        { id: 'stVary', label: '每条命换种子', note: '多条命时每条换不同日期与资源分布' },
        { id: 'stReview', label: '每条命反思后先暂停审阅', note: '不勾选则反思原文自动加入下一轮记忆' },
        { id: 'stLogMode', label: '日志模式', note: '开始后不可切换' }
      ]
    },
    {
      btn: 'newWorld',
      title: '启动前确认 · 单局观察 / 多人实验',
      items: [
        { id: 'improvise', label: '允许清单外行动', note: () => `开启后允许自由行动并由裁判结算（${VER()}+referee-v3）` },
        { id: 'thinking', label: '先思考再行动', note: '保留模型思考过程' },
        { id: 'useLessons', label: 'AI 带上自己上一局的反思', note: '按名字读取本机已存反思经验' },
        { id: 'guardStuck', label: 'AI 原地打转时由规则接管一步', note: '研究 AI 本身行为时建议关闭' }
      ]
    },
    {
      btn: 'brStart',
      title: '启动前确认 · 批量跑局',
      items: [
        { id: 'improvise', label: '允许清单外行动', note: () => `开启后按 ${VER()}+referee-v3 标记规则版本` },
        { id: 'thinking', label: '先思考再行动', note: '保留模型思考过程（会增加耗时与花费）' },
        { id: 'brRandom', label: '参数随机化', note: '每个种子在合理范围内抽一组参数' },
        { id: 'brHints', label: '感知里写入参数估计', note: '让角色看到“每小时大约失水”等估计值' },
        { id: 'brSkipFailed', label: '导出时去掉失败或不合法动作', note: '仅影响后续训练 JSONL 导出' }
      ]
    }
  ];

  const CSS = `
#preflightDialog{box-sizing:border-box;width:min(520px,94vw);max-height:88dvh;overflow:auto;margin:auto;padding:20px 22px;border:1px solid var(--line,#47645e);border-radius:var(--radius,10px);background:var(--card,#141d22);color:var(--ink,#eef4f2);box-shadow:0 16px 40px rgba(0,0,0,.4);font-size:.92rem;line-height:1.55}
:root[data-theme="cyber"] #preflightDialog{background:rgba(4,12,28,.94);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#preflightDialog::backdrop{background:rgba(0,0,0,.55)}
#preflightDialog h3{margin:0 0 6px;font-size:1.08rem}
#preflightDialog .pf-sub{margin:0 0 12px;font-size:.84rem;color:var(--mute,#9ab)}
#preflightDialog .pf-list{display:flex;flex-direction:column;gap:8px;margin-bottom:14px}
#preflightDialog .pf-row{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border:1px solid var(--line,#354844);border-radius:var(--radius,3px);background:var(--sunk,rgba(255,255,255,.03))}
#preflightDialog .pf-row.on{border-color:var(--acc,#2d9d78)}
#preflightDialog .pf-row input[type=checkbox]{margin-top:3px;transform:scale(1.1)}
#preflightDialog .pf-body{flex:1;min-width:0}
#preflightDialog .pf-note{display:block;font-size:.78rem;color:var(--mute,#9ab);margin-top:2px}
#preflightDialog .pf-badge{font-size:.74rem;padding:1px 6px;border-radius:var(--radius,3px);background:rgba(128,128,128,.2);color:var(--mute,#9ab);white-space:nowrap}
#preflightDialog .pf-row.on .pf-badge{background:var(--green-soft,rgba(45,157,120,.2));color:var(--green,#5bd1a2);font-weight:600}
#preflightDialog .pf-radios{display:flex;gap:12px;flex-wrap:wrap;margin-top:6px;align-items:center}
#preflightDialog .pf-radios label{display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-size:.86rem}
#preflightDialog .pf-radios button{font-size:.78rem;padding:2px 8px}
#preflightDialog .pf-actions{display:flex;justify-content:flex-end;gap:10px}`;

  let dlg = null, bypass = false;

  function ensureDialog() {
    if (dlg) return dlg;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    dlg = document.createElement('dialog');
    dlg.id = 'preflightDialog';
    dlg.setAttribute('aria-labelledby', 'pf-title');
    dlg.innerHTML = `<h3 id="pf-title">启动前确认</h3><p class="pf-sub">核对以下选项后开始，可直接在此修改。</p><div class="pf-list"></div><div class="pf-actions"><button type="button" id="pf-cancel">取消</button><button type="button" id="pf-go" class="primary">确认并开始</button></div>`;
    document.body.appendChild(dlg);
    return dlg;
  }

  function openFor(preset, targetBtn) {
    const isBare = typeof G.location !== 'undefined' && new URLSearchParams(G.location.search || '').get('mode') === 'bare' && preset.btn === 'stStart';
    const d = ensureDialog();
    d.querySelector('#pf-title').textContent = isBare ? '启动前确认 · 全裸实战（0 策略提示）' : preset.title;
    const list = d.querySelector('.pf-list');
    list.textContent = '';
    const controls = [];

    for (const item of preset.items) {
      const real = document.getElementById(item.id);
      if (!real) continue;
      const row = document.createElement(real.tagName === 'SELECT' ? 'div' : 'label');
      row.className = 'pf-row';
      const body = document.createElement('div');
      body.className = 'pf-body';
      const title = document.createElement('b');
      title.textContent = (isBare && item.id === 'creativeMode') ? '自由创造与探索提示（全裸模式已锁定关闭）' : item.label;
      const note = document.createElement('span');
      note.className = 'pf-note';
      note.textContent = (isBare && item.id === 'creativeMode')
        ? '入口 5 强制撤掉创造与策略引导提示（标 +bare-v1），仅保留物理细象与死后反思。'
        : (typeof item.note === 'function' ? item.note() : (item.note || ''));
      body.append(title, note);

      if (real.tagName === 'SELECT') {
        const sel = real.cloneNode(true);
        sel.removeAttribute('id');
        sel.removeAttribute('name');
        sel.removeAttribute('form');
        sel.removeAttribute('onchange');
        sel.value = real.value;
        sel.disabled = real.disabled;
        const badge = document.createElement('span');
        badge.className = 'pf-badge';
        const sync = () => { row.classList.add('on'); badge.textContent = sel.options[sel.selectedIndex]?.textContent || sel.value; };
        sel.addEventListener('change', sync);
        sync();
        row.append(body, sel, badge);
        controls.push({ real, proxy: sel, type: 'select' });
      } else {
        const ck = document.createElement('input');
        ck.type = 'checkbox';
        ck.checked = !!real.checked;
        ck.disabled = real.disabled;
        const badge = document.createElement('span');
        badge.className = 'pf-badge';
        const sync = () => { row.classList.toggle('on', ck.checked); badge.textContent = ck.checked ? '已开启' : '未开启'; };
        ck.addEventListener('change', sync);
        sync();
        row.append(ck, body, badge);
        controls.push({ real, proxy: ck, type: 'checkbox' });
      }
      list.appendChild(row);
    }

    if (!controls.length) { bypass = true; try { targetBtn.click(); } finally { bypass = false; } return; }
    // 生存日记启动前增加“行为包保存位置”单选（本地自定义文件夹 / 浏览器默认下载）
    let dirChoice = null;
    if (preset.btn === 'stStart' && G.BehaviorPack && typeof G.BehaviorPack.getDirState === 'function') {
      const bp = G.BehaviorPack;
      const row = document.createElement('div');
      row.className = 'pf-row on';
      row.id = 'pf-save-row';
      const body = document.createElement('div');
      body.className = 'pf-body';
      const title = document.createElement('b');
      title.textContent = '行为包保存位置';
      const note = document.createElement('span');
      note.className = 'pf-note';
      note.textContent = '二选一：直接写入你指定的本地文件夹，或走浏览器默认下载目录。';
      const radios = document.createElement('div');
      radios.className = 'pf-radios';
      const mkRadio = (val, text) => {
        const lab = document.createElement('label');
        const r = document.createElement('input');
        r.type = 'radio'; r.name = 'pf-save-mode'; r.value = val;
        lab.append(r, text);
        return { lab, r };
      };
      const rDl = mkRadio('download', '浏览器默认下载');
      const rDir = mkRadio('dir', '保存到本地文件夹');
      const pickBtn = document.createElement('button');
      pickBtn.type = 'button'; pickBtn.textContent = '选择文件夹';
      const authBtn = document.createElement('button');
      authBtn.type = 'button'; authBtn.textContent = '重新授权'; authBtn.hidden = true;
      radios.append(rDl.lab, rDir.lab, pickBtn, authBtn);
      body.append(title, note, radios);
      const badge = document.createElement('span');
      badge.className = 'pf-badge';
      row.append(body, badge);
      list.appendChild(row);

      let dirSt = { supported: false, hasDir: false, name: '', perm: 'none' };
      const paint = () => {
        const wantDir = rDir.r.checked;
        if (!dirSt.supported) {
          rDir.r.disabled = true; rDl.r.checked = true; pickBtn.hidden = true; authBtn.hidden = true;
          badge.textContent = '默认下载';
          note.textContent = '当前浏览器不支持直接写入文件夹，自动使用浏览器默认下载目录（推荐电脑版 Edge / Chrome）。';
          return;
        }
        pickBtn.hidden = false;
        pickBtn.textContent = dirSt.hasDir ? '更换文件夹' : '选择文件夹';
        authBtn.hidden = !(wantDir && dirSt.hasDir && dirSt.perm !== 'granted');
        if (!wantDir) {
          badge.textContent = '浏览器下载';
          note.textContent = '每条命结束或手动导出时，走浏览器默认下载目录。';
        } else if (!dirSt.hasDir) {
          badge.textContent = '未选文件夹';
          note.textContent = '请点“选择文件夹”选定保存位置（未选择时将自动回退浏览器下载）。';
        } else if (dirSt.perm === 'granted') {
          badge.textContent = dirSt.name;
          note.textContent = `已授权直接写入本地文件夹「${dirSt.name}」，不弹下载栏。`;
        } else {
          badge.textContent = '需重新授权';
          note.textContent = `已记住「${dirSt.name}」，刷新后请点“重新授权”（否则自动回退浏览器下载）。`;
        }
      };
      const chooseFolder = async (revertIfEmpty) => {
        try {
          dirSt = await bp.pickDir();
          rDir.r.checked = !!dirSt.hasDir;
          if (!dirSt.hasDir && revertIfEmpty) rDl.r.checked = true;
          paint();
        } catch (e) {
          if (e && e.name === 'AbortError') {
            if (!dirSt.hasDir && revertIfEmpty) rDl.r.checked = true;
            paint();
            return;
          }
          note.textContent = '选择文件夹失败：' + String(e && e.message || e).slice(0, 50);
          if (!dirSt.hasDir && revertIfEmpty) rDl.r.checked = true;
        }
      };
      rDl.r.addEventListener('change', paint);
      rDir.r.addEventListener('change', () => {
        if (rDir.r.checked && dirSt.supported && !dirSt.hasDir) chooseFolder(true);
        else paint();
      });
      pickBtn.addEventListener('click', () => chooseFolder(false));
      authBtn.addEventListener('click', async () => {
        try { dirSt = await bp.authorizeDir(); paint(); } catch { }
      });
      rDl.r.checked = true; paint();
      bp.getDirState().then(st => { dirSt = st; if (st.hasDir) rDir.r.checked = true; paint(); });
      dirChoice = {
        apply: async () => {
          if (rDl.r.checked && dirSt.hasDir && typeof bp.clearDir === 'function') await bp.clearDir();
        }
      };
    }
    const autoCtrl = controls.find(c => c.real.id === 'stAutoLoop');
    const revCtrl = controls.find(c => c.real.id === 'stReview');
    if (autoCtrl && revCtrl) {
      const syncAuto = () => {
        if (autoCtrl.proxy.checked) {
          revCtrl.proxy.disabled = true;
          revCtrl.proxy.checked = false;
          revCtrl.proxy.dispatchEvent(new Event('change'));
        } else {
          revCtrl.proxy.disabled = revCtrl.real.disabled;
        }
      };
      autoCtrl.proxy.addEventListener('change', syncAuto);
      syncAuto();
    }
    const allLocked = controls.every(c => c.real.disabled);
    const sub = d.querySelector('.pf-sub');
    if (sub) sub.textContent = allLocked
      ? '当前故事尚未结束，所有设置已锁定；点“确认并开始”后将弹出重开确认。'
      : '请先确认以下勾选状态（可直接在这里修改），确认后才开始运行。';

    d.onclose = () => { try { targetBtn.focus(); } catch { } };
    const goBtn = d.querySelector('#pf-go');
    goBtn.disabled = false;
    // 生存日记启动前强制核对规则栏（无论 0 条还是多条，必须勾选确认才能点“确认并开始”）
    if (preset.btn === 'stStart' && document.getElementById('rulesBox')) {
      const ruleList = (G.StoryRules && typeof G.StoryRules.list === 'function') ? G.StoryRules.list() : [];
      const row = document.createElement('label');
      row.className = 'pf-row';
      row.id = 'pf-rules-row';
      row.style.borderColor = 'var(--acc,#2d9d78)';
      const ack = document.createElement('input');
      ack.type = 'checkbox';
      ack.id = 'pf-rules-ack';
      const body = document.createElement('div');
      body.className = 'pf-body';
      const title = document.createElement('b');
      title.textContent = `规则栏确认（当前 ${ruleList.length} 条 · 必勾）`;
      const note = document.createElement('span');
      note.className = 'pf-note';
      note.textContent = ruleList.length
        ? '开局前将把以下规则按顺序读给求生者：'
        : '当前未设置任何规则（0 条）。如确认本次不带规则开局，请勾选确认。';
      body.append(title, note);
      if (ruleList.length) {
        const preview = document.createElement('div');
        preview.className = 'pf-note';
        preview.style.cssText = 'margin-top:4px;white-space:pre-line;max-height:110px;overflow:auto;padding:5px 7px;border-radius:4px;background:rgba(0,0,0,.16)';
        const shown = ruleList.slice(0, 5).map((t, i) => `${i + 1}. ${t.replace(/\s+/g, ' ').slice(0, 60)}${t.length > 60 ? '…' : ''}`);
        if (ruleList.length > 5) shown.push(`……其余 ${ruleList.length - 5} 条`);
        preview.textContent = shown.join('\n');
        body.append(preview);
      }
      const editWrap = document.createElement('div');
      editWrap.style.marginTop = '5px';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.textContent = '去编辑规则栏';
      editBtn.style.cssText = 'font-size:.78rem;padding:2px 8px';
      editBtn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        d.close();
        const rb = document.getElementById('rulesBox');
        if (rb) { rb.open = true; rb.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      });
      editWrap.append(editBtn);
      body.append(editWrap);
      const badge = document.createElement('span');
      badge.className = 'pf-badge';
      const syncAck = () => {
        row.classList.toggle('on', ack.checked);
        badge.textContent = ack.checked ? `已核对 (${ruleList.length} 条)` : `待确认 (${ruleList.length} 条)`;
        goBtn.disabled = !ack.checked;
      };
      ack.addEventListener('change', syncAck);
      syncAck();
      row.append(ack, body, badge);
      list.appendChild(row);
    }
    d.querySelector('#pf-cancel').onclick = () => d.close();
    goBtn.onclick = async () => {
      if (goBtn.disabled) return;
      goBtn.disabled = true;
      try {
        if (dirChoice) { try { await dirChoice.apply(); } catch { } }
        for (const c of controls) {
          if (c.real.disabled) continue;
          if (c.type === 'checkbox' && c.real.checked !== c.proxy.checked) {
            c.real.checked = c.proxy.checked;
            c.real.dispatchEvent(new Event('change', { bubbles: true }));
          } else if (c.type === 'select' && c.real.value !== c.proxy.value) {
            c.real.value = c.proxy.value;
            c.real.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        d.close();
        bypass = true;
        try { targetBtn.click(); } finally { bypass = false; }
      } finally {
        goBtn.disabled = false;
      }
    };
    if (!d.open) d.showModal();
  }

  function wire() {
    for (const preset of PRESETS) {
      const btn = document.getElementById(preset.btn);
      if (!btn || btn.dataset.preflightWired) continue;
      btn.dataset.preflightWired = '1';
      btn.addEventListener('click', e => {
        if (bypass || btn.disabled) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        openFor(preset, btn);
      }, true);
    }
  }

  G.OloruaPreflight = { PRESETS, wire };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})(globalThis);
