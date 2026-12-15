import { describe, expect, it } from 'vitest';
import { formatPagePathLabel, PAGE_PATH_MAX_DISPLAY_LENGTH } from '../core/page-path';
import { buildCopyText, buildPromptText } from '../core/prompt-builder';
import type { JSONContent } from '@tiptap/core';

describe('formatPagePathLabel', () => {
  it('短路径原样展示', () => {
    expect(formatPagePathLabel('/orders')).toBe('/orders');
    expect(formatPagePathLabel('  /products/list  ')).toBe('/products/list');
  });

  it('空路径回退为根路径', () => {
    expect(formatPagePathLabel('')).toBe('/');
    expect(formatPagePathLabel('   ')).toBe('/');
  });

  it('长路径保留尾部并用省略号开头截断', () => {
    const path = '/products/electronics/smartphones/iphone-15-pro';
    const label = formatPagePathLabel(path);
    expect(label.startsWith('…')).toBe(true);
    expect(label.length).toBeLessThanOrEqual(PAGE_PATH_MAX_DISPLAY_LENGTH);
    expect(label.endsWith('iphone-15-pro')).toBe(true);
    expect(label).not.toBe(path);
  });

  it('支持自定义最大长度', () => {
    expect(formatPagePathLabel('/abcdefghij', 5)).toBe('…ghij');
    expect(formatPagePathLabel('/abcdefghij', 1)).toBe('…');
  });
});

describe('页面路径标签导出仍使用完整路径', () => {
  it('缩略展示不影响复制/导出的完整路径', () => {
    const fullPath = '/products/electronics/smartphones/iphone-15-pro?sku=123456';
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'pagePathTag', attrs: { path: fullPath } }],
        },
      ],
    };

    const prompt = buildPromptText(doc, 'compact');
    expect(prompt).toBe(fullPath);
    expect(buildCopyText(prompt, '/other', 'compact', { includePagePath: false })).toBe(fullPath);
  });
});
