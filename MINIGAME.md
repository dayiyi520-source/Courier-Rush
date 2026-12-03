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
