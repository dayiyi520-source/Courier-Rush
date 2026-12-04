export type AspectMode = 'tall' | 'portrait' | 'compact' | 'wide';

export interface ViewportStageRect {
  left: number;
  width: number;
  right: number;
  top: number;
  bottom: number;
  height: number;
}

export interface WorldRoadBounds {
  horizonY: number;
  topHalf: number;
  botHalf: number;
  topLeft: number;
  topRight: number;
  botLeft: number;
  botRight: number;
}

export interface ViewportMetrics {
  width: number;
  height: number;
  dpr: number;
  safeTop: number;
  safeBottom: number;
  safeHeight: number;
  aspectRatio: number;
  aspectMode: AspectMode;
  scaleFactor: number;
  worldScale: number;
  cx: number;
  cy: number;
  stageLeft: number;
  stageWidth: number;
  stageRight: number;
  /** Compatibility alias: equals stageLeft */
  uiX: number;
}

const BASELINE_WIDTH = 375;
const BASELINE_HEIGHT = 667;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure platform-agnostic responsive viewport adapter.
 * Computes dynamic scale factors, aspect classifications, safe areas,
 * and centered responsive stage bounds from actual container/screen metrics.
 */
export class ViewportAdapter {
  width: number = BASELINE_WIDTH;
  height: number = BASELINE_HEIGHT;
  dpr: number = 1;
  safeTop: number = 0;
  safeBottom: number = 0;
  safeHeight: number = BASELINE_HEIGHT;
  aspectRatio: number = BASELINE_WIDTH / BASELINE_HEIGHT;
  aspectMode: AspectMode = 'portrait';
  scaleFactor: number = 1;
  worldScale: number = 1;
  cx: number = BASELINE_WIDTH * 0.5;
  cy: number = BASELINE_HEIGHT * 0.5;
  stageLeft: number = 0;
  stageWidth: number = BASELINE_WIDTH;
  stageRight: number = BASELINE_WIDTH;

  update(
    width: number,
    height: number,
    dpr: number = 1,
    safeTop: number = 0,
    safeBottom: number = 0
  ): ViewportMetrics {
    const w = Math.max(240, Number.isFinite(width) ? width : BASELINE_WIDTH);
    const h = Math.max(320, Number.isFinite(height) ? height : BASELINE_HEIGHT);
    const sTop = Math.max(0, Number.isFinite(safeTop) ? safeTop : 0);
    const sBot = Math.max(0, Number.isFinite(safeBottom) ? safeBottom : 0);
    const safeH = Math.max(220, h - sTop - sBot);

    this.width = w;
    this.height = h;
    this.dpr = clamp(Number.isFinite(dpr) ? dpr : 1, 1, 3);
    this.safeTop = sTop;
    this.safeBottom = sBot;
    this.safeHeight = safeH;
    this.aspectRatio = w / h;
    this.cx = w * 0.5;
    this.cy = h * 0.5;

    if (this.aspectRatio < 0.52) {
      this.aspectMode = 'tall';
    } else if (this.aspectRatio < 0.68) {
      this.aspectMode = 'portrait';
    } else if (this.aspectRatio < 0.88) {
      this.aspectMode = 'compact';
    } else {
      this.aspectMode = 'wide';
    }

    const scaleX = w / BASELINE_WIDTH;
    const scaleY = safeH / BASELINE_HEIGHT;

    if (this.aspectRatio <= 0.68) {
      this.scaleFactor = clamp(Math.min(scaleX, scaleY * 1.08), 0.72, 1.85);
    } else if (this.aspectRatio < 0.88) {
      this.scaleFactor = clamp(Math.min(scaleX * 0.94, scaleY), 0.70, 1.65);
    } else {
      this.scaleFactor = clamp(Math.min(scaleX * 0.90, scaleY * 0.98), 0.56, 1.50);
    }

    this.worldScale = clamp(Math.min(w / BASELINE_WIDTH, h / BASELINE_HEIGHT), 0.58, 1.80);

    if (this.aspectRatio <= 0.68) {
      this.stageWidth = w;
    } else if (this.aspectRatio < 0.88) {
      this.stageWidth = Math.min(w * 0.94, Math.max(w * 0.86, 420 * this.scaleFactor));
    } else {
      this.stageWidth = Math.min(w * 0.88, Math.max(320, 440 * this.scaleFactor));
    }

    this.stageLeft = (w - this.stageWidth) * 0.5;
    this.stageRight = this.stageLeft + this.stageWidth;

    return this.getMetrics();
  }

  getMetrics(): ViewportMetrics {
    return {
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      safeTop: this.safeTop,
      safeBottom: this.safeBottom,
      safeHeight: this.safeHeight,
      aspectRatio: this.aspectRatio,
      aspectMode: this.aspectMode,
      scaleFactor: this.scaleFactor,
      worldScale: this.worldScale,
      cx: this.cx,
      cy: this.cy,
      stageLeft: this.stageLeft,
      stageWidth: this.stageWidth,
      stageRight: this.stageRight,
      uiX: this.stageLeft,
    };
  }

  getStageRect(): ViewportStageRect {
    return {
      left: this.stageLeft,
      width: this.stageWidth,
      right: this.stageRight,
      top: this.safeTop,
      bottom: this.height - this.safeBottom,
      height: this.safeHeight,
    };
  }

  /** Scales a proportional UI dimension by scaleFactor. */
  s(value: number): number {
    return value * this.scaleFactor;
  }

  /** Scales a 2.5D gameplay world dimension by worldScale. */
  ws(value: number): number {
    return value * this.worldScale;
  }

  /** Computes a responsive font size in px with a readable floor. */
  font(basePx: number, minPx: number = 9): number {
    return Math.max(minPx, Math.round(basePx * this.scaleFactor * 10) / 10);
  }

  /** Computes a responsive stroke width. */
  lw(basePx: number): number {
    return Math.max(1, basePx * this.scaleFactor);
  }

  /** Percentage of total logical canvas width. */
  pctW(ratio: number): number {
    return this.width * ratio;
  }

  /** Percentage of total logical canvas height. */
  pctH(ratio: number): number {
    return this.height * ratio;
  }

  /** Y coordinate measured as a percentage of safe vertical area. */
  safeY(ratio: number): number {
    return this.safeTop + this.safeHeight * ratio;
  }

  /** X coordinate inside the centered UI stage container. */
  stageX(ratio: number): number {
    return this.stageLeft + this.stageWidth * ratio;
  }

  /** Width proportional to the centered UI stage container. */
  stageW(ratio: number): number {
    return this.stageWidth * ratio;
  }

  /** Computes adaptive 2.5D trapezoid road bounds centered on the viewport. */
  worldRoadBounds(horizonY: number): WorldRoadBounds {
    const maxBotHalf = Math.min(147.5 * this.worldScale, this.width * 0.44);
    const roadRatio = maxBotHalf / 147.5;
    const topHalf = 46.5 * roadRatio;
    const botHalf = maxBotHalf;
    return {
      horizonY,
      topHalf,
      botHalf,
      topLeft: this.cx - topHalf,
      topRight: this.cx + topHalf,
      botLeft: this.cx - botHalf,
      botRight: this.cx + botHalf,
    };
  }
}

export const viewportAdapter = new ViewportAdapter();
