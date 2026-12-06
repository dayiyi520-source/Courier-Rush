/**
 * 2.5D Hierarchical Skeletal Animation Rig for Street Neighbor NPCs.
 * Pure Canvas 2D forward-kinematics rig (zero DOM dependencies, WeChat Mini Game safe).
 */

import { NeighborId } from './GameConfig';

export type NpcActionMode = 'auto' | 'idle' | 'wave' | 'phone' | 'signature' | 'walk';
export type ResolvedNpcAction = 'idle' | 'wave' | 'phone' | 'signature' | 'walk';

interface Vec2 {
  x: number;
  y: number;
}

interface ArmChainPose {
  upperAngle: number;
  elbowAngle: number;
  depth: 'front' | 'back';
  handPose: 'open' | 'fist' | 'grip' | 'peace';
}

interface LegChainPose {
  thighAngle: number;
  kneeAngle: number;
}

interface SkeletonPose {
  action: ResolvedNpcAction;
  rootX: number;
  rootY: number;
  torsoTilt: number;
  torsoScaleX: number;
  torsoScaleY: number;
  yaw: number; // -1..1 pseudo-3D turn
  headTilt: number;
  headPitch: number; // >0 bows head down, <0 lifts up
  eyeMode: 'open' | 'blink' | 'happy' | 'down' | 'squint';
  leftArm: ArmChainPose;
  rightArm: ArmChainPose;
  leftLeg: LegChainPose;
  rightLeg: LegChainPose;
  propPhase: number;
}

interface ArmFK {
  shoulder: Vec2;
  elbow: Vec2;
  hand: Vec2;
  totalAngle: number;
}

interface LegFK {
  hip: Vec2;
  knee: Vec2;
  ankle: Vec2;
}

const OUTLINE = '#3A2111';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** Forward kinematics for 2-segment limb where angle 0 points straight down (+Y). */
function solveArmFK(
  shoulder: Vec2,
  upperLen: number,
  foreLen: number,
  upperAngle: number,
  elbowAngle: number
): ArmFK {
  const elbow: Vec2 = {
    x: shoulder.x - Math.sin(upperAngle) * upperLen,
    y: shoulder.y + Math.cos(upperAngle) * upperLen,
  };
  const totalAngle = upperAngle + elbowAngle;
  const hand: Vec2 = {
    x: elbow.x - Math.sin(totalAngle) * foreLen,
    y: elbow.y + Math.cos(totalAngle) * foreLen,
  };
  return { shoulder, elbow, hand, totalAngle };
}

function solveLegFK(
  hip: Vec2,
  thighLen: number,
  shinLen: number,
  thighAngle: number,
  kneeAngle: number
): LegFK {
  const knee: Vec2 = {
    x: hip.x - Math.sin(thighAngle) * thighLen,
    y: hip.y + Math.cos(thighAngle) * thighLen,
  };
  const total = thighAngle + kneeAngle;
  const ankle: Vec2 = {
    x: knee.x - Math.sin(total) * shinLen,
    y: knee.y + Math.cos(total) * shinLen,
  };
  return { hip, knee, ankle };
}

/** Resolves `'auto'` into smooth cycling actions per character with staggered phase. */
function resolveAction(
  mode: NpcActionMode | undefined,
  waving: boolean,
  time: number,
  phaseSeed: number
): { action: ResolvedNpcAction; blend: number } {
  if (mode && mode !== 'auto') {
    return { action: mode, blend: 1 };
  }
  if (mode === undefined) {
    return { action: waving ? 'wave' : 'idle', blend: 1 };
  }
  // 'auto': cycle wave -> phone -> signature smoothly every ~2.7s
  const cycle: ResolvedNpcAction[] = ['wave', 'phone', 'signature'];
  const slotDur = 2.7;
  const t = Math.max(0, time + phaseSeed);
  const idx = Math.floor(t / slotDur) % cycle.length;
  const local = (t % slotDur) / slotDur;
  const blend = smoothstep(Math.min(1, local * 4.5));
  return { action: cycle[idx], blend };
}

/** Evaluates character-specific 2.5D skeletal joint angles for the current frame. */
function evaluateNpcSkeleton(
  id: NeighborId,
  mode: NpcActionMode | undefined,
  waving: boolean,
  time: number,
  phaseSeed: number
): SkeletonPose {
  const { action } = resolveAction(mode, waving, time, phaseSeed);
  const t = time + phaseSeed * 0.37;
  const breath = Math.sin(t * 3.6);
  const micro = Math.sin(t * 7.2);
  // Natural periodic blink every ~3.4s
  const blinkCycle = (t * 0.9 + phaseSeed * 0.5) % 3.4;
  const isBlinking = blinkCycle > 3.24;

  // Base neutral pose
  const pose: SkeletonPose = {
    action,
    rootX: Math.sin(t * 1.8) * 0.8,
    rootY: breath * 0.9,
    torsoTilt: Math.sin(t * 1.8) * 0.02,
    torsoScaleX: 1 + breath * 0.012,
    torsoScaleY: 1 - breath * 0.012,
    yaw: 0.14 + Math.sin(t * 1.5) * 0.06,
    headTilt: Math.sin(t * 2.1) * 0.04,
    headPitch: 0,
    eyeMode: isBlinking ? 'blink' : 'open',
    leftArm: {
      upperAngle: 0.24 + breath * 0.04,
      elbowAngle: -0.25,
      depth: 'front',
      handPose: 'open',
    },
    rightArm: {
      upperAngle: -0.24 - breath * 0.04,
      elbowAngle: 0.25,
      depth: 'front',
      handPose: 'open',
    },
    leftLeg: {
      thighAngle: 0.03,
      kneeAngle: -0.02,
    },
    rightLeg: {
      thighAngle: -0.03,
      kneeAngle: 0.02,
    },
    propPhase: t,
  };

  if (action === 'walk') {
    const stride = Math.sin(t * 7.5);
    const bounce = Math.abs(Math.cos(t * 7.5));
    pose.rootY = -bounce * 2.2;
    pose.torsoTilt = 0.06 + stride * 0.03;
    pose.yaw = 0.22;
    pose.leftLeg = {
      thighAngle: stride * 0.42,
      kneeAngle: stride < 0 ? -stride * 0.48 : 0.05,
    };
    pose.rightLeg = {
      thighAngle: -stride * 0.42,
      kneeAngle: stride > 0 ? stride * 0.48 : 0.05,
    };
    pose.leftArm = {
      upperAngle: -stride * 0.48 + 0.15,
      elbowAngle: -0.45,
      depth: stride > 0 ? 'back' : 'front',
      handPose: 'open',
    };
    pose.rightArm = {
      upperAngle: stride * 0.48 - 0.15,
      elbowAngle: 0.45,
      depth: stride < 0 ? 'back' : 'front',
      handPose: 'grip',
    };
    if (id === 'grandpa') {
      // Grandpa carries birdcage cleanly forward in right hand while strolling
      pose.rightArm = {
        upperAngle: -0.42 + stride * 0.08,
        elbowAngle: 0.85,
        depth: 'front',
        handPose: 'grip',
      };
    }
    return pose;
  }

  if (action === 'phone') {
    const tap = Math.sin(t * 14);
    pose.torsoTilt = 0.07;
    pose.yaw = 0.18;
    pose.headPitch = 0.22 + Math.sin(t * 2.5) * 0.03;
    pose.headTilt = -0.04;
    pose.eyeMode = isBlinking ? 'blink' : 'down';
    pose.rootY = breath * 0.6 + 0.8;

    if (id === 'grandpa') {
      // Grandpa holds phone in left hand, birdcage hangs safely from right hand
      pose.leftArm = {
        upperAngle: 0.34,
        elbowAngle: -1.85 + tap * 0.04,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.32,
        elbowAngle: 0.45,
        depth: 'front',
        handPose: 'grip',
      };
      pose.eyeMode = isBlinking ? 'blink' : 'squint';
    } else if (id === 'cat_cafe') {
      // Cradles cat in right arm while snapping photo/scrolling with left hand
      pose.rightArm = {
        upperAngle: -0.34,
        elbowAngle: 1.65,
        depth: 'front',
        handPose: 'grip',
      };
      pose.leftArm = {
        upperAngle: 0.46,
        elbowAngle: -2.05 + tap * 0.05,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'office_lady') {
      // Sleek one-hand phone check while holding iced coffee in left hand
      pose.leftArm = {
        upperAngle: 0.3,
        elbowAngle: -1.25,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.42,
        elbowAngle: 2.05 + tap * 0.05,
        depth: 'front',
        handPose: 'grip',
      };
    } else {
      // Two-handed phone scroll in front of chest!
      pose.leftArm = {
        upperAngle: 0.42,
        elbowAngle: -2.08 + tap * 0.04,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.42,
        elbowAngle: 2.08 - tap * 0.04,
        depth: 'front',
        handPose: 'grip',
      };
    }
    return pose;
  }

  if (action === 'wave') {
    const waveOsc = Math.sin(t * 8.5);
    pose.rootY = Math.abs(Math.sin(t * 4.25)) * -1.4;
    pose.torsoTilt = -0.04 + waveOsc * 0.025;
    pose.headTilt = 0.09 + waveOsc * 0.04;
    pose.headPitch = -0.05;
    pose.eyeMode = isBlinking ? 'blink' : id === 'grandpa' ? 'open' : 'happy';

    // Left arm raised high and waving joyfully!
    pose.leftArm = {
      upperAngle: 2.08 + waveOsc * 0.14,
      elbowAngle: 0.56 + waveOsc * 0.34,
      depth: 'front',
      handPose: id === 'skater_boy' ? 'peace' : 'open',
    };

    // Right arm holds each character's signature prop cleanly without disappearing!
    if (id === 'mask_girl') {
      pose.rightArm = {
        upperAngle: -0.34,
        elbowAngle: 1.48,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'programmer') {
      pose.rightArm = {
        upperAngle: -0.42,
        elbowAngle: 1.65,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'grandpa') {
      pose.rightArm = {
        upperAngle: -0.48,
        elbowAngle: 0.72,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'coach') {
      pose.rightArm = {
        upperAngle: -0.55,
        elbowAngle: 1.35 + micro * 0.1,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'auntie_lin') {
      pose.rightArm = {
        upperAngle: -0.38,
        elbowAngle: 1.58,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'cat_cafe') {
      pose.rightArm = {
        upperAngle: -0.36,
        elbowAngle: 1.72,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'skater_boy') {
      pose.rightArm = {
        upperAngle: -0.45,
        elbowAngle: 0.65,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'fishmonger' || id === 'porter' || id === 'dockworker') {
      pose.rightArm = {
        upperAngle: -0.42,
        elbowAngle: 1.55,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'tower_guard' || id === 'station_attendant') {
      pose.rightArm = {
        upperAngle: -0.46,
        elbowAngle: 1.38,
        depth: 'front',
        handPose: 'grip',
      };
    } else if (id === 'esports_manager' || id === 'drone_pilot') {
      pose.rightArm = {
        upperAngle: -0.48,
        elbowAngle: 1.72,
        depth: 'front',
        handPose: 'grip',
      };
    } else {
      // office_lady: raises iced coffee slightly in greeting
      pose.rightArm = {
        upperAngle: -0.48,
        elbowAngle: 1.65,
        depth: 'front',
        handPose: 'grip',
      };
    }
    return pose;
  }

  // 'signature' or 'idle': character-defining animated posture
  const isSig = action === 'signature';
  switch (id) {
    case 'mask_girl': {
      // Cradling strawberry cake box with both arms cleanly wrapped around its sides
      const sway = Math.sin(t * 3.2) * 0.04;
      pose.torsoTilt = sway;
      pose.headTilt = isSig ? 0.1 : 0.04;
      pose.eyeMode = isBlinking ? 'blink' : isSig ? 'happy' : 'open';
      pose.leftArm = {
        upperAngle: 0.44,
        elbowAngle: -1.78,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.44,
        elbowAngle: 1.78,
        depth: 'front',
        handPose: 'grip',
      };
      break;
    }
    case 'programmer': {
      // Frantic laptop typing in front of chest + hunched coder posture
      const typeL = isSig ? Math.sin(t * 20) * 0.12 : Math.sin(t * 10) * 0.04;
      const typeR = isSig ? Math.cos(t * 20) * 0.12 : Math.cos(t * 10) * 0.04;
      pose.torsoTilt = 0.08;
      pose.headPitch = 0.12;
      pose.eyeMode = isBlinking ? 'blink' : 'squint';
      pose.leftArm = {
        upperAngle: 0.4,
        elbowAngle: -1.85 + typeL,
        depth: 'front',
        handPose: 'open',
      };
      pose.rightArm = {
        upperAngle: -0.4,
        elbowAngle: 1.85 + typeR,
        depth: 'front',
        handPose: 'open',
      };
      break;
    }
    case 'grandpa': {
      // Fanning gently with bamboo fan in left hand, holding swaying birdcage in right hand
      const fanWave = isSig ? Math.sin(t * 7.5) * 0.32 : Math.sin(t * 3.5) * 0.12;
      pose.leftArm = {
        upperAngle: 0.52,
        elbowAngle: -1.55 + fanWave,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.5,
        elbowAngle: 0.8 + Math.sin(t * 4) * 0.08,
        depth: 'front',
        handPose: 'grip',
      };
      break;
    }
    case 'coach': {
      // Classic connected bicep flex pose!
      const flexPulse = isSig ? Math.sin(t * 6) * 0.14 : Math.sin(t * 3) * 0.05;
      pose.torsoTilt = -0.05;
      pose.torsoScaleX = 1.04 + flexPulse * 0.12;
      pose.headTilt = -0.06;
      pose.eyeMode = isBlinking ? 'blink' : isSig ? 'happy' : 'open';
      pose.leftArm = {
        upperAngle: 1.56,
        elbowAngle: 1.72 + flexPulse,
        depth: 'front',
        handPose: 'fist',
      };
      pose.rightArm = isSig
        ? {
            upperAngle: -1.56,
            elbowAngle: -1.72 - flexPulse,
            depth: 'front',
            handPose: 'fist',
          }
        : {
            upperAngle: -0.46,
            elbowAngle: 1.45,
            depth: 'front',
            handPose: 'grip',
          };
      break;
    }
    case 'auntie_lin': {
      // Gently lifting/shaking steaming bamboo steamer with both hands!
      const lift = isSig ? Math.sin(t * 5) * 0.08 : 0;
      pose.eyeMode = isBlinking ? 'blink' : 'happy';
      pose.leftArm = {
        upperAngle: 0.48,
        elbowAngle: -1.72 - lift,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.48,
        elbowAngle: 1.72 + lift,
        depth: 'front',
        handPose: 'grip',
      };
      break;
    }
    case 'cat_cafe': {
      // Cozy sway cradling chubby orange tabby cat
      const cuddle = Math.sin(t * 3.2) * 0.06;
      pose.torsoTilt = cuddle;
      pose.headTilt = isSig ? -0.12 + cuddle : -0.05;
      pose.eyeMode = isBlinking ? 'blink' : 'happy';
      pose.leftArm = {
        upperAngle: 0.44,
        elbowAngle: -1.74,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.44,
        elbowAngle: 1.74,
        depth: 'front',
        handPose: 'grip',
      };
      break;
    }
    case 'skater_boy': {
      // Cool skater stance: right hand holds angled skateboard, left hand throws peace/cap tilt
      const lean = isSig ? Math.sin(t * 3.8) * 0.09 : 0.03;
      pose.torsoTilt = -0.07 + lean;
      pose.yaw = 0.25;
      pose.leftLeg = { thighAngle: 0.16, kneeAngle: -0.18 };
      pose.rightLeg = { thighAngle: -0.18, kneeAngle: 0.18 };
      pose.leftArm = isSig
        ? {
            upperAngle: 1.35 + Math.sin(t * 4) * 0.12,
            elbowAngle: 0.95,
            depth: 'front',
            handPose: 'peace',
          }
        : {
            upperAngle: 0.38,
            elbowAngle: -0.65,
            depth: 'front',
            handPose: 'open',
          };
      pose.rightArm = {
        upperAngle: -0.48,
        elbowAngle: 0.62,
        depth: 'front',
        handPose: 'grip',
      };
      break;
    }
    case 'office_lady': {
      // Sipping iced cold brew gracefully with right hand, holding clutch/tablet in left
      const sip = isSig ? (Math.sin(t * 2.8) * 0.5 + 0.5) * 0.35 : 0;
      pose.yaw = 0.18;
      pose.headTilt = sip * 0.15;
      pose.leftArm = {
        upperAngle: 0.34,
        elbowAngle: -1.45,
        depth: 'front',
        handPose: 'grip',
      };
      pose.rightArm = {
        upperAngle: -0.42 - sip * 0.25,
        elbowAngle: 1.7 + sip * 0.55,
        depth: 'front',
        handPose: 'grip',
      };
      break;
    }
    case 'fishmonger': {
      // Holding bamboo fish basket steadily with both hands + cheerful nod
      const sway = Math.sin(t * 3.4) * 0.05;
      pose.torsoTilt = sway;
      pose.eyeMode = isBlinking ? 'blink' : 'happy';
      pose.leftArm = { upperAngle: 0.44, elbowAngle: -1.68, depth: 'front', handPose: 'grip' };
      pose.rightArm = { upperAngle: -0.44, elbowAngle: 1.68, depth: 'front', handPose: 'grip' };
      break;
    }
    case 'dockworker':
    case 'porter': {
      // Strong stance hauling rope/crate with rhythmic heave
      const heave = isSig ? Math.sin(t * 4.5) * 0.08 : 0;
      pose.torsoTilt = -0.04 + heave;
      pose.torsoScaleX = 1.03;
      pose.leftArm = { upperAngle: 0.42, elbowAngle: -1.55 - heave, depth: 'front', handPose: 'grip' };
      pose.rightArm = { upperAngle: -0.42, elbowAngle: 1.55 + heave, depth: 'front', handPose: 'grip' };
      break;
    }
    case 'station_attendant':
    case 'tower_guard': {
      // Alert posture with clipboard in left hand, stamp/baton in right
      pose.torsoTilt = 0.02;
      pose.eyeMode = isBlinking ? 'blink' : isSig ? 'happy' : 'open';
      pose.leftArm = { upperAngle: 0.38, elbowAngle: -1.62, depth: 'front', handPose: 'grip' };
      pose.rightArm = { upperAngle: -0.42, elbowAngle: 1.38 + (isSig ? Math.sin(t * 5) * 0.14 : 0), depth: 'front', handPose: 'grip' };
      break;
    }
    case 'esports_manager': {
      // Hype gamer gesture with energy drink
      const hype = isSig ? Math.sin(t * 7) * 0.15 : 0;
      pose.headTilt = -0.06 + hype * 0.2;
      pose.eyeMode = isBlinking ? 'blink' : 'happy';
      pose.leftArm = { upperAngle: 0.36, elbowAngle: -0.75, depth: 'front', handPose: 'peace' };
      pose.rightArm = { upperAngle: -0.46, elbowAngle: 1.75 + hype, depth: 'front', handPose: 'grip' };
      break;
    }
    case 'drone_pilot': {
      // Operating dual-stick drone controller while watching hovering drone
      pose.headPitch = -0.14;
      pose.eyeMode = isBlinking ? 'blink' : 'open';
      pose.leftArm = { upperAngle: 0.45, elbowAngle: -1.9, depth: 'front', handPose: 'grip' };
      pose.rightArm = { upperAngle: -0.35, elbowAngle: 1.35 + Math.sin(t * 3.5) * 0.08, depth: 'front', handPose: 'open' };
      break;
    }
  }

  return pose;
}

/** Draws a 2-pass cel-shaded 2-segment limb with seamless elbow/knee joint continuity. */
function drawArmBoneChain(
  ctx: CanvasRenderingContext2D,
  fk: ArmFK,
  upperThickness: number,
  foreThickness: number,
  upperColor: string,
  foreColor: string,
  skinColor: string,
  handPose: ArmChainPose['handPose'],
  isBicepFlex: boolean = false,
  cuffColor?: string
): void {
  const { shoulder, elbow, hand } = fk;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 1: Continuous dark cel outline around full arm chain
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = Math.max(upperThickness, foreThickness) + 4.2;
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(elbow.x, elbow.y);
  ctx.lineTo(hand.x, hand.y);
  ctx.stroke();

  // Pass 2a: Forearm fill (drawn first so upper-arm sleeve overlaps cleanly if different color)
  ctx.strokeStyle = foreColor;
  ctx.lineWidth = foreThickness;
  ctx.beginPath();
  ctx.moveTo(elbow.x, elbow.y);
  ctx.lineTo(hand.x, hand.y);
  ctx.stroke();

  // Pass 2b: Upper arm fill
  ctx.strokeStyle = upperColor;
  ctx.lineWidth = upperThickness;
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(elbow.x, elbow.y);
  ctx.stroke();

  // Optional flexed bicep peak for Coach!
  if (isBicepFlex) {
    const midX = lerp(shoulder.x, elbow.x, 0.52);
    const midY = lerp(shoulder.y, elbow.y, 0.52) - 2.2;
    ctx.fillStyle = upperColor;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(midX, midY, upperThickness * 0.54, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
  }

  // Optional sleeve cuff / sweatband around elbow or wrist
  if (cuffColor) {
    const cuffX = upperColor !== foreColor ? elbow.x : lerp(elbow.x, hand.x, 0.78);
    const cuffY = upperColor !== foreColor ? elbow.y : lerp(elbow.y, hand.y, 0.78);
    ctx.fillStyle = cuffColor;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cuffX, cuffY, foreThickness * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Hand socket with thumb / gesture detail
  ctx.fillStyle = skinColor;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.8;
  const r = handPose === 'fist' ? 3.8 : 3.4;
  ctx.beginPath();
  ctx.arc(hand.x, hand.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (handPose === 'peace') {
    const dir = fk.totalAngle >= 0 ? -1 : 1;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(hand.x, hand.y - 1);
    ctx.lineTo(hand.x + dir * 2.5, hand.y - 6.5);
    ctx.moveTo(hand.x, hand.y - 1);
    ctx.lineTo(hand.x - dir * 1.6, hand.y - 6.8);
    ctx.stroke();
    ctx.strokeStyle = skinColor;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }

  ctx.restore();
}

/** Draws a 2-segment leg chain + shoe anchored at the ankle. */
function drawLegBoneChain(
  ctx: CanvasRenderingContext2D,
  fk: LegFK,
  pantsColor: string,
  shoeColor: string,
  isDarkerBack: boolean = false,
  shoeStyle: 'slipper' | 'sneaker' | 'heel' = 'sneaker'
): void {
  const { hip, knee, ankle } = fk;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outline pass
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(hip.x, hip.y);
  ctx.lineTo(knee.x, knee.y);
  ctx.lineTo(ankle.x, ankle.y);
  ctx.stroke();

  // Pants fill pass
  ctx.strokeStyle = pantsColor;
  ctx.lineWidth = 7.2;
  ctx.beginPath();
  ctx.moveTo(hip.x, hip.y);
  ctx.lineTo(knee.x, knee.y);
  ctx.lineTo(ankle.x, ankle.y);
  ctx.stroke();

  if (isDarkerBack) {
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.stroke();
  }

  // Shoe at ankle
  ctx.fillStyle = shoeColor;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2;
  if (shoeStyle === 'slipper') {
    ctx.beginPath();
    ctx.ellipse(ankle.x, ankle.y + 2, 5.6, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (shoeStyle === 'heel') {
    ctx.beginPath();
    ctx.roundRect(ankle.x - 4, ankle.y - 1, 8.2, 4.2, 2);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.roundRect(ankle.x - 4.4, ankle.y - 1, 8.8, 4.8, 2.2);
    ctx.fill();
    ctx.stroke();
    // White sole trim
    ctx.fillStyle = '#FFFDF5';
    ctx.fillRect(ankle.x - 3.4, ankle.y + 2.1, 6.8, 1.3);
  }

  ctx.restore();
}

/** Draws a glowing smartphone anchored cleanly to hand(s). */
function drawHeldPhone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  caseColor: string,
  screenColor: string,
  rabbitEars: boolean = false,
  pawPrint: boolean = false
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.7;

  if (rabbitEars) {
    ctx.fillStyle = caseColor;
    ctx.beginPath();
    ctx.ellipse(-2.3, -7, 1.8, 3.6, -0.18, 0, Math.PI * 2);
    ctx.ellipse(2.3, -7, 1.8, 3.6, 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = caseColor;
  ctx.beginPath();
  ctx.roundRect(-4.6, -6, 9.2, 12, 2.2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = screenColor;
  ctx.fillRect(-3.3, -4.4, 6.6, 8.2);

  // Screen light gleam lines
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(-2.4, -3.2, 4.8, 1.4);
  ctx.fillRect(-2.4, -0.8, 3.2, 1.2);

  if (pawPrint) {
    ctx.fillStyle = '#FB923C';
    ctx.beginPath();
    ctx.arc(0, 2.2, 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Draws 2.5D head with pitch/yaw facial projection, blink/expression eyes, and accessories. */
function drawHead25D(
  ctx: CanvasRenderingContext2D,
  id: NeighborId,
  pose: SkeletonPose,
  skinColor: string
): void {
  const faceX = pose.yaw * 3.2;
  const faceY = pose.headPitch * 11.5;

  ctx.save();
  ctx.translate(pose.yaw * 1.4, -18.5);
  ctx.rotate(pose.headTilt);
  ctx.translate(0, -7.5);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Back hair layers (before head circle)
  if (id === 'mask_girl') {
    ctx.fillStyle = '#6B4423';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-faceX * 0.3, -11.8 - faceY * 0.2, 6.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'auntie_lin') {
    ctx.fillStyle = '#1C1917';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-faceX * 0.25, -10.5 - faceY * 0.2, 5.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Silver hairpin
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-7.5, -11.5 - faceY * 0.2);
    ctx.lineTo(7.5, -9.5 - faceY * 0.2);
    ctx.stroke();
  }

  // Head base sphere
  const headR = id === 'mask_girl' ? 11.4 : id === 'office_lady' || id === 'cat_cafe' ? 10.6 : 11.1;
  ctx.fillStyle = skinColor;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.arc(0, 0, headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Subtle phone-screen glow across cheeks when looking at phone!
  if (pose.action === 'phone') {
    ctx.fillStyle = id === 'programmer' ? 'rgba(56, 189, 248, 0.24)' : 'rgba(251, 207, 232, 0.28)';
    ctx.beginPath();
    ctx.ellipse(faceX, faceY + 3, 7.5, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Character-specific head coverings / sheet mask / hair / accessories
  if (id === 'mask_girl') {
    // Mint hydrating sheet mask shifted subtly by 2.5D head pitch/yaw
    ctx.fillStyle = '#86EFAC';
    ctx.strokeStyle = '#22C55E';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(faceX * 0.65, faceY * 0.55 + 0.5, 9.5, 9.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Essence moisture sparkle on mask
    ctx.fillStyle = '#ECFDF5';
    ctx.beginPath();
    ctx.arc(faceX * 0.65 - 5.2, faceY * 0.55 + 2.2, 1.3, 0, Math.PI * 2);
    ctx.arc(faceX * 0.65 + 5.5, faceY * 0.55 - 1.5, 1.1, 0, Math.PI * 2);
    ctx.fill();

    // Fluffy pink bow headband + pearl side hairpins
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.fillStyle = '#F472B6';
    ctx.beginPath();
    ctx.ellipse(faceX * 0.4 - 4, -8.8 + faceY * 0.35, 4.1, 2.5, -0.24, 0, Math.PI * 2);
    ctx.ellipse(faceX * 0.4 + 4, -8.8 + faceY * 0.35, 4.1, 2.5, 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(faceX * 0.4, -8.8 + faceY * 0.35, 1.8, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'programmer') {
    // Messy spiky coder hair
    ctx.fillStyle = '#3B2516';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-11.8, -1.5 + faceY * 0.4);
    ctx.lineTo(-9.8, -12.5 + faceY * 0.3);
    ctx.lineTo(-4, -9.2 + faceY * 0.3);
    ctx.lineTo(0.5, -14.2 + faceY * 0.3);
    ctx.lineTo(6.2, -9.4 + faceY * 0.3);
    ctx.lineTo(10.8, -11.8 + faceY * 0.3);
    ctx.lineTo(11.8, -1.5 + faceY * 0.4);
    ctx.quadraticCurveTo(faceX * 0.4, -6 + faceY * 0.5, -11.8, -1.5 + faceY * 0.4);
    ctx.fill();
    ctx.stroke();

    // Tired eye bags
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.5)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(faceX - 4.3, faceY + 1.4, 2.3, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.arc(faceX + 4.3, faceY + 1.4, 2.3, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
  } else if (id === 'grandpa') {
    // Fluffy white side tufts & bushy white mustache/brows
    ctx.fillStyle = '#E2E8F0';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(-10.2, -1, 4, 0, Math.PI * 2);
    ctx.arc(10.2, -1, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Bushy white brows
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(faceX - 6.8, faceY - 3.6);
    ctx.lineTo(faceX - 2, faceY - 2);
    ctx.moveTo(faceX + 6.8, faceY - 3.6);
    ctx.lineTo(faceX + 2, faceY - 2);
    ctx.stroke();
  } else if (id === 'coach') {
    // Spiky jet-black hair + red/white sports headband!
    ctx.fillStyle = '#1C1917';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-11, -5 + faceY * 0.35);
    ctx.lineTo(-9, -14 + faceY * 0.3);
    ctx.lineTo(-3, -11 + faceY * 0.3);
    ctx.lineTo(1, -16.5 + faceY * 0.3);
    ctx.lineTo(7, -11 + faceY * 0.3);
    ctx.lineTo(11, -14 + faceY * 0.3);
    ctx.lineTo(11, -5 + faceY * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sports headband
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.roundRect(-10.8, -7.2 + faceY * 0.35, 21.6, 3.6, 1.8);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'auntie_lin') {
    // Side-parted black bangs + warm rosy cheeks
    ctx.fillStyle = '#1C1917';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, -2.5, 11.3, Math.PI * 1.02, Math.PI * 1.98);
    ctx.quadraticCurveTo(faceX * 0.3, -6.5 + faceY * 0.4, -11, -2.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(252, 165, 165, 0.72)';
    ctx.beginPath();
    ctx.arc(faceX - 6.4, faceY + 2.8, 2.3, 0, Math.PI * 2);
    ctx.arc(faceX + 6.4, faceY + 2.8, 2.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'cat_cafe') {
    // Soft brown wavy hair + cute cat-ear hairclip headband!
    ctx.fillStyle = '#92400E';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.arc(0, -2, 11.4, Math.PI * 0.96, Math.PI * 2.04);
    ctx.arc(-9.2, 2, 3.6, 0, Math.PI * 2);
    ctx.arc(9.2, 2, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cat-ear hairclips
    ctx.fillStyle = '#FDBA74';
    ctx.beginPath();
    ctx.moveTo(-7.5, -9 + faceY * 0.25);
    ctx.lineTo(-5, -14.5 + faceY * 0.25);
    ctx.lineTo(-2, -10.2 + faceY * 0.25);
    ctx.moveTo(7.5, -9 + faceY * 0.25);
    ctx.lineTo(5, -14.5 + faceY * 0.25);
    ctx.lineTo(2, -10.2 + faceY * 0.25);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'skater_boy') {
    // Backward neon-yellow snapback cap with sticker
    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -3 + faceY * 0.25, 11.4, Math.PI * 1.02, Math.PI * 2.04);
    ctx.fill();
    ctx.stroke();
    // Backward brim
    ctx.fillStyle = '#EAB308';
    ctx.beginPath();
    ctx.roundRect(-13.5, -4.5 + faceY * 0.25, 8.5, 3.8, 1.8);
    ctx.fill();
    ctx.stroke();
    // Small red cap logo patch
    ctx.fillStyle = '#E11D48';
    ctx.fillRect(faceX - 2, -9.5 + faceY * 0.25, 4.2, 2.8);
  } else if (id === 'fishmonger') {
    // Cozy weathered fisherman cap + warm smile & whiskers
    ctx.fillStyle = '#0F766E';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -3 + faceY * 0.25, 11.4, Math.PI * 1.02, Math.PI * 2.04);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#115E59';
    ctx.beginPath();
    ctx.roundRect(-12 + faceX * 0.5, -4 + faceY * 0.25, 22, 3.6, 1.8);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'dockworker') {
    // Knit dockworker beanie + sturdy brows
    ctx.fillStyle = '#F59E0B';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -3.5 + faceY * 0.25, 11.4, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#D97706';
    ctx.beginPath();
    ctx.roundRect(-11.8, -5.5 + faceY * 0.25, 23.6, 4.5, 2);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'station_attendant' || id === 'tower_guard') {
    // Crisp peaked uniform cap with gold emblem
    ctx.fillStyle = '#1E3A8A';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-11.5, -13.5 + faceY * 0.25, 23, 8.5, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.roundRect(-13 + faceX * 0.4, -6 + faceY * 0.25, 26, 3.5, 1.8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(faceX * 0.3, -9.2 + faceY * 0.25, 2.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'porter') {
    // Tied orange work headband over short dark hair
    ctx.fillStyle = '#292524';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.arc(0, -2.5 + faceY * 0.25, 11.2, Math.PI * 1.02, Math.PI * 1.98);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.roundRect(-11.4, -7 + faceY * 0.25, 22.8, 3.6, 1.6);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'esports_manager') {
    // Stylish violet-dark parted hair
    ctx.fillStyle = '#1E1B4B';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.arc(0, -2 + faceY * 0.25, 11.4, Math.PI * 0.96, Math.PI * 2.04);
    ctx.lineTo(10, 2);
    ctx.quadraticCurveTo(faceX, -5.5 + faceY * 0.35, -10, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (id === 'drone_pilot') {
    // Wind-swept brown hair + pushed-up cyan flight goggles
    ctx.fillStyle = '#451A03';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.arc(0, -2.5 + faceY * 0.25, 11.2, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#38BDF8';
    ctx.beginPath();
    ctx.roundRect(-9.5 + faceX * 0.3, -9.5 + faceY * 0.25, 8.2, 4.8, 2);
    ctx.roundRect(1.3 + faceX * 0.3, -9.5 + faceY * 0.25, 8.2, 4.8, 2);
    ctx.fill();
    ctx.stroke();
  } else {
    // office_lady: sleek dark executive bob + gold pearl earring
    ctx.fillStyle = '#18181B';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.arc(0, -2, 11.3, Math.PI * 0.88, Math.PI * 2.12);
    ctx.lineTo(10.8, 6);
    ctx.lineTo(7.6, 6);
    ctx.quadraticCurveTo(faceX, -5.5 + faceY * 0.4, -7.6, 6);
    ctx.lineTo(-10.8, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pearl earrings
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.arc(-9.6, 2.8, 1.6, 0, Math.PI * 2);
    ctx.arc(9.6, 2.8, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Expressive Eyes (blink / happy arc / looking down at phone / open)
  const exL = faceX - 3.9;
  const exR = faceX + 3.9;
  const ey = faceY - 0.5;
  ctx.strokeStyle = '#1E293B';
  ctx.fillStyle = '#1E293B';
  ctx.lineWidth = 1.7;

  if (pose.eyeMode === 'blink') {
    ctx.beginPath();
    ctx.moveTo(exL - 1.8, ey);
    ctx.lineTo(exL + 1.8, ey);
    ctx.moveTo(exR - 1.8, ey);
    ctx.lineTo(exR + 1.8, ey);
    ctx.stroke();
  } else if (pose.eyeMode === 'happy') {
    ctx.beginPath();
    ctx.arc(exL, ey + 0.8, 2.1, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(exR, ey + 0.8, 2.1, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  } else if (pose.eyeMode === 'down') {
    ctx.beginPath();
    ctx.arc(exL, ey + 1.1, 1.5, 0, Math.PI * 2);
    ctx.arc(exR, ey + 1.1, 1.5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(exL, ey, 1.6, 0, Math.PI * 2);
    ctx.arc(exR, ey, 1.6, 0, Math.PI * 2);
    ctx.fill();
    // Tiny anime eye highlight
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(exL - 0.5, ey - 0.6, 0.55, 0, Math.PI * 2);
    ctx.arc(exR - 0.5, ey - 0.6, 0.55, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mouth / Mustache
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.5;
  if (id === 'grandpa') {
    // Fluffy white mustache + grumpy/cheerful mouth
    ctx.fillStyle = '#F1F5F9';
    ctx.beginPath();
    ctx.ellipse(faceX - 2.3, faceY + 3.6, 2.6, 1.3, -0.15, 0, Math.PI * 2);
    ctx.ellipse(faceX + 2.3, faceY + 3.6, 2.6, 1.3, 0.15, 0, Math.PI * 2);
    ctx.fill();
    // Retro brass round reading glasses!
    ctx.strokeStyle = '#92400E';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(exL, ey + 0.4, 3, 0, Math.PI * 2);
    ctx.moveTo(exL + 3, ey + 0.4);
    ctx.lineTo(exR - 3, ey + 0.4);
    ctx.moveTo(exR + 3, ey + 0.4);
    ctx.arc(exR, ey + 0.4, 3, 0, Math.PI * 2);
    ctx.stroke();
  } else if (id === 'programmer') {
    // Thick coder glasses with diagonal lens glint
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(exL - 3.2, ey - 2.4, 6.2, 4.6);
    ctx.strokeRect(exR - 3.0, ey - 2.4, 6.2, 4.6);
    ctx.beginPath();
    ctx.moveTo(exL + 3, ey - 0.2);
    ctx.lineTo(exR - 3, ey - 0.2);
    ctx.stroke();
    // Lens glint
    ctx.strokeStyle = pose.action === 'phone' ? '#38BDF8' : 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(exL - 2, ey + 1.2);
    ctx.lineTo(exL + 0.5, ey - 1.4);
    ctx.moveTo(exR - 1.8, ey + 1.2);
    ctx.lineTo(exR + 0.7, ey - 1.4);
    ctx.stroke();
  } else if (pose.action === 'wave' || pose.action === 'signature') {
    ctx.beginPath();
    ctx.arc(faceX, faceY + 3.4, 2.8, 0.12 * Math.PI, 0.88 * Math.PI);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(faceX - 2, faceY + 4);
    ctx.lineTo(faceX + 2, faceY + 4);
    ctx.stroke();
  }

  ctx.restore();
}

/** Draws character torso outfit and accessories in torso-local space. */
function drawTorsoOutfit(
  ctx: CanvasRenderingContext2D,
  id: NeighborId,
  pose: SkeletonPose
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.1;

  if (id === 'mask_girl') {
    // Pink polka-dot pajama top
    ctx.fillStyle = '#F9A8D4';
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 26, 6);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(190, 24, 93, 0.14)';
    ctx.fillRect(-12, 1, 24, 10);
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.arc(-6, -11, 2, 0, Math.PI * 2);
    ctx.arc(6, -5, 2, 0, Math.PI * 2);
    ctx.arc(-4, -1, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 26, 6);
    ctx.stroke();
    // Cute lace collar
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.arc(-3.5, -17, 3, 0, Math.PI);
    ctx.arc(3.5, -17, 3, 0, Math.PI);
    ctx.fill();
  } else if (id === 'programmer') {
    // Charcoal hoodie + strings + work ID lanyard badge!
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.fillRect(-12, 0, 24, 10);
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.stroke();

    // Lanyard + glowing staff ID badge
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-4, -17);
    ctx.lineTo(0, -7);
    ctx.lineTo(4, -17);
    ctx.stroke();
    ctx.fillStyle = '#E0F2FE';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(-2.6, -7, 5.2, 6.2, 1.2);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'grandpa') {
    // Khaki knit sweater vest over crisp white undershirt
    ctx.fillStyle = '#A17C5B';
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 26, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FAF5EB';
    ctx.beginPath();
    ctx.moveTo(-5, -18);
    ctx.lineTo(0, -10);
    ctx.lineTo(5, -18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sweater buttons
    ctx.fillStyle = '#4A2C18';
    ctx.beginPath();
    ctx.arc(0, -5, 1.1, 0, Math.PI * 2);
    ctx.arc(0, 0, 1.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'coach') {
    // Broad-shouldered V-taper black tank top + silver coach whistle lanyard!
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.moveTo(-14, -18.5);
    ctx.lineTo(14, -18.5);
    ctx.lineTo(10.2, 8);
    ctx.lineTo(-10.2, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Neon stripe + whistle
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-5.5, -18);
    ctx.lineTo(0, -8);
    ctx.lineTo(5.5, -18);
    ctx.stroke();
    ctx.fillStyle = '#CBD5E1';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(-2.5, -8, 5, 3.6, 1.5);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'auntie_lin') {
    // Red floral apron over crisp white blouse
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.roundRect(-10.5, -14, 21, 22, 4);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#FEF08A';
    for (let f = 0; f < 6; f++) {
      ctx.beginPath();
      ctx.arc(-6.5 + (f % 3) * 6.5, -8 + Math.floor(f / 3) * 10, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(-10.5, -14, 21, 22, 4);
    ctx.stroke();
  } else if (id === 'cat_cafe') {
    // Cream knitted cardigan + cute paw lapel badge!
    ctx.fillStyle = '#FEF3C7';
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FDBA74';
    ctx.beginPath();
    ctx.moveTo(-4, -18);
    ctx.lineTo(0, -10);
    ctx.lineTo(4, -18);
    ctx.closePath();
    ctx.fill();
    // Gold paw badge
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(5.5, -11, 2.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'skater_boy') {
    // Teal streetwear hoodie + over-ear neon headphones resting around neck!
    ctx.fillStyle = '#0D9488';
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.fill();
    ctx.stroke();

    // Front pouch pocket
    ctx.fillStyle = '#0F766E';
    ctx.beginPath();
    ctx.roundRect(-7, -2, 14, 7, 3);
    ctx.fill();
    ctx.stroke();

    // Headphones around neck
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(0, -17, 7.5, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-9.2, -15, 3.6, 5.2, 1.5);
    ctx.roundRect(5.6, -15, 3.6, 5.2, 1.5);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'fishmonger') {
    // Mint shirt + waterproof dark-teal market apron
    ctx.fillStyle = '#99F6E4';
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0F766E';
    ctx.beginPath();
    ctx.roundRect(-9.5, -13, 19, 21, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#5EEAD4';
    ctx.fillRect(-5, -3, 10, 5);
  } else if (id === 'dockworker') {
    // Warm khaki work shirt + navy high-vis dock vest
    ctx.fillStyle = '#FDE68A';
    ctx.beginPath();
    ctx.roundRect(-12.5, -18, 25, 26, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1E3A5F';
    ctx.beginPath();
    ctx.roundRect(-10.5, -18, 21, 24, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(-10.5, -7, 21, 3.2);
  } else if (id === 'station_attendant' || id === 'tower_guard') {
    // Uniform jacket with crisp shirt collar & gold pocket badge
    ctx.fillStyle = '#1D4ED8';
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 26, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.moveTo(-4.5, -18);
    ctx.lineTo(0, -10);
    ctx.lineTo(4.5, -18);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(-7.5, -12, 4.5, 3);
  } else if (id === 'porter') {
    // Orange courier work vest + white towel draped over shoulder
    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.roundRect(-12, -18, 24, 26, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.roundRect(3, -18.5, 5.5, 16, 2.5);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'esports_manager') {
    // Deep violet esports jersey + cyan lightning stripe
    ctx.fillStyle = '#7C3AED';
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 26, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#22D3EE';
    ctx.fillRect(-10, -8, 20, 3.4);
  } else if (id === 'drone_pilot') {
    // Sky-blue technical jacket + yellow utility chest strap
    ctx.fillStyle = '#0EA5E9';
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 26, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FDE68A';
    ctx.fillRect(-10.5, -12, 21, 3.2);
  } else {
    // office_lady: sleek navy executive blazer + silk scarf/blouse + gold brooch
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.roundRect(-11.5, -18, 23, 25.5, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.moveTo(-5, -18);
    ctx.lineTo(0, -8.5);
    ctx.lineTo(5, -18);
    ctx.closePath();
    ctx.fill();

    // Rose-pink silk neck tie accent
    ctx.fillStyle = '#FB7185';
    ctx.beginPath();
    ctx.moveTo(-1.8, -14);
    ctx.lineTo(1.8, -14);
    ctx.lineTo(0, -7);
    ctx.closePath();
    ctx.fill();

    // Gold lapel brooch
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(-5.8, -11.5, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle 2.5D yaw shading indicator on far side
  if (Math.abs(pose.yaw) > 0.08) {
    ctx.fillStyle = 'rgba(58, 33, 17, 0.09)';
    ctx.fillRect(pose.yaw > 0 ? 7 : -11, -16, 4.5, 22);
  }

  ctx.restore();
}

/** Draws props attached directly to solved FK hand/chest coordinates so nothing ever floats. */
function drawFrontProps(
  ctx: CanvasRenderingContext2D,
  id: NeighborId,
  pose: SkeletonPose,
  leftFK: ArmFK,
  rightFK: ArmFK
): void {
  const midX = (leftFK.hand.x + rightFK.hand.x) * 0.5;
  const midY = (leftFK.hand.y + rightFK.hand.y) * 0.5;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (pose.action === 'phone') {
    if (id === 'mask_girl') {
      drawHeldPhone(ctx, midX, midY - 1, '#EC4899', '#FDF2F8', true, false);
    } else if (id === 'programmer') {
      drawHeldPhone(ctx, midX, midY - 1, '#334155', '#38BDF8', false, false);
    } else if (id === 'grandpa') {
      drawHeldPhone(ctx, leftFK.hand.x + 1, leftFK.hand.y - 2, '#78350F', '#FEF3C7', false, false);
      drawBirdcage(ctx, rightFK.hand.x + 2, rightFK.hand.y, pose.propPhase);
    } else if (id === 'cat_cafe') {
      drawCatInArms(ctx, rightFK.hand.x - 4, rightFK.hand.y - 1, pose.propPhase);
      drawHeldPhone(ctx, leftFK.hand.x + 1, leftFK.hand.y - 2, '#FB923C', '#FFF7ED', false, true);
    } else if (id === 'office_lady') {
      drawIcedCoffee(ctx, leftFK.hand.x - 1, leftFK.hand.y);
      drawHeldPhone(ctx, rightFK.hand.x - 1, rightFK.hand.y - 2, '#F472B6', '#F8FAFC', false, false);
    } else {
      drawHeldPhone(ctx, midX, midY - 1, '#1E293B', '#E0F2FE', false, false);
    }
    ctx.restore();
    return;
  }

  // Non-phone poses: attach character signature props straight to hand socket(s)!
  switch (id) {
    case 'mask_girl': {
      if (pose.action === 'wave') {
        drawHeldPhone(ctx, rightFK.hand.x + 1, rightFK.hand.y - 1, '#EC4899', '#FDF2F8', true, false);
      } else {
        // Strawberry cake box gripped neatly between both hands
        ctx.fillStyle = '#FFF1F2';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(midX - 8, midY - 8, 16, 13.5, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FB7185';
        ctx.fillRect(midX - 1.8, midY - 8, 3.6, 13.5);
        ctx.fillRect(midX - 8, midY - 2.5, 16, 2.8);
        ctx.fillStyle = '#E11D48';
        ctx.beginPath();
        ctx.arc(midX, midY - 9.8, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'programmer': {
      const lx = pose.action === 'wave' ? rightFK.hand.x - 2 : midX;
      const ly = pose.action === 'wave' ? rightFK.hand.y - 2 : midY - 3;
      ctx.fillStyle = '#CBD5E1';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.roundRect(lx - 9.5, ly - 6, 19, 11.5, 2.2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(lx - 7, ly - 4, 14, 7);
      // Floating { } code spark when typing!
      if (pose.action === 'signature') {
        const floatY = Math.sin(pose.propPhase * 6) * 2;
        ctx.fillStyle = '#0284C7';
        ctx.font = 'bold 8.5px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('{ }', lx + 12, ly - 10 + floatY);
      }
      break;
    }
    case 'grandpa': {
      // Birdcage always hangs from right hand hook
      drawBirdcage(ctx, rightFK.hand.x + 2, rightFK.hand.y, pose.propPhase);
      if (pose.action === 'signature' || pose.action === 'idle') {
        // Bamboo folding fan held in left hand!
        ctx.save();
        ctx.translate(leftFK.hand.x, leftFK.hand.y);
        ctx.rotate(Math.sin(pose.propPhase * 5) * 0.25 - 0.35);
        ctx.fillStyle = '#FDE68A';
        ctx.strokeStyle = '#92400E';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, 9.5, -Math.PI * 0.85, -Math.PI * 0.15);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      break;
    }
    case 'coach': {
      if (pose.action === 'wave' || pose.action === 'idle') {
        // Protein shaker bottle in right hand
        ctx.fillStyle = '#0F172A';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(rightFK.hand.x - 4.2, rightFK.hand.y - 6, 8.4, 11, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(rightFK.hand.x - 3.2, rightFK.hand.y - 2.5, 6.4, 3.6);
      }
      break;
    }
    case 'auntie_lin': {
      const sx = pose.action === 'wave' ? rightFK.hand.x - 2 : midX;
      const sy = pose.action === 'wave' ? rightFK.hand.y - 2 : midY - 2;
      ctx.fillStyle = '#D97706';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 10.5, 7.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.ellipse(sx, sy - 1.2, 8.2, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();
      // Two fluffy steamed buns!
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(sx - 2.8, sy - 1.5, 3.6, 0, Math.PI * 2);
      ctx.arc(sx + 2.8, sy - 1.2, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Animated rising steam wisps
      for (let w = 0; w < 2; w++) {
        const phase = (pose.propPhase * 1.4 + w * 0.5) % 1;
        const wy = sy - 7 - phase * 10;
        const wx = sx + (w === 0 ? -3 : 3) + Math.sin(pose.propPhase * 5 + w) * 1.8;
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 * (1 - phase)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(wx, wy + 3);
        ctx.quadraticCurveTo(wx + 2, wy, wx - 1, wy - 3);
        ctx.stroke();
      }
      break;
    }
    case 'cat_cafe': {
      const cx = pose.action === 'wave' ? rightFK.hand.x - 4 : midX;
      const cy = pose.action === 'wave' ? rightFK.hand.y - 2 : midY - 2;
      drawCatInArms(ctx, cx, cy, pose.propPhase);
      break;
    }
    case 'skater_boy': {
      // Vertical stylized graffiti skateboard gripped by right hand
      ctx.save();
      ctx.translate(rightFK.hand.x + 2, rightFK.hand.y - 2);
      ctx.rotate(pose.action === 'signature' ? -0.14 : 0.05);
      ctx.fillStyle = '#E11D48';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.roundRect(-3.5, -22, 7, 41, 3.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(-2.4, -9, 4.8, 13);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(-6, -18, 2.8, 4.8);
      ctx.fillRect(-6, 9, 2.8, 4.8);
      ctx.restore();
      break;
    }
    case 'office_lady': {
      drawIcedCoffee(ctx, rightFK.hand.x + 1, rightFK.hand.y - 1);
      if (pose.action === 'signature' || pose.action === 'idle') {
        // Sleek cream leather handbag / clutch in left hand
        ctx.fillStyle = '#FDE68A';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.roundRect(leftFK.hand.x - 5.5, leftFK.hand.y - 1, 10, 7.5, 2.2);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'tower_guard': {
      // Visitor log / clipboard in the left hand
      const bx = leftFK.hand.x - 1;
      const by = leftFK.hand.y - 2;
      ctx.fillStyle = '#FDE68A';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bx - 6, by - 8, 12, 15, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(bx - 4.4, by - 5.6, 8.8, 10.8);
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(bx - 3, by - 3 + i * 2.8);
        ctx.lineTo(bx + 3, by - 3 + i * 2.8);
        ctx.stroke();
      }
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(bx - 2, by - 10, 4, 2.6);
      // Guest badge / stamp in the right hand
      ctx.fillStyle = '#DC2626';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(rightFK.hand.x - 3.5, rightFK.hand.y - 4, 7, 7, 1.6);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'esports_manager': {
      // Headset arc over the head
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, -26, 10.6, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
      // Earcups
      ctx.fillStyle = '#7C3AED';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-14, -28, 4.6, 7.4, 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(9.4, -28, 4.6, 7.4, 2);
      ctx.fill();
      ctx.stroke();
      // Mic boom
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-12.4, -22.6);
      ctx.quadraticCurveTo(-8, -18.4, -3.2, -19.4);
      ctx.stroke();
      ctx.fillStyle = '#22D3EE';
      ctx.beginPath();
      ctx.arc(-2.6, -19.2, 1.6, 0, Math.PI * 2);
      ctx.fill();
      // Energy drink can in the right hand
      ctx.fillStyle = '#22D3EE';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(rightFK.hand.x - 2.6, rightFK.hand.y - 5, 5.2, 9, 1.6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FDE68A';
      ctx.fillRect(rightFK.hand.x - 2.6, rightFK.hand.y - 1.8, 5.2, 1.8);
      break;
    }
    case 'drone_pilot': {
      // Remote controller in the left hand
      ctx.fillStyle = '#1F2937';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(leftFK.hand.x - 5.5, leftFK.hand.y - 3.5, 11, 6.5, 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(leftFK.hand.x + 4, leftFK.hand.y - 3);
      ctx.lineTo(leftFK.hand.x + 7, leftFK.hand.y - 8);
      ctx.stroke();
      // Small hovering drone above the right hand
      const dx = rightFK.hand.x + 2;
      const dy = rightFK.hand.y - 16 + Math.sin(pose.propPhase * 5) * 2;
      ctx.fillStyle = '#0EA5E9';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(dx - 4, dy - 2.2, 8, 4.4, 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.lineWidth = 1.2;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(dx + side * 3, dy - 2);
        ctx.lineTo(dx + side * 6.5, dy - 3.4);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(dx + side * 7.5, dy - 3.6, 3.4, 1.3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'fishmonger': {
      // Woven fish basket with cheerful blue fish tail
      const fx = pose.action === 'wave' ? rightFK.hand.x - 1 : midX;
      const fy = pose.action === 'wave' ? rightFK.hand.y - 1 : midY - 1;
      ctx.fillStyle = '#D97706';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(fx - 9, fy - 4, 18, 10, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.ellipse(fx + 2, fy - 6, 5.5, 3, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'dockworker': {
      // Coiled hemp dock rope in hand
      const rx = pose.action === 'wave' ? rightFK.hand.x : midX;
      const ry = pose.action === 'wave' ? rightFK.hand.y : midY;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.arc(rx, ry, 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#FDE68A';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      break;
    }
    case 'station_attendant': {
      // Railway signal paddle / whistle baton
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rightFK.hand.x, rightFK.hand.y + 4);
      ctx.lineTo(rightFK.hand.x + 2, rightFK.hand.y - 10);
      ctx.stroke();
      ctx.fillStyle = '#22C55E';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(rightFK.hand.x + 2, rightFK.hand.y - 13, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'porter': {
      // Compact strapped parcel box carried cleanly
      const px = pose.action === 'wave' ? rightFK.hand.x - 1 : midX;
      const py = pose.action === 'wave' ? rightFK.hand.y - 2 : midY - 2;
      ctx.fillStyle = '#F3D3A4';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(px - 8, py - 6, 16, 12, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(px - 8, py - 1.5, 16, 3);
      break;
    }
  }

  ctx.restore();
}

function drawBirdcage(ctx: CanvasRenderingContext2D, hx: number, hy: number, time: number): void {
  const swing = Math.sin(time * 4.8) * 0.11;
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(swing);
  // Hook
  ctx.strokeStyle = '#854D0E';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 1.5, 2.2, Math.PI, 0);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 251, 235, 0.78)';
  ctx.strokeStyle = '#854D0E';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(-6, 3.5, 12, 15.5, 5);
  ctx.fill();
  ctx.stroke();

  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-2, 3.5);
  ctx.lineTo(-2, 19);
  ctx.moveTo(2, 3.5);
  ctx.lineTo(2, 19);
  ctx.stroke();

  // Tiny chirping canary
  const hop = Math.abs(Math.sin(time * 7)) * -1.4;
  ctx.fillStyle = '#FACC15';
  ctx.beginPath();
  ctx.arc(0, 12.5 + hop, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCatInArms(ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number): void {
  const tailWag = Math.sin(time * 4.5) * 0.25;
  ctx.save();
  ctx.translate(cx, cy);

  // Wagging tail
  ctx.save();
  ctx.translate(7.5, 2);
  ctx.rotate(tailWag);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(5, -4, 3, -9);
  ctx.stroke();
  ctx.strokeStyle = '#F97316';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.restore();

  // Chubby cat body
  ctx.fillStyle = '#F97316';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.ellipse(0, 0, 9.5, 7.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Ears
  ctx.beginPath();
  ctx.moveTo(-6.8, -5.5);
  ctx.lineTo(-3.8, -10.8);
  ctx.lineTo(-1.4, -6);
  ctx.moveTo(6.8, -5.5);
  ctx.lineTo(3.8, -10.8);
  ctx.lineTo(1.4, -6);
  ctx.fill();
  ctx.stroke();

  // Happy sleepy eyes
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(-2.8, -1.2, 1.4, 0, Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(2.8, -1.2, 1.4, 0, Math.PI);
  ctx.stroke();
  ctx.restore();
}

function drawIcedCoffee(ctx: CanvasRenderingContext2D, hx: number, hy: number): void {
  ctx.save();
  ctx.translate(hx, hy - 3);
  ctx.fillStyle = '#34D399';
  ctx.fillRect(0.5, -9, 1.8, 6.5);
  ctx.fillStyle = '#78350F';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.roundRect(-3.4, -4, 6.8, 11.5, 1.8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#FDE68A';
  ctx.fillRect(-2.6, -2.5, 5.2, 3);
  ctx.restore();
}

function getCharacterPalette(id: NeighborId): {
  skin: string;
  pants: string;
  shoe: string;
  shoeStyle: 'slipper' | 'sneaker' | 'heel';
  upperArm: string;
  foreArm: string;
  cuff?: string;
} {
  switch (id) {
    case 'mask_girl':
      return {
        skin: '#FAD1B2',
        pants: '#F472B6',
        shoe: '#86EFAC',
        shoeStyle: 'slipper',
        upperArm: '#F9A8D4',
        foreArm: '#F9A8D4',
        cuff: '#FFFDF7',
      };
    case 'programmer':
      return {
        skin: '#FAD1B2',
        pants: '#334155',
        shoe: '#1E293B',
        shoeStyle: 'sneaker',
        upperArm: '#475569',
        foreArm: '#475569',
        cuff: '#334155',
      };
    case 'grandpa':
      return {
        skin: '#FAD1B2',
        pants: '#78716C',
        shoe: '#D96B5C',
        shoeStyle: 'slipper',
        upperArm: '#FAF5EB',
        foreArm: '#FAD1B2',
        cuff: '#E7E5E4',
      };
    case 'coach':
      return {
        skin: '#F2B48C',
        pants: '#1E293B',
        shoe: '#F8FAFC',
        shoeStyle: 'sneaker',
        upperArm: '#F2B48C',
        foreArm: '#F2B48C',
        cuff: '#EF4444',
      };
    case 'auntie_lin':
      return {
        skin: '#FAD1B2',
        pants: '#1E3A8A',
        shoe: '#334155',
        shoeStyle: 'slipper',
        upperArm: '#FFFDF7',
        foreArm: '#FAD1B2',
        cuff: '#DC2626',
      };
    case 'cat_cafe':
      return {
        skin: '#FAD1B2',
        pants: '#78350F',
        shoe: '#D97706',
        shoeStyle: 'slipper',
        upperArm: '#FEF3C7',
        foreArm: '#FEF3C7',
        cuff: '#FDBA74',
      };
    case 'skater_boy':
      return {
        skin: '#FAD1B2',
        pants: '#334155',
        shoe: '#0284C7',
        shoeStyle: 'sneaker',
        upperArm: '#0D9488',
        foreArm: '#0D9488',
        cuff: '#0F766E',
      };
    case 'office_lady':
      return {
        skin: '#FAD1B2',
        pants: '#1E293B',
        shoe: '#0F172A',
        shoeStyle: 'heel',
        upperArm: '#0F172A',
        foreArm: '#0F172A',
        cuff: '#FACC15',
      };
    case 'fishmonger':
      return {
        skin: '#E8B48C',
        pants: '#0F766E',
        shoe: '#1E3A8A',
        shoeStyle: 'sneaker',
        upperArm: '#99F6E4',
        foreArm: '#E8B48C',
        cuff: '#0F766E',
      };
    case 'dockworker':
      return {
        skin: '#E8B48C',
        pants: '#1E3A5F',
        shoe: '#F59E0B',
        shoeStyle: 'sneaker',
        upperArm: '#FDE68A',
        foreArm: '#FDE68A',
        cuff: '#1E3A5F',
      };
    case 'station_attendant':
      return {
        skin: '#FAD1B2',
        pants: '#1E293B',
        shoe: '#0F172A',
        shoeStyle: 'sneaker',
        upperArm: '#1D4ED8',
        foreArm: '#1D4ED8',
        cuff: '#FACC15',
      };
    case 'porter':
      return {
        skin: '#E8B48C',
        pants: '#78350F',
        shoe: '#1E293B',
        shoeStyle: 'sneaker',
        upperArm: '#F97316',
        foreArm: '#F97316',
        cuff: '#FDE68A',
      };
    case 'tower_guard':
      return {
        skin: '#FAD1B2',
        pants: '#1F2937',
        shoe: '#111827',
        shoeStyle: 'sneaker',
        upperArm: '#1D4ED8',
        foreArm: '#1D4ED8',
        cuff: '#FEF08A',
      };
    case 'esports_manager':
      return {
        skin: '#FAD1B2',
        pants: '#312E81',
        shoe: '#111827',
        shoeStyle: 'sneaker',
        upperArm: '#7C3AED',
        foreArm: '#7C3AED',
        cuff: '#22D3EE',
      };
    case 'drone_pilot':
      return {
        skin: '#FAD1B2',
        pants: '#164E63',
        shoe: '#0E7490',
        shoeStyle: 'sneaker',
        upperArm: '#0EA5E9',
        foreArm: '#0EA5E9',
        cuff: '#FDE68A',
      };
  }
}

/**
 * Renders an animated 2.5D skeletal neighbor character onto Canvas 2D.
 */
export function drawNpcWithSkeleton(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  id: NeighborId,
  scale: number = 1,
  waving: boolean = false,
  time: number = 0,
  actionMode?: NpcActionMode,
  phaseSeed: number = 0
): void {
  const pose = evaluateNpcSkeleton(id, actionMode, waving, time, phaseSeed);
  const pal = getCharacterPalette(id);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Ground contact shadow stays pinned on the floor while root bobs
  ctx.fillStyle = 'rgba(58, 33, 17, 0.24)';
  ctx.beginPath();
  ctx.ellipse(pose.rootX * 0.5, 24, 15 - pose.rootY * 0.25, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Pelvis / Root space
  ctx.translate(pose.rootX, pose.rootY);

  // Solve legs from hip sockets
  const hipSpread = 5.2;
  const leftLegFK = solveLegFK({ x: -hipSpread, y: 6 }, 7.5, 7.5, pose.leftLeg.thighAngle, pose.leftLeg.kneeAngle);
  const rightLegFK = solveLegFK({ x: hipSpread, y: 6 }, 7.5, 7.5, pose.rightLeg.thighAngle, pose.rightLeg.kneeAngle);
  drawLegBoneChain(ctx, leftLegFK, pal.pants, pal.shoe, pose.yaw < -0.1, pal.shoeStyle);
  drawLegBoneChain(ctx, rightLegFK, pal.pants, pal.shoe, pose.yaw > 0.1, pal.shoeStyle);

  // Torso & Upper Body Hierarchical Pivot around pelvis (0, 6)
  ctx.save();
  ctx.translate(0, 6);
  ctx.rotate(pose.torsoTilt);
  ctx.scale(pose.torsoScaleX, pose.torsoScaleY);
  ctx.translate(0, -6);

  const shoulderY = -13.5;
  const shoulderHalfW = id === 'coach' ? 12.2 : 10.6;
  const leftShoulder: Vec2 = { x: -shoulderHalfW + pose.yaw * 1.4, y: shoulderY };
  const rightShoulder: Vec2 = { x: shoulderHalfW + pose.yaw * 1.4, y: shoulderY };
  const upperLen = id === 'coach' ? 9.6 : 9.0;
  const foreLen = id === 'coach' ? 9.4 : 8.8;

  const leftArmFK = solveArmFK(
    leftShoulder,
    upperLen,
    foreLen,
    pose.leftArm.upperAngle,
    pose.leftArm.elbowAngle
  );
  const rightArmFK = solveArmFK(
    rightShoulder,
    upperLen,
    foreLen,
    pose.rightArm.upperAngle,
    pose.rightArm.elbowAngle
  );

  const upperThick = id === 'coach' ? 6.6 : 5.6;
  const foreThick = id === 'coach' ? 5.8 : 5.0;
  const isCoachFlex = id === 'coach' && (pose.action === 'signature' || pose.action === 'idle');

  // 1. Back-layer arms (behind torso)
  if (pose.leftArm.depth === 'back') {
    drawArmBoneChain(
      ctx,
      leftArmFK,
      upperThick,
      foreThick,
      pal.upperArm,
      pal.foreArm,
      pal.skin,
      pose.leftArm.handPose,
      isCoachFlex,
      pal.cuff
    );
  }
  if (pose.rightArm.depth === 'back') {
    drawArmBoneChain(
      ctx,
      rightArmFK,
      upperThick,
      foreThick,
      pal.upperArm,
      pal.foreArm,
      pal.skin,
      pose.rightArm.handPose,
      isCoachFlex && pose.action === 'signature',
      pal.cuff
    );
  }

  // 2. Torso
  drawTorsoOutfit(ctx, id, pose);

  // 3. Head (with 2.5D pitch & yaw)
  drawHead25D(ctx, id, pose, pal.skin);

  // 4. Front-layer arms (before props or overlapping props depending on hold)
  const armsBeforeProp =
    pose.action === 'wave' ||
    id === 'grandpa' ||
    id === 'coach' ||
    id === 'skater_boy';

  if (armsBeforeProp) {
    if (pose.leftArm.depth === 'front') {
      drawArmBoneChain(
        ctx,
        leftArmFK,
        upperThick,
        foreThick,
        pal.upperArm,
        pal.foreArm,
        pal.skin,
        pose.leftArm.handPose,
        isCoachFlex,
        pal.cuff
      );
    }
    if (pose.rightArm.depth === 'front') {
      drawArmBoneChain(
        ctx,
        rightArmFK,
        upperThick,
        foreThick,
        pal.upperArm,
        pal.foreArm,
        pal.skin,
        pose.rightArm.handPose,
        isCoachFlex && pose.action === 'signature',
        pal.cuff
      );
    }
    drawFrontProps(ctx, id, pose, leftArmFK, rightArmFK);
  } else {
    // Draw chest-held prop first, then draw front forearms/hands wrapping cleanly OVER its sides!
    drawFrontProps(ctx, id, pose, leftArmFK, rightArmFK);
    if (pose.leftArm.depth === 'front') {
      drawArmBoneChain(
        ctx,
        leftArmFK,
        upperThick,
        foreThick,
        pal.upperArm,
        pal.foreArm,
        pal.skin,
        pose.leftArm.handPose,
        false,
        pal.cuff
      );
    }
    if (pose.rightArm.depth === 'front') {
      drawArmBoneChain(
        ctx,
        rightArmFK,
        upperThick,
        foreThick,
        pal.upperArm,
        pal.foreArm,
        pal.skin,
        pose.rightArm.handPose,
        false,
        pal.cuff
      );
    }
  }

  ctx.restore(); // end torso
  ctx.restore(); // end root
}
