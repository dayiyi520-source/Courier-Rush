/**
 * Lightweight analytics + remote config for the mini game.
 *
 * - Events are queued locally (last 120) via PlatformAdapter so a build can be
 *   inspected in DevTools before a backend is wired.
 * - On WeChat, wx.reportAnalytics is also called when available.
 * - Remote config defaults can be overridden locally or by a real endpoint.
 */
import { platform } from './PlatformAdapter';

/** Set this to your HTTPS remote-config endpoint after adding it to the request domain whitelist. */
export const REMOTE_CONFIG_URL = '';

export interface RemoteConfig {
  /** Packing countdown seconds. */
  packingTime: number;
  /** Minimum patience for express orders once their gate spawns. */
  expressPatienceFloor: number;
  /** Kill switch for the L1-3 guided hints. */
  tutorialEnabled: boolean;
  /** Global multiplier for collision time penalties (0.5-1.5). */
  collisionTimeScale: number;
  /** Global multiplier for collision tower-risk gain (0.5-1.5). */
  collisionRiskScale: number;
}

const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  packingTime: 25,
  expressPatienceFloor: 9,
  tutorialEnabled: true,
  collisionTimeScale: 1,
  collisionRiskScale: 1,
};

let currentConfig: RemoteConfig = {
  ...DEFAULT_REMOTE_CONFIG,
  ...platform.loadData<Partial<RemoteConfig>>('remoteConfig', {}),
};

export function getRemoteConfig(): RemoteConfig {
  return currentConfig;
}

export async function refreshRemoteConfig(): Promise<void> {
  if (!REMOTE_CONFIG_URL) return;
  const data = await platform.fetchRemoteConfig(REMOTE_CONFIG_URL);
  if (!data) return;
  const next: RemoteConfig = { ...currentConfig };
  if (typeof data.packingTime === 'number') next.packingTime = Math.max(10, Math.min(60, data.packingTime));
  if (typeof data.expressPatienceFloor === 'number') {
    next.expressPatienceFloor = Math.max(5, Math.min(20, data.expressPatienceFloor));
  }
  if (typeof data.tutorialEnabled === 'boolean') next.tutorialEnabled = data.tutorialEnabled;
  if (typeof data.collisionTimeScale === 'number') {
    next.collisionTimeScale = Math.max(0.5, Math.min(1.5, data.collisionTimeScale));
  }
  if (typeof data.collisionRiskScale === 'number') {
    next.collisionRiskScale = Math.max(0.5, Math.min(1.5, data.collisionRiskScale));
  }
  currentConfig = next;
  platform.saveData('remoteConfig', currentConfig);
}

export function track(event: string, props?: Record<string, unknown>): void {
  platform.trackEvent(event, props);
}
