/**
 * Festival rotation: five events rotate every 3 days.
 *
 * This replaces real-world calendar dates so every player gets to see every
 * festival within a 15-day cycle, regardless of when they install the game.
 */
import { FESTIVALS, FestivalDef, FestivalId } from './GameConfig';

export type FestivalState = 'active' | 'upcoming';

export const FESTIVAL_ROTATION_DAYS = 3;

/** Fixed local anchor; changing it rotates the whole schedule. */
const ROTATION_ANCHOR = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
const DAY_MS = 86400000;

export interface FestivalStatus {
  festival: FestivalDef;
  state: FestivalState;
  /** 0 = currently active, 1 = next, ... */
  rotationIndex: number;
  daysUntilStart: number;
  daysRemaining: number;
  rangeLabel: string;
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
  startDate: Date;
  endDate: Date;
  dayIndex: number;
} {
  const today = startOfDay(date);
  const dayIndex = Math.floor((today.getTime() - ROTATION_ANCHOR) / DAY_MS);
  const activeIndex = positiveMod(dayIndex, FESTIVALS.length);
  const elapsedDays = positiveMod(dayIndex, FESTIVAL_ROTATION_DAYS);
  const daysRemaining = FESTIVAL_ROTATION_DAYS - elapsedDays;
  const startDate = new Date(today.getTime() - elapsedDays * DAY_MS);
  const endDate = new Date(startDate.getTime() + (FESTIVAL_ROTATION_DAYS - 1) * DAY_MS);
  return { activeIndex, elapsedDays, daysRemaining, startDate, endDate, dayIndex };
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
  const activeStatusLabel = `本轮 ${formatShortDate(info.startDate)}–${formatShortDate(info.endDate)} · 剩 ${info.daysRemaining} 天`;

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
      rangeLabel:
        rotationIndex === 0
          ? activeStatusLabel
          : `${daysUntilStart} 天后`,
    };
  }).sort((a, b) => a.rotationIndex - b.rotationIndex);
}

export function getFestivalStatus(festival: FestivalDef, date: Date = new Date()): FestivalState {
  const active = getActiveFestival(date);
  return active?.id === festival.id ? 'active' : 'upcoming';
}

/** Stable key for one 3-day occurrence, used by the daily reward claim. */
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
