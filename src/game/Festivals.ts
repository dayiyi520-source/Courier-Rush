/**
 * Festival rotation: five events rotate every 3 days (15-day full cycle).
 *
 * Also provides:
 * - Live countdown & next-festival preview ("错过等15天")
 * - Cumulative festival badge tiers (铜章 / 银章 / 金章)
 * - Global co-op delivery milestone service with cloud-ready provider interface
 *   (defaults to deterministic local time curve + real personal contributions)
 */
import { FESTIVALS, FestivalDef, FestivalId } from './GameConfig';
import { platform } from './PlatformAdapter';

export type FestivalState = 'active' | 'upcoming';
export type FestivalBadgeTier = 0 | 1 | 2 | 3;

export const FESTIVAL_ROTATION_DAYS = 3;
export const FESTIVAL_CYCLE_DAYS = FESTIVALS.length * FESTIVAL_ROTATION_DAYS;
export const FESTIVAL_COOP_DEFAULT_GOAL = 50000;

/** Fixed local anchor; changing it rotates the whole schedule. */
const ROTATION_ANCHOR = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
const DAY_MS = 86400000;
const HOUR_MS = 3600000;

export interface FestivalStatus {
  festival: FestivalDef;
  state: FestivalState;
  /** 0 = currently active, 1 = next, ... */
  rotationIndex: number;
  daysUntilStart: number;
  daysRemaining: number;
  hoursRemaining: number;
  countdownLabel: string;
  rangeLabel: string;
}

export interface FestivalBadgeTierInfo {
  tier: FestivalBadgeTier;
  tierLabel: '' | '铜章' | '银章' | '金章';
  tone: 'locked' | 'bronze' | 'silver' | 'gold';
  clears: number;
  bestStars: number;
  nextHint: string;
}

export interface FestivalCoopSnapshot {
  festivalId: FestivalId;
  rotationKey: string;
  goalDeliveries: number;
  currentDeliveries: number;
  personalDeliveries: number;
  progressRatio: number;
  goalReached: boolean;
  participated: boolean;
  badgeClaimed: boolean;
  canClaimBadge: boolean;
  badgeLabel: string;
  source: 'local' | 'cloud';
}

/**
 * Cloud-ready global co-op interface.
 * WeChat Cloud Functions / backend can inject a live provider via `setFestivalCoopProvider(...)`
 * without touching GameCore rendering or state logic.
 */
export interface FestivalCoopProvider {
  readonly source: 'local' | 'cloud';
  getSnapshot(festivalId: FestivalId, now?: Date): FestivalCoopSnapshot;
  addContribution(festivalId: FestivalId, deliveries: number, now?: Date): FestivalCoopSnapshot;
  claimBadge(festivalId: FestivalId, now?: Date): { claimed: boolean; snapshot: FestivalCoopSnapshot };
  syncFromCloud?(festivalId: FestivalId, now?: Date): Promise<FestivalCoopSnapshot>;
}

const positiveMod = (n: number, m: number): number => ((n % m) + m) % m;

const startOfDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const formatShortDate = (date: Date): string =>
  `${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;

function rotationInfo(date: Date): {
  activeIndex: number;
  elapsedDays: number;
  daysRemaining: number;
  hoursRemaining: number;
  elapsedRatio: number;
  startDate: Date;
  endDate: Date;
  endExclusiveMs: number;
  dayIndex: number;
  rotationBlock: number;
} {
  const today = startOfDay(date);
  const dayIndex = Math.floor((today.getTime() - ROTATION_ANCHOR) / DAY_MS);
  const rotationBlock = Math.floor(dayIndex / FESTIVAL_ROTATION_DAYS);
  const activeIndex = positiveMod(rotationBlock, FESTIVALS.length);
  const elapsedDays = positiveMod(dayIndex, FESTIVAL_ROTATION_DAYS);
  const daysRemaining = FESTIVAL_ROTATION_DAYS - elapsedDays;
  const startDate = new Date(today.getTime() - elapsedDays * DAY_MS);
  const endDate = new Date(startDate.getTime() + (FESTIVAL_ROTATION_DAYS - 1) * DAY_MS);
  const endExclusiveMs = startDate.getTime() + FESTIVAL_ROTATION_DAYS * DAY_MS;
  const remainMs = Math.max(0, endExclusiveMs - date.getTime());
  const hoursRemaining = Math.max(1, Math.ceil(remainMs / HOUR_MS));
  const elapsedRatio = Math.max(
    0,
    Math.min(1, (date.getTime() - startDate.getTime()) / (FESTIVAL_ROTATION_DAYS * DAY_MS))
  );
  return {
    activeIndex,
    elapsedDays,
    daysRemaining,
    hoursRemaining,
    elapsedRatio,
    startDate,
    endDate,
    endExclusiveMs,
    dayIndex,
    rotationBlock,
  };
}

export function formatFestivalCountdown(date: Date = new Date()): string {
  const { endExclusiveMs } = rotationInfo(date);
  const remainMs = Math.max(0, endExclusiveMs - date.getTime());
  const totalMinutes = Math.max(1, Math.floor(remainMs / 60000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) {
    return `剩 ${days}天${hours}时`;
  }
  if (hours >= 1) {
    return `剩 ${hours}时${mins}分`;
  }
  return `剩 ${mins}分钟`;
}

export function getActiveFestival(
  date: Date = new Date(),
  overrideId?: string | null
): FestivalDef | null {
  if (overrideId) {
    const forced = FESTIVALS.find((f) => f.id === overrideId);
    if (forced) return forced;
  }
  return FESTIVALS[rotationInfo(date).activeIndex] ?? null;
}

export function getFestivalStatuses(
  date: Date = new Date(),
  overrideId?: string | null
): FestivalStatus[] {
  const info = rotationInfo(date);
  const forced =
    overrideId && FESTIVALS.some((f) => f.id === overrideId)
      ? FESTIVALS.findIndex((f) => f.id === overrideId)
      : -1;
  const activeIndex = forced >= 0 ? forced : info.activeIndex;
  const countdownLabel = formatFestivalCountdown(date);
  const activeStatusLabel = `本轮 ${formatShortDate(info.startDate)}–${formatShortDate(info.endDate)} · ${countdownLabel}`;

  return FESTIVALS.map((festival, arrayIndex) => {
    const rotationIndex = positiveMod(arrayIndex - activeIndex, FESTIVALS.length);
    const daysUntilStart =
      rotationIndex === 0
        ? 0
        : info.daysRemaining + (rotationIndex - 1) * FESTIVAL_ROTATION_DAYS;
    return {
      festival,
      state: (rotationIndex === 0 ? 'active' : 'upcoming') as FestivalState,
      rotationIndex,
      daysUntilStart,
      daysRemaining: rotationIndex === 0 ? info.daysRemaining : 0,
      hoursRemaining: rotationIndex === 0 ? info.hoursRemaining : 0,
      countdownLabel: rotationIndex === 0 ? countdownLabel : `${daysUntilStart}天后开启`,
      rangeLabel:
        rotationIndex === 0
          ? activeStatusLabel
          : `${daysUntilStart} 天后`,
    };
  }).sort((a, b) => a.rotationIndex - b.rotationIndex);
}

export function getNextFestivalPreview(
  date: Date = new Date(),
  overrideId?: string | null
): { nextFestival: FestivalDef; daysUntilStart: number; countdownLabel: string; previewLine: string } | null {
  const statuses = getFestivalStatuses(date, overrideId);
  const next = statuses[1];
  if (!next) return null;
  return {
    nextFestival: next.festival,
    daysUntilStart: next.daysUntilStart,
    countdownLabel: statuses[0]?.countdownLabel ?? formatFestivalCountdown(date),
    previewLine: `下期预告：${next.festival.name} · ${next.daysUntilStart}天后开启，错过等${FESTIVAL_CYCLE_DAYS}天`,
  };
}

export function getFestivalStatus(festival: FestivalDef, date: Date = new Date()): FestivalState {
  const active = getActiveFestival(date);
  return active?.id === festival.id ? 'active' : 'upcoming';
}

/** Stable key for one 3-day occurrence, used by first-clear reward & global co-op bucket. */
export function getFestivalRotationKey(date: Date = new Date()): string {
  const { startDate } = rotationInfo(date);
  return [
    startDate.getFullYear(),
    String(startDate.getMonth() + 1).padStart(2, '0'),
    String(startDate.getDate()).padStart(2, '0'),
  ].join('-');
}

export function getFestivalById(id: FestivalId | null | undefined): FestivalDef | null {
  if (!id) return null;
  return FESTIVALS.find((f) => f.id === id) ?? null;
}

/** Cumulative daily badge progression (counted max 1/day): 1 day = 铜章, 3 days = 银章, 6 days = 金章. */
export function getFestivalBadgeTier(clears: number, bestStars: number = 0): FestivalBadgeTierInfo {
  const safeClears = Math.max(0, Math.floor(clears));
  const safeStars = Math.max(0, Math.floor(bestStars));
  if (safeClears >= 6) {
    return {
      tier: 3,
      tierLabel: '金章',
      tone: 'gold',
      clears: safeClears,
      bestStars: safeStars,
      nextHint: '已升满金章',
    };
  }
  if (safeClears >= 3) {
    const need = Math.max(1, 6 - safeClears);
    return {
      tier: 2,
      tierLabel: '银章',
      tone: 'silver',
      clears: safeClears,
      bestStars: safeStars,
      nextHint: `再通 ${need} 天升金章`,
    };
  }
  if (safeClears >= 1) {
    const need = Math.max(1, 3 - safeClears);
    return {
      tier: 1,
      tierLabel: '铜章',
      tone: 'bronze',
      clears: safeClears,
      bestStars: safeStars,
      nextHint: `再通 ${need} 天升银章`,
    };
  }
  return {
    tier: 0,
    tierLabel: '',
    tone: 'locked',
    clears: 0,
    bestStars: safeStars,
    nextHint: '首通点亮铜章',
  };
}

export function getFestivalCoopBadgeLabel(festivalId: FestivalId): string {
  const fest = getFestivalById(festivalId);
  return fest ? `${fest.rewardBadge}·全服共庆` : '节日全服共庆';
}

interface LocalCoopRecord {
  personalDeliveries: number;
  badgeClaimed: boolean;
}

const COOP_STORAGE_KEY = 'festivalCoopStore';

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

class LocalFestivalCoopProvider implements FestivalCoopProvider {
  public readonly source = 'local' as const;

  private loadStore(): Record<string, LocalCoopRecord> {
    const raw = platform.loadData<Record<string, LocalCoopRecord> | null>(COOP_STORAGE_KEY, null);
    return raw && typeof raw === 'object' ? raw : {};
  }

  private saveStore(store: Record<string, LocalCoopRecord>): void {
    // Keep only the latest 10 rotation buckets so local save stays lean.
    const keys = Object.keys(store).sort();
    if (keys.length > 10) {
      for (const oldKey of keys.slice(0, keys.length - 10)) {
        delete store[oldKey];
      }
    }
    platform.saveData(COOP_STORAGE_KEY, store);
  }

  private bucketKey(festivalId: FestivalId, rotationKey: string): string {
    return `${festivalId}_${rotationKey}`;
  }

  /**
   * Deterministic local community delivery curve over the 3-day window:
   * - Starts lively (~18% on Day 1 morning) so players immediately feel "everyone is celebrating".
   * - Climbs smoothly with a gentle diurnal wave and crosses 100% by the final ~12 hours of Day 3.
   */
  private computeBaselineDeliveries(festivalId: FestivalId, date: Date): number {
    const info = rotationInfo(date);
    const seed = hashString(`${festivalId}:${getFestivalRotationKey(date)}`);
    const jitter = ((seed % 700) - 350); // ±350 deliveries variation per rotation
    // Normalize progress so t = 0.82 reaches 100% (smooth ease-out curve)
    const norm = Math.min(1, info.elapsedRatio / 0.82);
    const curve = 0.16 + 0.84 * (1 - Math.pow(1 - norm, 1.55));
    const diurnalWave = Math.sin(info.elapsedRatio * Math.PI * 6) * 0.012;
    const raw = Math.round(FESTIVAL_COOP_DEFAULT_GOAL * Math.min(1.06, Math.max(0.14, curve + diurnalWave))) + jitter;
    return Math.max(1200, raw);
  }

  public getSnapshot(festivalId: FestivalId, now: Date = new Date()): FestivalCoopSnapshot {
    const rotationKey = getFestivalRotationKey(now);
    const store = this.loadStore();
    const rec = store[this.bucketKey(festivalId, rotationKey)] ?? {
      personalDeliveries: 0,
      badgeClaimed: false,
    };
    const baseline = this.computeBaselineDeliveries(festivalId, now);
    const currentDeliveries = baseline + Math.max(0, rec.personalDeliveries);
    const goalDeliveries = FESTIVAL_COOP_DEFAULT_GOAL;
    const progressRatio = Math.min(1, currentDeliveries / goalDeliveries);
    const goalReached = currentDeliveries >= goalDeliveries;
    const participated = rec.personalDeliveries >= 1;
    const badgeClaimed = !!rec.badgeClaimed;
    return {
      festivalId,
      rotationKey,
      goalDeliveries,
      currentDeliveries,
      personalDeliveries: rec.personalDeliveries,
      progressRatio,
      goalReached,
      participated,
      badgeClaimed,
      canClaimBadge: goalReached && participated && !badgeClaimed,
      badgeLabel: getFestivalCoopBadgeLabel(festivalId),
      source: 'local',
    };
  }

  public addContribution(festivalId: FestivalId, deliveries: number, now: Date = new Date()): FestivalCoopSnapshot {
    const delta = Math.max(0, Math.floor(deliveries));
    if (delta > 0) {
      const rotationKey = getFestivalRotationKey(now);
      const store = this.loadStore();
      const key = this.bucketKey(festivalId, rotationKey);
      const prev = store[key] ?? { personalDeliveries: 0, badgeClaimed: false };
      store[key] = {
        personalDeliveries: prev.personalDeliveries + delta,
        badgeClaimed: prev.badgeClaimed,
      };
      this.saveStore(store);
    }
    return this.getSnapshot(festivalId, now);
  }

  public claimBadge(festivalId: FestivalId, now: Date = new Date()): { claimed: boolean; snapshot: FestivalCoopSnapshot } {
    const snap = this.getSnapshot(festivalId, now);
    if (!snap.canClaimBadge) {
      return { claimed: false, snapshot: snap };
    }
    const store = this.loadStore();
    const key = this.bucketKey(festivalId, snap.rotationKey);
    const prev = store[key] ?? { personalDeliveries: snap.personalDeliveries, badgeClaimed: false };
    store[key] = { ...prev, badgeClaimed: true };
    this.saveStore(store);
    return { claimed: true, snapshot: this.getSnapshot(festivalId, now) };
  }
}

let activeCoopProvider: FestivalCoopProvider = new LocalFestivalCoopProvider();

/** Mount a live WeChat Cloud / HTTP provider when server backend is connected. */
export function setFestivalCoopProvider(provider: FestivalCoopProvider): void {
  activeCoopProvider = provider;
}

export function getFestivalCoopSnapshot(festivalId: FestivalId, now: Date = new Date()): FestivalCoopSnapshot {
  return activeCoopProvider.getSnapshot(festivalId, now);
}

export function addFestivalCoopContribution(
  festivalId: FestivalId,
  deliveries: number,
  now: Date = new Date()
): FestivalCoopSnapshot {
  return activeCoopProvider.addContribution(festivalId, deliveries, now);
}

export function claimFestivalCoopBadge(
  festivalId: FestivalId,
  now: Date = new Date()
): { claimed: boolean; snapshot: FestivalCoopSnapshot } {
  return activeCoopProvider.claimBadge(festivalId, now);
}
