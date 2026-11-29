import {
  COMIC_DIRECTION_MESSAGE_ID,
  COMIC_STORY_MESSAGE_ID,
  DEFAULT_COMIC_DIRECTION,
  DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE,
  DEFAULT_COMIC_PROMPT_ENTRIES,
  DEFAULT_COMIC_STORY,
  isComicOutputFormatMessage,
  LEGACY_COMIC_PARTICIPANT_MESSAGE_ID,
  LEGACY_DEFAULT_COMIC_DIRECTION,
  PREVIOUS_SHARED_COMIC_DIRECTION,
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
  return migrateComicOutputFormatPresets({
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
          if (!isComicOutputFormatMessage(message) && !messages.has(message.id)) messages.set(message.id, _.cloneDeep(message));
        }
      }
      return { ...preset, messages: [...messages.values()] };
    }),
  });
}

/** 只更新旧内置正文，在有漫画条目的旧预设中补入可编辑的输出格式。 */
export function migrateComicOutputFormatPresets(shared: PromptLlmMessagePresetSettings): PromptLlmMessagePresetSettings {
  return {
    ...shared,
    presets: shared.presets.map(preset => {
      const messages = preset.messages.map(message => isStockComicDirection(message) && message.content !== DEFAULT_COMIC_DIRECTION
        ? { ...message, content: DEFAULT_COMIC_DIRECTION }
        : message,
      );
      if (messages.some(isComicOutputFormatMessage)) return { ...preset, messages };
      const directionIndex = messages.findIndex(message => message.id === COMIC_DIRECTION_MESSAGE_ID || isStockComicDirection(message));
      const storyIndex = messages.findIndex(message => message.id === COMIC_STORY_MESSAGE_ID || isStockComicStory(message));
      if (preset.id !== DEFAULT_PROMPT_LLM_PRESET_ID && directionIndex < 0 && storyIndex < 0) return { ...preset, messages };
      const insertionIndex = storyIndex >= 0 ? storyIndex : directionIndex >= 0 ? directionIndex + 1 : messages.length;
      messages.splice(insertionIndex, 0, _.cloneDeep(DEFAULT_COMIC_OUTPUT_FORMAT_MESSAGE));
      return { ...preset, messages };
    }),
  };
}

function migrateLegacyMessage(message: PromptLlmMessage): PromptLlmMessage {
  if (isStockComicDirection(message)) {
    return withComicPromptConditions({ ...message, id: COMIC_DIRECTION_MESSAGE_ID, content: DEFAULT_COMIC_DIRECTION });
  }
  if (isStockComicStory(message)) return withComicPromptConditions({ ...message, id: COMIC_STORY_MESSAGE_ID });
  return withComicPromptConditions(message);
}

function isStockComicDirection(message: PromptLlmMessage): boolean {
  if (message.reference || message.role !== 'system') return false;
  const content = message.content.trim();
  return content === LEGACY_DEFAULT_COMIC_DIRECTION || content === PREVIOUS_SHARED_COMIC_DIRECTION || content === DEFAULT_COMIC_DIRECTION;
}

function isStockComicStory(message: PromptLlmMessage): boolean {
  return !message.reference && message.role === 'user' && message.content.trim() === DEFAULT_COMIC_STORY;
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
