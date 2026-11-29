<template>
  <h2 class="cv-section-title">漫画工作流</h2>
  <div class="cv-section-body mb-(--cv-space-5xl)">
    <div class="cv-field">
      <label for="cv-comic-workflow">MOSS 工作流</label>
      <Select
        input-id="cv-comic-workflow"
        :model-value="settings.comic.workflowPresetId || null"
        :options="workflows"
        option-label="name"
        option-value="id"
        placeholder="选择内置或自定义的 MOSS 工作流"
        :show-clear="Boolean(settings.comic.workflowPresetId)"
        empty-message="请在 ComfyUI 工作流管理中导入 MOSS 工作流"
        fluid
        @update:model-value="updateWorkflow"
      />
      <div class="cv-field-hint">内置 MOSS 单采可在 ComfyUI 工作流管理的「导入默认工作流」中添加，也可导入自己的工作流。这里的选择不影响选段生图。</div>
    </div>
    <p v-if="canvasSource?.mode === 'native'" class="cv-field-hint">画布由 MOSS 工作流读取实际宽高，无需选择尺寸节点。修改绑定后请保存设置。</p>
    <div v-else-if="canvasOptions.length" class="cv-field">
      <label for="cv-comic-workflow-canvas">生成画布</label>
      <Select
        input-id="cv-comic-workflow-canvas"
        :model-value="activeCanvasKey"
        :options="canvasOptions"
        option-label="label"
        option-value="key"
        placeholder="选择初始画布所在的尺寸节点"
        fluid
        @update:model-value="value => settings.comic.resolutionTargetKey = value ?? ''"
      />
      <div class="cv-field-hint">可选：选择出图用的画布，以精确定位分格和文字。不能确定尺寸时会使用自然语言提示。</div>
    </div>
    <p v-else-if="canvasSource?.mode === 'absolute'" class="cv-field-hint">读不到画布尺寸时，使用自然语言漫画提示词继续出图。</p>
  </div>
</template>

<script setup lang="ts">
import { describeComicWorkflowCanvas, listComicWorkflowPresets } from '@/services/comic/workflow';
import { useSettingsStore } from '@/store/settings';

const { settings } = useSettingsStore();
const workflows = computed(() => listComicWorkflowPresets(settings.comfyui));
const currentWorkflow = computed(() => workflows.value.find(preset => preset.id === settings.comic.workflowPresetId));
const canvasSource = computed(() => {
  const workflow = currentWorkflow.value;
  if (!workflow) return null;
  try {
    return describeComicWorkflowCanvas(workflow.workflowJson);
  } catch {
    return null;
  }
});
const canvasOptions = computed(() => {
  const source = canvasSource.value;
  return source?.mode === 'absolute' ? source.targets.map(({ key, nodeId, title, width, height }) => ({
    key,
    label: `#${nodeId} ${title} · ${width} × ${height}`,
  })) : [];
});
const activeCanvasKey = computed(() => canvasOptions.value.find(option => option.key === settings.comic.resolutionTargetKey)?.key
  ?? (canvasOptions.value.length === 1 ? canvasOptions.value[0].key : null),
);

function updateWorkflow(id: string | null): void {
  settings.comic.workflowPresetId = id ?? '';
  settings.comic.resolutionTargetKey = '';
}
</script>
