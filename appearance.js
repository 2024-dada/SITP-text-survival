(() => {
  'use strict';

  const STORAGE_KEY = 'olorua.appearance.v1';

  const THEMES = [
    { id: 'tide', preview: 'previewTide', name: '深潮 · Tide', desc: '深海蓝与薄荷青，海洋科考基调' },
    { id: 'forest', preview: 'previewForest', name: '雾林 · Forest', desc: '雨林苍绿与苔金，自然植被基调' },
    { id: 'ember', preview: 'previewEmber', name: '暮岸 · Ember', desc: '火山岩紫与暖杏，黄昏海岸基调' },
    { id: 'reef', preview: 'previewReef', name: '珊瑚 · Reef', desc: '潟湖碧青与暖砂，清透海岛风貌' },
    { id: 'cyber', preview: 'previewCyber', name: '霓虹 · Matrix', desc: '冷蓝网格与品红流光，数字仿真风' },
    { id: 'sand', preview: 'previewSand', name: '暖砂 · Sand', desc: '奶油蜜桃与暖棕，柔和温润亲切' }
  ];

  const QUALITIES = [
    { id: 'ultra', name: '极致原画', tag: '超清矢量 · 全景光影', desc: '开启海图几何抗锯齿、精细等高线与海岸微光、多层磨砂景深与丝滑过渡。' },
    { id: 'high', name: '高清科研', tag: '推荐默认 · 清晰顺滑', desc: '高清矢量海图渲染、分层面板光影与低延迟交互，兼顾画质与多轮实验流畅度。' },
    { id: 'balanced', name: '均衡流畅', tag: '轻快节能 · 稳定帧率', desc: '关闭实时毛玻璃模糊与海面装饰叠加，适合轻薄本长时间连续推演。' },
    { id: 'saver', name: '极速省电', tag: '零负重渲染 · 瞬时响应', desc: '纯色平面无阴影、关闭背景氛围光晕与过渡动画，超长对话记录下依然满帧响应。' }
  ];

  const PRESETS = [
    { id: 'expedition', icon: '✦', name: '原画科考模式', desc: '保留当前主题 · 极致原画 · 高对比勘测海图', patch: { quality: 'ultra', mapStyle: 'survey', strength: '65', density: 'standard', contrast: 'high', motion: true } },
    { id: 'concise', icon: '▤', name: '极简实验模式', desc: '保留当前主题 · 凝练速览密度 · 收起次要说明文字', patch: { quality: 'high', density: 'concise', strength: '40', motion: true } },
    { id: 'reading', icon: '📖', name: '报告精读模式', desc: '保留当前主题 · 18px 舒适字号 · 舒朗行距与衬线体', patch: { quality: 'high', size: '18', density: 'spacious', fontStyle: 'serif', contrast: 'normal' } },
    { id: 'turbo', icon: '⚡', name: '极速满帧模式', desc: '保留当前主题 · 极速省电渲染 · 关闭背景与动效', patch: { quality: 'saver', strength: '0', mapStyle: 'clean', motion: false, contrast: 'high' } }
  ];

  const DEFAULTS = Object.freeze({
    theme: 'tide',
    mode: 'dark',
    quality: 'high',
    mapStyle: 'standard',
    density: 'standard',
    size: '16',
    fontStyle: 'sans',
    contrast: 'normal',
    strength: '55',
    motion: true
  });

  const VALID = {
    theme: THEMES.map(t => t.id),
    mode: ['dark', 'light'],
    quality: QUALITIES.map(q => q.id),
    mapStyle: ['standard', 'survey', 'clean'],
    density: ['concise', 'standard', 'spacious'],
    fontStyle: ['sans', 'serif', 'mono'],
    contrast: ['normal', 'high']
  };

  function sanitize(raw) {
    const next = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
    for (const [k, list] of Object.entries(VALID)) {
      if (!list.includes(next[k])) next[k] = DEFAULTS[k];
    }
    next.size = String(Math.min(20, Math.max(14, Number(next.size) || 16)));
    next.strength = String(Math.min(100, Math.max(0, Number(next.strength ?? 55))));
    next.motion = next.motion !== false;
    return next;
  }

  let settings = sanitize(null);
  try {
    settings = sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
  } catch (_) { /* Unavailable storage uses defaults. */ }

  const root = document.documentElement;

  function apply(animateSwap = false) {
    const mutate = () => {
      root.dataset.theme = settings.theme;
      root.dataset.mode = settings.mode;
      root.dataset.quality = settings.quality;
      root.dataset.mapStyle = settings.mapStyle;
      root.dataset.density = settings.density;
      root.dataset.fontStyle = settings.fontStyle;
      root.dataset.contrast = settings.contrast;
      root.dataset.motion = settings.motion && settings.quality !== 'saver' ? 'on' : 'off';
      root.style.setProperty('--reading-size', settings.size + 'px');
      root.style.setProperty('--atmosphere', settings.quality === 'saver' ? '0' : String(Number(settings.strength) / 100));
      root.style.colorScheme = settings.mode;
    };
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (animateSwap && settings.motion && !reduce && document.startViewTransition) {
      try { document.startViewTransition(mutate); } catch (_) { mutate(); }
    } else {
      mutate();
    }
    document.querySelectorAll('[data-sitp-concise]').forEach(btn => {
      const on = settings.density === 'concise';
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '▤ 简洁：开' : '▤ 简洁模式';
    });
  }

  apply(false);

  function summaryText() {
    const t = THEMES.find(item => item.id === settings.theme) || THEMES[0];
    const q = QUALITIES.find(item => item.id === settings.quality) || QUALITIES[1];
    const m = settings.mode === 'dark' ? '夜间' : '日间';
    const d = { concise: '凝练速览', standard: '标准密度', spacious: '舒朗精读' }[settings.density];
    return `${t.name.split(' · ')[0]}（${m}） · ${q.name} · ${d} · ${settings.size}px`;
  }

  function pillRow(field, legend, items) {
    return `<fieldset class="uiPillField">
      <legend>${legend}</legend>
      <div class="uiPillGrid" role="radiogroup" aria-label="${legend}">
        ${items.map(([val, title, sub]) => `
          <button type="button" class="uiPillBtn" data-pill-field="${field}" data-pill-value="${val}" aria-pressed="false">
            <strong>${title}</strong>${sub ? `<small>${sub}</small>` : ''}
          </button>`).join('')}
      </div>
    </fieldset>`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'appearanceDialog';
    dialog.setAttribute('aria-labelledby', 'appearanceTitle');

    dialog.innerHTML = `
      <div class="appearanceTop">
        <div class="appearanceHead">
          <div>
            <span class="appearanceKicker">OLORUA CONSOLE · VISUAL &amp; GRAPHICS</span>
            <h2 id="appearanceTitle">界面与画质设置</h2>
          </div>
          <button type="button" id="closeAppearance" aria-label="关闭外观设置">✕</button>
        </div>
        <p class="appearanceLiveBadge" data-appearance-summary></p>
        <div class="appearanceTabs" role="tablist" aria-label="界面与画质分类">
          <button type="button" role="tab" data-ui-tab="themes" aria-selected="true" class="is-active">视觉主题</button>
          <button type="button" role="tab" data-ui-tab="quality" aria-selected="false">画质与海图</button>
          <button type="button" role="tab" data-ui-tab="reading" aria-selected="false">排版与简洁度</button>
          <button type="button" role="tab" data-ui-tab="presets" aria-selected="false">快捷预设</button>
        </div>
      </div>

      <div class="appearanceBody">
        <section class="appearancePane" data-ui-pane="themes" role="tabpanel">
          <fieldset class="themeChoices">
            <legend>选择视觉主题（共 6 款，均支持日夜双模式）</legend>
            ${THEMES.map(t => `
              <button type="button" class="themeChoice" data-choice="${t.id}" aria-pressed="false">
                <span class="themePreview ${t.preview}"><i></i><i></i><i></i></span>
                <strong>${t.name}</strong>
                <small>${t.desc}</small>
              </button>`).join('')}
          </fieldset>
          <div class="appearanceOptions">
            <label>界面明暗
              <select id="appearanceMode">
                <option value="dark">夜间 · 低眩光深色</option>
                <option value="light">日间 · 清朗浅色</option>
              </select>
            </label>
            <label>背景氛围光晕 <output id="appearanceStrengthValue"></output>
              <input id="appearanceStrength" type="range" min="0" max="100" step="5">
            </label>
          </div>
        </section>

        <section class="appearancePane" data-ui-pane="quality" role="tabpanel" hidden>
          <fieldset class="qualityChoices">
            <legend>画质高度与渲染档位</legend>
            <div class="qualityGrid">
              ${QUALITIES.map(q => `
                <button type="button" class="qualityCard" data-quality-choice="${q.id}" aria-pressed="false">
                  <span class="qualityCardHead"><strong>${q.name}</strong><em>${q.tag}</em></span>
                  <small>${q.desc}</small>
                </button>`).join('')}
            </div>
          </fieldset>
          ${pillRow('mapStyle', '海图图层精细度', [
            ['standard', '标准科考图', '均衡等高线与分区'],
            ['survey', '高对比勘测图', '强化等高线与边界'],
            ['clean', '极简轨迹图', '弱化底纹突显行动点']
          ])}
          <label class="appearanceToggle appearanceMotionRow">
            <input id="appearanceMotion" type="checkbox"> 启用界面平滑过渡与主题渐变动画
          </label>
        </section>

        <section class="appearancePane" data-ui-pane="reading" role="tabpanel" hidden>
          ${pillRow('density', '工作台浏览简洁度（信息密度）', [
            ['concise', '凝练速览', '折叠说明文字，紧凑同屏'],
            ['standard', '标准工作台', '默认均衡模块间距'],
            ['spacious', '舒朗精读', '放宽报告与对话行距']
          ])}
          <div class="appearanceOptions appearanceSizeRow">
            <label>全局阅读字号 <output id="appearanceSizeValue"></output>
              <input id="appearanceSize" type="range" min="14" max="20" step="1">
            </label>
            <div class="sizeQuickBtns" role="group" aria-label="快捷字号">
              ${[['14', '紧凑 14'], ['16', '标准 16'], ['18', '舒适 18'], ['20', '大字 20']].map(([sz, lbl]) => `<button type="button" data-size-quick="${sz}">${lbl}</button>`).join('')}
            </div>
          </div>
          ${pillRow('fontStyle', '工作台字体风格', [
            ['sans', '现代科研黑体', '清晰干练，默认推荐'],
            ['serif', '人文书卷衬线', '适合长篇事件报告阅读'],
            ['mono', '等宽极客数据', '参数与数值严格对齐']
          ])}
          ${pillRow('contrast', '文字与边框对比度', [
            ['normal', '柔和护眼', '自然层次过渡'],
            ['high', '锐利高对比', '加深边框与次级文字']
          ])}
        </section>

        <section class="appearancePane" data-ui-pane="presets" role="tabpanel" hidden>
          <p class="appearancePaneLead">一键应用针对不同实验阶段调校的显示组合，均自动保留你当前选中的主题配色。</p>
          <div class="presetGrid">
            ${PRESETS.map(p => `
              <button type="button" class="presetCard" data-preset-id="${p.id}">
                <span class="presetIcon" aria-hidden="true">${p.icon}</span>
                <span><strong>${p.name}</strong><small>${p.desc}</small></span>
              </button>`).join('')}
          </div>
        </section>
      </div>

      <div class="appearanceFoot">
        <span id="appearanceSaved" role="status">设置仅保存在此浏览器，不包含 API Key。</span>
        <div class="appearanceFootActions">
          <button type="button" id="resetAppearance">恢复默认</button>
          <button type="button" id="doneAppearance" class="primaryAction">完成</button>
        </div>
      </div>`;

    document.body.append(dialog);

    const headRight = document.querySelector('.headRight');
    const conciseBtn = document.createElement('button');
    conciseBtn.type = 'button';
    conciseBtn.className = 'conciseTrigger';
    conciseBtn.dataset.sitpConcise = '1';
    conciseBtn.title = '一键切换凝练速览模式，折叠次要说明文字';
    const triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.className = 'appearanceTrigger';
    triggerBtn.textContent = '◐ 界面与画质';
    triggerBtn.setAttribute('aria-haspopup', 'dialog');
    if (headRight) {
      headRight.prepend(conciseBtn, triggerBtn);
    }

    function switchTab(tabId) {
      dialog.querySelectorAll('[data-ui-tab]').forEach(tab => {
        const on = tab.dataset.uiTab === tabId;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
      });
      dialog.querySelectorAll('[data-ui-pane]').forEach(pane => {
        pane.hidden = pane.dataset.uiPane !== tabId;
      });
    }

    function sync() {
      dialog.querySelectorAll('[data-choice]').forEach(card => {
        card.setAttribute('aria-pressed', String(card.dataset.choice === settings.theme));
      });
      dialog.querySelectorAll('[data-quality-choice]').forEach(card => {
        card.setAttribute('aria-pressed', String(card.dataset.qualityChoice === settings.quality));
      });
      dialog.querySelectorAll('[data-pill-field]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(settings[btn.dataset.pillField] === btn.dataset.pillValue));
      });
      dialog.querySelectorAll('[data-size-quick]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(settings.size === btn.dataset.sizeQuick));
      });
      dialog.querySelector('#appearanceMode').value = settings.mode;
      dialog.querySelector('#appearanceSize').value = settings.size;
      dialog.querySelector('#appearanceStrength').value = settings.strength;
      dialog.querySelector('#appearanceMotion').checked = settings.motion;
      dialog.querySelector('#appearanceSizeValue').textContent = settings.size + ' px';
      dialog.querySelector('#appearanceStrengthValue').textContent = settings.strength + '%';
      dialog.querySelector('[data-appearance-summary]').textContent = summaryText();
      apply(false);
    }

    function saveAndUpdate(animateSwap = false, customMsg = '') {
      apply(animateSwap);
      sync();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
        dialog.querySelector('#appearanceSaved').textContent = customMsg || '已保存 · 刷新后自动恢复';
      } catch (_) {
        dialog.querySelector('#appearanceSaved').textContent = '当前浏览器无法保存；设置在本页仍有效。';
      }
      document.dispatchEvent(new CustomEvent('olorua:appearance-change', { detail: { ...settings } }));
    }

    triggerBtn.addEventListener('click', () => { sync(); dialog.showModal(); });
    conciseBtn.addEventListener('click', () => {
      settings.density = settings.density === 'concise' ? 'standard' : 'concise';
      saveAndUpdate(false);
    });

    dialog.querySelector('#closeAppearance').addEventListener('click', () => dialog.close());
    dialog.querySelector('#doneAppearance').addEventListener('click', () => dialog.close());

    dialog.addEventListener('click', event => {
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
          dialog.close();
        }
        return;
      }
      const tab = event.target.closest('[data-ui-tab]');
      if (tab) { switchTab(tab.dataset.uiTab); return; }

      const choice = event.target.closest('[data-choice]');
      if (choice) {
        const changed = settings.theme !== choice.dataset.choice;
        settings.theme = choice.dataset.choice;
        saveAndUpdate(changed);
        return;
      }
      const qCard = event.target.closest('[data-quality-choice]');
      if (qCard) {
        settings.quality = qCard.dataset.qualityChoice;
        saveAndUpdate(false);
        return;
      }
      const pill = event.target.closest('[data-pill-field]');
      if (pill) {
        settings[pill.dataset.pillField] = pill.dataset.pillValue;
        saveAndUpdate(false);
        return;
      }
      const sizeBtn = event.target.closest('[data-size-quick]');
      if (sizeBtn) {
        settings.size = sizeBtn.dataset.sizeQuick;
        saveAndUpdate(false);
        return;
      }
      const presetBtn = event.target.closest('[data-preset-id]');
      if (presetBtn) {
        const preset = PRESETS.find(item => item.id === presetBtn.dataset.presetId);
        if (preset) {
          settings = sanitize({ ...settings, ...preset.patch });
          saveAndUpdate(true, `已应用「${preset.name}」并保存`);
        }
      }
    });

    [['appearanceMode', 'mode'], ['appearanceSize', 'size'], ['appearanceStrength', 'strength']].forEach(([id, field]) => {
      dialog.querySelector('#' + id).addEventListener('input', event => {
        settings[field] = event.target.value;
        saveAndUpdate(field === 'mode');
      });
    });

    dialog.querySelector('#appearanceMotion').addEventListener('change', event => {
      settings.motion = event.target.checked;
      saveAndUpdate(false);
    });

    dialog.querySelector('#resetAppearance').addEventListener('click', () => {
      settings = { ...DEFAULTS };
      saveAndUpdate(true, '已恢复全部默认外观与画质设置');
    });

    sync();
  });

  globalThis.OloruaAppearance = Object.freeze({
    get: () => ({ ...settings }),
    themes: THEMES,
    qualities: QUALITIES
  });
})();
