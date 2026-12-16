import { createLogger, describeError } from './logger';

const logger = createLogger('html-sanitizer');
/** 判断元素本身是否承载 CSS 资源，快照中应整体跳过。 */
export function isCssResourceElement(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  if (tag === 'style') return true;
  if (tag !== 'link') return false;
  const tokens = (element.getAttribute('rel') ?? '')
    .trim()
    .split(/\s+/)
    .map((token) => token.toLowerCase());
  if (tokens.includes('stylesheet')) return true;
  const asAttr = (element.getAttribute('as') ?? '').trim().toLowerCase();
  return tokens.includes('preload') && asAttr === 'style';
}

/** 移除元素上的 CSS 钩子属性；保留 id、data-*、href 等结构/语义属性。 */
export function stripCssAttributes(element: Element): void {
  element.removeAttribute('class');
  element.removeAttribute('style');
}

/**
 * 清洗 HTML 字符串中的 CSS 信息，主要用于历史快照导出。
 * 解析失败时返回空字符串，避免把未清洗的 HTML 写入提示词。
 */
export function sanitizeHtml(html: string): string {
  if (!html) return '';
  if (typeof document === 'undefined') return '';
  try {
    const template = document.createElement('template');
    template.innerHTML = html;
    sanitizeContainer(template.content);
    return template.innerHTML;
  } catch (error) {
    logger.warn('sanitizeHtml 失败', { error: describeError(error) });
    return '';
  }
}

function sanitizeContainer(container: ParentNode): void {
  for (const element of Array.from(container.querySelectorAll('*'))) {
    if (isCssResourceElement(element)) {
      element.remove();
      continue;
    }
    stripCssAttributes(element);
    // template 的 content 不在 querySelectorAll 的遍历范围内，需要单独递归。
    if (element.tagName.toLowerCase() === 'template') {
      const content = (element as HTMLTemplateElement).content;
      if (content) sanitizeContainer(content);
    }
  }
}
