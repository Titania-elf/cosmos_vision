import defaultPromptLlmPresetSettings, {
  COMIC_SHARED_DEFAULT_PREAMBLE_MESSAGE_IDS,
  ILLUSTRATION_ONLY_DEFAULT_PROMPT_LLM_MESSAGE_IDS,
} from '@/constants/default-prompt-llm-preset';
import type { PromptLlmMessage } from '@/constants/prompt-llm';

export { COMIC_PAGE_COUNT_TOKEN, COMIC_STORY_TOKEN } from '@/constants/comic-prompt';

function readDefaultPromptContents(ids: ReadonlySet<string>): Set<string> {
  return new Set(defaultPromptLlmPresetSettings.presets.flatMap(({ messages }) => messages
    .filter(message => ids.has(message.id))
    .map(message => message.content.trim()),
  ));
}

const COMIC_SHARED_DEFAULT_PREAMBLE_CONTENT = readDefaultPromptContents(COMIC_SHARED_DEFAULT_PREAMBLE_MESSAGE_IDS);
const ILLUSTRATION_ONLY_DEFAULT_PROMPT_CONTENT = readDefaultPromptContents(ILLUSTRATION_ONLY_DEFAULT_PROMPT_LLM_MESSAGE_IDS);

export function isPromptLlmMessageSharedWithComic(message: PromptLlmMessage): boolean {
  const content = message.content.trim();
  // 旧版克隆可能自动留下 useInComic: false；共用基础条目仍以启用状态和实际触发条件为准。
  if (COMIC_SHARED_DEFAULT_PREAMBLE_MESSAGE_IDS.has(message.id)
    || (!message.reference && COMIC_SHARED_DEFAULT_PREAMBLE_CONTENT.has(content))) return true;
  return message.useInComic ?? (
    !ILLUSTRATION_ONLY_DEFAULT_PROMPT_LLM_MESSAGE_IDS.has(message.id)
    && !ILLUSTRATION_ONLY_DEFAULT_PROMPT_CONTENT.has(content)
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
