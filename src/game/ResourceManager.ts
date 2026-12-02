/**
 * Resource Manager for hand-crafted 2.5D Guochao Cartoon Art on Canvas.
 * Pre-renders complex static backdrops onto offscreen canvases via PlatformAdapter
 * for 60fps performance and WeChat Mini Game portability.
 */

import { platform, OffscreenCanvasSurface } from './PlatformAdapter';
import { DistrictPhase, NeighborProfile, ParcelType, RouteColor, ROUTE_COLOR_NAMES } from './GameConfig';
import { ParcelInstance } from './PackingSystem';
import { spriteManager } from './SpriteManager';

const INK = '#4A2C18';

export class ResourceManager {
  private static bgCache: Partial<Record<DistrictPhase, OffscreenCanvasSurface>> = {};
  private static initialized: boolean = false;

  public static preloadAssets(): void {
    if (this.initialized) return;
    this.initialized = true;

    const p1 = platform.createOffscreenCanvas(375, 667);
    if (p1) {
      this.paintStreetBackdrop(p1.ctx, 375, 667, 'phase1');
      this.bgCache.phase1 = p1;
    }

    const p2 = platform.createOffscreenCanvas(375, 667);
    if (p2) {
      this.paintStreetBackdrop(p2.ctx, 375, 667, 'phase2');
      this.bgCache.phase2 = p2;
    }
  }

  public static getStreetBackdrop(phase: DistrictPhase): HTMLCanvasElement | null {
    if (!this.initialized) this.preloadAssets();
    return this.bgCache[phase]?.canvas || null;
  }

  /**
   * Paints the remastered 2.5D Guochao Cartoon Chinese Old Street (Phase 1)
   * or Neon Night Market (Phase 2) onto an offscreen canvas.
   */
  private static paintStreetBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, phase: DistrictPhase): void {
    const isNight = phase === 'phase2';
    const outline = '#3A2111';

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
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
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
      ctx.moveTo(sunX - 24, sunY);
      ctx.lineTo(sunX + 34, sunY);
      ctx.lineTo(w * 0.92, h * 0.68);
      ctx.lineTo(w * 0.14, h * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      // Twinkling night stars
      ctx.fillStyle = 'rgba(255, 250, 210, 0.78)';
      for (let i = 0; i < 16; i++) {
        const sx = (i * 67 + 19) % w;
        const sy = 14 + ((i * 41) % 110);
        ctx.beginPath();
        ctx.arc(sx, sy, (i % 2) + 1.1, 0, Math.PI * 2);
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
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(w * 0.35, h * 0.35);
    ctx.lineTo(w * 0.17, h);
    ctx.moveTo(w * 0.65, h * 0.35);
    ctx.lineTo(w * 0.83, h);
    ctx.stroke();

    // Perspective cobblestone flagstones
    ctx.strokeStyle = isNight ? 'rgba(26, 22, 42, 0.36)' : 'rgba(84, 58, 38, 0.2)';
    ctx.lineWidth = 1.3;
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
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.38);
    ctx.quadraticCurveTo(w * 0.13, h * 0.63, w * 0.25, h);
    ctx.stroke();

    ctx.strokeStyle = isNight ? 'rgba(254, 240, 138, 0.85)' : 'rgba(255, 253, 244, 0.92)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.38);
    ctx.quadraticCurveTo(w * 0.13, h * 0.63, w * 0.25, h);
    ctx.stroke();

    // 4. Flanking Multi-Story Chinese Shopfronts, Signboards & Crimson Lanterns
    this.paintSideBuildings(ctx, w, h, isNight);

    // 5. Blue Street Signpost ("清风老街" / "星光夜市") + Info Board on Left Curb
    ctx.save();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.2;
    ctx.fillStyle = '#8F847B';
    ctx.fillRect(16, h * 0.41, 4.5, 165);
    ctx.strokeRect(16, h * 0.41, 4.5, 165);

    // Directory sign frame below street plaque
    ctx.fillStyle = '#3B6E9C';
    ctx.beginPath();
    ctx.roundRect(22, h * 0.47, 36, 56, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.fillRect(26, h * 0.47 + 6, 28, 38);

    // Top blue street name plaque
    ctx.fillStyle = '#255D91';
    ctx.beginPath();
    ctx.roundRect(6, h * 0.4, 62, 24, 4);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(9, h * 0.4 + 3, 56, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isNight ? '星光夜市' : '清风老街', 37, h * 0.4 + 12);
    ctx.restore();

    ctx.restore();
  }

  private static paintSideBuildings(ctx: CanvasRenderingContext2D, w: number, h: number, isNight: boolean): void {
    const outline = '#3A2111';
    ctx.save();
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
    ctx.fillText('茶', 112, 188);
    ctx.fillText('铺', 112, 206);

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
    ctx.moveTo(w, 36);
    ctx.lineTo(w - 92, 118);
    ctx.lineTo(w - 92, 360);
    ctx.lineTo(w, 434);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Right 2nd floor window
    ctx.fillStyle = isNight ? '#FDBA74' : '#A86E42';
    ctx.beginPath();
    ctx.moveTo(w - 76, 134);
    ctx.lineTo(w - 22, 92);
    ctx.lineTo(w - 22, 166);
    ctx.lineTo(w - 76, 192);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Right grey tiled eave overhang
    ctx.fillStyle = isNight ? '#30324A' : '#4E4C52';
    ctx.beginPath();
    ctx.moveTo(w, 198);
    ctx.lineTo(w - 106, 240);
    ctx.lineTo(w - 86, 262);
    ctx.lineTo(w, 232);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Striped shop awning on right
    ctx.fillStyle = isNight ? '#EC4899' : '#F97316';
    ctx.beginPath();
    ctx.moveTo(w, 250);
    ctx.lineTo(w - 88, 270);
    ctx.lineTo(w - 78, 292);
    ctx.lineTo(w, 278);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Deeper right receding building
    ctx.fillStyle = isNight ? '#463854' : '#D9BE9E';
    ctx.beginPath();
    ctx.moveTo(w - 92, 132);
    ctx.lineTo(w - 148, 178);
    ctx.lineTo(w - 148, 294);
    ctx.lineTo(w - 92, 344);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Hanging Crimson Guochao Lanterns
    const lanterns = [
      { x: 54, y: 118, r: 13 },
      { x: 96, y: 152, r: 9.5 },
      { x: 64, y: 278, r: 11 },
      { x: w - 42, y: 184, r: 12 },
      { x: w - 34, y: 282, r: 13 },
      { x: w - 98, y: 214, r: 9 },
    ];
    for (const l of lanterns) {
      this.drawLantern(ctx, l.x, l.y, l.r, isNight);
    }

    // Potted greenery on windowsills & steps
    this.drawPottedPlant(ctx, 18, 165, 0.85);
    this.drawPottedPlant(ctx, w - 30, 345, 0.92);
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

    // Soft bright radial contrast halo behind protagonist + scooter so hero stays visual center
    const heroHalo = ctx.createRadialGradient(-4, -10, 12, -4, -10, 138);
    heroHalo.addColorStop(0, 'rgba(255, 246, 156, 0.42)');
    heroHalo.addColorStop(0.55, 'rgba(255, 232, 51, 0.14)');
    heroHalo.addColorStop(1, 'rgba(255, 232, 51, 0)');
    ctx.fillStyle = heroHalo;
    ctx.beginPath();
    ctx.arc(-4, -10, 138, 0, Math.PI * 2);
    ctx.fill();

    // Ground contact shadow under scooter & protagonist
    ctx.fillStyle = 'rgba(58, 33, 17, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-4, 54, 94, 18, 0, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Parked Cel-Shaded Retro Scooter (angled left-facing) ---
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
    ctx.fillStyle = '#B8C1CC';
    ctx.beginPath();
    ctx.arc(36, 22, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Vehicle Upgrade v2 / v3: Heavy-duty rear spring shock absorber coil
    if (vehicleId === 'v2' || vehicleId === 'v3') {
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(34, 10);
      ctx.lineTo(26, -2);
      ctx.stroke();
      // Coiled yellow spring
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 3;
      for (let s = 0; s < 4; s++) {
        ctx.beginPath();
        ctx.moveTo(32 - s * 2, 8 - s * 3);
        ctx.lineTo(36 - s * 2, 6 - s * 3);
        ctx.stroke();
      }
    }

    // Vehicle Upgrade v3: Dual Chrome Exhaust & Nitro Flame flicker
    if (vehicleId === 'v3') {
      ctx.fillStyle = '#64748B';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(46, 20, 14, 6, 2);
      ctx.fill();
      ctx.stroke();
      // Exhaust tip
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(57, 21, 3, 4);
      // Subtle idle flame pop
      const flameW = 4 + Math.sin(time * 25) * 2.5;
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.moveTo(60, 21);
      ctx.lineTo(60 + flameW, 23);
      ctx.lineTo(60, 25);
      ctx.closePath();
      ctx.fill();
    }

    // Overflowing Stacked Colorful Parcels on rear rack
    ctx.save();
    ctx.translate(12, -16);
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

    this.drawMiniStackedBox(ctx, -28, -14, 34, 24, '#79C76B', -0.05);
    this.drawMiniStackedBox(ctx, 2, -18, 30, 26, '#F29F4B', 0.08);
    // Pink fragile cake box with cracked heart!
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
      // Blue cold seal tape
      ctx.fillStyle = '#0284C7';
      ctx.fillRect(-28, -4, 34, 4);
      // Snowflake label
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('❄ 保温', -11, 6);
    }

    // Accessory Upgrade a2 / a3: Translucent Bubble Wrap Corner Cushions
    if (accessoryId === 'a2' || accessoryId === 'a3') {
      ctx.fillStyle = 'rgba(236, 253, 245, 0.82)';
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 1.6;
      // Wrap corners of upper box
      ctx.beginPath();
      ctx.roundRect(-22, -38, 14, 14, 3);
      ctx.roundRect(14, -38, 10, 14, 3);
      ctx.fill();
      ctx.stroke();
      // Bubble dots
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
      // Amber strobe bulb with glowing halo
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

    // Vehicle Upgrade v3: Rear Carbon Racing Spoiler Wings
    if (vehicleId === 'v3') {
      ctx.fillStyle = '#1E293B';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(22, -2);
      ctx.lineTo(46, -14);
      ctx.lineTo(44, -8);
      ctx.lineTo(24, 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Wing struts
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(30, 0);
      ctx.lineTo(30, 10);
      ctx.moveTo(40, -8);
      ctx.lineTo(40, 12);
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
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath();
    ctx.ellipse(24, -1, 16, 4, -0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.ellipse(26, 8, 28, 17, -0.15, 0, Math.PI * 2);
    ctx.stroke();

    // Sculpted dark leather seat
    ctx.fillStyle = '#4B3A32';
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
    ctx.fillStyle = '#B8C1CC';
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

    // Headlight & amber turn signal
    ctx.fillStyle = '#FFFBEA';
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

    // Vehicle Upgrade v1 / v3: Aerodynamic Transparent Windshield Screen
    if (vehicleId === 'v1' || vehicleId === 'v3') {
      ctx.fillStyle = 'rgba(186, 230, 253, 0.45)';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-38, -26);
      ctx.quadraticCurveTo(-44, -48, -32, -54);
      ctx.lineTo(-22, -48);
      ctx.quadraticCurveTo(-26, -32, -26, -26);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Glass highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-35, -30);
      ctx.lineTo(-30, -50);
      ctx.stroke();
    }

    ctx.restore();

    // --- 2. Standing 2.5-Head Guochao Courier Protagonist ---
    ctx.save();
    ctx.translate(46, 12);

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
    isFull: boolean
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

    // Individual recessed cardboard cells
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = boxX + c * (cellSize + gap);
        const cy = boxY + r * (cellSize + gap);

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
      ctx.fillText('★ 封箱大吉 · 满载冲刺 ★', tx + tapeW / 2, ty + tapeH / 2);
    }

    ctx.restore();
  }

  /**
   * Draws high-detail illustrated parcels (Milk Tea, Fragile Cake, Acoustic Guitar, Normal Box).
   */
  public static drawParcelArt(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    parcel: ParcelInstance,
    isSelected: boolean,
    showRemoveBtn: boolean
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

    // Specific item artwork
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);

    if (parcel.type === 'fresh') {
      // Illustrated Iced Boba Milk Tea Cup!
      const s = Math.min(1.15, minDim / 54);
      ctx.save();
      ctx.translate(cx, cy + 2);
      ctx.scale(s, s);

      // Straw
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.5;
      ctx.fillStyle = '#A855F7';
      ctx.beginPath();
      ctx.roundRect(2, -25, 5, 16, 2);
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

      // Boba pearls at bottom
      ctx.fillStyle = '#3E2723';
      for (const px of [-5, 0, 5, -2, 3]) {
        ctx.beginPath();
        ctx.arc(px, 13 - (px % 2) * 2, 2.2, 0, Math.PI * 2);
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
    } else if (parcel.type === 'fragile') {
      // Fragile Pink Cake Box with tape & cracked heart!
      ctx.fillStyle = '#F7A8B8';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(6, 6, w - 12, h - 12, 6);
      ctx.fill();
      ctx.stroke();

      // Cross ribbon
      ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.fillRect(cx - 5, 6, 10, h - 12);
      ctx.fillRect(6, cy - 5, w - 12, 10);

      // Cracked heart emblem
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.arc(cx - 6, cy - 4, 7, 0, Math.PI * 2);
      ctx.arc(cx + 6, cy - 4, 7, 0, Math.PI * 2);
      ctx.moveTo(cx - 12.5, cy - 1);
      ctx.lineTo(cx, cy + 12);
      ctx.lineTo(cx + 12.5, cy - 1);
      ctx.fill();

      // Crack zig-zag
      ctx.strokeStyle = '#FFFDF7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx - 3, cy - 1);
      ctx.lineTo(cx + 2, cy + 4);
      ctx.lineTo(cx, cy + 11);
      ctx.stroke();
    } else if (parcel.type === 'long') {
      // Acoustic Guitar inside Kraft Paper Bag!
      const vertical = h >= w;
      ctx.save();
      ctx.translate(cx, cy);
      if (!vertical) ctx.rotate(-Math.PI / 2);

      // Kraft bag bottom wrap
      ctx.fillStyle = '#C9986B';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-16, -minDim * 0.25, 32, minDim * 0.85, 6);
      ctx.fill();
      ctx.stroke();

      // Guitar body & neck
      ctx.fillStyle = '#E5B26B';
      ctx.beginPath();
      ctx.ellipse(0, 14, 13, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#6B4226';
      ctx.fillRect(-3.5, -minDim * 0.72, 7, minDim * 0.65);
      ctx.strokeRect(-3.5, -minDim * 0.72, 7, minDim * 0.65);

      // Sound hole
      ctx.fillStyle = '#3A2314';
      ctx.beginPath();
      ctx.arc(0, 12, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Guitar headstock
      ctx.fillStyle = '#5C3820';
      ctx.beginPath();
      ctx.roundRect(-6, -minDim * 0.84, 12, 12, 3);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      // Normal Courier Box with shipping barcode label & tape
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(cx - 4, 4, 8, h - 8);
      ctx.fillRect(4, cy - 4, w - 8, 8);

      // White shipping sticker
      const lw = Math.min(28, w - 14);
      const lh = Math.min(18, h - 14);
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.4;
      ctx.fillRect(cx - lw / 2, cy - lh / 2, lw, lh);
      ctx.strokeRect(cx - lw / 2, cy - lh / 2, lw, lh);

      ctx.fillStyle = INK;
      ctx.fillRect(cx - lw / 2 + 3, cy - 3, lw - 6, 2);
      ctx.fillRect(cx - lw / 2 + 3, cy + 2, lw - 10, 2);
    }

    // Route color indicator corner dot + Fee tag
    ctx.fillStyle = colorSpec.border;
    ctx.beginPath();
    ctx.arc(10, 10, 4.5, 0, Math.PI * 2);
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
      ctx.fillText('×', w - 8, 8.5);
    }

    ctx.restore();
  }

  /**
   * Draws remastered cel-shaded 2.5D Guochao street neighbor sprites matching Reference Image 3 & 5.
   * Covers: mask_girl (敷面膜女生), programmer (程序员), grandpa (急躁大爷), coach (健身教练).
   */
  public static drawNeighborCharacter(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    id: NeighborProfile['id'],
    scale: number = 1,
    waving: boolean = false,
    time: number = 0
  ): void {
    const outline = '#3A2111';
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Ground contact shadow
    ctx.fillStyle = 'rgba(58, 33, 17, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, 24, 15, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    const waveAngle = waving ? Math.sin(time * 9) * 0.35 - 0.55 : 0;
    const bob = Math.sin(time * 4.5) * 1.0;

    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.2;

    if (id === 'mask_girl') {
      ctx.translate(0, bob * 0.6);

      // Pink pajama pants + fluffy green bunny slippers
      ctx.fillStyle = '#F472B6';
      ctx.beginPath();
      ctx.roundRect(-9, 7, 7.5, 14, 3);
      ctx.roundRect(1.5, 7, 7.5, 14, 3);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#86EFAC';
      ctx.beginPath();
      ctx.ellipse(-6, 22, 5.5, 3.5, 0, 0, Math.PI * 2);
      ctx.ellipse(6, 22, 5.5, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Pink polka-dot pajama top with cel bottom shadow
      ctx.fillStyle = '#F9A8D4';
      ctx.beginPath();
      ctx.roundRect(-11.5, -18, 23, 27, 6);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(190, 24, 93, 0.14)';
      ctx.fillRect(-12, 1, 24, 10);
      ctx.fillStyle = '#FFFDF7';
      ctx.beginPath();
      ctx.arc(-6, -11, 2, 0, Math.PI * 2);
      ctx.arc(6, -5, 2, 0, Math.PI * 2);
      ctx.arc(-4, -1, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(-11.5, -18, 23, 27, 6);
      ctx.stroke();

      // BOTH Arms: Left and Right clearly visible!
      if (waving) {
        // Left arm waving up high
        ctx.save();
        ctx.translate(-11, -13);
        ctx.rotate(waveAngle);
        ctx.fillStyle = '#F9A8D4';
        ctx.beginPath();
        ctx.roundRect(-15, -3.5, 15, 7, 3.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FAD1B2';
        ctx.beginPath();
        ctx.arc(-15, 0, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // Right arm bent at side holding her phone with pink rabbit ears case!
        ctx.fillStyle = '#F9A8D4';
        ctx.beginPath();
        ctx.roundRect(9, -15, 7, 13, 3.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FAD1B2';
        ctx.beginPath();
        ctx.arc(12.5, -2, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Cute pink rabbit-ear phone
        ctx.fillStyle = '#EC4899';
        ctx.beginPath();
        ctx.roundRect(14, -7, 7, 11, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FDF2F8';
        ctx.fillRect(15, -5, 5, 7);
      } else {
        // Holding pink dessert box with BOTH arms wrapped around it!
        // Cake box in front
        ctx.fillStyle = '#FFF1F2';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-8, -12, 16, 14, 3);
        ctx.fill();
        ctx.stroke();
        // Red ribbon
        ctx.fillStyle = '#FB7185';
        ctx.fillRect(-2, -12, 4, 14);
        ctx.fillRect(-8, -6, 16, 3);
        // Strawberry on top of cake box
        ctx.fillStyle = '#E11D48';
        ctx.beginPath();
        ctx.arc(0, -14, 3, 0, Math.PI * 2);
        ctx.fill();

        // Left arm wrapped in
        ctx.fillStyle = '#F9A8D4';
        ctx.beginPath();
        ctx.roundRect(-15, -14, 8, 12, 3.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FAD1B2';
        ctx.beginPath();
        ctx.arc(-8, -5, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Right arm wrapped in
        ctx.fillStyle = '#F9A8D4';
        ctx.beginPath();
        ctx.roundRect(7, -14, 8, 12, 3.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FAD1B2';
        ctx.beginPath();
        ctx.arc(8, -5, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Chestnut hair bun + pink bow headband
      ctx.fillStyle = '#6B4423';
      ctx.beginPath();
      ctx.arc(0, -37, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Head
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 11.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Mint-green hydrating sheet mask
      ctx.fillStyle = '#86EFAC';
      ctx.beginPath();
      ctx.arc(0, -24.5, 9.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Pink headband bow
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.8;
      ctx.fillStyle = '#F472B6';
      ctx.beginPath();
      ctx.ellipse(-4, -33.5, 4, 2.5, -0.25, 0, Math.PI * 2);
      ctx.ellipse(4, -33.5, 4, 2.5, 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Expressive eyes peeking through mask
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-4, -25.5, 1.8, 0, Math.PI * 2);
      ctx.arc(4, -25.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'programmer') {
      // Dark hoodie + tousled hair + square glasses + glowing silver laptop
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(-9, 8, 7.5, 13, 3);
      ctx.roundRect(1.5, 8, 7.5, 13, 3);
      ctx.fill();
      ctx.stroke();

      // Sneakers
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.roundRect(-10, 19, 8.5, 4.5, 2);
      ctx.roundRect(1.5, 19, 8.5, 4.5, 2);
      ctx.fill();
      ctx.stroke();

      // Charcoal hoodie with cel fold shadow
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.roundRect(-12, -18, 24, 27, 6);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
      ctx.fillRect(-12, 0, 24, 10);
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(-12, -18, 24, 27, 6);
      ctx.stroke();

      // Hoodie strings
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-4, -14);
      ctx.lineTo(-4, -6);
      ctx.moveTo(4, -14);
      ctx.lineTo(4, -6);
      ctx.stroke();
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.2;

      // Head + dark eye bags + round-square glasses
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 11.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Messy spiky hair
      ctx.fillStyle = '#3B2516';
      ctx.beginPath();
      ctx.moveTo(-12, -26);
      ctx.lineTo(-10, -37);
      ctx.lineTo(-4, -34);
      ctx.lineTo(0, -39);
      ctx.lineTo(6, -34);
      ctx.lineTo(11, -36);
      ctx.lineTo(12, -26);
      ctx.quadraticCurveTo(0, -31, -12, -26);
      ctx.fill();
      ctx.stroke();

      // Glasses & tired eyes
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(-7.5, -27.5, 6, 4.5);
      ctx.strokeRect(1.5, -27.5, 6, 4.5);
      ctx.beginPath();
      ctx.moveTo(-1.5, -25.5);
      ctx.lineTo(1.5, -25.5);
      ctx.stroke();

      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-4.5, -25.2, 1.3, 0, Math.PI * 2);
      ctx.arc(4.5, -25.2, 1.3, 0, Math.PI * 2);
      ctx.fill();

      // Open glowing silver laptop
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.roundRect(-10, -10, 20, 12, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(-7, -8, 14, 7);
    } else if (id === 'grandpa') {
      // Strolling Grandpa with knit sweater vest, red slippers & bamboo birdcage!
      ctx.fillStyle = '#78716C';
      ctx.beginPath();
      ctx.roundRect(-9, 7, 7.5, 13, 3);
      ctx.roundRect(1.5, 7, 7.5, 13, 3);
      ctx.fill();
      ctx.stroke();

      // Cozy terracotta house slippers
      ctx.fillStyle = '#D96B5C';
      ctx.beginPath();
      ctx.roundRect(-10, 19, 8.5, 4.5, 2.5);
      ctx.roundRect(1.5, 19, 8.5, 4.5, 2.5);
      ctx.fill();
      ctx.stroke();

      // White undershirt sleeves
      ctx.fillStyle = '#FAF5EB';
      ctx.beginPath();
      ctx.roundRect(-15, -16, 6, 15, 3);
      ctx.roundRect(9, -16, 6, 15, 3);
      ctx.fill();
      ctx.stroke();

      // Khaki knit sweater vest with V-neck
      ctx.fillStyle = '#A17C5B';
      ctx.beginPath();
      ctx.roundRect(-11.5, -18, 23, 26, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FAF5EB';
      ctx.beginPath();
      ctx.moveTo(-5, -18);
      ctx.lineTo(0, -10);
      ctx.lineTo(5, -18);
      ctx.closePath();
      ctx.fill();

      // Balding head + fluffy white side tufts + bushy brows
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 11.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.arc(-10, -26, 4.2, 0, Math.PI * 2);
      ctx.arc(10, -26, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Grumpy bushy white brows & frown
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-7, -28.5);
      ctx.lineTo(-2, -26.5);
      ctx.moveTo(7, -28.5);
      ctx.lineTo(2, -26.5);
      ctx.stroke();

      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-4.2, -24.5, 1.4, 0, Math.PI * 2);
      ctx.arc(4.2, -24.5, 1.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, -19, 3.5, 1.15 * Math.PI, 1.85 * Math.PI);
      ctx.stroke();

      // Bamboo Birdcage with tiny yellow bird inside!
      const cageSwing = Math.sin(time * 5) * 0.08;
      ctx.save();
      ctx.translate(16, -6);
      ctx.rotate(cageSwing);
      ctx.fillStyle = 'rgba(255, 251, 235, 0.72)';
      ctx.strokeStyle = '#854D0E';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-6, 0, 12, 16, 5);
      ctx.fill();
      ctx.stroke();
      // Cage bars
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-2, 0);
      ctx.lineTo(-2, 16);
      ctx.moveTo(2, 0);
      ctx.lineTo(2, 16);
      ctx.stroke();
      // Tiny canary inside
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(0, 9, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (id === 'coach') {
      // Muscular Gym Coach in black tank top, tights & protein shaker!
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.roundRect(-9, 7, 7.5, 13, 3);
      ctx.roundRect(1.5, 7, 7.5, 13, 3);
      ctx.fill();
      ctx.stroke();

      // White gym sneakers
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.roundRect(-10, 19, 8.5, 4.5, 2);
      ctx.roundRect(1.5, 19, 8.5, 4.5, 2);
      ctx.fill();
      ctx.stroke();

      // Broad-shouldered V-taper black tank top
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.moveTo(-14.5, -19);
      ctx.lineTo(14.5, -19);
      ctx.lineTo(10.5, 8);
      ctx.lineTo(-10.5, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Flexing muscular biceps
      ctx.fillStyle = '#F2B48C';
      ctx.beginPath();
      ctx.arc(-16.5, -12, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(-21, -22, 6.5, 11, 3);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(16.5, -11, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Protein powder tub in right hand
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(13, -7, 9, 11, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(14, -4, 7, 4);

      // Head + strong jaw + spiky jet-black hair
      ctx.fillStyle = '#F2B48C';
      ctx.beginPath();
      ctx.arc(0, -26, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1C1917';
      ctx.beginPath();
      ctx.moveTo(-11, -30);
      ctx.lineTo(-9, -39);
      ctx.lineTo(-3, -36);
      ctx.lineTo(1, -42);
      ctx.lineTo(7, -36);
      ctx.lineTo(11, -39);
      ctx.lineTo(11, -30);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Confident brows & grin
      ctx.fillStyle = '#1C1917';
      ctx.beginPath();
      ctx.arc(-4, -26, 1.5, 0, Math.PI * 2);
      ctx.arc(4, -26, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, -21.5, 3.8, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    } else if (id === 'auntie_lin') {
      // Auntie Lin (包子铺林姨): Red floral apron, neat hair bun & steaming bamboo steamer!
      ctx.fillStyle = '#1E3A8A';
      ctx.beginPath();
      ctx.roundRect(-8.5, 7, 7, 13, 3);
      ctx.roundRect(1.5, 7, 7.5, 13, 3);
      ctx.fill();
      ctx.stroke();

      // Red patterned apron over white blouse
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.roundRect(-12, -18, 24, 27, 6);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#FEF08A';
      for (let f = 0; f < 6; f++) {
        ctx.beginPath();
        ctx.arc(-8 + (f % 3) * 8, -10 + Math.floor(f / 3) * 12, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(-12, -18, 24, 27, 6);
      ctx.stroke();

      // Sleeves & hands holding round bamboo steamer
      ctx.fillStyle = '#D97706';
      ctx.beginPath();
      ctx.arc(0, -2, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.arc(0, -3, 9, 0, Math.PI * 2);
      ctx.fill();
      // Steamed bun inside
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, -3, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Head with neat black bun & silver hairpin
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1C1917';
      ctx.beginPath();
      ctx.arc(0, -35, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-8, -36);
      ctx.lineTo(8, -34);
      ctx.stroke();

      // Smiling eyes & rosy cheeks
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-4, -25, 1.4, 0, Math.PI * 2);
      ctx.arc(4, -25, 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FCA5A5';
      ctx.beginPath();
      ctx.arc(-7, -22, 2.5, 0, Math.PI * 2);
      ctx.arc(7, -22, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'cat_cafe') {
      // Cat Cafe Manager (猫咖阿喵): Cozy cardigan hugging an adorable fat orange cat!
      ctx.fillStyle = '#78350F';
      ctx.beginPath();
      ctx.roundRect(-8.5, 8, 7, 13, 3);
      ctx.roundRect(1.5, 8, 7.5, 13, 3);
      ctx.fill();
      ctx.stroke();

      // Cream knitted cardigan
      ctx.fillStyle = '#FEF3C7';
      ctx.beginPath();
      ctx.roundRect(-12, -18, 24, 27, 6);
      ctx.fill();
      ctx.stroke();

      // Chubby orange cat in arms!
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.ellipse(0, -5, 11, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Cat ears
      ctx.beginPath();
      ctx.moveTo(-8, -12);
      ctx.lineTo(-4, -17);
      ctx.lineTo(-2, -12);
      ctx.moveTo(8, -12);
      ctx.lineTo(4, -17);
      ctx.lineTo(2, -12);
      ctx.fill();
      ctx.stroke();
      // Cat sleepy face
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-3, -6, 1, 0, Math.PI * 2);
      ctx.arc(3, -6, 1, 0, Math.PI * 2);
      ctx.fill();

      // Head with soft brown wavy hair
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#92400E';
      ctx.beginPath();
      ctx.arc(0, -27, 12, Math.PI, 0);
      ctx.arc(-9, -23, 4, 0, Math.PI * 2);
      ctx.arc(9, -23, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Gentle smile
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-3.5, -24.5, 1.4, 0, Math.PI * 2);
      ctx.arc(3.5, -24.5, 1.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'skater_boy') {
      // Skater Boy (滑板阿亮): Teal oversized hoodie, backward neon cap, holding vertical skateboard!
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(-9, 8, 7.5, 13, 3);
      ctx.roundRect(1.5, 8, 7.5, 13, 3);
      ctx.fill();
      ctx.stroke();

      // High top skate shoes
      ctx.fillStyle = '#0284C7';
      ctx.beginPath();
      ctx.roundRect(-10, 19, 8.5, 4.5, 2);
      ctx.roundRect(1.5, 19, 8.5, 4.5, 2);
      ctx.fill();
      ctx.stroke();

      // Teal streetwear hoodie
      ctx.fillStyle = '#0D9488';
      ctx.beginPath();
      ctx.roundRect(-12, -18, 24, 27, 6);
      ctx.fill();
      ctx.stroke();

      // Vertical graffiti skateboard held on right side
      ctx.fillStyle = '#E11D48';
      ctx.beginPath();
      ctx.roundRect(12, -26, 7, 44, 3.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(13, -12, 5, 14);
      // Wheels
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(10, -22, 3, 5);
      ctx.fillRect(10, 11, 3, 5);

      // Head with backward neon yellow snapback cap
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(0, -28, 11.5, Math.PI * 1.05, Math.PI * 2.05);
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(-11, -29, 6, 4);

      // Smirk & confident eyes
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(-4, -25, 1.5, 0, Math.PI * 2);
      ctx.arc(4, -25, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Office Lady Vivi: Sleek dark navy blazer, chic bob haircut, holding iced coffee tumbler!
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.roundRect(-8, 7, 6.5, 14, 2.5);
      ctx.roundRect(1.5, 7, 6.5, 14, 2.5);
      ctx.fill();
      ctx.stroke();

      // Deep navy executive blazer with white V-neck silk blouse
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(-11.5, -18, 23, 26, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.moveTo(-5, -18);
      ctx.lineTo(0, -9);
      ctx.lineTo(5, -18);
      ctx.closePath();
      ctx.fill();

      // Gold lapel brooch
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(-6, -12, 1.8, 0, Math.PI * 2);
      ctx.fill();

      // Holding cold-brew iced coffee cup in hand
      ctx.fillStyle = '#78350F';
      ctx.beginPath();
      ctx.roundRect(10, -11, 7, 13, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#34D399';
      ctx.fillRect(13, -17, 1.8, 7);

      // Head with stylish modern dark bob hairstyle
      ctx.fillStyle = '#FAD1B2';
      ctx.beginPath();
      ctx.arc(0, -25, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#18181B';
      ctx.beginPath();
      ctx.arc(0, -27, 11.5, Math.PI * 0.9, Math.PI * 2.1);
      ctx.lineTo(11, -19);
      ctx.lineTo(7, -19);
      ctx.lineTo(-7, -19);
      ctx.lineTo(-11, -19);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Pearl earring
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(9.5, -23, 1.5, 0, Math.PI * 2);
      ctx.fill();

      // Refined eyes
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(-3.5, -24.5, 1.4, 0, Math.PI * 2);
      ctx.arc(3.5, -24.5, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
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
    const dy = pressed ? 3 : 0;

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
      ctx.roundRect(x - 4, y - 3 + dy, w + 8, h + 10, h / 2 + 4);
      ctx.fill();
    }

    // Bottom 3D lip
    ctx.fillStyle = shadowCol;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(x, y + 4, w, h, h / 2);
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
    ctx.roundRect(x + 12, y + 4 + dy, w - 24, h * 0.34, h * 0.2);
    ctx.fill();

    // Text
    ctx.fillStyle = textCol;
    ctx.font = `bold ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + dy + 1);

    ctx.restore();
  }

  public static drawBackButton(ctx: CanvasRenderingContext2D, x: number, y: number, size: number = 38): void {
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.25)';
    ctx.beginPath();
    ctx.roundRect(x, y + 3, size, size, 11);
    ctx.fill();

    ctx.fillStyle = '#FFF9EC';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 11);
    ctx.fill();
    ctx.stroke();

    // Back curved arrow
    ctx.strokeStyle = '#8C542B';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const cx = x + size / 2;
    const cy = y + size / 2;
    ctx.beginPath();
    ctx.moveTo(cx + 7, cy + 4);
    ctx.quadraticCurveTo(cx + 7, cy - 5, cx - 5, cy - 4);
    ctx.moveTo(cx - 2, cy - 9);
    ctx.lineTo(cx - 8, cy - 4);
    ctx.lineTo(cx - 2, cy + 1);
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
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.2)';
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 4, w, h, radius);
    ctx.fill();

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
