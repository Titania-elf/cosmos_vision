import { describe, expect, it } from 'vitest';

import {
  DEFAULT_COMIC_DIRECTION,
  DEFAULT_COMIC_OUTPUT_FORMAT,
  DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE,
  DEFAULT_COMIC_PROMPT_ENTRIES,
  isComicOutputFormatMessage,
  LEGACY_COMIC_PARTICIPANT_MESSAGE_ID,
  LEGACY_DEFAULT_COMIC_DIRECTION,
  PREVIOUS_COMIC_OUTPUT_FORMAT,
  PREVIOUS_SHARED_COMIC_DIRECTION,
} from '@/constants/comic-prompt';
import defaultPresets, {
  DEFAULT_PROMPT_LLM_ASSISTANT_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_JAILBREAK_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_OUTPUT_FORMAT_ID,
  DEFAULT_PROMPT_LLM_PARTICIPANT_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_PRESET_ID,
  DEFAULT_PROMPT_LLM_START_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_SYSTEM_MESSAGE_ID,
} from '@/constants/default-prompt-llm-preset';
import { PROMPT_LLM_PARTICIPANT_TOKEN } from '@/constants/prompt-llm-tokens';
import type { PromptLlmMessage, PromptLlmMessagePresetSettings } from '@/constants/prompt-llm';
import { mergeLegacyComicPromptPresets, migrateComicOutputFormatPresets } from '@/services/comic/preset';
import { getActivePromptLlmPreset, normalizePromptLlmMessagePresets } from '@/services/prompt-llm/message-preset';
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
    expect(builtIn.messages.slice(-DEFAULT_COMIC_PROMPT_ENTRIES.length)).toEqual(DEFAULT_COMIC_PROMPT_ENTRIES);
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

  it('基础会话和漫画条目一起发送，但不绕过原有开关和显式触发条件', async () => {
    const optional = message(DEFAULT_PROMPT_LLM_JAILBREAK_MESSAGE_ID, { enabled: false, content: '可选基础条目' });
    const system = message(DEFAULT_PROMPT_LLM_SYSTEM_MESSAGE_ID, { content: '系统提示词', useInComic: false });
    const shared = preset('shared', [
      message(DEFAULT_PROMPT_LLM_START_MESSAGE_ID, { content: '启动', useInComic: false }),
      optional,
      message(DEFAULT_PROMPT_LLM_ASSISTANT_MESSAGE_ID, { role: 'assistant', content: '任务确认' }),
      system,
      ...DEFAULT_COMIC_PROMPT_ENTRIES,
    ]);
    const runtime = { historyContent: '整楼', participantContent: '', focusParagraphContent: '片段', specialRequestContent: '', comicPageCountContent: '3' };
    const includedIds: string[] = [];
    const track = (entry: PromptLlmMessage) => includedIds.push(entry.id);
    await buildPromptLlmOrderedPrompts(shared, runtime, comicComfyUI, track);
    expect(includedIds).toEqual([
      DEFAULT_PROMPT_LLM_START_MESSAGE_ID,
      DEFAULT_PROMPT_LLM_ASSISTANT_MESSAGE_ID,
      DEFAULT_PROMPT_LLM_SYSTEM_MESSAGE_ID,
      ...DEFAULT_COMIC_PROMPT_ENTRIES.map(entry => entry.id),
    ]);

    optional.enabled = true;
    system.triggerMatchMode = 'all_match';
    system.triggerComicMode = false;
    includedIds.length = 0;
    await buildPromptLlmOrderedPrompts(shared, runtime, comicComfyUI, track);
    expect(includedIds).toContain(optional.id);
    expect(includedIds).not.toContain(system.id);
  });

  it('正文未变的旧启动条目副本不再被旧版自动标记挡住', async () => {
    const original = getActivePromptLlmPreset(defaultPresets).messages.find(entry => entry.id === DEFAULT_PROMPT_LLM_START_MESSAGE_ID)!;
    const copied = { ...original, id: 'copied-start', useInComic: false };
    const runtime = { historyContent: '整楼', participantContent: '', focusParagraphContent: '片段', specialRequestContent: '' };
    const includedIds: string[] = [];
    await buildPromptLlmOrderedPrompts(preset('shared', [copied]), runtime, comicComfyUI, entry => includedIds.push(entry.id));
    expect(includedIds).toEqual([copied.id]);
  });

  it('只把实际发送的漫画格式条目标记为已命中，包括复制和改名的条目', async () => {
    const clonedFormat = { ...DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE, id: 'cloned-format', title: '格式副本', content: '请返回 {{comic_page_count}} 页。' };
    const runtime = { historyContent: '整楼', participantContent: '', focusParagraphContent: '片段', specialRequestContent: '', comicPageCountContent: '3' };
    const included: PromptLlmMessage[] = [];
    const track = (entry: PromptLlmMessage) => included.push(entry);
    await buildPromptLlmOrderedPrompts(preset('shared', [clonedFormat]), runtime, normalComfyUI, track);
    await buildPromptLlmOrderedPrompts(preset('shared', [{ ...clonedFormat, enabled: false }]), runtime, comicComfyUI, track);
    await buildPromptLlmOrderedPrompts(preset('shared', [{ ...clonedFormat, content: ' ' }]), runtime, comicComfyUI, track);
    expect(included).toEqual([]);
    const resolved = await buildPromptLlmOrderedPrompts(preset('shared', [clonedFormat]), runtime, comicComfyUI, track);
    expect(resolved.map(entry => entry.content)).toEqual(['请返回 3 页。']);
    expect(included.some(isComicOutputFormatMessage)).toBe(true);
  });

  it('只更新旧版内置输出格式正文，保留条目的设置和自定义文本', () => {
    const stock = {
      ...DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE,
      id: 'cloned-stock-format',
      title: '我的格式副本',
      enabled: false,
      content: PREVIOUS_COMIC_OUTPUT_FORMAT,
    };
    const custom = { ...stock, id: 'custom-format', content: '我的输出格式' };
    const normalized = normalizePromptLlmMessagePresets(preset('shared', [stock, custom]));
    const messages = getActivePromptLlmPreset(normalized).messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ ...stock, content: DEFAULT_COMIC_OUTPUT_FORMAT });
    expect(messages[0].content).toContain('"four_bottom_wide"');
    expect(messages[1]).toMatchObject(custom);
  });

  it('按顺序补入格式条目，更新未改动的共享分镜正文而不覆盖自定义条目', () => {
    const [direction, , story] = DEFAULT_COMIC_PROMPT_ENTRIES;
    const priorDirection = { ...direction, id: 'cloned-direction', content: PREVIOUS_SHARED_COMIC_DIRECTION };
    const clonedStory = { ...story, id: 'cloned-story' };
    const customized = preset('edited', [
      { ...direction, content: '我的分镜指令' },
      { ...DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE, id: 'edited-format', content: '我的输出格式' },
      story,
    ]);
    const prior = preset('shared', [priorDirection, clonedStory]);
    prior.presets.push(...customized.presets);
    const upgraded = migrateComicOutputFormatPresets(prior);
    expect(upgraded.presets[0].messages).toEqual([
      { ...priorDirection, content: DEFAULT_COMIC_DIRECTION }, DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE, clonedStory,
    ]);
    expect(upgraded.presets[1]).toEqual(customized.presets[0]);
    expect(migrateComicOutputFormatPresets(upgraded)).toEqual(upgraded);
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
    expect(upgraded.presets[0].messages.slice(-DEFAULT_COMIC_PROMPT_ENTRIES.length)).toEqual(DEFAULT_COMIC_PROMPT_ENTRIES);
    const contents = getActivePromptLlmPreset(upgraded).messages;
    expect(contents[0]).toEqual(starter);
    expect(contents[1]).toMatchObject(DEFAULT_COMIC_PROMPT_ENTRIES[0]);
    expect(contents[2]).toEqual(DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE);
    expect(contents[3]).toMatchObject({ ...custom, triggerMatchMode: 'all_match', triggerImageSources: ['comfyui'], triggerComicMode: true });
    expect(getActivePromptLlmPreset(shared).messages).toEqual([starter]);
    expect(mergeLegacyComicPromptPresets(upgraded, legacy)).toEqual(upgraded);
  });
});
