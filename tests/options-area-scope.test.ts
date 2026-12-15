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

function getAreaScopeRadios(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>(
      '[aria-label="框选元素范围"] [role="radio"]',
    ),
  );
}

function getTip(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-vpb-area-scope-tip]');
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
  const modesTab = container.querySelector<HTMLButtonElement>('#tab-modes');
  expect(modesTab).not.toBeNull();
  await act(async () => {
    modesTab?.click();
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

describe('设置页框选元素范围', () => {
  it('默认选中仅包含父元素、不显示冗余提示，并在包含所有元素时展示提醒 Tips', async () => {
    const { container, root } = await renderApp();

    const radios = getAreaScopeRadios(container);
    expect(radios).toHaveLength(2);
    expect(radios[0]?.textContent).toContain('仅包含父元素');
    expect(radios[0]?.textContent).toContain('默认');
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.textContent).toContain('包含所有元素');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('false');
    expect(getTip(container)).toBeNull();

    await act(async () => {
      radios[1]?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.areaSelectScope]: 'all',
    });
    const updated = getAreaScopeRadios(container);
    expect(updated[0]?.getAttribute('aria-checked')).toBe('false');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('true');
    const tip = getTip(container);
    expect(tip).not.toBeNull();
    expect(tip?.textContent).toContain(
      '选择包含所有元素可能会选中过多冗余元素（建议多数场景使用“仅包含父元素”）',
    );
    expect(
      container.querySelector('[data-vpb-area-scope-section] [role="status"]')?.textContent,
    ).toContain('包含所有元素');

    // 切回仅包含父元素后 Tips 隐藏并持久化 top-level
    storageLocal.set.mockClear();
    await act(async () => {
      updated[0]?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({
      [STORAGE_KEYS.areaSelectScope]: 'top-level',
    });
    expect(getTip(container)).toBeNull();
    const restored = getAreaScopeRadios(container);
    expect(restored[0]?.getAttribute('aria-checked')).toBe('true');
    expect(restored[1]?.getAttribute('aria-checked')).toBe('false');

    // 点击当前已选项不重复写入
    storageLocal.set.mockClear();
    await act(async () => {
      restored[0]?.click();
    });
    expect(storageLocal.set).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
    });
  });

  it('启动时恢复已保存的包含所有元素并直接展示提醒 Tips', async () => {
    storageLocal.get.mockImplementation(async (key: string) =>
      key === STORAGE_KEYS.areaSelectScope ? { [key]: 'all' } : {},
    );
    const { container, root } = await renderApp();

    const radios = getAreaScopeRadios(container);
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
    expect(getTip(container)?.textContent).toContain('选择包含所有元素可能会选中过多冗余元素');

    await act(async () => {
      root.unmount();
    });
  });

  it('保存失败时保持原选项并提示错误', async () => {
    storageLocal.set.mockRejectedValueOnce(new Error('quota'));
    const { container, root } = await renderApp();

    const radios = getAreaScopeRadios(container);
    await act(async () => {
      radios[1]?.click();
    });
    await flush();

    const updated = getAreaScopeRadios(container);
    expect(updated[0]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('false');
    expect(getTip(container)).toBeNull();
    expect(
      container.querySelector('[data-vpb-area-scope-section] [role="status"]')?.textContent,
    ).toContain('保存失败');

    await act(async () => {
      root.unmount();
    });
  });
});
