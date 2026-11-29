import defaultPromptLlmPresetSettings, {
  ILLUSTRATION_ONLY_DEFAULT_PROMPT_LLM_MESSAGE_IDS,
} from '@/constants/default-prompt-llm-preset';
import type { PromptLlmMessage } from '@/constants/prompt-llm';

export { COMIC_PAGE_COUNT_TOKEN, COMIC_STORY_TOKEN } from '@/constants/comic-prompt';

// 兼容旧版克隆时换了 ID、但保留了原文的内置单图条目。
const ILLUSTRATION_ONLY_DEFAULT_PROMPT_CONTENT = new Set(
  defaultPromptLlmPresetSettings.presets.flatMap(({ messages }) => messages
    .filter(message => ILLUSTRATION_ONLY_DEFAULT_PROMPT_LLM_MESSAGE_IDS.has(message.id))
    .map(message => message.content.trim())),
);

export function isPromptLlmMessageSharedWithComic(message: PromptLlmMessage): boolean {
  return message.useInComic ?? (
    !ILLUSTRATION_ONLY_DEFAULT_PROMPT_LLM_MESSAGE_IDS.has(message.id)
    && !ILLUSTRATION_ONLY_DEFAULT_PROMPT_CONTENT.has(message.content.trim())
  );
}

export const MIN_COMIC_PAGES = 1;
export const MAX_COMIC_PAGES = 5;

export interface ComicSettings {
  /** 允许从 AI 回复中发起漫画请求。 */
  enabled: boolean;
  /** 用户选中的独立 ComfyUI 工作流。空值不回退到选段工作流。 */
  workflowPresetId: string;
  /** 有多个尺寸写入点时，可显式选中基础画布。 */
  resolutionTargetKey: string;
  /** 防止在升级后再次追加已经删除的漫画输出格式条目。 */
  outputFormatMigrated?: true;
}

export const DEFAULT_COMIC_SETTINGS: ComicSettings = {
  enabled: false,
  workflowPresetId: '',
  resolutionTargetKey: '',
  outputFormatMigrated: true,
};

export function isComicPageCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_COMIC_PAGES && value <= MAX_COMIC_PAGES;
}
