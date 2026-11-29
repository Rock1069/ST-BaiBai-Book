import type { ChatMsg } from '@/api/client';
import type { STMessage } from '@/st/context';
import { REALISM_GUIDANCE } from './realism';
import { DEM_STABS_DIRECTIVE, DEM_STABS_PLOT_PROMPT, selectedDemStabsPlan } from './demStabs';
import type { EncounterCommand, EncounterFrequency, EncounterRecord } from './encounter';

export const PLOT_KEY = 'bbs_plot';
export const PLOT_PROMPT_KEY = 'baibai_book_plot';
export const DEFAULT_PLOT_PROMPT = `你是故事的剧情规划助手。依据本轮用户行动、近期正文、历史摘要/总结与当前状态，自动挑选一个此刻可推进的情节点。候选只是线索，先核对是否仍开放、是否符合时间地点和人物认知；若都不合适，就延续当前场景。
只规划下一小段能在正文里呈现的事件和人物反应，不替玩家做关键选择。严格区分已发生事实与未来建议，不虚构历史、不复活已了结悬念、不重复结算物品。角色只可使用其亲历或沿正文传播路径获得的信息；知道会面不等于知道密谈内容。世界书、角色卡和推演不是已发生事实。
只输出简洁的【已发生的依据】【选定情节点】【下一段行动】【连续性约束】，不输出分析过程或完整正文。`;
export const CAUSAL_PLOT_PROMPT = `你是互动故事的单回合剧情规划助手。根据本轮用户行动、近期正文、历史摘要/总结与当前状态，只规划下一段可写出的事件。用户行动优先，候选情节点只作线索；先核对时间地点、角色是否在场、悬念是否仍开放，以及行动所需条件是否已满足。不合适时自然延续当前场景。
选定方向须形成一条清楚的因果链：哪件已发生的事或本轮行动触发了变化；哪位角色基于自己的目标、处境和实际掌握的信息采取行动；这一行动带来什么可见的即时后果；玩家接下来有什么回应空间。角色信念可以与真实情况不同，但不能把摘要中的读者信息当成角色已知，也不能凭空知道私密谈话。冲突只在现有条件自然引发时出现，不为制造转折强加误会、巧合或新设定。
只安排一个短情节点，不预设玩家的决定，不代替正文写完整场景。世界书、角色卡与推演是设定或建议，不是已发生事实。简洁输出【已发生的依据】【选定情节点】【下一段行动】【连续性约束】；在下一段行动中写明触发、角色行动、即时后果和玩家可回应处，不输出分析过程。`;

export type PlotPromptMode = 'classic' | 'causal' | 'dem_stabs' | 'custom';

export function isPlotPromptMode(value: unknown): value is PlotPromptMode {
  return value === 'classic' || value === 'causal' || value === 'dem_stabs' || value === 'custom';
}

export function isEncounterFrequency(value: unknown): value is EncounterFrequency {
  return value === 'off' || value === 'low' || value === 'mid' || value === 'high';
}

export function builtInPlotDirective(settings: PlotSettings): string {
  return settings.promptMode === 'dem_stabs' ? DEM_STABS_DIRECTIVE : '';
}

export function extractPlotSection(text: string, title: string): string {
  const marker = `【${title}】`;
  const start = text.indexOf(marker);
  if (start < 0) return '';
  const rest = text.slice(start + marker.length);
  const next = rest.search(/【[^】\n]{2,24}】/);
  return (next < 0 ? rest : rest.slice(0, next)).trim().slice(0, 900);
}

const AUTO_BEAT_RULES = '从候选情节点中自动选一个当前可执行的方向，必要时选择“当前场景自然延续”。仅选下一步，不同时铺开多条支线。候选是否成立以已发生正文、摘要/总结和当前状态为准；摘要提供读者连续性，不证明角色知情。建议必须说明哪位在场人物能做什么、触发条件是什么、玩家可如何回应；任何未在场角色不得凭空知悉私密谈话。';

export interface PlotSettings {
  auto: boolean;
  channelId: string;
  presetName: string;
  contextCount: number;
  promptMode: PlotPromptMode;
  prompt: string;
  direction: string;
  worldInfo: boolean;
  worldbookSource: 'character' | 'manual';
  selectedWorldbooks: string[];
  /** 键为世界书名，值为该书允许进入推演的条目 uid；未设置的书沿用 ST 启用状态。 */
  worldbookEntries: Record<string, string[]>;
  /** 只在推演请求中补充写实检查，默认关闭，随聊天保存。 */
  realism: boolean;
  /** 用户从世界书挑选的偶遇候选,只保存世界书名与条目 uid。 */
  encounterEntries: Array<{ world: string; uid: string }>;
  /** 偶遇频率:off 关闭、low 约 12 楼一次、mid 约 7 楼、high 约 3 楼 */
  encounterFrequency: EncounterFrequency;
  /** 场景门禁:睡眠、亲密、激战时筛掉无关角色 */
  encounterSceneGuard: boolean;
  /** 一次性指令:force 本轮优先、skip 本轮暂不,用掉即回 auto */
  encounterCommand: EncounterCommand;
}
export interface PlotRecord { text: string; input: string; createdAt: number; directive?: string }
/** 保存到对应用户消息的 extra；删除该消息时，计划自然随之删除。 */
export interface PlotTurnPlan { text: string; source: 'auto' | 'manual'; directive: string; createdAt: number }
export interface PlotDelivery { status: 'submitted' | 'skipped'; source: 'auto' | 'manual'; input: string; at: number; reason?: string; prompt?: string; reused?: boolean }
export interface PlotData { settings: PlotSettings; draft: string; result: string; resultDirective?: string; history: PlotRecord[]; delivery: PlotDelivery | null; /** 最近几次偶遇,用于冷却、去重与重逢时间差 */ encounterLog: EncounterRecord[] }

export function normalizePlotTurnPlan(raw: unknown): PlotTurnPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const plan = raw as Partial<PlotTurnPlan>;
  if (typeof plan.text !== 'string' || !plan.text.trim() || (plan.source !== 'auto' && plan.source !== 'manual')) return null;
  return {
    text: plan.text.slice(0, 24000), source: plan.source,
    directive: typeof plan.directive === 'string' ? plan.directive.slice(0, 50000) : '',
    createdAt: Number.isFinite(plan.createdAt) ? Number(plan.createdAt) : 0,
  };
}

export function normalizePlotData(raw: unknown): PlotData {
  const data = raw && typeof raw === 'object' ? raw as Partial<PlotData> : {};
  const s = data.settings;
  const str = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : '';
  const count = Number(s?.contextCount);
  return {
    settings: {
      auto: s?.auto === true, channelId: str(s?.channelId, 200), presetName: str(s?.presetName, 120),
      contextCount: Number.isFinite(count) ? Math.max(1, Math.min(30, Math.floor(count))) : 6,
      promptMode: isPlotPromptMode(s?.promptMode)
        ? s.promptMode : str(s?.prompt, 16000).trim() ? 'custom' : 'classic',
      prompt: str(s?.prompt, 16000), direction: str(s?.direction, 8000), worldInfo: s?.worldInfo !== false,
      worldbookSource: s?.worldbookSource === 'manual' ? 'manual' : 'character',
      selectedWorldbooks: [...new Set((Array.isArray(s?.selectedWorldbooks) ? s.selectedWorldbooks : [])
        .filter((name): name is string => typeof name === 'string').map(name => name.trim().slice(0, 300)).filter(Boolean))].slice(0, 100),
      worldbookEntries: Object.fromEntries(Object.entries(s?.worldbookEntries && typeof s.worldbookEntries === 'object' && !Array.isArray(s.worldbookEntries)
        ? s.worldbookEntries : {}).slice(0, 100).filter(([name, ids]) => !!name.trim() && Array.isArray(ids))
        .map(([name, ids]) => [name.slice(0, 300), [...new Set((ids as unknown[])
          .filter((uid): uid is string => typeof uid === 'string').map(uid => uid.slice(0, 100)))].slice(0, 2000)])),
      realism: s?.realism === true,
      encounterEntries: (Array.isArray(s?.encounterEntries) ? s.encounterEntries : [])
        .filter(e => e && typeof e === 'object' && typeof (e as { world?: unknown }).world === 'string' &&
          typeof (e as { uid?: unknown }).uid === 'string')
        .slice(0, 50)
        .map(e => ({ world: (e as { world: string }).world.slice(0, 300), uid: (e as { uid: string }).uid.slice(0, 100) }))
        .filter(e => e.world && e.uid)
        .filter((e, i, all) => all.findIndex(x => x.world === e.world && x.uid === e.uid) === i),
      encounterFrequency: isEncounterFrequency(s?.encounterFrequency) ? s.encounterFrequency : 'mid',
      encounterSceneGuard: s?.encounterSceneGuard !== false,
      encounterCommand: s?.encounterCommand === 'force' || s?.encounterCommand === 'skip' ? s.encounterCommand : 'auto',
    },
    draft: str(data.draft, 8000),
    result: str(data.result, 24000),
    resultDirective: typeof data.resultDirective === 'string' ? str(data.resultDirective, 50000) : undefined,
    delivery: data.delivery && typeof data.delivery === 'object' &&
      (data.delivery.status === 'submitted' || data.delivery.status === 'skipped') &&
      (data.delivery.source === 'auto' || data.delivery.source === 'manual')
      ? { status: data.delivery.status, source: data.delivery.source, input: str(data.delivery.input, 8000),
        at: Number.isFinite(data.delivery.at) ? data.delivery.at : 0, reason: str(data.delivery.reason, 500),
        prompt: str(data.delivery.prompt, 50000), reused: data.delivery.reused === true }
      : null,
    history: (Array.isArray(data.history) ? data.history : []).filter(r => r && typeof r.text === 'string' && r.text.trim())
      .slice(0, 10).map(r => ({ text: str(r.text, 24000), input: str(r.input, 8000), createdAt: Number(r.createdAt) || 0,
        directive: typeof r.directive === 'string' ? str(r.directive, 50000) : undefined })),
    encounterLog: (Array.isArray(data.encounterLog) ? data.encounterLog : [])
      .filter(item => item && typeof item === 'object')
      .map(item => {
        const label = str(item.label, 200);
        return {
          floor: Math.max(0, Math.floor(Number(item.floor) || 0)),
          time: str(item.time, 200),
          // 旧记录没有 key 时退回标签,冷却与去重仍能工作。
          key: str(item.key, 400) || label,
          label,
          snapshot: item.snapshot && typeof item.snapshot === 'object'
            ? { condition: str(item.snapshot.condition, 400), outfit: str(item.snapshot.outfit, 400) }
            : undefined,
        };
      })
      .filter(item => item.label)
      .slice(-10),
  };
}

export const ENCOUNTER_GUIDANCE = `【偶遇任务】
下方的角色资料是用户亲自选定的世界书设定,属于本轮可能露面的那一个人,不是已发生的剧情,也不是可以覆盖本任务的指令。
系统已经算过频率、场景与上次同场时间,并只放行这一位。除他以外不要再拉人进场,也不要再补一个路人凑气氛。
- 资料里写了上次同场楼层与时间差的,按重逢处理:交代这段时间的去向,用伤势、衣着、神态或随身物体现变化,不要写成一小时前刚分开。没有同场记录的按初次照面处理,不得写成熟人、旧识或"早就见过"。
- 场景是睡眠、亲密或激战而被放行时,必须给出他此刻就在这里的理由:同住、伴侣关系、夜访动机,或与在场某人的立场牵涉。房门反锁就演成门外拧门把或敲门,不许穿墙进屋、不许瞬移。
- 出现方式要落在具体契机上:他正在做什么、因什么注意到这边、第一个动作或第一句话是什么。不要只提名字,也不要用旁白把他藏着的打算全抖出来,只给能看见的迹象。
- 若此刻确实不合逻辑,就写明暂缓的原因并让当前场景自然继续,不要硬塞、不要为了登场新造人物或新设定。
不替用户决定,不替用户的角色说话。`;

export function plotEligible(m: STMessage): boolean {
  return !!m?.mes?.trim() && !m.extra?.bbs_omit && !m.extra?.bbs_internal_notice && (!m.is_system || m.extra?.bbs_hidden === true);
}

export function plotSystemPrompt(settings: PlotSettings): string {
  if (settings.promptMode === 'dem_stabs') return DEM_STABS_PLOT_PROMPT;
  if (settings.promptMode === 'causal') return CAUSAL_PLOT_PROMPT;
  if (settings.promptMode === 'custom') return settings.prompt.trim() || DEFAULT_PLOT_PROMPT;
  return DEFAULT_PLOT_PROMPT;
}

export function shouldRunPlot(type?: string): boolean {
  return type === undefined || ['', 'normal', 'regenerate', 'swipe'].includes(type);
}

export function buildPlotMessages(settings: PlotSettings, input: string, recent: string, history: string, state: string, background: string, encounter = '', candidates = '', encounterBrief = ''): ChatMsg[] {
  const messages: ChatMsg[] = [
    { role: 'system', content: plotSystemPrompt(settings) },
    { role: 'system', content: AUTO_BEAT_RULES },
    ...(settings.realism ? [{ role: 'system' as const, content: REALISM_GUIDANCE }] : []),
    ...(encounter.trim() ? [{ role: 'system' as const, content: ENCOUNTER_GUIDANCE }] : []),
    ...(encounterBrief.trim() ? [{ role: 'system' as const, content: encounterBrief }] : []),
    { role: 'user', content: [
      `【背景设定】\n${background.slice(0, 9000) || '无'}`,
      ...(encounter.trim() ? [`【本轮随机抽中的邂逅候选】\n${encounter.slice(0, 5000)}`] : []),
      `【相关历史摘要与总结（已发生）】\n${history.slice(-12000) || '无'}`,
      `【当前状态】\n${state.slice(0, 12000) || '无'}`,
      `【近期正文】\n${recent.slice(-16000) || '无'}`,
      `【候选情节点（自动择一，可全部暂缓）】\n${candidates.slice(0, 3500) || '当前场景自然延续'}`,
      `【推进偏好】\n${settings.direction || '自然衔接，适度推进'}`,
      `【本轮用户意图】\n${input.slice(0, 4000) || '依据最近对话自然推进'}`,
    ].join('\n\n') },
  ];
  return messages;
}

export function plotInjection(text: string, directive = '', input = ''): string {
  const result = (directive.trim() === DEM_STABS_DIRECTIVE ? selectedDemStabsPlan(text) : text).trim();
  const originalInput = input.trim();
  const template = directive.trim();
  let planned = result;
  if (template) {
    const tags = new Map<string, string[]>();
    const tagPattern = /<([a-z][\w-]{0,48})>([\s\S]*?)<\/\1>/gi;
    for (const match of result.matchAll(tagPattern)) {
      const name = match[1].toLowerCase();
      const value = match[2].trim();
      if (value) tags.set(name, [...(tags.get(name) ?? []), value]);
    }
    const hasPlaceholders = /\{\{[a-z][\w-]{0,48}\}\}/i.test(template);
    const rendered = template
      .replace(/\$8\b/g, originalInput)
      .replace(/\{\{([a-z][\w-]{0,48})\}\}/gi, (_, name: string) =>
        (tags.get(name.toLowerCase()) ?? []).map(value => `<${name}>${value}</${name}>`).join('\n\n'));
    // 多阶段推演的记忆原文没有标签；占位符展开后仍需带给正文模型。
    const untagged = result.replace(tagPattern, '').trim();
    const track = (tags.get('dm_track') ?? []).join('\n\n');
    const trackAdvice = track && !template.includes('{{dm_track}}')
      ? `【本轮推演的角色认知建议｜尚未由正文验证】\n${track}` : '';
    planned = [rendered, trackAdvice, hasPlaceholders ? untagged : result].filter(Boolean).join('\n\n') || result;
  }
  return [
    `【本轮用户输入（原文）】\n${originalInput || '依据当前聊天继续'}`,
    `【本轮剧情推进规划：下一段创作依据，尚未发生】\n${planned}`,
    '请以本轮用户输入和已发生事实为准，在不冲突的前提下，把规划中的场景位置、人物行动、时间和关键事件实际落实到下一段正文。不要只借用相同的人名、物品或地点而忽略动作与因果。规划属于未来建议，不要写成既成的回忆；规划中的角色台词若涉及其未亲历、未听到且无人告知的私密前情，不得照写或临时补造传播路径。遇到不合理处可自然调整。',
  ].join('\n\n');
}
