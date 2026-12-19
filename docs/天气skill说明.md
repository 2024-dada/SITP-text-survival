# 天气 skill（weather-skills-1.0）

## 2026-12-19 · sim-rules-2.5.0 现行天气

2.5.0 已随 860d7f6 上线。工具注册表有八个入口，其中 weather_step 组合调用其他工具。监视面板分别统计七项物理计算、ERA5 边界读取和局地降雨，共九项。缓存命中不会重复记录被跳过的计算。

调用监视（sim/weather-monitor.js）：主页、单局观察和生存日记按本页实际执行次数显示九项天气计算。红灯待机，执行后绿灯保留 1.4 秒。生存日记另显示岛屿 Agent 环境描述请求的服务主机、模型及状态，请求期间亮绿灯，失败回红并注明。岛屿 Agent 只描述环境，不修改结算。

底板只提供区域边界。运行 python tools/build-weather-data.py 可从项目外层 6_天气底板/1_五年正式底板_2021-2025/ 重建 sim/weather-data.js。保留中心格点 43,824 小时和 25 格降雨统计，原始数据和限制见该目录格式说明。海面格点距岛约 11.7 km，不能当作岛上测站。`sim/weather-lookup.js` 由项目外层 `6_天气底板/4_查找表_天气skill/build_lookup2.py` 生成，勿手改。

sim/weather-boundary.js 按 UTC 取连续时段，界面固定 UTC+12。用下一条记录还原前一小时累计雨量与辐射，按日照权重分配短波。sim/weather-local.js 按位置、风向和降雨覆盖调整每刻钟的雨强，每个位置逐小时总量守恒。该假设允许降雨时机不同，无法表现同一小时两地总雨量不同。

天气子系统计算 1.5 米气温和湿度、2 米风、蒸发、潮位和礁区浪况。潮位采用 Suva 代理，热舒适指数 UTCI 和礁浪供研究者对照，不额外扣生命值。地形与植被修正仍待组内校准。

---

以下为此前版本记录与基础说明，涉及结算差异时以上方 2.5.0 为准。

> 所有输出都是模型推算或附近站代理，不是 Olorua 本岛实测。每个返回值都带有 `method`（方法）和 `label`（近似程度）。

## 文件

| 文件 | 内容 |
|---|---|
| `sim/weather-skills.js` | skill 本体，挂在 `window.WeatherSkills` |
| `sim/vendor/tide-predictor.js` | @neaps/tide-predictor 0.11（MIT），潮汐调和预测 |
| `sim/weather-lookup.js` | 预算好的查找表（约 1.3 MB），页面空闲时自动加载；由项目外层 `6_天气底板/4_查找表_天气skill/build_lookup2.py` 生成，勿手改 |
| `tools/weather-skills-check.cjs` | 自检：`node tools/weather-skills-check.cjs` |

## 8 个 skill

| 名字 | 做什么 | 主要输入 | 主要输出 |
|---|---|---|---|
| `sun_radiation` | 太阳位置和地面辐射 | time，cloud 或 ghi_Wm2 | 太阳高度角/方位角，总辐射、直射、散射（W/m²） |
| `tide_level` | 天文潮 | time | 潮位（m，相对平均海平面）、涨落、之后 4 次高低潮 |
| `thermal_index` | 体感与热应激 | time，气温，湿度，风，云量，遮阴 | 平均辐射温度、UTCI 及等级、WBGT、湿球温度、热指数、表观温度 |
| `evaporation` | 蒸散与水面蒸发 | time，气温，湿度，风，云量 | FAO-56 参考蒸散、开放水面蒸发（mm/h） |
| `local_wind` | 岛上离地 2 m 的风 | 格子（cell_id 或东/北米），10 m 风速、风向 | 当地风速风向、地形比、树冠系数 |
| `microclimate` | 树荫、坡向、地表造成的局地温湿 | time，格子，底板气温、湿度、风、云量，土壤干湿 | 1.5 m 气温和湿度、5 cm 气温、地表温度 |
| `reef_wave` | 礁坪上的浪 | 礁外浪高，潮位 | 礁坪水深、浪高、是否露出 |
| `weather_step` | 一步拿全 | hour + seed + pos（项目模拟时刻） | 依次调用上面全部 skill 的结果 |

### 调用方法

```js
await WeatherSkills.ready();                       // 等查找表加载完（岛上风和小气候要用）
WeatherSkills.step({ hour: 30, seed: 7, pos: [-170, 217] });   // 直接读当前底板，一步拿全
WeatherSkills.call('tide_level', { time: '2027-05-01T13:00:00+12:00' });
WeatherSkills.toTools();             // OpenAI 兼容的 tools 定义，可直接给大模型
WeatherSkills.toTools('anthropic');  // Anthropic 格式
```

`time` 可以传带时区的 ISO 字符串或 Date。`step()` 会自动处理 model.js 的约定：model.js 把斐济本地时刻存在 Date 的 UTC 字段里，`step()` 会先换算回真实 UTC。

## 依据与准确性

| skill | 方法与来源 | 核对结果（自检脚本里有） |
|---|---|---|
| 太阳 | NOAA Solar Calculator（Meeus） | 与 pvlib NREL SPA 相差不到 0.01° |
| 辐射 | 晴空 Haurwitz；云量→透过率 Kasten-Czeplak；散射比例 Erbs | 经验公式，误差约 10–20% |
| 潮汐 | NOAA CO-OPS 1910000 Suva 站 23 个调和常数 + @neaps/tide-predictor | 与 NOAA 官方 2027-05-01 高低潮预报相比，时刻差不到 3 分钟，潮高差不到 3 cm。Suva 在本岛以西约 300 km，属于附近站代理 |
| 体感 | UTCI 多项式（Bröde 2012）、平均辐射温度（Di Napoli 2020）、黑球温度（Guo 2018）、湿球温度（Stull 2011），移植自 ECMWF thermofeel 2.3（Apache-2.0） | 与 thermofeel 原版结果在 0.001 ℃ 内一致 |
| 蒸发 | FAO-56 Penman-Monteith 逐时公式；Penman 1948 水面蒸发 | 标准公式 |
| 岛上风 | WindNinja 3.13（美国林务局）质量守恒风场：Copernicus GLO-30 高程，15 m 网格，24 个风向；树冠系数取自 microclimf（灌丛 0.20、林下 0.40） | 已验证风速随输入线性变化；GLO-30 含树冠，树顶被当成地形 |
| 1.5 m 小气候 | microclimf 2.0（GPL-2，只用它的计算结果）：每种地表单独计算，按 6 个月份 × 3 种天空 × 3 档风速（3/6/10 m/s）× 8 个风向 × 干/湿土 × 24 小时预算，用主成分压缩 | 压缩误差均方根 0.015 ℃，最大 0.65 ℃。风速低于 3 m/s 时按 3 m/s 查表，因为 microclimf 在近无风时林下的解不稳定（曾算出林下比气温高 10 ℃ 以上） |
| 地面与 5 cm | NicheMapR（GPL-3，只用它的计算结果）：岸带裸沙全晒、灌丛 50% 遮阴、林地 85% 遮阴三档，按 6 个月份 × 3 种天空 × 4 档风速 × 干/湿 × 24 小时预算 | 未与实测对比 |

**查找表与底板无关**：表里存的是“在某种天气条件下，岛上某个格子比底板热多少或冷多少”。换任何底板（4 套全年底板，或以后的 5 年 ERA5 逐小时底板）都直接查表，不需要重算。表是在参考气温 27 ℃、露点 23 ℃ 下算出来的。偏移量主要取决于辐射、风和遮阴，对气温本身不太敏感。

**模拟设定**（不是实测）：植被高度（林地 12 m、灌丛 2 m）、叶面积指数（林地 4、灌丛 2）、土壤类型（岸带是沙，其余是砂壤土）、礁坪高程（−0.3 m）。

## 重新生成查找表

计算脚本和原始结果在项目文件夹 `6_天气底板/4_查找表_天气skill` 里（WindNinja 配置、microclimf 和 NicheMapR 的 R 脚本、打包脚本 `build_lookup.py`）。这些计算要在 Linux 上装 WindNinja 和 R 包，网站本身不需要。