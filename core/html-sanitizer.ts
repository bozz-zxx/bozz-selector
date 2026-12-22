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

/**
 * 判断 HTML 属性是否应当保留。
 * 过滤 CSS 钩子、内联事件与前端框架自动生成的噪音属性；
 * 保留语义属性、ARIA、业务 data-* 以及 SVG 大小写属性（仅比较小写名称）。
 */
export function shouldKeepHtmlAttribute(name: string): boolean {
  const lower = name.toLowerCase();
  // CSS 钩子与内联事件处理器
  if (lower === 'class' || lower === 'style' || lower.startsWith('on')) return false;
  // Vue scoped 样式哈希（如 data-v-7ba5bd90）与 Vue/Nuxt
  if (lower.startsWith('data-v-')) return false;
  if (lower === 'data-n-head' || lower.startsWith('data-n-head-')) return false;
  if (lower === 'data-server-rendered' || lower.startsWith('data-vue-')) return false;
  // React
  if (
    lower === 'data-reactid' ||
    lower === 'data-reactroot' ||
    lower.startsWith('data-react-')
  ) {
    return false;
  }
  // Angular
  if (
    lower.startsWith('_ngcontent-') ||
    lower.startsWith('_nghost-') ||
    lower.startsWith('ng-reflect-') ||
    lower.startsWith('ng-version')
  ) {
    return false;
  }
  // Svelte / Solid / Astro / Emotion / styled-components
  if (lower.startsWith('data-svelte-')) return false;
  if (lower.startsWith('data-hk')) return false;
  if (lower.startsWith('data-astro-')) return false;
  if (lower.startsWith('data-emotion') || lower.startsWith('data-styled')) return false;
  return true;
}

/** 移除元素上的 CSS 钩子、内联事件与框架噪音属性；保留 id、业务 data-*、href 等语义属性。 */
export function stripCssAttributes(element: Element): void {
  for (const attribute of Array.from(element.attributes)) {
    if (!shouldKeepHtmlAttribute(attribute.name)) {
      element.removeAttribute(attribute.name);
    }
  }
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
