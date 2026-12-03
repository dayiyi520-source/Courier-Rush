/**
 * Lightweight zero-GC particle system for GameCore.ts
 * Generates braking dust clouds, collision sparks, and success delivery confetti.
 */

export interface GameParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  type: 'dust' | 'spark' | 'confetti';
  spin: number;
  spinSpeed: number;
}

export class GameParticleSystem {
  private particles: GameParticle[] = [];
  private poolCapacity: number;

  constructor(capacity: number = 80) {
    this.poolCapacity = capacity;
    for (let i = 0; i < capacity; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 4,
        color: '#FFFFFF',
        life: 0,
        maxLife: 0.6,
        type: 'dust',
        spin: 0,
        spinSpeed: 0,
      });
    }
  }

  public resetAll(): void {
    for (const p of this.particles) {
      p.active = false;
    }
  }

  public emitDust(x: number, y: number, count: number = 6): void {
    let spawned = 0;
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.x = x + (Math.random() * 16 - 8);
      p.y = y + (Math.random() * 8 - 4);
      p.vx = (Math.random() * 2 - 1) * 35;
      p.vy = -15 - Math.random() * 25;
      p.size = 5 + Math.random() * 6;
      p.color = Math.random() < 0.5 ? 'rgba(214, 199, 174, 0.75)' : 'rgba(168, 142, 114, 0.65)';
      p.maxLife = 0.35 + Math.random() * 0.25;
      p.life = p.maxLife;
      p.type = 'dust';
      p.spin = Math.random() * Math.PI * 2;
      p.spinSpeed = (Math.random() * 2 - 1) * 4;

      spawned++;
      if (spawned >= count) break;
    }
  }

  public emitWaterSpray(x: number, y: number, count: number = 4): void {
    let spawned = 0;
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.x = x + (Math.random() * 14 - 7);
      p.y = y + (Math.random() * 6 - 3);
      p.vx = (Math.random() * 2 - 1) * 52;
      p.vy = -25 - Math.random() * 35;
      p.size = 2.5 + Math.random() * 2.5;
      p.color = Math.random() < 0.5 ? '#BAE6FD' : '#E0F2FE';
      p.maxLife = 0.22 + Math.random() * 0.16;
      p.life = p.maxLife;
      p.type = 'spark';
      p.spin = 0;
      p.spinSpeed = 0;

      spawned++;
      if (spawned >= count) break;
    }
  }

  public emitSparks(x: number, y: number, count: number = 12): void {
    let spawned = 0;
    const sparkColors = ['#FACC15', '#FB923C', '#EF4444', '#FFFFFF'];
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.x = x;
      p.y = y;
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 140;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd - 20;
      p.size = 2.5 + Math.random() * 3.5;
      p.color = sparkColors[Math.floor(Math.random() * sparkColors.length)];
      p.maxLife = 0.25 + Math.random() * 0.3;
      p.life = p.maxLife;
      p.type = 'spark';
      p.spin = 0;
      p.spinSpeed = 0;

      spawned++;
      if (spawned >= count) break;
    }
  }

  public emitConfetti(x: number, y: number, count: number = 22): void {
    let spawned = 0;
    const confettiColors = ['#4ADE80', '#38BDF8', '#FACC15', '#F43F5E', '#A78BFA', '#34D399'];
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.x = x + (Math.random() * 32 - 16);
      p.y = y + (Math.random() * 20 - 10);
      const ang = -Math.PI * 0.5 + (Math.random() * 1.2 - 0.6);
      const spd = 70 + Math.random() * 120;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd - 45;
      p.size = 5 + Math.random() * 5;
      p.color = confettiColors[Math.floor(Math.random() * confettiColors.length)];
      p.maxLife = 0.7 + Math.random() * 0.4;
      p.life = p.maxLife;
      p.type = 'confetti';
      p.spin = Math.random() * Math.PI * 2;
      p.spinSpeed = (Math.random() * 2 - 1) * 8;

      spawned++;
      if (spawned >= count) break;
    }
  }

  public update(dt: number): void {
    for (const p of this.particles) {
      if (!p.active) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += p.spinSpeed * dt;

      if (p.type === 'confetti') {
        p.vy += 120 * dt; // gravity
        p.vx *= 0.96; // air drag
      } else if (p.type === 'spark') {
        p.vy += 220 * dt;
      } else {
        // dust drifts upward & expands
        p.vy -= 15 * dt;
        p.size += dt * 8;
      }

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
      }
    }
  }

  public render(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const p of this.particles) {
      if (!p.active) continue;
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;

      if (p.type === 'confetti') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin);
        ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.7);
        ctx.restore();
      } else if (p.type === 'spark') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // dust puff
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}
