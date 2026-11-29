import { describe, expect, it } from 'vitest';

import { DEFAULT_COMIC_PROMPT_ENTRIES, LEGACY_COMIC_PARTICIPANT_MESSAGE_ID, LEGACY_DEFAULT_COMIC_DIRECTION } from '@/constants/comic-prompt';
import defaultPresets, {
  DEFAULT_PROMPT_LLM_OUTPUT_FORMAT_ID,
  DEFAULT_PROMPT_LLM_PARTICIPANT_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_PRESET_ID,
} from '@/constants/default-prompt-llm-preset';
import { PROMPT_LLM_PARTICIPANT_TOKEN } from '@/constants/prompt-llm-tokens';
import type { PromptLlmMessage, PromptLlmMessagePresetSettings } from '@/constants/prompt-llm';
import { mergeLegacyComicPromptPresets } from '@/services/comic/preset';
import { getActivePromptLlmPreset } from '@/services/prompt-llm/message-preset';
import { shouldSendPromptLlmMessage } from '@/services/prompt-llm/message-trigger';
import { buildPromptLlmOrderedPrompts } from '@/services/prompt-llm/runtime-request';

function message(id: string, fields: Partial<PromptLlmMessage> = {}): PromptLlmMessage {
  return { id, title: id, role: 'system', content: id, ...fields };
}

function preset(id: string, messages: PromptLlmMessage[]): PromptLlmMessagePresetSettings {
  return { activePresetId: id, presets: [{ id, name: id, messages }] };
}

const normalComfyUI = { imageSource: 'comfyui' as const, historyContent: '', modelIds: [] };
const comicComfyUI = { ...normalComfyUI, comicMode: true };

describe('共享预设的漫画条目', () => {
  it('默认漫画条目置于末尾，只有生图源和请求模式都命中时发送', () => {
    const builtIn = getActivePromptLlmPreset(defaultPresets);
    expect(builtIn.messages.slice(-2)).toEqual(DEFAULT_COMIC_PROMPT_ENTRIES);
    for (const entry of DEFAULT_COMIC_PROMPT_ENTRIES) {
      expect(entry.triggerMatchMode).toBe('all_match');
      expect(shouldSendPromptLlmMessage(entry, comicComfyUI)).toBe(true);
      expect(shouldSendPromptLlmMessage(entry, normalComfyUI)).toBe(false);
      expect(shouldSendPromptLlmMessage(entry, { ...comicComfyUI, imageSource: 'novelai' })).toBe(false);
    }
  });

  it('漫画条件关闭时能匹配普通请求，包括没有显式模式值的旧请求', () => {
    const entry = message('ordinary', { triggerMatchMode: 'all_match', triggerComicMode: false });
    expect(shouldSendPromptLlmMessage(entry, normalComfyUI)).toBe(true);
    expect(shouldSendPromptLlmMessage(entry, comicComfyUI)).toBe(false);
  });

  it('同一个预设的共用条目照常发送，漫画和旧单图的输出规则互不混入', async () => {
    const direction = DEFAULT_COMIC_PROMPT_ENTRIES[0];
    const shared = preset('shared', [
      message(DEFAULT_PROMPT_LLM_PARTICIPANT_MESSAGE_ID, { content: PROMPT_LLM_PARTICIPANT_TOKEN }),
      message(DEFAULT_PROMPT_LLM_OUTPUT_FORMAT_ID, { content: '单图格式' }),
      direction,
    ]);
    const runtime = { historyContent: '整楼', participantContent: '人物参考', focusParagraphContent: '片段', specialRequestContent: '' };
    expect((await buildPromptLlmOrderedPrompts(shared, runtime, normalComfyUI)).map(item => item.content)).toEqual(['人物参考', '单图格式']);
    expect((await buildPromptLlmOrderedPrompts(shared, runtime, comicComfyUI)).map(item => item.content)).toEqual(['人物参考', direction.content]);
  });

  it('迁移旧预设时不切换共享激活项，更新未改动的分镜文字并保留自定义条目', () => {
    const starter = message('common-reference');
    const shared = preset('当前选中', [starter]);
    shared.presets.unshift(...preset(DEFAULT_PROMPT_LLM_PRESET_ID, [message('默认条目')]).presets);
    const legacyDirection = { ...DEFAULT_COMIC_PROMPT_ENTRIES[0], id: 'legacy-clone', content: LEGACY_DEFAULT_COMIC_DIRECTION };
    const legacyParticipants = message(LEGACY_COMIC_PARTICIPANT_MESSAGE_ID, { title: '人物外观参考', content: PROMPT_LLM_PARTICIPANT_TOKEN });
    const custom = message('extra', { content: '保留自定义镜头规则', enabled: false });
    const legacy = preset('旧漫画预设', [legacyDirection, legacyParticipants, custom]);
    const upgraded = mergeLegacyComicPromptPresets(shared, legacy);
    expect(upgraded.activePresetId).toBe(shared.activePresetId);
    expect(upgraded.presets[0].messages.slice(-2)).toEqual(DEFAULT_COMIC_PROMPT_ENTRIES);
    const contents = getActivePromptLlmPreset(upgraded).messages;
    expect(contents[0]).toEqual(starter);
    expect(contents[1]).toMatchObject(DEFAULT_COMIC_PROMPT_ENTRIES[0]);
    expect(contents[2]).toMatchObject({ ...custom, triggerMatchMode: 'all_match', triggerImageSources: ['comfyui'], triggerComicMode: true });
    expect(getActivePromptLlmPreset(shared).messages).toEqual([starter]);
    expect(mergeLegacyComicPromptPresets(upgraded, legacy)).toEqual(upgraded);
  });
});
