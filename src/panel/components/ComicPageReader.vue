<template>
  <div class="cv-comic-reader">
    <div class="cv-comic-reader-sheet" :inert="zoomedPage !== null">
      <div ref="scrollPane" class="cv-comic-stage custom-scrollbar" role="region" :tabindex="imagePaths.length ? 0 : undefined" aria-label="连续阅读漫画" @scroll.passive="updateVisiblePage">
        <ol v-if="imagePaths.length" class="cv-comic-page-stack">
          <li v-for="(path, index) in imagePaths" :key="path" :data-comic-page="index + 1">
            <figure class="cv-comic-page">
              <button type="button" class="cv-comic-page-open" :aria-label="`放大第 ${index + 1} 页`" @click="openZoom(index, $event)">
                <img :src="path" :alt="`漫画第 ${index + 1} 页`" :loading="index === 0 ? 'eager' : 'lazy'" decoding="async" @load="updateVisiblePage" />
              </button>
              <figcaption>第 {{ index + 1 }} 页</figcaption>
            </figure>
          </li>
        </ol>
        <div v-else class="cv-comic-empty cv-comic-stage-empty">
          <slot name="empty" />
        </div>
      </div>
      <div v-if="imagePaths.length" class="cv-comic-reader-footer">
        <span class="cv-comic-reader-hint">点图放大</span>
        <div class="cv-comic-reader-location">
          <select class="cv-comic-select cv-comic-page-select" aria-label="跳到已生成的页" :value="visiblePage" @change="jumpToPage">
            <option v-for="page in imagePaths.length" :key="page" :value="page">第 {{ page }} 页</option>
          </select>
          <span> / 共 {{ pageCount }} 页</span>
        </div>
      </div>
    </div>

    <section v-if="zoomedPage !== null" class="cv-comic-zoom" :aria-label="`放大阅读第 ${zoomedPage + 1} 页`" @keydown.esc.stop.prevent="closeZoom">
      <div class="cv-comic-zoom-bar">
        <button ref="zoomBackButton" type="button" class="cv-comic-button cv-comic-button--quiet" @click="closeZoom">
          <i class="fa-solid fa-arrow-left" aria-hidden="true" />返回连读
        </button>
        <span class="cv-comic-zoom-number">第 {{ zoomedPage + 1 }} 页</span>
        <div class="cv-comic-zoom-controls" aria-label="图片缩放">
          <button type="button" class="cv-comic-button cv-comic-button--icon" aria-label="缩小" :disabled="zoomScale <= 1" @click="zoomScale -= 0.5">
            <i class="fa-solid fa-minus" aria-hidden="true" />
          </button>
          <button type="button" class="cv-comic-button cv-comic-button--icon" aria-label="放大" :disabled="zoomScale >= 3" @click="zoomScale += 0.5">
            <i class="fa-solid fa-plus" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div class="cv-comic-zoom-stage custom-scrollbar" tabindex="0" aria-label="拖动或滚动查看放大的漫画页">
        <img :src="imagePaths[zoomedPage]" :alt="`漫画第 ${zoomedPage + 1} 页`" :style="{ width: `calc(min(100%, var(--comic-page-width)) * ${zoomScale})` }" draggable="false" />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue';

defineProps<{ imagePaths: readonly string[]; pageCount: number }>();

const scrollPane = ref<HTMLElement | null>(null);
const visiblePage = ref(1);
const zoomedPage = ref<number | null>(null);
const zoomScale = ref(2);
const zoomBackButton = ref<HTMLButtonElement | null>(null);
let zoomTrigger: HTMLButtonElement | null = null;

function updateVisiblePage(): void {
  const pane = scrollPane.value;
  if (!pane) return;
  const pages = pane.querySelectorAll<HTMLElement>('[data-comic-page]');
  const readingLine = pane.getBoundingClientRect().top + Math.min(112, pane.clientHeight / 3);
  let index = 1;
  for (const page of pages) {
    if (page.getBoundingClientRect().top > readingLine) break;
    index = Number(page.dataset.comicPage);
  }
  if (pane.scrollTop > 0 && pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 2) index = pages.length;
  visiblePage.value = Math.max(1, index);
}

function jumpToPage(event: Event): void {
  const pane = scrollPane.value;
  const index = Number((event.target as HTMLSelectElement).value);
  const page = pane?.querySelector<HTMLElement>(`[data-comic-page="${index}"]`);
  if (!pane || !page) return;
  visiblePage.value = index;
  pane.scrollTop += page.getBoundingClientRect().top - pane.getBoundingClientRect().top;
}

async function openZoom(index: number, event: MouseEvent): Promise<void> {
  zoomTrigger = event.currentTarget as HTMLButtonElement;
  zoomedPage.value = index;
  zoomScale.value = 2;
  await nextTick();
  zoomBackButton.value?.focus();
}

async function closeZoom(): Promise<void> {
  zoomedPage.value = null;
  await nextTick();
  zoomTrigger?.focus({ preventScroll: true });
  zoomTrigger = null;
}
</script>
