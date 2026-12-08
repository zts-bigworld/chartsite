# ChartSite 第 1 阶段

入口：`/` 使用 TradingView 日间三栏工作区，默认 `CMDTY:XAUUSD`。`/global` 继续使用原有独立页面。所有新增布局选择器均限定 `body.tv-workspace`。

## 浏览器扩展接口

按 `klinecharts.min.js`、`app.js?v=9`、`search_compare.js?v=2`、`watchlist.js?v=2` 顺序加载，无构建步骤；样式版本 `style.css?v=6`。

`window.ChartSite` 在 app.js 执行时可用；目录及K线异步加载。扩展请监听事件或检查 `getState().ready`。

| 接口 | 契约 |
| --- | --- |
| `getState()` | 当前 symbol、interval、目录 symbols、原始 bars、customBars、overlays、ready、指标设置等；返回顶层快照，不通过修改它控制主图。 |
| `getChart()` | 当前 KLineChart 实例；重载或切样式会重建，扩展不得长期缓存旧实例。 |
| `getContainerIds()` | chart、chartWorkspace、leftDrawingBar、topToolbar、chartHeaderOverlay、chartBottomBar、watchlistPanel、compareLegend 对应DOM id。 |
| `chooseSymbol(symbol)` / `setInterval(interval)` / `reload()` | 切换或刷新，返回加载Promise；不支持的跨市场周期切品种时回落日线。 |
| `api(path, opts)` | JSON接口，字符串body自动补JSON Content-Type，非成功状态抛出错误。 |
| `pushDrawingUndo()` | 修改绘图状态之前调用；最多50步，新的修改清空重做栈。 |
| `setOverlays(array)` | 更新应用内绘图状态；需要刷新时由扩展移除旧图元，再 `restoreOverlays(getChart())`。 |
| `restoreOverlays(chart)` | 以独立的点/样式副本恢复图元，挂接本实例事件。 |
| `getOverlayEvents(chart)` | 返回 onDrawEnd、onPressedMoveEnd、onRemoved、onSelected、onDeselected；直接展开到每次 `createOverlay({...})`。 |
| `scheduleSave(immediate)` | 保存当前 symbol/interval 的绘图快照到 `/api/drawings`，默认700ms防抖；true立即保存。 |
| `setStatus(message, isError)` | 顶栏简短状态。 |
| `openSymbolSearch(options)` | mode 为 choose、compare 或 watchlist；可传 title、`onSelect(item)`。 |
| `registerTopAction(name, fn)` | 注册 alert / replay 等动作；回调收到当前state；返回取消注册函数。 |
| `runTopAction(name)` | 执行已注册动作；尚未注册时显示下一阶段提示。 |
| `onEvent(name, fn)` | 订阅事件并返回取消订阅函数。 |
| `applyCustomBars(barsOrNull)` | 用指定原始OHLC序列驱动图表（含平均K线转换）；null恢复已加载历史，不修改原始bars。 |

事件：`catalogLoaded {symbols}`、`symbolChanged {symbol}`、`chartInited {chart}`、`barsLoaded {symbol,interval,bars}`、`customBarsApplied {bars}`、`watchlistChanged {symbols,watchlists}`、`quotesUpdated {quotes,ts}`。另提供 `emitEvent`、`getWatchlistSymbols(): Set`、`shortCode`、`icon`、`supportsInterval`。

## 数据与边界

- Yahoo附加的最新成交秒数尾点通过独立报价展示，不作为原生周期K线保存，避免反复刷新产生重复K线。
- 新增8个Yahoo纯OHLC品种；Yahoo六市场支持15m、30m、1h、1d及相应自定义重采样。15/30分钟历史受上游约60日窗口限制，增量起点最多回看58日。
- GET/PUT `/api/watchlists` 使用 `{activeListId,lists:[{id,name,sections:[{id,name,collapsed?,items:[{symbol,flag?}]}]}]}`；无旗标省略flag。SQLite保存默认id='default'的一条JSON。
- POST `/api/quotes` 接收最多60个symbol，过滤未知标的，返回 `{quotes:{symbol:quote},ts}`，时间均为epoch毫秒。现货/永续15秒缓存、Yahoo45秒、A股120秒；A股只读SQLite，源不可用时明确stale并允许null字段。
- 对比最多3个品种，以各自第一根共同交易周期为0%参考，按主图价格尺度归一绘线，图例显示基准涨跌百分比；日线以上按交易日/周期而非开盘时刻对齐，A股/台股使用UTC+8。无共同交易时段或不支持周期时给出提示。
- 警报、回放在本阶段为扩展钩子。实际功能留给后续阶段。

## 验收证据

- `.stage-tv-test/acceptance.json` / `final-check.log`：全部Python编译、全部JS语法、服务重启与健康状态、目录/真实OHLC/清单/报价接口及输入校验。
- `.stage-tv-test/regression.log`：实际鼠标绘图新增/移动/删除/清空与撤销重做保存、黄金/SPX与BTC/SPX数千个共同日线点、EMA开关保留对比、自定义45m、五种样式入口/平均K线计算、扩展动作和回放数据、布局；首页及/global无console/page错误。
- `.stage-tv-test/visual.log`：五种K线样式和平均K线计算、顶栏与详情实时报价一致、全部跨度自动切月线并完整显示、最终页面无console/page错误。
- `.stage-tv-test/finish.log`：快速切图只保存已加载品种、清单新建/添加/分组/跨组拖动/重命名/移除/删除的SQLite持久化、搜索与清单键盘导航；首页无console/page错误。
- `.stage-tv-test/final-home.png`、`final-home-1024.png`：1440x900与1024x650布局截图。浏览器测试结束后已恢复测试前清单和绘图数据。

未新增运行时模型推理或依赖。
