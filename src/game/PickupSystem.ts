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
  URGENCY_PROFILES,
} from './GameConfig';
import { ParcelInstance } from './PackingSystem';

export type PickupToggleResult = 'selected' | 'deselected' | 'full' | 'invalid';

export class PickupSystem {
  public candidates: ParcelInstance[] = [];
  public selected: boolean[] = [];
  public maxSelect: number = PICKUP_MAX_SELECT;
  public minSelect: number = 1;

  /** Builds a fresh shelf scaled by rider rank and active level config (tutorial Lv1-3 & Lv4+ 3D difficulty). */
  public init(
    freshBonusSec: number,
    fragileExtraDurability: number,
    rank: RiderRankTier = RIDER_TITLES[0],
    levelCfg?: LevelConfig,
    allowUrgency: boolean = true,
    rng: () => number = Math.random,
    destinations?: NeighborId[],
    capacityBonus: number = 0
  ): void {
    const lv = levelCfg?.level ?? 1;
    this.minSelect = lv === 1 ? 1 : 2;
    // Teaching levels give a small, curated shelf instead of the full rank spread.
    // Lv.5+ scales maxSelect with both Rider Rank AND purchased vehicle/rack capacity upgrades.
    this.maxSelect =
      lv <= 4
        ? Math.max(1, Math.min(levelCfg?.goalDeliveries ?? 2, lv === 1 ? 1 : 2))
        : Math.min(12, rank.maxSelect + Math.max(0, capacityBonus));
    const desiredShelf = Math.max(rank.shelfCount, this.maxSelect + 2);
    const targetShelfCount =
      levelCfg?.level === 1
        ? levelCfg.shelfMix?.length ?? 3
        : levelCfg?.shelfMix
          ? Math.max(levelCfg.shelfMix.length, Math.min(14, desiredShelf))
          : Math.max(6, Math.min(14, desiredShelf));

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

    // Teaching shelves stay at "needed + 1" so the lesson is a choice, not a wall of cards.
    if (lv <= 4) {
      // L3 is a pure placement lesson: exactly the fan + the file.
      const cap = lv === 3 ? this.maxSelect : this.maxSelect + 1;
      types = types.slice(0, Math.min(types.length, cap));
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

    // Fisher-Yates shuffle so the shelf never reads the same twice (keep L3 fixed as 电扇 + 信件).
    if (lv !== 3) {
      for (let i = types.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [types[i], types[j]] = [types[j], types[i]];
      }
    }

    // Roll urgencies combining Rider Rank perks and Level difficulty overrides
    const lvPriority = levelCfg?.forcedUrgencyOdds?.priority;
    const lvExpress = levelCfg?.forcedUrgencyOdds?.express;
    const urgencies: ParcelUrgency[] = types.map((type) => {
      if (!allowUrgency) return 'normal';
      const baseExpr = lvExpress !== undefined ? (lvExpress === 0 ? 0 : Math.max(rank.expressChance, lvExpress)) : rank.expressChance;
      const basePrio = lvPriority !== undefined ? (lvPriority === 0 ? 0 : Math.max(rank.priorityChance, lvPriority)) : rank.priorityChance;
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

    // Semantic route colors: red express, blue priority, green normal.
    const destUsage = new Map<NeighborId, number>();
    const level = levelCfg?.level ?? 1;
    const allDestinations =
      destinations && destinations.length > 0
        ? destinations
        : getNeighborsForLevel(INITIAL_NEIGHBORS, level).map((n) => n.id);
    this.candidates = types.map((type, idx) => {
      const tpl = PARCEL_TEMPLATES[type];
      const variant =
        lv === 3
          ? type === 'fan'
            ? { id: 'fan', name: '电扇', emoji: '🌀', accent: '#94A3B8' }
            : { id: 'letter', name: '信件', emoji: '✉️', accent: '#F59E0B' }
          : pickParcelVariant(type, rng);
      const urgency = urgencies[idx];
      const uProf = URGENCY_PROFILES[urgency];
      const destId = this.pickDestination(type, destUsage, allDestinations);
      destUsage.set(destId, (destUsage.get(destId) ?? 0) + 1);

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
      const tip =
        Math.round(tpl.tip * uProf.tipMult * (variant.tipMult ?? 1)) + uProf.tipFlatBonus;
      const baseFee = Math.round(tpl.baseFee * (variant.feeMult ?? 1));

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
        urgency,
        timeoutPenalty: uProf.timeoutPenalty,
        customPatience,
        variantId: variant.id,
        variantEmoji: variant.emoji,
        variantAccent: variant.accent,
        rotated: false,
      };
    });
    this.selected = this.candidates.map(() => false);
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
    return this.count >= this.maxSelect;
  }

  public toggle(index: number): PickupToggleResult {
    if (index < 0 || index >= this.candidates.length) return 'invalid';
    if (this.selected[index]) {
      this.selected[index] = false;
      return 'deselected';
    }
    if (this.count >= this.maxSelect) return 'full';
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
