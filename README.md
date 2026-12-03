# Chartsite

TradingView 风格的个人行情与图表工作区，使用 FastAPI、SQLite 和随仓库提供的 KLineChart v9.8.12，支持行情、自选、绘图、提醒与量化分析。

## 目录

- `app/`：API、行情提供方、存储和安全控制。
- `static/`：网页与图表资源，含 `klinecharts.min.js`。
- `tests/`：unittest 测试与 CDP 浏览器验收脚本。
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

## v10 工作区交互与快捷键

- 右侧面板内容可独立滚动；自选列表与详情区可在有限高度内浏览，滚轮不会传递给图表。图表区域原有滚轮缩放保持不变，实时行情刷新保留列表与详情滚动位置。
- 任一副图图例的折叠按钮同步隐藏/展开全部副图图例；折叠后多副图显示数量徽标，折叠状态保存到本地并在刷新后恢复。副图图例随十字光标同步显示指标值。
- 顶栏专注按钮或 `Alt+Z` 进入/退出专注模式；隐藏周边工具栏与抽屉，保留图表和退出按钮。`Esc` 可退出（有弹窗时先处理弹窗）。
- 周期栏 `+` 打开周期面板，可选预设、管理自定义周期与常用周期。面板标题可拖动，固定按钮使切换周期、点击外部和 `Esc` 不自动收起；关闭按钮可明确关闭。面板固定与周期星标是不同操作。
- Fib 三点扩展依次定位 P1、P2、P3；P3 决定扩展水平的基准，默认从 P3 向右延伸；设置支持向左、向右、双向或不延伸，绘制后可拖动控制点调整。
- 路径逐点点击添加节点，`Enter`、双击或右键结束；右键结束时不再弹出图表菜单，节点不足时取消。选中路径后可在样式栏或设置中分别选择起点和终点符号（无、实心/折线箭头、实心/空心圆、菱形、方形、星形、叉号等）。还可开关节点标记；绘制时显示左键添加、右键/双击/Enter 结束及 Esc 取消的提示。双击已有绘图打开设置。
- 工作区、图表、浮层和抽屉采用浅色外观；`/global` 全球图表的嵌入配置固定为 `theme: light`。

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl/Cmd+K` | 命令面板；上下箭头选择、Enter 执行、Esc 关闭 |
| `Alt+G` / `Alt+O` | 跳转日期 / 对象树 |
| `/` / `?` | 指标管理 / 快捷键帮助 |
| `Alt+N` / `Alt+S` / `Alt+Q` | 新闻 / 筛选器 / 量化中心 |
| `Alt+T/H/J/V/C/F` | 线段 / 水平线 / 水平射线 / 垂直线 / 十字线 / Fib 回撤 |
| `Alt+Shift+R` | 矩形 |
| `Alt+R/I/P/L` | 重置价格轴 / 反转轴 / 百分比 / 对数坐标 |
| `Ctrl/Cmd+Z` | 撤销绘图操作 |
| `Ctrl/Cmd+Y` 或 `Ctrl/Cmd+Shift+Z` | 重做绘图操作 |
| `Delete` / `Backspace` | 删除选中绘图 |
| `Esc` | 关闭弹层、取消当前绘图/光标工具或回放选点 |
| `↑` / `↓` | 在无输入框或弹层占用时切换自选品种 |
| `Shift+→` | 活跃回放中暂停播放并前进一步 |

输入框与弹窗会限制全局快捷键。自选行可用 Enter/空格选中；搜索结果用上下箭头与 Enter 选择。筛选器高度手柄支持上下箭头，新闻列宽手柄支持左右箭头。

## 浏览器 E2E

先安装项目现有 `requirements.txt` 依赖（包括 Python `websockets`），启动上述本地服务，再从项目根目录运行：

```sh
python tests/e2e_v10_browser.py --base-url http://127.0.0.1:8080 --chromium /usr/local/bin/chromium --output-dir /tmp/v10-verify
```

三个参数分别指定服务地址、Chromium 可执行文件和验证产物目录；示例值也是脚本默认值。Windows 上请指定实际 Chromium 路径，并将产物目录设为 `D:\DevCache\v10-verify`。浏览器检查结果以脚本退出状态及输出目录中的证据为准；本文不代表检查已通过。

脚本使用一次性浏览器配置，在首次导航前通过 CDP 拦截 `/api/watchlists`、`/api/drawings`、`/api/alerts` 及其子路径的写请求，不修改生产自选、绘图或提醒。七项检查覆盖右栏滚动、副图图例、专注模式、周期栏与固定面板、Fib 与路径、全球浅色页面及浏览器错误；任一断言失败返回非零状态。截图与 `v10_results.json` 写入产物目录，只有全部通过才输出 `ALL_V10_BROWSER_CHECKS_PASSED`。

部署前可追加 `--static-dir static`，由 CDP 为当前浏览器提供此检出的静态文件，API 仍访问指定服务；这不会部署或替换服务端文件。此模式在新版 Chromium 中为该服务地址授权回环网络访问。正式部署后省略该参数，以验证实际部署资源。

本地定点检查（不替代浏览器行为验收）：

```powershell
$env:PYTHONPYCACHEPREFIX = 'D:\DevCache\chartsite-pycache'
python scripts/check_secrets.py
$pythonFiles = @('tests/e2e_v10_browser.py') + @(Get-ChildItem app -Filter '*.py' -File | ForEach-Object { $_.FullName })
python -m py_compile @pythonFiles
python -m unittest discover -s tests -p "test_check_secrets.py" -v
```

验收前确认服务已加载当前静态资源；旧服务或旧页面的结果不能作为本次 v10 验收证据。
