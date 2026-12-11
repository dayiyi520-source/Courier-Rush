/**
 * Pure grid packing logic & solver for Courier Rush.
 * Handles placement validation, 90-degree rotation, same-color adjacency synergy,
 * 100% full-load detection, and smart auto-packing.
 */

import { MountSlotId, NeighborId, PARCEL_TEMPLATES, ParcelType, ParcelUrgency, RouteColor, parcelCanMount } from './GameConfig';

export interface ParcelInstance {
  id: string;
  type: ParcelType;
  name: string;
  colorCategory: RouteColor;
  w: number;
  h: number;
  baseFee: number;
  tip: number;
  freshTimer?: number;
  maxFreshTimer?: number;
  durability?: number;
  maxDurability?: number;
  widthPenalty?: number;
  /** Relative heft used by the cargo-tower physics. */
  weight?: number;
  /** Chosen drop-off neighbour (assigned on the pickup shelf). */
  destId?: NeighborId;
  /** True when this parcel is the neighbour's 心头好 (counts toward familiarity). */
  isSpecial?: boolean;
  specialNeighborId?: NeighborId;
  /** Urgency tier: normal, priority (★优先), or express (⚡加急). */
  urgency?: ParcelUrgency;
  /** Fine deducted if a priority/express customer times out before delivery. */
  timeoutPenalty?: number;
  /** Override patience seconds computed for priority/express parcels. */
  customPatience?: number;
  /** Cosmetic variant badge on the pickup card. */
  variantId?: string;
  variantEmoji?: string;
  variantAccent?: string;
  /** Horizontal offset on the side-view tower (in units, 0 = centred). */
  towerX?: number;
  /** Bottom height on the side-view tower (in units, 0 = platform). */
  towerY?: number;
  /** Which vehicle/rack mount slot carried this parcel (used for side-specific rendering). */
  mountKind?: MountSlotId;
  /** Specific mount slot instance id (e.g. bed_1 / bed_2 / side_left_1) for accurate lateral CoM. */
  mountSlotId?: string;
  /** Planned 1-based street delivery stop order assigned during Pickup (1 = earliest stop). */
  stopOrder?: number;
  /** 'route' = base route order (counts toward level completion); 'bonus' = extra recipient order (boosts earnings). */
  orderRole?: 'route' | 'bonus';
  /** Fixed non-codex recipient identity for 'bonus' extra-income parcels. */
  extraRecipientId?: string;
  extraRecipientName?: string;
  extraRecipientRole?: string;
  /** Daily Special Request Quest parcel unlocked by consecutive preference deliveries. */
  isSpecialQuest?: boolean;
  specialQuestNeighborId?: NeighborId;
  specialQuestTitle?: string;
  specialQuestRewardCoins?: number;
  rotated: boolean;
}

export interface ParcelMount {
  /** Unique slot instance id, e.g. front_hook_1 / bed_2. */
  slotId: string;
  kind: MountSlotId;
  parcel: ParcelInstance;
}

export interface PlacedParcel {
  parcel: ParcelInstance;
  /** Legacy grid coordinates (kept for the old grid helpers; unused in tower mode). */
  gx: number;
  gy: number;
  /** Side-view tower: horizontal offset from centre, in units. */
  x?: number;
  /** Side-view tower: bottom height in units (0 = platform). */
  y?: number;
}

export interface TowerPlaceResult {
  fits: boolean;
  reason?: 'OUT_OF_WIDTH' | 'OUT_OF_HEIGHT' | 'UNSUPPORTED_OVERHANG' | 'OUT_OF_BOUNDS' | 'INVALID_DIMENSIONS';
  supportQuality?: 'flat' | 'cantilever';
  occupiedCells?: { gx: number; gy: number }[];
}

export interface TowerSynergyConnection {
  aIdx: number;
  bIdx: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  color: RouteColor;
}

export interface ParcelMassProfile {
  /** Effective mass in kg-equivalent units. */
  mass: number;
  /** Internal horizontal CoM offset from parcel geometric center (tower grid units). */
  dx: number;
  /** Internal vertical CoM offset from parcel geometric center (tower grid units). */
  dy: number;
  /** Dynamic cornering slosh / inertia multiplier (liquids & tall items amplify whip). */
  sloshFactor: number;
  /** Compact weight class label shown on packing HUD. */
  weightLabel: string;
  /** Distinct CoM point marker color. */
  dotColor: string;
}

export interface RigPhysicsBalance {
  cargoMass: number;
  comX: number;
  comY: number;
  comNorm: number;
  heightNorm: number;
  inertiaFactor: number;
  /** Centrifugal rollover load when turning LEFT (pushes cargo RIGHT). >=0.88 = uncontrollable. */
  leftTurnLoad: number;
  /** Centrifugal rollover load when turning RIGHT (pushes cargo LEFT). >=0.88 = uncontrollable. */
  rightTurnLoad: number;
  peakTurnLoad: number;
  handlingScore: number;
  handlingTier: 'planted' | 'sluggish' | 'unstable' | 'uncontrollable';
  handlingLabel: string;
  /** Steady-state chassis roll angle in radians (- = lean left, + = lean right). */
  chassisTiltRad: number;
  /** Steady-state chassis roll angle in degrees (1 decimal place). */
  chassisTiltDeg: number;
  /** Left suspension strut compression factor (0 = unloaded, 1 = heavy, >1 = bottomed out). */
  leftSuspensionCompression: number;
  /** Right suspension strut compression factor (0 = unloaded, 1 = heavy, >1 = bottomed out). */
  rightSuspensionCompression: number;
  /** Structured warning severity for uneven-load handling difficulty feedback. */
  handlingWarningLevel: 'none' | 'mild' | 'high' | 'critical';
  /** Actionable warning copy explaining handling difficulty and counterweight advice. */
  handlingAdvice: string;
}

/**
 * Computes a parcel's true physical mass and internal center-of-mass point.
 * Heavy motors (fan) and acoustic bodies (long/guitar) have eccentric CoMs that
 * shift laterally when rotated, creating genuine balance & counterweight puzzles.
 */
export function getParcelMassProfile(parcel: ParcelInstance): ParcelMassProfile {
  const baseWeight = Math.max(0.4, parcel.weight ?? PARCEL_TEMPLATES[parcel.type]?.weight ?? 1);
  switch (parcel.type) {
    case 'fan': {
      // Heavy motor base: low when upright, pulls strongly to left side when rotated sideways
      const fx = parcel.rotated ? -0.22 : 0;
      const fy = parcel.rotated ? 0 : -0.22;
      return {
        mass: Math.max(2.6, baseWeight),
        dx: fx * parcel.w,
        dy: fy * parcel.h,
        sloshFactor: 1.08,
        weightLabel: '重',
        dotColor: '#DC2626',
      };
    }
    case 'long': {
      // Guitar / long parcel: weighted body at one end; lying flat creates eccentric leverage
      const fx = parcel.rotated ? 0.24 : 0;
      const fy = parcel.rotated ? 0 : -0.24;
      return {
        mass: Math.max(1.35, baseWeight),
        dx: fx * parcel.w,
        dy: fy * parcel.h,
        sloshFactor: 1.14,
        weightLabel: '偏',
        dotColor: '#D97706',
      };
    }
    case 'fragile':
      return {
        mass: Math.max(1.6, baseWeight),
        dx: 0,
        dy: 0.14 * parcel.h,
        sloshFactor: 1.12,
        weightLabel: '高',
        dotColor: '#E11D48',
      };
    case 'fresh':
      return {
        mass: Math.max(1.05, baseWeight),
        dx: 0,
        dy: -0.10 * parcel.h,
        sloshFactor: 1.28,
        weightLabel: '液',
        dotColor: '#0284C7',
      };
    default:
      return {
        mass: baseWeight,
        dx: 0,
        dy: 0,
        sloshFactor: 1.0,
        weightLabel: '轻',
        dotColor: '#16A34A',
      };
  }
}

/**
 * Pure 2D physics solver computing composite CoM, rotational inertia, and
 * left/right centrifugal cornering balance for both Packing preview and live Driving.
 */
export function computeRigPhysicsBalance(
  towerItems: { parcel: ParcelInstance; x: number; y: number }[],
  mounts: { parcel: ParcelInstance; kind: MountSlotId; slotId?: string }[],
  towerWidth: number,
  towerHeightLimit: number,
  chassisMass: number = 1.35,
  preview?: { parcel: ParcelInstance; x: number; y: number },
  strapBound: boolean = false
): RigPhysicsBalance {
  const halfW = Math.max(0.5, towerWidth / 2);
  let cargoMass = 0;
  let momentX = 0;
  let momentY = 0;
  let sloshWeightSum = 0;
  const points: { x: number; y: number; m: number }[] = [];

  const addTowerItem = (parcel: ParcelInstance, x: number, y: number) => {
    const prof = getParcelMassProfile(parcel);
    const px = x + prof.dx;
    const py = Math.max(0.15, y + parcel.h * 0.5 + prof.dy);
    const edgeOverhang = Math.max(0, Math.abs(x) + parcel.w * 0.5 - halfW);
    const overhangSloshBoost = edgeOverhang > 0.01 ? 1 + edgeOverhang * (strapBound ? 0.35 : 1.05) : 1;
    cargoMass += prof.mass;
    momentX += px * prof.mass;
    momentY += py * prof.mass;
    sloshWeightSum += prof.sloshFactor * overhangSloshBoost * prof.mass;
    points.push({ x: px, y: py, m: prof.mass });
  };

  for (const item of towerItems) {
    addTowerItem(item.parcel, item.x, item.y);
  }
  if (preview) {
    addTowerItem(preview.parcel, preview.x, preview.y);
  }

  const sideArm = halfW + 0.58;
  let bedFallbackIdx = 0;
  for (const m of mounts) {
    const prof = getParcelMassProfile(m.parcel);
    if (m.kind === 'side_left' || m.kind === 'side_right') {
      const effM = prof.mass * 0.78;
      const px = m.kind === 'side_left' ? -sideArm : sideArm;
      const py = 0.75;
      cargoMass += effM;
      momentX += px * effM;
      momentY += py * effM;
      sloshWeightSum += prof.sloshFactor * effM;
      points.push({ x: px, y: py, m: effM });
    } else if (m.kind === 'bed') {
      // Cargo bed pockets sit left (bed_1, bed_3) and right (bed_2, bed_4) of the rear axle:
      // balanced pairs cancel laterally and anchor low CoM; one-sided bed loads visibly tilt the chassis.
      let bedIdx = bedFallbackIdx++;
      if (m.slotId && m.slotId.startsWith('bed_')) {
        const parsed = parseInt(m.slotId.slice(4), 10);
        if (!Number.isNaN(parsed) && parsed >= 1) bedIdx = parsed - 1;
      }
      const isLeftBed = bedIdx % 2 === 0;
      const bedRow = Math.floor(bedIdx / 2);
      const bedArm = halfW * 0.68 + (bedRow > 0 ? 0.34 : 0);
      const px = isLeftBed ? -bedArm : bedArm;
      const effM = prof.mass * 0.88;
      const py = 0.26;
      cargoMass += effM;
      momentX += px * effM;
      momentY += py * effM;
      sloshWeightSum += 0.92 * effM;
      points.push({ x: px, y: py, m: effM });
    } else if (m.kind === 'front_hook') {
      const effM = prof.mass * 0.45;
      const py = 0.95;
      cargoMass += effM;
      momentY += py * effM;
      sloshWeightSum += 1.15 * effM;
      points.push({ x: 0, y: py, m: effM });
    }
  }

  if (cargoMass <= 0.001) {
    return {
      cargoMass: 0,
      comX: 0,
      comY: 0,
      comNorm: 0,
      heightNorm: 0,
      inertiaFactor: 1,
      leftTurnLoad: 0,
      rightTurnLoad: 0,
      peakTurnLoad: 0,
      handlingScore: 100,
      handlingTier: 'planted',
      handlingLabel: '空载待装',
      chassisTiltRad: 0,
      chassisTiltDeg: 0,
      leftSuspensionCompression: 0,
      rightSuspensionCompression: 0,
      handlingWarningLevel: 'none',
      handlingAdvice: '底盘水平·等待装车',
    };
  }

  const comX = momentX / cargoMass;
  const comY = momentY / cargoMass;
  const comNorm = Math.max(-1.35, Math.min(1.35, comX / halfW));
  const heightNorm = Math.max(0, Math.min(1.25, comY / Math.max(2.5, towerHeightLimit)));
  const sloshAvg = sloshWeightSum / cargoMass;

  // Rotational moment of inertia around deck pivot (0, 0)
  let inertiaSum = 0;
  for (const pt of points) {
    inertiaSum += pt.m * ((pt.x - comX) * (pt.x - comX) + pt.y * pt.y * 0.45);
  }
  const inertiaFactor = Math.max(0.85, Math.min(2.2, 0.85 + Math.sqrt(inertiaSum / Math.max(1, cargoMass)) * 0.36));

  // Vehicle + cargo combined rollover equilibrium under lateral cornering acceleration
  const totalMass = cargoMass + Math.max(0.8, chassisMass);
  const rigComX = momentX / totalMass;
  const rigComY = (momentY + chassisMass * 0.28) / totalMass;
  const trackHalf = Math.max(0.88, halfW * 0.82 + chassisMass * 0.14);

  // Measure whether heavy mass is stacked high vs anchored low on the deck
  let highHeavyExcess = 0;
  let lowHeavyBallast = 0;
  for (const item of towerItems) {
    const isTrueHeavy =
      item.parcel.type === 'fan' || (item.parcel.type !== 'fragile' && (item.parcel.weight ?? 1) >= 1.55);
    if (isTrueHeavy) {
      if (item.y >= 1.5) highHeavyExcess += (item.y - 0.5) * 0.16;
      else if (item.y <= 0.1) lowHeavyBallast += 0.12;
    }
  }

  const strapCentrifugalMult = strapBound ? 0.55 : 1.0;
  const strapBiasMult = strapBound ? 0.68 : 1.0;
  const baseVerticalMoment = Math.max(
    0.12,
    (0.23 * rigComY * Math.min(1.18, sloshAvg) * (0.88 + 0.12 * inertiaFactor) +
      highHeavyExcess -
      lowHeavyBallast) *
      strapCentrifugalMult
  );
  const staticBias =
    (rigComX * 1.15 + Math.sign(comNorm) * Math.max(0, Math.abs(comNorm) - 0.16) * 0.42 * trackHalf) *
    strapBiasMult;

  // Turning LEFT produces outward centrifugal force to the RIGHT (+x);
  // Turning RIGHT produces outward centrifugal force to the LEFT (-x).
  const leftTurnLoad = Math.max(0.05, (staticBias + baseVerticalMoment) / trackHalf);
  const rightTurnLoad = Math.max(0.05, (-staticBias + baseVerticalMoment) / trackHalf);
  const peakTurnLoad = Math.max(leftTurnLoad, rightTurnLoad);
  const asymmetry = Math.abs(leftTurnLoad - rightTurnLoad);

  const handlingScore = Math.round(
    Math.max(
      12,
      Math.min(
        100,
        100 - Math.max(0, peakTurnLoad - 0.24) * 82 - Math.max(0, asymmetry - 0.16) * 45
      )
    )
  );

  // Physical static chassis suspension roll angle from off-center gravitational torque
  // (amplified slightly by vertical CoM lever arm and damped by chassis suspension stiffness + bungee strap cinching).
  const stiffnessFactor = Math.max(0.95, 0.82 + chassisMass * 0.24);
  const rawRollTorque = (rigComX / trackHalf) * (0.9 + heightNorm * 0.42) + comNorm * 0.28;
  const chassisTiltRad = Math.max(
    -0.145,
    Math.min(0.145, ((rawRollTorque * 0.135) / stiffnessFactor) * (strapBound ? 0.62 : 1.0))
  );
  const chassisTiltDeg = Math.round(((chassisTiltRad * 180) / Math.PI) * 10) / 10;

  // Left/right shock absorber compression (0 = unloaded, 1 = heavy, >1 = overloaded bottom-out)
  const baseCompression = Math.min(0.85, (cargoMass / Math.max(1.2, chassisMass * 2.5)) * 0.65);
  const rollShift = (chassisTiltRad / 0.145) * 0.62;
  const leftSuspensionCompression = Math.max(0, Math.min(1.35, baseCompression - rollShift));
  const rightSuspensionCompression = Math.max(0, Math.min(1.35, baseCompression + rollShift));

  const effAbsCom = Math.abs(comNorm) * strapBiasMult;
  let handlingTier: RigPhysicsBalance['handlingTier'] = 'planted';
  let handlingWarningLevel: RigPhysicsBalance['handlingWarningLevel'] = 'none';
  let handlingLabel = strapBound ? '绑带加固·稳健好开' : '配重稳健·转向丝滑';
  let handlingAdvice = strapBound ? '防摔绑带已稳塔·可挡1次重撞' : '底盘平稳·转向轻松';
  if (peakTurnLoad >= 0.86 || effAbsCom >= 0.62) {
    handlingTier = 'uncontrollable';
    handlingWarningLevel = 'critical';
    handlingLabel =
      comNorm < -0.18
        ? '明显偏左·右转易侧倾'
        : comNorm > 0.18
          ? '明显偏右·左转易侧倾'
          : '上重下轻·急转易晃';
    handlingAdvice =
      comNorm < -0.18
        ? '底盘左倾明显，建议右侧补配重'
        : comNorm > 0.18
          ? '底盘右倾明显，建议左侧补配重'
          : '重件偏高，建议把重货垫到底层';
  } else if (peakTurnLoad >= 0.62 || effAbsCom >= 0.38 || highHeavyExcess >= 0.18) {
    handlingTier = 'unstable';
    handlingWarningLevel = 'high';
    handlingLabel =
      comNorm < -0.14
        ? '重心偏左·右转略甩'
        : comNorm > 0.14
          ? '重心偏右·左转略甩'
          : '塔身偏高·急弯需控速';
    handlingAdvice =
      comNorm < -0.14
        ? '左悬架受压，建议往右侧匀一匀'
        : comNorm > 0.14
          ? '右悬架受压，建议往左侧匀一匀'
          : '满载高塔过急弯前请提前减速';
  } else if (peakTurnLoad >= 0.44 || effAbsCom >= 0.22) {
    handlingTier = 'sluggish';
    handlingWarningLevel = 'mild';
    handlingLabel = strapBound
      ? '绑带稳塔·晃动大降'
      : comNorm < -0.1
        ? '略偏左·转向微沉'
        : comNorm > 0.1
          ? '略偏右·转向微沉'
          : '高塔满载·平稳可控';
    handlingAdvice = strapBound
      ? '已绑防摔带·晃动大降，过弯仍请控速'
      : comNorm < -0.1
        ? '底盘轻度左倾·右转略沉'
        : comNorm > 0.1
          ? '底盘轻度右倾·左转略沉'
          : '重心居中·过急弯稍微控速即可';
  }

  return {
    cargoMass,
    comX,
    comY,
    comNorm,
    heightNorm,
    inertiaFactor,
    leftTurnLoad,
    rightTurnLoad,
    peakTurnLoad,
    handlingScore,
    handlingTier,
    handlingLabel,
    chassisTiltRad,
    chassisTiltDeg,
    leftSuspensionCompression,
    rightSuspensionCompression,
    handlingWarningLevel,
    handlingAdvice,
  };
}

export interface PostStopEvolution {
  firstStopOrder: number;
  removedParcelIds: string[];
  remainingCount: number;
  beforeRig: RigPhysicsBalance;
  afterRig: RigPhysicsBalance;
  /** Settled vertical positions (in grid units) for remaining tower parcels after stop-1 removal. */
  settledYById: Record<string, number>;
  /** Remaining tower parcels that were resting on top of a stop-1 parcel and will drop/jolt on unload. */
  unsupportedAfterIds: string[];
  tiltDeltaDeg: number;
  handlingDelta: number;
  severity: 'danger' | 'warn' | 'steady';
  summary: string;
}

export interface TowerStrategyAnalysis {
  synergyConnections: TowerSynergyConnection[];
  synergyPairs: number;
  synergyParcelIds: string[];
  crushedFragileIds: string[];
  crushedFragileCount: number;
  protectedFragileCount: number;
  cantileverCount: number;
  cantileverParcelIds: string[];
  /** Parcels perched on upper layers with 0.5-unit outer overhang past the cargo deck edge. */
  outerOverhangCount: number;
  outerOverhangParcelIds: string[];
  buriedUrgentIds: string[];
  buriedUrgentOrderRanks: Record<string, number>;
  urgentTopBonus: boolean;
  /** Earlier-stop parcels physically buried beneath later-stop parcels (causes mid-run bottom-pull shake). */
  buriedStopOrderIds: string[];
  /** True when >=2 loaded parcels are layered cleanly for top-down delivery streak. */
  topDownOrderBonus: boolean;
  /** True when a fan parcel cools an adjacent/nearby fresh parcel (2x fresh timer). */
  fanColdChain: boolean;
  fanColdChainParcelIds: string[];
  /** True when heavy low-CoM / bed-ballasted setup enables smashing light obstacles. */
  heavyBulldozer: boolean;
  /** 🔗 同站联单: adjacent parcels addressed to the same recipient (no bottom-pull wobble + bundle tip bonus). */
  sameStopBundleLinks: { aId: string; bId: string; cx1: number; cy1: number; cx2: number; cy2: number }[];
  sameStopBundleParcelIds: string[];
  sameStopBundlePairs: number;
  /** 🛡 缓冲护脆: light/normal parcels placed beside or beneath fragile parcels absorb bump damage. */
  cushionFragile: boolean;
  cushionFragileParcelIds: string[];
  cushionPadParcelIds: string[];
  cushionLinks: { aId: string; bId: string; cx1: number; cy1: number; cx2: number; cy2: number }[];
  cushionShieldCharges: number;
  /** ⚖ 对称配平: balanced left-right load distribution across side rails, bed, or tower columns. */
  twinBalance: boolean;
  comNorm: number;
  verticalCoMRatio: number;
  heavyLowBonus: boolean;
  topHeavy: boolean;
  stabilityTier: 'steady' | 'caution' | 'danger';
  stabilityLabel: string;
  stabilityBonusRate: number;
}

export interface PackingStats {
  usedCells: number;
  totalCells: number;
  /** Area-based volume occupancy (sum of w*h / stage area). */
  loadRatio: number;
  /** Height-based occupancy kept for legacy displays. */
  fillRatio: number;
  /** Total grid units occupied across rack + mounts. */
  usedVolumeUnits?: number;
  /** Total rack area units (towerWidth * towerHeightLimit). */
  rackVolumeUnits?: number;
  /** Count of parcels loaded onto vehicle/rack mount slots. */
  mountCount?: number;
  isFull: boolean;
  synergyPairs: number;
  baseFreight: number;
  baseTip: number;
  synergyBonus: number;
  fullLoadBonus: number;
  totalEstimate: number;
  hasLongParcel: boolean;
  hasOuterOverhang?: boolean;
  crushedFragileCount?: number;
  stabilityTier?: 'steady' | 'caution' | 'danger';
  stabilityBonus?: number;
  heavyLowBonus?: boolean;
  topHeavy?: boolean;
}

export class PackingSystem {
  public cols: number = 2;
  public rows: number = 3;
  public tray: ParcelInstance[] = [];
  public placed: PlacedParcel[] = [];
  /** Parcels hanging off the frame (front hook / side / bed). They never count toward tower height. */
  public mounts: ParcelMount[] = [];
  public blockedCells: { gx: number; gy: number }[] = [];
  public selectedTrayIndex: number | null = null;
  public selectedPlacedIndex: number | null = null;
  public lastSynergyFlash: number = 0;

  /** Side-view tower capacity (Option A packing). */
  public towerWidth: number = 2;
  public towerHeightLimit: number = 5;
  /** Progressive synergy unlock stage (0: Lv.1-8 off; 1: Lv.9 bundle+color; 2: Lv.10 +cold+cushion; 3: Lv.11+ all). */
  public synergyStage: number = 3;

  public init(cols: number, rows: number, freshBonusSec: number, fragileExtraDurability: number): void {
    this.cols = cols;
    this.rows = rows;
    this.placed = [];
    this.tray = [];
    this.selectedTrayIndex = null;
    this.selectedPlacedIndex = null;
    this.lastSynergyFlash = 0;

    const colors: RouteColor[] = ['red', 'blue', 'green'];
    const totalCells = cols * rows;

    // Build an engaging, solvable mix of orders that creates real spatial trade-offs
    const poolTypes: ParcelType[] = [];
    if (totalCells >= 6) {
      poolTypes.push('fresh', 'fragile', 'long', 'normal', 'fresh', 'normal');
      if (totalCells >= 8) poolTypes.push('normal', 'fresh');
      if (totalCells >= 12) poolTypes.push('fragile', 'normal', 'long');
    }

    // Shuffle colors slightly while guaranteeing synergy opportunities
    const pickColor = (i: number): RouteColor => colors[(i + Math.floor(Math.random() * 2)) % colors.length];

    poolTypes.forEach((type, idx) => {
      const tpl = PARCEL_TEMPLATES[type];
      const freshMax = tpl.freshTimer ? tpl.freshTimer + freshBonusSec : undefined;
      const fragMax = tpl.durability ? tpl.durability + fragileExtraDurability : undefined;
      this.tray.push({
        id: `p_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        type,
        name: tpl.name,
        colorCategory: pickColor(idx),
        w: tpl.w,
        h: tpl.h,
        baseFee: tpl.baseFee,
        tip: tpl.tip,
        freshTimer: freshMax,
        maxFreshTimer: freshMax,
        durability: fragMax,
        maxDurability: fragMax,
        widthPenalty: tpl.widthPenalty,
        weight: tpl.weight ?? 1,
        urgency: 'normal',
        timeoutPenalty: 0,
        rotated: false,
      });
    });

    // Pre-place 1 small parcel or leave ready so player sees an inviting box immediately
    if (this.tray.length > 0) {
      this.selectedTrayIndex = 0;
    }
  }

  /**
   * Loads an explicit list of parcels (chosen on the pickup shelf) into the tray.
   * Unlike init(), it never generates extra parcels: the player owns this decision.
   */
  public loadParcels(
    parcels: ParcelInstance[],
    cols: number,
    rows: number,
    blockedCells: { gx: number; gy: number }[] = []
  ): void {
    this.cols = cols;
    this.rows = rows;
    this.placed = [];
    this.tray = parcels.map((p) => ({ ...p }));
    const seen = new Set<string>();
    this.blockedCells = [];
    for (const c of blockedCells) {
      if (c.gx >= 0 && c.gx < cols && c.gy >= 0 && c.gy < rows) {
        const key = `${c.gx},${c.gy}`;
        if (!seen.has(key)) {
          seen.add(key);
          this.blockedCells.push({ gx: c.gx, gy: c.gy });
        }
      }
    }
    this.selectedTrayIndex = this.tray.length > 0 ? 0 : null;
    this.selectedPlacedIndex = null;
    this.lastSynergyFlash = 0;
  }

  public isCellBlocked(gx: number, gy: number): boolean {
    return this.blockedCells.some((c) => c.gx === gx && c.gy === gy);
  }

  public getOccupiedGrid(ignorePlacedIndex: number = -1): (number | null)[][] {
    const grid: (number | null)[][] = Array.from({ length: this.rows }, () =>
      Array.from({ length: this.cols }, () => null)
    );
    for (const cell of this.blockedCells) {
      if (cell.gy >= 0 && cell.gy < this.rows && cell.gx >= 0 && cell.gx < this.cols) {
        grid[cell.gy][cell.gx] = -2;
      }
    }
    this.placed.forEach((item, idx) => {
      if (idx === ignorePlacedIndex) return;
      for (let dy = 0; dy < item.parcel.h; dy++) {
        for (let dx = 0; dx < item.parcel.w; dx++) {
          const x = item.gx + dx;
          const y = item.gy + dy;
          if (x >= 0 && x < this.cols && y >= 0 && y < this.rows) {
            grid[y][x] = idx;
          }
        }
      }
    });
    return grid;
  }

  public canPlace(w: number, h: number, gx: number, gy: number, ignorePlacedIndex: number = -1): boolean {
    if (gx < 0 || gy < 0 || gx + w > this.cols || gy + h > this.rows) {
      return false;
    }
    const grid = this.getOccupiedGrid(ignorePlacedIndex);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (grid[gy + dy][gx + dx] !== null) {
          return false;
        }
      }
    }
    return true;
  }

  public placeFromTray(trayIdx: number, gx: number, gy: number): boolean {
    const parcel = this.tray[trayIdx];
    if (!parcel) return false;
    if (!this.canPlace(parcel.w, parcel.h, gx, gy)) {
      return false;
    }
    this.placed.push({ parcel, gx, gy });
    this.tray.splice(trayIdx, 1);
    this.selectedPlacedIndex = this.placed.length - 1;
    this.selectedTrayIndex = this.tray.length > 0 ? Math.min(trayIdx, this.tray.length - 1) : null;
    return true;
  }

  public movePlaced(placedIdx: number, gx: number, gy: number): boolean {
    const item = this.placed[placedIdx];
    if (!item) return false;
    if (!this.canPlace(item.parcel.w, item.parcel.h, gx, gy, placedIdx)) {
      return false;
    }
    item.gx = gx;
    item.gy = gy;
    this.selectedPlacedIndex = placedIdx;
    return true;
  }

  public rotateSelected(): boolean {
    if (this.selectedPlacedIndex !== null) {
      const idx = this.selectedPlacedIndex;
      const item = this.placed[idx];
      if (!item) return false;
      const nw = item.parcel.h;
      const nh = item.parcel.w;
      if (nw === nh) {
        item.parcel.rotated = !item.parcel.rotated;
        return true;
      }
      // Try current position, or shift slightly to fit inside bounds
      for (let ox = 0; ox >= -(nw - 1); ox--) {
        for (let oy = 0; oy >= -(nh - 1); oy--) {
          if (this.canPlace(nw, nh, item.gx + ox, item.gy + oy, idx)) {
            item.parcel.w = nw;
            item.parcel.h = nh;
            item.parcel.rotated = !item.parcel.rotated;
            item.gx += ox;
            item.gy += oy;
            return true;
          }
        }
      }
      return false;
    }

    if (this.selectedTrayIndex !== null) {
      const p = this.tray[this.selectedTrayIndex];
      if (!p) return false;
      const tmp = p.w;
      p.w = p.h;
      p.h = tmp;
      p.rotated = !p.rotated;
      return true;
    }

    return false;
  }

  public removePlaced(placedIdx: number): boolean {
    const item = this.placed[placedIdx];
    if (!item) return false;
    this.placed.splice(placedIdx, 1);
    // Restore default orientation for neat tray display if desired, keep rotated flag clean
    this.tray.push(item.parcel);
    this.selectedPlacedIndex = null;
    this.selectedTrayIndex = this.tray.length - 1;
    return true;
  }

  public findPlacedAtCell(gx: number, gy: number): number {
    for (let i = 0; i < this.placed.length; i++) {
      const item = this.placed[i];
      if (gx >= item.gx && gx < item.gx + item.parcel.w && gy >= item.gy && gy < item.gy + item.parcel.h) {
        return i;
      }
    }
    return -1;
  }

  /**
   * Smart auto-packer: collects all placed + tray items, tries to pack as many cells & synergy as possible.
   */
  public autoPack(): number {
    const allItems: ParcelInstance[] = [
      ...this.placed.map((p) => p.parcel),
      ...this.tray,
    ];

    // Sort by value density and size (larger items first, grouped by color)
    allItems.sort((a, b) => {
      const areaA = a.w * a.h;
      const areaB = b.w * b.h;
      if (areaB !== areaA) return areaB - areaA;
      if (a.colorCategory !== b.colorCategory) return a.colorCategory.localeCompare(b.colorCategory);
      return b.baseFee + b.tip - (a.baseFee + a.tip);
    });

    this.placed = [];
    const remaining: ParcelInstance[] = [];

    for (const p of allItems) {
      let didPlace = false;
      const orientations: [number, number][] = p.w === p.h ? [[p.w, p.h]] : [[p.w, p.h], [p.h, p.w]];
      outer: for (const [ow, oh] of orientations) {
        for (let y = 0; y < this.rows; y++) {
          for (let x = 0; x < this.cols; x++) {
            if (this.canPlace(ow, oh, x, y)) {
              p.w = ow;
              p.h = oh;
              this.placed.push({ parcel: p, gx: x, gy: y });
              didPlace = true;
              break outer;
            }
          }
        }
      }
      if (!didPlace) {
        remaining.push(p);
      }
    }

    this.tray = remaining;
    this.selectedPlacedIndex = null;
    this.selectedTrayIndex = this.tray.length > 0 ? 0 : null;
    return this.placed.length;
  }

  public getSynergyConnections(): { aIdx: number; bIdx: number; x1: number; y1: number; x2: number; y2: number; color: RouteColor }[] {
    const grid = this.getOccupiedGrid();
    const pairSet = new Set<string>();
    const connections: { aIdx: number; bIdx: number; x1: number; y1: number; x2: number; y2: number; color: RouteColor }[] = [];

    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const idxA = grid[y][x];
        if (idxA === null || idxA < 0) continue;
        const neighbors = [
          [x + 1, y],
          [x, y + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < this.cols && ny < this.rows) {
            const idxB = grid[ny][nx];
            if (idxB !== null && idxB >= 0 && idxB !== idxA) {
              const pA = this.placed[idxA];
              const pB = this.placed[idxB];
              if (pA.parcel.colorCategory === pB.parcel.colorCategory) {
                const minI = Math.min(idxA, idxB);
                const maxI = Math.max(idxA, idxB);
                const key = `${minI}_${maxI}`;
                if (!pairSet.has(key)) {
                  pairSet.add(key);
                  connections.push({
                    aIdx: minI,
                    bIdx: maxI,
                    x1: pA.gx + pA.parcel.w / 2,
                    y1: pA.gy + pA.parcel.h / 2,
                    x2: pB.gx + pB.parcel.w / 2,
                    y2: pB.gy + pB.parcel.h / 2,
                    color: pA.parcel.colorCategory,
                  });
                }
              }
            }
          }
        }
      }
    }
    return connections;
  }

  /** Loads picked parcels into the side-view tower mode. */
  public loadTower(parcels: ParcelInstance[], width: number, height: number): void {
    this.towerWidth = Math.max(1, width);
    this.towerHeightLimit = Math.max(1, height);
    this.placed = [];
    this.tray = parcels.map((p) => ({ ...p, towerX: 0 }));
    this.mounts = [];
    this.selectedTrayIndex = this.tray.length > 0 ? 0 : null;
    this.selectedPlacedIndex = null;
    this.lastSynergyFlash = 0;
  }

  public getMount(slotId: string): ParcelMount | undefined {
    return this.mounts.find((m) => m.slotId === slotId);
  }

  /** Moves a tray parcel onto a mount slot (capacity/eligibility handled by the caller). */
  public mountParcel(trayIdx: number, slotId: string, kind: MountSlotId): boolean {
    const parcel = this.tray[trayIdx];
    if (!parcel) return false;
    if (!parcelCanMount(parcel.type, kind)) return false;
    if (this.mounts.some((m) => m.slotId === slotId)) return false;
    this.tray.splice(trayIdx, 1);
    this.mounts.push({ slotId, kind, parcel });
    this.selectedTrayIndex = this.tray.length > 0 ? Math.min(trayIdx, this.tray.length - 1) : null;
    return true;
  }

  /** Takes a mounted parcel back to the tray. */
  public unmount(slotId: string): boolean {
    const idx = this.mounts.findIndex((m) => m.slotId === slotId);
    if (idx < 0) return false;
    const [mount] = this.mounts.splice(idx, 1);
    this.tray.push(mount.parcel);
    this.selectedTrayIndex = this.tray.length - 1;
    return true;
  }

  public getMountParcels(): ParcelInstance[] {
    return this.mounts.map((m) => m.parcel);
  }

  /**
   * Tower height is the highest occupied level (top of the tallest stack),
   * NOT the sum of all parcel heights — parcels can now sit side by side.
   */
  public getTowerHeight(): number {
    let top = 0;
    for (const item of this.placed) {
      top = Math.max(top, (item.y ?? 0) + item.parcel.h);
    }
    return top;
  }

  /**
   * Computes landing height and flexible support ratio across half-unit slices
   * under [x - w/2, x + w/2]. Allows 1x2 / 2x2 flexible cantilever matching (>=50%
   * solid bottom contact) as well as full flat support.
   */
  public getTowerSupportInfo(
    parcel: ParcelInstance,
    x: number,
    placedItems: PlacedParcel[] = this.placed
  ): {
    landingY: number;
    minSupportY: number;
    supportRatio: number;
    supportQuality: 'flat' | 'cantilever';
    supported: boolean;
  } {
    const left = x - parcel.w / 2;
    const samples = Math.max(2, Math.round(parcel.w * 2));
    const sliceTops: number[] = [];
    let maxSupport = 0;
    let minSupport = Infinity;

    for (let s = 0; s < samples; s++) {
      const sx = left + (s + 0.5) * 0.5;
      let sliceTop = 0;
      for (const item of placedItems) {
        const ox = item.x ?? 0;
        const ol = ox - item.parcel.w / 2;
        const or = ox + item.parcel.w / 2;
        if (sx >= ol + 0.001 && sx <= or - 0.001) {
          sliceTop = Math.max(sliceTop, (item.y ?? 0) + item.parcel.h);
        }
      }
      sliceTops.push(sliceTop);
      if (sliceTop > maxSupport) maxSupport = sliceTop;
      if (sliceTop < minSupport) minSupport = sliceTop;
    }

    if (minSupport === Infinity) minSupport = 0;
    if (maxSupport <= 0.001) {
      const halfPlatform = this.towerWidth / 2;
      if (parcel.w <= this.towerWidth) {
        // Normal-width parcels cannot overhang outside bare floor deck [-towerWidth/2, +towerWidth/2].
        const onBareDeck = Math.abs(x) + parcel.w / 2 <= halfPlatform + 0.001;
        return {
          landingY: 0,
          minSupportY: 0,
          supportRatio: onBareDeck ? 1 : 0,
          supportQuality: 'flat',
          supported: onBareDeck,
        };
      }
      // Oversized horizontal parcels (e.g. 3x1 guitar on 2-wide rack) may overhang bare floor up to 1 unit (>=50% deck contact).
      let deckSlices = 0;
      for (let s = 0; s < samples; s++) {
        const sx = left + (s + 0.5) * 0.5;
        if (sx >= -halfPlatform + 0.001 && sx <= halfPlatform - 0.001) {
          deckSlices++;
        }
      }
      const deckRatio = deckSlices / samples;
      const supported = deckRatio >= 0.5 - 0.001;
      return {
        landingY: 0,
        minSupportY: 0,
        supportRatio: deckRatio,
        supportQuality: deckRatio >= 0.999 ? 'flat' : 'cantilever',
        supported,
      };
    }
    let supportedSlices = 0;
    for (const top of sliceTops) {
      if (Math.abs(top - maxSupport) < 0.01) supportedSlices++;
    }
    const supportRatio = supportedSlices / samples;
    const supportQuality: 'flat' | 'cantilever' = supportRatio >= 0.999 ? 'flat' : 'cantilever';
    // Half-grid / 50%-support principle: require at least 50% bottom footprint contact
    // (e.g. two 2x2 parcels side-by-side at x=-1 and x=+1 on top of a 2x2 base at x=0, each with 1 cell supported and 1 cell overhanging).
    const supported = supportRatio >= 0.5 - 0.001;
    return { landingY: maxSupport, minSupportY: minSupport, supportRatio, supportQuality, supported };
  }

  /**
   * Gravity landing height for a parcel at horizontal offset x.
   */
  public getTowerLandingY(parcel: ParcelInstance, x: number): number {
    return this.getTowerPlaceCheck(parcel, x).landingY;
  }

  public getTowerOrder(): ParcelInstance[] {
    return this.placed.map((item) => item.parcel);
  }

  /**
   * Maximum |x| for a parcel under the 50%-support principle:
   * - w = 1 can overhang up to 0.5 cell outside the rack edge;
   * - w >= 2 can overhang up to 1.0 full cell outside the rack edge (e.g. two 2x2 items at x = -1.0 and x = +1.0 on top of a centered 2x2 base).
   */
  public getMaxTowerOffset(parcel: ParcelInstance): number {
    if (parcel.w > this.towerWidth + 1) return -1;
    const maxOverhang = Math.min(1.0, parcel.w * 0.5);
    if (parcel.w > this.towerWidth) {
      return Math.max(0, Math.floor((maxOverhang - (parcel.w - this.towerWidth) / 2) * 2) / 2);
    }
    return Math.max(0, Math.floor(((this.towerWidth - parcel.w) / 2 + maxOverhang) * 2) / 2);
  }

  /** Weighted average x of the stack + side/bed mounts using true per-parcel CoM points. */
  public getCenterOfMass(): number {
    return this.getRigPhysicsBalance().comX;
  }

  /** Full 2D CoM + centrifugal cornering balance analysis, with optional ghost placement preview & strap damping. */
  public getRigPhysicsBalance(
    chassisMass: number = 1.35,
    preview?: { parcel: ParcelInstance; x: number; y: number },
    strapBound: boolean = false
  ): RigPhysicsBalance {
    return computeRigPhysicsBalance(
      this.placed.map((item) => ({ parcel: item.parcel, x: item.x ?? 0, y: item.y ?? 0 })),
      this.mounts.map((m) => ({ parcel: m.parcel, kind: m.kind, slotId: m.slotId })),
      this.towerWidth,
      this.towerHeightLimit,
      chassisMass,
      preview,
      strapBound
    );
  }

  /**
   * Simulates unloading the earliest route stop (e.g. ①号站) from the packed rig:
   * drops any parcels resting above removed stop-1 items, recomputes 2D CoM & chassis tilt,
   * and flags dynamic balance shifts or structural jolts before departure.
   */
  public evaluatePostFirstStopEvolution(
    chassisMass: number = 1.35,
    strapBound: boolean = false,
    lifoTower: boolean = false
  ): PostStopEvolution | null {
    const totalLoaded = this.placed.length + this.mounts.length;
    if (totalLoaded < 2) return null;

    let minStop = 1;
    const removedParcelIds: string[] = [];
    const remainingPlacedRaw: { parcel: ParcelInstance; x: number; y: number }[] = [];
    const remainingMounts: { parcel: ParcelInstance; kind: MountSlotId; slotId?: string }[] = [];

    if (lifoTower) {
      // LIFO mode delivers parcels strictly top-of-tower first (①先送), one parcel at a time.
      const lifoOrdered = [...this.placed].sort((a, b) => {
        const ta = (a.y ?? 0) + a.parcel.h;
        const tb = (b.y ?? 0) + b.parcel.h;
        if (tb !== ta) return tb - ta;
        if ((b.y ?? 0) !== (a.y ?? 0)) return (b.y ?? 0) - (a.y ?? 0);
        return (b.x ?? 0) - (a.x ?? 0);
      });
      const firstId = lifoOrdered[0]?.parcel.id ?? this.mounts[0]?.parcel.id;
      if (!firstId) return null;
      minStop = 1;
      for (const item of this.placed) {
        if (item.parcel.id === firstId) {
          removedParcelIds.push(item.parcel.id);
        } else {
          remainingPlacedRaw.push({ parcel: item.parcel, x: item.x ?? 0, y: item.y ?? 0 });
        }
      }
      for (const m of this.mounts) {
        if (m.parcel.id === firstId) {
          removedParcelIds.push(m.parcel.id);
        } else {
          remainingMounts.push({ parcel: m.parcel, kind: m.kind, slotId: m.slotId });
        }
      }
    } else {
      minStop = Infinity;
      for (const item of this.placed) {
        if (item.parcel.orderRole !== 'bonus' && item.parcel.stopOrder && item.parcel.stopOrder < minStop) {
          minStop = item.parcel.stopOrder;
        }
      }
      for (const m of this.mounts) {
        if (m.parcel.orderRole !== 'bonus' && m.parcel.stopOrder && m.parcel.stopOrder < minStop) {
          minStop = m.parcel.stopOrder;
        }
      }
      if (!Number.isFinite(minStop)) return null;

      const isRemoved = (p: ParcelInstance): boolean => p.orderRole !== 'bonus' && p.stopOrder === minStop;
      for (const item of this.placed) {
        if (isRemoved(item.parcel)) {
          removedParcelIds.push(item.parcel.id);
        } else {
          remainingPlacedRaw.push({ parcel: item.parcel, x: item.x ?? 0, y: item.y ?? 0 });
        }
      }
      for (const m of this.mounts) {
        if (isRemoved(m.parcel)) {
          removedParcelIds.push(m.parcel.id);
        } else {
          remainingMounts.push({ parcel: m.parcel, kind: m.kind, slotId: m.slotId });
        }
      }
    }

    const remainingCount = remainingPlacedRaw.length + remainingMounts.length;
    if (removedParcelIds.length === 0 || remainingCount === 0) return null;

    // Settle remaining tower parcels bottom-up under gravity and flag any that drop/jolt when stop-1 is pulled
    remainingPlacedRaw.sort((a, b) => a.y - b.y);
    const settledTower: { parcel: ParcelInstance; x: number; y: number }[] = [];
    const settledYById: Record<string, number> = {};
    const unsupportedAfterIds: string[] = [];

    for (const item of remainingPlacedRaw) {
      const aL = item.x - item.parcel.w / 2;
      const aR = item.x + item.parcel.w / 2;
      let landY = 0;
      for (const below of settledTower) {
        const bL = below.x - below.parcel.w / 2;
        const bR = below.x + below.parcel.w / 2;
        if (Math.min(aR, bR) - Math.max(aL, bL) > 0.01) {
          landY = Math.max(landY, below.y + below.parcel.h);
        }
      }
      if (landY < item.y - 0.01) {
        unsupportedAfterIds.push(item.parcel.id);
      }
      settledYById[item.parcel.id] = landY;
      settledTower.push({ parcel: item.parcel, x: item.x, y: landY });
    }

    const beforeRig = this.getRigPhysicsBalance(chassisMass, undefined, strapBound);
    const afterRig = computeRigPhysicsBalance(
      settledTower,
      remainingMounts,
      this.towerWidth,
      this.towerHeightLimit,
      chassisMass,
      undefined,
      strapBound
    );

    const tiltDeltaDeg = Math.abs(afterRig.chassisTiltDeg) - Math.abs(beforeRig.chassisTiltDeg);
    const handlingDelta = afterRig.handlingScore - beforeRig.handlingScore;
    const stopGlyphs = ['①', '②', '③', '④', '⑤', '⑥'];
    const stopTag = stopGlyphs[minStop - 1] ?? `${minStop}号`;
    const afterAbsDeg = Math.abs(afterRig.chassisTiltDeg);
    const leanDir = afterRig.chassisTiltDeg < 0 ? '左倾' : '右倾';

    let severity: 'danger' | 'warn' | 'steady' = 'steady';
    if (
      unsupportedAfterIds.length > 0 ||
      afterRig.handlingTier === 'uncontrollable' ||
      (afterAbsDeg >= 7.0 && tiltDeltaDeg >= 2.0)
    ) {
      severity = 'danger';
    } else if (
      afterRig.handlingTier === 'unstable' ||
      (afterAbsDeg >= 3.8 && tiltDeltaDeg >= 1.6) ||
      handlingDelta <= -10
    ) {
      severity = 'warn';
    }

    let summary: string;
    if (unsupportedAfterIds.length > 0) {
      summary = `${stopTag}站卸后上层会塌晃！建议将${stopTag}件放顶层`;
    } else if (severity === 'danger') {
      summary = `${stopTag}站卸后猛${leanDir}${afterAbsDeg.toFixed(1)}° · 操控骤降至${afterRig.handlingScore}`;
    } else if (severity === 'warn') {
      summary = `${stopTag}站卸后${leanDir}${afterAbsDeg.toFixed(1)}° · 操控${beforeRig.handlingScore}→${afterRig.handlingScore}`;
    } else if (afterAbsDeg < 0.6) {
      summary = `${stopTag}站卸后底盘仍水平 · 操控${afterRig.handlingScore}`;
    } else {
      summary = `${stopTag}站卸后仍稳 · ${leanDir}${afterAbsDeg.toFixed(1)}° · 操控${afterRig.handlingScore}`;
    }

    return {
      firstStopOrder: minStop,
      removedParcelIds,
      remainingCount,
      beforeRig,
      afterRig,
      settledYById,
      unsupportedAfterIds,
      tiltDeltaDeg,
      handlingDelta,
      severity,
      summary,
    };
  }

  private getRawTowerPlaceCheck(
    parcel: ParcelInstance,
    x: number,
    placedItems: PlacedParcel[] = this.placed
  ): {
    fits: boolean;
    reason?: TowerPlaceResult['reason'];
    landingY: number;
    supportRatio: number;
    supportQuality: 'flat' | 'cantilever';
  } {
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0 || Math.abs(x) > max + 0.001) {
      return {
        fits: false,
        reason: 'OUT_OF_WIDTH',
        landingY: 0,
        supportRatio: 0,
        supportQuality: 'flat',
      };
    }
    const sup = this.getTowerSupportInfo(parcel, x, placedItems);
    if (!sup.supported) {
      return {
        fits: false,
        reason: 'UNSUPPORTED_OVERHANG',
        landingY: sup.landingY,
        supportRatio: sup.supportRatio,
        supportQuality: sup.supportQuality,
      };
    }
    if (sup.landingY + parcel.h > this.towerHeightLimit + 0.001) {
      return {
        fits: false,
        reason: 'OUT_OF_HEIGHT',
        landingY: sup.landingY,
        supportRatio: sup.supportRatio,
        supportQuality: sup.supportQuality,
      };
    }
    return {
      fits: true,
      landingY: sup.landingY,
      supportRatio: sup.supportRatio,
      supportQuality: sup.supportQuality,
    };
  }

  /**
   * Checks if a top-layer parcel (e.g. a 2x2 sitting at x=0, y=2 on top of a 2x2 base at x=0, y=0)
   * can slide horizontally on its layer so an incoming parcel can sit side-by-side with it on that
   * same layer (each with >=50% bottom contact and 1-cell outer overhang).
   */
  private findSideBySidePartnerShift(
    parcel: ParcelInstance,
    requestedX: number,
    allowAdjustTargetX: boolean
  ): {
    peerIdx: number;
    peerNewX: number;
    targetX: number;
    landingY: number;
    supportRatio: number;
    supportQuality: 'flat' | 'cantilever';
  } | null {
    if (this.placed.length === 0) return null;
    const maxTarget = this.getMaxTowerOffset(parcel);
    if (maxTarget < 0 || Math.abs(requestedX) > maxTarget + 0.001) return null;

    const targetCandidates: number[] = [requestedX];
    if (allowAdjustTargetX) {
      const stepCount = Math.round(maxTarget * 4);
      for (let s = 0; s <= stepCount; s++) {
        const cx = Math.round((-maxTarget + s * 0.5) * 2) / 2;
        if (cx > maxTarget + 0.001) break;
        if (!targetCandidates.some((v) => Math.abs(v - cx) < 0.01)) {
          targetCandidates.push(cx);
        }
      }
      targetCandidates.sort((a, b) => Math.abs(a - requestedX) - Math.abs(b - requestedX));
    }

    for (let peerIdx = this.placed.length - 1; peerIdx >= 0; peerIdx--) {
      const peer = this.placed[peerIdx];
      const peerX = peer.x ?? 0;
      const peerY = peer.y ?? 0;
      const peerTop = peerY + peer.parcel.h;

      // Only shift an unburied top-layer parcel
      const hasItemAbovePeer = this.placed.some((other, idx) => {
        if (idx === peerIdx) return false;
        const ox = other.x ?? 0;
        const oy = other.y ?? 0;
        const overlapH =
          Math.min(ox + other.parcel.w / 2, peerX + peer.parcel.w / 2) -
          Math.max(ox - other.parcel.w / 2, peerX - peer.parcel.w / 2);
        return overlapH > 0.01 && oy >= peerTop - 0.01;
      });
      if (hasItemAbovePeer) continue;

      const withoutPeer = this.placed.filter((_, idx) => idx !== peerIdx);
      const maxPeer = this.getMaxTowerOffset(peer.parcel);
      if (maxPeer < 0) continue;

      const peerOffsets: number[] = [];
      const peerSteps = Math.round(maxPeer * 4);
      for (let s = 0; s <= peerSteps; s++) {
        const px = Math.round((-maxPeer + s * 0.5) * 2) / 2;
        if (px > maxPeer + 0.001) break;
        if (Math.abs(px - peerX) < 0.01) continue;
        peerOffsets.push(px);
      }

      for (const targetX of targetCandidates) {
        // Prefer shifting peer away from targetX and by the smallest horizontal distance
        peerOffsets.sort((a, b) => Math.abs(a - peerX) - Math.abs(b - peerX));
        for (const peerNewX of peerOffsets) {
          const overlapWithTarget =
            Math.min(peerNewX + peer.parcel.w / 2, targetX + parcel.w / 2) -
            Math.max(peerNewX - peer.parcel.w / 2, targetX - parcel.w / 2);
          if (overlapWithTarget > 0.001) continue;

          const peerCheck = this.getRawTowerPlaceCheck(peer.parcel, peerNewX, withoutPeer);
          if (!peerCheck.fits || Math.abs(peerCheck.landingY - peerY) > 0.01) continue;

          const withShiftedPeer: PlacedParcel[] = [
            ...withoutPeer,
            { ...peer, x: peerNewX, y: peerY },
          ];
          const targetCheck = this.getRawTowerPlaceCheck(parcel, targetX, withShiftedPeer);
          if (!targetCheck.fits || Math.abs(targetCheck.landingY - peerY) > 0.01) continue;

          return {
            peerIdx,
            peerNewX,
            targetX,
            landingY: targetCheck.landingY,
            supportRatio: targetCheck.supportRatio,
            supportQuality: targetCheck.supportQuality,
          };
        }
      }
    }
    return null;
  }

  public getTowerPlaceCheck(
    parcel: ParcelInstance,
    x: number,
    allowPartnerShift = true
  ): {
    fits: boolean;
    reason?: TowerPlaceResult['reason'];
    landingY: number;
    supportRatio: number;
    supportQuality: 'flat' | 'cantilever';
    partnerShift?: { peerIdx: number; peerNewX: number };
  } {
    const raw = this.getRawTowerPlaceCheck(parcel, x, this.placed);
    if (raw.fits) {
      // If x is aimed toward a side overhang (e.g. x = -1 or +1) and raw would stack a new layer on top of
      // a centered top-layer parcel, check if nudging that top parcel allows sitting side-by-side on the lower layer.
      if (allowPartnerShift && raw.landingY > 0.01 && Math.abs(x) >= 0.45) {
        const shift = this.findSideBySidePartnerShift(parcel, x, false);
        if (shift && shift.landingY < raw.landingY - 0.01) {
          return {
            fits: true,
            landingY: shift.landingY,
            supportRatio: shift.supportRatio,
            supportQuality: shift.supportQuality,
            partnerShift: { peerIdx: shift.peerIdx, peerNewX: shift.peerNewX },
          };
        }
      }
      return raw;
    }

    if (allowPartnerShift && raw.reason !== 'OUT_OF_WIDTH') {
      const shift = this.findSideBySidePartnerShift(parcel, x, false);
      if (shift) {
        return {
          fits: true,
          landingY: shift.landingY,
          supportRatio: shift.supportRatio,
          supportQuality: shift.supportQuality,
          partnerShift: { peerIdx: shift.peerIdx, peerNewX: shift.peerNewX },
        };
      }
    }
    return raw;
  }

  public canPlaceTower(parcel: ParcelInstance, x: number, allowPartnerShift = true): boolean {
    return this.getTowerPlaceCheck(parcel, x, allowPartnerShift).fits;
  }

  /** Lists all half-grid-aligned (0.5 step) valid x offsets where this parcel fits. */
  public getValidTowerOffsets(parcel: ParcelInstance, allowPartnerShift = true): number[] {
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0) return [];
    const results: number[] = [];
    const stepCount = Math.round(max * 4);
    for (let s = 0; s <= stepCount; s++) {
      const x = Math.round((-max + s * 0.5) * 2) / 2;
      if (x > max + 0.001) break;
      if (results.length > 0 && Math.abs(results[results.length - 1] - x) < 0.01) continue;
      if (this.canPlaceTower(parcel, x, allowPartnerShift)) results.push(x);
    }
    return results;
  }

  /** True when at least one valid direct placement exists strictly within the rack width without shoving existing parcels. */
  public hasDirectInsideTowerSlot(parcel: ParcelInstance): boolean {
    const directCandidates = this.getValidTowerOffsets(parcel, false);
    return directCandidates.some((x) => Math.abs(x) + parcel.w / 2 <= this.towerWidth / 2 + 0.01);
  }

  /** Picks the smartest valid x offset (standard inside-rack direct slots first; partnerShift/outer overhang only as fallback when standard slots cannot fit). */
  public getBestTowerOffset(parcel: ParcelInstance, allowPartnerShift = true): number | null {
    const allCandidates = this.getValidTowerOffsets(parcel, allowPartnerShift);
    if (allCandidates.length === 0) return null;

    const insideDirectCandidates = allCandidates.filter((x) => {
      if (Math.abs(x) + parcel.w / 2 > this.towerWidth / 2 + 0.01) return false;
      const directCheck = this.getTowerPlaceCheck(parcel, x, false);
      return directCheck.fits && !directCheck.partnerShift;
    });
    const candidates = insideDirectCandidates.length > 0 ? insideDirectCandidates : allCandidates;
    const evalAllowShift = insideDirectCandidates.length > 0 ? false : allowPartnerShift;

    let bestX = candidates[0];
    let bestScore = -Infinity;
    const isHeavy = (parcel.weight ?? 1) >= 1.5;

    for (const x of candidates) {
      const check = this.getTowerPlaceCheck(parcel, x, evalAllowShift);
      const landingY = check.landingY;
      const ax1 = x - parcel.w / 2;
      const ax2 = x + parcel.w / 2;
      const ay1 = landingY;
      const ay2 = landingY + parcel.h;

      // 1. Prefer packing low and flat first, while still welcoming flexible 1x2/2x2 cantilevers when needed
      let score = -landingY * 100 + (check.supportQuality === 'flat' ? 95 : 0);
      if (check.partnerShift) {
        score -= 18;
      }

      // Keep cargo inside the deck edge first; use outer overhang as deliberate fallback when width is tight
      if (Math.abs(x) + parcel.w / 2 > this.towerWidth / 2 + 0.01) {
        score -= 22;
      }

      // Slight preference for standard column-aligned slots over 0.5-offset unless half-grid improves balance/fit
      const insideMax = Math.max(0, (this.towerWidth - parcel.w) / 2);
      const isColAligned = Math.abs(Math.round(x + insideMax) - (x + insideMax)) < 0.01;
      if (isColAligned) score += 8;

      // 2. Projected lateral center-of-mass balance
      let wSum = Math.max(0.1, parcel.weight ?? 1);
      let moment = x * wSum;
      for (const item of this.placed) {
        const iw = Math.max(0.1, item.parcel.weight ?? 1);
        wSum += iw;
        moment += (item.x ?? 0) * iw;
      }
      const projComNorm =
        this.towerWidth > 0 ? Math.abs(moment / wSum) / (this.towerWidth / 2) : 0;
      score -= projComNorm * 45;

      // 3. Same-color physical adjacency & fragile crush avoidance
      for (const item of this.placed) {
        const bx = item.x ?? 0;
        const bx1 = bx - item.parcel.w / 2;
        const bx2 = bx + item.parcel.w / 2;
        const by1 = item.y ?? 0;
        const by2 = by1 + item.parcel.h;

        const touchH =
          (Math.abs(ax2 - bx1) < 0.01 || Math.abs(bx2 - ax1) < 0.01) &&
          Math.min(ay2, by2) - Math.max(ay1, by1) >= 0.5;
        const touchV =
          (Math.abs(ay2 - by1) < 0.01 || Math.abs(by2 - ay1) < 0.01) &&
          Math.min(ax2, bx2) - Math.max(ax1, bx1) >= 0.5;

        if ((touchH || touchV) && item.parcel.colorCategory === parcel.colorCategory) {
          score += 38;
        }
        // Strongly avoid placing parcels on top of fragile items
        if (
          item.parcel.type === 'fragile' &&
          ay1 >= by2 - 0.01 &&
          Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01
        ) {
          score -= 140;
        }
        // Prefer heavy on low base, avoid heavy above light
        if (isHeavy && ay1 === 0) {
          score += 18;
        } else if (
          isHeavy &&
          (item.parcel.weight ?? 1) <= 1.05 &&
          ay1 >= by2 - 0.01 &&
          Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01
        ) {
          score -= 40;
        }
      }

      // Slight tie-breaker toward center
      score -= Math.abs(x) * 2;
      if (score > bestScore) {
        bestScore = score;
        bestX = x;
      }
    }
    return bestX;
  }

  /**
   * True when the parcel can still be squeezed anywhere on the tower,
   * in either orientation using half-grid alignment.
   */
  public canPlaceAnywhere(parcel: ParcelInstance): boolean {
    const orientations: { w: number; h: number }[] =
      parcel.w === parcel.h
        ? [{ w: parcel.w, h: parcel.h }]
        : [
            { w: parcel.w, h: parcel.h },
            { w: parcel.h, h: parcel.w },
          ];
    for (const o of orientations) {
      const probe: ParcelInstance = { ...parcel, w: o.w, h: o.h };
      const max = this.getMaxTowerOffset(probe);
      if (max < 0) continue;
      for (let x = -max; x <= max + 0.001; x += 0.5) {
        if (this.canPlaceTower(probe, Math.round(x * 2) / 2)) return true;
      }
    }
    return false;
  }

  /** Area-based volume occupancy of the whole cargo stage. */
  public getLoadRatio(): number {
    const totalArea = Math.max(1, this.towerWidth * this.towerHeightLimit);
    let usedArea = 0;
    for (const item of this.placed) {
      usedArea += Math.max(0, item.parcel.w) * Math.max(0, item.parcel.h);
    }
    return Math.min(1, usedArea / totalArea);
  }

  /** Half-grid alignment ("半格对齐"): snaps x to 0.5-unit increments clamped to the platform. */
  public snapTowerX(parcel: ParcelInstance, x: number): number {
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0) return 0;
    const clamped = Math.max(-max, Math.min(max, x));
    return Math.round(clamped * 2) / 2;
  }

  public placeTower(trayIdx: number, x: number, allowPartnerShift = true): TowerPlaceResult {
    const parcel = this.tray[trayIdx];
    if (!parcel) return { fits: false, reason: 'INVALID_DIMENSIONS', occupiedCells: [] };
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0) return { fits: false, reason: 'OUT_OF_WIDTH', occupiedCells: [] };
    const snapped = this.snapTowerX(parcel, x);
    const raw = this.getRawTowerPlaceCheck(parcel, snapped, this.placed);

    let finalX = snapped;
    let finalY = raw.landingY;
    let finalQuality = raw.supportQuality;
    let fits = raw.fits;

    const shouldTryPartnerShift =
      allowPartnerShift && (!raw.fits || (raw.landingY > 0.01 && Math.abs(snapped) >= 0.45));
    if (shouldTryPartnerShift) {
      const shift = this.findSideBySidePartnerShift(parcel, snapped, !raw.fits);
      if (shift && (!raw.fits || shift.landingY < raw.landingY - 0.01)) {
        const peer = this.placed[shift.peerIdx];
        if (peer) {
          peer.x = shift.peerNewX;
          peer.parcel.towerX = shift.peerNewX;
        }
        finalX = shift.targetX;
        finalY = shift.landingY;
        finalQuality = shift.supportQuality;
        fits = true;
      }
    }

    if (!fits) {
      return { fits: false, reason: raw.reason ?? 'OUT_OF_BOUNDS', occupiedCells: [] };
    }
    this.placed.push({ parcel, gx: 0, gy: 0, x: finalX, y: finalY });
    parcel.towerX = finalX;
    parcel.towerY = finalY;
    this.tray.splice(trayIdx, 1);
    this.selectedTrayIndex = this.tray.length > 0 ? Math.min(trayIdx, this.tray.length - 1) : null;
    this.selectedPlacedIndex = this.placed.length - 1;
    return { fits: true, supportQuality: finalQuality, occupiedCells: [] };
  }

  /**
   * Re-settle every placed parcel by gravity in placement order, returning any
   * parcel that lost flat support safely back to the tray so nothing floats.
   */
  private resettleTower(): number {
    const ordered = [...this.placed];
    this.placed = [];
    let returnedToTray = 0;
    for (const item of ordered) {
      const check = this.getRawTowerPlaceCheck(item.parcel, item.x ?? 0, this.placed);
      if (check.fits) {
        item.y = check.landingY;
        item.parcel.towerY = check.landingY;
        this.placed.push(item);
      } else {
        item.parcel.towerX = 0;
        item.parcel.towerY = 0;
        this.tray.push(item.parcel);
        returnedToTray++;
      }
    }
    return returnedToTray;
  }

  public removeTower(placedIdx: number): boolean {
    const item = this.placed[placedIdx];
    if (!item) return false;
    this.placed.splice(placedIdx, 1);
    item.parcel.towerX = 0;
    item.parcel.towerY = 0;
    this.tray.push(item.parcel);
    this.selectedPlacedIndex = null;
    this.selectedTrayIndex = this.tray.length - 1;
    this.resettleTower();
    return true;
  }

  public rotateTowerSelection(): boolean {
    if (this.selectedTrayIndex === null) return false;
    const parcel = this.tray[this.selectedTrayIndex];
    if (!parcel) return false;
    const prevW = parcel.w;
    const prevH = parcel.h;
    parcel.w = prevH;
    parcel.h = prevW;
    if (parcel.h > this.towerHeightLimit || this.getMaxTowerOffset(parcel) < 0) {
      parcel.w = prevW;
      parcel.h = prevH;
      return false;
    }
    parcel.rotated = !parcel.rotated;
    return true;
  }

  /**
   * Rotates a parcel already stacked on the rack in place, preserving support and height bounds
   * (with up to 1-unit horizontal overhang and half-grid alignment). Rolls back cleanly if no valid fit exists.
   */
  public rotatePlacedParcel(placedIdx: number): boolean {
    const targetItem = this.placed[placedIdx];
    if (!targetItem) return false;
    const targetParcel = targetItem.parcel;
    if (targetParcel.w === targetParcel.h) return false;

    const snapPlaced = this.placed.map((item) => ({
      item,
      gx: item.gx,
      gy: item.gy,
      x: item.x ?? 0,
      y: item.y ?? 0,
      w: item.parcel.w,
      h: item.parcel.h,
      rotated: item.parcel.rotated,
      towerX: item.parcel.towerX,
      towerY: item.parcel.towerY,
    }));
    const snapTray = [...this.tray];
    const snapSelPlaced = this.selectedPlacedIndex;
    const snapSelTray = this.selectedTrayIndex;

    const restore = (): false => {
      this.placed = snapPlaced.map((s) => {
        s.item.gx = s.gx;
        s.item.gy = s.gy;
        s.item.x = s.x;
        s.item.y = s.y;
        s.item.parcel.w = s.w;
        s.item.parcel.h = s.h;
        s.item.parcel.rotated = s.rotated;
        s.item.parcel.towerX = s.towerX;
        s.item.parcel.towerY = s.towerY;
        return s.item;
      });
      this.tray = [...snapTray];
      this.selectedPlacedIndex = snapSelPlaced;
      this.selectedTrayIndex = snapSelTray;
      return false;
    };

    const origX = targetItem.x ?? 0;
    const nw = targetParcel.h;
    const nh = targetParcel.w;
    targetParcel.w = nw;
    targetParcel.h = nh;
    targetParcel.rotated = !targetParcel.rotated;

    if (targetParcel.h > this.towerHeightLimit) {
      return restore();
    }
    const max = this.getMaxTowerOffset(targetParcel);
    if (max < 0) {
      return restore();
    }

    const candidates: number[] = [];
    const snappedOrig = this.snapTowerX(targetParcel, origX);
    candidates.push(snappedOrig);
    const stepCount = Math.round(max * 4);
    for (let s = 0; s <= stepCount; s++) {
      const cx = Math.round((-max + s * 0.5) * 2) / 2;
      if (cx > max + 0.001) break;
      if (!candidates.some((v) => Math.abs(v - cx) < 0.01)) {
        candidates.push(cx);
      }
    }
    candidates.sort((a, b) => {
      const da = Math.abs(a - origX);
      const db = Math.abs(b - origX);
      if (Math.abs(da - db) > 0.01) return da - db;
      return Math.abs(a) - Math.abs(b);
    });

    const cloneEntries = (entries: typeof snapPlaced, excludeIdx: number) =>
      entries
        .filter((_, idx) => idx !== excludeIdx)
        .map((s) => ({ parcel: s.item.parcel, gx: s.gx, gy: s.gy, x: s.x, y: s.y }));

    // Mode A: keep parcel in its existing stack order (shifting x slightly if needed)
    for (const candX of candidates) {
      const below = snapPlaced
        .slice(0, placedIdx)
        .map((s) => ({ parcel: s.item.parcel, gx: s.gx, gy: s.gy, x: s.x, y: s.y }));
      const above = snapPlaced
        .slice(placedIdx + 1)
        .map((s) => ({ parcel: s.item.parcel, gx: s.gx, gy: s.gy, x: s.x, y: s.y }));

      this.placed = below;
      this.tray = [...snapTray];
      const check = this.getTowerPlaceCheck(targetParcel, candX);
      if (!check.fits) continue;

      this.placed = [
        ...below,
        { parcel: targetParcel, gx: 0, gy: 0, x: candX, y: check.landingY },
        ...above,
      ];
      const dropped = this.resettleTower();
      if (dropped === 0 && this.getTowerHeight() <= this.towerHeightLimit + 0.001) {
        for (const item of this.placed) {
          item.parcel.towerX = item.x ?? 0;
          item.parcel.towerY = item.y ?? 0;
        }
        this.selectedPlacedIndex = placedIdx;
        this.selectedTrayIndex = null;
        return true;
      }
    }

    // Mode B: settle surrounding parcels first, then place rotated parcel cleanly on top
    this.placed = cloneEntries(snapPlaced, placedIdx);
    this.tray = [...snapTray];
    const restDropped = this.resettleTower();
    if (restDropped === 0 && this.getTowerHeight() <= this.towerHeightLimit + 0.001) {
      for (const candX of candidates) {
        const check = this.getTowerPlaceCheck(targetParcel, candX);
        if (!check.fits) continue;
        this.placed.push({ parcel: targetParcel, gx: 0, gy: 0, x: candX, y: check.landingY });
        for (const item of this.placed) {
          item.parcel.towerX = item.x ?? 0;
          item.parcel.towerY = item.y ?? 0;
        }
        this.selectedPlacedIndex = this.placed.length - 1;
        this.selectedTrayIndex = null;
        return true;
      }
    }

    return restore();
  }

  /**
   * Slides an already-placed parcel horizontally to a new half-grid x position on the rack,
   * settling remaining cargo cleanly or rolling back on failure.
   */
  public movePlacedParcel(placedIdx: number, rawX: number): boolean {
    const targetItem = this.placed[placedIdx];
    if (!targetItem) return false;
    const candX = this.snapTowerX(targetItem.parcel, rawX);
    if (Math.abs(candX - (targetItem.x ?? 0)) < 0.01) return false;

    const snapPlaced = this.placed.map((item) => ({
      item,
      gx: item.gx,
      gy: item.gy,
      x: item.x ?? 0,
      y: item.y ?? 0,
      towerX: item.parcel.towerX,
      towerY: item.parcel.towerY,
    }));
    const snapTray = [...this.tray];
    const snapSelPlaced = this.selectedPlacedIndex;
    const snapSelTray = this.selectedTrayIndex;

    const restore = (): false => {
      this.placed = snapPlaced.map((s) => {
        s.item.gx = s.gx;
        s.item.gy = s.gy;
        s.item.x = s.x;
        s.item.y = s.y;
        s.item.parcel.towerX = s.towerX;
        s.item.parcel.towerY = s.towerY;
        return s.item;
      });
      this.tray = [...snapTray];
      this.selectedPlacedIndex = snapSelPlaced;
      this.selectedTrayIndex = snapSelTray;
      return false;
    };

    const below = snapPlaced
      .slice(0, placedIdx)
      .map((s) => ({ parcel: s.item.parcel, gx: s.gx, gy: s.gy, x: s.x, y: s.y }));
    const above = snapPlaced
      .slice(placedIdx + 1)
      .map((s) => ({ parcel: s.item.parcel, gx: s.gx, gy: s.gy, x: s.x, y: s.y }));

    this.placed = below;
    this.tray = [...snapTray];
    const check = this.getTowerPlaceCheck(targetItem.parcel, candX);
    if (check.fits) {
      this.placed = [
        ...below,
        { parcel: targetItem.parcel, gx: 0, gy: 0, x: candX, y: check.landingY },
        ...above,
      ];
      if (this.resettleTower() === 0 && this.getTowerHeight() <= this.towerHeightLimit + 0.001) {
        for (const item of this.placed) {
          item.parcel.towerX = item.x ?? 0;
          item.parcel.towerY = item.y ?? 0;
        }
        this.selectedPlacedIndex = placedIdx;
        this.selectedTrayIndex = null;
        return true;
      }
    }

    // Fallback: move parcel cleanly onto top layer at candX
    this.placed = [...below, ...above];
    this.tray = [...snapTray];
    if (this.resettleTower() === 0) {
      const topCheck = this.getTowerPlaceCheck(targetItem.parcel, candX);
      if (topCheck.fits) {
        this.placed.push({ parcel: targetItem.parcel, gx: 0, gy: 0, x: candX, y: topCheck.landingY });
        for (const item of this.placed) {
          item.parcel.towerX = item.x ?? 0;
          item.parcel.towerY = item.y ?? 0;
        }
        this.selectedPlacedIndex = this.placed.length - 1;
        this.selectedTrayIndex = null;
        return true;
      }
    }

    return restore();
  }

  /** True 2D spatial contact connections between matching-color parcels on the tower. */
  public getTowerSynergyConnections(): TowerSynergyConnection[] {
    const conns: TowerSynergyConnection[] = [];
    for (let i = 0; i < this.placed.length; i++) {
      const a = this.placed[i];
      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      const ax1 = ax - a.parcel.w / 2;
      const ax2 = ax + a.parcel.w / 2;
      const ay1 = ay;
      const ay2 = ay + a.parcel.h;

      for (let j = i + 1; j < this.placed.length; j++) {
        const b = this.placed[j];
        if (a.parcel.colorCategory !== b.parcel.colorCategory) continue;
        const bx = b.x ?? 0;
        const by = b.y ?? 0;
        const bx1 = bx - b.parcel.w / 2;
        const bx2 = bx + b.parcel.w / 2;
        const by1 = by;
        const by2 = by + b.parcel.h;

        const touchH =
          (Math.abs(ax2 - bx1) < 0.01 || Math.abs(bx2 - ax1) < 0.01) &&
          Math.min(ay2, by2) - Math.max(ay1, by1) >= 0.45;
        const touchV =
          (Math.abs(ay2 - by1) < 0.01 || Math.abs(by2 - ay1) < 0.01) &&
          Math.min(ax2, bx2) - Math.max(ax1, bx1) >= 0.45;

        if (touchH || touchV) {
          conns.push({
            aIdx: i,
            bIdx: j,
            cx1: ax,
            cy1: ay + a.parcel.h / 2,
            cx2: bx,
            cy2: by + b.parcel.h / 2,
            color: a.parcel.colorCategory,
          });
        }
      }
    }
    return conns;
  }

  /** Evaluates strategic packing quality: spatial synergy, fragile safety, buried urgent LIFO risks, and vertical/lateral CoM. */
  public getTowerStrategyAnalysis(): TowerStrategyAnalysis {
    const allowStage1 = this.synergyStage >= 1;
    const allowStage2 = this.synergyStage >= 2;
    const allowStage3 = this.synergyStage >= 3;

    const synergyConnections = allowStage1 ? this.getTowerSynergyConnections() : [];
    const synergyPairs = synergyConnections.length;
    const synergyIdSet = new Set<string>();
    for (const conn of synergyConnections) {
      if (this.placed[conn.aIdx]) synergyIdSet.add(this.placed[conn.aIdx].parcel.id);
      if (this.placed[conn.bIdx]) synergyIdSet.add(this.placed[conn.bIdx].parcel.id);
    }
    const synergyParcelIds = Array.from(synergyIdSet);

    const crushedFragileIds: string[] = [];
    let protectedFragileCount = 0;
    let cantileverCount = 0;
    const cantileverParcelIds: string[] = [];
    let outerOverhangCount = 0;
    const outerOverhangParcelIds: string[] = [];

    for (let i = 0; i < this.placed.length; i++) {
      const item = this.placed[i];
      const ax = item.x ?? 0;
      const ay = item.y ?? 0;
      if (Math.abs(ax) + item.parcel.w / 2 > this.towerWidth / 2 + 0.01) {
        outerOverhangCount++;
        outerOverhangParcelIds.push(item.parcel.id);
      }
      if (ay > 0.01) {
        // Count parcels perched on a partial/cantilever support
        const left = ax - item.parcel.w / 2;
        const samples = Math.max(2, Math.round(item.parcel.w * 2));
        let supportedSlices = 0;
        for (let s = 0; s < samples; s++) {
          const sx = left + (s + 0.5) * 0.5;
          const hasSupport = this.placed.some((other, j) => {
            if (j === i) return false;
            const ox = other.x ?? 0;
            const ol = ox - other.parcel.w / 2;
            const or = ox + other.parcel.w / 2;
            const oTop = (other.y ?? 0) + other.parcel.h;
            return Math.abs(oTop - ay) < 0.01 && sx >= ol + 0.001 && sx <= or - 0.001;
          });
          if (hasSupport) supportedSlices++;
        }
        if (supportedSlices < samples) {
          cantileverCount++;
          cantileverParcelIds.push(item.parcel.id);
        }
      }
      if (item.parcel.type !== 'fragile') continue;
      const ax1 = ax - item.parcel.w / 2;
      const ax2 = ax + item.parcel.w / 2;
      const ay2 = ay + item.parcel.h;
      const isCrushed = this.placed.some((other, j) => {
        if (j === i) return false;
        const bx = other.x ?? 0;
        const bx1 = bx - other.parcel.w / 2;
        const bx2 = bx + other.parcel.w / 2;
        const by1 = other.y ?? 0;
        return by1 >= ay2 - 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01;
      });
      if (isCrushed) crushedFragileIds.push(item.parcel.id);
      else protectedFragileCount++;
    }

    // LIFO top-down delivery order check: flag urgent parcels buried behind slower/normal cargo
    const topDown = [...this.placed].sort((a, b) => {
      const ta = (a.y ?? 0) + a.parcel.h;
      const tb = (b.y ?? 0) + b.parcel.h;
      if (tb !== ta) return tb - ta;
      if ((b.y ?? 0) !== (a.y ?? 0)) return (b.y ?? 0) - (a.y ?? 0);
      return (b.x ?? 0) - (a.x ?? 0);
    });
    const buriedUrgentIds: string[] = [];
    const buriedUrgentOrderRanks: Record<string, number> = {};
    let urgentCount = 0;
    const urgencyRankScore = (u?: ParcelUrgency): number =>
      u === 'express' ? 2 : u === 'priority' ? 1 : 0;

    topDown.forEach((item, idx) => {
      buriedUrgentOrderRanks[item.parcel.id] = idx + 1;
      const uScore = urgencyRankScore(item.parcel.urgency);
      if (uScore <= 0) return;
      urgentCount++;

      const ax = item.x ?? 0;
      const ax1 = ax - item.parcel.w / 2;
      const ax2 = ax + item.parcel.w / 2;
      const ay2 = (item.y ?? 0) + item.parcel.h;

      // Fragile parcels belong on the top layer to avoid crushing, so a fragile parcel above an urgent parcel
      // is a valid protective trade-off rather than a packing mistake.
      const hasNonFragileSlowerAhead = topDown.some(
        (other, j) =>
          j < idx &&
          other.parcel.type !== 'fragile' &&
          urgencyRankScore(other.parcel.urgency) < uScore
      );
      const physicallyCoveredByNonFragileSlower = topDown.some((other) => {
        if (other.parcel.id === item.parcel.id) return false;
        if (other.parcel.type === 'fragile') return false;
        if (urgencyRankScore(other.parcel.urgency) >= uScore) return false;
        const bx = other.x ?? 0;
        const bx1 = bx - other.parcel.w / 2;
        const bx2 = bx + other.parcel.w / 2;
        const by1 = other.y ?? 0;
        return by1 >= ay2 - 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01;
      });

      const isExpressBuried =
        item.parcel.urgency === 'express' &&
        (physicallyCoveredByNonFragileSlower || (idx >= 1 && hasNonFragileSlowerAhead));
      const isPriorityBuried =
        item.parcel.urgency === 'priority' &&
        (physicallyCoveredByNonFragileSlower || (idx >= 2 && hasNonFragileSlowerAhead));

      if (isExpressBuried || isPriorityBuried) {
        buriedUrgentIds.push(item.parcel.id);
      }
    });
    const urgentTopBonus = urgentCount > 0 && buriedUrgentIds.length === 0;

    // Route stop-order check: detect earlier-stop parcels physically buried beneath later-stop parcels.
    const buriedStopOrderIds: string[] = [];
    for (let i = 0; i < this.placed.length; i++) {
      const a = this.placed[i];
      const stopA = a.parcel.stopOrder;
      if (!stopA) continue;
      const ax = a.x ?? 0;
      const ax1 = ax - a.parcel.w / 2;
      const ax2 = ax + a.parcel.w / 2;
      const ay2 = (a.y ?? 0) + a.parcel.h;
      const coveredByLaterStop = this.placed.some((b, j) => {
        if (i === j || !b.parcel.stopOrder) return false;
        if (b.parcel.stopOrder <= stopA) return false;
        const bx = b.x ?? 0;
        const bx1 = bx - b.parcel.w / 2;
        const bx2 = bx + b.parcel.w / 2;
        const by1 = b.y ?? 0;
        return by1 >= ay2 - 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01;
      });
      if (coveredByLaterStop) {
        buriedStopOrderIds.push(a.parcel.id);
      }
    }
    const loadedCount = this.placed.length + this.mounts.length;
    const hasStopOrders =
      this.placed.some((p) => !!p.parcel.stopOrder) || this.mounts.some((m) => !!m.parcel.stopOrder);
    const topDownOrderBonus = loadedCount >= 2 && hasStopOrders && buriedStopOrderIds.length === 0;

    // Build Synergy #1: ❄️ 风冷保鲜 (unlocks at Stage 2 / Lv.10)
    const fanColdChainSet = new Set<string>();
    if (allowStage2) {
      const hasBedFan = this.mounts.some((m) => m.kind === 'bed' && m.parcel.type === 'fan');
      for (let i = 0; i < this.placed.length; i++) {
        const a = this.placed[i];
        if (a.parcel.type !== 'fresh') continue;
        if (hasBedFan && (a.y ?? 0) <= 1.01) {
          fanColdChainSet.add(a.parcel.id);
          continue;
        }
        const ax = a.x ?? 0;
        const ay = a.y ?? 0;
        const ax1 = ax - a.parcel.w / 2;
        const ax2 = ax + a.parcel.w / 2;
        const ay1 = ay;
        const ay2 = ay + a.parcel.h;
        for (let j = 0; j < this.placed.length; j++) {
          if (i === j) continue;
          const b = this.placed[j];
          if (b.parcel.type !== 'fan') continue;
          const bx = b.x ?? 0;
          const by = b.y ?? 0;
          const bx1 = bx - b.parcel.w / 2;
          const bx2 = bx + b.parcel.w / 2;
          const by1 = by;
          const by2 = by + b.parcel.h;
          const touchH =
            (Math.abs(ax2 - bx1) < 0.01 || Math.abs(bx2 - ax1) < 0.01) &&
            Math.min(ay2, by2) - Math.max(ay1, by1) >= 0.45;
          const touchV =
            (Math.abs(ay2 - by1) < 0.01 || Math.abs(by2 - ay1) < 0.01) &&
            Math.min(ax2, bx2) - Math.max(ax1, bx1) >= 0.45;
          if (touchH || touchV) {
            fanColdChainSet.add(a.parcel.id);
            fanColdChainSet.add(b.parcel.id);
            break;
          }
        }
      }
    }
    const fanColdChainParcelIds = Array.from(fanColdChainSet);
    const fanColdChain = fanColdChainParcelIds.length > 0;

    // Build Synergy #3: 🔗 同站联单 (Adjacent parcels on the tower addressed to the exact same recipient)
    const getRecipientKey = (p: ParcelInstance): string | null => {
      if (p.orderRole === 'bonus') {
        return p.extraRecipientId ? `bonus:${p.extraRecipientId}` : null;
      }
      return p.destId ? `nb:${p.destId}` : null;
    };
    const sameStopBundleLinks: { aId: string; bId: string; cx1: number; cy1: number; cx2: number; cy2: number }[] = [];
    const sameStopBundleSet = new Set<string>();
    // Build Synergy #4: 🛡 缓冲护脆 (A 'normal'/轻 parcel placed directly below or beside a 'fragile'/高 parcel)
    const cushionFragileSet = new Set<string>();
    const cushionPadSet = new Set<string>();
    const cushionLinks: { aId: string; bId: string; cx1: number; cy1: number; cx2: number; cy2: number }[] = [];

    if (allowStage1) {
      for (let i = 0; i < this.placed.length; i++) {
        const a = this.placed[i];
        const ax = a.x ?? 0;
        const ay = a.y ?? 0;
        const ax1 = ax - a.parcel.w / 2;
        const ax2 = ax + a.parcel.w / 2;
        const ay1 = ay;
        const ay2 = ay + a.parcel.h;
        const aRec = getRecipientKey(a.parcel);
        for (let j = i + 1; j < this.placed.length; j++) {
          const b = this.placed[j];
          const bx = b.x ?? 0;
          const by = b.y ?? 0;
          const bx1 = bx - b.parcel.w / 2;
          const bx2 = bx + b.parcel.w / 2;
          const by1 = by;
          const by2 = by + b.parcel.h;
          const touchH =
            (Math.abs(ax2 - bx1) < 0.01 || Math.abs(bx2 - ax1) < 0.01) &&
            Math.min(ay2, by2) - Math.max(ay1, by1) >= 0.45;
          const touchV =
            (Math.abs(ay2 - by1) < 0.01 || Math.abs(by2 - ay1) < 0.01) &&
            Math.min(ax2, bx2) - Math.max(ax1, bx1) >= 0.45;
          if (!touchH && !touchV) continue;

          const bRec = getRecipientKey(b.parcel);
          if (aRec && bRec && aRec === bRec) {
            sameStopBundleSet.add(a.parcel.id);
            sameStopBundleSet.add(b.parcel.id);
            sameStopBundleLinks.push({
              aId: a.parcel.id,
              bId: b.parcel.id,
              cx1: ax,
              cy1: ay + a.parcel.h * 0.5,
              cx2: bx,
              cy2: by + b.parcel.h * 0.5,
            });
          }

          if (!allowStage2) continue;

          // Cushion check: normal parcel directly below or beside a fragile parcel (never crushing it from above)
          const aIsNormal = a.parcel.type === 'normal';
          const bIsNormal = b.parcel.type === 'normal';
          const aIsFragile = a.parcel.type === 'fragile';
          const bIsFragile = b.parcel.type === 'fragile';
          if (aIsFragile && bIsNormal) {
            const bBelowA = Math.abs(by2 - ay1) < 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) >= 0.45;
            if (touchH || bBelowA) {
              cushionFragileSet.add(a.parcel.id);
              cushionPadSet.add(b.parcel.id);
              cushionLinks.push({
                aId: a.parcel.id,
                bId: b.parcel.id,
                cx1: ax,
                cy1: ay + a.parcel.h * 0.5,
                cx2: bx,
                cy2: by + b.parcel.h * 0.5,
              });
            }
          } else if (bIsFragile && aIsNormal) {
            const aBelowB = Math.abs(ay2 - by1) < 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) >= 0.45;
            if (touchH || aBelowB) {
              cushionFragileSet.add(b.parcel.id);
              cushionPadSet.add(a.parcel.id);
              cushionLinks.push({
                aId: b.parcel.id,
                bId: a.parcel.id,
                cx1: bx,
                cy1: by + b.parcel.h * 0.5,
                cx2: ax,
                cy2: ay + a.parcel.h * 0.5,
              });
            }
          }
        }
      }
    }
    const sameStopBundleParcelIds = Array.from(sameStopBundleSet);
    const sameStopBundlePairs = sameStopBundleLinks.length;
    const cushionFragileParcelIds = Array.from(cushionFragileSet);
    const cushionPadParcelIds = Array.from(cushionPadSet);
    const cushionFragile = cushionFragileParcelIds.length > 0;
    const cushionShieldCharges = Math.min(2, cushionFragileParcelIds.length);

    const com = this.getCenterOfMass();
    const comNorm = this.towerWidth > 0 ? com / (this.towerWidth / 2) : 0;
    const towerH = Math.max(1, this.getTowerHeight());
    let wSum = 0;
    let yMoment = 0;
    let hasHeavyAtBase = false;
    let heavyOverLight = false;
    let hasLeftColParcel = false;
    let hasRightColParcel = false;

    for (let i = 0; i < this.placed.length; i++) {
      const a = this.placed[i];
      const aw = Math.max(0.1, a.parcel.weight ?? 1);
      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      if (ax <= -0.2) hasLeftColParcel = true;
      if (ax >= 0.2) hasRightColParcel = true;
      wSum += aw;
      yMoment += aw * (ay + a.parcel.h * 0.5);
      if (aw >= 1.5 && ay <= 0.01) hasHeavyAtBase = true;
      if (aw >= 1.5 && ay > 0.01) {
        const ax1 = ax - a.parcel.w / 2;
        const ax2 = ax + a.parcel.w / 2;
        for (let j = 0; j < this.placed.length; j++) {
          if (i === j) continue;
          const b = this.placed[j];
          const bw = b.parcel.weight ?? 1;
          const bx = b.x ?? 0;
          const bx1 = bx - b.parcel.w / 2;
          const bx2 = bx + b.parcel.w / 2;
          const by2 = (b.y ?? 0) + b.parcel.h;
          if (bw <= 1.05 && ay >= by2 - 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01) {
            heavyOverLight = true;
            break;
          }
        }
      }
    }

    // Bed-stowed cargo acts as low-altitude ballast, pulling vertical CoM down and anchoring the rig!
    let bedMountCount = 0;
    let hasSideLeft = false;
    let hasSideRight = false;
    let hasBedLeft = false;
    let hasBedRight = false;
    for (const m of this.mounts) {
      if (m.kind === 'side_left') hasSideLeft = true;
      if (m.kind === 'side_right') hasSideRight = true;
      if (m.kind === 'bed') {
        bedMountCount++;
        const parsed = m.slotId.startsWith('bed_') ? parseInt(m.slotId.slice(4), 10) : bedMountCount;
        const slotIdx = Number.isNaN(parsed) ? bedMountCount - 1 : Math.max(0, parsed - 1);
        if (slotIdx % 2 === 0) hasBedLeft = true;
        else hasBedRight = true;
        const bw = Math.max(0.5, m.parcel.weight ?? 1.5);
        wSum += bw;
        yMoment += bw * 0.25;
        if (bw >= 1.4) hasHeavyAtBase = true;
      }
    }

    const verticalCoMRatio = wSum > 0 ? yMoment / (wSum * towerH) : 0;
    const topHeavy =
      heavyOverLight || (this.placed.length >= 3 && towerH >= 3 && verticalCoMRatio > 0.58);
    const heavyLowBonus = hasHeavyAtBase && !topHeavy && Math.abs(comNorm) <= 0.34;
    // Build Synergy #2: 🚜 重装压路 (unlocks at Stage 3 / Lv.11+)
    const heavyBulldozer =
      allowStage3 &&
      ((bedMountCount >= 1 && !topHeavy && Math.abs(comNorm) <= 0.42) ||
        (heavyLowBonus && towerH <= 4 && this.placed.length >= 2));
    // Build Synergy #5: ⚖ 对称配平 (unlocks at Stage 3 / Lv.11+)
    const hasSymmetricPair =
      (hasSideLeft && hasSideRight) ||
      (hasBedLeft && hasBedRight) ||
      (hasLeftColParcel && hasRightColParcel);
    const twinBalance = allowStage3 && loadedCount >= 2 && hasSymmetricPair && Math.abs(comNorm) <= 0.14;

    let stabilityTier: 'steady' | 'caution' | 'danger' = 'steady';
    if (Math.abs(comNorm) > 0.62 || topHeavy || outerOverhangCount >= 2) {
      stabilityTier = 'danger';
    } else if (Math.abs(comNorm) > 0.34 || cantileverCount > 0 || outerOverhangCount > 0) {
      stabilityTier = 'caution';
    }

    const stabilityLabel =
      outerOverhangCount > 0
        ? `外探半格×${outerOverhangCount}·易蹭甩`
        : topHeavy
        ? '头重脚轻·易晃'
        : Math.abs(comNorm) > 0.62
          ? comNorm < 0
            ? '严重偏左'
            : '严重偏右'
          : Math.abs(comNorm) > 0.34
            ? comNorm < 0
              ? '重心偏左'
              : '重心偏右'
            : cantileverCount > 0
              ? `半格咬合×${cantileverCount}`
              : twinBalance
                ? '对称配平·稳!'
                : heavyBulldozer
                  ? '重装压路·稳!'
                  : heavyLowBonus
                    ? '重物压底·稳!'
                    : loadedCount > 0
                      ? '重心居中·稳'
                      : '等待装车';

    const stabilityBonusRate =
      stabilityTier === 'steady' && loadedCount >= 3 && (heavyLowBonus || twinBalance)
        ? 0.08
        : stabilityTier === 'steady' && loadedCount >= 2
          ? 0.04
          : 0;

    return {
      synergyConnections,
      synergyPairs,
      synergyParcelIds,
      crushedFragileIds,
      crushedFragileCount: crushedFragileIds.length,
      protectedFragileCount,
      cantileverCount,
      cantileverParcelIds,
      outerOverhangCount,
      outerOverhangParcelIds,
      buriedUrgentIds,
      buriedUrgentOrderRanks,
      urgentTopBonus,
      buriedStopOrderIds,
      topDownOrderBonus,
      fanColdChain,
      fanColdChainParcelIds,
      heavyBulldozer,
      sameStopBundleLinks,
      sameStopBundleParcelIds,
      sameStopBundlePairs,
      cushionFragile,
      cushionFragileParcelIds,
      cushionPadParcelIds,
      cushionLinks,
      cushionShieldCharges,
      twinBalance,
      comNorm,
      verticalCoMRatio,
      heavyLowBonus,
      topHeavy,
      stabilityTier,
      stabilityLabel,
      stabilityBonusRate,
    };
  }

  /**
   * Smart tower auto-packer: collects placed + tray items and packs them cleanly
   * with heavy-low bases, flat support, same-color clustering, and fragile items on top.
   */
  public autoPackTower(): number {
    const allItems: ParcelInstance[] = [
      ...this.placed.map((p) => ({ ...p.parcel })),
      ...this.tray.map((p) => ({ ...p })),
    ];

    // Pack order: heavy & bulky bases first, normal/fresh middle, fragile last (on top)
    allItems.sort((a, b) => {
      const aFrag = a.type === 'fragile' ? 1 : 0;
      const bFrag = b.type === 'fragile' ? 1 : 0;
      if (aFrag !== bFrag) return aFrag - bFrag;

      const aArea = a.w * a.h;
      const bArea = b.w * b.h;
      if (bArea !== aArea) return bArea - aArea;

      const aW = a.weight ?? 1;
      const bW = b.weight ?? 1;
      if (bW !== aW) return bW - aW;

      return b.baseFee + b.tip - (a.baseFee + a.tip);
    });

    this.placed = [];
    const remaining: ParcelInstance[] = [];

    for (const p of allItems) {
      const orientations: { w: number; h: number; rotated: boolean }[] =
        p.w === p.h
          ? [{ w: p.w, h: p.h, rotated: p.rotated }]
          : [
              { w: Math.min(p.w, p.h), h: Math.max(p.w, p.h), rotated: p.w > p.h ? !p.rotated : p.rotated },
              { w: Math.max(p.w, p.h), h: Math.min(p.w, p.h), rotated: p.w < p.h ? !p.rotated : p.rotated },
            ];
      // For bulky items or wide racks, try flat/wide orientation too when helpful
      let placedBest: { x: number; y: number; w: number; h: number; rotated: boolean; score: number } | null = null;
      for (const o of orientations) {
        const probe: ParcelInstance = { ...p, w: o.w, h: o.h };
        const bestX = this.getBestTowerOffset(probe);
        if (bestX === null) continue;
        const y = this.getTowerLandingY(probe, bestX);
        // Score prefers lower Y and keeping long items upright unless horizontal fits better
        const uprightBonus = p.type === 'long' && o.h > o.w ? 12 : 0;
        const score = -y * 100 + uprightBonus;
        if (!placedBest || score > placedBest.score) {
          placedBest = { x: bestX, y, w: o.w, h: o.h, rotated: o.rotated, score };
        }
      }

      if (placedBest) {
        p.w = placedBest.w;
        p.h = placedBest.h;
        p.rotated = placedBest.rotated;
        p.towerX = placedBest.x;
        p.towerY = placedBest.y;
        this.placed.push({ parcel: p, gx: 0, gy: 0, x: placedBest.x, y: placedBest.y });
      } else {
        p.towerX = 0;
        p.towerY = 0;
        remaining.push(p);
      }
    }

    this.tray = remaining;
    this.selectedPlacedIndex = null;
    this.selectedTrayIndex = this.tray.length > 0 ? 0 : null;
    return this.placed.length;
  }

  public computeTowerStats(colorBonusRate: number, fullLoadMoneyBonus: number): PackingStats {
    const totalCells = Math.max(1, this.towerHeightLimit);
    const usedCells = this.getTowerHeight();
    const rackVolumeUnits = Math.max(1, this.towerWidth * this.towerHeightLimit);
    let usedVolumeUnits = 0;
    let baseFreight = 0;
    let baseTip = 0;
    let hasLongParcel = false;
    for (const item of this.placed) {
      usedVolumeUnits += Math.max(1, item.parcel.w * item.parcel.h);
      baseFreight += item.parcel.baseFee;
      baseTip += item.parcel.tip;
      if (item.parcel.type === 'long') hasLongParcel = true;
    }
    for (const m of this.mounts) {
      baseFreight += m.parcel.baseFee;
      baseTip += m.parcel.tip;
      if (m.parcel.type === 'long') hasLongParcel = true;
    }

    const analysis = this.getTowerStrategyAnalysis();
    const synergyPairs = analysis.synergyPairs;
    const heightReached = usedCells >= totalCells - 0.001;
    const loadRatio = this.getLoadRatio();
    // 满载 = 高度到顶 / 体积基本占满 / 托盘里剩下的件再也放不进来。
    const nothingFits = this.tray.length > 0 && !this.tray.some((p) => this.canPlaceAnywhere(p));
    const isFull = heightReached || loadRatio >= 0.9 || nothingFits;
    const colorSynergyBonus = Math.round((baseFreight + baseTip) * synergyPairs * colorBonusRate);
    const structuralSynergyBonus =
      analysis.sameStopBundlePairs * 18 +
      (analysis.fanColdChain ? 16 : 0) +
      analysis.cushionShieldCharges * 14 +
      (analysis.twinBalance ? 14 : 0) +
      (analysis.heavyBulldozer ? 16 : 0);
    const synergyBonus = colorSynergyBonus + structuralSynergyBonus;
    const fullLoadBonus = isFull ? Math.round((baseFreight + baseTip) * fullLoadMoneyBonus) : 0;
    const stabilityBonus = Math.round((baseFreight + baseTip) * analysis.stabilityBonusRate);
    return {
      usedCells,
      totalCells,
      loadRatio,
      fillRatio: totalCells > 0 ? Math.min(1, usedCells / totalCells) : 0,
      usedVolumeUnits,
      rackVolumeUnits,
      mountCount: this.mounts.length,
      isFull,
      synergyPairs,
      baseFreight,
      baseTip,
      synergyBonus,
      fullLoadBonus,
      totalEstimate: baseFreight + baseTip + synergyBonus + fullLoadBonus + stabilityBonus,
      hasLongParcel,
      hasOuterOverhang: analysis.outerOverhangCount > 0,
      crushedFragileCount: analysis.crushedFragileCount,
      stabilityTier: analysis.stabilityTier,
      stabilityBonus,
      heavyLowBonus: analysis.heavyLowBonus,
      topHeavy: analysis.topHeavy,
    };
  }

  public computeStats(colorBonusRate: number, fullLoadMoneyBonus: number): PackingStats {
    const rawCells = this.cols * this.rows;
    const totalCells = Math.max(1, rawCells - this.blockedCells.length);
    let usedCells = 0;
    let baseFreight = 0;
    let baseTip = 0;
    let hasLongParcel = false;

    for (const item of this.placed) {
      usedCells += item.parcel.w * item.parcel.h;
      baseFreight += item.parcel.baseFee;
      baseTip += item.parcel.tip;
      if (item.parcel.type === 'long') hasLongParcel = true;
    }

    const connections = this.getSynergyConnections();
    const synergyPairs = connections.length;
    const isFull = usedCells >= totalCells && totalCells > 0;
    const synergyBonus = Math.round((baseFreight + baseTip) * synergyPairs * colorBonusRate);
    const fullLoadBonus = isFull ? Math.round((baseFreight + baseTip) * fullLoadMoneyBonus) : 0;

    return {
      usedCells,
      totalCells,
      loadRatio: totalCells > 0 ? Math.min(1, usedCells / totalCells) : 0,
      fillRatio: totalCells > 0 ? Math.min(1, usedCells / totalCells) : 0,
      isFull,
      synergyPairs,
      baseFreight,
      baseTip,
      synergyBonus,
      fullLoadBonus,
      totalEstimate: baseFreight + baseTip + synergyBonus + fullLoadBonus,
      hasLongParcel,
    };
  }
}
