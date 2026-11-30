import { describe, expect, it } from 'vitest';
import type { STMessage } from '@/st/context';
import {
  ENCOUNTER_TUNING, autoCandidates, classifyScene, decideEncounter, formatEncounterBrief, globalGap, lastSeenOf,
  npcCooldownLeft, npcProfile, pickEncounter, screenNpc, type EncounterRecord, type SceneResult,
} from './encounter';

const msg = (mes: string): STMessage => ({ name: '角色', is_user: false, is_system: false, mes });
const openScene: SceneResult = { mode: 'open', doorLocked: false, focusText: '' };
const record = (floor: number, key = 'w/1', label = '艾琳'): EncounterRecord => ({ floor, time: '', key, label });

describe('偶遇场景分类', () => {
  it('在场三人以上判 crowded', () => {
    expect(classifyScene('众人围坐', '我坐下', 3).mode).toBe('crowded');
  });
  it('亲密与睡眠词命中时单独成类,并识别反锁', () => {
    const scene = classifyScene('她锁上门,靠过来亲吻他', '', 1);
    expect(scene.mode).toBe('intimate_or_sleep');
    expect(scene.doorLocked).toBe(true);
  });
  it('激战词命中判高张力', () => {
    expect(classifyScene('刀剑相向,两人厮杀起来', '', 2).mode).toBe('high_tension');
  });
  it('日常判 open', () => {
    expect(classifyScene('他在窗边翻书', '我去倒杯水', 1).mode).toBe('open');
  });
});

describe('偶遇频率与冷却', () => {
  it('同输入得到同一个全局间隔(重 roll 稳定)', () => {
    const tuning = ENCOUNTER_TUNING.mid;
    const a = globalGap(12, tuning, '第三日 14:00');
    const b = globalGap(12, tuning, '第三日 14:00');
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(tuning.globalMinFloors);
    expect(a).toBeLessThanOrEqual(tuning.globalMaxFloors);
  });
  it('每个档位的间隔都落在各自区间内', () => {
    for (const key of ['low', 'mid', 'high'] as const) {
      const tuning = ENCOUNTER_TUNING[key];
      for (const floor of [0, 7, 33, 90]) {
        const gap = globalGap(floor, tuning, '盐');
        expect(gap).toBeGreaterThanOrEqual(tuning.globalMinFloors);
        expect(gap).toBeLessThanOrEqual(tuning.globalMaxFloors);
      }
    }
  });
  it('没记录时放行,未到间隔时拦下', () => {
    const tuning = ENCOUNTER_TUNING.mid;
    expect(decideEncounter({ frequency: 'mid', command: 'auto', log: [], floor: 5, scene: openScene }).due).toBe(true);
    const need = globalGap(10, tuning, '盐');
    const early = decideEncounter({ frequency: 'mid', command: 'auto', log: [record(10)], floor: 10 + need - 1, salt: '盐', scene: openScene });
    expect(early.due).toBe(false);
    const late = decideEncounter({ frequency: 'mid', command: 'auto', log: [record(10)], floor: 10 + need, salt: '盐', scene: openScene });
    expect(late.due).toBe(true);
  });
  it('关闭与暂不都拦,优先越过冷却与关闭', () => {
    const base = { log: [record(9)], floor: 10, scene: openScene } as const;
    expect(decideEncounter({ ...base, frequency: 'off', command: 'auto' }).due).toBe(false);
    expect(decideEncounter({ ...base, frequency: 'mid', command: 'skip' }).due).toBe(false);
    expect(decideEncounter({ ...base, frequency: 'off', command: 'force' }).due).toBe(true);
  });
  it('在场三人以上直接不来人', () => {
    const crowded: SceneResult = { mode: 'crowded', doorLocked: false, focusText: '' };
    expect(decideEncounter({ frequency: 'high', command: 'auto', log: [], floor: 30, scene: crowded }).due).toBe(false);
  });
  it('同一个人还在冷却里', () => {
    const tuning = ENCOUNTER_TUNING.mid;
    expect(npcCooldownLeft([record(10)], 'w/1', 10 + tuning.cooldownFloors - 1, tuning)).toBe(1);
    expect(npcCooldownLeft([record(10)], 'w/1', 10 + tuning.cooldownFloors, tuning)).toBe(0);
    expect(npcCooldownLeft([record(10)], 'w/2', 11, tuning)).toBe(0);
  });
});

describe('偶遇场景门禁', () => {
  const npc = (extra: Partial<{ relation: string; ties: string; title: string; follow: boolean; important: boolean; condition: string }> = {}) => ({
    name: '艾琳', relation: '', ties: '', title: '', follow: false, important: false, condition: '', ...extra,
  });
  it('日常场景全放行', () => {
    expect(screenNpc(openScene, npc()).eligible).toBe(true);
  });
  it('亲密场景拒绝无关路人,放行随行与伴侣', () => {
    const scene: SceneResult = { mode: 'intimate_or_sleep', doorLocked: true, focusText: '' };
    expect(screenNpc(scene, npc()).eligible).toBe(false);
    expect(screenNpc(scene, npc({ follow: true })).eligible).toBe(true);
    expect(screenNpc(scene, npc({ relation: '主角的恋人,黏人' })).eligible).toBe(true);
  });
  it('亲密场景里与在场者有关联时算修罗场', () => {
    const scene: SceneResult = { mode: 'intimate_or_sleep', doorLocked: false, focusText: '' };
    const verdict = screenNpc(scene, npc({ ties: '与陆家豪有旧怨' }), ['陆家豪']);
    expect(verdict.eligible).toBe(true);
    expect(verdict.tag).toBe('dramatic');
  });
  it('激战只放行有危机牵涉或主要角色', () => {
    const scene: SceneResult = { mode: 'high_tension', doorLocked: false, focusText: '' };
    expect(screenNpc(scene, npc()).eligible).toBe(false);
    expect(screenNpc(scene, npc({ important: true })).eligible).toBe(true);
    expect(screenNpc(scene, npc({ condition: '正赶来增援' })).eligible).toBe(true);
  });
  it('拥挤场景一律不放行', () => {
    const scene: SceneResult = { mode: 'crowded', doorLocked: false, focusText: '' };
    expect(screenNpc(scene, npc({ important: true })).eligible).toBe(false);
  });
});

describe('偶遇自动候选', () => {
  const npc = (name: string, extra: Record<string, unknown> = {}) => ({
    id: `npc:${name}`, name, createdAt: 0, updatedAt: 0, ...extra,
  }) as unknown as Parameters<typeof autoCandidates>[0][number];
  it('登场过的人自动进池,在场者排除', () => {
    const pool = autoCandidates([npc('艾琳'), npc('掌柜'), npc('陆家豪')], ['陆家豪']);
    expect(pool.map(item => item.label)).toEqual(['艾琳', '掌柜']);
    expect(pool[0].key).toBe('npc:艾琳');
  });
  it('名册字段拼成资料,缺字段不编内容', () => {
    const profile = npcProfile(npc('艾琳', { relation: '主角的师姐,冷淡', outfit: '月白外袍', condition: '左臂有伤' }));
    expect(profile).toContain('艾琳');
    expect(profile).toContain('主角的师姐');
    expect(profile).toContain('月白外袍');
    expect(profile).not.toContain('性格');
  });
  it('只有名字时给出兜底说明', () => {
    expect(npcProfile(npc('无名氏'))).toContain('只有名字');
  });
});

describe('偶遇同场记忆', () => {
  it('取该角色最后一次露面的楼层与故事时间', () => {
    const chat = [
      msg('路人走过'),
      msg('<bbs_start>第三日 09:00</bbs_start>艾琳在楼下等着<bbs_end>第三日 09:20</bbs_end>'),
      msg('<bbs_start>第三日 14:00</bbs_start>艾琳在柜台前翻账本<bbs_end>第三日 14:25</bbs_end>'),
      msg('陆家豪推门进来'),
    ];
    expect(lastSeenOf(chat, '艾琳')).toEqual({ floor: 2, time: '第三日 14:25' });
    expect(lastSeenOf(chat, '查无此人')).toBeNull();
  });
  it('初次照面与久别重逢分开写', () => {
    const first = formatEncounterBrief('艾琳', null, 40, '第四日 10:00');
    expect(first).toContain('初次照面');
    const again = formatEncounterBrief('艾琳', { floor: 20, time: '第三日 14:25' }, 40, '第四日 10:00', { condition: '轻伤' }, { condition: '痊愈', outfit: '换了深色外袍' });
    expect(again).toContain('相隔 20 楼');
    expect(again).toContain('第三日 14:25');
    expect(again).toContain('痊愈');
    expect(again).toContain('换了深色外袍');
  });
  it('重逢时带上他这段时间听说的版本,并限定只能说得像听说', () => {
    const brief = formatEncounterBrief(
      '艾琳', { floor: 20, time: '第三日 14:25' }, 40, '第四日 10:00', undefined, undefined,
      [{ id: 'k1', npc: '艾琳', fact: '坊间隐约有人议论，说你在城西当铺露过面', source: 'rumor', factKey: 'k1', hops: 1 },
        { id: 'k2', npc: '艾琳', fact: '房契在城西当铺', source: 'witness', factKey: 'k2', hops: 0 }],
    );
    expect(brief).toContain('他这段时间听说了');
    expect(brief).toContain('城西当铺露过面');
    expect(brief).toContain('不能写成亲眼所见');
    // 亲历记录不进"听说"段,避免把已知混成传闻
    expect(brief).not.toContain('房契在城西当铺');
  });
  it('挑人时避开最近两次出现过的人', () => {
    const pool = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
    const picked = pickEncounter(pool, [record(1, 'a'), record(2, 'b')], () => 0.99);
    expect(picked?.key).toBe('c');
  });
  it('池子只剩同一个人时允许复用', () => {
    expect(pickEncounter([{ key: 'a' }], [record(1, 'a')], () => 0)?.key).toBe('a');
    expect(pickEncounter([], [])).toBeNull();
  });
});
