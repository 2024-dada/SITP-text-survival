# 候选物品库与共用校验（提示词 A / B 共用）

这里放 Crafting（提示词 A，补缺工具）和批量生产（提示词 B）共用的东西。谁先跑谁建，另一个直接复用；两边不要各建一套。

## 文件

| 文件 | 作用 |
|---|---|
| `catalog.json` | 主站 `sim/effects.js`、`sim/rules.js`、`sim/referee.js` 的只读索引（ITEMS / STRUCTS / BASES / rawItems / prefixes / HARD），由 `node tools/build-catalog.cjs` 生成，不手改 |
| `validate.js` | 共用校验核心（UMD：浏览器 `window.CandidateValidator`，Node `require`）。错误=不合格；警告=偏离合理范围或近似重复，交人看 |
| `validate.test.js` | 校验器单元测试（`node --test crafting/shared/validate.test.js`） |
| `aliases.json` | 别名与同义词表：标准名 → 常见叫法。主站已有物品的别名 + 候选物品的别名（B 已合并 111 件候选） |
| `ranges.json` | 合理范围表（模拟设定，组长可改）：hours / met / success / injury / gather_mult / 容器 / 陷阱 / 接雨 / 火堆 / 保暖区间；`unit_mass` 是质量账用的单位质量表 |
| `gaps.json` | 效果缺口清单：主站结算不了的效果、岛上没有登记的原料。A 和 B 都往这里加，不硬凑 |
| `candidates/batch-01.json … batch-10.json` | 候选批次（提示词 B 产出）。每个文件是一条或多条基的数组（本仓库用 `{schema, batch, theme, created, rule_version, status, note, entries:[…]}`，校验器取 `entries`） |
| `records/playtest-result.json` | `node tools/candidates-playtest.mjs` 的固定种子对照试玩结果 |
| `records/batch-report.md` | 第 1–10 批一页批次报告、复核情况、建议组长抽查清单 |

## 候选条目格式

一条条目 = 一条效果基 +（可选）它顺带声明的新物品/新设施：

```json
{
  "id": "M33", "op": "make", "name": "打制石刮刀",
  "hours": 0.75, "met": 3, "success": 0.7, "injury": 0.04,
  "in": { "stone": 1 }, "out": { "石刮刀": 1 },
  "tools": ["石锤"], "needs": [],
  "status": "候选",
  "note": "一句大白话 + 模拟设定。",
  "vs": "和主站最接近的基差在哪（同结构近似重复时必填）",
  "item": { "石刮刀": { "kind": "tool", "unit": "把", "kg": 0.35, "aliases": ["石片刮刀"], "note": "……模拟设定。" } }
}
```

- 新设施写 `"struct": { "设施名": { "effect": "trap", "rid": "R07", "p_h": 0.1, "hold_max": 4 } }`；主站已有设施写字符串 `"struct": "火堆"`。
- 批次是累计的：后面的批次可以用前面批次 `item` 里定义的物品（`tools`/`in` 里直接写物品名），所以命令行校验把所有批次合并成一张清单再校验。
- 状态四档：`候选` → `AI已复核` → `组内已确认` → `已并入主站`。新条目一律 `候选`；没有独立复核或组长确认前不要往上升。
- 编号：接在主站各前缀最大号后面顺延（M33–M143、F31–F43、S25–S46、U19–U32、G43–G57、E31–E37、H12–H19）。主站 `referee.js` 里从理由文字抽编号的正则目前只认两位数字（`\b[A-Z]\d{2}\b`），并入主站时要一起改成 `\d{2,3}`。

## 怎么跑

```bash
node tools/build-catalog.cjs              # 主站基表变了以后重建索引
node tools/validate-candidates.mjs        # 校验全部批次（错误清零才算通过，警告逐条解释）
node --test crafting/shared/validate.test.js
node tools/candidates-playtest.mjs        # 主站引擎副本固定种子对照（不调模型、不花钱）
```

`node tools/check-all.mjs` 已经接入前两条（校验器测试 + 批次校验）。

## 校验器查什么

- 错误：字段齐全、op/needs/use kind/struct 字段在菜单里、原料和工具存在、单位不用克/毫升、in 和 out 不能同名循环、HARD 硬上限（耗时 0.25–8h、MET 1–8、成功率 ≤0.95、受伤 ≤0.3、采集倍率 ≤2、单次用量 ≤20）、编号撞主站/同批/跨批、至少一条基用到新物品、新物品有做法、make 质量账（成品 ≤ 原料，用 `ranges.unit_mass` 和候选 `kg`）、fuel 的 `fuel_kg` ≤ 烧掉物品质量、近似重复但没写 `vs`（警告）。
- 警告：超出 `ranges.json` 常见区间、note 没写“模拟设定”、近似重复没写 `vs`、成品占原料质量低于 15%。
- 特殊：`kind=food` 由 eat 基的 `food` 字段算“用到”；`kind=wear` 由主站 `warmth()` 自动生效（和主站羊皮披风一样没有单独基引用），校验器按通用穿戴算“用到”；`kind=container` 仍要求至少有一条基在 `tools` 里引用（本库为每个容器写了对应的装水/接雨基）。

## 批次状态

全部 10 批、111 件新物品、190 条基均为 **候选**（未独立复核：独立复核子代理因 429 频率限制未跑成；详见 `records/batch-report.md`）。没有并入主站 `sim/effects.js`，规则版本仍 `sim-rules-2.5.1`。
