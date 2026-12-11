import type { JSONContent } from '@tiptap/core';
import { browser } from 'wxt/browser';
import type { EditorWindowState, StoredEditorContent } from './types';

export const STORAGE_KEYS = {
  // v3：输入框改为短圆角矩形（480px），默认尺寸与定位方式均变化
  windowState: 'vpb:window-state:v3',
  contentPrefix: 'vpb:content:',
} as const;

/**
 * 根据页面 URL 生成存储键。
 * 使用 origin + pathname，忽略 query 与 hash，避免动态参数导致无法恢复；
 * 不同网站之间天然隔离。
 */
export function getPageKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

export function getContentStorageKey(pageKey: string): string {
  return `${STORAGE_KEYS.contentPrefix}${pageKey}`;
}

export async function loadEditorContent(pageKey: string): Promise<StoredEditorContent | null> {
  try {
    const key = getContentStorageKey(pageKey);
    const result = await browser.storage.local.get(key);
    const stored = result?.[key] as StoredEditorContent | undefined;
    if (!stored || typeof stored !== 'object' || !stored.doc) return null;
    if (stored.doc.type !== 'doc') return null;
    return stored;
  } catch {
    return null;
  }
}

export async function saveEditorContent(pageKey: string, doc: JSONContent): Promise<void> {
  try {
    const key = getContentStorageKey(pageKey);
    const payload: StoredEditorContent = { doc, updatedAt: Date.now() };
    await browser.storage.local.set({ [key]: payload });
  } catch {
    // 存储失败不应打断编辑流程
  }
}

export async function removeEditorContent(pageKey: string): Promise<void> {
  try {
    await browser.storage.local.remove(getContentStorageKey(pageKey));
  } catch {
    // ignore
  }
}

export async function loadWindowState(): Promise<EditorWindowState | null> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.windowState);
    const stored = result?.[STORAGE_KEYS.windowState] as EditorWindowState | undefined;
    if (!stored || typeof stored !== 'object') return null;
    if (typeof stored.width !== 'number' || typeof stored.height !== 'number') return null;
    return {
      width: stored.width,
      height: stored.height,
      collapsed: Boolean(stored.collapsed),
      position:
        stored.position &&
        typeof stored.position.left === 'number' &&
        typeof stored.position.top === 'number'
          ? { left: stored.position.left, top: stored.position.top }
          : null,
    };
  } catch {
    return null;
  }
}

export async function saveWindowState(state: EditorWindowState): Promise<void> {
  try {
    await browser.storage.local.set({ [STORAGE_KEYS.windowState]: state });
  } catch {
    // ignore
  }
}
