import { isPromptLlmMessageSharedWithComic, LEGACY_COMIC_PARTICIPANT_MESSAGE_ID } from '@/constants/comic';
import { PROMPT_LLM_PARTICIPANT_TOKEN } from '@/constants/prompt-llm-tokens';
import type { PromptLlmMessage, PromptLlmMessagePresetSettings } from '@/constants/prompt-llm';
import { getActivePromptLlmPreset } from '@/services/prompt-llm/message-preset';

/** 仅合成本次请求，不向任何一套预设写入条目。 */
export function composeComicPromptPresets(
  illustration: PromptLlmMessagePresetSettings,
  comicAdditions: PromptLlmMessagePresetSettings,
): PromptLlmMessagePresetSettings {
  const base = getActivePromptLlmPreset(illustration);
  const additions = getActivePromptLlmPreset(comicAdditions);
  return {
    activePresetId: additions.id,
    presets: [{
      ...additions,
      messages: [
        ...base.messages.filter(isPromptLlmMessageSharedWithComic),
        ...additions.messages.filter(message => !isLegacyDefaultComicParticipant(message)),
      ],
    }],
  };
}

/** 旧漫画默认条目由选段预设继承；保留用户改过内容、来源或触发条件的版本。 */
export function removeLegacyDefaultComicParticipant(
  settings: PromptLlmMessagePresetSettings,
): PromptLlmMessagePresetSettings {
  return {
    ...settings,
    presets: settings.presets.map(preset => ({
      ...preset,
      messages: preset.messages.filter(message => !isLegacyDefaultComicParticipant(message)),
    })),
  };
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
