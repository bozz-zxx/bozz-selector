import { beforeEach, describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { MAX_PROMPT_LENGTH } from '../core/constants';
import { extractCompactHtml, compactifyHtml, HTML_VOID_ELEMENTS } from '../core/html-compactor';
import { buildCopyText, buildPromptText, formatElementSnapshot } from '../core/prompt-builder';
import { extractKeyStyles, normalizeCssText } from '../core/style-extractor';
import { extractElementHtml, extractElementSnapshot } from '../entrypoints/content/extractor/dom-extractor';
import type { ElementSnapshot } from '../core/types';

function assertBalancedHtml(html: string): void {
  const stack: string[] = [];
  let cursor = 0;
  while (cursor < html.length) {
    const lt = html.indexOf('<', cursor);
    if (lt === -1) {
      // 最后一段文本里不允许残留未转义尖括号或半截标签
      expect(html.slice(cursor)).not.toContain('>');
      break;
    }
    const text = html.slice(cursor, lt);
    expect(text).not.toContain('>');

    const gt = html.indexOf('>', lt + 1);
    expect(gt).toBeGreaterThan(lt);
    const raw = html.slice(lt + 1, gt);
    expect(raw).not.toContain('<');
    expect(raw.length).toBeGreaterThan(0);

    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim().toLowerCase();
      expect(name).not.toContain(' ');
      expect(HTML_VOID_ELEMENTS.has(name)).toBe(false);
      expect(stack.length).toBeGreaterThan(0);
      expect(stack.pop()).toBe(name);
    } else {
      const match = /^([a-zA-Z][a-zA-Z0-9-]*)([\s\S]*)$/.exec(raw);
      expect(match).not.toBeNull();
      if (!match) throw new Error(`无法解析标签: ${raw}`);
      const name = (match[1] ?? '').toLowerCase();
      const rest = match[2] ?? '';
      // 属性引号必须闭合，不能出现半截属性
      expect((rest.match(/"/g) ?? []).length % 2).toBe(0);
      expect(rest).not.toMatch(/=\s*$/);
      if (!HTML_VOID_ELEMENTS.has(name)) {
        stack.push(name);
      }
    }
    cursor = gt + 1;
  }
  expect(stack).toEqual([]);
}

/** 从简洁模式复制文本中逐行取出 HTML 片段并校验标签闭合 */
function assertBalancedHtmlLines(text: string): void {
  const htmlLines = text
    .split('\n')
    .filter((line) => line.startsWith('HTML：'))
    .map((line) => line.slice('HTML：'.length));
  expect(htmlLines.length).toBeGreaterThan(0);
  for (const html of htmlLines) {
    if (html === '（无内容）') continue;
    assertBalancedHtml(html);
  }
}

function makeDeepElement(): HTMLElement {
  const root = document.createElement('div');
  root.id = 'a';
  root.className = 'card';
  root.setAttribute('style', 'display:flex; flex-direction:column; gap:12px; padding:16px; border:1px solid #ccc; border-radius:8px; background-color:#fff; color:#333; font-size:14px;');
  root.setAttribute('data-testid', 'root-card');
  root.innerHTML = [
    '主文本',
    '<div class="b" data-role="child" style="color:red">',
    '  <div class="c"><span>第三层文本</span></div>',
    '  <span>直接子元素文本</span>',
    '  <img src="/a.png" alt="图片" style="width:20px">',
    '  <input type="text" name="q" value="hello">',
    '</div>',
    '<p class="sibling">兄弟节点</p>',
  ].join('\n');
  return root;
}

function makeNoiseElement(): HTMLElement {
  const root = document.createElement('div');
  root.id = 'card';
  root.setAttribute('class', 'card shadow');
  root.setAttribute('data-v-7ba5bd90', '');
  root.setAttribute('data-testid', 'card');
  root.setAttribute('data-role', 'panel');
  root.setAttribute('aria-label', '商品卡片');
  root.setAttribute('data-emotion', 'css-abc');
  root.setAttribute('onclick', 'alert(1)');
  root.innerHTML = [
    '<button type="button" name="buy" value="1" placeholder="备注" disabled data-n-head-ssr="true" data-reactroot="" ng-version="17.0.0">加入购物车</button>',
    '<a href="/detail" title="查看详情" data-vue-abc="" data-reactid=".0" _ngcontent-abc-c1="" data-value="42" data-x="keep">详情</a>',
    '<img src="/a.png" alt="商品图片" style="width:20px" data-svelte-h="svelte-1" data-hk-0="1">',
    '<svg viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" ng-reflect-name="icon" data-astro-cid-123="" data-styled-0="" class="ico"><path d="M0 0" fill="none"/></svg>',
  ].join('');
  return root;
}

function assertNoiseAttributesFiltered(html: string): void {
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
    'data-svelte-',
    'data-hk-',
    'data-astro-',
    'data-emotion',
    'data-styled',
    'class=',
    'style=',
    'onclick',
  ]) {
    expect(html).not.toContain(noise);
  }
}

function assertSemanticAttributesKept(html: string): void {
  for (const attribute of [
    'id="card"',
    'data-testid="card"',
    'data-role="panel"',
    'aria-label="商品卡片"',
    'type="button"',
    'name="buy"',
    'value="1"',
    'placeholder="备注"',
    'href="/detail"',
    'title="查看详情"',
    'data-value="42"',
    'data-x="keep"',
    'src="/a.png"',
    'alt="商品图片"',
    'viewBox="0 0 24 24"',
    'preserveAspectRatio="xMidYMid meet"',
  ]) {
    expect(html).toContain(attribute);
  }
  expect(html).toMatch(/<button[^>]*\bdisabled\b/);
}

function snapshotFromElement(element: Element, overrides: Partial<ElementSnapshot> = {}): ElementSnapshot {
  document.body.appendChild(element);
  const snapshot = extractElementSnapshot(element);
  return {
    ...snapshot,
    id: 'snap-1',
    ...overrides,
  };
}

function elementNode(snapshot: ElementSnapshot): JSONContent {
  return { type: 'elementBlock', attrs: { blockId: snapshot.id, snapshot } };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('详细模式（normal）：路径 + 默认截断 HTML + 紧凑 CSS', () => {
  it('提取关键有效 CSS，输出单行紧凑规则且过滤默认值与换行', () => {
    const root = document.createElement('div');
    root.id = 'panel';
    root.setAttribute(
      'style',
      [
        'display:flex',
        'flex-direction:column',
        'gap:12px',
        'padding:16px',
        'margin:0px',
        'width:200px',
        'height:80px',
        'border:1px solid #ccc',
        'border-radius:8px',
        'background-color:#fff',
        'color:#333',
        'font-size:14px',
        'box-shadow:none',
        'opacity:1',
        'position:static',
      ].join('; '),
    );
    document.body.appendChild(root);

    const css = extractKeyStyles(root);
    expect(css).toContain('div#panel {');
    expect(css).toContain('display: flex;');
    expect(css).toContain('flex-direction: column;');
    expect(css).toContain('gap: 12px;');
    expect(css).toContain('padding-top: 16px;');
    expect(css).toContain('border: 1px solid #ccc;');
    expect(css).toContain('border-radius: 8px;');
    expect(css).toContain('font-size: 14px;');
    expect(css).toContain('color: #333;');

    // 默认/无意义值不应倾倒进 CSS
    expect(css).not.toContain('box-shadow');
    expect(css).not.toContain('opacity');
    expect(css).not.toContain('position: static');
    expect(css).not.toContain('margin-top');
    expect(css).not.toContain('font-weight');

    // CSS 必须单行紧凑，绝不能带换行或每个属性占一行
    expect(css).not.toMatch(/[\r\n]/);
    expect(css).toMatch(/^div#panel \{ .+; \}$/);
    expect(css).not.toMatch(/\s{2,}/);
  });

  it('边框按四边检查：四边一致输出 border 简写，否则逐边输出存在的边框', () => {
    const single = document.createElement('div');
    single.id = 'row';
    single.setAttribute('style', 'border-bottom: 1px solid #eee; padding: 4px');
    document.body.appendChild(single);
    const singleCss = extractKeyStyles(single);
    expect(singleCss).toContain('border-bottom: 1px solid #eee;');
    expect(singleCss).not.toContain('border: 1px');
    expect(singleCss).not.toContain('border-top');
    expect(singleCss).not.toContain('border-right');
    expect(singleCss).not.toContain('border-left');

    const all = document.createElement('div');
    all.id = 'box';
    all.setAttribute('style', 'border: 1px solid #ddd');
    document.body.appendChild(all);
    const allCss = extractKeyStyles(all);
    expect(allCss).toContain('border: 1px solid #ddd;');
    expect(allCss).not.toContain('border-top');
    expect(allCss).not.toContain('border-bottom');

    const mixed = document.createElement('div');
    mixed.id = 'mixed';
    mixed.setAttribute('style', 'border-top: 1px solid red; border-bottom: 2px dashed blue');
    document.body.appendChild(mixed);
    const mixedCss = extractKeyStyles(mixed);
    expect(mixedCss).toContain('border-top: 1px solid red;');
    expect(mixedCss).toContain('border-bottom: 2px dashed blue;');
    expect(mixedCss).not.toContain('border: ');
  });

  it('display 按常见标签 UA 默认值过滤，非默认布局值完整保留', () => {
    const plainSpan = document.createElement('span');
    plainSpan.id = 'plain';
    document.body.appendChild(plainSpan);
    expect(extractKeyStyles(plainSpan)).toBe('');

    const plainDiv = document.createElement('div');
    plainDiv.id = 'plain-div';
    document.body.appendChild(plainDiv);
    expect(extractKeyStyles(plainDiv)).not.toContain('display');

    const flexSpan = document.createElement('span');
    flexSpan.id = 'flex-span';
    flexSpan.setAttribute('style', 'display: flex; gap: 4px');
    document.body.appendChild(flexSpan);
    const flexCss = extractKeyStyles(flexSpan);
    expect(flexCss).toContain('display: flex;');
    expect(flexCss).toContain('gap: 4px;');

    const gridDiv = document.createElement('div');
    gridDiv.id = 'grid-div';
    gridDiv.setAttribute('style', 'display: grid');
    document.body.appendChild(gridDiv);
    expect(extractKeyStyles(gridDiv)).toContain('display: grid;');

    const hiddenDiv = document.createElement('div');
    hiddenDiv.id = 'hidden-div';
    hiddenDiv.setAttribute('style', 'display: none');
    document.body.appendChild(hiddenDiv);
    expect(extractKeyStyles(hiddenDiv)).toContain('display: none;');
  });

  it('详细模式输出页面路径 + 默认截断 HTML + 单行 CSS', () => {
    const root = makeDeepElement();
    const snapshot = snapshotFromElement(root);
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [elementNode(snapshot), { type: 'text', text: '把按钮改宽一点' }],
        },
      ],
    };

    const prompt = buildPromptText(doc, 'normal');
    const copyText = buildCopyText(prompt, '/a?tab=1', 'normal');

    expect(copyText.startsWith('页面路径: /a?tab=1\n\n')).toBe(true);
    expect(copyText).toContain('【元素 1】');
    expect(copyText).toContain('标签：div');
    expect(copyText).toContain('文本：主文本 第三层文本 直接子元素文本 兄弟节点');
    expect(copyText).toContain('HTML：\n');
    expect(copyText).toContain(snapshot.html);
    expect(copyText).toContain('CSS：');
    expect(copyText).toContain(snapshot.cssStyles!);
    expect(copyText).toContain('把按钮改宽一点');

    const css = copyText.split('CSS：')[1]?.split('\n')[0] ?? '';
    expect(css).toBe(snapshot.cssStyles);
    expect(css).not.toMatch(/[\r\n]/);
    expect(css).toMatch(/^div#a \{ .+; \}$/);
    expect(css).not.toMatch(/\s{2,}/);
  });

  it('详细模式 HTML 层级截断保持原有默认规则（最大 6 层并提示截断）', () => {
    const root = document.createElement('div');
    root.id = 'deep-root';
    root.setAttribute('style', 'padding: 8px');
    let current = root;
    for (let level = 0; level < 9; level += 1) {
      const next = document.createElement('div');
      next.id = `level-${level}`;
      current.appendChild(next);
      current = next;
    }
    document.body.appendChild(root);

    const snapshot = extractElementSnapshot(root);
    expect(snapshot.html).toContain('已截断');
    expect(snapshot.html).toContain('id="level-4"');
    expect(snapshot.html).not.toContain('id="level-8"');

    const formatted = formatElementSnapshot(snapshot, 1, 'normal');
    expect(formatted).toContain('HTML：');
    expect(formatted).toContain('已截断');
    expect(formatted).toContain('CSS：');
  });

  it('详细模式复制输出过滤框架噪音属性并保留语义、业务 data-* 与 SVG 属性', () => {
    const root = makeNoiseElement();
    const snapshot = snapshotFromElement(root);
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [elementNode(snapshot), { type: 'text', text: '参考这个卡片结构' }],
        },
      ],
    };

    const prompt = buildPromptText(doc, 'normal');
    const copyText = buildCopyText(prompt, '/card', 'normal');

    assertSemanticAttributesKept(snapshot.html);
    assertNoiseAttributesFiltered(snapshot.html);
    assertSemanticAttributesKept(copyText);
    assertNoiseAttributesFiltered(copyText);
    expect(copyText).toContain('参考这个卡片结构');
  });

  it('历史快照中的多余换行 CSS 在导出时也会被压成单行', () => {
    const legacy = {
      id: 'legacy',
      tagName: 'div',
      elementId: '',
      text: '旧元素',
      html: '<div id="legacy" class="x" style="color:red">旧元素</div>',
      cssStyles: 'div#legacy {\n  color: red;\n  display: flex;\n}\n',
      pageUrl: 'https://example.com/',
      pageTitle: 'test',
      timestamp: 1,
    } as ElementSnapshot;

    const formatted = formatElementSnapshot(legacy, 1, 'normal');
    const css = formatted.split('CSS：')[1] ?? '';
    expect(css).toBe('div#legacy { color: red; display: flex; }');
    expect(css).not.toMatch(/[\r\n]/);
    expect(normalizeCssText('a {\n\n color: red;\n}')).toBe('a { color: red; }');
  });
});

describe('简洁模式：DOM 树一层裁剪 + 标签闭合保障', () => {
  it('只保留所选元素及最多一层子元素，去除 CSS/内联 style/class 与深层标签', () => {
    const root = makeDeepElement();
    const snapshot = snapshotFromElement(root);
    const compact = snapshot.compactHtml!;

    expect(compact).toBe(
      '<div id="a" data-testid="root-card">主文本<div data-role="child"></div><p>兄弟节点</p></div>',
    );
    // 所有非 void 标签严格成对闭合
    assertBalancedHtml(compact);
    // 最多只出现两层 div（所选元素 + 一层子元素），第三层及更深层不再展开
    expect((compact.match(/<div\b/g) ?? []).length).toBe(2);
    expect((compact.match(/<\/div>/g) ?? []).length).toBe(2);
    expect(compact).not.toContain('<span');
    expect(compact).not.toContain('<img');
    expect(compact).not.toContain('<input');
    expect(compact).not.toContain('class=');
    expect(compact).not.toContain('style=');
    expect(compact).not.toMatch(/[\r\n]/);
    expect(compact).not.toMatch(/\s{2,}/);
  });

  it('简洁模式完整复制输出不含 CSS 区块、不含内联 style、无多余空行与换行', () => {
    const root = makeDeepElement();
    const snapshot = snapshotFromElement(root);
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            elementNode(snapshot),
            { type: 'text', text: '\n把卡片背景改成红色\n\n并加上圆角' },
          ],
        },
      ],
    };

    const prompt = buildPromptText(doc, 'compact');
    const copyText = buildCopyText(prompt, '/a?tab=1', 'compact');

    expect(copyText.startsWith('页面路径: /a?tab=1\n')).toBe(true);
    expect(copyText).not.toContain('页面路径: /a?tab=1\n\n');
    expect(copyText).not.toContain('CSS：');
    expect(copyText).not.toContain('style=');
    expect(copyText).not.toContain('class=');
    expect(copyText).not.toContain('\n\n');
    expect(copyText).not.toMatch(/\n\s*\n/);
    const htmlLine = copyText.split('\n').find((line) => line.startsWith('HTML：')) ?? '';
    expect(htmlLine).not.toContain('第三层文本');
    expect(htmlLine).not.toMatch(/<span\b/);
    expect(copyText).toContain('HTML：<div id="a" data-testid="root-card">');
    expect(copyText).toContain('把卡片背景改成红色');
    expect(copyText).toContain('并加上圆角');

    // 整段复制输出中的 HTML 行全部标签闭合
    assertBalancedHtmlLines(copyText);
    // 简洁模式模板里不应出现任何多余换行（每行都是实质内容）
    for (const line of copyText.split('\n')) {
      expect(line.trim().length).toBeGreaterThan(0);
      expect(line).not.toMatch(/\r/);
    }
  });

  it('简洁模式过滤框架噪音属性并保留语义、业务 data-* 与 SVG 大小写属性', () => {
    const root = makeNoiseElement();
    const snapshot = snapshotFromElement(root);
    const compact = snapshot.compactHtml ?? '';

    assertSemanticAttributesKept(compact);
    assertNoiseAttributesFiltered(compact);
    assertBalancedHtml(compact);

    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [elementNode(snapshot), { type: 'text', text: '按这个结构优化' }],
        },
      ],
    };
    const compactText = buildCopyText(buildPromptText(doc, 'compact'), '/card', 'compact');
    assertNoiseAttributesFiltered(compactText);
    expect(compactText).toContain('按这个结构优化');
    assertBalancedHtmlLines(compactText);
  });

  it('直接子元素中的 void 标签保持合法 HTML（img/input/br 无闭合标签）', () => {
    const root = document.createElement('div');
    root.id = 'form';
    root.innerHTML = [
      '<div class="field">',
      '  名字',
      '</div>',
      '<img src="/avatar.png" alt="头像" style="width:24px">',
      '<input type="text" name="name" value="张三" placeholder="请输入">',
      '<br>',
      '<hr>',
    ].join('\n');
    document.body.appendChild(root);

    const compact = extractCompactHtml(root);
    assertBalancedHtml(compact);
    expect(compact).toContain('<div id="form">');
    expect(compact).toContain('<div>名字</div>');
    expect(compact).toContain('<img src="/avatar.png" alt="头像">');
    expect(compact).toContain('<input type="text" name="name" value="张三" placeholder="请输入">');
    expect(compact).toContain('<br><hr>');
    expect(compact).not.toContain('</img>');
    expect(compact).not.toContain('</input>');
    expect(compact).not.toContain('</br>');
    expect(compact).not.toMatch(/[\r\n]/);
  });

  it('所选元素本身是 void 标签或只有直接文本时正常保留', () => {
    const image = document.createElement('img');
    image.id = 'logo';
    image.setAttribute('src', '/logo.png');
    image.setAttribute('alt', 'Logo');
    image.setAttribute('style', 'width:40px;height:40px');
    document.body.appendChild(image);
    expect(extractCompactHtml(image)).toBe('<img id="logo" src="/logo.png" alt="Logo">');
    assertBalancedHtml(extractCompactHtml(image));

    const paragraph = document.createElement('p');
    paragraph.id = 'tip';
    paragraph.innerHTML = '  第一行\n\n  第二行   文字  ';
    document.body.appendChild(paragraph);
    const compact = extractCompactHtml(paragraph);
    expect(compact).toBe('<p id="tip">第一行 第二行 文字</p>');
    assertBalancedHtml(compact);
  });

  it('历史快照无 compactHtml 时从 html 回退做 DOM 一层裁剪且清洗内联 style', () => {
    const legacy = {
      id: 'legacy-compact',
      tagName: 'div',
      elementId: 'wrap',
      text: '旧文本',
      html: [
        '<div id="wrap" class="outer" style="display:block">',
        '  <div class="level1" style="color:red">',
        '    <section><span>第三层</span></section>',
        '  </div>',
        '  <p>同级文本</p>',
        '</div>',
      ].join('\n'),
      cssStyles: 'div#wrap {\n  display: block;\n}',
      pageUrl: 'https://example.com/',
      pageTitle: 'legacy',
      timestamp: 1,
    } as ElementSnapshot;

    const formatted = formatElementSnapshot(legacy, 1, 'compact');
    expect(formatted).not.toContain('CSS：');
    expect(formatted).not.toContain('style=');
    expect(formatted).not.toContain('class=');
    expect(formatted).not.toContain('<section');
    expect(formatted).not.toContain('<span');
    expect(formatted).toContain('<div id="wrap"><div></div><p>同级文本</p></div>');
    const html = formatted.split('HTML：')[1]!;
    assertBalancedHtml(html);
    expect(html).not.toMatch(/[\r\n]/);
  });

  it('超过长度上限时按子树/文本粒度裁剪，绝不出现半截标签或半截实体', () => {
    const root = document.createElement('div');
    root.id = 'long';
    for (let i = 0; i < 100; i += 1) {
      const child = document.createElement('div');
      child.textContent = `项目-${i}`;
      root.appendChild(child);
    }
    document.body.appendChild(root);

    const compact = extractCompactHtml(root, { maxLength: 220 });
    assertBalancedHtml(compact);
    expect(compact.length).toBeLessThanOrEqual(220);
    expect(compact.startsWith('<div id="long">')).toBe(true);
    expect(compact.endsWith('</div>')).toBe(true);
    expect(compact).toContain('…');

    const ampRoot = document.createElement('div');
    ampRoot.id = 'amp';
    ampRoot.textContent = `${'A&B<C>'.repeat(80)}`;
    document.body.appendChild(ampRoot);
    const ampCompact = extractCompactHtml(ampRoot, { maxLength: 120 });
    assertBalancedHtml(ampCompact);
    expect(ampCompact.length).toBeLessThanOrEqual(120);
    // 不能切断 &amp; / &lt; 等转义实体
    expect(ampCompact).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#)/);
  });

  it('简洁模式输出字符数明显小于详细模式', () => {
    const root = makeDeepElement();
    // 增加更多深层内容，确保两种模式差异明显
    const deep = root.querySelector('.c')!;
    for (let i = 0; i < 5; i += 1) {
      const nested = document.createElement('div');
      nested.innerHTML = `<div><span>深层内容 ${i}</span></div>`;
      deep.appendChild(nested);
    }
    const snapshot = snapshotFromElement(root);
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [elementNode(snapshot), { type: 'text', text: '把卡片样式改成圆角阴影' }],
        },
      ],
    };

    const normal = buildCopyText(buildPromptText(doc, 'normal'), '/a', 'normal');
    const compact = buildCopyText(buildPromptText(doc, 'compact'), '/a', 'compact');

    expect(compact.length).toBeLessThan(normal.length);
    expect(compact.length).toBeLessThanOrEqual(Math.floor(normal.length * 0.6));
    expect(compact).not.toContain('CSS：');
    expect(normal).toContain('CSS：');
    assertBalancedHtmlLines(compact);
  });

  it('选中 <body> 时紧凑模式保留 body 根、兄弟节点与纯文本内容', () => {
    document.body.id = 'b';
    try {
      document.body.innerHTML =
        '<div class="x"><span>深层文本</span></div><p>说明段落</p>';
      const snapshot = extractElementSnapshot(document.body);
      expect(snapshot.compactHtml).toBe(
        '<body id="b"><div></div><p>说明段落</p></body>',
      );
      const formatted = formatElementSnapshot(snapshot, 1, 'compact');
      expect(formatted).toContain(
        'HTML：<body id="b"><div></div><p>说明段落</p></body>',
      );
      expect(formatted).not.toContain('（无内容）');
      assertBalancedHtml(formatted.split('HTML：')[1]!);

      document.body.innerHTML = '纯文本内容';
      const textSnapshot = extractElementSnapshot(document.body);
      expect(textSnapshot.compactHtml).toBe('<body id="b">纯文本内容</body>');
      const textFormatted = formatElementSnapshot(textSnapshot, 2, 'compact');
      expect(textFormatted).toContain('HTML：<body id="b">纯文本内容</body>');
      expect(textFormatted).not.toContain('（无内容）');
      assertBalancedHtml(textFormatted.split('HTML：')[1]!);
    } finally {
      document.body.removeAttribute('id');
    }
  });

  it('已有 compactHtml 直接复用（仅压缩换行），不再做二次 template 解析', () => {
    const root = makeDeepElement();
    const snapshot: ElementSnapshot = {
      ...snapshotFromElement(root),
      compactHtml: '<body id="b">\n  <div>…</div>\n  <p>说明段落</p>\n</body>',
    };
    const formatted = formatElementSnapshot(snapshot, 1, 'compact');
    const htmlLine = formatted.split('\n').find((line) => line.startsWith('HTML：')) ?? '';
    expect(htmlLine).toContain('<body id="b">');
    expect(htmlLine).toContain('<div>…</div>');
    expect(htmlLine).toContain('<p>说明段落</p>');
    expect(htmlLine).toContain('</body>');
    expect(htmlLine).not.toMatch(/[\r\n]/);
    expect(formatted).not.toContain('（无内容）');
  });

  it('逐行 trim 去除用户文字每行首尾无意义空白与空行', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '   第一行  \n\n\t 第二行\t ' }],
        },
      ],
    };
    expect(buildPromptText(doc, 'compact')).toBe('第一行\n第二行');
    expect(buildCopyText(buildPromptText(doc, 'compact'), '/trim', 'compact')).toBe(
      '页面路径: /trim\n第一行\n第二行',
    );
  });

  it('简洁模式保留 SVG 大小写敏感属性（viewBox / preserveAspectRatio）', () => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML =
      '<svg id="icon" viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" class="ico" style="display:block"><path d="M0 0" fill="none"/></svg>';
    const svg = wrapper.firstElementChild!;
    const compact = extractCompactHtml(svg);
    expect(compact).toContain('viewBox="0 0 24 24"');
    expect(compact).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(compact).not.toContain('viewbox=');
    expect(compact).not.toContain('preserveaspectratio=');
    expect(compact).not.toContain('class=');
    expect(compact).not.toContain('style=');
    assertBalancedHtml(compact);
  });

  it('简洁模式触发提示词最大长度保护时按完整元素块截断，不产生孤立标题且总长不超限', () => {
    const root = document.createElement('div');
    root.id = 'row';
    root.innerHTML = '<div><span>内容</span></div><p>说明</p>';
    document.body.appendChild(root);
    const base = extractElementSnapshot(root);

    const content: JSONContent[] = [];
    for (let i = 0; i < 1200; i += 1) {
      const snapshot: ElementSnapshot = {
        ...base,
        id: `snap-${i}`,
        html: base.html,
        compactHtml: base.compactHtml,
        cssStyles: base.cssStyles,
        text: `元素-${i}`,
      };
      content.push({
        type: 'paragraph',
        content: [elementNode(snapshot), { type: 'text', text: `修改第 ${i} 个元素` }],
      });
    }
    const doc: JSONContent = { type: 'doc', content };

    const compact = buildPromptText(doc, 'compact');
    expect(compact.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH);
    expect(compact).toContain('已截断');
    assertBalancedHtmlLines(compact);
    expect(compact).not.toMatch(/<div[^>]*$/m);

    const lines = compact.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      if (line.startsWith('【元素 ')) {
        expect(line).toMatch(/^【元素 \d+】标签：/);
        expect(lines[index + 1]?.startsWith('HTML：')).toBe(true);
      }
    }
    expect(compact).not.toMatch(/【元素 \d+】[^\n]*\n…（提示词过长，已截断）/);
  });

  it('单个超长用户文本块超出剩余预算时跳过文本，不破坏前后元素块且总长 <= MAX_PROMPT_LENGTH', () => {
    const root = document.createElement('div');
    root.id = 'first';
    root.innerHTML = '<div><span>深层</span></div><p>说明</p>';
    document.body.appendChild(root);
    const base = extractElementSnapshot(root);
    const hugeText = '超'.repeat(MAX_PROMPT_LENGTH + 2000);

    const makeDoc = (textFirst: boolean): JSONContent => {
      const firstSnapshot: ElementSnapshot = { ...base, id: 'first', text: '第一个元素' };
      const secondSnapshot: ElementSnapshot = { ...base, id: 'second', text: '第二个元素' };
      const textParagraph: JSONContent = {
        type: 'paragraph',
        content: [{ type: 'text', text: hugeText }],
      };
      if (textFirst) {
        return {
          type: 'doc',
          content: [textParagraph, { type: 'paragraph', content: [elementNode(firstSnapshot)] }],
        };
      }
      return {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [elementNode(firstSnapshot), { type: 'text', text: hugeText }],
          },
          { type: 'paragraph', content: [elementNode(secondSnapshot)] },
        ],
      };
    };

    const compactAfter = buildPromptText(makeDoc(false), 'compact');
    expect(compactAfter.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH);
    expect(compactAfter).toContain('【元素 1】标签：div 文本：第一个元素');
    expect(compactAfter).toContain('HTML：<div id="first"><div></div><p>说明</p></div>');
    expect(compactAfter).toContain('【元素 2】标签：div 文本：第二个元素');
    expect(compactAfter).toContain('HTML：<div id="first"><div></div><p>说明</p></div>');
    expect(compactAfter).toContain('已截断');
    expect(compactAfter).not.toContain('超超超');
    assertBalancedHtmlLines(compactAfter);

    const compactBefore = buildPromptText(makeDoc(true), 'compact');
    expect(compactBefore.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH);
    expect(compactBefore).toContain('【元素 1】标签：div 文本：第一个元素');
    expect(compactBefore).toContain('HTML：<div id="first"><div></div><p>说明</p></div>');
    expect(compactBefore).toContain('已截断');
    expect(compactBefore).not.toContain('超超超');
    assertBalancedHtmlLines(compactBefore);

    const lines = compactAfter.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      if ((lines[index] ?? '').startsWith('【元素 ')) {
        expect(lines[index + 1]?.startsWith('HTML：')).toBe(true);
      }
    }
  });
});

describe('compactifyHtml 基础安全性', () => {
  it('空字符串、空白或仅 CSS 资源节点返回空字符串，纯文本保留', () => {
    expect(compactifyHtml('')).toBe('');
    expect(compactifyHtml('   ')).toBe('');
    expect(compactifyHtml('hello')).toBe('hello');
    expect(compactifyHtml('<style>.x{color:red}</style>')).toBe('');
  });

  it('对包含 <body>/<html> 的回退 HTML 用 DOMParser 保留 body 与兄弟内容', () => {
    const bodyCompact = compactifyHtml(
      '<body id="b"><div><span>深层</span></div><p>说明段落</p></body>',
    );
    expect(bodyCompact).toBe('<body id="b"><div></div><p>说明段落</p></body>');
    assertBalancedHtml(bodyCompact);

    const textBodyCompact = compactifyHtml('<body id="b">纯文本内容</body>');
    expect(textBodyCompact).toBe('<body id="b">纯文本内容</body>');
    assertBalancedHtml(textBodyCompact);

    const fullHtml = compactifyHtml(
      '<html><head><style>.x{color:red}</style></head><body class="c" id="b"><p>内容</p></body></html>',
    );
    expect(fullHtml).toBe('<body id="b"><p>内容</p></body>');
    assertBalancedHtml(fullHtml);
  });

  it('多根节点片段序列化全部非跳过节点而不是只保留第一个根元素', () => {
    const compact = compactifyHtml(
      '<div id="x"><div><span>深层</span></div></div>\n<p>第二根</p><script>window.x=1</script><input type="text">',
    );
    expect(compact).toBe(
      '<div id="x"><div></div></div><p>第二根</p><input type="text">',
    );
    assertBalancedHtml(compact);
    expect(compactifyHtml('前置文本<span>行内</span>')).toBe(
      '前置文本<span>行内</span>',
    );
  });

  it('多层嵌套多兄弟节点输出始终标签平衡且无换行缩进', () => {
    const html = [
      '<div id="root">',
      '  <section class="a" data-x="1">',
      '    <div><span><b>太深</b></span></div>',
      '  </section>',
      '  <ul>',
      '    <li>一</li>',
      '    <li>二</li>',
      '  </ul>',
      '  <textarea>文本</textarea>',
      '</div>',
    ].join('\n');
    const compact = compactifyHtml(html);
    assertBalancedHtml(compact);
    expect(compact).toBe(
      '<div id="root"><section data-x="1"></section><ul></ul><textarea>文本</textarea></div>',
    );
    expect(compact).not.toMatch(/[\r\n]/);
    expect(compact).not.toContain('<div><span');
  });

  it('历史 HTML 回退紧凑化同样过滤框架噪音属性并保留业务 data-*', () => {
    const compact = compactifyHtml(
      '<div id="legacy" data-v-7ba5bd90 data-testid="legacy" class="x" style="color:red" onclick="x()"><span data-reactid=".1" data-role="label" aria-label="标签">内容</span></div>',
    );
    expect(compact).toBe(
      '<div id="legacy" data-testid="legacy"><span data-role="label" aria-label="标签">内容</span></div>',
    );
    assertNoiseAttributesFiltered(compact);
    assertBalancedHtml(compact);
  });

  it('详细模式使用的 extractElementHtml 仍保持原有默认截断结构', () => {
    const element = document.createElement('div');
    element.innerHTML = '<span>hello</span>';
    expect(extractElementHtml(element)).toBe('<div><span>hello</span></div>');
  });
});

describe('默认复制模式为简洁模式', () => {
  it('buildPromptText / buildCopyText / formatElementSnapshot 缺省模式都走简洁输出', () => {
    const snapshot: ElementSnapshot = {
      id: 'default-compact',
      tagName: 'div',
      elementId: 'card',
      text: '卡片文本',
      html: '<div id="card" class="card" style="color: red"><div><span>深层文本</span></div></div>',
      compactHtml: '<div id="card"><div></div></div>',
      cssStyles: 'div#card { display: flex; color: red; }',
      pageUrl: 'https://example.com/card',
      pageTitle: '卡片',
      timestamp: 1,
    };
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            elementNode(snapshot),
            { type: 'text', text: '\n\n改一下样式' },
          ],
        },
      ],
    };

    const prompt = buildPromptText(doc);
    expect(prompt).toBe(
      '【元素 1】标签：div 文本：卡片文本\nHTML：<div id="card"><div></div></div>\n改一下样式',
    );
    expect(prompt).not.toContain('CSS：');

    const copyText = buildCopyText(prompt, '/card');
    expect(copyText).toBe(`页面路径: /card\n${prompt}`);
    expect(copyText).not.toContain('\n\n');

    const formatted = formatElementSnapshot(snapshot, 1);
    expect(formatted).toContain('【元素 1】标签：div 文本：卡片文本');
    expect(formatted).toContain('HTML：<div id="card"><div></div></div>');
    expect(formatted).not.toContain('CSS：');
  });
});
