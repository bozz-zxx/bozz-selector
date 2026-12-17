import { afterEach, describe, expect, it, vi } from 'vitest';
import { AreaPicker } from '../entrypoints/content/picker/area-picker';
import type { AreaSelectScope } from '../core/types';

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

function createPicker(overrides: Partial<ConstructorParameters<typeof AreaPicker>[0]> = {}) {
  const onSelect = vi.fn();
  const onCancel = vi.fn();
  const picker = new AreaPicker({
    getPluginRoot: () => null,
    onSelect,
    onCancel,
    ...overrides,
  });
  return { picker, onSelect, onCancel };
}

function mouse(
  target: EventTarget,
  type: string,
  init: { clientX?: number; clientY?: number; button?: number } = {},
): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  });
  target.dispatchEvent(event);
  return event;
}

function pointer(
  target: EventTarget,
  type: string,
  init: { clientX?: number; clientY?: number; button?: number; pointerType?: string } = {},
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
    pointerType: init.pointerType ?? 'mouse',
  });
  target.dispatchEvent(event);
  return event;
}

function buildCard(): HTMLElement {
  document.body.innerHTML = `
    <div id="card">
      <h2 id="title">卡片标题</h2>
      <button id="action">操作</button>
    </div>
  `;
  const card = document.getElementById('card')!;
  setRect(card, 100, 100, 300, 200);
  setRect(document.getElementById('title')!, 120, 120, 160, 24);
  setRect(document.getElementById('action')!, 120, 200, 80, 32);
  return card;
}

function drag(
  from: { x: number; y: number },
  to: { x: number; y: number },
  target: Element = document.body,
): void {
  mouse(target, 'mousedown', { clientX: from.x, clientY: from.y });
  mouse(document, 'mousemove', { clientX: to.x, clientY: to.y });
  mouse(document, 'mouseup', { clientX: to.x, clientY: to.y });
}

/** 模拟随滚动变化的文档矩形：getBoundingClientRect 返回相对当前视口的坐标 */
function setDocumentRect(
  element: Element,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  element.getBoundingClientRect = () =>
    makeRect(left - window.scrollX, top - window.scrollY, width, height);
}

function setScrollable(options: { height?: number; width?: number }): void {
  if (options.height !== undefined) {
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: options.height,
    });
  }
  if (options.width !== undefined) {
    Object.defineProperty(document.documentElement, 'scrollWidth', {
      configurable: true,
      value: options.width,
    });
  }
}

function mockAnimationFrames() {
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextId;
    nextId += 1;
    frames.set(id, callback);
    return id;
  });
  const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
  return {
    rafSpy,
    cafSpy,
    pending: () => frames.size,
    flush: () => {
      const callbacks = Array.from(frames.values());
      frames.clear();
      for (const callback of callbacks) callback(16);
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.removeProperty('cursor');
  window.scrollTo(0, 0);
  const docElement = document.documentElement as unknown as Record<string, unknown>;
  delete docElement.scrollHeight;
  delete docElement.scrollWidth;
  vi.restoreAllMocks();
});

describe('AreaPicker 生命周期与光标', () => {
  it('start / stop 成对增删监听，并设置与恢复 crosshair 光标', () => {
    const addDocSpy = vi.spyOn(document, 'addEventListener');
    const removeDocSpy = vi.spyOn(document, 'removeEventListener');
    const addWinSpy = vi.spyOn(window, 'addEventListener');
    const removeWinSpy = vi.spyOn(window, 'removeEventListener');
    const picker = createPicker().picker;
    try {
      picker.start();
      expect(picker.isActive).toBe(true);
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('crosshair');
      const docAdded = addDocSpy.mock.calls.length;
      const winAdded = addWinSpy.mock.calls.length;
      const pointerEvents = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
      expect(addDocSpy.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(pointerEvents),
      );

      picker.stop();
      expect(picker.isActive).toBe(false);
      expect(removeDocSpy.mock.calls.length).toBe(docAdded);
      expect(removeWinSpy.mock.calls.length).toBe(winAdded);
      expect(removeDocSpy.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(pointerEvents),
      );
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('');

      picker.stop();
      expect(removeDocSpy.mock.calls.length).toBe(docAdded);
    } finally {
      picker.destroy();
      addDocSpy.mockRestore();
      removeDocSpy.mockRestore();
      addWinSpy.mockRestore();
      removeWinSpy.mockRestore();
    }
  });
});

describe('AreaPicker 拖拽框选交互', () => {
  it('按住左键拖拽显示选框与实时预览，松手后回调命中的顶级父元素并拦截后续点击', () => {
    const card = buildCard();
    const { picker, onSelect } = createPicker();
    try {
      picker.start();
      const down = mouse(document.body, 'mousedown', { clientX: 50, clientY: 50 });
      expect(down.defaultPrevented).toBe(true);

      mouse(document, 'mousemove', { clientX: 450, clientY: 350 });

      const box = document.querySelector<HTMLElement>('[data-vpb-area-box="box"]');
      expect(box).not.toBeNull();
      expect(box?.style.display).toBe('block');
      const label = document.querySelector<HTMLElement>('[data-vpb-area-box="label"]');
      expect(label?.textContent).toBe('1 个元素');
      const previews = Array.from(
        document.querySelectorAll<HTMLElement>('[data-vpb-area-preview="box"]'),
      ).filter((element) => element.style.display === 'block');
      expect(previews).toHaveLength(1);

      const up = mouse(document, 'mouseup', { clientX: 450, clientY: 350 });
      expect(up.defaultPrevented).toBe(true);
      expect(onSelect).toHaveBeenCalledTimes(1);
      const [elements, selectionRect] = onSelect.mock.calls[0] as [Element[], { left: number; top: number; right: number; bottom: number }];
      expect(elements).toEqual([card]);
      expect(selectionRect).toMatchObject({ left: 50, top: 50, right: 450, bottom: 350 });
      expect(picker.isActive).toBe(true);

      // 选框与预览在松手后隐藏
      expect(document.querySelector<HTMLElement>('[data-vpb-area-box="box"]')?.style.display).toBe('none');
      const visiblePreviews = Array.from(
        document.querySelectorAll<HTMLElement>('[data-vpb-area-preview="box"]'),
      ).filter((element) => element.style.display === 'block');
      expect(visiblePreviews).toHaveLength(0);

      // 松手后紧随的 click 被拦截，避免误触链接/按钮
      const clickEvent = mouse(card, 'click');
      expect(clickEvent.defaultPrevented).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('位移小于 4px 的轻点视为误触，不回调 onSelect，也不触发页面点击', () => {
    buildCard();
    const { picker, onSelect } = createPicker();
    try {
      picker.start();
      mouse(document.body, 'mousedown', { clientX: 150, clientY: 150 });
      mouse(document, 'mousemove', { clientX: 152, clientY: 152 });
      const box = document.querySelector<HTMLElement>('[data-vpb-area-box="box"]');
      expect(box?.style.display ?? 'none').not.toBe('block');
      mouse(document, 'mouseup', { clientX: 152, clientY: 152 });

      expect(onSelect).not.toHaveBeenCalled();
      const clickEvent = mouse(document.getElementById('action')!, 'click');
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('通过 getScope 实时切换为包含所有元素，并过滤已选元素', () => {
    buildCard();
    let scope: AreaSelectScope = 'all';
    const selected = new Set<Element>([document.getElementById('title')!]);
    const { picker, onSelect } = createPicker({
      getScope: () => scope,
      isElementSelected: (element) => selected.has(element),
    });
    try {
      picker.start();
      drag({ x: 50, y: 50 }, { x: 450, y: 350 });
      expect(onSelect).toHaveBeenCalledTimes(1);
      const [elements] = onSelect.mock.calls[0] as [Element[]];
      expect(elements.map((element) => element.id)).toEqual(['card', 'action']);

      // 切回默认策略：只返回顶级父元素（已选元素被完整排除，不会暴露其子元素）
      onSelect.mockClear();
      scope = 'top-level';
      drag({ x: 50, y: 50 }, { x: 450, y: 350 });
      const [topElements] = onSelect.mock.calls[0] as [Element[]];
      expect(topElements.map((element) => element.id)).toEqual(['card']);
    } finally {
      picker.destroy();
    }
  });

  it('全部命中元素都已选时回调空数组（由控制器给出轻量提示）', () => {
    const card = buildCard();
    const { picker, onSelect } = createPicker({
      isElementSelected: (element) => element === card,
    });
    try {
      picker.start();
      drag({ x: 50, y: 50 }, { x: 450, y: 350 });
      const [elements] = onSelect.mock.calls[0] as [Element[]];
      expect(elements).toEqual([]);
    } finally {
      picker.destroy();
    }
  });

  it('忽略插件自身 Shadow Host 内的鼠标事件，不开始框选也不拦截其点击', () => {
    buildCard();
    const host = document.createElement('div');
    document.body.appendChild(host);
    setRect(host, 500, 100, 200, 100);
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('button');
    shadow.appendChild(inner);

    const { picker, onSelect } = createPicker({ getPluginRoot: () => host });
    try {
      picker.start();
      const down = mouse(inner, 'mousedown', { clientX: 550, clientY: 150 });
      expect(down.defaultPrevented).toBe(false);
      mouse(document, 'mousemove', { clientX: 650, clientY: 250 });
      mouse(document, 'mouseup', { clientX: 650, clientY: 250 });
      expect(onSelect).not.toHaveBeenCalled();

      const click = mouse(inner, 'click');
      expect(click.defaultPrevented).toBe(false);
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('拖拽到底部边缘时启动自动滚动，滚动后选区随文档坐标扩大，松手停止循环', () => {
    const card = buildCard();
    setScrollable({ height: 3000 });
    const frames = mockAnimationFrames();
    const scrollBySpy = vi.spyOn(window, 'scrollBy');
    const { picker, onSelect } = createPicker();
    try {
      picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 50 });
      mouse(document, 'mousemove', { clientX: 450, clientY: 760 });
      expect(picker.isDragging).toBe(true);
      expect(frames.rafSpy).toHaveBeenCalledTimes(1);
      expect(frames.pending()).toBe(1);

      frames.flush();
      // 760 位于底部边缘内（768 - 48 = 720），越靠近底边速度越快
      expect(scrollBySpy).toHaveBeenCalledWith(0, 19);
      expect(window.scrollY).toBe(19);

      // 滚动后立即刷新选框：文档选区底部 = 760 + 19，视口内紧贴底边 760
      const box = document.querySelector<HTMLElement>('[data-vpb-area-box="box"]');
      expect(box?.style.top).toBe('31px');
      expect(box?.style.height).toBe('729px');
      expect(document.querySelector<HTMLElement>('[data-vpb-area-box="label"]')?.textContent).toBe(
        '1 个元素',
      );
      // 仍处于边缘，继续排下一帧
      expect(frames.pending()).toBe(1);

      mouse(document, 'mouseup', { clientX: 450, clientY: 760 });
      expect(frames.cafSpy).toHaveBeenCalled();
      expect(frames.pending()).toBe(0);
      expect(onSelect).toHaveBeenCalledTimes(1);
      const [elements, selectionRect] = onSelect.mock.calls[0] as [
        Element[],
        { left: number; top: number; right: number; bottom: number },
      ];
      expect(elements).toEqual([card]);
      // 锚定矩形换算回视口坐标
      expect(selectionRect).toMatchObject({ left: 50, top: 31, right: 450, bottom: 760 });
    } finally {
      picker.destroy();
      scrollBySpy.mockRestore();
      frames.rafSpy.mockRestore();
      frames.cafSpy.mockRestore();
    }
  });

  it('拖拽期间页面滚动不取消拖拽，文档坐标选区扩大并跨滚屏选中滚出视口上方的元素', () => {
    document.body.innerHTML = `
      <article id="above">顶部卡片</article>
      <article id="below">底部卡片</article>
    `;
    const above = document.getElementById('above')!;
    const below = document.getElementById('below')!;
    setDocumentRect(above, 100, 100, 200, 100);
    setDocumentRect(below, 100, 900, 200, 100);
    setScrollable({ height: 3000 });
    const { picker, onSelect } = createPicker();
    try {
      picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 50 });
      mouse(document, 'mousemove', { clientX: 450, clientY: 150 });
      expect(picker.isDragging).toBe(true);

      // 拖拽中页面滚下 500px：above 已滚出视口上方，但拖拽不能被取消
      window.scrollBy(0, 500);
      window.dispatchEvent(new Event('scroll'));
      expect(picker.isDragging).toBe(true);

      const box = document.querySelector<HTMLElement>('[data-vpb-area-box="box"]');
      expect(box?.style.display).toBe('block');
      // 文档选区 50..650 减去 scrollY 500 并夹紧到视口：0..150
      expect(box?.style.top).toBe('0px');
      expect(box?.style.height).toBe('150px');
      expect(document.querySelector<HTMLElement>('[data-vpb-area-box="label"]')?.textContent).toBe(
        '1 个元素',
      );
      // 已滚出视口上方的预览框跳过渲染
      const visiblePreviews = Array.from(
        document.querySelectorAll<HTMLElement>('[data-vpb-area-preview="box"]'),
      ).filter((element) => element.style.display === 'block');
      expect(visiblePreviews).toHaveLength(0);

      mouse(document, 'mouseup', { clientX: 450, clientY: 150 });
      expect(onSelect).toHaveBeenCalledTimes(1);
      const [elements, selectionRect] = onSelect.mock.calls[0] as [
        Element[],
        { left: number; top: number; right: number; bottom: number },
      ];
      expect(elements.map((element) => element.id)).toEqual(['above']);
      expect(selectionRect).toMatchObject({ left: 50, top: 0, right: 450, bottom: 150 });
    } finally {
      picker.destroy();
    }
  });

  it('鼠标移入安全区、按 Esc 或窗口失焦会取消自动滚动帧', () => {
    buildCard();
    setScrollable({ height: 3000 });
    const frames = mockAnimationFrames();
    const scrollBySpy = vi.spyOn(window, 'scrollBy');
    const { picker, onCancel } = createPicker();
    try {
      picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 50 });
      mouse(document, 'mousemove', { clientX: 450, clientY: 760 });
      expect(frames.pending()).toBe(1);

      // 移回中间安全区：取消已排队的帧
      mouse(document, 'mousemove', { clientX: 450, clientY: 400 });
      expect(frames.cafSpy).toHaveBeenCalled();
      expect(frames.pending()).toBe(0);

      // 靠近顶部边缘：向上滚动（负值）
      window.scrollTo(0, 500);
      mouse(document, 'mousemove', { clientX: 450, clientY: 10 });
      expect(frames.pending()).toBe(1);
      frames.flush();
      expect(scrollBySpy).toHaveBeenCalledWith(0, -18);
      expect(window.scrollY).toBe(482);
      expect(frames.pending()).toBe(1);

      // Esc 取消拖拽并清理自动滚动循环
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(frames.cafSpy).toHaveBeenCalled();
      expect(frames.pending()).toBe(0);
      expect(picker.isActive).toBe(false);
      expect(onCancel).toHaveBeenCalledTimes(1);
    } finally {
      picker.destroy();
      scrollBySpy.mockRestore();
      frames.rafSpy.mockRestore();
      frames.cafSpy.mockRestore();
    }

    // 窗口失焦同样取消拖拽与自动滚动
    const second = createPicker();
    const secondFrames = mockAnimationFrames();
    try {
      second.picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 50 });
      mouse(document, 'mousemove', { clientX: 450, clientY: 760 });
      expect(secondFrames.pending()).toBe(1);
      window.dispatchEvent(new Event('blur'));
      expect(secondFrames.cafSpy).toHaveBeenCalled();
      expect(secondFrames.pending()).toBe(0);
      expect(second.picker.isDragging).toBe(false);
    } finally {
      second.picker.destroy();
      secondFrames.rafSpy.mockRestore();
      secondFrames.cafSpy.mockRestore();
    }
  });

  it('页面可横向滚动时靠近右边缘触发横向自动滚动，不可滚动时忽略横向速度', () => {
    buildCard();
    setScrollable({ height: 3000, width: 3000 });
    const frames = mockAnimationFrames();
    const scrollBySpy = vi.spyOn(window, 'scrollBy');
    const { picker } = createPicker();
    try {
      picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 100 });
      mouse(document, 'mousemove', { clientX: 1020, clientY: 100 });
      expect(frames.pending()).toBe(1);
      frames.flush();
      // 1020 位于右侧边缘（1024 - 48 = 976）：(1020 - 976) / 48 => 4 + 16.5 => 21
      expect(scrollBySpy).toHaveBeenCalledWith(21, 0);
    } finally {
      picker.destroy();
      scrollBySpy.mockRestore();
      frames.rafSpy.mockRestore();
      frames.cafSpy.mockRestore();
    }

    window.scrollTo(0, 0);
    setScrollable({ height: 3000, width: 1024 });
    const noHorizontal = mockAnimationFrames();
    const noHorizontalScrollBy = vi.spyOn(window, 'scrollBy');
    const second = createPicker();
    try {
      // 横向不可滚动（scrollWidth 未超过视口宽度），即使靠近右边缘也不横向滚动
      second.picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 100 });
      mouse(document, 'mousemove', { clientX: 1020, clientY: 400 });
      expect(noHorizontal.pending()).toBe(0);
      expect(noHorizontalScrollBy).not.toHaveBeenCalled();
    } finally {
      second.picker.destroy();
      noHorizontalScrollBy.mockRestore();
      noHorizontal.rafSpy.mockRestore();
      noHorizontal.cafSpy.mockRestore();
    }
  });

  it('可从 disabled button 上 pointerdown 开始拖拽，pointermove 更新选区，pointerup 完成 onSelect', () => {
    document.body.innerHTML = `
      <div id="card">
        <h2 id="title">卡片标题</h2>
        <button id="disabled-action" disabled>禁用操作</button>
      </div>
    `;
    const card = document.getElementById('card')!;
    const disabledButton = document.getElementById('disabled-action')!;
    setRect(card, 100, 100, 300, 200);
    setRect(document.getElementById('title')!, 120, 120, 160, 24);
    setRect(disabledButton, 120, 200, 80, 32);
    const { picker, onSelect } = createPicker({ getScope: () => 'all' });
    try {
      picker.start();
      const down = pointer(disabledButton, 'pointerdown', { clientX: 50, clientY: 50 });
      expect(down.defaultPrevented).toBe(true);
      expect(picker.isDragging).toBe(true);

      const move = pointer(document, 'pointermove', { clientX: 450, clientY: 350 });
      expect(move.defaultPrevented).toBe(true);
      const box = document.querySelector<HTMLElement>('[data-vpb-area-box="box"]');
      expect(box?.style.display).toBe('block');
      expect(document.querySelector<HTMLElement>('[data-vpb-area-box="label"]')?.textContent).toBe(
        '3 个元素',
      );

      const up = pointer(document, 'pointerup', { clientX: 450, clientY: 350 });
      expect(up.defaultPrevented).toBe(true);
      expect(onSelect).toHaveBeenCalledTimes(1);
      const [elements, selectionRect] = onSelect.mock.calls[0] as [
        Element[],
        { left: number; top: number; right: number; bottom: number },
      ];
      expect(elements.map((element) => element.id)).toEqual(['card', 'title', 'disabled-action']);
      expect(selectionRect).toMatchObject({ left: 50, top: 50, right: 450, bottom: 350 });
      expect(picker.isDragging).toBe(false);
      expect(picker.isActive).toBe(true);

      // 松手后紧随的 click 被拦截
      const clickEvent = mouse(card, 'click');
      expect(clickEvent.defaultPrevented).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('pointer 与 mouse 混合序列不重复启动拖拽、不重复回调 onSelect 并拦截兼容 mouseup/click', () => {
    const card = buildCard();
    const { picker, onSelect } = createPicker();
    try {
      picker.start();
      const down = pointer(document.body, 'pointerdown', { clientX: 50, clientY: 50 });
      expect(down.defaultPrevented).toBe(true);
      const mouseDown = mouse(document.body, 'mousedown', { clientX: 20, clientY: 20 });
      expect(mouseDown.defaultPrevented).toBe(true);
      expect(picker.isDragging).toBe(true);

      pointer(document, 'pointermove', { clientX: 450, clientY: 350 });
      mouse(document, 'mousemove', { clientX: 450, clientY: 350 });
      const up = pointer(document, 'pointerup', { clientX: 450, clientY: 350 });
      expect(up.defaultPrevented).toBe(true);
      const mouseUp = mouse(document, 'mouseup', { clientX: 450, clientY: 350 });
      expect(mouseUp.defaultPrevented).toBe(true);

      expect(onSelect).toHaveBeenCalledTimes(1);
      const [elements, selectionRect] = onSelect.mock.calls[0] as [
        Element[],
        { left: number; top: number; right: number; bottom: number },
      ];
      expect(elements).toEqual([card]);
      // mousedown 未重新启动拖拽，起点仍为 pointerdown 坐标
      expect(selectionRect).toMatchObject({ left: 50, top: 50, right: 450, bottom: 350 });
      expect(picker.isDragging).toBe(false);
      expect(picker.isActive).toBe(true);

      const clickEvent = mouse(card, 'click');
      expect(clickEvent.defaultPrevented).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('pointercancel 取消当前拖拽，不回调 onSelect 并隐藏选框', () => {
    buildCard();
    const { picker, onSelect } = createPicker();
    try {
      picker.start();
      pointer(document.body, 'pointerdown', { clientX: 50, clientY: 50 });
      pointer(document, 'pointermove', { clientX: 450, clientY: 350 });
      expect(picker.isDragging).toBe(true);

      const cancel = pointer(document, 'pointercancel', { clientX: 450, clientY: 350 });
      expect(cancel.defaultPrevented).toBe(true);
      expect(picker.isDragging).toBe(false);
      expect(onSelect).not.toHaveBeenCalled();
      expect(document.querySelector<HTMLElement>('[data-vpb-area-box="box"]')?.style.display).toBe(
        'none',
      );
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('忽略插件宿主内与插件覆盖层上的 pointerdown，不开始框选', () => {
    buildCard();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('button');
    shadow.appendChild(inner);
    const overlay = document.createElement('div');
    overlay.setAttribute('data-vpb-area-box', 'box');
    document.body.appendChild(overlay);

    const { picker, onSelect } = createPicker({ getPluginRoot: () => host });
    try {
      picker.start();
      const hostDown = pointer(inner, 'pointerdown', { clientX: 550, clientY: 150 });
      expect(hostDown.defaultPrevented).toBe(false);
      pointer(document, 'pointermove', { clientX: 650, clientY: 250 });
      pointer(document, 'pointerup', { clientX: 650, clientY: 250 });
      expect(picker.isDragging).toBe(false);
      expect(onSelect).not.toHaveBeenCalled();

      const overlayDown = pointer(overlay, 'pointerdown', { clientX: 150, clientY: 150 });
      expect(overlayDown.defaultPrevented).toBe(true);
      expect(picker.isDragging).toBe(false);
      pointer(document, 'pointermove', { clientX: 350, clientY: 250 });
      pointer(document, 'pointerup', { clientX: 350, clientY: 250 });
      expect(onSelect).not.toHaveBeenCalled();
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('按 Esc 取消当前拖拽并退出范围选择模式', () => {
    buildCard();
    const { picker, onSelect, onCancel } = createPicker();
    try {
      picker.start();
      mouse(document.body, 'mousedown', { clientX: 50, clientY: 50 });
      mouse(document, 'mousemove', { clientX: 350, clientY: 250 });
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );

      expect(picker.isActive).toBe(false);
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onSelect).not.toHaveBeenCalled();
      expect(document.querySelector<HTMLElement>('[data-vpb-area-box="box"]')?.style.display).toBe('none');
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('');
    } finally {
      picker.destroy();
    }
  });
});
