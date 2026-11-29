import { describe, expect, it } from 'vitest';

import { createComfyUIWorkflowPresetSettings, DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS } from '@/constants/comfyui';
import { DEFAULT_SETTINGS } from '@/constants/default-settings';
import { resolveComicWorkflow } from '@/services/comic/workflow';
import { readPromptBindings, setPromptBinding, validateImageOutput, validatePromptBindings } from '@/services/comfyui/meta';
import {
  applyMossWorkflowLayout,
  migrateBuiltinMossDirectPrompt,
  MOSS_NATIVE_LAYOUT_COORD_SPACE,
  readMossWorkflowPromptRoute,
} from '@/services/comfyui/moss-layout';
import { parseComfyUIWorkflow } from '@/services/comfyui/parse';
import { listResolutionTargets } from '@/services/comfyui/resolution-combos';
import type { ComfyUIWorkflow } from '@/services/comfyui/types';

function createWorkflow() {
  const preset = createComfyUIWorkflowPresetSettings().presets.find(item => item.id === DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS)!;
  return parseComfyUIWorkflow(preset.workflowJson);
}

function createLegacyWorkflow(): ComfyUIWorkflow {
  const workflow = createWorkflow();
  workflow['5'] = { class_type: 'TriggerWord Toggle (LoraManager)', inputs: { trigger_words: ['4', 2] } };
  workflow['6'] = {
    class_type: 'StringConcatenate',
    inputs: { string_a: ['5', 0], string_b: '', delimiter: '\n' },
    _meta: { cosmosVision: { promptBindings: { string_b: 'positive' } } },
  };
  workflow['10'] = {
    class_type: 'MOSSImageLayoutPrompt',
    inputs: { prompt: ['6', 0], element: { __value__: [] }, width: ['7', 0], height: ['8', 0], character_boxes: '' },
    _meta: { cosmosVision: { mossLayoutPrompt: true } },
  };
  workflow['11'].inputs.text = ['10', 0];
  setPromptBinding(workflow, '11', 'text', null);
  return workflow;
}

function resolveTestWorkflow(workflow: ComfyUIWorkflow) {
  const workflowPresets = createComfyUIWorkflowPresetSettings();
  const preset = workflowPresets.presets.find(item => item.id === DEFAULT_COMFYUI_WORKFLOW_PRESET_ID_MOSS)!;
  preset.workflowJson = JSON.stringify(workflow);
  return resolveComicWorkflow({
    comic: { enabled: true, workflowPresetId: preset.id, resolutionTargetKey: 'stale-canvas' },
    comfyui: { ...DEFAULT_SETTINGS.comfyui, url: 'http://localhost:8188', workflowPresets },
  });
}

describe('内置 MOSS 单采工作流', () => {
  it('正面提示词直接写入 CLIPTextEncode，保留单采与 LoRA Manager 加载', () => {
    const workflow = createWorkflow();
    expect(Object.values(workflow).filter(node => node.class_type === 'KSampler')).toHaveLength(1);
    expect(workflow['4'].class_type).toBe('Lora Loader (LoraManager)');
    for (const id of ['5', '6', '10']) expect(workflow).not.toHaveProperty(id);
    expect(workflow['11']).toMatchObject({ class_type: 'CLIPTextEncode', inputs: { clip: ['4', 1], text: '' } });
    expect(readPromptBindings(workflow)).toContainEqual({ nodeId: '11', inputName: 'text', binding: 'positive' });
    expect(workflow['14'].inputs.positive).toEqual(['11', 0]);
    expect(validatePromptBindings(workflow)).toBeNull();
    expect(validateImageOutput(workflow)).toBeNull();
    const sizes = listResolutionTargets(workflow);
    expect(sizes).toHaveLength(1);
    expect(sizes[0]).toMatchObject({ width: 1024, height: 1536 });
    expect(resolveTestWorkflow(workflow)).toMatchObject({ layoutMode: 'absolute', canvas: { width: 1024, height: 1536 } });
  });

  it('迁移旧内置图时不重置用户模型、画布与采样设置', () => {
    const prior = createLegacyWorkflow();
    prior['1'].inputs.unet_name = 'custom-moss.safetensors';
    prior['7'].inputs.value = 1088;
    prior['14'].inputs.steps = 42;
    prior['6'].inputs.string_b = 'Stored positive prompt';
    const migrated = migrateBuiltinMossDirectPrompt(JSON.stringify(prior));
    const workflow = parseComfyUIWorkflow(migrated);
    for (const id of ['5', '6', '10']) expect(workflow).not.toHaveProperty(id);
    expect(workflow['11'].inputs.text).toBe('Stored positive prompt');
    expect(readPromptBindings(workflow)).toContainEqual({ nodeId: '11', inputName: 'text', binding: 'positive' });
    for (const id of ['1', '4', '7', '14', '16']) expect(workflow[id]).toEqual(prior[id]);
    expect(migrateBuiltinMossDirectPrompt(migrated)).toBe(migrated);
  });

  it('直连图的动态画布不可静态读取时，漫画仍使用自然语言出图', () => {
    const workflow = createWorkflow();
    workflow['17'] = { class_type: 'ResolutionSelector', inputs: { megapixels: 1.5, multiple: 16 } };
    workflow['9'].inputs.width = ['17', 0];
    workflow['9'].inputs.height = ['17', 1];
    expect(listResolutionTargets(workflow)).toEqual([]);
    expect(resolveTestWorkflow(workflow).layoutMode).toBe('caption');
  });

  it('仍兼容自定义旧原生链，不改动其相对坐标与台词', () => {
    const workflow = createLegacyWorkflow();
    const route = readMossWorkflowPromptRoute(workflow)!;
    applyMossWorkflowLayout(workflow, route, JSON.stringify({
      summary: { caption: 'One comic panel' },
      items: [{ label: 'text', caption: 'Dialogue', text: '晚上好。', bbox: [20, 40, 300, 500] }],
      bbox_coord_space: MOSS_NATIVE_LAYOUT_COORD_SPACE,
      bbox_format: 'yxyx',
    }));
    expect(route.concatNode.inputs.string_b).toBe('One comic panel');
    expect(route.layoutNode.inputs.element).toEqual({ __value__: [
      { type: 'text', desc: 'Dialogue', text: '晚上好。', bbox: [20, 40, 300, 500] },
    ] });
  });
});
