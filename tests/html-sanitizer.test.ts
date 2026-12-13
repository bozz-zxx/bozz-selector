import { describe, expect, it } from 'vitest';
import {
  isCssResourceElement,
  sanitizeHtml,
  stripCssAttributes,
} from '../core/html-sanitizer';

describe('isCssResourceElement', () => {
  it('识别 style 标签', () => {
    expect(isCssResourceElement(document.createElement('style'))).toBe(true);
  });

  it('识别 rel 包含 stylesheet 的 link', () => {
    const link = document.createElement('link');
    link.setAttribute('rel', 'preload Stylesheet');
    expect(isCssResourceElement(link)).toBe(true);
  });

  it('普通 link 不算 CSS 资源', () => {
    const link = document.createElement('link');
    link.setAttribute('rel', 'icon');
    expect(isCssResourceElement(link)).toBe(false);
  });
});

describe('stripCssAttributes', () => {
  it('只移除 class 与 style，保留 id 和 data 属性', () => {
    const element = document.createElement('span');
    element.setAttribute('id', 'title');
    element.setAttribute('class', 'card active');
    element.setAttribute('style', 'color: red');
    element.setAttribute('data-role', 'label');

    stripCssAttributes(element);

    expect(element.getAttribute('id')).toBe('title');
    expect(element.getAttribute('data-role')).toBe('label');
    expect(element.hasAttribute('class')).toBe(false);
    expect(element.hasAttribute('style')).toBe(false);
  });
});

describe('sanitizeHtml', () => {
  it('移除 class/style 属性与 CSS 资源节点', () => {
    const html = [
      '<style>.card { color: red; }</style>',
      '<link rel="stylesheet" href="/theme.css">',
      '<section id="card" class="card shadow" style="padding: 8px">',
      '<span data-role="label">标题</span>',
      '</section>',
    ].join('');

    const sanitized = sanitizeHtml(html);

    expect(sanitized).toContain('<section id="card">');
    expect(sanitized).toContain('<span data-role="label">标题</span>');
    expect(sanitized).not.toContain('class=');
    expect(sanitized).not.toContain('style=');
    expect(sanitized).not.toContain('<style');
    expect(sanitized).not.toContain('theme.css');
    expect(sanitized).not.toContain('color: red');
  });

  it('递归清洗 template 内容', () => {
    const sanitized = sanitizeHtml(
      '<template><div class="inner" style="color: red">内容</div></template>',
    );
    expect(sanitized).toContain('内容');
    expect(sanitized).not.toContain('class=');
    expect(sanitized).not.toContain('style=');
  });

  it('空字符串返回空字符串', () => {
    expect(sanitizeHtml('')).toBe('');
  });
});
