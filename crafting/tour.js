/* Olorua Crafting 4 步查重补缺教程（只读范例，不读取或写入用户存档，不调用模型）。 */
(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const tour = get('tour'), screen = get('tour-screen');
  if (!tour || !screen) return;

  function makeStep(no, title, desc, rows) {
    const card = document.createElement('section');
    card.className = 'craft-card dedup-card';
    const h = document.createElement('h3');
    h.textContent = `${no}　${title}`;
    const p = document.createElement('p');
    p.textContent = desc;
    card.append(h, p);
    for (const [label, value] of rows) {
      const line = document.createElement('div');
      line.className = 'tour-line';
      const k = document.createElement('span'), v = document.createElement('strong');
      k.textContent = label;
      v.className = 'illustrated';
      v.textContent = value;
      line.append(k, v);
      card.append(line);
    }
    return card;
  }

  const demo = document.createElement('div');
  demo.className = 'dedup-tour-demo';
  demo.append(
    makeStep('①', '查重：主站和候选库里有没有？', '用大白话输入想补的物品，先做本地查重（不花钱）；拿不准再点“请审查员帮我查”。', [
      ['输入描述', '竹筒水壶（能随身装水）'],
      ['本地结果', '主站已有椰壳碗、叶杯；若确定需要新的“竹筒水壶”，再进入第 ② 步'],
      ['原则', '已经有的或效果完全相同的，不重复造']
    ]),
    makeStep('②', '创造：按主站格式填，效果只能从菜单选', '编号自动接在现有最大号后面，避免撞号；效果菜单里没有的效果进“缺口清单”，不要硬凑。', [
      ['物品名称 / 种类', '竹筒水壶 · container（容器） · 单位：个'],
      ['容量与估算质量', '0.5 L · 约 0.35 kg（模拟设定）'],
      ['配方 in / out / tools', 'in: bamboo:1, fiber:0.2 ｜ out: 竹筒水壶:1 ｜ tools: 石刀'],
      ['耗时 / 成功率', '0.6 h · MET 2.5 · 成功率 0.8（模拟设定）']
    ]),
    makeStep('③', '检查：三项都要看，但不拦导出', '格式与账目错误尽量清零；常理范围偏离会提醒，供审查员和研究者判断。', [
      ['① 账和格式', '字段齐全、编号不撞号、质量守恒（通过）'],
      ['② 常理范围', '容量、耗时、成功率都在合理参考区间内'],
      ['③ 引擎试玩', '导出 JSON 后可运行 node tools/crafting-trial.cjs 对照检查']
    ]),
    makeStep('④', '导出：生成主站可直接审阅的候选包', '导出只是候选，不会自动改主站；由研究者审核并入主站并升级规则版本号。', [
      ['生成导出包', '含候选 JSON 与 effects.js 代码行草稿'],
      ['审查员建议', '随时可点右上角“和审查员自由聊”，先连接模型即可使用'],
      ['提醒', '所有示范数值均为模拟设定，非本岛实测']
    ])
  );

  function showExample() {
    if (!screen.contains(demo)) screen.replaceChildren(demo);
    if (!tour.open) tour.showModal();
    if (get('welcome')) get('welcome').hidden = true;
    if (get('lesson')) get('lesson').hidden = false;
    tour.classList.add('reading');
    tour.setAttribute('aria-labelledby', 'lesson-title');
    if (get('lesson-title')) get('lesson-title').focus({ preventScroll: true });
    tour.scrollTop = 0;
  }

  function welcome() {
    tour.classList.remove('reading');
    tour.setAttribute('aria-labelledby', 'welcome-title');
    if (get('lesson')) get('lesson').hidden = true;
    if (get('welcome')) get('welcome').hidden = false;
    if (tour.open && get('begin-tour')) get('begin-tour').focus();
  }

  if (get('learn')) get('learn').onclick = showExample;
  if (get('begin-tour')) get('begin-tour').onclick = showExample;
  if (get('tour-back')) get('tour-back').onclick = welcome;
  if (get('skip-tour')) get('skip-tour').onclick = () => { tour.close(); welcome(); };
  if (get('finish-tour')) get('finish-tour').onclick = () => { tour.close(); welcome(); };
  tour.oncancel = event => {
    if (tour.classList.contains('reading')) { event.preventDefault(); welcome(); }
  };
  tour.showModal();
})();
