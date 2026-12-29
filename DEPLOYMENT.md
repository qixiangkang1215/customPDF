# 纸屿 PDF 启动与部署指南

[当前电脑启动](#当前电脑启动) · [部署后台](#部署后台) · [配置外部访问](#配置外部访问) · [打包和分发前台](#打包和分发前台) · [验收和升级](#验收和升级) · [故障排查](#故障排查)

前台是 Windows Electron 桌面应用，后台是 Node.js API，数据存入 MySQL。多台电脑共用账号和草稿时，只需部署一套后台，每台电脑安装一份客户端。

```text
Windows 客户端 → HTTPS 域名 /api/v1 → 服务器反向代理 → Node.js API (127.0.0.1:17327) → MySQL
```

若只在当前项目电脑使用，请看第一节。部署到新服务器时，从第二节开始。下文的域名、目录和服务账号均为示例，使用时按实际环境替换。

## 当前电脑启动

项目根目录为 `D:\个人项目\CutomPdf`。从源码首次运行，请先按 [README 的本机启动步骤](README.md#本机启动)安装依赖。

| 用途 | 后台 | 前台 | 查看请求 |
| --- | --- | --- | --- |
| 直接使用现成程序 | 默认连接线上 API | 完整解压 7z 后双击 `纸屿 PDF.exe` | 服务器上的 API 日志 |
| 本机源码调试 | 根目录执行 `npm.cmd run api` | 新终端指定下方地址后执行 `npm.cmd start` | 后台终端或 `watch-api.cmd` |
| 连接已部署的远程 API | 由服务器运行 | 配置 HTTPS 地址后启动客户端 | 服务器上的 API 日志 |

**想在固定端口查看现成 EXE 的请求**，先退出客户端，再双击 `start-api.cmd`。看到「MySQL 连接正常」后打开 PowerShell 执行以下命令。

```powershell
Set-Location 'D:\个人项目\CutomPdf'
(Invoke-RestMethod 'http://127.0.0.1:17327/api/v1/health').ok
$env:ZHIYU_API_URL = 'http://127.0.0.1:17327/api/v1'
& '.\release\纸屿 PDF\纸屿 PDF.exe'
```

如果需要从源码启动，把最后一行换成 `npm.cmd start`。健康检查结果应为 `True`。结束时先退出前台，再在后台终端按 Ctrl+C。要在本窗口恢复使用配置文件，执行 `Remove-Item Env:ZHIYU_API_URL -ErrorAction SilentlyContinue` 后重新启动前台。

### 前台如何选择后台

1. 启动客户端的进程环境变量 `ZHIYU_API_URL` 优先。
2. 若未设置，源码运行读取项目根目录的 `api.json`，便携版读取 **EXE 同目录**的 `api.json`。两种方式都需要该文件存在且 JSON 格式正确。
3. 两处地址均为空且项目中存在 `server/.private/database.json` 时，客户端才会尝试自动启动项目内的 `server/index.mjs`。便携版从 EXE 所在目录向上两级寻找项目根目录。单独复制便携目录到其他电脑后，请配置独立后台地址。

地址应包含 `/api/v1`，不要附加 `/health`、查询参数、用户名或密码。仅 `127.0.0.1` 允许 HTTP，跨电脑必须用 HTTPS。修改地址后完全退出客户端再打开。仅再次双击 EXE 会唤起已有窗口。

## 部署后台

### 1. 准备数据库

**使用当前已有的远程库**，先确认新 API 主机的数据库账号、来源地址授权和 MySQL 证书。可在数据库管理工具中运行 [check-data.sql](database/check-data.sql) 核对八张表。已有库无需重建，已有数据应先备份。

**新建数据库**，使用 MySQL 8.0.16 或更高版本。由数据库管理员在 SQL 工具中执行 [schema.sql](database/schema.sql)。它会创建 `zhiyu_pdf` 和缺少的表。也可以进入 MySQL 命令行客户端后执行以下命令，路径指向运行 MySQL 客户端的电脑。

```sql
SOURCE D:/个人项目/CutomPdf/database/schema.sql
SHOW TABLES FROM zhiyu_pdf;
SELECT @@max_allowed_packet;
```

| 表 | 用途 |
| --- | --- |
| `users`、`user_profiles`、`user_preferences` | 账号、资料和偏好 |
| `user_sessions`、`login_logs` | 登录会话、登录和退出记录 |
| `pdf_files` | 最近打开、编辑记录和收藏 |
| `pdf_drafts` | 暂存的完整 PDF、编辑信息和版本号 |
| `app_versions` | 版本和下载地址 |

让管理员为 API 创建专用数据库账号，按 [API 权限表](server/README.md#独立部署)授权，包括 `pdf_drafts` 的查询、新增、更新、删除权限。数据库只需允许 API 主机连接。旧库若仍用 `BINARY(32)` 存储会话摘要，先按该权限表下方的迁移说明处理。

单个草稿允许 PDF 128 MiB 和编辑信息 2 MiB。若要支持上限，请确认 MySQL 的 `max_allowed_packet` 足够大，例如 160 MiB（167772160 字节）。新库初始化没有账号和已发布版本，首次使用可在客户端注册。版本发布见 [版本与更新](README.md#版本与更新)。

### 2. 上传后台并安装依赖

API 主机需要 Node.js 22.13 或更高版本和 npm。把下列文件从项目的 `server` 目录复制到服务器的同一个目录，例如 Linux 上的 `/opt/zhiyu-api` 或 Windows 上的 `D:\zhiyu-api`。

```text
index.mjs       api.mjs       db.mjs
files.mjs       drafts.mjs    logger.mjs
draft-crypto.mjs    draft-admin.mjs    limits.mjs
package.json    package-lock.json
```

不要上传开发电脑的 `node_modules`、`.private`、`logs`、`tmp` 和测试数据。服务器无需安装 Electron。进入上述目录，用部署账号执行以下命令。Windows PowerShell 可将 `npm` 写成 `npm.cmd`。

```sh
node --version
npm --version
npm ci --omit=dev
```

### 3. 配置数据库连接

后台从启动进程的环境变量读取配置。当前代码不会自动读取项目里的 `.env`。设置 `DB_HOST` 或 `DB_SOCKET` 后使用环境变量，否则会尝试使用本机 Windows 私有配置。开发机的私有配置依赖原 Windows 用户，无法直接搬到新服务器。

| 变量 | 是否必填 | 设置说明 |
| --- | --- | --- |
| `DB_HOST` | TCP 连接必填 | MySQL 主机名，须匹配数据库证书。不要写 `https://` 或端口 |
| `DB_SOCKET` | 与 `DB_HOST` 二选一 | Linux 同机部署可使用 MySQL Unix 套接字的绝对路径，例如 `/tmp/mysql.sock`。服务必须能访问该路径，使用此方式时无需配置 TCP 端口或 CA |
| `DB_PORT` | 可选 | MySQL 端口，默认 `3306` |
| `DB_NAME` | 可选 | 默认 `zhiyu_pdf` |
| `DB_USER` | 必填 | 专用应用账号 |
| `DB_PASSWORD` | 必填 | 由服务器注入，勿写入客户端或提交到仓库 |
| `DB_CA_FILE` | 使用私有 CA 时填写 | API 主机可读的 MySQL CA 证书 PEM 文件绝对路径 |
| `PORT` | 可选 | 独立后台端口，默认 `17327`，只监听 `127.0.0.1` |
| `DRAFT_KEY_FILE` | 生产环境指定 | 32 字节二进制密钥的绝对路径。当前服务器为 `/etc/zhiyu-api-keys/draft.key` |
| `TRUST_LOCAL_PROXY` | 可选 | 默认关闭。本机 Nginx 覆盖 X-Real-IP 后才能设置为 1 |
| `DRAFT_QUOTA_MIB`、`DRAFT_MAX_COUNT` | 可选 | 每账号草稿容量和数量，默认 1024 MiB 和 100 份 |
| `REGISTRATIONS_PER_DAY` | 可选 | 每个 IP 在滚动 24 小时内成功注册的上限，默认 3 个 |

**迁移当前数据库连接时要注意证书**。环境变量方式会校验 MySQL 证书链和主机名。现有开发机配置使用的自动签发证书不含服务器 IP。请为数据库配置与 `DB_HOST` 匹配的证书和可信 CA。单独提供 CA 文件无法解决主机名不匹配。

### 4. 启动服务

启动前在服务端完成[密钥与草稿迁移](server/README.md#密钥与草稿迁移)，并在服务环境文件中加入同一路径的 `DRAFT_KEY_FILE`。用旧库升级时先停止所有写入，备份并验证可恢复后再迁移。请勿在同一数据库混用新旧 API。

下面提供两种主机示例，按服务器类型选择一种。

#### Windows 在 PowerShell 中运行 API

先准备数据库地址和账号。下面的 PowerShell 命令以交互方式输入数据库凭据，密码不会出现在命令历史里。使用公共可信证书时省略 `DB_CA_FILE` 一行。

```powershell
Set-Location 'D:\zhiyu-api'
$env:DB_HOST = 'mysql.example.org'
$env:DB_CA_FILE = 'D:\zhiyu-config\mysql-ca.pem'
$env:DB_NAME = 'zhiyu_pdf'
$env:DB_PORT = '3306'
$env:PORT = '17327'
$credential = Get-Credential -UserName 'zhiyu_api' -Message '输入 MySQL 应用账号和密码'
$env:DB_USER = $credential.UserName
$env:DB_PASSWORD = $credential.GetNetworkCredential().Password
try {
    npm.cmd start
} finally {
    Remove-Item Env:DB_PASSWORD -ErrorAction SilentlyContinue
    Remove-Variable credential -ErrorAction SilentlyContinue
}
```

此命令随终端运行。需要开机启动时，可在 Windows 任务计划程序中设置「启动时」触发，程序填 `node.exe` 的完整路径，参数填 `index.mjs`，起始目录填 `D:\zhiyu-api`。让运行账号能够读取证书、写入 `logs`，并单独为任务提供上表的环境变量。临时 PowerShell 变量不会传给独立启动的任务。

#### Linux 使用 systemd 常驻运行

以下示例假定服务器已安装 systemd，已有专用系统用户 `zhiyu`，并且 `command -v node` 返回 `/usr/bin/node`。按实际路径修改 `ExecStart`。让该用户可读取源码、依赖、CA 文件，并可写日志目录。

```bash
cd /opt/zhiyu-api
command -v node
sudo install -d -o zhiyu -g zhiyu -m 750 /opt/zhiyu-api/logs
sudo install -d -m 700 /etc/zhiyu-api
sudoedit /etc/zhiyu-api/api.env
```

将下面内容写入 `/etc/zhiyu-api/api.env`，替换占位信息。若使用私有 CA，将证书放到 `zhiyu` 账号可读的指定路径。环境文件仅供服务管理器读取。

```ini
DB_HOST=mysql.example.org
DB_PORT=3306
DB_NAME=zhiyu_pdf
DB_USER=zhiyu_api
DB_PASSWORD='替换为实际应用账号密码'
DB_CA_FILE=/etc/ssl/certs/zhiyu-mysql-ca.pem
PORT=17327
```

执行 `sudo chmod 600 /etc/zhiyu-api/api.env`，再用 `sudoedit /etc/systemd/system/zhiyu-api.service` 创建服务文件。

```ini
[Unit]
Description=Zhiyu PDF API
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=zhiyu
WorkingDirectory=/opt/zhiyu-api
EnvironmentFile=/etc/zhiyu-api/api.env
ExecStart=/usr/bin/node /opt/zhiyu-api/index.mjs
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now zhiyu-api
sudo systemctl status zhiyu-api --no-pager
curl -fsS http://127.0.0.1:17327/api/v1/health
sudo journalctl -u zhiyu-api -n 40 -f
```

健康检查预期返回 `{"ok":true}`。按 Ctrl+C 退出日志查看。修改环境文件后执行 `sudo systemctl restart zhiyu-api`，修改服务文件后先运行 `sudo systemctl daemon-reload`。停服使用 `sudo systemctl stop zhiyu-api`。配置语法可查阅 [systemd 环境文件](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#EnvironmentFile=) 和 [服务重启策略](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Restart=)。

## 配置外部访问

只在同一台电脑使用时可跳过。跨设备使用时，先将实际 API 域名解析到服务主机，配置有效的 HTTPS 证书，允许客户端访问 443 端口。API 进程固定监听回环地址，反向代理应与 API 运行在同一主机及网络环境中。桌面端无需连接 MySQL。

下面以 Nginx 为例。把配置放入 Nginx 已加载的站点配置目录，例如 `/etc/nginx/conf.d/zhiyu-api.conf`。替换域名和证书路径。如果已有同名 HTTPS 站点，将 `location` 段合并进已有的 `server` 块。

```nginx
server {
    listen 443 ssl;
    server_name api.example.org;
    ssl_certificate     /etc/ssl/zhiyu/fullchain.pem;
    ssl_certificate_key /etc/ssl/zhiyu/privkey.pem;

    location /api/v1/ {
        client_max_body_size 160m;
        proxy_pass http://127.0.0.1:17327;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header Authorization $http_authorization;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```

`proxy_pass` 的端口后不加斜杠，这样后端收到的路径仍包括 `/api/v1/`。如调整了 `PORT`，同步修改代理目标。详见 [Nginx 路径转发](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass) 和 [请求大小设置](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)。

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -fsS https://api.example.org/api/v1/health
```

在另一台 Windows 电脑上也执行 `(Invoke-RestMethod 'https://api.example.org/api/v1/health').ok`，结果为 `True` 后再配置客户端。确认 Nginx 使用上面的配置覆盖客户端传入的 X-Real-IP 后，在 API 环境文件设置 `TRUST_LOCAL_PROXY=1` 并重启 API。未开启时，同一代理后的请求共享限额。详见[注册与登录限制](server/README.md#注册与登录限制)。

### 当前部署的检查与续期

本仓库发布的 Windows 便携版使用 `https://43.143.210.132/api/v1`。服务运行在 `/opt/zhiyu-api`，通过本机 MySQL 套接字连接数据库。服务配置保存在服务器的 `/etc/zhiyu-api/api.env`，请勿复制到客户端。Nginx 独立站点配置为 `/www/server/panel/vhost/nginx/zhiyu-api-ip.conf`。

`zhiyu-cert-renew.timer` 每六小时检查一次短期 IP 证书，成功续期后通过部署钩子检查并重载 Nginx。请保持公网 80 端口的 `/.well-known/acme-challenge/` 路径可达，并保留 443 端口供客户端使用。更换公网 IP 时应重新申请证书并更新客户端配置。

```bash
systemctl is-active zhiyu-api zhiyu-cert-renew.timer
systemctl list-timers zhiyu-cert-renew.timer
journalctl -u zhiyu-cert-renew.service -n 30 --no-pager
curl -fsS http://127.0.0.1:17327/api/v1/health
curl -fsS https://43.143.210.132/api/v1/health
```

## 打包和分发前台

打包使用 Windows 的 .NET Framework 4.x 编译器 `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 生成独立的 `卸载纸屿 PDF.exe`，并内嵌本次构建的文件清单与 SHA-256。请在生成清单前完成对程序文件的修改。卸载时仅移除本版原始文件，主程序退出后才能卸载。卸载程序退出后通过系统 Windows PowerShell 清理自身和空目录。如果策略限制自动清理，可在退出后手动删除剩下的卸载程序。

1. 在 Windows x64 构建电脑上退出旧版客户端。打包使用系统自带的 `tar.exe`，需要支持 7zip 格式和 LZMA2 压缩。检查**项目根目录**的 `api.json`，使用自建后台时将 `releaseBaseUrl` 改为通过健康检查的 HTTPS 地址。`baseUrl` 仅供源码运行使用。

   ```json
   {
     "baseUrl": "",
     "releaseBaseUrl": "https://api.example.org/api/v1"
   }
   ```

2. 在项目根目录执行以下命令。依赖已安装且锁文件无变化时可跳过 `npm.cmd ci`。

   ```powershell
   Set-Location 'D:\个人项目\CutomPdf'
   npm.cmd ci
   npm.cmd run package -- --notes "本次新增的功能" --notes "本次修复的问题"
   Get-Content -LiteralPath '.\release\纸屿 PDF\api.json' -Encoding UTF8
   npm.cmd run test:package
   ```

3. 脚本在独立临时目录中组装程序，只保留 Electron 的简体中文、繁体中文和美式英语语言包。EXE 旁的 `api.json` 会将 `releaseBaseUrl` 的值写入 `baseUrl`。压缩包回读成功后，脚本会更新 `release\纸屿 PDF\` 和对应版本的 7z 文件。旧便携目录备份在控制台显示的 `tmp\package-*\previous` 下，确认无需保留后可清理。
4. 分发 `release/纸屿 PDF-<版本>-win-x64.7z`。用户完整解压到新目录后双击 `纸屿 PDF.exe`。目标电脑使用远程 API 时无需安装 Node.js 或 MySQL。当前打包产物未做代码签名。

请将示例升级说明换成本次实际改动。省略说明时，脚本从上一次便携包提交之后的 Git 提交标题生成说明，没有新提交时会提示填写。每次成功打包会自动递增末位版本号，旧版 7z 不会被覆盖。将新版 7z 与自动更新的 `package.json`、`package-lock.json`、`updates.json`、`CHANGELOG.md`、`README.md` 一起提交。安装 Git LFS 后在仓库执行 `git lfs install --local`，提交前用 `git lfs ls-files` 核对 7z 已纳入 LFS。

确认 GitHub 下载可用且目标用户有仓库权限后，可用有版本写入权限的数据库账号执行 `release/publish-<版本>.sql`，再检查 `/api/v1/releases/latest`。SQL 仅在本地生成，执行后旧客户端才能收到线上更新提醒。若使用其他下载渠道，请在发布前调整下载地址。无需给 API 账号增加权限。

桌面客户端通过 Electron 加载本地资源。`npm.cmd run dev` 仅用于预览网页界面，`npm.cmd run build` 只构建前端资源。发布 Windows 客户端请使用 `npm.cmd run package`。

## 验收和升级

| 操作 | 应看到的结果 |
| --- | --- |
| 检查 `/api/v1/health` | HTTP 200 且 `ok` 为真，说明 API 可执行数据库查询。还需验证表权限 |
| 注册测试账号或登录 | 可进入工作台，日志出现 `POST /api/v1/auth/register 200` 或 `POST /api/v1/auth/login 200` |
| 打开示例 PDF，修改文字后点击「暂存」 | 日志出现 `PUT /api/v1/drafts 200`，草稿箱显示「已同步」 |
| 另一台电脑连接同一 API，登录同一账号 | 从「草稿箱」刷新并打开同一份草稿，检查文字、页码、缩放和继续编辑 |
| 用同一份测试草稿再次暂存并删除 | 正常更新同一条记录，删除后刷新列表不再显示。可用 [check-data.sql](database/check-data.sql) 复核 |

升级前备份数据库和当前程序配置，保留上一版前后台文件。先核对建表及迁移需求，再更新 API 源码和依赖、重启后台，依次验证本机与外部健康检查。最后重新打包客户端并完成上表验收。若升级失败，恢复上一版程序和配置，确认数据库结构兼容后再启动。请勿用旧备份直接覆盖用户新写入的草稿。

## 故障排查

| 现象 | 检查方法 |
| --- | --- |
| 找不到 `npm`、`npm.ps1` 被禁用 | 使用 `npm.cmd`，检查 `node --version` 和 `npm.cmd --version`。当前电脑的 NVM 路径修复见 [README](README.md#本机启动) |
| 运行后只启动了后台或只有浏览器 | 根目录的 `npm.cmd start` 启动桌面端，`server` 目录的同名命令启动 API。浏览器预览没有 Electron 登录能力 |
| `EADDRINUSE` 或端口已占用 | 先请求现有端口的健康检查。若确需改端口，在启动后台前设置 `$env:PORT='17328'`，同步更新本机前台地址或代理目标 |
| 手动启动的后台没有请求日志 | 完全退出客户端，在启动前台的同一终端设置 `ZHIYU_API_URL`。用 `watch-api.cmd` 查看所有本机 API 进程的端口和请求 |
| 仅有「服务已监听」，健康检查失败 | 核对数据库账号、来源地址授权、端口、证书主机名和 CA 文件。查看 `logs/api-YYYY-MM-DD.log` 中的错误码 |
| 健康检查成功，登录或草稿接口报 503 | 检查目标库名、表和账号权限，尤其是 `login_logs`、`pdf_drafts`。确认已更新并重启实际被访问的后台 |
| 新电脑提示连接失败或接口 404 | 检查 EXE 旁的 `api.json`、进程环境变量、HTTPS 证书及代理路径。`/releases/latest` 单独返回 404 也可能是新库尚未发布版本 |
| 暂存仅保存在本机、报 413 或超时 | 保留本机草稿，核对 PDF 和编辑信息大小、代理请求上限、MySQL 包大小与网络。恢复后重新点击「暂存」，确认「已同步」 |
| 其他电脑看不到草稿 | 核对双方 API 地址、账号和同步状态。旧版本机草稿需要打开后主动暂存，另一台电脑再刷新「草稿箱」 |

日志目录位于后台入口 `index.mjs` 旁的 `logs` 下，按日期分文件。项目内运行时是 `server/logs`。更多接口参数、日志字段和数据库权限见 [API 说明](server/README.md)。
