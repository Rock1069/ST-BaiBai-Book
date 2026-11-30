<script setup lang="ts">
import { computed } from 'vue';
import { derivedMeta, memory } from '@/memory/store';
import type { KnowSource } from '@/memory/types';

/** 知情账本查看器：谁知道了什么、谁把什么传出去、谁和谁在剧情外产生过余波。 */
const SRC_LABEL: Record<KnowSource, string> = { witness: '已知', heard: '被告知', rumor: '听闻', self: '自己说出' };

const counts = computed(() => {
  void derivedMeta.rev;
  return { knows: memory.knows.length, rumors: memory.rumors.length, interactions: memory.interactions.length };
});

const bySource = computed(() => {
  const out: Record<KnowSource, number> = { witness: 0, heard: 0, rumor: 0, self: 0 };
  for (const item of memory.knows) out[item.source] += 1;
  return out;
});

/** 按角色分组：记录多的排前面，同组内新的在前。 */
const grouped = computed(() => {
  const map = new Map<string, typeof memory.knows>();
  for (const item of memory.knows) {
    const list = map.get(item.npc);
    if (list) list.push(item);
    else map.set(item.npc, [item]);
  }
  return [...map.entries()]
    .map(([name, items]) => ({ name, items: [...items].reverse() }))
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'zh'));
});

const rumorChains = computed(() => [...memory.rumors].reverse());
const traces = computed(() => [...memory.interactions].reverse().slice(0, 6));
const empty = computed(() => !counts.value.knows && !counts.value.rumors && !counts.value.interactions);
</script>

<template>
  <details class="know-panel">
    <summary class="know-head">
      <span class="know-title">知情账本</span>
      <span class="know-counts">{{ counts.knows }} 条知情 · {{ counts.rumors }} 条传闻 · {{ counts.interactions }} 次幕后交互</span>
    </summary>

    <p v-if="empty" class="know-empty">还没有记录。完成逐楼摘要后，正文里发生过的获知、散布与幕后交互会出现在这里；没有记录不等于某人明确不知道。</p>

    <template v-else>
      <p class="know-overview">
        <span>已知 <b>{{ bySource.witness }}</b></span>
        <span>被告知 <b>{{ bySource.heard }}</b></span>
        <span>听闻 <b>{{ bySource.rumor }}</b></span>
        <span>自己说出 <b>{{ bySource.self }}</b></span>
      </p>

      <details v-if="rumorChains.length" class="know-block">
        <summary>传闻传播链（{{ rumorChains.length }}）</summary>
        <ul class="know-list">
          <li v-for="rumor in rumorChains" :key="rumor.id" class="know-item">
            <p class="know-fact">{{ rumor.content }}</p>
            <p class="know-meta">
              散布：{{ rumor.origin }}<template v-if="rumor.location"> · {{ rumor.location }}</template>
              · 已传 {{ Math.max(0, rumor.heardBy.length - 1) }} 手
              <span v-if="rumor.secret" class="know-tag">秘密</span>
            </p>
            <p v-if="rumor.heardBy.length > 1" class="know-meta">听过：{{ rumor.heardBy.filter(name => name !== rumor.origin).join('、') }}</p>
          </li>
        </ul>
      </details>

      <details v-if="traces.length" class="know-block">
        <summary>幕后交互（{{ counts.interactions }}）</summary>
        <ul class="know-list">
          <li v-for="trace in traces" :key="trace.id" class="know-item">
            <p class="know-fact">{{ trace.npcs.join(' 与 ') }}：{{ trace.content }}</p>
            <p class="know-meta">
              {{ trace.kind }}<template v-if="trace.floor !== undefined && trace.floor >= 0"> · 第 {{ trace.floor }} 楼</template><template v-if="trace.time"> · {{ trace.time }}</template><template v-if="trace.location"> · {{ trace.location }}</template>
            </p>
            <p v-if="trace.fallout" class="know-fallout">余波：{{ trace.fallout }}</p>
          </li>
        </ul>
      </details>

      <details class="know-block">
        <summary>按角色（{{ grouped.length }} 人）</summary>
        <div v-for="group in grouped" :key="group.name" class="know-actor">
          <p class="know-actor-head">{{ group.name }}<small>{{ group.items.length }}</small></p>
          <ul class="know-list">
            <li v-for="item in group.items" :key="item.id" class="know-line">
              <span class="know-tag">{{ SRC_LABEL[item.source] }}</span>
              <span class="know-text">{{ item.fact }}</span>
              <small v-if="item.floor !== undefined && item.floor >= 0" class="know-when">第 {{ item.floor }} 楼<template v-if="item.time"> · {{ item.time }}</template></small>
            </li>
          </ul>
        </div>
      </details>
    </template>
  </details>
</template>

<style scoped>
.know-panel { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--bbs-line); }
.know-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; cursor: pointer; }
.know-title { color: var(--bbs-ink); font-size: 13px; font-weight: 600; }
.know-counts { color: var(--bbs-ink-muted); font-size: 11px; }
.know-empty { margin: 8px 0 0; color: var(--bbs-ink-muted); font-size: 12px; line-height: 1.6; }
.know-overview { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 8px 0 0; color: var(--bbs-ink-soft); font-size: 12px; }
.know-overview b { color: var(--bbs-ink); font-weight: 600; }
.know-block { margin-top: 10px; }
.know-block > summary { color: var(--bbs-ink-soft); font-size: 12px; cursor: pointer; }
.know-list { display: grid; gap: 6px; margin: 6px 0 0; padding: 0; list-style: none; }
.know-item { padding: 7px 9px; border-radius: var(--bbs-radius-sm); background: var(--bbs-surface-2); }
.know-fact { margin: 0; color: var(--bbs-ink); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.know-meta { margin: 3px 0 0; color: var(--bbs-ink-muted); font-size: 11px; }
.know-fallout { margin: 3px 0 0; color: var(--bbs-ink-soft); font-size: 11px; }
.know-tag { display: inline-block; margin-right: 5px; padding: 1px 5px; border-radius: 4px; background: var(--bbs-accent-soft); color: var(--bbs-accent); font-size: 10px; }
.know-actor { margin-top: 8px; }
.know-actor-head { display: flex; align-items: baseline; gap: 6px; margin: 0; color: var(--bbs-ink); font-size: 12px; font-weight: 600; }
.know-actor-head small { color: var(--bbs-ink-muted); font-weight: 400; }
.know-line { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: baseline; gap: 4px 6px; padding: 4px 0; border-bottom: 1px solid var(--bbs-line); }
.know-line:last-child { border-bottom: 0; }
.know-text { color: var(--bbs-ink); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.know-when { grid-column: 2; color: var(--bbs-ink-muted); font-size: 10px; }
</style>
