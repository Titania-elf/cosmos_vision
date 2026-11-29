import {
  DEFAULT_COMFYUI_WORKFLOW_PRESET_ID,
  DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_K2_ANIMA,
  DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS,
  type ComfyUISettings,
  type ComfyUIWorkflowPreset,
} from '@/constants/comfyui';
import type { CosmosVisionSettings } from '@/constants/novelai';
import { generateComfyUIImageFromPrompts } from '@/services/comfyui/api';
import { listEffectiveComfyUILoraPresets } from '@/services/comfyui/lora-node-bindings';
import { getActiveComfyUILoraPreset } from '@/services/comfyui/lora-presets';
import { resolveComfyUILoraTriggerWordsForPresets } from '@/services/comfyui/lora-trigger-words';
import { readPromptBindings, validateImageBindings, validateImageOutput, validatePromptBindings } from '@/services/comfyui/meta';
import { readMossWorkflowPromptRoute } from '@/services/comfyui/moss-layout';
import { normalizeComfyUIUrl, parseComfyUIWorkflow } from '@/services/comfyui/parse';
import { listResolutionTargets, type ResolutionTarget } from '@/services/comfyui/resolution-combos';
import type { ComfyUIWorkflow } from '@/services/comfyui/types';
import type { ComicPromptLayout } from './layout';

export type ComicWorkflow = { comfyui: ComfyUISettings } & ComicPromptLayout;

type ComicCanvasSource = { mode: 'native' } | { mode: 'absolute'; targets: ResolutionTarget[] };

/** 只允许显式选择 MOSS 工作流，不在绑定失败时回退到普通工作流。 */
export function listComicWorkflowPresets(settings: ComfyUISettings): ComfyUIWorkflowPreset[] {
  return settings.workflowPresets.presets.filter(preset =>
    preset.id !== DEFAULT_COMFYUI_WORKFLOW_PRESET_ID && preset.id !== DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_K2_ANIMA,
  );
}

export function findComicWorkflowPreset(settings: Pick<CosmosVisionSettings, 'comic' | 'comfyui'>): ComfyUIWorkflowPreset | undefined {
  return listComicWorkflowPresets(settings.comfyui).find(preset => preset.id === settings.comic.workflowPresetId);
}

export function describeComicWorkflowCanvas(workflowJson: string): ComicCanvasSource {
  return readComicCanvasSource(parseComfyUIWorkflow(workflowJson));
}

function readComicCanvasSource(workflow: ComfyUIWorkflow): ComicCanvasSource {
  if (readMossWorkflowPromptRoute(workflow)) return { mode: 'native' };
  return {
    mode: 'absolute',
    targets: listResolutionTargets(workflow).filter(target =>
      [target.width, target.height].every(size => Number.isInteger(size) && size >= 16 && size % 16 === 0),
    ),
  };
}

/** 分镜生成后才准备出图，冻结本轮工作流以供逐页请求。 */
export function resolveComicWorkflow(settings: Pick<CosmosVisionSettings, 'comic' | 'comfyui'>): ComicWorkflow {
  const preset = findComicWorkflowPreset(settings);
  if (!preset) throw new Error('请在 ComfyUI → 工作流导入内置 MOSS 单采或自己的 MOSS 工作流，再到「画漫画」绑定');
  normalizeComfyUIUrl(settings.comfyui.url);
  const workflow = parseComfyUIWorkflow(preset.workflowJson);
  if (!readPromptBindings(workflow).some(binding => binding.binding === 'positive')) {
    throw new Error('请在已绑定的 MOSS 工作流中设置正面提示词绑定');
  }
  const bindingError = validatePromptBindings(workflow) ?? validateImageBindings(workflow);
  if (bindingError) throw new Error(`漫画工作流配置有误：${bindingError}`);
  if (validateImageOutput(workflow)) throw new Error('请在已绑定的 MOSS 工作流中指定有效的图片结果节点');

  const canvasSource = readComicCanvasSource(workflow);
  const comfyui = _.cloneDeep({
    ...settings.comfyui,
    workflowPresets: { activePresetId: preset.id, presets: [preset] },
  });
  // 原生节点在 ComfyUI 执行时拿到真实宽高，不用在这里推断尺寸或读取旧的画布选择。
  if (canvasSource.mode === 'native') return { comfyui, layoutMode: 'native' };

  const candidates = canvasSource.targets;
  const target = candidates.find(candidate => candidate.key === settings.comic.resolutionTargetKey)
    ?? (candidates.length === 1 ? candidates[0] : undefined);
  // 没有明确尺寸时用 MOSS 支持的自然语言提示，不因宽高不可读而中止。
  return target
    ? { comfyui, layoutMode: 'absolute', canvas: { width: target.width, height: target.height } }
    : { comfyui, layoutMode: 'caption' };
}

/** 内置直连工作流由插件拼接实际 LoRA 触发词；自定义工作流沿用原来的处理方式。 */
export async function generateComicPage(workflow: ComicWorkflow, positivePrompt: string): Promise<Blob> {
  const { comfyui } = workflow;
  const prompts = { positivePrompt, negativePrompt: '' };
  if (workflow.layoutMode === 'native') return generateComfyUIImageFromPrompts(comfyui, prompts, { loraTriggerWords: [] });
  const preset = comfyui.workflowPresets.presets.find(item => item.id === comfyui.workflowPresets.activePresetId);
  if (preset?.id !== DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS) {
    return generateComfyUIImageFromPrompts(comfyui, prompts, { loraNodes: [], loraTriggerWords: [] });
  }
  const effectivePresets = listEffectiveComfyUILoraPresets(
    preset.workflowJson, comfyui.loraPresets, getActiveComfyUILoraPreset(comfyui.loraPresets),
  );
  const loraTriggerWords = await resolveComfyUILoraTriggerWordsForPresets(comfyui, effectivePresets);
  return generateComfyUIImageFromPrompts(comfyui, prompts, { loraTriggerWords });
}
