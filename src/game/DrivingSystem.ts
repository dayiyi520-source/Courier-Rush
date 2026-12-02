/**
 * 2.5D Chinese Bazaar Driving & Delivery Runner Engine.
 * Features Object Pooling, spring-inertia cargo sway, near-miss combo detection,
 * horn soundwaves, speed-bump braking physics, and scrolling perspective street art.
 */

import { ResourceManager } from './ResourceManager';
import { spriteManager } from './SpriteManager';
import {
  DistrictPhase,
  NeighborProfile,
  ParcelType,
  PHASE_CONFIGS,
  RouteColor,
  WEATHER_MODIFIERS,
  WeatherType,
} from './GameConfig';
import { ParcelInstance } from './PackingSystem';

export type HazardType = 'slow_cart' | 'pedestrian' | 'dog' | 'cone' | 'speed_bump' | 'puddle';
export type ZoneType = 'delivery_zone' | 'pickup_point';

export interface RoadEntity {
  active: boolean;
  lane: number; // 0, 1, 2
  y: number; // 130 (horizon) -> 720 (past bottom)
  kind: 'hazard' | 'zone';
  hazardType?: HazardType;
  zoneType?: ZoneType;
  customerId?: NeighborProfile['id'];
  customerName?: string;
  targetOrderId?: string;
  targetParcelName?: string;
  targetParcelType?: ParcelType;
  targetRouteColor?: RouteColor;
  /** Delivery gate data: explicit destination + reward shown on the sign. */
  gate?: boolean;
  destLabel?: string;
  door?: string;
  reward?: number;
  /** Live seconds of customer patience (updated by GameCore). */
  patienceSec?: number;
  cleared: boolean;
  grazed: boolean;
  scaredOffset: number; // for pedestrians scattered by horn
}

/** One undelivered order offered at a gate. */
export interface GateOrderInfo {
  orderId: string;
  parcelName: string;
  parcelType: ParcelType;
  routeColor: RouteColor;
  customerId: NeighborProfile['id'];
  customerName: string;
  destLabel: string;
  door: string;
  reward: number;
  patience: number;
}

/** Screen-space route-choice banner content (left / right gate). */
export interface GateBannerSide {
  lane: number;
  orderId: string;
  label: string;
  customerName: string;
  door: string;
  parcelName: string;
  reward: number;
}

export interface GateBanner {
  left: GateBannerSide | null;
  right: GateBannerSide | null;
  timer: number;
}

export interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface PooledFloatingText {
  active: boolean;
  text: string;
  x: number;
  y: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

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

  public resetAll(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }
  }
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrivingStepEvents {
  hitHazard?: HazardType;
  deliveredZone?: { customerId: NeighborProfile['id']; wasAccelerating: boolean };
  pickupTriggered?: boolean;
  nearMiss?: boolean;
}

const INK = '#4A2C18';
const HORIZON_Y = 132;
const PLAYER_Y = 482;

export class DrivingSystem {
  public targetLane: number = 1;
  public renderLaneX: number = 187.5;
  /** Route-choice banner data, rendered by GameCore while a gate pair approaches. */
  public gateBanner: GateBanner | null = null;
  /** GameCore supplies the next undelivered orders (0..2) for the gate pair. */
  public getGateOrders: (() => GateOrderInfo[]) | null = null;
  public leanAngle: number = 0;
  public swayOffset: number = 0;
  private swayVel: number = 0;

  public speed: number = 175;
  public trackScrollY: number = 0;
  public isAccelerating: boolean = false;
  public isBraking: boolean = false;

  public hornWaveProgress: number = 0; // 0 = idle, 0..1 = active wave
  public shakeMag: number = 0;
  public hitstopTimer: number = 0;
  public hitFlashTimer: number = 0;

  public entityPool: ObjectPool<RoadEntity>;
  public particlePool: ObjectPool<PooledParticle>;
  public textPool: ObjectPool<PooledFloatingText>;

  public getNextDeliveryOrder?: () => {
    orderId: string;
    customerId: NeighborProfile['id'];
    customerName: string;
    parcelName: string;
    parcelType: ParcelType;
    routeColor: RouteColor;
  } | null;

  private spawnTimer: number = 0;
  private zoneCounter: number = 0;
  private elapsedTime: number = 0;

  constructor() {
    this.entityPool = new ObjectPool<RoadEntity>(
      () => ({
        active: false,
        lane: 1,
        y: HORIZON_Y,
        kind: 'hazard',
        cleared: false,
        grazed: false,
        scaredOffset: 0,
        customerName: undefined,
        targetOrderId: undefined,
        targetParcelName: undefined,
        targetParcelType: undefined,
        targetRouteColor: undefined,
      }),
      24
    );

    this.particlePool = new ObjectPool<PooledParticle>(
      () => ({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 4,
        color: '#FACC15',
        life: 0,
        maxLife: 0.6,
      }),
      60
    );

    this.textPool = new ObjectPool<PooledFloatingText>(
      () => ({
        active: false,
        text: '',
        x: 0,
        y: 0,
        vy: -35,
        color: '#FFFFFF',
        life: 0,
        maxLife: 1.0,
        scale: 1,
      }),
      18
    );
  }

  public init(phase: DistrictPhase, isFullLoad: boolean): void {
    const cfg = PHASE_CONFIGS[phase];
    this.targetLane = 1;
    this.renderLaneX = 187.5;
    this.leanAngle = 0;
    this.swayOffset = 0;
    this.swayVel = 0;
    this.speed = cfg.cruiseSpeed * (isFullLoad ? cfg.fullLoadSpeedMult : 1.0);
    this.trackScrollY = 0;
    this.isAccelerating = false;
    this.isBraking = false;
    this.hornWaveProgress = 0;
    this.shakeMag = 0;
    this.hitstopTimer = 0;
    this.hitFlashTimer = 0;
    this.spawnTimer = 0.9;
    this.zoneCounter = 0;
    this.elapsedTime = 0;
    this.gateBanner = null;

    this.entityPool.resetAll();
    this.particlePool.resetAll();
    this.textPool.resetAll();
  }

  private getLaneCenterX(lane: number, y: number): number {
    const t = Math.max(0, Math.min(1.15, (y - HORIZON_Y) / (667 - HORIZON_Y)));
    const topHalf = 46;
    const botHalf = 148;
    const halfW = topHalf + (botHalf - topHalf) * t;
    const roadLeft = 187.5 - halfW;
    const laneW = (halfW * 2) / 3;
    return roadLeft + laneW * (lane + 0.5);
  }

  private spawnRoadEntity(yStart: number, forceKind?: 'hazard' | 'zone', forceType?: HazardType | ZoneType, forceLane?: number): void {
    const entity = this.entityPool.acquire();
    const lane = forceLane !== undefined ? forceLane : Math.floor(Math.random() * 3);
    entity.lane = lane;
    entity.y = yStart;
    entity.cleared = false;
    entity.grazed = false;
    entity.scaredOffset = 0;
    entity.customerName = undefined;
    entity.targetOrderId = undefined;
    entity.targetParcelName = undefined;
    entity.targetParcelType = undefined;
    entity.targetRouteColor = undefined;
    entity.gate = false;
    entity.destLabel = undefined;
    entity.door = undefined;
    entity.reward = undefined;

    this.zoneCounter++;
    const isZone = forceKind !== undefined ? forceKind === 'zone' : Math.random() < 0.42;

    if (isZone) {
      entity.kind = 'zone';
      // Query active delivery order from packed cargo!
      const nextOrder = this.getNextDeliveryOrder ? this.getNextDeliveryOrder() : null;
      if (nextOrder && (forceType === undefined || forceType === 'delivery_zone')) {
        entity.zoneType = 'delivery_zone';
        entity.targetOrderId = nextOrder.orderId;
        entity.targetParcelName = nextOrder.parcelName;
        entity.targetParcelType = nextOrder.parcelType;
        entity.targetRouteColor = nextOrder.routeColor;
        entity.customerId = nextOrder.customerId;
        entity.customerName = nextOrder.customerName;
      } else {
        const zType: ZoneType =
          forceType === 'pickup_point' || forceType === 'delivery_zone'
            ? forceType
            : Math.random() < 0.35
            ? 'pickup_point'
            : 'delivery_zone';
        entity.zoneType = zType;
        const allNpcs: NeighborProfile['id'][] = [
          'mask_girl',
          'programmer',
          'grandpa',
          'coach',
          'auntie_lin',
          'cat_cafe',
          'skater_boy',
          'office_lady',
        ];
        entity.customerId = allNpcs[Math.floor(Math.random() * allNpcs.length)];
        entity.targetParcelName = zType === 'delivery_zone' ? '加急件' : undefined;
        entity.targetRouteColor = 'yellow';
      }

      // Delivery zones prefer side lanes near street storefronts
      if (forceLane === undefined && entity.zoneType === 'delivery_zone') {
        entity.lane = Math.random() < 0.5 ? 0 : 2;
      }
    } else {
      entity.kind = 'hazard';
      const hazards: HazardType[] = ['pedestrian', 'dog', 'speed_bump', 'puddle'];
      entity.hazardType =
        forceType && forceType !== 'delivery_zone' && forceType !== 'pickup_point'
          ? forceType
          : hazards[Math.floor(Math.random() * hazards.length)];
    }
  }

  /** Spawns one delivery gate (a shop doorway) in a side lane. */
  private spawnGate(lane: number, order: GateOrderInfo): void {
    const entity = this.entityPool.acquire();
    entity.lane = lane;
    entity.y = HORIZON_Y + 8;
    entity.cleared = false;
    entity.grazed = false;
    entity.scaredOffset = 0;
    entity.kind = 'zone';
    entity.zoneType = 'delivery_zone';
    entity.gate = true;
    entity.targetOrderId = order.orderId;
    entity.targetParcelName = order.parcelName;
    entity.targetParcelType = order.parcelType;
    entity.targetRouteColor = order.routeColor;
    entity.customerId = order.customerId;
    entity.customerName = order.customerName;
    entity.destLabel = order.destLabel;
    entity.door = order.door;
    entity.reward = order.reward;
    entity.patienceSec = order.patience;
  }

  /**
   * Route choice: two doors appear side by side (left / right lane).
   * Driving through one delivers that customer; the middle lane skips both.
   */
  private spawnGatePair(): void {
    if (!this.getGateOrders) {
      this.spawnRoadEntity(HORIZON_Y + 8, 'zone');
      return;
    }
    // One route choice at a time: never let a second pair spawn behind the first,
    // otherwise the banner would describe doors that are off-screen while older doors pass by.
    let hasActiveGate = false;
    this.entityPool.forEachActive((ent) => {
      if (ent.gate && !ent.cleared) hasActiveGate = true;
    });
    if (hasActiveGate) {
      this.spawnTimer = 0.6;
      return;
    }

    const orders = this.getGateOrders();
    if (orders.length === 0) {
      this.gateBanner = null;
      return;
    }

    if (orders.length >= 2) {
      const [a, b] = Math.random() < 0.5 ? [orders[0], orders[1]] : [orders[1], orders[0]];
      this.spawnGate(0, a);
      this.spawnGate(2, b);
      this.gateBanner = {
        left: {
          lane: 0,
          orderId: a.orderId,
          label: a.destLabel,
          customerName: a.customerName,
          door: a.door,
          parcelName: a.parcelName,
          reward: a.reward,
        },
        right: {
          lane: 2,
          orderId: b.orderId,
          label: b.destLabel,
          customerName: b.customerName,
          door: b.door,
          parcelName: b.parcelName,
          reward: b.reward,
        },
        timer: 6.0,
      };
    } else {
      const order = orders[0];
      const lane = Math.random() < 0.5 ? 0 : 2;
      this.spawnGate(lane, order);
      const side = {
        lane,
        orderId: order.orderId,
        label: order.destLabel,
        customerName: order.customerName,
        door: order.door,
        parcelName: order.parcelName,
        reward: order.reward,
      };
      this.gateBanner = { left: lane === 0 ? side : null, right: lane === 2 ? side : null, timer: 6.0 };
    }
  }

  /** Called by GameCore after a delivery: clears the choice banner and gives the doorstep beat air. */
  public notifyDelivered(): void {
    this.gateBanner = null;
    this.spawnTimer = Math.max(this.spawnTimer, 3.2);
  }

  /** Customer gave up: remove that door (and its banner side) from the street. */
  public expireOrder(orderId: string): void {
    this.entityPool.forEachActive((ent) => {
      if (ent.gate && ent.targetOrderId === orderId) ent.cleared = true;
    });
    if (this.gateBanner) {
      if (this.gateBanner.left?.orderId === orderId) this.gateBanner.left = null;
      if (this.gateBanner.right?.orderId === orderId) this.gateBanner.right = null;
      if (!this.gateBanner.left && !this.gateBanner.right) this.gateBanner = null;
    }
  }

  public switchLane(dir: -1 | 1): boolean {
    const next = Math.max(0, Math.min(2, this.targetLane + dir));
    if (next === this.targetLane) return false;
    this.targetLane = next;
    this.swayVel += dir * 135;
    return true;
  }

  public setTargetLane(laneIndex: number, dir: -1 | 1): void {
    this.targetLane = Math.max(0, Math.min(2, laneIndex));
    this.swayVel += -dir * 110;
  }

  /**
   * Receives interpolated continuous lane position (0..2) and velocity from GameCore
   * to position the 2.5D scooter and compute turn lean angle.
   */
  public syncPlayerLane(targetLaneIndex: number, interpolatedLaneIndex: number, laneVelocity: number): void {
    this.targetLane = Math.max(0, Math.min(2, targetLaneIndex));
    this.renderLaneX = this.getLaneCenterX(interpolatedLaneIndex, PLAYER_Y);
    const targetLean = Math.max(-0.26, Math.min(0.26, laneVelocity * 0.042));
    this.leanAngle = targetLean;
  }

  public syncCargoSway(offset: number, velocity: number): void {
    this.swayOffset = offset;
    this.swayVel = velocity;
  }

  /**
   * Subtle camera follow counter-pan so the protagonist stays anchored near the horizontal visual center.
   */
  public getCameraOffsetX(): number {
    return (187.5 - this.renderLaneX) * 0.28;
  }

  public getPlayerScreenY(): number {
    return PLAYER_Y;
  }

  public getEntityScreenCenter(ent: RoadEntity): { x: number; y: number } {
    return {
      x: this.getLaneCenterX(ent.lane, ent.y) + ent.scaredOffset * 48,
      y: ent.y,
    };
  }

  /**
   * Computes perspective-accurate axis-aligned bounding box (AABB) for the player vehicle.
   */
  public getPlayerHitbox(hasLongWidthPenalty: boolean): BoundingBox {
    const w = hasLongWidthPenalty ? 52 : 38;
    const h = 44;
    return {
      x: this.renderLaneX - w * 0.5,
      y: PLAYER_Y - h * 0.45,
      width: w,
      height: h,
    };
  }

  /**
   * Computes perspective-scaled axis-aligned bounding box (AABB) for a spawned road obstacle or zone.
   */
  public getEntityHitbox(ent: RoadEntity): BoundingBox {
    const t = Math.max(0.15, Math.min(1.15, (ent.y - HORIZON_Y) / (667 - HORIZON_Y)));
    const scale = 0.34 + 0.78 * t;
    const cx = this.getLaneCenterX(ent.lane, ent.y) + ent.scaredOffset * 48;

    let baseW = 32;
    let baseH = 28;
    if (ent.kind === 'zone') {
      baseW = 72;
      baseH = 50;
    } else {
      switch (ent.hazardType) {
        case 'cone':
          baseW = 24;
          baseH = 24;
          break;
        case 'speed_bump':
          baseW = 76;
          baseH = 16;
          break;
        case 'puddle':
          baseW = 58;
          baseH = 22;
          break;
        case 'pedestrian':
          baseW = 30;
          baseH = 38;
          break;
        case 'slow_cart':
          baseW = 46;
          baseH = 36;
          break;
      }
    }

    const w = baseW * scale;
    const h = baseH * scale;
    return {
      x: cx - w * 0.5,
      y: ent.y - h * 0.5,
      width: w,
      height: h,
    };
  }

  public triggerHitFeedback(isSoftBump: boolean, x: number, y: number): void {
    this.hitstopTimer = isSoftBump ? 0 : 0.048;
    this.shakeMag = isSoftBump ? 2.2 : 9.5;
    this.hitFlashTimer = isSoftBump ? 0 : 0.18;
    this.spawnBurst(x, y, isSoftBump ? '#60A5FA' : '#EF4444', isSoftBump ? 7 : 14);
  }

  public triggerHornWave(): number {
    this.hornWaveProgress = 0.01;
    let scattered = 0;
    this.entityPool.forEachActive((ent) => {
      if (
        !ent.cleared &&
        ent.kind === 'hazard' &&
        ent.hazardType === 'pedestrian' &&
        ent.y > HORIZON_Y + 20 &&
        ent.y < PLAYER_Y + 10
      ) {
        ent.cleared = true;
        ent.scaredOffset = ent.lane === 0 ? -1 : ent.lane === 2 ? 1 : Math.random() < 0.5 ? -1 : 1;
        scattered++;
        const ex = this.getLaneCenterX(ent.lane, ent.y);
        this.spawnBurst(ex, ent.y - 10, '#FACC15', 8);
        this.spawnText('嘀嘀! +¥20', ex, ent.y - 26, '#F59E0B', 1.0);
      }
    });
    return scattered;
  }

  public spawnBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const p = this.particlePool.acquire();
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const spd = 45 + Math.random() * 95;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd - 35;
      p.size = 3 + Math.random() * 3.5;
      p.color = color;
      p.maxLife = 0.45 + Math.random() * 0.25;
      p.life = p.maxLife;
    }
  }

  public spawnText(text: string, x: number, y: number, color: string, scale: number = 1): void {
    const ft = this.textPool.acquire();
    ft.text = text;
    ft.x = x;
    ft.y = y;
    ft.vy = -42;
    ft.color = color;
    ft.maxLife = 0.95;
    ft.life = ft.maxLife;
    ft.scale = scale;
  }

  public update(
    dt: number,
    phase: DistrictPhase,
    weather: WeatherType,
    vehicleSpeedMult: number,
    isFullLoad: boolean,
    hasLongWidthPenalty: boolean
  ): DrivingStepEvents {
    const events: DrivingStepEvents = {};
    this.elapsedTime += dt;

    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    if (this.shakeMag > 0) this.shakeMag = Math.max(0, this.shakeMag - dt * 28);

    if (this.hornWaveProgress > 0) {
      this.hornWaveProgress += dt * 2.4;
      if (this.hornWaveProgress >= 1) this.hornWaveProgress = 0;
    }

    // Update particles & floating texts even during hitstop
    this.particlePool.forEachActive((p) => {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
      p.life -= dt;
      if (p.life <= 0) this.particlePool.release(p);
    });

    this.textPool.forEachActive((ft) => {
      ft.y += ft.vy * dt;
      ft.life -= dt;
      if (ft.life <= 0) this.textPool.release(ft);
    });

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return events;
    }

    const cfg = PHASE_CONFIGS[phase];

    const fullMult = isFullLoad ? cfg.fullLoadSpeedMult : 1.0;
    let targetSpeed = cfg.cruiseSpeed * vehicleSpeedMult * fullMult;
    if (this.isAccelerating) targetSpeed = cfg.boostSpeed * vehicleSpeedMult * fullMult;
    else if (this.isBraking) targetSpeed = cfg.brakeSpeed * vehicleSpeedMult;

    const traction = WEATHER_MODIFIERS[weather].traction;
    const gripFactor = 0.45 + 0.55 * traction;
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 8 * gripFactor);
    this.trackScrollY += this.speed * dt * 1.45;

    // Spawn a route-choice gate pair (two doors, or one when only one order is left).
    this.spawnTimer -= dt * (this.speed / cfg.cruiseSpeed);
    if (this.spawnTimer <= 0) {
      this.spawnTimer = cfg.spawnInterval * (2.1 + Math.random() * 0.75);
      this.spawnGatePair();
    }

    if (this.gateBanner) {
      this.gateBanner.timer -= dt;
      let anyGateLeft = false;
      this.entityPool.forEachActive((ent) => {
        if (ent.gate && !ent.cleared) anyGateLeft = true;
      });
      if (this.gateBanner.timer <= 0 || !anyGateLeft) this.gateBanner = null;
    }

    // Move spawned entities in perspective (collision checks run in GameCore.ts)
    this.entityPool.forEachActive((ent) => {
      // Perspective acceleration: entities appear slower far away and move faster near camera
      const depthFactor = 0.48 + 1.15 * Math.max(0, (ent.y - HORIZON_Y) / (667 - HORIZON_Y));
      const relSpeed = ent.kind === 'hazard' && ent.hazardType === 'slow_cart' ? this.speed * 0.72 : this.speed;
      ent.y += relSpeed * depthFactor * dt;

      if (ent.scaredOffset !== 0) {
        ent.scaredOffset += Math.sign(ent.scaredOffset) * dt * 2.5;
      }

      if (ent.y > 720) {
        this.entityPool.release(ent);
      }
    });

    return events;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    phase: DistrictPhase,
    weather: WeatherType,
    vehicleId: string,
    vehicleColor: string,
    accentColor: string,
    packedParcels: ParcelInstance[],
    skipTrackLayer: boolean = false,
    customPlayerRenderer?: (ctx: CanvasRenderingContext2D, pos: { x: number; y: number }) => void,
    obstacleLayerRenderer?: {
      renderBehindPlayer: (ctx: CanvasRenderingContext2D, splitY: number) => void;
      renderInFrontOfPlayer: (ctx: CanvasRenderingContext2D, splitY: number) => void;
    },
    skipWeatherOverlay: boolean = false
  ): void {
    const isNight = phase === 'phase2';

    ctx.save();
    if (!skipTrackLayer && this.shakeMag > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.shakeMag, (Math.random() - 0.5) * this.shakeMag);
    }

    if (!skipTrackLayer) {
      // 1. Warm Sky & Golden Vanishing Sun
      const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON_Y + 30);
      if (isNight) {
        skyGrad.addColorStop(0, '#1B1F42');
        skyGrad.addColorStop(0.7, '#4C366B');
        skyGrad.addColorStop(1, '#F6A56B');
      } else {
        skyGrad.addColorStop(0, '#E3B478');
        skyGrad.addColorStop(0.55, '#FDE7AE');
        skyGrad.addColorStop(1, '#FFF9DE');
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, 375, HORIZON_Y + 30);

      // Distant arch / pagoda silhouette
      ctx.fillStyle = isNight ? 'rgba(70, 50, 100, 0.6)' : 'rgba(204, 174, 134, 0.55)';
      ctx.fillRect(156, 86, 63, 48);
      ctx.beginPath();
      ctx.moveTo(146, 90);
      ctx.lineTo(187.5, 68);
      ctx.lineTo(229, 90);
      ctx.closePath();
      ctx.fill();

      // 2. Desaturated Textured Road Surface & High-Contrast Stylized Lane Markings
      spriteManager.drawRoadSurface(ctx, HORIZON_Y, 667, this.trackScrollY, phase);
      spriteManager.drawStylizedLaneMarkings(ctx, HORIZON_Y, 667, this.trackScrollY, phase);
    }

    // 3. Scrolling Flanking Chinese Shopfronts & Crimson Lanterns
    this.renderScrollingBuildings(ctx, isNight);

    // 4. Sort active zones by Y for proper painter's-algorithm depth overlap!
    const activeEntities: RoadEntity[] = [];
    this.entityPool.forEachActive((e) => activeEntities.push(e));
    activeEntities.sort((a, b) => a.y - b.y);

    const depthSplitY = PLAYER_Y + 45;
    for (const ent of activeEntities) {
      if (ent.y > depthSplitY) continue;
      this.renderEntity(ctx, ent);
    }

    if (obstacleLayerRenderer) {
      obstacleLayerRenderer.renderBehindPlayer(ctx, depthSplitY);
    }

    // 5. Render 2.5D Toon / Cel-Shaded Player Vehicle + Courier + Cargo Tower
    if (customPlayerRenderer) {
      customPlayerRenderer(ctx, { x: this.renderLaneX, y: PLAYER_Y });
    } else {
      spriteManager.drawToonVehicle25D(ctx, {
        x: this.renderLaneX,
        y: PLAYER_Y,
        vehicleId,
        bodyColor: vehicleColor,
        accentColor,
        leanAngle: this.leanAngle,
        swayOffset: this.swayOffset,
        isAccelerating: this.isAccelerating,
        isBraking: this.isBraking,
        hornWaveProgress: this.hornWaveProgress,
        packedCount: packedParcels.length,
        parcelTypes: packedParcels.map((p) => p.type),
        time: this.elapsedTime,
      });
    }

    // Entities & obstacles closer to camera than player
    for (const ent of activeEntities) {
      if (ent.y <= depthSplitY) continue;
      this.renderEntity(ctx, ent);
    }

    if (obstacleLayerRenderer) {
      obstacleLayerRenderer.renderInFrontOfPlayer(ctx, depthSplitY);
    }

    // 6. Rainy weather overlay (delegated to GameCore WeatherEffectLayer when skipWeatherOverlay is true)
    if (!skipWeatherOverlay && weather === 'rainy') {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 28; i++) {
        const rx = ((i * 73 + this.elapsedTime * 140) % 410) - 20;
        const ry = ((i * 97 + this.elapsedTime * 520) % 690) - 10;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 6, ry + 18);
        ctx.stroke();
      }
    }

    // 7. Pooled Burst Particles & Floating Texts
    this.particlePool.forEachActive((p) => {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
    });

    this.textPool.forEachActive((ft) => {
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `bold ${Math.round(14 * ft.scale)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    });

    // Hit flash vignette
    if (this.hitFlashTimer > 0) {
      ctx.fillStyle = `rgba(239, 68, 68, ${this.hitFlashTimer * 2.2})`;
      ctx.fillRect(-54, -12, 483, 691);
    }

    ctx.restore();
  }

  private renderScrollingBuildings(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const segLen = 175;
    const totalScroll = this.trackScrollY * 0.9;
    const offset = totalScroll % segLen;

    for (let i = -1; i < 4; i++) {
      const baseDist = i * segLen + offset;
      const t = Math.max(0, Math.min(1.2, baseDist / 550));
      const yBot = HORIZON_Y + t * t * (667 - HORIZON_Y);
      const nextT = Math.max(0, Math.min(1.25, (baseDist + segLen * 0.72) / 550));
      const yTop = HORIZON_Y + nextT * nextT * (667 - HORIZON_Y);

      if (yTop < HORIZON_Y + 12) continue;

      const roadLeftBot = 141 + (40 - 141) * ((yBot - HORIZON_Y) / (667 - HORIZON_Y));
      const roadRightBot = 234 + (335 - 234) * ((yBot - HORIZON_Y) / (667 - HORIZON_Y));
      const bH = Math.max(26, (yTop - yBot) * 1.45);
      const bW = Math.max(18, roadLeftBot * 0.85);

      const wallColor = isNight ? (i % 2 === 0 ? '#4B3C5C' : '#3E334D') : i % 2 === 0 ? '#E8DAC6' : '#DFC7A9';
      const roofColor = isNight ? '#2D2F45' : '#535153';

      ctx.strokeStyle = spriteManager.inkColor;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';

      // Left Storefront Block (with outer camera-pan bleed)
      ctx.fillStyle = wallColor;
      ctx.fillRect(-48, yBot - bH, bW + 48, bH);
      ctx.strokeRect(-48, yBot - bH, bW + 48, bH);

      // Left Striped Awning
      ctx.fillStyle = i % 2 === 0 ? '#F97316' : '#EAB308';
      ctx.beginPath();
      ctx.moveTo(-48, yBot - bH * 0.42);
      ctx.lineTo(bW + 10, yBot - bH * 0.35);
      ctx.lineTo(bW + 4, yBot - bH * 0.25);
      ctx.lineTo(-48, yBot - bH * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Left Tiled Roof Eave
      ctx.fillStyle = roofColor;
      ctx.fillRect(-48, yBot - bH - 10, bW + 56, 12);
      ctx.strokeRect(-48, yBot - bH - 10, bW + 56, 12);

      // Right Storefront Block (with outer camera-pan bleed)
      const rStart = Math.max(roadRightBot + 6, 375 - bW);
      const rWidth = 375 - rStart;
      ctx.fillStyle = wallColor;
      ctx.fillRect(rStart, yBot - bH, rWidth + 48, bH);
      ctx.strokeRect(rStart, yBot - bH, rWidth + 48, bH);

      ctx.fillStyle = roofColor;
      ctx.fillRect(rStart - 8, yBot - bH - 10, rWidth + 56, 12);
      ctx.strokeRect(rStart - 8, yBot - bH - 10, rWidth + 56, 12);

      // Lantern hanging off eave
      if (t > 0.18 && t < 0.95) {
        ResourceManager.drawLantern(ctx, bW + 4, yBot - bH + 14, Math.max(4, 9 * t), isNight);
        ResourceManager.drawLantern(ctx, rStart - 4, yBot - bH + 14, Math.max(4, 9 * t), isNight);
      }
    }
  }

  private renderEntity(ctx: CanvasRenderingContext2D, ent: RoadEntity): void {
    const t = Math.max(0.15, Math.min(1.15, (ent.y - HORIZON_Y) / (667 - HORIZON_Y)));
    const scale = 0.34 + 0.78 * t;
    const baseX = this.getLaneCenterX(ent.lane, ent.y) + ent.scaredOffset * 48;

    ctx.save();
    ctx.translate(baseX, ent.y);
    ctx.scale(scale, scale);

    if (ent.kind === 'zone') {
      const isDelivery = ent.zoneType === 'delivery_zone';
      const glowPulse = 0.75 + Math.sin(this.elapsedTime * 7) * 0.25;

      // Color scheme based on parcel route category
      let routeBorder = isDelivery ? '#4ADE80' : '#FACC15';
      let routeGlow = isDelivery ? `rgba(34, 197, 94, ${0.32 * glowPulse})` : `rgba(250, 204, 21, ${0.32 * glowPulse})`;
      let routeBadge = isDelivery ? '[送达点]' : '[揽件点]';
      let routeTitleColor = isDelivery ? '#15803D' : '#B45309';

      if (isDelivery) {
        if (ent.targetRouteColor === 'red') {
          routeBorder = '#F87171';
          routeGlow = `rgba(239, 68, 68, ${0.35 * glowPulse})`;
          routeBadge = '[红急送]';
          routeTitleColor = '#DC2626';
        } else if (ent.targetRouteColor === 'blue') {
          routeBorder = '#38BDF8';
          routeGlow = `rgba(56, 189, 248, ${0.35 * glowPulse})`;
          routeBadge = '[蓝冷链]';
          routeTitleColor = '#0284C7';
        } else {
          routeBorder = '#FACC15';
          routeGlow = `rgba(250, 204, 21, ${0.35 * glowPulse})`;
          routeBadge = '[黄老街]';
          routeTitleColor = '#D97706';
        }
      }

      // 1. Perspective Landing Pad
      ctx.save();
      ctx.fillStyle = routeGlow;
      ctx.strokeStyle = routeBorder;
      ctx.lineWidth = 3.2;

      ctx.beginPath();
      ctx.moveTo(-46, -34);
      ctx.lineTo(46, -34);
      ctx.lineTo(54, 34);
      ctx.lineTo(-54, 34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner neon frame
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-38, -26);
      ctx.lineTo(38, -26);
      ctx.lineTo(44, 26);
      ctx.lineTo(-44, 26);
      ctx.closePath();
      ctx.stroke();

      // Text on landing pad
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      if (isDelivery && ent.gate) {
        // Gate sign: destination + door number (who & where), readable as you approach.
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(`→ ${ent.destLabel || ent.customerName || '终点'}`, 0, -4);
        ctx.fillStyle = '#FEF08A';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(ent.door || '收件地址', 0, 13);
      } else if (isDelivery) {
        const pName = ent.targetParcelName || '加急包裹';
        ctx.fillText(`${routeBadge} ${pName}`, 0, -4);
        ctx.fillStyle = '#FEF08A';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText(`收件: ${ent.customerName || '街坊'}`, 0, 14);
      } else {
        ctx.fillText('【顺路揽件】+¥75', 0, -4);
        ctx.fillStyle = '#FEF08A';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText('前方加急配送', 0, 14);
      }

      // 2. 3D Floating Parcel Icon Hovering Above Zone
      const bob = Math.sin(this.elapsedTime * 6.5) * 4;
      const iconY = -62 + bob;
      const pName = ent.targetParcelName || '';
      const pType = ent.targetParcelType;

      ctx.save();
      ctx.translate(0, iconY);
      if (pType === 'fragile' || pName.includes('蛋糕')) {
        // Pink strawberry cake box with cream
        ctx.fillStyle = '#F472B6';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-14, -10, 28, 20, 4);
        ctx.fill();
        ctx.stroke();
        // White cream swirl & cherry
        ctx.fillStyle = '#FFFDF5';
        ctx.fillRect(-12, -7, 24, 4);
        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.arc(0, -9, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (pName.includes('奶茶')) {
        // Boba cup
        ctx.fillStyle = '#FDE68A';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-10, -12, 20, 24, 3);
        ctx.fill();
        ctx.stroke();
        // Straw & pearls
        ctx.fillStyle = '#10B981';
        ctx.fillRect(1, -19, 3, 8);
        ctx.fillStyle = '#451A03';
        ctx.beginPath();
        ctx.arc(-4, 6, 2, 0, Math.PI * 2);
        ctx.arc(4, 6, 2, 0, Math.PI * 2);
        ctx.arc(0, 8, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (pType === 'fresh' || pName.includes('冷链') || pName.includes('生鲜')) {
        // Ice cooler container
        ctx.fillStyle = '#38BDF8';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-14, -10, 28, 20, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#E0F2FE';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText('❄', 0, 4);
      } else if (pType === 'long' || pName.includes('吉他')) {
        // Guitar case
        ctx.fillStyle = '#854D0E';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-7, -16, 14, 30, 4);
        ctx.fill();
        ctx.stroke();
      } else {
        // Classic express package
        ctx.fillStyle = isDelivery ? '#F59E0B' : '#EAB308';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-12, -9, 24, 18, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-6, -4, 12, 8);
      }
      ctx.restore();

      // Animated floating chevron arrows
      ctx.strokeStyle = routeBorder;
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      for (let a = 0; a < 2; a++) {
        const ay = -82 - a * 11 + bob;
        ctx.beginPath();
        ctx.moveTo(-9, ay - 5);
        ctx.lineTo(0, ay + 2);
        ctx.lineTo(9, ay - 5);
        ctx.stroke();
      }
      ctx.restore();

      // 3. Waving Neighbor Character Beside Zone with Custom Callout!
      const sideX = ent.lane === 0 ? -56 : 56;
      ResourceManager.drawNeighborCharacter(
        ctx,
        sideX,
        -12,
        ent.customerId || 'mask_girl',
        0.95,
        true,
        this.elapsedTime
      );

      if (!ent.cleared) {
        // Customized character dialogue bubble
        let callout = '这儿这儿!';
        if (isDelivery && ent.gate) {
          callout = `${ent.targetParcelName || '件'} · 还有${ent.patienceSec ?? 0}s`;
        } else if (isDelivery) {
          switch (ent.customerId) {
            case 'mask_girl':
              callout = '我的蛋糕!';
              break;
            case 'programmer':
              callout = '奶茶救命!';
              break;
            case 'grandpa':
              callout = '大爷急件!';
              break;
            case 'coach':
              callout = '健身大件!';
              break;
            case 'auntie_lin':
              callout = '包子铺生鲜!';
              break;
            case 'cat_cafe':
              callout = '猫咪加急罐!';
              break;
            case 'skater_boy':
              callout = '酷玩吉他!';
              break;
            case 'office_lady':
              callout = '下午茶到了!';
              break;
          }
        } else {
          callout = '顺路寄件!';
        }

        const lowPatience =
          isDelivery && ent.gate && (ent.patienceSec ?? 99) <= 6;
        const bubbleW = Math.max(48, callout.length * 12 + 14);
        spriteManager.drawCelPanel(ctx, sideX - bubbleW / 2, -68, bubbleW, 18, 8, '#FFFDF5', '#F3E8D6', 1.8);
        ctx.fillStyle = lowPatience ? '#DC2626' : routeTitleColor;
        ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(callout, sideX, -56);
      }
    } else {
      // Hazards
      switch (ent.hazardType) {
        case 'cone': {
          // Orange & white striped traffic cone
          ctx.fillStyle = 'rgba(74,44,24,0.28)';
          ctx.beginPath();
          ctx.ellipse(0, 12, 18, 6, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#EA580C';
          ctx.strokeStyle = spriteManager.inkColor;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.roundRect(-16, 4, 32, 9, 3);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#F97316';
          ctx.beginPath();
          ctx.moveTo(-12, 6);
          ctx.lineTo(-4, -22);
          ctx.lineTo(4, -22);
          ctx.lineTo(12, 6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // White reflective stripe
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.moveTo(-8, -4);
          ctx.lineTo(-6, -12);
          ctx.lineTo(6, -12);
          ctx.lineTo(8, -4);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'speed_bump': {
          // Yellow-black hazard speed bump across the lane
          spriteManager.drawCelPanel(ctx, -42, -8, 84, 16, 6, '#FACC15', '#D97706', 2.6);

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
          ctx.strokeStyle = spriteManager.inkColor;
          ctx.lineWidth = 3;
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.strokeText('减速带', 0, -14);
          ctx.fillText('减速带', 0, -14);
          break;
        }
        case 'puddle': {
          // Glossy blue water puddle with cel outline
          ctx.fillStyle = '#38BDF8';
          ctx.strokeStyle = spriteManager.inkColor;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.ellipse(0, 0, 34, 14, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.strokeStyle = '#E0F2FE';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.ellipse(-8, -3, 12, 4, 0, 0, Math.PI);
          ctx.stroke();
          break;
        }
        case 'pedestrian': {
          // Strolling neighbor with birdcage! Honk to scatter!
          const walkBob = ent.cleared ? 0 : Math.abs(Math.sin(this.elapsedTime * 7)) * -3;
          ResourceManager.drawNeighborCharacter(ctx, 0, -6 + walkBob, 'grandpa', 1.05, false, this.elapsedTime);
          if (!ent.cleared) {
            spriteManager.drawCelPanel(ctx, -22, -56, 44, 18, 9, '#FFFFFF', '#F3E8D6', 2.2);
            ctx.fillStyle = '#DC2626';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('鸣笛让路', 0, -44);
          }
          break;
        }
        case 'slow_cart': {
          // Classic green-canopy street tricycle cart with cel shading
          ctx.fillStyle = 'rgba(58,33,17,0.3)';
          ctx.beginPath();
          ctx.ellipse(0, 14, 30, 10, 0, 0, Math.PI * 2);
          ctx.fill();

          spriteManager.drawCelPanel(ctx, -24, -18, 48, 28, 6, '#5E7C5E', '#415941', 2.6);
          spriteManager.drawCelPanel(ctx, -26, -34, 52, 18, 8, '#7DA87D', '#588258', 2.6);

          // Rear wheels
          ctx.fillStyle = '#27272A';
          ctx.strokeStyle = spriteManager.inkColor;
          ctx.lineWidth = 2;
          ctx.fillRect(-26, 6, 8, 12);
          ctx.strokeRect(-26, 6, 8, 12);
          ctx.fillRect(18, 6, 8, 12);
          ctx.strokeRect(18, 6, 8, 12);
          break;
        }
      }
    }

    ctx.restore();
  }
}
