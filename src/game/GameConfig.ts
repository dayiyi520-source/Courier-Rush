/**
 * Pure configuration and progression data for Courier Rush (这单真装不下了).
 * Supports Phase 1 (Old Street) and Phase 2 (Night Market & CBD) via config-driven plugins.
 */

export type ParcelType = 'normal' | 'fresh' | 'fragile' | 'long' | 'fan';
export type ParcelUrgency = 'normal' | 'priority' | 'express';
export type RouteColor = 'red' | 'blue' | 'green' | 'yellow';
export type DistrictPhase = 'phase1' | 'phase2';
export type WeatherType = 'sunny' | 'dusk' | 'rainy' | 'snowy' | 'gale' | 'sandstorm' | 'rush_hour';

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
  green: { label: '绿线普通', primary: '#4ADE80', light: '#DCFCE7', border: '#15803D' },
  yellow: { label: '黄线临时', primary: '#F3C14B', light: '#FEF4CE', border: '#9A6C15' },
};

export interface BoxUpgrade {
  id: string;
  name: string;
  cols: number;
  rows: number;
  /** Side-view tower platform width in units (1 unit ≈ one parcel width). */
  towerWidth: number;
  /** Maximum tower height in units (sum of placed parcel heights). */
  towerHeight: number;
  /** Side-mount slots unlocked by this rack (long parcels only). */
  sideSlots: number;
  price: number;
  desc: string;
}

export const BOX_UPGRADES: BoxUpgrade[] = [
  { id: 'b0', name: '标准货架 (2宽×5高)', sideSlots: 0, cols: 2, rows: 5, towerWidth: 2, towerHeight: 5, price: 0, desc: '标准两宽五高基础金属货架，\n底盘扎实适合练习重件打底。' },
  { id: 'b1', name: '加高货架 (2宽×6高)', sideSlots: 0, cols: 2, rows: 6, towerWidth: 2, towerHeight: 6, price: 160, desc: '货塔容积高度上限提升至六格，\n每趟可多叠一件长件或两小件。' },
  { id: 'b2', name: '宽体货架 (3宽×6高)', sideSlots: 1, cols: 3, rows: 6, towerWidth: 3, towerHeight: 6, price: 980, desc: '底盘拓宽至三格并配一处侧挂，\n可外挂吉他长件大幅提升容积。' },
  { id: 'b3', name: '单王巨无霸 (3宽×7高)', sideSlots: 1, cols: 3, rows: 7, towerWidth: 3, towerHeight: 7, price: 2600, desc: '三宽七高满配旗舰级载货框架，\n自带侧挂位轻松装下爆单大件。' },
];

export type VehicleClass = 'scooter' | 'trike' | 'truck';

export interface VehicleUpgrade {
  id: string;
  name: string;
  speedMult: number;
  color: string;
  accentColor: string;
  price: number;
  desc: string;
  /** Front-hook slots (small items / temp orders). */
  frontSlots: number;
  /** Bed slots behind the rider (bulky parcels). */
  bedCapacity: number;
  vehicleClass: VehicleClass;
  /** >1 = slower lane changes. */
  turnRadiusMult: number;
  /** <1 = less tower sway from wind. */
  windVulnerability: number;
  /** Collection-only vehicle: requires this many neighbours at 5 hearts. */
  requiredFiveHearts?: number;
}

export const VEHICLE_UPGRADES: VehicleUpgrade[] = [
  { id: 'v0', name: '老街小黄驴', speedMult: 1.0, color: '#FFE833', accentColor: '#FF6B1A', price: 0, frontSlots: 0, bedCapacity: 0, vehicleClass: 'scooter', turnRadiusMult: 1, windVulnerability: 1, desc: '亮黄经典电驴 · 专精【灵巧穿巷】，\n穿窄巷与极限闪避享25%绩效加赏。' },
  { id: 'v1', name: '街巷灵巧车', speedMult: 1.12, color: '#58C48B', accentColor: '#2B8356' , price: 220, frontSlots: 0, bedCapacity: 0, vehicleClass: 'scooter', turnRadiusMult: 1, windVulnerability: 0.95, desc: '巡航极速+12% · 专精【灵巧穿巷】，\n窄巷飞驰与极限闪避享25%绩效加赏。' },
  { id: 'v2', name: '减震外卖王', speedMult: 1.24, color: '#5CA9EB', accentColor: '#2D6BA3' , price: 1200, frontSlots: 1, bedCapacity: 0, vehicleClass: 'scooter', turnRadiusMult: 0.95, windVulnerability: 0.9, desc: '极速+24%配1车头挂钩 ·【灵巧穿巷】，\n外挂奶茶不占塔高，闪避穿巷加赏。' },
  { id: 'v3', name: '闪电单王座驾', speedMult: 1.38, color: '#FF7D45', accentColor: '#B83D14' , price: 2800, frontSlots: 1, bedCapacity: 0, vehicleClass: 'scooter', turnRadiusMult: 0.92, windVulnerability: 0.85, desc: '极速+38%配1车头挂钩 ·【灵巧穿巷】，\n急送抢单王牌，穿巷闪避收益拉满。' },
  { id: 'v4', name: '老街三轮车', speedMult: 0.9, color: '#8BAE7A', accentColor: '#4F6B43', price: 4500, frontSlots: 0, bedCapacity: 1, vehicleClass: 'trike', turnRadiusMult: 1.25, windVulnerability: 0.7, desc: '后置1加固车斗 · 专精【稳斗护航】，\n过坎颠簸免扣易碎耐久，绕行也免伤。' },
  { id: 'v6', name: '十五街坊·联名款', speedMult: 1.5, color: '#F5C542', accentColor: '#B91C1C', price: 0, frontSlots: 2, bedCapacity: 0, vehicleClass: 'scooter', turnRadiusMult: 0.9, windVulnerability: 0.8, requiredFiveHearts: 15, desc: '极速×1.5配双车头挂钩 ·【灵巧穿巷】，\n全街坊联名打造传奇旗舰电驴座驾。' },
  { id: 'v5', name: '微型小货车', speedMult: 0.82, color: '#C9A227', accentColor: '#7A5C12', price: 6800, frontSlots: 0, bedCapacity: 2, vehicleClass: 'truck', turnRadiusMult: 1.45, windVulnerability: 0.6, desc: '后置2宽敞车斗 · 专精【重装底盘】，\n自带压路碾飞轻障，大件压舱过限高。' },
];

export type MountSlotId = 'front_hook' | 'side_left' | 'side_right' | 'bed';

export interface MountSlotDef {
  id: MountSlotId;
  label: string;
  icon: string;
  hint: string;
}

export const MOUNT_SLOT_DEFS: Record<MountSlotId, MountSlotDef> = {
  front_hook: { id: 'front_hook', label: '车头挂钩', icon: '🪝', hint: '小件/奶茶' },
  side_left: { id: 'side_left', label: '左侧挂', icon: '🎸', hint: '吉他/长件' },
  side_right: { id: 'side_right', label: '右侧挂', icon: '🎸', hint: '吉他/长件' },
  bed: { id: 'bed', label: '车斗', icon: '📦', hint: '大件/重物' },
};

/** Which parcel types each mount slot accepts. */
export function parcelCanMount(type: ParcelType, slot: MountSlotId): boolean {
  switch (slot) {
    case 'front_hook':
      // Only small, light, non-fragile items may hang off the handlebar.
      return type === 'fresh' || type === 'normal';
    case 'side_left':
    case 'side_right':
      // Side rails are for long parcels only; heavy appliances never hang here.
      return type === 'long';
    case 'bed':
      return type === 'fan' || type === 'fragile';
    default:
      return false;
  }
}

/** Human-readable reason a parcel cannot go on a slot (null = allowed). */
export function mountRejectionReason(type: ParcelType, slot: MountSlotId): string | null {
  if (parcelCanMount(type, slot)) return null;
  if (type === 'fan') return '电风扇又大又重，只能放车斗';
  if (slot === 'front_hook') {
    if (type === 'fragile') return '易碎件别挂车头，放车斗更稳';
    if (type === 'long') return '长件请挂货架侧边';
    return '车头只放奶茶/小件';
  }
  if (slot === 'side_left' || slot === 'side_right') {
    if (type === 'fragile') return '易碎件别挂侧边';
    return '侧挂只放吉他/长件';
  }
  if (slot === 'bed') return '车斗只放大件/重物（风扇、易碎件）';
  return '这个件不能挂这里';
}

export interface ScooterSkin {
  id: string;
  name: string;
  desc: string;
  price: number;
  /** Cosmetic only: overrides the current vehicle body colour. */
  bodyColor?: string;
  accentColor?: string;
  /** Limited paint unlocked by completing this festival. */
  festivalId?: FestivalId;
  /** Limited paint unlocked by a 7-day sign-in streak. */
  streakReward?: boolean;
  /** Limited paint unlocked by finishing in the Top 100 of the City Challenge weekend season settlement. */
  citySeasonReward?: boolean;
}

export const SCOOTER_SKINS: ScooterSkin[] = [
  { id: 's0', name: '原厂黄', desc: '保留座驾出厂经典明黄涂装色，\n老街巷口最熟悉亲切的小黄驴。', price: 0 },
  {
    id: 's1',
    name: '老街红',
    desc: '喜庆朱红车身点缀亮金边线，\n穿行老街就像一只飞驰的红包。',
    price: 600,
    bodyColor: '#E2452F',
    accentColor: '#FACC15',
  },
  {
    id: 's2',
    name: '夜市霓虹',
    desc: '青绿主色碰撞霓虹亮粉饰条，\n夜幕降临后就是整条街最靓的仔。',
    price: 2200,
    bodyColor: '#2FBF9B',
    accentColor: '#FF4FA3',
  },
  {
    id: 's3',
    name: '赛博紫',
    desc: '深邃暗紫车漆搭配电光青蓝边，\n疾驰在CBD夜色中宛如流动霓虹。',
    price: 4200,
    bodyColor: '#6D4AFF',
    accentColor: '#22D3EE',
  },
  {
    id: 's4',
    name: '新春舞狮',
    desc: '正红车身绘有醒狮鎏金祥云纹，\n新春出车送货跑出浓浓红火年味。',
    price: 0,
    bodyColor: '#D92D20',
    accentColor: '#FDE047',
    festivalId: 'spring_festival',
  },
  {
    id: 's5',
    name: '桂月流金',
    desc: '桂花暖金漆面映衬月白流光边，\n灯笼夜市里把中秋团圆送到家。',
    price: 0,
    bodyColor: '#B45309',
    accentColor: '#FDE68A',
    festivalId: 'mid_autumn',
  },
  {
    id: 's6',
    name: '雪夜青',
    desc: '清冽冰青车漆点缀雪白霜花纹，\n冬日寒风里依然清透醒目又耐看。',
    price: 0,
    bodyColor: '#2F6F8F',
    accentColor: '#E0F2FE',
    festivalId: 'winter_warm',
  },
  {
    id: 's7',
    name: '七日同行',
    desc: '暮色暖橙车身交织电光蓝流线，\n见证老街骑手风雨无阻的每一程。',
    price: 0,
    bodyColor: '#F97316',
    accentColor: '#22D3EE',
    streakReward: true,
  },
  {
    id: 's8',
    name: '国潮金焰',
    desc: '鎏金烈焰漆面配皇冠流光饰条，\n飞驰街头尽显全国十强王者锋芒。',
    price: 0,
    bodyColor: '#D97706',
    accentColor: '#FEF08A',
    citySeasonReward: true,
  },
];

export type FestivalId =
  | 'spring_festival'
  | 'mid_autumn'
  | 'double_eleven'
  | 'rainy_tarp'
  | 'winter_warm';

export interface FestivalDef {
  id: FestivalId;
  name: string;
  desc: string;
  badge: string;
  /** MM-DD, inclusive. */
  startMonthDay: string;
  /** MM-DD, inclusive; may wrap across New Year. */
  endMonthDay: string;
  bg: string;
  border: string;
  weather: WeatherType;
  tipBonus: number;
  baseMultiplier: number;
  rewardCoins: number;
  rewardBadge: string;
  parcelNames?: Partial<Record<ParcelType, string>>;
}

export const FESTIVALS: FestivalDef[] = [
  {
    id: 'spring_festival',
    name: '春节不打烊',
    desc: '年货大件与返乡热饮：每单额外新春小费，跑完还有红运奖励。',
    badge: '🧧 新春红运',
    startMonthDay: '01-20',
    endMonthDay: '02-20',
    bg: '#FEE2E2',
    border: '#DC2626',
    weather: 'sunny',
    tipBonus: 80,
    baseMultiplier: 1,
    rewardCoins: 100,
    rewardBadge: '新春红运',
    parcelNames: { normal: '年货礼盒', fan: '年货大件', fresh: '返乡热饮' },
  },
  {
    id: 'mid_autumn',
    name: '中秋团圆夜',
    desc: '月饼易碎、桂花茶飘香：灯笼夜市里把团圆送到家。',
    badge: '🌕 月圆单王',
    startMonthDay: '09-01',
    endMonthDay: '10-10',
    bg: '#FEF3C7',
    border: '#B45309',
    weather: 'dusk',
    tipBonus: 60,
    baseMultiplier: 1,
    rewardCoins: 100,
    rewardBadge: '月圆单王',
    parcelNames: { fragile: '中秋月饼', fresh: '桂花茶' },
  },
  {
    id: 'double_eleven',
    name: '双十一爆仓日',
    desc: '订单翻倍、大件暴增：底薪运费×2，极速爆仓挑战。',
    badge: '🔥 运费翻倍',
    startMonthDay: '11-01',
    endMonthDay: '11-15',
    bg: '#FFEDD5',
    border: '#EA580C',
    weather: 'rush_hour',
    tipBonus: 0,
    baseMultiplier: 2,
    rewardCoins: 100,
    rewardBadge: '爆仓王者',
  },
  {
    id: 'rainy_tarp',
    name: '雨季盖雨布',
    desc: '全天候大雨突袭：路滑、货怕湿，防水包裹格外金贵。',
    badge: '🌧 雨中飞骑',
    startMonthDay: '06-01',
    endMonthDay: '08-31',
    bg: '#E0F2FE',
    border: '#0284C7',
    weather: 'rainy',
    tipBonus: 30,
    baseMultiplier: 1,
    rewardCoins: 100,
    rewardBadge: '雨中飞骑',
    parcelNames: { normal: '防水包裹' },
  },
  {
    id: 'winter_warm',
    name: '冬日暖送',
    desc: '热红酒、新年贺卡与冷风：把温度送到老街每家每户。',
    badge: '❄️ 冬日暖骑',
    startMonthDay: '12-01',
    endMonthDay: '01-15',
    bg: '#E0F2FE',
    border: '#0369A1',
    weather: 'dusk',
    tipBonus: 50,
    baseMultiplier: 1,
    rewardCoins: 100,
    rewardBadge: '冬日暖骑',
    parcelNames: { fresh: '热红酒', normal: '新年贺卡' },
  },
];

export type CityId =
  | 'sh'
  | 'bj'
  | 'gz'
  | 'sz'
  | 'cd'
  | 'cq'
  | 'hz'
  | 'wh'
  | 'tj'
  | 'sjz'
  | 'ty'
  | 'hhht'
  | 'sy'
  | 'cc'
  | 'heb'
  | 'nj'
  | 'hf'
  | 'fz'
  | 'nc'
  | 'jn'
  | 'zz'
  | 'cs'
  | 'nn'
  | 'hk'
  | 'gy'
  | 'km'
  | 'ls'
  | 'xa'
  | 'lz'
  | 'xn'
  | 'yc'
  | 'wlmq'
  | 'hkg'
  | 'mo'
  | 'tb';

export interface CityZoneDef {
  id: CityId;
  name: string;
  shortName: string;
  platePrefix: string;
  slogan: string;
  color: string;
  accentColor: string;
  bgTint: string;
  borderColor: string;
  weather: WeatherType;
  specialtyDesc: string;
  parcelNames: Partial<Record<ParcelType, string>>;
  rankTitles: [string, string, string];
  baseDailyHeat: number;
  baseRiders: number;
}

export const CITY_ZONES: CityZoneDef[] = [
  {
    id: 'sh',
    name: '魔都弄堂',
    shortName: '上海',
    platePrefix: '沪A',
    slogan: '梧桐窄巷急转，外滩霓虹竞速',
    color: '#D92D20',
    accentColor: '#FDE047',
    bgTint: '#FEE2E2',
    borderColor: '#DC2626',
    weather: 'rush_hour',
    specialtyDesc: '沪上生煎包 · 大闸蟹礼盒 · 手冲冰咖',
    parcelNames: {
      normal: '沪上生煎包',
      fresh: '外滩手冲冰咖',
      fragile: '阳澄大闸蟹盒',
      long: '腔调黑胶长盒',
      fan: '洋房复古留声机',
    },
    rankTitles: ['弄堂快马', '外滩飞骑', '沪上单王'],
    baseDailyHeat: 24800,
    baseRiders: 186,
  },
  {
    id: 'bj',
    name: '京城胡同',
    shortName: '北京',
    platePrefix: '京A',
    slogan: '红墙胡同穿行，晚风劲吹稳塔',
    color: '#B91C1C',
    accentColor: '#FACC15',
    bgTint: '#FEF3C7',
    borderColor: '#B45309',
    weather: 'gale',
    specialtyDesc: '铜锅涮肉箱 · 京味点心匣 · 茉莉冷泡',
    parcelNames: {
      normal: '胡同卤煮食盒',
      fresh: '北冰洋冰汽水',
      fragile: '京八件点心匣',
      long: '糖葫芦大竹签架',
      fan: '紫铜景泰蓝火锅',
    },
    rankTitles: ['胡同串子', '二环疾风', '京城镖头'],
    baseDailyHeat: 23900,
    baseRiders: 174,
  },
  {
    id: 'gz',
    name: '羊城骑楼',
    shortName: '广州',
    platePrefix: '粤A',
    slogan: '骑楼骤雨穿梭，早茶靓汤必达',
    color: '#059669',
    accentColor: '#FCD34D',
    bgTint: '#D1FAE5',
    borderColor: '#047857',
    weather: 'rainy',
    specialtyDesc: '广式虾饺皇 · 老火靓汤盅 · 冻柠茶',
    parcelNames: {
      normal: '烧腊双拼饭盒',
      fresh: '手打暴打冻柠茶',
      fragile: '虾饺皇点心笼',
      long: '醒狮彩扎长旗',
      fan: '广彩紫砂老火煲',
    },
    rankTitles: ['骑楼靓仔', '珠江飞鸿', '羊城茶王'],
    baseDailyHeat: 23100,
    baseRiders: 168,
  },
  {
    id: 'sz',
    name: '鹏城科技园',
    shortName: '深圳',
    platePrefix: '粤B',
    slogan: '高新写字楼群，深夜代码补给',
    color: '#2563EB',
    accentColor: '#22D3EE',
    bgTint: '#DBEAFE',
    borderColor: '#1D4ED8',
    weather: 'dusk',
    specialtyDesc: '加班冰美式 · 开发板套件 · 椰子鸡锅',
    parcelNames: {
      normal: '华强北芯片盒',
      fresh: '科技园三倍冰美式',
      fragile: '原汤椰子鸡汤煲',
      long: '无人机碳纤机臂',
      fan: '双屏工学显示器',
    },
    rankTitles: ['南山极客骑', '深南闪电', '鹏城满单王'],
    baseDailyHeat: 24400,
    baseRiders: 182,
  },
  {
    id: 'cd',
    name: '蓉城宽窄巷',
    shortName: '成都',
    platePrefix: '川A',
    slogan: '茶香麻辣满巷，巴适准点不撒',
    color: '#EA580C',
    accentColor: '#FDE047',
    bgTint: '#FFEDD5',
    borderColor: '#C2410C',
    weather: 'sunny',
    specialtyDesc: '牛油火锅底料 · 盖碗竹叶青 · 熊猫甜品',
    parcelNames: {
      normal: '手工牛油老底料',
      fresh: '冰镇红糖冰粉',
      fragile: '熊猫青团礼盒',
      long: '长嘴铜茶壶套件',
      fan: '红汤麻辣九宫锅',
    },
    rankTitles: ['宽窄巴适骑', '锦官追风手', '蓉城麻辣王'],
    baseDailyHeat: 22600,
    baseRiders: 162,
  },
  {
    id: 'cq',
    name: '山城十八梯',
    shortName: '重庆',
    platePrefix: '渝A',
    slogan: '8D魔幻坡坎，立交重装压弯',
    color: '#DC2626',
    accentColor: '#FB923C',
    bgTint: '#FEE2E2',
    borderColor: '#B91C1C',
    weather: 'dusk',
    specialtyDesc: '九宫格毛肚箱 · 重庆小面 · 冰汤圆',
    parcelNames: {
      normal: '红油重庆小面盒',
      fresh: '山城桂花冰汤圆',
      fragile: '空运鲜毛肚冰盒',
      long: '洪崖洞霓虹灯牌',
      fan: '山城双层鸳鸯铜锅',
    },
    rankTitles: ['梯坎轻骑', '嘉陵压弯王', '8D山城车神'],
    baseDailyHeat: 23500,
    baseRiders: 171,
  },
  {
    id: 'hz',
    name: '杭城西子坊',
    shortName: '杭州',
    platePrefix: '浙A',
    slogan: '烟雨长桥石板，茶香电商快线',
    color: '#0D9488',
    accentColor: '#A7F3D0',
    bgTint: '#CCFBF1',
    borderColor: '#0F766E',
    weather: 'rainy',
    specialtyDesc: '狮峰明前龙井 · 定胜糕礼盒 · 荷花酥',
    parcelNames: {
      normal: '片儿川热汤面盒',
      fresh: '西湖龙井冷萃茶',
      fragile: '荷花酥定胜糕盒',
      long: '西湖绸伞长礼筒',
      fan: '直播间补光灯箱',
    },
    rankTitles: ['断桥烟雨骑', '钱塘弄潮儿', '杭城金牌镖'],
    baseDailyHeat: 22100,
    baseRiders: 155,
  },
  {
    id: 'wh',
    name: '江城过早街',
    shortName: '武汉',
    platePrefix: '鄂A',
    slogan: '跨江大桥迎风，热干面分秒必争',
    color: '#D97706',
    accentColor: '#FEF08A',
    bgTint: '#FEF3C7',
    borderColor: '#B45309',
    weather: 'gale',
    specialtyDesc: '芝麻热干面 · 莲藕排骨汤 · 绿豆冰沙',
    parcelNames: {
      normal: '过早全料热干面',
      fresh: '桂花糊米酒冰饮',
      fragile: '铫子莲藕排骨汤',
      long: '黄鹤楼古风长轴',
      fan: '卤味鸭脖全家桶箱',
    },
    rankTitles: ['过早先锋', '跨江追风骑', '江城九省单王'],
    baseDailyHeat: 21800,
    baseRiders: 149,
  },
  {
    id: 'tj',
    name: '津门五大道',
    shortName: '天津',
    platePrefix: '津A',
    slogan: '海河铁桥过弯，煎饼果子趁热',
    color: '#0284C7',
    accentColor: '#FDE047',
    bgTint: '#E0F2FE',
    borderColor: '#0369A1',
    weather: 'gale',
    specialtyDesc: '双蛋煎饼果子 · 麻花礼盒 · 杏仁茶',
    parcelNames: {
      normal: '薄脆双蛋煎饼盒',
      fresh: '海河冰镇可可奶',
      fragile: '十八街麻花礼匣',
      long: '相声醒木扇面盒',
      fan: '津门老味八大碗箱',
    },
    rankTitles: ['卫嘴子快骑', '海河追风手', '津门相声单王'],
    baseDailyHeat: 20600,
    baseRiders: 138,
  },
  {
    id: 'sjz',
    name: '燕赵正定巷',
    shortName: '石家庄',
    platePrefix: '冀A',
    slogan: '古城塔影飞驰，热卤板面稳送',
    color: '#7C3AED',
    accentColor: '#FDE68A',
    bgTint: '#EDE9FE',
    borderColor: '#6D28D9',
    weather: 'sunny',
    specialtyDesc: '牛肉板面盒 · 正定八大碗 · 缸炉烧饼',
    parcelNames: {
      normal: '宽面大块牛肉盒',
      fresh: '赵县雪梨冰鲜饮',
      fragile: '正定酥脆烧饼匣',
      long: '常山战鼓长鼓槌',
      fan: '燕赵非遗铜炉礼箱',
    },
    rankTitles: ['滹沱轻骑', '太行飞轮', '石门铁单王'],
    baseDailyHeat: 18900,
    baseRiders: 121,
  },
  {
    id: 'ty',
    name: '晋阳柳巷',
    shortName: '太原',
    platePrefix: '晋A',
    slogan: '汾河长风踏浪，老醋刀削飘香',
    color: '#B45309',
    accentColor: '#FCD34D',
    bgTint: '#FEF3C7',
    borderColor: '#92400E',
    weather: 'gale',
    specialtyDesc: '刀削面卤盒 · 老陈醋坛 · 沙棘汁',
    parcelNames: {
      normal: '晋味肉臊刀削面',
      fresh: '冰镇鲜榨沙棘汁',
      fragile: '古法青花陈醋坛',
      long: '晋祠木雕长挂匾',
      fan: '汾河铁艺暖锅箱',
    },
    rankTitles: ['柳巷快手', '汾河疾骑', '并州第一镖'],
    baseDailyHeat: 18400,
    baseRiders: 116,
  },
  {
    id: 'hhht',
    name: '青城塞上街',
    shortName: '呼和浩特',
    platePrefix: '蒙A',
    slogan: '阴山草原晴风，烧卖奶皮香飘',
    color: '#047857',
    accentColor: '#A7F3D0',
    bgTint: '#D1FAE5',
    borderColor: '#065F46',
    weather: 'gale',
    specialtyDesc: '羊肉烧卖笼 · 鲜奶皮子 · 咸奶茶壶',
    parcelNames: {
      normal: '大葱羊肉烧卖盒',
      fresh: '草原现煮咸奶茶',
      fragile: '手工奶豆腐礼盒',
      long: '马头琴琴盒长包',
      fan: '草原铜锅手把肉箱',
    },
    rankTitles: ['青城骏马', '草原疾风骑', '塞上金单王'],
    baseDailyHeat: 17800,
    baseRiders: 109,
  },
  {
    id: 'sy',
    name: '盛京中街',
    shortName: '沈阳',
    platePrefix: '辽A',
    slogan: '红墙雪路控弯，老雪鸡架热送',
    color: '#1D4ED8',
    accentColor: '#93C5FD',
    bgTint: '#DBEAFE',
    borderColor: '#1E40AF',
    weather: 'snowy',
    specialtyDesc: '熏拌老鸡架 · 老边饺子 · 冰糖雪梨',
    parcelNames: {
      normal: '中街现炸烤鸡架',
      fresh: '中街大果冷饮箱',
      fragile: '老边百褶饺子盒',
      long: '东北花布长卷轴',
      fan: '铁锅炖大鹅保温箱',
    },
    rankTitles: ['中街老铁', '浑河破风手', '盛京硬核王'],
    baseDailyHeat: 19600,
    baseRiders: 132,
  },
  {
    id: 'cc',
    name: '春城红旗街',
    shortName: '长春',
    platePrefix: '吉A',
    slogan: '有轨电车并行，冰雪锅包肉香',
    color: '#0E7490',
    accentColor: '#A5F3FC',
    bgTint: '#CFFAFE',
    borderColor: '#155E75',
    weather: 'snowy',
    specialtyDesc: '酥脆锅包肉 · 参鸡汤煲 · 冻梨汁',
    parcelNames: {
      normal: '老式金黄锅包肉',
      fresh: '冰镇冻梨鲜果汁',
      fragile: '雪衣豆沙蛋泡盒',
      long: '长白山野参长礼盒',
      fan: '东北酸菜白肉铜锅',
    },
    rankTitles: ['电车伴跑骑', '雪道稳塔手', '北国车神'],
    baseDailyHeat: 18500,
    baseRiders: 118,
  },
  {
    id: 'heb',
    name: '冰城中央大街',
    shortName: '哈尔滨',
    platePrefix: '黑A',
    slogan: '面包石上踏雪，马迭尔冰不化',
    color: '#4338CA',
    accentColor: '#BAE6FD',
    bgTint: '#E0E7FF',
    borderColor: '#3730A3',
    weather: 'snowy',
    specialtyDesc: '马迭尔冰棍 · 哈尔滨红肠 · 俄式大列巴',
    parcelNames: {
      normal: '蒜香秋林红肠包',
      fresh: '马迭尔原味冰棍',
      fragile: '现烤大列巴面包',
      long: '冰灯彩雕长灯架',
      fan: '俄式罐焖牛肉炖锅',
    },
    rankTitles: ['冰城踏雪骑', '松花江飞刃', '冰雪北国单王'],
    baseDailyHeat: 20400,
    baseRiders: 141,
  },
  {
    id: 'nj',
    name: '金陵夫子庙',
    shortName: '南京',
    platePrefix: '苏A',
    slogan: '梧桐大道穿行，盐水鸭鲜必达',
    color: '#0F766E',
    accentColor: '#FDE047',
    bgTint: '#CCFBF1',
    borderColor: '#115E59',
    weather: 'sunny',
    specialtyDesc: '金陵盐水鸭 · 鸭血粉丝汤 · 桂花糕',
    parcelNames: {
      normal: '老卤鸭血粉丝汤',
      fresh: '雨花茶冰镇拿铁',
      fragile: '秦淮赤豆元宵盒',
      long: '云锦织造长画轴',
      fan: '金陵桂花盐水鸭箱',
    },
    rankTitles: ['梧桐轻骑', '秦淮飞桨', '金陵总镖头'],
    baseDailyHeat: 21500,
    baseRiders: 148,
  },
  {
    id: 'hf',
    name: '庐州罍街',
    shortName: '合肥',
    platePrefix: '皖A',
    slogan: '科创走廊竞速，老母鸡汤鲜香',
    color: '#2563EB',
    accentColor: '#93C5FD',
    bgTint: '#DBEAFE',
    borderColor: '#1D4ED8',
    weather: 'sunny',
    specialtyDesc: '瓦罐老母鸡汤 · 小龙虾拌面 · 麻饼',
    parcelNames: {
      normal: '十三香小龙虾盒',
      fresh: '卡旺卡冰鲜奶茶',
      fragile: '肥西老母鸡汤罐',
      long: '徽派宣纸长卷筒',
      fan: '庐州科创主机箱',
    },
    rankTitles: ['蜀山快马', '巢湖飞骑', '庐州科创新王'],
    baseDailyHeat: 19400,
    baseRiders: 129,
  },
  {
    id: 'fz',
    name: '榕城三坊七巷',
    shortName: '福州',
    platePrefix: '闽A',
    slogan: '古厝白墙急拐，佛跳墙汤不溢',
    color: '#15803D',
    accentColor: '#FDE047',
    bgTint: '#DCFCE7',
    borderColor: '#166534',
    weather: 'rainy',
    specialtyDesc: '鱼丸肉燕汤 · 芋泥甜品盒 · 茉莉花茶',
    parcelNames: {
      normal: '手工七星鱼丸汤',
      fresh: '冰镇茉莉奶绿茶',
      fragile: '温润太极芋泥碗',
      long: '脱胎漆器长方盒',
      fan: '聚春园坛装佛跳墙',
    },
    rankTitles: ['坊巷轻骑', '闽江飞渡', '榕城茶香王'],
    baseDailyHeat: 19100,
    baseRiders: 126,
  },
  {
    id: 'nc',
    name: '豫章滕王阁',
    shortName: '南昌',
    platePrefix: '赣A',
    slogan: '赣江大桥追风，拌粉瓦罐热辣',
    color: '#C2410C',
    accentColor: '#FED7AA',
    bgTint: '#FFEDD5',
    borderColor: '#9A3412',
    weather: 'dusk',
    specialtyDesc: '老南昌拌粉 · 肉饼瓦罐汤 · 白糖糕',
    parcelNames: {
      normal: '鲜辣老南昌拌粉',
      fresh: '冰糖绿豆汤冷饮',
      fragile: '皮蛋肉饼瓦罐汤',
      long: '景德镇青花长瓶盒',
      fan: '鄱阳湖辣卤大礼箱',
    },
    rankTitles: ['赣江热浪', '八一飞骑', '英雄城单王'],
    baseDailyHeat: 18800,
    baseRiders: 123,
  },
  {
    id: 'jn',
    name: '泉城芙蓉街',
    shortName: '济南',
    platePrefix: '鲁A',
    slogan: '泉水石板稳载，把子肉香满巷',
    color: '#0369A1',
    accentColor: '#7DD3FC',
    bgTint: '#E0F2FE',
    borderColor: '#075985',
    weather: 'sunny',
    specialtyDesc: '酱香把子肉 · 油旋甜沫 · 泉水冷泡',
    parcelNames: {
      normal: '虎皮鸡蛋把子肉',
      fresh: '趵突泉冰镇甜沫',
      fragile: '酥脆千层小油旋',
      long: '黑陶龙山长礼筒',
      fan: '鲁菜九转大肠食箱',
    },
    rankTitles: ['泉畔快马', '大明湖飞轮', '泉城稳塔王'],
    baseDailyHeat: 19700,
    baseRiders: 134,
  },
  {
    id: 'zz',
    name: '中原二七塔',
    shortName: '郑州',
    platePrefix: '豫A',
    slogan: '九州枢纽干线，烩面胡辣必达',
    color: '#D97706',
    accentColor: '#FDE047',
    bgTint: '#FEF3C7',
    borderColor: '#B45309',
    weather: 'sunny',
    specialtyDesc: '滋补羊肉烩面 · 逍遥胡辣汤 · 牡丹饼',
    parcelNames: {
      normal: '骨汤羊肉大烩面',
      fresh: '杏仁冰酪绿豆沙',
      fragile: '黑胡椒牛肉胡辣汤',
      long: '少林禅武长木剑',
      fan: '黄河大鲤鱼保温箱',
    },
    rankTitles: ['二七快骑', '中原铁腿', '九州枢纽单王'],
    baseDailyHeat: 20500,
    baseRiders: 143,
  },
  {
    id: 'cs',
    name: '星城坡子街',
    shortName: '长沙',
    platePrefix: '湘A',
    slogan: '五一广场不眠夜，茶颜臭豆腐飙送',
    color: '#E11D48',
    accentColor: '#FDE047',
    bgTint: '#FFE4E6',
    borderColor: '#BE123C',
    weather: 'rush_hour',
    specialtyDesc: '脆皮臭豆腐 · 幽兰鲜奶茶 · 口味虾',
    parcelNames: {
      normal: '灌汁黑色臭豆腐',
      fresh: '碧根果鲜奶油奶茶',
      fragile: '紫苏糖油粑粑盒',
      long: '湘绣花鸟长卷盒',
      fan: '坡子街麻辣口味虾',
    },
    rankTitles: ['湘江夜行侠', '岳麓闪电', '星城不眠单王'],
    baseDailyHeat: 22400,
    baseRiders: 160,
  },
  {
    id: 'nn',
    name: '邕城中山路',
    shortName: '南宁',
    platePrefix: '桂A',
    slogan: '绿城电驴大军主场，老友粉冰槐花',
    color: '#16A34A',
    accentColor: '#FEF08A',
    bgTint: '#DCFCE7',
    borderColor: '#15803D',
    weather: 'rainy',
    specialtyDesc: '酸笋老友粉 · 冰镇槐花粉 · 芒果酸嘢',
    parcelNames: {
      normal: '猛火现炒老友粉',
      fresh: '红糖冰镇槐花粉',
      fragile: '脆甜青芒酸嘢盒',
      long: '壮锦织布长画筒',
      fan: '东盟水果鲜拼大箱',
    },
    rankTitles: ['电驴老表', '邕江极速王', '绿城十万骑宗师'],
    baseDailyHeat: 21200,
    baseRiders: 158,
  },
  {
    id: 'hk',
    name: '椰城骑楼街',
    shortName: '海口',
    platePrefix: '琼A',
    slogan: '椰林海风拂面，清补凉冰爽送',
    color: '#0891B2',
    accentColor: '#FEF08A',
    bgTint: '#CFFAFE',
    borderColor: '#0E7490',
    weather: 'sunny',
    specialtyDesc: '海南清补凉 · 椰子饭礼盒 · 糟粕醋',
    parcelNames: {
      normal: '金黄香甜椰子饭',
      fresh: '椰奶满料清补凉',
      fragile: '文昌鸡白切汤盒',
      long: '热带椰雕长摆件',
      fan: '海鲜糟粕醋大铜锅',
    },
    rankTitles: ['椰林骑手', '琼州海风', '自贸港单王'],
    baseDailyHeat: 18100,
    baseRiders: 112,
  },
  {
    id: 'gy',
    name: '筑城青云市集',
    shortName: '贵阳',
    platePrefix: '贵A',
    slogan: '爽爽山路绕坡，肠旺丝娃娃直达',
    color: '#7C3AED',
    accentColor: '#A7F3D0',
    bgTint: '#EDE9FE',
    borderColor: '#6D28D9',
    weather: 'rainy',
    specialtyDesc: '红油肠旺面 · 酸汤丝娃娃 · 刺梨汁',
    parcelNames: {
      normal: '脆哨红油肠旺面',
      fresh: '冰镇野刺梨原汁',
      fragile: '十味菜丝娃娃盒',
      long: '苗银蜡染长挂画',
      fan: '凯里红酸汤牛肉锅',
    },
    rankTitles: ['甲秀轻骑', '爽爽山道王', '黔中第一镖'],
    baseDailyHeat: 18600,
    baseRiders: 119,
  },
  {
    id: 'km',
    name: '春城南强街',
    shortName: '昆明',
    platePrefix: '云A',
    slogan: '四季晴空花香，过桥米线鲜花饼',
    color: '#DB2777',
    accentColor: '#FDE68A',
    bgTint: '#FCE7F3',
    borderColor: '#BE185D',
    weather: 'sunny',
    specialtyDesc: '现烤玫瑰鲜花饼 · 过桥米线 · 菌汤锅',
    parcelNames: {
      normal: '滚汤过桥米线罐',
      fresh: '玫瑰冰露木瓜水',
      fragile: '现烤重瓣鲜花饼',
      long: '斗南鲜切花长束',
      fan: '野生松茸土鸡汤煲',
    },
    rankTitles: ['春城花骑', '滇池追云手', '彩云花香王'],
    baseDailyHeat: 19300,
    baseRiders: 127,
  },
  {
    id: 'ls',
    name: '日光八廓街',
    shortName: '拉萨',
    platePrefix: '藏A',
    slogan: '雪域日光满城，甜茶藏面稳送',
    color: '#B91C1C',
    accentColor: '#FDE047',
    bgTint: '#FEF3C7',
    borderColor: '#991B1B',
    weather: 'sunny',
    specialtyDesc: '热腾藏式甜茶 · 牦牛肉干 · 青稞饼',
    parcelNames: {
      normal: '香浓牦牛藏面盒',
      fresh: '冰镇青稞酸奶饮',
      fragile: '保温壶现煮甜茶',
      long: '藏式唐卡长卷轴',
      fan: '高原石锅藏香鸡箱',
    },
    rankTitles: ['雪域轻骑', '日光城飞驰', '高原极巅单王'],
    baseDailyHeat: 16900,
    baseRiders: 96,
  },
  {
    id: 'xa',
    name: '长安回民街',
    shortName: '西安',
    platePrefix: '陕A',
    slogan: '古城墙下纵骑，肉夹馍冰峰双绝',
    color: '#B45309',
    accentColor: '#FDE047',
    bgTint: '#FEF3C7',
    borderColor: '#92400E',
    weather: 'dusk',
    specialtyDesc: '腊汁白吉馍 · 冰峰橙汁 · 葫芦鸡',
    parcelNames: {
      normal: '油泼biangbiang面',
      fresh: '冰镇玻璃瓶冰峰',
      fragile: '三鲜羊肉泡馍碗',
      long: '大唐不夜城长花灯',
      fan: '长安金酥葫芦鸡箱',
    },
    rankTitles: ['城墙快马', '大唐追风骑', '长安十三朝王'],
    baseDailyHeat: 21600,
    baseRiders: 152,
  },
  {
    id: 'lz',
    name: '金城正宁路',
    shortName: '兰州',
    platePrefix: '甘A',
    slogan: '黄河铁桥驰骋，一清二白牛大碗',
    color: '#CA8A04',
    accentColor: '#FEF08A',
    bgTint: '#FEF9C3',
    borderColor: '#A16207',
    weather: 'sandstorm',
    specialtyDesc: '辣子牛肉面 · 牛奶鸡蛋醪糟 · 甜醅子',
    parcelNames: {
      normal: '二细加肉牛肉面',
      fresh: '冰镇燕麦甜醅子',
      fragile: '热腾牛奶醪糟碗',
      long: '黄河羊皮筏木桨',
      fan: '手抓靖远羔羊大箱',
    },
    rankTitles: ['铁桥快手', '黄河奔马', '金城牛大单王'],
    baseDailyHeat: 17900,
    baseRiders: 110,
  },
  {
    id: 'xn',
    name: '夏都莫家街',
    shortName: '西宁',
    platePrefix: '青A',
    slogan: '高原清凉夏风，老酸奶炕锅羊排',
    color: '#0369A1',
    accentColor: '#BAE6FD',
    bgTint: '#E0F2FE',
    borderColor: '#075985',
    weather: 'gale',
    specialtyDesc: '金皮老酸奶 · 酿皮辣条 · 炕锅羊肉',
    parcelNames: {
      normal: '芝麻辣油酿皮盒',
      fresh: '青海湖牦牛酸奶',
      fragile: '甜醅青稞酥饼匣',
      long: '昆仑玉雕长摆架',
      fan: '莫家街炕锅羊排箱',
    },
    rankTitles: ['夏都清风', '青海湖飞骑', '三江源单王'],
    baseDailyHeat: 16800,
    baseRiders: 94,
  },
  {
    id: 'yc',
    name: '塞上鼓楼街',
    shortName: '银川',
    platePrefix: '宁A',
    slogan: '贺兰山下长街，手抓羊脖枸杞香',
    color: '#0D9488',
    accentColor: '#FDE68A',
    bgTint: '#CCFBF1',
    borderColor: '#0F766E',
    weather: 'sandstorm',
    specialtyDesc: '盐池滩手抓 · 八宝盖碗茶 · 红枸杞',
    parcelNames: {
      normal: '辣糊糊串串拼盒',
      fresh: '中宁鲜枸杞冰原浆',
      fragile: '八宝冰糖盖碗茶匣',
      long: '贺兰石砚长礼盒',
      fan: '盐池手抓滩羊大箱',
    },
    rankTitles: ['塞上飞骑', '贺兰踏沙手', '凤城金镖头'],
    baseDailyHeat: 17100,
    baseRiders: 99,
  },
  {
    id: 'wlmq',
    name: '天山大巴扎',
    shortName: '乌鲁木齐',
    platePrefix: '新A',
    slogan: '丝路驼铃远道，大盘鸡馕香不倒',
    color: '#B45309',
    accentColor: '#FACC15',
    bgTint: '#FEF3C7',
    borderColor: '#92400E',
    weather: 'snowy',
    specialtyDesc: '沙湾大盘鸡 · 烤包子芝麻馕 · 卡瓦斯',
    parcelNames: {
      normal: '皮薄脆香烤包子',
      fresh: '蜂蜜气泡卡瓦斯',
      fragile: '阿克苏冰糖果盘',
      long: '新疆冬不拉琴盒',
      fan: '皮带面大盘鸡巨箱',
    },
    rankTitles: ['巴扎快骑', '天山踏雪马', '丝路大单王'],
    baseDailyHeat: 18300,
    baseRiders: 115,
  },
  {
    id: 'hkg',
    name: '香江弥敦道',
    shortName: '香港',
    platePrefix: '港',
    slogan: '叮叮车旁穿行，丝袜奶茶菠萝油',
    color: '#E11D48',
    accentColor: '#FDE047',
    bgTint: '#FFE4E6',
    borderColor: '#BE123C',
    weather: 'rainy',
    specialtyDesc: '冰镇丝袜奶茶 · 冰火菠萝油 · 云吞面',
    parcelNames: {
      normal: '竹升鲜虾云吞面',
      fresh: '港式冰镇丝袜奶茶',
      fragile: '酥皮冰火菠萝油',
      long: '霓虹港风长招牌',
      fan: '避风塘炒蟹大食箱',
    },
    rankTitles: ['旺角铁骑', '维港闪电侠', '香江金牌镖'],
    baseDailyHeat: 22900,
    baseRiders: 164,
  },
  {
    id: 'mo',
    name: '濠江官也街',
    shortName: '澳门',
    platePrefix: '澳',
    slogan: '葡式碎石穿巷，现烤蛋挞猪扒包',
    color: '#059669',
    accentColor: '#FDE047',
    bgTint: '#D1FAE5',
    borderColor: '#047857',
    weather: 'dusk',
    specialtyDesc: '葡式焦糖蛋挞 · 猪扒包 · 木糠布丁',
    parcelNames: {
      normal: '脆皮厚切猪扒包',
      fresh: '冻柠竹蔗茅根水',
      fragile: '现烤葡式蛋挞礼盒',
      long: '大三巴手作彩灯架',
      fan: '澳葡马介休铜锅箱',
    },
    rankTitles: ['官也轻骑', '跨海大桥王', '濠江葡韵单王'],
    baseDailyHeat: 19200,
    baseRiders: 124,
  },
  {
    id: 'tb',
    name: '台北饶河街',
    shortName: '台北',
    platePrefix: '台A',
    slogan: '机车瀑布并肩，卤肉珍珠奶茶飙送',
    color: '#2563EB',
    accentColor: '#FDE047',
    bgTint: '#DBEAFE',
    borderColor: '#1D4ED8',
    weather: 'rainy',
    specialtyDesc: '古早卤肉饭 · 黑糖波霸鲜奶 · 凤梨酥',
    parcelNames: {
      normal: '秘制古早卤肉饭',
      fresh: '黑糖波霸珍珠鲜奶',
      fragile: '金砖土凤梨酥礼匣',
      long: '天灯祝福长礼筒',
      fan: '夜市区蚵仔煎大食箱',
    },
    rankTitles: ['机车先锋', '信义风驰手', '台北夜市单王'],
    baseDailyHeat: 21400,
    baseRiders: 150,
  },
];

export function getCityZoneById(id?: string | null): CityZoneDef {
  return CITY_ZONES.find((c) => c.id === id) ?? CITY_ZONES[0];
}

export type CityRoadTraitId =
  | 'mountain_slope'
  | 'coastal_wind'
  | 'icy_snow'
  | 'sand_gale'
  | 'rain_alley'
  | 'night_rush';

export interface CityRoadTraitDef {
  id: CityRoadTraitId;
  shortLabel: string;
  desc: string;
  tipHint: string;
  roadMechanic?: 'crosswind' | 'slope';
  windMult: number;
  tractionDelta: number;
  spacingMult: number;
  suddenEventMult: number;
  puddleBoost: number;
  bumpBoost: number;
  ebikeBoost: number;
  tipBonusRate: number;
  accentColor: string;
  bgTint: string;
}

export const CITY_ROAD_TRAITS: Record<CityRoadTraitId, CityRoadTraitDef> = {
  mountain_slope: {
    id: 'mountain_slope',
    shortLabel: '山城坡弯',
    desc: '陡坡缓弯起伏，货塔易侧倾，慢速进站有稳停奖',
    tipHint: '坡道控速 · 小费+12%',
    roadMechanic: 'slope',
    windMult: 1.0,
    tractionDelta: -0.02,
    spacingMult: 0.98,
    suddenEventMult: 1.0,
    puddleBoost: 0,
    bumpBoost: 0.08,
    ebikeBoost: 0,
    tipBonusRate: 0.12,
    accentColor: '#B45309',
    bgTint: '#FEF3C7',
  },
  coastal_wind: {
    id: 'coastal_wind',
    shortLabel: '跨江横风',
    desc: '阵风侧推车身，低重心叠放与绑带收益显著',
    tipHint: '抗风压低 · 小费+12%',
    roadMechanic: 'crosswind',
    windMult: 1.05,
    tractionDelta: -0.03,
    spacingMult: 1.0,
    suddenEventMult: 1.0,
    puddleBoost: 0.02,
    bumpBoost: 0,
    ebikeBoost: 0,
    tipBonusRate: 0.12,
    accentColor: '#0369A1',
    bgTint: '#E0F2FE',
  },
  icy_snow: {
    id: 'icy_snow',
    shortLabel: '冰雪湿滑',
    desc: '积雪路面刹车距离拉长，提前松油可稳住货塔',
    tipHint: '冰雪加急 · 小费+15%',
    windMult: 1.05,
    tractionDelta: -0.06,
    spacingMult: 1.04,
    suddenEventMult: 1.04,
    puddleBoost: 0.06,
    bumpBoost: 0.02,
    ebikeBoost: 0,
    tipBonusRate: 0.15,
    accentColor: '#0284C7',
    bgTint: '#E0F2FE',
  },
  sand_gale: {
    id: 'sand_gale',
    shortLabel: '大漠风沙',
    desc: '强阵风与颠簸并行，高塔风险大但沙尘补贴丰厚',
    tipHint: '沙尘补贴 · 小费+15%',
    roadMechanic: 'crosswind',
    windMult: 1.2,
    tractionDelta: -0.04,
    spacingMult: 1.02,
    suddenEventMult: 0.96,
    puddleBoost: 0,
    bumpBoost: 0.07,
    ebikeBoost: 0,
    tipBonusRate: 0.15,
    accentColor: '#C2410C',
    bgTint: '#FFEDD5',
  },
  rain_alley: {
    id: 'rain_alley',
    shortLabel: '烟雨窄巷',
    desc: '积水与窄巷交错，切道轻柔避免甩尾刮墙',
    tipHint: '雨巷加急 · 小费+10%',
    windMult: 1.0,
    tractionDelta: -0.04,
    spacingMult: 0.95,
    suddenEventMult: 0.96,
    puddleBoost: 0.09,
    bumpBoost: 0,
    ebikeBoost: 0.02,
    tipBonusRate: 0.1,
    accentColor: '#0F766E',
    bgTint: '#CCFBF1',
  },
  night_rush: {
    id: 'night_rush',
    shortLabel: '商圈急流',
    desc: '晚峰车流密集节奏更快，灵巧避障连击更爽',
    tipHint: '晚峰单王 · 小费+10%',
    windMult: 1.0,
    tractionDelta: 0,
    spacingMult: 0.92,
    suddenEventMult: 0.9,
    puddleBoost: 0,
    bumpBoost: 0.02,
    ebikeBoost: 0.08,
    tipBonusRate: 0.1,
    accentColor: '#7C3AED',
    bgTint: '#EDE9FE',
  },
};

const CITY_ROAD_TRAIT_OVERRIDES: Partial<Record<CityId, CityRoadTraitId>> = {
  cq: 'mountain_slope',
  gy: 'mountain_slope',
  km: 'mountain_slope',
  ls: 'mountain_slope',
  xn: 'mountain_slope',
  sh: 'rain_alley',
  gz: 'rain_alley',
  hz: 'rain_alley',
  nn: 'rain_alley',
  hkg: 'rain_alley',
  fz: 'coastal_wind',
  hk: 'coastal_wind',
  tb: 'coastal_wind',
  wh: 'coastal_wind',
  bj: 'coastal_wind',
  tj: 'coastal_wind',
  ty: 'coastal_wind',
  hhht: 'coastal_wind',
  sy: 'icy_snow',
  cc: 'icy_snow',
  heb: 'icy_snow',
  wlmq: 'icy_snow',
  lz: 'sand_gale',
  yc: 'sand_gale',
};

export function getCityRoadTrait(city: CityZoneDef): CityRoadTraitDef {
  const override = CITY_ROAD_TRAIT_OVERRIDES[city.id];
  if (override) return CITY_ROAD_TRAITS[override];
  if (city.weather === 'snowy') return CITY_ROAD_TRAITS.icy_snow;
  if (city.weather === 'sandstorm') return CITY_ROAD_TRAITS.sand_gale;
  if (city.weather === 'rainy') return CITY_ROAD_TRAITS.rain_alley;
  if (city.weather === 'gale') return CITY_ROAD_TRAITS.coastal_wind;
  return CITY_ROAD_TRAITS.night_rush;
}

export interface CityStampRecord {
  firstClearDay: string;
  clears: number;
  bestTier: 1 | 2 | 3;
}

export interface CityStampMilestoneDef {
  needCount: number;
  title: string;
  rewardCoins: number;
  tipBonusRate: number;
  bonusLabel: string;
}

export const CITY_STAMP_FIRST_CLEAR_COINS = 120;

export const CITY_STAMP_MILESTONES: CityStampMilestoneDef[] = [
  { needCount: 1, title: '初出茅庐', rewardCoins: 150, tipBonusRate: 0, bonusLabel: '首城纪念' },
  { needCount: 3, title: '跨省驿使', rewardCoins: 300, tipBonusRate: 0.05, bonusLabel: '城市赛小费+5%' },
  { needCount: 6, title: '纵横南北', rewardCoins: 500, tipBonusRate: 0.1, bonusLabel: '城市赛小费+10%' },
  { needCount: 12, title: '九州镖师', rewardCoins: 800, tipBonusRate: 0.15, bonusLabel: '城市赛小费+15%' },
  { needCount: 20, title: '万里行者', rewardCoins: 1200, tipBonusRate: 0.2, bonusLabel: '城市赛小费+20%' },
  { needCount: 35, title: '神州单王', rewardCoins: 2500, tipBonusRate: 0.25, bonusLabel: '城市赛小费+25%' },
];

export type CityWeeklyAffixId =
  | 'gale_week'
  | 'fragile_bounty'
  | 'express_sprint'
  | 'low_bridge'
  | 'rain_rush'
  | 'heavy_haul_week';

export interface CityWeeklyAffixDef {
  id: CityWeeklyAffixId;
  name: string;
  shortTag: string;
  effectText: string;
  accentColor: string;
  bgTint: string;
  windMult: number;
  forceCrosswind?: boolean;
  tractionDelta: number;
  puddleBoost: number;
  bumpBoost: number;
  clearanceDelta: number;
  urgencyBoost?: boolean;
  fragileBoost?: boolean;
  heavyMixBoost?: boolean;
  tipBonusRate: number;
  seasonScoreMult: number;
}

export const CITY_WEEKLY_AFFIXES: CityWeeklyAffixDef[] = [
  {
    id: 'gale_week',
    name: '强侧风周',
    shortTag: '🌪️强侧风周',
    effectText: '侧风增强35% · 稳塔小费+25%',
    accentColor: '#0369A1',
    bgTint: '#E0F2FE',
    windMult: 1.35,
    forceCrosswind: true,
    tractionDelta: -0.04,
    puddleBoost: 0,
    bumpBoost: 0,
    clearanceDelta: 0,
    tipBonusRate: 0.25,
    seasonScoreMult: 1.0,
  },
  {
    id: 'fragile_bounty',
    name: '易碎高赏周',
    shortTag: '💎易碎高赏周',
    effectText: '易碎件大增 · 护脆小费+30%',
    accentColor: '#BE123C',
    bgTint: '#FFE4E6',
    windMult: 1.0,
    tractionDelta: 0,
    puddleBoost: 0,
    bumpBoost: 0.12,
    clearanceDelta: 0,
    fragileBoost: true,
    tipBonusRate: 0.3,
    seasonScoreMult: 1.0,
  },
  {
    id: 'express_sprint',
    name: '急送竞速周',
    shortTag: '⚡急送竞速周',
    effectText: '急件密集 · 赛季分+15% · 小费+20%',
    accentColor: '#B45309',
    bgTint: '#FEF3C7',
    windMult: 1.0,
    tractionDelta: 0,
    puddleBoost: 0,
    bumpBoost: 0,
    clearanceDelta: 0,
    urgencyBoost: true,
    tipBonusRate: 0.2,
    seasonScoreMult: 1.15,
  },
  {
    id: 'low_bridge',
    name: '限高特训周',
    shortTag: '🚧限高特训周',
    effectText: '限高收紧1格 · 控高小费+25%',
    accentColor: '#C2410C',
    bgTint: '#FFEDD5',
    windMult: 1.0,
    tractionDelta: 0,
    puddleBoost: 0,
    bumpBoost: 0.04,
    clearanceDelta: -1,
    tipBonusRate: 0.25,
    seasonScoreMult: 1.0,
  },
  {
    id: 'rain_rush',
    name: '雨夜急行周',
    shortTag: '🌧️雨夜急行周',
    effectText: '积水增多略滑 · 控速小费+28%',
    accentColor: '#1D4ED8',
    bgTint: '#DBEAFE',
    windMult: 1.1,
    tractionDelta: -0.06,
    puddleBoost: 0.16,
    bumpBoost: 0,
    clearanceDelta: 0,
    tipBonusRate: 0.28,
    seasonScoreMult: 1.0,
  },
  {
    id: 'heavy_haul_week',
    name: '重装大件周',
    shortTag: '📦重装大件周',
    effectText: '大件长件增多 · 赛季分+15% · 小费+20%',
    accentColor: '#6D28D9',
    bgTint: '#EDE9FE',
    windMult: 1.0,
    tractionDelta: 0,
    puddleBoost: 0,
    bumpBoost: 0.06,
    clearanceDelta: 0,
    heavyMixBoost: true,
    tipBonusRate: 0.2,
    seasonScoreMult: 1.15,
  },
];

export function getCityWeeklyAffix(seasonKey: string): CityWeeklyAffixDef {
  let hash = 0;
  for (let i = 0; i < seasonKey.length; i++) {
    hash = (hash * 31 + seasonKey.charCodeAt(i)) >>> 0;
  }
  return CITY_WEEKLY_AFFIXES[hash % CITY_WEEKLY_AFFIXES.length];
}

export const CITY_CONTRIBUTION_THRESHOLDS = [0, 300, 900];

export function getCityCourierTitle(
  cityId: CityId,
  contribution: number
): { tier: number; title: string; nextNeed: number | null; strapBonus: number } {
  const zone = getCityZoneById(cityId);
  if (contribution >= CITY_CONTRIBUTION_THRESHOLDS[2]) {
    return { tier: 3, title: zone.rankTitles[2], nextNeed: null, strapBonus: 1 };
  }
  if (contribution >= CITY_CONTRIBUTION_THRESHOLDS[1]) {
    return {
      tier: 2,
      title: zone.rankTitles[1],
      nextNeed: CITY_CONTRIBUTION_THRESHOLDS[2] - contribution,
      strapBonus: 0,
    };
  }
  return {
    tier: 1,
    title: zone.rankTitles[0],
    nextNeed: CITY_CONTRIBUTION_THRESHOLDS[1] - contribution,
    strapBonus: 0,
  };
}

export interface TowerSkin {
  id: string;
  name: string;
  desc: string;
  price: number;
  platformColor: string;
  topColor: string;
  accentColor: string;
  /** Limited rack paint unlocked by completing this festival. */
  festivalId?: FestivalId;
  /** Limited rack paint unlocked by finishing in the Top 100 of the City Challenge weekend season settlement. */
  citySeasonReward?: boolean;
}

export const TOWER_SKINS: TowerSkin[] = [
  {
    id: 't0',
    name: '原木货架',
    desc: '厚实原木托板搭配米色加固带，\n经典百搭且重心沉稳的基础底座。',
    price: 0,
    platformColor: '#8B5A33',
    topColor: '#F6E6C8',
    accentColor: '#FACC15',
  },
  {
    id: 't1',
    name: '朱漆货塔',
    desc: '传统朱红漆木镶嵌黄铜金角码，\n亮眼喜庆宛如百年老字号金招牌。',
    price: 800,
    platformColor: '#9E3F2F',
    topColor: '#FFD8A8',
    accentColor: '#FACC15',
  },
  {
    id: 't2',
    name: '霓虹货塔',
    desc: '深色金属夜架环绕青粉发光带，\n夜间送单老远就能一眼认出你。',
    price: 2800,
    platformColor: '#2C3A4A',
    topColor: '#7DE8D6',
    accentColor: '#22D3EE',
  },
  {
    id: 't3',
    name: '赛博货塔',
    desc: '紫黑合金托架配电光蓝警示边，\n高架桥上飞驰如同移动赛博灯塔。',
    price: 4800,
    platformColor: '#3B2A5A',
    topColor: '#B9A7FF',
    accentColor: '#22D3EE',
  },
  {
    id: 't4',
    name: '年味货塔',
    desc: '朱红灯笼底座镌刻鎏金祥云纹，\n满载新春年货礼盒稳当又喜庆。',
    price: 0,
    platformColor: '#8B1E1E',
    topColor: '#FDE68A',
    accentColor: '#F59E0B',
    festivalId: 'spring_festival',
  },
  {
    id: 't5',
    name: '月宫货塔',
    desc: '紫金满月底座雕饰折桂暗花纹，\n夜色下护送月饼礼盒雅致又团圆。',
    price: 0,
    platformColor: '#4C1D95',
    topColor: '#FDE68A',
    accentColor: '#FACC15',
    festivalId: 'mid_autumn',
  },
  {
    id: 't6',
    name: '雪松货塔',
    desc: '深绿松枝底座覆有薄雪防滑纹，\n凛冽寒风里托举热饮依然稳如钟。',
    price: 0,
    platformColor: '#14532D',
    topColor: '#D1FAE5',
    accentColor: '#A7F3D0',
    festivalId: 'winter_warm',
  },
  {
    id: 't7',
    name: '巅峰金冠塔',
    desc: '黑金碳纤底盘镶嵌皇冠鎏金角，\n十强专属冠军级轻量化承重货塔。',
    price: 0,
    platformColor: '#78350F',
    topColor: '#FDE047',
    accentColor: '#F59E0B',
    citySeasonReward: true,
  },
];

export interface AccessoryUpgrade {
  id: string;
  name: string;
  freshBonusSec: number;
  fragileExtraDurability: number;
  hornCooldown: number;
  price: number;
  desc: string;
  /** Rare tower accessory unlocked by finishing in the Top 10 of the City Challenge weekend season settlement. */
  citySeasonReward?: boolean;
}

export const ACCESSORY_UPGRADES: AccessoryUpgrade[] = [
  { id: 'a0', name: '基础帆布袋', freshBonusSec: 0, fragileExtraDurability: 0, hornCooldown: 1.2, price: 0, desc: '标准耐磨帆布配送袋基础配置，\n车载喇叭鸣笛冷却时间为1.2秒。' },
  { id: 'a1', name: '冰袋保温层', freshBonusSec: 6, fragileExtraDurability: 0, hornCooldown: 1.2 , price: 150, desc: '内嵌加厚蓄冷冰袋锁住冷链温度，\n生鲜与冰饮保鲜倒计时额外+6秒。' },
  { id: 'a2', name: '气泡防撞垫', freshBonusSec: 6, fragileExtraDurability: 1, hornCooldown: 1.0 , price: 1050, desc: '生鲜保鲜+6秒且易碎品耐久+1，\n改装清脆喇叭令鸣笛冷却缩至1秒。' },
  { id: 'a3', name: '单王全能套装', freshBonusSec: 10, fragileExtraDurability: 1, hornCooldown: 0.8 , price: 2600, desc: '生鲜保鲜+10秒且易碎品耐久+1，\n高频气动喇叭鸣笛冷却仅需0.8秒。' },
  {
    id: 'a4',
    name: '巅峰陀螺稳塔仪',
    freshBonusSec: 12,
    fragileExtraDurability: 2,
    hornCooldown: 0.65,
    price: 0,
    citySeasonReward: true,
    desc: '生鲜保鲜+12秒且易碎品耐久+2，\n极速电音喇叭鸣笛冷却仅0.65秒。',
  },
];

export type CitySeasonTierKey = 'top3' | 'top10' | 'top50' | 'participate';

export interface CitySeasonRewardTier {
  key: CitySeasonTierKey;
  tierOrder: number;
  minRank: number;
  maxRank: number;
  badgeTitle: string;
  rankLabel: string;
  minScore: number;
  rewardCoins: number;
  canUnlockRareAccessory?: boolean;
  canUnlockSeasonCosmetic?: boolean;
  rewardDesc: string;
  accentColor: string;
  bgTint: string;
}

export interface CityWeeklyCrateDef {
  id: number;
  needClears: number;
  label: string;
  coins: number;
  straps: number;
}

export const CITY_WEEKLY_CRATES: CityWeeklyCrateDef[] = [
  { id: 0, needClears: 2, label: '2胜补给箱', coins: 150, straps: 1 },
  { id: 1, needClears: 5, label: '5胜进阶箱', coins: 320, straps: 1 },
  { id: 2, needClears: 10, label: '10胜满勤箱', coins: 600, straps: 2 },
];

export const CITY_SEASON_REWARD_TIERS: CitySeasonRewardTier[] = [
  {
    key: 'top3',
    tierOrder: 4,
    minRank: 1,
    maxRank: 3,
    badgeTitle: '三甲至尊',
    rankLabel: '全国第 1–3 名',
    minScore: 2400,
    rewardCoins: 880,
    canUnlockRareAccessory: true,
    canUnlockSeasonCosmetic: true,
    rewardDesc: '每周限解锁1件：按序解锁货塔→涂装→压轴稀有配件「巅峰陀螺稳塔仪」+ 880币',
    accentColor: '#DC2626',
    bgTint: '#FEE2E2',
  },
  {
    key: 'top10',
    tierOrder: 3,
    minRank: 4,
    maxRank: 10,
    badgeTitle: '全国十强',
    rankLabel: '全国第 4–10 名',
    minScore: 1400,
    rewardCoins: 560,
    canUnlockRareAccessory: false,
    canUnlockSeasonCosmetic: true,
    rewardDesc: '每周限解锁1件：按序解锁限定货塔→涂装（累计3周十强可解锁稀有配件）+ 560币',
    accentColor: '#D97706',
    bgTint: '#FEF3C7',
  },
  {
    key: 'top50',
    tierOrder: 2,
    minRank: 11,
    maxRank: 50,
    badgeTitle: '战区精英',
    rankLabel: '全国第 11–50 名',
    minScore: 600,
    rewardCoins: 280,
    rewardDesc: '赛季冲榜奖金 +280金币（仅全国前10名发放限定涂装与稀有货塔配件）',
    accentColor: '#0284C7',
    bgTint: '#E0F2FE',
  },
  {
    key: 'participate',
    tierOrder: 1,
    minRank: 51,
    maxRank: 2400,
    badgeTitle: '城市赛先锋',
    rankLabel: '全国第 51+ 名',
    minScore: 1,
    rewardCoins: 120,
    rewardDesc: '赛季参赛津贴 +120金币（每周一0点重置积分 · 周末结算全国排名）',
    accentColor: '#78553A',
    bgTint: '#F5EFE4',
  },
];

export type NeighborId =
  | 'programmer'
  | 'mask_girl'
  | 'grandpa'
  | 'coach'
  | 'auntie_lin'
  | 'cat_cafe'
  | 'skater_boy'
  | 'office_lady'
  | 'fishmonger'
  | 'dockworker'
  | 'station_attendant'
  | 'porter'
  | 'tower_guard'
  | 'esports_manager'
  | 'drone_pilot';

export interface NeighborStoryChapter {
  minDeliveries: number;
  /** Optional familiarity gate (5th act unlocks at 5 hearts / 25 familiarity). */
  minFamiliarity?: number;
  title: string;
  line: string;
  unboxLine: string;
  unboxOutcome: 'delight' | 'cat_hijack' | 'oops';
}

export interface NeighborFeedbackEntry {
  parcelName: string;
  parcelType: ParcelType;
  mood: 'love' | 'ok' | 'bad';
  note: string;
  day: string;
}

export interface NeighborSpecialRequest {
  title: string;
  parcelType: ParcelType;
  parcelName: string;
  urgency: ParcelUrgency;
  rewardCoins: number;
  badgeTitle: string;
  streakTarget: number;
  questLine: string;
  questUnboxLine: string;
}

export interface NeighborPreferenceConfig {
  /** Parcel types that satisfy this neighbor's route preference and advance their streak. */
  preferredTypes: ParcelType[];
  /** Short category label shown in Pickup & Codex (e.g., 健身长件, 冰饮续命). */
  prefLabel: string;
  lovedFeedback: string[];
  neutralFeedback: string[];
  damagedFeedback: string[];
  specialRequest: NeighborSpecialRequest;
}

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
  /** Consistent neighborhood side (0 = left curb, 2 = right curb) so players learn the street! */
  preferredSide: 0 | 2;
  /** Short architectural landmark tag rendered at the curb sign. */
  landmarkLabel: string;
  /** 4-chapter continuous storyline unlocked as delivery count grows. */
  storyChapters: NeighborStoryChapter[];
  /** Earned relationship points; only special orders on successful mainline runs count. */
  familiarity?: number;
  /** Claimed heart gifts: 'h4', 'h5'. */
  claimedGifts?: string[];
  /** Daily familiarity cap bookkeeping. */
  familiarityDay?: string;
  familiarityToday?: number;
  /** Neighbor satisfaction score (0-100, starts at 50). Driven by parcel-type preference & intact delivery. */
  satisfaction?: number;
  /** Consecutive intact deliveries matching this neighbor's preferred parcel type(s). */
  prefStreak?: number;
  /** Recent delivery feedback entries (up to 5) shown in Codex. */
  feedbackLog?: NeighborFeedbackEntry[];
  /** Permanently unlocked once prefStreak reaches streakTarget; refreshes daily for collection. */
  specialQuestUnlocked?: boolean;
  /** Calendar YYYY-MM-DD when today's Special Request Quest was completed. */
  specialQuestDay?: string;
  /** Lifetime completions of this neighbor's Special Request Quest. */
  specialQuestDoneCount?: number;
}

/** First level at which each neighbor can appear as a delivery destination. */
export const NEIGHBOR_UNLOCK_LEVEL: Record<NeighborId, number> = {
  programmer: 1,
  mask_girl: 1,
  grandpa: 1,
  coach: 1,
  auntie_lin: 10,
  cat_cafe: 10,
  skater_boy: 10,
  office_lady: 19,
  fishmonger: 37,
  dockworker: 37,
  station_attendant: 46,
  porter: 46,
  tower_guard: 19,
  esports_manager: 28,
  drone_pilot: 28,
};

export function getNeighborsForLevel<T extends { id: NeighborId }>(neighbors: T[], level: number): T[] {
  const available = neighbors.filter((n) => level >= (NEIGHBOR_UNLOCK_LEVEL[n.id] ?? 1));
  return available.length > 0 ? available : neighbors.slice(0, 4);
}

export interface CodexDistrictPerkDef {
  page: number;
  tabLabel: string;
  perkName: string;
  shortDesc: string;
  accentColor: string;
  bgTint: string;
}

export const CODEX_DISTRICT_PERKS: CodexDistrictPerkDef[] = [
  {
    page: 0,
    tabLabel: '老街坊',
    perkName: '老街护脆',
    shortDesc: '易碎耐摔+1',
    accentColor: '#DB2777',
    bgTint: '#FCE7F3',
  },
  {
    page: 1,
    tabLabel: '老巷 CBD',
    perkName: '冷链保鲜',
    shortDesc: '生鲜保鲜+2秒',
    accentColor: '#0284C7',
    bgTint: '#E0F2FE',
  },
  {
    page: 2,
    tabLabel: '码头山城',
    perkName: '稳塔护航',
    shortDesc: '货塔防晃+10%',
    accentColor: '#D97706',
    bgTint: '#FEF3C7',
  },
  {
    page: 3,
    tabLabel: '新街区',
    perkName: '联单小费',
    shortDesc: '全单小费+15%',
    accentColor: '#7C3AED',
    bgTint: '#EDE9FE',
  },
];

/**
 * Each neighbour's "心头好": only this exact type + urgency counts toward familiarity.
 * Normal deliveries still unlock the codex and progress the story.
 */
export const SPECIAL_ORDERS: Record<NeighborId, { type: ParcelType; urgency: ParcelUrgency }> = {
  programmer: { type: 'fresh', urgency: 'express' },
  mask_girl: { type: 'fragile', urgency: 'express' },
  grandpa: { type: 'normal', urgency: 'priority' },
  coach: { type: 'long', urgency: 'express' },
  auntie_lin: { type: 'fan', urgency: 'priority' },
  cat_cafe: { type: 'fragile', urgency: 'priority' },
  skater_boy: { type: 'long', urgency: 'express' },
  office_lady: { type: 'fresh', urgency: 'express' },
  fishmonger: { type: 'fresh', urgency: 'express' },
  dockworker: { type: 'normal', urgency: 'priority' },
  tower_guard: { type: 'normal', urgency: 'priority' },
  esports_manager: { type: 'fresh', urgency: 'express' },
  drone_pilot: { type: 'normal', urgency: 'express' },
  station_attendant: { type: 'long', urgency: 'priority' },
  porter: { type: 'fan', urgency: 'express' },
};

export const NEIGHBOR_PREFERENCE_CONFIGS: Record<NeighborId, NeighborPreferenceConfig> = {
  programmer: {
    preferredTypes: ['fresh'],
    prefLabel: '冰饮生鲜',
    lovedFeedback: ['冰度刚好，写代码瞬间提神！', '续命冰饮准点到，这波必须五星！'],
    neutralFeedback: ['收到了，下次能顺带点冰饮就更棒了~', '件没问题，但更想喝口冰咖啡续命。'],
    damagedFeedback: ['洒键盘旁边了…下次过坎稳一点啊！'],
    specialRequest: {
      title: '深夜版本续命箱',
      parcelType: 'fresh',
      parcelName: '双倍冰美式箱',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '深夜续命官',
      streakTarget: 3,
      questLine: '全组都在等这箱冰美式上线，就信你了！',
      questUnboxLine: '冰块还在咔咔响！全组起立为你鼓掌！',
    },
  },
  mask_girl: {
    preferredTypes: ['fragile'],
    prefLabel: '甜品鲜花',
    lovedFeedback: ['奶油和花瓣都完好无损，太贴心啦！', '每次送易碎品都这么稳，好评拉满！'],
    neutralFeedback: ['收到啦~不过我平时更爱点甜品和鲜花。', '包裹不错，下次帮我带盒草莓蛋糕呀！'],
    damagedFeedback: ['呜呜蹭花啦…易碎件一定要放顶层护好！'],
    specialRequest: {
      title: '限定草莓塔特送',
      parcelType: 'fragile',
      parcelName: '限定草莓塔',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '护花甜品师',
      streakTarget: 3,
      questLine: '闺蜜聚会压轴甜品，拜托稳稳护送到！',
      questUnboxLine: '丝毫不差！连糖霜都没抖落一粒！',
    },
  },
  grandpa: {
    preferredTypes: ['normal'],
    prefLabel: '棋社急件',
    lovedFeedback: ['送件利索又准时，比巷口信鸽还快！', '文件药盒干干爽爽，大爷记住你啦！'],
    neutralFeedback: ['收下喽，不过老头子最常收的还是文件药盒。', '行嘞，下回有棋社信件优先给我送！'],
    damagedFeedback: ['哎哟边角磕皱了，急件可得慢过坑！'],
    specialRequest: {
      title: '棋社决赛秘件',
      parcelType: 'normal',
      parcelName: '檀木象棋礼盒',
      urgency: 'priority',
      rewardCoins: 50,
      badgeTitle: '凉亭信赖骑手',
      streakTarget: 3,
      questLine: '今儿棋社总决赛，这副珍藏棋就交给你送！',
      questUnboxLine: '八哥都跟着鼓掌：好小伙，稳当！',
    },
  },
  coach: {
    preferredTypes: ['long'],
    prefLabel: '健身器材/长件',
    lovedFeedback: ['大件长器材都能稳稳扛来，核心够硬！', '这批铁馆长件太及时了，练完加练两组！'],
    neutralFeedback: ['谢了小哥！下回有健身器材和长件尽管往铁馆送！', '收到了，铁馆最缺的还是长件器材！'],
    damagedFeedback: ['器材刮漆了！窄巷侧挂得当心点啊兄弟！'],
    specialRequest: {
      title: '铁馆器材特送',
      parcelType: 'long',
      parcelName: '健身杠铃套件',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '铁馆特约力士',
      streakTarget: 3,
      questLine: '新到的定制杠铃杆，全街只有你车架扛得住！',
      questUnboxLine: '教练单手扛杆：稳得像磐石，铁馆封你MVP！',
    },
  },
  auntie_lin: {
    preferredTypes: ['fan', 'fresh'],
    prefLabel: '厨电生鲜',
    lovedFeedback: ['姨的铺子就缺这种好家电和新鲜食材！', '送得又快又稳，来拿个刚出笼的大肉包！'],
    neutralFeedback: ['谢谢小伙子，铺子里平时最常买的是家电和生鲜。', '收到啦，下回生鲜厨电优先给姨留着！'],
    damagedFeedback: ['哎呀摔松动了，重件可得放低垫底呀！'],
    specialRequest: {
      title: '早市黄金蒸屉单',
      parcelType: 'fan',
      parcelName: '商用蒸锅家电',
      urgency: 'priority',
      rewardCoins: 50,
      badgeTitle: '老街暖胃搭档',
      streakTarget: 3,
      questLine: '早市加开新灶台，这台新厨电全指望你啦！',
      questUnboxLine: '通电一试热气腾腾，林姨塞你一兜热包子！',
    },
  },
  cat_cafe: {
    preferredTypes: ['fragile', 'fresh'],
    prefLabel: '猫咖鲜食/易碎',
    lovedFeedback: ['罐头和猫薄荷盆栽完好无损，胖橘蹭你腿啦！', '送得这么温柔，全店小猫都给你点赞！'],
    neutralFeedback: ['谢谢骑手~不过小猫们最期待鲜奶和花盆呢。', '收到了，下次多给我们送鲜食和易碎摆件呀！'],
    damagedFeedback: ['猫爬架玻璃件裂了点…下回轻点刹车哦！'],
    specialRequest: {
      title: '胖橘生日罐头塔',
      parcelType: 'fragile',
      parcelName: '猫咪水晶礼盒',
      urgency: 'priority',
      rewardCoins: 50,
      badgeTitle: '猫盟金牌骑士',
      streakTarget: 3,
      questLine: '胖橘今天过生日，这盒易碎礼盒千万稳住！',
      questUnboxLine: '胖橘端坐开箱，赐你一枚金色肉垫印章！',
    },
  },
  skater_boy: {
    preferredTypes: ['long'],
    prefLabel: '滑板长件潮玩',
    lovedFeedback: ['长件板面一点没磕，压弯技术比我还帅！', '这单长件送到位，街头兄弟全服你！'],
    neutralFeedback: ['谢啦老哥，不过我最爱收的还是长件潮玩！', '行！下回吉他长件记得直接甩我这儿！'],
    damagedFeedback: ['板面边角蹭到了，过窄巷记得收着点！'],
    specialRequest: {
      title: '街头赛限定板面',
      parcelType: 'long',
      parcelName: '涂鸦定制滑板',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '追风领航拍档',
      streakTarget: 3,
      questLine: '滑板决赛马上开场，限定长板全靠你飙过来！',
      questUnboxLine: '阿亮当场腾空炫技：老哥太顶了！',
    },
  },
  office_lady: {
    preferredTypes: ['fresh'],
    prefLabel: '下午茶冷链',
    lovedFeedback: ['冰饮还挂着水珠，整层同事都夸你专业！', '准时又冰爽，双子塔最佳骑手非你莫属！'],
    neutralFeedback: ['收到啦，下午茶时段还是最需要冰饮冷链哦。', '不错，下次奶茶咖啡单继续找你！'],
    damagedFeedback: ['杯盖有点漏啦，颠簸路段记得降速！'],
    specialRequest: {
      title: '双子塔团建冰饮',
      parcelType: 'fresh',
      parcelName: '全组冰饮礼箱',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: 'CBD首席茶官',
      streakTarget: 3,
      questLine: '签约庆功下午茶，28楼全员等你冰爽送达！',
      questUnboxLine: '全层欢呼！Vivi直接发了双倍庆功红包！',
    },
  },
  fishmonger: {
    preferredTypes: ['fresh'],
    prefLabel: '码头冰鲜',
    lovedFeedback: ['冷气足得冒泡，陈叔卖了二十年鱼就服你！', '冰鲜准时抢鲜到摊，今晚鱼汤管够！'],
    neutralFeedback: ['收下了，码头摊位最要紧的还是冰鲜冷链！', '中！下回鲜奶冰鲜优先往江边送！'],
    damagedFeedback: ['化水可不行，冰鲜得放顶层先送才稳！'],
    specialRequest: {
      title: '早市头茬冰鲜箱',
      parcelType: 'fresh',
      parcelName: '码头特级冰鲜',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '码头抢鲜达人',
      streakTarget: 3,
      questLine: '头班渔船刚上岸的冰鲜，赶在开市前稳送到！',
      questUnboxLine: '掀箱冰雾四散，整条码头都竖大拇指！',
    },
  },
  dockworker: {
    preferredTypes: ['normal', 'fan'],
    prefLabel: '泊位单据/设备',
    lovedFeedback: ['单据设备干爽准时，靠泊调度一点不耽误！', '江风这么大你还能稳送，真硬汉！'],
    neutralFeedback: ['收到！泊位平时最常等的是报关文件和设备。', '妥了，下回文件重件继续靠你！'],
    damagedFeedback: ['被江风晃磕着了，大风天绑带用起来！'],
    specialRequest: {
      title: '靠泊紧急调度箱',
      parcelType: 'normal',
      parcelName: '港务加急密件',
      urgency: 'priority',
      rewardCoins: 50,
      badgeTitle: '泊位铁血信使',
      streakTarget: 3,
      questLine: '万吨货轮马上靠岸，这批港务密件不能误点！',
      questUnboxLine: '汽笛长鸣！阿海把信号徽章别在你车头！',
    },
  },
  tower_guard: {
    preferredTypes: ['normal'],
    prefLabel: '大堂证件文件',
    lovedFeedback: ['证件文件整齐干爽，大堂签收效率第一！', '有你在，全楼访客急件从没出过岔子！'],
    neutralFeedback: ['收到了，大堂前台最常收的还是文件证件。', 'OK！下次加急文件直接递我前台就行！'],
    damagedFeedback: ['文件袋有点折痕，下次别压在重件底下！'],
    specialRequest: {
      title: '双子塔VIP通行证',
      parcelType: 'normal',
      parcelName: '贵宾门禁密盒',
      urgency: 'priority',
      rewardCoins: 50,
      badgeTitle: '双子塔绿通骑手',
      streakTarget: 3,
      questLine: '高管峰会门禁卡，麻烦亲自送到大堂前台！',
      questUnboxLine: '小周刷卡亮绿灯：以后进塔免登记！',
    },
  },
  esports_manager: {
    preferredTypes: ['fresh'],
    prefLabel: '开黑冰饮',
    lovedFeedback: ['冰饮到位，今晚五连胜稳了！五星走起！', '这速度比我网速还快，全馆玩家给你刷火箭！'],
    neutralFeedback: ['谢啦兄弟，开黑夜还是冰奶茶最香！', '收到了，下次多带冰饮冲一波连胜！'],
    damagedFeedback: ['洒了一点点，别急转弯把冰饮甩翻啦！'],
    specialRequest: {
      title: '决赛夜冰饮补给',
      parcelType: 'fresh',
      parcelName: '战队能量冰箱',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '电竞神速辅助',
      streakTarget: 3,
      questLine: '赛点局全队渴疯了，这箱冰饮就是MVP助攻！',
      questUnboxLine: '全馆欢呼GG！阿凯给你颁了黄金辅助章！',
    },
  },
  drone_pilot: {
    preferredTypes: ['normal', 'long'],
    prefLabel: '航电件/长配件',
    lovedFeedback: ['精密零件和机身长件分毫未损，空地绝配！', '地面交付比我无人机还准点，服气！'],
    neutralFeedback: ['收到，天桥机位最缺的是文件零件和长配件。', '谢了，下回有航电长件优先派给我！'],
    damagedFeedback: ['配件轻微震到了，颠簸路减速会更稳！'],
    specialRequest: {
      title: '天桥空投核心件',
      parcelType: 'normal',
      parcelName: '飞控精密模组',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '空地联运指挥',
      streakTarget: 3,
      questLine: '新航线试飞核心模组，全靠你地面接力送到！',
      questUnboxLine: '无人机腾空拉烟，空中画出五星好评！',
    },
  },
  station_attendant: {
    preferredTypes: ['long', 'normal'],
    prefLabel: '站台标牌/急件',
    lovedFeedback: ['掐点送达站台，比山城时刻表还准！', '长件站台牌稳稳落地，旅客都夸你！'],
    neutralFeedback: ['收到喽，站台平时最紧要的是时刻文件与长标牌。', '妥当，下次站台长件急件继续找你！'],
    damagedFeedback: ['坡道急刹蹭着了，进站提前减速最稳！'],
    specialRequest: {
      title: '山城站首班特件',
      parcelType: 'long',
      parcelName: '站台定制指示牌',
      urgency: 'priority',
      rewardCoins: 50,
      badgeTitle: '山城准点标兵',
      streakTarget: 3,
      questLine: '列车进站前必须挂好新标牌，全靠你准点！',
      questUnboxLine: '老周掐表：一秒不差！授予站台荣誉章！',
    },
  },
  porter: {
    preferredTypes: ['fan'],
    prefLabel: '重型大件家电',
    lovedFeedback: ['这么沉的家电塔都压得稳稳当当，真大力士！', '重件放底的本事一流，站台兄弟全服你！'],
    neutralFeedback: ['收到！行李房最佩服的还是扛重件大电器的骑手！', '中！下回大件家电尽管装满送过来！'],
    damagedFeedback: ['重件放太高摔晃啦，下次压低重心！'],
    specialRequest: {
      title: '山城重装货塔单',
      parcelType: 'fan',
      parcelName: '站台大功率冷风机',
      urgency: 'express',
      rewardCoins: 50,
      badgeTitle: '山城货塔传奇',
      streakTarget: 3,
      questLine: '行李房暑天急需大冷风机，只有你压得住坡道！',
      questUnboxLine: '阿力拍案叫绝：山城货塔王就是你！',
    },
  },
};

export function isParcelPreferredForNeighbor(neighborId: NeighborId, parcelType: ParcelType): boolean {
  const cfg = NEIGHBOR_PREFERENCE_CONFIGS[neighborId];
  return !!cfg && cfg.preferredTypes.includes(parcelType);
}

export function getSatisfactionTier(score: number): { label: string; color: string; tipBonus: number } {
  if (score >= 90) return { label: '铁杆死忠', color: '#B45309', tipBonus: 40 };
  if (score >= 70) return { label: '好评如潮', color: '#15803D', tipBonus: 25 };
  if (score >= 45) return { label: '邻里满意', color: '#0369A1', tipBonus: 10 };
  return { label: '尚待回暖', color: '#B91C1C', tipBonus: 0 };
}

export const FAMILIARITY_HEARTS = [3, 7, 12, 18, 25];

/** Long-term collection rewards: equip in the garage for a small, capped stat bonus. */
export interface RareCollectible {
  id: string;
  name: string;
  desc: string;
  /** Requires this many neighbours at 5 hearts. */
  requiredFiveHearts: number;
  tipMult: number;
  strapBonus?: number;
}

export const RARE_COLLECTIBLES: RareCollectible[] = [
  {
    id: 'r1',
    name: '老街人脉·铜',
    desc: '集齐 5 位 5 心街坊。全单小费 +5%。',
    requiredFiveHearts: 5,
    tipMult: 1.05,
  },
  {
    id: 'r2',
    name: '老街人脉·银',
    desc: '集齐 10 位 5 心街坊。全单小费 +10%。',
    requiredFiveHearts: 10,
    tipMult: 1.1,
  },
  {
    id: 'r3',
    name: '老街人脉·金',
    desc: '集齐 15 位 5 心街坊。全单小费 +15%，绑带 +1。',
    requiredFiveHearts: 15,
    tipMult: 1.15,
    strapBonus: 1,
  },
];

/** Fifth act for every neighbour: only the 5-heart relationship unlocks it. */
export const FIFTH_CHAPTERS: Record<NeighborId, NeighborStoryChapter> = {
  programmer: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·并肩熬夜', line: '以后我的 Bug，分你一半。', unboxLine: '他把“首席外卖官”的贴纸贴在你车头。', unboxOutcome: 'delight' },
  mask_girl: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·面膜搭子', line: '今天不赶时间，坐下来一起敷一张？', unboxLine: '她把限定面膜塞进你的车筐。', unboxOutcome: 'delight' },
  grandpa: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·鸟友', line: '我这鸟只认你的车铃声。', unboxLine: '大爷把鸟笼挂饰送给你。', unboxOutcome: 'delight' },
  coach: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·夜跑搭子', line: '以后夜跑，你骑车我跑步。', unboxLine: '教练把护腕绑在你车把上。', unboxOutcome: 'delight' },
  auntie_lin: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·包子管够', line: '以后来铺子，包子管够。', unboxLine: '林姨多塞了两笼包子。', unboxOutcome: 'delight' },
  cat_cafe: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·猫咖编外', line: '胖橘说你可以随时来撸猫。', unboxLine: '阿喵把猫爪贴纸贴在你车头。', unboxOutcome: 'delight' },
  skater_boy: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·街头兄弟', line: '下次滑板赛，你来当后勤。', unboxLine: '阿亮把限定板贴送你。', unboxOutcome: 'delight' },
  office_lady: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·下午茶搭子', line: '以后下午茶，永远给你留一杯。', unboxLine: 'Vivi 给了你一张终身折扣卡。', unboxOutcome: 'delight' },
  fishmonger: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·鱼汤管够', line: '码头这锅鱼汤，永远有你一碗。', unboxLine: '陈叔把“码头御用”木牌挂上你的车。', unboxOutcome: 'delight' },
  dockworker: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·泊位兄弟', line: '以后进码头，报我名字。', unboxLine: '阿海把缆绳结挂在车头。', unboxOutcome: 'delight' },
  tower_guard: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·塔内熟人', line: '整座双子塔都认得你了。', unboxLine: '小周给了你一张永久通行贴。', unboxOutcome: 'delight' },
  esports_manager: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·荣誉网管', line: '以后来开黑，机位永远留一个。', unboxLine: '阿凯把你的名字写上荣誉墙。', unboxOutcome: 'delight' },
  drone_pilot: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·空地双线', line: '空中这条线，也算你一份。', unboxLine: '小羽把“地面指挥”贴纸贴在你车头。', unboxOutcome: 'delight' },
  station_attendant: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·站台老友', line: '以后赶车，找我走快速通道。', unboxLine: '老周把站台纪念徽章别在你袖口。', unboxOutcome: 'delight' },
  porter: { minDeliveries: 0, minFamiliarity: 25, title: '第5幕·山城兄弟', line: '行李房就是你的补给站。', unboxLine: '阿力把“山城货塔王”臂章送给你。', unboxOutcome: 'delight' },
};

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
    preferredSide: 0,
    landmarkLabel: '204室·绿光屏',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·深夜Bug', line: '终于来了！我的续命奶茶！', unboxLine: '插上吸管连改三个 Bug！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·版本冲刺', line: '再晚 5 分钟服务器就要炸了！', unboxLine: '拆箱冰饮配键盘，稳住了！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·上线庆功', line: '项目上线啦！给全组点双倍奶茶！', unboxLine: '全组举杯，好评直接拉满！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·老街独游', line: '我辞职做独立游戏了，主角就照你画的！', unboxLine: '你已经被写进老街彩蛋里啦！', unboxOutcome: 'delight' },
    ],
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
    preferredSide: 0,
    landmarkLabel: '3号·绿植阳台',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·睡衣签收', line: '我的草莓蛋糕——没压坏吧？', unboxLine: '打开盒子：奶油尖尖都还是立着的！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·追剧夜宵', line: '面膜都要笑裂了，快给我拆开看看！', unboxLine: '一边敷面膜一边嗦甜品太幸福啦~', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·甜品副业', line: '我也开始烤蛋糕了，这批原料全靠你！', unboxLine: '顺手塞给你一块刚出炉的小酥饼！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·巷口甜品铺', line: '清风巷 3 号甜品窗口今天开张啦！', unboxLine: '镇店草莓塔永远给小黄驴留一份！', unboxOutcome: 'delight' },
    ],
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
    preferredSide: 2,
    landmarkLabel: '红柱凉亭·鸟笼',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·凉亭急件', line: '小伙子，你这喇叭比我的画眉还响！', unboxLine: '戴上老花镜拆信：棋社决赛通知到喽！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·新买鸟食', line: '慢点停！惊着我笼里的八哥啦！', unboxLine: '八哥探头啄开包装：谢谢小哥！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·棋坛决战', line: '孙子寄的檀木象棋，今天赢定老李头！', unboxLine: '大爷拍箱叫好，棋盘直接摆上石桌！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·老街名誉站长', line: '以后凉亭给你当歇脚点，水壶管够！', unboxLine: '大爷拎着鸟笼帮你指挥巷口交通！', unboxOutcome: 'delight' },
    ],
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
    preferredSide: 2,
    landmarkLabel: '铁馆·杠铃灯牌',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·重量测试', line: '这货塔够沉！小哥核心力量不错啊！', unboxLine: '单手举起大箱子做了三组弯举！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·铁汉柔情', line: '吉他到了？练完卧推给大伙弹一首！', unboxLine: '扫弦一响，铁馆小哥全跟着唱！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·街头义演', line: '周末老街联欢，就差这箱音响和装备！', unboxLine: '拆箱连线一次点亮，气氛燃爆！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·终身 VIP', line: '单王以后就是铁馆荣誉教练，蛋白粉管饱！', unboxLine: '铁馆大门口挂上了你的小黄驴海报！', unboxOutcome: 'delight' },
    ],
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
    preferredSide: 2,
    landmarkLabel: '101号·热气蒸屉',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·晨光开笼', line: '趁热吃，姨在蒸屉给你留了大肉包！', unboxLine: '掀开保鲜箱：五花馅鲜得直冒冷气！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·扩灶加笼', line: '这单真装得下！姨没看错人！', unboxLine: '秘制酱料一到位，排队都排到巷尾了！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·骑手驿站', line: '以后冷风天来姨这儿免费喝热豆浆！', unboxLine: '蒸屉白雾扑面而来，浑身暖烘烘的！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·老街味道', line: '食客都夸咱老街食材最新鲜，功劳有你一半！', unboxLine: '林姨把招牌鲜肉包命名成“飞毛腿包”！', unboxOutcome: 'delight' },
    ],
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
    preferredSide: 0,
    landmarkLabel: '8号·胖橘猫耳牌',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·纸箱诱惑', line: '别动！胖橘把你的快递箱占领了！', unboxLine: '刚拆开胶带，胖橘“咻”地钻进箱子里！', unboxOutcome: 'cat_hijack' },
      { minDeliveries: 2, title: '第2幕·罐头危机', line: '全店猫咪盯着你车斗里的罐头呢！', unboxLine: '六只猫排排坐开箱验货，场面失控！', unboxOutcome: 'cat_hijack' },
      { minDeliveries: 5, title: '第3幕·新添猫爬架', line: '今天组装新猫爬架，全靠你扛过来了！', unboxLine: '胖橘一跃登顶，顺手给你盖了个爪印！', unboxOutcome: 'cat_hijack' },
      { minDeliveries: 10, title: '第4幕·老街猫盟', line: '胖橘认准你的喇叭声了，一听就坐门口等！', unboxLine: '猫咖门口立了“金牌御用骑士”立牌！', unboxOutcome: 'cat_hijack' },
    ],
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
    preferredSide: 0,
    landmarkLabel: '街角·涂鸦斜坡',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·新板面', line: '谢啦老哥！这箱子里是我的新板面！', unboxLine: '当场踢翻拆箱，踩上滑板炫了一圈！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·压弯对决', line: '刚看你过弯压得比我滑板还帅！', unboxLine: '拆开潮玩轴承，夜场灯光下闪闪发亮！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·街头涂鸦赛', line: '兄弟们都等着这箱喷漆和吉他开趴体！', unboxLine: '喷漆上墙！你的小黄驴也被画成潮牌涂鸦！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·城市传奇', line: '咱俩一个走人行道一个飙车道，老街双绝！', unboxLine: '阿亮踩板给你领航，拉风到爆！', unboxOutcome: 'delight' },
    ],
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
    preferredSide: 2,
    landmarkLabel: '双子塔·28F玻璃门',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·下午茶救命', line: '电梯坏了，还好你准点送到 28 楼！', unboxLine: '拆开冰袋：杨枝甘露还挂着水珠！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·跨部门拼单', line: '全层都跟你拼单，五星好评先按为敬！', unboxLine: '整箱丝滑签收，同事们瞬间满血复活！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·季度大项目', line: '签完千万大单全靠你这杯加急续命茶！', unboxLine: 'Vivi 豪气打赏了双倍下午茶小费！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·CBD 指定骑士', line: '全楼物业给你开绿灯，直达专属停靠区！', unboxLine: '白领们把你评为双子塔年度 MVP 骑手！', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'fishmonger',
    name: '鱼市陈叔',
    dest: '鱼市',
    title: '码头鲜味担当',
    tag: '江边码头 7 号摊',
    bio: '凌晨三点开摊的鱼贩，嗓门比汽笛还大，最怕冰鲜在太阳底下化水。',
    favParcel: '生鲜冷链',
    deliveries: 0,
    preferredSide: 0,
    landmarkLabel: '7号摊·蓝白鱼箱',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·抢鲜', line: '赶在开市前到！这条鱼还要跳呢！', unboxLine: '掀开冰袋：鱼眼清亮，陈叔竖起大拇指！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·江风考验', line: '江风大，货塔绑好没？别让鱼飞了！', unboxLine: '鱼箱稳稳落地，陈叔塞给你一袋虾滑！', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·早市爆单', line: '今天码头人多，慢点开，别急！', unboxLine: '早市摊前排起长队，鲜味传遍江岸！', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·码头老友', line: '以后来码头，陈叔的鱼汤管够！', unboxLine: '陈叔把“码头御用骑手”的木牌挂上摊头！', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'dockworker',
    name: '码头阿海',
    dest: '码头工人',
    title: '集装箱指挥家',
    tag: '江边码头 3 号泊位',
    bio: '扛着缆绳在泊位间穿梭，熟悉每一阵江风和每一块湿滑木板。',
    favParcel: '普通文件',
    deliveries: 0,
    preferredSide: 2,
    landmarkLabel: '3号泊位·缆绳桩',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·缆绳急件', line: '船靠岸前得把文件送到，拜托了！', unboxLine: '阿海把文件塞进防水袋，脚底生风！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·湿滑木板', line: '木板湿，刹车早点踩，别漂！', unboxLine: '你稳稳刹住，阿海吹了声口哨。', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·横风靠泊', line: '今天江风邪乎，货塔压低点！', unboxLine: '横风里一趟稳送，码头工友集体鼓掌。', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·泊位荣誉', line: '3号泊位给你留了专属停靠位！', unboxLine: '阿海把码头信号旗插在你的车尾！', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'station_attendant',
    name: '站台值班员老周',
    dest: '站台值班员',
    title: '山城时刻表',
    tag: '山城站 2 站台',
    bio: '手里永远攥着时刻表和对讲机，最怕列车进站时有人横穿站台。',
    favParcel: '普通文件',
    deliveries: 0,
    preferredSide: 0,
    landmarkLabel: '2站台·时刻表',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·发车时刻', line: '车还有三分钟，文件能赶上吗？', unboxLine: '老周掐着秒表签收，列车刚好进站！', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·站台人流', line: '人群多，慢点开，别按喇叭吓着人。', unboxLine: '你缓缓停稳，旅客自觉让出一条道。', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·坡道停靠', line: '坡上刹车要提前，站台停稳再交付。', unboxLine: '站台停靠漂亮，老周在记录本上画了颗星。', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·荣誉站务', line: '山城站给你开了绿色通道！', unboxLine: '广播里响起：感谢老街单王的准时配送！', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'porter',
    name: '行李搬运工阿力',
    dest: '行李搬运工',
    title: '站台大力士',
    tag: '山城站 行李房',
    bio: '一天要扛上百件行李，最懂行李车的脾气，也最佩服能稳住货塔的骑手。',
    favParcel: '落地电风扇',
    deliveries: 0,
    preferredSide: 2,
    landmarkLabel: '行李房·手推车',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·行李房急件', line: '这车行李等着装车，先送这单！', unboxLine: '阿力单手拎起箱子，另一只手给你比了个赞。', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·坡道推车', line: '坡上推车最费腰，你那个货塔更费腰！', unboxLine: '你稳住货塔下坡，阿力笑得直拍车斗。', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·列车晚点', line: '列车晚点，旅客全堵在站台，小心慢行！', unboxLine: '你穿人群而过，行李一件没碰倒。', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·山城兄弟', line: '以后行李房就是你的补给站！', unboxLine: '阿力把“山城货塔王”的臂章别在你袖子上。', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'tower_guard',
    name: '双子塔前台 小周',
    dest: '双子塔前台',
    title: '门禁活地图',
    tag: '金融双子塔 1F 大堂',
    bio: '能凭工牌颜色认出全楼三千号人，最怕访客登记表被咖啡打湿。',
    favParcel: '普通文件',
    deliveries: 0,
    preferredSide: 0,
    landmarkLabel: '双子塔·旋转门',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·访客登记', line: '放前台就行，我帮你刷电梯。', unboxLine: '文件袋干干爽爽，小周比了个 OK。', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·全楼跑腿', line: '28 楼、35 楼、42 楼，今天你包圆了。', unboxLine: '前台给你留了张“免登记”通行贴。', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·消防演练', line: '电梯停了，走货梯，别慌！', unboxLine: '你扛着箱子走完 28 层，小周直接敬礼。', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·塔内熟人', line: '以后进来不用登记，刷脸就行。', unboxLine: '整座双子塔都认得你这辆小电驴。', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'esports_manager',
    name: '电竞馆网管 阿凯',
    dest: '电竞馆',
    title: '通宵开黑守夜人',
    tag: '霓虹电竞馆 3F',
    bio: '白天修机器晚上修心态，外卖只认冰的，说常温可乐没有灵魂。',
    favParcel: '冰爽奶茶',
    deliveries: 0,
    preferredSide: 2,
    landmarkLabel: '电竞馆·霓虹招牌',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·续命冰饮', line: '冰的！一定要冰的！机子可以卡，奶茶不能温。', unboxLine: '阿凯猛吸一口，顺手把风扇对准主机。', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·五连坐', line: '今晚五连坐，十杯奶茶，你车斗够不够？', unboxLine: '整排奶茶一字排开，全馆欢呼。', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·断电夜', line: '街区跳闸了，借你车灯照个明！', unboxLine: '你用车灯撑起半场夜赛，阿凯直呼神操作。', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·网管老友', line: '以后来开黑，机位永远给你留一个。', unboxLine: '阿凯把你的 ID 写上了“荣誉网管”墙。', unboxOutcome: 'delight' },
    ],
  },
  {
    id: 'drone_pilot',
    name: '天桥飞手 小羽',
    dest: '天桥飞手',
    title: '空中快递调度员',
    tag: '赛博天桥 12 号机位',
    bio: '整天在天桥上试飞无人机，口袋里永远有备用螺旋桨和一包压缩饼干。',
    favParcel: '普通文件',
    deliveries: 0,
    preferredSide: 0,
    landmarkLabel: '天桥·12号机位',
    storyChapters: [
      { minDeliveries: 0, title: '第1幕·空投测试', line: '放机位就行，我用无人机吊上去。', unboxLine: '小羽一拉操纵杆，包裹稳稳升空。', unboxOutcome: 'delight' },
      { minDeliveries: 2, title: '第2幕·逆风试飞', line: '今天风大，你走桥下，我走天上。', unboxLine: '无人机顶着侧风返航，小羽冲你比了个大拇指。', unboxOutcome: 'delight' },
      { minDeliveries: 5, title: '第3幕·信号干扰', line: '天桥信号乱，你的车灯帮我照一下航线！', unboxLine: '你打亮车灯，无人机擦着霓虹安全落地。', unboxOutcome: 'delight' },
      { minDeliveries: 10, title: '第4幕·双线并行', line: '以后空中这条线，也算你一份。', unboxLine: '小羽把“地面指挥”的贴纸贴在你车头。', unboxOutcome: 'delight' },
    ],
  },
];

/** Which neighbours each parcel type naturally belongs to (unique destination per parcel). */
export const PARCEL_DEST_PREFS: Record<ParcelType, NeighborId[]> = {
  normal: ['grandpa', 'cat_cafe', 'programmer', 'tower_guard', 'drone_pilot'],
  fresh: ['programmer', 'office_lady', 'cat_cafe', 'esports_manager'],
  fragile: ['mask_girl', 'cat_cafe', 'office_lady', 'tower_guard'],
  long: ['coach', 'skater_boy', 'grandpa', 'drone_pilot'],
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
    fullLoadSpeedMult: 0.93,
    fullLoadMoneyBonus: 0.22,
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
    fullLoadSpeedMult: 0.91,
    fullLoadMoneyBonus: 0.3,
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
  dusk: {
    label: '落日黄昏',
    desc: '逆光眩目，车流渐密 +12%',
    tipBonus: 0.12,
    swayMult: 1.12,
    traction: 0.9,
    gripLabel: '逆光 90%',
  },
  rainy: {
    label: '暴雨积水',
    desc: '路面湿滑难控，变道易甩尾滑行 +22%',
    tipBonus: 0.22,
    swayMult: 1.4,
    traction: 0.5,
    gripLabel: '湿滑 50%',
  },
  snowy: {
    label: '大雪纷飞',
    desc: '风雪限制远方视野，积雪打滑 +26%',
    tipBonus: 0.26,
    swayMult: 1.32,
    traction: 0.62,
    gripLabel: '积雪 62%',
  },
  gale: {
    label: '狂风横扫',
    desc: '强侧风偏航，货物摇晃 +18%',
    tipBonus: 0.18,
    swayMult: 1.48,
    traction: 0.78,
    gripLabel: '强风 78%',
  },
  sandstorm: {
    label: '漫天沙尘',
    desc: '风沙遮目强风阻，变道沉重且晃动 +24%',
    tipBonus: 0.24,
    swayMult: 1.56,
    traction: 0.68,
    gripLabel: '沙砾 68%',
  },
  rush_hour: {
    label: '晚风人潮',
    desc: '街风急促，小费 +10%',
    tipBonus: 0.1,
    swayMult: 1.18,
    traction: 0.84,
    gripLabel: '晚风 84%',
  },
};

export interface RiderRankTier {
  level: number;
  minCoins: number;
  title: string;
  badgeColor: string;
  badgeBg: string;
  badgeBorder: string;
  maxSelect: number;
  shelfCount: number;
  priorityChance: number;
  expressChance: number;
  /** Settlement fare/tip bonus rate (¥ only; helps ratings & leaderboards without inflating capped mode coins). */
  settlementBonusRate: number;
  /** Daily familiarity cap per neighbor from delivering their favorite parcels. */
  dailyFamiliarityCap: number;
  /** Chance (0..1) to grant an extra +1 familiarity when delivering a neighbor's favorite parcel. */
  extraFamiliarityChance: number;
}

export const RIDER_TITLES: RiderRankTier[] = [
  {
    level: 1,
    minCoins: 0,
    title: '实习骑手',
    badgeColor: '#475569',
    badgeBg: '#F1F5F9',
    badgeBorder: '#94A3B8',
    maxSelect: 5,
    shelfCount: 7,
    priorityChance: 0.14,
    expressChance: 0.0,
    settlementBonusRate: 0,
    dailyFamiliarityCap: 2,
    extraFamiliarityChance: 0,
  },
  {
    level: 2,
    minCoins: 400,
    title: '老街跑腿',
    badgeColor: '#0369A1',
    badgeBg: '#E0F2FE',
    badgeBorder: '#38BDF8',
    maxSelect: 6,
    shelfCount: 8,
    priorityChance: 0.2,
    expressChance: 0.06,
    settlementBonusRate: 0.02,
    dailyFamiliarityCap: 2,
    extraFamiliarityChance: 0,
  },
  {
    level: 3,
    minCoins: 1200,
    title: '飞毛腿骑手',
    badgeColor: '#15803D',
    badgeBg: '#DCFCE7',
    badgeBorder: '#4ADE80',
    maxSelect: 7,
    shelfCount: 9,
    priorityChance: 0.24,
    expressChance: 0.12,
    settlementBonusRate: 0.04,
    dailyFamiliarityCap: 2,
    extraFamiliarityChance: 0.2,
  },
  {
    level: 4,
    minCoins: 2800,
    title: '稳塔先锋',
    badgeColor: '#0F766E',
    badgeBg: '#CCFBF1',
    badgeBorder: '#2DD4BF',
    maxSelect: 8,
    shelfCount: 9,
    priorityChance: 0.28,
    expressChance: 0.16,
    settlementBonusRate: 0.06,
    dailyFamiliarityCap: 3,
    extraFamiliarityChance: 0.2,
  },
  {
    level: 5,
    minCoins: 5500,
    title: '金牌镖师',
    badgeColor: '#B45309',
    badgeBg: '#FEF3C7',
    badgeBorder: '#F59E0B',
    maxSelect: 8,
    shelfCount: 10,
    priorityChance: 0.31,
    expressChance: 0.21,
    settlementBonusRate: 0.08,
    dailyFamiliarityCap: 3,
    extraFamiliarityChance: 0.35,
  },
  {
    level: 6,
    minCoins: 9800,
    title: '极速单王',
    badgeColor: '#C2410C',
    badgeBg: '#FFEDD5',
    badgeBorder: '#FB923C',
    maxSelect: 9,
    shelfCount: 11,
    priorityChance: 0.34,
    expressChance: 0.25,
    settlementBonusRate: 0.1,
    dailyFamiliarityCap: 3,
    extraFamiliarityChance: 0.35,
  },
  {
    level: 7,
    minCoins: 16000,
    title: '传奇督运',
    badgeColor: '#6D28D9',
    badgeBg: '#EDE9FE',
    badgeBorder: '#A78BFA',
    maxSelect: 9,
    shelfCount: 12,
    priorityChance: 0.37,
    expressChance: 0.29,
    settlementBonusRate: 0.12,
    dailyFamiliarityCap: 4,
    extraFamiliarityChance: 0.35,
  },
  {
    level: 8,
    minCoins: 24500,
    title: '沧海神驹',
    badgeColor: '#0E7490',
    badgeBg: '#CFFAFE',
    badgeBorder: '#06B6D4',
    maxSelect: 10,
    shelfCount: 12,
    priorityChance: 0.4,
    expressChance: 0.34,
    settlementBonusRate: 0.14,
    dailyFamiliarityCap: 4,
    extraFamiliarityChance: 0.5,
  },
  {
    level: 9,
    minCoins: 36000,
    title: '货塔宗师',
    badgeColor: '#B91C1C',
    badgeBg: '#FEE2E2',
    badgeBorder: '#F87171',
    maxSelect: 10,
    shelfCount: 13,
    priorityChance: 0.44,
    expressChance: 0.38,
    settlementBonusRate: 0.16,
    dailyFamiliarityCap: 4,
    extraFamiliarityChance: 1.0,
  },
];

export function formatRiderRankPerks(tier: RiderRankTier): string {
  const parts: string[] = [];
  const revPct = Math.round(tier.settlementBonusRate * 100);
  parts.push(revPct > 0 ? `收益+${revPct}%` : '基础收益');
  parts.push(`好感${tier.dailyFamiliarityCap}/日`);
  if (tier.extraFamiliarityChance >= 1) {
    parts.push('心头好必+2');
  } else if (tier.extraFamiliarityChance > 0) {
    parts.push(`${Math.round(tier.extraFamiliarityChance * 100)}%额外好感`);
  }
  return parts.join(' · ');
}

export function getRiderRank(totalEarnedCoins: number): { current: RiderRankTier; next: RiderRankTier | null } {
  let idx = 0;
  for (let i = 0; i < RIDER_TITLES.length; i++) {
    if (totalEarnedCoins >= RIDER_TITLES[i].minCoins) {
      idx = i;
    }
  }
  return {
    current: RIDER_TITLES[idx],
    next: idx + 1 < RIDER_TITLES.length ? RIDER_TITLES[idx + 1] : null,
  };
}

export function getRiderTitle(totalEarnedCoins: number): string {
  return getRiderRank(totalEarnedCoins).current.title;
}

export interface UrgencyProfile {
  urgency: ParcelUrgency;
  label: string;
  shortTag: string;
  tipMult: number;
  tipFlatBonus: number;
  patienceMult: number;
  timeoutPenalty: number;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
}

export const URGENCY_PROFILES: Record<ParcelUrgency, UrgencyProfile> = {
  normal: {
    urgency: 'normal',
    label: '普通件',
    shortTag: '',
    tipMult: 1.0,
    tipFlatBonus: 0,
    patienceMult: 1.0,
    timeoutPenalty: 0,
    badgeBg: '#F3F4F6',
    badgeBorder: '#94A3B8',
    badgeText: '#475569',
  },
  priority: {
    urgency: 'priority',
    label: '优先件',
    shortTag: '★优先',
    tipMult: 1.65,
    tipFlatBonus: 25,
    patienceMult: 0.62,
    timeoutPenalty: 40,
    badgeBg: '#FEF3C7',
    badgeBorder: '#D97706',
    badgeText: '#B45309',
  },
  express: {
    urgency: 'express',
    label: '加急件',
    shortTag: '⚡加急',
    tipMult: 2.35,
    tipFlatBonus: 55,
    patienceMult: 0.44,
    timeoutPenalty: 75,
    badgeBg: '#FEE2E2',
    badgeBorder: '#DC2626',
    badgeText: '#B91C1C',
  },
};

export function getComboMultiplier(combo: number): number {
  if (combo >= 10) return 2.0;
  if (combo >= 6) return 1.5;
  if (combo >= 3) return 1.2;
  return 1.0;
}

/* ==================== Pickup (取件) & Cargo Tower tuning ==================== */

/**
 * Fill in a WeChat rewarded-video ad unit id to enable the optional post-run
 * "watch ad -> +60% tip" button. Leave empty to hide the placement entirely
 * (no free bonus, no fake ad button).
 */
export const REWARDED_AD_UNIT_ID = 'adunit-04930618785291e5';

/**
 * WeChat Game Circle entry. The plain button opens the game's circle homepage.
 * Set GAME_CIRCLE_OPENLINK to an ID from MP > Game Ability Map > Game Circle
 * to jump to a specific post/topic/event. Leave empty for the homepage.
 */
export const GAME_CIRCLE_ENABLED = true;
/**
 * Open the specific Game Circle page instead of the plain homepage.
 * If a base library rejects the openlink, the button may fall back to a failed
 * openPage; test on the target WeChat build and revert to false if needed.
 */
export const GAME_CIRCLE_USE_OPENLINK = false;
export const GAME_CIRCLE_OPENLINK = '-SSEykJvFV3pORt5kTNpS6okFp0fP33AapEEwOmsHzsuZGnJYANv_1G6cn0bPaCDZXB5FSWeC4tYBVEPvPay6f2cyR1KzAURNIBAQFdzCAxhAJ_w6EXsrHoLUZF0XQZyrBV-lXPqrWDAgVaZYlXh3mDL2MThw_TruwhKsRPI_l_eKoQP9tw44Bi7-HwRc0zRLLqEmoF_zUlFALwLqPVJPQX6OSQf2W8pc9ojWJ5Ii2S2ASYFbXmN8URDg7_hJ8A1X8c4tjZk2gNpQPt1R6JEgqe_VNw5zl17Ex9tzuNJ_AQDbXwb9BxeBG6IeynjymvCvS5jzBs03wA5MCqJamWeag';

/** One parcel can be "必须带上" but the box can not fit everything: players pick at most this many. */
export const PICKUP_MAX_SELECT = 10;

/** Settlement fare (¥) -> wallet coin conversion cap for Lv.19+ main campaign. */
export const RUN_COIN_RATE = 0.22;

/** Economy caps & fixed payouts for repeatable / special modes. */
export const SPECIAL_QUEST_REWARD_COINS = 50;
export const SPECIAL_QUEST_DAILY_LIMIT = 2;
export const DAILY_CHALLENGE_FIRST_CLEAR_COINS = 180;
export const DAILY_MODE_INRUN_COIN_CAP = 300;
export const ENDLESS_MODE_INRUN_COIN_CAP = 300;
export const CITY_MODE_WEEKLY_INRUN_COIN_CAP = 1000;
export const AD_DOUBLE_MODE_COIN_CAP = 200;
export const FESTIVAL_FIRST_CLEAR_COINS = 100;
export const WALLET_EMPTY_NOTICE = '街坊的钱包都被你掏空了，明日再来';

/** One-time neighbor advance granted after clearing Lv.1 so new players grasp coin progression without breaking Lv.5 rack pacing. */
export const STARTER_PACK_COINS = 30;
/** Starter-zone graduation coin bonus granted upon first-clearing Lv.9 to fund wide-rack progression into Old Street. */
export const STARTER_GRADUATION_COINS = 180;

/** Tiered fare-to-coin rate: smooth progressive curve (Lv1-4: 0.03, Lv5: 0.05, Lv6-8: 0.06, Lv9: 0.10, Lv10-12: 0.12, Lv13-15: 0.16, Lv16-18: 0.20, Lv19+: 0.22). */
export function getRunCoinRate(level: number, isSpecialMode: boolean = false): number {
  if (isSpecialMode) return 0.1;
  if (level <= 4) return 0.03;
  if (level === 5) return 0.05;
  if (level <= 8) return 0.06;
  if (level === 9) return 0.1;
  if (level <= 12) return 0.12;
  if (level <= 15) return 0.16;
  if (level <= 18) return 0.2;
  return RUN_COIN_RATE;
}

/** Profit grade targets: S/A/B reflects efficiency + high-value packing, gated by passing & low crashes. */
export const PROFIT_GRADE_TARGET_PER_ORDER = 180;
export const PROFIT_GRADE_TARGET_PER_LEVEL = 12;
export const PROFIT_GRADE_S_MULT = 1.3;
/** Minimum coins for a run that delivered at least one order. */
export const MIN_RUN_COINS = 15;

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
  fresh: '要冰爽',
  fragile: '别倒我!',
  long: '要立着!',
  fan: '……沉',
};

/** Personality speech quips spoken directly by anthropomorphic parcels! */
export const PARCEL_QUIPS: Record<
  ParcelType,
  { normal: string; stress: string; drop: string; upside: string }
> = {
  normal: {
    normal: '贴好条码啦',
    stress: '别把我压皱!',
    drop: '啊要飞出去了!',
    upside: '头晕转向中...',
  },
  fresh: {
    normal: '冰冰凉好舒服',
    stress: '要洒要化啦!',
    drop: '我的珍珠撒了!',
    upside: '吸管倒插了!',
  },
  fragile: {
    normal: '轻点轻点！',
    stress: '别倒我！救命',
    drop: '蛋糕要摔碎啦！',
    upside: '被压扁要哭了!',
  },
  long: {
    normal: '我要立着！',
    stress: '琴弦都在抖!',
    drop: '吉他要磕断了!',
    upside: '横着卡死啦！',
  },
  fan: {
    normal: '……',
    stress: '……有点歪',
    drop: '……救一下',
    upside: '……占地方怪我咯',
  },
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
  fishmonger: ['趁鲜送到，陈叔给你留条鱼！', '江风大，货塔绑好了没？'],
  dockworker: ['湿滑木板，刹车早点踩！', '放这儿，缆绳我来扛。'],
  station_attendant: ['列车快进站了，注意安全。', '站台停稳再交付，别急。'],
  porter: ['阿力，行李放哪？', '这箱不轻，搭把手！'],
  tower_guard: ['访客登记表放前台就行，别沾水。', '你这速度，比电梯快多了。'],
  esports_manager: ['冰的！一定要冰的！', '机子又蓝屏了，先给我口奶茶压压惊。'],
  drone_pilot: ['放机位上，我用无人机吊上去。', '今天风大，你走桥下，我走天上。'],
};

/** Seconds shaved off the packing timer when the player straps the cargo tower. */
export const STRAP_TIME_COST = 4;

/** How many seconds each customer is willing to wait once the run starts. */
export const PARCEL_PATIENCE: Record<ParcelType, number> = {
  normal: 30,
  fresh: 26,
  fragile: 24,
  long: 27,
  fan: 20,
};

/**
 * Cosmetic variants reuse the five parcel shapes/physics.
 * They only change name, fee/tip feel and patience; no new packing rules.
 */
export interface ParcelVariant {
  id: string;
  name: string;
  emoji: string;
  accent: string;
  feeMult?: number;
  tipMult?: number;
  patienceMult?: number;
}

export const PARCEL_VARIANTS: Record<ParcelType, ParcelVariant[]> = {
  normal: [
    { id: 'file', name: '普通文件', emoji: '📄', accent: '#94A3B8' },
    { id: 'medicine', name: '药盒', emoji: '💊', accent: '#F87171', feeMult: 1.05, tipMult: 1.15 },
    { id: 'bag', name: '快递袋', emoji: '📦', accent: '#A78BFA', feeMult: 0.9, tipMult: 0.9, patienceMult: 0.95 },
    { id: 'document', name: '证件', emoji: '🪪', accent: '#60A5FA', feeMult: 1.1, tipMult: 1.0 },
  ],
  fresh: [
    { id: 'milk_tea', name: '冰爽奶茶', emoji: '🧋', accent: '#D97706' },
    { id: 'iced_coffee', name: '冰咖啡', emoji: '☕', accent: '#92400E', feeMult: 1.05, tipMult: 1.1 },
    { id: 'fresh_milk', name: '鲜奶', emoji: '🥛', accent: '#93C5FD', feeMult: 0.95, tipMult: 1.0 },
  ],
  fragile: [
    { id: 'cake', name: '易碎蛋糕', emoji: '🎂', accent: '#F472B6' },
    { id: 'flowers', name: '鲜花', emoji: '🌸', accent: '#FB7185', feeMult: 1.1, tipMult: 1.2 },
    { id: 'vase', name: '花瓶', emoji: '🏺', accent: '#38BDF8', feeMult: 0.95, tipMult: 1.0 },
  ],
  long: [
    { id: 'guitar', name: '奇葩吉他', emoji: '🎸', accent: '#D97706' },
    { id: 'poster', name: '海报筒', emoji: '🎨', accent: '#A78BFA', feeMult: 0.85, tipMult: 0.9 },
    { id: 'fishing_rod', name: '鱼竿', emoji: '🎣', accent: '#38BDF8', feeMult: 1.05, tipMult: 1.05 },
  ],
  fan: [
    { id: 'fan', name: '落地电风扇', emoji: '🌀', accent: '#94A3B8' },
    { id: 'fryer', name: '空气炸锅', emoji: '🍳', accent: '#F59E0B', feeMult: 0.95, tipMult: 0.95 },
    { id: 'appliance', name: '小家电', emoji: '🔌', accent: '#64748B', feeMult: 1.05, tipMult: 1.0 },
  ],
};

export function pickParcelVariant(
  type: ParcelType,
  rng: () => number = Math.random
): ParcelVariant {
  const list = PARCEL_VARIANTS[type];
  return list[Math.floor(rng() * list.length)];
}

export const TOWER_PHYSICS = {
  /** Base safe lean window (px) before the tower starts to wobble dangerously. */
  leanBase: 13.5,
  /** Every extra parcel lowers the safe lean window (taller = easier to tip). */
  leanPerLayer: 0.85,
  /** Visual/risk amplification of the rear spring sway per stacked parcel. */
  swayPerLayer: 0.3,
  /** Strap raises the safe lean window by this multiplier (and calms the sway). */
  strapThresholdMult: 2.05,
  /** Wind drag speed multiplier when strapped (safer tower, slightly slower due to drag). */
  strapSpeedPenalty: 0.93,
  /** Temporary shock-lock duration (s) granted when binding a spare strap mid-run. */
  strapBraceDuration: 4.5,
  /** Speed penalty per extra layer beyond 2 parcels ("满载悖论": fuller = richer, slower, wobblier). */
  loadSpeedPenaltyPerLayer: 0.025,
  /** Instability burst added the moment a lean first crosses the safe window. */
  burstBase: 0.28,
  /** Extra burst proportional to how far the lean exceeded the window. */
  burstPerSeverity: 0.44,
  /** Minimum time (s) between two instability bursts. */
  burstCooldown: 0.35,
  /** Instability recovery per second while the tower is calm. */
  decay: 0.32,
  /** Continuous instability while the tower is held in the danger zone (per second). */
  holdGain: 0.34,
  /** Time (s) the player has to tap and catch a slipping parcel ("扑救" rescue window). */
  catchWindow: 0.88,
  /** Total duration (s) of the slip animation before the parcel is lost. */
  slipDuration: 1.28,
  /** Speed penalty multiplier upon executing a successful diving catch. */
  catchSpeedMult: 0.78,
  /** Insurance/customer-compensation cost of a lost parcel. */
  lostParcelFine: 50,
};

/* ==================== Stage / Level & 3D Difficulty Escalation ==================== */

export type DistrictThemeId =
  | 'starter_zone'
  | 'old_street'
  | 'cbd_night'
  | 'cyber_city'
  | 'river_dock'
  | 'mountain_station';

export type ObstacleHazardKind =
  | 'pedestrian'
  | 'dog'
  | 'speed_bump'
  | 'puddle'
  | 'slow_cart'
  | 'cone'
  | 'gull'
  | 'fish_cart'
  | 'luggage_cart'
  | 'train'
  | 'dock_worker'
  | 'station_crowd';

export type SuddenEventKind = 'dropped_box' | 'darting_pet' | 'temp_control';

export interface SuddenEventProfile {
  enabled: boolean;
  firstDelaySec: number;
  intervalSec: number;
  warningSec: number;
  baseReward: number;
  allowedKinds: SuddenEventKind[];
}

export interface DistrictThemeConfig {
  id: DistrictThemeId;
  name: string;
  badgeText: string;
  ruleSummary: string;
  visualPhase: DistrictPhase;
  speedScale: number;
  colorBonusBoost: number;
  weatherTemplates: WeatherType[][];
  accentColor: string;
  /** District-specific driving mechanic (cosmetic overlays + physics in GameCore). */
  specialMechanic?: 'crosswind' | 'slope';
}

export const DISTRICT_THEMES: Record<DistrictThemeId, DistrictThemeConfig> = {
  starter_zone: {
    id: 'starter_zone',
    name: '新手示范街区',
    badgeText: '宽敞友好',
    ruleSummary: '车道宽敞 · 车速柔和 · 顺路教学',
    visualPhase: 'phase1',
    speedScale: 0.88,
    colorBonusBoost: 0,
    weatherTemplates: [['sunny', 'sunny', 'dusk']],
    accentColor: '#16A34A',
  },
  old_street: {
    id: 'old_street',
    name: '清风老街巷',
    badgeText: '窄道行人多',
    ruleSummary: '街坊与萌犬频繁出没 · 多用喇叭清道',
    visualPhase: 'phase1',
    speedScale: 0.96,
    colorBonusBoost: 0.05,
    weatherTemplates: [
      ['sunny', 'dusk', 'rainy'],
      ['sunny', 'rainy', 'snowy'],
      ['sunny', 'gale', 'dusk'],
      ['dusk', 'rainy', 'gale'],
    ],
    accentColor: '#D97706',
  },
  cbd_night: {
    id: 'cbd_night',
    name: 'CBD·夜市商圈',
    badgeText: '节奏快·订单杂',
    ruleSummary: '慢车围挡交错 · 加急件密集 · 小费丰厚',
    visualPhase: 'phase2',
    speedScale: 1.03,
    colorBonusBoost: 0.1,
    weatherTemplates: [
      ['dusk', 'rush_hour', 'rainy'],
      ['rush_hour', 'snowy', 'rainy'],
      ['rush_hour', 'sandstorm', 'rainy'],
      ['dusk', 'sandstorm', 'gale'],
    ],
    accentColor: '#7C3AED',
  },
  cyber_city: {
    id: 'cyber_city',
    name: '未来赛博城',
    badgeText: '极速高压',
    ruleSummary: '霓虹高架 · 极端沙尘狂风 · 复合障碍全开',
    visualPhase: 'phase2',
    speedScale: 1.12,
    colorBonusBoost: 0.18,
    weatherTemplates: [
      ['sandstorm', 'gale', 'rainy'],
      ['snowy', 'gale', 'sandstorm'],
      ['gale', 'sandstorm', 'rush_hour'],
      ['rainy', 'snowy', 'sandstorm'],
    ],
    accentColor: '#06B6D4',
  },
  river_dock: {
    id: 'river_dock',
    name: '江边码头·清晨鱼市',
    badgeText: '横风·湿滑',
    ruleSummary: '江风推车 · 木板湿滑 · 鱼车与海鸥抢道',
    visualPhase: 'phase1',
    speedScale: 1.04,
    colorBonusBoost: 0.12,
    weatherTemplates: [
      ['sunny', 'gale', 'rainy'],
      ['gale', 'rainy', 'snowy'],
      ['dusk', 'gale', 'rainy'],
    ],
    accentColor: '#0F766E',
    specialMechanic: 'crosswind',
  },
  mountain_station: {
    id: 'mountain_station',
    name: '山城坡道·老火车站',
    badgeText: '坡道·站台',
    ruleSummary: '上下坡重心漂移 · 站台人流与列车抢道',
    visualPhase: 'phase2',
    speedScale: 1.06,
    colorBonusBoost: 0.15,
    weatherTemplates: [
      ['dusk', 'snowy', 'gale'],
      ['rainy', 'snowy', 'dusk'],
      ['sunny', 'dusk', 'gale'],
    ],
    accentColor: '#B45309',
    specialMechanic: 'slope',
  },
};

export interface LevelTrafficProfile {
  /** >1 means wider/calmer gaps; <1 tightens composite density gently without unfair speed spikes. */
  spacingMult: number;
  /** Probability [0..0.6] of spawning a 2-lane composite hazard cluster (never blocks all 3 lanes). */
  compositeChance: number;
  /** Relative spawn weights across all 6 street hazards. */
  weights: Record<ObstacleHazardKind, number>;
  /** Seconds between roadside temporary pickup points (0 = disabled). */
  pickupIntervalSec: number;
  /** Guarantee first roadside temporary pickup at N seconds into driving (0 = none). */
  guaranteeFirstPickupSec: number;
}

export interface LevelMechanics {
  /** Allow the tower to wobble, slip and drop parcels. */
  towerPhysics: boolean;
  /** Show / allow the bungee strap. */
  strap: boolean;
  /** Roll priority/express urgency on the shelf. */
  urgency: boolean;
  /** Cycle weather during driving. */
  weather: boolean;
  /** Enable sudden events (dropped box / pet / traffic control). */
  suddenEvent: boolean;
  /** Show the boost button. */
  boost?: boolean;
  /** Show the brake + accelerate pedals. */
  pedals: boolean;
  /** Show the horn button. */
  horn: boolean;
  /** L1 centre gate -> L2 one side gate -> L3+ left/right choice. */
  gateMode: 'center' | 'single' | 'pair';
  /** Delivery order follows the tower from top to bottom (LIFO). Off by default. */
  lifoTower?: boolean;
}

export type LightTerrainKind = 'height_bar' | 'narrow_alley';

export interface LevelTerrainProfile {
  /** Which cargo-geometry build-check terrain gates appear on this route. */
  kinds: LightTerrainKind[];
  /** Overhead clearance height in tower grid units (towers taller than this clip the bar). */
  clearanceHeight: number;
  /** Seconds after departure before the first terrain gate spawns. */
  firstDelaySec: number;
  /** Seconds between terrain gates. */
  intervalSec: number;
  /** Compact Chinese preview tag shown in Pickup & Packing screens. */
  previewTag: string;
}

export interface LevelConfig {
  level: number;
  name: string;
  subtitle: string;
  isTutorial: boolean;
  district: DistrictThemeId;
  goalDeliveries: number;
  requireRoadPickup?: boolean;
  /** Tutorial pass condition: collect at least this many roadside temp orders. */
  requiredRoadPickups?: number;
  blockedCellCount: number;
  shelfMix?: ParcelType[];
  /** Extra weight factor [0..1] raising fragile/fresh/long/fan parcel ratio for Lv4+. */
  awkwardParcelRate: number;
  forcedUrgencyOdds?: { priority: number; express: number };
  traffic: LevelTrafficProfile;
  suddenEvent: SuddenEventProfile;
  mechanics: LevelMechanics;
  /** Cargo-geometry light terrain checks (height bars & narrow alleys) feeding back into packing. */
  terrain?: LevelTerrainProfile;
  tutorialSteps?: {
    pickup: string;
    packing: string;
    driving: string;
  };
  /** One-sentence new-strategy hint shown when a 5-level focus band starts. */
  focusTip?: string;
}

const TUTORIAL_LEVELS: Record<number, LevelConfig> = {
  1: {
    level: 1,
    name: '第 1 关 · 装不下舍谁',
    subtitle: '3件货只装得下2件 · 学会取舍',
    isTutorial: true,
    district: 'starter_zone',
    goalDeliveries: 2,
    blockedCellCount: 0,
    shelfMix: ['fragile', 'normal', 'fan'],
    awkwardParcelRate: 0,
    forcedUrgencyOdds: { priority: 0, express: 0 },
    mechanics: {
      towerPhysics: false,
      strap: false,
      urgency: false,
      weather: false,
      suddenEvent: false,
      boost: false,
      pedals: false,
      horn: false,
      gateMode: 'single',
      lifoTower: true,
    },
    traffic: {
      spacingMult: 2.15,
      compositeChance: 0,
      weights: {
        pedestrian: 0.25,
        dog: 0.08,
        speed_bump: 0.45,
        puddle: 0.15,
        slow_cart: 0,
        cone: 0,
        gull: 0,
        fish_cart: 0,
        luggage_cart: 0,
        train: 0,
        dock_worker: 0,
        station_crowd: 0,
      },
      pickupIntervalSec: 0,
      guaranteeFirstPickupSec: 0,
    },
    suddenEvent: {
      enabled: false,
      firstDelaySec: 9.0,
      intervalSec: 18.0,
      warningSec: 1.35,
      baseReward: 40,
      allowedKinds: ['dropped_box', 'darting_pet'],
    },
    tutorialSteps: {
      pickup: '第1关：只能带 2 件！从 3 件里选 2 件，舍掉 1 件',
      packing: '第1关：把 2 件包裹叠上货架 → 出发派送',
      driving: '第1关：左右滑切换车道，驶入绿色门面送达 2 单',
    },
  },
  2: {
    level: 2,
    name: '第 2 关 · 塔顶=第一站',
    subtitle: '谁在塔顶谁先送 · 装塔顺序即路线',
    isTutorial: true,
    district: 'starter_zone',
    goalDeliveries: 2,
    blockedCellCount: 0,
    shelfMix: ['fresh', 'normal', 'fragile'],
    awkwardParcelRate: 0.1,
    forcedUrgencyOdds: { priority: 0.4, express: 0.1 },
    mechanics: {
      towerPhysics: true,
      strap: false,
      urgency: true,
      weather: false,
      suddenEvent: false,
      boost: false,
      pedals: false,
      horn: false,
      gateMode: 'single',
      lifoTower: true,
    },
    traffic: {
      spacingMult: 1.95,
      compositeChance: 0.05,
      weights: {
        pedestrian: 0.24,
        dog: 0.12,
        speed_bump: 0.26,
        puddle: 0.16,
        slow_cart: 0,
        cone: 0.12,
        gull: 0,
        fish_cart: 0,
        luggage_cart: 0,
        train: 0,
        dock_worker: 0,
        station_crowd: 0,
      },
      pickupIntervalSec: 0,
      guaranteeFirstPickupSec: 0,
    },
    suddenEvent: {
      enabled: false,
      firstDelaySec: 8.0,
      intervalSec: 15.0,
      warningSec: 1.25,
      baseReward: 45,
      allowedKinds: ['dropped_box', 'darting_pet'],
    },
    tutorialSteps: {
      pickup: '第2关：挑 2 件！叠在最上面的会第1个送',
      packing: '第2关：先放底件后送，再叠塔顶那件第1站先送',
      driving: '第2关：按你叠的塔顶顺序送达 2 单，过弯别太急',
    },
  },
  3: {
    level: 3,
    name: '第 3 关 · 3件叠高稳重心',
    subtitle: '3件叠高易晃 · 重件放底稳塔 vs 放顶先卸',
    isTutorial: true,
    district: 'starter_zone',
    goalDeliveries: 3,
    blockedCellCount: 0,
    shelfMix: ['fan', 'fresh', 'fresh', 'normal'],
    awkwardParcelRate: 0,
    forcedUrgencyOdds: { priority: 0.4, express: 0.15 },
    mechanics: {
      towerPhysics: true,
      strap: false,
      urgency: true,
      weather: false,
      suddenEvent: false,
      boost: false,
      pedals: false,
      horn: false,
      gateMode: 'single',
      lifoTower: true,
    },
    traffic: {
      spacingMult: 1.85,
      compositeChance: 0.08,
      weights: {
        pedestrian: 0.25,
        dog: 0.15,
        speed_bump: 0.28,
        puddle: 0.17,
        slow_cart: 0,
        cone: 0.15,
        gull: 0,
        fish_cart: 0,
        luggage_cart: 0,
        train: 0,
        dock_worker: 0,
        station_crowd: 0,
      },
      pickupIntervalSec: 0,
      guaranteeFirstPickupSec: 0,
    },
    suddenEvent: {
      enabled: false,
      firstDelaySec: 8.0,
      intervalSec: 15.0,
      warningSec: 1.2,
      baseReward: 45,
      allowedKinds: ['dropped_box', 'darting_pet'],
    },
    tutorialSteps: {
      pickup: '第3关：从 4 件里挑 3 件！叠 3 件更容易头重脚轻',
      packing: '第3关：把 3 件叠上货架，重件放底最稳，或放顶先卸轻车',
      driving: '第3关：感受 3 层货塔重心，过弯慢切道送达 3 单',
    },
  },
  4: {
    level: 4,
    name: '第 4 关 · 双门与防摔绑带',
    subtitle: '塔顶两件变左右双门 · 首开「防摔绑带」稳塔',
    isTutorial: true,
    district: 'starter_zone',
    goalDeliveries: 2,
    requireRoadPickup: false,
    requiredRoadPickups: 0,
    blockedCellCount: 0,
    shelfMix: ['fresh', 'fragile', 'normal', 'fan'],
    awkwardParcelRate: 0.2,
    forcedUrgencyOdds: { priority: 0.4, express: 0.15 },
    mechanics: {
      towerPhysics: true,
      strap: true,
      urgency: true,
      weather: false,
      suddenEvent: false,
      boost: false,
      pedals: false,
      horn: false,
      gateMode: 'pair',
      lifoTower: true,
    },
    traffic: {
      spacingMult: 1.24,
      compositeChance: 0.15,
      weights: {
        pedestrian: 0.28,
        dog: 0.18,
        speed_bump: 0.22,
        puddle: 0.16,
        slow_cart: 0,
        cone: 0.14,
        gull: 0,
        fish_cart: 0,
        luggage_cart: 0,
        train: 0,
        dock_worker: 0,
        station_crowd: 0,
      },
      pickupIntervalSec: 0,
      guaranteeFirstPickupSec: 0,
    },
    suddenEvent: {
      enabled: false,
      firstDelaySec: 7.5,
      intervalSec: 13.5,
      warningSec: 1.15,
      baseReward: 50,
      allowedKinds: ['dropped_box', 'darting_pet'],
    },
    tutorialSteps: {
      pickup: '第4关：挑 2~3 件！这关双门 2 选 1，并首开「防摔绑带」',
      packing: '第4关：塔顶两件出双门！货塔偏晃时点右上「绑带」稳塔',
      driving: '第4关：看清左右双门先送急件！危急时可点左下「绑带」救急',
    },
  },
};

interface LevelFocus {
  title: string;
  tip: string;
  mix: ParcelType[];
  awkward: number;
  blocked: number;
  urgency?: { priority: number; express: number };
  weights?: Partial<Record<ObstacleHazardKind, number>>;
  mechanics?: Partial<LevelMechanics>;
}

/** Every 3-5 levels after the starter district introduces fresh combinations or environment twists. */
const LEVEL_FOCUS: LevelFocus[] = [
  {
    title: '易碎优先',
    tip: '易碎别压，放在塔顶',
    mix: ['fragile', 'normal', 'fresh'],
    awkward: 0.5,
    blocked: 1,
    urgency: { priority: 0.28, express: 0.1 },
    weights: { speed_bump: 0.3 },
  },
  {
    title: '冰鲜时效',
    tip: '冰鲜先送，风扇贴靠可锁鲜',
    mix: ['fresh', 'fresh', 'normal', 'long'],
    awkward: 0.45,
    blocked: 2,
    urgency: { priority: 0.35, express: 0.1 },
    weights: { puddle: 0.22 },
  },
  {
    title: '长件占位',
    tip: '长件竖放或侧挂，留出稳底空间',
    mix: ['long', 'long', 'normal', 'fan'],
    awkward: 0.55,
    blocked: 2,
    weights: { cone: 0.2 },
  },
  {
    title: '重心与急刹',
    tip: '重货沉底稳塔，或放塔顶先卸轻车',
    mix: ['fan', 'long', 'fragile', 'normal'],
    awkward: 0.5,
    blocked: 2,
    weights: { speed_bump: 0.32, puddle: 0.2 },
  },
  {
    title: '双门抉择',
    tip: '两扇门同时到，按塔序与收益果断切道',
    mix: ['normal', 'fragile', 'fresh'],
    awkward: 0.45,
    blocked: 2,
    urgency: { priority: 0.4, express: 0.15 },
    mechanics: { gateMode: 'pair' },
  },
  {
    title: '雨路控速',
    tip: '雨天路滑，过弯放慢点稳住重心',
    mix: ['fresh', 'fragile', 'normal'],
    awkward: 0.5,
    blocked: 2,
    weights: { puddle: 0.3, cone: 0.25 },
    mechanics: { weather: true },
  },
  {
    title: '车流穿插',
    tip: '慢车与行人变多，预留切道空间',
    mix: ['normal', 'long', 'fresh'],
    awkward: 0.5,
    blocked: 2,
    weights: { slow_cart: 0.3, pedestrian: 0.3 },
  },
  {
    title: '空间巧叠',
    tip: '巧用半格叠放与挂钩，多带一单赚翻',
    mix: ['long', 'fan', 'fragile', 'normal'],
    awkward: 0.48,
    blocked: 2,
    weights: { cone: 0.2, speed_bump: 0.22 },
  },
  {
    title: '复合街区',
    tip: '货多路杂，先保急件与高价外单',
    mix: ['fragile', 'fresh', 'long', 'fan'],
    awkward: 0.6,
    blocked: 3,
    urgency: { priority: 0.45, express: 0.2 },
    weights: { puddle: 0.2, speed_bump: 0.25, slow_cart: 0.15 },
  },
  {
    title: '终极综合',
    tip: '高密度全要素路段，看准契约再出发',
    mix: ['fragile', 'fresh', 'long', 'fan'],
    awkward: 0.65,
    blocked: 3,
    urgency: { priority: 0.5, express: 0.25 },
    weights: { puddle: 0.2, speed_bump: 0.25, slow_cart: 0.2, pedestrian: 0.15 },
    mechanics: { weather: true },
  },
];

export function getLevelFocus(level: number): LevelFocus | null {
  if (level < 5) return null;
  // L5: Route Contract graduation test (2 contrasting contracts, zero extra road clutter)
  if (level === 5) {
    return {
      title: '路线契约',
      tip: '先选急送或重载契约，再按“塔顶先送”自主叠货',
      mix: ['fragile', 'fresh', 'fan', 'normal'],
      awkward: 0.35,
      blocked: 0,
      urgency: { priority: 0.3, express: 0.12 },
      weights: { pedestrian: 0.3, dog: 0.18, speed_bump: 0.24, puddle: 0.16, cone: 0.12, slow_cart: 0 },
    };
  }
  // L6-L9: Pure application levels with gradual obstacle pacing (zero sudden cliff at L6)
  if (level === 6) {
    return {
      title: '淘金外单',
      tip: '货架升至6格可多带外单！解锁喇叭鸣笛开路与顺路抢单',
      mix: ['fresh', 'fragile', 'normal', 'long'],
      awkward: 0.4,
      blocked: 0,
      urgency: { priority: 0.3, express: 0.12 },
      weights: { pedestrian: 0.28, dog: 0.18, speed_bump: 0.22, puddle: 0.18, cone: 0.14, slow_cart: 0 },
    };
  }
  if (level === 7) {
    return {
      title: '冰鲜混装',
      tip: '无新机制！练手冰鲜混装与加固格，重件压底稳重心、生鲜放顶先送',
      mix: ['fresh', 'fan', 'normal', 'long'],
      awkward: 0.45,
      blocked: 1,
      urgency: { priority: 0.32, express: 0.12 },
      weights: { pedestrian: 0.24, dog: 0.16, speed_bump: 0.22, puddle: 0.22, cone: 0.16, slow_cart: 0 },
    };
  }
  if (level === 8) {
    return {
      title: '重锚稳塔',
      tip: '路况微升级（初见慢车）！重货放底求稳还是放顶先卸，跑出你的流派',
      mix: ['long', 'fan', 'fragile', 'normal'],
      awkward: 0.5,
      blocked: 1,
      urgency: { priority: 0.3, express: 0.14 },
      weights: { pedestrian: 0.24, dog: 0.15, speed_bump: 0.2, puddle: 0.15, cone: 0.16, slow_cart: 0.1 },
    };
  }
  if (level === 9) {
    return {
      title: '货品联动·启',
      tip: '新手收官！解锁刹车礼让 +「同站联单」「同色氮气」',
      mix: ['fragile', 'fresh', 'long', 'fan'],
      awkward: 0.52,
      blocked: 1,
      urgency: { priority: 0.38, express: 0.16 },
      weights: { pedestrian: 0.22, dog: 0.15, speed_bump: 0.21, puddle: 0.16, cone: 0.14, slow_cart: 0.12 },
    };
  }
  // L10-L12 (Old Street District 2): introduce weather -> sudden events -> pedals & horn one at a time without overlapping distractions
  if (level === 10) {
    return {
      title: '雨路与风冷',
      tip: '单题专注：雨天路滑 · 电扇贴生鲜触发「风冷保鲜」',
      mix: ['fresh', 'fan', 'normal', 'long'],
      awkward: 0.46,
      blocked: 1,
      urgency: { priority: 0.32, express: 0.12 },
      weights: { puddle: 0.36, cone: 0.2, pedestrian: 0.2, speed_bump: 0.14, dog: 0.1, slow_cart: 0 },
      mechanics: { weather: true, suddenEvent: false },
    };
  }
  if (level === 11) {
    return {
      title: '突发与护脆',
      tip: '单题专注：路面突发事件 · 普通件垫易碎触发「缓冲护脆」',
      mix: ['fragile', 'normal', 'fresh', 'long'],
      awkward: 0.48,
      blocked: 1,
      urgency: { priority: 0.3, express: 0.12 },
      weights: { pedestrian: 0.24, dog: 0.22, speed_bump: 0.24, cone: 0.18, puddle: 0.12, slow_cart: 0 },
      mechanics: { weather: false, suddenEvent: true },
    };
  }
  if (level === 12) {
    return {
      title: '控速清道',
      tip: '单题专注：慢车堵路 · 巧用刹车控速避让与鸣笛清道',
      mix: ['long', 'fan', 'normal', 'fragile'],
      awkward: 0.5,
      blocked: 2,
      urgency: { priority: 0.32, express: 0.14 },
      weights: { slow_cart: 0.34, pedestrian: 0.28, cone: 0.2, speed_bump: 0.1, dog: 0.08, puddle: 0 },
      mechanics: { weather: false, suddenEvent: false, pedals: true, horn: true },
    };
  }
  // L13-L20: handcrafted single-focus tactical puzzles (one clear theme per level)
  if (level === 13) {
    return {
      title: '窄巷穿行',
      tip: '单题专注：老街窄巷 · 少用侧挂外探，贴中线畅穿加速',
      mix: ['long', 'normal', 'fresh', 'fragile'],
      awkward: 0.48,
      blocked: 1,
      urgency: { priority: 0.28, express: 0.12 },
      weights: { pedestrian: 0.26, cone: 0.24, slow_cart: 0.18, dog: 0.16, speed_bump: 0.16, puddle: 0 },
      mechanics: { weather: false, suddenEvent: false },
    };
  }
  if (level === 14) {
    return {
      title: '限高天桥',
      tip: '单题专注：限高4格 · 横摆压低塔高，或把高件放顶先卸',
      mix: ['long', 'fan', 'normal', 'fragile'],
      awkward: 0.5,
      blocked: 2,
      urgency: { priority: 0.3, express: 0.12 },
      weights: { cone: 0.24, speed_bump: 0.24, pedestrian: 0.22, slow_cart: 0.16, dog: 0.14, puddle: 0 },
      mechanics: { weather: false, suddenEvent: false },
    };
  }
  if (level === 15) {
    return {
      title: '急件抢时',
      tip: '单题专注：高密急送 · 急件与冰鲜放塔顶第1顺位抢零超时',
      mix: ['fresh', 'normal', 'fragile', 'long'],
      awkward: 0.48,
      blocked: 1,
      urgency: { priority: 0.46, express: 0.26 },
      weights: { slow_cart: 0.26, pedestrian: 0.24, cone: 0.2, dog: 0.16, speed_bump: 0.14, puddle: 0 },
      mechanics: { weather: false, suddenEvent: true },
    };
  }
  if (level === 16) {
    return {
      title: '颠簸护脆',
      tip: '单题专注：减速带护脆 · 普通件垫易碎下方，过坎提前点刹',
      mix: ['fragile', 'normal', 'fan', 'long'],
      awkward: 0.52,
      blocked: 2,
      urgency: { priority: 0.3, express: 0.14 },
      weights: { speed_bump: 0.4, puddle: 0.16, cone: 0.16, pedestrian: 0.16, slow_cart: 0.12, dog: 0 },
      mechanics: { weather: false, suddenEvent: true },
    };
  }
  if (level === 17) {
    return {
      title: '联单爆薪',
      tip: '单题专注：同站联单 · 同街坊包裹贴靠叠放激活顺路暴击',
      mix: ['normal', 'fresh', 'fragile', 'fan'],
      awkward: 0.46,
      blocked: 1,
      urgency: { priority: 0.36, express: 0.16 },
      weights: { pedestrian: 0.24, slow_cart: 0.22, cone: 0.2, dog: 0.18, speed_bump: 0.16, puddle: 0 },
      mechanics: { weather: true, suddenEvent: false },
    };
  }
  if (level === 18) {
    return {
      title: '老街毕业考',
      tip: '老街收官：限高与窄巷同台 · 控高收宽，稳取全星进军CBD',
      mix: ['fragile', 'fresh', 'long', 'fan'],
      awkward: 0.56,
      blocked: 2,
      urgency: { priority: 0.38, express: 0.18 },
      weights: { pedestrian: 0.2, slow_cart: 0.2, speed_bump: 0.2, puddle: 0.18, cone: 0.14, dog: 0.08 },
      mechanics: { weather: true, suddenEvent: true },
    };
  }
  if (level === 19) {
    return {
      title: '霓虹高架',
      tip: 'CBD首战：高架限高 + 车流穿插 · 鸣笛清道压低塔高',
      mix: ['fresh', 'long', 'normal', 'fragile'],
      awkward: 0.52,
      blocked: 2,
      urgency: { priority: 0.36, express: 0.18 },
      weights: { slow_cart: 0.32, cone: 0.26, pedestrian: 0.16, speed_bump: 0.14, puddle: 0.12, dog: 0 },
      mechanics: { weather: false, suddenEvent: true },
    };
  }
  if (level === 20) {
    return {
      title: '双门淘金',
      tip: '单题专注：高价外单与双门博弈 · 先算顺位再贪高赏单',
      mix: ['fragile', 'fresh', 'fan', 'long'],
      awkward: 0.55,
      blocked: 2,
      urgency: { priority: 0.42, express: 0.2 },
      weights: { slow_cart: 0.24, cone: 0.22, speed_bump: 0.2, puddle: 0.16, pedestrian: 0.18, dog: 0 },
      mechanics: { weather: true, suddenEvent: true },
    };
  }
  // L21+: showcase combinations & terrain geometry
  const band = Math.floor((level - 21) / 3);
  return LEVEL_FOCUS[(8 + band) % LEVEL_FOCUS.length];
}

export function getLevelConfig(level: number): LevelConfig {
  const lv = Math.max(1, Math.floor(level));
  if (lv <= 4 && TUTORIAL_LEVELS[lv]) {
    return TUTORIAL_LEVELS[lv];
  }

  // 6 Districts, each 9 levels (Total 54 levels):
  // Lv 1-9 Starter / 10-18 Old Street / 19-27 CBD
  // Lv 28-36 Cyber / 37-45 River Dock / 46-54 Mountain Station
  let district: DistrictThemeId = 'starter_zone';
  if (lv >= 46) district = 'mountain_station';
  else if (lv >= 37) district = 'river_dock';
  else if (lv >= 28) district = 'cyber_city';
  else if (lv >= 19) district = 'cbd_night';
  else if (lv >= 10) district = 'old_street';
  else district = 'starter_zone';

  const tier = (lv - 1) % 9; // 0..8 difficulty tier within district
  const blockedCellCount = lv <= 6 ? 0 : lv <= 9 ? 1 : lv <= 18 ? 2 : 3;
  const awkwardParcelRate = Math.min(0.9, 0.3 + tier * 0.07);
  const priorityOdds = Math.min(0.45, 0.2 + tier * 0.03);
  const expressOdds = Math.min(
    0.35,
    district === 'cyber_city' || district === 'mountain_station' ? 0.25 : 0.1 + tier * 0.02
  );

  // Gradual obstacle pacing from Lv.5 through Lv.9 (never spike sharply at Lv.6 or reset abruptly at Lv.10)
  const spacingMult =
    lv <= 9
      ? Number((1.3 - (lv - 5) * 0.06).toFixed(2))
      : Math.max(0.78, Number((1.04 - Math.min(0.26, (lv - 10) * 0.015)).toFixed(2)));
  const compositeChance =
    lv <= 9
      ? Number((0.14 + (lv - 5) * 0.04).toFixed(2))
      : Math.min(0.62, Number((0.3 + Math.min(0.32, (lv - 10) * 0.018)).toFixed(2)));
  const pickupIntervalSec = lv <= 5 ? 0 : Math.max(5.8, 9.5 - tier * 0.4);

  const districtWeights: Record<ObstacleHazardKind, number> =
    district === 'cyber_city'
      ? { pedestrian: 0.1, dog: 0.1, speed_bump: 0.18, puddle: 0.18, slow_cart: 0.22, cone: 0.22, gull: 0, fish_cart: 0, luggage_cart: 0, train: 0, dock_worker: 0, station_crowd: 0 }
      : district === 'river_dock'
      ? { pedestrian: 0.1, dog: 0.05, speed_bump: 0.1, puddle: 0.22, slow_cart: 0.1, cone: 0.08, gull: 0.12, fish_cart: 0.13, dock_worker: 0.1, train: 0, luggage_cart: 0, station_crowd: 0 }
      : district === 'mountain_station'
      ? { pedestrian: 0.08, dog: 0.06, speed_bump: 0.18, puddle: 0.15, slow_cart: 0.08, cone: 0.1, gull: 0, fish_cart: 0, dock_worker: 0, train: 0.05, luggage_cart: 0.15, station_crowd: 0.15 }
      : district === 'cbd_night'
      ? { pedestrian: 0.15, dog: 0.12, speed_bump: 0.15, puddle: 0.14, slow_cart: 0.23, cone: 0.21, gull: 0, fish_cart: 0, luggage_cart: 0, train: 0, dock_worker: 0, station_crowd: 0 }
      : district === 'old_street'
      ? { pedestrian: 0.27, dog: 0.21, speed_bump: 0.14, puddle: 0.14, slow_cart: 0.12, cone: 0.12, gull: 0, fish_cart: 0, luggage_cart: 0, train: 0, dock_worker: 0, station_crowd: 0 }
      : { pedestrian: 0.3, dog: 0.18, speed_bump: 0.24, puddle: 0.16, slow_cart: 0, cone: 0.12, gull: 0, fish_cart: 0, luggage_cart: 0, train: 0, dock_worker: 0, station_crowd: 0 };

  const goalDeliveries =
    lv <= 7 ? 2 : lv <= 11 ? 3 : lv <= 16 ? 4 : lv <= 21 ? 5 : 6;
  const districtNames = DISTRICT_THEMES[district].name;
  const focus = getLevelFocus(lv);
  const weights = focus?.weights
    ? { ...districtWeights, ...focus.weights }
    : districtWeights;
  const baseMechanics: LevelMechanics = {
    towerPhysics: true,
    strap: true,
    urgency: lv >= 5,
    weather: lv >= 10,
    suddenEvent: lv >= 11,
    boost: lv >= 5,
    pedals: lv >= 9,
    horn: lv >= 6,
    gateMode: 'pair',
    lifoTower: true,
  };
  const mechanics: LevelMechanics = { ...baseMechanics, ...(focus?.mechanics ?? {}) };

  // Cargo-geometry light terrain checks: introduce in District 2 mid-late (Lv.13+) after core & road systems are familiar.
  let terrain: LevelTerrainProfile | undefined;
  if (lv >= 13) {
    let kinds: LightTerrainKind[] = ['narrow_alley'];
    const clearanceHeight = 4;
    if (lv === 13) {
      kinds = ['narrow_alley'];
    } else if (lv === 14 || lv === 15) {
      kinds = ['height_bar'];
    } else if (lv === 16 || lv === 17) {
      kinds = ['narrow_alley'];
    } else if (lv === 18) {
      kinds = ['height_bar', 'narrow_alley'];
    } else if (lv === 19 || lv === 20) {
      kinds = ['height_bar'];
    } else if (district === 'old_street') {
      kinds = tier % 3 === 2 ? ['height_bar', 'narrow_alley'] : ['narrow_alley'];
    } else if (district === 'cbd_night') {
      kinds = tier % 3 === 2 ? ['height_bar', 'narrow_alley'] : ['height_bar'];
    } else if (district === 'cyber_city') {
      kinds = tier % 2 === 0 ? ['height_bar', 'narrow_alley'] : ['height_bar'];
    } else if (district === 'river_dock') {
      kinds = tier % 3 === 1 ? ['narrow_alley'] : ['height_bar'];
    } else if (district === 'mountain_station') {
      kinds = ['height_bar', 'narrow_alley'];
    } else {
      kinds = lv % 2 === 0 ? ['height_bar'] : ['narrow_alley'];
    }

    const hasHeight = kinds.includes('height_bar');
    const hasAlley = kinds.includes('narrow_alley');
    const previewTag =
      hasHeight && hasAlley
        ? `🚧限高${clearanceHeight}格 + 🧱窄巷`
        : hasHeight
          ? `🚧限高${clearanceHeight}格 · 压低塔高`
          : '🧱窄巷路段 · 忌侧挂外探';

    terrain = {
      kinds,
      clearanceHeight,
      firstDelaySec: Math.max(3.8, 4.8 - tier * 0.1),
      intervalSec: Math.max(7.8, 10.2 - tier * 0.24),
      previewTag,
    };
  }

  return {
    level: lv,
    name: focus
      ? `第 ${lv} 关 · ${focus.title}`
      : `第 ${lv} 关 · ${districtNames}挑战`,
    subtitle: focus
      ? `${DISTRICT_THEMES[district].badgeText} · 目标 ${goalDeliveries} 单 · ${focus.tip}`
      : `${DISTRICT_THEMES[district].badgeText} · 目标 ${goalDeliveries} 单`,
    isTutorial: lv <= 4,
    district,
    goalDeliveries,
    blockedCellCount: lv <= 6 ? 0 : (focus?.blocked ?? blockedCellCount),
    shelfMix: focus?.mix,
    awkwardParcelRate: focus?.awkward ?? awkwardParcelRate,
    forcedUrgencyOdds: focus?.urgency ?? { priority: priorityOdds, express: expressOdds },
    traffic: {
      spacingMult,
      compositeChance,
      weights,
      pickupIntervalSec,
      guaranteeFirstPickupSec: lv <= 5 ? 0 : 4.5,
    },
    suddenEvent: {
      enabled: mechanics.suddenEvent,
      firstDelaySec: Math.max(4.0, 6.5 - tier * 0.3),
      intervalSec: Math.max(6.5, 11.0 - tier * 0.5),
      warningSec: Math.max(0.8, 1.1 - tier * 0.03),
      baseReward: 40 + lv * 5,
      allowedKinds: ['dropped_box', 'darting_pet', 'temp_control'],
    },
    mechanics,
    terrain,
    focusTip: focus?.tip,
  };
}

export type RouteContractId = 'express_rush' | 'heavy_haul' | 'gold_detour';

export interface RouteContractDef {
  id: RouteContractId;
  label: string;
  shortLabel: string;
  icon: string;
  color: string;
  bgColor: string;
  borderColor: string;
  goalDesc: string;
  /** Extra order revenue (¥) awarded into settlement fare/tips when this contract is fulfilled. */
  bonusFare: number;
}

export const ROUTE_CONTRACTS: Record<RouteContractId, RouteContractDef> = {
  express_rush: {
    id: 'express_rush',
    label: '⚡ 急送契约',
    shortLabel: '⚡急送线',
    icon: '⚡',
    color: '#B91C1C',
    bgColor: '#FEE2E2',
    borderColor: '#EF4444',
    goalDesc: '带急件/保鲜且全部准时送达',
    bonusFare: 80,
  },
  heavy_haul: {
    id: 'heavy_haul',
    label: '⚖ 重载契约',
    shortLabel: '⚖重载线',
    icon: '⚖',
    color: '#92400E',
    bgColor: '#FEF3C7',
    borderColor: '#D97706',
    goalDesc: '带大重/易碎件且全程零丢零碎',
    bonusFare: 80,
  },
  gold_detour: {
    id: 'gold_detour',
    label: '💎 淘金外单',
    shortLabel: '💎淘金线',
    icon: '💎',
    color: '#0F766E',
    bgColor: '#CCFBF1',
    borderColor: '#0D9488',
    goalDesc: '接送高价外单或远坊高酬单',
    bonusFare: 90,
  },
};

export const ROUTE_CONTRACT_ORDER: RouteContractId[] = [
  'express_rush',
  'heavy_haul',
  'gold_detour',
];


