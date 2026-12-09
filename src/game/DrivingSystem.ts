/**
 * 2.5D Chinese Bazaar Driving & Delivery Runner Engine.
 * Features Object Pooling, spring-inertia cargo sway, near-miss combo detection,
 * horn soundwaves, speed-bump braking physics, and scrolling perspective street art.
 */

import { ResourceManager } from './ResourceManager';
import { spriteManager } from './SpriteManager';
import { viewportAdapter } from './ViewportAdapter';
import {
  DistrictPhase,
  INITIAL_NEIGHBORS,
  NeighborId,
  NeighborProfile,
  ParcelType,
  ParcelUrgency,
  PHASE_CONFIGS,
  RouteColor,
  WEATHER_MODIFIERS,
  WeatherType,
} from './GameConfig';
import { ParcelInstance } from './PackingSystem';
import { getTransientContact } from './TransientContacts';

export type HazardType =
  | 'slow_cart'
  | 'pedestrian'
  | 'dog'
  | 'cone'
  | 'speed_bump'
  | 'puddle'
  | 'gull'
  | 'fish_cart'
  | 'luggage_cart'
  | 'train'
  | 'dock_worker'
  | 'station_crowd';
export type ZoneType = 'delivery_zone' | 'pickup_point';

export interface RoadEntity {
  active: boolean;
  lane: number; // 0, 1, 2
  y: number; // 130 (horizon) -> 720 (past bottom)
  kind: 'hazard' | 'zone';
  hazardType?: HazardType;
  zoneType?: ZoneType;
  customerId?: string;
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
  urgency?: ParcelUrgency;
  timeoutPenalty?: number;
  shapeTag?: string;
  shapeKind?: 'drop_height' | 'clear_wide' | 'rebalance' | 'high_reward';
  /** Dynamic roadside secondary-greedy mount target & offer tag. */
  mountTarget?: 'front_hook' | 'bed' | 'side_left' | 'side_right' | 'rack';
  pickupTag?: string;
  pickupWeight?: number;
  pickupW?: number;
  pickupH?: number;
  pickupPatience?: number;
  cleared: boolean;
  grazed: boolean;
  scaredOffset: number; // for pedestrians scattered by horn
}

/** Dynamic roadside pickup offer tailored to currently available vehicle capacity. */
export interface RoadPickupOffer {
  mountTarget: 'front_hook' | 'bed' | 'side_left' | 'side_right' | 'rack';
  parcelName: string;
  parcelType: ParcelType;
  urgency?: ParcelUrgency;
  patience?: number;
  reward: number;
  tip: number;
  w: number;
  h: number;
  weight: number;
  subtitle: string;
}

/** One undelivered order (or paired temporary pickup) offered at a gate. */
export interface GateOrderInfo {
  orderId: string;
  parcelName: string;
  parcelType: ParcelType;
  routeColor: RouteColor;
  customerId: string;
  customerName: string;
  destLabel: string;
  door: string;
  reward: number;
  patience: number;
  urgency?: ParcelUrgency;
  timeoutPenalty?: number;
  plannedLane?: 0 | 2;
  shapeTag?: string;
  shapeKind?: 'drop_height' | 'clear_wide' | 'rebalance' | 'high_reward';
  /** 'delivery' (default) delivers an order in hand; 'pickup' offers a paired temporary roadside pickup. */
  gateKind?: 'delivery' | 'pickup';
  isMandatory?: boolean;
  mountTarget?: 'front_hook' | 'bed' | 'side_left' | 'side_right' | 'rack';
  pickupTag?: string;
  pickupWeight?: number;
  pickupW?: number;
  pickupH?: number;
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
  urgency?: ParcelUrgency;
  timeoutPenalty?: number;
  shapeTag?: string;
  shapeKind?: 'drop_height' | 'clear_wide' | 'rebalance' | 'high_reward';
  gateKind?: 'delivery' | 'pickup';
  isMandatory?: boolean;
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
  deliveredZone?: { customerId: string; wasAccelerating: boolean };
  pickupTriggered?: boolean;
  nearMiss?: boolean;
}

const INK = '#4A2C18';
const DEFAULT_HORIZON_Y = 132;
const DEFAULT_PLAYER_Y = 482;

export class DrivingSystem {
  public roadWidth: number = 375;
  public roadHeight: number = 667;
  public horizonY: number = DEFAULT_HORIZON_Y;
  public playerY: number = DEFAULT_PLAYER_Y;
  public targetLane: number = 1;
  public renderLaneX: number = 187.5;
  /** Route-choice banner data, rendered by GameCore while a gate pair approaches. */
  public gateBanner: GateBanner | null = null;
  /** GameCore supplies the next undelivered orders (0..limit) for the gate pair. */
  public getGateOrders: ((limit?: number) => GateOrderInfo[]) | null = null;
  /** Distance/progress gate: the next door pair only spawns at its scheduled route progress. */
  public getGateReady: (() => boolean) | null = null;
  /** L1 centre gate -> L2 one side gate -> L3+ left/right choice. */
  public gateMode: 'center' | 'single' | 'pair' = 'pair';
  /** Scales gap between delivery gates (< 1 makes early tutorial runs snappier). */
  public gateGapScale: number = 1.0;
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
    customerId: string;
    customerName: string;
    parcelName: string;
    parcelType: ParcelType;
    routeColor: RouteColor;
  } | null;

  public getRoadPickupOffer?: () => RoadPickupOffer | null;

  private spawnTimer: number = 0;
  private pickupSpawnTimer: number = 999;
  private pickupSpawnInterval: number = 0;
  private pickupDualChance: number = 0;
  public pickupRng: () => number = Math.random;
  private zoneCounter: number = 0;
  private elapsedTime: number = 0;

  constructor() {
    this.entityPool = new ObjectPool<RoadEntity>(
      () => ({
        active: false,
        lane: 1,
        y: DEFAULT_HORIZON_Y,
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

  public setViewport(width: number, height: number, horizonY: number, playerY: number): void {
    this.roadWidth = Math.max(240, width);
    this.roadHeight = Math.max(320, height);
    this.horizonY = horizonY;
    this.playerY = playerY;
  }

  public init(
    phase: DistrictPhase,
    isFullLoad: boolean,
    pickupConfig?: { intervalSec: number; guaranteeFirstAtSec?: number }
  ): void {
    const cfg = PHASE_CONFIGS[phase];
    this.targetLane = 1;
    this.renderLaneX = this.roadWidth * 0.5;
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
    this.pickupDualChance = 0;
    this.pickupRng = Math.random;
    if (pickupConfig && pickupConfig.intervalSec > 0) {
      this.pickupSpawnInterval = pickupConfig.intervalSec;
      this.pickupSpawnTimer =
        pickupConfig.guaranteeFirstAtSec && pickupConfig.guaranteeFirstAtSec > 0
          ? pickupConfig.guaranteeFirstAtSec
          : pickupConfig.intervalSec * 0.68;
    } else {
      this.pickupSpawnInterval = 0;
      this.pickupSpawnTimer = 999;
    }
    this.zoneCounter = 0;
    this.elapsedTime = 0;
    this.gateBanner = null;

    this.entityPool.resetAll();
    this.particlePool.resetAll();
    this.textPool.resetAll();
  }

  /** Dynamically adjusts roadside temporary pickup frequency & dual-choice wave odds during long modes. */
  public setPickupPacing(intervalSec: number, dualChance: number = 0): void {
    const clampedInterval = Math.max(0, intervalSec);
    this.pickupSpawnInterval = clampedInterval;
    this.pickupDualChance = Math.max(0, Math.min(0.65, dualChance));
    if (clampedInterval > 0 && this.pickupSpawnTimer > clampedInterval * 1.15) {
      this.pickupSpawnTimer = clampedInterval * 0.85;
    }
  }

  private getLaneCenterX(lane: number, y: number): number {
    const spanY = Math.max(1, this.roadHeight - this.horizonY);
    const t = Math.max(0, Math.min(1.15, (y - this.horizonY) / spanY));
    const rb = viewportAdapter.worldRoadBounds(this.horizonY);
    const halfW = rb.topHalf + (rb.botHalf - rb.topHalf) * t;
    const roadLeft = this.roadWidth * 0.5 - halfW;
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
    entity.urgency = undefined;
    entity.timeoutPenalty = undefined;
    entity.mountTarget = undefined;
    entity.pickupTag = undefined;
    entity.pickupWeight = undefined;
    entity.pickupW = undefined;
    entity.pickupH = undefined;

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
        if (zType === 'pickup_point') {
          const offer = this.getRoadPickupOffer ? this.getRoadPickupOffer() : null;
          if (offer) {
            entity.mountTarget = offer.mountTarget;
            entity.targetParcelName = offer.parcelName;
            entity.targetParcelType = offer.parcelType;
            entity.urgency = offer.urgency ?? 'normal';
            entity.pickupPatience = offer.patience;
            entity.reward = offer.reward;
            entity.pickupTag = offer.subtitle;
            entity.pickupWeight = offer.weight;
            entity.pickupW = offer.w;
            entity.pickupH = offer.h;
          } else {
            entity.mountTarget = 'front_hook';
            entity.targetParcelName = '顺路普通件';
            entity.targetParcelType = 'normal';
            entity.urgency = 'normal';
            entity.pickupPatience = 28;
            entity.reward = 70;
            entity.pickupTag = '挂车头 · 普通顺路';
          }
          entity.targetRouteColor = 'green';
        } else {
          entity.targetParcelName = '加急件';
          entity.targetRouteColor = 'yellow';
        }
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

  /** Spawns one delivery gate (or paired temporary pickup gate) in a side lane. */
  private spawnGate(lane: number, order: GateOrderInfo): void {
    const entity = this.entityPool.acquire();
    entity.lane = lane;
    entity.y = this.horizonY + 8;
    entity.cleared = false;
    entity.grazed = false;
    entity.scaredOffset = 0;
    entity.kind = 'zone';
    entity.zoneType = order.gateKind === 'pickup' ? 'pickup_point' : 'delivery_zone';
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
    entity.urgency = order.urgency ?? 'normal';
    entity.timeoutPenalty = order.timeoutPenalty ?? 0;
    entity.shapeTag = order.shapeTag;
    entity.shapeKind = order.shapeKind;
    if (order.gateKind === 'pickup') {
      entity.mountTarget = order.mountTarget ?? 'front_hook';
      entity.pickupTag = order.pickupTag ?? '临时揽件 · 自由选择';
      entity.pickupWeight = order.pickupWeight ?? 0.7;
      entity.pickupW = order.pickupW ?? 1;
      entity.pickupH = order.pickupH ?? 1;
    } else {
      entity.mountTarget = undefined;
      entity.pickupTag = undefined;
      entity.pickupWeight = undefined;
      entity.pickupW = undefined;
      entity.pickupH = undefined;
    }
  }

  /**
   * Route choice: two doors appear side by side (left / right lane).
   * Driving through one delivers that customer (or picks up a paired temp order); the middle lane skips both.
   */
  private spawnGatePair(forcePair: boolean = false): void {
    if (!this.getGateOrders) {
      this.spawnRoadEntity(this.horizonY + 8, 'zone');
      return;
    }
    // One route choice at a time: never let a second pair spawn behind the first,
    // otherwise the banner would describe doors that are off-screen while older doors pass by.
    if (this.hasActiveGate()) {
      this.spawnTimer = 0.6;
      return;
    }

    // Hide the distance until the player reaches that part of the route.
    if (this.getGateReady && !this.getGateReady()) {
      this.spawnTimer = 0.3;
      return;
    }

    const effectiveMode = forcePair ? 'pair' : this.gateMode;
    const orderLimit = effectiveMode === 'pair' ? 2 : 1;
    const orders = this.getGateOrders(orderLimit);
    if (orders.length === 0) {
      this.gateBanner = null;
      return;
    }

    if (effectiveMode === 'center') {
      this.spawnGate(1, orders[0]);
      this.gateBanner = null;
      return;
    }

    const toBannerSide = (lane: number, order: GateOrderInfo): GateBannerSide => ({
      lane,
      orderId: order.orderId,
      label: order.destLabel,
      customerName: order.customerName,
      door: order.door,
      parcelName: order.parcelName,
      reward: order.reward,
      urgency: order.urgency,
      timeoutPenalty: order.timeoutPenalty,
      shapeTag: order.shapeTag,
      shapeKind: order.shapeKind,
      gateKind: order.gateKind,
      isMandatory: order.isMandatory,
    });

    if (effectiveMode === 'single') {
      const order = orders[0];
      const lane = order.plannedLane !== undefined ? order.plannedLane : Math.random() < 0.5 ? 0 : 2;
      this.spawnGate(lane, order);
      const side = toBannerSide(lane, order);
      this.gateBanner = { left: lane === 0 ? side : null, right: lane === 2 ? side : null, timer: 6.0 };
      return;
    }

    if (orders.length >= 2) {
      let leftOrder = orders[0];
      let rightOrder = orders[1];
      if (orders[0].plannedLane === 2 && orders[1].plannedLane !== 2) {
        leftOrder = orders[1];
        rightOrder = orders[0];
      } else if (orders[1].plannedLane === 0 && orders[0].plannedLane !== 0) {
        leftOrder = orders[1];
        rightOrder = orders[0];
      } else if (orders[0].plannedLane === undefined && orders[1].plannedLane === undefined && Math.random() < 0.5) {
        leftOrder = orders[1];
        rightOrder = orders[0];
      }
      const [a, b] = [leftOrder, rightOrder];
      this.spawnGate(0, a);
      this.spawnGate(2, b);
      this.gateBanner = {
        left: toBannerSide(0, a),
        right: toBannerSide(2, b),
        timer: 6.0,
      };
    } else {
      const order = orders[0];
      const lane = order.plannedLane !== undefined ? order.plannedLane : Math.random() < 0.5 ? 0 : 2;
      this.spawnGate(lane, order);
      const side = toBannerSide(lane, order);
      this.gateBanner = { left: lane === 0 ? side : null, right: lane === 2 ? side : null, timer: 6.0 };
    }
  }

  /** Returns true if any un-cleared gate door is currently on the street. */
  public hasActiveGate(): boolean {
    let active = false;
    this.entityPool.forEachActive((ent) => {
      if (ent.gate && !ent.cleared) active = true;
    });
    return active;
  }

  /** Clears all active gate doors and banner (used on revive before spawning a fresh pair). */
  public clearActiveGates(): void {
    this.entityPool.forEachActive((ent) => {
      if (ent.gate) ent.cleared = true;
    });
    this.gateBanner = null;
  }

  /** Clears the opposite paired gate door when the player commits to one side of a pair gate, returning its orderId if it was a delivery gate. */
  public clearSiblingGate(chosen: RoadEntity): string | null {
    const ws = viewportAdapter.worldScale;
    let deferredOrderId: string | null = null;
    this.entityPool.forEachActive((ent) => {
      if (ent !== chosen && ent.gate && !ent.cleared && Math.abs(ent.y - chosen.y) < 70 * ws) {
        ent.cleared = true;
        if (ent.zoneType === 'delivery_zone' && ent.targetOrderId) {
          deferredOrderId = ent.targetOrderId;
        }
      }
    });
    return deferredOrderId;
  }

  /** Silently clears the unchosen sibling of a dual-lane roadside pickup pair. */
  public clearSiblingPickup(chosen: RoadEntity): void {
    const ws = viewportAdapter.worldScale;
    this.entityPool.forEachActive((ent) => {
      if (
        ent !== chosen &&
        !ent.gate &&
        ent.kind === 'zone' &&
        ent.zoneType === 'pickup_point' &&
        !ent.cleared &&
        Math.abs(ent.y - chosen.y) < 70 * ws
      ) {
        ent.cleared = true;
      }
    });
  }

  /** Keeps the automatic gate spawn timer at or above minSec (used during controlled revive waves). */
  public holdGateSpawnTimer(minSec: number): void {
    this.spawnTimer = Math.max(this.spawnTimer, minSec);
  }

  /** Called by GameCore after a delivery: clears the choice banner and gives the doorstep beat air. */
  public notifyDelivered(): void {
    this.gateBanner = null;
    this.spawnTimer = Math.max(this.spawnTimer, 3.2 * this.gateGapScale);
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

  /** Spawns the next gate pair immediately if ready and resets spawnTimer. */
  public triggerGatePairNow(forcePair: boolean = false): boolean {
    if (this.hasActiveGate()) return false;
    this.spawnGatePair(forcePair);
    if (this.gateBanner) {
      this.spawnTimer = PHASE_CONFIGS.phase1.spawnInterval * 2.2 * this.gateGapScale;
      return true;
    }
    return false;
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
  public syncPlayerLane(targetLaneIndex: number, interpolatedLaneIndex: number, laneVelocity: number, dt: number = 0.016): void {
    this.targetLane = Math.max(0, Math.min(2, targetLaneIndex));
    this.renderLaneX = this.getLaneCenterX(interpolatedLaneIndex, this.playerY);
    const targetLean = Math.max(-0.28, Math.min(0.28, laneVelocity * 0.045));
    // Damped smoothing prevents visual snapping when transition ends, giving natural motorcycle lean inertia
    const lerpSpeed = Math.min(1.0, dt * 14);
    this.leanAngle += (targetLean - this.leanAngle) * lerpSpeed;
  }

  public syncCargoSway(offset: number, velocity: number): void {
    this.swayOffset = offset;
    this.swayVel = velocity;
  }

  /**
   * Subtle camera follow counter-pan so the protagonist stays anchored near the horizontal visual center.
   */
  public getCameraOffsetX(): number {
    return (this.roadWidth * 0.5 - this.renderLaneX) * 0.28;
  }

  public getPlayerScreenY(): number {
    return this.playerY;
  }

  public getEntityScreenCenter(ent: RoadEntity): { x: number; y: number } {
    const ws = viewportAdapter.worldScale;
    return {
      x: this.getLaneCenterX(ent.lane, ent.y) + ent.scaredOffset * 48 * ws,
      y: ent.y,
    };
  }

  /**
   * Computes perspective-accurate axis-aligned bounding box (AABB) for the player vehicle.
   * Overhanging or wide parcels widen lateral collision susceptibility ("蹭车").
   */
  public getPlayerHitbox(hasLongWidthPenalty: boolean, hasOuterOverhang: boolean = false): BoundingBox {
    const ws = viewportAdapter.worldScale;
    const baseW = hasOuterOverhang && hasLongWidthPenalty ? 60 : hasOuterOverhang ? 57 : hasLongWidthPenalty ? 52 : 38;
    const w = baseW * ws;
    const h = 44 * ws;
    return {
      x: this.renderLaneX - w * 0.5,
      y: this.playerY - h * 0.45,
      width: w,
      height: h,
    };
  }

  /**
   * Computes perspective-scaled axis-aligned bounding box (AABB) for a spawned road obstacle or zone.
   */
  public getEntityHitbox(ent: RoadEntity): BoundingBox {
    const spanY = Math.max(1, this.roadHeight - this.horizonY);
    const t = Math.max(0.15, Math.min(1.15, (ent.y - this.horizonY) / spanY));
    const ws = viewportAdapter.worldScale;
    const scale = (0.34 + 0.78 * t) * ws;
    const cx = this.getLaneCenterX(ent.lane, ent.y) + ent.scaredOffset * 48 * ws;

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
    const ws = viewportAdapter.worldScale;
    this.hitstopTimer = isSoftBump ? 0 : 0.048;
    this.shakeMag = (isSoftBump ? 2.2 : 9.5) * ws;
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
        ent.y > this.horizonY + 20 &&
        ent.y < this.playerY + 10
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
    const ws = viewportAdapter.worldScale;
    for (let i = 0; i < count; i++) {
      const p = this.particlePool.acquire();
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const spd = (45 + Math.random() * 95) * ws;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd - 35 * ws;
      p.size = (3 + Math.random() * 3.5) * ws;
      p.color = color;
      p.maxLife = 0.45 + Math.random() * 0.25;
      p.life = p.maxLife;
    }
  }

  public spawnText(text: string, x: number, y: number, color: string, scale: number = 1): void {
    const ws = viewportAdapter.worldScale;
    const ft = this.textPool.acquire();
    ft.text = text;
    ft.x = x;
    ft.y = y;
    ft.vy = -42 * ws;
    ft.color = color;
    ft.maxLife = 0.95;
    ft.life = ft.maxLife;
    ft.scale = scale * ws;
  }

  public update(
    dt: number,
    phase: DistrictPhase,
    weather: WeatherType,
    vehicleSpeedMult: number,
    isFullLoad: boolean,
    hasLongWidthPenalty: boolean,
    districtSpeedScale: number = 1.0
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
    const gustPulse = Math.max(0, Math.sin(this.elapsedTime * 1.35));
    const weatherDrag =
      weather === 'sandstorm'
        ? 0.84 - gustPulse * 0.04
        : weather === 'snowy'
        ? 0.87 - gustPulse * 0.02
        : weather === 'gale'
        ? 0.89 - gustPulse * 0.025
        : weather === 'rainy'
        ? 0.91
        : weather === 'rush_hour'
        ? 0.97
        : 1.0;
    const boostDrag =
      weather === 'sandstorm'
        ? 0.90
        : weather === 'snowy'
        ? 0.93
        : weather === 'gale'
        ? 0.94
        : weather === 'rainy'
        ? 0.96
        : 1.0;
    const brakeDrag =
      weather === 'rainy'
        ? 1.12
        : weather === 'snowy'
        ? 1.06
        : weather === 'sandstorm'
        ? 0.92
        : weather === 'gale'
        ? 0.95
        : 1.0;

    let targetSpeed = cfg.cruiseSpeed * districtSpeedScale * vehicleSpeedMult * fullMult * weatherDrag;
    if (this.isAccelerating) {
      targetSpeed = cfg.boostSpeed * districtSpeedScale * vehicleSpeedMult * fullMult * boostDrag;
    } else if (this.isBraking) {
      targetSpeed = cfg.brakeSpeed * districtSpeedScale * vehicleSpeedMult * brakeDrag;
    }

    const traction = WEATHER_MODIFIERS[weather].traction;
    const gripFactor = 0.35 + 0.65 * traction;
    const effectiveGrip =
      this.isBraking && (weather === 'rainy' || weather === 'snowy') ? gripFactor * 0.56 : gripFactor;
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 8 * effectiveGrip);
    this.trackScrollY += this.speed * dt * 1.45;

    // Spawn a route-choice gate pair (two doors, or one when only one order is left).
    this.spawnTimer -= dt * (this.speed / cfg.cruiseSpeed);
    if (this.spawnTimer <= 0) {
      this.spawnTimer = cfg.spawnInterval * (2.1 + Math.random() * 0.75) * this.gateGapScale;
      this.spawnGatePair();
    }

    // Spawn roadside temporary pickup point ('pickup_point') for Level 3+ composite route decisions
    if (this.pickupSpawnInterval > 0) {
      this.pickupSpawnTimer -= dt * (this.speed / cfg.cruiseSpeed);
      if (this.pickupSpawnTimer <= 0) {
        let hasActivePickup = false;
        let hasTopGate = false;
        this.entityPool.forEachActive((ent) => {
          if (ent.kind === 'zone' && ent.zoneType === 'pickup_point' && !ent.cleared) hasActivePickup = true;
          if (ent.gate && ent.y < this.horizonY + 95) hasTopGate = true;
        });
        if (!hasActivePickup && !hasTopGate) {
          const canSpawnOffer = !this.getRoadPickupOffer || this.getRoadPickupOffer() !== null;
          if (canSpawnOffer) {
            const rng = this.pickupRng ?? Math.random;
            const wantDual = this.pickupDualChance > 0 && rng() < this.pickupDualChance;
            if (wantDual) {
              // Dual-choice roadside pickup wave: left vs right lane (player picks one)
              this.spawnRoadEntity(this.horizonY + 8, 'zone', 'pickup_point', 0);
              this.spawnRoadEntity(this.horizonY + 8, 'zone', 'pickup_point', 2);
            } else {
              const laneChoices = [0, 1, 2];
              const lane = laneChoices[Math.floor(rng() * laneChoices.length)];
              this.spawnRoadEntity(this.horizonY + 8, 'zone', 'pickup_point', lane);
            }
            this.pickupSpawnTimer = this.pickupSpawnInterval * (0.88 + rng() * 0.28);
          } else {
            this.pickupSpawnTimer = 1.4;
          }
        } else {
          this.pickupSpawnTimer = 0.85;
        }
      }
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
    const spanY = Math.max(1, this.roadHeight - this.horizonY);
    this.entityPool.forEachActive((ent) => {
      // Perspective acceleration: entities appear slower far away and move faster near camera
      const depthFactor = 0.48 + 1.15 * Math.max(0, (ent.y - this.horizonY) / spanY);
      const relSpeed = ent.kind === 'hazard' && ent.hazardType === 'slow_cart' ? this.speed * 0.72 : this.speed;
      ent.y += relSpeed * depthFactor * dt;

      if (ent.scaredOffset !== 0) {
        ent.scaredOffset += Math.sign(ent.scaredOffset) * dt * 2.5;
      }

      if (ent.y > this.roadHeight + 55) {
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
    const ws = viewportAdapter.worldScale;

    ctx.save();
    if (!skipTrackLayer && this.shakeMag > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.shakeMag, (Math.random() - 0.5) * this.shakeMag);
    }

    if (!skipTrackLayer) {
      // 1. Warm Sky & Golden Vanishing Sun
      const skyGrad = ctx.createLinearGradient(0, 0, 0, this.horizonY + 30 * ws);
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
      ctx.fillRect(0, 0, this.roadWidth, this.horizonY + 30 * ws);

      // Distant arch / pagoda silhouette
      const cx = this.roadWidth * 0.5;
      ctx.fillStyle = isNight ? 'rgba(70, 50, 100, 0.6)' : 'rgba(204, 174, 134, 0.55)';
      ctx.fillRect(cx - 31.5 * ws, this.horizonY - 46 * ws, 63 * ws, 48 * ws);
      ctx.beginPath();
      ctx.moveTo(cx - 41.5 * ws, this.horizonY - 42 * ws);
      ctx.lineTo(cx, this.horizonY - 64 * ws);
      ctx.lineTo(cx + 41.5 * ws, this.horizonY - 42 * ws);
      ctx.closePath();
      ctx.fill();

      // 2. Desaturated Textured Road Surface & High-Contrast Stylized Lane Markings
      spriteManager.drawRoadSurface(ctx, this.horizonY, this.roadHeight, this.trackScrollY, phase, this.roadWidth);
      spriteManager.drawStylizedLaneMarkings(ctx, this.horizonY, this.roadHeight, this.trackScrollY, phase, this.roadWidth);
    }

    // 3. Scrolling Flanking Chinese Shopfronts & Crimson Lanterns
    this.renderScrollingBuildings(ctx, isNight);

    // 4. Sort active zones by Y for proper painter's-algorithm depth overlap!
    const activeEntities: RoadEntity[] = [];
    this.entityPool.forEachActive((e) => activeEntities.push(e));
    activeEntities.sort((a, b) => a.y - b.y);

    const depthSplitY = this.playerY + 45 * ws;
    for (const ent of activeEntities) {
      if (ent.y > depthSplitY) continue;
      this.renderEntity(ctx, ent);
    }

    if (obstacleLayerRenderer) {
      obstacleLayerRenderer.renderBehindPlayer(ctx, depthSplitY);
    }

    // 5. Render 2.5D Toon / Cel-Shaded Player Vehicle + Courier + Cargo Tower
    if (customPlayerRenderer) {
      customPlayerRenderer(ctx, { x: this.renderLaneX, y: this.playerY });
    } else {
      spriteManager.drawToonVehicle25D(ctx, {
        x: this.renderLaneX,
        y: this.playerY,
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
        scale: ws,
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
      ctx.lineWidth = Math.max(1, 1.4 * ws);
      for (let i = 0; i < 28; i++) {
        const rx = ((i * 73 * ws + this.elapsedTime * 140 * ws) % (this.roadWidth + 35 * ws)) - 20 * ws;
        const ry = ((i * 97 * ws + this.elapsedTime * 520 * ws) % (this.roadHeight + 25 * ws)) - 10 * ws;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 6 * ws, ry + 18 * ws);
        ctx.stroke();
      }
    }

    // 7. Pooled Burst Particles & Floating Texts
    this.particlePool.forEachActive((p) => {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1, ws);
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
      ctx.font = `bold ${Math.max(10, Math.round(14 * ft.scale))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = Math.max(2, 3.5 * ws);
      ctx.strokeStyle = INK;
      ResourceManager.drawStrokeText(ctx, ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ResourceManager.drawText(ctx, ft.text, ft.x, ft.y);
      ctx.restore();
    });

    // Hit flash vignette
    if (this.hitFlashTimer > 0) {
      ctx.fillStyle = `rgba(239, 68, 68, ${this.hitFlashTimer * 2.2})`;
      ctx.fillRect(-54 * ws, -12 * ws, this.roadWidth + 108 * ws, this.roadHeight + 24 * ws);
    }

    ctx.restore();
  }

  private renderScrollingBuildings(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const segLen = 175;
    const totalScroll = this.trackScrollY * 0.9;
    const offset = totalScroll % segLen;
    const ws = viewportAdapter.worldScale;
    const rb = viewportAdapter.worldRoadBounds(this.horizonY);
    const { topLeft, topRight, botLeft, botRight } = rb;
    const spanY = Math.max(1, this.roadHeight - this.horizonY);

    for (let i = -1; i < 4; i++) {
      const baseDist = i * segLen + offset;
      const t = Math.max(0, Math.min(1.2, baseDist / 550));
      const yBot = this.horizonY + t * t * spanY;
      const nextT = Math.max(0, Math.min(1.25, (baseDist + segLen * 0.72) / 550));
      const yTop = this.horizonY + nextT * nextT * spanY;

      if (yTop < this.horizonY + 12 * ws) continue;

      const u = (yBot - this.horizonY) / spanY;
      const roadLeftBot = topLeft + (botLeft - topLeft) * u;
      const roadRightBot = topRight + (botRight - topRight) * u;
      const bH = Math.max(26 * ws, (yTop - yBot) * 1.45);
      const bW = Math.max(18 * ws, roadLeftBot * 0.85);
      const bleed = 48 * ws;

      const wallColor = isNight ? (i % 2 === 0 ? '#4B3C5C' : '#3E334D') : i % 2 === 0 ? '#E8DAC6' : '#DFC7A9';
      const roofColor = isNight ? '#2D2F45' : '#535153';

      ctx.strokeStyle = spriteManager.inkColor;
      ctx.lineWidth = Math.max(1.4, 2.4 * ws);
      ctx.lineJoin = 'round';

      // Left Storefront Block (with outer camera-pan bleed)
      ctx.fillStyle = wallColor;
      ctx.fillRect(-bleed, yBot - bH, bW + bleed, bH);
      ctx.strokeRect(-bleed, yBot - bH, bW + bleed, bH);

      // Left Striped Awning
      ctx.fillStyle = i % 2 === 0 ? '#F97316' : '#EAB308';
      ctx.beginPath();
      ctx.moveTo(-bleed, yBot - bH * 0.42);
      ctx.lineTo(bW + 10 * ws, yBot - bH * 0.35);
      ctx.lineTo(bW + 4 * ws, yBot - bH * 0.25);
      ctx.lineTo(-bleed, yBot - bH * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Left Tiled Roof Eave
      ctx.fillStyle = roofColor;
      ctx.fillRect(-bleed, yBot - bH - 10 * ws, bW + bleed + 8 * ws, 12 * ws);
      ctx.strokeRect(-bleed, yBot - bH - 10 * ws, bW + bleed + 8 * ws, 12 * ws);

      // Right Storefront Block (with outer camera-pan bleed)
      const rStart = Math.max(roadRightBot + 6 * ws, this.roadWidth - bW);
      const rWidth = this.roadWidth - rStart;
      ctx.fillStyle = wallColor;
      ctx.fillRect(rStart, yBot - bH, rWidth + bleed, bH);
      ctx.strokeRect(rStart, yBot - bH, rWidth + bleed, bH);

      ctx.fillStyle = roofColor;
      ctx.fillRect(rStart - 8 * ws, yBot - bH - 10 * ws, rWidth + bleed + 8 * ws, 12 * ws);
      ctx.strokeRect(rStart - 8 * ws, yBot - bH - 10 * ws, rWidth + bleed + 8 * ws, 12 * ws);

      // Lantern hanging off eave
      if (t > 0.18 && t < 0.95) {
        ResourceManager.drawLantern(ctx, bW + 4 * ws, yBot - bH + 14 * ws, Math.max(4, 9 * t * ws), isNight);
        ResourceManager.drawLantern(ctx, rStart - 4 * ws, yBot - bH + 14 * ws, Math.max(4, 9 * t * ws), isNight);
      }
    }
  }

  private renderEntity(ctx: CanvasRenderingContext2D, ent: RoadEntity): void {
    const spanY = Math.max(1, this.roadHeight - this.horizonY);
    const t = Math.max(0.15, Math.min(1.15, (ent.y - this.horizonY) / spanY));
    const ws = viewportAdapter.worldScale;
    const scale = (0.34 + 0.78 * t) * ws;
    const baseX = this.getLaneCenterX(ent.lane, ent.y) + ent.scaredOffset * 48 * ws;

    ctx.save();
    ctx.translate(baseX, ent.y);
    ctx.scale(scale, scale);

    if (ent.kind === 'zone') {
      const isDelivery = ent.zoneType === 'delivery_zone';
      const glowPulse = 0.75 + Math.sin(this.elapsedTime * 7) * 0.25;

      // Action channel first (接 = cyan, 送 = route colour), so the two never collide.
      let routeBorder = isDelivery ? '#4ADE80' : '#22D3EE';
      let routeGlow = isDelivery ? `rgba(34, 197, 94, ${0.32 * glowPulse})` : `rgba(34, 211, 238, ${0.34 * glowPulse})`;
      let routeBadge = isDelivery ? '[送达]' : '[揽件]';
      let routeTitleColor = isDelivery ? '#15803D' : '#0E7490';

      if (isDelivery) {
        if (ent.urgency === 'express') {
          const urgentPulse = 0.7 + Math.sin(this.elapsedTime * 12) * 0.3;
          routeBorder = '#EF4444';
          routeGlow = `rgba(239, 68, 68, ${0.46 * urgentPulse})`;
          routeBadge = '[⚡加急送达]';
          routeTitleColor = '#DC2626';
        } else if (ent.urgency === 'priority') {
          routeBorder = '#3B82F6';
          routeGlow = `rgba(59, 130, 246, ${0.42 * glowPulse})`;
          routeBadge = '[★优先送达]';
          routeTitleColor = '#2563EB';
        } else if (ent.targetRouteColor === 'red') {
          routeBorder = '#F87171';
          routeGlow = `rgba(239, 68, 68, ${0.35 * glowPulse})`;
          routeBadge = '[送达·红线]';
          routeTitleColor = '#DC2626';
        } else if (ent.targetRouteColor === 'blue') {
          routeBorder = '#38BDF8';
          routeGlow = `rgba(56, 189, 248, ${0.35 * glowPulse})`;
          routeBadge = '[送达·蓝线]';
          routeTitleColor = '#0284C7';
        } else if (ent.targetRouteColor === 'green') {
          routeBorder = '#4ADE80';
          routeGlow = `rgba(74, 222, 128, ${0.35 * glowPulse})`;
          routeBadge = '[送达·绿线]';
          routeTitleColor = '#15803D';
        } else {
          routeBorder = '#4ADE80';
          routeGlow = `rgba(74, 222, 128, ${0.35 * glowPulse})`;
          routeBadge = '[送达·顺路]';
          routeTitleColor = '#15803D';
        }
      } else if (ent.urgency === 'express') {
        const urgentPulse = 0.7 + Math.sin(this.elapsedTime * 12) * 0.3;
        routeBorder = '#EF4444';
        routeGlow = `rgba(239, 68, 68, ${0.42 * urgentPulse})`;
        routeBadge = '[⚡特急揽件]';
        routeTitleColor = '#DC2626';
      } else if (ent.urgency === 'priority') {
        routeBorder = '#F59E0B';
        routeGlow = `rgba(245, 158, 11, ${0.38 * glowPulse})`;
        routeBadge = '[★加急揽件]';
        routeTitleColor = '#B45309';
      } else {
        routeBorder = '#22D3EE';
        routeGlow = `rgba(34, 211, 238, ${0.34 * glowPulse})`;
        routeBadge = '[普通揽件]';
        routeTitleColor = '#0E7490';
      }

      // 1. Perspective Landing Pad
      ctx.save();
      ctx.fillStyle = routeGlow;
      ctx.strokeStyle = routeBorder;
      ctx.lineWidth = ent.urgency === 'express' ? 4.0 : 3.2;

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
        if (ent.urgency === 'express' || ent.urgency === 'priority') {
          // Urgent crown pill above gate landing pad
          ctx.fillStyle = ent.urgency === 'express' ? '#DC2626' : '#D97706';
          ctx.strokeStyle = '#FFFDF5';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.roundRect(-38, -48, 76, 17, 8.5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 9.5px "PingFang SC", "Microsoft YaHei", sans-serif';
          const secLeft = ent.patienceSec !== undefined ? `${ent.patienceSec}s` : '';
          ResourceManager.drawText(ctx, 
            `${ent.urgency === 'express' ? '⚡加急' : '★优先'} ${secLeft}`,
            0,
            -36.5
          );
        }
        // Gate sign: destination + door number (who & where), readable as you approach.
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ResourceManager.drawText(ctx, `送 → ${ent.destLabel || ent.customerName || '终点'}`, 0, -4);
        ctx.fillStyle = ent.urgency === 'express' ? '#FEE2E2' : '#FEF08A';
        ctx.font = 'bold 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ResourceManager.drawText(ctx, 
          ent.reward ? `${ent.door || '送达'} · ¥${ent.reward}` : ent.door || '收件地址',
          0,
          13
        );
        if (ent.shapeTag) {
          const isReward = ent.shapeKind === 'high_reward';
          const isBalance = ent.shapeKind === 'rebalance';
          ctx.fillStyle = isReward ? '#FEF3C7' : isBalance ? '#DCFCE7' : '#DBEAFE';
          ctx.strokeStyle = isReward ? '#D97706' : isBalance ? '#16A34A' : '#2563EB';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.roundRect(-40, 21, 80, 15, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isReward ? '#92400E' : isBalance ? '#166534' : '#1E40AF';
          ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
          ResourceManager.drawText(ctx, ent.shapeTag, 0, 29, 74);
        }
      } else if (isDelivery) {
        const pName = ent.targetParcelName || '加急包裹';
        ResourceManager.drawText(ctx, `${routeBadge} ${pName}`, 0, -4);
        ctx.fillStyle = '#FEF08A';
        ctx.font = 'bold 10px sans-serif';
        ResourceManager.drawText(ctx, `收件: ${ent.customerName || '街坊'}`, 0, 14);
      } else {
        const pReward = ent.reward ?? 70;
        const pName = ent.targetParcelName || '顺路单';
        const pPrefix =
          ent.urgency === 'express' ? '⚡特急' : ent.urgency === 'priority' ? '★加急' : '普通';
        ResourceManager.drawText(ctx, `[${pPrefix}] ${pName} +¥${pReward}`, 0, -4);
        ctx.fillStyle =
          ent.urgency === 'express'
            ? '#FEE2E2'
            : ent.urgency === 'priority'
              ? '#FEF08A'
              : '#CFFAFE';
        ctx.font = 'bold 10px sans-serif';
        ResourceManager.drawText(ctx, ent.pickupTag || '挂车头 · 前方送达', 0, 14);
      }

      // 2. 3D Floating Parcel Icon Hovering Above Zone
      const bob = Math.sin(this.elapsedTime * 6.5) * 4;
      const iconY = -62 + bob;
      const pName = ent.targetParcelName || '';
      const pType = ent.targetParcelType;

      ctx.save();
      ctx.translate(0, iconY);
      if (!isDelivery) {
        // 揽件：向下的抓取箭头 + 小包裹（与送达的门/旗图标区分）
        ctx.strokeStyle = '#22D3EE';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-9, -22);
        ctx.lineTo(0, -13);
        ctx.lineTo(9, -22);
        ctx.moveTo(-9, -13);
        ctx.lineTo(0, -4);
        ctx.lineTo(9, -13);
        ctx.stroke();
        ctx.fillStyle = '#EAB308';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-11, 2, 22, 16, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-5, 7, 10, 6);
      } else if (pType === 'fragile' || pName.includes('蛋糕')) {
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
        // Ice cooler container with vector frost crystal
        ctx.fillStyle = '#5DAEE8';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-14, -10, 28, 20, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#BFE4FA';
        ctx.fillRect(-12, -8, 24, 5);
        ctx.strokeStyle = '#FFFDF5';
        ctx.lineWidth = 1.8;
        for (let k = 0; k < 3; k++) {
          const ang = (k * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * -5, 2 + Math.sin(ang) * -5);
          ctx.lineTo(Math.cos(ang) * 5, 2 + Math.sin(ang) * 5);
          ctx.stroke();
        }
      } else if (pType === 'fan' || pName.includes('风扇') || pName.includes('炸锅') || pName.includes('家电')) {
        // Cel-shaded Floor Fan appliance carton
        ctx.fillStyle = '#CBD5E1';
        ctx.strokeStyle = '#3A2111';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-13, -11, 26, 22, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(-11, -9, 22, 4);
        ctx.fillStyle = '#BAE6FD';
        ctx.beginPath();
        ctx.arc(0, 2, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0284C7';
        for (let b = 0; b < 3; b++) {
          const a = (b * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.ellipse(Math.cos(a) * 2.8, 2 + Math.sin(a) * 2.8, 2.5, 1.2, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.arc(0, 2, 1.8, 0, Math.PI * 2);
        ctx.fill();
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

      // 3. Street Landmark Prop & Waving Neighbor Character Beside Zone
      const sideDir = ent.lane === 0 ? -1 : 1;
      const sideX = sideDir * 56;
      const transient = getTransientContact(ent.customerId || '');
      if (isDelivery && ent.gate && ent.customerId && !transient) {
        this.drawNeighborLandmark25D(ctx, sideDir * 78, ent.customerId, ent.door);
      }
      if (transient) {
        ResourceManager.drawTransientCharacter(ctx, sideX, -2, transient, 0.95, this.elapsedTime);
      } else {
        ResourceManager.drawNeighborCharacter(
          ctx,
          sideX,
          -12,
          (ent.customerId || 'mask_girl') as NeighborId,
          0.95,
          true,
          this.elapsedTime
        );
      }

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
        ResourceManager.drawText(ctx, callout, sideX, -56);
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
          ResourceManager.drawStrokeText(ctx, '减速带', 0, -14);
          ResourceManager.drawText(ctx, '减速带', 0, -14);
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
          ResourceManager.drawNeighborCharacter(ctx, 0, -6 + walkBob, 'grandpa', 1.05, false, this.elapsedTime, ent.cleared ? 'wave' : 'walk');
          if (!ent.cleared) {
            spriteManager.drawCelPanel(ctx, -22, -56, 44, 18, 9, '#FFFFFF', '#F3E8D6', 2.2);
            ctx.fillStyle = '#DC2626';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ResourceManager.drawText(ctx, '鸣笛让路', 0, -44);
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

  /**
   * Renders a distinct 2.5D curb landmark & doorplate plaque beside gated delivery doors
   * so players recognize regular customers' shops/apartments on sight by Run 3.
   */
  private drawNeighborLandmark25D(
    ctx: CanvasRenderingContext2D,
    lx: number,
    customerId: string,
    door?: string
  ): void {
    const nb = INITIAL_NEIGHBORS.find((n) => n.id === customerId);
    const ink = spriteManager.inkColor;
    const t = this.elapsedTime;
    ctx.save();
    ctx.translate(lx, -10);

    // Base curb post / shop facade frame
    ctx.fillStyle = 'rgba(42, 26, 16, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 20, 20, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    switch (customerId) {
      case 'cat_cafe': {
        // Warm cafe awning + 胖橘猫耳牌
        spriteManager.drawCelPanel(ctx, -18, -32, 36, 48, 6, '#FDE68A', '#D97706', 2);
        ctx.fillStyle = '#FB923C';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-12, -34);
        ctx.lineTo(-14, -44);
        ctx.lineTo(-4, -36);
        ctx.lineTo(4, -36);
        ctx.lineTo(14, -44);
        ctx.lineTo(12, -34);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, -25, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = ink;
        ctx.fillRect(-5, -27, 2.2, 2.2);
        ctx.fillRect(3, -27, 2.2, 2.2);
        ctx.fillStyle = '#EC4899';
        ctx.fillRect(-1.5, -23.5, 3, 2);
        break;
      }
      case 'auntie_lin': {
        // 蒸屉 stack + rising steam puffs
        spriteManager.drawCelPanel(ctx, -16, -8, 32, 24, 5, '#FEF3C7', '#D6B37C', 2);
        for (let tier = 0; tier < 3; tier++) {
          const sy = -12 - tier * 8;
          ctx.fillStyle = tier === 2 ? '#F59E0B' : '#E5C48D';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.roundRect(-14, sy, 28, 7.5, 3);
          ctx.fill();
          ctx.stroke();
        }
        for (let s = 0; s < 3; s++) {
          const rise = ((t * 1.6 + s * 0.35) % 1);
          ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * (1 - rise)})`;
          ctx.beginPath();
          ctx.arc(-6 + s * 6 + Math.sin(t * 4 + s) * 2, -30 - rise * 14, 3 + rise * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'programmer': {
        // Apartment 204 window + green glowing code screen
        spriteManager.drawCelPanel(ctx, -17, -34, 34, 50, 5, '#475569', '#1E293B', 2);
        ctx.fillStyle = '#0F172A';
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-12, -26, 24, 17, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#4ADE80';
        ctx.fillRect(-9, -22, 12, 2);
        ctx.fillRect(-9, -18, 17, 2);
        ctx.fillRect(-9, -14, 9, 2);
        break;
      }
      case 'mask_girl': {
        // Balcony railing + lush green potted plant
        spriteManager.drawCelPanel(ctx, -17, -28, 34, 44, 6, '#FCE7F3', '#F472B6', 2);
        ctx.fillStyle = '#EA580C';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-8, -6, 16, 12, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#22C55E';
        for (let l = -1; l <= 1; l++) {
          ctx.beginPath();
          ctx.ellipse(l * 6, -13 - Math.abs(l) * -2, 5, 8, l * 0.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        break;
      }
      case 'grandpa': {
        // 红柱凉亭 pillar + swaying bamboo birdcage
        ctx.fillStyle = '#DC2626';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2;
        ctx.fillRect(-15, -36, 7, 52);
        ctx.strokeRect(-15, -36, 7, 52);
        ctx.fillStyle = '#B45309';
        ctx.beginPath();
        ctx.moveTo(-20, -34);
        ctx.lineTo(0, -45);
        ctx.lineTo(20, -34);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        const swing = Math.sin(t * 2.8) * 0.14;
        ctx.save();
        ctx.translate(6, -34);
        ctx.rotate(swing);
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath();
        ctx.roundRect(-8, 6, 16, 17, 7);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'coach': {
        // Neon barbell gym sign ("铁馆")
        spriteManager.drawCelPanel(ctx, -17, -34, 34, 50, 5, '#334155', '#0F172A', 2);
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-12, -16);
        ctx.lineTo(12, -16);
        ctx.stroke();
        ctx.fillStyle = '#FB923C';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.6;
        ctx.fillRect(-14, -23, 5, 14);
        ctx.strokeRect(-14, -23, 5, 14);
        ctx.fillRect(9, -23, 5, 14);
        ctx.strokeRect(9, -23, 5, 14);
        break;
      }
      case 'skater_boy': {
        // Graffiti quarter-pipe ramp wedge + star decal
        ctx.fillStyle = '#38BDF8';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-18, 14);
        ctx.quadraticCurveTo(-4, 12, 16, -24);
        ctx.lineTo(18, 14);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.arc(6, -2, 5, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'office_lady': {
        // CBD Twin-tower glass entrance
        spriteManager.drawCelPanel(ctx, -18, -38, 16, 54, 4, '#BAE6FD', '#0284C7', 1.8);
        spriteManager.drawCelPanel(ctx, 2, -32, 16, 48, 4, '#E0F2FE', '#0369A1', 1.8);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.fillRect(-14, -30, 3, 28);
        ctx.fillRect(6, -25, 3, 24);
        break;
      }
    }

    // Crisp doorplate / landmark badge above prop
    const tagText = nb?.landmarkLabel || door || '驿站门口';
    const pw = Math.max(46, tagText.length * 8.2 + 12);
    spriteManager.drawCelPanel(ctx, -pw / 2, -55, pw, 15, 6, '#FFFBEB', '#D97706', 1.5);
    ctx.fillStyle = '#78350F';
    ctx.font = 'bold 8.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ResourceManager.drawText(ctx, tagText, 0, -47.2, pw - 6);

    ctx.restore();
  }
}
