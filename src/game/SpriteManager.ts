/**
 * Base SpriteManager for 2.5D Toon / Cel-Shaded 2D Rendering.
 * Enforces thick ink stroke outlines (2.5px-3.5px), hard-edged cel-shading bands,
 * desaturated road textures, high-contrast stylized lane markings, and 2.5D vehicle shapes.
 */

import { platform, OffscreenCanvasSurface } from './PlatformAdapter';
import { DistrictPhase, ParcelType } from './GameConfig';
import { viewportAdapter } from './ViewportAdapter';

export interface ToonVehicleRenderOptions {
  x: number;
  y: number;
  vehicleId: string;
  bodyColor: string;
  accentColor: string;
  leanAngle: number;
  swayOffset: number;
  isAccelerating: boolean;
  isBraking: boolean;
  hornWaveProgress: number;
  packedCount: number;
  parcelTypes?: ParcelType[];
  time: number;
  scale?: number;
}

export class SpriteManager {
  public readonly inkColor: string = '#3A2111';
  public readonly outlineWidth: number = 2.8;

  private roadTextureCache: Partial<Record<DistrictPhase, OffscreenCanvasSurface>> = {};
  private initialized: boolean = false;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.buildRoadTexture('phase1');
    this.buildRoadTexture('phase2');
  }

  /**
   * Pre-renders subtle desaturated road texture grain onto an offscreen canvas
   * so interactive cel-shaded objects pop with 0.3s readability.
   */
  private buildRoadTexture(phase: DistrictPhase): void {
    const surface = platform.createOffscreenCanvas(256, 256);
    if (!surface) return;
    const { ctx } = surface;
    const isNight = phase === 'phase2';

    ctx.fillStyle = isNight ? '#464559' : '#B5AAA0';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle low-contrast stone/asphalt flecks & toon brush strokes
    for (let i = 0; i < 90; i++) {
      const px = (i * 73) % 256;
      const py = (i * 137) % 256;
      const w = 10 + (i % 18);
      const h = 3 + (i % 4);
      ctx.fillStyle =
        i % 2 === 0
          ? isNight
            ? 'rgba(255, 255, 255, 0.04)'
            : 'rgba(255, 250, 240, 0.09)'
          : isNight
          ? 'rgba(20, 18, 34, 0.14)'
          : 'rgba(74, 44, 24, 0.07)';
      ctx.beginPath();
      ctx.roundRect(px, py, w, h, 2);
      ctx.fill();
    }

    this.roadTextureCache[phase] = surface;
  }

  /**
   * Draws a cel-shaded rounded rectangle with thick ink outline and hard two-tone shadow strip.
   */
  public drawCelPanel(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    baseColor: string,
    shadeColor: string,
    strokeW: number = this.outlineWidth
  ): void {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.fillStyle = baseColor;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();

    // Hard cel-shaded bottom band
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shadeColor;
    ctx.fillRect(x, y + h * 0.68, w, h * 0.34);
    ctx.restore();

    ctx.strokeStyle = this.inkColor;
    ctx.lineWidth = strokeW;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Draws the desaturated perspective road surface with stone/asphalt texture and thick curb edges.
   */
  public drawRoadSurface(
    ctx: CanvasRenderingContext2D,
    horizonY: number,
    height: number,
    scrollY: number,
    phase: DistrictPhase,
    width: number = viewportAdapter.width
  ): void {
    if (!this.initialized) this.init();
    const isNight = phase === 'phase2';
    const ws = viewportAdapter.worldScale;
    const rb = viewportAdapter.worldRoadBounds(horizonY);
    const { topLeft, topRight, botLeft, botRight } = rb;
    const roadBotW = botRight - botLeft;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Road trapezoid polygon
    ctx.beginPath();
    ctx.moveTo(topLeft, horizonY);
    ctx.lineTo(topRight, horizonY);
    ctx.lineTo(botRight, height);
    ctx.lineTo(botLeft, height);
    ctx.closePath();

    // Base desaturated surface
    ctx.fillStyle = isNight ? '#464559' : '#B5AAA0';
    ctx.fill();

    // Clip to road polygon for scrolling road texture & cobblestone perspective bands
    ctx.save();
    ctx.clip();

    const tex = this.roadTextureCache[phase]?.canvas;
    if (tex) {
      const tileH = 128 * ws;
      const yOff = (scrollY * 0.7 * ws) % tileH;
      for (let ty = horizonY - tileH + yOff; ty < height; ty += tileH) {
        ctx.drawImage(tex, botLeft, ty, roadBotW, tileH);
      }
    }

    // Perspective stone seam cross-lines for speed sensation
    const seamStep = 86;
    const seamOffset = scrollY % seamStep;
    ctx.strokeStyle = isNight ? 'rgba(22, 20, 38, 0.28)' : 'rgba(74, 44, 24, 0.14)';
    ctx.lineWidth = Math.max(1, 1.6 * ws);
    for (let i = 0; i < 8; i++) {
      const t = (i * seamStep + seamOffset) / (8 * seamStep);
      const y = horizonY + t * t * (height - horizonY);
      ctx.beginPath();
      ctx.moveTo(botLeft - 10 * ws, y);
      ctx.lineTo(botRight + 10 * ws, y);
      ctx.stroke();
    }

    // Subtle cel-shaded curb shadow along left & right edges of asphalt
    ctx.strokeStyle = isNight ? 'rgba(18, 16, 30, 0.35)' : 'rgba(74, 44, 24, 0.18)';
    ctx.lineWidth = 10 * ws;
    ctx.beginPath();
    ctx.moveTo(topLeft, horizonY);
    ctx.lineTo(botLeft, height);
    ctx.moveTo(topRight, horizonY);
    ctx.lineTo(botRight, height);
    ctx.stroke();

    ctx.restore(); // end clip

    // Sidewalks left & right extending to full viewport edges
    ctx.fillStyle = isNight ? '#5C576F' : '#DDD2C3';
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(topLeft, horizonY);
    ctx.lineTo(botLeft, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(topRight, horizonY);
    ctx.lineTo(width, horizonY);
    ctx.lineTo(width, height);
    ctx.lineTo(botRight, height);
    ctx.closePath();
    ctx.fill();

    // Thick toon curb borders
    ctx.strokeStyle = this.inkColor;
    ctx.lineWidth = Math.max(1.5, 2.6 * ws);
    ctx.beginPath();
    ctx.moveTo(topLeft, horizonY);
    ctx.lineTo(botLeft, height);
    ctx.moveTo(topRight, horizonY);
    ctx.lineTo(botRight, height);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws stylized cel-shaded lane markings (thick dark ink outline + bright cream/gold dash).
   */
  public drawStylizedLaneMarkings(
    ctx: CanvasRenderingContext2D,
    horizonY: number,
    height: number,
    scrollY: number,
    phase: DistrictPhase,
    _width: number = viewportAdapter.width
  ): void {
    const isNight = phase === 'phase2';
    const segPeriod = 84;
    const offset = scrollY % segPeriod;
    const ws = viewportAdapter.worldScale;
    const rb = viewportAdapter.worldRoadBounds(horizonY);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const lanes = [
      { topX: rb.topLeft + (rb.topRight - rb.topLeft) / 3, botX: rb.botLeft + (rb.botRight - rb.botLeft) / 3 },
      { topX: rb.topRight - (rb.topRight - rb.topLeft) / 3, botX: rb.botRight - (rb.botRight - rb.botLeft) / 3 },
    ];

    for (const lane of lanes) {
      for (let i = -1; i < 8; i++) {
        const d1 = i * segPeriod + offset;
        const d2 = d1 + 36;
        const t1 = Math.max(0, d1 / (7 * segPeriod));
        const t2 = Math.max(0, d2 / (7 * segPeriod));
        if (t2 <= 0 || t1 >= 1.05) continue;

        const p1 = t1 * t1;
        const p2 = Math.min(1.05, t2 * t2);
        const y1 = horizonY + p1 * (height - horizonY);
        const y2 = horizonY + p2 * (height - horizonY);
        const x1 = lane.topX + (lane.botX - lane.topX) * p1;
        const x2 = lane.topX + (lane.botX - lane.topX) * p2;

        const strokeScale = (0.45 + 0.8 * ((p1 + p2) * 0.5)) * ws;

        // Outer thick ink outline
        ctx.strokeStyle = this.inkColor;
        ctx.lineWidth = 6.5 * strokeScale;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // High-contrast bright inner dash
        ctx.strokeStyle = isNight ? '#FDE047' : '#FFFDF2';
        ctx.lineWidth = 3.2 * strokeScale;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    // Outer shoulder highlight stripes
    ctx.strokeStyle = isNight ? 'rgba(253, 224, 71, 0.42)' : 'rgba(255, 253, 242, 0.55)';
    ctx.lineWidth = Math.max(1.2, 2.2 * ws);
    const topShoulder = rb.topHalf * (41.5 / 46.5);
    const botShoulder = rb.botHalf * (137.5 / 147.5);
    const cx = (rb.topLeft + rb.topRight) * 0.5;
    ctx.beginPath();
    ctx.moveTo(cx - topShoulder, horizonY);
    ctx.lineTo(cx - botShoulder, height);
    ctx.moveTo(cx + topShoulder, horizonY);
    ctx.lineTo(cx + botShoulder, height);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws a multi-segment procedural fluttering scarf with cel-shading and thick ink outlines.
   * Reacts dynamically to speed, acceleration, braking, and lateral steering inertia.
   */
  public drawFlutteringScarf(
    ctx: CanvasRenderingContext2D,
    neckX: number,
    neckY: number,
    time: number,
    options: {
      direction?: -1 | 1; // 1 = streams right/back, -1 = streams left/back
      speedFactor?: number; // 0.35 (idle breeze) .. 1.6 (boost)
      lateralLag?: number; // horizontal inertia offset from leaning
      scarfColor?: string;
      trimColor?: string;
      scale?: number;
    } = {}
  ): void {
    const dir = options.direction ?? 1;
    const speedFactor = options.speedFactor ?? 1.0;
    const lateralLag = options.lateralLag ?? 0;
    const scarfColor = options.scarfColor ?? '#FF5722';
    const trimColor = options.trimColor ?? '#FFE833';
    const scale = options.scale ?? 1.0;

    ctx.save();
    ctx.translate(neckX, neckY);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const freq = 5.5 + speedFactor * 9.5;
    const tailLen = (24 + speedFactor * 20) * dir;
    const amp = 3.2 + speedFactor * 3.8;

    // 1. Secondary shorter inner ribbon tail (drawn behind main tail)
    const drawTail = (len: number, widthStart: number, widthEnd: number, phaseOffset: number, yDrop: number, shade: boolean) => {
      const steps = 6;
      const topPts: { x: number; y: number }[] = [];
      const botPts: { x: number; y: number }[] = [];

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const wave = Math.sin(time * freq - t * 3.4 + phaseOffset) * amp * Math.pow(t, 0.85);
        const flutter = Math.cos(time * freq * 1.6 - t * 5.0 + phaseOffset) * 1.4 * t;
        const px = len * t + lateralLag * t * 0.9;
        const py = yDrop * t + wave + flutter;
        const halfW = (widthStart * (1 - t) + widthEnd * t) * 0.5;
        topPts.push({ x: px, y: py - halfW });
        botPts.push({ x: px, y: py + halfW });
      }

      ctx.beginPath();
      ctx.moveTo(topPts[0].x, topPts[0].y);
      for (let i = 1; i <= steps; i++) {
        ctx.lineTo(topPts[i].x, topPts[i].y);
      }
      for (let i = steps; i >= 0; i--) {
        ctx.lineTo(botPts[i].x, botPts[i].y);
      }
      ctx.closePath();

      ctx.fillStyle = shade ? '#D94111' : scarfColor;
      ctx.fill();

      // Bright yellow Guochao trim stripe along upper ribbon edge
      if (!shade) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = trimColor;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(topPts[0].x, topPts[0].y + 2.2);
        for (let i = 1; i <= steps; i++) {
          ctx.lineTo(topPts[i].x, topPts[i].y + 2.2);
        }
        ctx.stroke();
        ctx.restore();
      }

      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.3;
      ctx.stroke();
    };

    drawTail(tailLen * 0.78, 8.5, 6.0, 1.35, 9 + speedFactor * 3, true);
    drawTail(tailLen, 10.5, 7.2, 0, 4 - speedFactor * 2, false);

    // 2. Cozy wrapped neck collar with cel-shaded fold & highlight
    ctx.fillStyle = scarfColor;
    ctx.beginPath();
    ctx.roundRect(-14, -4.5, 28, 9.5, 5);
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(58, 33, 17, 0.22)';
    ctx.fillRect(-14, 1, 28, 5);
    ctx.fillStyle = trimColor;
    ctx.fillRect(-10, -4.5, 20, 2.2);
    ctx.restore();

    ctx.strokeStyle = this.inkColor;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-14, -4.5, 28, 9.5, 5);
    ctx.stroke();

    // Scarf knot tuck
    ctx.fillStyle = scarfColor;
    ctx.beginPath();
    ctx.arc(dir * 5, 0.5, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws a Toon / Cel-Shaded 2.5D Player Vehicle & Courier in high-luminance bright yellow
   * with squash-and-stretch deformation, dynamic fluttering scarf, and high-contrast focal halo.
   */
  public drawToonVehicle25D(ctx: CanvasRenderingContext2D, opts: ToonVehicleRenderOptions): void {
    const {
      x,
      y,
      vehicleId,
      bodyColor,
      accentColor,
      leanAngle,
      swayOffset,
      isAccelerating,
      isBraking,
      hornWaveProgress,
      packedCount,
      parcelTypes = [],
      time,
    } = opts;

    // High-luminance bright yellow hero fallback/boost for maximum road readability
    const heroYellow = vehicleId === 'v0' ? '#FFE833' : bodyColor;
    const heroYellowShade = vehicleId === 'v0' ? '#E5A900' : 'rgba(58, 33, 17, 0.24)';
    const helmetYellow = '#FFE833';

    // Dynamic deformation parameters (squash & stretch + suspension road rumble)
    const speedFactor = isAccelerating ? 1.55 : isBraking ? 0.45 : 1.0;
    const rumbleFreq = isAccelerating ? 34 : isBraking ? 14 : 24;
    const rumbleY = Math.sin(time * rumbleFreq) * (isAccelerating ? 1.5 : 0.9);
    const turnLift = -Math.abs(leanAngle) * 10;

    let squashX = 1.0;
    let squashY = 1.0;
    if (isAccelerating) {
      const pulse = Math.sin(time * 22) * 0.018;
      squashX = 0.94 - pulse;
      squashY = 1.07 + pulse;
    } else if (isBraking) {
      squashX = 1.08;
      squashY = 0.92;
    } else {
      const turnSquash = Math.abs(leanAngle) * 0.14;
      squashX = 1 + turnSquash * 0.4;
      squashY = 1 - turnSquash * 0.35;
    }

    const vScale = opts.scale ?? viewportAdapter.worldScale;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(vScale, vScale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 1. High-Contrast Visual Focus Halo & Ground Contact Shadow (keeps hero locked in visual center!)
    const focusGlow = ctx.createRadialGradient(0, 10, 6, 0, 10, 64);
    focusGlow.addColorStop(0, isAccelerating ? 'rgba(255, 232, 51, 0.46)' : 'rgba(255, 244, 140, 0.32)');
    focusGlow.addColorStop(0.55, 'rgba(255, 232, 51, 0.12)');
    focusGlow.addColorStop(1, 'rgba(255, 232, 51, 0)');
    ctx.fillStyle = focusGlow;
    ctx.beginPath();
    ctx.ellipse(0, 14, 62, 34, 0, 0, Math.PI * 2);
    ctx.fill();

    // Forward headlight cone illuminating the road ahead for 2.5D depth
    const beamGrad = ctx.createLinearGradient(0, -10, 0, -115);
    beamGrad.addColorStop(0, 'rgba(255, 249, 196, 0.36)');
    beamGrad.addColorStop(1, 'rgba(255, 249, 196, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(-12, -16);
    ctx.lineTo(-42, -112);
    ctx.lineTo(42, -112);
    ctx.lineTo(12, -16);
    ctx.closePath();
    ctx.fill();

    // Expanding cel-shaded horn sound rings
    if (hornWaveProgress > 0 && hornWaveProgress < 1) {
      const r1 = 28 + hornWaveProgress * 96;
      const alpha = Math.max(0, 1 - hornWaveProgress);
      ctx.strokeStyle = `rgba(255, 232, 51, ${alpha})`;
      ctx.lineWidth = 4.8;
      ctx.beginPath();
      ctx.arc(0, -18, r1, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.92})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, -18, r1 * 0.72, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }

    // Crisp ground contact shadow
    ctx.fillStyle = 'rgba(42, 24, 12, 0.38)';
    ctx.beginPath();
    ctx.ellipse(0, 36, 33 * squashX, 11.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Braking tire skid marks & brake glow
    if (isBraking) {
      ctx.strokeStyle = 'rgba(42, 24, 12, 0.45)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-4, 34);
      ctx.lineTo(-6, 62);
      ctx.moveTo(4, 34);
      ctx.lineTo(6, 62);
      ctx.stroke();
    }

    // Acceleration speed lines & dynamic exhaust jet
    if (isAccelerating) {
      ctx.strokeStyle = 'rgba(255, 253, 224, 0.88)';
      ctx.lineWidth = 3.2;
      for (let i = -1; i <= 1; i += 2) {
        const flicker = Math.sin(time * 40 + i) * 7;
        ctx.beginPath();
        ctx.moveTo(i * 22, 26);
        ctx.lineTo(i * 27, 64 + flicker);
        ctx.stroke();
      }
      ctx.fillStyle = '#FF6B1A';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-9, 28);
      ctx.lineTo(0, 54 + Math.sin(time * 48) * 5);
      ctx.lineTo(9, 28);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFE833';
      ctx.beginPath();
      ctx.moveTo(-4.5, 28);
      ctx.lineTo(0, 43 + Math.cos(time * 52) * 3);
      ctx.lineTo(4.5, 28);
      ctx.closePath();
      ctx.fill();
    }

    // Apply lean, suspension bounce, and squash-and-stretch deformation around vehicle pivot
    ctx.translate(0, rumbleY + turnLift);
    ctx.rotate(leanAngle);
    ctx.scale(squashX, squashY);

    const isTrike = vehicleId === 'v4';
    const isTruck = vehicleId === 'v5';
    const isFlagship = vehicleId === 'v6';
    const treadPhase = (time * (isAccelerating ? 28 : isBraking ? 6 : 16)) % 1;

    const drawTreadTire = (tx: number, ty: number, tw: number, th: number) => {
      ctx.fillStyle = '#252730';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, 6);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#4B505E';
      for (let k = -1; k < 4; k++) {
        ctx.fillRect(tx, ty + (k + treadPhase) * 7, tw, 2.4);
      }
      ctx.restore();
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, 6);
      ctx.stroke();
    };

    if (isTruck) {
      // === v5 微型小货车 (2.5D Rear-3/4 Kei Cargo Truck) ===
      // Forward cab roof & rear window towering slightly ahead of the cargo bay
      ctx.fillStyle = '#FFFDF2';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(-27, -64, 54, 42, 10);
      ctx.fill();
      ctx.stroke();

      // Wide truck side-mirrors
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-26, -46);
      ctx.lineTo(-34, -48);
      ctx.moveTo(26, -46);
      ctx.lineTo(34, -48);
      ctx.stroke();
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.roundRect(-38, -54, 6, 12, 2.5);
      ctx.roundRect(32, -54, 6, 12, 2.5);
      ctx.fill();
      ctx.stroke();

      // Rear cab observation window
      ctx.fillStyle = '#BAE6FD';
      ctx.beginPath();
      ctx.roundRect(-18, -57, 36, 15, 4);
      ctx.fill();
      ctx.stroke();

      // Wide dual rear tires + mudflaps
      drawTreadTire(-32, 16, 15, 22);
      drawTreadTire(17, 16, 15, 22);

      // Rear under-chassis & steel bumper
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(-33, 14, 66, 9, 3.5);
      ctx.fill();
      ctx.stroke();

      // Wide ribbed cargo truck bed & drop-side tailgate
      ctx.fillStyle = heroYellow;
      ctx.beginPath();
      ctx.roundRect(-35, -18, 70, 35, 6);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = heroYellowShade;
      ctx.fillRect(-35, 3, 70, 14);
      ctx.fillStyle = accentColor;
      ctx.fillRect(-35, -8, 70, 5.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(-33, -17, 66, 4);
      ctx.restore();
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.roundRect(-35, -18, 70, 35, 6);
      ctx.stroke();

      // Tailgate vertical ribs
      ctx.strokeStyle = 'rgba(58, 33, 17, 0.35)';
      ctx.lineWidth = 1.6;
      for (const rx of [-20, -7, 7, 20]) {
        ctx.beginPath();
        ctx.moveTo(rx, -14);
        ctx.lineTo(rx, 13);
        ctx.stroke();
      }

      // Twin tail-light bars + truck license plate
      ctx.fillStyle = isBraking ? '#FF3B30' : '#E11D48';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-32, 7, 12, 6, 2);
      ctx.roundRect(20, 7, 12, 6, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.roundRect(-9, 17, 18, 7, 2);
      ctx.fill();
      ctx.stroke();
    } else if (isTrike) {
      // === v4 老街三轮车 (2.5D Rear-3/4 Electric Cargo Trike) ===
      // Front steering cowl peeking ahead of rider
      ctx.fillStyle = heroYellow;
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-18, -22, 36, 18, 9);
      ctx.fill();
      ctx.stroke();

      // Twin outboard rear tires + horizontal rear axle
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(-28, 25);
      ctx.lineTo(28, 25);
      ctx.stroke();
      drawTreadTire(-32, 16, 13, 21);
      drawTreadTire(19, 16, 13, 21);

      // Slatted open cargo bed behind saddle
      ctx.fillStyle = heroYellow;
      ctx.beginPath();
      ctx.roundRect(-29, -8, 58, 28, 6);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = heroYellowShade;
      ctx.fillRect(-29, 8, 58, 13);
      ctx.fillStyle = accentColor;
      ctx.fillRect(-29, -8, 58, 6);
      ctx.restore();
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-29, -8, 58, 28, 6);
      ctx.stroke();

      // Slat grooves
      ctx.strokeStyle = 'rgba(58, 33, 17, 0.32)';
      ctx.lineWidth = 1.5;
      for (const rx of [-16, -5, 5, 16]) {
        ctx.beginPath();
        ctx.moveTo(rx, -4);
        ctx.lineTo(rx, 17);
        ctx.stroke();
      }

      // Twin corner brake lamps + license plate
      ctx.fillStyle = isBraking ? '#FF3B30' : '#E11D48';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-25, 11, 9, 5.5, 2);
      ctx.roundRect(16, 11, 9, 5.5, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.roundRect(-7, 17, 14, 6.5, 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // === Scooter Family (v0 / v1 / v2 / v3 / v6 联名款) ===
      if (vehicleId === 'v1' || vehicleId === 'v3' || isFlagship) {
        ctx.fillStyle = isFlagship ? 'rgba(254, 240, 138, 0.45)' : 'rgba(186, 230, 253, 0.48)';
        ctx.strokeStyle = isFlagship ? '#F59E0B' : '#38BDF8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-21, -36, 42, 18, 5);
        ctx.fill();
        ctx.stroke();
      }

      // 2.5D Front Cowl Wing / Fender visible ahead of knees
      ctx.fillStyle = heroYellow;
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(-24, -18, 48, 22, 11);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(-20, -17, 14, 18);
      ctx.restore();
      ctx.stroke();

      // Amber front turn indicators on outer cowl
      ctx.fillStyle = '#FF7A1A';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(-20, -9, 3.8, 0, Math.PI * 2);
      ctx.arc(20, -9, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rear tire with animated spinning tread bars
      drawTreadTire(-9, 17, 18, 22);

      // Side footboards & chrome footrest pegs
      ctx.fillStyle = '#4A4E5A';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(-27, 8, 9, 7, 3);
      ctx.roundRect(18, 8, 9, 7, 3);
      ctx.fill();
      ctx.stroke();

      // Vehicle tier silhouette extras (side pannier pods / twin shocks for upgraded tiers)
      if (vehicleId === 'v2' || vehicleId === 'v3' || isFlagship) {
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.roundRect(-27, 1, 9, 17, 4);
        ctx.roundRect(18, 1, 9, 17, 4);
        ctx.fill();
        ctx.stroke();
      }

      if (vehicleId === 'v3' || isFlagship) {
        ctx.fillStyle = isFlagship ? accentColor : '#1E293B';
        ctx.strokeStyle = this.inkColor;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-23, 1);
        ctx.lineTo(-37, -7);
        ctx.lineTo(-35, 3);
        ctx.lineTo(-23, 8);
        ctx.closePath();
        ctx.moveTo(23, 1);
        ctx.lineTo(37, -7);
        ctx.lineTo(35, 3);
        ctx.lineTo(23, 8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // 2.5D Cel-Shaded Scooter Rear Hull
      ctx.fillStyle = heroYellow;
      ctx.beginPath();
      ctx.roundRect(-23, -3, 46, 27, 13);
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = heroYellowShade;
      ctx.fillRect(-23, 13, 46, 12);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
      ctx.beginPath();
      ctx.roundRect(-18, -0.5, 24, 5.5, 3);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.roundRect(-23, -3, 46, 27, 13);
      ctx.stroke();

      // Rear license plate & ruby tail lamp
      ctx.fillStyle = '#E0F2FE';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-7, 20, 14, 7, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isBraking ? '#FF3B30' : '#E11D48';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(-9, 11, 18, 7, 3.5);
      ctx.fill();
      ctx.stroke();
    }

    if (isBraking) {
      ctx.fillStyle = 'rgba(255, 59, 48, 0.42)';
      ctx.beginPath();
      ctx.arc(0, 14, 24, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- 2.5D Courier Rider (Dynamic Lean + Fluttering Scarf + Bright Yellow Helmet) ---
    ctx.save();
    ctx.translate(0, isTruck ? -20 : isTrike ? -17 : -14);

    if (!isTruck) {
      // Twin handlebars & round chrome rearview mirrors ahead of rider (scooter & trike)
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-24, -15);
      ctx.lineTo(-14, -10);
      ctx.moveTo(24, -15);
      ctx.lineTo(14, -10);
      ctx.stroke();

      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-21, -15);
      ctx.lineTo(-26, -26);
      ctx.moveTo(21, -15);
      ctx.lineTo(26, -26);
      ctx.stroke();

      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(-27, -28, 4.6, 0, Math.PI * 2);
      ctx.arc(27, -28, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Denim legs straddling the scooter + sneakers
      ctx.fillStyle = '#3B6D9C';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-16, 1, 32, 14, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FF6B1A';
      ctx.beginPath();
      ctx.roundRect(-21, 7, 8, 7, 3);
      ctx.roundRect(13, 7, 8, 7, 3);
      ctx.fill();
      ctx.stroke();
    }

    // White tee sleeves
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.roundRect(-21, -16, 9, 11, 4.5);
    ctx.roundRect(12, -16, 9, 11, 4.5);
    ctx.fill();
    ctx.stroke();

    // Courier vest (High-luminance bright yellow top shoulder yoke + vibrant orange/accent chest)
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.roundRect(-16, -20, 32, 24, 9);
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Bright yellow upper shoulder highlight band for ultra-high figure/ground pop
    ctx.fillStyle = '#FFE833';
    ctx.fillRect(-16, -20, 32, 8);
    // Crisp high-vis reflective chevron strip across back
    ctx.fillStyle = '#FFFDF2';
    ctx.fillRect(-12, -6, 24, 3.5);
    ctx.restore();

    ctx.strokeStyle = this.inkColor;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.roundRect(-16, -20, 32, 24, 9);
    ctx.stroke();

    // Dynamic Fluttering Scarf around courier neck (streams dynamically with speed & steering!)
    const scarfDir: -1 | 1 = leanAngle <= 0 ? 1 : -1;
    this.drawFlutteringScarf(ctx, 0, -18, time, {
      direction: scarfDir,
      speedFactor,
      lateralLag: -leanAngle * 46,
      scarfColor: '#FF4D1A',
      trimColor: '#FFE833',
      scale: 0.96,
    });

    // Oversized 2.5D Toon Helmet in High-Luminance Bright Yellow (#FFE833)
    const headShiftX = Math.max(-3.5, Math.min(3.5, leanAngle * 14));
    ctx.save();
    ctx.translate(headShiftX, -31);

    ctx.fillStyle = helmetYellow;
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.fill();

    // Cel shadow crescent + racing stripes + glossy specular + goggles inside helmet clip
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(217, 130, 0, 0.28)';
    ctx.beginPath();
    ctx.arc(5, 6, 19, 0, Math.PI * 2);
    ctx.fill();

    // Cream & Flame-Orange racing stripes
    ctx.fillStyle = '#FFFDF2';
    ctx.fillRect(-6, -19, 12, 26);
    ctx.fillStyle = '#FF5722';
    ctx.fillRect(-2.5, -19, 5, 25);
    ctx.fillRect(-13.5, -16, 3.5, 19);
    ctx.fillRect(10, -16, 3.5, 19);

    // Specular pill highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.ellipse(-8.5, -9, 5.2, 2.8, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = this.inkColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.stroke();

    // Pushed-up retro riding goggles band across helmet brow
    ctx.fillStyle = '#38BDF8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-14, -7, 12, 7.5, 3.5);
    ctx.roundRect(2, -7, 12, 7.5, 3.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.fillRect(-11, -5.5, 5, 2);
    ctx.fillRect(5, -5.5, 5, 2);

    ctx.restore(); // end helmet
    ctx.restore(); // end rider

    // 3. Spring-Swaying 2.5D Cel-Shaded Parcel Tower on Rear Rack
    const towerCount = Math.max(2, Math.min(6, packedCount || 4));
    const hasLong = parcelTypes.includes('long');
    const hasFragile = parcelTypes.includes('fragile');
    const hasFresh = parcelTypes.includes('fresh');

    ctx.save();
    ctx.translate(swayOffset, -15);
    ctx.rotate((swayOffset * 0.85 * Math.PI) / 180);
    // Subtle cargo flex on sharp sway
    const cargoFlex = Math.min(0.06, Math.abs(swayOffset) * 0.004);
    ctx.scale(1 + cargoFlex, 1 - cargoFlex * 0.5);

    // Acoustic guitar neck sticking out diagonally if a long parcel was packed
    if (hasLong) {
      ctx.save();
      ctx.translate(-16, -24);
      ctx.rotate(-0.85);
      ctx.fillStyle = '#8B5A2B';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 2.2;
      ctx.fillRect(-3.5, -36, 7, 36);
      ctx.strokeRect(-3.5, -36, 7, 36);
      ctx.fillStyle = '#523015';
      ctx.beginPath();
      ctx.roundRect(-5.5, -44, 11, 10, 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    const boxPalette = [
      { top: '#FBBF24', front: '#D97706' },
      { top: '#8DD17D', front: '#5EA84F' },
      { top: '#F47E96', front: '#C9526A' },
      { top: '#6EC2F5', front: '#3B94CC' },
      { top: '#BF8CF0', front: '#8D58C4' },
      { top: '#FFE833', front: '#D4A800' },
    ];

    for (let i = 0; i < towerCount; i++) {
      const bw = 34 - (i % 2) * 4;
      const bh = 16;
      const bx = -bw / 2 + Math.sin(i * 1.7) * 4.5;
      const by = -i * 13;
      const isFragileLayer = hasFragile && i === Math.min(2, towerCount - 1);
      const pal = isFragileLayer ? boxPalette[2] : boxPalette[i % boxPalette.length];

      ctx.save();
      ctx.translate(bx + bw / 2, by + bh / 2);
      ctx.rotate((i % 2 === 0 ? 1 : -1) * 0.08);
      this.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 4, pal.top, pal.front, 2.2);

      // 2.5D Top Lid bevel highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.fillRect(-bw / 2 + 2, -bh / 2 + 1.5, bw - 4, 3.5);

      if (isFragileLayer) {
        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.arc(-2.5, -1, 2.4, 0, Math.PI * 2);
        ctx.arc(2.5, -1, 2.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#FFF5C4';
        ctx.strokeStyle = this.inkColor;
        ctx.lineWidth = 1.5;
        ctx.fillRect(-3.5, -bh / 2, 7, bh);
        ctx.strokeRect(-3.5, -bh / 2, 7, bh);
      }
      ctx.restore();
    }

    // Iced Boba Milk Tea perched on top when fresh parcel is packed
    if (hasFresh) {
      const topY = -(towerCount - 1) * 13 - 10;
      ctx.save();
      ctx.translate(6, topY);
      ctx.fillStyle = '#A855F7';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 1.8;
      ctx.fillRect(1, -16, 3.5, 9);
      ctx.strokeRect(1, -16, 3.5, 9);

      ctx.fillStyle = '#F3D6A4';
      ctx.beginPath();
      ctx.moveTo(-7, -7);
      ctx.lineTo(7, -7);
      ctx.lineTo(5, 7);
      ctx.lineTo(-5, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(0, -7, 7, Math.PI, 0);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Bungee cords
    ctx.strokeStyle = '#2F6843';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-14, 10);
    ctx.lineTo(-10, -(towerCount - 1) * 13 - 2);
    ctx.moveTo(14, 10);
    ctx.lineTo(10, -(towerCount - 1) * 13 - 2);
    ctx.stroke();

    ctx.restore(); // end cargo stack
    ctx.restore(); // end hero vehicle
  }
}

export const spriteManager = new SpriteManager();
