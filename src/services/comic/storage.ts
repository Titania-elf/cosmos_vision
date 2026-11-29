import { getContext } from '@sillytavern/scripts/extensions';
import { z } from 'zod';

import { MAX_COMIC_PAGES, MIN_COMIC_PAGES } from '@/constants/comic';
import { blobToBase64, uploadSillyTavernFile } from '@/services/sillytavern/files';
import { isComicReplyAvailable, type ComicReply } from './reply';

// 只允许这个功能生成的本地图片路径，导入的聊天元数据不能让画廊加载外部地址。
const comicImagePath = z.string().regex(/^\/?user\/files\/cv-comic-[a-z0-9-]+\.(?:png|jpg|webp)$/i);
const comicBatchSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/i),
  mesId: z.number().int().min(0),
  swipeId: z.number().int().min(0),
  fingerprint: z.string().min(1),
  pageCount: z.number().int().min(MIN_COMIC_PAGES).max(MAX_COMIC_PAGES),
  imagePaths: z.array(comicImagePath).max(MAX_COMIC_PAGES),
}).refine(batch => batch.imagePaths.length <= batch.pageCount);

export type ComicBatchRecord = z.infer<typeof comicBatchSchema>;

type ComicChatMetadata = { cosmos_vision?: { comics?: unknown[] } };

export function readSavedComicBatches(): ComicBatchRecord[] {
  const metadata = getContext().chatMetadata as ComicChatMetadata | undefined;
  const comics = metadata?.cosmos_vision?.comics;
  if (!Array.isArray(comics)) return [];
  return comics.flatMap(record => {
    const parsed = comicBatchSchema.safeParse(record);
    return parsed.success ? [parsed.data] : [];
  });
}

export function saveComicBatch(reply: ComicReply, batch: ComicBatchRecord): void {
  if (!isComicReplyAvailable(reply)) throw new Error('原回复不在当前聊天中，返回原聊天后可继续');
  const context = getContext();
  const metadata = context.chatMetadata as ComicChatMetadata | undefined;
  if (!metadata || typeof context.saveMetadataDebounced !== 'function') throw new Error('无法保存漫画到聊天记录');
  metadata.cosmos_vision ??= {};
  const records = readSavedComicBatches();
  const index = records.findIndex(record => record.id === batch.id);
  if (index < 0) records.push(batch);
  else records[index] = batch;
  metadata.cosmos_vision.comics = records;
  context.saveMetadataDebounced();
}

export async function uploadComicPage(batchId: string, page: number, blob: Blob): Promise<string> {
  const extension = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
  const data = await blobToBase64(blob);
  const path = await uploadSillyTavernFile(`cv-comic-${batchId}-${page}.${extension}`, data);
  if (!comicImagePath.safeParse(path).success) throw new Error('酒馆未返回有效的漫画文件路径');
  return path;
}
