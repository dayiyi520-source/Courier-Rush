/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import { platform } from './game/PlatformAdapter';
import { gameCore } from './game/GameCore';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    platform.init(canvas);

    platform.onTouchStart((pos) => gameCore.handlePointerStart(pos));
    platform.onTouchMove((pos) => gameCore.handlePointerMove(pos));
    platform.onTouchEnd((pos) => gameCore.handlePointerEnd(pos));
    platform.onKeyDown((key) => gameCore.handleKeyDown(key));
    platform.onKeyUp((key) => gameCore.handleKeyUp(key));
    platform.onBlur(() => gameCore.handleBlur());

    let lastTime = platform.now();
    let frameId = 0;

    const loop = (time: number) => {
      const dt = Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;

      gameCore.update(dt);
      gameCore.render();

      frameId = platform.requestFrame(loop);
    };

    frameId = platform.requestFrame(loop);

    return () => {
      platform.cancelFrame(frameId);
      platform.cleanup();
    };
  }, []);

  return (
    <div className="flex items-center justify-center w-screen h-screen bg-[#261911] select-none overflow-hidden">
      {/* Zero DOM dependency: 100% of game visuals, menus, HUD, and interactions render on this single Canvas */}
      <div className="relative w-full h-full sm:w-[min(92vw,412px)] sm:h-[min(94vh,892px)] sm:rounded-[32px] overflow-hidden shadow-2xl sm:border-2 border-[#4A2C18] bg-[#FFF8DC] flex items-center justify-center">
        <canvas
          ref={canvasRef}
          className="w-full h-full block cursor-pointer touch-none"
        />
      </div>
    </div>
  );
}
