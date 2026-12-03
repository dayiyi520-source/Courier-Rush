/**
 * Real-calendar festival helpers. No DOM/wx: pure date + config logic.
 */
import { FESTIVALS, FestivalDef, FestivalId } from './GameConfig';
import { getRemoteConfig } from './Telemetry';

export type FestivalState = 'active' | 'upcoming' | 'ended';

export interface FestivalStatus {
  festival: FestivalDef;
  state: FestivalState;
  /** Human-readable date range, e.g. 12.01–01.15 */
  rangeLabel: string;
}

const parseMonthDay = (value: string): number => {
  const [m, d] = value.split('-').map(Number);
  return (m || 1) * 100 + (d || 1);
};

export function getFestivalStatus(festival: FestivalDef, date: Date = new Date()): FestivalState {
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const todayMd = (date.getMonth() + 1) * 100 + date.getDate();
  const startMd = parseMonthDay(festival.startMonthDay);
  const endMd = parseMonthDay(festival.endMonthDay);
  const active =
    startMd <= endMd
      ? todayMd >= startMd && todayMd <= endMd
      : todayMd >= startMd || todayMd <= endMd;
  if (active) return 'active';

  const [startMonth, startDay] = festival.startMonthDay.split('-').map(Number);
  const thisYearStart = new Date(date.getFullYear(), startMonth - 1, startDay);
  if (startMd <= endMd && thisYearStart >= today) return 'upcoming';

  let nextStart = thisYearStart;
  if (nextStart < today) {
    nextStart = new Date(date.getFullYear() + 1, startMonth - 1, startDay);
  }
  const daysUntil = Math.ceil((nextStart.getTime() - today.getTime()) / 86400000);
  return daysUntil <= 90 ? 'upcoming' : 'ended';
}

export function getEffectiveFestivals(): FestivalDef[] {
  const windows = getRemoteConfig().festivalWindows;
  return FESTIVALS.filter((festival) => windows[festival.id]?.enabled !== false).map((festival) => {
    const override = windows[festival.id];
    if (!override) return festival;
    return {
      ...festival,
      startMonthDay: override.startMonthDay,
      endMonthDay: override.endMonthDay,
    };
  });
}

export function getFestivalStatuses(date: Date = new Date()): FestivalStatus[] {
  return getEffectiveFestivals().map((festival) => ({
    festival,
    state: getFestivalStatus(festival, date),
    rangeLabel: `${festival.startMonthDay.replace('-', '.')}–${festival.endMonthDay.replace('-', '.')}`,
  }));
}

export function getActiveFestival(date: Date = new Date(), overrideId?: string | null): FestivalDef | null {
  if (overrideId) {
    const forced = FESTIVALS.find((f) => f.id === overrideId);
    if (forced) return forced;
  }
  return getEffectiveFestivals().find((f) => getFestivalStatus(f, date) === 'active') ?? null;
}

export function getFestivalById(id: FestivalId | null | undefined): FestivalDef | null {
  if (!id) return null;
  return FESTIVALS.find((f) => f.id === id) ?? null;
}
