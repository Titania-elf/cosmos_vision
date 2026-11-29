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
    class="cv-comic-dialog cosmos-vision-root"
    :class="{ [DARK_CLASS]: darkMode }"
    aria-label="漫画台"
  >
    <section class="cv-comic-workbench">
      <header class="cv-comic-header">
        <div class="cv-comic-heading">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
            <rect x="4" y="3.5" width="16" height="17" rx="3" />
            <path d="M4 10.5h16m-9 0v10" />
          </svg>
          <h2>漫画台</h2>
        </div>
        <div v-if="scope" class="cv-comic-toolbar">
          <button
            type="button"
            class="cv-comic-button cv-comic-button--quiet cv-comic-shelf-toggle"
            :aria-expanded="shelfOpen"
            aria-controls="cv-comic-shelf"
            @click="shelfOpen = !shelfOpen; if (shelfOpen) composerOpen = false"
          ><i class="fa-solid fa-list-ul" aria-hidden="true" />本聊天漫画</button>
          <button
            v-if="canCreate"
            type="button"
            class="cv-comic-button cv-comic-button--tint"
            :aria-expanded="composerOpen"
            aria-controls="cv-comic-composer"
            @click="toggleComposer"
          ><i class="fa-solid" :class="composerOpen ? 'fa-minus' : 'fa-plus'" aria-hidden="true" />新建漫画</button>
        </div>
        <button type="button" class="cv-comic-button cv-comic-button--icon cv-comic-close" aria-label="关闭漫画台" title="关闭" @click="open = false">
          <i class="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      </header>

      <form v-if="composerOpen && canCreate" id="cv-comic-composer" class="cv-comic-composer" @submit.prevent="submitComposer">
        <div class="cv-comic-source-field">
          <label for="cv-comic-source">作画楼层</label>
          <select id="cv-comic-source" ref="sourceSelect" class="cv-comic-select" :value="selectedTarget?.key ?? ''" @change="selectTarget">
            <option value="" disabled>选择一条 AI 回复</option>
            <option v-for="target in targets" :key="target.key" :value="target.key">{{ describeReply(target.reply) }}</option>
          </select>
          <p v-if="selectedTarget" class="cv-comic-source-preview">{{ sourcePreview || '这条回复没有可读的正文。' }}</p>
          <p v-else-if="targetKey" class="cv-comic-source-preview">原先选中的回复已变化，请重新选择楼层。</p>
          <p v-else class="cv-comic-source-preview">暂无可选的已完成 AI 回复。</p>
          <button v-if="hasEarlierFloors" type="button" class="cv-comic-button cv-comic-button--quiet cv-comic-load-more" :disabled="loadingEarlier" @click="loadEarlierFloors">
            <i class="fa-solid fa-clock-rotate-left" aria-hidden="true" />{{ loadingEarlier ? '正在加载…' : '加载更早楼层' }}
          </button>
        </div>
        <div class="cv-comic-create-controls">
          <fieldset class="cv-comic-count">
            <legend>漫画页数</legend>
            <div class="cv-comic-count-options">
              <label v-for="count in pageOptions" :key="count">
                <input v-model.number="pageCount" type="radio" name="cv-comic-page-count" :value="count" />
                <span>{{ count }}</span>
              </label>
            </div>
          </fieldset>
          <button type="submit" class="cv-comic-button cv-comic-button--primary" :disabled="!selectedTarget || !sourcePreview || targetBusy || !isComicPageCount(pageCount)">
            开始生成<i class="fa-solid fa-arrow-right" aria-hidden="true" />
          </button>
        </div>
        <p v-if="composerError || targetBusy" class="cv-comic-form-note" :role="composerError ? 'alert' : 'status'">
          {{ composerError || '这个回复版本已有漫画在生成。' }}
        </p>
      </form>

      <div v-if="scope" class="cv-comic-body" :class="{ 'cv-comic-body--shelf-open': shelfOpen }">
        <aside id="cv-comic-shelf" class="cv-comic-shelf" aria-label="本聊天漫画">
          <div class="cv-comic-shelf-title"><h3>本聊天漫画</h3><span>{{ shelfEntries.length }} 批</span></div>
          <div class="cv-comic-shelf-scroll custom-scrollbar">
            <p v-if="!shelfEntries.length" class="cv-comic-shelf-empty">还没有保存的漫画。</p>
            <section v-for="group in shelfGroups" :key="group.mesId" class="cv-comic-shelf-group">
              <h4>第 {{ group.mesId }} 楼</h4>
              <button
                v-for="entry in group.entries"
                :key="entry.batch.id"
                type="button"
                class="cv-comic-edition"
                :aria-current="entry.batch.id === selectedId ? 'true' : undefined"
                @click="selectEdition(entry.batch.id)"
              >
                <span class="cv-comic-edition-label">
                  <strong>第 {{ entry.ordinal }} 批</strong>
                  <small>回复版本 {{ entry.batch.swipeId + 1 }}</small>
                </span>
                <span class="cv-comic-edition-state">{{ describeEdition(entry) }}</span>
              </button>
            </section>
          </div>
        </aside>

        <main class="cv-comic-read-pane" aria-label="阅读漫画">
          <template v-if="selectedEdition">
            <div class="cv-comic-reading-header">
              <div class="cv-comic-reading-title">
                <h3 ref="readerHeading" tabindex="-1">第 {{ selectedEdition.batch.mesId }} 楼漫画</h3>
                <p>回复版本 {{ selectedEdition.batch.swipeId + 1 }}<span aria-hidden="true"> / </span>第 {{ selectedEdition.ordinal }} 批</p>
              </div>
              <div v-if="canResume || showRegeneration" class="cv-comic-reading-actions">
                <button v-if="canResume" type="button" class="cv-comic-button cv-comic-button--tint" @click="resumeSelected">
                  继续第 {{ selectedEdition.batch.imagePaths.length + 1 }} 页
                </button>
                <button v-if="showRegeneration" type="button" class="cv-comic-button cv-comic-button--quiet" :disabled="Boolean(regenerationHint)" @click="regenerateSelected">
                  <i class="fa-solid fa-rotate-right" aria-hidden="true" />整批重新生成
                </button>
              </div>
            </div>
            <div v-if="readerStatus || readerError || regenerationHint" class="cv-comic-reading-status" :class="{ 'cv-comic-reading-status--error': readerError || selectedEdition.job?.phase === 'failed' }">
              <p v-if="readerError" role="alert">{{ readerError }}</p>
              <p v-if="readerStatus" role="status">{{ readerStatus }}</p>
              <p v-if="regenerationHint">{{ regenerationHint }}</p>
            </div>
            <ComicPageReader :key="selectedEdition.batch.id" :image-paths="selectedEdition.batch.imagePaths" :page-count="selectedEdition.batch.pageCount">
              <template #empty>
                <i class="fa-regular fa-file-image" aria-hidden="true" />
                <h3>这批还没有可读的页面</h3>
                <p>第一张图保存后会显示在这里。</p>
              </template>
            </ComicPageReader>
          </template>
          <div v-else class="cv-comic-empty cv-comic-stage-empty">
            <i class="fa-solid fa-book-open" aria-hidden="true" />
            <h3>{{ canCreate ? '从一楼剧情开始' : '这段聊天还没有漫画' }}</h3>
            <p>{{ canCreate ? '点「新建漫画」，选一条 AI 回复和页数。' : '开启漫画模式后，就能在这里把整楼回复画成漫画。' }}</p>
          </div>
        </main>
      </div>
      <div v-else class="cv-comic-empty cv-comic-stage-empty">
        <i class="fa-regular fa-comments" aria-hidden="true" />
        <h3>先打开一段聊天</h3>
        <p>漫画台只显示当前聊天的漫画。</p>
      </div>
    </section>
  </Dialog>
</template>

<script setup lang="ts">
import { chat, event_types, eventSource, is_send_press, showMoreMessages } from '@sillytavern/script';
import { storeToRefs } from 'pinia';
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

import { isComicPageCount, MAX_COMIC_PAGES, MIN_COMIC_PAGES } from '@/constants/comic';
import { DARK_CLASS } from '@/constants/default-settings';
import { isComicJobBusy, useComicGeneration } from '@/composables/useComicGeneration';
import ComicPageReader from '@/panel/components/ComicPageReader.vue';
import '@/panel/styles/comic-workspace.css';
import { comicReplyKey, isSameComicReplyPosition, readComicFloorStory, readCurrentComicReply, type ComicReply } from '@/services/comic/reply';
import { readSavedComicBatches, type ComicBatchRecord } from '@/services/comic/storage';
import { getCurrentChatScope, isSameChatScope, type ChatScope } from '@/services/sillytavern/chats';
import { useSettingsStore } from '@/store/settings';

interface ComicTarget {
  key: string;
  reply: ComicReply;
  element: HTMLElement;
}

const CHAT_RENDER_EVENTS = [
  event_types.MORE_MESSAGES_LOADED,
  event_types.CHARACTER_MESSAGE_RENDERED,
  event_types.MESSAGE_UPDATED,
  event_types.MESSAGE_SWIPED,
  event_types.MESSAGE_SWIPE_DELETED,
  event_types.MESSAGE_DELETED,
  event_types.GENERATION_STARTED,
  event_types.GENERATION_ENDED,
  event_types.GENERATION_STOPPED,
];
const dialogContentStyle = { padding: '0', display: 'flex', flex: '1', minHeight: '0', overflow: 'hidden' } as const;
const open = defineModel<boolean>('open', { default: false });
const store = useSettingsStore();
const { savedSettings: settings } = store;
const { darkMode } = storeToRefs(store);
const visible = computed({ get: () => open.value && settings.enabled, set: (value: boolean) => { open.value = value; } });
const scope = shallowRef<ChatScope | null>(null);
const targets = shallowRef<ComicTarget[]>([]);
const savedBatches = shallowRef<ComicBatchRecord[]>([]);
const canCreate = computed(() => settings.enabled && settings.comic.enabled && !!scope.value);
const shelfOpen = ref(false);
const composerOpen = ref(false);
const selectedId = ref('');
const targetKey = ref('');
const sourceSelect = ref<HTMLSelectElement | null>(null);
const readerHeading = ref<HTMLElement | null>(null);
const hasEarlierFloors = ref(false);
const loadingEarlier = ref(false);
const pageCount = ref(MIN_COMIC_PAGES);
const pageOptions = Array.from({ length: MAX_COMIC_PAGES }, (_, index) => index + 1);
const composerError = ref('');
const readerError = ref('');

// 任务宿主独立于 Dialog 可见性；关窗口不会销毁本页会话里的分镜或待保存成图。
const { jobs, start, resume } = useComicGeneration(settings, () => {
  if (isSameChatScope(scope.value, getCurrentChatScope())) savedBatches.value = readSavedComicBatches();
});
type ComicJobView = NonNullable<ReturnType<typeof jobs.get>>;
interface ShelfEntry {
  batch: ComicBatchRecord;
  job?: ComicJobView;
  ordinal: number;
}

const shelfEntries = computed<ShelfEntry[]>(() => {
  const entries = new Map<string, Omit<ShelfEntry, 'ordinal'>>();
  for (const batch of savedBatches.value) entries.set(batch.id, { batch });
  for (const job of jobs.values()) {
    if (isSameChatScope(scope.value, job.reply.scope)) entries.set(job.batch.id, { batch: job.batch, job });
  }
  const counts = new Map<string, number>();
  return [...entries.values()].map(entry => {
    const key = `${entry.batch.mesId}:${entry.batch.swipeId}`;
    const ordinal = (counts.get(key) ?? 0) + 1;
    counts.set(key, ordinal);
    return { ...entry, ordinal };
  });
});
const shelfGroups = computed(() => {
  const groups = new Map<number, ShelfEntry[]>();
  for (const entry of [...shelfEntries.value].reverse()) {
    const entries = groups.get(entry.batch.mesId) ?? [];
    entries.push(entry);
    groups.set(entry.batch.mesId, entries);
  }
  return [...groups].sort(([a], [b]) => b - a).map(([mesId, entries]) => ({ mesId, entries }));
});
const selectedEdition = computed(() => shelfEntries.value.find(entry => entry.batch.id === selectedId.value));
const selectedTarget = computed(() => targets.value.find(target => target.key === targetKey.value));
const sourcePreview = computed(() => {
  if (!composerOpen.value || !selectedTarget.value) return '';
  const text = readComicFloorStory(selectedTarget.value.element).replace(/\s+/g, ' ').trim();
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
});
const targetBusy = computed(() => !!selectedTarget.value && isComicJobBusy(jobs.get(selectedTarget.value.key)));
const regenerationTarget = computed(() => {
  const batch = selectedEdition.value?.batch;
  return batch && targets.value.find(target => isSameComicReplyPosition(target.reply, batch));
});
const showRegeneration = computed(() => canCreate.value && !!selectedEdition.value && !isComicJobBusy(selectedEdition.value.job));
const regenerationHint = computed(() => {
  if (!showRegeneration.value) return '';
  if (!regenerationTarget.value) return '加载原楼层并切回该回复版本后，可整批重新生成。';
  return isComicJobBusy(jobs.get(regenerationTarget.value.key)) ? '这个回复版本已有漫画在生成。' : '';
});
const canResume = computed(() => canCreate.value && selectedEdition.value?.job?.phase === 'failed' && !!selectedEdition.value.job.plan);
const readerStatus = computed(() => {
  const entry = selectedEdition.value;
  if (!entry) return '';
  const { batch, job } = entry;
  const nextPage = batch.imagePaths.length + 1;
  if (job?.phase === 'planning') return `正在规划 ${batch.pageCount} 页漫画…`;
  if (job?.phase === 'rendering') return `正在${job.pendingImage ? '保存' : '生成'}第 ${nextPage} / ${batch.pageCount} 页…`;
  if (job?.phase === 'failed') {
    if (!job.plan) return `漫画规划失败：${job.error}`;
    return job.rendering ? `第 ${nextPage} 页未完成：${job.error}` : `漫画已规划，暂不能生图：${job.error}`;
  }
  return batch.imagePaths.length < batch.pageCount ? `本批未完成，已保存 ${batch.imagePaths.length} / ${batch.pageCount} 页。` : '';
});
let refreshFrame: number | null = null;

function describeReply(reply: ComicReply): string {
  return `第 ${reply.mesId} 楼 · 回复版本 ${reply.swipeId + 1}`;
}

function describeEdition(entry: ShelfEntry): string {
  if (entry.job?.phase === 'planning') return '规划中';
  if (entry.job?.phase === 'failed' && !entry.batch.imagePaths.length) return '未完成';
  return `${entry.batch.imagePaths.length} / ${entry.batch.pageCount} 页`;
}

function isWritingReply(mesId: number): boolean {
  return is_send_press && mesId === chat.length - 1;
}

function refreshWorkspace(): void {
  const current = settings.enabled ? getCurrentChatScope() : null;
  if ((scope.value || current) && !isSameChatScope(scope.value, current)) {
    scope.value = current;
    savedBatches.value = [];
    targets.value = [];
    selectedId.value = '';
    targetKey.value = '';
    composerOpen.value = false;
    shelfOpen.value = false;
    composerError.value = '';
    readerError.value = '';
    hasEarlierFloors.value = false;
  }
  if (!current || !visible.value) return;
  savedBatches.value = readSavedComicBatches();
  const found: ComicTarget[] = [];
  let firstLoaded = chat.length;
  for (const element of document.querySelectorAll<HTMLElement>('#chat > .mes[mesid]')) {
    const mesId = Number(element.getAttribute('mesid'));
    if (!Number.isInteger(mesId) || mesId < 0 || mesId >= chat.length) continue;
    firstLoaded = Math.min(firstLoaded, mesId);
    if (isWritingReply(mesId) || !element.querySelector('.mes_text')) continue;
    const reply = readCurrentComicReply(mesId, current);
    if (reply) found.push({ key: comicReplyKey(reply), reply, element });
  }
  targets.value = found.sort((a, b) => b.reply.mesId - a.reply.mesId);
  hasEarlierFloors.value = firstLoaded > 0;
  if (composerOpen.value && !targetKey.value) targetKey.value = targets.value[0]?.key ?? '';
}

function scheduleRefresh(): void {
  if (!visible.value || refreshFrame !== null) return;
  refreshFrame = requestAnimationFrame(() => {
    refreshFrame = null;
    refreshWorkspace();
  });
}

function selectEdition(id: string, focusReader = shelfOpen.value): void {
  selectedId.value = id;
  shelfOpen.value = false;
  readerError.value = '';
  if (focusReader) void nextTick(() => readerHeading.value?.focus({ preventScroll: true }));
}

async function toggleComposer(): Promise<void> {
  if (!canCreate.value) return;
  composerOpen.value = !composerOpen.value;
  if (!composerOpen.value) return;
  shelfOpen.value = false;
  targetKey.value = '';
  pageCount.value = MIN_COMIC_PAGES;
  composerError.value = '';
  refreshWorkspace();
  await nextTick();
  sourceSelect.value?.focus();
}

function selectTarget(event: Event): void {
  targetKey.value = (event.target as HTMLSelectElement).value;
  composerError.value = '';
}

async function loadEarlierFloors(): Promise<void> {
  if (loadingEarlier.value || !hasEarlierFloors.value || !isSameChatScope(scope.value, getCurrentChatScope())) return;
  loadingEarlier.value = true;
  composerError.value = '';
  try {
    await showMoreMessages(20);
    refreshWorkspace();
  } catch (error) {
    composerError.value = error instanceof Error ? error.message : '无法加载更早楼层';
  } finally {
    loadingEarlier.value = false;
  }
}

async function startFromTarget(target: ComicTarget, count: number, errorText: typeof composerError): Promise<void> {
  errorText.value = '';
  try {
    const reply = readCurrentComicReply(target.reply.mesId);
    if (!reply || comicReplyKey(reply) !== target.key || !target.element.isConnected
      || target.element.getAttribute('mesid') !== String(reply.mesId)) {
      throw new Error('原回复已切换或未加载，请重新选择楼层。');
    }
    if (isWritingReply(reply.mesId)) throw new Error('请等这条回复写完再画漫画。');
    const previous = jobs.get(target.key);
    const pending = start(reply, readComicFloorStory(target.element), count);
    const job = jobs.get(target.key);
    if (job && job !== previous) {
      composerOpen.value = false;
      selectEdition(job.batch.id, true);
    }
    await pending;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '无法开始画漫画';
  }
}

function submitComposer(): void {
  if (!canCreate.value || !selectedTarget.value || targetBusy.value || !isComicPageCount(pageCount.value)) return;
  void startFromTarget(selectedTarget.value, pageCount.value, composerError);
}

function regenerateSelected(): void {
  if (!showRegeneration.value || regenerationHint.value || !regenerationTarget.value || !selectedEdition.value) return;
  void startFromTarget(regenerationTarget.value, selectedEdition.value.batch.pageCount, readerError);
}

function resumeSelected(): void {
  const job = selectedEdition.value?.job;
  if (!canResume.value || !job) return;
  readerError.value = '';
  void resume(job.reply);
}

watch(shelfEntries, entries => {
  if (!entries.some(entry => entry.batch.id === selectedId.value)) selectedId.value = entries.at(-1)?.batch.id ?? '';
});
watch(visible, isVisible => {
  if (isVisible) refreshWorkspace();
  else {
    composerOpen.value = false;
    shelfOpen.value = false;
  }
});
watch(() => settings.enabled, enabled => {
  if (!enabled) open.value = false;
  refreshWorkspace();
});
watch(() => settings.comic.enabled, enabled => {
  if (!enabled) composerOpen.value = false;
});
onMounted(() => {
  eventSource.makeLast(event_types.CHAT_CHANGED, refreshWorkspace);
  for (const event of CHAT_RENDER_EVENTS) eventSource.makeLast(event, scheduleRefresh);
  refreshWorkspace();
});
onUnmounted(() => {
  eventSource.removeListener(event_types.CHAT_CHANGED, refreshWorkspace);
  for (const event of CHAT_RENDER_EVENTS) eventSource.removeListener(event, scheduleRefresh);
  if (refreshFrame !== null) cancelAnimationFrame(refreshFrame);
});
</script>
