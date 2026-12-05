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
  reason?: 'OUT_OF_BOUNDS' | 'INVALID_DIMENSIONS';
  occupiedCells?: { gx: number; gy: number }[];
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
   * Gravity landing height for a parcel at horizontal offset x.
   * The parcel rests on the highest top among already-placed parcels whose
   * horizontal span overlaps it; with no overlap it rests on the platform (0).
   * This lets two 1x1 parcels sit side by side on top of a 2x2 parcel.
   */
  public getTowerLandingY(parcel: ParcelInstance, x: number): number {
    const left = x - parcel.w / 2;
    const right = x + parcel.w / 2;
    let support = 0;
    for (const item of this.placed) {
      const ox = item.x ?? 0;
      const ol = ox - item.parcel.w / 2;
      const or = ox + item.parcel.w / 2;
      // Positive-area horizontal overlap only; touching edges don't stack.
      if (left < or - 0.001 && ol < right - 0.001) {
        support = Math.max(support, (item.y ?? 0) + item.parcel.h);
      }
    }
    return support;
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

  public canPlaceTower(parcel: ParcelInstance, x: number): boolean {
    const max = this.getMaxTowerOffset(parcel);
    if (max < 0 || Math.abs(x) > max + 0.001) return false;
    const landingY = this.getTowerLandingY(parcel, x);
    return landingY + parcel.h <= this.towerHeightLimit + 0.001;
  }

  /**
   * True when the parcel can still be squeezed anywhere on the tower,
   * in either orientation. Used to define "nothing else fits" as 满载.
   */
  public canPlaceAnywhere(parcel: ParcelInstance): boolean {
    const orientations: { w: number; h: number }[] = [
      { w: parcel.w, h: parcel.h },
      { w: parcel.h, h: parcel.w },
    ];
    for (const o of orientations) {
      const probe: ParcelInstance = { ...parcel, w: o.w, h: o.h };
      const max = this.getMaxTowerOffset(probe);
      if (max < 0) continue;
      for (let x = -max; x <= max + 0.001; x += 0.5) {
        if (this.canPlaceTower(probe, x)) return true;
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

  /** Snaps an arbitrary x to the half-unit tower grid and clamps it to the platform. */
  public snapTowerX(parcel: ParcelInstance, x: number): number {
    const max = this.getMaxTowerOffset(parcel);
    const snapped = Math.round(x * 2) / 2;
    return Math.max(-max, Math.min(max, snapped));
  }

  public placeTower(trayIdx: number, x: number): TowerPlaceResult {
    const parcel = this.tray[trayIdx];
    if (!parcel) return { fits: false, reason: 'INVALID_DIMENSIONS', occupiedCells: [] };
    const max = this.getMaxTowerOffset(parcel);
    const snapped = Math.max(-max, Math.min(max, Math.round(x * 2) / 2));
    if (!this.canPlaceTower(parcel, snapped)) {
      return { fits: false, reason: 'OUT_OF_BOUNDS', occupiedCells: [] };
    }
    const y = this.getTowerLandingY(parcel, snapped);
    this.placed.push({ parcel, gx: 0, gy: 0, x: snapped, y });
    parcel.towerX = snapped;
    parcel.towerY = y;
    this.tray.splice(trayIdx, 1);
    this.selectedTrayIndex = this.tray.length > 0 ? Math.min(trayIdx, this.tray.length - 1) : null;
    this.selectedPlacedIndex = this.placed.length - 1;
    return { fits: true, occupiedCells: [] };
  }

  /**
   * Re-settle every placed parcel by gravity in placement order, so removing a
   * middle parcel makes the ones above drop onto the new support surface.
   */
  private resettleTower(): void {
    const ordered = [...this.placed];
    this.placed = [];
    for (const item of ordered) {
      const y = this.getTowerLandingY(item.parcel, item.x ?? 0);
      item.y = y;
      item.parcel.towerY = y;
      this.placed.push(item);
    }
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
    if (
      this.getTowerHeight() + parcel.h > this.towerHeightLimit + 0.001 ||
      this.getMaxTowerOffset(parcel) < 0
    ) {
      parcel.w = prevW;
      parcel.h = prevH;
      return false;
    }
    parcel.rotated = !parcel.rotated;
    return true;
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
    let synergyPairs = 0;
    for (let i = 0; i < this.placed.length - 1; i++) {
      if (this.placed[i].parcel.colorCategory === this.placed[i + 1].parcel.colorCategory) {
        synergyPairs++;
      }
    }
    const heightReached = usedCells >= totalCells - 0.001;
    const loadRatio = this.getLoadRatio();
    // 满载 = 高度到顶 / 体积基本占满 / 托盘里剩下的件再也放不进来。
    // tray 为空时不再因为“放不下”而误判满载。
    const nothingFits = this.tray.length > 0 && !this.tray.some((p) => this.canPlaceAnywhere(p));
    const isFull = heightReached || loadRatio >= 0.9 || nothingFits;
    const synergyBonus = Math.round((baseFreight + baseTip) * synergyPairs * colorBonusRate);
    const fullLoadBonus = isFull ? Math.round((baseFreight + baseTip) * fullLoadMoneyBonus) : 0;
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
      totalEstimate: baseFreight + baseTip + synergyBonus + fullLoadBonus,
      hasLongParcel,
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
