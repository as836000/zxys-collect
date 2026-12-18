# zxys-collect 2.0（个人影视目录 + 网页资料采集）

个人自用的影视目录采集站：保留原有 MacCMS / 通用 JSON 接口采集，并新增网页公开影视资料采集、批量网址导入、关键词搜索模板、任务队列、采集日志与自动复查。定时从**你自行配置且有权使用的接口**拉取目录元数据（片名、海报、分类、年份、简介、线路与集数地址等字段），去重存入 Cloudflare D1，再输出与播放器壳 [zxys-multiplatform](https://github.com/as836000/zxys-multiplatform) 兼容的 MacCMS provide 接口。壳里导入本站带令牌的地址即可浏览搜索播放。

## 边界（必须知道的红线）

- **只存元数据和接口返回的地址字段，不下载、不托管、不代理任何视频文件**；播放由播放器壳按地址完成，海报不经 Worker 代理（浏览器直连上游地址，失败显示占位）。
- **个人自用，不对外公开**：全站登录保护（网页口令会话 + 壳订阅令牌），没有注册、访客浏览、分享链接；页面带 `noindex/nofollow` 与 `X-Robots-Tag: noindex`，不生成公开 sitemap，`robots.txt` 全站拒绝。
- **只接你有权使用的采集接口**；不绕过登录、付费墙或 DRM，不抓网页正文里的视频流。新增源须在后台勾选权利确认并留痕。
- **零内置第三方源**：仓库不带任何真实源种子、不带你的 CSV 原件、不带同步数据、不带任何口令。你的收藏表只在部署后登录后台自己导入。
- 直播 v1 只预留类型位（`kind=live` + 后台空状态页），不内置来路不明的节目流、不做代理转发；等站长提供旧直播订阅样例（m3u/txt）并对齐壳的直播导入格式后再做。
- 同步守源站规则：可识别 UA、限速退避、单源顺序拉取、Cron 分片错峰；页面底部与后台设置预留权利方投诉/下架联系（部署时填真实邮箱），违规源后台停用即下架。

## 架构

```text
GitHub private 仓库（代码 src/index.js 单文件 Worker、migrations、README、本地测试）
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

- 管理口令初始值从 Worker secret `ADMIN_TOKEN` 读取；登录后台可在「修改管理口令」改成好记的口令（至少 6 位，D1 `settings.admin_password_hash` 只存 SHA-256 哈希，改后网页登录只认新口令、旧口令失效，当前会话不踢；管理 API 的 Bearer 仍认 `ADMIN_TOKEN`）。未配置 secret 时登录与管理接口直接拒绝（fail-closed，503）。仓库与聊天里没有明文口令，不要在聊天里发任何密码。
- 网页登录：`POST /api/auth/login` 验口令 -> 发 **HttpOnly + Secure + SameSite=Lax 会话 Cookie（7 天）**，口令不落浏览器存储；登录失败按 IP 限流（5 分钟 5 次后短暂拒绝，另建议在 CF 侧叠加 WAF 限流规则）；退出登录清 Cookie。管理 API 同时接受 `Authorization: Bearer <ADMIN_TOKEN>` 方便 curl。
- 订阅令牌：32 字节随机 hex，SHA-256 哈希存 `settings` 表；生成/重置在后台「我的订阅」，重置需二次确认，明文只回一次。
- **SSRF/allowlist**：Worker 只会请求管理员在后台配置过的源地址（访客没有任何输入 URL 可抓取/测活/代理的口）。校验规则：仅 http/https、无账号密码；拦截环回/内网/链路本地/保留地址字面量与 `localhost`/`*.local`；手动跟随重定向（最多 3 跳）且每跳重验；响应体上限 2MB；超时 12 秒。局限：纯 DNS 主机名在 Worker 层无法预解析核验 IP，残余 DNS 重绑风险靠「仅管理员可配置」收口——不要把源配置权给不可信的人。本地测试可用 `ALLOW_LOCAL_UPSTREAM=1` 放行环回假上游，**生产环境禁止设置这个变量**。
- 删除来源需二次确认；页面不回显口令与令牌明文。

## CSV 导入

后台「CSV 批量导入」：表头 `序号,资源名称,类型,地址,状态`；每行截取第一段 http(s) 地址并去掉重复的括号尾缀；无可用地址的行跳过并逐行回显（不编造补全）；按清洗后地址去重（文件内 + 库内）；按路径自动分类建源；导入时间记入 `rights_confirmed_at`（导入动作本身即权利确认，界面有明确提示）；响应回显导入/跳过/重复数与 `by_kind`。原始 CSV 只在后台导入，**不要 commit 进仓库**；仓库测试夹具只有虚构的本地假地址示例行。

## 2.0 网页采集功能

新增数据库迁移 `0003_web_collection.sql`，首次升级时务必执行全部迁移（旧库只执行新增的 0003）：

```bash
npx wrangler d1 migrations apply zxys-collect --remote
```

后台 `/admin` 新增「2.0 网页影视资料采集」区域：

1. 添加网站名称和网站主页，例如你正常浏览时使用的爱奇艺/腾讯视频网站主页；
2. 可填写该网站公开搜索页 URL 模板，模板占位符为 `{keyword}` 和 `{page}`。不同站点搜索 URL 结构不同，需要按浏览器地址栏里实际可访问的搜索 URL 填写；
3. 每行粘贴一个详情页 URL，最多 100 条，批量导入；也可以提交关键词搜索任务；
4. 网页库保存标题、简介、海报、网站名、年份、导演、演员、时长、评分（页面实际公开提供时才会有）；重复网址会更新，不重复建条目；
5. 任务、日志和网页资料可在后台查看。Cron 每 30 分钟处理少量待办任务，并按来源更新周期复查已采集页面。

采集器先读取 Open Graph / Twitter meta / JSON-LD / HTML title 等公开页面元数据。网站改版、页面仅由复杂脚本动态渲染、需要登录态才能看到的内容，可能无法提取；这类情况可继续使用你已经登录后复制出的详情页 URL，但 Worker 端不会继承你浏览器的登录 Cookie。爱奇艺、腾讯视频等没有提供给你的官方 API 凭据或接口文档时，不能保证自动搜索结果或完整字段稳定可用。

**网页资料已合并进播放器壳输出。** 网页采集只保存公开影视资料，不从网页提取视频流、不绕会员/登录/DRM；输出时按规范化片名+季数+年份与 MacCMS 条目匹配：匹配上的用网页海报（更大优先）/简介/演员导演/评分补全条目，不冲播放地址；未匹配的以 `web:<id>` 进首页与搜索，点开详情时现去 MacCMS 上游按片名搜索找可播条目并记下匹配（迁移 `0004_web_match.sql`），找不到返回资料本身并标「暂无播放源」。成人/伦理/三级/色情/情色硬排除在网页入库与 App 输出两侧都生效。

新增管理 API（均需后台会话或 Bearer 管理口令）：

- `GET/POST /api/admin/web-sources`：网页来源列表 / 新增；新增 JSON 字段 `name`、`base_url`、`site_key`、`search_url_template`、`rights_confirmed:true`。
- `PATCH/DELETE /api/admin/web-sources/{id}`：停用/启用或删除网页来源。
- `POST /api/admin/web-import`：JSON `{ "source_id": 1, "urls": ["https://..."] }`。
- `POST /api/admin/web-search`：JSON `{ "source_id": 1, "keyword": "关键词" }`。
- `GET /api/admin/web-items?q=关键词&limit=50`：查询网页资料库。
- `GET /api/admin/web-tasks`、`GET /api/admin/web-logs`：任务和日志。

任务处理受 Worker 执行时限、站点访问规则、网页大小（2MB）和每批数量限制。若站点拒绝自动访问、返回验证码或登录墙，系统会记录失败，不尝试规避。

## Cloudflare 免费档与 Cron 分片

已按官方文档核对（2026-12-17 查，见方案文档合规章节链接）：Workers 100k 请求/日、单请求子请求 50、Cron 5 个/账号；D1 读 500 万行/日、写 10 万行/日、单库 500MB。

- Cron 每 30 分钟一轮，但**分片轮转**：每轮按时间片取 10 个启用源顺序同步（2 页/源 = 20 子请求，低于 50 上限），36 个源约 4 轮（约 2 小时）覆盖完，避免 36 源齐射。
- 写入量：36 源 × 2 页 × 约 20 条 ×（48 轮 ÷ 4 轮覆盖 ≈ 12 次/日/源）≈ 17k 行/日量级（以实际页大小为准），远离 10 万上限；上线后看 D1 指标再调。

## 上线步骤（Cloudflare 部分须账号本人操作）

1. 在 GitHub 建 **private** 仓库 `zxys-collect` 并推送本目录代码（保持 private；`wrangler.toml` 里 `database_id` 还是占位零值这一步先不改）。
2. Cloudflare 控制台建 D1 数据库 `zxys-collect`，把真实 `database_id` 填进仓库 `wrangler.toml` 提交（只填 ID，不填任何口令）。
3. Workers Builds 连接这个 GitHub 仓库并授权部署（保持默认构建/部署命令；`wrangler.toml` 已配好入口与 Cron）。
4. 给 Worker 加 secret：`ADMIN_TOKEN` = 自己起的长口令（不要写进仓库/聊天）。
5. 在 `src/index.js` 顶部把 `COMPLAINT_EMAIL` 填成真实投诉联系邮箱并提交（留空只显示占位提示）。
6. 确认 Cron 触发器 `*/30 * * * *` 生效。Cloudflare Access 可选附加（见方案文档），应用自身登录+令牌必须独立可用。
7. 部署后打开站点 -> 登录页输口令 -> 后台「我的订阅」生成令牌并复制导入地址 -> 导入你的 CSV -> 先手动同步 1 个标准源小页验证 -> 壳里导入带令牌地址验浏览/搜索/播一集。

上线后验活清单：`/health` 返回 ok 且 `db:true`；未登录访问 `/` 跳登录；登录后前台能搜到条目；后台概览数字与源数对得上；`ac=list` 有分类；`ac=videolist&wd=…&tk=…` 有结果；`ac=detail&ids=<任一vod_id>&tk=…` 有播放字段；壳内导入播放一集成功；Cron 到点 `sync_logs` 新增且各源状态正常。**没有真实可访问地址前，不要宣称已上线。**

## 本地测试

```bash
npm install
cp .dev.vars.example .dev.vars   # 填本地测试口令，并加 ALLOW_LOCAL_UPSTREAM=1
npx wrangler d1 migrations apply zxys-collect --local
npm run mock                      # 假上游 127.0.0.1:8788（虚构数据，另开终端）
npm run dev                       # 本地 Worker 127.0.0.1:8787（另开终端）
node --check src/index.js         # JavaScript 语法检查
node test/smoke.mjs               # 原系统冒烟：登录/限流口径、CSV、同步去重、壳输出、订阅轮换、SSRF 拦截、页面标记
npm run dry-run                   # wrangler 打包干跑验证
```

测试数据全为虚构（`测试片目101-105`、example 域名、本地假上游），不代表任何真实站点。`.dev.vars`/`.wrangler/` 在 `.gitignore` 内，禁止提交。

## 合规与仓库卫生

- 仓库保持 **private** 起步；不 commit 原始 CSV、同步得到的目录数据、`ADMIN_TOKEN` 或任何凭据。公开前须做脱敏与合规复查（见方案文档）。提交前自查示例：
  `grep -RInE "<你的原始CSV文件名>|<任一真实源名>|<本地测试口令前缀>|<你的邮箱本地部分>" --exclude-dir=node_modules --exclude-dir=.wrangler --exclude=.dev.vars .`（尖括号里的内容在本地替换成真实值再跑，不要把真实值写回仓库）
  期望无命中（`.dev.vars.example` 只有占位符）。
- 平台规则逐条对照（GitHub ToS/AUP、Cloudflare Self-Serve Agreement/abuse 口径）、官方链接与核对日期、未知项与降级设计，见随附方案文档合规章节。个人非公开使用只降低分发风险，不豁免既有红线；不要宣称已通过平台审核。
- 站名常量在 `src/index.js` 顶部 `SITE_NAME`（默认「个人影视目录」），改名只改这一处。
