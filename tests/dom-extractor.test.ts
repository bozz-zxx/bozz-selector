import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractElementHtml,
  extractElementSnapshot,
  extractElementText,
} from '../entrypoints/content/extractor/dom-extractor';
import { HTML_MAX_LENGTH, TEXT_MAX_LENGTH } from '../core/constants';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('extractElementText', () => {
  it('压缩空白并去除首尾空格', () => {
    const element = document.createElement('p');
    element.textContent = '  你好\n\n  世界  ';
    expect(extractElementText(element)).toBe('你好 世界');
  });

  it('超长文本会被截断', () => {
    const element = document.createElement('p');
    element.textContent = 'a'.repeat(TEXT_MAX_LENGTH + 100);
    const text = extractElementText(element);
    expect(text.length).toBe(TEXT_MAX_LENGTH + 1);
    expect(text.endsWith('…')).toBe(true);
  });

  it('没有文本时返回空字符串', () => {
    expect(extractElementText(document.createElement('img'))).toBe('');
  });
});

describe('extractElementHtml', () => {
  it('保留结构并排除 script 标签', () => {
    const element = document.createElement('div');
    element.innerHTML = '<span>hello</span><script>window.hacked = true</script><em>world</em>';
    const html = extractElementHtml(element);
    expect(html).toContain('<span>hello</span>');
    expect(html).toContain('<em>world</em>');
    expect(html).not.toContain('script');
    expect(html).not.toContain('hacked');
  });

  it('移除 class/style 属性并剔除 CSS 资源节点', () => {
    const element = document.createElement('div');
    element.innerHTML = [
      '<style>.card { color: red; }</style>',
      '<link rel="stylesheet" href="/theme.css">',
      '<span id="title" class="card active" style="color: red" data-role="label">标题</span>',
    ].join('');
    const html = extractElementHtml(element);
    expect(html).toContain('<span id="title" data-role="label">标题</span>');
    expect(html).not.toContain('class=');
    expect(html).not.toContain('style=');
    expect(html).not.toContain('<style');
    expect(html).not.toContain('theme.css');
    expect(html).not.toContain('color: red');
  });

  it('过滤框架噪音属性并保留语义、业务 data-* 与 SVG 大小写属性', () => {
    const element = document.createElement('div');
    element.innerHTML = [
      '<section id="card" data-v-7ba5bd90 data-n-head-ssr data-testid="card" data-role="panel" aria-label="卡片" onclick="alert(1)">',
      '<a href="/detail" title="查看" data-vue-abc="" data-reactid=".0" data-reactroot="" _ngcontent-abc-c1="" _nghost-abc-c2="" ng-reflect-href="/detail" ng-version="17.0.0" data-astro-cid-123="" data-svelte-h="svelte-1" data-hk-0="1" data-emotion-css="css-1" data-styled-0="" data-x="keep">详情</a>',
      '<svg viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet"><path d="M0 0" fill="none"/></svg>',
      '</section>',
    ].join('');
    const html = extractElementHtml(element);
    expect(html).toContain('id="card"');
    expect(html).toContain('data-testid="card"');
    expect(html).toContain('data-role="panel"');
    expect(html).toContain('aria-label="卡片"');
    expect(html).toContain('href="/detail"');
    expect(html).toContain('title="查看"');
    expect(html).toContain('data-x="keep"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    for (const noise of [
      'data-v-',
      'data-n-head',
      'data-vue-',
      'data-reactid',
      'data-reactroot',
      '_ngcontent-',
      '_nghost-',
      'ng-reflect-',
      'ng-version',
      'data-astro-',
      'data-svelte-',
      'data-hk-',
      'data-emotion',
      'data-styled',
      'onclick',
    ]) {
      expect(html).not.toContain(noise);
    }
  });

  it('超过深度限制时截断并给出提示', () => {
    const root = document.createElement('div');
    let current = root;
    for (let depth = 0; depth < 14; depth += 1) {
      const child = document.createElement('div');
      child.textContent = `level-${depth}`;
      current.appendChild(child);
      current = child;
    }
    const html = extractElementHtml(root);
    expect(html).toContain('已截断');
    expect(html.length).toBeLessThanOrEqual(HTML_MAX_LENGTH + 20);
  });

  it('超长内容不超过最大长度', () => {
    const element = document.createElement('div');
    element.innerHTML = `<span>${'x'.repeat(HTML_MAX_LENGTH * 2)}</span>`;
    const html = extractElementHtml(element);
    expect(html.length).toBeLessThanOrEqual(HTML_MAX_LENGTH + 20);
    expect(html).toContain('已截断');
  });
});

describe('extractElementSnapshot', () => {
  it('提取结构与文本快照，不包含 CSS 字段', () => {
    document.body.innerHTML =
      '<section class="card"><button id="login" class="login-btn" style="color: red">登录</button></section>';
    const button = document.getElementById('login')!;
    const snapshot = extractElementSnapshot(button);

    expect(snapshot.id).toBeTruthy();
    expect(snapshot.tagName).toBe('button');
    expect(snapshot.elementId).toBe('login');
    expect(snapshot.text).toBe('登录');
    expect(snapshot.html).toContain('登录');
    expect(snapshot.html).toContain('id="login"');
    expect(snapshot.html).not.toContain('class=');
    expect(snapshot.html).not.toContain('style=');
    expect(snapshot.pageUrl).toContain('localhost');
    expect(typeof snapshot.timestamp).toBe('number');
    expect(snapshot).not.toHaveProperty('className');
    expect(snapshot).not.toHaveProperty('selector');
    expect(snapshot).not.toHaveProperty('styles');
    expect(snapshot).not.toHaveProperty('parentInfo');
  });

  it('提取快照时过滤框架噪音属性并保留业务属性', () => {
    document.body.innerHTML =
      '<section class="card"><button id="login" data-v-7ba5bd90 data-n-head-ssr data-testid="login-btn" data-role="submit" aria-label="登录" class="login-btn" style="color: red">登录</button></section>';
    const button = document.getElementById('login')!;
    const snapshot = extractElementSnapshot(button);

    expect(snapshot.html).toContain('id="login"');
    expect(snapshot.html).toContain('data-testid="login-btn"');
    expect(snapshot.html).toContain('data-role="submit"');
    expect(snapshot.html).toContain('aria-label="登录"');
    expect(snapshot.html).not.toContain('data-v-');
    expect(snapshot.html).not.toContain('data-n-head');
    expect(snapshot.html).not.toContain('class=');
    expect(snapshot.html).not.toContain('style=');
  });

  it('元素已从页面移除时抛出错误', () => {
    const detached = document.createElement('div');
    expect(() => extractElementSnapshot(detached)).toThrow('目标元素已从页面中移除');
  });
});
