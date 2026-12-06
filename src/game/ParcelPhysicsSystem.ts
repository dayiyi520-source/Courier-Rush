/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * ParcelPhysicsSystem.ts
 *
 * 快递包裹真实 2.5D 弹跳动力学物理模拟系统
 *
 * 核心物理特性：
 * 1. 三维空间投影积分 (x: 屏幕水平, y: 透视路面深度, z: 离地高度)
 * 2. 重力加速度与地面对称碰撞恢复反弹 (Gravity & Coefficient of Restitution)
 * 3. 地面动态接触摩擦阻尼 (Surface Friction & Angular Drag)
 * 4. 真实空间投影阴影系统 (Dynamic Perspective Ground Shadow, 随 z 轴高度自适应扩散与变淡)
 * 5. 多材质包裹物理特性差异 (纸箱韧性回弹、易碎蛋糕震裂、冷链泡沫箱轻质弹跳)
 */

import { ParcelType } from './GameConfig';
import { viewportAdapter } from './ViewportAdapter';
import { spriteManager } from './SpriteManager';
import { ResourceManager } from './ResourceManager';

export interface BouncingParcel {
  id: number;
  active: boolean;
  name: string;
  type: ParcelType;
  // 3D 空间坐标
  x: number;          // 屏幕横向中心坐标
  y: number;          // 透视路面纵深投影坐标
  z: number;          // 垂直地表高度 (px, 0 为触地)
  // 3D 瞬时速度
  vx: number;         // 横向飞溅速度 (px/s)
  vy: number;         // 纵深相对移动速度 (px/s)
  vz: number;         // 垂直抛射速度 (px/s, 正值向上, 受重力衰减)
  // 旋转角物理
  rotation: number;   // 翻滚旋转弧度
  vRot: number;       // 角速度 (rad/s)
  // 包裹物理尺寸
  w: number;
  h: number;
  // 动力学材质属性
  restitution: number;// 弹性恢复系数 (0.3 ~ 0.65)
  friction: number;   // 地面滑动摩擦因数
  gravity: number;    // 重力加速度 (px/s²)
  bounceCount: number;// 弹跳触地累计次数
  broken: boolean;    // 是否碎裂 (易碎品落地破损)
  resting: boolean;   // 是否已完全静止于地面
  life: number;       // 静止后存留倒计时 (秒)
  maxLife: number;
  reason: 'collision' | 'miss_pickup' | 'tower_drop' | 'miss_gate';
}

export class ParcelPhysicsSystem {
  public parcels: BouncingParcel[] = [];
  private nextId: number = 1;

  constructor(poolSize: number = 16) {
    for (let i = 0; i < poolSize; i++) {
      this.parcels.push({
        id: i,
        active: false,
        name: '快递包裹',
        type: 'normal',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotation: 0,
        vRot: 0,
        w: 28,
        h: 20,
        restitution: 0.52,
        friction: 4.5,
        gravity: 740,
        bounceCount: 0,
        broken: false,
        resting: false,
        life: 2.2,
        maxLife: 2.2,
        reason: 'collision',
      });
    }
  }

  /**
   * 重置全部在途物理包裹
   */
  public reset(): void {
    for (const p of this.parcels) {
      p.active = false;
    }
  }

  /**
   * 抛射掉落包裹进物理模拟空间
   */
  public spawnDroppingParcel(params: {
    x: number;
    y: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    vRot?: number;
    name?: string;
    type?: ParcelType;
    w?: number;
    h?: number;
    reason?: 'collision' | 'miss_pickup' | 'tower_drop' | 'miss_gate';
  }): BouncingParcel | null {
    let p = this.parcels.find((item) => !item.active);
    if (!p) {
      // 循环复用最老的一个
      p = this.parcels[0];
    }

    const type = params.type ?? 'normal';
    p.id = this.nextId++;
    p.active = true;
    p.name = params.name ?? '急件包裹';
    p.type = type;
    p.x = params.x;
    p.y = params.y;
    p.z = Math.max(10, params.z ?? 45); // 初始离地高度 (默认从车尾货架约45px高度弹出)

    p.vx = params.vx ?? (Math.random() < 0.5 ? -1 : 1) * (110 + Math.random() * 110);
    p.vy = params.vy ?? -20 + Math.random() * 60;
    p.vz = params.vz ?? 240 + Math.random() * 140; // 初始向上弹射冲量
    p.rotation = (Math.random() - 0.5) * 0.5;
    p.vRot = params.vRot ?? (Math.random() - 0.5) * 12;

    p.w = params.w ?? (type === 'long' ? 44 : type === 'fragile' ? 30 : 26);
    p.h = params.h ?? (type === 'long' ? 18 : type === 'fragile' ? 24 : 20);

    // 根据不同包裹材质设定真实物理系数
    switch (type) {
      case 'fragile':
        p.restitution = 0.28; // 蛋糕易碎，吸收冲击，回弹低
        p.friction = 5.2;
        p.gravity = 720;
        break;
      case 'fresh':
        p.restitution = 0.44; // 冷链泡沫箱较轻，微弹
        p.friction = 4.2;
        p.gravity = 660;
        break;
      case 'fan':
        p.restitution = 0.65; // 橡胶/充气周边，弹性强
        p.friction = 3.8;
        p.gravity = 680;
        break;
      case 'long':
        p.restitution = 0.35; // 较重木质长条吉他盒，重沉落地
        p.friction = 5.8;
        p.gravity = 820;
        break;
      default:
        p.restitution = 0.50; // 标准加厚瓦楞纸箱，弹性中等
        p.friction = 4.6;
        p.gravity = 740;
        break;
    }

    p.bounceCount = 0;
    p.broken = false;
    p.resting = false;
    p.life = 2.4;
    p.maxLife = 2.4;
    p.reason = params.reason ?? 'collision';

    return p;
  }

  /**
   * 物理演进时步更新
   */
  public update(
    dt: number,
    roadSpeed: number,
    horizonY: number,
    roadHeight: number,
    onBounce?: (p: BouncingParcel, hitX: number, hitY: number, hardImpact: boolean) => void
  ): void {
    const ws = viewportAdapter.worldScale;

    for (let i = 0; i < this.parcels.length; i++) {
      const p = this.parcels[i];
      if (!p.active) continue;

      // 1. 垂直维度动力学 (Z 轴重力与反弹)
      if (!p.resting) {
        p.vz -= p.gravity * dt;
        p.z += p.vz * dt;

        // 触地碰撞判定 (Ground Impact at z <= 0)
        if (p.z <= 0) {
          p.z = 0;

          if (Math.abs(p.vz) > 42) {
            // --- 触发反弹 ---
            const hardImpact = Math.abs(p.vz) > 170;
            p.bounceCount++;
            p.vz = -p.vz * p.restitution;

            // 触地能量损失与摩擦阻尼
            p.vx *= 0.72;
            p.vy *= 0.75;
            p.vRot *= 0.65;

            // 易碎品重度触地碎裂判定
            if (p.type === 'fragile' && hardImpact) {
              p.broken = true;
            }

            if (onBounce) {
              onBounce(p, p.x, p.y, hardImpact);
            }
          } else {
            // --- 能量耗尽，停止弹跳，进入地面滑行/静止 ---
            p.z = 0;
            p.vz = 0;
            p.resting = true;
          }
        }
      }

      // 2. 水平与透视纵深位移 (X, Y 轴与路面相对速度)
      p.x += p.vx * dt;

      // 掉落路面的物体随路面向下滚动掠过屏幕
      const roadFollowSpeed = roadSpeed * 0.45;
      p.y += (p.vy + roadFollowSpeed) * dt;

      // 地面接触摩擦减速
      if (p.z === 0) {
        const decay = Math.max(0, 1 - p.friction * dt);
        p.vx *= decay;
        p.vy *= decay;
        p.vRot *= decay;
      }

      // 翻滚角度推进
      p.rotation += p.vRot * dt;

      // 3. 静止生命周期衰减或滑出屏幕回收
      if (p.resting) {
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
        }
      }

      // 飞出屏幕下边缘或超远端回收
      if (p.y > roadHeight + 80 * ws || p.y < horizonY - 20) {
        p.active = false;
      }
    }
  }

  /**
   * 2.5D 纯 Canvas 物理渲染管线
   * 包含：地面透视动态阴影 + 空中抛射带倾角立体包裹
   */
  public render(
    ctx: CanvasRenderingContext2D,
    horizonY: number,
    roadHeight: number,
    minY: number = -Infinity,
    maxY: number = Infinity
  ): void {
    const ws = viewportAdapter.worldScale;
    const spanY = Math.max(1, roadHeight - horizonY);

    for (let i = 0; i < this.parcels.length; i++) {
      const p = this.parcels[i];
      if (!p.active) continue;
      if (p.y <= minY || p.y > maxY) continue;

      // 透视深度缩放系数
      const depthT = Math.max(0.12, Math.min(1.2, (p.y - horizonY) / spanY));
      const scale = (0.32 + 0.72 * depthT) * ws;

      // 渐隐透明度 (寿命快结束时柔和淡出)
      const alpha = p.resting ? Math.min(1.0, p.life / 0.6) : 1.0;
      if (alpha <= 0.02) continue;

      ctx.save();
      ctx.globalAlpha = alpha;

      // ===================================================================
      // 1. 地表接触投影 (Ground Perspective Shadow)
      //    高度 z 越高，阴影面积越大、越虚浮暗淡；z 触地时阴影收缩、凝实变深
      // ===================================================================
      const heightElevation = Math.max(0, p.z);
      const elevationFactor = 1 / (1 + heightElevation * 0.012);
      const shadowW = p.w * scale * 1.15 * elevationFactor;
      const shadowH = p.h * scale * 0.55 * elevationFactor;
      const shadowOpacity = 0.42 * elevationFactor * alpha;

      ctx.fillStyle = `rgba(15, 23, 42, ${shadowOpacity})`;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, Math.max(2, shadowW), Math.max(1.5, shadowH), 0, 0, Math.PI * 2);
      ctx.fill();

      // ===================================================================
      // 2. 空中抛射立体包裹 (Airborne 2.5D Cel-Shaded Parcel Box)
      //    绘制在 (x, y - z) 处，随角速度旋转翻滚，触地瞬间轻微挤压形变
      // ===================================================================
      const renderY = p.y - heightElevation;
      const nearGroundSquash = !p.resting && p.z < 5 && p.bounceCount > 0 ? 0.12 : 0;

      ctx.save();
      ctx.translate(p.x, renderY);
      ctx.scale(scale * (1 + nearGroundSquash), scale * (1 - nearGroundSquash));
      ctx.rotate(p.rotation);

      this.drawStylizedBox(ctx, p);

      ctx.restore();
      ctx.restore();
    }
  }

  /**
   * 绘制不同材质包裹的国潮卡通造型（与主页/装箱区 2.5D 厚涂赛璐璐风格统一）
   */
  private drawStylizedBox(ctx: CanvasRenderingContext2D, p: BouncingParcel): void {
    const bw = p.w;
    const bh = p.h;
    const ink = spriteManager.inkColor;

    switch (p.type) {
      case 'fragile': {
        // --- 易碎粉红草莓蛋糕盒 ---
        spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 4.5, '#F9B6C4', '#E86A7A', 2.2);

        // 2.5D 顶盖高光条
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.fillRect(-bw / 2 + 2.5, -bh / 2 + 2, bw - 5, 3.2);

        // 白色奶油缎带与顶层草莓标
        ctx.fillStyle = '#FFFDF5';
        ctx.fillRect(-bw / 2 + 1, -bh / 2 + 4.5, bw - 2, 4);
        ctx.fillRect(-2.5, -bh / 2 + 1, 5, bh - 2);

        ctx.fillStyle = '#DC2626';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, -bh / 2 + 4.5, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ResourceManager.drawParcelFace(
          ctx,
          0,
          2,
          Math.min(bw, bh) * 0.56,
          p.broken ? 'cry' : 'scared',
          ink
        );

        // 碎裂破损贴图 (若已被重击触地砸裂)
        if (p.broken) {
          ctx.strokeStyle = '#991B1B';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(-8, -6);
          ctx.lineTo(-2, 2);
          ctx.lineTo(-5, 8);
          ctx.moveTo(4, -7);
          ctx.lineTo(8, 3);
          ctx.stroke();

          ctx.fillStyle = 'rgba(255, 253, 245, 0.92)';
          ctx.beginPath();
          ctx.arc(8, 5, 3, 0, Math.PI * 2);
          ctx.arc(-7, 6, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'fresh': {
        // --- 冷链保鲜浅蓝泡沫冰盒 ---
        spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 4.5, '#BFE4FA', '#5DAEE8', 2.2);

        // 顶盖高光与深蓝保鲜框线
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.fillRect(-bw / 2 + 2.5, -bh / 2 + 2, bw - 5, 3.2);
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-bw / 2 + 3, -bh / 2 + 3, bw - 6, bh - 6);

        // 矢量冰晶徽章 (替代生硬字符 '❄')
        ctx.save();
        ctx.translate(-bw * 0.25, -bh * 0.16);
        ctx.strokeStyle = '#E0F2FE';
        ctx.lineWidth = 1.6;
        for (let k = 0; k < 3; k++) {
          const ang = (k * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * -4, Math.sin(ang) * -4);
          ctx.lineTo(Math.cos(ang) * 4, Math.sin(ang) * 4);
          ctx.stroke();
        }
        ctx.restore();

        ResourceManager.drawParcelFace(
          ctx,
          2,
          2,
          Math.min(bw, bh) * 0.54,
          'cold',
          ink
        );
        break;
      }

      case 'long': {
        // --- 木质修长吉他/乐器琴盒 ---
        spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 5, '#F5D6A8', '#B0793A', 2.2);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(-bw / 2 + 3, -bh / 2 + 2, bw - 6, 3);

        // 琴盒铜扣与皮把手
        ctx.fillStyle = '#FACC15';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.1;
        ctx.fillRect(-bw / 2 + 5, -2.5, 4, 5);
        ctx.strokeRect(-bw / 2 + 5, -2.5, 4, 5);
        ctx.fillRect(bw / 2 - 9, -2.5, 4, 5);
        ctx.strokeRect(bw / 2 - 9, -2.5, 4, 5);

        ctx.fillStyle = '#78350F';
        ctx.fillRect(-5, -bh / 2 - 3, 10, 3.5);
        ctx.strokeRect(-5, -bh / 2 - 3, 10, 3.5);

        ResourceManager.drawParcelFace(
          ctx,
          0,
          1,
          Math.min(bw, bh) * 0.62,
          'dizzy',
          ink
        );
        break;
      }

      case 'fan': {
        // --- 家电落地电风扇纸箱 (奶油灰箱体 + 蓝白扇叶徽标) ---
        spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 4, '#F1F5F9', '#94A3B8', 2.2);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.fillRect(-bw / 2 + 2, -bh / 2 + 1.8, bw - 4, 3);

        // 左侧小风扇标识图章
        const iconX = -bw * 0.22;
        ctx.fillStyle = '#BAE6FD';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(iconX, 0, 5.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0284C7';
        for (let b = 0; b < 3; b++) {
          const a = (b * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.ellipse(iconX + Math.cos(a) * 2.2, Math.sin(a) * 2.2, 2.2, 1.1, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.arc(iconX, 0, 1.5, 0, Math.PI * 2);
        ctx.fill();

        ResourceManager.drawParcelFace(
          ctx,
          bw * 0.16,
          1.5,
          Math.min(bw, bh) * 0.5,
          p.resting ? 'worried' : 'scared',
          ink
        );
        break;
      }

      default: {
        // --- 经典瓦楞牛皮纸箱 ---
        spriteManager.drawCelPanel(ctx, -bw / 2, -bh / 2, bw, bh, 3.8, '#F3D3A4', '#C99A62', 2.2);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
        ctx.fillRect(-bw / 2 + 2.5, -bh / 2 + 1.8, bw - 5, 3);

        // 琥珀色封箱胶带
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(-bw / 2 + 1, -3, bw - 2, 5.5);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.0;
        ctx.strokeRect(-bw / 2 + 1, -3, bw - 2, 5.5);

        // 快递面单条形码贴纸
        ctx.fillStyle = '#FFFDF5';
        ctx.fillRect(-bw / 2 + 3.5, -bh / 2 + 3, 8.5, 5.5);
        ctx.fillStyle = '#334155';
        ctx.fillRect(-bw / 2 + 4.5, -bh / 2 + 4, 1.2, 3.5);
        ctx.fillRect(-bw / 2 + 6.5, -bh / 2 + 4, 2, 3.5);
        ctx.fillRect(-bw / 2 + 9.5, -bh / 2 + 4, 1.2, 3.5);

        ResourceManager.drawParcelFace(
          ctx,
          2.5,
          2,
          Math.min(bw, bh) * 0.52,
          p.resting ? 'worried' : 'scared',
          ink
        );
        break;
      }
    }
  }
}

export const parcelPhysics = new ParcelPhysicsSystem(16);
