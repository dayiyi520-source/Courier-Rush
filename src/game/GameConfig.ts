/**
 * Pure configuration and progression data for Courier Rush (这单真装不下了).
 * Supports Phase 1 (Old Street) and Phase 2 (Night Market & CBD) via config-driven plugins.
 */

export type ParcelType = 'normal' | 'fresh' | 'fragile' | 'long' | 'fan';
export type RouteColor = 'red' | 'blue' | 'yellow';
export type DistrictPhase = 'phase1' | 'phase2';
export type WeatherType = 'sunny' | 'rainy' | 'rush_hour';

export interface ParcelTemplate {
  type: ParcelType;
  name: string;
  w: number;
  h: number;
  baseFee: number;
  tip: number;
  freshTimer?: number;
  durability?: number;
  widthPenalty?: number;
  /** Relative heft used by the cargo-tower physics (heavier parcels pack lower). */
  weight?: number;
}

export const PARCEL_TEMPLATES: Record<ParcelType, ParcelTemplate> = {
  normal: {
    type: 'normal',
    name: '普通文件',
    w: 1,
    h: 1,
    baseFee: 30,
    tip: 10,
    weight: 0.8,
  },
  fresh: {
    type: 'fresh',
    name: '冰爽奶茶',
    w: 1,
    h: 1,
    baseFee: 50,
    tip: 40,
    freshTimer: 28,
    weight: 1,
  },
  fragile: {
    type: 'fragile',
    name: '易碎蛋糕',
    w: 2,
    h: 2,
    baseFee: 120,
    tip: 60,
    durability: 3,
    weight: 1.6,
  },
  long: {
    type: 'long',
    name: '奇葩吉他',
    w: 1,
    h: 3,
    baseFee: 90,
    tip: 45,
    widthPenalty: 0.22,
    weight: 1.2,
  },
  fan: {
    type: 'fan',
    name: '落地电风扇',
    w: 2,
    h: 2,
    baseFee: 240,
    tip: 120,
    widthPenalty: 0.12,
    weight: 2.6,
  },
};

export const ROUTE_COLOR_NAMES: Record<RouteColor, { label: string; primary: string; light: string; border: string }> = {
  red: { label: '红线急送', primary: '#E86A7A', light: '#FDE2E6', border: '#9E3342' },
  blue: { label: '蓝线冷链', primary: '#5DAEE8', light: '#DFF2FE', border: '#25618E' },
  yellow: { label: '黄线老街', primary: '#F3C14B', light: '#FEF4CE', border: '#9A6C15' },
};

export interface BoxUpgrade {
  id: string;
  name: string;
  cols: number;
  rows: number;
  price: number;
  desc: string;
}

export const BOX_UPGRADES: BoxUpgrade[] = [
  { id: 'b0', name: '标准纸箱 (2×3)', cols: 2, rows: 3, price: 0, desc: '初始 6 格货箱，刚好塞下大件或拼小件。' },
  { id: 'b1', name: '加高货箱 (2×4)', cols: 2, rows: 4, price: 200, desc: '纵向扩容至 8 格，轻松携带长吉他与奶茶。' },
  { id: 'b2', name: '方正大仓 (3×3)', cols: 3, rows: 3, price: 550, desc: '9 格方正大仓，易碎蛋糕与顺路小件随意搭。' },
  { id: 'b3', name: '单王巨无霸 (3×4)', cols: 3, rows: 4, price: 1300, desc: '12 格旗舰容积，满载同色加成爆赚全场！' },
];

export interface VehicleUpgrade {
  id: string;
  name: string;
  speedMult: number;
  color: string;
  accentColor: string;
  price: number;
  desc: string;
}

export const VEHICLE_UPGRADES: VehicleUpgrade[] = [
  { id: 'v0', name: '老街小黄驴', speedMult: 1.0, color: '#FFE833', accentColor: '#FF6B1A', price: 0, desc: '高明度亮黄经典电驴，走街串巷最醒目。' },
  { id: 'v1', name: '街巷灵巧车', speedMult: 1.12, color: '#58C48B', accentColor: '#2B8356', price: 160, desc: '车体轻盈灵活，巡航与冲刺速度提升 12%。' },
  { id: 'v2', name: '减震外卖王', speedMult: 1.24, color: '#5CA9EB', accentColor: '#2D6BA3', price: 480, desc: '加装双弹簧减震，极速飙升 24%，平稳过坎。' },
  { id: 'v3', name: '闪电单王座驾', speedMult: 1.38, color: '#FF7D45', accentColor: '#B83D14', price: 1100, desc: '老街传奇定制战车，极速提升 38%！' },
];

export interface AccessoryUpgrade {
  id: string;
  name: string;
  freshBonusSec: number;
  fragileExtraDurability: number;
  hornCooldown: number;
  price: number;
  desc: string;
}

export const ACCESSORY_UPGRADES: AccessoryUpgrade[] = [
  { id: 'a0', name: '基础帆布袋', freshBonusSec: 0, fragileExtraDurability: 0, hornCooldown: 1.2, price: 0, desc: '标准配置，鸣笛冷却 1.2 秒。' },
  { id: 'a1', name: '冰袋保温层', freshBonusSec: 6, fragileExtraDurability: 0, hornCooldown: 1.2, price: 220, desc: '生鲜奶茶保鲜倒计时额外 +6 秒。' },
  { id: 'a2', name: '气泡防撞垫', freshBonusSec: 6, fragileExtraDurability: 1, hornCooldown: 1.0, price: 600, desc: '生鲜 +6 秒，易碎耐久 +1，鸣笛冷却 1.0 秒。' },
  { id: 'a3', name: '单王全能套装', freshBonusSec: 10, fragileExtraDurability: 1, hornCooldown: 0.8, price: 1250, desc: '生鲜 +10 秒，易碎耐久 +1，鸣笛冷却降至 0.8 秒！' },
];

export type NeighborId =
  | 'programmer'
  | 'mask_girl'
  | 'grandpa'
  | 'coach'
  | 'auntie_lin'
  | 'cat_cafe'
  | 'skater_boy'
  | 'office_lady';

export interface NeighborProfile {
  id: NeighborId;
  name: string;
  /** Short destination label shown on pickup cards, gate signs and the route banner. */
  dest: string;
  title: string;
  tag: string;
  bio: string;
  favParcel: string;
  deliveries: number;
}

export const INITIAL_NEIGHBORS: NeighborProfile[] = [
  {
    id: 'programmer',
    name: '通宵程序员',
    dest: '程序员',
    title: '发际线守护者',
    tag: '老街 204 室',
    bio: '抱着笔记本蹲在巷口改 Bug，没有冰美式和奶茶活不下去。',
    favParcel: '冰爽奶茶',
    deliveries: 0,
  },
  {
    id: 'mask_girl',
    name: '敷面膜女生',
    dest: '面膜女生',
    title: '睡衣拖鞋女神',
    tag: '清风巷 3 号',
    bio: '敷着绿色面膜也要下楼挥手接快递，永远在等草莓小蛋糕。',
    favParcel: '易碎蛋糕',
    deliveries: 0,
  },
  {
    id: 'grandpa',
    name: '急躁遛鸟大爷',
    dest: '遛鸟大爷',
    title: '巷口象棋霸主',
    tag: '凉亭常驻户',
    bio: '拎着鸟笼踩着拖鞋满街溜达，听到“嘀嘀”喇叭会立刻让路！',
    favParcel: '普通文件',
    deliveries: 0,
  },
  {
    id: 'coach',
    name: '热血健身教练',
    dest: '健身房',
    title: '蛋白粉狂魔',
    tag: '街角铁馆',
    bio: '经常网购奇葩大件和吉他，每次收货都要秀一波二头肌。',
    favParcel: '奇葩吉他',
    deliveries: 0,
  },
  {
    id: 'auntie_lin',
    name: '包子铺林姨',
    dest: '包子铺',
    title: '蒸屉老字号',
    tag: '老街 101 号',
    bio: '清晨蒸屉腾腾热气香飘半条街，天天网购优质冷链生鲜与烘焙调料。',
    favParcel: '生鲜冷链',
    deliveries: 0,
  },
  {
    id: 'cat_cafe',
    name: '猫咖掌柜阿喵',
    dest: '猫咖',
    title: '撸猫终结者',
    tag: '清风小巷 8 号',
    bio: '怀抱胖橘猫的温柔店长，隔三差五网购猫爬架、猫罐头和加急文件。',
    favParcel: '普通文件',
    deliveries: 0,
  },
  {
    id: 'skater_boy',
    name: '滑板少年阿亮',
    dest: '滑板少年',
    title: '街头追风手',
    tag: '滑板公园街角',
    bio: '踩着涂鸦滑板在老街与CBD穿梭，最爱下单奇葩吉他与潮玩大件。',
    favParcel: '奇葩吉他',
    deliveries: 0,
  },
  {
    id: 'office_lady',
    name: 'CBD白领 Vivi',
    dest: 'Vivi',
    title: '下午茶总指挥',
    tag: '金融双子塔 28F',
    bio: '西装干练踩着高跟鞋，每天下午准点号召全组下单冷链下午茶与奶茶续命。',
    favParcel: '冰爽奶茶',
    deliveries: 0,
  },
];

/** Which neighbours each parcel type naturally belongs to (unique destination per parcel). */
export const PARCEL_DEST_PREFS: Record<ParcelType, NeighborId[]> = {
  normal: ['grandpa', 'cat_cafe', 'programmer'],
  fresh: ['programmer', 'office_lady', 'cat_cafe'],
  fragile: ['mask_girl', 'cat_cafe', 'office_lady'],
  long: ['coach', 'skater_boy', 'grandpa'],
  fan: ['auntie_lin', 'coach', 'skater_boy'],
};

export interface PhaseConfig {
  id: DistrictPhase;
  name: string;
  subtitle: string;
  baseTime: number;
  cruiseSpeed: number;
  boostSpeed: number;
  brakeSpeed: number;
  spawnInterval: number;
  colorBonusRate: number;
  fullLoadSpeedMult: number;
  fullLoadMoneyBonus: number;
}

export const PHASE_CONFIGS: Record<DistrictPhase, PhaseConfig> = {
  phase1: {
    id: 'phase1',
    name: '清风老街',
    subtitle: '一期 · 市井烟火',
    baseTime: 45.0,
    cruiseSpeed: 175,
    boostSpeed: 285,
    brakeSpeed: 95,
    spawnInterval: 1.05,
    colorBonusRate: 0.15,
    fullLoadSpeedMult: 1.1,
    fullLoadMoneyBonus: 0.18,
  },
  phase2: {
    id: 'phase2',
    name: '夜市与CBD',
    subtitle: '二期 · 高节奏挑战',
    baseTime: 48.0,
    cruiseSpeed: 194,
    boostSpeed: 315,
    brakeSpeed: 105,
    spawnInterval: 0.78,
    colorBonusRate: 0.22,
    fullLoadSpeedMult: 1.16,
    fullLoadMoneyBonus: 0.25,
  },
};

export const WEATHER_MODIFIERS: Record<
  WeatherType,
  { label: string; desc: string; tipBonus: number; swayMult: number; traction: number; gripLabel: string }
> = {
  sunny: {
    label: '晴朗微风',
    desc: '路况极佳，抓地饱满',
    tipBonus: 0,
    swayMult: 1.0,
    traction: 1.0,
    gripLabel: '抓地 100%',
  },
  rainy: {
    label: '小雨路滑',
    desc: '路面湿滑，小费 +15%',
    tipBonus: 0.15,
    swayMult: 1.25,
    traction: 0.62,
    gripLabel: '湿滑 62%',
  },
  rush_hour: {
    label: '晚风人潮',
    desc: '街风急促，小费 +10%',
    tipBonus: 0.1,
    swayMult: 1.15,
    traction: 0.84,
    gripLabel: '晚风 84%',
  },
};

export const RIDER_TITLES = [
  { minDeliveries: 0, title: '实习小骑手' },
  { minDeliveries: 5, title: '老街百事通' },
  { minDeliveries: 15, title: '顺路打包王' },
  { minDeliveries: 30, title: '金牌快递侠' },
  { minDeliveries: 60, title: '传奇单王' },
];

export function getRiderTitle(totalDeliveries: number): string {
  let result = RIDER_TITLES[0].title;
  for (const tier of RIDER_TITLES) {
    if (totalDeliveries >= tier.minDeliveries) {
      result = tier.title;
    }
  }
  return result;
}

export function getComboMultiplier(combo: number): number {
  if (combo >= 10) return 2.0;
  if (combo >= 6) return 1.5;
  if (combo >= 3) return 1.2;
  return 1.0;
}

/* ==================== Pickup (取件) & Cargo Tower tuning ==================== */

/** One parcel can be "必须带上" but the box can not fit everything: players pick at most this many. */
export const PICKUP_MAX_SELECT = 5;

/**
 * The pickup shelf always stocks this exact flavour mix, then shuffles it.
 * Exactly one oversized "奇葩大件" guarantees the "装不下" decision every run.
 */
export const PICKUP_CANDIDATE_TYPES: ParcelType[] = [
  'fan',
  'fragile',
  'fragile',
  'fresh',
  'fresh',
  'normal',
  'normal',
  'long',
];

/** Short, readable "what this parcel needs" tag used on pickup cards and tower faces. */
export const PARCEL_NEEDS: Record<ParcelType, string> = {
  normal: '随便放',
  fresh: '怕热',
  fragile: '怕压',
  long: '要立着',
  fan: '超占地',
};

/** One-line doorstep reactions. Short enough to read in 2 seconds while driving. */
export const NEIGHBOR_LINES: Record<NeighborId, string[]> = {
  programmer: ['终于来了！我的续命奶茶！', '这单再晚 5 分钟我就猝了。'],
  mask_girl: ['我的草莓蛋糕——没压坏吧？', '面膜都干了，你可算来了！'],
  grandpa: ['小伙子，嗓门比我的鸟还大。', '正好，帮我把鸟笼捎下去。'],
  coach: ['这箱子够沉，练得不错啊！', '吉他到了，今晚弹给你听。'],
  auntie_lin: ['趁热吃，姨给你留了包子。', '这单真装得下！有你的。'],
  cat_cafe: ['别动！猫在箱子上睡觉。', '胖橘把你的包裹当窝了。'],
  skater_boy: ['谢啦老哥，晚上滑板场见！', '这箱子里是我的新板面！'],
  office_lady: ['下午茶救命，全组感谢你。', '电梯坏了，还好你送到了。'],
};

/** Seconds shaved off the packing timer when the player straps the cargo tower. */
export const STRAP_TIME_COST = 4;

/** Tower physics tuning knob set (kept together so feel can be tuned quickly). */
/** How many seconds each customer is willing to wait once the run starts. */
export const PARCEL_PATIENCE: Record<ParcelType, number> = {
  normal: 30,
  fresh: 26,
  fragile: 24,
  long: 27,
  fan: 20,
};

export const TOWER_PHYSICS = {
  /** Base safe lean window (px) before the tower starts to wobble dangerously. */
  leanBase: 13,
  /** Every extra parcel lowers the safe lean window (taller = easier to tip). */
  leanPerLayer: 0.8,
  /** Visual/risk amplification of the rear spring sway per stacked parcel. */
  swayPerLayer: 0.28,
  /** Strap raises the safe lean window by this multiplier (and calms the sway). */
  strapThresholdMult: 1.9,
  /** Instability burst added the moment a lean first crosses the safe window. */
  burstBase: 0.3,
  /** Extra burst proportional to how far the lean exceeded the window. */
  burstPerSeverity: 0.45,
  /** Minimum time (s) between two instability bursts. */
  burstCooldown: 0.35,
  /** Instability recovery per second while the tower is calm. */
  decay: 0.3,
  /** Continuous instability while the tower is held in the danger zone (per second). */
  holdGain: 0.35,
  /** Time (s) the player has to tap and catch a slipping parcel. */
  catchWindow: 0.62,
  /** Total duration (s) of the slip animation before the parcel is lost. */
  slipDuration: 1.05,
  /** Insurance/customer-compensation cost of a lost parcel. */
  lostParcelFine: 50,
};
