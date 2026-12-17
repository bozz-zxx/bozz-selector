import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AREA_SHORTCUT,
  DEFAULT_CLEAR_SHORTCUT,
  DEFAULT_PANEL_SHORTCUT,
  DEFAULT_SCREENSHOT_SHORTCUT,
  DEFAULT_SHORTCUT,
  formatShortcut,
  formatShortcutCompact,
  getShortcutParts,
  isCommonEditingShortcut,
  isReservedShortcut,
  isShortcutConfig,
  matchesShortcut,
  normalizeShortcut,
  shortcutEquals,
  shortcutFromKeyboardEvent,
  type ShortcutEventLike,
} from '../core/shortcut';
import type { ShortcutConfig } from '../core/types';

function eventLike(overrides: Partial<ShortcutEventLike> = {}): ShortcutEventLike {
  return {
    code: 'KeyX',
    ctrlKey: false,
    altKey: true,
    shiftKey: true,
    metaKey: false,
    repeat: false,
    isComposing: false,
    ...overrides,
  };
}

function config(overrides: Partial<ShortcutConfig> = {}): ShortcutConfig {
  return {
    code: 'KeyX',
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    ...overrides,
  };
}

describe('matchesShortcut', () => {
  it('默认配置匹配 Alt + Shift + X', () => {
    expect(matchesShortcut(eventLike(), DEFAULT_SHORTCUT)).toBe(true);
  });

  it('精确匹配修饰键，多按一个修饰键不触发', () => {
    expect(matchesShortcut(eventLike({ ctrlKey: true }), DEFAULT_SHORTCUT)).toBe(false);
    expect(matchesShortcut(eventLike({ metaKey: true }), DEFAULT_SHORTCUT)).toBe(false);
    expect(matchesShortcut(eventLike({ shiftKey: false }), DEFAULT_SHORTCUT)).toBe(false);
  });

  it('按键不同不触发', () => {
    expect(matchesShortcut(eventLike({ code: 'KeyK' }), DEFAULT_SHORTCUT)).toBe(false);
  });

  it('长按重复事件不触发', () => {
    expect(matchesShortcut(eventLike({ repeat: true }), DEFAULT_SHORTCUT)).toBe(false);
  });

  it('输入法组合期间不触发', () => {
    expect(matchesShortcut(eventLike({ isComposing: true }), DEFAULT_SHORTCUT)).toBe(false);
  });

  it('支持 Cmd / Meta 组合', () => {
    const metaShortcut = config({
      code: 'KeyK',
      alt: false,
      shift: false,
      meta: true,
    });
    expect(
      matchesShortcut(eventLike({ code: 'KeyK', altKey: false, shiftKey: false, metaKey: true }), metaShortcut),
    ).toBe(true);
  });
});

describe('isShortcutConfig', () => {
  it('接受默认配置与合法自定义配置', () => {
    expect(isShortcutConfig(DEFAULT_SHORTCUT)).toBe(true);
    expect(
      isShortcutConfig({ code: 'Digit1', ctrl: true, alt: false, shift: true, meta: false }),
    ).toBe(true);
    expect(
      isShortcutConfig({ code: 'F8', ctrl: false, alt: false, shift: false, meta: true }),
    ).toBe(true);
  });

  it('拒绝非对象与数组', () => {
    expect(isShortcutConfig(null)).toBe(false);
    expect(isShortcutConfig(undefined)).toBe(false);
    expect(isShortcutConfig('Alt+Shift+X')).toBe(false);
    expect(isShortcutConfig([])).toBe(false);
  });

  it('拒绝不支持的按键', () => {
    expect(isShortcutConfig(config({ code: 'Escape' }))).toBe(false);
    expect(isShortcutConfig(config({ code: 'Tab' }))).toBe(false);
    expect(isShortcutConfig(config({ code: 'ArrowUp' }))).toBe(false);
    expect(isShortcutConfig(config({ code: 'Space' }))).toBe(false);
    expect(isShortcutConfig(config({ code: 'ShiftLeft' }))).toBe(false);
    expect(isShortcutConfig(config({ code: 'KeyAA' }))).toBe(false);
  });

  it('拒绝只有 Shift 的配置', () => {
    expect(
      isShortcutConfig({ code: 'KeyX', ctrl: false, alt: false, shift: true, meta: false }),
    ).toBe(false);
  });

  it('拒绝修饰键类型错误的配置', () => {
    expect(
      isShortcutConfig({ ...DEFAULT_SHORTCUT, ctrl: 'yes' } as unknown),
    ).toBe(false);
    expect(
      isShortcutConfig({ ...DEFAULT_SHORTCUT, alt: 1 } as unknown),
    ).toBe(false);
  });
});

describe('normalizeShortcut', () => {
  it('非法值回退默认快捷键', () => {
    expect(normalizeShortcut({ code: 'Escape' })).toEqual(DEFAULT_SHORTCUT);
    expect(normalizeShortcut(null)).toEqual(DEFAULT_SHORTCUT);
  });

  it('支持传入自定义回退默认值', () => {
    expect(normalizeShortcut({ code: 'Escape' }, DEFAULT_AREA_SHORTCUT)).toEqual(
      DEFAULT_AREA_SHORTCUT,
    );
    expect(normalizeShortcut(undefined, DEFAULT_AREA_SHORTCUT)).toEqual(DEFAULT_AREA_SHORTCUT);
    expect(normalizeShortcut({ code: 'Escape' }, DEFAULT_CLEAR_SHORTCUT)).toEqual(
      DEFAULT_CLEAR_SHORTCUT,
    );
    expect(normalizeShortcut(null, DEFAULT_SCREENSHOT_SHORTCUT)).toEqual(
      DEFAULT_SCREENSHOT_SHORTCUT,
    );
  });

  it('合法值只保留已知字段', () => {
    const normalized = normalizeShortcut({ ...DEFAULT_SHORTCUT, extra: true });
    expect(normalized).toEqual(DEFAULT_SHORTCUT);
    expect(Object.keys(normalized).sort()).toEqual(['alt', 'code', 'ctrl', 'meta', 'shift']);
  });
});

describe('shortcutFromKeyboardEvent', () => {
  it('只按修饰键时返回 null', () => {
    expect(
      shortcutFromKeyboardEvent(eventLike({ code: 'ShiftLeft', ctrlKey: true, altKey: false })),
    ).toBeNull();
    expect(
      shortcutFromKeyboardEvent(eventLike({ code: 'AltRight', ctrlKey: false, altKey: true })),
    ).toBeNull();
  });

  it('合法组合返回配置', () => {
    expect(shortcutFromKeyboardEvent(eventLike())).toEqual(DEFAULT_SHORTCUT);
    expect(
      shortcutFromKeyboardEvent(
        eventLike({ code: 'Digit1', ctrlKey: true, altKey: false, shiftKey: true }),
      ),
    ).toEqual({ code: 'Digit1', ctrl: true, alt: false, shift: true, meta: false });
  });

  it('不支持的按键返回 null', () => {
    expect(shortcutFromKeyboardEvent(eventLike({ code: 'Escape' }))).toBeNull();
    expect(shortcutFromKeyboardEvent(eventLike({ code: 'Tab' }))).toBeNull();
  });

  it('重复或输入法组合事件返回 null', () => {
    expect(shortcutFromKeyboardEvent(eventLike({ repeat: true }))).toBeNull();
    expect(shortcutFromKeyboardEvent(eventLike({ isComposing: true }))).toBeNull();
  });
});

describe('formatShortcut', () => {
  it('非 macOS 使用 Alt 标签', () => {
    expect(formatShortcut(DEFAULT_SHORTCUT)).toBe('Alt + Shift + X');
    expect(formatShortcut(DEFAULT_SHORTCUT, false)).toBe('Alt + Shift + X');
  });

  it('macOS 使用 Option / Cmd 标签', () => {
    expect(formatShortcut(DEFAULT_SHORTCUT, true)).toBe('Option + Shift + X');
    expect(
      formatShortcut(config({ code: 'KeyK', alt: false, shift: false, meta: true }), true),
    ).toBe('Cmd + K');
  });

  it('按固定顺序输出修饰键', () => {
    const full = config({
      code: 'KeyK',
      ctrl: true,
      alt: true,
      shift: true,
      meta: true,
    });
    expect(getShortcutParts(full)).toEqual(['Ctrl', 'Alt', 'Shift', 'Meta', 'K']);
    expect(formatShortcut(full)).toBe('Ctrl + Alt + Shift + Meta + K');
  });
});

describe('新增快捷键默认值', () => {
  it('范围选择默认为 Alt + Shift + Z', () => {
    expect(DEFAULT_AREA_SHORTCUT).toEqual({
      code: 'KeyZ',
      ctrl: false,
      alt: true,
      shift: true,
      meta: false,
    });
    expect(formatShortcut(DEFAULT_AREA_SHORTCUT)).toBe('Alt + Shift + Z');
    expect(formatShortcutCompact(DEFAULT_AREA_SHORTCUT)).toBe('Alt+Shift+Z');
  });

  it('清空输入框默认为 Alt + Shift + C，截图默认为 Alt + Shift + S', () => {
    expect(DEFAULT_CLEAR_SHORTCUT).toEqual({
      code: 'KeyC',
      ctrl: false,
      alt: true,
      shift: true,
      meta: false,
    });
    expect(DEFAULT_SCREENSHOT_SHORTCUT).toEqual({
      code: 'KeyS',
      ctrl: false,
      alt: true,
      shift: true,
      meta: false,
    });
  });

  it('呼出/收起输入框面板默认为 Alt + Shift + E', () => {
    expect(DEFAULT_PANEL_SHORTCUT).toEqual({
      code: 'KeyE',
      ctrl: false,
      alt: true,
      shift: true,
      meta: false,
    });
    expect(formatShortcut(DEFAULT_PANEL_SHORTCUT)).toBe('Alt + Shift + E');
    expect(formatShortcutCompact(DEFAULT_PANEL_SHORTCUT)).toBe('Alt+Shift+E');
  });

  it('五个默认快捷键互不冲突且均非浏览器保留或常用编辑组合', () => {
    const defaults = [
      DEFAULT_SHORTCUT,
      DEFAULT_AREA_SHORTCUT,
      DEFAULT_CLEAR_SHORTCUT,
      DEFAULT_SCREENSHOT_SHORTCUT,
      DEFAULT_PANEL_SHORTCUT,
    ];
    expect(new Set(defaults.map((item) => JSON.stringify(item))).size).toBe(5);
    for (const item of defaults) {
      expect(isReservedShortcut(item)).toBe(false);
      expect(isCommonEditingShortcut(item)).toBe(false);
    }
  });
});

describe('isReservedShortcut', () => {
  it('识别浏览器保留组合', () => {
    expect(isReservedShortcut(config({ code: 'KeyW', ctrl: true }))).toBe(true);
    expect(isReservedShortcut(config({ code: 'KeyT', ctrl: true, shift: true }))).toBe(true);
    expect(isReservedShortcut(config({ code: 'KeyW', ctrl: false, meta: true }))).toBe(true);
    expect(isReservedShortcut(config({ code: 'F4', alt: true }))).toBe(true);
    expect(isReservedShortcut(config({ code: 'F11', ctrl: true }))).toBe(true);
  });

  it('普通组合不视为保留', () => {
    expect(isReservedShortcut(DEFAULT_SHORTCUT)).toBe(false);
    expect(
      isReservedShortcut(config({ code: 'KeyX', alt: false, shift: true, ctrl: true })),
    ).toBe(false);
    expect(
      isReservedShortcut(config({ code: 'KeyC', ctrl: true, alt: true })),
    ).toBe(false);
  });
});

describe('isCommonEditingShortcut', () => {
  it('识别复制、粘贴、撤销等编辑组合', () => {
    expect(isCommonEditingShortcut(config({ code: 'KeyC', ctrl: true, alt: false, shift: false }))).toBe(true);
    expect(isCommonEditingShortcut(config({ code: 'KeyV', ctrl: false, meta: true, alt: false, shift: false }))).toBe(true);
    expect(isCommonEditingShortcut(config({ code: 'KeyZ', ctrl: true, shift: true }))).toBe(true);
    expect(isCommonEditingShortcut(config({ code: 'KeyA', ctrl: true }))).toBe(true);
  });

  it('AltGr 或纯 Alt 组合不视为编辑组合', () => {
    expect(isCommonEditingShortcut(config({ code: 'KeyC', ctrl: true, alt: true }))).toBe(false);
    expect(isCommonEditingShortcut(config({ code: 'KeyC', ctrl: false, alt: true }))).toBe(false);
  });
});

describe('shortcutEquals', () => {
  it('比较全部字段', () => {
    expect(shortcutEquals(DEFAULT_SHORTCUT, { ...DEFAULT_SHORTCUT })).toBe(true);
    expect(shortcutEquals(DEFAULT_SHORTCUT, config({ code: 'KeyK' }))).toBe(false);
    expect(shortcutEquals(DEFAULT_SHORTCUT, config({ ctrl: true }))).toBe(false);
  });
});
