/**
 * Platform Adapter for WeChat Mini Game cross-platform compatibility.
 * Encapsulates canvas & HiDPI scaling, unified pointer/touch & keyboard input,
 * offscreen canvas creation, local storage, Web Audio sound synthesis, and main loop driver.
 */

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
  | 'combo';

export interface OffscreenCanvasSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

export class PlatformAdapter {
  public readonly logicalWidth = 375;
  public readonly logicalHeight = 667;
  private dpr: number = 1;
  /** Displayed CSS width / 375, then multiplied by DPR: keeps the canvas pixel-perfect. */
  private renderScale: number = 1;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private audioCtx: AudioContext | null = null;
  private isMuted: boolean = false;
  private isPointerDown: boolean = false;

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

  private cleanupFns: (() => void)[] = [];

  public init(canvas: HTMLCanvasElement): void {
    this.cleanup();
    this.canvas = canvas;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.renderScale = this.computeRenderScale();

    canvas.width = Math.round(this.logicalWidth * this.renderScale);
    canvas.height = Math.round(this.logicalHeight * this.renderScale);

    this.ctx = canvas.getContext('2d', { alpha: false });
    if (this.ctx) {
      this.ctx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
      this.ctx.imageSmoothingEnabled = true;
    }

    this.isMuted = this.loadData('muted', false);
    this.setupInputListeners();
  }

  public getCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; width: number; height: number; dpr: number } | null {
    if (!this.canvas || !this.ctx) return null;
    return {
      canvas: this.canvas,
      ctx: this.ctx,
      width: this.logicalWidth,
      height: this.logicalHeight,
      dpr: this.dpr,
    };
  }

  private computeRenderScale(): number {
    const cssW = this.canvas?.clientWidth || this.logicalWidth;
    const displayScale = cssW > 0 ? cssW / this.logicalWidth : 1;
    return Math.max(1, Math.min(3.0, displayScale * this.dpr));
  }

  public beginFrame(): CanvasRenderingContext2D | null {
    if (!this.ctx || !this.canvas) return null;
    // Keep the backing store matched to the CSS size (the game container can scale up on desktop).
    const scale = this.computeRenderScale();
    if (Math.abs(scale - this.renderScale) > 0.02) {
      this.renderScale = scale;
      this.canvas.width = Math.round(this.logicalWidth * scale);
      this.canvas.height = Math.round(this.logicalHeight * scale);
    }
    this.ctx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    return this.ctx;
  }

  public createOffscreenCanvas(width: number, height: number): OffscreenCanvasSurface | null {
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.round(width * this.renderScale);
    offscreen.height = Math.round(height * this.renderScale);
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(this.renderScale, 0, 0, this.renderScale, 0, 0);
    return { canvas: offscreen, ctx, width, height };
  }

  public requestFrame(callback: (time: number) => void): number {
    return window.requestAnimationFrame(callback);
  }

  public cancelFrame(id: number): void {
    window.cancelAnimationFrame(id);
  }

  public now(): number {
    return performance.now();
  }

  public saveData<T>(key: string, value: T): void {
    try {
      window.localStorage.setItem(`courier_rush_v2_${key}`, JSON.stringify(value));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  public loadData<T>(key: string, defaultValue: T): T {
    try {
      const val = window.localStorage.getItem(`courier_rush_v2_${key}`);
      return val !== null ? (JSON.parse(val) as T) : defaultValue;
    } catch {
      return defaultValue;
    }
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    this.saveData('muted', muted);
  }

  public getMuted(): boolean {
    return this.isMuted;
  }

  /**
   * Unified Vibration API for mobile browsers (navigator.vibrate) and WeChat Mini Games (wx.vibrateShort / wx.vibrateLong).
   */
  public vibrate(pattern: number | number[]): void {
    try {
      // 1. WeChat Mini Game environment check
      const wxObj = (window as unknown as { wx?: { vibrateShort?: (opt?: { type?: string }) => void; vibrateLong?: () => void } }).wx;
      if (wxObj) {
        if (typeof pattern === 'number' && pattern <= 40) {
          wxObj.vibrateShort?.({ type: 'light' });
          return;
        } else if (typeof pattern === 'number' && pattern <= 80) {
          wxObj.vibrateShort?.({ type: 'medium' });
          return;
        } else {
          wxObj.vibrateLong?.();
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

  public playSound(name: SoundName): void {
    if (this.isMuted) return;
    try {
      if (!this.audioCtx) {
        const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextClass) {
          this.audioCtx = new AudioContextClass();
        }
      }
      if (!this.audioCtx) return;
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }

      const ctx = this.audioCtx;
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
      }
    } catch {
      // Audio playback blocked before user gesture
    }
  }

  private toLogicalPos(clientX: number, clientY: number, isTouch: boolean): PointerEventData {
    if (!this.canvas) return { x: 0, y: 0, isTouch };
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * this.logicalWidth;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * this.logicalHeight;
    return { x, y, isTouch };
  }

  private setupInputListeners(): void {
    if (!this.canvas) return;
    const canvas = this.canvas;
    let lastTouchPos: PointerEventData = { x: 0, y: 0, isTouch: true };

    const onTouchStart = (e: TouchEvent) => {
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
        lastTouchPos = this.toLogicalPos(t.clientX, t.clientY, true);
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
      this.keyListeners.down.forEach((cb) => cb(e.key));
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keyListeners.up.forEach((cb) => cb(e.key));
    };

    const onBlur = () => {
      this.isPointerDown = false;
      this.keyListeners.blur.forEach((cb) => cb());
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

  public cleanup(): void {
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];
    this.pointerListeners = { start: [], move: [], end: [] };
    this.keyListeners = { down: [], up: [], blur: [] };
  }
}

export const platform = new PlatformAdapter();
