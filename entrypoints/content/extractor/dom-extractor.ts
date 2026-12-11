import { HTML_MAX_DEPTH, HTML_MAX_LENGTH, TEXT_MAX_LENGTH } from '../../../core/constants';
import type { ElementSnapshot } from '../../../core/types';
import { createId } from '../../../core/utils';
import { generateSelector } from './selector-generator';
import { extractComputedStyles } from './style-extractor';

/** 兼容 SVG 元素的 className（SVGAnimatedString） */
export function normalizeClassName(element: Element): string {
  const raw = (element as Element & { className?: unknown }).className;
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    const baseVal = (raw as { baseVal?: unknown }).baseVal;
    if (typeof baseVal === 'string') return baseVal.trim();
  }
  const attribute = element.getAttribute('class');
  return attribute ? attribute.trim() : '';
}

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
 * 不执行任何脚本，script 标签内容会被忽略。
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
    if (tag === 'script' || tag === 'noscript') return null;

    const clone = elementNode.cloneNode(false) as Element;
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
  } catch {
    return '';
  }
}

export function describeParent(element: Element): string {
  const parent = element.parentElement;
  if (!parent) return '（无父元素）';
  const tag = parent.tagName.toLowerCase();
  const id = parent.id ? ` id="${parent.id}"` : '';
  const className = normalizeClassName(parent);
  const cls = className ? ` class="${className.slice(0, 80)}"` : '';
  return `<${tag}${id}${cls}>`;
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
    throw new Error('目标元素已从页面中移除');
  }

  return {
    id: createId(),
    tagName: element.tagName.toLowerCase(),
    elementId: element.id || '',
    className: normalizeClassName(element),
    text: extractElementText(element),
    selector: generateSelector(element),
    html: extractElementHtml(element),
    styles: extractComputedStyles(element),
    parentInfo: describeParent(element),
    pageUrl: getPageUrl(element),
    pageTitle: getPageTitle(element),
    timestamp: Date.now(),
  };
}
