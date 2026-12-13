import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import type { CommandMessage, CommandResponse } from '../core/types';

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: unknown, _sender, sendResponse: (response: CommandResponse) => void) => {
      if (!isCommandMessage(message)) return;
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

/** 把 popup 的指令转发给当前活动标签页中的 content script */
async function forwardCommand(command: CommandMessage['command']): Promise<CommandResponse> {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab?.id) {
      return { ok: false, errorCode: 'no-active-tab', error: '未找到活动标签页' };
    }

    const response = (await browser.tabs.sendMessage(tab.id, {
      type: 'vpb:command',
      command,
    })) as CommandResponse | undefined;

    if (!response) {
      return { ok: false, errorCode: 'no-response', error: '请刷新页面后重试' };
    }
    return response;
  } catch {
    return {
      ok: false,
      errorCode: 'unsupported-page',
      error: '当前页面不支持',
    };
  }
}
