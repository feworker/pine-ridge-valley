# 自检记录

2026-12-20，macOS，Chrome 159.0.8154.110 headless（SwiftShader 软件渲染，1600 × 900），Node v26.14.0。另有说明的遍历使用 1280 × 720。

## 1. 文件一致性与确定性构建

- `reference/index.original.html` 始终为 42,508,432 字节，SHA-256 `5b9b2a31eeff51ce6a7883a2b2bfc11696139b70391032f6b8193e4fab0b826b`。
- 连续运行两次 `node scripts/build.mjs`，`index.html`、431 个 data URI 资源、1 个工坊 `.bin` 和 `manifest.json` 的文件列表及 SHA-256 完全一致。
- 生成的 `index.html` 为 1,546,050 字节；data URI 数量为 0。`assets/manifest.json` 记录 432 个文件（431 个 data URI + 1 个普通 base64 工坊数据块），解码后共 30,725,922 字节。
- 资源文件名是 `内容哈希前 16 位.扩展名`，符合新服务端 `(?:^|-)[0-9a-f]{8,}\.[^/]+$` 的 immutable 缓存判断（只认十六进制哈希，`manifest.json` 这类固定名字每次协商）；实测 `.bin` 响应为 `Cache-Control: public, max-age=31536000, immutable`。
- 收尾时已合并 `main`（`scripts/cdp.mjs` 阻止系统休眠）和 `feworker/server`（`server.js`、`scripts/servercheck.mjs`）。合并后本分支没有修改 `server.js` 或 `scripts/servercheck.mjs`。

### data URI 用途核对

75 个图片 data URI 分别位于车库背景 CSS、`photos`、车辆漆面对象、`vehicleIcons` 和六张地图卡片，只进入 CSS `url(...)`、`<img src>` 或 `TextureLoader`。356 个音频 data URI 位于 `RADIO_CLIPS`、`languages`、`scoreData` 和 `clips`，只进入音频解码器；没有发现对这些字符串本身做 `atob`、长度、拼接或其他运算的路径。

第 8409 行的 `const bytes=atob("PD09…")` 不是 data URI，而是工坊环境的普通 base64。构建将其解码为 `.bin`，运行时 `fetch(...).arrayBuffer()` 得到 `Uint8Array`，再按原逻辑展开为 half-float CubeUV 数据。这里不能按 UTF-8 文本读取；已逐字节保留。

## 2. 单人流程与像素对比

`node scripts/selfcheck.mjs --url http://127.0.0.1:12481/ --tag multi2` 与同一次会话中针对 `file://…/reference/index.original.html` 的 `--tag orig` 均通过，`problems` 为空。

| 截图 | 多文件 HTTP vs 原版 file:// | 原版线上两次互比（历史基线） |
| --- | ---: | ---: |
| 车库 `garage` | `meanAbs 0`，`over16Pct 0` | 逐像素相同 |
| 开战 `battle-start` | `meanAbs 0`，`over16Pct 0` | 逐像素相同 |
| 行驶 `battle-drive` | `meanAbs 10.41`，`over16Pct 25.58%` | 平均差 20.0，48% |
| 开镜 `battle-scope` | `meanAbs 3.60`，`over16Pct 9.60%` | 平均差 9.0，35% |

平均差为每个通道的平均绝对差（0–255），可见差为任一通道差值大于 16 的像素占比。

两次状态一致：默认 M4A4 远征、松岭山谷；前进约 10 秒后速度 14.44 km/h、HP 1250、3 友 3 敌、偏航 −0.138；开镜为 `true`，无弹窗。行驶和开镜差异低于原版两次互比，且速度、偏航、血量、车辆数、开镜状态一致，属于已知帧时序波动，不是缺资源造成的空白或贴图差异。

## 3. 集成服务端复测

合并后通过 `node server.js` 在 12482 端口运行多文件页面，再执行 `selfcheck.mjs`：`problems` 为空，车库和开战截图相对原版仍为 `meanAbs 0`，行驶状态（速度 14.44、偏航 −0.138、3 友 3 敌）和开镜状态一致。`node scripts/servercheck.mjs` 的 12 项检查全部通过，包括静态资源 MIME、gzip/Brotli、ETag/304、immutable 缓存、路径穿越防护、建房和按需地图构建。

## 4. 全资源与功能遍历

`node scripts/traverse.mjs --port 12481` 通过，`problems` 为空：

- `choose(0..23)` 依次切完 24 辆车；
- 依次选择 `en`、`zh`、`de`、`ru`、`fr`，确认当前语言；
- 依次激活 6 张地图并等待纹理管理器完成；
- 每张地图实际 `startBattle` 一局，等待倒计时结束，前进约 0.7 秒后返回车库；六局均有 3 友 3 敌、玩家存活，无弹窗；
- 75 张图片全部通过浏览器 `Image` 解码，`naturalWidth > 0`；
- 356 个 MP3 全部通过游戏实际使用的 `decodeAudioData` 路径，成功 356 / 356；
- 431 个 data URI 资源均有成功请求记录，`failed` 为空，无 404、无未捕获异常、无 `console.error`；
- 工坊 `.bin` 在首屏成功请求，未计入 431 个 data URI 的遍历计数。

说明：Chrome 的 Resource Timing 缓冲区在长时间遍历后会遗漏较早条目，因此最终“所有文件均请求”的判断使用页面内 fetch/图片请求账本，并与全部图片/音频实际解码成功互相印证；不能只看 Resource Timing 的条目总数。

## 5. 首屏性能

`node scripts/measure.mjs`，从导航开始到 `boot.hidden=true`，随后等待 1.5 秒采样。数值会受机器上其他 Chrome 进程和软件渲染负载影响，仅作同机参考。

| 指标 | 原版单文件（file://） | 多文件 HTTP（最终版） |
| --- | ---: | ---: |
| 打开到车库 | 17.07 s（本次；历史约 12.3 s） | 12.11 s |
| 已用 JS 堆 | 269.0 MB | 177.1 MB |
| HTML 解码/传输 | 42,508,432 B | 1,546,050 B |
| 首屏传输（含 HTML，未压缩） | 42.51 MB | 约 11.54 MB |
| 首屏资源请求 | 1 个 HTML（data URI 无网络请求） | 37 个性能条目 + HTML；其中 30 webp、6 jpg、1 bin，0 mp3 |
| 首屏后 gzip HTML | 约 12 MB（历史整页 gzip 29.3 MiB） | 556 KB（仅 HTML；资源本身已压缩） |

另一次首屏采样在移除启动音效预解码前为 61 个资源请求、11.0 MB（不含 HTML）。最终版不再自动创建 AudioContext 或解码 24 个音频，因此约 10.0 MB（不含 HTML）。首屏请求数统计不包括 HTML；Performance Resource Timing 对缓存/跨协议条目的 `transferSize` 可能为 0，因此传输量同时用解码后正文大小核对。

改善来自不再把约 40 MB base64 解析进 HTML/JS 字符串，以及不再启动时解码全部音效；没有降低地形、画质、阴影或后处理设置。

## 6. 联机房间与输入包

合并 `feworker/server` 后，`node scripts/roomcheck.mjs --port 12480` 直接启动新的 `server.js` 通过，`problems` 为空；没有使用临时副本或包装。另以 `PORT=12482 node server.js` 验证启动，`/health` 返回 `{"ok":true}`，`/assets/...bin` 返回 200 和 immutable 缓存头。三页各用独立 headless Chrome。

- 建房、邀请码自动填入、第三人填码加入、准备、开始和开火均成功；
- 三端 `clockGap = 0`，A/C 最近快照位置差 `latestSnapshotGapAtoC = 0 m`；
- 最终集成服务端这轮甲车 5 秒前进 66.25 m，队友丙车看到 65.72 m，采样差约 0.53 m；两端最近快照位置差仍为 0，时钟差为 0；
- 并入 `main` 后的最终一轮：甲车前进 70.21 m，队友丙车看到 70.21 m，静止 5 秒 5 包，三页各 343 包，`problems` 为空；
- 此前同一客户端与临时静态包装测得 68.53 / 68.48 m；三端约 6 FPS，快照处理平均 < 0.1 ms，最大 0.2 ms，约 20 Hz 快照；
- 甲车开火后自身进入装填，队友收到开火事件；服务端日志只有启动行。

输入包统计：

| 场景（甲车） | 本次发包 | 原版约 20 Hz 的推算量 |
| --- | ---: | ---: |
| 静止 5 秒 | 5 | 约 100 |
| 行驶 5 秒（按下 W 后的增量） | 最终集成轮 51（此前一轮 44–49） | 约 100 |

静止时约 1 包/秒；按下 W、松开、瞄准状态变化仍立即发送，因此行驶期间约 8.8 包/秒（软件渲染下事件/帧率较低，不是人为降频到固定 1 Hz）。服务端原有超过 110 条/秒的总消息限制和 1.1 秒无输入停车逻辑不需要修改。

## 7. 两个提示

`node scripts/prompts.mjs --url http://127.0.0.1:12481/` 通过：

- `file://…/index.html` 显示载入画面内的明确提示：多文件版本需通过 HTTP，或打开 `reference/index.original.html`；没有黑屏。
- 静态服务上打开房间面板并创建房间，连接失败后保留面板并显示「无法连接房间服务；静态托管没有联机功能，请运行 node server.js 后通过该服务打开页面。」

## 8. 线上部署（GitHub Pages）

- 公开仓库 `feworker/pine-ridge-valley`，`main` 根目录加 `.nojekyll` 原样发布，地址 `https://feworker.github.io/pine-ridge-valley/`。
- 响应检查：`/` 与 `/index.html` 返回 200 `text/html`（gzip 后 560,424 字节）；贴图 `image/webp`、音频 `audio/mp3`、工坊 `.bin` `application/octet-stream`、`manifest.json` `application/json` 均返回 200 且类型正确；不存在的路径返回 404。GitHub Pages 对所有文件统一使用 `Cache-Control: max-age=600`，没有按内容哈希长缓存。
- `node scripts/selfcheck.mjs --url https://feworker.github.io/pine-ridge-valley/ --tag pages` 通过，`problems` 为空。与同机 `file://…/reference/index.original.html` 的截图比较：车库 `meanAbs 0`、开战 `meanAbs 0`、行驶 11.88、开镜 4.37（原版两次互比为 20.0 和 9.0，属于帧时序波动）。
- `node scripts/prompts.mjs --url https://feworker.github.io/pine-ridge-valley/` 通过：创建房间失败后保留面板并显示「无法连接房间服务；静态托管没有联机功能，请运行 node server.js 后通过该服务打开页面。」
- 线上只有单人模式；联机需要在仓库目录运行 `node server.js`，再从该服务打开页面。
- 仓库公开包含 `reference/index.original.html`（42.5 MB）和 `server.js`，都可以直接下载。

## 9. 已知问题与未验证部分

- 截图没有人工目检；一致性只依靠 `imgdiff.mjs`、页面状态和资源解码结果。
- 只在软件渲染下运行，未验证真实显卡帧率、手感和后台预取对低端设备的影响；渲染质量参数未改。
- 356 段音频只验证了请求和解码，没有实际监听，也没有逐句核对浏览器扬声器输出。
- 遍历覆盖 24 辆车、6 张地图、5 种语言和每图一局，但没有打完六场完整歼灭，也没有验证所有随机战斗事件、伤害数值、电脑战术、结算、断线重连和六人房间。
- 联机只验证三人房从建房到开火及新输入策略，没有验证完整对局、电脑玩家、换图和重连。
- 首屏绝对耗时受并发 Chrome 影响，原版本次 17.1 秒与历史 12.3 秒存在环境波动；趋势和 JS 堆下降明确，但不应把单次差值当作稳定基准。
- 按任务提示，首次多文件自检曾出现一次载入等待超时；定位为构建脚本自身的 gate 替换错误，修复后未再出现原因不明的 Node 事件循环停摆。
- 线上页面只做了脚本检查（首屏流程、像素对比、提示），没有人工在真实浏览器里打开 GitHub Pages 游玩，也没有从其他网络或移动设备访问。
