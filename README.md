# Chartsite

TradingView 风格的个人行情与图表工作区，使用 FastAPI、SQLite 和随仓库提供的 KLineChart v9.8.12，支持行情、自选、绘图、提醒与量化分析。

## 目录

- `app/`：API、行情提供方、存储和安全控制。
- `static/`：网页与图表资源，含 `klinecharts.min.js`。
- `tests/`：unittest 测试。
- `scripts/`：安全检查和 VPS 部署脚本。
- `deploy/`：systemd 和 Access 配置模板。
- `data/`：运行数据库、目录和预设数据，受 Git 忽略。

## 本地启动

需要 Python 3.11 或更新版本。在项目根目录运行 PowerShell，Windows 虚拟环境与缓存放在 D 盘：

```powershell
py -3 -m venv D:\DevEnvs\chartsite
$env:PIP_CACHE_DIR = 'D:\DevCache\pip'
& D:\DevEnvs\chartsite\Scripts\python.exe -m pip install -r requirements.txt
& D:\DevEnvs\chartsite\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8080
```

打开 <http://127.0.0.1:8080>，健康检查为 `/healthz`。本地 `.env` 可选，只能从 `.env.example` 复制空白配置，不得填写真实密钥；它已被 Git 忽略。不创建该文件也可使用公开数据源。

非空路径环境变量优先。未配置时，数据库、目录与预设数据在 `/opt/chartsite/data` 存在时使用 VPS 路径，否则回退至项目 `data/`。静态文件在 `/opt/chartsite/static` 为目录时使用该目录，否则使用项目 `static/`。

行情密钥优先读取非空进程环境变量，再读取密钥文件。文件优先使用非空 `CHARTSITE_ENV`，否则使用存在的 `/opt/chartsite/.env`，再回退至存在的项目 `.env`。路径和 Access 配置应通过进程环境或 systemd EnvironmentFile 注入；密钥文件读取器不会将配置导入进程环境。

## VPS 安装与配置

Linux VPS 安装目录为 `/opt/chartsite`。安装 Python、venv 与 pip，部署代码后创建 `/opt/chartsite/.venv` 并安装 `requirements.txt`。创建 `/opt/chartsite/data`，确保运行账户可写。

真实行情 API 密钥只保存在 VPS `/opt/chartsite/.env`，Access 配置放在 VPS `/etc/chartsite/chartsite.env`；不得写入本地文件、仓库或部署包，绝不能提交到 GitHub。直接在 VPS 参考 `.env.example` 配置行情密钥，参考 `deploy/chartsite.access.env.example` 配置 Access；用 `chmod 600` 等方式限制读取权限。

将 `deploy/chartsite.service.example` 安装为 `/etc/systemd/system/chartsite.service`，再运行：

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now chartsite
curl --fail http://127.0.0.1:8080/healthz
```

服务依次读取 `/opt/chartsite/.env` 和 `/etc/chartsite/chartsite.env`，后者覆盖同名变量。监听 `127.0.0.1:8080`，通过 SSH 隧道或 Cloudflare Tunnel 访问。

Windows 部署入口：

```powershell
& D:\DevEnvs\chartsite\Scripts\python.exe scripts/check_secrets.py
.\scripts\deploy_vps.ps1 -VpsHost 'your-vps-host'
```

安全门刻意拒绝工作区中的本地 `.env` 和 `data/`，即使它们已被 Git 忽略。建议从干净检出部署，通过 `CHARTSITE_DB`、`CHARTSITE_CATALOG`、`CHARTSITE_PRESET_GROUPS` 将本地运行数据放到工作区外。本地可选 `.env` 不应留在部署工作区。真实环境文件和运行数据不得进入部署包。

## 安全与测试

Cloudflare Access 的 `CF_ACCESS_TEAM_DOMAIN` 与 `CF_ACCESS_AUD` 必须同时配置，团队域名格式为 `https://<team>.cloudflareaccess.com`。默认允许回环访问；需要验证回环请求时设置 `CHARTSITE_ACCESS_ALLOW_LOCAL=0`。Webhook 仅允许公开可路由地址，默认端口为 80、443，创建与发送前均检查；服务也包含请求限流。

在已安装依赖的 Python 环境中，于项目根目录运行：

```powershell
python scripts/check_secrets.py
python -m unittest discover -s tests -p "test_*.py"
```

部署前运行安全门，确认图表资源可访问、模板为空白、密钥和运行数据已隔离。需要密钥的功能取决于 VPS 配置与上游服务可用性。
