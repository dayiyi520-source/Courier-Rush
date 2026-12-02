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
  NeighborId,
  PARCEL_DEST_PREFS,
  PARCEL_TEMPLATES,
  PICKUP_CANDIDATE_TYPES,
  PICKUP_MAX_SELECT,
  ParcelType,
  RouteColor,
} from './GameConfig';
import { ParcelInstance } from './PackingSystem';

export type PickupToggleResult = 'selected' | 'deselected' | 'full' | 'invalid';

export class PickupSystem {
  public candidates: ParcelInstance[] = [];
  public selected: boolean[] = [];
  public maxSelect: number = PICKUP_MAX_SELECT;

  /** Builds a fresh shelf: one oversized parcel, guaranteed variety, random colours & order. */
  public init(freshBonusSec: number, fragileExtraDurability: number): void {
    const types: ParcelType[] = [...PICKUP_CANDIDATE_TYPES];
    // Fisher-Yates shuffle so the shelf never reads the same twice.
    for (let i = types.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [types[i], types[j]] = [types[j], types[i]];
    }

    const colors: RouteColor[] = ['red', 'blue', 'yellow'];
    const usedDestinations = new Set<NeighborId>();
    const allDestinations = INITIAL_NEIGHBORS.map((n) => n.id);
    this.candidates = types.map((type, idx) => {
      const tpl = PARCEL_TEMPLATES[type];
      const destId = this.pickDestination(type, usedDestinations, allDestinations);
      usedDestinations.add(destId);
      const freshMax = tpl.freshTimer ? tpl.freshTimer + freshBonusSec : undefined;
      const fragMax = tpl.durability ? tpl.durability + fragileExtraDurability : undefined;
      return {
        id: `pick_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        type,
        name: tpl.name,
        colorCategory: colors[(idx + Math.floor(Math.random() * 2)) % colors.length],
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
        destId,
        rotated: false,
      };
    });
    this.selected = this.candidates.map(() => false);
  }

  /** Prefers a thematically matching neighbour, never reusing one on the same shelf. */
  private pickDestination(
    type: ParcelType,
    used: Set<NeighborId>,
    allDestinations: NeighborId[]
  ): NeighborId {
    const preferred = PARCEL_DEST_PREFS[type].find((id) => !used.has(id));
    if (preferred) return preferred;
    const fallback = allDestinations.find((id) => !used.has(id));
    return fallback ?? allDestinations[0];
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
