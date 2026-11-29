import { isComicPageCount, MAX_COMIC_PAGES } from '@/constants/comic';
import { isComicOutputFormatMessage } from '@/constants/comic-prompt';
import type { CosmosVisionSettings } from '@/constants/novelai';
import { buildPromptLlmRuntimeContent } from '@/services/prompt-profiles/runtime';
import {
  buildPromptLlmOrderedPrompts,
  buildPromptLlmTriggerContext,
  requestPromptLlmWithAccounts,
} from '@/services/prompt-llm/runtime-request';
import { getTavernHelper } from '@/services/tavern-helper/availability';
import { buildCustomApi, buildGenerateRawMessagesRequest } from '@/services/tavern-helper/prompt-llm';
import { buildComicOutputContract, parseComicPlan, type ComicPlan } from './layout';
import { findComicWorkflowPreset } from './workflow';

export interface ComicStorySource {
  story: string;
  messageIndex: number;
  pageCount: number;
}

/** 每批正好一次提示词规划，不随页数或故障转移增加请求。 */
export async function requestComicPlan(
  settings: CosmosVisionSettings,
  { story, messageIndex, pageCount }: ComicStorySource,
  ensureSourceStillAvailable: () => void,
): Promise<ComicPlan> {
  if (!isComicPageCount(pageCount)) throw new Error(`漫画张数必须为 1–${MAX_COMIC_PAGES} 的整数`);
  if (!story.trim()) throw new Error('没有可用于画漫画的楼层正文');
  const helper = getTavernHelper({ silent: false });
  if (!helper) throw new Error('酒馆助手不可用，无法规划漫画');
  const { promptLlm, promptProfiles, promptLlmMessagePresets, novelai } = settings;
  const { autoCharacterInfo, ignoreUserMessagesInHistory, useNpcLibrary } = promptLlm;
  const context = await buildPromptLlmRuntimeContent({
    historyParagraphs: [story],
    focusParagraph: story,
    focusMessageText: story,
    specialRequest: '',
    messageIndex,
  }, promptProfiles, { historyFloorCount: 0, autoCharacterInfo, ignoreUserMessagesInHistory, useNpcLibrary });
  // 工作流只为模型触发条件提供可选信息；找不到或无法解析不阻止分镜请求。
  const workflowPreset = findComicWorkflowPreset(settings);
  const triggerContext = workflowPreset ? buildPromptLlmTriggerContext({
    imageSource: 'comfyui',
    novelai,
    comfyui: {
      ...settings.comfyui,
      workflowPresets: { activePresetId: workflowPreset.id, presets: [workflowPreset] },
    },
  }) : { historyContent: '', imageSource: 'comfyui' as const, modelIds: [] };
  let hasOutputFormat = false;
  const messages = await buildPromptLlmOrderedPrompts(promptLlmMessagePresets, {
    ...context,
    historyContent: story,
    focusParagraphContent: story,
    comicStoryContent: story,
    comicPageCountContent: String(pageCount),
  }, { ...triggerContext, comicMode: true }, message => {
    if (isComicOutputFormatMessage(message)) hasOutputFormat = true;
  });
  if (!hasOutputFormat) messages.unshift({ role: 'system', content: buildComicOutputContract(pageCount) });
  if (!messages.some(message => message.role === 'user' && message.content.includes(story))) {
    messages.push({ role: 'user', content: `画成 ${pageCount} 页的本楼剧情素材：\n\n${story}` });
  }
  ensureSourceStillAvailable();
  const result = await requestPromptLlmWithAccounts(helper, promptLlm, { singleAttempt: true }, async account =>
    buildGenerateRawMessagesRequest(messages, buildCustomApi(account), undefined, account?.shouldStream),
  );
  return parseComicPlan(result.rawText, story, pageCount);
}
