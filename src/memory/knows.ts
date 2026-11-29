import type {
  InteractionDelta, KnowDelta, MemInteraction, MemKnow, MemNpc, MemRumor, KnowSource,
} from './types';

/**
 * 知情账本、传闻扩散与幕后交互的纯逻辑层。
 * 全部是确定性计算:同一批叶子重放出同一份账本,删楼自动回退,不需要快照。
 */

/** 账本上限:活跃记录留最近若干条,避免长聊无限膨胀。 */
export const MAX_KNOWS = 60;
export const MAX_RUMORS = 24;
export const MAX_INTERACTIONS = 20;
/** 传闻最多传三手,再往后不扩散。 */
export const MAX_RUMOR_HOPS = 3;

const SOURCES: readonly KnowSource[] = ['witness', 'heard', 'rumor', 'self'];

/** 每一跳换一句前缀:同一个事实在流传中走样,但核心内容不被替换。 */
const DISTORT_PREFIX = [
  '坊间隐约有人议论，说',
  '听路过的人含糊提了一嘴，好像',
  '圈子里传得有点走样，有人说',
  '不知哪儿传出的风声，称',
];

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** 事实的唯一键:去空格与标点后取前 60 字,同一句话的重复写法能合并。 */
export function factKeyOf(fact: string): string {
  const key = fact.replace(/[\s，。、；：！？“”‘’（）()【】\[\]…—－-]/g, '').slice(0, 60);
  return `k:${key || fact.slice(0, 20)}`;
}

export function cleanKnows(raw: unknown): KnowDelta {
  if (!isRecord(raw)) return {};
  const out: KnowDelta = {};
  const add = Array.isArray(raw.add) ? raw.add : [];
  const adds = add.flatMap(item => {
    if (!isRecord(item)) return [];
    const npc = text(item.npc, 60);
    const fact = text(item.fact, 200);
    if (!npc || !fact) return [];
    const source = SOURCES.includes(item.source as KnowSource) ? item.source as KnowSource : 'witness';
    return [{ npc, fact, source, evidence: text(item.evidence, 200) || undefined }];
  });
  if (adds.length) out.add = adds.slice(0, 12);
  const rumorRaw = Array.isArray(raw.rumor) ? raw.rumor : [];
  const rumors = rumorRaw.flatMap(item => {
    if (!isRecord(item)) return [];
    const origin = text(item.origin, 60);
    const content = text(item.content, 200);
    if (!origin || !content) return [];
    return [{ origin, content, location: text(item.location, 120) || undefined, secret: item.secret === true }];
  });
  if (rumors.length) out.rumor = rumors.slice(0, 4);
  return out;
}

export function cleanInteractions(raw: unknown): MemInteraction[] {
  const list = Array.isArray(raw) ? raw : [];
  return list.flatMap((item, index) => {
    if (!isRecord(item)) return [];
    const kind = text(item.kind, 20) || '交互';
    const names = (Array.isArray(item.npcs) ? item.npcs : [])
      .map(name => text(name, 60)).filter(Boolean);
    const content = text(item.content, 300);
    if (names.length < 2 || !content) return [];
    return [{
      id: `ix_${index}_${factKeyOf(content).slice(2, 12)}`,
      kind,
      npcs: [...new Set(names)].slice(0, 2),
      location: text(item.location, 120) || undefined,
      content,
      fallout: text(item.fallout, 300) || undefined,
    }];
  }).slice(0, 4);
}

/** 传闻走样:只换前缀,不替换事实内核,避免把传闻写成新事实。 */
export function distortRumor(content: string, hops: number): string {
  const clean = content.replace(/^据说|^听说|^据传/, '').trim();
  if (!clean) return '';
  return `${DISTORT_PREFIX[Math.max(0, hops) % DISTORT_PREFIX.length]}${clean}`;
}

/** 秘密事件对外只放模糊风声。 */
export function rumorBody(content: string, location: string | undefined, secret: boolean): string {
  return secret ? `有模糊风声提及${location || '某处'}似有异动` : content;
}

/** 同一角色对同一事实只保留最新一条。 */
function upsertKnow(list: MemKnow[], next: MemKnow): void {
  const idx = list.findIndex(item => item.npc === next.npc && item.factKey === next.factKey);
  if (idx >= 0) list.splice(idx, 1);
  list.push(next);
}

export interface KnowState {
  knows: MemKnow[];
  rumors: MemRumor[];
  npcs: MemNpc[];
}

/** 套用一层 delta 的知情与交互。floor/time 用于展示与回退定位。 */
export function applyKnows(state: KnowState, delta: KnowDelta | undefined, floor: number, time: string): void {
  if (!delta) return;
  for (const item of delta.add ?? []) {
    const factKey = factKeyOf(item.fact);
    upsertKnow(state.knows, {
      id: `kn_${floor}_${state.knows.length}`,
      npc: item.npc,
      fact: item.fact,
      source: item.source ?? 'witness',
      factKey,
      hops: 0,
      floor,
      time,
    });
  }
  for (const item of delta.rumor ?? []) {
    const body = rumorBody(item.content, item.location, item.secret === true);
    const factKey = factKeyOf(body);
    if (state.rumors.some(rumor => rumor.factKey === factKey && rumor.origin === item.origin)) continue;
    state.rumors.push({
      id: `rm_${floor}_${state.rumors.length}`,
      factKey,
      content: body,
      origin: item.origin,
      location: item.location,
      secret: item.secret === true,
      heardBy: [item.origin],
      floor,
      time,
    });
  }
  if (state.knows.length > MAX_KNOWS) state.knows = state.knows.slice(-MAX_KNOWS);
  if (state.rumors.length > MAX_RUMORS) state.rumors = state.rumors.slice(-MAX_RUMORS);
}

/** 交互记录:同一对参与者 + 同一内容的重复条目会被合并。 */
export function applyInteractions(state: { interactions: MemInteraction[] }, items: readonly MemInteraction[], floor: number, time: string): void {
  for (const item of items) {
    const dup = state.interactions.some(prev =>
      prev.content === item.content && prev.npcs.join('|') === item.npcs.join('|'));
    if (dup) continue;
    state.interactions.push({ ...item, floor, time });
  }
  if (state.interactions.length > MAX_INTERACTIONS) {
    state.interactions = state.interactions.slice(-MAX_INTERACTIONS);
  }
}

export interface DiffuseResult {
  /** 本次扩散新增了几条知情记录 */
  propagated: number;
}

/**
 * 把正在传的谣言推给此刻同地点、还没听过的人。
 * 每层重放都会跑一次:后来才到该地点的人,会在到达的那一层听说。
 */
export function diffuseRumors(state: KnowState, floor: number, time: string): DiffuseResult {
  let propagated = 0;
  for (const rumor of state.rumors) {
    if (!rumor.location) continue;
    const heard = new Set(rumor.heardBy);
    for (const npc of state.npcs) {
      const name = npc.name?.trim();
      if (!name || heard.has(name)) continue;
      if ((npc.location ?? '').trim() !== rumor.location) continue;
      heard.add(name);
      rumor.heardBy.push(name);
      const hops = Math.min(MAX_RUMOR_HOPS, rumor.heardBy.length - 1);
      upsertKnow(state.knows, {
        id: `kn_${floor}_${state.knows.length}`,
        npc: name,
        fact: distortRumor(rumor.content, hops),
        source: 'rumor',
        factKey: rumor.factKey,
        hops,
        floor,
        time,
      });
      propagated += 1;
    }
  }
  if (state.knows.length > MAX_KNOWS) state.knows = state.knows.slice(-MAX_KNOWS);
  return { propagated };
}

/**
 * 注入用:把这些角色各自知道的事拼成一段。
 * 只列有记录的:没有记录不等于明确不知道,所以不逐一列"不知道"。
 */
export function formatKnows(names: readonly string[], knows: readonly MemKnow[], perName = 3): string {
  const wanted = names.map(name => name?.trim()).filter((name): name is string => !!name);
  if (!wanted.length || !knows.length) return '';
  const lines: string[] = [];
  for (const name of wanted) {
    const mine = knows.filter(item => item.npc === name).slice(-perName);
    if (!mine.length) continue;
    const body = mine.map(item => `  - [${item.source === 'rumor' ? '听闻' : '已知'}] ${item.fact}`).join('\n');
    lines.push(`${name}：\n${body}`);
  }
  if (!lines.length) return '';
  return `【在场角色各自知道什么｜未列出的内容他们并不知道】\n${lines.join('\n')}`;
}

/** 推演用:近期与这些角色有关的幕后交互余波。 */
export function formatInteractionTraces(names: readonly string[], interactions: readonly MemInteraction[], limit = 2): string {
  const wanted = new Set(names.map(name => name?.trim()).filter(Boolean));
  if (!wanted.size) return '';
  const hits = interactions.filter(item => item.npcs.some(name => wanted.has(name))).slice(-limit);
  if (!hits.length) return '';
  const lines = hits.map(item =>
    `- ${item.npcs.join(' 与 ')}：${item.content}${item.fallout ? `\n  余波：${item.fallout}` : ''}`);
  return `【剧情外的余波痕迹｜只可流露迹象，不要报幕】\n${lines.join('\n')}`;
}

/** 清理 AI 给的交互增量并补上 id(供 apply 前使用)。 */
export function toInteractionDeltas(raw: unknown): InteractionDelta[] {
  return cleanInteractions(raw).map(item => ({
    kind: item.kind, npcs: item.npcs, location: item.location, content: item.content, fallout: item.fallout,
  }));
}
