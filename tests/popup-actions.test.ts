import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      sendMessage: vi.fn(),
      openOptionsPage: vi.fn(),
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
  fetchPageMode,
  triggerCopyAction,
  triggerOpenSettingsAction,
  triggerPickAction,
} from '../entrypoints/popup/actions';
import { App } from '../entrypoints/popup/App';

const runtimeMock = browser.runtime as unknown as {
  sendMessage: ReturnType<typeof vi.fn>;
  openOptionsPage: ReturnType<typeof vi.fn>;
};

const storageLocalMock = browser.storage.local as unknown as {
  get: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.resetAllMocks();
  storageLocalMock.get.mockResolvedValue({});
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('popup actions', () => {
  it('fetchPageMode 静默查询当前页面状态，不支持的页面返回 null', async () => {
    runtimeMock.sendMessage.mockResolvedValueOnce({ ok: true, mode: 'editing' });
    await expect(fetchPageMode()).resolves.toBe('editing');
    expect(runtimeMock.sendMessage).toHaveBeenCalledWith({
      type: 'vpb:command',
      command: 'get-state',
    });

    runtimeMock.sendMessage.mockResolvedValueOnce({
      ok: false,
      errorCode: 'unsupported-page',
      error: '当前页面不支持',
    });
    await expect(fetchPageMode()).resolves.toBeNull();
  });

  it('triggerPickAction 未在选择时发送 start-picking 并要求关闭 popup', async () => {
    runtimeMock.sendMessage.mockResolvedValueOnce({ ok: true, mode: 'selecting' });

    const result = await triggerPickAction('hidden');
    expect(runtimeMock.sendMessage).toHaveBeenCalledWith({
      type: 'vpb:command',
      command: 'start-picking',
    });
    expect(result).toEqual({
      ok: true,
      mode: 'selecting',
      feedback: { tone: 'success', message: '已进入选择模式' },
      shouldClose: true,
    });
  });

  it('triggerPickAction 已在选择模式时发送 stop-picking 切回编辑模式', async () => {
    runtimeMock.sendMessage.mockResolvedValueOnce({ ok: true, mode: 'editing' });

    const result = await triggerPickAction('selecting');
    expect(runtimeMock.sendMessage).toHaveBeenCalledWith({
      type: 'vpb:command',
      command: 'stop-picking',
    });
    expect(result).toEqual({
      ok: true,
      mode: 'editing',
      feedback: { tone: 'info', message: '已退出选择' },
      shouldClose: false,
    });
  });

  it('triggerPickAction 在不支持的页面返回简短错误且不关闭 popup', async () => {
    runtimeMock.sendMessage.mockResolvedValueOnce({
      ok: false,
      errorCode: 'unsupported-page',
      error: '当前页面不支持',
    });

    const result = await triggerPickAction(null);
    expect(result).toEqual({
      ok: false,
      feedback: { tone: 'error', message: '当前页面不支持' },
      shouldClose: false,
    });
  });

  it('triggerCopyAction 复用页面构建结果写入剪贴板后再清空输入框', async () => {
    runtimeMock.sendMessage
      .mockResolvedValueOnce({
        ok: true,
        mode: 'editing',
        copyText: '页面路径: /items?page=1\n\n修改按钮间距',
        charCount: 6,
      })
      .mockResolvedValueOnce({ ok: true, mode: 'editing' });
    const copyWriter = vi.fn(async () => true);

    const result = await triggerCopyAction(copyWriter);
    expect(runtimeMock.sendMessage).toHaveBeenNthCalledWith(1, {
      type: 'vpb:command',
      command: 'prepare-copy',
    });
    expect(copyWriter).toHaveBeenCalledWith('页面路径: /items?page=1\n\n修改按钮间距');
    expect(runtimeMock.sendMessage).toHaveBeenNthCalledWith(2, {
      type: 'vpb:command',
      command: 'complete-copy',
    });
    expect(result).toEqual({
      ok: true,
      mode: 'editing',
      feedback: { tone: 'success', message: '已复制' },
      shouldClose: false,
    });
  });

  it('triggerCopyAction 在未打开编辑器、内容为空或不支持的页面返回清晰提示', async () => {
    const copyWriter = vi.fn(async () => true);

    runtimeMock.sendMessage.mockResolvedValueOnce({
      ok: false,
      mode: 'hidden',
      errorCode: 'editor-closed',
      error: '当前页面未打开编辑器',
    });
    await expect(triggerCopyAction(copyWriter)).resolves.toEqual({
      ok: false,
      mode: 'hidden',
      feedback: { tone: 'info', message: '当前页面未打开编辑器' },
      shouldClose: false,
    });

    runtimeMock.sendMessage.mockResolvedValueOnce({
      ok: false,
      mode: 'editing',
      errorCode: 'empty-content',
      error: '当前无可复制内容',
    });
    await expect(triggerCopyAction(copyWriter)).resolves.toEqual({
      ok: false,
      mode: 'editing',
      feedback: { tone: 'info', message: '当前无可复制内容' },
      shouldClose: false,
    });

    runtimeMock.sendMessage.mockResolvedValueOnce({
      ok: false,
      errorCode: 'unsupported-page',
      error: '当前页面不支持',
    });
    await expect(triggerCopyAction(copyWriter)).resolves.toEqual({
      ok: false,
      mode: undefined,
      feedback: { tone: 'error', message: '当前页面不支持' },
      shouldClose: false,
    });

    expect(copyWriter).not.toHaveBeenCalled();
  });

  it('triggerCopyAction 写入剪贴板失败时不发送 complete-copy，避免丢失用户输入', async () => {
    runtimeMock.sendMessage.mockResolvedValueOnce({
      ok: true,
      mode: 'editing',
      copyText: '页面路径: /a\n\n内容',
      charCount: 2,
    });
    const copyWriter = vi.fn(async () => false);

    const result = await triggerCopyAction(copyWriter);
    expect(result).toEqual({
      ok: false,
      mode: 'editing',
      feedback: { tone: 'error', message: '复制失败，请重试' },
      shouldClose: false,
    });
    expect(runtimeMock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('triggerOpenSettingsAction 调用 openOptionsPage 并在异常时给出简短提示', async () => {
    runtimeMock.openOptionsPage.mockResolvedValueOnce(undefined);
    await expect(triggerOpenSettingsAction()).resolves.toEqual({
      ok: true,
      shouldClose: false,
    });
    expect(runtimeMock.openOptionsPage).toHaveBeenCalledTimes(1);

    runtimeMock.openOptionsPage.mockRejectedValueOnce(new Error('blocked'));
    await expect(triggerOpenSettingsAction()).resolves.toEqual({
      ok: false,
      feedback: { tone: 'error', message: '无法打开设置页' },
      shouldClose: false,
    });
  });
});

describe('Popup UI 精简三按钮排版', () => {
  it('默认仅渲染品牌栏、主按钮（含快捷键）、复制与底部设置按钮，无冗余文案和常驻状态框', async () => {
    runtimeMock.sendMessage.mockResolvedValue({ ok: true, mode: 'hidden' });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons).toHaveLength(3);
    expect(buttons[0]?.textContent).toContain('选择元素');
    expect(buttons[0]?.textContent).toMatch(/Alt\+Shift\+X|Option\+Shift\+X/);
    expect(buttons[1]?.textContent).toContain('复制');
    expect(buttons[2]?.textContent).toContain('设置');

    // 不包含已删除的调试按钮、冗长介绍文案及常驻绿色状态框
    const fullText = container.textContent ?? '';
    expect(fullText).toContain('Visual Prompt');
    expect(fullText).not.toContain('打开编辑器');
    expect(fullText).not.toContain('关闭编辑器');
    expect(fullText).not.toContain('清空提示词');
    expect(fullText).not.toContain('编辑器已就绪');
    expect(fullText).not.toContain('在页面底部打开悬浮编辑器');
    expect(container.querySelector('[role="status"]')).toBeNull();

    // 挂载只查询状态，不自动发送 open
    expect(runtimeMock.sendMessage).toHaveBeenCalledWith({
      type: 'vpb:command',
      command: 'get-state',
    });
    expect(runtimeMock.sendMessage).not.toHaveBeenCalledWith({
      type: 'vpb:command',
      command: 'open',
    });

    await act(async () => {
      root.unmount();
    });
  });

  it('点击复制与设置按钮触发对应交互，并在无内容时显示临时提示', async () => {
    runtimeMock.sendMessage
      .mockResolvedValueOnce({ ok: true, mode: 'editing' })
      .mockResolvedValueOnce({
        ok: false,
        mode: 'editing',
        errorCode: 'empty-content',
        error: '当前无可复制内容',
      });
    runtimeMock.openOptionsPage.mockResolvedValueOnce(undefined);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(App));
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    await act(async () => {
      buttons[1]?.click();
    });

    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toBe('当前无可复制内容');

    await act(async () => {
      buttons[2]?.click();
    });
    expect(runtimeMock.openOptionsPage).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});
