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

async function clickTab(container: HTMLElement, tabId: 'tab-shortcuts' | 'tab-modes'): Promise<void> {
  const tab = container.querySelector<HTMLButtonElement>(`#${tabId}`);
  expect(tab).not.toBeNull();
  await act(async () => {
    tab?.click();
  });
  await flush();
}

function getHeader(container: HTMLElement): HTMLElement {
  const header = container.querySelector<HTMLElement>('header');
  expect(header).not.toBeNull();
  return header!;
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

describe('设置页双 Tab 导航', () => {
  it('默认展示快捷键设置 Tab，不渲染提示词与选择模式面板', async () => {
    const { container, root } = await renderApp();

    const shortcutsTab = container.querySelector<HTMLButtonElement>('#tab-shortcuts');
    const modesTab = container.querySelector<HTMLButtonElement>('#tab-modes');
    expect(shortcutsTab).not.toBeNull();
    expect(modesTab).not.toBeNull();
    expect(shortcutsTab?.getAttribute('role')).toBe('tab');
    expect(modesTab?.getAttribute('role')).toBe('tab');
    expect(container.querySelector('[role="tablist"]')).not.toBeNull();

    expect(shortcutsTab?.textContent?.trim()).toBe('快捷键设置');
    expect(modesTab?.textContent?.trim()).toBe('提示词与选择模式');
    expect(shortcutsTab?.getAttribute('aria-selected')).toBe('true');
    expect(modesTab?.getAttribute('aria-selected')).toBe('false');
    expect(shortcutsTab?.getAttribute('aria-controls')).toBe('panel-shortcuts');
    expect(modesTab?.getAttribute('aria-controls')).toBe('panel-modes');
    expect(shortcutsTab?.tabIndex).toBe(0);
    expect(modesTab?.tabIndex).toBe(-1);

    const shortcutsPanel = container.querySelector<HTMLElement>('#panel-shortcuts');
    expect(shortcutsPanel).not.toBeNull();
    expect(shortcutsPanel?.getAttribute('role')).toBe('tabpanel');
    expect(shortcutsPanel?.getAttribute('aria-labelledby')).toBe('tab-shortcuts');
    expect(container.querySelector('#panel-modes')).toBeNull();
    expect(container.querySelector('[data-vpb-copy-mode-section]')).toBeNull();
    expect(container.querySelector('[data-vpb-area-scope-section]')).toBeNull();

    expect(shortcutsPanel?.querySelector('[data-shortcut-action="pick"]')).not.toBeNull();
    expect(shortcutsPanel?.querySelector('[data-shortcut-action="panel"]')).not.toBeNull();
    expect(getHeader(container).textContent).toContain('Alt+Shift+E');
    expect(shortcutsPanel?.textContent).not.toContain('快捷键生效说明');
    expect(shortcutsPanel?.textContent).toContain('操作方式');
    expect(shortcutsPanel?.textContent).toContain('限制与建议');

    await act(async () => {
      root.unmount();
    });
  });

  it('点击提示词与选择模式 Tab 后展示复制模式与范围选择层级，并隐藏快捷键面板', async () => {
    const { container, root } = await renderApp();

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]');
    const header = container.querySelector<HTMLElement>('header');
    expect(tablist).not.toBeNull();
    expect(header).not.toBeNull();
    expect(header?.compareDocumentPosition(tablist!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await clickTab(container, 'tab-modes');

    expect(container.querySelector('#panel-shortcuts')).toBeNull();
    const modesPanel = container.querySelector<HTMLElement>('#panel-modes');
    expect(modesPanel).not.toBeNull();
    expect(modesPanel?.getAttribute('role')).toBe('tabpanel');
    expect(modesPanel?.getAttribute('aria-labelledby')).toBe('tab-modes');
    expect(container.querySelector('#tab-modes')?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('#tab-shortcuts')?.getAttribute('aria-selected')).toBe('false');
    expect(container.querySelector<HTMLButtonElement>('#tab-shortcuts')?.tabIndex).toBe(-1);
    expect(container.querySelector<HTMLButtonElement>('#tab-modes')?.tabIndex).toBe(0);

    const copySection = modesPanel?.querySelector<HTMLElement>('[data-vpb-copy-mode-section]');
    const scopeSection = modesPanel?.querySelector<HTMLElement>('[data-vpb-area-scope-section]');
    expect(copySection).not.toBeNull();
    expect(scopeSection).not.toBeNull();
    expect(copySection?.compareDocumentPosition(scopeSection!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(copySection?.textContent).toContain('复制模式');
    expect(copySection?.textContent).toContain('简洁模式');
    expect(copySection?.textContent).toContain('详细模式');
    expect(scopeSection?.textContent).toContain('仅包含父元素');
    expect(scopeSection?.textContent).toContain('包含所有元素');
    expect(modesPanel?.querySelector('[data-shortcut-action]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('支持左右方向键在两个 Tab 间切换并更新焦点与选中状态', async () => {
    const { container, root } = await renderApp();

    let shortcutsTab = container.querySelector<HTMLButtonElement>('#tab-shortcuts')!;
    shortcutsTab.focus();
    await act(async () => {
      shortcutsTab.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      );
    });
    await flush();

    expect(container.querySelector('#tab-modes')?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('#tab-modes')).toBe(document.activeElement);
    expect(container.querySelector('#panel-modes')).not.toBeNull();
    expect(container.querySelector('#panel-shortcuts')).toBeNull();

    const modesTab = container.querySelector<HTMLButtonElement>('#tab-modes')!;
    await act(async () => {
      modesTab.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
      );
    });
    await flush();

    shortcutsTab = container.querySelector<HTMLButtonElement>('#tab-shortcuts')!;
    expect(shortcutsTab.getAttribute('aria-selected')).toBe('true');
    expect(shortcutsTab).toBe(document.activeElement);
    expect(container.querySelector('#panel-shortcuts')).not.toBeNull();
    expect(container.querySelector('#panel-modes')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('录制快捷键过程中切换到另一 Tab 会自动取消录制，后续按键不再修改快捷键', async () => {
    const { container, root } = await renderApp();
    const pickCard = container.querySelector<HTMLElement>('[data-shortcut-action="pick"]');
    const recordButton = pickCard?.querySelector<HTMLButtonElement>('button');
    expect(recordButton).not.toBeNull();

    await act(async () => {
      recordButton?.click();
    });
    expect(pickCard?.textContent).toContain('取消录制');
    expect(pickCard?.textContent).toContain('Esc 取消');

    await clickTab(container, 'tab-modes');
    expect(container.querySelector('#panel-modes')).not.toBeNull();

    await clickTab(container, 'tab-shortcuts');
    const restoredCard = container.querySelector<HTMLElement>('[data-shortcut-action="pick"]');
    expect(restoredCard?.textContent).not.toContain('取消录制');
    expect(restoredCard?.textContent).toContain('修改快捷键');

    storageLocal.set.mockClear();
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

    expect(storageLocal.set).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
    });
  });

  it('顶部概览卡片状态徽标在两个 Tab 间切换修改后均实时同步', async () => {
    const { container, root } = await renderApp();
    const header = getHeader(container);

    expect(header.textContent).toContain('复制模式：简洁模式');
    expect(header.textContent).toContain('框选范围：仅包含父元素');
    expect(header.textContent).toContain('快捷键：');

    await clickTab(container, 'tab-modes');
    expect(getHeader(container).textContent).toContain('复制模式：简洁模式');
    expect(getHeader(container).textContent).toContain('框选范围：仅包含父元素');

    const copyRadios = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[aria-label="复制模式"] [role="radio"]'),
    );
    await act(async () => {
      copyRadios[0]?.click();
    });
    await flush();
    expect(getHeader(container).textContent).toContain('复制模式：详细模式');

    const scopeRadios = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '[aria-label="框选元素范围"] [role="radio"]',
      ),
    );
    await act(async () => {
      scopeRadios[1]?.click();
    });
    await flush();
    expect(getHeader(container).textContent).toContain('框选范围：包含所有元素');

    await clickTab(container, 'tab-shortcuts');
    expect(getHeader(container).textContent).toContain('复制模式：详细模式');
    expect(getHeader(container).textContent).toContain('框选范围：包含所有元素');

    const pickCard = container.querySelector<HTMLElement>('[data-shortcut-action="pick"]');
    const recordButton = pickCard?.querySelector<HTMLButtonElement>('button');
    await act(async () => {
      recordButton?.click();
    });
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
      [STORAGE_KEYS.shortcut]: {
        code: 'KeyK',
        ctrl: true,
        alt: true,
        shift: false,
        meta: false,
      },
    });
    expect(getHeader(container).textContent).toContain('Ctrl+Alt+K');

    await act(async () => {
      root.unmount();
    });
  });

  it('点击顶部状态徽标可切换到对应 Tab', async () => {
    const { container, root } = await renderApp();

    const modeBadge = Array.from(getHeader(container).querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.includes('复制模式：'),
    );
    expect(modeBadge).toBeDefined();
    await act(async () => {
      modeBadge?.click();
    });
    await flush();
    expect(container.querySelector('#panel-modes')).not.toBeNull();

    const shortcutBadge = Array.from(
      getHeader(container).querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent?.includes('快捷键：'));
    expect(shortcutBadge).toBeDefined();
    await act(async () => {
      shortcutBadge?.click();
    });
    await flush();
    expect(container.querySelector('#panel-shortcuts')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});
