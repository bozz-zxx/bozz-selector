import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      getManifest: vi.fn(() => ({ version: '0.1.0' })),
    },
    storage: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
        remove: vi.fn(),
      },
    },
  },
}));

import { browser } from 'wxt/browser';
import {
  DEFAULT_CLEAR_SHORTCUT,
  DEFAULT_PANEL_SHORTCUT,
  DEFAULT_SHORTCUT,
} from '../core/shortcut';
import { STORAGE_KEYS } from '../core/storage';
import { App } from '../entrypoints/options/App';

const storageLocal = browser.storage.local as unknown as {
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
};

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderApp(): Promise<{
  container: HTMLDivElement;
  root: ReturnType<typeof createRoot>;
}> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(App));
  });
  await flush();
  return { container, root };
}

beforeEach(() => {
  vi.resetAllMocks();
  storageLocal.get.mockResolvedValue({});
  storageLocal.set.mockResolvedValue(undefined);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('设置页快捷键配置', () => {
  it('展示五个快捷键（含呼出/收起输入框面板）及默认值', async () => {
    const { container, root } = await renderApp();
    const pick = container.querySelector<HTMLElement>('[data-shortcut-action="pick"]');
    const clear = container.querySelector<HTMLElement>('[data-shortcut-action="clear"]');
    const screenshot = container.querySelector<HTMLElement>('[data-shortcut-action="screenshot"]');
    const panel = container.querySelector<HTMLElement>('[data-shortcut-action="panel"]');

    expect(pick).not.toBeNull();
    expect(clear).not.toBeNull();
    expect(screenshot).not.toBeNull();
    expect(panel).not.toBeNull();
    expect(clear?.textContent).toContain('清空输入框');
    expect(clear?.textContent).toContain('Alt + Shift + C');
    expect(screenshot?.textContent).toContain('保存上一个选中元素截图');
    expect(screenshot?.textContent).toContain('Alt + Shift + S');
    expect(panel?.textContent).toContain('呼出/收起输入框面板');
    expect(panel?.textContent).toContain('Alt + Shift + E');

    await act(async () => {
      root.unmount();
    });
  });

  it('录制保存元素截图快捷键后写入独立存储键', async () => {
    const { container, root } = await renderApp();
    const screenshotCard = container.querySelector<HTMLElement>(
      '[data-shortcut-action="screenshot"]',
    );
    const recordButton = screenshotCard?.querySelector<HTMLButtonElement>('button');
    await act(async () => {
      recordButton?.click();
    });

    const candidate = {
      code: 'KeyK',
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    };
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyK',
          key: 'k',
          ctrlKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.screenshotShortcut]: candidate,
    });
    expect(storageLocal.set).not.toHaveBeenCalledWith({
      [STORAGE_KEYS.shortcut]: candidate,
    });

    await act(async () => {
      root.unmount();
    });
  });

  it('录制呼出/收起输入框面板快捷键后写入独立存储键', async () => {
    const { container, root } = await renderApp();
    const panelCard = container.querySelector<HTMLElement>('[data-shortcut-action="panel"]');
    const recordButton = panelCard?.querySelector<HTMLButtonElement>('button');
    await act(async () => {
      recordButton?.click();
    });

    const candidate = {
      code: 'KeyK',
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    };
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyK',
          key: 'k',
          ctrlKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.panelShortcut]: candidate,
    });
    expect(storageLocal.set).not.toHaveBeenCalledWith({
      [STORAGE_KEYS.screenshotShortcut]: candidate,
    });

    await act(async () => {
      root.unmount();
    });
  });

  it('新增的面板快捷键参与冲突校验，拒绝与其他功能重复的组合', async () => {
    const { container, root } = await renderApp();
    const screenshotCard = container.querySelector<HTMLElement>(
      '[data-shortcut-action="screenshot"]',
    );
    const recordButton = screenshotCard?.querySelector<HTMLButtonElement>('button');
    await act(async () => {
      recordButton?.click();
    });

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: DEFAULT_PANEL_SHORTCUT.code,
          key: 'E',
          altKey: DEFAULT_PANEL_SHORTCUT.alt,
          shiftKey: DEFAULT_PANEL_SHORTCUT.shift,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush();

    expect(storageLocal.set).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      '呼出/收起输入框面板',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('拒绝与已有功能重复的快捷键组合', async () => {
    const { container, root } = await renderApp();
    const clearCard = container.querySelector<HTMLElement>('[data-shortcut-action="clear"]');
    const recordButton = clearCard?.querySelector<HTMLButtonElement>('button');
    await act(async () => {
      recordButton?.click();
    });

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: DEFAULT_SHORTCUT.code,
          key: 'X',
          altKey: DEFAULT_SHORTCUT.alt,
          shiftKey: DEFAULT_SHORTCUT.shift,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush();

    expect(storageLocal.set).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      '选择页面元素',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('恢复默认只写入对应功能的默认快捷键', async () => {
    storageLocal.get.mockImplementation(async (key: string) => {
      if (key === STORAGE_KEYS.clearShortcut) {
        return {
          [key]: { code: 'KeyK', ctrl: true, alt: true, shift: false, meta: false },
        };
      }
      return {};
    });
    const { container, root } = await renderApp();
    const clearCard = container.querySelector<HTMLElement>('[data-shortcut-action="clear"]');
    const buttons = Array.from(clearCard?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const resetButton = buttons[1];
    await act(async () => {
      resetButton?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.clearShortcut]: DEFAULT_CLEAR_SHORTCUT,
    });
    expect(storageLocal.set).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
  it('恢复默认只写入呼出/收起输入框面板快捷键的默认值', async () => {
    storageLocal.get.mockImplementation(async (key: string) => {
      if (key === STORAGE_KEYS.panelShortcut) {
        return {
          [key]: { code: 'KeyK', ctrl: true, alt: true, shift: false, meta: false },
        };
      }
      return {};
    });
    const { container, root } = await renderApp();
    const panelCard = container.querySelector<HTMLElement>('[data-shortcut-action="panel"]');
    const buttons = Array.from(panelCard?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const resetButton = buttons[1];
    await act(async () => {
      resetButton?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.panelShortcut]: DEFAULT_PANEL_SHORTCUT,
    });
    expect(storageLocal.set).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('不再渲染快捷键生效说明区块', async () => {
    const { container, root } = await renderApp();
    const panel = container.querySelector<HTMLElement>('#panel-shortcuts');

    expect(panel).not.toBeNull();
    expect(panel?.textContent).not.toContain('快捷键生效说明');
    expect(panel?.querySelector('aside')).toBeNull();
    expect(panel?.textContent).toContain('操作方式');
    expect(panel?.textContent).toContain('限制与建议');

    await act(async () => {
      root.unmount();
    });
  });

  it('五个快捷键设置项位于 2 列网格容器中，窄屏回落单列', async () => {
    const { container, root } = await renderApp();
    const grid = container.querySelector<HTMLElement>('#panel-shortcuts [data-shortcut-grid]');

    expect(grid).not.toBeNull();
    expect(grid?.classList.contains('vpb-shortcut-grid')).toBe(true);
    const cards = Array.from(grid?.children ?? []) as HTMLElement[];
    expect(cards).toHaveLength(5);
    expect(cards.map((card) => card.dataset.shortcutAction)).toEqual([
      'pick',
      'area',
      'clear',
      'screenshot',
      'panel',
    ]);
    for (const card of cards) {
      expect(card.querySelector('h3')).not.toBeNull();
      expect(card.querySelector('kbd')).not.toBeNull();
      const buttons = Array.from(card.querySelectorAll<HTMLButtonElement>('button'));
      expect(buttons).toHaveLength(2);
      expect(buttons[0]?.textContent).toBe('修改快捷键');
      expect(buttons[1]?.textContent).toBe('恢复默认');
    }

    const css = readFileSync(resolve(process.cwd(), 'entrypoints/options/style.css'), 'utf-8');
    expect(css).toContain('.vpb-shortcut-grid');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toContain('@media (max-width: 720px)');

    await act(async () => {
      root.unmount();
    });
  });
});

