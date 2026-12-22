import { describe, expect, it } from 'vitest';
import {
  isCssResourceElement,
  sanitizeHtml,
  shouldKeepHtmlAttribute,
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

describe('shouldKeepHtmlAttribute', () => {
  it('过滤 CSS 钩子、内联事件与各框架噪音属性', () => {
    const noiseAttributes = [
      'class',
      'style',
      'onclick',
      'onmouseover',
      'data-v-7ba5bd90',
      'DATA-V-ABC123',
      'data-n-head',
      'data-n-head-ssr',
      'data-n-head-extra',
      'data-server-rendered',
      'data-vue-abc',
      'data-reactid',
      'data-reactroot',
      'data-react-xyz',
      '_ngcontent-abc-c1',
      '_nghost-abc-c2',
      'ng-reflect-href',
      'ng-version',
      'ng-version-full',
      'data-svelte-h',
      'data-hk-0',
      'data-astro-cid-123',
      'data-emotion-css',
      'data-emotion',
      'data-styled-0',
      'data-styled',
    ];
    for (const name of noiseAttributes) {
      expect(shouldKeepHtmlAttribute(name), name).toBe(false);
    }
  });

  it('保留语义属性、ARIA、业务 data-* 与 SVG 大小写属性', () => {
    const keptAttributes = [
      'id',
      'href',
      'src',
      'alt',
      'title',
      'type',
      'name',
      'value',
      'placeholder',
      'disabled',
      'role',
      'aria-label',
      'data-testid',
      'data-role',
      'data-x',
      'data-value',
      'data-n-header',
      'viewBox',
      'preserveAspectRatio',
    ];
    for (const name of keptAttributes) {
      expect(shouldKeepHtmlAttribute(name), name).toBe(true);
    }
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

  it('同时移除内联事件与框架噪音属性，保留语义和业务 data-*', () => {
    const element = document.createElement('a');
    element.setAttribute('id', 'link');
    element.setAttribute('href', '/detail');
    element.setAttribute('onclick', 'alert(1)');
    element.setAttribute('data-v-7ba5bd90', '');
    element.setAttribute('data-n-head-ssr', 'true');
    element.setAttribute('_ngcontent-abc-c1', '');
    element.setAttribute('data-reactid', '.0');
    element.setAttribute('data-testid', 'detail-link');
    element.setAttribute('data-role', 'action');
    element.setAttribute('data-value', '42');
    element.setAttribute('aria-label', '查看详情');

    stripCssAttributes(element);

    expect(element.getAttribute('id')).toBe('link');
    expect(element.getAttribute('href')).toBe('/detail');
    expect(element.getAttribute('data-testid')).toBe('detail-link');
    expect(element.getAttribute('data-role')).toBe('action');
    expect(element.getAttribute('data-value')).toBe('42');
    expect(element.getAttribute('aria-label')).toBe('查看详情');
    expect(element.hasAttribute('onclick')).toBe(false);
    expect(element.hasAttribute('data-v-7ba5bd90')).toBe(false);
    expect(element.hasAttribute('data-n-head-ssr')).toBe(false);
    expect(element.hasAttribute('_ngcontent-abc-c1')).toBe(false);
    expect(element.hasAttribute('data-reactid')).toBe(false);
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

  it('移除框架噪音属性并保留语义、业务 data-* 与 SVG 大小写属性', () => {
    const sanitized = sanitizeHtml(
      [
        '<div id="app" data-v-7ba5bd90 data-testid="card" data-role="panel" aria-label="卡片" onclick="alert(1)">',
        '<span data-n-head-ssr data-reactid=".0" data-reactroot="" _ngcontent-abc-c1 ng-reflect-href="/x" data-svelte-h="svelte-1" data-hk-0="1" data-astro-cid-123 data-emotion-css="css-1" data-styled-0="" data-x="keep">标题</span>',
        '<svg viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" data-vue-abc=""><path d="M0 0" fill="none"/></svg>',
        '</div>',
      ].join(''),
    );

    expect(sanitized).toContain('id="app"');
    expect(sanitized).toContain('data-testid="card"');
    expect(sanitized).toContain('data-role="panel"');
    expect(sanitized).toContain('aria-label="卡片"');
    expect(sanitized).toContain('data-x="keep"');
    expect(sanitized).toContain('viewBox="0 0 24 24"');
    expect(sanitized).toContain('preserveAspectRatio="xMidYMid meet"');
    for (const noise of [
      'data-v-',
      'data-n-head',
      'data-reactid',
      'data-reactroot',
      '_ngcontent-',
      'ng-reflect-',
      'data-svelte-',
      'data-hk-',
      'data-astro-',
      'data-emotion',
      'data-styled',
      'data-vue-',
      'onclick',
    ]) {
      expect(sanitized).not.toContain(noise);
    }
  });

  it('空字符串返回空字符串', () => {
    expect(sanitizeHtml('')).toBe('');
  });
});
