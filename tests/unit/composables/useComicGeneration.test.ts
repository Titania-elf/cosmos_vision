import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '@/constants/default-settings';
import { useComicGeneration } from '@/composables/useComicGeneration';
import type { ComicPlan } from '@/services/comic/layout';
import type { ComicReply } from '@/services/comic/reply';

const mocks = vi.hoisted(() => ({
  requestPlan: vi.fn(),
  resolveWorkflow: vi.fn(),
  generatePage: vi.fn(),
}));
vi.mock('@/services/comic/planning', () => ({ requestComicPlan: mocks.requestPlan }));
vi.mock('@/services/comic/workflow', () => ({
  resolveComicWorkflow: mocks.resolveWorkflow,
  generateComicPage: mocks.generatePage,
}));
vi.mock('@/services/comic/reply', () => ({ comicReplyKey: () => 'reply', isComicReplyAvailable: () => true }));
vi.mock('@/services/comic/storage', () => ({
  saveComicBatch: vi.fn(),
  uploadComicPage: vi.fn(async () => 'user/files/cv-comic-test-1.png'),
}));

describe('漫画出图顺序', () => {
  it('先发 LLM 请求，工作流未就绪也保留分镜；继续生图不重发 LLM', async () => {
    const reply: ComicReply = {
      scope: { kind: 'character', avatar: 'test.png', chatId: 'test' },
      mesId: 2,
      swipeId: 0,
      fingerprint: 'old-story',
    };
    const plan: ComicPlan = {
      style: 'Ink drawing',
      characters: [],
      pages: [{ panels: [{ scene: 'A lamp lit at dusk.', cast: [], lettering: [] }] }],
    };
    let finishPlan!: (value: ComicPlan) => void;
    mocks.requestPlan.mockReturnValueOnce(new Promise<ComicPlan>(resolve => { finishPlan = resolve; }));
    mocks.resolveWorkflow.mockImplementationOnce(() => { throw new Error('未绑定 MOSS 工作流'); });

    let generation!: ReturnType<typeof useComicGeneration>;
    const wrapper = mount(defineComponent({
      setup() {
        generation = useComicGeneration({ ...DEFAULT_SETTINGS, enabled: true, comic: { ...DEFAULT_SETTINGS.comic, enabled: true } }, vi.fn());
        return () => null;
      },
    }));
    try {
      const start = generation.start(reply, '一盏灯亮了。', 1);
      expect(mocks.requestPlan).toHaveBeenCalledOnce();
      expect(mocks.resolveWorkflow).not.toHaveBeenCalled();
      finishPlan(plan);
      await start;
      expect(mocks.resolveWorkflow).toHaveBeenCalledOnce();
      expect(generation.jobs.get('reply')).toMatchObject({ plan, phase: 'failed' });

      const ready = { comfyui: DEFAULT_SETTINGS.comfyui, layoutMode: 'caption' as const };
      mocks.resolveWorkflow.mockReturnValueOnce(ready);
      mocks.generatePage.mockResolvedValueOnce(new Blob(['page']));
      await generation.resume(reply);
      expect(mocks.requestPlan).toHaveBeenCalledOnce();
      expect(mocks.generatePage).toHaveBeenCalledWith(ready, expect.stringContaining('A lamp lit at dusk.'));
      expect(generation.jobs.has('reply')).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
});
