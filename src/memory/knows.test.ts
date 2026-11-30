import { describe, expect, it } from 'vitest';
import {
  applyInteractions, applyKnows, cleanInteractions, cleanKnows, diffuseRumors, distortRumor,
  factKeyOf, finalizeKnows, formatInteractionTraces, formatKnows, selectKnowsForSummary, type KnowState,
} from './knows';
import type { MemNpc } from './types';

const npc = (name: string, location: string): MemNpc => ({
  id: `npc:${name}`, name, location, createdAt: 0, updatedAt: 0,
});

const state = (npcs: MemNpc[] = []): KnowState => ({ knows: [], rumors: [], npcs });

describe('知情账本清洗', () => {
  it('事实键忽略空格与标点,同一句话能合并', () => {
    expect(factKeyOf('钥匙在车里。')).toBe(factKeyOf('钥匙 在车里'));
    expect(factKeyOf('钥匙在车里')).not.toBe(factKeyOf('钥匙在抽屉里'));
  });
  it('非法来源回退为亲历,缺名缺内容的条目丢弃', () => {
    const delta = cleanKnows({ add: [
      { npc: '艾琳', fact: '钥匙在车里', source: 'bogus' },
      { npc: '', fact: '没名字' },
      { npc: '陆家豪', fact: '' },
    ] });
    expect(delta.add).toHaveLength(1);
    expect(delta.add?.[0]).toMatchObject({ npc: '艾琳', source: 'witness' });
  });
  it('传闻必须有散布者与内容', () => {
    const delta = cleanKnows({ rumor: [{ origin: '掌柜', content: '城西当铺换了东家' }, { origin: '', content: 'x' }] });
    expect(delta.rumor).toHaveLength(1);
    expect(delta.rumor?.[0].origin).toBe('掌柜');
  });
  it('交互必须恰好两名具名参与者且有内容', () => {
    const items = cleanInteractions([
      { kind: '交易', npcs: ['甲', '乙'], content: '换了玉牌', fallout: '甲手上多了道伤' },
      { kind: '交易', npcs: ['甲'], content: '独自去了当铺' },
      { kind: '争执', npcs: ['甲', '乙'], content: '' },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].npcs).toEqual(['甲', '乙']);
    expect(items[0].fallout).toBe('甲手上多了道伤');
  });
});

describe('传闻扩散', () => {
  it('每一跳换一句前缀,事实内核不变', () => {
    const a = distortRumor('城西当铺换了东家', 1);
    const b = distortRumor('城西当铺换了东家', 2);
    expect(a).not.toBe(b);
    expect(a).toContain('城西当铺换了东家');
    expect(b).toContain('城西当铺换了东家');
  });
  it('同地点的人按顺序听到,越晚越走样,且不重复', () => {
    const s = state([npc('艾琳', '归雁客栈'), npc('掌柜', '归雁客栈'), npc('路人', '城西')]);
    applyKnows(s, { rumor: [{ origin: '陆家豪', content: '城西当铺换了东家', location: '归雁客栈' }] }, 10, '第三日');
    expect(s.rumors).toHaveLength(1);

    diffuseRumors(s, 11, '第三日');
    const heard = s.knows.map(item => item.npc).sort();
    expect(heard).toEqual(['掌柜', '艾琳']);
    expect(s.knows.every(item => item.source === 'rumor')).toBe(true);
    expect(s.knows[0].fact).not.toBe(s.knows[1].fact);

    diffuseRumors(s, 12, '第三日');
    expect(s.knows).toHaveLength(2); // 已经听过的人不再重复记账
    expect(s.knows.some(item => item.npc === '路人')).toBe(false); // 不同地点听不到
  });
  it('秘密事件只放模糊风声', () => {
    const s = state([npc('艾琳', '密室')]);
    applyKnows(s, { rumor: [{ origin: '甲', content: '他把账本烧了', location: '密室', secret: true }] }, 5, '');
    diffuseRumors(s, 6, '');
    expect(s.knows[0].fact).not.toContain('账本');
    expect(s.knows[0].fact).toContain('密室');
  });
  it('同一角色对同一事实只留一条,后来的覆盖先前', () => {
    const s = state([]);
    applyKnows(s, { add: [{ npc: '艾琳', fact: '钥匙在车里', source: 'heard' }] }, 1, '');
    applyKnows(s, { add: [{ npc: '艾琳', fact: '钥匙在车里', source: 'witness' }] }, 2, '');
    expect(s.knows).toHaveLength(1);
    expect(s.knows[0].source).toBe('witness');
  });
});

describe('知情条目的纠正与删除', () => {
  it('按 k 编号纠正,改完挪到末尾', () => {
    const s = state([]);
    applyKnows(s, { add: [
      { npc: '艾琳', fact: '钥匙在车里', source: 'heard' },
      { npc: '艾琳', fact: '她喜欢雨天', source: 'witness' },
    ] }, 1, '');
    const shown = selectKnowsForSummary(s.knows, ['艾琳']);
    expect(shown).toHaveLength(2);
    const delta = finalizeKnows({ update: [{ id: 'k1', fact: '钥匙其实在抽屉里' }] }, shown, ['艾琳']);
    applyKnows(s, delta, 2, '');
    expect(s.knows.at(-1)?.fact).toBe('钥匙其实在抽屉里');
    expect(s.knows).toHaveLength(2);
  });
  it('按编号删除,不存在的引用直接丢弃', () => {
    const s = state([]);
    applyKnows(s, { add: [{ npc: '艾琳', fact: '钥匙在车里', source: 'heard' }] }, 1, '');
    const shown = selectKnowsForSummary(s.knows, ['艾琳']);
    applyKnows(s, finalizeKnows({ remove: ['k1'] }, shown, ['艾琳']), 2, '');
    expect(s.knows).toHaveLength(0);
    expect(finalizeKnows({ remove: ['k9'] }, shown, ['艾琳']).remove).toBeUndefined();
  });
  it('名册外的获知者被丢弃', () => {
    const delta = finalizeKnows({ add: [{ npc: '不存在的人', fact: '他知道了一切', source: 'witness' }] }, [], ['艾琳']);
    expect(delta.add).toBeUndefined();
  });
  it('纠正后撞成同一句时只留一条', () => {
    const s = state([]);
    applyKnows(s, { add: [
      { npc: '艾琳', fact: '钥匙在车里', source: 'heard' },
      { npc: '艾琳', fact: '钥匙在抽屉里', source: 'witness' },
    ] }, 1, '');
    const shown = selectKnowsForSummary(s.knows, ['艾琳']);
    applyKnows(s, finalizeKnows({ update: [{ id: 'k1', fact: '钥匙在抽屉里' }] }, shown, ['艾琳']), 2, '');
    expect(s.knows).toHaveLength(1);
    expect(s.knows[0].fact).toBe('钥匙在抽屉里');
  });
});

describe('幕后交互与注入格式', () => {
  it('同一对同一件事只记一次', () => {
    const s = { interactions: [] as Parameters<typeof applyInteractions>[0]['interactions'] };
    const item = { id: 'ix1', kind: '交易', npcs: ['甲', '乙'], content: '换了玉牌' };
    applyInteractions(s, [item], 3, '');
    applyInteractions(s, [{ ...item, id: 'ix2' }], 4, '');
    expect(s.interactions).toHaveLength(1);
    expect(s.interactions[0].floor).toBe(3);
  });
  it('只列有记录的人,没记录的人写「暂无记录」', () => {
    const block = formatKnows(['艾琳', '路人'], [
      { id: 'k1', npc: '艾琳', fact: '钥匙在车里', source: 'witness', factKey: 'k1', hops: 0 },
      { id: 'k2', npc: '艾琳', fact: '有人议论当铺', source: 'rumor', factKey: 'k2', hops: 1 },
    ], '陆家豪');
    expect(block).toContain('艾琳');
    expect(block).toContain('钥匙在车里');
    expect(block).toContain('[听闻] 有人议论当铺');
    // 没记录的角色也要出现:这样「没记=不知道」才对他生效
    expect(block).toContain('路人：暂无记录');
    expect(block).toContain('陆家豪');
    expect(formatKnows(['路人'], [])).toContain('暂无记录');
  });
  it('余波痕迹只给与在场者有关的条目', () => {
    const traces = formatInteractionTraces(['艾琳'], [
      { id: 'i1', kind: '交易', npcs: ['甲', '乙'], content: '换了玉牌', fallout: '甲添了伤' },
      { id: 'i2', kind: '争执', npcs: ['艾琳', '掌柜'], content: '在柜台前翻了脸', fallout: '掌柜记恨' },
    ]);
    expect(traces).toContain('在柜台前翻了脸');
    expect(traces).not.toContain('换了玉牌');
  });
});
