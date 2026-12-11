/**
 * Resource Manager for hand-crafted 2.5D Guochao Cartoon Art on Canvas.
 * Pre-renders complex static backdrops onto offscreen canvases via PlatformAdapter
 * for 60fps performance and WeChat Mini Game portability.
 */

import { platform, OffscreenCanvasSurface } from './PlatformAdapter';
import { DistrictPhase, NeighborProfile, ParcelType, RouteColor, ROUTE_COLOR_NAMES } from './GameConfig';
import { ParcelInstance } from './PackingSystem';
import type { TransientContact } from './TransientContacts';
import { spriteManager } from './SpriteManager';
import { drawNpcWithSkeleton, NpcActionMode } from './NpcRig';
import { viewportAdapter } from './ViewportAdapter';

const INK = '#4A2C18';

export type ParcelFaceMood = 'happy' | 'worried' | 'scared' | 'dizzy' | 'cry' | 'cold' | 'sweat';

export class ResourceManager {
  private static bgCache: Partial<Record<DistrictPhase, OffscreenCanvasSurface>> = {};
  private static bgScaleCache: Partial<Record<DistrictPhase, number>> = {};
  private static lobbyCache: Partial<Record<DistrictPhase, OffscreenCanvasSurface>> = {};
  private static lobbyScaleCache: number = 0;
  private static initialized: boolean = false;
  private static mpQrCodeImage: HTMLImageElement | null = null;
  private static mpQrCodeReady: boolean = false;
  private static mpQrCodeRequested: boolean = false;

  public static getLobbySceneShift(h: number): number {
    const sf = viewportAdapter.scaleFactor;
    const scaledH = h / sf;
    return Math.round(Math.max(0, scaledH - 667) * 0.24 * sf);
  }

  public static preloadAssets(): void {
    this.initialized = true;
    const surface = platform.getCanvas();
    const w = surface ? surface.width : viewportAdapter.width;
    const h = surface ? surface.height : viewportAdapter.height;
    this.ensureStreetBackdrop('phase1', w, h);
    this.ensureStreetBackdrop('phase2', w, h);
    this.ensureLobbyBackdrop(w, h);
    this.ensureMpQrCode();
  }

  private static ensureMpQrCode(): void {
    if (this.mpQrCodeRequested) return;
    this.mpQrCodeRequested = true;
    this.mpQrCodeImage = platform.loadImage('mp-qrcode.png', (img) => {
      this.mpQrCodeImage = img;
      this.mpQrCodeReady = true;
    });
  }

  public static getMpQrCodeImage(): HTMLImageElement | null {
    if (!this.mpQrCodeRequested) this.ensureMpQrCode();
    return this.mpQrCodeReady ? this.mpQrCodeImage : null;
  }

  private static ensureStreetBackdrop(phase: DistrictPhase, w: number, h: number): void {
    const sf = viewportAdapter.scaleFactor;
    const cached = this.bgCache[phase];
    const cachedScale = this.bgScaleCache[phase] || 0;
    if (cached && cached.width === w && cached.height === h && Math.abs(cachedScale - sf) < 0.005) return;
    const surf = platform.createOffscreenCanvas(w, h);
    if (surf) {
      this.paintStreetBackdrop(surf.ctx, w, h, phase);
      this.bgCache[phase] = surf;
      this.bgScaleCache[phase] = sf;
    }
  }

  private static ensureLobbyBackdrop(w: number, h: number): void {
    const sf = viewportAdapter.scaleFactor;
    const cached = this.lobbyCache.phase2;
    if (cached && cached.width === w && cached.height === h && Math.abs(this.lobbyScaleCache - sf) < 0.005) return;
    const lobby = platform.createOffscreenCanvas(w, h);
    if (lobby) {
      this.paintLobbyBase(lobby.ctx, w, h, true);
      this.paintLobbyLighting(lobby.ctx, w, h, true);
      this.lobbyCache.phase2 = lobby;
      this.lobbyScaleCache = sf;
    }
  }

  public static getStreetBackdrop(phase: DistrictPhase): HTMLCanvasElement | null {
    const surface = platform.getCanvas();
    const w = surface ? surface.width : viewportAdapter.width;
    const h = surface ? surface.height : viewportAdapter.height;
    this.ensureStreetBackdrop(phase, w, h);
    return this.bgCache[phase]?.canvas || null;
  }

  /** Fully layered lobby scene, always baked in the night-market grade. */
  public static getLobbyBackdrop(): HTMLCanvasElement | null {
    const surface = platform.getCanvas();
    const w = surface ? surface.width : viewportAdapter.width;
    const h = surface ? surface.height : viewportAdapter.height;
    this.ensureLobbyBackdrop(w, h);
    return this.lobbyCache.phase2?.canvas || null;
  }

  /**
   * Paints the remastered 2.5D Guochao Cartoon Chinese Old Street (Phase 1)
   * or Neon Night Market (Phase 2) onto an offscreen canvas.
   */
  private static paintStreetBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, phase: DistrictPhase): void {
    const isNight = phase === 'phase2';
    const outline = '#3A2111';
    const sf = viewportAdapter.scaleFactor;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 1. Warm Golden-Hour Sky / Twilight Night Market Sky
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.52);
    if (isNight) {
      sky.addColorStop(0, '#171C42');
      sky.addColorStop(0.55, '#4A316B');
      sky.addColorStop(1, '#F98E5B');
    } else {
      sky.addColorStop(0, '#D99E5B');
      sky.addColorStop(0.38, '#FDE2A0');
      sky.addColorStop(1, '#FFF9E0');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Sun / Moon bloom & diagonal golden sunlight shafts
    const sunX = w * 0.54;
    const sunY = h * 0.21;
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 8 * sf, sunX, sunY, 190 * sf);
    if (isNight) {
      sunGrad.addColorStop(0, 'rgba(255, 224, 150, 0.85)');
      sunGrad.addColorStop(0.45, 'rgba(251, 146, 60, 0.35)');
      sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
    } else {
      sunGrad.addColorStop(0, 'rgba(255, 254, 240, 0.98)');
      sunGrad.addColorStop(0.42, 'rgba(254, 226, 156, 0.55)');
      sunGrad.addColorStop(1, 'rgba(254, 226, 156, 0)');
    }
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, w, h * 0.68);

    // Soft diagonal sunbeams sweeping down the alley
    if (!isNight) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 252, 226, 0.18)';
      ctx.beginPath();
      ctx.moveTo(sunX - 24 * sf, sunY);
      ctx.lineTo(sunX + 34 * sf, sunY);
      ctx.lineTo(w * 0.92, h * 0.68);
      ctx.lineTo(w * 0.14, h * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      // Twinkling night stars
      ctx.fillStyle = 'rgba(255, 250, 210, 0.78)';
      for (let i = 0; i < 16; i++) {
        const sx = (i * 67 * sf + 19 * sf) % w;
        const sy = 14 * sf + ((i * 41 * sf) % (h * 0.18));
        ctx.beginPath();
        ctx.arc(sx, sy, ((i % 2) + 1.1) * sf, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Distant Multi-Tier Chinese Archway / Pagoda Silhouette at Vanishing Point
    ctx.save();
    const gateColor = isNight ? 'rgba(65, 50, 98, 0.78)' : 'rgba(216, 182, 140, 0.72)';
    const gateRoof = isNight ? 'rgba(42, 34, 72, 0.85)' : 'rgba(182, 144, 102, 0.75)';
    ctx.fillStyle = gateColor;
    ctx.fillRect(w * 0.41, h * 0.23, w * 0.18, h * 0.14);
    ctx.fillStyle = isNight ? 'rgba(251, 146, 60, 0.45)' : 'rgba(255, 248, 220, 0.75)';
    ctx.fillRect(w * 0.46, h * 0.27, w * 0.08, h * 0.1);

    ctx.fillStyle = gateRoof;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.24);
    ctx.quadraticCurveTo(w * 0.5, h * 0.2, w * 0.64, h * 0.24);
    ctx.lineTo(w * 0.6, h * 0.26);
    ctx.lineTo(w * 0.4, h * 0.26);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(w * 0.4, h * 0.2);
    ctx.lineTo(w * 0.5, h * 0.16);
    ctx.lineTo(w * 0.6, h * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 3. Cobblestone Old Street & Raised Sidewalks
    const roadGrad = ctx.createLinearGradient(0, h * 0.34, 0, h);
    if (isNight) {
      roadGrad.addColorStop(0, '#5A5672');
      roadGrad.addColorStop(1, '#39374D');
    } else {
      roadGrad.addColorStop(0, '#D4C7B8');
      roadGrad.addColorStop(1, '#AA9D90');
    }
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, h * 0.34, w, h * 0.66);

    // Sidewalks left & right with cel-shaded thickness
    ctx.fillStyle = isNight ? '#6E6882' : '#E2D6C5';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.35);
    ctx.lineTo(w * 0.35, h * 0.35);
    ctx.lineTo(w * 0.17, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(w * 0.65, h * 0.35);
    ctx.lineTo(w, h * 0.35);
    ctx.lineTo(w, h);
    ctx.lineTo(w * 0.83, h);
    ctx.closePath();
    ctx.fill();

    // Crisp sidewalk curb edges with dark ink outline
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(1.5, 2.4 * sf);
    ctx.beginPath();
    ctx.moveTo(w * 0.35, h * 0.35);
    ctx.lineTo(w * 0.17, h);
    ctx.moveTo(w * 0.65, h * 0.35);
    ctx.lineTo(w * 0.83, h);
    ctx.stroke();

    // Perspective cobblestone flagstones
    ctx.strokeStyle = isNight ? 'rgba(26, 22, 42, 0.36)' : 'rgba(84, 58, 38, 0.2)';
    ctx.lineWidth = Math.max(1, 1.3 * sf);
    for (let row = 0; row < 15; row++) {
      const t = row / 15;
      const y = h * 0.37 + t * t * (h * 0.65);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();

      const cols = 7;
      for (let c = 0; c <= cols; c++) {
        const offset = row % 2 === 0 ? 0 : 0.5 / cols;
        const fx = (c / cols + offset) * w;
        const nextT = (row + 1) / 15;
        const ny = h * 0.37 + nextT * nextT * (h * 0.65);
        ctx.beginPath();
        ctx.moveTo(fx, y);
        ctx.lineTo(w * 0.5 + (fx - w * 0.5) * 1.14, ny);
        ctx.stroke();
      }
    }

    // Sweeping curved white painted lane line matching Reference Image 4
    ctx.strokeStyle = outline;
    ctx.lineWidth = 5.5 * sf;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.38);
    ctx.quadraticCurveTo(w * 0.13, h * 0.63, w * 0.25, h);
    ctx.stroke();

    ctx.strokeStyle = isNight ? 'rgba(254, 240, 138, 0.85)' : 'rgba(255, 253, 244, 0.92)';
    ctx.lineWidth = 3 * sf;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.38);
    ctx.quadraticCurveTo(w * 0.13, h * 0.63, w * 0.25, h);
    ctx.stroke();

    // 4. Flanking Multi-Story Chinese Shopfronts, Signboards & Crimson Lanterns
    this.paintSideBuildings(ctx, w, h, isNight);

    // 5. Blue Street Signpost ("清风老街" / "星光夜市") + Info Board on Left Curb
    ctx.save();
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(1.4, 2.2 * sf);
    ctx.fillStyle = '#8F847B';
    ctx.fillRect(16 * sf, h * 0.41, 4.5 * sf, 165 * sf);
    ctx.strokeRect(16 * sf, h * 0.41, 4.5 * sf, 165 * sf);

    // Directory sign frame below street plaque
    ctx.fillStyle = '#3B6E9C';
    ctx.beginPath();
    ctx.roundRect(22 * sf, h * 0.47, 36 * sf, 56 * sf, 4 * sf);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.fillRect(26 * sf, h * 0.47 + 6 * sf, 28 * sf, 38 * sf);

    // Top blue street name plaque
    ctx.fillStyle = '#255D91';
    ctx.beginPath();
    ctx.roundRect(6 * sf, h * 0.4, 62 * sf, 24 * sf, 4 * sf);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1, 1.2 * sf);
    ctx.strokeRect(9 * sf, h * 0.4 + 3 * sf, 56 * sf, 18 * sf);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold ${viewportAdapter.font(10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, isNight ? '星光夜市' : '清风老街', 37 * sf, h * 0.4 + 12 * sf);
    ctx.restore();

    ctx.restore();
  }

  /**
   * New lobby base: the courier stands in an open old-street crossroads.
   * Buildings sit back on the far corners, leaving the left/right of the hero as open road,
   * so the buttons and the hero stay readable instead of fighting shopfront clutter.
   */
  private static paintLobbyBase(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    isNight: boolean
  ): void {
    const OUT = '#3A2111';
    const sf = viewportAdapter.scaleFactor;
    const baseW = 375;
    const scaledW = w / sf;
    const scaledH = h / sf;
    const leftPad = (scaledW - baseW) * 0.5;
    const minX = -leftPad;
    const maxX = baseW + leftPad;
    const sceneShift = Math.max(0, (scaledH - 667) * 0.24);
    const minY = -sceneShift;
    const uiX = leftPad;
    const VX = 187.5;
    const HZ = 235;
    const CROSS_TOP = 400;
    const CROSS_BOT = 510;
    const roadHalf = (y: number) => 30 + Math.max(0, y - HZ) * 0.28;
    const walkW = (y: number) => 10 + Math.max(0, y - HZ) * 0.035;
    const wallL = (y: number) => VX - roadHalf(y) - walkW(y);
    const wallR = (y: number) => VX + roadHalf(y) + walkW(y);
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    const poly = (
      pts: [number, number][],
      fill: string | CanvasGradient,
      stroke: string = OUT,
      lw = 2.2
    ) => {
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    };

    const tileBand = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      thick: number,
      body: string,
      tile: string
    ) => {
      poly(
        [
          [x1, y1],
          [x2, y2],
          [x2, y2 + thick],
          [x1, y1 + thick],
        ],
        body,
        OUT,
        2.2
      );
      poly(
        [
          [x1, y1 + 2],
          [x2, y2 + 2],
          [x2, y2 + thick - 3],
          [x1, y1 + thick - 3],
        ],
        tile,
        'rgba(0,0,0,0)',
        0
      );
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1.1;
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const bx = lerp(x1, x2, t);
        const by = lerp(y1, y2, t);
        ctx.beginPath();
        ctx.moveTo(bx, by + 3);
        ctx.lineTo(bx - 5, by + thick - 2);
        ctx.stroke();
      }
    };


    const roofPlane = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      dOuter: number,
      dInner: number
    ) => {
      const depth = (t: number) => dOuter + (dInner - dOuter) * t;
      const ex1 = x1;
      const ey1 = y1 + dOuter;
      const ex2 = x2;
      const ey2 = y2 + dInner;
      // Sloped tile slab
      poly([[x1, y1], [x2, y2], [ex2, ey2], [ex1, ey1]], isNight ? '#262233' : '#3E3A44', OUT, 2.2);
      // Tile rows
      for (let r = 1; r <= 3; r++) {
        const t = r / 4;
        ctx.strokeStyle = isNight ? 'rgba(180,170,200,0.18)' : 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x1, y1 + dOuter * t);
        ctx.lineTo(x2, y2 + dInner * t);
        ctx.stroke();
      }
      // Tile columns
      for (let i = 0; i <= 14; i++) {
        const t = i / 14;
        const bx = lerp(x1, x2, t);
        const by = lerp(y1, y2, t);
        const d = depth(t);
        ctx.strokeStyle = isNight ? 'rgba(15,12,24,0.45)' : 'rgba(40,30,22,0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - (i % 2 ? 1.5 : -1.5), by + d);
        ctx.stroke();
      }
      // Tile eave highlights
      ctx.strokeStyle = isNight ? 'rgba(220,210,240,0.15)' : 'rgba(255,250,235,0.22)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 14; i++) {
        const t = (i + 0.5) / 14;
        const bx = lerp(x1, x2, t);
        const by = lerp(y1, y2, t) + depth(t) - 3;
        ctx.beginPath();
        ctx.arc(bx, by, 2.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Cream eave fascia
      poly([[ex1, ey1], [ex2, ey2], [ex2, ey2 + 5], [ex1, ey1 + 5]], isNight ? '#B99A78' : '#F6E6C8', OUT, 1.2);
      // Ridge cap
      ctx.strokeStyle = isNight ? '#8A83A0' : '#8C878F';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x1, y1 - 1);
      ctx.lineTo(x2, y2 - 1);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1 + 2);
      ctx.lineTo(x2, y2 + 2);
      ctx.stroke();
      // Upturned tip
      poly(
        [[x1, y1], [x1 - 10, y1 - 8], [x1 - 20, y1 - 4], [x1, ey1]],
        isNight ? '#2F2B3C' : '#4A4652',
        OUT,
        1.4
      );
    };

    const leftQuad = (xi: number, yi: number, depth: number, hh: number): [number, number][] => {
      const x2 = xi - depth;
      const y2 = yi - depth * 0.42;
      return [
        [xi, yi],
        [x2, y2],
        [x2, y2 + hh],
        [xi, yi + hh],
      ];
    };
    const rightQuad = (xi: number, yi: number, depth: number, hh: number): [number, number][] => {
      const x2 = xi + depth;
      const y2 = yi - depth * 0.42;
      return [
        [xi, yi],
        [x2, y2],
        [x2, y2 + hh],
        [xi, yi + hh],
      ];
    };
    const grid = (q: [number, number][], cols: number, rows: number, color: string, lw = 1) => {
      const [a, b, c, d] = q;
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      for (let i = 1; i < cols; i++) {
        const t = i / cols;
        ctx.beginPath();
        ctx.moveTo(lerp(a[0], b[0], t), lerp(a[1], b[1], t));
        ctx.lineTo(lerp(d[0], c[0], t), lerp(d[1], c[1], t));
        ctx.stroke();
      }
      for (let j = 1; j < rows; j++) {
        const t = j / rows;
        ctx.beginPath();
        ctx.moveTo(lerp(a[0], d[0], t), lerp(a[1], d[1], t));
        ctx.lineTo(lerp(b[0], c[0], t), lerp(b[1], c[1], t));
        ctx.stroke();
      }
    };

    const latticeWindow = (
      xi: number,
      yi: number,
      depth: number,
      hh: number,
      leftSide: boolean
    ) => {
      const q = leftSide ? leftQuad(xi, yi, depth, hh) : rightQuad(xi, yi, depth, hh);
      poly(q, isNight ? '#3A2C3F' : '#7A4B2A', OUT, 1.8);
      const inner = leftSide
        ? leftQuad(xi - 3, yi + 3, depth - 6, hh - 6)
        : rightQuad(xi + 3, yi + 3, depth - 6, hh - 6);
      poly(inner, isNight ? '#F8C877' : '#BFDDE8', 'rgba(90,60,35,0.6)', 1.2);
      grid(inner, 2, 2, isNight ? 'rgba(120,70,30,0.55)' : 'rgba(70,90,100,0.45)', 1);
    };

    const awningCorner = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      drop: number,
      colA: string,
      colB: string
    ) => {
      poly(
        [
          [x1, y1],
          [x2, y2],
          [x2, y2 + drop],
          [x1, y1 + drop],
        ],
        colA,
        OUT,
        2
      );
      for (let i = 0; i < 5; i++) {
        const t0 = (i + 0.1) / 5;
        const t1 = (i + 0.4) / 5;
        poly(
          [
            [lerp(x1, x2, t0), lerp(y1, y2, t0)],
            [lerp(x1, x2, t1), lerp(y1, y2, t1)],
            [lerp(x1, x2, t1), lerp(y1, y2, t1) + drop],
            [lerp(x1, x2, t0), lerp(y1, y2, t0) + drop],
          ],
          colB,
          'rgba(0,0,0,0)',
          0
        );
      }
      ctx.fillStyle = colB;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 6; i++) {
        const t = (i + 0.5) / 6;
        ctx.beginPath();
        ctx.arc(lerp(x1, x2, t), lerp(y1, y2, t) + drop, 4.5, 0, Math.PI);
        ctx.fill();
        ctx.stroke();
      }
    };

    const shopSign = (
      x: number,
      y: number,
      width: number,
      height: number,
      text: string,
      bg: string,
      fg: string
    ) => {
      ctx.fillStyle = bg;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = fg;
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, text, x + width / 2, y + height / 2 + 0.5, width - 6);
    };

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // ---------- SKY & DISTANT HAZE (Full-bleed to y=0 and full width) ----------
    const skyH = (HZ + sceneShift + 130) * sf;
    const sky = ctx.createLinearGradient(0, 0, 0, skyH);
    sky.addColorStop(0, isNight ? '#141936' : '#F5C68C');
    sky.addColorStop(0.55, isNight ? '#3A2A58' : '#FFE6B4');
    sky.addColorStop(1, isNight ? '#8E5168' : '#FFF8E8');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const sunCenterX = (leftPad + 208) * sf;
    const sunCenterY = (96 + sceneShift * 0.7) * sf;
    const sun = ctx.createRadialGradient(sunCenterX, sunCenterY, 5 * sf, sunCenterX, sunCenterY, 175 * sf);
    sun.addColorStop(0, isNight ? 'rgba(255, 228, 165, 0.9)' : 'rgba(255, 253, 238, 1)');
    sun.addColorStop(0.45, isNight ? 'rgba(251, 170, 100, 0.4)' : 'rgba(255, 238, 180, 0.6)');
    sun.addColorStop(1, 'rgba(255, 230, 170, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, skyH + 20 * sf);

    // Scale street artwork uniformly around viewport center and fill edge-to-edge
    ctx.save();
    ctx.scale(sf, sf);
    ctx.translate(leftPad, sceneShift);
    const sceneW = baseW;
    void minY;

    // ---------- DISTANT SKYLINE: PAGODAS, TOWER & ROOF RIDGES ----------
    ctx.save();
    const hazeFar = isNight ? 'rgba(92,72,122,0.45)' : 'rgba(242,212,172,0.55)';
    const hazeNear = isNight ? 'rgba(72,56,102,0.55)' : 'rgba(232,196,150,0.6)';
    const ridgeCol = isNight ? 'rgba(180,160,210,0.22)' : 'rgba(170,130,90,0.25)';

    // Farthest roof layer
    poly(
      [[40, 202], [86, 182], [128, 196], [162, 178], [204, 194], [244, 176], [286, 192], [332, 180], [332, 214], [40, 214]],
      hazeFar,
      'rgba(0,0,0,0)',
      0
    );
    // Middle roof layer
    poly(
      [[62, 210], [104, 192], [140, 204], [176, 188], [218, 204], [254, 190], [292, 206], [320, 196], [320, 224], [62, 224]],
      hazeNear,
      'rgba(0,0,0,0)',
      0
    );
    ctx.strokeStyle = ridgeCol;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(62, 210);
    ctx.lineTo(104, 192);
    ctx.lineTo(140, 204);
    ctx.lineTo(176, 188);
    ctx.lineTo(218, 204);
    ctx.lineTo(254, 190);
    ctx.lineTo(292, 206);
    ctx.lineTo(320, 196);
    ctx.stroke();

    // Pagoda silhouette
    const pagoda = (cx: number, baseY: number, sc: number) => {
      ctx.fillStyle = isNight ? 'rgba(64,50,92,0.6)' : 'rgba(206,170,130,0.55)';
      for (let tier = 0; tier < 3; tier++) {
        const ty = baseY - tier * 15 * sc;
        const ww = (42 - tier * 10) * sc;
        ctx.beginPath();
        ctx.moveTo(cx - ww / 2 - 7 * sc, ty);
        ctx.quadraticCurveTo(cx - ww / 2, ty + 4 * sc, cx - ww / 2 + 5 * sc, ty + 4 * sc);
        ctx.lineTo(cx + ww / 2 - 5 * sc, ty + 4 * sc);
        ctx.quadraticCurveTo(cx + ww / 2, ty + 4 * sc, cx + ww / 2 + 7 * sc, ty);
        ctx.quadraticCurveTo(cx, ty - 7 * sc, cx - ww / 2 - 7 * sc, ty);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(cx - ww / 2 + 7 * sc, ty + 4 * sc, ww - 14 * sc, 13 * sc);
      }
    };
    pagoda(158, 208, 1);
    pagoda(214, 202, 0.72);

    // Watchtower outline
    ctx.fillStyle = isNight ? 'rgba(64,50,92,0.55)' : 'rgba(206,170,130,0.5)';
    ctx.fillRect(258, 186, 16, 34);
    ctx.beginPath();
    ctx.moveTo(252, 186);
    ctx.lineTo(266, 174);
    ctx.lineTo(280, 186);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(262, 168, 8, 8);

    // Birds
    ctx.strokeStyle = isNight ? 'rgba(30,24,46,0.7)' : 'rgba(70,50,32,0.55)';
    ctx.lineWidth = 1.2;
    [[142, 162], [156, 154], [170, 164]].forEach(([bx, by]) => {
      ctx.beginPath();
      ctx.moveTo(bx - 4, by);
      ctx.quadraticCurveTo(bx - 2, by - 3, bx, by);
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + 2, by - 3, bx + 4, by);
      ctx.stroke();
    });
    ctx.restore();

    // Soft cloud bands
    ctx.fillStyle = isNight ? 'rgba(120,90,150,0.12)' : 'rgba(255,240,210,0.35)';
    [[70, 62, 90, 12], [250, 48, 80, 10], [160, 82, 110, 14]].forEach(([cx, cy, rx, ry]) => {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    });

    // Far rooftop silhouettes
    const farA = isNight ? '#4A3A64' : '#E9C99F';
    const farB = isNight ? '#3F3158' : '#DFBB90';
    poly([[minX, 218], [58, 194], [112, 210], [158, 192], [158, 240], [minX, 240]], farA, 'rgba(0,0,0,0)', 0);
    poly([[maxX, 222], [sceneW - 60, 196], [sceneW - 112, 212], [sceneW - 158, 194], [sceneW - 158, 240], [maxX, 240]], farB, 'rgba(0,0,0,0)', 0);
    poly([[120, 214], [156, 194], [190, 208], [226, 190], [260, 214], [260, 240], [120, 240]], isNight ? '#4E3D68' : '#E3C199', 'rgba(0,0,0,0)', 0);

    // Distant archway
    ctx.fillStyle = isNight ? '#5A4470' : '#CDA57E';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(176, 196);
    ctx.lineTo(200, 196);
    ctx.lineTo(202, HZ);
    ctx.lineTo(174, HZ);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isNight ? '#3B2C56' : '#A97E5A';
    ctx.beginPath();
    ctx.moveTo(168, 196);
    ctx.lineTo(208, 196);
    ctx.lineTo(198, 180);
    ctx.lineTo(178, 180);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // ---------- FAR STREET & BUILDINGS ----------
    const roadTopL = VX - roadHalf(HZ);
    const roadTopR = VX + roadHalf(HZ);
    const roadCrossL = VX - roadHalf(CROSS_TOP);
    const roadCrossR = VX + roadHalf(CROSS_TOP);

    // Sidewalks of the far street
    poly(
      [
        [wallL(HZ), HZ],
        [roadTopL, HZ],
        [roadCrossL, CROSS_TOP],
        [wallL(CROSS_TOP), CROSS_TOP],
      ],
      isNight ? '#4C4560' : '#E6D4BD',
      OUT,
      2.2
    );
    poly(
      [
        [roadTopR, HZ],
        [wallR(HZ), HZ],
        [wallR(CROSS_TOP), CROSS_TOP],
        [roadCrossR, CROSS_TOP],
      ],
      isNight ? '#4A435D' : '#E2CFB6',
      OUT,
      2.2
    );

    // Far road surface
    poly(
      [
        [roadTopL, HZ],
        [roadTopR, HZ],
        [roadCrossR, CROSS_TOP],
        [roadCrossL, CROSS_TOP],
      ],
      isNight ? '#5C536C' : '#D3C2AC',
      'rgba(0,0,0,0)',
      0
    );
    for (let row = 0; row < 12; row++) {
      const t = row / 12;
      const y = HZ + t * t * (CROSS_TOP - HZ);
      ctx.strokeStyle = isNight ? 'rgba(20,16,30,0.3)' : 'rgba(88,62,40,0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(VX - roadHalf(y), y);
      ctx.lineTo(VX + roadHalf(y), y);
      ctx.stroke();
    }

    // Left building block
    const leftWall = ctx.createLinearGradient(minX, 110, 150, 400);
    leftWall.addColorStop(0, isNight ? '#5E4B6A' : '#F8E8CE');
    leftWall.addColorStop(0.55, isNight ? '#4C3B59' : '#ECD7B9');
    leftWall.addColorStop(1, isNight ? '#3D304A' : '#D8B892');
    poly(
      [
        [minX, 108],
        [wallL(HZ), HZ],
        [wallL(CROSS_TOP), CROSS_TOP],
        [minX, CROSS_TOP],
      ],
      leftWall,
      OUT,
      2.6
    );
    roofPlane(minX, 104, wallL(HZ), HZ, 26, 10);

    // Upper wooden balcony facing the camera
    ctx.fillStyle = isNight ? '#4A3346' : '#8B5A33';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(6, 224);
    ctx.lineTo(64, 234);
    ctx.lineTo(64, 246);
    ctx.lineTo(6, 236);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Lattice door behind the balcony
    ctx.fillStyle = isNight ? '#F6C97A' : '#BFDDE8';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(12, 188);
    ctx.lineTo(56, 196);
    ctx.lineTo(56, 224);
    ctx.lineTo(12, 216);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = isNight ? 'rgba(120,70,30,0.6)' : 'rgba(70,90,100,0.5)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(12 + i * 11, 188 + i * 2);
      ctx.lineTo(12 + i * 11, 216 + i * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(12, 188);
    ctx.lineTo(56, 196);
    ctx.stroke();
    // Railing
    ctx.strokeStyle = isNight ? '#6B4A5C' : '#B97E49';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      ctx.beginPath();
      ctx.moveTo(lerp(6, 64, t), lerp(224, 234, t) - 18);
      ctx.lineTo(lerp(6, 64, t), lerp(224, 234, t));
      ctx.stroke();
    }
    this.drawPottedPlant(ctx, 60, 222, 0.55);
    this.drawLantern(ctx, 68, 200, 8, isNight);

    // 2F windows / balcony on the inner face
    latticeWindow(wallL(262), 262, 36, 34, true);
    latticeWindow(wallL(298), 298, 38, 36, true);
    const balcL = leftQuad(wallL(336), 336, 40, 30);
    poly(balcL, isNight ? '#4A3040' : '#8B5A33', OUT, 1.6);
    ctx.strokeStyle = isNight ? '#6B4A5C' : '#B97E49';
    ctx.lineWidth = 1.8;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      ctx.beginPath();
      ctx.moveTo(lerp(balcL[0][0], balcL[1][0], t), lerp(balcL[0][1], balcL[1][1], t));
      ctx.lineTo(lerp(balcL[3][0], balcL[2][0], t), lerp(balcL[3][1], balcL[2][1], t));
      ctx.stroke();
    }
    this.drawPottedPlant(ctx, wallL(340) - 8, 342, 0.6);
    // Lanterns on the inner face
    this.drawLantern(ctx, wallL(276) - 5, 278, 9.5, isNight);
    this.drawLantern(ctx, wallL(330) - 8, 330, 9, isNight);

    // Awning above the 2F window
    awningCorner(
      wallL(282),
      282,
      wallL(282) - 38,
      266,
      8,
      isNight ? '#7A2A2A' : '#C2432F',
      isNight ? 'rgba(240,220,190,0.7)' : '#FFF1D4'
    );
    // Flower box under the 2F window
    const boxL = leftQuad(wallL(296), 296, 36, 8);
    poly(boxL, isNight ? '#4A3550' : '#8B5A33', OUT, 1.2);
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.5) / 6;
      const fx = lerp(boxL[3][0], boxL[2][0], t);
      const fy = lerp(boxL[3][1], boxL[2][1], t) - 2;
      ctx.fillStyle = ['#E2573F', '#F3C14B', '#E86A9A'][i % 3];
      ctx.beginPath();
      ctx.arc(fx, fy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plaster lines + brick base on the left facade
    ctx.strokeStyle = isNight ? 'rgba(210,190,160,0.05)' : 'rgba(110,80,50,0.09)';
    ctx.lineWidth = 1;
    for (let ly = 120; ly < 396; ly += 12) {
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(wallL(ly), ly - 4);
      ctx.stroke();
    }
    ctx.strokeStyle = isNight ? 'rgba(220,200,170,0.06)' : 'rgba(100,70,45,0.12)';
    for (let ly = 370; ly < 398; ly += 6) {
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(wallL(ly), ly - 2);
      ctx.stroke();
    }

    // Laundry under the roof
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(10, 196);
    ctx.lineTo(wallL(214) - 8, 214);
    ctx.stroke();
    ['#F4A261', '#8ECAE6', '#E9C46A'].forEach((color, i) => {
      const t = (i + 0.6) / 4;
      const lx = lerp(10, wallL(214) - 8, t);
      const ly = lerp(196, 214, t);
      ctx.fillStyle = color;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx - 4, ly, 8, 14, 2);
      ctx.fill();
      ctx.stroke();
    });

    // AC unit + pipe
    ctx.fillStyle = isNight ? '#3A3348' : '#C9C2B4';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(wallL(240) - 28, 240, 16, 12, 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = isNight ? '#5E536E' : '#9A8B78';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(wallL(240) - 20, 252);
    ctx.lineTo(wallL(240) - 20, 286);
    ctx.stroke();

    // Timber frame posts
    ctx.fillStyle = isNight ? '#3B2B3B' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    [2, 42, 84].forEach((px) => {
      ctx.fillRect(px, 240, 4, 160);
      ctx.strokeRect(px, 240, 4, 160);
    });
    ctx.fillRect(0, 238, 96, 8);
    ctx.strokeRect(0, 238, 96, 8);
    ctx.fillRect(0, 394, 96, 8);
    ctx.strokeRect(0, 394, 96, 8);

    // Camera-facing wall window + poster
    ctx.fillStyle = isNight ? '#3A2C3F' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(6, 246, 34, 44, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isNight ? '#F6C97A' : '#BFDDE8';
    ctx.beginPath();
    ctx.roundRect(9, 249, 28, 38, 2);
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(120,70,30,0.6)' : 'rgba(70,90,100,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(23, 249);
    ctx.lineTo(23, 287);
    ctx.moveTo(9, 268);
    ctx.lineTo(37, 268);
    ctx.stroke();
    // Flower box
    ctx.fillStyle = isNight ? '#4A3550' : '#8B5A33';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.fillRect(4, 290, 38, 8);
    ctx.strokeRect(4, 290, 38, 8);
    ctx.fillStyle = '#5FA743';
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.arc(9 + i * 7, 287, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Poster
    ctx.fillStyle = isNight ? '#3B2E48' : '#FFF6E2';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.fillRect(48, 250, 26, 36);
    ctx.strokeRect(48, 250, 26, 36);
    ctx.fillStyle = isNight ? '#E8C98A' : '#C25A3A';
    ctx.fillRect(51, 255, 20, 4);
    ctx.fillRect(51, 263, 20, 2.5);
    ctx.fillRect(51, 269, 14, 2.5);

    // Cat on the balcony rail
    ctx.fillStyle = isNight ? '#1F1A2C' : '#3A2A22';
    ctx.beginPath();
    ctx.ellipse(52, 212, 4.4, 5.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(54, 205, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(51.5, 202);
    ctx.lineTo(51, 198);
    ctx.lineTo(54, 201);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(55, 202);
    ctx.lineTo(57, 198);
    ctx.lineTo(57.5, 202);
    ctx.closePath();
    ctx.fill();

    // Leaning ladder
    ctx.strokeStyle = isNight ? '#3B2B3B' : '#7A4B2A';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(8, 396);
    ctx.lineTo(24, 248);
    ctx.moveTo(16, 396);
    ctx.lineTo(32, 248);
    ctx.stroke();
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 6; i++) {
      const t = i / 6;
      ctx.beginPath();
      ctx.moveTo(lerp(8, 24, t), lerp(396, 248, t));
      ctx.lineTo(lerp(16, 32, t), lerp(396, 248, t));
      ctx.stroke();
    }

    // Notice board with posters
    ctx.fillStyle = isNight ? '#3B2B3B' : '#8B5A33';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.fillRect(18, 292, 38, 48);
    ctx.strokeRect(18, 292, 38, 48);
    const papers = ['#FFF3D4', '#F4C6A0', '#D9E8EF'];
    papers.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(22 + i * 11, 298 + (i % 2) * 4, 9, 13);
      ctx.strokeStyle = 'rgba(90,60,35,0.4)';
      ctx.strokeRect(22 + i * 11, 298 + (i % 2) * 4, 9, 13);
    });

    // Hanging chili string
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(72, 236);
    ctx.lineTo(72, 266);
    ctx.stroke();
    ctx.fillStyle = '#DC2626';
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.ellipse(72 + (i % 2) * 3 - 1, 242 + i * 5, 2.2, 4, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bench / crates at the corner
    ctx.fillStyle = isNight ? '#3A2E44' : '#C98A52';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.fillRect(24, 382, 30, 12);
    ctx.strokeRect(24, 382, 30, 12);
    ctx.fillRect(28, 394, 22, 6);
    ctx.strokeRect(28, 394, 22, 6);

    // Vertical shop sign on the far corner
    ctx.save();
    ctx.translate(wallL(352) - 4, 322);
    ctx.rotate(-0.08);
    ctx.fillStyle = isNight ? '#F3D9A4' : '#FFF3D4';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-10, 0, 20, 58, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#8A3B22';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '国', 0, 14);
    ResourceManager.drawText(ctx, '吃', 0, 30);
    ResourceManager.drawText(ctx, '街', 0, 46);
    ctx.restore();

    // Corner shopfront facing the intersection (left)
    awningCorner(
      0,
      352,
      96,
      360,
      14,
      isNight ? '#7A2A2A' : '#C2432F',
      isNight ? 'rgba(240,220,190,0.7)' : '#FFF1D4'
    );
    ctx.fillStyle = isNight ? '#F8C877' : '#FFE7B0';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(8, 374, 34, 26, 3);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(50, 374, 34, 26, 3);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(90,60,35,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(25, 374);
    ctx.lineTo(25, 400);
    ctx.moveTo(67, 374);
    ctx.lineTo(67, 400);
    ctx.stroke();
    shopSign(6, 328, 62, 18, '老街茶馆', isNight ? '#7A2626' : '#B83B2A', '#FFE9A8');
    this.drawPottedPlant(ctx, 86, 392, 0.55);
    // Steam from the corner shop
    ctx.fillStyle = isNight ? 'rgba(255,240,215,0.12)' : 'rgba(255,250,240,0.22)';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(18 + i * 7, 344 - i * 9, 6 - i, 4 - i * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Corner post + door
    ctx.fillStyle = isNight ? '#3B2B3B' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.fillRect(0, 344, 5, 56);
    ctx.strokeRect(0, 344, 5, 56);
    ctx.fillRect(90, 344, 5, 56);
    ctx.strokeRect(90, 344, 5, 56);
    ctx.fillStyle = isNight ? '#F8C877' : '#FFE9B8';
    ctx.fillRect(86, 376, 8, 22);
    ctx.strokeRect(86, 376, 8, 22);

    // Right building block
    const rightWall = ctx.createLinearGradient(maxX, 104, sceneW - 150, 400);
    rightWall.addColorStop(0, isNight ? '#594768' : '#F6E4C8');
    rightWall.addColorStop(0.55, isNight ? '#473855' : '#E9D3B3');
    rightWall.addColorStop(1, isNight ? '#3A2E48' : '#D4B28C');
    poly(
      [
        [maxX, 100],
        [wallR(HZ), HZ],
        [wallR(CROSS_TOP), CROSS_TOP],
        [maxX, CROSS_TOP],
      ],
      rightWall,
      OUT,
      2.6
    );
    roofPlane(maxX, 98, wallR(HZ), HZ, 26, 10);

    // Upper wooden balcony with laundry
    ctx.fillStyle = isNight ? '#4A3346' : '#8B5A33';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sceneW - 6, 222);
    ctx.lineTo(sceneW - 64, 232);
    ctx.lineTo(sceneW - 64, 244);
    ctx.lineTo(sceneW - 6, 234);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isNight ? '#F6C97A' : '#C4DEE6';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(sceneW - 12, 186);
    ctx.lineTo(sceneW - 56, 194);
    ctx.lineTo(sceneW - 56, 222);
    ctx.lineTo(sceneW - 12, 214);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = isNight ? '#6B4A5C' : '#B97E49';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      ctx.beginPath();
      ctx.moveTo(lerp(sceneW - 6, sceneW - 64, t), lerp(222, 232, t) - 18);
      ctx.lineTo(lerp(sceneW - 6, sceneW - 64, t), lerp(222, 232, t));
      ctx.stroke();
    }
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(sceneW - 58, 206);
    ctx.lineTo(sceneW - 10, 214);
    ctx.stroke();
    ['#F4A261', '#8ECAE6', '#E9C46A'].forEach((color, i) => {
      const t = (i + 0.6) / 4;
      const lx = lerp(sceneW - 58, sceneW - 10, t);
      const ly = lerp(206, 214, t) + 2;
      ctx.fillStyle = color;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx - 4, ly, 8, 14, 2);
      ctx.fill();
      ctx.stroke();
    });
    this.drawPottedPlant(ctx, sceneW - 60, 220, 0.55);
    this.drawLantern(ctx, sceneW - 68, 198, 8, isNight);

    latticeWindow(wallR(258), 258, 36, 34, false);
    latticeWindow(wallR(296), 296, 38, 36, false);
    const balcR = rightQuad(wallR(334), 334, 40, 30);
    poly(balcR, isNight ? '#4A3040' : '#8B5A33', OUT, 1.6);
    ctx.strokeStyle = isNight ? '#6B4A5C' : '#B97E49';
    ctx.lineWidth = 1.8;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      ctx.beginPath();
      ctx.moveTo(lerp(balcR[0][0], balcR[1][0], t), lerp(balcR[0][1], balcR[1][1], t));
      ctx.lineTo(lerp(balcR[3][0], balcR[2][0], t), lerp(balcR[3][1], balcR[2][1], t));
      ctx.stroke();
    }
    this.drawPottedPlant(ctx, wallR(340) + 8, 342, 0.6);
    this.drawLantern(ctx, wallR(274) + 5, 276, 9.5, isNight);
    this.drawLantern(ctx, wallR(332) + 8, 328, 9, isNight);

    // Awning above the 2F window
    awningCorner(
      wallR(280),
      280,
      wallR(280) + 38,
      264,
      8,
      isNight ? '#7A2A3A' : '#D9534F',
      isNight ? 'rgba(240,220,190,0.7)' : '#FFF1D4'
    );
    const boxR = rightQuad(wallR(294), 294, 36, 8);
    poly(boxR, isNight ? '#4A3550' : '#8B5A33', OUT, 1.2);
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.5) / 6;
      const fx = lerp(boxR[3][0], boxR[2][0], t);
      const fy = lerp(boxR[3][1], boxR[2][1], t) - 2;
      ctx.fillStyle = ['#E2573F', '#F3C14B', '#E86A9A'][i % 3];
      ctx.beginPath();
      ctx.arc(fx, fy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plaster lines + brick base on the right facade
    ctx.strokeStyle = isNight ? 'rgba(210,190,160,0.05)' : 'rgba(110,80,50,0.09)';
    ctx.lineWidth = 1;
    for (let ly = 120; ly < 396; ly += 12) {
      ctx.beginPath();
      ctx.moveTo(sceneW, ly);
      ctx.lineTo(wallR(ly), ly - 4);
      ctx.stroke();
    }
    ctx.strokeStyle = isNight ? 'rgba(220,200,170,0.06)' : 'rgba(100,70,45,0.12)';
    for (let ly = 330; ly < 356; ly += 6) {
      ctx.beginPath();
      ctx.moveTo(sceneW, ly);
      ctx.lineTo(wallR(ly), ly - 2);
      ctx.stroke();
    }

    // Laundry under the roof
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(sceneW - 10, 192);
    ctx.lineTo(wallR(212) + 8, 212);
    ctx.stroke();
    ['#F4A261', '#8ECAE6', '#E9C46A'].forEach((color, i) => {
      const t = (i + 0.6) / 4;
      const lx = lerp(sceneW - 10, wallR(212) + 8, t);
      const ly = lerp(192, 212, t);
      ctx.fillStyle = color;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx - 4, ly, 8, 14, 2);
      ctx.fill();
      ctx.stroke();
    });

    // AC unit + pipe
    ctx.fillStyle = isNight ? '#3A3348' : '#C9C2B4';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(wallR(240) + 12, 240, 16, 12, 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = isNight ? '#5E536E' : '#9A8B78';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(wallR(240) + 20, 252);
    ctx.lineTo(wallR(240) + 20, 286);
    ctx.stroke();

    // Timber frame posts
    ctx.fillStyle = isNight ? '#3B2B3B' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    [2, 42, 84].forEach((px) => {
      ctx.fillRect(px, 240, 4, 160);
      ctx.strokeRect(px, 240, 4, 160);
    });
    ctx.fillRect(0, 238, 96, 8);
    ctx.strokeRect(0, 238, 96, 8);
    ctx.fillRect(0, 394, 96, 8);
    ctx.strokeRect(0, 394, 96, 8);

    // Timber frame posts
    ctx.fillStyle = isNight ? '#3B2B3B' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    [sceneW - 2, sceneW - 42, sceneW - 84].forEach((px) => {
      ctx.fillRect(px, 240, 4, 160);
      ctx.strokeRect(px, 240, 4, 160);
    });
    ctx.fillRect(sceneW - 96, 238, 96, 8);
    ctx.strokeRect(sceneW - 96, 238, 96, 8);
    ctx.fillRect(sceneW - 96, 394, 96, 8);
    ctx.strokeRect(sceneW - 96, 394, 96, 8);

    // Camera-facing wall window + poster
    ctx.fillStyle = isNight ? '#3A2C3F' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(sceneW - 40, 246, 34, 44, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isNight ? '#F6C97A' : '#C4DEE6';
    ctx.beginPath();
    ctx.roundRect(sceneW - 37, 249, 28, 38, 2);
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(120,70,30,0.6)' : 'rgba(70,90,100,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sceneW - 23, 249);
    ctx.lineTo(sceneW - 23, 287);
    ctx.moveTo(sceneW - 37, 268);
    ctx.lineTo(sceneW - 9, 268);
    ctx.stroke();
    ctx.fillStyle = isNight ? '#4A3550' : '#8B5A33';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.fillRect(sceneW - 42, 290, 38, 8);
    ctx.strokeRect(sceneW - 42, 290, 38, 8);

    // Parcel stack at the right corner
    ctx.fillStyle = isNight ? '#3A2E44' : '#C98A52';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.fillRect(sceneW - 34, 366, 24, 16);
    ctx.strokeRect(sceneW - 34, 366, 24, 16);
    ctx.fillRect(sceneW - 30, 352, 18, 14);
    ctx.strokeRect(sceneW - 30, 352, 18, 14);
    ctx.fillStyle = '#F29F4B';
    ctx.fillRect(sceneW - 26, 380, 14, 10);
    ctx.strokeRect(sceneW - 26, 380, 14, 10);

    // Poster
    ctx.fillStyle = isNight ? '#3B2E48' : '#FFF6E2';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.fillRect(sceneW - 62, 300, 26, 38);
    ctx.strokeRect(sceneW - 62, 300, 26, 38);
    ctx.fillStyle = isNight ? '#E8C98A' : '#C25A3A';
    ctx.fillRect(sceneW - 59, 305, 20, 4);
    ctx.fillRect(sceneW - 59, 313, 20, 2.5);
    ctx.fillRect(sceneW - 59, 319, 14, 2.5);

    // Right corner shopfront facing the intersection
    awningCorner(
      sceneW,
      344,
      sceneW - 96,
      354,
      14,
      isNight ? '#7A2A3A' : '#D9534F',
      isNight ? 'rgba(240,220,190,0.7)' : '#FFF1D4'
    );
    ctx.fillStyle = isNight ? '#F8C877' : '#FFE7B0';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(sceneW - 42, 370, 34, 28, 3);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(sceneW - 84, 370, 34, 28, 3);
    ctx.fill();
    ctx.stroke();
    shopSign(sceneW - 68, 322, 62, 18, '快递驿站', isNight ? '#22564A' : '#2F7A5A', '#FFF6D8');
    this.drawPottedPlant(ctx, sceneW - 86, 392, 0.55);
    ctx.fillStyle = isNight ? '#3B2B3B' : '#7A4B2A';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.fillRect(sceneW - 5, 340, 5, 60);
    ctx.strokeRect(sceneW - 5, 340, 5, 60);
    ctx.fillRect(sceneW - 95, 340, 5, 60);
    ctx.strokeRect(sceneW - 95, 340, 5, 60);

    // Small far shops framing the archway (distant, hazy)
    const farShop = (sx: number, flip: boolean) => {
      ctx.save();
      ctx.globalAlpha = 0.85;
      const ww = 34;
      ctx.fillStyle = isNight ? '#5A4868' : '#EAD2B2';
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.rect(sx, 204, ww, 32);
      ctx.fill();
      ctx.stroke();
      // roof
      ctx.fillStyle = isNight ? '#3B3050' : '#4E4C52';
      ctx.beginPath();
      ctx.moveTo(sx - 5, 204);
      ctx.lineTo(sx + ww / 2, 194);
      ctx.lineTo(sx + ww + 5, 204);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // window
      ctx.fillStyle = isNight ? '#F6C97A' : '#BFDDE8';
      ctx.fillRect(sx + 7, 212, 9, 10);
      ctx.strokeRect(sx + 7, 212, 9, 10);
      ctx.fillRect(sx + 20, 212, 7, 10);
      ctx.strokeRect(sx + 20, 212, 7, 10);
      // sign
      ctx.fillStyle = isNight ? '#7A2626' : '#B83B2A';
      ctx.fillRect(sx + 5, 228, 24, 6);
      ctx.strokeRect(sx + 5, 228, 24, 6);
      ctx.restore();
      if (flip) {
        // nothing extra; kept symmetric
      }
    };
    farShop(104, false);
    farShop(230, true);

    // ---------- CROSS STREET ----------
    const crossGrad = ctx.createLinearGradient(0, CROSS_TOP, 0, CROSS_BOT);
    crossGrad.addColorStop(0, isNight ? '#5F556D' : '#D6C4AD');
    crossGrad.addColorStop(1, isNight ? '#4A4258' : '#C0AB93');
    poly(
      [
        [minX, CROSS_TOP],
        [maxX, CROSS_TOP],
        [maxX, CROSS_BOT],
        [minX, CROSS_BOT],
      ],
      crossGrad,
      'rgba(0,0,0,0)',
      0
    );
    // Curbs
    ctx.strokeStyle = isNight ? '#8D84A0' : '#F4E8D6';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(minX, CROSS_TOP);
    ctx.lineTo(maxX, CROSS_TOP);
    ctx.moveTo(minX, CROSS_BOT);
    ctx.lineTo(maxX, CROSS_BOT);
    ctx.stroke();
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(minX, CROSS_TOP);
    ctx.lineTo(maxX, CROSS_TOP);
    ctx.moveTo(minX, CROSS_BOT);
    ctx.lineTo(maxX, CROSS_BOT);
    ctx.stroke();

    // Bold zebra crossing on the main street
    for (let i = 0; i < 6; i++) {
      const zx = roadCrossL + 12 + i * ((roadCrossR - roadCrossL - 24) / 6);
      ctx.fillStyle = isNight ? 'rgba(235, 230, 215, 0.4)' : 'rgba(255, 253, 244, 0.85)';
      ctx.beginPath();
      ctx.moveTo(zx, CROSS_TOP + 14);
      ctx.lineTo(zx + 12, CROSS_TOP + 14);
      ctx.lineTo(zx + 16, CROSS_BOT - 12);
      ctx.lineTo(zx + 4, CROSS_BOT - 12);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(40,34,50,0.3)' : 'rgba(120,90,60,0.25)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    // Stone seams across the intersection
    ctx.strokeStyle = isNight ? 'rgba(20,16,30,0.2)' : 'rgba(88,62,40,0.12)';
    ctx.lineWidth = 1;
    for (let sy = CROSS_TOP + 18; sy < CROSS_BOT; sy += 18) {
      ctx.beginPath();
      ctx.moveTo(minX, sy);
      ctx.lineTo(maxX, sy + 3);
      ctx.stroke();
    }
    for (let sx = minX + 20; sx < maxX; sx += 56) {
      ctx.beginPath();
      ctx.moveTo(sx, CROSS_TOP);
      ctx.lineTo(sx - 16, CROSS_BOT);
      ctx.stroke();
    }
    // Manholes & drain
    ctx.fillStyle = isNight ? 'rgba(30,26,44,0.7)' : 'rgba(120,100,82,0.5)';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(244, 468, 14, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(132, 486, 11, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cast shadows from the far corners across the intersection
    ctx.fillStyle = isNight ? 'rgba(12,10,24,0.28)' : 'rgba(92,62,40,0.16)';
    ctx.beginPath();
    ctx.moveTo(minX, CROSS_TOP);
    ctx.lineTo(150, CROSS_TOP);
    ctx.lineTo(84, CROSS_BOT);
    ctx.lineTo(minX, CROSS_BOT);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(maxX, CROSS_TOP);
    ctx.lineTo(sceneW - 150, CROSS_TOP);
    ctx.lineTo(sceneW - 84, CROSS_BOT);
    ctx.lineTo(maxX, CROSS_BOT);
    ctx.closePath();
    ctx.fill();

    // Sunlit band on the cross street
    const sunBand = ctx.createLinearGradient(80, 0, 300, 0);
    sunBand.addColorStop(0, 'rgba(255, 235, 190, 0)');
    sunBand.addColorStop(0.5, isNight ? 'rgba(255, 190, 130, 0.14)' : 'rgba(255, 242, 205, 0.3)');
    sunBand.addColorStop(1, 'rgba(255, 235, 190, 0)');
    ctx.fillStyle = sunBand;
    ctx.fillRect(minX, CROSS_TOP, maxX - minX, CROSS_BOT - CROSS_TOP);

    // ---------- NEAR STREET / SIDEWALK (extends all the way down to scaledH - sceneShift) ----------
    const localBottomY = Math.max(CROSS_BOT + 120, scaledH - sceneShift);
    const nearTopL = VX - roadHalf(CROSS_BOT);
    const nearTopR = VX + roadHalf(CROSS_BOT);
    const nearBotL = VX - roadHalf(localBottomY);
    const nearBotR = VX + roadHalf(localBottomY);

    const nearGrad = ctx.createLinearGradient(0, CROSS_BOT, 0, localBottomY);
    nearGrad.addColorStop(0, isNight ? '#51495F' : '#C7B39C');
    nearGrad.addColorStop(1, isNight ? '#3B3447' : '#A98F76');
    poly(
      [
        [nearTopL, CROSS_BOT],
        [nearTopR, CROSS_BOT],
        [nearBotR, localBottomY],
        [nearBotL, localBottomY],
      ],
      nearGrad,
      'rgba(0,0,0,0)',
      0
    );
    // Near sidewalks
    poly(
      [
        [minX, CROSS_BOT],
        [nearTopL, CROSS_BOT],
        [nearBotL, localBottomY],
        [minX, localBottomY],
      ],
      isNight ? '#4C4560' : '#E4D1BA',
      OUT,
      2.2
    );
    poly(
      [
        [nearTopR, CROSS_BOT],
        [maxX, CROSS_BOT],
        [maxX, localBottomY],
        [nearBotR, localBottomY],
      ],
      isNight ? '#4A435D' : '#DFCBB2',
      OUT,
      2.2
    );
    // Bottom sidewalk band anchored near the actual viewport bottom
    const bottomBandY = localBottomY - 55;
    poly(
      [
        [minX, bottomBandY],
        [maxX, bottomBandY],
        [maxX, localBottomY],
        [minX, localBottomY],
      ],
      isNight ? '#4A4458' : '#E7D5BE',
      OUT,
      2.2
    );
    ctx.strokeStyle = isNight ? 'rgba(210,190,160,0.12)' : 'rgba(90,60,40,0.16)';
    ctx.lineWidth = 1;
    for (let x = minX + 20; x < maxX; x += 34) {
      ctx.beginPath();
      ctx.moveTo(x, bottomBandY + 2);
      ctx.lineTo(x - 14, localBottomY);
      ctx.stroke();
    }

    // Near corner planters & props anchored cleanly to bottom sidewalk
    const planterY = localBottomY - 31;
    const plantY = localBottomY - 33;
    ctx.fillStyle = isNight ? '#4A3550' : '#8B5A33';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(8, planterY, 34, 20, 3);
    ctx.fill();
    ctx.stroke();
    this.drawPottedPlant(ctx, 24, plantY, 1.1);
    this.drawPottedPlant(ctx, sceneW - 24, plantY, 1.1);
    ctx.beginPath();
    ctx.roundRect(sceneW - 42, planterY, 34, 20, 3);
    ctx.fill();
    ctx.stroke();

    // Street lamp on the left far corner
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(82, 396);
    ctx.lineTo(82, 320);
    ctx.quadraticCurveTo(82, 306, 94, 306);
    ctx.stroke();
    ctx.fillStyle = isNight ? '#FDE68A' : '#FFF7E0';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(90, 300, 12, 10, 3);
    ctx.fill();
    ctx.stroke();
    if (isNight) {
      const glow = ctx.createRadialGradient(96, 305, 2, 96, 305, 34);
      glow.addColorStop(0, 'rgba(255, 210, 130, 0.4)');
      glow.addColorStop(1, 'rgba(255, 210, 130, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(96, 305, 34, 0, Math.PI * 2);
      ctx.fill();
    }

    // Postbox on the right corner
    ctx.fillStyle = isNight ? '#7A2A2A' : '#C2432F';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(sceneW - 96, 360, 16, 26, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFF3D4';
    ctx.fillRect(sceneW - 94, 366, 12, 3);
    ctx.fillRect(sceneW - 94, 372, 8, 2);

    // Bicycle parked by the crossing
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(318, 500, 11, 0, Math.PI * 2);
    ctx.arc(286, 500, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(318, 500);
    ctx.lineTo(302, 484);
    ctx.lineTo(286, 500);
    ctx.moveTo(302, 484);
    ctx.lineTo(306, 472);
    ctx.stroke();

    // Distant pedestrians on the far street
    this.drawNeighborCharacter(ctx, 158, 292, 'programmer', 0.26, false, 0);
    this.drawNeighborCharacter(ctx, 214, 300, 'auntie_lin', 0.24, false, 0);

    // ---------- BUNTING / WIRES ----------
    const bunting = (y1: number, y2: number, sag: number, phase: number) => {
      const cxp = sceneW * 0.5;
      const cyp = (y1 + y2) / 2 + sag;
      ctx.strokeStyle = isNight ? 'rgba(30,24,44,0.9)' : 'rgba(80,52,32,0.55)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(minX, y1);
      ctx.quadraticCurveTo(cxp, cyp, maxX, y2);
      ctx.stroke();
      const colors = isNight
        ? ['#C24343', '#D9A441', '#3E7F8C', '#6E9A58']
        : ['#E2573F', '#F3C14B', '#4FA3B8', '#7DBA6A'];
      for (let i = 0; i < 15; i++) {
        const t = (i + 0.5) / 15;
        const mt = 1 - t;
        const bx = mt * mt * minX + 2 * mt * t * cxp + t * t * maxX;
        const by = mt * mt * y1 + 2 * mt * t * cyp + t * t * y2;
        ctx.beginPath();
        ctx.moveTo(bx - 6, by);
        ctx.lineTo(bx + 6, by);
        ctx.lineTo(bx, by + 13);
        ctx.closePath();
        ctx.fillStyle = colors[(i + phase) % colors.length];
        ctx.fill();
        ctx.strokeStyle = OUT;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    };
    bunting(168, 184, 20, 0);
    bunting(204, 218, 16, 2);

    // Wires & birds
    ctx.strokeStyle = isNight ? 'rgba(28,22,44,0.7)' : 'rgba(58,38,24,0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(minX, 128);
    ctx.quadraticCurveTo(96, 150, 188, 134);
    ctx.quadraticCurveTo(280, 118, maxX, 132);
    ctx.stroke();
    ctx.fillStyle = isNight ? 'rgba(20,16,34,0.9)' : 'rgba(58,38,24,0.8)';
    [0.32, 0.56].forEach((t) => {
      const bx = sceneW * t;
      const by = 134 + Math.sin(t * Math.PI) * 8;
      ctx.beginPath();
      ctx.arc(bx, by - 4, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(20,16,34,0.9)' : 'rgba(58,38,24,0.8)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(bx - 5, by - 7);
      ctx.quadraticCurveTo(bx - 2, by - 10, bx, by - 7);
      ctx.moveTo(bx, by - 7);
      ctx.quadraticCurveTo(bx + 2, by - 10, bx + 5, by - 7);
      ctx.stroke();
    });

    ctx.restore(); // end scale/leftPad/sceneShift transform
    ctx.restore();
    void uiX;
  }

  /**
   * Lighting pass: sun shafts, warm/cool grade, contact shadows, grain and vignette.
   * Static, baked into the lobby cache.
   */
  private static paintLobbyLighting(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    isNight: boolean
  ): void {
    const sf = viewportAdapter.scaleFactor;
    const leftPad = (w / sf - 375) * 0.5;
    const sceneShift = Math.max(0, (h / sf - 667) * 0.24);
    ctx.save();
    // Sun shafts
    const sunX = (leftPad + 206) * sf;
    for (let i = 0; i < 4; i++) {
      const spread = (12 + i * 22) * sf;
      ctx.beginPath();
      ctx.moveTo(sunX - spread * 0.3, (100 + sceneShift * 0.6) * sf);
      ctx.lineTo(sunX + spread * 0.3, (100 + sceneShift * 0.6) * sf);
      ctx.lineTo(sunX + (130 + i * 46) * sf, h);
      ctx.lineTo(sunX - (70 + i * 26) * sf, h);
      ctx.closePath();
      ctx.fillStyle = isNight
        ? 'rgba(255, 170, 110, 0.035)'
        : `rgba(255, 250, 220, ${0.05 - i * 0.008})`;
      ctx.fill();
    }

    // Warm top / cool bottom grade
    const warm = ctx.createLinearGradient(0, 0, 0, h * 0.55);
    warm.addColorStop(0, isNight ? 'rgba(255, 160, 100, 0.07)' : 'rgba(255, 214, 150, 0.09)');
    warm.addColorStop(1, 'rgba(255, 214, 150, 0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, w, h * 0.55);

    const cool = ctx.createLinearGradient(0, h * 0.45, 0, h);
    cool.addColorStop(0, 'rgba(30, 50, 80, 0)');
    cool.addColorStop(1, isNight ? 'rgba(20, 25, 60, 0.16)' : 'rgba(30, 50, 80, 0.08)');
    ctx.fillStyle = cool;
    ctx.fillRect(0, h * 0.45, w, h * 0.55);

    // Hero / tower cast shadow (sun from upper right -> shadow falls lower-left)
    ctx.fillStyle = isNight ? 'rgba(8, 6, 16, 0.32)' : 'rgba(60, 36, 20, 0.2)';
    ctx.beginPath();
    ctx.moveTo((leftPad + 168) * sf, (438 + sceneShift) * sf);
    ctx.lineTo((leftPad + 232) * sf, (438 + sceneShift) * sf);
    ctx.lineTo((leftPad + 196) * sf, (520 + sceneShift) * sf);
    ctx.lineTo((leftPad + 64) * sf, (522 + sceneShift) * sf);
    ctx.closePath();
    ctx.fill();

    // Warm rim behind the hero
    const rim = ctx.createRadialGradient(
      (leftPad + 238) * sf,
      (356 + sceneShift) * sf,
      20 * sf,
      (leftPad + 238) * sf,
      (356 + sceneShift) * sf,
      180 * sf
    );
    rim.addColorStop(0, isNight ? 'rgba(255, 180, 110, 0.12)' : 'rgba(255, 240, 190, 0.16)');
    rim.addColorStop(1, 'rgba(255, 240, 190, 0)');
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, w, h);

    // Paper grain (deterministic)
    ctx.fillStyle = isNight ? 'rgba(255, 240, 210, 0.025)' : 'rgba(90, 60, 40, 0.025)';
    for (let i = 0; i < 260; i++) {
      const gx = (i * 53 + 11) % w;
      const gy = (i * 97 + 31) % h;
      ctx.fillRect(gx, gy, 1, 1);
    }

    // Vignette
    const vigR = Math.max(w * 0.65, h * 0.62);
    const vig = ctx.createRadialGradient(w * 0.5, h * 0.48, 170 * sf, w * 0.5, h * 0.48, vigR);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, isNight ? 'rgba(8, 6, 18, 0.42)' : 'rgba(52, 30, 16, 0.22)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    ctx.restore();
  }

  /**
   * Animated cloth banners hanging at the edges of the hero stage. Drawn per-frame so
   * the fabric sways and the tassels swing without re-baking the whole scene.
   */
  public static drawLobbyBanners(
    ctx: CanvasRenderingContext2D,
    time: number,
    isNight: boolean,
    w: number = viewportAdapter.width,
    h: number = viewportAdapter.height
  ): void {
    const sf = viewportAdapter.scaleFactor;
    const leftPad = (w / sf - 375) * 0.5;
    const sceneShift = Math.max(0, (h / sf - 667) * 0.24);
    ctx.save();
    ctx.scale(sf, sf);
    ctx.translate(leftPad, sceneShift);

    // Positioned cleanly on the 2F beam well above "老街茶馆" (y=328) & "快递驿站" (y=322)
    const banners = [
      { x: 64, y: 226, w: 18, h: 46, text: '老街', color: isNight ? '#8C2B2B' : '#C2432F', phase: 0 },
      { x: 375 - 64, y: 230, w: 18, h: 46, text: '快递', color: isNight ? '#22564A' : '#2F7A5A', phase: 1.4 },
    ];
    const OUT = '#3A2111';
    for (const b of banners) {
      const sway = Math.sin(time * 1.35 + b.phase) * 0.065;
      const bottomWave = Math.sin(time * 1.8 + b.phase + 0.8) * 2.2;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(sway);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Wooden rod
      ctx.fillStyle = '#6B4226';
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(-b.w / 2 - 4, -5, b.w + 8, 4, 2);
      ctx.fill();
      ctx.stroke();

      // Cloth body with a gently waving hem
      ctx.beginPath();
      ctx.moveTo(-b.w / 2, 0);
      ctx.lineTo(b.w / 2, 0);
      ctx.lineTo(b.w / 2, b.h);
      ctx.quadraticCurveTo(0, b.h + 5 + bottomWave, -b.w / 2, b.h);
      ctx.closePath();
      ctx.fillStyle = b.color;
      ctx.fill();
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Fabric highlight + fold
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255, 240, 210, 0.18)';
      ctx.beginPath();
      ctx.moveTo(-b.w / 2 + 3, 0);
      ctx.lineTo(-b.w / 2 + 7, 0);
      ctx.lineTo(-b.w / 2 + 7, b.h);
      ctx.lineTo(-b.w / 2 + 3, b.h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
      ctx.beginPath();
      ctx.moveTo(b.w / 2 - 5, 0);
      ctx.lineTo(b.w / 2, 0);
      ctx.lineTo(b.w / 2, b.h);
      ctx.lineTo(b.w / 2 - 5, b.h);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Vertical cloth text
      ctx.fillStyle = isNight ? '#FFE9B8' : '#FFF3D4';
      ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const step = (b.h - 16) / Math.max(1, b.text.length - 1);
      for (let i = 0; i < b.text.length; i++) {
        ResourceManager.drawText(ctx, b.text[i], 0, 11 + i * step);
      }

      // Tassel
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, b.h);
      ctx.lineTo(0, b.h + 7);
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(0, b.h + 8, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private static paintSideBuildings(ctx: CanvasRenderingContext2D, w: number, h: number, isNight: boolean): void {
    const outline = '#3A2111';
    const sf = viewportAdapter.scaleFactor;
    const rw = w / sf;
    const dy = Math.round(Math.max(0, h / sf - 667) * 0.26 * sf);
    ctx.save();
    ctx.translate(0, dy);
    ctx.scale(sf, sf);
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';

    // --- LEFT FOREGROUND 2-STORY SHOPFRONT ---
    ctx.fillStyle = isNight ? '#5C4A68' : '#EDE1CF';
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(108, 96);
    ctx.lineTo(108, 368);
    ctx.lineTo(0, 448);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Hard cel wall shade band on lower section
    ctx.fillStyle = isNight ? 'rgba(28, 22, 40, 0.25)' : 'rgba(130, 95, 65, 0.12)';
    ctx.beginPath();
    ctx.moveTo(0, 260);
    ctx.lineTo(108, 285);
    ctx.lineTo(108, 368);
    ctx.lineTo(0, 448);
    ctx.closePath();
    ctx.fill();

    // 2nd Floor Carved Wooden Lattice Window & Balcony
    ctx.fillStyle = isNight ? '#3C2A3B' : '#8E5A35';
    ctx.beginPath();
    ctx.moveTo(14, 42);
    ctx.lineTo(88, 96);
    ctx.lineTo(88, 184);
    ctx.lineTo(14, 154);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isNight ? '#FBBF24' : '#B97E49';
    ctx.beginPath();
    ctx.moveTo(24, 60);
    ctx.lineTo(78, 102);
    ctx.lineTo(78, 162);
    ctx.lineTo(24, 138);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Lattice mullions
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(51, 81);
    ctx.lineTo(51, 150);
    ctx.moveTo(24, 98);
    ctx.lineTo(78, 130);
    ctx.stroke();
    ctx.lineWidth = 2.4;

    // 1st Floor Chinese Grey-Tiled Sloped Eave Roof
    ctx.fillStyle = isNight ? '#30324A' : '#4E4C52';
    ctx.beginPath();
    ctx.moveTo(0, 172);
    ctx.lineTo(122, 222);
    ctx.lineTo(96, 250);
    ctx.lineTo(0, 212);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crisp tile ribs
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1.5;
    for (let i = 1; i < 9; i++) {
      const rx = i * 13;
      ctx.beginPath();
      ctx.moveTo(rx, 174 + i * 5.8);
      ctx.lineTo(rx - 15, 212 + i * 4.8);
      ctx.stroke();
    }

    // Ground floor wooden doorway & Guochao shop plaque
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.4;
    ctx.fillStyle = isNight ? '#9A4815' : '#C98A52';
    ctx.beginPath();
    ctx.moveTo(28, 252);
    ctx.lineTo(94, 272);
    ctx.lineTo(94, 372);
    ctx.lineTo(28, 398);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Warm interior doorway glow
    ctx.fillStyle = isNight ? '#FDBA74' : '#FFE8B6';
    ctx.beginPath();
    ctx.moveTo(42, 274);
    ctx.lineTo(80, 286);
    ctx.lineTo(80, 368);
    ctx.lineTo(42, 382);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Left Shop Signboard ("小吃" / "茶馆")
    ctx.fillStyle = isNight ? '#EA580C' : '#F59E0B';
    ctx.beginPath();
    ctx.roundRect(102, 168, 20, 52, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3A2111';
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '茶', 112, 188);
    ResourceManager.drawText(ctx, '铺', 112, 206);

    // Deeper receding left shopfronts
    ctx.fillStyle = isNight ? '#4A3C5A' : '#E0C7A8';
    ctx.beginPath();
    ctx.moveTo(108, 118);
    ctx.lineTo(156, 172);
    ctx.lineTo(156, 294);
    ctx.lineTo(108, 354);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // --- RIGHT FOREGROUND SHOPFRONTS ---
    ctx.fillStyle = isNight ? '#544261' : '#E8D5BD';
    ctx.beginPath();
    ctx.moveTo(rw, 36);
    ctx.lineTo(rw - 92, 118);
    ctx.lineTo(rw - 92, 360);
    ctx.lineTo(rw, 434);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Right 2nd floor window
    ctx.fillStyle = isNight ? '#FDBA74' : '#A86E42';
    ctx.beginPath();
    ctx.moveTo(rw - 76, 134);
    ctx.lineTo(rw - 22, 92);
    ctx.lineTo(rw - 22, 166);
    ctx.lineTo(rw - 76, 192);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Right grey tiled eave overhang
    ctx.fillStyle = isNight ? '#30324A' : '#4E4C52';
    ctx.beginPath();
    ctx.moveTo(rw, 198);
    ctx.lineTo(rw - 106, 240);
    ctx.lineTo(rw - 86, 262);
    ctx.lineTo(rw, 232);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Striped shop awning on right
    ctx.fillStyle = isNight ? '#EC4899' : '#F97316';
    ctx.beginPath();
    ctx.moveTo(rw, 250);
    ctx.lineTo(rw - 88, 270);
    ctx.lineTo(rw - 78, 292);
    ctx.lineTo(rw, 278);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Deeper right receding building
    ctx.fillStyle = isNight ? '#463854' : '#D9BE9E';
    ctx.beginPath();
    ctx.moveTo(rw - 92, 132);
    ctx.lineTo(rw - 148, 178);
    ctx.lineTo(rw - 148, 294);
    ctx.lineTo(rw - 92, 344);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Hanging Crimson Guochao Lanterns
    const lanterns = [
      { x: 54, y: 118, r: 13 },
      { x: 96, y: 152, r: 9.5 },
      { x: 64, y: 278, r: 11 },
      { x: rw - 42, y: 184, r: 12 },
      { x: rw - 34, y: 282, r: 13 },
      { x: rw - 98, y: 214, r: 9 },
    ];
    for (const l of lanterns) {
      this.drawLantern(ctx, l.x, l.y, l.r, isNight);
    }

    // Potted greenery on windowsills & steps
    this.drawPottedPlant(ctx, 18, 165, 0.85);
    this.drawPottedPlant(ctx, rw - 30, 345, 0.92);
    ctx.restore();
  }

  public static drawLantern(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, glowing: boolean): void {
    const outline = '#3A2111';
    ctx.save();
    if (glowing) {
      const glow = ctx.createRadialGradient(x, y, 2, x, y, r * 2.6);
      glow.addColorStop(0, 'rgba(255, 110, 60, 0.62)');
      glow.addColorStop(1, 'rgba(255, 110, 60, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, r * 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hanging cord
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.48);
    ctx.lineTo(x, y - r);
    ctx.stroke();

    // Crimson lantern body with cel shadow band
    ctx.fillStyle = '#E03B2A';
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.84, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(130, 20, 12, 0.35)';
    ctx.fillRect(x - r, y + r * 0.15, r * 2, r);
    ctx.fillStyle = 'rgba(255, 220, 180, 0.36)';
    ctx.beginPath();
    ctx.ellipse(x - r * 0.35, y - r * 0.25, r * 0.24, r * 0.42, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = outline;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.84, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Lantern vertical ribs
    ctx.strokeStyle = 'rgba(58, 33, 17, 0.38)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.48, r * 0.84, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Gold top & bottom caps + crimson tassel
    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.4;
    ctx.fillRect(x - r * 0.36, y - r * 0.94, r * 0.72, r * 0.24);
    ctx.strokeRect(x - r * 0.36, y - r * 0.94, r * 0.72, r * 0.24);
    ctx.fillRect(x - r * 0.36, y + r * 0.72, r * 0.72, r * 0.24);
    ctx.strokeRect(x - r * 0.36, y + r * 0.72, r * 0.72, r * 0.24);

    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x, y + r * 0.96);
    ctx.lineTo(x, y + r * 1.48);
    ctx.stroke();
    ctx.restore();
  }

  private static drawPottedPlant(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;

    // Leaves
    ctx.fillStyle = '#5FA743';
    ctx.beginPath();
    ctx.arc(0, -10, 10, 0, Math.PI * 2);
    ctx.arc(-8, -7, 7, 0, Math.PI * 2);
    ctx.arc(8, -7, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Terracotta pot
    ctx.fillStyle = '#B86442';
    ctx.beginPath();
    ctx.moveTo(-10, -2);
    ctx.lineTo(10, -2);
    ctx.lineTo(8, 12);
    ctx.lineTo(-8, 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Draws the remastered Lobby Hero composition: cel-shaded 2.5D retro scooter loaded high
   * with colorful parcels + the adorable 2.5-head-tall Guochao courier protagonist standing beside it.
   */
  public static drawLobbyHero(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    time: number,
    vehicleColor: string,
    accentColor: string,
    vehicleId: string = 'v0',
    boxId: string = 'b0',
    accessoryId: string = 'a0'
  ): void {
    const outline = '#3A2111';
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const breathe = Math.sin(time * 3.0) * 1.6;
    const squashY = 1 + Math.sin(time * 3.0) * 0.025;
    const squashX = 1 - Math.sin(time * 3.0) * 0.018;
    const parcelWobble = Math.sin(time * 2.2) * 1.5;

    const isTrike = vehicleId === 'v4';
    const isTruck = vehicleId === 'v5';
    const isFlagship = vehicleId === 'v6';

    // Soft bright radial contrast halo behind protagonist + vehicle so hero stays visual center
    const haloRadius = isTruck ? 156 : isTrike ? 148 : 138;
    const heroHalo = ctx.createRadialGradient(-4, -10, 12, -4, -10, haloRadius);
    heroHalo.addColorStop(0, 'rgba(255, 246, 156, 0.42)');
    heroHalo.addColorStop(0.55, 'rgba(255, 232, 51, 0.14)');
    heroHalo.addColorStop(1, 'rgba(255, 232, 51, 0)');
    ctx.fillStyle = heroHalo;
    ctx.beginPath();
    ctx.arc(-4, -10, haloRadius, 0, Math.PI * 2);
    ctx.fill();

    // Ground contact shadow under vehicle & protagonist
    ctx.fillStyle = 'rgba(58, 33, 17, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-2, 54, isTruck ? 116 : isTrike ? 106 : 94, isTruck ? 20 : 18, 0, 0, Math.PI * 2);
    ctx.fill();

    const drawCargoPile = (pileX: number, pileY: number, pileScale: number = 1, includeFanCrate: boolean = false) => {
      ctx.save();
      ctx.translate(pileX, pileY);
      ctx.scale(pileScale, pileScale);
      ctx.rotate((parcelWobble * Math.PI) / 180);

      // Box Upgrade b2 / b3: Heavy-duty wide aluminum platform
      if (boxId === 'b2' || boxId === 'b3') {
        ctx.fillStyle = '#94A3B8';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2;
        ctx.fillRect(-48, 6, 76, 5);
        ctx.strokeRect(-48, 6, 76, 5);
        if (boxId === 'b3') {
          ctx.fillStyle = '#FACC15';
          ctx.fillRect(-46, 7, 72, 2);
        }
      }

      // Peeking guitar neck behind stack
      ctx.save();
      ctx.translate(-26, -32);
      ctx.rotate(-0.62);
      ctx.fillStyle = '#8B5A2B';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.2;
      ctx.fillRect(-3, -38, 6, 36);
      ctx.strokeRect(-3, -38, 6, 36);
      ctx.fillStyle = '#5A3618';
      ctx.beginPath();
      ctx.roundRect(-5, -46, 10, 10, 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (includeFanCrate) {
        // Bulky Floor Fan appliance box packed neatly inside trike/truck cargo bed
        this.drawMiniStackedBox(ctx, -38, -22, 32, 30, '#CBD5E1', -0.04);
        ctx.fillStyle = '#7DD3FC';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(-22, -7, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      this.drawMiniStackedBox(ctx, -28, -14, 34, 24, '#79C76B', -0.05);
      this.drawMiniStackedBox(ctx, 2, -18, 30, 26, '#F29F4B', 0.08);
      // Pink fragile cake box with strawberry ribbon dot
      this.drawMiniStackedBox(ctx, -18, -36, 38, 24, '#F47E96', -0.08);
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.arc(0, -25, 3, 0, Math.PI * 2);
      ctx.arc(5, -25, 3, 0, Math.PI * 2);
      ctx.fill();

      this.drawMiniStackedBox(ctx, -44, -34, 26, 22, '#B684E6', -0.22);
      this.drawMiniStackedBox(ctx, 6, -48, 30, 24, '#6DB7EB', 0.14);
      this.drawMiniStackedBox(ctx, -20, -64, 28, 22, '#F7D25C', 0.12);

      // Accessory Upgrade a1 / a3: Silver Thermal Foil Insulation Blanket + Blue Tape
      if (accessoryId === 'a1' || accessoryId === 'a3') {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-30, -12, 38, 22, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0284C7';
        ctx.fillRect(-28, -4, 34, 4);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, '保鲜', -11, 6);
      }

      // Accessory Upgrade a2 / a3: Translucent Bubble Wrap Corner Cushions
      if (accessoryId === 'a2' || accessoryId === 'a3') {
        ctx.fillStyle = 'rgba(236, 253, 245, 0.82)';
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-22, -38, 14, 14, 3);
        ctx.roundRect(14, -38, 10, 14, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#34D399';
        ctx.beginPath();
        ctx.arc(-16, -32, 2, 0, Math.PI * 2);
        ctx.arc(-11, -30, 1.8, 0, Math.PI * 2);
        ctx.arc(19, -32, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Accessory Upgrade a3: Flashing Amber Warning Beacon Light atop Cargo Stack
      if (accessoryId === 'a3') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(-22, -72, 4, 10);
        const strobeAlpha = 0.5 + Math.sin(time * 12) * 0.45;
        ctx.fillStyle = `rgba(245, 158, 11, ${strobeAlpha * 0.4})`;
        ctx.beginPath();
        ctx.arc(-20, -75, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#F59E0B';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(-24, -78, 8, 8, 3);
        ctx.fill();
        ctx.stroke();
      }

      // Bungee cords securing the comedic pile
      ctx.strokeStyle = '#2F6843';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-18, 8);
      ctx.lineTo(-10, -56);
      ctx.moveTo(18, 8);
      ctx.lineTo(14, -44);
      ctx.stroke();
      ctx.restore();
    };

    // --- 1. Parked Cel-Shaded Vehicle (Scooter / Trike / Mini-Truck) ---
    if (isTruck) {
      // === v5 微型小货车 (2.5D Guochao Retro-Cute Kei Cargo Truck) ===
      ctx.save();
      ctx.translate(-32, 18);

      // Far-side wheel peeks subtly under chassis for 2.5D depth
      ctx.fillStyle = '#1E2028';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(-38, 25, 14, 0, Math.PI * 2);
      ctx.arc(28, 25, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Cargo stacked inside the open rear truck bed (drawn before outer drop-side wall!)
      drawCargoPile(26, -12, 0.88, true);

      // Steel under-chassis frame & mudflaps
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-52, 10, 106, 12, 4);
      ctx.fill();
      ctx.stroke();

      // Rear Cargo Bed (ribbed drop-side box with cream top rim & accent stripe)
      ctx.fillStyle = vehicleColor;
      ctx.beginPath();
      ctx.roundRect(-6, -18, 62, 32, 5);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(58, 33, 17, 0.20)';
      ctx.fillRect(-6, 4, 62, 12);
      ctx.fillStyle = accentColor;
      ctx.fillRect(-6, -6, 62, 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(-4, -17, 58, 4);
      ctx.restore();
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(-6, -18, 62, 32, 5);
      ctx.stroke();

      // Ribbed vertical cargo panel posts + corner latch
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.8;
      for (const rx of [10, 26, 42]) {
        ctx.beginPath();
        ctx.moveTo(rx, -16);
        ctx.lineTo(rx, 12);
        ctx.stroke();
      }
      // Tail lamp bar on rear edge
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.roundRect(50, -4, 6, 10, 2);
      ctx.fill();
      ctx.stroke();

      // Forward-Control Cute Kei-Truck Cab (two-tone cream roof + vehicleColor lower body)
      ctx.fillStyle = vehicleColor;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(-54, 14);
      ctx.lineTo(-54, -8);
      ctx.quadraticCurveTo(-53, -36, -34, -40);
      ctx.lineTo(-8, -40);
      ctx.quadraticCurveTo(-4, -40, -4, -34);
      ctx.lineTo(-4, 14);
      ctx.closePath();
      ctx.fill();
      ctx.save();
      ctx.clip();
      // Cream upper cab half
      ctx.fillStyle = '#FFFDF2';
      ctx.fillRect(-56, -42, 54, 28);
      // Lower shadow band
      ctx.fillStyle = 'rgba(58, 33, 17, 0.18)';
      ctx.fillRect(-56, 6, 54, 10);
      // Accent beltline
      ctx.fillStyle = accentColor;
      ctx.fillRect(-56, -14, 54, 6);
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(-54, 14);
      ctx.lineTo(-54, -8);
      ctx.quadraticCurveTo(-53, -36, -34, -40);
      ctx.lineTo(-8, -40);
      ctx.quadraticCurveTo(-4, -40, -4, -34);
      ctx.lineTo(-4, 14);
      ctx.closePath();
      ctx.stroke();

      // Front panoramic windshield & side cab window
      ctx.fillStyle = '#BAE6FD';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-50, -15);
      ctx.quadraticCurveTo(-48, -32, -35, -35);
      ctx.lineTo(-34, -15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(-30, -34, 21, 18, 4);
      ctx.fill();
      ctx.stroke();
      // Glass shine streaks
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-26, -30);
      ctx.lineTo(-19, -20);
      ctx.moveTo(-45, -28);
      ctx.lineTo(-40, -20);
      ctx.stroke();

      // Side mirror & cab door badge
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-42, -20);
      ctx.lineTo(-51, -24);
      ctx.stroke();
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.roundRect(-55, -28, 6, 8, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFE833';
      ctx.beginPath();
      ctx.arc(-19, -1, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Front bumper + glowing round headlight + mini plate
      ctx.fillStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.roundRect(-58, 7, 13, 8, 3);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFBEA';
      ctx.beginPath();
      ctx.arc(-51, -4, 6.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(-52.5, -6, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Foreground front & rear truck tires with wheel wells & alloy rims
      for (const wx of [-36, 30]) {
        ctx.fillStyle = '#2A2D36';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(wx, 24, 15.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.arc(wx, 24, 7.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.arc(wx, 24, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (isTrike) {
      // === v4 老街三轮车 (2.5D Guochao Electric Cargo Trike) ===
      ctx.save();
      ctx.translate(-34, 18);

      // Far-side rear wheel + axle behind cargo bed for unmistakable 3-wheel stance
      ctx.fillStyle = '#1F232B';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(16, 17, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rear steel axle beam
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(16, 17);
      ctx.lineTo(36, 22);
      ctx.stroke();

      // Overflowing parcels packed inside the trike cargo bed
      drawCargoPile(20, -14, 0.88, true);

      // Slatted Open Trike Cargo Bed (车斗)
      ctx.fillStyle = vehicleColor;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(-2, -14, 52, 26, 5);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(58, 33, 17, 0.2)';
      ctx.fillRect(-2, 2, 52, 12);
      ctx.fillStyle = accentColor;
      ctx.fillRect(-2, -14, 52, 6);
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(-2, -14, 52, 26, 5);
      ctx.stroke();

      // Cargo bed vertical ribs & rear safety reflector
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.8;
      for (const sx of [11, 24, 37]) {
        ctx.beginPath();
        ctx.moveTo(sx, -8);
        ctx.lineTo(sx, 11);
        ctx.stroke();
      }
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.roundRect(45, -3, 6, 8, 2);
      ctx.fill();
      ctx.stroke();

      // Foreground rear wheel + fender
      ctx.fillStyle = '#2A2D36';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(34, 22, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#B8C1CC';
      ctx.beginPath();
      ctx.arc(34, 22, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rider saddle & step-through frame linking front fork to cargo bed
      ctx.fillStyle = vehicleColor;
      ctx.beginPath();
      ctx.roundRect(-36, 10, 42, 11, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#4B3A32';
      ctx.beginPath();
      ctx.roundRect(-14, -9, 22, 11, 5);
      ctx.fill();
      ctx.stroke();

      // Front wheel, fender & curved cowl
      ctx.fillStyle = '#2A2D36';
      ctx.beginPath();
      ctx.arc(-38, 24, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#B8C1CC';
      ctx.beginPath();
      ctx.arc(-38, 24, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = vehicleColor;
      ctx.beginPath();
      ctx.arc(-38, 20, 19, Math.PI * 0.95, Math.PI * 1.9);
      ctx.lineTo(-22, 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(-44, -26, 21, 41, 9);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath();
      ctx.roundRect(-40, -20, 6, 22, 3);
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(-44, -26, 21, 41, 9);
      ctx.stroke();

      // Headlight + handlebars + mirror
      ctx.fillStyle = '#FFFBEA';
      ctx.beginPath();
      ctx.arc(-42, -16, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(-44, -18.5, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = outline;
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(-38, -28);
      ctx.lineTo(-24, -32);
      ctx.stroke();
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-30, -31);
      ctx.lineTo(-28, -44);
      ctx.stroke();
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(-27, -47, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    } else {
      // === Scooters (v0, v1, v2, v3, v6 十五街坊·联名款) ===
      ctx.save();
      ctx.translate(-34, 18);

      // Rear tire & alloy hub
      ctx.fillStyle = '#2A2D36';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(36, 22, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isFlagship ? '#FDE047' : '#B8C1CC';
      ctx.beginPath();
      ctx.arc(36, 22, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Vehicle Upgrade v2 / v3 / v6: Heavy-duty rear spring shock absorber coil
      if (vehicleId === 'v2' || vehicleId === 'v3' || isFlagship) {
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(34, 10);
        ctx.lineTo(26, -2);
        ctx.stroke();
        ctx.strokeStyle = isFlagship ? '#EF4444' : '#FACC15';
        ctx.lineWidth = 3;
        for (let s = 0; s < 4; s++) {
          ctx.beginPath();
          ctx.moveTo(32 - s * 2, 8 - s * 3);
          ctx.lineTo(36 - s * 2, 6 - s * 3);
          ctx.stroke();
        }
      }

      // Vehicle Upgrade v3 / v6: Chrome Exhaust (& Racing Flame on v3)
      if (vehicleId === 'v3' || isFlagship) {
        ctx.fillStyle = isFlagship ? '#F59E0B' : '#64748B';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(46, 20, 14, 6, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(57, 21, 3, 4);
        if (vehicleId === 'v3') {
          const flameW = 4 + Math.sin(time * 25) * 2.5;
          ctx.fillStyle = '#F97316';
          ctx.beginPath();
          ctx.moveTo(60, 21);
          ctx.lineTo(60 + flameW, 23);
          ctx.lineTo(60, 25);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Overflowing Stacked Colorful Parcels on rear rack
      drawCargoPile(12, -16, 1, false);

      // Rear Carbon / Flagship Spoiler Wing (v3 / v6)
      if (vehicleId === 'v3' || isFlagship) {
        ctx.fillStyle = isFlagship ? '#B91C1C' : '#1E293B';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(34, -18);
        ctx.lineTo(58, -30);
        ctx.lineTo(56, -24);
        ctx.lineTo(36, -14);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Scooter rear body with cel shadow band
      ctx.fillStyle = vehicleColor;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(26, 8, 28, 17, -0.15, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(58, 33, 17, 0.18)';
      ctx.fillRect(-4, 10, 62, 20);
      if (isFlagship) {
        ctx.fillStyle = '#B91C1C';
        ctx.fillRect(4, 3, 46, 5);
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath();
      ctx.ellipse(24, -1, 16, 4, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.ellipse(26, 8, 28, 17, -0.15, 0, Math.PI * 2);
      ctx.stroke();

      // Sculpted dark leather seat
      ctx.fillStyle = isFlagship ? '#7C2D12' : '#4B3A32';
      ctx.beginPath();
      ctx.roundRect(-2, -10, 32, 13, 6);
      ctx.fill();
      ctx.stroke();

      // Floorboard
      ctx.fillStyle = vehicleColor;
      ctx.beginPath();
      ctx.roundRect(-36, 10, 46, 12, 6);
      ctx.fill();
      ctx.stroke();

      // Front wheel
      ctx.fillStyle = '#2A2D36';
      ctx.beginPath();
      ctx.arc(-36, 24, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isFlagship ? '#FDE047' : '#B8C1CC';
      ctx.beginPath();
      ctx.arc(-36, 24, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Front fender & shield with cel highlight
      ctx.fillStyle = vehicleColor;
      ctx.beginPath();
      ctx.arc(-36, 20, 20, Math.PI * 0.95, Math.PI * 1.9);
      ctx.lineTo(-20, 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(-42, -26, 22, 42, 10);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath();
      ctx.roundRect(-38, -20, 6, 24, 3);
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(-42, -26, 22, 42, 10);
      ctx.stroke();

      // Commemorative "15" Gold Shield Plaque for v6
      if (isFlagship) {
        ctx.fillStyle = '#FEF08A';
        ctx.strokeStyle = '#B91C1C';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-40, -5, 16, 12, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '15', -32, 1.5);
      }

      // Front handlebar hook parcels (v2, v3, v6)
      if (vehicleId === 'v2' || vehicleId === 'v3' || isFlagship) {
        const hookSwing = Math.sin(time * 3.4) * 0.08;
        ctx.save();
        ctx.translate(-35, -1);
        ctx.rotate(hookSwing);
        ctx.fillStyle = '#38BDF8';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-5, 0, 10, 11, 2.5);
        ctx.fill();
        ctx.stroke();
        if (isFlagship) {
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.roundRect(2, 3, 9, 9, 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }

      // Headlight & amber turn signal
      ctx.fillStyle = '#FFFBEA';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(-40, -16, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(-42, -19, 3, 0, Math.PI * 2);
      ctx.fill();

      // Twin handlebars & round rearview mirror
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(-36, -28);
      ctx.lineTo(-22, -32);
      ctx.stroke();
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-28, -31);
      ctx.lineTo(-26, -44);
      ctx.stroke();
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(-25, -47, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Vehicle Upgrade v1 / v3 / v6: Aerodynamic Transparent Windshield Screen
      if (vehicleId === 'v1' || vehicleId === 'v3' || isFlagship) {
        ctx.fillStyle = isFlagship ? 'rgba(254, 240, 138, 0.45)' : 'rgba(186, 230, 253, 0.45)';
        ctx.strokeStyle = isFlagship ? '#F59E0B' : '#38BDF8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-38, -26);
        ctx.quadraticCurveTo(-44, -48, -32, -54);
        ctx.lineTo(-22, -48);
        ctx.quadraticCurveTo(-26, -32, -26, -26);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-35, -30);
        ctx.lineTo(-30, -50);
        ctx.stroke();
      }

      ctx.restore();
    }

    // --- 2. Standing 2.5-Head Guochao Courier Protagonist ---
    ctx.save();
    ctx.translate(isTruck ? 62 : isTrike ? 56 : 46, 12);

    // Legs (cuffed jeans with cel knee shading)
    ctx.fillStyle = '#3B6E9C';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(-17, 12, 14, 28, 4);
    ctx.roundRect(3, 12, 14, 28, 4);
    ctx.fill();
    ctx.stroke();

    // Rolled denim cuffs
    ctx.fillStyle = '#6A9BC7';
    ctx.fillRect(-18, 33, 16, 5);
    ctx.strokeRect(-18, 33, 16, 5);
    ctx.fillRect(2, 33, 16, 5);
    ctx.strokeRect(2, 33, 16, 5);

    // Orange & white courier sneakers
    ctx.fillStyle = '#EA6A36';
    ctx.beginPath();
    ctx.roundRect(-19, 38, 16, 8, 4);
    ctx.roundRect(3, 38, 16, 8, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.fillRect(-18, 43, 14, 2.5);
    ctx.fillRect(4, 43, 14, 2.5);

    // Torso & Arms on Hips (subtle breathing squash-and-stretch deformation)
    ctx.save();
    ctx.translate(0, breathe);
    ctx.scale(squashX, squashY);

    // Bent forearms tucked on hips + white tee sleeves
    ctx.fillStyle = '#FAD1B2';
    ctx.beginPath();
    ctx.roundRect(-27, -14, 10, 20, 5);
    ctx.roundRect(17, -14, 10, 20, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.roundRect(-25, -22, 11, 13, 4);
    ctx.roundRect(14, -22, 11, 13, 4);
    ctx.fill();
    ctx.stroke();

    // Vivid courier vest with bright yellow yoke & cel shadow
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.roundRect(-18, -24, 36, 38, 8);
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#FFE833';
    ctx.fillRect(-18, -24, 36, 9);
    ctx.fillStyle = 'rgba(58, 33, 17, 0.16)';
    ctx.fillRect(-18, 3, 36, 12);
    ctx.restore();

    ctx.beginPath();
    ctx.roundRect(-18, -24, 36, 38, 8);
    ctx.stroke();

    // Zipper seam & chest patches
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(0, 14);
    ctx.stroke();
    ctx.fillStyle = '#FFE833';
    ctx.fillRect(-13, -13, 8, 6);
    ctx.strokeRect(-13, -13, 8, 6);
    ctx.fillStyle = '#FFFDF7';
    ctx.fillRect(5, -12, 9, 4);

    // Fluttering Scarf gently billowing in the Old Street breeze!
    spriteManager.drawFlutteringScarf(ctx, 0, -24, time, {
      direction: 1,
      speedFactor: 0.42,
      lateralLag: 4,
      scarfColor: '#FF4D1A',
      trimColor: '#FFE833',
      scale: 0.92,
    });

    // Head + Signature High-Luminance Bright Yellow Rounded 3-Stripe Helmet
    ctx.translate(0, -44);

    ctx.fillStyle = '#FFE833';
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, Math.PI * 2);
    ctx.fill();

    // Cel shadow crescent + racing stripes + glossy specular pill inside helmet
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(217, 130, 0, 0.25)';
    ctx.beginPath();
    ctx.arc(6, 5, 29, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFDF2';
    ctx.beginPath();
    ctx.ellipse(0, -21, 7.5, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.ellipse(0, -22, 4.2, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-13, -18, 3.8, 8.5, 0.3, 0, Math.PI * 2);
    ctx.ellipse(13, -18, 3.8, 8.5, -0.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
    ctx.beginPath();
    ctx.ellipse(-14, -18, 6.5, 3.2, -0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, Math.PI * 2);
    ctx.stroke();

    // Face opening
    ctx.fillStyle = '#FAD1B2';
    ctx.beginPath();
    ctx.arc(0, 4, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Brown hair bangs peeking beneath helmet
    ctx.fillStyle = '#543523';
    ctx.beginPath();
    ctx.arc(0, 2, 21, Math.PI * 1.05, Math.PI * 1.95);
    ctx.quadraticCurveTo(6, -4, -2, -2);
    ctx.quadraticCurveTo(-12, -5, -20, -1);
    ctx.fill();

    // Expressive eyes with white catchlights, brows, blush & cheerful smile
    ctx.fillStyle = '#2E1A0F';
    ctx.beginPath();
    ctx.arc(-8, 4.5, 2.8, 0, Math.PI * 2);
    ctx.arc(8, 4.5, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-9, 3.5, 1.0, 0, Math.PI * 2);
    ctx.arc(7, 3.5, 1.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(240, 108, 108, 0.45)';
    ctx.beginPath();
    ctx.ellipse(-13.5, 9.5, 4.2, 2.5, 0, 0, Math.PI * 2);
    ctx.ellipse(13.5, 9.5, 4.2, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 9, 4.8, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    // Chin strap
    ctx.strokeStyle = '#3E2A1E';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(0, 4, 22, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    ctx.restore();
    ctx.restore();

    ctx.restore();
  }

  private static drawMiniStackedBox(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    rot: number
  ): void {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 4);
    ctx.fill();
    ctx.stroke();

    // Tape ribbon
    ctx.fillStyle = 'rgba(255, 240, 180, 0.75)';
    ctx.fillRect(-3, -h / 2, 6, h);
    ctx.strokeRect(-3, -h / 2, 6, h);
    ctx.restore();
  }

  /**
   * Draws the Dynamic Driving Scooter (rear-3/4 view matching reference image 5)
   */
  public static drawDrivingScooter(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    vehicleColor: string,
    accentColor: string,
    leanAngle: number,
    swayOffset: number,
    isAccelerating: boolean,
    isBraking: boolean,
    hornRingProgress: number, // 0..1 when honking
    packedCount: number,
    time: number
  ): void {
    ctx.save();
    ctx.translate(x, y);

    // Expanding horn sound waves
    if (hornRingProgress > 0 && hornRingProgress < 1) {
      const r1 = 25 + hornRingProgress * 90;
      const alpha = Math.max(0, 1 - hornRingProgress);
      ctx.strokeStyle = `rgba(250, 204, 21, ${alpha})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, -18, r1, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.85})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, -18, r1 * 0.72, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }

    // Ground shadow
    ctx.fillStyle = 'rgba(74, 44, 24, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 34, 28, 11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Speed lines / flame trail when accelerating
    if (isAccelerating) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = -1; i <= 1; i += 2) {
        const flicker = Math.sin(time * 35 + i) * 6;
        ctx.beginPath();
        ctx.moveTo(i * 18, 28);
        ctx.lineTo(i * 22, 56 + flicker);
        ctx.stroke();
      }
      ctx.fillStyle = '#FF7D45';
      ctx.beginPath();
      ctx.moveTo(-7, 30);
      ctx.lineTo(0, 48 + Math.random() * 7);
      ctx.lineTo(7, 30);
      ctx.closePath();
      ctx.fill();
    }

    ctx.rotate(leanAngle);

    // Rear tire
    ctx.fillStyle = '#2B2D35';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-8, 18, 16, 20, 6);
    ctx.fill();
    ctx.stroke();

    // Yellow Scooter Body
    ctx.fillStyle = vehicleColor;
    ctx.beginPath();
    ctx.roundRect(-21, -2, 42, 26, 12);
    ctx.fill();
    ctx.stroke();

    // Rear mudguard & tail light
    ctx.fillStyle = isBraking ? '#FF2E2E' : '#D93B2B';
    ctx.beginPath();
    ctx.roundRect(-7, 14, 14, 7, 3);
    ctx.fill();
    ctx.stroke();

    if (isBraking) {
      ctx.fillStyle = 'rgba(255, 60, 60, 0.35)';
      ctx.beginPath();
      ctx.arc(0, 18, 22, 0, Math.PI * 2);
      ctx.fill();
    }

    // Rider leaning forward in front of parcel tower
    ctx.save();
    ctx.translate(0, -14);

    // Jeans & orange vest back
    ctx.fillStyle = '#3C6E9C';
    ctx.beginPath();
    ctx.roundRect(-14, 2, 28, 14, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.roundRect(-15, -18, 30, 22, 8);
    ctx.fill();
    ctx.stroke();

    // Helmet (rear/top view)
    ctx.fillStyle = '#FAF3E6';
    ctx.beginPath();
    ctx.arc(0, -28, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accentColor;
    ctx.fillRect(-5, -45, 10, 26);
    ctx.fillRect(-13, -42, 4, 20);
    ctx.fillRect(9, -42, 4, 20);
    ctx.restore();

    // Swaying Stacked Parcels Tower behind rider!
    const towerCount = Math.max(2, Math.min(6, packedCount || 4));
    ctx.save();
    ctx.translate(swayOffset, -16);
    ctx.rotate((swayOffset * 0.8 * Math.PI) / 180);

    const boxPalette = ['#F29F4B', '#88C87A', '#E8738A', '#6DB7EB', '#B684E6', '#F7D25C'];
    for (let i = 0; i < towerCount; i++) {
      const bw = 34 - (i % 2) * 4;
      const bh = 16;
      const bx = -bw / 2 + Math.sin(i * 1.7) * 5;
      const by = -i * 13;
      this.drawMiniStackedBox(ctx, bx, by, bw, bh, boxPalette[i % boxPalette.length], (i % 2 === 0 ? 1 : -1) * 0.08);
    }

    // Bungee straps holding the stack
    ctx.strokeStyle = '#3B6E4C';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-14, 10);
    ctx.lineTo(-10, -(towerCount - 1) * 13 - 2);
    ctx.moveTo(14, 10);
    ctx.lineTo(10, -(towerCount - 1) * 13 - 2);
    ctx.stroke();

    ctx.restore();
    ctx.restore();
  }

  /**
   * Draws the open Corrugated Cardboard Box for Packing Stage (matching reference image 1).
   */
  public static drawCardboardBox(
    ctx: CanvasRenderingContext2D,
    boxX: number,
    boxY: number,
    cols: number,
    rows: number,
    cellSize: number,
    gap: number,
    isFull: boolean,
    blockedCells: { gx: number; gy: number }[] = []
  ): void {
    const innerW = cols * cellSize + (cols - 1) * gap;
    const innerH = rows * cellSize + (rows - 1) * gap;
    const pad = 14;
    const outerW = innerW + pad * 2;
    const outerH = innerH + pad * 2;

    ctx.save();

    // Box outer drop shadow
    ctx.fillStyle = 'rgba(74, 44, 24, 0.3)';
    ctx.beginPath();
    ctx.roundRect(boxX - pad + 4, boxY - pad + 8, outerW, outerH, 10);
    ctx.fill();

    // Top open cardboard flap
    ctx.fillStyle = '#E4BA87';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(boxX - pad + 2, boxY - pad);
    ctx.lineTo(boxX - pad - 8, boxY - pad - 34);
    ctx.lineTo(boxX + innerW + pad + 8, boxY - pad - 34);
    ctx.lineTo(boxX + innerW + pad - 2, boxY - pad);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Main outer cardboard frame
    ctx.fillStyle = '#D6A36D';
    ctx.beginPath();
    ctx.roundRect(boxX - pad, boxY - pad, outerW, outerH, 8);
    ctx.fill();
    ctx.stroke();

    // Inner recessed corrugated cardboard wall
    ctx.fillStyle = '#9D6C40';
    ctx.fillRect(boxX - 4, boxY - 4, innerW + 8, innerH + 8);
    ctx.strokeRect(boxX - 4, boxY - 4, innerW + 8, innerH + 8);

    // Individual recessed cardboard cells (plus Level 4+ structural corner braces)
    const blockedSet = new Set(blockedCells.map((c) => `${c.gx},${c.gy}`));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = boxX + c * (cellSize + gap);
        const cy = boxY + r * (cellSize + gap);

        if (blockedSet.has(`${c},${r}`)) {
          ctx.fillStyle = '#475569';
          ctx.fillRect(cx, cy, cellSize, cellSize);

          ctx.save();
          ctx.beginPath();
          ctx.rect(cx + 2, cy + 2, cellSize - 4, cellSize - 4);
          ctx.clip();
          ctx.fillStyle = 'rgba(250, 204, 21, 0.36)';
          for (let s = -cellSize; s < cellSize * 2; s += 14) {
            ctx.beginPath();
            ctx.moveTo(cx + s, cy);
            ctx.lineTo(cx + s + 6, cy);
            ctx.lineTo(cx + s - 8, cy + cellSize);
            ctx.lineTo(cx + s - 14, cy + cellSize);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();

          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 2;
          ctx.strokeRect(cx, cy, cellSize, cellSize);

          ctx.fillStyle = '#FACC15';
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2.4;
          ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawStrokeText(ctx, '加固', cx + cellSize * 0.5, cy + cellSize * 0.43);
          ResourceManager.drawText(ctx, '加固', cx + cellSize * 0.5, cy + cellSize * 0.43);
          ctx.fillStyle = '#F1F5F9';
          ctx.font = 'bold 9px sans-serif';
          ResourceManager.drawText(ctx, '禁放', cx + cellSize * 0.5, cy + cellSize * 0.67);
        } else {
          // Cell interior
          ctx.fillStyle = '#B78354';
          ctx.fillRect(cx, cy, cellSize, cellSize);

          // Top-edge interior depth shadow
          ctx.fillStyle = 'rgba(74, 44, 24, 0.22)';
          ctx.fillRect(cx, cy, cellSize, 8);

          // Corrugated divider trim
          ctx.strokeStyle = '#E5BD8C';
          ctx.lineWidth = 2;
          ctx.strokeRect(cx, cy, cellSize, cellSize);

          ctx.strokeStyle = 'rgba(74, 44, 24, 0.45)';
          ctx.lineWidth = 1;
          ctx.strokeRect(cx + 1, cy + 1, cellSize - 2, cellSize - 2);
        }
      }
    }

    // If 100% full, render festive yellow "封箱大吉" packing tape strip on top flap!
    if (isFull) {
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      const tapeW = 136;
      const tapeH = 24;
      const tx = boxX + innerW / 2 - tapeW / 2;
      const ty = boxY - pad - 28;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tapeW, tapeH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#B91C1C';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '★ 封箱大吉 · 满载冲刺 ★', tx + tapeW / 2, ty + tapeH / 2);
    }

    ctx.restore();
  }

  /**
   * Resolves a distinct visual style key from parcel.name, parcel.variantId, and parcel.type
   * so parcels with different names always have recognizable visual differences.
   */
  public static resolveParcelVisualStyle(parcel: ParcelInstance): string {
    const n = parcel.name || '';
    if (n.includes('新年贺卡')) return 'letter';
    if (n.includes('生煎') || n.includes('包子') || n.includes('点心笼') || n.includes('虾饺') || n.includes('年糕') || n.includes('卤煮') || n.includes('烧腊') || n.includes('饭盒') || n.includes('把子肉')) {
      return 'steamed_bun';
    }
    if (n.includes('热干面') || n.includes('小面') || n.includes('片儿川') || n.includes('汤面') || n.includes('牛肉面')) {
      return 'noodles_bowl';
    }
    if (n.includes('大闸蟹') || n.includes('毛肚') || n.includes('冰鲜') || n.includes('海鲜')) {
      return 'crab_seafood';
    }
    if (n.includes('猫') || n.includes('水晶礼盒') || n.includes('盲盒')) {
      return 'cat_gift';
    }
    if (n.includes('草莓塔')) {
      return 'strawberry_tart';
    }
    if (n.includes('青团') || n.includes('熊猫')) {
      return 'panda_qingtuan';
    }
    if (n.includes('月饼') || n.includes('定胜糕') || n.includes('荷花酥') || n.includes('玫瑰饼') || n.includes('年货')) {
      return 'pastry_gift';
    }
    if (n.includes('象棋')) {
      return 'chess_box';
    }
    if (n.includes('芯片') || n.includes('飞控') || n.includes('开发板') || n.includes('模组')) {
      return 'tech_chip';
    }
    if (n.includes('门禁') || n.includes('通行证') || n.includes('秘件') || n.includes('密件') || n.includes('公文')) {
      return 'vip_pass';
    }
    if (n.includes('冰粉') || n.includes('汤圆') || n.includes('米酒')) {
      return 'sweet_bowl';
    }
    if (n.includes('冻柠茶') || n.includes('凉茶') || n.includes('龙井') || n.includes('桂花') || n.includes('酸梅') || n.includes('热红酒')) {
      return 'tea_lemon';
    }
    if (n.includes('能量冰箱') || n.includes('双倍冰美式')) {
      return 'double_coffee_crate';
    }
    if (n.includes('冰咖') || n.includes('冰美式') || n.includes('手冲')) {
      return 'iced_coffee';
    }
    if (n.includes('杠铃')) {
      return 'barbell';
    }
    if (n.includes('滑板')) {
      return 'skateboard';
    }
    if (n.includes('糖葫芦') || n.includes('鸭脖')) {
      return 'skewer_snack';
    }
    if (n.includes('茶壶') || n.includes('醒狮')) {
      return 'long_teapot';
    }
    if (n.includes('绸伞') || n.includes('画轴')) {
      return 'silk_umbrella';
    }
    if (n.includes('机臂') || n.includes('长轴') || n.includes('黑胶') || n.includes('唱片') || n.includes('灯牌') || n.includes('指示牌')) {
      return 'tech_sign_arm';
    }
    if (n.includes('铜锅') || n.includes('景泰蓝')) {
      return 'beijing_hotpot';
    }
    if (n.includes('九宫') || n.includes('红汤') || n.includes('底料') || n.includes('鸳鸯')) {
      return 'sichuan_hotpot';
    }
    if (n.includes('蒸锅')) {
      return 'commercial_steamer';
    }
    if (n.includes('老火煲') || n.includes('鸡汤') || n.includes('莲藕')) {
      return 'clay_casserole';
    }
    if (n.includes('留声机')) {
      return 'gramophone';
    }
    if (n.includes('补光灯')) {
      return 'ring_light';
    }
    if (n.includes('显示器')) {
      return 'curved_monitor';
    }
    if (n.includes('冷风机')) {
      return 'air_cooler';
    }
    if (parcel.variantId) {
      return parcel.variantId;
    }
    switch (parcel.type) {
      case 'fresh':
        return 'milk_tea';
      case 'fragile':
        return 'cake';
      case 'long':
        return 'guitar';
      case 'fan':
        return 'fan';
      default:
        return 'file';
    }
  }

  /**
   * Draws high-detail illustrated parcels with distinct visual designs for every variant and named item.
   */
  public static drawParcelArt(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    parcel: ParcelInstance,
    isSelected: boolean,
    showRemoveBtn: boolean,
    moodBadge?: ParcelFaceMood
  ): void {
    const colorSpec = ROUTE_COLOR_NAMES[parcel.colorCategory];
    ctx.save();
    ctx.translate(x, y);

    // Selection glow
    if (isSelected) {
      ctx.fillStyle = 'rgba(250, 204, 21, 0.35)';
      ctx.beginPath();
      ctx.roundRect(-4, -4, w + 8, h + 8, 12);
      ctx.fill();
    }

    // Drop shadow
    ctx.fillStyle = 'rgba(74, 44, 24, 0.25)';
    ctx.beginPath();
    ctx.roundRect(2, 4, w, h, 8);
    ctx.fill();

    // Route color base box
    ctx.fillStyle = colorSpec.primary;
    ctx.strokeStyle = isSelected ? '#FACC15' : INK;
    ctx.lineWidth = isSelected ? 3 : 2.2;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 8);
    ctx.fill();
    ctx.stroke();

    // Inner soft highlight panel
    ctx.fillStyle = colorSpec.light;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 5);
    ctx.fill();

    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const styleKey = this.resolveParcelVisualStyle(parcel);

    if (styleKey === 'milk_tea') {
      // Illustrated Iced Boba Milk Tea Cup (creamy foam + boba pearls + wide orange straw)
      const s = Math.min(1.15, minDim / 54);
      ctx.save();
      ctx.translate(cx, cy + 2);
      ctx.scale(s, s);

      // Wide boba straw
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.2;
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.roundRect(2, -25, 5.5, 16, 2);
      ctx.fill();
      ctx.stroke();

      // Cup body
      ctx.fillStyle = '#F3D6A4';
      ctx.beginPath();
      ctx.moveTo(-12, -10);
      ctx.lineTo(12, -10);
      ctx.lineTo(9, 17);
      ctx.lineTo(-9, 17);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Creamy cheese-foam top layer inside cup
      ctx.fillStyle = '#FFFBEB';
      ctx.beginPath();
      ctx.moveTo(-11, -9);
      ctx.lineTo(11, -9);
      ctx.lineTo(10.5, -3);
      ctx.quadraticCurveTo(5, -1, 0, -3.5);
      ctx.quadraticCurveTo(-5, -6, -10.5, -3);
      ctx.closePath();
      ctx.fill();

      // Boba pearls at bottom
      ctx.fillStyle = '#3E2723';
      for (const px of [-5, 0, 5, -2, 3]) {
        ctx.beginPath();
        ctx.arc(px, 13 - (px % 2) * 2, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }

      // Dome lid
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(0, -10, 12, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (styleKey === 'cake') {
      // Illustrated Strawberry Cream Cake inside pastry window box!
      const s = Math.min(1.15, minDim / 56);
      ctx.save();
      ctx.translate(cx, cy + 2);
      ctx.scale(s, s);

      // Soft pink pastry backdrop
      ctx.fillStyle = '#FCE7F3';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-20, -20, 40, 38, 6);
      ctx.fill();
      ctx.stroke();

      // Golden cake base board
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.roundRect(-16, 11, 32, 4.5, 2);
      ctx.fill();
      ctx.stroke();

      // Lower sponge cake tier
      ctx.fillStyle = '#FDE68A';
      ctx.beginPath();
      ctx.roundRect(-14, -4, 28, 15, 3);
      ctx.fill();
      ctx.stroke();

      // Strawberry jam middle stripe
      ctx.fillStyle = '#FB7185';
      ctx.fillRect(-13, 3, 26, 3);

      // Fluffy white whipped cream scallops along top of cake
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(-14.5, -7, 29, 6, 3);
      ctx.fill();
      ctx.stroke();

      // Three ruby strawberries on top
      for (const sx of [-8, 0, 8]) {
        ctx.fillStyle = '#E11D48';
        ctx.beginPath();
        ctx.moveTo(sx, -16);
        ctx.quadraticCurveTo(sx + 4.5, -13, sx + 3.5, -7);
        ctx.lineTo(sx - 3.5, -7);
        ctx.quadraticCurveTo(sx - 4.5, -13, sx, -16);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Green leaf crown
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.arc(sx, -15.5, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (styleKey === 'guitar') {
      // Acoustic Guitar inside Kraft Paper Bag!
      const vertical = h >= w;
      const longDim = vertical ? h : w;
      const shortDim = vertical ? w : h;
      const s = Math.min(shortDim / 44, (longDim - 12) / 58);
      ctx.save();
      ctx.translate(cx, cy);
      if (!vertical) ctx.rotate(-Math.PI / 2);
      ctx.scale(s, s);

      // Kraft bag bottom wrap
      ctx.fillStyle = '#C9986B';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-14, -2, 28, 28, 5);
      ctx.fill();
      ctx.stroke();

      // Guitar body
      ctx.fillStyle = '#E5B26B';
      ctx.beginPath();
      ctx.ellipse(0, 12, 11.5, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Guitar bridge
      ctx.fillStyle = '#5C3820';
      ctx.fillRect(-5, 17, 10, 2.5);

      // Guitar neck
      ctx.fillStyle = '#6B4226';
      ctx.fillRect(-3.2, -20, 6.4, 24);
      ctx.strokeRect(-3.2, -20, 6.4, 24);

      // Sound hole
      ctx.fillStyle = '#3A2314';
      ctx.beginPath();
      ctx.arc(0, 11, 4, 0, Math.PI * 2);
      ctx.fill();

      // Guitar headstock
      ctx.fillStyle = '#5C3820';
      ctx.beginPath();
      ctx.roundRect(-5.5, -27, 11, 8, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (styleKey === 'fan') {
      // Cel-shaded Guochao Standing Floor Fan
      const s = Math.min(1.15, minDim / 62);
      ctx.save();
      ctx.translate(cx, cy + 4);
      ctx.scale(s, s);

      // Heavy round base + support column
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.4;
      ctx.fillStyle = '#94A3B8';
      ctx.beginPath();
      ctx.ellipse(0, 19, 13, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.roundRect(-3.6, -10, 7.2, 28, 3);
      ctx.fill();
      ctx.stroke();

      // Outer fan guard cage with warm cream cel highlight
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(0, -14, 15.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.beginPath();
      ctx.arc(4, -10, 15.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.stroke();

      // Vibrant sky-blue blades with ink outline
      ctx.fillStyle = '#38BDF8';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.translate(0, -14);
        ctx.rotate((i * Math.PI * 2) / 3 + 0.35);
        ctx.beginPath();
        ctx.ellipse(0, -6.5, 4.3, 6.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      // Glossy motor cap with orange Guochao accent
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.arc(0, -14, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Subtle safety grill ring
      ctx.strokeStyle = 'rgba(58, 33, 17, 0.35)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, -14, 11.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (styleKey === 'file') {
      // Crisp Manila File Folder with white document sheet, metal clip & red seal
      const s = Math.min(1.12, minDim / 54);
      ctx.save();
      ctx.translate(cx, cy + 1);
      ctx.scale(s, s);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;

      // Folder back tab
      ctx.fillStyle = '#D97706';
      ctx.beginPath();
      ctx.roundRect(-16, -16, 15, 8, 3);
      ctx.fill();
      ctx.stroke();

      // White paper sheet peeking out
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(-13, -13, 26, 22, 2);
      ctx.fill();
      ctx.stroke();

      // Folder front pocket
      ctx.fillStyle = '#FBBF24';
      ctx.beginPath();
      ctx.roundRect(-16, -6, 32, 21, 4);
      ctx.fill();
      ctx.stroke();

      // Text lines on folder label
      ctx.fillStyle = INK;
      ctx.fillRect(-11, -1, 13, 2.2);
      ctx.fillRect(-11, 4, 10, 2.2);

      // Red approval stamp circle
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(8, 4, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      this.drawVariantParcelArt(ctx, w, h, parcel, styleKey);
    }

    // Route color indicator corner dot
    ctx.fillStyle = colorSpec.border;
    ctx.beginPath();
    ctx.arc(9, 9, minDim < 56 ? 3.5 : 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Remove × badge if placed
    if (showRemoveBtn) {
      ctx.fillStyle = '#EF4444';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(w - 8, 8, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '×', w - 8, 8.5);
    }

    // "Live parcel" mood sticker: proportional sizing so small 1x1 boxes avoid badge crowding
    if (moodBadge) {
      const moodR = Math.min(9.0, Math.max(5.5, minDim * 0.125));
      this.drawParcelMoodBadge(ctx, w - moodR - 4, h - moodR - 4, moodR, moodBadge);
    }

    ctx.restore();
  }

  private static drawVariantParcelArt(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    parcel: ParcelInstance,
    styleKey?: string
  ): void {
    const id = styleKey ?? this.resolveParcelVisualStyle(parcel);
    if (!id) return;

    const accent = parcel.variantAccent ?? '#FACC15';
    const cx = w / 2;
    const cy = h / 2;
    const vertical = h >= w;
    const s = Math.min(w, h) / 56;
    ctx.save();
    ctx.fillStyle = `${accent}2B`;
    ctx.strokeStyle = '#FFFDF5';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 5);
    ctx.fill();
    ctx.stroke();

    ctx.translate(cx, cy + 1);
    ctx.scale(s, s);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.fillStyle = accent;

    const circle = (x: number, y: number, r: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };

    switch (id) {
      case 'flowers': {
        ctx.strokeStyle = '#15803D';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, 22);
        ctx.quadraticCurveTo(-4, 8, 0, -6);
        ctx.stroke();
        ctx.fillStyle = '#22C55E';
        for (const [lx, ly, a] of [[-8, 8, -0.6], [8, 12, 0.6]] as const) {
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(a);
          ctx.beginPath();
          ctx.ellipse(0, 0, 7, 3.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        for (const [fx, fy, r] of [[-9, -8, 7.5], [9, -10, 7], [0, -18, 8]] as const) {
          ctx.fillStyle = '#FB7185';
          circle(fx, fy, r);
          ctx.fillStyle = '#FDE68A';
          circle(fx, fy, r * 0.42);
        }
        break;
      }
      case 'vase': {
        // Celadon porcelain vase with sky-blue belly band & green leaf sprig peeking out
        ctx.strokeStyle = '#15803D';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, -18);
        ctx.quadraticCurveTo(4, -25, 9, -24);
        ctx.stroke();
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.ellipse(7, -24, 4.5, 2.2, -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;

        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.moveTo(-7, -18);
        ctx.lineTo(7, -18);
        ctx.quadraticCurveTo(5, -12, 6, -8);
        ctx.bezierCurveTo(15, -2, 15, 13, 8, 21);
        ctx.lineTo(-8, 21);
        ctx.bezierCurveTo(-15, 13, -15, -2, -6, -8);
        ctx.quadraticCurveTo(-5, -12, -7, -18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.roundRect(-11.5, 1, 23, 6.5, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#0284C7';
        ctx.beginPath();
        ctx.roundRect(-9, -20, 18, 4, 2);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'glass': {
        // Fragile Crystal Stemmed Goblet Set with sparkling reflection & foam corner guards
        ctx.fillStyle = '#FDE68A';
        for (const [gx, gy] of [[-17, -17], [11, -17], [-17, 13], [11, 13]] as const) {
          ctx.fillRect(gx, gy, 6, 5);
        }
        // Crystal goblet bowl
        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.moveTo(-11, -17);
        ctx.lineTo(11, -17);
        ctx.bezierCurveTo(12, -3, 6, 2, 0, 3);
        ctx.bezierCurveTo(-6, 2, -12, -3, -11, -17);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Ruby beverage level inside glass
        ctx.fillStyle = '#FB7185';
        ctx.beginPath();
        ctx.moveTo(-8.5, -9);
        ctx.lineTo(8.5, -9);
        ctx.bezierCurveTo(8, -2, 4, 1, 0, 1.5);
        ctx.bezierCurveTo(-4, 1, -8, -2, -8.5, -9);
        ctx.closePath();
        ctx.fill();

        // Stem & foot base
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, 3);
        ctx.lineTo(0, 17);
        ctx.moveTo(-9, 17);
        ctx.lineTo(9, 17);
        ctx.stroke();
        break;
      }
      case 'letter': {
        // Classic courier envelope with airmail edge & red wax seal
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.roundRect(-18, -13, 36, 26, 4);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-17, -11);
        ctx.lineTo(0, 2);
        ctx.lineTo(17, -11);
        ctx.stroke();

        ctx.fillStyle = '#EF4444';
        circle(0, 3, 5.2);

        ctx.strokeStyle = '#92400E';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-12, 8);
        ctx.lineTo(-5, 8);
        ctx.moveTo(6, 8);
        ctx.lineTo(12, 8);
        ctx.stroke();
        break;
      }
      case 'iced_coffee': {
        // Distinct Iced Americano / Pour-Over Coffee Cup: dark roast, white ice cubes, kraft sleeve & green straw
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        // Slim green straw
        ctx.fillStyle = '#10B981';
        ctx.beginPath();
        ctx.roundRect(-6, -24, 4, 12, 1.5);
        ctx.fill();
        ctx.stroke();

        // Clear cup with rich dark espresso body
        ctx.fillStyle = '#451A03';
        ctx.beginPath();
        ctx.moveTo(-13, -11);
        ctx.lineTo(13, -11);
        ctx.lineTo(9.5, 19);
        ctx.lineTo(-9.5, 19);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Floating translucent white ice cubes near top
        ctx.fillStyle = 'rgba(240, 249, 255, 0.88)';
        ctx.fillRect(-8, -8, 6, 5);
        ctx.fillRect(1, -7, 6, 5);

        // Corrugated kraft coffee sleeve around middle
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.moveTo(-11.5, -1);
        ctx.lineTo(11.5, -1);
        ctx.lineTo(10.2, 11);
        ctx.lineTo(-10.2, 11);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Roasted coffee bean emblem on sleeve
        ctx.fillStyle = '#FFFBEB';
        ctx.beginPath();
        ctx.ellipse(0, 5, 3.8, 2.6, -0.3, 0, Math.PI * 2);
        ctx.fill();

        // Flat black sipper lid
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.roundRect(-14.5, -15, 29, 5, 2.2);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'fresh_milk': {
        ctx.fillStyle = '#F8FAFC';
        ctx.beginPath();
        ctx.moveTo(-12, -22);
        ctx.lineTo(10, -22);
        ctx.lineTo(15, -12);
        ctx.lineTo(15, 20);
        ctx.lineTo(-15, 20);
        ctx.lineTo(-15, -12);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#3B82F6';
        ctx.beginPath();
        ctx.moveTo(-12, -22);
        ctx.lineTo(-2, -14);
        ctx.lineTo(-2, 20);
        ctx.lineTo(-15, 20);
        ctx.lineTo(-15, -12);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.roundRect(1, -4, 11, 8, 2);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'medicine': {
        // First-aid medical box with top handle & red cross
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, -14, 5.5, Math.PI, 0);
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.beginPath();
        ctx.roundRect(-16, -13, 32, 27, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#EF4444';
        ctx.fillRect(-3.5, -8, 7, 17);
        ctx.fillRect(-8.5, -3, 17, 7);
        ctx.strokeRect(-3.5, -8, 7, 17);
        ctx.strokeRect(-8.5, -3, 17, 7);
        break;
      }
      case 'bag': {
        ctx.fillStyle = '#DDD6FE';
        ctx.beginPath();
        ctx.roundRect(-15, -10, 30, 28, 4);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(-5, -10, 5.5, Math.PI, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(5, -10, 5.5, Math.PI, 0);
        ctx.stroke();
        // Boutique ribbon tag
        ctx.fillStyle = '#F472B6';
        ctx.beginPath();
        ctx.roundRect(-9, 1, 18, 9, 2.5);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'document': {
        // String-tie archival dossier pouch with dual button clasps
        ctx.fillStyle = '#DBEAFE';
        ctx.beginPath();
        ctx.roundRect(-17, -14, 34, 28, 4);
        ctx.fill();
        ctx.stroke();
        // Top flap
        ctx.fillStyle = '#93C5FD';
        ctx.beginPath();
        ctx.moveTo(-16, -13);
        ctx.lineTo(16, -13);
        ctx.lineTo(11, -3);
        ctx.lineTo(-11, -3);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Twin string-tie buttons & figure-8 cord
        ctx.fillStyle = '#F59E0B';
        circle(0, -5, 2.6);
        circle(0, 5, 2.6);
        ctx.beginPath();
        ctx.moveTo(0, -2.5);
        ctx.lineTo(0, 2.5);
        ctx.stroke();
        break;
      }
      case 'poster': {
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath();
        ctx.roundRect(-10, -22, 20, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F472B6';
        ctx.beginPath();
        ctx.moveTo(-7, -14);
        ctx.lineTo(-2, -20);
        ctx.lineTo(3, -15);
        ctx.lineTo(7, -19);
        ctx.lineTo(7, -11);
        ctx.lineTo(-7, -11);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.roundRect(-11, -12, 22, 34, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#A78BFA';
        ctx.fillRect(-11, 1, 22, 7);
        ctx.strokeRect(-11, 1, 22, 7);
        break;
      }
      case 'fishing_rod': {
        ctx.strokeStyle = '#92400E';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-18, 22);
        ctx.quadraticCurveTo(0, -26, 18, -18);
        ctx.stroke();
        ctx.strokeStyle = '#60A5FA';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(18, -18);
        ctx.lineTo(10, 12);
        ctx.stroke();
        ctx.fillStyle = '#FB923C';
        ctx.beginPath();
        ctx.ellipse(3, 18, 10, 6, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(-4, 16, 1.6, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'fryer': {
        ctx.fillStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.roundRect(-15, -14, 30, 32, 7);
        ctx.fill();
        ctx.stroke();
        // Digital LED screen
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.roundRect(-9, -10, 18, 7, 2);
        ctx.fill();
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-5, -8, 10, 3);
        // Basket seam & golden pull handle
        ctx.strokeStyle = INK;
        ctx.beginPath();
        ctx.moveTo(-14, 1);
        ctx.lineTo(14, 1);
        ctx.stroke();
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.roundRect(-3.5, 2, 7, 11, 2.5);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'appliance': {
        // Retro countertop oven/microwave with glass window & twin rotary dials
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.roundRect(-18, -13, 36, 26, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.roundRect(-14, -9, 20, 18, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FDBA74';
        ctx.fillRect(-11, -5, 14, 10);
        ctx.fillStyle = '#F97316';
        circle(11, -4, 3);
        circle(11, 5, 3);
        break;
      }
      case 'steamed_bun': {
        // Bamboo steamer basket with 3 golden pan-fried / steamed buns, black sesame & green scallions
        ctx.fillStyle = '#EAB308';
        ctx.beginPath();
        ctx.roundRect(-17, -14, 34, 28, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.roundRect(-14, -11, 28, 22, 5);
        ctx.fill();
        ctx.stroke();
        for (const [bx, by] of [[-6, -3], [6, -3], [0, 5]] as const) {
          ctx.fillStyle = '#FFFFFF';
          circle(bx, by, 5.2);
          // Golden crispy bottom / sesame & scallion dots
          ctx.fillStyle = '#16A34A';
          ctx.fillRect(bx - 1.5, by - 1.5, 2, 2);
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(bx + 1, by, 1.5, 1.5);
        }
        break;
      }
      case 'noodles_bowl': {
        // Guochao noodle bowl with chopsticks, golden noodles & chili swirl
        ctx.strokeStyle = '#78350F';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-16, -15);
        ctx.lineTo(17, -18);
        ctx.moveTo(-16, -11);
        ctx.lineTo(17, -13);
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        // Golden noodle mound
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.arc(0, -2, 12, Math.PI, 0);
        ctx.fill();
        ctx.stroke();
        // Red ceramic bowl
        ctx.fillStyle = '#EF4444';
        ctx.beginPath();
        ctx.moveTo(-15, -2);
        ctx.lineTo(15, -2);
        ctx.quadraticCurveTo(13, 15, 6, 17);
        ctx.lineTo(-6, 17);
        ctx.quadraticCurveTo(-13, 15, -15, -2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Gold decorative band on bowl
        ctx.fillStyle = '#FDE047';
        ctx.fillRect(-12, 3, 24, 3);
        break;
      }
      case 'crab_seafood': {
        // Chilled seafood box with crushed ice & bright orange-red hairy crab
        ctx.fillStyle = '#BAE6FD';
        ctx.beginPath();
        ctx.roundRect(-16, -14, 32, 28, 5);
        ctx.fill();
        ctx.stroke();
        // Claws & legs
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-12, -8);
        ctx.lineTo(-6, -2);
        ctx.moveTo(12, -8);
        ctx.lineTo(6, -2);
        ctx.moveTo(-13, 4);
        ctx.lineTo(13, 4);
        ctx.moveTo(-11, 9);
        ctx.lineTo(11, 9);
        ctx.stroke();
        // Crab shell
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.ellipse(0, 2, 9.5, 7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Straw tie cross
        ctx.strokeStyle = '#FDE047';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-9, 2);
        ctx.lineTo(9, 2);
        ctx.moveTo(0, -5);
        ctx.lineTo(0, 9);
        ctx.stroke();
        break;
      }
      case 'cat_gift': {
        // Cat-ear crystal gift box with golden paw emblem & collar bell
        ctx.fillStyle = '#F5D0FE';
        ctx.beginPath();
        ctx.moveTo(-13, -10);
        ctx.lineTo(-11, -19);
        ctx.lineTo(-4, -12);
        ctx.lineTo(4, -12);
        ctx.lineTo(11, -19);
        ctx.lineTo(13, -10);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.roundRect(-15, -11, 30, 26, 6);
        ctx.fill();
        ctx.stroke();
        // Golden paw print
        ctx.fillStyle = '#F59E0B';
        circle(0, 4, 4.5);
        for (const [px, py] of [[-5.5, -3], [0, -5], [5.5, -3]] as const) {
          circle(px, py, 2.1);
        }
        break;
      }
      case 'strawberry_tart': {
        // Golden fluted tart shell with cream & ruby strawberries
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath();
        ctx.moveTo(-16, 4);
        ctx.lineTo(16, 4);
        ctx.lineTo(12, 16);
        ctx.lineTo(-12, 16);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFBEB';
        ctx.beginPath();
        ctx.ellipse(0, 3, 14, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        for (const [sx, sy] of [[-7, -3], [7, -3], [0, -7]] as const) {
          ctx.fillStyle = '#E11D48';
          circle(sx, sy, 5.2);
        }
        ctx.fillStyle = '#22C55E';
        circle(0, -13, 2.4);
        break;
      }
      case 'panda_qingtuan': {
        // Jade qingtuan gift box with cute panda face & green mochi
        ctx.fillStyle = '#DCFCE7';
        ctx.beginPath();
        ctx.roundRect(-16, -14, 32, 28, 6);
        ctx.fill();
        ctx.stroke();
        // Jade qingtuan dumpling on right
        ctx.fillStyle = '#22C55E';
        circle(6, 5, 7);
        // Cute panda head on left
        ctx.fillStyle = '#1E293B';
        circle(-11, -8, 3.2);
        circle(1, -8, 3.2);
        ctx.fillStyle = '#FFFFFF';
        circle(-5, -1, 8.5);
        ctx.fillStyle = '#1E293B';
        circle(-8, -2, 2.2);
        circle(-2, -2, 2.2);
        break;
      }
      case 'pastry_gift': {
        // Ornate Guochao Mooncake / Pastry Gift Box with golden floral emblem & red ribbon
        ctx.fillStyle = '#FEE2E2';
        ctx.beginPath();
        ctx.roundRect(-16, -15, 32, 30, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#EF4444';
        ctx.fillRect(-16, -3, 32, 6);
        ctx.fillRect(-3, -15, 6, 30);
        // Scalloped golden mooncake seal in center
        ctx.fillStyle = '#F59E0B';
        circle(0, 0, 9.5);
        ctx.fillStyle = '#FEF08A';
        circle(0, 0, 5.5);
        break;
      }
      case 'chess_box': {
        // Rosewood Chinese Chess Box with carved ivory-and-red chess disk
        ctx.fillStyle = '#7C2D12';
        ctx.beginPath();
        ctx.roundRect(-16, -14, 32, 28, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FEF3C7';
        circle(0, 0, 10.5);
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, 7.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(-4.5, -1.2, 9, 2.4);
        ctx.fillRect(-1.2, -5, 2.4, 10);
        break;
      }
      case 'tech_chip': {
        // Anti-static dark PCB case with gold circuit pins & glowing cyan microchip core
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.roundRect(-16, -14, 32, 28, 4);
        ctx.fill();
        ctx.stroke();
        // Gold PCB pins
        ctx.fillStyle = '#FACC15';
        for (const o of [-6, 0, 6]) {
          ctx.fillRect(o - 1.2, -12, 2.4, 4);
          ctx.fillRect(o - 1.2, 8, 2.4, 4);
          ctx.fillRect(-13, o - 1.2, 4, 2.4);
          ctx.fillRect(9, o - 1.2, 4, 2.4);
        }
        // Silicon die + cyan core
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.roundRect(-8, -8, 16, 16, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-4, -4, 8, 8);
        break;
      }
      case 'vip_pass': {
        // VIP Security Access Pass / Classified Gold-Chip Keycard
        ctx.fillStyle = '#312E81';
        ctx.beginPath();
        ctx.roundRect(-17, -12, 34, 24, 4);
        ctx.fill();
        ctx.stroke();
        // Lanyard slot at top
        ctx.fillStyle = '#E0E7FF';
        ctx.fillRect(-5, -9, 10, 2.5);
        // Gold smart-card chip
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.roundRect(-12, -3, 9, 7, 1.5);
        ctx.fill();
        ctx.stroke();
        // Red VIP stripe
        ctx.fillStyle = '#F43F5E';
        ctx.fillRect(1, -2, 11, 3);
        ctx.fillStyle = '#A5B4FC';
        ctx.fillRect(1, 3, 8, 2.5);
        break;
      }
      case 'sweet_bowl': {
        // Chilled Ice Jelly / Sweet Soup Bowl with Tangyuan rice balls & spoon
        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.arc(0, 1, 13, 0, Math.PI);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#BAE6FD';
        ctx.beginPath();
        ctx.ellipse(0, 0, 13, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // White glutinous tangyuan balls & red goji berry
        ctx.fillStyle = '#FFFFFF';
        circle(-4.5, -1, 3.6);
        circle(4, -1, 3.6);
        ctx.fillStyle = '#EF4444';
        circle(0, 1, 2.2);
        break;
      }
      case 'tea_lemon': {
        // Cold-Brew Tea / Iced Lemon Tea with golden lemon slice wheel & green mint leaf
        ctx.fillStyle = '#16A34A';
        ctx.beginPath();
        ctx.roundRect(3, -24, 4, 13, 1.5);
        ctx.fill();
        ctx.stroke();
        // Amber tea cup
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.moveTo(-12, -11);
        ctx.lineTo(12, -11);
        ctx.lineTo(9, 18);
        ctx.lineTo(-9, 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Bright yellow lemon wheel inside cup
        ctx.fillStyle = '#FEF08A';
        circle(-2, 3, 6.2);
        ctx.fillStyle = '#FACC15';
        circle(-2, 3, 3.2);
        // Fresh green tea leaf on rim
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.ellipse(-6, -11, 5, 2.6, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'double_coffee_crate': {
        // Twin-cup insulated cold-pack carrier with lightning energy emblem
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.roundRect(-16, -7, 32, 23, 4);
        ctx.fill();
        ctx.stroke();
        // Two iced cups sitting side-by-side in carrier
        for (const cxOff of [-7, 7]) {
          ctx.fillStyle = '#D97706';
          ctx.beginPath();
          ctx.roundRect(cxOff - 5.5, -16, 11, 11, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(cxOff - 1.2, -21, 2.4, 5);
        }
        // Yellow lightning bolt badge on carrier front
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.moveTo(2, -3);
        ctx.lineTo(-4, 5);
        ctx.lineTo(0, 5);
        ctx.lineTo(-2, 12);
        ctx.lineTo(5, 3);
        ctx.lineTo(1, 3);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'barbell': {
        // Heavy Gym Barbell with chrome shaft & twin iron weight plates
        ctx.save();
        if (!vertical) ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = '#94A3B8';
        ctx.fillRect(-2.5, -24, 5, 48);
        ctx.strokeRect(-2.5, -24, 5, 48);
        for (const py of [-17, 11]) {
          ctx.fillStyle = '#1E293B';
          ctx.beginPath();
          ctx.roundRect(-13, py, 26, 6.5, 2.5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#EF4444';
          ctx.fillRect(-8, py + 1.5, 16, 3.5);
        }
        ctx.restore();
        break;
      }
      case 'skateboard': {
        // Street Graffiti Skateboard Deck with 4 orange urethane wheels
        ctx.save();
        if (!vertical) ctx.rotate(-Math.PI / 2);
        // 4 wheels sticking out left & right
        ctx.fillStyle = '#F97316';
        for (const wy of [-14, 14]) {
          circle(-11, wy, 3.2);
          circle(11, wy, 3.2);
        }
        // Rounded skateboard deck
        ctx.fillStyle = '#8B5CF6';
        ctx.beginPath();
        ctx.roundRect(-8.5, -23, 17, 46, 8.5);
        ctx.fill();
        ctx.stroke();
        // Diagonal neon graffiti stripe
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.moveTo(-7, -6);
        ctx.lineTo(7, -12);
        ctx.lineTo(7, 4);
        ctx.lineTo(-7, 10);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'skewer_snack': {
        // Traditional Candied Hawthorn Skewer (冰糖葫芦) / Spiced Skewer
        ctx.save();
        if (!vertical) ctx.rotate(-Math.PI / 2);
        ctx.strokeStyle = '#92400E';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(0, -23);
        ctx.lineTo(0, 24);
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        for (const sy of [-15, -4, 7]) {
          ctx.fillStyle = '#E11D48';
          circle(0, sy, 6.2);
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(-2, sy - 2, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }
      case 'long_teapot': {
        // Long-Spouted Brass Kung-Fu Teapot
        ctx.save();
        if (!vertical) ctx.rotate(-Math.PI / 2);
        // Long diagonal brass spout
        ctx.strokeStyle = '#B45309';
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.moveTo(-2, 8);
        ctx.lineTo(11, -22);
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.fillStyle = '#F59E0B';
        circle(-1, 10, 10.5);
        ctx.fillStyle = '#D97706';
        circle(-1, 1, 4.5);
        ctx.restore();
        break;
      }
      case 'silk_umbrella': {
        // West Lake Oil-Paper Silk Umbrella with bamboo handle & red tassel
        ctx.save();
        if (!vertical) ctx.rotate(-Math.PI / 2);
        ctx.strokeStyle = '#92400E';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(0, -23);
        ctx.lineTo(0, 23);
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.moveTo(0, -22);
        ctx.lineTo(10, 10);
        ctx.lineTo(-10, 10);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F43F5E';
        circle(0, 17, 3.2);
        ctx.restore();
        break;
      }
      case 'tech_sign_arm': {
        // Carbon-Fiber Drone Boom / Neon Transit Signboard
        ctx.save();
        if (!vertical) ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.roundRect(-9, -22, 18, 44, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#38BDF8';
        circle(0, -12, 5.2);
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(-5, 0, 10, 4);
        ctx.fillStyle = '#22C55E';
        ctx.fillRect(-5, 8, 10, 4);
        ctx.restore();
        break;
      }
      case 'beijing_hotpot': {
        // Old Beijing Cloisonné Brass Chimney Hotpot (景泰蓝紫铜火锅)
        ctx.fillStyle = '#F59E0B';
        // Twin brass side rings
        circle(-18, 4, 3.5);
        circle(18, 4, 3.5);
        // Pot bowl
        ctx.beginPath();
        ctx.arc(0, 2, 16, 0, Math.PI);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Cloisonné royal blue enamel band
        ctx.fillStyle = '#0284C7';
        ctx.beginPath();
        ctx.roundRect(-16, -2, 32, 6, 2);
        ctx.fill();
        ctx.stroke();
        // Tall central charcoal chimney
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.moveTo(-5, -2);
        ctx.lineTo(-3.5, -20);
        ctx.lineTo(3.5, -20);
        ctx.lineTo(5, -2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'sichuan_hotpot': {
        // Sichuan 9-Grid Spicy Red-Broth Cauldron (红汤麻辣九宫锅)
        ctx.fillStyle = '#78350F';
        ctx.beginPath();
        ctx.roundRect(-19, -17, 38, 34, 8);
        ctx.fill();
        ctx.stroke();
        // Spicy crimson broth
        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.roundRect(-15, -13, 30, 26, 5);
        ctx.fill();
        ctx.stroke();
        // Brass 9-grid dividers (2 vertical + 2 horizontal bars)
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-5, -12);
        ctx.lineTo(-5, 12);
        ctx.moveTo(5, -12);
        ctx.lineTo(5, 12);
        ctx.moveTo(-14, -4);
        ctx.lineTo(14, -4);
        ctx.moveTo(-14, 4);
        ctx.lineTo(14, 4);
        ctx.stroke();
        break;
      }
      case 'commercial_steamer': {
        // Multi-tier Stainless Steel Commercial Steamer Pot
        ctx.fillStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.roundRect(-17, -12, 34, 28, 5);
        ctx.fill();
        ctx.stroke();
        // Tier divider seams
        ctx.beginPath();
        ctx.moveTo(-17, -2);
        ctx.lineTo(17, -2);
        ctx.moveTo(-17, 7);
        ctx.lineTo(17, 7);
        ctx.stroke();
        // Arched glass lid & top knob
        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.arc(0, -12, 13, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F59E0B';
        circle(0, -21, 3);
        break;
      }
      case 'clay_casserole': {
        // Traditional Terracotta Soup Casserole (老火靓汤煲)
        ctx.fillStyle = '#C2410C';
        ctx.beginPath();
        ctx.roundRect(-17, -8, 34, 24, 9);
        ctx.fill();
        ctx.stroke();
        // Cream ceramic lid with gold rim
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.ellipse(0, -8, 15, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F59E0B';
        circle(0, -13, 3.4);
        break;
      }
      case 'gramophone': {
        // Vintage Brass Horn Gramophone on Wooden Turntable Base
        ctx.fillStyle = '#78350F';
        ctx.beginPath();
        ctx.roundRect(-16, 7, 32, 10, 3);
        ctx.fill();
        ctx.stroke();
        // Golden flared horn
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.moveTo(-4, 7);
        ctx.quadraticCurveTo(-5, -8, -14, -15);
        ctx.lineTo(12, -19);
        ctx.quadraticCurveTo(10, -2, -1, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#D97706';
        circle(-1, -16, 5.5);
        break;
      }
      case 'ring_light': {
        // Live-Stream Studio LED Ring Light on Tripod Stand
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(0, 6);
        ctx.lineTo(0, 18);
        ctx.moveTo(-10, 18);
        ctx.lineTo(10, 18);
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.fillStyle = '#FEF08A';
        circle(0, -5, 13.5);
        ctx.fillStyle = '#38BDF8';
        circle(0, -5, 6.5);
        break;
      }
      case 'curved_monitor': {
        // Ultrawide Curved Esports Monitor with Stand
        ctx.fillStyle = '#475569';
        ctx.fillRect(-3, 7, 6, 9);
        ctx.fillRect(-10, 15, 20, 3);
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.roundRect(-19, -15, 38, 23, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-15, -11, 30, 15);
        ctx.fillStyle = '#F43F5E';
        ctx.fillRect(-11, -6, 12, 6);
        break;
      }
      case 'air_cooler': {
        // Dual-Turbine Misting Air Cooler Tower
        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.roundRect(-15, -17, 30, 34, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0284C7';
        circle(0, -6, 6.8);
        circle(0, 8, 6.8);
        ctx.fillStyle = '#BAE6FD';
        circle(0, -6, 2.8);
        circle(0, 8, 2.8);
        break;
      }
    }
    ctx.restore();
  }

  /**
   * Draws a small cel-shaded face directly on a parcel (used by the cargo tower, where
   * parcels are alive characters: they worry when the tower leans, cry when dropped...).
   */
  /** Emoji -> procedural icon name. Unknown emoji are stripped instead of rendered. */
  private static readonly EMOJI_ICONS: Record<string, string> = {
    '⚡': 'bolt', '★': 'star', '⭐': 'star', '👑': 'crown', '🔥': 'fire',
    '✅': 'check', '✓': 'check', '✕': 'close', '✖': 'close', '🚫': 'close',
    '⚠': 'warning', '🔒': 'lock', '🔓': 'lock', '⏰': 'clock', '🎯': 'target',
    '🏁': 'flag', '🏆': 'trophy', '🎁': 'gift', '🧧': 'gift', '🗺': 'map',
    '📜': 'receipt', '📋': 'receipt', '📤': 'share', '💾': 'save', '🎬': 'ad',
    '🔊': 'sound', '🔇': 'mute', '🛵': 'scooter', '📦': 'box', '🪝': 'hook',
    '🎸': 'guitar', '🌧': 'rain', '🌬': 'wind', '💨': 'wind', '🏜': 'wind',
    '☀': 'sun', '🌕': 'sun', '🌅': 'sun', '❄': 'snow', '🥇': 'medalGold',
    '🥈': 'medalSilver', '🥉': 'medalBronze', '📅': 'calendar', '📍': 'pin',
    '👆': 'hand', '🖐': 'hand', '🙋': 'hand', '🛒': 'cart', '🔧': 'tool',
    '🚪': 'door', '✨': 'sparkle', '🎉': 'sparkle', '💥': 'sparkle', '♥': 'heart',
    '🛡': 'shield', '🪢': 'strap', '💪': 'shield', '🎂': 'cake', '🧋': 'cup',
    '🏮': 'lantern', '🎓': 'star', '🐱': 'cat', '🐶': 'dog', '🐾': 'paw',
    '🔗': 'link', '🚚': 'truck', '🚜': 'truck', '⚖': 'balance', '🚀': 'bolt',
    '🪶': 'sparkle', '🚧': 'warning', '🧱': 'box', '💰': 'coin', '🪙': 'coin',
    '🔍': 'search', '🔮': 'search', '📡': 'radar', '▶': 'play', '💡': 'bulb',
    '🏅': 'medalGold', '📮': 'stamp', '🏙': 'city', '🎊': 'sparkle', '🌪': 'wind',
    '💎': 'gem', '⚓': 'anchor', '🎪': 'sparkle', '🚑': 'siren', '🚨': 'siren',
    '📉': 'arrowDown', '📏': 'ruler', '💦': 'water', '🌊': 'water', '⛰': 'mountain',
    '🗼': 'tower', '🧭': 'compass', '🛣': 'road', '⬅': 'arrowLeft', '➡': 'arrowRight',
    '◀': 'arrowLeft', '👇': 'arrowDown', '☆': 'starEmpty',
    '📄': 'receipt', '💊': 'box', '🪪': 'receipt', '☕': 'cup', '🥛': 'cup',
    '🌸': 'sparkle', '🏺': 'box', '🎨': 'sparkle', '🎣': 'hook', '🌀': 'wind',
    '🍳': 'box', '🔌': 'bolt',
  };

  private static readonly EMOJI_RE =
    /[\u{1F300}-\u{1FAFF}\u{25A0}-\u{25FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;

  private static hasEmoji(text: string): boolean {
    return this.EMOJI_RE.test(text);
  }

  private static stripEmoji(text: string): string {
    return text.replace(/[\u{1F300}-\u{1FAFF}\u{25A0}-\u{25FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu, '').replace(/\s{2,}/g, ' ').trim();
  }

  private static fontSize(ctx: CanvasRenderingContext2D): number {
    const m = /(\d+(?:\.\d+)?)px/.exec(ctx.font);
    const parsed = m ? parseFloat(m[1]) : 12;
    const emW = ctx.measureText('国').width;
    return Math.max(parsed, emW > 0 ? emW : 12);
  }

  private static textCenterY(
    y: number,
    fontPx: number,
    baseline: CanvasTextBaseline
  ): number {
    switch (baseline) {
      case 'top':
        return y + fontPx * 0.5;
      case 'bottom':
        return y - fontPx * 0.5;
      case 'middle':
        return y;
      default:
        return y - fontPx * 0.34;
    }
  }

  /**
   * Drop-in replacement for ctx.fillText that renders procedural icons for emoji
   * and strips anything unknown, so no platform emoji ever reaches the canvas.
   */
  public static drawText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth?: number
  ): void {
    if (!text) return;
    if (!this.hasEmoji(text)) {
      if (maxWidth !== undefined) ctx.fillText(text, x, y, maxWidth);
      else ctx.fillText(text, x, y);
      return;
    }
    const fontPx = this.fontSize(ctx);
    const iconSize = fontPx * 1.04;
    const iconGap = Math.max(2.5, fontPx * 0.24);
    const tokens: { text?: string; icon?: string }[] = [];
    let buf = '';
    for (const ch of Array.from(text)) {
      if (ch === '\uFE0F') continue;
      const icon = this.EMOJI_ICONS[ch];
      if (icon) {
        if (buf) { tokens.push({ text: buf }); buf = ''; }
        tokens.push({ icon });
      } else if (this.EMOJI_RE.test(ch)) {
        if (buf) { tokens.push({ text: buf }); buf = ''; }
      } else {
        buf += ch;
      }
    }
    if (buf) tokens.push({ text: buf });

    // Trim stray spaces left where an icon used to sit.
    for (const t of tokens) {
      if (t.text !== undefined) t.text = t.text.replace(/^ +| +$/g, '');
    }
    const cleanTokens = tokens.filter((t) => t.icon || (t.text !== undefined && t.text.length > 0));

    let total = 0;
    for (let i = 0; i < cleanTokens.length; i++) {
      const t = cleanTokens[i];
      total += t.icon ? iconSize : ctx.measureText(t.text ?? '').width;
      if (i < cleanTokens.length - 1) total += iconGap;
    }
    if (maxWidth !== undefined && total > maxWidth) {
      const plain = this.stripEmoji(text);
      ctx.fillText(plain, x, y, maxWidth);
      return;
    }
    const align = ctx.textAlign;
    let pen = align === 'center' ? x - total * 0.5 : align === 'right' ? x - total : x;
    const cy = this.textCenterY(y, fontPx, ctx.textBaseline);
    ctx.save();
    ctx.textAlign = 'left';
    for (let i = 0; i < cleanTokens.length; i++) {
      const t = cleanTokens[i];
      if (t.icon) {
        this.drawIcon(ctx, t.icon, pen + iconSize * 0.5, cy, iconSize * 0.42);
        pen += iconSize + (i < cleanTokens.length - 1 ? iconGap : 0);
      } else if (t.text) {
        ctx.fillText(t.text, pen, y);
        pen += ctx.measureText(t.text).width + (i < cleanTokens.length - 1 ? iconGap : 0);
      }
    }
    ctx.restore();
  }

  /** Same treatment for stroked text (emoji are simply dropped). */
  public static drawStrokeText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth?: number
  ): void {
    const plain = this.stripEmoji(text);
    if (!plain) return;
    if (maxWidth !== undefined) ctx.strokeText(plain, x, y, maxWidth);
    else ctx.strokeText(plain, x, y);
  }

  /** Small procedural icon set (24px design, drawn at any radius). */
  public static drawIcon(
    ctx: CanvasRenderingContext2D,
    name: string,
    cx: number,
    cy: number,
    r: number
  ): void {
    const ink = '#3A2111';
    const gold = '#F59E0B';
    const goldLight = '#FDE68A';
    const red = '#DC2626';
    const blue = '#38BDF8';
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(r, r);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.16;
    ctx.strokeStyle = ink;
    const fill = (color: string) => { ctx.fillStyle = color; ctx.fill(); ctx.stroke(); };
    const path = () => ctx.beginPath();
    switch (name) {
      case 'bolt':
        path();
        ctx.moveTo(0.12, -1); ctx.lineTo(-0.55, 0.12); ctx.lineTo(-0.08, 0.12);
        ctx.lineTo(-0.18, 1); ctx.lineTo(0.55, -0.2); ctx.lineTo(0.08, -0.2);
        ctx.closePath(); fill(gold);
        break;
      case 'star': {
        path();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rr = i % 2 === 0 ? 1 : 0.44;
          const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); fill(gold);
        break;
      }
      case 'crown':
        path();
        ctx.moveTo(-1, 0.7); ctx.lineTo(-0.9, -0.55); ctx.lineTo(-0.35, -0.05);
        ctx.lineTo(0, -0.85); ctx.lineTo(0.35, -0.05); ctx.lineTo(0.9, -0.55);
        ctx.lineTo(1, 0.7); ctx.closePath(); fill(gold);
        break;
      case 'fire':
        path();
        ctx.moveTo(0, 1); ctx.bezierCurveTo(-1, 0.5, -0.55, -0.3, -0.1, -1);
        ctx.bezierCurveTo(-0.05, -0.35, 0.65, -0.4, 0.5, 0.15);
        ctx.bezierCurveTo(0.95, 0.05, 0.95, 0.85, 0, 1);
        ctx.closePath(); fill('#F97316');
        break;
      case 'check':
        path(); ctx.moveTo(-0.8, 0.05); ctx.lineTo(-0.2, 0.65); ctx.lineTo(0.85, -0.6);
        ctx.strokeStyle = '#16A34A'; ctx.lineWidth = 0.3; ctx.stroke();
        break;
      case 'close':
        path(); ctx.moveTo(-0.7, -0.7); ctx.lineTo(0.7, 0.7);
        ctx.moveTo(0.7, -0.7); ctx.lineTo(-0.7, 0.7);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.26; ctx.stroke();
        break;
      case 'warning':
        path(); ctx.moveTo(0, -0.95); ctx.lineTo(1, 0.8); ctx.lineTo(-1, 0.8);
        ctx.closePath(); fill(gold);
        ctx.fillStyle = ink; ctx.fillRect(-0.12, -0.18, 0.24, 0.5);
        ctx.beginPath(); ctx.arc(0, 0.55, 0.13, 0, Math.PI * 2); ctx.fill();
        break;
      case 'lock':
        path(); ctx.roundRect(-0.7, -0.15, 1.4, 1.0, 0.18); fill('#9CA3AF');
        path(); ctx.arc(0, -0.2, 0.46, Math.PI, 0); ctx.strokeStyle = ink; ctx.lineWidth = 0.22; ctx.stroke();
        break;
      case 'clock':
        path(); ctx.arc(0, 0, 0.9, 0, Math.PI * 2); fill('#FEF3C7');
        path(); ctx.moveTo(0, 0); ctx.lineTo(0, -0.55); ctx.moveTo(0, 0); ctx.lineTo(0.45, 0.1);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.18; ctx.stroke();
        break;
      case 'target':
        path(); ctx.arc(0, 0, 0.95, 0, Math.PI * 2); ctx.strokeStyle = red; ctx.lineWidth = 0.18; ctx.stroke();
        path(); ctx.arc(0, 0, 0.55, 0, Math.PI * 2); ctx.stroke();
        path(); ctx.arc(0, 0, 0.18, 0, Math.PI * 2); ctx.fillStyle = red; ctx.fill();
        break;
      case 'flag':
        path(); ctx.moveTo(-0.55, 1); ctx.lineTo(-0.55, -0.95);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.18; ctx.stroke();
        path(); ctx.moveTo(-0.5, -0.9); ctx.lineTo(0.9, -0.55); ctx.lineTo(-0.5, -0.05);
        ctx.closePath(); fill(gold);
        break;
      case 'trophy':
        path(); ctx.roundRect(-0.55, -0.95, 1.1, 0.9, 0.18); fill(gold);
        path(); ctx.moveTo(-0.55, -0.7); ctx.quadraticCurveTo(-1.05, -0.7, -0.6, -0.1);
        ctx.moveTo(0.55, -0.7); ctx.quadraticCurveTo(1.05, -0.7, 0.6, -0.1);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.14; ctx.stroke();
        path(); ctx.roundRect(-0.16, -0.08, 0.32, 0.5, 0.08); fill(gold);
        path(); ctx.roundRect(-0.55, 0.4, 1.1, 0.22, 0.1); fill(gold);
        break;
      case 'gift':
        path(); ctx.roundRect(-0.85, -0.25, 1.7, 1.15, 0.12); fill(red);
        ctx.fillStyle = goldLight; ctx.fillRect(-0.85, -0.2, 1.7, 0.22);
        ctx.fillRect(-0.13, -0.25, 0.26, 1.15);
        path(); ctx.arc(-0.28, -0.55, 0.3, Math.PI * 0.2, Math.PI * 1.4);
        ctx.arc(0.28, -0.55, 0.3, Math.PI * 1.6, Math.PI * 0.8);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.12; ctx.stroke();
        break;
      case 'map':
        path(); ctx.moveTo(-0.95, -0.7); ctx.lineTo(-0.35, -0.95); ctx.lineTo(0.35, -0.7);
        ctx.lineTo(0.95, -0.95); ctx.lineTo(0.95, 0.7); ctx.lineTo(0.35, 0.95);
        ctx.lineTo(-0.35, 0.7); ctx.lineTo(-0.95, 0.95); ctx.closePath(); fill('#FDE68A');
        path(); ctx.moveTo(-0.35, -0.95); ctx.lineTo(-0.35, 0.7);
        ctx.moveTo(0.35, -0.7); ctx.lineTo(0.35, 0.95);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.1; ctx.stroke();
        break;
      case 'receipt':
        path(); ctx.roundRect(-0.7, -0.95, 1.4, 1.9, 0.1); fill('#FFFDF5');
        ctx.strokeStyle = ink; ctx.lineWidth = 0.1;
        for (let i = 0; i < 4; i++) {
          ctx.beginPath(); ctx.moveTo(-0.45, -0.55 + i * 0.38); ctx.lineTo(0.45, -0.55 + i * 0.38);
          ctx.lineWidth = 0.12; ctx.stroke();
        }
        break;
      case 'share':
        path(); ctx.moveTo(0, 0.55); ctx.lineTo(0, -0.65); ctx.strokeStyle = ink; ctx.lineWidth = 0.18; ctx.stroke();
        path(); ctx.moveTo(-0.45, -0.25); ctx.lineTo(0, -0.75); ctx.lineTo(0.45, -0.25);
        ctx.fillStyle = ink; ctx.fill();
        path(); ctx.roundRect(-0.85, 0.25, 1.7, 0.6, 0.1); fill(gold);
        break;
      case 'save':
        path(); ctx.roundRect(-0.9, -0.9, 1.8, 1.8, 0.15); fill('#60A5FA');
        ctx.fillStyle = '#FFFDF5'; ctx.fillRect(-0.5, -0.9, 1.0, 0.6);
        ctx.fillStyle = ink; ctx.fillRect(-0.5, 0.15, 1.0, 0.6);
        break;
      case 'ad':
        path(); ctx.roundRect(-0.95, -0.7, 1.9, 1.35, 0.12); fill('#1F2937');
        path(); ctx.moveTo(-0.95, -0.7); ctx.lineTo(0.95, -0.7); ctx.lineTo(0.7, -1.05);
        ctx.lineTo(-0.95, -1.05); ctx.closePath(); fill('#F97316');
        ctx.fillStyle = '#FFFDF5'; ctx.fillRect(-0.6, -0.35, 1.2, 0.15);
        break;
      case 'sound':
        path(); ctx.moveTo(-0.9, -0.35); ctx.lineTo(-0.35, -0.35); ctx.lineTo(0.15, -0.85);
        ctx.lineTo(0.15, 0.85); ctx.lineTo(-0.35, 0.35); ctx.lineTo(-0.9, 0.35);
        ctx.closePath(); fill(gold);
        path(); ctx.arc(0.25, 0, 0.55, -0.9, 0.9); ctx.strokeStyle = ink; ctx.lineWidth = 0.14; ctx.stroke();
        path(); ctx.arc(0.25, 0, 0.85, -0.9, 0.9); ctx.stroke();
        break;
      case 'mute':
        path(); ctx.moveTo(-0.9, -0.35); ctx.lineTo(-0.35, -0.35); ctx.lineTo(0.15, -0.85);
        ctx.lineTo(0.15, 0.85); ctx.lineTo(-0.35, 0.35); ctx.lineTo(-0.9, 0.35);
        ctx.closePath(); fill('#9CA3AF');
        path(); ctx.moveTo(0.35, -0.55); ctx.lineTo(0.95, 0.55);
        ctx.moveTo(0.95, -0.55); ctx.lineTo(0.35, 0.55);
        ctx.strokeStyle = red; ctx.lineWidth = 0.18; ctx.stroke();
        break;
      case 'scooter':
        path(); ctx.arc(-0.55, 0.55, 0.3, 0, Math.PI * 2); fill('#2B2B2B');
        path(); ctx.arc(0.55, 0.55, 0.3, 0, Math.PI * 2); fill('#2B2B2B');
        path(); ctx.roundRect(-0.55, -0.35, 0.95, 0.55, 0.15); fill(gold);
        path(); ctx.moveTo(0.35, -0.35); ctx.lineTo(0.5, -0.95);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.14; ctx.stroke();
        break;
      case 'box':
        path(); ctx.roundRect(-0.8, -0.7, 1.6, 1.4, 0.12); fill('#FDE68A');
        ctx.fillStyle = '#F59E0B'; ctx.fillRect(-0.8, -0.1, 1.6, 0.22);
        ctx.fillRect(-0.55, -0.2, 0.2, 0.4);
        break;
      case 'hook':
        path(); ctx.moveTo(0, -0.95); ctx.lineTo(0, 0.35);
        ctx.arc(0, 0.45, 0.42, Math.PI, Math.PI * 2.05);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.2; ctx.stroke();
        path(); ctx.arc(0, -0.95, 0.16, 0, Math.PI * 2); fill(gold);
        break;
      case 'guitar':
        path(); ctx.ellipse(-0.15, 0.35, 0.55, 0.62, 0, 0, Math.PI * 2); fill('#B45309');
        path(); ctx.moveTo(0.15, -0.1); ctx.lineTo(0.6, -1); ctx.lineWidth = 0.18;
        ctx.strokeStyle = ink; ctx.stroke();
        path(); ctx.arc(-0.15, 0.35, 0.18, 0, Math.PI * 2); fill('#FDE68A');
        break;
      case 'rain':
        path(); ctx.arc(-0.3, -0.35, 0.42, Math.PI, Math.PI * 2); ctx.arc(0.25, -0.35, 0.5, Math.PI, Math.PI * 2);
        ctx.lineTo(0.75, -0.05); ctx.lineTo(-0.75, -0.05); ctx.closePath(); fill('#94A3B8');
        ctx.strokeStyle = blue; ctx.lineWidth = 0.16;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath(); ctx.moveTo(i * 0.4, 0.25); ctx.lineTo(i * 0.4 - 0.12, 0.75); ctx.stroke();
        }
        break;
      case 'wind':
        ctx.strokeStyle = ink; ctx.lineWidth = 0.16;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.moveTo(-0.9, i * 0.45);
          ctx.bezierCurveTo(-0.2, i * 0.45 - 0.25, 0.2, i * 0.45 + 0.25, 0.9, i * 0.45);
          ctx.stroke();
        }
        break;
      case 'sun':
        path(); ctx.arc(0, 0, 0.48, 0, Math.PI * 2); fill('#FBBF24');
        ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 0.14;
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * 0.62, Math.sin(a) * 0.62);
          ctx.lineTo(Math.cos(a) * 0.95, Math.sin(a) * 0.95);
          ctx.stroke();
        }
        break;
      case 'snow':
        ctx.strokeStyle = blue; ctx.lineWidth = 0.16;
        for (let i = 0; i < 3; i++) {
          const a = (i * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(-Math.cos(a) * 0.9, -Math.sin(a) * 0.9);
          ctx.lineTo(Math.cos(a) * 0.9, Math.sin(a) * 0.9);
          ctx.stroke();
        }
        break;
      case 'medalGold':
      case 'medalSilver':
      case 'medalBronze': {
        const color = name === 'medalGold' ? gold : name === 'medalSilver' ? '#C0C7D1' : '#C08457';
        path(); ctx.moveTo(-0.35, -0.95); ctx.lineTo(-0.05, -0.15);
        ctx.moveTo(0.35, -0.95); ctx.lineTo(0.05, -0.15);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.16; ctx.stroke();
        path(); ctx.arc(0, 0.35, 0.55, 0, Math.PI * 2); fill(color);
        break;
      }
      case 'calendar':
        path(); ctx.roundRect(-0.8, -0.7, 1.6, 1.55, 0.12); fill('#FFFDF5');
        ctx.fillStyle = red; ctx.fillRect(-0.8, -0.7, 1.6, 0.35);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.1;
        for (let i = 0; i < 2; i++) {
          ctx.beginPath(); ctx.moveTo(-0.55, 0.05 + i * 0.35); ctx.lineTo(0.55, 0.05 + i * 0.35); ctx.stroke();
        }
        break;
      case 'pin':
        path(); ctx.moveTo(0, 0.95); ctx.bezierCurveTo(-0.7, 0.15, -0.7, -0.75, 0, -0.75);
        ctx.bezierCurveTo(0.7, -0.75, 0.7, 0.15, 0, 0.95); ctx.closePath(); fill(red);
        path(); ctx.arc(0, -0.2, 0.22, 0, Math.PI * 2); fill('#FFFDF5');
        break;
      case 'hand':
        path(); ctx.roundRect(-0.45, -0.2, 0.9, 1.0, 0.3); fill('#FDBA74');
        for (let i = -1; i <= 1; i++) {
          path(); ctx.roundRect(i * 0.3 - 0.1, -0.95, 0.2, 0.8, 0.1); fill('#FDBA74');
        }
        break;
      case 'cart':
        path(); ctx.moveTo(-0.9, -0.8); ctx.lineTo(-0.6, -0.8); ctx.lineTo(-0.35, 0.35);
        ctx.lineTo(0.75, 0.35); ctx.lineTo(0.95, -0.45); ctx.lineTo(-0.5, -0.45);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.16; ctx.stroke();
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.arc(-0.25, 0.65, 0.16, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(0.65, 0.65, 0.16, 0, Math.PI * 2); ctx.fill();
        break;
      case 'tool':
        path(); ctx.arc(-0.35, -0.35, 0.42, 0.6, Math.PI * 1.9); ctx.strokeStyle = ink; ctx.lineWidth = 0.18; ctx.stroke();
        path(); ctx.moveTo(-0.05, -0.05); ctx.lineTo(0.8, 0.8);
        ctx.lineWidth = 0.26; ctx.stroke();
        break;
      case 'door':
        path(); ctx.roundRect(-0.55, -0.95, 1.1, 1.9, 0.1); fill('#B45309');
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath(); ctx.arc(0.28, 0.15, 0.1, 0, Math.PI * 2); ctx.fill();
        break;
      case 'sparkle':
        path();
        ctx.moveTo(0, -1); ctx.quadraticCurveTo(0.15, -0.15, 1, 0);
        ctx.quadraticCurveTo(0.15, 0.15, 0, 1);
        ctx.quadraticCurveTo(-0.15, 0.15, -1, 0);
        ctx.quadraticCurveTo(-0.15, -0.15, 0, -1);
        ctx.closePath(); fill(goldLight);
        break;
      case 'heart':
        path(); ctx.moveTo(0, 0.85);
        ctx.bezierCurveTo(-1.1, 0.05, -0.6, -0.95, 0, -0.35);
        ctx.bezierCurveTo(0.6, -0.95, 1.1, 0.05, 0, 0.85);
        ctx.closePath(); fill(red);
        break;
      case 'shield':
        path(); ctx.moveTo(0, -0.95); ctx.lineTo(0.85, -0.65); ctx.lineTo(0.75, 0.3);
        ctx.quadraticCurveTo(0.6, 0.85, 0, 1);
        ctx.quadraticCurveTo(-0.6, 0.85, -0.75, 0.3); ctx.lineTo(-0.85, -0.65);
        ctx.closePath(); fill('#60A5FA');
        break;
      case 'link': {
        ctx.rotate(-Math.PI / 4);
        const drawRing = (ox: number) => {
          path();
          ctx.roundRect(ox - 0.56, -0.34, 1.12, 0.68, 0.34);
          ctx.strokeStyle = ink;
          ctx.lineWidth = 0.34;
          ctx.stroke();
          ctx.strokeStyle = '#EDE9FE';
          ctx.lineWidth = 0.16;
          ctx.stroke();
        };
        drawRing(-0.34);
        drawRing(0.34);
        break;
      }
      case 'truck':
        path(); ctx.roundRect(-0.95, -0.58, 1.2, 0.96, 0.14); fill('#FFFDF5');
        path(); ctx.roundRect(0.2, -0.32, 0.72, 0.7, 0.14); fill(gold);
        ctx.fillStyle = blue; ctx.fillRect(0.36, -0.2, 0.4, 0.26);
        path(); ctx.arc(-0.48, 0.52, 0.26, 0, Math.PI * 2); fill('#2B2B2B');
        path(); ctx.arc(0.54, 0.52, 0.26, 0, Math.PI * 2); fill('#2B2B2B');
        break;
      case 'balance':
        path(); ctx.moveTo(0, -0.75); ctx.lineTo(0, 0.75);
        ctx.moveTo(-0.48, 0.75); ctx.lineTo(0.48, 0.75);
        ctx.moveTo(-0.82, -0.45); ctx.lineTo(0.82, -0.45);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.18; ctx.stroke();
        path(); ctx.arc(-0.72, 0.08, 0.28, 0, Math.PI); fill(gold);
        path(); ctx.arc(0.72, 0.08, 0.28, 0, Math.PI); fill(gold);
        break;
      case 'cake':
        path(); ctx.roundRect(-0.85, 0.05, 1.7, 0.8, 0.1); fill('#F9B6C4');
        path(); ctx.roundRect(-0.65, -0.35, 1.3, 0.45, 0.1); fill('#FDE68A');
        ctx.fillStyle = red; ctx.fillRect(-0.08, -0.95, 0.16, 0.5);
        break;
      case 'cup':
        path(); ctx.moveTo(-0.55, -0.9); ctx.lineTo(0.55, -0.9); ctx.lineTo(0.4, 0.85);
        ctx.lineTo(-0.4, 0.85); ctx.closePath(); fill('#FDE68A');
        ctx.fillStyle = '#10B981'; ctx.fillRect(0.1, -1.15, 0.14, 0.45);
        break;
      case 'lantern':
        path(); ctx.ellipse(0, 0.05, 0.62, 0.78, 0, 0, Math.PI * 2); fill(red);
        ctx.fillStyle = gold; ctx.fillRect(-0.3, -0.95, 0.6, 0.18);
        ctx.fillRect(-0.3, 0.8, 0.6, 0.18);
        break;
      case 'cat':
      case 'dog': {
        path(); ctx.arc(0, 0.05, 0.8, 0, Math.PI * 2); fill('#FDBA74');
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.arc(-0.28, -0.05, 0.1, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(0.28, -0.05, 0.1, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(0, 0.25, 0.1, 0, Math.PI * 2); ctx.fill();
        break;
      }
      case 'paw':
        path(); ctx.ellipse(0, 0.35, 0.55, 0.45, 0, 0, Math.PI * 2); fill('#FDBA74');
        for (let i = 0; i < 3; i++) {
          path(); ctx.arc(-0.45 + i * 0.45, -0.45, 0.22, 0, Math.PI * 2); fill('#FDBA74');
        }
        break;
      case 'coin':
        path(); ctx.arc(0, 0, 0.88, 0, Math.PI * 2); fill(gold);
        path(); ctx.arc(0, 0, 0.56, 0, Math.PI * 2);
        ctx.strokeStyle = goldLight; ctx.lineWidth = 0.14; ctx.stroke();
        ctx.strokeStyle = ink; ctx.lineWidth = 0.14;
        path();
        ctx.moveTo(-0.26, -0.34); ctx.lineTo(0, 0); ctx.lineTo(0.26, -0.34);
        ctx.moveTo(0, 0); ctx.lineTo(0, 0.44);
        ctx.moveTo(-0.28, 0.06); ctx.lineTo(0.28, 0.06);
        ctx.moveTo(-0.28, 0.25); ctx.lineTo(0.28, 0.25);
        ctx.stroke();
        break;
      case 'search':
        // Cel-shaded magnifying scanner lens with crosshair tick & handle
        path(); ctx.moveTo(0.26, 0.26); ctx.lineTo(0.88, 0.88);
        ctx.strokeStyle = ink; ctx.lineWidth = 0.34; ctx.stroke();
        ctx.strokeStyle = gold; ctx.lineWidth = 0.18; ctx.stroke();
        ctx.strokeStyle = ink; ctx.lineWidth = 0.18;
        path(); ctx.arc(-0.14, -0.14, 0.62, 0, Math.PI * 2); fill('#BAE6FD');
        path(); ctx.arc(-0.32, -0.32, 0.2, Math.PI * 0.9, Math.PI * 1.65);
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 0.14; ctx.stroke();
        break;
      case 'radar':
        // Cel-shaded diagnostic radar scope
        path(); ctx.arc(0, 0, 0.9, 0, Math.PI * 2); fill('#EDE9FE');
        ctx.strokeStyle = '#7C3AED'; ctx.lineWidth = 0.14;
        path(); ctx.arc(0, 0, 0.5, 0, Math.PI * 2); ctx.stroke();
        path(); ctx.moveTo(0, 0); ctx.lineTo(0.62, -0.52);
        ctx.strokeStyle = red; ctx.lineWidth = 0.2; ctx.stroke();
        path(); ctx.arc(0, 0, 0.18, 0, Math.PI * 2);
        ctx.fillStyle = '#7C3AED'; ctx.fill();
        break;
      case 'play':
        // Cel-shaded video/action badge with crisp triangle
        path(); ctx.roundRect(-0.92, -0.78, 1.84, 1.56, 0.38); fill('#F97316');
        path(); ctx.moveTo(-0.28, -0.44); ctx.lineTo(0.52, 0); ctx.lineTo(-0.28, 0.44);
        ctx.closePath(); ctx.fillStyle = '#FFFDF5'; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 0.12; ctx.stroke();
        break;
      case 'strap':
        // Cel-shaded bungee ratchet strap & center lock clasp
        ctx.strokeStyle = ink; ctx.lineWidth = 0.42;
        path(); ctx.moveTo(-0.86, -0.72); ctx.lineTo(0.86, 0.72);
        ctx.moveTo(0.86, -0.72); ctx.lineTo(-0.86, 0.72); ctx.stroke();
        ctx.strokeStyle = gold; ctx.lineWidth = 0.22;
        path(); ctx.moveTo(-0.86, -0.72); ctx.lineTo(0.86, 0.72);
        ctx.moveTo(0.86, -0.72); ctx.lineTo(-0.86, 0.72); ctx.stroke();
        ctx.strokeStyle = ink; ctx.lineWidth = 0.16;
        path(); ctx.roundRect(-0.46, -0.34, 0.92, 0.68, 0.16); fill('#16A34A');
        ctx.fillStyle = '#FFFDF5';
        ctx.fillRect(-0.18, -0.1, 0.36, 0.2);
        break;
      case 'bulb':
        path(); ctx.arc(0, -0.18, 0.62, Math.PI * 0.78, Math.PI * 0.22, false);
        ctx.lineTo(0.28, 0.48); ctx.lineTo(-0.28, 0.48); ctx.closePath(); fill('#FACC15');
        path(); ctx.roundRect(-0.26, 0.48, 0.52, 0.34, 0.1); fill('#94A3B8');
        break;
      case 'stamp':
        path(); ctx.roundRect(-0.78, -0.78, 1.56, 1.56, 0.24); fill('#FEE2E2');
        ctx.strokeStyle = red; ctx.lineWidth = 0.18; ctx.stroke();
        path(); ctx.arc(0, 0, 0.42, 0, Math.PI * 2);
        ctx.strokeStyle = red; ctx.lineWidth = 0.14; ctx.stroke();
        break;
      case 'city':
        path(); ctx.rect(-0.85, -0.2, 0.48, 1.05); fill('#94A3B8');
        path(); ctx.rect(-0.32, -0.82, 0.64, 1.67); fill('#60A5FA');
        path(); ctx.rect(0.38, -0.42, 0.48, 1.27); fill('#F59E0B');
        ctx.fillStyle = '#FFFDF5';
        ctx.fillRect(-0.14, -0.58, 0.12, 0.18);
        ctx.fillRect(0.06, -0.58, 0.12, 0.18);
        ctx.fillRect(-0.14, -0.22, 0.12, 0.18);
        ctx.fillRect(0.06, -0.22, 0.12, 0.18);
        break;
      case 'gem':
        path();
        ctx.moveTo(-0.55, -0.75); ctx.lineTo(0.55, -0.75); ctx.lineTo(0.95, -0.15);
        ctx.lineTo(0, 0.9); ctx.lineTo(-0.95, -0.15); ctx.closePath();
        fill(blue);
        break;
      case 'anchor':
        ctx.strokeStyle = ink; ctx.lineWidth = 0.2;
        path(); ctx.moveTo(0, -0.75); ctx.lineTo(0, 0.72);
        ctx.moveTo(-0.48, -0.32); ctx.lineTo(0.48, -0.32); ctx.stroke();
        path(); ctx.arc(0, 0.15, 0.62, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        path(); ctx.arc(0, -0.75, 0.2, 0, Math.PI * 2); fill(gold);
        break;
      case 'siren':
        path(); ctx.arc(0, 0.12, 0.72, Math.PI, 0); ctx.lineTo(0.85, 0.68); ctx.lineTo(-0.85, 0.68);
        ctx.closePath(); fill(red);
        ctx.strokeStyle = gold; ctx.lineWidth = 0.16;
        path(); ctx.moveTo(0, -0.95); ctx.lineTo(0, -0.72);
        ctx.moveTo(-0.68, -0.68); ctx.lineTo(-0.5, -0.5);
        ctx.moveTo(0.68, -0.68); ctx.lineTo(0.5, -0.5); ctx.stroke();
        break;
      case 'water':
        path();
        ctx.moveTo(0, -0.92);
        ctx.bezierCurveTo(0.75, -0.05, 0.75, 0.85, 0, 0.85);
        ctx.bezierCurveTo(-0.75, 0.85, -0.75, -0.05, 0, -0.92);
        ctx.closePath(); fill(blue);
        break;
      case 'mountain':
        path(); ctx.moveTo(-0.95, 0.78); ctx.lineTo(-0.15, -0.82); ctx.lineTo(0.55, 0.78); ctx.closePath(); fill('#94A3B8');
        path(); ctx.moveTo(0.05, 0.78); ctx.lineTo(0.52, -0.35); ctx.lineTo(0.95, 0.78); ctx.closePath(); fill('#64748B');
        break;
      case 'tower':
        path(); ctx.roundRect(-0.52, 0.25, 1.04, 0.58, 0.1); fill(gold);
        path(); ctx.roundRect(-0.42, -0.32, 0.84, 0.52, 0.1); fill('#FDBA74');
        path(); ctx.roundRect(-0.32, -0.88, 0.64, 0.5, 0.1); fill('#BAE6FD');
        break;
      case 'compass':
        path(); ctx.arc(0, 0, 0.88, 0, Math.PI * 2); fill('#FFFDF5');
        path(); ctx.moveTo(0, -0.58); ctx.lineTo(0.24, 0); ctx.lineTo(-0.24, 0); ctx.closePath();
        ctx.fillStyle = red; ctx.fill();
        path(); ctx.moveTo(0, 0.58); ctx.lineTo(0.24, 0); ctx.lineTo(-0.24, 0); ctx.closePath();
        ctx.fillStyle = '#3B82F6'; ctx.fill();
        break;
      case 'ruler':
        path(); ctx.roundRect(-0.92, -0.38, 1.84, 0.76, 0.12); fill('#FDE68A');
        ctx.strokeStyle = ink; ctx.lineWidth = 0.14;
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath(); ctx.moveTo(i * 0.34, -0.38); ctx.lineTo(i * 0.34, i % 2 === 0 ? 0.05 : -0.1); ctx.stroke();
        }
        break;
      case 'road':
        path(); ctx.moveTo(-0.4, -0.88); ctx.lineTo(0.4, -0.88); ctx.lineTo(0.88, 0.88); ctx.lineTo(-0.88, 0.88);
        ctx.closePath(); fill('#64748B');
        ctx.strokeStyle = '#FFFDF5'; ctx.lineWidth = 0.16;
        path(); ctx.moveTo(0, -0.62); ctx.lineTo(0, -0.18); ctx.moveTo(0, 0.16); ctx.lineTo(0, 0.66); ctx.stroke();
        break;
      case 'arrowLeft':
        path(); ctx.moveTo(0.55, -0.68); ctx.lineTo(-0.62, 0); ctx.lineTo(0.55, 0.68);
        ctx.closePath(); fill(gold);
        break;
      case 'arrowRight':
        path(); ctx.moveTo(-0.55, -0.68); ctx.lineTo(0.62, 0); ctx.lineTo(-0.55, 0.68);
        ctx.closePath(); fill(gold);
        break;
      case 'arrowDown':
        path(); ctx.moveTo(-0.68, -0.52); ctx.lineTo(0, 0.65); ctx.lineTo(0.68, -0.52);
        ctx.closePath(); fill(gold);
        break;
      case 'starEmpty': {
        path();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rr = i % 2 === 0 ? 0.92 : 0.4;
          const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); fill('#F3E8D2');
        break;
      }
      default:
        path(); ctx.arc(0, 0, 0.28, 0, Math.PI * 2); fill(gold);
        break;
    }
    ctx.restore();
  }

  /** Cel-shaded gold coin used across wallet / prices / receipts. */
  public static drawCoinIcon(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number
  ): void {
    ctx.save();
    // Drop shadow
    ctx.fillStyle = 'rgba(58, 33, 17, 0.25)';
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.12, r, 0, Math.PI * 2);
    ctx.fill();
    // Rim + face
    ctx.fillStyle = '#B45309';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
    ctx.fill();
    // Top-left sheen
    ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.25, cy - r * 0.28, r * 0.42, r * 0.3, -0.6, 0, Math.PI * 2);
    ctx.fill();
    // Embossed ¥
    ctx.fillStyle = '#92400E';
    ctx.font = `900 ${Math.max(7, Math.round(r * 1.15))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '¥', cx, cy + r * 0.06);
    ctx.restore();
  }

  public static drawParcelFace(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    mood: ParcelFaceMood,
    ink: string = INK
  ): void {
    const eyeR = Math.max(1.1, size * 0.12);
    const eyeDx = size * 0.22;
    const eyeY = cy - size * 0.08;

    ctx.save();
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = Math.max(1, size * 0.1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Darkened gloom forehead ("倒置黑脸")
    if (mood === 'dizzy') {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.32)';
      ctx.beginPath();
      ctx.ellipse(cx, cy - size * 0.22, size * 0.44, size * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink;
    }

    // Icy cold rosy-blue cheeks + frost tint ("冷链冒冷气")
    if (mood === 'cold') {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.42)';
      ctx.beginPath();
      ctx.arc(cx - eyeDx * 1.25, cy + size * 0.08, size * 0.11, 0, Math.PI * 2);
      ctx.arc(cx + eyeDx * 1.25, cy + size * 0.08, size * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink;
    }

    if (mood === 'dizzy') {
      // × × eyes
      for (const sx of [-1, 1]) {
        const ex = cx + sx * eyeDx;
        ctx.beginPath();
        ctx.moveTo(ex - eyeR, eyeY - eyeR);
        ctx.lineTo(ex + eyeR, eyeY + eyeR);
        ctx.moveTo(ex + eyeR, eyeY - eyeR);
        ctx.lineTo(ex - eyeR, eyeY + eyeR);
        ctx.stroke();
      }
    } else if (mood === 'cry') {
      // Squeezed > < crying eyes + blue tear streams
      for (const sx of [-1, 1]) {
        const ex = cx + sx * eyeDx;
        ctx.beginPath();
        if (sx < 0) {
          ctx.moveTo(ex - eyeR, eyeY - eyeR * 0.7);
          ctx.lineTo(ex + eyeR * 0.7, eyeY);
          ctx.lineTo(ex - eyeR, eyeY + eyeR * 0.7);
        } else {
          ctx.moveTo(ex + eyeR, eyeY - eyeR * 0.7);
          ctx.lineTo(ex - eyeR * 0.7, eyeY);
          ctx.lineTo(ex + eyeR, eyeY + eyeR * 0.7);
        }
        ctx.stroke();

        // Streaming tears
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.roundRect(ex - eyeR * 0.45, eyeY + eyeR * 0.6, eyeR * 0.9, size * 0.28, eyeR * 0.4);
        ctx.fill();
        ctx.fillStyle = ink;
      }
    } else {
      // Round eyes with a tiny highlight
      for (const sx of [-1, 1]) {
        const ex = cx + sx * eyeDx;
        ctx.beginPath();
        ctx.arc(ex, eyeY, eyeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(ex - eyeR * 0.3, eyeY - eyeR * 0.35, eyeR * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink;
      }
    }

    const mouthY = cy + size * 0.22;
    if (mood === 'happy') {
      ctx.beginPath();
      ctx.arc(cx, mouthY - size * 0.06, size * 0.16, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (mood === 'worried') {
      ctx.beginPath();
      ctx.moveTo(cx - size * 0.16, mouthY);
      ctx.lineTo(cx + size * 0.16, mouthY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - eyeDx - eyeR, eyeY - eyeR * 2.4);
      ctx.lineTo(cx - eyeDx + eyeR, eyeY - eyeR * 1.6);
      ctx.moveTo(cx + eyeDx + eyeR, eyeY - eyeR * 2.4);
      ctx.lineTo(cx + eyeDx - eyeR, eyeY - eyeR * 1.6);
      ctx.stroke();
    } else if (mood === 'dizzy') {
      // Wavy dizzy mouth
      ctx.beginPath();
      ctx.moveTo(cx - size * 0.18, mouthY);
      ctx.quadraticCurveTo(cx - size * 0.06, mouthY - size * 0.09, cx, mouthY);
      ctx.quadraticCurveTo(cx + size * 0.06, mouthY + size * 0.09, cx + size * 0.18, mouthY);
      ctx.stroke();
    } else if (mood === 'cry') {
      // Wailing mouth
      ctx.fillStyle = '#E11D48';
      ctx.beginPath();
      ctx.ellipse(cx, mouthY + size * 0.02, size * 0.14, size * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (mood === 'cold') {
      // Shivering wavy grin + tiny frost puffs
      ctx.beginPath();
      ctx.moveTo(cx - size * 0.16, mouthY - size * 0.03);
      ctx.lineTo(cx - size * 0.05, mouthY + size * 0.04);
      ctx.lineTo(cx + size * 0.05, mouthY - size * 0.03);
      ctx.lineTo(cx + size * 0.16, mouthY + size * 0.04);
      ctx.stroke();

      // Tiny frost mist puffs above cheeks
      ctx.fillStyle = 'rgba(224, 242, 254, 0.92)';
      ctx.beginPath();
      ctx.arc(cx + size * 0.34, cy - size * 0.22, size * 0.08, 0, Math.PI * 2);
      ctx.arc(cx + size * 0.42, cy - size * 0.31, size * 0.06, 0, Math.PI * 2);
      ctx.fill();
    } else if (mood === 'sweat') {
      // Tense grimace + big dripping sweat drop on temple
      ctx.beginPath();
      ctx.arc(cx, mouthY + size * 0.08, size * 0.15, 1.15 * Math.PI, 1.85 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - eyeDx - eyeR, eyeY - eyeR * 2.5);
      ctx.lineTo(cx - eyeDx + eyeR, eyeY - eyeR * 1.7);
      ctx.moveTo(cx + eyeDx + eyeR, eyeY - eyeR * 2.5);
      ctx.lineTo(cx + eyeDx - eyeR, eyeY - eyeR * 1.7);
      ctx.stroke();

      // Glossy blue sweat drop
      ctx.fillStyle = '#38BDF8';
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = Math.max(0.8, size * 0.06);
      ctx.beginPath();
      ctx.moveTo(cx + size * 0.36, cy - size * 0.34);
      ctx.quadraticCurveTo(cx + size * 0.46, cy - size * 0.16, cx + size * 0.36, cy - size * 0.12);
      ctx.quadraticCurveTo(cx + size * 0.26, cy - size * 0.16, cx + size * 0.36, cy - size * 0.34);
      ctx.fill();
      ctx.stroke();
    } else {
      // Scared: open "o" mouth + raised brows
      ctx.beginPath();
      ctx.arc(cx, mouthY, size * 0.13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - eyeDx - eyeR, eyeY - eyeR * 2.6);
      ctx.lineTo(cx - eyeDx + eyeR, eyeY - eyeR * 2.1);
      ctx.moveTo(cx + eyeDx + eyeR, eyeY - eyeR * 2.6);
      ctx.lineTo(cx + eyeDx - eyeR, eyeY - eyeR * 2.1);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Circular cream sticker with a tiny parcel face (pickup cards, tray items). */
  public static drawParcelMoodBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    mood: ParcelFaceMood
  ): void {
    ctx.save();
    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    this.drawParcelFace(ctx, x, y - r * 0.05, r * 1.35, mood, INK);
    ctx.restore();
  }

  /**
   * Draws remastered cel-shaded 2.5D Guochao street neighbor sprites driven by
   * the hierarchical skeletal animation rig (NpcRig.ts).
   */
  /**
   * Non-codex doorstep contacts: simple, distinct busts so proxies never reuse
   * a codex neighbour's portrait. Several contacts may share a template.
   */
  public static drawTransientCharacter(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    contact: Pick<TransientContact, 'portrait' | 'color'>,
    scale: number = 1,
    time: number = 0
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const bob = Math.sin(time * 3.2) * 0.9;
    const wave = Math.sin(time * 6.0) * 0.16;

    // Ground contact shadow matching NpcRig
    ctx.fillStyle = 'rgba(58, 33, 17, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 15, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Articulated legs & shoes (feet anchored cleanly at y = -2..0)
    const pantsCol =
      contact.portrait === 'guard' || contact.portrait === 'staff'
        ? '#1E293B'
        : contact.portrait === 'worker'
          ? '#1E3A5F'
          : '#334155';
    const shoeCol = contact.portrait === 'cleaner' ? '#64748B' : '#EA6A36';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.0;
    ctx.fillStyle = pantsCol;
    ctx.beginPath();
    ctx.roundRect(-8.5, -13, 7, 11, 2.5);
    ctx.roundRect(1.5, -13, 7, 11, 2.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = shoeCol;
    ctx.beginPath();
    ctx.roundRect(-9.5, -4.5, 8.2, 4.5, 2);
    ctx.roundRect(1.3, -4.5, 8.2, 4.5, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.fillRect(-8.4, -1.6, 6, 1.2);
    ctx.fillRect(2.4, -1.6, 6, 1.2);

    // Upper body breathing root
    ctx.save();
    ctx.translate(0, bob);

    // Back waving / gesturing arm (left)
    ctx.save();
    ctx.translate(-11.5, -31);
    ctx.rotate(-0.45 + wave);
    ctx.fillStyle = contact.portrait === 'courier' ? '#FFFDF5' : contact.color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.roundRect(-3.2, -2, 6.4, 13, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FAD1B2';
    ctx.beginPath();
    ctx.arc(0, 11.5, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Torso outfit with cel-shading band & role trim
    ctx.fillStyle = contact.color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-12.5, -36, 25, 25, 7);
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(58, 33, 17, 0.16)';
    ctx.fillRect(-13, -18, 26, 8);
    if (contact.portrait === 'courier') {
      ctx.fillStyle = '#FFE833';
      ctx.fillRect(-13, -36, 26, 7);
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(-11, -23, 22, 3);
    } else if (contact.portrait === 'worker') {
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(-13, -24, 26, 3.5);
      ctx.fillRect(-6, -36, 3, 25);
      ctx.fillRect(3, -36, 3, 25);
    } else if (contact.portrait === 'guard') {
      ctx.fillStyle = '#1E3A5F';
      ctx.fillRect(-13, -36, 26, 25);
      ctx.fillStyle = '#60A5FA';
      ctx.fillRect(-13, -36, 26, 6);
    } else if (contact.portrait === 'vendor' || contact.portrait === 'cleaner') {
      // Bib apron with crisp cream pocket
      ctx.fillStyle = contact.portrait === 'cleaner' ? '#E0E7FF' : '#FFFDF5';
      ctx.fillRect(-9.5, -28, 19, 17);
    } else {
      // staff crisp white collar V & badge
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.moveTo(-6, -36);
      ctx.lineTo(0, -26);
      ctx.lineTo(6, -36);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-12.5, -36, 25, 25, 7);
    ctx.stroke();

    // Role chest badge / apron pocket detail
    if (contact.portrait === 'guard') {
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(-5.5, -27, 2.3, 0, Math.PI * 2);
      ctx.fill();
    } else if (contact.portrait === 'staff') {
      ctx.fillStyle = '#FEF08A';
      ctx.fillRect(3, -27, 5, 3.5);
      ctx.strokeRect(3, -27, 5, 3.5);
    }

    // Neck + 2.5D Guochao Head (matching NpcRig headR ~ 11.2, anime catchlight eyes, blush)
    ctx.fillStyle = '#FAD1B2';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.1;
    ctx.fillRect(-3.6, -40, 7.2, 6);

    ctx.beginPath();
    ctx.arc(0, -47.5, 11.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Expressive eyes with white catchlights & cheerful rosy blush
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(-3.8, -46.8, 1.65, 0, Math.PI * 2);
    ctx.arc(3.8, -46.8, 1.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-4.3, -47.4, 0.58, 0, Math.PI * 2);
    ctx.arc(3.3, -47.4, 0.58, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(244, 114, 114, 0.45)';
    ctx.beginPath();
    ctx.ellipse(-6.5, -44.2, 2.3, 1.3, 0, 0, Math.PI * 2);
    ctx.ellipse(6.5, -44.2, 2.3, 1.3, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, -43.6, 2.9, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    // Role-specific hair & headgear
    ctx.lineWidth = 2.0;
    if (contact.portrait === 'guard') {
      ctx.fillStyle = '#1E3A5F';
      ctx.beginPath();
      ctx.roundRect(-11.5, -60, 23, 8.5, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(-13, -53, 26, 3.8, 1.8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(0, -56, 2.3, 0, Math.PI * 2);
      ctx.fill();
    } else if (contact.portrait === 'courier') {
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.arc(0, -49.5, 11.8, Math.PI, 0);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.roundRect(-13, -51, 20, 3.4, 1.6);
      ctx.fill();
      ctx.stroke();
    } else if (contact.portrait === 'worker') {
      // Safety hard hat with ridge & visor
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(0, -50, 12, Math.PI, 0);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FDE047';
      ctx.fillRect(-2, -62, 4, 10);
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.roundRect(-13.2, -52, 26.4, 3.6, 1.8);
      ctx.fill();
      ctx.stroke();
    } else if (contact.portrait === 'vendor') {
      // Warm hair + sun visor cap
      ctx.fillStyle = '#543523';
      ctx.beginPath();
      ctx.arc(0, -49.5, 11.4, Math.PI * 0.96, Math.PI * 2.04);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FDE68A';
      ctx.beginPath();
      ctx.roundRect(-13.5, -52, 27, 4.2, 2);
      ctx.fill();
      ctx.stroke();
    } else if (contact.portrait === 'cleaner') {
      // Hair bun + crisp cloth kerchief headband
      ctx.fillStyle = '#3B2516';
      ctx.beginPath();
      ctx.arc(0, -59, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#A5B4FC';
      ctx.beginPath();
      ctx.arc(0, -49.5, 11.6, Math.PI, 0);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#E0E7FF';
      ctx.beginPath();
      ctx.roundRect(-11.8, -51.5, 23.6, 3.4, 1.5);
      ctx.fill();
      ctx.stroke();
    } else {
      // staff: neat layered bangs & hairclip
      ctx.fillStyle = '#4A2C18';
      ctx.beginPath();
      ctx.arc(0, -49.5, 11.6, Math.PI * 0.9, Math.PI * 2.1);
      ctx.quadraticCurveTo(3, -53, -10.5, -47);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(5, -54, 4.5, 2.2);
    }

    // Right arm holding role-defining prop (clipboard / scanner / walkie / broom / bag)
    ctx.save();
    ctx.translate(11.5, -31);
    ctx.rotate(0.32 - wave * 0.5);
    ctx.fillStyle = contact.portrait === 'courier' ? '#FFFDF5' : contact.color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.roundRect(-3.2, -2, 6.4, 12.5, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = contact.portrait === 'cleaner' ? '#FDE047' : '#FAD1B2';
    ctx.beginPath();
    ctx.arc(0, 11, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Prop held in right hand
    if (contact.portrait === 'guard') {
      // Walkie-talkie
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.roundRect(-2.5, 4, 5.5, 9, 1.5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(1, 4);
      ctx.lineTo(2, -2);
      ctx.stroke();
    } else if (contact.portrait === 'cleaner') {
      // Broom handle leaning neatly
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(2, -16);
      ctx.lineTo(6, 26);
      ctx.stroke();
    } else if (contact.portrait === 'vendor') {
      // Warm kraft delivery bag
      ctx.fillStyle = '#F3D3A4';
      ctx.beginPath();
      ctx.roundRect(-4, 9, 10, 10, 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // Handheld scanner / clipboard pad
      ctx.fillStyle = contact.portrait === 'courier' ? '#0EA5E9' : '#FFFDF5';
      ctx.beginPath();
      ctx.roundRect(-3, 7, 8, 10, 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore(); // breathe
    ctx.restore();
  }

  public static drawNeighborCharacter(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    id: NeighborProfile['id'],
    scale: number = 1,
    waving: boolean = false,
    time: number = 0,
    actionMode?: NpcActionMode,
    phaseSeed: number = 0
  ): void {
    drawNpcWithSkeleton(ctx, x, y, id, scale, waving, time, actionMode, phaseSeed);
  }

  /**
   * Glossy candy pill button matching Reference Image 4 ("准备接单")
   */
  public static drawCandyButton(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
    theme: 'gold' | 'green' | 'cream' | 'gray' = 'gold',
    fontSize: number = 19,
    pressed: boolean = false
  ): void {
    ctx.save();
    const sf = viewportAdapter.scaleFactor;
    const lip = Math.max(2.5, 4 * sf);
    const dy = pressed ? Math.max(2, 3 * sf) : 0;

    let topCol = '#FFE066';
    let botCol = '#F5AF23';
    let shadowCol = '#B47212';
    let textCol = '#5A2E0E';

    if (theme === 'green') {
      topCol = '#4ADE80';
      botCol = '#16A34A';
      shadowCol = '#14532D';
      textCol = '#FFFFFF';
    } else if (theme === 'cream') {
      topCol = '#FFFDF7';
      botCol = '#EFE5D1';
      shadowCol = '#B59E7A';
      textCol = '#5A2E0E';
    } else if (theme === 'gray') {
      topCol = '#CBD5E1';
      botCol = '#94A3B8';
      shadowCol = '#475569';
      textCol = '#FFFFFF';
    }

    // Outer ambient glow for gold/green
    if (theme === 'gold') {
      ctx.fillStyle = 'rgba(253, 224, 71, 0.35)';
      ctx.beginPath();
      ctx.roundRect(x - 4 * sf, y - 3 * sf + dy, w + 8 * sf, h + 10 * sf, h / 2 + 4 * sf);
      ctx.fill();
    }

    // Bottom 3D lip
    ctx.fillStyle = shadowCol;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.6, 2.6 * sf);
    ctx.beginPath();
    ctx.roundRect(x, y + lip, w, h, h / 2);
    ctx.fill();
    ctx.stroke();

    // Main candy face
    const grad = ctx.createLinearGradient(0, y + dy, 0, y + h + dy);
    grad.addColorStop(0, topCol);
    grad.addColorStop(1, botCol);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(x, y + dy, w, h, h / 2);
    ctx.fill();
    ctx.stroke();

    // Inner glossy shine strip
    ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.beginPath();
    ctx.roundRect(x + 12 * sf, y + 4 * sf + dy, Math.max(4, w - 24 * sf), h * 0.34, h * 0.2);
    ctx.fill();

    // Text
    ctx.fillStyle = textCol;
    ctx.font = `bold ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, text, x + w / 2, y + h / 2 + dy + sf, Math.max(20, w - 16 * sf));

    ctx.restore();
  }

  public static drawBackButton(ctx: CanvasRenderingContext2D, x: number, y: number, size: number = 38): void {
    ctx.save();
    const k = size / 38;
    const rad = 11 * k;
    ctx.fillStyle = 'rgba(74, 44, 24, 0.25)';
    ctx.beginPath();
    ctx.roundRect(x, y + 3 * k, size, size, rad);
    ctx.fill();

    ctx.fillStyle = '#FFF9EC';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.4, 2.2 * k);
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, rad);
    ctx.fill();
    ctx.stroke();

    // Back curved arrow
    ctx.strokeStyle = '#8C542B';
    ctx.lineWidth = Math.max(1.6, 2.6 * k);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const cx = x + size / 2;
    const cy = y + size / 2;
    ctx.beginPath();
    ctx.moveTo(cx + 7 * k, cy + 4 * k);
    ctx.quadraticCurveTo(cx + 7 * k, cy - 5 * k, cx - 5 * k, cy - 4 * k);
    ctx.moveTo(cx - 2 * k, cy - 9 * k);
    ctx.lineTo(cx - 8 * k, cy - 4 * k);
    ctx.lineTo(cx - 2 * k, cy + 1 * k);
    ctx.stroke();
    ctx.restore();
  }

  public static drawCreamPanel(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number = 14
  ): void {
    const sf = viewportAdapter.scaleFactor;
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.2)';
    ctx.beginPath();
    ctx.roundRect(x + 2 * sf, y + 4 * sf, w, h, radius);
    ctx.fill();

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.4, 2.2 * sf);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
