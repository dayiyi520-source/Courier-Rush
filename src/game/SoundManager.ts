/**
 * SoundManager module for 《这单真装不下了 / Courier Rush》.
 * Wraps PlatformAdapter.playSound to provide dedicated sound effect management
 * for collisions, acceleration, braking, horns, and delivery success.
 */

import { platform, SoundName } from './PlatformAdapter';

export class SoundManager {
  private static instance: SoundManager;

  public static getInstance(): SoundManager {
    if (!SoundManager.instance) {
      SoundManager.instance = new SoundManager();
    }
    return SoundManager.instance;
  }

  public play(name: SoundName): void {
    platform.playSound(name);
  }

  public playCollision(): void {
    this.play('crash');
  }

  public playBrake(): void {
    this.play('brake');
  }

  public playHorn(): void {
    this.play('horn');
  }

  public playDeliverySuccess(): void {
    this.play('deliver');
  }

  public playCombo(): void {
    this.play('combo');
  }

  public playUpgrade(): void {
    this.play('upgrade');
  }

  public playTap(): void {
    this.play('tap');
  }

  public playPack(): void {
    this.play('pack');
  }

  public playSeal(): void {
    this.play('seal');
  }

  public playTimeout(): void {
    this.play('timeout');
  }

  public playAlert(): void {
    this.play('alert');
  }

  public playTape(): void {
    this.play('tape');
  }

  public playDoorbell(): void {
    this.play('doorbell');
  }

  public playBark(): void {
    this.play('bark');
  }

  public setMuted(muted: boolean): void {
    platform.setMuted(muted);
  }

  public isMuted(): boolean {
    return platform.getMuted();
  }

  public setBgmEnabled(enabled: boolean): void {
    platform.setBgmEnabled(enabled);
  }

  public isBgmEnabled(): boolean {
    return platform.getBgmEnabled();
  }

  public setSfxEnabled(enabled: boolean): void {
    platform.setSfxEnabled(enabled);
  }

  public isSfxEnabled(): boolean {
    return platform.getSfxEnabled();
  }
}

export const soundManager = SoundManager.getInstance();
