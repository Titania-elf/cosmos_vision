import { uuidv4 } from '@sillytavern/scripts/utils';
import { onUnmounted, shallowReactive } from 'vue';

import { isComicPageCount, MAX_COMIC_PAGES } from '@/constants/comic';
import type { CosmosVisionSettings } from '@/constants/novelai';
import { planComicPages } from '@/services/comic/planning';
import { comicReplyKey, isComicReplyAvailable, type ComicReply } from '@/services/comic/reply';
import { saveComicBatch, uploadComicPage, type ComicBatchRecord } from '@/services/comic/storage';
import { generateComicPage, resolveComicWorkflow, type ComicWorkflow } from '@/services/comic/workflow';

interface ComicJob {
  reply: ComicReply;
  batch: ComicBatchRecord;
  workflow: ComicWorkflow;
  prompts: string[];
  phase: 'planning' | 'rendering' | 'failed';
  error: string;
  /** 保存失败时保留已经出好的这一页，继续时不重复生图。 */
  pendingImage?: Blob;
}

export function isComicJobBusy(job: ComicJob | undefined): boolean {
  return !!job && job.phase !== 'failed';
}

/** 同一批次的页面依序提交，一页成功保存后才提交下一页。 */
export function useComicGeneration(settings: CosmosVisionSettings, onBatchSaved: () => void) {
  const jobs = shallowReactive(new Map<string, ComicJob>());
  let disposed = false;
  onUnmounted(() => { disposed = true; });

  function assertReplyAvailable(reply: ComicReply): void {
    if (disposed || !settings.enabled) throw new Error('漫画任务已暂停，重新启用插件后可继续');
    if (!isComicReplyAvailable(reply)) throw new Error('聊天或原回复已改变；若切换了聊天，请返回原聊天继续');
  }

  async function start(reply: ComicReply, story: string, pageCount: number): Promise<void> {
    if (!isComicPageCount(pageCount)) throw new Error(`漫画张数必须为 1–${MAX_COMIC_PAGES} 的整数`);
    if (!story.trim()) throw new Error('没有可用于画漫画的楼层正文');
    assertReplyAvailable(reply);
    const key = comicReplyKey(reply);
    if (isComicJobBusy(jobs.get(key))) throw new Error('这一楼的漫画还在生成，请稍候');
    const workflow = resolveComicWorkflow(settings);
    const job = shallowReactive<ComicJob>({
      reply,
      workflow,
      batch: { id: uuidv4(), mesId: reply.mesId, swipeId: reply.swipeId, fingerprint: reply.fingerprint, pageCount, imagePaths: [] },
      prompts: [],
      phase: 'planning',
      error: '',
    });
    jobs.set(key, job);
    try {
      job.prompts = await planComicPages(settings, workflow, { story, messageIndex: reply.mesId, pageCount },
        () => assertReplyAvailable(reply));
    } catch (error) {
      setFailure(job, error);
      return;
    }
    await runPages(key, job);
  }

  async function resume(reply: ComicReply): Promise<void> {
    const key = comicReplyKey(reply);
    const job = jobs.get(key);
    if (job?.phase !== 'failed' || job.prompts.length !== job.batch.pageCount) return;
    await runPages(key, job);
  }

  async function runPages(key: string, job: ComicJob): Promise<void> {
    job.phase = 'rendering';
    job.error = '';
    try {
      while (job.batch.imagePaths.length < job.batch.pageCount) {
        assertReplyAvailable(job.reply);
        const index = job.batch.imagePaths.length;
        job.pendingImage ??= await generateComicPage(job.workflow, job.prompts[index]);
        assertReplyAvailable(job.reply);
        const path = await uploadComicPage(job.batch.id, index + 1, job.pendingImage);
        assertReplyAvailable(job.reply);
        const batch = { ...job.batch, imagePaths: [...job.batch.imagePaths, path] };
        saveComicBatch(job.reply, batch);
        job.batch = batch;
        job.pendingImage = undefined;
        onBatchSaved();
      }
      jobs.delete(key);
    } catch (error) {
      setFailure(job, error);
    }
  }

  return { jobs, start, resume };
}

function setFailure(job: ComicJob, error: unknown): void {
  job.phase = 'failed';
  job.error = error instanceof Error ? error.message : '漫画生成失败';
}
