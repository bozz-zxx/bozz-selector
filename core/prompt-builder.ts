import type { JSONContent } from '@tiptap/core';
import { MAX_PROMPT_LENGTH, ZERO_WIDTH_SPACE } from './constants';
import { DEFAULT_COPY_MODE } from './copy-mode';
import { compactifyHtml } from './html-compactor';
import { sanitizeHtml } from './html-sanitizer';
import { normalizeCssText } from './style-extractor';
import { createLogger } from './logger';
import type { CopyMode, ElementSnapshot } from './types';

const logger = createLogger('prompt-builder');

/** 移除输入法锚点等不可见字符，避免进入复制内容与字数统计 */
function stripInvisibleCharacters(text: string): string {
  return text.split(ZERO_WIDTH_SPACE).join('');
}

/** 简洁模式下去掉空行与每行首尾无意义空白，保留单行结构的紧凑输出 */
function compactOutputText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

interface PromptPart {
  kind: 'element' | 'text' | 'path';
  text: string;
}

/** 读取页面路径标签节点中的路径文本；非法或空路径返回 null */
function readPagePath(node: JSONContent): string | null {
  if (node.type !== 'pagePathTag') return null;
  const path = node.attrs?.path;
  if (typeof path !== 'string') return null;
  const trimmed = path.trim();
  return trimmed || null;
}

/**
 * 把 Tiptap 文档 JSON 按实际显示顺序转换为纯文本提示词。
 * 元素引用是行内节点，可能与文字混排在同一段落中；
 * 导出时仍按出现顺序拆分为「元素块」和用户文字。
 */
export function buildPromptText(
  doc: JSONContent | null | undefined,
  mode: CopyMode = DEFAULT_COPY_MODE,
): string {
  if (!doc || !Array.isArray(doc.content)) {
    logger.log('buildPromptText 文档为空或非法', { hasDoc: Boolean(doc), mode });
    return '';
  }

  const parts: PromptPart[] = [];
  let elementIndex = 0;

  const walkInline = (nodes: JSONContent[]): void => {
    let buffer = '';
    const flush = () => {
      const rawText = stripInvisibleCharacters(buffer).trim();
      if (rawText) {
        const text = mode === 'compact' ? compactOutputText(rawText) : rawText;
        if (text) parts.push({ kind: 'text', text });
      }
      buffer = '';
    };

    for (const node of nodes) {
      if (node.type === 'elementBlock') {
        flush();
        const snapshot = node.attrs?.snapshot as ElementSnapshot | undefined;
        if (snapshot && typeof snapshot === 'object') {
          elementIndex += 1;
          parts.push({
            kind: 'element',
            text: formatElementSnapshot(snapshot, elementIndex, mode),
          });
        }
        continue;
      }
      if (node.type === 'pagePathTag') {
        flush();
        const path = readPagePath(node);
        if (path) {
          parts.push({ kind: 'path', text: path });
        }
        continue;
      }
      if (node.type === 'screenshotBlock') {
        // 元素截图仅用于输入框内可视化参考，不进入复制/导出的提示词文本
        continue;
      }
      if (node.type === 'hardBreak') {
        buffer += '\n';
        continue;
      }
      if (typeof node.text === 'string') {
        buffer += node.text;
        continue;
      }
      if (Array.isArray(node.content)) {
        buffer += extractNodeText(node);
      }
    }
    flush();
  };

  for (const block of doc.content) {
    if (Array.isArray(block.content)) {
      walkInline(block.content);
    }
  }

  logger.log('buildPromptText 解析完成', {
    mode,
    blockCount: doc.content.length,
    partCount: parts.length,
    elementParts: parts.filter((part) => part.kind === 'element').length,
    pathParts: parts.filter((part) => part.kind === 'path').length,
    textParts: parts.filter((part) => part.kind === 'text').length,
  });
  if (mode === 'compact') {
    // 按完整 part 累计并在预算中预留截断提示，绝不拆开元素块的标题行与 HTML 行
    const truncationSuffix = '\n…（提示词过长，已截断）';
    const budget = MAX_PROMPT_LENGTH - truncationSuffix.length;
    const accepted: string[] = [];
    let used = 0;
    let truncated = false;

    for (const part of parts) {
      if (!part.text) continue;
      const separatorLength = accepted.length > 0 ? 1 : 0;
      if (used + separatorLength + part.text.length <= budget) {
        accepted.push(part.text);
        used += separatorLength + part.text.length;
        continue;
      }
      truncated = true;
      if (part.kind !== 'element') {
        // 单个超长用户文本/路径块放不下时跳过它，保留后续元素块不被破坏
        continue;
      }
      // 元素块整体放不下时停止，保证不产生孤立标题行
      break;
    }

    let result = accepted.join('\n');
    if (truncated) {
      result = result ? `${result}${truncationSuffix}` : truncationSuffix.trimStart();
    }
    logger.log('buildPromptText compact 结果', {
      acceptedParts: accepted.length,
      truncated,
      resultLength: result.length,
      budget,
    });
    return result;
  }

  let result = parts.map((part) => part.text).join('\n\n').trim();
  if (result.length > MAX_PROMPT_LENGTH) {
    logger.log('buildPromptText 超长截断', {
      beforeLength: result.length,
      maxLength: MAX_PROMPT_LENGTH,
    });
    result = `${result.slice(0, MAX_PROMPT_LENGTH)}\n\n…（提示词过长，已截断）`;
  }
  logger.log('buildPromptText normal 结果', { resultLength: result.length });
  return result;
}

/**
 * 在提示词最前面加上当前页面路径，
 * 让接收提示词的 AI 知道元素位于哪个页面。
 * 详细模式保持空行分隔；简洁模式压缩为单行分隔且去除空行。
 */
export interface CopyTextOptions {
  /** 是否自动在开头附加页面路径；输入框内已手动插入路径标签时由调用方关闭，避免重复 */
  includePagePath?: boolean;
}

export function buildCopyText(
  promptText: string,
  pagePath: string,
  mode: CopyMode = DEFAULT_COPY_MODE,
  options: CopyTextOptions = {},
): string {
  const built = (() => {
    if (options.includePagePath === false) {
      return mode === 'compact' ? compactOutputText(promptText) : promptText;
    }
    if (mode === 'compact') {
      return compactOutputText(`页面路径: ${pagePath}\n${promptText}`);
    }
    return `页面路径: ${pagePath}\n\n${promptText}`;
  })();
  logger.log('buildCopyText 完成', {
    mode,
    includePagePath: options.includePagePath !== false,
    pagePath,
    promptLength: promptText.length,
    resultLength: built.length,
  });
  return built;
}

/** 提取节点内部的纯文本，hardBreak 转为换行 */
export function extractNodeText(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';
  return node.content.map((child) => extractNodeText(child)).join('');
}

/** 详细模式导出：标签、文本、默认截断 HTML 与单行紧凑 CSS */
export function formatElementSnapshot(snapshot: ElementSnapshot, index: number): string;
/** 简洁模式导出：保留下标/文本与一层裁剪后的紧凑 HTML，不含 CSS */
export function formatElementSnapshot(
  snapshot: ElementSnapshot,
  index: number,
  mode: CopyMode,
): string;
export function formatElementSnapshot(
  snapshot: ElementSnapshot,
  index: number,
  mode: CopyMode = DEFAULT_COPY_MODE,
): string {
  const tag = snapshot.tagName || '未知';
  if (mode === 'compact') {
    const text = snapshot.text ? snapshot.text.replace(/\s+/g, ' ').trim() : '';
    // 提取阶段已生成紧凑 HTML 时直接复用，避免二次解析破坏 <body> 等特殊根节点；
    // 仅历史快照缺失 compactHtml 时回退到基于 snapshot.html 的 DOM 树紧凑化
    const storedCompact = snapshot.compactHtml?.trim();
    const html = storedCompact
      ? storedCompact.replace(/\s*[\r\n]+\s*/g, ' ').replace(/ {2,}/g, ' ').trim()
      : compactifyHtml(snapshot.html);
    return [
      `【元素 ${index}】标签：${tag} 文本：${text || '（无文本）'}`,
      `HTML：${html || '（无内容）'}`,
    ].join('\n');
  }

  const lines = [
    `【元素 ${index}】`,
    `标签：${tag}`,
    `文本：${snapshot.text ? snapshot.text : '（无文本）'}`,
    '',
    'HTML：',
    sanitizeHtml(snapshot.html) || '（无内容）',
  ];
  const css = normalizeCssText(snapshot.cssStyles);
  if (css) {
    // CSS 与标签放在同一行，确保整个样式块紧凑且不含换行符
    lines.push('', `CSS：${css}`);
  }
  return lines.join('\n');
}

function walkJson(node: JSONContent, visit: (node: JSONContent) => void): void {
  visit(node);
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      walkJson(child, visit);
    }
  }
}

/** 判断文档中是否包含有效的页面路径标签（用于避免复制时重复附带开头路径行） */
export function hasPagePathTag(doc: JSONContent | null | undefined): boolean {
  if (!doc) return false;
  let found = false;
  walkJson(doc, (node) => {
    if (!found && readPagePath(node)) {
      found = true;
    }
  });
  return found;
}

/** 收集文档中所有元素块的 blockId（供控制器同步已选元素蒙版与防重选状态） */
export function collectElementBlockIds(doc: JSONContent | null | undefined): string[] {
  if (!doc) return [];
  const ids: string[] = [];
  walkJson(doc, (node) => {
    if (node.type === 'elementBlock') {
      const blockId = node.attrs?.blockId;
      if (typeof blockId === 'string' && blockId) {
        ids.push(blockId);
      }
    }
  });
  return ids;
}

/** 统计文档中的元素标签数量（包含行内节点） */
export function countElementBlocks(doc: JSONContent | null | undefined): number {
  if (!doc) return 0;
  let count = 0;
  walkJson(doc, (node) => {
    if (node.type === 'elementBlock') count += 1;
  });
  return count;
}

/** 统计文档正文文字数量（忽略元素标签、不可见锚点与空白） */
export function countTextCharacters(doc: JSONContent | null | undefined): number {
  if (!doc) return 0;
  let text = '';
  walkJson(doc, (node) => {
    if (typeof node.text === 'string') text += node.text;
  });
  return stripInvisibleCharacters(text).replace(/\s+/g, '').length;
}
