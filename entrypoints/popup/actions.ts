import { browser } from 'wxt/browser';
import { copyTextToClipboard } from '../../core/clipboard';
import { createLogger, describeError } from '../../core/logger';
import type { AppMode, CommandResponse, ExtensionCommand } from '../../core/types';

const logger = createLogger('popup-actions');

export type PopupFeedbackTone = 'success' | 'info' | 'error';

export interface PopupFeedback {
  tone: PopupFeedbackTone;
  message: string;
}

export interface PopupActionResult {
  ok: boolean;
  mode?: AppMode;
  feedback?: PopupFeedback;
  shouldClose: boolean;
}

export async function sendCommand(command: ExtensionCommand): Promise<CommandResponse> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'vpb:command',
      command,
    })) as CommandResponse | undefined;
    logger.log('sendCommand 结果', {
      command,
      ok: response?.ok ?? false,
      mode: response?.mode ?? null,
      errorCode: response?.ok ? null : response?.errorCode ?? 'no-response',
    });
    return response ?? { ok: false, errorCode: 'no-response', error: '插件后台无响应' };
  } catch (error) {
    logger.warn('sendCommand 异常', { command, error: describeError(error) });
    return { ok: false, errorCode: 'no-response', error: '无法连接扩展后台' };
  }
}

/** 静默读取当前标签页模式，不自动打开编辑器、也不在不支持的页面报错 */
export async function fetchPageMode(): Promise<AppMode | null> {
  const response = await sendCommand('get-state');
  return response.ok && response.mode ? response.mode : null;
}

/** 点击「选择元素」：未在选择时唤起并进入选择模式，已在选择时切回编辑模式 */
export async function triggerPickAction(
  currentMode: AppMode | null,
): Promise<PopupActionResult> {
  logger.log('triggerPickAction', { currentMode });
  if (currentMode === 'selecting') {
    const response = await sendCommand('stop-picking');
    if (response.ok) {
      return {
        ok: true,
        mode: response.mode ?? 'editing',
        feedback: { tone: 'info', message: '已退出选择' },
        shouldClose: false,
      };
    }
    return {
      ok: false,
      feedback: { tone: 'error', message: response.error ?? '当前页面不支持' },
      shouldClose: false,
    };
  }

  const response = await sendCommand('start-picking');
  if (response.ok) {
    return {
      ok: true,
      mode: response.mode ?? 'selecting',
      feedback: { tone: 'success', message: '已进入选择模式' },
      shouldClose: true,
    };
  }

  return {
    ok: false,
    feedback: { tone: 'error', message: response.error ?? '当前页面不支持' },
    shouldClose: false,
  };
}

/**
 * 点击「复制」：
 * 1. 向当前活动标签页请求构建带页面路径前缀的提示词（复用 AppController 规则）；
 * 2. 在已聚焦且带用户手势的 popup 上下文中写入剪贴板；
 * 3. 写入成功后再通知页面清空输入框并显示 Toast，失败时不丢失内容。
 */
export async function triggerCopyAction(
  copyWriter: (text: string) => Promise<boolean> = copyTextToClipboard,
): Promise<PopupActionResult> {
  logger.log('triggerCopyAction 开始');
  const prepared = await sendCommand('prepare-copy');
  if (!prepared.ok) {
    logger.log('triggerCopyAction prepare-copy 失败', {
      errorCode: prepared.errorCode ?? null,
      error: prepared.error ?? null,
    });
    const isInfo =
      prepared.errorCode === 'editor-closed' || prepared.errorCode === 'empty-content';
    return {
      ok: false,
      mode: prepared.mode,
      feedback: {
        tone: isInfo ? 'info' : 'error',
        message: prepared.error ?? '当前页面不支持',
      },
      shouldClose: false,
    };
  }

  if (!prepared.copyText) {
    return {
      ok: false,
      mode: prepared.mode,
      feedback: { tone: 'info', message: '当前无可复制内容' },
      shouldClose: false,
    };
  }

  logger.log('triggerCopyAction 准备成功', {
    copyTextLength: prepared.copyText.length,
    charCount: prepared.charCount ?? null,
  });
  const copied = await copyWriter(prepared.copyText);
  logger.log('triggerCopyAction 写剪贴板', { copied });
  if (!copied) {
    return {
      ok: false,
      mode: prepared.mode,
      feedback: { tone: 'error', message: '复制失败，请重试' },
      shouldClose: false,
    };
  }

  await sendCommand('complete-copy');
  return {
    ok: true,
    mode: prepared.mode,
    feedback: { tone: 'success', message: '已复制' },
    shouldClose: false,
  };
}

/** 点击「设置」：打开扩展的快捷键设置页 */
export async function triggerOpenSettingsAction(): Promise<PopupActionResult> {
  logger.log('triggerOpenSettingsAction 打开设置页');
  try {
    await browser.runtime.openOptionsPage();
    return { ok: true, shouldClose: false };
  } catch (error) {
    logger.warn('triggerOpenSettingsAction 失败', { error: describeError(error) });
    return {
      ok: false,
      feedback: { tone: 'error', message: '无法打开设置页' },
      shouldClose: false,
    };
  }
}
