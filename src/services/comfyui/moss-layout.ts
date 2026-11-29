import { z } from 'zod';

import { isLinkRef } from '@/services/comfyui/link';
import { readNodeMeta } from '@/services/comfyui/meta';
import type { ComfyUIWorkflow, ComfyUIWorkflowNode } from '@/services/comfyui/types';

const mossLayoutSchema = z.object({
  summary: z.object({ caption: z.string() }),
  items: z.array(z.object({
    label: z.enum(['object', 'character', 'text']),
    caption: z.string(),
    text: z.string().optional(),
    palette: z.array(z.string()).optional(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  })),
  bbox_coord_space: z.literal('abs_centralized'),
  bbox_format: z.literal('yxyx'),
});

interface MossWorkflowPromptRoute {
  layoutNode: ComfyUIWorkflowNode;
  concatNode: ComfyUIWorkflowNode;
}

/** 只接管明确标记、且其上游正面输入仍绑定到拼接节点的工作流。 */
export function readMossWorkflowPromptRoute(workflow: ComfyUIWorkflow): MossWorkflowPromptRoute | undefined {
  for (const layoutNode of Object.values(workflow)) {
    if (layoutNode.class_type !== 'MOSSImageLayoutPrompt' || readNodeMeta(layoutNode).mossLayoutPrompt !== true) continue;
    const input = layoutNode.inputs.prompt;
    if (!isLinkRef(input) || input[1] !== 0) continue;
    const concatNode = workflow[String(input[0])];
    if (concatNode?.class_type === 'StringConcatenate' && readNodeMeta(concatNode).promptBindings?.string_b === 'positive') {
      return { layoutNode, concatNode };
    }
  }
  return undefined;
}

/** 把现有 Layout 拆成画面描述和框。图内拼接触发词后，原生节点重新序列化成合法 JSON。 */
export function applyMossWorkflowLayout(
  workflow: ComfyUIWorkflow,
  route: MossWorkflowPromptRoute,
  positivePrompt: string,
): void {
  const layout = readMossLayout(positivePrompt);
  if (!layout) return; // 普通自然语言保持原样，空框时原生节点也会直通。

  const width = readCanvasDimension(workflow, route.layoutNode.inputs.width);
  const height = readCanvasDimension(workflow, route.layoutNode.inputs.height);
  const characterBoxes: number[] = [];
  const elements = layout.items.map((item, index) => {
    if (item.label === 'character') characterBoxes.push(index + 1);
    const [top, left, bottom, right] = item.bbox;
    if (top < -height / 2 || bottom > height / 2 || left < -width / 2 || right > width / 2 || top >= bottom || left >= right) {
      throw new Error(`MOSS Layout 第 ${index + 1} 个框超出当前画布或尺寸无效`);
    }
    // 原生节点从左上角归一化的 0–1000 坐标还原像素。
    return {
      type: item.label === 'text' ? 'text' : 'object',
      desc: item.caption,
      ...(item.label === 'text' ? { text: item.text ?? '' } : {}),
      ...(item.palette ? { color_palette: item.palette } : {}),
      bbox: [toNormalized(top, height), toNormalized(left, width), toNormalized(bottom, height), toNormalized(right, width)],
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
  return ((centeredPixel + size / 2) * 1000) / size;
}
