import { HTML_MAX_DEPTH, HTML_MAX_LENGTH, TEXT_MAX_LENGTH } from '../../../core/constants';
import { extractCompactHtml } from '../../../core/html-compactor';
import { isCssResourceElement, stripCssAttributes } from '../../../core/html-sanitizer';
import { extractKeyStyles } from '../../../core/style-extractor';
import type { ElementSnapshot } from '../../../core/types';
import { createLogger, describeElement, describeError } from '../../../core/logger';
import { createId } from '../../../core/utils';

const logger = createLogger('extractor');

export function extractElementText(element: Element): string {
  let text = '';
  const htmlElement = element as HTMLElement;
  if (typeof htmlElement.innerText === 'string') {
    text = htmlElement.innerText;
  }
  if (!text) {
    text = element.textContent ?? '';
  }
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > TEXT_MAX_LENGTH) {
    text = `${text.slice(0, TEXT_MAX_LENGTH)}…`;
  }
  return text;
}

/**
 * 克隆元素并生成 HTML 字符串，同时限制最大长度与 DOM 深度。
 * 不执行任何脚本，剔除 script/noscript 与 CSS 资源节点，
 * 并移除所有元素的 class/style 属性，避免把 CSS 信息带入快照。
 */
export function extractElementHtml(element: Element): string {
  let budget = HTML_MAX_LENGTH;
  let truncated = false;

  const cloneNode = (node: Node, level: number): Node | null => {
    if (budget <= 0) {
      truncated = true;
      return null;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text.length > budget) {
        const clipped = text.slice(0, budget);
        truncated = true;
        budget = 0;
        return node.ownerDocument!.createTextNode(clipped);
      }
      budget -= text.length;
      return node.ownerDocument!.createTextNode(text);
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return null;

    const elementNode = node as Element;
    const tag = elementNode.tagName.toLowerCase();
    if (tag === 'script' || tag === 'noscript' || isCssResourceElement(elementNode)) {
      return null;
    }

    const clone = elementNode.cloneNode(false) as Element;
    stripCssAttributes(clone);
    if (level < HTML_MAX_DEPTH) {
      for (const child of Array.from(elementNode.childNodes)) {
        const childClone = cloneNode(child, level + 1);
        if (childClone) clone.appendChild(childClone);
        if (budget <= 0) break;
      }
    } else if (elementNode.childNodes.length > 0) {
      truncated = true;
    }
    return clone;
  };

  try {
    const cloned = cloneNode(element, 0);
    if (!cloned || !(cloned instanceof Element)) return '';
    let html = cloned.outerHTML;
    if (html.length > HTML_MAX_LENGTH) {
      html = html.slice(0, HTML_MAX_LENGTH);
      truncated = true;
    }
    if (truncated) html += '\n…（HTML 已截断）';
    return html;
  } catch (error) {
    logger.warn('extractElementHtml 异常', {
      target: describeElement(element),
      error: describeError(error),
    });
    return '';
  }
}

function getPageUrl(element: Element): string {
  try {
    const doc = element.ownerDocument;
    return doc?.location?.href || location.href;
  } catch {
    return location.href;
  }
}

function getPageTitle(element: Element): string {
  try {
    return element.ownerDocument?.title || document.title;
  } catch {
    return '';
  }
}

/**
 * 提取元素完整快照。若元素已被移除会抛出错误，由调用方处理。
 */
export function extractElementSnapshot(element: Element): ElementSnapshot {
  if (!element || !element.isConnected) {
    logger.warn('extractElementSnapshot 失败：目标元素已从页面中移除', {
      target: describeElement(element),
    });
    throw new Error('目标元素已从页面中移除');
  }

  const snapshot: ElementSnapshot = {
    id: createId(),
    tagName: element.tagName.toLowerCase(),
    elementId: element.id || '',
    text: extractElementText(element),
    html: extractElementHtml(element),
    cssStyles: extractKeyStyles(element),
    compactHtml: extractCompactHtml(element),
    pageUrl: getPageUrl(element),
    pageTitle: getPageTitle(element),
    timestamp: Date.now(),
  };
  logger.log('extractElementSnapshot 完成', {
    target: describeElement(element),
    snapshotId: snapshot.id,
    tagName: snapshot.tagName,
    textLength: snapshot.text.length,
    htmlLength: snapshot.html.length,
    cssLength: snapshot.cssStyles?.length ?? 0,
    compactHtmlLength: snapshot.compactHtml?.length ?? 0,
    htmlTruncated: snapshot.html.includes('HTML 已截断'),
  });
  return snapshot;
}
