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
  const updates = (Array.isArray(raw.update) ? raw.update : []).flatMap(item => {
    if (!isRecord(item)) return [];
    const id = text(item.id, 120);
    const fact = text(item.fact, 200);
    if (!id || !fact) return [];
    return [{ id, fact }];
  });
  if (updates.length) out.update = updates.slice(0, 8);
  const removes = (Array.isArray(raw.remove) ? raw.remove : [])
    .map(item => text(isRecord(item) ? item.id : item, 120)).filter(Boolean);
  if (removes.length) out.remove = removes.slice(0, 8);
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

/**
 * 按提示词里展示的顺序把 k1/k2… 翻成稳定 id;已是 kn: 的原样保留,查无的丢弃。
 * 与原作者那套 knowledge 的引用方式一致,避免模型抄编号时错位。
 */
export function finalizeKnows(raw: unknown, shown: readonly MemKnow[], npcNames: readonly string[]): KnowDelta {
  const delta = cleanKnows(raw);
  const canonical = new Map<string, string>();
  for (const name of npcNames) if (name?.trim()) canonical.set(name.trim().toLowerCase(), name.trim());
  // 名册外的获知者丢弃:避免 AI 编出不在场的人
  if (delta.add) {
    delta.add = delta.add.filter(item => !canonical.size || canonical.has(item.npc.trim().toLowerCase()));
    if (!delta.add.length) delete delta.add;
  }
  if (!delta.update && !delta.remove) return delta;
  const resolve = (ref: string): string | null => {
    if (!ref) return null;
    if (ref.startsWith('kn:')) return ref;
    const match = ref.match(/^k(\d+)$/i);
    if (!match) return null;
    return shown[Number(match[1]) - 1]?.id ?? null;
  };
  const update = (delta.update ?? []).flatMap(item => {
    const id = resolve(item.id);
    return id ? [{ id, fact: item.fact }] : [];
  });
  const remove = (delta.remove ?? []).map(resolve).filter((id): id is string => !!id);
  if (update.length) delta.update = update; else delete delta.update;
  if (remove.length) delta.remove = remove; else delete delta.remove;
  return delta;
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

/** 套用一层 delta 的知情与交互。floor/time 用于展示与回退定位;id 由楼层与序号决定,重放稳定。 */
export function applyKnows(state: KnowState, delta: KnowDelta | undefined, floor: number, time: string): void {
  if (!delta) return;
  // 先改/删旧条再加新条:纠正认知时「删旧加新」不会误删刚加的
  for (const item of delta.update ?? []) {
    const idx = state.knows.findIndex(k => k.id === item.id);
    if (idx < 0) continue;
    const [moved] = state.knows.splice(idx, 1);
    moved.fact = item.fact;
    moved.factKey = factKeyOf(item.fact);
    moved.floor = floor;
    moved.time = time;
    // 改完和另一条撞成同一句 → 丢掉改的这条,那句话已经有条目记着
    if (state.knows.some(k => k.npc === moved.npc && k.factKey === moved.factKey)) continue;
    // 挪到末尾:被纠正的认知往往最要紧,不能按最初记下的时间被注入上限截掉
    state.knows.push(moved);
  }
  for (const id of delta.remove ?? []) {
    const idx = state.knows.findIndex(k => k.id === id);
    if (idx >= 0) state.knows.splice(idx, 1);
  }
  (delta.add ?? []).forEach((item, index) => {
    upsertKnow(state.knows, {
      id: `kn:${floor}#${index}`,
      npc: item.npc,
      fact: item.fact,
      source: item.source ?? 'witness',
      factKey: factKeyOf(item.fact),
      hops: 0,
      floor,
      time,
    });
  });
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
        id: `kn:${floor}r:${name}`,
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

/** 副 API 只看给定角色的清单(省 token);每人取最近几条。返回顺序即 k1/k2… 编号 */
export function selectKnowsForSummary(list: readonly MemKnow[], names: readonly string[], perName = 4): MemKnow[] {
  const seen = new Set<string>();
  const out: MemKnow[] = [];
  for (const raw of names) {
    const name = raw?.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(...list.filter(item => item.npc === name).slice(-perName));
  }
  return out;
}

/** 渲染给副 API:按角色分组,编号全局连续(须与 selectKnowsForSummary 的顺序一致) */
export function fmtKnowsForSummary(shown: readonly MemKnow[]): string {
  if (!shown.length) return '  (无)';
  const lines: string[] = [];
  let current = '';
  shown.forEach((item, i) => {
    if (item.npc !== current) {
      current = item.npc;
      lines.push(`  ${current}:`);
    }
    lines.push(`    k${i + 1}. ${item.fact}${item.source === 'rumor' ? '（传闻）' : ''}`);
  });
  return lines.join('\n');
}

/** 注入时每个角色最多发几条:相处久了清单会很长,全发太占上下文。 */
export const KNOWS_INJECT_CAP = 12;

/**
 * 注入用:把这些角色各自知道的事拼成一段。
 * 没记录的角色也列「暂无记录」——这样「没记=不知道」才对他生效,而不是被当成没提过就默认全知。
 * 叮嘱只锁私事:看得见的、公开的、按关系本该知道的照常知道,免得矫枉过正变成集体失忆。
 */
export function formatKnows(names: readonly string[], knows: readonly MemKnow[], userName = '', perName = KNOWS_INJECT_CAP): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const raw of names) {
    const name = raw?.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const mine = knows.filter(item => item.npc === name);
    if (!mine.length) {
      rows.push(`${name}：暂无记录`);
      continue;
    }
    const shown = mine.slice(-perName);
    const more = mine.length - shown.length;
    const body = shown.map(item => `  - ${item.source === 'rumor' ? '[听闻] ' : ''}${item.fact}`).join('\n');
    rows.push(`${name}：${more > 0 ? `（另有 ${more} 条较早的从略）` : ''}\n${body}`);
  }
  if (!rows.length) return '';
  const who = userName || '主角';
  return `【角色对${who}的了解｜下列角色只知道这里记下的${who}私事：身世、过往经历、秘密、私人喜好。没写的就当该角色不知道，除非剧情里交代过该角色得知；别让角色凭人设或世界书说出自己不该知道的事。看得见的外貌举止、公开身份，以及按其与${who}的关系本该知道的，照常知道。带[听闻]的是传闻与转述，未必是真的：角色按自己以为的说话行事，不要替他看穿】
${rows.join('\n')}`;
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
