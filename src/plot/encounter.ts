import type { STMessage } from '@/st/context';
import { parseTimeRange } from '@/memory/timeTag';
import type { MemKnow, MemNpc } from '@/memory/types';

/**
 * 偶遇系统的纯逻辑层:全部基于本地已有的聊天正文与记忆状态,不发任何请求。
 * 频率、场景门禁、同场记忆三件事都在这里算完,推演只拿结果。
 * 参数取值参考 NPC Life 的活世界调度(低/中/高档的离场与全局间隔),按本项目的楼层口径换算。
 */

export type EncounterFrequency = 'off' | 'low' | 'mid' | 'high';
/** 一次性指令:force 本轮必来、skip 本轮不来,用掉即回 auto。 */
export type EncounterCommand = 'auto' | 'force' | 'skip';

export interface EncounterSnapshot {
  /** 当时的状态/健康 */
  condition?: string;
  /** 当时的着装与随身物 */
  outfit?: string;
}

export interface EncounterRecord {
  /** 触发偶遇时聊天已有多少楼,用来算冷却 */
  floor: number;
  /** 该楼正文记录的故事内时间,缺失为空串 */
  time: string;
  /** 候选唯一键 world/uid,用来防连抽同一个人 */
  key: string;
  /** 候选条目标签,只用于展示与提示词 */
  label: string;
  /** 当时的即时状态快照,重逢时用来对比变化 */
  snapshot?: EncounterSnapshot;
}

/** 按档位给出的楼层口径:离场多久才算重逢、全局间隔区间、同人冷却。 */
export interface EncounterTuning {
  /** 上次同场后至少隔多少楼才可能重逢 */
  minLeaveFloors: number;
  /** 超过多少楼算久别重逢 */
  longAwayFloors: number;
  /** 同一个人两次露面之间的硬冷却 */
  cooldownFloors: number;
  /** 全局间隔下限(楼层) */
  globalMinFloors: number;
  /** 全局间隔上限(楼层) */
  globalMaxFloors: number;
}

export const ENCOUNTER_TUNING: Record<Exclude<EncounterFrequency, 'off'>, EncounterTuning> = {
  low: { minLeaveFloors: 6, longAwayFloors: 32, cooldownFloors: 40, globalMinFloors: 24, globalMaxFloors: 36 },
  mid: { minLeaveFloors: 4, longAwayFloors: 20, cooldownFloors: 28, globalMinFloors: 14, globalMaxFloors: 24 },
  high: { minLeaveFloors: 2, longAwayFloors: 12, cooldownFloors: 16, globalMinFloors: 8, globalMaxFloors: 14 },
};

/** FNV-1a:只用来把「上次偶遇楼层 + 档位 + 时间盐」压成一个稳定的数。 */
function hash32(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 全局间隔在区间内抖动,但输入不变结果就不变。
 * 同一楼重 roll、swipe 时 lastFloor 与盐都不变,所以不会掷出另一个间隔。
 */
export function globalGap(lastFloor: number, tuning: EncounterTuning, salt: string): number {
  const min = Math.max(0, Math.floor(tuning.globalMinFloors));
  const max = Math.max(min, Math.floor(tuning.globalMaxFloors));
  const span = max - min + 1;
  if (span <= 1) return min;
  return min + (hash32(`${lastFloor}|${min}|${max}|${salt}`) % span);
}

export type SceneMode = 'open' | 'intimate_or_sleep' | 'high_tension' | 'crowded';

export interface SceneResult {
  mode: SceneMode;
  /** 正文是否明写反锁:反锁时只允许门外动作 */
  doorLocked: boolean;
  /** 判定用的聚焦文本,屏幕门禁的评分也读它 */
  focusText: string;
}

const INTIMATE_OR_SLEEP = /(洗澡|沐浴|泡澡|换衣|更衣|脱衣|睡觉|入睡|熟睡|上床|亲吻|拥吻|做爱|温存|缠绵|激情|锁门|反锁)/;
const HIGH_TENSION = /(激战|搏杀|死斗|刀剑相向|枪战|交火|潜行|埋伏|躲藏|审讯|逼供|昏迷|濒死|密室|闭关)/;
const DOOR_LOCKED = /(反锁|锁上门|锁死|插上门栓|锁门)/;

/**
 * 只看最近一小段:整段历史里的旧战斗不能把当下日常判成激战。
 * 在场人数到三人以上直接判 crowded,不再往场景里塞人。
 */
export function classifyScene(recentReply: string, latestUserText = '', inSceneCount = 0): SceneResult {
  const focusText = `${recentReply.slice(-450)}\n${latestUserText.trim()}`.trim();
  const doorLocked = DOOR_LOCKED.test(focusText);
  if (inSceneCount >= 3) return { mode: 'crowded', doorLocked, focusText };
  if (INTIMATE_OR_SLEEP.test(focusText)) return { mode: 'intimate_or_sleep', doorLocked, focusText };
  if (HIGH_TENSION.test(focusText)) return { mode: 'high_tension', doorLocked, focusText };
  return { mode: 'open', doorLocked, focusText };
}

const COHABIT_ANCHOR = /(同居|共住|妻子|太太|老婆|丈夫|老公|未婚妻|未婚夫|伴侣|恋人|女友|男友|室友|合租|女仆|管家|家人)/;
const PRIVATE_MOTIVE = /(夜访|半夜|深夜|偷溜|敲门|查岗|盯梢|跟踪|监视|嫉妒|吃醋|占有|怀疑|摸进)/;
const CRISIS_MOTIVE = /(救|援|埋伏|偷袭|跟踪|盯梢|赶来|支援|背叛|截杀|增援|解围|接应)/;
const DISTANT_LOC = /(出国|外地|出差|千里之外|国外|海外|边境|异国)/;

export interface SceneVerdict {
  eligible: boolean;
  /** 命中理由,写进提示词让模型知道为什么放行 */
  reason: string;
  /** dramatic 表示这是有意制造的修罗场或搅局 */
  tag: '' | 'dramatic' | 'crisis';
}

/**
 * 场景门禁:不是一刀切拦住,而是筛掉与此刻无关的人。
 * 睡眠/亲密只放行与在场者有关联的、或本就同住/伴侣的;激战只放行有危机牵涉的。
 */
export function screenNpc(
  scene: SceneResult,
  npc: Pick<MemNpc, 'name' | 'relation' | 'ties' | 'title' | 'follow' | 'important' | 'condition'>,
  inSceneNames: readonly string[] = [],
): SceneVerdict {
  if (scene.mode === 'crowded') return { eligible: false, reason: '', tag: '' };
  const blob = [npc.relation, npc.ties, npc.title, npc.condition].filter(Boolean).join(' ');
  const peers = inSceneNames.filter(name => name && name !== npc.name);
  const tiedPeer = peers.find(name => blob.includes(name));

  if (scene.mode === 'intimate_or_sleep') {
    if (tiedPeer) return { eligible: true, reason: `与在场的${tiedPeer}有关联（修罗场契机）`, tag: 'dramatic' };
    const cohabit = npc.follow === true || COHABIT_ANCHOR.test(blob);
    if (cohabit) return { eligible: true, reason: '同住或伴侣关系,折返/夜访说得通', tag: 'dramatic' };
    if (PRIVATE_MOTIVE.test(blob)) return { eligible: true, reason: '带着夜访或查岗的打算', tag: 'dramatic' };
    return { eligible: false, reason: '', tag: '' };
  }

  if (scene.mode === 'high_tension') {
    if (CRISIS_MOTIVE.test(blob)) return { eligible: true, reason: '与当前危局有牵涉,可能增援或搅局', tag: 'crisis' };
    if (npc.important) return { eligible: true, reason: '主要角色,危局里出现合理', tag: 'crisis' };
    return { eligible: false, reason: '', tag: '' };
  }

  return { eligible: true, reason: '', tag: '' };
}

export interface EncounterDecisionInput {
  frequency: EncounterFrequency;
  command: EncounterCommand;
  log: readonly EncounterRecord[];
  /** 当前楼层数(chat.length) */
  floor: number;
  /** 用于抖动间隔的盐:取故事内时间,缺失时退回角色数量 */
  salt?: string;
  scene: SceneResult;
}

export interface EncounterDecision {
  due: boolean;
  reason: string;
  /** 本轮要求的全局间隔,便于面板显示 */
  gap: number;
}

/** 该不该在这一轮安排偶遇。force 越过冷却与关闭,skip 直接否。 */
export function decideEncounter(input: EncounterDecisionInput): EncounterDecision {
  if (input.command === 'skip') return { due: false, reason: '本轮已设为暂不偶遇', gap: 0 };
  if (input.frequency === 'off' && input.command !== 'force') return { due: false, reason: '偶遇已关闭', gap: 0 };
  if (input.scene.mode === 'crowded') return { due: false, reason: '在场已有三人以上,不再添人', gap: 0 };
  const tuning = ENCOUNTER_TUNING[input.frequency === 'off' ? 'mid' : input.frequency];
  if (input.command === 'force') return { due: true, reason: '本轮已设为优先偶遇', gap: 0 };

  const last = input.log[input.log.length - 1];
  if (!last) return { due: true, reason: '还没有发生过偶遇', gap: 0 };
  const need = globalGap(last.floor, tuning, input.salt ?? '');
  const gap = input.floor - last.floor;
  if (gap < need) return { due: false, reason: `距上次偶遇 ${gap} 楼,未到本轮要求的 ${need} 楼`, gap: need };
  return { due: true, reason: `距上次偶遇 ${gap} 楼`, gap: need };
}

export interface AutoCandidate {
  key: string;
  label: string;
  npc: MemNpc;
}

/**
 * 已登场名册里的自动候选:不用事先勾选任何条目,正文里出现过的人自动进入池子。
 * 只排除已经在场的,剩下的交给冷却与场景门禁筛。
 */
export function autoCandidates(npcs: readonly MemNpc[], inSceneNames: readonly string[] = []): AutoCandidate[] {
  const inScene = new Set(inSceneNames.filter(Boolean));
  return npcs
    .filter(npc => !!npc.name?.trim() && !inScene.has(npc.name))
    .map(npc => ({ key: `npc:${npc.name}`, label: npc.name, npc }));
}

/** 把名册档案拼成偶遇资料,缺的字段自动跳过,不编内容。 */
export function npcProfile(npc: MemNpc): string {
  const lines = [
    npc.gender ? `性别：${npc.gender}` : '',
    npc.age ? `年龄：${npc.age}` : '',
    npc.title ? `身份：${npc.title}` : '',
    npc.relation ? `与主角的关系：${npc.relation}` : '',
    npc.personality ? `性格：${npc.personality}` : '',
    npc.desc ? `固定外貌：${npc.desc}` : '',
    npc.ties ? `其他关系：${npc.ties}` : '',
    npc.outfit ? `当前着装：${npc.outfit}` : '',
    npc.condition ? `当前状态：${npc.condition}` : '',
    npc.location ? `所在位置：${npc.location}` : '',
    npc.follow ? '随主角同行' : '',
  ].filter(Boolean);
  return `【${npc.name}｜角色名册】\n${lines.length ? lines.join('\n') : '（名册里只有名字，按正文里已经表现出的样子写）'}`;
}

/** 该角色最后一次露面的楼层与故事时间。只扫正文,零请求。 */
export function lastSeenOf(chat: readonly STMessage[], name: string): { floor: number; time: string } | null {  const key = name.trim();
  if (!key) return null;
  for (let i = chat.length - 1; i >= 0; i--) {
    const mes = chat[i]?.mes ?? '';
    if (!mes.includes(key)) continue;
    const range = parseTimeRange(mes);
    return { floor: i, time: range.end || range.start || '' };
  }
  return null;
}

/** 同一个人是否还在冷却里:最近一条同 key 记录距今不足 cooldownFloors 就跳过。 */
export function npcCooldownLeft(
  log: readonly EncounterRecord[],
  key: string,
  floor: number,
  tuning: EncounterTuning,
): number {
  const last = [...log].reverse().find(item => item.key === key);
  if (!last) return 0;
  return Math.max(0, tuning.cooldownFloors - (floor - last.floor));
}

/**
 * 从候选里挑一位:优先避开最近两次出现过的人,再随机。
 * 池子只剩同一个人时允许复用,否则永远等不到人。
 */
export function pickEncounter<T extends { key: string }>(
  pool: readonly T[],
  log: readonly EncounterRecord[],
  random: () => number = Math.random,
): T | null {
  if (!pool.length) return null;
  const recent = new Set(log.slice(-2).map(item => item.key));
  const fresh = pool.filter(item => !recent.has(item.key));
  const list = fresh.length ? fresh : pool;
  const picked = list[Math.floor(random() * list.length)];
  return picked ?? null;
}

/**
 * 把「初次登场 / 隔了多久重逢」交给推演,避免模型自己编时间差。
 * 有快照时给出伤势与衣着的变化;有知情账本时给出他这段时间听说的版本——
 * 传闻是走样的,必须让他说得像"听说",不能像亲眼所见。
 */
export function formatEncounterBrief(
  label: string,
  seen: { floor: number; time: string } | null,
  nowFloor: number,
  nowTime: string,
  snapshot?: EncounterSnapshot,
  current?: EncounterSnapshot,
  heard?: readonly MemKnow[],
): string {
  const rumorLines = (heard ?? [])
    .filter(item => item.source === 'rumor')
    .slice(-2)
    .map(item => `  - ${item.fact}`);
  const heardBlock = rumorLines.length
    ? `\n他这段时间听说了：\n${rumorLines.join('\n')}\n这些都是传闻与转述，未必是真的。他提及时要写得像"听说"，不能写成亲眼所见。`
    : '';
  if (!seen) {
    return `【${label}】此前没有同场记录,按初次照面处理:不得写成熟人、旧识或"早就见过"。${heardBlock}`;
  }
  const gapFloor = Math.max(0, nowFloor - seen.floor);
  const when = seen.time ? `,当时故事时间是 ${seen.time}` : '';
  const now = nowTime && nowTime !== seen.time ? `,现在是 ${nowTime}` : '';
  const changes: string[] = [];
  const curCondition = current?.condition?.trim();
  const oldCondition = snapshot?.condition?.trim();
  if (curCondition && curCondition !== oldCondition) changes.push(`状态变化:${curCondition}`);
  const curOutfit = current?.outfit?.trim();
  const oldOutfit = snapshot?.outfit?.trim();
  if (curOutfit && curOutfit !== oldOutfit) changes.push(`衣着变化:${curOutfit}`);
  const detail = changes.length ? `\n${changes.join('\n')}` : '';
  return `【${label}】上次同场在第 ${seen.floor} 楼${when},相隔 ${gapFloor} 楼${now}。按久别重逢处理:交代这段时间的去向,用伤势、衣着、神态或随身物体现变化,不要写成一小时前刚分开。${detail}${heardBlock}`;
}
