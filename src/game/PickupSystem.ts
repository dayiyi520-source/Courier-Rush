/**
 * Pure pickup-shelf logic for Courier Rush (取件).
 *
 * The player stands at the courier station, sees every parcel on the shelf and
 * decides which ones are worth loading. The box is deliberately smaller than the
 * shelf, so "取哪几件" becomes the first real decision of every run.
 *
 * No DOM, no platform calls: fully testable & reusable on WeChat Mini Game.
 */

import {
  INITIAL_NEIGHBORS,
  NEIGHBOR_PREFERENCE_CONFIGS,
  getNeighborsForLevel,
  LevelConfig,
  NeighborId,
  PARCEL_DEST_PREFS,
  PARCEL_PATIENCE,
  PARCEL_TEMPLATES,
  pickParcelVariant,
  PICKUP_CANDIDATE_TYPES,
  PICKUP_MAX_SELECT,
  ParcelType,
  ParcelUrgency,
  RIDER_TITLES,
  RiderRankTier,
  RouteColor,
  RouteContractId,
  URGENCY_PROFILES,
} from './GameConfig';
import { ParcelInstance } from './PackingSystem';
import { TRANSIENT_CONTACTS } from './TransientContacts';

export type PickupToggleResult = 'selected' | 'deselected' | 'full' | 'invalid';

export interface VehicleCapacityProfile {
  rackUnits: number;
  frontSlots: number;
  sideSlots: number;
  bedSlots: number;
}

export interface PickupCapacityEval {
  selectedCount: number;
  usedRackUnits: number;
  rackUnits: number;
  mountUsed: number;
  mountTotal: number;
  frontUsed: number;
  sideUsed: number;
  bedUsed: number;
  totalWeight: number;
  loadRatio: number;
  status: 'empty' | 'roomy' | 'optimal' | 'tight' | 'overload';
  statusLabel: string;
}

export class PickupSystem {
  public candidates: ParcelInstance[] = [];
  public selected: boolean[] = [];
  /** For Lv1-4 tutorials this stays tight; Lv5+ removes rigid count cap (uses volume & stability). */
  public maxSelect: number = PICKUP_MAX_SELECT;
  public unlimitedSelect: boolean = false;
  public minSelect: number = 1;
  /** Ordered destination IDs representing this run's street sequence. */
  public routeOrder: NeighborId[] = [];

  /** Builds a fresh shelf scaled by rider rank, level config, and vehicle/rack capacity. */
  public init(
    freshBonusSec: number,
    fragileExtraDurability: number,
    rank: RiderRankTier = RIDER_TITLES[0],
    levelCfg?: LevelConfig,
    allowUrgency: boolean = true,
    rng: () => number = Math.random,
    destinations?: NeighborId[],
    capacityBonus: number = 0,
    contract?: RouteContractId,
    focusedNeighborId?: NeighborId,
    maxShelfCount?: number
  ): void {
    const lv = levelCfg?.level ?? 1;
    this.minSelect =
      lv <= 4
        ? lv === 3
          ? 3
          : Math.min(2, levelCfg?.goalDeliveries ?? 2)
        : Math.min(3, Math.max(2, levelCfg?.goalDeliveries ?? 2));
    this.unlimitedSelect = lv >= 5;

    const shelfCap = maxShelfCount !== undefined ? Math.max(3, Math.min(8, maxShelfCount)) : 8;
    const routeShelfFloor =
      lv >= 5 ? Math.min(shelfCap, Math.max(6, (levelCfg?.goalDeliveries ?? 2) + 1)) : 6;
    const routeShelfTier =
      lv === 5
        ? Math.min(shelfCap, Math.max(6, 6 + (capacityBonus >= 2 ? 1 : 0) + (rank.level >= 2 ? 1 : 0)))
        : Math.min(shelfCap, Math.max(routeShelfFloor, 6 + Math.min(2, Math.floor(Math.max(0, capacityBonus) / 2) + (rank.level >= 2 ? 1 : 0))));
    const desiredShelf =
      lv <= 4
        ? lv >= 3
          ? 4
          : Math.max(3, (levelCfg?.goalDeliveries ?? 2) + 1)
        : Math.max(routeShelfFloor, Math.min(shelfCap, routeShelfTier));
    const targetShelfCount =
      lv <= 4
        ? levelCfg?.shelfMix?.length ?? desiredShelf
        : Math.max(Math.min(6, shelfCap), Math.min(shelfCap, desiredShelf));

    const awkwardPool: ParcelType[] = ['fragile', 'fresh', 'long', 'fragile', 'fresh', 'fan'];
    const calmPool: ParcelType[] = ['normal', 'fresh', 'fragile', 'normal', 'long', 'fresh'];
    const awkwardRate = levelCfg?.awkwardParcelRate ?? 0.35;

    let types: ParcelType[];
    if (levelCfg?.shelfMix) {
      const fillPool = levelCfg.level === 1 ? calmPool : awkwardPool;
      types = [...levelCfg.shelfMix];
      let k = 0;
      while (types.length < targetShelfCount) {
        types.push(fillPool[k % fillPool.length]);
        k++;
      }
      if (types.length > targetShelfCount) {
        types = types.slice(0, targetShelfCount);
      }
    } else if (targetShelfCount <= PICKUP_CANDIDATE_TYPES.length) {
      const rest = PICKUP_CANDIDATE_TYPES.slice(1, targetShelfCount);
      types = ['fan', ...rest];
    } else {
      const extraPool: ParcelType[] =
        awkwardRate >= 0.55 ? awkwardPool : ['normal', 'fresh', 'fragile', 'long', 'fresh', 'normal'];
      types = [...PICKUP_CANDIDATE_TYPES];
      let k = 0;
      while (types.length < targetShelfCount) {
        types.push(extraPool[k % extraPool.length]);
        k++;
      }
    }

    // Teaching shelves: L1-L2 show 3 parcels (pick 2); L3 shows 4 (pick 3); L4 shows 4 (pick 2~3).
    if (lv <= 4) {
      const tutMax = lv === 3 || lv === 4 ? 3 : Math.max(1, Math.min(levelCfg?.goalDeliveries ?? 2, 2));
      this.maxSelect = tutMax;
      const cap = lv >= 3 ? 4 : 3;
      types = types.slice(0, Math.min(types.length, cap));
    } else {
      // Lv.5+ lifts hard item-count caps: players evaluate rack volume + mounts + CoM stability.
      this.maxSelect = types.length;
    }

    // For Level 4+, upgrade some normal slots to awkward shapes (long/fragile/fresh) based on awkwardParcelRate
    if (levelCfg && !levelCfg.isTutorial) {
      for (let i = 0; i < types.length; i++) {
        if (types[i] === 'normal' && rng() < awkwardRate) {
          const alts: ParcelType[] = ['fragile', 'fresh', 'long'];
          types[i] = alts[Math.floor(rng() * alts.length)];
        }
      }
    }

    // Apply Lv.5+ Route Contract flavor onto the shelf mix without breaking terrain clearances.
    if (lv >= 5 && contract) {
      if (contract === 'express_rush') {
        let converted = 0;
        for (let i = 0; i < types.length && converted < 2; i++) {
          if (types[i] === 'normal' || types[i] === 'long') {
            types[i] = 'fresh';
            converted++;
          }
        }
      } else if (contract === 'heavy_haul') {
        let hasFan = types.includes('fan');
        let added = 0;
        for (let i = 0; i < types.length && added < 2; i++) {
          if (types[i] === 'normal') {
            types[i] = !hasFan ? 'fan' : added % 2 === 0 ? 'fragile' : 'long';
            hasFan = true;
            added++;
          }
        }
      }
    }

    // Tight low-clearance runs (限高 3 格 daily/festival) must remain packable without excessive 2x2 blockers
    if (levelCfg?.terrain?.kinds.includes('height_bar') && levelCfg.terrain.clearanceHeight <= 3) {
      let fanSeen = 0;
      let tallSeen = 0;
      const compactPool: ParcelType[] = ['normal', 'fresh', 'fragile'];
      for (let i = 0; i < types.length; i++) {
        if (types[i] === 'fan') {
          fanSeen++;
          if (fanSeen > 1) {
            types[i] = compactPool[i % compactPool.length];
          }
        } else if (types[i] === 'long') {
          tallSeen++;
          if (tallSeen > 2) {
            types[i] = compactPool[(i + 1) % compactPool.length];
          }
        }
      }
    }

    // Fisher-Yates shuffle so the shelf never reads the same twice.
    for (let i = types.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [types[i], types[j]] = [types[j], types[i]];
    }

    // Roll urgencies combining Rider Rank perks, Route Contract bias, and Level difficulty overrides
    const lvPriority = levelCfg?.forcedUrgencyOdds?.priority;
    const lvExpress = levelCfg?.forcedUrgencyOdds?.express;
    const contractExpressBoost = lv >= 5 && contract === 'express_rush' ? 0.16 : 0;
    const contractPriorityBoost = lv >= 5 && contract === 'express_rush' ? 0.14 : 0;
    const urgencies: ParcelUrgency[] = types.map((type) => {
      if (!allowUrgency) return 'normal';
      const baseExpr =
        (lvExpress !== undefined ? (lvExpress === 0 ? 0 : Math.max(rank.expressChance, lvExpress)) : rank.expressChance) +
        contractExpressBoost;
      const basePrio =
        (lvPriority !== undefined ? (lvPriority === 0 ? 0 : Math.max(rank.priorityChance, lvPriority)) : rank.priorityChance) +
        contractPriorityBoost;
      const expressOdds = type === 'fan' ? baseExpr * 0.35 : baseExpr;
      const priorityOdds = type === 'fan' ? basePrio * 0.5 : basePrio;
      const roll = rng();
      if (roll < expressOdds) return 'express';
      if (roll < expressOdds + priorityOdds) return 'priority';
      return 'normal';
    });

    // Guarantee at least one urgent decision parcel on Level 2+ shelves (keep Level 1 pure normal!)
    const allowForcedUrgent = allowUrgency && (!levelCfg || levelCfg.level >= 2);
    if (allowForcedUrgent && !urgencies.some((u) => u !== 'normal') && types.length > 0) {
      const candidateIdx = types.findIndex((t) => t !== 'fan');
      const idx = candidateIdx >= 0 ? candidateIdx : 0;
      const allowExpress = !levelCfg || (lvExpress ?? rank.expressChance) > 0;
      urgencies[idx] = allowExpress && rank.expressChance >= 0.14 && rng() < 0.5 ? 'express' : 'priority';
    }
    // Level 2 tutorial guard: cap urgent (express + priority) parcels to at most 1 so picking 2 parcels creates clear contrast
    if (lv === 2) {
      const urgentIndices: number[] = [];
      for (let i = 0; i < urgencies.length; i++) {
        if (urgencies[i] !== 'normal') urgentIndices.push(i);
      }
      if (urgentIndices.length > 1) {
        const expressIndices = urgentIndices.filter((i) => urgencies[i] === 'express');
        const pool = expressIndices.length > 0 ? expressIndices : urgentIndices;
        const keepIdx = pool[Math.floor(rng() * pool.length)];
        for (const i of urgentIndices) {
          if (i !== keepIdx) urgencies[i] = 'normal';
        }
      }
    }
    if (lv >= 5 && contract === 'express_rush' && allowUrgency) {
      const urgentCount = urgencies.filter((u) => u !== 'normal').length;
      if (urgentCount < 2) {
        const idx = urgencies.findIndex((u, i) => u === 'normal' && types[i] !== 'fan');
        if (idx >= 0) urgencies[idx] = 'express';
      }
    }

    // Semantic route colors: red express, blue priority, green normal.
    const destUsage = new Map<NeighborId, number>();
    const level = levelCfg?.level ?? 1;
    const allDestinations =
      destinations && destinations.length > 0
        ? [...destinations]
        : getNeighborsForLevel(INITIAL_NEIGHBORS, level).map((n) => n.id);
    // Shuffle street stop order per run (deterministic with rng) so route planning is fresh each run.
    const routeSeq = [...allDestinations];
    if (lv >= 5) {
      for (let i = routeSeq.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [routeSeq[i], routeSeq[j]] = [routeSeq[j], routeSeq[i]];
      }
    }
    this.routeOrder = routeSeq;

    // Decide how many Lv.5+ shelf slots are extra-income ("外单增收") parcels from other people
    // alongside the predetermined main-route base orders ("主线基础快递").
    const goalNeeded = Math.max(2, levelCfg?.goalDeliveries ?? 3);
    const minRouteCards = Math.min(
      Math.max(1, types.length - 1),
      Math.max(goalNeeded + 1, Math.min(allDestinations.length, 4))
    );
    const maxBonusCap = lv >= 5 && contract === 'gold_detour' ? 3 : 2;
    const extraDetourSlot = lv >= 5 && contract === 'gold_detour' ? 1 : 0;
    const bonusSlotCount =
      this.unlimitedSelect && types.length > minRouteCards
        ? Math.min(
            Math.max(0, types.length - goalNeeded),
            maxBonusCap,
            Math.max(1, types.length - minRouteCards) + extraDetourSlot
          )
        : 0;
    const bonusIndices = new Set<number>();
    if (bonusSlotCount > 0) {
      const idxPool = types.map((_, i) => i);
      for (let i = idxPool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [idxPool[i], idxPool[j]] = [idxPool[j], idxPool[i]];
      }
      for (let i = 0; i < bonusSlotCount && i < idxPool.length; i++) {
        bonusIndices.add(idxPool[i]);
      }
    }
    const extraContacts = [...TRANSIENT_CONTACTS];
    for (let i = extraContacts.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [extraContacts[i], extraContacts[j]] = [extraContacts[j], extraContacts[i]];
    }
    let extraContactCursor = 0;

    this.candidates = types.map((type, idx) => {
      const tpl = PARCEL_TEMPLATES[type];
      const variant = pickParcelVariant(type, rng);
      const urgency = urgencies[idx];
      const uProf = URGENCY_PROFILES[urgency];
      const isBonus = bonusIndices.has(idx);
      const extraContact = isBonus
        ? extraContacts[extraContactCursor++ % extraContacts.length]
        : undefined;
      const destId = isBonus
        ? undefined
        : this.pickDestination(type, destUsage, allDestinations);
      if (destId) {
        destUsage.set(destId, (destUsage.get(destId) ?? 0) + 1);
      }

      const basePatience = Math.round(
        PARCEL_PATIENCE[type] * (variant.patienceMult ?? 1)
      );
      const customPatience = Math.max(9, Math.round(basePatience * uProf.patienceMult));
      const freshBase = tpl.freshTimer ? tpl.freshTimer + freshBonusSec : undefined;
      const freshMax = freshBase
        ? urgency === 'normal'
          ? freshBase
          : Math.max(10, Math.round(freshBase * uProf.patienceMult) + Math.round(freshBonusSec * 0.5))
        : undefined;
      const fragMax = tpl.durability ? tpl.durability + fragileExtraDurability : undefined;
      const rawTip =
        Math.round(tpl.tip * uProf.tipMult * (variant.tipMult ?? 1)) + uProf.tipFlatBonus;
      const detourTipBoost = isBonus && lv >= 5 && contract === 'gold_detour' ? 32 : 0;
      const tip = isBonus ? Math.round(rawTip * 1.45) + 28 + detourTipBoost : rawTip;
      const heavyHaulFeeBoost =
        lv >= 5 && contract === 'heavy_haul' && (type === 'fan' || type === 'long' || type === 'fragile')
          ? 1.18
          : 1;
      const baseFee = Math.round(
        tpl.baseFee * (variant.feeMult ?? 1) * (isBonus ? 1.15 : 1) * heavyHaulFeeBoost
      );

      return {
        id: `pick_${idx}_${rng().toString(36).slice(2, 6)}`,
        type,
        name: variant.name,
        colorCategory:
          urgency === 'express' ? 'red' : urgency === 'priority' ? 'blue' : 'green',
        w: tpl.w,
        h: tpl.h,
        baseFee,
        tip,
        freshTimer: freshMax,
        maxFreshTimer: freshMax,
        durability: fragMax,
        maxDurability: fragMax,
        widthPenalty: tpl.widthPenalty,
        weight: tpl.weight ?? 1,
        destId,
        orderRole: isBonus ? 'bonus' : 'route',
        extraRecipientId: extraContact?.id,
        extraRecipientName: extraContact?.name,
        extraRecipientRole: extraContact?.role,
        urgency,
        timeoutPenalty: uProf.timeoutPenalty,
        customPatience,
        variantId: variant.id,
        variantEmoji: variant.emoji,
        variantAccent: variant.accent,
        rotated: false,
      };
    });

    // If the player marked a Focused Neighbor (重点关注) and they are in the run pool,
    // guarantee at least 1 route parcel goes to them — preferring a parcel matching their preference type.
    if (
      focusedNeighborId &&
      lv >= 5 &&
      allDestinations.includes(focusedNeighborId) &&
      !this.candidates.some((c) => c.orderRole !== 'bonus' && c.destId === focusedNeighborId)
    ) {
      const routeCands = this.candidates.filter((c) => c.orderRole !== 'bonus');
      if (routeCands.length > 0) {
        const prefTypes = NEIGHBOR_PREFERENCE_CONFIGS[focusedNeighborId]?.preferredTypes ?? [];
        const preferredCand = routeCands.find((c) => prefTypes.includes(c.type));
        const pickTarget = preferredCand ?? routeCands[Math.floor(rng() * routeCands.length)];
        pickTarget.destId = focusedNeighborId;
      }
    }

    // Assign compact 1-based street stop order across the unique main-route destinations present on the shelf.
    const usedDestSet = new Set(
      this.candidates
        .filter((c) => c.orderRole !== 'bonus')
        .map((c) => c.destId)
        .filter((d): d is NeighborId => !!d)
    );
    const activeRoute = this.routeOrder.filter((id) => usedDestSet.has(id));
    for (const id of usedDestSet) {
      if (!activeRoute.includes(id)) activeRoute.push(id);
    }
    this.routeOrder = activeRoute;
    const stopMap = new Map<NeighborId, number>();
    activeRoute.forEach((id, i) => stopMap.set(id, i + 1));
    let bonusStopCursor = 0;
    const routeLen = Math.max(1, activeRoute.length);
    for (const c of this.candidates) {
      if (c.orderRole === 'bonus') {
        c.stopOrder = (bonusStopCursor++ % routeLen) + 1;
      } else if (c.destId && stopMap.has(c.destId)) {
        c.stopOrder = stopMap.get(c.destId);
      }
    }

    this.selected = this.candidates.map(() => false);
  }

  /**
   * Evaluates how well the currently selected parcels fit the player's rack volume + mount slots,
   * automatically accounting for dedicated front hooks, side rails, and cargo bed capacity.
   */
  public evaluateCapacity(profile: VehicleCapacityProfile): PickupCapacityEval {
    const picked = this.getSelected();
    const mountTotal = profile.frontSlots + profile.sideSlots + profile.bedSlots;
    let remFront = profile.frontSlots;
    let remSide = profile.sideSlots;
    let remBed = profile.bedSlots;
    let frontUsed = 0;
    let sideUsed = 0;
    let bedUsed = 0;
    let usedRackUnits = 0;
    let totalWeight = 0;

    // Assign largest mount-eligible parcels to dedicated mounts first so volume estimate reflects real packing skill.
    const sorted = [...picked].sort((a, b) => b.w * b.h - a.w * a.h || (b.weight ?? 1) - (a.weight ?? 1));
    for (const p of sorted) {
      totalWeight += p.weight ?? 1;
      if ((p.type === 'fan' || p.type === 'fragile') && remBed > 0) {
        remBed--;
        bedUsed++;
      } else if (p.type === 'long' && remSide > 0) {
        remSide--;
        sideUsed++;
      } else if ((p.type === 'fresh' || p.type === 'normal') && remFront > 0) {
        remFront--;
        frontUsed++;
      } else {
        usedRackUnits += p.w * p.h;
      }
    }

    const mountUsed = frontUsed + sideUsed + bedUsed;
    const rackUnits = Math.max(1, profile.rackUnits);
    const loadRatio = usedRackUnits / rackUnits;

    let status: PickupCapacityEval['status'] = 'roomy';
    let statusLabel = '容积充裕';
    if (picked.length === 0) {
      status = 'empty';
      statusLabel = '请挑选包裹';
    } else if (loadRatio > 1.0) {
      status = 'overload';
      statusLabel = '超容请减件';
    } else if (loadRatio >= 0.82) {
      status = 'tight';
      statusLabel = '高塔紧凑';
    } else if (loadRatio >= 0.48) {
      status = 'optimal';
      statusLabel = '黄金配载';
    }

    return {
      selectedCount: picked.length,
      usedRackUnits,
      rackUnits,
      mountUsed,
      mountTotal,
      frontUsed,
      sideUsed,
      bedUsed,
      totalWeight,
      loadRatio,
      status,
      statusLabel,
    };
  }

  /** Prefers a thematically matching neighbour, spreading evenly if shelf exceeds 8 parcels. */
  private pickDestination(
    type: ParcelType,
    usage: Map<NeighborId, number>,
    allDestinations: NeighborId[]
  ): NeighborId {
    // Preferences must respect the level gate: never send a parcel to a locked neighbour.
    const unusedPref = PARCEL_DEST_PREFS[type].find(
      (id) => allDestinations.includes(id) && (usage.get(id) ?? 0) === 0
    );
    if (unusedPref) return unusedPref;
    const unusedAny = allDestinations.find((id) => (usage.get(id) ?? 0) === 0);
    if (unusedAny) return unusedAny;
    // When > 8 parcels exist on shelf, choose least-used destination
    let best = allDestinations[0];
    let minCount = usage.get(best) ?? 0;
    for (const id of allDestinations) {
      const c = usage.get(id) ?? 0;
      if (c < minCount) {
        minCount = c;
        best = id;
      }
    }
    return best;
  }

  public get count(): number {
    return this.selected.reduce((sum, on) => sum + (on ? 1 : 0), 0);
  }

  public get isFull(): boolean {
    return !this.unlimitedSelect && this.count >= this.maxSelect;
  }

  public toggle(index: number): PickupToggleResult {
    if (index < 0 || index >= this.candidates.length) return 'invalid';
    if (this.selected[index]) {
      this.selected[index] = false;
      return 'deselected';
    }
    if (!this.unlimitedSelect && this.count >= this.maxSelect) return 'full';
    this.selected[index] = true;
    return 'selected';
  }

  public getSelected(): ParcelInstance[] {
    return this.candidates.filter((_, idx) => this.selected[idx]);
  }

  public clear(): void {
    this.selected = this.candidates.map(() => false);
  }
}
