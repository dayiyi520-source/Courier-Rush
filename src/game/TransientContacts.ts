/**
 * Non-codex people who receive parcels at the door.
 * They never add familiarity or codex entries; the order owner remains the codex neighbour.
 * Used for proxy hand-offs and for all roadside temp orders.
 */
export type TransientPortrait = 'guard' | 'vendor' | 'courier' | 'worker' | 'cleaner' | 'staff';

export interface TransientContact {
  id: string;
  name: string;
  role: string;
  color: string;
  portrait: TransientPortrait;
  /** Short line shown at the doorstep. */
  line: string;
  /** Line shown on the unbox beat. */
  unboxLine: string;
}

export const TRANSIENT_CONTACTS: TransientContact[] = [
  {
    id: 'temp_yizhan',
    name: '阿凯',
    role: '驿站分拣员',
    portrait: 'courier',
    color: '#60A5FA',
    line: '我帮 TA 代收，放这儿就行。',
    unboxLine: '代收也要开箱确认，包装完好！',
  },
  {
    id: 'temp_baoan',
    name: '老周',
    role: '小区保安',
    portrait: 'guard',
    color: '#34D399',
    line: '业主让我代收，我给你签个字。',
    unboxLine: '我盯着呢，没磕碰。',
  },
  {
    id: 'temp_wuye',
    name: '小林',
    role: '物业前台',
    portrait: 'staff',
    color: '#F472B6',
    line: '放前台吧，我帮 TA 登记。',
    unboxLine: '登记好了，放心。',
  },
  {
    id: 'temp_tan',
    name: '王婶',
    role: '路边摊主',
    portrait: 'vendor',
    color: '#F59E0B',
    line: 'TA 在我摊上买过东西，我顺手收。',
    unboxLine: '这盒子挺结实，没压坏。',
  },
  {
    id: 'temp_cangku',
    name: '大刘',
    role: '仓库调度',
    portrait: 'worker',
    color: '#A78BFA',
    line: '我帮同事代收，你放货架就行。',
    unboxLine: '我验过了，没问题。',
  },
  {
    id: 'temp_yeshi',
    name: '阿杰',
    role: '夜市摊主',
    portrait: 'vendor',
    color: '#FB7185',
    line: '放我摊后面，我帮 TA 看着。',
    unboxLine: '夜市人多，我盯得紧。',
  },
  {
    id: 'temp_danche',
    name: '小陈',
    role: '共享单车运维',
    portrait: 'worker',
    color: '#38BDF8',
    line: '我在这片调车，顺手帮 TA 收。',
    unboxLine: '车筐里放稳了，没摔。',
  },
  {
    id: 'temp_guizi',
    name: '小吴',
    role: '快递柜管理员',
    portrait: 'staff',
    color: '#FACC15',
    line: '放我柜子里，我帮 TA 锁好。',
    unboxLine: '柜门一关，安全。',
  },
  {
    id: 'temp_bianli',
    name: '小美',
    role: '便利店店员',
    portrait: 'staff',
    color: '#4ADE80',
    line: 'TA 说放店里，我帮你收。',
    unboxLine: '我放收银台后面了，没碰。',
  },
  {
    id: 'temp_baojie',
    name: '张姨',
    role: '保洁阿姨',
    portrait: 'cleaner',
    color: '#94A3B8',
    line: '我帮这户收，你放门口就行。',
    unboxLine: '我擦桌子时顺手看了，好的。',
  },
  {
    id: 'temp_zhuangxiu',
    name: '老赵',
    role: '装修工',
    portrait: 'worker',
    color: '#D97706',
    line: '业主让我代收，放建材旁边。',
    unboxLine: '我手上脏，没拆，外观好的。',
  },
  {
    id: 'temp_waimai',
    name: '阿峰',
    role: '外卖骑手',
    portrait: 'courier',
    color: '#F97316',
    line: '我帮同行代收，放车上就走。',
    unboxLine: '我绑得牢，没晃。',
  },
];

export function pickTransientContact(rng: () => number = Math.random): TransientContact {
  return TRANSIENT_CONTACTS[Math.floor(rng() * TRANSIENT_CONTACTS.length)];
}

export function getTransientContact(id: string): TransientContact | undefined {
  return TRANSIENT_CONTACTS.find((c) => c.id === id);
}
