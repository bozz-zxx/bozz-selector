import { createLogger, describeError } from './logger';

const logger = createLogger('clipboard');

/**
 * 复制文本到剪贴板。
 * 优先使用 Clipboard API，失败时退回 execCommand 方案。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  logger.log('copyTextToClipboard 开始', { textLength: text.length });
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      logger.log('copyTextToClipboard 使用 Clipboard API 成功', { textLength: text.length });
      return true;
    }
  } catch (error) {
    logger.warn('Clipboard API 失败，回退 execCommand', {
      textLength: text.length,
      error: describeError(error),
    });
    // 权限被拒或页面未聚焦，继续尝试备用方案
  }

  const ok = legacyCopy(text);
  logger.log('copyTextToClipboard 备用方案结果', { textLength: text.length, ok });
  return ok;
}

function legacyCopy(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'readonly');
    textarea.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const succeeded = document.execCommand('copy');
    document.body.removeChild(textarea);
    return succeeded;
  } catch (error) {
    logger.warn('legacyCopy 失败', { textLength: text.length, error: describeError(error) });
    return false;
  }
}
