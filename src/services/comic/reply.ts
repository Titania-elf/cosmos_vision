import { getContext } from '@sillytavern/scripts/extensions';

import { collectVisibleTextUntil } from '@/services/inline-image/frontend-text-extract';
import { stripSlotShortcodes } from '@/services/inline-image/slot-shortcode';
import { createInlineTextHash, getMessageSwipeId, stripFrontendSourceMarkup } from '@/services/sillytavern/chat-dom';
import { getCurrentChatScope, isSameChatScope, type ChatScope } from '@/services/sillytavern/chats';

export interface ComicReplyPosition {
  mesId: number;
  swipeId: number;
  fingerprint: string;
}

export interface ComicReply extends ComicReplyPosition {
  scope: ChatScope;
}

interface ComicChatMessage {
  is_user?: boolean;
  is_system?: boolean;
  mes?: string;
  send_date?: string | number;
  swipes?: string[];
  swipe_info?: Array<{ send_date?: string | number }>;
}

/** 只取当前回复的可见正文，支持普通段落和同源 iframe，不收其他楼层。 */
export function readComicFloorStory(floor: HTMLElement): string {
  const root = floor.querySelector<HTMLElement>('.mes_text');
  if (!root) return '';
  return stripFrontendSourceMarkup(stripSlotShortcodes(collectVisibleTextUntil(root, null)));
}

export function readCurrentComicReply(mesId: number, scope = getCurrentChatScope()): ComicReply | null {
  if (!scope || !Number.isInteger(mesId) || mesId < 0) return null;
  const swipeId = getMessageSwipeId(mesId) ?? 0;
  const fingerprint = readReplyFingerprint(mesId, swipeId);
  return fingerprint ? { scope, mesId, swipeId, fingerprint } : null;
}

/** 允许当前聊天中翻到另一 swipe，但不能挂到相同索引的另一条回复上。 */
export function isComicReplyAvailable(reply: ComicReply): boolean {
  return isSameChatScope(reply.scope, getCurrentChatScope())
    && readReplyFingerprint(reply.mesId, reply.swipeId) === reply.fingerprint;
}

export function isSameComicReplyPosition(left: ComicReplyPosition, right: ComicReplyPosition): boolean {
  return left.mesId === right.mesId && left.swipeId === right.swipeId && left.fingerprint === right.fingerprint;
}

export function comicReplyKey(reply: ComicReply): string {
  const { scope, mesId, swipeId, fingerprint } = reply;
  return JSON.stringify([scope.kind, scope.kind === 'group' ? scope.groupId : scope.avatar, scope.chatId, mesId, swipeId, fingerprint]);
}

function readReplyFingerprint(mesId: number, swipeId: number): string | null {
  const message = (getContext().chat as ComicChatMessage[])[mesId];
  if (!message || message.is_user || message.is_system) return null;
  const isActive = (getMessageSwipeId(mesId) ?? 0) === swipeId;
  const raw = isActive ? message.mes : message.swipes?.[swipeId];
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const content = stripSlotShortcodes(raw).trim();
  const date = message.swipe_info?.[swipeId]?.send_date ?? (isActive ? message.send_date : undefined);
  return `${content.length}-${createInlineTextHash(JSON.stringify([date ?? '', content]))}`;
}
