/**
 * Pure GameCore State Machine & Canvas2D Renderer for 《这单真装不下了 / Courier Rush》.
 * Strictly zero DOM dependencies — renders 100% onto a single Canvas via PlatformAdapter.
 */

import { OffscreenCanvasSurface, platform, PointerEventData } from './PlatformAdapter';
import { ParcelFaceMood, ResourceManager } from './ResourceManager';
import {
  ACCESSORY_UPGRADES,
  BOX_UPGRADES,
  DistrictPhase,
  getComboMultiplier,
  getRiderTitle,
  INITIAL_NEIGHBORS,
  NEIGHBOR_LINES,
  NeighborProfile,
  PARCEL_NEEDS,
  PARCEL_PATIENCE,
  ParcelType,
  PHASE_CONFIGS,
  RouteColor,
  PICKUP_MAX_SELECT,
  ROUTE_COLOR_NAMES,
  STRAP_TIME_COST,
  TOWER_PHYSICS,
  VEHICLE_UPGRADES,
  VehicleUpgrade,
  WeatherType,
  WEATHER_MODIFIERS,
} from './GameConfig';
import { ParcelInstance, PackingStats, PackingSystem } from './PackingSystem';
import { PickupSystem } from './PickupSystem';
import { BoundingBox, DrivingSystem, HazardType } from './DrivingSystem';
import { spriteManager } from './SpriteManager';
import { GameParticleSystem } from './GameParticleSystem';

export type CoreGameState = 'LOBBY' | 'GARAGE' | 'PICKUP' | 'PACKING' | 'DRIVING' | 'GAMEOVER';

export type GameState =
  | CoreGameState
  | 'CODEX'
  | 'LEADERBOARD'
  | 'PAUSED';

export type LanePosition = -1 | 0 | 1;

export interface PlayerLaneState {
  x: LanePosition; // Logical target lane across 3 lanes (-1: left, 0: center, 1: right)
  fromX: number; // Starting lane value when an Ease-out transition begins
  interpolatedX: number; // Smoothly eased lane position in [-1, 1]
  transitionProgress: number; // Normalized [0..1] progress along non-linear Ease-out curve
  transitionDuration: number; // Duration (seconds) for current lane switch
  velocityX: number; // Current horizontal velocity for scooter lean & inertial force
}

export interface CargoSpringState {
  offset: number; // Lateral spring displacement / tilt driver (px)
  velocity: number; // Spring oscillation velocity
  stiffness: number; // Spring restoring constant k
  damping: number; // Viscous damping factor c
}

export interface CollisionPenaltyState {
  active: boolean;
  timer: number;
  duration: number;
  hazardType: HazardType | null;
  speedMultiplier: number;
}

export interface DeliveryOrder {
  orderId: string;
  parcelId: string;
  parcelName: string;
  parcelType: ParcelType;
  routeColor: RouteColor;
  fee: number;
  tip: number;
  customerId: NeighborProfile['id'];
  customerName: string;
  /** Short destination label, e.g. 猫咖. */
  destLabel: string;
  /** Door / address, e.g. 清风小巷 8 号. */
  door: string;
  /** Seconds left before the customer gives up. */
  patience: number;
  delivered: boolean;
  /** True while this parcel is teetering on the tower (cannot be delivered / re-targeted). */
  atRisk?: boolean;
}

export interface PackingFitResult {
  fits: boolean;
  reason?: 'OUT_OF_BOUNDS' | 'CELL_OCCUPIED' | 'INVALID_DIMENSIONS';
  occupiedCells: { gx: number; gy: number }[];
}

type GarageTab = 'box' | 'vehicle' | 'accessory';

const INK = '#4A2C18';

export interface RoadPerspectiveBounds {
  horizonY: number;
  roadTopLeft: number;
  roadTopRight: number;
  roadBotLeft: number;
  roadBotRight: number;
}

/**
 * 2.5D High-Contrast Stylized RoadRenderer Module.
 * Draws desaturated textured asphalt, cel-shaded Guochao curbs,
 * yellow side-lane boundaries, and white 3-lane dashed markings with thick black outlines.
 */
export class RoadRenderer {
  public readonly blackOutline: string = '#111111';
  public readonly horizonY: number = 132;
  private textureCache: Partial<Record<DistrictPhase, OffscreenCanvasSurface>> = {};

  public getPerspectiveBounds(width: number): RoadPerspectiveBounds {
    return {
      horizonY: this.horizonY,
      roadTopLeft: 141,
      roadTopRight: width - 141,
      roadBotLeft: 40,
      roadBotRight: width - 40,
    };
  }

  public buildRoadTexture(phase: DistrictPhase): OffscreenCanvasSurface | null {
    const existing = this.textureCache[phase];
    if (existing) return existing;

    const surface = platform.createOffscreenCanvas(256, 256);
    if (!surface) return null;

    const { ctx } = surface;
    const isNight = phase === 'phase2';

    // Desaturated mid-tone asphalt base for maximum contrast with white dashes & yellow boundaries
    ctx.fillStyle = isNight ? '#393A4E' : '#9C968F';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle stone/asphalt grain flecks
    for (let i = 0; i < 96; i++) {
      const px = (i * 67) % 256;
      const py = (i * 131) % 256;
      const w = 12 + (i % 18);
      const h = 3 + (i % 4);
      ctx.fillStyle =
        i % 3 === 0
          ? isNight
            ? 'rgba(255, 255, 255, 0.045)'
            : 'rgba(255, 252, 245, 0.1)'
          : isNight
          ? 'rgba(12, 12, 22, 0.22)'
          : 'rgba(34, 28, 24, 0.09)';
      ctx.beginPath();
      ctx.roundRect(px, py, w, h, 2);
      ctx.fill();
    }

    // Subtle cross-pavement texture bands
    ctx.strokeStyle = isNight ? 'rgba(15, 15, 28, 0.22)' : 'rgba(30, 25, 22, 0.08)';
    ctx.lineWidth = 1.2;
    for (let row = 0; row < 4; row++) {
      const sy = row * 64 + 16;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(256, sy);
      ctx.stroke();
    }

    this.textureCache[phase] = surface;
    return surface;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    scrollY: number,
    phase: DistrictPhase
  ): void {
    const bounds = this.getPerspectiveBounds(width);

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    this.drawSkyAndArchway(ctx, width, bounds.horizonY, phase);
    this.drawSidewalks(ctx, width, height, bounds, phase);
    this.drawRoadSurface(ctx, width, height, bounds, scrollY, phase);
    this.drawCurbEdges(ctx, height, bounds, scrollY, phase);
    this.drawYellowSideBoundaries(ctx, height, bounds, phase);
    this.drawWhiteDashedLaneMarkings(ctx, height, bounds, scrollY, phase);

    ctx.restore();
  }

  private drawSkyAndArchway(
    ctx: CanvasRenderingContext2D,
    width: number,
    horizonY: number,
    phase: DistrictPhase
  ): void {
    const isNight = phase === 'phase2';

    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY + 26);
    if (isNight) {
      skyGrad.addColorStop(0, '#1B1F48');
      skyGrad.addColorStop(0.6, '#583576');
      skyGrad.addColorStop(1, '#FB923C');
    } else {
      skyGrad.addColorStop(0, '#F59E0B');
      skyGrad.addColorStop(0.55, '#FDE08D');
      skyGrad.addColorStop(1, '#FFF8DC');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-48, 0, width + 96, horizonY + 26);

    // Sun / Moon disc
    ctx.fillStyle = isNight ? '#FEF08A' : '#FFFDF0';
    ctx.beginPath();
    ctx.arc(width * 0.5, horizonY - 46, isNight ? 20 : 28, 0, Math.PI * 2);
    ctx.fill();

    // Distant Guochao Paifang Archway with bold black outline
    ctx.fillStyle = isNight ? '#4C3B6E' : '#E86A33';
    ctx.strokeStyle = this.blackOutline;
    ctx.lineWidth = 2.6;
    ctx.fillRect(156, 86, 63, 46);
    ctx.strokeRect(156, 86, 63, 46);

    ctx.fillStyle = isNight ? '#F6A56B' : '#FFF4CC';
    ctx.fillRect(171, 100, 33, 32);
    ctx.strokeRect(171, 100, 33, 32);

    ctx.fillStyle = isNight ? '#FACC15' : '#FBBF24';
    ctx.beginPath();
    ctx.moveTo(142, 90);
    ctx.lineTo(187.5, 65);
    ctx.lineTo(233, 90);
    ctx.lineTo(222, 95);
    ctx.lineTo(153, 95);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private drawSidewalks(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    bounds: RoadPerspectiveBounds,
    phase: DistrictPhase
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    ctx.fillStyle = isNight ? '#5C5473' : '#EAD8BF';
    ctx.beginPath();
    ctx.moveTo(-48, horizonY);
    ctx.lineTo(roadTopLeft, horizonY);
    ctx.lineTo(roadBotLeft, height);
    ctx.lineTo(-48, height);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(roadTopRight, horizonY);
    ctx.lineTo(width + 48, horizonY);
    ctx.lineTo(width + 48, height);
    ctx.lineTo(roadBotRight, height);
    ctx.closePath();
    ctx.fill();
  }

  private drawRoadSurface(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    bounds: RoadPerspectiveBounds,
    scrollY: number,
    phase: DistrictPhase
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(roadTopLeft, horizonY);
    ctx.lineTo(roadTopRight, horizonY);
    ctx.lineTo(roadBotRight, height);
    ctx.lineTo(roadBotLeft, height);
    ctx.closePath();

    ctx.fillStyle = isNight ? '#393A4E' : '#9C968F';
    ctx.fill();
    ctx.clip();

    // Tile cached offscreen asphalt grain
    const tex = this.buildRoadTexture(phase)?.canvas;
    if (tex) {
      const tileH = 128;
      const yOff = (scrollY * 0.72) % tileH;
      for (let ty = horizonY - tileH + yOff; ty < height; ty += tileH) {
        ctx.drawImage(tex, roadBotLeft, ty, roadBotRight - roadBotLeft, tileH);
      }
    }

    // Subtle perspective cross-seams for forward speed feedback
    const seamStep = 88;
    const seamOffset = scrollY % seamStep;
    ctx.strokeStyle = isNight ? 'rgba(17, 17, 26, 0.36)' : 'rgba(24, 24, 27, 0.14)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 8; i++) {
      const t = (i * seamStep + seamOffset) / (8 * seamStep);
      const y = horizonY + t * t * (height - horizonY);
      ctx.beginPath();
      ctx.moveTo(roadBotLeft - 10, y);
      ctx.lineTo(roadBotRight + 10, y);
      ctx.stroke();
    }

    // Cel-shaded inner shoulder shadow along road edges
    ctx.strokeStyle = isNight ? 'rgba(12, 12, 24, 0.44)' : 'rgba(24, 24, 27, 0.18)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(roadTopLeft, horizonY);
    ctx.lineTo(roadBotLeft, height);
    ctx.moveTo(roadTopRight, horizonY);
    ctx.lineTo(roadBotRight, height);
    ctx.stroke();

    if (isNight) {
      const laneGlow = ctx.createLinearGradient(0, horizonY, 0, height);
      laneGlow.addColorStop(0, 'rgba(251, 146, 60, 0.11)');
      laneGlow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = laneGlow;
      ctx.fillRect(0, horizonY, width, height - horizonY);
    }

    ctx.restore();
  }

  private drawCurbEdges(
    ctx: CanvasRenderingContext2D,
    height: number,
    bounds: RoadPerspectiveBounds,
    scrollY: number,
    phase: DistrictPhase
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;
    const curbPeriod = 96;
    const numBlocks = 7;
    const totalRange = numBlocks * curbPeriod;
    const scrollMod = scrollY % (curbPeriod * 2);

    ctx.save();
    ctx.strokeStyle = this.blackOutline;
    ctx.lineWidth = 2.8;

    for (let i = -2; i < numBlocks + 1; i++) {
      const d1 = i * curbPeriod + scrollMod;
      const d2 = d1 + curbPeriod;
      const t1 = Math.max(0, d1 / totalRange);
      const t2 = Math.min(1.06, d2 / totalRange);
      if (t2 <= 0 || t1 >= 1.05) continue;

      const p1 = t1 * t1;
      const p2 = t2 * t2;
      const y1 = horizonY + p1 * (height - horizonY);
      const y2 = horizonY + p2 * (height - horizonY);

      const lx1 = roadTopLeft + (roadBotLeft - roadTopLeft) * p1;
      const lx2 = roadTopLeft + (roadBotLeft - roadTopLeft) * p2;
      const rx1 = roadTopRight + (roadBotRight - roadTopRight) * p1;
      const rx2 = roadTopRight + (roadBotRight - roadTopRight) * p2;

      const curbW1 = 4 + 8 * p1;
      const curbW2 = 4 + 8 * p2;

      const isPrimary = Math.abs(i) % 2 === 0;
      ctx.fillStyle = isPrimary
        ? isNight
          ? '#F43F5E'
          : '#EF4444'
        : isNight
        ? '#FACC15'
        : '#FFE833';

      ctx.beginPath();
      ctx.moveTo(lx1 - curbW1, y1);
      ctx.lineTo(lx1, y1);
      ctx.lineTo(lx2, y2);
      ctx.lineTo(lx2 - curbW2, y2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(rx1, y1);
      ctx.lineTo(rx1 + curbW1, y1);
      ctx.lineTo(rx2 + curbW2, y2);
      ctx.lineTo(rx2, y2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Thick black outer curb line
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(roadTopLeft, horizonY);
    ctx.lineTo(roadBotLeft, height);
    ctx.moveTo(roadTopRight, horizonY);
    ctx.lineTo(roadBotRight, height);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws stylized 2.5D perspective yellow side-lane boundaries along both road shoulders
   * with thick black outlines for crisp figure-ground contrast.
   */
  public drawYellowSideBoundaries(
    ctx: CanvasRenderingContext2D,
    height: number,
    bounds: RoadPerspectiveBounds,
    phase: DistrictPhase
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    // Inset slightly inside curb edge so the yellow boundary ribbon reads distinctly inside the asphalt
    const leftTopCenter = roadTopLeft + 4.5;
    const leftBotCenter = roadBotLeft + 12.5;
    const rightTopCenter = roadTopRight - 4.5;
    const rightBotCenter = roadBotRight - 12.5;

    const topHalfW = 1.6;
    const botHalfW = 5.4;

    const boundaries = [
      { topX: leftTopCenter, botX: leftBotCenter },
      { topX: rightTopCenter, botX: rightBotCenter },
    ];

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (const b of boundaries) {
      // 1. Perspective yellow boundary trapezoid
      ctx.beginPath();
      ctx.moveTo(b.topX - topHalfW, horizonY);
      ctx.lineTo(b.topX + topHalfW, horizonY);
      ctx.lineTo(b.botX + botHalfW, height);
      ctx.lineTo(b.botX - botHalfW, height);
      ctx.closePath();

      ctx.fillStyle = isNight ? '#FACC15' : '#FFE833';
      ctx.fill();

      // Subtle cel-shaded warm amber inner band for depth
      ctx.save();
      ctx.clip();
      ctx.fillStyle = isNight ? '#EAB308' : '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(b.topX + topHalfW * 0.25, horizonY);
      ctx.lineTo(b.topX + topHalfW, horizonY);
      ctx.lineTo(b.botX + botHalfW, height);
      ctx.lineTo(b.botX + botHalfW * 0.25, height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // 2. Thick black outlines flanking both edges of the yellow boundary
      ctx.strokeStyle = this.blackOutline;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(b.topX - topHalfW, horizonY);
      ctx.lineTo(b.botX - botHalfW, height);
      ctx.moveTo(b.topX + topHalfW, horizonY);
      ctx.lineTo(b.botX + botHalfW, height);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Draws stylized 3-lane white dashed lane dividers in true 2.5D perspective
   * (foreshortened trapezoids with thick black outlines) separating Left, Center, and Right lanes.
   */
  public drawWhiteDashedLaneMarkings(
    ctx: CanvasRenderingContext2D,
    height: number,
    bounds: RoadPerspectiveBounds,
    scrollY: number,
    phase: DistrictPhase
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;
    const segPeriod = 84;
    const dashLen = 40;
    const offset = scrollY % segPeriod;

    // 3 equal perspective lanes -> dividers at 1/3 and 2/3 across road width
    const topSpan = roadTopRight - roadTopLeft;
    const botSpan = roadBotRight - roadBotLeft;
    const dividers = [
      { topX: roadTopLeft + topSpan / 3, botX: roadBotLeft + botSpan / 3 },
      { topX: roadTopLeft + (topSpan * 2) / 3, botX: roadBotLeft + (botSpan * 2) / 3 },
    ];

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const div of dividers) {
      for (let i = -1; i < 8; i++) {
        const d1 = i * segPeriod + offset;
        const d2 = d1 + dashLen;
        const t1 = Math.max(0, d1 / (7 * segPeriod));
        const t2 = Math.max(0, d2 / (7 * segPeriod));
        if (t2 <= 0 || t1 >= 1.05) continue;

        // Quadratic depth foreshortening matches 2.5D road perspective
        const p1 = t1 * t1;
        const p2 = Math.min(1.05, t2 * t2);
        const y1 = horizonY + p1 * (height - horizonY);
        const y2 = horizonY + p2 * (height - horizonY);
        if (y2 - y1 < 2) continue;

        const x1 = div.topX + (div.botX - div.topX) * p1;
        const x2 = div.topX + (div.botX - div.topX) * p2;

        // Tapered dash half-widths in 2.5D perspective
        const hw1 = 1.4 + 3.6 * p1;
        const hw2 = 1.4 + 3.6 * p2;
        const outlineW = 2.2 + 2.0 * ((p1 + p2) * 0.5);

        ctx.beginPath();
        ctx.moveTo(x1 - hw1, y1);
        ctx.lineTo(x1 + hw1, y1);
        ctx.lineTo(x2 + hw2, y2);
        ctx.lineTo(x2 - hw2, y2);
        ctx.closePath();

        // Crisp high-contrast white fill
        ctx.fillStyle = isNight ? '#F8FAFC' : '#FFFFFF';
        ctx.fill();

        // Subtle lower cel-bevel for crisp 2.5D graphic punch
        ctx.save();
        ctx.clip();
        ctx.fillStyle = isNight ? '#CBD5E1' : '#E2E8F0';
        const bevelY = y1 + (y2 - y1) * 0.72;
        ctx.fillRect(Math.min(x1, x2) - hw2 - 2, bevelY, hw2 * 2 + 12, y2 - bevelY + 2);
        ctx.restore();

        // Thick black outline around each white dash
        ctx.strokeStyle = this.blackOutline;
        ctx.lineWidth = outlineW;
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}

export interface DrivingHUDData {
  drivingTime: number;
  maxDrivingTime: number;
  runTotal: number;
  runDeliveries: number;
  totalOrders: number;
  combo: number;
  comboMultiplier: number;
  collisionPenalty: CollisionPenaltyState;
  fragileDurability: number;
  freshTimer: number;
  freshMaxTimer: number;
  isMuted: boolean;
  animTime: number;
  phase: DistrictPhase;
  weather: WeatherType;
  roadTraction: number;
}

export interface PackingHUDData {
  packingTime: number;
  freeCells: number;
  totalCells: number;
  totalEstimate: number;
  synergyPairs: number;
  colorBonusRate: number;
}

/**
 * Logistics-Ticket Style Canvas HUDManager.
 * Draws countdown timer, current money/score, and combo multiplier tickets directly on Canvas2D.
 */
export class HUDManager {
  private readonly ticketInk = '#231811';
  private readonly paperFill = '#FFFDF5';
  private readonly paperShade = '#F5ECD8';

  /**
   * Draws a thermal-paper logistics ticket ("快递运单") with thick ink outline,
   * top header band, side punch-hole notches, and optional dashed perforation seam.
   */
  public drawLogisticsTicket(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    headerColor: string,
    headerHeight: number,
    perfY?: number
  ): void {
    const r = 7;
    const notchY = perfY ?? y + headerHeight;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Hard offset cel drop shadow
    ctx.fillStyle = 'rgba(35, 24, 17, 0.34)';
    ctx.beginPath();
    ctx.roundRect(x + 2.5, y + 3.5, w, h, r);
    ctx.fill();

    // Ticket body path with left & right semi-circular tear notches
    const buildTicketPath = () => {
      const notchR = 4;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, notchY - notchR);
      ctx.arc(x + w, notchY, notchR, -Math.PI / 2, Math.PI / 2, true);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, notchY + notchR);
      ctx.arc(x, notchY, notchR, Math.PI / 2, -Math.PI / 2, true);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    };

    buildTicketPath();
    ctx.fillStyle = this.paperFill;
    ctx.fill();

    // Clipped header strip, bottom paper bevel & mini barcode lines
    ctx.save();
    buildTicketPath();
    ctx.clip();

    ctx.fillStyle = headerColor;
    ctx.fillRect(x, y, w, headerHeight);

    // Lower thermal paper subtle shade
    ctx.fillStyle = this.paperShade;
    ctx.fillRect(x, y + h - 5, w, 5);

    // Header separator line
    ctx.strokeStyle = this.ticketInk;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y + headerHeight);
    ctx.lineTo(x + w, y + headerHeight);
    ctx.stroke();

    // Dashed perforation tear line across ticket stub
    if (perfY !== undefined) {
      ctx.setLineDash([3.5, 3]);
      ctx.strokeStyle = 'rgba(35, 24, 17, 0.38)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + 5, perfY);
      ctx.lineTo(x + w - 5, perfY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // Crisp outer ink outline
    buildTicketPath();
    ctx.strokeStyle = this.ticketInk;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws decorative thermal-label barcode bars directly on Canvas.
   */
  public drawMiniBarcode(ctx: CanvasRenderingContext2D, x: number, y: number, barH: number, color: string): void {
    const widths = [2, 1, 2.5, 1, 1.5, 2.5, 1, 2];
    ctx.save();
    ctx.fillStyle = color;
    let cx = x;
    for (let i = 0; i < widths.length; i++) {
      ctx.fillRect(cx, y, widths[i], barH);
      cx += widths[i] + (i % 2 === 0 ? 1.5 : 2.2);
    }
    ctx.restore();
  }

  public renderDrivingHUD(ctx: CanvasRenderingContext2D, data: DrivingHUDData): void {
    ctx.save();

    // === 1. LEFT LOGISTICS TICKET: COUNTDOWN TIMER + COMBO MULTIPLIER ===
    const lx = 10;
    const ly = 10;
    const lw = 150;
    const lh = 76;
    const perfY = ly + 49;
    const isUrgent = data.drivingTime < 10;
    const headerCol = data.collisionPenalty.active
      ? '#EF4444'
      : isUrgent && Math.floor(data.animTime * 6) % 2 === 0
      ? '#DC2626'
      : '#FF6B1A';

    this.drawLogisticsTicket(ctx, lx, ly, lw, lh, headerCol, 17, perfY);

    // Ticket header label + barcode
    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('EXPRESS · 派送时效', lx + 7, ly + 8.5);
    this.drawMiniBarcode(ctx, lx + lw - 31, ly + 4, 9, 'rgba(255, 253, 245, 0.9)');

    // Countdown Timer Readout
    const secLeft = Math.ceil(data.drivingTime);
    ctx.fillStyle = isUrgent ? '#DC2626' : this.ticketInk;
    ctx.font = '900 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${secLeft}s`, lx + 8, ly + 32);

    ctx.fillStyle = '#78553A';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('剩余时间', lx + lw - 8, ly + 28);

    // Compact remaining time bar
    const timeRatio = Math.max(0, Math.min(1, data.drivingTime / Math.max(1, data.maxDrivingTime)));
    const barX = lx + 48;
    const barY = ly + 35;
    const barW = lw - 56;
    ctx.fillStyle = '#E7DEC8';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 5, 2.5);
    ctx.fill();
    ctx.fillStyle = isUrgent ? '#EF4444' : '#16A34A';
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(4, barW * timeRatio), 5, 2.5);
    ctx.fill();

    // Lower Ticket Stub: Combo Multiplier or Collision Penalty Alert
    if (data.collisionPenalty.active) {
      ctx.fillStyle = '#DC2626';
      ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`⚠ 碰撞惩罚 ${data.collisionPenalty.timer.toFixed(1)}s · ×1.0`, lx + lw / 2, perfY + 13.5);
    } else if (data.combo > 0) {
      // Highlight active combo stub in fiery amber stamp
      ctx.fillStyle = '#EA580C';
      ctx.font = '900 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`🔥 ${data.combo}连击`, lx + 8, perfY + 13.5);

      // Multiplier pill stamp inside ticket stub
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = this.ticketInk;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(lx + lw - 54, perfY + 4.5, 46, 17, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = this.ticketInk;
      ctx.font = '900 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`×${data.comboMultiplier.toFixed(1)}倍`, lx + lw - 31, perfY + 13.5);
    } else {
      ctx.fillStyle = '#78553A';
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('连击倍率', lx + 8, perfY + 13.5);

      ctx.fillStyle = '#57534E';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`×${data.comboMultiplier.toFixed(1)}`, lx + lw - 8, perfY + 13.5);
    }

    // Compact Weather & Road Traction Logistics Strip directly below Countdown Ticket
    const wy = ly + lh + 5;
    const weatherMod = WEATHER_MODIFIERS[data.weather];
    const tractionPct = Math.round(data.roadTraction * 100);
    const isSlipping = tractionPct < 55;
    const weatherIcon = data.weather === 'rainy' ? '🌧' : data.weather === 'rush_hour' ? '💨' : '☀';
    const weatherStripColor = isSlipping
      ? '#FEE2E2'
      : data.weather === 'rainy'
      ? '#DBEAFE'
      : data.weather === 'rush_hour'
      ? '#EDE9FE'
      : '#FEF3C7';

    this.drawLogisticsTicket(ctx, lx, wy, lw, 23, weatherStripColor, 0);
    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${weatherIcon} ${weatherMod.label}`, lx + 7, wy + 11.5);

    ctx.fillStyle = isSlipping ? '#DC2626' : data.weather === 'rainy' ? '#0369A1' : '#78553A';
    ctx.font = 'bold 9.5px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`抓地 ${tractionPct}%`, lx + lw - 7, wy + 11.5);

    // === 2. RIGHT LOGISTICS TICKET: CURRENT SCORE / MONEY ===
    const rx = 213;
    const ry = 40;
    const rw = 152;
    const rh = 49;
    this.drawLogisticsTicket(ctx, rx, ry, rw, rh, '#FACC15', 16, ry + 16);

    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('WAYBILL · 实时营收', rx + 7, ry + 8);
    this.drawMiniBarcode(ctx, rx + rw - 31, ry + 3.5, 9, this.ticketInk);

    // Score / Money Readout
    ctx.fillStyle = '#B45309';
    ctx.font = '900 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`¥${data.runTotal}`, rx + 8, ry + 33);

    // Deliveries stamp on right side of money ticket
    ctx.fillStyle = '#15803D';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`已送 ${data.runDeliveries}/${Math.max(data.totalOrders, data.runDeliveries)}单`, rx + rw - 8, ry + 33);

    // === 3. SINGLE PAUSE BUTTON ABOVE THE EARNINGS TICKET ===
    spriteManager.drawCelPanel(ctx, 300, 6, 64, 30, 9, '#FFFDF5', '#EADBC0', 2.4);
    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⏸ 暂停', 332, 21);

    // Fragile & Fresh mini cargo sticker tags below Pause button
    if (data.fragileDurability > 0 || data.freshMaxTimer > 0) {
      let sy = 95;
      if (data.fragileDurability > 0) {
        this.drawLogisticsTicket(ctx, 268, sy, 96, 21, '#FFE4E6', 0);
        ctx.fillStyle = '#BE123C';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`🎂 易碎 ${'♥'.repeat(data.fragileDurability)}`, 316, sy + 11);
        sy += 25;
      }
      if (data.freshTimer > 0) {
        this.drawLogisticsTicket(ctx, 268, sy, 96, 21, '#E0F2FE', 0);
        ctx.fillStyle = '#0369A1';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`🧋 保鲜 ${data.freshTimer.toFixed(0)}s`, 316, sy + 11);
      }
    }

    ctx.restore();
  }

  public renderPackingHUD(ctx: CanvasRenderingContext2D, data: PackingHUDData): void {
    ctx.save();
    ctx.textBaseline = 'middle';

    // Top-center compact packing waybill ticket
    const tx = 62;
    const ty = 11;
    const tw = 194;
    const th = 46;
    const isUrgent = data.packingTime < 6;
    this.drawLogisticsTicket(ctx, tx, ty, tw, th, isUrgent ? '#EF4444' : '#FF6B1A', 15, ty + 15);

    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('PACKING ORDER · 装车工单', tx + 8, ty + 7.5);

    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('这单真装不下了', tx + 8, ty + 31);

    ctx.fillStyle = isUrgent ? '#DC2626' : '#B45309';
    ctx.font = '900 13px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${data.packingTime.toFixed(1)}s`, tx + tw - 8, ty + 31);

    // Mid-screen waybill summary strip above waiting tray
    const sx = 24;
    const sy = 434;
    const sw = 327;
    const sh = 24;
    this.drawLogisticsTicket(ctx, sx, sy, sw, sh, '#FDE68A', 0);
    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`余格 ${data.freeCells}/${data.totalCells}`, sx + 12, sy + 12);

    ctx.fillStyle = '#B45309';
    ctx.textAlign = 'center';
    ctx.fillText(
      data.synergyPairs > 0
        ? `顺路连击×${data.synergyPairs} (+${Math.round(data.synergyPairs * data.colorBonusRate * 100)}%)`
        : '同色贴靠可触发顺路加成',
      sx + sw * 0.5,
      sy + 12
    );

    ctx.fillStyle = '#15803D';
    ctx.textAlign = 'right';
    ctx.fillText(`预估 ¥${data.totalEstimate}`, sx + sw - 12, sy + 12);

    ctx.restore();
  }
}

/**
 * Generic zero-GC ObjectPool for pooled 2.5D road obstacles and entities inside GameCore.ts.
 */
export class ObjectPool<T extends { active: boolean }> {
  private pool: T[] = [];
  private createFn: () => T;

  constructor(createFn: () => T, initialSize: number) {
    this.createFn = createFn;
    for (let i = 0; i < initialSize; i++) {
      const obj = this.createFn();
      obj.active = false;
      this.pool.push(obj);
    }
  }

  public acquire(): T {
    let obj = this.pool.find((o) => !o.active);
    if (!obj) {
      obj = this.createFn();
      this.pool.push(obj);
    }
    obj.active = true;
    return obj;
  }

  public release(obj: T): void {
    obj.active = false;
  }

  public forEachActive(cb: (obj: T) => void): void {
    for (let i = 0; i < this.pool.length; i++) {
      if (this.pool[i].active) cb(this.pool[i]);
    }
  }

  public getActiveItems(): T[] {
    const res: T[] = [];
    for (let i = 0; i < this.pool.length; i++) {
      if (this.pool[i].active) res.push(this.pool[i]);
    }
    return res;
  }

  public resetAll(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }
  }
}

export type ObstacleKind = 'pedestrian' | 'dog' | 'speed_bump' | 'puddle';

export interface ObstacleInstance {
  active: boolean;
  type: ObstacleKind;
  lane: LanePosition; // -1 (left), 0 (center), 1 (right)
  y: number; // Horizon (132) -> Camera foreground (720)
  cleared: boolean;
  grazed: boolean;
  scaredOffset: number; // Horizontal escape shift when scattered by horn
  animPhase: number;
  wanderSign: -1 | 1;
}

/**
 * 3-Lane ObstacleManager using ObjectPool.
 * Generates pedestrian, dog, speed_bump, and puddle hazards across 3 lanes,
 * dynamically scales spawn frequency by runner speed, and renders with 2.5D perspective translation.
 */
export class ObstacleManager {
  public readonly horizonY = 132;
  public readonly roadHeight = 667;
  public readonly pool: ObjectPool<ObstacleInstance>;

  private spawnTimer: number = 0.4;
  private currentDynamicInterval: number = 0.85;
  private elapsedTime: number = 0;

  constructor() {
    this.pool = new ObjectPool<ObstacleInstance>(
      () => ({
        active: false,
        type: 'pedestrian',
        lane: 0,
        y: this.horizonY,
        cleared: false,
        grazed: false,
        scaredOffset: 0,
        animPhase: 0,
        wanderSign: 1,
      }),
      28
    );
  }

  public init(_phase: DistrictPhase): void {
    this.pool.resetAll();
    this.spawnTimer = 0.42;
    this.currentDynamicInterval = 0.85;
    this.elapsedTime = 0;

    // Seed initial 3-lane obstacles in perspective view
    this.spawnObstacle(300, 'pedestrian', -1);
    this.spawnObstacle(195, 'dog', 0);
  }

  public getDynamicSpawnInterval(speed: number, phase: DistrictPhase, weather: WeatherType): number {
    const baseSpacingPx = phase === 'phase2' ? 136 : 164;
    const weatherMult = weather === 'rush_hour' ? 0.86 : weather === 'rainy' ? 0.94 : 1.0;
    const safeSpeed = Math.max(85, speed);
    return Math.max(0.32, (baseSpacingPx * weatherMult) / safeSpeed);
  }

  public getPerspectiveTransform(obs: ObstacleInstance, canvasWidth: number = 375) {
    const t = Math.max(0, Math.min(1.18, (obs.y - this.horizonY) / (this.roadHeight - this.horizonY)));
    const scale = 0.34 + 0.78 * t;

    const topLeft = 141;
    const topRight = canvasWidth - 141;
    const botLeft = 40;
    const botRight = canvasWidth - 40;

    const roadLeft = topLeft + (botLeft - topLeft) * t;
    const roadRight = topRight + (botRight - topRight) * t;
    const laneWidth = (roadRight - roadLeft) / 3;
    const laneIdx = obs.lane + 1; // 0, 1, 2
    let x = roadLeft + laneWidth * (laneIdx + 0.5);

    // Subtle intra-lane trotting sway for playful dog + horn scatter escape translation
    if (obs.type === 'dog' && !obs.cleared) {
      x += Math.sin(this.elapsedTime * 5.2 + obs.animPhase) * 9 * scale * obs.wanderSign;
    }
    x += obs.scaredOffset * 52 * scale;

    return { x, y: obs.y, scale, t };
  }

  public getHitbox(obs: ObstacleInstance): BoundingBox {
    const { x, y, scale } = this.getPerspectiveTransform(obs);
    let baseW = 30;
    let baseH = 30;

    switch (obs.type) {
      case 'pedestrian':
        baseW = 30;
        baseH = 38;
        break;
      case 'dog':
        baseW = 32;
        baseH = 26;
        break;
      case 'speed_bump':
        baseW = 76;
        baseH = 16;
        break;
      case 'puddle':
        baseW = 58;
        baseH = 22;
        break;
    }

    const w = baseW * scale;
    const h = baseH * scale;
    return {
      x: x - w * 0.5,
      y: y - h * 0.5,
      width: w,
      height: h,
    };
  }

  private pickFairLane(): LanePosition {
    const blockedNearHorizon = new Set<LanePosition>();
    this.pool.forEachActive((obs) => {
      if (obs.y < this.horizonY + 115) {
        blockedNearHorizon.add(obs.lane);
      }
    });
    const allLanes: LanePosition[] = [-1, 0, 1];
    const available = allLanes.filter((l) => !blockedNearHorizon.has(l));
    const candidates = available.length > 0 ? available : allLanes;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  public spawnObstacle(yStart: number, forceType?: ObstacleKind, forceLane?: LanePosition): ObstacleInstance {
    const obs = this.pool.acquire();
    const lane = forceLane !== undefined ? forceLane : this.pickFairLane();

    let type: ObstacleKind;
    if (forceType) {
      type = forceType;
    } else {
      const r = Math.random();
      if (r < 0.28) type = 'pedestrian';
      else if (r < 0.54) type = 'dog';
      else if (r < 0.77) type = 'speed_bump';
      else type = 'puddle';
    }

    obs.type = type;
    obs.lane = lane;
    obs.y = yStart;
    obs.cleared = false;
    obs.grazed = false;
    obs.scaredOffset = 0;
    obs.animPhase = Math.random() * Math.PI * 2;
    obs.wanderSign = Math.random() < 0.5 ? -1 : 1;
    return obs;
  }

  public scatterByHorn(playerY: number = 482): { scatteredCount: number; effects: { x: number; y: number; isDog: boolean }[] } {
    const effects: { x: number; y: number; isDog: boolean }[] = [];
    this.pool.forEachActive((obs) => {
      if (
        !obs.cleared &&
        (obs.type === 'pedestrian' || obs.type === 'dog') &&
        obs.y > this.horizonY + 18 &&
        obs.y < playerY + 12
      ) {
        obs.cleared = true;
        obs.scaredOffset = obs.lane === -1 ? -1 : obs.lane === 1 ? 1 : Math.random() < 0.5 ? -1 : 1;
        const pos = this.getPerspectiveTransform(obs);
        effects.push({ x: pos.x, y: pos.y, isDog: obs.type === 'dog' });
      }
    });
    return { scatteredCount: effects.length, effects };
  }

  public update(dt: number, speed: number, phase: DistrictPhase, weather: WeatherType): void {
    this.elapsedTime += dt;

    // Dynamically recompute spawn frequency from current runner speed
    this.currentDynamicInterval = this.getDynamicSpawnInterval(speed, phase, weather);
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      const jitter = 0.85 + Math.random() * 0.34;
      this.spawnTimer = this.currentDynamicInterval * jitter;
      this.spawnObstacle(this.horizonY + 8);
    }

    // Move pooled obstacles along 2.5D perspective depth
    this.pool.forEachActive((obs) => {
      const depthT = Math.max(0, (obs.y - this.horizonY) / (this.roadHeight - this.horizonY));
      const depthFactor = 0.48 + 1.15 * depthT;
      const moveSpeed = obs.type === 'dog' ? speed * 0.94 : speed;
      obs.y += moveSpeed * depthFactor * dt;

      if (obs.scaredOffset !== 0) {
        obs.scaredOffset += Math.sign(obs.scaredOffset) * dt * 2.8;
      }

      if (obs.y > 725) {
        this.pool.release(obs);
      }
    });
  }

  public renderLayer(ctx: CanvasRenderingContext2D, minY: number, maxY: number): void {
    const list = this.pool
      .getActiveItems()
      .filter((o) => o.y > minY && o.y <= maxY)
      .sort((a, b) => a.y - b.y);

    for (const obs of list) {
      this.renderObstacle25D(ctx, obs);
    }
  }

  private renderObstacle25D(ctx: CanvasRenderingContext2D, obs: ObstacleInstance): void {
    const { x, y, scale } = this.getPerspectiveTransform(obs);
    const outline = '#111111';

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    switch (obs.type) {
      case 'pedestrian': {
        const walkBob = obs.cleared ? 0 : Math.abs(Math.sin(this.elapsedTime * 7 + obs.animPhase)) * -3;
        ResourceManager.drawNeighborCharacter(ctx, 0, -6 + walkBob, 'grandpa', 1.05, false, this.elapsedTime);
        if (!obs.cleared) {
          spriteManager.drawCelPanel(ctx, -22, -56, 44, 18, 9, '#FFFFFF', '#F3E8D6', 2.2);
          ctx.fillStyle = '#DC2626';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('鸣笛让路', 0, -44);
        }
        break;
      }

      case 'dog': {
        const trotBob = obs.cleared ? -4 : Math.abs(Math.sin(this.elapsedTime * 11 + obs.animPhase)) * -4.5;
        const tailWag = Math.sin(this.elapsedTime * 18 + obs.animPhase) * 0.45;

        // Ground shadow
        ctx.fillStyle = 'rgba(24, 16, 10, 0.32)';
        ctx.beginPath();
        ctx.ellipse(0, 12, 19, 6.5, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.translate(0, trotBob);

        // Wagging tail
        ctx.save();
        ctx.translate(-14, -4);
        ctx.rotate(-0.6 + tailWag);
        ctx.fillStyle = '#F59E0B';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(-3, -12, 6, 13, 3);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // Trotting paws
        const legSwing = Math.sin(this.elapsedTime * 12 + obs.animPhase) * 3;
        ctx.fillStyle = '#D97706';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.roundRect(-12 + legSwing, 4, 6, 9, 2.5);
        ctx.roundRect(6 - legSwing, 4, 6, 9, 2.5);
        ctx.fill();
        ctx.stroke();

        // Plump golden puppy body
        ctx.fillStyle = '#FBBF24';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, -1, 15, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Cream chest belly patch
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.ellipse(5, 1, 7, 6.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Red collar & bright gold bell
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(4, -9);
        ctx.lineTo(10, -2);
        ctx.stroke();
        ctx.fillStyle = '#FFE833';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(9, -1, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Puppy head + floppy dark ears + cute snout
        ctx.save();
        ctx.translate(9, -12);
        ctx.fillStyle = '#FBBF24';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Floppy ears
        ctx.fillStyle = '#B45309';
        ctx.beginPath();
        ctx.ellipse(-9, 1, 4, 7.5, 0.3, 0, Math.PI * 2);
        ctx.ellipse(8.5, 1, 4, 7.5, -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Eyes & black nose
        ctx.fillStyle = outline;
        ctx.beginPath();
        ctx.arc(-3.5, -2, 1.8, 0, Math.PI * 2);
        ctx.arc(3.5, -2, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(0, 2.5, 2.6, 1.9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.restore();

        if (!obs.cleared) {
          spriteManager.drawCelPanel(ctx, -18, -46, 36, 16, 8, '#FFFDF5', '#FDE68A', 2.0);
          ctx.fillStyle = '#D97706';
          ctx.font = 'bold 9.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('小狗汪!', 0, -35);
        }
        break;
      }

      case 'speed_bump': {
        // Yellow-black hazard speed bump with thick black outline
        ctx.fillStyle = 'rgba(17, 17, 17, 0.28)';
        ctx.beginPath();
        ctx.roundRect(-42, -5, 84, 17, 6);
        ctx.fill();

        ctx.fillStyle = '#FFE833';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.roundRect(-42, -8, 84, 16, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#1E293B';
        for (let sx = -32; sx <= 24; sx += 18) {
          ctx.beginPath();
          ctx.moveTo(sx, -8);
          ctx.lineTo(sx + 8, -8);
          ctx.lineTo(sx + 2, 8);
          ctx.lineTo(sx - 6, 8);
          ctx.closePath();
          ctx.fill();
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 3.2;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeText('减速带', 0, -14);
        ctx.fillText('减速带', 0, -14);
        break;
      }

      case 'puddle': {
        // Glossy cel-shaded sky-blue puddle with animated ripple rings
        ctx.fillStyle = '#38BDF8';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.ellipse(0, 0, 34, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const ripple = ((this.elapsedTime * 1.4 + obs.animPhase) % 1);
        ctx.strokeStyle = `rgba(224, 242, 254, ${0.85 * (1 - ripple)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, 8 + ripple * 22, 3.5 + ripple * 8, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#E0F2FE';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(-9, -3, 11, 4, 0, 0, Math.PI);
        ctx.stroke();
        break;
      }
    }

    ctx.restore();
  }
}

interface WeatherRainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
  depth: number;
}

interface WeatherSplash {
  active: boolean;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  maxRadius: number;
}

interface WeatherWindLine {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
  width: number;
}

interface WeatherMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  phase: number;
}

/**
 * Atmospheric WeatherEffectLayer for Night Market / CBD & Old Street runs.
 * Renders rain overlays, perspective wet-asphalt neon reflections, raindrop splashes,
 * and aerodynamic wind lines while computing road traction & crosswind gusts.
 */
export class WeatherEffectLayer {
  private readonly rainDrops: WeatherRainDrop[] = [];
  private readonly splashes: WeatherSplash[] = [];
  private readonly windLines: WeatherWindLine[] = [];
  private readonly motes: WeatherMote[] = [];
  private elapsedTime: number = 0;
  private splashTimer: number = 0;
  private windGust: number = 0;

  constructor() {
    for (let i = 0; i < 48; i++) {
      this.rainDrops.push({
        x: (i * 43) % 410,
        y: (i * 89) % 690,
        len: 12 + (i % 4) * 5,
        speed: 460 + (i % 5) * 65,
        depth: i % 2 === 0 ? 1.0 : 0.65,
      });
    }
    for (let i = 0; i < 16; i++) {
      this.splashes.push({
        active: false,
        x: 0,
        y: 0,
        life: 0,
        maxLife: 0.35,
        maxRadius: 10,
      });
    }
    for (let i = 0; i < 22; i++) {
      this.windLines.push({
        x: (i * 57) % 390,
        y: 90 + ((i * 71) % 560),
        len: 26 + (i % 4) * 16,
        speed: 240 + (i % 5) * 55,
        alpha: 0.22 + (i % 3) * 0.1,
        width: 1.2 + (i % 2) * 0.7,
      });
    }
    for (let i = 0; i < 18; i++) {
      this.motes.push({
        x: (i * 61) % 375,
        y: 60 + ((i * 83) % 580),
        vx: -18 - (i % 4) * 10,
        vy: 18 + (i % 3) * 12,
        size: 1.8 + (i % 3) * 0.9,
        color: '#FDE047',
        phase: i * 0.7,
      });
    }
  }

  public init(phase: DistrictPhase, weather: WeatherType): void {
    this.elapsedTime = 0;
    this.splashTimer = 0;
    this.windGust = 0;

    for (const s of this.splashes) {
      s.active = false;
    }

    const nightColors = ['#FDE047', '#FB923C', '#38BDF8', '#E879F9'];
    const dayColors = ['#FFF8DC', '#FDE68A', '#FDBA74'];
    const palette = phase === 'phase2' ? nightColors : dayColors;
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.x = (i * 61) % 375;
      m.y = 60 + ((i * 83) % 580);
      m.color = palette[i % palette.length];
      m.vx = weather === 'rush_hour' ? -38 - (i % 4) * 14 : -14 - (i % 3) * 8;
      m.vy = weather === 'rainy' ? 40 + (i % 3) * 15 : 16 + (i % 3) * 10;
    }
  }

  public getWindForce(phase: DistrictPhase, weather: WeatherType): number {
    const canyonMult = phase === 'phase2' ? 1.28 : 1.0;
    if (weather === 'rush_hour') {
      return this.windGust * 30 * canyonMult;
    }
    if (weather === 'rainy') {
      return this.windGust * 22 * canyonMult;
    }
    return this.windGust * 4;
  }

  public getRoadTraction(phase: DistrictPhase, weather: WeatherType, wetSlipTimer: number): number {
    let traction = WEATHER_MODIFIERS[weather].traction;
    if (phase === 'phase2' && weather === 'rainy') {
      // Slick neon-reflective CBD/night-market asphalt reduces baseline grip slightly more
      traction -= 0.04;
    }
    if (wetSlipTimer > 0) {
      traction -= 0.22 * Math.min(1, wetSlipTimer);
    }
    return Math.max(0.38, Math.min(1.0, traction));
  }

  public update(dt: number, speed: number, phase: DistrictPhase, weather: WeatherType): void {
    this.elapsedTime += dt;
    const speedRatio = Math.max(0.6, speed / 185);
    const windBias = weather === 'rush_hour' ? 1.15 : weather === 'rainy' ? 0.85 : 0.25;
    this.windGust =
      (Math.sin(this.elapsedTime * 1.45) * 0.65 + Math.cos(this.elapsedTime * 2.8) * 0.35) * windBias;

    const lateralWind = this.getWindForce(phase, weather);

    if (weather === 'rainy') {
      for (const d of this.rainDrops) {
        d.x += (lateralWind * 2.2 - 36 * d.depth) * dt;
        d.y += (d.speed * d.depth + speed * 0.65) * dt;
        if (d.y > 685) {
          d.y = -20 - (d.x % 25);
          d.x = Math.random() * 415;
        }
        if (d.x < -30) d.x += 430;
        else if (d.x > 405) d.x -= 430;
      }

      this.splashTimer -= dt;
      if (this.splashTimer <= 0) {
        this.splashTimer = 0.032;
        const slot = this.splashes.find((s) => !s.active);
        if (slot) {
          const sy = 152 + Math.random() * 490;
          const t = (sy - 132) / (667 - 132);
          const halfW = 46 + (148 - 46) * t;
          slot.active = true;
          slot.x = 187.5 + (Math.random() * 2 - 1) * (halfW - 8);
          slot.y = sy;
          slot.maxLife = 0.28 + Math.random() * 0.14;
          slot.life = slot.maxLife;
          slot.maxRadius = 4 + 7 * t;
        }
      }

      for (const s of this.splashes) {
        if (!s.active) continue;
        s.y += speed * 0.92 * dt;
        s.life -= dt;
        if (s.life <= 0 || s.y > 675) {
          s.active = false;
        }
      }
    }

    // Wind lines respond to forward velocity & crosswinds
    for (const w of this.windLines) {
      w.x += lateralWind * 2.6 * dt;
      w.y += w.speed * speedRatio * (weather === 'rush_hour' ? 1.25 : 0.95) * dt;
      if (w.y > 690) {
        w.y = 115 + Math.random() * 40;
        w.x = Math.random() * 375;
      }
      if (w.x < -40) w.x += 420;
      else if (w.x > 415) w.x -= 420;
    }

    // Night Market / CBD floating embers & sunlit motes
    for (const m of this.motes) {
      m.x += (m.vx + lateralWind * 1.1 + Math.sin(this.elapsedTime * 2.4 + m.phase) * 14) * dt;
      m.y += m.vy * speedRatio * dt;
      if (m.y > 680) {
        m.y = 45 + Math.random() * 60;
        m.x = Math.random() * 375;
      }
      if (m.x < -20) m.x += 400;
      else if (m.x > 395) m.x -= 400;
    }
  }

  /**
   * Draws road-plane atmosphere directly onto the perspective asphalt:
   * wet specular sheen, Night Market / CBD neon reflections, and raindrop splashes.
   */
  public renderRoadSurfaceEffects(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    bounds: RoadPerspectiveBounds,
    scrollY: number,
    phase: DistrictPhase,
    weather: WeatherType
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(roadTopLeft, horizonY);
    ctx.lineTo(roadTopRight, horizonY);
    ctx.lineTo(roadBotRight, height);
    ctx.lineTo(roadBotLeft, height);
    ctx.closePath();
    ctx.clip();

    if (isNight) {
      // Warm-neon Night Market / CBD horizon mist bounce on the road
      const neonBounce = ctx.createLinearGradient(0, horizonY, 0, horizonY + 185);
      neonBounce.addColorStop(0, weather === 'rainy' ? 'rgba(56, 189, 248, 0.24)' : 'rgba(251, 146, 60, 0.16)');
      neonBounce.addColorStop(0.55, weather === 'rainy' ? 'rgba(168, 85, 247, 0.12)' : 'rgba(244, 114, 182, 0.05)');
      neonBounce.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = neonBounce;
      ctx.fillRect(0, horizonY, width, 190);
    }

    if (weather === 'rainy') {
      // Wet asphalt specular sheen
      const wetGrad = ctx.createLinearGradient(0, horizonY, 0, height);
      wetGrad.addColorStop(0, isNight ? 'rgba(30, 58, 138, 0.22)' : 'rgba(148, 163, 184, 0.16)');
      wetGrad.addColorStop(1, isNight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(100, 116, 139, 0.08)');
      ctx.fillStyle = wetGrad;
      ctx.fillRect(0, horizonY, width, height - horizonY);

      // Scrolling wet specular streaks (neon cyan/magenta/amber in Night Market/CBD, cool sky sheen in Phase 1)
      const streakColors = isNight
        ? ['rgba(56, 189, 248, 0.24)', 'rgba(251, 146, 60, 0.22)', 'rgba(232, 121, 249, 0.20)']
        : ['rgba(224, 242, 254, 0.24)', 'rgba(186, 230, 253, 0.18)'];
      const loopLen = height - horizonY + 60;
      for (let i = 0; i < 12; i++) {
        const rawY = ((i * 56 + scrollY * 0.95) % loopLen) + horizonY - 20;
        const t = Math.max(0, Math.min(1, (rawY - horizonY) / (height - horizonY)));
        const halfW = 46 + (148 - 46) * t;
        const laneBias = ((i % 5) - 2) * 0.36;
        const sx = width * 0.5 + laneBias * halfW;
        const sw = (3 + (i % 3) * 2) * (0.4 + 0.8 * t);
        const sh = (16 + (i % 3) * 10) * (0.4 + 0.8 * t);
        ctx.fillStyle = streakColors[i % streakColors.length];
        ctx.beginPath();
        ctx.roundRect(sx - sw * 0.5, rawY, sw, sh, sw * 0.5);
        ctx.fill();
      }

      // Perspective elliptical raindrop splashes on wet road
      ctx.lineWidth = 1.4;
      for (const s of this.splashes) {
        if (!s.active) continue;
        const progress = 1 - s.life / s.maxLife;
        const r = Math.max(1.5, s.maxRadius * progress);
        ctx.strokeStyle = isNight
          ? `rgba(186, 230, 253, ${0.65 * (1 - progress)})`
          : `rgba(241, 245, 249, ${0.6 * (1 - progress)})`;
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, r, r * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  /**
   * Renders atmospheric screen-space weather overlays:
   * multi-depth diagonal rain streaks, Night Market / CBD canyon haze, and speed wind lines.
   */
  public renderAtmosphereOverlay(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    horizonY: number,
    phase: DistrictPhase,
    weather: WeatherType,
    speed: number,
    isAccelerating: boolean,
    traction: number
  ): void {
    const isNight = phase === 'phase2';
    const lateralWind = this.getWindForce(phase, weather);
    ctx.save();

    if (isNight) {
      // Subtle Night Market / CBD warm-indigo upper canyon atmosphere haze
      const haze = ctx.createLinearGradient(0, horizonY - 24, 0, horizonY + 110);
      haze.addColorStop(0, weather === 'rainy' ? 'rgba(30, 41, 82, 0.24)' : 'rgba(88, 28, 135, 0.14)');
      haze.addColorStop(0.5, weather === 'rainy' ? 'rgba(56, 189, 248, 0.08)' : 'rgba(251, 146, 60, 0.10)');
      haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, horizonY - 24, width, 134);
    }

    if (weather === 'rainy') {
      // Cool rain atmospheric tint
      ctx.fillStyle = isNight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.09)';
      ctx.fillRect(0, 0, width, height);

      const tiltX = lateralWind * 0.24 - 6;
      ctx.lineCap = 'round';
      for (const d of this.rainDrops) {
        const alpha = d.depth > 0.8 ? 0.52 : 0.28;
        ctx.strokeStyle = isNight
          ? `rgba(186, 230, 253, ${alpha})`
          : `rgba(224, 242, 254, ${alpha + 0.08})`;
        ctx.lineWidth = d.depth > 0.8 ? 1.7 : 1.05;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + tiltX * d.depth, d.y + d.len);
        ctx.stroke();
      }
    }

    // Wind lines: sweeping airflow streaks during rush_hour crosswinds, rain gusts, or high-speed boost
    const showWindLines = weather === 'rush_hour' || weather === 'rainy' || isAccelerating || speed > 210;
    if (showWindLines) {
      const intensity =
        weather === 'rush_hour'
          ? 1.0
          : weather === 'rainy'
          ? 0.65
          : isAccelerating
          ? 0.85
          : Math.min(0.6, (speed - 210) / 110);
      const leanX = lateralWind * 0.32;
      ctx.lineCap = 'round';
      for (let i = 0; i < this.windLines.length; i++) {
        const w = this.windLines[i];
        // During calm sunny boost, keep wind lines mostly on outer road flanks so center stays crystal clear
        if (weather === 'sunny' && Math.abs(w.x - width * 0.5) < 62) continue;
        const a = w.alpha * intensity;
        ctx.strokeStyle =
          weather === 'rush_hour' && isNight
            ? `rgba(253, 224, 71, ${a * 0.85})`
            : `rgba(255, 253, 245, ${a})`;
        ctx.lineWidth = w.width;
        ctx.beginPath();
        ctx.moveTo(w.x, w.y);
        ctx.lineTo(w.x + leanX, w.y + w.len * (0.75 + 0.45 * intensity));
        ctx.stroke();
      }
    }

    // Floating atmospheric motes (Night Market lantern embers / CBD bokeh / sunlit dust)
    if (isNight || weather === 'rush_hour') {
      for (const m of this.motes) {
        const flicker = 0.4 + 0.4 * Math.sin(this.elapsedTime * 3.5 + m.phase);
        ctx.globalAlpha = flicker * (weather === 'rainy' ? 0.45 : 0.75);
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Subtle icy-cyan edge sheen when road traction drops sharply (e.g. puddle hydroplane in rain)
    if (traction < 0.55) {
      const slipAlpha = Math.min(0.28, (0.55 - traction) * 1.4);
      const edgeGrad = ctx.createRadialGradient(width * 0.5, height * 0.65, 110, width * 0.5, height * 0.65, 280);
      edgeGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
      edgeGrad.addColorStop(1, `rgba(56, 189, 248, ${slipAlpha})`);
      ctx.fillStyle = edgeGrad;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.restore();
  }
}

export interface StateUpdateHandlers {
  LOBBY?: (dt: number) => void;
  GARAGE?: (dt: number) => void;
  PICKUP?: (dt: number) => void;
  PACKING?: (dt: number) => void;
  DRIVING?: (dt: number) => void;
  GAMEOVER?: (dt: number) => void;
}

/**
 * Finite-State Machine (StateManager) for GameCore.
 * Defines the core lifecycle states ('LOBBY', 'GARAGE', 'PICKUP', 'PACKING', 'DRIVING', 'GAMEOVER')
 * and dispatches per-frame update logic cleanly.
 */
export class StateManager {
  public static readonly CORE_STATES: readonly CoreGameState[] = [
    'LOBBY',
    'GARAGE',
    'PICKUP',
    'PACKING',
    'DRIVING',
    'GAMEOVER',
  ];

  public currentState: GameState;
  public previousState: GameState | null = null;
  public stateElapsed: number = 0;

  private handlers: StateUpdateHandlers = {};

  constructor(initialState: GameState = 'LOBBY') {
    this.currentState = initialState;
  }

  public registerHandlers(handlers: StateUpdateHandlers): void {
    this.handlers = handlers;
  }

  public getCoreState(): CoreGameState {
    switch (this.currentState) {
      case 'GARAGE':
        return 'GARAGE';
      case 'PICKUP':
        return 'PICKUP';
      case 'PACKING':
        return 'PACKING';
      case 'DRIVING':
      case 'PAUSED':
        return 'DRIVING';
      case 'GAMEOVER':
        return 'GAMEOVER';
      case 'LOBBY':
      case 'CODEX':
      case 'LEADERBOARD':
      default:
        return 'LOBBY';
    }
  }

  public isState(state: GameState): boolean {
    return this.currentState === state;
  }

  public transitionTo(nextState: GameState): void {
    if (this.currentState === nextState) return;
    this.previousState = this.currentState;
    this.currentState = nextState;
    this.stateElapsed = 0;
  }

  public dispatchUpdate(dt: number): void {
    this.stateElapsed += dt;
    const coreState = this.getCoreState();
    switch (coreState) {
      case 'LOBBY':
        this.handlers.LOBBY?.(dt);
        break;
      case 'GARAGE':
        this.handlers.GARAGE?.(dt);
        break;
      case 'PICKUP':
        this.handlers.PICKUP?.(dt);
        break;
      case 'PACKING':
        this.handlers.PACKING?.(dt);
        break;
      case 'DRIVING':
        this.handlers.DRIVING?.(dt);
        break;
      case 'GAMEOVER':
        this.handlers.GAMEOVER?.(dt);
        break;
    }
  }
}

export class GameCore {
  public stateManager: StateManager = new StateManager('LOBBY');
  public phase: DistrictPhase = 'phase1';
  public weather: WeatherType = 'sunny';

  public get state(): GameState {
    return this.stateManager.currentState;
  }

  public set state(next: GameState) {
    this.stateManager.transitionTo(next);
  }

  // Persistent Player Progression
  public coins: number = 280;
  public totalDeliveries: number = 0;
  public bestReward: number = 0;
  public currentBoxId: string = 'b0';
  public currentVehicleId: string = 'v0';
  public currentAccessoryId: string = 'a0';
  public unlockedBoxes: string[] = ['b0'];
  public unlockedVehicles: string[] = ['v0'];
  public unlockedAccessories: string[] = ['a0'];
  public neighbors: NeighborProfile[] = INITIAL_NEIGHBORS.map((n) => ({ ...n }));

  // Subsystems
  public packing: PackingSystem = new PackingSystem();
  public pickup: PickupSystem = new PickupSystem();
  public driving: DrivingSystem = new DrivingSystem();
  public obstacleManager: ObstacleManager = new ObstacleManager();
  public hudManager: HUDManager = new HUDManager();
  // 2D Cargo Grid System [row][col]: stores placed parcel ID or null when empty
  public cargoGrid: (string | null)[][] = [];

  // Player 3-Lane Position State (-1: left, 0: center, 1: right) & Non-linear Ease-out Tween
  public playerPos: PlayerLaneState = {
    x: 0,
    fromX: 0,
    interpolatedX: 0,
    transitionProgress: 1,
    transitionDuration: 0.22,
    velocityX: 0,
  };

  // Inertial Spring Physics for Rear Cargo Box Stack
  public cargoSpring: CargoSpringState = {
    offset: 0,
    velocity: 0,
    stiffness: 152,
    damping: 8.2,
  };

  // Collision Penalty State (triggered on obstacle bounding-box overlap)
  public collisionPenalty: CollisionPenaltyState = {
    active: false,
    timer: 0,
    duration: 1.15,
    hazardType: null,
    speedMultiplier: 1.0,
  };

  // Active Run State
  private animTime: number = 0;
  private packingTime: number = 25.0;
  private drivingTime: number = 45.0;
  private maxDrivingTime: number = 45.0;
  private hornCooldown: number = 0;
  private maxHornCooldown: number = 1.2;
  private combo: number = 0;
  private maxCombo: number = 0;
  private fragileIntact: boolean = true;
  private fragileDurability: number = 0;
  private freshTimer: number = 0;
  private freshMaxTimer: number = 0;

  // Run Earnings Breakdown
  private packingStats: PackingStats = {
    usedCells: 0,
    totalCells: 6,
    fillRatio: 0,
    isFull: false,
    synergyPairs: 0,
    baseFreight: 0,
    baseTip: 0,
    synergyBonus: 0,
    fullLoadBonus: 0,
    totalEstimate: 0,
    hasLongParcel: false,
  };
  private runFreightEarned: number = 0;
  private runTipEarned: number = 0;
  private runComboBonus: number = 0;
  private runDeliveries: number = 0;
  private runTotalOrders: number = 0;
  private runExpired: number = 0;
  private runRating: 1 | 2 | 3 = 3;
  private runRatingBonus: number = 0;
  private newlyUnlockedNames: string[] = [];
  private adBonusClaimed: boolean = false;

  // Bullet-time pickup modal during driving
  private pendingPickup: { active: boolean; timer: number; reward: number } = {
    active: false,
    timer: 0,
    reward: 75,
  };

  // Cargo-tower prototype: strap, stability meter, slipping parcel & lost-cargo bookkeeping
  private strapBound: boolean = false;
  private strapUsed: boolean = false;
  private towerRisk: number = 0;
  private towerSway: number = 0;
  private towerOverPrev: boolean = false;
  private towerBurstCooldown: number = 0;
  private towerDrop: {
    parcel: ParcelInstance;
    orderId?: string;
    timer: number;
    caught: boolean;
    side: -1 | 1;
  } | null = null;
  private towerLostCount: number = 0;
  private towerLostPenalty: number = 0;
  private towerMaxLayers: number = 0;

  // 2-second doorstep performance after a delivery (who / where / reaction)
  private doorstep: {
    timer: number;
    name: string;
    door: string;
    line: string;
    payout: number;
    customerId: NeighborProfile['id'];
  } | null = null;

  // UI Substates
  private garageTab: GarageTab = 'box';
  private codexSelectedIdx: number = -1;
  private codexPage: number = 0; // 0 = 老街坊 (1-4), 1 = 新潮客 (5-8)
  private lobbyNotice: { text: string; timer: number } = { text: '', timer: 0 };

  // Active delivery orders mapped to packed cargo
  public activeDeliveryOrders: DeliveryOrder[] = [];
  public remainingParcels: ParcelInstance[] = [];

  // Pointer Drag & Swipe Tracking
  private pointerDown: boolean = false;
  private pointerStart: PointerEventData = { x: 0, y: 0, isTouch: false };
  private pointerCurrent: PointerEventData = { x: 0, y: 0, isTouch: false };
  private dragTrayIdx: number | null = null;
  private dragPlacedIdx: number | null = null;
  private isDraggingParcel: boolean = false;
  private swipeHandled: boolean = false;
  private holdAccelPointer: boolean = false;
  private holdBrakePointer: boolean = false;
  private heldKeys: Set<string> = new Set();

  // Stylized 2.5D RoadRenderer & Atmospheric WeatherEffectLayer Modules
  public roadRenderer: RoadRenderer = new RoadRenderer();
  public weatherLayer: WeatherEffectLayer = new WeatherEffectLayer();
  public particleSystem: GameParticleSystem = new GameParticleSystem(90);
  public roadTraction: number = 1.0;
  private wetSlipTimer: number = 0;
  private brakeParticleTimer: number = 0;

  constructor() {
    this.loadSave();
    this.stateManager.registerHandlers({
      LOBBY: (dt) => this.updateLobbyState(dt),
      GARAGE: (dt) => this.updateGarageState(dt),
      PICKUP: (dt) => this.updatePickupState(dt),
      PACKING: (dt) => this.updatePackingState(dt),
      DRIVING: (dt) => this.updateDrivingState(dt),
      GAMEOVER: (dt) => this.updateGameOverState(dt),
    });
  }

  private loadSave(): void {
    this.coins = platform.loadData('coins', 280);
    this.totalDeliveries = platform.loadData('totalDeliveries', 0);
    this.bestReward = platform.loadData('bestReward', 0);
    this.currentBoxId = platform.loadData('boxId', 'b0');
    this.currentVehicleId = platform.loadData('vehicleId', 'v0');
    this.currentAccessoryId = platform.loadData('accessoryId', 'a0');
    this.unlockedBoxes = platform.loadData('unlockedBoxes', ['b0']);
    this.unlockedVehicles = platform.loadData('unlockedVehicles', ['v0']);
    this.unlockedAccessories = platform.loadData('unlockedAccessories', ['a0']);
    const savedNeighbors = platform.loadData<NeighborProfile[] | null>('neighbors', null);
    if (savedNeighbors && Array.isArray(savedNeighbors)) {
      this.neighbors = INITIAL_NEIGHBORS.map((def) => {
        const found = savedNeighbors.find((sn) => sn && sn.id === def.id);
        return found ? { ...def, deliveries: typeof found.deliveries === 'number' ? found.deliveries : 0 } : { ...def };
      });
    }
  }

  private saveProgress(): void {
    platform.saveData('coins', this.coins);
    platform.saveData('totalDeliveries', this.totalDeliveries);
    platform.saveData('bestReward', this.bestReward);
    platform.saveData('boxId', this.currentBoxId);
    platform.saveData('vehicleId', this.currentVehicleId);
    platform.saveData('accessoryId', this.currentAccessoryId);
    platform.saveData('unlockedBoxes', this.unlockedBoxes);
    platform.saveData('unlockedVehicles', this.unlockedVehicles);
    platform.saveData('unlockedAccessories', this.unlockedAccessories);
    platform.saveData('neighbors', this.neighbors);
  }

  private getCurrentBox() {
    return BOX_UPGRADES.find((b) => b.id === this.currentBoxId) || BOX_UPGRADES[0];
  }

  private getCurrentVehicle() {
    return VEHICLE_UPGRADES.find((v) => v.id === this.currentVehicleId) || VEHICLE_UPGRADES[0];
  }

  private getCurrentAccessory() {
    return ACCESSORY_UPGRADES.find((a) => a.id === this.currentAccessoryId) || ACCESSORY_UPGRADES[0];
  }

  private showNotice(text: string): void {
    this.lobbyNotice = { text, timer: 2.0 };
  }

  private updatePickupState(_dt: number): void {
    // Pickup shelf idle tick (selection is tap-driven)
  }

  /** Opens the courier station shelf: the player chooses which parcels to load. */
  public startPicking(): void {
    const acc = this.getCurrentAccessory();
    this.pickup.init(acc.freshBonusSec, acc.fragileExtraDurability);
    this.packingTime = 25.0;
    this.strapBound = false;
    this.strapUsed = false;
    this.state = 'PICKUP';
    platform.playSound('tap');
  }

  /** Commits the picked parcels into the cargo box and opens the packing grid. */
  public startPacking(): void {
    const box = this.getCurrentBox();
    const chosen = this.pickup.getSelected();
    if (chosen.length === 0) {
      this.showNotice('还没拿件呢，先挑几件包裹');
      return;
    }
    this.packing.loadParcels(chosen, box.cols, box.rows);
    this.initCargoGrid(box.cols, box.rows);
    this.syncCargoGrid();
    this.packingTime = 25.0;
    this.dragTrayIdx = null;
    this.dragPlacedIdx = null;
    this.isDraggingParcel = false;
    this.state = 'PACKING';
    platform.playSound('tap');
  }

  /** One bungee strap per run. Binding costs packing seconds but keeps tall towers upright. */
  private toggleStrap(): void {
    if (this.strapUsed) {
      this.showNotice('这一趟只有一条绑带，已经用掉了');
      platform.playSound('tap');
      return;
    }
    if (this.packingTime < STRAP_TIME_COST + 2) {
      this.showNotice('时间不够绑带了，直接出发吧');
      return;
    }
    this.strapBound = true;
    this.strapUsed = true;
    this.packingTime = Math.max(1, this.packingTime - STRAP_TIME_COST);
    platform.playSound('seal');
    this.showNotice(`绑带绑紧！-${STRAP_TIME_COST}s，货塔稳多了`);
  }

  /**
   * Initializes the 2D cargo grid matrix for the allocated cargo box dimensions.
   */
  private initCargoGrid(cols: number, rows: number): void {
    this.cargoGrid = Array.from({ length: Math.max(1, rows) }, () =>
      Array.from({ length: Math.max(1, cols) }, () => null)
    );
  }

  /**
   * Rebuilds the 2D cargoGrid occupancy matrix from currently placed parcels.
   */
  public syncCargoGrid(): void {
    const cols = this.packing.cols;
    const rows = this.packing.rows;
    this.initCargoGrid(cols, rows);

    for (const item of this.packing.placed) {
      for (let dy = 0; dy < item.parcel.h; dy++) {
        for (let dx = 0; dx < item.parcel.w; dx++) {
          const cx = item.gx + dx;
          const cy = item.gy + dy;
          if (cy >= 0 && cy < rows && cx >= 0 && cx < cols) {
            this.cargoGrid[cy][cx] = item.parcel.id;
          }
        }
      }
    }
  }

  /**
   * Constraint check: verifies whether a parcel of size (w × h) fits at grid position (gx, gy)
   * inside the allocated 2D cargo grid without exceeding bounds or overlapping other items.
   */
  public checkParcelFit(
    w: number,
    h: number,
    gx: number,
    gy: number,
    ignoreParcelId?: string
  ): PackingFitResult {
    const cols = this.packing.cols;
    const rows = this.packing.rows;

    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
      return { fits: false, reason: 'INVALID_DIMENSIONS', occupiedCells: [] };
    }

    if (gx < 0 || gy < 0 || gx + w > cols || gy + h > rows) {
      return { fits: false, reason: 'OUT_OF_BOUNDS', occupiedCells: [] };
    }

    if (this.cargoGrid.length !== rows || (this.cargoGrid[0]?.length ?? 0) !== cols) {
      this.syncCargoGrid();
    }

    const conflicts: { gx: number; gy: number }[] = [];
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const cx = gx + dx;
        const cy = gy + dy;
        const occupant = this.cargoGrid[cy]?.[cx] ?? null;
        if (occupant !== null && occupant !== ignoreParcelId) {
          conflicts.push({ gx: cx, gy: cy });
        }
      }
    }

    if (conflicts.length > 0) {
      return { fits: false, reason: 'CELL_OCCUPIED', occupiedCells: conflicts };
    }

    return { fits: true, occupiedCells: [] };
  }

  /**
   * Checks whether a parcel can fit anywhere in the current 2D cargo grid
   * (either in its current orientation or rotated 90 degrees).
   */
  public canParcelFitAnywhere(parcel: ParcelInstance): boolean {
    const orientations: [number, number][] =
      parcel.w === parcel.h ? [[parcel.w, parcel.h]] : [[parcel.w, parcel.h], [parcel.h, parcel.w]];
    for (const [ow, oh] of orientations) {
      for (let y = 0; y <= this.packing.rows - oh; y++) {
        for (let x = 0; x <= this.packing.cols - ow; x++) {
          if (this.checkParcelFit(ow, oh, x, y).fits) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Rotates a parcel 90 degrees by swapping width and height.
   */
  public rotateParcel90(parcel: ParcelInstance): void {
    const prevW = parcel.w;
    parcel.w = parcel.h;
    parcel.h = prevW;
    parcel.rotated = !parcel.rotated;
  }

  /**
   * Rotates the currently selected placed or tray parcel 90 degrees,
   * performing boundary & collision constraint checks when already placed on the 2D grid.
   */
  public rotatePackingSelection(): boolean {
    if (this.packing.selectedPlacedIndex !== null) {
      const idx = this.packing.selectedPlacedIndex;
      const item = this.packing.placed[idx];
      if (!item) return false;

      const nw = item.parcel.h;
      const nh = item.parcel.w;
      if (nw === nh) {
        item.parcel.rotated = !item.parcel.rotated;
        return true;
      }

      // Check rotated fit at current cell or shifted inward along box edges
      for (let ox = 0; ox >= -(nw - 1); ox--) {
        for (let oy = 0; oy >= -(nh - 1); oy--) {
          const check = this.checkParcelFit(nw, nh, item.gx + ox, item.gy + oy, item.parcel.id);
          if (check.fits) {
            this.rotateParcel90(item.parcel);
            item.gx += ox;
            item.gy += oy;
            this.syncCargoGrid();
            return true;
          }
        }
      }
      return false;
    }

    if (this.packing.selectedTrayIndex !== null) {
      const trayParcel = this.packing.tray[this.packing.selectedTrayIndex];
      if (!trayParcel) return false;
      this.rotateParcel90(trayParcel);
      return true;
    }

    return false;
  }

  public placeTrayParcelInGrid(trayIdx: number, gx: number, gy: number): PackingFitResult {
    const parcel = this.packing.tray[trayIdx];
    if (!parcel) {
      return { fits: false, reason: 'INVALID_DIMENSIONS', occupiedCells: [] };
    }
    const fit = this.checkParcelFit(parcel.w, parcel.h, gx, gy);
    if (!fit.fits) return fit;

    this.packing.placed.push({ parcel, gx, gy });
    this.packing.tray.splice(trayIdx, 1);
    this.packing.selectedPlacedIndex = this.packing.placed.length - 1;
    this.packing.selectedTrayIndex =
      this.packing.tray.length > 0 ? Math.min(trayIdx, this.packing.tray.length - 1) : null;
    this.syncCargoGrid();
    return fit;
  }

  public movePlacedParcelInGrid(placedIdx: number, gx: number, gy: number): PackingFitResult {
    const item = this.packing.placed[placedIdx];
    if (!item) {
      return { fits: false, reason: 'INVALID_DIMENSIONS', occupiedCells: [] };
    }
    const fit = this.checkParcelFit(item.parcel.w, item.parcel.h, gx, gy, item.parcel.id);
    if (!fit.fits) return fit;

    item.gx = gx;
    item.gy = gy;
    this.packing.selectedPlacedIndex = placedIdx;
    this.syncCargoGrid();
    return fit;
  }

  public removePlacedParcelFromGrid(placedIdx: number): boolean {
    const removed = this.packing.removePlaced(placedIdx);
    if (removed) {
      this.syncCargoGrid();
    }
    return removed;
  }

  public autoPackGrid(): number {
    const count = this.packing.autoPack();
    this.syncCargoGrid();
    return count;
  }

  public startDriving(): void {
    if (this.packing.placed.length === 0) {
      // No auto-packing any more: a run must be built by the player.
      this.showNotice('先装几件包裹再出发');
      return;
    }

    const cfg = PHASE_CONFIGS[this.phase];
    const acc = this.getCurrentAccessory();
    this.packingStats = this.packing.computeStats(cfg.colorBonusRate, cfg.fullLoadMoneyBonus);

    // Random weather in Phase 2, sunny in Phase 1
    if (this.phase === 'phase2') {
      const weathers: WeatherType[] = ['sunny', 'rainy', 'rush_hour'];
      this.weather = weathers[Math.floor(Math.random() * weathers.length)];
    } else {
      this.weather = 'sunny';
    }

    this.drivingTime = cfg.baseTime;
    this.maxDrivingTime = cfg.baseTime;
    this.hornCooldown = 0;
    this.maxHornCooldown = acc.hornCooldown;
    this.combo = 0;
    this.maxCombo = 0;
    this.runFreightEarned = Math.round(this.packingStats.baseFreight * 0.4); // advance base
    this.runTipEarned = 0;
    this.runComboBonus = 0;
    this.runDeliveries = 0;
    this.runTotalOrders = 0;
    this.runExpired = 0;
    this.runRating = 3;
    this.runRatingBonus = 0;
    this.newlyUnlockedNames = [];
    this.adBonusClaimed = false;
    this.pendingPickup.active = false;
    this.holdAccelPointer = false;
    this.holdBrakePointer = false;

    // Cargo-tower prototype run state
    this.towerRisk = 0;
    this.towerSway = 0;
    this.towerOverPrev = false;
    this.towerBurstCooldown = 0;
    this.towerDrop = null;
    this.towerLostCount = 0;
    this.towerLostPenalty = 0;
    this.towerMaxLayers = this.packing.placed.length;
    this.doorstep = null;

    // Fragile & Fresh tracking across packed items
    this.fragileDurability = 0;
    this.fragileIntact = true;
    this.freshTimer = 0;
    this.freshMaxTimer = 0;
    for (const item of this.packing.placed) {
      if (item.parcel.durability) {
        this.fragileDurability = Math.max(this.fragileDurability, item.parcel.durability);
      }
      if (item.parcel.freshTimer) {
        this.freshTimer = Math.max(this.freshTimer, item.parcel.freshTimer);
        this.freshMaxTimer = Math.max(this.freshMaxTimer, item.parcel.freshTimer);
      }
    }

    // Map packed parcels to concrete customer delivery orders & tracking stack
    this.remainingParcels = this.packing.placed.map((item) => ({ ...item.parcel }));
    const usedDestinations = new Set<NeighborProfile['id']>();
    this.activeDeliveryOrders = this.packing.placed.map((item, idx) => {
      // Destination is chosen on the pickup shelf; fall back to taste matching, then any free door.
      let nb = item.parcel.destId
        ? this.neighbors.find((n) => n.id === item.parcel.destId)
        : undefined;
      if (!nb || usedDestinations.has(nb.id)) {
        nb =
          this.neighbors.find((n) => !usedDestinations.has(n.id) && n.favParcel === item.parcel.name) ??
          this.neighbors.find((n) => !usedDestinations.has(n.id)) ??
          this.neighbors[idx % this.neighbors.length];
      }
      usedDestinations.add(nb.id);
      return {
        orderId: `order_${idx}_${Date.now()}`,
        parcelId: item.parcel.id,
        parcelName: item.parcel.name,
        parcelType: item.parcel.type,
        routeColor: item.parcel.colorCategory,
        fee: item.parcel.baseFee,
        tip: item.parcel.tip,
        customerId: nb.id,
        customerName: nb.name,
        destLabel: nb.dest,
        door: nb.tag,
        patience: PARCEL_PATIENCE[item.parcel.type],
        delivered: false,
      };
    });
    this.runTotalOrders = this.activeDeliveryOrders.length;

    // Provide next undelivered parcel to DrivingSystem for target delivery zones!
    this.driving.getNextDeliveryOrder = () => {
      const pending = this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk);
      return pending || null;
    };
    this.driving.getGateOrders = () =>
      this.activeDeliveryOrders
        .filter((o) => !o.delivered && !o.atRisk)
        .slice(0, 2)
        .map((o) => ({
          orderId: o.orderId,
          parcelName: o.parcelName,
          parcelType: o.parcelType,
          routeColor: o.routeColor,
          customerId: o.customerId,
          customerName: o.customerName,
          destLabel: o.destLabel,
          door: o.door,
          reward: o.fee + o.tip,
          patience: o.patience,
        }));

    this.resetPlayerLaneState();
    this.wetSlipTimer = 0;
    this.brakeParticleTimer = 0;
    this.weatherLayer.init(this.phase, this.weather);
    this.roadTraction = this.weatherLayer.getRoadTraction(this.phase, this.weather, 0);
    this.particleSystem.resetAll();
    this.driving.init(this.phase, this.packingStats.isFull);
    this.obstacleManager.init(this.phase);
    this.driving.syncPlayerLane(this.playerPos.x + 1, this.playerPos.interpolatedX + 1, 0);
    this.driving.syncCargoSway(0, 0);
    if (this.packingStats.isFull) {
      platform.playSound('seal');
      this.driving.spawnText('满载极速出发!', 187.5, 372, '#FACC15', 1.15);
    } else {
      platform.playSound('tap');
    }
    this.state = 'DRIVING';
  }

  private resetPlayerLaneState(): void {
    this.playerPos.x = 0;
    this.playerPos.fromX = 0;
    this.playerPos.interpolatedX = 0;
    this.playerPos.transitionProgress = 1;
    this.playerPos.transitionDuration = 0.22;
    this.playerPos.velocityX = 0;

    this.cargoSpring.offset = 0;
    this.cargoSpring.velocity = 0;

    this.collisionPenalty.active = false;
    this.collisionPenalty.timer = 0;
    this.collisionPenalty.hazardType = null;
    this.collisionPenalty.speedMultiplier = 1.0;
  }

  /**
   * Non-linear Ease-Out Cubic curve: fast responsive launch, silky deceleration settle.
   */
  private easeOutCubic(t: number): number {
    const inv = 1 - Math.max(0, Math.min(1, t));
    return 1 - inv * inv * inv;
  }

  /**
   * Switches target player lane across the 3 lanes (x: -1, 0, 1)
   * and triggers Ease-out interpolation + initial inertial impulse on cargo spring.
   */
  public switchPlayerLane(dir: -1 | 1): boolean {
    const nextX = Math.max(-1, Math.min(1, this.playerPos.x + dir)) as LanePosition;
    if (nextX === this.playerPos.x) return false;

    this.playerPos.fromX = this.playerPos.interpolatedX;
    this.playerPos.x = nextX;
    this.playerPos.transitionProgress = 0;
    const dist = Math.abs(nextX - this.playerPos.fromX);
    const tractionGrip = 0.45 + 0.55 * this.roadTraction;
    this.playerPos.transitionDuration = (0.21 * (0.55 + 0.45 * Math.min(1.6, dist))) / tractionGrip;

    // Lower road traction amplifies lateral slide impulse on the rear cargo box stack
    this.cargoSpring.velocity += -dir * (125 + (1 - this.roadTraction) * 75);
    if (this.weather === 'rainy' || this.wetSlipTimer > 0) {
      this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, '#BAE6FD', 5);
    }
    this.driving.setTargetLane(nextX + 1, dir);
    return true;
  }

  /**
   * Advances non-linear Ease-out lane interpolation and updates coupled cargo spring oscillation,
   * factoring in weather road traction & crosswind gusts.
   */
  private updatePlayerLaneInterpolation(dt: number): void {
    const prevX = this.playerPos.interpolatedX;
    const prevVel = this.playerPos.velocityX;
    const windForce = this.weatherLayer.getWindForce(this.phase, this.weather);
    const lowGrip = Math.max(0, 1 - this.roadTraction);

    if (this.playerPos.transitionProgress < 1) {
      const dur = Math.max(0.05, this.playerPos.transitionDuration);
      this.playerPos.transitionProgress = Math.min(1, this.playerPos.transitionProgress + dt / dur);
      const eased = this.easeOutCubic(this.playerPos.transitionProgress);
      // Subtle wet-surface hydroplane overshoot that settles smoothly as transition finishes
      const dirSign = Math.sign(this.playerPos.x - this.playerPos.fromX);
      const slipArc = dirSign * Math.sin(this.playerPos.transitionProgress * Math.PI) * lowGrip * 0.14;
      const nextX = Math.max(
        -1.08,
        Math.min(1.08, this.playerPos.fromX + (this.playerPos.x - this.playerPos.fromX) * eased + slipArc)
      );
      this.playerPos.interpolatedX = nextX;
      this.playerPos.velocityX = dt > 0 ? (nextX - prevX) / dt : 0;
    } else {
      this.playerPos.interpolatedX = this.playerPos.x;
      this.playerPos.velocityX = 0;
    }

    // Lateral acceleration + weather crosswinds drive inertial cargo spring lag & rebound
    const lateralAccel = dt > 0 ? (this.playerPos.velocityX - prevVel) / dt : 0;
    this.updateCargoSpringPhysics(dt, lateralAccel, windForce);

    // Sync logical lane index (0..2), eased lane index, and spring sway to DrivingSystem
    this.driving.syncPlayerLane(this.playerPos.x + 1, this.playerPos.interpolatedX + 1, this.playerPos.velocityX);
    this.driving.syncCargoSway(this.cargoSpring.offset, this.cargoSpring.velocity);
  }

  /**
   * Damped harmonic spring solver for the rear parcel box stack:
   * couples scooter lateral acceleration inertia with weather sway multiplier & crosswind gusts.
   */
  private updateCargoSpringPhysics(dt: number, lateralAccel: number, windForce: number = 0): void {
    const weatherMod = WEATHER_MODIFIERS[this.weather];
    const inertialForce = -lateralAccel * 0.42 + windForce * 1.45;
    const springRestore = -this.cargoSpring.stiffness * this.cargoSpring.offset;
    const springDamp = -this.cargoSpring.damping * this.cargoSpring.velocity;

    this.cargoSpring.velocity += ((springRestore + springDamp) * weatherMod.swayMult + inertialForce) * dt;
    this.cargoSpring.offset += this.cargoSpring.velocity * dt;

    // Clamp extreme rebound while preserving lively oscillation
    if (this.cargoSpring.offset > 22) {
      this.cargoSpring.offset = 22;
      this.cargoSpring.velocity *= -0.35;
    } else if (this.cargoSpring.offset < -22) {
      this.cargoSpring.offset = -22;
      this.cargoSpring.velocity *= -0.35;
    }
  }

  // ==================== CARGO TOWER PHYSICS (prototype) ====================

  /** Couriers stack heavy parcels at the bottom; the same rule keeps the tower readable & stable. */
  private parcelHeft(parcel: ParcelInstance): number {
    return (parcel.weight ?? 1) * Math.sqrt(Math.max(1, parcel.w * parcel.h));
  }

  private getTowerStack(source?: ParcelInstance[]): ParcelInstance[] {
    const list = source ?? this.remainingParcels;
    return [...list].sort((a, b) => this.parcelHeft(b) - this.parcelHeft(a));
  }

  /**
   * Drives the "塔稳" meter:
   *  - lateral spring sway (turning / braking / collisions) + speed + tower height grow instability
   *  - strapping the load raises the safe lean window and halves the sway feedback
   *  - when the meter fills, the top parcel slips and the player gets a short tap-to-catch window
   */
  private updateTowerPhysics(dt: number): void {
    if (this.towerDrop) {
      this.towerDrop.timer -= dt;
      if (this.towerDrop.timer <= 0) {
        this.resolveLostParcel();
      }
      return;
    }

    const layers = this.remainingParcels.length;
    this.towerMaxLayers = Math.max(this.towerMaxLayers, layers);
    if (layers === 0) {
      this.towerSway = 0;
      this.towerRisk = Math.max(0, this.towerRisk - dt);
      return;
    }

    // Taller towers amplify the same spring sway: this is the "塔" the player sees.
    const swayAmp = 1 + layers * TOWER_PHYSICS.swayPerLayer * (this.strapBound ? 0.55 : 1);
    this.towerSway = this.cargoSpring.offset * swayAmp;

    const speedFactor = Math.max(0, Math.min(1.35, (this.driving.speed - 95) / 150));
    const strapMult = this.strapBound ? TOWER_PHYSICS.strapThresholdMult : 1;
    const threshold = Math.max(4, TOWER_PHYSICS.leanBase - layers * TOWER_PHYSICS.leanPerLayer) * strapMult;
    const tilt = Math.abs(this.towerSway);
    const over = tilt > threshold;

    this.towerBurstCooldown = Math.max(0, this.towerBurstCooldown - dt);

    if (over && !this.towerOverPrev && this.towerBurstCooldown <= 0 && speedFactor > 0.1) {
      // A hard turn at speed snaps the tower: one big wobble, not a slow timer.
      const severity = (tilt - threshold) / threshold;
      this.towerRisk = Math.min(
        1,
        this.towerRisk + (TOWER_PHYSICS.burstBase + TOWER_PHYSICS.burstPerSeverity * severity) * (0.45 + speedFactor)
      );
      this.towerBurstCooldown = TOWER_PHYSICS.burstCooldown;
    }

    if (over) {
      this.towerRisk = Math.min(1, this.towerRisk + TOWER_PHYSICS.holdGain * dt * (0.45 + speedFactor));
    } else {
      this.towerRisk = Math.max(0, this.towerRisk - dt * TOWER_PHYSICS.decay);
    }
    this.towerOverPrev = over;

    if (this.towerRisk >= 1) {
      this.triggerTowerDrop();
    }
  }

  private triggerTowerDrop(): void {
    if (this.towerDrop || this.remainingParcels.length === 0) return;
    const stack = this.getTowerStack();
    const parcel = stack[stack.length - 1];
    const idx = this.remainingParcels.findIndex((p) => p.id === parcel.id);
    if (idx < 0) return;

    this.remainingParcels.splice(idx, 1);
    const atRiskOrder = this.activeDeliveryOrders.find((o) => o.parcelId === parcel.id && !o.delivered);
    if (atRiskOrder) atRiskOrder.atRisk = true;
    this.towerDrop = {
      parcel,
      orderId: atRiskOrder ? atRiskOrder.orderId : undefined,
      timer: TOWER_PHYSICS.slipDuration,
      caught: false,
      side: Math.random() < 0.5 ? -1 : 1,
    };
    this.towerRisk = 0.12;
    platform.playSound('brake');
    platform.vibrateShort();
  }

  /** Tap during the catch window: save the parcel (at the cost of a little speed). */
  public catchFallingParcel(): void {
    if (!this.towerDrop || this.towerDrop.caught) return;
    const catchable = this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
    if (!catchable) return;

    const parcel = this.towerDrop.parcel;
    const orderId = this.towerDrop.orderId;
    const order = orderId ? this.activeDeliveryOrders.find((o) => o.orderId === orderId) : undefined;
    if (order) order.atRisk = false;
    this.towerDrop.caught = true;
    this.towerDrop = null;
    this.remainingParcels.push(parcel);
    this.towerRisk = 0;
    this.driving.speed *= 0.82;
    platform.playSound('pickup');
    platform.vibrateShort();
    this.driving.spawnBurst(this.driving.renderLaneX, 430, '#4ADE80', 10);
    this.driving.spawnText('接住了！好身手', this.driving.renderLaneX, 410, '#4ADE80', 1.05);
  }

  private resolveLostParcel(): void {
    const drop = this.towerDrop;
    if (!drop) return;
    this.towerDrop = null;
    this.towerRisk = 0;
    this.towerLostCount++;
    this.towerLostPenalty += TOWER_PHYSICS.lostParcelFine;

    const orderIdx = this.activeDeliveryOrders.findIndex(
      (o) => o.parcelId === drop.parcel.id && !o.delivered
    );
    if (orderIdx >= 0) {
      this.activeDeliveryOrders.splice(orderIdx, 1);
    }
    if (this.packing.placed.some((p) => p.parcel.id === drop.parcel.id)) {
      this.packing.placed = this.packing.placed.filter((p) => p.parcel.id !== drop.parcel.id);
    }

    platform.playSound('crash');
    platform.vibrateHeavy();
    this.driving.shakeMag = Math.max(this.driving.shakeMag, 10);
    this.particleSystem.emitSparks(this.driving.renderLaneX, 470, 14);
    this.driving.spawnText(
      `丢件！${drop.parcel.name} 赔偿 ¥${TOWER_PHYSICS.lostParcelFine}`,
      this.driving.renderLaneX,
      452,
      '#FCA5A5',
      1.06
    );
  }

  public triggerHorn(): void {
    if (this.state !== 'DRIVING' || this.hornCooldown > 0) return;
    this.hornCooldown = this.maxHornCooldown;
    platform.playSound('horn');

    const legacyScattered = this.driving.triggerHornWave();
    const { scatteredCount, effects } = this.obstacleManager.scatterByHorn(this.driving.getPlayerScreenY());
    for (const fx of effects) {
      this.driving.spawnBurst(fx.x, fx.y - 10, '#FACC15', 8);
      this.driving.spawnText(fx.isDog ? '汪! 让路 +¥20' : '嘀嘀! +¥20', fx.x, fx.y - 26, '#F59E0B', 1.0);
    }

    const totalScattered = legacyScattered + scatteredCount;
    if (totalScattered > 0) {
      this.runTipEarned += totalScattered * 20;
      this.combo += totalScattered;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      platform.playSound('combo');
    }
  }

  public update(rawDt: number): void {
    const dt = Math.min(rawDt, 0.05);
    this.animTime += dt;

    if (this.lobbyNotice.timer > 0) {
      this.lobbyNotice.timer = Math.max(0, this.lobbyNotice.timer - dt);
    }

    this.stateManager.dispatchUpdate(dt);
  }

  private updateLobbyState(_dt: number): void {
    // Lobby / Codex / Leaderboard idle tick
  }

  private updateGarageState(_dt: number): void {
    // Garage upgrade workshop state tick (animations driven by animTime)
  }

  private updatePackingState(dt: number): void {
    this.packingTime -= dt;
    if (this.packingTime <= 0) {
      if (this.packing.placed.length === 0) {
        this.showNotice('时间到，还没装车，回驿站重新取件');
        this.startPicking();
        return;
      }
      this.startDriving();
    }
  }

  private updateDrivingState(dt: number): void {
    if (this.stateManager.isState('PAUSED')) return;

    // Bullet-time slow motion if pickup popup is open
    let simDt = dt;
    if (this.pendingPickup.active) {
      this.pendingPickup.timer -= dt;
      if (this.pendingPickup.timer <= 0) {
        this.pendingPickup.active = false;
      }
      simDt = dt * 0.12;
    }

    // Apply continuous held inputs
    this.driving.isAccelerating =
      this.holdAccelPointer || this.heldKeys.has('w') || this.heldKeys.has('W') || this.heldKeys.has('ArrowUp');
    this.driving.isBraking =
      !this.driving.isAccelerating &&
      (this.holdBrakePointer || this.heldKeys.has('s') || this.heldKeys.has('S') || this.heldKeys.has('ArrowDown'));

    this.drivingTime -= simDt;
    if (this.freshTimer > 0) {
      this.freshTimer = Math.max(0, this.freshTimer - simDt);
    }
    if (this.hornCooldown > 0) {
      this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    }

    if (this.drivingTime <= 0) {
      this.drivingTime = 0;
      this.finishDriving();
      return;
    }

    if (this.collisionPenalty.active) {
      this.collisionPenalty.timer -= simDt;
      if (this.collisionPenalty.timer <= 0) {
        this.collisionPenalty.active = false;
        this.collisionPenalty.timer = 0;
        this.collisionPenalty.hazardType = null;
        this.collisionPenalty.speedMultiplier = 1.0;
      }
    }

    if (this.wetSlipTimer > 0) {
      this.wetSlipTimer = Math.max(0, this.wetSlipTimer - simDt);
    }
    this.roadTraction = this.weatherLayer.getRoadTraction(this.phase, this.weather, this.wetSlipTimer);

    // Smoothly interpolate player position across lanes (x: -1, 0, 1)
    this.updatePlayerLaneInterpolation(simDt);

    const veh = this.getCurrentVehicle();
    const effectiveSpeedMult =
      veh.speedMult * (this.collisionPenalty.active ? this.collisionPenalty.speedMultiplier : 1.0);

    this.driving.update(
      simDt,
      this.phase,
      this.weather,
      effectiveSpeedMult,
      this.packingStats.isFull,
      this.packingStats.hasLongParcel
    );

    if (this.driving.isBraking && this.driving.speed > 80) {
      this.brakeParticleTimer -= simDt;
      if (this.brakeParticleTimer <= 0) {
        this.brakeParticleTimer = 0.08;
        this.particleSystem.emitDust(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 32, 3);
      }
    }

    if (this.driving.hitstopTimer <= 0) {
      this.obstacleManager.update(simDt, this.driving.speed, this.phase, this.weather);
    }
    this.weatherLayer.update(simDt, this.driving.speed, this.phase, this.weather);
    this.particleSystem.update(simDt);

    // Cargo-tower stability simulation + customer patience + doorstep performance timing
    this.updateTowerPhysics(simDt);
    this.updateDeliveryPatience(simDt);
    if (this.doorstep) {
      this.doorstep.timer -= dt;
      if (this.doorstep.timer <= 0) this.doorstep = null;
    }

    // Run AABB bounding-box collision detection between player vehicle and spawned road entities
    this.checkPlayerCollisions();
  }

  /** Ticks every customer's patience and retires orders whose customer gave up. */
  private updateDeliveryPatience(dt: number): void {
    const expired: DeliveryOrder[] = [];
    for (const order of this.activeDeliveryOrders) {
      if (order.delivered || order.atRisk) continue;
      order.patience -= dt;
      if (order.patience <= 0) {
        order.patience = 0;
        expired.push(order);
      }
    }
    for (const order of expired) {
      this.expireDeliveryOrder(order);
    }

    // Keep gate signs in sync with live patience (DrivingSystem only draws).
    this.driving.entityPool.forEachActive((ent) => {
      if (ent.gate && ent.targetOrderId) {
        const order = this.activeDeliveryOrders.find(
          (o) => o.orderId === ent.targetOrderId && !o.delivered
        );
        ent.patienceSec = order ? Math.max(0, Math.ceil(order.patience)) : 0;
      }
    });
  }

  private expireDeliveryOrder(order: DeliveryOrder): void {
    const idx = this.activeDeliveryOrders.indexOf(order);
    if (idx >= 0) this.activeDeliveryOrders.splice(idx, 1);
    // The customer is gone: take the parcel off the bike so the tower matches reality.
    const cargoIdx = this.remainingParcels.findIndex((p) => p.id === order.parcelId);
    if (cargoIdx >= 0) this.remainingParcels.splice(cargoIdx, 1);
    this.packing.placed = this.packing.placed.filter((p) => p.parcel.id !== order.parcelId);
    this.driving.expireOrder(order.orderId);
    this.runExpired++;
    platform.playSound('crash');
    platform.vibrateHeavy();
    this.driving.spawnText(
      `${order.destLabel} 等不及走了 · 差评`,
      this.driving.renderLaneX,
      396,
      '#FCA5A5',
      1.05
    );
  }

  private orderPatienceSec(orderId?: string): number {
    if (!orderId) return 0;
    const order = this.activeDeliveryOrders.find((o) => o.orderId === orderId && !o.delivered);
    return order ? Math.max(0, Math.ceil(order.patience)) : 0;
  }

  private updateGameOverState(_dt: number): void {
    // Round settlement / GAMEOVER screen idle tick
  }

  /**
   * Axis-Aligned Bounding Box (AABB) intersection test.
   */
  private checkAABBOverlap(a: BoundingBox, b: BoundingBox): boolean {
    return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  }

  /**
   * Checks player vehicle bounding box against all active spawned obstacles & delivery zones.
   */
  private checkPlayerCollisions(): void {
    const playerBox = this.driving.getPlayerHitbox(this.packingStats.hasLongParcel);
    const playerY = this.driving.getPlayerScreenY();
    const cfg = PHASE_CONFIGS[this.phase];

    // Expanded near-miss flanking bounding box for high-speed grazing combos
    const nearMissBox: BoundingBox = {
      x: playerBox.x - 56,
      y: playerBox.y + 4,
      width: playerBox.width + 112,
      height: playerBox.height - 8,
    };

    // 1. Check pooled 3-lane obstacles managed by ObstacleManager
    this.obstacleManager.pool.forEachActive((obs) => {
      if (obs.cleared) return;

      const obsBox = this.obstacleManager.getHitbox(obs);
      const pos = this.obstacleManager.getPerspectiveTransform(obs);

      if (this.checkAABBOverlap(playerBox, obsBox)) {
        obs.cleared = true;
        this.triggerCollisionPenalty(obs.type, pos.x, pos.y);
      } else if (
        !obs.grazed &&
        obs.y > playerY - 12 &&
        obs.y < playerY + 34 &&
        this.checkAABBOverlap(nearMissBox, obsBox)
      ) {
        obs.grazed = true;
        if (this.driving.isAccelerating || this.driving.speed > cfg.cruiseSpeed * 1.05) {
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.runTipEarned += 15;
          platform.playSound('combo');
          this.driving.spawnText('擦边 +1连击!', this.driving.renderLaneX, playerY - 58, '#FACC15', 1.0);
        }
      }
    });

    // 2. Check delivery zones & pickup points from DrivingSystem
    this.driving.entityPool.forEachActive((ent) => {
      if (ent.cleared) return;

      // A gate that slipped past the rear wheel: the customer is missed, feedback is immediate.
      if (ent.kind === 'zone' && ent.y > playerY + 44) {
        ent.cleared = true;
        if (ent.gate) {
          const missPos = this.driving.getEntityScreenCenter(ent);
          this.driving.spawnText(
            `错过 ${ent.destLabel ?? '客户'} 的件`,
            missPos.x,
            380,
            '#FCA5A5',
            1.0
          );
        }
        return;
      }

      const entityBox = this.driving.getEntityHitbox(ent);
      const center = this.driving.getEntityScreenCenter(ent);

      if (ent.kind === 'zone') {
        if (this.checkAABBOverlap(playerBox, entityBox)) {
          ent.cleared = true;
          if (ent.zoneType === 'delivery_zone') {
            this.handleDeliveryZoneHit(ent, center.x, center.y);
          } else {
            this.driving.spawnBurst(center.x, center.y, '#FACC15', 12);
            platform.playSound('pickup');
            platform.vibrateShort();

            // Add an on-the-fly pickup order and increase remaining cargo stack!
            const pickName = '顺路急件';
            const randNb = this.neighbors[Math.floor(Math.random() * this.neighbors.length)];
            const newParcelId = `pickup_${Date.now()}`;
            this.remainingParcels.push({
              id: newParcelId,
              type: 'normal',
              name: pickName,
              colorCategory: 'yellow',
              w: 1,
              h: 1,
              baseFee: 75,
              tip: 25,
              rotated: false,
            });
            this.activeDeliveryOrders.push({
              orderId: `order_pick_${Date.now()}`,
              parcelId: newParcelId,
              parcelName: pickName,
              parcelType: 'normal',
              routeColor: 'yellow',
              fee: 75,
              tip: 25,
              customerId: randNb.id,
              customerName: randNb.name,
              destLabel: randNb.dest,
              door: randNb.tag,
              patience: PARCEL_PATIENCE.normal,
              delivered: false,
            });
            this.runTotalOrders++;

            this.runFreightEarned += 75;
            this.driving.spawnText(`+¥75 揽收成功! 前方送给 ${randNb.name}`, this.driving.renderLaneX, 420, '#FACC15', 1.1);
          }
        }
        return;
      }

      if (this.checkAABBOverlap(playerBox, entityBox)) {
        ent.cleared = true;
        this.triggerCollisionPenalty(ent.hazardType || 'cone', center.x, center.y);
      } else if (
        !ent.grazed &&
        ent.y > playerY - 12 &&
        ent.y < playerY + 34 &&
        this.checkAABBOverlap(nearMissBox, entityBox)
      ) {
        ent.grazed = true;
        if (this.driving.isAccelerating || this.driving.speed > cfg.cruiseSpeed * 1.05) {
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.runTipEarned += 15;
          platform.playSound('combo');
          platform.vibrateShort();
          this.driving.spawnText('擦边 +1连击!', this.driving.renderLaneX, playerY - 58, '#FACC15', 1.0);
        }
      }
    });
  }

  private handleDeliveryZoneHit(ent: { customerId?: NeighborProfile['id']; targetOrderId?: string; targetParcelName?: string; customerName?: string }, zx: number, zy: number): void {
    // A gated door only delivers its own order; if that order is already gone/slipping, nothing happens.
    if (ent.targetOrderId) {
      const exists = this.activeDeliveryOrders.some(
        (o) => o.orderId === ent.targetOrderId && !o.delivered && !o.atRisk
      );
      if (!exists) return;
    }
    const wasAccelerating = this.driving.isAccelerating;
    this.driving.notifyDelivered();
    this.driving.spawnBurst(zx, zy, '#4ADE80', 14);
    this.particleSystem.emitConfetti(zx, zy - 20, 24);
    platform.playSound('deliver');
    platform.vibrateMedium();

    // 1. Identify specific parcel order delivered & pop from luggage stack!
    let targetOrder = ent.targetOrderId
      ? this.activeDeliveryOrders.find((o) => o.orderId === ent.targetOrderId && !o.delivered && !o.atRisk)
      : null;
    if (!targetOrder) {
      targetOrder = this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk) || null;
    }

    let customerName = ent.customerName || '街坊';
    let parcelName = ent.targetParcelName || '包裹';
    let customerId = ent.customerId || 'mask_girl';

    if (targetOrder) {
      targetOrder.delivered = true;
      customerName = targetOrder.customerName;
      parcelName = targetOrder.parcelName;
      customerId = targetOrder.customerId;

      // Pop / decrement parcel from player's luggage tower!
      const pIdx = this.remainingParcels.findIndex(
        (p) => p.id === targetOrder!.parcelId || p.name === targetOrder!.parcelName
      );
      if (pIdx >= 0) {
        this.remainingParcels.splice(pIdx, 1);
      } else if (this.remainingParcels.length > 0) {
        this.remainingParcels.pop();
      }
    } else if (this.remainingParcels.length > 0) {
      const removed = this.remainingParcels.pop();
      if (removed) parcelName = removed.name;
    }

    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.runDeliveries++;

    const timeAdd = wasAccelerating ? 5.0 : 3.0;
    this.drivingTime = Math.min(this.maxDrivingTime + 15, this.drivingTime + timeAdd);

    const mult = getComboMultiplier(this.combo);
    const weatherTip = WEATHER_MODIFIERS[this.weather].tipBonus;
    const basePayout = 55 + Math.round(this.packingStats.totalEstimate * 0.25);
    const freshBonus =
      this.freshTimer > 0 && this.freshMaxTimer > 0 ? Math.round(35 * (this.freshTimer / this.freshMaxTimer)) : 0;
    const totalDrop = Math.round((basePayout + freshBonus) * (1 + weatherTip) * mult);

    this.runFreightEarned += basePayout;
    this.runTipEarned += freshBonus;
    this.runComboBonus += Math.max(0, totalDrop - basePayout - freshBonus);

    const nb = this.neighbors.find((n) => n.id === customerId);
    if (nb) {
      const prev = nb.deliveries;
      nb.deliveries++;
      if (prev < 2 && nb.deliveries >= 2) {
        this.newlyUnlockedNames.push(nb.name);
      }
    }

    const tag = wasAccelerating ? '极速送达!' : '准时送达!';
    this.driving.spawnText(`+¥${totalDrop} [${tag}] ${customerName}的${parcelName}!`, this.driving.renderLaneX, 425, '#4ADE80', 1.1);

    // 2-second doorstep performance: who opened the door and what they said
    const lines = NEIGHBOR_LINES[customerId] ?? ['谢谢师傅！'];
    this.doorstep = {
      timer: 2.6,
      name: customerName,
      door: this.neighbors.find((n) => n.id === customerId)?.tag ?? '',
      line: lines[Math.floor(Math.random() * lines.length)],
      payout: totalDrop,
      customerId,
    };

    // If all active orders in cargo have been delivered, grant Full-Load Grand Slam!
    const allDone = this.activeDeliveryOrders.length > 0 && this.activeDeliveryOrders.every((o) => o.delivered);
    if (allDone) {
      this.runComboBonus += 100;
      platform.playSound('seal');
      this.driving.spawnText('⭐ 整箱全部送达! 大满贯 +¥100!', 187.5, 385, '#FACC15', 1.25);
    }
  }

  /**
   * Triggers the 'collision penalty' state on obstacle hit and resets the combo counter.
   */
  private triggerCollisionPenalty(type: HazardType, hitX: number, hitY: number): void {
    if (type === 'speed_bump' && this.driving.isBraking) {
      platform.playSound('brake');
      platform.vibrateShort();
      this.driving.triggerHitFeedback(true, hitX, hitY);
      this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 45;
      this.runTipEarned += 20;
      this.driving.spawnText('稳健过坎 +¥20!', this.driving.renderLaneX, 445, '#60A5FA', 1.0);
      return;
    }

    // Enter 'collision penalty' state & reset combo counter
    this.combo = 0;
    this.collisionPenalty.active = true;
    this.collisionPenalty.duration = type === 'puddle' ? 0.95 : 1.15;
    this.collisionPenalty.timer = this.collisionPenalty.duration;
    this.collisionPenalty.hazardType = type;
    this.collisionPenalty.speedMultiplier = type === 'puddle' ? 0.72 : 0.6;

    platform.playSound('crash');
    platform.vibrateHeavy();
    this.driving.triggerHitFeedback(false, hitX, hitY);
    this.particleSystem.emitSparks(hitX, hitY, 16);
    this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 205;

    let penalty = this.driving.isAccelerating ? 5.5 : 3.5;
    if (type === 'speed_bump') penalty = 2.0;
    else if (type === 'puddle') penalty = 2.2;

    if (this.fragileDurability > 0) {
      this.fragileDurability--;
      if (this.fragileDurability <= 0) {
        this.fragileIntact = false;
        this.driving.spawnText('易碎蛋糕碎了!', this.driving.renderLaneX, 415, '#FCA5A5', 1.05);
      }
    }

    this.drivingTime = Math.max(0, this.drivingTime - penalty);
    if (type === 'puddle') {
      this.wetSlipTimer = 1.25;
      this.driving.spawnBurst(hitX, hitY, '#38BDF8', 12);
      this.driving.spawnText(`积水打滑! 连击清零 -${penalty.toFixed(1)}s`, this.driving.renderLaneX, 445, '#38BDF8', 1.08);
    } else {
      this.driving.spawnText(`碰撞惩罚! 连击清零 -${penalty.toFixed(1)}s`, this.driving.renderLaneX, 445, '#F87171', 1.08);
    }
  }

  private finishDriving(): void {
    if (this.towerDrop) {
      this.towerDrop.timer = 0;
      this.resolveLostParcel();
    }
    platform.playSound('victory');
    const intactBonus = this.fragileIntact && this.packing.placed.some((p) => p.parcel.type === 'fragile') ? 80 : 0;
    this.runTipEarned += intactBonus + this.packingStats.synergyBonus + this.packingStats.fullLoadBonus;

    // 超时评级：准时率 + 丢件数决定 S/A/B 三星评价，并给一笔评价奖金。
    this.runRating = this.computeRunRating();
    this.runRatingBonus = this.runRating === 3 ? 120 : this.runRating === 2 ? 60 : 20;

    const totalRun = this.getRunTotal();
    this.coins += totalRun;
    this.totalDeliveries += Math.max(1, this.runDeliveries);
    if (totalRun > this.bestReward) {
      this.bestReward = totalRun;
    }
    this.saveProgress();
    this.stateManager.transitionTo('GAMEOVER');
  }

  private getRunTotal(): number {
    return Math.max(
      0,
      this.runFreightEarned +
        this.runTipEarned +
        this.runComboBonus +
        this.runRatingBonus -
        this.towerLostPenalty
    );
  }

  /** 100 points minus penalties for timeouts, lost parcels and undelivered orders. */
  private computeRunRating(): 1 | 2 | 3 {
    const total = Math.max(1, this.runTotalOrders);
    const missed = Math.max(
      0,
      total - this.runDeliveries - this.runExpired - this.towerLostCount
    );
    const score = Math.max(
      0,
      100 - this.runExpired * 25 - this.towerLostCount * 18 - missed * 20
    );
    if (score >= 90) return 3;
    if (score >= 70) return 2;
    return 1;
  }

  private get runRatingLabel(): string {
    return this.runRating === 3 ? 'S' : this.runRating === 2 ? 'A' : 'B';
  }

  // ==================== INPUT HANDLERS ====================

  public handlePointerStart(pos: PointerEventData): void {
    this.pointerDown = true;
    this.pointerStart = pos;
    this.pointerCurrent = pos;
    this.swipeHandled = false;

    if (this.state === 'PACKING') {
      this.handlePackingStart(pos.x, pos.y);
    } else if (this.state === 'DRIVING') {
      this.handleDrivingStart(pos.x, pos.y);
    }
  }

  public handlePointerMove(pos: PointerEventData): void {
    this.pointerCurrent = pos;
    if (!this.pointerDown) return;

    if (this.state === 'PACKING') {
      if ((this.dragTrayIdx !== null || this.dragPlacedIdx !== null) && !this.isDraggingParcel) {
        if (Math.hypot(pos.x - this.pointerStart.x, pos.y - this.pointerStart.y) > 8) {
          this.isDraggingParcel = true;
        }
      }
    } else if (this.state === 'DRIVING' && !this.pendingPickup.active && !this.swipeHandled) {
      const dx = pos.x - this.pointerStart.x;
      const dy = pos.y - this.pointerStart.y;
      if (Math.abs(dx) > 26 && Math.abs(dx) > Math.abs(dy)) {
        const dir: -1 | 1 = dx < 0 ? -1 : 1;
        if (this.switchPlayerLane(dir)) platform.playSound('tap');
        this.swipeHandled = true;
      } else if (dy > 32 && Math.abs(dy) > Math.abs(dx)) {
        this.holdBrakePointer = true;
        this.holdAccelPointer = false;
        platform.playSound('brake');
        this.swipeHandled = true;
      }
    }
  }

  public handlePointerEnd(pos: PointerEventData): void {
    this.pointerCurrent = pos;
    const dist = Math.hypot(pos.x - this.pointerStart.x, pos.y - this.pointerStart.y);

    if (this.state === 'PACKING') {
      this.handlePackingEnd(pos.x, pos.y, dist < 10);
    } else if (this.state === 'DRIVING') {
      this.holdAccelPointer = false;
      this.holdBrakePointer = false;
      if (!this.swipeHandled && dist < 14) {
        this.handleDrivingTap(pos.x, pos.y);
      }
    } else if (this.state === 'PICKUP') {
      if (dist < 20) this.handlePickupTap(pos.x, pos.y);
    } else if (dist < 18) {
      this.handleMenuTap(pos.x, pos.y);
    }

    this.pointerDown = false;
    this.dragTrayIdx = null;
    this.dragPlacedIdx = null;
    this.isDraggingParcel = false;
  }

  public handleKeyDown(key: string): void {
    this.heldKeys.add(key);

    if (this.state === 'LOBBY' && (key === 'Enter' || key === ' ')) {
      this.startPicking();
      return;
    }

    if (this.state === 'PICKUP') {
      if (key === 'Enter' || key === ' ') {
        this.startPacking();
      } else if (key === 'Escape') {
        this.state = 'LOBBY';
      }
      return;
    }

    if (this.state === 'PACKING') {
      if (key === 'r' || key === 'R') {
        if (this.rotatePackingSelection()) {
          platform.playSound('rotate');
        } else {
          this.showNotice('旋转后超出或碰撞，先腾出格位');
        }
      } else if (key === 'Enter' || key === ' ') {
        this.startDriving();
      } else if (key === 'Escape') {
        this.state = 'LOBBY';
      }
      return;
    }

    if (this.state === 'DRIVING') {
      if (this.pendingPickup.active) {
        if (key === 'Enter' || key === ' ') {
          this.acceptPickup();
        } else if (key === 'Escape') {
          this.pendingPickup.active = false;
        }
        return;
      }
      if (key === 'a' || key === 'A' || key === 'ArrowLeft') {
        if (this.switchPlayerLane(-1)) platform.playSound('tap');
      } else if (key === 'd' || key === 'D' || key === 'ArrowRight') {
        if (this.switchPlayerLane(1)) platform.playSound('tap');
      } else if (key === ' ') {
        this.triggerHorn();
      } else if (key === 's' || key === 'S' || key === 'ArrowDown') {
        platform.playSound('brake');
      } else if (key === 'Escape' || key === 'p' || key === 'P') {
        this.state = 'PAUSED';
        platform.playSound('tap');
      }
    } else if (this.state === 'PAUSED' && (key === 'Escape' || key === 'p' || key === 'P' || key === ' ')) {
      this.state = 'DRIVING';
      platform.playSound('tap');
    }
  }

  public handleKeyUp(key: string): void {
    this.heldKeys.delete(key);
  }

  public handleBlur(): void {
    this.heldKeys.clear();
    this.holdAccelPointer = false;
    this.holdBrakePointer = false;
    this.pointerDown = false;
  }

  private getBoxLayout() {
    const cellSize = this.packing.cols >= 3 ? 62 : 70;
    const gap = 8;
    const gridW = this.packing.cols * cellSize + (this.packing.cols - 1) * gap;
    const gridH = this.packing.rows * cellSize + (this.packing.rows - 1) * gap;
    const boxX = (375 - gridW) / 2;
    const boxY = 132 + Math.max(0, (290 - gridH) / 2);
    return { boxX, boxY, cellSize, gap, gridW, gridH };
  }

  private getTrayItemRect(idx: number) {
    const w = 52;
    const h = 58;
    const gap = 8;
    const startX = 22;
    const y = 476;
    return { x: startX + idx * (w + gap), y, w, h };
  }

  /** 2×4 pickup shelf cards. */
  private getPickupCardRect(idx: number) {
    const w = 160;
    const h = 100;
    const gapX = 12;
    const gapY = 10;
    const startX = 20;
    const startY = 112;
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    return { x: startX + col * (w + gapX), y: startY + row * (h + gapY), w, h };
  }

  private handlePickupTap(x: number, y: number): void {
    // Back to lobby
    if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    // "扫码装车" CTA
    if (x >= 186 && x <= 357 && y >= 586 && y <= 638) {
      if (this.pickup.count > 0) {
        this.startPacking();
      } else {
        this.showNotice('先挑几件包裹再上车');
      }
      return;
    }
    // Shelf cards
    for (let i = 0; i < this.pickup.candidates.length; i++) {
      const r = this.getPickupCardRect(i);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        const result = this.pickup.toggle(i);
        if (result === 'selected') {
          platform.playSound('pack');
        } else if (result === 'deselected') {
          platform.playSound('remove');
        } else if (result === 'full') {
          this.showNotice(`最多只能带 ${this.pickup.maxSelect} 件，先退一件`);
          platform.playSound('tap');
        }
        return;
      }
    }
  }

  private parcelMood(type: ParcelType): ParcelFaceMood {
    switch (type) {
      case 'fragile':
      case 'fresh':
        return 'worried';
      case 'fan':
        return 'dizzy';
      case 'long':
        return 'worried';
      default:
        return 'happy';
    }
  }

  private getSnapGridCoords(pointerX: number, pointerY: number, parcel: ParcelInstance) {
    const { boxX, boxY, cellSize, gap } = this.getBoxLayout();
    const pw = parcel.w * cellSize + (parcel.w - 1) * gap;
    const ph = parcel.h * cellSize + (parcel.h - 1) * gap;
    const gx = Math.round((pointerX - pw * 0.5 - boxX) / (cellSize + gap));
    const gy = Math.round((pointerY - ph * 0.5 - boxY) / (cellSize + gap));
    return { gx, gy, pw, ph };
  }

  private handlePackingStart(x: number, y: number): void {
    const { boxX, boxY, cellSize, gap, gridW, gridH } = this.getBoxLayout();

    // Check if touching a placed parcel inside the 2D cargo grid
    if (x >= boxX && x <= boxX + gridW && y >= boxY && y <= boxY + gridH) {
      const gx = Math.floor((x - boxX) / (cellSize + gap));
      const gy = Math.floor((y - boxY) / (cellSize + gap));
      const occupantId = this.cargoGrid[gy]?.[gx] ?? null;
      const idx = occupantId
        ? this.packing.placed.findIndex((p) => p.parcel.id === occupantId)
        : this.packing.findPlacedAtCell(gx, gy);
      if (idx !== -1) {
        const item = this.packing.placed[idx];
        const px = boxX + item.gx * (cellSize + gap);
        const py = boxY + item.gy * (cellSize + gap);
        const pw = item.parcel.w * cellSize + (item.parcel.w - 1) * gap;
        // Check top-right × button hit zone
        if (x >= px + pw - 22 && y <= py + 22) {
          this.removePlacedParcelFromGrid(idx);
          platform.playSound('remove');
          return;
        }
        this.dragPlacedIdx = idx;
        this.packing.selectedPlacedIndex = idx;
        this.packing.selectedTrayIndex = null;
        return;
      }
    }

    // Check if touching a tray parcel
    for (let i = 0; i < Math.min(6, this.packing.tray.length); i++) {
      const r = this.getTrayItemRect(i);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        this.dragTrayIdx = i;
        this.packing.selectedTrayIndex = i;
        this.packing.selectedPlacedIndex = null;
        platform.playSound('tap');
        return;
      }
    }
  }

  private handlePackingEnd(x: number, y: number, isClick: boolean): void {
    const { boxX, boxY, cellSize, gap, gridW, gridH } = this.getBoxLayout();

    // Top-left back button
    if (isClick && x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }

    // Top-right strap button ("绑带"): trades packing seconds for a much steadier tower
    if (isClick && x >= 265 && x <= 361 && y >= 14 && y <= 52) {
      this.toggleStrap();
      return;
    }

    // Bottom Rotate button ("↻ 旋转")
    if (isClick && x >= 24 && x <= 124 && y >= 596 && y <= 646) {
      if (this.rotatePackingSelection()) {
        platform.playSound('rotate');
      } else {
        this.showNotice('空间不足以旋转');
      }
      return;
    }

    // Bottom Depart CTA ("出发派送！")
    if (isClick && x >= 134 && x <= 351 && y >= 594 && y <= 648) {
      this.startDriving();
      return;
    }

    // Drop dragged parcel onto 2D cargo grid after running fit constraint check
    if (this.isDraggingParcel && (this.dragTrayIdx !== null || this.dragPlacedIdx !== null)) {
      const draggedParcel =
        this.dragTrayIdx !== null
          ? this.packing.tray[this.dragTrayIdx]
          : this.packing.placed[this.dragPlacedIdx!]?.parcel;

      if (draggedParcel) {
        const { gx, gy } = this.getSnapGridCoords(x, y, draggedParcel);
        if (this.dragTrayIdx !== null) {
          const fit = this.placeTrayParcelInGrid(this.dragTrayIdx, gx, gy);
          if (fit.fits) {
            platform.playSound('pack');
          } else if (y < 455) {
            this.showNotice(fit.reason === 'OUT_OF_BOUNDS' ? '超出货箱边界！' : '格子已被占用，试试旋转或换格');
          }
        } else if (this.dragPlacedIdx !== null) {
          const fit = this.movePlacedParcelInGrid(this.dragPlacedIdx, gx, gy);
          if (fit.fits) {
            platform.playSound('pack');
          } else {
            this.showNotice(fit.reason === 'OUT_OF_BOUNDS' ? '超出货箱边界！' : '目标格已被占用');
          }
        }
      }
      return;
    }

    // Click inside 2D cargo grid
    if (isClick && x >= boxX && x <= boxX + gridW && y >= boxY && y <= boxY + gridH) {
      const gx = Math.floor((x - boxX) / (cellSize + gap));
      const gy = Math.floor((y - boxY) / (cellSize + gap));
      const occupantId = this.cargoGrid[gy]?.[gx] ?? null;
      const existingIdx = occupantId
        ? this.packing.placed.findIndex((p) => p.parcel.id === occupantId)
        : this.packing.findPlacedAtCell(gx, gy);

      if (existingIdx !== -1) {
        // Tapping an already-selected placed parcel rotates it 90°!
        if (this.packing.selectedPlacedIndex === existingIdx) {
          if (this.rotatePackingSelection()) {
            platform.playSound('rotate');
          } else {
            this.showNotice('空间不足以旋转 90°');
          }
        } else {
          this.packing.selectedPlacedIndex = existingIdx;
          this.packing.selectedTrayIndex = null;
          platform.playSound('tap');
        }
        return;
      }

      if (this.packing.selectedTrayIndex !== null) {
        const fit = this.placeTrayParcelInGrid(this.packing.selectedTrayIndex, gx, gy);
        if (fit.fits) {
          platform.playSound('pack');
        } else {
          this.showNotice(fit.reason === 'OUT_OF_BOUNDS' ? '超出货箱边界！试试旋转' : '放不下！试试旋转或换格');
        }
      }
    }
  }

  private handleDrivingStart(x: number, y: number): void {
    if (this.pendingPickup.active) return;

    // Horn button (bottom right)
    if (Math.hypot(x - 318, y - 565) <= 40) {
      this.triggerHorn();
      this.swipeHandled = true;
      return;
    }

    // Brake button (bottom left)
    if (Math.hypot(x - 56, y - 575) <= 38) {
      this.holdBrakePointer = true;
      platform.playSound('brake');
      this.swipeHandled = true;
      return;
    }

    // Hold acceleration bar or center road
    if (y >= 605 || (y >= 160 && y <= 460 && x >= 95 && x <= 280)) {
      this.holdAccelPointer = true;
    }
  }

  private handleDrivingTap(x: number, y: number): void {
    // Emergency: the slipping parcel can be caught by any tap during the window
    if (this.towerDrop) {
      const catchable =
        this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      if (catchable) {
        this.catchFallingParcel();
        return;
      }
    }

    // Pause button (top-right, above the earnings ticket)
    if (x >= 296 && x <= 368 && y >= 2 && y <= 40) {
      this.state = 'PAUSED';
      platform.playSound('tap');
      return;
    }

    // Bullet-time pickup popup
    if (this.pendingPickup.active) {
      if (x >= 60 && x <= 182 && y >= 340 && y <= 386) {
        this.acceptPickup();
      } else if (x >= 193 && x <= 315 && y >= 340 && y <= 386) {
        this.pendingPickup.active = false;
        platform.playSound('tap');
      }
      return;
    }

    // Tap left/right lanes to steer cleanly with one thumb
    if (y < 520) {
      if (x < 130) {
        if (this.switchPlayerLane(-1)) platform.playSound('tap');
      } else if (x > 245) {
        if (this.switchPlayerLane(1)) platform.playSound('tap');
      }
    }
  }

  private acceptPickup(): void {
    if (!this.pendingPickup.active) return;
    const reward = this.pendingPickup.reward;
    this.pendingPickup.active = false;
    this.runFreightEarned += reward;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.drivingTime = Math.min(this.maxDrivingTime + 15, this.drivingTime + 2.0);
    platform.playSound('deliver');
    this.driving.spawnText(`顺路加单 +¥${reward}!`, this.driving.renderLaneX, 420, '#FACC15', 1.15);
  }

  private handleMenuTap(x: number, y: number): void {
    if (this.state === 'LOBBY') {
      // Mute button top-right
      if (x >= 325 && x <= 362 && y >= 16 && y <= 50) {
        platform.setMuted(!platform.getMuted());
        return;
      }
      // Main CTA: "准备接单"
      if (x >= 84 && x <= 300 && y >= 512 && y <= 580) {
        this.startPicking();
        return;
      }
      // Baked left icons: Garage / Codex
      if (x >= 4 && x <= 62) {
        if (y >= 450 && y <= 514) {
          this.state = 'GARAGE';
          platform.playSound('tap');
          return;
        }
        if (y > 514 && y <= 582) {
          this.state = 'CODEX';
          this.codexSelectedIdx = -1;
          platform.playSound('tap');
          return;
        }
      }
      // Leaderboard chip
      if (x >= 244 && x <= 364 && y >= 594 && y <= 644) {
        this.state = 'LEADERBOARD';
        platform.playSound('tap');
      }
    } else if (this.state === 'GARAGE') {
      if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Tabs
      if (y >= 88 && y <= 126) {
        if (x >= 20 && x < 130) this.garageTab = 'box';
        else if (x >= 132 && x < 242) this.garageTab = 'vehicle';
        else if (x >= 244 && x <= 355) this.garageTab = 'accessory';
        platform.playSound('tap');
        return;
      }
      // Upgrade items
      const list =
        this.garageTab === 'box'
          ? BOX_UPGRADES
          : this.garageTab === 'vehicle'
          ? VEHICLE_UPGRADES
          : ACCESSORY_UPGRADES;
      for (let i = 0; i < list.length; i++) {
        const iy = 144 + i * 112;
        if (x >= 20 && x <= 355 && y >= iy && y <= iy + 98) {
          this.handleGarageItemClick(this.garageTab, list[i].id, list[i].price);
          return;
        }
      }
    } else if (this.state === 'CODEX') {
      if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Tabs: 一期·市井老街坊 (x: 20..182, y: 54..86) vs 二期·CBD新潮客 (x: 193..355, y: 54..86)
      if (y >= 54 && y <= 86) {
        if (x >= 20 && x <= 182) {
          this.codexPage = 0;
          this.codexSelectedIdx = -1;
          platform.playSound('tap');
          return;
        } else if (x >= 193 && x <= 355) {
          this.codexPage = 1;
          this.codexSelectedIdx = -1;
          platform.playSound('tap');
          return;
        }
      }
      // Tap 2x2 neighbor cards for detail on current page
      const pageStart = this.codexPage * 4;
      for (let localIdx = 0; localIdx < 4; localIdx++) {
        const globalIdx = pageStart + localIdx;
        if (globalIdx >= this.neighbors.length) break;
        const col = localIdx % 2;
        const row = Math.floor(localIdx / 2);
        const cx = 20 + col * 172;
        const cy = 96 + row * 214;
        if (x >= cx && x <= cx + 163 && y >= cy && y <= cy + 198) {
          this.codexSelectedIdx = this.codexSelectedIdx === globalIdx ? -1 : globalIdx;
          platform.playSound('tap');
          return;
        }
      }
    } else if (this.state === 'LEADERBOARD') {
      if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
        this.state = 'LOBBY';
        platform.playSound('tap');
      }
    } else if (this.state === 'PAUSED') {
      // Sound toggle lives here now (mute + pause merged into one button)
      if (x >= 286 && x <= 326 && y >= 188 && y <= 228) {
        platform.setMuted(!platform.getMuted());
        platform.playSound('tap');
        return;
      }
      if (x >= 68 && x <= 307) {
        if (y >= 265 && y <= 315) {
          this.state = 'DRIVING';
          platform.playSound('tap');
        } else if (y >= 330 && y <= 380) {
          this.startPicking();
        } else if (y >= 395 && y <= 445) {
          this.state = 'LOBBY';
          platform.playSound('tap');
        }
      }
    } else if (this.state === 'GAMEOVER') {
      // Bonus x2 tip button
      if (!this.adBonusClaimed && x >= 52 && x <= 323 && y >= 458 && y <= 504) {
        const bonus = Math.max(30, Math.round(this.runTipEarned * 0.6));
        this.runTipEarned += bonus;
        this.coins += bonus;
        if (this.getRunTotal() > this.bestReward) {
          this.bestReward = this.getRunTotal();
        }
        this.adBonusClaimed = true;
        this.saveProgress();
        platform.playSound('upgrade');
        return;
      }
      // Play Again
      if (x >= 44 && x <= 202 && y >= 522 && y <= 574) {
        this.startPicking();
        return;
      }
      // Return to Lobby
      if (x >= 212 && x <= 331 && y >= 522 && y <= 574) {
        this.state = 'LOBBY';
        platform.playSound('tap');
      }
    }
  }

  private handleGarageItemClick(tab: GarageTab, id: string, price: number): void {
    if (tab === 'box') {
      if (this.unlockedBoxes.includes(id)) {
        this.currentBoxId = id;
        platform.playSound('tap');
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedBoxes.push(id);
        this.currentBoxId = id;
        platform.playSound('upgrade');
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    } else if (tab === 'vehicle') {
      if (this.unlockedVehicles.includes(id)) {
        this.currentVehicleId = id;
        platform.playSound('tap');
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedVehicles.push(id);
        this.currentVehicleId = id;
        platform.playSound('upgrade');
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    } else {
      if (this.unlockedAccessories.includes(id)) {
        this.currentAccessoryId = id;
        platform.playSound('tap');
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedAccessories.push(id);
        this.currentAccessoryId = id;
        platform.playSound('upgrade');
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    }
    this.saveProgress();
  }

  // ==================== RENDERERS ====================

  public render(): void {
    const surface = platform.getCanvas();
    const ctx = platform.beginFrame();
    if (!surface || !ctx) return;
    spriteManager.init();

    switch (this.state) {
      case 'LOBBY':
        this.renderLobby(ctx);
        break;
      case 'GARAGE':
        this.renderGarage(ctx);
        break;
      case 'CODEX':
        this.renderCodex(ctx);
        break;
      case 'LEADERBOARD':
        this.renderLeaderboard(ctx);
        break;
      case 'PACKING':
        this.renderPacking(ctx);
        break;
      case 'PICKUP':
        this.renderPickup(ctx);
        break;
      case 'DRIVING':
        this.renderDriving(ctx);
        break;
      case 'PAUSED':
        this.renderDriving(ctx);
        this.renderPausedOverlay(ctx);
        break;
      case 'GAMEOVER':
        this.renderSummary(ctx);
        break;
    }

    // Floating notice toast
    if (this.lobbyNotice.timer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.lobbyNotice.timer * 2);
      ctx.fillStyle = 'rgba(74, 44, 24, 0.9)';
      ctx.beginPath();
      ctx.roundRect(72, 290, 231, 38, 19);
      ctx.fill();
      ctx.fillStyle = '#FFFDF5';
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.lobbyNotice.text, 187.5, 309);
      ctx.restore();
    }
  }

  private renderLobby(ctx: CanvasRenderingContext2D): void {
    // Baked, fully layered lobby scene (base alley + midground + shops + lighting)
    const bg = ResourceManager.getLobbyBackdrop();
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);

    // Warm dust motes drift in the sunbeams
    ctx.fillStyle = 'rgba(255, 250, 220, 0.5)';
    for (let i = 0; i < 12; i++) {
      const mx = (i * 53 + this.animTime * 14) % 375;
      const my = 60 + Math.sin(this.animTime * 0.9 + i) * 35 + i * 24;
      ctx.beginPath();
      ctx.arc(mx, my, 2 + (i % 2), 0, Math.PI * 2);
      ctx.fill();
    }

    // Swaying cloth banners at the edges of the hero stage
    ResourceManager.drawLobbyBanners(ctx, this.animTime, true);

    // Hero standing beside the loaded scooter
    const veh = this.getCurrentVehicle();
    ctx.save();
    ctx.translate(188, 408);
    ctx.scale(1.22, 1.22);
    ResourceManager.drawLobbyHero(
      ctx,
      0,
      0,
      this.animTime,
      veh.color,
      veh.accentColor,
      veh.id,
      this.currentBoxId,
      this.currentAccessoryId
    );
    ctx.restore();

    // Foreground depth: a lantern and plants close to the camera
    ResourceManager.drawLantern(ctx, 28, 470, 14, true);
    ResourceManager.drawLantern(ctx, 348, 452, 14, true);

    // Top Status Capsules (Cel-Shaded Toon Style)
    const title = getRiderTitle(this.totalDeliveries);
    spriteManager.drawCelPanel(ctx, 14, 16, 176, 32, 16, '#FFFBF0', '#EFE3CC', 2.4);
    ctx.fillStyle = INK;
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`★ ${title} · ${this.totalDeliveries}单`, 26, 32);

    spriteManager.drawCelPanel(ctx, 216, 16, 102, 32, 16, '#FFFBF0', '#EFE3CC', 2.4);
    ctx.fillStyle = '#B45309';
    ctx.textAlign = 'center';
    ctx.fillText(`🪙 ${this.coins}`, 267, 32);

    spriteManager.drawCelPanel(ctx, 326, 16, 35, 32, 12, '#FFFBF0', '#EFE3CC', 2.4);
    ctx.fillStyle = INK;
    ctx.fillText(platform.getMuted() ? '🔇' : '🔊', 343.5, 32);

    // Game title (kept above the art for branding)
    ctx.save();
    ctx.font = '900 26px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.strokeText('这单真装不下了', 187.5, 92);
    const titleGrad = ctx.createLinearGradient(0, 74, 0, 108);
    titleGrad.addColorStop(0, '#FFFDF0');
    titleGrad.addColorStop(1, '#FDE047');
    ctx.fillStyle = titleGrad;
    ctx.fillText('这单真装不下了', 187.5, 92);
    ctx.restore();

    // Left tool buttons
    this.drawLobbySideButton(ctx, 16, 452, '🏠', '车库升级', '#E0F2FE');
    this.drawLobbySideButton(ctx, 16, 516, '📋', '街坊图鉴', '#FCE7F3');

    // Leaderboard chip
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.22)';
    ctx.beginPath();
    ctx.roundRect(250, 602, 112, 32, 16);
    ctx.fill();
    ctx.fillStyle = '#FFFBF0';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(248, 598, 112, 32, 16);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🏆 今日单王', 304, 614);
    ctx.restore();

    // Main CTA first, then the district bubble on top (its tail overlaps the CTA)
    ResourceManager.drawCandyButton(ctx, 84, 514, 216, 60, '准备接单', 'gold', 21, false);

    const phaseCfg = PHASE_CONFIGS[this.phase];
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.22)';
    ctx.beginPath();
    ctx.roundRect(98, 478, 190, 46, 23);
    ctx.fill();

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(96, 474, 190, 46, 23);
    ctx.fill();
    ctx.stroke();

    // Little downward speech triangle pointing at the CTA
    ctx.beginPath();
    ctx.moveTo(182, 520);
    ctx.lineTo(190, 530);
    ctx.lineTo(198, 520);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🌙 今日片区：${phaseCfg.name}`, 191, 497, 176);
    ctx.restore();

  }

  private drawLobbySideButton(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    icon: string,
    label: string,
    tint: string
  ): void {
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.28)';
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 4, 54, 46, 12);
    ctx.fill();

    ctx.fillStyle = tint;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(x, y, 54, 46, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = '22px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(icon, x + 27, y + 23);

    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.strokeText(label, x + 27, y + 58);
    ctx.fillStyle = '#FFFDF5';
    ctx.fillText(label, x + 27, y + 58);
    ctx.restore();
  }

  // ==================== PICKUP SHELF (取件) ====================

  private renderPickup(ctx: CanvasRenderingContext2D): void {
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);
    ctx.fillStyle = 'rgba(42, 26, 16, 0.6)';
    ctx.fillRect(0, 0, 375, 667);

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    // Header ticket
    const box = this.getCurrentBox();
    this.hudManager.drawLogisticsTicket(ctx, 62, 11, 299, 58, '#FF6B1A', 18, 29);
    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('COURIER STATION · 驿站取件', 73, 21);
    ctx.fillStyle = INK;
    ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('3 号柜 · 挑件上车', 73, 43);
    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`货箱 ${box.cols}×${box.rows}`, 348, 21);

    // Rule hint strip
    spriteManager.drawCelPanel(ctx, 20, 78, 335, 26, 10, '#FFF7D6', '#EFE3CC', 2);
    ctx.fillStyle = '#8C6239';
    ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      `点包裹挑选，最多 ${this.pickup.maxSelect} 件 · 装不下就得取舍`,
      187.5,
      91
    );

    for (let i = 0; i < this.pickup.candidates.length; i++) {
      this.drawPickupCard(ctx, i);
    }

    // Footer: selection summary + confirm
    const picked = this.pickup.getSelected();
    const estimate = picked.reduce((sum, p) => sum + p.baseFee + p.tip, 0);
    spriteManager.drawCelPanel(ctx, 16, 558, 343, 94, 14, '#FFFDF5', '#EADBC0', 2.5);
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`已选 ${this.pickup.count}/${this.pickup.maxSelect} 件`, 32, 584);
    ctx.fillStyle = '#8C6239';
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`预估运费 ¥${estimate}`, 32, 606);
    ctx.fillStyle = '#B45309';
    ctx.fillText('重件自动垫底，轻件往上叠', 32, 626);

    ResourceManager.drawCandyButton(
      ctx,
      182,
      584,
      169,
      50,
      '扫码装车 →',
      this.pickup.count > 0 ? 'gold' : 'gray',
      17,
      false
    );
  }

  private drawPickupCard(ctx: CanvasRenderingContext2D, idx: number): void {
    const parcel = this.pickup.candidates[idx];
    if (!parcel) return;
    const selected = this.pickup.selected[idx];
    const r = this.getPickupCardRect(idx);

    // Hard shadow + card
    ctx.fillStyle = 'rgba(35, 24, 17, 0.3)';
    ctx.beginPath();
    ctx.roundRect(r.x + 2, r.y + 4, r.w, r.h, 12);
    ctx.fill();

    ctx.fillStyle = selected ? '#FFF3C4' : '#FFFDF5';
    ctx.strokeStyle = selected ? '#F59E0B' : '#E3CFA8';
    ctx.lineWidth = selected ? 3 : 2;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 12);
    ctx.fill();
    ctx.stroke();

    // Parcel illustration (keeps the real aspect ratio)
    const artW = Math.min(62, 32 + parcel.w * 12);
    const artH = Math.min(62, 32 + parcel.h * 10);
    const artX = r.x + 11;
    const artY = r.y + (r.h - artH) / 2;
    ResourceManager.drawParcelArt(ctx, artX, artY, artW, artH, parcel, selected, false);

    ResourceManager.drawParcelMoodBadge(
      ctx,
      artX + artW - 7,
      artY + artH - 7,
      8.5,
      this.parcelMood(parcel.type)
    );

    // Texts
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(parcel.name, r.x + 76, r.y + 28);

    ctx.fillStyle = '#8C6239';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`${parcel.w}×${parcel.h} 格 · ¥${parcel.baseFee + parcel.tip}`, r.x + 76, r.y + 47);

    // Need tag
    const need = PARCEL_NEEDS[parcel.type];
    const tagColors: Record<ParcelType, string> = {
      normal: '#E2E8F0',
      fresh: '#DBEAFE',
      fragile: '#FCE7F3',
      long: '#FEF3C7',
      fan: '#E2E8F0',
    };
    ctx.fillStyle = tagColors[parcel.type];
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(r.x + 76, r.y + 58, 58, 19, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(need, r.x + 105, r.y + 68);

    // Destination: where this parcel has to go (visible before the player commits)
    const dest = this.neighbors.find((n) => n.id === parcel.destId);
    if (dest) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`→ ${dest.dest} · ${dest.tag}`, r.x + 12, r.y + 91, 136);
    }

    // Selected check
    if (selected) {
      ctx.fillStyle = '#16A34A';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(r.x + r.w - 15, r.y + 15, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(r.x + r.w - 19, r.y + 15);
      ctx.lineTo(r.x + r.w - 16, r.y + 18);
      ctx.lineTo(r.x + r.w - 10, r.y + 11);
      ctx.stroke();
    }
  }

  private renderPacking(ctx: CanvasRenderingContext2D): void {
    // Softened street backdrop
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);
    ctx.fillStyle = 'rgba(74, 44, 24, 0.36)';
    ctx.fillRect(0, 0, 375, 667);

    // Top bar: Back button, Logistics-Ticket Packing HUD, one-shot bungee strap
    ResourceManager.drawBackButton(ctx, 14, 14, 38);
    ResourceManager.drawCandyButton(
      ctx,
      264,
      14,
      97,
      38,
      this.strapBound ? '已绑紧' : '绑带 -4s',
      this.strapBound ? 'green' : 'cream',
      14,
      false
    );

    // Trip destinations strip: the player sees who/where before packing
    const tripDestLabels: string[] = [];
    const tripParcels = [
      ...this.packing.placed.map((p) => p.parcel),
      ...this.packing.tray,
    ];
    for (const parcel of tripParcels) {
      const dest = this.neighbors.find((n) => n.id === parcel.destId);
      if (dest && !tripDestLabels.includes(dest.dest)) tripDestLabels.push(dest.dest);
    }
    if (tripDestLabels.length > 0) {
      spriteManager.drawCelPanel(ctx, 62, 62, 194, 24, 10, '#FFFDF5', '#EADBC0', 2.2);
      ctx.fillStyle = INK;
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const shown = tripDestLabels.slice(0, 3).join(' · ');
      const more = tripDestLabels.length > 3 ? ' …' : '';
      ctx.fillText(`目的地：${shown}${more}`, 159, 74, 184);
    }

    // Cardboard Box Grid
    const cfg = PHASE_CONFIGS[this.phase];
    const stats = this.packing.computeStats(cfg.colorBonusRate, cfg.fullLoadMoneyBonus);
    const { boxX, boxY, cellSize, gap } = this.getBoxLayout();

    this.hudManager.renderPackingHUD(ctx, {
      packingTime: this.packingTime,
      freeCells: stats.totalCells - stats.usedCells,
      totalCells: stats.totalCells,
      totalEstimate: stats.totalEstimate,
      synergyPairs: stats.synergyPairs,
      colorBonusRate: cfg.colorBonusRate,
    });

    ResourceManager.drawCardboardBox(
      ctx,
      boxX,
      boxY,
      this.packing.cols,
      this.packing.rows,
      cellSize,
      gap,
      stats.isFull
    );

    // Drag-and-drop cell preview inside 2D cargo grid using checkParcelFit constraint check
    if (this.isDraggingParcel && (this.dragTrayIdx !== null || this.dragPlacedIdx !== null)) {
      const parcel =
        this.dragTrayIdx !== null
          ? this.packing.tray[this.dragTrayIdx]
          : this.packing.placed[this.dragPlacedIdx!]?.parcel;
      if (parcel) {
        const { gx, gy, pw, ph } = this.getSnapGridCoords(this.pointerCurrent.x, this.pointerCurrent.y, parcel);
        const ignoreParcelId = this.dragPlacedIdx !== null ? parcel.id : undefined;
        const fit = this.checkParcelFit(parcel.w, parcel.h, gx, gy, ignoreParcelId);

        if (gx >= -1 && gx <= this.packing.cols && gy >= -1 && gy <= this.packing.rows) {
          const snapX = boxX + gx * (cellSize + gap);
          const snapY = boxY + gy * (cellSize + gap);
          ctx.fillStyle = fit.fits ? 'rgba(74, 222, 128, 0.42)' : 'rgba(248, 113, 113, 0.48)';
          ctx.strokeStyle = fit.fits ? '#16A34A' : '#DC2626';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.roundRect(snapX, snapY, pw, ph, 8);
          ctx.fill();
          ctx.stroke();

          // Highlight exact conflicting cells in the 2D cargoGrid
          if (!fit.fits && fit.occupiedCells.length > 0) {
            ctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
            for (const cell of fit.occupiedCells) {
              ctx.beginPath();
              ctx.roundRect(
                boxX + cell.gx * (cellSize + gap) + 2,
                boxY + cell.gy * (cellSize + gap) + 2,
                cellSize - 4,
                cellSize - 4,
                6
              );
              ctx.fill();
            }
          }
        }
      }
    }

    // Placed Parcels inside Box
    this.packing.placed.forEach((item, idx) => {
      if (this.isDraggingParcel && this.dragPlacedIdx === idx) return;
      const px = boxX + item.gx * (cellSize + gap);
      const py = boxY + item.gy * (cellSize + gap);
      const pw = item.parcel.w * cellSize + (item.parcel.w - 1) * gap;
      const ph = item.parcel.h * cellSize + (item.parcel.h - 1) * gap;
      ResourceManager.drawParcelArt(
        ctx,
        px,
        py,
        pw,
        ph,
        item.parcel,
        this.packing.selectedPlacedIndex === idx,
        true
      );
    });

    // Same-color Synergy Gold Sparkle Connectors ("顺路打包")
    const connections = this.packing.getSynergyConnections();
    for (const conn of connections) {
      const x1 = boxX + conn.x1 * (cellSize + gap) - gap / 2;
      const y1 = boxY + conn.y1 * (cellSize + gap) - gap / 2;
      const x2 = boxX + conn.x2 * (cellSize + gap) - gap / 2;
      const y2 = boxY + conn.y2 * (cellSize + gap) - gap / 2;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;

      ctx.save();
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(mx - 24, my - 10, 48, 20, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#78350F';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`顺路+${Math.round(cfg.colorBonusRate * 100)}%`, mx, my + 0.5);
      ctx.restore();
    }

    // Summary strip is rendered by HUDManager.renderPackingHUD above the tray

    // Waiting Parcel Tray
    ResourceManager.drawCreamPanel(ctx, 14, 464, 347, 114, 14);
    if (this.packing.tray.length === 0) {
      ctx.fillStyle = stats.isFull ? '#15803D' : '#8C6239';
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        stats.isFull ? '货箱装满！点击下方「出发派送」' : '剩下的件留在驿站，可以出发了',
        187.5,
        520
      );
    } else {
      for (let i = 0; i < Math.min(6, this.packing.tray.length); i++) {
        if (this.isDraggingParcel && this.dragTrayIdx === i) continue;
        const p = this.packing.tray[i];
        const r = this.getTrayItemRect(i);
        ResourceManager.drawParcelArt(
          ctx,
          r.x,
          r.y,
          r.w,
          r.h,
          p,
          this.packing.selectedTrayIndex === i,
          false
        );

        // Size & fee caption under each tray item (plus fit/rotated indicator)
        const canFit = this.canParcelFitAnywhere(p);
        ctx.fillStyle = canFit ? INK : '#DC2626';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        const rotMark = p.rotated && p.w !== p.h ? '↻' : '';
        ctx.fillText(`${rotMark}${p.w}×${p.h} ¥${p.baseFee + p.tip}`, r.x + r.w / 2, r.y + r.h + 15);
      }
    }

    // Active Dragged Parcel following finger/cursor
    if (this.isDraggingParcel && (this.dragTrayIdx !== null || this.dragPlacedIdx !== null)) {
      const parcel =
        this.dragTrayIdx !== null
          ? this.packing.tray[this.dragTrayIdx]
          : this.packing.placed[this.dragPlacedIdx!]?.parcel;
      if (parcel) {
        const pw = parcel.w * cellSize + (parcel.w - 1) * gap;
        const ph = parcel.h * cellSize + (parcel.h - 1) * gap;
        ResourceManager.drawParcelArt(
          ctx,
          this.pointerCurrent.x - pw / 2,
          this.pointerCurrent.y - ph / 2,
          pw,
          ph,
          parcel,
          true,
          false
        );
      }
    }

    // Bottom Action Row: [↻ 旋转] + [出发派送！]
    ResourceManager.drawCandyButton(ctx, 24, 598, 98, 46, '↻ 旋转', 'cream', 14, false);
    ResourceManager.drawCandyButton(
      ctx,
      134,
      596,
      217,
      50,
      '出发派送！',
      this.packing.placed.length > 0 ? 'gold' : 'gray',
      18,
      false
    );
  }

  // ==================== GUOCHAO 3-LANE TRACK SYSTEM ====================

  /**
   * Delegates 3-lane 2.5D track rendering to the RoadRenderer module using PlatformAdapter.getCanvas().
   */
  private renderTrackSystem(scrollY: number, phase: DistrictPhase): void {
    const surface = platform.getCanvas();
    if (!surface) return;

    const { ctx, width, height } = surface;
    this.roadRenderer.render(ctx, width, height, scrollY, phase);
  }

  private renderDriving(ctx: CanvasRenderingContext2D): void {
    const veh = this.getCurrentVehicle();
    const packedParcels = this.packing.placed.map((p) => p.parcel);

    const camX = this.driving.getCameraOffsetX();
    ctx.save();
    ctx.translate(camX, 0);
    if (this.driving.shakeMag > 0.2) {
      ctx.translate(
        (Math.random() - 0.5) * this.driving.shakeMag,
        (Math.random() - 0.5) * this.driving.shakeMag
      );
    }
    this.renderTrackSystem(this.driving.trackScrollY, this.phase);
    const surface = platform.getCanvas();
    const logicalW = surface ? surface.width : 375;
    const logicalH = surface ? surface.height : 667;
    const roadBounds = this.roadRenderer.getPerspectiveBounds(logicalW);
    this.weatherLayer.renderRoadSurfaceEffects(
      ctx,
      logicalW,
      logicalH,
      roadBounds,
      this.driving.trackScrollY,
      this.phase,
      this.weather
    );
    this.driving.render(
      ctx,
      this.phase,
      this.weather,
      veh.id,
      veh.color,
      veh.accentColor,
      packedParcels,
      true,
      (renderCtx, pos) => this.renderProtagonist25D(renderCtx, pos.x, pos.y, veh, packedParcels),
      {
        renderBehindPlayer: (layerCtx, splitY) => this.obstacleManager.renderLayer(layerCtx, -Infinity, splitY),
        renderInFrontOfPlayer: (layerCtx, splitY) => this.obstacleManager.renderLayer(layerCtx, splitY, Infinity),
      },
      true
    );
    ctx.restore();

    // Screen-space atmospheric weather layer (rain streaks, wind lines, night-market embers)
    this.weatherLayer.renderAtmosphereOverlay(
      ctx,
      logicalW,
      logicalH,
      roadBounds.horizonY,
      this.phase,
      this.weather,
      this.driving.speed,
      this.driving.isAccelerating,
      this.roadTraction
    );

    // Lightweight Particle System (braking dust clouds, collision sparks, delivery success confetti)
    this.particleSystem.render(ctx);

    // Subtle peripheral focus vignette centering eye on the bright-yellow protagonist
    const vig = ctx.createRadialGradient(
      this.driving.renderLaneX + camX,
      450,
      125,
      187.5,
      390,
      360
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, this.phase === 'phase2' ? 'rgba(15, 12, 32, 0.34)' : 'rgba(58, 33, 17, 0.16)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, 375, 667);

    // --- Top Logistics-Ticket HUD via HUDManager (drawn 100% on Canvas) ---
    this.hudManager.renderDrivingHUD(ctx, {
      drivingTime: this.drivingTime,
      maxDrivingTime: this.maxDrivingTime,
      runTotal: this.getRunTotal(),
      runDeliveries: this.runDeliveries,
      totalOrders: this.runTotalOrders,
      combo: this.combo,
      comboMultiplier: getComboMultiplier(this.combo),
      collisionPenalty: this.collisionPenalty,
      fragileDurability: this.fragileDurability,
      freshTimer: this.freshTimer,
      freshMaxTimer: this.freshMaxTimer,
      isMuted: platform.getMuted(),
      animTime: this.animTime,
      phase: this.phase,
      weather: this.weather,
      roadTraction: this.roadTraction,
    });

    // --- Route-choice banner: two doors, one choice ---
    const gate = this.driving.gateBanner;
    if (gate) {
      const alpha = Math.max(0, Math.min(1, gate.timer * 3));
      ctx.save();
      ctx.globalAlpha = alpha;
      ResourceManager.drawCreamPanel(ctx, 24, 146, 327, 52, 14);

      if (gate.left) {
        ctx.textAlign = 'left';
        ctx.fillStyle = INK;
        ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`← ${gate.left.customerName || gate.left.label}`, 40, 166);
        const leftSecs = this.orderPatienceSec(gate.left.orderId);
        ctx.fillStyle = leftSecs <= 6 ? '#DC2626' : '#8C6239';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`${gate.left.parcelName} ¥${gate.left.reward} · ${leftSecs}s`, 40, 182, 140);
      }
      if (gate.right) {
        ctx.textAlign = 'right';
        ctx.fillStyle = INK;
        ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`${gate.right.customerName || gate.right.label} →`, 335, 166);
        const rightSecs = this.orderPatienceSec(gate.right.orderId);
        ctx.fillStyle = rightSecs <= 6 ? '#DC2626' : '#8C6239';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`${gate.right.parcelName} ¥${gate.right.reward} · ${rightSecs}s`, 335, 182, 140);
      }

      // Divider between the two doors
      ctx.strokeStyle = 'rgba(74, 44, 24, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(187.5, 156);
      ctx.lineTo(187.5, 184);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      const singleGate = !gate.left || !gate.right;
      ctx.fillText(
        singleGate ? '最后一单 · 走对应车道送达' : '左右变道送货 · 中间跳过',
        187.5,
        193
      );
      ctx.restore();
    }

    // --- 2-second doorstep performance: the parcel reaches a real person ---
    if (this.doorstep) {
      const d = this.doorstep;
      const appear = Math.min(1, (2.6 - d.timer) * 4);
      const fade = Math.min(1, d.timer * 2.2);
      const alpha = Math.max(0, Math.min(appear, fade));
      const yLift = (1 - appear) * 10;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(0, yLift);

      ResourceManager.drawCreamPanel(ctx, 24, 146, 327, 58, 14);
      // Customer standing at the doorway
      ResourceManager.drawNeighborCharacter(ctx, 60, 206, d.customerId, 1.0, true, this.animTime);

      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(d.name, 88, 164);
      ctx.fillStyle = '#6B4226';
      ctx.font = '11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(d.line, 88, 184);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`+¥${d.payout}`, 338, 164);
      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 8px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(d.door ? `${d.door} · 已签收` : '已签收', 338, 196);
      ctx.restore();
    }

    ctx.save();
    ctx.textBaseline = 'middle';

    // --- Bottom Controls matching Reference Image 5 ---
    // Bottom-left: Tactile Brake button ("刹车")
    ctx.fillStyle = this.driving.isBraking ? '#F87171' : '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(56, 575, 31, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('刹车', 56, 575);

    // Bottom-right: Big Circular Horn Button ("喇叭") with radial cooldown arc!
    const hx = 318;
    const hy = 565;
    ctx.fillStyle = 'rgba(74, 44, 24, 0.35)';
    ctx.beginPath();
    ctx.arc(hx, hy + 4, 38, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = this.hornCooldown > 0 ? '#94A3B8' : '#ECE2D0';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(hx, hy, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner tactile ring
    ctx.fillStyle = this.hornCooldown > 0 ? '#CBD5E1' : '#FFFDF7';
    ctx.beginPath();
    ctx.arc(hx, hy, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cooldown / Ready yellow arc around horn
    const readyRatio = this.hornCooldown > 0 ? 1 - this.hornCooldown / this.maxHornCooldown : 1;
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(hx, hy, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * readyRatio);
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('喇叭', hx, hy + 1);

    // Bottom-center: Acceleration Bar ("加速")
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.strokeText(this.driving.isAccelerating ? '极速俯冲中!' : '长按加速 · 左右划切道', 187.5, 613);
    ctx.fillStyle = '#FFFDF5';
    ctx.fillText(this.driving.isAccelerating ? '极速俯冲中!' : '长按加速 · 左右划切道', 187.5, 613);

    const barW = 166;
    const barH = 16;
    const bx = 187.5 - barW / 2;
    const by = 626;
    ctx.fillStyle = 'rgba(42, 26, 16, 0.78)';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, barW, barH, 8);
    ctx.fill();
    ctx.stroke();

    const speedRatio = Math.max(0.15, Math.min(1, (this.driving.speed - 70) / 260));
    const barGrad = ctx.createLinearGradient(bx, 0, bx + barW, 0);
    barGrad.addColorStop(0, '#FACC15');
    barGrad.addColorStop(1, '#FB923C');
    ctx.fillStyle = barGrad;
    ctx.beginPath();
    ctx.roundRect(bx + 2, by + 2, (barW - 4) * speedRatio, barH - 4, 6);
    ctx.fill();

    // Bullet-time Pickup Popup Modal
    if (this.pendingPickup.active) {
      ctx.fillStyle = 'rgba(42, 26, 16, 0.45)';
      ctx.fillRect(0, 0, 375, 667);

      ResourceManager.drawCreamPanel(ctx, 42, 232, 291, 174, 18);
      ctx.fillStyle = '#B45309';
      ctx.font = 'bold 17px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🙋 街坊招手顺路寄件！', 187.5, 268);

      ctx.fillStyle = INK;
      ctx.font = '14px sans-serif';
      ctx.fillText(`顺路捎带新包裹，立即获得 +¥${this.pendingPickup.reward} & +2.0s`, 187.5, 304);

      ResourceManager.drawCandyButton(ctx, 60, 340, 122, 44, '顺路接下', 'green', 15, false);
      ResourceManager.drawCandyButton(ctx, 193, 340, 122, 44, '跳过', 'cream', 15, false);
    }

    ctx.restore();
  }

  /**
   * 2.5D Protagonist Electric Scooter & Courier Rendering Pipeline inside GameCore.ts.
   * Uses high-luminance bright yellow (#FFE833), crisp ink outlines (#3A2111),
   * luminous road separation halo, squash-and-stretch deformation, and path-drawn fluttering scarf.
   */
  private renderProtagonist25D(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    vehicle: VehicleUpgrade,
    packedParcels: ParcelInstance[]
  ): void {
    const outline = '#3A2111';
    const time = this.animTime;
    const isAccel = this.driving.isAccelerating;
    const isBrake = this.driving.isBraking;
    const leanAngle = this.driving.leanAngle;
    const swayOffset = this.driving.swayOffset;
    const hornWaveProgress = this.driving.hornWaveProgress;

    // High-luminance bright yellow hero palette (default v0 & rider signature helmet/accents)
    const brightYellow = vehicle.id === 'v0' ? '#FFE833' : vehicle.color;
    const yellowShadow = vehicle.id === 'v0' ? '#D99B00' : 'rgba(58, 33, 17, 0.25)';
    const accentColor = vehicle.accentColor;

    // Dynamic squash & stretch deformation reacting to throttle, braking & turning
    const speedFactor = isAccel ? 1.65 : isBrake ? 0.45 : 1.0;
    const rumbleFreq = isAccel ? 36 : isBrake ? 14 : 24;
    const rumbleY = Math.sin(time * rumbleFreq) * (isAccel ? 1.5 : 0.9);
    const turnLift = -Math.abs(leanAngle) * 11;

    let squashX = 1.0;
    let squashY = 1.0;
    if (isAccel) {
      const pulse = Math.sin(time * 24) * 0.018;
      squashX = 0.94 - pulse;
      squashY = 1.07 + pulse;
    } else if (isBrake) {
      squashX = 1.08;
      squashY = 0.92;
    } else {
      const turnSquash = Math.abs(leanAngle) * 0.14;
      squashX = 1 + turnSquash * 0.4;
      squashY = 1 - turnSquash * 0.35;
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (this.collisionPenalty.active && Math.floor(time * 18) % 2 === 0) {
      ctx.globalAlpha = 0.62;
    }

    // 1. High-Contrast Luminous Spotlight & Forward Headlight Beam (separates hero from road)
    const contrastHalo = ctx.createRadialGradient(0, 8, 8, 0, 8, 70);
    if (this.collisionPenalty.active) {
      contrastHalo.addColorStop(0, 'rgba(239, 68, 68, 0.48)');
      contrastHalo.addColorStop(0.6, 'rgba(239, 68, 68, 0.16)');
      contrastHalo.addColorStop(1, 'rgba(239, 68, 68, 0)');
    } else {
      contrastHalo.addColorStop(0, isAccel ? 'rgba(255, 240, 90, 0.52)' : 'rgba(255, 244, 145, 0.36)');
      contrastHalo.addColorStop(0.55, 'rgba(255, 232, 51, 0.14)');
      contrastHalo.addColorStop(1, 'rgba(255, 232, 51, 0)');
    }
    ctx.fillStyle = contrastHalo;
    ctx.beginPath();
    ctx.ellipse(0, 12, 66, 36, 0, 0, Math.PI * 2);
    ctx.fill();

    const beamGrad = ctx.createLinearGradient(0, -12, 0, -118);
    beamGrad.addColorStop(0, 'rgba(255, 250, 200, 0.4)');
    beamGrad.addColorStop(1, 'rgba(255, 250, 200, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(-12, -16);
    ctx.lineTo(-44, -116);
    ctx.lineTo(44, -116);
    ctx.lineTo(12, -16);
    ctx.closePath();
    ctx.fill();

    // Expanding cel-shaded horn rings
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
    ctx.fillStyle = 'rgba(42, 24, 12, 0.4)';
    ctx.beginPath();
    ctx.ellipse(0, 36, 34 * squashX, 11.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Braking skid marks
    if (isBrake) {
      ctx.strokeStyle = 'rgba(42, 24, 12, 0.45)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-4, 34);
      ctx.lineTo(-6, 62);
      ctx.moveTo(4, 34);
      ctx.lineTo(6, 62);
      ctx.stroke();
    }

    // Acceleration speed lines & cel exhaust flame
    if (isAccel) {
      ctx.strokeStyle = 'rgba(255, 253, 224, 0.9)';
      ctx.lineWidth = 3.2;
      for (let i = -1; i <= 1; i += 2) {
        const flicker = Math.sin(time * 40 + i) * 7;
        ctx.beginPath();
        ctx.moveTo(i * 22, 26);
        ctx.lineTo(i * 27, 64 + flicker);
        ctx.stroke();
      }
      ctx.fillStyle = '#FF6B1A';
      ctx.strokeStyle = outline;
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

    // Apply banking lean, suspension vibration & squash-stretch
    ctx.translate(0, rumbleY + turnLift);
    ctx.rotate(leanAngle);
    ctx.scale(squashX, squashY);

    // 2. 2.5D Electric Scooter Hull (High-Luminance Bright Yellow)
    this.drawScooter25D(ctx, vehicle.id, brightYellow, yellowShadow, accentColor, isAccel, isBrake, time, outline);

    // 3. 2.5D Courier Rider + Path-Drawn Fluttering Scarf
    this.drawCourierRider25D(ctx, accentColor, leanAngle, speedFactor, time, outline);

    // 4. 2.5D Swaying Parcel Cargo Stack (reflects dynamically remaining delivered packages!)
    const activeLuggage = this.remainingParcels.length > 0 ? this.remainingParcels : packedParcels;
    this.drawCargoTower25D(ctx, swayOffset, activeLuggage, outline);

    ctx.restore();
  }

  private drawScooter25D(
    ctx: CanvasRenderingContext2D,
    vehicleId: string,
    bodyColor: string,
    shadeColor: string,
    accentColor: string,
    isAccel: boolean,
    isBrake: boolean,
    time: number,
    outline: string
  ): void {
    // Vehicle Upgrade v1 / v3: Aerodynamic Transparent Windshield Screen atop front
    if (vehicleId === 'v1' || vehicleId === 'v3') {
      ctx.fillStyle = 'rgba(186, 230, 253, 0.48)';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-21, -36, 42, 18, 5);
      ctx.fill();
      ctx.stroke();
      // Chrome mounting pillars
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-15, -18);
      ctx.lineTo(-15, -28);
      ctx.moveTo(15, -18);
      ctx.lineTo(15, -28);
      ctx.stroke();
      // Glass highlight streak
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-11, -32);
      ctx.lineTo(8, -21);
      ctx.stroke();
    }

    // Front shield wing visible past rider's knees (creates 2.5D depth)
    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.roundRect(-24, -18, 48, 22, 11);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.fillRect(-20, -17, 14, 18);
    ctx.restore();
    ctx.stroke();

    // Amber turn signals
    ctx.fillStyle = '#FF7A1A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-20, -9, 3.8, 0, Math.PI * 2);
    ctx.arc(20, -9, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Spinning rear tire treads
    ctx.fillStyle = '#252730';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.roundRect(-9, 17, 18, 22, 7);
    ctx.fill();
    ctx.save();
    ctx.clip();
    const treadPhase = (time * (isAccel ? 28 : isBrake ? 6 : 16)) % 1;
    ctx.fillStyle = '#4B505E';
    for (let k = -1; k < 4; k++) {
      ctx.fillRect(-9, 17 + (k + treadPhase) * 7, 18, 2.5);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(-9, 17, 18, 22, 7);
    ctx.stroke();

    // Vehicle Upgrade v2 / v3: Heavy-duty rear spring shock absorber coils flanking rear tire
    if (vehicleId === 'v2' || vehicleId === 'v3') {
      for (const sx of [-14, 14]) {
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(sx, 14);
        ctx.lineTo(sx, 32);
        ctx.stroke();
        // Coiled yellow spring
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 2.4;
        for (let sp = 0; sp < 4; sp++) {
          ctx.beginPath();
          ctx.moveTo(sx - 3, 16 + sp * 3.8);
          ctx.lineTo(sx + 3, 18 + sp * 3.8);
          ctx.stroke();
        }
      }
    }

    // Side footboards
    ctx.fillStyle = '#4A4E5A';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-27, 8, 9, 7, 3);
    ctx.roundRect(18, 8, 9, 7, 3);
    ctx.fill();
    ctx.stroke();

    // Higher-tier side panniers
    if (vehicleId === 'v2' || vehicleId === 'v3') {
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.roundRect(-27, 1, 9, 17, 4);
      ctx.roundRect(18, 1, 9, 17, 4);
      ctx.fill();
      ctx.stroke();
    }

    // Vehicle Upgrade v3: Carbon Racing Spoiler Wings extending on left & right rear
    if (vehicleId === 'v3') {
      ctx.fillStyle = '#1E293B';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      // Left wing
      ctx.moveTo(-23, 1);
      ctx.lineTo(-37, -7);
      ctx.lineTo(-35, 3);
      ctx.lineTo(-23, 8);
      ctx.closePath();
      // Right wing
      ctx.moveTo(23, 1);
      ctx.lineTo(37, -7);
      ctx.lineTo(35, 3);
      ctx.lineTo(23, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Outer cream rim halo + sculpted bright-yellow rear hull
    ctx.strokeStyle = 'rgba(255, 253, 240, 0.72)';
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.roundRect(-23, -3, 46, 27, 13);
    ctx.stroke();

    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.roundRect(-23, -3, 46, 27, 13);
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = shadeColor;
    ctx.fillRect(-23, 13, 46, 12);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.beginPath();
    ctx.roundRect(-18, -0.5, 24, 5.5, 3);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = outline;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.roundRect(-23, -3, 46, 27, 13);
    ctx.stroke();

    // License plate & tail lamp
    ctx.fillStyle = '#E0F2FE';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-7, 20, 14, 7, 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isBrake ? '#FF3B30' : '#E11D48';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-9, 11, 18, 7, 3.5);
    ctx.fill();
    ctx.stroke();

    if (isBrake) {
      ctx.fillStyle = 'rgba(255, 59, 48, 0.42)';
      ctx.beginPath();
      ctx.arc(0, 14, 24, 0, Math.PI * 2);
      ctx.fill();
    }

    // Vehicle Upgrade v3: Dual Chrome Exhausts with Nitro Boost Flame
    if (vehicleId === 'v3') {
      for (const ex of [-15, 15]) {
        ctx.fillStyle = '#64748B';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(ex - 3, 26, 6, 8, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(ex - 2, 31, 4, 3);

        if (isAccel) {
          const flH = 7 + Math.random() * 8;
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.moveTo(ex - 2, 34);
          ctx.lineTo(ex, 34 + flH * 0.55);
          ctx.lineTo(ex + 2, 34);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#FF7D45';
          ctx.beginPath();
          ctx.moveTo(ex - 3, 34);
          ctx.lineTo(ex, 34 + flH);
          ctx.lineTo(ex + 3, 34);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }

  private drawCourierRider25D(
    ctx: CanvasRenderingContext2D,
    accentColor: string,
    leanAngle: number,
    speedFactor: number,
    time: number,
    outline: string
  ): void {
    ctx.save();
    ctx.translate(0, -14);

    // Handlebars & round rearview mirrors
    ctx.strokeStyle = outline;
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

    // Denim jeans & orange sneakers
    ctx.fillStyle = '#3B6D9C';
    ctx.strokeStyle = outline;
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

    // White tee sleeves
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.roundRect(-21, -16, 9, 11, 4.5);
    ctx.roundRect(12, -16, 9, 11, 4.5);
    ctx.fill();
    ctx.stroke();

    // Courier vest with bright-yellow upper shoulder yoke & reflective band
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.roundRect(-16, -20, 32, 24, 9);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#FFE833';
    ctx.fillRect(-16, -20, 32, 8);
    ctx.fillStyle = '#FFFDF2';
    ctx.fillRect(-12, -6, 24, 3.5);
    ctx.restore();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.roundRect(-16, -20, 32, 24, 9);
    ctx.stroke();

    // Dynamic Path-Drawn Fluttering Scarf (Bezier wave propagation + lateral inertia!)
    const scarfDir: -1 | 1 = leanAngle <= 0 ? 1 : -1;
    const lateralLag = -this.playerPos.velocityX * 7.5 - leanAngle * 38;
    this.drawDynamicScarfPath(ctx, 0, -18, time, speedFactor, scarfDir, lateralLag, outline);

    // High-Luminance Bright Yellow Helmet (#FFE833) with contrast rim & goggles
    const headShiftX = Math.max(-3.8, Math.min(3.8, leanAngle * 15));
    ctx.save();
    ctx.translate(headShiftX, -31);

    // Bright outer rim aura around helmet for instant background separation
    ctx.strokeStyle = 'rgba(255, 253, 240, 0.78)';
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#FFE833';
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(217, 130, 0, 0.28)';
    ctx.beginPath();
    ctx.arc(5, 6, 19, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFDF2';
    ctx.fillRect(-6, -19, 12, 26);
    ctx.fillStyle = '#FF5722';
    ctx.fillRect(-2.5, -19, 5, 25);
    ctx.fillRect(-13.5, -16, 3.5, 19);
    ctx.fillRect(10, -16, 3.5, 19);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.ellipse(-8.5, -9, 5.4, 2.8, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = outline;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.stroke();

    // Pushed-up retro cyan goggles
    ctx.fillStyle = '#38BDF8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-14, -7, 12, 7.5, 3.5);
    ctx.roundRect(2, -7, 12, 7.5, 3.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.fillRect(-11, -5.5, 5, 2);
    ctx.fillRect(5, -5.5, 5, 2);

    ctx.restore(); // helmet
    ctx.restore(); // rider
  }

  /**
   * Explicit Canvas Bezier-Path Fluttering Scarf Renderer inside GameCore.ts.
   * Dynamically curves and elongates with courier speed, boost, and steering inertia.
   */
  private drawDynamicScarfPath(
    ctx: CanvasRenderingContext2D,
    neckX: number,
    neckY: number,
    time: number,
    speedFactor: number,
    dir: -1 | 1,
    lateralLag: number,
    outline: string
  ): void {
    ctx.save();
    ctx.translate(neckX, neckY);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const freq = 6.0 + speedFactor * 9.5;
    const len = (24 + speedFactor * 20) * dir;
    const amp = 3.6 + speedFactor * 4.2;

    const drawRibbonBezier = (
      rLen: number,
      wStart: number,
      wEnd: number,
      phase: number,
      ySlope: number,
      baseFill: string,
      withTrim: boolean
    ) => {
      const w1 = Math.sin(time * freq + phase) * amp * 0.6;
      const w2 = Math.sin(time * freq - 1.9 + phase) * amp;
      const w3 = Math.sin(time * freq - 3.6 + phase) * amp * 1.18 + Math.cos(time * freq * 1.5) * 1.6;

      const x1 = rLen * 0.35 + lateralLag * 0.3;
      const x2 = rLen * 0.72 + lateralLag * 0.65;
      const x3 = rLen + lateralLag;

      const y1 = ySlope * 0.3 + w1;
      const y2 = ySlope * 0.68 + w2;
      const y3 = ySlope + w3;

      ctx.beginPath();
      ctx.moveTo(0, -wStart * 0.5);
      ctx.bezierCurveTo(x1, y1 - wStart * 0.45, x2, y2 - wEnd * 0.55, x3, y3 - wEnd * 0.5);
      ctx.quadraticCurveTo(x3 + dir * 3, y3, x3, y3 + wEnd * 0.5);
      ctx.bezierCurveTo(x2, y2 + wEnd * 0.55, x1, y1 + wStart * 0.45, 0, wStart * 0.5);
      ctx.closePath();

      ctx.fillStyle = baseFill;
      ctx.fill();

      if (withTrim) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = '#FFE833';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(0, -wStart * 0.5 + 2.2);
        ctx.bezierCurveTo(x1, y1 - wStart * 0.45 + 2.2, x2, y2 - wEnd * 0.55 + 2.2, x3, y3 - wEnd * 0.5 + 2.2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.3;
      ctx.stroke();
    };

    // Secondary under-ribbon + primary vibrant flame ribbon
    drawRibbonBezier(len * 0.78, 8.5, 6.0, 1.4, 9 + speedFactor * 3, '#C9380C', false);
    drawRibbonBezier(len, 10.5, 7.2, 0, 4 - speedFactor * 2, '#FF4D1A', true);

    // Wrapped neck collar with bright yellow top edge
    ctx.fillStyle = '#FF4D1A';
    ctx.beginPath();
    ctx.roundRect(-14, -4.5, 28, 9.5, 5);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(58, 33, 17, 0.22)';
    ctx.fillRect(-14, 1, 28, 5);
    ctx.fillStyle = '#FFE833';
    ctx.fillRect(-10, -4.5, 20, 2.4);
    ctx.restore();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-14, -4.5, 28, 9.5, 5);
    ctx.stroke();

    ctx.fillStyle = '#FF4D1A';
    ctx.beginPath();
    ctx.arc(dir * 5, 0.5, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private drawCargoTower25D(
    ctx: CanvasRenderingContext2D,
    swayOffset: number,
    packedParcels: ParcelInstance[],
    outline: string
  ): void {
    const stack = this.getTowerStack(packedParcels);
    const risk = this.towerRisk;
    const strap = this.strapBound;
    const drop = this.towerDrop;
    const mood: ParcelFaceMood = risk > 0.62 ? 'scared' : risk > 0.3 ? 'worried' : 'happy';
    const sway = this.towerSway || swayOffset;

    const palettes: Record<ParcelType, { top: string; front: string }> = {
      normal: { top: '#F3D3A4', front: '#C99A62' },
      fresh: { top: '#BFE4FA', front: '#5DAEE8' },
      fragile: { top: '#F9B6C4', front: '#E86A7A' },
      long: { top: '#E0B27C', front: '#A9743F' },
      fan: { top: '#D7DEE8', front: '#8FA1B5' },
    };

    ctx.save();
    ctx.translate(sway * 0.45, -15);
    ctx.rotate((sway * 0.65 * Math.PI) / 180);
    const cargoFlex = Math.min(0.075, Math.abs(sway) * 0.0045);
    ctx.scale(1 + cargoFlex, 1 - cargoFlex * 0.5);

    // Rear rack base plate (box upgrades b2 / b3)
    if (this.currentBoxId === 'b2' || this.currentBoxId === 'b3') {
      ctx.fillStyle = '#94A3B8';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.fillRect(-24, 8, 48, 5);
      ctx.strokeRect(-24, 8, 48, 5);
      if (this.currentBoxId === 'b3') {
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(-22, 9, 44, 2);
      }
    }

    let yCursor = 0;
    let topCX = 0;

    if (stack.length === 0) {
      ctx.restore();
      return;
    }

    for (let i = 0; i < stack.length; i++) {
      const parcel = stack[i];
      const pal = palettes[parcel.type];
      const bw = 30 + (parcel.w - 1) * 7;
      const bh = 12 + (parcel.h - 1) * 7;
      const tierWhip = sway * (0.12 + i * 0.16);
      const jitterX = Math.sin(i * 2.3) * 3;
      const shake = risk > 0.5 ? Math.sin(this.animTime * 42 + i * 1.7) * (0.6 + risk * 2.4) : 0;
      const bx = -bw / 2 + jitterX + tierWhip + shake;
      const by = -yCursor - bh;
      topCX = bx + bw / 2;

      ctx.save();
      ctx.translate(topCX, by + bh / 2);
      ctx.rotate(
        (i % 2 === 0 ? 1 : -1) * 0.05 + (sway * (0.28 + i * 0.14) * Math.PI) / 180
      );
      spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 3.5, pal.top, pal.front, 2.1);

      // Glossy top edge
      ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.fillRect(-bw / 2 + 2, -bh / 2 + 1.4, bw - 4, 2.6);

      // Live parcel face: worry grows with tower instability
      ResourceManager.drawParcelFace(
        ctx,
        0,
        -0.5,
        Math.min(bw * 0.72, bh * 1.05),
        mood,
        outline
      );
      ctx.restore();

      yCursor += bh + 1.5;
    }

    // Bungee strap (one per run): visible cord + "已绑" tag when bound, loose cord when not
    if (strap) {
      ctx.strokeStyle = '#2F6843';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-16, 9);
      ctx.lineTo(-13 + topCX * 0.55, -yCursor + 2);
      ctx.moveTo(16, 9);
      ctx.lineTo(13 + topCX * 0.55, -yCursor + 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(47, 104, 67, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-(30 + topCX * 0.2) / 2, -yCursor * 0.5);
      ctx.lineTo((30 + topCX * 0.2) / 2, -yCursor * 0.5);
      ctx.stroke();

      ctx.fillStyle = '#16A34A';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-14, -yCursor - 9, 28, 8, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 6px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('已绑', 0, -yCursor - 4.6);
    }

    // Stability pips (塔稳) floating above the tower
    const gaugeY = -yCursor - (strap ? 20 : 15);
    const gaugeW = 32;
    const filled = Math.round(risk * 3);
    ctx.fillStyle = 'rgba(42, 26, 16, 0.6)';
    ctx.beginPath();
    ctx.roundRect(topCX - gaugeW / 2 - 2, gaugeY - 3, gaugeW + 4, 7.5, 3.5);
    ctx.fill();
    for (let s = 0; s < 3; s++) {
      const on = s < Math.max(1, 3 - filled);
      const segColor = risk > 0.62 ? '#DC2626' : risk > 0.3 ? '#F59E0B' : '#22C55E';
      ctx.fillStyle = on ? segColor : 'rgba(255, 253, 245, 0.25)';
      ctx.beginPath();
      ctx.roundRect(topCX - gaugeW / 2 + s * 10.5, gaugeY - 1, 9, 4, 2);
      ctx.fill();
    }

    // Danger "!" bubble when the tower is about to lose a parcel
    if (risk > 0.72 && !drop) {
      const pulse = 0.75 + Math.sin(this.animTime * 12) * 0.25;
      ctx.globalAlpha = pulse;
      ctx.fillStyle = '#DC2626';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(topCX + 20, gaugeY + 1, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', topCX + 20, gaugeY + 1.5);
      ctx.globalAlpha = 1;
    }

    // Slipping parcel: teeter inside the catch window, then tumble away
    if (drop) {
      const t = 1 - drop.timer / TOWER_PHYSICS.slipDuration;
      const catchable = drop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      const pal = palettes[drop.parcel.type];
      const bw = 30 + (drop.parcel.w - 1) * 7;
      const bh = 12 + (drop.parcel.h - 1) * 7;
      const teeter = Math.min(0.5, t) * drop.side * 0.9;
      const fallT = Math.max(0, t - 0.42);
      const dx = drop.side * (catchable ? Math.sin(t * 28) * 3 : fallT * 46);
      const dy = catchable ? 0 : fallT * fallT * 190;

      ctx.save();
      ctx.translate(topCX + dx, -yCursor - bh / 2 + dy);
      ctx.rotate(teeter + (catchable ? 0 : fallT * 2.4));
      spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 3.5, pal.top, pal.front, 2.1);
      ResourceManager.drawParcelFace(ctx, 0, 0, Math.min(bw * 0.7, bh), 'scared', outline);
      ctx.restore();

      if (catchable) {
        const pulse = 0.7 + Math.sin(this.animTime * 16) * 0.3;
        ctx.globalAlpha = pulse;
        ctx.fillStyle = '#FACC15';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(topCX - 26, -yCursor - bh - 18, 52, 14, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = INK;
        ctx.font = 'bold 8px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('点一下接住!', topCX, -yCursor - bh - 11);
        ctx.globalAlpha = 1;
      }
    }

    // Accessory a3: flashing amber strobe on the tower top
    if (this.currentAccessoryId === 'a3') {
      const poleTopY = -yCursor - 16;
      ctx.fillStyle = '#475569';
      ctx.fillRect(-2 + topCX * 0.7, poleTopY + 8, 4, 12);
      const strobeAlpha = 0.5 + Math.sin(this.animTime * 14) * 0.45;
      ctx.fillStyle = `rgba(245, 158, 11, ${strobeAlpha * 0.45})`;
      ctx.beginPath();
      ctx.arc(topCX * 0.7, poleTopY + 4, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F59E0B';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-5 + topCX * 0.7, poleTopY, 10, 9, 3);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  private renderPausedOverlay(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = 'rgba(42, 26, 16, 0.58)';
    ctx.fillRect(0, 0, 375, 667);

    ResourceManager.drawCreamPanel(ctx, 44, 190, 287, 280, 20);
    // Merged sound toggle (the pause button is the only control on the road HUD)
    ctx.fillStyle = '#FFF7E0';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(306, 208, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(platform.getMuted() ? '🔇' : '🔊', 306, 209);

    ctx.fillStyle = INK;
    ctx.font = 'bold 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('配送暂停中', 187.5, 232);

    ResourceManager.drawCandyButton(ctx, 68, 266, 239, 48, '继续派送', 'green', 16, false);
    ResourceManager.drawCandyButton(ctx, 68, 330, 239, 48, '重新装车', 'gold', 16, false);
    ResourceManager.drawCandyButton(ctx, 68, 394, 239, 48, '返回老街大厅', 'cream', 15, false);
  }

  private drawRatingStar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    filled: boolean
  ): void {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const radius = i % 2 === 0 ? r : r * 0.45;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(angle) * radius;
      const py = cy + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = filled ? '#FACC15' : '#FFF7E0';
    ctx.strokeStyle = filled ? INK : 'rgba(74, 44, 24, 0.45)';
    ctx.lineWidth = filled ? 2 : 1.5;
    ctx.fill();
    ctx.stroke();
    if (filled) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.arc(cx - r * 0.28, cy - r * 0.3, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private renderSummary(ctx: CanvasRenderingContext2D): void {
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);
    ctx.fillStyle = 'rgba(42, 26, 16, 0.55)';
    ctx.fillRect(0, 0, 375, 667);

    // Thermal Express Receipt Card ("热敏纸快递面单")
    const rx = 30;
    const ry = 62;
    const rw = 315;
    const rh = 382;

    ctx.save();
    ctx.fillStyle = 'rgba(42, 26, 16, 0.3)';
    ctx.fillRect(rx + 4, ry + 6, rw, rh);

    ctx.fillStyle = '#FFFDF7';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    // Jagged perforated receipt top edge
    for (let x = rx; x < rx + rw; x += 15) {
      ctx.lineTo(x + 7.5, ry + 6);
      ctx.lineTo(x + 15, ry);
    }
    ctx.lineTo(rx + rw, ry + rh);
    for (let x = rx + rw; x > rx; x -= 15) {
      ctx.lineTo(x - 7.5, ry + rh - 6);
      ctx.lineTo(x - 15, ry + rh);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Receipt Header
    ctx.fillStyle = INK;
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('快递电子结算面单', 187.5, ry + 36);

    ctx.fillStyle = '#8C6239';
    ctx.font = '11px monospace';
    ctx.fillText(`WAYBILL NO.${Date.now().toString().slice(-6)} · ${PHASE_CONFIGS[this.phase].name}`, 187.5, ry + 56);

    // Dashed tear line
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rx + 18, ry + 72);
    ctx.lineTo(rx + rw - 18, ry + 72);
    ctx.stroke();
    ctx.setLineDash([]);

    // Big Total Payout
    ctx.fillStyle = '#D97706';
    ctx.font = '900 36px sans-serif';
    ctx.fillText(`+¥${this.getRunTotal()}`, 187.5, ry + 112);

    // 超时评级：三颗星（准时评价）
    for (let i = 0; i < 3; i++) {
      this.drawRatingStar(ctx, 187.5 + (i - 1) * 25, ry + 132, 8, i < this.runRating);
    }

    ctx.fillStyle = '#6B4226';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(
      `送达 ${this.runDeliveries} 单 · 连击 ${this.maxCombo} · 塔高 ${this.towerMaxLayers} 件`,
      187.5,
      ry + 154
    );

    // Itemized Breakdown Rows
    const rows: [string, string][] = [
      ['基础运费收入', `¥${this.runFreightEarned}`],
      ['顺路/小费/防护奖', `¥${this.runTipEarned}`],
      ['连击速度倍率赏金', `¥${this.runComboBonus}`],
      ['装车填满率', `${Math.round(this.packingStats.fillRatio * 100)}%`],
    ];
    if (this.towerLostCount > 0 || this.runExpired > 0) {
      const bits: string[] = [];
      if (this.towerLostCount > 0) bits.push(`丢件 -¥${this.towerLostPenalty}`);
      if (this.runExpired > 0) bits.push(`超时 ${this.runExpired} 单`);
      rows.push(['丢件 / 超时', bits.join(' · ')]);
    }
    rows.push([`准时评价 ${this.runRatingLabel} 级`, `+¥${this.runRatingBonus}`]);

    const rowSpacing = rows.length > 5 ? 19 : 22;
    rows.forEach(([label, val], idx) => {
      const y = ry + 180 + idx * rowSpacing;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6B4226';
      ctx.font = '13px sans-serif';
      ctx.fillText(label, rx + 26, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = INK;
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(val, rx + rw - 26, y);
    });

    // Newly unlocked neighbor notice
    if (this.newlyUnlockedNames.length > 0) {
      ctx.fillStyle = '#DCFCE7';
      ctx.strokeStyle = '#16A34A';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(rx + 22, ry + 292, rw - 44, 30, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`🎉 解锁街坊图鉴：${this.newlyUnlockedNames.join('、')}`, 187.5, ry + 311);
    }

    // Barcode strip at receipt bottom
    ctx.fillStyle = INK;
    for (let bx = rx + 65; bx < rx + rw - 65; bx += 6) {
      ctx.fillRect(bx, ry + 332, bx % 12 === 0 ? 3 : 1.5, 22);
    }

    // Red Rubber Stamp ("准时达" / "单王认证")
    ctx.save();
    ctx.translate(299, ry + 96);
    ctx.rotate(-0.22);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.82)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(220, 38, 38, 0.85)';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${this.runRatingLabel} 级`, 0, 0);
    ctx.restore();

    ctx.restore();

    // Bottom Buttons
    if (!this.adBonusClaimed) {
      ResourceManager.drawCandyButton(ctx, 52, 458, 271, 46, '🎁 领额外顺路加倍小费 (+60%)', 'gold', 14, false);
    }
    ResourceManager.drawCandyButton(ctx, 44, 522, 158, 52, '再来一单', 'green', 17, false);
    ResourceManager.drawCandyButton(ctx, 212, 522, 119, 52, '回老街', 'cream', 16, false);
  }

  private renderGarage(ctx: CanvasRenderingContext2D): void {
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);
    ctx.fillStyle = 'rgba(35, 24, 17, 0.56)';
    ctx.fillRect(0, 0, 375, 667);

    // Back button (hitbox: 14..56 x 14..56)
    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    // Header Logistics Ticket ("改装工单")
    const hx = 62;
    const hy = 11;
    const hw = 299;
    const hh = 64;
    this.hudManager.drawLogisticsTicket(ctx, hx, hy, hw, hh, '#FF6B1A', 18, hy + 18);

    ctx.save();
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('GARAGE WAYBILL · 车库改装调度单', hx + 9, hy + 9);
    this.hudManager.drawMiniBarcode(ctx, hx + hw - 34, hy + 4.5, 9, 'rgba(255, 253, 245, 0.9)');

    ctx.fillStyle = INK;
    ctx.font = 'bold 17px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('老街车库 · 装备升级', hx + 10, hy + 36);

    const activeVehicle = VEHICLE_UPGRADES.find((v) => v.id === this.currentVehicleId) ?? VEHICLE_UPGRADES[0];
    const activeBox = BOX_UPGRADES.find((b) => b.id === this.currentBoxId) ?? BOX_UPGRADES[0];
    ctx.fillStyle = '#78553A';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`当前: ${activeVehicle.name} · ${activeBox.cols}×${activeBox.rows}格`, hx + 10, hy + 54);

    // Balance stamp inside header ticket
    ctx.fillStyle = '#FEF08A';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(hx + hw - 96, hy + 25, 86, 30, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#92400E';
    ctx.font = '900 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`🪙 ${this.coins}`, hx + hw - 53, hy + 40);

    // 3 Logistics Ticket Category Tabs (exact hitboxes at y: 88..126)
    const tabs: { key: GarageTab; label: string; tag: string }[] = [
      { key: 'box', label: '货箱扩容', tag: 'BOX' },
      { key: 'vehicle', label: '座驾改装', tag: 'FLEET' },
      { key: 'accessory', label: '保温防撞', tag: 'GEAR' },
    ];
    tabs.forEach((t, i) => {
      const tx = 20 + i * 112;
      const active = this.garageTab === t.key;
      this.hudManager.drawLogisticsTicket(
        ctx,
        tx,
        88,
        108,
        36,
        active ? '#FF6B1A' : '#D6C7AE',
        11
      );
      if (active) {
        ctx.fillStyle = '#FEF3C7';
        ctx.fillRect(tx + 3, 100, 102, 20);
      }
      ctx.fillStyle = active ? '#FFFDF5' : '#57534E';
      ctx.font = 'bold 7.5px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(t.tag, tx + 7, 93.5);
      this.hudManager.drawMiniBarcode(
        ctx,
        tx + 76,
        90.5,
        6,
        active ? 'rgba(255, 253, 245, 0.9)' : 'rgba(87, 83, 78, 0.55)'
      );

      ctx.fillStyle = active ? INK : '#6B4F35';
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(active ? `● ${t.label}` : t.label, tx + 54, 112);
    });

    interface GarageTicketItem {
      id: string;
      name: string;
      desc: string;
      price: number;
      equipped: boolean;
      unlocked: boolean;
      categoryTag: string;
      specText: string;
      swatchColor?: string;
      swatchAccent?: string;
    }

    const items: GarageTicketItem[] =
      this.garageTab === 'box'
        ? BOX_UPGRADES.map((b) => ({
            id: b.id,
            name: b.name,
            desc: b.desc,
            price: b.price,
            equipped: this.currentBoxId === b.id,
            unlocked: this.unlockedBoxes.includes(b.id),
            categoryTag: 'CARGO BOX',
            specText: `容积 ${b.cols * b.rows}格`,
          }))
        : this.garageTab === 'vehicle'
        ? VEHICLE_UPGRADES.map((v) => ({
            id: v.id,
            name: v.name,
            desc: v.desc,
            price: v.price,
            equipped: this.currentVehicleId === v.id,
            unlocked: this.unlockedVehicles.includes(v.id),
            categoryTag: 'E-SCOOTER',
            specText: `极速 ×${v.speedMult.toFixed(2)}`,
            swatchColor: v.color,
            swatchAccent: v.accentColor,
          }))
        : ACCESSORY_UPGRADES.map((a) => ({
            id: a.id,
            name: a.name,
            desc: a.desc,
            price: a.price,
            equipped: this.currentAccessoryId === a.id,
            unlocked: this.unlockedAccessories.includes(a.id),
            categoryTag: 'KIT GEAR',
            specText: a.freshBonusSec > 0 ? `保鲜+${a.freshBonusSec}s` : `鸣笛${a.hornCooldown.toFixed(1)}s`,
          }));

    // 4 Upgrade Logistics Ticket Cards (exact hitboxes: x: 20..355, y: iy..iy+98)
    items.forEach((item, idx) => {
      const iy = 144 + idx * 112;
      const affordable = this.coins >= item.price;
      const headerCol = item.equipped
        ? '#16A34A'
        : item.unlocked
        ? '#FACC15'
        : affordable
        ? '#FF6B1A'
        : '#94A3B8';
      const darkHeaderText = item.unlocked && !item.equipped;

      this.hudManager.drawLogisticsTicket(ctx, 20, iy, 335, 98, headerCol, 21, iy + 21);

      // Header strip text + spec tag + barcode
      ctx.fillStyle = darkHeaderText ? INK : '#FFFDF5';
      ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`UNIT #0${idx + 1} · ${item.categoryTag}`, 30, iy + 10.5);

      ctx.textAlign = 'right';
      ctx.fillText(item.specText, 314, iy + 10.5);
      this.hudManager.drawMiniBarcode(
        ctx,
        320,
        iy + 6,
        9,
        darkHeaderText ? INK : 'rgba(255, 253, 245, 0.9)'
      );

      // Vertical perforated tear line separating manifest from dispatch stub
      const stubX = 244;
      ctx.save();
      ctx.setLineDash([3.5, 3]);
      ctx.strokeStyle = 'rgba(35, 24, 17, 0.32)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(stubX, iy + 26);
      ctx.lineTo(stubX, iy + 92);
      ctx.stroke();
      ctx.restore();

      // Left Manifest Body: Title + optional Vehicle Paint Swatch + Wrapped Description
      let titleX = 32;
      if (item.swatchColor) {
        ctx.fillStyle = item.swatchColor;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(32, iy + 30, 16, 16, 4);
        ctx.fill();
        ctx.stroke();
        if (item.swatchAccent) {
          ctx.fillStyle = item.swatchAccent;
          ctx.fillRect(35, iy + 40, 10, 4);
        }
        titleX = 54;
      }

      ctx.fillStyle = INK;
      ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(item.name, titleX, iy + 38);

      ctx.fillStyle = '#6B4F35';
      ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      const line1 = item.desc.slice(0, 15);
      const line2 = item.desc.slice(15);
      ctx.fillText(line1, 32, iy + 61);
      if (line2) {
        ctx.fillText(line2, 32, iy + 78);
      }

      // Right Tear-Off Dispatch Stamp Action Badge
      const sx = 252;
      const sy = iy + 32;
      const sw = 91;
      const sh = 50;
      const stampFill = item.equipped
        ? '#DCFCE7'
        : item.unlocked
        ? '#FEF9C3'
        : affordable
        ? '#FACC15'
        : '#E5E7EB';
      const stampBorder = item.equipped ? '#15803D' : INK;
      const stampMainColor = item.equipped ? '#15803D' : affordable || item.unlocked ? INK : '#6B7280';

      ctx.fillStyle = 'rgba(35, 24, 17, 0.22)';
      ctx.beginPath();
      ctx.roundRect(sx + 2, sy + 2.5, sw, sh, 6);
      ctx.fill();

      ctx.fillStyle = stampFill;
      ctx.strokeStyle = stampBorder;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, 6);
      ctx.fill();
      ctx.stroke();

      const mainLabel = item.equipped ? '✓ 已装备' : item.unlocked ? '切换装备' : `🪙 ${item.price}`;
      const subLabel = item.equipped
        ? 'ACTIVE'
        : item.unlocked
        ? 'EQUIP'
        : affordable
        ? '点击改装'
        : '金币不足';

      ctx.fillStyle = stampMainColor;
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(mainLabel, sx + sw / 2, sy + 18);

      ctx.fillStyle = item.equipped ? '#166534' : '#78553A';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(subLabel, sx + sw / 2, sy + 37);
    });

    ctx.restore();
  }

  private renderCodex(ctx: CanvasRenderingContext2D): void {
    // Parchment-cream illustrated character sheet matching Reference Image 3!
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, 375, 667);

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    ctx.fillStyle = INK;
    ctx.font = 'bold 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('这单真装不下了 - 街坊图鉴', 198, 34);

    // Two Category Tabs: 一期·市井老街坊 (4人) vs 二期·CBD新潮客 (4人)
    const tab0Active = this.codexPage === 0;
    const tab1Active = this.codexPage === 1;

    // Tab 0
    ctx.fillStyle = tab0Active ? '#FACC15' : '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(20, 56, 162, 28, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = tab0Active ? INK : '#78553A';
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(tab0Active ? '● 一期·市井老街坊' : '一期·市井老街坊', 101, 74);

    // Tab 1
    ctx.fillStyle = tab1Active ? '#FACC15' : '#FFFDF5';
    ctx.beginPath();
    ctx.roundRect(193, 56, 162, 28, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = tab1Active ? INK : '#78553A';
    ctx.fillText(tab1Active ? '● 二期·CBD新潮客' : '二期·CBD新潮客', 274, 74);

    // 2x2 Grid of Neighbors for current page
    const pageStart = this.codexPage * 4;
    const pageItems = this.neighbors.slice(pageStart, pageStart + 4);

    pageItems.forEach((n, localIdx) => {
      const idx = pageStart + localIdx;
      const col = localIdx % 2;
      const row = Math.floor(localIdx / 2);
      const cx = 20 + col * 172;
      const cy = 96 + row * 214;
      const unlocked = n.deliveries >= 2;
      const isSelected = this.codexSelectedIdx === idx;

      ResourceManager.drawCreamPanel(ctx, cx, cy, 163, 198, 14);

      if (isSelected) {
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(cx - 2, cy - 2, 167, 202, 15);
        ctx.stroke();
      }

      // Numbered Title Pill
      ctx.fillStyle = unlocked ? '#FEF08A' : '#E2E8F0';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(cx + 10, cy + 10, 143, 24, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = INK;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${idx + 1}. ${n.name}`, cx + 81.5, cy + 22);

      // Character Portrait
      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.38;
      ResourceManager.drawNeighborCharacter(ctx, cx + 81.5, cy + 114, n.id, 1.38, unlocked, this.animTime);
      ctx.restore();

      // Status / Delivery Count
      ctx.fillStyle = unlocked ? '#15803D' : '#64748B';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      const tier = n.deliveries >= 10 ? '金卡挚友' : n.deliveries >= 5 ? '老街铁粉' : unlocked ? '已解锁熟客' : `送达 ${n.deliveries}/2 解锁`;
      ctx.fillText(tier, cx + 81.5, cy + 166);

      ctx.fillStyle = '#8C6239';
      ctx.font = '10px sans-serif';
      ctx.fillText(`常点: ${n.favParcel}`, cx + 81.5, cy + 183);
    });

    // Selected Neighbor Bio Strip at Bottom
    if (this.codexSelectedIdx >= 0 && this.neighbors[this.codexSelectedIdx]) {
      const nb = this.neighbors[this.codexSelectedIdx];
      ResourceManager.drawCreamPanel(ctx, 20, 536, 335, 108, 14);
      ctx.fillStyle = INK;
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${nb.name} · ${nb.title} (${nb.tag})`, 36, 562);

      ctx.fillStyle = '#6B4226';
      ctx.font = '12px sans-serif';
      ctx.fillText(nb.bio.slice(0, 22), 36, 592);
      if (nb.bio.length > 22) ctx.fillText(nb.bio.slice(22), 36, 612);
    } else {
      ResourceManager.drawCandyButton(ctx, 72, 560, 231, 48, '继续跑单解锁更多熟客故事', 'gold', 15, false);
    }
  }

  private renderLeaderboard(ctx: CanvasRenderingContext2D): void {
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);
    ctx.fillStyle = 'rgba(42, 26, 16, 0.48)';
    ctx.fillRect(0, 0, 375, 667);

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    ctx.save();
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.strokeText('今日老街单王榜', 187.5, 34);
    ctx.fillStyle = '#FFFDF5';
    ctx.fillText('今日老街单王榜', 187.5, 34);
    ctx.restore();

    const entries = [
      { name: '闪电阿飞', title: '传奇单王', score: 1680, isMe: false },
      { name: '老街百事通', title: '金牌快递侠', score: 1120, isMe: false },
      { name: '你 (当前骑手)', title: getRiderTitle(this.totalDeliveries), score: this.bestReward, isMe: true },
      { name: '小电驴阿强', title: '顺路打包王', score: 620, isMe: false },
      { name: '新手菜鸟', title: '实习小骑手', score: 240, isMe: false },
    ].sort((a, b) => b.score - a.score);

    entries.forEach((e, idx) => {
      const y = 96 + idx * 82;
      ResourceManager.drawCreamPanel(ctx, 20, y, 335, 68, 14);
      if (e.isMe) {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
        ctx.beginPath();
        ctx.roundRect(22, y + 2, 331, 64, 12);
        ctx.fill();
      }

      ctx.fillStyle = idx === 0 ? '#D97706' : idx === 1 ? '#64748B' : idx === 2 ? '#B45309' : '#8C6239';
      ctx.font = '900 18px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`#${idx + 1}`, 36, y + 40);

      ctx.fillStyle = INK;
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(e.name, 78, y + 30);

      ctx.fillStyle = '#8C6239';
      ctx.font = '12px sans-serif';
      ctx.fillText(e.title, 78, y + 50);

      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 17px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`¥${e.score}`, 338, y + 40);
    });
  }
}

export const gameCore = new GameCore();
