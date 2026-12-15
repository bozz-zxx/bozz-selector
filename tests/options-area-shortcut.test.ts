import React from 'react';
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
import { DEFAULT_AREA_SHORTCUT, DEFAULT_SHORTCUT } from '../core/shortcut';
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

describe('设置页范围选择快捷键', () => {
  it('展示选择页面元素与范围选择两个快捷键及默认值', async () => {
    const { container, root } = await renderApp();
    const pick = container.querySelector<HTMLElement>('[data-shortcut-action="pick"]');
    const area = container.querySelector<HTMLElement>('[data-shortcut-action="area"]');

    expect(pick).not.toBeNull();
    expect(area).not.toBeNull();
    expect(pick?.textContent).toContain('选择页面元素');
    expect(pick?.textContent).toContain('Alt + Shift + X');
    expect(area?.textContent).toContain('范围选择（拖拽框选）');
    expect(area?.textContent).toContain('Alt + Shift + Z');

    await act(async () => {
      root.unmount();
    });
  });

  it('录制范围选择快捷键后写入独立存储键', async () => {
    const { container, root } = await renderApp();
    const areaCard = container.querySelector<HTMLElement>('[data-shortcut-action="area"]');
    const recordButton = areaCard?.querySelector<HTMLButtonElement>('button');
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
      [STORAGE_KEYS.areaShortcut]: candidate,
    });
    expect(storageLocal.set).not.toHaveBeenCalledWith({
      [STORAGE_KEYS.shortcut]: candidate,
    });

    await act(async () => {
      root.unmount();
    });
  });

  it('拒绝与元素选择快捷键重复的组合', async () => {
    const { container, root } = await renderApp();
    const areaCard = container.querySelector<HTMLElement>('[data-shortcut-action="area"]');
    const recordButton = areaCard?.querySelector<HTMLButtonElement>('button');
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

  it('恢复默认只写入范围选择快捷键的默认值', async () => {
    storageLocal.get.mockImplementation(async (key: string) => {
      if (key === STORAGE_KEYS.areaShortcut) {
        return {
          [key]: { code: 'KeyK', ctrl: true, alt: true, shift: false, meta: false },
        };
      }
      return {};
    });
    const { container, root } = await renderApp();
    const areaCard = container.querySelector<HTMLElement>('[data-shortcut-action="area"]');
    const buttons = Array.from(areaCard?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const resetButton = buttons[1];
    await act(async () => {
      resetButton?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.areaShortcut]: DEFAULT_AREA_SHORTCUT,
    });
    expect(storageLocal.set).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});
