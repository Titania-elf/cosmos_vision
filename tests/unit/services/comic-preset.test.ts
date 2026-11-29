import { describe, expect, it } from 'vitest';

import { DEFAULT_COMIC_PROMPT_PRESETS, LEGACY_COMIC_PARTICIPANT_MESSAGE_ID } from '@/constants/comic';
import defaultIllustrationPresets, {
  DEFAULT_PROMPT_LLM_COMFYUI_RULES_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_OUTPUT_FORMAT_ID,
  DEFAULT_PROMPT_LLM_PARTICIPANT_MESSAGE_ID,
  DEFAULT_PROMPT_LLM_SYSTEM_MESSAGE_ID,
} from '@/constants/default-prompt-llm-preset';
import { PROMPT_LLM_PARTICIPANT_TOKEN } from '@/constants/prompt-llm-tokens';
import type { PromptLlmMessage, PromptLlmMessagePresetSettings } from '@/constants/prompt-llm';
import { composeComicPromptPresets, removeLegacyDefaultComicParticipant } from '@/services/comic/preset';
import { getActivePromptLlmPreset } from '@/services/prompt-llm/message-preset';

function message(id: string, fields: Partial<PromptLlmMessage> = {}): PromptLlmMessage {
  return { id, title: id, role: 'system', content: id, ...fields };
}

function preset(id: string, messages: PromptLlmMessage[]): PromptLlmMessagePresetSettings {
  return { activePresetId: id, presets: [{ id, name: id, messages }] };
}

function compose(base: PromptLlmMessagePresetSettings, additions = DEFAULT_COMIC_PROMPT_PRESETS): PromptLlmMessage[] {
  return getActivePromptLlmPreset(composeComicPromptPresets(base, additions)).messages;
}

describe('漫画预设继承', () => {
  it('按顺序继承当前激活的选段条目，再追加漫画条目，不修改任一预设', () => {
    const shared = message('人物资料');
    const reference = message('worldbook_entry-example', { reference: { worldbookName: '设置', entryUid: 1 } });
    const selectionOnly = message('仅选段', { useInComic: false });
    const extra = message('漫画输出');
    const base = { ...preset('选中', [shared, reference, selectionOnly]) };
    base.presets.unshift(...preset('未选中', [message('旧条目')]).presets);
    const additions = preset('追加', [extra]);
    expect(compose(base, additions)).toEqual([shared, reference, extra]);
    expect(getActivePromptLlmPreset(base).messages).toEqual([shared, reference, selectionOnly]);
    expect(getActivePromptLlmPreset(additions).messages).toEqual([extra]);
  });

  it('内置人物条目可继承；单图系统、Tag 语法和格式条目默认跳过，包括旧克隆', () => {
    const defaults = getActivePromptLlmPreset(defaultIllustrationPresets);
    const legacyClone = { ...defaults.messages.find(entry => entry.id === DEFAULT_PROMPT_LLM_OUTPUT_FORMAT_ID)!, id: 'old-clone' };
    const base = preset('默认衍生', [...defaults.messages, legacyClone]);
    const ids = compose(base).map(entry => entry.id);
    expect(ids).toContain(DEFAULT_PROMPT_LLM_PARTICIPANT_MESSAGE_ID);
    for (const id of [DEFAULT_PROMPT_LLM_SYSTEM_MESSAGE_ID, DEFAULT_PROMPT_LLM_COMFYUI_RULES_MESSAGE_ID, DEFAULT_PROMPT_LLM_OUTPUT_FORMAT_ID, 'old-clone']) {
      expect(ids).not.toContain(id);
    }
  });

  it('只清除旧版未编辑的人物重复项，保留已自定义的漫画条目', () => {
    const legacy = message(LEGACY_COMIC_PARTICIPANT_MESSAGE_ID, { title: '人物外观参考', content: PROMPT_LLM_PARTICIPANT_TOKEN });
    const customized = { ...legacy, content: `画风参考：\n${PROMPT_LLM_PARTICIPANT_TOKEN}` };
    const old = { ...preset('旧预设', [legacy]), presets: [...preset('旧预设', [legacy]).presets, ...preset('已自定义', [customized]).presets] };
    const migrated = removeLegacyDefaultComicParticipant(old);
    expect(migrated.presets[0].messages).toEqual([]);
    expect(migrated.presets[1].messages).toEqual([customized]);
    expect(old.presets[0].messages).toEqual([legacy]);
  });
});
