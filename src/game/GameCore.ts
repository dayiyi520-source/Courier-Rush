/**
 * Pure GameCore State Machine & Canvas2D Renderer for 《这单真装不下了 / Courier Rush》.
 * Strictly zero DOM dependencies — renders 100% onto a single Canvas via PlatformAdapter.
 */

import { OffscreenCanvasSurface, platform, PointerEventData } from './PlatformAdapter';
import { ParcelFaceMood, ResourceManager } from './ResourceManager';
import { NpcActionMode } from './NpcRig';
import {
  ACCESSORY_UPGRADES,
  SCOOTER_SKINS,
  TOWER_SKINS,
  BOX_UPGRADES,
  DISTRICT_THEMES,
  DistrictPhase,
  FestivalId,
  DistrictThemeConfig,
  getComboMultiplier,
  getLevelConfig,
  getNeighborsForLevel,
  getRiderRank,
  getRiderTitle,
  INITIAL_NEIGHBORS,
  REWARDED_AD_UNIT_ID,
  LevelConfig,
  LevelTrafficProfile,
  NEIGHBOR_LINES,
  NEIGHBOR_UNLOCK_LEVEL,
  NeighborProfile,
  ObstacleHazardKind,
  PARCEL_NEEDS,
  PARCEL_PATIENCE,
  PARCEL_QUIPS,
  ParcelType,
  ParcelUrgency,
  PHASE_CONFIGS,
  RouteColor,
  PICKUP_MAX_SELECT,
  ROUTE_COLOR_NAMES,
  STRAP_TIME_COST,
  SuddenEventKind,
  TOWER_PHYSICS,
  URGENCY_PROFILES,
  VEHICLE_UPGRADES,
  VehicleUpgrade,
  WeatherType,
  WEATHER_MODIFIERS,
} from './GameConfig';
import { ParcelInstance, PackingStats, PackingSystem, PlacedParcel } from './PackingSystem';
import { getRemoteConfig, refreshRemoteConfig, track } from './Telemetry';
import { ChallengeMode, leaderboard, LeaderboardEntry, LeaderboardTab } from './Leaderboard';
import {
  getActiveFestival,
  getFestivalById,
  getFestivalRotationKey,
  getFestivalStatuses,
} from './Festivals';
import { PickupSystem } from './PickupSystem';
import { BoundingBox, DrivingSystem, HazardType } from './DrivingSystem';
import { spriteManager } from './SpriteManager';
import { GameParticleSystem } from './GameParticleSystem';

export type CoreGameState = 'LOBBY' | 'GARAGE' | 'PICKUP' | 'PACKING' | 'DRIVING' | 'GAMEOVER';

export type GameState =
  | CoreGameState
  | 'CODEX'
  | 'LEADERBOARD'
  | 'PAUSED'
  | 'LEVEL_MAP'
  | 'FESTIVAL_SELECT'
  | 'CHALLENGE';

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
  /** Patience only starts ticking once this order's gate is on screen. */
  patienceStarted?: boolean;
  maxPatience?: number;
  urgency?: ParcelUrgency;
  timeoutPenalty?: number;
  delivered: boolean;
  /** True while this parcel is teetering on the tower (cannot be delivered / re-targeted). */
  atRisk?: boolean;
  /** Pre-planned street side (0 = left lane, 2 = right lane) so countdown route guide matches gates. */
  plannedLane?: 0 | 2;
  /** Wave group (0 = front ~120m, 1 = mid ~260m, 2 = far ~400m). */
  waveIndex?: number;
  /** P1 cargo damage accumulated on this parcel (0-3). */
  damage?: number;
  broken?: boolean;
  compensation?: number;
}

export interface PackingFitResult {
  fits: boolean;
  reason?: 'OUT_OF_BOUNDS' | 'CELL_OCCUPIED' | 'INVALID_DIMENSIONS';
  occupiedCells: { gx: number; gy: number }[];
}

type GarageTab = 'box' | 'vehicle' | 'accessory' | 'skin' | 'tower';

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
    phase: DistrictPhase,
    weather: WeatherType = 'sunny',
    animTime: number = 0
  ): void {
    const bounds = this.getPerspectiveBounds(width);

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    this.drawSkyAndArchway(ctx, width, bounds.horizonY, phase, weather, animTime);
    this.drawSidewalks(ctx, width, height, bounds, phase, weather);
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
    phase: DistrictPhase,
    weather: WeatherType = 'sunny',
    animTime: number = 0
  ): void {
    const isNight = phase === 'phase2';

    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY + 26);
    if (weather === 'rainy') {
      if (isNight) {
        skyGrad.addColorStop(0, '#0F172A');
        skyGrad.addColorStop(0.6, '#1E293B');
        skyGrad.addColorStop(1, '#334155');
      } else {
        skyGrad.addColorStop(0, '#334155');
        skyGrad.addColorStop(0.55, '#64748B');
        skyGrad.addColorStop(1, '#CBD5E1');
      }
    } else if (weather === 'dusk') {
      if (isNight) {
        skyGrad.addColorStop(0, '#311042');
        skyGrad.addColorStop(0.55, '#9A3412');
        skyGrad.addColorStop(1, '#FDBA74');
      } else {
        skyGrad.addColorStop(0, '#6D28D9');
        skyGrad.addColorStop(0.5, '#EA580C');
        skyGrad.addColorStop(1, '#FDE047');
      }
    } else if (weather === 'gale') {
      if (isNight) {
        skyGrad.addColorStop(0, '#0F172A');
        skyGrad.addColorStop(0.6, '#134E4A');
        skyGrad.addColorStop(1, '#FB923C');
      } else {
        skyGrad.addColorStop(0, '#0284C7');
        skyGrad.addColorStop(0.55, '#7DD3FC');
        skyGrad.addColorStop(1, '#FEF3C7');
      }
    } else if (weather === 'sandstorm') {
      if (isNight) {
        skyGrad.addColorStop(0, '#451A03');
        skyGrad.addColorStop(0.55, '#92400E');
        skyGrad.addColorStop(1, '#D97706');
      } else {
        skyGrad.addColorStop(0, '#78350F');
        skyGrad.addColorStop(0.52, '#D97706');
        skyGrad.addColorStop(1, '#FDE68A');
      }
    } else if (isNight) {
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

    // Sun / Dusk Setting Sun / Storm & Dust Clouds
    if (weather === 'dusk') {
      const sunX = width * 0.5;
      const sunY = horizonY - 30;
      const halo = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 76);
      halo.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
      halo.addColorStop(0.45, 'rgba(251, 146, 60, 0.45)');
      halo.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sunX, sunY, 76, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(sunX, sunY, 31, 0, Math.PI * 2);
      ctx.fill();
    } else if (weather === 'rainy') {
      // Drifting overcast storm clouds
      ctx.fillStyle = isNight ? 'rgba(15, 23, 42, 0.55)' : 'rgba(51, 65, 85, 0.42)';
      for (let c = 0; c < 4; c++) {
        const cx = ((c * 115 + animTime * 16) % (width + 120)) - 60;
        const cy = 26 + (c % 2) * 20;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 52, 16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'sandstorm') {
      // Veiled hazy sun disc + fast-drifting ochre dust banks
      ctx.fillStyle = isNight ? 'rgba(253, 230, 138, 0.28)' : 'rgba(254, 243, 199, 0.48)';
      ctx.beginPath();
      ctx.arc(width * 0.5, horizonY - 40, 24, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNight ? 'rgba(120, 53, 15, 0.52)' : 'rgba(180, 83, 9, 0.36)';
      for (let c = 0; c < 5; c++) {
        const cx = ((c * 98 + animTime * 54) % (width + 140)) - 70;
        const cy = 24 + (c % 3) * 18;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 58, 15, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = isNight ? '#FEF08A' : '#FFFDF0';
      ctx.beginPath();
      ctx.arc(width * 0.5, horizonY - 46, isNight ? 20 : 28, 0, Math.PI * 2);
      ctx.fill();

      if (weather === 'gale') {
        // Fast wind-swept sky cloud streaks
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        for (let c = 0; c < 4; c++) {
          const cx = ((c * 120 - animTime * 68) % (width + 140) + (width + 140)) % (width + 140) - 70;
          const cy = 32 + (c % 3) * 18;
          ctx.beginPath();
          ctx.roundRect(cx, cy, 62, 7, 3.5);
          ctx.fill();
        }
      }
    }

    // Distant Guochao Paifang Archway with bold black outline
    ctx.fillStyle =
      weather === 'sandstorm'
        ? '#92400E'
        : weather === 'dusk'
        ? '#7C2D12'
        : isNight
        ? '#4C3B6E'
        : '#E86A33';
    ctx.strokeStyle = this.blackOutline;
    ctx.lineWidth = 2.6;
    ctx.fillRect(156, 86, 63, 46);
    ctx.strokeRect(156, 86, 63, 46);

    ctx.fillStyle =
      weather === 'sandstorm'
        ? '#FDE68A'
        : weather === 'dusk'
        ? '#FDBA74'
        : isNight
        ? '#F6A56B'
        : '#FFF4CC';
    ctx.fillRect(171, 100, 33, 32);
    ctx.strokeRect(171, 100, 33, 32);

    ctx.fillStyle =
      weather === 'rainy'
        ? '#94A3B8'
        : weather === 'sandstorm'
        ? '#D97706'
        : isNight
        ? '#FACC15'
        : '#FBBF24';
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
    phase: DistrictPhase,
    weather: WeatherType = 'sunny'
  ): void {
    const isNight = phase === 'phase2';
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    ctx.fillStyle =
      weather === 'rainy'
        ? isNight
          ? '#434663'
          : '#A8ABB0'
        : weather === 'sandstorm'
        ? isNight
          ? '#5C4634'
          : '#DFC59B'
        : weather === 'dusk'
        ? isNight
          ? '#6B4C62'
          : '#DFBE99'
        : isNight
        ? '#5C5473'
        : '#EAD8BF';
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

    const highContrast = platform.getHighContrast();
    ctx.fillStyle = highContrast
      ? isNight
        ? '#1E2235'
        : '#5E5953'
      : isNight
      ? '#393A4E'
      : '#9C968F';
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

      const highContrast = platform.getHighContrast();
      ctx.fillStyle = highContrast ? '#FEF08A' : isNight ? '#FACC15' : '#FFE833';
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
      ctx.lineWidth = highContrast ? 4.2 : 3.4;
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
  /** "余格" for the old grid; "余高" for the side-view tower. */
  capacityLabel?: string;
  /** Tower mode draws its own summary under the tutorial strip. */
  showSummary?: boolean;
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
      ctx.fillText(`⚠ 碰撞惩罚 ${data.collisionPenalty.timer.toFixed(1)}s · ×${data.collisionPenalty.speedMultiplier.toFixed(2)}`, lx + lw / 2, perfY + 13.5);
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
    const weatherIcon =
      data.weather === 'rainy'
        ? '🌧'
        : data.weather === 'gale'
        ? '🌬'
        : data.weather === 'sandstorm'
        ? '🏜'
        : data.weather === 'dusk'
        ? '🌅'
        : data.weather === 'rush_hour'
        ? '💨'
        : '☀';
    const weatherStripColor = isSlipping
      ? '#FEE2E2'
      : data.weather === 'rainy'
      ? '#DBEAFE'
      : data.weather === 'gale'
      ? '#CCFBF1'
      : data.weather === 'sandstorm'
      ? '#FDE68A'
      : data.weather === 'dusk'
      ? '#FFEDD5'
      : data.weather === 'rush_hour'
      ? '#EDE9FE'
      : '#FEF3C7';

    this.drawLogisticsTicket(ctx, lx, wy, lw, 23, weatherStripColor, 0);
    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${weatherIcon} ${weatherMod.label}`, lx + 7, wy + 11.5);

    ctx.fillStyle = isSlipping
      ? '#DC2626'
      : data.weather === 'rainy'
      ? '#0369A1'
      : data.weather === 'gale'
      ? '#0F766E'
      : data.weather === 'sandstorm'
      ? '#92400E'
      : data.weather === 'dusk'
      ? '#C2410C'
      : '#78553A';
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
    if (data.showSummary === false) {
      ctx.restore();
      return;
    }
    const sx = 24;
    const sy = 434;
    const sw = 327;
    const sh = 24;
    this.drawLogisticsTicket(ctx, sx, sy, sw, sh, '#FDE68A', 0);
    ctx.fillStyle = this.ticketInk;
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${data.capacityLabel ?? '余格'} ${data.freeCells}/${data.totalCells}`, sx + 12, sy + 12);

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

export type ObstacleKind = ObstacleHazardKind;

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
  /** Gull-only: lateral wing-over drift across lanes (lane units). */
  lateralOffset: number;
  /** Gull-only: lateral drift speed in lane units/second. */
  lateralSpeed: number;
}

/**
 * 3-Lane ObstacleManager using ObjectPool.
 * Generates pedestrian, dog, speed_bump, puddle, slow_cart, and cone hazards across 3 lanes,
 * supports composite 2-lane formations (always leaving >=1 escape lane), and renders in 2.5D.
 */
export class ObstacleManager {
  public readonly horizonY = 132;
  public readonly roadHeight = 667;
  public readonly pool: ObjectPool<ObstacleInstance>;
  /** Optional deterministic RNG for daily challenge obstacle layout. */
  public rng: () => number = Math.random;

  private spawnTimer: number = 0.4;
  private currentDynamicInterval: number = 0.85;
  private elapsedTime: number = 0;
  private safeGraceTimer: number = 0;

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
        lateralOffset: 0,
        lateralSpeed: 0,
      }),
      32
    );
  }

  public init(_phase: DistrictPhase): void {
    this.pool.resetAll();
    this.safeGraceTimer = 1.0;
    this.spawnTimer = 0.25;
    this.currentDynamicInterval = 0.85;
    this.elapsedTime = 0;
  }

  public getSafeRemaining(): number {
    return this.safeGraceTimer;
  }

  public getDynamicSpawnInterval(
    speed: number,
    phase: DistrictPhase,
    weather: WeatherType,
    spacingMult: number = 1.0
  ): number {
    const baseSpacingPx = (phase === 'phase2' ? 138 : 164) * spacingMult;
    const weatherMult =
      weather === 'rush_hour'
        ? 0.86
        : weather === 'dusk'
        ? 0.88
        : weather === 'rainy'
        ? 0.9
        : weather === 'sandstorm'
        ? 0.9
        : weather === 'gale'
        ? 0.92
        : 1.0;
    const safeSpeed = Math.max(85, speed);
    return Math.max(0.34, (baseSpacingPx * weatherMult) / safeSpeed);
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
    let x = roadLeft + laneWidth * (laneIdx + 0.5) + obs.lateralOffset * laneWidth * 1.2;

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
      case 'slow_cart':
      case 'fish_cart':
      case 'luggage_cart':
        baseW = 46;
        baseH = 36;
        break;
      case 'train':
        baseW = 100;
        baseH = 72;
        break;
      case 'gull':
        baseW = 24;
        baseH = 18;
        break;
      case 'dock_worker':
        baseW = 30;
        baseH = 38;
        break;
      case 'station_crowd':
        baseW = 40;
        baseH = 40;
        break;
      case 'cone':
        baseW = 28;
        baseH = 24;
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

  private pickFairLane(protectedLane?: LanePosition | null): LanePosition {
    const blockedNearHorizon = new Set<LanePosition>();
    this.pool.forEachActive((obs) => {
      if (obs.y < this.horizonY + 115) {
        blockedNearHorizon.add(obs.lane);
      }
    });
    if (protectedLane !== undefined && protectedLane !== null) {
      blockedNearHorizon.add(protectedLane);
    }
    const allLanes: LanePosition[] = [-1, 0, 1];
    const available = allLanes.filter((l) => !blockedNearHorizon.has(l));
    // Always keep at least 1 open escape lane near horizon!
    const fallback =
      protectedLane !== undefined && protectedLane !== null
        ? allLanes.filter((l) => l !== protectedLane)
        : allLanes;
    const candidates = available.length > 0 ? available : fallback;
    return candidates[Math.floor(this.rng() * candidates.length)];
  }

  private pickWeightedType(
    weather: WeatherType,
    traffic?: LevelTrafficProfile
  ): ObstacleKind {
    if (traffic) {
      const w = { ...traffic.weights };
      if (weather === 'rainy') w.puddle *= 1.65;
      else if (weather === 'sandstorm') w.cone *= 1.35;
      else if (weather === 'dusk') w.pedestrian *= 1.3;

      const entries = (Object.keys(w) as ObstacleKind[]).filter((k) => w[k] > 0);
      const total = entries.reduce((sum, k) => sum + w[k], 0);
      if (total > 0) {
        let roll = this.rng() * total;
        for (const k of entries) {
          roll -= w[k];
          if (roll <= 0) return k;
        }
        return entries[entries.length - 1];
      }
    }

    const r = this.rng();
    if (weather === 'rainy') {
      if (r < 0.2) return 'pedestrian';
      if (r < 0.38) return 'dog';
      if (r < 0.58) return 'speed_bump';
      return 'puddle';
    }
    if (weather === 'sandstorm') {
      if (r < 0.26) return 'pedestrian';
      if (r < 0.5) return 'dog';
      if (r < 0.88) return 'speed_bump';
      return 'puddle';
    }
    if (weather === 'dusk') {
      if (r < 0.36) return 'pedestrian';
      if (r < 0.66) return 'dog';
      if (r < 0.86) return 'speed_bump';
      return 'puddle';
    }
    if (r < 0.28) return 'pedestrian';
    if (r < 0.54) return 'dog';
    if (r < 0.77) return 'speed_bump';
    return 'puddle';
  }

  public spawnObstacle(
    yStart: number,
    forceType?: ObstacleKind,
    forceLane?: LanePosition,
    weather: WeatherType = 'sunny',
    traffic?: LevelTrafficProfile,
    protectedLane?: LanePosition | null
  ): ObstacleInstance {
    const obs = this.pool.acquire();
    const lane = forceLane !== undefined ? forceLane : this.pickFairLane(protectedLane);
    const type: ObstacleKind = forceType ?? this.pickWeightedType(weather, traffic);

    obs.type = type;
    obs.lane = lane;
    obs.y = yStart;
    obs.cleared = false;
    obs.grazed = false;
    obs.scaredOffset = 0;
    obs.animPhase = this.rng() * Math.PI * 2;
    obs.wanderSign = this.rng() < 0.5 ? -1 : 1;
    obs.lateralOffset = 0;
    obs.lateralSpeed = 0;
    if (type === 'gull') {
      const side = this.rng() < 0.5 ? -1.2 : 1.2;
      obs.lateralOffset = side;
      obs.lateralSpeed = -side * (0.42 + this.rng() * 0.25);
    }
    return obs;
  }

  public scatterByHorn(playerY: number = 482): { scatteredCount: number; effects: { x: number; y: number; isDog: boolean }[] } {
    const effects: { x: number; y: number; isDog: boolean }[] = [];
    this.pool.forEachActive((obs) => {
      if (
        !obs.cleared &&
        (obs.type === 'pedestrian' || obs.type === 'dog' || obs.type === 'dock_worker' || obs.type === 'station_crowd') &&
        obs.y > this.horizonY + 18 &&
        obs.y < playerY + 12
      ) {
        obs.cleared = true;
        obs.scaredOffset = obs.lane === -1 ? -1 : obs.lane === 1 ? 1 : this.rng() < 0.5 ? -1 : 1;
        const pos = this.getPerspectiveTransform(obs);
        effects.push({ x: pos.x, y: pos.y, isDog: obs.type === 'dog' });
      }
    });
    return { scatteredCount: effects.length, effects };
  }

  public update(
    dt: number,
    speed: number,
    phase: DistrictPhase,
    weather: WeatherType,
    traffic?: LevelTrafficProfile,
    protectedLane?: LanePosition | null
  ): void {
    this.elapsedTime += dt;

    // Dynamically recompute spawn frequency from current runner speed + level pacing
    this.currentDynamicInterval = this.getDynamicSpawnInterval(speed, phase, weather, traffic?.spacingMult ?? 1.0);
    if (this.safeGraceTimer > 0) {
      this.safeGraceTimer = Math.max(0, this.safeGraceTimer - dt);
    } else {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const jitter = 0.85 + this.rng() * 0.34;
        const first = this.spawnObstacle(this.horizonY + 8, undefined, undefined, weather, traffic, protectedLane);

        // Composite road formation (Lv4+): pair two hazards across separate lanes while always leaving >=1 free lane!
        if (traffic && traffic.compositeChance > 0 && this.rng() < traffic.compositeChance) {
          const allLanes: LanePosition[] = [-1, 0, 1];
          const nearLanes = new Set<LanePosition>([first.lane]);
          this.pool.forEachActive((o) => {
            if (o.y < this.horizonY + 125) nearLanes.add(o.lane);
          });
          if (protectedLane !== undefined && protectedLane !== null) {
            nearLanes.add(protectedLane);
          }
          // Only add a 2nd lane hazard if at least 1 of the 3 lanes remains completely free!
          if (nearLanes.size < 2) {
            const candidateLanes = allLanes.filter((l) => !nearLanes.has(l));
            if (candidateLanes.length > 0) {
              const secondLane = candidateLanes[Math.floor(Math.random() * candidateLanes.length)];
              const companionType: ObstacleKind =
                first.type === 'slow_cart'
                  ? Math.random() < 0.6
                    ? 'cone'
                    : 'pedestrian'
                  : first.type === 'cone'
                  ? Math.random() < 0.55
                    ? 'slow_cart'
                    : 'puddle'
                  : 'cone';
              const allowCompanion = (traffic.weights[companionType] ?? 0) > 0;
              this.spawnObstacle(
                this.horizonY + 18,
                allowCompanion ? companionType : undefined,
                secondLane,
                weather,
                traffic,
                protectedLane
              );
            }
          }
          this.spawnTimer = this.currentDynamicInterval * (jitter + 0.35);
        } else {
          this.spawnTimer = this.currentDynamicInterval * jitter;
        }
      }
    }

    // Move pooled obstacles along 2.5D perspective depth
    this.pool.forEachActive((obs) => {
      const depthT = Math.max(0, (obs.y - this.horizonY) / (this.roadHeight - this.horizonY));
      const depthFactor = 0.48 + 1.15 * depthT;
      const moveSpeed =
        obs.type === 'slow_cart' || obs.type === 'fish_cart' || obs.type === 'luggage_cart'
          ? speed * 0.72
          : obs.type === 'train'
            ? speed * 0.55
            : obs.type === 'gull'
              ? speed * 0.42
              : obs.type === 'dog'
                ? speed * 0.94
                : speed;
      obs.y += moveSpeed * depthFactor * dt;

      if (obs.type === 'gull') {
        obs.lateralOffset += obs.lateralSpeed * dt;
        if (obs.lateralOffset > 1.35) obs.lateralSpeed = -Math.abs(obs.lateralSpeed);
        if (obs.lateralOffset < -1.35) obs.lateralSpeed = Math.abs(obs.lateralSpeed);
      }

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
        ResourceManager.drawNeighborCharacter(ctx, 0, -6 + walkBob, 'grandpa', 1.05, false, this.elapsedTime, obs.cleared ? 'wave' : 'walk');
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

      case 'cone': {
        // Orange-white construction barrier + reflective traffic cone
        ctx.fillStyle = 'rgba(17, 17, 17, 0.28)';
        ctx.beginPath();
        ctx.ellipse(0, 11, 22, 7, 0, 0, Math.PI * 2);
        ctx.fill();

        // Horizontal red-white barrier bar
        ctx.fillStyle = '#F8FAFC';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(-24, -12, 48, 10, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(-18, -11, 10, 8);
        ctx.fillRect(8, -11, 10, 8);

        // Center traffic cone
        ctx.fillStyle = '#EA580C';
        ctx.beginPath();
        ctx.roundRect(-14, 3, 28, 8, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.moveTo(-10, 5);
        ctx.lineTo(-4, -22);
        ctx.lineTo(4, -22);
        ctx.lineTo(10, 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(-7, -4);
        ctx.lineTo(-5, -11);
        ctx.lineTo(5, -11);
        ctx.lineTo(7, -4);
        ctx.closePath();
        ctx.fill();

        if (!obs.cleared) {
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = outline;
          ctx.lineWidth = 3;
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.strokeText('施工围挡', 0, -28);
          ctx.fillText('施工围挡', 0, -28);
        }
        break;
      }

      case 'slow_cart': {
        // Slow-moving green cargo trike (creates overtaking traffic puzzles!)
        const rumble = Math.sin(this.elapsedTime * 18 + obs.animPhase) * 1.1;
        ctx.fillStyle = 'rgba(17, 17, 17, 0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 14, 30, 10, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.translate(0, rumble);

        // Rear tires
        ctx.fillStyle = '#27272A';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.2;
        ctx.fillRect(-26, 4, 8, 12);
        ctx.strokeRect(-26, 4, 8, 12);
        ctx.fillRect(18, 4, 8, 12);
        ctx.strokeRect(18, 4, 8, 12);

        // Cargo bed & green canopy
        spriteManager.drawCelPanel(ctx, -24, -18, 48, 26, 6, '#5E7C5E', '#3F593F', 2.6);
        spriteManager.drawCelPanel(ctx, -26, -34, 52, 18, 7, '#7DA87D', '#588258', 2.6);

        // Amber brake tail-lights
        ctx.fillStyle = '#EF4444';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-21, -5, 7, 5, 2);
        ctx.roundRect(14, -5, 7, 5, 2);
        ctx.fill();
        ctx.stroke();

        ctx.restore();

        if (!obs.cleared) {
          spriteManager.drawCelPanel(ctx, -21, -52, 42, 16, 8, '#FEF3C7', '#D97706', 2.0);
          ctx.fillStyle = '#B45309';
          ctx.font = 'bold 9.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('慢车绕行', 0, -41);
        }
        break;
      }

      case 'gull': {
        const flap = Math.sin(this.elapsedTime * 16 + obs.animPhase) * 0.5;
        ctx.fillStyle = 'rgba(17, 17, 17, 0.22)';
        ctx.beginPath();
        ctx.ellipse(0, 14, 16, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.translate(0, -8 + Math.sin(this.elapsedTime * 9 + obs.animPhase) * 3);
        ctx.fillStyle = '#F8FAFC';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(0, 0, 11, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.ellipse(-13, -4 + flap * 8, 10, 4, -0.4, 0, Math.PI * 2);
        ctx.ellipse(13, -4 - flap * 8, 10, 4, 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(17, 2);
        ctx.lineTo(10, 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(5, -1.5, 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'fish_cart': {
        const rumble = Math.sin(this.elapsedTime * 20 + obs.animPhase) * 1.2;
        ctx.fillStyle = 'rgba(17, 17, 17, 0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 14, 30, 10, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.translate(0, rumble);
        ctx.fillStyle = '#115E59';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(-24, -18, 48, 28, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#99F6E4';
        ctx.fillRect(-20, -15, 40, 8);
        ctx.fillStyle = '#FDE68A';
        ctx.fillRect(-18, -4, 36, 4);
        ctx.fillStyle = '#27272A';
        ctx.fillRect(-24, 8, 9, 11);
        ctx.fillRect(15, 8, 9, 11);
        ctx.fillStyle = '#FFFDF5';
        ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('鲜鱼', 0, 3);
        ctx.restore();
        spriteManager.drawCelPanel(ctx, -26, -52, 52, 16, 8, '#CCFBF1', '#0F766E', 2.0);
        ctx.fillStyle = '#0F766E';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('鱼车抢道', 0, -41);
        break;
      }

      case 'luggage_cart': {
        ctx.fillStyle = 'rgba(17, 17, 17, 0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 14, 28, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#92400E';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.roundRect(-22, -6, 44, 18, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#B45309';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.8;
        ctx.fillRect(-18, -28, 16, 22);
        ctx.strokeRect(-18, -28, 16, 22);
        ctx.fillRect(2, -32, 18, 26);
        ctx.strokeRect(2, -32, 18, 26);
        ctx.fillStyle = '#27272A';
        ctx.fillRect(-22, 10, 9, 10);
        ctx.fillRect(13, 10, 9, 10);
        spriteManager.drawCelPanel(ctx, -24, -54, 48, 16, 8, '#FEF3C7', '#B45309', 2.0);
        ctx.fillStyle = '#92400E';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('行李车', 0, -43);
        break;
      }

      case 'train': {
        ctx.fillStyle = 'rgba(17, 17, 17, 0.4)';
        ctx.beginPath();
        ctx.ellipse(0, 28, 54, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1E3A5F';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(-50, -44, 100, 72, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-40, -34, 24, 16);
        ctx.fillRect(16, -34, 24, 16);
        ctx.fillStyle = '#FDE047';
        ctx.fillRect(-50, 8, 100, 8);
        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.arc(-38, 20, 5, 0, Math.PI * 2);
        ctx.arc(38, 20, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('列车进站', 0, -2);
        break;
      }

      case 'dock_worker': {
        ResourceManager.drawNeighborCharacter(
          ctx,
          0,
          -6,
          'dockworker',
          1.0,
          false,
          this.elapsedTime,
          'walk',
          obs.animPhase
        );
        spriteManager.drawCelPanel(ctx, -25, -56, 50, 16, 8, '#FEF3C7', '#0F766E', 2.0);
        ctx.fillStyle = '#0F766E';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('码头工人', 0, -45);
        break;
      }

      case 'station_crowd': {
        for (let i = 0; i < 3; i++) {
          const px = -13 + i * 13;
          ResourceManager.drawNeighborCharacter(
            ctx,
            px,
            -4 + (i % 2) * 4,
            i === 1 ? 'porter' : 'station_attendant',
            0.62,
            false,
            this.elapsedTime,
            'walk',
            obs.animPhase + i
          );
        }
        spriteManager.drawCelPanel(ctx, -26, -62, 52, 16, 8, '#DBEAFE', '#1D4ED8', 2.0);
        ctx.fillStyle = '#1D4ED8';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('站台人流', 0, -51);
        break;
      }
    }

    ctx.restore();
  }
}

export interface SuddenEventState {
  active: boolean;
  kind: SuddenEventKind;
  phase: 'warning' | 'active';
  warningTimer: number;
  warningDuration: number;
  activeElapsed: number;
  y: number;
  targetLane: LanePosition;
  fallHeight: number;
  openLane: LanePosition;
  blockedLanes: LanePosition[];
  petLaneFloat: number;
  petDir: -1 | 1;
  petKind: 'cat' | 'corgi';
  reward: number;
  playerSwitched: boolean;
  animPhase: number;
}

/**
 * Dynamic "突发状况" (Sudden Road Emergency) Manager.
 * Spawns telegraphed mid-run emergencies (高空掉落快递箱, 横穿马路宠物, 临时交通管制)
 * that reward rapid lane switching and clean evasion with extra cash & combo.
 */
export class SuddenEventManager {
  public readonly horizonY = 132;
  public readonly roadHeight = 667;
  private cooldown: number = 8.0;
  private elapsed: number = 0;
  private lastKindIndex: number = -1;

  public event: SuddenEventState = {
    active: false,
    kind: 'dropped_box',
    phase: 'warning',
    warningTimer: 0,
    warningDuration: 1.1,
    activeElapsed: 0,
    y: 230,
    targetLane: 0,
    fallHeight: 0,
    openLane: 0,
    blockedLanes: [-1, 1],
    petLaneFloat: -1.35,
    petDir: 1,
    petKind: 'cat',
    reward: 45,
    playerSwitched: false,
    animPhase: 0,
  };

  public init(levelCfg: LevelConfig): void {
    this.event.active = false;
    this.elapsed = 0;
    this.lastKindIndex = -1;
    this.cooldown = levelCfg.suddenEvent.enabled ? levelCfg.suddenEvent.firstDelaySec : 9999;
  }

  public notifyLaneSwitch(): void {
    if (this.event.active) {
      this.event.playerSwitched = true;
    }
  }

  public getProtectedLane(): LanePosition | null {
    if (!this.event.active) return null;
    if (this.event.kind === 'temp_control') {
      return this.event.openLane;
    }
    if (this.event.kind === 'dropped_box') {
      return this.event.targetLane === 0 ? 1 : 0;
    }
    return null;
  }

  public getPerspectiveAt(laneFloat: number, y: number, canvasWidth: number = 375) {
    const t = Math.max(0, Math.min(1.18, (y - this.horizonY) / (this.roadHeight - this.horizonY)));
    const scale = 0.34 + 0.78 * t;
    const topLeft = 141;
    const topRight = canvasWidth - 141;
    const botLeft = 40;
    const botRight = canvasWidth - 40;
    const roadLeft = topLeft + (botLeft - topLeft) * t;
    const roadRight = topRight + (botRight - topRight) * t;
    const laneWidth = (roadRight - roadLeft) / 3;
    const laneIdx = laneFloat + 1; // 0..2
    const x = roadLeft + laneWidth * (laneIdx + 0.5);
    return { x, y, scale, t, laneWidth };
  }

  private spawnEvent(playerLane: LanePosition, levelCfg: LevelConfig): void {
    const kinds = levelCfg.suddenEvent.allowedKinds;
    if (kinds.length === 0) return;

    this.lastKindIndex = (this.lastKindIndex + 1 + (Math.random() < 0.35 ? 1 : 0)) % kinds.length;
    const kind = kinds[this.lastKindIndex];
    const warnDur = levelCfg.suddenEvent.warningSec;

    this.event.active = true;
    this.event.kind = kind;
    this.event.phase = 'warning';
    this.event.warningDuration = warnDur;
    this.event.warningTimer = warnDur;
    this.event.activeElapsed = 0;
    this.event.reward = levelCfg.suddenEvent.baseReward;
    this.event.playerSwitched = false;
    this.event.animPhase = Math.random() * Math.PI * 2;

    if (kind === 'dropped_box') {
      // Target player's current lane so quick lane-switching is rewarded!
      this.event.targetLane = playerLane;
      this.event.y = 245;
      this.event.fallHeight = 205;
    } else if (kind === 'darting_pet') {
      const dir: -1 | 1 = playerLane > 0 ? -1 : playerLane < 0 ? 1 : Math.random() < 0.5 ? 1 : -1;
      this.event.petDir = dir;
      this.event.petLaneFloat = -1.28 * dir;
      this.event.petKind = Math.random() < 0.55 ? 'cat' : 'corgi';
      this.event.y = 278;
      this.event.fallHeight = 0;
    } else {
      // Temporary traffic control blocks 2 lanes (including current lane) and leaves 1 clearly open!
      const allLanes: LanePosition[] = [-1, 0, 1];
      const candidates = allLanes.filter((l) => l !== playerLane);
      const openLane = candidates[Math.floor(Math.random() * candidates.length)];
      this.event.openLane = openLane;
      this.event.blockedLanes = allLanes.filter((l) => l !== openLane);
      this.event.y = 200;
      this.event.fallHeight = 0;
    }
  }

  public update(
    dt: number,
    speed: number,
    playerLane: LanePosition,
    drivingTime: number,
    safeRemaining: number,
    levelCfg: LevelConfig,
    hasGateBanner: boolean,
    callbacks: {
      onTriggered: (ev: SuddenEventState) => void;
      onBoxLanded: (x: number, y: number) => void;
      onDodged: (ev: SuddenEventState) => void;
    }
  ): void {
    this.elapsed += dt;
    if (!levelCfg.suddenEvent.enabled) return;

    if (!this.event.active) {
      if (safeRemaining > 0 || drivingTime <= 5.2) return;
      this.cooldown -= dt;
      if (this.cooldown <= 0) {
        if (hasGateBanner) {
          this.cooldown = 0.45;
          return;
        }
        this.spawnEvent(playerLane, levelCfg);
        callbacks.onTriggered(this.event);
      }
      return;
    }

    const depthT = Math.max(0, (this.event.y - this.horizonY) / (this.roadHeight - this.horizonY));
    const depthFactor = 0.48 + 1.15 * depthT;

    if (this.event.phase === 'warning') {
      this.event.warningTimer = Math.max(0, this.event.warningTimer - dt);
      // Slight gentle advance during telegraph so perspective remains alive
      this.event.y += speed * 0.2 * depthFactor * dt;

      if (this.event.kind === 'dropped_box') {
        const ratio = this.event.warningTimer / Math.max(0.05, this.event.warningDuration);
        this.event.fallHeight = 205 * (ratio * ratio);
      }

      if (this.event.warningTimer <= 0) {
        this.event.phase = 'active';
        this.event.activeElapsed = 0;
        this.event.fallHeight = 0;
        if (this.event.kind === 'dropped_box') {
          const pos = this.getPerspectiveAt(this.event.targetLane, this.event.y);
          callbacks.onBoxLanded(pos.x, pos.y);
        }
        this.cooldown = levelCfg.suddenEvent.intervalSec * (0.9 + Math.random() * 0.25);
      }
      return;
    }

    // Active phase movement
    this.event.activeElapsed += dt;
    if (this.event.kind === 'dropped_box') {
      this.event.y += speed * depthFactor * dt;
    } else if (this.event.kind === 'temp_control') {
      this.event.y += speed * 0.92 * depthFactor * dt;
    } else {
      // Darting pet crosses lanes dynamically as it approaches
      this.event.y += speed * 0.68 * depthFactor * dt;
      this.event.petLaneFloat += this.event.petDir * dt * 2.15;
    }

    // Check clean evasion (passed rear of scooter untouched, or pet finished dashing across clear of path)
    const petCrossedOffRoad =
      this.event.kind === 'darting_pet' && Math.abs(this.event.petLaneFloat) > 1.46;
    if (this.event.y > 512 || petCrossedOffRoad) {
      this.event.active = false;
      callbacks.onDodged(this.event);
    }
  }

  public getActiveHazards(): { box: BoundingBox; x: number; y: number; kind: SuddenEventKind }[] {
    if (!this.event.active || this.event.phase !== 'active') return [];

    const out: { box: BoundingBox; x: number; y: number; kind: SuddenEventKind }[] = [];
    if (this.event.kind === 'dropped_box') {
      const pos = this.getPerspectiveAt(this.event.targetLane, this.event.y);
      const w = 44 * pos.scale;
      const h = 30 * pos.scale;
      out.push({
        kind: 'dropped_box',
        x: pos.x,
        y: pos.y,
        box: { x: pos.x - w * 0.5, y: pos.y - h * 0.5, width: w, height: h },
      });
    } else if (this.event.kind === 'darting_pet') {
      if (Math.abs(this.event.petLaneFloat) <= 1.18) {
        const pos = this.getPerspectiveAt(this.event.petLaneFloat, this.event.y);
        const w = 34 * pos.scale;
        const h = 24 * pos.scale;
        out.push({
          kind: 'darting_pet',
          x: pos.x,
          y: pos.y,
          box: { x: pos.x - w * 0.5, y: pos.y - h * 0.5, width: w, height: h },
        });
      }
    } else {
      for (const lane of this.event.blockedLanes) {
        const pos = this.getPerspectiveAt(lane, this.event.y);
        const w = 52 * pos.scale;
        const h = 24 * pos.scale;
        out.push({
          kind: 'temp_control',
          x: pos.x,
          y: pos.y,
          box: { x: pos.x - w * 0.5, y: pos.y - h * 0.5, width: w, height: h },
        });
      }
    }
    return out;
  }

  public markHit(): void {
    this.event.active = false;
  }

  public renderLayer(ctx: CanvasRenderingContext2D, minY: number, maxY: number): void {
    if (!this.event.active) return;
    if (this.event.y <= minY || this.event.y > maxY) return;

    const outline = '#111111';
    const flash = Math.floor(this.elapsed * 12) % 2 === 0;

    if (this.event.kind === 'dropped_box') {
      const pos = this.getPerspectiveAt(this.event.targetLane, this.event.y);
      const pulse = 0.88 + Math.sin(this.elapsed * 16) * 0.14;
      const landed = this.event.phase === 'active';

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.scale(pos.scale, pos.scale);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Ground target ring / shadow
      if (!landed) {
        ctx.strokeStyle = flash ? '#EF4444' : '#FACC15';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.ellipse(0, 6, 30 * pulse, 12 * pulse, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
        ctx.beginPath();
        ctx.ellipse(0, 6, 26, 10, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(17, 17, 17, 0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 10, 26, 9, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Falling or landed cardboard cargo crate
      const boxOffsetY = landed
        ? -Math.abs(Math.sin(Math.min(1, this.event.activeElapsed * 5.5) * Math.PI)) * 10
        : -this.event.fallHeight / Math.max(0.45, pos.scale);
      const rot = landed ? 0 : (this.event.warningTimer * 4.5) % (Math.PI * 2);

      ctx.save();
      ctx.translate(0, boxOffsetY - 12);
      ctx.rotate(rot);

      // 2.5D Heavy Crate
      ctx.fillStyle = '#D99B52';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(-20, -16, 40, 32, 5);
      ctx.fill();
      ctx.stroke();

      // Top lid highlight
      ctx.fillStyle = '#F3C683';
      ctx.beginPath();
      ctx.roundRect(-20, -18, 40, 11, 4);
      ctx.fill();
      ctx.stroke();

      // Packing tape + warning exclamation
      ctx.fillStyle = '#FFE833';
      ctx.fillRect(-5, -18, 10, 34);
      ctx.strokeRect(-5, -18, 10, 34);

      ctx.fillStyle = '#DC2626';
      ctx.font = '900 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', 0, 2);
      ctx.restore();

      if (!landed) {
        spriteManager.drawCelPanel(ctx, -28, -36, 56, 17, 8, '#FEE2E2', '#DC2626', 2.0);
        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⚠ 货箱掉落', 0, -27.5);
      } else {
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 3;
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeText('掉落货箱', 0, -34);
        ctx.fillText('掉落货箱', 0, -34);
      }

      ctx.restore();
      return;
    }

    if (this.event.kind === 'darting_pet') {
      const leftEdge = this.getPerspectiveAt(-1.25, this.event.y);
      const rightEdge = this.getPerspectiveAt(1.25, this.event.y);
      const petPos = this.getPerspectiveAt(this.event.petLaneFloat, this.event.y);

      // Dashed crossing warning lane strip across asphalt
      ctx.save();
      ctx.strokeStyle = flash ? 'rgba(250, 204, 21, 0.92)' : 'rgba(244, 114, 182, 0.85)';
      ctx.lineWidth = Math.max(2, 4 * petPos.scale);
      ctx.setLineDash([8 * petPos.scale, 6 * petPos.scale]);
      ctx.beginPath();
      ctx.moveTo(leftEdge.x, leftEdge.y + 4);
      ctx.lineTo(rightEdge.x, rightEdge.y + 4);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 2.5D Pet Sprite (Orange Cat or Corgi)
      ctx.save();
      ctx.translate(petPos.x, petPos.y);
      ctx.scale(petPos.scale * this.event.petDir, petPos.scale);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const hop = this.event.phase === 'active' ? -Math.abs(Math.sin(this.elapsed * 18)) * 6 : -Math.abs(Math.sin(this.elapsed * 8)) * 2.5;

      // Shadow
      ctx.fillStyle = 'rgba(17, 17, 17, 0.3)';
      ctx.beginPath();
      ctx.ellipse(0, 10, 17, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(0, hop);

      const isCat = this.event.petKind === 'cat';
      const bodyCol = isCat ? '#FB923C' : '#F59E0B';
      const bellyCol = '#FEF3C7';

      // Motion speed lines behind darting pet
      if (this.event.phase === 'active') {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-22, -4);
        ctx.lineTo(-34, -4);
        ctx.moveTo(-20, 3);
        ctx.lineTo(-30, 3);
        ctx.stroke();
      }

      // Tail
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.4;
      ctx.fillStyle = bodyCol;
      ctx.beginPath();
      if (isCat) {
        ctx.roundRect(-21, -14, 7, 15, 3.5);
      } else {
        ctx.ellipse(-15, -4, 5, 4, -0.4, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();

      // Body
      ctx.fillStyle = bodyCol;
      ctx.beginPath();
      ctx.ellipse(0, -1, 15, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = bellyCol;
      ctx.beginPath();
      ctx.ellipse(4, 1, 7, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      // Head
      ctx.fillStyle = bodyCol;
      ctx.beginPath();
      ctx.arc(12, -10, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Pointy ears
      ctx.fillStyle = isCat ? '#EA580C' : '#B45309';
      ctx.beginPath();
      ctx.moveTo(6, -16);
      ctx.lineTo(9, -25);
      ctx.lineTo(13, -18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(13, -17);
      ctx.lineTo(18, -24);
      ctx.lineTo(19, -15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cute eyes
      ctx.fillStyle = outline;
      ctx.beginPath();
      ctx.arc(15, -11, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F43F5E';
      ctx.beginPath();
      ctx.arc(19, -8, 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Keep badge text unflipped
      ctx.scale(this.event.petDir, 1);
      spriteManager.drawCelPanel(ctx, -26, -44, 52, 16, 8, '#FFF1F2', '#F43F5E', 2.0);
      ctx.fillStyle = '#BE123C';
      ctx.font = 'bold 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.event.petKind === 'cat' ? '🐱 橘猫横穿' : '🐶 柯基横穿', 0, -36);

      ctx.restore();
      return;
    }

    // 'temp_control': 2 blocked lanes + 1 bright green open escape lane
    const openPos = this.getPerspectiveAt(this.event.openLane, this.event.y);
    ctx.save();
    ctx.translate(openPos.x, openPos.y);
    ctx.scale(openPos.scale, openPos.scale);
    const openPulse = 0.85 + Math.sin(this.elapsed * 14) * 0.15;
    ctx.fillStyle = 'rgba(34, 197, 94, 0.32)';
    ctx.strokeStyle = '#22C55E';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(-28, -16, 56, 32, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3;
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.scale(openPulse, openPulse);
    ctx.strokeText('✅ 通行', 0, 0);
    ctx.fillText('✅ 通行', 0, 0);
    ctx.restore();
    ctx.restore();

    for (const lane of this.event.blockedLanes) {
      const bPos = this.getPerspectiveAt(lane, this.event.y);
      ctx.save();
      ctx.translate(bPos.x, bPos.y);
      ctx.scale(bPos.scale, bPos.scale);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Shadow
      ctx.fillStyle = 'rgba(17, 17, 17, 0.34)';
      ctx.beginPath();
      ctx.ellipse(0, 12, 28, 8, 0, 0, Math.PI * 2);
      ctx.fill();

      // Traffic control A-frame sawhorse legs
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-20, -14);
      ctx.lineTo(-24, 10);
      ctx.moveTo(20, -14);
      ctx.lineTo(24, 10);
      ctx.stroke();

      // Red-white striped barrier board
      ctx.fillStyle = '#FFFFFF';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-27, -20, 54, 16, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#DC2626';
      for (let sx = -22; sx <= 16; sx += 14) {
        ctx.fillRect(sx, -18, 7, 12);
      }

      // Flashing strobe beacon on top
      ctx.fillStyle = flash ? '#FACC15' : '#EF4444';
      ctx.beginPath();
      ctx.arc(0, -25, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (this.event.phase === 'warning') {
        ctx.fillStyle = '#FEF2F2';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.6;
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeText('🚧 管制', 0, -37);
        ctx.fillText('🚧 管制', 0, -37);
      }
      ctx.restore();
    }
  }

  public renderAlertBanner(ctx: CanvasRenderingContext2D): void {
    if (!this.event.active) return;
    if (this.event.phase === 'active' && this.event.activeElapsed > 0.75) return;

    const flash = Math.floor(this.elapsed * 12) % 2 === 0;
    const isWarn = this.event.phase === 'warning';
    const laneNames: Record<LanePosition, string> = { [-1]: '左道', [0]: '中道', [1]: '右道' };

    let title = '';
    if (this.event.kind === 'dropped_box') {
      title = `⚡ 突发状况：${laneNames[this.event.targetLane]}货箱掉落！快变道避让 (+¥${this.event.reward})`;
    } else if (this.event.kind === 'darting_pet') {
      const petName = this.event.petKind === 'cat' ? '橘猫' : '柯基';
      const dirTxt = this.event.petDir > 0 ? '从左向右' : '从右向左';
      title = `🐾 突发状况：${petName}${dirTxt}横穿！绕行避让 (+¥${this.event.reward})`;
    } else {
      title = `🚧 临时交通管制！快切入【${laneNames[this.event.openLane]}】(+¥${this.event.reward})`;
    }

    ctx.save();
    const bg = flash ? '#FEF2F2' : '#FFFBEB';
    const border = flash ? '#EF4444' : '#F59E0B';
    spriteManager.drawCelPanel(ctx, 18, 114, 339, 28, 12, bg, border, 2.2);

    ctx.fillStyle = '#B91C1C';
    ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 187.5, 126, 322);

    if (isWarn) {
      const ratio = Math.max(0, Math.min(1, this.event.warningTimer / Math.max(0.05, this.event.warningDuration)));
      ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
      ctx.fillRect(32, 137, 311, 3);
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(32, 137, 311 * ratio, 3);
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

interface WeatherLeaf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  rotSpeed: number;
  size: number;
  color: string;
}

interface WeatherLensDrop {
  x: number;
  y: number;
  r: number;
  vy: number;
  alpha: number;
}

interface WeatherScreenSplatter {
  active: boolean;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  maxRadius: number;
  isSand: boolean;
  seed: number;
  slideVy: number;
}

interface WeatherSandCloud {
  x: number;
  y: number;
  rx: number;
  ry: number;
  speedMult: number;
  alpha: number;
  phase: number;
}

/**
 * Dynamic Atmospheric WeatherEffectLayer for Old Street & Night Market / CBD runs.
 * Renders rain overlays + screen-space splatter ripples + optical mist blur + thunder,
 * sandstorm billowing dust-curtains + grit streaks + visibility blur masks,
 * gale crosswind ribbons + tumbling leaves, dusk sunbeams, and crosswind/traction physics.
 */
export class WeatherEffectLayer {
  private readonly rainDrops: WeatherRainDrop[] = [];
  private readonly splashes: WeatherSplash[] = [];
  private readonly windLines: WeatherWindLine[] = [];
  private readonly motes: WeatherMote[] = [];
  private readonly leaves: WeatherLeaf[] = [];
  private readonly lensDrops: WeatherLensDrop[] = [];
  private readonly screenSplatters: WeatherScreenSplatter[] = [];
  private readonly sandClouds: WeatherSandCloud[] = [];
  private elapsedTime: number = 0;
  private splashTimer: number = 0;
  private splatterTimer: number = 0;
  private windGust: number = 0;
  private lightningAlpha: number = 0;
  private thunderCooldown: number = 6.5;
  private thunderBurstPending: boolean = false;
  private transitionBlend: number = 1;

  constructor() {
    for (let i = 0; i < 56; i++) {
      this.rainDrops.push({
        x: (i * 43) % 410,
        y: (i * 89) % 690,
        len: 13 + (i % 4) * 5,
        speed: 480 + (i % 5) * 65,
        depth: i % 2 === 0 ? 1.0 : 0.65,
      });
    }
    for (let i = 0; i < 18; i++) {
      this.splashes.push({
        active: false,
        x: 0,
        y: 0,
        life: 0,
        maxLife: 0.35,
        maxRadius: 10,
      });
    }
    for (let i = 0; i < 24; i++) {
      this.windLines.push({
        x: (i * 57) % 390,
        y: 90 + ((i * 71) % 560),
        len: 26 + (i % 4) * 18,
        speed: 250 + (i % 5) * 55,
        alpha: 0.22 + (i % 3) * 0.1,
        width: 1.3 + (i % 2) * 0.8,
      });
    }
    for (let i = 0; i < 22; i++) {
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
    const leafColors = ['#F59E0B', '#D97706', '#84CC16', '#FCA5A5'];
    for (let i = 0; i < 12; i++) {
      this.leaves.push({
        x: (i * 47) % 375,
        y: 120 + ((i * 67) % 520),
        vx: 110 + (i % 4) * 28,
        vy: 85 + (i % 3) * 24,
        rot: i * 0.6,
        rotSpeed: (i % 2 === 0 ? 1 : -1) * (4.5 + (i % 3) * 1.5),
        size: 4.5 + (i % 3) * 1.4,
        color: leafColors[i % leafColors.length],
      });
    }
    for (let i = 0; i < 11; i++) {
      const sideEdge = i % 3 === 0 ? 12 + (i * 19) % 52 : i % 3 === 1 ? 310 + ((i * 23) % 54) : 70 + ((i * 41) % 235);
      const yBase = i % 3 === 2 ? 75 + ((i * 29) % 105) : 110 + ((i * 87) % 480);
      this.lensDrops.push({
        x: sideEdge,
        y: yBase,
        r: 2.3 + (i % 3) * 1.3,
        vy: 15 + (i % 4) * 8,
        alpha: 0.36 + (i % 2) * 0.18,
      });
    }
    for (let i = 0; i < 12; i++) {
      this.screenSplatters.push({
        active: false,
        x: 0,
        y: 0,
        life: 0,
        maxLife: 0.55,
        maxRadius: 12,
        isSand: false,
        seed: i * 1.37,
        slideVy: 18,
      });
    }
    for (let i = 0; i < 8; i++) {
      this.sandClouds.push({
        x: (i * 95) % 460 - 45,
        y: 110 + (i % 4) * 72 + (i > 3 ? 28 : 0),
        rx: 95 + (i % 3) * 42,
        ry: 34 + (i % 3) * 16,
        speedMult: 0.8 + (i % 4) * 0.25,
        alpha: 0.18 + (i % 3) * 0.06,
        phase: i * 0.85,
      });
    }
  }

  public init(phase: DistrictPhase, weather: WeatherType): void {
    this.elapsedTime = 0;
    this.splashTimer = 0;
    this.splatterTimer = 0;
    this.windGust = 0;
    this.lightningAlpha = 0;
    this.thunderCooldown = 5.5;
    this.thunderBurstPending = false;
    this.transitionBlend = 1;

    for (const s of this.splashes) {
      s.active = false;
    }
    for (const sp of this.screenSplatters) {
      sp.active = false;
    }

    this.onWeatherChange(phase, weather);
  }

  public onWeatherChange(phase: DistrictPhase, weather: WeatherType): void {
    this.transitionBlend = 0.2;
    this.splatterTimer = 0.08;
    this.thunderCooldown = weather === 'rainy' ? 3.5 : 6.0;
    for (const sp of this.screenSplatters) {
      sp.active = false;
    }

    const duskColors = ['#FDE047', '#FB923C', '#FDBA74', '#FEF08A'];
    const nightColors = ['#FDE047', '#FB923C', '#38BDF8', '#E879F9'];
    const sandColors = ['#FDE68A', '#F59E0B', '#D97706', '#FEF3C7'];
    const dayColors = ['#FFF8DC', '#FDE68A', '#FDBA74'];
    const palette =
      weather === 'sandstorm'
        ? sandColors
        : weather === 'dusk'
        ? duskColors
        : phase === 'phase2'
        ? nightColors
        : dayColors;
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.color = palette[i % palette.length];
      m.vx =
        weather === 'sandstorm'
          ? -115 - (i % 4) * 24
          : weather === 'gale'
          ? -72 - (i % 4) * 18
          : weather === 'rush_hour'
          ? -38 - (i % 4) * 14
          : -14 - (i % 3) * 8;
      m.vy =
        weather === 'rainy'
          ? 40 + (i % 3) * 15
          : weather === 'sandstorm'
          ? 28 + (i % 3) * 14
          : 16 + (i % 3) * 10;
    }
  }

  public getWindForce(phase: DistrictPhase, weather: WeatherType): number {
    const canyonMult = phase === 'phase2' ? 1.24 : 1.0;
    const blend = this.transitionBlend;
    if (weather === 'sandstorm') {
      return this.windGust * 60 * canyonMult * blend;
    }
    if (weather === 'gale') {
      return this.windGust * 52 * canyonMult * blend;
    }
    if (weather === 'rush_hour') {
      return this.windGust * 32 * canyonMult * blend;
    }
    if (weather === 'rainy') {
      return this.windGust * 24 * canyonMult * blend;
    }
    if (weather === 'dusk') {
      return this.windGust * 10 * canyonMult * blend;
    }
    return this.windGust * 4;
  }

  public isGustPeak(phase: DistrictPhase, weather: WeatherType): boolean {
    return (weather === 'gale' || weather === 'sandstorm') && Math.abs(this.getWindForce(phase, weather)) > 26;
  }

  public consumeThunderBurst(): boolean {
    if (!this.thunderBurstPending) return false;
    this.thunderBurstPending = false;
    return true;
  }

  public getRoadTraction(phase: DistrictPhase, weather: WeatherType, wetSlipTimer: number): number {
    let traction = WEATHER_MODIFIERS[weather].traction;
    if (phase === 'phase2' && (weather === 'rainy' || weather === 'sandstorm')) {
      traction -= 0.04;
    }
    if (wetSlipTimer > 0) {
      traction -= 0.22 * Math.min(1, wetSlipTimer);
    }
    return Math.max(0.36, Math.min(1.0, traction));
  }

  public update(dt: number, speed: number, phase: DistrictPhase, weather: WeatherType): void {
    this.elapsedTime += dt;
    this.transitionBlend = Math.min(1, this.transitionBlend + dt * 0.65);

    const speedRatio = Math.max(0.6, speed / 185);
    const windBias =
      weather === 'sandstorm'
        ? 1.52
        : weather === 'gale'
        ? 1.38
        : weather === 'rush_hour'
        ? 1.15
        : weather === 'rainy'
        ? 0.9
        : weather === 'dusk'
        ? 0.55
        : 0.25;
    // Asymmetric sweeping gust wave so strong crosswinds clearly surge and ease
    this.windGust =
      (Math.sin(this.elapsedTime * 1.18) * 0.72 + Math.sin(this.elapsedTime * 2.45) * 0.28) * windBias;

    const lateralWind = this.getWindForce(phase, weather);

    if (this.lightningAlpha > 0) {
      this.lightningAlpha = Math.max(0, this.lightningAlpha - dt * 2.4);
    }

    if (weather === 'rainy') {
      this.thunderCooldown -= dt;
      if (this.thunderCooldown <= 0) {
        this.thunderCooldown = 6.5 + Math.random() * 4.5;
        this.lightningAlpha = platform.getReducedMotion() ? 0 : 0.55;
        this.thunderBurstPending = !platform.getReducedMotion();
      }

      for (const d of this.rainDrops) {
        d.x += (lateralWind * 2.3 - 38 * d.depth) * dt;
        d.y += (d.speed * d.depth + speed * 0.65) * dt;
        if (d.y > 685) {
          d.y = -20 - (d.x % 25);
          d.x = Math.random() * 415;
        }
        if (d.x < -30) d.x += 430;
        else if (d.x > 405) d.x -= 430;
      }

      for (let i = 0; i < this.lensDrops.length; i++) {
        const ld = this.lensDrops[i];
        ld.y += ld.vy * (0.85 + speedRatio * 0.25) * dt;
        if (ld.y > 630) {
          ld.y = 75 + Math.random() * 110;
          ld.x = i % 3 === 2 ? 75 + Math.random() * 225 : Math.random() < 0.5 ? 10 + Math.random() * 52 : 313 + Math.random() * 52;
        }
      }

      // Camera-lens screen-space raindrop splatter spawning
      this.splatterTimer -= dt * speedRatio;
      if (this.splatterTimer <= 0) {
        this.splatterTimer = 0.14 + Math.random() * 0.14;
        const slot = this.screenSplatters.find((s) => !s.active);
        if (slot) {
          slot.active = true;
          slot.isSand = false;
          // Concentrate lens splatters along upper/mid view & outer frame so road center remains legible
          const onEdge = Math.random() < 0.62;
          slot.x = onEdge
            ? Math.random() < 0.5
              ? 16 + Math.random() * 82
              : 277 + Math.random() * 82
            : 88 + Math.random() * 199;
          slot.y = onEdge ? 95 + Math.random() * 440 : 90 + Math.random() * 165;
          slot.maxLife = 0.45 + Math.random() * 0.28;
          slot.life = slot.maxLife;
          slot.maxRadius = 11 + Math.random() * 10;
          slot.seed = Math.random() * Math.PI * 2;
          slot.slideVy = 16 + Math.random() * 18;
        }
      }

      this.splashTimer -= dt;
      if (this.splashTimer <= 0) {
        this.splashTimer = 0.03;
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

    if (weather === 'sandstorm') {
      const windSign = Math.sign(lateralWind) || 1;
      for (const sc of this.sandClouds) {
        sc.x += (windSign * (72 + Math.abs(lateralWind) * 1.45) * sc.speedMult) * dt;
        if (sc.x < -sc.rx - 40) sc.x = 415 + sc.rx;
        else if (sc.x > 415 + sc.rx) sc.x = -sc.rx - 40;
      }

      // Fine sand-grit lens impact flicks across screen glass
      this.splatterTimer -= dt * speedRatio;
      if (this.splatterTimer <= 0) {
        this.splatterTimer = 0.09 + Math.random() * 0.11;
        const slot = this.screenSplatters.find((s) => !s.active);
        if (slot) {
          slot.active = true;
          slot.isSand = true;
          slot.x = 18 + Math.random() * 339;
          slot.y = 85 + Math.random() * 450;
          slot.maxLife = 0.24 + Math.random() * 0.16;
          slot.life = slot.maxLife;
          slot.maxRadius = 7 + Math.random() * 7;
          slot.seed = Math.random() * Math.PI * 2;
          slot.slideVy = 6;
        }
      }
    }

    for (const sp of this.screenSplatters) {
      if (!sp.active) continue;
      sp.life -= dt;
      sp.y += sp.slideVy * dt;
      if (sp.isSand) {
        sp.x += lateralWind * 1.6 * dt;
      }
      if (sp.life <= 0) {
        sp.active = false;
      }
    }

    if (weather === 'gale' || weather === 'rush_hour' || weather === 'sandstorm') {
      const windSign = Math.sign(lateralWind) || 1;
      const mult = weather === 'sandstorm' ? 1.35 : 1.0;
      for (const lf of this.leaves) {
        lf.x += windSign * (95 + Math.abs(lateralWind) * 2.4) * mult * dt;
        lf.y += (lf.vy * speedRatio + Math.sin(this.elapsedTime * 5 + lf.rot) * 26) * dt;
        lf.rot += lf.rotSpeed * mult * dt;
        if (lf.x < -20) lf.x = 395;
        else if (lf.x > 395) lf.x = -20;
        if (lf.y > 680) {
          lf.y = 120 + Math.random() * 40;
          lf.x = Math.random() * 375;
        }
      }
    }

    // Wind lines respond to forward velocity & crosswinds
    for (const w of this.windLines) {
      w.x += lateralWind * (weather === 'sandstorm' ? 3.9 : 3.1) * dt;
      w.y +=
        w.speed *
        speedRatio *
        (weather === 'sandstorm' ? 1.6 : weather === 'gale' ? 1.45 : weather === 'rush_hour' ? 1.25 : 0.95) *
        dt;
      if (w.y > 690) {
        w.y = 115 + Math.random() * 40;
        w.x = Math.random() * 375;
      }
      if (w.x < -40) w.x += 420;
      else if (w.x > 415) w.x -= 420;
    }

    // Floating dusk dust motes, night-market embers, & swirling sandstorm dust grains
    for (const m of this.motes) {
      const windMult = weather === 'sandstorm' ? 2.4 : 1.1;
      m.x += (m.vx + lateralWind * windMult + Math.sin(this.elapsedTime * 2.4 + m.phase) * 14) * dt;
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
   * wet specular sheen + splashes, sandstorm grit drifts, dusk golden sun trail, and gale surface wind streaks.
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
      const neonBounce = ctx.createLinearGradient(0, horizonY, 0, horizonY + 185);
      neonBounce.addColorStop(
        0,
        weather === 'rainy'
          ? 'rgba(56, 189, 248, 0.24)'
          : weather === 'sandstorm'
          ? 'rgba(217, 119, 6, 0.22)'
          : 'rgba(251, 146, 60, 0.16)'
      );
      neonBounce.addColorStop(0.55, weather === 'rainy' ? 'rgba(168, 85, 247, 0.12)' : 'rgba(244, 114, 182, 0.05)');
      neonBounce.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = neonBounce;
      ctx.fillRect(0, horizonY, width, 190);
    }

    if (weather === 'dusk') {
      // Warm golden-amber sunset reflection pool & diagonal building shadows across the road
      const sunTrail = ctx.createLinearGradient(0, horizonY, 0, height);
      sunTrail.addColorStop(0, 'rgba(253, 224, 71, 0.34)');
      sunTrail.addColorStop(0.45, 'rgba(251, 146, 60, 0.18)');
      sunTrail.addColorStop(1, 'rgba(124, 45, 18, 0.08)');
      ctx.fillStyle = sunTrail;
      ctx.fillRect(0, horizonY, width, height - horizonY);

      // Slanted long dusk shadow bands scrolling with the road
      const loopLen = height - horizonY + 80;
      ctx.fillStyle = 'rgba(88, 28, 135, 0.11)';
      for (let i = 0; i < 5; i++) {
        const sy = ((i * 120 + scrollY * 0.95) % loopLen) + horizonY - 40;
        const t = Math.max(0, Math.min(1, (sy - horizonY) / (height - horizonY)));
        const bandH = 14 + t * 28;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy - 18);
        ctx.lineTo(width, sy - 18 + bandH);
        ctx.lineTo(0, sy + bandH);
        ctx.closePath();
        ctx.fill();
      }
    } else if (weather === 'sandstorm') {
      // Dusty amber wash + ground-skimming drifting sand sheets across the road
      const sandWash = ctx.createLinearGradient(0, horizonY, 0, height);
      sandWash.addColorStop(0, 'rgba(217, 119, 6, 0.34)');
      sandWash.addColorStop(0.55, 'rgba(245, 158, 11, 0.16)');
      sandWash.addColorStop(1, 'rgba(120, 53, 15, 0.08)');
      ctx.fillStyle = sandWash;
      ctx.fillRect(0, horizonY, width, height - horizonY);

      const windSign = Math.sign(this.windGust) || 1;
      const loopLen = height - horizonY + 60;
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.34)';
      ctx.lineWidth = 2.0;
      for (let i = 0; i < 12; i++) {
        const sy = ((i * 58 + scrollY * 1.15) % loopLen) + horizonY - 20;
        const t = Math.max(0, Math.min(1, (sy - horizonY) / (height - horizonY)));
        const sx = ((i * 71 + this.elapsedTime * 270 * windSign) % width + width) % width;
        const len = 24 + t * 44;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + windSign * len, sy + 7);
        ctx.stroke();
      }
    } else if (weather === 'gale') {
      // Sweeping pale dust/airflow streaks skimming laterally across the asphalt
      const windSign = Math.sign(this.windGust) || 1;
      const loopLen = height - horizonY + 50;
      ctx.strokeStyle = 'rgba(255, 253, 245, 0.24)';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 8; i++) {
        const sy = ((i * 74 + scrollY * 1.15) % loopLen) + horizonY - 20;
        const t = Math.max(0, Math.min(1, (sy - horizonY) / (height - horizonY)));
        const sx = ((i * 83 + this.elapsedTime * 210 * windSign) % width + width) % width;
        const len = 18 + t * 34;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + windSign * len, sy + 6);
        ctx.stroke();
      }
    } else if (weather === 'rainy') {
      const wetGrad = ctx.createLinearGradient(0, horizonY, 0, height);
      wetGrad.addColorStop(0, isNight ? 'rgba(30, 58, 138, 0.24)' : 'rgba(148, 163, 184, 0.18)');
      wetGrad.addColorStop(1, isNight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(100, 116, 139, 0.09)');
      ctx.fillStyle = wetGrad;
      ctx.fillRect(0, horizonY, width, height - horizonY);

      if (this.lightningAlpha > 0.05) {
        ctx.fillStyle = `rgba(224, 242, 254, ${this.lightningAlpha * 0.45})`;
        ctx.fillRect(0, horizonY, width, height - horizonY);
      }

      const streakColors = isNight
        ? ['rgba(56, 189, 248, 0.26)', 'rgba(251, 146, 60, 0.22)', 'rgba(232, 121, 249, 0.20)']
        : ['rgba(224, 242, 254, 0.26)', 'rgba(186, 230, 253, 0.20)'];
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
   * Renders atmospheric screen-space weather overlays & screen-space masks:
   * - Rainy: optical horizon mist blur + peripheral condensation mask + lens splatter ripples & sliding droplets + rain streaks + thunder flash.
   * - Sandstorm: billowing ochre dust-curtain visibility blur + dense sand streaks + grit lens ticks + amber occlusion mask + gust cue.
   * - Gale / Dusk / Night Market: crosswind ribbons, tumbling leaves, volumetric sunbeams & embers.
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
    const blend = this.transitionBlend;
    ctx.save();

    if (isNight) {
      const haze = ctx.createLinearGradient(0, horizonY - 24, 0, horizonY + 110);
      haze.addColorStop(
        0,
        weather === 'rainy'
          ? 'rgba(30, 41, 82, 0.24)'
          : weather === 'sandstorm'
          ? 'rgba(120, 53, 15, 0.24)'
          : 'rgba(88, 28, 135, 0.14)'
      );
      haze.addColorStop(0.5, weather === 'rainy' ? 'rgba(56, 189, 248, 0.08)' : 'rgba(251, 146, 60, 0.10)');
      haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, horizonY - 24, width, 134);
    }

    if (weather === 'dusk') {
      // 1. Warm amber-rose sunset atmospheric wash
      const duskTint = ctx.createLinearGradient(0, 0, 0, height);
      duskTint.addColorStop(0, `rgba(251, 146, 60, ${0.14 * blend})`);
      duskTint.addColorStop(0.35, `rgba(253, 224, 71, ${0.1 * blend})`);
      duskTint.addColorStop(1, `rgba(124, 45, 18, ${0.12 * blend})`);
      ctx.fillStyle = duskTint;
      ctx.fillRect(0, 0, width, height);

      // 2. Volumetric golden god-rays / sunbeams radiating from horizon sunset!
      const glarePulse = 0.65 + 0.35 * Math.sin(this.elapsedTime * 1.8);
      const sunX = width * 0.5;
      const sunY = horizonY - 26;
      const rays = [-0.52, -0.22, 0.16, 0.48];
      for (const ang of rays) {
        ctx.save();
        ctx.translate(sunX, sunY);
        ctx.rotate(ang);
        const rayGrad = ctx.createLinearGradient(0, 0, 0, 420);
        rayGrad.addColorStop(0, `rgba(254, 240, 138, ${0.22 * glarePulse * blend})`);
        rayGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(-12, 0);
        ctx.lineTo(12, 0);
        ctx.lineTo(54, 420);
        ctx.lineTo(-54, 420);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 3. Horizon sunset lens-flare rings (increases visual glare tension)
      ctx.fillStyle = `rgba(254, 240, 138, ${0.16 * glarePulse * blend})`;
      ctx.beginPath();
      ctx.arc(sunX + 26, sunY + 58, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(251, 146, 60, ${0.12 * glarePulse * blend})`;
      ctx.beginPath();
      ctx.arc(sunX - 18, sunY + 95, 24, 0, Math.PI * 2);
      ctx.fill();
    }

    if (weather === 'rainy') {
      // 1. Base storm wash + upper-horizon misty rain-curtain blur (reduces far visual clarity)
      ctx.fillStyle = isNight ? `rgba(15, 23, 42, ${0.20 * blend})` : `rgba(71, 85, 105, ${0.15 * blend})`;
      ctx.fillRect(0, 0, width, height);

      const rainCurtainBlur = ctx.createLinearGradient(0, horizonY - 35, 0, horizonY + 230);
      rainCurtainBlur.addColorStop(
        0,
        isNight ? `rgba(30, 58, 138, ${0.36 * blend})` : `rgba(203, 213, 225, ${0.42 * blend})`
      );
      rainCurtainBlur.addColorStop(
        0.45,
        isNight ? `rgba(30, 41, 59, ${0.22 * blend})` : `rgba(226, 232, 240, ${0.24 * blend})`
      );
      rainCurtainBlur.addColorStop(1, 'rgba(203, 213, 225, 0)');
      ctx.fillStyle = rainCurtainBlur;
      ctx.fillRect(0, horizonY - 35, width, 265);

      // 2. Peripheral wet-visor optical condensation mask (soft edge blur framing center lane)
      const visorBlur = ctx.createRadialGradient(width * 0.5, height * 0.56, 88, width * 0.5, height * 0.54, 275);
      visorBlur.addColorStop(0, 'rgba(186, 230, 253, 0)');
      visorBlur.addColorStop(
        0.65,
        isNight ? `rgba(30, 58, 138, ${0.14 * blend})` : `rgba(148, 163, 184, ${0.14 * blend})`
      );
      visorBlur.addColorStop(
        1,
        isNight ? `rgba(15, 23, 42, ${0.34 * blend})` : `rgba(100, 116, 139, ${0.28 * blend})`
      );
      ctx.fillStyle = visorBlur;
      ctx.fillRect(0, 0, width, height);

      if (this.lightningAlpha > 0.01 && !platform.getReducedMotion()) {
        ctx.fillStyle = `rgba(224, 242, 254, ${this.lightningAlpha * 0.34})`;
        ctx.fillRect(0, 0, width, height);
      }

      // 3. Diagonal falling rain streaks
      const tiltX = lateralWind * 0.28 - 7;
      ctx.lineCap = 'round';
      for (const d of this.rainDrops) {
        const alpha = (d.depth > 0.8 ? 0.58 : 0.32) * blend;
        ctx.strokeStyle = isNight
          ? `rgba(186, 230, 253, ${alpha})`
          : `rgba(224, 242, 254, ${alpha + 0.08})`;
        ctx.lineWidth = d.depth > 0.8 ? 1.85 : 1.15;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + tiltX * d.depth, d.y + d.len);
        ctx.stroke();
      }

      // 4. Camera-lens screen-space raindrop splatter impacts (expanding ring + radial micro-droplets)
      for (const sp of this.screenSplatters) {
        if (!sp.active || sp.isSand) continue;
        const p = 1 - sp.life / sp.maxLife;
        const fade = (1 - p) * blend;
        const r = 2.5 + sp.maxRadius * (1 - (1 - p) * (1 - p));
        // Outer ripple ring
        ctx.strokeStyle = `rgba(224, 242, 254, ${0.65 * fade})`;
        ctx.lineWidth = 1.5 - p * 0.7;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.stroke();

        // Inner refractive droplet core
        ctx.fillStyle = `rgba(186, 230, 253, ${0.42 * fade})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, Math.max(1.2, sp.maxRadius * 0.22 * (1 - p * 0.45)), 0, Math.PI * 2);
        ctx.fill();

        // 5 radial micro-splash streaks
        ctx.strokeStyle = `rgba(240, 249, 255, ${0.58 * fade})`;
        ctx.lineWidth = 1.1;
        for (let k = 0; k < 5; k++) {
          const ang = sp.seed + (Math.PI * 2 * k) / 5;
          const innerR = r * 0.68;
          const outerR = r + 3.2 * (1 - p * 0.5);
          ctx.beginPath();
          ctx.moveTo(sp.x + Math.cos(ang) * innerR, sp.y + Math.sin(ang) * innerR);
          ctx.lineTo(sp.x + Math.cos(ang) * outerR, sp.y + Math.sin(ang) * outerR);
          ctx.stroke();
        }
      }

      // 5. Glossy water beads clinging & sliding down the camera lens
      for (const ld of this.lensDrops) {
        ctx.fillStyle = `rgba(224, 242, 254, ${ld.alpha * blend})`;
        ctx.strokeStyle = `rgba(56, 189, 248, ${ld.alpha * 0.85 * blend})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(ld.x, ld.y, ld.r, ld.r * 1.32, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = `rgba(255, 255, 255, ${ld.alpha * 0.9 * blend})`;
        ctx.beginPath();
        ctx.arc(ld.x - ld.r * 0.28, ld.y - ld.r * 0.35, Math.max(0.7, ld.r * 0.28), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (weather === 'sandstorm') {
      // 1. Ochre sandstorm atmospheric blur wash + thick horizon dust wall
      const dustHaze = ctx.createLinearGradient(0, 0, 0, height);
      dustHaze.addColorStop(0, `rgba(146, 64, 14, ${0.28 * blend})`);
      dustHaze.addColorStop(0.32, `rgba(217, 119, 6, ${0.26 * blend})`);
      dustHaze.addColorStop(0.68, `rgba(245, 158, 11, ${0.14 * blend})`);
      dustHaze.addColorStop(1, `rgba(120, 53, 15, ${0.24 * blend})`);
      ctx.fillStyle = dustHaze;
      ctx.fillRect(0, 0, width, height);

      // 2. Billowing soft dust-curtain clouds diffusing distant sightlines (visual blur mask)
      for (const sc of this.sandClouds) {
        const pulse = 0.85 + 0.15 * Math.sin(this.elapsedTime * 1.9 + sc.phase);
        const cy = sc.y + Math.sin(this.elapsedTime * 1.2 + sc.phase) * 8;
        const cg = ctx.createRadialGradient(sc.x, cy, sc.ry * 0.2, sc.x, cy, sc.rx);
        cg.addColorStop(0, `rgba(253, 230, 138, ${sc.alpha * pulse * blend})`);
        cg.addColorStop(0.55, `rgba(217, 119, 6, ${sc.alpha * 0.72 * pulse * blend})`);
        cg.addColorStop(1, 'rgba(217, 119, 6, 0)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(sc.x, cy, sc.rx, sc.ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Swirling sand-grit lens impact ticks on screen glass
      for (const sp of this.screenSplatters) {
        if (!sp.active || !sp.isSand) continue;
        const p = 1 - sp.life / sp.maxLife;
        const fade = (1 - p) * blend;
        ctx.strokeStyle = `rgba(254, 243, 199, ${0.52 * fade})`;
        ctx.lineWidth = 1.2;
        const ang = sp.seed * 0.4 + Math.atan2(6, Math.sign(lateralWind || 1) * 18);
        const len = sp.maxRadius * (0.6 + p * 0.8);
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(sp.x + Math.cos(ang) * len, sp.y + Math.sin(ang) * len);
        ctx.stroke();
        ctx.fillStyle = `rgba(180, 83, 9, ${0.65 * fade})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Peripheral sandy occlusion vignette narrowing visual focus
      const sandVig = ctx.createRadialGradient(width * 0.5, height * 0.58, 92, width * 0.5, height * 0.54, 272);
      sandVig.addColorStop(0, 'rgba(217, 119, 6, 0)');
      sandVig.addColorStop(0.68, `rgba(180, 83, 9, ${0.18 * blend})`);
      sandVig.addColorStop(1, `rgba(120, 53, 15, ${0.38 * blend})`);
      ctx.fillStyle = sandVig;
      ctx.fillRect(0, 0, width, height);
    }

    // Wind lines & gale / sandstorm crosswind ribbons + tumbling leaves/grit
    const showWindLines =
      weather === 'gale' ||
      weather === 'sandstorm' ||
      weather === 'rush_hour' ||
      weather === 'rainy' ||
      isAccelerating ||
      speed > 210;
    if (showWindLines) {
      const intensity =
        weather === 'sandstorm'
          ? 1.3 * blend
          : weather === 'gale'
          ? 1.15 * blend
          : weather === 'rush_hour'
          ? 1.0 * blend
          : weather === 'rainy'
          ? 0.65 * blend
          : isAccelerating
          ? 0.85
          : Math.min(0.6, (speed - 210) / 110);
      const leanX = lateralWind * (weather === 'sandstorm' ? 0.52 : 0.42);
      ctx.lineCap = 'round';
      for (let i = 0; i < this.windLines.length; i++) {
        const w = this.windLines[i];
        if (weather === 'sunny' && Math.abs(w.x - width * 0.5) < 62) continue;
        const a = Math.min(0.78, w.alpha * intensity);
        ctx.strokeStyle =
          weather === 'sandstorm'
            ? `rgba(253, 230, 138, ${a})`
            : weather === 'gale'
            ? `rgba(153, 246, 228, ${a})`
            : weather === 'rush_hour' && isNight
            ? `rgba(253, 224, 71, ${a * 0.85})`
            : `rgba(255, 253, 245, ${a})`;
        ctx.lineWidth = weather === 'sandstorm' ? w.width * 1.45 : weather === 'gale' ? w.width * 1.35 : w.width;
        ctx.beginPath();
        ctx.moveTo(w.x, w.y);
        ctx.lineTo(w.x + leanX, w.y + w.len * (0.75 + 0.45 * intensity));
        ctx.stroke();
      }
    }

    if (weather === 'gale' || weather === 'rush_hour' || weather === 'sandstorm') {
      for (let i = 0; i < this.leaves.length; i++) {
        const lf = this.leaves[i];
        ctx.save();
        ctx.globalAlpha = (weather === 'gale' || weather === 'sandstorm' ? 0.92 : 0.65) * blend;
        ctx.translate(lf.x, lf.y);
        ctx.rotate(lf.rot);
        ctx.fillStyle = weather === 'sandstorm' ? (i % 2 === 0 ? '#D97706' : '#B45309') : lf.color;
        ctx.strokeStyle = '#4A2C18';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const scale = weather === 'sandstorm' ? 0.78 : 1.0;
        ctx.ellipse(0, 0, lf.size * scale, lf.size * 0.48 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Edge crosswind direction cue when gusts are strong!
      if (this.isGustPeak(phase, weather)) {
        const windRight = lateralWind > 0;
        const pulse = 0.55 + 0.45 * Math.sin(this.elapsedTime * 11);
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.fillStyle = weather === 'sandstorm' ? 'rgba(180, 83, 9, 0.9)' : 'rgba(13, 148, 136, 0.86)';
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = 1.6;
        const bx = windRight ? 16 : width - 96;
        const by = 290;
        ctx.beginPath();
        ctx.roundRect(bx, by, 80, 24, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const cueLabel =
          weather === 'sandstorm'
            ? windRight
              ? '沙尘横扫 →'
              : '← 沙尘横扫'
            : windRight
            ? '强侧风 →'
            : '← 强侧风';
        ctx.fillText(cueLabel, bx + 40, by + 12);
        ctx.restore();
      }
    }

    // Floating dusk motes, night-market embers, & swirling sand particles
    if (isNight || weather === 'dusk' || weather === 'rush_hour' || weather === 'sandstorm') {
      for (const m of this.motes) {
        const flicker = 0.4 + 0.4 * Math.sin(this.elapsedTime * 3.5 + m.phase);
        ctx.globalAlpha = flicker * (weather === 'rainy' ? 0.45 : weather === 'sandstorm' ? 0.88 : 0.78) * blend;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, weather === 'sandstorm' ? m.size * 1.15 : m.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (traction < 0.6) {
      const slipAlpha = Math.min(0.28, (0.6 - traction) * 1.35);
      const edgeGrad = ctx.createRadialGradient(width * 0.5, height * 0.65, 110, width * 0.5, height * 0.65, 280);
      edgeGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
      edgeGrad.addColorStop(
        1,
        weather === 'sandstorm' ? `rgba(217, 119, 6, ${slipAlpha})` : `rgba(56, 189, 248, ${slipAlpha})`
      );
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

/** Tutorial hint with a screen position near the target control it refers to. */
interface TutorialHint {
  text: string;
  /** Y for the hint strip, placed adjacent to the target control. */
  y: number;
  /** Optional target control centre; draws a pulsing highlight + pointer. */
  target?: { x: number; y: number; w: number; h: number };
}

/** A neighbor enters the codex after two successful deliveries. */
const CODEX_UNLOCK_DELIVERIES = 2;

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
  public currentLevel: number = 1;
  public maxUnlockedLevel: number = 1;
  public mapActiveDistrictIdx: number = 0;
  public currentBoxId: string = 'b0';
  public currentVehicleId: string = 'v0';
  public currentAccessoryId: string = 'a0';
  public currentSkinId: string = 's0';
  public currentTowerSkinId: string = 't0';
  public unlockedBoxes: string[] = ['b0'];
  public unlockedVehicles: string[] = ['v0'];
  public unlockedAccessories: string[] = ['a0'];
  public unlockedSkins: string[] = ['s0'];
  public unlockedTowerSkins: string[] = ['t0'];
  public neighbors: NeighborProfile[] = INITIAL_NEIGHBORS.map((n) => ({ ...n }));

  // Today's Real Stats & Daily King Leaderboard System
  public todayDate: string = '';
  public todayEarnings: number = 0;
  public todayDeliveries: number = 0;
  public todayBestRun: number = 0;
  public todayMaxTower: number = 0;
  public todayRuns: number = 0;
  public todayCleanRuns: number = 0;
  public todayIntactRuns: number = 0;
  public catHijackCount: number = 1;
  public leaderboardTab: 'earnings' | 'tower' | 'single' | 'clean' | 'intact' = 'earnings';
  public showReceiptPoster: boolean = false;

  // Subsystems
  public packing: PackingSystem = new PackingSystem();
  public pickup: PickupSystem = new PickupSystem();
  public driving: DrivingSystem = new DrivingSystem();
  public obstacleManager: ObstacleManager = new ObstacleManager();
  public suddenEventManager: SuddenEventManager = new SuddenEventManager();
  public hudManager: HUDManager = new HUDManager();
  // 2D Cargo Grid System [row][col]: stores placed parcel ID, '__BLOCKED__', or null when empty
  public cargoGrid: (string | null)[][] = [];
  private currentBlockedCells: { gx: number; gy: number }[] = [];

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

  // P0 collision consequences: crash stun / invulnerability / clean-run tracking
  private crashTimer: number = 0;
  private crashInvulnTimer: number = 0;
  private runCollisions: number = 0;
  private runCleanBonus: number = 0;
  private runFirstClearBonus: number = 0;
  private runFestivalReward: number = 0;
  private runCargoLoss: number = 0;
  private failStreak: number = 0;
  private failStreakLevel: number = 1;
  private assistBonusActive: boolean = false;
  private districtTutorialText: string = '';
  private districtTutorialTimer: number = 0;
  private lastCollisionHint: number = -99;
  private repairAdUsed: boolean = false;
  private repairOfferTimer: number = 0;
  private adShowing: boolean = false;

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
  /** Cosmetic-only clock. Frozen by reduced motion; gameplay timers keep running. */
  private visualTime: number = 0;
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
  private runRoadPickups: number = 0;
  private runEventDodges: number = 0;
  private runEventBonus: number = 0;
  private levelPassed: boolean = false;
  private runExpired: number = 0;
  private runTimeoutPenalty: number = 0;
  private runRating: 1 | 2 | 3 = 3;
  private runRatingBonus: number = 0;
  private newlyUnlockedNames: string[] = [];
  private adBonusClaimed: boolean = false;
  private adPending: boolean = false;

  // Bullet-time pickup modal during driving
  private pendingPickup: { active: boolean; timer: number; reward: number } = {
    active: false,
    timer: 0,
    reward: 75,
  };

  // Cargo-tower prototype: straps, stability meter, braking pitch, slipping parcel & lost-cargo bookkeeping
  private strapBound: boolean = false;
  private strapsRemaining: number = 1;
  private strapsMax: number = 1;
  private towerRisk: number = 0;
  private towerSway: number = 0;
  private towerPitch: number = 0;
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
  private towerCatchCount: number = 0;
  private towerMaxLayers: number = 0;
  private towerPeakTypes: ParcelType[] = [];

  // Festival challenge state
  private isFestivalChallenge: boolean = false;
  private activeFestival: FestivalId | null = null;
  private festivalBestScore: number = 0;
  private showFestivalBoard: boolean = false;
  private challengeMode: ChallengeMode | null = null;
  private challengeBoardMode: ChallengeMode | null = null;
  private dailyRng: (() => number) | null = null;
  public festivalBadges: string[] = [];
  private doorstep: {
    timer: number;
    maxTimer: number;
    name: string;
    door: string;
    landmarkLabel: string;
    storyTitle: string;
    line: string;
    unboxLine: string;
    unboxOutcome: 'delight' | 'cat_hijack' | 'oops';
    payout: number;
    customerId: NeighborProfile['id'];
    parcelName: string;
    fragileBroken: boolean;
  } | null = null;

  // UI Substates
  private garageTab: GarageTab = 'box';
  private garagePage: number = 0;
  private codexSelectedIdx: number = -1;
  private codexPage: number = 0; // 0 = 老街坊 (1-4), 1 = 新潮客 (5-8)
  private codexActionMode: NpcActionMode = 'auto';
  private lobbyNotice: { text: string; timer: number } = { text: '', timer: 0 };
  private tutorialSwiped: boolean = false;
  private tutorialSkipLevels: number[] = [];
  private tutorialTracked: Set<string> = new Set();
  private tutorialSkipHit: { x: number; y: number; w: number; h: number } | null = null;

  // Active delivery orders mapped to packed cargo
  public activeDeliveryOrders: DeliveryOrder[] = [];
  public remainingParcels: ParcelInstance[] = [];

  // Pointer Drag & Swipe Tracking
  private pointerDown: boolean = false;
  private tapFeedbackUntil: number = 0;
  private tapFeedbackX: number = 0;
  private tapFeedbackY: number = 0;
  private pointerStart: PointerEventData = { x: 0, y: 0, isTouch: false };
  private pointerCurrent: PointerEventData = { x: 0, y: 0, isTouch: false };
  private dragTrayIdx: number | null = null;
  private dragPlacedIdx: number | null = null;
  private isDraggingParcel: boolean = false;
  private packingPointerHandled: boolean = false;
  private swipeHandled: boolean = false;
  private holdAccelPointer: boolean = false;
  private holdBrakePointer: boolean = false;
  private contextBoostTimer: number = 0;
  private contextBrakeTimer: number = 0;
  private contextCooldown: number = 0;
  private heldKeys: Set<string> = new Set();

  // Stylized 2.5D RoadRenderer & Atmospheric WeatherEffectLayer Modules
  public roadRenderer: RoadRenderer = new RoadRenderer();
  public weatherLayer: WeatherEffectLayer = new WeatherEffectLayer();
  public particleSystem: GameParticleSystem = new GameParticleSystem(90);
  public roadTraction: number = 1.0;
  private wetSlipTimer: number = 0;
  private brakeParticleTimer: number = 0;
  private rainWakeTimer: number = 0;
  private weatherSchedule: WeatherType[] = ['sunny', 'dusk', 'rainy'];
  private weatherStageIdx: number = 0;
  private weatherCycleTimer: number = 13.0;
  private weatherAlert: { text: string; color: string; timer: number } | null = null;
  private departCountdown: number = 0;
  private departCountdownLastSec: number = 0;
  private departGoBannerTimer: number = 0;

  constructor() {
    this.loadSave();
    void refreshRemoteConfig();
    void leaderboard.flushPending();
    track('app_launch', {
      level: this.currentLevel,
      maxUnlocked: this.maxUnlockedLevel,
      coins: this.coins,
      deliveries: this.totalDeliveries,
    });
    this.stateManager.registerHandlers({
      LOBBY: (dt) => this.updateLobbyState(dt),
      GARAGE: (dt) => this.updateGarageState(dt),
      PICKUP: (dt) => this.updatePickupState(dt),
      PACKING: (dt) => this.updatePackingState(dt),
      DRIVING: (dt) => this.updateDrivingState(dt),
      GAMEOVER: (dt) => this.updateGameOverState(dt),
    });
  }

  public getActiveLevelConfig(): LevelConfig {
    if (this.isFestivalChallenge) {
      const base = getLevelConfig(Math.max(9, this.currentLevel));
      return {
        ...base,
        name: `节日挑战 · ${getFestivalById(this.activeFestival)?.name ?? '老街节日'}`,
        goalDeliveries: 5,
        isTutorial: false,
        mechanics: {
          ...base.mechanics,
          towerPhysics: true,
          strap: true,
          urgency: true,
          weather: true,
          suddenEvent: true,
          pedals: true,
          horn: true,
          gateMode: 'pair',
        },
      };
    }
    if (this.challengeMode) {
      const base = getLevelConfig(Math.max(9, this.currentLevel));
      return {
        ...base,
        name:
          this.challengeMode === 'daily'
            ? '每日挑战 · 老街限时'
            : '无尽冲分 · 老街连送',
        goalDeliveries: this.challengeMode === 'daily' ? 5 : 999,
        isTutorial: false,
        mechanics: {
          ...base.mechanics,
          towerPhysics: true,
          strap: true,
          urgency: true,
          weather: true,
          suddenEvent: true,
          pedals: true,
          horn: true,
          gateMode: 'pair',
        },
      };
    }
    return getLevelConfig(this.currentLevel);
  }

  public getActiveDistrict(): DistrictThemeConfig {
    return DISTRICT_THEMES[this.getActiveLevelConfig().district];
  }

  /** Deterministic 32-bit PRNG so every player gets the same daily shelf/traffic. */
  private mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  private createDailyRng(): () => number {
    const now = new Date();
    const seed =
      ((now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate()) ^ 0x9e3779b9) >>> 0;
    return this.mulberry32(seed);
  }

  /** Dock crosswind: steady push plus a faster gust, counter-steer with lanes. */
  private getDistrictWindBonus(): number {
    if (this.getActiveDistrict().specialMechanic !== 'crosswind') return 0;
    return Math.sin(this.animTime * 0.85) * 18 + Math.sin(this.animTime * 2.1) * 5;
  }

  /** Mountain slope: slow lateral lean that raises tower risk on top of lane inertia. */
  private getDistrictSlope(): number {
    if (this.getActiveDistrict().specialMechanic !== 'slope') return 0;
    return Math.sin(this.animTime * 0.4 + this.driving.trackScrollY * 0.0008) * 0.1;
  }

  private syncPhaseWithLevel(): void {
    this.phase = this.getActiveDistrict().visualPhase;
  }

  /**
   * Dimension 1 (Lv4+): Generates tricky notched/L-shaped cargo box constraints ("加固禁放格")
   * calibrated to the player's current box dimensions so packing always remains solvable.
   */
  private generateBlockedCellsForLevel(cols: number, rows: number, requestedCount: number, level: number): { gx: number; gy: number }[] {
    if (requestedCount <= 0) return [];
    const total = cols * rows;
    const maxAllowed = total <= 6 ? 1 : total <= 8 ? 2 : 3;
    const count = Math.min(requestedCount, maxAllowed);

    // Deterministic corner/edge brace patterns that create L-shaped or notched layouts without soft-locking
    const patterns: { gx: number; gy: number }[][] = [
      [{ gx: cols - 1, gy: 0 }, { gx: 0, gy: rows - 1 }, { gx: cols - 1, gy: rows - 1 }],
      [{ gx: 0, gy: 0 }, { gx: cols - 1, gy: rows - 1 }, { gx: 0, gy: rows - 1 }],
      [{ gx: cols - 1, gy: rows - 1 }, { gx: cols - 1, gy: 0 }, { gx: Math.min(cols - 1, 1), gy: rows - 1 }],
    ];
    const pat = patterns[(Math.max(0, level - 4)) % patterns.length];
    return pat.slice(0, count);
  }

  private loadSave(): void {
    this.coins = platform.loadData('coins', 280);
    this.totalDeliveries = platform.loadData('totalDeliveries', 0);
    this.bestReward = platform.loadData('bestReward', 0);
    this.currentLevel = Math.max(1, platform.loadData('currentLevel', 1));
    this.maxUnlockedLevel = Math.max(this.currentLevel, platform.loadData('maxUnlockedLevel', 1));
    this.currentBoxId = platform.loadData('boxId', 'b0');
    this.currentVehicleId = platform.loadData('vehicleId', 'v0');
    this.currentAccessoryId = platform.loadData('accessoryId', 'a0');
    this.currentSkinId = platform.loadData('skinId', 's0');
    this.currentTowerSkinId = platform.loadData('towerSkinId', 't0');
    this.unlockedBoxes = platform.loadData('unlockedBoxes', ['b0']);
    this.unlockedVehicles = platform.loadData('unlockedVehicles', ['v0']);
    this.unlockedAccessories = platform.loadData('unlockedAccessories', ['a0']);
    this.unlockedSkins = platform.loadData('unlockedSkins', ['s0']);
    if (!this.unlockedSkins.includes('s0')) this.unlockedSkins.push('s0');
    this.unlockedTowerSkins = platform.loadData('unlockedTowerSkins', ['t0']);
    if (!this.unlockedTowerSkins.includes('t0')) this.unlockedTowerSkins.push('t0');
    this.festivalBestScore = platform.loadData('festivalBestScore', 0);
    this.festivalBadges = platform.loadData<string[]>('festivalBadges', []);
    this.catHijackCount = platform.loadData('catHijackCount', 1);
    this.tutorialSkipLevels = platform.loadData<number[]>('tutorialSkipLevels', []);
    this.failStreak = platform.loadData('failStreak', 0);
    this.failStreakLevel = platform.loadData('failStreakLevel', this.currentLevel);
    if (this.failStreakLevel !== this.currentLevel) {
      this.failStreak = 0;
      this.failStreakLevel = this.currentLevel;
    }

    // Real Daily King date-based tracking
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const savedDate = platform.loadData('todayDate', '');
    if (savedDate !== todayStr) {
      this.todayDate = todayStr;
      this.todayEarnings = 0;
      this.todayDeliveries = 0;
      this.todayBestRun = 0;
      this.todayMaxTower = 0;
      this.todayRuns = 0;
      this.todayCleanRuns = 0;
      this.todayIntactRuns = 0;
      platform.saveData('todayDate', todayStr);
      platform.saveData('todayEarnings', 0);
      platform.saveData('todayDeliveries', 0);
      platform.saveData('todayBestRun', 0);
      platform.saveData('todayMaxTower', 0);
      platform.saveData('todayRuns', 0);
      platform.saveData('todayCleanRuns', 0);
      platform.saveData('todayIntactRuns', 0);
    } else {
      this.todayDate = todayStr;
      this.todayEarnings = platform.loadData('todayEarnings', 0);
      this.todayDeliveries = platform.loadData('todayDeliveries', 0);
      this.todayBestRun = platform.loadData('todayBestRun', 0);
      this.todayMaxTower = platform.loadData('todayMaxTower', 0);
      this.todayRuns = platform.loadData('todayRuns', 0);
      this.todayCleanRuns = platform.loadData('todayCleanRuns', 0);
      this.todayIntactRuns = platform.loadData('todayIntactRuns', 0);
    }

    const savedNeighbors = platform.loadData<NeighborProfile[] | null>('neighbors', null);
    if (savedNeighbors && Array.isArray(savedNeighbors)) {
      this.neighbors = INITIAL_NEIGHBORS.map((def) => {
        const found = savedNeighbors.find((sn) => sn && sn.id === def.id);
        const savedCount = found && typeof found.deliveries === 'number' ? found.deliveries : 0;
        // Repair older saves polluted by the unrestricted destination pool.
        const available = this.maxUnlockedLevel >= (NEIGHBOR_UNLOCK_LEVEL[def.id] ?? 1);
        return { ...def, deliveries: available ? savedCount : 0 };
      });
    }
    this.syncPhaseWithLevel();
  }

  private saveProgress(): void {
    platform.saveData('coins', this.coins);
    platform.saveData('totalDeliveries', this.totalDeliveries);
    platform.saveData('bestReward', this.bestReward);
    platform.saveData('currentLevel', this.currentLevel);
    platform.saveData('maxUnlockedLevel', this.maxUnlockedLevel);
    platform.saveData('boxId', this.currentBoxId);
    platform.saveData('vehicleId', this.currentVehicleId);
    platform.saveData('accessoryId', this.currentAccessoryId);
    platform.saveData('skinId', this.currentSkinId);
    platform.saveData('towerSkinId', this.currentTowerSkinId);
    platform.saveData('unlockedBoxes', this.unlockedBoxes);
    platform.saveData('unlockedVehicles', this.unlockedVehicles);
    platform.saveData('unlockedAccessories', this.unlockedAccessories);
    platform.saveData('unlockedSkins', this.unlockedSkins);
    platform.saveData('unlockedTowerSkins', this.unlockedTowerSkins);
    platform.saveData('festivalBestScore', this.festivalBestScore);
    platform.saveData('festivalBadges', this.festivalBadges);
    platform.saveData('catHijackCount', this.catHijackCount);
    platform.saveData('todayDate', this.todayDate);
    platform.saveData('todayEarnings', this.todayEarnings);
    platform.saveData('todayDeliveries', this.todayDeliveries);
    platform.saveData('todayBestRun', this.todayBestRun);
    platform.saveData('todayMaxTower', this.todayMaxTower);
    platform.saveData('todayRuns', this.todayRuns);
    platform.saveData('todayCleanRuns', this.todayCleanRuns);
    platform.saveData('todayIntactRuns', this.todayIntactRuns);
    platform.saveData('neighbors', this.neighbors);
    platform.saveData('tutorialSkipLevels', this.tutorialSkipLevels);
    platform.saveData('failStreak', this.failStreak);
    platform.saveData('failStreakLevel', this.failStreakLevel);
  }

  private getCurrentBox() {
    return BOX_UPGRADES.find((b) => b.id === this.currentBoxId) || BOX_UPGRADES[0];
  }

  private getCurrentVehicle() {
    const base = VEHICLE_UPGRADES.find((v) => v.id === this.currentVehicleId) || VEHICLE_UPGRADES[0];
    const skin = SCOOTER_SKINS.find((s) => s.id === this.currentSkinId);
    if (!skin?.bodyColor) return base;
    return {
      ...base,
      color: skin.bodyColor,
      accentColor: skin.accentColor ?? base.accentColor,
    };
  }

  private getCurrentSkinName(): string {
    return SCOOTER_SKINS.find((s) => s.id === this.currentSkinId)?.name ?? '原厂黄';
  }

  private getTowerSkin() {
    return TOWER_SKINS.find((s) => s.id === this.currentTowerSkinId) ?? TOWER_SKINS[0];
  }

  private getTowerSkinName(): string {
    return this.getTowerSkin().name;
  }

  private getCurrentAccessory() {
    return ACCESSORY_UPGRADES.find((a) => a.id === this.currentAccessoryId) || ACCESSORY_UPGRADES[0];
  }

  private getPlayerShareName(): string {
    const rank = getRiderRank(this.totalDeliveries).current;
    return `你·Lv.${rank.level}${rank.title}`;
  }

  private showNotice(text: string): void {
    this.lobbyNotice = { text, timer: 2.0 };
  }

  /** Tutorial only runs for the first pass of levels 1-3 and can be skipped. */
  private tutorialActive(): boolean {
    return (
      getRemoteConfig().tutorialEnabled &&
      this.currentLevel <= 3 &&
      this.maxUnlockedLevel <= this.currentLevel &&
      !this.tutorialSkipLevels.includes(this.currentLevel)
    );
  }

  private trackTutorial(step: string): void {
    if (!this.tutorialActive()) return;
    const key = `${this.currentLevel}:${step}`;
    if (this.tutorialTracked.has(key)) return;
    this.tutorialTracked.add(key);
    track('tutorial_step', { level: this.currentLevel, step });
  }

  private skipTutorial(): void {
    const lv = this.currentLevel;
    this.trackTutorial('skip');
    if (!this.tutorialSkipLevels.includes(lv)) {
      this.tutorialSkipLevels.push(lv);
      platform.saveData('tutorialSkipLevels', this.tutorialSkipLevels);
    platform.saveData('failStreak', this.failStreak);
    platform.saveData('failStreakLevel', this.failStreakLevel);
    }
    this.tutorialSkipHit = null;
    this.showNotice('已跳过本关教学');
    platform.playSound('tap');
  }

  private checkTutorialSkip(x: number, y: number): boolean {
    if (!this.tutorialActive() || !this.tutorialSkipHit) return false;
    const h = this.tutorialSkipHit;
    if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) {
      this.skipTutorial();
      return true;
    }
    return false;
  }

  private getTutorialHint(): TutorialHint | null {
    if (!this.tutorialActive()) return null;
    const level = this.currentLevel;
    // Pickup: cards start at y=112 in a 2-col grid; the CTA sits at y=586.
    if (this.state === 'PICKUP') {
      if (level === 1) {
        if (this.pickup.count === 0) {
          return { text: '① 点选 1 件包裹', y: 86, target: { x: 100, y: 162, w: 160, h: 100 } };
        }
        return { text: '② 点右下「扫码装车」', y: 552, target: { x: 271, y: 612, w: 171, h: 52 } };
      }
      if (level === 2) return { text: '挑 2 件，货塔会晃，重的放低', y: 86, target: { x: 100, y: 162, w: 160, h: 100 } };
      return { text: '挑 2 件不同目的地，路上要选门', y: 86, target: { x: 100, y: 162, w: 160, h: 100 } };
    }
    // Packing: strap button top-right, tray at y=530, depart CTA at y=594.
    if (this.state === 'PACKING') {
      if (level === 1) {
        if (this.packing.placed.length === 0) {
          return { text: '① 点下面包裹，再点货架位置叠上去', y: 470, target: { x: 187, y: 550, w: 320, h: 60 } };
        }
        return { text: '② 点下方「出发派送」', y: 558, target: { x: 242, y: 621, w: 217, h: 54 } };
      }
      if (level === 2) {
        if (!this.strapBound) return { text: '先点右上「绑带」稳住货塔', y: 62, target: { x: 313, y: 33, w: 96, h: 38 } };
        if (this.packing.placed.length === 0) {
          return { text: '把包裹叠上货架', y: 470, target: { x: 187, y: 550, w: 320, h: 60 } };
        }
        return { text: '点下方「出发派送」', y: 558, target: { x: 242, y: 621, w: 217, h: 54 } };
      }
      if (this.packing.placed.length < 2) {
        return { text: '把两件都叠稳，注意重心', y: 470, target: { x: 187, y: 550, w: 320, h: 60 } };
      }
      return { text: '点下方「出发派送」', y: 558, target: { x: 242, y: 621, w: 217, h: 54 } };
    }
    // Driving: gate doors near y=430-560, context button at (318,555).
    if (this.state === 'DRIVING') {
      const goal = this.getActiveLevelConfig().goalDeliveries;
      if (level === 1) {
        if (!this.tutorialSwiped) return { text: '① 向右滑到中间门面', y: 300, target: { x: 187, y: 470, w: 120, h: 120 } };
        return this.runDeliveries < goal
          ? { text: '② 驶入中间绿色门面送达', y: 300, target: { x: 187, y: 470, w: 120, h: 120 } }
          : null;
      }
      if (level === 2) {
        return this.runDeliveries < goal
          ? { text: '转弯慢一点，送达 2 单', y: 300, target: { x: 187, y: 470, w: 120, h: 120 } }
          : null;
      }
      return this.runDeliveries < goal
        ? { text: '两扇门选一扇，先送急的', y: 300, target: { x: 187, y: 470, w: 120, h: 120 } }
        : null;
    }
    return null;
  }

  /** Draws a pulsing ring on the target control and a pointer from the hint strip. */
  private renderTutorialTarget(ctx: CanvasRenderingContext2D, t: { x: number; y: number; w: number; h: number }): void {
    const pulse = platform.getReducedMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(this.visualTime * 5);
    ctx.save();
    ctx.strokeStyle = `rgba(217, 119, 6, ${0.55 + pulse * 0.4})`;
    ctx.lineWidth = 2.5 + pulse;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.roundRect(t.x - t.w / 2 - 4, t.y - t.h / 2 - 4, t.w + 8, t.h + 8, 12);
    ctx.stroke();
    ctx.setLineDash([]);
    // Downward pointer triangle above the target when the hint sits above it.
    ctx.fillStyle = `rgba(217, 119, 6, ${0.7 + pulse * 0.3})`;
    ctx.beginPath();
    const top = t.y - t.h / 2 - 4;
    ctx.moveTo(t.x - 6, top - 10);
    ctx.lineTo(t.x + 6, top - 10);
    ctx.lineTo(t.x, top - 1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private renderTutorialHint(ctx: CanvasRenderingContext2D, hint: TutorialHint): void {
    const { text, y } = hint;
    if (!text) {
      this.tutorialSkipHit = null;
      return;
    }
    if (hint.target) this.renderTutorialTarget(ctx, hint.target);
    const x = 24;
    const w = 327;
    spriteManager.drawCelPanel(ctx, x, y, w, 28, 12, '#FFFBEB', '#D97706', 2.0);
    ctx.fillStyle = '#92400E';
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`👆 ${text}`, x + 10, y + 14, w - 78);
    ctx.fillStyle = '#B45309';
    ctx.textAlign = 'right';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('跳过 ›', x + w - 10, y + 14);
    this.tutorialSkipHit = { x: x + w - 56, y: y + 2, w: 50, h: 24 };
  }

  private updatePickupState(_dt: number): void {
    // Pickup shelf idle tick (selection is tap-driven)
  }

  /** Opens the courier station shelf: the player chooses which parcels to load. */
  public startPicking(festival?: FestivalId, challenge?: ChallengeMode): void {
    this.isFestivalChallenge = !!festival;
    this.activeFestival = festival ?? null;
    this.challengeMode = challenge ?? null;
    if (challenge) {
      track('challenge_start', { mode: challenge, level: this.currentLevel });
    }
    this.dailyRng = challenge === 'daily' ? this.createDailyRng() : null;
    this.obstacleManager.rng = this.dailyRng ?? Math.random;
    this.syncPhaseWithLevel();
    if (this.failStreakLevel !== this.currentLevel) {
      this.failStreak = 0;
      this.failStreakLevel = this.currentLevel;
    }
    const acc = this.getCurrentAccessory();
    const rank = getRiderRank(this.totalDeliveries).current;
    const levelCfg = this.getActiveLevelConfig();
    this.pickup.init(
      acc.freshBonusSec,
      acc.fragileExtraDurability,
      rank,
      levelCfg,
      levelCfg.mechanics.urgency,
      this.dailyRng ?? Math.random
    );
    const festivalDef = getFestivalById(festival);
    if (festivalDef?.parcelNames) {
      for (const parcel of this.pickup.candidates) {
        const themed = festivalDef.parcelNames[parcel.type];
        if (themed) parcel.name = themed;
      }
    }
    if (festival) {
      track('festival_start', { id: festival, level: this.currentLevel });
    }
    this.tutorialTracked.clear();
    this.packingTime = getRemoteConfig().packingTime;
    this.trackTutorial('lobby_cta');
    track('level_start', {
      level: levelCfg.level,
      goal: levelCfg.goalDeliveries,
      gateMode: levelCfg.mechanics.gateMode,
      tower: levelCfg.isTutorial ? 'tutorial' : 'standard',
    });
    this.strapBound = false;
    this.strapsMax =
      this.currentBoxId === 'b2' ||
      this.currentBoxId === 'b3' ||
      this.currentAccessoryId === 'a2' ||
      this.currentAccessoryId === 'a3'
        ? 2
        : 1;
    this.strapsRemaining = this.strapsMax;
    this.state = 'PICKUP';
    platform.playSound('tap');
  }

  /** Commits the picked parcels into the cargo box and opens the packing grid. */
  public startPacking(): void {
    this.syncPhaseWithLevel();
    const box = this.getCurrentBox();
    const chosen = this.pickup.getSelected();
    if (chosen.length === 0) {
      this.showNotice('还没拿件呢，先挑几件包裹');
      return;
    }
    // Option A: packing is a side-view tower, not a 2D grid.
    this.packing.loadTower(chosen, box.towerWidth, box.towerHeight);
    this.currentBlockedCells = [];
    this.packingTime = getRemoteConfig().packingTime;
    this.trackTutorial('pickup_confirm');
    this.dragTrayIdx = null;
    this.dragPlacedIdx = null;
    this.isDraggingParcel = false;
    this.state = 'PACKING';
    platform.playSound('tap');
  }

  /** Limited bungee straps (1-2 per run): prevents drops & calms sway at the cost of slight wind drag. */
  private toggleStrap(): void {
    if (!this.getActiveLevelConfig().mechanics.strap) return;
    if (this.strapBound) {
      this.showNotice('货塔已用弹力带绑紧，稳稳出发！');
      platform.playSound('tap');
      return;
    }
    if (this.strapsRemaining <= 0) {
      this.showNotice('这一趟绑带已经用完啦');
      platform.playSound('tap');
      return;
    }
    if (this.packingTime < STRAP_TIME_COST + 2) {
      this.showNotice('时间不够绑带了，直接出发（可路上补绑）');
      return;
    }
    this.strapBound = true;
    this.strapsRemaining--;
    this.packingTime = Math.max(1, this.packingTime - STRAP_TIME_COST);
    platform.playSound('tape');
    platform.playSound('seal');
    this.showNotice(`绑带绑紧！-${STRAP_TIME_COST}s（余${this.strapsRemaining}条备用）`);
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
   * Rebuilds the 2D cargoGrid occupancy matrix from blocked corner cells + placed parcels.
   */
  public syncCargoGrid(): void {
    const cols = this.packing.cols;
    const rows = this.packing.rows;
    this.initCargoGrid(cols, rows);

    for (const bc of this.packing.blockedCells) {
      if (bc.gy >= 0 && bc.gy < rows && bc.gx >= 0 && bc.gx < cols) {
        this.cargoGrid[bc.gy][bc.gx] = '__BLOCKED__';
      }
    }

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
    if (this.tutorialActive()) {
      const lv = this.getActiveLevelConfig().level;
      if (lv === 2 && !this.strapBound) {
        this.showNotice('第2关先点右上「绑带」稳住货塔');
        return;
      }
      if (lv === 3 && this.packing.placed.length < 2) {
        this.showNotice('第3关要把两件都叠上货架');
        return;
      }
    }

    this.syncPhaseWithLevel();
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const cfg = PHASE_CONFIGS[this.phase];
    const acc = this.getCurrentAccessory();
    const effectiveColorBonus = cfg.colorBonusRate + district.colorBonusBoost;
    this.packingStats = this.packing.computeTowerStats(effectiveColorBonus, cfg.fullLoadMoneyBonus);

    // Weather is introduced at level 5; earlier levels stay sunny and readable.
    const festivalRun = getFestivalById(this.activeFestival);
    if (this.isFestivalChallenge) {
      this.weather = festivalRun?.weather ?? 'sunny';
      this.weatherSchedule = [this.weather];
      this.weatherStageIdx = 0;
      this.weatherCycleTimer = 999;
      this.rainWakeTimer = 0;
      this.weatherAlert = this.buildWeatherAlert(this.weather);
    } else if (levelCfg.mechanics.weather) {
      const templates = district.weatherTemplates;
      this.weatherSchedule = templates[Math.floor(Math.random() * templates.length)];
      this.weatherStageIdx = 0;
      this.weather = this.weatherSchedule[0];
      this.weatherCycleTimer = 13.5;
      this.rainWakeTimer = 0;
      this.weatherAlert = this.buildWeatherAlert(this.weather);
    } else {
      this.weatherSchedule = ['sunny'];
      this.weatherStageIdx = 0;
      this.weather = 'sunny';
      this.weatherCycleTimer = 999;
      this.rainWakeTimer = 0;
      this.weatherAlert = null;
    }

    const startingTime = this.isFestivalChallenge
      ? 120
      : this.challengeMode === 'daily'
        ? 120
        : this.challengeMode === 'endless'
          ? 180
          : cfg.baseTime;
    this.drivingTime = startingTime;
    this.maxDrivingTime = this.challengeMode === 'endless' ? 9999 : startingTime;
    this.assistBonusActive = this.failStreak >= 2;
    if (this.assistBonusActive) {
      this.drivingTime += 5;
      this.maxDrivingTime += 5;
    }
    this.districtTutorialText = '';
    this.districtTutorialTimer = 0;
    const districtNow = this.getActiveDistrict();
    if (districtNow.specialMechanic) {
      const tutorialKey = `districtTutorial_${districtNow.id}`;
      if (!platform.loadData(tutorialKey, false)) {
        this.districtTutorialText =
          districtNow.specialMechanic === 'crosswind'
            ? '横风会推车！提前反向切道，湿滑路面早点刹车'
            : '坡道会让货塔侧倾！上坡收油，站台慢速停靠有奖励';
        this.districtTutorialTimer = 6;
        platform.saveData(tutorialKey, true);
      }
    }
    this.hornCooldown = 0;
    this.maxHornCooldown = acc.hornCooldown;
    this.tutorialSwiped = false;
    this.combo = 0;
    this.maxCombo = 0;
    this.runFreightEarned = Math.round(this.packingStats.baseFreight * 0.4); // advance base
    this.runTipEarned = 0;
    this.runComboBonus = 0;
    this.runDeliveries = 0;
    this.runTotalOrders = 0;
    this.runRoadPickups = 0;
    this.runEventDodges = 0;
    this.runEventBonus = 0;
    this.levelPassed = false;
    this.runExpired = 0;
    this.runTimeoutPenalty = 0;
    this.runRating = 3;
    this.runRatingBonus = 0;
    this.newlyUnlockedNames = [];
    this.adBonusClaimed = false;
    this.adPending = false;
    this.pendingPickup.active = false;
    this.holdAccelPointer = false;
    this.holdBrakePointer = false;
    this.contextBoostTimer = 0;
    this.contextBrakeTimer = 0;
    this.contextCooldown = 0;
    this.crashTimer = 0;
    this.crashInvulnTimer = 0;
    this.runCollisions = 0;
    this.runCleanBonus = 0;
    this.runFirstClearBonus = 0;
    this.runFestivalReward = 0;
    this.runCargoLoss = 0;
    this.repairAdUsed = false;
    this.repairOfferTimer = 0;
    this.adShowing = false;

    // Cargo-tower prototype run state
    this.towerRisk = 0;
    this.towerSway = 0;
    this.towerPitch = 0;
    this.towerOverPrev = false;
    this.towerBurstCooldown = 0;
    this.towerDrop = null;
    this.towerLostCount = 0;
    this.towerLostPenalty = 0;
    this.towerCatchCount = 0;
    this.towerMaxLayers = this.packing.placed.length;
    this.towerPeakTypes = this.getTowerStack(this.packing.placed.map((p) => p.parcel)).map((p) => p.type);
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
    const orderSidePref = new Map<string, 0 | 2>();
    const availableNeighbors = getNeighborsForLevel(this.neighbors, this.getActiveLevelConfig().level);
    const rawOrders: DeliveryOrder[] = this.packing.placed.map((item, idx) => {
      // Destination is chosen on the pickup shelf; fall back within this district's available neighbors.
      let nb = item.parcel.destId
        ? availableNeighbors.find((n) => n.id === item.parcel.destId)
        : undefined;
      if (!nb || usedDestinations.has(nb.id)) {
        nb =
          availableNeighbors.find((n) => !usedDestinations.has(n.id) && n.favParcel === item.parcel.name) ??
          availableNeighbors.find((n) => !usedDestinations.has(n.id)) ??
          availableNeighbors[idx % availableNeighbors.length];
      }
      usedDestinations.add(nb.id);
      const urgency = item.parcel.urgency ?? 'normal';
      const patienceVal = item.parcel.customPatience ?? PARCEL_PATIENCE[item.parcel.type];
      const orderId = `order_${idx}_${Date.now()}`;
      orderSidePref.set(orderId, nb.preferredSide);
      return {
        orderId,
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
        patience: patienceVal,
        maxPatience: patienceVal,
        patienceStarted: false,
        urgency,
        timeoutPenalty: item.parcel.timeoutPenalty ?? 0,
        damage: 0,
        broken: false,
        compensation: 0,
        delivered: false,
      };
    });

    // Prioritize express & priority orders toward earlier road waves while preserving memorable street sides
    const urgencyRank = (u?: ParcelUrgency): number => (u === 'express' ? 0 : u === 'priority' ? 1 : 2);
    rawOrders.sort((a, b) => urgencyRank(a.urgency) - urgencyRank(b.urgency) || a.patience - b.patience);
    for (let i = 0; i < rawOrders.length; i += 2) {
      const waveIndex = Math.floor(i / 2);
      const first = rawOrders[i];
      const second = rawOrders[i + 1];
      const firstPref = orderSidePref.get(first.orderId) ?? 0;
      first.waveIndex = waveIndex;
      if (second) {
        const secondPref = orderSidePref.get(second.orderId) ?? 2;
        second.waveIndex = waveIndex;
        if (firstPref !== secondPref) {
          first.plannedLane = firstPref;
          second.plannedLane = secondPref;
        } else {
          first.plannedLane = firstPref;
          second.plannedLane = firstPref === 0 ? 2 : 0;
        }
      } else {
        first.plannedLane = firstPref;
      }
    }

    this.activeDeliveryOrders = rawOrders;
    this.runTotalOrders = this.activeDeliveryOrders.length;

    // Provide next undelivered parcel to DrivingSystem for target delivery zones!
    this.driving.getNextDeliveryOrder = () => {
      const pending = this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk);
      return pending || null;
    };
    this.driving.getGateOrders = (limit: number = 2) => {
      const selected = this.activeDeliveryOrders
        .filter((o) => !o.delivered && !o.atRisk)
        .sort((a, b) => urgencyRank(a.urgency) - urgencyRank(b.urgency) || a.patience - b.patience)
        .slice(0, limit);
      // Patience starts only when the gate is actually spawned; queued orders stay frozen.
      for (const o of selected) {
        if (!o.patienceStarted) {
          o.patienceStarted = true;
          const floor = getRemoteConfig().expressPatienceFloor;
          if (o.urgency === 'express') o.patience = Math.max(o.patience, floor);
          else if (o.urgency === 'priority') o.patience = Math.max(o.patience, Math.min(floor, 7));
        }
      }
      return selected.map((o) => ({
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
          urgency: o.urgency,
          timeoutPenalty: o.timeoutPenalty,
          plannedLane: o.plannedLane,
        }));
    };

    this.driving.gateMode = levelCfg.mechanics.gateMode;
    this.resetPlayerLaneState();
    if (levelCfg.mechanics.gateMode === 'center' && this.tutorialActive()) {
      // First-time L1 starts on the left so "door fixed in the middle" also teaches the swipe.
      this.playerPos.x = -1;
      this.playerPos.fromX = -1;
      this.playerPos.interpolatedX = -1;
    }
    this.wetSlipTimer = 0;
    this.brakeParticleTimer = 0;
    this.weatherLayer.init(this.phase, this.weather);
    this.roadTraction = this.weatherLayer.getRoadTraction(this.phase, this.weather, 0);
    this.particleSystem.resetAll();
    this.driving.init(this.phase, this.packingStats.isFull, {
      intervalSec: levelCfg.traffic.pickupIntervalSec,
      guaranteeFirstAtSec: levelCfg.traffic.guaranteeFirstPickupSec,
    });
    this.driving.speed = 0;
    this.obstacleManager.init(this.phase);
    this.suddenEventManager.init(levelCfg);
    this.driving.syncPlayerLane(this.playerPos.x + 1, this.playerPos.interpolatedX + 1, 0);
    this.driving.syncCargoSway(0, 0);
    this.trackTutorial('depart');
    this.departCountdown = 5.0;
    this.departCountdownLastSec = 5;
    this.departGoBannerTimer = 0;
    this.weatherAlert = null;
    platform.playSound('tap');
    this.state = 'DRIVING';
  }

  private launchFromCountdown(): void {
    if (this.departCountdown <= 0) return;
    this.departCountdown = 0;
    this.departCountdownLastSec = 0;
    this.departGoBannerTimer = 2.2;
    const cfg = PHASE_CONFIGS[this.phase];
    const district = this.getActiveDistrict();
    const veh = this.getCurrentVehicle();
    this.driving.speed =
      cfg.cruiseSpeed *
      district.speedScale *
      veh.speedMult *
      this.getTowerDragMult() *
      (this.packingStats.isFull ? cfg.fullLoadSpeedMult : 1.0);
    this.weatherAlert = this.buildWeatherAlert(this.weather);
    this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 26, '#FACC15', 10);
    if (this.packingStats.isFull) {
      platform.playSound('seal');
      this.driving.spawnText('满载极速出发!', 187.5, 372, '#FACC15', 1.15);
    } else {
      platform.playSound('deliver');
      this.driving.spawnText('出发! 前1秒路况畅通', 187.5, 372, '#4ADE80', 1.1);
    }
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

  private buildWeatherAlert(weather: WeatherType): { text: string; color: string; timer: number } | null {
    switch (weather) {
      case 'rainy':
        return { text: '🌧 突发暴雨！雨幕模糊视线，积水湿滑增阻', color: '#0369A1', timer: 3.3 };
      case 'gale':
        return { text: '🌬 强侧风来袭！逆风变道变慢，注意稳住货塔', color: '#0F766E', timer: 3.2 };
      case 'sandstorm':
        return { text: '🏜 沙尘暴来袭！风沙遮目，强阻压速注意稳货', color: '#92400E', timer: 3.4 };
      case 'dusk':
        return { text: '🌅 落日黄昏！逆光眩目，街角行人渐多', color: '#C2410C', timer: 3.2 };
      case 'rush_hour':
        return { text: '💨 夜市晚风！车流提速，把握送单时机', color: '#6D28D9', timer: 2.8 };
      default:
        return null;
    }
  }

  /**
   * Switches target player lane across the 3 lanes (x: -1, 0, 1)
   * and triggers Ease-out interpolation + initial inertial impulse on cargo spring.
   */
  public switchPlayerLane(dir: -1 | 1): boolean {
    if (this.crashTimer > 0 || this.adShowing) return false;
    const nextX = Math.max(-1, Math.min(1, this.playerPos.x + dir)) as LanePosition;
    if (nextX === this.playerPos.x) return false;

    if (this.state === 'DRIVING' && this.tutorialActive()) {
      this.tutorialSwiped = true;
      this.trackTutorial('swipe');
    }
    this.playerPos.fromX = this.playerPos.interpolatedX;
    this.playerPos.x = nextX;
    this.playerPos.transitionProgress = 0;
    const dist = Math.abs(nextX - this.playerPos.fromX);
    const tractionGrip = 0.36 + 0.64 * this.roadTraction;

    // Crosswind interaction: steering against strong gale/sandstorm winds adds heavy resistance
    const windForce = this.weatherLayer.getWindForce(this.phase, this.weather) + this.getDistrictWindBonus();
    let windFactor = 1.0;
    if (Math.abs(windForce) > 15) {
      const againstWind = Math.sign(dir) !== Math.sign(windForce);
      windFactor = againstWind
        ? this.weather === 'sandstorm'
          ? 1.36
          : 1.28
        : this.weather === 'sandstorm'
        ? 0.8
        : 0.85;
    }

    this.playerPos.transitionDuration =
      ((0.21 * (0.55 + 0.45 * Math.min(1.6, dist))) / tractionGrip) * windFactor;

    // Lower road traction amplifies lateral slide impulse on the rear cargo box stack
    this.cargoSpring.velocity += -dir * (125 + (1 - this.roadTraction) * 85);
    if (this.weather === 'rainy' || this.wetSlipTimer > 0) {
      this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, '#BAE6FD', 5);
    } else if (this.weather === 'sandstorm') {
      this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, '#D97706', 5);
    }
    this.driving.setTargetLane(nextX + 1, dir);
    this.suddenEventManager.notifyLaneSwitch();
    return true;
  }

  /**
   * Advances non-linear Ease-out lane interpolation and updates coupled cargo spring oscillation,
   * factoring in weather road traction & crosswind gusts.
   */
  private updatePlayerLaneInterpolation(dt: number): void {
    const prevX = this.playerPos.interpolatedX;
    const prevVel = this.playerPos.velocityX;
    const windForce = this.weatherLayer.getWindForce(this.phase, this.weather) + this.getDistrictWindBonus();
    const lowGrip = Math.max(0, 1 - this.roadTraction);

    if (this.playerPos.transitionProgress < 1) {
      const dur = Math.max(0.05, this.playerPos.transitionDuration);
      this.playerPos.transitionProgress = Math.min(1, this.playerPos.transitionProgress + dt / dur);
      const eased = this.easeOutCubic(this.playerPos.transitionProgress);
      // Subtle wet/gravel-surface lateral slip arc that settles smoothly as transition finishes
      const dirSign = Math.sign(this.playerPos.x - this.playerPos.fromX);
      const slipArc =
        dirSign *
        Math.sin(this.playerPos.transitionProgress * Math.PI) *
        lowGrip *
        (this.weather === 'rainy' ? 0.18 : 0.14);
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
    const windGain = this.weather === 'sandstorm' ? 1.65 : 1.45;
    const inertialForce = -lateralAccel * 0.42 + windForce * windGain;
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
    // Option A: the stack order is exactly what the player stacked (bottom -> top).
    // Never re-sort here: the packing layout is the physics.
    return source ? [...source] : [...this.remainingParcels];
  }

  /**
   * Drives the "塔稳" meter:
   *  - lateral spring sway (turning / braking / collisions) + speed + tower height grow instability
   *  - strapping the load raises the safe lean window and halves the sway feedback
   *  - when the meter fills, the top parcel slips and the player gets a short tap-to-catch window
   */
  /** Full-load paradox + strap wind drag speed multiplier. */
  private getTowerDragMult(): number {
    const extraLayers = Math.max(0, this.remainingParcels.length - 2);
    const loadDrag = Math.max(0.84, 1 - extraLayers * TOWER_PHYSICS.loadSpeedPenaltyPerLayer);
    const strapDrag = this.strapBound ? TOWER_PHYSICS.strapSpeedPenalty : 1.0;
    return loadDrag * strapDrag;
  }

  private bindSpareStrapInRun(): boolean {
    if (this.strapBound || this.strapsRemaining <= 0) return false;
    this.strapBound = true;
    this.strapsRemaining--;
    this.towerRisk = Math.max(0, this.towerRisk * 0.35);
    platform.playSound('tape');
    platform.vibrateShort();
    this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() - 24, '#4ADE80', 8);
    this.driving.spawnText('🪢 路上绑紧！货塔稳了', this.driving.renderLaneX, 396, '#4ADE80', 1.02);
    return true;
  }

  private updateTowerPhysics(dt: number): void {
    if (!this.getActiveLevelConfig().mechanics.towerPhysics) {
      this.towerSway = 0;
      this.towerPitch = 0;
      this.towerRisk = 0;
      return;
    }
    // Forward/backward pitch driven by braking & throttle
    const targetPitch = this.driving.isBraking ? 1.0 : this.driving.isAccelerating ? -0.45 : 0;
    this.towerPitch += (targetPitch - this.towerPitch) * Math.min(1, dt * 11);

    if (this.towerDrop) {
      this.towerDrop.timer -= dt;
      if (this.towerDrop.timer <= 0) {
        this.resolveLostParcel();
      }
      return;
    }

    const layers = this.remainingParcels.length;
    if (layers >= this.towerMaxLayers && layers > 0) {
      this.towerMaxLayers = layers;
      this.towerPeakTypes = this.getTowerStack().map((p) => p.type);
    }
    if (layers === 0) {
      this.towerSway = 0;
      this.towerPitch = 0;
      this.towerRisk = Math.max(0, this.towerRisk - dt);
      return;
    }

    // Braking tall unstrapped towers induces extra forward-lurch wobble
    if (this.driving.isBraking && this.driving.speed > 130 && layers >= 3 && !this.strapBound) {
      this.cargoSpring.velocity += Math.sin(this.animTime * 19) * 32 * dt * (layers - 1);
    }

    // Taller towers amplify the same spring sway: this is the "塔" the player sees.
    const swayAmp = 1 + layers * TOWER_PHYSICS.swayPerLayer * (this.strapBound ? 0.55 : 1);
    // Option A: the player's offsets are real; weight-averaged centre of mass adds a static lean.
    let weightSum = 0;
    let moment = 0;
    for (const p of this.remainingParcels) {
      const w = Math.max(0.1, p.weight ?? 1);
      weightSum += w;
      moment += (p.towerX ?? 0) * w;
    }
    const comNorm = weightSum > 0 ? moment / weightSum / Math.max(0.5, this.packing.towerWidth / 2) : 0;
    const comLean = comNorm * 6.5 * (this.strapBound ? 0.5 : 1);
    const slopeLean = this.getDistrictSlope() * (layers + 3) * 1.2;
    this.towerSway = this.cargoSpring.offset * swayAmp + comLean + slopeLean;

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
    this.towerCatchCount++;
    this.towerRisk = 0;
    this.driving.speed *= TOWER_PHYSICS.catchSpeedMult;
    platform.playSound('tape');
    platform.playSound('pickup');
    platform.vibrateShort();
    this.driving.spawnBurst(this.driving.renderLaneX, 430, '#4ADE80', 12);
    this.driving.spawnText('🖐 漂亮扑救！护住包裹', this.driving.renderLaneX, 405, '#4ADE80', 1.08);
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
    let hasDog = false;
    for (const fx of effects) {
      if (fx.isDog) hasDog = true;
      this.driving.spawnBurst(fx.x, fx.y - 10, '#FACC15', 8);
      this.driving.spawnText(fx.isDog ? '汪! 让路 +¥20' : '嘀嘀! +¥20', fx.x, fx.y - 26, '#F59E0B', 1.0);
    }
    if (hasDog) {
      platform.playSound('bark');
    }

    const totalScattered = legacyScattered + scatteredCount;
    if (totalScattered > 0) {
      this.runTipEarned += totalScattered * 20;
      this.combo += totalScattered;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      platform.playSound('combo');
    }
  }

  /** One-button context read: horn for people/pets, brake for road hazards, boost when clear. */
  private getContextAction(): 'horn' | 'brake' | 'boost' {
    const lane = this.playerPos.x + 1;
    const py = this.driving.getPlayerScreenY();
    let horn = false;
    let brake = false;
    this.driving.entityPool.forEachActive((ent) => {
      if (ent.cleared || ent.kind !== 'hazard' || ent.lane !== lane) return;
      const dy = ent.y - py;
      if ((ent.hazardType === 'pedestrian' || ent.hazardType === 'dog') && dy > -20 && dy < 200) {
        horn = true;
      }
      if (dy > 0 && dy < 165) brake = true;
    });
    this.obstacleManager.pool.forEachActive((obs) => {
      if (obs.cleared || obs.lane !== lane) return;
      const dy = obs.y - py;
      if ((obs.type === 'pedestrian' || obs.type === 'dog') && dy > -20 && dy < 200) {
        horn = true;
      }
      if (dy > 0 && dy < 165) brake = true;
    });
    if (horn) return 'horn';
    if (brake) return 'brake';
    return 'boost';
  }

  private getContextActionLabel(): string {
    if (this.crashTimer > 0) return '摔车';
    if (this.contextCooldown > 0) return '冷却';
    const action = this.getContextAction();
    return action === 'horn' ? '喇叭' : action === 'brake' ? '刹车' : '冲刺';
  }

  /** P2: optional rewarded video after a crash; repairs the scooter and one damaged order. */
  private showRepairAd(): void {
    if (!REWARDED_AD_UNIT_ID || this.repairAdUsed || this.adShowing) return;
    this.adShowing = true;
    this.repairOfferTimer = 0;
    track('ad_request', { placement: 'repair', level: this.getActiveLevelConfig().level });
    platform.showRewardedAd(REWARDED_AD_UNIT_ID, (ok) => {
      this.adShowing = false;
      track('ad_result', { placement: 'repair', ok });
      if (!ok) {
        this.repairOfferTimer = 3;
        this.showNotice('广告未完成，未修车');
        return;
      }
      this.repairAdUsed = true;
      this.crashTimer = 0;
      this.crashInvulnTimer = 1.2;
      this.collisionPenalty.active = false;
      this.collisionPenalty.timer = 0;
      this.collisionPenalty.speedMultiplier = 1;
      this.towerRisk = 0;
      this.drivingTime = Math.min(this.maxDrivingTime + 15, this.drivingTime + 2);
      const damaged = this.activeDeliveryOrders.find(
        (o) => !o.delivered && (o.broken || (o.damage ?? 0) > 0)
      );
      let repairedText = '修车 +2s';
      if (damaged) {
        damaged.damage = 0;
        damaged.broken = false;
        damaged.compensation = 0;
        if (damaged.parcelType === 'fragile') {
          this.fragileIntact = !this.activeDeliveryOrders.some(
            (o) => o.parcelType === 'fragile' && !o.delivered && (o.broken ?? false)
          );
        }
        repairedText = `修车 + 保住「${damaged.parcelName}」`;
      }
      this.driving.spawnText(`🔧 ${repairedText}`, 187.5, 390, '#4ADE80', 1.1);
      platform.playSound('upgrade');
      platform.vibrateShort();
    });
  }

  /** The only driving action button for L4+: contextually horn, brake or a short boost. */
  private triggerContextAction(): void {
    if (this.state !== 'DRIVING' || this.contextCooldown > 0 || this.crashTimer > 0) return;
    if (this.towerDrop) {
      const catchable = this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      if (catchable) {
        this.catchFallingParcel();
        return;
      }
    }
    const action = this.getContextAction();
    if (action === 'horn') {
      this.triggerHorn();
      this.contextCooldown = 0.35;
      return;
    }
    if (action === 'brake') {
      this.contextBrakeTimer = 0.6;
      this.contextCooldown = 0.7;
      platform.playSound('brake');
      this.driving.spawnText('刹车!', this.driving.renderLaneX, 448, '#FCA5A5', 0.95);
      return;
    }
    this.contextBoostTimer = 0.8;
    this.contextCooldown = 1.1;
    platform.playSound('combo');
    platform.vibrateShort();
    this.driving.spawnText('冲刺!', this.driving.renderLaneX, 448, '#FACC15', 0.98);
  }

  public update(rawDt: number): void {
    const dt = Math.min(rawDt, 0.05);
    this.animTime += dt;
    if (!platform.getReducedMotion()) this.visualTime += dt;

    if (this.lobbyNotice.timer > 0) {
      this.lobbyNotice.timer = Math.max(0, this.lobbyNotice.timer - dt);
    }

    const bgmMode =
      this.state === 'PAUSED'
        ? 'off'
        : this.state === 'DRIVING'
        ? 'driving'
        : 'lobby';
    platform.tickBgm(dt, bgmMode);
    platform.tickScooterHum(
      dt,
      this.state === 'DRIVING' && this.departCountdown <= 0 && !this.pendingPickup.active,
      this.driving.speed,
      this.driving.isAccelerating
    );

    this.stateManager.dispatchUpdate(dt);
  }

  private updateLobbyState(_dt: number): void {
    // Lobby / Codex / Leaderboard idle tick
  }

  private updateGarageState(_dt: number): void {
    // Garage upgrade workshop state tick (animations driven by animTime)
  }

  private updatePackingState(dt: number): void {
    // Guided levels freeze the packing timer while the coach strip is visible.
    if (this.tutorialActive() && this.getTutorialHint()) return;
    this.packingTime = Math.max(0, this.packingTime - dt);
    if (this.packingTime <= 0) {
      if (this.tutorialActive()) {
        this.packingTime = 0;
        return;
      }
      if (this.packing.placed.length === 0) {
        this.showNotice('时间到，还没装车，回驿站重新取件');
        this.startPicking();
        return;
      }
      this.startDriving();
    }
  }

  private updateDrivingState(dt: number): void {
    if (this.stateManager.isState('PAUSED') || this.adShowing) return;

    // Pre-departure 5-second countdown with route overview
    if (this.departCountdown > 0) {
      this.driving.speed = 0;
      this.driving.isAccelerating = false;
      this.driving.isBraking = false;
      this.departCountdown = Math.max(0, this.departCountdown - dt);
      const secNow = Math.ceil(this.departCountdown);
      if (secNow < this.departCountdownLastSec && secNow > 0) {
        this.departCountdownLastSec = secNow;
        platform.playSound('tap');
      }
      this.weatherLayer.update(dt * 0.45, 28, this.phase, this.weather);
      this.particleSystem.update(dt);
      if (this.departCountdown <= 0) {
        this.launchFromCountdown();
      }
      return;
    }

    if (this.departGoBannerTimer > 0) {
      this.departGoBannerTimer = Math.max(0, this.departGoBannerTimer - dt);
    }

    // Bullet-time slow motion if pickup popup OR diving-catch rescue window is active
    let simDt = dt;
    if (this.pendingPickup.active) {
      this.pendingPickup.timer -= dt;
      if (this.pendingPickup.timer <= 0) {
        this.pendingPickup.active = false;
      }
      simDt = dt * 0.12;
    } else if (
      this.towerDrop &&
      this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow
    ) {
      simDt = dt * 0.62;
    }

    // Apply continuous held inputs
    this.contextBoostTimer = Math.max(0, this.contextBoostTimer - dt);
    this.contextBrakeTimer = Math.max(0, this.contextBrakeTimer - dt);
    this.contextCooldown = Math.max(0, this.contextCooldown - dt);
    this.crashTimer = Math.max(0, this.crashTimer - simDt);
    this.crashInvulnTimer = Math.max(0, this.crashInvulnTimer - simDt);
    if (this.repairOfferTimer > 0) this.repairOfferTimer = Math.max(0, this.repairOfferTimer - simDt);
    this.driving.isAccelerating =
      this.crashTimer <= 0 &&
      (this.contextBoostTimer > 0 || this.heldKeys.has('w') || this.heldKeys.has('W') || this.heldKeys.has('ArrowUp'));
    this.driving.isBraking =
      !this.driving.isAccelerating &&
      (this.contextBrakeTimer > 0 || this.heldKeys.has('s') || this.heldKeys.has('S') || this.heldKeys.has('ArrowDown'));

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

    // Dynamic weather progression mid-run
    if (this.getActiveLevelConfig().mechanics.weather) {
      this.weatherCycleTimer -= simDt;
    }
    if (this.weatherCycleTimer <= 0 && this.weatherStageIdx < this.weatherSchedule.length - 1) {
      this.weatherStageIdx++;
      this.weather = this.weatherSchedule[this.weatherStageIdx];
      this.weatherCycleTimer = 14.0;
      this.weatherLayer.onWeatherChange(this.phase, this.weather);
      this.weatherAlert = this.buildWeatherAlert(this.weather);
      platform.playSound('tap');
    }
    if (this.weatherAlert) {
      this.weatherAlert.timer -= dt;
      if (this.weatherAlert.timer <= 0) this.weatherAlert = null;
    }
    if (this.districtTutorialTimer > 0) {
      this.districtTutorialTimer = Math.max(0, this.districtTutorialTimer - dt);
    }

    if (this.wetSlipTimer > 0) {
      this.wetSlipTimer = Math.max(0, this.wetSlipTimer - simDt);
    }
    this.roadTraction = this.weatherLayer.getRoadTraction(this.phase, this.weather, this.wetSlipTimer);
    if (this.getActiveDistrict().specialMechanic === 'crosswind') {
      this.roadTraction = Math.max(0.36, this.roadTraction - 0.08);
    }

    // Smoothly interpolate player position across lanes (x: -1, 0, 1)
    this.updatePlayerLaneInterpolation(simDt);

    const veh = this.getCurrentVehicle();
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const slopeSpeed =
      this.getActiveDistrict().specialMechanic === 'slope' ? 1 + this.getDistrictSlope() * 0.6 : 1;
    const effectiveSpeedMult =
      veh.speedMult *
      slopeSpeed *
      this.getTowerDragMult() *
      (this.collisionPenalty.active ? this.collisionPenalty.speedMultiplier : 1.0);

    this.driving.update(
      simDt,
      this.phase,
      this.weather,
      effectiveSpeedMult,
      this.packingStats.isFull,
      this.packingStats.hasLongParcel,
      district.speedScale
    );

    if (this.driving.isBraking && this.driving.speed > 80) {
      this.brakeParticleTimer -= simDt;
      if (this.brakeParticleTimer <= 0) {
        this.brakeParticleTimer = 0.08;
        if (this.weather === 'rainy') {
          this.particleSystem.emitWaterSpray(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 30, 5);
        } else {
          this.particleSystem.emitDust(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 32, 3);
        }
      }
    } else if (this.weather === 'rainy' && this.driving.speed > 135) {
      // Continuous subtle rainy tire wake mist
      this.rainWakeTimer -= simDt;
      if (this.rainWakeTimer <= 0) {
        this.rainWakeTimer = 0.075;
        this.particleSystem.emitWaterSpray(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 30, 2);
      }
    } else if (this.weather === 'sandstorm' && this.driving.speed > 120) {
      // Continuous sandy tire dust wake during sandstorm
      this.rainWakeTimer -= simDt;
      if (this.rainWakeTimer <= 0) {
        this.rainWakeTimer = 0.085;
        this.particleSystem.emitDust(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 32, 2);
      }
    }

    if (this.driving.hitstopTimer <= 0) {
      this.suddenEventManager.update(
        simDt,
        this.driving.speed,
        this.playerPos.x,
        this.drivingTime,
        this.obstacleManager.getSafeRemaining(),
        levelCfg,
        !!this.driving.gateBanner,
        {
          onTriggered: (ev) => {
            if (ev.kind === 'darting_pet') {
              platform.playSound('bark');
            }
            platform.playSound('alert');
            platform.vibrateShort();
          },
          onBoxLanded: (lx, ly) => {
            this.particleSystem.emitDust(lx, ly, 6);
            this.driving.shakeMag = Math.max(this.driving.shakeMag, 3.0);
          },
          onDodged: (ev) => {
            const quickBonus = ev.playerSwitched ? 15 : 0;
            const totalBonus = ev.reward + quickBonus;
            this.runEventDodges++;
            this.runEventBonus += totalBonus;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            platform.playSound('combo');
            platform.vibrateShort();
            const pY = this.driving.getPlayerScreenY();
            this.driving.spawnBurst(this.driving.renderLaneX, pY - 14, '#34D399', 12);
            const dodgeLabel =
              ev.kind === 'dropped_box'
                ? '极速闪避'
                : ev.kind === 'darting_pet'
                ? '灵巧护宠'
                : '丝滑绕行';
            const fastTag = ev.playerSwitched ? ' · 反应神速!' : '';
            this.driving.spawnText(
              `⚡ ${dodgeLabel} +¥${totalBonus}${fastTag}`,
              this.driving.renderLaneX,
              pY - 64,
              '#34D399',
              1.12
            );
          },
        }
      );
      this.obstacleManager.update(
        simDt,
        this.driving.speed,
        this.phase,
        this.weather,
        levelCfg.traffic,
        this.suddenEventManager.getProtectedLane()
      );
    }
    this.weatherLayer.update(simDt, this.driving.speed, this.phase, this.weather);
    if (this.weatherLayer.consumeThunderBurst()) {
      this.driving.shakeMag = Math.max(this.driving.shakeMag, 4.5);
      this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 85;
      platform.vibrateShort();
    }
    this.particleSystem.update(simDt);

    // Cargo-tower stability simulation + customer patience + doorstep performance timing
    this.updateTowerPhysics(simDt);
    this.updateDeliveryPatience(simDt);
    if (this.doorstep) {
      this.doorstep.timer -= dt;
      if (this.doorstep.timer <= 0) {
        this.doorstep = null;
        const levelCfg = this.getActiveLevelConfig();
        if (
          ((levelCfg.isTutorial || this.isFestivalChallenge) ||
            (this.challengeMode === 'daily' && this.runDeliveries >= levelCfg.goalDeliveries)) &&
          this.runDeliveries >= levelCfg.goalDeliveries
        ) {
          this.finishDriving();
          return;
        }
      }
    }

    // Run AABB bounding-box collision detection between player vehicle and spawned road entities
    this.checkPlayerCollisions();
  }

  /** Ticks every customer's patience and retires orders whose customer gave up. */
  private updateDeliveryPatience(dt: number): void {
    const expired: DeliveryOrder[] = [];
    for (const order of this.activeDeliveryOrders) {
      if (order.delivered || order.atRisk) continue;
      if (!order.patienceStarted) continue;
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

    const fine = order.timeoutPenalty ?? 0;
    if (fine > 0) {
      this.runTimeoutPenalty += fine;
    }
    platform.playSound('timeout');
    platform.vibrateHeavy();
    this.driving.spawnText(
      fine > 0
        ? `${order.destLabel} 超时退单 -¥${fine}!`
        : `${order.destLabel} 等不及走了 · 差评`,
      this.driving.renderLaneX,
      396,
      '#FCA5A5',
      1.08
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
      if (obs.cleared || this.crashInvulnTimer > 0) return;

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

    // 1b. Check active sudden emergency hazards
    const suddenHazards = this.suddenEventManager.getActiveHazards();
    for (const hz of suddenHazards) {
      if (this.crashInvulnTimer > 0) break;
      if (this.checkAABBOverlap(playerBox, hz.box)) {
        this.suddenEventManager.markHit();
        this.triggerSuddenEventPenalty(hz.kind, hz.x, hz.y);
        break;
      }
    }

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
          if (
            ent.zoneType === 'delivery_zone' &&
            this.tutorialActive() &&
            this.currentLevel === 1 &&
            !this.tutorialSwiped
          ) {
            this.showNotice('先左右滑动切一次道，再回到中间门面送达');
            return;
          }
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
            this.runRoadPickups++;
            this.runFreightEarned += 75;
            this.driving.spawnText(`+¥75 临时单揽收! 前方送往 ${randNb.dest}`, this.driving.renderLaneX, 420, '#FACC15', 1.12);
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
    this.trackTutorial('deliver');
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
    platform.playSound('doorbell');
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
    let basePayout = Math.round(
      (55 + this.packingStats.totalEstimate * 0.25) * (1 + (this.currentLevel - 1) * 0.02)
    );
    const festivalRun = this.isFestivalChallenge ? getFestivalById(this.activeFestival) : null;
    if (festivalRun) {
      basePayout = Math.round(basePayout * festivalRun.baseMultiplier);
    }
    const platformStopBonus =
      this.getActiveDistrict().specialMechanic === 'slope' && this.driving.speed <= 95 ? 30 : 0;
    if (platformStopBonus > 0) {
      this.driving.spawnText('站台停靠 +¥30', 187.5, 430, '#FDE68A', 0.95);
    }
    const freshBonus =
      this.freshTimer > 0 && this.freshMaxTimer > 0 ? Math.round(35 * (this.freshTimer / this.freshMaxTimer)) : 0;
    const urgencyTipBonus =
      targetOrder?.urgency === 'express'
        ? Math.max(45, Math.round(targetOrder.tip * 0.65))
        : targetOrder?.urgency === 'priority'
        ? Math.max(25, Math.round(targetOrder.tip * 0.45))
        : 0;
    const festivalTip = festivalRun?.tipBonus ?? 0;
    const preDamageTotal = Math.round(
      (basePayout + freshBonus + urgencyTipBonus + festivalTip + platformStopBonus) * (1 + weatherTip) * mult
    );
    const damageMult = targetOrder?.broken
      ? 0.35
      : Math.max(0.4, 1 - (targetOrder?.damage ?? 0) * 0.2);
    const totalDrop = Math.round(preDamageTotal * damageMult);
    const damageLoss = Math.max(0, preDamageTotal - totalDrop) + (targetOrder?.compensation ?? 0);
    if (damageLoss > 0) {
      this.runCargoLoss += damageLoss;
      this.driving.spawnText(`货损 -¥${damageLoss}`, 187.5, 472, '#FCA5A5', 0.96);
    }

    this.runFreightEarned += basePayout;
    this.runTipEarned += freshBonus + urgencyTipBonus + festivalTip + platformStopBonus;
    this.runComboBonus += Math.max(
      0,
      preDamageTotal - basePayout - freshBonus - urgencyTipBonus - festivalTip
    );

    const nb = this.neighbors.find((n) => n.id === customerId);
    if (nb) {
      const prev = nb.deliveries;
      nb.deliveries++;
      if (prev < CODEX_UNLOCK_DELIVERIES && nb.deliveries >= CODEX_UNLOCK_DELIVERIES) {
        this.newlyUnlockedNames.push(nb.name);
      }
    }
    if (customerId === 'cat_cafe') {
      this.catHijackCount = (this.catHijackCount || 0) + 1;
      platform.saveData('catHijackCount', this.catHijackCount);
    }

    const tag =
      targetOrder?.urgency === 'express'
        ? '⚡加急送达!'
        : targetOrder?.urgency === 'priority'
        ? '★优先送达!'
        : wasAccelerating
        ? '极速送达!'
        : '准时送达!';
    this.driving.spawnText(`+¥${totalDrop} [${tag}] ${customerName}的${parcelName}!`, this.driving.renderLaneX, 425, '#4ADE80', 1.1);

    // 2.8-second doorstep theater: doorplate recognition + unboxing cut + continuous neighbor storyline
    const chapters = nb?.storyChapters ?? [];
    let activeChapter = chapters[0];
    if (nb && chapters.length > 0) {
      for (const ch of chapters) {
        if (nb.deliveries >= ch.minDeliveries) activeChapter = ch;
      }
    }
    const fragileBroken = targetOrder?.parcelType === 'fragile' && !this.fragileIntact;
    const fallbackLines = NEIGHBOR_LINES[customerId] ?? ['谢谢师傅！'];
    this.doorstep = {
      timer: 2.8,
      maxTimer: 2.8,
      name: customerName,
      door: nb?.tag ?? '',
      landmarkLabel: nb?.landmarkLabel ?? nb?.tag ?? '',
      storyTitle: activeChapter ? activeChapter.title : '街头日常',
      line: activeChapter ? activeChapter.line : fallbackLines[Math.floor(Math.random() * fallbackLines.length)],
      unboxLine: fragileBroken
        ? '开箱一看：奶油蹭到盒盖上啦…下次过坎轻点！'
        : activeChapter
        ? activeChapter.unboxLine
        : '拆开完好无损，顺手点了个五星好评！',
      unboxOutcome: fragileBroken ? 'oops' : activeChapter ? activeChapter.unboxOutcome : 'delight',
      payout: totalDrop,
      customerId,
      parcelName,
      fragileBroken,
    };

    // If all active orders in cargo have been delivered, grant Full-Load Grand Slam!
    const allDone = this.activeDeliveryOrders.length > 0 && this.activeDeliveryOrders.every((o) => o.delivered);
    const levelCfg = this.getActiveLevelConfig();
    const dailyGoalHit =
      this.challengeMode === 'daily' && this.runDeliveries >= levelCfg.goalDeliveries;
    if (
      (allDone && !this.challengeMode) ||
      ((levelCfg.isTutorial || this.isFestivalChallenge || dailyGoalHit) &&
        this.runDeliveries >= levelCfg.goalDeliveries)
    ) {
      if (!this.doorstep) {
        this.finishDriving();
        return;
      }
      this.runComboBonus += 60 + this.getActiveLevelConfig().level * 2;
      platform.playSound('seal');
      this.driving.spawnText('⭐ 整箱全部送达! 大满贯 +¥100!', 187.5, 385, '#FACC15', 1.25);
    }
  }

  /** P1: medium/heavy hits damage one cargo order; damage reduces payout and can break it. */
  private applyCargoDamage(tier: 'light' | 'medium' | 'heavy'): void {
    if (tier === 'light') return;
    const level = this.getActiveLevelConfig().level;
    if (level < 3) return;
    const candidates = this.activeDeliveryOrders.filter(
      (o) => !o.delivered && !o.atRisk && !o.broken
    );
    if (candidates.length === 0) return;
    const order =
      candidates.find((o) => o.parcelType === 'fragile') ??
      candidates.find((o) => o.parcelType === 'fresh') ??
      candidates[0];
    const amount = tier === 'heavy' ? 2 : 1;
    const damage = Math.min(3, (order.damage ?? 0) + amount);
    order.damage = damage;
    if (order.parcelType === 'fragile') this.fragileIntact = false;
    if (order.parcelType === 'fresh') {
      this.freshTimer = Math.max(0, this.freshTimer - 3);
    }

    let msg = '';
    if (damage >= 3) {
      order.broken = true;
      order.compensation =
        order.parcelType === 'fragile' ? 40 : order.parcelType === 'fresh' ? 25 : 10;
      msg =
        order.parcelType === 'fragile'
          ? `蛋糕摔碎了! 赔偿 ¥${order.compensation}`
          : order.parcelType === 'fresh'
            ? `奶茶全洒了! 赔偿 ¥${order.compensation}`
            : `包裹压坏了! 赔偿 ¥${order.compensation}`;
    } else {
      if (order.parcelType !== 'fragile' && order.parcelType !== 'fresh' && damage >= 2) {
        order.compensation = Math.max(order.compensation ?? 0, 10);
      }
      msg =
        order.parcelType === 'fragile'
          ? '蛋糕裂了! 小费要扣'
          : order.parcelType === 'fresh'
            ? '奶茶晃洒了! 小费要扣'
            : '包裹压皱了! 小费要扣';
    }
    this.driving.spawnText(msg, 187.5, 470, '#FCA5A5', 0.96);
    platform.playSound('remove');
    track('cargo_damage', {
      level,
      type: order.parcelType,
      damage,
      broken: !!order.broken,
      tier,
    });
  }

  private maybeShowCollisionTutorialHint(): void {
    if (!this.tutorialActive()) return;
    const lv = this.getActiveLevelConfig().level;
    if (lv > 3) return;
    if (this.animTime - this.lastCollisionHint < 3) return;
    this.lastCollisionHint = this.animTime;
    const tip =
      lv === 1
        ? '撞到障碍会扣时间！先左右滑动提前躲开'
        : lv === 2
          ? '碰撞会让货塔晃动！提前绕开，别硬撞'
          : '重碰会晃塔掉件！提前切道更稳';
    this.driving.spawnText(tip, 187.5, 402, '#FDE68A', 0.9);
  }

  private collisionTier(type: HazardType): 'light' | 'medium' | 'heavy' {
    if (
      type === 'pedestrian' ||
      type === 'dog' ||
      type === 'gull' ||
      type === 'dock_worker' ||
      type === 'station_crowd'
    )
      return 'light';
    if (
      type === 'cone' ||
      type === 'slow_cart' ||
      type === 'fish_cart' ||
      type === 'luggage_cart' ||
      type === 'train'
    )
      return 'heavy';
    return 'medium';
  }

  /**
   * Triggers a collision with P0 consequences:
   *  - light: time + small tower sway;
   *  - medium: time + stronger tower impulse/risk;
   *  - heavy: crash stun, invulnerability, big tower impulse/risk.
   * Tower consequences only apply when this level has tower physics.
   */
  private triggerCollisionPenalty(type: HazardType, hitX: number, hitY: number): void {
    // A speed bump taken while braking is a clean, rewarded pass, not a collision.
    if (type === 'speed_bump' && this.driving.isBraking) {
      platform.playSound('brake');
      platform.vibrateShort();
      this.driving.triggerHitFeedback(true, hitX, hitY);
      this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 45;
      this.runTipEarned += 20;
      this.driving.spawnText('稳健过坎 +¥20!', this.driving.renderLaneX, 445, '#60A5FA', 1.0);
      return;
    }

    const levelCfg = this.getActiveLevelConfig();
    const tier = this.collisionTier(type);
    const timeScale = getRemoteConfig().collisionTimeScale;
    const riskScale = getRemoteConfig().collisionRiskScale;
    const crash = tier === 'heavy' && !levelCfg.isTutorial;
    // Tutorial levels feel the tower hit but do not crash; crash starts at L4.
    const effectiveTier: 'light' | 'medium' | 'heavy' = tier === 'heavy' && !crash ? 'medium' : tier;
    this.runCollisions++;

    // Combo + temporary slow-down.
    this.combo = 0;
    this.collisionPenalty.active = true;
    this.collisionPenalty.duration =
      effectiveTier === 'light' ? 0.55 : effectiveTier === 'heavy' ? 1.3 : 1.0;
    this.collisionPenalty.timer = this.collisionPenalty.duration;
    this.collisionPenalty.hazardType = type;
    this.collisionPenalty.speedMultiplier =
      effectiveTier === 'light' ? 0.85 : effectiveTier === 'heavy' ? 0.12 : type === 'puddle' ? 0.72 : 0.6;

    platform.playSound('crash');
    platform.vibrateHeavy();
    this.driving.triggerHitFeedback(false, hitX, hitY);
    this.particleSystem.emitSparks(hitX, hitY, tier === 'heavy' ? 22 : 14);

    // P0: the cargo tower feels the hit.
    const impulse = effectiveTier === 'light' ? 100 : effectiveTier === 'medium' ? 200 : 300;
    this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * impulse;
    if (levelCfg.mechanics.towerPhysics) {
      this.towerRisk = Math.min(
        1,
        this.towerRisk +
          (effectiveTier === 'light' ? 0.07 : effectiveTier === 'medium' ? 0.17 : 0.3) * riskScale
      );
    }

    if (crash) {
      this.crashTimer = 0.8;
      this.crashInvulnTimer = 1.2;
      this.driving.speed = Math.min(this.driving.speed, 80);
      this.driving.shakeMag = Math.max(this.driving.shakeMag, 13);
      platform.vibrateHeavy();
      this.particleSystem.emitDust(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 30, 12);
      this.driving.spawnText('💥 摔车!', 187.5, 390, '#F87171', 1.2);
      track('crash', { level: levelCfg.level, type, tier });
      if (REWARDED_AD_UNIT_ID) this.repairOfferTimer = 6;
    }

    const penalty =
      tier === 'light'
        ? 1.5
        : type === 'speed_bump'
          ? 2.0
          : type === 'puddle'
            ? 2.2
            : type === 'cone'
              ? 3.0
              : 3.5;
    if (this.fragileDurability > 0 && tier !== 'light') {
      this.fragileDurability--;
      if (this.fragileDurability <= 0) {
        this.fragileIntact = false;
        this.driving.spawnText('易碎蛋糕碎了!', this.driving.renderLaneX, 415, '#FCA5A5', 1.05);
      }
    }

    this.drivingTime = Math.max(0, this.drivingTime - penalty * timeScale);
    this.applyCargoDamage(effectiveTier);
    this.maybeShowCollisionTutorialHint();
    if (tier === 'light') {
      this.driving.spawnText(
        `${type === 'dog' ? '小狗' : '行人'}擦碰! 货塔一晃 -${penalty.toFixed(1)}s`,
        this.driving.renderLaneX,
        445,
        '#FCA5A5',
        1.02
      );
    } else if (type === 'puddle') {
      this.wetSlipTimer = 1.25;
      this.driving.spawnBurst(hitX, hitY, '#38BDF8', 12);
      this.driving.spawnText(`积水打滑! 货塔一偏 -${penalty.toFixed(1)}s`, this.driving.renderLaneX, 445, '#38BDF8', 1.08);
    } else if (type === 'cone') {
      this.driving.spawnText(
        `撞上围挡! ${crash ? '摔车' : '货塔一晃'} -${penalty.toFixed(1)}s`,
        this.driving.renderLaneX,
        445,
        '#FB923C',
        1.08
      );
    } else if (type === 'slow_cart') {
      this.driving.spawnText(
        `追尾慢车! ${crash ? '摔车' : '货塔一晃'} -${penalty.toFixed(1)}s`,
        this.driving.renderLaneX,
        445,
        '#F87171',
        1.08
      );
    } else {
      this.driving.spawnText(`颠簸! 货塔一晃 -${penalty.toFixed(1)}s`, this.driving.renderLaneX, 445, '#F87171', 1.08);
    }
    track('collision', { level: levelCfg.level, type, tier, crash });
  }

  private triggerSuddenEventPenalty(kind: SuddenEventKind, hitX: number, hitY: number): void {
    const levelCfg = this.getActiveLevelConfig();
    const timeScale = getRemoteConfig().collisionTimeScale;
    const riskScale = getRemoteConfig().collisionRiskScale;
    const tier: 'light' | 'medium' | 'heavy' = kind === 'darting_pet' ? 'medium' : 'heavy';
    const crash = tier === 'heavy' && !levelCfg.isTutorial;
    this.runCollisions++;
    this.combo = 0;
    this.collisionPenalty.active = true;
    this.collisionPenalty.duration = tier === 'heavy' ? 1.4 : 1.0;
    this.collisionPenalty.timer = this.collisionPenalty.duration;
    this.collisionPenalty.hazardType = kind === 'temp_control' ? 'cone' : kind === 'darting_pet' ? 'dog' : 'slow_cart';
    this.collisionPenalty.speedMultiplier = tier === 'heavy' ? 0.12 : 0.6;

    platform.playSound('crash');
    platform.vibrateHeavy();
    this.driving.triggerHitFeedback(false, hitX, hitY);
    this.particleSystem.emitSparks(hitX, hitY, 18);
    const impulse = tier === 'heavy' ? 300 : 200;
    this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * impulse;
    if (levelCfg.mechanics.towerPhysics) {
      this.towerRisk = Math.min(
        1,
        this.towerRisk + (tier === 'heavy' ? 0.3 : 0.17) * riskScale
      );
    }

    if (crash) {
      this.crashTimer = 0.8;
      this.crashInvulnTimer = 1.2;
      this.driving.speed = Math.min(this.driving.speed, 80);
      this.driving.shakeMag = Math.max(this.driving.shakeMag, 13);
      this.driving.spawnText('💥 摔车!', 187.5, 390, '#F87171', 1.2);
      track('crash', { level: levelCfg.level, type: kind, tier });
      if (REWARDED_AD_UNIT_ID) this.repairOfferTimer = 6;
    }

    const penalty = kind === 'temp_control' ? 3.5 : kind === 'dropped_box' ? 3.2 : 3.0;
    if (this.fragileDurability > 0) {
      this.fragileDurability--;
      if (this.fragileDurability <= 0) {
        this.fragileIntact = false;
        this.driving.spawnText('易碎蛋糕碎了!', this.driving.renderLaneX, 415, '#FCA5A5', 1.05);
      }
    }

    this.drivingTime = Math.max(0, this.drivingTime - penalty * timeScale);
    this.applyCargoDamage(tier);
    const msg =
      kind === 'dropped_box'
        ? `砸中掉落货箱! 连击清零 -${penalty.toFixed(1)}s`
        : kind === 'darting_pet'
          ? `惊扰横穿萌宠! 连击清零 -${penalty.toFixed(1)}s`
          : `闯入交通管制! 连击清零 -${penalty.toFixed(1)}s`;
    this.driving.spawnText(msg, this.driving.renderLaneX, 445, '#F87171', 1.08);
    track('collision', { level: levelCfg.level, type: kind, tier, crash });
  }

  private finishDriving(): void {
    if (this.towerDrop) {
      this.towerDrop.timer = 0;
      this.resolveLostParcel();
    }
    platform.playSound('victory');
    const levelCfg = this.getActiveLevelConfig();
    const intactBonus = this.fragileIntact && this.packing.placed.some((p) => p.parcel.type === 'fragile') ? 80 : 0;
    const roadPickupBonus = levelCfg.requireRoadPickup && this.runRoadPickups > 0 ? 60 : 0;
    this.runTipEarned += intactBonus + roadPickupBonus + this.packingStats.synergyBonus + this.packingStats.fullLoadBonus;
    this.runCleanBonus =
      this.runCollisions === 0 && this.runDeliveries > 0 ? 40 + levelCfg.level * 2 : 0;
    if (this.runCleanBonus > 0) {
      track('clean_run', { level: levelCfg.level, deliveries: this.runDeliveries });
    }

    // 超时评级：准时率 + 丢件数决定 S/A/B 三星评价，并给一笔评价奖金。
    this.runRating = this.computeRunRating();
    const lvl = levelCfg.level;
    this.runRatingBonus =
      this.runRating === 3 ? 60 + lvl * 4 : this.runRating === 2 ? 30 + lvl * 2 : 15 + lvl;

    // Check level clear goal & unlock next level
    this.levelPassed = this.runDeliveries >= levelCfg.goalDeliveries;
    const isChallenge = this.challengeMode !== null;
    const firstClear =
      !this.isFestivalChallenge &&
      !isChallenge &&
      this.levelPassed &&
      this.currentLevel >= this.maxUnlockedLevel;
    this.runFirstClearBonus = firstClear ? 80 + lvl * 4 : 0;
    if (
      !this.isFestivalChallenge &&
      !isChallenge &&
      this.levelPassed &&
      this.currentLevel >= this.maxUnlockedLevel
    ) {
      this.maxUnlockedLevel = this.currentLevel + 1;
    }
    if (this.isFestivalChallenge && this.levelPassed) {
      const fest = getFestivalById(this.activeFestival);
      if (fest) {
        const claimKey = `festivalReward_${fest.id}_${getFestivalRotationKey(new Date())}`;
        if (!platform.loadData(claimKey, false)) {
          this.runFestivalReward = fest.rewardCoins;
          platform.saveData(claimKey, true);
          if (!this.festivalBadges.includes(fest.rewardBadge)) {
            this.festivalBadges.push(fest.rewardBadge);
          }
          track('festival_complete', { id: fest.id, reward: fest.rewardCoins });
        }
        const scooterSkin = SCOOTER_SKINS.find((s) => s.festivalId === fest.id);
        const towerSkin = TOWER_SKINS.find((t) => t.festivalId === fest.id);
        let unlockedNew = false;
        if (scooterSkin && !this.unlockedSkins.includes(scooterSkin.id)) {
          this.unlockedSkins.push(scooterSkin.id);
          unlockedNew = true;
        }
        if (towerSkin && !this.unlockedTowerSkins.includes(towerSkin.id)) {
          this.unlockedTowerSkins.push(towerSkin.id);
          unlockedNew = true;
        }
        if (unlockedNew) {
          track('festival_skin_unlock', { id: fest.id });
          this.showNotice(`🎉 解锁「${fest.name}」限定涂装！去车库装备`);
        } else if (this.runFestivalReward > 0) {
          this.showNotice(`🎉 ${fest.name}完成，获得 ${fest.rewardCoins} 金币！`);
        }
      }
    }
    if (this.levelPassed) {
      this.failStreak = 0;
      this.failStreakLevel = this.currentLevel;
    } else {
      if (this.failStreakLevel !== this.currentLevel) {
        this.failStreak = 0;
        this.failStreakLevel = this.currentLevel;
      }
      this.failStreak++;
    }

    const totalRun = this.getRunTotal();
    this.coins += totalRun;
    this.totalDeliveries += Math.max(1, this.runDeliveries);
    if (totalRun > this.bestReward) {
      this.bestReward = totalRun;
    }
    if (this.isFestivalChallenge) {
      if (totalRun > this.festivalBestScore) {
        this.festivalBestScore = totalRun;
        platform.saveData('festivalBestScore', this.festivalBestScore);
    platform.saveData('festivalBadges', this.festivalBadges);
      }
    }

    // Accumulate Real Today Stats for Daily King Leaderboard
    this.todayEarnings += totalRun;
    this.todayDeliveries += this.runDeliveries;
    this.todayBestRun = Math.max(this.todayBestRun, totalRun);
    this.todayMaxTower = Math.max(this.todayMaxTower, this.towerMaxLayers);
    this.todayRuns++;
    if (this.runDeliveries > 0) {
      if (this.runCollisions === 0) this.todayCleanRuns++;
      if (this.towerLostCount === 0) this.todayIntactRuns++;
    }
    const riderRank = getRiderRank(this.totalDeliveries).current;
    void leaderboard.submit({
      earnings: this.todayEarnings,
      tower: this.todayMaxTower,
      single: this.todayBestRun,
      clean: this.todayCleanRuns,
      intact: this.todayIntactRuns,
      level: riderRank.level,
      title: riderRank.title,
    });
    this.showReceiptPoster = false;

    if (this.todayEarnings > 2380) {
      this.showNotice('🎉 你已登顶【本地练习榜】第 1 名！');
    }

    if (this.levelPassed) {
      track('level_complete', {
        level: levelCfg.level,
        stars: this.runRating,
        totalRun,
        delivered: this.runDeliveries,
        goal: levelCfg.goalDeliveries,
        towerMax: this.towerMaxLayers,
        firstClear,
        firstClearBonus: this.runFirstClearBonus,
      });
      if (firstClear) {
        track('first_clear', { level: lvl, bonus: this.runFirstClearBonus });
      }
    } else {
      const missed = Math.max(
        0,
        this.runTotalOrders - this.runDeliveries - this.runExpired - this.towerLostCount
      );
      const reason =
        this.runExpired > 0
          ? 'timeout'
          : this.towerLostCount > 0
            ? 'tower_drop'
            : this.runDeliveries < levelCfg.goalDeliveries
              ? 'not_enough_deliveries'
              : 'time';
      track('level_fail', {
        level: levelCfg.level,
        reason,
        delivered: this.runDeliveries,
        goal: levelCfg.goalDeliveries,
        expired: this.runExpired,
        lost: this.towerLostCount,
        missed,
        timeLeft: Math.round(this.drivingTime * 10) / 10,
        towerMax: this.towerMaxLayers,
        assist: this.assistBonusActive,
        failStreak: this.failStreak,
      });
    }

    track('run_summary', {
      level: levelCfg.level,
      collisions: this.runCollisions,
      clean: this.runCollisions === 0,
      intact: this.towerLostCount === 0,
      cargoLoss: this.runCargoLoss,
      towerLost: this.towerLostCount,
      expired: this.runExpired,
      delivered: this.runDeliveries,
      goal: levelCfg.goalDeliveries,
      assist: this.assistBonusActive,
    });

    if (this.isFestivalChallenge && this.activeFestival) {
      const festivalRider = getRiderRank(this.totalDeliveries).current;
      void leaderboard.submitFestival(
        this.activeFestival,
        totalRun,
        festivalRider.level,
        festivalRider.title
      );
    }
    if (this.challengeMode) {
      const challengeRider = getRiderRank(this.totalDeliveries).current;
      void leaderboard.submitChallenge(
        this.challengeMode,
        totalRun,
        challengeRider.level,
        challengeRider.title
      );
      track('challenge_finish', {
        mode: this.challengeMode,
        score: totalRun,
        delivered: this.runDeliveries,
        level: levelCfg.level,
      });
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
        this.runEventBonus +
        this.runRatingBonus +
        this.runCleanBonus +
        this.runFirstClearBonus +
        this.runFestivalReward -
        this.towerLostPenalty -
        this.runTimeoutPenalty -
        this.runCargoLoss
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
    this.tapFeedbackUntil = this.animTime + 0.35;
    this.tapFeedbackX = pos.x;
    this.tapFeedbackY = pos.y;

    if (this.checkTutorialSkip(pos.x, pos.y)) {
      this.pointerDown = false;
      return;
    }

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
    } else if (
      this.state === 'DRIVING' &&
      this.departCountdown <= 0 &&
      !this.pendingPickup.active &&
      !this.swipeHandled
    ) {
      const dx = pos.x - this.pointerStart.x;
      const dy = pos.y - this.pointerStart.y;
      if (Math.abs(dx) > 26 && Math.abs(dx) > Math.abs(dy)) {
        const dir: -1 | 1 = dx < 0 ? -1 : 1;
        if (this.switchPlayerLane(dir)) platform.playSound('tap');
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
    } else if (this.state === 'LEVEL_MAP') {
      this.handleLevelMapTap(pos.x, pos.y);
    } else if (this.state === 'FESTIVAL_SELECT') {
      this.handleFestivalSelectTap(pos.x, pos.y);
    } else if (this.state === 'CHALLENGE') {
      if (dist < 18) this.handleChallengeHubTap(pos.x, pos.y);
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
        if (this.rotateTowerSelectionPublic()) {
          platform.playSound('rotate');
        } else {
          this.showNotice('旋转后超出高度或货架宽度');
        }
      } else if (key === 'Enter' || key === ' ') {
        this.startDriving();
      } else if (key === 'Escape') {
        this.state = 'LOBBY';
      }
      return;
    }

    if (this.state === 'DRIVING') {
      if (this.departCountdown > 0) {
        if ((key === 'Enter' || key === ' ') && this.departCountdown <= 4.65) {
          this.launchFromCountdown();
        } else if (key === 'Escape' || key === 'p' || key === 'P') {
          this.state = 'PAUSED';
          platform.playSound('tap');
        }
        return;
      }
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
    const count = Math.max(1, this.packing.tray.length);
    const w = count > 6 ? 37 : 52;
    const h = count > 6 ? 52 : 58;
    const gap = count > 6 ? 5 : 8;
    const totalW = Math.min(8, count) * w + Math.max(0, Math.min(8, count) - 1) * gap;
    const startX = Math.max(18, (375 - totalW) / 2);
    const y = count > 6 ? 479 : 476;
    return { x: startX + idx * (w + gap), y, w, h };
  }

  /** Responsive 2-column pickup shelf cards (supports 6, 8, 10 or 12 parcels cleanly). */
  private getPickupCardRect(idx: number) {
    const total = this.pickup.candidates.length;
    const w = 160;
    const gapX = 12;
    const startX = 20;
    const startY = 112;
    let h = 100;
    let gapY = 10;
    if (total > 10) {
      h = 66;
      gapY = 7;
    } else if (total > 8) {
      h = 80;
      gapY = 8;
    }
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    return { x: startX + col * (w + gapX), y: startY + row * (h + gapY), w, h };
  }

  private handlePickupTap(x: number, y: number): void {
    if (this.checkTutorialSkip(x, y)) return;
    // Back to lobby
    if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    // "扫码装车" CTA
    if (x >= 186 && x <= 357 && y >= 586 && y <= 638) {
      const need = this.tutorialActive() ? (this.getActiveLevelConfig().level === 1 ? 1 : 2) : 1;
      if (this.pickup.count >= need) {
        this.startPacking();
      } else {
        this.showNotice(need === 1 ? '先挑 1 件包裹再上车' : `这一关先挑 ${need} 件包裹`);
      }
      return;
    }
    // Shelf cards
    for (let i = 0; i < this.pickup.candidates.length; i++) {
      const r = this.getPickupCardRect(i);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        const result = this.pickup.toggle(i);
        if (result === 'selected') {
          this.trackTutorial('pickup_select');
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

  private parcelMood(type: ParcelType, urgency?: ParcelUrgency): ParcelFaceMood {
    if (urgency === 'express' || urgency === 'priority') return 'sweat';
    switch (type) {
      case 'fragile':
        return 'worried';
      case 'fresh':
        return 'cold';
      case 'fan':
        return 'dizzy';
      case 'long':
        return 'worried';
      default:
        return 'happy';
    }
  }

  /** Evaluates live packing expression: inverted long parcel -> dizzy, crushed fragile -> cry, cold fresh -> cold, urgent -> sweat. */
  private getPackingParcelMood(
    parcel: ParcelInstance,
    placedItem?: { gx: number; gy: number }
  ): ParcelFaceMood {
    if (parcel.type === 'long' && parcel.rotated && parcel.w > parcel.h) {
      return 'dizzy';
    }
    if (parcel.type === 'fragile' && placedItem) {
      for (let cy = 0; cy < placedItem.gy; cy++) {
        for (let dx = 0; dx < parcel.w; dx++) {
          const cell = this.cargoGrid[cy]?.[placedItem.gx + dx];
          if (cell && cell !== '__BLOCKED__' && cell !== parcel.id) {
            return 'cry';
          }
        }
      }
    }
    if (parcel.type === 'fresh') return 'cold';
    if (parcel.urgency === 'express' || parcel.urgency === 'priority') return 'sweat';
    return this.parcelMood(parcel.type, parcel.urgency);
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
    this.packingPointerHandled = false;
    // Tap a placed parcel to take it off the tower and return it to the tray.
    for (let i = this.packing.placed.length - 1; i >= 0; i--) {
      const r = this.getTowerParcelRect(this.packing.placed[i]);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        this.packing.removeTower(i);
        this.packingPointerHandled = true;
        platform.playSound('remove');
        return;
      }
    }

    // Tap a tray parcel to select it (drag also works).
    for (let i = 0; i < Math.min(8, this.packing.tray.length); i++) {
      const r = this.getTowerTrayRect(i);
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
    if (this.checkTutorialSkip(x, y)) return;
    if (isClick && this.packingPointerHandled) {
      this.packingPointerHandled = false;
      return;
    }
    // Top-left back button
    if (isClick && x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }

    // Top-right strap button ("绑带"): trades packing seconds for a much steadier tower
    if (isClick && x >= 265 && x <= 361 && y >= 14 && y <= 52) {
      if (this.getActiveLevelConfig().mechanics.strap) this.toggleStrap();
      return;
    }

    // Bottom Rotate button ("↻ 旋转")
    if (isClick && x >= 24 && x <= 124 && y >= 596 && y <= 646) {
      if (this.rotateTowerSelectionPublic()) {
        platform.playSound('rotate');
      } else {
        this.showNotice('旋转后超出高度或货架宽度');
      }
      return;
    }

    // Bottom Depart CTA ("出发派送！")
    if (isClick && x >= 134 && x <= 351 && y >= 594 && y <= 648) {
      this.startDriving();
      return;
    }

    // Drop a dragged tray parcel onto the tower stage.
    if (this.isDraggingParcel && this.dragTrayIdx !== null && y >= 140 && y <= 515) {
      const idx = this.dragTrayIdx;
      if (this.placeSelectedTowerParcel(idx, x)) {
        this.packing.selectedTrayIndex =
          this.packing.tray.length > 0 ? Math.min(idx, this.packing.tray.length - 1) : null;
      }
      return;
    }

    // Tap the stage with a selected tray parcel.
    if (isClick && y >= 140 && y <= 515 && this.packing.selectedTrayIndex !== null) {
      const idx = this.packing.selectedTrayIndex;
      if (this.placeSelectedTowerParcel(idx, x)) {
        this.packing.selectedTrayIndex =
          this.packing.tray.length > 0 ? Math.min(idx, this.packing.tray.length - 1) : null;
      }
    }
  }

  /** Public wrapper used by the rotate button & keyboard shortcut. */
  public rotateTowerSelectionPublic(): boolean {
    return this.packing.rotateTowerSelection();
  }

  private handleDrivingStart(x: number, y: number): void {
    if (this.adShowing) return;
    // Catch the slipping parcel with a tap anywhere before the context button.
    if (this.towerDrop) {
      const catchable = this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      if (catchable) {
        this.catchFallingParcel();
        this.swipeHandled = true;
        return;
      }
    }

    if (this.departCountdown > 0 || this.pendingPickup.active) return;

    // P2: optional rewarded-video repair prompt after a crash.
    if (
      this.repairOfferTimer > 0 &&
      REWARDED_AD_UNIT_ID &&
      !this.repairAdUsed &&
      x >= 190 &&
      x <= 340 &&
      y >= 484 &&
      y <= 512
    ) {
      this.showRepairAd();
      this.swipeHandled = true;
      return;
    }

    // L4+: one context-sensitive action button (horn / brake / boost).
    const levelCfg = this.getActiveLevelConfig();
    if (!levelCfg.isTutorial && Math.hypot(x - 318, y - 555) <= 46) {
      this.triggerContextAction();
      this.swipeHandled = true;
    }
  }

  private handleDrivingTap(x: number, y: number): void {
    if (this.adShowing) return;
    if (this.checkTutorialSkip(x, y)) return;
    // Pause button (top-right, above the earnings ticket)
    if (x >= 296 && x <= 368 && y >= 2 && y <= 40) {
      this.state = 'PAUSED';
      platform.playSound('tap');
      return;
    }

    // During pre-departure 5s countdown, allow optional "立即出发" button and lock road steering
    if (this.departCountdown > 0) {
      if (this.departCountdown <= 4.65 && x >= 98 && x <= 277 && y >= 456 && y <= 506) {
        this.launchFromCountdown();
      }
      return;
    }

    // Emergency: the slipping parcel can be caught by any tap during the window
    if (this.towerDrop) {
      const catchable =
        this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      if (catchable) {
        this.catchFallingParcel();
        return;
      }
    }

    // Optional spare strap pill button above brake button
    if (!this.strapBound && this.strapsRemaining > 0 && x >= 14 && x <= 104 && y >= 500 && y <= 534) {
      this.bindSpareStrapInRun();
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
    if (this.checkTutorialSkip(x, y)) return;
    if (this.state === 'LOBBY') {
      // Mute button top-right
      if (x >= 325 && x <= 362 && y >= 16 && y <= 50) {
        platform.setMuted(!platform.getMuted());
        return;
      }
      // Festival Icon Button on the upper-left (x: 12..78, y: 252..330)
      if (x >= 12 && x <= 78 && y >= 252 && y <= 330) {
        this.isFestivalChallenge = false;
        this.activeFestival = null;
        this.showFestivalBoard = false;
        this.state = 'FESTIVAL_SELECT';
        platform.playSound('tap');
        return;
      }
      // Centered Level & District Selector Pill above CTA (y: 446..494, x: 55..320) -> Quick arrows or opens Level Map
      if (y >= 446 && y <= 494 && x >= 55 && x <= 320) {
        if (x <= 95 && this.currentLevel > 1) {
          this.currentLevel--;
          this.syncPhaseWithLevel();
          this.saveProgress();
          platform.playSound('tap');
          return;
        }
        if (x >= 280 && this.currentLevel < this.maxUnlockedLevel) {
          this.currentLevel++;
          this.syncPhaseWithLevel();
          this.saveProgress();
          platform.playSound('tap');
          return;
        }
        this.state = 'LEVEL_MAP';
        platform.playSound('tap');
        return;
      }
      // Challenge hub top-right
      if (x >= 301 && x <= 359 && y >= 258 && y <= 324) {
        this.state = 'CHALLENGE';
        void leaderboard.refreshChallenge('daily');
        void leaderboard.refreshChallenge('endless');
        platform.playSound('tap');
        return;
      }
      // Centered Main CTA: "准备接单" (67.5..307.5, 498..554)
      if (x >= 65 && x <= 310 && y >= 496 && y <= 562) {
        this.startPicking();
        return;
      }
      // Symmetrical 3-column bottom dock: 车库升级 / 街坊图鉴 / 练习榜
      if (y >= 570 && y <= 648) {
        if (x >= 20 && x <= 128) {
          this.state = 'GARAGE';
          platform.playSound('tap');
          return;
        }
        if (x >= 134 && x <= 241) {
          this.state = 'CODEX';
          this.codexSelectedIdx = -1;
          platform.playSound('tap');
          return;
        }
        if (x >= 247 && x <= 355) {
          this.state = 'LEADERBOARD';
          void leaderboard.refresh(this.leaderboardTab);
          platform.playSound('tap');
          return;
        }
      }
    } else if (this.state === 'GARAGE') {
      if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Tabs (five 62px tickets at y 88..126)
      if (y >= 88 && y <= 126) {
        const tabKeys: GarageTab[] = ['box', 'vehicle', 'accessory', 'skin', 'tower'];
        const idx = Math.floor((x - 20) / 66);
        if (idx >= 0 && idx < tabKeys.length && x <= 20 + idx * 66 + 62) {
          this.garageTab = tabKeys[idx];
          this.garagePage = 0;
          platform.playSound('tap');
          return;
        }
      }
      // Upgrade items
      const list =
        this.garageTab === 'box'
          ? BOX_UPGRADES
          : this.garageTab === 'vehicle'
          ? VEHICLE_UPGRADES
          : this.garageTab === 'accessory'
          ? ACCESSORY_UPGRADES
          : this.garageTab === 'skin'
          ? SCOOTER_SKINS
          : TOWER_SKINS;
      const pageCount = Math.max(1, Math.ceil(list.length / 4));
      if (pageCount > 1 && y >= 604 && y <= 644) {
        if (x >= 20 && x <= 116 && this.garagePage > 0) {
          this.garagePage--;
          platform.playSound('tap');
          return;
        }
        if (x >= 259 && x <= 355 && this.garagePage < pageCount - 1) {
          this.garagePage++;
          platform.playSound('tap');
          return;
        }
      }
      for (let i = 0; i < 4; i++) {
        const itemIndex = this.garagePage * 4 + i;
        if (itemIndex >= list.length) break;
        const iy = 144 + i * 112;
        if (x >= 20 && x <= 355 && y >= iy && y <= iy + 98) {
          this.handleGarageItemClick(this.garageTab, list[itemIndex].id, list[itemIndex].price);
          return;
        }
      }
    } else if (this.state === 'CODEX') {
      if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Three category tabs (y: 54..86)
      if (y >= 54 && y <= 86) {
        for (let i = 0; i < 3; i++) {
          const tx = 20 + i * 116;
          if (x >= tx && x <= tx + 108) {
            this.codexPage = i;
            this.codexSelectedIdx = -1;
            platform.playSound('tap');
            return;
          }
        }
      }
      // Action pose pills inside selected neighbor bio strip (y: 612..636)
      if (
        this.codexSelectedIdx >= 0 &&
        this.neighbors[this.codexSelectedIdx] &&
        this.isNeighborUnlocked(this.neighbors[this.codexSelectedIdx]) &&
        y >= 610 &&
        y <= 640
      ) {
        const modes: NpcActionMode[] = ['auto', 'wave', 'phone', 'signature'];
        for (let i = 0; i < modes.length; i++) {
          const px = 34 + i * 78;
          if (x >= px && x <= px + 70) {
            this.codexActionMode = modes[i];
            platform.playSound('tap');
            return;
          }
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
      // Back button (hitbox: 14..56 x 14..56)
      if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Leaderboard Tabs (y: 54..88, five 63px tabs)
      if (y >= 54 && y <= 88) {
        const tabKeys: ('earnings' | 'tower' | 'single' | 'clean' | 'intact')[] = [
          'earnings',
          'tower',
          'single',
          'clean',
          'intact',
        ];
        const idx = Math.floor((x - 18) / 67);
        if (idx >= 0 && idx < tabKeys.length && x <= 18 + idx * 67 + 63) {
          this.leaderboardTab = tabKeys[idx];
          void leaderboard.refresh(this.leaderboardTab);
          platform.playSound('tap');
          return;
        }
      }
      // Bottom Dispatch CTA button: 🛵 立即出车冲榜 · 争夺今日单王 (y: 596..648, x: 24..351)
      if (x >= 24 && x <= 351 && y >= 596 && y <= 648) {
        platform.playSound('upgrade');
        this.startPicking();
        return;
      }
    } else if (this.state === 'PAUSED') {
      // Primary CTA: 继续派送 (x: 44..331, y: 148..200)
      if (x >= 44 && x <= 331 && y >= 148 && y <= 202) {
        this.state = 'DRIVING';
        platform.playSound('tap');
        return;
      }
      // Master sound + reduced motion toggles (y: 214..282)
      if (y >= 214 && y <= 282) {
        if (x >= 44 && x <= 182) {
          platform.setMuted(!platform.getMuted());
          platform.playSound('tap');
          return;
        }
        if (x >= 193 && x <= 331) {
          platform.setReducedMotion(!platform.getReducedMotion());
          platform.playSound('tap');
          return;
        }
      }
      // Secondary pill: 重新装车 (x: 44..331, y: 300..346)
      if (x >= 44 && x <= 331 && y >= 300 && y <= 348) {
        this.startPicking();
        return;
      }
      // Bottom button: 返回老街大厅 (x: 84..291, y: 386..432)
      if (x >= 78 && x <= 297 && y >= 384 && y <= 434) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
    } else if (this.state === 'GAMEOVER') {
      // If receipt poster modal is open, route clicks exclusively to poster
      if (this.showReceiptPoster) {
        this.handleReceiptPosterTap(x, y);
        return;
      }

      // Check receipt poster button tap: 📜 晒老街快递小票 (长条幽默账单)
      if (x >= 44 && x <= 331 && y >= 448 && y <= 496) {
        this.showReceiptPoster = true;
        platform.playSound('tap');
        return;
      }

      // Optional rewarded video: no ad unit => no button, no free bonus.
      const adEnabled = REWARDED_AD_UNIT_ID.length > 0;
      if (adEnabled && !this.adBonusClaimed && !this.adPending && x >= 44 && x <= 331 && y >= 498 && y <= 542) {
        this.adPending = true;
        track('ad_request', { placement: 'double_tip', level: this.currentLevel });
        platform.showRewardedAd(REWARDED_AD_UNIT_ID, (ok) => {
          this.adPending = false;
          track('ad_result', { placement: 'double_tip', ok });
          if (!ok) {
            this.showNotice('广告未完成，没有小费加成');
            return;
          }
          const bonus = Math.max(30, Math.round(this.runTipEarned * 0.6));
          this.runTipEarned += bonus;
          this.coins += bonus;
          if (this.getRunTotal() > this.bestReward) this.bestReward = this.getRunTotal();
          this.adBonusClaimed = true;
          this.saveProgress();
          platform.playSound('upgrade');
          this.showNotice(`🎬 小费 +¥${bonus}！`);
        });
        return;
      }

      const actionY = adEnabled && !this.adBonusClaimed ? 548 : 504;
      // Next Level / Replay Level / Festival restart
      if (x >= 44 && x <= 202 && y >= actionY && y <= actionY + 54) {
        if (this.challengeMode) {
          const mode = this.challengeMode;
          platform.playSound('upgrade');
          this.startPicking(undefined, mode);
          return;
        }
        if (this.isFestivalChallenge) {
          const fest = this.activeFestival;
          platform.playSound('upgrade');
          this.startPicking(fest ?? undefined);
          return;
        }
        if (this.levelPassed) {
          this.currentLevel++;
          this.syncPhaseWithLevel();
          this.saveProgress();
        }
        this.startPicking();
        return;
      }
      // Return to Lobby
      if (x >= 212 && x <= 331 && y >= actionY && y <= actionY + 54) {
        if (!this.isFestivalChallenge && !this.challengeMode && this.levelPassed) {
          this.currentLevel++;
          this.syncPhaseWithLevel();
          this.saveProgress();
        }
        this.isFestivalChallenge = false;
        this.activeFestival = null;
        this.challengeMode = null;
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
    }
  }

  private handleGarageItemClick(tab: GarageTab, id: string, price: number): void {
    let bought = false;
    if (tab === 'box') {
      if (this.unlockedBoxes.includes(id)) {
        this.currentBoxId = id;
        platform.playSound('tap');
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedBoxes.push(id);
        this.currentBoxId = id;
        bought = true;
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
        bought = true;
        platform.playSound('upgrade');
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    } else if (tab === 'accessory') {
      if (this.unlockedAccessories.includes(id)) {
        this.currentAccessoryId = id;
        platform.playSound('tap');
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedAccessories.push(id);
        this.currentAccessoryId = id;
        bought = true;
        platform.playSound('upgrade');
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    } else if (tab === 'skin') {
      const skinDef = SCOOTER_SKINS.find((s) => s.id === id);
      if (skinDef?.festivalId && !this.unlockedSkins.includes(id)) {
        this.showNotice(`完成「${getFestivalById(skinDef.festivalId)?.name ?? '节日'}」解锁限定涂装`);
        return;
      }
      if (this.unlockedSkins.includes(id)) {
        this.currentSkinId = id;
        platform.playSound('tap');
        track('cosmetic_equip', { kind: 'scooter', id });
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedSkins.push(id);
        this.currentSkinId = id;
        bought = true;
        platform.playSound('upgrade');
        track('cosmetic_buy', { kind: 'scooter', id, price, coins: this.coins });
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    } else {
      const towerDef = TOWER_SKINS.find((t) => t.id === id);
      if (towerDef?.festivalId && !this.unlockedTowerSkins.includes(id)) {
        this.showNotice(`完成「${getFestivalById(towerDef.festivalId)?.name ?? '节日'}」解锁限定货塔`);
        return;
      }
      if (this.unlockedTowerSkins.includes(id)) {
        this.currentTowerSkinId = id;
        platform.playSound('tap');
        track('cosmetic_equip', { kind: 'tower', id });
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedTowerSkins.push(id);
        this.currentTowerSkinId = id;
        bought = true;
        platform.playSound('upgrade');
        track('cosmetic_buy', { kind: 'tower', id, price, coins: this.coins });
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} 🪙`);
        return;
      }
    }
    if (bought) {
      track('upgrade_buy', { tab, id, price, coins: this.coins });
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
      case 'LEVEL_MAP':
        this.renderLevelMap(ctx);
        break;
      case 'FESTIVAL_SELECT':
        this.renderFestivalSelect(ctx);
        break;
      case 'CHALLENGE':
        this.renderChallengeHub(ctx);
        break;
      case 'GAMEOVER':
        this.renderSummary(ctx);
        break;
    }

    // Tap feedback ring: confirms the canvas is receiving touch coordinates.
    if (this.animTime < this.tapFeedbackUntil) {
      const t = Math.max(0, Math.min(1, (this.tapFeedbackUntil - this.animTime) / 0.35));
      ctx.save();
      ctx.strokeStyle = `rgba(250, 204, 21, ${0.25 + t * 0.65})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.tapFeedbackX, this.tapFeedbackY, 9 + (1 - t) * 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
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

  /** Extends a 375x667 backdrop into the portrait letterbox so the phone edges are filled. */
  private drawFullBleedBackdrop(ctx: CanvasRenderingContext2D, image: CanvasImageSource): void {
    const extra = platform.getLetterboxLogicalY();
    if (extra > 0) {
      ctx.drawImage(image, 0, -extra, 375, 667 + extra * 2);
      // Warm top band + lantern dots so the notch/letterbox area is visibly filled.
      const topGlow = ctx.createLinearGradient(0, -extra, 0, 6);
      topGlow.addColorStop(0, 'rgba(43, 25, 58, 0.98)');
      topGlow.addColorStop(0.55, 'rgba(104, 52, 34, 0.72)');
      topGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = topGlow;
      ctx.fillRect(0, -extra, 375, extra + 6);
      for (let i = 0; i < 6; i++) {
        const lx = 26 + i * 65 + Math.sin(this.visualTime * 0.8 + i) * 3;
        const ly = -extra + 18 + (i % 2) * 10;
        ctx.fillStyle = i % 2 === 0 ? '#F59E0B' : '#EF4444';
        ctx.strokeStyle = 'rgba(43, 25, 18, 0.8)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      const bottomGlow = ctx.createLinearGradient(0, 661, 0, 667 + extra);
      bottomGlow.addColorStop(0, 'rgba(0, 0, 0, 0)');
      bottomGlow.addColorStop(1, 'rgba(28, 19, 28, 0.9)');
      ctx.fillStyle = bottomGlow;
      ctx.fillRect(0, 661, 375, extra + 6);
    }
    ctx.drawImage(image, 0, 0, 375, 667);
  }

  /** Flat page backgrounds also need to reach the phone edges. */
  private fillLetterbox(ctx: CanvasRenderingContext2D, color: string): void {
    const extra = platform.getLetterboxLogicalY();
    if (extra <= 0) return;
    ctx.fillStyle = color;
    ctx.fillRect(0, -extra, 375, extra);
    ctx.fillRect(0, 667, 375, extra);
  }

  private renderLobby(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    // Baked, fully layered lobby scene (base alley + midground + shops + lighting)
    const bg = ResourceManager.getLobbyBackdrop();
    if (bg) this.drawFullBleedBackdrop(ctx, bg);

    // Warm dust motes drift in the sunbeams
    ctx.fillStyle = 'rgba(255, 250, 220, 0.5)';
    for (let i = 0; i < 12; i++) {
      const mx = (i * 53 + this.visualTime * 14) % 375;
      const my = 60 + Math.sin(this.visualTime * 0.9 + i) * 35 + i * 24;
      ctx.beginPath();
      ctx.arc(mx, my, 2 + (i % 2), 0, Math.PI * 2);
      ctx.fill();
    }

    // Swaying cloth banners at the edges of the hero stage
    ResourceManager.drawLobbyBanners(ctx, this.visualTime, true);

    // Hero standing beside the loaded scooter
    const veh = this.getCurrentVehicle();
    ctx.save();
    ctx.translate(188, 396);
    ctx.scale(1.2, 1.2);
    ResourceManager.drawLobbyHero(
      ctx,
      0,
      0,
      this.visualTime,
      veh.color,
      veh.accentColor,
      veh.id,
      this.currentBoxId,
      this.currentAccessoryId
    );
    ctx.restore();

    // Foreground depth: lanterns placed neatly at the outer flanks
    ResourceManager.drawLantern(ctx, 26, 444, 13, true);
    ResourceManager.drawLantern(ctx, 349, 434, 13, true);

    // Top Status Capsules (Cel-Shaded Toon Style)
    const rank = getRiderRank(this.totalDeliveries).current;
    spriteManager.drawCelPanel(ctx, 14, 16, 186, 32, 16, '#FFFBF0', '#EFE3CC', 2.4);
    ctx.fillStyle = INK;
    ctx.font = 'bold 11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`★ Lv.${rank.level} ${rank.title} · ${this.totalDeliveries}单`, 24, 32, 168);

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

    // Festival + challenge are always visible from the first launch.
    this.drawLobbyDockButton(ctx, 16, 258, 58, 66, 'festival', '节日事件', '#FEF08A', '#D97706');
    const activeFestival = getActiveFestival(
      new Date(),
      platform.loadData<string>('festivalOverride', '')
    );
    if (activeFestival) {
      ctx.fillStyle = '#DC2626';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(69, 263, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', 69, 263.5);
    }
    this.drawLobbyDockButton(ctx, 301, 258, 58, 66, 'challenge', '挑战', '#FCE7F3', '#DB2777');

    // Centered Level & District Selector Pill pointing down onto main CTA (x: 60..315, y: 450..488)
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.22)';
    ctx.beginPath();
    ctx.roundRect(62, 453, 255, 38, 19);
    ctx.fill();

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(60, 450, 255, 38, 19);
    ctx.fill();
    ctx.stroke();

    // Speech pointer tail centered at 187.5
    ctx.beginPath();
    ctx.moveTo(180, 487.5);
    ctx.lineTo(187.5, 496);
    ctx.lineTo(195, 487.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (this.maxUnlockedLevel > 1) {
      ctx.fillStyle = this.currentLevel > 1 ? '#B45309' : 'rgba(140, 98, 57, 0.32)';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('◀', 79, 469);

      ctx.fillStyle = this.currentLevel < this.maxUnlockedLevel ? '#B45309' : 'rgba(140, 98, 57, 0.32)';
      ctx.fillText('▶', 296, 469);
    }

    ctx.fillStyle = INK;
    ctx.font = 'bold 11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const stageTag = levelCfg.isTutorial ? '新手引导' : district.badgeText;
    ctx.fillText(
      `第${levelCfg.level}关 · ${district.name} (${stageTag})`,
      187.5,
      464,
      194
    );
    ctx.fillStyle = district.accentColor;
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      `通关目标: 送达 ${levelCfg.goalDeliveries} 单`,
      187.5,
      478.5,
      194
    );
    ctx.restore();

    // Centered Main CTA ("准备接单")
    ResourceManager.drawCandyButton(ctx, 67.5, 498, 240, 56, '准备接单', 'gold', 21, false);

    // Symmetrical 3-Column Bottom Tool Dock, always available.
    const unlockedCount = this.neighbors.filter((n) => this.isNeighborUnlocked(n)).length;
    this.drawLobbyDockButton(ctx, 24, 574, 101, 68, 'garage', '车库升级', '#BAE6FD', '#0284C7');
    this.drawLobbyDockButton(
      ctx,
      137,
      574,
      101,
      68,
      'codex',
      '街坊图鉴',
      '#FCE7F3',
      '#DB2777',
      `${unlockedCount}/${this.neighbors.length}`
    );
    this.drawLobbyDockButton(ctx, 250, 574, 101, 68, 'leaderboard', '练习榜', '#FEF08A', '#D97706');
  }

  private drawLobbyDockButton(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    kind: 'garage' | 'codex' | 'leaderboard' | 'festival' | 'challenge',
    label: string,
    tint: string,
    accent: string,
    badge?: string
  ): void {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Ground cast shadow
    ctx.fillStyle = 'rgba(74, 44, 24, 0.28)';
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 6, w, h, 14);
    ctx.fill();

    // 3D bottom lip matching drawCandyButton cel style
    ctx.fillStyle = accent;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(x, y + 4, w, h, 14);
    ctx.fill();
    ctx.stroke();

    // Warm cream main card face
    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.fill();

    // Colored top icon zone + ribbon footer inside clipped card
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.clip();

    ctx.fillStyle = tint;
    ctx.fillRect(x, y, w, h - 22);

    // Subtle top glossy shine
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    ctx.roundRect(x + 8, y + 4, w - 16, 12, 6);
    ctx.fill();

    // Lower label band
    ctx.fillStyle = '#FFF7E6';
    ctx.fillRect(x, y + h - 22, w, 22);
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y + h - 22);
    ctx.lineTo(x + w, y + h - 22);
    ctx.stroke();
    ctx.restore();

    // Crisp outer ink outline
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.stroke();

    // Custom Guochao cel-shaded vector icons
    const cx = x + w * 0.5;
    const cy = y + 23;
    ctx.save();
    ctx.translate(cx, cy);
    if (kind === 'challenge') {
      // Trophy cup icon
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-10, -12);
      ctx.lineTo(10, -12);
      ctx.lineTo(7, 0);
      ctx.quadraticCurveTo(0, 9, -7, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#DB2777';
      ctx.fillRect(-7, 10, 14, 4);
      ctx.strokeRect(-7, 10, 14, 4);
      ctx.beginPath();
      ctx.arc(-12, -6, 4, Math.PI * 0.5, Math.PI * 1.5);
      ctx.arc(12, -6, 4, Math.PI * 1.5, Math.PI * 0.5);
      ctx.stroke();
    } else if (kind === 'festival') {
      // Festive gift box icon matching dock style
      ctx.fillStyle = '#DC2626';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-10, -9, 20, 18, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FACC15';
      ctx.fillRect(-2.5, -9, 5, 18);
      ctx.strokeRect(-2.5, -9, 5, 18);
      ctx.fillRect(-10, -2, 20, 4);
      ctx.strokeRect(-10, -2, 20, 4);

      ctx.beginPath();
      ctx.arc(-4, -11, 4, 0, Math.PI * 2);
      ctx.arc(4, -11, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#FEF08A';
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'garage') {
      // Striped shop awning + wrench/scooter wheel motif
      ctx.fillStyle = '#E86A33';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-19, -5);
      ctx.lineTo(-15, -14);
      ctx.lineTo(15, -14);
      ctx.lineTo(19, -5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cream awning stripes
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(-9, -13, 6, 7);
      ctx.fillRect(3, -13, 6, 7);
      ctx.strokeRect(-15, -5, 30, 17);
      ctx.fillStyle = '#FFF8E6';
      ctx.fillRect(-15, -5, 30, 17);
      ctx.strokeRect(-15, -5, 30, 17);

      // Golden wrench diagonal emblem inside garage bay
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-8, -1, 16, 5, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-8, 1.5, 4.5, 0, Math.PI * 2);
      ctx.arc(8, 1.5, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFF8E6';
      ctx.beginPath();
      ctx.arc(-8, 1.5, 1.8, 0, Math.PI * 2);
      ctx.arc(8, 1.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'codex') {
      // Guochao neighborhood booklet with golden clasp & smiling face badge
      ctx.fillStyle = '#E86A33';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-14, -14, 28, 28, 5);
      ctx.fill();
      ctx.stroke();

      // Spine band
      ctx.fillStyle = '#9A3412';
      ctx.fillRect(-14, -13, 6, 26);
      ctx.strokeRect(-14, -13, 6, 26);

      // Cream portrait emblem on cover
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(3, -1, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Cute stylized head + smile inside portrait
      ctx.fillStyle = '#FDE047';
      ctx.beginPath();
      ctx.arc(3, -2, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(1.5, -2.5, 0.9, 0, Math.PI * 2);
      ctx.arc(4.5, -2.5, 0.9, 0, Math.PI * 2);
      ctx.fill();

      // Gold bookmark ribbon
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.moveTo(9, 12);
      ctx.lineTo(13, 12);
      ctx.lineTo(13, 18);
      ctx.lineTo(11, 16);
      ctx.lineTo(9, 18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Golden champion trophy cup with twin handles, pedestal & star
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;

      // Twin handles
      ctx.beginPath();
      ctx.arc(-11, -6, 5, Math.PI * 0.5, Math.PI * 1.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(11, -6, 5, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.stroke();

      // Trophy cup body
      const cupGrad = ctx.createLinearGradient(0, -14, 0, 5);
      cupGrad.addColorStop(0, '#FEF08A');
      cupGrad.addColorStop(1, '#F59E0B');
      ctx.fillStyle = cupGrad;
      ctx.beginPath();
      ctx.moveTo(-11, -13);
      ctx.lineTo(11, -13);
      ctx.quadraticCurveTo(10, 2, 0, 4);
      ctx.quadraticCurveTo(-10, 2, -11, -13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Stem & base pedestal
      ctx.fillStyle = '#D97706';
      ctx.fillRect(-3, 4, 6, 5);
      ctx.strokeRect(-3, 4, 6, 5);
      ctx.fillStyle = '#92400E';
      ctx.beginPath();
      ctx.roundRect(-9, 9, 18, 5, 2);
      ctx.fill();
      ctx.stroke();

      // Crisp crimson star on cup
      ctx.fillStyle = '#E86A33';
      ctx.beginPath();
      ctx.arc(0, -5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Optional compact count badge in top-right corner
    if (badge) {
      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(x + w - 31, y + 4, 27, 14, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = 'bold 8.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, x + w - 17.5, y + 11.2);
    }

    // Card title
    ctx.fillStyle = INK;
    ctx.font = w < 70 ? 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif' : 'bold 11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, y + h - 11);
    ctx.restore();
  }

  // ==================== PICKUP SHELF (取件) ====================

  private renderPickup(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    const letterboxY = platform.getLetterboxLogicalY();
    ctx.fillStyle = 'rgba(42, 26, 16, 0.6)';
    ctx.fillRect(0, -letterboxY, 375, 667 + letterboxY * 2);

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    // Header ticket
    const box = this.getCurrentBox();
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    this.hudManager.drawLogisticsTicket(ctx, 62, 11, 299, 58, '#FF6B1A', 18, 29);
    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${levelCfg.isTutorial ? 'TUTORIAL' : 'STAGE'} · ${district.name}`, 73, 21);
    ctx.fillStyle = INK;
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(levelCfg.name, 73, 43, 210);
    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`货架 ${box.towerWidth}宽×${box.towerHeight}高`, 348, 21);

    // Level Tutorial / tower rule strip
    const rank = getRiderRank(this.totalDeliveries).current;
    const urgentOddsPct = Math.round((rank.priorityChance + rank.expressChance) * 100);
    const pickupTip = this.getTutorialHint();
    if (pickupTip) {
      this.renderTutorialHint(ctx, pickupTip);
    } else {
      spriteManager.drawCelPanel(
        ctx,
        20,
        78,
        335,
        26,
        10,
        levelCfg.isTutorial ? '#DCFCE7' : '#FFF7D6',
        levelCfg.isTutorial ? '#86EFAC' : '#EFE3CC',
        2
      );
      ctx.fillStyle = levelCfg.isTutorial ? '#166534' : '#8C6239';
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      const hintMsg = levelCfg.tutorialSteps
        ? levelCfg.tutorialSteps.pickup
        : `Lv.${rank.level} ${rank.title} · 目标${levelCfg.goalDeliveries}单 · 货架${box.towerWidth}宽×${box.towerHeight}高 · 急件${urgentOddsPct}%`;
      ctx.fillText(hintMsg, 187.5, 91, 320);
      this.tutorialSkipHit = null;
    }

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
    ctx.fillText('⚡加急 / ★优先 高小费但超时扣钱', 32, 626);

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
    const urgency = parcel.urgency ?? 'normal';
    const uProf = URGENCY_PROFILES[urgency];
    const compact = r.h < 90;
    const ultraCompact = r.h < 75;

    // Hard shadow + card
    ctx.fillStyle = 'rgba(35, 24, 17, 0.3)';
    ctx.beginPath();
    ctx.roundRect(r.x + 2, r.y + 4, r.w, r.h, 12);
    ctx.fill();

    ctx.fillStyle = selected
      ? '#FFF3C4'
      : urgency === 'express'
      ? '#FFF5F5'
      : urgency === 'priority'
      ? '#FFFBEB'
      : '#FFFDF5';
    ctx.strokeStyle = selected
      ? '#F59E0B'
      : urgency === 'express'
      ? '#EF4444'
      : urgency === 'priority'
      ? '#D97706'
      : '#E3CFA8';
    ctx.lineWidth = selected ? 3 : urgency !== 'normal' ? 2.2 : 2;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 12);
    ctx.fill();
    ctx.stroke();

    // Parcel illustration (scales cleanly for 6/8/10/12 card shelves)
    const artScale = ultraCompact ? 0.68 : compact ? 0.82 : 1.0;
    const artW = Math.round(Math.min(62, 32 + parcel.w * 12) * artScale);
    const artH = Math.round(Math.min(62, 32 + parcel.h * 10) * artScale);
    const artX = r.x + (ultraCompact ? 8 : 11);
    const artY = r.y + (r.h - artH) * (ultraCompact ? 0.38 : 0.5);
    ResourceManager.drawParcelArt(ctx, artX, artY, artW, artH, parcel, selected, false);

    if (!ultraCompact) {
      ResourceManager.drawParcelMoodBadge(
        ctx,
        artX + artW - 6,
        artY + artH - 6,
        compact ? 7 : 8.5,
        this.parcelMood(parcel.type, urgency)
      );
    }

    const textX = artX + artW + 8;

    // Texts
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = `bold ${ultraCompact ? 11 : compact ? 12 : 13}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(parcel.name, textX, r.y + (ultraCompact ? 17 : compact ? 22 : 28), r.w - (textX - r.x) - 20);

    ctx.fillStyle = urgency === 'express' ? '#B91C1C' : '#8C6239';
    ctx.font = `bold ${ultraCompact ? 9 : 10}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(
      `${parcel.w}×${parcel.h}格 · ¥${parcel.baseFee + parcel.tip}`,
      textX,
      r.y + (ultraCompact ? 33 : compact ? 40 : 47),
      r.w - (textX - r.x) - 6
    );

    // Priority / Express urgency badge OR Parcel personality line
    if (urgency !== 'normal') {
      const tagW = ultraCompact ? 82 : 88;
      const tagH = ultraCompact ? 15 : 18;
      const tagY = r.y + (ultraCompact ? 42 : compact ? 50 : 58);
      ctx.fillStyle = uProf.badgeBg;
      ctx.strokeStyle = uProf.badgeBorder;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(textX, tagY, tagW, tagH, tagH / 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = uProf.badgeText;
      ctx.font = `bold ${ultraCompact ? 8 : 9}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(
        `${uProf.shortTag} 罚-¥${parcel.timeoutPenalty ?? 0}`,
        textX + tagW * 0.5,
        tagY + tagH * 0.53
      );
    } else if (!ultraCompact) {
      const quipText =
        parcel.type === 'normal'
          ? PARCEL_NEEDS[parcel.type]
          : `“${PARCEL_QUIPS[parcel.type].normal}”`;
      const tagColors: Record<ParcelType, string> = {
        normal: '#E2E8F0',
        fresh: '#DBEAFE',
        fragile: '#FCE7F3',
        long: '#FEF3C7',
        fan: '#E2E8F0',
      };
      const tagW = Math.min(r.x + r.w - textX - 6, Math.max(54, quipText.length * 10 + 12));
      ctx.fillStyle = tagColors[parcel.type];
      ctx.strokeStyle = 'rgba(74, 44, 24, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(textX, r.y + (compact ? 50 : 58), tagW, compact ? 16 : 19, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = `bold ${compact ? 8.5 : 9.5}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(quipText, textX + tagW * 0.5, r.y + (compact ? 58 : 68), tagW - 6);
    }

    // Destination: where this parcel has to go (visible before the player commits)
    const dest = this.neighbors.find((n) => n.id === parcel.destId);
    if (dest) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8C6239';
      ctx.font = `bold ${ultraCompact ? 8 : 8.5}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText(
        `→ ${dest.dest} · ${parcel.customPatience ?? PARCEL_PATIENCE[parcel.type]}s`,
        r.x + 10,
        r.y + r.h - (ultraCompact ? 8 : 10),
        r.w - 20
      );
    }

    // Selected check
    if (selected) {
      const chkR = ultraCompact ? 8 : 10;
      const cx = r.x + r.w - (ultraCompact ? 12 : 15);
      const cy = r.y + (ultraCompact ? 12 : 15);
      ctx.fillStyle = '#16A34A';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, chkR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx - 4, cy);
      ctx.lineTo(cx - 1, cy + 3);
      ctx.lineTo(cx + 4.5, cy - 3.5);
      ctx.stroke();
    }
  }

  private getTowerLayout() {
    const centerX = 187.5;
    const baseY = 505;
    const unit = 50;
    const platformW = this.packing.towerWidth * unit;
    const maxH = this.packing.towerHeightLimit * unit;
    return { centerX, baseY, unit, platformW, maxH, towerTopY: baseY - maxH };
  }

  private getTowerTrayRect(idx: number) {
    const count = Math.min(8, Math.max(1, this.packing.tray.length));
    const size = 40;
    const gap = 4;
    const totalW = count * size + (count - 1) * gap;
    const startX = (375 - totalW) / 2;
    return { x: startX + idx * (size + gap), y: 530, w: size, h: size };
  }

  private getTowerParcelRect(item: PlacedParcel) {
    const { centerX, baseY, unit } = this.getTowerLayout();
    const parcel = item.parcel;
    return {
      x: centerX + (item.x ?? 0) * unit - (parcel.w * unit) / 2 + 2,
      y: baseY - (item.y ?? 0) * unit - parcel.h * unit + 2,
      w: parcel.w * unit - 4,
      h: parcel.h * unit - 4,
    };
  }

  private getTowerSnapX(pointerX: number, parcel: ParcelInstance): number {
    const { centerX, unit } = this.getTowerLayout();
    return this.packing.snapTowerX(parcel, (pointerX - centerX) / unit);
  }

  private placeSelectedTowerParcel(trayIdx: number, pointerX: number, notifyFailure = true): boolean {
    const parcel = this.packing.tray[trayIdx];
    if (!parcel) return false;
    const x = this.getTowerSnapX(pointerX, parcel);
    const result = this.packing.placeTower(trayIdx, x);
    if (result.fits) {
      platform.playSound('pack');
      platform.playSound('tape');
      this.trackTutorial('packing_place');
      return true;
    }
    if (notifyFailure) {
      this.showNotice(
        this.packing.getTowerHeight() + parcel.h > this.packing.towerHeightLimit
          ? '货塔到顶啦，先出发或取下别的件'
          : '超出货架宽度，往中间挪一点'
      );
    }
    return false;
  }

  /** Step-gated tutorial overlay; implemented with the tutorial system. */
  private renderTutorialOverlay(_ctx: CanvasRenderingContext2D): void {
    // no-op until the guided steps are initialized
  }

  private renderPacking(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    const letterboxY = platform.getLetterboxLogicalY();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.36)';
    ctx.fillRect(0, -letterboxY, 375, 667 + letterboxY * 2);
    this.renderDistrictAtmosphere(ctx, 375, 667);

    ResourceManager.drawBackButton(ctx, 14, 14, 38);
    if (this.getActiveLevelConfig().mechanics.strap) {
      const strapLabel = this.strapBound
        ? `已绑(${this.strapsRemaining})`
        : this.strapsRemaining > 0
          ? `绑带×${this.strapsRemaining} -4s`
          : '无绑带';
      ResourceManager.drawCandyButton(
        ctx,
        264,
        14,
        97,
        38,
        strapLabel,
        this.strapBound ? 'green' : this.strapsRemaining > 0 ? 'cream' : 'gray',
        12.5,
        false
      );
    }

    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const cfg = PHASE_CONFIGS[this.phase];
    const effectiveColorBonus = cfg.colorBonusRate + district.colorBonusBoost;
    const stats = this.packing.computeTowerStats(effectiveColorBonus, cfg.fullLoadMoneyBonus);
    const towerH = this.packing.getTowerHeight();
    const limit = this.packing.towerHeightLimit;

    // Top ticket + timer only; the tower has its own summary strip.
    this.hudManager.renderPackingHUD(ctx, {
      packingTime: this.packingTime,
      freeCells: Math.max(0, limit - towerH),
      totalCells: limit,
      totalEstimate: stats.totalEstimate,
      synergyPairs: stats.synergyPairs,
      colorBonusRate: effectiveColorBonus,
      capacityLabel: '余高',
      showSummary: false,
    });

    // Coaching strip (tutorial hint replaces the static hint while active)
    const packingTip = this.getTutorialHint();
    if (packingTip) {
      this.renderTutorialHint(ctx, packingTip);
    } else {
      spriteManager.drawCelPanel(
        ctx,
        14,
        62,
        347,
        24,
        10,
        levelCfg.isTutorial ? '#DCFCE7' : '#FFFDF5',
        levelCfg.isTutorial ? '#86EFAC' : '#EADBC0',
        2.2
      );
      ctx.fillStyle = levelCfg.isTutorial ? '#166534' : INK;
      ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const coach = levelCfg.tutorialSteps?.packing ?? '点选包裹 → 点货架位置叠上去 · 轻点已放件可取下';
      ctx.fillText(coach, 187.5, 74, 334);
      this.tutorialSkipHit = null;
    }

    // Tower summary strip
    const com = this.packing.getCenterOfMass();
    const comNorm = this.packing.towerWidth > 0 ? com / (this.packing.towerWidth / 2) : 0;
    const balColor = Math.abs(comNorm) > 0.62 ? '#DC2626' : Math.abs(comNorm) > 0.34 ? '#D97706' : '#15803D';
    spriteManager.drawCelPanel(ctx, 14, 92, 347, 38, 12, '#FFFDF5', '#EADBC0', 2.2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`塔高 ${towerH}/${limit}`, 24, 104);
    ctx.fillStyle = balColor;
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    const balTxt = Math.abs(comNorm) < 0.12 ? '重心居中' : comNorm < 0 ? '重心偏左' : '重心偏右';
    ctx.fillText(balTxt, 92, 104);
    ctx.fillStyle = '#15803D';
    ctx.textAlign = 'right';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`预估 ¥${stats.totalEstimate}`, 351, 104);

    // Balance meter
    const barX = 24;
    const barY = 116;
    const barW = 158;
    ctx.fillStyle = 'rgba(74, 44, 24, 0.14)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 5, 2.5);
    ctx.fill();
    ctx.fillStyle = balColor;
    ctx.beginPath();
    ctx.roundRect(barX + barW / 2 - 1, barY, 2, 5, 1);
    ctx.fill();
    const markerX = barX + barW / 2 + Math.max(-1, Math.min(1, comNorm)) * (barW / 2 - 5);
    ctx.fillStyle = balColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(markerX, barY + 2.5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // ---------- TOWER STAGE ----------
    const { centerX, baseY, unit, platformW, maxH, towerTopY } = this.getTowerLayout();
    const towerSkin = this.getTowerSkin();

    // Vertical guides + height limit
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.18)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(centerX - platformW / 2, baseY);
    ctx.lineTo(centerX - platformW / 2, towerTopY);
    ctx.moveTo(centerX + platformW / 2, baseY);
    ctx.lineTo(centerX + platformW / 2, towerTopY);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerX - platformW / 2 - 10, towerTopY);
    ctx.lineTo(centerX + platformW / 2 + 10, towerTopY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#B91C1C';
    ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('高度上限', centerX + platformW / 2 + 8, towerTopY + 2);

    // Platform / scooter rear
    ctx.fillStyle = 'rgba(74, 44, 24, 0.24)';
    ctx.beginPath();
    ctx.ellipse(centerX, baseY + 10, platformW / 2 + 24, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = towerSkin.platformColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(centerX - platformW / 2 - 10, baseY - 8, platformW + 20, 12, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = towerSkin.topColor;
    ctx.fillRect(centerX - platformW / 2 - 6, baseY - 5, platformW + 12, 3);
    // wheels
    ctx.fillStyle = '#2B2B2B';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    [centerX - platformW / 2 + 4, centerX + platformW / 2 - 4].forEach((wx) => {
      ctx.beginPath();
      ctx.arc(wx, baseY + 4, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#6B7280';
      ctx.beginPath();
      ctx.arc(wx, baseY + 4, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2B2B2B';
    });

    // Cosmetic rack pennant
    const flagX = centerX + platformW / 2 + 14;
    const flagY = baseY - this.packing.getTowerHeight() * unit - 26;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(flagX, baseY - 2);
    ctx.lineTo(flagX, flagY);
    ctx.stroke();
    ctx.fillStyle = towerSkin.accentColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(flagX, flagY);
    ctx.lineTo(flagX + 22, flagY + 5);
    ctx.lineTo(flagX, flagY + 13);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Placed parcels, bottom -> top
    this.packing.placed.forEach((item, idx) => {
      if (this.isDraggingParcel && this.dragPlacedIdx === idx) return;
      const r = this.getTowerParcelRect(item);
      ResourceManager.drawParcelArt(
        ctx,
        r.x,
        r.y,
        r.w,
        r.h,
        item.parcel,
        this.packing.selectedPlacedIndex === idx,
        true,
        this.getPackingParcelMood(item.parcel)
      );
      // subtle remove affordance on the top parcel
      if (idx === this.packing.placed.length - 1) {
        ctx.fillStyle = 'rgba(74, 44, 24, 0.62)';
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(r.x + r.w - 9, r.y + 9, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(r.x + r.w - 12, r.y + 6);
        ctx.lineTo(r.x + r.w - 6, r.y + 12);
        ctx.moveTo(r.x + r.w - 6, r.y + 6);
        ctx.lineTo(r.x + r.w - 12, r.y + 12);
        ctx.stroke();
      }
    });

    if (towerH === 0) {
      ctx.fillStyle = '#78553A';
      ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('从下面选一件包裹，点货架位置叠上去', centerX, baseY - 34);
    }

    // Dragged parcel ghost / snap preview
    const activeTrayIdx =
      this.dragTrayIdx !== null ? this.dragTrayIdx : this.isDraggingParcel ? null : this.packing.selectedTrayIndex;
    if (activeTrayIdx !== null && this.packing.tray[activeTrayIdx]) {
      const parcel = this.packing.tray[activeTrayIdx];
      const x = this.getTowerSnapX(this.pointerCurrent.x || centerX, parcel);
      const fits = this.packing.canPlaceTower(parcel, x);
      const landingY = this.packing.getTowerLandingY(parcel, x);
      const pw = parcel.w * unit - 4;
      const ph = parcel.h * unit - 4;
      const px = centerX + x * unit - pw / 2;
      const py = baseY - landingY * unit - ph;
      ctx.save();
      ctx.globalAlpha = this.isDraggingParcel ? 0.55 : 0.22;
      ctx.fillStyle = fits ? 'rgba(74, 222, 128, 0.35)' : 'rgba(248, 113, 113, 0.42)';
      ctx.strokeStyle = fits ? '#16A34A' : '#DC2626';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, 8);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // ---------- TRAY ----------
    ResourceManager.drawCreamPanel(ctx, 14, 516, 347, 76, 14);
    if (this.packing.tray.length === 0) {
      ctx.fillStyle = stats.isFull ? '#15803D' : '#8C6239';
      ctx.font = 'bold 11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        stats.isFull ? '货塔已到上限！点击下方出发' : '剩下的件留在驿站，可以出发了',
        187.5,
        552
      );
    } else {
      const maxTray = Math.min(8, this.packing.tray.length);
      for (let i = 0; i < maxTray; i++) {
        const p = this.packing.tray[i];
        const r = this.getTowerTrayRect(i);
        if (this.isDraggingParcel && this.dragTrayIdx === i) {
          ctx.fillStyle = 'rgba(74, 44, 24, 0.16)';
          ctx.beginPath();
          ctx.roundRect(r.x, r.y, r.w, r.h, 6);
          ctx.fill();
          continue;
        }
        ResourceManager.drawParcelArt(
          ctx,
          r.x,
          r.y,
          r.w,
          r.h,
          p,
          this.packing.selectedTrayIndex === i,
          false,
          this.getPackingParcelMood(p)
        );
        if (p.urgency && p.urgency !== 'normal') {
          ctx.fillStyle = p.urgency === 'express' ? '#DC2626' : '#D97706';
          ctx.beginPath();
          ctx.roundRect(r.x + 1, r.y + 1, 14, 11, 3);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 7.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(p.urgency === 'express' ? '⚡' : '★', r.x + 8, r.y + 6.5);
        }
        ctx.fillStyle = INK;
        ctx.font = `bold ${maxTray > 6 ? 7.5 : 9}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(`${p.w}×${p.h}`, r.x + r.w / 2, r.y + r.h + 11);
      }
      ctx.fillStyle = '#8C6239';
      ctx.font = '8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('轻点货架放下 · 轻点已放件取下', 351, 586);
    }

    // Bottom actions
    ResourceManager.drawCandyButton(ctx, 24, 600, 98, 46, '↻ 旋转', 'cream', 14, false);
    ResourceManager.drawCandyButton(
      ctx,
      134,
      598,
      217,
      50,
      '出发派送！',
      this.packing.placed.length > 0 ? 'gold' : 'gray',
      18,
      false
    );

    this.renderTutorialOverlay(ctx);
  }

  // ==================== GUOCHAO 3-LANE TRACK SYSTEM ====================

  /**
   * Delegates 3-lane 2.5D track rendering to the RoadRenderer module using PlatformAdapter.getCanvas().
   */
  private renderTrackSystem(scrollY: number, phase: DistrictPhase, weather: WeatherType): void {
    const surface = platform.getCanvas();
    if (!surface) return;

    const { ctx, width, height } = surface;
    this.roadRenderer.render(ctx, width, height, scrollY, phase, weather, this.visualTime);
  }

  /** Lightweight district identity layer: dock water/cranes or mountain station/hills. */
  private renderDistrictAtmosphere(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number
  ): void {
    const district = this.getActiveDistrict();
    if (!district.specialMechanic) return;
    ctx.save();
    if (district.specialMechanic === 'crosswind') {
      const tint = ctx.createLinearGradient(0, 0, 0, h);
      tint.addColorStop(0, 'rgba(14, 116, 144, 0.18)');
      tint.addColorStop(0.55, 'rgba(14, 116, 144, 0.04)');
      tint.addColorStop(1, 'rgba(8, 47, 73, 0.18)');
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, w, h);

      // Water strips along the road edges
      for (const [wx, dir] of [
        [0, 1],
        [w - 34, -1],
      ] as const) {
        ctx.fillStyle = 'rgba(14, 116, 144, 0.2)';
        ctx.fillRect(wx, 300, 34, h - 300);
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.38)';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 7; i++) {
          const yy = 330 + i * 44 + Math.sin(this.visualTime * 1.8 + i) * 3;
          ctx.beginPath();
          ctx.moveTo(wx + 5, yy);
          ctx.quadraticCurveTo(wx + 17 * dir, yy - 3, wx + 29, yy);
          ctx.stroke();
        }
      }

      // Simple container cranes in the upper corners
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 3;
      for (const [cx, dir] of [
        [44, 1],
        [w - 44, -1],
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(cx, 168);
        ctx.lineTo(cx, 262);
        ctx.moveTo(cx - 20 * dir, 262);
        ctx.lineTo(cx + 20 * dir, 262);
        ctx.moveTo(cx, 178);
        ctx.lineTo(cx + 36 * dir, 178);
        ctx.lineTo(cx + 36 * dir, 196);
        ctx.stroke();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.fillRect(cx + 18 * dir, 196, 18 * dir, 10);
      }

      // Gulls
      ctx.strokeStyle = 'rgba(255, 253, 245, 0.75)';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 3; i++) {
        const gx = 80 + i * 86 + Math.sin(this.visualTime * 0.6 + i) * 8;
        const gy = 214 + i * 14 + Math.cos(this.visualTime * 0.8 + i) * 3;
        ctx.beginPath();
        ctx.arc(gx, gy, 5, Math.PI * 1.1, Math.PI * 1.9);
        ctx.arc(gx + 10, gy, 5, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      }

      // Wet plank walkway on the left edge
      ctx.fillStyle = 'rgba(120, 83, 58, 0.45)';
      ctx.fillRect(8, 330, 58, 126);
      ctx.strokeStyle = 'rgba(58, 33, 17, 0.42)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(10, 342 + i * 24);
        ctx.lineTo(64, 342 + i * 24);
        ctx.stroke();
      }

      // Fish cart + dock worker
      ctx.fillStyle = 'rgba(15, 118, 110, 0.8)';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(12, 478, 72, 32, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.arc(40, 470, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFDF5';
      ctx.font = 'bold 8px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('鲜鱼', 48, 498);
      ctx.fillStyle = '#E0F2FE';
      ctx.fillRect(72, 506, 12, 12);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
      ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('江边码头', 10, 292);
    } else {
      const tint = ctx.createLinearGradient(0, 0, 0, h);
      tint.addColorStop(0, 'rgba(120, 63, 4, 0.2)');
      tint.addColorStop(0.55, 'rgba(120, 63, 4, 0.04)');
      tint.addColorStop(1, 'rgba(41, 37, 36, 0.18)');
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, w, h);

      // Distant mountain ridges
      ctx.fillStyle = 'rgba(30, 41, 59, 0.32)';
      ctx.beginPath();
      ctx.moveTo(0, 250);
      ctx.lineTo(48, 196);
      ctx.lineTo(98, 232);
      ctx.lineTo(148, 178);
      ctx.lineTo(206, 232);
      ctx.lineTo(262, 186);
      ctx.lineTo(322, 230);
      ctx.lineTo(375, 198);
      ctx.lineTo(375, 300);
      ctx.lineTo(0, 300);
      ctx.closePath();
      ctx.fill();

      // Station roof and platform sign on the right edge
      ctx.fillStyle = 'rgba(15, 23, 42, 0.58)';
      ctx.fillRect(w - 46, 262, 46, 8);
      ctx.fillRect(w - 42, 270, 5, 52);
      ctx.fillRect(w - 14, 270, 5, 52);
      ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
      ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('山城站', w - 10, 258);

      // Distant train + platform crowd
      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
      ctx.beginPath();
      ctx.roundRect(78, 176, 218, 30, 8);
      ctx.fill();
      ctx.fillStyle = 'rgba(253, 230, 138, 0.65)';
      for (let i = 0; i < 6; i++) ctx.fillRect(88 + i * 34, 185, 20, 10);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
      ctx.fillRect(70, 200, 234, 4);

      for (let i = 0; i < 3; i++) {
        const px = w - 88 + i * 20;
        const py = 304 + (i % 2) * 7;
        ctx.fillStyle = i === 1 ? '#FDE68A' : '#E0F2FE';
        ctx.beginPath();
        ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
        ctx.fillRect(px - 4, py + 5, 8, 15);
      }

      // Luggage cart
      ctx.fillStyle = 'rgba(120, 83, 58, 0.85)';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(18, 490, 58, 30, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#B45309';
      ctx.fillRect(24, 474, 16, 18);
      ctx.fillRect(44, 478, 18, 14);
      ctx.strokeRect(24, 474, 16, 18);
      ctx.strokeRect(44, 478, 18, 14);

      // Slope chevrons on both road edges
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.55)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const yy = 338 + i * 54 + Math.sin(this.visualTime * 1.2 + i) * 2;
        for (const xx of [42, w - 42]) {
          ctx.beginPath();
          ctx.moveTo(xx - 7, yy + 7);
          ctx.lineTo(xx, yy);
          ctx.lineTo(xx + 7, yy + 7);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private renderDriving(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    const veh = this.getCurrentVehicle();
    const packedParcels = this.packing.placed.map((p) => p.parcel);

    const camX = this.driving.getCameraOffsetX();
    const reducedMotion = platform.getReducedMotion();
    if (reducedMotion) {
      this.driving.shakeMag = 0;
      this.driving.hitFlashTimer = 0;
    }
    ctx.save();
    ctx.translate(camX, 0);
    if (!reducedMotion && this.driving.shakeMag > 0.2) {
      ctx.translate(
        (Math.random() - 0.5) * this.driving.shakeMag,
        (Math.random() - 0.5) * this.driving.shakeMag
      );
    }
    this.renderTrackSystem(this.driving.trackScrollY, this.phase, this.weather);
    const surface = platform.getCanvas();
    const logicalW = surface ? surface.width : 375;
    const logicalH = surface ? surface.height : 667;
    const roadBounds = this.roadRenderer.getPerspectiveBounds(logicalW);
    if (!reducedMotion) {
      this.weatherLayer.renderRoadSurfaceEffects(
        ctx,
        logicalW,
        logicalH,
        roadBounds,
        this.driving.trackScrollY,
        this.phase,
        this.weather
      );
    }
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
        renderBehindPlayer: (layerCtx, splitY) => {
          this.obstacleManager.renderLayer(layerCtx, -Infinity, splitY);
          this.suddenEventManager.renderLayer(layerCtx, -Infinity, splitY);
        },
        renderInFrontOfPlayer: (layerCtx, splitY) => {
          this.obstacleManager.renderLayer(layerCtx, splitY, Infinity);
          this.suddenEventManager.renderLayer(layerCtx, splitY, Infinity);
        },
      },
      true
    );
    ctx.restore();

    // Screen-space atmospheric weather layer (rain streaks, wind lines, night-market embers)
    if (!reducedMotion) {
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
      this.renderDistrictAtmosphere(ctx, logicalW, logicalH);

      // Lightweight Particle System (braking dust clouds, collision sparks, delivery success confetti)
      this.particleSystem.render(ctx);
    }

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
      animTime: this.visualTime,
      phase: this.phase,
      weather: this.weather,
      roadTraction: this.roadTraction,
    });

    if (this.districtTutorialTimer > 0 && this.departCountdown <= 0) {
      this.renderTutorialHint(ctx, { text: this.districtTutorialText, y: 402 });
    }

    // Starting grid checkered line while waiting on the departure countdown
    if (this.departCountdown > 0) {
      ctx.save();
      const startY = 514;
      const sqW = 18;
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 253, 245, 0.88)' : 'rgba(74, 44, 24, 0.85)';
        ctx.fillRect(79 + i * sqW, startY, sqW, 7);
        ctx.fillStyle = i % 2 === 0 ? 'rgba(74, 44, 24, 0.85)' : 'rgba(255, 253, 245, 0.88)';
        ctx.fillRect(79 + i * sqW, startY + 7, sqW, 7);
      }
      ctx.restore();
    }

    // Dynamic weather shift alert pill & sudden road emergency alert banner
    if (this.departCountdown <= 0) {
      if (this.suddenEventManager.event.active) {
        this.suddenEventManager.renderAlertBanner(ctx);
      } else if (this.weatherAlert) {
        const a = Math.min(1, this.weatherAlert.timer * 2.5);
        ctx.save();
        ctx.globalAlpha = a;
        spriteManager.drawCelPanel(ctx, 42, 118, 291, 22, 11, '#FFFDF5', '#FDE68A', 2);
        ctx.fillStyle = this.weatherAlert.color;
        ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.weatherAlert.text, 187.5, 129);
        ctx.restore();
      }
    }

    // First-second safe start pill (zero obstacles) + Level Tutorial / Level 3 roadside pickup prompt
    const levelCfg = this.getActiveLevelConfig();
    const safeRem = this.obstacleManager.getSafeRemaining();
    if (this.departCountdown <= 0 && safeRem > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, safeRem * 2.2);
      spriteManager.drawCelPanel(ctx, 88, 204, 199, 22, 11, '#ECFDF5', '#86EFAC', 1.8);
      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`🛡 起步安全区 · 无路障 ${safeRem.toFixed(1)}s`, 187.5, 215);
      ctx.restore();
    } else if (
      this.departCountdown <= 0 &&
      levelCfg.isTutorial &&
      !this.driving.gateBanner &&
      !this.doorstep &&
      levelCfg.tutorialSteps
    ) {
      const driveTip = this.getTutorialHint();
      if (driveTip) {
        this.renderTutorialHint(ctx, driveTip);
      } else {
      ctx.save();
      const tutText =
        levelCfg.level === 3 && this.runRoadPickups > 0
          ? `✅ 已成功揽收临时单！共送达 ${this.runDeliveries}/${levelCfg.goalDeliveries} 单通关`
          : levelCfg.tutorialSteps.driving;
      spriteManager.drawCelPanel(ctx, 24, 146, 327, 26, 12, '#ECFDF5', '#4ADE80', 2.0);
      ctx.fillStyle = '#166534';
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tutText, 187.5, 159, 310);
      ctx.restore();
      this.tutorialSkipHit = null;
      }
    }

    // --- Route-choice banner: two doors, one choice ---
    const gate = this.driving.gateBanner;
    if (gate && this.departCountdown <= 0) {
      const alpha = Math.max(0, Math.min(1, gate.timer * 3));
      ctx.save();
      ctx.globalAlpha = alpha;
      ResourceManager.drawCreamPanel(ctx, 24, 146, 327, 52, 14);

      if (gate.left) {
        const leftSecs = this.orderPatienceSec(gate.left.orderId);
        const leftUrgency = gate.left.urgency ?? 'normal';
        const leftPrefix = leftUrgency === 'express' ? '⚡加急 ' : leftUrgency === 'priority' ? '★优先 ' : '';
        ctx.textAlign = 'left';
        ctx.fillStyle = leftUrgency === 'express' ? '#DC2626' : INK;
        ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`← ${leftPrefix}${gate.left.customerName || gate.left.label}`, 38, 166, 144);
        ctx.fillStyle = leftSecs <= 6 || leftUrgency === 'express' ? '#DC2626' : '#8C6239';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        const fineTxt = gate.left.timeoutPenalty ? ` 罚-¥${gate.left.timeoutPenalty}` : '';
        ctx.fillText(`${gate.left.parcelName} ¥${gate.left.reward} · ${leftSecs}s${fineTxt}`, 38, 182, 144);
      }
      if (gate.right) {
        const rightSecs = this.orderPatienceSec(gate.right.orderId);
        const rightUrgency = gate.right.urgency ?? 'normal';
        const rightPrefix = rightUrgency === 'express' ? '⚡加急 ' : rightUrgency === 'priority' ? '★优先 ' : '';
        ctx.textAlign = 'right';
        ctx.fillStyle = rightUrgency === 'express' ? '#DC2626' : INK;
        ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`${rightPrefix}${gate.right.customerName || gate.right.label} →`, 337, 166, 144);
        ctx.fillStyle = rightSecs <= 6 || rightUrgency === 'express' ? '#DC2626' : '#8C6239';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        const fineTxt = gate.right.timeoutPenalty ? ` 罚-¥${gate.right.timeoutPenalty}` : '';
        ctx.fillText(`${gate.right.parcelName} ¥${gate.right.reward} · ${rightSecs}s${fineTxt}`, 337, 182, 144);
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

    // 5-second departure countdown + route guidance map overlay
    if (this.departCountdown > 0) {
      this.renderDepartureCountdownOverlay(ctx);
    }

    // --- 2.8-second doorstep theater: close-up doorplate + arrival + unboxing reveal ---
    if (this.doorstep) {
      const d = this.doorstep;
      const elapsed = d.maxTimer - d.timer;
      const appear = Math.min(1, elapsed * 4.5);
      const fade = Math.min(1, d.timer * 2.4);
      const alpha = Math.max(0, Math.min(appear, fade));
      const yLift = (1 - appear) * 10;
      const isUnboxBeat = elapsed >= 1.05;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(0, yLift);

      ResourceManager.drawCreamPanel(ctx, 20, 144, 335, 72, 14);

      // Doorplate / Landmark header badge
      ctx.fillStyle = d.unboxOutcome === 'oops' ? '#FEE2E2' : d.unboxOutcome === 'cat_hijack' ? '#FFEDD5' : '#FEF3C7';
      ctx.strokeStyle = d.unboxOutcome === 'oops' ? '#DC2626' : '#D97706';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(88, 150, 142, 17, 8.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = d.unboxOutcome === 'oops' ? '#B91C1C' : '#92400E';
      ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`🚪 ${d.landmarkLabel} · ${d.storyTitle}`, 159, 158.8, 134);

      // Customer portrait at doorstep: waves on arrival, signature pose on unbox beat
      ResourceManager.drawNeighborCharacter(
        ctx,
        54,
        214,
        d.customerId,
        1.04,
        true,
        this.visualTime,
        isUnboxBeat ? 'signature' : 'wave'
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(
        isUnboxBeat ? `${d.name} · 开箱现场` : `${d.name} 签收了${d.parcelName}`,
        88,
        179,
        186
      );

      if (isUnboxBeat) {
        const outcomeTag =
          d.unboxOutcome === 'cat_hijack'
            ? '🐱 劫箱!'
            : d.unboxOutcome === 'oops'
            ? '💥 破损!'
            : '✨ 惊喜!';
        ctx.fillStyle = d.unboxOutcome === 'oops' ? '#DC2626' : '#B45309';
        ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`${outcomeTag} ${d.unboxLine}`, 88, 199, 252);
      } else {
        ctx.fillStyle = '#6B4226';
        ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`“${d.line}”`, 88, 199, 252);
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`+¥${d.payout}`, 342, 162);
      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(d.door || '已签收', 342, 179);
      ctx.restore();
    }

    // Big high-visibility "扑救!" catch rescue CTA when a top parcel is slipping
    if (this.towerDrop) {
      const catchRem = this.towerDrop.timer - (TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow);
      if (catchRem > 0) {
        const ratio = Math.max(0, Math.min(1, catchRem / TOWER_PHYSICS.catchWindow));
        const flash = platform.getReducedMotion() ? 1 : 0.85 + Math.sin(this.visualTime * 22) * 0.15;
        ctx.save();
        ctx.globalAlpha = flash;
        spriteManager.drawCelPanel(ctx, 64, 244, 247, 50, 14, '#FEF08A', '#F59E0B', 2.8);
        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`🖐 点屏幕扑救！(${this.towerDrop.parcel.name})`, 187.5, 263, 232);
        // Rescue countdown bar
        ctx.fillStyle = 'rgba(74, 44, 24, 0.25)';
        ctx.fillRect(84, 279, 207, 6);
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(84, 279, 207 * ratio, 6);
        ctx.restore();
      }
    }

    ctx.save();
    ctx.textBaseline = 'middle';

    const driveMech = this.getActiveLevelConfig().mechanics;
    const festivalRun = this.isFestivalChallenge ? getFestivalById(this.activeFestival) : null;
    if (festivalRun && this.departCountdown <= 0) {
      spriteManager.drawCelPanel(ctx, 82, 96, 211, 20, 10, festivalRun.bg, festivalRun.border, 1.8);
      ctx.fillStyle = festivalRun.border;
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`🎉 ${festivalRun.name} · 目标 5 单`, 187.5, 106, 200);
    } else if (this.challengeMode) {
      spriteManager.drawCelPanel(ctx, 82, 96, 211, 20, 10, '#FCE7F3', '#DB2777', 1.8);
      ctx.fillStyle = '#9D174D';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        this.challengeMode === 'daily'
          ? '🎯 每日挑战 · 目标 5 单'
          : '🏁 无尽冲分 · 时间随送达增加',
        187.5,
        106,
        200
      );
    } else {
      const special = this.getActiveDistrict();
      if (special.specialMechanic && this.departCountdown <= 0) {
        spriteManager.drawCelPanel(ctx, 82, 96, 211, 20, 10, '#ECFEFF', special.accentColor, 1.8);
        ctx.fillStyle = special.accentColor;
        ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          special.specialMechanic === 'crosswind'
            ? '🌊 码头横风 · 路面湿滑'
            : '⛰ 山城坡道 · 重心漂移',
          187.5,
          106,
          200
        );
      }
    }

    // Queued orders: patience is frozen until their gate appears.
    const queued = this.activeDeliveryOrders.filter((o) => !o.delivered && !o.patienceStarted);
    if (queued.length > 0 && this.departCountdown <= 0) {
      const next = queued[0];
      const qy = this.driving.gateBanner ? 202 : 178;
      ctx.fillStyle = 'rgba(74, 44, 24, 0.28)';
      ctx.beginPath();
      ctx.roundRect(58, qy + 2, 259, 22, 11);
      ctx.fill();
      spriteManager.drawCelPanel(ctx, 58, qy, 259, 22, 11, '#FFFDF5', '#EADBC0', 1.8);
      ctx.fillStyle = '#78553A';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`排队中 ${queued.length} 单 · 下一单：${next.customerName}（耐心未开始）`, 187.5, qy + 11, 246);
    }

    if (this.assistBonusActive && this.departCountdown <= 0) {
      spriteManager.drawCelPanel(ctx, 108, 232, 159, 20, 10, '#ECFDF5', '#4ADE80', 1.8);
      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💪 熟练加成 · 本局 +5s', 187.5, 242);
    }

    // Optional spare strap pill button above brake circle
    if (driveMech.strap && !this.strapBound && this.strapsRemaining > 0 && this.departCountdown <= 0) {
      ResourceManager.drawCandyButton(
        ctx,
        14,
        502,
        90,
        30,
        `🪢 绑带(${this.strapsRemaining})`,
        'green',
        11,
        false
      );
    }

    if (this.repairOfferTimer > 0 && REWARDED_AD_UNIT_ID && !this.repairAdUsed) {
      ResourceManager.drawCandyButton(ctx, 190, 484, 150, 28, '🎬 修车保货', 'green', 10.5, false);
    }

    // Auto-cruise + one context-sensitive action (L4+).
    const showContext = !levelCfg.isTutorial;
    if (showContext) {
      const cx = 318;
      const cy = 555;
      const r = 40;
      const action = this.getContextAction();
      const actionColor =
        this.crashTimer > 0 ? '#F87171' : action === 'horn' ? '#FACC15' : action === 'brake' ? '#F87171' : '#4ADE80';
      ctx.fillStyle = 'rgba(74, 44, 24, 0.3)';
      ctx.beginPath();
      ctx.arc(cx, cy + 4, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = actionColor;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(74, 44, 24, 0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (this.contextCooldown > 0) {
        const ready = 1 - Math.min(1, this.contextCooldown / 1.1);
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, r - 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ready);
        ctx.stroke();
      }

      ctx.fillStyle = INK;
      ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.getContextActionLabel(), cx, cy - 2);
      ctx.font = 'bold 7.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('情境键', cx, cy + 19);
    }

    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const cruiseText = showContext
      ? '自动巡航 · 左右滑切道 · 点右侧情境键'
      : '自动巡航 · 左右滑切道';
    ctx.strokeText(cruiseText, 187.5, 613);
    ctx.fillStyle = '#FFFDF5';
    ctx.fillText(cruiseText, 187.5, 613);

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
   * Renders the 5-second pre-departure countdown + 3-lane route guidance map
   * showing approximate customer positions (前段/中段/后段 + 靠左/靠右道).
   */
  private renderDepartureCountdownOverlay(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.fillStyle = 'rgba(42, 26, 16, 0.36)';
    ctx.fillRect(0, 114, 375, 412);

    const secNum = Math.max(1, Math.ceil(this.departCountdown));
    const frac = this.departCountdown - Math.floor(this.departCountdown);
    const pulse = 1 + Math.max(0, frac - 0.65) * 0.24;

    // Top-center animated countdown badge
    const dialX = 187.5;
    const dialY = 148;
    ctx.save();
    ctx.translate(dialX, dialY);
    ctx.scale(pulse, pulse);

    ctx.fillStyle = 'rgba(74, 44, 24, 0.32)';
    ctx.beginPath();
    ctx.arc(0, 4, 28, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Sweeping gold countdown ring
    const ringRatio = Math.max(0, Math.min(1, this.departCountdown / 5.0));
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ringRatio);
    ctx.stroke();

    ctx.fillStyle = secNum <= 2 ? '#DC2626' : INK;
    ctx.font = '900 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${secNum}`, 0, 1);
    ctx.restore();

    // Route Dispatch Board Panel
    const px = 22;
    const py = 184;
    const pw = 331;
    const ph = 264;
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    ResourceManager.drawCreamPanel(ctx, px, py, pw, ph, 16);

    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `🗺 ${levelCfg.name} · 目标送达 ≥ ${levelCfg.goalDeliveries} 单`,
      187.5,
      py + 17,
      pw - 24
    );

    // Subtle 3-lane vertical street schematic behind the order pins
    const mapX = px + 14;
    const mapY = py + 32;
    const mapW = pw - 28;
    const mapH = 188;
    ctx.fillStyle = '#F5EBDC';
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(mapX, mapY, mapW, mapH, 10);
    ctx.fill();
    ctx.stroke();

    // Center dashed lane divider (Left street vs Right street)
    ctx.strokeStyle = 'rgba(140, 98, 57, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(mapX + mapW * 0.5, mapY + 20);
    ctx.lineTo(mapX + mapW * 0.5, mapY + mapH - 6);
    ctx.stroke();
    ctx.setLineDash([]);

    // Lane header labels
    ctx.fillStyle = '#8C6239';
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('← 左侧车道门面', mapX + 10, mapY + 12);
    ctx.textAlign = 'right';
    ctx.fillText('右侧车道门面 →', mapX + mapW - 10, mapY + 12);

    // Plot each packed order onto its approximate wave (前段 / 中段 / 后段) and side (左 / 右)
    const waveLabels = ['前段 · 约120m', '中段 · 约260m', '后段 · 约400m', '末段 · 约520m'];
    const waveCount = Math.max(1, Math.min(4, Math.ceil(this.activeDeliveryOrders.length / 2)));
    const rowH = (mapH - 26) / waveCount;

    for (let w = 0; w < waveCount; w++) {
      const rowY = mapY + 24 + w * rowH;
      if (w > 0) {
        ctx.strokeStyle = 'rgba(140, 98, 57, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mapX + 8, rowY);
        ctx.lineTo(mapX + mapW - 8, rowY);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(140, 98, 57, 0.72)';
      ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(waveLabels[w] || `第${w + 1}段`, mapX + mapW * 0.5, rowY + 9);
    }

    for (let i = 0; i < this.activeDeliveryOrders.length; i++) {
      const order = this.activeDeliveryOrders[i];
      const wIdx = order.waveIndex ?? Math.floor(i / 2);
      const isLeft = (order.plannedLane ?? (i % 2 === 0 ? 0 : 2)) === 0;
      const cardW = (mapW - 26) * 0.5;
      const cardH = Math.min(38, Math.max(24, rowH - 16));
      const cx = isLeft ? mapX + 8 : mapX + mapW - cardW - 8;
      const cy = mapY + 24 + wIdx * rowH + 14;
      const colInfo = ROUTE_COLOR_NAMES[order.routeColor];
      const urg = order.urgency ?? 'normal';

      ctx.fillStyle = urg === 'express' ? '#FEF2F2' : urg === 'priority' ? '#FFFBEB' : '#FFFDF5';
      ctx.strokeStyle = urg === 'express' ? '#DC2626' : urg === 'priority' ? '#D97706' : isLeft ? '#0284C7' : '#D97706';
      ctx.lineWidth = urg !== 'normal' ? 2.1 : 1.6;
      ctx.beginPath();
      ctx.roundRect(cx, cy, cardW, cardH, 8);
      ctx.fill();
      ctx.stroke();

      // Route color dot
      ctx.fillStyle = urg === 'express' ? '#DC2626' : colInfo.primary;
      ctx.beginPath();
      ctx.arc(cx + 9, cy + cardH * 0.5, 4, 0, Math.PI * 2);
      ctx.fill();

      const urgPrefix = urg === 'express' ? '⚡' : urg === 'priority' ? '★' : '';
      ctx.textAlign = 'left';
      ctx.fillStyle = urg === 'express' ? '#B91C1C' : INK;
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(
        `${isLeft ? '←' : ''} ${urgPrefix}${order.destLabel}${!isLeft ? ' →' : ''}`,
        cx + 16,
        cy + cardH * 0.34,
        cardW - 20
      );

      ctx.fillStyle = urg !== 'normal' ? '#B45309' : '#6B4226';
      ctx.font = '8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(
        `${order.parcelName} · 限${Math.ceil(order.patience)}s`,
        cx + 16,
        cy + cardH * 0.72,
        cardW - 20
      );
    }

    // Bottom safety + district rule + weather note inside panel
    const weatherMod = WEATHER_MODIFIERS[this.weather];
    ctx.fillStyle = '#15803D';
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      levelCfg.level === 3
        ? '📦 本关注意黄色【顺路揽件】!'
        : `🛡 ${district.name} (${district.badgeText})`,
      px + 14,
      py + ph - 16,
      192
    );

    ctx.fillStyle = '#92400E';
    ctx.textAlign = 'right';
    ctx.fillText(`首发: ${weatherMod.label}`, px + pw - 14, py + ph - 16);

    // Optional early departure button ("立即出发 →")
    const canSkip = this.departCountdown <= 4.65;
    ResourceManager.drawCandyButton(
      ctx,
      103.5,
      458,
      168,
      42,
      '立即出发 →',
      canSkip ? 'green' : 'gray',
      15,
      false
    );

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
    const time = this.visualTime;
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
    if (this.crashTimer > 0) {
      const fallT = 1 - Math.min(1, this.crashTimer / 0.8);
      const fall = Math.sin(fallT * Math.PI * 0.9);
      ctx.translate(0, fall * 12);
      ctx.rotate(-fall * 0.72);
      ctx.scale(1 + fall * 0.05, 1 - fall * 0.06);
    }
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
    const sway = this.towerSway || swayOffset;
    const pitch = this.towerPitch;
    const towerSkin = this.getTowerSkin();

    const palettes: Record<ParcelType, { top: string; front: string }> = {
      normal: { top: '#F3D3A4', front: '#C99A62' },
      fresh: { top: '#BFE4FA', front: '#5DAEE8' },
      fragile: { top: '#F9B6C4', front: '#E86A7A' },
      long: { top: '#E0B27C', front: '#A9743F' },
      fan: { top: '#D7DEE8', front: '#8FA1B5' },
    };

    ctx.save();
    ctx.translate(sway * 0.45, -15 + pitch * 4.5);
    ctx.rotate((sway * 0.65 * Math.PI) / 180);
    const cargoFlex = Math.min(0.075, Math.abs(sway) * 0.0045);
    ctx.scale(1 + cargoFlex + Math.max(0, pitch) * 0.06, 1 - cargoFlex * 0.5 - Math.max(0, pitch) * 0.05);

    // Rear rack base plate (box upgrades b2 / b3)
    if (this.currentBoxId === 'b2' || this.currentBoxId === 'b3') {
      ctx.fillStyle = towerSkin.platformColor;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.fillRect(-24, 8, 48, 5);
      ctx.strokeRect(-24, 8, 48, 5);
      if (this.currentBoxId === 'b3') {
        ctx.fillStyle = towerSkin.accentColor;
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
      const pitchWhip = pitch * i * 1.4;
      const jitterX = Math.sin(i * 2.3) * 3;
      const shake = risk > 0.5 ? Math.sin(this.animTime * 42 + i * 1.7) * (0.6 + risk * 2.4) : 0;
      const baseOffset = (parcel.towerX ?? 0) * 7;
      const bx = -bw / 2 + jitterX + tierWhip + shake + baseOffset;
      const by = -yCursor - bh + pitchWhip;
      topCX = bx + bw / 2;

      const matchingOrder = this.activeDeliveryOrders.find(
        (o) => o.parcelId === parcel.id && !o.delivered
      );
      let itemMood: ParcelFaceMood = 'happy';
      if (drop || risk > 0.72 || (parcel.type === 'fragile' && !this.fragileIntact)) {
        itemMood = 'cry';
      } else if (risk > 0.45) {
        itemMood = 'scared';
      } else if (parcel.type === 'long' && parcel.rotated && parcel.w > parcel.h) {
        itemMood = 'dizzy';
      } else if (matchingOrder && matchingOrder.patience <= 8) {
        itemMood = 'sweat';
      } else if (parcel.type === 'fresh' && this.freshTimer > 0) {
        itemMood = 'cold';
      } else if (risk > 0.25 || Math.abs(pitch) > 0.55) {
        itemMood = 'worried';
      }

      ctx.save();
      ctx.translate(topCX, by + bh / 2);
      ctx.rotate(
        (i % 2 === 0 ? 1 : -1) * 0.05 + (sway * (0.28 + i * 0.14) * Math.PI) / 180
      );
      spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 3.5, pal.top, pal.front, 2.1);

      // Glossy top edge
      ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.fillRect(-bw / 2 + 2, -bh / 2 + 1.4, bw - 4, 2.6);

      // Live parcel personality face
      ResourceManager.drawParcelFace(
        ctx,
        0,
        -0.5,
        Math.min(bw * 0.72, bh * 1.05),
        itemMood,
        outline
      );
      ctx.restore();

      yCursor += bh + 1.5;
    }

    // Cosmetic rack pennant
    const flagX = topCX + 18;
    const flagTop = -yCursor - 20;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(flagX, -yCursor + 1);
    ctx.lineTo(flagX, flagTop);
    ctx.stroke();
    ctx.fillStyle = towerSkin.accentColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(flagX, flagTop);
    ctx.lineTo(flagX + 13, flagTop + 3.5);
    ctx.lineTo(flagX, flagTop + 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Bungee strap: visible cord + "已绑" tag when bound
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

    // Live comic quip speech bubble from top parcel when braking, leaning, or sprinting tall load
    const topParcel = stack[stack.length - 1];
    let liveQuip = '';
    if (!drop) {
      if (risk > 0.58) {
        liveQuip = PARCEL_QUIPS[topParcel.type].stress;
      } else if (pitch > 0.65) {
        liveQuip = '急刹别甩我!';
      } else if (this.driving.isAccelerating && stack.length >= 4 && Math.floor(this.visualTime * 2) % 3 === 0) {
        liveQuip = PARCEL_QUIPS[topParcel.type].normal;
      }
    }
    if (liveQuip) {
      const qw = Math.max(46, liveQuip.length * 8.5 + 10);
      const qx = topCX + (sway >= 0 ? -qw - 14 : 16);
      const qy = gaugeY - 10;
      spriteManager.drawCelPanel(ctx, qx, qy, qw, 14, 6, '#FFFDF5', '#F59E0B', 1.4);
      ctx.fillStyle = risk > 0.58 ? '#DC2626' : INK;
      ctx.font = 'bold 7.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(liveQuip, qx + qw * 0.5, qy + 7.2, qw - 6);
    }

    // Danger "!" bubble when the tower is about to lose a parcel
    if (risk > 0.72 && !drop) {
      const pulse = 0.75 + Math.sin(this.visualTime * 12) * 0.25;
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

    // Slipping parcel: teeter inside the generous catch window, then tumble away
    if (drop) {
      const t = 1 - drop.timer / TOWER_PHYSICS.slipDuration;
      const catchable = drop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      const pal = palettes[drop.parcel.type];
      const bw = 30 + (drop.parcel.w - 1) * 7;
      const bh = 12 + (drop.parcel.h - 1) * 7;
      const teeter = Math.min(0.5, t) * drop.side * 0.9;
      const fallT = Math.max(0, t - 0.58);
      const dx = drop.side * (catchable ? Math.sin(t * 28) * 3.5 : fallT * 52);
      const dy = catchable ? 0 : fallT * fallT * 210;

      ctx.save();
      ctx.translate(topCX + dx, -yCursor - bh / 2 + dy);
      ctx.rotate(teeter + (catchable ? 0 : fallT * 2.4));
      spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 3.5, pal.top, pal.front, 2.1);
      ResourceManager.drawParcelFace(ctx, 0, 0, Math.min(bw * 0.7, bh), 'cry', outline);
      ctx.restore();

      if (catchable) {
        const dropLine = PARCEL_QUIPS[drop.parcel.type].drop;
        const pulse = 0.78 + Math.sin(this.visualTime * 18) * 0.22;
        ctx.globalAlpha = pulse;
        ctx.fillStyle = '#FACC15';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(topCX - 34, -yCursor - bh - 20, 68, 15, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 8px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(dropLine, topCX, -yCursor - bh - 12.2, 62);
        ctx.globalAlpha = 1;
      }
    }

    // Accessory a3: flashing amber strobe on the tower top
    if (this.currentAccessoryId === 'a3') {
      const poleTopY = -yCursor - 16;
      ctx.fillStyle = '#475569';
      ctx.fillRect(-2 + topCX * 0.7, poleTopY + 8, 4, 12);
      const strobeAlpha = platform.getReducedMotion() ? 0.5 : 0.5 + Math.sin(this.visualTime * 14) * 0.45;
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
    ctx.save();
    ctx.fillStyle = 'rgba(24, 15, 9, 0.72)';
    ctx.fillRect(0, 0, 375, 667);

    // Outer warm dark-espresso modal matching reference layout
    const px = 24;
    const py = 114;
    const pw = 327;
    const ph = 344;

    ctx.fillStyle = 'rgba(15, 9, 5, 0.55)';
    ctx.beginPath();
    ctx.roundRect(px + 2, py + 5, pw, ph, 22);
    ctx.fill();

    ctx.fillStyle = '#3B2416';
    ctx.strokeStyle = '#FFF7E0';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, 22);
    ctx.fill();
    ctx.stroke();

    // Top overlapping badge: "配送暂停"
    ctx.fillStyle = '#6B3A18';
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(112.5, py - 18, 150, 36, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FACC15';
    ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('配送暂停', 187.5, py);

    // Primary CTA: "▶ 继续派送"
    const bx = 44;
    const bw = 287;
    const by = 148;
    const bh = 52;
    ctx.fillStyle = '#FFF3DC';
    ctx.beginPath();
    ctx.roundRect(bx, by + 3, bw, bh, 26);
    ctx.fill();

    const ctaGrad = ctx.createLinearGradient(0, by, 0, by + bh);
    ctaGrad.addColorStop(0, '#FB923C');
    ctaGrad.addColorStop(1, '#EA580C');
    ctx.fillStyle = ctaGrad;
    ctx.strokeStyle = '#FFF7E0';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 26);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.strokeText('▶  继续派送', 187.5, by + bh * 0.52);
    ctx.fillText('▶  继续派送', 187.5, by + bh * 0.52);

    // Explicit switch semantics avoid the ambiguity of a "mute" label plus 开/关.
    // 声音: 开 = audible, 关 = muted. 减弱动效: 开 = reduced motion active.
    const toggles: Array<{
      x: number;
      y: number;
      icon: string;
      label: string;
      enabled: boolean;
    }> = [
      { x: 44, y: 214, icon: '🔊', label: '声音', enabled: !platform.getMuted() },
      { x: 193, y: 214, icon: '≈', label: '减弱动效', enabled: platform.getReducedMotion() },
    ];

    for (const item of toggles) {
      const tw = 138;
      const th = 68;
      ctx.fillStyle = '#4A2E1B';
      ctx.strokeStyle = item.enabled ? '#F59E0B' : '#78553A';
      ctx.lineWidth = item.enabled ? 2 : 1.5;
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, tw, th, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFDF5';
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${item.icon} ${item.label}`, item.x + tw * 0.5, item.y + 23);

      // Pill status indicator ("开" / "关")
      const pillW = 68;
      const pillH = 21;
      const pillX = item.x + (tw - pillW) * 0.5;
      const pillY = item.y + 39;
      ctx.fillStyle = item.enabled ? '#16A34A' : '#52647A';
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, pillH * 0.5);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(item.enabled ? '开' : '关', item.x + tw * 0.5, pillY + pillH * 0.53);
    }

    // Secondary pill button: "↻ 重新装车"
    ctx.fillStyle = '#4A2E1B';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(44, 300, 287, 46, 23);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('↻  重新装车', 187.5, 324);

    // Run progress summary text
    ctx.fillStyle = '#D6C2A3';
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      `本趟收益 ¥${this.getRunTotal()} · 已送 ${this.runDeliveries}/${this.runTotalOrders} 单`,
      187.5,
      366
    );

    // Bottom button: "返回老街大厅"
    const botGrad = ctx.createLinearGradient(0, 386, 0, 432);
    botGrad.addColorStop(0, '#5B6C82');
    botGrad.addColorStop(1, '#3D4C5F');
    ctx.fillStyle = botGrad;
    ctx.strokeStyle = '#78553A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(84, 386, 207, 46, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('返回老街大厅', 187.5, 410);

    ctx.restore();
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
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    const letterboxY = platform.getLetterboxLogicalY();
    ctx.fillStyle = 'rgba(42, 26, 16, 0.55)';
    ctx.fillRect(0, -letterboxY, 375, 667 + letterboxY * 2);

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
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    ctx.fillStyle = INK;
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      this.challengeMode
        ? this.challengeMode === 'daily'
          ? this.levelPassed
            ? '🎯 每日挑战完成！'
            : '🎯 每日挑战结束'
          : '🏁 无尽冲分结束'
        : this.isFestivalChallenge
          ? this.levelPassed
            ? `🎉 ${getFestivalById(this.activeFestival)?.name ?? '节日挑战'} 完成！`
            : `${getFestivalById(this.activeFestival)?.name ?? '节日挑战'} 未达标`
          : this.levelPassed
            ? `第 ${levelCfg.level} 关 通关！`
            : `第 ${levelCfg.level} 关 未达标`,
      187.5,
      ry + 35
    );

    ctx.fillStyle = this.levelPassed ? '#15803D' : '#B91C1C';
    ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      `${levelCfg.name} · ${district.name} (${this.runDeliveries}/${levelCfg.goalDeliveries}单)`,
      187.5,
      ry + 55,
      rw - 28
    );

    // Dashed tear line
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rx + 18, ry + 72);
    ctx.lineTo(rx + rw - 18, ry + 72);
    ctx.stroke();
    ctx.setLineDash([]);

    // Peak Cargo Tower Silhouette Badge on left margin of receipt header
    this.drawSummaryTowerSilhouette(ctx, rx + 40, ry + 132);

    // Big Total Payout
    ctx.fillStyle = '#D97706';
    ctx.font = '900 34px sans-serif';
    ctx.fillText(`+¥${this.getRunTotal()}`, 196, ry + 110);

    // 超时评级：三颗星（准时评价）
    for (let i = 0; i < 3; i++) {
      this.drawRatingStar(ctx, 196 + (i - 1) * 25, ry + 132, 8, i < this.runRating);
    }

    ctx.fillStyle = '#6B4226';
    ctx.font = 'bold 11.5px sans-serif';
    const catchTxt = this.towerCatchCount > 0 ? ` · 扑救 ${this.towerCatchCount}次` : '';
    const pickupTxt = this.runRoadPickups > 0 ? ` · 临时单 ${this.runRoadPickups}` : '';
    ctx.fillText(
      `送达 ${this.runDeliveries} 单 · 连击 ${this.maxCombo}${catchTxt}${pickupTxt}`,
      187.5,
      ry + 154,
      rw - 24
    );

    // Itemized Breakdown Rows
    const rows: [string, string][] = [
      ['基础运费收入', `¥${this.runFreightEarned}`],
      ['顺路/小费/防护奖', `¥${this.runTipEarned}`],
      ['连击速度倍率赏金', `¥${this.runComboBonus}`],
    ];
    if (this.runEventDodges > 0 || this.runEventBonus > 0) {
      rows.push([`突发避让 (×${this.runEventDodges})`, `+¥${this.runEventBonus}`]);
    }
    if (this.runCleanBonus > 0) {
      rows.push(['零碰撞奖励', `+¥${this.runCleanBonus}`]);
    }
    if (this.runFirstClearBonus > 0) {
      rows.push(['首通奖励', `+¥${this.runFirstClearBonus}`]);
    }
    if (this.runFestivalReward > 0) {
      rows.push(['节日限定奖励', `+¥${this.runFestivalReward}`]);
    }
    rows.push(['装车填满率', `${Math.round(this.packingStats.fillRatio * 100)}%`]);
    if (
      this.runCargoLoss > 0 ||
      this.towerLostCount > 0 ||
      this.runExpired > 0 ||
      this.runTimeoutPenalty > 0
    ) {
      const bits: string[] = [];
      if (this.runCargoLoss > 0) bits.push(`货损 -¥${this.runCargoLoss}`);
      if (this.towerLostCount > 0) bits.push(`丢件 -¥${this.towerLostPenalty}`);
      if (this.runTimeoutPenalty > 0) bits.push(`加急超时 -¥${this.runTimeoutPenalty}`);
      else if (this.runExpired > 0) bits.push(`超时 ${this.runExpired} 单`);
      rows.push(['扣款 / 超时 / 货损', bits.join(' · ')]);
    }
    rows.push([`准时评价 ${this.runRatingLabel} 级`, `+¥${this.runRatingBonus}`]);

    const rowSpacing = rows.length >= 9 ? 13 : rows.length >= 8 ? 15 : rows.length >= 6 ? 17.5 : 21;
    rows.forEach(([label, val], idx) => {
      const y = ry + 176 + idx * rowSpacing;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6B4226';
      ctx.font = '13px sans-serif';
      ctx.fillText(label, rx + 26, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = INK;
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(val, rx + rw - 26, y);
    });

    // Newly unlocked neighbor OR Level unlock celebration badge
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
    } else if (this.levelPassed && !this.isFestivalChallenge && !this.challengeMode) {
      ctx.fillStyle = '#FEF3C7';
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(rx + 22, ry + 292, rw - 44, 30, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#92400E';
      ctx.font = 'bold 11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        levelCfg.level === 3
          ? '🎓 新手毕业！第4关起开启三维递增正常挑战！'
          : `🔓 已解锁第 ${levelCfg.level + 1} 关 · 难度升级`,
        187.5,
        ry + 311
      );
    }

    // Barcode strip at receipt bottom
    ctx.fillStyle = INK;
    for (let bx = rx + 65; bx < rx + rw - 65; bx += 6) {
      ctx.fillRect(bx, ry + 332, bx % 12 === 0 ? 3 : 1.5, 22);
    }

    // Red/Green Rubber Stamp ("通关!" / "重跑")
    ctx.save();
    ctx.translate(299, ry + 96);
    ctx.rotate(-0.22);
    ctx.strokeStyle = this.levelPassed ? 'rgba(22, 163, 74, 0.85)' : 'rgba(220, 38, 38, 0.82)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = this.levelPassed ? 'rgba(22, 163, 74, 0.9)' : 'rgba(220, 38, 38, 0.85)';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.levelPassed ? `${this.runRatingLabel} 通关` : '未达标', 0, 0);
    ctx.restore();

    ctx.restore();

    // Bottom Buttons
    ResourceManager.drawCandyButton(ctx, 44, 452, 287, 42, '📜 晒老街快递小票 (长条幽默账单)', 'gold', 14.5, false);

    const adEnabled = REWARDED_AD_UNIT_ID.length > 0;
    if (adEnabled && !this.adBonusClaimed) {
      ResourceManager.drawCandyButton(ctx, 44, 500, 287, 40, '🎬 看广告 · 本单小费 +60%', 'cream', 13.5, false);
    }
    const actionY = adEnabled && !this.adBonusClaimed ? 548 : 504;
    ResourceManager.drawCandyButton(
      ctx,
      44,
      actionY,
      158,
      50,
      this.challengeMode ? '再冲一局' : this.isFestivalChallenge ? '再跑一局' : this.levelPassed ? `第 ${this.currentLevel + 1} 关 →` : '重玩本关',
      'green',
      16,
      false
    );
    ResourceManager.drawCandyButton(ctx, 212, actionY, 119, 50, '回老街', 'cream', 15.5, false);

    // If receipt poster modal is open, overlay full-screen humorous waybill
    if (this.showReceiptPoster) {
      this.renderReceiptPoster(ctx);
    }
  }

  private getComedicReceiptTitle(): { title: string; tag: string; quip: string } {
    const tower = Math.max(this.towerMaxLayers, this.todayMaxTower);
    if (tower >= 8) {
      return {
        title: '危楼建筑大师',
        tag: '物理引擎受害者',
        quip: '重心直冲天灵盖，转弯全凭引力与信仰，交警看了都沉默！',
      };
    }
    if (this.packingStats.fillRatio >= 0.95) {
      return {
        title: '空间收纳鬼才',
        tag: '老街方块大师',
        quip: '连一条指甲缝都没放过，货箱塞得比早高峰地铁还满！',
      };
    }
    if (this.maxCombo >= 6) {
      return {
        title: '秋名山电驴狂飙神',
        tag: '喇叭按到冒烟',
        quip: '一路嘀嘀连击如风，街坊萌犬见车让道，连风都追不上你！',
      };
    }
    if (this.towerCatchCount >= 1) {
      return {
        title: '神之扑救接盘侠',
        tag: '老街杂技顶流',
        quip: '包裹掉下瞬间盲操接住，身法矫健堪比金牌守门员！',
      };
    }
    if (this.fragileIntact && this.runDeliveries >= 3) {
      return {
        title: '奶油无瑕守护神',
        tag: '平稳过坎天花板',
        quip: '草莓蛋糕送达时奶油尖尖直挺挺，连晃动都没舍得晃一下！',
      };
    }
    return {
      title: '全能飞毛腿单王',
      tag: '老街接单王牌',
      quip: '走街串巷无所不至，风雨无阻，今天老街最靓的仔！',
    };
  }

  private getSpecialReceiptNotes(): string[] {
    const maskGirl = this.neighbors.find((n) => n.id === 'mask_girl')?.deliveries || 0;
    const catCafe = this.neighbors.find((n) => n.id === 'cat_cafe')?.deliveries || 0;
    const prog = this.neighbors.find((n) => n.id === 'programmer')?.deliveries || 0;
    const grandpa = this.neighbors.find((n) => n.id === 'grandpa')?.deliveries || 0;
    const catHijacks = Math.max(1, this.catHijackCount || catCafe);

    return [
      `• 给敷面膜女生送蛋糕 ${Math.max(1, maskGirl)} 次，被猫咖胖橘抢走包裹 ${catHijacks} 次`,
      `• 为通宵程序员派送 ${Math.max(1, prog)} 杯冰奶茶，代码行行无Bug！`,
      `• 听急躁遛鸟大爷在凉亭侃大山 ${Math.max(1, grandpa)} 次，喇叭比鸟更威风`,
    ];
  }

  private renderReceiptPoster(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    // Dimmed dark background
    ctx.fillStyle = 'rgba(24, 14, 8, 0.88)';
    ctx.fillRect(0, 0, 375, 667);

    // Thermal paper body
    const px = 24;
    const py = 48;
    const pw = 327;
    const ph = 488;

    // Drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(px + 4, py + 6, pw, ph);

    // Cream thermal receipt paper with jagged perforated edges
    ctx.fillStyle = '#FFFDF7';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let x = px; x < px + pw; x += 15) {
      ctx.lineTo(x + 7.5, py + 5);
      ctx.lineTo(x + 15, py);
    }
    ctx.lineTo(px + pw, py + ph);
    for (let x = px + pw; x > px; x -= 15) {
      ctx.lineTo(x - 7.5, py + ph - 5);
      ctx.lineTo(x - 15, py + ph);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Close button (✖) at top right
    spriteManager.drawCelPanel(ctx, px + pw - 34, py + 12, 26, 26, 8, '#FEE2E2', '#DC2626', 1.8);
    ctx.fillStyle = '#DC2626';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✕', px + pw - 21, py + 25);

    // Receipt Brand Header
    ctx.fillStyle = '#B45309';
    ctx.font = '900 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('★ 老街速递 · 骑手练习账单 ★', 187.5, py + 24);

    ctx.fillStyle = '#78553A';
    ctx.font = '10px sans-serif';
    ctx.fillText(`单号: EXP-${this.todayDate.replace(/-/g, '')}-${1000 + (this.todayRuns % 9000)} · 真实签收`, 187.5, py + 40);

    // Barcode lines
    for (let bx = px + 40; bx < px + pw - 40; bx += 5) {
      ctx.fillStyle = bx % 10 === 0 ? INK : '#8C6239';
      ctx.fillRect(bx, py + 48, bx % 15 === 0 ? 2.5 : 1.2, 14);
    }

    // Dashed line
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(px + 14, py + 70);
    ctx.lineTo(px + pw - 14, py + 70);
    ctx.stroke();
    ctx.setLineDash([]);

    // Comedic Headline Section
    const funny = this.getComedicReceiptTitle();
    const towerLayers = Math.max(this.towerMaxLayers, this.todayMaxTower);
    ctx.fillStyle = INK;
    ctx.font = '900 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`当前骑手：${this.getPlayerShareName()} · 货塔 ${towerLayers} 层`, 187.5, py + 92);

    ctx.fillStyle = '#D97706';
    ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`（${funny.title}）`, 187.5, py + 110);

    // Funny Quip Bubble
    ctx.fillStyle = '#FEF3C7';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(px + 16, py + 120, pw - 32, 34, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#92400E';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(`“${funny.quip}”`, 187.5, py + 137, pw - 44);

    // Special Neighborhood Records Box
    ctx.fillStyle = '#FFF8E6';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(px + 16, py + 162, pw - 32, 92, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('🏮 老街特别记录', px + 24, py + 178);

    const notes = this.getSpecialReceiptNotes();
    notes.forEach((note, idx) => {
      ctx.fillStyle = INK;
      ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(note, px + 24, py + 198 + idx * 18, pw - 48);
    });

    // 2.5D Cargo Tower Silhouette & Scooter Centerpiece
    this.drawSummaryTowerSilhouette(ctx, px + 64, py + 338);

    // Stat Breakdown Pills beside Tower Silhouette
    ctx.textAlign = 'left';
    ctx.fillStyle = '#78553A';
    ctx.font = '11px sans-serif';
    ctx.fillText('本局净收运费:', px + 112, py + 286);
    ctx.fillStyle = '#D97706';
    ctx.font = '900 22px sans-serif';
    ctx.fillText(`+¥${this.getRunTotal()}`, px + 112, py + 310);

    ctx.fillStyle = '#78553A';
    ctx.font = '10.5px sans-serif';
    ctx.fillText(`今日累计营收: ¥${this.todayEarnings}`, px + 112, py + 330);
    ctx.fillText(`今日已送订单: ${this.todayDeliveries} 单`, px + 112, py + 346);
    ctx.fillText(`准时履约评级: ${this.runRatingLabel} 级神速`, px + 112, py + 362);

    // Red Rubber Official Certification Stamp
    ctx.save();
    ctx.translate(px + pw - 60, py + 324);
    ctx.rotate(-0.18);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(220, 38, 38, 0.85)';
    ctx.font = 'bold 10.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('老街单王', 0, -7);
    ctx.fillText('官方认证', 0, 8);
    ctx.restore();

    // Funny Fine Print
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = '#D6C2A3';
    ctx.beginPath();
    ctx.moveTo(px + 14, py + 384);
    ctx.lineTo(px + pw - 14, py + 384);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#8C6239';
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('凭此小票可在老街凉亭向大爷兑换画眉叫声一声，猫咖可吸橘猫一口', 187.5, py + 398, pw - 30);

    // Action buttons at bottom of poster
    ResourceManager.drawCandyButton(ctx, px + 14, py + 424, 185, 46, '📤 分享群聊/朋友圈', 'gold', 14, false);
    ResourceManager.drawCandyButton(ctx, px + 207, py + 424, 106, 46, '💾 保存海报', 'green', 14, false);

    ctx.restore();
  }

  private handleReceiptPosterTap(x: number, y: number): void {
    const px = 24;
    const py = 48;
    const pw = 327;
    // Close button (✖) at top right
    if (x >= px + pw - 38 && x <= px + pw - 4 && y >= py + 6 && y <= py + 42) {
      this.showReceiptPoster = false;
      platform.playSound('tap');
      return;
    }
    // Share Button (x: px+14..px+199, y: py+422..py+472)
    if (x >= px + 14 && x <= px + 199 && y >= py + 422 && y <= py + 472) {
      const funny = this.getComedicReceiptTitle();
      const tower = Math.max(this.towerMaxLayers, this.todayMaxTower);
      const title = `【这单真装不下了】${this.getPlayerShareName()} · 货塔 ${tower} 层（${funny.title}）！`;
      const desc = `特别记录：给敷面膜女生送蛋糕 ${this.neighbors.find((n) => n.id === 'mask_girl')?.deliveries || 1} 次，被猫咖胖橘抢走包裹 ${this.catHijackCount} 次！本局收益 ¥${this.getRunTotal()}！`;
      const shared = platform.shareContent(title, desc);
      track('share_click', { level: this.currentLevel, tower, runTotal: this.getRunTotal() });
      track('share_result', { ok: shared });
      platform.playSound('victory');
      this.showNotice('🎉 已复制练习账单！快去微信朋友圈或群聊晒一波！');
      return;
    }
    // Save Poster Button (x: px+207..px+313, y: py+422..py+472)
    if (x >= px + 207 && x <= px + 313 && y >= py + 422 && y <= py + 472) {
      platform.playSound('upgrade');
      track('save_poster_click', { level: this.currentLevel, runTotal: this.getRunTotal() });
      platform.saveImagePoster((ok) => {
        track('save_poster_result', { ok });
        this.showNotice(ok ? '💾 海报已保存到相册！' : '保存取消或失败，请检查相册权限');
      });
      return;
    }
  }

  /**
   * Draws a miniature cargo-tower silhouette stamp ("本局最高 X 层") on the thermal receipt.
   */
  private drawSummaryTowerSilhouette(ctx: CanvasRenderingContext2D, cx: number, baseY: number): void {
    const layers = Math.max(1, this.towerMaxLayers);
    const types = this.towerPeakTypes.length > 0 ? this.towerPeakTypes : Array.from({ length: layers }, () => 'normal' as ParcelType);
    const shown = types.slice(0, 8);
    const unitH = Math.max(4.5, Math.min(7, 42 / shown.length));

    ctx.save();
    // Stamp frame
    ctx.fillStyle = '#FEF9EC';
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(cx - 26, baseY - 54, 52, 66, 8);
    ctx.fill();
    ctx.stroke();

    // Base scooter rack silhouette
    ctx.fillStyle = '#5C3A21';
    ctx.fillRect(cx - 14, baseY - 12, 28, 3);

    // Silhouette stacked blocks
    let y = baseY - 13;
    for (let i = 0; i < shown.length; i++) {
      const t = shown[i];
      const w = t === 'fan' ? 24 : t === 'long' ? 14 : t === 'fragile' ? 20 : 18;
      const swayX = Math.sin(i * 1.4) * 1.6;
      ctx.fillStyle =
        t === 'fragile'
          ? '#F472B6'
          : t === 'fresh'
          ? '#38BDF8'
          : t === 'long'
          ? '#B45309'
          : '#3A2111';
      ctx.fillRect(cx - w / 2 + swayX, y - unitH, w, unitH - 1);
      y -= unitH;
    }

    // Peak layer badge
    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`最高 ${layers} 层`, cx, baseY + 4.5);
    ctx.restore();
  }

  private renderGarage(ctx: CanvasRenderingContext2D): void {
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    this.fillLetterbox(ctx, 'rgba(35, 24, 17, 0.8)');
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
    ctx.fillText(
      `当前: ${activeVehicle.name} · ${activeBox.cols}×${activeBox.rows}格 · ${this.getCurrentSkinName()}`,
      hx + 10,
      hy + 54,
      270
    );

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
      { key: 'box', label: '货箱', tag: 'BOX' },
      { key: 'vehicle', label: '座驾', tag: 'FLEET' },
      { key: 'accessory', label: '保温', tag: 'GEAR' },
      { key: 'skin', label: '涂装', tag: 'PAINT' },
      { key: 'tower', label: '货塔', tag: 'RACK' },
    ];
    tabs.forEach((t, i) => {
      const tx = 20 + i * 66;
      const active = this.garageTab === t.key;
      this.hudManager.drawLogisticsTicket(
        ctx,
        tx,
        88,
        62,
        36,
        active ? '#FF6B1A' : '#D6C7AE',
        9
      );
      if (active) {
        ctx.fillStyle = '#FEF3C7';
        ctx.fillRect(tx + 2, 100, 58, 20);
      }
      ctx.fillStyle = active ? '#FFFDF5' : '#57534E';
      ctx.font = 'bold 6px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(t.tag, tx + 3, 93.5);
      this.hudManager.drawMiniBarcode(
        ctx,
        tx + 45,
        90.5,
        4,
        active ? 'rgba(255, 253, 245, 0.9)' : 'rgba(87, 83, 78, 0.55)'
      );

      ctx.fillStyle = active ? INK : '#6B4F35';
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t.label, tx + 31, 112);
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
      festivalId?: FestivalId;
      festivalName?: string;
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
        : this.garageTab === 'skin'
        ? SCOOTER_SKINS.map((s) => ({
            id: s.id,
            name: s.name,
            desc: s.desc,
            price: s.price,
            equipped: this.currentSkinId === s.id,
            unlocked: this.unlockedSkins.includes(s.id),
            categoryTag: 'PAINT JOB',
            specText: s.festivalId ? '节日限定' : '纯外观',
            swatchColor: s.bodyColor ?? activeVehicle.color,
            swatchAccent: s.accentColor ?? activeVehicle.accentColor,
            festivalId: s.festivalId,
            festivalName: s.festivalId ? getFestivalById(s.festivalId)?.name : undefined,
          }))
        : this.garageTab === 'tower'
        ? TOWER_SKINS.map((t) => ({
            id: t.id,
            name: t.name,
            desc: t.desc,
            price: t.price,
            equipped: this.currentTowerSkinId === t.id,
            unlocked: this.unlockedTowerSkins.includes(t.id),
            categoryTag: 'RACK PAINT',
            specText: t.festivalId ? '节日限定' : '纯外观',
            swatchColor: t.platformColor,
            swatchAccent: t.topColor,
            festivalId: t.festivalId,
            festivalName: t.festivalId ? getFestivalById(t.festivalId)?.name : undefined,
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

    // 4 Upgrade Logistics Ticket Cards per page
    const pageCount = Math.max(1, Math.ceil(items.length / 4));
    this.garagePage = Math.max(0, Math.min(this.garagePage, pageCount - 1));
    const pageItems = items.slice(this.garagePage * 4, this.garagePage * 4 + 4);
    pageItems.forEach((item, idx) => {
      const absoluteIdx = this.garagePage * 4 + idx;
      const iy = 144 + idx * 112;
      const affordable = this.coins >= item.price;
      const festivalLocked = !!item.festivalId && !item.unlocked;
      const headerCol = item.equipped
        ? '#16A34A'
        : item.unlocked
        ? '#FACC15'
        : festivalLocked
        ? '#94A3B8'
        : affordable
        ? '#FF6B1A'
        : '#94A3B8';
      const darkHeaderText = item.unlocked && !item.equipped;

      this.hudManager.drawLogisticsTicket(ctx, 20, iy, 335, 98, headerCol, 21, iy + 21);

      // Header strip text + spec tag + barcode
      ctx.fillStyle = darkHeaderText ? INK : '#FFFDF5';
      ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`UNIT #0${absoluteIdx + 1} · ${item.categoryTag}`, 30, iy + 10.5);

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
        : festivalLocked
        ? '#E5E7EB'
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

      const mainLabel = item.equipped
        ? '✓ 已装备'
        : item.unlocked
        ? '切换装备'
        : festivalLocked
        ? '节日限定'
        : `🪙 ${item.price}`;
      const subLabel = item.equipped
        ? 'ACTIVE'
        : item.unlocked
        ? 'EQUIP'
        : festivalLocked
        ? `完成${item.festivalName ?? '节日'}`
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

    if (pageCount > 1) {
      ResourceManager.drawCandyButton(ctx, 20, 610, 96, 30, '‹ 上一页', 'cream', 11, false);
      ctx.fillStyle = '#FFFDF5';
      ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${this.garagePage + 1} / ${pageCount}`, 187.5, 625);
      ResourceManager.drawCandyButton(ctx, 259, 610, 96, 30, '下一页 ›', 'cream', 11, false);
    }

    ctx.restore();
  }

  private isNeighborUnlocked(neighbor: NeighborProfile): boolean {
    return (
      this.maxUnlockedLevel >= (NEIGHBOR_UNLOCK_LEVEL[neighbor.id] ?? 1) &&
      neighbor.deliveries >= CODEX_UNLOCK_DELIVERIES
    );
  }

  private renderCodex(ctx: CanvasRenderingContext2D): void {
    // Parchment-cream illustrated character sheet matching Reference Image 3!
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, 375, 667);
    this.fillLetterbox(ctx, '#F7F1E3');

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    ctx.fillStyle = INK;
    ctx.font = 'bold 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('这单真装不下了 - 街坊图鉴', 198, 34);

    // Three category tabs: old street / CBD / dock & mountain
    const codexTabs = [
      { label: '一期·老街坊', page: 0 },
      { label: '二期·CBD', page: 1 },
      { label: '三期·码头山城', page: 2 },
    ];
    codexTabs.forEach((tab, idx) => {
      const tx = 20 + idx * 116;
      const active = this.codexPage === tab.page;
      ctx.fillStyle = active ? '#FACC15' : '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(tx, 56, 108, 28, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = active ? INK : '#78553A';
      ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(active ? `● ${tab.label}` : tab.label, tx + 54, 74);
    });

    // 2x2 Grid of Neighbors for current page
    const pageStart = this.codexPage * 4;
    const pageItems = this.neighbors.slice(pageStart, pageStart + 4);

    pageItems.forEach((n, localIdx) => {
      const idx = pageStart + localIdx;
      const col = localIdx % 2;
      const row = Math.floor(localIdx / 2);
      const cx = 20 + col * 172;
      const cy = 96 + row * 214;
      const unlocked = this.isNeighborUnlocked(n);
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

      // Character Portrait driven by 2.5D skeletal action modes
      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.38;
      const portraitAction: NpcActionMode = unlocked ? this.codexActionMode : 'idle';
      const portraitScale = isSelected ? 1.44 : 1.38;
      ResourceManager.drawNeighborCharacter(
        ctx,
        cx + 81.5,
        cy + 114,
        n.id,
        portraitScale,
        unlocked,
        this.visualTime,
        portraitAction,
        idx * 1.15
      );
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

    // Selected Neighbor Bio + Continuous Storyline Strip at Bottom + Live Skeletal Action Switcher
    if (this.codexSelectedIdx >= 0 && this.neighbors[this.codexSelectedIdx]) {
      const nb = this.neighbors[this.codexSelectedIdx];
      ResourceManager.drawCreamPanel(ctx, 20, 534, 335, 116, 14);

      // Header: Name + street side landmark memory hint
      ctx.fillStyle = INK;
      ctx.font = 'bold 12.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${nb.name} · ${nb.title}`, 34, 553, 195);

      const sideLabel = nb.preferredSide === 0 ? '靠左道' : '靠右道';
      ctx.fillStyle = '#B45309';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${sideLabel} · ${nb.landmarkLabel}`, 342, 553, 128);

      if (!this.isNeighborUnlocked(nb)) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#64748B';
        ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`🔒 再送 ${CODEX_UNLOCK_DELIVERIES - nb.deliveries} 单解锁街坊资料`, 187.5, 585);
        ctx.font = '10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('解锁后可查看角色故事与动作', 187.5, 610);
        return;
      }

      // Continuous 4-chapter storyline status
      const chapters = nb.storyChapters ?? [];
      let unlockedIdx = 0;
      for (let ci = 0; ci < chapters.length; ci++) {
        if (nb.deliveries >= chapters[ci].minDeliveries) unlockedIdx = ci;
      }
      const curChap = chapters[unlockedIdx];
      const nextChap = unlockedIdx + 1 < chapters.length ? chapters[unlockedIdx + 1] : null;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      const progTxt = nextChap
        ? `故事 ${unlockedIdx + 1}/${chapters.length}「${curChap?.title ?? ''}」· 再送${Math.max(1, nextChap.minDeliveries - nb.deliveries)}单解锁下幕`
        : `故事 ${chapters.length}/${chapters.length}「${curChap?.title ?? ''}」· 已完结`;
      ctx.fillText(progTxt, 34, 574, 308);

      ctx.fillStyle = '#6B4226';
      ctx.font = '11px "PingFang SC", "Microsoft YaHei", sans-serif';
      const storyQuote = curChap ? `“${curChap.line}” → ${curChap.unboxLine}` : nb.bio;
      ctx.fillText(storyQuote, 34, 595, 308);

      // Pose preview pills: 轮播 / 挥手 / 玩手机 / 招牌
      const poseBtns: { mode: NpcActionMode; label: string }[] = [
        { mode: 'auto', label: '动作轮播' },
        { mode: 'wave', label: '挥手招呼' },
        { mode: 'phone', label: '低头看手机' },
        { mode: 'signature', label: '招牌动作' },
      ];
      poseBtns.forEach((btn, i) => {
        const px = 34 + i * 78;
        const py = 615;
        const active = this.codexActionMode === btn.mode;
        ctx.fillStyle = active ? '#FACC15' : '#FFFDF5';
        ctx.strokeStyle = active ? '#B45309' : '#B59E7A';
        ctx.lineWidth = active ? 1.8 : 1.3;
        ctx.beginPath();
        ctx.roundRect(px, py, 70, 23, 7);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = active ? INK : '#78553A';
        ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(btn.label, px + 35, py + 15);
      });
    } else {
      ResourceManager.drawCandyButton(ctx, 72, 560, 231, 48, '继续跑单解锁更多熟客故事', 'gold', 15, false);
    }
  }

  private renderLeaderboard(ctx: CanvasRenderingContext2D): void {
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) ctx.drawImage(bg, 0, 0, 375, 667);
    ctx.fillStyle = 'rgba(35, 22, 14, 0.65)';
    ctx.fillRect(0, 0, 375, 667);

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    const lbStatus = leaderboard.status;
    const lbEntries = leaderboard.entries;
    const remoteLive = lbStatus === 'online';
    const remoteCache = lbStatus === 'offline' && lbEntries.length > 0;
    const showRemote = remoteLive || remoteCache;
    const boardTitle = remoteLive ? '🏆 今日骑手榜' : remoteCache ? '📋 离线缓存榜' : '📋 离线练习榜';

    ctx.save();
    ctx.font = 'bold 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.strokeText(boardTitle, 187.5, 30);
    ctx.fillStyle = '#FFFDF5';
    ctx.fillText(boardTitle, 187.5, 30);
    ctx.restore();

    // 24:00 reset countdown
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const diffMs = Math.max(0, midnight.getTime() - now.getTime());
    const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    const diffSecs = Math.floor((diffMs % (1000 * 60)) / 1000);
    const countdownStr = `${String(diffHrs).padStart(2, '0')}:${String(diffMins).padStart(2, '0')}:${String(diffSecs).padStart(2, '0')}`;

    ctx.fillStyle = '#FEF08A';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    const boardNote = remoteLive
      ? lbEntries.length > 0
        ? `实时排行榜 · 今日 · ${lbEntries.length} 位骑手`
        : '实时排行榜 · 今日暂无记录，来跑第一单'
      : remoteCache
        ? `离线缓存 · 最近同步 · 本地 ${countdownStr}`
        : lbStatus === 'loading'
          ? '正在连接实时排行榜…'
          : '离线练习榜 · 未连接服务器';
    ctx.fillText(boardNote, 187.5, 46);

    // 5 Switchable Leaderboard Tabs (y: 54..86)
    const tabs: { key: 'earnings' | 'tower' | 'single' | 'clean' | 'intact'; label: string }[] = [
      { key: 'earnings', label: '营收' },
      { key: 'tower', label: '货塔' },
      { key: 'single', label: '单局' },
      { key: 'clean', label: '零碰撞' },
      { key: 'intact', label: '完整' },
    ];
    tabs.forEach((t, i) => {
      const tx = 18 + i * 67;
      const ty = 54;
      const tw = 63;
      const th = 32;
      const active = this.leaderboardTab === t.key;

      ctx.fillStyle = active ? '#FACC15' : '#FFFDF5';
      ctx.strokeStyle = active ? '#B45309' : INK;
      ctx.lineWidth = active ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = active ? INK : '#78553A';
      ctx.font = active ? 'bold 10.5px sans-serif' : '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t.label, tx + tw / 2, ty + th / 2);
    });

    const { current: rank } = getRiderRank(this.totalDeliveries);

    // Competitor Roster Data
    interface Competitor {
      id: string;
      name: string;
      title: string;
      avatarColor: string;
      earnings: number;
      tower: number;
      single: number;
      clean: number;
      intact: number;
      isPlayer?: boolean;
    }

    const practiceCompetitors: Competitor[] = [
      {
        id: 'afei',
        name: '闪电阿飞',
        title: 'Lv.8 秋名山电驴神',
        avatarColor: '#EF4444',
        earnings: 2380,
        tower: 12,
        single: 860,
        clean: 8,
        intact: 9,
      },
      {
        id: 'baishitong',
        name: '老街百事通',
        title: 'Lv.7 熟客巷子王',
        avatarColor: '#3B82F6',
        earnings: 1850,
        tower: 10,
        single: 680,
        clean: 6,
        intact: 8,
      },
      {
        id: 'xiaomei',
        name: '甜心小美',
        title: 'Lv.6 蛋糕保鲜仙子',
        avatarColor: '#EC4899',
        earnings: 1480,
        tower: 8,
        single: 560,
        clean: 5,
        intact: 7,
      },
      {
        id: 'laozhou',
        name: '旋风老周',
        title: 'Lv.5 顺路打包圣手',
        avatarColor: '#F59E0B',
        earnings: 1180,
        tower: 9,
        single: 490,
        clean: 7,
        intact: 6,
      },
      {
        id: 'player',
        name: '你 (当前骑手)',
        title: `Lv.${rank.level} ${rank.title}`,
        avatarColor: '#FACC15',
        earnings: this.todayEarnings,
        tower: this.todayMaxTower,
        single: this.todayBestRun,
        clean: this.todayCleanRuns,
        intact: this.todayIntactRuns,
        isPlayer: true,
      },
      {
        id: 'cainiao',
        name: '实习菜鸟',
        title: 'Lv.2 新手实习小哥',
        avatarColor: '#8B5CF6',
        earnings: 420,
        tower: 5,
        single: 240,
        clean: 2,
        intact: 2,
      },
    ];

    const remoteCompetitors: Competitor[] = lbEntries.map((entry) => ({
      id: entry.playerId,
      name: entry.name,
      title: `Lv.${entry.level} ${entry.title}`,
      avatarColor: entry.isPlayer
        ? '#FACC15'
        : ['#EF4444', '#3B82F6', '#EC4899', '#F59E0B', '#8B5CF6'][
            Math.abs(entry.playerId.charCodeAt(0) || 0) % 5
          ],
      earnings: entry.earnings,
      tower: entry.tower,
      single: entry.single,
      clean: entry.clean,
      intact: entry.intact,
      isPlayer: entry.isPlayer,
    }));
    const competitors = showRemote ? remoteCompetitors : practiceCompetitors;

    // Sort competitors based on active tab
    const sorted = [...competitors].sort((a, b) => {
      if (this.leaderboardTab === 'earnings') return b.earnings - a.earnings;
      if (this.leaderboardTab === 'tower') return b.tower - a.tower;
      if (this.leaderboardTab === 'clean') return b.clean - a.clean;
      if (this.leaderboardTab === 'intact') return b.intact - a.intact;
      return b.single - a.single;
    });

    const playerRankIdx = sorted.findIndex((c) => c.isPlayer);
    const playerRankNum = playerRankIdx >= 0 ? playerRankIdx + 1 : 0;
    const isPlayerNo1 = playerRankNum === 1;

    // Player Pinned Highlight Capsule (y: 92..156, h: 64)
    ResourceManager.drawCreamPanel(ctx, 18, 92, 339, 64, 12);
    ctx.fillStyle = isPlayerNo1 ? 'rgba(250, 204, 21, 0.38)' : 'rgba(254, 243, 199, 0.4)';
    ctx.beginPath();
    ctx.roundRect(18, 92, 339, 64, 12);
    ctx.fill();

    // Player Avatar Circle
    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(46, 124, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🛵', 46, 124);

    // Player Rank Title & Stats
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      `${showRemote ? leaderboard.alias : '你 (当前骑手)'} · Lv.${rank.level} ${rank.title}`,
      74,
      114,
      232
    );

    ctx.fillStyle = '#78553A';
    ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    const playerStatTxt =
      this.leaderboardTab === 'earnings'
        ? `今日总营收: ¥${this.todayEarnings} · ${this.todayDeliveries}单`
        : this.leaderboardTab === 'tower'
          ? `极限货塔: ${this.todayMaxTower} 层 (危楼挑战)`
          : this.leaderboardTab === 'single'
            ? `单局峰值: ¥${this.todayBestRun} (历史最佳)`
            : this.leaderboardTab === 'clean'
              ? `今日零碰撞: ${this.todayCleanRuns} 局`
              : `今日货塔完整: ${this.todayIntactRuns} 局`;
    ctx.fillText(playerStatTxt, 74, 131);

    ctx.fillStyle = '#92400E';
    ctx.font = '10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`已跑 ${this.todayRuns} 局 · 累计配送 ${this.todayDeliveries} 单`, 74, 146);

    // Right Player Live Rank Capsule
    const rankBadgeBg = isPlayerNo1
      ? '#F59E0B'
      : playerRankNum > 0 && playerRankNum <= 3
        ? '#EA580C'
        : '#64748B';
    ctx.fillStyle = rankBadgeBg;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(268, 104, 82, 38, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFDF5';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      isPlayerNo1 ? '👑 NO.1' : playerRankNum > 0 ? `NO.${playerRankNum}` : '未上榜',
      309,
      121
    );
    ctx.font = 'bold 9.5px sans-serif';
    ctx.fillText(
      playerRankNum === 0 ? '冲榜中...' : isPlayerNo1 ? (showRemote ? '今日第1' : '练习榜第1') : '实时名次',
      309,
      136
    );

    // Competitor List (Top 6 entries, y: 162 + idx * 71, h: 64)
    sorted.slice(0, 6).forEach((entry, idx) => {
      const ey = 162 + idx * 71;
      const isMe = entry.isPlayer;

      ResourceManager.drawCreamPanel(ctx, 18, ey, 339, 64, 12);

      if (isMe) {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.35)';
        ctx.beginPath();
        ctx.roundRect(18, ey, 339, 64, 12);
        ctx.fill();
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Rank Medal / Number
      const rankNum = idx + 1;
      if (rankNum === 1) {
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(42, ey + 32, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🥇', 42, ey + 32);
      } else if (rankNum === 2) {
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.arc(42, ey + 32, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🥈', 42, ey + 32);
      } else if (rankNum === 3) {
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.arc(42, ey + 32, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🥉', 42, ey + 32);
      } else {
        ctx.fillStyle = '#78553A';
        ctx.font = '900 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`#${rankNum}`, 42, ey + 32);
      }

      // Rider Avatar Initials circle
      ctx.fillStyle = entry.avatarColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(76, ey + 32, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFDF5';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(entry.name.slice(0, 1), 76, ey + 32);

      // Rider Name + Title
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = INK;
      ctx.font = isMe ? '900 14px "PingFang SC", "Microsoft YaHei", sans-serif' : 'bold 13.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(entry.name, 102, ey + 26);

      ctx.fillStyle = '#78553A';
      ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(entry.title, 102, ey + 45);

      // Score Value Right-Aligned
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const scoreVal =
        this.leaderboardTab === 'earnings'
          ? `¥${entry.earnings}`
          : this.leaderboardTab === 'tower'
            ? `${entry.tower} 层`
            : this.leaderboardTab === 'clean'
              ? `${entry.clean} 局`
              : this.leaderboardTab === 'intact'
                ? `${entry.intact} 局`
                : `¥${entry.single}`;

      ctx.fillStyle = isMe ? '#D97706' : rankNum <= 3 ? '#15803D' : '#374151';
      ctx.font = '900 16px sans-serif';
      ctx.fillText(scoreVal, 342, ey + 32);
    });

    if (sorted.length === 0) {
      ResourceManager.drawCreamPanel(ctx, 18, 162, 339, 86, 12);
      ctx.fillStyle = INK;
      ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('今日还没有真实记录', 187.5, 198);
      ctx.fillStyle = '#78553A';
      ctx.font = '10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('跑完一单后会自动同步到排行榜', 187.5, 220);
    }

    // Bottom Action Button: 🛵 立即出车冲榜 · 争夺今日单王 (y: 596..648)
    ResourceManager.drawCandyButton(ctx, 24, 598, 327, 48, '🛵 立即出车 · 刷新今日榜', 'gold', 15, false);
  }
  private renderLevelMap(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, 375, 667);
    this.fillLetterbox(ctx, '#F7F1E3');

    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    ctx.fillStyle = INK;
    ctx.font = 'bold 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🗺 街区关卡地图 (共54关)', 187.5, 34);

    const districts = [
      { id: 'starter_zone', name: '示范', range: [1, 9], badge: '宽敞友好' },
      { id: 'old_street', name: '老街', range: [10, 18], badge: '窄道行人多' },
      { id: 'cbd_night', name: 'CBD', range: [19, 27], badge: '节奏快·订单杂' },
      { id: 'cyber_city', name: '赛博', range: [28, 36], badge: '极速高压' },
      { id: 'river_dock', name: '码头', range: [37, 45], badge: '横风·湿滑' },
      { id: 'mountain_station', name: '山城', range: [46, 54], badge: '坡道·站台' },
    ];

    // Six compact district tabs (y: 56..90)
    const tabW = 54;
    const tabH = 34;
    const tabStartX = 14;
    districts.forEach((d, idx) => {
      const tx = tabStartX + idx * 56;
      const ty = 56;
      const isActive = idx === this.mapActiveDistrictIdx;

      ctx.fillStyle = isActive ? '#FEF08A' : '#FFFDF5';
      ctx.strokeStyle = isActive ? '#D97706' : INK;
      ctx.lineWidth = isActive ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tabW, tabH, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isActive ? '#92400E' : INK;
      ctx.font = 'bold 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(d.name, tx + tabW / 2, ty + tabH / 2);
    });

    // Active District Header
    const activeDist = districts[this.mapActiveDistrictIdx];
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`📍 关卡 ${activeDist.range[0]}-${activeDist.range[1]} · ${activeDist.badge}`, 20, 110);

    // 9 Levels in 3x3 Grid
    const startLv = activeDist.range[0];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const idx = r * 3 + c;
        const lvlNum = startLv + idx;
        const lx = 20 + c * 115;
        const ly = 120 + r * 170;
        const unlocked = lvlNum <= this.maxUnlockedLevel;
        const isCurrent = lvlNum === this.currentLevel;

        ResourceManager.drawCreamPanel(ctx, lx, ly, 110, 160, 12);

        if (isCurrent) {
          ctx.fillStyle = 'rgba(250, 204, 21, 0.35)';
          ctx.beginPath();
          ctx.roundRect(lx, ly, 110, 160, 12);
          ctx.fill();
        }

        ctx.fillStyle = unlocked ? INK : '#64748B';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`第 ${lvlNum} 关`, lx + 55, ly + 24);

        const lvlCfg = getLevelConfig(lvlNum);
        ctx.fillStyle = '#8C6239';
        ctx.font = '10.5px sans-serif';
        ctx.fillText(`目标: ${lvlCfg.goalDeliveries} 单`, lx + 55, ly + 46);
        ctx.fillText(
          lvlCfg.district === 'starter_zone'
            ? '新手示范'
            : lvlCfg.district === 'old_street'
              ? '市井老街'
              : lvlCfg.district === 'cbd_night'
                ? 'CBD夜市'
                : lvlCfg.district === 'cyber_city'
                  ? '赛博高架'
                  : lvlCfg.district === 'river_dock'
                    ? '江边码头'
                    : '山城站台',
          lx + 55,
          ly + 64
        );
        ctx.fillText(`箱体加固: ${lvlCfg.blockedCellCount}格`, lx + 55, ly + 82);

        if (unlocked) {
          ctx.fillStyle = '#15803D';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText('✓ 已解锁', lx + 55, ly + 118);
          ctx.fillStyle = '#B45309';
          ctx.font = 'bold 10px sans-serif';
          ctx.fillText(isCurrent ? '▶ 当前出战' : '点击出战', lx + 55, ly + 138);
        } else {
          ctx.fillStyle = '#DC2626';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText('🔒 未解锁', lx + 55, ly + 118);
          ctx.fillStyle = '#78716C';
          ctx.font = '10px sans-serif';
          ctx.fillText('请先通关前置', lx + 55, ly + 138);
        }
      }
    }
  }

  private handleLevelMapTap(x: number, y: number): void {
    if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    // District tabs (y: 56..90, x: 18..370)
    if (y >= 56 && y <= 90) {
      for (let i = 0; i < 6; i++) {
        const tx = 14 + i * 56;
        if (x >= tx && x <= tx + 54) {
          this.mapActiveDistrictIdx = i;
          platform.playSound('tap');
          return;
        }
      }
    }
    // Level grid (3x3)
    const startLv = this.mapActiveDistrictIdx * 9 + 1;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const idx = r * 3 + c;
        const lvlNum = startLv + idx;
        const lx = 20 + c * 115;
        const ly = 120 + r * 170;
        if (x >= lx && x <= lx + 110 && y >= ly && y <= ly + 160) {
          if (lvlNum <= this.maxUnlockedLevel) {
            this.currentLevel = lvlNum;
            this.syncPhaseWithLevel();
            this.saveProgress();
            this.state = 'LOBBY';
            platform.playSound('tap');
            this.showNotice(`已切换至：第 ${lvlNum} 关`);
          } else {
            this.showNotice('请先通关前置关卡');
            platform.playSound('timeout');
          }
        }
      }
    }
  }

  private renderChallengeHub(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, 375, 667);
    this.fillLetterbox(ctx, '#F7F1E3');
    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    ctx.fillStyle = INK;
    ctx.font = 'bold 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🏆 每日挑战 / 无尽冲分', 187.5, 34);

    ctx.fillStyle = '#78553A';
    ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('每天一次最佳 · 不限挑战次数 · 分数自动上榜', 187.5, 54);

    const drawCard = (
      mode: ChallengeMode,
      y: number,
      title: string,
      rules: string,
      desc: string
    ) => {
      ResourceManager.drawCreamPanel(ctx, 20, y, 335, 218, 16);
      const entries = leaderboard.challengeBoards[mode].slice(0, 3);
      const status = leaderboard.challengeStatuses[mode];

      ctx.fillStyle = mode === 'daily' ? '#FEF3C7' : '#EDE9FE';
      ctx.strokeStyle = mode === 'daily' ? '#D97706' : '#7C3AED';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(34, y + 14, 82, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = mode === 'daily' ? '#B45309' : '#6D28D9';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(mode === 'daily' ? '每日挑战' : '无尽冲分', 75, y + 26);

      ctx.fillStyle = INK;
      ctx.font = 'bold 17px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(title, 128, y + 32, 210);

      ctx.fillStyle = '#6B4226';
      ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(rules, 34, y + 56, 306);
      ctx.font = '10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(desc, 34, y + 74, 306);

      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      if (status === 'loading') {
        ctx.fillText('正在连接挑战榜…', 34, y + 104);
      } else if (entries.length === 0) {
        ctx.fillText(
          status === 'offline' ? '离线：暂无挑战榜记录' : '暂无记录，来跑第一单',
          34,
          y + 104
        );
      } else {
        entries.forEach((entry, idx) => {
          const ry = y + 96 + idx * 24;
          ctx.fillStyle = entry.isPlayer ? '#B45309' : '#6B4226';
          ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(
            `#${entry.rank ?? idx + 1}  ${entry.name}${entry.isPlayer ? ' · 你' : ''}`,
            34,
            ry,
            190
          );
          ctx.fillStyle = '#15803D';
          ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`¥${entry.score}`, 340, ry);
        });
      }

      ResourceManager.drawCandyButton(
        ctx,
        34,
        y + 174,
        220,
        32,
        mode === 'daily' ? '开始每日挑战 · 120秒' : '开始无尽冲分 · 180秒',
        'gold',
        12.5,
        false
      );
    };

    drawCard(
      'daily',
      70,
      '老街限时 5 单',
      '120 秒 · 目标 5 单 · 固定全机制',
      '每天一次最佳成绩；适合练手和日常回访。'
    );
    drawCard(
      'endless',
      310,
      '老街连送冲分',
      '180 秒 · 不限单量 · 时间随送达增加',
      '冲单量与营收；适合刷榜和长线挑战。'
    );

    ctx.fillStyle = '#8C6239';
    ctx.font = '9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('每日榜每天 00:00 重置 · 无尽榜累计最高分', 187.5, 570, 330);
    ctx.fillStyle = '#A8835A';
    ctx.font = '8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('挑战不推进普通关卡进度，不影响首通奖励', 187.5, 590, 330);
  }

  private handleChallengeHubTap(x: number, y: number): void {
    if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    if (x >= 34 && x <= 254 && y >= 244 && y <= 278) {
      platform.playSound('upgrade');
      this.startPicking(undefined, 'daily');
      return;
    }
    if (x >= 34 && x <= 254 && y >= 484 && y <= 518) {
      platform.playSound('upgrade');
      this.startPicking(undefined, 'endless');
    }
  }

  private renderFestivalSelect(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, 375, 667);
    this.fillLetterbox(ctx, '#F7F1E3');
    ResourceManager.drawBackButton(ctx, 14, 14, 38);

    ctx.fillStyle = INK;
    ctx.font = 'bold 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🎉 节日日历', 187.5, 34);

    const now = new Date();
    const override = platform.loadData<string>('festivalOverride', '');
    const active = getActiveFestival(now, override);
    const statuses = getFestivalStatuses(now, override);
    const otherStatuses = active ? statuses.filter((s) => s.festival.id !== active.id) : statuses;

    ctx.fillStyle = '#78553A';
    ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      `今天 ${now.getMonth() + 1} 月 ${now.getDate()} 日${override ? ' · 测试轮换' : ''} · 每 3 天轮换一个节日`,
      187.5,
      54,
      340
    );

    // Active festival card
    const cardY = 72;
    ResourceManager.drawCreamPanel(ctx, 20, cardY, 335, 196, 16);
    if (active) {
      ctx.fillStyle = active.bg;
      ctx.strokeStyle = active.border;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(34, cardY + 14, 106, 26, 13);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = active.border;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(active.badge, 87, cardY + 27);

      const range = statuses.find((s) => s.festival.id === active.id)?.rangeLabel ?? '';
      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`📅 ${range}`, 342, cardY + 27);

      ctx.fillStyle = INK;
      ctx.font = 'bold 18px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(active.name, 34, cardY + 62, 300);

      ctx.fillStyle = '#6B4226';
      ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      const desc = active.desc;
      ctx.fillText(desc.slice(0, 22), 34, cardY + 86, 306);
      if (desc.length > 22) ctx.fillText(desc.slice(22), 34, cardY + 104, 306);

      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`完成奖励 +¥${active.rewardCoins} · 徽章「${active.rewardBadge}」`, 34, cardY + 128, 306);
      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`历史最高节日收益: ¥${this.festivalBestScore}`, 34, cardY + 146);

      ResourceManager.drawCandyButton(
        ctx,
        34,
        cardY + 156,
        190,
        32,
        `开启「${active.name}」· 120秒`,
        'gold',
        12,
        false
      );
      ResourceManager.drawCandyButton(
        ctx,
        232,
        cardY + 156,
        109,
        32,
        '🏆 节日榜',
        'cream',
        12,
        false
      );
    } else {
      ctx.fillStyle = INK;
      ctx.font = 'bold 18px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('今日无节日', 34, cardY + 58);
      ctx.fillStyle = '#6B4226';
      ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('节日按真实日历开放；下面可以查看即将到来的节日。', 34, cardY + 86, 306);
      ctx.fillStyle = '#8C6239';
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('普通关卡随时可跑，不受节日日历限制。', 34, cardY + 112, 306);
      ResourceManager.drawCandyButton(ctx, 34, cardY + 156, 307, 32, '今日未开启节日挑战', 'gray', 12, false);
    }

    // Upcoming / other festivals
    ctx.fillStyle = INK;
    ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('接下来的节日', 22, 292);
    otherStatuses.slice(0, 4).forEach((s, idx) => {
      const y = 302 + idx * 58;
      ResourceManager.drawCreamPanel(ctx, 20, y, 335, 52, 12);
      ctx.fillStyle = INK;
      ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(s.festival.name, 32, y + 19, 210);
      ctx.fillStyle = '#8C6239';
      ctx.font = '9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(s.rangeLabel, 32, y + 36);
      const stateLabel = s.state === 'active' ? '进行中' : `${s.daysUntilStart} 天后`;
      const stateColor = s.state === 'active' ? '#15803D' : '#B45309';
      ctx.fillStyle = stateColor;
      ctx.font = 'bold 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(stateLabel, 342, y + 26);
    });

    // Festival badges + note
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8C6239';
    ctx.font = '9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    const badgeText =
      this.festivalBadges.length > 0
        ? `已获节日徽章：${this.festivalBadges.slice(-4).join(' · ')}`
        : '完成节日挑战可获得限定徽章和金币奖励';
    ctx.fillText(badgeText, 187.5, 610, 340);
    ctx.fillStyle = '#A8835A';
    ctx.font = '8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('每 3 天轮换 · 5 个节日循环 · 普通关卡不受影响', 187.5, 628);
    if (this.showFestivalBoard) this.renderFestivalBoard(ctx);
  }

  private renderFestivalBoard(ctx: CanvasRenderingContext2D): void {
    const active = getActiveFestival(
      new Date(),
      platform.loadData<string>('festivalOverride', '')
    );
    if (!active) {
      this.showFestivalBoard = false;
      return;
    }
    ctx.fillStyle = 'rgba(26, 18, 12, 0.72)';
    ctx.fillRect(0, 0, 375, 667);
    ResourceManager.drawCreamPanel(ctx, 22, 72, 331, 522, 16);

    ctx.fillStyle = INK;
    ctx.font = 'bold 17px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`🏆 ${active.name} 节日榜`, 187.5, 102);

    // Close button
    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(304, 82, 34, 30, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✕', 321, 97);

    ctx.fillStyle = '#8C6239';
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('同一节日取最高单局收益 · 实时更新', 187.5, 122);

    if (leaderboard.festivalStatus === 'loading') {
      ctx.fillStyle = '#6B4226';
      ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('正在连接节日榜…', 187.5, 300);
      return;
    }
    if (leaderboard.festivalEntries.length === 0) {
      ctx.fillStyle = '#6B4226';
      ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(
        leaderboard.festivalStatus === 'offline' ? '离线：暂无节日榜记录' : '还没有人上榜，来跑第一单',
        187.5,
        300
      );
      ctx.fillStyle = '#A8835A';
      ctx.font = '10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('完成一局节日挑战后自动上榜', 187.5, 322);
      return;
    }

    leaderboard.festivalEntries.slice(0, 10).forEach((entry, idx) => {
      const y = 142 + idx * 40;
      const isPlayer = entry.isPlayer;
      ctx.fillStyle = isPlayer ? '#FEF3C7' : idx % 2 === 0 ? '#FFFDF5' : '#FBF5E8';
      ctx.strokeStyle = isPlayer ? '#D97706' : '#EADBC0';
      ctx.lineWidth = isPlayer ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(34, y, 307, 34, 9);
      ctx.fill();
      ctx.stroke();

      const rankColor = idx === 0 ? '#D97706' : idx === 1 ? '#64748B' : idx === 2 ? '#B45309' : '#8C6239';
      ctx.fillStyle = rankColor;
      ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`#${entry.rank ?? idx + 1}`, 52, y + 17);

      ctx.fillStyle = INK;
      ctx.font = 'bold 11.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${entry.name}${isPlayer ? ' · 你' : ''}`, 78, y + 12, 162);
      ctx.fillStyle = '#8C6239';
      ctx.font = '8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`Lv.${entry.level} ${entry.title}`, 78, y + 25, 162);

      ctx.fillStyle = '#15803D';
      ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`¥${entry.score}`, 330, y + 17);
    });

    const player = leaderboard.festivalPlayerEntry;
    ctx.fillStyle = '#6B4226';
    ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      player ? `你的名次：第 ${player.rank ?? '—'} 名` : '你还没有节日榜记录',
      187.5,
      568
    );
  }

  private handleFestivalSelectTap(x: number, y: number): void {
    if (this.showFestivalBoard) {
      if (
        (x >= 14 && x <= 56 && y >= 14 && y <= 56) ||
        (x >= 296 && x <= 345 && y >= 74 && y <= 118)
      ) {
        this.showFestivalBoard = false;
        platform.playSound('tap');
      }
      return;
    }
    if (x >= 14 && x <= 56 && y >= 14 && y <= 56) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    const now = new Date();
    const override = platform.loadData<string>('festivalOverride', '');
    const active = getActiveFestival(now, override);
    if (!active) return;
    if (x >= 34 && x <= 224 && y >= 228 && y <= 262) {
      platform.playSound('upgrade');
      this.startPicking(active.id);
      return;
    }
    if (x >= 232 && x <= 341 && y >= 228 && y <= 262) {
      this.showFestivalBoard = true;
      void leaderboard.refreshFestival(active.id);
      platform.playSound('tap');
    }
  }
}

export const gameCore = new GameCore();
