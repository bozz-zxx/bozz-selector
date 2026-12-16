import { afterEach, describe, expect, it } from 'vitest';
import {
  collectAreaCandidates,
  computeAutoScrollSpeed,
  dedupeInDocumentOrder,
  filterTopLevelElements,
  normalizeSelectionRect,
  rectContains,
  selectAreaElements,
  selectAreaElementsFromCandidates,
  type SelectionRect,
  type ViewportSize,
} from '../entrypoints/content/picker/area-selection';

const VIEWPORT: ViewportSize = { width: 1024, height: 768 };

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  const right = left + width;
  const bottom = top + height;
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({ left, top, right, bottom, width, height }),
  } as DOMRect;
}

function setRect(element: Element, left: number, top: number, width: number, height: number): void {
  const rect = makeRect(left, top, width, height);
  element.getBoundingClientRect = () => rect;
}

function rect(left: number, top: number, right: number, bottom: number): SelectionRect {
  return normalizeSelectionRect(left, top, right, bottom);
}

function ids(elements: Element[]): string[] {
  return elements.map((element) => element.id);
}

function select(selection: SelectionRect, scope: 'top-level' | 'all'): string[] {
  return ids(selectAreaElements(selection, scope, { doc: document, viewport: VIEWPORT }));
}

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
});

describe('矩形基础判定', () => {
  it('normalizeSelectionRect 对任意拖拽方向归一化', () => {
    expect(normalizeSelectionRect(200, 150, 50, 30)).toEqual({
      left: 50,
      top: 30,
      right: 200,
      bottom: 150,
    });
  });

  it('rectContains 仅在完整包裹时命中，并容忍 0.5px 亚像素误差', () => {
    const outer = rect(0, 0, 100, 100);
    expect(rectContains(outer, rect(0, 0, 100, 100))).toBe(true);
    expect(rectContains(outer, rect(0.4, 0.2, 99.8, 99.6))).toBe(true);
    expect(rectContains(outer, rect(0, 0, 99.5, 100))).toBe(true);
    // 任一边超出且超过容差都不算完整包含
    expect(rectContains(outer, rect(-1, 0, 100, 100))).toBe(false);
    expect(rectContains(outer, rect(0, 0, 100.6, 100))).toBe(false);
    // 仅部分相交不算包含
    expect(rectContains(outer, rect(50, 50, 150, 150))).toBe(false);
  });
});

describe('边缘自动滚动速度计算', () => {
  it('中间安全区为 0，靠近顶部/左侧为负，靠近底部/右侧为正，越靠边越快', () => {
    expect(computeAutoScrollSpeed(400, 768)).toBe(0);
    expect(computeAutoScrollSpeed(48, 768)).toBe(-4);
    expect(computeAutoScrollSpeed(24, 768)).toBe(-13);
    expect(computeAutoScrollSpeed(0, 768)).toBe(-22);
    expect(computeAutoScrollSpeed(-30, 768)).toBe(-22);
    expect(computeAutoScrollSpeed(720, 768)).toBe(4);
    expect(computeAutoScrollSpeed(744, 768)).toBe(13);
    expect(computeAutoScrollSpeed(768, 768)).toBe(22);
    expect(computeAutoScrollSpeed(900, 768)).toBe(22);
    // 横向使用同一函数，边界基于对应视口长度
    expect(computeAutoScrollSpeed(400, 1024)).toBe(0);
    expect(computeAutoScrollSpeed(10, 1024)).toBeLessThan(0);
    expect(computeAutoScrollSpeed(1014, 1024)).toBeGreaterThan(0);
  });
});

describe('框选命中与层级过滤', () => {
  function buildNestedDiv(): void {
    document.body.innerHTML = `
      <div id="card">
        <section id="section">
          <h2 id="title">标题</h2>
          <p id="desc"><span id="deep">深层文本</span></p>
          <button id="action">操作</button>
        </section>
      </div>
    `;
    setRect(document.getElementById('card')!, 100, 100, 300, 200);
    setRect(document.getElementById('section')!, 110, 110, 280, 180);
    setRect(document.getElementById('title')!, 120, 120, 240, 20);
    setRect(document.getElementById('desc')!, 120, 150, 240, 40);
    setRect(document.getElementById('deep')!, 130, 160, 100, 20);
    setRect(document.getElementById('action')!, 120, 210, 80, 32);
  }

  it('框选完整的多层级 div：默认 top-level 只返回最外层顶级父元素', () => {
    buildNestedDiv();
    expect(select(rect(95, 95, 405, 305), 'top-level')).toEqual(['card']);
  });

  it('同一选区在 all 策略下保留所有命中元素（含父子层级，按 DOM 顺序）', () => {
    buildNestedDiv();
    expect(select(rect(95, 95, 405, 305), 'all')).toEqual([
      'card',
      'section',
      'title',
      'desc',
      'deep',
      'action',
    ]);
  });

  it('框选多个并列卡片：top-level 只保留各自卡片，不保留其中的子孙', () => {
    document.body.innerHTML = `
      <div id="cards">
        <article id="a"><h3 id="a-title">A</h3><button id="a-btn">编辑</button></article>
        <article id="b"><h3 id="b-title">B</h3><button id="b-btn">编辑</button></article>
      </div>
    `;
    setRect(document.getElementById('cards')!, 50, 50, 800, 300);
    setRect(document.getElementById('a')!, 60, 60, 360, 240);
    setRect(document.getElementById('a-title')!, 80, 80, 200, 24);
    setRect(document.getElementById('a-btn')!, 80, 240, 80, 32);
    setRect(document.getElementById('b')!, 440, 60, 360, 240);
    setRect(document.getElementById('b-title')!, 460, 80, 200, 24);
    setRect(document.getElementById('b-btn')!, 460, 240, 80, 32);

    // 选区只完整包含两张卡片，不包含外层 #cards
    expect(select(rect(55, 55, 805, 305), 'top-level')).toEqual(['a', 'b']);
    expect(select(rect(55, 55, 805, 305), 'all')).toEqual([
      'a',
      'a-title',
      'a-btn',
      'b',
      'b-title',
      'b-btn',
    ]);
  });

  it('仅完整包含的元素命中：部分覆盖的父容器不被纳入，只返回被选区完整包含的子元素', () => {
    document.body.innerHTML = `
      <section id="panel">
        <button id="inside">按钮</button>
      </section>
    `;
    setRect(document.getElementById('panel')!, 0, 0, 500, 500);
    setRect(document.getElementById('inside')!, 100, 100, 100, 50);

    // 选区与 panel 相交但未完整包含 panel；inside 被完整包含
    expect(select(rect(50, 80, 450, 200), 'top-level')).toEqual(['inside']);
    expect(select(rect(50, 80, 450, 200), 'all')).toEqual(['inside']);
  });

  it('仅部分覆盖父容器且未完整包含任何子元素时不命中父容器', () => {
    document.body.innerHTML = `
      <section id="parent">
        <span id="child">文本</span>
      </section>
    `;
    setRect(document.getElementById('parent')!, 50, 50, 500, 300);
    setRect(document.getElementById('child')!, 80, 80, 100, 30);

    // 选区只覆盖父容器一部分，且未完整包住 child
    expect(select(rect(60, 60, 100, 100), 'top-level')).toEqual([]);
    expect(select(rect(60, 60, 100, 100), 'all')).toEqual([]);
  });

  it('只有部分相交或仅擦边的元素时不命中', () => {
    document.body.innerHTML = `
      <button id="left">左按钮</button>
      <button id="right">右按钮</button>
      <div id="box">单独元素</div>
    `;
    setRect(document.getElementById('left')!, 10, 10, 100, 40);
    setRect(document.getElementById('right')!, 120, 10, 100, 40);
    setRect(document.getElementById('box')!, 100, 100, 100, 100);

    // 选区横跨两个按钮，但两个按钮都不完全在选区内（也不再回退命中相交元素）
    expect(select(rect(60, 20, 180, 40), 'top-level')).toEqual([]);
    expect(select(rect(60, 20, 180, 40), 'all')).toEqual([]);

    // 仅擦边（选区右边界刚好贴住元素左边界）不命中
    expect(select(rect(0, 100, 100, 200), 'top-level')).toEqual([]);
    expect(select(rect(0, 100, 100, 200), 'all')).toEqual([]);
    // 少量重叠（仅覆盖元素左侧 2px）也不命中
    expect(select(rect(0, 100, 102, 200), 'top-level')).toEqual([]);
    expect(select(rect(0, 100, 102, 200), 'all')).toEqual([]);
    // 完整包裹后才命中
    expect(select(rect(99, 99, 201, 201), 'top-level')).toEqual(['box']);
    expect(select(rect(99, 99, 201, 201), 'all')).toEqual(['box']);
  });

  describe('父容器内精确框选子元素（Issue #26）', () => {
    it('场景 A：只覆盖父容器一部分且未完整包住块级子元素时不命中，完整包住子元素才命中', () => {
      document.body.innerHTML = `
        <div id="outer">
          <div id="card">
            <h2 id="heading">块级标题</h2>
            <p id="paragraph">块级段落</p>
            <button id="button">按钮</button>
          </div>
        </div>
      `;
      setRect(document.getElementById('outer')!, 50, 50, 600, 450);
      setRect(document.getElementById('card')!, 100, 100, 400, 300);
      // h2、p 横向铺满内容宽度；按钮在更下方未被选区触及
      setRect(document.getElementById('heading')!, 120, 120, 360, 30);
      setRect(document.getElementById('paragraph')!, 120, 160, 360, 40);
      setRect(document.getElementById('button')!, 120, 220, 80, 32);

      // 在 card 内部拖拽窄选区，横向只覆盖左侧文字区域，未完整包住 card/h2/p
      const partial = rect(130, 115, 250, 195);
      expect(select(partial, 'top-level')).toEqual([]);
      expect(select(partial, 'all')).toEqual([]);

      // 完整包住 heading 与 paragraph，但不包住 card
      const wrappedChildren = rect(120, 115, 480, 200);
      expect(select(wrappedChildren, 'top-level')).toEqual(['heading', 'paragraph']);
      expect(select(wrappedChildren, 'all')).toEqual(['heading', 'paragraph']);
    });

    it('场景 B：完整包含 inline 与全宽块级子元素时命中，仅擦边的 next 不命中', () => {
      document.body.innerHTML = `
        <div id="card">
          <span id="badge">徽章</span>
          <p id="paragraph">全宽段落</p>
          <p id="next">下一段</p>
        </div>
      `;
      setRect(document.getElementById('card')!, 100, 100, 400, 300);
      setRect(document.getElementById('badge')!, 130, 130, 60, 24);
      setRect(document.getElementById('paragraph')!, 120, 170, 360, 40);
      setRect(document.getElementById('next')!, 120, 250, 360, 40);

      // 完整包住 badge 与 paragraph，card 未完整包含；底部与 next 仅重叠 2px
      const wrapped = rect(120, 125, 500, 252);
      expect(select(wrapped, 'top-level')).toEqual(['badge', 'paragraph']);
      expect(select(wrapped, 'all')).toEqual(['badge', 'paragraph']);

      // 更窄的选区只完整包含 badge，不命中部分相交的 paragraph
      const badgeOnly = rect(130, 125, 250, 252);
      expect(select(badgeOnly, 'top-level')).toEqual(['badge']);
      expect(select(badgeOnly, 'all')).toEqual(['badge']);
    });

    it('场景 C：多层嵌套祖先容器内部仅部分相交子元素时不命中任何元素', () => {
      document.body.innerHTML = `
        <div id="section">
          <div id="card">
            <div id="row">
              <span id="span1">一</span>
              <span id="span2">二</span>
            </div>
          </div>
        </div>
      `;
      setRect(document.getElementById('section')!, 50, 50, 700, 500);
      setRect(document.getElementById('card')!, 100, 100, 500, 400);
      setRect(document.getElementById('row')!, 120, 120, 400, 100);
      setRect(document.getElementById('span1')!, 130, 140, 80, 30);
      setRect(document.getElementById('span2')!, 230, 140, 80, 30);

      // 选区在 row 内部，分别与两个 span 部分相交，但未完整包住任何一个
      const selection = rect(170, 145, 270, 165);
      expect(select(selection, 'top-level')).toEqual([]);
      expect(select(selection, 'all')).toEqual([]);
    });

    it('场景 D：完整包住子容器 row 但未包住外层 card 时按 scope 返回', () => {
      document.body.innerHTML = `
        <div id="section">
          <div id="card">
            <div id="row">
              <span id="span1">一</span>
              <span id="span2">二</span>
            </div>
          </div>
        </div>
      `;
      setRect(document.getElementById('section')!, 50, 50, 700, 500);
      setRect(document.getElementById('card')!, 100, 100, 500, 400);
      setRect(document.getElementById('row')!, 120, 120, 400, 100);
      setRect(document.getElementById('span1')!, 130, 140, 80, 30);
      setRect(document.getElementById('span2')!, 230, 140, 80, 30);

      const selection = rect(110, 110, 530, 230);
      expect(select(selection, 'top-level')).toEqual(['row']);
      expect(select(selection, 'all')).toEqual(['row', 'span1', 'span2']);
    });

    it('场景 E：完整包住整个 card 但未包住外层 section 时不包含 section', () => {
      document.body.innerHTML = `
        <div id="section">
          <div id="card">
            <div id="row">
              <span id="span1">一</span>
              <span id="span2">二</span>
            </div>
          </div>
        </div>
      `;
      setRect(document.getElementById('section')!, 50, 50, 700, 500);
      setRect(document.getElementById('card')!, 100, 100, 500, 400);
      setRect(document.getElementById('row')!, 120, 120, 400, 100);
      setRect(document.getElementById('span1')!, 130, 140, 80, 30);
      setRect(document.getElementById('span2')!, 230, 140, 80, 30);

      const selection = rect(90, 90, 610, 510);
      expect(select(selection, 'top-level')).toEqual(['card']);
      expect(select(selection, 'all')).toEqual(['card', 'row', 'span1', 'span2']);

      // 完整包住父容器 section 时，top-level 才返回 section
      const wrappedSection = rect(50, 50, 750, 550);
      expect(select(wrappedSection, 'top-level')).toEqual(['section']);
      expect(select(wrappedSection, 'all')).toEqual([
        'section',
        'card',
        'row',
        'span1',
        'span2',
      ]);
    });

    it('场景 F：选区落在叶元素或空白容器内部时不命中，完整包住后才命中', () => {
      document.body.innerHTML = `
        <div id="section">
          <div id="card">
            <p id="leaf">叶元素文本</p>
          </div>
        </div>
        <div id="outer">
          <div id="blank"></div>
        </div>
      `;
      setRect(document.getElementById('section')!, 50, 50, 700, 500);
      setRect(document.getElementById('card')!, 100, 100, 500, 300);
      setRect(document.getElementById('leaf')!, 120, 140, 200, 40);
      setRect(document.getElementById('outer')!, 50, 550, 400, 150);
      setRect(document.getElementById('blank')!, 100, 580, 200, 80);

      // 选区完全落在 leaf 内部，未完整包住 leaf（也不再回退命中叶元素）
      const insideLeaf = rect(140, 150, 240, 160);
      expect(select(insideLeaf, 'top-level')).toEqual([]);
      expect(select(insideLeaf, 'all')).toEqual([]);

      // 完整包住 leaf 时命中 leaf，不命中未完整包住的 card
      const wrappedLeaf = rect(110, 135, 330, 185);
      expect(select(wrappedLeaf, 'top-level')).toEqual(['leaf']);
      expect(select(wrappedLeaf, 'all')).toEqual(['leaf']);

      // 选区完全落在空白容器 blank 内部，未完整包住 blank
      const insideBlank = rect(120, 600, 140, 620);
      expect(select(insideBlank, 'top-level')).toEqual([]);
      expect(select(insideBlank, 'all')).toEqual([]);

      // 完整包住 blank 时只命中 blank，不命中未完整包住的外层 outer
      const wrappedBlank = rect(90, 570, 310, 670);
      expect(select(wrappedBlank, 'top-level')).toEqual(['blank']);
      expect(select(wrappedBlank, 'all')).toEqual(['blank']);
    });
  });

  describe('避免误选页面根容器', () => {
    it('不把包裹整页的 #app 与 main 当成顶级父元素，返回内部内容卡片', () => {
      document.body.innerHTML = `
        <div id="app">
          <main id="main">
            <article id="card-a"><h2 id="a-title">A</h2></article>
            <article id="card-b"><h2 id="b-title">B</h2></article>
          </main>
        </div>
      `;
      setRect(document.getElementById('app')!, 0, 0, 1024, 768);
      setRect(document.getElementById('main')!, 0, 0, 1024, 768);
      setRect(document.getElementById('card-a')!, 40, 100, 440, 300);
      setRect(document.getElementById('a-title')!, 60, 120, 200, 24);
      setRect(document.getElementById('card-b')!, 520, 100, 440, 300);
      setRect(document.getElementById('b-title')!, 540, 120, 200, 24);

      // 选区覆盖整个视口：如果不过滤根容器，top-level 会只剩 #app
      expect(select(rect(0, 0, 1024, 768), 'top-level')).toEqual(['card-a', 'card-b']);
      expect(select(rect(0, 0, 1024, 768), 'all')).toEqual([
        'card-a',
        'a-title',
        'card-b',
        'b-title',
      ]);
    });

    it('内容较短未铺满视口时，main 依然不会作为命中结果', () => {
      document.body.innerHTML = `
        <main id="main">
          <div id="card"><span id="text">内容</span></div>
        </main>
      `;
      // main 高度仅 300px，未达到视口 75%，但属于页面级语义容器
      setRect(document.getElementById('main')!, 0, 0, 1024, 300);
      setRect(document.getElementById('card')!, 100, 80, 400, 150);
      setRect(document.getElementById('text')!, 120, 100, 100, 20);

      expect(select(rect(90, 70, 510, 240), 'top-level')).toEqual(['card']);
      // 只在正文内拖拽空白区域（没有任何完全包含的子元素）时，严格包裹也不会命中 main
      expect(select(rect(900, 260, 1000, 290), 'top-level')).toEqual([]);
      expect(select(rect(900, 260, 1000, 290), 'all')).toEqual([]);
    });

    it('应用根容器内部铺满视口的布局壳同样被排除，不会吃掉内部区块', () => {
      document.body.innerHTML = `
        <div id="app">
          <div id="shell">
            <section id="content"><div id="block-a">A</div><div id="block-b">B</div></section>
          </div>
        </div>
      `;
      setRect(document.getElementById('app')!, 0, 0, 1024, 768);
      setRect(document.getElementById('shell')!, 0, 0, 1024, 768);
      setRect(document.getElementById('content')!, 60, 60, 900, 600);
      setRect(document.getElementById('block-a')!, 80, 80, 300, 200);
      setRect(document.getElementById('block-b')!, 80, 320, 300, 200);

      // content 宽 900 < 视口 90%（921.6），是正常内容容器：top-level 保留 content，
      // 而不是外壳 #app / #shell；all 策略保留其内所有命中元素
      expect(select(rect(0, 0, 1024, 768), 'top-level')).toEqual(['content']);
      expect(select(rect(0, 0, 1024, 768), 'all')).toEqual([
        'content',
        'block-a',
        'block-b',
      ]);
    });

    it('body 的直接子元素铺满视口时视为页面根容器', () => {
      document.body.innerHTML = `
        <div id="wrapper">
          <div id="left">左栏</div>
          <div id="right">右栏</div>
        </div>
      `;
      setRect(document.getElementById('wrapper')!, 0, 0, 1024, 768);
      setRect(document.getElementById('left')!, 0, 0, 500, 768);
      setRect(document.getElementById('right')!, 520, 0, 500, 768);

      expect(select(rect(0, 0, 1024, 768), 'top-level')).toEqual(['left', 'right']);
    });
  });

  describe('忽略无效元素', () => {
    it('忽略 html/body/script/style/meta/link/noscript 与不可见、零尺寸、插件覆盖层元素', () => {
      document.head.innerHTML = '<meta name="description" content="x" /><link rel="stylesheet" />';
      document.body.innerHTML = `
        <div id="visible">可见</div>
        <div id="display-none" style="display: none">隐藏</div>
        <div id="visibility-hidden" style="visibility: hidden">隐藏</div>
        <div id="zero-size">零尺寸</div>
        <script id="script"></script>
        <style id="style"></style>
        <noscript id="noscript"></noscript>
        <div id="plugin-highlight" data-vpb-highlight="box"></div>
        <div id="plugin-selected" data-vpb-selected="box"></div>
        <div id="plugin-area-box" data-vpb-area-box="box"></div>
        <div id="plugin-area-preview" data-vpb-area-preview="box"></div>
        <div id="shadow-host"></div>
        <div id="inside-shadow-host"></div>
      `;
      // 所有元素都铺在选区内
      setRect(document.body, 0, 0, 1024, 768);
      setRect(document.documentElement, 0, 0, 1024, 768);
      for (const element of Array.from(document.body.querySelectorAll('*'))) {
        if (element.id === 'zero-size') {
          setRect(element, 50, 50, 0, 0);
        } else if (element.id === 'visibility-hidden') {
          setRect(element, 50, 50, 100, 100);
        } else {
          setRect(element, 50, 50, 100, 100);
        }
      }

      const shadowHost = document.getElementById('shadow-host')!;
      const candidates = collectAreaCandidates({
        doc: document,
        viewport: VIEWPORT,
        pluginRoot: shadowHost,
      });
      const candidateIds = ids(candidates.map((candidate) => candidate.element));
      expect(candidateIds).toContain('visible');
      expect(candidateIds).not.toContain('display-none');
      expect(candidateIds).not.toContain('visibility-hidden');
      expect(candidateIds).not.toContain('zero-size');
      expect(candidateIds).not.toContain('script');
      expect(candidateIds).not.toContain('style');
      expect(candidateIds).not.toContain('noscript');
      expect(candidateIds).not.toContain('plugin-highlight');
      expect(candidateIds).not.toContain('plugin-selected');
      expect(candidateIds).not.toContain('plugin-area-box');
      expect(candidateIds).not.toContain('plugin-area-preview');
      expect(candidateIds).not.toContain('shadow-host');
      // 普通元素不受影响
      expect(candidateIds).not.toContain('body');
    });
  });

  it('scrollOffset 将候选矩形平移为文档坐标，跨滚屏仍能选中已滚出视口上方的元素', () => {
    document.body.innerHTML = `
      <article id="above">上方卡片</article>
      <article id="current">当前卡片</article>
    `;
    // 页面已向下滚动 800px：above 的真实视口 top 为负（已滚出视口上方）
    setRect(document.getElementById('above')!, 100, -300, 300, 200);
    setRect(document.getElementById('current')!, 100, 100, 300, 100);

    const candidates = collectAreaCandidates({
      doc: document,
      viewport: VIEWPORT,
      scrollOffset: { x: 0, y: 800 },
    });
    const above = candidates.find((candidate) => candidate.element.id === 'above');
    expect(above?.rect).toEqual({ left: 100, top: 500, right: 400, bottom: 700 });
    // 视口尺寸判定不受坐标平移影响：普通卡片仍被保留
    expect(ids(candidates.map((candidate) => candidate.element))).toEqual(['above', 'current']);

    // 文档坐标选区涵盖滚出视口上方的 above 与当前视口内的 current
    const selection = rect(50, 450, 450, 1050);
    expect(
      ids(selectAreaElementsFromCandidates(candidates, selection, 'top-level')),
    ).toEqual(['above', 'current']);
  });

  it('filterTopLevelElements 与 dedupeInDocumentOrder 去重并保持 DOM 顺序', () => {
    document.body.innerHTML = `
      <div id="outer"><div id="inner"><span id="deep">x</span></div></div>
      <div id="sibling">y</div>
    `;
    const outer = document.getElementById('outer')!;
    const inner = document.getElementById('inner')!;
    const deep = document.getElementById('deep')!;
    const sibling = document.getElementById('sibling')!;

    expect(filterTopLevelElements([deep, sibling, inner, outer, sibling])).toEqual([
      outer,
      sibling,
    ]);
    expect(dedupeInDocumentOrder([sibling, deep, sibling])).toEqual([deep, sibling]);
  });

  it('selectAreaElementsFromCandidates 处理空候选与空命中', () => {
    expect(selectAreaElementsFromCandidates([], rect(0, 0, 100, 100), 'top-level')).toEqual([]);
    document.body.innerHTML = '<div id="box">x</div>';
    setRect(document.getElementById('box')!, 500, 500, 100, 100);
    expect(select(rect(0, 0, 100, 100), 'top-level')).toEqual([]);
  });
});
