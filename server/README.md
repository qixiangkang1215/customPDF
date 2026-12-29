# 纸屿 PDF API

[前后台一起启动](../README.md#本机启动) · [新服务器部署和客户端分发](../DEPLOYMENT.md) · [故障排查](../DEPLOYMENT.md#故障排查)

## 当前项目

未指定 API 地址且本机存在 `server/.private/database.json` 时，Electron 在第一次请求时启动独立的 API 进程，监听回环地址的随机端口，退出程序后关闭。当前项目通过 Windows DPAPI 保护应用账号密码，按当前 Windows 用户解密。MySQL 使用服务器专用 CA 验证证书链，自动签发的证书不包含主机 IP，当前连接未校验证书中的主机名。数据库账号限制为配置时的出口 IP。更换网络出口、Windows 用户或服务器证书后需要重新配置。不要复制或分发私有目录。

## 在本机启动和查看日志

| 当前目录 | 启动独立后台 | 启动 Electron 前台 |
| --- | --- | --- |
| 项目根目录 | `npm.cmd run api` 或 `.\start-api.cmd` | `npm.cmd start` |
| `server` 目录 | `npm.cmd start` 或 `node index.mjs` | 在另一个终端回到根目录启动 |

前台要连接独立后台时，先在启动前台的终端设置 `$env:ZHIYU_API_URL = 'http://127.0.0.1:17327/api/v1'`。同一个端口只启动一个后台进程。

在项目根目录双击 `start-api.cmd`，或在 PowerShell 执行以下命令。

```powershell
Set-Location 'D:\个人项目\CutomPdf'
.\start-api.cmd
```

服务默认监听 `http://127.0.0.1:17327/api/v1`，按 Ctrl+C 停止。首次运行请完成[密钥与草稿迁移](#密钥与草稿迁移)。缺少密钥、无法访问数据库或草稿密钥标识不匹配时，新版 API 会拒绝启动。启动后可随时复查。

```powershell
Invoke-RestMethod 'http://127.0.0.1:17327/api/v1/health'
```

独立启动的窗口只显示本进程的请求。双击根目录的 `watch-api.cmd` 可以同时看到独立后台和客户端自动启动的后台，显示当天最近 40 行并继续跟踪。没有当天日志时会等待首次写入，跨天后重新打开即可。关闭日志窗口不影响服务。日志按本机日期写到 `server/logs/api-YYYY-MM-DD.log`，由本机自行归档清理。请求记录包括时间、级别、进程号、端口、方法、已知接口路径、状态码和耗时。499 表示响应完成前连接已关闭。日志不保存查询参数、请求头、请求体或响应正文。

默认配置下，客户端自动启动的后台使用随机端口。要让客户端的请求直接显示在独立后台的终端中，先保存文件并完全退出客户端，保持后台运行，在项目根目录的另一个 PowerShell 窗口执行以下命令。该设置仅影响当前终端及其启动的程序。

```powershell
$env:ZHIYU_API_URL = 'http://127.0.0.1:17327/api/v1'
& '.\release\纸屿 PDF\纸屿 PDF.exe'
```

## 独立部署

可直接参考[服务器部署步骤](../DEPLOYMENT.md#部署后台)，其中包括上传文件清单、数据库配置、长期运行和 HTTPS 反向代理示例。下面列出数据库权限和接口约定。

1. 在 API 主机安装 Node.js 22.13 或更新版本。只复制 `server` 的源码及两个 npm 清单，在该目录执行 `npm ci --omit=dev`。
2. 由管理员执行 [schema.sql](../database/schema.sql)，新建数据库或为旧库补建缺少的表。本项目的库已包含八张表。配置专用数据库账号，限制来源地址并要求 TLS。账号需要下表中的权限。

| 表 | 所需权限 |
| --- | --- |
| users | SELECT、INSERT、UPDATE（password_hash、password_salt、password_scheme） |
| user_profiles、user_preferences | SELECT、INSERT、UPDATE |
| user_sessions | SELECT、INSERT、DELETE |
| login_logs | SELECT、INSERT、UPDATE（session_hash、logout_at、end_reason） |
| pdf_files、pdf_drafts | SELECT、INSERT、UPDATE、DELETE |
| app_versions | SELECT |

   旧版若将 `user_sessions.token_hash` 和 `login_logs.session_hash` 存为 `BINARY(32)`，先停止旧版 API，备份后执行一次 [会话摘要迁移脚本](../database/migrate-session-hex.sql)。已使用 `CHAR(64)` 的数据库无需执行。两列使用同一 SHA-256 摘要的小写十六进制文本，退出后会话行删除，登录日志仅清空关联摘要。

3. 在服务管理器中设置 `DB_USER`、`DB_PASSWORD`，以及 `DB_HOST` 或 `DB_SOCKET` 其中一项。Linux 同机部署可用 `DB_SOCKET` 指定 MySQL Unix 套接字的绝对路径。TCP 连接使用 `DB_HOST` 并验证证书和主机名，可选 `DB_PORT`（默认 3306）及 `DB_CA_FILE`（私有 CA 的 PEM 文件）。`DB_NAME` 默认 zhiyu_pdf，`PORT` 默认 17327。请勿把数据库密码放进前端配置或命令行参数。
4. 完成[密钥与草稿迁移](#密钥与草稿迁移)后，在 `server` 下执行 `npm start`，或从项目根目录执行 `npm run api`。检查 `http://127.0.0.1:17327/api/v1/health`。服务仅绑定回环地址。给多台电脑使用时，通过反向代理提供 HTTPS，透传路径与 Authorization 请求头。
5. 将 EXE 旁的 `api.json` 设置为下例格式，将示例地址替换为实际服务地址。打包前可在项目根目录同名文件中设置 `releaseBaseUrl`，脚本会将它写入便携版的 `baseUrl`。环境变量 `ZHIYU_API_URL` 的优先级更高。本机独立启动时也可使用 `http://127.0.0.1:17327/api/v1`。留空仅用于当前项目布局下自动启动配套后端。

```json
{"baseUrl":"https://api.example.org/api/v1"}
```

## 密钥与草稿迁移

在服务端的 `server` 目录内执行命令，使用与 API 相同的数据库环境和密钥路径。独立部署时把 `DRAFT_KEY_FILE` 设为源码目录之外的绝对路径。未指定时使用 `server/.private/draft.key`，仅适合独立开发库。只运行客户端的设备不要复制此密钥。

1. 停止所有连接该库的旧 API。备份并验证数据库、配置和旧程序。升级已加密的库时必须使用配套密钥。
2. 仅在首次初始化未加密库时执行 `node draft-admin.mjs init`，创建 32 字节随机密钥，已存在时拒绝覆盖。指定外部路径时先创建父目录并限制访问。Linux 建议 root 持有文件，服务组只读，文件权限 0440，目录 0750。Windows 用 ACL 限制访问。单独安全备份密钥，建议再存入独立的离线保管库。密钥遗失后无法恢复加密内容。
3. 旧库升级执行 `node draft-admin.mjs migrate`。逐份加密、回读解密并比对 PDF 和编辑状态，保留原修订号与暂存时间。整批在一个事务中执行，失败会回滚，可再次执行。大库先预留数据库事务日志空间与停机窗口。已有密文只验证，不会重复加密。
4. 执行 `node draft-admin.mjs verify`，确认校验通过后再启动新版 API。线上读取不接受明文降级。回退旧版 API 需要配套的迁移前数据库。请勿覆盖迁移后的新增数据。

保持原有 MySQL 表结构。PDF 正文与编辑状态使用 AES-256-GCM 加密，单次保存使用新的 12 字节随机 IV 和 16 字节认证标签。用户 ID、草稿 ID、修订号、文件名、页码及大小参与完整性校验。列表元数据保持可读，服务端可解密，客户端本地缓存不受此机制保护。默认每个账号最多 100 份、总计 1024 MiB，按 PDF 字节数加数据库中的编辑状态 JSON 存储大小计算。可通过 `DRAFT_MAX_COUNT` 和 `DRAFT_QUOTA_MIB` 调整。超额写入会回滚，返回 413，仍可读取和删除。旧数据不会因超限被自动清除。

## 注册与登录限制

- 保留开放注册。每个 IP 滚动 1 小时内最多 10 次注册请求，滚动 24 小时内默认最多 3 次成功注册，可设置 `REGISTRATIONS_PER_DAY`。
- 同一 IP 的登录和改密请求共用每分钟 30 次的额度。一个账号在 15 分钟内连续 5 次密码验证失败，从第 5 次失败开始暂停登录 15 分钟。暂停期间的请求不会延长锁定，成功登录打断连续失败记录。
- 超限返回 HTTP 429 及等待秒数 `Retry-After`。成功注册和账号锁定基于 MySQL 登录记录，清理日志请至少保留最近 24 小时。短时 IP 窗口和同 IP 注册互斥由当前进程维护，适合单实例部署。扩展到多实例前需共享这些计数和锁。
- 默认按连接对端限流。本机 Nginx 必须设置 `proxy_set_header X-Real-IP $remote_addr;` 覆盖外部同名头，再启用 `TRUST_LOCAL_PROXY=1`。仅信任回环连接传来的单个合法 IP。若机器上有不可信的本地进程，应另行隔离代理和 API。

## 接口

以下路径相对于 `/api/v1`。除上传草稿外，写操作使用 `application/json`，请求体最大 16 KiB。注册与登录成功返回 `{token,user}`，后续请求使用 `Authorization: Bearer <token>`。主进程只在内存中保留令牌，数据库存储摘要，会话有效期 7 天。改密后所有旧令牌失效，返回新的令牌。错误响应使用 `{error}`。

| 方法 | 路径 | 参数或结果 |
| --- | --- | --- |
| GET | /health | 检查数据库可用性 |
| POST | /auth/register | username、password，可附带 name、email、phone、color 用于迁移 |
| POST | /auth/login | username、password |
| POST | /auth/logout | 空对象，撤销当前会话 |
| GET | /me | 返回当前账号、个人信息和偏好 |
| GET | /me/login-logs | 当前账号最近 100 条登录记录，包含 username、ip、status、source、loginTime、logoutTime、endReason |
| GET | /files | 可选 view 为 all、recent、favorites 或 edited，q 为文件名片段，offset 为非负整数。返回 files 和 more，每页最多 200 条 |
| POST | /files/open | id、name、bytes、pages。新建记录或更新最近打开时间，保留已有收藏和编辑信息 |
| POST | /files/edit | id。更新原文件最近编辑时间并累计编辑次数 |
| PUT | /files/favorite | id、star 布尔值。首次收藏未打开的文件时同时传 name、bytes、pages |
| DELETE | /files | JSON 请求体包含 id，移除本账号指定的文件记录 |
| DELETE | /files/history | 空 JSON 对象，清除打开和编辑历史，保留收藏 |
| POST | /files/import | id、name、bytes、pages、star、time，导入旧记录，已有记录不覆盖 |
| GET | /drafts | 当前账号的草稿摘要 drafts，按最近暂存时间排序 |
| GET | /drafts/content?id=草稿UUID | 返回完整草稿，其他账号或已删除的草稿返回 404 |
| PUT | /drafts | 上传完整草稿，首次省略 base，更新时传入上次的 revision 作为 base |
| DELETE | /drafts | JSON 包含 id、revision，可带尚未同步的本机草稿的 base，版本冲突返回 409 |
| PUT | /me/profile | name、email、phone、color（0 至 4） |
| PUT | /me/password | oldPassword、password |
| PATCH | /me/preferences | mode（edit 或 parse）、keep（布尔值）、skippedVersion（最新版本号或 null）中至少一个 |
| GET | /releases/latest | 公开接口，返回已发布的最高版本 version、notes、url。无已发布版本时返回 404 |

完整草稿使用 `application/octet-stream`，上传需提供 Content-Length。首行为 UTF-8 JSON，包含 id、revision（均为 UUID）、可选 base、name、pages、page、bytes 和 state（zoom、可选 fileId 和 pending）。单个 LF 后紧跟原始 PDF。编辑信息最大 2 MiB，PDF 最大 128 MiB。部署时请为反向代理请求体和 MySQL 的 max_allowed_packet 预留足够空间，例如 160 MiB。旧版覆盖更新返回 409，桌面端会另存一份。请限制数据库及备份访问权限。

账号按 UUID 关联各表，接口从会话确定账号。文件 id 是本机生成的 UUID 或内置示例标识 sample0 至 sample2。每条记录的 time 和 edited 分别是最近打开、最近编辑时间，edits 是编辑次数。时间用 Unix 毫秒表示。文件名搜索按字面匹配，百分号和下划线没有通配含义。关闭记录会清除打开和编辑历史，保留收藏和草稿。只有主动暂存才上传 PDF 和编辑内容，文件路径留在本机。更新记录由具备发布权限的管理员写入，详见[版本与更新](../README.md#版本与更新)。

登录成功、密码验证失败及成功注册的自动登录会写入 login_logs。退出时清除关联摘要并记录结束时间，日志行会保留。endReason 为 logout、password_changed 或 expired，用于区分主动退出、其他会话改密失效和自然过期。强制关闭或断网后，过期清理任务按到期时间标记。旧版本的会话没有对应审计记录。使用 [check-data.sql](../database/check-data.sql) 可核对统计、登录和文件信息。

从项目根目录执行 `npm run test:security --prefix server` 可在不连接 MySQL 的情况下运行安全测试。从项目根目录运行 `npm test --prefix server` 可在配置好的 MySQL 上验证 API。需要至少一条已发布版本。测试使用独立事务，完成后回滚并确认没有留下测试账号。根目录的 `npm test` 使用隔离的模拟 API 进行桌面端回归测试。
