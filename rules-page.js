/* 规则说明页（rules.html）：只读。所有数字直接读 SimRules / 身体模型 / 岛屿数据，不另抄一份。 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const table = (head, rows) => `<table class="rules"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  function init() {
    const R = window.SimRules, X = window.SimExplain, C = window.BodyV1Core, D = (window.IslandModel || {}).D || window.ISLAND_DATA || {};
    const A = R.ACTION, B = R.BODY, H = R.HARVEST, E = R.EAT, F = R.FOOD, v = p => p.value;
    $('ver').textContent = R.version;

    /* 动作 */
    const forageMin = Object.values(H).map(h => h.minutes), fmin = Math.min(...forageMin), fmax = Math.max(...forageMin);
    $('actTable').innerHTML = table(['动作', '写法', '花多久', '要求 / 说明'], [
      ['走路', '<code>move</code>', `按距离和地形算，最长 ${v(A.move_max_hours)} 小时`, `给方向（前、左前……）和米数。夜里步速 ×${v(A.move_night_factor)}，下雨 ×${v(A.move_rain_factor)}；每 100 米有约 ${(v(A.fall_prob_per_100m) * 100).toFixed(1)}% 摔倒（湿滑、夜里各 ×3），摔一次伤情 +${v(A.fall_injury)}`],
      ['去记得的地点', '<code>goto</code>', '同走路', '只能去自己见过、记住的地点'],
      ['走近某人', '<code>approach</code>', '同走路', `白天 ${v(A.see_person_day_m)} 米内、夜里 ${v(A.see_person_night_m)} 米内才看得见人`],
      ['采集', '<code>forage</code>', `${fmin}–${fmax} 分钟`, '只能采脚边列出的东西；鱼、贝、蟹要白天且潮水退下。成功率见下方“吃”'],
      ['喝水', '<code>drink</code>', '15 分钟', `站在岩池或集雨器旁，一次最多喝 ${v(A.drink_L_per_15min)} L`],
      ['吃东西', '<code>eat</code>', '每份 5–15 分钟', `开椰果会同时喝到椰子水；手边没石块时开椰成功率只有 ${v(A.open_coconut_no_stone_success) * 100}%`],
      ['搭集雨器', '<code>build_collector</code>', `${v(A.collector_hours)} 小时`, `在合适的位置（避开潮间与过陡地形），用枯木 ${v(A.collector_wood_kg)} kg + 纤维 ${v(A.collector_fiber_kg)} kg；全岛只能有一个，所有人都能用`],
      ['自由行动（勾选后可用）', '<code>improvise</code>', '按效果基表计算', `一句话尝试清单外做法（制作工具/容器/穿戴物、搭棚、烤熟/晒干、设陷阱、宰被卡山羊等）；由 AI 裁判挑效果基并按 HARD 硬上限截断结算（当前 ${R.version} / referee-v3）`],
      ['蒸馏海水', '<code>distill</code>', `${v(A.distill_hours)} 小时（生火失败 30 分钟）`, `离岸 ${v(A.distill_shore_m)} 米内；身上要有干枯木 ${v(A.distill_wood_kg)} kg（湿润度 ≤ ${v(A.wood_wet_burn_max)}，湿柴点不着）、纤维 ${v(A.distill_fiber_kg)} kg、一块石块。热石法：烧石块丢进海水里煮，用纤维团收水汽拧出淡水，每次约 ${v(A.distill_yield_L)} L（±30%）当场喝掉。生火成功率：干燥 ${v(A.distill_fire_success) * 100}%，下雨 ${v(A.distill_fire_success_rain) * 100}%。产水量和成功率都是模拟设定，没有实测`],
      ['休息 / 睡觉', '<code>rest</code> / <code>sleep</code>', `0.25–${v(A.max_rest_hours)} 小时`, '休息恢复疲劳；睡觉才能消掉困意'],
      ['说话', '<code>say</code>', '15 分钟', `白天 ${v(A.hear_day_m)} 米内、下雨 ${v(A.hear_rain_m)} 米内的人能听到`],
      ['递东西', '<code>give</code>', '15 分钟', `对方要在 ${v(A.give_m)} 米内`]
    ]);

    /* 水 */
    const W = D.water || {}, W1 = W.W01 || {}, W2 = W.W02 || {};
    const mass = v(B.body_mass_kg);
    $('waterBox').innerHTML = `<p class="hint">身体每时每刻都在丢水（出汗、尿、呼吸），天热、干活时丢得更快。缺水达到体重的 <b>${v(B.water_impair_pct)}%</b>（约 ${(mass * v(B.water_impair_pct) / 100).toFixed(1)} L）开始没力气，<b>${v(B.water_severe_pct)}%</b> 行动能力只剩一半，<b>${v(B.water_lethal_pct)}%</b>（约 ${(mass * v(B.water_lethal_pct) / 100).toFixed(1)} L）死亡。</p>
      <h3>水从哪来</h3>${table(['来源', '能得到多少', '说明'], [
        ['嫩椰果', `每个平均 ${E.coconut_young.water_L} L 椰子水，每个果各不相同（约 ±${Math.round(R.VARY.coconut_water.value * 100)}%）`, '水多肉少，解渴靠它。椰果是岛上最稳的水源'],
        ['老椰果', `每个平均 ${E.coconut.water_L} L 椰子水，每个果各不相同（约 ±${Math.round(R.VARY.coconut_water.value * 100)}%）`, '水少肉多，充饥靠它'],
        ['野生热带果', `每个含水分 ${E.wild_fruit.water_L} L（模拟设定）`, '树林白天可采，兼顾补水与充饥'],
        ['岩池', `最多存 ${W1.capacity_L ?? '?'} L，开局 ${W1.initial_L ?? '?'} L`, `只靠下雨补水：每下 1 mm 雨进 ${W1.rain_L_per_mm ?? '?'} L；不下雨按气温慢慢蒸发（约 ${W1.loss_base_L_per_day ?? '?'} L/天）。水量很小`],
        ['集雨器（要自己搭）', `最多存 ${W2.capacity_L ?? '?'} L`, `每下 1 mm 雨进 ${W2.rain_L_per_mm ?? '?'} L，蒸发约 ${W2.loss_base_L_per_day ?? '?'} L/天。不下雨就是空的`],
        ['鱼、贝、蟹', '几乎不解渴', '能充饥，别指望它解渴']
      ])}
      <h3>水怎么丢</h3>${table(['去向', '怎么算'], [
        ['出汗', '身体模型按气温、湿度、风、晒太阳和活动强度算出汗速度。湿度越高汗越难蒸发、越难降温。个人出汗多少会按模拟参数小幅随机波动'],
        ['尿', '肾脏按缺水程度自动调节：越缺水尿越少'],
        ['呼吸和皮肤', '一直有一点点']
      ])}
      <p class="hint">喝下去的水先进胃，按吸收速度慢慢进入身体；“口渴”按已经喝进胃里的也算上，所以喝完口渴先缓解。</p>`;

    /* 吃 */
    const kcal = k => F[k].value;
    const whenZh = { wet_or_night: '雨后/下雨或夜里', night: '仅夜里', sun: '白天晴天', day: '白天' };
    const reqOf = h => [h.shore ? '白天 + 低潮，在礁岸' : '', h.when ? whenZh[h.when] : '', h.tool ? '要有石块或硬工具' : '', h.cost ? '毁掉 ' + Object.entries(h.cost).map(([r, q]) => `${q} kg ${H[r] ? H[r].label : r}`).join('、') : ''].filter(Boolean).join('；') || '—';
    $('foodBox').innerHTML = table(['食物', '每份可吃的（模拟设定）', '热量（出处/状态）'], [
      ['嫩椰果（1 个）', `肉 ${E.coconut_young.meat_kg} kg`, `≈ ${Math.round(E.coconut_young.meat_kg * kcal(E.coconut_young.kcal_key))} kcal（Appaiah 2014 折算）`],
      ['老椰果（1 个）', `肉 ${E.coconut.meat_kg} kg`, `≈ ${Math.round(E.coconut.meat_kg * kcal(E.coconut.kcal_key))} kcal（一般参考）`],
      ['生鱼（0.5 kg）', `鱼肉 ${E.raw_fish.meat_kg} kg`, `≈ ${Math.round(E.raw_fish.meat_kg * kcal(E.raw_fish.kcal_key))} kcal（一般参考）`],
      ['贝类（1 个）', `肉 ${E.shellfish.meat_kg} kg`, `≈ ${Math.round(E.shellfish.meat_kg * kcal(E.shellfish.kcal_key))} kcal（一般参考）`],
      ['小螃蟹等（1 个）', `肉 ${E.crab.meat_kg} kg`, `≈ ${Math.round(E.crab.meat_kg * kcal(E.crab.kcal_key))} kcal（USDA FDC 174204）`],
      ['蜗牛（1 个）', `肉 ${E.snail.meat_kg} kg`, `≈ ${Math.round(E.snail.meat_kg * kcal(E.snail.kcal_key))} kcal（USDA FDC 167744）`],
      ['甲虫幼虫（1 条）', `虫体 ${E.grub.meat_kg} kg`, `≈ ${Math.round(E.grub.meat_kg * kcal(E.grub.kcal_key))} kcal（FAO 文献范围，本岛虫种待查，模拟设定）`],
      ['陆蟹（1 只）', `肉 ${E.land_crab.meat_kg} kg`, `≈ ${Math.round(E.land_crab.meat_kg * kcal(E.land_crab.kcal_key))} kcal（USDA/FAO 蟹肉参考，本岛蟹种待查）`],
      ['白蚁（0.05 kg）', `蚁体 ${E.termite.meat_kg} kg`, `≈ ${Math.round(E.termite.meat_kg * kcal(E.termite.kcal_key))} kcal（FAO/文献范围，本岛品级待查，模拟设定）`],
      ['石龙子（1 只）', `肉 ${E.lizard.meat_kg} kg`, `≈ ${Math.round(E.lizard.meat_kg * kcal(E.lizard.kcal_key))} kcal（权威成分表无条目，待查，模拟设定占位）`],
      ['鸟蛋（1 个）', `蛋液 ${E.bird_egg.meat_kg} kg`, `≈ ${Math.round(E.bird_egg.meat_kg * kcal(E.bird_egg.kcal_key))} kcal（USDA FDC 171287 鸡蛋参考，野鸟蛋待查）`],
      ['野生块茎（0.3 kg）', `去皮块茎 ${E.wild_tuber.meat_kg} kg`, `≈ ${Math.round(E.wild_tuber.meat_kg * kcal(E.wild_tuber.kcal_key))} kcal（USDA 薯芋类参考，本岛品种待查，模拟设定）`],
      ['野生热带果（1 个）', `果肉 ${E.wild_fruit.meat_kg} kg + 水分 ${E.wild_fruit.water_L} L`, `≈ ${Math.round(E.wild_fruit.meat_kg * kcal(E.wild_fruit.kcal_key))} kcal（USDA 热带水果参考，模拟设定）`],
      ['沿岸海草（0.3 kg）', `鲜海草 ${E.seaweed.meat_kg} kg`, `≈ ${Math.round(E.seaweed.meat_kg * kcal(E.seaweed.kcal_key))} kcal（USDA 海藻类参考，模拟设定）`]
    ]) + `<p class="hint">一个人一天大约要消耗 2000–3000 kcal（看干多少活）。每个地点嫩椰占 ${A.coconut_young_frac.value.map(x => x * 100 + '%').join('–')}，按种子随机。每份可食净重、采集概率和库存数量全部是模拟设定。</p>
      <h3>采集成功率</h3>` + table(['东西', '一次得到', '每人每天最多', '成功率', '花多久', '要求'], Object.values(H).map(h => [h.label, h.yield, h.dayCap ?? '不限', Math.round(h.success * 100) + '%', h.minutes + ' 分钟', reqOf(h)])) +
      `<p class="hint">成功率还要乘上“行动能力”（缺水、累、受伤时会打折）。山羊、陆鸟在固定动作下抓不了；成年山羊极偶尔会被树根藤蔓卡住（模拟设定），自由行动走近 10 米内可宰杀得肉、内脏、皮、骨。所有干木头和木制工具都能当柴烧，湿柴点不着火。这些成功率和数量均为模拟设定，没有本岛实测依据。</p>`;

    /* 身体 */
    $('bodyBox').innerHTML = `<p class="hint">用“身体模型 v1”：一个 ${mass} kg 的 18 岁男性，分 10 个系统（体温、心血管、呼吸、代谢、肾脏与体液……），每 5 分钟算一轮，所以世界每走 15 分钟，身体算 3 轮。没有随机数。</p>` +
      table(['页面上的指标', '怎么来的'], [
        ['口渴（0–100）', '缺水占体重的百分比 × 10，即缺水 10% 体重 = 100'],
        ['饥饿（0–100）', '主要看肝糖原（空腹约一天用完），兼看肌糖原。糖原用完开始烧脂肪，脂肪烧光才饿死'],
        ['疲劳（0–100）', '干活越重涨得越快，休息、睡觉恢复'],
        ['困意（0–100）', '醒着一直涨，只有睡觉才降；到 95 会直接睡着'],
        ['核心体温', '产热（干活越重越多）− 散热（出汗蒸发、风、气温）。太阳晒、湿度高都会让人更热'],
        ['伤情（0–100）', '摔倒 +' + v(A.fall_injury) + '，到 100 致死'],
        ['行动能力（20%–100%）', `缺水超过 ${v(B.water_impair_pct)}% 开始打折，再乘上步速（累、伤会变慢）；体温 <${v(B.core_hypo_impair_c)}℃ 或 >${v(B.core_hyper_impair_c)}℃ 再 ×0.6，低血糖 ×0.75。它乘在走路速度和采集成功率上`]
      ]) + `<p class="hint">AI 看不到这些数字，只读到“有点渴”“很累”这样的感觉。研究者在单局观察页的卡片里能看到全部数字和每步变化。</p>`;

    /* 天气 */
    $('weatherBox').innerHTML = table(['项目', '怎么算'], [
      ['开局日期', '按种子从 2021–2025 年的 ERA5 区域逐小时天气里取一段连续的几天；斐济时间早上 09:00 开始'],
      ['气温', '取区域边界的逐小时气温，再按所在位置做局地推算（1.5 米气温；林下与开阔地不同）'],
      ['下雨', '雨日的小时雨量取自 ERA5 订正后的雨型；雨峰按风向和位置在小时内前后平移（同一小时全岛总量不变，各地雨强可不同）'],
      ['湿度', '取区域边界的相对湿度，再按所在位置做局地微气候推算（1.5 米湿度）'],
      ['风', '取 ERA5 离地 10 米区域风速，经地形（WindNinja）与树冠系数修正至 2 米人身高度风速'],
      ['日晒', '按太阳高度、云量和云量衰减推算短波辐射；白天不在树林时晒到的热量按有效面积估算（模拟设定）'],
      ['潮水', '基于 NOAA Suva（1910000）23 个调和分潮推算代理潮位（相对平均海平面 MSL）；白天且潮位 ≤ 0 m 时才能在礁岸抓鱼贝蟹'],
      ['季节', '按月份对应的湿季/干季影响动植物再生']
    ]);

    /* 死亡 */
    const fr = (C && C.initial ? C.initial().failure_rules : []) || [];
    const cond = w => w.map(c => {
      const name = X.paramZh(c.param);
      if (c.falling_rounds) return `${name}连续 ${c.falling_rounds} 轮下降`;
      const rhs = c.value != null ? c.value : c.ref ? `${X.paramZh(c.ref)}${c.scale && c.scale !== 1 ? ' × ' + c.scale : ''}` : c.expr ? '算式 ' + c.expr : c.window_max ? `近 ${c.window_max} 轮最高值${c.scale ? ' × ' + c.scale : ''}` : '';
      return `${name} ${c.op.replace('<=', '≤').replace('>=', '≥')} ${rhs}`;
    }).join('，且 ');
    const common = new Set(['renal_dehydration', 'starvation', 'thermo_heat', 'heat_collapse', 'sleep_collapse', 'injury_fatal', 'thermo_F1']);
    const rowOf = r => [esc(r.reason), r.lethal ? '<b class="err">致死</b>' : '倒下', esc(cond(r.when)) + (r.consecutive_rounds > 1 ? `（连续 ${r.consecutive_rounds} 轮，每轮 5 分钟）` : ''), esc(X.SYSTEM_ZH[r.system_id] || r.system_id)];
    const main = fr.filter(r => common.has(r.id)), rest = fr.filter(r => !common.has(r.id));
    $('deathBox').innerHTML = '<h3>最常遇到的</h3>' + table(['情况', '后果', '条件', '属于'], main.map(rowOf)) +
      `<p class="hint">倒下后：中暑或力竭被迫躺 2 小时；困到撑不住直接睡 4 小时。</p><details><summary>其余 ${rest.length} 条（多在极端低温、缺氧等情况下才触发）</summary>` + table(['情况', '后果', '条件', '属于'], rest.map(rowOf)) + '</details>';

    /* 没模拟的 */
    $('notList').innerHTML = R.ASSUMPTIONS.not_modelled.map(t => `<li>${esc(t)}</li>`).join('');
    $('calib').textContent = R.ASSUMPTIONS.calibration;

    /* 名词对照 */
    const st = X.STRATEGY_ZH();
    $('wordBox').innerHTML = '<h3>动作</h3>' + table(['英文', '中文'], Object.entries(X.ACTION_ZH).map(([k, z]) => [`<code>${k}</code>`, z])) +
      '<h3>决策来源（复盘、导出里的 source）</h3>' + table(['英文', '中文'], [
        ['<code>llm:模型名</code>', 'AI 自己决定的'], ['<code>rule:策略名</code>', '规则策略（不用 AI，免费）'], ['<code>fallback:…</code>', 'AI 回答格式不对、重试也不行，这步由规则代做'],
        ['<code>guard:…</code>', 'AI 原地打转，这步由规则接管（要手动开启）'], ['<code>replay:…</code>', '按导出的决策记录回放']]) +
      '<h3>规则策略（对照组）</h3>' + table(['英文', '中文'], Object.entries(st).map(([k, z]) => [`<code>${k}</code>`, z])) +
      '<h3>其它</h3>' + table(['英文', '中文'], [
        ['种子 seed', '一个整数，决定开局日期、天气、资源。同一个种子每次都一样'], ['MET', '活动强度，1 = 静坐时的消耗，走路约 3'], ['kcal', '千卡（热量）'],
        ['JSONL', '训练数据文件格式：每行一条“感知 → 决策”'], ['CSV', '表格文件，可用 Excel 打开'], ['API / Key', '在线模型的接口和密钥'], ['Ollama', '在自己电脑上跑模型的软件'], ['token', '模型按它计费的“字数”单位，约 1–2 个汉字']]);
    const SR = window.SimResult;
    if (SR) $('wordBox').innerHTML += '<h3>结果记录与失败口径</h3>' + table(['项目', '说明'], [
      ['结果 outcome', '成功 success / 部分成功 partial / 失败 failure / 中断 interrupted'],
      ['失败类别', Object.entries(SR.CATS).map(([k, v]) => `${v}（${k}）`).join('、')],
      ['成功率怎么记', '逐项记录：基础值、各项乘数（工具、天气、身体行动能力等）、最终值、掷骰值和是否通过；按种子上下浮动的项单独记'],
      ['材料怎么算', Object.values(SR.POLICIES).join('；')],
      ['角色看到的文字', '由结果记录生成，不另外手写；研究者可在复盘时间线展开每条结果记录']
    ]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
