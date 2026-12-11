import { beforeEach, describe, expect, it } from 'vitest';
import { generateSelector } from '../entrypoints/content/extractor/selector-generator';

beforeEach(() => {
  document.body.innerHTML = '';
});

function expectLocates(element: Element): string {
  const selector = generateSelector(element);
  expect(selector.length).toBeGreaterThan(0);
  expect(document.querySelector(selector)).toBe(element);
  return selector;
}

describe('generateSelector', () => {
  it('优先使用唯一 id', () => {
    document.body.innerHTML = '<button id="login-btn" class="btn">登录</button>';
    const element = document.getElementById('login-btn')!;
    expect(generateSelector(element)).toBe('#login-btn');
  });

  it('重复 id 时不再使用 #id', () => {
    document.body.innerHTML = `
      <div id="dup"><button>1</button></div>
      <div id="dup"><button>2</button></div>
    `;
    const buttons = document.querySelectorAll('button');
    const selector = expectLocates(buttons[1]!);
    expect(selector.startsWith('#dup')).toBe(false);
  });

  it('使用唯一的 data-testid', () => {
    document.body.innerHTML = '<button data-testid="delete-account">删除</button>';
    const element = document.querySelector('[data-testid="delete-account"]')!;
    expect(generateSelector(element)).toBe('button[data-testid="delete-account"]');
  });

  it('使用语义 class 组合定位同类元素中的唯一项', () => {
    document.body.innerHTML = `
      <button class="login-btn primary">登录</button>
      <button class="register-btn secondary">注册</button>
    `;
    const element = document.querySelector('.register-btn')!;
    expectLocates(element);
  });

  it('多个同标签兄弟元素时生成可定位的选择器', () => {
    document.body.innerHTML = `
      <ul>
        <li class="item">A</li>
        <li class="item">B</li>
        <li class="item">C</li>
      </ul>
    `;
    const items = document.querySelectorAll('li');
    expectLocates(items[1]!);
    expectLocates(items[2]!);
  });

  it('深层嵌套元素也能定位', () => {
    document.body.innerHTML = `
      <div class="level-1">
        <div class="level-2">
          <div class="level-3">
            <span class="deep-text">深层嵌套文本</span>
          </div>
        </div>
      </div>
    `;
    const element = document.querySelector('.deep-text')!;
    expectLocates(element);
  });

  it('SVG 元素可生成选择器', () => {
    document.body.innerHTML = `
      <section id="svg-section">
        <svg class="icon-star" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /></svg>
      </section>
    `;
    const svg = document.querySelector('svg')!;
    expectLocates(svg);
  });

  it('忽略带哈希后缀或动态数字的 class', () => {
    document.body.innerHTML = `
      <div class="card-1a2b3c4d5e"><span class="text">A</span></div>
      <div><span class="text">B</span></div>
    `;
    const element = document.querySelector('.card-1a2b3c4d5e .text')!;
    const selector = expectLocates(element);
    expect(selector).not.toContain('card-1a2b3c4d5e');
  });
});
