# zxys-collect（个人影视采集站）

自己用的影视目录采集站，跑在 Cloudflare 免费档（Worker + D1）。采集你自己加的源，输出给播放器导入。零内置源，口令不进仓库。

## 部署就三步

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/as836000/zxys-collect)

1. 点上面按钮，登录 Cloudflare 和 GitHub，一路点 Deploy。D1 数据库、建表、定时任务都自动配好。
2. 向导里填 `ADMIN_TOKEN`：自己起一个长口令，就是以后登录后台的密码。
3. 部署完打开给你的网址，输口令进后台 → 加源 → 复制订阅链接导入播放器。完事。

仓库现在是公开的，按钮谁都能用；仓库里不带任何口令、真实源和采集数据（提交前仍按文末「仓库卫生」自查）。

手动部署（不用按钮）：

```bash
npm install
npx wrangler login
npx wrangler d1 create zxys-collect   # 把输出的 database_id 填进 wrangler.toml
npm run deploy                        # 自动建表 + 部署
npx wrangler secret put ADMIN_TOKEN   # 设后台口令
```

下面是细节，部署不用看。

---

## 边界（必须知道的红线）

- **只存元数据和接口返回的地址字段，不下载、不托管视频文件**；播放由播放器壳按地址完成，海报不经 Worker 代理（浏览器直连上游地址，失败显示占位）。
- **个人自用，不对外公开**：全站登录保护（网页口令会话 + 壳订阅令牌），没有注册、访客浏览、分享链接；页面带 `noindex/nofollow` 与 `X-Robots-Tag: noindex`，不生成公开 sitemap，`robots.txt` 全站拒绝。
- **只接你有权使用的采集接口**；不绕过登录、付费墙或 DRM，不抓网页正文里的视频流。新增源须在后台勾选权利确认并留痕。
- **零内置第三方源**：仓库不带任何真实源种子、不带你的 CSV 原件、不带同步数据、不带任何口令。你的收藏表只在部署后登录后台自己导入。
- 直播走 `/config.json` 订阅里的 lives，只留凤凰 + 中央 + 广东地方台（凤凰排最前、中央次之、广东最后），每台第一条线走本站域名转发、其余直连作备用。
- 同步守源站规则：可识别 UA、限速退避、单源顺序拉取、Cron 分片错峰；违规源后台停用即下架。

## 架构

```text
GitHub 公开仓库（代码 src/ 下 ES 模块、migrations、README、本地测试；模块表见下「代码结构」）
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
 ├─ settings  订阅令牌哈希 sub_token_hash + 加密的令牌明文 sub_token_plain（AES-GCM）、口令哈希、D1 用量账 d1_usage_v1 等
 ├─ login_attempts 登录失败时间（限流）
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
- 多源合并后源内 ID 可能撞号，输出 `vod_id` 用纯数字（老播放器把复合 id 读成 0 拿不到播放地址），详情兼容旧复合值。
- `class[]` 由条目中实际出现的分类归纳；`type_id` 缺失时回退分类名作筛选键。
- 订阅适配（什么壳都能配，后台「订阅链接」五条分开列）：TVBox 壳（OK影视/影视仓/猫影视等）批量导入填 `/config.json?tk=…`（点播+直播）；手动加单个源填 `/api.php/provide/vod/?tk=…`（MacCMS JSON，分类 type_id 为数字，videolist 带 ids 也出详情播放地址）；只认 XML 的老壳（type 0）填 `/api.php/provide/vod/at/xml/?tk=…`；直播 txt 填 `/live.txt?tk=…`、只认 m3u 的填 `/live.m3u?tk=…`。别名 `/config`、`/tvbox.json`、`/live.m3u8`、`/provide/vod/`、`/api/vod`、`/api/catalog`、带 `ac` 的任意路径同走一套输出。
- 令牌参数名用 `tk`（兼容 `token`）；校验用 D1 里的 SHA-256 哈希，明文 AES-GCM 加密后另存一份供本人在后台回看复制。重置后旧令牌**约 1 分钟内**全部失效（各 isolate 的哈希缓存 60 秒）。校验失败回 401。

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

- 管理口令初始值从 Worker secret `ADMIN_TOKEN` 读取；登录后台可在「修改管理口令」改成好记的口令（至少 6 位，D1 `settings.admin_password_hash` 存 PBKDF2-SHA256 加盐哈希 `pbkdf2$100000$盐$哈希`；旧版无盐 SHA-256 哈希照认，登录一次自动升级）。改后网页登录只认新口令；**其它设备上的登录全部失效**，改口令的这个页面当场换新会话不用重登；管理 API 的 Bearer 仍认 `ADMIN_TOKEN`。若免费档登录报 CPU 超限（错误 1102），可加变量 `PASSWORD_PBKDF2_ITER`（如 50000）调低新哈希的迭代数。未配置 secret 时登录与管理接口直接拒绝（fail-closed，503）。仓库与聊天里没有明文口令，不要在聊天里发任何密码。
- 网页登录：`POST /api/auth/login` 验口令 -> 发 **HttpOnly + Secure + SameSite=Lax 会话 Cookie（7 天）**，口令不落浏览器存储；登录失败按 IP 限流（5 分钟 5 次后短暂拒绝，另建议在 CF 侧叠加 WAF 限流规则）；退出登录清 Cookie。管理 API 同时接受 `Authorization: Bearer <ADMIN_TOKEN>` 方便 curl。
- 订阅令牌：32 字节随机 hex，SHA-256 哈希存 `settings` 表，明文用 `ADMIN_TOKEN` 派生的密钥 AES-GCM 加密另存（旧版明文行首次读到时自动改存密文，链接不变）；生成/重置在后台「我的订阅」，重置需二次确认，旧令牌约 1 分钟内失效。换了 `ADMIN_TOKEN` 后旧密文解不开，后台不再回显链接（订阅照常能用），重置一次即可。
- 直播分片代理同样手动跟随重定向（最多 3 跳）且每跳重验地址。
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
5. 任务、日志和网页资料可在后台查看。Cron 采集 6 小时一轮，并按来源更新周期复查已采集页面。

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

官方额度（2027-01-02 核对 <https://developers.cloudflare.com/d1/platform/pricing/>）：D1 读 500 万行/天、写 10 万行/天（UTC 0 点重置）、账号总存储 5 GB、单库 500 MB；Workers 10 万请求/天、Cron 5 个/账号。

- Cron 每 30 分钟醒一次：采集同步 + 网页维护 + 计数刷新每 6 小时一轮；二字组回填与播放检测各每 2 小时一轮（错开）；奇数轮刷新直播表。
- **D1 护栏**：每条语句的 `meta.rows_read/rows_written` 都记账，当天累计到读或写上限的 70% 时，可选后台活（搜不到补采、搜索自动采网页、回填、播放检测、网页维护）自动停，看片/搜索/订阅永不拦。当天用量看 `GET /api/admin/d1-usage`（Bearer 或后台会话）。升级付费档可设变量 `D1_DAILY_READ_LIMIT` / `D1_DAILY_WRITE_LIMIT` 放宽。
- 各路径读写估算、实测单价和还能省的地方见 [docs/D1-budget.md](docs/D1-budget.md)。写是紧的那头，大头是搜新词带来的入库。

## 上线后检查

打开 `/health` 返回 ok；未登录打开首页跳登录页；登录后台能加源；复制订阅链接导入播放器能出列表、能播一集，就成了。
## 本地测试

```bash
npm install
cp .dev.vars.example .dev.vars   # 填本地测试口令，并加 ALLOW_LOCAL_UPSTREAM=1
npx wrangler d1 migrations apply zxys-collect --local
npm run mock                      # 假上游 127.0.0.1:8788（虚构数据，另开终端）
npm run dev                       # 本地 Worker 127.0.0.1:8787（另开终端）
npm test                          # 全部模块 + pan 的 JavaScript 语法检查
node test/smoke.mjs               # 原系统冒烟：登录/限流口径、CSV、同步去重、壳输出、订阅轮换、SSRF 拦截、页面标记
npm run dry-run                   # wrangler 打包干跑验证
```

或者一条命令全自动（迁移、假上游、本地 Worker、冒烟、收尾都包了，GitHub Actions 也跑这个）：`bash test/run-smoke.sh`。
每个 PR 和非 main 分支推送会自动跑 `.github/workflows/smoke.yml`（只本地跑，不部署）。

测试数据全为虚构（`测试片目101-105`、example 域名、本地假上游），不代表任何真实站点。`.dev.vars`/`.wrangler/` 在 `.gitignore` 内，禁止提交。

## 合规与仓库卫生

- 仓库已公开：不 commit 原始 CSV、同步得到的目录数据、`ADMIN_TOKEN`、`PAN_SIGN_KEY` 或任何凭据。提交前自查示例：
  `grep -RInE "<你的原始CSV文件名>|<任一真实源名>|<本地测试口令前缀>|<你的邮箱本地部分>" --exclude-dir=node_modules --exclude-dir=.wrangler --exclude=.dev.vars .`（尖括号里的内容在本地替换成真实值再跑，不要把真实值写回仓库）
  期望无命中（`.dev.vars.example` 只有占位符）。
- 平台规则逐条对照（GitHub ToS/AUP、Cloudflare Self-Serve Agreement/abuse 口径）、官方链接与核对日期、未知项与降级设计，见随附方案文档合规章节。个人非公开使用只降低分发风险，不豁免既有红线；不要宣称已通过平台审核。
- 站名常量在 `src/util.js` 顶部 `SITE_NAME`（默认「个人影视目录」），改名只改这一处。

## 代码结构

`wrangler.toml` 的入口仍是 `src/index.js`，wrangler 部署时自动把 import 打包成一个文件。

| 文件 | 管什么 |
|---|---|
| `src/index.js` | 路由入口（fetch / scheduled）、登录登出 |
| `src/util.js` | 站点常量（`SITE_NAME`）、json/html 响应、小工具 |
| `src/auth.js` | 会话 Cookie、管理口令（PBKDF2）、登录限流、订阅令牌校验与加密存储 |
| `src/d1guard.js` | D1 行读写计量、每日用量账、70% 护栏 |
| `src/scheduled.js` | Cron 每 30 分钟的槽位分派 |
| `src/live.js` | 直播列表抓取/过滤/排序、代理、探活 |
| `src/tvbox-config.js` | `/config.json`（TVBox 订阅）与音乐音源 |
| `src/cms.js` | MacCMS JSON/XML 输出 |
| `src/catalog/model.js` | 分类、片名规整、潮剧判断、排序与输出字段 |
| `src/catalog/queries.js` | 列表/搜索/分类计数、二字组索引与回填 |
| `src/catalog/web-merge.js` | 网页资料合并进条目、匹配 |
| `src/catalog/detail.js` | 详情解析、同名多源合线 |
| `src/upstream.js` | SSRF 校验、上游拉取、字段归一 |
| `src/sync.js` | 入库、上游搜索透传、定时同步 |
| `src/playcheck.js` | 播放源检测 |
| `src/playback.js` | m3u8 签名代理、广告分片过滤、播放地址改写 |
| `src/pan-client.js` | 调网盘解析 Worker 的客户端 |
| `src/web/*.js` | 网页/平台/网盘搜索采集、网页播放线、采集任务队列 |
| `src/admin.js` | 管理 API、CSV 导入 |
| `src/ui/pages.js` | 登录页、前台、后台的 HTML |
| `pan/index.js` | 独立的网盘解析 Worker（见下） |

## 网盘解析 Worker（pan/，可选）

`pan/index.js` 是另一个独立 Worker（阿里云盘/夸克分享解析）：在它的后台扫码绑定你自己的网盘账号，凭证只存它自己的 KV；采集站把分享链接交给它换成签名播放地址。不用网盘线路可以不部署，采集站照常工作。

部署：

```bash
cd pan
cp wrangler.toml.example wrangler.toml
npx wrangler kv namespace create PAN_KV        # 把输出的 id 填进 wrangler.toml
npx wrangler deploy                            # 记下分配的网址，例如 https://zxys-pan.<你的子域>.workers.dev
npx wrangler secret put PAN_SIGN_KEY           # 自己起一个长随机串
```

两个 Worker 要配对的变量：

| Worker | 名称 | 类型 | 说明 |
|---|---|---|---|
| 采集站 zxys-collect | `ADMIN_TOKEN` | secret | 后台口令（必填） |
| 采集站 zxys-collect | `PAN_BASE_URL` | 变量 | 网盘 Worker 的网址，不带结尾斜杠 |
| 采集站 zxys-collect | `PAN_SIGN_KEY` | secret | 与网盘 Worker 的**完全一致** |
| 网盘 zxys-pan | `PAN_SIGN_KEY` | secret | 签名播放/列表/后台入口链接 |
| 网盘 zxys-pan | `PAN_KV` | KV 绑定 | 存网盘凭证与转存记录 |

采集站后台「我的订阅」里会出现「网盘解析」入口链接（1 小时有效签名）；点进去后网盘 Worker 把签名换成 Cookie 并跳回干净的 `/admin`，地址栏不留签名。采集站的 Workers Builds 连仓部署的是根目录的采集站（按根目录 wrangler.toml），不会自动部署 `pan/`；`pan/` 改了要按上面手动 `npx wrangler deploy` 一次。

## 数据库迁移

新增迁移后要在远程库执行一次：`npx wrangler d1 migrations apply zxys-collect --remote`（`npm run deploy` 会自动做；若 Cloudflare Workers Builds 的部署命令只是 `wrangler deploy`，需要手动跑）。迁移 `0017` 只改二字组触发器（改片名/删条目不再全表扫），不跑也不影响功能，只是省不下那部分 D1 读。

**迁移 `0018`（测速列 `speed_kbps`）必须先于代码上线执行**：新代码的列表/搜索/详情查询都用到这一列，没建列会直接报错。合并到 main 之前先跑一次 `npx wrangler d1 migrations apply zxys-collect --remote`（或用 `npm run deploy` 部署）。

---

作者指导，纯 AI 操作完成，有问题问它。
