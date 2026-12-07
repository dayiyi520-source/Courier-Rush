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
  GAME_CIRCLE_ENABLED,
  GAME_CIRCLE_OPENLINK,
  GAME_CIRCLE_USE_OPENLINK,
  FestivalId,
  DistrictThemeConfig,
  getComboMultiplier,
  getLevelConfig,
  getLevelFocus,
  getNeighborsForLevel,
  getRiderRank,
  getRiderTitle,
  INITIAL_NEIGHBORS,
  REWARDED_AD_UNIT_ID,
  LevelConfig,
  LevelTrafficProfile,
  LightTerrainKind,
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
  PARCEL_TEMPLATES,
  PARCEL_VARIANTS,
  SPECIAL_ORDERS,
  NEIGHBOR_PREFERENCE_CONFIGS,
  NeighborFeedbackEntry,
  isParcelPreferredForNeighbor,
  getSatisfactionTier,
  FAMILIARITY_HEARTS,
  FIFTH_CHAPTERS,
  RUN_COIN_RATE,
  PROFIT_GRADE_TARGET_PER_ORDER,
  PROFIT_GRADE_TARGET_PER_LEVEL,
  PROFIT_GRADE_S_MULT,
  MIN_RUN_COINS,
  ROUTE_COLOR_NAMES,
  SuddenEventKind,
  TOWER_PHYSICS,
  URGENCY_PROFILES,
  VEHICLE_UPGRADES,
  VehicleClass,
  VehicleUpgrade,
  MountSlotId,
  MOUNT_SLOT_DEFS,
  parcelCanMount,
  mountRejectionReason,
  WeatherType,
  WEATHER_MODIFIERS,
} from './GameConfig';
import {
  computeRigPhysicsBalance,
  getParcelMassProfile,
  ParcelInstance,
  PackingStats,
  PackingSystem,
  PlacedParcel,
  RigPhysicsBalance,
  TowerStrategyAnalysis,
} from './PackingSystem';
import { getRemoteConfig, refreshRemoteConfig, track } from './Telemetry';
import {
  getTransientContact,
  pickTransientContact,
  TRANSIENT_CONTACTS,
  TransientContact,
} from './TransientContacts';
import { ChallengeMode, leaderboard, LeaderboardEntry, LeaderboardTab } from './Leaderboard';
import { dailySystem, SIGN_IN_SKIN_ID, todayKey } from './DailySystem';
import {
  getActiveFestival,
  getFestivalById,
  getFestivalRotationKey,
  getFestivalStatuses,
} from './Festivals';
import { PickupSystem, VehicleCapacityProfile } from './PickupSystem';
import { BoundingBox, DrivingSystem, HazardType } from './DrivingSystem';
import { spriteManager } from './SpriteManager';
import { GameParticleSystem } from './GameParticleSystem';
import { viewportAdapter } from './ViewportAdapter';
import { parcelPhysics, ParcelPhysicsSystem } from './ParcelPhysicsSystem';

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
  /** Codex neighbour id, or a transient non-codex contact id. */
  customerId: string;
  customerName: string;
  /** Short destination label, e.g. 猫咖. */
  destLabel: string;
  /** Neighbour's 心头好 order: only these count toward familiarity. */
  isSpecial?: boolean;
  specialNeighborId?: NeighborProfile['id'];
  /** Daily Special Request Quest unlocked by consecutive preference deliveries. */
  isSpecialQuest?: boolean;
  specialQuestNeighborId?: NeighborProfile['id'];
  specialQuestTitle?: string;
  specialQuestRewardCoins?: number;
  /** True when this neighbour comes from a finished district (old regular). */
  isOldRegular?: boolean;
  /** 'route' = base route order counting toward level completion; 'bonus' = extra-recipient high-tip order. */
  orderRole?: 'route' | 'bonus';
  /** Roadside temp order: must be delivered, not just picked up. */
  isTemp?: boolean;
  /** Fixed non-codex recipient for this order (same person at gate and doorstep). */
  recipientId?: string;
  recipientName?: string;
  recipientRole?: string;
  recipientColor?: string;
  recipientInitial?: string;
  recipientPortrait?: string;
  recipientProxy?: boolean;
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
  /** Deterministic 1-based street stop sequence matching the Pickup route briefing (Lv.5+). */
  stopOrder?: number;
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
  public horizonY: number = 132;
  private textureCache: Partial<Record<DistrictPhase, OffscreenCanvasSurface>> = {};

  public getPerspectiveBounds(_width: number): RoadPerspectiveBounds {
    const rb = viewportAdapter.worldRoadBounds(this.horizonY);
    return {
      horizonY: rb.horizonY,
      roadTopLeft: rb.topLeft,
      roadTopRight: rb.topRight,
      roadBotLeft: rb.botLeft,
      roadBotRight: rb.botRight,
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
    this.drawRoadSurface(ctx, width, height, bounds, scrollY, phase, weather);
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
    const ws = viewportAdapter.worldScale;
    const padX = 48 * ws;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY + 26 * ws);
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
    } else if (weather === 'snowy') {
      if (isNight) {
        skyGrad.addColorStop(0, '#1E293B');
        skyGrad.addColorStop(0.55, '#475569');
        skyGrad.addColorStop(1, '#94A3B8');
      } else {
        skyGrad.addColorStop(0, '#64748B');
        skyGrad.addColorStop(0.5, '#94A3B8');
        skyGrad.addColorStop(1, '#E2E8F0');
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
    ctx.fillRect(-padX, 0, width + padX * 2, horizonY + 26 * ws);

    // Sun / Dusk Setting Sun / Storm & Dust Clouds
    if (weather === 'dusk') {
      const sunX = width * 0.5;
      const sunY = horizonY - 30 * ws;
      const halo = ctx.createRadialGradient(sunX, sunY, 10 * ws, sunX, sunY, 76 * ws);
      halo.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
      halo.addColorStop(0.45, 'rgba(251, 146, 60, 0.45)');
      halo.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sunX, sunY, 76 * ws, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(sunX, sunY, 31 * ws, 0, Math.PI * 2);
      ctx.fill();
    } else if (weather === 'rainy') {
      // Drifting overcast storm clouds
      ctx.fillStyle = isNight ? 'rgba(15, 23, 42, 0.55)' : 'rgba(51, 65, 85, 0.42)';
      const wrapW = width + 120 * ws;
      for (let c = 0; c < 4; c++) {
        const cx = ((c * 115 * ws + animTime * 16 * ws) % wrapW) - 60 * ws;
        const cy = 26 * ws + (c % 2) * 20 * ws;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 52 * ws, 16 * ws, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'snowy') {
      // Veiled pale winter sun + thick drifting snow clouds
      ctx.fillStyle = isNight ? 'rgba(226, 232, 240, 0.25)' : 'rgba(248, 250, 252, 0.52)';
      ctx.beginPath();
      ctx.arc(width * 0.5, horizonY - 42 * ws, 23 * ws, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNight ? 'rgba(51, 65, 85, 0.5)' : 'rgba(241, 245, 249, 0.62)';
      const wrapW = width + 140 * ws;
      for (let c = 0; c < 5; c++) {
        const cx = ((c * 102 * ws + animTime * 22 * ws) % wrapW) - 70 * ws;
        const cy = 24 * ws + (c % 2) * 18 * ws;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 56 * ws, 17 * ws, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'sandstorm') {
      // Veiled hazy sun disc + fast-drifting ochre dust banks
      ctx.fillStyle = isNight ? 'rgba(253, 230, 138, 0.28)' : 'rgba(254, 243, 199, 0.48)';
      ctx.beginPath();
      ctx.arc(width * 0.5, horizonY - 40 * ws, 24 * ws, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNight ? 'rgba(120, 53, 15, 0.52)' : 'rgba(180, 83, 9, 0.36)';
      const wrapW = width + 140 * ws;
      for (let c = 0; c < 5; c++) {
        const cx = ((c * 98 * ws + animTime * 54 * ws) % wrapW) - 70 * ws;
        const cy = 24 * ws + (c % 3) * 18 * ws;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 58 * ws, 15 * ws, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = isNight ? '#FEF08A' : '#FFFDF0';
      ctx.beginPath();
      ctx.arc(width * 0.5, horizonY - 46 * ws, (isNight ? 20 : 28) * ws, 0, Math.PI * 2);
      ctx.fill();

      if (weather === 'gale') {
        // Fast wind-swept sky cloud streaks
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        const wrapW = width + 140 * ws;
        for (let c = 0; c < 4; c++) {
          const cx = ((c * 120 * ws - animTime * 68 * ws) % wrapW + wrapW) % wrapW - 70 * ws;
          const cy = 32 * ws + (c % 3) * 18 * ws;
          ctx.beginPath();
          ctx.roundRect(cx, cy, 62 * ws, 7 * ws, 3.5 * ws);
          ctx.fill();
        }
      }
    }

    // Distant Guochao Paifang Archway with bold black outline
    const archCx = width * 0.5;
    ctx.fillStyle =
      weather === 'sandstorm'
        ? '#92400E'
        : weather === 'dusk'
        ? '#7C2D12'
        : isNight
        ? '#4C3B6E'
        : '#E86A33';
    ctx.strokeStyle = this.blackOutline;
    ctx.lineWidth = Math.max(1.5, 2.6 * ws);
    ctx.fillRect(archCx - 31.5 * ws, horizonY - 46 * ws, 63 * ws, 46 * ws);
    ctx.strokeRect(archCx - 31.5 * ws, horizonY - 46 * ws, 63 * ws, 46 * ws);

    ctx.fillStyle =
      weather === 'sandstorm'
        ? '#FDE68A'
        : weather === 'dusk'
        ? '#FDBA74'
        : weather === 'snowy'
        ? '#E2E8F0'
        : isNight
        ? '#F6A56B'
        : '#FFF4CC';
    ctx.fillRect(archCx - 16.5 * ws, horizonY - 32 * ws, 33 * ws, 32 * ws);
    ctx.strokeRect(archCx - 16.5 * ws, horizonY - 32 * ws, 33 * ws, 32 * ws);

    ctx.fillStyle =
      weather === 'snowy'
        ? '#CBD5E1'
        : weather === 'rainy'
        ? '#94A3B8'
        : weather === 'sandstorm'
        ? '#D97706'
        : isNight
        ? '#FACC15'
        : '#FBBF24';
    ctx.beginPath();
    ctx.moveTo(archCx - 45.5 * ws, horizonY - 42 * ws);
    ctx.lineTo(archCx, horizonY - 67 * ws);
    ctx.lineTo(archCx + 45.5 * ws, horizonY - 42 * ws);
    ctx.lineTo(archCx + 34.5 * ws, horizonY - 37 * ws);
    ctx.lineTo(archCx - 34.5 * ws, horizonY - 37 * ws);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (weather === 'snowy') {
      // Fresh snow cap resting on the Paifang eaves
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.moveTo(archCx - 44.5 * ws, horizonY - 43 * ws);
      ctx.lineTo(archCx, horizonY - 67.5 * ws);
      ctx.lineTo(archCx + 44.5 * ws, horizonY - 43 * ws);
      ctx.lineTo(archCx + 38 * ws, horizonY - 41 * ws);
      ctx.lineTo(archCx, horizonY - 61 * ws);
      ctx.lineTo(archCx - 38 * ws, horizonY - 41 * ws);
      ctx.closePath();
      ctx.fill();
    }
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
    const padX = 48 * viewportAdapter.worldScale;

    ctx.fillStyle =
      weather === 'snowy'
        ? isNight
          ? '#4B556B'
          : '#E2E8F0'
        : weather === 'rainy'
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
    ctx.moveTo(-padX, horizonY);
    ctx.lineTo(roadTopLeft, horizonY);
    ctx.lineTo(roadBotLeft, height);
    ctx.lineTo(-padX, height);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(roadTopRight, horizonY);
    ctx.lineTo(width + padX, horizonY);
    ctx.lineTo(width + padX, height);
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
    phase: DistrictPhase,
    weather: WeatherType = 'sunny'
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

    if (weather === 'rainy') {
      ctx.fillStyle = isNight ? 'rgba(15, 23, 42, 0.22)' : 'rgba(30, 41, 59, 0.14)';
      ctx.fillRect(roadBotLeft, horizonY, roadBotRight - roadBotLeft, height - horizonY);
    } else if (weather === 'snowy') {
      ctx.fillStyle = isNight ? 'rgba(148, 163, 184, 0.14)' : 'rgba(226, 232, 240, 0.18)';
      ctx.fillRect(roadBotLeft, horizonY, roadBotRight - roadBotLeft, height - horizonY);
    }

    const ws = viewportAdapter.worldScale;
    // Tile cached offscreen asphalt grain
    const tex = this.buildRoadTexture(phase)?.canvas;
    if (tex) {
      const tileH = 128 * ws;
      const yOff = (scrollY * 0.72) % tileH;
      for (let ty = horizonY - tileH + yOff; ty < height; ty += tileH) {
        ctx.drawImage(tex, roadBotLeft, ty, roadBotRight - roadBotLeft, tileH);
      }
    }

    // Subtle perspective cross-seams for forward speed feedback
    const seamStep = 88 * ws;
    const seamOffset = scrollY % seamStep;
    ctx.strokeStyle = isNight ? 'rgba(17, 17, 26, 0.36)' : 'rgba(24, 24, 27, 0.14)';
    ctx.lineWidth = Math.max(1, 1.6 * ws);
    for (let i = 0; i < 8; i++) {
      const t = (i * seamStep + seamOffset) / (8 * seamStep);
      const y = horizonY + t * t * (height - horizonY);
      ctx.beginPath();
      ctx.moveTo(roadBotLeft - 10 * ws, y);
      ctx.lineTo(roadBotRight + 10 * ws, y);
      ctx.stroke();
    }

    // Cel-shaded inner shoulder shadow along road edges
    ctx.strokeStyle = isNight ? 'rgba(12, 12, 24, 0.44)' : 'rgba(24, 24, 27, 0.18)';
    ctx.lineWidth = 14 * ws;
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
    const ws = viewportAdapter.worldScale;
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;
    const curbPeriod = 96 * ws;
    const numBlocks = 7;
    const totalRange = numBlocks * curbPeriod;
    const scrollMod = scrollY % (curbPeriod * 2);

    ctx.save();
    ctx.strokeStyle = this.blackOutline;
    ctx.lineWidth = Math.max(1.5, 2.8 * ws);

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

      const curbW1 = (4 + 8 * p1) * ws;
      const curbW2 = (4 + 8 * p2) * ws;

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
    ctx.lineWidth = Math.max(1.8, 3.2 * ws);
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
    const ws = viewportAdapter.worldScale;
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    // Inset slightly inside curb edge so the yellow boundary ribbon reads distinctly inside the asphalt
    const leftTopCenter = roadTopLeft + 4.5 * ws;
    const leftBotCenter = roadBotLeft + 12.5 * ws;
    const rightTopCenter = roadTopRight - 4.5 * ws;
    const rightBotCenter = roadBotRight - 12.5 * ws;

    const topHalfW = 1.6 * ws;
    const botHalfW = 5.4 * ws;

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
      ctx.lineWidth = Math.max(1.8, (highContrast ? 4.2 : 3.4) * ws);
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
    const ws = viewportAdapter.worldScale;
    const { horizonY, roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;
    const segPeriod = 84 * ws;
    const dashLen = 40 * ws;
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
        const hw1 = (1.4 + 3.6 * p1) * ws;
        const hw2 = (1.4 + 3.6 * p2) * ws;
        const outlineW = Math.max(1.4, (2.2 + 2.0 * ((p1 + p2) * 0.5)) * ws);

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
        ctx.fillRect(Math.min(x1, x2) - hw2 - 2 * ws, bevelY, hw2 * 2 + 12 * ws, y2 - bevelY + 2 * ws);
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
  routeDeliveries?: number;
  goalDeliveries?: number;
  bonusDeliveries?: number;
  trackRouteGoal?: boolean;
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
  activePerks?: string[];
  synergyDashTimer?: number;
  width?: number;
  topPad?: number;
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
  width?: number;
  topPad?: number;
  summaryY?: number;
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
    const sf = viewportAdapter.scaleFactor;
    const r = Math.min(viewportAdapter.s(7), w * 0.25, h * 0.45);
    const notchY = perfY ?? y + headerHeight;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Hard offset cel drop shadow
    ctx.fillStyle = 'rgba(35, 24, 17, 0.34)';
    ctx.beginPath();
    ctx.roundRect(x + 2.5 * sf, y + 3.5 * sf, w, h, r);
    ctx.fill();

    // Ticket body path with left & right semi-circular tear notches
    const buildTicketPath = () => {
      const notchR = viewportAdapter.s(4);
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
    ctx.fillRect(x, y + h - 5 * sf, w, 5 * sf);

    // Header separator line
    ctx.strokeStyle = this.ticketInk;
    ctx.lineWidth = viewportAdapter.lw(1.6);
    ctx.beginPath();
    ctx.moveTo(x, y + headerHeight);
    ctx.lineTo(x + w, y + headerHeight);
    ctx.stroke();

    // Dashed perforation tear line across ticket stub
    if (perfY !== undefined) {
      ctx.setLineDash([3.5 * sf, 3 * sf]);
      ctx.strokeStyle = 'rgba(35, 24, 17, 0.38)';
      ctx.lineWidth = viewportAdapter.lw(1.2);
      ctx.beginPath();
      ctx.moveTo(x + 5 * sf, perfY);
      ctx.lineTo(x + w - 5 * sf, perfY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // Crisp outer ink outline
    buildTicketPath();
    ctx.strokeStyle = this.ticketInk;
    ctx.lineWidth = viewportAdapter.lw(2.4);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws decorative thermal-label barcode bars directly on Canvas.
   */
  public drawMiniBarcode(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    barH: number,
    color: string,
    scale: number = viewportAdapter.scaleFactor
  ): void {
    const widths = [2, 1, 2.5, 1, 1.5, 2.5, 1, 2];
    ctx.save();
    ctx.fillStyle = color;
    let cx = x;
    for (let i = 0; i < widths.length; i++) {
      const bw = widths[i] * scale;
      ctx.fillRect(cx, y, bw, barH);
      cx += bw + (i % 2 === 0 ? 1.5 : 2.2) * scale;
    }
    ctx.restore();
  }

  public renderDrivingHUD(ctx: CanvasRenderingContext2D, data: DrivingHUDData): void {
    ctx.save();
    const vp = viewportAdapter;
    const sf = vp.scaleFactor;
    const topPad = data.topPad ?? 0;

    // === 1. LEFT LOGISTICS TICKET: COUNTDOWN TIMER + COMBO MULTIPLIER ===
    const lx = vp.stageLeft + vp.s(10);
    const ly = vp.s(10) + topPad;
    const lw = Math.min(vp.s(154), vp.stageW(0.415));
    const lh = vp.s(76);
    const headerH = vp.s(17);
    const perfY = ly + vp.s(49);
    const isUrgent = data.drivingTime < 10;
    const headerCol = data.collisionPenalty.active
      ? '#EF4444'
      : isUrgent && Math.floor(data.animTime * 6) % 2 === 0
      ? '#DC2626'
      : '#FF6B1A';

    this.drawLogisticsTicket(ctx, lx, ly, lw, lh, headerCol, headerH, perfY);

    // Ticket header label + barcode
    ctx.fillStyle = '#FFFDF5';
    ctx.font = `bold ${vp.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, 'EXPRESS · 派送时效', lx + vp.s(7), ly + vp.s(8.5), lw - vp.s(40));
    this.drawMiniBarcode(ctx, lx + lw - vp.s(31), ly + vp.s(4), vp.s(9), 'rgba(255, 253, 245, 0.9)', sf);

    // Countdown Timer Readout
    const noTime = data.drivingTime > 9000;
    const secLeft = Math.ceil(data.drivingTime);
    ctx.fillStyle = isUrgent ? '#DC2626' : this.ticketInk;
    ctx.font = `900 ${vp.font(18, 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, noTime ? '∞' : `${secLeft}s`, lx + vp.s(8), ly + vp.s(32));

    ctx.fillStyle = '#78553A';
    ctx.font = `bold ${vp.font(9, 8)}px sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, noTime ? '不限时' : '剩余时间', lx + lw - vp.s(8), ly + vp.s(28));

    // Compact remaining time bar
    const timeRatio = noTime
      ? 1
      : Math.max(0, Math.min(1, data.drivingTime / Math.max(1, data.maxDrivingTime)));
    const barX = lx + vp.s(48);
    const barY = ly + vp.s(35);
    const barW = Math.max(vp.s(24), lw - vp.s(56));
    const barH = vp.s(5);
    ctx.fillStyle = '#E7DEC8';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, barH * 0.5);
    ctx.fill();
    ctx.fillStyle = isUrgent ? '#EF4444' : '#16A34A';
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(vp.s(4), barW * timeRatio), barH, barH * 0.5);
    ctx.fill();

    // Lower Ticket Stub: Combo Multiplier or Collision Penalty Alert
    if (data.collisionPenalty.active) {
      ctx.fillStyle = '#DC2626';
      ctx.font = `bold ${vp.font(11, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, 
        `⚠ 碰撞惩罚 ${data.collisionPenalty.timer.toFixed(1)}s · ×${data.collisionPenalty.speedMultiplier.toFixed(2)}`,
        lx + lw / 2,
        perfY + vp.s(13.5),
        lw - vp.s(10)
      );
    } else if (data.combo > 0) {
      // Highlight active combo stub in fiery amber stamp
      ctx.fillStyle = '#EA580C';
      ctx.font = `900 ${vp.font(12, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(ctx, `🔥 ${data.combo}连击`, lx + vp.s(8), perfY + vp.s(13.5));

      // Multiplier pill stamp inside ticket stub
      const pillW = vp.s(46);
      const pillH = vp.s(17);
      const pillX = lx + lw - vp.s(8) - pillW;
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = this.ticketInk;
      ctx.lineWidth = vp.lw(1.5);
      ctx.beginPath();
      ctx.roundRect(pillX, perfY + vp.s(4.5), pillW, pillH, vp.s(4));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = this.ticketInk;
      ctx.font = `900 ${vp.font(10, 8)}px sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, `×${data.comboMultiplier.toFixed(1)}倍`, pillX + pillW * 0.5, perfY + vp.s(13.5));
    } else {
      ctx.fillStyle = '#78553A';
      ctx.font = `bold ${vp.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(ctx, '连击倍率', lx + vp.s(8), perfY + vp.s(13.5));

      ctx.fillStyle = '#57534E';
      ctx.font = `bold ${vp.font(11, 9)}px sans-serif`;
      ctx.textAlign = 'right';
      ResourceManager.drawText(ctx, `×${data.comboMultiplier.toFixed(1)}`, lx + lw - vp.s(8), perfY + vp.s(13.5));
    }

    // Compact Weather & Road Traction Logistics Strip directly below Countdown Ticket
    const wy = ly + lh + vp.s(5);
    const wh = vp.s(23);
    const weatherMod = WEATHER_MODIFIERS[data.weather];
    const tractionPct = Math.round(data.roadTraction * 100);
    const isSlipping = tractionPct < 55;
    const weatherIcon =
      data.weather === 'rainy'
        ? '🌧'
        : data.weather === 'snowy'
        ? '❄'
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
      : data.weather === 'snowy'
      ? '#E0F2FE'
      : data.weather === 'gale'
      ? '#CCFBF1'
      : data.weather === 'sandstorm'
      ? '#FDE68A'
      : data.weather === 'dusk'
      ? '#FFEDD5'
      : data.weather === 'rush_hour'
      ? '#EDE9FE'
      : '#FEF3C7';

    this.drawLogisticsTicket(ctx, lx, wy, lw, wh, weatherStripColor, 0);
    ctx.fillStyle = this.ticketInk;
    ctx.font = `bold ${vp.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, `${weatherIcon} ${weatherMod.label}`, lx + vp.s(7), wy + wh * 0.5, lw * 0.52);

    ctx.fillStyle = isSlipping
      ? '#DC2626'
      : data.weather === 'rainy'
      ? '#0369A1'
      : data.weather === 'snowy'
      ? '#0284C7'
      : data.weather === 'gale'
      ? '#0F766E'
      : data.weather === 'sandstorm'
      ? '#92400E'
      : data.weather === 'dusk'
      ? '#C2410C'
      : '#78553A';
    ctx.font = `bold ${vp.font(9.5, 8)}px sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, `抓地 ${tractionPct}%`, lx + lw - vp.s(7), wy + wh * 0.5);

    // === 2. RIGHT LOGISTICS TICKET: CURRENT SCORE / MONEY ===
    const rw = Math.min(vp.s(154), vp.stageW(0.415));
    const rx = vp.stageRight - vp.s(10) - rw;
    const ry = topPad + vp.s(40);
    const rh = vp.s(49);
    const rHeaderH = vp.s(16);
    this.drawLogisticsTicket(ctx, rx, ry, rw, rh, '#FACC15', rHeaderH, ry + rHeaderH);

    ctx.fillStyle = this.ticketInk;
    ctx.font = `bold ${vp.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, 'WAYBILL · 实时营收', rx + vp.s(7), ry + rHeaderH * 0.5, rw - vp.s(40));
    this.drawMiniBarcode(ctx, rx + rw - vp.s(31), ry + vp.s(3.5), vp.s(9), this.ticketInk, sf);

    // Score / Money Readout
    ctx.fillStyle = '#B45309';
    ctx.font = `900 ${vp.font(18, 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, `¥${data.runTotal}`, rx + vp.s(8), ry + vp.s(33), rw * 0.52);

    // Deliveries stamp on right side of money ticket
    const deliveryStamp = `已送 ${data.runDeliveries}/${Math.max(data.totalOrders, data.runDeliveries)}单`;
    ctx.fillStyle = '#15803D';
    ctx.font = `bold ${vp.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(
      ctx,
      deliveryStamp,
      rx + rw - vp.s(8),
      ry + vp.s(33),
      rw * 0.56
    );

    // === 3. SINGLE PAUSE BUTTON ABOVE THE EARNINGS TICKET ===
    const pauseW = vp.s(64);
    const pauseH = vp.s(30);
    const pauseX = vp.stageRight - vp.s(10) - pauseW;
    const pauseY = topPad + vp.s(6);
    spriteManager.drawCelPanel(ctx, pauseX, pauseY, pauseW, pauseH, vp.s(9), '#FFFDF5', '#EADBC0', vp.lw(2.4));
    ctx.fillStyle = this.ticketInk;
    ctx.font = `bold ${vp.font(13, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '⏸ 暂停', pauseX + pauseW * 0.5, pauseY + pauseH * 0.5);

    // Fragile & Fresh mini cargo sticker tags below Pause button
    if (data.fragileDurability > 0 || data.freshMaxTimer > 0) {
      let sy = topPad + vp.s(95);
      const stickerW = vp.s(96);
      const stickerH = vp.s(21);
      const stickerX = vp.stageRight - vp.s(10) - stickerW;
      if (data.fragileDurability > 0) {
        this.drawLogisticsTicket(ctx, stickerX, sy, stickerW, stickerH, '#FFE4E6', 0);
        ctx.fillStyle = '#BE123C';
        ctx.font = `bold ${vp.font(10, 8.5)}px sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, `🎂 易碎 ${'♥'.repeat(data.fragileDurability)}`, stickerX + stickerW * 0.5, sy + stickerH * 0.52);
        sy += vp.s(25);
      }
      if (data.freshTimer > 0) {
        this.drawLogisticsTicket(ctx, stickerX, sy, stickerW, stickerH, '#E0F2FE', 0);
        ctx.fillStyle = '#0369A1';
        ctx.font = `bold ${vp.font(10, 8.5)}px sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, `🧋 保鲜 ${data.freshTimer.toFixed(0)}s`, stickerX + stickerW * 0.5, sy + stickerH * 0.52);
        sy += vp.s(25);
      }
      if (data.synergyDashTimer && data.synergyDashTimer > 0) {
        this.drawLogisticsTicket(ctx, stickerX, sy, stickerW, stickerH, '#BAE6FD', 0);
        ctx.fillStyle = '#0284C7';
        ctx.font = `900 ${vp.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, `⚡ 氮气 ${data.synergyDashTimer.toFixed(1)}s`, stickerX + stickerW * 0.5, sy + stickerH * 0.52);
        sy += vp.s(24);
      }
      if (data.activePerks && data.activePerks.length > 0) {
        const shownPerks = data.activePerks.slice(0, 3);
        for (const perk of shownPerks) {
          this.drawLogisticsTicket(ctx, stickerX, sy, stickerW, vp.s(19), '#FEF9C3', 0);
          ctx.fillStyle = '#854D0E';
          ctx.font = `bold ${vp.font(9, 7.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ResourceManager.drawText(ctx, perk, stickerX + stickerW * 0.5, sy + vp.s(9.8), stickerW - vp.s(8));
          sy += vp.s(22);
        }
      }
    } else if ((data.synergyDashTimer && data.synergyDashTimer > 0) || (data.activePerks && data.activePerks.length > 0)) {
      let sy = topPad + vp.s(95);
      const stickerW = vp.s(96);
      const stickerX = vp.stageRight - vp.s(10) - stickerW;
      if (data.synergyDashTimer && data.synergyDashTimer > 0) {
        this.drawLogisticsTicket(ctx, stickerX, sy, stickerW, vp.s(21), '#BAE6FD', 0);
        ctx.fillStyle = '#0284C7';
        ctx.font = `900 ${vp.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, `⚡ 氮气 ${data.synergyDashTimer.toFixed(1)}s`, stickerX + stickerW * 0.5, sy + vp.s(10.8));
        sy += vp.s(24);
      }
      if (data.activePerks && data.activePerks.length > 0) {
        const shownPerks = data.activePerks.slice(0, 3);
        for (const perk of shownPerks) {
          this.drawLogisticsTicket(ctx, stickerX, sy, stickerW, vp.s(19), '#FEF9C3', 0);
          ctx.fillStyle = '#854D0E';
          ctx.font = `bold ${vp.font(9, 7.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ResourceManager.drawText(ctx, perk, stickerX + stickerW * 0.5, sy + vp.s(9.8), stickerW - vp.s(8));
          sy += vp.s(22);
        }
      }
    }

    ctx.restore();
  }

  public renderPackingHUD(ctx: CanvasRenderingContext2D, data: PackingHUDData): void {
    ctx.save();
    ctx.textBaseline = 'middle';
    const vp = viewportAdapter;
    const topPad = data.topPad ?? 0;

    // Top-center compact packing waybill ticket (clears back button & strap button)
    const tx = vp.stageLeft + vp.s(60);
    const ty = topPad + vp.s(11);
    const tw = Math.max(vp.s(150), vp.stageWidth - vp.s(182));
    const th = vp.s(46);
    const headerH = vp.s(15);
    const noLimit = data.packingTime < 0;
    const isUrgent = !noLimit && data.packingTime < 6;
    this.drawLogisticsTicket(ctx, tx, ty, tw, th, isUrgent ? '#EF4444' : '#FF6B1A', headerH, ty + headerH);

    ctx.fillStyle = '#FFFDF5';
    ctx.font = `bold ${vp.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, 'PACKING ORDER · 装车工单', tx + vp.s(8), ty + headerH * 0.5, tw - vp.s(16));

    ctx.fillStyle = this.ticketInk;
    ctx.font = `bold ${vp.font(13, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '这单真装不下了', tx + vp.s(8), ty + vp.s(31), tw - vp.s(54));

    ctx.fillStyle = isUrgent ? '#DC2626' : '#B45309';
    ctx.font = `900 ${vp.font(13, 10)}px sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, noLimit ? '∞' : `${data.packingTime.toFixed(1)}s`, tx + tw - vp.s(8), ty + vp.s(31));

    // Mid-screen waybill summary strip above waiting tray
    if (data.showSummary === false) {
      ctx.restore();
      return;
    }
    const sx = vp.stageX(0.064);
    const sy = data.summaryY ?? vp.safeY(0.65);
    const sw = vp.stageW(0.872);
    const sh = vp.s(24);
    this.drawLogisticsTicket(ctx, sx, sy, sw, sh, '#FDE68A', 0);
    ctx.fillStyle = this.ticketInk;
    ctx.font = `bold ${vp.font(11, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, `${data.capacityLabel ?? '余格'} ${data.freeCells}/${data.totalCells}`, sx + vp.s(12), sy + sh * 0.5);

    ctx.fillStyle = '#B45309';
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, 
      data.synergyPairs > 0
        ? `顺路连击×${data.synergyPairs} (+${Math.round(data.synergyPairs * data.colorBonusRate * 100)}%)`
        : '同色贴靠可触发顺路加成',
      sx + sw * 0.5,
      sy + sh * 0.5,
      sw * 0.48
    );

    ctx.fillStyle = '#15803D';
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, `预估 ¥${data.totalEstimate}`, sx + sw - vp.s(12), sy + sh * 0.5);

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
  public horizonY = 132;
  public roadHeight = 667;
  public roadWidth = 375;
  public readonly pool: ObjectPool<ObstacleInstance>;
  /** Optional deterministic RNG for daily challenge obstacle layout. */
  public rng: () => number = Math.random;

  private spawnTimer: number = 0.4;
  private currentDynamicInterval: number = 0.85;
  private elapsedTime: number = 0;
  private safeGraceTimer: number = 0;

  public setViewport(width: number, height: number, horizonY: number = 132): void {
    this.roadWidth = width;
    this.roadHeight = height;
    this.horizonY = horizonY;
  }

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
        : weather === 'snowy'
        ? 0.92
        : weather === 'sandstorm'
        ? 0.9
        : weather === 'gale'
        ? 0.92
        : 1.0;
    const safeSpeed = Math.max(85, speed);
    return Math.max(0.34, (baseSpacingPx * weatherMult) / safeSpeed);
  }

  public getPerspectiveTransform(obs: ObstacleInstance, _canvasWidth: number = this.roadWidth) {
    const t = Math.max(0, Math.min(1.18, (obs.y - this.horizonY) / Math.max(1, this.roadHeight - this.horizonY)));
    const ws = viewportAdapter.worldScale;
    const scale = (0.34 + 0.78 * t) * ws;

    const rb = viewportAdapter.worldRoadBounds(this.horizonY);
    const roadLeft = rb.topLeft + (rb.botLeft - rb.topLeft) * t;
    const roadRight = rb.topRight + (rb.botRight - rb.topRight) * t;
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

  private pickFairLane(protectedLane?: LanePosition | null, reservedLanes?: LanePosition[]): LanePosition {
    const ws = viewportAdapter.worldScale;
    const blockedNearHorizon = new Set<LanePosition>();
    this.pool.forEachActive((obs) => {
      if (obs.y < this.horizonY + 115 * ws) {
        blockedNearHorizon.add(obs.lane);
      }
    });
    if (protectedLane !== undefined && protectedLane !== null) {
      blockedNearHorizon.add(protectedLane);
    }
    if (reservedLanes && reservedLanes.length > 0) {
      for (const rl of reservedLanes) {
        blockedNearHorizon.add(rl);
      }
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
      // Ensure basic road obstacles have healthy minimum weights if missing
      if (w.cone === undefined || w.cone === 0) w.cone = 0.18;
      if (w.speed_bump === undefined || w.speed_bump === 0) w.speed_bump = 0.22;
      if (w.puddle === undefined || w.puddle === 0) w.puddle = 0.16;

      if (weather === 'rainy') w.puddle *= 1.9;
      else if (weather === 'snowy') {
        w.speed_bump *= 1.3;
        w.puddle *= 1.25;
      } else if (weather === 'sandstorm') w.cone *= 1.35;
      else if (weather === 'dusk') w.pedestrian *= 1.3;

      const entries = (Object.keys(w) as ObstacleKind[]).filter((k) => (w[k] ?? 0) > 0);
      const total = entries.reduce((sum, k) => sum + (w[k] ?? 0), 0);
      if (total > 0) {
        let roll = this.rng() * total;
        for (const k of entries) {
          roll -= w[k] ?? 0;
          if (roll <= 0) return k;
        }
        return entries[entries.length - 1];
      }
    }

    const r = this.rng();
    if (weather === 'rainy') {
      if (r < 0.16) return 'pedestrian';
      if (r < 0.30) return 'dog';
      if (r < 0.46) return 'speed_bump';
      if (r < 0.62) return 'cone';
      return 'puddle';
    }
    if (weather === 'snowy') {
      if (r < 0.22) return 'pedestrian';
      if (r < 0.38) return 'dog';
      if (r < 0.60) return 'speed_bump';
      if (r < 0.80) return 'cone';
      return 'puddle';
    }
    if (weather === 'sandstorm') {
      if (r < 0.22) return 'pedestrian';
      if (r < 0.42) return 'dog';
      if (r < 0.68) return 'cone';
      if (r < 0.84) return 'speed_bump';
      return 'puddle';
    }
    if (weather === 'dusk') {
      if (r < 0.28) return 'pedestrian';
      if (r < 0.48) return 'dog';
      if (r < 0.66) return 'speed_bump';
      if (r < 0.82) return 'slow_cart';
      return 'puddle';
    }
    if (r < 0.22) return 'pedestrian';
    if (r < 0.42) return 'cone';
    if (r < 0.58) return 'dog';
    if (r < 0.74) return 'speed_bump';
    if (r < 0.88) return 'slow_cart';
    return 'puddle';
  }

  public spawnObstacle(
    yStart: number,
    forceType?: ObstacleKind,
    forceLane?: LanePosition,
    weather: WeatherType = 'sunny',
    traffic?: LevelTrafficProfile,
    protectedLane?: LanePosition | null,
    reservedLanes?: LanePosition[]
  ): ObstacleInstance {
    const obs = this.pool.acquire();
    const lane = forceLane !== undefined ? forceLane : this.pickFairLane(protectedLane, reservedLanes);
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
    const ws = viewportAdapter.worldScale;
    const effects: { x: number; y: number; isDog: boolean }[] = [];
    this.pool.forEachActive((obs) => {
      if (
        !obs.cleared &&
        (obs.type === 'pedestrian' || obs.type === 'dog' || obs.type === 'dock_worker' || obs.type === 'station_crowd') &&
        obs.y > this.horizonY + 18 * ws &&
        obs.y < playerY + 12 * ws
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
    protectedLane?: LanePosition | null,
    reservedLanes?: LanePosition[]
  ): void {
    this.elapsedTime += dt;

    // Dynamically recompute spawn frequency from current runner speed + level pacing
    this.currentDynamicInterval = this.getDynamicSpawnInterval(speed, phase, weather, traffic?.spacingMult ?? 1.0);
    const ws = viewportAdapter.worldScale;
    if (this.safeGraceTimer > 0) {
      this.safeGraceTimer = Math.max(0, this.safeGraceTimer - dt);
    } else {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const jitter = 0.85 + this.rng() * 0.34;
        const first = this.spawnObstacle(this.horizonY + 8 * ws, undefined, undefined, weather, traffic, protectedLane, reservedLanes);

        // Composite road formation: pair two hazards across separate lanes while strictly leaving >=1 free passable escape lane!
        const compositeOdds = traffic?.compositeChance ?? 0.12;
        if (compositeOdds > 0 && this.rng() < compositeOdds) {
          const allLanes: LanePosition[] = [-1, 0, 1];
          const nearLanes = new Set<LanePosition>([first.lane]);
          this.pool.forEachActive((o) => {
            if (o.y < this.horizonY + 125 * ws) nearLanes.add(o.lane);
          });
          if (protectedLane !== undefined && protectedLane !== null) {
            nearLanes.add(protectedLane);
          }
          if (reservedLanes && reservedLanes.length > 0) {
            for (const rl of reservedLanes) nearLanes.add(rl);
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
              this.spawnObstacle(
                this.horizonY + 18 * ws,
                companionType,
                secondLane,
                weather,
                traffic,
                protectedLane,
                reservedLanes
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
      const depthT = Math.max(0, (obs.y - this.horizonY) / Math.max(1, this.roadHeight - this.horizonY));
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

      if (obs.y > this.roadHeight + 58 * ws) {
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
          ResourceManager.drawText(ctx, '鸣笛让路', 0, -44);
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
          ResourceManager.drawText(ctx, '小狗汪!', 0, -35);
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
        ResourceManager.drawStrokeText(ctx, '减速带', 0, -14);
        ResourceManager.drawText(ctx, '减速带', 0, -14);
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
          ResourceManager.drawStrokeText(ctx, '施工围挡', 0, -28);
          ResourceManager.drawText(ctx, '施工围挡', 0, -28);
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
          ResourceManager.drawText(ctx, '慢车绕行', 0, -41);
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
        ResourceManager.drawText(ctx, '鲜鱼', 0, 3);
        ctx.restore();
        spriteManager.drawCelPanel(ctx, -26, -52, 52, 16, 8, '#CCFBF1', '#0F766E', 2.0);
        ctx.fillStyle = '#0F766E';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, '鱼车抢道', 0, -41);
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
        ResourceManager.drawText(ctx, '行李车', 0, -43);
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
        ResourceManager.drawText(ctx, '列车进站', 0, -2);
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
        ResourceManager.drawText(ctx, '码头工人', 0, -45);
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
        ResourceManager.drawText(ctx, '站台人流', 0, -51);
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
  public horizonY = 132;
  public roadHeight = 667;
  public roadWidth = 375;
  public playerY = 482;
  private cooldown: number = 8.0;
  private elapsed: number = 0;
  private lastKindIndex: number = -1;

  public setViewport(width: number, height: number, horizonY: number = 132, playerY: number = 482): void {
    this.roadWidth = width;
    this.roadHeight = height;
    this.horizonY = horizonY;
    this.playerY = playerY;
  }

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

  public getPerspectiveAt(laneFloat: number, y: number, _canvasWidth: number = this.roadWidth) {
    const t = Math.max(0, Math.min(1.18, (y - this.horizonY) / Math.max(1, this.roadHeight - this.horizonY)));
    const scale = (0.34 + 0.78 * t) * viewportAdapter.worldScale;
    const rb = viewportAdapter.worldRoadBounds(this.horizonY);
    const roadLeft = rb.topLeft + (rb.botLeft - rb.topLeft) * t;
    const roadRight = rb.topRight + (rb.botRight - rb.topRight) * t;
    const laneWidth = (roadRight - roadLeft) / 3;
    const laneIdx = laneFloat + 1; // 0..2
    const x = roadLeft + laneWidth * (laneIdx + 0.5);
    return { x, y, scale, t, laneWidth };
  }

  private spawnEvent(playerLane: LanePosition, levelCfg: LevelConfig): void {
    const kinds = levelCfg.suddenEvent.allowedKinds;
    if (kinds.length === 0) return;

    const ws = viewportAdapter.worldScale;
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
      this.event.y = this.horizonY + 113 * ws;
      this.event.fallHeight = 205 * ws;
    } else if (kind === 'darting_pet') {
      const dir: -1 | 1 = playerLane > 0 ? -1 : playerLane < 0 ? 1 : Math.random() < 0.5 ? 1 : -1;
      this.event.petDir = dir;
      this.event.petLaneFloat = -1.28 * dir;
      this.event.petKind = Math.random() < 0.55 ? 'cat' : 'corgi';
      this.event.y = this.horizonY + 146 * ws;
      this.event.fallHeight = 0;
    } else {
      // Temporary traffic control blocks 2 lanes (including current lane) and leaves 1 clearly open!
      const allLanes: LanePosition[] = [-1, 0, 1];
      const candidates = allLanes.filter((l) => l !== playerLane);
      const openLane = candidates[Math.floor(Math.random() * candidates.length)];
      this.event.openLane = openLane;
      this.event.blockedLanes = allLanes.filter((l) => l !== openLane);
      this.event.y = this.horizonY + 68 * ws;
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

    const depthT = Math.max(0, (this.event.y - this.horizonY) / Math.max(1, this.roadHeight - this.horizonY));
    const depthFactor = 0.48 + 1.15 * depthT;

    if (this.event.phase === 'warning') {
      this.event.warningTimer = Math.max(0, this.event.warningTimer - dt);
      // Slight gentle advance during telegraph so perspective remains alive
      this.event.y += speed * 0.2 * depthFactor * dt;

      if (this.event.kind === 'dropped_box') {
        const ratio = this.event.warningTimer / Math.max(0.05, this.event.warningDuration);
        this.event.fallHeight = 205 * viewportAdapter.worldScale * (ratio * ratio);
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
    if (this.event.y > this.playerY + 30 * viewportAdapter.worldScale || petCrossedOffRoad) {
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
      ResourceManager.drawText(ctx, '!', 0, 2);
      ctx.restore();

      if (!landed) {
        spriteManager.drawCelPanel(ctx, -28, -36, 56, 17, 8, '#FEE2E2', '#DC2626', 2.0);
        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '⚠ 货箱掉落', 0, -27.5);
      } else {
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 3;
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ResourceManager.drawStrokeText(ctx, '掉落货箱', 0, -34);
        ResourceManager.drawText(ctx, '掉落货箱', 0, -34);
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
      ResourceManager.drawText(ctx, this.event.petKind === 'cat' ? '🐱 橘猫横穿' : '🐶 柯基横穿', 0, -36);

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
    ResourceManager.drawStrokeText(ctx, '✅ 通行', 0, 0);
    ResourceManager.drawText(ctx, '✅ 通行', 0, 0);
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
        ResourceManager.drawStrokeText(ctx, '🚧 管制', 0, -37);
        ResourceManager.drawText(ctx, '🚧 管制', 0, -37);
      }
      ctx.restore();
    }
  }

  public renderAlertBanner(ctx: CanvasRenderingContext2D, width: number = this.roadWidth, topY: number = 114): void {
    if (!this.event.active) return;
    if (this.event.phase === 'active' && this.event.activeElapsed > 0.75) return;

    const vp = viewportAdapter;
    const flash = Math.floor(this.elapsed * 12) % 2 === 0;
    const isWarn = this.event.phase === 'warning';
    const laneNames: Record<LanePosition, string> = { [-1]: '左道', [0]: '中道', [1]: '右道' };
    const bx = vp.stageX(0.048);
    const bw = vp.stageW(0.904);
    const bh = vp.s(28);
    const barPad = vp.s(14);
    const barH = vp.s(3);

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
    spriteManager.drawCelPanel(ctx, bx, topY, bw, bh, vp.s(12), bg, border, vp.lw(2.2));

    ctx.fillStyle = '#B91C1C';
    ctx.font = `bold ${vp.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, title, bx + bw * 0.5, topY + vp.s(12), bw - vp.s(17));

    if (isWarn) {
      const ratio = Math.max(0, Math.min(1, this.event.warningTimer / Math.max(0.05, this.event.warningDuration)));
      const trackW = Math.max(vp.s(40), bw - barPad * 2);
      ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
      ctx.fillRect(bx + barPad, topY + bh - barH - vp.s(2), trackW, barH);
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(bx + barPad, topY + bh - barH - vp.s(2), trackW * ratio, barH);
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

interface WeatherSnowflake {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  alpha: number;
  depth: number;
}

/**
 * Dynamic Atmospheric WeatherEffectLayer for Old Street & Night Market / CBD runs.
 * Renders rain overlays + screen-space splatter ripples + optical mist blur + thunder,
 * snowstorm blizzard fog curtain + visibility vignette + layered falling snowflakes,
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
  private readonly snowflakes: WeatherSnowflake[] = [];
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
    for (let i = 0; i < 68; i++) {
      this.snowflakes.push({
        x: (i * 53) % 410,
        y: (i * 79) % 690,
        r: 1.8 + (i % 4) * 0.95,
        vx: -14 + (i % 5) * 7,
        vy: 82 + (i % 5) * 24,
        phase: i * 0.63,
        alpha: 0.45 + (i % 4) * 0.14,
        depth: i % 3 === 0 ? 1.15 : i % 3 === 1 ? 0.85 : 0.58,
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
    const snowColors = ['#FFFFFF', '#E0F2FE', '#BAE6FD', '#F1F5F9'];
    const dayColors = ['#FFF8DC', '#FDE68A', '#FDBA74'];
    const palette =
      weather === 'snowy'
        ? snowColors
        : weather === 'sandstorm'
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
          : weather === 'snowy'
          ? -24 - (i % 4) * 10
          : weather === 'rush_hour'
          ? -38 - (i % 4) * 14
          : -14 - (i % 3) * 8;
      m.vy =
        weather === 'rainy'
          ? 40 + (i % 3) * 15
          : weather === 'snowy'
          ? 34 + (i % 3) * 12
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
    if (weather === 'snowy') {
      return this.windGust * 28 * canyonMult * blend;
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
    if (phase === 'phase2' && (weather === 'rainy' || weather === 'snowy' || weather === 'sandstorm')) {
      traction -= 0.04;
    }
    if (wetSlipTimer > 0) {
      traction -= 0.24 * Math.min(1, wetSlipTimer);
    }
    return Math.max(0.32, Math.min(1.0, traction));
  }

  public update(
    dt: number,
    speed: number,
    phase: DistrictPhase,
    weather: WeatherType,
    width: number = 375,
    height: number = 667,
    horizonY: number = 132
  ): void {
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
        : weather === 'snowy'
        ? 0.95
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

    const ws = viewportAdapter.worldScale;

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
        if (d.y > height + 18 * ws) {
          d.y = -20 * ws - (d.x % (25 * ws));
          d.x = Math.random() * (width + 40 * ws);
        }
        if (d.x < -30 * ws) d.x += width + 55 * ws;
        else if (d.x > width + 30 * ws) d.x -= width + 55 * ws;
      }

      for (let i = 0; i < this.lensDrops.length; i++) {
        const ld = this.lensDrops[i];
        ld.y += ld.vy * (0.85 + speedRatio * 0.25) * dt;
        if (ld.y > height - 37 * ws) {
          ld.y = Math.min(height * 0.4, 75 * ws + Math.random() * 110 * ws);
          ld.x =
            i % 3 === 2
              ? width * 0.2 + Math.random() * width * 0.6
              : Math.random() < 0.5
              ? 10 * ws + Math.random() * 52 * ws
              : width - 62 * ws + Math.random() * 52 * ws;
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
              ? 16 * ws + Math.random() * 82 * ws
              : width - 98 * ws + Math.random() * 82 * ws
            : width * 0.24 + Math.random() * width * 0.52;
          slot.y = onEdge
            ? 95 * ws + Math.random() * Math.max(120, height - 220 * ws)
            : 90 * ws + Math.random() * Math.max(80, height * 0.26);
          slot.maxLife = 0.45 + Math.random() * 0.28;
          slot.life = slot.maxLife;
          slot.maxRadius = (11 + Math.random() * 10) * ws;
          slot.seed = Math.random() * Math.PI * 2;
          slot.slideVy = (16 + Math.random() * 18) * ws;
        }
      }

      this.splashTimer -= dt;
      if (this.splashTimer <= 0) {
        this.splashTimer = 0.03;
        const slot = this.splashes.find((s) => !s.active);
        if (slot) {
          const rb = viewportAdapter.worldRoadBounds(horizonY);
          const spanY = Math.max(60, height - horizonY - 45 * ws);
          const sy = horizonY + 20 * ws + Math.random() * spanY;
          const t = (sy - horizonY) / Math.max(1, height - horizonY);
          const halfW = rb.topHalf + (rb.botHalf - rb.topHalf) * t;
          slot.active = true;
          slot.x = width * 0.5 + (Math.random() * 2 - 1) * Math.max(8, halfW - 8 * ws);
          slot.y = sy;
          slot.maxLife = 0.28 + Math.random() * 0.14;
          slot.life = slot.maxLife;
          slot.maxRadius = (4 + 7 * t) * ws;
        }
      }

      for (const s of this.splashes) {
        if (!s.active) continue;
        s.y += speed * 0.92 * dt;
        s.life -= dt;
        if (s.life <= 0 || s.y > height + 8 * ws) {
          s.active = false;
        }
      }
    }

    if (weather === 'snowy') {
      for (const sf of this.snowflakes) {
        const flutter = Math.sin(this.elapsedTime * 2.6 + sf.phase) * 26 * sf.depth;
        sf.x += (sf.vx + lateralWind * 1.75 * sf.depth + flutter) * dt;
        sf.y += (sf.vy * sf.depth * (0.72 + speedRatio * 0.42)) * dt;
        if (sf.y > height + 16 * ws) {
          sf.y = -12 * ws - Math.random() * 24 * ws;
          sf.x = Math.random() * (width + 40 * ws) - 20 * ws;
        }
        if (sf.x < -28 * ws) sf.x += width + 48 * ws;
        else if (sf.x > width + 28 * ws) sf.x -= width + 48 * ws;
      }
    }

    if (weather === 'sandstorm') {
      const windSign = Math.sign(lateralWind) || 1;
      for (const sc of this.sandClouds) {
        sc.x += windSign * (72 + Math.abs(lateralWind) * 1.45) * sc.speedMult * dt;
        if (sc.x < -sc.rx * ws - 40 * ws) sc.x = width + 40 * ws + sc.rx * ws;
        else if (sc.x > width + 40 * ws + sc.rx * ws) sc.x = -sc.rx * ws - 40 * ws;
      }

      // Fine sand-grit lens impact flicks across screen glass
      this.splatterTimer -= dt * speedRatio;
      if (this.splatterTimer <= 0) {
        this.splatterTimer = 0.09 + Math.random() * 0.11;
        const slot = this.screenSplatters.find((s) => !s.active);
        if (slot) {
          slot.active = true;
          slot.isSand = true;
          slot.x = 18 * ws + Math.random() * Math.max(100, width - 36 * ws);
          slot.y = 85 * ws + Math.random() * Math.max(120, height - 210 * ws);
          slot.maxLife = 0.24 + Math.random() * 0.16;
          slot.life = slot.maxLife;
          slot.maxRadius = (7 + Math.random() * 7) * ws;
          slot.seed = Math.random() * Math.PI * 2;
          slot.slideVy = 6 * ws;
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
        if (lf.x < -20 * ws) lf.x = width + 20 * ws;
        else if (lf.x > width + 20 * ws) lf.x = -20 * ws;
        if (lf.y > height + 13 * ws) {
          lf.y = horizonY - 12 * ws + Math.random() * 40 * ws;
          lf.x = Math.random() * width;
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
      if (w.y > height + 23 * ws) {
        w.y = horizonY - 17 * ws + Math.random() * 40 * ws;
        w.x = Math.random() * width;
      }
      if (w.x < -40 * ws) w.x += width + 45 * ws;
      else if (w.x > width + 40 * ws) w.x -= width + 45 * ws;
    }

    // Floating dusk dust motes, night-market embers, & swirling sandstorm dust grains
    for (const m of this.motes) {
      const windMult = weather === 'sandstorm' ? 2.4 : 1.1;
      m.x += (m.vx + lateralWind * windMult + Math.sin(this.elapsedTime * 2.4 + m.phase) * 14) * dt;
      m.y += m.vy * speedRatio * dt;
      if (m.y > height + 13 * ws) {
        m.y = 45 * ws + Math.random() * 60 * ws;
        m.x = Math.random() * width;
      }
      if (m.x < -20 * ws) m.x += width + 25 * ws;
      else if (m.x > width + 20 * ws) m.x -= width + 25 * ws;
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
    const ws = viewportAdapter.worldScale;
    const horizonY = bounds.horizonY;
    const rb = viewportAdapter.worldRoadBounds(horizonY);
    const { roadTopLeft, roadTopRight, roadBotLeft, roadBotRight } = bounds;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(roadTopLeft, horizonY);
    ctx.lineTo(roadTopRight, horizonY);
    ctx.lineTo(roadBotRight, height);
    ctx.lineTo(roadBotLeft, height);
    ctx.closePath();
    ctx.clip();

    if (isNight) {
      const neonH = 185 * ws;
      const neonBounce = ctx.createLinearGradient(0, horizonY, 0, horizonY + neonH);
      neonBounce.addColorStop(
        0,
        weather === 'rainy'
          ? 'rgba(56, 189, 248, 0.24)'
          : weather === 'snowy'
          ? 'rgba(186, 230, 253, 0.22)'
          : weather === 'sandstorm'
          ? 'rgba(217, 119, 6, 0.22)'
          : 'rgba(251, 146, 60, 0.16)'
      );
      neonBounce.addColorStop(0.55, weather === 'rainy' ? 'rgba(168, 85, 247, 0.12)' : 'rgba(244, 114, 182, 0.05)');
      neonBounce.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = neonBounce;
      ctx.fillRect(0, horizonY, width, 190 * ws);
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
      const loopLen = height - horizonY + 80 * ws;
      ctx.fillStyle = 'rgba(88, 28, 135, 0.11)';
      for (let i = 0; i < 5; i++) {
        const sy = ((i * 120 * ws + scrollY * 0.95) % loopLen) + horizonY - 40 * ws;
        const t = Math.max(0, Math.min(1, (sy - horizonY) / Math.max(1, height - horizonY)));
        const bandH = (14 + t * 28) * ws;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy - 18 * ws);
        ctx.lineTo(width, sy - 18 * ws + bandH);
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
      const loopLen = height - horizonY + 60 * ws;
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.34)';
      ctx.lineWidth = Math.max(1.2, 2.0 * ws);
      for (let i = 0; i < 12; i++) {
        const sy = ((i * 58 * ws + scrollY * 1.15) % loopLen) + horizonY - 20 * ws;
        const t = Math.max(0, Math.min(1, (sy - horizonY) / Math.max(1, height - horizonY)));
        const sx = ((i * 71 * ws + this.elapsedTime * 270 * ws * windSign) % width + width) % width;
        const len = (24 + t * 44) * ws;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + windSign * len, sy + 7 * ws);
        ctx.stroke();
      }
    } else if (weather === 'gale') {
      // Sweeping pale dust/airflow streaks skimming laterally across the asphalt
      const windSign = Math.sign(this.windGust) || 1;
      const loopLen = height - horizonY + 50 * ws;
      ctx.strokeStyle = 'rgba(255, 253, 245, 0.24)';
      ctx.lineWidth = Math.max(1, 1.6 * ws);
      for (let i = 0; i < 8; i++) {
        const sy = ((i * 74 * ws + scrollY * 1.15) % loopLen) + horizonY - 20 * ws;
        const t = Math.max(0, Math.min(1, (sy - horizonY) / Math.max(1, height - horizonY)));
        const sx = ((i * 83 * ws + this.elapsedTime * 210 * ws * windSign) % width + width) % width;
        const len = (18 + t * 34) * ws;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + windSign * len, sy + 6 * ws);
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
      const loopLen = height - horizonY + 60 * ws;
      for (let i = 0; i < 12; i++) {
        const rawY = ((i * 56 * ws + scrollY * 0.95) % loopLen) + horizonY - 20 * ws;
        const t = Math.max(0, Math.min(1, (rawY - horizonY) / Math.max(1, height - horizonY)));
        const halfW = rb.topHalf + (rb.botHalf - rb.topHalf) * t;
        const laneBias = ((i % 5) - 2) * 0.36;
        const sx = width * 0.5 + laneBias * halfW;
        const sw = (3 + (i % 3) * 2) * (0.4 + 0.8 * t) * ws;
        const sh = (16 + (i % 3) * 10) * (0.4 + 0.8 * t) * ws;
        ctx.fillStyle = streakColors[i % streakColors.length];
        ctx.beginPath();
        ctx.roundRect(sx - sw * 0.5, rawY, sw, sh, sw * 0.5);
        ctx.fill();
      }

      ctx.lineWidth = Math.max(1, 1.4 * ws);
      for (const s of this.splashes) {
        if (!s.active) continue;
        const progress = 1 - s.life / s.maxLife;
        const r = Math.max(1.5 * ws, s.maxRadius * progress);
        ctx.strokeStyle = isNight
          ? `rgba(186, 230, 253, ${0.65 * (1 - progress)})`
          : `rgba(241, 245, 249, ${0.6 * (1 - progress)})`;
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, r, r * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (weather === 'snowy') {
      // Frosted icy sheen + snow-dusted road shoulders & wheel tracks
      const frostGrad = ctx.createLinearGradient(0, horizonY, 0, height);
      frostGrad.addColorStop(0, isNight ? 'rgba(226, 232, 240, 0.36)' : 'rgba(248, 250, 252, 0.42)');
      frostGrad.addColorStop(0.55, isNight ? 'rgba(148, 163, 184, 0.18)' : 'rgba(226, 232, 240, 0.22)');
      frostGrad.addColorStop(1, isNight ? 'rgba(100, 116, 139, 0.10)' : 'rgba(241, 245, 249, 0.12)');
      ctx.fillStyle = frostGrad;
      ctx.fillRect(0, horizonY, width, height - horizonY);

      // Snowbanks clinging along left & right curb shoulders
      ctx.fillStyle = isNight ? 'rgba(226, 232, 240, 0.45)' : 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.moveTo(roadTopLeft, horizonY);
      ctx.lineTo(roadTopLeft + 8 * ws, horizonY);
      ctx.lineTo(roadBotLeft + 26 * ws, height);
      ctx.lineTo(roadBotLeft, height);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(roadTopRight, horizonY);
      ctx.lineTo(roadTopRight - 8 * ws, horizonY);
      ctx.lineTo(roadBotRight - 26 * ws, height);
      ctx.lineTo(roadBotRight, height);
      ctx.closePath();
      ctx.fill();

      // Scrolling frost patches across lanes
      const loopLen = height - horizonY + 60 * ws;
      ctx.fillStyle = isNight ? 'rgba(226, 232, 240, 0.16)' : 'rgba(255, 255, 255, 0.26)';
      for (let i = 0; i < 10; i++) {
        const rawY = ((i * 68 * ws + scrollY * 0.95) % loopLen) + horizonY - 20 * ws;
        const t = Math.max(0, Math.min(1, (rawY - horizonY) / Math.max(1, height - horizonY)));
        const halfW = rb.topHalf + (rb.botHalf - rb.topHalf) * t;
        const laneBias = ((i % 3) - 1) * 0.62;
        const sx = width * 0.5 + laneBias * halfW;
        const sw = (12 + (i % 3) * 6) * (0.4 + 0.7 * t) * ws;
        const sh = (18 + (i % 2) * 10) * (0.4 + 0.7 * t) * ws;
        ctx.beginPath();
        ctx.ellipse(sx, rawY, sw, sh, 0, 0, Math.PI * 2);
        ctx.fill();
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
    const vp = viewportAdapter;
    const ws = vp.worldScale;
    ctx.save();

    if (isNight) {
      const hazeH = 134 * ws;
      const haze = ctx.createLinearGradient(0, horizonY - 24 * ws, 0, horizonY + 110 * ws);
      haze.addColorStop(
        0,
        weather === 'rainy'
          ? 'rgba(30, 41, 82, 0.24)'
          : weather === 'snowy'
          ? 'rgba(148, 163, 184, 0.26)'
          : weather === 'sandstorm'
          ? 'rgba(120, 53, 15, 0.24)'
          : 'rgba(88, 28, 135, 0.14)'
      );
      haze.addColorStop(
        0.5,
        weather === 'rainy'
          ? 'rgba(56, 189, 248, 0.08)'
          : weather === 'snowy'
          ? 'rgba(226, 232, 240, 0.14)'
          : 'rgba(251, 146, 60, 0.10)'
      );
      haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, horizonY - 24 * ws, width, hazeH);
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
      const sunY = horizonY - 26 * ws;
      const rayLen = Math.max(320, height - horizonY + 80);
      const rays = [-0.52, -0.22, 0.16, 0.48];
      for (const ang of rays) {
        ctx.save();
        ctx.translate(sunX, sunY);
        ctx.rotate(ang);
        const rayGrad = ctx.createLinearGradient(0, 0, 0, rayLen);
        rayGrad.addColorStop(0, `rgba(254, 240, 138, ${0.22 * glarePulse * blend})`);
        rayGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(-12 * ws, 0);
        ctx.lineTo(12 * ws, 0);
        ctx.lineTo(54 * ws, rayLen);
        ctx.lineTo(-54 * ws, rayLen);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 3. Horizon sunset lens-flare rings (increases visual glare tension)
      ctx.fillStyle = `rgba(254, 240, 138, ${0.16 * glarePulse * blend})`;
      ctx.beginPath();
      ctx.arc(sunX + 26 * ws, sunY + 58 * ws, 16 * ws, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(251, 146, 60, ${0.12 * glarePulse * blend})`;
      ctx.beginPath();
      ctx.arc(sunX - 18 * ws, sunY + 95 * ws, 24 * ws, 0, Math.PI * 2);
      ctx.fill();
    }

    if (weather === 'rainy') {
      // 1. Base storm wash + upper-horizon misty rain-curtain blur (reduces far visual clarity)
      ctx.fillStyle = isNight ? `rgba(15, 23, 42, ${0.20 * blend})` : `rgba(71, 85, 105, ${0.15 * blend})`;
      ctx.fillRect(0, 0, width, height);

      const rainCurtainBlur = ctx.createLinearGradient(0, horizonY - 35 * ws, 0, horizonY + 230 * ws);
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
      ctx.fillRect(0, horizonY - 35 * ws, width, 265 * ws);

      // 2. Peripheral wet-visor optical condensation mask (soft edge blur framing center lane)
      const vigSpan = Math.max(width, height);
      const visorBlur = ctx.createRadialGradient(
        width * 0.5,
        height * 0.56,
        vigSpan * 0.14,
        width * 0.5,
        height * 0.54,
        vigSpan * 0.45
      );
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
      const tiltX = lateralWind * 0.28 - 7 * ws;
      ctx.lineCap = 'round';
      for (const d of this.rainDrops) {
        const alpha = (d.depth > 0.8 ? 0.58 : 0.32) * blend;
        ctx.strokeStyle = isNight
          ? `rgba(186, 230, 253, ${alpha})`
          : `rgba(224, 242, 254, ${alpha + 0.08})`;
        ctx.lineWidth = (d.depth > 0.8 ? 1.85 : 1.15) * ws;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + tiltX * d.depth, d.y + d.len * ws);
        ctx.stroke();
      }

      // 4. Camera-lens screen-space raindrop splatter impacts (expanding ring + radial micro-droplets)
      for (const sp of this.screenSplatters) {
        if (!sp.active || sp.isSand) continue;
        const p = 1 - sp.life / sp.maxLife;
        const fade = (1 - p) * blend;
        const r = 2.5 * ws + sp.maxRadius * (1 - (1 - p) * (1 - p));
        // Outer ripple ring
        ctx.strokeStyle = `rgba(224, 242, 254, ${0.65 * fade})`;
        ctx.lineWidth = Math.max(0.8, (1.5 - p * 0.7) * ws);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.stroke();

        // Inner refractive droplet core
        ctx.fillStyle = `rgba(186, 230, 253, ${0.42 * fade})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, Math.max(1.2 * ws, sp.maxRadius * 0.22 * (1 - p * 0.45)), 0, Math.PI * 2);
        ctx.fill();

        // 5 radial micro-splash streaks
        ctx.strokeStyle = `rgba(240, 249, 255, ${0.58 * fade})`;
        ctx.lineWidth = 1.1 * ws;
        for (let k = 0; k < 5; k++) {
          const ang = sp.seed + (Math.PI * 2 * k) / 5;
          const innerR = r * 0.68;
          const outerR = r + 3.2 * ws * (1 - p * 0.5);
          ctx.beginPath();
          ctx.moveTo(sp.x + Math.cos(ang) * innerR, sp.y + Math.sin(ang) * innerR);
          ctx.lineTo(sp.x + Math.cos(ang) * outerR, sp.y + Math.sin(ang) * outerR);
          ctx.stroke();
        }
      }

      // 5. Glossy water beads clinging & sliding down the camera lens
      for (const ld of this.lensDrops) {
        const ldr = ld.r * ws;
        ctx.fillStyle = `rgba(224, 242, 254, ${ld.alpha * blend})`;
        ctx.strokeStyle = `rgba(56, 189, 248, ${ld.alpha * 0.85 * blend})`;
        ctx.lineWidth = Math.max(0.8, ws);
        ctx.beginPath();
        ctx.ellipse(ld.x, ld.y, ldr, ldr * 1.32, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = `rgba(255, 255, 255, ${ld.alpha * 0.9 * blend})`;
        ctx.beginPath();
        ctx.arc(ld.x - ldr * 0.28, ld.y - ldr * 0.35, Math.max(0.7, ldr * 0.28), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (weather === 'snowy') {
      // 1. Crisp winter blizzard atmospheric tint
      ctx.fillStyle = isNight ? `rgba(30, 41, 59, ${0.2 * blend})` : `rgba(226, 232, 240, ${0.18 * blend})`;
      ctx.fillRect(0, 0, width, height);

      // 2. Dense Blizzard Horizon Fog Curtain (explicitly restricts distant visibility)
      const fogDepth = 290 * ws;
      const blizzardPulse = 0.9 + 0.1 * Math.sin(this.elapsedTime * 1.45);
      const snowFog = ctx.createLinearGradient(0, horizonY - 40 * ws, 0, horizonY + fogDepth);
      snowFog.addColorStop(
        0,
        isNight
          ? `rgba(203, 213, 225, ${0.72 * blizzardPulse * blend})`
          : `rgba(248, 250, 252, ${0.84 * blizzardPulse * blend})`
      );
      snowFog.addColorStop(
        0.38,
        isNight
          ? `rgba(148, 163, 184, ${0.46 * blizzardPulse * blend})`
          : `rgba(241, 245, 249, ${0.56 * blizzardPulse * blend})`
      );
      snowFog.addColorStop(
        0.72,
        isNight
          ? `rgba(148, 163, 184, ${0.18 * blend})`
          : `rgba(226, 232, 240, ${0.22 * blend})`
      );
      snowFog.addColorStop(1, 'rgba(241, 245, 249, 0)');
      ctx.fillStyle = snowFog;
      ctx.fillRect(0, horizonY - 40 * ws, width, fogDepth + 40 * ws);

      // 3. Peripheral Frost & Snow-Blindness Vignette narrowing rider sightline
      const vigSpan = Math.max(width, height);
      const snowVig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.62,
        vigSpan * 0.125,
        width * 0.5,
        height * 0.58,
        vigSpan * 0.42
      );
      snowVig.addColorStop(0, 'rgba(241, 245, 249, 0)');
      snowVig.addColorStop(
        0.62,
        isNight ? `rgba(148, 163, 184, ${0.20 * blend})` : `rgba(226, 232, 240, ${0.26 * blend})`
      );
      snowVig.addColorStop(
        1,
        isNight ? `rgba(203, 213, 225, ${0.46 * blend})` : `rgba(248, 250, 252, ${0.56 * blend})`
      );
      ctx.fillStyle = snowVig;
      ctx.fillRect(0, 0, width, height);

      // 4. Layered tumbling snowflakes
      for (const sf of this.snowflakes) {
        const a = sf.alpha * blend;
        const r = sf.r * ws * (0.85 + sf.depth * 0.2);
        ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
        ctx.beginPath();
        ctx.arc(sf.x, sf.y, r, 0, Math.PI * 2);
        ctx.fill();
        if (sf.depth > 1.0) {
          ctx.fillStyle = `rgba(224, 242, 254, ${a * 0.7})`;
          ctx.beginPath();
          ctx.arc(sf.x, sf.y, r * 1.45, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Subtle low-visibility warning cue along screen edge
      const cueAlpha = (0.72 + 0.24 * Math.sin(this.elapsedTime * 3.4)) * blend;
      ctx.save();
      ctx.globalAlpha = cueAlpha;
      const bw = vp.s(112);
      const bh = vp.s(22);
      const bx = vp.stageRight - vp.s(14) - bw;
      const by = Math.round(height * 0.42);
      ctx.fillStyle = 'rgba(2, 132, 199, 0.84)';
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = vp.lw(1.5);
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, bh * 0.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold ${vp.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '❄ 风雪遮目 · 视野受限', bx + bw * 0.5, by + bh * 0.5, bw - vp.s(10));
      ctx.restore();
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
        const cy = sc.y * ws + Math.sin(this.elapsedTime * 1.2 + sc.phase) * 8 * ws;
        const rx = sc.rx * ws;
        const ry = sc.ry * ws;
        const cg = ctx.createRadialGradient(sc.x, cy, ry * 0.2, sc.x, cy, rx);
        cg.addColorStop(0, `rgba(253, 230, 138, ${sc.alpha * pulse * blend})`);
        cg.addColorStop(0.55, `rgba(217, 119, 6, ${sc.alpha * 0.72 * pulse * blend})`);
        cg.addColorStop(1, 'rgba(217, 119, 6, 0)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(sc.x, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Swirling sand-grit lens impact ticks on screen glass
      for (const sp of this.screenSplatters) {
        if (!sp.active || !sp.isSand) continue;
        const p = 1 - sp.life / sp.maxLife;
        const fade = (1 - p) * blend;
        ctx.strokeStyle = `rgba(254, 243, 199, ${0.52 * fade})`;
        ctx.lineWidth = Math.max(1, 1.2 * ws);
        const ang = sp.seed * 0.4 + Math.atan2(6, Math.sign(lateralWind || 1) * 18);
        const len = sp.maxRadius * (0.6 + p * 0.8);
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(sp.x + Math.cos(ang) * len, sp.y + Math.sin(ang) * len);
        ctx.stroke();
        ctx.fillStyle = `rgba(180, 83, 9, ${0.65 * fade})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 1.5 * ws, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Peripheral sandy occlusion vignette narrowing visual focus
      const vigSpan = Math.max(width, height);
      const sandVig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.58,
        vigSpan * 0.145,
        width * 0.5,
        height * 0.54,
        vigSpan * 0.44
      );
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
      weather === 'snowy' ||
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
          : weather === 'snowy'
          ? 0.72 * blend
          : weather === 'rainy'
          ? 0.65 * blend
          : isAccelerating
          ? 0.85
          : Math.min(0.6, (speed - 210) / 110);
      const leanX = lateralWind * (weather === 'sandstorm' ? 0.52 : 0.42);
      ctx.lineCap = 'round';
      for (let i = 0; i < this.windLines.length; i++) {
        const w = this.windLines[i];
        if (weather === 'sunny' && Math.abs(w.x - width * 0.5) < 62 * ws) continue;
        const a = Math.min(0.78, w.alpha * intensity);
        ctx.strokeStyle =
          weather === 'sandstorm'
            ? `rgba(253, 230, 138, ${a})`
            : weather === 'snowy'
            ? `rgba(224, 242, 254, ${a})`
            : weather === 'gale'
            ? `rgba(153, 246, 228, ${a})`
            : weather === 'rush_hour' && isNight
            ? `rgba(253, 224, 71, ${a * 0.85})`
            : `rgba(255, 253, 245, ${a})`;
        ctx.lineWidth = (weather === 'sandstorm' ? w.width * 1.45 : weather === 'gale' ? w.width * 1.35 : w.width) * ws;
        ctx.beginPath();
        ctx.moveTo(w.x, w.y);
        ctx.lineTo(w.x + leanX, w.y + w.len * ws * (0.75 + 0.45 * intensity));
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
        ctx.lineWidth = Math.max(0.8, ws);
        ctx.beginPath();
        const scale = (weather === 'sandstorm' ? 0.78 : 1.0) * ws;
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
        ctx.lineWidth = vp.lw(1.6);
        const bw = vp.s(80);
        const bh = vp.s(24);
        const bx = windRight ? vp.stageLeft + vp.s(16) : vp.stageRight - vp.s(16) - bw;
        const by = Math.round(height * 0.435);
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, bh * 0.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${vp.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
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
        ResourceManager.drawText(ctx, cueLabel, bx + bw * 0.5, by + bh * 0.5);
        ctx.restore();
      }
    }

    // Floating dusk motes, night-market embers, & swirling sand/snow particles
    if (isNight || weather === 'dusk' || weather === 'rush_hour' || weather === 'sandstorm' || weather === 'snowy') {
      for (const m of this.motes) {
        const flicker = 0.4 + 0.4 * Math.sin(this.elapsedTime * 3.5 + m.phase);
        ctx.globalAlpha = flicker * (weather === 'rainy' ? 0.45 : weather === 'sandstorm' ? 0.88 : 0.78) * blend;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, (weather === 'sandstorm' ? m.size * 1.15 : m.size) * ws, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (traction < 0.6) {
      const slipAlpha = Math.min(0.32, (0.6 - traction) * 1.38);
      const vigSpan = Math.max(width, height);
      const edgeGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.65,
        vigSpan * 0.17,
        width * 0.5,
        height * 0.65,
        vigSpan * 0.45
      );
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
    dailySystem.ensureToday();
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
  /** Fallback Y when no anchor is available. */
  y: number;
  /** Optional target control centre; draws a pulsing highlight + pointer. */
  target?: { x: number; y: number; w: number; h: number };
  /** Optional fixed bubble Y so the callout can sit in real free space. */
  bubbleY?: number;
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
  /** Cumulative coins earned across the player's career (never reduced by spending). */
  public totalEarnedCoins: number = 0;
  /** Coins credited by the last run (fare total x RUN_COIN_RATE). */
  private lastCoinReward: number = 0;
  /** Previous rank level when a run triggers a courier rank-up. */
  private runRankUpFrom: number | null = null;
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
  public todayMaxTower: number = 0;
  public todayBestTowerUnits: number = 0;
  public todayRuns: number = 0;
  public catHijackCount: number = 1;
  public leaderboardTab: 'earnings' | 'tower' | 'single' | 'clean' | 'intact' = 'earnings';
  public showReceiptPoster: boolean = false;
  public summaryAnimTime: number = 0;

  // Subsystems
  public packing: PackingSystem = new PackingSystem();
  public pickup: PickupSystem = new PickupSystem();
  public driving: DrivingSystem = new DrivingSystem();
  public obstacleManager: ObstacleManager = new ObstacleManager();
  public suddenEventManager: SuddenEventManager = new SuddenEventManager();
  public hudManager: HUDManager = new HUDManager();
  public parcelPhysics: ParcelPhysicsSystem = parcelPhysics;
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
  private hardBrakeCount: number = 0;
  private hardTurnCount: number = 0;
  private hardBraking: boolean = false;
  private settlementCause: string | null = null;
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
  private reviveOfferActive: boolean = false;
  private reviveCountdown: number = 0;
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
    loadRatio: 0,
    fillRatio: 0,
    isFull: false,
    synergyPairs: 0,
    baseFreight: 0,
    baseTip: 0,
    synergyBonus: 0,
    fullLoadBonus: 0,
    totalEstimate: 0,
    hasLongParcel: false,
    crushedFragileCount: 0,
    stabilityTier: 'steady',
    stabilityBonus: 0,
    heavyLowBonus: false,
    topHeavy: false,
  };
  private packingPopups: {
    text: string;
    x: number;
    y: number;
    color: string;
    timer: number;
    maxTimer: number;
  }[] = [];
  private bayShakeTimer: number = 0;
  private bayShakeMax: number = 0.2;
  private bayShakeMag: number = 0;
  private bayShakeMode: 'enter' | 'place' | 'error' = 'enter';
  private pickupPage: number = 0;
  private parcelPlaceAnims: Map<string, number> = new Map();
  /** Live spring-damped chassis suspension tilt (rad, - = lean left, + = lean right) during PACKING. */
  private packingChassisTilt: number = 0;
  private packingChassisTiltVel: number = 0;
  /** Normalized vertical suspension sag (0..1) from loaded cargo weight during PACKING. */
  private packingChassisSink: number = 0;
  private packingChassisSinkVel: number = 0;
  /** Smoothed left/right suspension strut compression (0..1.35) during PACKING. */
  private packingSuspLeft: number = 0;
  private packingSuspRight: number = 0;
  private runTowerHeavyLow: boolean = false;
  private runTowerTopHeavy: boolean = false;
  private runSynergyParcelIds: Set<string> = new Set();
  private runCantileverParcelIds: Set<string> = new Set();
  private runCantileverCount: number = 0;
  private runCrushedFragileIds: Set<string> = new Set();
  private comTurnAlertCooldown: number = 0;
  private comPullOffset: number = 0;
  private comPullAccumulator: number = 0;
  private comPullWarnCooldown: number = 0;
  private runFragileShieldCharges: number = 0;
  private runUrgentTopBonus: boolean = false;
  private runFanColdChain: boolean = false;
  private runHeavyBulldozer: boolean = false;
  private runTopDownOrderBonus: boolean = false;
  private cleanUnloadStreak: number = 0;
  private runBulldozerSmashes: number = 0;
  private synergyDashTimer: number = 0;
  private runFreightEarned: number = 0;
  private runTipEarned: number = 0;
  private runComboBonus: number = 0;
  private runDeliveries: number = 0;
  /** Base route orders delivered this run (drives Lv.5+ standard level completion). */
  private runRouteDeliveries: number = 0;
  /** Extra-recipient bonus orders delivered this run (drives profit without counting as base route). */
  private runBonusDeliveries: number = 0;
  /** Total units (height) actually delivered this run; used by the tower board. */
  private runDeliveredUnits: number = 0;
  private runTotalOrders: number = 0;
  private runRoadPickups: number = 0;
  private gateTargets: number[] = [];
  private gateSpawnCount: number = 0;
  private runTimeLimit: number = 0;
  private runTempDelivered: number = 0;
  private runEventDodges: number = 0;
  private runEventBonus: number = 0;
  private levelPassed: boolean = false;
  private runExpired: number = 0;
  private runTimeoutPenalty: number = 0;
  private runRating: 1 | 2 | 3 = 3;
  private runProfitGrade: 1 | 2 | 3 = 2;
  private runRatingBonus: number = 0;
  private newlyUnlockedNames: string[] = [];
  private adBonusClaimed: boolean = false;
  private adPending: boolean = false;
  public runAdDoubleBonus: number = 0;

  // Bullet-time pickup modal during driving
  private pendingPickup: { active: boolean; timer: number; reward: number } = {
    active: false,
    timer: 0,
    reward: 75,
  };

  // Cargo-tower prototype: straps, stability meter, braking pitch, slipping parcel & lost-cargo bookkeeping
  private strapBound: boolean = false;
  private strapsRemaining: number = 2;
  private strapsMax: number = 2;
  private strapDailyDate: string = '';
  private strapBraceTimer: number = 0;
  private strapSuggestTimer: number = 0;
  private strapAdModal: {
    active: boolean;
    source: 'packing' | 'driving';
    timer: number;
    duration: number;
    cancelRect: { x: number; y: number; w: number; h: number };
    claimRect: { x: number; y: number; w: number; h: number };
  } = {
    active: false,
    source: 'packing',
    timer: 0,
    duration: 5.0,
    cancelRect: { x: 0, y: 0, w: 0, h: 0 },
    claimRect: { x: 0, y: 0, w: 0, h: 0 },
  };
  private strapBindAnim: number = 0;
  private packingUnbindStrapRect: { x: number; y: number; w: number; h: number } | null = null;
  private towerRisk: number = 0;
  private towerSway: number = 0;
  private towerPitch: number = 0;
  private towerOverPrev: boolean = false;
  private towerBurstCooldown: number = 0;
  private towerDrop: {
    items: { parcel: ParcelInstance; orderId?: string }[];
    totalCount: number;
    caughtCount: number;
    timer: number;
    caught: boolean;
    side: -1 | 1;
  } | null = null;
  private counterLeanChallenge: {
    active: boolean;
    kind: 'gust' | 'curve';
    leanDir: -1 | 1;
    timer: number;
    maxTimer: number;
  } = { active: false, kind: 'gust', leanDir: 1, timer: 0, maxTimer: 1.5 };
  private counterLeanCooldown: number = 0;
  private terrainGates: {
    id: number;
    kind: LightTerrainKind;
    y: number;
    clearanceHeight: number;
    resolved: boolean;
    result: 'pending' | 'passed' | 'braked' | 'clipped';
    flashTimer: number;
  }[] = [];
  private terrainGateNextId: number = 1;
  private terrainSpawnTimer: number = 999;
  private terrainSpawnIndex: number = 0;
  private runTerrainPasses: number = 0;
  private runTerrainScrapes: number = 0;
  private towerLostCount: number = 0;
  private towerLostPenalty: number = 0;
  private towerCatchCount: number = 0;
  private towerMaxLayers: number = 0;
  public runTowerUnits: number = 0;
  public runParcelCount: number = 0;
  private towerPeakTypes: ParcelType[] = [];

  // Festival challenge state
  private isFestivalChallenge: boolean = false;
  private activeFestival: FestivalId | null = null;
  private festivalBestScore: number = 0;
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
    customerId: string;
    parcelName: string;
    fragileBroken: boolean;
    /** Non-codex recipient at the door (proxy or temp-order owner). */
    recipientRole?: string;
    recipientColor?: string;
    recipientInitial?: string;
    recipientPortrait?: string;
    /** True when a codex owner's parcel was received by someone else. */
    isProxy?: boolean;
    ownerName?: string;
    /** Neighbor satisfaction & preference streak feedback tag shown on doorstep card. */
    satisfactionText?: string;
    satisfactionTone?: 'love' | 'ok' | 'bad' | 'quest';
  } | null = null;

  /** Special Request Quests completed during the current run. */
  private runSpecialQuestCompleted: {
    neighborId: NeighborProfile['id'];
    title: string;
    rewardCoins: number;
  }[] = [];

  // UI Substates
  private garageTab: GarageTab = 'box';
  private garagePage: number = 0;
  private codexSelectedIdx: number = -1;
  private codexPage: number = 0; // page index; 4 neighbours per page
  private codexActionMode: NpcActionMode = 'auto';
  private showCodexStory: boolean = false;
  private showCodexFeedback: boolean = false;
  private codexQuestCtaRect: { x: number; y: number; w: number; h: number } | null = null;
  private showMedalPanel: boolean = false;
  private endlessSharePrompt: boolean = false;
  private splashTimer: number = 1.35;
  private splashDuration: number = 1.35;
  private splashSeen: boolean = false;
  private splashSkipHit: { x: number; y: number; w: number; h: number } | null = null;
  private focusTipBanner: string | null = null;
  private focusTipTimer: number = 0;
  private sharePosterRect: { x: number; y: number; w: number; h: number } | null = null;
  private sharePosterShareRect: { x: number; y: number; w: number; h: number } | null = null;
  private sharePosterSaveRect: { x: number; y: number; w: number; h: number } | null = null;
  private lobbyNotice: { text: string; timer: number } = { text: '', timer: 0 };
  private showProfile: boolean = false;
  private tutorialSwiped: boolean = false;
  private tutorialSkipLevels: number[] = [];
  private tutorialTracked: Set<string> = new Set();
  private tutorialSkipHit: { x: number; y: number; w: number; h: number } | null = null;

  // Active delivery orders mapped to packed cargo
  public activeDeliveryOrders: DeliveryOrder[] = [];
  public remainingParcels: ParcelInstance[] = [];
  /** Roadside temp orders ride the front hook: no tower height/weight, but they can be flung on hard braking. */
  private hookParcels: ParcelInstance[] = [];
  private hookRisk: number = 0;
  private hookSwing: number = 0;
  /** Player-mounted cargo: side rails (long parcels) and the bed (bulky parcels). */
  private sideParcels: ParcelInstance[] = [];
  private bedParcels: ParcelInstance[] = [];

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
  /** Challenge-mode reward for leaving the depot quickly (fraction of first-order payout). */
  private fastDepartBonus: number = 0;
  /** First delivery of a run gets a one-off highlight (slow-mo + ribbon). */
  private firstDeliverySlowmo: number = 0;
  /** Last neighbour delivered this run, used by the settlement story card. */
  private lastDeliveredNeighborId: string | null = null;
  /** First-session funnel telemetry. */
  private readonly sessionStartMs: number = Date.now();
  private trackedFirstDelivery: boolean = false;
  private trackedFirstStory: boolean = false;
  private trackedFirstSettlement: boolean = false;
  private firstDeliveryBanner: number = 0;
  private firstDeliveryPayout: number = 0;
  /** Load-stress callout throttle (turn / brake / wind). */
  private loadStressCooldown: number = 0;
  private windStressTimer: number = 6;
  private dangerSlowmo: number = 0;
  private dangerCooldown: number = 0;
  private pickupSeed: number = 0;
  private runSpecialNeighbors: Set<NeighborProfile['id']> = new Set();
  private runDestinationPool: NeighborProfile[] = [];
  private l2BalanceShown: boolean = false;
  /** Short screen flash used by the three-level feedback language. */
  private feedbackFlash = { rgb: '255, 255, 255', timer: 0, max: 0.2 };
  /** 0.25s bullet-time slow-mo & edge flash when a parcel starts slipping off the tower. */
  private dropBulletTimer: number = 0;
  private dropRedEdgeFlash: number = 0;
  /** Exaggerated top-tower tilt & spring bounce window on turns and speed bumps. */
  private physicalExaggerateTimer: number = 0;
  private skidSoundCooldown: number = 0;
  /** Brief hit-stop for the catch recovery animation. */
  private hitStop: number = 0;
  /** True once the player actively taps a tray parcel; gates the mount eligibility hint. */
  private packingTrayTouched: boolean = false;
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

  private getWeekKey(): string {
    const now = new Date();
    const start = new Date(now.getFullYear(), 0, 1);
    const week = Math.floor((now.getTime() - start.getTime()) / (7 * 86400000));
    return `${now.getFullYear()}-W${week}`;
  }

  /** One shared weekly gift across all neighbours (only 2-heart+ regulars qualify). */
  private ensureWeeklyGift(): void {
    const week = this.getWeekKey();
    if (platform.loadData<string>('weeklyGiftWeek', '') === week) return;
    const candidates = this.neighbors.filter((n) => this.getHeartLevel(n) >= 2);
    const pick = candidates.length > 0 ? candidates[Math.floor(Math.random() * candidates.length)] : null;
    platform.saveData('weeklyGiftWeek', week);
    platform.saveData('weeklyGiftNeighbor', pick?.id ?? '');
    platform.saveData('weeklyGiftClaimedWeek', '');
  }

  private getActiveGreetingNeighbor(): NeighborProfile | null {
    const greetingId = platform.loadData<string>('greetingNeighbor', '');
    const greetingSeen = platform.loadData<boolean>('greetingSeen', true);
    if (!greetingId || greetingSeen) return null;
    const gNb = this.neighbors.find((n) => n.id === greetingId);
    if (!gNb || !this.isNeighborUnlocked(gNb)) return null;
    return gNb;
  }

  private ensureDailyGreeting(): void {
    const today = todayKey();
    const savedDay = platform.loadData<string>('greetingDay', '');
    const savedId = platform.loadData<string>('greetingNeighbor', '');
    const savedSeen = platform.loadData<boolean>('greetingSeen', true);
    const unlocked = this.neighbors.filter((n) => this.isNeighborUnlocked(n));

    if (savedDay === today) {
      if (savedId) {
        const savedNb = this.neighbors.find((n) => n.id === savedId);
        if (!savedNb || !this.isNeighborUnlocked(savedNb)) {
          platform.saveData('greetingDay', '');
          platform.saveData('greetingNeighbor', '');
          if (!savedSeen) platform.saveData('greetingSeen', true);
        } else {
          return;
        }
      } else {
        return;
      }
    }

    if (!unlocked.length) {
      if (savedId) platform.saveData('greetingNeighbor', '');
      if (!savedSeen) platform.saveData('greetingSeen', true);
      if (savedDay) platform.saveData('greetingDay', '');
      return;
    }

    const questReady = unlocked.filter((n) => this.isNeighborDailyQuestReady(n));
    const pool = questReady.length > 0 ? questReady : unlocked;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    platform.saveData('greetingDay', today);
    platform.saveData('greetingNeighbor', pick.id);
    platform.saveData('greetingSeen', false);
    if (this.isNeighborDailyQuestReady(pick)) {
      const qTitle = NEIGHBOR_PREFERENCE_CONFIGS[pick.id]?.specialRequest.title ?? '特别需求';
      this.showNotice(`★ ${pick.name} 发布了今日特需「${qTitle}」，去图鉴接单！`);
    } else {
      this.showNotice(`${pick.name} 跟你打了招呼，去图鉴看看`);
    }
  }

  private weeklyGiftClaimable(nb: NeighborProfile): boolean {
    return (
      platform.loadData<string>('weeklyGiftNeighbor', '') === nb.id &&
      platform.loadData<string>('weeklyGiftClaimedWeek', '') !== this.getWeekKey()
    );
  }

  private neighborGiftClaimable(nb: NeighborProfile): boolean {
    const hearts = this.getHeartLevel(nb);
    const claimed = nb.claimedGifts ?? [];
    return (
      (hearts >= 4 && !claimed.includes('h4')) ||
      (hearts >= 5 && !claimed.includes('h5')) ||
      this.weeklyGiftClaimable(nb)
    );
  }

  /** True when this neighbor's Special Request Quest is unlocked and ready to complete today. */
  private isNeighborDailyQuestReady(nb: NeighborProfile): boolean {
    return !!nb.specialQuestUnlocked && nb.specialQuestDay !== todayKey();
  }

  /** Aggregate daily Special Request & collectible badge progress across all 15 neighbors. */
  private getDailyQuestStats(): {
    ready: number;
    completedToday: number;
    unlockedTotal: number;
    badgesCollected: number;
  } {
    const today = todayKey();
    let ready = 0;
    let completedToday = 0;
    let unlockedTotal = 0;
    let badgesCollected = 0;
    for (const nb of this.neighbors) {
      if (nb.specialQuestUnlocked) {
        unlockedTotal++;
        if (nb.specialQuestDay === today) completedToday++;
        else ready++;
      }
      if ((nb.specialQuestDoneCount ?? 0) > 0) badgesCollected++;
    }
    return { ready, completedToday, unlockedTotal, badgesCollected };
  }

  private recordNeighborFeedback(nb: NeighborProfile, entry: NeighborFeedbackEntry): void {
    const existing = Array.isArray(nb.feedbackLog) ? nb.feedbackLog : [];
    nb.feedbackLog = [entry, ...existing].slice(0, 5);
  }

  private hasAnyCodexNotif(): boolean {
    const greetingUnseen = this.getActiveGreetingNeighbor() !== null;
    return (
      greetingUnseen ||
      this.neighbors.some((n) => this.neighborGiftClaimable(n) || this.isNeighborDailyQuestReady(n))
    );
  }

  private claimNeighborGifts(nb: NeighborProfile): void {
    const hearts = this.getHeartLevel(nb);
    const claimed = nb.claimedGifts ?? [];
    let coins = 0;
    const gifts: string[] = [];
    if (hearts >= 4 && !claimed.includes('h4')) {
      coins += 200;
      gifts.push('h4');
    }
    if (hearts >= 5 && !claimed.includes('h5')) {
      coins += 500;
      gifts.push('h5');
    }
    if (this.weeklyGiftClaimable(nb)) {
      coins += 100;
      platform.saveData('weeklyGiftClaimedWeek', this.getWeekKey());
    }
    if (coins <= 0) return;
    nb.claimedGifts = [...claimed, ...gifts];
    this.addEarnedCoins(coins);
    this.saveProgress();
    track('neighbor_gift', { neighbor: nb.id, coins, gifts });
    this.showNotice(`收到 ${nb.name} 的礼物 +${coins} 金币`);
    platform.playSound('upgrade');
  }

  private getDailySpecialQuota(): number {
    const today = todayKey();
    let first = platform.loadData<string>('firstLaunchDay', '');
    if (!first) {
      first = today;
      platform.saveData('firstLaunchDay', first);
    }
    const days = Math.floor((Date.parse(today) - Date.parse(first)) / 86400000);
    return days >= 0 && days < 7 ? 3 : 2;
  }

  private getFiveHeartTier(): number {
    const count = this.getFiveHeartCount();
    return count >= 15 ? 3 : count >= 10 ? 2 : count >= 5 ? 1 : 0;
  }

  private getFiveHeartCount(): number {
    return this.neighbors.filter((n) => this.getHeartLevel(n) >= 5).length;
  }

  private isChapterUnlocked(nb: NeighborProfile, ch: { minDeliveries: number; minFamiliarity?: number }): boolean {
    if (nb.deliveries < ch.minDeliveries) return false;
    if (ch.minFamiliarity && (nb.familiarity ?? 0) < ch.minFamiliarity) return false;
    return true;
  }

  private isCrossDistrictNeighbor(nb: NeighborProfile): boolean {
    const district = getLevelConfig(NEIGHBOR_UNLOCK_LEVEL[nb.id] ?? 1).district;
    return district !== this.getActiveLevelConfig().district;
  }

  private getHeartLevel(nb: NeighborProfile): number {
    return FAMILIARITY_HEARTS.filter((t) => (nb.familiarity ?? 0) >= t).length;
  }

  /**
   * District-first destination pool: current district neighbours, plus a 12% chance
   * for one old regular from a finished district (familiarity >= 2 hearts).
   */
  private getDestinationPool(levelCfg: LevelConfig): NeighborProfile[] {
    const all = getNeighborsForLevel(this.neighbors, levelCfg.level);
    const districtOf = (n: NeighborProfile) =>
      getLevelConfig(NEIGHBOR_UNLOCK_LEVEL[n.id] ?? 1).district;
    const current = all.filter((n) => districtOf(n) === levelCfg.district);
    const oldRegulars = all.filter(
      (n) => districtOf(n) !== levelCfg.district && this.getHeartLevel(n) >= 2
    );
    const pool = [...current];
    if (oldRegulars.length > 0 && Math.random() < 0.12) {
      pool.push(oldRegulars[Math.floor(Math.random() * oldRegulars.length)]);
    }
    return pool.length > 0 ? pool : all.slice(0, 4);
  }

  /** Replaces one shelf parcel with a neighbour's 心头好 (max one per shelf). */
  private applySpecialOrder(levelCfg: LevelConfig): void {
    if (this.challengeMode || this.isFestivalChallenge) return;
    // Teaching shelves are curated; never replace one with a 心头好 order.
    if (levelCfg.isTutorial || levelCfg.level <= 4) return;
    const candidates = this.pickup.candidates;
    if (!candidates.length) return;
    const today = todayKey();
    const dayKey = platform.loadData<string>('specialOrderDay', '');
    const todayCount = dayKey === today ? platform.loadData<number>('specialOrderCount', 0) : 0;
    // Plan A: first week gives 3 guaranteed shelves/day, then 2.
    const guaranteed = todayCount < this.getDailySpecialQuota();
    if (!guaranteed && Math.random() > 0.3) return;

    const eligible = this.neighbors.filter(
      (n) =>
        levelCfg.level >= (NEIGHBOR_UNLOCK_LEVEL[n.id] ?? 1) && (n.familiarity ?? 0) < 25
    );
    if (!eligible.length) return;
    const districtOf = (id: NeighborProfile['id']) => {
      const unlock = NEIGHBOR_UNLOCK_LEVEL[id] ?? 1;
      return getLevelConfig(unlock).district;
    };
    const inDistrict = eligible.filter((n) => districtOf(n.id) === levelCfg.district);
    const focusId = platform.loadData<string>('focusNeighbor', '');
    const focus = eligible.find((n) => n.id === focusId);
    let target: NeighborProfile;
    if (guaranteed) {
      // Spread the guaranteed orders across the least-familiar neighbours.
      const lowest = Math.min(...eligible.map((n) => n.familiarity ?? 0));
      const pool = eligible.filter((n) => (n.familiarity ?? 0) === lowest);
      target = pool[Math.floor(Math.random() * pool.length)];
    } else if (focus && Math.random() < 0.75) {
      target = focus;
    } else {
      const pool = inDistrict.length > 0 ? inDistrict : eligible;
      target = pool[Math.floor(Math.random() * pool.length)];
    }
    const spec = SPECIAL_ORDERS[target.id];
    if (!spec) return;
    const tpl = PARCEL_TEMPLATES[spec.type];
    const uProf = URGENCY_PROFILES[spec.urgency];
    const matchedVar =
      PARCEL_VARIANTS[spec.type].find((v) => v.name === target.favParcel) ??
      PARCEL_VARIANTS[spec.type][0];
    const routeCandidates = candidates.filter((c) => c.orderRole !== 'bonus');
    const pool = routeCandidates.length > 0 ? routeCandidates : candidates;
    const cand = pool[Math.floor(Math.random() * pool.length)];
    cand.type = spec.type;
    cand.name = tpl.name;
    cand.colorCategory =
      spec.urgency === 'express' ? 'red' : spec.urgency === 'priority' ? 'blue' : 'green';
    cand.w = tpl.w;
    cand.h = tpl.h;
    cand.baseFee = tpl.baseFee;
    cand.tip = Math.round(tpl.tip * uProf.tipMult) + uProf.tipFlatBonus;
    cand.urgency = spec.urgency;
    cand.timeoutPenalty = uProf.timeoutPenalty;
    cand.customPatience = Math.max(
      9,
      Math.round(PARCEL_PATIENCE[spec.type] * (matchedVar.patienceMult ?? 1) * uProf.patienceMult)
    );
    cand.freshTimer = tpl.freshTimer;
    cand.maxFreshTimer = tpl.freshTimer;
    cand.durability = tpl.durability;
    cand.maxDurability = tpl.durability;
    cand.widthPenalty = tpl.widthPenalty;
    cand.weight = tpl.weight ?? 1;
    cand.variantId = matchedVar.id;
    cand.variantEmoji = matchedVar.emoji;
    cand.variantAccent = matchedVar.accent;
    cand.destId = target.id;
    cand.orderRole = 'route';
    cand.extraRecipientId = undefined;
    cand.extraRecipientName = undefined;
    cand.extraRecipientRole = undefined;
    cand.isSpecial = true;
    cand.specialNeighborId = target.id;
    if (!this.runDestinationPool.some((n) => n.id === target.id)) {
      this.runDestinationPool.push(target);
    }
    if (!this.pickup.routeOrder.includes(target.id)) {
      this.pickup.routeOrder.push(target.id);
    }
    const routeIdx = this.pickup.routeOrder.indexOf(target.id);
    if (routeIdx >= 0) {
      cand.stopOrder = routeIdx + 1;
    }
    platform.saveData('specialOrderDay', today);
    platform.saveData('specialOrderCount', todayCount + 1);
    track('special_order_offer', {
      neighbor: target.id,
      type: spec.type,
      urgency: spec.urgency,
      focus: focus?.id === target.id,
      guaranteed,
      familiarity: target.familiarity ?? 0,
    });
  }

  /**
   * Injects one unlocked neighbor's daily Special Request Quest onto the Pickup shelf
   * (prioritizing any neighbor focused from the Codex, then current-district unlocked neighbors).
   */
  private applySpecialQuestOrder(levelCfg: LevelConfig): void {
    if (this.challengeMode || this.isFestivalChallenge || levelCfg.isTutorial) return;
    const candidates = this.pickup.candidates;
    if (!candidates.length) return;
    const readyNeighbors = this.neighbors.filter((n) => this.isNeighborDailyQuestReady(n));
    if (!readyNeighbors.length) return;

    const focusQuestId = platform.loadData<string>('focusQuestNeighbor', '');
    const focused = readyNeighbors.find((n) => n.id === focusQuestId);
    const inPool = readyNeighbors.filter((n) => this.runDestinationPool.some((p) => p.id === n.id));
    const target =
      focused ??
      (inPool.length > 0
        ? inPool[Math.floor(Math.random() * inPool.length)]
        : readyNeighbors[Math.floor(Math.random() * readyNeighbors.length)]);
    const prefCfg = NEIGHBOR_PREFERENCE_CONFIGS[target.id];
    if (!prefCfg) return;
    const req = prefCfg.specialRequest;
    const tpl = PARCEL_TEMPLATES[req.parcelType];
    const uProf = URGENCY_PROFILES[req.urgency];
    const matchedVar =
      PARCEL_VARIANTS[req.parcelType].find((v) => v.name === target.favParcel) ??
      PARCEL_VARIANTS[req.parcelType][0];

    const routeNonSpecial = candidates.filter((c) => c.orderRole !== 'bonus' && !c.isSpecial);
    const nonSpecial = candidates.filter((c) => !c.isSpecial);
    const pool = routeNonSpecial.length > 0 ? routeNonSpecial : nonSpecial.length > 0 ? nonSpecial : candidates;
    const cand = pool[Math.floor(Math.random() * pool.length)];

    cand.type = req.parcelType;
    cand.name = req.parcelName;
    cand.colorCategory =
      req.urgency === 'express' ? 'red' : req.urgency === 'priority' ? 'blue' : 'green';
    cand.w = tpl.w;
    cand.h = tpl.h;
    cand.baseFee = Math.round(tpl.baseFee * 1.25);
    cand.tip = Math.round(tpl.tip * uProf.tipMult * 1.6) + uProf.tipFlatBonus + 40;
    cand.urgency = req.urgency;
    cand.timeoutPenalty = uProf.timeoutPenalty;
    cand.customPatience = Math.max(
      11,
      Math.round(PARCEL_PATIENCE[req.parcelType] * (matchedVar.patienceMult ?? 1) * uProf.patienceMult) + 2
    );
    cand.freshTimer = tpl.freshTimer;
    cand.maxFreshTimer = tpl.freshTimer;
    cand.durability = tpl.durability;
    cand.maxDurability = tpl.durability;
    cand.widthPenalty = tpl.widthPenalty;
    cand.weight = tpl.weight ?? 1;
    cand.variantId = matchedVar.id;
    cand.variantEmoji = matchedVar.emoji;
    cand.variantAccent = '#7C3AED';
    cand.destId = target.id;
    cand.orderRole = 'route';
    cand.extraRecipientId = undefined;
    cand.extraRecipientName = undefined;
    cand.extraRecipientRole = undefined;
    cand.isSpecialQuest = true;
    cand.specialQuestNeighborId = target.id;
    cand.specialQuestTitle = req.title;
    cand.specialQuestRewardCoins = req.rewardCoins;
    if (!this.runDestinationPool.some((n) => n.id === target.id)) {
      this.runDestinationPool.push(target);
    }
    if (!this.pickup.routeOrder.includes(target.id)) {
      this.pickup.routeOrder.push(target.id);
    }
    const routeIdx = this.pickup.routeOrder.indexOf(target.id);
    if (routeIdx >= 0) {
      cand.stopOrder = routeIdx + 1;
    }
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

  /** Runtime midnight rollover: today's board and stats must reset even if the app stays open. */
  private rolloverTodayStats(): void {
    const todayStr = todayKey();
    if (this.todayDate === todayStr) return;
    this.todayDate = todayStr;
    this.todayEarnings = 0;
    this.todayDeliveries = 0;
    this.todayMaxTower = 0;
    this.todayBestTowerUnits = 0;
    this.todayRuns = 0;
    this.strapDailyDate = todayStr;
    this.strapsRemaining = Math.max(2, this.strapsRemaining);
    platform.saveData('todayDate', todayStr);
    platform.saveData('todayEarnings', 0);
    platform.saveData('todayDeliveries', 0);
    platform.saveData('todayMaxTower', 0);
    platform.saveData('todayBestTowerUnits', 0);
    platform.saveData('todayRuns', 0);
    platform.saveData('strapDailyDate', todayStr);
    platform.saveData('strapsRemaining', this.strapsRemaining);
  }

  private loadSave(): void {
    this.splashSeen = platform.loadData('splashSeen', false);
    this.splashDuration = this.splashSeen ? 0.6 : 1.35;
    this.splashTimer = this.splashDuration;
    this.coins = platform.loadData('coins', 280);
    this.totalDeliveries = platform.loadData('totalDeliveries', 0);
    const savedEarnedCoins = platform.loadData<number>('totalEarnedCoins', -1);
    this.totalEarnedCoins =
      savedEarnedCoins >= 0
        ? savedEarnedCoins
        : Math.max(Math.max(0, this.coins - 280), this.totalDeliveries * 18);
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
    const todayStr = todayKey();
    const savedDate = platform.loadData('todayDate', '');
    if (savedDate !== todayStr) {
      this.todayDate = todayStr;
      this.todayEarnings = 0;
      this.todayDeliveries = 0;
      this.todayMaxTower = 0;
      this.todayBestTowerUnits = 0;
      this.todayRuns = 0;
      platform.saveData('todayDate', todayStr);
      platform.saveData('todayEarnings', 0);
      platform.saveData('todayDeliveries', 0);
      platform.saveData('todayMaxTower', 0);
      platform.saveData('todayBestTowerUnits', 0);
      platform.saveData('todayRuns', 0);
    } else {
      this.todayDate = todayStr;
      this.todayEarnings = platform.loadData('todayEarnings', 0);
      this.todayDeliveries = platform.loadData('todayDeliveries', 0);
      this.todayMaxTower = platform.loadData('todayMaxTower', 0);
      this.todayBestTowerUnits = platform.loadData('todayBestTowerUnits', 0);
      this.todayRuns = platform.loadData('todayRuns', 0);
    }

    // Daily free straps: 2 granted per calendar day; extra earned via rewarded ads persist within the day
    const savedStrapDate = platform.loadData('strapDailyDate', '');
    const savedStraps = platform.loadData('strapsRemaining', -1);
    if (savedStrapDate !== todayStr) {
      this.strapDailyDate = todayStr;
      this.strapsRemaining = Math.max(2, typeof savedStraps === 'number' && savedStraps > 0 ? savedStraps : 0);
      platform.saveData('strapDailyDate', todayStr);
      platform.saveData('strapsRemaining', this.strapsRemaining);
    } else {
      this.strapDailyDate = todayStr;
      this.strapsRemaining = Math.max(0, typeof savedStraps === 'number' && savedStraps >= 0 ? savedStraps : 2);
    }

    const savedNeighbors = platform.loadData<NeighborProfile[] | null>('neighbors', null);
    if (savedNeighbors && Array.isArray(savedNeighbors)) {
      this.neighbors = INITIAL_NEIGHBORS.map((def) => {
        const found = savedNeighbors.find((sn) => sn && sn.id === def.id);
        const savedCount = found && typeof found.deliveries === 'number' ? found.deliveries : 0;
        // Repair older saves polluted by the unrestricted destination pool.
        const available = this.maxUnlockedLevel >= (NEIGHBOR_UNLOCK_LEVEL[def.id] ?? 1);
        const fifth = FIFTH_CHAPTERS[def.id];
        return {
          ...def,
          storyChapters: fifth ? [...def.storyChapters, fifth] : def.storyChapters,
          deliveries: available ? savedCount : 0,
          familiarity: found?.familiarity ?? 0,
          claimedGifts: found?.claimedGifts ?? [],
          familiarityDay: found?.familiarityDay ?? '',
          familiarityToday: found?.familiarityToday ?? 0,
          satisfaction: typeof found?.satisfaction === 'number' ? found.satisfaction : 50,
          prefStreak: typeof found?.prefStreak === 'number' ? found.prefStreak : 0,
          feedbackLog: Array.isArray(found?.feedbackLog) ? found.feedbackLog.slice(0, 5) : [],
          specialQuestUnlocked: !!found?.specialQuestUnlocked,
          specialQuestDay: found?.specialQuestDay ?? '',
          specialQuestDoneCount: typeof found?.specialQuestDoneCount === 'number' ? found.specialQuestDoneCount : 0,
        };
      });
    }
    this.syncPhaseWithLevel();
  }

  private saveProgress(): void {
    platform.saveData('splashSeen', this.splashSeen);
    platform.saveData('coins', this.coins);
    platform.saveData('totalEarnedCoins', this.totalEarnedCoins);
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
    platform.saveData('todayMaxTower', this.todayMaxTower);
    platform.saveData('todayBestTowerUnits', this.todayBestTowerUnits);
    platform.saveData('todayRuns', this.todayRuns);
    platform.saveData('neighbors', this.neighbors);
    platform.saveData('tutorialSkipLevels', this.tutorialSkipLevels);
    platform.saveData('failStreak', this.failStreak);
    platform.saveData('failStreakLevel', this.failStreakLevel);
    platform.saveData('strapDailyDate', this.strapDailyDate || todayKey());
    platform.saveData('strapsRemaining', this.strapsRemaining);
  }

  private getCurrentBox() {
    return BOX_UPGRADES.find((b) => b.id === this.currentBoxId) || BOX_UPGRADES[0];
  }

  /** Teaching levels use a small rack that visibly expands; L5 returns the owned box. */
  private getRunBox() {
    const lv = this.getActiveLevelConfig().level;
    if (lv <= 4) {
      const rows = lv <= 2 ? 3 : lv === 3 ? 4 : 5;
      return {
        id: 'tutorial_box',
        name: '教学货架',
        cols: 2,
        rows,
        towerWidth: 2,
        towerHeight: rows,
        sideSlots: 0,
        price: 0,
        desc: '教学货架',
      };
    }
    // L6 is the real low-clearance decision: a short 2x3 rack, not just a label.
    if (lv === 6) {
      return {
        id: 'low_clearance_box',
        name: '限高货架',
        cols: 2,
        rows: 3,
        towerWidth: 2,
        towerHeight: 3,
        sideSlots: 0,
        price: 0,
        desc: '限高货架',
      };
    }
    return this.getCurrentBox();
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

  private addEarnedCoins(amount: number): void {
    const delta = Math.max(0, Math.round(amount));
    if (delta <= 0) return;
    const prevRank = getRiderRank(this.totalEarnedCoins).current;
    this.coins += delta;
    this.totalEarnedCoins += delta;
    const nextRank = getRiderRank(this.totalEarnedCoins).current;
    if (nextRank.level > prevRank.level) {
      if (this.runRankUpFrom === null) {
        this.runRankUpFrom = prevRank.level;
      }
      track('rider_rank_up', {
        from: prevRank.level,
        to: nextRank.level,
        title: nextRank.title,
        totalEarnedCoins: this.totalEarnedCoins,
      });
    }
  }

  private getPlayerShareName(): string {
    const rank = getRiderRank(this.totalEarnedCoins).current;
    return `你·Lv.${rank.level}${rank.title}`;
  }

  private showNotice(text: string): void {
    this.lobbyNotice = { text, timer: 2.0 };
  }

  /** Anchored coach callout used for guidance; replaces the easy-to-miss center toast. */
  private guideBubble: {
    text: string;
    icon: string;
    tone: 'tip' | 'blocked' | 'success';
    target?: { x: number; y: number; w: number; h: number };
    timer: number;
    maxTimer: number;
  } | null = null;

  private showGuide(
    text: string,
    opts: {
      icon?: string;
      tone?: 'tip' | 'blocked' | 'success';
      target?: { x: number; y: number; w: number; h: number };
      duration?: number;
    } = {}
  ): void {
    const duration = opts.duration ?? 2.8;
    this.guideBubble = {
      text,
      icon: opts.icon ?? '👆',
      tone: opts.tone ?? 'tip',
      target: opts.target,
      timer: duration,
      maxTimer: duration,
    };
    // Guidance replaces the plain toast so the two never stack.
    this.lobbyNotice = { text: '', timer: 0 };
  }

  private getViewportMetrics() {
    const surface = platform.getCanvas();
    const m = viewportAdapter.update(
      surface ? surface.width : 375,
      surface ? surface.height : 667,
      surface ? surface.dpr : 1,
      surface ? surface.safeTop : 0,
      surface ? surface.safeBottom : 0
    );
    const w = m.width;
    const h = m.height;
    const dpr = m.dpr;
    const cx = m.cx;
    const cy = m.cy;
    const stageLeft = m.stageLeft;
    const stageWidth = m.stageWidth;
    const stageRight = m.stageRight;
    const uiX = stageLeft;
    const safeTop = m.safeTop;
    const safeBottom = m.safeBottom;
    const safeHeight = m.safeHeight;
    const aspectMode = m.aspectMode;
    const sf = m.scaleFactor;
    const ws = m.worldScale;
    // Reserve the WeChat capsule row as well as the status bar; otherwise the
    // rank pill / mute / side buttons sit underneath the capsule on notched phones.
    const capsuleReserve = safeTop > 0 ? viewportAdapter.s(36) : 0;
    const topPad = safeTop > 0 ? Math.max(0, safeTop - viewportAdapter.s(4) + capsuleReserve) : 0;
    const botPad =
      safeBottom > 0
        ? Math.max(viewportAdapter.s(6), Math.min(viewportAdapter.s(34), safeBottom))
        : 0;
    const horizonY = Math.round(
      Math.max(
        topPad + viewportAdapter.s(62),
        Math.min(h * 0.24, topPad + viewportAdapter.s(132))
      )
    );
    const minPlayerY = horizonY + Math.round(160 * ws);
    const playerY = Math.max(
      minPlayerY,
      Math.round(h - botPad - Math.max(116, Math.round(185 * ws)))
    );
    return {
      w,
      h,
      dpr,
      cx,
      cy,
      uiX,
      stageLeft,
      stageWidth,
      stageRight,
      safeTop,
      safeBottom,
      safeHeight,
      topPad,
      botPad,
      horizonY,
      playerY,
      aspectMode,
      sf,
      ws,
      wsFn: (v: number) => viewportAdapter.ws(v),
      s: (v: number) => viewportAdapter.s(v),
      font: (basePx: number, minPx: number = 9) => viewportAdapter.font(basePx, minPx),
      lw: (basePx: number) => viewportAdapter.lw(basePx),
    };
  }

  private syncDrivingViewport() {
    const vm = this.getViewportMetrics();
    this.roadRenderer.horizonY = vm.horizonY;
    this.driving.setViewport(vm.w, vm.h, vm.horizonY, vm.playerY);
    this.obstacleManager.setViewport(vm.w, vm.h, vm.horizonY);
    this.suddenEventManager.setViewport(vm.w, vm.h, vm.horizonY, vm.playerY);
    return vm;
  }

  private getLobbyLayout() {
    const vm = this.getViewportMetrics();
    const sceneShift = ResourceManager.getLobbySceneShift(vm.h);
    const topBarY = vm.topPad + vm.s(12);
    const topBarH = vm.s(32);
    const dockH = vm.s(66);
    const dockY = vm.h - vm.botPad - dockH - vm.s(20);
    const ctaH = vm.s(54);
    const ctaY = dockY - ctaH - vm.s(16);
    const pillH = vm.s(38);
    const pillY = ctaY - pillH - vm.s(12);
    const minTitleY = topBarY + topBarH + vm.s(24);
    const titleY = Math.max(
      minTitleY,
      Math.min(pillY - vm.s(136), vm.topPad + vm.s(86) + Math.round(sceneShift * 0.22))
    );
    const sideBtnW = vm.s(64);
    const sideBtnH = vm.s(56);
    const sideBtnY = Math.max(
      titleY + vm.s(24),
      Math.min(pillY - sideBtnH - vm.s(10), topBarY + topBarH + vm.s(124) + sceneShift * 0.35)
    );
    const heroMinY = titleY + vm.s(60);
    const heroMaxY = pillY - vm.s(34);
    const heroY = Math.max(
      heroMinY,
      Math.min(heroMaxY, Math.round(vm.safeTop + vm.safeHeight * 0.57 + sceneShift * 0.15))
    );
    const heroScale =
      vm.aspectMode === 'wide'
        ? Math.max(0.58, vm.sf * 0.96)
        : Math.max(0.82, Math.min(1.42, 1.18 * vm.sf));

    const padX = vm.s(14);
    const muteW = vm.s(36);
    const muteRect = { x: vm.stageRight - padX - muteW, y: topBarY, w: muteW, h: topBarH };
    const rankNow = getRiderRank(this.totalEarnedCoins).current;
    const rankText = `★ Lv.${rankNow.level} ${rankNow.title} · ${this.totalEarnedCoins}币`;
    const estimatedTextW = [...rankText].reduce(
      (sum, ch) => sum + (/[\u4e00-\u9fa5]/.test(ch) ? 11.8 : 6),
      0
    );
    const rankW = Math.min(
      vm.stageWidth - padX * 2 - muteW - vm.s(14),
      Math.max(vm.s(158), vm.s(estimatedTextW + 38))
    );
    const rankPillRect = { x: vm.stageLeft + padX, y: topBarY, w: rankW, h: topBarH };

    const festivalBtnRect = { x: vm.stageLeft + padX, y: sideBtnY, w: sideBtnW, h: sideBtnH };
    const challengeBtnRect = {
      x: vm.stageRight - padX - sideBtnW,
      y: sideBtnY,
      w: sideBtnW,
      h: sideBtnH,
    };

    const levelPillW = Math.min(vm.stageWidth - vm.s(28), vm.s(258));
    const levelPillRect = { x: vm.cx - levelPillW * 0.5, y: pillY, w: levelPillW, h: pillH };

    const ctaW = Math.min(vm.stageWidth - vm.s(40), vm.s(240));
    const ctaRect = { x: vm.cx - ctaW * 0.5, y: ctaY, w: ctaW, h: ctaH };

    const dockPadX = vm.s(20);
    const dockGap = vm.s(12);
    const dockBtnW = (vm.stageWidth - dockPadX * 2 - dockGap * 2) / 3;
    const dockStartX = vm.stageLeft + dockPadX;
    const garageRect = { x: dockStartX, y: dockY, w: dockBtnW, h: dockH };
    const codexRect = { x: dockStartX + dockBtnW + dockGap, y: dockY, w: dockBtnW, h: dockH };
    const leaderboardRect = {
      x: dockStartX + (dockBtnW + dockGap) * 2,
      y: dockY,
      w: dockBtnW,
      h: dockH,
    };

    return {
      ...vm,
      sceneShift,
      dockY,
      ctaY,
      pillY,
      topBarY,
      topBarH,
      titleY,
      sideBtnY,
      heroY,
      heroScale,
      muteRect,
      rankPillRect,
      festivalBtnRect,
      challengeBtnRect,
      levelPillRect,
      ctaRect,
      garageRect,
      codexRect,
      leaderboardRect,
    };
  }

  private getPickupLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const headerY = vm.topPad + vm.s(11);
    const headerH = vm.s(54);
    const backY = vm.topPad + vm.s(14);
    const backSize = vm.s(38);
    const backRect = { x: vm.stageLeft + padX, y: backY, w: backSize, h: backSize };
    const ticketX = backRect.x + backSize + vm.s(10);
    const ticketRect = {
      x: ticketX,
      y: headerY,
      w: vm.stageRight - padX - ticketX,
      h: headerH,
    };
    const tipY = headerY + headerH + vm.s(8);
    const tipH = vm.s(26);
    const tipRect = { x: vm.stageLeft + vm.s(16), y: tipY, w: vm.stageWidth - vm.s(32), h: tipH };

    const footerH = vm.s(74);
    const footerY = vm.h - vm.botPad - footerH - vm.s(12);
    const footerRect = {
      x: vm.stageLeft + vm.s(16),
      y: footerY,
      w: vm.stageWidth - vm.s(32),
      h: footerH,
    };
    const ctaW = Math.min(vm.s(162), footerRect.w * 0.46);
    const confirmCtaRect = {
      x: footerRect.x + footerRect.w - ctaW - vm.s(10),
      y: footerY + (footerH - vm.s(46)) * 0.5,
      w: ctaW,
      h: vm.s(46),
    };

    // Dedicated full-width lower reminder zone reserved above footer (never crowds cards or footer)
    const reminderH = vm.s(30);
    const reminderY = footerY - reminderH - vm.s(8);
    const reminderRect = {
      x: footerRect.x,
      y: reminderY,
      w: footerRect.w,
      h: reminderH,
    };

    // Pagination bar (shown automatically whenever candidate parcels exceed 10 = 5 rows × 2 cols)
    const pageSize = 10;
    const totalCandidates = this.pickup.candidates.length;
    const pageCount = Math.max(1, Math.ceil(totalCandidates / pageSize));
    const hasPages = pageCount > 1;
    const pagerH = hasPages ? vm.s(28) : 0;
    const pagerY = reminderY - (hasPages ? pagerH + vm.s(6) : 0);
    const pagerRect = {
      x: footerRect.x,
      y: pagerY,
      w: footerRect.w,
      h: pagerH,
    };
    const pagerBtnW = Math.min(vm.s(86), footerRect.w * 0.27);
    const prevPageRect = { x: pagerRect.x, y: pagerY, w: pagerBtnW, h: pagerH };
    const nextPageRect = { x: pagerRect.x + pagerRect.w - pagerBtnW, y: pagerY, w: pagerBtnW, h: pagerH };

    const cardsTop = tipY + tipH + vm.s(8);
    const cardsBottom = (hasPages ? pagerY : reminderY) - vm.s(8);
    const cardsAvailH = Math.max(120, cardsBottom - cardsTop);
    return {
      ...vm,
      headerY,
      backY,
      backSize,
      backRect,
      ticketRect,
      tipY,
      tipH,
      tipRect,
      footerY,
      footerH,
      footerRect,
      confirmCtaRect,
      reminderY,
      reminderH,
      reminderRect,
      pageSize,
      pageCount,
      hasPages,
      pagerY,
      pagerH,
      pagerRect,
      prevPageRect,
      nextPageRect,
      cardsTop,
      cardsAvailH,
    };
  }

  private getPackingLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(12);
    const ticketY = vm.topPad + vm.s(11);
    const backSize = vm.s(38);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: backSize, h: backSize };
    const strapW = vm.s(96);
    const strapRect = { x: vm.stageRight - padX - strapW, y: topY, w: strapW, h: backSize };
    const coachY = Math.max(topY + backSize + vm.s(8), ticketY + vm.s(50));
    const coachH = vm.s(24);
    const coachRect = {
      x: vm.stageLeft + padX,
      y: coachY,
      w: vm.stageWidth - padX * 2,
      h: coachH,
    };
    // The static coach strip is gone; the summary ticket moves up into its space.
    const summaryY = coachY;
    const summaryH = vm.s(38);
    const summaryRect = {
      x: vm.stageLeft + padX,
      y: summaryY,
      w: vm.stageWidth - padX * 2,
      h: summaryH,
    };
    const btnH = vm.s(48);
    const btnY = vm.h - vm.botPad - btnH - vm.s(16);
    const actGap = vm.s(10);
    const rotateW = vm.s(98);
    const rotateRect = { x: vm.stageLeft + vm.s(14), y: btnY, w: rotateW, h: btnH };
    const departX = rotateRect.x + rotateW + actGap;
    const departRect = {
      x: departX,
      y: btnY - vm.s(2),
      w: vm.stageRight - vm.s(14) - departX,
      h: btnH + vm.s(2),
    };
    const twoRowTray = this.packing.tray.length > 7;
    const trayPanelH = vm.s(twoRowTray ? 100 : 70);
    // Keep a clear >=14px breathing gap between the tray card and the bottom button row.
    const trayPanelY = btnY - trayPanelH - vm.s(14);
    const trayPanelRect = {
      x: vm.stageLeft + padX,
      y: trayPanelY,
      w: vm.stageWidth - padX * 2,
      h: trayPanelH,
    };
    const trayItemY = trayPanelY + vm.s(twoRowTray ? 8 : 10);
    // Mount strip (front hook / side rails / bed) sits between the bay and the tray.
    const mountSlots = this.getMountSlots();
    const mountH = mountSlots.length > 0 ? vm.s(44) : 0;
    const mountY = trayPanelY - mountH - (mountH > 0 ? vm.s(8) : 0);
    const mountGap = vm.s(6);
    const mountSlotW = Math.min(
      vm.s(76),
      (vm.stageWidth - padX * 2 - mountGap * Math.max(0, mountSlots.length - 1)) /
        Math.max(1, mountSlots.length)
    );
    const mountTotalW = mountSlots.length * mountSlotW + Math.max(0, mountSlots.length - 1) * mountGap;
    const mountStartX = vm.cx - mountTotalW * 0.5;
    const mountRects = mountSlots.map((sl, i) => ({
      ...sl,
      rect: { x: mountStartX + i * (mountSlotW + mountGap), y: mountY, w: mountSlotW, h: mountH },
    }));
    // Dedicated loading-bay card that separates the cargo stage from the street backdrop.
    const stageBottom = (mountH > 0 ? mountY : trayPanelY) - vm.s(12);
    const baseY = stageBottom - vm.s(30);
    const stageTop = summaryY + summaryH + vm.s(8);
    const availH = Math.max(90, baseY - stageTop - vm.s(50));
    const maxUnitW = Math.floor((vm.stageWidth - vm.s(72)) / Math.max(2, this.packing.towerWidth));
    // Fill the bay vertically: a small fixed cell size left a large empty card above the grid.
    const unit = Math.max(
      vm.s(24),
      Math.min(vm.s(96), maxUnitW, Math.floor(availH / Math.max(5, this.packing.towerHeightLimit)))
    );
    return {
      ...vm,
      topY,
      ticketY,
      backSize,
      backRect,
      strapRect,
      coachY,
      coachH,
      coachRect,
      summaryY,
      summaryH,
      summaryRect,
      btnY,
      btnH,
      rotateRect,
      departRect,
      trayPanelY,
      trayPanelH,
      trayPanelRect,
      trayItemY,
      baseY,
      unit,
      stageTop,
      stageBottom,
      mountRects,
    };
  }

  /** Mount slots unlocked by the current vehicle + rack. */
  private getMountSlots(): { id: string; kind: MountSlotId }[] {
    // Tutorial levels stay clean: no mount slots until the player has a real upgrade.
    if (this.currentLevel <= 4) return [];
    const veh = this.getCurrentVehicle();
    const box = this.getCurrentBox();
    const slots: { id: string; kind: MountSlotId }[] = [];
    for (let i = 0; i < Math.min(2, veh.frontSlots); i++) {
      slots.push({ id: `front_hook_${i + 1}`, kind: 'front_hook' });
    }
    for (let i = 0; i < Math.min(2, box.sideSlots); i++) {
      const left = i % 2 === 0;
      slots.push({ id: left ? 'side_left_1' : 'side_right_1', kind: left ? 'side_left' : 'side_right' });
    }
    for (let i = 0; i < veh.bedCapacity; i++) {
      slots.push({ id: `bed_${i + 1}`, kind: 'bed' });
    }
    return slots;
  }

  /** Extra pickup shelf variety unlocked by vehicle mounts and larger racks (Lv.5+ only). */
  private getPickupUpgradeBonus(): number {
    if (this.currentLevel <= 4) return 0;
    const veh = this.getCurrentVehicle();
    const box = this.getCurrentBox();
    const mountSlots = Math.min(2, veh.frontSlots) + Math.min(2, box.sideSlots) + veh.bedCapacity;
    const rackBonus = box.id === 'b3' ? 2 : box.id === 'b2' || box.id === 'b1' ? 1 : 0;
    return mountSlots + rackBonus;
  }

  /** Current vehicle + rack capacity profile for dynamic Pickup volume & mount evaluation. */
  private getVehicleCapacityProfile(): VehicleCapacityProfile {
    const veh = this.getCurrentVehicle();
    const box = this.getRunBox();
    const lv = this.getActiveLevelConfig().level;
    return {
      rackUnits: box.towerWidth * box.towerHeight,
      frontSlots: lv <= 4 ? 0 : Math.min(2, veh.frontSlots),
      sideSlots: lv <= 4 ? 0 : Math.min(2, box.sideSlots),
      bedSlots: lv <= 4 ? 0 : veh.bedCapacity,
    };
  }

  private formatStopBadge(stopOrder?: number): string {
    if (!stopOrder || stopOrder < 1) return '';
    const circles = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭'];
    return circles[stopOrder - 1] ?? `${stopOrder}`;
  }

  /** Small rear-view window: watch your own tower sway, mounts, and live balance gauge while driving. */
  private renderCargoWindow(ctx: CanvasRenderingContext2D): void {
    const dl = this.getDrivingControlsLayout();
    const stack = this.getTowerStack();
    const w = dl.s(72);
    const h = dl.s(106);
    const x = dl.stageLeft + dl.s(8);
    const y = dl.topPad + dl.s(244);
    const risk = Math.min(1, this.towerRisk);
    const riskColor = risk > 0.7 ? '#DC2626' : risk > 0.4 ? '#D97706' : '#16A34A';

    ctx.save();
    ctx.globalAlpha = 0.94;
    spriteManager.drawCelPanel(ctx, x, y, w, h, dl.s(10), '#FFFDF5', '#D9B98C', dl.lw(2));
    if (risk > 0.6 || this.towerDrop) {
      const pulse = this.towerDrop ? 1 : 0.45 + 0.55 * Math.sin(this.visualTime * 8);
      ctx.strokeStyle = this.towerDrop
        ? '#DC2626'
        : `rgba(220, 38, 38, ${0.35 + 0.5 * pulse})`;
      ctx.lineWidth = dl.lw(this.towerDrop ? 3 : 2.4);
      ctx.beginPath();
      ctx.roundRect(x - dl.s(2), y - dl.s(2), w + dl.s(4), h + dl.s(4), dl.s(12));
      ctx.stroke();
      if (this.towerDrop) {
        ctx.fillStyle = '#DC2626';
        ctx.font = `900 ${dl.font(10, 8.5)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, this.towerDrop.items.length >= 2 ? '!!' : '!', x + w - dl.s(10), y + dl.s(9));
      }
    }

    ctx.fillStyle = '#7C4A21';
    ctx.font = `900 ${dl.font(8.2, 7.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tempCount = this.hookParcels.length + this.sideParcels.length + this.bedParcels.length;
    ResourceManager.drawText(ctx, tempCount > 0 ? `货塔+${tempCount}` : '货塔', x + dl.s(6), y + dl.s(9));
    ctx.fillStyle = riskColor;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, risk > 0.7 ? '危' : risk > 0.4 ? '晃' : '稳', x + w - dl.s(6), y + dl.s(9));

    // Mini spirit-level balance & centrifugal G-load gauge inside rear-view window
    const liveRig = this.getLiveRigPhysics();
    const liveComNorm = liveRig.comNorm;
    const sway = Math.max(-1, Math.min(1, this.towerSway / 12));
    const bubbleNorm = Math.max(-1, Math.min(1, liveComNorm * 0.75 + sway * 0.45));
    const lvlW = w - dl.s(14);
    const lvlH = dl.s(6);
    const lvlX = x + dl.s(7);
    const lvlY = y + dl.s(17);
    ctx.fillStyle = 'rgba(74, 44, 24, 0.14)';
    ctx.beginPath();
    ctx.roundRect(lvlX, lvlY, lvlW, lvlH, lvlH * 0.5);
    ctx.fill();
    ctx.fillStyle = 'rgba(22, 163, 74, 0.25)';
    ctx.fillRect(lvlX + lvlW * 0.35, lvlY, lvlW * 0.3, lvlH);
    const bubbleCol = Math.abs(bubbleNorm) > 0.6 ? '#DC2626' : Math.abs(bubbleNorm) > 0.32 ? '#D97706' : '#16A34A';
    const bubbleX = lvlX + lvlW * 0.5 + bubbleNorm * (lvlW * 0.5 - dl.s(3.5));
    ctx.fillStyle = bubbleCol;
    ctx.beginPath();
    ctx.arc(bubbleX, lvlY + lvlH * 0.5, dl.s(3.2), 0, Math.PI * 2);
    ctx.fill();
    if ((Math.abs(liveComNorm) > 0.16 || liveRig.handlingTier !== 'planted') && stack.length > 0) {
      const warnText =
        liveRig.handlingTier === 'uncontrollable'
          ? liveComNorm < 0
            ? '⚠️偏左失控'
            : liveComNorm > 0
              ? '⚠️偏右失控'
              : '⚠️过高失控'
          : liveComNorm < -0.16
            ? '⬅偏左甩'
            : liveComNorm > 0.16
              ? '偏右甩➡'
              : '离心偏高';
      ctx.fillStyle = liveRig.handlingTier === 'uncontrollable' || Math.abs(liveComNorm) > 0.42 ? '#DC2626' : '#B45309';
      ctx.font = `bold ${dl.font(7.0, 6.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, warnText, x + w * 0.5, y + dl.s(29), w - dl.s(8));
    }

    const baseX = x + w * 0.5;
    const baseY = y + h - dl.s(14);
    const shown = stack.slice(-6);
    let cursor = 0;
    shown.forEach((p, i) => {
      const bw = dl.s(10 + (p.w - 1) * 5);
      const bh = dl.s(6 + (p.h - 1) * 3);
      const whip = sway * dl.s(2.4 + i * 1.1);
      const px = baseX + dl.s((p.towerX ?? 0) * 4) + whip;
      const py = baseY - cursor - bh;
      const isTop = i === shown.length - 1;
      const topColor = isTop ? riskColor : '#3A2111';
      if (isTop && risk > 0.55) {
        ctx.shadowColor = riskColor;
        ctx.shadowBlur = dl.s(7);
      }
      ctx.fillStyle =
        p.type === 'fragile'
          ? '#F9B6C4'
          : p.type === 'fresh'
            ? '#BFE4FA'
            : p.type === 'long'
              ? '#F5D6A8'
              : p.type === 'fan'
                ? '#D7DEE8'
                : '#F3D3A4';
      ctx.strokeStyle = topColor;
      ctx.lineWidth = dl.lw(isTop ? 2 : 1.1);
      ctx.beginPath();
      ctx.roundRect(px - bw * 0.5, py, bw, bh, 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (isTop) {
        ctx.fillStyle = riskColor;
        ctx.beginPath();
        ctx.moveTo(px, py - dl.s(6.5));
        ctx.lineTo(px - dl.s(3.4), py - dl.s(1.6));
        ctx.lineTo(px + dl.s(3.4), py - dl.s(1.6));
        ctx.closePath();
        ctx.fill();
      }
      cursor += bh + dl.s(1.4);
    });

    // Mini mounted cargo visuals: side rails, bed boxes, front hook
    this.sideParcels.slice(0, 2).forEach((sp, i) => {
      const side = sp.mountKind === 'side_right' ? 1 : sp.mountKind === 'side_left' ? -1 : i % 2 === 0 ? -1 : 1;
      ctx.fillStyle = '#F5D6A8';
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = dl.lw(1.1);
      ctx.beginPath();
      ctx.roundRect(baseX + side * dl.s(19) - dl.s(2.5), baseY - dl.s(22), dl.s(5), dl.s(17), 1.5);
      ctx.fill();
      ctx.stroke();
    });
    this.bedParcels.slice(0, 4).forEach((bp, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      ctx.fillStyle = bp.type === 'fragile' ? '#F9B6C4' : '#CBD5E1';
      ctx.strokeStyle = '#3A2111';
      ctx.lineWidth = dl.lw(1);
      ctx.beginPath();
      ctx.roundRect(baseX + side * dl.s(15) - dl.s(4), baseY - dl.s(7) - row * dl.s(7), dl.s(8), dl.s(6), 1.5);
      ctx.fill();
      ctx.stroke();
    });
    if (this.hookParcels.length > 0) {
      ctx.fillStyle = '#CFFAFE';
      ctx.strokeStyle = '#0891B2';
      ctx.lineWidth = dl.lw(1.1);
      ctx.beginPath();
      ctx.roundRect(x + dl.s(6), baseY - dl.s(7), dl.s(7), dl.s(7), 2);
      ctx.fill();
      ctx.stroke();
    }

    if (shown.length === 0) {
      if (tempCount > 0) {
        // Temp hook/side/bed orders still ride the scooter even when the tower is empty.
        ctx.fillStyle = '#CFFAFE';
        ctx.strokeStyle = '#0891B2';
        ctx.lineWidth = dl.lw(1.4);
        ctx.beginPath();
        ctx.roundRect(baseX - dl.s(9), baseY - dl.s(11), dl.s(18), dl.s(10), dl.s(3));
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = '#8C6239';
        ctx.textAlign = 'center';
        ctx.font = `bold ${dl.font(8, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, '空车', baseX, baseY - dl.s(12));
      }
    }

    const barY = y + h - dl.s(5);
    ctx.fillStyle = 'rgba(74, 44, 24, 0.15)';
    ctx.fillRect(x + dl.s(7), barY, w - dl.s(14), dl.s(3));
    ctx.fillStyle = riskColor;
    ctx.fillRect(x + dl.s(7), barY, (w - dl.s(14)) * risk, dl.s(3));
    ctx.restore();
  }

  /** One-off first delivery celebration: slow-mo is already applied in the update loop. */
  private renderFirstDeliveryRibbon(ctx: CanvasRenderingContext2D): void {
    if (this.firstDeliveryBanner <= 0) return;
    const vm = this.getViewportMetrics();
    const alpha = Math.min(1, this.firstDeliveryBanner * 2) * Math.min(1, (1.8 - this.firstDeliveryBanner) * 6 + 0.3);
    const w = Math.min(vm.stageWidth - vm.s(40), vm.s(300));
    const h = vm.s(44);
    const x = vm.cx - w * 0.5;
    const y = vm.topPad + vm.s(96);

    ctx.save();
    ctx.globalAlpha = alpha;
    const glow = ctx.createRadialGradient(vm.cx, y + h * 0.5, 0, vm.cx, y + h * 0.5, w * 0.72);
    glow.addColorStop(0, 'rgba(250, 204, 21, 0.4)');
    glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - vm.s(24), y - vm.s(24), w + vm.s(48), h + vm.s(48));

    ResourceManager.drawCreamPanel(ctx, x, y, w, h, vm.s(12));
    ctx.fillStyle = '#B45309';
    ctx.font = `900 ${vm.font(14, 11)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, `首单送达 · +¥${this.firstDeliveryPayout}`, vm.cx, y + h * 0.36, w - vm.s(24));
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${vm.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `${this.doorstep?.name ?? '街坊'} 签收了你的第一单`, vm.cx, y + h * 0.72, w - vm.s(24));
    ctx.restore();
  }

  /** Persistent "who is next" chip between route-choice gates. */
  private renderTargetChip(ctx: CanvasRenderingContext2D): void {
    const order = this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk);
    if (!order) return;
    const dl = this.getDrivingControlsLayout();
    const { x, y, w, h } = dl.targetRect;
    const secs = this.orderPatienceSec(order.orderId);
    const urgent = order.urgency === 'express';
    const accent = urgent ? '#DC2626' : order.urgency === 'priority' ? '#D97706' : '#15803D';
    const prefix = urgent ? '⚡' : order.urgency === 'priority' ? '★' : '';

    ctx.save();
    ResourceManager.drawCreamPanel(ctx, x, y, w, h, dl.s(11));
    ctx.fillStyle = accent;
    ctx.fillRect(x + dl.s(7), y + dl.s(7), dl.s(4), h - dl.s(14));

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = accent;
    ctx.font = `bold ${dl.font(11, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `${prefix}${order.customerName} · ${order.door}`, x + dl.s(18), y + h * 0.5, w * 0.62);

    ctx.textAlign = 'right';
    ctx.fillStyle = secs <= 6 || urgent ? '#DC2626' : '#6B4226';
    ctx.font = `bold ${dl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `${order.parcelName} · ${secs}s`, x + w - dl.s(10), y + h * 0.5, w * 0.34);
    ctx.restore();
  }

  private getDrivingControlsLayout() {
    const vm = this.getViewportMetrics();
    const pauseW = vm.s(64);
    const pauseH = vm.s(30);
    const pauseX = vm.stageRight - vm.s(10) - pauseW;
    const pauseY = vm.topPad + vm.s(6);
    const pauseRect = { x: pauseX, y: pauseY, w: pauseW, h: pauseH };
    const brakeR = vm.s(40);
    const brakeCx = vm.stageRight - vm.s(54);
    const brakeCy = vm.h - vm.botPad - vm.s(58);
    const brakeRect = { x: brakeCx - brakeR, y: brakeCy - brakeR, w: brakeR * 2, h: brakeR * 2 };
    const hornR = vm.s(25);
    const hornCx = vm.stageRight - vm.s(132);
    const hornCy = vm.h - vm.botPad - vm.s(58);
    const hornRect = { x: hornCx - hornR, y: hornCy - hornR, w: hornR * 2, h: hornR * 2 };
    const boostR = vm.s(26);
    const boostCx = vm.stageRight - vm.s(54);
    const boostCy = vm.h - vm.botPad - vm.s(142);
    const boostRect = { x: boostCx - boostR, y: boostCy - boostR, w: boostR * 2, h: boostR * 2 };
    const cruiseY = vm.h - vm.botPad - vm.s(156);
    const strapR = vm.s(30);
    const strapCx = vm.stageLeft + vm.s(48);
    const strapCy = vm.h - vm.botPad - vm.s(58);
    const strapBtnX = strapCx - strapR;
    const strapBtnY = strapCy - strapR;
    const strapRect = { x: strapBtnX, y: strapBtnY, w: strapR * 2, h: strapR * 2 };
    const repairR = vm.s(30);
    const repairCx = strapCx;
    const repairCy = strapCy - vm.s(78);
    const repairBtnX = repairCx - repairR;
    const repairBtnY = repairCy - repairR;
    const repairRect = { x: repairBtnX, y: repairBtnY, w: repairR * 2, h: repairR * 2 };
    const reviveW = Math.min(vm.stageWidth - vm.s(28), vm.s(315));
    const reviveH = vm.s(210);
    const reviveX = vm.cx - reviveW * 0.5;
    const reviveY = Math.max(vm.topPad + vm.s(55), Math.round((vm.h - reviveH) * 0.46));
    const reviveBtnW = reviveW - vm.s(32);
    const reviveAcceptRect = {
      x: reviveX + vm.s(16),
      y: reviveY + vm.s(104),
      w: reviveBtnW,
      h: vm.s(46),
    };
    const reviveRejectRect = {
      x: reviveX + vm.s(16),
      y: reviveY + vm.s(156),
      w: reviveBtnW,
      h: vm.s(38),
    };
    const pendingW = Math.min(vm.stageWidth - vm.s(28), vm.s(291));
    const pendingH = vm.s(174);
    const pendingX = vm.cx - pendingW * 0.5;
    const pendingY = Math.max(vm.topPad + vm.s(60), Math.round((vm.h - pendingH) * 0.48));
    const pBtnW = (pendingW - vm.s(44)) * 0.5;
    const pendingAcceptRect = {
      x: pendingX + vm.s(16),
      y: pendingY + vm.s(108),
      w: pBtnW,
      h: vm.s(46),
    };
    const pendingRejectRect = {
      x: pendingX + vm.s(28) + pBtnW,
      y: pendingY + vm.s(108),
      w: pBtnW,
      h: vm.s(46),
    };
    const countdownTop = vm.topPad + Math.min(vm.s(114), vm.safeHeight * 0.14);
    const countdownPanelW = Math.min(vm.stageWidth - vm.s(28), vm.s(315));
    const countdownPanelH = Math.max(vm.s(160), Math.min(vm.safeHeight - vm.s(146), vm.s(254)));
    const countdownPanelX = vm.cx - countdownPanelW * 0.5;
    const maxCountdownPanelY = Math.max(countdownTop + vm.s(54), vm.h - vm.botPad - countdownPanelH - vm.s(64));
    const countdownPanelY = Math.min(
      maxCountdownPanelY,
      Math.max(
        countdownTop + vm.s(60),
        Math.round((vm.h - countdownPanelH - vm.s(56)) * 0.46)
      )
    );
    const countdownSkipRect = {
      x: vm.cx - vm.s(89.5),
      y: Math.min(countdownPanelY + countdownPanelH + vm.s(10), vm.h - vm.botPad - vm.s(54)),
      w: vm.s(179),
      h: vm.s(46),
    };
    const hasRightStickers =
      this.fragileDurability > 0 ||
      this.freshTimer > 0 ||
      this.synergyDashTimer > 0 ||
      this.runSynergyParcelIds.size > 0 ||
      this.runFragileShieldCharges > 0 ||
      this.runTowerHeavyLow ||
      this.runCantileverCount > 0 ||
      this.runFanColdChain ||
      this.runHeavyBulldozer ||
      this.runTopDownOrderBonus ||
      (this.runUrgentTopBonus && this.getActiveLevelConfig().level > 4);
    const targetW = hasRightStickers
      ? Math.max(vm.s(190), vm.stageWidth - vm.s(122))
      : Math.min(vm.stageWidth - vm.s(28), vm.s(300));
    const targetH = vm.s(27);
    const targetRect = {
      x: hasRightStickers ? vm.stageLeft + vm.s(10) : vm.cx - targetW * 0.5,
      y: vm.topPad + vm.s(124),
      w: targetW,
      h: targetH,
    };
    return {
      ...vm,
      pauseX,
      pauseY,
      pauseRect,
      brakeRect,
      brakeCx,
      brakeCy,
      brakeR,
      hornRect,
      hornCx,
      hornCy,
      hornR,
      boostRect,
      boostCx,
      boostCy,
      boostR,
      cruiseY,
      strapBtnX,
      strapBtnY,
      strapCx,
      strapCy,
      strapR,
      strapRect,
      repairBtnX,
      repairBtnY,
      repairCx,
      repairCy,
      repairR,
      repairRect,
      reviveX,
      reviveY,
      reviveW,
      reviveH,
      reviveAcceptRect,
      reviveRejectRect,
      pendingX,
      pendingY,
      pendingW,
      pendingH,
      pendingAcceptRect,
      pendingRejectRect,
      countdownTop,
      countdownPanelX,
      countdownPanelY,
      countdownPanelW,
      countdownPanelH,
      countdownSkipRect,
      targetRect,
    };
  }

  private getPausedModalLayout() {
    const vm = this.getViewportMetrics();
    const pw = Math.min(vm.stageWidth - vm.s(28), vm.s(327));
    const ph = Math.min(vm.safeHeight - vm.s(36), vm.s(344));
    const px = vm.cx - pw * 0.5;
    const py = Math.max(vm.topPad + vm.s(18), Math.round((vm.h - ph) * 0.44));
    const innerPad = vm.s(20);
    const toggleGap = vm.s(12);
    const toggleW = (pw - innerPad * 2 - toggleGap) * 0.5;
    const resumeRect = {
      x: px + innerPad,
      y: py + ph * 0.1,
      w: pw - innerPad * 2,
      h: ph * 0.155,
    };
    const muteRect = {
      x: px + innerPad,
      y: py + ph * 0.295,
      w: toggleW,
      h: ph * 0.195,
    };
    const motionRect = {
      x: px + innerPad + toggleW + toggleGap,
      y: py + ph * 0.295,
      w: toggleW,
      h: ph * 0.195,
    };
    const repackRect = {
      x: px + innerPad,
      y: py + ph * 0.54,
      w: pw - innerPad * 2,
      h: ph * 0.145,
    };
    const lobbyRect = {
      x: px + vm.s(54),
      y: py + ph * 0.78,
      w: pw - vm.s(108),
      h: ph * 0.145,
    };
    return {
      ...vm,
      px,
      py,
      pw,
      ph,
      resumeRect,
      muteRect,
      motionRect,
      repackRect,
      lobbyRect,
    };
  }

  /** Compact settlement rows (income / bonus / deduction), shared by layout + render. */
  private getSummaryRows(): [string, string][] {
    const rows: [string, string][] = [];
    const income = this.runFreightEarned + this.runTipEarned + this.runComboBonus;
    rows.push(['跑单收入', `¥${income}`]);
    const extraBonus =
      this.runEventBonus +
      this.runCleanBonus +
      this.runFirstClearBonus +
      this.runFestivalReward +
      this.runRatingBonus;
    if (extraBonus > 0) rows.push(['额外奖励', `+¥${extraBonus}`]);
    if (this.runAdDoubleBonus > 0) rows.push(['🎬 双倍收益', `+¥${this.runAdDoubleBonus}`]);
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
      rows.push(['扣款', bits.join(' · ')]);
    }
    return rows;
  }

  /** Story card shown on the receipt: the last neighbour the player actually delivered to. */
  private getLastNeighborCard(): { name: string; chapterTitle: string; line: string } | null {
    const id = this.lastDeliveredNeighborId;
    if (!id) return null;
    const nb = this.neighbors.find((n) => n.id === id);
    if (!nb) return null;
    let chapter = nb.storyChapters[0];
    for (const ch of nb.storyChapters) {
      if (this.isChapterUnlocked(nb, ch)) chapter = ch;
    }
    return { name: nb.name, chapterTitle: chapter?.title ?? '', line: chapter?.line ?? '' };
  }

  private getSummaryLayout() {
    const vm = this.getViewportMetrics();
    const adEnabled = !this.adBonusClaimed;
    const rw = Math.min(vm.stageWidth - vm.s(28), vm.s(315));
    const btnH = vm.s(42);
    const actionH = vm.s(50);
    const gap = vm.s(8);
    const bottomH = adEnabled ? btnH * 2 + actionH + gap * 2 : btnH + actionH + gap * 2;
    const maxRh = Math.max(
      vm.s(220),
      vm.safeHeight - vm.topPad - vm.botPad - bottomH - vm.s(22)
    );
    // Compact receipt: height follows the actual row count so there is no dead space.
    const showBadge =
      this.newlyUnlockedNames.length > 0 ||
      (this.levelPassed && !this.isFestivalChallenge && !this.challengeMode);
    const rows = this.getSummaryRows();
    const neighborCard = this.getLastNeighborCard();
    const neighborH = neighborCard ? vm.s(54) : 0;
    const causeH = this.settlementCause ? vm.s(44) : 0;
    const rankH = vm.s(44);
    const badgeSpace = showBadge ? vm.s(this.newlyUnlockedNames.length > 1 ? 46 : 36) : 0;
    const rh = Math.min(
      vm.s(176 + rankH + rows.length * 25 + neighborH + causeH + badgeSpace + 48),
      maxRh
    );
    const rx = vm.cx - rw * 0.5;
    const ry = Math.max(
      vm.topPad + vm.s(12),
      Math.round((vm.h - vm.botPad - (rh + gap + bottomH)) * 0.45)
    );
    const posterBtnY = ry + rh + gap;
    const adBtnY = posterBtnY + btnH + gap;
    const actionY = adEnabled ? adBtnY + btnH + gap : posterBtnY + btnH + gap;
    const padX = vm.s(12);
    const innerW = rw - padX * 2;
    const posterBtnRect = { x: rx + padX, y: posterBtnY, w: innerW, h: btnH };
    const adBtnRect = { x: rx + padX, y: adBtnY, w: innerW, h: btnH };
    const actionGap = vm.s(8);
    const nextBtnW = (innerW - actionGap) * 0.57;
    const lobbyBtnW = innerW - actionGap - nextBtnW;
    const nextBtnRect = { x: rx + padX, y: actionY, w: nextBtnW, h: actionH };
    const lobbyBtnRect = {
      x: rx + padX + nextBtnW + actionGap,
      y: actionY,
      w: lobbyBtnW,
      h: actionH,
    };
    return {
      ...vm,
      rx,
      ry,
      rw,
      rh,
      neighborCard,
      btnH,
      actionH,
      adEnabled,
      posterBtnY,
      adBtnY,
      actionY,
      posterBtnRect,
      adBtnRect,
      nextBtnRect,
      lobbyBtnRect,
    };
  }

  private getReceiptPosterLayout() {
    const vm = this.getViewportMetrics();
    const topReserve = vm.s(38);
    const btnH = vm.s(40);
    const btnGapTop = vm.s(12);
    const botReserve = btnH + btnGapTop + vm.s(10);
    const availW = vm.stageWidth - vm.s(28);
    const availH = vm.safeHeight - topReserve - botReserve - vm.s(10);
    const maxPosterWByH = Math.floor(availH * 0.75);
    const pw = Math.max(vm.s(216), Math.min(availW, maxPosterWByH, vm.s(336)));
    const ph = Math.round((pw * 4) / 3);
    const totalH = topReserve + ph + btnGapTop + btnH;
    const startY = Math.max(
      vm.topPad + vm.s(8),
      Math.round(vm.topPad + (vm.safeHeight - totalH) * 0.5)
    );
    const px = Math.round(vm.cx - pw * 0.5);
    const py = startY + topReserve;
    const closeSize = vm.s(28);
    const closeRect = {
      x: px + pw - closeSize,
      y: py - closeSize - vm.s(8),
      w: closeSize,
      h: closeSize,
    };
    const btnGap = vm.s(10);
    const btnY = py + ph + btnGapTop;
    const shareW = Math.round((pw - btnGap) * 0.56);
    const saveW = pw - btnGap - shareW;
    const shareBtnRect = { x: px, y: btnY, w: shareW, h: btnH };
    const saveBtnRect = { x: px + shareW + btnGap, y: btnY, w: saveW, h: btnH };
    const shareRect = { x: px, y: btnY, w: pw, h: btnH };
    return { ...vm, px, py, pw, ph, closeRect, shareRect, shareBtnRect, saveBtnRect };
  }

  private getGarageLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(14);
    const hy = vm.topPad + vm.s(11);
    const backSize = vm.s(38);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: backSize, h: backSize };
    const ticketX = backRect.x + backSize + vm.s(10);
    const ticketRect = {
      x: ticketX,
      y: hy,
      w: vm.stageRight - padX - ticketX,
      h: vm.s(66),
    };
    const tabY = hy + vm.s(78);
    const tabH = vm.s(36);
    const tabGap = vm.s(5);
    const tabStartX = vm.stageLeft + vm.s(16);
    const tabW = (vm.stageWidth - vm.s(32) - tabGap * 4) / 5;
    const listTop = tabY + tabH + vm.s(14);
    const pagerH = vm.s(34);
    const pagerY = vm.h - vm.botPad - pagerH - vm.s(16);
    const pagerBtnW = vm.s(96);
    const pagerPrevRect = { x: vm.stageLeft + vm.s(18), y: pagerY, w: pagerBtnW, h: pagerH };
    const pagerNextRect = {
      x: vm.stageRight - vm.s(18) - pagerBtnW,
      y: pagerY,
      w: pagerBtnW,
      h: pagerH,
    };
    const cardStride = Math.max(
      vm.s(56),
      Math.min(vm.s(122), Math.floor((pagerY - listTop - vm.s(6)) / 4))
    );
    const cardH = Math.max(vm.s(50), Math.min(vm.s(106), cardStride - vm.s(10)));
    const cardX = vm.stageLeft + vm.s(18);
    const cardW = vm.stageWidth - vm.s(36);
    return {
      ...vm,
      topY,
      hy,
      backRect,
      ticketRect,
      tabY,
      tabH,
      tabGap,
      tabStartX,
      tabW,
      listTop,
      pagerY,
      pagerH,
      pagerPrevRect,
      pagerNextRect,
      cardStride,
      cardH,
      cardX,
      cardW,
    };
  }

  private getCodexLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(14);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: vm.s(38), h: vm.s(38) };
    const titleY = vm.topPad + vm.s(32);
    const tabY = vm.topPad + vm.s(56);
    const tabH = vm.s(28);
    const tabGap = vm.s(8);
    const tabStartX = vm.stageLeft + vm.s(18);
    const tabW = (vm.stageWidth - vm.s(36) - tabGap * 3) / 4;
    const gridTop = tabY + tabH + vm.s(12);
    const bioH = Math.min(vm.s(116), Math.max(vm.s(84), vm.safeHeight * 0.175));
    const bioY = vm.h - vm.botPad - bioH - vm.s(14);
    const bioRect = { x: vm.stageLeft + vm.s(18), y: bioY, w: vm.stageWidth - vm.s(36), h: bioH };
    const rowStride = Math.max(
      vm.s(68),
      Math.min(vm.s(220), Math.floor((bioY - gridTop - vm.s(10)) / 2))
    );
    const cardH = Math.max(vm.s(60), Math.min(vm.s(204), rowStride - vm.s(12)));
    const cardGap = vm.s(10);
    const cardStartX = vm.stageLeft + vm.s(18);
    const cardW = (vm.stageWidth - vm.s(36) - cardGap) / 2;
    return {
      ...vm,
      topY,
      backRect,
      titleY,
      tabY,
      tabH,
      tabGap,
      tabStartX,
      tabW,
      gridTop,
      bioH,
      bioY,
      bioRect,
      rowStride,
      cardH,
      cardGap,
      cardStartX,
      cardW,
    };
  }

  private getLeaderboardTabScore(tab: LeaderboardTab): number {
    switch (tab) {
      case 'earnings':
        return this.todayEarnings;
      case 'tower':
        return this.todayBestTowerUnits;
      default:
        return 0;
    }
  }

  private getLeaderboardLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(14);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: vm.s(38), h: vm.s(38) };
    const titleY = vm.topPad + vm.s(28);
    const noteY = vm.topPad + vm.s(44);
    const tabY = vm.topPad + vm.s(54);
    const tabH = vm.s(32);
    const tabGap = vm.s(4);
    const tabStartX = vm.stageLeft + vm.s(16);
    const tabW = (vm.stageWidth - vm.s(32) - tabGap * 1) / 2;
    const playerCardY = tabY + tabH + vm.s(8);
    const playerCardH = vm.s(62);
    const playerCardRect = {
      x: vm.stageLeft + vm.s(16),
      y: playerCardY,
      w: vm.stageWidth - vm.s(32),
      h: playerCardH,
    };
    const ctaH = vm.s(48);
    const ctaY = vm.h - vm.botPad - ctaH - vm.s(14);
    const ctaRect = {
      x: vm.stageLeft + vm.s(22),
      y: ctaY,
      w: vm.stageWidth - vm.s(44),
      h: ctaH,
    };
    const percentileH = vm.s(56);
    const percentileRect = {
      x: vm.stageLeft + vm.s(16),
      y: playerCardY,
      w: vm.stageWidth - vm.s(32),
      h: percentileH,
    };
    const listTop = playerCardY + percentileH + vm.s(8);
    const rowStride = Math.max(
      vm.s(24),
      Math.min(vm.s(78), Math.floor((ctaY - listTop - vm.s(6)) / 6))
    );
    const rowH = Math.max(vm.s(22), Math.min(vm.s(70), rowStride - vm.s(6)));
    const rowX = vm.stageLeft + vm.s(16);
    const rowW = vm.stageWidth - vm.s(32);
    return {
      ...vm,
      topY,
      backRect,
      titleY,
      noteY,
      tabY,
      tabH,
      tabGap,
      tabStartX,
      tabW,
      playerCardY,
      playerCardH,
      playerCardRect,
      ctaY,
      ctaH,
      ctaRect,
      listTop,
      rowStride,
      rowH,
      rowX,
      rowW,
      percentileRect,
    };
  }

  private getLevelMapLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(14);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: vm.s(38), h: vm.s(38) };
    const titleY = vm.topPad + vm.s(32);
    const tabY = vm.topPad + vm.s(56);
    const tabH = vm.s(34);
    const tabGap = vm.s(4);
    const tabStartX = vm.stageLeft + padX;
    const tabW = (vm.stageWidth - padX * 2 - tabGap * 5) / 6;
    const subTitleY = tabY + tabH + vm.s(18);
    const gridTop = subTitleY + vm.s(10);
    const availH = Math.max(140, vm.h - vm.botPad - gridTop - vm.s(12));
    const rowStride = Math.min(vm.s(186), Math.floor(availH / 3));
    const cellH = Math.max(vm.s(44), rowStride - vm.s(10));
    const cellGap = vm.s(8);
    const gridLeft = vm.stageLeft + padX;
    const cellW = (vm.stageWidth - padX * 2 - cellGap * 2) / 3;
    return {
      ...vm,
      topY,
      backRect,
      titleY,
      tabY,
      tabH,
      tabGap,
      tabStartX,
      tabW,
      subTitleY,
      gridTop,
      rowStride,
      cellH,
      cellGap,
      gridLeft,
      cellW,
    };
  }

  private unlockStreakSkin(): void {
    if (this.unlockedSkins.includes(SIGN_IN_SKIN_ID)) return;
    this.unlockedSkins.push(SIGN_IN_SKIN_ID);
    platform.saveData('unlockedSkins', this.unlockedSkins);
  }

  private showSignInDoubleAd(): void {
    if (!REWARDED_AD_UNIT_ID || this.adShowing) return;
    if (dailySystem.snapshot.signInDoubled) return;
    this.adShowing = true;
    track('ad_request', { placement: 'signin_double' });
    platform.showRewardedAd(REWARDED_AD_UNIT_ID, (ok) => {
      this.adShowing = false;
      track('ad_result', { placement: 'signin_double', ok });
      if (!ok) {
        this.showNotice('广告未完成，未获得双倍');
        return;
      }
      const bonus = dailySystem.claimSignInDouble();
      if (bonus > 0) {
        this.addEarnedCoins(bonus);
        this.saveProgress();
        track('signin_double', { reward: bonus });
        this.showNotice(`签到双倍 +${bonus} 金币`);
        platform.playSound('upgrade');
      }
    });
  }

  private getChallengeHubLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(14);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: vm.s(38), h: vm.s(38) };
    const titleY = vm.topPad + vm.s(32);
    const subY = vm.topPad + vm.s(52);
    const signInY = subY + vm.s(14);
    const signInH = vm.s(104);
    const signInRect = {
      x: vm.stageLeft + vm.s(18),
      y: signInY,
      w: vm.stageWidth - vm.s(36),
      h: signInH,
    };
    const cardY = signInY + signInH + vm.s(12);
    const cardH = Math.min(
      vm.s(196),
      Math.max(vm.s(176), vm.h - vm.botPad - cardY - vm.s(76))
    );
    const cardRect = {
      x: vm.stageLeft + vm.s(18),
      y: cardY,
      w: vm.stageWidth - vm.s(36),
      h: cardH,
    };
    const ctaH = vm.s(42);
    const ctaRect = {
      x: cardRect.x + vm.s(14),
      y: cardY + cardH - ctaH - vm.s(14),
      w: cardRect.w - vm.s(28),
      h: ctaH,
    };
    const signBtnW = vm.s(92);
    const signBtnH = vm.s(32);
    const signBtnRect = {
      x: signInRect.x + signInRect.w - signBtnW - vm.s(12),
      y: signInRect.y + vm.s(56),
      w: signBtnW,
      h: signBtnH,
    };
    const noteY = cardY + cardH + vm.s(18);
    return {
      ...vm,
      topY,
      backRect,
      titleY,
      subY,
      signInY,
      signInH,
      signInRect,
      cardY,
      cardH,
      cardRect,
      ctaH,
      ctaRect,
      signBtnRect,
      noteY,
    };
  }

  private getFestivalLayout() {
    const vm = this.getViewportMetrics();
    const padX = vm.s(14);
    const topY = vm.topPad + vm.s(14);
    const backRect = { x: vm.stageLeft + padX, y: topY, w: vm.s(38), h: vm.s(38) };
    const titleY = vm.topPad + vm.s(32);
    const subY = vm.topPad + vm.s(52);
    const cardX = vm.stageLeft + vm.s(18);
    const cardW = vm.stageWidth - vm.s(36);
    const gap = vm.s(14);
    const availTop = subY + vm.s(18);
    const noteH = vm.s(34);
    const avail = Math.max(320, vm.h - vm.botPad - availTop - noteH - vm.s(10));
    const cardH = Math.min(vm.s(230), Math.max(vm.s(160), Math.floor((avail - gap) / 2)));
    const eventRect = { x: cardX, y: availTop, w: cardW, h: cardH };
    const endlessRect = { x: cardX, y: availTop + cardH + gap, w: cardW, h: cardH };
    const ctaH = vm.s(40);
    const eventCta = {
      x: cardX + vm.s(14),
      y: eventRect.y + cardH - ctaH - vm.s(12),
      w: cardW - vm.s(28),
      h: ctaH,
    };
    const endlessCta = {
      x: cardX + vm.s(14),
      y: endlessRect.y + cardH - ctaH - vm.s(12),
      w: cardW - vm.s(28),
      h: ctaH,
    };
    const noteY = endlessRect.y + cardH + vm.s(18);
    return { ...vm, backRect, titleY, subY, eventRect, endlessRect, eventCta, endlessCta, noteY, cardH };
  }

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
    if (this.state === 'PICKUP') {
      const pLayout = this.getPickupLayout();
      const firstCard = this.getPickupCardRect(0);
      const cardTarget = {
        x: firstCard.x + firstCard.w * 0.5,
        y: firstCard.y + firstCard.h * 0.5,
        w: firstCard.w,
        h: firstCard.h,
      };
      // Empty road below the cards: a long leader line points back up at the card.
      const freeBubbleY = pLayout.footerY - pLayout.s(104);
      if (level === 1) {
        if (this.pickup.count === 0) {
          return { text: '① 点选 1 件包裹', y: freeBubbleY, bubbleY: freeBubbleY, target: cardTarget };
        }
        return {
          text: '② 点右下「扫码装车」',
          y: pLayout.footerY - pLayout.s(6),
          target: {
            x: pLayout.confirmCtaRect.x + pLayout.confirmCtaRect.w * 0.5,
            y: pLayout.confirmCtaRect.y + pLayout.confirmCtaRect.h * 0.5,
            w: pLayout.confirmCtaRect.w,
            h: pLayout.confirmCtaRect.h,
          },
        };
      }
      if (level === 2) {
        return { text: '挑 2 件 · 最上面那件先送', y: freeBubbleY, bubbleY: freeBubbleY, target: cardTarget };
      }
      if (level === 3) {
        return { text: '电扇重、信件轻 · 两件都选上', y: freeBubbleY, bubbleY: freeBubbleY, target: cardTarget };
      }
      if (level === 4) {
        return { text: '挑 2 件 · 双门 2 选 1 + 送达 1 个临时单', y: freeBubbleY, bubbleY: freeBubbleY, target: cardTarget };
      }
      return { text: '挑 2 件不同目的地，路上要选门', y: freeBubbleY, bubbleY: freeBubbleY, target: cardTarget };
    }
    if (this.state === 'PACKING') {
      const pk = this.getPackingLayout();
      const trayTarget = {
        x: pk.trayPanelRect.x + pk.trayPanelRect.w * 0.5,
        y: pk.trayPanelRect.y + pk.trayPanelRect.h * 0.48,
        w: pk.trayPanelRect.w - pk.s(16),
        h: pk.s(56),
      };
      const departTarget = {
        x: pk.departRect.x + pk.departRect.w * 0.5,
        y: pk.departRect.y + pk.departRect.h * 0.5,
        w: pk.departRect.w,
        h: pk.departRect.h,
      };
      const strapTarget = {
        x: pk.strapRect.x + pk.strapRect.w * 0.5,
        y: pk.strapRect.y + pk.strapRect.h * 0.5,
        w: pk.strapRect.w,
        h: pk.strapRect.h,
      };
      if (level === 1) {
        if (this.packing.placed.length === 0) {
          return { text: '① 点包裹放上货架（最上面那件先送）', y: pk.stageTop + pk.s(84), target: trayTarget };
        }
        return { text: '② 点下方「出发派送」', y: pk.btnY - pk.s(38), target: departTarget };
      }
      if (level === 2) {
        if (!this.strapBound && this.strapsRemaining > 0) {
          return { text: '先点右上「绑带」稳住货塔', y: pk.coachY, target: strapTarget };
        }
        if (this.packing.placed.length === 0) {
          return { text: '把包裹叠上货架', y: pk.stageTop + pk.s(84), target: trayTarget };
        }
        return { text: '点下方「出发派送」', y: pk.btnY - pk.s(38), target: departTarget };
      }
      if (level === 3) {
        if (this.packing.placed.length === 0) {
          return { text: '先把电扇放底层', y: pk.stageTop + pk.s(84), target: trayTarget };
        }
        if (this.packing.placed.length < 2) {
          return { text: '再把信件叠在上面', y: pk.stageTop + pk.s(84), target: trayTarget };
        }
        return { text: '重的在底、轻的在顶 · 出发', y: pk.btnY - pk.s(38), target: departTarget };
      }
      if (level === 4) {
        if (this.packing.placed.length === 0) {
          return { text: '把两单叠稳，路上还有临时单', y: pk.stageTop + pk.s(84), target: trayTarget };
        }
        return { text: '点下方「出发派送」', y: pk.btnY - pk.s(38), target: departTarget };
      }
      if (this.packing.placed.length < 2) {
        return { text: '把两件都叠稳', y: pk.stageTop + pk.s(84), target: trayTarget };
      }
      return { text: '点下方「出发派送」', y: pk.btnY - pk.s(38), target: departTarget };
    }
    if (this.state === 'DRIVING') {
      const vm = this.getViewportMetrics();
      const hintY = Math.round(vm.h * 0.45);
      const driveTarget = {
        x: vm.cx,
        y: vm.playerY - 12 * vm.ws,
        w: 120 * vm.ws,
        h: 120 * vm.ws,
      };
      const goal = this.getActiveLevelConfig().goalDeliveries;
      if (level === 1) {
        if (!this.tutorialSwiped) return { text: '① 向右滑到中间门面', y: hintY, target: driveTarget };
        return this.runDeliveries < goal
          ? { text: '② 塔顶那件先送，驶入绿色门面', y: hintY, target: driveTarget }
          : null;
      }
      if (level === 2) {
        return this.runDeliveries < goal
          ? { text: '转弯慢一点，送达 2 单', y: hintY, target: driveTarget }
          : null;
      }
      if (level === 3) {
        return this.runDeliveries < goal
          ? { text: '过弯慢一点，别让货塔甩', y: hintY, target: driveTarget }
          : null;
      }
      if (level === 4) {
        return this.runDeliveries < goal || this.runRoadPickups < 1
          ? { text: '双门 2 选 1 · 先送急的；把临时单送到', y: hintY, target: driveTarget }
          : null;
      }
      return this.runDeliveries < goal
        ? { text: '两扇门选一扇 · 只送塔顶两件', y: hintY, target: driveTarget }
        : null;
    }
    return null;
  }

  /** Draws a pulsing ring on the target control and a pointer from the hint strip. */
  private renderTutorialTarget(ctx: CanvasRenderingContext2D, t: { x: number; y: number; w: number; h: number }): void {
    const vm = this.getViewportMetrics();
    const pulse = platform.getReducedMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(this.visualTime * 5);
    const pad = vm.s(4);
    const r = vm.s(12);
    ctx.save();
    ctx.strokeStyle = `rgba(217, 119, 6, ${0.55 + pulse * 0.4})`;
    ctx.lineWidth = vm.lw(2.5 + pulse);
    ctx.setLineDash([vm.s(6), vm.s(4)]);
    ctx.beginPath();
    ctx.roundRect(t.x - t.w / 2 - pad, t.y - t.h / 2 - pad, t.w + pad * 2, t.h + pad * 2, r);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * Anchored coach callout: a speech bubble with an arrow pointing at the control.
   * Much harder to ignore than the old fixed strip / center toast.
   */
  private renderCoachCallout(
    ctx: CanvasRenderingContext2D,
    data: {
      text: string;
      icon?: string;
      tone?: 'tip' | 'blocked' | 'success';
      target?: { x: number; y: number; w: number; h: number };
      showSkip?: boolean;
      fixedY?: number;
      alpha?: number;
    }
  ): void {
    const vm = this.getViewportMetrics();
    const tone = data.tone ?? 'tip';
    const palette = {
      tip: { border: '#D97706', fill: '#FFFBEB', ink: '#92400E' },
      blocked: { border: '#DC2626', fill: '#FEF2F2', ink: '#991B1B' },
      success: { border: '#16A34A', fill: '#F0FDF4', ink: '#166534' },
    }[tone];
    const alpha = Math.max(0, Math.min(1, data.alpha ?? 1));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `bold ${vm.font(11, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const maxBubbleW = Math.min(vm.stageWidth - vm.s(32), vm.s(300));
    const textW = Math.min(maxBubbleW - vm.s(64), ctx.measureText(data.text).width);
    const skipW = data.showSkip ? vm.s(44) : vm.s(0);
    const bw = Math.max(vm.s(158), Math.min(maxBubbleW, textW + vm.s(52) + skipW));
    const bh = vm.s(38);

    let bx = vm.cx - bw * 0.5;
    let by = data.fixedY ?? Math.round(vm.h * 0.3);
    const pinnedY = data.fixedY !== undefined;
    if (data.target) {
      bx = Math.max(
        vm.stageLeft + vm.s(8),
        Math.min(vm.stageRight - vm.s(8) - bw, data.target.x - bw * 0.5)
      );
      if (!pinnedY) {
        const top = data.target.y - data.target.h / 2;
        const bottom = data.target.y + data.target.h / 2;
        const above = top - bh - vm.s(16);
        const headerFloor = vm.topPad + vm.s(72);
        if (above >= headerFloor) {
          by = above;
        } else if (above >= vm.topPad + vm.s(8)) {
          by = headerFloor;
        } else {
          by = Math.min(vm.h - vm.s(12) - bh, bottom + vm.s(16));
        }
      }
    }

    // Shadow + cream panel
    ctx.fillStyle = 'rgba(40, 22, 10, 0.20)';
    ctx.beginPath();
    ctx.roundRect(bx + vm.s(2), by + vm.s(3), bw, bh, vm.s(13));
    ctx.fill();
    spriteManager.drawCelPanel(ctx, bx, by, bw, bh, vm.s(13), palette.fill, palette.border, vm.lw(2.2));

    // Leader line + arrowhead that always lands on the target edge.
    if (data.target) {
      const top = data.target.y - data.target.h / 2;
      const bottom = data.target.y + data.target.h / 2;
      const ax = Math.max(bx + vm.s(14), Math.min(bx + bw - vm.s(14), data.target.x));
      const bubbleBottom = by + bh;
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = vm.lw(2);
      ctx.fillStyle = palette.border;
      ctx.setLineDash([vm.s(4), vm.s(4)]);
      if (bubbleBottom <= top - vm.s(2)) {
        // Bubble above target: line down, arrowhead at the target top.
        ctx.beginPath();
        ctx.moveTo(ax, bubbleBottom);
        ctx.lineTo(ax, top - vm.s(2));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(ax - vm.s(6), top - vm.s(10));
        ctx.lineTo(ax + vm.s(6), top - vm.s(10));
        ctx.lineTo(ax, top - vm.s(1));
        ctx.closePath();
        ctx.fill();
      } else if (by >= bottom + vm.s(2)) {
        // Bubble below target: line up, arrowhead at the target bottom.
        ctx.beginPath();
        ctx.moveTo(ax, by);
        ctx.lineTo(ax, bottom + vm.s(2));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(ax - vm.s(6), bottom + vm.s(10));
        ctx.lineTo(ax + vm.s(6), bottom + vm.s(10));
        ctx.lineTo(ax, bottom + vm.s(1));
        ctx.closePath();
        ctx.fill();
      }
    }

    // Icon badge
    ctx.fillStyle = palette.border;
    ctx.beginPath();
    ctx.arc(bx + vm.s(20), by + bh * 0.5, vm.s(11), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `${vm.font(12, 10)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, data.icon ?? '👆', bx + vm.s(20), by + bh * 0.5 + vm.s(0.5));

    // Text
    ctx.fillStyle = palette.ink;
    ctx.font = `bold ${vm.font(11, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, 
      data.text,
      bx + vm.s(38),
      by + bh * 0.5,
      bw - vm.s(54) - (data.showSkip ? vm.s(42) : vm.s(0))
    );

    if (data.showSkip) {
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'right';
      ctx.font = `bold ${vm.font(9, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '跳过 ›', bx + bw - vm.s(10), by + bh * 0.5);
      this.tutorialSkipHit = {
        x: bx + bw - vm.s(52),
        y: by + vm.s(4),
        w: vm.s(48),
        h: bh - vm.s(8),
      };
    }
    ctx.restore();
  }

  private renderTutorialHint(ctx: CanvasRenderingContext2D, hint: TutorialHint): void {
    if (!hint.text) {
      this.tutorialSkipHit = null;
      return;
    }
    if (hint.target) this.renderTutorialTarget(ctx, hint.target);
    this.renderCoachCallout(ctx, {
      text: hint.text,
      icon: '👆',
      tone: 'tip',
      target: hint.target,
      showSkip: true,
      fixedY: hint.bubbleY,
    });
  }

  private updatePickupState(_dt: number): void {
    // Pickup shelf idle tick (selection is tap-driven)
  }

  /** Opens the courier station shelf: the player chooses which parcels to load. */
  public startPicking(festival?: FestivalId, challenge?: ChallengeMode, replaySeed?: number): void {
    this.rolloverTodayStats();
    this.isFestivalChallenge = !!festival;
    this.pickupSeed = replaySeed ?? Math.floor(Math.random() * 0x7fffffff);
    this.l2BalanceShown = false;
    this.activeFestival = festival ?? null;
    this.challengeMode = challenge ?? null;
    if (challenge) {
      track('challenge_start', { mode: challenge, level: this.currentLevel });
    }
    this.dailyRng = challenge === 'daily' ? this.createDailyRng() : this.mulberry32(this.pickupSeed);
    this.obstacleManager.rng = this.dailyRng ?? Math.random;
    this.runSpecialNeighbors.clear();
    this.syncPhaseWithLevel();
    if (this.failStreakLevel !== this.currentLevel) {
      this.failStreak = 0;
      this.failStreakLevel = this.currentLevel;
    }
    this.runRankUpFrom = null;
    const acc = this.getCurrentAccessory();
    const rank = getRiderRank(this.totalEarnedCoins).current;
    const levelCfg = this.getActiveLevelConfig();
    const bandStart = levelCfg.level >= 5 && (levelCfg.level - 5) % 5 === 0;
    this.focusTipBanner = null;
    this.focusTipTimer = 0;
    if (
      bandStart &&
      levelCfg.focusTip &&
      !platform.loadData<boolean>(`focusIntro_${levelCfg.level}`, false)
    ) {
      platform.saveData(`focusIntro_${levelCfg.level}`, true);
      this.focusTipBanner = levelCfg.focusTip;
      this.focusTipTimer = 8;
      track('focus_intro', { level: levelCfg.level, tip: levelCfg.focusTip });
    }
    this.runDestinationPool = this.getDestinationPool(levelCfg);
    this.pickup.init(
      acc.freshBonusSec,
      acc.fragileExtraDurability,
      rank,
      levelCfg,
      levelCfg.mechanics.urgency,
      this.dailyRng ?? Math.random,
      this.runDestinationPool.map((n) => n.id),
      this.getPickupUpgradeBonus()
    );
    this.applySpecialOrder(levelCfg);
    this.applySpecialQuestOrder(levelCfg);
    const festivalDef = getFestivalById(festival);
    if (festivalDef?.parcelNames) {
      for (const parcel of this.pickup.candidates) {
        const themed = festivalDef.parcelNames[parcel.type];
        if (themed) {
          parcel.name = themed;
          const baseVar = PARCEL_VARIANTS[parcel.type][0];
          parcel.variantId = themed === '新年贺卡' ? 'letter' : baseVar.id;
          parcel.variantAccent = baseVar.accent;
        }
      }
    }
    if (festival) {
      track('festival_start', { id: festival, level: this.currentLevel });
    }
    this.tutorialTracked.clear();
    this.packingTime = this.challengeMode ? 30 : -1;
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
        ? 3
        : 2;
    this.pickupPage = 0;
    this.state = 'PICKUP';
    platform.playSound('tap');
  }

  /** Commits the picked parcels into the cargo box and opens the packing grid. */
  public startPacking(): void {
    this.syncPhaseWithLevel();
    const box = this.getRunBox();
    const chosen = this.pickup.getSelected();
    if (chosen.length < this.pickup.minSelect) {
      const pLayout = this.getPickupLayout();
      this.showGuide(
        this.pickup.minSelect >= 2 ? '至少带 2 件再出发（顺路单也算）' : '还没拿件呢，先挑几件包裹',
        { icon: '🛒', tone: 'blocked', target: pLayout.confirmCtaRect }
      );
      platform.playSound('timeout');
      return;
    }
    // Option A: packing is a side-view tower, not a 2D grid.
    this.packing.loadTower(chosen, box.towerWidth, box.towerHeight);
    this.packingPopups = [];
    this.strapBindAnim = 0;
    this.packingUnbindStrapRect = null;
    this.parcelPlaceAnims.clear();
    this.packingChassisTilt = 0;
    this.packingChassisTiltVel = 0;
    this.packingChassisSink = 0;
    this.packingChassisSinkVel = 0;
    this.packingSuspLeft = 0;
    this.packingSuspRight = 0;
    this.triggerBayMicroShake('enter', 5.0);
    this.packingTrayTouched = false;
    this.currentBlockedCells = [];
    this.packingTime = this.challengeMode ? 30 : -1;
    this.trackTutorial('pickup_confirm');
    this.dragTrayIdx = null;
    this.dragPlacedIdx = null;
    this.isDraggingParcel = false;
    this.state = 'PACKING';
    platform.playSound('tap');
  }

  /** True when the stacked cargo in Packing is visibly shaking/unstable and needs a bungee strap. */
  private isPackingShakyForStrap(rigPhys: RigPhysicsBalance, analysis: TowerStrategyAnalysis): boolean {
    return (
      this.getActiveLevelConfig().mechanics.strap &&
      !this.strapBound &&
      rigPhys.cargoMass > 0.001 &&
      (rigPhys.handlingTier === 'uncontrollable' ||
        rigPhys.handlingTier === 'unstable' ||
        analysis.topHeavy)
    );
  }

  /** Unbinds the currently attached bungee strap in Packing and refunds it to inventory. */
  private unbindStrap(): void {
    if (!this.strapBound) return;
    this.strapBound = false;
    this.strapBindAnim = 0;
    this.strapsRemaining++;
    this.saveProgress();
    platform.playSound('tap');
    this.showNotice(`已解除防摔绑带（留存${this.strapsRemaining}条路上急用）`);
  }

  /** Daily free bungee straps (2/day, refill +2 via rewarded ad): bind pre-trip strap or open ad when empty. */
  private toggleStrap(): void {
    if (!this.getActiveLevelConfig().mechanics.strap) return;
    if (this.strapBound) {
      platform.playSound('tap');
      this.showNotice(`货塔已绑紧防摔绑带（余${this.strapsRemaining}条备用，点下方“解除绑带”可卸下）`);
      return;
    }
    if (this.strapsRemaining <= 0) {
      this.openStrapRewardedAd('packing');
      return;
    }
    this.strapBound = true;
    this.strapsRemaining--;
    this.saveProgress();
    platform.playSound('tape');
    platform.playSound('seal');
    if (this.state === 'PACKING') {
      this.strapBindAnim = 0.42;
      this.packingChassisSinkVel += 0.35;
      this.triggerBayMicroShake('place', 2.2);
    }
    this.showNotice(`防摔绑带已绑紧！晃动大降且挡1次重撞（车速-7%，余${this.strapsRemaining}条备用）`);
  }

  /** Opens rewarded ad (native WX video when configured, or in-canvas pause modal) to earn +2 straps. */
  private openStrapRewardedAd(source: 'packing' | 'driving'): void {
    if (this.adShowing || this.strapAdModal.active) return;
    this.holdBrakePointer = false;
    this.holdAccelPointer = false;
    this.pointerDown = false;
    this.adShowing = true;
    track('ad_request', { placement: `strap_${source}`, level: this.getActiveLevelConfig().level });
    if (REWARDED_AD_UNIT_ID && platform.isMiniGame()) {
      platform.showRewardedAd(REWARDED_AD_UNIT_ID, (ok) => {
        this.adShowing = false;
        track('ad_result', { placement: `strap_${source}`, ok });
        if (!ok) {
          this.showNotice('广告未完成，未获得绑带');
          return;
        }
        this.grantStrapAdReward(source);
      });
      return;
    }
    this.strapAdModal.active = true;
    this.strapAdModal.source = source;
    this.strapAdModal.duration = 5.0;
    this.strapAdModal.timer = 5.0;
    platform.playSound('tap');
  }

  private grantStrapAdReward(source: 'packing' | 'driving'): void {
    this.strapsRemaining += 2;
    this.saveProgress();
    platform.playSound('upgrade');
    platform.vibrateShort();
    if (source === 'driving' && this.state === 'DRIVING' && !this.strapBound && this.getActiveLevelConfig().mechanics.strap) {
      this.bindSpareStrapInRun();
      return;
    }
    if (source === 'packing' && this.state === 'PACKING' && !this.strapBound && this.getActiveLevelConfig().mechanics.strap) {
      this.strapBound = true;
      this.strapsRemaining = Math.max(0, this.strapsRemaining - 1);
      this.saveProgress();
      platform.playSound('tape');
      platform.playSound('seal');
      this.strapBindAnim = 0.42;
      this.packingChassisSinkVel += 0.35;
      this.triggerBayMicroShake('place', 2.4);
      this.showNotice(`已领2条防摔绑带并立即绑紧！货塔稳多了（余${this.strapsRemaining}条备用）`);
      return;
    }
    this.showNotice(`观看完成！获得防摔绑带 ×2（当前共${this.strapsRemaining}条）`);
  }

  private triggerDrivingStrapAction(): void {
    if (this.adShowing || this.strapAdModal.active) return;
    if (!this.getActiveLevelConfig().mechanics.strap || this.strapBound) return;
    if (this.strapsRemaining > 0) {
      this.bindSpareStrapInRun();
    } else {
      this.openStrapRewardedAd('driving');
    }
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
      this.showGuide('先装几件包裹再出发', {
        icon: '📦',
        tone: 'blocked',
        target: this.getPackingLayout().trayPanelRect,
      });
      return;
    }
    if (this.tutorialActive()) {
      const lv = this.getActiveLevelConfig().level;
      if (lv === 2 && !this.strapBound && this.strapsRemaining > 0) {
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
      this.weatherCycleTimer = 10.5;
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
          : Math.round(cfg.baseTime * 0.7);
    const noTimeTutorial =
      !this.challengeMode && !this.isFestivalChallenge && this.getActiveLevelConfig().level <= 4;
    this.runTimeLimit = startingTime;
    this.drivingTime = noTimeTutorial ? 9999 : startingTime;
    this.maxDrivingTime =
      this.challengeMode === 'endless' || noTimeTutorial ? 9999 : startingTime;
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
    this.runRouteDeliveries = 0;
    this.runBonusDeliveries = 0;
    this.runSpecialQuestCompleted = [];
    this.runDeliveredUnits = 0;
    this.runTotalOrders = 0;
    this.runRoadPickups = 0;
    this.runTempDelivered = 0;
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
    this.hardBrakeCount = 0;
    this.hardTurnCount = 0;
    this.hardBraking = false;
    this.settlementCause = null;
    this.runCleanBonus = 0;
    this.runFirstClearBonus = 0;
    this.runFestivalReward = 0;
    this.runCargoLoss = 0;
    this.repairAdUsed = false;
    this.repairOfferTimer = 0;
    this.reviveOfferActive = false;
    this.reviveCountdown = 0;
    this.runAdDoubleBonus = 0;
    this.adShowing = false;
    this.strapAdModal.active = false;

    // Cargo-tower prototype run state
    this.strapBraceTimer = 0;
    this.strapSuggestTimer = 0;
    this.towerRisk = 0;
    this.towerSway = 0;
    this.towerPitch = 0;
    this.towerOverPrev = false;
    this.towerBurstCooldown = 0;
    this.towerDrop = null;
    this.towerLostCount = 0;
    this.towerLostPenalty = 0;
    this.towerCatchCount = 0;
    this.comTurnAlertCooldown = 0;
    this.comPullOffset = 0;
    this.comPullAccumulator = 0;
    this.comPullWarnCooldown = 0;
    this.counterLeanChallenge = { active: false, kind: 'gust', leanDir: 1, timer: 0, maxTimer: 1.5 };
    this.counterLeanCooldown = 4.5;
    const terrainCfg = this.getActiveLevelConfig().terrain;
    this.terrainGates = [];
    this.terrainSpawnTimer = terrainCfg ? terrainCfg.firstDelaySec : 999;
    this.terrainSpawnIndex = 0;
    this.runTerrainPasses = 0;
    this.runTerrainScrapes = 0;
    this.fastDepartBonus = this.challengeMode && this.packingTime >= 15 ? 0.1 : 0;
    this.firstDeliverySlowmo = 0;
    this.firstDeliveryBanner = 0;
    this.lastDeliveredNeighborId = null;
    this.firstDeliveryPayout = 0;
    this.loadStressCooldown = 0;
    this.windStressTimer = 6;
    this.dangerSlowmo = 0;
    this.dangerCooldown = 0;
    this.feedbackFlash.timer = 0;
    this.dropBulletTimer = 0;
    this.dropRedEdgeFlash = 0;
    this.physicalExaggerateTimer = 0;
    this.skidSoundCooldown = 0;
    this.hitStop = 0;
    const lifo = !!this.getActiveLevelConfig().mechanics.lifoTower;
    const placedBottomUp = [...this.packing.placed].sort(
      (a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0)
    );
    this.runTowerUnits = this.packing.getTowerHeight();
    this.runParcelCount = this.packing.placed.length;
    this.towerMaxLayers = this.packing.placed.length;
    this.towerPeakTypes = placedBottomUp.map((p) => p.parcel.type);
    this.hookParcels = [];
    this.sideParcels = [];
    this.bedParcels = [];
    this.hookRisk = 0;
    this.hookSwing = 0;
    for (const m of this.packing.mounts) {
      const copy: ParcelInstance = { ...m.parcel, mountKind: m.kind, mountSlotId: m.slotId };
      if (m.kind === 'front_hook') this.hookParcels.push(copy);
      else if (m.kind === 'bed') this.bedParcels.push(copy);
      else this.sideParcels.push(copy);
    }
    this.doorstep = null;

    // Fragile & Fresh tracking across packed items
    const packStrategy = this.packing.getTowerStrategyAnalysis();
    this.runTowerHeavyLow = packStrategy.heavyLowBonus;
    this.runTowerTopHeavy = packStrategy.topHeavy;
    this.runSynergyParcelIds = new Set(packStrategy.synergyParcelIds);
    this.runCantileverParcelIds = new Set(packStrategy.cantileverParcelIds);
    this.runCantileverCount = packStrategy.cantileverCount;
    this.runCrushedFragileIds = new Set(packStrategy.crushedFragileIds);
    this.runFragileShieldCharges =
      packStrategy.protectedFragileCount > 0 && packStrategy.crushedFragileCount === 0 ? 1 : 0;
    this.runUrgentTopBonus = packStrategy.urgentTopBonus;
    this.runFanColdChain = packStrategy.fanColdChain;
    this.runHeavyBulldozer = packStrategy.heavyBulldozer;
    this.runTopDownOrderBonus = packStrategy.topDownOrderBonus;
    this.cleanUnloadStreak = 0;
    this.runBulldozerSmashes = 0;
    this.synergyDashTimer = 0;
    this.fragileDurability = 0;
    this.fragileIntact = true;
    this.freshTimer = 0;
    this.freshMaxTimer = 0;
    for (const item of [...this.packing.placed, ...this.packing.mounts]) {
      if (item.parcel.durability) {
        this.fragileDurability = Math.max(this.fragileDurability, item.parcel.durability);
      }
      if (item.parcel.freshTimer) {
        this.freshTimer = Math.max(this.freshTimer, item.parcel.freshTimer);
        this.freshMaxTimer = Math.max(this.freshMaxTimer, item.parcel.freshTimer);
      }
    }
    if (this.fragileDurability > 0 && packStrategy.crushedFragileCount > 0) {
      // Crushed fragile items start with reduced shock tolerance
      this.fragileDurability = Math.max(1, this.fragileDurability - packStrategy.crushedFragileCount);
    }

    // Map packed parcels to concrete customer delivery orders & tracking stack.
    // Recipients selected on the Pickup shelf are NEVER overwritten here.
    this.remainingParcels = placedBottomUp.map((item) => ({ ...item.parcel, towerY: item.y ?? 0 }));
    const orderSidePref = new Map<string, 0 | 2>();
    const availableNeighbors =
      this.runDestinationPool.length > 0
        ? this.runDestinationPool
        : getNeighborsForLevel(this.neighbors, this.getActiveLevelConfig().level);
    // LIFO pilot: build orders from the top of the tower downward so the first door is the top parcel.
    const placedTopDown = [...this.packing.placed].sort((a, b) => {
      const ta = (a.y ?? 0) + a.parcel.h;
      const tb = (b.y ?? 0) + b.parcel.h;
      if (tb !== ta) return tb - ta;
      if ((b.y ?? 0) !== (a.y ?? 0)) return (b.y ?? 0) - (a.y ?? 0);
      return (b.x ?? 0) - (a.x ?? 0);
    });
    const orderSource: { parcel: ParcelInstance }[] = [
      ...(lifo ? placedTopDown : this.packing.placed),
      ...this.packing.mounts.map((m) => ({ parcel: m.parcel })),
    ];
    const rawOrders: DeliveryOrder[] = orderSource.map((item, idx) => {
      const urgency = item.parcel.urgency ?? 'normal';
      const basePatience =
        levelCfg.level <= 4
          ? 9999
          : item.parcel.customPatience ?? PARCEL_PATIENCE[item.parcel.type];
      const patienceVal =
        levelCfg.level > 4 && this.runUrgentTopBonus && (urgency === 'express' || urgency === 'priority')
          ? basePatience + 3
          : basePatience;
      const orderId = `order_${idx}_${Date.now()}`;

      // Extra-recipient bonus-income order (增收外单): addressed directly to a non-codex contact,
      // boosts earnings without counting toward base-route level completion.
      if (item.parcel.orderRole === 'bonus') {
        const contact =
          (item.parcel.extraRecipientId
            ? getTransientContact(item.parcel.extraRecipientId)
            : undefined) ?? pickTransientContact();
        const contactIdx = TRANSIENT_CONTACTS.findIndex((c) => c.id === contact.id);
        const prefSide: 0 | 2 = (contactIdx >= 0 ? contactIdx : idx) % 2 === 0 ? 0 : 2;
        orderSidePref.set(orderId, prefSide);
        return {
          orderId,
          parcelId: item.parcel.id,
          parcelName: item.parcel.name,
          parcelType: item.parcel.type,
          routeColor: item.parcel.colorCategory,
          fee: item.parcel.baseFee,
          tip: item.parcel.tip,
          customerId: contact.id,
          customerName: contact.name,
          orderRole: 'bonus',
          destLabel: `${contact.name}·${contact.role}`,
          door: `${contact.role}签收`,
          isOldRegular: false,
          patience: patienceVal,
          maxPatience: patienceVal,
          patienceStarted: false,
          urgency,
          timeoutPenalty: item.parcel.timeoutPenalty ?? 0,
          damage: 0,
          broken: false,
          compensation: 0,
          delivered: false,
          recipientId: contact.id,
          recipientName: contact.name,
          recipientRole: contact.role,
          recipientColor: contact.color,
          recipientInitial: contact.name.slice(0, 1),
          recipientPortrait: contact.portrait,
          recipientProxy: false,
          stopOrder: item.parcel.stopOrder,
        };
      }

      // Base route order (主线基础快递): strictly preserve the neighbor selected in Pickup
      // and ALWAYS have the owner neighbor receive in person (no random proxy substitution).
      const nb =
        (item.parcel.destId
          ? this.neighbors.find((n) => n.id === item.parcel.destId)
          : undefined) ?? availableNeighbors[idx % availableNeighbors.length];
      const isOldRegular = this.isCrossDistrictNeighbor(nb);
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
        orderRole: 'route',
        isSpecial: item.parcel.isSpecial,
        specialNeighborId: item.parcel.specialNeighborId,
        isSpecialQuest: item.parcel.isSpecialQuest,
        specialQuestNeighborId: item.parcel.specialQuestNeighborId,
        specialQuestTitle: item.parcel.specialQuestTitle,
        specialQuestRewardCoins: item.parcel.specialQuestRewardCoins,
        destLabel: isOldRegular ? '老主顾来访' : nb.dest,
        door: isOldRegular ? '老主顾来访' : nb.tag,
        isOldRegular,
        patience: patienceVal,
        maxPatience: patienceVal,
        patienceStarted: false,
        urgency,
        timeoutPenalty: item.parcel.timeoutPenalty ?? 0,
        damage: 0,
        broken: false,
        compensation: 0,
        delivered: false,
        recipientId: undefined,
        recipientName: undefined,
        recipientRole: undefined,
        recipientColor: undefined,
        recipientInitial: undefined,
        recipientPortrait: undefined,
        recipientProxy: false,
        stopOrder: item.parcel.stopOrder,
      };
    });

    // Lv.5+ follows the Pickup street route order (①→②→③) so top-down stacking directly pays off.
    // LIFO pilot keeps the packing order instead, so urgency becomes a deadline rather than a queue key.
    const urgencyRank = (u?: ParcelUrgency): number => (u === 'express' ? 0 : u === 'priority' ? 1 : 2);
    if (!lifo) {
      rawOrders.sort(
        (a, b) =>
          (levelCfg.level >= 5 ? (a.stopOrder ?? 99) - (b.stopOrder ?? 99) : 0) ||
          urgencyRank(a.urgency) - urgencyRank(b.urgency) ||
          a.patience - b.patience
      );
    }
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

    // Hidden per-run distance pacing: the door pair appears when the route
    // reaches its band. The player learns the distance only by driving.
    // One gate opportunity per order: a pair gate still only lets the rider choose one door.
    const gateWaveCount = Math.max(1, this.activeDeliveryOrders.length);
    this.gateTargets = Array.from({ length: gateWaveCount }, (_, i) => {
      const base = (i + 1) / (gateWaveCount + 1);
      const jitter = (Math.random() - 0.5) * 0.08;
      return Math.max(0.14, Math.min(0.9, base + jitter));
    });
    this.gateSpawnCount = 0;
    const paceGates = levelCfg.level >= 5;
    this.driving.getGateReady = paceGates
      ? () => {
          const limit = this.runTimeLimit > 0 ? this.runTimeLimit : this.maxDrivingTime;
          const progress = limit > 0 ? 1 - this.drivingTime / limit : 1;
          const idx = Math.min(this.gateSpawnCount, this.gateTargets.length - 1);
          return progress >= this.gateTargets[idx];
        }
      : null;

    // Provide next undelivered parcel to DrivingSystem for target delivery zones!
    this.driving.getNextDeliveryOrder = () => {
      const pending = this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk);
      return pending || null;
    };
    this.driving.getGateOrders = (limit: number = 2) => {
      const pending = this.activeDeliveryOrders.filter((o) => !o.delivered && !o.atRisk);
      let ordered: DeliveryOrder[];
      if (lifo) {
        // Hook temp orders can be dropped at any time, so offer them first.
        const hookIds = new Set(this.hookParcels.map((p) => p.id));
        ordered = [
          ...pending.filter((o) => hookIds.has(o.parcelId)),
          ...pending.filter((o) => !hookIds.has(o.parcelId)),
        ];
      } else {
        ordered = pending.sort(
          (a, b) =>
            (a.isTemp ? -1 : 0) - (b.isTemp ? -1 : 0) ||
            (levelCfg.level >= 5 ? (a.stopOrder ?? 99) - (b.stopOrder ?? 99) : 0) ||
            urgencyRank(a.urgency) - urgencyRank(b.urgency) ||
            a.patience - b.patience
        );
      }
      const selected = ordered.slice(0, limit);
      if (selected.length > 0) this.gateSpawnCount++;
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
          customerId: o.recipientId ?? o.customerId,
          customerName: o.recipientName ?? o.customerName,
          destLabel: o.destLabel,
          door: o.door,
          reward: o.fee + o.tip,
          patience: o.patience,
          urgency: o.urgency,
          timeoutPenalty: o.timeoutPenalty,
          plannedLane: o.plannedLane,
        }));
    };

    // LIFO applies everywhere, but the level's gate layout stays: pair gates offer the top two parcels.
    this.driving.gateMode = levelCfg.mechanics.gateMode;
    this.resetPlayerLaneState();
    if (levelCfg.mechanics.gateMode === 'center' && this.tutorialActive()) {
      // First-time L1 starts on the left so "door fixed in the middle" also teaches the swipe.
      this.playerPos.x = -1;
      this.playerPos.fromX = -1;
      this.playerPos.interpolatedX = -1;
    }
    this.syncDrivingViewport();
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
    this.parcelPhysics.reset();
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
    const { cx, playerY, ws } = this.getViewportMetrics();
    this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 26 * ws, '#FACC15', 10);
    if (this.packingStats.isFull) {
      platform.playSound('seal');
      this.driving.spawnText('满载极速出发!', cx, playerY - 110 * ws, '#FACC15', 1.15);
    } else {
      platform.playSound('deliver');
      this.driving.spawnText('出发! 前1秒路况畅通', cx, playerY - 110 * ws, '#4ADE80', 1.1);
    }
    const launchPerks: string[] = [];
    if (this.runFanColdChain) launchPerks.push('❄️风冷保鲜');
    if (this.runHeavyBulldozer) launchPerks.push('🚜重装压路');
    if (this.runTopDownOrderBonus && this.getActiveLevelConfig().level >= 5) launchPerks.push('✨顺手揭顶');
    if (this.runSynergyParcelIds.size > 0) launchPerks.push('⚡顺路氮气');
    if (this.runFragileShieldCharges > 0) launchPerks.push('🛡️护顶气囊');
    if (this.runTowerHeavyLow) launchPerks.push('⚓重锚稳塔');
    if (this.runCantileverCount > 0) launchPerks.push('🎪半格×1.5');
    if (this.runUrgentTopBonus && this.getActiveLevelConfig().level > 4) launchPerks.push('🚀急件+3s');
    const departRig = this.getLiveRigPhysics();
    if (this.getActiveLevelConfig().mechanics.towerPhysics && departRig.handlingTier === 'uncontrollable') {
      this.driving.spawnText(
        `⚠️ ${departRig.handlingLabel} 减速防失控!`,
        cx,
        playerY - 134 * ws,
        '#EF4444',
        1.06
      );
    } else if (launchPerks.length > 0) {
      this.driving.spawnText(
        `构型特技激活: ${launchPerks.slice(0, 3).join(' · ')}`,
        cx,
        playerY - 134 * ws,
        '#38BDF8',
        0.98
      );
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
        return { text: '🌧 突发暴雨！路面湿滑易甩尾，注意控速过弯', color: '#0369A1', timer: 3.4 };
      case 'snowy':
        return { text: '❄ 大雪纷飞！风雪限制视野，路面结冰注意慢行', color: '#0284C7', timer: 3.4 };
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
  public switchPlayerLane(dir: -1 | 1, suppressComWhip: boolean = false): boolean {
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

    // Real-time 2D CoM & centrifugal cornering balance coupling:
    // Turning away from an off-center heavy stack fights huge outward centrifugal torque
    // (sluggish heavy steering + violent whip); severe bias makes the rig brutally hard to control.
    const liveRig = this.getLiveRigPhysics();
    const comNorm = liveRig.comNorm;
    const absCom = Math.abs(comNorm);
    const turnLoad = dir < 0 ? liveRig.leftTurnLoad : liveRig.rightTurnLoad;
    const towerPhysicsOn = this.getActiveLevelConfig().mechanics.towerPhysics;
    let comTurnMult = 1.0;
    let comDurMult = 1.0;
    let whippedAway = false;
    let oversteerDive = false;
    if (!suppressComWhip && towerPhysicsOn && liveRig.cargoMass > 0.5 && (absCom > 0.14 || turnLoad > 0.56)) {
      const turningIntoHeavy = absCom > 0.14 && Math.sign(dir) === Math.sign(comNorm);
      if (turningIntoHeavy && absCom <= 0.48 && turnLoad < 0.72) {
        // Controlled deliberate lean into moderate bias: planted & agile
        comTurnMult = Math.max(0.5, 0.74 - absCom * 0.24);
        comDurMult = 0.88;
        if (this.state === 'DRIVING' && this.departCountdown <= 0 && absCom > 0.24 && this.comTurnAlertCooldown <= 0) {
          this.comTurnAlertCooldown = 2.6;
          const ws = viewportAdapter.worldScale;
          this.driving.spawnText(
            '🎯 顺重心压弯稳!',
            this.driving.renderLaneX,
            this.driving.getPlayerScreenY() - 78 * ws,
            '#86EFAC',
            0.96
          );
        }
      } else if (turningIntoHeavy && absCom > 0.48) {
        // Severe imbalance dives uncontrollably toward the heavy side (oversteer lurch!)
        const excess = absCom - 0.45;
        comDurMult = Math.max(0.68, 0.86 - excess * 0.35);
        comTurnMult = 1.18 + excess * 1.1;
        oversteerDive = true;
      } else {
        // Turning against heavy side / high centrifugal load: sluggish heavy handlebars + huge outward whip
        const overload = Math.max(0, turnLoad - 0.42);
        const speedNorm = Math.max(0.6, Math.min(1.45, this.driving.speed / 135));
        comDurMult = 1.08 + Math.min(0.82, overload * 1.25 + absCom * 0.35);
        comTurnMult = (1.55 + Math.min(1.35, overload * 1.85)) * liveRig.inertiaFactor * speedNorm;
        whippedAway = true;
      }
    }

    // Counter-steering manually fights and relieves accumulated lateral handlebar pull
    if (!suppressComWhip && absCom > 0.2 && Math.sign(dir) !== Math.sign(comNorm)) {
      this.comPullAccumulator = Math.max(0, this.comPullAccumulator - 0.7);
      this.comPullOffset *= 0.45;
    }

    const boostResponsiveness = this.driving.isAccelerating ? 0.85 : this.driving.isBraking ? 1.15 : 1.0;
    this.playerPos.transitionDuration =
      ((0.20 * (0.55 + 0.45 * Math.min(1.6, dist))) / tractionGrip) *
      windFactor *
      comDurMult *
      boostResponsiveness *
      this.getCurrentVehicle().turnRadiusMult;

    // Lower road traction + off-center CoM centrifugal whip amplifies lateral slide impulse on the rear cargo box stack
    const slipBoost = this.weather === 'rainy' || this.wetSlipTimer > 0 ? 1.24 : this.weather === 'snowy' ? 1.12 : 1.0;
    if (!suppressComWhip) {
      this.cargoSpring.velocity += -dir * (125 + (1 - this.roadTraction) * 105) * slipBoost * comTurnMult;
    }
    this.physicalExaggerateTimer = whippedAway || oversteerDive ? 0.78 : 0.55;
    if ((whippedAway || oversteerDive) && this.state === 'DRIVING' && this.departCountdown <= 0) {
      if (towerPhysicsOn && this.strapBraceTimer <= 0) {
        const riskJolt = Math.min(
          0.26,
          (0.06 + Math.max(0, turnLoad - 0.45) * 0.22 + (oversteerDive ? 0.06 : 0)) *
            (this.strapBound ? 0.45 : 1)
        );
        this.towerRisk = Math.min(0.98, this.towerRisk + riskJolt);
      }
      if (this.comTurnAlertCooldown <= 0) {
        this.comTurnAlertCooldown = 2.2;
        const ws = viewportAdapter.worldScale;
        const msg =
          turnLoad >= 0.85
            ? comNorm < -0.15
              ? '⚠️ 重心严重偏左·右转离心失控!'
              : comNorm > 0.15
                ? '⚠️ 重心严重偏右·左转离心失控!'
                : '⚠️ 货塔过高·急转离心猛甩!'
            : oversteerDive
              ? comNorm < 0
                ? '⚠️ 偏左过重·车头猛栽向左侧!'
                : '⚠️ 偏右过重·车头猛栽向右侧!'
              : comNorm < 0
                ? '⬅️ 货塔偏左·往右猛甩!'
                : '➡️ 货塔偏右·往左猛甩!';
        this.driving.spawnText(
          msg,
          this.driving.renderLaneX,
          this.driving.getPlayerScreenY() - 92 * ws,
          turnLoad >= 0.85 ? '#EF4444' : '#FCA5A5',
          turnLoad >= 0.85 ? 1.14 : 1.06
        );
        if (turnLoad >= 0.85) platform.vibrateMedium();
      }
    }
    if (this.state === 'DRIVING' && this.departCountdown <= 0 && this.skidSoundCooldown <= 0) {
      if (this.driving.speed > 80 || whippedAway) {
        platform.playSound('skid');
      }
      if (this.remainingParcels.length >= 2) {
        platform.playSound('spring');
      }
      this.skidSoundCooldown = 0.22;
    }
    if (this.weather === 'rainy' || this.wetSlipTimer > 0) {
      this.particleSystem.emitWaterSpray(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, 6);
      this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, '#BAE6FD', 6);
    } else if (this.weather === 'snowy') {
      this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, '#E0F2FE', 5);
    } else if (this.weather === 'sandstorm') {
      this.driving.spawnBurst(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 28, '#D97706', 5);
    }
    this.driving.setTargetLane(nextX + 1, dir);
    this.suddenEventManager.notifyLaneSwitch();
    if (this.state === 'DRIVING' && this.driving.speed > 115) {
      this.hardTurnCount++;
      this.maybeLoadStress('turn');
    }
    if (this.currentLevel === 3 && !this.l2BalanceShown) {
      this.l2BalanceShown = true;
      const placed = [...this.packing.placed].sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
      const bottom = placed[0];
      const top = placed[placed.length - 1];
      const area = (p: typeof bottom) => p.parcel.w * p.parcel.h;
      const heavyOnTop =
        placed.length >= 2 && !!bottom && !!top && area(top) > area(bottom) && (top.y ?? 0) > 0;
      const com = this.packing.getCenterOfMass();
      const halfWidth = Math.max(0.5, this.packing.towerWidth / 2);
      const offCenter = Math.abs(com / halfWidth) > 0.3;
      const vm = this.getViewportMetrics();
      const winRect = {
        x: vm.stageLeft + vm.s(8),
        y: vm.topPad + vm.s(250),
        w: vm.s(68),
        h: vm.s(98),
      };
      if (heavyOnTop || offCenter) {
        this.showGuide(
          heavyOnTop ? '头重脚轻！重的放低才稳' : '重心偏了！过弯会甩',
          { icon: '⚠', tone: 'blocked', target: winRect, duration: 2.8 }
        );
        platform.vibrateMedium();
        this.dangerSlowmo = 0.25;
      } else {
        this.showGuide('重心稳了！保持住', { icon: '✓', tone: 'tip', target: winRect, duration: 2.2 });
      }
    }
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

    const liveRig = this.getLiveRigPhysics();
    const towerPhysicsOn = this.getActiveLevelConfig().mechanics.towerPhysics;
    const absCom = Math.abs(liveRig.comNorm);

    if (this.playerPos.transitionProgress < 1) {
      const dur = Math.max(0.05, this.playerPos.transitionDuration);
      this.playerPos.transitionProgress = Math.min(1, this.playerPos.transitionProgress + dt / dur);
      const eased = this.easeOutCubic(this.playerPos.transitionProgress);
      // Wet/icy-surface lateral hydroplane arc + centrifugal off-center steering fight/overshoot
      const dirSign = Math.sign(this.playerPos.x - this.playerPos.fromX);
      const slipAmp =
        this.wetSlipTimer > 0
          ? 0.28
          : this.weather === 'rainy'
          ? 0.24
          : this.weather === 'snowy'
          ? 0.19
          : 0.14;
      const slipArc =
        dirSign *
        Math.sin(this.playerPos.transitionProgress * Math.PI) *
        lowGrip *
        slipAmp;
      // Severe CoM bias pulls the turn arc back toward the heavy side (understeer when turning away, dive when turning in)
      const comArc =
        towerPhysicsOn && absCom > 0.34
          ? Math.sign(liveRig.comNorm) *
            Math.sin(this.playerPos.transitionProgress * Math.PI) *
            Math.min(0.32, (absCom - 0.3) * 0.55) *
            (this.strapBound ? 0.55 : 1)
          : 0;
      const maxLateral = this.weather === 'rainy' || this.wetSlipTimer > 0 || absCom > 0.5 ? 1.15 : 1.08;
      const nextX = Math.max(
        -maxLateral,
        Math.min(maxLateral, this.playerPos.fromX + (this.playerPos.x - this.playerPos.fromX) * eased + slipArc + comArc)
      );
      this.playerPos.interpolatedX = nextX;
      this.playerPos.velocityX = dt > 0 ? (nextX - prevX) / dt : 0;
    } else {
      this.playerPos.interpolatedX = this.playerPos.x;
      this.playerPos.velocityX = 0;
    }

    // Continuous handlebar pull & involuntary lane veer when CoM is severely off-center at cruising speed
    if (
      this.state === 'DRIVING' &&
      this.departCountdown <= 0 &&
      towerPhysicsOn &&
      this.driving.speed > 70 &&
      absCom > 0.24
    ) {
      const speedRatio = Math.max(0, Math.min(1.45, (this.driving.speed - 65) / 130));
      const pullDir: -1 | 1 = liveRig.comNorm < 0 ? -1 : 1;
      const strapDamp = this.strapBound ? 0.55 : 1.0;
      const wobble =
        liveRig.handlingTier === 'uncontrollable'
          ? Math.sin(this.animTime * 11) * 0.08 * speedRatio
          : liveRig.handlingTier === 'unstable'
            ? Math.sin(this.animTime * 8) * 0.04 * speedRatio
            : 0;
      const targetPull =
        (pullDir * Math.min(0.36, (absCom - 0.2) * 0.62) * speedRatio + wobble) * strapDamp;
      this.comPullOffset += (targetPull - this.comPullOffset) * Math.min(1, dt * 4.5);

      const canVeerIntoHeavy =
        (pullDir < 0 && this.playerPos.x > -1) || (pullDir > 0 && this.playerPos.x < 1);
      if (
        !this.driving.isBraking &&
        this.strapBraceTimer <= 0 &&
        (absCom > 0.54 || liveRig.handlingTier === 'uncontrollable') &&
        canVeerIntoHeavy
      ) {
        this.comPullAccumulator += dt * Math.max(0.18, absCom - 0.42) * speedRatio * (this.strapBound ? 0.45 : 1.25);
        if (this.comPullAccumulator >= 1.35) {
          this.comPullAccumulator = 0;
          this.switchPlayerLane(pullDir, true);
          this.cargoSpring.velocity += pullDir * 85;
          if (this.comPullWarnCooldown <= 0) {
            this.comPullWarnCooldown = 2.8;
            const ws = viewportAdapter.worldScale;
            platform.vibrateMedium();
            this.driving.spawnText(
              pullDir < 0 ? '⚠️ 重心偏左·车把失控拉偏! (点刹车稳住)' : '⚠️ 重心偏右·车把失控拉偏! (点刹车稳住)',
              this.driving.renderLaneX,
              this.driving.getPlayerScreenY() - 104 * ws,
              '#EF4444',
              1.1
            );
          }
        }
      } else {
        this.comPullAccumulator = Math.max(0, this.comPullAccumulator - dt * (this.driving.isBraking ? 2.2 : 0.9));
      }
    } else {
      this.comPullOffset += (0 - this.comPullOffset) * Math.min(1, dt * 6);
      this.comPullAccumulator = Math.max(0, this.comPullAccumulator - dt * 1.5);
    }

    // Lateral acceleration + speed^2 centrifugal torque + weather crosswinds drive cargo spring
    const lateralAccel = dt > 0 ? (this.playerPos.velocityX - prevVel) / dt : 0;
    this.updateCargoSpringPhysics(dt, lateralAccel, windForce, liveRig);

    // Sync logical lane index (0..2), eased lane index + handlebar drift, and spring sway to DrivingSystem
    const syncedX = Math.max(-1.18, Math.min(1.18, this.playerPos.interpolatedX + this.comPullOffset));
    this.driving.syncPlayerLane(this.playerPos.x + 1, syncedX + 1, this.playerPos.velocityX, dt);
    this.driving.syncCargoSway(this.cargoSpring.offset, this.cargoSpring.velocity);
  }

  /**
   * Damped harmonic spring solver for the rear parcel box stack:
   * couples vehicle speed centrifugal inertia (v^2), CoM height & lateral bias, and weather crosswinds.
   */
  private updateCargoSpringPhysics(
    dt: number,
    lateralAccel: number,
    windForce: number = 0,
    rig?: RigPhysicsBalance
  ): void {
    const weatherMod = WEATHER_MODIFIERS[this.weather];
    const windGain = this.weather === 'sandstorm' ? 1.65 : 1.45;
    const speedRatio = Math.max(0.35, Math.min(1.6, this.driving.speed / 130));
    const heightGain = rig ? 0.42 + rig.heightNorm * 0.48 : 0.42;
    const inertiaGain = rig ? rig.inertiaFactor : 1.0;
    const staticLeanTorque =
      rig && this.getActiveLevelConfig().mechanics.towerPhysics && Math.abs(rig.comNorm) > 0.22
        ? rig.comNorm * (14 + rig.heightNorm * 18) * speedRatio * (this.strapBound ? 0.45 : 1)
        : 0;
    const inertialForce =
      -lateralAccel * heightGain * inertiaGain * (0.65 + 0.35 * speedRatio * speedRatio) +
      staticLeanTorque +
      windForce * windGain;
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

  /** Effective chassis ballast mass (heavier trikes/trucks resist off-center cargo roll better). */
  private getVehicleChassisMass(): number {
    const veh = this.getCurrentVehicle();
    if (veh.vehicleClass === 'truck') return 2.55;
    if (veh.vehicleClass === 'trike') return 1.85;
    return 1.3;
  }

  /** Live 2D CoM + centrifugal cornering balance recalculated dynamically as parcels are delivered. */
  private getLiveRigPhysics(): RigPhysicsBalance {
    const towerItems = this.remainingParcels.map((p) => ({
      parcel: p,
      x: p.towerX ?? 0,
      y: p.towerY ?? 0,
    }));
    const mounts: { parcel: ParcelInstance; kind: MountSlotId; slotId?: string }[] = [
      ...this.sideParcels.map((p) => ({
        parcel: p,
        kind: (p.mountKind ?? 'side_left') as MountSlotId,
        slotId: p.mountSlotId,
      })),
      ...this.bedParcels.map((p) => ({
        parcel: p,
        kind: 'bed' as MountSlotId,
        slotId: p.mountSlotId,
      })),
      ...this.hookParcels.map((p) => ({
        parcel: p,
        kind: 'front_hook' as MountSlotId,
        slotId: p.mountSlotId,
      })),
    ];
    return computeRigPhysicsBalance(
      towerItems,
      mounts,
      this.packing.towerWidth,
      this.packing.towerHeightLimit,
      this.getVehicleChassisMass()
    );
  }

  private getLiveComNorm(): number {
    return this.getLiveRigPhysics().comNorm;
  }

  private tryResolveCounterLeanByDir(dir: -1 | 1): boolean {
    if (!this.counterLeanChallenge.active) return false;
    const expectedCounterDir: -1 | 1 = this.counterLeanChallenge.leanDir < 0 ? 1 : -1;
    if (dir !== expectedCounterDir) return false;
    this.resolveCounterLeanSuccess();
    return true;
  }

  private resolveCounterLeanSuccess(): void {
    if (!this.counterLeanChallenge.active) return;
    this.counterLeanChallenge.active = false;
    this.counterLeanCooldown = 7.5;
    this.cargoSpring.offset *= 0.14;
    this.cargoSpring.velocity = 0;
    this.towerRisk = Math.max(0, this.towerRisk - 0.34);
    this.physicalExaggerateTimer = 0.25;
    const bonus = 35;
    this.runTipEarned += bonus;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    platform.playSound('combo');
    platform.playSound('tape');
    platform.vibrateShort();
    this.flashFeedback('34, 197, 94', 0.16);
    const ws = viewportAdapter.worldScale;
    const py = this.driving.getPlayerScreenY();
    this.driving.spawnBurst(this.driving.renderLaneX, py - 38 * ws, '#4ADE80', 14);
    this.driving.spawnText(
      `🐶 稳如老狗！+¥${bonus} 压车回正`,
      this.driving.renderLaneX,
      py - 84 * ws,
      '#4ADE80',
      1.24
    );
  }

  private getTowerStack(source?: ParcelInstance[]): ParcelInstance[] {
    // Order by the packed geometry (bottom -> top) so drawing and "top parcel" agree.
    const list = source ? [...source] : [...this.remainingParcels];
    list.sort((a, b) => (a.towerY ?? 0) - (b.towerY ?? 0) || (a.towerX ?? 0) - (b.towerX ?? 0));
    return list;
  }

  /** Highest remaining parcel by geometry; used as the only catchable/deliverable top. */
  private flashFeedback(rgb: string, duration: number): void {
    this.feedbackFlash = { rgb, timer: duration, max: duration };
  }

  /** One named load-stress beat, derived from the packed tower, not from random obstacles. */
  private maybeLoadStress(type: 'turn' | 'brake' | 'wind'): void {
    if (this.loadStressCooldown > 0) return;
    const layers = this.remainingParcels.length;
    if (layers < 2) return;
    const com = this.packing.getCenterOfMass();
    const halfWidth = Math.max(0.5, this.packing.towerWidth / 2);
    const comNorm = com / halfWidth;
    const heavy = Math.min(1, Math.abs(comNorm) * 0.9 + layers * 0.05);
    let text: string;
    if (type === 'turn') {
      text = `重心${comNorm < 0 ? '偏左' : '偏右'} · 转弯甩尾!`;
    } else if (type === 'brake') {
      text = '高塔急刹 · 前倾危险!';
    } else {
      text = '横风侧倾 · 稳住货塔!';
    }
    const gain = (type === 'brake' ? 0.18 : type === 'turn' ? 0.14 : 0.1) * (0.5 + heavy);
    this.towerRisk = Math.min(1, this.towerRisk + gain);
    this.loadStressCooldown = 4.5;
    platform.vibrateShort();
    const ws = viewportAdapter.worldScale;
    this.driving.spawnText(
      text,
      this.driving.renderLaneX,
      this.driving.getPlayerScreenY() - 96 * ws,
      '#FCA5A5',
      1.05
    );
  }

  /** Top N remaining parcels by geometry (used as the LIFO delivery window). */
  private getTopParcels(limit: number): ParcelInstance[] {
    return [...this.remainingParcels]
      .sort(
        (a, b) => (b.towerY ?? 0) - (a.towerY ?? 0) || (b.towerX ?? 0) - (a.towerX ?? 0)
      )
      .slice(0, limit);
  }

  private getTopParcel(): ParcelInstance | null {
    if (this.remainingParcels.length === 0) return null;
    let top = this.remainingParcels[0];
    let topY = top.towerY ?? 0;
    for (const p of this.remainingParcels) {
      const y = p.towerY ?? 0;
      if (y > topY || (y === topY && (p.towerX ?? 0) > (top.towerX ?? 0))) {
        top = p;
        topY = y;
      }
    }
    return top;
  }

  /**
   * Drives the "塔稳" meter:
   *  - lateral spring sway (turning / braking / collisions) + speed + tower height grow instability
   *  - strapping the load raises the safe lean window and halves the sway feedback
   *  - when the meter fills, the top parcel slips and the player gets a short tap-to-catch window
   */
  /** Full-load paradox + strap wind drag speed multiplier (waived while freshly braced mid-run). */
  private getTowerDragMult(): number {
    const extraLayers = Math.max(0, this.remainingParcels.length - 2);
    const loadDrag = Math.max(0.84, 1 - extraLayers * TOWER_PHYSICS.loadSpeedPenaltyPerLayer);
    const strapDrag = this.strapBound && this.strapBraceTimer <= 0 ? TOWER_PHYSICS.strapSpeedPenalty : 1.0;
    return loadDrag * strapDrag;
  }

  /** Tactical mid-run emergency strap: rescues a slipping parcel, clears wobble, and grants a 4.5s shock-lock shield. */
  private bindSpareStrapInRun(): boolean {
    if (this.strapBound || this.strapsRemaining <= 0) return false;
    let rescuedCount = 0;
    if (this.towerDrop && !this.towerDrop.caught) {
      for (const dropItem of this.towerDrop.items) {
        const order = dropItem.orderId
          ? this.activeDeliveryOrders.find((o) => o.orderId === dropItem.orderId)
          : undefined;
        if (order) order.atRisk = false;
        this.remainingParcels.push(dropItem.parcel);
        this.towerCatchCount++;
        rescuedCount++;
      }
      this.towerDrop.caught = true;
      this.towerDrop = null;
    }
    this.strapBound = true;
    this.strapsRemaining--;
    this.saveProgress();
    this.strapBraceTimer = TOWER_PHYSICS.strapBraceDuration;
    this.strapSuggestTimer = 0;
    this.towerRisk = 0;
    this.cargoSpring.offset *= 0.25;
    this.cargoSpring.velocity = 0;
    platform.playSound('tape');
    platform.playSound('seal');
    platform.vibrateShort();
    this.flashFeedback('34, 197, 94', 0.14);
    const ws = viewportAdapter.worldScale;
    const py = this.driving.getPlayerScreenY();
    this.driving.spawnBurst(this.driving.renderLaneX, py - 24 * ws, '#4ADE80', 10);
    this.driving.spawnText(
      rescuedCount >= 2
        ? `🪢 急绑双连扑救！${TOWER_PHYSICS.strapBraceDuration.toFixed(1)}s 锁稳护货`
        : rescuedCount === 1
          ? `🪢 急绑扑救成功！${TOWER_PHYSICS.strapBraceDuration.toFixed(1)}s 锁稳护货`
          : `🪢 急绑护货！${TOWER_PHYSICS.strapBraceDuration.toFixed(1)}s 锁稳免疫颠簸`,
      this.driving.renderLaneX,
      py - 88 * ws,
      '#4ADE80',
      1.05
    );
    return true;
  }

  /** Bound strap absorbs medium/heavy impact by snapping loose and protecting cargo from damage/ejection. */
  private tryAbsorbHitWithStrap(hitX: number, hitY: number): 'braced' | 'snapped' | 'none' {
    if (!this.getActiveLevelConfig().mechanics.strap) return 'none';
    const ws = viewportAdapter.worldScale;
    const py = this.driving.getPlayerScreenY();
    if (!this.strapBound) {
      this.strapSuggestTimer = 5.0;
      return 'none';
    }
    if (this.strapBraceTimer > 0) {
      this.cargoSpring.velocity *= 0.25;
      this.towerRisk = Math.max(0, this.towerRisk - 0.1);
      this.driving.spawnBurst(hitX, hitY, '#4ADE80', 10);
      this.driving.spawnText('🛡 急绑锁稳护住货物!', this.driving.renderLaneX, py - 68 * ws, '#4ADE80', 1.04);
      return 'braced';
    }
    this.strapBound = false;
    this.strapSuggestTimer = 5.5;
    platform.playSound('tape');
    this.driving.spawnBurst(hitX, hitY, '#FACC15', 10);
    this.driving.spawnText(
      this.strapsRemaining > 0 ? '💥 绑带绷断护住货塔！可左下补绑' : '💥 绑带绷断护住货塔！左下可领绑带',
      this.driving.renderLaneX,
      py - 68 * ws,
      '#FACC15',
      1.05
    );
    return 'snapped';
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
      if (!this.hardBraking) {
        this.hardBraking = true;
        this.hardBrakeCount++;
      }
      this.cargoSpring.velocity += Math.sin(this.animTime * 19) * 32 * dt * (layers - 1);
    } else if (!this.driving.isBraking) {
      this.hardBraking = false;
    }

    // Taller towers amplify the same spring sway: this is the "塔" the player sees.
    // Mounted side rails add sway; a loaded bed & heavy-low packing calm it, while top-heavy increases wobble.
    const sideCount = this.sideParcels.length;
    const bedCount = this.bedParcels.length;
    const mountSway = 1 + sideCount * 0.12 - Math.min(0.18, bedCount * 0.05);
    const strategySwayMult = this.runTowerHeavyLow ? 0.82 : this.runTowerTopHeavy ? 1.24 : 1.0;
    const cantileverSwayMult = 1 + Math.min(0.28, this.runCantileverCount * 0.12);
    const swayAmp =
      (1 + layers * TOWER_PHYSICS.swayPerLayer * (this.strapBound ? 0.55 : 1)) *
      mountSway *
      strategySwayMult *
      cantileverSwayMult;
    // Option A: the player's offsets are real; weight-averaged centre of mass adds a static lean.
    const comNorm = this.getLiveComNorm();
    const comLean = comNorm * 6.5 * (this.strapBound ? 0.5 : 1);
    const veh = this.getCurrentVehicle();
    const slopeLean = this.getDistrictSlope() * (layers + 3) * 1.2 * veh.windVulnerability;
    const windLean = this.getDistrictWindBonus() * 0.08 * veh.windVulnerability * Math.min(4, layers);
    this.towerSway = this.cargoSpring.offset * swayAmp + comLean + slopeLean + windLean;

    const speedFactor = Math.max(0, Math.min(1.35, (this.driving.speed - 95) / 150));
    const strapMult = this.strapBound ? TOWER_PHYSICS.strapThresholdMult : 1;
    const threshold = Math.max(4, TOWER_PHYSICS.leanBase - layers * TOWER_PHYSICS.leanPerLayer) * strapMult;
    const tilt = Math.abs(this.towerSway);
    const over = tilt > threshold;

    this.towerBurstCooldown = Math.max(0, this.towerBurstCooldown - dt);

    if (this.strapBraceTimer > 0) {
      this.cargoSpring.offset *= Math.max(0, 1 - dt * 4.5);
      this.towerRisk = Math.max(0, this.towerRisk - dt * 0.85);
      this.towerOverPrev = false;
      return;
    }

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
      if (this.strapBound) {
        // Bound strap snaps to absorb an impending tower spill instead of dropping cargo immediately.
        this.strapBound = false;
        this.towerRisk = 0.28;
        this.cargoSpring.velocity *= 0.2;
        if (this.strapsRemaining > 0) this.strapSuggestTimer = 5.0;
        platform.playSound('tape');
        platform.vibrateShort();
        const ws = viewportAdapter.worldScale;
        this.driving.spawnText(
          this.strapsRemaining > 0 ? '🪢 绑带绷断救下塔顶！可再补绑' : '🪢 绑带绷断救下塔顶！',
          this.driving.renderLaneX,
          this.driving.getPlayerScreenY() - 84 * ws,
          '#FACC15',
          1.05
        );
      } else {
        this.triggerTowerDrop();
      }
    }
  }

  private triggerTowerDrop(): void {
    if (this.towerDrop || this.remainingParcels.length === 0) return;
    const stack = this.getTowerStack();
    if (stack.length === 0) return;

    // Chain drop: if an upper-middle cantilever / crushed / damaged parcel slips out,
    // it pulls the parcel stacked directly above it into a 2-parcel chain slip!
    let chainTriggerIdx = -1;
    if (stack.length >= 2) {
      const minScan = Math.max(0, stack.length - 3);
      for (let i = stack.length - 2; i >= minScan; i--) {
        const candidate = stack[i];
        const ord = this.activeDeliveryOrders.find((o) => o.parcelId === candidate.id && !o.delivered);
        const unstable =
          this.runCantileverParcelIds.has(candidate.id) ||
          this.runCrushedFragileIds.has(candidate.id) ||
          (ord?.damage ?? 0) > 0;
        if (unstable) {
          chainTriggerIdx = i;
          break;
        }
      }
    }

    const dropParcels: ParcelInstance[] =
      chainTriggerIdx >= 0
        ? [stack[chainTriggerIdx], stack[chainTriggerIdx + 1]]
        : [stack[stack.length - 1]];

    const dropItems: { parcel: ParcelInstance; orderId?: string }[] = [];
    for (const p of dropParcels) {
      const idx = this.remainingParcels.findIndex((rp) => rp.id === p.id);
      if (idx >= 0) this.remainingParcels.splice(idx, 1);
      const atRiskOrder = this.activeDeliveryOrders.find((o) => o.parcelId === p.id && !o.delivered);
      if (atRiskOrder) atRiskOrder.atRisk = true;
      dropItems.push({ parcel: p, orderId: atRiskOrder ? atRiskOrder.orderId : undefined });
    }
    if (dropItems.length === 0) return;

    const isChain = dropItems.length >= 2;
    this.counterLeanChallenge.active = false;
    this.towerDrop = {
      items: dropItems,
      totalCount: dropItems.length,
      caughtCount: 0,
      timer: TOWER_PHYSICS.slipDuration,
      caught: false,
      side: Math.random() < 0.5 ? -1 : 1,
    };
    this.towerRisk = 0.12;
    this.dropBulletTimer = isChain ? 0.42 : 0.25;
    this.dropRedEdgeFlash = isChain ? 0.48 : 0.35;
    platform.playSound('brake');
    if (isChain) {
      platform.playSound('alert');
      const ws = viewportAdapter.worldScale;
      this.driving.spawnText(
        '⚠️ 半格/受损件滑脱·连环掉落 ×2!',
        this.driving.renderLaneX,
        this.driving.getPlayerScreenY() - 94 * ws,
        '#FACC15',
        1.25
      );
    }
    platform.vibrateShort();
  }

  /** Tap during the catch window: save slipping parcels (double-tap rescues a chain drop!). */
  public catchFallingParcel(): void {
    if (!this.towerDrop || this.towerDrop.caught) return;
    const catchable = this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
    if (!catchable) return;

    const inBulletTime = this.dropBulletTimer > 0;
    const caughtItem = this.towerDrop.items.pop();
    if (!caughtItem) {
      this.towerDrop = null;
      return;
    }

    const order = caughtItem.orderId
      ? this.activeDeliveryOrders.find((o) => o.orderId === caughtItem.orderId)
      : undefined;
    if (order) order.atRisk = false;
    this.remainingParcels.push(caughtItem.parcel);
    this.towerCatchCount++;
    this.towerDrop.caughtCount++;

    const ws = viewportAdapter.worldScale;
    const py = this.driving.getPlayerScreenY();

    if (this.towerDrop.items.length > 0) {
      // One parcel caught, second parcel still slipping: refresh bullet-time & catch window for the 2nd tap.
      this.towerDrop.timer = Math.max(
        this.towerDrop.timer,
        TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow * 0.28
      );
      this.dropBulletTimer = Math.max(this.dropBulletTimer, 0.28);
      this.dropRedEdgeFlash = Math.max(this.dropRedEdgeFlash, 0.24);
      platform.playSound('tape');
      platform.playSound('pickup');
      platform.vibrateShort();
      this.flashFeedback('250, 204, 21', 0.16);
      this.driving.spawnBurst(this.driving.renderLaneX, py - 58 * ws, '#FACC15', 14);
      this.driving.spawnText(
        `⚡ 接住第1件！连点接 ${this.towerDrop.items[this.towerDrop.items.length - 1].parcel.name}!`,
        this.driving.renderLaneX,
        py - 88 * ws,
        '#FDE047',
        1.32
      );
      return;
    }

    const isDoubleSave = this.towerDrop.totalCount >= 2;
    this.dropBulletTimer = 0;
    this.dropRedEdgeFlash = 0;
    this.towerDrop.caught = true;
    this.towerDrop = null;
    this.towerRisk = 0;
    this.cargoSpring.offset *= 0.35;
    this.cargoSpring.velocity *= 0.2;
    this.driving.speed *= TOWER_PHYSICS.catchSpeedMult;
    platform.playSound('tape');
    platform.playSound('pickup');
    platform.playSound('combo');
    platform.vibrateMedium();
    this.flashFeedback('250, 204, 21', isDoubleSave ? 0.32 : 0.22);
    this.hitStop = isDoubleSave ? 0.30 : inBulletTime ? 0.26 : 0.22;

    if (isDoubleSave) {
      const tipBonus = 60;
      this.runTipEarned += tipBonus;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.driving.spawnBurst(this.driving.renderLaneX, py - 56 * ws, '#FACC15', 28);
      this.driving.spawnText(
        `⚡ 双重神之扑救！+¥${tipBonus}`,
        this.driving.renderLaneX,
        py - 92 * ws,
        '#FACC15',
        1.85
      );
    } else {
      this.driving.spawnBurst(this.driving.renderLaneX, py - 52 * ws, '#FACC15', inBulletTime ? 22 : 16);
      this.driving.spawnText(
        '⚡ 神之扑救！',
        this.driving.renderLaneX,
        py - 84 * ws,
        inBulletTime ? '#FACC15' : '#4ADE80',
        inBulletTime ? 1.75 : 1.5
      );
    }
  }

  private resolveLostParcel(): void {
    const drop = this.towerDrop;
    if (!drop) return;
    this.towerDrop = null;
    this.towerRisk = 0;

    const ws = viewportAdapter.worldScale;
    const py = this.driving.getPlayerScreenY();
    const px = this.driving.renderLaneX;
    platform.playSound('crash');
    platform.vibrateHeavy();
    this.flashFeedback('220, 38, 38', 0.26);
    this.driving.shakeMag = Math.max(this.driving.shakeMag, 10);
    this.particleSystem.emitSparks(px, py - 12 * ws, 14);

    const lostNames: string[] = [];
    drop.items.forEach((dropItem, i) => {
      this.towerLostCount++;
      this.towerLostPenalty += TOWER_PHYSICS.lostParcelFine;
      lostNames.push(dropItem.parcel.name);

      const orderIdx = this.activeDeliveryOrders.findIndex(
        (o) => o.parcelId === dropItem.parcel.id && !o.delivered
      );
      if (orderIdx >= 0) {
        this.activeDeliveryOrders.splice(orderIdx, 1);
      }
      if (this.packing.placed.some((p) => p.parcel.id === dropItem.parcel.id)) {
        this.packing.placed = this.packing.placed.filter((p) => p.parcel.id !== dropItem.parcel.id);
      }

      // Natural 2.5D falling & bouncing parcel physics simulation
      this.parcelPhysics.spawnDroppingParcel({
        x: px + drop.side * (24 + i * 14) * ws,
        y: py - (24 + i * 16) * ws,
        z: (52 + i * 22) * ws,
        vx: drop.side * (110 + i * 25 + Math.random() * 45) * ws,
        vy: (25 + i * 15) * ws,
        vz: (260 + i * 35) * ws,
        vRot: drop.side * (10 + i * 3),
        name: dropItem.parcel.name,
        type: dropItem.parcel.type,
        reason: 'tower_drop',
      });
    });

    const totalFine = TOWER_PHYSICS.lostParcelFine * drop.items.length;
    this.driving.spawnText(
      drop.items.length >= 2
        ? `连环丢件×${drop.items.length}！赔偿 ¥${totalFine}`
        : `丢件！${lostNames[0] ?? '包裹'} 赔偿 ¥${totalFine}`,
      px,
      py - 30 * ws,
      '#FCA5A5',
      1.06
    );
  }

  /** Hard braking flings the front-hook temp order off the handlebar. */
  private flingHookParcel(): void {
    const parcel = this.hookParcels.pop();
    if (!parcel) return;
    this.hookRisk = 0;
    this.hookSwing = 0;

    const orderIdx = this.activeDeliveryOrders.findIndex(
      (o) => o.parcelId === parcel.id && !o.delivered
    );
    if (orderIdx >= 0) this.activeDeliveryOrders.splice(orderIdx, 1);
    this.runCargoLoss += 30;

    const ws = viewportAdapter.worldScale;
    const py = this.driving.getPlayerScreenY();
    const px = this.driving.renderLaneX;
    platform.playSound('crash');
    platform.vibrateShort();
    this.driving.shakeMag = Math.max(this.driving.shakeMag, 6);
    this.particleSystem.emitSparks(px, py - 20 * ws, 10);

    // Physical parcel ejection forward from handlebar hook
    this.parcelPhysics.spawnDroppingParcel({
      x: px,
      y: py - 20 * ws,
      z: 34 * ws,
      vx: (Math.random() - 0.5) * 60 * ws,
      vy: 110 * ws,
      vz: 210 * ws,
      vRot: (Math.random() - 0.5) * 8,
      name: parcel.name,
      type: parcel.type,
      reason: 'miss_pickup',
    });

    this.driving.spawnText(
      `急刹！车头的${parcel.name}甩飞了 -¥30`,
      px,
      py - 42 * ws,
      '#FCA5A5',
      1.05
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

  /** P2: optional rewarded video after a crash or timeout; repairs the scooter, clears cargo damage and recovers time. */
  private showRepairAd(isRevive: boolean = false): void {
    if (!REWARDED_AD_UNIT_ID || this.repairAdUsed || this.adShowing) return;
    this.adShowing = true;
    this.repairOfferTimer = 0;
    const placement = isRevive ? 'accident_revive' : 'crash_repair';
    track('ad_request', { placement, level: this.getActiveLevelConfig().level });
    platform.showRewardedAd(REWARDED_AD_UNIT_ID, (ok) => {
      this.adShowing = false;
      track('ad_result', { placement, ok });
      if (!ok) {
        if (isRevive) {
          this.reviveOfferActive = false;
          this.finishDriving();
          this.showNotice('救援未完成，放弃本次配送');
        } else {
          this.repairOfferTimer = 3;
          this.showNotice('广告未完成，未修车');
        }
        return;
      }
      this.repairAdUsed = true;
      this.crashTimer = 0;
      this.crashInvulnTimer = isRevive ? 2.5 : 2.0;
      this.collisionPenalty.active = false;
      this.collisionPenalty.timer = 0;
      this.collisionPenalty.speedMultiplier = 1;
      this.towerRisk = 0;

      // Full repair for all active undelivered parcels
      for (const order of this.activeDeliveryOrders) {
        if (!order.delivered) {
          order.damage = 0;
          order.broken = false;
          order.compensation = 0;
        }
      }
      this.fragileIntact = true;

      const { cx, playerY, ws } = this.getViewportMetrics();
      if (isRevive) {
        this.reviveOfferActive = false;
        this.drivingTime = 15.0; // Emergency rescue revive: +15 seconds
        this.driving.spawnText('🚑 紧急救援到位！满血复活 +15秒！', cx, playerY - 92 * ws, '#4ADE80', 1.3);
        platform.playSound('upgrade');
        platform.vibrateHeavy();
        this.showNotice('🚑 紧急救援到位！时间 +15秒，货损已清零！');
      } else {
        this.drivingTime = Math.min(this.maxDrivingTime + 15, this.drivingTime + 10);
        this.driving.spawnText('🔧 紧急救援！车辆修复，加急 +10s！', cx, playerY - 92 * ws, '#4ADE80', 1.25);
        platform.playSound('upgrade');
        platform.vibrateShort();
        this.showNotice('🔧 车辆已满血修复，额外获得 +10秒！');
      }
    });
  }

  /** Fixed boost button: a short burst, never auto-selected by context. */
  private triggerBoost(): void {
    if (this.state !== 'DRIVING' || this.contextCooldown > 0 || this.crashTimer > 0) return;
    this.contextBoostTimer = 0.8;
    this.contextCooldown = 1.1;
    platform.playSound('combo');
    platform.vibrateShort();
    const ws = viewportAdapter.worldScale;
    this.driving.spawnText(
      '冲刺!',
      this.driving.renderLaneX,
      this.driving.getPlayerScreenY() - 34 * ws,
      '#FACC15',
      0.98
    );
  }

  /** Human-readable suggestion for the hint pill; it never executes anything. */
  private getContextHint(): string | null {
    if (this.crashTimer > 0 || this.contextCooldown > 0) return null;
    const action = this.getContextAction();
    if (action === 'horn') return '鸣笛让路';
    if (action === 'brake') return '点刹避让';
    return null;
  }

  private finishSplash(): void {
    this.splashTimer = 0;
    this.splashSkipHit = null;
    if (!this.splashSeen) {
      this.splashSeen = true;
      platform.saveData('splashSeen', true);
    }
  }

  /** Keep the native Game Circle overlay on the lobby only, clear of gameplay controls. */
  private syncGameClubButton(): void {
    if (!GAME_CIRCLE_ENABLED) {
      platform.setGameClubButtonVisible(false);
      return;
    }
    const surface = platform.getCanvas();
    const modalOpen =
      this.showProfile ||
      this.showMedalPanel ||
      this.showCodexStory ||
      this.showCodexFeedback ||
      this.endlessSharePrompt;
    const visible =
      !!surface && this.splashTimer <= 0 && this.state === 'LOBBY' && !modalOpen;
    if (!visible || !surface) {
      platform.setGameClubButtonVisible(false);
      return;
    }
    const size = Math.max(34, Math.min(42, viewportAdapter.s(36)));
    const rightPad = viewportAdapter.s(14);
    platform.setGameClubButtonVisible(
      true,
      {
        left: surface.width - rightPad - size,
        top: surface.safeTop + viewportAdapter.s(84),
        width: size,
        height: size,
      },
      GAME_CIRCLE_USE_OPENLINK ? GAME_CIRCLE_OPENLINK : ''
    );
  }

  public update(rawDt: number): void {
    const dt = Math.min(rawDt, 0.05);
    this.animTime += dt;
    if (!platform.getReducedMotion()) this.visualTime += dt;

    if (this.lobbyNotice.timer > 0) {
      this.lobbyNotice.timer = Math.max(0, this.lobbyNotice.timer - dt);
    }
    if (this.guideBubble) {
      this.guideBubble.timer = Math.max(0, this.guideBubble.timer - dt);
      if (this.guideBubble.timer <= 0) this.guideBubble = null;
    }
    if (this.splashTimer > 0) {
      this.splashTimer = Math.max(0, this.splashTimer - dt);
      if (this.splashTimer <= 0) this.finishSplash();
    }
    if (this.focusTipTimer > 0) {
      this.focusTipTimer = Math.max(0, this.focusTipTimer - dt);
      if (this.focusTipTimer <= 0) this.focusTipBanner = null;
    }
    if (this.strapAdModal.active && this.strapAdModal.timer > 0) {
      this.strapAdModal.timer = Math.max(0, this.strapAdModal.timer - dt);
    }
    this.syncGameClubButton();

    const bgmMode =
      this.state === 'PAUSED' || this.adShowing
        ? 'off'
        : this.state === 'DRIVING'
        ? 'driving'
        : 'lobby';
    platform.tickBgm(dt, bgmMode);
    platform.tickScooterHum(
      dt,
      this.state === 'DRIVING' && this.departCountdown <= 0 && !this.pendingPickup.active && !this.adShowing,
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
    if (this.adShowing) return;
    if (this.bayShakeTimer > 0) {
      this.bayShakeTimer = Math.max(0, this.bayShakeTimer - dt);
    }
    if (this.strapBindAnim > 0) {
      this.strapBindAnim = Math.max(0, this.strapBindAnim - dt);
    }
    if (this.parcelPlaceAnims.size > 0) {
      for (const [id, t] of this.parcelPlaceAnims.entries()) {
        const next = t - dt;
        if (next <= 0) this.parcelPlaceAnims.delete(id);
        else this.parcelPlaceAnims.set(id, next);
      }
    }
    if (this.packing.lastSynergyFlash > 0) {
      this.packing.lastSynergyFlash = Math.max(0, this.packing.lastSynergyFlash - dt);
    }
    for (let i = this.packingPopups.length - 1; i >= 0; i--) {
      this.packingPopups[i].timer -= dt;
      this.packingPopups[i].y -= dt * 26;
      if (this.packingPopups[i].timer <= 0) {
        this.packingPopups.splice(i, 1);
      }
    }

    // Real-time spring-damped chassis roll tilt & suspension strut compression
    {
      const simDt = Math.min(dt, 0.05);
      const chassisMass = this.getVehicleChassisMass();
      const rigPhys = this.packing.getRigPhysicsBalance(chassisMass, undefined, this.strapBound);
      const targetTilt = rigPhys.chassisTiltRad;
      const targetSink = Math.min(1, rigPhys.cargoMass / Math.max(2.2, chassisMass * 3.4));
      if (platform.getReducedMotion()) {
        this.packingChassisTilt = targetTilt;
        this.packingChassisTiltVel = 0;
        this.packingChassisSink = targetSink;
        this.packingChassisSinkVel = 0;
        this.packingSuspLeft = rigPhys.leftSuspensionCompression;
        this.packingSuspRight = rigPhys.rightSuspensionCompression;
      } else {
        const tiltAcc = (targetTilt - this.packingChassisTilt) * 76 - this.packingChassisTiltVel * 10.2;
        this.packingChassisTiltVel += tiltAcc * simDt;
        this.packingChassisTilt += this.packingChassisTiltVel * simDt;
        this.packingChassisTilt = Math.max(-0.2, Math.min(0.2, this.packingChassisTilt));

        const sinkAcc = (targetSink - this.packingChassisSink) * 86 - this.packingChassisSinkVel * 11.8;
        this.packingChassisSinkVel += sinkAcc * simDt;
        this.packingChassisSink = Math.max(-0.12, Math.min(1.25, this.packingChassisSink + this.packingChassisSinkVel * simDt));

        const lerpRate = Math.min(1, simDt * 12);
        this.packingSuspLeft += (rigPhys.leftSuspensionCompression - this.packingSuspLeft) * lerpRate;
        this.packingSuspRight += (rigPhys.rightSuspensionCompression - this.packingSuspRight) * lerpRate;
      }
    }
    // Normal levels are untimed; daily/endless challenges keep a 30s packing clock.
    if (!this.challengeMode || this.packingTime < 0) return;
    this.packingTime = Math.max(0, this.packingTime - dt);
    if (this.packingTime > 0) return;
    if (this.packing.placed.length > 0) {
      this.startDriving();
      return;
    }
    this.packingTime = 8;
    this.showGuide('时间到，快装一件再出发！', {
      icon: '⏰',
      tone: 'blocked',
      target: this.getPackingLayout().trayPanelRect,
    });
  }

  private updateDrivingState(dt: number): void {
    if (this.stateManager.isState('PAUSED') || this.adShowing) return;
    const vm = this.syncDrivingViewport();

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
      this.weatherLayer.update(dt * 0.45, 28, this.phase, this.weather, vm.w, vm.h, vm.horizonY);
      this.particleSystem.update(dt);
      if (this.departCountdown <= 0) {
        this.launchFromCountdown();
      }
      return;
    }

    if (this.departGoBannerTimer > 0) {
      this.departGoBannerTimer = Math.max(0, this.departGoBannerTimer - dt);
    }
    if (this.firstDeliveryBanner > 0) {
      this.firstDeliveryBanner = Math.max(0, this.firstDeliveryBanner - dt);
    }

    // Bullet-time slow motion if pickup popup OR diving-catch rescue window is active
    let simDt = dt;
    if (this.firstDeliverySlowmo > 0) {
      this.firstDeliverySlowmo = Math.max(0, this.firstDeliverySlowmo - dt);
      simDt *= 0.45;
    }
    if (this.loadStressCooldown > 0) {
      this.loadStressCooldown = Math.max(0, this.loadStressCooldown - dt);
    }
    if (this.comTurnAlertCooldown > 0) {
      this.comTurnAlertCooldown = Math.max(0, this.comTurnAlertCooldown - dt);
    }
    if (this.comPullWarnCooldown > 0) {
      this.comPullWarnCooldown = Math.max(0, this.comPullWarnCooldown - dt);
    }
    if (this.feedbackFlash.timer > 0) {
      this.feedbackFlash.timer = Math.max(0, this.feedbackFlash.timer - dt);
    }
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      simDt *= 0.55;
    }
    if (this.dangerCooldown > 0) {
      this.dangerCooldown = Math.max(0, this.dangerCooldown - dt);
    }
    if (this.reviveOfferActive) {
      this.driving.speed = Math.max(0, this.driving.speed - dt * 300);
      this.driving.isAccelerating = false;
      this.driving.isBraking = true;
      this.reviveCountdown -= dt;
      if (this.reviveCountdown <= 0) {
        this.reviveOfferActive = false;
        this.finishDriving();
      }
      return;
    }
    if (this.physicalExaggerateTimer > 0) {
      this.physicalExaggerateTimer = Math.max(0, this.physicalExaggerateTimer - dt);
    }
    if (this.skidSoundCooldown > 0) {
      this.skidSoundCooldown = Math.max(0, this.skidSoundCooldown - dt);
    }
    if (this.dropRedEdgeFlash > 0) {
      this.dropRedEdgeFlash = Math.max(0, this.dropRedEdgeFlash - dt);
    }
    if (this.dangerSlowmo > 0) {
      this.dangerSlowmo = Math.max(0, this.dangerSlowmo - dt);
      simDt *= 0.5;
    } else if (
      this.towerRisk > 0.78 &&
      this.remainingParcels.length >= 2 &&
      this.dangerCooldown <= 0 &&
      !this.towerDrop
    ) {
      this.dangerSlowmo = 0.4;
      this.dangerCooldown = 4;
      platform.vibrateMedium();
    }
    if (this.holdBrakePointer) {
      this.contextBrakeTimer = Math.max(this.contextBrakeTimer, 0.12);
    }
    if (this.pendingPickup.active) {
      this.pendingPickup.timer -= dt;
      if (this.pendingPickup.timer <= 0) {
        this.pendingPickup.active = false;
      }
      simDt = dt * 0.12;
    } else if (this.dropBulletTimer > 0) {
      this.dropBulletTimer = Math.max(0, this.dropBulletTimer - dt);
      simDt = dt * 0.35;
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
    this.strapBraceTimer = Math.max(0, this.strapBraceTimer - simDt);
    this.strapSuggestTimer = Math.max(0, this.strapSuggestTimer - dt);
    if (
      this.getActiveLevelConfig().mechanics.strap &&
      !this.strapBound &&
      this.towerRisk >= 0.48
    ) {
      this.strapSuggestTimer = Math.max(this.strapSuggestTimer, 1.5);
    }
    this.crashTimer = Math.max(0, this.crashTimer - simDt);
    this.crashInvulnTimer = Math.max(0, this.crashInvulnTimer - simDt);
    if (this.repairOfferTimer > 0) this.repairOfferTimer = Math.max(0, this.repairOfferTimer - simDt);
    this.driving.isAccelerating =
      this.crashTimer <= 0 &&
      (this.contextBoostTimer > 0 || this.heldKeys.has('w') || this.heldKeys.has('W') || this.heldKeys.has('ArrowUp'));
    this.driving.isBraking =
      !this.driving.isAccelerating &&
      (this.contextBrakeTimer > 0 || this.heldKeys.has('s') || this.heldKeys.has('S') || this.heldKeys.has('ArrowDown'));

    // Load stress: hard braking on a tall unstrapped tower pitches the cargo forward.
    if (this.driving.isBraking && this.driving.speed > 130 && this.remainingParcels.length >= 3 && !this.strapBound) {
      this.maybeLoadStress('brake');
    }
    // Load stress: gusty weather leans the tower; taller loads feel it more.
    const gusty =
      this.weather === 'gale' ||
      this.weather === 'sandstorm' ||
      this.weather === 'snowy' ||
      this.getActiveDistrict().specialMechanic === 'crosswind';
    if (gusty) {
      this.windStressTimer -= dt;
      if (this.windStressTimer <= 0) {
        this.windStressTimer = 7;
        this.maybeLoadStress('wind');
      }
    }

    // Active 1.5s counter-lean challenge ("阵风 / 急弯压车回正")
    this.counterLeanCooldown = Math.max(0, this.counterLeanCooldown - simDt);
    const liveWindForce = this.weatherLayer.getWindForce(this.phase, this.weather) + this.getDistrictWindBonus();
    if (this.counterLeanChallenge.active) {
      this.counterLeanChallenge.timer -= dt;
      this.cargoSpring.velocity += this.counterLeanChallenge.leanDir * 44 * simDt;
      if (this.towerDrop) {
        this.counterLeanChallenge.active = false;
      } else if (this.counterLeanChallenge.timer <= 0) {
        const failedDir = this.counterLeanChallenge.leanDir;
        this.counterLeanChallenge.active = false;
        this.cargoSpring.velocity += failedDir * 145;
        this.towerRisk = Math.min(1, this.towerRisk + 0.18);
        this.physicalExaggerateTimer = 0.65;
        platform.vibrateShort();
        const ws = viewportAdapter.worldScale;
        this.driving.spawnText(
          '💨 没压住车·货塔猛晃!',
          this.driving.renderLaneX,
          this.driving.getPlayerScreenY() - 78 * ws,
          '#FCA5A5',
          1.1
        );
      }
    } else if (
      this.getActiveLevelConfig().mechanics.towerPhysics &&
      this.remainingParcels.length >= 2 &&
      !this.towerDrop &&
      !this.pendingPickup.active &&
      !this.doorstep &&
      this.strapBraceTimer <= 0 &&
      this.obstacleManager.getSafeRemaining() <= 0 &&
      this.counterLeanCooldown <= 0
    ) {
      const gustTrigger = (gusty || Math.abs(liveWindForce) > 14) && Math.random() < simDt * 0.24;
      const curveTrigger =
        this.driving.speed > 136 &&
        Math.abs(this.towerSway) > 5.4 &&
        this.towerRisk > 0.34 &&
        Math.random() < simDt * 0.36;
      if (gustTrigger || curveTrigger) {
        const kind: 'gust' | 'curve' = gustTrigger ? 'gust' : 'curve';
        const leanDir: -1 | 1 =
          kind === 'gust'
            ? liveWindForce !== 0
              ? (liveWindForce > 0 ? 1 : -1)
              : Math.random() < 0.5
                ? -1
                : 1
            : this.towerSway >= 0
              ? 1
              : -1;
        this.counterLeanChallenge = {
          active: true,
          kind,
          leanDir,
          timer: 1.5,
          maxTimer: 1.5,
        };
        this.counterLeanCooldown = 7.5;
        this.cargoSpring.velocity += leanDir * 85;
        this.physicalExaggerateTimer = 0.5;
        platform.playSound('alert');
        platform.vibrateShort();
      }
    }

    // Front-hook temp order: hard braking swings it; too much swing flings it off the handlebar.
    if (this.hookParcels.length > 0) {
      const swingTarget = this.driving.isBraking ? 1 : this.driving.speed > 140 ? 0.35 : 0;
      this.hookSwing += (swingTarget - this.hookSwing) * Math.min(1, dt * 8);
      if (this.driving.isBraking && this.driving.speed > 130) {
        this.hookRisk += dt * (0.75 + Math.max(0, this.driving.speed - 130) / 200);
        if (this.hookRisk >= 1) this.flingHookParcel();
      } else {
        this.hookRisk = Math.max(0, this.hookRisk - dt * 0.9);
      }
    }

    this.drivingTime -= simDt;
    if (this.freshTimer > 0) {
      const coldScale = this.runFanColdChain ? 0.5 : 1.0;
      this.freshTimer = Math.max(0, this.freshTimer - simDt * coldScale);
    }
    if (this.hornCooldown > 0) {
      this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    }

    if (this.drivingTime <= 0) {
      this.drivingTime = 0;
      const levelCfg = this.getActiveLevelConfig();
      const needsRevive =
        !this.repairAdUsed &&
        !this.reviveOfferActive &&
        !this.isFestivalChallenge &&
        (this.getGoalProgressCount() < levelCfg.goalDeliveries || this.challengeMode === 'endless');
      if (needsRevive) {
        this.reviveOfferActive = true;
        this.reviveCountdown = 6.0;
        platform.playSound('horn');
        platform.vibrateHeavy();
        return;
      }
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
      this.weatherCycleTimer = 11.5;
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
      this.roadTraction = Math.max(0.32, this.roadTraction - 0.08);
    }

    // Smoothly interpolate player position across lanes (x: -1, 0, 1)
    this.updatePlayerLaneInterpolation(simDt);

    if (this.synergyDashTimer > 0) {
      this.synergyDashTimer = Math.max(0, this.synergyDashTimer - simDt);
    }
    const veh = this.getCurrentVehicle();
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const slopeSpeed =
      this.getActiveDistrict().specialMechanic === 'slope' ? 1 + this.getDistrictSlope() * 0.6 : 1;
    const synergyDashMult = this.synergyDashTimer > 0 ? 1.24 : 1.0;
    const effectiveSpeedMult =
      veh.speedMult *
      slopeSpeed *
      synergyDashMult *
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
    if (this.synergyDashTimer > 0 && Math.random() < 0.55) {
      this.particleSystem.emitSparks(
        this.driving.renderLaneX + (Math.random() - 0.5) * 14,
        this.driving.getPlayerScreenY() + 26,
        2
      );
    }

    if (this.driving.isBraking && this.driving.speed > 80) {
      this.brakeParticleTimer -= simDt;
      if (this.brakeParticleTimer <= 0) {
        this.brakeParticleTimer = 0.08;
        if (this.weather === 'rainy') {
          this.particleSystem.emitWaterSpray(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 30, 6);
        } else if (this.weather === 'snowy') {
          this.particleSystem.emitWaterSpray(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 30, 4);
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
    } else if (this.weather === 'snowy' && this.driving.speed > 130) {
      // Crisp frosty snow spray kicked up by rear tire
      this.rainWakeTimer -= simDt;
      if (this.rainWakeTimer <= 0) {
        this.rainWakeTimer = 0.095;
        this.particleSystem.emitDust(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 32, 2);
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
            const ws = viewportAdapter.worldScale;
            const pY = this.driving.getPlayerScreenY();
            this.driving.spawnBurst(this.driving.renderLaneX, pY - 14 * ws, '#34D399', 12);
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
              pY - 64 * ws,
              '#34D399',
              1.12
            );
          },
        }
      );
      // Collect approaching delivery gate lanes so hazards never block deliveries!
      const gateLanes: LanePosition[] = [];
      this.driving.entityPool.forEachActive((ent) => {
        if (ent.gate && !ent.cleared && ent.y < this.driving.horizonY + 240) {
          gateLanes.push((ent.lane - 1) as LanePosition);
        }
      });

      this.obstacleManager.update(
        simDt,
        this.driving.speed,
        this.phase,
        this.weather,
        levelCfg.traffic,
        this.suddenEventManager.getProtectedLane(),
        gateLanes
      );
      this.updateTerrainGates(simDt);
    }
    this.weatherLayer.update(simDt, this.driving.speed, this.phase, this.weather, vm.w, vm.h, vm.horizonY);
    if (this.weatherLayer.consumeThunderBurst()) {
      this.driving.shakeMag = Math.max(this.driving.shakeMag, 4.5);
      this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 85;
      platform.vibrateShort();
    }
    this.particleSystem.update(simDt);

    // 2.5D natural physics simulation for dropped and bouncing parcels
    this.parcelPhysics.update(
      simDt,
      this.driving.speed,
      vm.horizonY,
      vm.h,
      (_p, hitX, hitY, hardImpact) => {
        this.particleSystem.emitDust(hitX, hitY, hardImpact ? 5 : 2);
        if (hardImpact) {
          platform.playSound('tape');
        }
      }
    );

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

  /** Evaluates the current packing layout against the active level's light-terrain checks. */
  private evaluatePackingTerrain(): {
    hasTerrain: boolean;
    hasHeightBar: boolean;
    hasNarrowAlley: boolean;
    clearanceHeight: number;
    towerHeight: number;
    heightExceeded: boolean;
    alleyWide: boolean;
    alleyReason: 'side' | 'long' | 'cantilever' | null;
  } {
    const t = this.getActiveLevelConfig().terrain;
    const towerHeight = this.packing.getTowerHeight();
    if (!t || t.kinds.length === 0) {
      return {
        hasTerrain: false,
        hasHeightBar: false,
        hasNarrowAlley: false,
        clearanceHeight: 99,
        towerHeight,
        heightExceeded: false,
        alleyWide: false,
        alleyReason: null,
      };
    }
    const hasHeightBar = t.kinds.includes('height_bar');
    const hasNarrowAlley = t.kinds.includes('narrow_alley');
    const clearanceHeight = t.clearanceHeight;
    const heightExceeded = hasHeightBar && towerHeight > clearanceHeight;
    const hasSideMount = this.packing.mounts.some(
      (m) => m.kind === 'side_left' || m.kind === 'side_right'
    );
    const hasHorizontalLong = this.packing.placed.some((p) => p.parcel.w >= 3);
    const analysis = this.packing.getTowerStrategyAnalysis();
    const alleyReason: 'side' | 'long' | 'cantilever' | null = !hasNarrowAlley
      ? null
      : hasSideMount
        ? 'side'
        : hasHorizontalLong
          ? 'long'
          : analysis.cantileverCount > 0
            ? 'cantilever'
            : null;
    return {
      hasTerrain: true,
      hasHeightBar,
      hasNarrowAlley,
      clearanceHeight,
      towerHeight,
      heightExceeded,
      alleyWide: alleyReason !== null,
      alleyReason,
    };
  }

  /** Returns live remaining cargo-tower height in grid units (drops as top parcels are delivered!). */
  private getLiveTowerHeight(): number {
    let maxTop = 0;
    for (const p of this.remainingParcels) {
      const top = (p.towerY ?? 0) + p.h;
      if (top > maxTop) maxTop = top;
    }
    return maxTop;
  }

  /** Checks whether live rig geometry violates a narrow alley (side mounts, wide long box, or cantilever). */
  private getLiveNarrowAlleyViolation(): {
    wide: boolean;
    reason: 'side' | 'long' | 'cantilever' | null;
  } {
    if (this.sideParcels.length > 0) {
      return { wide: true, reason: 'side' };
    }
    if (this.remainingParcels.some((p) => p.w >= 3)) {
      return { wide: true, reason: 'long' };
    }
    if (this.remainingParcels.some((p) => this.runCantileverParcelIds.has(p.id))) {
      return { wide: true, reason: 'cantilever' };
    }
    return { wide: false, reason: null };
  }

  /** Updates & spawns full-road cargo-geometry light terrain checks (限高杆 & 窄巷). */
  private updateTerrainGates(dt: number): void {
    const levelCfg = this.getActiveLevelConfig();
    const terrainCfg = levelCfg.terrain;
    if (!terrainCfg || terrainCfg.kinds.length === 0) return;

    const vm = this.getViewportMetrics();
    const horizonY = vm.horizonY;
    const roadH = vm.h;
    const playerY = this.driving.getPlayerScreenY();
    const ws = viewportAdapter.worldScale;

    for (let i = this.terrainGates.length - 1; i >= 0; i--) {
      const gate = this.terrainGates[i];
      const t = Math.max(0, Math.min(1.25, (gate.y - horizonY) / Math.max(1, roadH - horizonY)));
      const depthFactor = 0.25 + 0.95 * t;
      gate.y += this.driving.speed * depthFactor * dt;
      if (gate.flashTimer > 0) gate.flashTimer = Math.max(0, gate.flashTimer - dt);

      if (!gate.resolved && gate.y >= playerY - 12 * ws) {
        this.resolveTerrainGate(gate);
      }

      if (gate.y > roadH + 92 * ws) {
        this.terrainGates.splice(i, 1);
      }
    }

    // Spawn next terrain gate cleanly when no delivery gate banner or sudden event is competing
    const safeRem = this.obstacleManager.getSafeRemaining();
    const hasPendingGate = this.terrainGates.some((g) => !g.resolved);
    if (
      !hasPendingGate &&
      !this.driving.gateBanner &&
      !this.suddenEventManager.event.active &&
      !this.doorstep &&
      safeRem <= 0.35
    ) {
      this.terrainSpawnTimer -= dt;
      if (this.terrainSpawnTimer <= 0) {
        const kind = terrainCfg.kinds[this.terrainSpawnIndex % terrainCfg.kinds.length];
        this.terrainSpawnIndex++;
        this.terrainGates.push({
          id: this.terrainGateNextId++,
          kind,
          y: horizonY + 4,
          clearanceHeight: terrainCfg.clearanceHeight,
          resolved: false,
          result: 'pending',
          flashTimer: 0,
        });
        this.terrainSpawnTimer = terrainCfg.intervalSec;

        // Subtle warning chime only if current cargo build is at risk of clipping/scraping
        const atRisk =
          kind === 'height_bar'
            ? this.getLiveTowerHeight() > terrainCfg.clearanceHeight
            : this.getLiveNarrowAlleyViolation().wide;
        if (atRisk) {
          platform.playSound('alert');
        }
      }
    }
  }

  /** Evaluates a terrain gate when the vehicle crosses beneath/through it. */
  private resolveTerrainGate(gate: {
    id: number;
    kind: LightTerrainKind;
    y: number;
    clearanceHeight: number;
    resolved: boolean;
    result: 'pending' | 'passed' | 'braked' | 'clipped';
    flashTimer: number;
  }): void {
    gate.resolved = true;
    gate.flashTimer = 0.65;
    const ws = viewportAdapter.worldScale;
    const px = this.driving.renderLaneX;
    const py = this.driving.getPlayerScreenY();
    const braking = this.driving.isBraking || this.driving.speed < 115;

    if (gate.kind === 'height_bar') {
      const liveH = this.getLiveTowerHeight();
      if (liveH <= gate.clearanceHeight) {
        gate.result = 'passed';
        this.runTerrainPasses++;
        this.runTipEarned += 35;
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.contextBoostTimer = Math.max(this.contextBoostTimer, 0.55);
        platform.playSound('combo');
        platform.vibrateShort();
        this.driving.spawnBurst(px, py - 24 * ws, '#34D399', 12);
        this.driving.spawnText(
          `🚧 低矮稳过限高杆 +¥35!`,
          px,
          py - 64 * ws,
          '#16A34A',
          1.12
        );
      } else if (braking) {
        gate.result = 'braked';
        this.runTerrainScrapes++;
        this.runCargoLoss += 12;
        this.towerRisk = Math.min(0.92, this.towerRisk + 0.2);
        this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 145;
        this.driving.shakeMag = Math.max(this.driving.shakeMag, 4.5);
        platform.playSound('skid');
        platform.vibrateShort();
        this.driving.spawnBurst(px, py - 42 * ws, '#F59E0B', 8);
        this.driving.spawnText(
          `⚠️ 减速擦过限高杆 -¥12 (塔高${liveH}>${gate.clearanceHeight})`,
          px,
          py - 64 * ws,
          '#D97706',
          1.05
        );
      } else {
        gate.result = 'clipped';
        this.runTerrainScrapes++;
        this.runCargoLoss += 30;
        this.driving.speed = Math.max(85, this.driving.speed * 0.65);
        this.driving.shakeMag = Math.max(this.driving.shakeMag, 8.5);
        this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 240;
        this.towerRisk = Math.min(1.0, this.towerRisk + (this.strapBound ? 0.26 : 0.44));
        // Top parcel takes a knock from the overhead beam
        const topStack = this.getTowerStack();
        const topParcel = topStack.length > 0 ? topStack[topStack.length - 1] : null;
        if (topParcel) {
          const ord = this.activeDeliveryOrders.find((o) => o.parcelId === topParcel.id && !o.delivered);
          if (ord) ord.damage = (ord.damage ?? 0) + 1;
        }
        platform.playSound('crash');
        platform.vibrateMedium();
        this.driving.spawnBurst(px, py - 52 * ws, '#EF4444', 14);
        this.driving.spawnText(
          `💥 货塔超限刮杆! -¥30 · 用车斗/侧挂降高`,
          px,
          py - 68 * ws,
          '#DC2626',
          1.12
        );
        if (!this.strapBound && this.towerRisk >= 0.86 && !this.towerDrop) {
          this.triggerTowerDrop();
        }
      }
      return;
    }

    // narrow_alley resolution
    const wideCheck = this.getLiveNarrowAlleyViolation();
    if (!wideCheck.wide) {
      gate.result = 'passed';
      this.runTerrainPasses++;
      this.runTipEarned += 35;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.contextBoostTimer = Math.max(this.contextBoostTimer, 0.55);
      platform.playSound('combo');
      platform.vibrateShort();
      this.driving.spawnBurst(px, py - 18 * ws, '#34D399', 12);
      this.driving.spawnText(`🧱 瘦身稳穿窄巷 +¥35!`, px, py - 64 * ws, '#16A34A', 1.12);
    } else {
      const reasonTxt =
        wideCheck.reason === 'side' ? '侧挂' : wideCheck.reason === 'long' ? '横长件' : '悬挑货';
      if (braking) {
        gate.result = 'braked';
        this.runTerrainScrapes++;
        this.runCargoLoss += 12;
        this.towerRisk = Math.min(0.92, this.towerRisk + 0.18);
        this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 130;
        this.driving.shakeMag = Math.max(this.driving.shakeMag, 4.5);
        platform.playSound('skid');
        platform.vibrateShort();
        this.driving.spawnBurst(px - 22 * ws, py - 16 * ws, '#F59E0B', 5);
        this.driving.spawnBurst(px + 22 * ws, py - 16 * ws, '#F59E0B', 5);
        this.driving.spawnText(
          `⚠️ 减速擦墙过窄巷! ${reasonTxt}刮花 -¥12`,
          px,
          py - 64 * ws,
          '#D97706',
          1.05
        );
      } else {
        gate.result = 'clipped';
        this.runTerrainScrapes++;
        this.runCargoLoss += 30;
        this.driving.speed = Math.max(85, this.driving.speed * 0.65);
        this.driving.shakeMag = Math.max(this.driving.shakeMag, 8.5);
        this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 230;
        this.towerRisk = Math.min(1.0, this.towerRisk + (this.strapBound ? 0.24 : 0.40));
        if (wideCheck.reason === 'side' && this.sideParcels.length > 0) {
          const sp = this.sideParcels[0];
          const ord = this.activeDeliveryOrders.find((o) => o.parcelId === sp.id && !o.delivered);
          if (ord) ord.damage = (ord.damage ?? 0) + 1;
        }
        platform.playSound('crash');
        platform.vibrateMedium();
        this.driving.spawnBurst(px - 24 * ws, py - 18 * ws, '#EF4444', 8);
        this.driving.spawnBurst(px + 24 * ws, py - 18 * ws, '#EF4444', 8);
        this.driving.spawnText(
          `💥 ${reasonTxt}刮蹭窄巷! -¥30 · 改竖叠/车斗`,
          px,
          py - 68 * ws,
          '#DC2626',
          1.12
        );
        if (!this.strapBound && this.towerRisk >= 0.88 && !this.towerDrop) {
          this.triggerTowerDrop();
        }
      }
    }
  }

  /** Renders 2.5D perspective height bars & narrow alley choke points spanning the full road width. */
  private renderTerrainGates(
    ctx: CanvasRenderingContext2D,
    minY: number,
    maxY: number,
    logicalH: number,
    roadBounds: RoadPerspectiveBounds,
    pass: 'behind' | 'front'
  ): void {
    if (this.terrainGates.length === 0) return;
    const horizonY = roadBounds.horizonY;
    const ws = viewportAdapter.worldScale;
    const outline = '#111111';

    const list = this.terrainGates
      .filter((g) => {
        // For height bars right at the player plane, draw the overhead arch in front of the player so they ride under it!
        if (g.kind === 'height_bar') {
          const splitAdj = g.y + 18 * ws;
          return pass === 'behind' ? splitAdj <= maxY : splitAdj > minY;
        }
        return g.y > minY && g.y <= maxY;
      })
      .sort((a, b) => a.y - b.y);

    for (const gate of list) {
      const t = Math.max(0, Math.min(1.22, (gate.y - horizonY) / Math.max(1, logicalH - horizonY)));
      const scale = (0.34 + 0.78 * t) * ws;
      const roadLeft = roadBounds.roadTopLeft + (roadBounds.roadBotLeft - roadBounds.roadTopLeft) * t;
      const roadRight = roadBounds.roadTopRight + (roadBounds.roadBotRight - roadBounds.roadTopRight) * t;
      const roadW = Math.max(40, roadRight - roadLeft);
      const midX = (roadLeft + roadRight) * 0.5;
      const y = gate.y;

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (gate.kind === 'height_bar') {
        const liveH = this.getLiveTowerHeight();
        const willPass = liveH <= gate.clearanceHeight;
        const pillarW = Math.max(4, 11 * scale);
        const beamH = Math.max(5, 13 * scale);
        // Arch height visually reflects clearanceHeight (3 units ~ low gantry, 4 units ~ higher)
        const archClearPx = (52 + gate.clearanceHeight * 13) * scale;
        const leftPillarX = roadLeft - pillarW * 0.65;
        const rightPillarX = roadRight - pillarW * 0.35;
        const beamTopY = y - archClearPx - beamH;

        // Ground shadow & painted road clearance strip directly under the bar
        ctx.fillStyle = 'rgba(20, 15, 10, 0.20)';
        ctx.fillRect(roadLeft, y - 3 * scale, roadW, 6 * scale);
        ctx.fillStyle = willPass ? 'rgba(34, 197, 94, 0.22)' : 'rgba(239, 68, 68, 0.24)';
        ctx.fillRect(roadLeft + 2 * scale, y - 5 * scale, roadW - 4 * scale, 9 * scale);

        // Twin yellow-black steel gantry upright pillars
        ctx.fillStyle = '#EAB308';
        ctx.strokeStyle = outline;
        ctx.lineWidth = Math.max(1.2, 2.2 * scale);
        ctx.beginPath();
        ctx.roundRect(leftPillarX, beamTopY, pillarW, archClearPx + beamH, 2 * scale);
        ctx.roundRect(rightPillarX, beamTopY, pillarW, archClearPx + beamH, 2 * scale);
        ctx.fill();
        ctx.stroke();

        // Dark base footings
        ctx.fillStyle = '#334155';
        ctx.fillRect(leftPillarX - 2 * scale, y - 6 * scale, pillarW + 4 * scale, 7 * scale);
        ctx.fillRect(rightPillarX - 2 * scale, y - 6 * scale, pillarW + 4 * scale, 7 * scale);

        // Overhead clearance beam with yellow-black diagonal hazard stripes
        const beamX = leftPillarX - 2 * scale;
        const beamW = rightPillarX + pillarW + 2 * scale - beamX;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(beamX, beamTopY, beamW, beamH, 3 * scale);
        ctx.fillStyle = gate.result === 'clipped' ? '#EF4444' : '#FACC15';
        ctx.fill();
        ctx.clip();
        ctx.fillStyle = '#1E293B';
        const stripeStep = Math.max(6, 16 * scale);
        for (let sx = beamX - beamH; sx < beamX + beamW + beamH; sx += stripeStep) {
          ctx.beginPath();
          ctx.moveTo(sx, beamTopY + beamH);
          ctx.lineTo(sx + stripeStep * 0.45, beamTopY + beamH);
          ctx.lineTo(sx + stripeStep * 0.45 + beamH * 0.7, beamTopY);
          ctx.lineTo(sx + beamH * 0.7, beamTopY);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        ctx.strokeStyle = outline;
        ctx.lineWidth = Math.max(1.3, 2.4 * scale);
        ctx.beginPath();
        ctx.roundRect(beamX, beamTopY, beamW, beamH, 3 * scale);
        ctx.stroke();

        // Hanging clearance sign in center of beam
        const signW = Math.max(58, 128 * scale);
        const signH = Math.max(15, 25 * scale);
        const signX = midX - signW * 0.5;
        const signY = beamTopY + beamH + 2 * scale;
        const badgeBg =
          gate.result === 'passed'
            ? '#16A34A'
            : gate.result === 'clipped'
              ? '#DC2626'
              : willPass
                ? '#FEF9C3'
                : '#FEE2E2';
        const badgeBorder =
          gate.result === 'passed'
            ? '#14532D'
            : gate.result === 'clipped'
              ? '#7F1D1D'
              : willPass
                ? '#15803D'
                : '#DC2626';
        ctx.fillStyle = badgeBg;
        ctx.strokeStyle = badgeBorder;
        ctx.lineWidth = Math.max(1.2, 2.2 * scale);
        ctx.beginPath();
        ctx.roundRect(signX, signY, signW, signH, 5 * scale);
        ctx.fill();
        ctx.stroke();

        const signText =
          gate.result === 'passed'
            ? `✓ 稳过限高 +¥35`
            : gate.result === 'braked'
              ? `⚠️ 减速擦过`
              : gate.result === 'clipped'
                ? `💥 货塔超高刮杆!`
                : willPass
                  ? `🚧 限高${gate.clearanceHeight}格 · ✓稳过`
                  : `🚧 限高${gate.clearanceHeight}格 · ⚠超高(${liveH})`;
        ctx.fillStyle =
          gate.result === 'passed' || gate.result === 'clipped'
            ? '#FFFFFF'
            : willPass
              ? '#166534'
              : '#B91C1C';
        ctx.font = `900 ${Math.max(8, Math.round(11 * scale))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, signText, midX, signY + signH * 0.52, signW - 8 * scale);
      } else {
        // narrow_alley: twin inward-squeezing brick/bollard alley cheek walls on both road curbs
        const wideCheck = this.getLiveNarrowAlleyViolation();
        const willPass = !wideCheck.wide;
        const wallInward = roadW * 0.14;
        const wallH = Math.max(16, 46 * scale);
        const wallDepth = Math.max(8, 22 * scale);

        // Ground squeeze chevrons / painted narrow-corridor lane guide
        ctx.fillStyle = willPass ? 'rgba(34, 197, 94, 0.16)' : 'rgba(239, 68, 68, 0.20)';
        ctx.fillRect(roadLeft + wallInward, y - wallDepth * 0.5, roadW - wallInward * 2, wallDepth);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.42)';
        ctx.fillRect(roadLeft, y - wallDepth * 0.5, wallInward, wallDepth);
        ctx.fillRect(roadRight - wallInward, y - wallDepth * 0.5, wallInward, wallDepth);

        // Left & right brick/stone alley cheek walls jutting into the road shoulders
        const drawWallSide = (isLeft: boolean) => {
          const outerX = isLeft ? roadLeft - 14 * scale : roadRight - wallInward;
          const totalW = wallInward + 14 * scale;
          const topY = y - wallH;
          // Shadow
          ctx.fillStyle = 'rgba(20, 15, 10, 0.25)';
          ctx.fillRect(outerX, y - 2 * scale, totalW, 5 * scale);
          // Masonry body
          ctx.fillStyle = '#B45309';
          ctx.strokeStyle = outline;
          ctx.lineWidth = Math.max(1.2, 2.2 * scale);
          ctx.beginPath();
          ctx.roundRect(outerX, topY, totalW, wallH, 3 * scale);
          ctx.fill();
          ctx.stroke();
          // Roof cap tile
          ctx.fillStyle = '#78350F';
          ctx.fillRect(outerX - 2 * scale, topY - 4 * scale, totalW + 4 * scale, 6 * scale);
          ctx.strokeRect(outerX - 2 * scale, topY - 4 * scale, totalW + 4 * scale, 6 * scale);
          // Yellow-black warning edge bumper facing traffic
          const edgeX = isLeft ? outerX + totalW - 6 * scale : outerX;
          ctx.fillStyle = gate.result === 'clipped' ? '#EF4444' : '#FACC15';
          ctx.fillRect(edgeX, topY + 2 * scale, 6 * scale, wallH - 4 * scale);
          ctx.fillStyle = '#1E293B';
          for (let sy = topY + 4 * scale; sy < y - 6 * scale; sy += 10 * scale) {
            ctx.fillRect(edgeX, sy, 6 * scale, 4.5 * scale);
          }
          ctx.strokeRect(edgeX, topY + 2 * scale, 6 * scale, wallH - 4 * scale);
        };
        drawWallSide(true);
        drawWallSide(false);

        // Overhead taut warning wire + centered narrow-alley sign between the walls
        const wireY = y - wallH + 6 * scale;
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.72)';
        ctx.lineWidth = Math.max(1, 1.8 * scale);
        ctx.beginPath();
        ctx.moveTo(roadLeft + wallInward, wireY);
        ctx.lineTo(roadRight - wallInward, wireY);
        ctx.stroke();

        const signW = Math.max(60, 134 * scale);
        const signH = Math.max(15, 25 * scale);
        const signX = midX - signW * 0.5;
        const signY = wireY - signH * 0.5;
        ctx.fillStyle =
          gate.result === 'passed'
            ? '#16A34A'
            : gate.result === 'clipped'
              ? '#DC2626'
              : willPass
                ? '#FEF9C3'
                : '#FEE2E2';
        ctx.strokeStyle =
          gate.result === 'passed'
            ? '#14532D'
            : gate.result === 'clipped'
              ? '#7F1D1D'
              : willPass
                ? '#15803D'
                : '#DC2626';
        ctx.lineWidth = Math.max(1.2, 2.2 * scale);
        ctx.beginPath();
        ctx.roundRect(signX, signY, signW, signH, 5 * scale);
        ctx.fill();
        ctx.stroke();

        const reasonTag =
          wideCheck.reason === 'side' ? '侧挂刮墙' : wideCheck.reason === 'long' ? '横件偏宽' : '悬挑偏宽';
        const signText =
          gate.result === 'passed'
            ? '✓ 瘦身穿巷 +¥35'
            : gate.result === 'braked'
              ? '⚠️ 减速擦墙过'
              : gate.result === 'clipped'
                ? '💥 偏宽刮墙!'
                : willPass
                  ? '🧱 窄巷 · ✓瘦身稳过'
                  : `🧱 窄巷 · ⚠${reasonTag}`;
        ctx.fillStyle =
          gate.result === 'passed' || gate.result === 'clipped'
            ? '#FFFFFF'
            : willPass
              ? '#166534'
              : '#B91C1C';
        ctx.font = `900 ${Math.max(8, Math.round(11 * scale))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, signText, midX, signY + signH * 0.52, signW - 8 * scale);
      }

      ctx.restore();
    }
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
    this.hookParcels = this.hookParcels.filter((p) => p.id !== order.parcelId);
    this.sideParcels = this.sideParcels.filter((p) => p.id !== order.parcelId);
    this.bedParcels = this.bedParcels.filter((p) => p.id !== order.parcelId);
    this.packing.placed = this.packing.placed.filter((p) => p.parcel.id !== order.parcelId);
    this.driving.expireOrder(order.orderId);
    this.runExpired++;

    const fine = order.timeoutPenalty ?? 0;
    if (fine > 0) {
      this.runTimeoutPenalty += fine;
    }
    if (order.orderRole !== 'bonus' && !order.isTemp) {
      const nb = this.neighbors.find((n) => n.id === order.customerId);
      if (nb) {
        nb.satisfaction = Math.max(0, (nb.satisfaction ?? 50) - 8);
        nb.prefStreak = 0;
        this.recordNeighborFeedback(nb, {
          parcelName: order.parcelName,
          parcelType: order.parcelType,
          mood: 'bad',
          note: '超时退单了，下次请优先派送！',
          day: todayKey(),
        });
        this.saveProgress();
      }
    }
    platform.playSound('timeout');
    platform.vibrateHeavy();
    this.driving.spawnText(
      fine > 0
        ? `${order.destLabel} 超时退单 -¥${fine}!`
        : `${order.destLabel} 等不及走了 · 差评`,
      this.driving.renderLaneX,
      this.driving.getPlayerScreenY() - 86,
      '#FCA5A5',
      1.08
    );
  }

  private orderPatienceSec(orderId?: string): number {
    if (!orderId) return 0;
    const order = this.activeDeliveryOrders.find((o) => o.orderId === orderId && !o.delivered);
    return order ? Math.max(0, Math.ceil(order.patience)) : 0;
  }

  private updateGameOverState(dt: number): void {
    this.summaryAnimTime += dt;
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
    const ws = viewportAdapter.worldScale;
    const playerBox = this.driving.getPlayerHitbox(this.packingStats.hasLongParcel);
    const playerY = this.driving.getPlayerScreenY();
    const cfg = PHASE_CONFIGS[this.phase];

    // Expanded near-miss flanking bounding box for high-speed grazing combos
    const nearMissBox: BoundingBox = {
      x: playerBox.x - 56 * ws,
      y: playerBox.y + 4 * ws,
      width: playerBox.width + 112 * ws,
      height: Math.max(8 * ws, playerBox.height - 8 * ws),
    };

    // 1. Check pooled 3-lane obstacles managed by ObstacleManager
    this.obstacleManager.pool.forEachActive((obs) => {
      if (obs.cleared || this.crashInvulnTimer > 0) return;

      const obsBox = this.obstacleManager.getHitbox(obs);
      const pos = this.obstacleManager.getPerspectiveTransform(obs);

      if (this.checkAABBOverlap(playerBox, obsBox)) {
        obs.cleared = true;
        if (this.synergyDashTimer > 0 && this.collisionTier(obs.type) !== 'heavy') {
          this.runTipEarned += 15;
          platform.playSound('combo');
          platform.vibrateShort();
          this.particleSystem.emitSparks(pos.x, pos.y, 12);
          this.driving.spawnText('⚡ 氮气破障 +¥15!', this.driving.renderLaneX, playerY - 62 * ws, '#38BDF8', 1.1);
        } else if (this.synergyDashTimer > 0) {
          this.synergyDashTimer = 0;
          this.crashInvulnTimer = Math.max(this.crashInvulnTimer, 0.8);
          platform.playSound('tape');
          platform.vibrateMedium();
          this.particleSystem.emitSparks(pos.x, pos.y, 16);
          this.driving.spawnText('⚡ 氮气护体抵消重撞!', this.driving.renderLaneX, playerY - 62 * ws, '#38BDF8', 1.15);
        } else {
          this.triggerCollisionPenalty(obs.type, pos.x, pos.y);
        }
      } else if (
        !obs.grazed &&
        obs.y > playerY - 14 * ws &&
        obs.y < playerY + 36 * ws &&
        this.checkAABBOverlap(nearMissBox, obsBox)
      ) {
        obs.grazed = true;
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        const speedBonus = this.driving.isAccelerating || this.driving.speed > cfg.cruiseSpeed * 1.05 ? 25 : 15;
        this.runTipEarned += speedBonus;
        platform.playSound('combo');
        platform.vibrateShort();
        this.driving.spawnBurst(this.driving.renderLaneX, playerY - 14 * ws, '#FACC15', 8);
        this.driving.spawnText(`极限擦肩 +${this.combo}连击!`, this.driving.renderLaneX, playerY - 58 * ws, '#FACC15', 1.05);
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

      // A gate or roadside pickup that slipped past the rear wheel:
      if (ent.kind === 'zone' && ent.y > playerY + 44 * ws) {
        ent.cleared = true;
        const missPos = this.driving.getEntityScreenCenter(ent);
        if (ent.gate) {
          this.driving.spawnText(
            `错过 ${ent.destLabel ?? '客户'} 的件`,
            missPos.x,
            playerY - 102 * ws,
            '#FCA5A5',
            1.0
          );
        } else if (ent.zoneType === 'pickup_point') {
          // 接取失败: 路边临时件脱手掉落，触发自然下落与弹跳物理模拟！
          this.parcelPhysics.spawnDroppingParcel({
            x: missPos.x,
            y: ent.y - 10 * ws,
            z: 32 * ws,
            vx: (ent.lane === 0 ? 1 : ent.lane === 2 ? -1 : (Math.random() < 0.5 ? -1 : 1)) * 65 * ws,
            vy: 30 * ws,
            vz: 180 * ws,
            vRot: (Math.random() - 0.5) * 8,
            name: ent.targetParcelName || '顺路急件',
            type: ent.targetParcelType || 'normal',
            reason: 'miss_pickup',
          });
          this.driving.spawnText('接取失败! 顺路件脱手', missPos.x, playerY - 80 * ws, '#FCA5A5', 1.05);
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
            this.driving.spawnBurst(center.x, center.y, '#22D3EE', 12);
            platform.playSound('pickup');
            platform.vibrateShort();

            // Roadside temp order rides the front hook: it adds no tower height / weight.
            // Its receiver is always a non-codex contact, never a codex neighbour.
            const pickName = '顺路急件';
            const tempContact = pickTransientContact();
            const newParcelId = `pickup_${Date.now()}`;
            this.hookParcels.push({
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
              routeColor: 'green',
              isTemp: true,
              fee: 75,
              tip: 25,
              customerId: tempContact.id,
              customerName: tempContact.name,
              destLabel: tempContact.role,
              door: '顺路送达',
              recipientId: tempContact.id,
              recipientName: tempContact.name,
              recipientRole: tempContact.role,
              recipientColor: tempContact.color,
              recipientInitial: tempContact.name.slice(0, 1),
              recipientPortrait: tempContact.portrait,
              recipientProxy: false,
              patience: PARCEL_PATIENCE.normal,
              delivered: false,
            });
            this.runTotalOrders++;
            this.runRoadPickups++;
            this.runFreightEarned += 75;
            this.driving.spawnText(`+¥75 临时单挂上车头! 前方交给 ${tempContact.role}`, this.driving.renderLaneX, playerY - 62 * ws, '#67E8F9', 1.12);
          }
        }
        return;
      }

      if (this.checkAABBOverlap(playerBox, entityBox)) {
        ent.cleared = true;
        const hType = ent.hazardType || 'cone';
        if (this.synergyDashTimer > 0 && this.collisionTier(hType) !== 'heavy') {
          this.runTipEarned += 15;
          platform.playSound('combo');
          this.particleSystem.emitSparks(center.x, center.y, 10);
          this.driving.spawnText('⚡ 氮气破障 +¥15!', this.driving.renderLaneX, playerY - 62 * ws, '#38BDF8', 1.05);
        } else if (this.synergyDashTimer > 0) {
          this.synergyDashTimer = 0;
          this.crashInvulnTimer = Math.max(this.crashInvulnTimer, 0.8);
          platform.playSound('tape');
          this.particleSystem.emitSparks(center.x, center.y, 14);
          this.driving.spawnText('⚡ 氮气护体抵消重撞!', this.driving.renderLaneX, playerY - 62 * ws, '#38BDF8', 1.1);
        } else if (this.runHeavyBulldozer && this.collisionTier(hType) !== 'heavy') {
          this.runTipEarned += 20;
          this.runBulldozerSmashes++;
          platform.playSound('combo');
          platform.vibrateShort();
          this.particleSystem.emitSparks(center.x, center.y, 12);
          this.driving.spawnText('🚜 重装压路破障 +¥20!', this.driving.renderLaneX, playerY - 62 * ws, '#F59E0B', 1.08);
        } else {
          this.triggerCollisionPenalty(hType, center.x, center.y);
        }
      } else if (
        !ent.grazed &&
        ent.y > playerY - 12 * ws &&
        ent.y < playerY + 34 * ws &&
        this.checkAABBOverlap(nearMissBox, entityBox)
      ) {
        ent.grazed = true;
        if (this.driving.isAccelerating || this.driving.speed > cfg.cruiseSpeed * 1.05) {
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.runTipEarned += 15;
          platform.playSound('combo');
          platform.vibrateShort();
          this.driving.spawnText('擦边 +1连击!', this.driving.renderLaneX, playerY - 58 * ws, '#FACC15', 1.0);
        }
      }
    });
  }

  private handleDeliveryZoneHit(ent: { customerId?: string; targetOrderId?: string; targetParcelName?: string; customerName?: string }, zx: number, zy: number): void {
    this.trackTutorial('deliver');
    // A gated door only delivers its own order; if that order is already gone/slipping, nothing happens.
    if (ent.targetOrderId) {
      const exists = this.activeDeliveryOrders.some(
        (o) => o.orderId === ent.targetOrderId && !o.delivered && !o.atRisk
      );
      if (!exists) return;
    }

    // LIFO pilot: only the parcel on top of the tower may be delivered; hook temp orders are exempt.
    if (this.getActiveLevelConfig().mechanics.lifoTower) {
      const candidate = ent.targetOrderId
        ? this.activeDeliveryOrders.find((o) => o.orderId === ent.targetOrderId && !o.delivered && !o.atRisk)
        : this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk);
      const onHook = candidate
        ? this.hookParcels.some((p) => p.id === candidate.parcelId) ||
          this.sideParcels.some((p) => p.id === candidate.parcelId) ||
          this.bedParcels.some((p) => p.id === candidate.parcelId)
        : false;
      const topIds = this.getTopParcels(2).map((p) => p.id);
      if (candidate && topIds.length > 0 && !topIds.includes(candidate.parcelId) && !onHook) {
        this.showGuide('先送塔顶那一件', {
          icon: '📦',
          tone: 'blocked',
          target: this.getDrivingControlsLayout().targetRect,
        });
        return;
      }
    }
    const wasAccelerating = this.driving.isAccelerating;
    this.driving.notifyDelivered();
    this.driving.spawnBurst(zx, zy, '#4ADE80', 14);
    this.particleSystem.emitConfetti(zx, zy - 20, 24);
    platform.playSound('deliver');
    platform.playSound('doorbell');
    platform.vibrateMedium();
    this.flashFeedback('34, 197, 94', 0.16);

    // 1. Identify specific parcel order delivered & pop from luggage stack!
    let targetOrder = ent.targetOrderId
      ? this.activeDeliveryOrders.find((o) => o.orderId === ent.targetOrderId && !o.delivered && !o.atRisk)
      : null;
    if (!targetOrder) {
      targetOrder = this.activeDeliveryOrders.find((o) => !o.delivered && !o.atRisk) || null;
    }

    let customerName = ent.customerName || '街坊';
    let parcelName = ent.targetParcelName || '包裹';
    let customerId: string = ent.customerId || 'mask_girl';

    if (targetOrder) {
      targetOrder.delivered = true;
      if (targetOrder.isSpecial && targetOrder.specialNeighborId) {
        this.runSpecialNeighbors.add(targetOrder.specialNeighborId);
      }
      if (targetOrder.isTemp) {
        this.runTempDelivered++;
      }
      this.runDeliveredUnits += PARCEL_TEMPLATES[targetOrder.parcelType]?.h ?? 1;
      customerName = targetOrder.customerName;
      parcelName = targetOrder.parcelName;
      customerId = targetOrder.customerId;

      // Pop / decrement parcel from the tower, front hook, side rails or bed.
      const pIdx = this.remainingParcels.findIndex((p) => p.id === targetOrder!.parcelId);
      const hIdx = this.hookParcels.findIndex((p) => p.id === targetOrder!.parcelId);
      const sIdx = this.sideParcels.findIndex((p) => p.id === targetOrder!.parcelId);
      const bIdx = this.bedParcels.findIndex((p) => p.id === targetOrder!.parcelId);
      let unloadQuality: 'clean' | 'buried' | 'neutral' = 'neutral';
      if (pIdx >= 0) {
        const deliveredParcel = this.remainingParcels[pIdx];
        const dX = deliveredParcel.towerX ?? 0;
        const dL = dX - deliveredParcel.w / 2 + 0.05;
        const dR = dX + deliveredParcel.w / 2 - 0.05;
        const dTop = (deliveredParcel.towerY ?? 0) + deliveredParcel.h;
        const overlappingAbove = this.remainingParcels.filter((other) => {
          if (other.id === deliveredParcel.id) return false;
          const oY = other.towerY ?? 0;
          if (oY < dTop - 0.05) return false;
          const oX = other.towerX ?? 0;
          const oL = oX - other.w / 2 + 0.05;
          const oR = oX + other.w / 2 - 0.05;
          return oL < dR && oR > dL;
        });
        this.remainingParcels.splice(pIdx, 1);
        if (this.getActiveLevelConfig().level >= 5) {
          if (overlappingAbove.length > 0) {
            unloadQuality = 'buried';
            // Settle parcels directly above so subsequent top-down unload checks remain accurate
            for (const above of overlappingAbove) {
              above.towerY = Math.max(0, (above.towerY ?? 0) - deliveredParcel.h);
            }
          } else {
            unloadQuality = 'clean';
          }
        }
      } else if (hIdx >= 0) {
        this.hookParcels.splice(hIdx, 1);
        this.hookSwing = 0;
        if (this.getActiveLevelConfig().level >= 5) unloadQuality = 'clean';
      } else if (sIdx >= 0) {
        this.sideParcels.splice(sIdx, 1);
        if (this.getActiveLevelConfig().level >= 5) unloadQuality = 'clean';
      } else if (bIdx >= 0) {
        this.bedParcels.splice(bIdx, 1);
        if (this.getActiveLevelConfig().level >= 5) unloadQuality = 'clean';
      } else {
        const nameIdx = this.remainingParcels.findIndex((p) => p.name === targetOrder!.parcelName);
        if (nameIdx >= 0) this.remainingParcels.splice(nameIdx, 1);
        else if (this.remainingParcels.length > 0) this.remainingParcels.pop();
      }
      if (unloadQuality === 'clean') {
        this.cleanUnloadStreak++;
        const cleanBonus = 20 * Math.min(4, this.cleanUnloadStreak) + (this.runTopDownOrderBonus ? 15 : 0);
        this.runTipEarned += cleanBonus;
        this.towerRisk = Math.max(0, this.towerRisk - 0.12);
        this.cargoSpring.offset *= 0.45;
        this.cargoSpring.velocity *= 0.4;
        const { playerY: pyClean, ws: wsClean } = this.getViewportMetrics();
        this.driving.spawnText(
          `✨ 顺手揭顶 ×${this.cleanUnloadStreak} +¥${cleanBonus}`,
          this.driving.renderLaneX,
          pyClean - 82 * wsClean,
          '#22C55E',
          1.06
        );
      } else if (unloadQuality === 'buried') {
        this.cleanUnloadStreak = 0;
        const joltDir = Math.random() < 0.5 ? -1 : 1;
        this.cargoSpring.velocity += joltDir * 115;
        this.towerRisk = Math.min(0.94, this.towerRisk + 0.14);
        platform.vibrateShort();
        const { playerY: pyBuried, ws: wsBuried } = this.getViewportMetrics();
        this.driving.spawnText(
          '📦 掏底抽货！货塔猛晃!',
          this.driving.renderLaneX,
          pyBuried - 82 * wsBuried,
          '#F97316',
          1.08
        );
      }
    } else if (this.remainingParcels.length > 0) {
      const removed = this.remainingParcels.pop();
      if (removed) parcelName = removed.name;
    }

    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.runDeliveries++;
    const isBonusOrder = targetOrder?.orderRole === 'bonus';
    if (isBonusOrder) {
      this.runBonusDeliveries++;
    } else {
      this.runRouteDeliveries++;
    }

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
    const { cx, playerY, ws } = this.getViewportMetrics();
    const platformStopBonus =
      this.getActiveDistrict().specialMechanic === 'slope' && this.driving.speed <= 95 ? 30 : 0;
    if (platformStopBonus > 0) {
      this.driving.spawnText('站台停靠 +¥30', cx, playerY - 52 * ws, '#FDE68A', 0.95);
    }
    const freshBonus =
      this.freshTimer > 0 && this.freshMaxTimer > 0 ? Math.round(35 * (this.freshTimer / this.freshMaxTimer)) : 0;
    const coldChainBonus =
      this.runFanColdChain && targetOrder?.parcelType === 'fresh' && this.freshTimer > 0 ? 25 : 0;
    if (coldChainBonus > 0) {
      this.driving.spawnText('❄️ 风冷锁鲜 +¥25!', cx, playerY - 66 * ws, '#38BDF8', 1.0);
    }
    const urgencyTipBonus =
      targetOrder?.urgency === 'express'
        ? Math.max(45, Math.round(targetOrder.tip * 0.65))
        : targetOrder?.urgency === 'priority'
        ? Math.max(25, Math.round(targetOrder.tip * 0.45))
        : 0;
    const isCantileverOrder = !!(targetOrder && this.runCantileverParcelIds.has(targetOrder.parcelId));
    const cantileverTipBonus = isCantileverOrder
      ? Math.round(Math.max(20, (targetOrder?.tip ?? 0) + urgencyTipBonus) * 0.5)
      : 0;
    const bonusOrderTip = isBonusOrder && targetOrder ? Math.max(30, Math.round(targetOrder.tip * 0.35)) : 0;
    const festivalTip = festivalRun?.tipBonus ?? 0;
    const preDamageTotal = Math.round(
      (basePayout +
        freshBonus +
        coldChainBonus +
        urgencyTipBonus +
        cantileverTipBonus +
        bonusOrderTip +
        festivalTip +
        platformStopBonus) *
        (1 + weatherTip) *
        mult
    );
    const damageMult = targetOrder?.broken
      ? 0.35
      : Math.max(0.4, 1 - (targetOrder?.damage ?? 0) * 0.2);
    const totalDrop = Math.round(preDamageTotal * damageMult);
    const damageLoss = Math.max(0, preDamageTotal - totalDrop) + (targetOrder?.compensation ?? 0);
    if (damageLoss > 0) {
      this.runCargoLoss += damageLoss;
      this.driving.spawnText(`货损 -¥${damageLoss}`, cx, playerY - 10 * ws, '#FCA5A5', 0.96);
    }

    this.runFreightEarned += basePayout;
    this.runTipEarned +=
      freshBonus +
      coldChainBonus +
      urgencyTipBonus +
      cantileverTipBonus +
      bonusOrderTip +
      festivalTip +
      platformStopBonus;
    if (cantileverTipBonus > 0) {
      this.driving.spawnText(
        `🎪 半格杂技送达！小费×1.5 +¥${cantileverTipBonus}`,
        this.driving.renderLaneX,
        playerY - 96 * ws,
        '#F59E0B',
        1.08
      );
    }
    if (targetOrder && this.runSynergyParcelIds.has(targetOrder.parcelId)) {
      const dashDur = this.runSynergyParcelIds.size >= 3 ? 2.8 : 2.2;
      this.synergyDashTimer = Math.max(this.synergyDashTimer, dashDur);
      this.driving.spawnBurst(this.driving.renderLaneX, playerY - 24 * ws, '#38BDF8', 14);
      this.driving.spawnText(
        '⚡ 同色顺路氮气！冲刺破障!',
        this.driving.renderLaneX,
        playerY - 114 * ws,
        '#38BDF8',
        1.14
      );
      platform.playSound('combo');
    }
    if (this.fastDepartBonus > 0 && this.runDeliveries === 1) {
      const fastBonus = Math.round(totalDrop * this.fastDepartBonus);
      this.runTipEarned += fastBonus;
      this.fastDepartBonus = 0;
      this.driving.spawnText(`⚡ 快速出发 · 首单小费 +¥${fastBonus}`, cx, playerY - 74 * ws, '#FDE68A', 1.05);
    }
    this.runComboBonus += Math.max(
      0,
      preDamageTotal - basePayout - freshBonus - urgencyTipBonus - cantileverTipBonus - bonusOrderTip - festivalTip
    );

    const nb = this.neighbors.find((n) => n.id === customerId);
    let satDoorText: string | undefined;
    let satDoorTone: 'love' | 'ok' | 'bad' | 'quest' | undefined;
    let satFeedbackLine: string | undefined;
    let satUnboxLine: string | undefined;
    let satStoryTitle: string | undefined;
    let questJustCompleted = false;

    if (nb) {
      const prev = nb.deliveries;
      nb.deliveries++;
      // Respect the district gate too: a locked neighbour must not celebrate early.
      if (
        prev < CODEX_UNLOCK_DELIVERIES &&
        nb.deliveries >= CODEX_UNLOCK_DELIVERIES &&
        this.maxUnlockedLevel >= (NEIGHBOR_UNLOCK_LEVEL[nb.id] ?? 1)
      ) {
        this.newlyUnlockedNames.push(nb.name);
      }

      // Neighbor Satisfaction & Route-Preference Streak engine (base route orders only)
      const prefCfg = NEIGHBOR_PREFERENCE_CONFIGS[nb.id];
      if (!isBonusOrder && prefCfg && targetOrder) {
        const isDamaged = !!(
          targetOrder.broken ||
          (targetOrder.damage ?? 0) > 0 ||
          (targetOrder.parcelType === 'fragile' && !this.fragileIntact)
        );
        const matchesPref = isParcelPreferredForNeighbor(nb.id, targetOrder.parcelType);
        const isQuest = !!(targetOrder.isSpecialQuest && targetOrder.specialQuestNeighborId === nb.id);
        const targetStreak = prefCfg.specialRequest.streakTarget;
        const curSat = typeof nb.satisfaction === 'number' ? nb.satisfaction : 50;

        if (isDamaged) {
          nb.satisfaction = Math.max(0, curSat - 12);
          nb.prefStreak = 0;
          const dmgPool = prefCfg.damagedFeedback;
          const note = dmgPool[nb.deliveries % dmgPool.length] ?? '包装磕损了，下次过坎慢一点！';
          this.recordNeighborFeedback(nb, {
            parcelName,
            parcelType: targetOrder.parcelType,
            mood: 'bad',
            note,
            day: todayKey(),
          });
          satDoorTone = 'bad';
          satDoorText = `满意${nb.satisfaction}% (-12 · 连击中断)`;
          satFeedbackLine = note;
        } else if (isQuest) {
          questJustCompleted = true;
          nb.satisfaction = Math.min(100, curSat + 20);
          nb.prefStreak = targetStreak;
          nb.specialQuestUnlocked = true;
          nb.specialQuestDay = todayKey();
          nb.specialQuestDoneCount = (nb.specialQuestDoneCount ?? 0) + 1;
          if (platform.loadData<string>('focusQuestNeighbor', '') === nb.id) {
            platform.saveData('focusQuestNeighbor', '');
          }
          const rewardCoins = targetOrder.specialQuestRewardCoins ?? prefCfg.specialRequest.rewardCoins;
          this.addEarnedCoins(rewardCoins);
          this.runSpecialNeighbors.add(nb.id);
          this.runSpecialQuestCompleted.push({
            neighborId: nb.id,
            title: prefCfg.specialRequest.title,
            rewardCoins,
          });
          this.recordNeighborFeedback(nb, {
            parcelName,
            parcelType: targetOrder.parcelType,
            mood: 'love',
            note: `完成特别需求「${prefCfg.specialRequest.title}」！`,
            day: todayKey(),
          });
          satDoorTone = 'quest';
          satDoorText = `★特需达成 +${rewardCoins}币 · 满意${nb.satisfaction}%`;
          satFeedbackLine = prefCfg.specialRequest.questLine;
          satUnboxLine = prefCfg.specialRequest.questUnboxLine;
          satStoryTitle = `★${prefCfg.specialRequest.title}`;
          this.driving.spawnText(
            `★ 特别需求达成！「${prefCfg.specialRequest.title}」+${rewardCoins}币`,
            this.driving.renderLaneX,
            playerY - 102 * ws,
            '#FACC15',
            1.15
          );
          platform.playSound('upgrade');
          track('special_quest_complete', {
            neighbor: nb.id,
            title: prefCfg.specialRequest.title,
            rewardCoins,
            doneCount: nb.specialQuestDoneCount,
          });
        } else if (matchesPref) {
          const satTip = getSatisfactionTier(curSat).tipBonus;
          if (satTip > 0) this.runTipEarned += satTip;
          nb.satisfaction = Math.min(100, curSat + 15);
          nb.prefStreak = (nb.prefStreak ?? 0) + 1;
          let justUnlockedQuest = false;
          if (!nb.specialQuestUnlocked && nb.prefStreak >= targetStreak) {
            nb.specialQuestUnlocked = true;
            justUnlockedQuest = true;
          }
          const lovedPool = prefCfg.lovedFeedback;
          const note = lovedPool[nb.deliveries % lovedPool.length];
          this.recordNeighborFeedback(nb, {
            parcelName,
            parcelType: targetOrder.parcelType,
            mood: 'love',
            note,
            day: todayKey(),
          });
          satDoorTone = justUnlockedQuest ? 'quest' : 'love';
          satFeedbackLine = note;
          if (justUnlockedQuest) {
            satDoorText = `★解锁特需：${prefCfg.specialRequest.title}`;
            this.driving.spawnText(
              `★ 解锁「${nb.dest}」特别需求：${prefCfg.specialRequest.title}！`,
              this.driving.renderLaneX,
              playerY - 102 * ws,
              '#FDE047',
              1.14
            );
            this.showNotice(`★ 解锁 ${nb.name} 特别需求「${prefCfg.specialRequest.title}」，去图鉴接取！`);
            platform.playSound('upgrade');
            track('special_quest_unlock', { neighbor: nb.id, title: prefCfg.specialRequest.title });
          } else {
            const streakShow = Math.min(nb.prefStreak, targetStreak);
            satDoorText = nb.specialQuestUnlocked
              ? `♥偏好满意 ${nb.satisfaction}%${satTip > 0 ? ` +¥${satTip}` : ''}`
              : `♥偏好连击 ${streakShow}/${targetStreak} · 满意${nb.satisfaction}%`;
            this.driving.spawnText(
              nb.specialQuestUnlocked
                ? `♥ 偏好命中！${nb.dest}满意${nb.satisfaction}%${satTip > 0 ? ` +¥${satTip}` : ''}`
                : `♥ 偏好连击 ${streakShow}/${targetStreak}！${nb.dest}满意+15`,
              this.driving.renderLaneX,
              playerY - 94 * ws,
              '#F472B6',
              1.04
            );
          }
        } else {
          nb.satisfaction = Math.min(100, curSat + 4);
          nb.prefStreak = 0;
          const neutralPool = prefCfg.neutralFeedback;
          const note = neutralPool[nb.deliveries % neutralPool.length];
          this.recordNeighborFeedback(nb, {
            parcelName,
            parcelType: targetOrder.parcelType,
            mood: 'ok',
            note,
            day: todayKey(),
          });
          satDoorTone = 'ok';
          satDoorText = `满意${nb.satisfaction}% · 偏好:${prefCfg.prefLabel}`;
        }
        this.saveProgress();
      }
    }
    if (nb) this.lastDeliveredNeighborId = nb.id;
    const onboardSec = Math.round((Date.now() - this.sessionStartMs) / 1000);
    if (!this.trackedFirstDelivery) {
      this.trackedFirstDelivery = true;
      track('onboard_first_delivery', { sec: onboardSec, level: this.getActiveLevelConfig().level });
    }
    if (!this.trackedFirstStory) {
      this.trackedFirstStory = true;
      track('onboard_first_story', { sec: onboardSec, neighbor: customerId });
    }
    if (customerId === 'cat_cafe') {
      this.catHijackCount = (this.catHijackCount || 0) + 1;
      platform.saveData('catHijackCount', this.catHijackCount);
    }

    const tag =
      questJustCompleted
        ? '★特别需求!'
        : isBonusOrder
        ? '顺路好单!'
        : targetOrder?.urgency === 'express'
        ? '⚡加急送达!'
        : targetOrder?.urgency === 'priority'
        ? '★优先送达!'
        : wasAccelerating
        ? '极速送达!'
        : '准时送达!';
    this.driving.spawnText(
      `+¥${totalDrop} [${tag}] ${customerName}的${parcelName}!`,
      this.driving.renderLaneX,
      playerY - 57 * ws,
      questJustCompleted ? '#FACC15' : isBonusOrder ? '#34D399' : '#4ADE80',
      1.1
    );
    if (targetOrder?.isSpecial) {
      this.driving.spawnText('♥ 心头好送达！熟悉度 +1', this.driving.renderLaneX, playerY - 86 * ws, '#FCA5A5', 1.05);
    }

    // 2.8-second doorstep theater: base route orders are always received in person by the codex neighbor;
    // extra-income bonus orders & roadside temp orders are received directly by their non-codex recipient.
    let recipient: TransientContact | null = targetOrder?.recipientId
      ? getTransientContact(targetOrder.recipientId) ?? null
      : null;
    if (!recipient && !nb) {
      recipient = getTransientContact(customerId) ?? pickTransientContact();
    }
    const isProxy = !!nb && !!recipient && !!targetOrder?.recipientProxy;
    const ownerName = nb?.name ?? customerName;
    const recipientName = recipient?.name ?? customerName;
    const recipientDoor = recipient
      ? isProxy
        ? `代 ${ownerName} 收`
        : isBonusOrder
          ? '顺路签收'
          : '临时件签收'
      : targetOrder?.isOldRegular
        ? '老主顾来访'
        : (nb?.tag ?? '');

    const chapters = nb && !recipient ? nb.storyChapters : [];
    let activeChapter = chapters[0];
    if (nb && !recipient && chapters.length > 0) {
      for (const ch of chapters) {
        if (this.isChapterUnlocked(nb, ch)) activeChapter = ch;
      }
    }
    const fragileBroken = targetOrder?.parcelType === 'fragile' && !this.fragileIntact;
    const fallbackLines = recipient
      ? [recipient.line]
      : NEIGHBOR_LINES[customerId as NeighborProfile['id']] ?? ['谢谢师傅！'];
    const isFirstDelivery = this.runDeliveries === 1;
    if (isFirstDelivery) {
      this.firstDeliverySlowmo = 1.0;
      this.firstDeliveryBanner = 1.8;
      this.firstDeliveryPayout = totalDrop;
    }
    this.doorstep = {
      timer: isFirstDelivery ? 3.4 : questJustCompleted ? 2.6 : 1.75,
      maxTimer: isFirstDelivery ? 3.4 : questJustCompleted ? 2.6 : 1.75,
      name: recipientName,
      door: recipientDoor,
      landmarkLabel: recipient
        ? isProxy
          ? (nb?.landmarkLabel ?? nb?.tag ?? '')
          : isBonusOrder
            ? recipient.role
            : '路边临时件'
        : targetOrder?.isOldRegular
          ? '老主顾来访'
          : (nb?.landmarkLabel ?? nb?.tag ?? ''),
      storyTitle:
        satStoryTitle ??
        (recipient
          ? isProxy
            ? '代收'
            : isBonusOrder
              ? '顺路赏单'
              : '临时件'
          : activeChapter
            ? activeChapter.title
            : '街头日常'),
      line:
        satFeedbackLine ??
        (recipient
          ? recipient.line
          : activeChapter
            ? activeChapter.line
            : fallbackLines[Math.floor(Math.random() * fallbackLines.length)]),
      unboxLine: fragileBroken
        ? '开箱一看：奶油蹭到盒盖上啦…下次过坎轻点！'
        : satUnboxLine ??
          (recipient
            ? recipient.unboxLine
            : activeChapter
              ? activeChapter.unboxLine
              : '拆开完好无损，顺手点了个五星好评！'),
      unboxOutcome: fragileBroken
        ? 'oops'
        : recipient
          ? 'delight'
          : activeChapter
            ? activeChapter.unboxOutcome
            : 'delight',
      payout: totalDrop,
      customerId,
      parcelName,
      fragileBroken,
      recipientRole: recipient?.role,
      recipientColor: recipient?.color,
      recipientInitial: recipient?.name.slice(0, 1),
      recipientPortrait: recipient?.portrait,
      isProxy,
      ownerName,
      satisfactionText: satDoorText,
      satisfactionTone: satDoorTone,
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
      this.driving.spawnText('⭐ 整箱全部送达! 大满贯 +¥100!', cx, playerY - 97 * ws, '#FACC15', 1.25);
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

      // Broken parcel flies off the cargo stack with natural gravity & bounce physics
      const { playerY: py, ws: wScale } = this.getViewportMetrics();
      const side = Math.random() < 0.5 ? -1 : 1;
      const spawned = this.parcelPhysics.spawnDroppingParcel({
        x: this.driving.renderLaneX + side * 16 * wScale,
        y: py - 18 * wScale,
        z: 48 * wScale,
        vx: side * (120 + Math.random() * 50) * wScale,
        vy: (20 + Math.random() * 35) * wScale,
        vz: (240 + Math.random() * 60) * wScale,
        vRot: side * 11,
        name: order.parcelName,
        type: order.parcelType,
        reason: 'collision',
      });
      if (spawned) spawned.broken = true;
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
    const { cx, playerY, ws } = this.getViewportMetrics();
    this.driving.spawnText(msg, cx, playerY - 12 * ws, '#FCA5A5', 0.96);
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
    const { cx, playerY, ws } = this.getViewportMetrics();
    this.driving.spawnText(tip, cx, playerY - 80 * ws, '#FDE68A', 0.9);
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
    const { cx, playerY, ws } = this.getViewportMetrics();
    // A speed bump taken while braking is a clean, rewarded pass, not a collision.
    if (type === 'speed_bump' && this.driving.isBraking) {
      platform.playSound('brake');
      platform.playSound('skid');
      platform.playSound('spring');
      platform.vibrateShort();
      this.physicalExaggerateTimer = 0.55;
      this.driving.triggerHitFeedback(true, hitX, hitY);
      this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * 78;
      this.runTipEarned += 20;
      this.driving.spawnText('稳健过坎 +¥20!', this.driving.renderLaneX, playerY - 37 * ws, '#60A5FA', 1.0);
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
    if (type === 'speed_bump') {
      this.physicalExaggerateTimer = 0.65;
      platform.playSound('skid');
      platform.playSound('spring');
    }
    platform.vibrateHeavy();
    this.driving.triggerHitFeedback(false, hitX, hitY);
    this.particleSystem.emitSparks(hitX, hitY, tier === 'heavy' ? 22 : 14);

    const strapDefense =
      tier === 'medium' || tier === 'heavy' ? this.tryAbsorbHitWithStrap(hitX, hitY) : 'none';
    const strapProtected = strapDefense !== 'none';
    let shieldProtected = false;
    if (!strapProtected && this.runFragileShieldCharges > 0 && (effectiveTier === 'medium' || effectiveTier === 'heavy')) {
      this.runFragileShieldCharges--;
      shieldProtected = true;
      platform.playSound('tape');
      platform.playSound('combo');
      this.flashFeedback('56, 189, 248', 0.2);
      this.driving.spawnText(
        '🛡️ 护顶气囊缓冲！保住易碎品!',
        this.driving.renderLaneX,
        playerY - 90 * ws,
        '#38BDF8',
        1.14
      );
    }
    const cargoProtected = strapProtected || shieldProtected;

    // P0: the cargo tower feels the hit (reduced when strap, fragile airbag, or heavy anchor absorbs impact).
    const impulseBase = effectiveTier === 'light' ? 100 : effectiveTier === 'medium' ? 200 : 300;
    const heavyAnchorMult = this.runTowerHeavyLow ? 0.75 : 1.0;
    const impulse =
      (strapDefense === 'braced'
        ? impulseBase * 0.2
        : shieldProtected
          ? impulseBase * 0.3
          : strapDefense === 'snapped'
            ? impulseBase * 0.45
            : impulseBase) * heavyAnchorMult;
    this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * impulse;
    if (levelCfg.mechanics.towerPhysics && strapDefense !== 'braced' && !shieldProtected) {
      const riskMult =
        (strapDefense === 'snapped' ? 0.35 : 1) * (this.runTowerHeavyLow && type === 'speed_bump' ? 0.65 : 1);
      this.towerRisk = Math.min(
        1,
        this.towerRisk +
          (effectiveTier === 'light' ? 0.07 : effectiveTier === 'medium' ? 0.17 : 0.3) * riskScale * riskMult
      );
    }

    if (crash && !cargoProtected) {
      this.crashTimer = 0.8;
      this.crashInvulnTimer = 1.2;
      this.driving.speed = Math.min(this.driving.speed, 80);
      this.driving.shakeMag = Math.max(this.driving.shakeMag, 13);
      platform.vibrateHeavy();
      this.particleSystem.emitDust(this.driving.renderLaneX, this.driving.getPlayerScreenY() + 30 * ws, 12);
      this.driving.spawnText('💥 摔车!', cx, playerY - 92 * ws, '#F87171', 1.2);
      track('crash', { level: levelCfg.level, type, tier });
      this.repairOfferTimer = 6;
    }

    // Physical parcel ejection & bouncing on obstacle collision (prevented when strap or airbag shields the cargo)
    if ((effectiveTier !== 'light' || crash) && !cargoProtected) {
      const dropCount = crash ? 2 : 1;
      const sampleTypes = this.remainingParcels.length > 0
        ? this.remainingParcels.map((p) => p.type)
        : (['normal'] as ParcelType[]);
      for (let i = 0; i < dropCount; i++) {
        const side = i % 2 === 0 ? (Math.random() < 0.5 ? -1 : 1) : -1;
        const pType = sampleTypes[i % sampleTypes.length];
        this.parcelPhysics.spawnDroppingParcel({
          x: this.driving.renderLaneX + side * (14 + i * 10) * ws,
          y: playerY - (16 + i * 8) * ws,
          z: (42 + i * 14) * ws,
          vx: side * (95 + Math.random() * 85) * ws,
          vy: (15 + Math.random() * 45) * ws,
          vz: (crash ? 250 : 185) * ws + Math.random() * 60 * ws,
          vRot: side * (8 + Math.random() * 5),
          type: pType,
          reason: 'collision',
        });
      }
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
    if (this.fragileDurability > 0 && tier !== 'light' && !cargoProtected) {
      this.fragileDurability--;
      if (this.fragileDurability <= 0) {
        this.fragileIntact = false;
        this.driving.spawnText('易碎蛋糕碎了!', this.driving.renderLaneX, playerY - 67 * ws, '#FCA5A5', 1.05);
      }
    }

    this.drivingTime = Math.max(0, this.drivingTime - penalty * timeScale);
    if (!cargoProtected) {
      this.applyCargoDamage(effectiveTier);
    }
    this.maybeShowCollisionTutorialHint();
    if (tier === 'light') {
      this.driving.spawnText(
        `${type === 'dog' ? '小狗' : '行人'}擦碰! 货塔一晃 -${penalty.toFixed(1)}s`,
        this.driving.renderLaneX,
        playerY - 37 * ws,
        '#FCA5A5',
        1.02
      );
    } else if (type === 'puddle') {
      this.wetSlipTimer = 1.25;
      this.driving.spawnBurst(hitX, hitY, '#38BDF8', 12);
      this.driving.spawnText(`积水打滑! 货塔一偏 -${penalty.toFixed(1)}s`, this.driving.renderLaneX, playerY - 37 * ws, '#38BDF8', 1.08);
    } else if (type === 'cone') {
      this.driving.spawnText(
        `撞上围挡! ${crash ? '摔车' : '货塔一晃'} -${penalty.toFixed(1)}s`,
        this.driving.renderLaneX,
        playerY - 37 * ws,
        '#FB923C',
        1.08
      );
    } else if (type === 'slow_cart') {
      this.driving.spawnText(
        `追尾慢车! ${crash ? '摔车' : '货塔一晃'} -${penalty.toFixed(1)}s`,
        this.driving.renderLaneX,
        playerY - 37 * ws,
        '#F87171',
        1.08
      );
    } else {
      this.driving.spawnText(`颠簸! 货塔一晃 -${penalty.toFixed(1)}s`, this.driving.renderLaneX, playerY - 37 * ws, '#F87171', 1.08);
    }
    track('collision', { level: levelCfg.level, type, tier, crash });
  }

  private triggerSuddenEventPenalty(kind: SuddenEventKind, hitX: number, hitY: number): void {
    const { cx, playerY, ws } = this.getViewportMetrics();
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
    const strapDefense = this.tryAbsorbHitWithStrap(hitX, hitY);
    const strapProtected = strapDefense !== 'none';
    const impulseBase = tier === 'heavy' ? 300 : 200;
    const impulse = strapDefense === 'braced' ? impulseBase * 0.2 : strapDefense === 'snapped' ? impulseBase * 0.45 : impulseBase;
    this.cargoSpring.velocity += (Math.random() < 0.5 ? -1 : 1) * impulse;
    if (levelCfg.mechanics.towerPhysics && strapDefense !== 'braced') {
      const riskMult = strapDefense === 'snapped' ? 0.35 : 1;
      this.towerRisk = Math.min(
        1,
        this.towerRisk + (tier === 'heavy' ? 0.3 : 0.17) * riskScale * riskMult
      );
    }

    if (crash && !strapProtected) {
      this.crashTimer = 0.8;
      this.crashInvulnTimer = 1.2;
      this.driving.speed = Math.min(this.driving.speed, 80);
      this.driving.shakeMag = Math.max(this.driving.shakeMag, 13);
      this.driving.spawnText('💥 摔车!', cx, playerY - 92 * ws, '#F87171', 1.2);
      track('crash', { level: levelCfg.level, type: kind, tier });
      this.repairOfferTimer = 6;
    }

    // Physical parcel ejection & bouncing on sudden emergency obstacle impact (protected by bound strap)
    if (!strapProtected) {
      const suddenDropCount = crash ? 2 : 1;
      const suddenSampleTypes = this.remainingParcels.length > 0
        ? this.remainingParcels.map((p) => p.type)
        : (['normal'] as ParcelType[]);
      for (let i = 0; i < suddenDropCount; i++) {
        const side = i % 2 === 0 ? (Math.random() < 0.5 ? -1 : 1) : 1;
        const pType = suddenSampleTypes[i % suddenSampleTypes.length];
        this.parcelPhysics.spawnDroppingParcel({
          x: this.driving.renderLaneX + side * 16 * ws,
          y: playerY - 18 * ws,
          z: (44 + i * 12) * ws,
          vx: side * (105 + Math.random() * 80) * ws,
          vy: (20 + Math.random() * 40) * ws,
          vz: (220 + Math.random() * 70) * ws,
          vRot: side * (9 + Math.random() * 5),
          type: pType,
          reason: 'collision',
        });
      }
    }

    const penalty = kind === 'temp_control' ? 3.5 : kind === 'dropped_box' ? 3.2 : 3.0;
    if (this.fragileDurability > 0 && !strapProtected) {
      this.fragileDurability--;
      if (this.fragileDurability <= 0) {
        this.fragileIntact = false;
        this.driving.spawnText('易碎蛋糕碎了!', this.driving.renderLaneX, playerY - 67 * ws, '#FCA5A5', 1.05);
      }
    }

    this.drivingTime = Math.max(0, this.drivingTime - penalty * timeScale);
    if (!strapProtected) {
      this.applyCargoDamage(tier);
    }
    const msg =
      kind === 'dropped_box'
        ? `砸中掉落货箱! 连击清零 -${penalty.toFixed(1)}s`
        : kind === 'darting_pet'
          ? `惊扰横穿萌宠! 连击清零 -${penalty.toFixed(1)}s`
          : `闯入交通管制! 连击清零 -${penalty.toFixed(1)}s`;
    this.driving.spawnText(msg, this.driving.renderLaneX, playerY - 37 * ws, '#F87171', 1.08);
    track('collision', { level: levelCfg.level, type: kind, tier, crash });
  }

  private finishDriving(): void {
    if (this.towerDrop) {
      this.towerDrop.timer = 0;
      this.resolveLostParcel();
    }
    // Neighbour medal: +5% tips per tier (5 / 10 / 15 five-heart neighbours).
    this.runTipEarned = Math.round(this.runTipEarned * (1 + 0.05 * this.getFiveHeartTier()));
    platform.playSound('victory');
    const levelCfg = this.getActiveLevelConfig();
    const intactBonus = this.fragileIntact && this.packing.placed.some((p) => p.parcel.type === 'fragile') ? 80 : 0;
    const roadPickupBonus = levelCfg.requireRoadPickup && this.runRoadPickups > 0 ? 60 : 0;
    this.runTipEarned +=
      intactBonus +
      roadPickupBonus +
      this.packingStats.synergyBonus +
      this.packingStats.fullLoadBonus +
      (this.packingStats.stabilityBonus ?? 0);
    this.runCleanBonus =
      this.runCollisions === 0 && this.runDeliveries > 0 ? 60 + levelCfg.level * 5 : 0;
    if (this.runCleanBonus > 0) {
      track('clean_run', { level: levelCfg.level, deliveries: this.runDeliveries });
    }

    // 超时评级：准时率 + 丢件数决定 S/A/B 三星评价，并给一笔评价奖金。
    this.runRating = this.computeRunRating();
    // Teaching levels are about learning, not punishment: passing them is always 3 stars.
    if (levelCfg.level <= 4 && this.runDeliveries >= levelCfg.goalDeliveries) {
      this.runRating = 3;
    }
    const lvl = levelCfg.level;
    this.runRatingBonus =
      this.runRating === 3 ? 60 + lvl * 4 : this.runRating === 2 ? 30 + lvl * 2 : 15 + lvl;

    // Check level clear goal & unlock next level (Lv.5+ standard runs require base-route deliveries)
    this.levelPassed =
      this.getGoalProgressCount() >= levelCfg.goalDeliveries &&
      (!levelCfg.requiredRoadPickups || this.runTempDelivered >= levelCfg.requiredRoadPickups);
    this.runProfitGrade = this.computeProfitGrade();
    if (levelCfg.level === 4 && this.levelPassed) {
      this.showNotice('货架可扩容：去车库升级货架');
    }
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

    this.runRankUpFrom = null;
    const totalRun = this.getRunTotal();
    this.lastCoinReward =
      this.runDeliveries > 0
        ? Math.max(MIN_RUN_COINS, Math.round(totalRun * RUN_COIN_RATE))
        : 0;
    this.addEarnedCoins(this.lastCoinReward);
    this.totalDeliveries += this.runDeliveries;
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
    this.todayMaxTower = Math.max(this.todayMaxTower, this.runParcelCount);
    this.todayBestTowerUnits = Math.max(this.todayBestTowerUnits, this.runDeliveredUnits);
    this.todayRuns++;
    if (this.runDeliveries > 0) {
    }
    const riderRank = getRiderRank(this.totalEarnedCoins).current;
    void leaderboard.submit({
      earnings: this.todayEarnings,
      tower: this.todayBestTowerUnits,
      single: 0,
      clean: 0,
      intact: 0,
      level: riderRank.level,
      title: riderRank.title,
      badge: this.getFiveHeartTier(),
    });
    this.showReceiptPoster = false;

    if (this.todayEarnings > 2380) {
      this.showNotice('🎉 你已登顶【今日单王】第 1 名！');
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
            : this.getGoalProgressCount() < levelCfg.goalDeliveries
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

    if (this.levelPassed && !this.challengeMode && !this.isFestivalChallenge) {
      for (const id of this.runSpecialNeighbors) this.addFamiliarity(id);
    }
    if (this.challengeMode === 'daily' && this.levelPassed && dailySystem.markChallengeDone()) {
      this.addEarnedCoins(120);
      this.saveProgress();
      this.showNotice('每日挑战完成 +120 金币');
    }
    if (this.challengeMode === 'endless') {
      const best = platform.loadData<number>('endlessBest', 0);
      if (totalRun > best) platform.saveData('endlessBest', totalRun);
      if (!platform.loadData<boolean>('endlessSharePromptDone', false)) {
        platform.saveData('endlessSharePromptDone', true);
        this.endlessSharePrompt = true;
        track('endless_share_prompt', { total: totalRun, delivered: this.runDeliveries });
        this.showNotice('第一次无尽跑完！点「分享这次货塔」晒一晒');
      }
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

    if (this.challengeMode) {
      if (this.challengeMode === 'endless') {
        const endlessRider = getRiderRank(this.totalEarnedCoins).current;
        void leaderboard.submitChallenge('endless', totalRun, endlessRider.level, endlessRider.title);
      }
      track('challenge_finish', {
        mode: this.challengeMode,
        score: totalRun,
        delivered: this.runDeliveries,
        level: levelCfg.level,
      });
    }

    this.saveProgress();
    if (!this.trackedFirstSettlement) {
      this.trackedFirstSettlement = true;
      track('onboard_first_settlement', {
        sec: Math.round((Date.now() - this.sessionStartMs) / 1000),
        level: this.getActiveLevelConfig().level,
        passed: this.levelPassed,
        deliveries: this.runDeliveries,
      });
    }
    this.settlementCause = this.buildSettlementCause();
    if (this.settlementCause) {
      track('settlement_cause', {
        line: this.settlementCause,
        brake: this.hardBrakeCount,
        turn: this.hardTurnCount,
        loss: this.runCargoLoss,
        lost: this.towerLostCount,
        expired: this.runExpired,
        strap: this.strapBound,
      });
    }
    const shareCopy = this.getSharePostCopy();
    platform.setSharePayload(
      shareCopy.shareTitle,
      undefined,
      `level=${levelCfg.level}&tower=${this.runTowerUnits}&parcels=${this.runParcelCount}`
    );
    this.summaryAnimTime = 0;
    this.stateManager.transitionTo('GAMEOVER');
  }

  /** Translate the run's physics into one causal sentence the player can read. */
  private buildSettlementCause(): string | null {
    const cause = this.hardBrakeCount > 0 ? '急刹' : this.hardTurnCount > 0 ? '过弯' : '颠簸';
    const topPlaced = [...this.packing.placed].sort(
      (a, b) => (b.y ?? 0) - (a.y ?? 0) || (b.x ?? 0) - (a.x ?? 0)
    )[0];
    const top = topPlaced?.parcel;
    if (this.runCargoLoss > 0) {
      const loss = Math.round(this.runCargoLoss);
      if (top && (top.type === 'fragile' || top.type === 'fresh')) {
        return `顶层${top.name}被${cause}震坏 -¥${loss}`;
      }
      return `货物在${cause}时受损 -¥${loss}`;
    }
    if (this.towerLostCount > 0) {
      return `塔顶${top?.name ?? '包裹'}在${cause}时掉落 -¥${this.towerLostPenalty}`;
    }
    const bottom = [...this.packing.placed].sort((a, b) => (a.y ?? 0) - (b.y ?? 0))[0]?.parcel;
    if (top && bottom && top.w * top.h > bottom.w * bottom.h && (topPlaced?.y ?? 0) > 0) {
      return `重的放太高，${cause}时更晃`;
    }
    if (!this.levelPassed && this.tracksRouteGoalOnly()) {
      const goal = this.getActiveLevelConfig().goalDeliveries;
      if (this.runRouteDeliveries < goal) {
        return `路线订单送达 ${this.runRouteDeliveries}/${goal} 单，还差 ${goal - this.runRouteDeliveries} 单达标`;
      }
    }
    if (this.runExpired > 0) {
      return `${this.runExpired} 单超时，路上多花了时间`;
    }
    if (this.runCollisions > 0) {
      return `碰撞 ${this.runCollisions} 次，货塔被晃得厉害`;
    }
    if (this.strapBound && (this.hardBrakeCount > 0 || this.hardTurnCount > 0)) {
      return '绑带帮你稳住了货塔';
    }
    return null;
  }

  /** True on Lv.5+ standard runs where Pickup separates base-route orders from extra-recipient bonus orders. */
  private tracksRouteGoalOnly(): boolean {
    return this.getActiveLevelConfig().level >= 5 && this.challengeMode === null;
  }

  /** Number of deliveries that count toward level completion goal. */
  private getGoalProgressCount(): number {
    return this.tracksRouteGoalOnly() ? this.runRouteDeliveries : this.runDeliveries;
  }

  /** +1 familiarity for a special order, only after a successful mainline run; 2/day per neighbour. */
  private addFamiliarity(id: NeighborProfile['id']): void {
    const nb = this.neighbors.find((n) => n.id === id);
    if (!nb) return;
    const today = todayKey();
    if ((nb.familiarityDay ?? '') !== today) {
      nb.familiarityDay = today;
      nb.familiarityToday = 0;
    }
    if ((nb.familiarityToday ?? 0) >= 2) return;
    const before = this.getHeartLevel(nb);
    nb.familiarity = (nb.familiarity ?? 0) + 1;
    nb.familiarityToday = (nb.familiarityToday ?? 0) + 1;
    const after = this.getHeartLevel(nb);
    if (after > before) this.showNotice(`${nb.name} 的好感提升了 ♥`);
    track('familiarity_gain', {
      neighbor: id,
      value: nb.familiarity,
      hearts: after,
    });
    this.saveProgress();
  }

  /** The single decision that cost the most this run, used for the settlement line. */
  private getWorstDecisionTag(): string | null {
    const options = [
      { v: this.towerLostPenalty, t: `塔顶掉了 ${this.towerLostCount} 件` },
      { v: this.runTimeoutPenalty, t: `超时 ${this.runExpired} 单` },
      { v: this.runCargoLoss, t: `货损 ¥${Math.round(this.runCargoLoss)}` },
      { v: this.runCollisions * 20, t: `碰撞 ${this.runCollisions} 次` },
    ];
    const worst = options.filter((o) => o.v > 0).sort((a, b) => b.v - a.v)[0];
    return worst ? worst.t : null;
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
        this.runFestivalReward +
        this.runAdDoubleBonus -
        this.towerLostPenalty -
        this.runTimeoutPenalty -
        this.runCargoLoss
    );
  }

  /** Evaluates star rating (1-3) based on delivery completion, clean driving (zero collisions), and intact cargo. */
  private computeRunRating(): 1 | 2 | 3 {
    const required =
      this.challengeMode === 'endless'
        ? Math.max(1, this.runTotalOrders)
        : this.getActiveLevelConfig().goalDeliveries;
    const shortfall = Math.max(0, required - this.getGoalProgressCount());
    // If player achieved goal with zero collisions and zero lost parcels, guarantee 3 stars!
    if (shortfall === 0) {
      if (this.runCollisions === 0 && this.towerLostCount === 0) return 3;
      if (this.runCollisions <= 2) return 3;
      return 2;
    }
    if (shortfall === 1) return 2;
    return 1;
  }

  /** Profit S/A/B: separate from stars, so a safe 3-star run can be B and a greedy 1-star run can be S. */
  private computeProfitGrade(): 1 | 2 | 3 {
    const level = this.getActiveLevelConfig();
    const target = Math.max(
      150,
      level.goalDeliveries * PROFIT_GRADE_TARGET_PER_ORDER +
        level.level * PROFIT_GRADE_TARGET_PER_LEVEL
    );
    const total = this.getRunTotal();
    if (total >= target * PROFIT_GRADE_S_MULT) return 3;
    if (total >= target) return 2;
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

    if (this.strapAdModal.active) {
      this.pointerDown = false;
      return;
    }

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
    if (!this.pointerDown || this.strapAdModal.active) return;
    const sf = viewportAdapter.scaleFactor;

    if (this.state === 'PACKING') {
      if ((this.dragTrayIdx !== null || this.dragPlacedIdx !== null) && !this.isDraggingParcel) {
        if (Math.hypot(pos.x - this.pointerStart.x, pos.y - this.pointerStart.y) > 8 * sf) {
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
      if (Math.abs(dx) > 26 * sf && Math.abs(dx) > Math.abs(dy)) {
        const dir: -1 | 1 = dx < 0 ? -1 : 1;
        const countered = this.tryResolveCounterLeanByDir(dir);
        if (this.switchPlayerLane(dir, countered) && !countered) platform.playSound('tap');
        this.swipeHandled = true;
      }
    }
  }

  public handlePointerEnd(pos: PointerEventData): void {
    this.pointerCurrent = pos;
    if (this.strapAdModal.active) {
      const sf = viewportAdapter.scaleFactor;
      const dist = Math.hypot(pos.x - this.pointerStart.x, pos.y - this.pointerStart.y);
      if (dist < 22 * sf) {
        this.handleStrapAdModalTap(pos.x, pos.y);
      }
      this.pointerDown = false;
      return;
    }
    if (this.splashTimer > 0) {
      if (this.splashDuration - this.splashTimer >= 0.6) this.finishSplash();
      this.pointerDown = false;
      return;
    }
    const sf = viewportAdapter.scaleFactor;
    const dist = Math.hypot(pos.x - this.pointerStart.x, pos.y - this.pointerStart.y);

    if (this.state === 'PACKING') {
      this.handlePackingEnd(pos.x, pos.y, dist < 10 * sf);
    } else if (this.state === 'DRIVING') {
      if (this.holdBrakePointer) this.contextBrakeTimer = Math.min(this.contextBrakeTimer, 0.12);
      this.holdAccelPointer = false;
      this.holdBrakePointer = false;
      if (!this.swipeHandled && dist < 14 * sf) {
        this.handleDrivingTap(pos.x, pos.y);
      }
    } else if (this.state === 'PICKUP') {
      if (dist < 20 * sf) this.handlePickupTap(pos.x, pos.y);
    } else if (this.state === 'LEVEL_MAP') {
      this.handleLevelMapTap(pos.x, pos.y);
    } else if (this.state === 'FESTIVAL_SELECT') {
      this.handleFestivalSelectTap(pos.x, pos.y);
    } else if (this.state === 'CHALLENGE') {
      if (dist < 18 * sf) this.handleChallengeHubTap(pos.x, pos.y);
    } else if (dist < 18 * sf) {
      this.handleMenuTap(pos.x, pos.y);
    }

    this.pointerDown = false;
    this.dragTrayIdx = null;
    this.dragPlacedIdx = null;
    this.isDraggingParcel = false;
  }

  public handleKeyDown(key: string): void {
    this.heldKeys.add(key);

    if (this.strapAdModal.active) {
      if (this.strapAdModal.timer <= 0 && (key === 'Enter' || key === ' ')) {
        this.completeStrapAdModal(true);
      } else if (key === 'Escape') {
        this.completeStrapAdModal(false);
      }
      return;
    }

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
      if (this.reviveOfferActive) {
        if (key === 'Enter' || key === ' ') {
          this.showRepairAd(true);
        } else if (key === 'Escape') {
          this.reviveOfferActive = false;
          this.finishDriving();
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
        const countered = this.tryResolveCounterLeanByDir(-1);
        if (this.switchPlayerLane(-1, countered) && !countered) platform.playSound('tap');
      } else if (key === 'd' || key === 'D' || key === 'ArrowRight') {
        const countered = this.tryResolveCounterLeanByDir(1);
        if (this.switchPlayerLane(1, countered) && !countered) platform.playSound('tap');
      } else if (key === ' ') {
        this.triggerHorn();
      } else if (key === 'e' || key === 'E') {
        if (this.getActiveLevelConfig().mechanics.strap) {
          this.triggerDrivingStrapAction();
        }
      } else if (key === 's' || key === 'S' || key === 'ArrowDown') {
        if (this.counterLeanChallenge.active) this.resolveCounterLeanSuccess();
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
    const vm = this.getViewportMetrics();
    const cellSize = vm.s(this.packing.cols >= 3 ? 62 : 70);
    const gap = vm.s(8);
    const gridW = this.packing.cols * cellSize + (this.packing.cols - 1) * gap;
    const gridH = this.packing.rows * cellSize + (this.packing.rows - 1) * gap;
    const boxX = (vm.w - gridW) / 2;
    const boxY =
      vm.s(132) + vm.topPad + Math.max(0, (Math.max(vm.s(220), vm.safeHeight * 0.44) - gridH) / 2);
    return { boxX, boxY, cellSize, gap, gridW, gridH };
  }

  private getTrayItemRect(idx: number) {
    const pk = this.getPackingLayout();
    const count = Math.max(1, this.packing.tray.length);
    const w = pk.s(count > 6 ? 37 : 52);
    const h = pk.s(count > 6 ? 52 : 58);
    const gap = pk.s(count > 6 ? 5 : 8);
    const totalW = Math.min(12, count) * w + Math.max(0, Math.min(12, count) - 1) * gap;
    const startX = Math.max(pk.stageLeft + pk.s(18), pk.cx - totalW / 2);
    const y = pk.trayPanelY - pk.s(count > 6 ? 37 : 40);
    return { x: startX + idx * (w + gap), y, w, h };
  }

  /** Responsive 2-column pickup shelf cards, capped at 5 rows (10 parcels) per page with pagination. */
  private getPickupCardRect(idx: number) {
    const pl = this.getPickupLayout();
    const total = this.pickup.candidates.length;
    const rows = Math.min(5, Math.max(1, Math.ceil(total / 2)));
    const padX = pl.s(16);
    const gapX = pl.s(10);
    const w = (pl.stageWidth - padX * 2 - gapX) / 2;
    const startX = pl.stageLeft + padX;
    let h = pl.s(rows >= 5 ? 84 : rows === 4 ? 92 : 102);
    let gapY = pl.s(rows >= 5 ? 7 : 9);
    const needed = rows * h + (rows - 1) * gapY;
    if (needed > pl.cardsAvailH) {
      h = Math.max(pl.s(54), Math.floor((pl.cardsAvailH - (rows - 1) * gapY) / rows));
    } else if (pl.cardsAvailH - needed > pl.s(20) && rows > 1) {
      const extraGap = Math.min(pl.s(7), Math.floor((pl.cardsAvailH - needed) / rows));
      gapY += extraGap;
    }
    const localIdx = idx % pl.pageSize;
    const col = localIdx % 2;
    const row = Math.floor(localIdx / 2);
    return { x: startX + col * (w + gapX), y: pl.cardsTop + row * (h + gapY), w, h };
  }

  private handlePickupTap(x: number, y: number): void {
    if (this.checkTutorialSkip(x, y)) return;
    const pl = this.getPickupLayout();
    // Back to lobby
    if (
      x >= pl.backRect.x - pl.s(2) &&
      x <= pl.backRect.x + pl.backRect.w + pl.s(4) &&
      y >= pl.backRect.y - pl.s(2) &&
      y <= pl.backRect.y + pl.backRect.h + pl.s(4)
    ) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    // Pagination buttons when > 10 parcels exist
    if (pl.hasPages) {
      const curPage = Math.max(0, Math.min(pl.pageCount - 1, this.pickupPage));
      if (
        x >= pl.prevPageRect.x - pl.s(4) &&
        x <= pl.prevPageRect.x + pl.prevPageRect.w + pl.s(4) &&
        y >= pl.prevPageRect.y - pl.s(4) &&
        y <= pl.prevPageRect.y + pl.prevPageRect.h + pl.s(4)
      ) {
        if (curPage > 0) {
          this.pickupPage = curPage - 1;
          platform.playSound('tap');
        }
        return;
      }
      if (
        x >= pl.nextPageRect.x - pl.s(4) &&
        x <= pl.nextPageRect.x + pl.nextPageRect.w + pl.s(4) &&
        y >= pl.nextPageRect.y - pl.s(4) &&
        y <= pl.nextPageRect.y + pl.nextPageRect.h + pl.s(4)
      ) {
        if (curPage < pl.pageCount - 1) {
          this.pickupPage = curPage + 1;
          platform.playSound('tap');
        }
        return;
      }
    }
    // "扫码装车" CTA
    if (
      x >= pl.confirmCtaRect.x - pl.s(4) &&
      x <= pl.confirmCtaRect.x + pl.confirmCtaRect.w + pl.s(4) &&
      y >= pl.confirmCtaRect.y - pl.s(4) &&
      y <= pl.confirmCtaRect.y + pl.confirmCtaRect.h + pl.s(4)
    ) {
      if (this.pickup.count < this.pickup.minSelect) {
        if (this.pickup.minSelect >= 2) {
          this.showNotice('至少带 2 件再出发（顺路单也算）');
        } else {
          this.showNotice('还没拿件呢，先挑几件包裹');
        }
        platform.playSound('timeout');
        return;
      }
      this.startPacking();
      return;
    }
    // Shelf cards on active page only
    const curPage = Math.max(0, Math.min(pl.pageCount - 1, this.pickupPage));
    const pageStart = curPage * pl.pageSize;
    const pageEnd = Math.min(this.pickup.candidates.length, pageStart + pl.pageSize);
    for (let i = pageStart; i < pageEnd; i++) {
      const r = this.getPickupCardRect(i);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        const result = this.pickup.toggle(i);
        if (result === 'selected') {
          this.trackTutorial('pickup_select');
          platform.playSound('pack');
          if (this.pickup.unlimitedSelect) {
            const capEval = this.pickup.evaluateCapacity(this.getVehicleCapacityProfile());
            if (capEval.status === 'overload') {
              this.showNotice('容积偏满：装车台装不下的件会留驿站');
            }
          }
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
    crushedFragileIds?: string[]
  ): ParcelFaceMood {
    if (parcel.type === 'long' && parcel.rotated && parcel.w > parcel.h) {
      return 'dizzy';
    }
    if (parcel.type === 'fragile' && crushedFragileIds?.includes(parcel.id)) {
      return 'cry';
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
    // Tap a placed parcel to take it off the tower and return it to the tray
    // (inverse-rotate pointer by current chassis tilt so hitboxes stay locked to visual parcels).
    const { centerX, baseY } = this.getTowerLayout();
    const vm = this.getViewportMetrics();
    const sinkPx = this.packingChassisSink * vm.s(5.5);
    const dx = x - centerX;
    const dy = y - (baseY + sinkPx);
    const cosT = Math.cos(-this.packingChassisTilt);
    const sinT = Math.sin(-this.packingChassisTilt);
    const localX = centerX + dx * cosT - dy * sinT;
    const localY = baseY + dx * sinT + dy * cosT;
    for (let i = this.packing.placed.length - 1; i >= 0; i--) {
      const item = this.packing.placed[i];
      const r = this.getTowerParcelRect(item);
      if (localX >= r.x && localX <= r.x + r.w && localY >= r.y && localY <= r.y + r.h) {
        const remX = item.x ?? 0;
        const remMass = getParcelMassProfile(item.parcel).mass;
        this.packing.removeTower(i);
        this.packingPointerHandled = true;
        this.impulsePackingChassis(-remX * 0.75, -remMass * 0.65);
        this.triggerBayMicroShake('place', 2.8);
        platform.playSound('remove');
        return;
      }
    }

    // Tap a tray parcel to select it (drag also works).
    for (let i = 0; i < Math.min(14, this.packing.tray.length); i++) {
      const r = this.getTowerTrayRect(i);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        this.dragTrayIdx = i;
        this.packingTrayTouched = true;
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
    const pk = this.getPackingLayout();
    // Top-left back button
    if (
      isClick &&
      x >= pk.backRect.x - pk.s(2) &&
      x <= pk.backRect.x + pk.backRect.w + pk.s(4) &&
      y >= pk.backRect.y - pk.s(2) &&
      y <= pk.backRect.y + pk.backRect.h + pk.s(4)
    ) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }

    // Clickable "解除绑带" pill inside the loading bay status strip
    if (isClick && this.strapBound && this.packingUnbindStrapRect) {
      const ur = this.packingUnbindStrapRect;
      const pad = pk.s(5);
      if (
        x >= ur.x - pad &&
        x <= ur.x + ur.w + pad &&
        y >= ur.y - pad &&
        y <= ur.y + ur.h + pad
      ) {
        this.unbindStrap();
        return;
      }
    }

    // Top-right strap button ("绑带"): interactive when straps available, currently bound, or tower is shaking (IAA trigger)
    if (isClick && this.getActiveLevelConfig().mechanics.strap) {
      const clickRig = this.packing.getRigPhysicsBalance(this.getVehicleChassisMass(), undefined, this.strapBound);
      const clickAnalysis = this.packing.getTowerStrategyAnalysis();
      const canClickTopStrap =
        this.strapBound ||
        this.strapsRemaining > 0 ||
        this.isPackingShakyForStrap(clickRig, clickAnalysis);
      if (
        canClickTopStrap &&
        x >= pk.strapRect.x - pk.s(2) &&
        x <= pk.strapRect.x + pk.strapRect.w + pk.s(2) &&
        y >= pk.strapRect.y - pk.s(2) &&
        y <= pk.strapRect.y + pk.strapRect.h + pk.s(2)
      ) {
        this.toggleStrap();
        return;
      }
    }

    // Bottom Rotate button ("↻ 旋转")
    if (
      isClick &&
      x >= pk.rotateRect.x - pk.s(2) &&
      x <= pk.rotateRect.x + pk.rotateRect.w + pk.s(2) &&
      y >= pk.rotateRect.y - pk.s(4) &&
      y <= pk.rotateRect.y + pk.rotateRect.h + pk.s(4)
    ) {
      if (this.rotateTowerSelectionPublic()) {
        platform.playSound('rotate');
      } else {
        this.triggerBayMicroShake('error', 4.0);
        this.showNotice('旋转后超出高度或货架宽度');
      }
      return;
    }

    // Bottom Depart CTA ("出发派送！")
    if (
      isClick &&
      x >= pk.departRect.x - pk.s(2) &&
      x <= pk.departRect.x + pk.departRect.w + pk.s(2) &&
      y >= pk.departRect.y - pk.s(4) &&
      y <= pk.departRect.y + pk.departRect.h + pk.s(4)
    ) {
      this.startDriving();
      return;
    }

    // Mount slots (front hook / side rails / bed)
    for (const slot of pk.mountRects) {
      const r = slot.rect;
      if (!(x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)) continue;
      const mountLateralArm = (slotId: string, kind: MountSlotId): number => {
        if (kind === 'side_left') return -1.35;
        if (kind === 'side_right') return 1.35;
        if (kind === 'bed') {
          const parsed = slotId.startsWith('bed_') ? parseInt(slotId.slice(4), 10) : 1;
          const idx = Number.isNaN(parsed) ? 0 : Math.max(0, parsed - 1);
          const isLeft = idx % 2 === 0;
          const row = Math.floor(idx / 2);
          return (isLeft ? -1 : 1) * (0.95 + row * 0.35);
        }
        return 0;
      };
      const existing = this.packing.getMount(slot.id);
      if (existing) {
        const remMass = getParcelMassProfile(existing.parcel).mass;
        this.packing.unmount(slot.id);
        this.impulsePackingChassis(-mountLateralArm(slot.id, slot.kind), -remMass * 0.65);
        this.triggerBayMicroShake('place', 2.8);
        platform.playSound('tap');
        return;
      }
      const trayIdx = this.packing.selectedTrayIndex;
      if (trayIdx === null) {
        this.showGuide('先点下方包裹，再点挂载位', { icon: '🪝', tone: 'tip', target: r });
        return;
      }
      const parcel = this.packing.tray[trayIdx];
      const reason = parcel ? mountRejectionReason(parcel.type, slot.kind) : '这个件不能挂这里';
      if (!parcel || reason) {
        this.showGuide(reason ?? '这个件不能挂这里', { icon: '🚫', tone: 'blocked', target: r });
        return;
      }
      const prevStrat = this.packing.getTowerStrategyAnalysis();
      const prevRig = this.packing.getRigPhysicsBalance(this.getVehicleChassisMass(), undefined, this.strapBound);
      if (this.packing.mountParcel(trayIdx, slot.id, slot.kind)) {
        const placedMass = getParcelMassProfile(parcel).mass;
        this.impulsePackingChassis(mountLateralArm(slot.id, slot.kind), placedMass);
        this.triggerBayMicroShake('place', 3.4);
        platform.playSound('tape');
        const nextStrat = this.packing.getTowerStrategyAnalysis();
        const nextRig = this.packing.getRigPhysicsBalance(this.getVehicleChassisMass(), undefined, this.strapBound);
        const popX = r.x + r.w * 0.5;
        const popY = r.y - pk.s(14);
        if (nextRig.handlingTier === 'uncontrollable') {
          platform.vibrateShort();
          this.spawnPackingPopup(
            `⚠ 底盘倾斜${Math.abs(nextRig.chassisTiltDeg).toFixed(1)}°！操控极难请对侧配重`,
            popX,
            popY,
            '#DC2626',
            2.0
          );
        } else if (
          nextRig.handlingTier === 'unstable' &&
          prevRig.handlingTier !== 'unstable' &&
          prevRig.handlingTier !== 'uncontrollable'
        ) {
          platform.vibrateShort();
          this.spawnPackingPopup(
            `⚠ 配重不均·底盘${nextRig.chassisTiltDeg < 0 ? '左' : '右'}倾，转向难度上升`,
            popX,
            popY,
            '#EA580C',
            1.85
          );
        } else if (
          Math.abs(prevRig.chassisTiltRad) >= 0.04 &&
          Math.abs(nextRig.chassisTiltRad) < Math.abs(prevRig.chassisTiltRad) - 0.022
        ) {
          this.spawnPackingPopup('✓ 配重回正！底盘稳多了', popX, popY, '#15803D', 1.65);
        } else if (nextStrat.fanColdChain && !prevStrat.fanColdChain) {
          this.spawnPackingPopup('❄️ 风冷保鲜激活！生鲜保鲜×2', popX, popY, '#0284C7', 1.75);
        } else if (nextStrat.heavyBulldozer && !prevStrat.heavyBulldozer) {
          this.spawnPackingPopup('🚜 车斗压舱！重装压路激活', popX, popY, '#D97706', 1.75);
        } else if (
          (slot.kind === 'side_left' || slot.kind === 'side_right') &&
          this.getActiveLevelConfig().terrain?.kinds.includes('narrow_alley')
        ) {
          platform.vibrateShort();
          this.spawnPackingPopup('本关有窄巷！侧挂会刮墙', popX, popY, '#DC2626', 1.9);
        } else if (
          slot.kind === 'bed' &&
          this.getActiveLevelConfig().terrain
        ) {
          this.spawnPackingPopup('✓ 放进车斗！过限高/窄巷超稳', popX, popY, '#15803D', 1.65);
        } else if (
          (slot.kind === 'side_left' || slot.kind === 'side_right') &&
          Math.abs(nextStrat.comNorm) < Math.abs(prevStrat.comNorm) - 0.08
        ) {
          this.spawnPackingPopup('✓ 侧挂配平！货塔更稳了', popX, popY, '#15803D', 1.55);
        } else if (slot.kind === 'front_hook') {
          this.spawnPackingPopup('✓ 挂上车头！免掏底优先送', popX, popY, '#0284C7', 1.5);
        }
      }
      return;
    }

    // Drop a dragged tray parcel onto the tower stage.
    if (
      this.isDraggingParcel &&
      this.dragTrayIdx !== null &&
      y >= pk.summaryY + pk.summaryH &&
      y <= pk.trayPanelY
    ) {
      const idx = this.dragTrayIdx;
      if (this.placeSelectedTowerParcel(idx, x)) {
        this.packing.selectedTrayIndex =
          this.packing.tray.length > 0 ? Math.min(idx, this.packing.tray.length - 1) : null;
      }
      return;
    }

    // Tap the stage with a selected tray parcel.
    if (
      isClick &&
      y >= pk.summaryY + pk.summaryH &&
      y <= pk.trayPanelY &&
      this.packing.selectedTrayIndex !== null
    ) {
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
    const dl = this.getDrivingControlsLayout();
    const hitStrapCircle =
      this.departCountdown <= 0 &&
      !this.pendingPickup.active &&
      this.getActiveLevelConfig().mechanics.strap &&
      !this.strapBound &&
      Math.hypot(x - dl.strapCx, y - dl.strapCy) <= dl.strapR + dl.s(6);

    // Catch the slipping parcel with a tap anywhere, unless the user specifically tapped the strap button.
    if (this.towerDrop && !hitStrapCircle) {
      const catchable = this.towerDrop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      if (catchable) {
        this.catchFallingParcel();
        this.swipeHandled = true;
        return;
      }
    }

    if (this.reviveOfferActive) {
      this.swipeHandled = true;
      return;
    }
    if (this.departCountdown > 0 || this.pendingPickup.active) return;

    // P2: optional rewarded-video repair prompt after a crash.
    if (
      this.repairOfferTimer > 0 &&
      !this.repairAdUsed &&
      !this.reviveOfferActive &&
      x >= dl.repairRect.x &&
      x <= dl.repairRect.x + dl.repairRect.w &&
      y >= dl.repairRect.y &&
      y <= dl.repairRect.y + dl.repairRect.h
    ) {
      this.showRepairAd(false);
      this.swipeHandled = true;
      return;
    }

    // L4+: fixed brake (hold), horn and boost buttons. No context button decides for the player.
    const levelCfg = this.getActiveLevelConfig();
    if (!levelCfg.isTutorial) {
      const hit = (r: { x: number; y: number; w: number; h: number }, pad: number) =>
        x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
      if (hit(dl.brakeRect, dl.s(6))) {
        this.holdBrakePointer = true;
        this.contextBrakeTimer = Math.max(this.contextBrakeTimer, 0.6);
        if (this.counterLeanChallenge.active) this.resolveCounterLeanSuccess();
        platform.playSound('brake');
        this.swipeHandled = true;
      } else if (hit(dl.hornRect, dl.s(4))) {
        this.triggerHorn();
        this.swipeHandled = true;
      } else if (hit(dl.boostRect, dl.s(4))) {
        this.triggerBoost();
        this.swipeHandled = true;
      }
    }
  }

  private handleDrivingTap(x: number, y: number): void {
    if (this.adShowing) return;
    if (this.checkTutorialSkip(x, y)) return;
    const dl = this.getDrivingControlsLayout();
    // Pause button (top-right, above the earnings ticket)
    if (
      x >= dl.pauseRect.x - dl.s(4) &&
      x <= dl.pauseRect.x + dl.pauseRect.w + dl.s(4) &&
      y >= Math.max(0, dl.pauseRect.y - dl.s(4)) &&
      y <= dl.pauseRect.y + dl.pauseRect.h + dl.s(4)
    ) {
      this.state = 'PAUSED';
      platform.playSound('tap');
      return;
    }

    // Emergency accident rescue revive modal
    if (this.reviveOfferActive) {
      if (
        x >= dl.reviveAcceptRect.x &&
        x <= dl.reviveAcceptRect.x + dl.reviveAcceptRect.w &&
        y >= dl.reviveAcceptRect.y &&
        y <= dl.reviveAcceptRect.y + dl.reviveAcceptRect.h
      ) {
        this.showRepairAd(true);
      } else if (
        x >= dl.reviveRejectRect.x &&
        x <= dl.reviveRejectRect.x + dl.reviveRejectRect.w &&
        y >= dl.reviveRejectRect.y &&
        y <= dl.reviveRejectRect.y + dl.reviveRejectRect.h
      ) {
        this.reviveOfferActive = false;
        this.finishDriving();
        platform.playSound('tap');
      }
      return;
    }

    // Mid-run crash repair tap
    if (
      this.repairOfferTimer > 0 &&
      !this.repairAdUsed &&
      x >= dl.repairRect.x &&
      x <= dl.repairRect.x + dl.repairRect.w &&
      y >= dl.repairRect.y &&
      y <= dl.repairRect.y + dl.repairRect.h
    ) {
      this.showRepairAd(false);
      return;
    }

    // During pre-departure 5s countdown, allow optional "立即出发" button and lock road steering
    if (this.departCountdown > 0) {
      if (
        this.departCountdown <= 4.65 &&
        x >= dl.countdownSkipRect.x &&
        x <= dl.countdownSkipRect.x + dl.countdownSkipRect.w &&
        y >= dl.countdownSkipRect.y - dl.s(2) &&
        y <= dl.countdownSkipRect.y + dl.countdownSkipRect.h + dl.s(2)
      ) {
        this.launchFromCountdown();
      }
      return;
    }

    // Circular bottom-left strap button: binds spare strap or opens rewarded ad (pausing run) when empty
    if (
      this.getActiveLevelConfig().mechanics.strap &&
      !this.strapBound &&
      Math.hypot(x - dl.strapCx, y - dl.strapCy) <= dl.strapR + dl.s(6)
    ) {
      this.triggerDrivingStrapAction();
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

    // Bullet-time pickup popup
    if (this.pendingPickup.active) {
      if (
        x >= dl.pendingAcceptRect.x &&
        x <= dl.pendingAcceptRect.x + dl.pendingAcceptRect.w &&
        y >= dl.pendingAcceptRect.y &&
        y <= dl.pendingAcceptRect.y + dl.pendingAcceptRect.h
      ) {
        this.acceptPickup();
      } else if (
        x >= dl.pendingRejectRect.x &&
        x <= dl.pendingRejectRect.x + dl.pendingRejectRect.w &&
        y >= dl.pendingRejectRect.y &&
        y <= dl.pendingRejectRect.y + dl.pendingRejectRect.h
      ) {
        this.pendingPickup.active = false;
        platform.playSound('tap');
      }
      return;
    }

    // Tap left/right lanes to steer cleanly with one thumb
    if (y < dl.brakeRect.y - dl.s(30)) {
      if (x < dl.cx - dl.s(57.5)) {
        if (this.switchPlayerLane(-1)) platform.playSound('tap');
      } else if (x > dl.cx + dl.s(57.5)) {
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
    const ws = viewportAdapter.worldScale;
    this.driving.spawnText(`顺路加单 +¥${reward}!`, this.driving.renderLaneX, this.driving.getPlayerScreenY() - 62 * ws, '#FACC15', 1.15);
  }

  private handleMenuTap(x: number, y: number): void {
    if (this.checkTutorialSkip(x, y)) return;
    if (this.state === 'LOBBY') {
      const ll = this.getLobbyLayout();
      if (this.showMedalPanel) {
        this.showMedalPanel = false;
        platform.playSound('tap');
        return;
      }
      if (this.showProfile) {
        this.showProfile = false;
        platform.playSound('tap');
        return;
      }
      const gNb = this.getActiveGreetingNeighbor();
      if (gNb) {
        const gr = this.getLobbyGreetingRect(ll);
        if (x >= gr.x && x <= gr.x + gr.w && y >= gr.y && y <= gr.y + gr.h) {
          const idx = this.neighbors.findIndex((n) => n.id === gNb.id);
          this.codexSelectedIdx = idx;
          this.codexPage = Math.max(0, Math.floor(idx / 4));
          platform.saveData('greetingSeen', true);
          this.state = 'CODEX';
          if (this.isNeighborDailyQuestReady(gNb)) {
            this.showCodexFeedback = true;
          }
          platform.playSound('tap');
          return;
        }
      }
      // Rider profile: tap the rank pill in the top-left corner
      if (
        x >= ll.rankPillRect.x - ll.s(4) &&
        x <= ll.rankPillRect.x + ll.rankPillRect.w + ll.s(4) &&
        y >= ll.rankPillRect.y - ll.s(4) &&
        y <= ll.rankPillRect.y + ll.rankPillRect.h + ll.s(4)
      ) {
        this.showProfile = true;
        platform.playSound('tap');
        return;
      }
      // Collection medal next to the rank pill: tap to preview tiers.
      if (
        x >= ll.rankPillRect.x + ll.rankPillRect.w + ll.s(4) &&
        x <= ll.rankPillRect.x + ll.rankPillRect.w + ll.s(52) &&
        y >= ll.rankPillRect.y - ll.s(4) &&
        y <= ll.rankPillRect.y + ll.rankPillRect.h + ll.s(4)
      ) {
        this.showMedalPanel = true;
        platform.playSound('tap');
        return;
      }
      // Mute button top-right
      if (
        x >= ll.muteRect.x - ll.s(2) &&
        x <= ll.muteRect.x + ll.muteRect.w + ll.s(2) &&
        y >= ll.muteRect.y - ll.s(2) &&
        y <= ll.muteRect.y + ll.muteRect.h + ll.s(2)
      ) {
        platform.setMuted(!platform.getMuted());
        return;
      }
      // Festival Icon Button on the upper-left
      if (
        x >= ll.festivalBtnRect.x - ll.s(4) &&
        x <= ll.festivalBtnRect.x + ll.festivalBtnRect.w + ll.s(4) &&
        y >= ll.festivalBtnRect.y - ll.s(4) &&
        y <= ll.festivalBtnRect.y + ll.festivalBtnRect.h + ll.s(4)
      ) {
        if (this.maxUnlockedLevel < 4) {
          this.showNotice('通过第 4 关解锁「玩法」');
          platform.playSound('tap');
          return;
        }
        this.isFestivalChallenge = false;
        this.activeFestival = null;
        void leaderboard.refreshChallengePercentile(
          'endless',
          platform.loadData<number>('endlessBest', 0)
        );
        this.state = 'FESTIVAL_SELECT';
        platform.playSound('tap');
        return;
      }
      // Centered Level & District Selector Pill above CTA -> Quick arrows or opens Level Map
      if (
        y >= ll.levelPillRect.y - ll.s(4) &&
        y <= ll.levelPillRect.y + ll.levelPillRect.h + ll.s(6) &&
        x >= ll.levelPillRect.x &&
        x <= ll.levelPillRect.x + ll.levelPillRect.w
      ) {
        if (x <= ll.levelPillRect.x + ll.s(38) && this.currentLevel > 1) {
          this.currentLevel--;
          this.syncPhaseWithLevel();
          this.saveProgress();
          platform.playSound('tap');
          return;
        }
        if (x >= ll.levelPillRect.x + ll.levelPillRect.w - ll.s(38) && this.currentLevel < this.maxUnlockedLevel) {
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
      if (
        x >= ll.challengeBtnRect.x - ll.s(4) &&
        x <= ll.challengeBtnRect.x + ll.challengeBtnRect.w + ll.s(4) &&
        y >= ll.challengeBtnRect.y - ll.s(4) &&
        y <= ll.challengeBtnRect.y + ll.challengeBtnRect.h + ll.s(4)
      ) {
        this.state = 'CHALLENGE';
        platform.playSound('tap');
        return;
      }
      // Centered Main CTA: "准备接单"
      if (
        x >= ll.ctaRect.x - ll.s(4) &&
        x <= ll.ctaRect.x + ll.ctaRect.w + ll.s(4) &&
        y >= ll.ctaRect.y - ll.s(2) &&
        y <= ll.ctaRect.y + ll.ctaRect.h + ll.s(6)
      ) {
        this.startPicking();
        return;
      }
      // Symmetrical 3-column bottom dock: 车库升级 / 街坊图鉴 / 练习榜
      if (y >= ll.dockY - ll.s(4) && y <= ll.dockY + ll.garageRect.h + ll.s(8)) {
        if (x >= ll.garageRect.x - ll.s(2) && x <= ll.garageRect.x + ll.garageRect.w + ll.s(2)) {
          this.state = 'GARAGE';
          track('screen_open', { screen: 'garage' });
          platform.playSound('tap');
          return;
        }
        if (x >= ll.codexRect.x - ll.s(2) && x <= ll.codexRect.x + ll.codexRect.w + ll.s(2)) {
          this.state = 'CODEX';
          this.codexSelectedIdx = -1;
          this.ensureWeeklyGift();
          platform.saveData('greetingSeen', true);
          track('screen_open', { screen: 'codex' });
          platform.playSound('tap');
          return;
        }
        if (
          x >= ll.leaderboardRect.x - ll.s(2) &&
          x <= ll.leaderboardRect.x + ll.leaderboardRect.w + ll.s(2)
        ) {
          this.state = 'LEADERBOARD';
          track('screen_open', { screen: 'leaderboard' });
          void leaderboard.refresh(this.leaderboardTab);
          void leaderboard.refreshPercentile(this.leaderboardTab, this.getLeaderboardTabScore(this.leaderboardTab));
          platform.playSound('tap');
          return;
        }
      }
    } else if (this.state === 'GARAGE') {
      const gl = this.getGarageLayout();
      if (
        x >= gl.backRect.x - gl.s(2) &&
        x <= gl.backRect.x + gl.backRect.w + gl.s(4) &&
        y >= gl.backRect.y - gl.s(2) &&
        y <= gl.backRect.y + gl.backRect.h + gl.s(4)
      ) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Tabs (5 responsive tickets)
      if (y >= gl.tabY - gl.s(2) && y <= gl.tabY + gl.tabH + gl.s(2)) {
        const tabKeys: GarageTab[] = ['box', 'vehicle', 'accessory', 'skin', 'tower'];
        for (let idx = 0; idx < tabKeys.length; idx++) {
          const tx = gl.tabStartX + idx * (gl.tabW + gl.tabGap);
          if (x >= tx && x <= tx + gl.tabW) {
            this.garageTab = tabKeys[idx];
            this.garagePage = 0;
            platform.playSound('tap');
            return;
          }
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
      if (pageCount > 1 && y >= gl.pagerY - gl.s(6) && y <= gl.pagerY + gl.pagerH + gl.s(4)) {
        if (
          x >= gl.pagerPrevRect.x &&
          x <= gl.pagerPrevRect.x + gl.pagerPrevRect.w &&
          this.garagePage > 0
        ) {
          this.garagePage--;
          platform.playSound('tap');
          return;
        }
        if (
          x >= gl.pagerNextRect.x &&
          x <= gl.pagerNextRect.x + gl.pagerNextRect.w &&
          this.garagePage < pageCount - 1
        ) {
          this.garagePage++;
          platform.playSound('tap');
          return;
        }
      }
      for (let i = 0; i < 4; i++) {
        const itemIndex = this.garagePage * 4 + i;
        if (itemIndex >= list.length) break;
        const iy = gl.listTop + i * gl.cardStride;
        if (x >= gl.cardX && x <= gl.cardX + gl.cardW && y >= iy && y <= iy + gl.cardH) {
          this.handleGarageItemClick(this.garageTab, list[itemIndex].id, list[itemIndex].price);
          return;
        }
      }
    } else if (this.state === 'CODEX') {
      const cl = this.getCodexLayout();
      if (this.showCodexFeedback) {
        const nb =
          this.codexSelectedIdx >= 0 ? this.neighbors[this.codexSelectedIdx] : undefined;
        const cta = this.codexQuestCtaRect;
        if (
          nb &&
          cta &&
          this.isNeighborDailyQuestReady(nb) &&
          x >= cta.x &&
          x <= cta.x + cta.w &&
          y >= cta.y &&
          y <= cta.y + cta.h
        ) {
          platform.saveData('focusQuestNeighbor', nb.id);
          this.showCodexFeedback = false;
          this.codexQuestCtaRect = null;
          platform.playSound('upgrade');
          this.showNotice(`已接取「${nb.name}」特别需求，货架已备货！`);
          this.startPicking();
          return;
        }
        this.showCodexFeedback = false;
        this.codexQuestCtaRect = null;
        platform.playSound('tap');
        return;
      }
      if (this.showCodexStory) {
        this.showCodexStory = false;
        platform.playSound('tap');
        return;
      }
      if (
        x >= cl.backRect.x - cl.s(2) &&
        x <= cl.backRect.x + cl.backRect.w + cl.s(4) &&
        y >= cl.backRect.y - cl.s(2) &&
        y <= cl.backRect.y + cl.backRect.h + cl.s(4)
      ) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Four category tabs
      if (y >= cl.tabY - cl.s(2) && y <= cl.tabY + cl.tabH + cl.s(2)) {
        for (let i = 0; i < 4; i++) {
          const tx = cl.tabStartX + i * (cl.tabW + cl.tabGap);
          if (x >= tx && x <= tx + cl.tabW) {
            this.codexPage = i;
            this.codexSelectedIdx = -1;
            platform.playSound('tap');
            return;
          }
        }
      }
      // Gift claim replaces the pose pills while a gift is available.
      if (
        this.codexSelectedIdx >= 0 &&
        this.neighbors[this.codexSelectedIdx] &&
        this.isNeighborUnlocked(this.neighbors[this.codexSelectedIdx]) &&
        this.neighborGiftClaimable(this.neighbors[this.codexSelectedIdx]) &&
        y >= cl.bioY + cl.bioH * 0.65 &&
        y <= cl.bioY + cl.bioH
      ) {
        this.claimNeighborGifts(this.neighbors[this.codexSelectedIdx]);
        return;
      }
      // Story + Satisfaction/Quest + action pills inside selected neighbor bio strip
      if (
        this.codexSelectedIdx >= 0 &&
        this.neighbors[this.codexSelectedIdx] &&
        this.isNeighborUnlocked(this.neighbors[this.codexSelectedIdx]) &&
        y >= cl.bioY + cl.bioH * 0.65 &&
        y <= cl.bioY + cl.bioH
      ) {
        const pillGap = cl.s(8);
        const pillPad = cl.s(14);
        const pillW = (cl.bioRect.w - pillPad * 2 - pillGap * 3) / 4;
        const keys: string[] = ['story', 'feedback', 'wave', 'signature'];
        for (let i = 0; i < keys.length; i++) {
          const px = cl.bioRect.x + pillPad + i * (pillW + pillGap);
          if (x >= px && x <= px + pillW) {
            if (keys[i] === 'story') {
              this.showCodexStory = true;
            } else if (keys[i] === 'feedback') {
              this.showCodexFeedback = true;
            } else {
              this.codexActionMode = keys[i] as NpcActionMode;
            }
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
        const cx = cl.cardStartX + col * (cl.cardW + cl.cardGap);
        const cy = cl.gridTop + row * cl.rowStride;
        if (x >= cx && x <= cx + cl.cardW && y >= cy && y <= cy + cl.cardH) {
          this.codexSelectedIdx = this.codexSelectedIdx === globalIdx ? -1 : globalIdx;
          platform.playSound('tap');
          return;
        }
      }
    } else if (this.state === 'LEADERBOARD') {
      const lb = this.getLeaderboardLayout();
      if (
        x >= lb.backRect.x - lb.s(2) &&
        x <= lb.backRect.x + lb.backRect.w + lb.s(4) &&
        y >= lb.backRect.y - lb.s(2) &&
        y <= lb.backRect.y + lb.backRect.h + lb.s(4)
      ) {
        this.state = 'LOBBY';
        platform.playSound('tap');
        return;
      }
      // Leaderboard Tabs
      if (y >= lb.tabY - lb.s(2) && y <= lb.tabY + lb.tabH + lb.s(2)) {
        const tabKeys: ('earnings' | 'tower')[] = ['earnings', 'tower'];
        for (let idx = 0; idx < tabKeys.length; idx++) {
          const tx = lb.tabStartX + idx * (lb.tabW + lb.tabGap);
          if (x >= tx && x <= tx + lb.tabW) {
            this.leaderboardTab = tabKeys[idx];
            void leaderboard.refresh(this.leaderboardTab);
            void leaderboard.refreshPercentile(this.leaderboardTab, this.getLeaderboardTabScore(this.leaderboardTab));
            platform.playSound('tap');
            return;
          }
        }
      }
      // Bottom Dispatch CTA button
      if (
        x >= lb.ctaRect.x &&
        x <= lb.ctaRect.x + lb.ctaRect.w &&
        y >= lb.ctaRect.y - lb.s(2) &&
        y <= lb.ctaRect.y + lb.ctaRect.h + lb.s(4)
      ) {
        platform.playSound('upgrade');
        this.startPicking();
        return;
      }
    } else if (this.state === 'PAUSED') {
      const pm = this.getPausedModalLayout();
      // Primary CTA: 继续派送
      if (
        x >= pm.resumeRect.x &&
        x <= pm.resumeRect.x + pm.resumeRect.w &&
        y >= pm.resumeRect.y &&
        y <= pm.resumeRect.y + pm.resumeRect.h
      ) {
        this.state = 'DRIVING';
        platform.playSound('tap');
        return;
      }
      // Master sound + reduced motion toggles
      if (
        x >= pm.muteRect.x &&
        x <= pm.muteRect.x + pm.muteRect.w &&
        y >= pm.muteRect.y &&
        y <= pm.muteRect.y + pm.muteRect.h
      ) {
        platform.setMuted(!platform.getMuted());
        platform.playSound('tap');
        return;
      }
      if (
        x >= pm.motionRect.x &&
        x <= pm.motionRect.x + pm.motionRect.w &&
        y >= pm.motionRect.y &&
        y <= pm.motionRect.y + pm.motionRect.h
      ) {
        platform.setReducedMotion(!platform.getReducedMotion());
        platform.playSound('tap');
        return;
      }
      // Secondary pill: 重新装车
      if (
        x >= pm.repackRect.x &&
        x <= pm.repackRect.x + pm.repackRect.w &&
        y >= pm.repackRect.y &&
        y <= pm.repackRect.y + pm.repackRect.h
      ) {
        this.startPicking();
        return;
      }
      // Bottom button: 返回老街大厅
      if (
        x >= pm.lobbyRect.x &&
        x <= pm.lobbyRect.x + pm.lobbyRect.w &&
        y >= pm.lobbyRect.y &&
        y <= pm.lobbyRect.y + pm.lobbyRect.h
      ) {
        track('level_abandon', {
          level: this.getActiveLevelConfig().level,
          delivered: this.runDeliveries,
          timeLeft: Math.round(this.drivingTime),
        });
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
      const sm = this.getSummaryLayout();

      // Check receipt poster button tap: 📜 晒老街快递小票 (长条幽默账单)
      if (
        x >= sm.posterBtnRect.x &&
        x <= sm.posterBtnRect.x + sm.posterBtnRect.w &&
        y >= sm.posterBtnRect.y - sm.s(2) &&
        y <= sm.posterBtnRect.y + sm.posterBtnRect.h + sm.s(2)
      ) {
        this.endlessSharePrompt = false;
        this.showReceiptPoster = true;
        platform.playSound('tap');
        return;
      }

      // Rewarded video: double total run earnings
      if (
        sm.adEnabled &&
        !this.adPending &&
        x >= sm.adBtnRect.x &&
        x <= sm.adBtnRect.x + sm.adBtnRect.w &&
        y >= sm.adBtnRect.y - sm.s(2) &&
        y <= sm.adBtnRect.y + sm.adBtnRect.h + sm.s(2)
      ) {
        this.adPending = true;
        track('ad_request', { placement: 'double_earnings', level: this.currentLevel });
        platform.showRewardedAd(REWARDED_AD_UNIT_ID, (ok) => {
          this.adPending = false;
          track('ad_result', { placement: 'double_earnings', ok });
          if (!ok) {
            this.showNotice('广告未完成，无法翻倍收益');
            return;
          }
          const baseRunTotal = Math.max(0, this.getRunTotal() - this.runAdDoubleBonus);
          const doubleBonus = Math.max(60, baseRunTotal);
          this.runAdDoubleBonus += doubleBonus;
          const extraCoins = Math.max(MIN_RUN_COINS, Math.round(doubleBonus * RUN_COIN_RATE));
          const prevRank = getRiderRank(this.totalEarnedCoins).current;
          this.addEarnedCoins(extraCoins);
          const nextRank = getRiderRank(this.totalEarnedCoins).current;
          this.lastCoinReward += extraCoins;
          this.todayEarnings += doubleBonus;
          if (this.getRunTotal() > this.bestReward) {
            this.bestReward = this.getRunTotal();
          }
          this.adBonusClaimed = true;
          this.saveProgress();
          platform.playSound('upgrade');
          platform.vibrateHeavy();
          this.summaryAnimTime = 0.05;
          this.showNotice(
            nextRank.level > prevRank.level
              ? `🎉 收益翻倍 +¥${doubleBonus}！晋升「${nextRank.title}」`
              : `🎉 本局收益已成功翻倍！额外获得 +¥${doubleBonus}`
          );
        });
        return;
      }

      // Next Level / Replay Level / Festival restart
      if (
        x >= sm.nextBtnRect.x &&
        x <= sm.nextBtnRect.x + sm.nextBtnRect.w &&
        y >= sm.nextBtnRect.y &&
        y <= sm.nextBtnRect.y + sm.nextBtnRect.h
      ) {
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
          this.startPicking();
          return;
        }
        track('same_shelf_retry', { level: this.getActiveLevelConfig().level });
        this.startPicking(undefined, undefined, this.pickupSeed);
        return;
      }
      // Return to Lobby
      if (
        x >= sm.lobbyBtnRect.x &&
        x <= sm.lobbyBtnRect.x + sm.lobbyBtnRect.w &&
        y >= sm.lobbyBtnRect.y &&
        y <= sm.lobbyBtnRect.y + sm.lobbyBtnRect.h
      ) {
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
        this.showNotice(`金币不足，还差 ${price - this.coins} `);
        return;
      }
    } else if (tab === 'vehicle') {
      const vDef = VEHICLE_UPGRADES.find((v) => v.id === id);
      if (vDef?.requiredFiveHearts) {
        if (this.getFiveHeartCount() < vDef.requiredFiveHearts) {
          this.showNotice(
            `集齐 ${vDef.requiredFiveHearts} 位 5 心街坊解锁（当前 ${this.getFiveHeartCount()} 位）`
          );
          return;
        }
        if (!this.unlockedVehicles.includes(id)) this.unlockedVehicles.push(id);
        this.currentVehicleId = id;
        this.saveProgress();
        this.showNotice(`已换乘：${vDef.name}`);
        platform.playSound('upgrade');
        track('collection_equip', { kind: 'vehicle', id });
        return;
      }
      if (this.unlockedVehicles.includes(id)) {
        this.currentVehicleId = id;
        this.showNotice(`已换乘：${vDef?.name ?? id}`);
        platform.playSound('tap');
      } else if (this.coins >= price) {
        this.coins -= price;
        this.unlockedVehicles.push(id);
        this.currentVehicleId = id;
        bought = true;
        this.showNotice(`已购入并换乘：${vDef?.name ?? id}`);
        platform.playSound('upgrade');
      } else {
        this.showNotice(`金币不足，还差 ${price - this.coins} `);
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
        this.showNotice(`金币不足，还差 ${price - this.coins} `);
        return;
      }
    } else if (tab === 'skin') {
      const skinDef = SCOOTER_SKINS.find((s) => s.id === id);
      if (skinDef?.streakReward && !this.unlockedSkins.includes(id)) {
        this.showNotice('连续签到 7 天解锁限定涂装');
        return;
      }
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
        this.showNotice(`金币不足，还差 ${price - this.coins} `);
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
        this.showNotice(`金币不足，还差 ${price - this.coins} `);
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
    const vm = this.getViewportMetrics();
    if (this.animTime < this.tapFeedbackUntil) {
      const t = Math.max(0, Math.min(1, (this.tapFeedbackUntil - this.animTime) / 0.35));
      ctx.save();
      ctx.strokeStyle = `rgba(250, 204, 21, ${0.25 + t * 0.65})`;
      ctx.lineWidth = vm.lw(2);
      ctx.beginPath();
      ctx.arc(this.tapFeedbackX, this.tapFeedbackY, vm.s(9) + (1 - t) * vm.s(14), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Floating notice toast
    if (this.lobbyNotice.timer > 0) {
      const toastY = Math.round(vm.h * 0.45);
      const toastW = Math.min(vm.stageWidth - vm.s(32), vm.s(248));
      const toastH = vm.s(38);
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.lobbyNotice.timer * 2);
      ctx.fillStyle = 'rgba(74, 44, 24, 0.9)';
      ctx.beginPath();
      ctx.roundRect(vm.cx - toastW * 0.5, toastY, toastW, toastH, toastH * 0.5);
      ctx.fill();
      ctx.fillStyle = '#FFFDF5';
      ctx.font = `bold ${vm.font(13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, this.lobbyNotice.text, vm.cx, toastY + toastH * 0.5, toastW - vm.s(20));
      ctx.restore();
    }

    // Anchored guidance callout (blocked actions / next-step tips)
    if (this.guideBubble) {
      const g = this.guideBubble;
      const fadeIn = Math.min(1, (g.maxTimer - g.timer) * 6 + 0.25);
      const fadeOut = Math.min(1, g.timer * 2.5);
      if (g.target) this.renderTutorialTarget(ctx, g.target);
      this.renderCoachCallout(ctx, {
        text: g.text,
        icon: g.icon,
        tone: g.tone,
        target: g.target,
        alpha: fadeIn * fadeOut,
      });
    }
    if (this.strapAdModal.active) {
      this.renderStrapAdModal(ctx);
    }
    if (this.splashTimer > 0) this.renderSplash(ctx);
  }

  private handleStrapAdModalTap(x: number, y: number): void {
    const m = this.strapAdModal;
    if (!m.active) return;
    const inRect = (r: { x: number; y: number; w: number; h: number }) =>
      x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    if (inRect(m.cancelRect)) {
      this.completeStrapAdModal(false);
      return;
    }
    if (m.timer <= 0 && inRect(m.claimRect)) {
      this.completeStrapAdModal(true);
    }
  }

  private completeStrapAdModal(ok: boolean): void {
    const source = this.strapAdModal.source;
    this.strapAdModal.active = false;
    this.adShowing = false;
    track('ad_result', { placement: `strap_${source}`, ok });
    if (!ok) {
      platform.playSound('tap');
      this.showNotice('未看完广告，未获得绑带');
      return;
    }
    this.grantStrapAdReward(source);
  }

  private renderStrapAdModal(ctx: CanvasRenderingContext2D): void {
    const vm = this.getViewportMetrics();
    const m = this.strapAdModal;
    const panelW = Math.min(vm.stageWidth - vm.s(28), vm.s(306));
    const panelH = vm.s(256);
    const panelX = vm.cx - panelW * 0.5;
    const panelY = Math.round((vm.h - panelH) * 0.48);

    ctx.save();
    ctx.fillStyle = 'rgba(26, 16, 10, 0.72)';
    ctx.fillRect(0, 0, vm.w, vm.h);

    ResourceManager.drawCreamPanel(ctx, panelX, panelY, panelW, panelH, vm.s(18));
    ctx.strokeStyle = INK;
    ctx.lineWidth = vm.lw(2.5);
    ctx.beginPath();
    ctx.roundRect(panelX, panelY, panelW, panelH, vm.s(18));
    ctx.stroke();

    // Header badge
    ctx.fillStyle = '#B45309';
    ctx.font = `bold ${vm.font(15.5, 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(
      ctx,
      m.source === 'driving' ? '已暂停派送 · 看视频领防摔绑带' : '货塔稳固站 · 看视频领防摔绑带',
      vm.cx,
      panelY + vm.s(28),
      panelW - vm.s(24)
    );

    // Ad stage card
    const stageX = panelX + vm.s(18);
    const stageY = panelY + vm.s(50);
    const stageW = panelW - vm.s(36);
    const stageH = vm.s(106);
    spriteManager.drawCelPanel(ctx, stageX, stageY, stageW, stageH, vm.s(12), '#FFF7E0', '#E5B869', vm.lw(2));

    const ready = m.timer <= 0;
    const secs = Math.max(0, Math.ceil(m.timer));
    ctx.fillStyle = ready ? '#15803D' : '#92400E';
    ctx.font = `bold ${vm.font(13.5, 11.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      ready ? '✓ 奖励已就绪 · 防摔绑带 ×2' : '免费领 2 条防摔绑带（稳塔防侧翻）',
      vm.cx,
      stageY + vm.s(34),
      stageW - vm.s(16)
    );

    ctx.fillStyle = '#6B4226';
    ctx.font = `${vm.font(11.2, 9.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      ready
        ? m.source === 'driving'
          ? '点击领取后将立即急绑稳塔并继续派送'
          : '点击领取后立即绑紧稳塔，并留1条路上备用'
        : `大幅降晃稳重心 + 挡1次重撞保货 · 剩余 ${secs}s`,
      vm.cx,
      stageY + vm.s(62),
      stageW - vm.s(16)
    );

    // Progress bar inside ad stage
    const barX = stageX + vm.s(16);
    const barY = stageY + vm.s(84);
    const barW = stageW - vm.s(32);
    const barH = vm.s(8);
    const pct = m.duration > 0 ? Math.max(0, Math.min(1, 1 - m.timer / m.duration)) : 1;
    ctx.fillStyle = 'rgba(74, 44, 24, 0.14)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, barH * 0.5);
    ctx.fill();
    ctx.fillStyle = ready ? '#16A34A' : '#F59E0B';
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(barH, barW * pct), barH, barH * 0.5);
    ctx.fill();

    // Action buttons
    const btnY = panelY + panelH - vm.s(76);
    const btnH = vm.s(44);
    const gap = vm.s(10);
    const cancelW = vm.s(96);
    const claimW = panelW - vm.s(36) - cancelW - gap;
    m.cancelRect = { x: panelX + vm.s(18), y: btnY, w: cancelW, h: btnH };
    m.claimRect = { x: panelX + vm.s(18) + cancelW + gap, y: btnY, w: claimW, h: btnH };

    ResourceManager.drawCandyButton(ctx, m.cancelRect.x, m.cancelRect.y, m.cancelRect.w, m.cancelRect.h, '放弃观看', 'cream', vm.font(12, 10), false);
    ResourceManager.drawCandyButton(
      ctx,
      m.claimRect.x,
      m.claimRect.y,
      m.claimRect.w,
      m.claimRect.h,
      ready ? '领取 ×2 继续' : `请稍候 ${secs}s`,
      ready ? 'green' : 'gray',
      vm.font(13, 10.5),
      false
    );

    ctx.fillStyle = '#8C6239';
    ctx.font = `${vm.font(10, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '每日免费赠送 2 条绑带 · 用完后随时看广告补充', vm.cx, panelY + panelH - vm.s(16), panelW - vm.s(24));
    ctx.restore();
  }

  /** Shipping-label title lockup used by the lobby and the launch splash. */
  private drawTitleTicket(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    w: number,
    h: number,
    withTagline: boolean
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.012);
    ctx.fillStyle = 'rgba(35, 24, 17, 0.28)';
    ctx.beginPath();
    ctx.roundRect(-w / 2 + 2, -h / 2 + 3, w, h, 8);
    ctx.fill();
    ctx.fillStyle = '#FFF9EC';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.8, h * 0.06);
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 8);
    ctx.fill();
    ctx.stroke();

    // Tiny parcel stack mark on the left.
    const markX = -w / 2 + h * 0.36;
    const markY = 0;
    const bw = h * 0.26;
    const bh = h * 0.14;
    const colors = ['#C2410C', '#F472B6', '#38BDF8'];
    colors.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1, h * 0.025);
      ctx.beginPath();
      ctx.roundRect(markX - bw / 2, markY + h * 0.02 + i * (bh + 1), bw, bh, 2);
      ctx.fill();
      ctx.stroke();
    });

    const titleFont = Math.min(h * 0.4, (w - 88) / 7.2);
    ctx.fillStyle = INK;
    ctx.font = `900 ${titleFont}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(
      ctx,
      '这单真装不下了',
      -w / 2 + h * 0.74,
      withTagline ? -h * 0.12 : 0,
      w - h * 1.6
    );

    if (withTagline) {
      ctx.fillStyle = '#7C4A21';
      ctx.font = `bold ${Math.max(8, h * 0.12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        '装得下，才算送得到',
        -w / 2 + h * 0.74,
        h * 0.24,
        w - h * 1.6
      );
    }

    this.hudManager.drawMiniBarcode(ctx, w / 2 - h * 0.62, -h * 0.22, Math.max(10, h * 0.2), INK);
    ctx.restore();
  }

  private renderSplash(ctx: CanvasRenderingContext2D): void {
    const vm = this.getViewportMetrics();
    this.splashSkipHit = null;
    const alpha = Math.min(1, this.splashTimer / 0.35);
    const elapsed = this.splashDuration - this.splashTimer;
    ctx.save();
    ctx.globalAlpha = alpha;

    const bg = ctx.createLinearGradient(0, 0, 0, vm.h);
    bg.addColorStop(0, '#2B1A10');
    bg.addColorStop(1, '#7A3F1E');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, vm.w, vm.h);

    const glow = ctx.createRadialGradient(vm.cx, vm.h * 0.42, 10, vm.cx, vm.h * 0.42, vm.h * 0.55);
    glow.addColorStop(0, 'rgba(255, 207, 102, 0.38)');
    glow.addColorStop(1, 'rgba(255, 207, 102, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, vm.w, vm.h);

    // A small parcel stack above the label.
    const stackCx = vm.cx;
    const stackBase = vm.h * 0.3;
    const boxW = Math.min(vm.s(64), vm.stageWidth * 0.18);
    const boxH = boxW * 0.42;
    ['#C2410C', '#F472B6', '#38BDF8', '#16A34A', '#FBBF24'].forEach((color, i) => {
      const bx = stackCx - boxW / 2 + (i % 2 === 0 ? -3 : 3);
      const bob =
        Math.sin(this.animTime * 2.1) * vm.s(3) +
        Math.sin(this.animTime * 2.7 + i * 0.45) * vm.s(1.4);
      const by = stackBase - i * (boxH - 2) - boxH + bob;
      ctx.save();
      ctx.translate(bx + boxW / 2, by + boxH / 2);
      ctx.rotate((i % 2 === 0 ? -1 : 1) * 0.03);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#2B1A10';
      ctx.lineWidth = vm.lw(2);
      ctx.beginPath();
      ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.fillRect(-boxW * 0.06, -boxH / 2, boxW * 0.12, boxH);
      ctx.restore();
    });

    this.drawTitleTicket(
      ctx,
      vm.cx,
      vm.h * 0.52,
      Math.min(vm.s(330), vm.stageWidth - vm.s(40)),
      vm.s(96),
      true
    );

    ctx.fillStyle = '#FDE68A';
    ctx.font = `bold ${vm.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, 'COURIER RUSH · 装车解谜', vm.cx, vm.h * 0.64);

    const barW = Math.min(vm.s(130), vm.stageWidth * 0.4);
    const barX = vm.cx - barW / 2;
    const barY = vm.h * 0.69;
    ctx.fillStyle = 'rgba(255, 247, 214, 0.22)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, vm.s(4), vm.s(2));
    ctx.fill();
    ctx.fillStyle = '#FBBF24';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW * Math.min(1, elapsed / this.splashDuration), vm.s(4), vm.s(2));
    ctx.fill();

    if (elapsed >= 0.6) {
      ctx.globalAlpha = alpha * (0.72 + 0.28 * Math.sin(this.animTime * 3));
      ctx.fillStyle = '#FFF7D6';
      ctx.font = `bold ${vm.font(11, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '轻触屏幕，开始接单', vm.cx, vm.h * 0.75);

      const skipW = vm.s(74);
      const skipH = vm.s(30);
      const skipX = vm.stageRight - vm.s(18) - skipW;
      const skipY = vm.topPad + vm.s(14);
      ctx.globalAlpha = alpha;
      ResourceManager.drawCreamPanel(ctx, skipX, skipY, skipW, skipH, vm.s(15));
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = vm.lw(1.6);
      ctx.beginPath();
      ctx.roundRect(skipX, skipY, skipW, skipH, vm.s(15));
      ctx.stroke();
      ctx.fillStyle = '#92400E';
      ctx.font = `bold ${vm.font(11, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '跳过 ›', skipX + skipW * 0.5, skipY + skipH * 0.5);
      this.splashSkipHit = { x: skipX, y: skipY, w: skipW, h: skipH };
    }
    ctx.restore();
  }

  /** Draws a full-bleed backdrop sized to the active logical viewport. */
  private drawFullBleedBackdrop(ctx: CanvasRenderingContext2D, image: CanvasImageSource): void {
    const { w, h } = this.getViewportMetrics();
    ctx.drawImage(image, 0, 0, w, h);
  }

  /** Flat page backgrounds cover the full logical viewport. */
  private fillLetterbox(ctx: CanvasRenderingContext2D, color: string): void {
    const { w, h } = this.getViewportMetrics();
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
  }

  private renderLobby(ctx: CanvasRenderingContext2D): void {
    this.ensureDailyGreeting();
    this.tutorialSkipHit = null;
    const ll = this.getLobbyLayout();
    const { w, h, cx, sceneShift, titleY, heroY, heroScale } = ll;

    // Baked, fully layered lobby scene (base alley + midground + shops + lighting)
    const bg = ResourceManager.getLobbyBackdrop();
    if (bg) this.drawFullBleedBackdrop(ctx, bg);

    // Warm dust motes drift in the sunbeams
    ctx.fillStyle = 'rgba(255, 250, 220, 0.5)';
    for (let i = 0; i < 12; i++) {
      const mx = (i * ll.s(53) + this.visualTime * 14) % w;
      const my = ll.topPad + ll.s(60) + Math.sin(this.visualTime * 0.9 + i) * ll.s(35) + (i % 6) * ll.s(42);
      ctx.beginPath();
      ctx.arc(mx, Math.min(h - ll.botPad, my), ll.s(2 + (i % 2)), 0, Math.PI * 2);
      ctx.fill();
    }

    // Swaying cloth banners at the edges of the hero stage
    ResourceManager.drawLobbyBanners(ctx, this.visualTime, true, w, h);

    // Hero standing beside the loaded scooter
    const veh = this.getCurrentVehicle();
    ctx.save();
    ctx.translate(cx + 0.5, heroY);
    ctx.scale(heroScale, heroScale);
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
    const lanternY1 = Math.min(ll.pillY - ll.s(20), heroY + ll.s(50) + sceneShift * 0.15);
    const lanternY2 = Math.min(ll.pillY - ll.s(24), heroY + ll.s(42) + sceneShift * 0.15);
    ResourceManager.drawLantern(ctx, ll.stageLeft + ll.s(24), lanternY1, ll.s(12), true);
    ResourceManager.drawLantern(ctx, ll.stageRight - ll.s(24), lanternY2, ll.s(12), true);

    // Top Status Capsules (Cel-Shaded Toon Style)
    const rank = getRiderRank(this.totalEarnedCoins).current;
    const rk = ll.rankPillRect;
    spriteManager.drawCelPanel(ctx, rk.x, rk.y, rk.w, rk.h, rk.h * 0.5, '#FFFBF0', '#EFE3CC', ll.lw(2.4));
    ctx.fillStyle = INK;
    ctx.font = `bold ${ll.font(11.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, 
      `★ Lv.${rank.level} ${rank.title} · ${this.totalEarnedCoins}币`,
      rk.x + ll.s(10),
      rk.y + rk.h * 0.5,
      rk.w - ll.s(24)
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = '#B45309';
    ResourceManager.drawText(ctx, '›', rk.x + rk.w - ll.s(7), rk.y + rk.h * 0.5);

    // Collection medal: visible on the main screen as a flex.
    {
      const medalTier = this.getFiveHeartTier();
      const mx = rk.x + rk.w + ll.s(6);
      const mw = ll.s(42);
      const mFill =
        medalTier === 3 ? '#FACC15' : medalTier === 2 ? '#E2E8F0' : medalTier === 1 ? '#FDE68A' : '#E5E7EB';
      spriteManager.drawCelPanel(
        ctx,
        mx,
        rk.y,
        mw,
        rk.h,
        rk.h * 0.5,
        mFill,
        medalTier > 0 ? '#B45309' : '#9CA3AF',
        ll.lw(2)
      );
      ctx.fillStyle = medalTier > 0 ? '#7C2D12' : '#6B7280';
      ctx.font = `bold ${ll.font(10, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `♥${this.getFiveHeartCount()}`, mx + mw * 0.5, rk.y + rk.h * 0.5);
    }

    // Master sound toggle (top-right, always visible)
    const mr = ll.muteRect;
    spriteManager.drawCelPanel(ctx, mr.x, mr.y, mr.w, mr.h, mr.w * 0.5, '#FFFBF0', '#EFE3CC', ll.lw(2.4));
    ResourceManager.drawIcon(
      ctx,
      platform.getMuted() ? 'mute' : 'sound',
      mr.x + mr.w * 0.5,
      mr.y + mr.h * 0.5,
      ll.s(8.5)
    );

    // Festival + challenge are always visible from the first launch.
    const fb = ll.festivalBtnRect;
    this.drawLobbyDockButton(ctx, fb.x, fb.y, fb.w, fb.h, 'festival', '玩法', '#FEF08A', '#D97706');
    const activeFestival = getActiveFestival(
      new Date(),
      platform.loadData<string>('festivalOverride', '')
    );
    if (activeFestival && this.maxUnlockedLevel >= 4) {
      const bx = fb.x + fb.w - ll.s(5);
      const by = fb.y + ll.s(5);
      ctx.fillStyle = '#DC2626';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = ll.lw(1.6);
      ctx.beginPath();
      ctx.arc(bx, by, ll.s(6.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold ${ll.font(8, 7)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '!', bx, by + ll.s(0.5));
    }
    const cb = ll.challengeBtnRect;
    this.drawLobbyDockButton(ctx, cb.x, cb.y, cb.w, cb.h, 'challenge', '每日挑战', '#FCE7F3', '#DB2777');

    if (this.maxUnlockedLevel < 4) {
      ctx.fillStyle = 'rgba(74, 44, 24, 0.48)';
      ctx.beginPath();
      ctx.roundRect(fb.x, fb.y, fb.w, fb.h, ll.s(12));
      ctx.fill();
      ctx.fillStyle = '#FFFDF5';
      ctx.font = `900 ${ll.font(14, 11)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '🔒', fb.x + fb.w * 0.5, fb.y + fb.h * 0.38);
      ctx.font = `bold ${ll.font(8, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '第4关解锁', fb.x + fb.w * 0.5, fb.y + fb.h * 0.66, fb.w - ll.s(8));
    }

    // Centered Level & District Selector Pill pointing down onto main CTA
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const lp = ll.levelPillRect;
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.22)';
    ctx.beginPath();
    ctx.roundRect(lp.x + ll.s(2), lp.y + ll.s(3), lp.w, lp.h, lp.h * 0.5);
    ctx.fill();

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = ll.lw(2.2);
    ctx.beginPath();
    ctx.roundRect(lp.x, lp.y, lp.w, lp.h, lp.h * 0.5);
    ctx.fill();
    ctx.stroke();

    // Speech pointer tail centered at cx
    ctx.beginPath();
    ctx.moveTo(cx - ll.s(7.5), lp.y + lp.h - 0.5);
    ctx.lineTo(cx, lp.y + lp.h + ll.s(8));
    ctx.lineTo(cx + ll.s(7.5), lp.y + lp.h - 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (this.maxUnlockedLevel > 1) {
      ctx.fillStyle = this.currentLevel > 1 ? '#B45309' : 'rgba(140, 98, 57, 0.32)';
      ctx.font = `bold ${ll.font(14)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '◀', lp.x + ll.s(19), lp.y + lp.h * 0.5);

      ctx.fillStyle = this.currentLevel < this.maxUnlockedLevel ? '#B45309' : 'rgba(140, 98, 57, 0.32)';
      ResourceManager.drawText(ctx, '▶', lp.x + lp.w - ll.s(19), lp.y + lp.h * 0.5);
    }

    ctx.fillStyle = INK;
    ctx.font = `bold ${ll.font(11.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const stageTag = levelCfg.isTutorial ? '新手引导' : district.badgeText;
    ResourceManager.drawText(ctx, 
      `第${levelCfg.level}关 · ${district.name} (${stageTag})`,
      cx,
      lp.y + lp.h * 0.36,
      lp.w - ll.s(60)
    );
    ctx.fillStyle = district.accentColor;
    ctx.font = `bold ${ll.font(9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, 
      `通关目标: 送达 ${levelCfg.goalDeliveries} 单`,
      cx,
      lp.y + lp.h * 0.74,
      lp.w - ll.s(60)
    );
    ctx.restore();

    // Centered Main CTA ("准备接单")
    const cr = ll.ctaRect;
    ResourceManager.drawCandyButton(ctx, cr.x, cr.y, cr.w, cr.h, '准备接单', 'gold', ll.font(21, 15), false);

    // Symmetrical 3-Column Bottom Tool Dock, always available.
    const gr = ll.garageRect;
    const cdr = ll.codexRect;
    const lbr = ll.leaderboardRect;
    this.drawLobbyDockButton(ctx, gr.x, gr.y, gr.w, gr.h, 'garage', '车库升级', '#BAE6FD', '#0284C7');
    this.drawLobbyDockButton(
      ctx,
      cdr.x,
      cdr.y,
      cdr.w,
      cdr.h,
      'codex',
      '街坊图鉴',
      '#FCE7F3',
      '#DB2777'
    );
    if (this.hasAnyCodexNotif()) {
      ctx.fillStyle = '#DC2626';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = ll.lw(1.5);
      ctx.beginPath();
      ctx.arc(cdr.x + cdr.w - ll.s(8), cdr.y + ll.s(8), ll.s(5), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    this.drawLobbyDockButton(ctx, lbr.x, lbr.y, lbr.w, lbr.h, 'leaderboard', '今日单王', '#FEF08A', '#D97706');

    const gNb = this.getActiveGreetingNeighbor();
    if (gNb) {
      const gr = this.getLobbyGreetingRect(ll);
      const questReady = this.isNeighborDailyQuestReady(gNb);
      const prefCfg = NEIGHBOR_PREFERENCE_CONFIGS[gNb.id];
      ResourceManager.drawCreamPanel(ctx, gr.x, gr.y, gr.w, gr.h, ll.s(16));
      // Character-first greeting card, like the in-level doorstep theatre.
      ResourceManager.drawNeighborCharacter(
        ctx,
        gr.x + ll.s(28),
        gr.y + gr.h - ll.s(4),
        gNb.id,
        0.8,
        true,
        this.visualTime,
        'wave',
        0.3
      );
      ctx.fillStyle = questReady ? '#6D28D9' : '#7C4A21';
      ctx.font = `900 ${ll.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ResourceManager.drawText(
        ctx,
        questReady ? `${gNb.name} · ★今日特需` : gNb.name,
        gr.x + ll.s(58),
        gr.y + ll.s(24),
        gr.w - ll.s(70)
      );
      ctx.fillStyle = '#6B4226';
      ctx.font = `${ll.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      const greetLine =
        questReady && prefCfg
          ? `“今天有我的特别需求「${prefCfg.specialRequest.title}」，来送一趟？”`
          : '“今天也来跑单呀？进来坐坐。”';
      ResourceManager.drawText(ctx, greetLine, gr.x + ll.s(58), gr.y + ll.s(44), gr.w - ll.s(70));
      ctx.fillStyle = questReady ? '#7C3AED' : '#B45309';
      ctx.font = `bold ${ll.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'right';
      ResourceManager.drawText(
        ctx,
        questReady ? '去图鉴接取特需 ›' : '去图鉴看看 ›',
        gr.x + gr.w - ll.s(10),
        gr.y + gr.h - ll.s(9)
      );
    }

    if (this.showMedalPanel) {
      ctx.fillStyle = 'rgba(20, 12, 6, 0.62)';
      ctx.fillRect(0, 0, ll.w, ll.h);
      const mw = Math.min(ll.s(300), ll.stageWidth - ll.s(32));
      const mh = ll.s(330);
      const mx = ll.cx - mw * 0.5;
      const my = ll.titleY + ll.s(40);
      ResourceManager.drawCreamPanel(ctx, mx, my, mw, mh, ll.s(16));
      ctx.fillStyle = INK;
      ctx.font = `900 ${ll.font(18, 14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '街坊勋章', ll.cx, my + ll.s(24));
      ctx.fillStyle = '#8C6239';
      ctx.font = `${ll.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '集齐 5 心街坊，档位自动提升', ll.cx, my + ll.s(42));

      const tiers = [
        { name: '铜', need: 5, tip: '+5%', fill: '#FDE68A' },
        { name: '银', need: 10, tip: '+10%', fill: '#E2E8F0' },
        { name: '金', need: 15, tip: '+15%', fill: '#FACC15' },
      ];
      const curTier = this.getFiveHeartTier();
      tiers.forEach((t, i) => {
        const ry = my + ll.s(64) + i * ll.s(62);
        const active = curTier === i + 1;
        ctx.fillStyle = active ? 'rgba(250, 204, 21, 0.18)' : '#FFFDF5';
        ctx.strokeStyle = active ? '#B45309' : '#D6C7AE';
        ctx.lineWidth = ll.lw(active ? 2 : 1.2);
        ctx.beginPath();
        ctx.roundRect(mx + ll.s(14), ry, mw - ll.s(28), ll.s(54), ll.s(10));
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = t.fill;
        ctx.strokeStyle = '#B45309';
        ctx.lineWidth = ll.lw(1.4);
        ctx.beginPath();
        ctx.arc(mx + ll.s(36), ry + ll.s(27), ll.s(12), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = INK;
        ctx.font = `900 ${ll.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'left';
        ResourceManager.drawText(ctx, `${t.name}章`, mx + ll.s(56), ry + ll.s(20));
        ctx.fillStyle = '#6B4226';
        ctx.font = `${ll.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, `${t.need} 位 5 心街坊 · 小费 ${t.tip}`, mx + ll.s(56), ry + ll.s(36), mw - ll.s(96));
      });

      ctx.fillStyle = '#B45309';
      ctx.font = `bold ${ll.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      const nextNeed = curTier >= 3 ? '已满级' : `再 ${[5, 10, 15][curTier] - this.getFiveHeartCount()} 位升${['铜', '银', '金'][curTier]}`;
      ResourceManager.drawText(
        ctx,
        `当前 ${this.getFiveHeartCount()}/15 位 5 心 · ${nextNeed}`,
        ll.cx,
        my + mh - ll.s(22)
      );
      ctx.fillStyle = '#A8835A';
      ctx.font = `${ll.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '点击任意处关闭', ll.cx, my + mh - ll.s(8));
    }

    if (this.showProfile) this.renderProfileModal(ctx, ll);
  }

  private getLobbyGreetingRect(ll: ReturnType<GameCore['getLobbyLayout']>) {
    const w = Math.min(ll.s(196), ll.stageWidth - ll.s(28));
    return {
      x: ll.festivalBtnRect.x,
      y: ll.festivalBtnRect.y + ll.festivalBtnRect.h + ll.s(24),
      w,
      h: ll.s(86),
    };
  }

  /** Rider profile popup opened from the top-left rank pill. */
  private renderProfileModal(
    ctx: CanvasRenderingContext2D,
    ll: ReturnType<GameCore['getLobbyLayout']>
  ): void {
    const { current: rank, next } = getRiderRank(this.totalEarnedCoins);
    const w = Math.min(ll.stageWidth - ll.s(36), ll.s(298));
    const h = ll.s(288);
    const x = ll.cx - w * 0.5;
    const y = Math.max(ll.topPad + ll.s(40), (ll.h - h) * 0.42);

    ctx.save();
    ctx.fillStyle = 'rgba(20, 12, 6, 0.55)';
    ctx.fillRect(0, 0, ll.w, ll.h);
    spriteManager.drawCelPanel(ctx, x, y, w, h, ll.s(18), '#FFFDF5', '#D9B98C', ll.lw(2.6));

    ctx.fillStyle = INK;
    ctx.font = `900 ${ll.font(16, 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '骑手档案', x + ll.s(18), y + ll.s(24));
    ctx.fillStyle = '#8C6239';
    ctx.textAlign = 'right';
    ctx.font = `bold ${ll.font(14, 11)}px sans-serif`;
    ResourceManager.drawText(ctx, '✕', x + w - ll.s(16), y + ll.s(24));

    const avX = x + ll.s(40);
    const avY = y + ll.s(66);
    const avR = ll.s(22);
    ctx.fillStyle = rank.badgeBg;
    ctx.strokeStyle = rank.badgeBorder;
    ctx.lineWidth = ll.lw(2.2);
    ctx.beginPath();
    ctx.arc(avX, avY, avR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = rank.badgeColor;
    ctx.font = `900 ${ll.font(12, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, `Lv.${rank.level}`, avX, avY + ll.s(1));

    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `900 ${ll.font(15, 12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `Lv.${rank.level} ${rank.title}`, x + ll.s(72), y + ll.s(58), w - ll.s(92));
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${ll.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `累计赚取 ${this.totalEarnedCoins} 金币 · ${this.totalDeliveries} 单`, x + ll.s(72), y + ll.s(77), w - ll.s(92));

    const rows: [string, string][] = [
      ['今日营收', `¥${this.todayEarnings}`],
      ['今日单量', `${this.todayDeliveries} 单`],
      ['最佳单局', `¥${this.bestReward}`],
      ['金币余额', `${this.coins}`],
    ];
    let ry = y + ll.s(106);
    rows.forEach(([label, val]) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6B4226';
      ctx.font = `${ll.font(11, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, label, x + ll.s(18), ry, w * 0.55);
      ctx.textAlign = 'right';
      ctx.fillStyle = INK;
      ctx.font = `bold ${ll.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, val, x + w - ll.s(18), ry, w * 0.4);
      ry += ll.s(24);
    });

    const barY = y + h - ll.s(60);
    ctx.fillStyle = 'rgba(74, 44, 24, 0.12)';
    ctx.beginPath();
    ctx.roundRect(x + ll.s(18), barY, w - ll.s(36), ll.s(8), ll.s(4));
    ctx.fill();
    if (next) {
      const span = Math.max(1, next.minCoins - rank.minCoins);
      const ratio = Math.max(0, Math.min(1, (this.totalEarnedCoins - rank.minCoins) / span));
      ctx.fillStyle = rank.badgeColor;
      ctx.beginPath();
      ctx.roundRect(x + ll.s(18), barY, (w - ll.s(36)) * ratio, ll.s(8), ll.s(4));
      ctx.fill();
      ctx.fillStyle = '#8C6239';
      ctx.font = `bold ${ll.font(9.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, 
        `距离 Lv.${next.level} ${next.title} 还差 ${Math.max(0, next.minCoins - this.totalEarnedCoins)} 金币`,
        ll.cx,
        barY + ll.s(26),
        w - ll.s(30)
      );
    } else {
      ctx.fillStyle = '#B91C1C';
      ctx.font = `bold ${ll.font(10, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, '已达最高荣誉 · 货塔宗师', ll.cx, barY + ll.s(26));
    }

    ctx.fillStyle = '#B07A45';
    ctx.font = `${ll.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '点击任意处关闭', ll.cx, y + h - ll.s(10));
    ctx.restore();
  }

  private drawLobbyDockButton(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    kind: 'garage' | 'codex' | 'leaderboard' | 'festival' | 'challenge' | 'daily',
    label: string,
    tint: string,
    accent: string,
    badge?: string
  ): void {
    const sf = viewportAdapter.scaleFactor;
    const rad = Math.min(14 * sf, w * 0.24, h * 0.24);
    const bandH = Math.max(15 * sf, Math.round(h * 0.32));
    const lipOff = Math.max(2, 4 * sf);
    const iconScale = Math.max(0.55, Math.min(1.45, Math.min(w / 82, (h - bandH) / 42) * 0.88));
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Ground cast shadow
    ctx.fillStyle = 'rgba(74, 44, 24, 0.28)';
    ctx.beginPath();
    ctx.roundRect(x + 1 * sf, y + lipOff + 2 * sf, w, h, rad);
    ctx.fill();

    // 3D bottom lip matching drawCandyButton cel style
    ctx.fillStyle = accent;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.5, 2.4 * sf);
    ctx.beginPath();
    ctx.roundRect(x, y + lipOff, w, h, rad);
    ctx.fill();
    ctx.stroke();

    // Warm cream main card face
    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, rad);
    ctx.fill();

    // Colored top icon zone + ribbon footer inside clipped card
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, rad);
    ctx.clip();

    ctx.fillStyle = tint;
    ctx.fillRect(x, y, w, h - bandH);

    // Subtle top glossy shine
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    ctx.roundRect(x + 6 * sf, y + 4 * sf, Math.max(4, w - 12 * sf), Math.max(6, h * 0.17), 5 * sf);
    ctx.fill();

    // Lower label band
    ctx.fillStyle = '#FFF7E6';
    ctx.fillRect(x, y + h - bandH, w, bandH);
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.22)';
    ctx.lineWidth = Math.max(1, 1.4 * sf);
    ctx.beginPath();
    ctx.moveTo(x, y + h - bandH);
    ctx.lineTo(x + w, y + h - bandH);
    ctx.stroke();
    ctx.restore();

    // Crisp outer ink outline
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.5, 2.4 * sf);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, rad);
    ctx.stroke();

    // Custom Guochao cel-shaded vector icons
    const cx = x + w * 0.5;
    const cy = y + (h - bandH) * 0.5;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(iconScale, iconScale);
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
    } else if (kind === 'daily') {
      // Calendar + checkmark for the daily checklist
      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-12, -11, 24, 22, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(-12, -11, 24, 7);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-12, -11, 24, 7);
      ctx.strokeStyle = '#16A34A';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, 2);
      ctx.lineTo(-1, 7);
      ctx.lineTo(7, -2);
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
      const bw = Math.max(22 * sf, 26 * sf);
      const bh = 13 * sf;
      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1.2, 1.6 * sf);
      ctx.beginPath();
      ctx.roundRect(x + w - bw - 3 * sf, y + 3 * sf, bw, bh, bh * 0.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = `bold ${Math.max(8, Math.round(8.5 * sf))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, badge, x + w - bw * 0.5 - 3 * sf, y + 3 * sf + bh * 0.52);
    }

    // Card title
    ctx.fillStyle = INK;
    const labelPx = w < 64 * sf ? Math.max(8.5, Math.round(10 * sf)) : Math.max(9.5, Math.round(11.5 * sf));
    ctx.font = `bold ${labelPx}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, label, cx, y + h - bandH * 0.5, Math.max(20, w - 6 * sf));
    ctx.restore();
  }

  // ==================== PICKUP SHELF (取件) ====================

  private renderPickup(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    const pl = this.getPickupLayout();
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    ctx.fillStyle = 'rgba(42, 26, 16, 0.6)';
    ctx.fillRect(0, 0, pl.w, pl.h);

    ResourceManager.drawBackButton(ctx, pl.backRect.x, pl.backRect.y, pl.backRect.w);

    // Header ticket
    const box = this.getRunBox();
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const tk = pl.ticketRect;
    const hdrBand = Math.round(tk.h * 0.33);
    this.hudManager.drawLogisticsTicket(ctx, tk.x, tk.y, tk.w, tk.h, '#FF6B1A', hdrBand, tk.y + hdrBand);
    ctx.fillStyle = '#FFFDF5';
    ctx.font = `bold ${pl.font(9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, 
      `${levelCfg.isTutorial ? 'TUTORIAL' : 'STAGE'} · ${district.name}`,
      tk.x + pl.s(11),
      tk.y + hdrBand * 0.52,
      tk.w * 0.52
    );
    ctx.fillStyle = INK;
    ctx.font = `bold ${pl.font(15, 11)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, levelCfg.name, tk.x + pl.s(11), tk.y + hdrBand + (tk.h - hdrBand) * 0.5, tk.w - pl.s(22));
    ctx.fillStyle = '#FFFDF5';
    ctx.font = `bold ${pl.font(9.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, `货架 ${box.towerWidth}宽×${box.towerHeight}高`, tk.x + tk.w - pl.s(10), tk.y + hdrBand * 0.52);

    // Level Tutorial / tower rule strip
    const rank = getRiderRank(this.totalEarnedCoins).current;
    const urgentOddsPct = Math.round((rank.priorityChance + rank.expressChance) * 100);
    const pickupTip = this.getTutorialHint();
    if (!pickupTip) {
      const tr = pl.tipRect;
      spriteManager.drawCelPanel(
        ctx,
        tr.x,
        tr.y,
        tr.w,
        tr.h,
        pl.s(10),
        levelCfg.isTutorial ? '#DCFCE7' : '#FFF7D6',
        levelCfg.isTutorial ? '#86EFAC' : '#EFE3CC',
        pl.lw(2)
      );
      ctx.fillStyle = levelCfg.isTutorial ? '#166534' : '#8C6239';
      ctx.font = `bold ${pl.font(10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const mountSlotsCount = this.getMountSlots().length;
      const capSuffix = mountSlotsCount > 0 ? ` · 挂/斗×${mountSlotsCount}` : '';
      let routePreview = '';
      if (!levelCfg.tutorialSteps && this.pickup.unlimitedSelect && this.pickup.routeOrder.length > 0) {
        const stops = this.pickup.routeOrder
          .slice(0, 4)
          .map((id, idx) => {
            const nb = this.neighbors.find((n) => n.id === id);
            return `${this.formatStopBadge(idx + 1)}${nb ? nb.dest : ''}`;
          })
          .join('→');
        routePreview = `近→远路线: ${stops}${capSuffix}`;
      }
      const hintMsg = levelCfg.tutorialSteps
        ? levelCfg.tutorialSteps.pickup
        : routePreview ||
          `Lv.${rank.level} ${rank.title} · 目标${levelCfg.goalDeliveries}单 · 货架${box.towerWidth}×${box.towerHeight}${capSuffix} · 急件${urgentOddsPct}%`;
      ResourceManager.drawText(ctx, hintMsg, pl.cx, tr.y + tr.h * 0.5, tr.w - pl.s(16));
      this.tutorialSkipHit = null;
    }

    // Draw only current page's shelf cards (max 5 rows = 10 items per page)
    const curPage = Math.max(0, Math.min(pl.pageCount - 1, this.pickupPage));
    this.pickupPage = curPage;
    const pageStart = curPage * pl.pageSize;
    const pageEnd = Math.min(this.pickup.candidates.length, pageStart + pl.pageSize);
    for (let i = pageStart; i < pageEnd; i++) {
      this.drawPickupCard(ctx, i);
    }

    // Pagination bar (shown cleanly between the 5-row shelf and the lower reminder strip when > 10 items)
    if (pl.hasPages) {
      const pr = pl.pagerRect;
      const canPrev = curPage > 0;
      const canNext = curPage < pl.pageCount - 1;
      const drawPagerBtn = (rect: { x: number; y: number; w: number; h: number }, label: string, enabled: boolean) => {
        ctx.save();
        spriteManager.drawCelPanel(
          ctx,
          rect.x,
          rect.y,
          rect.w,
          rect.h,
          pl.s(9),
          enabled ? '#FEF3C7' : 'rgba(255, 253, 245, 0.55)',
          enabled ? '#D97706' : '#D6C7B2',
          pl.lw(1.8)
        );
        ctx.fillStyle = enabled ? '#92400E' : '#A89680';
        ctx.font = `bold ${pl.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, label, rect.x + rect.w * 0.5, rect.y + rect.h * 0.52, rect.w - pl.s(8));
        ctx.restore();
      };
      drawPagerBtn(pl.prevPageRect, '◀ 上一页', canPrev);
      drawPagerBtn(pl.nextPageRect, '下一页 ▶', canNext);

      // Center page indicator + badge if items are selected on another page
      let otherSelected = 0;
      for (let i = 0; i < this.pickup.candidates.length; i++) {
        if (this.pickup.selected[i] && (i < pageStart || i >= pageEnd)) otherSelected++;
      }
      const midW = Math.max(40, pl.nextPageRect.x - (pl.prevPageRect.x + pl.prevPageRect.w) - pl.s(12));
      ctx.save();
      spriteManager.drawCelPanel(
        ctx,
        pl.cx - midW * 0.5,
        pr.y,
        midW,
        pr.h,
        pl.s(9),
        'rgba(255, 253, 245, 0.92)',
        '#E3CFA8',
        pl.lw(1.6)
      );
      ctx.fillStyle = '#6B4226';
      ctx.font = `bold ${pl.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const pageTxt =
        otherSelected > 0
          ? `第 ${curPage + 1}/${pl.pageCount} 页 · 他页已选${otherSelected}件`
          : `第 ${curPage + 1}/${pl.pageCount} 页 · 共${this.pickup.candidates.length}件`;
      ResourceManager.drawText(ctx, pageTxt, pl.cx, pr.y + pr.h * 0.52, midW - pl.s(10));
      ctx.restore();
    }

    // Tutorial bubble must sit above the cards, not underneath them.
    if (pickupTip) {
      this.renderTutorialHint(ctx, pickupTip);
    }

    // Dedicated full-width lower reminder bar above footer (zero horizontal text compression!)
    {
      const rr = pl.reminderRect;
      const tCfg = levelCfg.terrain;
      const showFocus = !!(this.focusTipBanner && this.focusTipTimer > 0);
      const badgeLabel = showFocus ? '新策略' : tCfg ? '路况提醒' : '选货提示';
      const reminderText = showFocus
        ? this.focusTipBanner!
        : tCfg
          ? tCfg.kinds.includes('height_bar') && tCfg.kinds.includes('narrow_alley')
            ? `限高${tCfg.clearanceHeight}格+窄巷：近件放顶、远件放车斗，紧凑叠放`
            : tCfg.kinds.includes('height_bar')
              ? `路段限高${tCfg.clearanceHeight}格：近件放顶，中远件放车斗/侧挂降高`
              : '窄巷忌侧挂横件：近件放顶先送，中远件竖叠或放车斗'
          : levelCfg.level <= 3
            ? '先挑包裹，再去装车台叠稳出发'
            : '路线由近及远：近件放顶顺手揭顶，中远件垫底稳塔';
      ctx.save();
      ctx.fillStyle = 'rgba(35, 24, 17, 0.16)';
      ctx.beginPath();
      ctx.roundRect(rr.x + pl.s(2), rr.y + pl.s(3), rr.w, rr.h, pl.s(9));
      ctx.fill();
      ctx.fillStyle = tCfg && !showFocus ? '#FFF7ED' : '#FFF9EC';
      ctx.strokeStyle = tCfg && !showFocus ? '#EA580C' : '#B45309';
      ctx.lineWidth = pl.lw(1.8);
      ctx.beginPath();
      ctx.roundRect(rr.x, rr.y, rr.w, rr.h, pl.s(9));
      ctx.fill();
      ctx.stroke();

      const tagW = pl.s(54);
      ctx.fillStyle = tCfg && !showFocus ? '#FDBA74' : '#FACC15';
      ctx.strokeStyle = tCfg && !showFocus ? '#C2410C' : '#B45309';
      ctx.lineWidth = pl.lw(1.2);
      ctx.beginPath();
      ctx.roundRect(rr.x + pl.s(6), rr.y + pl.s(5), tagW, rr.h - pl.s(10), pl.s(6));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#7C2D12';
      ctx.font = `bold ${pl.font(8.8, 7.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, badgeLabel, rr.x + pl.s(6) + tagW * 0.5, rr.y + rr.h * 0.52);

      ctx.fillStyle = tCfg && !showFocus ? '#9A3412' : '#6B4226';
      ctx.font = `bold ${pl.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(
        ctx,
        reminderText,
        rr.x + tagW + pl.s(14),
        rr.y + rr.h * 0.52,
        rr.w - tagW - pl.s(22)
      );
      ctx.restore();
    }

    // Footer: clean 2-line selection summary + confirm CTA (spacious, zero text compression)
    const picked = this.pickup.getSelected();
    const estimate = picked.reduce((sum, p) => sum + p.baseFee + p.tip, 0);
    const fr = pl.footerRect;
    const cta = pl.confirmCtaRect;
    spriteManager.drawCelPanel(ctx, fr.x, fr.y, fr.w, fr.h, pl.s(14), '#FFFDF5', '#EADBC0', pl.lw(2.5));
    const textMaxW = Math.max(40, cta.x - fr.x - pl.s(22));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = `bold ${pl.font(14, 10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    if (this.pickup.unlimitedSelect) {
      const capEval = this.pickup.evaluateCapacity(this.getVehicleCapacityProfile());
      const mountStr = capEval.mountTotal > 0 ? ` · 挂/斗${capEval.mountUsed}/${capEval.mountTotal}` : '';
      const selHeader = `已选 ${capEval.selectedCount} 件 · 货架 ${capEval.usedRackUnits}/${capEval.rackUnits}格${mountStr}`;
      ResourceManager.drawText(ctx, selHeader, fr.x + pl.s(14), fr.y + fr.h * 0.34, textMaxW);
      const statusCol =
        capEval.status === 'overload'
          ? '#DC2626'
          : capEval.status === 'tight'
            ? '#D97706'
            : capEval.status === 'optimal'
              ? '#15803D'
              : '#8C6239';
      ctx.fillStyle = statusCol;
      ctx.font = `bold ${pl.font(11.5, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `预估 ¥${estimate} · ${capEval.statusLabel}`,
        fr.x + pl.s(14),
        fr.y + fr.h * 0.68,
        textMaxW
      );
    } else {
      const selHeader = `已选 ${this.pickup.count}/${this.pickup.maxSelect} 件`;
      ResourceManager.drawText(ctx, selHeader, fr.x + pl.s(14), fr.y + fr.h * 0.34, textMaxW);
      ctx.fillStyle = '#8C6239';
      ctx.font = `bold ${pl.font(11.5, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, `预估运费 ¥${estimate}`, fr.x + pl.s(14), fr.y + fr.h * 0.68, textMaxW);
    }

    ResourceManager.drawCandyButton(
      ctx,
      cta.x,
      cta.y,
      cta.w,
      cta.h,
      '扫码装车 →',
      this.pickup.count >= this.pickup.minSelect ? 'gold' : 'gray',
      pl.font(16.5, 12),
      false
    );
  }

  private drawPickupCard(ctx: CanvasRenderingContext2D, idx: number): void {
    const parcel = this.pickup.candidates[idx];
    if (!parcel) return;
    const vm = this.getViewportMetrics();
    const selected = this.pickup.selected[idx];
    const r = this.getPickupCardRect(idx);
    const urgency = parcel.urgency ?? 'normal';
    const uProf = URGENCY_PROFILES[urgency];
    const compact = r.h < vm.s(90);
    const ultraCompact = r.h < vm.s(72);

    // Hard shadow + card
    ctx.fillStyle = 'rgba(35, 24, 17, 0.3)';
    ctx.beginPath();
    ctx.roundRect(r.x + vm.s(2), r.y + vm.s(4), r.w, r.h, vm.s(12));
    ctx.fill();

    const isQuestCard = !!parcel.isSpecialQuest;
    ctx.fillStyle = selected
      ? '#FFF3C4'
      : isQuestCard
        ? '#F5F3FF'
        : urgency === 'express'
          ? '#FFF5F5'
          : urgency === 'priority'
            ? '#FFFBEB'
            : '#FFFDF5';
    ctx.strokeStyle = selected
      ? '#F59E0B'
      : isQuestCard
        ? '#7C3AED'
        : urgency === 'express'
          ? '#EF4444'
          : urgency === 'priority'
            ? '#D97706'
            : '#E3CFA8';
    ctx.lineWidth = vm.lw(selected ? 3 : isQuestCard ? 2.5 : urgency !== 'normal' ? 2.2 : 2);
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, vm.s(12));
    ctx.fill();
    ctx.stroke();

    // Uniform square parcel icon frame — consistent across 1×1, 1×3, 2×2 items with guaranteed clearance above bottom text
    const bottomStripH = vm.s(19);
    const upperContentH = Math.max(vm.s(34), r.h - bottomStripH - vm.s(6));
    const iconSize = Math.round(Math.min(vm.s(44), Math.max(vm.s(30), upperContentH - vm.s(6))));
    const artW = iconSize;
    const artH = iconSize;
    const artX = r.x + vm.s(10);
    const artY = r.y + vm.s(5) + Math.round((upperContentH - iconSize) * 0.5);
    ResourceManager.drawParcelArt(ctx, artX, artY, artW, artH, parcel, selected, false);

    if (!ultraCompact) {
      ResourceManager.drawParcelMoodBadge(
        ctx,
        artX + artW - vm.s(4),
        artY + artH - vm.s(4),
        vm.s(compact ? 6 : 7),
        this.parcelMood(parcel.type, urgency)
      );
    }

    const textX = artX + artW + vm.s(8);
    const textMaxW = Math.max(24, r.x + r.w - textX - vm.s(10));

    const padTop = r.y + vm.s(ultraCompact ? 6 : compact ? 7 : 10);
    const isBonusCard = parcel.orderRole === 'bonus';
    const destForPref = !isBonusCard ? this.neighbors.find((n) => n.id === parcel.destId) : undefined;
    const isPrefMatch = !!(destForPref && isParcelPreferredForNeighbor(destForPref.id, parcel.type));
    const showStopBadge = this.pickup.unlimitedSelect && !isBonusCard && !!parcel.stopOrder;
    const stopBadgeW = showStopBadge ? vm.s(ultraCompact ? 18 : 22) : 0;
    const hasChip =
      (urgency !== 'normal' || !!parcel.isSpecial || isQuestCard || isPrefMatch) && r.h >= vm.s(52);
    const chipH = Math.max(vm.s(11.5), Math.min(vm.s(16), r.h * 0.175));
    const chipW = Math.min(textMaxW, vm.s(ultraCompact ? 42 : compact ? 48 : 54));

    // Name (reserves top-right corner for route stop badge on Lv.5+).
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isQuestCard ? '#5B21B6' : INK;
    ctx.font = `bold ${vm.font(ultraCompact ? 11 : compact ? 12 : 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      parcel.name,
      textX,
      padTop + vm.s(ultraCompact ? 5.5 : 6.5),
      Math.max(20, textMaxW - stopBadgeW)
    );

    if (showStopBadge) {
      const stopTxt = this.formatStopBadge(parcel.stopOrder);
      const sbR = vm.s(ultraCompact ? 7.5 : 9);
      const sbX = r.x + r.w - sbR - vm.s(5);
      const sbY = padTop + vm.s(ultraCompact ? 5.5 : 6.5);
      const isEarlyStop = (parcel.stopOrder ?? 99) <= 2;
      ctx.fillStyle = isQuestCard ? '#7C3AED' : isEarlyStop ? '#0284C7' : '#8C6239';
      ctx.beginPath();
      ctx.arc(sbX, sbY, sbR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold ${vm.font(ultraCompact ? 8.5 : 9.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, stopTxt, sbX, sbY + vm.s(0.4));
    }

    // Size · price (full width, never squeezed by the urgency chip)
    const priceY = padTop + vm.s(ultraCompact ? 15.5 : compact ? 20 : 22);
    const chipX = textX;
    const chipCY = priceY + vm.s(ultraCompact ? 10.5 : compact ? 15 : 17);
    ctx.textAlign = 'left';
    ctx.fillStyle = isQuestCard
      ? '#6D28D9'
      : urgency === 'express'
        ? '#B91C1C'
        : '#8C6239';
    ctx.font = `bold ${vm.font(ultraCompact ? 9 : 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `${parcel.w}×${parcel.h}格 · ¥${parcel.baseFee + parcel.tip}`,
      textX,
      priceY,
      textMaxW
    );

    // Mount-eligibility tag when player has unlocked matching vehicle/rack mount slots
    let mountTag: string | null = null;
    if (this.pickup.unlimitedSelect && r.h >= vm.s(52)) {
      const capProf = this.getVehicleCapacityProfile();
      if (capProf.bedSlots > 0 && parcelCanMount(parcel.type, 'bed')) mountTag = '📦车斗';
      else if (capProf.sideSlots > 0 && parcelCanMount(parcel.type, 'side_left')) mountTag = '🎸侧挂';
      else if (capProf.frontSlots > 0 && parcelCanMount(parcel.type, 'front_hook')) mountTag = '🪝车头';
    }

    if (hasChip) {
      const special = !!parcel.isSpecial;
      const prefOnly = !isQuestCard && !special && urgency === 'normal' && isPrefMatch;
      ctx.fillStyle = isQuestCard
        ? '#EDE9FE'
        : special
          ? '#FEF3C7'
          : prefOnly
            ? '#FCE7F3'
            : uProf.badgeBg;
      ctx.strokeStyle = isQuestCard
        ? '#7C3AED'
        : special
          ? '#B45309'
          : prefOnly
            ? '#DB2777'
            : uProf.badgeBorder;
      ctx.lineWidth = vm.lw(1.2);
      ctx.beginPath();
      ctx.roundRect(chipX, chipCY - chipH * 0.5, chipW, chipH, chipH * 0.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isQuestCard
        ? '#6D28D9'
        : special
          ? '#92400E'
          : prefOnly
            ? '#BE185D'
            : uProf.badgeText;
      ctx.font = `bold ${vm.font(ultraCompact ? 7.5 : 8.5, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const chipLabel = isQuestCard
        ? '★特需'
        : special
          ? urgency === 'express'
            ? '♥加急'
            : urgency === 'priority'
              ? '♥优先'
              : '♥心头好'
          : prefOnly
            ? '♥偏好'
            : urgency === 'express'
              ? '⚡加急'
              : '★优先';
      ResourceManager.drawText(
        ctx,
        chipLabel,
        chipX + chipW * 0.5,
        chipCY + vm.s(0.5)
      );
      if (mountTag && textMaxW - chipW >= vm.s(36)) {
        const mtX = chipX + chipW + vm.s(4);
        const mtW = Math.min(textMaxW - chipW - vm.s(4), vm.s(ultraCompact ? 36 : 42));
        ctx.fillStyle = '#E0F2FE';
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = vm.lw(1);
        ctx.beginPath();
        ctx.roundRect(mtX, chipCY - chipH * 0.5, mtW, chipH, chipH * 0.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0369A1';
        ctx.font = `bold ${vm.font(ultraCompact ? 7 : 7.8, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, mountTag, mtX + mtW * 0.5, chipCY + vm.s(0.5), mtW - vm.s(4));
      }
    } else if (mountTag) {
      const mtW = Math.min(textMaxW, vm.s(ultraCompact ? 40 : 46));
      ctx.fillStyle = '#E0F2FE';
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = vm.lw(1.1);
      ctx.beginPath();
      ctx.roundRect(chipX, chipCY - chipH * 0.5, mtW, chipH, chipH * 0.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0369A1';
      ctx.font = `bold ${vm.font(ultraCompact ? 7.2 : 8, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, mountTag, chipX + mtW * 0.5, chipCY + vm.s(0.5), mtW - vm.s(4));
    }

    // Personality line only on tall cards when no urgency/mount chip occupies the row.
    if (!hasChip && !mountTag && !ultraCompact && r.h >= vm.s(96)) {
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
      const tagY = priceY + vm.s(16);
      const tagH = Math.max(vm.s(13), Math.min(vm.s(18), r.h * 0.19));
      const tagW = Math.min(textMaxW, Math.max(vm.s(52), quipText.length * vm.s(10) + vm.s(12)));
      ctx.fillStyle = tagColors[parcel.type];
      ctx.strokeStyle = 'rgba(74, 44, 24, 0.35)';
      ctx.lineWidth = vm.lw(1.2);
      ctx.beginPath();
      ctx.roundRect(textX, tagY - tagH * 0.5, tagW, tagH, tagH * 0.45);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = `bold ${vm.font(compact ? 8.5 : 9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, quipText, textX + tagW * 0.5, tagY + vm.s(0.5), tagW - vm.s(6));
    }

    // Destination at the bottom with 近/中/远 route-distance badge + patience & timeout fine.
    const dest = !isBonusCard ? this.neighbors.find((n) => n.id === parcel.destId) : undefined;
    if (dest || isBonusCard) {
      const fine = parcel.timeoutPenalty ? ` · 罚-${parcel.timeoutPenalty}` : '';
      const crossDistrict = dest ? this.isCrossDistrictNeighbor(dest) : false;
      const bottomY = r.y + r.h - vm.s(10);
      let lineStartX = r.x + vm.s(10);

      // Distance tier pill (近 / 中 / 远) synced with the top route order
      const stopOrd = parcel.stopOrder ?? 0;
      const totalStops = Math.max(1, this.pickup.routeOrder.length);
      if (this.pickup.unlimitedSelect && stopOrd > 0) {
        let distLabel = '中';
        let distBg = '#CCFBF1';
        let distBorder = '#0F766E';
        let distTxt = '#0F766E';
        if (stopOrd === 1) {
          distLabel = '近';
          distBg = '#E0F2FE';
          distBorder = '#0284C7';
          distTxt = '#0369A1';
        } else if (totalStops === 2 || stopOrd >= totalStops) {
          distLabel = '远';
          distBg = '#FEF3C7';
          distBorder = '#B45309';
          distTxt = '#92400E';
        }
        const dpW = vm.s(18);
        const dpH = vm.s(13);
        ctx.fillStyle = distBg;
        ctx.strokeStyle = distBorder;
        ctx.lineWidth = vm.lw(1);
        ctx.beginPath();
        ctx.roundRect(lineStartX, bottomY - dpH * 0.5, dpW, dpH, vm.s(4));
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = distTxt;
        ctx.font = `bold ${vm.font(7.8, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, distLabel, lineStartX + dpW * 0.5, bottomY + vm.s(0.4));
        lineStartX += dpW + vm.s(4);
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isQuestCard
        ? '#6D28D9'
        : crossDistrict
          ? '#0F766E'
          : isPrefMatch
            ? '#BE185D'
            : '#8C6239';
      ctx.font = `bold ${vm.font(ultraCompact ? 8 : 8.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      const patienceTxt =
        this.getActiveLevelConfig().level <= 4
          ? '不限时'
          : `${parcel.customPatience ?? PARCEL_PATIENCE[parcel.type]}s`;
      const prefix = this.pickup.unlimitedSelect && stopOrd > 0 ? '' : '→ ';
      const destText = isQuestCard
        ? `★${dest!.dest}特需 +${parcel.specialQuestRewardCoins ?? 180}币`
        : isBonusCard
          ? `${parcel.extraRecipientName ?? '街坊'}`
          : `${parcel.isSpecial || isPrefMatch ? '♥' : ''}${crossDistrict ? '老主顾来访' : dest!.dest}`;
      ResourceManager.drawText(
        ctx,
        isQuestCard ? `${prefix}${destText}` : `${prefix}${destText} · ${patienceTxt}${fine}`,
        lineStartX,
        bottomY,
        Math.max(24, r.x + r.w - lineStartX - vm.s(8))
      );
    }

    // Selected check: top-left over the art corner (the top-right belongs to the urgency chip).
    if (selected) {
      const chkR = vm.s(ultraCompact ? 8 : 10);
      const cx = r.x + vm.s(ultraCompact ? 12 : 15);
      const cy = r.y + vm.s(ultraCompact ? 12 : 15);
      ctx.fillStyle = '#16A34A';
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = vm.lw(1.8);
      ctx.beginPath();
      ctx.arc(cx, cy, chkR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = vm.lw(2.2);
      ctx.beginPath();
      ctx.moveTo(cx - chkR * 0.4, cy);
      ctx.lineTo(cx - chkR * 0.1, cy + chkR * 0.3);
      ctx.lineTo(cx + chkR * 0.45, cy - chkR * 0.35);
      ctx.stroke();
    }
  }

  private getTowerLayout() {
    const pk = this.getPackingLayout();
    const centerX = pk.cx;
    const baseY = pk.baseY;
    const unit = pk.unit;
    const platformW = this.packing.towerWidth * unit;
    const maxH = this.packing.towerHeightLimit * unit;
    return { centerX, baseY, unit, platformW, maxH, towerTopY: baseY - maxH };
  }

  private getTowerTrayRect(idx: number) {
    const pk = this.getPackingLayout();
    const count = Math.min(14, Math.max(1, this.packing.tray.length));
    const availW = pk.trayPanelRect.w - pk.s(16);
    if (count <= 7) {
      const gap = pk.s(4);
      const size = Math.min(pk.s(40), Math.floor((availW - (count - 1) * gap) / count));
      const totalW = count * size + (count - 1) * gap;
      const startX = pk.cx - totalW * 0.5;
      return { x: startX + idx * (size + gap), y: pk.trayItemY, w: size, h: size };
    }
    const perRow = Math.ceil(count / 2);
    const row = Math.floor(idx / perRow);
    const col = idx % perRow;
    const rowCount = row === 0 ? perRow : count - perRow;
    const gap = pk.s(4);
    const size = Math.min(pk.s(32), Math.floor((availW - (perRow - 1) * gap) / perRow));
    const rowW = rowCount * size + (rowCount - 1) * gap;
    const startX = pk.cx - rowW * 0.5;
    const rowY = pk.trayItemY + row * (size + pk.s(15));
    return { x: startX + col * (size + gap), y: rowY, w: size, h: size };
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

  private triggerBayMicroShake(mode: 'enter' | 'place' | 'error', mag = 4.5): void {
    this.bayShakeMode = mode;
    this.bayShakeMax = 0.2;
    this.bayShakeTimer = 0.2;
    this.bayShakeMag = mag;
  }

  /** Applies an immediate physical suspension impulse when cargo is dropped into the rack or cargo bed. */
  private impulsePackingChassis(lateralArm: number, mass: number): void {
    if (platform.getReducedMotion()) return;
    const clampedArm = Math.max(-1.6, Math.min(1.6, lateralArm));
    this.packingChassisTiltVel += Math.max(-0.95, Math.min(0.95, clampedArm * Math.abs(mass) * 0.22));
    this.packingChassisSinkVel += Math.max(-2.2, Math.min(2.8, mass * 0.62));
  }

  private getTowerSnapX(pointerX: number, parcel: ParcelInstance): number {
    const { centerX, unit } = this.getTowerLayout();
    return this.packing.snapTowerX(parcel, (pointerX - centerX) / unit);
  }

  private getPreviewTowerX(parcel: ParcelInstance, centerX: number): number {
    if (this.isDraggingParcel) {
      return this.getTowerSnapX(this.pointerCurrent.x || centerX, parcel);
    }
    const best = this.packing.getBestTowerOffset(parcel);
    return best !== null ? best : this.getTowerSnapX(centerX, parcel);
  }

  private spawnPackingPopup(
    text: string,
    x: number,
    y: number,
    color: string,
    duration = 1.5
  ): void {
    this.packingPopups.push({ text, x, y, color, timer: duration, maxTimer: duration });
    if (this.packingPopups.length > 5) this.packingPopups.shift();
  }

  private placeSelectedTowerParcel(trayIdx: number, pointerX: number, notifyFailure = true): boolean {
    const parcel = this.packing.tray[trayIdx];
    if (!parcel) return false;
    const prevAnalysis = this.packing.getTowerStrategyAnalysis();
    const cfg = PHASE_CONFIGS[this.phase];
    const effectiveColorBonus = cfg.colorBonusRate + this.getActiveDistrict().colorBonusBoost;
    const prevStats = this.packing.computeTowerStats(effectiveColorBonus, cfg.fullLoadMoneyBonus);

    const x = this.getTowerSnapX(pointerX, parcel);
    const result = this.packing.placeTower(trayIdx, x);
    if (result.fits) {
      platform.playSound('pack');
      platform.playSound('tape');
      this.trackTutorial('packing_place');
      this.triggerBayMicroShake('place', 3.8);
      this.parcelPlaceAnims.set(parcel.id, 0.2);
      const placedMassProf = getParcelMassProfile(parcel);
      const placed = this.packing.placed[this.packing.placed.length - 1];
      this.impulsePackingChassis((placed?.x ?? x) + placedMassProf.dx, placedMassProf.mass);

      const { centerX, baseY, unit } = this.getTowerLayout();
      const px = centerX + (placed?.x ?? x) * unit;
      const py = baseY - ((placed?.y ?? 0) + parcel.h * 0.6) * unit;
      const afterAnalysis = this.packing.getTowerStrategyAnalysis();
      const afterStats = this.packing.computeTowerStats(effectiveColorBonus, cfg.fullLoadMoneyBonus);

      const afterRig = this.packing.getRigPhysicsBalance(this.getVehicleChassisMass(), undefined, this.strapBound);
      const terrainCheck = this.evaluatePackingTerrain();
      const suggestStrap = this.isPackingShakyForStrap(afterRig, afterAnalysis);
      if (afterAnalysis.crushedFragileCount > prevAnalysis.crushedFragileCount) {
        platform.vibrateShort();
        this.spawnPackingPopup('⚠ 压到易碎件！建议放顶层', px, py, '#DC2626', 1.8);
      } else if (afterRig.handlingTier === 'uncontrollable') {
        platform.vibrateShort();
        this.spawnPackingPopup(
          suggestStrap ? '⚠ 货塔易晃易翻！可用防摔绑带稳塔' : `⚠ ${afterRig.handlingAdvice}`,
          px,
          py,
          '#DC2626',
          2.0
        );
      } else if (afterRig.handlingTier === 'unstable') {
        platform.vibrateShort();
        this.spawnPackingPopup(
          suggestStrap ? '⚠ 货塔偏晃！点防摔绑带可稳重心' : `⚠ ${afterRig.handlingAdvice}`,
          px,
          py,
          '#EA580C',
          1.9
        );
      } else if (terrainCheck.heightExceeded) {
        platform.vibrateShort();
        this.spawnPackingPopup(
          `🚧 超过路段限高${terrainCheck.clearanceHeight}格！用车斗/侧挂降高`,
          px,
          py,
          '#DC2626',
          1.9
        );
      } else if (terrainCheck.alleyWide && (parcel.w >= 3 || result.supportQuality === 'cantilever')) {
        platform.vibrateShort();
        this.spawnPackingPopup('🧱 偏宽！窄巷会刮墙，建议竖放', px, py, '#D97706', 1.85);
      } else if (afterAnalysis.buriedUrgentIds.length > prevAnalysis.buriedUrgentIds.length) {
        platform.vibrateShort();
        this.spawnPackingPopup('⏰ 急件被压底层！放顶层防超时', px, py, '#DC2626', 1.85);
      } else if (afterAnalysis.buriedStopOrderIds.length > prevAnalysis.buriedStopOrderIds.length) {
        this.spawnPackingPopup('📦 早站被压底！送货掏底会晃塔', px, py, '#D97706', 1.75);
      } else if (afterAnalysis.topHeavy && !prevAnalysis.topHeavy) {
        this.spawnPackingPopup('⚠️ 头重脚轻！重件放底更稳', px, py, '#D97706', 1.7);
      } else if (afterAnalysis.fanColdChain && !prevAnalysis.fanColdChain) {
        this.spawnPackingPopup('❄️ 风扇贴生鲜！保鲜时长×2', px, py, '#0284C7', 1.75);
      } else if (afterAnalysis.heavyBulldozer && !prevAnalysis.heavyBulldozer) {
        this.spawnPackingPopup('🚜 重装压路！可撞飞轻障碍', px, py, '#D97706', 1.75);
      } else if (afterAnalysis.synergyPairs > prevAnalysis.synergyPairs) {
        this.packing.lastSynergyFlash = 0.7;
        this.spawnPackingPopup(
          `⚡ 同色贴靠! 局内激活顺路氮气`,
          px,
          py,
          '#0284C7',
          1.65
        );
      } else if (afterAnalysis.topDownOrderBonus && !prevAnalysis.topDownOrderBonus) {
        this.spawnPackingPopup('✨ 顺路揭顶链！按站卸货加小费', px, py, '#15803D', 1.7);
      } else if (result.supportQuality === 'cantilever') {
        this.spawnPackingPopup('🎪 半格咬合！送达小费×1.5', px, py, '#D97706', 1.55);
      } else if (
        (parcel.urgency === 'express' || parcel.urgency === 'priority') &&
        !afterAnalysis.buriedUrgentIds.includes(parcel.id)
      ) {
        this.spawnPackingPopup('🚀 急件顶置！先发先送 +3s耐心', px, py, '#0284C7', 1.55);
      } else if (parcel.type === 'fragile' && afterAnalysis.crushedFragileCount === 0) {
        this.spawnPackingPopup('🛡️ 易碎护顶！局内解锁缓冲气囊', px, py, '#15803D', 1.6);
      } else if (afterAnalysis.heavyLowBonus && !prevAnalysis.heavyLowBonus) {
        this.spawnPackingPopup('⚓ 重物压底 · 重锚稳塔已激活!', px, py, '#0284C7', 1.55);
      } else if (afterStats.isFull && !prevStats.isFull) {
        this.spawnPackingPopup('✨ 满载加成已激活!', px, py, '#B45309', 1.55);
      }
      return true;
    }

    this.triggerBayMicroShake('error', 4.5);
    platform.vibrateShort();
    if (notifyFailure) {
      const bestX = this.packing.getBestTowerOffset(parcel);
      const { centerX, baseY, unit } = this.getTowerLayout();
      if (result.reason === 'UNSUPPORTED_OVERHANG') {
        if (bestX !== null) {
          const landY = this.packing.getTowerLandingY(parcel, bestX);
          const targetRect = {
            x: centerX + bestX * unit - (parcel.w * unit) / 2,
            y: baseY - (landY + parcel.h) * unit,
            w: parcel.w * unit,
            h: parcel.h * unit,
          };
          this.showGuide(`底部承重不足一半！可放绿框处`, {
            icon: '🧱',
            tone: 'blocked',
            target: targetRect,
            duration: 2.6,
          });
        } else {
          this.showNotice('底部承重不足！可先用小件垫平或调整位置');
        }
      } else if (result.reason === 'OUT_OF_HEIGHT') {
        this.showNotice(
          bestX !== null
            ? '这一列到顶啦，换到旁边的绿框空位'
            : '货塔到顶啦，点下方货箱卸下重排或直接出发'
        );
      } else {
        this.showNotice('超出货架宽度，往中间挪一点或点旋转');
      }
    }
    return false;
  }

  /** Step-gated tutorial overlay; implemented with the tutorial system. */
  private renderTutorialOverlay(_ctx: CanvasRenderingContext2D): void {
    // no-op until the guided steps are initialized
  }

  private renderPacking(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    this.packingUnbindStrapRect = null;
    const pk = this.getPackingLayout();
    const { w, h, cx, topPad } = pk;
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    ctx.fillStyle = 'rgba(74, 44, 24, 0.36)';
    ctx.fillRect(0, 0, w, h);
    this.renderDistrictAtmosphere(ctx, w, h);

    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    const cfg = PHASE_CONFIGS[this.phase];
    const effectiveColorBonus = cfg.colorBonusRate + district.colorBonusBoost;
    const stats = this.packing.computeTowerStats(effectiveColorBonus, cfg.fullLoadMoneyBonus);
    const towerH = this.packing.getTowerHeight();
    const limit = this.packing.towerHeightLimit;
    const analysis = this.packing.getTowerStrategyAnalysis();
    const comNorm = analysis.comNorm;
    const rigPhys = this.packing.getRigPhysicsBalance(this.getVehicleChassisMass(), undefined, this.strapBound);
    const showStrapGuide = this.isPackingShakyForStrap(rigPhys, analysis);

    ResourceManager.drawBackButton(ctx, pk.backRect.x, pk.backRect.y, pk.backRect.w);
    if (levelCfg.mechanics.strap && (this.strapBound || this.strapsRemaining > 0 || showStrapGuide)) {
      const strapLabel = this.strapBound
        ? `绑带稳塔×${this.strapsRemaining}`
        : showStrapGuide
          ? this.strapsRemaining > 0
            ? `绑带稳塔×${this.strapsRemaining}`
            : '▶ 领绑带稳塔'
          : `防摔绑带×${this.strapsRemaining}`;
      const sr = pk.strapRect;
      if (showStrapGuide) {
        const glow = platform.getReducedMotion() ? 0.75 : 0.45 + 0.55 * Math.sin(this.visualTime * 6.5);
        ctx.save();
        ctx.strokeStyle = `rgba(250, 204, 21, ${0.45 + 0.5 * glow})`;
        ctx.lineWidth = pk.lw(3.2);
        ctx.beginPath();
        ctx.roundRect(sr.x - pk.s(2.5), sr.y - pk.s(2.5), sr.w + pk.s(5), sr.h + pk.s(5), pk.s(15));
        ctx.stroke();
        ctx.restore();
      }
      ResourceManager.drawCandyButton(
        ctx,
        sr.x,
        sr.y,
        sr.w,
        sr.h,
        strapLabel,
        this.strapBound ? 'green' : showStrapGuide ? 'gold' : 'cream',
        pk.font(10.2, 8.2),
        false
      );
    }

    // Top ticket + timer only; the tower has its own summary strip.
    this.hudManager.renderPackingHUD(ctx, {
      packingTime: this.challengeMode ? this.packingTime : -1,
      freeCells: Math.max(0, limit - towerH),
      totalCells: limit,
      totalEstimate: stats.totalEstimate,
      synergyPairs: stats.synergyPairs,
      colorBonusRate: effectiveColorBonus,
      capacityLabel: '余高',
      showSummary: false,
      width: w,
      topPad,
    });

    // Tutorial hint is deferred until after the bay so it stays on top.
    const packingTip = this.getTutorialHint();

    // Tower summary strip with strategy & stability feedback
    const balColor =
      analysis.stabilityTier === 'danger'
        ? '#DC2626'
        : analysis.stabilityTier === 'caution'
          ? '#D97706'
          : '#15803D';
    const effectiveBalColor =
      rigPhys.handlingTier === 'uncontrollable'
        ? '#DC2626'
        : rigPhys.handlingTier === 'unstable'
          ? '#EA580C'
          : this.strapBound
            ? '#15803D'
            : balColor;
    const smr = pk.summaryRect;
    spriteManager.drawCelPanel(ctx, smr.x, smr.y, smr.w, smr.h, pk.s(12), '#FFFDF5', '#EADBC0', pk.lw(2.2));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = `bold ${pk.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const mountCount = stats.mountCount ?? 0;
    const mountTxt = mountCount > 0 ? `+挂${mountCount}` : '';
    const towerTxt = `容积 ${stats.usedVolumeUnits ?? 0}/${stats.rackVolumeUnits ?? 0}格${mountTxt} · `;
    ResourceManager.drawText(ctx, towerTxt, smr.x + pk.s(10), smr.y + smr.h * 0.34);
    const tw = ctx.measureText(towerTxt).width;
    ctx.fillStyle = effectiveBalColor;
    ctx.font = `bold ${pk.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const statusReadout =
      rigPhys.handlingTier === 'uncontrollable'
        ? `操控${rigPhys.handlingScore} · 易失控!`
        : rigPhys.cargoMass > 0
          ? `操控${rigPhys.handlingScore} · ${analysis.stabilityLabel}`
          : analysis.stabilityLabel;
    ResourceManager.drawText(
      ctx,
      statusReadout,
      smr.x + pk.s(10) + tw,
      smr.y + smr.h * 0.34,
      smr.w * 0.44
    );
    ctx.fillStyle = '#15803D';
    ctx.textAlign = 'right';
    ctx.font = `bold ${pk.font(11, 9.5)}px sans-serif`;
    ResourceManager.drawText(ctx, `预估 ¥${stats.totalEstimate}`, smr.x + smr.w - pk.s(10), smr.y + smr.h * 0.34);

    // Summary Balance Instrument ("平衡仪")
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#7C4A21';
    ctx.font = `bold ${pk.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const meterLabel = '平衡仪';
    const meterLabelX = smr.x + pk.s(10);
    const barY = smr.y + smr.h * 0.67;
    const barH = pk.s(7);
    ResourceManager.drawText(ctx, meterLabel, meterLabelX, barY + barH * 0.5);
    const meterLabelW = ctx.measureText(meterLabel).width + pk.s(5);
    const barX = meterLabelX + meterLabelW;
    const barW = Math.min(pk.s(98), smr.w * 0.28);
    ctx.fillStyle = 'rgba(74, 44, 24, 0.14)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, barH * 0.5);
    ctx.fill();
    // Safe center green zone (|comNorm| <= 0.34)
    ctx.fillStyle = 'rgba(22, 163, 74, 0.24)';
    ctx.fillRect(barX + barW * 0.33, barY, barW * 0.34, barH);
    ctx.fillStyle = balColor;
    ctx.beginPath();
    ctx.roundRect(barX + barW / 2 - 1, barY, 2, barH, 1);
    ctx.fill();
    const markerX = barX + barW / 2 + Math.max(-1, Math.min(1, comNorm)) * (barW / 2 - pk.s(5));
    ctx.fillStyle = balColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = pk.lw(1.3);
    ctx.beginPath();
    ctx.arc(markerX, barY + barH * 0.5, pk.s(4.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Right side of balance bar: buried urgent alert / fragile alert / active in-run tactical perks
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${pk.font(9, 7.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const terrainCheck = this.evaluatePackingTerrain();
    if (analysis.buriedUrgentIds.length > 0 && analysis.crushedFragileCount > 0) {
      ctx.fillStyle = '#DC2626';
      ResourceManager.drawText(
        ctx,
        `⚠️ 易碎被压 · ⏰ 急件压底易超时!`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (analysis.buriedUrgentIds.length > 0) {
      const buriedRank = analysis.buriedUrgentOrderRanks[analysis.buriedUrgentIds[0]] ?? 2;
      ctx.fillStyle = '#DC2626';
      ResourceManager.drawText(
        ctx,
        `⏰ 急件排第${buriedRank}单压底！放顶层防超时`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (analysis.crushedFragileCount > 0) {
      ctx.fillStyle = '#DC2626';
      ResourceManager.drawText(
        ctx,
        `⚠️ ${analysis.crushedFragileCount}件易碎被压！放顶层护气囊`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (rigPhys.handlingTier === 'uncontrollable') {
      ctx.fillStyle = '#DC2626';
      ResourceManager.drawText(
        ctx,
        `⚠ ${rigPhys.handlingLabel}`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (rigPhys.handlingTier === 'unstable') {
      ctx.fillStyle = '#EA580C';
      ResourceManager.drawText(
        ctx,
        `⚠ ${rigPhys.handlingLabel}`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (terrainCheck.heightExceeded) {
      ctx.fillStyle = '#DC2626';
      ResourceManager.drawText(
        ctx,
        `🚧 塔高${terrainCheck.towerHeight}>限高${terrainCheck.clearanceHeight}格！用车斗/侧挂降高`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (terrainCheck.alleyWide) {
      const wideWhy =
        terrainCheck.alleyReason === 'side'
          ? '侧挂'
          : terrainCheck.alleyReason === 'long'
            ? '横长件'
            : '悬挑';
      ctx.fillStyle = '#DC2626';
      ResourceManager.drawText(
        ctx,
        `🧱 ${wideWhy}偏宽！窄巷会刮墙，改竖叠/车斗`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (analysis.buriedStopOrderIds.length > 0 && levelCfg.level >= 5) {
      ctx.fillStyle = '#D97706';
      ResourceManager.drawText(
        ctx,
        `📦 ${analysis.buriedStopOrderIds.length}件早站压底！放顶层顺手揭顶`,
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (
      analysis.fanColdChain ||
      analysis.heavyBulldozer ||
      analysis.topDownOrderBonus ||
      analysis.synergyPairs > 0 ||
      analysis.protectedFragileCount > 0 ||
      analysis.urgentTopBonus ||
      analysis.cantileverCount > 0 ||
      analysis.heavyLowBonus ||
      (terrainCheck.hasTerrain && this.packing.placed.length + this.packing.mounts.length > 0)
    ) {
      ctx.fillStyle = '#15803D';
      const stratParts: string[] = [];
      if (terrainCheck.hasHeightBar && !terrainCheck.heightExceeded && this.packing.placed.length > 0) {
        stratParts.push(`🚧过杆稳`);
      }
      if (terrainCheck.hasNarrowAlley && !terrainCheck.alleyWide && this.packing.placed.length + this.packing.mounts.length > 0) {
        stratParts.push(`🧱穿巷稳`);
      }
      if (analysis.fanColdChain) stratParts.push('❄️风冷');
      if (analysis.heavyBulldozer) stratParts.push('🚜压路');
      if (analysis.topDownOrderBonus && levelCfg.level >= 5) stratParts.push('✨揭顶');
      if (analysis.synergyPairs > 0) stratParts.push(`⚡氮气×${analysis.synergyPairs}`);
      if (analysis.protectedFragileCount > 0) stratParts.push('🛡️气囊');
      if (analysis.urgentTopBonus && levelCfg.level > 4) stratParts.push('🚀急件+3s');
      if (analysis.cantileverCount > 0) stratParts.push('🎪×1.5');
      if (analysis.heavyLowBonus) stratParts.push('⚓重锚');
      ResourceManager.drawText(
        ctx,
        stratParts.slice(0, 3).join(' · '),
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    } else if (levelCfg.mechanics.strap) {
      if (this.strapBound) {
        ctx.fillStyle = '#15803D';
        ResourceManager.drawText(ctx, '🪢 抗撞稳塔 · 车速-7%', smr.x + smr.w - pk.s(10), barY + barH * 0.5);
      } else if (this.strapsRemaining > 0) {
        ctx.fillStyle = '#B45309';
        ResourceManager.drawText(ctx, `早站放顶揭顶 · 风扇贴生鲜保鲜×2`, smr.x + smr.w - pk.s(10), barY + barH * 0.5);
      } else {
        ctx.fillStyle = '#B45309';
        ResourceManager.drawText(
          ctx,
          '早站放顶揭顶 · 同色贴靠得氮气',
          smr.x + smr.w - pk.s(10),
          barY + barH * 0.5,
          smr.w - barW - pk.s(26)
        );
      }
    } else {
      ctx.fillStyle = '#B45309';
      ResourceManager.drawText(
        ctx,
        '同色贴靠得氮气 · 早站放顶先送',
        smr.x + smr.w - pk.s(10),
        barY + barH * 0.5,
        smr.w - barW - pk.s(26)
      );
    }

    // ---------- LOADING BAY (0.2s micro-shake entrance & tactile click feedback) ----------
    const { centerX, baseY, unit, platformW, towerTopY } = this.getTowerLayout();
    const towerSkin = this.getTowerSkin();
    const bayX = pk.stageLeft + pk.s(8);
    const bayW = pk.stageWidth - pk.s(16);
    const bayY = pk.stageTop;
    const bayH = pk.stageBottom - pk.stageTop;
    const bayR = pk.s(16);

    let bayShakeX = 0;
    let bayShakeY = 0;
    let bayScale = 1;
    if (this.bayShakeTimer > 0 && !platform.getReducedMotion()) {
      const p = this.bayShakeTimer / Math.max(0.001, this.bayShakeMax);
      const osc = Math.sin((1 - p) * Math.PI * 5);
      const amp = pk.s(this.bayShakeMag) * p * p;
      if (this.bayShakeMode === 'error') {
        bayShakeX = osc * amp;
      } else if (this.bayShakeMode === 'place') {
        bayShakeX = osc * amp * 0.4;
        bayShakeY = Math.abs(osc) * amp * 0.75;
      } else {
        bayShakeX = osc * amp * 0.7;
        bayShakeY = Math.cos((1 - p) * Math.PI * 4) * amp * 0.55;
        bayScale = 1 - 0.018 * p * Math.cos((1 - p) * Math.PI * 2);
      }
    }
    ctx.save();
    const bayPivotX = bayX + bayW * 0.5;
    const bayPivotY = bayY + bayH * 0.5;
    ctx.translate(bayPivotX + bayShakeX, bayPivotY + bayShakeY);
    if (bayScale !== 1) ctx.scale(bayScale, bayScale);
    ctx.translate(-bayPivotX, -bayPivotY);

    // Dedicated card that separates the cargo stage from the moving street backdrop.
    const handlingPulse = platform.getReducedMotion() ? 0.85 : 0.6 + 0.4 * Math.sin(this.visualTime * 6.5);
    const bayBorderCol =
      rigPhys.handlingTier === 'uncontrollable'
        ? `rgba(220, 38, 38, ${0.55 + 0.45 * handlingPulse})`
        : rigPhys.handlingTier === 'unstable'
          ? '#EA580C'
          : '#D9B98C';
    ctx.save();
    ctx.fillStyle = 'rgba(40, 22, 10, 0.20)';
    ctx.beginPath();
    ctx.roundRect(bayX + pk.s(2), bayY + pk.s(4), bayW, bayH, bayR);
    ctx.fill();
    ctx.fillStyle =
      rigPhys.handlingTier === 'uncontrollable'
        ? 'rgba(255, 245, 245, 0.97)'
        : 'rgba(255, 249, 235, 0.96)';
    ctx.strokeStyle = bayBorderCol;
    ctx.lineWidth = pk.lw(rigPhys.handlingTier === 'uncontrollable' ? 3 : 2.4);
    ctx.beginPath();
    ctx.roundRect(bayX, bayY, bayW, bayH, bayR);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle =
      rigPhys.handlingTier === 'uncontrollable'
        ? 'rgba(220, 38, 38, 0.22)'
        : 'rgba(146, 64, 14, 0.14)';
    ctx.lineWidth = pk.lw(1.2);
    ctx.setLineDash([pk.s(5), pk.s(5)]);
    ctx.beginPath();
    ctx.roundRect(
      bayX + pk.s(6),
      bayY + pk.s(6),
      bayW - pk.s(12),
      bayH - pk.s(12),
      Math.max(pk.s(4), bayR - pk.s(4))
    );
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Bay header: title, rack size, terrain clearance badge.
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7C4A21';
    ctx.font = `900 ${pk.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '装载台', bayX + pk.s(12), bayY + pk.s(13));
    ctx.fillStyle = '#B07A45';
    ctx.font = `bold ${pk.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `${this.packing.towerWidth}宽×${limit}高 · 半格对齐`,
      bayX + pk.s(56),
      bayY + pk.s(13),
      bayW - pk.s(178)
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = terrainCheck.heightExceeded || terrainCheck.alleyWide ? '#DC2626' : '#B91C1C';
    ctx.font = `900 ${pk.font(9.2, 8.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const bayRightTag =
      terrainCheck.hasHeightBar && terrainCheck.hasNarrowAlley
        ? `限高${terrainCheck.clearanceHeight}格 · 窄巷`
        : terrainCheck.hasHeightBar
          ? `路段限高 ${terrainCheck.clearanceHeight} 格`
          : terrainCheck.hasNarrowAlley
            ? `窄巷忌侧挂 · 顶${limit}格`
            : `限高 ${limit} 格`;
    ResourceManager.drawText(ctx, bayRightTag, bayX + bayW - pk.s(12), bayY + pk.s(13));

    // Pre-compute hovered parcel projection so warning bar and wing gauges preview live physics
    const gridX0 = centerX - platformW / 2;
    const cellTrayIdx =
      this.dragTrayIdx !== null ? this.dragTrayIdx : this.isDraggingParcel ? null : this.packing.selectedTrayIndex;
    const cellParcel = cellTrayIdx !== null ? this.packing.tray[cellTrayIdx] : null;
    let projectedRig: RigPhysicsBalance | null = null;
    let cellSnapX = 0;
    let cellPlaceCheck: ReturnType<PackingSystem['getTowerPlaceCheck']> | null = null;
    if (cellParcel) {
      cellSnapX = this.getPreviewTowerX(cellParcel, centerX);
      cellPlaceCheck = this.packing.getTowerPlaceCheck(cellParcel, cellSnapX);
      if (cellPlaceCheck.fits) {
        projectedRig = this.packing.getRigPhysicsBalance(
          this.getVehicleChassisMass(),
          {
            parcel: cellParcel,
            x: cellSnapX,
            y: cellPlaceCheck.landingY,
          },
          this.strapBound
        );
      }
    }

    // Live Chassis Tilt & Handling Difficulty Warning Strip (dedicated row below bay header, zero overlap)
    // Also hosts the contextual wobble-triggered Strap / IAA CTA when the tower is shaking!
    {
      const warnBarX = bayX + pk.s(10);
      const warnBarY = bayY + pk.s(23);
      const warnBarW = bayW - pk.s(20);
      const warnBarH = pk.s(19);
      const liveDeg = Math.round(((this.packingChassisTilt * 180) / Math.PI) * 10) / 10;
      const absDeg = Math.abs(liveDeg);
      const tiltDirTxt =
        absDeg < 0.6 ? '底盘水平 0°' : `${liveDeg < 0 ? '左倾' : '右倾'} ${absDeg.toFixed(1)}°`;
      const warnLevel = rigPhys.handlingWarningLevel;
      const bgCol =
        warnLevel === 'critical'
          ? `rgba(220, 38, 38, ${0.14 + 0.08 * handlingPulse})`
          : warnLevel === 'high'
            ? 'rgba(234, 88, 12, 0.13)'
            : this.strapBound && rigPhys.cargoMass > 0
              ? 'rgba(22, 163, 74, 0.12)'
              : warnLevel === 'mild'
                ? 'rgba(217, 119, 6, 0.11)'
                : rigPhys.cargoMass > 0
                  ? 'rgba(22, 163, 74, 0.11)'
                  : 'rgba(146, 64, 14, 0.07)';
      const borderCol =
        warnLevel === 'critical'
          ? '#DC2626'
          : warnLevel === 'high'
            ? '#EA580C'
            : this.strapBound && rigPhys.cargoMass > 0
              ? '#16A34A'
              : warnLevel === 'mild'
                ? '#D97706'
                : rigPhys.cargoMass > 0
                  ? '#16A34A'
                  : 'rgba(146, 64, 14, 0.24)';
      const pillBg =
        warnLevel === 'critical'
          ? '#DC2626'
          : warnLevel === 'high'
            ? '#EA580C'
            : this.strapBound && rigPhys.cargoMass > 0
              ? '#15803D'
              : warnLevel === 'mild'
                ? '#D97706'
                : rigPhys.cargoMass > 0
                  ? '#15803D'
                  : '#8C6239';
      const txtCol =
        warnLevel === 'critical'
          ? '#B91C1C'
          : warnLevel === 'high'
            ? '#C2410C'
            : this.strapBound && rigPhys.cargoMass > 0
              ? '#166534'
              : warnLevel === 'mild'
                ? '#92400E'
                : rigPhys.cargoMass > 0
                  ? '#166534'
                  : '#7C4A21';

      ctx.save();
      ctx.fillStyle = bgCol;
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = pk.lw(warnLevel === 'critical' ? 1.6 : 1.1);
      ctx.beginPath();
      ctx.roundRect(warnBarX, warnBarY, warnBarW, warnBarH, pk.s(6));
      ctx.fill();
      ctx.stroke();

      const pillW = pk.s(60);
      ctx.fillStyle = pillBg;
      ctx.beginPath();
      ctx.roundRect(warnBarX + pk.s(2.5), warnBarY + pk.s(2.5), pillW, warnBarH - pk.s(5), pk.s(4));
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `900 ${pk.font(7.5, 6.6)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, tiltDirTxt, warnBarX + pk.s(2.5) + pillW * 0.5, warnBarY + warnBarH * 0.52, pillW - pk.s(4));

      let rightPad = pk.s(14);
      if (this.strapBound && rigPhys.cargoMass > 0.001) {
        const unbindW = pk.s(50);
        const unbindH = warnBarH - pk.s(4);
        const unbindX = warnBarX + warnBarW - unbindW - pk.s(2.5);
        const unbindY = warnBarY + pk.s(2);
        this.packingUnbindStrapRect = { x: unbindX, y: unbindY, w: unbindW, h: unbindH };
        ctx.fillStyle = 'rgba(255, 253, 245, 0.96)';
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = pk.lw(1.1);
        ctx.beginPath();
        ctx.roundRect(unbindX, unbindY, unbindW, unbindH, pk.s(4));
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#B45309';
        ctx.font = `bold ${pk.font(7.6, 6.6)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '解除绑带', unbindX + unbindW * 0.5, unbindY + unbindH * 0.53, unbindW - pk.s(4));
        rightPad = unbindW + pk.s(14);
      }

      const warnMsg =
        rigPhys.cargoMass <= 0.001
          ? '放货至货架/车斗，实时演算底盘重心与操控难度'
          : showStrapGuide
            ? warnLevel === 'critical'
              ? '⚠ 货塔剧晃易翻！请点右上角用防摔绑带稳重心'
              : '⚠ 货塔偏晃易甩 · 点右上角防摔绑带可稳塔'
            : this.strapBound && (warnLevel === 'none' || warnLevel === 'mild')
              ? `✓ 已绑防摔绑带 · 晃动大降，操控${rigPhys.handlingScore}`
              : warnLevel === 'critical'
                ? `⚠ 高危预警 · ${rigPhys.handlingAdvice}`
                : warnLevel === 'high'
                  ? `⚠ 操控变难 · ${rigPhys.handlingAdvice}`
                  : warnLevel === 'mild'
                    ? `▲ ${rigPhys.handlingAdvice} · 操控${rigPhys.handlingScore}`
                    : `✓ 配重稳健 · 操控评分 ${rigPhys.handlingScore} · 转向顺滑`;
      ctx.fillStyle = txtCol;
      ctx.font = `bold ${pk.font(8.1, 7.1)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(
        ctx,
        warnMsg,
        warnBarX + pillW + pk.s(7),
        warnBarY + warnBarH * 0.52,
        Math.max(pk.s(40), warnBarW - pillW - rightPad)
      );
      ctx.restore();
    }

    const wingCardW = Math.min(pk.s(76), Math.max(pk.s(62), (bayW - platformW) * 0.45));
    const wingBelowGaugeY = bayY + pk.s(77);

    // Live spring-damped chassis tilt angle & vertical suspension sag
    const tiltShiver =
      rigPhys.handlingTier === 'uncontrollable' && !platform.getReducedMotion()
        ? Math.sin(this.visualTime * 26) * 0.0045
        : 0;
    const chassisTilt = this.packingChassisTilt + tiltShiver;
    const chassisSinkPx = this.packingChassisSink * pk.s(5.5);
    const cosTilt = Math.cos(chassisTilt);
    const sinTilt = Math.sin(chassisTilt);
    const toTiltedRigPoint = (lx: number, ly: number): { x: number; y: number } => {
      const dx = lx - centerX;
      const dy = ly - baseY;
      return {
        x: centerX + dx * cosTilt - dy * sinTilt,
        y: baseY + chassisSinkPx + dx * sinTilt + dy * cosTilt,
      };
    };

    // Light-terrain build-check visual guide lines inside the Loading Bay (world space):
    // 1) Height-Bar clearance line (路段限高线) when route has height_bar
    if (terrainCheck.hasHeightBar && terrainCheck.clearanceHeight < limit) {
      const clearY = baseY - terrainCheck.clearanceHeight * unit;
      const exceeded = terrainCheck.heightExceeded;
      const pulse = platform.getReducedMotion() ? 0.85 : 0.65 + 0.35 * Math.sin(this.visualTime * 7);
      ctx.save();
      ctx.fillStyle = exceeded ? `rgba(220, 38, 38, ${0.12 * pulse})` : 'rgba(245, 158, 11, 0.075)';
      ctx.fillRect(gridX0, towerTopY, platformW, Math.max(0, clearY - towerTopY));

      ctx.strokeStyle = exceeded ? `rgba(220, 38, 38, ${0.95 * pulse})` : '#D97706';
      ctx.lineWidth = pk.lw(2.4);
      ctx.setLineDash([pk.s(6), pk.s(4)]);
      ctx.beginPath();
      ctx.moveTo(gridX0 - pk.s(10), clearY);
      ctx.lineTo(gridX0 + platformW + pk.s(10), clearY);
      ctx.stroke();
      ctx.setLineDash([]);

      const tagTxt = exceeded
        ? `超限 ${terrainCheck.towerHeight}/${terrainCheck.clearanceHeight}`
        : `限高${terrainCheck.clearanceHeight}格 ✓`;
      const tagW = wingCardW;
      const tagH = pk.s(16);
      const tagX = bayX + bayW - tagW - pk.s(10);
      const tagY = Math.max(wingBelowGaugeY, Math.min(baseY - tagH - pk.s(6), clearY - tagH * 0.5));
      ctx.fillStyle = exceeded ? '#DC2626' : '#FEF3C7';
      ctx.strokeStyle = exceeded ? '#7F1D1D' : '#D97706';
      ctx.lineWidth = pk.lw(1.3);
      ctx.beginPath();
      ctx.roundRect(tagX, tagY, tagW, tagH, pk.s(5));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = exceeded ? '#FFFFFF' : '#92400E';
      ctx.font = `bold ${pk.font(7.6, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, tagTxt, tagX + tagW * 0.5, tagY + tagH * 0.52, tagW - pk.s(6));
      ctx.restore();
    }

    // 2) Narrow-Alley lateral envelope guide lines (窄巷宽限线) when route has narrow_alley
    if (terrainCheck.hasNarrowAlley) {
      const alleyWarn = terrainCheck.alleyWide;
      const wallL = gridX0 - pk.s(5);
      const wallR = gridX0 + platformW + pk.s(5);
      ctx.save();
      ctx.strokeStyle = alleyWarn ? 'rgba(220, 38, 38, 0.85)' : 'rgba(180, 83, 9, 0.55)';
      ctx.lineWidth = pk.lw(2);
      ctx.setLineDash([pk.s(4), pk.s(4)]);
      ctx.beginPath();
      ctx.moveTo(wallL, towerTopY);
      ctx.lineTo(wallL, baseY);
      ctx.moveTo(wallR, towerTopY);
      ctx.lineTo(wallR, baseY);
      ctx.stroke();
      ctx.setLineDash([]);

      const aTagW = wingCardW;
      const aTagH = pk.s(16);
      const aTagX = bayX + pk.s(10);
      const aTagY = wingBelowGaugeY;
      ctx.fillStyle = alleyWarn ? '#DC2626' : '#FEF3C7';
      ctx.strokeStyle = alleyWarn ? '#7F1D1D' : '#B45309';
      ctx.lineWidth = pk.lw(1.2);
      ctx.beginPath();
      ctx.roundRect(aTagX, aTagY, aTagW, aTagH, pk.s(5));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = alleyWarn ? '#FFFFFF' : '#92400E';
      ctx.font = `bold ${pk.font(7.4, 6.6)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(
        ctx,
        alleyWarn ? '超宽刮墙!' : '窄巷忌侧挂',
        aTagX + aTagW * 0.5,
        aTagY + aTagH * 0.52,
        aTagW - pk.s(6)
      );
      ctx.restore();
    }

    // Safe Rollover Stability Cone + Vertical Center Datum + Ground Horizontal Level Line (world space)
    const groundLineY = baseY + pk.s(11);
    {
      const coneBotHalf = platformW * 0.44;
      const coneTopHalf = platformW * 0.16;
      const isDanger = rigPhys.handlingTier === 'uncontrollable' || rigPhys.handlingTier === 'unstable';
      ctx.save();
      ctx.fillStyle = isDanger ? 'rgba(239, 68, 68, 0.06)' : 'rgba(22, 163, 74, 0.075)';
      ctx.beginPath();
      ctx.moveTo(centerX - coneBotHalf, baseY);
      ctx.lineTo(centerX - coneTopHalf, towerTopY);
      ctx.lineTo(centerX + coneTopHalf, towerTopY);
      ctx.lineTo(centerX + coneBotHalf, baseY);
      ctx.closePath();
      ctx.fill();

      ctx.setLineDash([pk.s(4), pk.s(4)]);
      ctx.lineWidth = pk.lw(1.4);
      ctx.strokeStyle = rigPhys.rightTurnLoad >= 0.72 ? 'rgba(220, 38, 38, 0.72)' : 'rgba(22, 163, 74, 0.34)';
      ctx.beginPath();
      ctx.moveTo(centerX - coneBotHalf, baseY);
      ctx.lineTo(centerX - coneTopHalf, towerTopY);
      ctx.stroke();

      ctx.strokeStyle = rigPhys.leftTurnLoad >= 0.72 ? 'rgba(220, 38, 38, 0.72)' : 'rgba(22, 163, 74, 0.34)';
      ctx.beginPath();
      ctx.moveTo(centerX + coneBotHalf, baseY);
      ctx.lineTo(centerX + coneTopHalf, towerTopY);
      ctx.stroke();

      // Vertical Center Datum Axis (中轴基准线)
      ctx.strokeStyle = 'rgba(2, 132, 199, 0.38)';
      ctx.lineWidth = pk.lw(1.3);
      ctx.setLineDash([pk.s(5), pk.s(4)]);
      ctx.beginPath();
      ctx.moveTo(centerX, towerTopY - pk.s(3));
      ctx.lineTo(centerX, groundLineY);
      ctx.stroke();

      // Fixed Horizontal Ground / Axle Level Reference Line (so chassis tilt angle is immediately visible)
      ctx.strokeStyle = 'rgba(120, 74, 33, 0.38)';
      ctx.lineWidth = pk.lw(1.4);
      ctx.setLineDash([pk.s(4), pk.s(3)]);
      ctx.beginPath();
      ctx.moveTo(bayX + pk.s(18), groundLineY);
      ctx.lineTo(bayX + bayW - pk.s(18), groundLineY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Ground contact shadow + grounded tires + animated coil-spring suspension struts (connecting wheels to tilted chassis)
    const packVeh = this.getCurrentVehicle();
    const isPackTruck = packVeh.vehicleClass === 'truck';
    const isPackTrike = packVeh.vehicleClass === 'trike';
    const isPackFlagship = packVeh.id === 'v6';
    const wheelXs = isPackTruck
      ? [
          centerX - platformW / 2 - pk.s(4),
          centerX - platformW / 2 + pk.s(10),
          centerX + platformW / 2 - pk.s(10),
          centerX + platformW / 2 + pk.s(4),
        ]
      : [centerX - platformW / 2 + pk.s(4), centerX + platformW / 2 - pk.s(4)];

    // Ground shadow shifts slightly toward the leaning side
    ctx.save();
    ctx.fillStyle = 'rgba(74, 44, 24, 0.24)';
    ctx.beginPath();
    ctx.ellipse(
      centerX + chassisTilt * pk.s(34),
      groundLineY + pk.s(1),
      platformW / 2 + pk.s(26),
      pk.s(6.5),
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Animated left & right coil-spring suspension struts between axle and tilted deck underside
    const drawSuspensionStrut = (strutLocalX: number, compression: number) => {
      const topPt = toTiltedRigPoint(strutLocalX, baseY - pk.s(1));
      const botX = strutLocalX;
      const botY = baseY + pk.s(6);
      const springCol =
        compression >= 0.88 ? '#DC2626' : compression >= 0.52 ? '#D97706' : '#64748B';

      // Inner hydraulic damper piston rod
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = pk.lw(2.2);
      ctx.beginPath();
      ctx.moveTo(botX, botY);
      ctx.lineTo(topPt.x, topPt.y);
      ctx.stroke();

      // Coiled spring zigzag
      const coils = 4;
      const coilW = pk.s(4.6);
      const dx = topPt.x - botX;
      const dy = topPt.y - botY;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = -dy / len;
      const ny = dx / len;
      ctx.strokeStyle = springCol;
      ctx.lineWidth = pk.lw(compression >= 0.88 ? 2.1 : 1.7);
      ctx.beginPath();
      ctx.moveTo(botX, botY);
      for (let i = 1; i <= coils * 2 - 1; i++) {
        const t = i / (coils * 2);
        const side = i % 2 === 1 ? 1 : -1;
        ctx.lineTo(botX + dx * t + nx * coilW * side, botY + dy * t + ny * coilW * side);
      }
      ctx.lineTo(topPt.x, topPt.y);
      ctx.stroke();

      // Red overload stress highlight when strut is bottomed out
      if (compression >= 0.88) {
        ctx.strokeStyle = `rgba(220, 38, 38, ${0.45 + 0.45 * handlingPulse})`;
        ctx.lineWidth = pk.lw(1.5);
        ctx.beginPath();
        ctx.arc(topPt.x, (topPt.y + botY) * 0.5, pk.s(7.5), 0, Math.PI * 2);
        ctx.stroke();
      }
    };
    drawSuspensionStrut(centerX - platformW * 0.42, this.packingSuspLeft);
    drawSuspensionStrut(centerX + platformW * 0.42, this.packingSuspRight);

    // Grounded wheels (heavy side squishes slightly against the road; opposite side lightens)
    const wheelR = pk.s(7.5);
    wheelXs.forEach((wx) => {
      const isLeftWheel = wx < centerX;
      const comp = isLeftWheel ? this.packingSuspLeft : this.packingSuspRight;
      const oppComp = isLeftWheel ? this.packingSuspRight : this.packingSuspLeft;
      const squish = Math.min(0.18, Math.max(0, comp - 0.35) * 0.17);
      const unloadLift = oppComp > 0.85 && comp < 0.18 ? pk.s(2.0) : 0;
      const wy = groundLineY - wheelR * (1 - squish) - unloadLift;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.scale(1 + squish * 0.55, 1 - squish);
      ctx.fillStyle = '#2B2B2B';
      ctx.strokeStyle = comp >= 0.88 ? '#DC2626' : INK;
      ctx.lineWidth = pk.lw(comp >= 0.88 ? 2.2 : 1.9);
      ctx.beginPath();
      ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#94A3B8';
      ctx.beginPath();
      ctx.arc(0, 0, pk.s(2.8), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
    ctx.restore();

    // ---------- SPRUNG CHASSIS + CARGO BED + RACK + TOWER (rotates smoothly with live CoM tilt!) ----------
    ctx.save();
    ctx.translate(centerX, baseY + chassisSinkPx);
    ctx.rotate(chassisTilt);
    ctx.translate(-centerX, -baseY);

    // Unit grid + subtle half-grid alignment ticks along the base edge.
    for (let c = 0; c < this.packing.towerWidth; c++) {
      for (let r = 0; r < limit; r++) {
        const gx = gridX0 + c * unit;
        const gy = baseY - (r + 1) * unit;
        ctx.fillStyle = (c + r) % 2 === 0 ? 'rgba(146, 64, 14, 0.075)' : 'rgba(146, 64, 14, 0.13)';
        ctx.strokeStyle = 'rgba(146, 64, 14, 0.22)';
        ctx.lineWidth = pk.lw(1);
        ctx.beginPath();
        ctx.roundRect(gx + pk.s(1.5), gy + pk.s(1.5), unit - pk.s(3), unit - pk.s(3), pk.s(4));
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(146, 64, 14, 0.35)';
      ctx.beginPath();
      ctx.arc(gridX0 + (c + 0.5) * unit, baseY - pk.s(3), pk.s(1.6), 0, Math.PI * 2);
      ctx.fill();
    }

    // Selected parcel: show all valid slots + exact half-grid aligned target footprint + ghost CoM preview.
    if (cellParcel && cellPlaceCheck) {
      const validOffsets = this.packing.getValidTowerOffsets(cellParcel);
      const snapX = cellSnapX;
      const fits = cellPlaceCheck.fits;
      const landY = cellPlaceCheck.landingY;
      const isCantilever = fits && cellPlaceCheck.supportQuality === 'cantilever';

      if (validOffsets.length > 0) {
        ctx.save();
        ctx.setLineDash([pk.s(4), pk.s(4)]);
        ctx.lineWidth = pk.lw(1.5);
        for (const vx of validOffsets) {
          if (Math.abs(vx - snapX) < 0.05) continue;
          const vCheck = this.packing.getTowerPlaceCheck(cellParcel, vx);
          ctx.strokeStyle =
            vCheck.supportQuality === 'cantilever'
              ? 'rgba(217, 119, 6, 0.34)'
              : 'rgba(22, 163, 74, 0.42)';
          const vpx = centerX + vx * unit - (cellParcel.w * unit) / 2 + pk.s(2);
          const vpy = baseY - (vCheck.landingY + cellParcel.h) * unit + pk.s(2);
          ctx.beginPath();
          ctx.roundRect(vpx, vpy, cellParcel.w * unit - pk.s(4), cellParcel.h * unit - pk.s(4), pk.s(6));
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      }

      const leftColFloat = this.packing.towerWidth / 2 + snapX - cellParcel.w / 2;
      ctx.save();
      for (let c = 0; c < cellParcel.w; c++) {
        const colPos = leftColFloat + c;
        if (colPos < -0.001 || colPos + 1 > this.packing.towerWidth + 0.001) continue;
        for (let r = 0; r < cellParcel.h; r++) {
          if (landY + r >= limit) continue;
          const gx = gridX0 + colPos * unit;
          const gy = baseY - (landY + r + 1) * unit;
          ctx.fillStyle = !fits
            ? 'rgba(220, 38, 38, 0.24)'
            : isCantilever
              ? 'rgba(245, 158, 11, 0.24)'
              : 'rgba(22, 163, 74, 0.24)';
          ctx.strokeStyle = !fits
            ? 'rgba(220, 38, 38, 0.9)'
            : isCantilever
              ? 'rgba(217, 119, 6, 0.92)'
              : 'rgba(22, 163, 74, 0.92)';
          ctx.lineWidth = pk.lw(2.2);
          ctx.beginPath();
          ctx.roundRect(gx + pk.s(1.5), gy + pk.s(1.5), unit - pk.s(3), unit - pk.s(3), pk.s(5));
          ctx.fill();
          ctx.stroke();
        }
      }
      if (fits) {
        const ghostProf = getParcelMassProfile(cellParcel);
        const gComX = centerX + (snapX + ghostProf.dx) * unit;
        const gComY = baseY - (landY + cellParcel.h * 0.5 + ghostProf.dy) * unit;
        ctx.fillStyle = ghostProf.dotColor;
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = pk.lw(1.5);
        ctx.beginPath();
        ctx.arc(gComX, gComY, pk.s(4.2), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Height-limit beam with hazard ticks on rack top
    ctx.save();
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)';
    ctx.lineWidth = pk.lw(2.6);
    ctx.beginPath();
    ctx.moveTo(gridX0 - pk.s(8), towerTopY);
    ctx.lineTo(gridX0 + platformW + pk.s(8), towerTopY);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.30)';
    ctx.lineWidth = pk.lw(1.4);
    for (let hx = gridX0 - pk.s(2); hx < gridX0 + platformW + pk.s(4); hx += pk.s(11)) {
      ctx.beginPath();
      ctx.moveTo(hx, towerTopY - pk.s(6));
      ctx.lineTo(hx + pk.s(5), towerTopY - pk.s(2));
      ctx.stroke();
    }
    ctx.restore();

    // Platform / vehicle rear & cargo bed body (sprung mass, leans dynamically with CoM!)
    if (isPackTruck) {
      ctx.fillStyle = '#FFFDF2';
      ctx.strokeStyle = INK;
      ctx.lineWidth = pk.lw(2);
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(42), baseY - pk.s(48), pk.s(84), pk.s(36), pk.s(8));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#BAE6FD';
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(26), baseY - pk.s(42), pk.s(52), pk.s(15), pk.s(4));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = packVeh.color;
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(48), baseY - pk.s(26), pk.s(96), pk.s(22), pk.s(6));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = packVeh.accentColor;
      ctx.fillRect(centerX - pk.s(45), baseY - pk.s(16), pk.s(90), pk.s(4));

      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(44), baseY - pk.s(12), pk.s(12), pk.s(6), pk.s(2));
      ctx.roundRect(centerX + pk.s(32), baseY - pk.s(12), pk.s(12), pk.s(6), pk.s(2));
      ctx.fill();
      ctx.stroke();
    } else if (isPackTrike) {
      ctx.fillStyle = packVeh.color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = pk.lw(2);
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(40), baseY - pk.s(28), pk.s(80), pk.s(22), pk.s(6));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = packVeh.accentColor;
      ctx.fillRect(centerX - pk.s(38), baseY - pk.s(26), pk.s(76), pk.s(5));

      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(centerX - pk.s(30), baseY - pk.s(12), pk.s(4), 0, Math.PI * 2);
      ctx.arc(centerX + pk.s(30), baseY - pk.s(12), pk.s(4), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(120, 53, 15, 0.35)';
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(36), baseY - pk.s(22), pk.s(72), pk.s(18), pk.s(9));
      ctx.fill();
      ctx.fillStyle = packVeh.color;
      ctx.beginPath();
      ctx.roundRect(centerX - pk.s(28), baseY - pk.s(32), pk.s(56), pk.s(14), pk.s(7));
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = pk.lw(1.8);
      ctx.stroke();

      ctx.fillStyle = packVeh.accentColor;
      ctx.fillRect(centerX - pk.s(22), baseY - pk.s(30), pk.s(44), pk.s(4));

      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(centerX, baseY - pk.s(14), pk.s(5), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const plateLabel = isPackTruck
      ? '货车05'
      : isPackTrike
        ? '三轮04'
        : isPackFlagship
          ? '★15联名'
          : `快递0${packVeh.id.replace('v', '')}`;
    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = pk.lw(1.6);
    ctx.fillRect(centerX - pk.s(18), baseY - pk.s(4), pk.s(36), pk.s(10));
    ctx.strokeRect(centerX - pk.s(18), baseY - pk.s(4), pk.s(36), pk.s(10));
    ctx.fillStyle = INK;
    ctx.font = `bold ${pk.font(7.5)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, plateLabel, centerX, baseY + pk.s(1));

    // Sprung chassis platform deck beam
    ctx.fillStyle = towerSkin.platformColor;
    ctx.strokeStyle = rigPhys.handlingTier === 'uncontrollable' ? '#DC2626' : INK;
    ctx.lineWidth = pk.lw(2.4);
    ctx.beginPath();
    ctx.roundRect(centerX - platformW / 2 - pk.s(12), baseY - pk.s(10), platformW + pk.s(24), pk.s(14), pk.s(6));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = towerSkin.topColor;
    ctx.fillRect(centerX - platformW / 2 - pk.s(8), baseY - pk.s(7), platformW + pk.s(16), pk.s(4));

    // Cosmetic rack pennant — clamped cleanly below bay header & right wing gauge card
    const flagX = centerX + platformW / 2 + pk.s(10);
    const flagMinY = Math.max(towerTopY + pk.s(4), bayY + pk.s(80));
    const flagY = Math.max(flagMinY, baseY - this.packing.getTowerHeight() * unit - pk.s(14));
    const maxFlagW = Math.max(pk.s(9), Math.min(pk.s(16), bayX + bayW - wingCardW - pk.s(16) - flagX));
    ctx.strokeStyle = INK;
    ctx.lineWidth = pk.lw(1.8);
    ctx.beginPath();
    ctx.moveTo(flagX, baseY - pk.s(2));
    ctx.lineTo(flagX, flagY);
    ctx.stroke();
    ctx.fillStyle = towerSkin.accentColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = pk.lw(1.3);
    ctx.beginPath();
    ctx.moveTo(flagX, flagY);
    ctx.lineTo(flagX + maxFlagW, flagY + pk.s(4.5));
    ctx.lineTo(flagX, flagY + pk.s(11));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Visual Mount Cargo on Loading Bay (moves with tilted chassis!)
    const bayMounts = this.packing.mounts;
    const packBox = this.getCurrentBox();
    // Side rail brackets (subtle when empty, strapped parcel when mounted)
    if (this.currentLevel > 4 && packBox.sideSlots > 0) {
      for (let si = 0; si < Math.min(2, packBox.sideSlots); si++) {
        const isLeft = si % 2 === 0;
        const slotId = isLeft ? 'side_left_1' : 'side_right_1';
        const mounted = bayMounts.find((m) => m.slotId === slotId);
        const railEdgeX = isLeft ? gridX0 - pk.s(10) : gridX0 + platformW + pk.s(10);
        const railW = pk.s(22);
        const railH = Math.min(pk.s(72), unit * 2.2);
        const railX = isLeft ? railEdgeX - railW : railEdgeX;
        const railY = baseY - railH - pk.s(12);
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = pk.lw(2.2);
        ctx.beginPath();
        ctx.moveTo(isLeft ? gridX0 : gridX0 + platformW, railY + pk.s(14));
        ctx.lineTo(railEdgeX, railY + pk.s(14));
        ctx.moveTo(isLeft ? gridX0 : gridX0 + platformW, railY + railH - pk.s(14));
        ctx.lineTo(railEdgeX, railY + railH - pk.s(14));
        ctx.stroke();
        if (mounted) {
          ResourceManager.drawParcelArt(ctx, railX, railY, railW, railH, mounted.parcel, false, false, 'happy');
          ctx.strokeStyle = '#92400E';
          ctx.lineWidth = pk.lw(2.4);
          ctx.beginPath();
          ctx.moveTo(railX - pk.s(2), railY + railH * 0.28);
          ctx.lineTo(railX + railW + pk.s(2), railY + railH * 0.28);
          ctx.moveTo(railX - pk.s(2), railY + railH * 0.72);
          ctx.lineTo(railX + railW + pk.s(2), railY + railH * 0.72);
          ctx.stroke();
          ctx.fillStyle = '#92400E';
          ctx.font = `bold ${pk.font(7.5, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawText(ctx, isLeft ? '左侧挂' : '右侧挂', railX + railW * 0.5, railY - pk.s(7));
        } else {
          ctx.save();
          ctx.strokeStyle = 'rgba(146, 64, 14, 0.35)';
          ctx.lineWidth = pk.lw(1.3);
          ctx.setLineDash([pk.s(3), pk.s(3)]);
          ctx.beginPath();
          ctx.roundRect(railX, railY, railW, railH, pk.s(5));
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }
      }
    }
    // Cargo bed visual slots on trike/truck wings (strictly bound by slotId bed_1/bed_2/bed_3/bed_4!)
    if (this.currentLevel > 4 && packVeh.bedCapacity > 0) {
      const wingW = pk.s(26);
      const wingH = pk.s(24);
      for (let bi = 0; bi < packVeh.bedCapacity; bi++) {
        const isLeft = bi % 2 === 0;
        const row = Math.floor(bi / 2);
        const sideOffset = (isLeft ? -1 : 1) * (platformW * 0.5 + pk.s(24) + (row > 0 ? pk.s(28) : 0));
        const bx = centerX + sideOffset - wingW * 0.5;
        const by = baseY - wingH - pk.s(6);
        const slotId = `bed_${bi + 1}`;
        const m = bayMounts.find((item) => item.slotId === slotId);
        if (m) {
          ctx.fillStyle = packVeh.color;
          ctx.strokeStyle = INK;
          ctx.lineWidth = pk.lw(1.6);
          ctx.beginPath();
          ctx.roundRect(bx - pk.s(3), by + wingH - pk.s(8), wingW + pk.s(6), pk.s(11), pk.s(3));
          ctx.fill();
          ctx.stroke();
          ResourceManager.drawParcelArt(ctx, bx, by, wingW, wingH, m.parcel, false, false, 'happy');
          // Show parcel weight dot inside bed pocket so player sees heavy ballast placement
          const bedProf = getParcelMassProfile(m.parcel);
          ctx.fillStyle = bedProf.dotColor;
          ctx.strokeStyle = '#FFFDF5';
          ctx.lineWidth = pk.lw(1.2);
          ctx.beginPath();
          ctx.arc(bx + wingW * 0.5, by + wingH * 0.5, pk.s(3.2), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#92400E';
          ctx.font = `bold ${pk.font(7.2, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawText(ctx, `${isLeft ? '左' : '右'}斗${bi + 1}`, bx + wingW * 0.5, by - pk.s(6));
        } else {
          ctx.save();
          ctx.strokeStyle = 'rgba(146, 64, 14, 0.35)';
          ctx.lineWidth = pk.lw(1.3);
          ctx.setLineDash([pk.s(3), pk.s(3)]);
          ctx.beginPath();
          ctx.roundRect(bx, by + pk.s(4), wingW, wingH - pk.s(4), pk.s(5));
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(146, 64, 14, 0.45)';
          ctx.font = `bold ${pk.font(6.8, 6.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawText(ctx, isLeft ? '左斗' : '右斗', bx + wingW * 0.5, by + pk.s(4) + (wingH - pk.s(4)) * 0.52);
          ctx.restore();
        }
      }
    }
    // Front handlebar hook visuals on scooter
    if (this.currentLevel > 4 && packVeh.frontSlots > 0) {
      const hookMounts = bayMounts.filter((m) => m.kind === 'front_hook');
      hookMounts.forEach((hm, hi) => {
        const hx = centerX - platformW * 0.5 - pk.s(32) - hi * pk.s(24);
        const hy = baseY - pk.s(28);
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = pk.lw(1.8);
        ctx.beginPath();
        ctx.moveTo(hx + pk.s(10), hy - pk.s(7));
        ctx.lineTo(hx + pk.s(10), hy);
        ctx.stroke();
        ResourceManager.drawParcelArt(ctx, hx, hy, pk.s(20), pk.s(20), hm.parcel, false, false, 'happy');
        ctx.fillStyle = '#0369A1';
        ctx.font = `bold ${pk.font(7, 6.3)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '车头', hx + pk.s(10), hy - pk.s(12));
      });
    }

    // Placed parcels, bottom -> top (with 0.2s squash & settle animation on placement)
    this.packing.placed.forEach((item, idx) => {
      if (this.isDraggingParcel && this.dragPlacedIdx === idx) return;
      const r = this.getTowerParcelRect(item);
      const isCrushedFragile =
        item.parcel.type === 'fragile' && analysis.crushedFragileIds.includes(item.parcel.id);
      const placeAnim = this.parcelPlaceAnims.get(item.parcel.id) ?? 0;
      ctx.save();
      if (placeAnim > 0 && !platform.getReducedMotion()) {
        const p = placeAnim / 0.2;
        const squash = Math.sin(p * Math.PI) * 0.085;
        const dropOffset = pk.s(5) * p * p;
        const pcx = r.x + r.w * 0.5;
        const pcy = r.y + r.h;
        ctx.translate(pcx, pcy - dropOffset);
        ctx.scale(1 + squash, 1 - squash * 0.9);
        ctx.translate(-pcx, -pcy);
      }
      ResourceManager.drawParcelArt(
        ctx,
        r.x,
        r.y,
        r.w,
        r.h,
        item.parcel,
        this.packing.selectedPlacedIndex === idx,
        true,
        this.getPackingParcelMood(item.parcel, analysis.crushedFragileIds)
      );
      // Individual parcel physical Center-of-Mass point marker (sized by mass, shifted by internal CoM offset)
      {
        const mProf = getParcelMassProfile(item.parcel);
        const dotX = centerX + ((item.x ?? 0) + mProf.dx) * unit;
        const dotY = baseY - ((item.y ?? 0) + item.parcel.h * 0.5 + mProf.dy) * unit;
        const dotR = pk.s(3.1 + Math.min(2.2, Math.max(0, mProf.mass - 0.8) * 1.1));
        ctx.save();
        ctx.fillStyle = mProf.dotColor;
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = pk.lw(1.4);
        ctx.beginPath();
        ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.beginPath();
        ctx.arc(dotX, dotY, pk.s(1.1), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      const isBuriedUrgent = analysis.buriedUrgentIds.includes(item.parcel.id);
      const isBuriedStop = analysis.buriedStopOrderIds.includes(item.parcel.id);
      const isColdChainItem = analysis.fanColdChainParcelIds.includes(item.parcel.id);
      const isCantileverItem = analysis.cantileverParcelIds.includes(item.parcel.id);
      if (levelCfg.level >= 5 && !levelCfg.mechanics.lifoTower && item.parcel.orderRole !== 'bonus' && item.parcel.stopOrder) {
        const sbR = pk.s(7);
        const sbX = r.x + sbR + pk.s(2);
        const sbY = r.y + sbR + pk.s(2);
        ctx.fillStyle = isBuriedStop
          ? '#D97706'
          : (item.parcel.stopOrder ?? 99) <= 2
            ? '#0284C7'
            : '#78553A';
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = pk.lw(1.1);
        ctx.beginPath();
        ctx.arc(sbX, sbY, sbR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${pk.font(7.5, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, this.formatStopBadge(item.parcel.stopOrder), sbX, sbY + pk.s(0.4));
      }
      if (isBuriedUrgent) {
        const pulseAlpha = platform.getReducedMotion() ? 0.9 : 0.65 + 0.35 * Math.sin(this.visualTime * 8);
        ctx.save();
        ctx.strokeStyle = `rgba(220, 38, 38, ${pulseAlpha})`;
        ctx.lineWidth = pk.lw(2.6);
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, pk.s(6));
        ctx.stroke();
        const badgeW = pk.s(42);
        const badgeH = pk.s(13);
        const bx = r.x + r.w * 0.5 - badgeW * 0.5;
        const by = r.y + r.h - badgeH - pk.s(2);
        ctx.fillStyle = 'rgba(220, 38, 38, 0.94)';
        ctx.beginPath();
        ctx.roundRect(bx, by, badgeW, badgeH, pk.s(4));
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${pk.font(7.2, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '⏰压底危', bx + badgeW * 0.5, by + badgeH * 0.52);
        ctx.restore();
      } else if (item.parcel.type === 'fragile') {
        const badgeTxt = isCrushedFragile ? '⚠被压' : '护顶';
        const badgeW = pk.s(38);
        const badgeH = pk.s(13);
        const bx = r.x + r.w * 0.5 - badgeW * 0.5;
        const by = r.y + r.h - badgeH - pk.s(2);
        if (isCrushedFragile) {
          ctx.save();
          ctx.strokeStyle = '#DC2626';
          ctx.lineWidth = pk.lw(2.2);
          ctx.beginPath();
          ctx.roundRect(r.x, r.y, r.w, r.h, pk.s(6));
          ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = isCrushedFragile ? 'rgba(220, 38, 38, 0.92)' : 'rgba(22, 163, 74, 0.9)';
        ctx.beginPath();
        ctx.roundRect(bx, by, badgeW, badgeH, pk.s(4));
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${pk.font(7.5, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, badgeTxt, bx + badgeW * 0.5, by + badgeH * 0.52);
      } else if (isColdChainItem) {
        const badgeW = pk.s(38);
        const badgeH = pk.s(12);
        const bx = r.x + r.w * 0.5 - badgeW * 0.5;
        const by = r.y + r.h - badgeH - pk.s(2);
        ctx.fillStyle = 'rgba(2, 132, 199, 0.92)';
        ctx.beginPath();
        ctx.roundRect(bx, by, badgeW, badgeH, pk.s(4));
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${pk.font(7.2, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '❄️风冷', bx + badgeW * 0.5, by + badgeH * 0.52);
      } else if (isBuriedStop && levelCfg.level >= 5) {
        const badgeW = pk.s(38);
        const badgeH = pk.s(12);
        const bx = r.x + r.w * 0.5 - badgeW * 0.5;
        const by = r.y + r.h - badgeH - pk.s(2);
        ctx.fillStyle = 'rgba(217, 119, 6, 0.92)';
        ctx.beginPath();
        ctx.roundRect(bx, by, badgeW, badgeH, pk.s(4));
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${pk.font(7.2, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '掏底', bx + badgeW * 0.5, by + badgeH * 0.52);
      } else if (isCantileverItem) {
        const badgeW = pk.s(36);
        const badgeH = pk.s(12);
        const bx = r.x + r.w * 0.5 - badgeW * 0.5;
        const by = r.y + r.h - badgeH - pk.s(2);
        ctx.fillStyle = 'rgba(217, 119, 6, 0.9)';
        ctx.beginPath();
        ctx.roundRect(bx, by, badgeW, badgeH, pk.s(4));
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${pk.font(7.2, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '×1.5', bx + badgeW * 0.5, by + badgeH * 0.52);
      }
      if (idx === this.packing.placed.length - 1) {
        const rx = r.x + r.w - pk.s(9);
        const ry = r.y + pk.s(9);
        ctx.fillStyle = 'rgba(74, 44, 24, 0.62)';
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = pk.lw(1.2);
        ctx.beginPath();
        ctx.arc(rx, ry, pk.s(7), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = pk.lw(1.6);
        const cr = pk.s(3);
        ctx.beginPath();
        ctx.moveTo(rx - cr, ry - cr);
        ctx.lineTo(rx + cr, ry + cr);
        ctx.moveTo(rx + cr, ry - cr);
        ctx.lineTo(rx - cr, ry + cr);
        ctx.stroke();
      }
      ctx.restore();
    });

    // Physical spatial same-color synergy energy links between adjacent parcels
    if (analysis.synergyConnections.length > 0) {
      const flashBoost = this.packing.lastSynergyFlash > 0 ? 0.35 : 0;
      const pulse = platform.getReducedMotion() ? 0.75 : 0.7 + 0.3 * Math.sin(this.visualTime * 5);
      ctx.save();
      for (const conn of analysis.synergyConnections) {
        const x1 = centerX + conn.cx1 * unit;
        const y1 = baseY - conn.cy1 * unit;
        const x2 = centerX + conn.cx2 * unit;
        const y2 = baseY - conn.cy2 * unit;
        const colInfo = ROUTE_COLOR_NAMES[conn.color];

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = pk.lw(5.2);
        ctx.globalAlpha = Math.min(1, 0.75 + flashBoost);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.strokeStyle = colInfo.primary;
        ctx.lineWidth = pk.lw(3);
        ctx.globalAlpha = Math.min(1, 0.85 * pulse + flashBoost);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        ctx.globalAlpha = 1;
        ctx.fillStyle = colInfo.primary;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = pk.lw(1.6);
        ctx.beginPath();
        ctx.arc(mx, my, pk.s(8.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `900 ${pk.font(8.5, 7.5)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '⚡', mx, my + pk.s(0.5));
      }
      ctx.restore();
    }

    // LIFO pilot: number each parcel by its delivery order (top of the tower first).
    if (levelCfg.mechanics.lifoTower && this.packing.placed.length > 0) {
      const ordered = [...this.packing.placed].sort((a, b) => {
        const ta = (a.y ?? 0) + a.parcel.h;
        const tb = (b.y ?? 0) + b.parcel.h;
        if (tb !== ta) return tb - ta;
        if ((b.y ?? 0) !== (a.y ?? 0)) return (b.y ?? 0) - (a.y ?? 0);
        return (b.x ?? 0) - (a.x ?? 0);
      });
      ordered.forEach((item, i) => {
        const r = this.getTowerParcelRect(item);
        const bx = r.x + pk.s(10);
        const by = r.y + pk.s(10);
        ctx.fillStyle = '#1D4ED8';
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = pk.lw(1.4);
        ctx.beginPath();
        ctx.arc(bx, by, pk.s(8), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `900 ${pk.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, String(i + 1), bx, by + pk.s(0.5));
      });
    }

    // Physical elastic bungee straps cinched over the stacked cargo tower when bound
    // Includes a compact 0.42s cinching zip + center clasp lock-in process effect.
    if (this.strapBound && this.packing.placed.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let topY = baseY;
      for (const item of this.packing.placed) {
        const r = this.getTowerParcelRect(item);
        if (r.x < minX) minX = r.x;
        if (r.x + r.w > maxX) maxX = r.x + r.w;
        if (r.y < topY) topY = r.y;
      }
      if (Number.isFinite(minX) && Number.isFinite(maxX) && topY < baseY - pk.s(6)) {
        const anchorL = Math.min(minX - pk.s(3), gridX0 - pk.s(2));
        const anchorR = Math.max(maxX + pk.s(3), gridX0 + platformW + pk.s(2));
        const cinchTopY = topY + Math.min(pk.s(12), (baseY - topY) * 0.16);
        const midX = (anchorL + anchorR) * 0.5;
        const midY = (cinchTopY + baseY) * 0.5;

        const reduced = platform.getReducedMotion();
        const animP =
          reduced || this.strapBindAnim <= 0
            ? 1
            : Math.max(0, Math.min(1, 1 - this.strapBindAnim / 0.42));
        const zipRaw = Math.min(1, animP / 0.58);
        const zipT = 1 - (1 - zipRaw) * (1 - zipRaw) * (1 - zipRaw);
        const lockRaw = animP <= 0.58 ? 0 : Math.min(1, (animP - 0.58) / 0.42);
        const twang =
          animP < 1 && animP > 0.45
            ? Math.sin((animP - 0.45) * Math.PI * 6) * (1 - animP) * pk.s(3.2)
            : 0;

        // Animated endpoints zipping from bottom chassis hooks up to upper corners
        const end1X = anchorL + (anchorR - anchorL) * zipT;
        const end1Y = baseY + (cinchTopY - baseY) * zipT;
        const end2X = anchorR + (anchorL - anchorR) * zipT;
        const end2Y = baseY + (cinchTopY - baseY) * zipT;
        const bowOut = (1 - zipT) * pk.s(8) + twang;

        // Horizontal middle strap cinches inward from both sides
        const horizSpan = Math.max(0, (maxX - minX) * 0.5 + pk.s(2));
        const hSeg = horizSpan * Math.min(1, zipT * 1.15);

        const traceStraps = () => {
          ctx.beginPath();
          ctx.moveTo(anchorL, baseY);
          ctx.quadraticCurveTo((anchorL + end1X) * 0.5 - bowOut, (baseY + end1Y) * 0.5, end1X, end1Y);
          ctx.moveTo(anchorR, baseY);
          ctx.quadraticCurveTo((anchorR + end2X) * 0.5 + bowOut, (baseY + end2Y) * 0.5, end2X, end2Y);
          if (hSeg > 0.5) {
            ctx.moveTo(minX - pk.s(2), midY);
            ctx.lineTo(minX - pk.s(2) + hSeg, midY + twang * 0.45);
            ctx.moveTo(maxX + pk.s(2), midY);
            ctx.lineTo(maxX + pk.s(2) - hSeg, midY + twang * 0.45);
          }
        };

        ctx.save();
        ctx.lineCap = 'round';
        // Outer ink stroke for cartoon cel crispness
        ctx.strokeStyle = INK;
        ctx.lineWidth = pk.lw(5.4);
        traceStraps();
        ctx.stroke();
        // Vibrant amber bungee webbing
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = pk.lw(3.0);
        traceStraps();
        ctx.stroke();
        // Dashed weave accent
        ctx.strokeStyle = '#FEF08A';
        ctx.lineWidth = pk.lw(1.1);
        ctx.setLineDash([pk.s(4), pk.s(5)]);
        ctx.beginPath();
        ctx.moveTo(anchorL, baseY);
        ctx.quadraticCurveTo((anchorL + end1X) * 0.5 - bowOut, (baseY + end1Y) * 0.5, end1X, end1Y);
        ctx.moveTo(anchorR, baseY);
        ctx.quadraticCurveTo((anchorR + end2X) * 0.5 + bowOut, (baseY + end2Y) * 0.5, end2X, end2Y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Compact buckle lock-in pop & subtle mini spark ring around the center clasp
        if (animP >= 0.46) {
          const popT = animP >= 1 ? 1 : Math.min(1, (animP - 0.46) / 0.34);
          const claspScale =
            animP >= 1
              ? 1
              : popT < 0.65
                ? 0.45 + (popT / 0.65) * 0.78
                : 1.23 - ((popT - 0.65) / 0.35) * 0.23;

          if (lockRaw > 0 && lockRaw < 1) {
            const burstR = pk.s(9 + lockRaw * 13);
            const burstA = (1 - lockRaw) * 0.85;
            ctx.strokeStyle = `rgba(250, 204, 21, ${burstA})`;
            ctx.lineWidth = pk.lw(2.0 * (1 - lockRaw * 0.4));
            ctx.beginPath();
            ctx.arc(midX, midY, burstR, 0, Math.PI * 2);
            ctx.stroke();
            // 4 tiny radial lock ticks (compact, subtle)
            const tickIn = pk.s(10 + lockRaw * 6);
            const tickOut = pk.s(14 + lockRaw * 9);
            ctx.strokeStyle = `rgba(254, 240, 138, ${burstA})`;
            ctx.lineWidth = pk.lw(1.5);
            for (let ti = 0; ti < 4; ti++) {
              const ang = Math.PI * 0.25 + ti * Math.PI * 0.5;
              ctx.beginPath();
              ctx.moveTo(midX + Math.cos(ang) * tickIn, midY + Math.sin(ang) * tickIn);
              ctx.lineTo(midX + Math.cos(ang) * tickOut, midY + Math.sin(ang) * tickOut);
              ctx.stroke();
            }
          }

          const claspW = pk.s(18);
          const claspH = pk.s(12);
          ctx.save();
          ctx.translate(midX, midY);
          ctx.scale(claspScale, claspScale);
          ctx.fillStyle = '#15803D';
          ctx.strokeStyle = INK;
          ctx.lineWidth = pk.lw(1.5);
          ctx.beginPath();
          ctx.roundRect(-claspW * 0.5, -claspH * 0.5, claspW, claspH, pk.s(3.5));
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `900 ${pk.font(7.2, 6.4)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawText(ctx, '稳', 0, pk.s(0.4));
          ctx.restore();
        }
        ctx.restore();
      }
    }

    // End tilted sprung chassis transform
    ctx.restore();

    // Physical Spirit-Level Balance Gauge mounted under the ground axle (world space)
    {
      const gaugeW = Math.min(bayW - pk.s(86), pk.s(190));
      const gaugeH = pk.s(13);
      const gaugeX = centerX - gaugeW * 0.5;
      const gaugeY = baseY + pk.s(14);
      const liveTiltDeg = Math.round(((this.packingChassisTilt * 180) / Math.PI) * 10) / 10;
      ctx.save();
      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = rigPhys.handlingTier === 'uncontrollable' ? '#DC2626' : '#B07A45';
      ctx.lineWidth = pk.lw(1.6);
      ctx.beginPath();
      ctx.roundRect(gaugeX, gaugeY, gaugeW, gaugeH, gaugeH * 0.5);
      ctx.fill();
      ctx.stroke();
      // Center green safe zone
      ctx.fillStyle = 'rgba(22, 163, 74, 0.22)';
      ctx.fillRect(gaugeX + gaugeW * 0.33, gaugeY + pk.s(1.5), gaugeW * 0.34, gaugeH - pk.s(3));
      // Tick marks (Left / Center / Right)
      ctx.strokeStyle = 'rgba(74, 44, 24, 0.38)';
      ctx.lineWidth = pk.lw(1.2);
      for (const frac of [0.16, 0.5, 0.84]) {
        const tx = gaugeX + gaugeW * frac;
        ctx.beginPath();
        ctx.moveTo(tx, gaugeY + pk.s(2));
        ctx.lineTo(tx, gaugeY + gaugeH - pk.s(2));
        ctx.stroke();
      }
      // Sliding spirit-level bubble
      const bubbleX =
        gaugeX + gaugeW * 0.5 + Math.max(-1, Math.min(1, comNorm)) * (gaugeW * 0.5 - pk.s(7));
      ctx.fillStyle = effectiveBalColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = pk.lw(1.3);
      ctx.beginPath();
      ctx.arc(bubbleX, gaugeY + gaugeH * 0.5, pk.s(5.2), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Left/right tilt readout labels outside tube
      ctx.fillStyle = '#8C6239';
      ctx.font = `bold ${pk.font(7.5, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ResourceManager.drawText(ctx, '重心', gaugeX - pk.s(4), gaugeY + gaugeH * 0.5);
      ctx.textAlign = 'left';
      ctx.fillStyle = effectiveBalColor;
      const pctTxt =
        Math.abs(liveTiltDeg) < 0.6 && Math.abs(comNorm) < 0.08
          ? '水平稳'
          : `${liveTiltDeg < 0 ? '左倾' : '右倾'}${Math.abs(liveTiltDeg).toFixed(1)}°`;
      ResourceManager.drawText(ctx, pctTxt, gaugeX + gaugeW + pk.s(4), gaugeY + gaugeH * 0.5);
      ctx.restore();
    }

    // ---------- VISUAL PHYSICS GUIDE OVERLAY: World-Vertical CoM Plumb Line + Centrifugal Turning Vectors ----------
    if (rigPhys.cargoMass > 0 || projectedRig) {
      const loadColor = (v: number): string =>
        v >= 0.84 ? '#DC2626' : v >= 0.54 ? '#D97706' : '#16A34A';
      const tierColor =
        rigPhys.handlingTier === 'uncontrollable'
          ? '#DC2626'
          : rigPhys.handlingTier === 'unstable'
            ? '#EA580C'
            : rigPhys.handlingTier === 'sluggish'
              ? '#D97706'
              : '#16A34A';

      ctx.save();
      if (rigPhys.cargoMass > 0) {
        const localComX = centerX + rigPhys.comX * unit;
        const localComY = Math.max(towerTopY + pk.s(8), Math.min(baseY - pk.s(10), baseY - rigPhys.comY * unit));
        const worldCom = toTiltedRigPoint(localComX, localComY);
        const comSX = worldCom.x;
        const comSY = worldCom.y;

        // True world-vertical gravity plumb line dropping from composite CoM straight down to ground axle
        ctx.strokeStyle = tierColor;
        ctx.lineWidth = pk.lw(2.1);
        ctx.setLineDash([pk.s(4), pk.s(3)]);
        ctx.beginPath();
        ctx.moveTo(comSX, comSY);
        ctx.lineTo(comSX, groundLineY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Lateral torque lever-arm highlight along ground datum between axle center and gravity plumb point
        if (Math.abs(comSX - centerX) > pk.s(4)) {
          ctx.strokeStyle = tierColor;
          ctx.lineWidth = pk.lw(3);
          ctx.beginPath();
          ctx.moveTo(centerX, groundLineY - pk.s(1.5));
          ctx.lineTo(comSX, groundLineY - pk.s(1.5));
          ctx.stroke();
        }
        // Plumb anchor triangle on ground datum
        ctx.fillStyle = tierColor;
        ctx.beginPath();
        ctx.moveTo(comSX, groundLineY);
        ctx.lineTo(comSX - pk.s(4.5), groundLineY - pk.s(7));
        ctx.lineTo(comSX + pk.s(4.5), groundLineY - pk.s(7));
        ctx.closePath();
        ctx.fill();

        // Lateral centrifugal force arrows radiating from CoM crosshair (Left turn -> +X, Right turn -> -X)
        const drawCentrifugalArrow = (dirX: -1 | 1, load: number) => {
          const len = Math.min(platformW * 0.62, pk.s(14) + load * unit * 0.95);
          const endX = comSX + dirX * len;
          const col = loadColor(load);
          ctx.strokeStyle = '#FFFDF5';
          ctx.lineWidth = pk.lw(4.4);
          ctx.beginPath();
          ctx.moveTo(comSX + dirX * pk.s(8), comSY);
          ctx.lineTo(endX, comSY);
          ctx.stroke();

          ctx.strokeStyle = col;
          ctx.lineWidth = pk.lw(2.4);
          ctx.beginPath();
          ctx.moveTo(comSX + dirX * pk.s(8), comSY);
          ctx.lineTo(endX, comSY);
          ctx.stroke();

          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(endX + dirX * pk.s(5.5), comSY);
          ctx.lineTo(endX - dirX * pk.s(1.5), comSY - pk.s(4));
          ctx.lineTo(endX - dirX * pk.s(1.5), comSY + pk.s(4));
          ctx.closePath();
          ctx.fill();
        };
        drawCentrifugalArrow(1, rigPhys.leftTurnLoad);
        drawCentrifugalArrow(-1, rigPhys.rightTurnLoad);

        // Composite CoM Crosshair Reticle
        const cr = pk.s(7.5);
        ctx.fillStyle = 'rgba(255, 253, 245, 0.94)';
        ctx.strokeStyle = tierColor;
        ctx.lineWidth = pk.lw(2.2);
        ctx.beginPath();
        ctx.arc(comSX, comSY, cr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(comSX - cr - pk.s(2), comSY);
        ctx.lineTo(comSX + cr + pk.s(2), comSY);
        ctx.moveTo(comSX, comSY - cr - pk.s(2));
        ctx.lineTo(comSX, comSY + cr + pk.s(2));
        ctx.stroke();
        ctx.fillStyle = tierColor;
        ctx.beginPath();
        ctx.arc(comSX, comSY, pk.s(2.4), 0, Math.PI * 2);
        ctx.fill();
      }

      // Live Ghost CoM Shift Preview when holding/selecting a parcel over a valid slot
      if (projectedRig && projectedRig.cargoMass > 0) {
        const projLocalX = centerX + projectedRig.comX * unit;
        const projLocalY = Math.max(towerTopY + pk.s(8), Math.min(baseY - pk.s(10), baseY - projectedRig.comY * unit));
        const pPt = toTiltedRigPoint(projLocalX, projLocalY);
        const pSX = pPt.x;
        const pSY = pPt.y;
        const pCol =
          projectedRig.handlingTier === 'uncontrollable'
            ? '#DC2626'
            : projectedRig.handlingTier === 'unstable'
              ? '#EA580C'
              : '#0284C7';
        if (rigPhys.cargoMass > 0) {
          const curPt = toTiltedRigPoint(
            centerX + rigPhys.comX * unit,
            Math.max(towerTopY + pk.s(8), Math.min(baseY - pk.s(10), baseY - rigPhys.comY * unit))
          );
          ctx.strokeStyle = pCol;
          ctx.lineWidth = pk.lw(1.8);
          ctx.setLineDash([pk.s(3), pk.s(3)]);
          ctx.beginPath();
          ctx.moveTo(curPt.x, curPt.y);
          ctx.lineTo(pSX, pSY);
          ctx.stroke();
        }
        ctx.setLineDash([pk.s(2.5), pk.s(2.5)]);
        ctx.strokeStyle = pCol;
        ctx.lineWidth = pk.lw(2);
        ctx.beginPath();
        ctx.arc(pSX, pSY, pk.s(6.2), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Left / Right Centrifugal Cornering Balance Cards in upper bay wings (below handling warning bar)
      const activeGaugeRig = projectedRig ?? rigPhys;
      const gW = Math.min(pk.s(76), Math.max(pk.s(62), (bayW - platformW) * 0.45));
      const gH = pk.s(27);
      const gY = bayY + pk.s(46);
      const drawTurnGauge = (gx: number, title: string, curVal: number, projVal: number) => {
        const dispVal = Math.min(1.15, projVal);
        const col = loadColor(projVal);
        const tag = projVal >= 0.84 ? '失控' : projVal >= 0.54 ? '偏甩' : '稳';
        ctx.fillStyle = 'rgba(255, 253, 245, 0.92)';
        ctx.strokeStyle = projVal >= 0.84 ? '#DC2626' : '#D9B98C';
        ctx.lineWidth = pk.lw(projVal >= 0.84 ? 1.8 : 1.3);
        ctx.beginPath();
        ctx.roundRect(gx, gY, gW, gH, pk.s(7));
        ctx.fill();
        ctx.stroke();

        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillStyle = '#7C4A21';
        ctx.font = `bold ${pk.font(7.4, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, title, gx + pk.s(5), gY + pk.s(8.5), gW - pk.s(24));
        ctx.textAlign = 'right';
        ctx.fillStyle = col;
        ctx.font = `900 ${pk.font(7.6, 6.6)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, tag, gx + gW - pk.s(5), gY + pk.s(8.5));

        const bX = gx + pk.s(5);
        const bY = gY + pk.s(17.5);
        const bW = gW - pk.s(10);
        const bH = pk.s(5);
        ctx.fillStyle = 'rgba(74, 44, 24, 0.14)';
        ctx.beginPath();
        ctx.roundRect(bX, bY, bW, bH, bH * 0.5);
        ctx.fill();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.roundRect(bX, bY, bW * Math.max(0.06, Math.min(1, dispVal / 1.1)), bH, bH * 0.5);
        ctx.fill();
        if (projectedRig && rigPhys.cargoMass > 0) {
          const curTickX = bX + bW * Math.max(0.05, Math.min(1, curVal / 1.1));
          ctx.fillStyle = INK;
          ctx.fillRect(curTickX - 0.8, bY - pk.s(1), 1.6, bH + pk.s(2));
        }
      };
      drawTurnGauge(bayX + pk.s(10), '左转离心', rigPhys.leftTurnLoad, activeGaugeRig.leftTurnLoad);
      drawTurnGauge(bayX + bayW - gW - pk.s(10), '右转离心', rigPhys.rightTurnLoad, activeGaugeRig.rightTurnLoad);
      ctx.restore();
    }

    if (towerH === 0 && !cellParcel) {
      const pulse = 0.4 + 0.25 * Math.sin(this.visualTime * 4);
      ctx.save();
      ctx.setLineDash([pk.s(5), pk.s(4)]);
      for (let c = 0; c < this.packing.towerWidth; c++) {
        const gx = gridX0 + c * unit;
        ctx.fillStyle = `rgba(74, 222, 128, ${0.08 + pulse * 0.10})`;
        ctx.strokeStyle = `rgba(22, 163, 74, ${0.35 + pulse * 0.35})`;
        ctx.lineWidth = pk.lw(2);
        ctx.beginPath();
        ctx.roundRect(gx + pk.s(3), baseY - unit + pk.s(3), unit - pk.s(6), unit - pk.s(6), pk.s(6));
        ctx.fill();
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#15803D';
      ctx.font = `bold ${pk.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(
        ctx,
        '先点下方包裹，再点格子',
        centerX,
        baseY - Math.max(unit * 1.8, limit * unit * 0.5),
        platformW + pk.s(80)
      );
      ctx.restore();
    }

    // Dragged parcel ghost / smart snap preview
    const activeTrayIdx =
      this.dragTrayIdx !== null ? this.dragTrayIdx : this.isDraggingParcel ? null : this.packing.selectedTrayIndex;
    if (activeTrayIdx !== null && this.packing.tray[activeTrayIdx]) {
      const parcel = this.packing.tray[activeTrayIdx];
      const x = this.getPreviewTowerX(parcel, centerX);
      const check = this.packing.getTowerPlaceCheck(parcel, x);
      const fits = check.fits;
      const landingY = check.landingY;
      const isCantilever = fits && check.supportQuality === 'cantilever';
      const pw = parcel.w * unit - 4;
      const ph = parcel.h * unit - 4;
      const px = centerX + x * unit - pw / 2;
      const py = baseY - landingY * unit - ph;
      // Clip ghost preview strictly inside Loading Bay below warning bar, aligned with tilted rack
      ctx.save();
      ctx.beginPath();
      ctx.rect(bayX + pk.s(4), bayY + pk.s(43), bayW - pk.s(8), bayH - pk.s(47));
      ctx.clip();
      ctx.translate(centerX, baseY + chassisSinkPx);
      ctx.rotate(chassisTilt);
      ctx.translate(-centerX, -baseY);
      ctx.globalAlpha = this.isDraggingParcel ? 0.58 : 0.3;
      ctx.fillStyle = !fits
        ? 'rgba(248, 113, 113, 0.44)'
        : isCantilever
          ? 'rgba(251, 191, 36, 0.36)'
          : 'rgba(74, 222, 128, 0.35)';
      ctx.strokeStyle = !fits ? '#DC2626' : isCantilever ? '#D97706' : '#16A34A';
      ctx.lineWidth = pk.lw(2.5);
      const drawPy = !fits && check.reason === 'OUT_OF_HEIGHT' ? Math.max(towerTopY - pk.s(2), py) : py;
      const drawPh = !fits && check.reason === 'OUT_OF_HEIGHT'
        ? Math.max(pk.s(22), py + ph - drawPy)
        : ph;
      ctx.beginPath();
      ctx.roundRect(px, drawPy, pw, drawPh, pk.s(8));
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      const ghostBadge = !fits
        ? check.reason === 'UNSUPPORTED_OVERHANG'
          ? '支撑不足!'
          : check.reason === 'OUT_OF_HEIGHT'
            ? '超出限高!'
            : '超出宽度!'
        : isCantilever
          ? '半格咬合!'
          : this.isDraggingParcel
            ? '松手放置'
            : '推荐放置';
      ctx.save();
      const gbW = Math.max(pk.s(54), Math.min(pw + pk.s(20), pk.s(76)));
      const gbH = pk.s(16);
      const badgeAnchor = toTiltedRigPoint(px + pw * 0.5, py);
      const gbX = Math.max(bayX + pk.s(8), Math.min(bayX + bayW - gbW - pk.s(8), badgeAnchor.x - gbW * 0.5));
      const gbY = !fits && check.reason === 'OUT_OF_HEIGHT'
        ? Math.max(bayY + pk.s(45), towerTopY + pk.s(3))
        : Math.max(bayY + pk.s(45), Math.min(baseY - gbH - pk.s(4), badgeAnchor.y - gbH - pk.s(3)));
      ctx.fillStyle = !fits
        ? 'rgba(220, 38, 38, 0.94)'
        : isCantilever
          ? 'rgba(217, 119, 6, 0.94)'
          : 'rgba(22, 163, 74, 0.92)';
      ctx.beginPath();
      ctx.roundRect(gbX, gbY, gbW, gbH, pk.s(5));
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold ${pk.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, ghostBadge, gbX + gbW * 0.5, gbY + gbH * 0.52, gbW - pk.s(6));
      ctx.restore();

      // Finger occlusion: show a chip above the thumb while dragging.
      if (this.isDraggingParcel) {
        const fx = this.pointerCurrent.x;
        const fy = this.pointerCurrent.y - pk.s(52);
        ctx.save();
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = 'rgba(255, 253, 245, 0.9)';
        ctx.strokeStyle = !fits ? '#DC2626' : isCantilever ? '#D97706' : '#16A34A';
        ctx.lineWidth = pk.lw(2);
        ctx.beginPath();
        ctx.roundRect(fx - pk.s(20), fy - pk.s(20), pk.s(40), pk.s(40), pk.s(12));
        ctx.fill();
        ctx.stroke();
        ResourceManager.drawParcelArt(ctx, fx - pk.s(14), fy - pk.s(14), pk.s(28), pk.s(28), parcel, false, false);
        ctx.setLineDash([pk.s(3), pk.s(4)]);
        ctx.strokeStyle = fits ? 'rgba(22, 163, 74, 0.6)' : 'rgba(220, 38, 38, 0.55)';
        ctx.lineWidth = pk.lw(1.4);
        ctx.beginPath();
        ctx.moveTo(fx, fy + pk.s(20));
        ctx.lineTo(centerX + x * unit, py + ph);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // End 0.2s micro-shake transform for the Loading Bay
    ctx.restore();

    // ---------- MOUNT SLOTS ----------
    const mountSel =
      this.packingTrayTouched && this.packing.selectedTrayIndex !== null
        ? this.packing.tray[this.packing.selectedTrayIndex] ?? null
        : null;
    for (const slot of pk.mountRects) {
      const mounted = this.packing.getMount(slot.id);
      const def = MOUNT_SLOT_DEFS[slot.kind];
      const r = slot.rect;
      const eligible = !!mountSel && !mounted && parcelCanMount(mountSel.type, slot.kind);
      const blockedSlot = !!mountSel && !mounted && !parcelCanMount(mountSel.type, slot.kind);
      const isSideSlot = slot.kind === 'side_left' || slot.kind === 'side_right';
      const isSideAlleyHazard = isSideSlot && terrainCheck.hasNarrowAlley;
      const isTerrainHelperSlot =
        (slot.kind === 'bed' && terrainCheck.hasTerrain) ||
        (isSideSlot && terrainCheck.hasHeightBar && !terrainCheck.hasNarrowAlley);
      ctx.save();
      spriteManager.drawCelPanel(
        ctx,
        r.x,
        r.y,
        r.w,
        r.h,
        pk.s(10),
        isSideAlleyHazard && mounted
          ? '#FEE2E2'
          : mounted
            ? '#FEF3C7'
            : isSideAlleyHazard
              ? '#FFF5F5'
              : '#FFFDF5',
        isSideAlleyHazard
          ? '#DC2626'
          : mounted
            ? '#D97706'
            : isTerrainHelperSlot
              ? '#16A34A'
              : '#EADBC0',
        pk.lw(2)
      );
      const isBedSlot = slot.kind === 'bed';
      let bedIdx = -1;
      if (isBedSlot && slot.id.startsWith('bed_')) {
        const parsed = parseInt(slot.id.slice(4), 10);
        if (!Number.isNaN(parsed) && parsed >= 1) bedIdx = parsed - 1;
      }
      const isLeftBedSlot = isBedSlot && bedIdx >= 0 && bedIdx % 2 === 0;
      const isRightBedSlot = isBedSlot && bedIdx >= 0 && bedIdx % 2 === 1;
      const slotDisplayLabel = isBedSlot
        ? `${isLeftBedSlot ? '左' : '右'}车斗${packVeh.bedCapacity > 2 ? bedIdx + 1 : ''}`
        : def.label;
      const isCounterweightSlot =
        !mounted &&
        ((rigPhys.chassisTiltRad < -0.032 && (isRightBedSlot || slot.kind === 'side_right')) ||
          (rigPhys.chassisTiltRad > 0.032 && (isLeftBedSlot || slot.kind === 'side_left')));
      if (mounted) {
        ResourceManager.drawParcelArt(
          ctx,
          r.x + pk.s(5),
          r.y + pk.s(5),
          pk.s(24),
          pk.s(24),
          mounted.parcel,
          false,
          false,
          isSideAlleyHazard ? 'scared' : 'happy'
        );
        ctx.fillStyle = isSideAlleyHazard ? '#B91C1C' : '#92400E';
        ctx.font = `bold ${pk.font(8, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, slotDisplayLabel, r.x + pk.s(32), r.y + r.h * 0.36, r.w - pk.s(36));
        ctx.fillStyle = isSideAlleyHazard ? '#DC2626' : '#B45309';
        ctx.font = `bold ${pk.font(6.8, 6.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(
          ctx,
          isSideAlleyHazard ? '窄巷刮墙!' : '点此取下',
          r.x + pk.s(32),
          r.y + r.h * 0.68,
          r.w - pk.s(36)
        );
      } else {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isSideAlleyHazard ? '#B91C1C' : '#8C6239';
        ctx.font = `${pk.font(13, 10)}px sans-serif`;
        ResourceManager.drawText(ctx, def.icon, r.x + r.w * 0.5, r.y + r.h * 0.28);
        ctx.font = `bold ${pk.font(8, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, slotDisplayLabel, r.x + r.w * 0.5, r.y + r.h * 0.56, r.w - pk.s(8));
        ctx.fillStyle = isSideAlleyHazard
          ? '#DC2626'
          : isCounterweightSlot || isTerrainHelperSlot
            ? '#15803D'
            : '#B07A45';
        ctx.font = `bold ${pk.font(6.8, 6.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        const slotHintTxt = isSideAlleyHazard
          ? '窄巷慎用'
          : isCounterweightSlot
            ? '✓配平底盘'
            : slot.kind === 'bed' && terrainCheck.hasTerrain
              ? '✓过杆穿巷稳'
              : isSideSlot && terrainCheck.hasHeightBar
                ? '✓降高过限高'
                : def.hint;
        ResourceManager.drawText(ctx, slotHintTxt, r.x + r.w * 0.5, r.y + r.h * 0.80, r.w - pk.s(8));
      }

      // Selection-aware affordance: eligible slots pulse green, blocked ones dim out.
      if (eligible) {
        const pulse = platform.getReducedMotion()
          ? 0.6
          : 0.55 + 0.35 * Math.sin(this.visualTime * 6);
        ctx.strokeStyle = `rgba(22, 163, 74, ${pulse})`;
        ctx.lineWidth = pk.lw(2.6);
        ctx.beginPath();
        ctx.roundRect(r.x - pk.s(2), r.y - pk.s(2), r.w + pk.s(4), r.h + pk.s(4), pk.s(12));
        ctx.stroke();
        ctx.fillStyle = '#16A34A';
        ctx.beginPath();
        ctx.arc(r.x + r.w - pk.s(10), r.y + pk.s(10), pk.s(8), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `900 ${pk.font(11, 9)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '+', r.x + r.w - pk.s(10), r.y + pk.s(10));
      } else if (blockedSlot) {
        ctx.fillStyle = 'rgba(120, 113, 108, 0.28)';
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, pk.s(10));
        ctx.fill();
        ctx.strokeStyle = 'rgba(120, 113, 108, 0.8)';
        ctx.lineWidth = pk.lw(2);
        ctx.beginPath();
        ctx.moveTo(r.x + pk.s(10), r.y + pk.s(10));
        ctx.lineTo(r.x + pk.s(20), r.y + pk.s(20));
        ctx.moveTo(r.x + pk.s(20), r.y + pk.s(10));
        ctx.lineTo(r.x + pk.s(10), r.y + pk.s(20));
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---------- TRAY ----------
    const tr = pk.trayPanelRect;
    ResourceManager.drawCreamPanel(ctx, tr.x, tr.y, tr.w, tr.h, pk.s(14));
    if (this.packing.tray.length === 0) {
      ctx.fillStyle = stats.isFull ? '#15803D' : '#8C6239';
      ctx.font = `bold ${pk.font(11.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, 
        stats.isFull ? '装不下了！点击下方出发' : '剩下的件留在驿站，可以出发了',
        cx,
        tr.y + tr.h * 0.48,
        tr.w - pk.s(20)
      );
    } else {
      const maxTray = Math.min(14, this.packing.tray.length);
      for (let i = 0; i < maxTray; i++) {
        const p = this.packing.tray[i];
        const r = this.getTowerTrayRect(i);
        if (this.isDraggingParcel && this.dragTrayIdx === i) {
          ctx.fillStyle = 'rgba(74, 44, 24, 0.16)';
          ctx.beginPath();
          ctx.roundRect(r.x, r.y, r.w, r.h, pk.s(6));
          ctx.fill();
          continue;
        }
        const canFitCurrent = this.packing.getValidTowerOffsets(p).length > 0;
        const canMountAny = pk.mountRects.some(
          (s) => !this.packing.getMount(s.id) && parcelCanMount(p.type, s.kind)
        );
        const canFitRotated =
          !canFitCurrent &&
          p.w !== p.h &&
          this.packing.getValidTowerOffsets({ ...p, w: p.h, h: p.w }).length > 0;
        const trayUnfit = !canFitCurrent && !canMountAny && !canFitRotated;
        ctx.save();
        if (trayUnfit) ctx.globalAlpha = 0.58;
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
          ctx.roundRect(r.x + 1, r.y + 1, pk.s(13), pk.s(10), pk.s(3));
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `bold ${pk.font(7.5, 7)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawText(ctx, p.urgency === 'express' ? '⚡' : '★', r.x + pk.s(7.5), r.y + pk.s(6));
        }
        if (levelCfg.level >= 5 && p.orderRole !== 'bonus' && p.stopOrder) {
          const sr = pk.s(6.2);
          const sx = r.x + r.w - sr - pk.s(1);
          const sy = r.y + sr + pk.s(1);
          ctx.fillStyle = (p.stopOrder ?? 99) <= 2 ? '#0284C7' : '#78553A';
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `bold ${pk.font(7, 6.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ResourceManager.drawText(ctx, this.formatStopBadge(p.stopOrder), sx, sy + pk.s(0.3));
        }
        // Subtle weight-class badge at bottom-left so players spot heavy/eccentric counterweights immediately
        {
          const mp = getParcelMassProfile(p);
          if (mp.weightLabel !== '轻') {
            const wr = pk.s(5.6);
            const wx = r.x + wr + pk.s(1);
            const wy = r.y + r.h - wr - pk.s(1);
            ctx.fillStyle = mp.dotColor;
            ctx.strokeStyle = '#FFFDF5';
            ctx.lineWidth = pk.lw(1);
            ctx.beginPath();
            ctx.arc(wx, wy, wr, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#FFFFFF';
            ctx.font = `bold ${pk.font(6.6, 5.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ResourceManager.drawText(ctx, mp.weightLabel, wx, wy + pk.s(0.4));
          }
        }
        ctx.restore();
        const sizeLabel = canFitRotated
          ? `${p.w}×${p.h} ↻`
          : trayUnfit
            ? `${p.w}×${p.h} 满`
            : `${p.w}×${p.h}`;
        ctx.fillStyle = canFitRotated ? '#D97706' : trayUnfit ? '#DC2626' : INK;
        ctx.font = `bold ${pk.font(maxTray > 6 ? 7.5 : 8.5, 7)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ResourceManager.drawText(ctx, sizeLabel, r.x + r.w / 2, r.y + r.h + pk.s(10));
      }
    }

    // Floating strategy popups on the loading bay
    if (this.packingPopups.length > 0) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const pop of this.packingPopups) {
        const alpha = Math.max(0, Math.min(1, (pop.timer / pop.maxTimer) * 1.4));
        ctx.globalAlpha = alpha;
        ctx.font = `900 ${pk.font(11.5, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        const twPop = Math.min(pk.stageWidth - pk.s(24), ctx.measureText(pop.text).width + pk.s(18));
        const thPop = pk.s(22);
        const clampX = Math.max(pk.stageLeft + twPop * 0.5 + pk.s(8), Math.min(pk.stageRight - twPop * 0.5 - pk.s(8), pop.x));
        ctx.fillStyle = 'rgba(255, 253, 245, 0.96)';
        ctx.strokeStyle = pop.color;
        ctx.lineWidth = pk.lw(1.8);
        ctx.beginPath();
        ctx.roundRect(clampX - twPop * 0.5, pop.y - thPop * 0.5, twPop, thPop, pk.s(9));
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = pop.color;
        ResourceManager.drawText(ctx, pop.text, clampX, pop.y + pk.s(0.5), twPop - pk.s(10));
      }
      ctx.restore();
    }

    // Bottom actions
    const rot = pk.rotateRect;
    const dep = pk.departRect;
    ResourceManager.drawCandyButton(ctx, rot.x, rot.y, rot.w, rot.h, '↻ 旋转', 'cream', pk.font(13, 10.5), false);
    ResourceManager.drawCandyButton(
      ctx,
      dep.x,
      dep.y,
      dep.w,
      dep.h,
      '出发派送！',
      this.packing.placed.length > 0 ? 'gold' : 'gray',
      pk.font(16.5, 12.5),
      false
    );

    // Animated visual guide pointing the player to the top-right strap button when tower is shaking
    if (showStrapGuide && !this.strapAdModal.active) {
      const sr = pk.strapRect;
      const reduced = platform.getReducedMotion();
      ctx.save();

      // 1) Staggered expanding golden ripple rings around the top-right button
      if (!reduced) {
        for (let ri = 0; ri < 2; ri++) {
          const phase = (this.visualTime * 0.95 + ri * 0.5) % 1;
          const expand = pk.s(2 + phase * 10);
          const alpha = (1 - phase) * 0.68;
          ctx.strokeStyle = `rgba(250, 204, 21, ${alpha})`;
          ctx.lineWidth = pk.lw(2.4 - phase * 1.1);
          ctx.beginPath();
          ctx.roundRect(sr.x - expand, sr.y - expand, sr.w + expand * 2, sr.h + expand * 2, pk.s(14 + phase * 5));
          ctx.stroke();
        }
      }

      // 2) Compact upward-pointing callout tag docked cleanly in the gap right under pk.strapRect (above summary price)
      const bobY = reduced ? 0 : Math.sin(this.visualTime * 6.2) * pk.s(1.6);
      const badgeW = pk.s(72);
      const badgeH = pk.s(15);
      const badgeX = sr.x + pk.s(2);
      const badgeY = sr.y + sr.h + pk.s(2.5) + bobY;
      const arrowX = badgeX + badgeW * 0.44;
      const arrowTipY = badgeY - pk.s(4.5);

      ctx.fillStyle = '#9A3412';
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = pk.lw(1.4);
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, pk.s(5));
      ctx.fill();
      ctx.stroke();

      // Upward stem arrow pointing directly into the bottom of the top-right button
      ctx.fillStyle = '#9A3412';
      ctx.beginPath();
      ctx.moveTo(arrowX - pk.s(4), badgeY + pk.s(0.8));
      ctx.lineTo(arrowX, arrowTipY);
      ctx.lineTo(arrowX + pk.s(4), badgeY + pk.s(0.8));
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = pk.lw(1.3);
      ctx.beginPath();
      ctx.moveTo(arrowX - pk.s(4), badgeY + pk.s(0.4));
      ctx.lineTo(arrowX, arrowTipY);
      ctx.lineTo(arrowX + pk.s(4), badgeY + pk.s(0.4));
      ctx.stroke();

      ctx.fillStyle = '#FFFDF5';
      ctx.font = `900 ${pk.font(7.8, 6.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(
        ctx,
        this.strapsRemaining <= 0 ? '点此免费领' : '点此绑紧',
        badgeX + badgeW * 0.5,
        badgeY + badgeH * 0.53,
        badgeW - pk.s(6)
      );

      // 3) Animated cartoon vector tapping hand at bottom-right rim of pk.strapRect
      const tapCycle = reduced ? 0 : (this.visualTime * 1.65) % 1;
      const tapDip = reduced ? 0 : Math.sin(tapCycle * Math.PI * 2);
      const tapPress = reduced ? 0 : Math.max(0, -tapDip);
      const tipX = sr.x + sr.w - pk.s(11);
      const tipY = sr.y + sr.h - pk.s(4);

      // Small white-gold tap ripple right on the button edge when the hand presses down
      if (!reduced && tapPress > 0.25) {
        const rp = (tapPress - 0.25) / 0.75;
        ctx.strokeStyle = `rgba(255, 253, 245, ${0.85 * (1 - rp * 0.6)})`;
        ctx.lineWidth = pk.lw(1.8);
        ctx.beginPath();
        ctx.arc(tipX, tipY, pk.s(3 + rp * 7.5), 0, Math.PI * 2);
        ctx.stroke();
      }

      const handOffset = reduced ? 0 : (1 - tapPress) * pk.s(4.5);
      ctx.save();
      ctx.translate(tipX + handOffset * 0.45, tipY + handOffset);
      ctx.rotate(-0.36);
      const hs = pk.s(1);
      // Soft drop shadow
      ctx.fillStyle = 'rgba(40, 22, 10, 0.24)';
      ctx.beginPath();
      ctx.ellipse(hs * 2.5, hs * 12, hs * 6.5, hs * 4.8, 0, 0, Math.PI * 2);
      ctx.fill();
      // Cartoon white gloved pointing hand (index finger pointing up at (0, 0))
      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = pk.lw(1.7);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(hs * 2.3, hs * 0.2, hs * 2.5, hs * 3.2);
      ctx.lineTo(hs * 2.8, hs * 7.2);
      // Curled side fingers
      ctx.quadraticCurveTo(hs * 5.6, hs * 6.4, hs * 6.4, hs * 8.4);
      ctx.quadraticCurveTo(hs * 8.2, hs * 8.2, hs * 8.4, hs * 10.6);
      // Palm outer curve
      ctx.quadraticCurveTo(hs * 8.8, hs * 15.2, hs * 4.2, hs * 16.2);
      ctx.lineTo(hs * -1.4, hs * 16.2);
      // Thumb on left side
      ctx.quadraticCurveTo(hs * -5.8, hs * 14.6, hs * -6.4, hs * 11.2);
      ctx.quadraticCurveTo(hs * -6.8, hs * 9.0, hs * -4.2, hs * 8.8);
      ctx.lineTo(hs * -2.4, hs * 9.6);
      ctx.lineTo(hs * -2.3, hs * 3.2);
      ctx.quadraticCurveTo(hs * -2.1, hs * 0.2, 0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Amber wristband cuff
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.roundRect(hs * -2.0, hs * 15.6, hs * 7.0, hs * 3.2, hs * 1.4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    this.renderTutorialOverlay(ctx);
    if (packingTip) this.renderTutorialHint(ctx, packingTip);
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
    const vm = this.getViewportMetrics();
    const cx = w * 0.5;
    const hz = vm.horizonY;
    const ws = (v: number) => viewportAdapter.ws(v);
    ctx.save();
    if (district.specialMechanic === 'crosswind') {
      const tint = ctx.createLinearGradient(0, 0, 0, h);
      tint.addColorStop(0, 'rgba(14, 116, 144, 0.18)');
      tint.addColorStop(0.55, 'rgba(14, 116, 144, 0.04)');
      tint.addColorStop(1, 'rgba(8, 47, 73, 0.18)');
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, w, h);

      // Water strips along the road edges
      const stripW = ws(34);
      for (const [wx, dir] of [
        [0, 1],
        [w - stripW, -1],
      ] as const) {
        ctx.fillStyle = 'rgba(14, 116, 144, 0.2)';
        ctx.fillRect(wx, hz + ws(140), stripW, Math.max(0, h - hz - ws(140)));
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.38)';
        ctx.lineWidth = vm.lw(1.4);
        for (let i = 0; i < 7; i++) {
          const yy = hz + ws(165) + i * ws(44) + Math.sin(this.visualTime * 1.8 + i) * ws(3);
          ctx.beginPath();
          ctx.moveTo(wx + ws(5), yy);
          ctx.quadraticCurveTo(wx + ws(17) * dir, yy - ws(3), wx + ws(29), yy);
          ctx.stroke();
        }
      }

      // Simple container cranes in the upper corners
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = vm.lw(3);
      for (const [kx, dir] of [
        [ws(44), 1],
        [w - ws(44), -1],
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(kx, hz + ws(10));
        ctx.lineTo(kx, hz + ws(102));
        ctx.moveTo(kx - ws(20) * dir, hz + ws(102));
        ctx.lineTo(kx + ws(20) * dir, hz + ws(102));
        ctx.moveTo(kx, hz + ws(20));
        ctx.lineTo(kx + ws(36) * dir, hz + ws(20));
        ctx.lineTo(kx + ws(36) * dir, hz + ws(38));
        ctx.stroke();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.fillRect(kx + ws(18) * dir, hz + ws(38), ws(18) * dir, ws(10));
      }

      // Gulls
      ctx.strokeStyle = 'rgba(255, 253, 245, 0.75)';
      ctx.lineWidth = vm.lw(1.6);
      for (let i = 0; i < 3; i++) {
        const gx = cx - ws(108) + i * ws(86) + Math.sin(this.visualTime * 0.6 + i) * ws(8);
        const gy = hz + ws(54) + i * ws(14) + Math.cos(this.visualTime * 0.8 + i) * ws(3);
        ctx.beginPath();
        ctx.arc(gx, gy, ws(5), Math.PI * 1.1, Math.PI * 1.9);
        ctx.arc(gx + ws(10), gy, ws(5), Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      }

      // Wet plank walkway on the left edge
      ctx.fillStyle = 'rgba(120, 83, 58, 0.45)';
      ctx.fillRect(ws(8), hz + ws(170), ws(58), ws(126));
      ctx.strokeStyle = 'rgba(58, 33, 17, 0.42)';
      ctx.lineWidth = vm.lw(1.5);
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(ws(10), hz + ws(182) + i * ws(24));
        ctx.lineTo(ws(64), hz + ws(182) + i * ws(24));
        ctx.stroke();
      }

      // Fish cart + dock worker
      const dockPropY = Math.min(h - vm.botPad - ws(120), hz + ws(318));
      ctx.fillStyle = 'rgba(15, 118, 110, 0.8)';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.lineWidth = vm.lw(2);
      ctx.beginPath();
      ctx.roundRect(ws(12), dockPropY, ws(72), ws(32), ws(8));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.arc(ws(40), dockPropY - ws(8), ws(10), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFDF5';
      ctx.font = `bold ${vm.font(8, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, '鲜鱼', ws(48), dockPropY + ws(20));
      ctx.fillStyle = '#E0F2FE';
      ctx.fillRect(ws(72), dockPropY + ws(28), ws(12), ws(12));

      ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
      ctx.font = `bold ${vm.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(ctx, '江边码头', ws(10), hz + ws(132));
    } else {
      const tint = ctx.createLinearGradient(0, 0, 0, h);
      tint.addColorStop(0, 'rgba(120, 63, 4, 0.2)');
      tint.addColorStop(0.55, 'rgba(120, 63, 4, 0.04)');
      tint.addColorStop(1, 'rgba(41, 37, 36, 0.18)');
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, w, h);

      // Distant mountain ridges spanning full viewport width
      ctx.fillStyle = 'rgba(30, 41, 59, 0.32)';
      ctx.beginPath();
      ctx.moveTo(0, hz + ws(90));
      ctx.lineTo(w * 0.13, hz + ws(36));
      ctx.lineTo(w * 0.26, hz + ws(72));
      ctx.lineTo(w * 0.4, hz + ws(18));
      ctx.lineTo(w * 0.55, hz + ws(72));
      ctx.lineTo(w * 0.7, hz + ws(26));
      ctx.lineTo(w * 0.86, hz + ws(70));
      ctx.lineTo(w, hz + ws(38));
      ctx.lineTo(w, hz + ws(140));
      ctx.lineTo(0, hz + ws(140));
      ctx.closePath();
      ctx.fill();

      // Station roof and platform sign on the right edge
      ctx.fillStyle = 'rgba(15, 23, 42, 0.58)';
      ctx.fillRect(w - ws(46), hz + ws(102), ws(46), ws(8));
      ctx.fillRect(w - ws(42), hz + ws(110), ws(5), ws(52));
      ctx.fillRect(w - ws(14), hz + ws(110), ws(5), ws(52));
      ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
      ctx.font = `bold ${vm.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'right';
      ResourceManager.drawText(ctx, '山城站', w - ws(10), hz + ws(98));

      // Distant train + platform crowd
      const trainW = Math.min(w * 0.7, ws(218));
      const trainX = cx - trainW * 0.5;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
      ctx.beginPath();
      ctx.roundRect(trainX, hz + ws(16), trainW, ws(30), ws(8));
      ctx.fill();
      ctx.fillStyle = 'rgba(253, 230, 138, 0.65)';
      for (let i = 0; i < 6; i++) ctx.fillRect(trainX + ws(10) + i * (trainW / 6.4), hz + ws(25), ws(18), ws(10));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
      ctx.fillRect(trainX - ws(8), hz + ws(40), trainW + ws(16), ws(4));

      for (let i = 0; i < 3; i++) {
        const px = w - ws(88) + i * ws(20);
        const py = hz + ws(144) + (i % 2) * ws(7);
        ctx.fillStyle = i === 1 ? '#FDE68A' : '#E0F2FE';
        ctx.beginPath();
        ctx.arc(px, py, ws(5), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
        ctx.fillRect(px - ws(4), py + ws(5), ws(8), ws(15));
      }

      // Luggage cart
      const cartY = Math.min(h - vm.botPad - ws(120), hz + ws(330));
      ctx.fillStyle = 'rgba(120, 83, 58, 0.85)';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
      ctx.lineWidth = vm.lw(2);
      ctx.beginPath();
      ctx.roundRect(ws(18), cartY, ws(58), ws(30), ws(7));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#B45309';
      ctx.fillRect(ws(24), cartY - ws(16), ws(16), ws(18));
      ctx.fillRect(ws(44), cartY - ws(12), ws(18), ws(14));
      ctx.strokeRect(ws(24), cartY - ws(16), ws(16), ws(18));
      ctx.strokeRect(ws(44), cartY - ws(12), ws(18), ws(14));

      // Slope chevrons on both road edges
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.55)';
      ctx.lineWidth = vm.lw(2);
      for (let i = 0; i < 4; i++) {
        const yy = hz + ws(178) + i * ws(54) + Math.sin(this.visualTime * 1.2 + i) * ws(2);
        for (const xx of [ws(42), w - ws(42)]) {
          ctx.beginPath();
          ctx.moveTo(xx - ws(7), yy + ws(7));
          ctx.lineTo(xx, yy);
          ctx.lineTo(xx + ws(7), yy + ws(7));
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private renderDriving(ctx: CanvasRenderingContext2D): void {
    this.tutorialSkipHit = null;
    this.syncDrivingViewport();
    const dl = this.getDrivingControlsLayout();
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
    const logicalW = dl.w;
    const logicalH = dl.h;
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
          this.renderTerrainGates(layerCtx, -Infinity, splitY, logicalH, roadBounds, 'behind');
          this.parcelPhysics.render(layerCtx, roadBounds.horizonY, logicalH, -Infinity, splitY);
          this.renderGroundCounterLeanCue(layerCtx);
        },
        renderInFrontOfPlayer: (layerCtx, splitY) => {
          this.obstacleManager.renderLayer(layerCtx, splitY, Infinity);
          this.suddenEventManager.renderLayer(layerCtx, splitY, Infinity);
          this.renderTerrainGates(layerCtx, splitY, Infinity, logicalH, roadBounds, 'front');
          this.parcelPhysics.render(layerCtx, roadBounds.horizonY, logicalH, splitY, Infinity);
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
      dl.playerY - 32,
      125,
      dl.cx,
      Math.round(dl.h * 0.58),
      Math.max(dl.w, dl.h) * 0.65
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, this.phase === 'phase2' ? 'rgba(15, 12, 32, 0.34)' : 'rgba(58, 33, 17, 0.16)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, dl.w, dl.h);

    // --- Top Logistics-Ticket HUD via HUDManager (drawn 100% on Canvas) ---
    const hudPerks: string[] = [];
    if (this.runFanColdChain) hudPerks.push('❄️风冷保鲜');
    if (this.runHeavyBulldozer) hudPerks.push('🚜重装压路');
    if (this.runTopDownOrderBonus && this.getActiveLevelConfig().level >= 5) hudPerks.push('✨顺手揭顶');
    if (this.runSynergyParcelIds.size > 0) hudPerks.push('⚡顺路氮气');
    if (this.runFragileShieldCharges > 0) hudPerks.push('🛡️护顶气囊');
    if (this.runTowerHeavyLow) hudPerks.push('⚓重锚稳塔');
    if (this.runCantileverCount > 0) hudPerks.push('🎪半格×1.5');
    if (this.runUrgentTopBonus && this.getActiveLevelConfig().level > 4) hudPerks.push('🚀急件+3s');

    this.hudManager.renderDrivingHUD(ctx, {
      drivingTime: this.drivingTime,
      maxDrivingTime: this.maxDrivingTime,
      runTotal: this.getRunTotal(),
      runDeliveries: this.runDeliveries,
      totalOrders: this.runTotalOrders,
      routeDeliveries: this.runRouteDeliveries,
      goalDeliveries: this.getActiveLevelConfig().goalDeliveries,
      bonusDeliveries: this.runBonusDeliveries,
      trackRouteGoal: this.tracksRouteGoalOnly(),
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
      activePerks: hudPerks,
      synergyDashTimer: this.synergyDashTimer,
      width: dl.w,
      topPad: dl.topPad,
    });

    if (this.districtTutorialTimer > 0 && this.departCountdown <= 0) {
      this.renderTutorialHint(ctx, { text: this.districtTutorialText, y: dl.playerY - viewportAdapter.ws(80) });
    }

    // Dynamic Tutorial Obstacle Collision-Mapped Guidance Arrows (Level 1)
    if (this.departCountdown <= 0 && this.currentLevel === 1 && this.tutorialActive() && !this.tutorialSwiped) {
      const playerY = this.driving.getPlayerScreenY();
      this.obstacleManager.pool.forEachActive((obs) => {
        if (obs.cleared || obs.y > playerY + 40 || obs.y < dl.horizonY) return;
        const pos = this.obstacleManager.getPerspectiveTransform(obs);
        const dist = playerY - pos.y;
        if (dist > 0 && dist < 320) {
          const pulse = 0.8 + 0.35 * Math.sin(this.visualTime * 12);
          const scale = (0.7 + 0.3 * Math.min(1, dist / 250)) * pulse;
          ctx.save();
          ctx.translate(pos.x, pos.y - 36 * scale);
          ctx.scale(scale, scale);
          ctx.fillStyle = '#DC2626';
          ctx.strokeStyle = '#FFFDF5';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(0, 16);
          ctx.lineTo(-14, -6);
          ctx.lineTo(-5, -6);
          ctx.lineTo(-5, -20);
          ctx.lineTo(5, -20);
          ctx.lineTo(5, -6);
          ctx.lineTo(14, -6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#FFFDF5';
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'center';
          ResourceManager.drawText(ctx, '避让!', 0, -28);
          ctx.restore();
        }
      });
    }

    // Starting grid checkered line while waiting on the departure countdown
    if (this.departCountdown > 0) {
      ctx.save();
      const startY = dl.playerY + viewportAdapter.ws(32);
      const sqW = viewportAdapter.ws(18);
      const lineStartX = dl.cx - 6 * sqW;
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 253, 245, 0.88)' : 'rgba(74, 44, 24, 0.85)';
        ctx.fillRect(lineStartX + i * sqW, startY, sqW, viewportAdapter.ws(7));
        ctx.fillStyle = i % 2 === 0 ? 'rgba(74, 44, 24, 0.85)' : 'rgba(255, 253, 245, 0.88)';
        ctx.fillRect(lineStartX + i * sqW, startY + viewportAdapter.ws(7), sqW, viewportAdapter.ws(7));
      }
      ctx.restore();
    }

    // Dynamic weather shift alert pill & sudden road emergency alert banner
    if (this.departCountdown <= 0) {
      if (this.suddenEventManager.event.active) {
        this.suddenEventManager.renderAlertBanner(ctx, dl.w, dl.topPad + dl.s(114));
      } else if (this.weatherAlert) {
        const a = Math.min(1, this.weatherAlert.timer * 2.5);
        const wy = dl.topPad + dl.s(118);
        const ww = Math.min(dl.stageWidth - dl.s(36), dl.s(291));
        const wh = dl.s(22);
        ctx.save();
        ctx.globalAlpha = a;
        spriteManager.drawCelPanel(ctx, dl.cx - ww * 0.5, wy, ww, wh, wh * 0.5, '#FFFDF5', '#FDE68A', dl.lw(2));
        ctx.fillStyle = this.weatherAlert.color;
        ctx.font = `bold ${dl.font(10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, this.weatherAlert.text, dl.cx, wy + wh * 0.5, ww - dl.s(16));
        ctx.restore();
      } else if (!this.driving.gateBanner) {
        const nextTerrain = this.terrainGates.find(
          (g) => !g.resolved && g.y > roadBounds.horizonY + 8 && g.y < dl.playerY - dl.s(28)
        );
        if (nextTerrain) {
          const isHeight = nextTerrain.kind === 'height_bar';
          const liveH = this.getLiveTowerHeight();
          const wideInfo = this.getLiveNarrowAlleyViolation();
          const willPass = isHeight ? liveH <= nextTerrain.clearanceHeight : !wideInfo.wide;
          const wy = dl.topPad + dl.s(118);
          const ww = Math.min(dl.stageWidth - dl.s(36), dl.s(286));
          const wh = dl.s(22);
          ctx.save();
          spriteManager.drawCelPanel(
            ctx,
            dl.cx - ww * 0.5,
            wy,
            ww,
            wh,
            wh * 0.5,
            willPass ? '#ECFDF5' : '#FEF2F2',
            willPass ? '#4ADE80' : '#F87171',
            dl.lw(2)
          );
          ctx.fillStyle = willPass ? '#15803D' : '#DC2626';
          ctx.font = `bold ${dl.font(10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const tMsg = isHeight
            ? willPass
              ? `🚧 前方限高${nextTerrain.clearanceHeight}格 · 当前${liveH}格 ✓稳过`
              : `🚧 前方限高${nextTerrain.clearanceHeight}格 · 塔高${liveH}格! 按刹车减伤`
            : willPass
              ? '🧱 前方窄巷 · 车身紧凑 ✓稳过'
              : `🧱 前方窄巷 · ${wideInfo.reason === 'side' ? '侧挂' : '货箱'}偏宽! 按刹车减伤`;
          ResourceManager.drawText(ctx, tMsg, dl.cx, wy + wh * 0.5, ww - dl.s(16));
          ctx.restore();
        }
      }
    }

    // First-second safe start pill (zero obstacles) + Level Tutorial / Level 3 roadside pickup prompt
    const levelCfg = this.getActiveLevelConfig();
    const safeRem = this.obstacleManager.getSafeRemaining();
    if (this.departCountdown <= 0 && safeRem > 0) {
      const sy = dl.topPad + dl.s(204);
      const sw = Math.min(dl.stageWidth - dl.s(40), dl.s(199));
      const sh = dl.s(22);
      ctx.save();
      ctx.globalAlpha = Math.min(1, safeRem * 2.2);
      spriteManager.drawCelPanel(ctx, dl.cx - sw * 0.5, sy, sw, sh, sh * 0.5, '#ECFDF5', '#86EFAC', dl.lw(1.8));
      ctx.fillStyle = '#15803D';
      ctx.font = `bold ${dl.font(10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `🛡 起步安全区 · 无路障 ${safeRem.toFixed(1)}s`, dl.cx, sy + sh * 0.5, sw - dl.s(12));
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
        const ty = dl.topPad + dl.s(146);
        const tw = Math.min(dl.stageWidth - dl.s(36), dl.s(327));
        const th = dl.s(26);
        ctx.save();
        const tutText =
          levelCfg.level === 3 && this.runRoadPickups > 0
            ? `✅ 已成功揽收临时单！共送达 ${this.runDeliveries}/${levelCfg.goalDeliveries} 单通关`
            : levelCfg.tutorialSteps.driving;
        spriteManager.drawCelPanel(ctx, dl.cx - tw * 0.5, ty, tw, th, dl.s(12), '#ECFDF5', '#4ADE80', dl.lw(2));
        ctx.fillStyle = '#166534';
        ctx.font = `bold ${dl.font(10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, tutText, dl.cx, ty + th * 0.5, tw - dl.s(16));
        ctx.restore();
        this.tutorialSkipHit = null;
      }
    }

    // --- Route-choice banner: compact non-occluding header strip ---
    const gate = this.driving.gateBanner;
    if (gate && this.departCountdown <= 0) {
      const alpha = Math.max(0, Math.min(1, gate.timer * 3));
      const hasRightTags =
        this.fragileDurability > 0 ||
        this.freshTimer > 0 ||
        this.synergyDashTimer > 0 ||
        this.runSynergyParcelIds.size > 0 ||
        this.runFragileShieldCharges > 0 ||
        this.runTowerHeavyLow ||
        this.runCantileverCount > 0 ||
        this.runFanColdChain ||
        this.runHeavyBulldozer ||
        this.runTopDownOrderBonus ||
        (this.runUrgentTopBonus && this.getActiveLevelConfig().level > 4);
      const gy = dl.topPad + dl.s(122);
      const gw = hasRightTags
        ? Math.max(dl.s(196), dl.stageWidth - dl.s(122))
        : Math.min(dl.stageWidth - dl.s(28), dl.s(306));
      const gh = dl.s(30);
      const gx = hasRightTags ? dl.stageLeft + dl.s(10) : dl.cx - gw * 0.5;
      const gcx = gx + gw * 0.5;
      const sideColW = gw * 0.44;
      ctx.save();
      ctx.globalAlpha = alpha;
      ResourceManager.drawCreamPanel(ctx, gx, gy, gw, gh, dl.s(10));

      const singleGate = !gate.left || !gate.right;
      if (singleGate) {
        const only = (gate.left ?? gate.right)!;
        const lane = only.lane;
        const arrow = lane === 0 ? '←' : '→';
        const secs = this.orderPatienceSec(only.orderId);
        const urgency = only.urgency ?? 'normal';
        const prefix = urgency === 'express' ? '⚡' : urgency === 'priority' ? '★' : '';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = urgency === 'express' || secs <= 6 ? '#DC2626' : INK;
        ctx.font = `bold ${dl.font(11.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        const arrowLeft = lane === 0 ? `${arrow} ` : '';
        const arrowRight = lane === 2 ? ` ${arrow}` : '';
        ResourceManager.drawText(
          ctx,
          `${arrowLeft}${prefix}${only.customerName || only.label} · ¥${only.reward} · ${secs}s${arrowRight}`,
          gcx,
          gy + gh * 0.52,
          gw - dl.s(18)
        );
      } else {
        ctx.textBaseline = 'middle';
        if (gate.left) {
          const leftSecs = this.orderPatienceSec(gate.left.orderId);
          const leftUrgency = gate.left.urgency ?? 'normal';
          const leftPrefix = leftUrgency === 'express' ? '⚡' : leftUrgency === 'priority' ? '★' : '';
          ctx.textAlign = 'left';
          ctx.fillStyle = leftUrgency === 'express' || leftSecs <= 6 ? '#DC2626' : INK;
          ctx.font = `bold ${dl.font(10.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ResourceManager.drawText(
            ctx,
            `← ${leftPrefix}${gate.left.customerName || gate.left.label} ¥${gate.left.reward}·${leftSecs}s`,
            gx + dl.s(10),
            gy + gh * 0.52,
            sideColW
          );
        }
        if (gate.right) {
          const rightSecs = this.orderPatienceSec(gate.right.orderId);
          const rightUrgency = gate.right.urgency ?? 'normal';
          const rightPrefix = rightUrgency === 'express' ? '⚡' : rightUrgency === 'priority' ? '★' : '';
          ctx.textAlign = 'right';
          ctx.fillStyle = rightUrgency === 'express' || rightSecs <= 6 ? '#DC2626' : INK;
          ctx.font = `bold ${dl.font(10.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ResourceManager.drawText(
            ctx,
            `${rightPrefix}${gate.right.customerName || gate.right.label} ¥${gate.right.reward}·${rightSecs}s →`,
            gx + gw - dl.s(10),
            gy + gh * 0.52,
            sideColW
          );
        }
        ctx.strokeStyle = 'rgba(74, 44, 24, 0.24)';
        ctx.lineWidth = dl.lw(1.4);
        ctx.beginPath();
        ctx.moveTo(gcx, gy + dl.s(6));
        ctx.lineTo(gcx, gy + gh - dl.s(6));
        ctx.stroke();
      }
      ctx.restore();
    }

    // --- Current target chip: keeps the next drop-off visible between gates ---
    if (
      !gate &&
      !this.doorstep &&
      this.departCountdown <= 0 &&
      !this.pendingPickup.active &&
      !this.getTutorialHint()
    ) {
      this.renderTargetChip(ctx);
    }

    // Rear-view cargo window + one-off first-delivery ribbon
    if (this.departCountdown <= 0) {
      this.renderCargoWindow(ctx);
      this.renderFirstDeliveryRibbon(ctx);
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
      const yLift = (1 - appear) * dl.s(10);
      const isUnboxBeat = elapsed >= 1.05;
      const dy = dl.topPad + dl.s(144);
      const dw = Math.min(dl.stageWidth - dl.s(28), dl.s(335));
      const dh = dl.s(72);
      const dx = dl.cx - dw * 0.5;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(0, yLift);

      ResourceManager.drawCreamPanel(ctx, dx, dy, dw, dh, dl.s(14));

      // Doorplate / Landmark header badge
      const badgeX = dx + dl.s(68);
      const badgeW = Math.min(dl.s(142), dw - dl.s(126));
      ctx.fillStyle = d.unboxOutcome === 'oops' ? '#FEE2E2' : d.unboxOutcome === 'cat_hijack' ? '#FFEDD5' : '#FEF3C7';
      ctx.strokeStyle = d.unboxOutcome === 'oops' ? '#DC2626' : '#D97706';
      ctx.lineWidth = dl.lw(1.4);
      ctx.beginPath();
      ctx.roundRect(badgeX, dy + dl.s(6), badgeW, dl.s(17), dl.s(8.5));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = d.unboxOutcome === 'oops' ? '#B91C1C' : '#92400E';
      ctx.font = `bold ${dl.font(8.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `🚪 ${d.landmarkLabel} · ${d.storyTitle}`, badgeX + badgeW * 0.5, dy + dl.s(14.8), badgeW - dl.s(8));

      // Customer portrait at doorstep: codex neighbour in person, or a generic proxy contact.
      if (d.recipientRole) {
        ResourceManager.drawTransientCharacter(
          ctx,
          dx + dl.s(34),
          dy + dh - dl.s(4),
          {
            portrait: (d.recipientPortrait ?? 'staff') as 'guard' | 'vendor' | 'courier' | 'worker' | 'cleaner' | 'staff',
            color: d.recipientColor ?? '#FACC15',
          },
          1.02 * dl.sf,
          this.visualTime
        );
      } else {
        ResourceManager.drawNeighborCharacter(
          ctx,
          dx + dl.s(34),
          dy + dh - dl.s(2),
          d.customerId as NeighborProfile['id'],
          1.04 * dl.sf,
          true,
          this.visualTime,
          isUnboxBeat ? 'signature' : 'wave'
        );
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = `bold ${dl.font(12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, 
        isUnboxBeat ? `${d.name} · 开箱现场` : `${d.name} 签收了${d.parcelName}`,
        badgeX,
        dy + dh * 0.49,
        dw - dl.s(144)
      );

      if (isUnboxBeat) {
        const outcomeTag =
          d.unboxOutcome === 'cat_hijack'
            ? '🐱 劫箱!'
            : d.unboxOutcome === 'oops'
            ? '💥 破损!'
            : '✨ 惊喜!';
        ctx.fillStyle = d.unboxOutcome === 'oops' ? '#DC2626' : '#B45309';
        ctx.font = `bold ${dl.font(10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, `${outcomeTag} ${d.unboxLine}`, badgeX, dy + dh * 0.76, dw - dl.s(84));
      } else {
        ctx.fillStyle = '#6B4226';
        ctx.font = `${dl.font(10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, `“${d.line}”`, badgeX, dy + dh * 0.76, dw - dl.s(84));
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = d.satisfactionTone === 'quest' ? '#6D28D9' : '#15803D';
      ctx.font = `bold ${dl.font(14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, `+¥${d.payout}`, dx + dw - dl.s(12), dy + dl.s(18));
      ctx.fillStyle =
        d.satisfactionTone === 'quest'
          ? '#7C3AED'
          : d.satisfactionTone === 'love'
            ? '#BE185D'
            : d.satisfactionTone === 'bad'
              ? '#DC2626'
              : '#8C6239';
      ctx.font = `bold ${dl.font(8.2, 7.6)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        d.satisfactionText || d.door || '已签收',
        dx + dw - dl.s(12),
        dy + dl.s(35),
        dl.s(118)
      );
      ctx.restore();
    }

    // Big high-visibility "扑救!" catch rescue CTA when parcel(s) are slipping
    if (this.towerDrop && this.departCountdown <= 0) {
      const catchRem = this.towerDrop.timer - (TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow);
      const topSlipItem = this.towerDrop.items[this.towerDrop.items.length - 1];
      if (catchRem > 0 && topSlipItem) {
        const ratio = Math.max(0, Math.min(1, catchRem / TOWER_PHYSICS.catchWindow));
        const flash = platform.getReducedMotion() ? 1 : 0.85 + Math.sin(this.visualTime * 22) * 0.15;
        const tdy = Math.round(dl.h * 0.37);
        const tdw = Math.min(dl.stageWidth - dl.s(36), dl.s(264));
        const tdh = dl.s(52);
        const tdx = dl.cx - tdw * 0.5;
        ctx.save();
        ctx.globalAlpha = flash;
        spriteManager.drawCelPanel(ctx, tdx, tdy, tdw, tdh, dl.s(14), '#FEF08A', '#F59E0B', dl.lw(2.8));
        ctx.fillStyle = '#B91C1C';
        ctx.font = `bold ${dl.font(14, 10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const catchPrompt =
          this.towerDrop.items.length >= 2
            ? `🖐 连点两下扑救！(${this.towerDrop.items.length}件连环滑落)`
            : this.towerDrop.totalCount >= 2
              ? `⚡ 再点一下完成双连扑救！(${topSlipItem.parcel.name})`
              : `🖐 点屏幕扑救！(${topSlipItem.parcel.name})`;
        ResourceManager.drawText(ctx, catchPrompt, dl.cx, tdy + tdh * 0.38, tdw - dl.s(14));
        // Rescue countdown bar
        const barW = tdw - dl.s(40);
        ctx.fillStyle = 'rgba(74, 44, 24, 0.25)';
        ctx.fillRect(dl.cx - barW * 0.5, tdy + tdh * 0.72, barW, dl.s(6));
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(dl.cx - barW * 0.5, tdy + tdh * 0.72, barW * ratio, dl.s(6));
        ctx.restore();
      }
    }

    // Active 1.5s gust/curve counter-lean HUD pill prompt
    if (this.counterLeanChallenge.active && this.departCountdown <= 0 && !this.towerDrop) {
      const ch = this.counterLeanChallenge;
      const counterDir: -1 | 1 = ch.leanDir < 0 ? 1 : -1;
      const ratio = Math.max(0, Math.min(1, ch.timer / ch.maxTimer));
      const py = Math.round(dl.h * 0.44);
      const pw = Math.min(dl.stageWidth - dl.s(44), dl.s(244));
      const ph = dl.s(42);
      const px = dl.cx - pw * 0.5;
      ctx.save();
      spriteManager.drawCelPanel(ctx, px, py, pw, ph, dl.s(13), '#E0F2FE', '#0284C7', dl.lw(2.5));
      ctx.fillStyle = '#0369A1';
      ctx.font = `900 ${dl.font(12.5, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const kindTitle = ch.kind === 'gust' ? '🌬 阵风侧吹!' : '↩ 急弯甩尾!';
      const dirCmd = counterDir > 0 ? '向右划压车 ➡ / 刹车' : '⬅ 向左划压车 / 刹车';
      ResourceManager.drawText(ctx, `${kindTitle} ${dirCmd}`, dl.cx, py + ph * 0.37, pw - dl.s(14));
      const barW = pw - dl.s(36);
      ctx.fillStyle = 'rgba(2, 132, 199, 0.2)';
      ctx.fillRect(dl.cx - barW * 0.5, py + ph * 0.72, barW, dl.s(5));
      ctx.fillStyle = ratio < 0.35 ? '#DC2626' : '#0284C7';
      ctx.fillRect(dl.cx - barW * 0.5, py + ph * 0.72, barW * ratio, dl.s(5));
      ctx.restore();
    }

    ctx.save();
    ctx.textBaseline = 'middle';

    const driveMech = this.getActiveLevelConfig().mechanics;
    const festivalRun = this.isFestivalChallenge ? getFestivalById(this.activeFestival) : null;
    const topBadgeY = dl.topPad + dl.s(96);
    const topBadgeW = Math.min(dl.stageWidth - dl.s(44), dl.s(211));
    const topBadgeX = dl.cx - topBadgeW * 0.5;
    const topBadgeH = dl.s(20);
    if (festivalRun && this.departCountdown <= 0) {
      spriteManager.drawCelPanel(ctx, topBadgeX, topBadgeY, topBadgeW, topBadgeH, topBadgeH * 0.5, festivalRun.bg, festivalRun.border, dl.lw(1.8));
      ctx.fillStyle = festivalRun.border;
      ctx.font = `bold ${dl.font(9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `🎉 ${festivalRun.name} · 目标 5 单`, dl.cx, topBadgeY + topBadgeH * 0.5, topBadgeW - dl.s(12));
    } else if (this.challengeMode) {
      spriteManager.drawCelPanel(ctx, topBadgeX, topBadgeY, topBadgeW, topBadgeH, topBadgeH * 0.5, '#FCE7F3', '#DB2777', dl.lw(1.8));
      ctx.fillStyle = '#9D174D';
      ctx.font = `bold ${dl.font(9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, 
        this.challengeMode === 'daily'
          ? '🎯 每日挑战 · 目标 5 单'
          : '🏁 无尽冲分 · 时间随送达增加',
        dl.cx,
        topBadgeY + topBadgeH * 0.5,
        topBadgeW - dl.s(12)
      );
    } else {
      const special = this.getActiveDistrict();
      if (special.specialMechanic && this.departCountdown <= 0) {
        spriteManager.drawCelPanel(ctx, topBadgeX, topBadgeY, topBadgeW, topBadgeH, topBadgeH * 0.5, '#ECFEFF', special.accentColor, dl.lw(1.8));
        ctx.fillStyle = special.accentColor;
        ctx.font = `bold ${dl.font(9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, 
          special.specialMechanic === 'crosswind'
            ? '🌊 码头横风 · 路面湿滑'
            : '⛰ 山城坡道 · 重心漂移',
          dl.cx,
          topBadgeY + topBadgeH * 0.5,
          topBadgeW - dl.s(12)
        );
      }
    }

    // Queued orders: only shown between gates/doorstep so banners never stack over road gates.
    const queued = this.activeDeliveryOrders.filter((o) => !o.delivered && !o.patienceStarted);
    if (queued.length > 0 && this.departCountdown <= 0 && !this.driving.gateBanner && !this.doorstep) {
      const next = queued[0];
      const hasRightTags =
        this.fragileDurability > 0 ||
        this.freshTimer > 0 ||
        this.synergyDashTimer > 0 ||
        this.runSynergyParcelIds.size > 0 ||
        this.runFragileShieldCharges > 0 ||
        this.runTowerHeavyLow ||
        this.runCantileverCount > 0 ||
        this.runFanColdChain ||
        this.runHeavyBulldozer ||
        this.runTopDownOrderBonus ||
        (this.runUrgentTopBonus && this.getActiveLevelConfig().level > 4);
      const qy = dl.topPad + dl.s(154);
      const qw = hasRightTags
        ? Math.max(dl.s(188), dl.stageWidth - dl.s(124))
        : Math.min(dl.stageWidth - dl.s(36), dl.s(250));
      const qh = dl.s(20);
      const qx = hasRightTags ? dl.stageLeft + dl.s(10) : dl.cx - qw * 0.5;
      ctx.fillStyle = 'rgba(74, 44, 24, 0.24)';
      ctx.beginPath();
      ctx.roundRect(qx, qy + dl.s(2), qw, qh, qh * 0.5);
      ctx.fill();
      spriteManager.drawCelPanel(ctx, qx, qy, qw, qh, qh * 0.5, '#FFFDF5', '#EADBC0', dl.lw(1.6));
      ctx.fillStyle = '#78553A';
      ctx.font = `bold ${dl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `排队 ${queued.length} 单 · 下一单：${next.customerName}`, qx + qw * 0.5, qy + qh * 0.5, qw - dl.s(12));
    }

    if (this.assistBonusActive && this.departCountdown <= 0) {
      const ay = dl.topPad + dl.s(232);
      const aw = Math.min(dl.stageWidth - dl.s(60), dl.s(159));
      const ah = dl.s(20);
      spriteManager.drawCelPanel(ctx, dl.cx - aw * 0.5, ay, aw, ah, ah * 0.5, '#ECFDF5', '#4ADE80', dl.lw(1.8));
      ctx.fillStyle = '#15803D';
      ctx.font = `bold ${dl.font(9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '💪 熟练加成 · 本局 +5s', dl.cx, ay + ah * 0.5);
    }

    // Shared cel-shaded circular control button builder for both sides
    const showControls = !levelCfg.isTutorial && this.departCountdown <= 0;
    const drawRoundBtn = (
      bcx: number,
      bcy: number,
      br: number,
      label: string,
      sub: string,
      color: string,
      pressed: boolean
    ) => {
      ctx.fillStyle = 'rgba(74, 44, 24, 0.3)';
      ctx.beginPath();
      ctx.arc(bcx, bcy + dl.s(4), br, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = dl.lw(3);
      ctx.beginPath();
      ctx.arc(bcx, bcy, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(bcx, bcy, Math.max(4, br - dl.s(6)), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(74, 44, 24, 0.35)';
      ctx.lineWidth = dl.lw(2);
      ctx.stroke();
      if (pressed) {
        ctx.fillStyle = 'rgba(255, 253, 245, 0.35)';
        ctx.beginPath();
        ctx.arc(bcx, bcy, Math.max(4, br - dl.s(6)), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const big = br > dl.s(32);
      const med = br >= dl.s(28);
      ctx.font = `bold ${dl.font(big ? 15 : med ? 11.5 : 10, big ? 11 : 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, label, bcx, bcy - (sub ? dl.s(med && !big ? 4 : 3) : 0), br * 1.6);
      if (sub) {
        ctx.font = `bold ${dl.font(med && !big ? 8.5 : 7.5, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, sub, bcx, bcy + Math.min(dl.s(14), br * 0.36), br * 1.55);
      }
    };

    // Left-side circular strap icon matching the right-side circular driving controls
    if (driveMech.strap && this.departCountdown <= 0) {
      const scx = dl.strapCx;
      const scy = dl.strapCy;
      const sr = dl.strapR;
      if (this.strapBound && this.strapBraceTimer > 0) {
        drawRoundBtn(scx, scy, sr, '锁稳', `${this.strapBraceTimer.toFixed(1)}s`, '#22C55E', false);
        const pct = Math.max(0, Math.min(1, this.strapBraceTimer / TOWER_PHYSICS.strapBraceDuration));
        ctx.save();
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = dl.lw(3.5);
        ctx.beginPath();
        ctx.arc(scx, scy, Math.max(4, sr - dl.s(3)), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
        ctx.stroke();
        ctx.restore();
      } else if (this.strapBound) {
        drawRoundBtn(scx, scy, sr, '已绑', '抗撞', '#4ADE80', false);
      } else {
        const hasStraps = this.strapsRemaining > 0;
        const strapUrgent =
          this.towerRisk >= 0.42 ||
          this.strapSuggestTimer > 0 ||
          !!this.towerDrop ||
          this.collisionPenalty.active;
        if (strapUrgent) {
          const pulse = platform.getReducedMotion() ? 0.65 : 0.45 + 0.55 * Math.abs(Math.sin(this.visualTime * 7));
          ctx.save();
          ctx.strokeStyle = hasStraps ? `rgba(239, 68, 68, ${pulse})` : `rgba(245, 158, 11, ${pulse})`;
          ctx.lineWidth = dl.lw(3);
          ctx.beginPath();
          ctx.arc(scx, scy, sr + dl.s(4), 0, Math.PI * 2);
          ctx.stroke();

          const tipW = dl.s(118);
          const tipH = dl.s(20);
          const tipX = Math.max(dl.stageLeft + dl.s(8), scx - tipW * 0.42);
          const repairOfferVisible = this.repairOfferTimer > 0 && !this.repairAdUsed && !this.reviveOfferActive;
          const tipY = repairOfferVisible
            ? dl.repairRect.y - tipH - dl.s(6)
            : scy - sr - tipH - dl.s(8);
          spriteManager.drawCelPanel(
            ctx,
            tipX,
            tipY,
            tipW,
            tipH,
            dl.s(9),
            hasStraps ? '#FEF2F2' : '#FFFBEB',
            hasStraps ? '#EF4444' : '#F59E0B',
            dl.lw(1.6)
          );
          ctx.fillStyle = hasStraps ? '#B91C1C' : '#B45309';
          ctx.font = `bold ${dl.font(8.8, 7.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const tipText = hasStraps
            ? this.towerDrop
              ? '滑件了·点此扑救锁稳'
              : this.strapSuggestTimer > 0
                ? '绑带已断·点此急绑 [E]'
                : '货塔晃了·急绑稳塔 [E]'
            : '没绑带·看广告+2 [E]';
          ResourceManager.drawText(ctx, tipText, tipX + tipW * 0.5, tipY + tipH * 0.5, tipW - dl.s(8));
          ctx.restore();
        }
        if (hasStraps) {
          drawRoundBtn(
            scx,
            scy,
            sr,
            strapUrgent ? '急绑' : '绑带',
            `×${this.strapsRemaining}`,
            strapUrgent ? '#F59E0B' : '#22C55E',
            false
          );
        } else {
          drawRoundBtn(scx, scy, sr, '领绑带', '看广告', '#F59E0B', false);
        }
      }
    }

    if (this.departCountdown <= 0 && this.repairOfferTimer > 0 && !this.repairAdUsed && !this.reviveOfferActive) {
      const pulse = platform.getReducedMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(this.visualTime * 6);
      ctx.save();
      ctx.strokeStyle = `rgba(250, 204, 21, ${0.45 + pulse * 0.55})`;
      ctx.lineWidth = dl.lw(2.5);
      ctx.beginPath();
      ctx.arc(dl.repairCx, dl.repairCy, dl.repairR + dl.s(4), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      drawRoundBtn(dl.repairCx, dl.repairCy, dl.repairR, '救援', '+10s', '#F59E0B', false);
    }

    if (showControls) {
      drawRoundBtn(dl.brakeCx, dl.brakeCy, dl.brakeR, '刹车', '长按', '#DC2626', this.holdBrakePointer);
      drawRoundBtn(dl.hornCx, dl.hornCy, dl.hornR, '喇叭', '', '#F59E0B', false);
      drawRoundBtn(dl.boostCx, dl.boostCy, dl.boostR, '冲刺', '', '#16A34A', this.contextBoostTimer > 0);

      if (this.contextCooldown > 0) {
        const ready = 1 - Math.min(1, this.contextCooldown / 1.1);
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = dl.lw(4);
        ctx.beginPath();
        ctx.arc(
          dl.boostCx,
          dl.boostCy,
          Math.max(4, dl.boostR - dl.s(3)),
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * ready
        );
        ctx.stroke();
      }

      // Suggestion pill: it tells, it never acts.
      const hint = this.getContextHint();
      if (hint) {
        const pw = dl.s(126);
        const ph = dl.s(26);
        const px = dl.brakeCx - dl.s(170);
        const py = dl.boostRect.y - dl.s(34);
        ResourceManager.drawCreamPanel(ctx, px, py, pw, ph, dl.s(13));
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = dl.lw(1.5);
        ctx.beginPath();
        ctx.roundRect(px, py, pw, ph, dl.s(13));
        ctx.stroke();
        ctx.fillStyle = '#B45309';
        ctx.font = `bold ${dl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, `建议 · ${hint}`, px + pw * 0.5, py + ph * 0.5);
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.moveTo(dl.brakeCx - dl.s(27), py + ph + dl.s(5));
        ctx.lineTo(dl.brakeCx - dl.s(34), py + ph + dl.s(0.5));
        ctx.lineTo(dl.brakeCx - dl.s(20), py + ph + dl.s(0.5));
        ctx.closePath();
        ctx.fill();
      }
    }

    if (this.departCountdown <= 0 && !this.reviveOfferActive && !this.pendingPickup.active) {
      ctx.font = `bold ${dl.font(12, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.lineWidth = dl.lw(3);
      ctx.strokeStyle = INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const cruiseText = showControls
        ? '自动巡航 · 左右滑切道 · 长按刹车'
        : '自动巡航 · 左右滑切道';
      ResourceManager.drawStrokeText(ctx, cruiseText, dl.cx, dl.cruiseY, dl.stageWidth - dl.s(24));
      ctx.fillStyle = '#FFFDF5';
      ResourceManager.drawText(ctx, cruiseText, dl.cx, dl.cruiseY, dl.stageWidth - dl.s(24));
    }

    // Bullet-time Pickup Popup Modal
    if (this.pendingPickup.active) {
      ctx.fillStyle = 'rgba(42, 26, 16, 0.45)';
      ctx.fillRect(0, 0, dl.w, dl.h);

      ResourceManager.drawCreamPanel(ctx, dl.pendingX, dl.pendingY, dl.pendingW, dl.pendingH, dl.s(18));
      ctx.fillStyle = '#B45309';
      ctx.font = `bold ${dl.font(17, 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, '🙋 街坊招手顺路寄件！', dl.cx, dl.pendingY + dl.pendingH * 0.21, dl.pendingW - dl.s(20));

      ctx.fillStyle = INK;
      ctx.font = `${dl.font(14, 11)}px sans-serif`;
      ResourceManager.drawText(ctx, 
        `顺路捎带新包裹，立即获得 +¥${this.pendingPickup.reward} & +2.0s`,
        dl.cx,
        dl.pendingY + dl.pendingH * 0.42,
        dl.pendingW - dl.s(28)
      );

      const pa = dl.pendingAcceptRect;
      const pr = dl.pendingRejectRect;
      ResourceManager.drawCandyButton(ctx, pa.x, pa.y, pa.w, pa.h, '顺路接下', 'green', dl.font(15, 11), false);
      ResourceManager.drawCandyButton(ctx, pr.x, pr.y, pr.w, pr.h, '跳过', 'cream', dl.font(15, 11), false);
    }

    // Emergency accident rescue revive modal
    if (this.reviveOfferActive && this.reviveCountdown > 0) {
      ctx.fillStyle = 'rgba(26, 16, 12, 0.72)';
      ctx.fillRect(0, 0, dl.w, dl.h);

      ResourceManager.drawCreamPanel(ctx, dl.reviveX, dl.reviveY, dl.reviveW, dl.reviveH, dl.s(18));

      ctx.save();
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = dl.lw(2.2);
      ctx.beginPath();
      ctx.roundRect(dl.reviveX, dl.reviveY, dl.reviveW, dl.reviveH, dl.s(18));
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#DC2626';
      ctx.font = `900 ${dl.font(16.5, 12.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, '🚨 事故救援 · 配送告急！', dl.cx, dl.reviveY + dl.reviveH * 0.20, dl.reviveW - dl.s(20));

      const shortfall = Math.max(1, this.getActiveLevelConfig().goalDeliveries - this.getGoalProgressCount());
      ctx.fillStyle = INK;
      ctx.font = `bold ${dl.font(13, 10)}px sans-serif`;
      ResourceManager.drawText(
        ctx,
        this.challengeMode === 'endless'
          ? '呼叫应急救援队立即复活 (+15s · 满血修复)'
          : `差 ${shortfall} 单达标！呼叫救援队立即复活 (+15s · 满血修复)`,
        dl.cx,
        dl.reviveY + dl.reviveH * 0.35,
        dl.reviveW - dl.s(24)
      );

      const secLeft = Math.ceil(this.reviveCountdown);
      ctx.fillStyle = '#B45309';
      ctx.font = `${dl.font(11.5, 9)}px sans-serif`;
      ResourceManager.drawText(ctx, `⏱ 倒计时 ${secLeft} 秒后自动放弃结算`, dl.cx, dl.reviveY + dl.reviveH * 0.46, dl.reviveW - dl.s(24));

      ResourceManager.drawCandyButton(
        ctx,
        dl.reviveAcceptRect.x,
        dl.reviveAcceptRect.y,
        dl.reviveAcceptRect.w,
        dl.reviveAcceptRect.h,
        '🎬 观看视频 · 满血复活 (+15s)',
        'gold',
        dl.font(14, 10.5),
        false
      );
      ResourceManager.drawCandyButton(
        ctx,
        dl.reviveRejectRect.x,
        dl.reviveRejectRect.y,
        dl.reviveRejectRect.w,
        dl.reviveRejectRect.h,
        '放弃本次配送 (结算)',
        'cream',
        dl.font(12.5, 9.5),
        false
      );
    }

    // Three-level feedback language: delivery = soft green, drop/crash = red, catch = green.
    if (this.feedbackFlash.timer > 0) {
      const a = (this.feedbackFlash.timer / this.feedbackFlash.max) * 0.24;
      ctx.fillStyle = `rgba(${this.feedbackFlash.rgb}, ${a})`;
      ctx.fillRect(0, 0, dl.w, dl.h);
    }

    // Bullet-time parcel drop edge vignette red glow flash
    if (this.dropRedEdgeFlash > 0) {
      const edgeT = Math.min(1, this.dropRedEdgeFlash / 0.35);
      const pulse = 0.72 + 0.28 * Math.sin(this.visualTime * 26);
      const rMax = Math.max(dl.w, dl.h) * 0.72;
      const grad = ctx.createRadialGradient(dl.cx, dl.h * 0.5, dl.w * 0.28, dl.cx, dl.h * 0.5, rMax);
      grad.addColorStop(0, 'rgba(239, 68, 68, 0)');
      grad.addColorStop(0.68, `rgba(239, 68, 68, ${(0.12 * edgeT * pulse).toFixed(3)})`);
      grad.addColorStop(1, `rgba(220, 38, 38, ${(0.52 * edgeT * pulse).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, dl.w, dl.h);
    }

    ctx.restore();
  }

  /** Renders bright on-road perspective chevrons ahead of the scooter for the 1.5s counter-lean prompt. */
  private renderGroundCounterLeanCue(ctx: CanvasRenderingContext2D): void {
    if (!this.counterLeanChallenge.active || this.departCountdown > 0 || this.towerDrop) return;
    const ch = this.counterLeanChallenge;
    const counterDir: -1 | 1 = ch.leanDir < 0 ? 1 : -1;
    const ws = viewportAdapter.worldScale;
    const px = this.driving.renderLaneX;
    const py = this.driving.getPlayerScreenY();
    const pulse = platform.getReducedMotion() ? 0.9 : 0.65 + 0.35 * Math.sin(this.visualTime * 18);
    const slideShift = platform.getReducedMotion() ? 0 : ((this.visualTime * 5) % 1) * counterDir * 18 * ws;

    ctx.save();
    ctx.globalAlpha = pulse;
    // Ground perspective lane glow pad right under/ahead of scooter
    ctx.fillStyle = ch.kind === 'gust' ? 'rgba(56, 189, 248, 0.24)' : 'rgba(250, 204, 21, 0.24)';
    ctx.beginPath();
    ctx.ellipse(px + counterDir * 24 * ws, py - 10 * ws, 68 * ws, 26 * ws, 0, 0, Math.PI * 2);
    ctx.fill();

    // Animated directional chevrons pointing in the required counter-lean direction
    for (let i = 0; i < 3; i++) {
      const cx = px + counterDir * (-8 + i * 26) * ws + slideShift * 0.55;
      const cy = py - (18 + i * 2) * ws;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5.5 * ws;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - counterDir * 9 * ws, cy - 10 * ws);
      ctx.lineTo(cx + counterDir * 9 * ws, cy);
      ctx.lineTo(cx - counterDir * 9 * ws, cy + 10 * ws);
      ctx.stroke();

      ctx.strokeStyle = i === 2 ? '#FACC15' : '#38BDF8';
      ctx.lineWidth = 3 * ws;
      ctx.beginPath();
      ctx.moveTo(cx - counterDir * 9 * ws, cy - 10 * ws);
      ctx.lineTo(cx + counterDir * 9 * ws, cy);
      ctx.lineTo(cx - counterDir * 9 * ws, cy + 10 * ws);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Renders the 5-second pre-departure countdown + 3-lane route guidance map
   * showing approximate customer positions (前段/中段/后段 + 靠左/靠右道).
   */
  private renderDepartureCountdownOverlay(ctx: CanvasRenderingContext2D): void {
    const dl = this.getDrivingControlsLayout();
    ctx.save();
    ctx.fillStyle = 'rgba(42, 26, 16, 0.36)';
    ctx.fillRect(0, dl.countdownTop, dl.w, dl.h - dl.countdownTop - dl.botPad);

    const secNum = Math.max(1, Math.ceil(this.departCountdown));
    const frac = this.departCountdown - Math.floor(this.departCountdown);
    const pulse = 1 + Math.max(0, frac - 0.65) * 0.24;

    // Top-center animated countdown badge
    const dialX = dl.cx;
    const dialY = dl.countdownPanelY - dl.s(36);
    ctx.save();
    ctx.translate(dialX, dialY);
    ctx.scale(pulse * dl.sf, pulse * dl.sf);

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
    ResourceManager.drawText(ctx, `${secNum}`, 0, 1);
    ctx.restore();

    // Route Dispatch Board Panel
    const px = dl.countdownPanelX;
    const py = dl.countdownPanelY;
    const pw = dl.countdownPanelW;
    const ph = dl.countdownPanelH;
    const levelCfg = this.getActiveLevelConfig();
    const district = this.getActiveDistrict();
    ResourceManager.drawCreamPanel(ctx, px, py, pw, ph, dl.s(16));

    ctx.fillStyle = '#B45309';
    ctx.font = `bold ${dl.font(11.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const dispatchTitle =
      levelCfg.level === 4
        ? '🗺 双门 2 选 1 · 送达 1 个临时单'
        : `🗺 ${levelCfg.name} · 目标送达 ≥ ${levelCfg.goalDeliveries} 单`;
    ResourceManager.drawText(ctx, dispatchTitle, dl.cx, py + dl.s(17), pw - dl.s(24));

    // Subtle 3-lane vertical street schematic behind the order pins
    const mapX = px + dl.s(14);
    const mapY = py + dl.s(30);
    const mapW = pw - dl.s(28);
    const mapH = Math.max(dl.s(70), ph - dl.s(80));
    ctx.fillStyle = '#F5EBDC';
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = dl.lw(1.6);
    ctx.beginPath();
    ctx.roundRect(mapX, mapY, mapW, mapH, dl.s(10));
    ctx.fill();
    ctx.stroke();

    // Center dashed lane divider (Left street vs Right street)
    ctx.strokeStyle = 'rgba(140, 98, 57, 0.35)';
    ctx.lineWidth = dl.lw(1.5);
    ctx.setLineDash([dl.s(4), dl.s(4)]);
    ctx.beginPath();
    ctx.moveTo(mapX + mapW * 0.5, mapY + dl.s(20));
    ctx.lineTo(mapX + mapW * 0.5, mapY + mapH - dl.s(6));
    ctx.stroke();
    ctx.setLineDash([]);

    // Lane header labels
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${dl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, '← 左侧车道门面', mapX + dl.s(10), mapY + dl.s(12));
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, '右侧车道门面 →', mapX + mapW - dl.s(10), mapY + dl.s(12));

    // Show packed orders in their true plannedLane column without revealing distance.
    const orderCount = this.activeDeliveryOrders.length;
    const leftOrders = this.activeDeliveryOrders.filter((o, i) =>
      o.plannedLane !== undefined ? o.plannedLane === 0 : i % 2 === 0
    );
    const rightOrders = this.activeDeliveryOrders.filter((o, i) =>
      o.plannedLane !== undefined ? o.plannedLane !== 0 : i % 2 !== 0
    );
    const gridRows = Math.max(1, leftOrders.length, rightOrders.length);
    const cardW = (mapW - dl.s(24)) * 0.5;
    const cardH = Math.min(dl.s(38), Math.max(dl.s(20), (mapH - dl.s(24)) / gridRows - dl.s(10)));

    let leftRow = 0;
    let rightRow = 0;
    for (let i = 0; i < orderCount; i++) {
      const order = this.activeDeliveryOrders[i];
      const isLeft = order.plannedLane !== undefined ? order.plannedLane === 0 : i % 2 === 0;
      const row = isLeft ? leftRow++ : rightRow++;
      const cx = isLeft ? mapX + dl.s(8) : mapX + mapW - cardW - dl.s(8);
      const cy = mapY + dl.s(20) + row * (cardH + dl.s(8));
      const urg = order.urgency ?? 'normal';
      const isQuest = !!order.isSpecialQuest;
      const semantic = isQuest
        ? '#7C3AED'
        : urg === 'express'
          ? '#DC2626'
          : urg === 'priority'
            ? '#2563EB'
            : '#15803D';

      ctx.fillStyle = isQuest
        ? '#F5F3FF'
        : urg === 'express'
          ? '#FEF2F2'
          : urg === 'priority'
            ? '#EFF6FF'
            : '#F0FDF4';
      ctx.strokeStyle = semantic;
      ctx.lineWidth = dl.lw(isQuest || urg !== 'normal' ? 2.1 : 1.6);
      ctx.beginPath();
      ctx.roundRect(cx, cy, cardW, cardH, dl.s(8));
      ctx.fill();
      ctx.stroke();

      // Semantic color dot
      ctx.fillStyle = semantic;
      ctx.beginPath();
      ctx.arc(cx + dl.s(9), cy + cardH * 0.5, dl.s(3.8), 0, Math.PI * 2);
      ctx.fill();

      const roleTag = isQuest
        ? '[特需]'
        : order.isSpecial
          ? '♥'
          : levelCfg.level >= 5 && order.orderRole !== 'bonus' && order.stopOrder
            ? this.formatStopBadge(order.stopOrder)
            : '';
      const urgPrefix = urg === 'express' ? '⚡' : urg === 'priority' ? '★' : '';
      ctx.textAlign = 'left';
      ctx.fillStyle = isQuest ? '#5B21B6' : urg === 'express' ? '#B91C1C' : INK;
      ctx.font = `bold ${dl.font(10, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `${isLeft ? '←' : ''} ${roleTag}${urgPrefix}${order.destLabel}${!isLeft ? ' →' : ''}`,
        cx + dl.s(15),
        cy + cardH * 0.34,
        cardW - dl.s(18)
      );

      ctx.fillStyle = isQuest ? '#6D28D9' : urg !== 'normal' ? '#B45309' : '#6B4226';
      ctx.font = `${dl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      const patTxt = levelCfg.level <= 4 ? '不限时' : `限${Math.ceil(order.patience)}s`;
      ResourceManager.drawText(
        ctx,
        `${order.parcelName} · ${isQuest ? `+${order.specialQuestRewardCoins ?? 180}币 · ` : ''}${patTxt}`,
        cx + dl.s(15),
        cy + cardH * 0.72,
        cardW - dl.s(18)
      );
    }

    // Bottom safety + district rule + weather note inside panel
    const weatherMod = WEATHER_MODIFIERS[this.weather];
    ctx.fillStyle = '#15803D';
    ctx.font = `bold ${dl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, 
      levelCfg.level === 3
        ? '📦 本关注意黄色【顺路揽件】!'
        : `🛡 ${district.name} (${district.badgeText})`,
      px + dl.s(14),
      py + ph - dl.s(14),
      pw * 0.56
    );

    ctx.fillStyle = '#92400E';
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, `首发: ${weatherMod.label}`, px + pw - dl.s(14), py + ph - dl.s(14), pw * 0.38);

    // Optional early departure button ("立即出发 →")
    const canSkip = this.departCountdown <= 4.65;
    const sk = dl.countdownSkipRect;
    ResourceManager.drawCandyButton(
      ctx,
      sk.x,
      sk.y,
      sk.w,
      sk.h,
      '立即出发 →',
      canSkip ? 'green' : 'gray',
      dl.font(15, 11),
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

    const ws = viewportAdapter.worldScale;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(ws, ws);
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

    // 2. 2.5D Vehicle Chassis (Scooter / Trike / Mini-Truck)
    if (vehicle.vehicleClass === 'truck') {
      this.drawTruck25D(ctx, vehicle, brightYellow, yellowShadow, accentColor, isAccel, isBrake, time, outline);
    } else if (vehicle.vehicleClass === 'trike') {
      this.drawTrike25D(ctx, vehicle, brightYellow, yellowShadow, accentColor, isAccel, isBrake, time, outline);
    } else {
      this.drawScooter25D(ctx, vehicle.id, brightYellow, yellowShadow, accentColor, isAccel, isBrake, time, outline);
    }

    // 3. 2.5D Courier Rider + Path-Drawn Fluttering Scarf
    this.drawCourierRider25D(ctx, accentColor, leanAngle, speedFactor, time, outline, vehicle.vehicleClass);

    // 4. 2.5D Swaying Parcel Cargo Stack (reflects dynamically remaining delivered packages!)
    const activeLuggage = this.remainingParcels.length > 0 ? this.remainingParcels : packedParcels;
    this.drawCargoTower25D(ctx, swayOffset, activeLuggage, outline);
    this.drawHookParcel25D(ctx, outline, time);
    this.drawSideMounts25D(ctx, outline, time, vehicle.vehicleClass);

    ctx.restore();
  }

  /** Small parcel strapped to the handlebar; swings with speed and hard braking. */
  private drawHookParcel25D(ctx: CanvasRenderingContext2D, outline: string, time: number): void {
    if (this.hookParcels.length === 0) return;
    const danger = Math.min(1, this.hookRisk);
    this.hookParcels.forEach((parcel, i) => {
      const swing = Math.sin(time * 9 + i * 0.7) * (1.4 + this.hookSwing * 7);
      const px = -29 + i * 9 + swing * 0.5;
      const py = -8 - i * 8 + Math.abs(swing) * 0.12;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate((swing * Math.PI) / 180);

      // Handlebar clip + bungee cord
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.arc(0, -13, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = danger > 0.5 ? '#DC2626' : outline;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(0, -13);
      ctx.lineTo(0, -5);
      ctx.stroke();

      const pal =
        parcel.type === 'fresh'
          ? { top: '#BFE4FA', front: '#5DAEE8' }
          : parcel.type === 'fragile'
            ? { top: '#F9B6C4', front: '#E86A7A' }
            : parcel.type === 'long'
              ? { top: '#F5D6A8', front: '#B0793A' }
              : { top: '#FDE68A', front: '#F59E0B' };
      spriteManager.drawCelPanel(ctx, -7, -5.5, 14, 14, 3, pal.top, pal.front, 1.8);
      ResourceManager.drawParcelFace(
        ctx,
        0,
        1.5,
        8.2,
        danger > 0.6 ? 'cry' : danger > 0.3 ? 'scared' : 'happy',
        outline
      );
      ctx.restore();
    });
  }

  /** Side-rail long parcels: hang clearly outboard of scooter, trike, or truck racks. */
  private drawSideMounts25D(
    ctx: CanvasRenderingContext2D,
    outline: string,
    time: number,
    vehicleClass: VehicleClass
  ): void {
    const latDist = vehicleClass === 'truck' ? 44 : vehicleClass === 'trike' ? 38 : 31;
    const rackEdge = vehicleClass === 'truck' ? 34 : vehicleClass === 'trike' ? 28 : 21;
    this.sideParcels.forEach((parcel, i) => {
      const side =
        parcel.mountKind === 'side_right'
          ? 1
          : parcel.mountKind === 'side_left'
            ? -1
            : i % 2 === 0
              ? -1
              : 1;
      const swing = Math.sin(time * 5.2 + i * 1.3) * 2.2;
      const cy = -29 - Math.floor(i / 2) * 24;
      // Steel mounting bracket connecting cargo frame to side parcel
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(side * rackEdge, cy - 6);
      ctx.lineTo(side * latDist, cy - 6);
      ctx.moveTo(side * rackEdge, cy + 10);
      ctx.lineTo(side * latDist, cy + 10);
      ctx.stroke();

      ctx.save();
      ctx.translate(side * latDist + swing * 0.45, cy);
      ctx.rotate(side * 0.12 + (swing * Math.PI) / 180);
      const pal =
        parcel.type === 'long'
          ? { top: '#F5D6A8', front: '#B0793A' }
          : { top: '#F3D3A4', front: '#C99A62' };
      spriteManager.drawCelPanel(ctx, -6.5, -12, 13, 32, 3, pal.top, pal.front, 1.8);
      // Horizontal bungee straps
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-7.5, -4);
      ctx.lineTo(7.5, -4);
      ctx.moveTo(-7.5, 11);
      ctx.lineTo(7.5, 11);
      ctx.stroke();
      ResourceManager.drawParcelFace(ctx, 0, 3.5, 7.2, 'worried', outline);
      ctx.restore();
    });
  }

  /** Helper to draw visible parcels stowed inside trike/truck cargo beds, peeking cleanly above tailgate. */
  private drawBedParcels25D(
    ctx: CanvasRenderingContext2D,
    bedHalfW: number,
    bedTopY: number,
    outline: string
  ): void {
    const bedItems = this.bedParcels;
    if (bedItems.length === 0) return;
    bedItems.slice(0, 4).forEach((p, idx) => {
      const col = idx % 2 === 0 ? -1 : 1;
      const row = Math.floor(idx / 2);
      const px = col * (bedHalfW * 0.66);
      const py = bedTopY - 6 - row * 12;
      const pal =
        p.type === 'fan'
          ? { top: '#F1F5F9', front: '#94A3B8' }
          : p.type === 'fragile'
          ? { top: '#F9B6C4', front: '#E86A7A' }
          : p.type === 'fresh'
          ? { top: '#BFE4FA', front: '#5DAEE8' }
          : { top: '#F3D3A4', front: '#C99A62' };
      spriteManager.drawCelPanel(ctx, px - 9.5, py - 7.5, 19, 15, 3, pal.top, pal.front, 1.8);
      ResourceManager.drawParcelFace(ctx, px, py, 7.5, p.type === 'fragile' ? 'scared' : 'happy', outline);
    });
  }

  /** Rear-view 2.5D Electric Cargo Trike (v4 老街三轮车) */
  private drawTrike25D(
    ctx: CanvasRenderingContext2D,
    vehicle: VehicleUpgrade,
    bodyColor: string,
    shadeColor: string,
    accentColor: string,
    isAccel: boolean,
    isBrake: boolean,
    time: number,
    outline: string
  ): void {
    const treadPhase = (time * (isAccel ? 28 : isBrake ? 6 : 16)) % 1;
    const drawTire = (tx: number, ty: number, tw: number, th: number) => {
      ctx.fillStyle = '#252730';
      ctx.strokeStyle = outline;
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

    // Front steering fairing peeking ahead of rider knees
    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(-19, -22, 38, 19, 9);
    ctx.fill();
    ctx.stroke();

    // Heavy steel rear axle & twin outboard rear wheels
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    ctx.moveTo(-29, 25);
    ctx.lineTo(29, 25);
    ctx.stroke();
    drawTire(-33, 16, 13, 21);
    drawTire(20, 16, 13, 21);

    // Parcels sitting visibly inside the left/right edges of the cargo bed
    this.drawBedParcels25D(ctx, 26, -7, outline);

    // Wide slatted rear cargo bed
    ctx.strokeStyle = 'rgba(255, 253, 240, 0.65)';
    ctx.lineWidth = 5.4;
    ctx.beginPath();
    ctx.roundRect(-30, -7, 60, 27, 6);
    ctx.stroke();

    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.roundRect(-30, -7, 60, 27, 6);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shadeColor;
    ctx.fillRect(-30, 8, 60, 13);
    ctx.fillStyle = accentColor;
    ctx.fillRect(-30, -7, 60, 5.5);
    ctx.restore();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-30, -7, 60, 27, 6);
    ctx.stroke();

    // Vertical bed slats
    ctx.strokeStyle = 'rgba(58, 33, 17, 0.35)';
    ctx.lineWidth = 1.5;
    for (const rx of [-17, -6, 6, 17]) {
      ctx.beginPath();
      ctx.moveTo(rx, -3);
      ctx.lineTo(rx, 17);
      ctx.stroke();
    }

    // Twin corner brake lights & plate
    ctx.fillStyle = isBrake ? '#FF3B30' : '#E11D48';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-26, 11, 9, 5.5, 2);
    ctx.roundRect(17, 11, 9, 5.5, 2);
    ctx.fill();
    ctx.stroke();
    if (isBrake) {
      ctx.fillStyle = 'rgba(255, 59, 48, 0.38)';
      ctx.beginPath();
      ctx.arc(-21, 14, 13, 0, Math.PI * 2);
      ctx.arc(21, 14, 13, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#E0F2FE';
    ctx.beginPath();
    ctx.roundRect(-8, 17, 16, 6.5, 2);
    ctx.fill();
    ctx.stroke();
  }

  /** Rear-view 2.5D Kei Mini Cargo Truck (v5 微型小货车) */
  private drawTruck25D(
    ctx: CanvasRenderingContext2D,
    vehicle: VehicleUpgrade,
    bodyColor: string,
    shadeColor: string,
    accentColor: string,
    isAccel: boolean,
    isBrake: boolean,
    time: number,
    outline: string
  ): void {
    const treadPhase = (time * (isAccel ? 28 : isBrake ? 6 : 16)) % 1;
    const drawTire = (tx: number, ty: number, tw: number, th: number) => {
      ctx.fillStyle = '#252730';
      ctx.strokeStyle = outline;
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

    // Forward Kei-truck cab roof & rear window rising ahead of cargo bay
    ctx.fillStyle = '#FFFDF2';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.roundRect(-27, -64, 54, 42, 10);
    ctx.fill();
    ctx.stroke();

    // Wide truck side mirrors
    ctx.strokeStyle = outline;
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

    // Rear cab glass window
    ctx.fillStyle = '#BAE6FD';
    ctx.beginPath();
    ctx.roundRect(-18, -57, 36, 15, 4);
    ctx.fill();
    ctx.stroke();

    // Wide dual rear tires + steel under-bumper
    drawTire(-33, 16, 15, 22);
    drawTire(18, 16, 15, 22);

    ctx.fillStyle = '#334155';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-34, 14, 68, 9, 3.5);
    ctx.fill();
    ctx.stroke();

    // Bed cargo peeking over tailgate sides
    this.drawBedParcels25D(ctx, 31, -18, outline);

    // Wide ribbed cargo truck bed & drop-side tailgate
    ctx.strokeStyle = 'rgba(255, 253, 240, 0.7)';
    ctx.lineWidth = 5.6;
    ctx.beginPath();
    ctx.roundRect(-36, -18, 72, 35, 6);
    ctx.stroke();

    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.roundRect(-36, -18, 72, 35, 6);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shadeColor;
    ctx.fillRect(-36, 3, 72, 14);
    ctx.fillStyle = accentColor;
    ctx.fillRect(-36, -8, 72, 5.5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(-34, -17, 68, 4);
    ctx.restore();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.roundRect(-36, -18, 72, 35, 6);
    ctx.stroke();

    // Tailgate ribs
    ctx.strokeStyle = 'rgba(58, 33, 17, 0.35)';
    ctx.lineWidth = 1.6;
    for (const rx of [-21, -7, 7, 21]) {
      ctx.beginPath();
      ctx.moveTo(rx, -14);
      ctx.lineTo(rx, 13);
      ctx.stroke();
    }

    // Tail-light bars & plate
    ctx.fillStyle = isBrake ? '#FF3B30' : '#E11D48';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-33, 7, 12, 6, 2);
    ctx.roundRect(21, 7, 12, 6, 2);
    ctx.fill();
    ctx.stroke();
    if (isBrake) {
      ctx.fillStyle = 'rgba(255, 59, 48, 0.42)';
      ctx.beginPath();
      ctx.arc(-27, 10, 14, 0, Math.PI * 2);
      ctx.arc(27, 10, 14, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#E0F2FE';
    ctx.beginPath();
    ctx.roundRect(-9, 17, 18, 7, 2);
    ctx.fill();
    ctx.stroke();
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
    const isFlagship = vehicleId === 'v6';
    // Vehicle Upgrade v1 / v3 / v6: Aerodynamic Transparent Windshield Screen atop front
    if (vehicleId === 'v1' || vehicleId === 'v3' || isFlagship) {
      ctx.fillStyle = isFlagship ? 'rgba(254, 240, 138, 0.45)' : 'rgba(186, 230, 253, 0.48)';
      ctx.strokeStyle = isFlagship ? '#F59E0B' : '#38BDF8';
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

    // Vehicle Upgrade v2 / v3 / v6: Heavy-duty rear spring shock absorber coils flanking rear tire
    if (vehicleId === 'v2' || vehicleId === 'v3' || isFlagship) {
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
    if (vehicleId === 'v2' || vehicleId === 'v3' || isFlagship) {
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.roundRect(-27, 1, 9, 17, 4);
      ctx.roundRect(18, 1, 9, 17, 4);
      ctx.fill();
      ctx.stroke();
    }

    // Vehicle Upgrade v3 / v6: Racing Spoiler Wings extending on left & right rear
    if (vehicleId === 'v3' || isFlagship) {
      ctx.fillStyle = isFlagship ? accentColor : '#1E293B';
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
    outline: string,
    vehicleClass: VehicleUpgrade['vehicleClass'] = 'scooter'
  ): void {
    ctx.save();
    ctx.translate(0, vehicleClass === 'truck' ? -20 : vehicleClass === 'trike' ? -17 : -14);

    if (vehicleClass !== 'truck') {
      // Handlebars & round rearview mirrors (scooter & trike)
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
    }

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
      const isUpperTier = i >= Math.max(0, stack.length - 2);
      const tiltExag =
        this.physicalExaggerateTimer > 0
          ? isUpperTier
            ? 1.15
            : 1.07
          : isUpperTier
            ? 1.05
            : 1.0;
      const springBounce =
        this.physicalExaggerateTimer > 0
          ? Math.sin(this.animTime * 28 + i * 0.9) * Math.min(1, this.physicalExaggerateTimer * 2) * (0.5 + i * 0.35)
          : 0;
      const tierWhip = sway * (0.12 + i * 0.16) * tiltExag;
      const pitchWhip = pitch * i * 1.4;
      const jitterX = Math.sin(i * 2.3) * 3;
      const shake = risk > 0.5 ? Math.sin(this.animTime * 42 + i * 1.7) * (0.6 + risk * 2.4) : 0;
      const baseOffset = (parcel.towerX ?? 0) * 7;
      const bx = -bw / 2 + jitterX + tierWhip + shake + baseOffset;
      const by = -yCursor - bh + pitchWhip + springBounce;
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
        (i % 2 === 0 ? 1 : -1) * 0.05 + (sway * (0.28 + i * 0.14) * tiltExag * Math.PI) / 180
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
      ResourceManager.drawText(ctx, '已绑', 0, -yCursor - 4.6);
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
      ResourceManager.drawText(ctx, liveQuip, qx + qw * 0.5, qy + 7.2, qw - 6);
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
      ResourceManager.drawText(ctx, '!', topCX + 20, gaugeY + 1.5);
      ctx.globalAlpha = 1;
    }

    // Slipping parcel(s): teeter inside the generous catch window, then tumble away
    if (drop && drop.items.length > 0) {
      const t = 1 - drop.timer / TOWER_PHYSICS.slipDuration;
      const catchable = drop.timer > TOWER_PHYSICS.slipDuration - TOWER_PHYSICS.catchWindow;
      const teeter = Math.min(0.5, t) * drop.side * 0.9;
      const fallT = Math.max(0, t - 0.58);
      let dropYCursor = yCursor;
      let topDropH = 14;

      for (let di = 0; di < drop.items.length; di++) {
        const dropItem = drop.items[di];
        const pal = palettes[dropItem.parcel.type];
        const bw = 30 + (dropItem.parcel.w - 1) * 7;
        const bh = 12 + (dropItem.parcel.h - 1) * 7;
        const dx = drop.side * (catchable ? Math.sin(t * 28 + di * 0.9) * (3.5 + di * 1.4) : fallT * (52 + di * 18));
        const dy = catchable ? 0 : fallT * fallT * (210 + di * 35);

        ctx.save();
        ctx.translate(topCX + dx + di * drop.side * 3, -dropYCursor - bh / 2 + dy);
        ctx.rotate(teeter * (1 + di * 0.2) + (catchable ? 0 : fallT * (2.4 + di * 0.5)));
        spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 3.5, pal.top, pal.front, 2.1);
        ResourceManager.drawParcelFace(ctx, 0, 0, Math.min(bw * 0.7, bh), 'cry', outline);
        ctx.restore();
        dropYCursor += bh + 1.5;
        topDropH = bh;
      }

      if (catchable) {
        const leadItem = drop.items[drop.items.length - 1];
        const dropLine =
          drop.items.length >= 2 ? '连环滑脱×2!' : PARCEL_QUIPS[leadItem.parcel.type].drop;
        const pulse = 0.78 + Math.sin(this.visualTime * 18) * 0.22;
        ctx.globalAlpha = pulse;
        ctx.fillStyle = '#FACC15';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(topCX - 36, -dropYCursor - 20 + (topDropH * 0.1), 72, 15, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 8px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, dropLine, topCX, -dropYCursor - 12.2 + (topDropH * 0.1), 66);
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
    const pm = this.getPausedModalLayout();
    ctx.save();
    ctx.fillStyle = 'rgba(24, 15, 9, 0.72)';
    ctx.fillRect(0, 0, pm.w, pm.h);

    const { px, py, pw, ph, resumeRect, muteRect, motionRect, repackRect, lobbyRect } = pm;
    const modalR = pm.s(22);

    ctx.fillStyle = 'rgba(15, 9, 5, 0.55)';
    ctx.beginPath();
    ctx.roundRect(px + pm.s(2), py + pm.s(5), pw, ph, modalR);
    ctx.fill();

    ctx.fillStyle = '#3B2416';
    ctx.strokeStyle = '#FFF7E0';
    ctx.lineWidth = pm.lw(2.4);
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, modalR);
    ctx.fill();
    ctx.stroke();

    // Top overlapping badge: "配送暂停"
    const badgeW = Math.min(pw * 0.56, pm.s(150));
    const badgeH = pm.s(34);
    ctx.fillStyle = '#6B3A18';
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = pm.lw(2);
    ctx.beginPath();
    ctx.roundRect(pm.cx - badgeW * 0.5, py - badgeH * 0.5, badgeW, badgeH, badgeH * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FACC15';
    ctx.font = `bold ${pm.font(16, 12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '配送暂停', pm.cx, py);

    // Primary CTA: "▶ 继续派送"
    const resumeR = resumeRect.h * 0.5;
    ctx.fillStyle = '#FFF3DC';
    ctx.beginPath();
    ctx.roundRect(resumeRect.x, resumeRect.y + pm.s(3), resumeRect.w, resumeRect.h, resumeR);
    ctx.fill();

    const ctaGrad = ctx.createLinearGradient(0, resumeRect.y, 0, resumeRect.y + resumeRect.h);
    ctaGrad.addColorStop(0, '#FB923C');
    ctaGrad.addColorStop(1, '#EA580C');
    ctx.fillStyle = ctaGrad;
    ctx.strokeStyle = '#FFF7E0';
    ctx.lineWidth = pm.lw(2.2);
    ctx.beginPath();
    ctx.roundRect(resumeRect.x, resumeRect.y, resumeRect.w, resumeRect.h, resumeR);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = INK;
    ctx.lineWidth = pm.lw(3.5);
    ctx.font = `bold ${pm.font(20, 14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawStrokeText(ctx, '▶  继续派送', pm.cx, resumeRect.y + resumeRect.h * 0.52);
    ResourceManager.drawText(ctx, '▶  继续派送', pm.cx, resumeRect.y + resumeRect.h * 0.52);

    // Explicit switch semantics: 声音 (开=audible), 减弱动效 (开=reduced motion active)
    const toggles = [
      { rect: muteRect, icon: '🔊', label: '声音', enabled: !platform.getMuted() },
      { rect: motionRect, icon: '≈', label: '减弱动效', enabled: platform.getReducedMotion() },
    ];

    for (const item of toggles) {
      const { x, y, w, h } = item.rect;
      ctx.fillStyle = '#4A2E1B';
      ctx.strokeStyle = item.enabled ? '#F59E0B' : '#78553A';
      ctx.lineWidth = pm.lw(item.enabled ? 2 : 1.5);
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, pm.s(14));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFDF5';
      ctx.font = `bold ${pm.font(13, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, `${item.icon} ${item.label}`, x + w * 0.5, y + h * 0.34, w - pm.s(10));

      const pillW = Math.min(w * 0.62, pm.s(68));
      const pillH = Math.min(h * 0.34, pm.s(21));
      const pillX = x + (w - pillW) * 0.5;
      const pillY = y + h * 0.57;
      ctx.fillStyle = item.enabled ? '#16A34A' : '#52647A';
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, pillH * 0.5);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold ${pm.font(11, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, item.enabled ? '开' : '关', x + w * 0.5, pillY + pillH * 0.53);
    }

    // Secondary pill button: "↻ 重新装车"
    ctx.fillStyle = '#4A2E1B';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = pm.lw(2);
    ctx.beginPath();
    ctx.roundRect(repackRect.x, repackRect.y, repackRect.w, repackRect.h, repackRect.h * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.font = `bold ${pm.font(15, 12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '↻  重新装车', pm.cx, repackRect.y + repackRect.h * 0.52);

    // Run progress summary text
    const infoY = (repackRect.y + repackRect.h + lobbyRect.y) * 0.5;
    ctx.fillStyle = '#D6C2A3';
    ctx.font = `bold ${pm.font(12, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, 
      `本趟收益 ¥${this.getRunTotal()} · 已送 ${this.runDeliveries}/${this.runTotalOrders} 单`,
      pm.cx,
      infoY,
      pw - pm.s(24)
    );

    // Bottom button: "返回老街大厅"
    const botGrad = ctx.createLinearGradient(0, lobbyRect.y, 0, lobbyRect.y + lobbyRect.h);
    botGrad.addColorStop(0, '#5B6C82');
    botGrad.addColorStop(1, '#3D4C5F');
    ctx.fillStyle = botGrad;
    ctx.strokeStyle = '#78553A';
    ctx.lineWidth = pm.lw(2);
    ctx.beginPath();
    ctx.roundRect(lobbyRect.x, lobbyRect.y, lobbyRect.w, lobbyRect.h, pm.s(14));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold ${pm.font(15, 12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '返回老街大厅', pm.cx, lobbyRect.y + lobbyRect.h * 0.52);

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
    const sm = this.getSummaryLayout();
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    ctx.fillStyle = 'rgba(42, 26, 16, 0.55)';
    ctx.fillRect(0, 0, sm.w, sm.h);

    const { rx, ry, rw, rh, posterBtnRect, adBtnRect, nextBtnRect, lobbyBtnRect } = sm;
    const ky = rh / 382;
    const causeOffset = this.settlementCause ? sm.s(38) : 0;
    const jagStep = Math.max(8, sm.s(15));
    const jagDepth = Math.max(3, Math.min(sm.s(6), 6 * ky));

    ctx.save();
    ctx.fillStyle = 'rgba(42, 26, 16, 0.3)';
    ctx.fillRect(rx + sm.s(4), ry + sm.s(6), rw, rh);

    ctx.fillStyle = '#FFFDF7';
    ctx.strokeStyle = INK;
    ctx.lineWidth = sm.lw(2.5);
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    for (let x = rx; x < rx + rw; x += jagStep) {
      const nextX = Math.min(rx + rw, x + jagStep);
      ctx.lineTo((x + nextX) * 0.5, ry + jagDepth);
      ctx.lineTo(nextX, ry);
    }
    ctx.lineTo(rx + rw, ry + rh);
    for (let x = rx + rw; x > rx; x -= jagStep) {
      const prevX = Math.max(rx, x - jagStep);
      ctx.lineTo((x + prevX) * 0.5, ry + rh - jagDepth);
      ctx.lineTo(prevX, ry + rh);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const levelCfg = this.getActiveLevelConfig();
    ctx.fillStyle = INK;
    ctx.font = `bold ${Math.max(12, Math.min(sm.font(20, 14), 20 * ky))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, 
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
      sm.cx,
      ry + sm.s(32),
      rw - sm.s(24)
    );

    ctx.setLineDash([sm.s(5), sm.s(5)]);
    ctx.strokeStyle = '#B59E7A';
    ctx.lineWidth = sm.lw(2);
    ctx.beginPath();
    ctx.moveTo(rx + sm.s(18), ry + sm.s(74));
    ctx.lineTo(rx + rw - sm.s(18), ry + sm.s(74));
    ctx.stroke();
    ctx.setLineDash([]);

    const silScale = Math.max(0.55, Math.min(sm.sf, ky * 1.05));
    this.drawSummaryTowerSilhouette(ctx, rx + Math.max(sm.s(36), rw * 0.13), ry + sm.s(146), silScale);

    const animProgress = Math.min(1, this.summaryAnimTime / 0.8);
    const easeProgress = 1 - Math.pow(1 - animProgress, 3);
    const displayEarnings = Math.round(this.getRunTotal() * easeProgress);
    const displayCoins = Math.round(this.lastCoinReward * easeProgress);

    ctx.fillStyle = '#D97706';
    ctx.font = `900 ${Math.max(18, Math.min(sm.font(32, 22), 32 * ky))}px sans-serif`;
    ResourceManager.drawText(ctx, `+¥${displayEarnings}`, sm.cx + sm.s(6), ry + sm.s(112));

    const starR = Math.max(4.5, Math.min(sm.s(8), 8 * ky));
    const starStep = starR * 3.1;
    for (let i = 0; i < 3; i++) {
      const starDelay = 0.2 + i * 0.25;
      const starT = Math.max(0, Math.min(1, (this.summaryAnimTime - starDelay) / 0.3));
      if (starT > 0) {
        ctx.save();
        const starX = sm.cx + (i - 1) * starStep;
        const starY = ry + sm.s(55);
        ctx.translate(starX, starY);
        const scale = starT >= 1 ? 1 : (starT < 0.75 ? starT * 1.33 : 1 + 0.25 * Math.sin((starT - 0.75) * Math.PI * 4));
        ctx.scale(Math.max(0.01, scale), Math.max(0.01, scale));
        this.drawRatingStar(ctx, 0, 0, starR, i < this.runRating);
        ctx.restore();
      }
    }

    ctx.fillStyle = '#6B4226';
    ctx.font = `bold ${Math.max(8.5, Math.min(sm.font(11.5, 9), 11.5 * ky))}px sans-serif`;
    // Only money here: the task count lives above the divider.
    ResourceManager.drawText(ctx,
      `金币 +${displayCoins}`,
      sm.cx,
      ry + sm.s(136),
      Math.max(80, rw - sm.s(170))
    );

    // Courier Rank Badge Card (based on cumulative earned coins)
    const { current: courierRank, next: nextCourierRank } = getRiderRank(this.totalEarnedCoins);
    const rankX = rx + sm.s(18);
    const rankW = rw - sm.s(36);
    const rankY = ry + sm.s(160);
    const rankH = sm.s(36);
    ctx.save();
    ctx.fillStyle = courierRank.badgeBg;
    ctx.strokeStyle = courierRank.badgeBorder;
    ctx.lineWidth = sm.lw(1.6);
    ctx.beginPath();
    ctx.roundRect(rankX, rankY, rankW, rankH, sm.s(9));
    ctx.fill();
    ctx.stroke();

    // Rank medal emblem on left
    const emblemR = sm.s(11.5);
    const emblemCx = rankX + sm.s(18);
    const emblemCy = rankY + rankH * 0.5;
    ctx.fillStyle = courierRank.badgeColor;
    ctx.beginPath();
    ctx.arc(emblemCx, emblemCy, emblemR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFDF7';
    ctx.lineWidth = sm.lw(1.2);
    ctx.beginPath();
    ctx.arc(emblemCx, emblemCy, emblemR * 0.76, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${sm.font(8, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, `Lv${courierRank.level}`, emblemCx, emblemCy + sm.s(0.5));

    // Rank title + optional promotion pill
    const titleX = emblemCx + emblemR + sm.s(7);
    const rankedUp = this.runRankUpFrom !== null && courierRank.level > this.runRankUpFrom;
    const rightColW = Math.min(sm.s(106), rankW * 0.41);
    const titleMaxW = rankW - (titleX - rankX) - rightColW - sm.s(10);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = courierRank.badgeColor;
    ctx.font = `900 ${sm.font(12, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, courierRank.title, titleX, rankY + sm.s(16), titleMaxW);

    ctx.fillStyle = '#6B4226';
    ctx.font = `${sm.font(8.5, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      rankedUp ? '恭喜晋升!' : '快递员段位',
      titleX,
      rankY + sm.s(29),
      titleMaxW
    );
    if (rankedUp) {
      const tagW = sm.s(30);
      const tagH = sm.s(13);
      const tagX = Math.min(rankX + rankW - rightColW - tagW - sm.s(6), titleX + sm.s(44));
      const tagY = rankY + sm.s(18.5);
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.roundRect(tagX, tagY, tagW, tagH, tagH * 0.5);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `900 ${sm.font(7.5, 6.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, '晋升', tagX + tagW * 0.5, tagY + tagH * 0.52);
    }

    // Right side: cumulative earned coins + mini progress bar to next tier
    const rightEdge = rankX + rankW - sm.s(10);
    const barTrackW = Math.min(sm.s(90), rightColW - sm.s(6));
    const barTrackX = rightEdge - barTrackW;
    const barTrackY = rankY + sm.s(23);
    const barTrackH = sm.s(5.5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = courierRank.badgeColor;
    ctx.font = `bold ${sm.font(8.5, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      nextCourierRank
        ? `累计 ${this.totalEarnedCoins}/${nextCourierRank.minCoins}币`
        : `累计 ${this.totalEarnedCoins}币·宗师`,
      rightEdge,
      rankY + sm.s(16),
      rightColW
    );
    ctx.fillStyle = 'rgba(120, 85, 58, 0.16)';
    ctx.beginPath();
    ctx.roundRect(barTrackX, barTrackY, barTrackW, barTrackH, barTrackH * 0.5);
    ctx.fill();
    const rankRatio = nextCourierRank
      ? Math.max(
          0.06,
          Math.min(
            1,
            (this.totalEarnedCoins - courierRank.minCoins) /
              Math.max(1, nextCourierRank.minCoins - courierRank.minCoins)
          )
        )
      : 1;
    ctx.fillStyle = courierRank.badgeColor;
    ctx.beginPath();
    ctx.roundRect(barTrackX, barTrackY, barTrackW * rankRatio, barTrackH, barTrackH * 0.5);
    ctx.fill();
    ctx.restore();

    // Lower stack is measured below the courier rank card: cause -> neighbour -> rows.
    let lowerTop = rankY + rankH + sm.s(10);
    // Packing-cause card: give the causal sentence its own visual weight.
    if (this.settlementCause) {
      const ccX = rx + sm.s(18);
      const ccW = rw - sm.s(36);
      const ccY = lowerTop;
      const ccH = sm.s(36);
      ResourceManager.drawCreamPanel(ctx, ccX, ccY, ccW, ccH, sm.s(9));
      // Gold spine ties the cause card to the neighbour story card.
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = sm.lw(1.2);
      ctx.beginPath();
      ctx.roundRect(ccX + sm.s(6), ccY + sm.s(6), sm.s(4), ccH - sm.s(12), sm.s(2));
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#92400E';
      ctx.font = `900 ${Math.max(8, Math.min(sm.font(9.5, 8), 9.5 * ky))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '装车复盘', ccX + sm.s(12), ccY + sm.s(11));
      ctx.fillStyle = '#7C2D12';
      ctx.font = `bold ${Math.max(8.5, Math.min(sm.font(10.5, 8.5), 10.5 * ky))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, this.settlementCause, ccX + sm.s(12), ccY + sm.s(25), ccW - sm.s(24));
      lowerTop = ccY + ccH + sm.s(8);
    }

    // Neighbour story card: carry the codex content into the receipt.
    if (sm.neighborCard) {
      const cardX = rx + sm.s(18);
      const cardW = rw - sm.s(36);
      const cardY = lowerTop;
      const cardH = sm.s(46);
      ResourceManager.drawCreamPanel(ctx, cardX, cardY, cardW, cardH, sm.s(10));
      const avR = sm.s(12);
      const avX = cardX + sm.s(18);
      const avY = cardY + cardH * 0.5;
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = INK;
      ctx.lineWidth = sm.lw(1.5);
      ctx.beginPath();
      ctx.arc(avX, avY, avR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = `900 ${sm.font(10.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, sm.neighborCard.name.slice(0, 1), avX, avY + 1);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#7C4A21';
      ctx.font = `900 ${sm.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `${sm.neighborCard.name} · ${sm.neighborCard.chapterTitle}`,
        cardX + sm.s(36),
        cardY + sm.s(15),
        cardW - sm.s(44)
      );
      ctx.fillStyle = '#6B4226';
      ctx.font = `${sm.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, sm.neighborCard.line, cardX + sm.s(36), cardY + sm.s(31), cardW - sm.s(44));
      lowerTop = cardY + cardH + sm.s(8);
    }

    // Bottom barcode & optional unlock badge — compute first so rows clamp safely above them
    const barMargin = Math.min(rw * 0.22, sm.s(65));
    const barStep = Math.max(3, sm.s(6));
    const barH = Math.max(8, sm.s(16));
    const barY = ry + sm.rh - sm.s(34);
    ctx.fillStyle = INK;
    for (let bx = rx + barMargin; bx < rx + rw - barMargin; bx += barStep) {
      ctx.fillRect(
        bx,
        barY,
        Math.round(bx) % 2 === 0 ? sm.s(3) : sm.s(1.5),
        barH
      );
    }

    const badgeMaxW = rw - sm.s(46);
    let rowsBottomLimit = barY - sm.s(8);
    if (this.newlyUnlockedNames.length > 0) {
      const names = this.newlyUnlockedNames;
      const twoLine = names.length > 1;
      const badgeH = twoLine ? Math.max(28, sm.s(38)) : Math.max(18, sm.s(26));
      const badgeY = barY - badgeH - sm.s(8);
      rowsBottomLimit = badgeY - sm.s(8);
      ctx.fillStyle = '#DCFCE7';
      ctx.strokeStyle = '#16A34A';
      ctx.lineWidth = sm.lw(1.5);
      ctx.beginPath();
      ctx.roundRect(rx + sm.s(18), badgeY, rw - sm.s(36), badgeH, sm.s(8));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#15803D';
      ctx.textAlign = 'center';
      if (!twoLine) {
        ctx.font = `bold ${Math.max(8.5, Math.min(sm.font(11.5, 8.5), 11.5 * ky))}px sans-serif`;
        ResourceManager.drawText(ctx, `🎉 解锁街坊图鉴：${names[0]}`, sm.cx, badgeY + badgeH * 0.62, badgeMaxW);
      } else {
        ctx.font = `bold ${Math.max(8, Math.min(sm.font(10.5, 8), 10.5 * ky))}px sans-serif`;
        ResourceManager.drawText(ctx, `🎉 解锁 ${names.length} 位新街坊`, sm.cx, badgeY + badgeH * 0.34, badgeMaxW);
        let namesLine = names.slice(0, 3).join('、');
        if (ctx.measureText(namesLine).width > badgeMaxW) {
          namesLine = `${names.slice(0, 2).join('、')} 等 ${names.length} 位`;
        }
        if (ctx.measureText(namesLine).width > badgeMaxW) {
          namesLine = `${names[0]} 等 ${names.length} 位`;
        }
        ctx.font = `${Math.max(8, Math.min(sm.font(9.5, 7.5), 9.5 * ky))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, namesLine, sm.cx, badgeY + badgeH * 0.72, badgeMaxW);
      }
    } else if (this.levelPassed && !this.isFestivalChallenge && !this.challengeMode) {
      const badgeH = Math.max(18, sm.s(26));
      const badgeY = barY - badgeH - sm.s(8);
      rowsBottomLimit = badgeY - sm.s(8);
      ctx.fillStyle = '#FEF3C7';
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = sm.lw(1.5);
      ctx.beginPath();
      ctx.roundRect(rx + sm.s(18), badgeY, rw - sm.s(36), badgeH, sm.s(8));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#92400E';
      ctx.font = `bold ${Math.max(8.5, Math.min(sm.font(11, 8.5), 11 * ky))}px sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, 
        `🔓 已解锁第 ${levelCfg.level + 1} 关 · 难度升级`,
        sm.cx,
        badgeY + badgeH * 0.64,
        badgeMaxW
      );
    }

    const rows = this.getSummaryRows();
    const rowsTop = lowerTop + sm.s(8);
    const availRowsH = Math.max(sm.s(24), rowsBottomLimit - rowsTop + sm.s(6));
    const rowSpacing = Math.min(sm.s(25), availRowsH / Math.max(1, rows.length));
    const rowFont = Math.max(8, Math.min(sm.font(12, 8.5), rowSpacing * 0.74));
    const rowPadX = Math.max(sm.s(18), rw * 0.08);
    ctx.textBaseline = 'alphabetic';
    rows.forEach(([label, val], idx) => {
      const y = rowsTop + idx * rowSpacing;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6B4226';
      ctx.font = `${rowFont}px sans-serif`;
      ResourceManager.drawText(ctx, label, rx + rowPadX, y, rw * 0.54);
      ctx.textAlign = 'right';
      ctx.fillStyle = INK;
      ctx.font = `bold ${rowFont}px sans-serif`;
      ResourceManager.drawText(ctx, val, rx + rw - rowPadX, y, rw * 0.42);
    });

    ctx.save();
    const stampR = Math.max(14, Math.min(sm.s(24), 24 * ky));
    ctx.translate(rx + rw - sm.s(42), ry + sm.s(120));
    ctx.rotate(-0.22);
    const profitLabel = this.runProfitGrade === 3 ? 'S' : this.runProfitGrade === 2 ? 'A' : 'B';
    const profitColor =
      this.runProfitGrade === 3
        ? 'rgba(180, 83, 9, 0.9)'
        : this.runProfitGrade === 2
          ? 'rgba(29, 78, 216, 0.82)'
          : 'rgba(107, 114, 128, 0.82)';
    ctx.strokeStyle = profitColor;
    ctx.lineWidth = sm.lw(2.8);
    ctx.beginPath();
    ctx.arc(0, 0, stampR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = profitColor;
    ctx.font = `bold ${Math.max(8.5, Math.min(sm.font(12.5, 9), stampR * 0.52))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, `${profitLabel} 收益`, 0, 0);
    ctx.restore();

    ctx.restore();

    if (this.endlessSharePrompt && this.challengeMode === 'endless') {
      const pulse = platform.getReducedMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(this.visualTime * 5);
      ctx.save();
      ctx.strokeStyle = `rgba(250, 204, 21, ${0.45 + pulse * 0.5})`;
      ctx.lineWidth = sm.lw(2.4);
      ctx.beginPath();
      ctx.roundRect(
        posterBtnRect.x - sm.s(3),
        posterBtnRect.y - sm.s(3),
        posterBtnRect.w + sm.s(6),
        posterBtnRect.h + sm.s(6),
        posterBtnRect.h * 0.5
      );
      ctx.stroke();
      ctx.fillStyle = '#7C2D12';
      ctx.font = `900 ${sm.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ResourceManager.drawText(ctx, '第一次无尽 · 分享你的货塔', sm.cx, posterBtnRect.y - sm.s(7));
      ctx.restore();
    }
    ResourceManager.drawCandyButton(
      ctx,
      posterBtnRect.x,
      posterBtnRect.y,
      posterBtnRect.w,
      posterBtnRect.h,
      '分享这次货塔',
      'gold',
      sm.font(14, 10.5),
      false
    );

    if (sm.adEnabled) {
      ResourceManager.drawCandyButton(
        ctx,
        adBtnRect.x,
        adBtnRect.y,
        adBtnRect.w,
        adBtnRect.h,
        '🎬 看视频 · 本局收益直接翻倍 (×2)',
        'gold',
        sm.font(13.5, 10),
        false
      );
    }
    ResourceManager.drawCandyButton(
      ctx,
      nextBtnRect.x,
      nextBtnRect.y,
      nextBtnRect.w,
      nextBtnRect.h,
      this.challengeMode
        ? '再冲一局'
        : this.isFestivalChallenge
          ? '再跑一局'
          : this.levelPassed
            ? `第 ${this.currentLevel + 1} 关 →`
            : '同货架重装',
      'green',
      sm.font(16, 12),
      false
    );
    ResourceManager.drawCandyButton(
      ctx,
      lobbyBtnRect.x,
      lobbyBtnRect.y,
      lobbyBtnRect.w,
      lobbyBtnRect.h,
      '回老街',
      'cream',
      sm.font(15.5, 11.5),
      false
    );

    if (this.showReceiptPoster) {
      this.renderReceiptPoster(ctx);
    }
  }

  private getShortDistrictLabel(): string {
    const id = this.getActiveDistrict().id;
    switch (id) {
      case 'starter_zone':
        return '新手驿站';
      case 'old_street':
        return '清风老街';
      case 'cbd_night':
        return 'CBD夜市';
      case 'cyber_city':
        return '未来赛博城';
      case 'river_dock':
        return '江边码头';
      case 'mountain_station':
        return '山城坡道';
      default:
        return '清风老街';
    }
  }

  private getSharePostCopy(): {
    viralLine: string;
    shareTitle: string;
    shareDesc: string;
    challengeHook: string;
  } {
    const district = this.getShortDistrictLabel();
    const units = Math.max(1, this.runTowerUnits);
    const parcels = Math.max(1, this.runParcelCount);
    const earned = this.getRunTotal();

    if (this.runTowerUnits >= 7) {
      return {
        viralLine: `我在${district}顶了 ${units} 层危楼送外卖，交警看了都沉默！`,
        shareTitle: `我在${district}顶了 ${units} 层危楼送外卖，交警看了都沉默！你能顶几层？`,
        shareDesc: `【老街速递 · 骑手战报】${district} ${this.runRatingLabel}级评级 · 净收 ¥${earned} · 货塔 ${units} 格 (${parcels} 件)`,
        challengeHook: '你能顶几层不翻车？',
      };
    }
    if (this.towerCatchCount >= 1) {
      return {
        viralLine: `货箱半空起飞？我在${district}极限慢放神扑救，稳稳保住 ${parcels} 件快递！`,
        shareTitle: `差点当场翻车！我在${district}触发神之扑救稳送 ${parcels} 件货，净赚 ¥${earned}！`,
        shareDesc: `【老街速递 · 神级扑救】${district} ${this.runRatingLabel}级评级 · 净收 ¥${earned} · 货塔 ${units} 格`,
        challengeHook: '这波神扑救你能接住吗？',
      };
    }
    if (this.packingStats.isFull) {
      return {
        viralLine: `我在${district}把 ${parcels} 件奇葩快递死塞进货箱，连条缝都没留，交警直呼内行！`,
        shareTitle: `强迫症极度舒适！我在${district}把 ${parcels} 件货严丝合缝塞满箱子，赚了 ¥${earned}！`,
        shareDesc: `【老街速递 · 空间收纳鬼才】${district} ${this.runRatingLabel}级评级 · 净收 ¥${earned}`,
        challengeHook: '换你来装能塞几件？',
      };
    }
    if (this.runCollisions === 0 && this.runDeliveries >= 3) {
      return {
        viralLine: `我在${district}零碰撞丝滑送达 ${this.runDeliveries} 单，草莓蛋糕奶油尖都没歪！`,
        shareTitle: `老街秋名山车神！我在${district}零失误送达 ${this.runDeliveries} 单狂赚 ¥${earned}！`,
        shareDesc: `【老街速递 · 无伤跑单王】${district} ${this.runRatingLabel}级评级 · 净收 ¥${earned}`,
        challengeHook: '敢来比比谁更稳吗？',
      };
    }
    return {
      viralLine: `我在${district}顶着 ${units} 层快递塔一路狂飙，净赚 ¥${earned}，路人全看呆！`,
      shareTitle: `这单真装不下了！我在${district}叠了 ${units} 层货塔送达 ${parcels} 件，净收 ¥${earned}！`,
      shareDesc: `【老街速递 · 骑手小票】${district} ${this.runRatingLabel}级评级 · 净收 ¥${earned} · 货塔 ${units} 格`,
      challengeHook: '你能叠几层不塌房？',
    };
  }

  private getComedicReceiptTitle(): { title: string; tag: string; quip: string } {
    if (this.runTowerUnits >= 7) {
      return {
        title: '危楼建筑大师',
        tag: '物理引擎受害者',
        quip: '重心直冲天灵盖，转弯全凭引力与信仰，交警看了都沉默！',
      };
    }
    if (this.packingStats.isFull) {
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
      `给敷面膜女生送蛋糕 ${Math.max(1, maskGirl)} 次，被猫咖胖橘盯上 ${catHijacks} 次`,
      `为通宵程序员派送 ${Math.max(1, prog)} 杯冰奶茶，代码行行无Bug！`,
      `听遛鸟大爷在凉亭侃大山 ${Math.max(1, grandpa)} 次，喇叭比鸟更威风`,
    ];
  }

  private drawWrappedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines: number = 2
  ): number {
    const chars = Array.from(text);
    const lines: string[] = [];
    let current = '';
    for (let i = 0; i < chars.length; i++) {
      const next = current + chars[i];
      if (ctx.measureText(next).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = chars[i];
        if (lines.length >= maxLines) break;
      } else {
        current = next;
      }
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    } else if (current && lines.length === maxLines) {
      const lastIdx = lines.length - 1;
      let trimmed = lines[lastIdx];
      while (trimmed.length > 1 && ctx.measureText(trimmed + '…').width > maxWidth) {
        trimmed = trimmed.slice(0, -1);
      }
      lines[lastIdx] = trimmed + '…';
    }
    for (let i = 0; i < lines.length; i++) {
      ResourceManager.drawText(ctx, lines[i], x, y + i * lineHeight);
    }
    return lines.length;
  }

  /**
   * Procedural WeChat Mini-Program Sunburst Code (太阳码) rendered purely on Canvas.
   * Zero DOM / image dependencies, crisp at any resolution.
   */
  private drawWeChatMiniProgramCode(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number
  ): void {
    ctx.save();
    ctx.translate(cx, cy);

    // Outer white badge disc
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = Math.max(1, r * 0.045);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Outer sunburst radial rays (36 deterministic capsules around perimeter)
    const rayCount = 36;
    const outerR = r * 0.89;
    const innerR = r * 0.71;
    const rayWidth = Math.max(1.2, r * 0.055);
    ctx.lineCap = 'round';
    for (let i = 0; i < rayCount; i++) {
      const ang = (i / rayCount) * Math.PI * 2 - Math.PI * 0.5;
      const hash = ((i * 17 + 7) % 11) / 11;
      const segStart = innerR + (hash > 0.68 ? r * 0.05 : 0);
      const segEnd = outerR - (hash < 0.25 ? r * 0.05 : 0);
      ctx.strokeStyle = i % 6 === 0 ? '#07C160' : '#1F2937';
      ctx.lineWidth = rayWidth;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * segStart, Math.sin(ang) * segStart);
      ctx.lineTo(Math.cos(ang) * segEnd, Math.sin(ang) * segEnd);
      ctx.stroke();
    }

    // Middle concentric data arcs
    ctx.lineWidth = Math.max(1.1, r * 0.05);
    const ringRadii = [r * 0.61, r * 0.5];
    for (let ring = 0; ring < ringRadii.length; ring++) {
      const rr = ringRadii[ring];
      const segs = 10 + ring * 2;
      for (let s = 0; s < segs; s++) {
        if ((s + ring) % 3 === 0) continue;
        const a0 = (s / segs) * Math.PI * 2 + ring * 0.22;
        const a1 = a0 + (Math.PI * 2) / segs * 0.58;
        ctx.strokeStyle = (s + ring) % 4 === 1 ? '#07C160' : '#1F2937';
        ctx.beginPath();
        ctx.arc(0, 0, rr, a0, a1);
        ctx.stroke();
      }
    }

    // 3 classic circular finder eyes (top-left, top-right, bottom-left)
    const eyeDist = r * 0.43;
    const eyeAngles = [-Math.PI * 0.75, -Math.PI * 0.25, Math.PI * 0.75];
    for (let e = 0; e < eyeAngles.length; e++) {
      const ex = Math.cos(eyeAngles[e]) * eyeDist;
      const ey = Math.sin(eyeAngles[e]) * eyeDist;
      const er = r * 0.13;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex, ey, er * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1F2937';
      ctx.lineWidth = Math.max(1, r * 0.042);
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#07C160';
      ctx.beginPath();
      ctx.arc(ex, ey, er * 0.48, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center Courier Rush parcel emblem
    const coreR = r * 0.31;
    ctx.fillStyle = '#FFF9EC';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = Math.max(1, r * 0.045);
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const bw = coreR * 0.92;
    const bh = coreR * 0.78;
    ctx.fillStyle = '#F59E0B';
    ctx.strokeStyle = '#78350F';
    ctx.lineWidth = Math.max(0.8, r * 0.03);
    ctx.beginPath();
    ctx.roundRect(-bw * 0.5, -bh * 0.45, bw, bh, Math.max(1.5, r * 0.06));
    ctx.fill();
    ctx.stroke();
    // Tape stripe across mini parcel
    ctx.fillStyle = '#FEF3C7';
    ctx.fillRect(-bw * 0.16, -bh * 0.45, bw * 0.32, bh * 0.45);

    ctx.restore();
  }

  private renderReceiptPoster(ctx: CanvasRenderingContext2D): void {
    const rp = this.getReceiptPosterLayout();
    const { px: posterX, py: posterY, pw: posterW, ph: posterH, closeRect } = rp;
    const copy = this.getSharePostCopy();
    const funny = this.getComedicReceiptTitle();
    const districtName = this.getShortDistrictLabel();
    const notes = this.getSpecialReceiptNotes();
    const earned = this.getRunTotal();
    const ratingStr = ['B', 'A', 'S'][Math.max(0, this.runRating - 1)];

    ctx.save();
    // Dim modal backdrop
    ctx.fillStyle = 'rgba(20, 12, 6, 0.9)';
    ctx.fillRect(0, 0, rp.w, rp.h);

    // Record exact 3:4 poster bounds (close button sits cleanly outside above posterY)
    this.sharePosterRect = { x: posterX, y: posterY, w: posterW, h: posterH };

    // Drop shadow behind 3:4 poster
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.roundRect(posterX + rp.s(4), posterY + rp.s(6), posterW, posterH, rp.s(14));
    ctx.fill();

    // Base 3:4 thermal receipt poster card
    ctx.fillStyle = '#FFF9EC';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = rp.lw(2.2);
    ctx.beginPath();
    ctx.roundRect(posterX, posterY, posterW, posterH, rp.s(14));
    ctx.fill();
    ctx.stroke();

    // Inner receipt border
    const inset = rp.s(7);
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.22)';
    ctx.lineWidth = rp.lw(1);
    ctx.beginPath();
    ctx.roundRect(
      posterX + inset,
      posterY + inset,
      posterW - inset * 2,
      posterH - inset * 2,
      rp.s(10)
    );
    ctx.stroke();

    // Proportional vertical ruler based on 3:4 height (posterH)
    const padX = rp.s(16);
    const contentW = posterW - padX * 2;
    const u = posterH / 448; // 1.0 at standard 336x448 layout

    // 1. Header Banner (top 0% - 13% -> inside 5:4 share crop)
    const headerH = Math.round(56 * u);
    ctx.fillStyle = '#7C2D12';
    ctx.beginPath();
    ctx.roundRect(posterX + rp.s(10), posterY + rp.s(10), posterW - rp.s(20), headerH, rp.s(10));
    ctx.fill();

    ctx.fillStyle = '#FCD34D';
    ctx.font = `900 ${Math.max(8.5, rp.font(10, 8.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(
      ctx,
      `老街速递 · ${districtName}战报`,
      posterX + rp.s(20),
      posterY + rp.s(10) + 21 * u,
      contentW * 0.66
    );

    // Level & order pill on header right
    const pillW = Math.min(rp.s(82), contentW * 0.34);
    const pillH = Math.round(18 * u);
    const pillX = posterX + posterW - rp.s(18) - pillW;
    const pillY = posterY + rp.s(10) + 8 * u;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, pillH * 0.5);
    ctx.fill();
    ctx.fillStyle = '#FEF3C7';
    ctx.font = `bold ${Math.max(7.5, rp.font(8.5, 7.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(
      ctx,
      `第${this.getActiveLevelConfig().level}关 · ${ratingStr}级`,
      pillX + pillW * 0.5,
      pillY + pillH * 0.52,
      pillW - rp.s(6)
    );

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${Math.max(11, rp.font(14, 11))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(
      ctx,
      `${this.getPlayerShareName()} · ${funny.title}`,
      posterX + rp.s(20),
      posterY + rp.s(10) + 45 * u,
      contentW - rp.s(12)
    );

    // 2. Highlighted Viral Comedic Quote Box (15% - 28% -> inside 5:4 share crop)
    const quoteY = posterY + Math.round(74 * u);
    const quoteH = Math.round(54 * u);
    ctx.fillStyle = '#FEF3C7';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = rp.lw(1.5);
    ctx.beginPath();
    ctx.roundRect(posterX + padX, quoteY, contentW, quoteH, rp.s(10));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B45309';
    ctx.font = `900 ${Math.max(12, rp.font(16, 12))}px Georgia, serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, '“', posterX + padX + rp.s(8), quoteY + 19 * u);

    ctx.fillStyle = '#7C2D12';
    ctx.font = `900 ${Math.max(9.5, rp.font(11.5, 9.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    this.drawWrappedText(
      ctx,
      copy.viralLine,
      posterX + padX + rp.s(22),
      quoteY + 21 * u,
      contentW - rp.s(32),
      18 * u,
      2
    );

    // 3. Centerpiece Split: Left Mini Receipt + Stamp, Right 2.5D Cargo Tower Silhouette (30% - 58% -> inside 5:4 share crop)
    const midY = posterY + Math.round(138 * u);
    const midH = Math.round(122 * u);
    const miniW = Math.round(contentW * 0.59);
    const miniX = posterX + padX;
    const miniY = midY;

    ctx.save();
    ctx.translate(miniX + miniW * 0.5, miniY + midH * 0.5);
    ctx.rotate(-0.018);
    ctx.translate(-(miniX + miniW * 0.5), -(miniY + midH * 0.5));
    ctx.fillStyle = '#FFFDF7';
    ctx.strokeStyle = '#B59E7A';
    ctx.lineWidth = rp.lw(1.3);
    ctx.beginPath();
    ctx.roundRect(miniX, miniY, miniW, midH, rp.s(8));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B45309';
    ctx.font = `900 ${Math.max(8, rp.font(9, 7.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, '骑手运费小票', miniX + rp.s(10), miniY + 18 * u);
    ctx.fillStyle = '#9A7B56';
    ctx.font = `${Math.max(7, rp.font(7.5, 6.5))}px monospace`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, `#${1000 + (this.todayRuns % 9000)}`, miniX + miniW - rp.s(10), miniY + 18 * u);

    ctx.strokeStyle = '#D6C2A3';
    ctx.setLineDash([rp.s(3), rp.s(2)]);
    ctx.beginPath();
    ctx.moveTo(miniX + rp.s(10), miniY + 24 * u);
    ctx.lineTo(miniX + miniW - rp.s(10), miniY + 24 * u);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#15803D';
    ctx.font = `900 ${Math.max(15, rp.font(21, 16))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `+¥${earned}`, miniX + rp.s(10), miniY + 50 * u, miniW - rp.s(20));

    ctx.fillStyle = '#5C3A21';
    ctx.font = `bold ${Math.max(8.5, rp.font(10, 8.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `货塔 ${this.runTowerUnits} 格 · ${this.runParcelCount} 件`,
      miniX + rp.s(10),
      miniY + 70 * u,
      miniW - rp.s(20)
    );
    ctx.fillStyle = '#78553A';
    ctx.font = `${Math.max(8, rp.font(9, 7.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `准时送达 ${this.runDeliveries} 单 · 零撞 ${this.runCollisions === 0 ? '达成' : `${this.runCollisions}次`}`,
      miniX + rp.s(10),
      miniY + 88 * u,
      miniW - rp.s(20)
    );
    ResourceManager.drawText(
      ctx,
      `今日最佳 ${this.todayBestTowerUnits} 格 · ¥${this.todayEarnings}`,
      miniX + rp.s(10),
      miniY + 106 * u,
      miniW - rp.s(20)
    );
    ctx.restore();

    // Red official stamp overlapping mini receipt top-right
    ctx.save();
    const stampR = Math.round(22 * u);
    ctx.translate(miniX + miniW - rp.s(14), miniY + 34 * u);
    ctx.rotate(-0.18);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.84)';
    ctx.lineWidth = rp.lw(1.8);
    ctx.beginPath();
    ctx.arc(0, 0, stampR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, stampR * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(220, 38, 38, 0.86)';
    ctx.font = `900 ${Math.max(6.5, rp.font(7.5, 6.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '老街单王', 0, -stampR * 0.24);
    ResourceManager.drawText(ctx, '官方认证', 0, stampR * 0.26);
    ctx.restore();

    // Right tower panel inside centerpiece
    const towerAreaX = miniX + miniW + rp.s(10);
    const towerAreaW = posterX + padX + contentW - towerAreaX;
    const towerCenterX = towerAreaX + towerAreaW * 0.5;
    ctx.fillStyle = '#FFFDF7';
    ctx.strokeStyle = '#E5D3B3';
    ctx.lineWidth = rp.lw(1.2);
    ctx.beginPath();
    ctx.roundRect(towerAreaX, midY, towerAreaW, midH, rp.s(8));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B45309';
    ctx.font = `900 ${Math.max(8, rp.font(9.5, 8))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(
      ctx,
      `${this.runTowerUnits} 格危楼`,
      towerCenterX,
      midY + 18 * u,
      towerAreaW - rp.s(8)
    );
    this.drawSummaryTowerSilhouette(
      ctx,
      towerCenterX,
      midY + midH - 22 * u,
      Math.max(0.75, Math.min(1.1, rp.sf * u * 0.95))
    );

    // 4. Special Old-Street Note + Barcode Strip (60% - 72%)
    const divY = posterY + Math.round(274 * u);
    // Ticket notches on left and right edges
    ctx.fillStyle = 'rgba(20, 12, 6, 0.9)';
    ctx.beginPath();
    ctx.arc(posterX, divY, rp.s(6), -Math.PI * 0.5, Math.PI * 0.5);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(posterX + posterW, divY, rp.s(6), Math.PI * 0.5, Math.PI * 1.5);
    ctx.fill();

    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = rp.lw(1.2);
    ctx.setLineDash([rp.s(4), rp.s(3)]);
    ctx.beginPath();
    ctx.moveTo(posterX + rp.s(12), divY);
    ctx.lineTo(posterX + posterW - rp.s(12), divY);
    ctx.stroke();
    ctx.setLineDash([]);

    const noteY = divY + Math.round(10 * u);
    ctx.fillStyle = '#FFFDF7';
    ctx.strokeStyle = '#E5D3B3';
    ctx.lineWidth = rp.lw(1);
    ctx.beginPath();
    ctx.roundRect(posterX + padX, noteY, contentW, Math.round(44 * u), rp.s(8));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#92400E';
    ctx.font = `bold ${Math.max(8, rp.font(9, 7.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, `街道花絮：${notes[0]}`, posterX + padX + rp.s(8), noteY + 17 * u, contentW - rp.s(16));

    // Thermal barcode inside the note card
    const barX = posterX + padX + rp.s(8);
    const barY = noteY + 24 * u;
    const barEnd = posterX + padX + contentW * 0.6;
    let bx = barX;
    let bi = 0;
    while (bx < barEnd) {
      const bw = (bi % 4 === 0 ? 2.2 : 1.1) * rp.lw(1);
      ctx.fillStyle = '#3A2111';
      ctx.fillRect(bx, barY, bw, 11 * u);
      bx += bw + rp.s(1.6);
      bi++;
    }
    ctx.fillStyle = '#8C6239';
    ctx.font = `${Math.max(6.5, rp.font(7.5, 6.5))}px monospace`;
    ctx.textAlign = 'right';
    const serial = `${this.todayDate.replace(/-/g, '')}-${String(earned).padStart(4, '0')}`;
    ResourceManager.drawText(ctx, `NO.${serial}`, posterX + padX + contentW - rp.s(8), barY + 9 * u);

    // 5. Bottom Footer: Challenge Hook + WeChat Mini-Program Sun Code (75% - 98%)
    const footY = posterY + Math.round(338 * u);
    const footH = posterY + posterH - footY - rp.s(12);
    const qrR = Math.max(rp.s(26), Math.min(rp.s(38), footH * 0.43));
    const qrCx = posterX + posterW - padX - qrR - rp.s(4);
    const qrCy = footY + footH * 0.44;

    const ctaW = qrCx - qrR - (posterX + padX) - rp.s(10);
    ctx.fillStyle = '#7C2D12';
    ctx.font = `900 ${Math.max(12, rp.font(16, 12))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, copy.challengeHook, posterX + padX, footY + 24 * u, ctaW);

    ctx.fillStyle = '#6B4226';
    ctx.font = `bold ${Math.max(8, rp.font(9.5, 8))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '长按识别右侧小程序码', posterX + padX, footY + 44 * u, ctaW);

    ctx.fillStyle = '#B45309';
    ctx.font = `${Math.max(7.5, rp.font(8.5, 7.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '微信搜一搜「老街速递」即玩', posterX + padX, footY + 60 * u, ctaW);

    // Small tag pill
    const tagW = Math.min(ctaW, rp.s(128));
    const tagH = Math.round(18 * u);
    const tagY = footY + 68 * u;
    ctx.fillStyle = '#DCFCE7';
    ctx.strokeStyle = '#16A34A';
    ctx.lineWidth = rp.lw(1);
    ctx.beginPath();
    ctx.roundRect(posterX + padX, tagY, tagW, tagH, tagH * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#15803D';
    ctx.font = `bold ${Math.max(7.5, rp.font(8, 7))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '单手开电驴 · 极限叠高高', posterX + padX + tagW * 0.5, tagY + tagH * 0.52, tagW - rp.s(8));

    // Procedural WeChat Mini-Program Sun Code on bottom-right
    this.drawWeChatMiniProgramCode(ctx, qrCx, qrCy, qrR);
    ctx.fillStyle = '#78553A';
    ctx.font = `bold ${Math.max(6.5, rp.font(7.5, 6.5))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, '微信小程序码', qrCx, qrCy + qrR + Math.round(11 * u));

    // External action buttons below poster + close button above poster
    const { shareBtnRect, saveBtnRect } = rp;
    this.sharePosterShareRect = { ...shareBtnRect };
    this.sharePosterSaveRect = { ...saveBtnRect };
    ResourceManager.drawCandyButton(
      ctx,
      shareBtnRect.x,
      shareBtnRect.y,
      shareBtnRect.w,
      shareBtnRect.h,
      '分享战绩给好友',
      'gold',
      rp.font(13.5, 10),
      false
    );
    ResourceManager.drawCandyButton(
      ctx,
      saveBtnRect.x,
      saveBtnRect.y,
      saveBtnRect.w,
      saveBtnRect.h,
      '保存3:4海报',
      'green',
      rp.font(13.5, 10),
      false
    );

    // Close button outside poster top-right
    spriteManager.drawCelPanel(
      ctx,
      closeRect.x,
      closeRect.y,
      closeRect.w,
      closeRect.h,
      closeRect.w * 0.5,
      '#FEF2F2',
      '#DC2626',
      rp.lw(1.8)
    );
    ctx.fillStyle = '#DC2626';
    ctx.font = `bold ${rp.font(14, 10.5)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '✕', closeRect.x + closeRect.w * 0.5, closeRect.y + closeRect.h * 0.52);

    ctx.restore();
  }

  private handleReceiptPosterTap(x: number, y: number): void {
    const rp = this.getReceiptPosterLayout();
    const { closeRect, shareBtnRect, saveBtnRect } = rp;
    const shareRect = this.sharePosterShareRect ?? shareBtnRect;
    const saveRect = this.sharePosterSaveRect ?? saveBtnRect;
    const hitPad = rp.s(6);
    if (
      x >= closeRect.x - hitPad &&
      x <= closeRect.x + closeRect.w + hitPad &&
      y >= closeRect.y - hitPad &&
      y <= closeRect.y + closeRect.h + hitPad
    ) {
      this.showReceiptPoster = false;
      platform.playSound('tap');
      return;
    }
    if (
      x >= shareRect.x &&
      x <= shareRect.x + shareRect.w &&
      y >= shareRect.y - rp.s(2) &&
      y <= shareRect.y + shareRect.h + rp.s(2)
    ) {
      const copy = this.getSharePostCopy();
      const query = `level=${this.currentLevel}&tower=${this.runTowerUnits}&parcels=${this.runParcelCount}`;
      track('share_click', {
        level: this.currentLevel,
        tower: this.runTowerUnits,
        parcels: this.runParcelCount,
        runTotal: this.getRunTotal(),
      });
      const rect = this.sharePosterRect;
      const onCaptured = (imagePath: string) => {
        const shared = platform.shareContent(copy.shareTitle, copy.shareDesc, imagePath, query);
        track('share_result', { ok: shared, withImage: !!imagePath });
        platform.playSound('victory');
        this.showNotice(shared ? '🎉 分享卡已生成，快发给好友比比谁能顶！' : '分享未完成，请重试');
      };
      if (rect) {
        // WeChat share bubble uses 5:4 crop: capture the top 5:4 hero zone of the 3:4 poster
        const shareCropRect = {
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: Math.round(rect.w * 0.8),
        };
        platform.captureCanvasToTempRect(onCaptured, shareCropRect, { w: 500, h: 400 });
      } else {
        platform.captureCanvasToTemp(onCaptured);
      }
      return;
    }
    if (
      x >= saveRect.x &&
      x <= saveRect.x + saveRect.w &&
      y >= saveRect.y - rp.s(2) &&
      y <= saveRect.y + saveRect.h + rp.s(2)
    ) {
      platform.playSound('upgrade');
      track('save_poster_click', { level: this.currentLevel, runTotal: this.getRunTotal() });
      platform.saveImagePosterRect(this.sharePosterRect, (ok) => {
        track('save_poster_result', { ok });
        this.showNotice(ok ? '💾 3:4 海报已保存！去朋友圈晒一晒吧' : '保存取消或失败，请检查相册权限');
      });
      return;
    }
  }

  /**
   * Draws a miniature cargo-tower silhouette stamp ("{runParcelCount} 件") on the thermal receipt.
   */
  private drawSummaryTowerSilhouette(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    scale: number = viewportAdapter.scaleFactor
  ): void {
    const count = Math.max(1, this.runParcelCount);
    const types = this.towerPeakTypes.length > 0 ? this.towerPeakTypes : Array.from({ length: count }, () => 'normal' as ParcelType);
    const shown = types.slice(0, 8);
    const unitH = Math.max(4.5, Math.min(7, 42 / shown.length)) * scale;

    ctx.save();
    ctx.fillStyle = '#FEF9EC';
    ctx.strokeStyle = '#D6C2A3';
    ctx.lineWidth = Math.max(1, 1.4 * scale);
    ctx.beginPath();
    ctx.roundRect(cx - 26 * scale, baseY - 54 * scale, 52 * scale, 66 * scale, 8 * scale);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#5C3A21';
    ctx.fillRect(cx - 14 * scale, baseY - 12 * scale, 28 * scale, 3 * scale);

    let y = baseY - 13 * scale;
    for (let i = 0; i < shown.length; i++) {
      const t = shown[i];
      const w = (t === 'fan' ? 24 : t === 'long' ? 14 : t === 'fragile' ? 20 : 18) * scale;
      const swayX = Math.sin(i * 1.4) * 1.6 * scale;
      ctx.fillStyle =
        t === 'fragile'
          ? '#F472B6'
          : t === 'fresh'
          ? '#38BDF8'
          : t === 'long'
          ? '#B45309'
          : '#3A2111';
      ctx.fillRect(cx - w / 2 + swayX, y - unitH, w, unitH - Math.max(0.8, scale));
      y -= unitH;
    }

    ctx.fillStyle = '#B45309';
    ctx.font = `bold ${Math.max(7.5, Math.round(8.5 * scale * 10) / 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, `${this.runParcelCount} 件`, cx, baseY + 4.5 * scale);
    ctx.restore();
  }

  private renderGarage(ctx: CanvasRenderingContext2D): void {
    const gl = this.getGarageLayout();
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    ctx.fillStyle = 'rgba(35, 24, 17, 0.72)';
    ctx.fillRect(0, 0, gl.w, gl.h);

    ResourceManager.drawBackButton(ctx, gl.backRect.x, gl.backRect.y, gl.backRect.w);

    const { x: tX, y: tY, w: tW, h: tH } = gl.ticketRect;
    this.hudManager.drawLogisticsTicket(ctx, tX, tY, tW, tH, '#FF6B1A', gl.s(18), tY + gl.s(18));

    ctx.save();
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#FFFDF5';
    ctx.font = `bold ${gl.font(9, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, 'GARAGE WAYBILL · 车库改装调度单', tX + gl.s(9), tY + gl.s(9));
    this.hudManager.drawMiniBarcode(ctx, tX + tW - gl.s(34), tY + gl.s(4.5), gl.s(9), 'rgba(255, 253, 245, 0.9)');

    ctx.fillStyle = INK;
    ctx.font = `bold ${gl.font(16, 12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, '老街车库 · 装备升级', tX + gl.s(10), tY + gl.s(29));

    const activeVehicle = VEHICLE_UPGRADES.find((v) => v.id === this.currentVehicleId) ?? VEHICLE_UPGRADES[0];
    const activeBox = BOX_UPGRADES.find((b) => b.id === this.currentBoxId) ?? BOX_UPGRADES[0];
    const infoW = tW - gl.s(104);
    ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
    ctx.strokeStyle = '#EADBC0';
    ctx.lineWidth = gl.lw(1.4);
    ctx.beginPath();
    ctx.roundRect(tX + gl.s(10), tY + gl.s(40), infoW, gl.s(18), gl.s(9));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#6B4226';
    ctx.font = `bold ${gl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, 
      `当前: ${activeVehicle.name} · ${activeBox.cols}×${activeBox.rows}格 · ${this.getCurrentSkinName()}`,
      tX + gl.s(17),
      tY + gl.s(49),
      infoW - gl.s(14)
    );

    const stampW = gl.s(86);
    const stampH = gl.s(30);
    ctx.fillStyle = '#FEF08A';
    ctx.strokeStyle = INK;
    ctx.lineWidth = gl.lw(2);
    ctx.beginPath();
    ctx.roundRect(tX + tW - stampW - gl.s(10), tY + gl.s(25), stampW, stampH, gl.s(6));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#92400E';
    ctx.font = `900 ${gl.font(13, 10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const stampCx = tX + tW - stampW * 0.5 - gl.s(10);
    const stampCy = tY + gl.s(40);
    const stampTxt = `${this.coins}`;
    const stampTw = ctx.measureText(stampTxt).width;
    const stampR = gl.s(8);
    const stampGx = stampCx - (stampR * 2 + gl.s(4) + stampTw) * 0.5;
    ResourceManager.drawCoinIcon(ctx, stampGx + stampR, stampCy, stampR);
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, stampTxt, stampGx + stampR * 2 + gl.s(4), stampCy);

    const tabs: { key: GarageTab; label: string; tag: string }[] = [
      { key: 'box', label: '货箱', tag: 'BOX' },
      { key: 'vehicle', label: '座驾', tag: 'FLEET' },
      { key: 'accessory', label: '保温', tag: 'GEAR' },
      { key: 'skin', label: '涂装', tag: 'PAINT' },
      { key: 'tower', label: '货塔', tag: 'RACK' },
    ];
    tabs.forEach((t, i) => {
      const tx = gl.tabStartX + i * (gl.tabW + gl.tabGap);
      const active = this.garageTab === t.key;
      this.hudManager.drawLogisticsTicket(
        ctx,
        tx,
        gl.tabY,
        gl.tabW,
        gl.tabH,
        active ? '#FF6B1A' : '#D6C7AE',
        gl.s(9)
      );
      if (active) {
        ctx.fillStyle = '#FEF3C7';
        ctx.fillRect(tx + gl.s(2), gl.tabY + gl.s(12), gl.tabW - gl.s(4), gl.tabH - gl.s(16));
      }
      ctx.fillStyle = active ? '#FFFDF5' : '#57534E';
      ctx.font = `bold ${gl.font(6, 5)}px sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(ctx, t.tag, tx + gl.s(3), gl.tabY + gl.s(5.5));
      this.hudManager.drawMiniBarcode(
        ctx,
        tx + gl.tabW - gl.s(17),
        gl.tabY + gl.s(2.5),
        gl.s(4),
        active ? 'rgba(255, 253, 245, 0.9)' : 'rgba(87, 83, 78, 0.55)'
      );

      ctx.fillStyle = active ? INK : '#6B4F35';
      ctx.font = `bold ${gl.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ResourceManager.drawText(ctx, t.label, tx + gl.tabW * 0.5, gl.tabY + gl.s(24));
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
      vehicleClass?: VehicleUpgrade['vehicleClass'];
      vehicleId?: string;
      festivalId?: FestivalId;
      festivalName?: string;
      streakLocked?: boolean;
      rareLocked?: boolean;
      requirementText?: string;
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
            specText: `容积 ${b.cols * b.rows}格${b.sideSlots > 0 ? ` · 侧挂 ${b.sideSlots}` : ''}`,
          }))
        : this.garageTab === 'vehicle'
        ? VEHICLE_UPGRADES.map((v) => ({
            id: v.id,
            name: v.name,
            desc: v.desc,
            price: v.price,
            equipped: this.currentVehicleId === v.id,
            unlocked: this.unlockedVehicles.includes(v.id),
            rareLocked: !!v.requiredFiveHearts && this.getFiveHeartCount() < v.requiredFiveHearts,
            requirementText: v.requiredFiveHearts
              ? `5心街坊 ${this.getFiveHeartCount()}/${v.requiredFiveHearts}`
              : undefined,
            categoryTag: v.vehicleClass === 'truck' ? 'MINI TRUCK' : v.vehicleClass === 'trike' ? 'TRIKE' : 'E-SCOOTER',
            specText: `极速 ×${v.speedMult.toFixed(2)}${v.frontSlots > 0 ? ` · 挂钩 ${v.frontSlots}` : ''}${v.bedCapacity > 0 ? ` · 车斗 ${v.bedCapacity}` : ''}`,
            swatchColor: v.color,
            swatchAccent: v.accentColor,
            vehicleClass: v.vehicleClass,
            vehicleId: v.id,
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
            streakLocked: !!s.streakReward && !this.unlockedSkins.includes(s.id),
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

    const pageCount = Math.max(1, Math.ceil(items.length / 4));
    this.garagePage = Math.max(0, Math.min(this.garagePage, pageCount - 1));
    const pageItems = items.slice(this.garagePage * 4, this.garagePage * 4 + 4);
    pageItems.forEach((item, idx) => {
      const absoluteIdx = this.garagePage * 4 + idx;
      const iy = gl.listTop + idx * gl.cardStride;
      const cardX = gl.cardX;
      const cardW = gl.cardW;
      const cardH = gl.cardH;
      const affordable = this.coins >= item.price;
      const festivalLocked = !!item.festivalId && !item.unlocked;
      const streakLocked = !!item.streakLocked;
      const rareLocked = !!item.rareLocked;
      const specialLocked = festivalLocked || streakLocked || rareLocked;
      const headerCol = item.equipped
        ? '#16A34A'
        : item.unlocked
        ? '#FACC15'
        : specialLocked
        ? '#94A3B8'
        : affordable
        ? '#FF6B1A'
        : '#94A3B8';
      const darkHeaderText = item.unlocked && !item.equipped;

      this.hudManager.drawLogisticsTicket(ctx, cardX, iy, cardW, cardH, headerCol, gl.s(21), iy + gl.s(21));

      ctx.fillStyle = darkHeaderText ? INK : '#FFFDF5';
      ctx.font = `bold ${gl.font(9, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(ctx, `UNIT #0${absoluteIdx + 1} · ${item.categoryTag}`, cardX + gl.s(10), iy + gl.s(10.5));

      ctx.textAlign = 'right';
      ResourceManager.drawText(ctx, item.specText, cardX + cardW - gl.s(35), iy + gl.s(10.5));
      this.hudManager.drawMiniBarcode(
        ctx,
        cardX + cardW - gl.s(29),
        iy + gl.s(6),
        gl.s(9),
        darkHeaderText ? INK : 'rgba(255, 253, 245, 0.9)'
      );

      const stubW = gl.s(94);
      const stubX = cardX + cardW - stubW - gl.s(10);
      ctx.save();
      ctx.setLineDash([gl.s(3.5), gl.s(3)]);
      ctx.strokeStyle = 'rgba(35, 24, 17, 0.32)';
      ctx.lineWidth = gl.lw(1.2);
      ctx.beginPath();
      ctx.moveTo(stubX, iy + gl.s(26));
      ctx.lineTo(stubX, iy + cardH - gl.s(6));
      ctx.stroke();
      ctx.restore();

      let titleX = cardX + gl.s(12);
      if (item.vehicleClass && item.swatchColor) {
        const vx = cardX + gl.s(12);
        const vy = iy + gl.s(29);
        const vw = gl.s(28);
        const vh = gl.s(18);
        ctx.save();
        ctx.strokeStyle = INK;
        ctx.lineWidth = gl.lw(1.5);
        if (item.vehicleClass === 'truck') {
          // Mini truck thumbnail: cream cab + cargo bed + dual wheels
          ctx.fillStyle = '#FFFDF2';
          ctx.beginPath();
          ctx.roundRect(vx, vy + vh * 0.1, vw * 0.36, vh * 0.65, gl.s(3));
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#BAE6FD';
          ctx.fillRect(vx + gl.s(1.5), vy + vh * 0.18, vw * 0.2, vh * 0.28);
          ctx.fillStyle = item.swatchColor;
          ctx.beginPath();
          ctx.roundRect(vx + vw * 0.34, vy + vh * 0.22, vw * 0.64, vh * 0.52, gl.s(2.5));
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#2B2B2B';
          ctx.beginPath();
          ctx.arc(vx + vw * 0.22, vy + vh * 0.82, gl.s(3.2), 0, Math.PI * 2);
          ctx.arc(vx + vw * 0.78, vy + vh * 0.82, gl.s(3.2), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (item.vehicleClass === 'trike') {
          // Trike thumbnail: front cowl + open cargo bed + wheels
          ctx.fillStyle = item.swatchColor;
          ctx.beginPath();
          ctx.roundRect(vx + gl.s(2), vy + vh * 0.26, vw * 0.32, vh * 0.45, gl.s(3));
          ctx.roundRect(vx + vw * 0.34, vy + vh * 0.22, vw * 0.62, vh * 0.48, gl.s(2.5));
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = item.swatchAccent ?? INK;
          ctx.fillRect(vx + vw * 0.36, vy + vh * 0.24, vw * 0.56, gl.s(2.5));
          ctx.fillStyle = '#2B2B2B';
          ctx.beginPath();
          ctx.arc(vx + vw * 0.18, vy + vh * 0.82, gl.s(2.8), 0, Math.PI * 2);
          ctx.arc(vx + vw * 0.74, vy + vh * 0.82, gl.s(3.2), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          // Scooter thumbnail (+ windshield/star badge on v1/v3/v6)
          if (item.vehicleId === 'v1' || item.vehicleId === 'v3' || item.vehicleId === 'v6') {
            ctx.fillStyle = item.vehicleId === 'v6' ? '#FEF08A' : '#BAE6FD';
            ctx.beginPath();
            ctx.roundRect(vx + gl.s(3), vy + gl.s(0.5), gl.s(6), gl.s(6), gl.s(2));
            ctx.fill();
            ctx.stroke();
          }
          ctx.fillStyle = item.swatchColor;
          ctx.beginPath();
          ctx.roundRect(vx + gl.s(2), vy + vh * 0.3, vw - gl.s(4), vh * 0.44, gl.s(5));
          ctx.fill();
          ctx.stroke();
          if (item.swatchAccent) {
            ctx.fillStyle = item.swatchAccent;
            ctx.fillRect(vx + gl.s(7), vy + vh * 0.44, vw - gl.s(14), gl.s(3));
          }
          ctx.fillStyle = '#2B2B2B';
          ctx.beginPath();
          ctx.arc(vx + vw * 0.22, vy + vh * 0.82, gl.s(3), 0, Math.PI * 2);
          ctx.arc(vx + vw * 0.78, vy + vh * 0.82, gl.s(3), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
        titleX = cardX + gl.s(46);
      } else if (item.swatchColor) {
        ctx.fillStyle = item.swatchColor;
        ctx.strokeStyle = INK;
        ctx.lineWidth = gl.lw(1.8);
        ctx.beginPath();
        ctx.roundRect(cardX + gl.s(12), iy + gl.s(30), gl.s(16), gl.s(16), gl.s(4));
        ctx.fill();
        ctx.stroke();
        if (item.swatchAccent) {
          ctx.fillStyle = item.swatchAccent;
          ctx.fillRect(cardX + gl.s(15), iy + gl.s(40), gl.s(10), gl.s(4));
        }
        titleX = cardX + gl.s(34);
      }

      ctx.fillStyle = INK;
      ctx.font = `bold ${gl.font(15, 12)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ResourceManager.drawText(ctx, item.name, titleX, iy + gl.s(38), stubX - titleX - gl.s(8));

      ctx.fillStyle = '#6B4F35';
      ctx.font = `${gl.font(11.5, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      const line1 = item.desc.slice(0, 16);
      const line2 = item.desc.slice(16);
      ResourceManager.drawText(ctx, line1, cardX + gl.s(12), iy + gl.s(61), stubX - cardX - gl.s(16));
      if (line2 && cardH > gl.s(80)) {
        ResourceManager.drawText(ctx, line2, cardX + gl.s(12), iy + gl.s(78), stubX - cardX - gl.s(16));
      }

      const stampX = stubX + gl.s(6);
      const stampY = iy + gl.s(24) + Math.round((cardH - gl.s(28) - gl.s(46)) * 0.5);
      const stampWdt = stubW - gl.s(12);
      const stampHgt = Math.min(cardH - gl.s(32), gl.s(46));
      const stampFill = item.equipped
        ? '#DCFCE7'
        : item.unlocked
        ? '#FEF9C3'
        : specialLocked
        ? '#E5E7EB'
        : affordable
        ? '#FACC15'
        : '#E5E7EB';
      const stampBorder = item.equipped ? '#15803D' : INK;
      const stampMainColor = item.equipped ? '#15803D' : affordable || item.unlocked ? INK : '#6B7280';

      ctx.fillStyle = 'rgba(35, 24, 17, 0.22)';
      ctx.beginPath();
      ctx.roundRect(stampX + gl.s(2), stampY + gl.s(2.5), stampWdt, stampHgt, gl.s(6));
      ctx.fill();

      ctx.fillStyle = stampFill;
      ctx.strokeStyle = stampBorder;
      ctx.lineWidth = gl.lw(2);
      ctx.beginPath();
      ctx.roundRect(stampX, stampY, stampWdt, stampHgt, gl.s(6));
      ctx.fill();
      ctx.stroke();

      const showPrice = !item.equipped && !item.unlocked && !specialLocked;
      const mainLabel = item.equipped
        ? '✓ 已装备'
        : item.unlocked
        ? '切换装备'
        : rareLocked
        ? '未达成'
        : streakLocked
        ? '签到限定'
        : festivalLocked
        ? '节日限定'
        : `${item.price}`;
      const subLabel = item.equipped
        ? 'ACTIVE'
        : item.unlocked
        ? 'EQUIP'
        : rareLocked
        ? item.requirementText ?? '未达成'
        : streakLocked
        ? '连续签到 7 天'
        : festivalLocked
        ? `完成${item.festivalName ?? '节日'}`
        : affordable
        ? '点击改装'
        : '金币不足';

      ctx.fillStyle = stampMainColor;
      ctx.font = `bold ${gl.font(13, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      if (showPrice) {
        const priceTw = ctx.measureText(mainLabel).width;
        const priceR = gl.s(7.5);
        const priceGx = stampX + stampWdt * 0.5 - (priceR * 2 + gl.s(4) + priceTw) * 0.5;
        ResourceManager.drawCoinIcon(ctx, priceGx + priceR, stampY + stampHgt * 0.38, priceR);
        ctx.textAlign = 'left';
        ResourceManager.drawText(ctx, mainLabel, priceGx + priceR * 2 + gl.s(4), stampY + stampHgt * 0.38);
      } else {
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, mainLabel, stampX + stampWdt * 0.5, stampY + stampHgt * 0.38);
      }

      ctx.fillStyle = item.equipped ? '#166534' : '#78553A';
      ctx.font = `bold ${gl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, subLabel, stampX + stampWdt * 0.5, stampY + stampHgt * 0.74);
    });

    if (pageCount > 1) {
      ResourceManager.drawCandyButton(ctx, gl.pagerPrevRect.x, gl.pagerPrevRect.y, gl.pagerPrevRect.w, gl.pagerPrevRect.h, '‹ 上一页', 'cream', gl.font(11, 9), false);
      ctx.fillStyle = '#FFFDF5';
      ctx.font = `bold ${gl.font(11, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `${this.garagePage + 1} / ${pageCount}`, gl.cx, gl.pagerY + gl.pagerH * 0.5);
      ResourceManager.drawCandyButton(ctx, gl.pagerNextRect.x, gl.pagerNextRect.y, gl.pagerNextRect.w, gl.pagerNextRect.h, '下一页 ›', 'cream', gl.font(11, 9), false);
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
    const cl = this.getCodexLayout();
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, cl.w, cl.h);

    ResourceManager.drawBackButton(ctx, cl.backRect.x, cl.backRect.y, cl.backRect.w);

    const qStats = this.getDailyQuestStats();
    ctx.fillStyle = INK;
    ctx.font = `bold ${cl.font(17.5, 13.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '街坊图鉴 · 邻里满意度', cl.cx, cl.titleY - cl.s(4));
    ctx.fillStyle = qStats.ready > 0 ? '#6D28D9' : '#8C6239';
    ctx.font = `bold ${cl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `今日特需 ${qStats.completedToday}/${qStats.unlockedTotal} · 专属徽章 ${qStats.badgesCollected}/${this.neighbors.length}`,
      cl.cx,
      cl.titleY + cl.s(12)
    );

    const codexTabs = [
      { label: '老街坊', page: 0 },
      { label: '老巷 CBD', page: 1 },
      { label: '码头山城', page: 2 },
      { label: '新街区', page: 3 },
    ];
    codexTabs.forEach((tab, idx) => {
      const tx = cl.tabStartX + idx * (cl.tabW + cl.tabGap);
      const active = this.codexPage === tab.page;
      ctx.fillStyle = active ? '#FACC15' : '#FFFDF5';
      ctx.strokeStyle = INK;
      ctx.lineWidth = cl.lw(1.8);
      ctx.beginPath();
      ctx.roundRect(tx, cl.tabY, cl.tabW, cl.tabH, cl.s(8));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = active ? INK : '#78553A';
      ctx.font = `bold ${cl.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, active ? `● ${tab.label}` : tab.label, tx + cl.tabW * 0.5, cl.tabY + cl.tabH * 0.5);
    });

    const pageStart = this.codexPage * 4;
    const pageItems = this.neighbors.slice(pageStart, pageStart + 4);

    pageItems.forEach((n, localIdx) => {
      const idx = pageStart + localIdx;
      const col = localIdx % 2;
      const row = Math.floor(localIdx / 2);
      const cx = cl.cardStartX + col * (cl.cardW + cl.cardGap);
      const cy = cl.gridTop + row * cl.rowStride;
      const unlocked = this.isNeighborUnlocked(n);
      const isSelected = this.codexSelectedIdx === idx;
      const prefCfg = NEIGHBOR_PREFERENCE_CONFIGS[n.id];
      const sat = typeof n.satisfaction === 'number' ? n.satisfaction : 50;
      const satTier = getSatisfactionTier(sat);
      const questReady = this.isNeighborDailyQuestReady(n);
      const questDoneToday = !!n.specialQuestUnlocked && n.specialQuestDay === todayKey();
      const streak = n.prefStreak ?? 0;
      const streakTarget = prefCfg?.specialRequest.streakTarget ?? 3;

      ResourceManager.drawCreamPanel(ctx, cx, cy, cl.cardW, cl.cardH, cl.s(14));

      if (isSelected) {
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = cl.lw(2.4);
        ctx.beginPath();
        ctx.roundRect(cx - cl.s(2), cy - cl.s(2), cl.cardW + cl.s(4), cl.cardH + cl.s(4), cl.s(15));
        ctx.stroke();
      }
      if (unlocked && (questReady || this.getHeartLevel(n) >= 5)) {
        ctx.strokeStyle = questReady ? '#7C3AED' : '#F59E0B';
        ctx.lineWidth = cl.lw(2);
        ctx.beginPath();
        ctx.roundRect(cx + cl.s(1), cy + cl.s(1), cl.cardW - cl.s(2), cl.cardH - cl.s(2), cl.s(13));
        ctx.stroke();
      }

      ctx.fillStyle = unlocked ? (questReady ? '#EDE9FE' : '#FEF08A') : '#E2E8F0';
      ctx.strokeStyle = INK;
      ctx.lineWidth = cl.lw(1.6);
      ctx.beginPath();
      ctx.roundRect(cx + cl.s(10), cy + cl.s(10), cl.cardW - cl.s(20), cl.s(24), cl.s(12));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = INK;
      ctx.font = `bold ${cl.font(12, 10)}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ResourceManager.drawText(
        ctx,
        `${idx + 1}. ${n.name}`,
        cx + cl.s(13),
        cy + cl.s(26),
        unlocked ? cl.cardW - cl.s(54) : cl.cardW - cl.s(26)
      );

      // Compact top-right quest/badge dot on card header
      if (unlocked && questReady) {
        ctx.fillStyle = '#7C3AED';
        ctx.font = `bold ${cl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'right';
        ResourceManager.drawText(ctx, '★特需', cx + cl.cardW - cl.s(14), cy + cl.s(25));
      } else if (unlocked && (n.specialQuestDoneCount ?? 0) > 0) {
        ctx.fillStyle = '#15803D';
        ctx.font = `bold ${cl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'right';
        ResourceManager.drawText(ctx, '✓徽章', cx + cl.cardW - cl.s(14), cy + cl.s(25));
      }

      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.38;
      const portraitAction: NpcActionMode = unlocked && isSelected ? this.codexActionMode : 'idle';
      const portraitScale = isSelected ? 1.28 : 1.2;
      ResourceManager.drawNeighborCharacter(
        ctx,
        cx + cl.cardW * 0.5,
        cy + Math.round(cl.cardH * 0.6),
        n.id,
        portraitScale,
        unlocked,
        this.visualTime,
        portraitAction,
        idx * 1.15
      );
      ctx.restore();

      if (unlocked) {
        const hearts = this.getHeartLevel(n);
        for (let hi = 0; hi < 5; hi++) {
          ctx.save();
          ctx.globalAlpha = hi < hearts ? 1 : 0.16;
          ResourceManager.drawIcon(
            ctx,
            'heart',
            cx + cl.cardW * 0.5 + (hi - 2) * cl.s(8),
            cy + cl.s(39),
            cl.s(3)
          );
          ctx.restore();
        }
      }

      if (unlocked) {
        // Satisfaction bar + numeric readout
        const barW = cl.cardW - cl.s(28);
        const barH = cl.s(6);
        const barX = cx + cl.s(14);
        const barY = cy + cl.cardH - cl.s(35);
        ctx.fillStyle = '#E7D8BF';
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, barH * 0.5);
        ctx.fill();
        ctx.fillStyle = satTier.color;
        ctx.beginPath();
        ctx.roundRect(barX, barY, Math.max(barH, (barW * Math.max(0, Math.min(100, sat))) / 100), barH, barH * 0.5);
        ctx.fill();

        ctx.fillStyle = satTier.color;
        ctx.font = `bold ${cl.font(9.5, 8.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(
          ctx,
          `满意 ${sat}% · ${satTier.label}`,
          cx + cl.cardW * 0.5,
          cy + cl.cardH - cl.s(21),
          cl.cardW - cl.s(16)
        );

        const statusLine = questReady
          ? '★ 今日特需可接取'
          : questDoneToday
            ? '✓ 今日特需已完成'
            : streak > 0
              ? `♥ 偏好连击 ${Math.min(streak, streakTarget)}/${streakTarget}`
              : `偏好: ${prefCfg?.prefLabel ?? n.favParcel}`;
        ctx.fillStyle = questReady
          ? '#6D28D9'
          : questDoneToday
            ? '#15803D'
            : streak > 0
              ? '#BE185D'
              : '#8C6239';
        ctx.font = `bold ${cl.font(9.2, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, statusLine, cx + cl.cardW * 0.5, cy + cl.cardH - cl.s(8), cl.cardW - cl.s(16));
      } else {
        ctx.fillStyle = '#64748B';
        ctx.font = `bold ${cl.font(11, 9)}px sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, `送达 ${n.deliveries}/2 解锁`, cx + cl.cardW * 0.5, cy + cl.cardH - cl.s(28));
        ctx.fillStyle = '#8C6239';
        ctx.font = `${cl.font(9.5, 8.2)}px sans-serif`;
        ResourceManager.drawText(
          ctx,
          `偏好: ${prefCfg?.prefLabel ?? n.favParcel}`,
          cx + cl.cardW * 0.5,
          cy + cl.cardH - cl.s(12),
          cl.cardW - cl.s(16)
        );
      }
    });

    if (this.codexSelectedIdx >= 0 && this.neighbors[this.codexSelectedIdx]) {
      const nb = this.neighbors[this.codexSelectedIdx];
      const { x: bx, y: by, w: bw, h: bh } = cl.bioRect;
      ResourceManager.drawCreamPanel(ctx, bx, by, bw, bh, cl.s(14));

      ctx.fillStyle = INK;
      ctx.font = `bold ${cl.font(12.5, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ResourceManager.drawText(ctx, `${nb.name} · ${nb.title}`, bx + cl.s(14), by + cl.s(20), bw * 0.58);

      const sideLabel = nb.preferredSide === 0 ? '靠左道' : '靠右道';
      ctx.fillStyle = '#B45309';
      ctx.font = `bold ${cl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'right';
      ResourceManager.drawText(ctx, `${sideLabel} · ${nb.landmarkLabel}`, bx + bw - cl.s(14), by + cl.s(20), bw * 0.38);

      if (!this.isNeighborUnlocked(nb)) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#64748B';
        ctx.font = `bold ${cl.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, `🔒 再送 ${CODEX_UNLOCK_DELIVERIES - nb.deliveries} 单解锁街坊资料`, cl.cx, by + bh * 0.52);
        ctx.font = `${cl.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(ctx, '解锁后可查看满意度反馈、特别需求与故事', cl.cx, by + bh * 0.78);
        return;
      }

      const prefCfg = NEIGHBOR_PREFERENCE_CONFIGS[nb.id];
      const sat = typeof nb.satisfaction === 'number' ? nb.satisfaction : 50;
      const satTier = getSatisfactionTier(sat);
      const streak = nb.prefStreak ?? 0;
      const streakTarget = prefCfg?.specialRequest.streakTarget ?? 3;
      const questReady = this.isNeighborDailyQuestReady(nb);
      const questDoneToday = !!nb.specialQuestUnlocked && nb.specialQuestDay === todayKey();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#B45309';
      ctx.font = `bold ${cl.font(10.2, 8.8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `♥ ${this.getHeartLevel(nb)}/5 · 满意 ${sat}% (${satTier.label}) · 偏好：${prefCfg?.prefLabel ?? nb.favParcel}`,
        bx + cl.s(14),
        by + cl.s(40),
        bw - cl.s(28)
      );

      ctx.fillStyle = questReady ? '#6D28D9' : questDoneToday ? '#15803D' : '#6B4226';
      ctx.font = `bold ${cl.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      const questLine = questReady && prefCfg
        ? `★ 今日特需「${prefCfg.specialRequest.title}」可接取 (+${prefCfg.specialRequest.rewardCoins}币)`
        : questDoneToday && prefCfg
          ? `✓ 今日特需已完成 (累计${nb.specialQuestDoneCount ?? 1}次) · 徽章「${prefCfg.specialRequest.badgeTitle}」`
          : prefCfg
            ? `连续送达 ${Math.min(streak, streakTarget)}/${streakTarget} 次「${prefCfg.prefLabel}」解锁特别需求`
            : '';
      ResourceManager.drawText(ctx, questLine, bx + cl.s(14), by + cl.s(58), bw - cl.s(28));

      if (this.neighborGiftClaimable(nb)) {
        const giftH = Math.min(cl.s(26), bh - cl.s(82));
        const giftX = bx + cl.s(14);
        const giftY = by + bh - giftH - cl.s(10);
        ResourceManager.drawCandyButton(
          ctx,
          giftX,
          giftY,
          bw - cl.s(28),
          giftH,
          '领取礼物',
          'gold',
          cl.font(11, 9),
          false
        );
        return;
      }

      const pillGap = cl.s(8);
      const pillPad = cl.s(14);
      const pillW = (bw - pillPad * 2 - pillGap * 3) / 4;
      const pillH = Math.min(cl.s(24), bh - cl.s(82));
      const pillDefs: { key: string; label: string }[] = [
        { key: 'story', label: '街坊故事' },
        { key: 'feedback', label: questReady ? '★接取特需' : '满意·特需' },
        { key: 'wave', label: '挥手招呼' },
        { key: 'signature', label: '招牌动作' },
      ];
      pillDefs.forEach((btn, i) => {
        const px = bx + pillPad + i * (pillW + pillGap);
        const py = by + bh - pillH - cl.s(10);
        const isFeedbackPill = btn.key === 'feedback';
        const active = btn.key !== 'story' && !isFeedbackPill && this.codexActionMode === btn.key;
        ctx.fillStyle =
          isFeedbackPill && questReady
            ? '#7C3AED'
            : isFeedbackPill
              ? '#EDE9FE'
              : btn.key === 'story'
                ? '#FEF3C7'
                : active
                  ? '#FACC15'
                  : '#FFFDF5';
        ctx.strokeStyle = isFeedbackPill
          ? '#6D28D9'
          : btn.key === 'story' || active
            ? '#B45309'
            : '#B59E7A';
        ctx.lineWidth = cl.lw(isFeedbackPill || btn.key === 'story' || active ? 1.8 : 1.3);
        ctx.beginPath();
        ctx.roundRect(px, py, pillW, pillH, cl.s(7));
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle =
          isFeedbackPill && questReady
            ? '#FFFFFF'
            : isFeedbackPill
              ? '#5B21B6'
              : btn.key === 'story'
                ? '#92400E'
                : active
                  ? INK
                  : '#78553A';
        ctx.font = `bold ${cl.font(9.8, 8.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, btn.label, px + pillW * 0.5, py + pillH * 0.5, pillW - cl.s(4));
      });
      this.renderCodexStory(ctx, nb, cl);
      this.renderCodexFeedback(ctx, nb, cl);
    } else {
      ResourceManager.drawCandyButton(ctx, cl.cx - cl.s(115), cl.bioY + cl.s(20), cl.s(230), cl.s(46), '点击街坊查看满意度与特别需求', 'gold', cl.font(14, 11.5), false);
    }
  }

  /** Modal showing neighbor satisfaction gauge, preference streak, Special Request Quest CTA, and recent delivery feedback log. */
  private renderCodexFeedback(
    ctx: CanvasRenderingContext2D,
    nb: NeighborProfile,
    cl: ReturnType<GameCore['getCodexLayout']>
  ): void {
    if (!this.showCodexFeedback) {
      this.codexQuestCtaRect = null;
      return;
    }
    const prefCfg = NEIGHBOR_PREFERENCE_CONFIGS[nb.id];
    if (!prefCfg) return;
    const req = prefCfg.specialRequest;
    const sat = typeof nb.satisfaction === 'number' ? nb.satisfaction : 50;
    const satTier = getSatisfactionTier(sat);
    const streak = nb.prefStreak ?? 0;
    const target = req.streakTarget;
    const questReady = this.isNeighborDailyQuestReady(nb);
    const questDoneToday = !!nb.specialQuestUnlocked && nb.specialQuestDay === todayKey();
    const doneCount = nb.specialQuestDoneCount ?? 0;

    const w = Math.min(cl.stageWidth - cl.s(24), cl.s(318));
    const h = Math.min(cl.safeHeight - cl.s(42), cl.s(446));
    const x = cl.cx - w * 0.5;
    const y = Math.max(cl.topPad + cl.s(16), (cl.h - h) * 0.44);

    ctx.save();
    ctx.fillStyle = 'rgba(20, 12, 6, 0.64)';
    ctx.fillRect(0, 0, cl.w, cl.h);
    ResourceManager.drawCreamPanel(ctx, x, y, w, h, cl.s(16));

    // Header
    ctx.fillStyle = INK;
    ctx.font = `900 ${cl.font(15.5, 12.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, `${nb.name} · 满意度与特需`, x + cl.s(16), y + cl.s(24), w - cl.s(32));

    // Satisfaction meter card
    const mX = x + cl.s(14);
    const mY = y + cl.s(44);
    const mW = w - cl.s(28);
    const mH = cl.s(74);
    ctx.fillStyle = '#FFF7E6';
    ctx.strokeStyle = '#E5CFA8';
    ctx.lineWidth = cl.lw(1.5);
    ctx.beginPath();
    ctx.roundRect(mX, mY, mW, mH, cl.s(10));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = satTier.color;
    ctx.font = `bold ${cl.font(11.5, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, `邻里满意度 ${sat}% · ${satTier.label}`, mX + cl.s(12), mY + cl.s(16), mW * 0.65);
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${cl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(
      ctx,
      satTier.tipBonus > 0 ? `偏好小费 +¥${satTier.tipBonus}` : '偏好送达 +15%',
      mX + mW - cl.s(12),
      mY + cl.s(16)
    );

    // Satisfaction bar
    const sbX = mX + cl.s(12);
    const sbY = mY + cl.s(29);
    const sbW = mW - cl.s(24);
    const sbH = cl.s(9);
    ctx.fillStyle = '#E7D8BF';
    ctx.beginPath();
    ctx.roundRect(sbX, sbY, sbW, sbH, sbH * 0.5);
    ctx.fill();
    ctx.fillStyle = satTier.color;
    ctx.beginPath();
    ctx.roundRect(sbX, sbY, Math.max(sbH, (sbW * Math.max(0, Math.min(100, sat))) / 100), sbH, sbH * 0.5);
    ctx.fill();

    // Preference & 3-pip streak row
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6B4226';
    ctx.font = `bold ${cl.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `路线偏好：${prefCfg.prefLabel}`, sbX, mY + cl.s(54), mW * 0.54);

    const pipR = cl.s(5.5);
    const pipGap = cl.s(15);
    const pipStartX = mX + mW - cl.s(14) - (target - 1) * pipGap;
    const pipY = mY + cl.s(54);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#BE185D';
    ctx.font = `bold ${cl.font(9.5, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `连击 ${Math.min(streak, target)}/${target}`, pipStartX - cl.s(10), pipY);
    for (let i = 0; i < target; i++) {
      const filled = nb.specialQuestUnlocked || i < streak;
      ctx.fillStyle = filled ? '#DB2777' : '#E2D3BA';
      ctx.strokeStyle = filled ? '#9D174D' : '#B59E7A';
      ctx.lineWidth = cl.lw(1.2);
      ctx.beginPath();
      ctx.arc(pipStartX + i * pipGap, pipY, pipR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Special Request Quest Card
    const qY = mY + mH + cl.s(10);
    const qH = questReady ? cl.s(124) : cl.s(98);
    ctx.fillStyle = questReady ? '#F5F3FF' : questDoneToday ? '#ECFDF5' : '#F8FAFC';
    ctx.strokeStyle = questReady ? '#7C3AED' : questDoneToday ? '#16A34A' : '#CBD5E1';
    ctx.lineWidth = cl.lw(1.8);
    ctx.beginPath();
    ctx.roundRect(mX, qY, mW, qH, cl.s(12));
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = questReady ? '#5B21B6' : questDoneToday ? '#166534' : '#475569';
    ctx.font = `900 ${cl.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `★ 特别需求：${req.title}`,
      mX + cl.s(12),
      qY + cl.s(18),
      mW - cl.s(24)
    );
    ctx.fillStyle = '#6B4226';
    ctx.font = `bold ${cl.font(9.8, 8.4)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      `指定货物：${req.parcelName} · 奖励 +${req.rewardCoins}币 + 熟悉度+1`,
      mX + cl.s(12),
      qY + cl.s(38),
      mW - cl.s(24)
    );
    ctx.fillStyle = doneCount > 0 ? '#B45309' : '#64748B';
    ctx.font = `bold ${cl.font(9.5, 8.2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      doneCount > 0
        ? `★ 已收集徽章「${req.badgeTitle}」 · 累计完成 ${doneCount} 次`
        : `首通解锁专属徽章「${req.badgeTitle}」(每日可重复完成)`,
      mX + cl.s(12),
      qY + cl.s(56),
      mW - cl.s(24)
    );

    if (questReady) {
      const ctaW = mW - cl.s(24);
      const ctaH = cl.s(34);
      const ctaX = mX + cl.s(12);
      const ctaY = qY + qH - ctaH - cl.s(10);
      this.codexQuestCtaRect = { x: ctaX, y: ctaY, w: ctaW, h: ctaH };
      ResourceManager.drawCandyButton(
        ctx,
        ctaX,
        ctaY,
        ctaW,
        ctaH,
        '接取今日特需 · 立即发车 →',
        'gold',
        cl.font(12.5, 10),
        false
      );
    } else {
      this.codexQuestCtaRect = null;
      ctx.fillStyle = questDoneToday ? '#15803D' : '#7C2D12';
      ctx.font = `bold ${cl.font(9.8, 8.4)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        questDoneToday
          ? '✓ 今日特需已完成！明天登录刷新可继续收集收益'
          : `🔒 连续完好送达 ${target} 次「${prefCfg.prefLabel}」即可永久解锁`,
        mX + cl.s(12),
        qY + cl.s(78),
        mW - cl.s(24)
      );
    }

    // Recent Delivery Feedback Log
    const logTop = qY + qH + cl.s(12);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7C4A21';
    ctx.font = `900 ${cl.font(11, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '最近收货反馈记录', mX + cl.s(2), logTop);

    const logs = (nb.feedbackLog ?? []).slice(0, 3);
    if (logs.length === 0) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = `${cl.font(9.8, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `暂无反馈记录，给${nb.dest}送达「${prefCfg.prefLabel}」积累好评吧！`,
        mX + cl.s(2),
        logTop + cl.s(26),
        mW - cl.s(4)
      );
    } else {
      const rowH = Math.min(cl.s(36), Math.max(cl.s(26), (y + h - cl.s(26) - (logTop + cl.s(14))) / 3));
      logs.forEach((entry, i) => {
        const ry = logTop + cl.s(14) + i * rowH;
        const moodIcon = entry.mood === 'love' ? '♥' : entry.mood === 'bad' ? '!' : '○';
        const moodColor = entry.mood === 'love' ? '#DB2777' : entry.mood === 'bad' ? '#DC2626' : '#0284C7';
        ctx.fillStyle = moodColor;
        ctx.font = `bold ${cl.font(10, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'left';
        ResourceManager.drawText(ctx, `${moodIcon} ${entry.parcelName}`, mX + cl.s(2), ry + cl.s(7), mW * 0.65);
        ctx.fillStyle = '#94A3B8';
        ctx.font = `${cl.font(8.2, 7.2)}px sans-serif`;
        ctx.textAlign = 'right';
        ResourceManager.drawText(ctx, entry.day, mX + mW - cl.s(2), ry + cl.s(7));
        ctx.fillStyle = '#6B4226';
        ctx.font = `${cl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'left';
        ResourceManager.drawText(ctx, entry.note, mX + cl.s(12), ry + cl.s(21), mW - cl.s(14));
      });
    }

    ctx.fillStyle = '#A8835A';
    ctx.font = `${cl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '点击空白处关闭', cl.cx, y + h - cl.s(10));
    ctx.restore();
  }

  /** Full story reader: shows every chapter already unlocked for this neighbour. */
  private renderCodexStory(
    ctx: CanvasRenderingContext2D,
    nb: NeighborProfile,
    cl: ReturnType<GameCore['getCodexLayout']>
  ): void {
    if (!this.showCodexStory) return;
    const w = Math.min(cl.stageWidth - cl.s(28), cl.s(312));
    const h = Math.min(cl.safeHeight - cl.s(48), cl.s(430));
    const x = cl.cx - w * 0.5;
    const y = Math.max(cl.topPad + cl.s(20), (cl.h - h) * 0.42);

    ctx.save();
    ctx.fillStyle = 'rgba(20, 12, 6, 0.62)';
    ctx.fillRect(0, 0, cl.w, cl.h);
    ResourceManager.drawCreamPanel(ctx, x, y, w, h, cl.s(16));

    ctx.fillStyle = INK;
    ctx.font = `900 ${cl.font(16, 13)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, `${nb.name} · 街坊故事`, x + cl.s(18), y + cl.s(24), w - cl.s(36));

    const chapters = nb.storyChapters ?? [];
    const chapterStride = Math.min(
      cl.s(88),
      (h - cl.s(74)) / Math.max(1, chapters.length)
    );
    chapters.forEach((ch, i) => {
      const cy = y + cl.s(52) + i * chapterStride;
      const unlocked = this.isChapterUnlocked(nb, ch);
      ctx.fillStyle = unlocked ? '#7C4A21' : '#94A3B8';
      ctx.font = `900 ${cl.font(11, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, unlocked ? ch.title : `第 ${i + 1} 幕 · 未解锁`, x + cl.s(18), cy, w - cl.s(36));
      if (!unlocked) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = `${cl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ResourceManager.drawText(
          ctx,
          ch.minFamiliarity
            ? `熟悉度达到 ${ch.minFamiliarity} 解锁`
            : `再送 ${Math.max(1, ch.minDeliveries - nb.deliveries)} 单解锁`,
          x + cl.s(18),
          cy + cl.s(18),
          w - cl.s(36)
        );
        return;
      }
      ctx.fillStyle = '#6B4226';
      ctx.font = `${cl.font(9.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, ch.line, x + cl.s(18), cy + cl.s(17), w - cl.s(36));
      ctx.fillStyle = '#15803D';
      ctx.font = `${cl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, ch.unboxLine, x + cl.s(18), cy + cl.s(33), w - cl.s(36));
      ctx.strokeStyle = 'rgba(146, 64, 14, 0.18)';
      ctx.lineWidth = cl.lw(1);
      ctx.beginPath();
      ctx.moveTo(x + cl.s(18), cy + cl.s(48));
      ctx.lineTo(x + w - cl.s(18), cy + cl.s(48));
      ctx.stroke();
    });

    ctx.fillStyle = '#A8835A';
    ctx.font = `${cl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '点击任意处关闭', cl.cx, y + h - cl.s(10));
    ctx.restore();
  }

  private renderLeaderboard(ctx: CanvasRenderingContext2D): void {
    this.rolloverTodayStats();
    const lb = this.getLeaderboardLayout();
    const bg = ResourceManager.getStreetBackdrop(this.phase);
    if (bg) this.drawFullBleedBackdrop(ctx, bg);
    ctx.fillStyle = 'rgba(35, 22, 14, 0.65)';
    ctx.fillRect(0, 0, lb.w, lb.h);

    ResourceManager.drawBackButton(ctx, lb.backRect.x, lb.backRect.y, lb.backRect.w);

    const lbStatus = leaderboard.status;
    const lbEntries = leaderboard.entries;
    const remoteLive = lbStatus === 'online';
    const remoteCache = lbStatus === 'offline' && lbEntries.length > 0;
    const showRemote = remoteLive || remoteCache;
    const boardTitle = '🏆 今日单王';

    ctx.save();
    ctx.font = `bold ${lb.font(19, 14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = lb.lw(4);
    ctx.strokeStyle = INK;
    ResourceManager.drawStrokeText(ctx, boardTitle, lb.cx, lb.titleY);
    ctx.fillStyle = '#FFFDF5';
    ResourceManager.drawText(ctx, boardTitle, lb.cx, lb.titleY);
    ctx.restore();

    const tabs: { key: 'earnings' | 'tower'; label: string }[] = [
      { key: 'earnings', label: '今日营收' },
      { key: 'tower', label: '极限货塔' },
    ];
    tabs.forEach((t, i) => {
      const tx = lb.tabStartX + i * (lb.tabW + lb.tabGap);
      const ty = lb.tabY;
      const tw = lb.tabW;
      const th = lb.tabH;
      const active = this.leaderboardTab === t.key;

      ctx.fillStyle = active ? '#FACC15' : '#FFFDF5';
      ctx.strokeStyle = active ? '#B45309' : INK;
      ctx.lineWidth = lb.lw(active ? 2.2 : 1.5);
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, lb.s(8));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = active ? INK : '#78553A';
      ctx.font = active ? `bold ${lb.font(10.5, 9)}px sans-serif` : `${lb.font(10, 8.5)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, t.label, tx + tw * 0.5, ty + th * 0.5);
    });

    // Global percentile: cheap aggregate, no friend graph needed.
    const pctRect = lb.percentileRect;
    const pctTab = this.leaderboardTab;
    const pct = leaderboard.percentile[pctTab];
    const pctScore = this.getLeaderboardTabScore(pctTab);
    const pctLabels: Record<LeaderboardTab, string> = {
      earnings: '今日营收',
      tower: '极限货塔',
      single: '单局峰值',
      clean: '零碰撞',
      intact: '完整送达',
    };
    const pctScoreText =
      pctTab === 'earnings' || pctTab === 'single'
        ? `¥${pctScore}`
        : pctTab === 'tower'
          ? `${pctScore} 格`
          : `${pctScore} 局`;

    ResourceManager.drawCreamPanel(ctx, pctRect.x, pctRect.y, pctRect.w, pctRect.h, lb.s(12));
    const lbTier = this.getFiveHeartTier();
    if (lbTier > 0) {
      const tierNames = ['', '铜', '银', '金'];
      const bx = pctRect.x + pctRect.w - lb.s(66);
      ctx.fillStyle = lbTier === 3 ? '#FACC15' : lbTier === 2 ? '#E2E8F0' : '#FDE68A';
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = lb.lw(1.4);
      ctx.beginPath();
      ctx.roundRect(bx, pctRect.y + lb.s(7), lb.s(58), lb.s(18), lb.s(9));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#7C2D12';
      ctx.font = `bold ${lb.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, `勋章·${tierNames[lbTier]}`, bx + lb.s(29), pctRect.y + lb.s(16));
    }
    if (pct && pct.percentile !== null && pct.total >= 20) {
      const strong = pct.percentile >= 80;
      const mid = pct.percentile >= 50;
      const accent = strong ? '#B45309' : mid ? '#C2410C' : '#64748B';
      const barColor = strong ? '#F59E0B' : mid ? '#FB923C' : '#94A3B8';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = accent;
      ctx.font = `900 ${lb.font(13, 10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `你超过了全服 ${pct.percentile}% 的玩家`,
        pctRect.x + lb.s(12),
        pctRect.y + lb.s(14),
        pctRect.w - lb.s(24)
      );
      ctx.fillStyle = '#78553A';
      ctx.font = `bold ${lb.font(9.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `${pctLabels[pctTab]} ${pctScoreText} · 第 ${pct.rank} / ${pct.total} 名`,
        pctRect.x + lb.s(12),
        pctRect.y + lb.s(30),
        pctRect.w - lb.s(24)
      );
      const barX = pctRect.x + lb.s(12);
      const barY = pctRect.y + pctRect.h - lb.s(12);
      const barW = pctRect.w - lb.s(24);
      ctx.fillStyle = 'rgba(74, 44, 24, 0.12)';
      ctx.beginPath();
      ctx.roundRect(barX, barY, barW, lb.s(6), lb.s(3));
      ctx.fill();
      ctx.fillStyle = barColor;
      ctx.beginPath();
      ctx.roundRect(barX, barY, Math.max(lb.s(4), (barW * pct.percentile) / 100), lb.s(6), lb.s(3));
      ctx.fill();
    } else if (pct && pct.total > 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#B45309';
      ctx.font = `bold ${lb.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '新榜期 · 名次正在积累', pctRect.x + lb.s(12), pctRect.y + lb.s(22), pctRect.w - lb.s(24));
      ctx.fillStyle = '#8C6239';
      ctx.font = `bold ${lb.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        `${pctLabels[pctTab]} ${pctScoreText} · 第 ${pct.rank} / ${pct.total} 名`,
        pctRect.x + lb.s(12),
        pctRect.y + lb.s(38),
        pctRect.w - lb.s(24)
      );
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8C6239';
      ctx.font = `bold ${lb.font(11, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(
        ctx,
        leaderboard.percentileStatus === 'loading'
          ? '正在获取全服排名…'
          : '全服榜未连接 · 当前为本地数据',
        pctRect.x + pctRect.w * 0.5,
        pctRect.y + pctRect.h * 0.5,
        pctRect.w - lb.s(24)
      );
    }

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
      badge?: number;
      isPlayer?: boolean;
    }

    const practiceCompetitors: Competitor[] = [
      { id: 'afei', name: '闪电阿飞', title: 'Lv.8 秋名山电驴神', avatarColor: '#EF4444', earnings: 2380, tower: 12, single: 860, clean: 8, intact: 9, badge: 3 },
      { id: 'baishitong', name: '老街百事通', title: 'Lv.7 熟客巷子王', avatarColor: '#3B82F6', earnings: 1850, tower: 10, single: 680, clean: 6, intact: 8, badge: 2 },
      { id: 'xiaomei', name: '甜心小美', title: 'Lv.6 蛋糕保鲜仙子', avatarColor: '#EC4899', earnings: 1480, tower: 8, single: 560, clean: 5, intact: 7, badge: 2 },
      { id: 'laozhou', name: '旋风老周', title: 'Lv.5 顺路打包圣手', avatarColor: '#F59E0B', earnings: 1180, tower: 9, single: 490, clean: 7, intact: 6, badge: 1 },
      { id: 'cainiao', name: '实习菜鸟', title: 'Lv.2 新手实习小哥', avatarColor: '#8B5CF6', earnings: 420, tower: 5, single: 240, clean: 2, intact: 2, badge: 0 },
    ];

    const remoteCompetitors: Competitor[] = lbEntries.filter((entry) => !entry.isPlayer).map((entry) => ({
      id: entry.playerId,
      name: entry.name,
      title: `Lv.${entry.level} ${entry.title}`,
      avatarColor: entry.isPlayer
        ? '#FACC15'
        : ['#EF4444', '#3B82F6', '#EC4899', '#F59E0B', '#8B5CF6'][Math.abs(entry.playerId.charCodeAt(0) || 0) % 5],
      earnings: entry.earnings,
      tower: entry.tower,
      single: entry.single,
      clean: entry.clean,
      intact: entry.intact,
      badge: entry.badge ?? 0,
      isPlayer: entry.isPlayer,
    }));
    const competitors = showRemote ? remoteCompetitors : practiceCompetitors;

    const sorted = [...competitors].sort((a, b) => {
      if (this.leaderboardTab === 'earnings') return b.earnings - a.earnings;
      if (this.leaderboardTab === 'tower') return b.tower - a.tower;
      if (this.leaderboardTab === 'clean') return b.clean - a.clean;
      if (this.leaderboardTab === 'intact') return b.intact - a.intact;
      return b.single - a.single;
    });

    sorted.slice(0, 6).forEach((entry, idx) => {
      const ey = lb.listTop + idx * lb.rowStride;
      const eh = lb.rowH;
      const rowX = lb.rowX;
      const rowW = lb.rowW;
      const isMe = entry.isPlayer;

      ResourceManager.drawCreamPanel(ctx, rowX, ey, rowW, eh, lb.s(12));

      if (isMe) {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.35)';
        ctx.beginPath();
        ctx.roundRect(rowX, ey, rowW, eh, lb.s(12));
        ctx.fill();
        ctx.strokeStyle = '#EA580C';
        ctx.lineWidth = lb.lw(2);
        ctx.stroke();
      }

      const rankNum = idx + 1;
      const midY = ey + eh * 0.5;
      const iconX = rowX + lb.s(26);
      if (rankNum === 1) {
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(iconX, midY, lb.s(14), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = lb.lw(1.5);
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = `bold ${lb.font(12, 10)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '🥇', iconX, midY);
      } else if (rankNum === 2) {
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.arc(iconX, midY, lb.s(14), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = lb.lw(1.5);
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = `bold ${lb.font(12, 10)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '🥈', iconX, midY);
      } else if (rankNum === 3) {
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.arc(iconX, midY, lb.s(14), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = lb.lw(1.5);
        ctx.stroke();
        ctx.fillStyle = '#FFFDF5';
        ctx.font = `bold ${lb.font(12, 10)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '🥉', iconX, midY);
      } else {
        ctx.fillStyle = '#78553A';
        ctx.font = `900 ${lb.font(15, 12)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, `#${rankNum}`, iconX, midY);
      }

      const avatarX = rowX + lb.s(60);
      ctx.fillStyle = entry.avatarColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lb.lw(1.5);
      ctx.beginPath();
      ctx.arc(avatarX, midY, lb.s(15), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFDF5';
      ctx.font = `bold ${lb.font(11, 9)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, entry.name.slice(0, 1), avatarX, midY);

      const textX = rowX + lb.s(86);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const rowBadge = entry.badge ?? 0;
      let rowNameX = textX;
      if (rowBadge > 0) {
        const medalFill = rowBadge === 3 ? '#FACC15' : rowBadge === 2 ? '#E2E8F0' : '#FDE68A';
        ctx.fillStyle = medalFill;
        ctx.strokeStyle = '#B45309';
        ctx.lineWidth = lb.lw(1.2);
        ctx.beginPath();
        ctx.arc(textX + lb.s(7), ey + Math.round(eh * 0.42) - lb.s(4), lb.s(6.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#7C2D12';
        ctx.font = `bold ${lb.font(7.5, 6.5)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ResourceManager.drawText(ctx, '♥', textX + lb.s(7), ey + Math.round(eh * 0.42) - lb.s(4));
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        rowNameX = textX + lb.s(18);
      }
      ctx.fillStyle = INK;
      ctx.font = isMe ? `900 ${lb.font(14, 11)}px "PingFang SC", "Microsoft YaHei", sans-serif` : `bold ${lb.font(13.5, 10.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, entry.name, rowNameX, ey + Math.round(eh * 0.42), rowW - lb.s(180) - (rowNameX - textX));

      ctx.fillStyle = '#78553A';
      ctx.font = `${lb.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, entry.title, textX, ey + Math.round(eh * 0.75), rowW - lb.s(180));

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const scoreVal =
        this.leaderboardTab === 'earnings'
          ? `¥${entry.earnings}`
          : this.leaderboardTab === 'tower'
            ? `${entry.tower} 格`
            : this.leaderboardTab === 'clean'
              ? `${entry.clean} 局`
              : this.leaderboardTab === 'intact'
                ? `${entry.intact} 局`
                : `¥${entry.single}`;

      ctx.fillStyle = isMe ? '#D97706' : rankNum <= 3 ? '#15803D' : '#374151';
      ctx.font = `900 ${lb.font(16, 12)}px sans-serif`;
      ResourceManager.drawText(ctx, scoreVal, rowX + rowW - lb.s(16), midY);
    });

    if (sorted.length === 0) {
      ResourceManager.drawCreamPanel(ctx, lb.rowX, lb.listTop, lb.rowW, lb.s(86), lb.s(12));
      ctx.fillStyle = INK;
      ctx.font = `bold ${lb.font(14, 11)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ResourceManager.drawText(ctx, '今日还没有真实记录', lb.cx, lb.listTop + lb.s(36));
      ctx.fillStyle = '#78553A';
      ctx.font = `${lb.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ResourceManager.drawText(ctx, '跑完一单后会自动同步到排行榜', lb.cx, lb.listTop + lb.s(58));
    }

    ResourceManager.drawCandyButton(ctx, lb.ctaRect.x, lb.ctaRect.y, lb.ctaRect.w, lb.ctaRect.h, '🛵 立即出车 · 刷新今日榜', 'gold', lb.font(15, 12), false);
  }
  private renderLevelMap(ctx: CanvasRenderingContext2D): void {
    const ml = this.getLevelMapLayout();
    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, ml.w, ml.h);

    ResourceManager.drawBackButton(ctx, ml.backRect.x, ml.backRect.y, ml.backRect.w);

    ctx.fillStyle = INK;
    ctx.font = `bold ${ml.font(18, 14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '🗺 街区关卡地图 (共54关)', ml.cx, ml.titleY);

    const districts = [
      { id: 'starter_zone', name: '示范', range: [1, 9], badge: '宽敞友好' },
      { id: 'old_street', name: '老街', range: [10, 18], badge: '窄道行人多' },
      { id: 'cbd_night', name: 'CBD', range: [19, 27], badge: '节奏快·订单杂' },
      { id: 'cyber_city', name: '赛博', range: [28, 36], badge: '极速高压' },
      { id: 'river_dock', name: '码头', range: [37, 45], badge: '横风·湿滑' },
      { id: 'mountain_station', name: '山城', range: [46, 54], badge: '坡道·站台' },
    ];

    const tabW = ml.tabW;
    const tabH = ml.tabH;
    const tabGap = ml.tabGap;
    const tabStartX = ml.tabStartX;
    districts.forEach((d, idx) => {
      const tx = tabStartX + idx * (tabW + tabGap);
      const ty = ml.tabY;
      const isActive = idx === this.mapActiveDistrictIdx;

      ctx.fillStyle = isActive ? '#FEF08A' : '#FFFDF5';
      ctx.strokeStyle = isActive ? '#D97706' : INK;
      ctx.lineWidth = isActive ? ml.lw(2.2) : ml.lw(1.4);
      ctx.beginPath();
      ctx.roundRect(tx, ty, tabW, tabH, ml.s(8));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isActive ? '#92400E' : INK;
      ctx.font = `bold ${ml.font(9.5, 8)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, d.name, tx + tabW * 0.5, ty + tabH * 0.5);
    });

    const activeDist = districts[this.mapActiveDistrictIdx];
    ctx.fillStyle = INK;
    ctx.font = `bold ${ml.font(13, 11)}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, `📍 关卡 ${activeDist.range[0]}-${activeDist.range[1]} · ${activeDist.badge}`, ml.gridLeft, ml.subTitleY);

    const startLv = activeDist.range[0];
    const cellW = ml.cellW;
    const cellH = ml.cellH;
    const cellGap = ml.cellGap;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const idx = r * 3 + c;
        const lvlNum = startLv + idx;
        const lx = ml.gridLeft + c * (cellW + cellGap);
        const ly = ml.gridTop + r * ml.rowStride;
        const unlocked = lvlNum <= this.maxUnlockedLevel;
        const isCurrent = lvlNum === this.currentLevel;

        ResourceManager.drawCreamPanel(ctx, lx, ly, cellW, cellH, ml.s(12));

        if (isCurrent) {
          ctx.fillStyle = 'rgba(250, 204, 21, 0.35)';
          ctx.beginPath();
          ctx.roundRect(lx, ly, cellW, cellH, ml.s(12));
          ctx.fill();
        }

        ctx.fillStyle = unlocked ? INK : '#64748B';
        ctx.font = `bold ${ml.font(13.5, 11)}px sans-serif`;
        ctx.textAlign = 'center';
        ResourceManager.drawText(ctx, `第 ${lvlNum} 关`, lx + cellW * 0.5, ly + ml.s(22));

        const lvlCfg = getLevelConfig(lvlNum);
        ctx.fillStyle = '#8C6239';
        ctx.font = `${ml.font(10, 8.5)}px sans-serif`;
        ResourceManager.drawText(ctx, `目标: ${lvlCfg.goalDeliveries} 单`, lx + cellW * 0.5, ly + ml.s(40));
        ResourceManager.drawText(ctx, 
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
          lx + cellW * 0.5,
          ly + ml.s(56)
        );
        ResourceManager.drawText(ctx, `箱体加固: ${lvlCfg.blockedCellCount}格`, lx + cellW * 0.5, ly + ml.s(72));

        if (unlocked) {
          ctx.fillStyle = '#15803D';
          ctx.font = `bold ${ml.font(10.5, 9)}px sans-serif`;
          ResourceManager.drawText(ctx, '✓ 已解锁', lx + cellW * 0.5, ly + cellH - ml.s(32));
          ctx.fillStyle = '#B45309';
          ctx.font = `bold ${ml.font(9.5, 8)}px sans-serif`;
          ResourceManager.drawText(ctx, isCurrent ? '▶ 当前出战' : '点击出战', lx + cellW * 0.5, ly + cellH - ml.s(14));
        } else {
          ctx.fillStyle = '#DC2626';
          ctx.font = `bold ${ml.font(10.5, 9)}px sans-serif`;
          ResourceManager.drawText(ctx, '🔒 未解锁', lx + cellW * 0.5, ly + cellH - ml.s(32));
          ctx.fillStyle = '#78716C';
          ctx.font = `${ml.font(9, 8)}px sans-serif`;
          ResourceManager.drawText(ctx, '请先通关前置', lx + cellW * 0.5, ly + cellH - ml.s(14));
        }
      }
    }
  }

  private handleLevelMapTap(x: number, y: number): void {
    const ml = this.getLevelMapLayout();
    if (x >= ml.backRect.x && x <= ml.backRect.x + ml.backRect.w && y >= ml.backRect.y && y <= ml.backRect.y + ml.backRect.h) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    // District tabs
    if (y >= ml.tabY && y <= ml.tabY + ml.tabH) {
      for (let i = 0; i < 6; i++) {
        const tx = ml.tabStartX + i * (ml.tabW + ml.tabGap);
        if (x >= tx && x <= tx + ml.tabW) {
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
        const lx = ml.gridLeft + c * (ml.cellW + ml.cellGap);
        const ly = ml.gridTop + r * ml.rowStride;
        if (x >= lx && x <= lx + ml.cellW && y >= ly && y <= ly + ml.cellH) {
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
    const ch = this.getChallengeHubLayout();
    const ds = dailySystem.snapshot;
    const nextDay = dailySystem.nextSignInDay();
    const rewards = dailySystem.signInRewards;

    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, ch.w, ch.h);
    ResourceManager.drawBackButton(ctx, ch.backRect.x, ch.backRect.y, ch.backRect.w);

    ctx.fillStyle = INK;
    ctx.font = `bold ${ch.font(19, 15)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '每日挑战', ch.cx, ch.titleY);
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${ch.font(10, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '每天一次 · 完成即得 120 金币', ch.cx, ch.subY);

    // 7-day sign-in card
    const sr = ch.signInRect;
    ResourceManager.drawCreamPanel(ctx, sr.x, sr.y, sr.w, sr.h, ch.s(12));
    ctx.fillStyle = '#7C4A21';
    ctx.font = `900 ${ch.font(12, 10)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '7 天签到', sr.x + ch.s(12), sr.y + ch.s(16));
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${ch.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'right';
    ResourceManager.drawText(ctx, `已签 ${ds.claimedDays.length}/7 天`, sr.x + sr.w - ch.s(12), sr.y + ch.s(16));
    ctx.textAlign = 'left';

    const step = (sr.w - ch.s(32)) / 7;
    for (let i = 0; i < 7; i++) {
      const cx = sr.x + ch.s(16) + step * (i + 0.5);
      const cy = sr.y + ch.s(40);
      const claimed = ds.claimedDays.includes(i + 1);
      const isNext = dailySystem.needsSignIn() && nextDay === i + 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ch.s(8), 0, Math.PI * 2);
      ctx.fillStyle = claimed ? '#F59E0B' : isNext ? '#FEF3C7' : '#F1E7D6';
      ctx.fill();
      ctx.strokeStyle = isNext ? '#D97706' : '#D6C2A3';
      ctx.lineWidth = ch.lw(isNext ? 2 : 1.2);
      ctx.stroke();
      ctx.fillStyle = claimed ? '#FFFDF5' : '#8C6239';
      ctx.font = `900 ${ch.font(8, 7)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, String(i + 1), cx, cy + 0.5);
    }
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${ch.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(
      ctx,
      nextDay === 7 ? '第 7 天：+200 金币' : `第 ${nextDay} 天：+${rewards[nextDay - 1]} 金币`,
      sr.x + ch.s(12),
      sr.y + ch.s(66),
      sr.w - ch.s(112)
    );
    ctx.fillStyle = '#A8835A';
    ctx.font = `${ch.font(8, 7)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '第 7 天限定涂装「七日同行」', sr.x + ch.s(12), sr.y + ch.s(88), sr.w - ch.s(112));

    const doubleReady =
      REWARDED_AD_UNIT_ID.length > 0 && !ds.signInDoubled && ds.lastSignInReward > 0;
    const sb = ch.signBtnRect;
    ResourceManager.drawCandyButton(
      ctx,
      sb.x,
      sb.y,
      sb.w,
      sb.h,
      dailySystem.needsSignIn() ? '签到' : doubleReady ? '看广告 ×2' : '已签到',
      dailySystem.needsSignIn() ? 'green' : doubleReady ? 'gold' : 'cream',
      ch.font(10, 8.5),
      false
    );

    // Daily challenge card (one-off)
    const cr = ch.cardRect;
    ResourceManager.drawCreamPanel(ctx, cr.x, cr.y, cr.w, cr.h, ch.s(14));
    ctx.fillStyle = '#FEF08A';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = ch.lw(1.4);
    ctx.beginPath();
    ctx.roundRect(cr.x + ch.s(12), cr.y + ch.s(12), ch.s(70), ch.s(20), ch.s(10));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#92400E';
    ctx.font = `900 ${ch.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, '每日挑战', cr.x + ch.s(47), cr.y + ch.s(22));

    ctx.fillStyle = INK;
    ctx.font = `900 ${ch.font(20, 15)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, '老街限时 5 单', cr.x + ch.s(14), cr.y + ch.s(54), cr.w - ch.s(28));
    ctx.fillStyle = '#6B4226';
    ctx.font = `bold ${ch.font(11, 9.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '120 秒 · 目标 5 单 · 固定机制', cr.x + ch.s(14), cr.y + ch.s(76), cr.w - ch.s(28));
    ctx.fillStyle = ds.challengeDone ? '#15803D' : '#8C6239';
    ctx.font = `bold ${ch.font(10, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      ds.challengeDone ? '今日已完成 · 明天再来' : '完成后自动结算 +120 金币',
      cr.x + ch.s(14),
      cr.y + ch.s(98),
      cr.w - ch.s(28)
    );

    const cta = ch.ctaRect;
    const modesUnlocked = this.maxUnlockedLevel >= 4;
    ResourceManager.drawCandyButton(
      ctx,
      cta.x,
      cta.y,
      cta.w,
      cta.h,
      !modesUnlocked ? '通过第 4 关解锁' : ds.challengeDone ? '今日已完成' : '开始每日挑战 · 120秒',
      !modesUnlocked || ds.challengeDone ? 'cream' : 'gold',
      ch.font(13, 11),
      false
    );

    ctx.fillStyle = '#A8835A';
    ctx.font = `${ch.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '每天 00:00 重置 · 完成一次即可', ch.cx, ch.noteY, ch.stageWidth - ch.s(36));
  }

  private handleChallengeHubTap(x: number, y: number): void {
    const ch = this.getChallengeHubLayout();
    if (x >= ch.backRect.x && x <= ch.backRect.x + ch.backRect.w && y >= ch.backRect.y && y <= ch.backRect.y + ch.backRect.h) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    if (
      x >= ch.signBtnRect.x &&
      x <= ch.signBtnRect.x + ch.signBtnRect.w &&
      y >= ch.signBtnRect.y &&
      y <= ch.signBtnRect.y + ch.signBtnRect.h
    ) {
      if (dailySystem.needsSignIn()) {
        const r = dailySystem.signIn();
        if (!r.ok) return;
        this.addEarnedCoins(r.reward);
        if (r.skin) {
          this.unlockStreakSkin();
          this.showNotice(`累计签到 7 天！解锁限定涂装「七日同行」+${r.reward} 金币`);
        } else {
          this.showNotice(`第 ${r.day} 天签到 +${r.reward} 金币`);
        }
        track('signin', { day: r.day, reward: r.reward, skin: r.skin });
        this.saveProgress();
        platform.playSound('upgrade');
      } else if (
        REWARDED_AD_UNIT_ID.length > 0 &&
        !dailySystem.snapshot.signInDoubled &&
        dailySystem.snapshot.lastSignInReward > 0
      ) {
        this.showSignInDoubleAd();
      } else {
        this.showNotice('今日已签到');
      }
      return;
    }
    if (
      x >= ch.ctaRect.x &&
      x <= ch.ctaRect.x + ch.ctaRect.w &&
      y >= ch.ctaRect.y &&
      y <= ch.ctaRect.y + ch.ctaRect.h
    ) {
      if (this.maxUnlockedLevel < 4) {
        this.showNotice('通过第 4 关解锁每日挑战');
        return;
      }
      if (dailySystem.snapshot.challengeDone) {
        this.showNotice('今日挑战已完成，明天再来');
        return;
      }
      platform.playSound('upgrade');
      this.startPicking(undefined, 'daily');
    }
  }

  private renderFestivalSelect(ctx: CanvasRenderingContext2D): void {
    const fl = this.getFestivalLayout();
    const now = new Date();
    const override = platform.loadData<string>('festivalOverride', '');
    const active = getActiveFestival(now, override);
    const status = getFestivalStatuses(now, override)[0];

    ctx.fillStyle = '#F7F1E3';
    ctx.fillRect(0, 0, fl.w, fl.h);
    ResourceManager.drawBackButton(ctx, fl.backRect.x, fl.backRect.y, fl.backRect.w);

    ctx.fillStyle = INK;
    ctx.font = `bold ${fl.font(19, 15)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '玩法', fl.cx, fl.titleY);
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${fl.font(10, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '本期活动 + 无尽冲分', fl.cx, fl.subY);

    const drawChip = (x: number, y: number, label: string, tint: string, ink: string) => {
      ctx.fillStyle = tint;
      ctx.strokeStyle = ink;
      ctx.lineWidth = fl.lw(1.4);
      ctx.beginPath();
      ctx.roundRect(x, y, fl.s(68), fl.s(20), fl.s(10));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.font = `900 ${fl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ResourceManager.drawText(ctx, label, x + fl.s(34), y + fl.s(10));
    };

    const er = fl.eventRect;
    ResourceManager.drawCreamPanel(ctx, er.x, er.y, er.w, er.h, fl.s(14));
    drawChip(er.x + fl.s(12), er.y + fl.s(12), '本期活动', '#FEF08A', '#B45309');
    ctx.fillStyle = INK;
    ctx.font = `900 ${fl.font(19, 14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ResourceManager.drawText(ctx, active?.name ?? '老街节日', er.x + fl.s(14), er.y + fl.s(54), er.w - fl.s(28));
    ctx.fillStyle = '#6B4226';
    ctx.font = `${fl.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, active?.desc ?? '', er.x + fl.s(14), er.y + fl.s(74), er.w - fl.s(28));
    ctx.fillStyle = '#8C6239';
    ctx.font = `bold ${fl.font(9.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(
      ctx,
      status ? `剩 ${status.daysRemaining} 天 · 3 天轮换` : '3 天轮换',
      er.x + fl.s(14),
      er.y + fl.s(94),
      er.w - fl.s(28)
    );
    ResourceManager.drawCandyButton(
      ctx,
      fl.eventCta.x,
      fl.eventCta.y,
      fl.eventCta.w,
      fl.eventCta.h,
      active ? '开始本期活动 · 120秒' : '暂无活动',
      active ? 'gold' : 'cream',
      fl.font(13, 11),
      false
    );

    const xr = fl.endlessRect;
    ResourceManager.drawCreamPanel(ctx, xr.x, xr.y, xr.w, xr.h, fl.s(14));
    drawChip(xr.x + fl.s(12), xr.y + fl.s(12), '无尽冲分', '#EDE9FE', '#6D28D9');
    ctx.fillStyle = INK;
    ctx.font = `900 ${fl.font(19, 14)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ResourceManager.drawText(ctx, '老街连送冲分', xr.x + fl.s(14), xr.y + fl.s(54), xr.w - fl.s(28));
    ctx.fillStyle = '#6B4226';
    ctx.font = `${fl.font(10.5, 9)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, '180 秒 · 不限单量 · 时间随送达增加', xr.x + fl.s(14), xr.y + fl.s(74), xr.w - fl.s(28));
    const best = platform.loadData<number>('endlessBest', 0);
    ctx.fillStyle = '#15803D';
    ctx.font = `bold ${fl.font(9.5, 8.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, `个人最佳 ¥${best}`, xr.x + fl.s(14), xr.y + fl.s(94), xr.w - fl.s(28));
    const endlessPct = leaderboard.challengePercentiles.endless;
    const endlessPctLine = endlessPct
      ? endlessPct.total >= 20 && endlessPct.percentile !== null
        ? `全服超过 ${endlessPct.percentile}% 的骑手`
        : '新榜期 · 跑一局就能留下名字'
      : '全服榜未连接';
    ctx.fillStyle = '#B45309';
    ctx.font = `bold ${fl.font(9, 8)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ResourceManager.drawText(ctx, endlessPctLine, xr.x + fl.s(14), xr.y + fl.s(112), xr.w - fl.s(28));
    ResourceManager.drawCandyButton(
      ctx,
      fl.endlessCta.x,
      fl.endlessCta.y,
      fl.endlessCta.w,
      fl.endlessCta.h,
      '开始无尽冲分 · 180秒',
      'green',
      fl.font(13, 11),
      false
    );

    ctx.fillStyle = '#A8835A';
    ctx.font = `${fl.font(8.5, 7.5)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ResourceManager.drawText(ctx, '活动每 3 天轮换 · 无尽累计最高分', fl.cx, fl.noteY, fl.stageWidth - fl.s(36));
  }

  private handleFestivalSelectTap(x: number, y: number): void {
    const fl = this.getFestivalLayout();
    if (
      x >= fl.backRect.x &&
      x <= fl.backRect.x + fl.backRect.w &&
      y >= fl.backRect.y &&
      y <= fl.backRect.y + fl.backRect.h
    ) {
      this.state = 'LOBBY';
      platform.playSound('tap');
      return;
    }
    if (
      x >= fl.eventCta.x &&
      x <= fl.eventCta.x + fl.eventCta.w &&
      y >= fl.eventCta.y &&
      y <= fl.eventCta.y + fl.eventCta.h
    ) {
      const now = new Date();
      const override = platform.loadData<string>('festivalOverride', '');
      const active = getActiveFestival(now, override);
      if (!active) return;
      platform.playSound('upgrade');
      this.startPicking(active.id);
      return;
    }
    if (
      x >= fl.endlessCta.x &&
      x <= fl.endlessCta.x + fl.endlessCta.w &&
      y >= fl.endlessCta.y &&
      y <= fl.endlessCta.y + fl.endlessCta.h
    ) {
      platform.playSound('upgrade');
      this.startPicking(undefined, 'endless');
    }
  }

}

export const gameCore = new GameCore();
