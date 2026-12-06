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

export interface TowerStrategyAnalysis {
  synergyConnections: TowerSynergyConnection[];
  synergyPairs: number;
  synergyParcelIds: string[];
  crushedFragileIds: string[];
  crushedFragileCount: number;
  protectedFragileCount: number;
  cantileverCount: number;
  cantileverParcelIds: string[];
  buriedUrgentIds: string[];
  buriedUrgentOrderRanks: Record<string, number>;
  urgentTopBonus: boolean;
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
  isFull: boolean;
  synergyPairs: number;
  baseFreight: number;
  baseTip: number;
  synergyBonus: number;
  fullLoadBonus: number;
  totalEstimate: number;
  hasLongParcel: boolean;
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
    x: number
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
      for (const item of this.placed) {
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
      return {
        landingY: 0,
        minSupportY: 0,
        supportRatio: 1,
        supportQuality: 'flat',
        supported: true,
      };
    }
    let supportedSlices = 0;
    for (const top of sliceTops) {
      if (Math.abs(top - maxSupport) < 0.001) supportedSlices++;
    }
    const supportRatio = supportedSlices / samples;
    const supportQuality: 'flat' | 'cantilever' = supportRatio >= 0.999 ? 'flat' : 'cantilever';
    // Flexible match: require at least 50% bottom footprint contact (e.g. 1x2 base supporting 2x2).
    const supported = supportRatio >= 0.5 - 0.001;
    return { landingY: maxSupport, minSupportY: minSupport, supportRatio, supportQuality, supported };
  }

  /**
   * Gravity landing height for a parcel at horizontal offset x.
   */
  public getTowerLandingY(parcel: ParcelInstance, x: number): number {
    return this.getTowerSupportInfo(parcel, x).landingY;
  }

  public getTowerOrder(): ParcelInstance[] {
    return this.placed.map((item) => item.parcel);
  }

  /** Maximum |x| for a parcel so it stays on the platform. */
  public getMaxTowerOffset(parcel: ParcelInstance): number {
    if (parcel.w > this.towerWidth) return -1;
    return Math.max(0, Math.floor(((this.towerWidth - parcel.w) / 2) * 2) / 2);
  }

  /** Weighted average x of the stack; used by the driving sway. */
  public getCenterOfMass(): number {
    let weightSum = 0;
    let moment = 0;
    for (const item of this.placed) {
      const weight = Math.max(0.1, item.parcel.weight ?? 1);
      weightSum += weight;
      moment += (item.x ?? 0) * weight;
    }
    return weightSum > 0 ? moment / weightSum : 0;
  }

  public getTowerPlaceCheck(
    parcel: ParcelInstance,
    x: number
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
    const sup = this.getTowerSupportInfo(parcel, x);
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

  public canPlaceTower(parcel: ParcelInstance, x: number): boolean {
    return this.getTowerPlaceCheck(parcel, x).fits;
  }

  /** Lists all half-grid-aligned (0.5 step) valid x offsets where this parcel fits. */
  public getValidTowerOffsets(parcel: ParcelInstance): number[] {
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0) return [];
    const results: number[] = [];
    const stepCount = Math.round(max * 4);
    for (let s = 0; s <= stepCount; s++) {
      const x = Math.round((-max + s * 0.5) * 2) / 2;
      if (x > max + 0.001) break;
      if (results.length > 0 && Math.abs(results[results.length - 1] - x) < 0.01) continue;
      if (this.canPlaceTower(parcel, x)) results.push(x);
    }
    return results;
  }

  /** Picks the smartest valid x offset (flat/low first, half-grid/cantilever fallback, CoM balance & synergy). */
  public getBestTowerOffset(parcel: ParcelInstance): number | null {
    const candidates = this.getValidTowerOffsets(parcel);
    if (candidates.length === 0) return null;

    const max = this.getMaxTowerOffset(parcel);
    let bestX = candidates[0];
    let bestScore = -Infinity;
    const isHeavy = (parcel.weight ?? 1) >= 1.5;

    for (const x of candidates) {
      const check = this.getTowerPlaceCheck(parcel, x);
      const landingY = check.landingY;
      const ax1 = x - parcel.w / 2;
      const ax2 = x + parcel.w / 2;
      const ay1 = landingY;
      const ay2 = landingY + parcel.h;

      // 1. Prefer packing low and flat first, while still welcoming flexible 1x2/2x2 cantilevers when needed
      let score = -landingY * 100 + (check.supportQuality === 'flat' ? 95 : 0);

      // Slight preference for standard column-aligned slots over 0.5-offset unless half-grid improves balance/fit
      const isColAligned = Math.abs(Math.round(x + max) - (x + max)) < 0.01;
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

  public placeTower(trayIdx: number, x: number): TowerPlaceResult {
    const parcel = this.tray[trayIdx];
    if (!parcel) return { fits: false, reason: 'INVALID_DIMENSIONS', occupiedCells: [] };
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0) return { fits: false, reason: 'OUT_OF_WIDTH', occupiedCells: [] };
    const snapped = this.snapTowerX(parcel, x);
    const check = this.getTowerPlaceCheck(parcel, snapped);
    if (!check.fits) {
      return { fits: false, reason: check.reason ?? 'OUT_OF_BOUNDS', occupiedCells: [] };
    }
    const y = check.landingY;
    this.placed.push({ parcel, gx: 0, gy: 0, x: snapped, y });
    parcel.towerX = snapped;
    parcel.towerY = y;
    this.tray.splice(trayIdx, 1);
    this.selectedTrayIndex = this.tray.length > 0 ? Math.min(trayIdx, this.tray.length - 1) : null;
    this.selectedPlacedIndex = this.placed.length - 1;
    return { fits: true, supportQuality: check.supportQuality, occupiedCells: [] };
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
      const check = this.getTowerPlaceCheck(item.parcel, item.x ?? 0);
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
    const synergyConnections = this.getTowerSynergyConnections();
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

    for (let i = 0; i < this.placed.length; i++) {
      const item = this.placed[i];
      const ay = item.y ?? 0;
      if (ay > 0.01) {
        // Count parcels perched on a partial/cantilever support
        const ax = item.x ?? 0;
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
      const ax = item.x ?? 0;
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

      const hasLessUrgentAhead = topDown.some(
        (other, j) => j < idx && urgencyRankScore(other.parcel.urgency) < uScore
      );
      const physicallyCoveredBySlower = topDown.some((other) => {
        if (other.parcel.id === item.parcel.id) return false;
        if (urgencyRankScore(other.parcel.urgency) >= uScore) return false;
        const bx = other.x ?? 0;
        const bx1 = bx - other.parcel.w / 2;
        const bx2 = bx + other.parcel.w / 2;
        const by1 = other.y ?? 0;
        return by1 >= ay2 - 0.01 && Math.min(ax2, bx2) - Math.max(ax1, bx1) > 0.01;
      });

      const isExpressBuried =
        item.parcel.urgency === 'express' &&
        (physicallyCoveredBySlower || (idx >= 1 && hasLessUrgentAhead));
      const isPriorityBuried =
        item.parcel.urgency === 'priority' &&
        (physicallyCoveredBySlower || (idx >= 2 && hasLessUrgentAhead));

      if (isExpressBuried || isPriorityBuried) {
        buriedUrgentIds.push(item.parcel.id);
      }
    });
    const urgentTopBonus = urgentCount > 0 && buriedUrgentIds.length === 0;

    const com = this.getCenterOfMass();
    const comNorm = this.towerWidth > 0 ? com / (this.towerWidth / 2) : 0;
    const towerH = Math.max(1, this.getTowerHeight());
    let wSum = 0;
    let yMoment = 0;
    let hasHeavyAtBase = false;
    let heavyOverLight = false;

    for (let i = 0; i < this.placed.length; i++) {
      const a = this.placed[i];
      const aw = Math.max(0.1, a.parcel.weight ?? 1);
      const ay = a.y ?? 0;
      wSum += aw;
      yMoment += aw * (ay + a.parcel.h * 0.5);
      if (aw >= 1.5 && ay <= 0.01) hasHeavyAtBase = true;
      if (aw >= 1.5 && ay > 0.01) {
        const ax = a.x ?? 0;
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

    const verticalCoMRatio = wSum > 0 ? yMoment / (wSum * towerH) : 0;
    const topHeavy =
      heavyOverLight || (this.placed.length >= 3 && towerH >= 3 && verticalCoMRatio > 0.58);
    const heavyLowBonus = hasHeavyAtBase && !topHeavy && Math.abs(comNorm) <= 0.34;

    let stabilityTier: 'steady' | 'caution' | 'danger' = 'steady';
    if (Math.abs(comNorm) > 0.62 || topHeavy) {
      stabilityTier = 'danger';
    } else if (Math.abs(comNorm) > 0.34 || cantileverCount > 0) {
      stabilityTier = 'caution';
    }

    const stabilityLabel =
      topHeavy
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
              : heavyLowBonus
                ? '重物压底·稳!'
                : this.placed.length > 0
                  ? '重心居中·稳'
                  : '等待装车';

    const stabilityBonusRate =
      stabilityTier === 'steady' && this.placed.length >= 3 && heavyLowBonus
        ? 0.08
        : stabilityTier === 'steady' && this.placed.length >= 2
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
      buriedUrgentIds,
      buriedUrgentOrderRanks,
      urgentTopBonus,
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
    let baseFreight = 0;
    let baseTip = 0;
    let hasLongParcel = false;
    for (const item of this.placed) {
      baseFreight += item.parcel.baseFee;
      baseTip += item.parcel.tip;
      if (item.parcel.type === 'long') hasLongParcel = true;
    }

    const analysis = this.getTowerStrategyAnalysis();
    const synergyPairs = analysis.synergyPairs;
    const heightReached = usedCells >= totalCells - 0.001;
    const loadRatio = this.getLoadRatio();
    // 满载 = 高度到顶 / 体积基本占满 / 托盘里剩下的件再也放不进来。
    const nothingFits = this.tray.length > 0 && !this.tray.some((p) => this.canPlaceAnywhere(p));
    const isFull = heightReached || loadRatio >= 0.9 || nothingFits;
    const synergyBonus = Math.round((baseFreight + baseTip) * synergyPairs * colorBonusRate);
    const fullLoadBonus = isFull ? Math.round((baseFreight + baseTip) * fullLoadMoneyBonus) : 0;
    const stabilityBonus = Math.round((baseFreight + baseTip) * analysis.stabilityBonusRate);
    return {
      usedCells,
      totalCells,
      loadRatio,
      fillRatio: totalCells > 0 ? Math.min(1, usedCells / totalCells) : 0,
      isFull,
      synergyPairs,
      baseFreight,
      baseTip,
      synergyBonus,
      fullLoadBonus,
      totalEstimate: baseFreight + baseTip + synergyBonus + fullLoadBonus + stabilityBonus,
      hasLongParcel,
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
