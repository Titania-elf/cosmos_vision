import { z } from 'zod';

import { isLinkRef } from '@/services/comfyui/link';
import { readNodeMeta, setPromptBinding } from '@/services/comfyui/meta';
import { parseComfyUIWorkflow, serializeComfyUIWorkflow } from '@/services/comfyui/parse';
import type { ComfyUIWorkflow, ComfyUIWorkflowNode } from '@/services/comfyui/types';

/** 浏览器交给原生 MOSS 组装节点的内部相对坐标，不是最终模型提示词格式。 */
export const MOSS_NATIVE_LAYOUT_COORD_SPACE = 'cv_normalized_1000';
export const MOSS_NORMALIZED_CANVAS_SIZE = 1000;

const mossLayoutSchema = z.object({
  summary: z.object({ caption: z.string() }),
  items: z.array(z.object({
    label: z.enum(['object', 'character', 'text']),
    caption: z.string(),
    text: z.string().optional(),
    palette: z.array(z.string()).optional(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  })),
  bbox_coord_space: z.enum(['abs_centralized', MOSS_NATIVE_LAYOUT_COORD_SPACE]),
  bbox_format: z.literal('yxyx'),
});

interface MossWorkflowPromptRoute {
  layoutNodeId: string;
  layoutNode: ComfyUIWorkflowNode;
  concatNodeId: string;
  concatNode: ComfyUIWorkflowNode;
}

/** 只接管明确标记、且其上游正面输入仍绑定到拼接节点的工作流。 */
export function readMossWorkflowPromptRoute(workflow: ComfyUIWorkflow): MossWorkflowPromptRoute | undefined {
  for (const [layoutNodeId, layoutNode] of Object.entries(workflow)) {
    if (layoutNode.class_type !== 'MOSSImageLayoutPrompt' || readNodeMeta(layoutNode).mossLayoutPrompt !== true) continue;
    const input = layoutNode.inputs.prompt;
    if (!isLinkRef(input) || input[1] !== 0) continue;
    const concatNodeId = String(input[0]);
    const concatNode = workflow[concatNodeId];
    if (concatNode?.class_type === 'StringConcatenate' && readNodeMeta(concatNode).promptBindings?.string_b === 'positive') {
      return { layoutNodeId, layoutNode, concatNodeId, concatNode };
    }
  }
  return undefined;
}

/** 迁移旧内置模板的提示词链，不重建用户已调过的采样、模型、画布或 LoRA。 */
export function migrateBuiltinMossDirectPrompt(workflowJson: string): string {
  let workflow: ComfyUIWorkflow;
  try {
    workflow = parseComfyUIWorkflow(workflowJson);
  } catch {
    return workflowJson;
  }
  const route = readMossWorkflowPromptRoute(workflow);
  if (!route || typeof route.concatNode.inputs.string_b !== 'string') return workflowJson;

  const encoders = readNodeConsumers(workflow, route.layoutNodeId);
  if (!encoders.length || encoders.some(target =>
    target.node.class_type !== 'CLIPTextEncode' || target.inputName !== 'text' || target.outputIndex !== 0
    || readNodeMeta(target.node).promptBindings?.text === 'negative',
  )) return workflowJson;
  const concatTargets = readNodeConsumers(workflow, route.concatNodeId);
  if (concatTargets.length !== 1 || concatTargets[0].nodeId !== route.layoutNodeId || concatTargets[0].inputName !== 'prompt') {
    return workflowJson;
  }

  const originalPrompt = route.concatNode.inputs.string_b;
  for (const target of encoders) {
    target.node.inputs.text = originalPrompt;
    setPromptBinding(workflow, target.nodeId, 'text', 'positive');
  }
  delete workflow[route.layoutNodeId];
  delete workflow[route.concatNodeId];

  const triggerLink = route.concatNode.inputs.string_a;
  if (isLinkRef(triggerLink)) {
    const triggerNodeId = String(triggerLink[0]);
    if (workflow[triggerNodeId]?.class_type === 'TriggerWord Toggle (LoraManager)' && !readNodeConsumers(workflow, triggerNodeId).length) {
      delete workflow[triggerNodeId];
    }
  }
  return serializeComfyUIWorkflow(workflow);
}

function readNodeConsumers(workflow: ComfyUIWorkflow, sourceNodeId: string) {
  return Object.entries(workflow).flatMap(([nodeId, node]) => Object.entries(node.inputs).flatMap(([inputName, input]) =>
    isLinkRef(input) && String(input[0]) === sourceNodeId ? [{ nodeId, node, inputName, outputIndex: input[1] }] : [],
  ));
}

/** 把现有 Layout 拆成画面描述和框。图内拼接触发词后，原生节点重新序列化成合法 JSON。 */
export function applyMossWorkflowLayout(
  workflow: ComfyUIWorkflow,
  route: MossWorkflowPromptRoute,
  positivePrompt: string,
): void {
  const layout = readMossLayout(positivePrompt);
  if (!layout) return; // 普通自然语言保持原样，空框时原生节点也会直通。

  const canvas = layout.bbox_coord_space === 'abs_centralized'
    ? {
        width: readCanvasDimension(workflow, route.layoutNode.inputs.width),
        height: readCanvasDimension(workflow, route.layoutNode.inputs.height),
      }
    : null;
  const characterBoxes: number[] = [];
  const elements = layout.items.map((item, index) => {
    if (item.label === 'character') characterBoxes.push(index + 1);
    const [top, left, bottom, right] = item.bbox;
    // 内部相对坐标可以直接交给原生节点，宽高由 ComfyUI 执行工作流时提供。
    const bbox = canvas
      ? [toNormalized(top, canvas.height), toNormalized(left, canvas.width),
          toNormalized(bottom, canvas.height), toNormalized(right, canvas.width)]
      : item.bbox;
    const [y0, x0, y1, x1] = bbox;
    if (y0 < 0 || x0 < 0 || y1 > MOSS_NORMALIZED_CANVAS_SIZE || x1 > MOSS_NORMALIZED_CANVAS_SIZE || y0 >= y1 || x0 >= x1) {
      throw new Error(`MOSS Layout 第 ${index + 1} 个框超出当前画布或尺寸无效`);
    }
    return {
      type: item.label === 'text' ? 'text' : 'object',
      desc: item.caption,
      ...(item.label === 'text' ? { text: item.text ?? '' } : {}),
      ...(item.palette ? { color_palette: item.palette } : {}),
      bbox,
    };
  });
  route.concatNode.inputs.string_b = layout.summary.caption;
  route.layoutNode.inputs.element = { __value__: elements };
  route.layoutNode.inputs.character_boxes = characterBoxes.join(', ');
}

function readMossLayout(positivePrompt: string): z.infer<typeof mossLayoutSchema> | null {
  if (!positivePrompt.startsWith('{')) return null;
  let value: unknown;
  try {
    value = JSON.parse(positivePrompt);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || !('bbox_coord_space' in value)) return null;
  const result = mossLayoutSchema.safeParse(value);
  if (!result.success) throw new Error('MOSS Layout 需要 summary.caption、items 和 abs_centralized / yxyx 坐标');
  return result.data;
}

function readCanvasDimension(workflow: ComfyUIWorkflow, input: unknown): number {
  const size = isLinkRef(input) && input[1] === 0 ? workflow[String(input[0])]?.inputs.value : input;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 16 || size % 16 !== 0) {
    throw new Error('MOSS Layout 节点的宽高需与生成画布一致，并为 16 的正整数倍');
  }
  return size;
}

function toNormalized(centeredPixel: number, size: number): number {
  return ((centeredPixel + size / 2) * MOSS_NORMALIZED_CANVAS_SIZE) / size;
}
