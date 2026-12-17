import type { JSONContent } from '@tiptap/core';
import { browser } from 'wxt/browser';
import { isAreaSelectScope } from './area-select-scope';
import { DEFAULT_COPY_MODE, isCopyMode, normalizeCopyMode } from './copy-mode';
import { isShortcutConfig } from './shortcut';
import { createLogger, describeError } from './logger';
import type {
  AreaSelectScope,
  CopyMode,
  EditorWindowState,
  ShortcutConfig,
  StoredEditorContent,
} from './types';

const logger = createLogger('storage');

export const STORAGE_KEYS = {
  // v7：适配双行输入区与底部工具栏（360×102），避免沿用旧版窗口尺寸
  windowState: 'vpb:window-state:v7',
  // v1：全局的元素选择快捷键配置
  shortcut: 'vpb:shortcut:v1',
  // v1：全局的范围选择（拖拽框选）快捷键配置
  areaShortcut: 'vpb:shortcut:area:v1',
  // v1：全局的清空输入框快捷键配置
  clearShortcut: 'vpb:shortcut:clear:v1',
  // v1：全局的保存元素截图快捷键配置
  screenshotShortcut: 'vpb:shortcut:screenshot:v1',
  // v1：全局的呼出/收起输入框面板快捷键配置
  panelShortcut: 'vpb:shortcut:panel:v1',
  // v1：全局复制模式（内部值保留 normal / compact，normal 对外展示为「详细模式」）
  copyMode: 'vpb:copy-mode:v1',
  // v1：全局范围选择模式（拖拽框选）层级策略
  areaSelectScope: 'vpb:area-select-scope:v1',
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
    if (!stored || typeof stored !== 'object' || !stored.doc) {
      logger.log('loadEditorContent 无有效数据', { pageKey });
      return null;
    }
    if (stored.doc.type !== 'doc') {
      logger.warn('loadEditorContent 文档类型非法', { pageKey, type: stored.doc.type });
      return null;
    }
    logger.log('loadEditorContent 命中', {
      pageKey,
      nodeCount: stored.doc.content?.length ?? 0,
      updatedAt: stored.updatedAt ?? null,
    });
    return stored;
  } catch (error) {
    logger.warn('loadEditorContent 失败', { pageKey, error: describeError(error) });
    return null;
  }
}

export async function saveEditorContent(pageKey: string, doc: JSONContent): Promise<void> {
  try {
    const key = getContentStorageKey(pageKey);
    const payload: StoredEditorContent = { doc, updatedAt: Date.now() };
    await browser.storage.local.set({ [key]: payload });
    logger.log('saveEditorContent 成功', {
      pageKey,
      nodeCount: doc.content?.length ?? 0,
      updatedAt: payload.updatedAt,
    });
  } catch (error) {
    logger.warn('saveEditorContent 失败', { pageKey, error: describeError(error) });
    // 存储失败不应打断编辑流程
  }
}

export async function removeEditorContent(pageKey: string): Promise<void> {
  try {
    await browser.storage.local.remove(getContentStorageKey(pageKey));
    logger.log('removeEditorContent 成功', { pageKey });
  } catch (error) {
    logger.warn('removeEditorContent 失败', { pageKey, error: describeError(error) });
    // ignore
  }
}

export async function loadWindowState(): Promise<EditorWindowState | null> {
  try {
    const result = await browser.storage.local.get(STORAGE_KEYS.windowState);
    const stored = result?.[STORAGE_KEYS.windowState] as EditorWindowState | undefined;
    if (!stored || typeof stored !== 'object') {
      logger.log('loadWindowState 无数据');
      return null;
    }
    if (typeof stored.width !== 'number' || typeof stored.height !== 'number') {
      logger.warn('loadWindowState 结构非法', { stored });
      return null;
    }
    const normalized: EditorWindowState = {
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
    logger.log('loadWindowState 命中', { state: normalized });
    return normalized;
  } catch (error) {
    logger.warn('loadWindowState 失败', { error: describeError(error) });
    return null;
  }
}

export async function saveWindowState(state: EditorWindowState): Promise<void> {
  try {
    await browser.storage.local.set({ [STORAGE_KEYS.windowState]: state });
    logger.log('saveWindowState 成功', { state });
  } catch (error) {
    logger.warn('saveWindowState 失败', { error: describeError(error) });
    // ignore
  }
}

async function loadShortcutByKey(key: string): Promise<ShortcutConfig | null> {
  try {
    const result = await browser.storage.local.get(key);
    const stored = result?.[key];
    if (!isShortcutConfig(stored)) {
      logger.log('loadShortcutByKey 无有效配置', { key });
      return null;
    }
    logger.log('loadShortcutByKey 命中', { key, config: stored });
    return {
      code: stored.code,
      ctrl: stored.ctrl,
      alt: stored.alt,
      shift: stored.shift,
      meta: stored.meta,
    };
  } catch (error) {
    logger.warn('loadShortcutByKey 失败', { key, error: describeError(error) });
    return null;
  }
}

async function saveShortcutByKey(key: string, config: ShortcutConfig): Promise<boolean> {
  try {
    if (!isShortcutConfig(config)) {
      logger.warn('saveShortcutByKey 拒绝非法配置', { key });
      return false;
    }
    await browser.storage.local.set({
      [key]: {
        code: config.code,
        ctrl: config.ctrl,
        alt: config.alt,
        shift: config.shift,
        meta: config.meta,
      },
    });
    logger.log('saveShortcutByKey 成功', { key, config });
    return true;
  } catch (error) {
    logger.warn('saveShortcutByKey 失败', { key, error: describeError(error) });
    return false;
  }
}

/** 读取元素选择快捷键配置；缺失或结构非法时返回 null，由调用方回退默认值 */
export async function loadShortcutConfig(): Promise<ShortcutConfig | null> {
  return loadShortcutByKey(STORAGE_KEYS.shortcut);
}

/** 保存元素选择快捷键配置；返回是否成功，供设置页展示保存反馈 */
export async function saveShortcutConfig(config: ShortcutConfig): Promise<boolean> {
  return saveShortcutByKey(STORAGE_KEYS.shortcut, config);
}

/** 读取范围选择快捷键配置；缺失或结构非法时返回 null，由调用方回退默认值 */
export async function loadAreaShortcutConfig(): Promise<ShortcutConfig | null> {
  return loadShortcutByKey(STORAGE_KEYS.areaShortcut);
}

/** 保存范围选择快捷键配置；返回是否成功，供设置页展示保存反馈 */
export async function saveAreaShortcutConfig(config: ShortcutConfig): Promise<boolean> {
  return saveShortcutByKey(STORAGE_KEYS.areaShortcut, config);
}

/** 读取清空输入框快捷键配置；缺失或非法时返回 null */
export async function loadClearShortcutConfig(): Promise<ShortcutConfig | null> {
  return loadShortcutByKey(STORAGE_KEYS.clearShortcut);
}

/** 保存清空输入框快捷键配置 */
export async function saveClearShortcutConfig(config: ShortcutConfig): Promise<boolean> {
  return saveShortcutByKey(STORAGE_KEYS.clearShortcut, config);
}

/** 读取保存元素截图快捷键配置；缺失或非法时返回 null */
export async function loadScreenshotShortcutConfig(): Promise<ShortcutConfig | null> {
  return loadShortcutByKey(STORAGE_KEYS.screenshotShortcut);
}

/** 保存保存元素截图快捷键配置 */
export async function saveScreenshotShortcutConfig(config: ShortcutConfig): Promise<boolean> {
  return saveShortcutByKey(STORAGE_KEYS.screenshotShortcut, config);
}

/** 读取呼出/收起输入框面板快捷键配置；缺失或非法时返回 null */
export async function loadPanelShortcutConfig(): Promise<ShortcutConfig | null> {
  return loadShortcutByKey(STORAGE_KEYS.panelShortcut);
}

/** 保存呼出/收起输入框面板快捷键配置 */
export async function savePanelShortcutConfig(config: ShortcutConfig): Promise<boolean> {
  return saveShortcutByKey(STORAGE_KEYS.panelShortcut, config);
}

/** 读取复制模式；缺失或非法时回退默认的简洁模式，已保存的 normal 保持不变 */
export async function loadCopyMode(): Promise<CopyMode> {
  try {
    const key = STORAGE_KEYS.copyMode;
    const result = await browser.storage.local.get(key);
    const normalized = normalizeCopyMode(result?.[key]);
    logger.log('loadCopyMode', { stored: result?.[key] ?? null, normalized });
    return normalized;
  } catch (error) {
    logger.warn('loadCopyMode 失败，使用默认值', { error: describeError(error) });
    return DEFAULT_COPY_MODE;
  }
}

/** 保存复制模式；仅接受 normal / compact（界面分别展示为详细 / 简洁），返回是否成功 */
export async function saveCopyMode(mode: CopyMode): Promise<boolean> {
  try {
    if (!isCopyMode(mode)) {
      logger.warn('saveCopyMode 拒绝非法值', { mode });
      return false;
    }
    await browser.storage.local.set({ [STORAGE_KEYS.copyMode]: mode });
    logger.log('saveCopyMode 成功', { mode });
    return true;
  } catch (error) {
    logger.warn('saveCopyMode 失败', { mode, error: describeError(error) });
    return false;
  }
}

/** 读取范围选择层级策略；缺失或非法时回退默认的「仅包含父元素」 */
export async function loadAreaSelectScope(): Promise<AreaSelectScope> {
  try {
    const key = STORAGE_KEYS.areaSelectScope;
    const result = await browser.storage.local.get(key);
    const stored = result?.[key];
    const normalized = isAreaSelectScope(stored) ? stored : 'top-level';
    logger.log('loadAreaSelectScope', { stored: stored ?? null, normalized });
    return normalized;
  } catch (error) {
    logger.warn('loadAreaSelectScope 失败，使用默认值', { error: describeError(error) });
    return 'top-level';
  }
}

/** 保存范围选择层级策略；仅接受 top-level / all，返回是否成功 */
export async function saveAreaSelectScope(scope: AreaSelectScope): Promise<boolean> {
  try {
    if (!isAreaSelectScope(scope)) {
      logger.warn('saveAreaSelectScope 拒绝非法值', { scope });
      return false;
    }
    await browser.storage.local.set({ [STORAGE_KEYS.areaSelectScope]: scope });
    logger.log('saveAreaSelectScope 成功', { scope });
    return true;
  } catch (error) {
    logger.warn('saveAreaSelectScope 失败', { scope, error: describeError(error) });
    return false;
  }
}
