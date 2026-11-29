import {
  DEFAULT_COMFYUI_WORKFLOW_PRESET_ID,
  DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_K2_ANIMA,
  type ComfyUISettings,
  type ComfyUIWorkflowPreset,
} from '@/constants/comfyui';
import type { CosmosVisionSettings } from '@/constants/novelai';
import { generateComfyUIImageFromPrompts } from '@/services/comfyui/api';
import { readPromptBindings, validateImageBindings, validateImageOutput, validatePromptBindings } from '@/services/comfyui/meta';
import { normalizeComfyUIUrl, parseComfyUIWorkflow } from '@/services/comfyui/parse';
import { listResolutionTargets, type ResolutionTarget } from '@/services/comfyui/resolution-combos';
import type { ComicCanvas } from './layout';

export interface ComicWorkflow {
  comfyui: ComfyUISettings;
  canvas: ComicCanvas;
}

/** 漫画没有内置工作流，也不允许绑定失败时回退到普通工作流。 */
export function listComicWorkflowPresets(settings: ComfyUISettings): ComfyUIWorkflowPreset[] {
  return settings.workflowPresets.presets.filter(preset =>
    preset.id !== DEFAULT_COMFYUI_WORKFLOW_PRESET_ID && preset.id !== DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_K2_ANIMA,
  );
}

export function listComicCanvasTargets(workflowJson: string): ResolutionTarget[] {
  return listResolutionTargets(parseComfyUIWorkflow(workflowJson)).filter(target =>
    [target.width, target.height].every(size => Number.isInteger(size) && size >= 16 && size % 16 === 0),
  );
}

/** 校验静态配置、冻结本轮工作流；不在排队期间读取面板活跃工作流。 */
export function resolveComicWorkflow(settings: Pick<CosmosVisionSettings, 'comic' | 'comfyui'>): ComicWorkflow {
  const preset = listComicWorkflowPresets(settings.comfyui).find(item => item.id === settings.comic.workflowPresetId);
  if (!preset) throw new Error('请先在 ComfyUI 导入 MOSS 工作流，再到「画漫画」预设页绑定它');
  normalizeComfyUIUrl(settings.comfyui.url);
  const workflow = parseComfyUIWorkflow(preset.workflowJson);
  if (!readPromptBindings(workflow).some(binding => binding.binding === 'positive')) {
    throw new Error('请在已绑定的 MOSS 工作流中设置正面提示词绑定');
  }
  const bindingError = validatePromptBindings(workflow) ?? validateImageBindings(workflow);
  if (bindingError) throw new Error(`漫画工作流配置有误：${bindingError}`);
  if (validateImageOutput(workflow)) throw new Error('请在已绑定的 MOSS 工作流中指定有效的图片结果节点');

  const candidates = listComicCanvasTargets(preset.workflowJson);
  const { resolutionTargetKey } = settings.comic;
  const target = resolutionTargetKey
    ? candidates.find(candidate => candidate.key === resolutionTargetKey)
    : candidates.length === 1 ? candidates[0] : undefined;
  if (!target) {
    throw new Error(candidates.length
      ? '请在「画漫画」预设页重新选择生成画布的尺寸节点'
      : '漫画工作流缺少可读取的画布宽高（都需要是 16 的正整数倍）');
  }
  const comfyui = _.cloneDeep(settings.comfyui);
  comfyui.workflowPresets = { activePresetId: preset.id, presets: [_.cloneDeep(preset)] };
  return { comfyui, canvas: { width: target.width, height: target.height } };
}

/** 正面节点接收原样的 MOSS Layout；不注入全局 LoRA 组或任何标签前缀。 */
export function generateComicPage(workflow: ComicWorkflow, positivePrompt: string): Promise<Blob> {
  return generateComfyUIImageFromPrompts(workflow.comfyui, { positivePrompt, negativePrompt: '' }, {
    loraNodes: [],
    loraTriggerWords: [],
  });
}
