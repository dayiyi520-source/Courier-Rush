/**
 * WeChat Mini Game entry.
 *
 * IMPORTANT: this entry must never import React, App.tsx, main.tsx or any DOM-only module.
 * The shared GameCore renders everything on the canvas created by PlatformAdapter.
 */
import { platform } from '../game/PlatformAdapter';
import { gameCore } from '../game/GameCore';

platform.init();

// Cloud save: fetch + merge in the background. Deliberately not awaited — the first
// frame must not wait on the network. Every failure path keeps local storage as source
// of truth, so this can only ever restore progress, never block the game.
void gameCore.syncCloudSaveOnBoot();

let lastTime = platform.now();

platform.onTouchStart((pos) => gameCore.handlePointerStart(pos));
platform.onTouchMove((pos) => gameCore.handlePointerMove(pos));
platform.onTouchEnd((pos) => gameCore.handlePointerEnd(pos));
platform.onHide(() => gameCore.handleBlur());
platform.onShow(() => {
  // Avoid a giant delta after coming back from the background.
  lastTime = platform.now();
});
platform.onMemoryWarning(() => gameCore.handleMemoryWarning());

const loop = (time: number) => {
  const now = typeof time === 'number' && time > 0 ? time : platform.now();
  const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
  lastTime = now;

  gameCore.update(dt);
  gameCore.render();

  platform.requestFrame(loop);
};

platform.requestFrame(loop);
