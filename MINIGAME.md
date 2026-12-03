# 微信小游戏外壳使用说明

本项目现在同时支持 **Web（Vite）** 与 **微信小游戏**。游戏逻辑、渲染、美术全部共用 `src/game/GameCore.ts` 等代码，只有平台能力由 `PlatformAdapter` 分流。

## 1. 构建

```bash
npm install
npm run build:minigame
```

产物在：

```
dist-minigame/
├── game.js              # esbuild 打包的游戏入口（含 GameCore + 程序化美术）
├── game.json            # 小游戏配置（竖屏、隐藏状态栏）
└── project.config.json  # compileType: "game"，appid 默认 touristappid
```

## 2. 导入微信开发者工具

1. 打开微信开发者工具 → **导入项目**；
2. 项目类型选 **小游戏**；
3. 目录选择本仓库的 **`dist-minigame/`**（不是根目录，也不是 `dist/`）；
4. AppID：
   - 本地体验可直接用 `touristappid`；
   - 真机预览/上传请把 `minigame-shell/project.config.json` 里的 `appid` 换成你的小游戏 AppID，再重新 `npm run build:minigame`；
5. 基础库建议 ≥ 2.19（WebAudio）；编译后即可在模拟器里看到竖屏游戏。

## 3. 平台适配说明

`PlatformAdapter` 在启动时通过 `typeof wx !== 'undefined'` 自动识别环境：

| 能力 | Web | 微信小游戏 |
|---|---|---|
| 主画布 | 传入已有 `<canvas>` | `wx.createCanvas()` |
| 缩放 | 按 CSS 宽度 × DPR 自适应 | 375×667 等比适配屏幕，上下留黑边居中 |
| 触摸 | 鼠标/触摸事件 + DOM rect | `wx.onTouchStart/Move/End/Cancel`，坐标反算到 375×667 |
| 离屏画布 | `document.createElement('canvas')` | `wx.createOffscreenCanvas`（回退 `wx.createCanvas`） |
| 存档 | `localStorage` | `wx.getStorageSync/setStorageSync` |
| 音效 | WebAudio 合成 | `wx.createWebAudioContext()` 合成（不支持时静音，不崩溃） |
| 震动 | `navigator.vibrate` | `wx.vibrateShort/vibrateLong` |
| 前后台 | 无 | `wx.onHide/onShow`，回到前台重置时间步长 |

> 小游戏没有 DOM，所以 Web 分支里使用的 `window/document` 只会在浏览器里执行；游戏核心代码禁止直接使用它们。

## 4. 开发约束（强制）

后续任何改动都要满足：

1. **游戏代码零 DOM**：`src/game/**`（除 `PlatformAdapter.ts`）和 `src/minigame/**` 不得出现 `window.`、`document.`、`localStorage`、`new Image`、`AudioContext`、`requestAnimationFrame(`、`fetch(`、`wx.*`。
2. **只走 `platform`**：输入、存储、音效、震动、帧循环、画布创建全部通过 `platform.*`。
3. **双端补齐**：新增平台能力必须同时实现 Web 与 Wx 分支；不允许只写浏览器版本。
4. **入口隔离**：`src/minigame/main.ts` 不得导入 React / `App.tsx` / `main.tsx`。
5. **每次改动后验证**：

   ```bash
   npm run verify:minigame
   ```

   该命令会先跑边界检查，再重新打包 `dist-minigame/game.js`；不通过就不要提交。

6. **不要手改产物**：`dist-minigame/` 是生成目录（已在 `.gitignore`），源文件在 `src/`、`minigame-shell/`、`scripts/`。
7. **包体**：主包 ≤ 4MB；优先程序化美术，禁止大图 base64 内联。

## 5. 新增平台能力的模板

```ts
// src/game/PlatformAdapter.ts
public shareText(text: string): void {
  if (this.isWxGame && WX) {
    WX.shareAppMessage?.({ title: text });
    return;
  }
  // Web 分支：navigator.share / 复制链接 等
}
```

游戏代码只调用：

```ts
platform.shareText('这单真装不下了');
```

## 6. 已知限制

- 当前是**单机竖屏**小游戏：没有开放数据域、好友排行榜、分享卡片、广告位、分包加载；
- 上下黑边来自 375×667 的等比适配；若要做全面屏，需要把逻辑高度改成安全区动态高度（本轮不做）；
- 音效依赖 WebAudio；部分基础库/机型可能静音，但不会影响游戏；
- `touristappid` 仅用于本地体验，上传前必须换成真实小游戏 AppID。

## 7. 文件职责

| 文件 | 作用 |
|---|---|
| `src/minigame/main.ts` | 小游戏入口：初始化平台、注册触摸、驱动 GameCore |
| `src/game/PlatformAdapter.ts` | Web/Wx 双端平台适配 |
| `minigame-shell/game.json` | 小游戏竖屏配置 |
| `minigame-shell/project.config.json` | 开发者工具项目配置（compileType: game） |
| `scripts/build-minigame.mjs` | esbuild 打包 + 拷贝壳文件到 `dist-minigame/` |
| `scripts/check-minigame.mjs` | 边界检查（禁止 DOM/wx 直调） |

## 8. 单指操作（L4+）

- 自动巡航：不需要长按加速，车辆自动保持巡航速度。
- 左右滑动切道。
- 右下角**一个情境键**：
  - 前方 lane 有行人/宠物 → **喇叭**；
  - 前方有减速带/积水/围挡/慢车 → **刹车**；
  - 前方干净 → **冲刺**（短加速）。
- 扑救：包裹掉落时，点屏幕任意位置（包括情境键）都能接住。
- L1–L3 只有滑动，不出现情境键，避免和教学抢注意力。

## 9. 信任与分享规则

- 排行榜已明确标注为 **本地练习榜**：NPC 陪练、非实时好友排行；标题、入口、分享文案统一使用“练习榜”，不再伪装成真实单王榜。
- 分享/海报中的骑手名使用玩家自己的 `Lv + 称号`，不再写死“阿强”。
- 2360 的假登顶提示已删除；只有本地练习收益真正超过榜首（2380）才提示第 1 名。
- “保存海报”已接入 `wx.canvasToTempFilePath` + `wx.saveImageToPhotosAlbum`：
  - 相册权限被拒时会弹窗引导去设置；
  - Web 端回退为下载 PNG。
- 原先“免费 +60% 小费”已移除，改为**激励视频**：
  - 在 `GameConfig.ts` 填入 `REWARDED_AD_UNIT_ID` 后才显示按钮；
  - 未填时按钮完全隐藏，不送免费奖励；
  - 只有 `onClose` 返回 `isEnded === true` 才发奖励。

## 10. 埋点与远程配置

- 事件通过 `PlatformAdapter.trackEvent` 写入本地队列：
  - 存储键：`courier_rush_v2_analytics_queue`（最多 120 条，可在微信开发者工具 Storage 里查看）；
  - 小游戏环境同时尝试 `wx.reportAnalytics`（需在小程序后台配置事件）。
- 已埋事件：
  - `app_launch`
  - `level_start`
  - `tutorial_step`（lobby_cta / pickup_select / pickup_confirm / packing_place / depart / swipe / deliver / skip）
  - `level_complete`
  - `level_fail`（reason: timeout / tower_drop / not_enough_deliveries / time）
  - `upgrade_buy`
  - `share_click` / `share_result`
  - `save_poster_click` / `save_poster_result`
  - `ad_request` / `ad_result`
- 远程配置：
  - 在 `src/game/Telemetry.ts` 设置 `REMOTE_CONFIG_URL`（HTTPS，需加入微信 request 合法域名）；
  - 本地覆盖：写入 `remoteConfig` 存档，例如 `{ "packingTime": 22, "expressPatienceFloor": 9, "tutorialEnabled": true }`；
  - 当前支持的字段：`packingTime`、`expressPatienceFloor`、`tutorialEnabled`。

## 11. 当前约束（新增功能时）

- 任何新玩法/新页面必须仍然走 `GameCore` + canvas，不得引入 DOM。
- 新增平台能力（广告、分享、相册、网络）必须写在 `PlatformAdapter` 的双端分支里。
- 新功能上线前补对应埋点；失败路径要记录原因。
- 修改后执行 `npm run verify:minigame`，再导入 `dist-minigame/`。

## 12. P0 碰撞后果（本轮）

碰撞不再只是扣时间：

- **轻碰**（行人/宠物）：-1.5s，货塔轻晃，风险 +0.07；
- **中碰**（减速带/积水）：-2.0~2.2s，货塔明显晃动，风险 +0.17；
- **重碰**（围挡/追尾慢车）：-3.0~3.5s，货塔大幅晃动，风险 +0.3；L4+ 触发 **0.8s 摔车** 与 1.2s 无敌帧。
- L1–L3 只保留货塔晃动，不摔车；L4+ 才开启摔车，避免劝退。
- 零碰撞且至少送达 1 单：结算 **+¥80 零碰撞奖励**，小票单独一行显示。
- 埋点新增：`collision`（tier/crash）、`crash`、`clean_run`。

## 13. P1：货损赔偿 / 摔倒动画 / 教学碰撞提示

- 中碰/重碰会选中一个在途订单造成货损：
  - 易碎：1/2 点裂痕，3 点摔碎，赔偿 ¥40；
  - 奶茶：1/2 点洒出，3 点全洒，赔偿 ¥25；
  - 普通/长件/风扇：1/2 点压皱，3 点压坏，赔偿 ¥10。
- 货损只影响该单交付时的收益，不在行驶中偷偷扣金币；结算单合并为“扣款 / 超时 / 货损”一行。
- 重碰摔车时，主角/车/货塔会整体倾斜、下沉并伴随尘土，0.8s 后恢复。
- L1–L3 碰撞会额外弹出教学提示（扣时间 / 货塔晃 / 会掉件），3 秒内不重复。
- 新增埋点：`cargo_damage`、`run_summary`。

## 14. P2：修车广告 / 榜单维度 / 碰撞调参

- 重碰后若配置了 `REWARDED_AD_UNIT_ID`，会显示“🎬 修车保货”：
  - 看完整段激励视频后：清摔车、清塔风险、+2s、修复一个受损订单；
  - 每局一次；广告播放期间游戏冻结；失败可再试。
- 练习榜新增两个维度：
  - **零碰撞**：当日零碰撞且至少送达 1 单的局数；
  - **完整**：当日没有丢件且至少送达 1 单的局数。
  - 榜单仍是 **本地 NPC 练习榜**；接云榜后直接替换数据源即可，维度和字段已就位。
- 碰撞调参远程字段：
  - `collisionTimeScale`（0.5–1.5）：碰撞时间惩罚倍率；
  - `collisionRiskScale`（0.5–1.5）：碰撞货塔风险倍率。
- 每局结束额外上报 `run_summary`（碰撞数、是否零碰撞、是否丢件、货损金额），用于按碰撞率调平衡。

## 15. 真实排行榜（本地服务 → 生产后端）

### 本地启动

```bash
npm run leaderboard:server
```

- 服务端口默认 `8787`，健康检查：`GET http://127.0.0.1:8787/api/health`
- 数据文件：`server/data/leaderboard.json`（已 gitignore）
- 接口：
  - `GET /api/leaderboard?tab=earnings|tower|single|clean|intact&limit=20`
  - `POST /api/leaderboard/submit`
- Web 端默认地址：`http://127.0.0.1:8787`（见 `Leaderboard.ts` 的 `DEFAULT_LEADERBOARD_API_URL`）
- **小游戏默认离线**：不在启动时请求 localhost，避免 DevTools 没有服务时出现 `ERR_CONNECTION_REFUSED` 红字
- 小游戏联机测试：先运行 `npm run leaderboard:server`，再写 Storage：
  `courier_rush_v2_leaderboardApiUrl = "http://127.0.0.1:8787"`（重启小游戏生效）
- 想改地址而不重新构建：在 Storage 写入 `leaderboardApiUrl`，例如：
  `courier_rush_v2_leaderboardApiUrl = "https://your-domain.com"`
- 微信真机/正式版必须使用 **HTTPS** 并加入微信 request 合法域名；本地开发者工具可在“详情 → 本地设置”里勾选“不校验合法域名”测试。

### 玩家身份

- 首次启动生成并保存 `leaderboardPlayerId`；
- 默认昵称是 `老街骑手 XXXX`，保存在 `leaderboardAlias`；
- 目前是设备级匿名身份，不是微信 openid；正式上线建议用 `wx.login` + 服务端换 openid，防刷与跨设备。

### 离线兜底

- 服务器不可用时，排行榜显示“离线练习榜”/“离线缓存榜”，不影响游戏；
- 每局结束仍会异步提交；失败会存 `leaderboardPending`，下次启动/刷新时重试。

### 节日榜接口

- `GET /api/festival/leaderboard?festivalId=...&limit=20`
- `POST /api/festival/submit`
- 数据文件：`server/data/festivals.json`（gitignore）
- 同一节日取玩家最高单局收益；节日榜与主榜独立。
- 挑战榜：
  - `GET /api/challenge/leaderboard?mode=daily|endless&limit=20`
  - `POST /api/challenge/submit`
  - 数据文件：`server/data/challenges.json`；每日榜按服务器日期重置，无尽榜累计最高。

### 上线前

- 把 JSON 文件换成数据库（MySQL/Redis/云开发）；
- 服务端做登录态/签名校验，限制异常分数；
- 配置 HTTPS、微信合法域名、备份与监控；
- 当前服务端只是最小可运行实现，验证竞品/数值前够用，不是生产级。

## 16. 难度与经济第一轮调参

### 目标曲线（上限改为 6）

| 关卡 | 目标单量 |
|---|---|
| L1 | 1 |
| L2–L6 | 2 |
| L7–L11 | 3 |
| L12–L16 | 4 |
| L17–L21 | 5 |
| L22–L36 | 6 |

- 原 L21+ 目标 8 单在塔高 7 的容量下不可达，已修复。
- L4–L5 只加机制、不再同时加单量，降低首次摔车+天气+突发的叠加挫败。

### 失败熟练加成

- 同一关连续失败 ≥2 次，下一局自动 **+5 秒**；
- 通关后清零；按关卡保存，切关重置；
- 驾驶界面显示“💪 熟练加成 · 本局 +5s”。

### 经济产出

- 3★ 评价：`60 + 4×关卡`；2★ 约一半；1★ 约 1/4；
- 零碰撞：`40 + 2×关卡`；
- 整箱大满贯：`60 + 2×关卡`；
- 基础运费：`×(1 + 0.02×(关卡-1))`；
- 首通奖励：`80 + 4×关卡`，只发一次；
- 升级总价约 **8,500**：
  - 箱子 0 / 300 / 800 / 1800
  - 车 0 / 250 / 700 / 1600
  - 配件 0 / 350 / 900 / 1800
- 目标：首件升级 1–2 局，全部升级约 25–35 局。

### 广告

- 暂无广告位 ID，两个激励视频位置继续预留并隐藏；
- 不新增插屏/Banner，等有 ID 后再开。

## 17. 金币消耗口：涂装（纯外观）

车库新增第 4 个 Tab **涂装**：

| 涂装 | 价格 | 效果 |
|---|---|---|
| 原厂黄 | 0 | 保留当前座驾原色 |
| 老街红 | 600 | 朱红车身 + 金色点缀 |
| 夜市霓虹 | 1200 | 青绿车身 + 霓虹粉 |
| 赛博紫 | 2200 | 深紫车身 + 电光蓝 |

- 只改外观：车漆、角色围巾/配色，不影响速度、耐久、收益；
- 与座驾升级兼容：涂装覆盖车漆，座驾仍提供速度；
- 生效范围：大厅英雄、跑单时的电动车与骑手；
- 金币总消耗口约 17,400（升级 8,500 + 座驾涂装 4,000 + 货塔涂装 4,900）；
- 埋点：`cosmetic_buy` / `cosmetic_equip`。

### 货塔涂装（第 5 个 Tab）

| 涂装 | 价格 | 效果 |
|---|---|---|
| 原木货架 | 0 | 标准木架 |
| 朱漆货塔 | 800 | 朱红木架 + 金色绑带 |
| 霓虹货塔 | 1500 | 深色货架 + 青色绑带 |
| 赛博货塔 | 2600 | 紫黑货架 + 电光蓝 |

- 只改货塔平台/顶面/小旗，不影响容量、重心、速度；
- 生效范围：装车货架与驾驶时的货塔底座；
- 与座驾涂装、货箱升级互不冲突。

## 18. 节日轮换（每 3 天一个）

5 个节日按固定顺序轮换，每个持续 **3 天**，15 天走完一轮：

| 顺序 | 节日 | 玩法 | 完成奖励 |
|---|---|---|---|
| 1 | 春节不打烊 | 年货礼盒/年货大件/返乡热饮；额外新春小费 | +¥400 · 新春红运 |
| 2 | 中秋团圆夜 | 中秋月饼（易碎）、桂花茶；黄昏灯笼 | +¥400 · 月圆单王 |
| 3 | 双十一爆仓日 | 底薪运费×2、爆仓大件 | +¥500 · 爆仓王者 |
| 4 | 雨季盖雨布 | 强制雨天、防水包裹 | +¥300 · 雨中飞骑 |
| 5 | 冬日暖送 | 热红酒/新年贺卡、黄昏冷风 | +¥400 · 冬日暖骑 |

规则：

- 不再使用真实节日日期；所有玩家按安装日期都能在 15 天内体验全部 5 个节日；
- 只有**进行中**的节日能开启；列表显示“X 天后”；
- 节日挑战固定 **120 秒**、目标 **5 单**，全机制；
- 强制对应天气；包裹换成节日主题名称，叠加小费/运费倍率；
- 节日奖励**每轮（3 天）每个节日只能领一次**，完成后进入徽章收藏；
- 节日不推进普通关卡、不抢首通；
- 当前节日、剩余天数、下一轮顺序显示在节日日历里。

测试用：

- Storage 写 `courier_rush_v2_festivalOverride = "spring_festival"` 可强制某节日进行中；
- 清空该键恢复 3 天轮换。

## 19. 节日做深：独立榜 / 限定涂装

### 节日轮换配置

轮换顺序、3 天时长、5 个节日全部在 `Festivals.ts` 中；不再使用真实日期或远程日期窗口。

### 节日独立排行榜

- 节日结算自动提交最高单局收益；
- 节日日历页“🏆 节日榜”查看前 10；
- 服务端按 `festivalId + playerId` 取最高分；
- 服务器不可用时显示缓存/离线提示，不影响节日游玩。

### 节日限定涂装

- 每个节日完成一次（目标 5 单）解锁对应**限定座驾涂装 + 限定货塔涂装**：
  - 春节：新春舞狮 / 年味货塔
  - 中秋：桂月流金 / 月宫货塔
  - 冬日：雪夜青 / 雪松货塔
- 限定涂装不卖金币，只作为节日完成奖励；
- 装备入口在车库第 4/5 个 Tab，超过 4 件后分页（上一页/下一页）；
- 未解锁时卡片显示“节日限定 · 完成 XX”，不会误扣金币。

## 20. 新街区：江边码头 / 山城站台（36 → 54 关）

新增两个 9 关街区：

| 街区 | 关卡 | 机制 |
|---|---|---|
| 江边码头·清晨鱼市 | 37–45 | 横风推车 + 路面湿滑；鱼车/海鸥/集装箱氛围 |
| 山城坡道·老火车站 | 46–54 | 坡度重心漂移 + 站台人流；山脊/站牌/坡道箭头 |

实现方式：

- `DistrictThemeId` 扩展 6 个街区；
- 关卡地图改为 6 个 Tab，共 54 关；
- 码头沿用 day 底色，叠加江水/集装箱/吊机/海鸥/“江边码头”标识；
- 山城沿用 night 底色，叠加山脊/站牌/坡道箭头/“山城站”标识；
- 横风：`getDistrictWindBonus()` 叠加到变道与巡航风偏，同时湿滑降低抓地；
- 坡度：`getDistrictSlope()` 影响车速与货塔侧倾，提高重心风险；
- HUD 显示「🌊 码头横风 · 路面湿滑」/「⛰ 山城坡道 · 重心漂移」。

这是**第一版**：视觉用叠加层实现，下一步可以补码头/山城专属障碍（海鸥俯冲、鱼车、列车进站、站台停靠）和专属 NPC。


## 21. 新街区专属内容（P0）

### 码头

- 海鸥：江面/低空盘旋的鸥群；
- 鱼车：左侧鲜鱼摊车 + 码头工人；
- 湿滑木板：码头木栈道 + 降低抓地（横风叠加湿滑）；
- 横风：变道/巡航风偏加强。

### 山城站

- 列车：远处进站列车；
- 站台人流：右侧站台候车人群；
- 行李车：左侧行李推车；
- 坡道停靠：车速 ≤95 送达 +¥30（HUD 提示，教学里说明）。

### 教学

- 首次进入码头：`横风会推车！提前反向切道，湿滑路面早点刹车`
- 首次进入山城：`坡道会让货塔侧倾！上坡收油，站台慢速停靠有奖励`
- 每个街区只提示一次，保存在本地。

## 22. 每日挑战 / 无尽冲分（P1）

大厅右上角新增 **挑战** 入口：

| 模式 | 规则 | 榜单 |
|---|---|---|
| 每日挑战 | 120 秒 · 目标 5 单 · 固定全机制 | 每日榜，服务器 00:00 重置 |
| 无尽冲分 | 180 秒起 · 送达加时 · 不限单量 | 累计最高分 |

- 挑战不推进普通关卡、不拿首通、不影响关卡进度；
- 分数自动提交；Hub 显示前 3；
- 服务端 JSON 存储，正式上线前换数据库；
- 与节日榜/主榜共用同一套请求/缓存降级逻辑。

**注意**：无尽模式是“送达加时”的限时冲分，不是无限时长；如果后续要做真无尽，需要单独设计失败/复活规则。

## 23. P0/P1 补全：真实障碍、图鉴 NPC、每日种子

### 码头/山城独立障碍

现已接入障碍池（不是氛围层）：

- `gull` 海鸥：横向 AI 漂移，轻碰；
- `fish_cart` 鱼车：慢速重障碍；
- `luggage_cart` 行李车：慢速重障碍；
- `train` 列车：大型慢速重障碍（当前是车道障碍，不是横穿列车）；
- `dock_worker` 码头工人：可鸣笛清道；
- `station_crowd` 站台人流：可鸣笛清道。

码头权重：海鸥/鱼车/码头工人/湿滑积水；
山城权重：列车/行李车/站台人流/减速带。
渲染带“鱼车抢道/行李车/列车进站/站台人流/码头工人”标签。

### 图鉴 NPC

新增 4 位，图鉴第 3 页「码头山城」：

- 鱼市陈叔（fishmonger）
- 码头阿海（dockworker）
- 站台值班员老周（station_attendant）
- 行李搬运工阿力（porter）

每人 4 章故事、专属台词、地标标签、骨架配色。

### 每日挑战种子

- 每日挑战启动时用本地日期生成 **mulberry32 种子**；
- 种子只传给取件货架和障碍生成器，**不再全局替换 `Math.random`**（避免 DevTools worker 异常）；
- 同一天所有玩家的货架、障碍、包裹序列一致；
- 结算/返回大厅时恢复原 RNG；
- 无尽模式不锁种子。

### 无尽模式

保持“送达加时”：180 秒起，每次送达 +3/+5 秒；不做无限时长，必须持续送达才活得久。

已知限制：

- 列车目前是车道大障碍，不是横向进站列车；
- 障碍美术为第一版，后续可补海鸥俯冲/鱼车横移/列车横穿；
- 挑战 Hub 只显示前 3。

## 24. DevTools 输入与竖屏黑边修复

- 微信触摸事件兼容 `clientX/pageX/x` 三种字段，修复部分基础库/模拟器点击无响应；
- 补上 `CHALLENGE` 状态的点击分发，挑战 Hub 按钮可点击；
- 竖屏上下留白从纯黑改为**夜市场景渐变填充**（顶部紫黑夜空、底部暖色地面），不再出现黑边；
- 固定 375×667 设计仍居中显示；若要做真正全面屏铺满，需要把逻辑画布改成 375×812 并重排 UI，属于下一阶段工作。

## 25. 教学暂停与全屏背景延伸

- 教学关（L1–L3）在装车界面显示引导条时，装车倒计时**暂停**，不会出现负数；
- 「跳过」在 pointerStart 阶段也会命中，不用等 pointerEnd；
- 倒计时最低夹到 0，不会出现 `-28.7s`；
- 小游戏竖屏上下原本是 375×667 安全区；现在大厅/装车/车库/图鉴等页面会把背景延伸到上下留白，不再是纯黑；
- 固定 375×667 的内容仍居中；要 100% 内容铺满 iPhone 12，需要 375×812 重排，属于后续工作。


## 26. DevTools 编译条件与点击诊断

- `dist-minigame` 现在带 `project.private.config.json`，其中 `condition` 为空，避免残留的“小程序自定义编译条件”引用 app.json；
- DevTools 若仍报 `app.json 中未定义自定义编译中指定的启动页面`：
  1. 关闭项目；
  2. 重新导入 `dist-minigame`，项目类型选 **小游戏**；
  3. 编译模式切回 **普通编译**，清掉自定义编译条件；
  4. 清缓存后重新编译。
- 任意点击会画一个 **黄色扩散圆环**：
  - 有圆环 = 触摸事件已到 canvas；
  - 无圆环 = 触摸事件/编译类型问题，不是按钮命中区。
- 顶部黑色是 iOS 状态栏/刘海区域；`game.json` 已设 `showStatusBar:false`，开发者工具模拟器仍可能显示。底部背景已延伸；完全铺满内容需 375×812 重排。
