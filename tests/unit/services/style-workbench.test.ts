import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ComfyUIWorkflowPreset } from '@/constants/comfyui';
import { DEFAULT_SETTINGS } from '@/constants/default-settings';
import type { ComfyUIResolvedRequest, ComfyUIWorkflow } from '@/services/comfyui/types';
import { generateStyleComfyUI, generateStyleNovelAI, readStyleComfySeeds, styleNovelAIBasis } from '@/services/style-workbench';

const mocks = vi.hoisted(() => ({ comfyui: vi.fn(), novelai: vi.fn() }));
vi.mock('@/services/comfyui/api', () => ({ generateComfyUIImagesFromResolvedRequest: mocks.comfyui }));
vi.mock('@/services/comfyui/object-info', () => ({ getCachedComfyUIObjectInfo: () => null, fetchComfyUIObjectInfo: async () => null }));
vi.mock('@/services/novelai/api', () => ({ generateNovelAIImageFromPrompts: mocks.novelai }));

function createGraph(): ComfyUIWorkflow {
  return {
    '1': { class_type: 'Lora Loader (LoraManager)', inputs: { text: '<lora:existing:1>', loras: { __value__: [] } } },
    '2': { class_type: 'Lora Loader (LoraManager)', inputs: { text: '', loras: { __value__: [] } } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: '' }, _meta: { cosmosVision: { promptBindings: { text: 'positive' } } } },
    '4': { class_type: 'CLIPTextEncode', inputs: { text: '' }, _meta: { cosmosVision: { promptBindings: { text: 'negative' } } } },
    '5': { class_type: 'KSampler', inputs: { seed: 41 }, _meta: { cosmosVision: { seedModes: { seed: 'increment' } } } },
    '6': { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 4 } },
    '7': { class_type: 'PreviewImage', inputs: { images: ['5', 0] }, _meta: { cosmosVision: { imageOutput: true } } },
  };
}

function createPreset(graph = createGraph()): ComfyUIWorkflowPreset {
  return { id: 'style-test', name: '风格测试图', workflowJson: JSON.stringify(graph), favoriteNodeIds: [] };
}

const prompts = { positivePrompt: 'blue room', negativePrompt: 'text' };

beforeEach(() => {
  mocks.comfyui.mockReset().mockResolvedValue([new Blob(['sample'])]);
  mocks.novelai.mockReset();
});

describe('画风调试台', () => {
  it('只覆盖显式选中的 LoRA 节点，保留其他节点和已保存的图', async () => {
    const preset = createPreset();
    const before = preset.workflowJson;
    const output = await generateStyleComfyUI({ ...DEFAULT_SETTINGS.comfyui, url: 'http://localhost:8188' }, {
      ...prompts,
      workflow: preset,
      loraNodeId: '2',
      loras: [{ id: 'custom', name: 'styles/ink.safetensors', strength: 0.7, enabled: true }],
      autoTriggerWords: false,
    });
    const request = mocks.comfyui.mock.calls[0][1] as ComfyUIResolvedRequest;
    expect(request.workflow['1'].inputs.text).toBe('<lora:existing:1>');
    expect(request.workflow['2'].inputs.text).toBe('<lora:ink:0.7>');
    expect(request.workflow['3'].inputs.text).toBe(prompts.positivePrompt);
    expect(request.workflow['4'].inputs.text).toBe(prompts.negativePrompt);
    expect(request.workflow['6'].inputs.batch_size).toBe(1);
    expect(output.seedLock).toMatchObject({ source: 'comfyui', seeds: [{ nodeId: '5', inputName: 'seed', value: 41 }] });
    expect(preset.workflowJson).toBe(before);
  });

  it('不把运行时种子连线或随机标记报告为可锁定种子', () => {
    const graph = createGraph();
    graph['5'].inputs.seed = ['8', 0];
    expect(readStyleComfySeeds(graph)).toBeUndefined();
    graph['5'].inputs.seed = -1;
    expect(readStyleComfySeeds(graph)).toBeUndefined();
  });

  it('NovelAI 直接发送手填提示词，关闭默认质量词并使用本次锁定的种子', async () => {
    const settings = { ...DEFAULT_SETTINGS.novelai, qualityPreset: 'Standard' as const, ucPreset: 'Heavy' as const, seed: null };
    mocks.novelai.mockResolvedValue({
      imageBlob: new Blob(['sample']),
      snapshot: { ...prompts, model: settings.model, width: settings.width, height: settings.height, seed: 123 },
    });
    const result = await generateStyleNovelAI(settings, settings.model, prompts, {
      source: 'novelai', basis: styleNovelAIBasis(settings, settings.model), seed: 123,
    });
    expect(mocks.novelai).toHaveBeenCalledWith(expect.objectContaining({ imageCount: 1, qualityPreset: 'None', ucPreset: 'None', seed: 123 }), prompts);
    expect(result.positivePrompt).toBe(prompts.positivePrompt);
    expect(settings).toMatchObject({ qualityPreset: 'Standard', ucPreset: 'Heavy', seed: null });
  });
});
