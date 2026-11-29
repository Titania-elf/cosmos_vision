<template>
  <section class="cv-style-loras" aria-labelledby="cv-style-lora-title">
    <div class="cv-style-section-title">
      <h3 id="cv-style-lora-title">LoRA 库</h3>
      <button type="button" class="cv-style-button" :disabled="loading || !url.trim()" @click="reloadLibrary">
        <i class="fa-solid fa-rotate-right" aria-hidden="true" />刷新
      </button>
    </div>
    <label v-if="nodes.length > 1" class="cv-style-field">
      <span>本次写入节点</span>
      <select v-model="nodeId" class="cv-style-input">
        <option value="" disabled>选择一个 LoRA 加载节点</option>
        <option v-for="node in nodes" :key="node.id" :value="node.id">#{{ node.id }} {{ node.label }}</option>
      </select>
    </label>
    <p v-else-if="nodes.length === 1" class="cv-style-hint">本次可覆盖 #{{ nodes[0].id }} {{ nodes[0].label }}。</p>
    <p v-else class="cv-style-hint">所选工作流没有兼容的 LoRA Manager 加载节点，仍可用提示词试图。</p>
    <input v-model="search" class="cv-style-input" type="search" aria-label="搜索 LoRA 文件" placeholder="搜索 LoRA 文件名或目录" />
    <p v-if="loading" class="cv-style-hint" role="status">正在拉取 LoRA 库…</p>
    <p v-else-if="libraryError" class="cv-style-hint" role="status">{{ libraryError }}</p>
    <p v-else-if="!matches.length" class="cv-style-hint">{{ search.trim() ? '没有匹配的 LoRA。' : '服务没有返回 LoRA 文件。' }}</p>
    <ul v-if="matches.length" class="cv-style-library custom-scrollbar" aria-label="可选 LoRA">
      <li v-for="name in matches.slice(0, 60)" :key="name">
        <button
          type="button"
          class="cv-style-library-item"
          :title="isAmbiguous(name) ? 'LoRA Manager 无法区分这些同名文件' : name"
          :disabled="!nodeId || selectedNames.has(name) || isAmbiguous(name)"
          @click="addLora(name)"
        >
          <span>{{ name }}</span>
          <small v-if="selectedNames.has(name)">已添加</small>
          <small v-else-if="isAmbiguous(name)">同名</small>
          <i v-else class="fa-solid fa-plus" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <p v-if="matches.length > 60" class="cv-style-hint">显示前 60 项，输入关键词继续筛选。</p>
    <p v-if="nodes.length > 1 && !nodeId" class="cv-style-hint">选择加载节点后可以添加 LoRA。</p>

    <div v-if="loras.length" class="cv-style-stack">
      <h4>本次 LoRA</h4>
      <ul>
        <li v-for="lora in loras" :key="lora.id" class="cv-style-stack-row">
          <label class="cv-style-stack-name" :title="lora.name">
            <input v-model="lora.enabled" type="checkbox" :aria-label="`启用 ${lora.name}`" />
            <span>{{ formatLoraDisplayName(lora.name) }}</span>
          </label>
          <input v-model.number="lora.strength" type="number" step="any" class="cv-style-input cv-style-weight" :aria-label="`${lora.name} 强度`" :disabled="!lora.enabled" />
          <button type="button" class="cv-style-button cv-style-button--icon" :aria-label="`移除 ${lora.name}`" :title="`移除 ${lora.name}`" @click="removeLora(lora.id)">
            <i class="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <label class="cv-style-check"><input v-model="autoTriggerWords" type="checkbox" />自动补上已启用 LoRA 的触发词</label>
    </div>
    <p v-if="nodes.length" class="cv-style-hint">未添加时沿用工作流；全部取消勾选则清空所选节点。其他节点不变。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import type { ComfyUILoraSetting } from '@/constants/comfyui';
import { fetchComfyUILoraNames } from '@/services/comfyui/api';
import { normalizeLoraManagerName } from '@/services/comfyui/lora-adapter';
import { formatLoraDisplayName } from '@/services/comfyui/lora-presets';

const props = defineProps<{ url: string; nodes: readonly { id: string; label: string }[] }>();
const nodeId = defineModel<string>('nodeId', { required: true });
const loras = defineModel<ComfyUILoraSetting[]>('loras', { required: true });
const autoTriggerWords = defineModel<boolean>('autoTriggerWords', { required: true });
const loading = ref(false);
const libraryError = ref('');
const library = shallowRef<string[]>([]);
const search = ref('');
const selectedNames = computed(() => new Set(loras.value.map(lora => lora.name)));
const ambiguousNames = computed(() => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of library.value) {
    const key = normalizeLoraManagerName(item).toLowerCase();
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return duplicates;
});
const matches = computed(() => {
  const term = search.value.trim().toLowerCase();
  return term ? library.value.filter(name => name.toLowerCase().includes(term)) : library.value;
});
let request: AbortController | null = null;

function isAmbiguous(name: string): boolean {
  return ambiguousNames.value.has(normalizeLoraManagerName(name).toLowerCase());
}

async function reloadLibrary(): Promise<void> {
  request?.abort();
  const url = props.url.trim();
  libraryError.value = '';
  if (!url) {
    loading.value = false;
    libraryError.value = '先在插件设置中填写 ComfyUI 地址。';
    return;
  }
  const controller = new AbortController();
  request = controller;
  loading.value = true;
  try {
    const names = await fetchComfyUILoraNames({ url }, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]));
    if (request === controller && !controller.signal.aborted) {
      library.value = [...new Set(names)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }
  } catch {
    if (request === controller && !controller.signal.aborted) libraryError.value = 'LoRA 库拉取失败，可以刷新重试。';
  } finally {
    if (request === controller && !controller.signal.aborted) loading.value = false;
  }
}

function addLora(name: string): void {
  if (!props.nodes.some(node => node.id === nodeId.value) || selectedNames.value.has(name) || isAmbiguous(name)) return;
  loras.value = [...loras.value, { id: name, name, strength: 1, enabled: true }];
}

function removeLora(id: string): void {
  loras.value = loras.value.filter(lora => lora.id !== id);
}

watch(() => props.url, () => {
  library.value = [];
  void reloadLibrary();
}, { immediate: true });
onUnmounted(() => request?.abort());
</script>
