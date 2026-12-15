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
import {
  COPY_MODE_EXAMPLE_INSTRUCTION,
  COPY_MODE_EXAMPLE_PAGE_PATH,
  buildCopyModeExampleText,
  buildCopyModeExamples,
} from '../entrypoints/options/copy-mode-example';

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
  it('默认选中简洁模式并展示详细/简洁两种模式的差异说明', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios).toHaveLength(2);
    expect(radios[0]?.textContent).toContain('详细模式');
    expect(radios[0]?.getAttribute('aria-checked')).toBe('false');
    expect(radios[1]?.textContent).toContain('简洁模式');
    expect(radios[1]?.textContent).toContain('默认');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');

    const fullText = container.textContent ?? '';
    expect(fullText).toContain('详细模式');
    expect(fullText).not.toContain('普通模式');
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

  it('从默认简洁模式切换到详细模式后立即写入内部值 normal 并更新选中状态与提示', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    await act(async () => {
      radios[0]?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({ [STORAGE_KEYS.copyMode]: 'normal' });
    const updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[0]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('false');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('详细模式');

    // 再次点击当前已选模式不会重复写入
    storageLocal.set.mockClear();
    await act(async () => {
      updated[0]?.click();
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

  it('启动时恢复已保存的详细模式（内部值 normal）', async () => {
    storageLocal.get.mockImplementation(async (key: string) =>
      key === STORAGE_KEYS.copyMode ? { [key]: 'normal' } : {},
    );
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });
    await flush();

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('false');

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
      radios[0]?.click();
    });
    await flush();

    const updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[0]?.getAttribute('aria-checked')).toBe('false');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('保存失败');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('设置页复制模式示例对比区', () => {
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

  function getExampleCard(container: HTMLElement, mode: 'normal' | 'compact'): HTMLElement {
    const card = container.querySelector<HTMLElement>(`[data-copy-mode-example="${mode}"]`);
    expect(card).not.toBeNull();
    return card!;
  }

  it('默认渲染详细模式与简洁模式示例，内容由真实复制链路生成', async () => {
    const { container, root } = await renderApp();
    const examples = buildCopyModeExamples();
    const normalCard = getExampleCard(container, 'normal');
    const compactCard = getExampleCard(container, 'compact');

    expect(container.querySelectorAll('[data-copy-mode-example]')).toHaveLength(2);
    expect(container.textContent).toContain(`详细 ${examples.normal.charCount} 字符`);
    expect(container.textContent).not.toContain(`普通 ${examples.normal.charCount} 字符`);
    expect(normalCard.querySelector('pre')?.textContent).toBe(examples.normal.text);
    expect(normalCard.querySelector('pre')?.textContent).toBe(buildCopyModeExampleText('normal'));
    expect(compactCard.querySelector('pre')?.textContent).toBe(examples.compact.text);
    expect(compactCard.querySelector('pre')?.textContent).toBe(buildCopyModeExampleText('compact'));

    const normalText = normalCard.querySelector('pre')?.textContent ?? '';
    expect(normalText).toContain(`页面路径: ${COPY_MODE_EXAMPLE_PAGE_PATH}`);
    expect(normalText).toContain('【元素 1】');
    expect(normalText).toContain('HTML：');
    expect(normalText).toContain('CSS：');
    expect(normalText).toContain(COPY_MODE_EXAMPLE_INSTRUCTION);
    expect(normalText).toContain('data-role="head"');
    const cssLine = normalText.split('\n').find((line) => line.startsWith('CSS：')) ?? '';
    const cssBody = cssLine.slice('CSS：'.length);
    expect(cssBody).toContain('div#product-card');
    expect(cssBody).not.toMatch(/\r|\n/);
    // 与真实 extractKeyStyles 输出一致：逐边 padding、rgb/rgba、末尾 border 简写
    expect(cssBody).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(cssBody).not.toContain('padding:');
    expect(cssBody).toContain('padding-top: 16px;');
    expect(cssBody).toContain('padding-right: 16px;');
    expect(cssBody).toContain('padding-bottom: 16px;');
    expect(cssBody).toContain('padding-left: 16px;');
    expect(cssBody).toContain('color: rgb(17, 24, 39);');
    expect(cssBody).toContain('background-color: rgb(255, 255, 255);');
    expect(cssBody).toContain('box-shadow: rgba(15, 20, 25, 0.06) 0px 2px 8px 0px;');
    expect(cssBody.trim().endsWith('border: 1px solid rgb(229, 231, 235); }')).toBe(true);
    expect(cssBody.indexOf('width: 320px;')).toBeLessThan(cssBody.indexOf('padding-top: 16px;'));
    expect(cssBody.indexOf('padding-top: 16px;')).toBeLessThan(
      cssBody.indexOf('padding-right: 16px;'),
    );
    expect(cssBody.indexOf('padding-left: 16px;')).toBeLessThan(
      cssBody.indexOf('font-size: 14px;'),
    );
    expect(cssBody.indexOf('border-radius: 8px;')).toBeLessThan(
      cssBody.indexOf('box-shadow: rgba(15, 20, 25, 0.06) 0px 2px 8px 0px;'),
    );
    expect(cssBody.indexOf('box-shadow:')).toBeLessThan(
      cssBody.indexOf('border: 1px solid rgb(229, 231, 235);'),
    );

    const normalPre = normalCard.querySelector('pre');
    const compactPre = compactCard.querySelector('pre');
    expect(normalPre?.className).toContain('break-words');
    expect(normalPre?.className).toContain('[overflow-wrap:anywhere]');
    expect(normalPre?.className).not.toContain('break-all');
    expect(compactPre?.className).not.toContain('break-all');

    const comparisonGrid = normalCard.parentElement;
    expect(comparisonGrid?.className).toContain('items-start');

    const compactText = compactCard.querySelector('pre')?.textContent ?? '';
    expect(compactText).toContain(`页面路径: ${COPY_MODE_EXAMPLE_PAGE_PATH}`);
    expect(compactText).toContain('HTML：<div id="product-card"');
    expect(compactText).toContain('<div>…</div>');
    expect(compactText).toContain('</div>');
    expect(compactText).toContain(COPY_MODE_EXAMPLE_INSTRUCTION);
    expect(compactText).not.toContain('CSS：');
    expect(compactText).not.toContain('data-role="head"');
    expect(compactText).not.toContain('\n\n');

    expect(examples.compact.charCount).toBeLessThan(examples.normal.charCount);
    expect(examples.compact.charCount).toBeLessThanOrEqual(
      Math.floor(examples.normal.charCount * 0.6),
    );
    expect(examples.savedPercent).toBeGreaterThan(0);
    expect(compactCard.textContent).toContain('字符数：' + examples.compact.charCount);
    expect(compactCard.textContent).toContain(`省约 ${examples.savedPercent}% 字符`);
    expect(normalCard.textContent).toContain('字符数：' + examples.normal.charCount);
    // 简洁模式卡片底部展示精简变化摘要
    expect(compactCard.textContent).toContain('精简变化摘要');
    expect(compactCard.textContent).toContain('去除 CSS 样式与内联 style 属性');
    expect(compactCard.textContent).toContain('4 层嵌套收拢为 1 层闭合标签，深层用 … 省略');
    expect(compactCard.textContent).toContain(
      `消除空行与多余空白，减少约 ${examples.savedPercent}% 字符`,
    );
    expect(normalCard.textContent).not.toContain('精简变化摘要');

    await act(async () => {
      root.unmount();
    });
  });

  it('元素选择快捷键区块渲染在复制模式区块之前，示例 pre 具备限高滚动样式', async () => {
    const { container, root } = await renderApp();

    const headings = Array.from(container.querySelectorAll('h2')).map((heading) =>
      heading.textContent?.trim(),
    );
    const shortcutIndex = headings.indexOf('元素选择快捷键');
    const copyModeIndex = headings.indexOf('复制模式');
    expect(shortcutIndex).toBeGreaterThanOrEqual(0);
    expect(copyModeIndex).toBeGreaterThan(shortcutIndex);

    const shortcutHeading = Array.from(container.querySelectorAll('h2')).find(
      (heading) => heading.textContent?.trim() === '元素选择快捷键',
    );
    const copyModeHeading = Array.from(container.querySelectorAll('h2')).find(
      (heading) => heading.textContent?.trim() === '复制模式',
    );
    expect(shortcutHeading?.compareDocumentPosition(copyModeHeading!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    const normalPre = getExampleCard(container, 'normal').querySelector('pre');
    const compactPre = getExampleCard(container, 'compact').querySelector('pre');
    for (const pre of [normalPre, compactPre]) {
      expect(pre).not.toBeNull();
      const className = pre?.className ?? '';
      expect(className).toContain('vpb-example-pre');
      expect(className).toContain('max-h-60');
      expect(className).toContain('overflow-y-auto');
      expect(className).not.toContain('overflow-x-auto');
      expect(className).toContain('whitespace-pre-wrap');
      expect(className).toContain('break-words');
      expect(className).toContain('[overflow-wrap:anywhere]');
      expect(className).toContain('text-[11.5px]');
      expect(className).toContain('leading-relaxed');
    }

    // 文本未删减，仍由真实复制链路完整生成
    const examples = buildCopyModeExamples();
    expect(normalPre?.textContent).toBe(examples.normal.text);
    expect(compactPre?.textContent).toBe(examples.compact.text);

    await act(async () => {
      root.unmount();
    });
  });

  it('默认简洁模式示例为当前生效，详细模式示例作为对比参考', async () => {
    const { container, root } = await renderApp();
    const normalCard = getExampleCard(container, 'normal');
    const compactCard = getExampleCard(container, 'compact');

    expect(compactCard.getAttribute('data-active')).toBe('true');
    expect(compactCard.textContent).toContain('当前生效');
    expect(compactCard.textContent).not.toContain('对比参考');
    expect(normalCard.getAttribute('data-active')).toBe('false');
    expect(normalCard.textContent).toContain('对比参考');
    expect(normalCard.textContent).toContain('切换为此模式');
    expect(normalCard.textContent).toContain('详细模式复制示例');
    expect(compactCard.textContent).toContain('简洁模式复制示例');

    await act(async () => {
      root.unmount();
    });
  });

  it('切换模式后「当前生效」高亮随选中模式联动，并可从对比卡片快捷切换', async () => {
    const { container, root } = await renderApp();
    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));

    await act(async () => {
      radios[0]?.click();
    });
    await flush();

    const compactCard = getExampleCard(container, 'compact');
    const normalCard = getExampleCard(container, 'normal');
    expect(normalCard.getAttribute('data-active')).toBe('true');
    expect(normalCard.textContent).toContain('当前生效');
    expect(compactCard.getAttribute('data-active')).toBe('false');
    expect(compactCard.textContent).toContain('对比参考');
    expect(compactCard.textContent).toContain('切换为此模式');

    // 点击对比参考卡片右上角的快捷切换按钮可切回简洁模式
    storageLocal.set.mockClear();
    const switchButton = Array.from(compactCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.includes('切换为此模式'),
    );
    expect(switchButton).toBeDefined();
    await act(async () => {
      switchButton?.click();
    });
    await flush();

    expect(storageLocal.set).toHaveBeenCalledWith({ [STORAGE_KEYS.copyMode]: 'compact' });
    expect(getExampleCard(container, 'compact').getAttribute('data-active')).toBe('true');
    expect(getExampleCard(container, 'compact').textContent).toContain('当前生效');
    expect(getExampleCard(container, 'normal').getAttribute('data-active')).toBe('false');

    await act(async () => {
      root.unmount();
    });
  });

  it('复制模式单选组支持方向键切换并维护 roving tabIndex 与焦点', async () => {
    const { container, root } = await renderApp();
    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios).toHaveLength(2);
    expect(radios[0]?.tabIndex).toBe(-1);
    expect(radios[1]?.tabIndex).toBe(0);

    const pressArrow = async (
      target: HTMLButtonElement,
      key: string,
    ): Promise<KeyboardEvent> => {
      let dispatched!: KeyboardEvent;
      await act(async () => {
        dispatched = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        target.dispatchEvent(dispatched);
      });
      await flush();
      return dispatched;
    };

    // ArrowRight 从默认简洁模式循环到详细模式
    const rightEvent = await pressArrow(radios[1]!, 'ArrowRight');
    expect(rightEvent.defaultPrevented).toBe(true);
    let updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[0]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[1]?.getAttribute('aria-checked')).toBe('false');
    expect(updated[0]?.tabIndex).toBe(0);
    expect(updated[1]?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(updated[0]);
    expect(getExampleCard(container, 'normal').getAttribute('data-active')).toBe('true');

    // ArrowUp 回到上一个模式（简洁模式）
    await pressArrow(updated[0]!, 'ArrowUp');
    updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[1]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[1]?.tabIndex).toBe(0);
    expect(updated[0]?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(updated[1]);

    // ArrowDown 切到下一个模式（详细模式）
    await pressArrow(updated[1]!, 'ArrowDown');
    updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[0]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[0]?.tabIndex).toBe(0);
    expect(updated[1]?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(updated[0]);

    // ArrowLeft 切回上一个模式（简洁模式）
    await pressArrow(updated[0]!, 'ArrowLeft');
    updated = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(updated[1]?.getAttribute('aria-checked')).toBe('true');
    expect(updated[1]?.tabIndex).toBe(0);
    expect(updated[0]?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(updated[1]);
    expect(getExampleCard(container, 'compact').getAttribute('data-active')).toBe('true');

    await act(async () => {
      root.unmount();
    });
  });

  it('异步延迟保存期间与完成后焦点始终停留在目标 radio，且不会重复写入', async () => {
    storageLocal.get.mockImplementation(async (key: string) =>
      key === STORAGE_KEYS.copyMode ? { [key]: 'normal' } : {},
    );
    const { container, root } = await renderApp();
    let radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));

    const createDeferred = (): { promise: Promise<void>; resolve: () => void } => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };

    const pressArrow = async (target: HTMLButtonElement, key: string): Promise<void> => {
      await act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
      await flush();
    };

    // 初始为已保存的详细模式；ArrowRight：保存 Promise 挂起期间焦点保持在目标简洁模式按钮
    const rightSave = createDeferred();
    storageLocal.set.mockImplementationOnce(() => rightSave.promise);
    await pressArrow(radios[0]!, 'ArrowRight');

    radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(storageLocal.set).toHaveBeenCalledTimes(1);
    expect(storageLocal.set).toHaveBeenCalledWith({ [STORAGE_KEYS.copyMode]: 'compact' });
    expect(radios[1]?.disabled).toBe(false);
    expect(radios[1]?.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(radios[1]);

    // 保存进行中重复点击目标单选项与当前项都不会二次写入，焦点仍留在原按钮
    await act(async () => {
      radios[1]?.click();
      radios[0]?.click();
    });
    await flush();
    expect(storageLocal.set).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(radios[1]);

    await act(async () => {
      rightSave.resolve();
      await rightSave.promise;
    });
    await flush();

    radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(storageLocal.set).toHaveBeenCalledTimes(1);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('false');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.getAttribute('aria-disabled')).toBe('false');
    expect(radios[1]?.tabIndex).toBe(0);
    expect(document.activeElement).toBe(radios[1]);

    // ArrowLeft：同样在延迟保存进行中与完成后保持焦点在详细模式按钮
    const leftSave = createDeferred();
    storageLocal.set.mockImplementationOnce(() => leftSave.promise);
    await pressArrow(radios[1]!, 'ArrowLeft');

    radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(storageLocal.set).toHaveBeenCalledTimes(2);
    expect(storageLocal.set).toHaveBeenLastCalledWith({ [STORAGE_KEYS.copyMode]: 'normal' });
    expect(radios[0]?.disabled).toBe(false);
    expect(radios[0]?.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(radios[0]);

    await act(async () => {
      leftSave.resolve();
      await leftSave.promise;
    });
    await flush();

    radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(storageLocal.set).toHaveBeenCalledTimes(2);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('false');
    expect(radios[0]?.getAttribute('aria-disabled')).toBe('false');
    expect(radios[0]?.tabIndex).toBe(0);
    expect(document.activeElement).toBe(radios[0]);

    await act(async () => {
      root.unmount();
    });
  });
});
