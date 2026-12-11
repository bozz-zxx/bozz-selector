import { beforeEach, describe, expect, it } from 'vitest';
import {
  describeParent,
  extractElementHtml,
  extractElementSnapshot,
  extractElementText,
  normalizeClassName,
} from '../entrypoints/content/extractor/dom-extractor';
import { HTML_MAX_LENGTH, TEXT_MAX_LENGTH } from '../core/constants';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('normalizeClassName', () => {
  it('处理普通字符串 class', () => {
    const element = document.createElement('div');
    element.className = '  card  active ';
    expect(normalizeClassName(element)).toBe('card  active');
  });

  it('兼容 SVGAnimatedString 形式的 className', () => {
    const fake = { className: { baseVal: 'icon-star' } } as unknown as Element;
    expect(normalizeClassName(fake)).toBe('icon-star');
  });

  it('没有 class 时返回空字符串', () => {
    expect(normalizeClassName(document.createElement('img'))).toBe('');
  });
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

describe('describeParent', () => {
  it('描述父元素的标签、id 与 class', () => {
    document.body.innerHTML = '<section id="card" class="card shadow"><button>登录</button></section>';
    const button = document.querySelector('button')!;
    expect(describeParent(button)).toBe('<section id="card" class="card shadow">');
  });

  it('没有父元素时给出占位', () => {
    const detached = document.createElement('div');
    expect(describeParent(detached)).toBe('（无父元素）');
  });
});

describe('extractElementSnapshot', () => {
  it('提取完整的元素快照', () => {
    document.body.innerHTML = '<section class="card"><button id="login" class="login-btn">登录</button></section>';
    const button = document.getElementById('login')!;
    const snapshot = extractElementSnapshot(button);

    expect(snapshot.id).toBeTruthy();
    expect(snapshot.tagName).toBe('button');
    expect(snapshot.elementId).toBe('login');
    expect(snapshot.className).toBe('login-btn');
    expect(snapshot.text).toBe('登录');
    expect(snapshot.selector).toBe('#login');
    expect(snapshot.html).toContain('登录');
    expect(snapshot.parentInfo).toContain('section');
    expect(snapshot.pageUrl).toContain('localhost');
    expect(typeof snapshot.timestamp).toBe('number');
    expect(snapshot.styles).toBeTypeOf('object');
  });

  it('元素已从页面移除时抛出错误', () => {
    const detached = document.createElement('div');
    expect(() => extractElementSnapshot(detached)).toThrow('目标元素已从页面中移除');
  });
});
