<script setup lang="ts">
import { computed } from 'vue';
import { parsePlotDisplay } from '@/plot/display';

const props = withDefaults(defineProps<{
  text: string;
  floor?: number;
  source?: 'auto' | 'manual';
  initialOpen?: boolean;
}>(), { initialOpen: false });
const display = computed(() => parsePlotDisplay(props.text));
/** 收起态只留一行时空提示，放不下就退到地点。 */
const when = computed(() => [display.value.day, display.value.time].filter(Boolean).join(' · ') || display.value.place);
const facts = computed(() => [
  display.value.place ? { label: '场景', value: display.value.place } : null,
  display.value.weather ? { label: '天气', value: display.value.weather } : null,
  display.value.present ? { label: '在场', value: display.value.present } : null,
].filter((item): item is { label: string; value: string } => !!item));
</script>

<template>
  <details class="plot-card" :open="initialOpen">
    <summary class="plot-card-head">
      <span class="plot-card-bar" aria-hidden="true"></span>
      <span class="plot-card-main">
        <span class="plot-card-top">
          <strong>剧情推演</strong>
          <span v-if="when" class="plot-card-when">{{ when }}</span>
        </span>
        <span class="plot-card-preview">{{ display.preview }}</span>
      </span>
      <span class="plot-card-tail">
        <span v-if="floor !== undefined">#{{ floor }}</span>
        <span v-if="source">{{ source === 'auto' ? '自动' : '手动' }}</span>
        <span class="plot-card-caret" aria-hidden="true"></span>
      </span>
    </summary>

    <div class="plot-card-body">
      <p class="plot-card-note">正文生成前的推演建议，尚未发生。</p>
      <p v-if="facts.length" class="plot-card-facts">
        <span v-for="fact in facts" :key="fact.label"><em>{{ fact.label }}</em>{{ fact.value }}</span>
      </p>
      <p v-if="display.recallIds.length" class="plot-card-facts">
        <span><em>记忆</em>{{ display.recallIds.join(' · ') }}</span>
      </p>
      <div class="plot-card-sections">
        <section v-for="(section, index) in display.sections" :key="`${section.title}-${index}`" class="plot-card-sec" :class="`is-${section.kind}`">
          <h4>{{ section.title }}</h4>
          <p>{{ section.body }}</p>
        </section>
      </div>
    </div>
  </details>
</template>

<style scoped>
.plot-card { width: 100%; min-width: 0; overflow: hidden; border: 1px solid var(--bbs-line); border-radius: var(--bbs-radius); background: var(--bbs-surface); color: var(--bbs-ink); }
.plot-card-head { display: flex; align-items: flex-start; gap: 9px; padding: 10px 12px; cursor: pointer; list-style: none; }
.plot-card-head::-webkit-details-marker { display: none; }
.plot-card-head:focus-visible { outline: 2px solid var(--bbs-accent); outline-offset: -2px; }
/* 左侧竖线代替图标与渐变，收起时也能认出这是推演卡。 */
.plot-card-bar { flex: 0 0 auto; width: 3px; align-self: stretch; border-radius: 2px; background: var(--bbs-accent); opacity: .5; }
.plot-card-main { display: grid; gap: 2px; flex: 1; min-width: 0; }
.plot-card-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.plot-card-top strong { flex: 0 0 auto; font-size: 12.5px; font-weight: 600; }
.plot-card-when { overflow: hidden; min-width: 0; color: var(--bbs-ink-muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.plot-card-preview { overflow: hidden; min-width: 0; color: var(--bbs-ink-muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.plot-card-tail { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; padding-top: 1px; color: var(--bbs-ink-muted); font-size: 10px; }
.plot-card-caret { width: 6px; height: 6px; margin-left: 2px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg); transition: transform .18s ease; }
.plot-card[open] .plot-card-caret { transform: rotate(-135deg); }
.plot-card-body { display: grid; gap: 12px; min-width: 0; padding: 2px 12px 12px; }
.plot-card-note { margin: 0; color: var(--bbs-ink-muted); font-size: 10.5px; }
.plot-card-facts { display: flex; flex-wrap: wrap; gap: 3px 14px; min-width: 0; margin: 0; color: var(--bbs-ink-soft); font-size: 11px; overflow-wrap: anywhere; }
.plot-card-facts span { min-width: 0; }
.plot-card-facts em { margin-right: 5px; color: var(--bbs-ink-muted); font-style: normal; }
.plot-card-sections { display: grid; gap: 10px; }
.plot-card-sec h4 { margin: 0 0 3px; color: var(--bbs-ink-soft); font-size: 11.5px; font-weight: 600; }
.plot-card-sec p { margin: 0; color: var(--bbs-ink); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }
.plot-card-sec.is-focus { margin-left: -1px; padding-left: 9px; border-left: 2px solid var(--bbs-accent); }
.plot-card-sec.is-focus h4 { color: var(--bbs-accent); }
@media (max-width: 520px) {
  .plot-card-head { gap: 8px; padding: 9px 10px; }
  .plot-card-body { padding: 2px 10px 10px; }
}
</style>
