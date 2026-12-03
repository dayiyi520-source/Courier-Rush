# 微信小游戏跨平台开发全局架构规范 (Global Architecture Rules for WeChat Mini Game Migration)

本规范是《这单真装不下了 / Courier Rush》项目的核心架构准则，所有代码必须严格遵守，以确保未来可以零障碍迁移至微信小游戏（WeChat Mini Game）运行环境。

## 1. 零 DOM 依赖渲染
- 所有游戏画面、UI 按钮、菜单、弹窗、计分文本、特效及交互，必须全部绘制在单个 `<canvas>` 上。
- 严禁在游戏核心逻辑与 UI 中使用任何 HTML 标签（如 `<div>`、`<button>`、`<span>` 等）或 CSS 来实现游戏界面与交互。

## 2. 平台接口隔离（Adapter 模式）
- 严禁在游戏核心逻辑中直接调用 `window`、`document`、`localStorage`、`new Audio()` 或 `fetch()`。
- 所有平台相关操作必须通过 `PlatformAdapter.ts` 进行封装：
  - `getCanvas()`：获取主画布与上下文
  - `onTouchStart / onTouchMove / onTouchEnd`：统一触摸与鼠标输入
  - `saveData(key, value) / loadData(key)`：本地存档
  - `playSound(name)`：音效播放
  - `requestFrame(callback)`：主循环驱动

## 3. 纯逻辑与渲染解耦
- 将游戏状态机、数值计算、碰撞检测、网格装车逻辑、三车道跑酷关卡生成放在独立的 `GameCore.ts` 中，做到与平台特性完全解耦。

## 4. 资源管理规范
- 所有图片和音频必须通过统一的 `ResourceManager` 进行预加载或程序化绘制生成，禁止使用 base64 内联大图或直接操作 `<img>` 标签加载。

## 5. 移动端竖屏优先
- 默认按手机竖屏比例（逻辑分辨率 375x667 + `devicePixelRatio` 高清适配）设计布局与触控热区。

## 6. 性能优化
- 通过对象池（Object Pool）技术减少垃圾回收（GC）压力，并合理控制帧率。

## 7. 小游戏外壳与强制校验
- 仓库内置了微信小游戏外壳：`src/minigame/main.ts` + `minigame-shell/` + `scripts/build-minigame.mjs`。
- **导入目录固定为 `dist-minigame/`**（由 `npm run build:minigame` 生成），不要在微信开发者工具里直接导入仓库根目录或 `dist/`。
- 所有游戏代码（`src/game/**`，`PlatformAdapter.ts` 除外）与 `src/minigame/**` 必须通过 `npm run check:minigame`；该检查会阻止 `window`、`document`、`localStorage`、`AudioContext`、`new Image`、`requestAnimationFrame`、`fetch`、`wx.*` 等直接调用。
- 新增任何平台能力（分享、广告、震动、音频、存储、生命周期等）时，必须**同时**补齐 `PlatformAdapter` 的 Web 分支与 Wx 分支，再在游戏代码中通过 `platform.*` 调用；只写 Web 分支视为未完成。
- 小游戏入口 `src/minigame/main.ts` 不得导入 React、`App.tsx`、`main.tsx` 或任何 DOM-only 模块。
- 每次功能改动后至少执行：`npm run verify:minigame`（边界检查 + 构建），并确认 `dist-minigame/game.js` 可被开发者工具加载。
- 主包必须 ≤ 4MB；新增图片/音频优先程序化生成，必要时走分包或远程资源，不得把大图 base64 内联。
