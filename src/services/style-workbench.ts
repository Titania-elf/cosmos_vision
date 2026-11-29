import {
  COMFYUI_MAX_SEED,
  type ComfyUILoraSetting,
  type ComfyUISettings,
  type ComfyUIWorkflowPreset,
} from '@/constants/comfyui';
import type { NovelAIModel, NovelAISettings } from '@/constants/novelai';
import {
  generateComfyUIImagesFromResolvedRequest,
  type ComfyUIRequestOptions,
} from '@/services/comfyui/api';
import { listLoraNodeIds } from '@/services/comfyui/lora-node-bindings';
import { resolveComfyUILoraTriggerWords } from '@/services/comfyui/lora-trigger-words';
import { readImageBindings, readPromptBindings, readSeedModes, setSeedMode } from '@/services/comfyui/meta';
import { readComfyUIMainModelNames } from '@/services/comfyui/model-loaders';
import { parseComfyUIWorkflow, serializeComfyUIWorkflow } from '@/services/comfyui/parse';
import { buildComfyUIResolvedRequestFromPrompts } from '@/services/comfyui/request';
import { listResolutionTargets } from '@/services/comfyui/resolution-combos';
import { applySeedModes } from '@/services/comfyui/seed-runtime';
import type { ComfyUILoraNodeSnapshot, ComfyUIWorkflow } from '@/services/comfyui/types';
import type { ImagePromptPair } from '@/services/image-prompt/presets';
import { generateNovelAIImageFromPrompts } from '@/services/novelai/api';

export const STYLE_ARTIST_DIRECTORY_URL = 'https://novelai.quicktagcloud.com/?c=artist_nai5_personal';

interface StyleComfySeed {
  nodeId: string;
  inputName: string;
  value: number;
}

export type StyleSeedLock =
  | { source: 'comfyui'; basis: string; seeds: readonly StyleComfySeed[] }
  | { source: 'novelai'; basis: string; seed: number };

interface StyleResolution {
  width: number;
  height: number;
}

export interface StyleWorkbenchResult extends ImagePromptPair {
  imageBlob: Blob;
  modelLabel: string;
  resolution?: StyleResolution;
  seedLock?: StyleSeedLock;
  loraNodes: readonly ComfyUILoraNodeSnapshot[];
  outputCount: number;
}

export interface StyleComfyDraft extends ImagePromptPair {
  workflow: ComfyUIWorkflowPreset;
  loraNodeId: string;
  loras: readonly ComfyUILoraSetting[];
  autoTriggerWords: boolean;
  seedLock?: StyleSeedLock;
}

export function readStyleWorkflowDetails(preset: ComfyUIWorkflowPreset) {
  const workflow = parseComfyUIWorkflow(preset.workflowJson);
  return {
    loraNodes: listLoraNodeIds(workflow).map(id => ({
      id,
      label: workflow[id]._meta?.title || workflow[id].class_type,
    })),
    models: readComfyUIMainModelNames(workflow),
    resolution: readSingleResolution(workflow),
    hasImageBindings: readImageBindings(workflow).length > 0,
    hasPicker: Object.values(workflow).some(node => node.class_type === 'AaaliceImagePicker'),
  };
}

export function styleComfyBasis(url: string, workflow: ComfyUIWorkflowPreset): string {
  return JSON.stringify(['comfyui', url.trim().replace(/\/+$/, ''), workflow.id, workflow.workflowJson]);
}

export function styleNovelAIBasis(settings: NovelAISettings, model: NovelAIModel): string {
  return JSON.stringify(['novelai', model, settings.width, settings.height, settings.steps, settings.guidance,
    settings.sampler, settings.noiseSchedule, settings.autoSampler, settings.varietyPlus, settings.smea, settings.smeaDyn,
    settings.decrisp, settings.legacyPromptMode, settings.promptGuidanceRescale]);
}

/** 仅能锁定本次请求明确写入的数字种子；不能把运行时连线或负数随机标记当成固定种子。 */
export function readStyleComfySeeds(
  workflow: ComfyUIWorkflow,
  configuredInputs: readonly Pick<StyleComfySeed, 'nodeId' | 'inputName'>[] = [],
): StyleComfySeed[] | undefined {
  const configured = new Set(configuredInputs.map(({ nodeId, inputName }) => JSON.stringify([nodeId, inputName])));
  const seeds: StyleComfySeed[] = [];
  for (const [nodeId, node] of Object.entries(workflow)) {
    for (const [inputName, value] of Object.entries(node.inputs)) {
      if (!/(?:^|_)seed$/i.test(inputName) && !configured.has(JSON.stringify([nodeId, inputName]))) continue;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > COMFYUI_MAX_SEED) return undefined;
      seeds.push({ nodeId, inputName, value });
    }
  }
  return seeds.length ? seeds : undefined;
}

export async function generateStyleComfyUI(
  settings: ComfyUISettings,
  draft: StyleComfyDraft,
  onProgress?: ComfyUIRequestOptions['onProgress'],
): Promise<StyleWorkbenchResult> {
  const workflow = parseComfyUIWorkflow(draft.workflow.workflowJson);
  const basis = styleComfyBasis(settings.url, draft.workflow);
  if (readImageBindings(workflow).length) throw new Error('此工作流绑定了聊天图片或头像；调试台只用提示词，请换一个文生图工作流。');
  const bindings = readPromptBindings(workflow);
  if (draft.positivePrompt.trim() && !bindings.some(binding => binding.binding === 'positive')) {
    throw new Error('所选工作流没有正面提示词绑定。');
  }
  if (draft.negativePrompt.trim() && !bindings.some(binding => binding.binding === 'negative')) {
    throw new Error('所选工作流没有负面提示词绑定。');
  }

  const loraNodes = buildStyleLoraOverride(workflow, draft);
  const seedInputs = readSeedModes(workflow);
  const lock = draft.seedLock;
  if (lock?.source === 'comfyui' && lock.basis === basis) {
    for (const { nodeId, inputName, value } of lock.seeds) workflow[nodeId].inputs[inputName] = value;
  } else {
    applySeedModes(workflow, `style-workbench:${basis}`);
  }
  // 样本的递增/随机策略只执行一次，不参与选段生图的计数器。
  for (const { nodeId, inputName } of seedInputs) setSeedMode(workflow, nodeId, inputName, null);
  for (const node of Object.values(workflow)) {
    if (typeof node.inputs.batch_size === 'number') node.inputs.batch_size = 1;
  }

  const targetPreset = { ...draft.workflow, workflowJson: serializeComfyUIWorkflow(workflow) };
  const requestSettings: ComfyUISettings = {
    ...settings,
    workflowPresets: { activePresetId: targetPreset.id, presets: [targetPreset] },
  };
  const loraNames = loraNodes.flatMap(node => node.loras.map(lora => lora.name));
  const triggerWords = draft.autoTriggerWords && loraNames.length
    ? await resolveComfyUILoraTriggerWords(settings.url, loraNames, AbortSignal.timeout(15_000)).catch(() => [])
    : [];
  const request = await buildComfyUIResolvedRequestFromPrompts(requestSettings, draft, triggerWords, { kind: 'nodes', nodes: loraNodes });
  const seeds = readStyleComfySeeds(request.workflow, seedInputs);
  const images = await generateComfyUIImagesFromResolvedRequest(requestSettings, request, { onProgress });
  if (!images[0]) throw new Error('所选工作流没有返回可预览的图片。');
  return {
    imageBlob: images[0],
    modelLabel: draft.workflow.name,
    resolution: readSingleResolution(request.workflow),
    positivePrompt: request.snapshot.positivePrompt,
    negativePrompt: request.snapshot.negativePrompt,
    loraNodes: request.snapshot.loraNodes ?? [],
    outputCount: images.length,
    ...(seeds ? { seedLock: { source: 'comfyui', basis, seeds } } : {}),
  };
}

/** 无本次覆盖时传空列表，绝不回落到聊天激活的 LoRA 预设。 */
export function buildStyleLoraOverride(workflow: ComfyUIWorkflow, draft: Pick<StyleComfyDraft, 'loraNodeId' | 'loras'>): ComfyUILoraNodeSnapshot[] {
  if (!draft.loras.length) return [];
  if (!listLoraNodeIds(workflow).includes(draft.loraNodeId)) throw new Error('请先选择一个兼容的 LoRA 加载节点。');
  const loras = draft.loras.filter(lora => lora.enabled).map(({ name, strength }) => {
    if (!Number.isFinite(strength)) throw new Error('已启用的 LoRA 需要填写有效的强度。');
    return { name, strength };
  });
  return [{ nodeId: draft.loraNodeId, loras }];
}

export async function generateStyleNovelAI(
  settings: NovelAISettings,
  model: NovelAIModel,
  prompts: ImagePromptPair,
  lock?: StyleSeedLock,
): Promise<StyleWorkbenchResult> {
  const basis = styleNovelAIBasis(settings, model);
  const requestSettings: NovelAISettings = {
    ...settings,
    model,
    imageCount: 1,
    // 调试台不追加质量词、负面预设、Vibe 或角色提示词。
    qualityPreset: 'None',
    ucPreset: 'None',
    seed: lock?.source === 'novelai' && lock.basis === basis ? lock.seed : settings.seed,
  };
  const result = await generateNovelAIImageFromPrompts(requestSettings, {
    positivePrompt: prompts.positivePrompt.trim(),
    negativePrompt: prompts.negativePrompt.trim(),
  });
  if (!result.imageBlob) throw new Error('NovelAI 没有返回可预览的图片。');
  return {
    imageBlob: result.imageBlob,
    modelLabel: result.snapshot.model,
    resolution: { width: result.snapshot.width, height: result.snapshot.height },
    positivePrompt: result.snapshot.positivePrompt,
    negativePrompt: result.snapshot.negativePrompt,
    loraNodes: [],
    outputCount: 1,
    seedLock: { source: 'novelai', basis, seed: result.snapshot.seed },
  };
}

function readSingleResolution(workflow: ComfyUIWorkflow): StyleResolution | undefined {
  const targets = listResolutionTargets(workflow);
  const [first] = targets;
  return first && targets.every(({ width, height }) => width === first.width && height === first.height)
    ? { width: first.width, height: first.height }
    : undefined;
}
