/**
 * Platform Adapter for WeChat Mini Game cross-platform compatibility.
 * Encapsulates canvas & HiDPI scaling, unified pointer/touch & keyboard input,
 * offscreen canvas creation, local storage, Web Audio sound synthesis, and main loop driver.
 */

import { viewportAdapter } from './ViewportAdapter';

declare const wx: any;
const WX = typeof wx !== 'undefined' ? wx : null;

/**
 * Cloud development config. LEADERBOARD_USE_CLOUD is the master switch:
 * false => the game behaves exactly as before (offline leaderboard), safe for launch.
 * Set to true only after the cloud function is deployed and verified on a real device.
 */
export const CLOUD_ENV_ID = 'rush-d1g7sd5ng875c0ce3';
export const LEADERBOARD_USE_CLOUD = false;
const CLOUD_FUNCTION_NAME = 'leaderboard';
const CLOUD_URL_PREFIX = 'cloud:';

/**
 * Cloud save master switch. Unlike the leaderboard, progress sync is on by default:
 * losing local progress (new device / cleared cache) is far worse than a silent
 * cloud failure, because every failure path falls back to local storage.
 */
export const CLOUD_SAVE_ENABLED = true;
const CLOUD_SAVE_FUNCTION_NAME = 'saves';
/** Maps the existing HTTP endpoint paths to cloud function action names. */
const CLOUD_ACTION_MAP: Record<string, string> = {
  '/api/leaderboard': 'getLeaderboard',
  '/api/leaderboard/submit': 'submitLeaderboard',
  '/api/percentile': 'getPercentile',
  '/api/city/leaderboard': 'getCityLeaderboard',
  '/api/challenge/leaderboard': 'getChallengeLeaderboard',
  '/api/challenge/submit': 'submitChallenge',
  '/api/challenge/percentile': 'getChallengePercentile',
  '/api/festival/leaderboard': 'getFestivalLeaderboard',
  '/api/festival/submit': 'submitFestival',
};
/** Extract path + query from a cloud: URL, tolerating cloud:/ and cloud:// forms. */
function parseCloudUrl(url: string): { action: string; query: string } {
  const raw = url.replace(/^cloud:\/*/, '');
  const qIndex = raw.indexOf('?');
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const query = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
  return { action: CLOUD_ACTION_MAP[path] || path, query };
}

export interface PointerEventData {
  x: number;
  y: number;
  isTouch: boolean;
}

export type SoundName =
  | 'tap'
  | 'pack'
  | 'rotate'
  | 'remove'
  | 'seal'
  | 'horn'
  | 'deliver'
  | 'crash'
  | 'brake'
  | 'pickup'
  | 'upgrade'
  | 'victory'
  | 'combo'
  | 'timeout'
  | 'alert'
  | 'tape'
  | 'doorbell'
  | 'bark'
  | 'skid'
  | 'spring';

export interface OffscreenCanvasSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

export class PlatformAdapter {
  public logicalWidth: number = 375;
  public logicalHeight: number = 667;
  public safeTop: number = 0;
  public safeBottom: number = 0;
  private dpr: number = 1;
  /** Render scale factor for offscreen crispness and main canvas sizing. */
  private renderScale: number = 1;

  private isWxGame: boolean = !!WX;
  private displayW: number = 375;
  private displayH: number = 667;
  private fitScale: number = 1;
  private offsetX: number = 0;
  private offsetY: number = 0;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private audioCtx: AudioContext | null = null;
  private isMuted: boolean = false;
  private bgmEnabled: boolean = true;
  private sfxEnabled: boolean = true;
  private reducedMotion: boolean = false;
  private highContrast: boolean = false;
  private isAppHidden: boolean = false;
  private bgmTimer: number = 0;
  private bgmStep: number = 0;
  private bgmMode: 'off' | 'lobby' | 'driving' = 'off';
  private humTimer: number = 0;
  private isPointerDown: boolean = false;

  private gameClubButton: any = null;
  private gameClubTapListener: (() => void) | null = null;
  private gameClubWantedVisible: boolean = false;
  private gameClubOpenlink: string = '';
  private gameClubRect = { left: -9999, top: -9999, width: 40, height: 40 };
  private gameClubRectApplied = { left: -9999, top: -9999, width: 40, height: 40 };
  private rewardedAdCache: Record<string, any> = {};
  private activeRewardedAdCleanup: (() => void) | null = null;

  private hideListeners: (() => void)[] = [];
  private showListeners: (() => void)[] = [];
  private memoryWarningListeners: ((level?: number) => void)[] = [];

  private pointerListeners: {
    start: ((pos: PointerEventData) => void)[];
    move: ((pos: PointerEventData) => void)[];
    end: ((pos: PointerEventData) => void)[];
  } = { start: [], move: [], end: [] };

  private keyListeners: {
    down: ((key: string) => void)[];
    up: ((key: string) => void)[];
    blur: (() => void)[];
  } = { down: [], up: [], blur: [] };

  private shareConfig: { title: string; imageUrl?: string; query?: string } = {
    title: '这单真装不下了！我在清风老街叠危楼送外卖，你能顶几层不翻车？',
    query: 'from=share',
  };

  private cleanupFns: (() => void)[] = [];

  private updateViewportMetrics(
    wCss: number,
    hCss: number,
    dpr: number,
    safeTopCss: number = 0,
    safeBottomCss: number = 0
  ): void {
    const safeW = Math.max(240, wCss || 375);
    const safeH = Math.max(320, hCss || 667);
    this.displayW = safeW;
    this.displayH = safeH;
    this.dpr = Math.max(1, Math.min(dpr || 1, 2.5));

    this.logicalWidth = safeW;
    this.logicalHeight = safeH;
    this.fitScale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.renderScale = Math.max(1, Math.min(3.0, this.dpr));
    this.safeTop = Math.max(0, Math.min(108, Math.round(safeTopCss)));
    this.safeBottom = Math.max(0, Math.min(54, Math.round(safeBottomCss)));

    viewportAdapter.update(this.logicalWidth, this.logicalHeight, this.dpr, this.safeTop, this.safeBottom);
  }

  private suspendAudio(): void {
    try {
      if (this.audioCtx && this.audioCtx.state === 'running') {
        void this.audioCtx.suspend?.();
      }
    } catch {
      // Ignore Web Audio / WeChat audio suspend errors
    }
  }

  private resumeAudio(): void {
    if (this.isMuted || this.isAppHidden) return;
    try {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume?.();
      }
    } catch {
      // Ignore Web Audio / WeChat audio resume errors
    }
  }

  private readWxWindowMetrics(): {
    w: number;
    h: number;
    dpr: number;
    safeTop: number;
    safeBottom: number;
  } {
    const winInfo = WX?.getWindowInfo ? WX.getWindowInfo() : null;
    const sys = winInfo || (WX?.getSystemInfoSync ? WX.getSystemInfoSync() : null);
    const w = sys?.windowWidth || 375;
    const h = sys?.windowHeight || 667;
    const dpr = sys?.pixelRatio || 1;
    const rawSafeTop = Math.max(0, sys?.safeArea?.top ?? sys?.statusBarHeight ?? 0);
    let capsuleBottom = 0;
    try {
      const menuRect = WX?.getMenuButtonBoundingClientRect?.();
      if (menuRect && typeof menuRect.bottom === 'number' && menuRect.bottom > 0) {
        capsuleBottom = Math.ceil(menuRect.bottom + 4);
      }
    } catch {
      // Optional on older base libraries / mock environments
    }
    const safeTop = Math.max(rawSafeTop, capsuleBottom);
    const safeBottom = sys?.safeArea?.bottom ? Math.max(0, h - sys.safeArea.bottom) : 0;
    return { w, h, dpr, safeTop, safeBottom };
  }

  public init(canvas?: HTMLCanvasElement): void {
    this.installWxErrorHook();
    this.cleanup();

    if (this.isWxGame && WX) {
      // Cloud SDK is initialized lazily, only when a cloud feature is actually enabled.
      // With both switches off no cloud code runs at all.
      if ((LEADERBOARD_USE_CLOUD || CLOUD_SAVE_ENABLED) && WX.cloud && typeof WX.cloud.init === 'function') {
        try {
          WX.cloud.init({ env: CLOUD_ENV_ID, traceUser: true });
        } catch {
          // Cloud init failure is non-fatal; HTTP/offline path remains available.
        }
      }
      const m = this.readWxWindowMetrics();
      this.updateViewportMetrics(m.w, m.h, m.dpr, m.safeTop, m.safeBottom);

      const main = canvas || (WX.createCanvas ? WX.createCanvas() : null);
      if (!main) return;
      this.canvas = main as HTMLCanvasElement;
      main.width = Math.round(this.displayW * this.dpr);
      main.height = Math.round(this.displayH * this.dpr);
      this.ctx = main.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
      if (this.ctx) {
        this.ensureCanvasCompat(this.ctx);
        this.ctx.setTransform(
          main.width / this.logicalWidth,
          0,
          0,
          main.height / this.logicalHeight,
          0,
          0
        );
        this.ctx.imageSmoothingEnabled = true;
      }
      this.loadAudioAndAccessibilitySettings();
      this.setupInputListeners();

      const onResize = (res?: { windowWidth?: number; windowHeight?: number }) => {
        const latest = this.readWxWindowMetrics();
        const nw = res?.windowWidth || latest.w;
        const nh = res?.windowHeight || latest.h;
        this.updateViewportMetrics(nw, nh, latest.dpr, latest.safeTop, latest.safeBottom);
        if (this.canvas) {
          this.canvas.width = Math.round(this.displayW * this.dpr);
          this.canvas.height = Math.round(this.displayH * this.dpr);
        }
      };
      WX.onWindowResize?.(onResize);
      this.cleanupFns.push(() => {
        WX.offWindowResize?.(onResize);
      });

      const onWxHide = () => {
        this.isAppHidden = true;
        this.isPointerDown = false;
        this.suspendAudio();
        this.gameClubButton?.hide?.();
        this.keyListeners.blur.forEach((cb) => cb());
        this.hideListeners.forEach((cb) => cb());
      };
      const onWxShow = () => {
        this.isAppHidden = false;
        this.resumeAudio();
        if (this.gameClubWantedVisible) this.gameClubButton?.show?.();
        this.showListeners.forEach((cb) => cb());
      };
      const onAudioIntBegin = () => {
        this.suspendAudio();
      };
      const onAudioIntEnd = () => {
        this.resumeAudio();
      };
      const onMemWarn = (res?: { level?: number }) => {
        this.memoryWarningListeners.forEach((cb) => cb(res?.level));
      };
      WX.onHide?.(onWxHide);
      WX.onShow?.(onWxShow);
      WX.onAudioInterruptionBegin?.(onAudioIntBegin);
      WX.onAudioInterruptionEnd?.(onAudioIntEnd);
      WX.onMemoryWarning?.(onMemWarn);
      this.cleanupFns.push(() => {
        WX.offHide?.(onWxHide);
        WX.offShow?.(onWxShow);
        WX.offAudioInterruptionBegin?.(onAudioIntBegin);
        WX.offAudioInterruptionEnd?.(onAudioIntEnd);
        WX.offMemoryWarning?.(onMemWarn);
      });

      try {
        WX.showShareMenu?.({
          withShareTicket: true,
          menus: ['shareAppMessage', 'shareTimeline'],
        });
        const onShareApp = () => ({
          title: this.shareConfig.title,
          ...(this.shareConfig.imageUrl ? { imageUrl: this.shareConfig.imageUrl } : {}),
          query: this.shareConfig.query || `share=${Date.now()}`,
        });
        const onShareTimeline = () => ({
          title: this.shareConfig.title,
          ...(this.shareConfig.imageUrl ? { imageUrl: this.shareConfig.imageUrl } : {}),
          query: this.shareConfig.query || `timeline=${Date.now()}`,
        });
        WX.onShareAppMessage?.(onShareApp);
        WX.onShareTimeline?.(onShareTimeline);
        this.cleanupFns.push(() => {
          WX.offShareAppMessage?.(onShareApp);
          WX.offShareTimeline?.(onShareTimeline);
        });
      } catch {
        // share menu optional in mock/old environments
      }
      return;
    }

    this.canvas = canvas || null;
    if (!this.canvas) return;
    const cssW = this.canvas.clientWidth || 375;
    const cssH = this.canvas.clientHeight || 667;
    this.updateViewportMetrics(cssW, cssH, window.devicePixelRatio || 1, 0, 0);

    this.canvas.width = Math.round(this.displayW * this.dpr);
    this.canvas.height = Math.round(this.displayH * this.dpr);

    this.ctx = this.canvas.getContext('2d', { alpha: false });
    if (this.ctx) {
      this.ensureCanvasCompat(this.ctx);
      this.ctx.setTransform(
        this.canvas.width / this.logicalWidth,
        0,
        0,
        this.canvas.height / this.logicalHeight,
        0,
        0
      );
      this.ctx.imageSmoothingEnabled = true;
    }

    this.loadAudioAndAccessibilitySettings();
    this.setupInputListeners();
  }

  private loadAudioAndAccessibilitySettings(): void {
    this.isMuted = this.loadData('muted', false);
    this.bgmEnabled = this.loadData('bgmEnabled', true);
    this.sfxEnabled = this.loadData('sfxEnabled', true);
    if (this.isMuted) {
      this.bgmEnabled = false;
      this.sfxEnabled = false;
    }
    this.reducedMotion = this.loadData('reducedMotion', false);
    this.highContrast = this.loadData('highContrast', false);
  }

  /** Safe-area insets converted into logical canvas coordinates. */
  public getSafeArea(): { top: number; bottom: number } {
    return { top: this.safeTop, bottom: this.safeBottom };
  }

  /** Legacy compatibility helper; always 0 now that the stage fills the entire viewport. */
  public getLetterboxLogicalY(): number {
    return 0;
  }

  public getCanvas(): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    width: number;
    height: number;
    dpr: number;
    safeTop: number;
    safeBottom: number;
  } | null {
    if (!this.canvas || !this.ctx) return null;
    return {
      canvas: this.canvas,
      ctx: this.ctx,
      width: this.logicalWidth,
      height: this.logicalHeight,
      dpr: this.dpr,
      safeTop: this.safeTop,
      safeBottom: this.safeBottom,
    };
  }

  /**
   * Patch canvas features the mini-game runtime may be missing on older base libraries.
   * Currently: CanvasRenderingContext2D.roundRect (used across the whole UI).
   */
  private ensureCanvasCompat(ctx: CanvasRenderingContext2D): void {
    const anyCtx = ctx as unknown as {
      roundRect?: (x: number, y: number, w: number, h: number, r?: number | number[]) => void;
    };
    if (typeof anyCtx.roundRect === 'function') return;
    anyCtx.roundRect = function (
      this: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r: number | number[] = 0
    ) {
      const radii = Array.isArray(r) ? r : [r];
      const max = Math.min(Math.abs(w) / 2, Math.abs(h) / 2);
      const tl = Math.max(0, Math.min(radii[0] ?? 0, max));
      const tr = Math.max(0, Math.min(radii[1] ?? radii[0] ?? 0, max));
      const br = Math.max(0, Math.min(radii[2] ?? radii[0] ?? 0, max));
      const bl = Math.max(0, Math.min(radii[3] ?? radii[0] ?? 0, max));
      this.moveTo(x + tl, y);
      this.lineTo(x + w - tr, y);
      this.arcTo(x + w, y, x + w, y + tr, tr);
      this.lineTo(x + w, y + h - br);
      this.arcTo(x + w, y + h, x + w - br, y + h, br);
      this.lineTo(x + bl, y + h);
      this.arcTo(x, y + h, x, y + h - bl, bl);
      this.lineTo(x, y + tl);
      this.arcTo(x, y, x + tl, y, tl);
      this.closePath();
    };
  }

  public beginFrame(): CanvasRenderingContext2D | null {
    if (!this.ctx || !this.canvas) return null;
    if (!this.isWxGame) {
      const cssW = this.canvas.clientWidth || this.displayW;
      const cssH = this.canvas.clientHeight || this.displayH;
      const curDpr = Math.min(window.devicePixelRatio || 1, 2.5);
      if (
        Math.abs(cssW - this.displayW) > 0.5 ||
        Math.abs(cssH - this.displayH) > 0.5 ||
        Math.abs(curDpr - this.dpr) > 0.05
      ) {
        this.updateViewportMetrics(cssW, cssH, curDpr, 0, 0);
        this.canvas.width = Math.round(this.displayW * this.dpr);
        this.canvas.height = Math.round(this.displayH * this.dpr);
      }
    }
    const sx = this.canvas.width / Math.max(1, this.logicalWidth);
    const sy = this.canvas.height / Math.max(1, this.logicalHeight);
    this.ctx.setTransform(sx, 0, 0, sy, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    return this.ctx;
  }

  public createOffscreenCanvas(width: number, height: number): OffscreenCanvasSurface | null {
    if (this.isWxGame && WX) {
      const w = Math.round(width * this.renderScale);
      const h = Math.round(height * this.renderScale);
      let off: any = null;
      try {
        off = WX.createOffscreenCanvas
          ? WX.createOffscreenCanvas({ type: '2d', width: w, height: h })
          : WX.createCanvas
            ? WX.createCanvas()
            : null;
      } catch {
        off = WX.createCanvas ? WX.createCanvas() : null;
      }
      if (!off) return null;
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d') as CanvasRenderingContext2D | null;
      if (!octx) return null;
      this.ensureCanvasCompat(octx);
      octx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
      return { canvas: off as HTMLCanvasElement, ctx: octx, width, height };
    }
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.round(width * this.renderScale);
    offscreen.height = Math.round(height * this.renderScale);
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;
    this.ensureCanvasCompat(ctx);
    ctx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
    return { canvas: offscreen, ctx, width, height };
  }

  /**
   * Cross-platform image preloader (WX.createImage on WeChat Mini Game, Image on Web).
   * Keeps ResourceManager & GameCore 100% free of DOM APIs.
   */
  public loadImage(src: string, onLoad?: (img: HTMLImageElement) => void): HTMLImageElement | null {
    try {
      const img: any = this.isWxGame && WX?.createImage ? WX.createImage() : new Image();
      if (!img) return null;
      img.onload = () => {
        onLoad?.(img as HTMLImageElement);
      };
      img.onerror = () => {
        // Gracefully ignore missing optional image assets
      };
      const cleanPath = src.replace(/^\/+/, '');
      img.src = this.isWxGame ? cleanPath : `/${cleanPath}`;
      return img as HTMLImageElement;
    } catch {
      return null;
    }
  }

  public requestFrame(callback: (time: number) => void): number {
    if (this.isWxGame) {
      if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback);
      return setTimeout(() => callback(this.now()), 16) as unknown as number;
    }
    return window.requestAnimationFrame(callback);
  }

  public cancelFrame(id: number): void {
    if (this.isWxGame) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
      else clearTimeout(id as unknown as number);
      return;
    }
    window.cancelAnimationFrame(id);
  }

  public now(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  public saveData<T>(key: string, value: T): void {
    const storageKey = `courier_rush_v2_${key}`;
    try {
      if (this.isWxGame && WX) {
        WX.setStorageSync(storageKey, JSON.stringify(value));
        return;
      }
      window.localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  public loadData<T>(key: string, defaultValue: T): T {
    const storageKey = `courier_rush_v2_${key}`;
    try {
      if (this.isWxGame && WX) {
        const raw = WX.getStorageSync(storageKey);
        if (raw === undefined || raw === null || raw === '') return defaultValue;
        return typeof raw === 'string' ? (JSON.parse(raw) as T) : (raw as T);
      }
      const val = window.localStorage.getItem(storageKey);
      return val !== null ? (JSON.parse(val) as T) : defaultValue;
    } catch {
      return defaultValue;
    }
  }

  public clearAllSaveData(): void {
    const prefix = 'courier_rush_v2_';
    try {
      if (this.isWxGame && WX) {
        const info = WX.getStorageInfoSync?.();
        const keys: string[] = Array.isArray(info?.keys) ? info.keys : [];
        for (const k of keys) {
          if (typeof k === 'string' && k.startsWith(prefix)) {
            WX.removeStorageSync?.(k);
          }
        }
        return;
      }
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix)) toRemove.push(k);
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // Ignore storage clear errors
    }
  }

  /** Master switch: false = sound on, true = muted. Both tracks share this state. */
  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    this.bgmEnabled = !muted;
    this.sfxEnabled = !muted;
    this.saveData('muted', muted);
    this.saveData('bgmEnabled', !muted);
    this.saveData('sfxEnabled', !muted);
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    if (muted) {
      // Suspend immediately so currently scheduled BGM/SFX tails stop too.
      void ctx.suspend();
    } else {
      void ctx.resume();
    }
  }

  public isMiniGame(): boolean {
    return this.isWxGame;
  }

  public getMuted(): boolean {
    return this.isMuted || (!this.bgmEnabled && !this.sfxEnabled);
  }

  public setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = enabled;
    this.saveData('bgmEnabled', enabled);
    if (enabled) {
      this.isMuted = false;
      this.saveData('muted', false);
      this.unlockAudio();
    }
  }

  public getBgmEnabled(): boolean {
    return !this.isMuted && this.bgmEnabled;
  }

  public setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
    this.saveData('sfxEnabled', enabled);
    if (enabled) {
      this.isMuted = false;
      this.saveData('muted', false);
      this.unlockAudio();
    }
  }

  public getSfxEnabled(): boolean {
    return !this.isMuted && this.sfxEnabled;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    this.saveData('reducedMotion', enabled);
  }

  public getReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public setSharePayload(title: string, imageUrl?: string, query?: string): void {
    if (title) this.shareConfig.title = title;
    if (imageUrl !== undefined) this.shareConfig.imageUrl = imageUrl;
    if (query !== undefined) this.shareConfig.query = query;
  }

  public shareContent(title: string, desc: string, imagePath?: string, query?: string): boolean {
    if (title) {
      this.setSharePayload(title, imagePath || this.shareConfig.imageUrl, query);
    }
    if (this.isWxGame && WX?.shareAppMessage) {
      try {
        WX.shareAppMessage({
          title,
          ...(imagePath ? { imageUrl: imagePath } : {}),
          query: query || this.shareConfig.query || `share=${Date.now()}`,
        });
        return true;
      } catch {
        // fallback
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(`${title}\n${desc}`).catch(() => {});
      return true;
    }
    return false;
  }

  /** Capture a canvas rect as a temp file (defaults to proportional 900px-wide HD export, or custom targetSize e.g. 500×400 for 5:4 share cards). */
  public captureCanvasToTempRect(
    onDone: (path: string) => void,
    rect: { x: number; y: number; w: number; h: number },
    targetSize?: { w: number; h: number }
  ): void {
    if (this.isWxGame && this.canvas) {
      try {
        const rawCanvas = this.canvas as any;
        const scaleX = rawCanvas.width / Math.max(1, this.logicalWidth);
        const scaleY = rawCanvas.height / Math.max(1, this.logicalHeight);
        const sx = Math.max(0, Math.min(rawCanvas.width - 1, Math.round(rect.x * scaleX)));
        const sy = Math.max(0, Math.min(rawCanvas.height - 1, Math.round(rect.y * scaleY)));
        const sw = Math.max(1, Math.min(rawCanvas.width - sx, Math.round(rect.w * scaleX)));
        const sh = Math.max(1, Math.min(rawCanvas.height - sy, Math.round(rect.h * scaleY)));
        const destWidth = targetSize?.w ?? 900;
        const destHeight = targetSize?.h ?? Math.max(1, Math.round((destWidth * rect.h) / Math.max(1, rect.w)));
        if (typeof rawCanvas.toTempFilePathSync === 'function') {
          const tempPath = rawCanvas.toTempFilePathSync({
            x: sx,
            y: sy,
            width: sw,
            height: sh,
            destWidth,
            destHeight,
          });
          if (tempPath) {
            this.shareConfig.imageUrl = tempPath;
            onDone(tempPath);
            return;
          }
        }
        if (typeof rawCanvas.toTempFilePath === 'function') {
          rawCanvas.toTempFilePath({
            x: sx,
            y: sy,
            width: sw,
            height: sh,
            destWidth,
            destHeight,
            success: (r: { tempFilePath?: string }) => {
              const p = r?.tempFilePath || '';
              if (p) this.shareConfig.imageUrl = p;
              onDone(p);
            },
            fail: () => onDone(''),
          });
          return;
        }
        if (WX?.canvasToTempFilePath) {
          WX.canvasToTempFilePath({
            canvas: rawCanvas,
            x: sx,
            y: sy,
            width: sw,
            height: sh,
            destWidth,
            destHeight,
            success: (r: { tempFilePath?: string }) => {
              const p = r?.tempFilePath || '';
              if (p) this.shareConfig.imageUrl = p;
              onDone(p);
            },
            fail: () => onDone(''),
          });
          return;
        }
      } catch {
        // fall through
      }
    }
    onDone('');
  }

  /** Capture the current game canvas for a custom share card (WeChat only). */
  public captureCanvasToTemp(onDone: (path: string) => void): void {
    if (this.isWxGame && this.canvas) {
      try {
        const rawCanvas = this.canvas as any;
        if (typeof rawCanvas.toTempFilePathSync === 'function') {
          const tempPath = rawCanvas.toTempFilePathSync({
            x: 0,
            y: 0,
            width: rawCanvas.width,
            height: rawCanvas.height,
            destWidth: 500,
            destHeight: 400,
          });
          if (tempPath) {
            this.shareConfig.imageUrl = tempPath;
            onDone(tempPath);
            return;
          }
        }
        if (typeof rawCanvas.toTempFilePath === 'function') {
          rawCanvas.toTempFilePath({
            x: 0,
            y: 0,
            width: rawCanvas.width,
            height: rawCanvas.height,
            destWidth: rawCanvas.width,
            destHeight: rawCanvas.height,
            success: (r: { tempFilePath?: string }) => {
              const p = r?.tempFilePath || '';
              if (p) this.shareConfig.imageUrl = p;
              onDone(p);
            },
            fail: () => onDone(''),
          });
          return;
        }
        if (WX?.canvasToTempFilePath) {
          WX.canvasToTempFilePath({
            canvas: rawCanvas,
            x: 0,
            y: 0,
            width: rawCanvas.width,
            height: rawCanvas.height,
            destWidth: rawCanvas.width,
            destHeight: rawCanvas.height,
            success: (r: { tempFilePath: string }) => onDone(r.tempFilePath),
            fail: () => onDone(''),
          });
          return;
        }
      } catch {
        // fall through
      }
    }
    onDone('');
  }

  /** Save only the poster rect (supports both 3:4 HD WeChat album save and cropped Web PNG export). */
  public saveImagePosterRect(
    rect: { x: number; y: number; w: number; h: number } | null,
    onDone?: (ok: boolean) => void
  ): void {
    if (!rect || !this.canvas) {
      this.saveImagePoster(onDone);
      return;
    }
    if (!this.isWxGame || !WX) {
      try {
        const src = this.canvas as HTMLCanvasElement;
        const scaleX = src.width / Math.max(1, this.logicalWidth);
        const scaleY = src.height / Math.max(1, this.logicalHeight);
        const sx = Math.max(0, Math.min(src.width - 1, Math.round(rect.x * scaleX)));
        const sy = Math.max(0, Math.min(src.height - 1, Math.round(rect.y * scaleY)));
        const sw = Math.max(1, Math.min(src.width - sx, Math.round(rect.w * scaleX)));
        const sh = Math.max(1, Math.min(src.height - sy, Math.round(rect.h * scaleY)));
        const outW = 900;
        const outH = Math.max(1, Math.round((outW * rect.h) / Math.max(1, rect.w)));
        const off = document.createElement('canvas');
        off.width = outW;
        off.height = outH;
        const octx = off.getContext('2d');
        if (octx) {
          octx.drawImage(src, sx, sy, sw, sh, 0, 0, outW, outH);
          const dataUrl = off.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = 'courier-rush-poster.png';
          a.click();
          onDone?.(true);
          return;
        }
      } catch {
        // fallback to full canvas export
      }
      this.saveImagePoster(onDone);
      return;
    }
    const targetW = 900;
    const targetH = Math.max(1, Math.round((targetW * rect.h) / Math.max(1, rect.w)));
    this.captureCanvasToTempRect(
      (path) => {
        if (!path) {
          this.saveImagePoster(onDone);
          return;
        }
        try {
          WX.saveImageToPhotosAlbum({
            filePath: path,
            success: () => onDone?.(true),
            fail: (err: { errMsg?: string }) => {
              const msg = err?.errMsg ?? '';
              if (/auth|authorize|deny|permission/i.test(msg)) {
                WX.showModal?.({
                  title: '需要相册权限',
                  content: '保存海报需要相册权限，请在设置中允许后重试。',
                  confirmText: '去设置',
                  success: (r: { confirm?: boolean }) => {
                    if (r?.confirm) WX.openSetting?.({});
                  },
                });
              }
              onDone?.(false);
            },
          });
        } catch {
          onDone?.(false);
        }
      },
      rect,
      { w: targetW, h: targetH }
    );
  }

  /**
   * Saves the current canvas as an image.
   * Mini game: canvasToTempFilePath -> saveImageToPhotosAlbum with an auth fallback.
   * Web: downloads the PNG.
   */
  public saveImagePoster(onDone?: (ok: boolean) => void): void {
    const done = (ok: boolean) => onDone?.(ok);
    if (!this.canvas) {
      done(false);
      return;
    }
    if (this.isWxGame && WX) {
      try {
        WX.canvasToTempFilePath({
          canvas: this.canvas,
          x: 0,
          y: 0,
          width: this.canvas.width,
          height: this.canvas.height,
          destWidth: this.canvas.width,
          destHeight: this.canvas.height,
          success: (res: { tempFilePath?: string }) => {
            const filePath = res?.tempFilePath;
            if (!filePath) {
              done(false);
              return;
            }
            WX.saveImageToPhotosAlbum({
              filePath,
              success: () => done(true),
              fail: (err: { errMsg?: string }) => {
                const msg = err?.errMsg ?? '';
                if (/auth|authorize|deny|permission/i.test(msg)) {
                  WX.showModal?.({
                    title: '需要相册权限',
                    content: '保存海报需要相册权限，请在设置中允许后重试。',
                    confirmText: '去设置',
                    success: (r: { confirm?: boolean }) => {
                      if (r?.confirm) WX.openSetting?.({});
                    },
                  });
                }
                done(false);
              },
            });
          },
          fail: () => done(false),
        });
      } catch {
        done(false);
      }
      return;
    }
    try {
      const dataUrl = (this.canvas as HTMLCanvasElement).toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = 'courier-rush-poster.png';
      a.click();
      done(true);
    } catch {
      done(false);
    }
  }

  /**
   * Rewarded video helper. Caches the WeChat singleton per adUnitId and cleanly unbinds
   * onError/onClose listeners on every completion to prevent listener leaks or duplicate callbacks.
   */
  public showRewardedAd(adUnitId: string, onResult: (ok: boolean) => void): void {
    if (this.isWxGame && WX?.createRewardedVideoAd && adUnitId) {
      try {
        // Ensure any stale listener from a previous ad call is detached first.
        this.activeRewardedAdCleanup?.();
        this.activeRewardedAdCleanup = null;

        let ad = this.rewardedAdCache[adUnitId];
        if (!ad) {
          ad = WX.createRewardedVideoAd({ adUnitId });
          this.rewardedAdCache[adUnitId] = ad;
        }

        let settled = false;
        const handleError = () => finish(false);
        const handleClose = (res: { isEnded?: boolean } | undefined) => finish(res?.isEnded === true);
        const cleanupListeners = () => {
          try {
            ad?.offError?.(handleError);
            ad?.offClose?.(handleClose);
          } catch {
            // Ignore cleanup errors on older base libraries
          }
        };
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          cleanupListeners();
          if (this.activeRewardedAdCleanup === cleanupListeners) {
            this.activeRewardedAdCleanup = null;
          }
          onResult(ok);
        };

        this.activeRewardedAdCleanup = cleanupListeners;
        ad.onError?.(handleError);
        ad.onClose?.(handleClose);

        const shown = ad.show?.();
        if (shown && typeof shown.catch === 'function') {
          shown.catch(() => {
            const loaded = ad.load?.();
            if (loaded && typeof loaded.then === 'function') {
              loaded.then(() => ad.show?.()).catch(() => finish(false));
            } else {
              finish(false);
            }
          });
        }
        return;
      } catch {
        // Fallback to simulator below
      }
    }

    // Web preview / test environment: simulate completed ad smoothly without iframe-blocking alert/confirm
    setTimeout(() => {
      onResult(true);
    }, 250);
  }

  /** Local analytics queue + WeChat WeData (wx.reportEvent) / legacy wx.reportAnalytics. */
  private installWxErrorHook(): void {
    if (!this.isWxGame || !WX) return;
    try {
      const wx = WX as unknown as { onError?: (cb: (err: unknown) => void) => void };
      wx.onError?.((err) => {
        this.trackEvent('client_error', { message: String(err).slice(0, 240) });
      });
    } catch {
      // Not all base libraries expose onError.
    }
  }

  public trackEvent(name: string, payload?: Record<string, unknown>): void {
    try {
      const safePayload = payload ?? {};
      const event = { name, ts: Date.now(), payload: safePayload };
      const queue = this.loadData<typeof event[]>('analytics_queue', []);
      queue.push(event);
      if (queue.length > 120) queue.shift();
      this.saveData('analytics_queue', queue);
      if (this.isWxGame && WX) {
        if (typeof WX.reportEvent === 'function') {
          try {
            WX.reportEvent(name, safePayload);
          } catch {
            // Event ids may not be configured in WeData yet.
          }
        }
        if (typeof WX.reportAnalytics === 'function') {
          try {
            WX.reportAnalytics(name, safePayload);
          } catch {
            // Event ids may not be configured in legacy MP analytics yet.
          }
        }
      }
    } catch {
      // Analytics must never break the game.
    }
  }

  /** Fetches a remote-config JSON document; returns null when unavailable. */
  public fetchRemoteConfig(url: string): Promise<Record<string, unknown> | null> {
    if (!url) return Promise.resolve(null);
    if (this.isWxGame && WX?.request) {
      return new Promise((resolve) => {
        try {
          WX.request({
            url,
            method: 'GET',
            timeout: 4000,
            success: (res: { statusCode?: number; data?: unknown }) => {
              resolve(
                res?.statusCode && res.statusCode >= 200 && res.statusCode < 300 && typeof res.data === 'object'
                  ? (res.data as Record<string, unknown>)
                  : null
              );
            },
            fail: () => resolve(null),
          });
        } catch {
          resolve(null);
        }
      });
    }
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<Record<string, unknown>>) : null))
      .catch(() => null);
  }

  /**
   * Route a cloud: URL to the leaderboard cloud function.
   * URL shape: cloud:/api/<endpoint>?key=value (matches existing HTTP paths).
   * Returns null on any failure so callers fall back to their local cache.
   */
  private callCloudByUrl<T>(url: string): Promise<T | null> {
    if (!this.isWxGame || !WX?.cloud?.callFunction || !LEADERBOARD_USE_CLOUD) {
      return Promise.resolve(null);
    }
    const { action, query } = parseCloudUrl(url);
    const data: Record<string, unknown> = { action };
    if (query) {
      for (const pair of query.split('&')) {
        const eq = pair.indexOf('=');
        if (eq < 0) continue;
        const key = decodeURIComponent(pair.slice(0, eq));
        const value = decodeURIComponent(pair.slice(eq + 1));
        const num = Number(value);
        data[key] = value !== '' && Number.isFinite(num) ? num : value;
      }
    }
    return new Promise((resolve) => {
      try {
        WX.cloud.callFunction({
          name: CLOUD_FUNCTION_NAME,
          data,
          success: (res: { result?: unknown } | undefined) => {
            const result = res?.result as T | undefined;
            resolve(result && !(result as { error?: string }).error ? result : null);
          },
          fail: () => resolve(null),
        });
      } catch {
        resolve(null);
      }
    });
  }

  /** POST JSON to a cloud function when the URL uses cloud: scheme. */
  private postCloudByUrl<T>(url: string, body: Record<string, unknown>): Promise<T | null> {
    if (!this.isWxGame || !WX?.cloud?.callFunction || !LEADERBOARD_USE_CLOUD) {
      return Promise.resolve(null);
    }
    const { action } = parseCloudUrl(url);
    return new Promise((resolve) => {
      try {
        WX.cloud.callFunction({
          name: CLOUD_FUNCTION_NAME,
          data: { ...body, action },
          success: (res: { result?: unknown } | undefined) => {
            const result = res?.result as T | undefined;
            resolve(result && !(result as { error?: string }).error ? result : null);
          },
          fail: () => resolve(null),
        });
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * Call the dedicated cloud-save function.
   * Always resolves (never rejects): a null result means "cloud unavailable", and
   * every caller must treat that as "keep using local storage".
   */
  public callSaveCloud<T>(
    action: 'load' | 'save',
    payload: Record<string, unknown> | null = null,
    timeoutMs: number = 3500
  ): Promise<T | null> {
    if (!this.isWxGame || !WX?.cloud?.callFunction || !CLOUD_SAVE_ENABLED) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: T | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        timer = setTimeout(() => finish(null), timeoutMs);
        WX.cloud.callFunction({
          name: CLOUD_SAVE_FUNCTION_NAME,
          data: {
            action,
            payload,
            updatedAt: Date.now(),
          },
          success: (res: { result?: unknown } | undefined) => {
            if (timer) clearTimeout(timer);
            const result = res?.result as (T & { error?: string }) | undefined;
            finish(result && !result.error ? (result as T) : null);
          },
          fail: () => {
            if (timer) clearTimeout(timer);
            finish(null);
          },
        });
      } catch {
        if (timer) clearTimeout(timer);
        finish(null);
      }
    });
  }

  /** GET JSON through cloud function, mini-game or browser transport. */
  public getJson<T>(url: string, timeout: number = 5000): Promise<T | null> {
    if (url.startsWith(CLOUD_URL_PREFIX)) return this.callCloudByUrl<T>(url);
    if (this.isWxGame && WX?.request) {
      return new Promise((resolve) => {
        try {
          WX.request({
            url,
            method: 'GET',
            timeout,
            success: (res: { statusCode?: number; data?: unknown }) => {
              resolve(
                res?.statusCode && res.statusCode >= 200 && res.statusCode < 300
                  ? (res.data as T)
                  : null
              );
            },
            fail: () => resolve(null),
          });
        } catch {
          resolve(null);
        }
      });
    }
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<T>) : null))
      .catch(() => null);
  }

  /** POST JSON through cloud function, mini-game or browser transport. */
  public postJson<T>(url: string, body: Record<string, unknown>, timeout: number = 5000): Promise<T | null> {
    if (url.startsWith(CLOUD_URL_PREFIX)) return this.postCloudByUrl<T>(url, body);
    if (this.isWxGame && WX?.request) {
      return new Promise((resolve) => {
        try {
          WX.request({
            url,
            method: 'POST',
            timeout,
            header: { 'content-type': 'application/json' },
            data: body,
            success: (res: { statusCode?: number; data?: unknown }) => {
              resolve(
                res?.statusCode && res.statusCode >= 200 && res.statusCode < 300
                  ? (res.data as T)
                  : null
              );
            },
            fail: () => resolve(null),
          });
        } catch {
          resolve(null);
        }
      });
    }
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then((res) => (res.ok ? (res.json() as Promise<T>) : null))
      .catch(() => null);
  }

  public setHighContrast(enabled: boolean): void {
    this.highContrast = enabled;
    this.saveData('highContrast', enabled);
  }

  public getHighContrast(): boolean {
    return this.highContrast;
  }

  /**
   * Unified Vibration API for mobile browsers (navigator.vibrate) and WeChat Mini Games (wx.vibrateShort / wx.vibrateLong).
   */
  public vibrate(pattern: number | number[]): void {
    try {
      // 1. WeChat Mini Game environment check
      if (this.isWxGame && WX) {
        if (typeof pattern === 'number' && pattern <= 40) {
          WX.vibrateShort?.({ type: 'light' });
          return;
        } else if (typeof pattern === 'number' && pattern <= 80) {
          WX.vibrateShort?.({ type: 'medium' });
          return;
        } else {
          WX.vibrateLong?.();
          return;
        }
      }

      // 2. Standard HTML5 Web Vibration API
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Gracefully ignore devices without vibration motors or disabled permissions
    }
  }

  public vibrateShort(): void {
    this.vibrate(30);
  }

  public vibrateMedium(): void {
    this.vibrate([60, 40, 60]);
  }

  public vibrateHeavy(): void {
    this.vibrate([120, 50, 160]);
  }

  private ensureAudioContext(): AudioContext | null {
    try {
      if (!this.audioCtx) {
        if (this.isWxGame && WX) {
          if (typeof WX.createWebAudioContext === 'function') {
            this.audioCtx = WX.createWebAudioContext() as AudioContext;
          }
        } else {
          const AudioContextClass =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (AudioContextClass) {
            this.audioCtx = new AudioContextClass();
          }
        }
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  public unlockAudio(): void {
    this.ensureAudioContext();
  }

  /**
   * Frame-driven cheerful Guochao pentatonic/pop procedural BGM synthesizer.
   * Zero external assets — runs cleanly on both Web Audio and WeChat Mini Game.
   */
  public tickBgm(dt: number, mode: 'off' | 'lobby' | 'driving'): void {
    if (mode !== this.bgmMode) {
      this.bgmMode = mode;
      if (mode === 'off') {
        this.bgmTimer = 0;
        return;
      }
    }
    if (mode === 'off' || this.isMuted || !this.bgmEnabled || this.isAppHidden) {
      return;
    }
    const ctx = this.audioCtx;
    if (!ctx || ctx.state === 'suspended') return;

    const stepInterval = mode === 'driving' ? 0.145 : 0.215;
    this.bgmTimer += dt;
    if (this.bgmTimer < stepInterval) return;
    this.bgmTimer %= stepInterval;

    try {
      const now = ctx.currentTime;
      const step = this.bgmStep % 32;
      this.bgmStep = (this.bgmStep + 1) % 32;

      // Cheerful C-major pentatonic upbeat melody (Lobby & Driving variations)
      const lobbyLead: number[] = [
        523.25, 0, 659.25, 783.99, 659.25, 587.33, 523.25, 0,
        587.33, 659.25, 783.99, 880.0, 783.99, 0, 659.25, 587.33,
        523.25, 659.25, 783.99, 1046.5, 880.0, 783.99, 659.25, 0,
        587.33, 659.25, 523.25, 0, 392.0, 440.0, 523.25, 0,
      ];
      const drivingLead: number[] = [
        523.25, 659.25, 783.99, 1046.5, 880.0, 783.99, 659.25, 783.99,
        698.46, 880.0, 1046.5, 880.0, 783.99, 659.25, 587.33, 659.25,
        783.99, 1046.5, 1174.66, 1046.5, 880.0, 783.99, 659.25, 523.25,
        587.33, 659.25, 783.99, 880.0, 783.99, 659.25, 587.33, 523.25,
      ];
      // Bouncy C - Am - F - G bass roots
      const bassRoots = [130.81, 130.81, 220.0, 220.0, 174.61, 174.61, 196.0, 196.0];
      const leadFreq = (mode === 'driving' ? drivingLead : lobbyLead)[step];

      const scheduleTone = (
        type: OscillatorType,
        freq: number,
        dur: number,
        vol: number,
        endFreq?: number
      ) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq && endFreq !== freq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
        }
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(vol, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + dur + 0.01);
      };

      if (leadFreq > 0) {
        scheduleTone(
          'triangle',
          leadFreq,
          mode === 'driving' ? 0.12 : 0.17,
          mode === 'driving' ? 0.044 : 0.036
        );
      }

      // Bouncy off-beat / downbeat bassline
      if (step % 2 === 0) {
        const root = bassRoots[Math.floor(step / 4) % bassRoots.length];
        const bassFreq = step % 4 === 2 ? root * 1.5 : root;
        scheduleTone('sine', bassFreq, mode === 'driving' ? 0.13 : 0.18, 0.042);
      }

      // Cheerful light woodblock tick on driving offbeats
      if (mode === 'driving' && step % 2 === 1) {
        scheduleTone('sine', step % 4 === 3 ? 1320 : 980, 0.025, 0.015, 620);
      }
    } catch {
      // Ignore Web Audio transient errors
    }
  }

  /**
   * Subtle procedural electric scooter motor hum modulated by speed & throttle.
   */
  public tickScooterHum(dt: number, active: boolean, speed: number, isAccelerating: boolean): void {
    if (!active || speed < 25 || this.isMuted || !this.sfxEnabled || this.isAppHidden) {
      this.humTimer = 0;
      return;
    }
    const ctx = this.audioCtx;
    if (!ctx || ctx.state === 'suspended') return;

    this.humTimer += dt;
    if (this.humTimer < 0.095) return;
    this.humTimer %= 0.095;

    try {
      const now = ctx.currentTime;
      const speedNorm = Math.max(0, Math.min(1.5, speed / 240));
      const baseFreq = 76 + speedNorm * 68 + (isAccelerating ? 26 : 0);
      const vol = (isAccelerating ? 0.024 : 0.014) * Math.min(1, 0.45 + speedNorm * 0.55);

      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq, now);
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(baseFreq * 2.02, now);

      gain.gain.setValueAtTime(0.0008, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.025);
      gain.gain.linearRampToValueAtTime(0.0008, now + 0.11);

      osc.connect(gain);
      overtone.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      overtone.start(now);
      osc.stop(now + 0.12);
      overtone.stop(now + 0.12);
    } catch {
      // Ignore Web Audio transient errors
    }
  }

  public playSound(name: SoundName): void {
    if (this.isMuted || !this.sfxEnabled || this.isAppHidden) return;
    try {
      const ctx = this.ensureAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;

      const tone = (
        type: OscillatorType,
        startFreq: number,
        endFreq: number,
        startTime: number,
        duration: number,
        vol: number
      ) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(startFreq, startTime);
        if (endFreq !== startFreq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
        }
        gain.gain.setValueAtTime(vol, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startTime);
        osc.stop(startTime + duration);
      };

      switch (name) {
        case 'tap':
          tone('sine', 580, 760, now, 0.05, 0.12);
          break;
        case 'pack':
          tone('triangle', 320, 540, now, 0.09, 0.16);
          tone('sine', 640, 820, now + 0.04, 0.08, 0.1);
          break;
        case 'rotate':
          tone('sine', 480, 620, now, 0.06, 0.11);
          break;
        case 'remove':
          tone('triangle', 460, 260, now, 0.08, 0.12);
          break;
        case 'seal':
          tone('triangle', 440, 660, now, 0.12, 0.16);
          tone('sine', 880, 1046, now + 0.08, 0.18, 0.15);
          break;
        case 'horn': {
          // Classic electric scooter double-beep horn
          tone('sawtooth', 480, 470, now, 0.09, 0.14);
          tone('square', 360, 355, now, 0.09, 0.08);
          tone('sawtooth', 560, 550, now + 0.11, 0.14, 0.16);
          tone('square', 420, 415, now + 0.11, 0.14, 0.09);
          break;
        }
        case 'deliver':
          [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
            tone('triangle', freq, freq * 1.02, now + idx * 0.055, 0.18, 0.14);
          });
          break;
        case 'combo':
          tone('sine', 660, 990, now, 0.1, 0.12);
          break;
        case 'timeout':
          tone('sawtooth', 392, 261.63, now, 0.14, 0.16);
          tone('sawtooth', 293.66, 196.0, now + 0.13, 0.2, 0.16);
          break;
        case 'alert':
          tone('square', 880, 960, now, 0.08, 0.11);
          tone('square', 1174.66, 1240, now + 0.11, 0.12, 0.13);
          break;
        case 'crash': {
          const bufferSize = Math.floor(ctx.sampleRate * 0.22);
          const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
          }
          const noise = ctx.createBufferSource();
          noise.buffer = buffer;
          const filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(720, now);
          filter.frequency.linearRampToValueAtTime(110, now + 0.22);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.26, now);
          gain.gain.linearRampToValueAtTime(0.005, now + 0.22);
          noise.connect(filter);
          filter.connect(gain);
          gain.connect(ctx.destination);
          noise.start(now);
          tone('sawtooth', 140, 55, now, 0.18, 0.18);
          break;
        }
        case 'brake':
          tone('sawtooth', 260, 110, now, 0.14, 0.08);
          break;
        case 'pickup':
          tone('sine', 587.33, 880, now, 0.11, 0.14);
          break;
        case 'upgrade':
          [440, 554.37, 659.25, 880].forEach((freq, idx) => {
            tone('triangle', freq, freq, now + idx * 0.07, 0.22, 0.16);
          });
          break;
        case 'victory':
          [523.25, 587.33, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
            tone('triangle', freq, freq, now + idx * 0.09, 0.28, 0.16);
          });
          break;
        case 'tape': {
          // Crisp sticky packing-tape rip & seal snap
          const bufferSize = Math.floor(ctx.sampleRate * 0.14);
          const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < bufferSize; i++) {
            const env = i < bufferSize * 0.2 ? i / (bufferSize * 0.2) : 1 - i / bufferSize;
            data[i] = (Math.random() * 2 - 1) * env;
          }
          const noise = ctx.createBufferSource();
          noise.buffer = buffer;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(2400, now);
          filter.frequency.exponentialRampToValueAtTime(4200, now + 0.12);
          filter.Q.value = 1.8;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.18, now);
          gain.gain.exponentialRampToValueAtTime(0.005, now + 0.14);
          noise.connect(filter);
          filter.connect(gain);
          gain.connect(ctx.destination);
          noise.start(now);
          tone('triangle', 920, 640, now + 0.1, 0.05, 0.1);
          break;
        }
        case 'doorbell':
          // Warm classic Ding-Dong apartment chime
          tone('sine', 659.25, 656, now, 0.22, 0.16);
          tone('triangle', 1318.5, 1310, now, 0.14, 0.05);
          tone('sine', 523.25, 520, now + 0.16, 0.34, 0.18);
          tone('triangle', 1046.5, 1040, now + 0.16, 0.2, 0.05);
          break;
        case 'bark':
          // Playful double "Woof! Woof!" street puppy bark
          tone('sawtooth', 390, 210, now, 0.08, 0.13);
          tone('triangle', 520, 260, now, 0.07, 0.08);
          tone('sawtooth', 430, 225, now + 0.12, 0.09, 0.14);
          tone('triangle', 560, 280, now + 0.12, 0.08, 0.09);
          break;
        case 'skid': {
          // Sharp tire friction / drift screech on asphalt
          const bufferSize = Math.floor(ctx.sampleRate * 0.16);
          const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
          }
          const noise = ctx.createBufferSource();
          noise.buffer = buffer;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(1100, now);
          filter.frequency.linearRampToValueAtTime(800, now + 0.16);
          filter.Q.value = 3.5;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.18, now);
          gain.gain.exponentialRampToValueAtTime(0.005, now + 0.16);
          noise.connect(filter);
          filter.connect(gain);
          gain.connect(ctx.destination);
          noise.start(now);
          tone('sawtooth', 360, 240, now, 0.12, 0.08);
          break;
        }
        case 'spring': {
          // High-tension cargo spring boing sound: frequency oscillation
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(320, now);
          osc.frequency.exponentialRampToValueAtTime(540, now + 0.04);
          osc.frequency.exponentialRampToValueAtTime(360, now + 0.09);
          osc.frequency.exponentialRampToValueAtTime(460, now + 0.14);
          osc.frequency.exponentialRampToValueAtTime(340, now + 0.20);
          gain.gain.setValueAtTime(0.16, now);
          gain.gain.exponentialRampToValueAtTime(0.002, now + 0.22);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.22);
          break;
        }
      }
    } catch {
      // Audio playback blocked before user gesture
    }
  }

  private toLogicalPos(clientX: number, clientY: number, isTouch: boolean): PointerEventData {
    if (this.isWxGame) {
      return {
        x: (clientX / Math.max(1, this.displayW)) * this.logicalWidth,
        y: (clientY / Math.max(1, this.displayH)) * this.logicalHeight,
        isTouch,
      };
    }
    if (!this.canvas) return { x: 0, y: 0, isTouch };
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * this.logicalWidth;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * this.logicalHeight;
    return { x, y, isTouch };
  }

  private setupInputListeners(): void {
    if (this.isWxGame && WX) {
      let lastTouchPos: PointerEventData = { x: 0, y: 0, isTouch: true };
      const onTouchStart = (e: any) => {
        this.unlockAudio();
        const t = e.touches?.[0];
        if (!t) return;
        this.isPointerDown = true;
        const tx = t.clientX ?? t.pageX ?? t.x ?? 0;
        const ty = t.clientY ?? t.pageY ?? t.y ?? 0;
        lastTouchPos = this.toLogicalPos(tx, ty, true);
        this.pointerListeners.start.forEach((cb) => cb(lastTouchPos));
      };
      const onTouchMove = (e: any) => {
        const t = e.touches?.[0];
        if (!t) return;
        const tx = t.clientX ?? t.pageX ?? t.x ?? 0;
        const ty = t.clientY ?? t.pageY ?? t.y ?? 0;
        lastTouchPos = this.toLogicalPos(tx, ty, true);
        this.pointerListeners.move.forEach((cb) => cb(lastTouchPos));
      };
      const onTouchEnd = (e: any) => {
        this.isPointerDown = false;
        const t = e.changedTouches?.[0];
        if (t) {
          const tx = t.clientX ?? t.pageX ?? t.x ?? 0;
          const ty = t.clientY ?? t.pageY ?? t.y ?? 0;
          lastTouchPos = this.toLogicalPos(tx, ty, true);
        }
        this.pointerListeners.end.forEach((cb) => cb(lastTouchPos));
      };
      WX.onTouchStart?.(onTouchStart);
      WX.onTouchMove?.(onTouchMove);
      WX.onTouchEnd?.(onTouchEnd);
      WX.onTouchCancel?.(onTouchEnd);
      this.cleanupFns.push(() => {
        WX.offTouchStart?.(onTouchStart);
        WX.offTouchMove?.(onTouchMove);
        WX.offTouchEnd?.(onTouchEnd);
        WX.offTouchCancel?.(onTouchEnd);
      });
      return;
    }
    if (!this.canvas) return;
    const canvas = this.canvas;
    let lastTouchPos: PointerEventData = { x: 0, y: 0, isTouch: true };

    const onTouchStart = (e: TouchEvent) => {
      this.unlockAudio();
      if (e.touches.length > 0) {
        const t = e.touches[0];
        lastTouchPos = this.toLogicalPos(t.clientX, t.clientY, true);
        this.isPointerDown = true;
        this.pointerListeners.start.forEach((cb) => cb(lastTouchPos));
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const t = e.touches[0];
        const tx = t.clientX ?? t.pageX ?? 0;
        const ty = t.clientY ?? t.pageY ?? 0;
        lastTouchPos = this.toLogicalPos(tx, ty, true);
        this.pointerListeners.move.forEach((cb) => cb(lastTouchPos));
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      this.isPointerDown = false;
      if (e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        lastTouchPos = this.toLogicalPos(t.clientX, t.clientY, true);
      }
      this.pointerListeners.end.forEach((cb) => cb(lastTouchPos));
    };

    const onMouseDown = (e: MouseEvent) => {
      this.unlockAudio();
      this.isPointerDown = true;
      const pos = this.toLogicalPos(e.clientX, e.clientY, false);
      this.pointerListeners.start.forEach((cb) => cb(pos));
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!this.isPointerDown) return;
      const pos = this.toLogicalPos(e.clientX, e.clientY, false);
      this.pointerListeners.move.forEach((cb) => cb(pos));
    };

    const onMouseUp = (e: MouseEvent) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      const pos = this.toLogicalPos(e.clientX, e.clientY, false);
      this.pointerListeners.end.forEach((cb) => cb(pos));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      this.unlockAudio();
      this.keyListeners.down.forEach((cb) => cb(e.key));
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keyListeners.up.forEach((cb) => cb(e.key));
    };

    const onBlur = () => {
      this.isPointerDown = false;
      this.keyListeners.blur.forEach((cb) => cb());
    };

    const onVisibilityChange = () => {
      this.isAppHidden = typeof document !== 'undefined' && document.hidden;
      if (this.isAppHidden) {
        this.suspendAudio();
      } else {
        this.resumeAudio();
      }
    };

    const onResize = () => {
      if (!this.canvas) return;
      const cssW = this.canvas.clientWidth || window.innerWidth || this.displayW;
      const cssH = this.canvas.clientHeight || window.innerHeight || this.displayH;
      const curDpr = Math.min(window.devicePixelRatio || 1, 2.5);
      this.updateViewportMetrics(cssW, cssH, curDpr, 0, 0);
      this.canvas.width = Math.round(this.displayW * this.dpr);
      this.canvas.height = Math.round(this.displayH * this.dpr);
    };

    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', onTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: true });

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibilityChange);

    this.cleanupFns.push(() => {
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });
  }

  public onTouchStart(cb: (pos: PointerEventData) => void): void {
    this.pointerListeners.start.push(cb);
  }

  public onTouchMove(cb: (pos: PointerEventData) => void): void {
    this.pointerListeners.move.push(cb);
  }

  public onTouchEnd(cb: (pos: PointerEventData) => void): void {
    this.pointerListeners.end.push(cb);
  }

  public onKeyDown(cb: (key: string) => void): void {
    this.keyListeners.down.push(cb);
  }

  public onKeyUp(cb: (key: string) => void): void {
    this.keyListeners.up.push(cb);
  }

  public onBlur(cb: () => void): void {
    this.keyListeners.blur.push(cb);
  }

  public isGameClubSupported(): boolean {
    return this.isWxGame && !!WX?.createGameClubButton;
  }

  private ensureGameClubButton(openlink: string = ''): any {
    if (!this.isGameClubSupported()) return null;
    if (this.gameClubButton && this.gameClubOpenlink === openlink) return this.gameClubButton;

    this.destroyGameClubButton();
    try {
      const options: any = {
        type: 'image',
        image: 'game-club-button.png',
        style: { ...this.gameClubRect },
      };
      if (openlink) {
        options.openlink = openlink;
        options.hasRedDot = false;
      }
      this.gameClubButton = WX.createGameClubButton(options);
      this.gameClubOpenlink = openlink;
      this.gameClubTapListener = () => {
        try {
          WX.reportAnalytics?.('game_club_tap', {});
        } catch {
          // Analytics is best-effort and must never block the Game Circle jump.
        }
      };
      this.gameClubButton?.onTap?.(this.gameClubTapListener);
      this.gameClubButton?.hide?.();
    } catch {
      this.gameClubButton = null;
      this.gameClubOpenlink = '';
    }
    return this.gameClubButton;
  }

  /**
   * Native Game Circle button is an overlay view, not a Canvas button.
   * Keep it visible only on the lobby so it never blocks gameplay controls.
   */
  public setGameClubButtonVisible(
    visible: boolean,
    rect?: { left: number; top: number; width: number; height: number },
    openlink: string = ''
  ): void {
    this.gameClubWantedVisible = visible;
    if (!visible) {
      this.gameClubButton?.hide?.();
      return;
    }
    const rectChanged = !!rect && (rect.left !== this.gameClubRectApplied.left || rect.top !== this.gameClubRectApplied.top || rect.width !== this.gameClubRectApplied.width || rect.height !== this.gameClubRectApplied.height);
    if (rect) this.gameClubRect = { ...rect };
    const button = this.ensureGameClubButton(openlink);
    if (!button) return;
    try {
      if (rectChanged) {
        button.style = { ...(button.style || {}), ...this.gameClubRect };
        this.gameClubRectApplied = { ...this.gameClubRect };
      }
      if (!this.isAppHidden) button.show?.();
    } catch {
      // Some base libraries reject style mutation. The button was created with
      // the same rect already, so keep it visible instead of silently hiding it.
      button.show?.();
    }
  }

  private destroyGameClubButton(): void {
    try {
      if (this.gameClubTapListener) this.gameClubButton?.offTap?.(this.gameClubTapListener);
      this.gameClubButton?.destroy?.();
    } catch {
      // Ignore cleanup errors from older base libraries.
    }
    this.gameClubButton = null;
    this.gameClubTapListener = null;
    this.gameClubOpenlink = '';
    this.gameClubRectApplied = { left: -9999, top: -9999, width: 40, height: 40 };
  }

  public onHide(cb: () => void): void {
    this.hideListeners.push(cb);
  }

  public onShow(cb: () => void): void {
    this.showListeners.push(cb);
  }

  public onMemoryWarning(cb: (level?: number) => void): void {
    this.memoryWarningListeners.push(cb);
  }

  public cleanup(): void {
    this.destroyGameClubButton();
    this.gameClubWantedVisible = false;
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];
    this.pointerListeners = { start: [], move: [], end: [] };
    this.keyListeners = { down: [], up: [], blur: [] };
    this.hideListeners = [];
    this.showListeners = [];
    this.memoryWarningListeners = [];
    this.canvas = null;
    this.ctx = null;
  }
}

export const platform = new PlatformAdapter();
