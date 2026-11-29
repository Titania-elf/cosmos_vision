import { describe, expect, it } from 'vitest';

import { createComfyUIWorkflowPresetSettings, DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS } from '@/constants/comfyui';
import { DEFAULT_SETTINGS } from '@/constants/default-settings';
import { resolveComicWorkflow } from '@/services/comic/workflow';
import {
  applyMossWorkflowLayout,
  MOSS_NATIVE_LAYOUT_COORD_SPACE,
  readMossWorkflowPromptRoute,
} from '@/services/comfyui/moss-layout';
import { validateImageOutput, validatePromptBindings } from '@/services/comfyui/meta';
import { parseComfyUIWorkflow } from '@/services/comfyui/parse';
import { listResolutionTargets } from '@/services/comfyui/resolution-combos';

function createWorkflow() {
  const preset = createComfyUIWorkflowPresetSettings().presets.find(item => item.id === DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS)!;
  return parseComfyUIWorkflow(preset.workflowJson);
}

describe('内置 MOSS 单采工作流', () => {
  it('LoRA Manager 的触发词走拼接节点，且画布和原生 Layout 使用同一组宽高', () => {
    const workflow = createWorkflow();
    expect(Object.values(workflow).filter(node => node.class_type === 'KSampler')).toHaveLength(1);
    expect(workflow['4'].class_type).toBe('Lora Loader (LoraManager)');
    expect(workflow['5'].inputs.trigger_words).toEqual(['4', 2]);
    expect(workflow['6'].inputs.string_a).toEqual(['5', 0]);
    expect(workflow['10'].inputs.prompt).toEqual(['6', 0]);
    expect(workflow['11'].inputs.text).toEqual(['10', 0]);
    expect(validatePromptBindings(workflow)).toBeNull();
    expect(validateImageOutput(workflow)).toBeNull();
    const sizes = listResolutionTargets(workflow);
    expect(sizes).toHaveLength(1);
    expect(sizes[0]).toMatchObject({ width: 1024, height: 1536 });
  });

  it('把漫画描述交给触发词拼接，同时把逐字台词和绝对坐标交给原生 Layout 节点', () => {
    const workflow = createWorkflow();
    const route = readMossWorkflowPromptRoute(workflow)!;
    applyMossWorkflowLayout(workflow, route, JSON.stringify({
      summary: { caption: 'Two comic panels' },
      items: [
        { label: 'character', caption: 'Reader', bbox: [-768, -512, 0, 0] },
        { label: 'text', caption: 'Speech balloon', text: '「唔？」\n下一句', bbox: [0, 0, 768, 512] },
      ],
      bbox_coord_space: 'abs_centralized',
      bbox_format: 'yxyx',
    }));
    expect(route.concatNode.inputs.string_b).toBe('Two comic panels');
    expect(route.layoutNode.inputs.character_boxes).toBe('1');
    expect(route.layoutNode.inputs.element).toEqual({ __value__: [
      { type: 'object', desc: 'Reader', bbox: [0, 0, 500, 500] },
      { type: 'text', desc: 'Speech balloon', text: '「唔？」\n下一句', bbox: [500, 500, 1000, 1000] },
    ] });
  });

  it('原生漫画链可直接提交相对坐标，不要求静态宽高或旧画布选择', () => {
    const workflow = createWorkflow();
    workflow['17'] = { class_type: 'ResolutionSelector', inputs: { megapixels: 1.5, multiple: 16 } };
    for (const id of ['9', '10']) {
      workflow[id].inputs.width = ['17', 0];
      workflow[id].inputs.height = ['17', 1];
    }
    expect(listResolutionTargets(workflow)).toEqual([]);
    const workflowPresets = createComfyUIWorkflowPresetSettings();
    const preset = workflowPresets.presets.find(item => item.id === DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS)!;
    preset.workflowJson = JSON.stringify(workflow);
    const resolved = resolveComicWorkflow({
      comic: { enabled: true, workflowPresetId: preset.id, resolutionTargetKey: 'stale-canvas' },
      comfyui: { ...DEFAULT_SETTINGS.comfyui, url: 'http://localhost:8188', workflowPresets },
    });
    expect(resolved.layoutMode).toBe('native');
    expect(resolved.comfyui.workflowPresets.activePresetId).toBe(preset.id);

    const route = readMossWorkflowPromptRoute(workflow)!;
    applyMossWorkflowLayout(workflow, route, JSON.stringify({
      summary: { caption: 'One comic panel' },
      items: [{ label: 'text', caption: 'Dialogue', text: '晚上好。', bbox: [20, 40, 300, 500] }],
      bbox_coord_space: MOSS_NATIVE_LAYOUT_COORD_SPACE,
      bbox_format: 'yxyx',
    }));
    expect(route.layoutNode.inputs.element).toEqual({ __value__: [
      { type: 'text', desc: 'Dialogue', text: '晚上好。', bbox: [20, 40, 300, 500] },
    ] });
  });

  it('普通提示词原样交给拼接节点，不构造 Layout 框', () => {
    const workflow = createWorkflow();
    const route = readMossWorkflowPromptRoute(workflow)!;
    route.concatNode.inputs.string_b = 'A lamp lit at dusk';
    applyMossWorkflowLayout(workflow, route, 'A lamp lit at dusk');
    expect(route.concatNode.inputs.string_b).toBe('A lamp lit at dusk');
    expect(route.layoutNode.inputs.element).toEqual({ __value__: [] });
  });
});
