/**
 * Daily loop: sign-in streak + one 30-second task + today's seed challenge.
 * No stamina, no energy, no login wall - just three small reasons to return.
 */
import { platform } from './PlatformAdapter';
import {
  DAILY_CHALLENGE_FIRST_CLEAR_COINS,
  DAILY_MODE_INRUN_COIN_CAP,
  ENDLESS_MODE_INRUN_COIN_CAP,
  CITY_MODE_INRUN_COIN_CAP,
  SPECIAL_QUEST_DAILY_LIMIT,
} from './GameConfig';

export type DailyTaskKind = 'deliver' | 'clean' | 'catch' | 'combo';

export interface DailyTask {
  kind: DailyTaskKind;
  title: string;
  goal: number;
  reward: number;
}

export interface DailyState {
  date: string;
  lastSignIn: string;
  streak: number;
  claimedDays: number[];
  /** Coins granted by today's sign-in, used by the optional 2x rewarded ad. */
  lastSignInReward: number;
  /** Whether today's sign-in coins have already been doubled. */
  signInDoubled: boolean;
  task: DailyTask;
  /** Progress inside the current run only; resets every time a run starts. */
  taskProgress: number;
  /** Best single-run progress today, used only for display. */
  taskBest: number;
  /** True once one run has met the goal. */
  taskReady: boolean;
  taskClaimed: boolean;
  taskRunActive: boolean;
  challengeDone: boolean;
  challengeClaimed: boolean;
  streakSkinUnlocked: boolean;
  /** Number of cleared 老街限时5单 runs today (drives 25% -> 12.5% -> 5% decay). */
  dailyChallengeClears: number;
  /** In-run fare-converted coins earned in 老街限时5单 today (excludes 180 first-clear bonus, capped at 300). */
  dailyChallengeInRunCoins: number;
  /** Number of settled 无尽冲分 runs with deliveries today (drives 10% -> 5% -> 2.5% decay). */
  endlessRuns: number;
  /** In-run fare-converted coins earned in 无尽冲分 today (capped at 300). */
  endlessInRunCoins: number;
  /** In-run repeat coins earned in 城市快递赛 today (tier reward + streak bonus + fare conversion, capped at 300). */
  cityChallengeInRunCoins: number;
  /** Completed 街坊特需 missions today (max 2/day; failed attempts do not consume). */
  specialQuestsCompleted: number;
  /** Today's active special quest neighbor roster (max 2, reset daily at 00:00, never accumulates). */
  dailySpecialQuestIds: string[];
}

export interface ModeInRunCoinGrant {
  granted: number;
  totalToday: number;
  cap: number;
  cappedBefore: boolean;
  cappedAfter: boolean;
  rate: number;
}

export interface DailyMission {
  date: string;
  /** Base level used for the map/district/mechanics; the mission is standalone. */
  baseLevel: number;
  goal: number;
  time: number;
}

export interface SignInResult {
  ok: boolean;
  reward: number;
  day: number;
  skin: boolean;
}

const SIGN_IN_REWARDS = [30, 40, 50, 60, 80, 100, 200];
export const SIGN_IN_SKIN_ID = 's7';
export const CHALLENGE_REWARD = DAILY_CHALLENGE_FIRST_CLEAR_COINS;

const TASK_POOL: DailyTask[] = [
  { kind: 'deliver', title: '送达 3 单', goal: 3, reward: 60 },
  { kind: 'clean', title: '零碰撞送达 2 单', goal: 2, reward: 80 },
  { kind: 'catch', title: '扑救 1 次掉件', goal: 1, reward: 60 },
  { kind: 'combo', title: '单局达成 4 连击', goal: 4, reward: 60 },
];

function formatKey(date: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function todayKey(): string {
  return formatKey(new Date());
}

function pickTask(key: string): DailyTask {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TASK_POOL[hash % TASK_POOL.length];
}

const EMPTY_STATE = (): DailyState => ({
  date: '',
  lastSignIn: '',
  streak: 0,
  claimedDays: [],
  lastSignInReward: 0,
  signInDoubled: false,
  task: TASK_POOL[0],
  taskProgress: 0,
  taskBest: 0,
  taskReady: false,
  taskClaimed: false,
  taskRunActive: false,
  challengeDone: false,
  challengeClaimed: false,
  streakSkinUnlocked: false,
  dailyChallengeClears: 0,
  dailyChallengeInRunCoins: 0,
  endlessRuns: 0,
  endlessInRunCoins: 0,
  cityChallengeInRunCoins: 0,
  specialQuestsCompleted: 0,
  dailySpecialQuestIds: [],
});

class DailySystem {
  private state: DailyState = EMPTY_STATE();
  private loaded = false;

  public reset(): void {
    this.state = EMPTY_STATE();
    this.loaded = false;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const saved = platform.loadData<Partial<DailyState> | null>('dailyState', null);
    if (saved && typeof saved === 'object') {
      this.state = { ...EMPTY_STATE(), ...saved };
    }
    this.rollover();
  }

  /** Internal midnight rollover; callers must have loaded the persisted state first. */
  private rollover(): void {
    const today = todayKey();
    if (this.state.date === today) return;
    this.state.date = today;
    this.state.task = pickTask(today);
    this.state.taskProgress = 0;
    this.state.taskBest = 0;
    this.state.taskReady = false;
    this.state.taskClaimed = false;
    this.state.taskRunActive = false;
    this.state.lastSignInReward = 0;
    this.state.signInDoubled = false;
    this.state.challengeDone = false;
    this.state.challengeClaimed = false;
    this.state.dailyChallengeClears = 0;
    this.state.dailyChallengeInRunCoins = 0;
    this.state.endlessRuns = 0;
    this.state.endlessInRunCoins = 0;
    this.state.cityChallengeInRunCoins = 0;
    this.state.specialQuestsCompleted = 0;
    this.state.dailySpecialQuestIds = [];
    this.save();
  }

  private save(): void {
    platform.saveData('dailyState', this.state);
  }

  /** Load once, then roll the date over if needed. Safe to call repeatedly. */
  public ensureToday(): void {
    this.ensureLoaded();
    this.rollover();
  }

  public get snapshot(): DailyState {
    this.ensureToday();
    return this.state;
  }

  /** Current fare-to-coin conversion rate for 老街限时5单: 1st 25%, 2nd 12.5%, 3rd+ 5%. */
  public getDailyChallengeCoinRate(runIndex?: number): number {
    this.ensureToday();
    const idx = runIndex ?? this.state.dailyChallengeClears;
    if (idx <= 0) return 0.25;
    if (idx === 1) return 0.125;
    return 0.05;
  }

  /** Records one cleared 老街限时5单 run's in-run fare conversion against today's 300 cap (excludes 180 first-clear). */
  public recordDailyChallengeInRunCoins(totalFare: number, minCoins: number): ModeInRunCoinGrant {
    this.ensureToday();
    const cap = DAILY_MODE_INRUN_COIN_CAP;
    const rate = this.getDailyChallengeCoinRate();
    const prev = Math.min(cap, Math.max(0, this.state.dailyChallengeInRunCoins));
    const cappedBefore = prev >= cap;
    const raw = totalFare > 0 ? Math.max(minCoins, Math.round(totalFare * rate)) : 0;
    const remaining = Math.max(0, cap - prev);
    const granted = Math.min(remaining, raw);
    this.state.dailyChallengeClears += 1;
    this.state.dailyChallengeInRunCoins = Math.min(cap, prev + granted);
    this.save();
    return {
      granted,
      totalToday: this.state.dailyChallengeInRunCoins,
      cap,
      cappedBefore,
      cappedAfter: this.state.dailyChallengeInRunCoins >= cap,
      rate,
    };
  }

  /** Current fare-to-coin conversion rate for 无尽冲分: 1st 10%, 2nd 5%, 3rd+ 2.5%. */
  public getEndlessCoinRate(runIndex?: number): number {
    this.ensureToday();
    const idx = runIndex ?? this.state.endlessRuns;
    if (idx <= 0) return 0.1;
    if (idx === 1) return 0.05;
    return 0.025;
  }

  /** Records one settled 无尽冲分 run's in-run fare conversion against today's 300 cap. */
  public recordEndlessInRunCoins(totalFare: number, minCoins: number): ModeInRunCoinGrant {
    this.ensureToday();
    const cap = ENDLESS_MODE_INRUN_COIN_CAP;
    const rate = this.getEndlessCoinRate();
    const prev = Math.min(cap, Math.max(0, this.state.endlessInRunCoins));
    const cappedBefore = prev >= cap;
    const raw = totalFare > 0 ? Math.max(minCoins, Math.round(totalFare * rate)) : 0;
    const remaining = Math.max(0, cap - prev);
    const granted = Math.min(remaining, raw);
    this.state.endlessRuns += 1;
    this.state.endlessInRunCoins = Math.min(cap, prev + granted);
    this.save();
    return {
      granted,
      totalToday: this.state.endlessInRunCoins,
      cap,
      cappedBefore,
      cappedAfter: this.state.endlessInRunCoins >= cap,
      rate,
    };
  }

  /** Records one cleared 城市快递赛 run's repeatable coins (tier reward + streak bonus + fare conversion) against today's 300 cap. */
  public recordCityChallengeInRunCoins(earnedCoins: number): ModeInRunCoinGrant {
    this.ensureToday();
    const cap = CITY_MODE_INRUN_COIN_CAP;
    const prev = Math.min(cap, Math.max(0, this.state.cityChallengeInRunCoins));
    const cappedBefore = prev >= cap;
    const raw = Math.max(0, Math.round(earnedCoins));
    const remaining = Math.max(0, cap - prev);
    const granted = Math.min(remaining, raw);
    this.state.cityChallengeInRunCoins = Math.min(cap, prev + granted);
    this.save();
    return {
      granted,
      totalToday: this.state.cityChallengeInRunCoins,
      cap,
      cappedBefore,
      cappedAfter: this.state.cityChallengeInRunCoins >= cap,
      rate: 0.1,
    };
  }

  /** Special quest daily cap: max 2 completed special quests per day. */
  public getSpecialQuestsCompletedToday(): number {
    this.ensureToday();
    return Math.max(0, this.state.specialQuestsCompleted);
  }

  public canStartSpecialQuest(): boolean {
    this.ensureToday();
    return this.state.specialQuestsCompleted < SPECIAL_QUEST_DAILY_LIMIT;
  }

  public recordSpecialQuestCompleted(): number {
    this.ensureToday();
    this.state.specialQuestsCompleted += 1;
    this.save();
    return this.state.specialQuestsCompleted;
  }

  /**
   * Returns today's capped Special Request neighbor roster (at most SPECIAL_QUEST_DAILY_LIMIT = 2).
   * Resets automatically at 00:00 so unfinished quests from previous days never accumulate.
   */
  public getDailySpecialQuestRoster(unlockedNeighborIds: string[]): string[] {
    this.ensureToday();
    const unlockedSet = new Set(unlockedNeighborIds);
    const cur = Array.isArray(this.state.dailySpecialQuestIds)
      ? this.state.dailySpecialQuestIds.filter((id) => unlockedSet.has(id))
      : [];
    let changed =
      !Array.isArray(this.state.dailySpecialQuestIds) ||
      cur.length !== this.state.dailySpecialQuestIds.length;

    if (cur.length > SPECIAL_QUEST_DAILY_LIMIT) {
      cur.length = SPECIAL_QUEST_DAILY_LIMIT;
      changed = true;
    }

    if (cur.length < SPECIAL_QUEST_DAILY_LIMIT && unlockedNeighborIds.length > cur.length) {
      const remaining = unlockedNeighborIds.filter((id) => !cur.includes(id));
      // Deterministic daily order seeded by todayKey() so roster rotates cleanly each day
      const dateKey = this.state.date || todayKey();
      const score = (id: string): number => {
        let h = 2166136261;
        const s = `${dateKey}:${id}`;
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      };
      remaining.sort((a, b) => score(a) - score(b));
      while (cur.length < SPECIAL_QUEST_DAILY_LIMIT && remaining.length > 0) {
        cur.push(remaining.shift()!);
        changed = true;
      }
    }

    if (changed) {
      this.state.dailySpecialQuestIds = cur;
      this.save();
    }
    return cur;
  }

  public needsSignIn(): boolean {
    this.ensureToday();
    return this.state.lastSignIn !== todayKey();
  }

  /** Next day in the current 7-day cycle (cumulative, gaps do not reset it). */
  public nextSignInDay(): number {
    const n = this.state.claimedDays.length;
    return n >= 7 ? 1 : n + 1;
  }

  public signIn(): SignInResult {
    this.ensureToday();
    const today = todayKey();
    if (this.state.lastSignIn === today) return { ok: false, reward: 0, day: 0, skin: false };
    if (this.state.claimedDays.length >= 7) this.state.claimedDays = [];
    const day = this.state.claimedDays.length + 1;
    this.state.streak += 1;
    this.state.lastSignIn = today;
    this.state.claimedDays.push(day);
    const reward = SIGN_IN_REWARDS[day - 1];
    this.state.lastSignInReward = reward;
    this.state.signInDoubled = false;
    this.save();
    const skin = day === 7;
    if (skin) {
      this.state.streakSkinUnlocked = true;
      this.save();
    }
    return { ok: true, reward, day, skin };
  }

  /** Starts a fresh single-run attempt for today's task. */
  public beginRun(): void {
    this.ensureLoaded();
    this.state.taskProgress = 0;
    this.state.taskRunActive = true;
    this.save();
  }

  public progress(kind: DailyTaskKind, amount: number): void {
    this.ensureLoaded();
    const s = this.state;
    if (!s.taskRunActive || s.taskClaimed || s.task.kind !== kind || amount <= 0) return;
    if (kind === 'combo') {
      s.taskProgress = Math.max(s.taskProgress, Math.min(s.task.goal, Math.round(amount)));
    } else {
      s.taskProgress = Math.min(s.task.goal, s.taskProgress + Math.round(amount));
    }
    s.taskBest = Math.max(s.taskBest, s.taskProgress);
    this.save();
  }

  /**
   * Closes the current run. A clean-task attempt only counts when the whole run
   * was collision-free; returns true when the task just became claimable.
   */
  public endRun(cleanRun: boolean): boolean {
    this.ensureLoaded();
    const s = this.state;
    if (!s.taskRunActive) return false;
    if (s.task.kind === 'clean' && !cleanRun) {
      s.taskProgress = 0;
    }
    const wasReady = s.taskReady;
    if (s.taskProgress >= s.task.goal) s.taskReady = true;
    s.taskRunActive = false;
    this.save();
    return !wasReady && s.taskReady;
  }

  public taskReady(): boolean {
    this.ensureLoaded();
    return !this.state.taskClaimed && this.state.taskReady;
  }

  public claimTask(): number {
    this.ensureLoaded();
    if (!this.taskReady()) return 0;
    this.state.taskClaimed = true;
    this.save();
    return this.state.task.reward;
  }

  /** Seeded standalone mission map: district + goal + time, detached from level progress. */
  public getMission(maxLevel: number): DailyMission {
    this.ensureToday();
    const date = todayKey();
    let hash = 0;
    for (const ch of date) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const cap = Math.max(1, Math.min(30, Math.max(1, maxLevel)));
    const baseLevel = 1 + (hash % cap);
    const goal = 2 + ((hash >>> 8) % 2);
    return { date, baseLevel, goal, time: 90 };
  }

  /** Marks today's mission map as completed (single run). */
  public completeTask(): boolean {
    this.ensureLoaded();
    if (this.state.taskReady) return false;
    this.state.taskReady = true;
    this.state.taskBest = this.state.task.goal;
    this.save();
    return true;
  }

  public markChallengeDone(): boolean {
    this.ensureLoaded();
    if (this.state.challengeDone) return false;
    this.state.challengeDone = true;
    this.save();
    return true;
  }

  public challengeReady(): boolean {
    this.ensureLoaded();
    return this.state.challengeDone && !this.state.challengeClaimed;
  }

  public claimChallenge(): number {
    this.ensureLoaded();
    if (!this.challengeReady()) return 0;
    this.state.challengeClaimed = true;
    this.save();
    return CHALLENGE_REWARD;
  }

  public hasClaimable(): boolean {
    this.ensureLoaded();
    return this.needsSignIn() || this.taskReady() || this.challengeReady();
  }

  /** Optional 2x via rewarded ad; the day-7 skin itself is never duplicated. */
  public claimSignInDouble(): number {
    this.ensureLoaded();
    if (this.state.signInDoubled || this.state.lastSignInReward <= 0) return 0;
    this.state.signInDoubled = true;
    this.save();
    return this.state.lastSignInReward;
  }

  public get signInRewards(): number[] {
    return SIGN_IN_REWARDS;
  }
}

export const dailySystem = new DailySystem();
