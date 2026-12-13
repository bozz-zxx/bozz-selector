import type { JSONContent } from '@tiptap/core';
import { MAX_PROMPT_LENGTH, ZERO_WIDTH_SPACE } from './constants';
import { sanitizeHtml } from './html-sanitizer';
import type { ElementSnapshot } from './types';

/** 移除输入法锚点等不可见字符，避免进入复制内容与字数统计 */
function stripInvisibleCharacters(text: string): string {
  return text.split(ZERO_WIDTH_SPACE).join('');
}

/**
 * 把 Tiptap 文档 JSON 按实际显示顺序转换为纯文本提示词。
 * 元素引用是行内节点，可能与文字混排在同一段落中；
 * 导出时仍按出现顺序拆分为「元素块」和用户文字。
 */
export function buildPromptText(doc: JSONContent | null | undefined): string {
  if (!doc || !Array.isArray(doc.content)) return '';

  const parts: string[] = [];
  let elementIndex = 0;

  const walkInline = (nodes: JSONContent[]): void => {
    let buffer = '';
    const flush = () => {
      const text = stripInvisibleCharacters(buffer).trim();
      if (text) parts.push(text);
      buffer = '';
    };

    for (const node of nodes) {
      if (node.type === 'elementBlock') {
        flush();
        const snapshot = node.attrs?.snapshot as ElementSnapshot | undefined;
        if (snapshot && typeof snapshot === 'object') {
          elementIndex += 1;
          parts.push(formatElementSnapshot(snapshot, elementIndex));
        }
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

  let result = parts.join('\n\n').trim();
  if (result.length > MAX_PROMPT_LENGTH) {
    result = `${result.slice(0, MAX_PROMPT_LENGTH)}\n\n…（提示词过长，已截断）`;
  }
  return result;
}

/**
 * 在提示词最前面加上当前页面路径，
 * 让接收提示词的 AI 知道元素位于哪个页面。
 */
export function buildCopyText(promptText: string, pagePath: string): string {
  return `页面路径: ${pagePath}\n\n${promptText}`;
}

/** 提取节点内部的纯文本，hardBreak 转为换行 */
export function extractNodeText(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';
  return node.content.map((child) => extractNodeText(child)).join('');
}

/** 单个元素引用的导出格式：只输出标签、文本与清洗后的 HTML */
export function formatElementSnapshot(snapshot: ElementSnapshot, index: number): string {
  return [
    `【元素 ${index}】`,
    `标签：${snapshot.tagName || '未知'}`,
    `文本：${snapshot.text ? snapshot.text : '（无文本）'}`,
    '',
    'HTML：',
    sanitizeHtml(snapshot.html) || '（无内容）',
  ].join('\n');
}

function walkJson(node: JSONContent, visit: (node: JSONContent) => void): void {
  visit(node);
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      walkJson(child, visit);
    }
  }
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
