import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { createLogger, describeError } from '../core/logger';
import type {
  CaptureVisibleTabMessage,
  CaptureVisibleTabResponse,
  CommandMessage,
  CommandResponse,
} from '../core/types';

const logger = createLogger('background');

export default defineBackground(() => {
  logger.log('background 初始化');
  browser.runtime.onMessage.addListener(
    (message: unknown, sender, sendResponse: (response: unknown) => void) => {
      if (isCaptureVisibleTabMessage(message)) {
        logger.log('收到截图请求', { windowId: sender.tab?.windowId ?? null });
        void captureVisibleTab(sender.tab?.windowId).then(sendResponse);
        return true;
      }
      if (!isCommandMessage(message)) return;
      logger.log('收到转发命令请求', { command: message.command });
      void forwardCommand(message.command).then(sendResponse);
      return true;
    },
  );
});

function isCommandMessage(message: unknown): message is CommandMessage {
  if (!message || typeof message !== 'object') return false;
  const candidate = message as Partial<CommandMessage>;
  return candidate.type === 'vpb:command' && typeof candidate.command === 'string';
}

function isCaptureVisibleTabMessage(message: unknown): message is CaptureVisibleTabMessage {
  if (!message || typeof message !== 'object') return false;
  return (message as Partial<CaptureVisibleTabMessage>).type === 'vpb:capture-visible-tab';
}

/** 截取当前活动标签页的可见区域；裁剪与缩略处理在 content script 中完成 */
async function captureVisibleTab(windowId?: number): Promise<CaptureVisibleTabResponse> {
  try {
    const dataUrl =
      typeof windowId === 'number'
        ? await browser.tabs.captureVisibleTab(windowId, { format: 'png' })
        : await browser.tabs.captureVisibleTab({ format: 'png' });
    if (!dataUrl) {
      logger.warn('captureVisibleTab 未返回 dataUrl', { windowId: windowId ?? null });
      return { ok: false, error: '未能获取当前标签页截图' };
    }
    logger.log('captureVisibleTab 成功', { windowId: windowId ?? null, dataUrlLength: dataUrl.length });
    return { ok: true, dataUrl };
  } catch (error) {
    logger.warn('captureVisibleTab 失败', { windowId: windowId ?? null, error: describeError(error) });
    return {
      ok: false,
      error: '无法截取当前标签页，请确认页面为普通网页并重试',
    };
  }
}

/** 把 popup 的指令转发给当前活动标签页中的 content script */
async function forwardCommand(command: CommandMessage['command']): Promise<CommandResponse> {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab?.id) {
      logger.warn('forwardCommand 无活动标签页');
      return { ok: false, errorCode: 'no-active-tab', error: '未找到活动标签页' };
    }

    const response = (await browser.tabs.sendMessage(tab.id, {
      type: 'vpb:command',
      command,
    })) as CommandResponse | undefined;

    if (!response) {
      logger.warn('forwardCommand 无响应', { command, tabId: tab.id });
      return { ok: false, errorCode: 'no-response', error: '请刷新页面后重试' };
    }
    logger.log('forwardCommand 完成', {
      command,
      tabId: tab.id,
      ok: response.ok,
      mode: response.mode ?? null,
      errorCode: response.ok ? null : response.errorCode ?? null,
    });
    return response;
  } catch (error) {
    logger.warn('forwardCommand 失败', { command, error: describeError(error) });
    return {
      ok: false,
      errorCode: 'unsupported-page',
      error: '当前页面不支持',
    };
  }
}
