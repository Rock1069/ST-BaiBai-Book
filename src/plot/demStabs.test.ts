import { describe, expect, it } from 'vitest';
import { DEM_STABS_DIRECTIVE, DEM_STABS_PLOT_PROMPT, selectedDemStabsPlan } from './demStabs';

describe('DEM × Stab’s 分幕融合', () => {
  it('规划带时间刻度、换幕与到期窗口', () => {
    expect(DEM_STABS_PLOT_PROMPT).toContain('本轮耗时');
    expect(DEM_STABS_PLOT_PROMPT).toContain('每四轮里至少换幕一次');
    expect(DEM_STABS_PLOT_PROMPT).toContain('到期窗口');
    // 时间不能只写在说明段落里，必须落到输出标题上，否则正文拿不到
    expect(DEM_STABS_PLOT_PROMPT).toContain('【场景规划】起点时间');
  });
  it('后台角色只作一句交代且不得越界', () => {
    expect(DEM_STABS_PLOT_PROMPT).toContain('离场一人');
    expect(DEM_STABS_DIRECTIVE).toContain('离场角色只可作隐性铺垫');
  });
  it('正文执行层要求时间成文', () => {
    expect(DEM_STABS_DIRECTIVE).toContain('晚于起始时刻');
    expect(DEM_STABS_DIRECTIVE).toContain('显式交代跳过多久');
  });
  it('候选路线仍被剥离，只留选定规划', () => {
    const text = '【场景规划】客厅，上午\n【候选路线】A 可执行\n【选定情节点】1\n【下一段行动】她起身';
    const trimmed = selectedDemStabsPlan(text);
    expect(trimmed).not.toContain('候选路线');
    expect(trimmed).toContain('【选定情节点】');
    expect(trimmed).toContain('【下一段行动】');
  });
  it('缺少必需标题时不裁剪，避免误伤非本套输出', () => {
    const text = '【场景规划】客厅\n【候选路线】A';
    expect(selectedDemStabsPlan(text)).toBe(text);
  });
});
