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

beforeEach(() => {
  vi.resetAllMocks();
  storageLocal.get.mockResolvedValue({});
  storageLocal.set.mockResolvedValue(undefined);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('设置页复制模式选择', () => {
  it('默认选中普通模式并展示两种模式的差异说明', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios).toHaveLength(2);
    expect(radios[0]?.textContent).toContain('普通模式');
    expect(radios[0]?.textContent).toContain('默认');
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.textContent).toContain('简洁模式');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('false');

    const fullText = container.textContent ?? '';
    expect(fullText).toContain('页面路径');
    expect(fullText).toContain('紧凑 CSS');
    expect(fullText).toContain('去除 CSS');
    expect(fullText).toContain('仅保留一层子元素');
    expect(fullText).toContain('Token');
    expect(fullText).toContain('编辑器复制按钮');
    expect(fullText).toContain('Enter 键复制');
    expect(fullText).not.toContain('快捷键复制统一生效');

    await act(async () => {
      root.unmount();
    });
  });

  it('切换到简洁模式后立即写入存储并更新选中状态与提示', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    await act(async () => {
      radios[1]?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({ [STORAGE_KEYS.copyMode]: 'compact' });
    const updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[0]?.getAttribute('aria-checked')).toBe('false');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('简洁模式');

    // 再次点击当前已选模式不会重复写入
    storageLocal.set.mockClear();
    await act(async () => {
      updated[1]?.click();
    });
    expect(storageLocal.set).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
    });
  });

  it('启动时恢复已保存的简洁模式', async () => {
    storageLocal.get.mockImplementation(async (key: string) =>
      key === STORAGE_KEYS.copyMode ? { [key]: 'compact' } : {},
    );
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios[0]?.getAttribute('aria-checked')).toBe('false');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');

    await act(async () => {
      root.unmount();
    });
  });

  it('保存失败时保持原模式并提示错误', async () => {
    storageLocal.set.mockRejectedValueOnce(new Error('quota'));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    await act(async () => {
      radios[1]?.click();
    });
    await flush();

    const updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[0]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('false');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('保存失败');

    await act(async () => {
      root.unmount();
    });
  });
});
