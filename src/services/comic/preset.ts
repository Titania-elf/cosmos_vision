import {
  COMIC_DIRECTION_MESSAGE_ID,
  COMIC_STORY_MESSAGE_ID,
  DEFAULT_COMIC_PROMPT_ENTRIES,
  LEGACY_COMIC_PARTICIPANT_MESSAGE_ID,
  LEGACY_DEFAULT_COMIC_DIRECTION,
  withComicPromptConditions,
} from '@/constants/comic-prompt';
import { DEFAULT_PROMPT_LLM_PRESET_ID } from '@/constants/default-prompt-llm-preset';
import { PROMPT_LLM_PARTICIPANT_TOKEN } from '@/constants/prompt-llm-tokens';
import type { PromptLlmMessage, PromptLlmMessagePresetSettings } from '@/constants/prompt-llm';

/** 升级旧设置或显式导入旧漫画包：更新内置默认项，保留用户的已选预设与自定义条目。 */
export function mergeLegacyComicPromptPresets(
  shared: PromptLlmMessagePresetSettings,
  legacy?: PromptLlmMessagePresetSettings,
  replaceLegacyEntries = false,
): PromptLlmMessagePresetSettings {
  const activeId = shared.presets.find(preset => preset.id === shared.activePresetId)?.id ?? shared.presets[0]?.id;
  const legacyPreset = legacy
    ? legacy.presets.find(preset => preset.id === legacy.activePresetId) ?? legacy.presets[0]
    : undefined;
  const migrated = legacyPreset?.messages.filter(message => !isLegacyDefaultComicParticipant(message)).map(migrateLegacyMessage) ?? [];
  return {
    ...shared,
    presets: shared.presets.map(preset => {
      const messages = new Map(preset.messages.map(message => [message.id, message]));
      if (preset.id === activeId) {
        for (const message of migrated) {
          if (replaceLegacyEntries || !messages.has(message.id)) messages.set(message.id, message);
        }
      }
      if (preset.id === DEFAULT_PROMPT_LLM_PRESET_ID) {
        for (const message of DEFAULT_COMIC_PROMPT_ENTRIES) {
          if (!messages.has(message.id)) messages.set(message.id, _.cloneDeep(message));
        }
      }
      return { ...preset, messages: [...messages.values()] };
    }),
  };
}

function migrateLegacyMessage(message: PromptLlmMessage): PromptLlmMessage {
  const defaults = DEFAULT_COMIC_PROMPT_ENTRIES.find(entry => {
    if (message.reference || message.role !== entry.role) return false;
    if (entry.id === COMIC_DIRECTION_MESSAGE_ID) return message.content.trim() === LEGACY_DEFAULT_COMIC_DIRECTION;
    return entry.id === COMIC_STORY_MESSAGE_ID && message.content.trim() === entry.content;
  });
  return withComicPromptConditions(defaults ? { ...message, id: defaults.id, content: defaults.content } : message);
}

function isLegacyDefaultComicParticipant(message: PromptLlmMessage): boolean {
  return message.id === LEGACY_COMIC_PARTICIPANT_MESSAGE_ID
    && message.title === '人物外观参考'
    && message.role === 'system'
    && message.content.trim() === PROMPT_LLM_PARTICIPANT_TOKEN
    && !message.reference
    && message.enabled !== false
    && (message.triggerMatchMode === undefined || message.triggerMatchMode === 'always')
    && !message.triggerKeywordGroups?.length
    && !message.triggerModels?.length
    && !message.triggerImageSources?.length;
}
