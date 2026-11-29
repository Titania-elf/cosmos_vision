<template>
  <template v-for="floor in floorViews" :key="floor.key">
    <Teleport :to="floor.actions">
      <button
        v-if="settings.comic.enabled"
        type="button"
        class="mes_button cv-comic-message-action fa-solid fa-book-open"
        title="画漫画"
        aria-label="画漫画"
        :disabled="floor.busy"
        @click.stop="openComicDialog(floor)"
      />
    </Teleport>
    <Teleport :to="floor.tail">
      <section v-if="floor.job || floor.batches.length" class="cv-inline-comic" aria-label="本楼漫画">
        <div v-if="floor.job" class="cv-comic-status">
          <p role="status">{{ describeJob(floor.job) }}</p>
          <button
            v-if="settings.comic.enabled && floor.job.phase === 'failed' && floor.job.plan"
            type="button"
            class="menu_button cv-comic-action"
            @click="resume(floor.reply)"
          >继续第 {{ floor.job.batch.imagePaths.length + 1 }} 页</button>
        </div>
        <details v-for="(batch, batchIndex) in floor.batches" :key="batch.id" :open="batchIndex === floor.batches.length - 1">
          <summary>
            漫画 {{ batchIndex + 1 }}
            <span>{{ batch.imagePaths.length }} / {{ batch.pageCount }} 页</span>
          </summary>
          <ol class="cv-comic-pages">
            <li v-for="(path, index) in batch.imagePaths" :key="path">
              <figure>
                <img :src="path" :alt="`漫画第 ${index + 1} 页`" loading="lazy" decoding="async" />
                <figcaption>第 {{ index + 1 }} / {{ batch.pageCount }} 页</figcaption>
              </figure>
            </li>
          </ol>
          <button
            v-if="settings.comic.enabled && !floor.busy"
            type="button"
            class="menu_button cv-comic-action"
            @click="startFloorComic(floor, batch.pageCount)"
          >重新生成</button>
        </details>
      </section>
    </Teleport>
  </template>

  <Dialog
    :visible="settings.comic.enabled && dialogFloor !== null"
    header="画漫画"
    modal
    :style="{ width: 'min(25rem, calc(100vw - 2rem))' }"
    @update:visible="visible => { if (!visible) dialogFloor = null; }"
  >
    <div class="cv-field">
      <span id="cv-comic-page-label">漫画张数</span>
      <SelectButton
        v-model="pageCount"
        :options="pageOptions"
        :allow-empty="false"
        aria-labelledby="cv-comic-page-label"
        fluid
      />
      <p class="cv-field-hint">用当前回复的完整剧情一次规划全部页，按顺序出图。</p>
    </div>
    <template #footer>
      <Button label="取消" text @click="dialogFloor = null" />
      <Button label="画漫画" :disabled="!isComicPageCount(pageCount)" @click="submitComicDialog" />
    </template>
  </Dialog>
</template>

<script setup lang="ts">
import { chat, event_types, eventSource, is_send_press } from '@sillytavern/script';

import { isComicPageCount, MAX_COMIC_PAGES, MIN_COMIC_PAGES } from '@/constants/comic';
import { isComicJobBusy, useComicGeneration } from '@/composables/useComicGeneration';
import {
  comicReplyKey,
  isSameComicReplyPosition,
  readComicFloorStory,
  readCurrentComicReply,
  type ComicReply,
} from '@/services/comic/reply';
import { readSavedComicBatches } from '@/services/comic/storage';
import { getCurrentChatScope } from '@/services/sillytavern/chats';
import { useSettingsStore } from '@/store/settings';

interface ComicFloorMount {
  key: string;
  reply: ComicReply;
  element: HTMLElement;
  actions: HTMLElement;
  tail: HTMLElement;
}

const CHAT_EVENTS = [
  event_types.CHAT_CHANGED,
  event_types.MORE_MESSAGES_LOADED,
  event_types.CHARACTER_MESSAGE_RENDERED,
  event_types.MESSAGE_UPDATED,
  event_types.MESSAGE_SWIPED,
  event_types.MESSAGE_SWIPE_DELETED,
  event_types.MESSAGE_DELETED,
  event_types.GENERATION_ENDED,
  event_types.GENERATION_STOPPED,
];
// 和普通楼层生图一致，只使用已经应用的配置，不读取弹窗草稿。
const { savedSettings: settings } = useSettingsStore();
const floors = shallowRef<ComicFloorMount[]>([]);
const batches = shallowRef<ReturnType<typeof readSavedComicBatches>>([]);
const dialogFloor = shallowRef<ComicFloorMount | null>(null);
const pageCount = ref(MIN_COMIC_PAGES);
const pageOptions = Array.from({ length: MAX_COMIC_PAGES }, (_, index) => index + 1);
const { jobs, start, resume } = useComicGeneration(settings, () => { batches.value = readSavedComicBatches(); });
let frame: number | null = null;

const floorViews = computed(() => floors.value.map(floor => {
  const job = jobs.get(floor.key);
  return {
    ...floor,
    job,
    busy: isComicJobBusy(job),
    batches: batches.value.filter(batch => isSameComicReplyPosition(batch, floor.reply)),
  };
}));

type ComicJobView = NonNullable<(typeof floorViews.value)[number]['job']>;

function describeJob(job: ComicJobView): string {
  if (job.phase === 'planning') return `正在规划 ${job.batch.pageCount} 页漫画…`;
  const page = job.batch.imagePaths.length + 1;
  if (job.phase === 'rendering') return `正在生成第 ${page} / ${job.batch.pageCount} 页…`;
  if (!job.plan) return `漫画规划失败：${job.error}`;
  return job.rendering ? `第 ${page} 页未完成：${job.error}` : `漫画已规划，暂不能生图：${job.error}`;
}

function refreshFloors(): void {
  const scope = settings.enabled ? getCurrentChatScope() : null;
  if (!scope) {
    floors.value = [];
    batches.value = [];
    dialogFloor.value = null;
    return;
  }
  batches.value = readSavedComicBatches();
  const found: ComicFloorMount[] = [];
  for (const element of document.querySelectorAll<HTMLElement>('#chat > .mes[mesid]')) {
    const actions = element.querySelector<HTMLElement>('.mes_buttons .extraMesButtons');
    const tail = element.querySelector<HTMLElement>('.mes_block');
    if (!actions || !tail) continue;
    const reply = readCurrentComicReply(Number(element.getAttribute('mesid')), scope);
    if (!reply) continue;
    found.push({ key: comicReplyKey(reply), reply, element, actions, tail });
  }
  floors.value = found;
  if (dialogFloor.value) dialogFloor.value = found.find(floor => floor.key === dialogFloor.value?.key) ?? null;
}

function scheduleRefresh(): void {
  if (frame !== null) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    refreshFloors();
  });
}

function assertCurrentFloor(floor: ComicFloorMount): void {
  const actual = readCurrentComicReply(floor.reply.mesId);
  if (!actual || comicReplyKey(actual) !== floor.key || !floor.element.isConnected) {
    throw new Error('当前回复已切换，请在要画的回复上重新操作');
  }
  if (is_send_press && actual.mesId === chat.length - 1) throw new Error('请等这条回复写完再画漫画');
}

function openComicDialog(floor: ComicFloorMount): void {
  try {
    assertCurrentFloor(floor);
    pageCount.value = MIN_COMIC_PAGES;
    dialogFloor.value = floor;
  } catch (error) {
    reportComicError(error);
  }
}

function submitComicDialog(): void {
  const floor = dialogFloor.value;
  if (!floor || !isComicPageCount(pageCount.value)) return;
  dialogFloor.value = null;
  void startFloorComic(floor, pageCount.value);
}

async function startFloorComic(floor: ComicFloorMount, count: number): Promise<void> {
  try {
    assertCurrentFloor(floor);
    await start(floor.reply, readComicFloorStory(floor.element), count);
  } catch (error) {
    reportComicError(error);
  }
}

function reportComicError(error: unknown): void {
  toastr.error(error instanceof Error ? error.message : '无法开始画漫画');
}

onMounted(() => {
  for (const event of CHAT_EVENTS) eventSource.makeLast(event, scheduleRefresh);
  refreshFloors();
});
watch(() => settings.enabled, scheduleRefresh);
watch(() => settings.comic.enabled, enabled => {
  if (!enabled) dialogFloor.value = null;
});
onUnmounted(() => {
  for (const event of CHAT_EVENTS) eventSource.removeListener(event, scheduleRefresh);
  if (frame !== null) cancelAnimationFrame(frame);
});
</script>

<style scoped>
.cv-comic-message-action {
  border: 0;
  background: transparent;
  color: inherit;
}
.cv-comic-message-action:disabled {
  cursor: wait;
  opacity: 0.45;
}
.cv-inline-comic {
  box-sizing: border-box;
  width: min(100%, 45rem);
  margin-block: 0.85rem 0.5rem;
  padding-inline-start: 0.75rem;
  border-inline-start: 2px solid var(--SmartThemeBorderColor, #595a63);
  color: var(--SmartThemeBodyColor, #e2e3e9);
  text-align: start;
}
.cv-inline-comic details + details {
  margin-top: 0.6rem;
}
.cv-inline-comic summary {
  cursor: pointer;
  font-weight: 600;
}
.cv-inline-comic summary > span,
.cv-comic-pages figcaption {
  margin-inline-start: 0.6rem;
  font-size: 0.85em;
  font-variant-numeric: tabular-nums;
  font-weight: 400;
  color: var(--SmartThemeEmColor, #aeb5cb);
}
.cv-comic-status {
  margin-bottom: 0.6rem;
}
.cv-comic-status p {
  margin: 0 0 0.3rem;
  overflow-wrap: anywhere;
}
.cv-comic-pages {
  display: grid;
  gap: 0.75rem;
  margin: 0.6rem 0;
  padding: 0;
  list-style: none;
}
.cv-comic-pages figure {
  margin: 0;
}
.cv-comic-pages img {
  display: block;
  max-width: 100%;
  height: auto;
}
.cv-comic-pages figcaption {
  margin: 0.25rem 0 0;
}
.cv-comic-action {
  margin-inline-start: 0;
}
.cv-comic-message-action:focus-visible,
.cv-inline-comic summary:focus-visible,
.cv-comic-action:focus-visible {
  outline: 2px solid var(--SmartThemeQuoteColor, #a2b8ed);
  outline-offset: 2px;
}
</style>
