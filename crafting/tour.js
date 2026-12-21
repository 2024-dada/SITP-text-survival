/* 在工作台恢复存档前取结构，范例不读取用户填写的值，也不挂载真实操作。 */
(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const tour = get('tour'), screen = get('tour-screen');
  const recipe = LabCore.BUILTIN_PRODUCTS.mat;
  const view = document.createElement('div');
  const field = id => view.querySelector('[data-field="' + id + '"]');
  for (const selector of ['.step-ribbon','#step-1','#island-3d-lab','#crafting','#setup']) {
    view.append(document.querySelector(selector).cloneNode(true));
  }
  view.querySelector('#verification').remove();
  for (const el of view.querySelectorAll('details:not(.craft-reference):not(.supply), datalist')) el.remove();
  for (const el of view.querySelectorAll('*')) {
    const key = el.id;
    if (key) el.dataset.field = key;
    for (const attr of ['id','for','list','name','tabindex','aria-labelledby','aria-live','data-layer']) el.removeAttribute(attr);
    if (el.matches('input,select,textarea')) {
      const span = document.createElement('span');
      span.className = 'tour-value';
      span.dataset.field = key;
      el.replaceWith(span);
    } else if (el.matches('button')) {
      el.disabled = true;
      el.type = 'button';
    }
  }
  for (const link of view.querySelectorAll('.step-ribbon a')) {
    const target = field(link.hash.slice(1));
    link.onclick = event => { event.preventDefault(); target.scrollIntoView({block:'start'}); };
  }
  function fill(key, text) {
    const el = field(key);
    el.textContent = text;
    el.classList.add('illustrated');
  }
  function row(parent, label, value) {
    const line = document.createElement('div');
    line.className = 'tour-line';
    const name = document.createElement('span'), answer = document.createElement('strong');
    name.textContent = label;
    answer.className = 'illustrated';
    answer.textContent = value;
    line.append(name,answer);
    parent.append(line);
  }
  function trimAfter(el) {
    while (el.nextElementSibling) el.nextElementSibling.remove();
  }
  trimAfter(field('models'));
  for (const role of ['survivor','judge']) {
    fill(role+'-api-key','••••••••　示意');
    fill(role+'-base-url','https://api.example.org/v1');
    fill(role+'-model',role === 'judge' ? 'reviewer-demo' : 'survivor-demo');
    fill(role+'-connection-status','示例配置 · 未发起连接');
  }
  fill('judge-onboarding-status','讨论目标：只核对编织垫的用料和制造结果。');
  fill('craft-status','编织垫 · 已完成配方、制造记录与双方意见的填写示范');
  fill('craft-picker','本局 · 编织垫 · 已定稿');
  fill('craft-id','mat');
  fill('craft-name',recipe.name);
  for (const [key, grams] of Object.entries(recipe.inputs)) {
    row(field('craft-rows'),LabCore.materials[key].name,grams + ' 克');
  }
  fill('stock-note','已选植物纤维和树皮');
  fill('craft-amount',recipe.amount);
  fill('craft-waste',recipe.waste);
  fill('craft-time',recipe.time);
  fill('craft-total','原料 1800 克 = 成品 1500 克 + 废料 300 克');
  fill('craft-effect','铺放随身物品，让物品与地面隔开。');
  fill('craft-needs','无需工具或设施');
  fill('craft-check-output','用量相符。制造成功不能证明防潮。');
  const demo = document.createElement('section');
  demo.className = 'craft-card';
  const heading = document.createElement('h3');
  heading.textContent = '3A　功能验证 · 地面防潮（教学假设）';
  demo.append(heading);
  const example = LabVerification.moisture();
  row(demo,'湿地接触 2 小时 · 0.25 平方米','预测增水量，非岛上实测');
  for (const group of LabVerification.evaluate(example)) {
    row(demo,group.name,[...new Set(group.result)].join('～')+' 克');
  }
  row(demo,'两种搭法的范围有重叠','不能确定哪一种更好');
  field('step-3').after(demo);

  const setup = field('setup');
  trimAfter(field('research-direction'));
  field('controls').before(setup);
  fill('research-question','能否用植物纤维和树皮制作一张编织垫？');
  fill('research-direction','收集植物纤维 1000 克和树皮 800 克，制作一张编织垫 mat。');
  row(setup,'世界种子','1 · 默认资源量');
  const supply = field('stock-fields').closest('details');
  supply.querySelector('summary').textContent = '全岛初始材料 · 默认分布（18 种）';
  const stock = field('stock-fields');
  supply.replaceChildren(supply.querySelector('summary'),stock);
  const locations = Object.values(LabCore.create({seed:1}).locations);
  for (const key of Object.keys(locations[0].resources)) {
    row(stock,LabCore.materials[key].name,locations.reduce((sum,loc)=>sum+loc.resources[key],0)+' 克');
  }
  fill('run-status','第 3 步 · 制造完成（本地规则记录，非真实模型运行）');
  const log = field('log-output');
  log.replaceChildren();
  row(log,'01　采集植物纤维','＋1000 克');
  row(log,'02　采集树皮','＋800 克');
  row(log,'03　制造编织垫','耗时 35 分钟');
  fill('action-current','背包新增编织垫 1500 克，产生废料 300 克。');
  fill('ai-trail-log','营地采集纤维 → 营地采集树皮 → 营地制造编织垫');
  fill('craft-review-output','示范意见 · 用料和质量账相符，同意本版配方。实际防潮效果仍待验证。');
  fill('craft-researcher-ok','☑');
  fill('craft-reviewer-ok','☑');
  fill('craft-list','编织垫 · mat · 1500 克 · 双方确认（示意）');
  fill('craft-graph','植物纤维 + 树皮 → 编织垫');
  trimAfter(field('craft-candidate').parentElement);
  row(field('records'),'物品评估包','编织垫 · 配方、制造记录、双方意见');
  row(field('records'),'接入主世界','待组内评估');

  const canvas = field('island-3d-canvas');
  canvas.setAttribute('aria-label','范例中的岛屿选点和纤维分布');
  canvas.parentElement.querySelectorAll('.canvas-help,.button-row').forEach(el=>el.remove());
  field('guide-step-1').parentElement.remove();
  let map;
  function showExample() {
    if (!tour.open) tour.showModal();
    get('welcome').hidden = true;
    get('lesson').hidden = false;
    tour.classList.add('reading');
    tour.setAttribute('aria-labelledby','lesson-title');
    if (!field('basic-stock').children.length) {
      for (const btn of get('basic-stock').children) {
        const sample = document.createElement('button');
        sample.disabled = true;
        sample.textContent = btn.textContent;
        if (Object.hasOwn(recipe.inputs,btn.dataset.material)) sample.className = 'illustrated';
        field('basic-stock').append(sample);
      }
    }
    screen.append(view);
    if (!map && window.OloruaIsland3D && window.ISLAND_DATA) {
      map = OloruaIsland3D.mount({canvas});
      const site = map.getSelected().fiber?.site;
      if (site && Number.isFinite(site.east_m) && Number.isFinite(site.north_m)) map.selectPoint(site.east_m,site.north_m);
      map.setLayer('fiber');
      const pt = map.getSelected();
      fill('island-3d-info',pt.zoneName+' · '+pt.biome+' · 东 '+pt.x+' m，北 '+pt.z+' m');
      fill('island-3d-materials',map.checkRecipeMaterials(recipe.inputs).map(r=>r.text).join('\n'));
    } else if (!map) {
      canvas.hidden = true;
      fill('island-3d-info','底图不可用，无法核对点位。');
      fill('island-3d-materials','所需材料：植物纤维、树皮');
    }
    get('lesson-title').focus({preventScroll:true});
    tour.scrollTop = 0;
  }
  function welcome() {
    view.remove();
    tour.classList.remove('reading');
    tour.setAttribute('aria-labelledby','welcome-title');
    get('lesson').hidden = true;
    get('welcome').hidden = false;
    if (tour.open) get('begin-tour').focus();
  }
  get('learn').onclick = get('begin-tour').onclick = showExample;
  get('tour-back').onclick = welcome;
  get('skip-tour').onclick = get('finish-tour').onclick = () => { tour.close(); welcome(); };
  tour.oncancel = event => {
    if (tour.classList.contains('reading')) { event.preventDefault(); welcome(); }
  };
  tour.showModal();
})();
