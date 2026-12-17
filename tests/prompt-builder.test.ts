import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import {
  buildCopyText,
  buildPromptText,
  countElementBlocks,
  countTextCharacters,
  extractNodeText,
  formatElementSnapshot,
  hasPagePathTag,
} from '../core/prompt-builder';
import { ZERO_WIDTH_SPACE } from '../core/constants';
import type { ElementSnapshot } from '../core/types';

function makeSnapshot(overrides: Partial<ElementSnapshot> = {}): ElementSnapshot {
  return {
    id: 'snap-1',
    tagName: 'button',
    elementId: 'login',
    text: '登录',
    html: '<button id="login" class="login-btn" style="color: red">登录</button>',
    pageUrl: 'https://example.com/login',
    pageTitle: '登录页',
    timestamp: 1700000000000,
    ...overrides,
  };
}

function elementNode(snapshot: ElementSnapshot): JSONContent {
  return { type: 'elementBlock', attrs: { blockId: snapshot.id, snapshot } };
}

function textNode(text: string): JSONContent {
  return { type: 'text', text };
}

function pagePathNode(path: string): JSONContent {
  return { type: 'pagePathTag', attrs: { path } };
}

function paragraph(...content: JSONContent[]): JSONContent {
  return { type: 'paragraph', content };
}

describe('formatElementSnapshot', () => {
  it('只输出标签、文本与清洗后的 HTML', () => {
    const text = formatElementSnapshot(makeSnapshot(), 1);
    expect(text).toContain('【元素 1】');
    expect(text).toContain('标签：button');
    expect(text).toContain('文本：登录');
    expect(text).toContain('HTML：');
    expect(text).toContain('<button id="login">登录</button>');
    expect(text).not.toContain('选择器');
    expect(text).not.toContain('关键样式');
    expect(text).not.toContain('class=');
    expect(text).not.toContain('style=');
  });

  it('没有文本时给出合理占位', () => {
    const text = formatElementSnapshot(makeSnapshot({ text: '', html: '' }), 2);
    expect(text).toContain('【元素 2】');
    expect(text).toContain('文本：（无文本）');
    expect(text).toContain('HTML：（无内容）');
  });

  it('显式详细模式（normal）输出多行结构并保留单行 CSS', () => {
    const text = formatElementSnapshot(
      makeSnapshot({ cssStyles: 'button#login { color: red; }' }),
      1,
      'normal',
    );
    expect(text).toContain('【元素 1】\n标签：button');
    expect(text).toContain('HTML：\n<button id="login">登录</button>');
    expect(text).toContain('CSS：button#login { color: red; }');
  });

  it('历史快照中的 CSS 字段与 HTML 样式不会泄漏', () => {
    const legacy = {
      ...makeSnapshot(),
      className: 'login-btn',
      selector: '#login',
      styles: { color: 'red' },
      parentInfo: '<section class="card">',
      html: '<button class="login-btn" style="color: red">登录</button><style>.x { color: red; }</style>',
    } as unknown as ElementSnapshot;
    const text = formatElementSnapshot(legacy, 3);
    expect(text).toContain('<button>登录</button>');
    expect(text).not.toContain('class=');
    expect(text).not.toContain('style=');
    expect(text).not.toContain('<style');
    expect(text).not.toContain('color: red');
    expect(text).not.toContain('选择器');
    expect(text).not.toContain('关键样式');
  });
});

describe('buildPromptText', () => {
  it('按照编辑器显示顺序拼接元素与用户文字', () => {
    const first = makeSnapshot({ id: 'a' });
    const second = makeSnapshot({
      id: 'b',
      tagName: 'a',
      text: '注册',
      html: '<a class="register-btn">注册</a>',
    });

    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(elementNode(first), textNode('把这个按钮的背景颜色修改成红色。')),
        paragraph(elementNode(second), textNode('把这个按钮的背景颜色修改成蓝色。')),
      ],
    };

    const text = buildPromptText(doc);
    const redIndex = text.indexOf('把这个按钮的背景颜色修改成红色。');
    const blueIndex = text.indexOf('把这个按钮的背景颜色修改成蓝色。');
    expect(text.indexOf('【元素 1】')).toBeLessThan(redIndex);
    expect(redIndex).toBeLessThan(text.indexOf('【元素 2】'));
    expect(text.indexOf('【元素 2】')).toBeLessThan(blueIndex);
  });

  it('同一段落内文字与元素标签混排时按顺序导出', () => {
    const snapshot = makeSnapshot({ id: 'inline' });
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(
          textNode('请把'),
          elementNode(snapshot),
          textNode('的背景颜色修改成红色。'),
        ),
      ],
    };
    const text = buildPromptText(doc);
    expect(text.indexOf('请把')).toBeLessThan(text.indexOf('【元素 1】'));
    expect(text.indexOf('【元素 1】')).toBeLessThan(text.indexOf('的背景颜色修改成红色。'));
  });

  it('元素编号随文档顺序重新计算', () => {
    const first = makeSnapshot({ id: 'a' });
    const second = makeSnapshot({ id: 'b', tagName: 'a', text: '注册' });
    const doc: JSONContent = {
      type: 'doc',
      content: [paragraph(elementNode(second)), paragraph(elementNode(first))],
    };
    const text = buildPromptText(doc);
    expect(text.indexOf('【元素 1】')).toBeLessThan(text.indexOf('标签：a'));
    expect(text.indexOf('【元素 2】')).toBeLessThan(text.indexOf('标签：button'));
  });

  it('忽略空段落，保留文字顺序；默认简洁模式压缩空行', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(textNode('第一段')),
        { type: 'paragraph' },
        paragraph(textNode('第二段')),
      ],
    };
    expect(buildPromptText(doc)).toBe('第一段\n第二段');
    expect(buildPromptText(doc, 'normal')).toBe('第一段\n\n第二段');
  });

  it('hardBreak 转换为换行', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [paragraph(textNode('第一行'), { type: 'hardBreak' }, textNode('第二行'))],
    };
    expect(buildPromptText(doc)).toBe('第一行\n第二行');
  });

  it('缺少 snapshot 的元素标签被安全跳过', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(
          { type: 'elementBlock', attrs: { blockId: 'broken', snapshot: null } },
          textNode('仍然输出文字'),
        ),
      ],
    };
    expect(buildPromptText(doc)).toBe('仍然输出文字');
  });

  it('空文档返回空字符串', () => {
    expect(buildPromptText(null)).toBe('');
    expect(buildPromptText({ type: 'doc' })).toBe('');
    expect(buildPromptText({ type: 'doc', content: [] })).toBe('');
  });

  it('页面路径标签按实际顺序导出为路径文本，且不影响元素编号', () => {
    const first = makeSnapshot({ id: 'a' });
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(
          textNode('请修改'),
          pagePathNode('/products/list?page=2'),
          elementNode(first),
          textNode('按钮颜色'),
        ),
      ],
    };
    const normal = buildPromptText(doc, 'normal');
    expect(normal.indexOf('请修改')).toBeLessThan(normal.indexOf('/products/list?page=2'));
    expect(normal.indexOf('/products/list?page=2')).toBeLessThan(normal.indexOf('【元素 1】'));
    expect(normal.indexOf('【元素 1】')).toBeLessThan(normal.indexOf('按钮颜色'));
    expect(normal).toContain('标签：button');

    const compact = buildPromptText(doc, 'compact');
    expect(compact.split('\n')).toEqual([
      '请修改',
      '/products/list?page=2',
      '【元素 1】标签：button 文本：登录',
      'HTML：<button id="login">登录</button>',
      '按钮颜色',
    ]);
  });

  it('空路径的页面路径标签被安全跳过', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [paragraph(pagePathNode('   '), textNode('保留文字'))],
    };
    expect(buildPromptText(doc)).toBe('保留文字');
    expect(hasPagePathTag(doc)).toBe(false);
  });

  it('导出时过滤输入法锚点零宽空格', () => {
    const snapshot = makeSnapshot();
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(
          elementNode(snapshot),
          textNode('​请修改按钮颜色​'),
        ),
      ],
    };
    const text = buildPromptText(doc);
    expect(text).not.toContain('​');
    expect(text).toContain('请修改按钮颜色');
  });

  it('元素标签后的自动空格与零宽空格不产生多余空行，用户文字内部空格保留', () => {
    const first = makeSnapshot({ id: 'a' });
    const second = makeSnapshot({
      id: 'b',
      tagName: 'a',
      text: '注册',
      html: '<a class="register-btn">注册</a>',
    });
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(
          elementNode(first),
          textNode(`${ZERO_WIDTH_SPACE} `),
          elementNode(second),
          textNode(`${ZERO_WIDTH_SPACE} 请把 按钮 改红`),
        ),
      ],
    };

    const normal = buildPromptText(doc, 'normal');
    expect(normal).toBe(
      [
        formatElementSnapshot(first, 1, 'normal'),
        formatElementSnapshot(second, 2, 'normal'),
        '请把 按钮 改红',
      ].join('\n\n'),
    );
    expect(normal).not.toContain(ZERO_WIDTH_SPACE);
    expect(normal).not.toContain('\n\n\n');

    const compact = buildPromptText(doc, 'compact');
    expect(compact.split('\n')).toEqual([
      '【元素 1】标签：button 文本：登录',
      'HTML：<button id="login">登录</button>',
      '【元素 2】标签：a 文本：注册',
      'HTML：<a>注册</a>',
      '请把 按钮 改红',
    ]);

    const trailingOnly: JSONContent = {
      type: 'doc',
      content: [paragraph(elementNode(first), textNode(`${ZERO_WIDTH_SPACE} `))],
    };
    expect(buildPromptText(trailingOnly, 'normal')).toBe(
      formatElementSnapshot(first, 1, 'normal'),
    );
    expect(buildPromptText(trailingOnly, 'compact')).toBe(
      ['【元素 1】标签：button 文本：登录', 'HTML：<button id="login">登录</button>'].join('\n'),
    );
  });

  it('超长内容会被截断', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [paragraph(textNode('长'.repeat(70000)))],
    };
    const text = buildPromptText(doc);
    expect(text.length).toBeLessThan(61000);
    expect(text).toContain('已截断');
  });
});

describe('buildCopyText', () => {
  it('详细模式在提示词最前面加页面路径，并与原内容空一行', () => {
    const prompt = '【元素 1】\n标签：button\n\n请把按钮改成红色。';
    expect(buildCopyText(prompt, '/products/list?page=2', 'normal')).toBe(
      `页面路径: /products/list?page=2\n\n${prompt}`,
    );
  });

  it('默认简洁模式在提示词最前面加页面路径且压缩空行', () => {
    const prompt = '【元素 1】标签：button 文本：登录\nHTML：<button>登录</button>\n\n请把按钮改成红色。';
    expect(buildCopyText(prompt, '/products/list?page=2')).toBe(
      '页面路径: /products/list?page=2\n【元素 1】标签：button 文本：登录\nHTML：<button>登录</button>\n请把按钮改成红色。',
    );
  });

  it('页面路径位于复制内容开头', () => {
    const text = buildCopyText('原文提示词', '/login');
    expect(text.startsWith('页面路径: /login\n')).toBe(true);
    expect(text.startsWith('页面路径: /login\n\n')).toBe(false);
    expect(text.endsWith('原文提示词')).toBe(true);
  });

  it('关闭自动路径开关后不再开头附带页面路径（详细/简洁模式）', () => {
    expect(
      buildCopyText('原文提示词', '/login', 'normal', { includePagePath: false }),
    ).toBe('原文提示词');
    expect(
      buildCopyText('第一行\n\n第二行', '/login', 'compact', { includePagePath: false }),
    ).toBe('第一行\n第二行');
  });
});

describe('hasPagePathTag', () => {
  it('仅在文档包含有效页面路径标签时返回 true', () => {
    expect(hasPagePathTag(null)).toBe(false);
    expect(hasPagePathTag({ type: 'doc', content: [paragraph(textNode('文字'))] })).toBe(false);
    expect(
      hasPagePathTag({
        type: 'doc',
        content: [paragraph(pagePathNode('/orders?tab=1'))],
      }),
    ).toBe(true);
  });
});

describe('统计函数', () => {
  const snapshot = makeSnapshot();

  it('countElementBlocks 统计行内元素标签', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(elementNode(snapshot), textNode('文字'), elementNode(snapshot)),
        paragraph(elementNode(snapshot)),
      ],
    };
    expect(countElementBlocks(doc)).toBe(3);
    expect(countElementBlocks(null)).toBe(0);
  });

  it('countTextCharacters 忽略元素标签、输入法锚点与空白（含标签后自动空格）', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        paragraph(elementNode(snapshot), textNode(`${ZERO_WIDTH_SPACE} 你好 世界`)),
        paragraph(elementNode(snapshot), textNode(`${ZERO_WIDTH_SPACE} `)),
        paragraph(textNode('abc​')),
      ],
    };
    expect(countTextCharacters(doc)).toBe(7);
  });

  it('extractNodeText 递归读取文本', () => {
    expect(
      extractNodeText({
        type: 'paragraph',
        content: [textNode('a'), textNode('b')],
      }),
    ).toBe('ab');
  });
});
