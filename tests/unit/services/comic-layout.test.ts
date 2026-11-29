import { describe, expect, it } from 'vitest';

import { isComicPageCount } from '@/constants/comic';
import { compileComicPrompts, parseComicPlan } from '@/services/comic/layout';
import { MOSS_NATIVE_LAYOUT_COORD_SPACE } from '@/services/comfyui/moss-layout';

const canvas = { width: 1024, height: 1536 };
const story = '林走到门边说：「别急，\n等我！」门后的灯亮了。';
const firstPanel = {
  scene: 'Lin reaches for the door.',
  cast: [{ id: 'lin', state: 'Yellow raincoat' }],
  lettering: [{ kind: 'speech', speaker: 'lin', text: '别急，\n等我！' }],
};
const lamp = { scene: 'The lamp beyond the door lights up.', cast: [], lettering: [] };
const plan = {
  characters: [{ id: 'lin', appearance: 'Short black hair' }],
  pages: [{ panels: [firstPanel] }, { panels: [firstPanel, lamp] }],
};

function wrappedPlan(value: unknown = plan): string {
  return `<think>discard this</think><output>${JSON.stringify(value)}</output>`;
}

describe('漫画规划和 MOSS Layout', () => {
  it.each([0, -1, 6, 1.5, '3', null, undefined])('拒绝非法张数 %s', value => {
    expect(isComicPageCount(value)).toBe(false);
  });

  it('允许 1 到 5 页，但返回页数必须与请求相同', () => {
    expect([1, 2, 3, 4, 5].every(isComicPageCount)).toBe(true);
    expect(() => parseComicPlan(wrappedPlan(), story, 1)).toThrow('实际返回 2 页');
  });

  it('逐页编译出可独立发送的 JSON，保留原文和同一角色外观', () => {
    const prompts = compileComicPrompts(parseComicPlan(wrappedPlan(), story, 2), { layoutMode: 'absolute', canvas });
    const [single, multi] = prompts.map(prompt => JSON.parse(prompt));
    expect(single).toMatchObject({
      summary: { canvas: 'single' }, bbox_format: 'yxyx', bbox_coord_space: 'abs_centralized',
    });
    expect(single.items[0].bbox).toEqual([-756, -500, 756, 500]);
    expect(single.items[1]).toMatchObject({ label: 'text', text: '别急，\n等我！' });
    expect(multi.summary.canvas).toBe('multi_panel');
    expect(multi.items[0].caption).toContain('Short black hair');
    expect(multi.items[2].caption).toContain('Bottom wide panel');
    expect(prompts.every(prompt => !prompt.includes('<output>'))).toBe(true);
  });

  it('原生布局无需知道实际像素尺寸，先编译出画布相对坐标', () => {
    const [first] = compileComicPrompts(parseComicPlan(wrappedPlan(), story, 2), { layoutMode: 'native' });
    const page = JSON.parse(first);
    expect(page.bbox_coord_space).toBe(MOSS_NATIVE_LAYOUT_COORD_SPACE);
    expect(page.items[0].bbox).toEqual([12, 12, 988, 988]);
    expect(page.items[1].text).toBe('别急，\n等我！');
  });

  it('没有可用画布时，仍能编译保留分格、人物和原文的自然语言提示词', () => {
    const prompts = compileComicPrompts(parseComicPlan(wrappedPlan(), story, 2), { layoutMode: 'caption' });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Bottom wide panel: The lamp beyond the door lights up.');
    expect(prompts[1]).toContain('Short black hair');
    expect(prompts[1]).toContain(JSON.stringify('别急，\n等我！'));
    expect(prompts[1]).not.toContain('bbox_coord_space');
  });

  it('忽略旧回复里的 style，排版说明不再拼入画风', () => {
    const parsed = parseComicPlan(wrappedPlan({ ...plan, style: 'Legacy style marker' }), story, 2);
    expect(parsed).not.toHaveProperty('style');
    const [first] = compileComicPrompts(parsed, { layoutMode: 'native' });
    const [caption] = compileComicPrompts(parsed, { layoutMode: 'caption' });
    expect(JSON.parse(first).summary.caption).toMatch(/^One complete comic page/);
    expect(caption).not.toContain('Legacy style marker');
  });

  it('任意一页不符合原文时，整批不出提示词', () => {
    const badPanel = { ...firstPanel, lettering: [{ kind: 'speech', speaker: 'lin', text: '别跑！' }] };
    const bad = { ...plan, pages: [{ panels: [firstPanel] }, { panels: [badPanel] }] };
    expect(() => parseComicPlan(wrappedPlan(bad), story, 2)).toThrow('第 2 页包含不在原回复中的文字');
  });
});
