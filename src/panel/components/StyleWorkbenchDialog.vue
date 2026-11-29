<template>
  <Dialog
    v-model:visible="visible"
    modal
    block-scroll
    append-to="body"
    :base-z-index="30000"
    :show-header="false"
    :draggable="false"
    :content-style="dialogContentStyle"
    class="cv-style-dialog cosmos-vision-root"
    :class="{ [DARK_CLASS]: darkMode }"
    aria-label="画风调试台"
  >
    <div class="cv-style-workbench">
      <div class="cv-style-shell" :inert="!!zoomSample">
        <header class="cv-style-header">
          <div class="cv-style-title">
            <h2>画风调试台</h2>
            <p>用同一场景对比不同画风，不改现用设置。</p>
          </div>
          <div class="cv-style-source" role="group" aria-label="生图来源">
            <button v-for="option in sourceOptions" :key="option.id" type="button" :aria-pressed="source === option.id" :disabled="busy" @click="source = option.id">
              {{ option.label }}
            </button>
          </div>
          <button type="button" class="cv-style-button cv-style-button--icon cv-style-close" aria-label="关闭画风调试台" title="关闭" @click="open = false">
            <i class="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </header>

        <div class="cv-style-mobile-nav" role="group" aria-label="调试台视图">
          <button type="button" :aria-pressed="mobileView === 'controls'" @click="mobileView = 'controls'">调参</button>
          <button type="button" :aria-pressed="mobileView === 'results'" @click="mobileView = 'results'">
            结果<span v-if="busy" class="cv-style-running-dot" aria-label="正在出图" />
          </button>
        </div>

        <div class="cv-style-layout" :class="`cv-style-layout--${mobileView}`">
          <form class="cv-style-controls" novalidate @submit.prevent="generateSample">
            <div class="cv-style-fields custom-scrollbar">
              <section class="cv-style-engine" aria-label="本次生图参数">
                <label v-if="source === 'comfyui'" class="cv-style-field">
                  <span>工作流</span>
                  <select v-model="workflowId" class="cv-style-input">
                    <option value="">跟随当前工作流</option>
                    <option v-for="preset in settings.comfyui.workflowPresets.presets" :key="preset.id" :value="preset.id">{{ preset.name }}</option>
                  </select>
                </label>
                <label v-else class="cv-style-field">
                  <span>模型</span>
                  <select v-model="novelAIModel" class="cv-style-input">
                    <option v-for="model in NOVELAI_MODELS" :key="model.value" :value="model.value">{{ model.label }}</option>
                  </select>
                </label>
                <div class="cv-style-engine-meta" :title="engineLabel">
                  <strong>{{ engineLabel }}</strong>
                  <span>{{ engineResolution }}<template v-if="source === 'novelai'"> · {{ settings.novelai.steps }} 步</template></span>
                </div>
                <p v-if="workflowIssue" class="cv-style-hint" role="status">{{ workflowIssue }}</p>
                <p v-else-if="source === 'comfyui' && workflowDetails?.hasPicker" class="cv-style-hint">此图含人工选图节点，运行到该节点时可能等待确认，建议选无需交互的图。</p>
              </section>

              <StyleWorkbenchLoras
                v-if="source === 'comfyui'"
                v-model:node-id="loraNodeId"
                v-model:loras="loras"
                v-model:auto-trigger-words="autoTriggerWords"
                :url="settings.comfyui.url"
                :nodes="loraNodes"
              />
              <section v-else class="cv-style-artist" aria-labelledby="cv-style-artist-title">
                <div>
                  <h3 id="cv-style-artist-title">画师标签</h3>
                  <p class="cv-style-hint">复制喜欢的画师 ID 或标签，粘到正面提示词。</p>
                </div>
                <a class="cv-style-button cv-style-button--accent" :href="STYLE_ARTIST_DIRECTORY_URL" target="_blank" rel="noopener noreferrer">
                  查找 NAI5 画师<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
                </a>
              </section>

              <section class="cv-style-prompts" aria-label="提示词输入">
                <label class="cv-style-field">
                  <span>正面提示词</span>
                  <textarea v-model="draft.positivePrompt" class="cv-style-input" rows="5" placeholder="写一个容易比较画风的场景" spellcheck="false" />
                </label>
                <label class="cv-style-field">
                  <span>负面提示词</span>
                  <textarea v-model="draft.negativePrompt" class="cv-style-input" rows="2" placeholder="可留空" spellcheck="false" />
                </label>
              </section>
            </div>
            <div class="cv-style-submit">
              <div class="cv-style-submit-note">
                <span v-if="activeLock"><i class="fa-solid fa-lock" aria-hidden="true" /> 已锁定种子</span>
                <span v-else-if="source === 'comfyui' && autoTriggerWords && loras.some(lora => lora.enabled)">手填提示词 + LoRA 触发词</span>
                <span v-else>使用本次手填提示词</span>
                <small>{{ source === 'comfyui' ? '工作流若产出多张，仅展示第一张。' : '不追加质量词或全局负面预设。' }}</small>
              </div>
              <button type="submit" class="cv-style-button cv-style-button--primary" :disabled="!canGenerate">
                {{ busy ? '正在生成…' : '生一张' }}<i v-if="!busy" class="fa-solid fa-arrow-right" aria-hidden="true" />
              </button>
            </div>
          </form>

          <section class="cv-style-results" aria-label="画风对照">
            <header class="cv-style-results-toolbar">
              <div><h3>画风对照</h3><p class="cv-style-hint">设为基准后，再换风格生一张。</p></div>
              <div class="cv-style-result-actions">
                <button v-if="latest" type="button" class="cv-style-button cv-style-button--accent" :disabled="baseline === latest" @click="setBaseline">
                  <i class="fa-regular fa-bookmark" aria-hidden="true" />{{ baseline === latest ? '已设为基准' : '设为基准' }}
                </button>
                <button v-if="latest || activeLock" type="button" class="cv-style-button" :disabled="!activeLock && !seedCandidate" @click="toggleSeedLock">
                  <i class="fa-solid" :class="activeLock ? 'fa-lock-open' : 'fa-lock'" aria-hidden="true" />{{ lockButtonLabel }}
                </button>
                <button v-if="baseline" type="button" class="cv-style-button" @click="baselines[source] = null">清除基准</button>
              </div>
            </header>
            <p v-if="busy" class="cv-style-message" role="status"><span class="cv-style-running-dot" aria-hidden="true" />{{ progressLabel }}</p>
            <p v-if="errors[source]" class="cv-style-message cv-style-message--error" role="alert">{{ errors[source] }}</p>
            <div class="cv-style-results-scroll custom-scrollbar">
              <div v-if="!cards.length" class="cv-style-empty">
                <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
                  <rect x="5" y="9" width="30" height="25" rx="4" /><path d="M13 38a4 4 0 0 0 4 4h22a4 4 0 0 0 4-4V19a4 4 0 0 0-4-4M5 28l9-8 6 5 5-4 10 7" />
                  <circle cx="25" cy="16" r="2.5" />
                </svg>
                <h4>{{ busy ? '正在生成第一张样本' : '还没有样本' }}</h4>
                <p>{{ busy ? '成图后会显示在这里。' : '先填提示词，再点「生一张」。' }}</p>
                <button v-if="!busy" type="button" class="cv-style-button cv-style-empty-back" @click="mobileView = 'controls'">回到调参</button>
              </div>
              <div v-else class="cv-style-comparison" :class="{ 'cv-style-comparison--paired': cards.length > 1 }">
                <article v-for="card in cards" :key="card.label" class="cv-style-sample">
                  <div class="cv-style-sample-title">
                    <strong>{{ card.label }}</strong>
                    <span :title="card.sample.modelLabel">{{ card.sample.modelLabel }}<template v-if="card.sample.resolution"> · {{ formatResolution(card.sample.resolution) }}</template></span>
                  </div>
                  <button type="button" class="cv-style-sample-image" :aria-label="`放大${card.label}图`" @click="openZoom(card.sample, $event)">
                    <img :src="card.url" :alt="`${card.label}画风样本`" />
                  </button>
                  <details class="cv-style-sample-details">
                    <summary>本次请求详情</summary>
                    <dl>
                      <dt>正面提示词</dt><dd>{{ card.sample.positivePrompt || '（空）' }}</dd>
                      <dt>负面提示词</dt><dd>{{ card.sample.negativePrompt || '（空）' }}</dd>
                      <dt>种子</dt><dd>{{ describeSeed(card.sample.seedLock) }}</dd>
                      <template v-if="source === 'comfyui'">
                        <dt>本次覆盖的 LoRA</dt>
                        <dd v-if="!card.sample.loraNodes.length">未覆盖，沿用工作流</dd>
                        <dd v-for="group in card.sample.loraNodes" :key="group.nodeId">
                          #{{ group.nodeId }} {{ group.loras.map(lora => `${lora.name} × ${lora.strength}`).join('、') || '已清空' }}
                        </dd>
                      </template>
                    </dl>
                  </details>
                </article>
              </div>
              <p v-if="latest && latest.outputCount > 1" class="cv-style-extra" role="status">工作流返回 {{ latest.outputCount }} 张，调试台只显示第一张。</p>
            </div>
          </section>
        </div>
      </div>

      <section v-if="zoomSample" class="cv-style-zoom" aria-label="放大画风样本" @keydown.esc.stop.prevent="closeZoom">
        <div class="cv-style-zoom-toolbar">
          <button ref="backFromZoom" type="button" class="cv-style-button" @click="closeZoom"><i class="fa-solid fa-arrow-left" aria-hidden="true" />返回对照</button>
          <div class="cv-style-result-actions" aria-label="缩放">
            <button type="button" class="cv-style-button cv-style-button--icon" aria-label="缩小" :disabled="zoomScale <= 1" @click="zoomScale -= 0.5"><i class="fa-solid fa-minus" aria-hidden="true" /></button>
            <button type="button" class="cv-style-button cv-style-button--icon" aria-label="放大" :disabled="zoomScale >= 3" @click="zoomScale += 0.5"><i class="fa-solid fa-plus" aria-hidden="true" /></button>
          </div>
        </div>
        <div class="cv-style-zoom-stage custom-scrollbar" tabindex="0" role="region" aria-label="滚动查看样本细节">
          <img :src="zoomUrl" alt="画风样本大图" :style="{ width: `calc(min(100%, 44rem) * ${zoomScale})` }" draggable="false" />
        </div>
      </section>
    </div>
  </Dialog>
</template>

<script setup lang="ts">
import { useObjectUrl } from '@vueuse/core';
import { storeToRefs } from 'pinia';
import { computed, nextTick, reactive, ref, shallowReactive, shallowRef, watch } from 'vue';

import type { ComfyUILoraSetting, ImageSource } from '@/constants/comfyui';
import { DARK_CLASS } from '@/constants/default-settings';
import { NOVELAI_MODELS, type NovelAIModel } from '@/constants/novelai';
import StyleWorkbenchLoras from '@/panel/components/StyleWorkbenchLoras.vue';
import '@/panel/styles/style-workbench.css';
import type { ComfyUIProgress } from '@/services/comfyui/progress-ws';
import type { ImagePromptPair } from '@/services/image-prompt/presets';
import {
  generateStyleComfyUI,
  generateStyleNovelAI,
  readStyleWorkflowDetails,
  STYLE_ARTIST_DIRECTORY_URL,
  styleComfyBasis,
  styleNovelAIBasis,
  type StyleSeedLock,
  type StyleWorkbenchResult,
} from '@/services/style-workbench';
import { useSettingsStore } from '@/store/settings';

const open = defineModel<boolean>('open', { default: false });
const settingsStore = useSettingsStore();
const { savedSettings: settings } = settingsStore;
const { darkMode } = storeToRefs(settingsStore);
const visible = computed({ get: () => open.value && settings.enabled, set: (value: boolean) => { open.value = value; } });
const dialogContentStyle = { padding: '0', display: 'flex', flex: '1', minHeight: '0', overflow: 'hidden' } as const;
const sourceOptions = [{ id: 'comfyui', label: 'ComfyUI' }, { id: 'novelai', label: 'NovelAI' }] as const;
const source = ref<ImageSource>(settings.imageSource);
const mobileView = ref<'controls' | 'results'>('controls');
const workflowId = ref('');
const novelAIModel = ref<NovelAIModel>(settings.novelai.model);
const drafts = reactive<Record<ImageSource, ImagePromptPair>>({
  comfyui: { positivePrompt: '', negativePrompt: '' },
  novelai: { positivePrompt: '', negativePrompt: '' },
});
const draft = computed(() => drafts[source.value]);
const workflow = computed(() => {
  const presets = settings.comfyui.workflowPresets;
  return workflowId.value
    ? presets.presets.find(preset => preset.id === workflowId.value)
    : presets.presets.find(preset => preset.id === presets.activePresetId) ?? presets.presets[0];
});
const workflowDetails = computed(() => {
  try { return workflow.value ? readStyleWorkflowDetails(workflow.value) : null; }
  catch { return null; }
});
const workflowIssue = computed(() => {
  if (source.value !== 'comfyui') return '';
  if (!settings.comfyui.url.trim()) return '请先配置 ComfyUI 地址。';
  if (!workflow.value) return '请先添加或选择一个 ComfyUI 工作流。';
  if (!workflowDetails.value) return '这个工作流无法解析，请换一个工作流。';
  return workflowDetails.value.hasImageBindings ? '此图绑定了聊天图片或头像，调试台只使用不上传聊天图片的工作流。' : '';
});
const loraNodes = computed(() => workflowDetails.value?.loraNodes ?? []);
const selectedNodeId = ref('');
const loraNodeId = computed({
  get: () => loraNodes.value.length === 1 ? loraNodes.value[0].id : selectedNodeId.value,
  set: (value: string) => { selectedNodeId.value = value; },
});
const loras = ref<ComfyUILoraSetting[]>([]);
const autoTriggerWords = ref(false);
const comfyBasis = computed(() => workflow.value ? styleComfyBasis(settings.comfyui.url, workflow.value) : '');
const basis = computed(() => source.value === 'comfyui' ? comfyBasis.value : styleNovelAIBasis(settings.novelai, novelAIModel.value));
const engineLabel = computed(() => source.value === 'novelai'
  ? NOVELAI_MODELS.find(model => model.value === novelAIModel.value)?.label ?? novelAIModel.value
  : workflowDetails.value?.models.join(' / ') || workflow.value?.name || '未选工作流',
);
const engineResolution = computed(() => source.value === 'novelai'
  ? formatResolution(settings.novelai)
  : workflowDetails.value?.resolution ? formatResolution(workflowDetails.value.resolution) : '尺寸由工作流决定',
);

const results = shallowReactive<Record<ImageSource, StyleWorkbenchResult | null>>({ comfyui: null, novelai: null });
const baselines = shallowReactive<Record<ImageSource, StyleWorkbenchResult | null>>({ comfyui: null, novelai: null });
const locks = shallowReactive<Record<ImageSource, StyleSeedLock | null>>({ comfyui: null, novelai: null });
const errors = reactive({ comfyui: '', novelai: '' });
const busy = ref(false);
const progress = shallowRef<ComfyUIProgress | null>(null);
const latest = computed(() => results[source.value]);
const baseline = computed(() => baselines[source.value]);
const latestUrl = useObjectUrl(computed(() => latest.value?.imageBlob));
const baselineUrl = useObjectUrl(computed(() => baseline.value?.imageBlob));
const cards = computed(() => {
  const list: { label: string; url: string; sample: StyleWorkbenchResult }[] = [];
  if (baseline.value && baseline.value !== latest.value && baselineUrl.value) {
    list.push({ label: '基准', url: baselineUrl.value, sample: baseline.value });
  }
  if (latest.value && latestUrl.value) {
    list.push({ label: latest.value === baseline.value ? '基准' : '本次', url: latestUrl.value, sample: latest.value });
  }
  return list;
});
const activeLock = computed(() => {
  const lock = locks[source.value];
  return lock?.basis === basis.value ? lock : undefined;
});
const seedCandidate = computed(() => [baseline.value?.seedLock, latest.value?.seedLock].find(lock => lock?.basis === basis.value));
const lockButtonLabel = computed(() => {
  if (activeLock.value) return '解锁种子';
  if (!seedCandidate.value) return latest.value?.seedLock ? '配置已变化' : '种子不可锁定';
  return seedCandidate.value === baseline.value?.seedLock ? '锁定基准种子' : '锁定种子';
});
const canGenerate = computed(() => Boolean(
  !busy.value && !workflowIssue.value && (draft.value.positivePrompt.trim() || draft.value.negativePrompt.trim())
  && (source.value !== 'comfyui' || !loras.value.length || loraNodeId.value),
));
const progressLabel = computed(() => progress.value
  ? `ComfyUI 采样 ${progress.value.value} / ${progress.value.max}`
  : `${source.value === 'comfyui' ? 'ComfyUI' : 'NovelAI'} 正在生成样本…`,
);
const zoomSample = shallowRef<StyleWorkbenchResult | null>(null);
const zoomUrl = useObjectUrl(computed(() => zoomSample.value?.imageBlob));
const zoomScale = ref(1.5);
const backFromZoom = ref<HTMLButtonElement | null>(null);
let zoomTrigger: HTMLButtonElement | null = null;
let initialized = false;

function formatResolution(size: { width: number; height: number }): string {
  return `${size.width} × ${size.height}`;
}

function describeSeed(lock: StyleSeedLock | undefined): string {
  if (!lock) return '工作流未提供可锁定的数字种子';
  if (lock.source === 'novelai') return String(lock.seed);
  return lock.seeds.map(seed => `#${seed.nodeId}.${seed.inputName}: ${seed.value}`).join('，');
}

function setBaseline(): void {
  baselines[source.value] = latest.value;
}

function toggleSeedLock(): void {
  locks[source.value] = activeLock.value ? null : seedCandidate.value ?? null;
}

async function generateSample(): Promise<void> {
  if (!canGenerate.value) return;
  const requestedSource = source.value;
  const prompts = { ...draft.value };
  const lock = activeLock.value;
  errors[requestedSource] = '';
  busy.value = true;
  progress.value = null;
  mobileView.value = 'results';
  try {
    if (requestedSource === 'comfyui') {
      const preset = workflow.value;
      if (!preset) throw new Error('请先选择工作流。');
      results.comfyui = await generateStyleComfyUI(_.cloneDeep(settings.comfyui), {
        ...prompts,
        workflow: _.cloneDeep(preset),
        loraNodeId: loraNodeId.value,
        loras: _.cloneDeep(loras.value),
        autoTriggerWords: autoTriggerWords.value,
        seedLock: lock,
      }, value => { progress.value = value; });
    } else {
      results.novelai = await generateStyleNovelAI(_.cloneDeep(settings.novelai), novelAIModel.value, prompts, lock);
    }
  } catch (error) {
    errors[requestedSource] = error instanceof Error ? error.message : '生图失败，已保留上一张样本。';
  } finally {
    progress.value = null;
    busy.value = false;
  }
}

async function openZoom(sample: StyleWorkbenchResult, event: MouseEvent): Promise<void> {
  zoomTrigger = event.currentTarget as HTMLButtonElement;
  zoomSample.value = sample;
  zoomScale.value = 1.5;
  await nextTick();
  backFromZoom.value?.focus();
}

async function closeZoom(): Promise<void> {
  zoomSample.value = null;
  await nextTick();
  zoomTrigger?.focus({ preventScroll: true });
  zoomTrigger = null;
}

watch(comfyBasis, () => {
  selectedNodeId.value = '';
  loras.value = [];
});
watch(visible, isVisible => {
  if (!isVisible) {
    zoomSample.value = null;
    zoomTrigger = null;
  } else if (!initialized) {
    source.value = settings.imageSource;
    novelAIModel.value = settings.novelai.model;
    initialized = true;
  }
});
watch(() => settings.enabled, enabled => { if (!enabled) open.value = false; });
</script>
