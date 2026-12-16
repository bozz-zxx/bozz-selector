import { HTML_MAX_LENGTH } from './constants';
import { createLogger, describeElement, describeError } from './logger';
import { isCssResourceElement } from './html-sanitizer';

const logger = createLogger('html-compactor');

/** HTML 标准 void 标签：没有闭合标签，输出时保持合法自闭合形式 */
export const HTML_VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const SKIPPED_ELEMENTS = new Set(['script', 'noscript', 'style']);
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export interface CompactHtmlOptions {
  /** 所选元素内部最多保留的子元素层数，默认 1 层 */
  maxDepth?: number;
  /** 最大输出字符数，按整棵子树/兄弟节点粒度裁剪，始终保持标签闭合 */
  maxLength?: number;
}

interface SerializeResult {
  html: string;
  truncated: boolean;
}

function isSkippedElement(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  return SKIPPED_ELEMENTS.has(tag) || isCssResourceElement(element);
}

function shouldKeepAttribute(name: string): boolean {
  const lower = name.toLowerCase();
  // 与现有快照精简规则保持一致：移除 class/style，另外去掉内联事件处理器
  if (lower === 'class' || lower === 'style') return false;
  if (lower.startsWith('on')) return false;
  return true;
}

function getCompactAttributes(element: Element): Array<[string, string]> {
  const attributes: Array<[string, string]> = [];
  for (const attribute of Array.from(element.attributes)) {
    if (!shouldKeepAttribute(attribute.name)) continue;
    // 仅在过滤判断时比较小写名称，输出保留原始大小写（如 SVG viewBox / preserveAspectRatio）
    const name = attribute.name;
    // 属性值里的换行/连续空白也压成单个空格，避免污染紧凑输出
    const value = attribute.value.replace(/\s+/g, ' ').trim();
    attributes.push([name, value]);
  }
  return attributes;
}

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 在预算内构造开始标签：属性按完整属性裁剪，绝不输出半截属性或半截标签。
 * 若连最小标签（仅标签名）都放不下则返回 null，由调用方丢弃整个子树。
 */
function buildOpenTagWithin(element: Element, maxLength: number): string | null {
  const tag = element.tagName.toLowerCase();
  const attributes = getCompactAttributes(element);
  const minimal = `<${tag}>`;
  if (minimal.length > maxLength) return null;

  let open = `<${tag}`;
  for (const [name, rawValue] of attributes) {
    const candidate = ` ${name}="${escapeHtmlAttribute(rawValue)}"`;
    // 预留结尾的 ">" 一个字符
    if (open.length + candidate.length + 1 > maxLength) break;
    open += candidate;
  }
  return `${open}>`;
}

/** 把文本裁剪到 escaped 后不超过 maxLength，按原始字符切片，避免切断 HTML 实体 */
function fitEscapedText(raw: string, maxLength: number): string {
  if (maxLength <= 0 || !raw) return '';
  if (escapeHtmlText(raw).length <= maxLength) return escapeHtmlText(raw);

  let low = 0;
  let high = raw.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (escapeHtmlText(raw.slice(0, mid)).length <= maxLength) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return escapeHtmlText(raw.slice(0, low)).trimEnd();
}

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * 基于 DOM 节点递归序列化，不使用任何字符串级截断。
 * 每个非 void 标签必然输出完整的开始标签与闭合标签；
 * 超长时按“整棵子树/完整文本片段”粒度裁剪，并输出 … 占位提示。
 */
function serializeElement(
  element: Element,
  depth: number,
  maxDepth: number,
  budget: number,
): SerializeResult | null {
  const tag = element.tagName.toLowerCase();
  if (budget <= 0) return null;

  if (HTML_VOID_ELEMENTS.has(tag)) {
    const open = buildOpenTagWithin(element, budget);
    if (!open) return null;
    return { html: open, truncated: false };
  }

  const closeTag = `</${tag}>`;
  const minimalOpen = `<${tag}>`;
  if (minimalOpen.length + closeTag.length > budget) return null;

  const open = buildOpenTagWithin(element, budget - closeTag.length);
  if (!open) return null;

  let innerBudget = budget - open.length - closeTag.length;
  let inner = '';
  let truncated = false;

  const appendText = (raw: string): boolean => {
    const normalized = normalizeText(raw);
    if (!normalized) return true;
    const escaped = escapeHtmlText(normalized);
    if (escaped.length <= innerBudget) {
      inner += escaped;
      innerBudget -= escaped.length;
      return true;
    }
    truncated = true;
    if (innerBudget >= 1) {
      // 预留 1 个字符放省略号，剩余空间安全裁剪纯文本（不涉及标签）
      const clipped = fitEscapedText(normalized, innerBudget - 1);
      inner += `${clipped}…`;
      innerBudget = 0;
    }
    return false;
  };

  const appendEllipsis = (): void => {
    if (innerBudget >= 1) {
      inner += '…';
      innerBudget -= 1;
    }
  };

  // 到达子元素层数上限：只保留直接文本，更深层元素子节点不再展开
  if (depth >= maxDepth) {
    let hasNestedElement = false;
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === TEXT_NODE) {
        if (!appendText(child.textContent ?? '')) break;
        continue;
      }
      if (child.nodeType === ELEMENT_NODE && !isSkippedElement(child as Element)) {
        hasNestedElement = true;
      }
    }
    if (hasNestedElement) {
      // 这里是按层级主动省略，属于完整且合法的节点输出，不是预算截断
      appendEllipsis();
    }
    return { html: `${open}${inner}${closeTag}`, truncated };
  }

  for (const child of Array.from(element.childNodes)) {
    if (innerBudget <= 0) {
      truncated = true;
      break;
    }
    if (child.nodeType === TEXT_NODE) {
      if (!appendText(child.textContent ?? '')) break;
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;

    const childElement = child as Element;
    if (isSkippedElement(childElement)) continue;

    // 子元素整棵序列化：放不下就整棵丢弃，绝不留半截标签
    const childResult = serializeElement(childElement, depth + 1, maxDepth, innerBudget);
    if (!childResult) {
      truncated = true;
      appendEllipsis();
      break;
    }
    inner += childResult.html;
    innerBudget -= childResult.html.length;
    if (childResult.truncated) {
      truncated = true;
      break;
    }
  }

  return { html: `${open}${inner}${closeTag}`, truncated };
}

/**
 * 从真实 DOM 元素提取紧凑 HTML：
 * - 保留所选元素及内部最多 maxDepth 层（默认 1 层）子元素；
 * - 移除 class/style/内联事件属性；
 * - 压缩文本与属性中的换行/连续空白；
 * - 按 DOM 树预算裁剪，所有非 void 标签严格成对闭合。
 */
export function extractCompactHtml(element: Element, options: CompactHtmlOptions = {}): string {
  const maxDepth = options.maxDepth ?? 1;
  const maxLength = Math.max(options.maxLength ?? HTML_MAX_LENGTH, 16);
  try {
    const result = serializeElement(element, 0, maxDepth, maxLength);
    logger.log('extractCompactHtml 完成', {
      target: describeElement(element),
      maxDepth,
      maxLength,
      outputLength: result?.html.length ?? 0,
      truncated: result?.truncated ?? false,
    });
    return result?.html ?? '';
  } catch (error) {
    logger.warn('extractCompactHtml 失败', {
      target: describeElement(element),
      error: describeError(error),
    });
    return '';
  }
}

/**
 * 序列化模板片段或文档容器中的所有非跳过节点，支持多根节点与顶层文本。
 * 每个元素根节点仍按 maxDepth 裁剪，预算不足时整棵子树丢弃并保留闭合结构。
 */
function serializeFragment(
  container: ParentNode,
  maxDepth: number,
  maxLength: number,
): string {
  let remaining = maxLength;
  let out = '';

  const appendText = (raw: string): boolean => {
    const normalized = normalizeText(raw);
    if (!normalized) return true;
    const escaped = escapeHtmlText(normalized);
    if (escaped.length <= remaining) {
      out += escaped;
      remaining -= escaped.length;
      return true;
    }
    if (remaining >= 1) {
      out += `${fitEscapedText(normalized, remaining - 1)}…`;
      remaining = 0;
    }
    return false;
  };

  for (const child of Array.from(container.childNodes)) {
    if (remaining <= 0) break;
    if (child.nodeType === TEXT_NODE) {
      if (!appendText(child.textContent ?? '')) break;
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;

    const element = child as Element;
    if (isSkippedElement(element)) continue;

    const result = serializeElement(element, 0, maxDepth, remaining);
    if (!result) {
      if (remaining >= 1) {
        out += '…';
        remaining -= 1;
      }
      break;
    }
    out += result.html;
    remaining -= result.html.length;
    if (result.truncated) break;
  }

  return out;
}

/**
 * 对已有 HTML 字符串做同样的 DOM 树级紧凑化（用于历史快照或旧数据回退）。
 * - 包含 <html>/<body> 时用 DOMParser 保留 body 根节点及其内容；
 * - 多根节点片段序列化全部非跳过节点，而不是只取首个根元素；
 * - 解析失败或没有有效内容时返回空字符串，绝不返回残缺 HTML。
 */
export function compactifyHtml(html: string, options: CompactHtmlOptions = {}): string {
  if (!html || typeof document === 'undefined') return '';
  const maxDepth = options.maxDepth ?? 1;
  const maxLength = Math.max(options.maxLength ?? HTML_MAX_LENGTH, 16);
  try {
    if (/<\s*(?:html|body)\b/i.test(html) && typeof DOMParser !== 'undefined') {
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      if (parsed?.body) {
        const result = extractCompactHtml(parsed.body, { maxDepth, maxLength });
        logger.log('compactifyHtml 完成（含 html/body）', {
          inputLength: html.length,
          maxDepth,
          maxLength,
          outputLength: result.length,
        });
        return result;
      }
    }
    const template = document.createElement('template');
    template.innerHTML = html;
    const result = serializeFragment(template.content, maxDepth, maxLength);
    logger.log('compactifyHtml 完成', {
      inputLength: html.length,
      maxDepth,
      maxLength,
      outputLength: result.length,
    });
    return result;
  } catch (error) {
    logger.warn('compactifyHtml 失败', {
      inputLength: html.length,
      error: describeError(error),
    });
    return '';
  }
}
