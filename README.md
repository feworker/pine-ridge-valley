# 松岭山谷 · 装甲对决（本地复刻）

线上页面 `https://debugport-12345-v1-g8zzp1y6-agrh4hsbjf7r5kztnf4nrxmm2m.cn-north.ai-sandbox-boe.byted.org/` 的本地复刻。

在线试玩（仅单人）：<https://feworker.github.io/pine-ridge-valley/>，源码在 <https://github.com/feworker/pine-ridge-valley>。

这是一个 three.js r160 坦克对战网页。当前发布版由 `index.html` + `assets/` 组成：游戏代码约 1.5 MB，431 个贴图、图标和音频文件按内容哈希独立存放，另有 1 个工坊环境二进制文件。`reference/index.original.html` 是 42.5 MB 的单文件原版，所有素材以 base64 内嵌；`server.js` 是 Node 房间服务。

## 怎么用

| 场景 | 做法 |
| --- | --- |
| 在线试玩（仅单人） | 打开 <https://feworker.github.io/pine-ridge-valley/> |
| 车库选车 + 单人出击（推荐） | `node scripts/staticserve.mjs`，打开 <http://127.0.0.1:12481/> |
| 自定义静态端口 | `node scripts/staticserve.mjs --port 8080`，打开 <http://127.0.0.1:8080/> |
| 联机房间（2–6 辆） | `node server.js`，打开 <http://localhost:12345/>；换端口用 `PORT=8080 node server.js` |
| 单文件原版 | 直接双击 `reference/index.original.html`，或通过 HTTP 打开 |
| 邀请同伴 | 创建房间后复制邀请链接（`…/#room=123456`），对方打开后填呼号、点「加入房间」 |

多文件版本**不能直接从 `file://` 打开**：Chrome 会阻止本地图片作为 WebGL 纹理。页面会在载入画面显示 HTTP 启动提示，不会黑屏。

静态 HTTP 托管（包括 GitHub Pages）没有 WebSocket 房间服务，只能单人游玩；房间面板仍保留，创建或加入失败时会提示运行 `node server.js`。

`server.js` 由房间服务分支维护，提供页面、`/assets/`、`/health` 和 `/room` WebSocket。带内容哈希的资源使用一年 `immutable` 缓存；`index.html` 使用协商缓存。

操作：`W` `A` `S` `D` 驾驶，鼠标瞄准，左键开火，右键锁定或解除目标，`Shift` 切换狙击镜（自行火炮为俯视），滚轮调整跟随距离，`Esc` 暂停，`M` 音效，`H` 帮助。

## 构建

需要 Node 18+，无 npm 依赖。

```sh
node scripts/build.mjs
```

构建只读 `reference/index.original.html`，校验其 SHA-256，解码 431 个 data URI 和 1 个工坊环境 base64 数据块，应用带唯一命中断言的单人 6 对 6 补丁，然后：

- 将资源写入 `assets/<内容 SHA-256 前 16 位>.<扩展名>`；
- 在生成的 `index.html` 中把 data URI 机械替换为相对 URL；
- 生成 `assets/manifest.json`；
- 保留 three.js、地形、车辆、画质、阴影、后处理、物理、战斗和联机规则；
- 重复运行会得到完全相同的 HTML、文件名和文件内容。

`reference/index.original.html` 不参与运行，也不能被构建修改。其 SHA-256 必须始终为：

```text
5b9b2a31eeff51ce6a7883a2b2bfc11696139b70391032f6b8193e4fab0b826b
```

## 按需加载与输入

- 首屏只请求当前山谷地形、当前车辆涂装、车库环境、四张当前车系图标等车库所需资源；原来启动时解码全部音效和配乐的操作已移除。
- 切换车系会创建原有车辆模型并加载该车系的涂装；切换地图沿用 `activateMap` 的贴图加载和释放流程，等 `texturesReady` 后渲染。
- 六种语言在选择后预取该语言全部语音；首次播放仍走原来的 `decodeAudioData`。配乐按车系和战斗层首次使用时获取，字节缓存与解码 Promise 均复用，不会重复下载。
- 地图卡片在车库显示后的空闲时间加载。其余车系图标原本就只在切换车系时插入 DOM，因此未额外改写车辆选择逻辑。
- 地图资源未就绪时沿用载入流程，切图后出击会显示「正在载入战场资源…」。没有增加新的玩法流程或画质改动。
- 联机输入在按键、瞄准、开镜等变化时立即发送；无变化时每 1000 ms 发送一次心跳。开火包仍由射击操作立即发送。

## 页面内容

### 玩法

- **模式**：团队歼灭，击毁全部敌车获胜。单人是 6 对 6（玩家 + 五名电脑队友，双方六个出战位置按同种类一一对应；类别序列为 `[所选, 支援一, 支援二, 所选, 支援一, 支援二]`，对应 12 辆车）；六张地图各有 12 个单人出生点。联机房间仍为 2–6 辆，自动分队，房主可加电脑，沿用每图前 6 个出生点。
- **车库**：6 个车系 × 4 个类型，共 24 辆。每辆有耐久、速度、单发伤害、装填、转向、炮塔转速、起步、弹速、隐蔽、观察半径 10 项参数，另有防护评分。
  - 中国：M3A3 轻骑、M4A4 远征、IS-2 铁锤、M10 狼獾
  - 美国：M24 霞飞、M4A3 谢尔曼、M26 潘兴、M7 牧师
  - 德国：Pz.II 二号、Pz.V 豹式、Tiger-I 虎式、Hummel 野蜂
  - 苏联：T-70 白桦、T-34 红星、KV-1 重锤、SU-76 雷鸣
  - 英国：Mk.VII 领主、A27M 克伦威尔、A22 丘吉尔、Bishop 主教
  - 法国：R35 雷诺、S35 索玛、B1-bis 夏尔、SAu-40 猎隼
  - 类型依次为轻型坦克、中型坦克、重型坦克、自行火炮。
- **地图**：6 张 720 × 720 m 战场，可在车库顶部切换：松岭山谷、赤岩峡谷、霜峰镇、风车平原、黑岩矿坑、暮色旧城。
- **战斗规则**：部位装甲和跳弹；履带、炮塔、动力受损及修复倒计时；队伍共享视野、强制点亮、灭灯和开火隐蔽惩罚；可误伤队友；车重和惯性碰撞；自行火炮抛物线与俯视选点。
- **电脑车长**：寻路、找掩体、让行和按射击纪律开火。

### 画面与声音

- 地形混合材质、HDR 天幕、实例化植被与岩石、可推倒的树、履带印、弹痕、接触阴影、后期合成、环境烟雾和自动画质均保持原样。
- 战斗 HUD 包括任务徽标、比分、罗盘、敌车标签、车辆状态、小地图、准星、锁定框、命中飘字、修复条和按键提示。
- 声音为合成音效、10 段拟音、5 种语言的车组语音（英、中、德、俄、法，各 19 句、多个变体）以及 6 首车库主题和三层战斗配乐。

### 代码结构

原版 `index.html` 共 9385 行，分为 `<style>`、`<body>`、three.js、游戏主逻辑和 `<script type="text/plain" id="rooms-node">` 房间服务块。生成版仍保留这些块，只替换资源 URL、音频获取方式和少量载入/网络代码。

| 数据 | 数量 | 解码后大小 |
| --- | ---: | ---: |
| 图片（全景、地表、法线、车辆图标、地图卡片） | 75 个 | 11.3 MiB |
| 音频（语音、拟音、配乐） | 356 段 | 17.4 MiB |
| 工坊环境二进制 | 1 段 | 0.75 MB base64 对应数据 |

### 联机房间

- 服务端接收有限的 JSON 操作（创建、加入、准备、开始、选车、选图、加减电脑、输入），以 60 Hz 推进战斗，每 3 帧或事件发生时发快照。
- 客户端上传前进、转向、瞄准点、开镜和开火；车辆状态、命中和伤害由服务端判定，未点亮的敌车不会下发位置。
- 没有账号和鉴权，只适合本机、局域网或可信环境。

## 验证

```sh
# 1. 确定性构建与原始文件完整性
node scripts/build.mjs
shasum -a 256 reference/index.original.html

# 2. 单人流程；另开终端运行 staticserve
node scripts/selfcheck.mjs --url http://127.0.0.1:12481/ --tag multi
node scripts/selfcheck.mjs --url file://$PWD/reference/index.original.html --tag original
node scripts/imgdiff.mjs shots/original-garage.png shots/multi-garage.png

# 3. 24 辆车、6 张地图、5 种语音、每图一局、12 车出生和全部资源解码审计
node scripts/traverse.mjs --port 12481

# 4. file:// 与静态托管联机失败提示
node scripts/prompts.mjs --url http://127.0.0.1:12481/

# 5. 三客户端房间同步、开火与输入包统计
node scripts/roomcheck.mjs --port 12480
node scripts/servercheck.mjs

# 6. 首屏时间、JS 堆和传输量
node scripts/measure.mjs --url http://127.0.0.1:12481/ --tag multi-final
```

`selfcheck.mjs`、`roomcheck.mjs`、`traverse.mjs`、`prompts.mjs` 和 `measure.mjs` 都使用仓库自带的 `scripts/cdp.mjs` 启动 headless Chrome。可用 `CHROME` 指定 Chrome 路径。截图和测量 JSON 写入被忽略的 `shots/`，日志不要提交。

详细结果和未验证范围见 `docs/self-check.md`。

## 目录

```text
index.html                  构建生成的 HTTP 页面（不要手工编辑）
assets/                     431 个哈希资源 + 工坊 .bin + manifest.json
reference/index.original.html  不可修改的单文件原版
server.js                   Node 房间与静态服务（页面、/assets/、/health、/room）
scripts/build.mjs           从原版生成多文件页面和资源
scripts/solo-6v6.mjs        带唯一命中断言的单人 6 对 6 构建补丁
scripts/staticserve.mjs     无依赖静态 HTTP 服务
scripts/extract-server.mjs  从原版/生成页面提取房间服务代码
scripts/cdp.mjs             Chrome DevTools Protocol 小客户端
scripts/selfcheck.mjs       单人流程、6 对 6 状态与四张截图（原版对照可加 --expect-roster 3）
scripts/traverse.mjs        车辆、地图、语言、6 对 6 出生和全资源遍历
scripts/prompts.mjs         file:// 与联机失败提示检查
scripts/roomcheck.mjs       房间同步、开火和输入包检查
scripts/servercheck.mjs     服务端静态、缓存、压缩、建房和按需地图检查
scripts/measure.mjs         首屏性能测量
scripts/imgdiff.mjs         截图逐像素比较
shots/                      自检输出（不提交）
docs/self-check.md          验证记录
```

## 注意

- 素材许可以页面内「操作说明 → 声音制作与授权」和代码注释为准：贴图和扫描模型来自 Poly Haven（CC0），语音由 Qwen3-TTS、Kokoro、Piper 合成，配乐来自军乐团录音和 CC0 采样库。three.js（MIT）和 ws（MIT）的版权声明都保留在代码里。
- 页面里的车辆参数都是虚构的游戏数值，名称是历史车型名。
