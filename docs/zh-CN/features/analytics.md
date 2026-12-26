---
title: 访问分析与近实时视图
description: 启用访问分析、查看图表和日志、了解近实时视图、排除机器人并导出 CSV。
---

# 访问分析与近实时视图

访问分析是**可选**功能。不配置时，短链、登录和链接管理仍可用 — 图表、日志和近实时视图会是空的。

## 如何启用（三样都要）

需要同时具备：

1. **Analytics Engine 绑定**，名称必须是 `ANALYTICS`
   - **Workers：** 通常由部署配置生成（数据集默认 `sink`）
   - **Pages：** **Settings → Bindings → Add → Analytics Engine**
   - 变量名：`ANALYTICS`
   - 数据集：默认 `sink`。若设置了 `NUXT_DATASET`，这里必须相同

2. **账户 ID** — 把 `NUXT_CF_ACCOUNT_ID` 设为承载本应用的 Cloudflare 账户 ID  
   （仪表盘侧边栏账户名，或登录后 URL 里可见）

3. **API 令牌** — 把 `NUXT_CF_API_TOKEN` 设为加密密钥：
   - Cloudflare 仪表盘 → 右上角头像 → **My Profile** → **API Tokens** → **Create Token** → **Custom Token**
   - 权限仅需：**Account → Account Analytics → Read**
   - 建议限制到同一账户

缺一或名称不一致，访问分析会一直为空。

## 能看到什么

成功的访问会进入计数器、图表、热力图、最近事件和位置。可按链接、时间、国家/地区、浏览器、系统、设备、来源筛选。

数字可能是**近似值**（Cloudflare 会对大流量采样）。低流量时也可能看起来不均匀。

要从统计和[点击 Webhook](/zh-CN/configuration/webhooks) 排除机器人，设置 `NUXT_DISABLE_BOT_ACCESS_LOG=true`。

**已删除的链接会被隐藏。** 你删除链接后（通过仪表盘、API 或 MCP `delete_link` 工具），它的流量会从所有图表、列表、导出和 MCP 分析结果中消失。重用同一短链码的新链接从零开始。通过导入恢复链接（导入会保留 ID）会找回它的历史数据。由[过期链接清理](/zh-CN/configuration/)自动删除的链接会保留历史；在此版本之前删除的链接，会一直显示到 Analytics Engine 的数据过期。只会隐藏最近三个月内最近的 2,000 次删除；删除次数超过这个数量后，最早删除的链接剩余的流量会重新显示。R2 归档和 D1 中的每日数据仍会保留所有链接。

## UTM 归因

可通过 `/event?utm_source=wechat&utm_campaign=spring` 与 `/event?utm_source=xhs&utm_campaign=spring` 对比同一短链在不同渠道或海报上的效果。即使关闭了查询参数透传，Sink 仍会从访客打开的短链中读取这两个参数；目标 URL 上附带的 UTM 参数不会计入，点击 Webhook 负载也保持不变。

在分析页面或链接详情页打开 **UTM 来源** 或 **UTM 活动**，点击任意项即可按该值筛选看板。支持同时组合两个筛选条件、分享带筛选参数的看板 URL，或分别清除单个筛选。**（无）** 表示未带标签的访问，其中包括部署支持 UTM 统计的版本之前记录的所有访问。

Sink 取每个参数首次出现的值，移除控制字符、单引号和反斜杠，去除首尾空白，并最多保留 128 个 UTF-16 码元。筛选区分大小写，并将逗号视为标签内容的一部分。经过密码页面或不安全链接提示页面的访问，记录时不带标签。

UTM 数据只涵盖最近三个月，即 Analytics Engine 保留数据的时间。[下文](#保留三个月以上的访问数据)所述的每日数据不包含 UTM，因此在更长的时间范围内，UTM 列表或 UTM 筛选会排除较早的日期，页面会给出提示。R2 归档文件会保存这两个值。 UTM 值按原样保存，因此请勿在这两个参数中放入电子邮件地址、收件人 ID 等可识别个人身份的信息。

## 近实时页面

::: tip 不是真正的实时流
这个页面**不用** WebSocket。大约每 10 秒刷新一次，并以大约每秒 1 个事件回放。暂停或标签页隐藏会停止回放。请当作“看起来像实时”的概览，而不是完整事件流。
:::

## 保留三个月以上的访问数据

Cloudflare Analytics Engine 只保留**三个月**的数据，之后会删除。在 Workers 部署中，Sink 会在删除前把每条记录复制到你的 R2 存储桶：

- 一个每 5 分钟运行的定时触发器，每次复制一个 UTC 小时的数据，只处理已满 2 天的日期。
- 文件保存为 `analytics/raw/YYYY-MM-DD/HH.ndjson`，每行一个 JSON 对象，包含所有记录字段（包括 IP 地址和 User-Agent）以及 Cloudflare 的采样权重 `_sample_interval`。
- 首次运行时，会从 Analytics Engine 中最早一条记录所在的日期开始，按从旧到新的顺序补齐 90 天以内的日期。Analytics Engine 保留 89 到 92 天，因此在较短的月份里，其中最早的几天可能已被部分删除；剩下的数据会被保留。

它需要与访问分析相同的账户 ID 和 API 令牌，以及 `R2` 绑定。Pages 部署没有定时触发器，因此不会归档。

::: warning 个人数据
归档会无限期保留访客的 IP 地址和 User-Agent。请保持 R2 存储桶为私有，并在处理数据删除请求时记得这些文件。
:::

同一任务在某天的各小时归档完成后，还会把每个链接的每日数据写入 D1：

- `analytics_daily`：每个链接每个 UTC 日的访问量、访客数和来源数，算法与链接卡片相同。
- `analytics_daily_breakdown`：每个链接、每个 UTC 日、各维度每个取值的访问量和访客数（来源、国家、地区、城市、时区、语言、操作系统、浏览器、浏览器类型、设备、设备类型、Cloudflare 数据中心）。

分析页面会为超过 88 天的日期读取每日数据（Analytics Engine 可能已删除这些数据）。对于这些日期：

- 计数器、按天的趋势图和详情列表来自按 UTC 日计算的每日数据。访问量是精确值。访客数是每个链接每日访客数之和：同一访客在另一天再次访问或打开另一个链接时会重复计数，因此数值高于实际访客数。来源数在所有较早日期中每个来源只计一次，但如果该来源在最近 88 天内也带来过访问，则会再计一次。在 Analytics Engine 进行了采样的日期，只能得知采样记录中的来源，因此该数值可能低于实际值。同时包含新旧日期的列表是近似值，因为每部分只保留排名靠前的取值。
- 按小时的图表和每周趋势热力图只涵盖最近 3 个月。
- 每日数据尚未写入的日期显示为没有数据，而不是零。一次查看最多读取最近 88 天之前的 366 天，更早的日期同样显示为没有数据。
- 为了不超出免费套餐的 D1 读取额度，这些较早日期的读取在当天读取 2,000,000 行 D1 后停止，页面会提示较早的日期明天才能再次查看。
- 如果完全没有每日数据（Pages，或没有 R2 的 Worker），页面会像以前一样读取 Analytics Engine。
- 按链接或短链码筛选可以使用；UTM 列表、UTM 筛选和其他筛选（仅限 API）会排除这些较早的日期，返回结果中的 `history` 字段会说明。
- 链接卡片、CSV 导出、最近事件、地球视图和 MCP 分析工具仍只读取 Analytics Engine。

R2 归档用于下载和离线分析，仪表盘不会读取它。

日志含义：

- `analytics_export.stopped`：Analytics Engine、网络、R2 或 D1 出错。本次运行停止，5 分钟后重试同一步骤（某个小时，或某天的每日数据）；只要该日期未满 89 天（Analytics Engine 至少保留的天数），就不会丢失数据。日志会写明步骤、状态码和错误名称。
- `analytics_export.hour_truncated`：该小时超过 10,000 条记录（例如遭遇请求洪水），只保留前 10,000 条。
- `analytics_export.seed_failed`：每天查询 Analytics Engine 中最早记录的请求失败或返回了意外结果，因此没有加入新的日期。已加入的步骤会继续运行，下一次运行会再次查询。
- `analytics_export.skipped_before_first_record`：最早记录之前的日期没有任何数据，其步骤被直接标记为完成，不再查询。
- `analytics_export.write_budget`：每日数据今天已写入 50,000 行 D1（约为免费套餐每日写入额度的一半），停止到下一个 UTC 日。归档继续进行。
- `analytics_export.size_limit`（每小时记录一次）：D1 数据库超过 400 MB，或 D1 未返回数据库大小，每日数据停止写入。归档继续进行。
- `analytics_export.steps_released`：重新尝试的被跳过步骤数量，每天最多一次。
- `analytics_export.step_parked`：某个步骤的返回结果连续 3 次不正确（例如记录数少于统计数、某行无法读取、某页取值过长无法写入，或每日数据后续分页的查询被拒绝，该查询包含已记录的值，或后续分页无法越过上次保存的值），该步骤会被跳过；对于小时归档，已收到的数据仍保存在文件中。被跳过至少 24 小时的步骤，只要 Analytics Engine 仍保留该日期的数据，就会在下一次每日启动时（UTC 00:00）自动重试。要立即重试被跳过的步骤（仅限 89 天以内的日期），请运行：

```sh
npx wrangler d1 execute <database> --remote --command "UPDATE analytics_export_steps SET parked_at = NULL, attempts = 0 WHERE parked_at IS NOT NULL"
```

## 导出

可在仪表盘或统计导出 API 下载筛选后的 CSV（短链码、URL、访客、访问量、来源等）。

链接 JSON 导出是另一项功能 — 见[导入/导出](./import-export)。
