import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addListener: vi.fn(),
  captureVisibleTab: vi.fn(),
  query: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onMessage: { addListener: mocks.addListener },
    },
    tabs: {
      captureVisibleTab: mocks.captureVisibleTab,
      query: mocks.query,
      sendMessage: mocks.sendMessage,
    },
  },
}));

import background from '../entrypoints/background';

type MessageListener = (
  message: unknown,
  sender: { tab?: { windowId?: number } },
  sendResponse: (response: unknown) => void,
) => boolean | undefined;

function getListener(): MessageListener {
  const listener = mocks.addListener.mock.calls.at(-1)?.[0] as MessageListener | undefined;
  if (!listener) throw new Error('background 未注册消息监听');
  return listener;
}

describe('background 截图消息', () => {
  beforeEach(() => {
    mocks.addListener.mockClear();
    mocks.captureVisibleTab.mockReset();
    mocks.captureVisibleTab.mockResolvedValue('data:image/png;base64,AAAA');
    (background as unknown as { main: () => void }).main();
  });

  it('透传 sender.tab.windowId 截取对应窗口的可见标签页', async () => {
    const sendResponse = vi.fn();
    const listener = getListener();
    const handled = listener(
      { type: 'vpb:capture-visible-tab' },
      { tab: { windowId: 42 } },
      sendResponse,
    );
    expect(handled).toBe(true);
    await vi.waitFor(() => {
      expect(mocks.captureVisibleTab).toHaveBeenCalledWith(42, { format: 'png' });
      expect(sendResponse).toHaveBeenCalledWith({
        ok: true,
        dataUrl: 'data:image/png;base64,AAAA',
      });
    });
  });

  it('缺少 windowId 时回退到不带窗口参数调用', async () => {
    const sendResponse = vi.fn();
    const listener = getListener();
    listener({ type: 'vpb:capture-visible-tab' }, {}, sendResponse);
    await vi.waitFor(() => {
      expect(mocks.captureVisibleTab).toHaveBeenCalledWith({ format: 'png' });
      expect(sendResponse).toHaveBeenCalledWith({
        ok: true,
        dataUrl: 'data:image/png;base64,AAAA',
      });
    });
  });
});
