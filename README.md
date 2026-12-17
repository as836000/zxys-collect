# zxys-collect（个人影视目录）

个人自用的影视目录采集站，代码仓库公开、欢迎 Fork 后按下面「部署」在自己账号里部署一份：定时从**你自行配置且有权使用的接口**拉取目录元数据（片名、海报、分类、年份、简介、线路与集数地址等字段），去重存入 Cloudflare D1，再输出与播放器壳 [zxys-multiplatform](https://github.com/as836000/zxys-multiplatform) 兼容的 MacCMS provide 接口。壳里导入本站带令牌的地址即可浏览搜索播放。

## 边界（必须知道的红线）

- **只存元数据和接口返回的地址字段，不下载、不托管、不代理任何视频文件**；播放由播放器壳按地址完成，海报不经 Worker 代理（浏览器直连上游地址，失败显示占位）。
- **部署出的实例个人自用、不对外开放浏览**（代码公开不等于实例公开）：全站登录保护（网页口令会话 + 壳订阅令牌），没有注册、访客浏览、分享链接；页面带 `noindex/nofollow` 与 `X-Robots-Tag: noindex`，不生成公开 sitemap，`robots.txt` 全站拒绝。
- **只接你有权使用的采集接口**；不绕过登录、付费墙或 DRM，不抓网页正文里的视频流。新增源须在后台勾选权利确认并留痕。
- **零内置第三方源**：仓库不带任何真实源种子、不带你的 CSV 原件、不带同步数据、不带任何口令。你的收藏表只在部署后登录后台自己导入。
- 直播 v1 只预留类型位（`kind=live` + 后台空状态页），不内置来路不明的节目流、不做代理转发；等站长提供旧直播订阅样例（m3u/txt）并对齐壳的直播导入格式后再做。
- 同步守源站规则：可识别 UA、限速退避、单源顺序拉取、Cron 分片错峰；页面底部与后台设置预留下架联系入口（投诉邮箱可选填，留空显示占位提示），违规源后台停用即下架。

## 架构

```text
GitHub 公开仓库（代码 src/index.js 单文件 Worker、migrations、README、本地测试；Fork 后在自己账号部署）
        │  Cloudflare Workers Builds 连仓自动部署（授权须账号本人操作）
        ▼
Cloudflare Worker（一个 Worker 全部路由）
 ├─ GET  /login            登录页（第一屏，口令 -> HttpOnly 会话 Cookie）
 ├─ GET  /                 前台目录（登录后，手机优先，海报懒加载）
 ├─ GET  /admin            后台（登录后）：概览/源管理/CSV导入/同步/我的订阅/直播预留/设置
 ├─ GET  /api.php/provide/vod/?ac=list|videolist|detail   壳输出（订阅令牌 tk 或网页会话）
 └─ /api/admin/*           管理 API（会话 Cookie 或 Bearer ADMIN_TOKEN）
        │  读写
        ▼
D1 数据库 zxys-collect（绑定名 DB）
 ├─ sources   源配置、同步状态、权利确认时间 rights_confirmed_at
 ├─ items     目录条目，UNIQUE(source_id, source_vod_id) 去重；索引：source/title/type/year
 ├─ sync_logs 每轮页数/拉取/入库/错误
 ├─ settings  订阅令牌哈希（key=sub_token_hash，明文不落库）
 └─ login_attempts 登录失败时间（限流）
```

## 格式对齐（与壳的对应关系）

核对对象：壳仓库主线 `VodClient.kt`（提交 9aedcfe 时点核实）。采集站输出逐项对应：

| 壳的行为 | 采集站输出 |
|---|---|
| 浏览 `ac=videolist&pg=N`（可带 `t=`） | 返回 `code/page/pagecount/limit/total/list[]`，支持 `pg/t/year/area/lang/source_id` |
| 搜索 `ac=videolist&wd=关键词` | 同上，匹配片名/副标题/演员/导演 |
| 分类 `ac=list` 读 `class[]` 的 `type_id/type_name/type_pid`，过滤有子级的父分类 | `ac=list` 同时回 `class[]` 与首页列表；本站分类 `type_pid` 一律 0 |
| 详情 `ac=detail&ids=<vod_id>` 取 `list[0]`，读 `vod_play_from/vod_play_url`（`$$$` 分线路、`#` 分集、`名称$地址`） | 详情回完整字段，线路/选集原样转发上游字符串 |
| 列表读 `vod_id/vod_name`、海报 `vod_pic`（或 thumb 等）、`vod_remarks/vod_year/type_name` | 列表逐项同名字段；海报为上游字段原样，浏览器直连加载 |

假设（已写明，不冒充实测）：
- 多源合并后源内 ID 可能撞号，输出 `vod_id` 用 `源ID:源内ID` 复合值，详情按复合值查回；壳把 `vod_id` 当不透明字符串，与现有用法一致。
- `class[]` 由条目中实际出现的分类归纳；`type_id` 缺失时回退分类名作筛选键。
- 推荐壳导入地址：`https://<你的域名>/api.php/provide/vod/?tk=<个人订阅令牌>`（非安卓端裸域名补路径的拼法也兼容，`/api/vod`、`/api/catalog`、带 `ac` 的任意路径同走一套输出）。
- 令牌参数名用 `tk`（兼容 `token`）；令牌哈希存 D1，明文只在生成/重置时显示一次，重置后旧令牌立即失效。校验失败回 401。

调用示例（域名与令牌均为占位）：

```bash
curl "https://your-worker.example.com/api.php/provide/vod/?ac=list&tk=REPLACE_TOKEN"
curl "https://your-worker.example.com/api.php/provide/vod/?ac=videolist&wd=片名片段&tk=REPLACE_TOKEN"
curl "https://your-worker.example.com/api.php/provide/vod/?ac=detail&ids=1:101&tk=REPLACE_TOKEN"
```

## 采集适配

| 接口路径（清洗后） | 归类 | 处理 |
|---|---|---|
| `/api.php/provide/vod/`（含无尾斜杠） | `maccms` 标准 | `ac=videolist&pg=N&at=json` 拉列表、解析 `list[]` |
| `xinlangapi.php/provide/vod/`、`inc/api_mac10.php/` | `maccms-variant` 变体 | 先按 provide 参数兼容；本地假接口已验请求参数与入库。真实站点若结构对不上，停用该源并提供真实响应样例再写适配，不硬套 |
| `/api/json` 类非标准 | `unsupported` 未支持 | **不请求、不解析、不入库**。需要站长提供一页真实响应 JSON（保留字段名与嵌套，域名可打码）后单独写适配器 |
| 其他 JSON 列表 | `generic` 通用兜底 | `pg/page` 翻页，认数组或 `list/data/items` |

同步纪律：UA `zxys-collect/0.1 (metadata-only catalog sync)`；超时 12 秒、最多 2 次尝试；请求间隔约 350ms；每源增量页游标 `next_page` 轮转回绕；单源失败记 `last_error` + `sync_logs`，不连带整批。

## 安全

- 管理口令**只从 Worker secret `ADMIN_TOKEN` 读取**；未配置时登录与管理接口直接拒绝（fail-closed，503）。仓库与聊天里没有明文口令，不要在聊天里发任何密码。
- 网页登录：`POST /api/auth/login` 验口令 -> 发 **HttpOnly + Secure + SameSite=Lax 会话 Cookie（7 天）**，口令不落浏览器存储；登录失败按 IP 限流（5 分钟 5 次后短暂拒绝，另建议在 CF 侧叠加 WAF 限流规则）；退出登录清 Cookie。管理 API 同时接受 `Authorization: Bearer <ADMIN_TOKEN>` 方便 curl。
- 订阅令牌：32 字节随机 hex，SHA-256 哈希存 `settings` 表；生成/重置在后台「我的订阅」，重置需二次确认，明文只回一次。
- **SSRF/allowlist**：Worker 只会请求管理员在后台配置过的源地址（访客没有任何输入 URL 可抓取/测活/代理的口）。校验规则：仅 http/https、无账号密码；拦截环回/内网/链路本地/保留地址字面量与 `localhost`/`*.local`；手动跟随重定向（最多 3 跳）且每跳重验；响应体上限 2MB；超时 12 秒。局限：纯 DNS 主机名在 Worker 层无法预解析核验 IP，残余 DNS 重绑风险靠「仅管理员可配置」收口——不要把源配置权给不可信的人。本地测试可用 `ALLOW_LOCAL_UPSTREAM=1` 放行环回假上游，**生产环境禁止设置这个变量**。
- 删除来源需二次确认；页面不回显口令与令牌明文。

## CSV 导入

后台「CSV 批量导入」：表头 `序号,资源名称,类型,地址,状态`；每行截取第一段 http(s) 地址并去掉重复的括号尾缀；无可用地址的行跳过并逐行回显（不编造补全）；按清洗后地址去重（文件内 + 库内）；按路径自动分类建源；导入时间记入 `rights_confirmed_at`（导入动作本身即权利确认，界面有明确提示）；响应回显导入/跳过/重复数与 `by_kind`。原始 CSV 只在后台导入，**不要 commit 进仓库**；仓库测试夹具只有虚构的本地假地址示例行。

## Cloudflare 免费档与 Cron 分片

已按官方文档核对（2026-12-17 查，见方案文档合规章节链接）：Workers 100k 请求/日、单请求子请求 50、Cron 5 个/账号；D1 读 500 万行/日、写 10 万行/日、单库 500MB。

- Cron 每 30 分钟一轮，但**分片轮转**：每轮按时间片取 10 个启用源顺序同步（2 页/源 = 20 子请求，低于 50 上限），36 个源约 4 轮（约 2 小时）覆盖完，避免 36 源齐射。
- 写入量：36 源 × 2 页 × 约 20 条 ×（48 轮 ÷ 4 轮覆盖 ≈ 12 次/日/源）≈ 17k 行/日量级（以实际页大小为准），远离 10 万上限；上线后看 D1 指标再调。

## 部署（两种方式任选，Cloudflare 部分须账号本人操作）

代码仓库已公开，**任何人都可以 Fork 到自己账号后部署一份属于自己的实例**：数据存在你自己的 D1、口令（`ADMIN_TOKEN`）和订阅令牌都由你自己生成，仓库里不含任何真实源、目录数据或口令。两种方式都要先准备好你自己的 Cloudflare 账号和 D1 数据库，可以按下面任一方式部署，部署后的登录、同步、订阅流程完全一致。

### 共通准备（两种方式都要做）

1. 先有代码：作者仓库直接用，或在 GitHub 点 **Fork** 到自己账号（方式 A 连自己 Fork 的仓库；方式 B 克隆自己的 Fork 或直接克隆本仓库，二选一）。
2. 在自己的 Cloudflare 建 D1 数据库 `zxys-collect`，把它的真实 `database_id` 填进仓库 `wrangler.toml` 里 `database_id = "00000000-0000-0000-0000-000000000000"` 这一行（替换掉占位零值，只填 ID，不填任何口令），然后提交回你自己的仓库（方式 B 本地同样要改这一行再部署）。
3. `ADMIN_TOKEN` 自己起一个长口令，只存在 Worker secret 里，不要写进仓库、代码或聊天。
4. 投诉/联系邮箱 `COMPLAINT_EMAIL` 在 `src/index.js` 顶部，默认留空即可（留空只显示占位提示）；愿意公开联系方式再填，不填不影响运行。

### 方式 A：在 Cloudflare 连 GitHub 自动部署（推荐，最省事）

1. 按「共通准备」Fork 仓库，在你自己的 Fork 里填好真实 `database_id` 并提交。
2. Cloudflare 控制台 -> Workers & Pages -> 新建/导入仓库，连接 GitHub 并选择你 Fork 的那个仓库授权部署（构建与部署命令保持默认；`wrangler.toml` 已配好入口 `src/index.js`、D1 绑定名 `DB` 和 Cron `*/30 * * * *`）。
3. 在该 Worker 的设置里加 secret：`ADMIN_TOKEN` = 你自己起的长口令。加完如未自动生效，重新部署一次。
4. 部署完成后打开站点先验活（清单见本节末）；若 D1 里还没有表（`sources` / `items` 等），在本地仓库目录执行一次 `npx wrangler d1 migrations apply zxys-collect --remote` 补建表，再刷新站点。
5. 以后更新代码：往自己的 Fork 推提交，Cloudflare 自动重新部署；同步回上游更新可先在自己 Fork 里点 Sync fork 再推。

### 方式 B：本地用 Wrangler CLI 部署

```bash
git clone https://github.com/<你的用户名>/zxys-collect.git   # 或克隆本仓库到本地改
cd zxys-collect
npm install
npx wrangler login                                     # 浏览器里登录你自己的 Cloudflare
npx wrangler d1 create zxys-collect                    # 已建过可跳过，记下返回的 database_id
# 把返回的 database_id 填进 wrangler.toml 的 database_id 一行（替换占位零值）
npx wrangler d1 migrations apply zxys-collect --remote # 把表结构建到你的 D1
npx wrangler secret put ADMIN_TOKEN                    # 交互输入你自己的长口令，别写进文件
npm run dry-run                                        # 可选：打包干跑一遍确认无误
npx wrangler deploy                                    # 正式部署
```

部署后如需改口令：`npx wrangler secret put ADMIN_TOKEN` 重新设置一遍即可。

### 部署后共同收尾（两种方式一样）

6. 确认 Cron 触发器 `*/30 * * * *` 生效（Worker 设置里可见）。Cloudflare Access 可选附加，应用自身登录+令牌必须独立可用。
7. 可选：给 Worker 绑定自己的自定义域名（Cloudflare 控制台 Worker 页的域名/路由设置里加）。部分网络下 `workers.dev` 默认域名可能连不上或超时，绑定自定义域名通常更稳，壳里也填自定义域名地址。
8. 部署后打开站点 -> 登录页输口令 -> 后台「我的订阅」生成令牌并复制导入地址 -> 后台导入你自己的 CSV（你的源只导进你自己的后台，不要提交回仓库）-> 先手动同步 1 个标准源小页验证 -> 壳里导入带令牌地址验浏览/搜索/播一集。

上线后验活清单：`/health` 返回 ok 且 `db:true`；未登录访问 `/` 跳登录；登录后前台能搜到条目；后台概览数字与源数对得上；`ac=list` 有分类；`ac=videolist&wd=…&tk=…` 有结果；`ac=detail&ids=<任一vod_id>&tk=…` 有播放字段；壳内导入播放一集成功；Cron 到点 `sync_logs` 新增且各源状态正常。**没有真实可访问地址前，不要宣称已上线。**

## 本地测试

```bash
npm install
cp .dev.vars.example .dev.vars   # 填本地测试口令，并加 ALLOW_LOCAL_UPSTREAM=1
npx wrangler d1 migrations apply zxys-collect --local
npm run mock                      # 假上游 127.0.0.1:8788（虚构数据，另开终端）
npm run dev                       # 本地 Worker 127.0.0.1:8787（另开终端）
node test/smoke.mjs               # 全套冒烟：登录/限流口径、CSV、同步去重、壳输出、订阅轮换、SSRF 拦截、页面标记
npm run dry-run                   # wrangler 打包干跑验证
```

测试数据全为虚构（`测试片目101-105`、example 域名、本地假上游），不代表任何真实站点。`.dev.vars`/`.wrangler/` 在 `.gitignore` 内，禁止提交。

## 合规与仓库卫生

- 代码仓库已公开：里面只有代码和虚构测试数据，零内置源。Fork 后部署的实例数据只存你自己的 D1；不 commit 原始 CSV、同步得到的目录数据、`ADMIN_TOKEN` 或任何凭据。改自己 Fork 前先按下面自查：
  `grep -RInE "<你的原始CSV文件名>|<任一真实源名>|<本地测试口令前缀>|<你的邮箱本地部分>" --exclude-dir=node_modules --exclude-dir=.wrangler --exclude=.dev.vars .`（尖括号里的内容在本地替换成真实值再跑，不要把真实值写回仓库）
  期望无命中（`.dev.vars.example` 只有占位符）。
- 平台规则逐条对照（GitHub ToS/AUP、Cloudflare Self-Serve Agreement/abuse 口径）、官方链接与核对日期、未知项与降级设计，见随附方案文档合规章节。部署实例只供个人自用、低风险使用不豁免既有红线；不要宣称已通过平台审核。
- 站名常量在 `src/index.js` 顶部 `SITE_NAME`（默认「个人影视目录」），改名只改这一处。
