/**
 * Real daily leaderboard client with offline fallback.
 *
 * The mini-game / web talks to server/leaderboard-server.mjs by default.
 * Set the `leaderboardApiUrl` storage key to a production HTTPS endpoint
 * (and add it to the WeChat request domain whitelist) without a rebuild.
 */
import { platform, LEADERBOARD_USE_CLOUD } from './PlatformAdapter';

export type LeaderboardTab = 'earnings' | 'tower' | 'single' | 'clean' | 'intact';
export type ChallengeMode = 'daily' | 'endless' | 'city';
export type LeaderboardStatus = 'idle' | 'loading' | 'online' | 'offline';

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  level: number;
  title: string;
  cityId?: string;
  earnings: number;
  tower: number;
  single: number;
  clean: number;
  intact: number;
  badge?: number;
  cityBestScore?: number;
  cityStreak?: number;
  cityBestStreak?: number;
  updatedAt?: number;
  rank?: number;
  isPlayer?: boolean;
}

export interface CityStandingEntry {
  cityId: string;
  score: number;
  riders: number;
  topRider?: string;
  topScore?: number;
  topStreak?: number;
  rank?: number;
}

export interface FestivalEntry {
  playerId: string;
  name: string;
  level: number;
  title: string;
  cityId?: string;
  score: number;
  rank?: number;
  isPlayer?: boolean;
}

export interface ChallengeEntry {
  playerId: string;
  name: string;
  level: number;
  title: string;
  cityId?: string;
  score: number;
  streak?: number;
  bestStreak?: number;
  tier?: number;
  rank?: number;
  isPlayer?: boolean;
}

export interface PercentileResult {
  date?: string;
  tab: LeaderboardTab;
  total: number;
  rank: number | null;
  percentile: number | null;
}

export interface LeaderboardRun {
  earnings: number;
  tower: number;
  single: number;
  clean: number;
  intact: number;
  level: number;
  title: string;
  cityId?: string;
  badge?: number;
  cityBestScore?: number;
  cityStreak?: number;
  cityBestStreak?: number;
}

export const DEFAULT_LEADERBOARD_API_URL = 'http://127.0.0.1:8787';
export const LEADERBOARD_CACHE_VERSION = 'v2_units';

function makeId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

class LeaderboardService {
  public readonly playerId: string;
  public readonly alias: string;
  public apiUrl: string;
  public status: LeaderboardStatus = 'idle';
  public entries: LeaderboardEntry[] = [];
  public tab: LeaderboardTab = 'earnings';
  public lastError: string = '';
  public festivalStatus: LeaderboardStatus = 'idle';
  public festivalEntries: FestivalEntry[] = [];
  public festivalId: string = '';
  public festivalLastError: string = '';
  public challengeBoards: Record<ChallengeMode, ChallengeEntry[]> = {
    daily: [],
    endless: [],
    city: [],
  };
  public challengeStatuses: Record<ChallengeMode, LeaderboardStatus> = {
    daily: 'idle',
    endless: 'idle',
    city: 'idle',
  };
  public challengeLastError: string = '';
  public cityStandings: CityStandingEntry[] = [];
  public cityStandingsStatus: LeaderboardStatus = 'idle';
  /** Global percentile for the endless board (no friend graph needed). */
  public challengePercentiles: Partial<
    Record<ChallengeMode, { total: number; rank: number | null; percentile: number | null }>
  > = {};
  /** Global percentile for the current player, refreshed when the board opens. */
  public percentile: Partial<Record<LeaderboardTab, PercentileResult>> = {};
  public percentileStatus: LeaderboardStatus = 'idle';

  constructor() {
    let id = platform.loadData<string>('leaderboardPlayerId', '');
    if (!id) {
      id = makeId();
      platform.saveData('leaderboardPlayerId', id);
    }
    this.playerId = id;
    let alias = platform.loadData<string>('leaderboardAlias', '');
    if (!alias) {
      alias = `老街骑手 ${id.slice(-4).toUpperCase()}`;
      platform.saveData('leaderboardAlias', alias);
    }
    this.alias = alias;
    // Cloud mode (when LEADERBOARD_USE_CLOUD is true) routes every request through
    // the aggregated cloud function via cloud:// URLs - the 9 call sites stay unchanged.
    // With the switch off (launch default) behaviour is identical to before.
    if (LEADERBOARD_USE_CLOUD && platform.isMiniGame()) {
      this.apiUrl = 'cloud://';
      return;
    }
    // Mini-game defaults to offline unless a backend URL is explicitly configured.
    // This avoids console ERR_CONNECTION_REFUSED noise during local DevTools testing.
    const defaultApi = platform.isMiniGame() ? '' : DEFAULT_LEADERBOARD_API_URL;
    this.apiUrl = platform.loadData<string>('leaderboardApiUrl', defaultApi);
  }

  public setAlias(alias: string): void {
    const clean = alias.trim().slice(0, 12) || this.alias;
    platform.saveData('leaderboardAlias', clean);
    // Runtime alias is readonly by design; a full rename UI is a future step.
  }

  private cacheKey(tab: LeaderboardTab): string {
    if (tab === 'tower') {
      return `leaderboardCache_${tab}_${LEADERBOARD_CACHE_VERSION}`;
    }
    return `leaderboardCache_${tab}`;
  }

  private festivalCacheKey(id: string): string {
    return `festivalBoardCache_${id}`;
  }

  private readFestivalCache(id: string): FestivalEntry[] {
    try {
      const cached = platform.loadData<{ entries?: FestivalEntry[] }>(
        this.festivalCacheKey(id),
        {}
      );
      return Array.isArray(cached.entries) ? cached.entries : [];
    } catch {
      return [];
    }
  }

  public async refreshFestival(id: string): Promise<void> {
    this.festivalId = id;
    if (!this.apiUrl) {
      this.festivalStatus = 'offline';
      this.festivalEntries = [];
      this.festivalLastError = '本地节日战绩榜 · 实时记录个人最佳';
      return;
    }
    this.festivalStatus = 'loading';
    this.festivalLastError = '';
    const data = await platform.getJson<{ entries?: FestivalEntry[] }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/festival/leaderboard?festivalId=${encodeURIComponent(id)}&limit=20`
    );
    if (data && Array.isArray(data.entries)) {
      this.festivalEntries = data.entries.map((entry) => ({
        ...entry,
        isPlayer: entry.playerId === this.playerId,
      }));
      this.festivalStatus = 'online';
      platform.saveData(this.festivalCacheKey(id), { entries: this.festivalEntries });
    } else {
      this.festivalEntries = this.readFestivalCache(id);
      this.festivalStatus = 'offline';
      this.festivalLastError = '当前为本地节日榜 · 记录实时保存';
    }
  }

  public async submitFestival(
    id: string,
    score: number,
    level: number,
    title: string
  ): Promise<void> {
    if (!this.apiUrl || score <= 0) return;
    void platform.postJson<{ ok?: boolean }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/festival/submit`,
      {
        festivalId: id,
        playerId: this.playerId,
        name: this.alias,
        level,
        title,
        score,
      }
    );
  }

  private readCache(tab: LeaderboardTab): LeaderboardEntry[] {
    try {
      const cached = platform.loadData<{ date?: string; version?: string; entries?: LeaderboardEntry[] }>(
        this.cacheKey(tab),
        {}
      );
      if (tab === 'tower' && cached.version && cached.version !== LEADERBOARD_CACHE_VERSION) {
        return [];
      }
      return Array.isArray(cached.entries) ? cached.entries : [];
    } catch {
      return [];
    }
  }

  public async refresh(tab: LeaderboardTab = this.tab): Promise<void> {
    this.tab = tab;
    void this.flushPending();
    if (!this.apiUrl) {
      this.status = 'offline';
      this.entries = this.readCache(tab);
      return;
    }
    this.status = 'loading';
    this.lastError = '';
    const url = `${this.apiUrl.replace(/\/$/, '')}/api/leaderboard?tab=${tab}&limit=20`;
    const data = await platform.getJson<{ date?: string; entries?: LeaderboardEntry[] }>(url);
    if (data && Array.isArray(data.entries)) {
      this.entries = data.entries.map((entry) => ({
        ...entry,
        isPlayer: entry.playerId === this.playerId,
      }));
      this.status = 'online';
      platform.saveData(this.cacheKey(tab), { date: data.date, version: LEADERBOARD_CACHE_VERSION, entries: this.entries });
    } else {
      this.entries = this.readCache(tab);
      this.status = 'offline';
      this.lastError = '当前为本地战绩榜 · 随时刷新个人新高';
    }
  }

  /**
   * Server-side percentile: how many players today this score beats.
   * Cheap by design - one aggregate query, no friend graph.
   */
  public async refreshPercentile(tab: LeaderboardTab, score: number): Promise<void> {
    if (!this.apiUrl) {
      this.percentileStatus = 'offline';
      delete this.percentile[tab];
      return;
    }
    this.percentileStatus = 'loading';
    const url = `${this.apiUrl.replace(/\/$/, '')}/api/percentile?tab=${tab}&score=${Math.max(0, Math.round(score))}`;
    const data = await platform.getJson<PercentileResult>(url);
    if (data && typeof data.total === 'number') {
      this.percentile[tab] = data;
      this.percentileStatus = 'online';
    } else {
      delete this.percentile[tab];
      this.percentileStatus = 'offline';
    }
  }

  public async submit(run: LeaderboardRun): Promise<void> {
    if (!this.apiUrl) return;
    const payload = {
      playerId: this.playerId,
      name: this.alias,
      level: run.level,
      title: run.title,
      cityId: run.cityId ?? 'sh',
      earnings: run.earnings,
      tower: run.tower,
      single: run.single,
      clean: run.clean,
      intact: run.intact,
      badge: run.badge ?? 0,
      cityBestScore: run.cityBestScore ?? 0,
      cityStreak: run.cityStreak ?? 0,
      cityBestStreak: run.cityBestStreak ?? 0,
    };
    const result = await platform.postJson<{ ok?: boolean }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/leaderboard/submit`,
      payload
    );
    if (!result?.ok) {
      // Keep the last run for a later retry (best-effort, no blocking).
      platform.saveData('leaderboardPending', payload);
      return;
    }
    platform.saveData('leaderboardPending', null);
  }

  public async refreshCityStandings(): Promise<void> {
    if (!this.apiUrl) {
      this.cityStandingsStatus = 'offline';
      this.cityStandings = [];
      return;
    }
    this.cityStandingsStatus = 'loading';
    const data = await platform.getJson<{ entries?: CityStandingEntry[] }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/city/leaderboard`
    );
    if (data && Array.isArray(data.entries)) {
      this.cityStandings = data.entries;
      this.cityStandingsStatus = 'online';
      platform.saveData('cityStandingsCache', { entries: this.cityStandings });
    } else {
      const cached = platform.loadData<{ entries?: CityStandingEntry[] }>('cityStandingsCache', {});
      this.cityStandings = Array.isArray(cached.entries) ? cached.entries : [];
      this.cityStandingsStatus = 'offline';
    }
  }

  public async flushPending(): Promise<void> {
    if (!this.apiUrl) return;
    const pending = platform.loadData<Record<string, unknown> | null>('leaderboardPending', null);
    if (!pending) return;
    const result = await platform.postJson<{ ok?: boolean }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/leaderboard/submit`,
      pending
    );
    if (result?.ok) platform.saveData('leaderboardPending', null);
  }

  public get playerEntry(): LeaderboardEntry | undefined {
    return this.entries.find((entry) => entry.isPlayer);
  }

  public get festivalPlayerEntry(): FestivalEntry | undefined {
    return this.festivalEntries.find((entry) => entry.isPlayer);
  }

  private challengeCacheKey(mode: ChallengeMode): string {
    return `challengeBoardCache_${mode}`;
  }

  public async refreshChallenge(mode: ChallengeMode): Promise<void> {
    if (!this.apiUrl) {
      this.challengeStatuses[mode] = 'offline';
      this.challengeBoards[mode] = [];
      this.challengeLastError = '本地挑战战绩榜 · 实时记录个人最佳';
      return;
    }
    this.challengeStatuses[mode] = 'loading';
    this.challengeLastError = '';
    const data = await platform.getJson<{ entries?: ChallengeEntry[] }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/challenge/leaderboard?mode=${mode}&limit=20`
    );
    if (data && Array.isArray(data.entries)) {
      this.challengeBoards[mode] = data.entries.map((entry) => ({
        ...entry,
        isPlayer: entry.playerId === this.playerId,
      }));
      this.challengeStatuses[mode] = 'online';
      platform.saveData(this.challengeCacheKey(mode), { entries: this.challengeBoards[mode] });
    } else {
      this.challengeStatuses[mode] = 'offline';
      this.challengeBoards[mode] = [];
      this.challengeLastError = '当前为本地挑战榜 · 记录实时保存';
    }
  }

  public async submitChallenge(
    mode: ChallengeMode,
    score: number,
    level: number,
    title: string,
    cityId?: string,
    extra?: { streak?: number; bestStreak?: number; tier?: number }
  ): Promise<void> {
    if (!this.apiUrl || score <= 0) return;
    void platform.postJson<{ ok?: boolean }>(
      `${this.apiUrl.replace(/\/$/, '')}/api/challenge/submit`,
      {
        mode,
        playerId: this.playerId,
        name: this.alias,
        level,
        title,
        cityId: cityId ?? 'sh',
        score,
        streak: extra?.streak ?? 0,
        bestStreak: extra?.bestStreak ?? 0,
        tier: extra?.tier ?? 1,
      }
    );
  }

  public async refreshChallengePercentile(mode: ChallengeMode, score: number): Promise<void> {
    if (!this.apiUrl) return;
    const url = `${this.apiUrl.replace(/\/$/, '')}/api/challenge/percentile?mode=${mode}&score=${Math.max(0, Math.round(score))}`;
    const data = await platform.getJson<{ total: number; rank: number | null; percentile: number | null }>(url);
    if (data && typeof data.total === 'number') {
      this.challengePercentiles[mode] = data;
    }
  }

  public challengePlayerEntry(mode: ChallengeMode): ChallengeEntry | undefined {
    return this.challengeBoards[mode].find((entry) => entry.isPlayer);
  }
}

export const leaderboard = new LeaderboardService();
