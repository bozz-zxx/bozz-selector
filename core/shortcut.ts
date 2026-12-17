import { createLogger } from './logger';
import type { ShortcutConfig } from './types';

const logger = createLogger('shortcut');

/** 默认元素选择快捷键：Alt + Shift + X，与历史版本保持一致 */
export const DEFAULT_SHORTCUT: ShortcutConfig = {
  code: 'KeyX',
  ctrl: false,
  alt: true,
  shift: true,
  meta: false,
};

/**
 * 默认范围选择（拖拽框选）快捷键：Alt + Shift + Z。
 * 与元素选择默认键 Alt + Shift + X 同修饰键、不同主键，且不在浏览器/系统保留组合内。
 */
export const DEFAULT_AREA_SHORTCUT: ShortcutConfig = {
  code: 'KeyZ',
  ctrl: false,
  alt: true,
  shift: true,
  meta: false,
};

/** 默认清空输入框快捷键：Alt + Shift + C */
export const DEFAULT_CLEAR_SHORTCUT: ShortcutConfig = {
  code: 'KeyC',
  ctrl: false,
  alt: true,
  shift: true,
  meta: false,
};

/** 默认保存上一个选中元素截图快捷键：Alt + Shift + S */
export const DEFAULT_SCREENSHOT_SHORTCUT: ShortcutConfig = {
  code: 'KeyS',
  ctrl: false,
  alt: true,
  shift: true,
  meta: false,
};

/**
 * 默认呼出/收起输入框面板快捷键：Alt + Shift + E。
 * 与其余默认快捷键同修饰键、不同主键，且不在浏览器/系统保留组合内。
 */
export const DEFAULT_PANEL_SHORTCUT: ShortcutConfig = {
  code: 'KeyE',
  ctrl: false,
  alt: true,
  shift: true,
  meta: false,
};

/** 允许录制的按键：字母、数字与 F1–F12 */
const SUPPORTED_CODE_PATTERN = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2]))$/;

/** 只按修饰键时不能作为快捷键，录制界面用它判断是否继续等待主键 */
const MODIFIER_CODES = new Set([
  'AltLeft',
  'AltRight',
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'ShiftLeft',
  'ShiftRight',
]);

/**
 * 浏览器 / 系统保留组合（best-effort）。
 * 这些组合通常由浏览器优先处理，页面收不到 keydown，
 * 或者会直接关闭 / 新建标签页，因此录制时直接拒绝。
 */
const RESERVED_PRIMARY_CODES = new Set([
  'KeyT',
  'KeyN',
  'KeyW',
  'KeyL',
  'KeyD',
  'KeyF',
  'KeyP',
  'KeyH',
  'KeyJ',
  'KeyU',
  'KeyR',
  'KeyO',
  'KeyS',
  'KeyG',
  'KeyQ',
  'KeyM',
]);

const RESERVED_PRIMARY_SHIFT_CODES = new Set([
  'KeyT',
  'KeyN',
  'KeyW',
  'KeyI',
  'KeyJ',
  'KeyC',
  'KeyO',
  'KeyB',
  'KeyM',
  'KeyR',
  'KeyQ',
  'KeyS',
  'KeyG',
]);

/** 常用编辑组合：设为插件快捷键会覆盖网页里的复制、粘贴、撤销等基础操作 */
const COMMON_EDITING_CODES = new Set(['KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyA', 'KeyY']);

/** 只读取匹配需要的字段，便于测试用普通对象构造事件 */
export interface ShortcutEventLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

export function isSupportedShortcutCode(code: unknown): code is string {
  return typeof code === 'string' && SUPPORTED_CODE_PATTERN.test(code);
}

export function isModifierCode(code: string): boolean {
  return MODIFIER_CODES.has(code);
}

/**
 * 校验存储或录制结果是否是可用的快捷键配置。
 * 必须包含至少一个主修饰键（Ctrl / Alt / Meta），只按 Shift 不算，
 * 避免与正常输入冲突。
 */
export function isShortcutConfig(value: unknown): value is ShortcutConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<ShortcutConfig>;
  return (
    isSupportedShortcutCode(candidate.code) &&
    typeof candidate.ctrl === 'boolean' &&
    typeof candidate.alt === 'boolean' &&
    typeof candidate.shift === 'boolean' &&
    typeof candidate.meta === 'boolean' &&
    Boolean(candidate.ctrl || candidate.alt || candidate.meta)
  );
}

/** 把任意存储值收敛为合法配置；非法/缺失时回退指定的默认快捷键 */
export function normalizeShortcut(
  value: unknown,
  fallback: ShortcutConfig = DEFAULT_SHORTCUT,
): ShortcutConfig {
  if (!isShortcutConfig(value)) {
    logger.log('normalizeShortcut 配置非法，回退默认值', { fallback });
    return { ...fallback };
  }
  return {
    code: value.code,
    ctrl: value.ctrl,
    alt: value.alt,
    shift: value.shift,
    meta: value.meta,
  };
}

/** 精确匹配修饰键；长按重复与输入法组合期间不触发 */
export function matchesShortcut(event: ShortcutEventLike, config: ShortcutConfig): boolean {
  if (event.repeat || event.isComposing) return false;
  return (
    event.code === config.code &&
    event.ctrlKey === config.ctrl &&
    event.altKey === config.alt &&
    event.shiftKey === config.shift &&
    event.metaKey === config.meta
  );
}

/** 从录制中的键盘事件提取候选配置；只按修饰键或不支持的按键返回 null */
export function shortcutFromKeyboardEvent(event: ShortcutEventLike): ShortcutConfig | null {
  if (event.repeat || event.isComposing) {
    logger.log('shortcutFromKeyboardEvent 忽略：repeat/isComposing', {
      code: event.code,
      repeat: event.repeat ?? false,
      isComposing: event.isComposing ?? false,
    });
    return null;
  }
  if (isModifierCode(event.code)) {
    logger.log('shortcutFromKeyboardEvent 忽略：仅修饰键', { code: event.code });
    return null;
  }

  const candidate: ShortcutConfig = {
    code: event.code,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  };
  if (!isShortcutConfig(candidate)) {
    logger.log('shortcutFromKeyboardEvent 配置非法', { candidate });
    return null;
  }
  logger.log('shortcutFromKeyboardEvent 成功', { candidate });
  return candidate;
}

/** 浏览器 / 系统保留组合，录制时拒绝 */
export function isReservedShortcut(config: ShortcutConfig): boolean {
  if (config.code === 'F5' || config.code === 'F11' || config.code === 'F12') return true;
  if (config.alt && config.code === 'F4') return true;

  if ((config.ctrl || config.meta) && !config.alt) {
    return config.shift
      ? RESERVED_PRIMARY_SHIFT_CODES.has(config.code)
      : RESERVED_PRIMARY_CODES.has(config.code);
  }
  return false;
}

/** 常用编辑组合，录制时提示用户换一个 */
export function isCommonEditingShortcut(config: ShortcutConfig): boolean {
  return (config.ctrl || config.meta) && !config.alt && COMMON_EDITING_CODES.has(config.code);
}

function getKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

/** 拆成键帽片段，例如 ['Alt', 'Shift', 'X'] */
export function getShortcutParts(config: ShortcutConfig, isMac = false): string[] {
  const parts: string[] = [];
  if (config.ctrl) parts.push('Ctrl');
  if (config.alt) parts.push(isMac ? 'Option' : 'Alt');
  if (config.shift) parts.push('Shift');
  if (config.meta) parts.push(isMac ? 'Cmd' : 'Meta');
  parts.push(getKeyLabel(config.code));
  return parts;
}

export function formatShortcut(config: ShortcutConfig, isMac = false): string {
  return getShortcutParts(config, isMac).join(' + ');
}

/** 紧凑快捷键文本（如 Alt+Shift+X），适合放进按钮标签 */
export function formatShortcutCompact(config: ShortcutConfig, isMac = false): string {
  return getShortcutParts(config, isMac).join('+');
}

export function shortcutEquals(a: ShortcutConfig, b: ShortcutConfig): boolean {
  return (
    a.code === b.code &&
    a.ctrl === b.ctrl &&
    a.alt === b.alt &&
    a.shift === b.shift &&
    a.meta === b.meta
  );
}

/** 用于界面文案选择 Cmd / Option 等 macOS 标签 */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}
