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

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.removeProperty('cursor');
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

      picker.stop();
      expect(picker.isActive).toBe(false);
      expect(removeDocSpy.mock.calls.length).toBe(docAdded);
      expect(removeWinSpy.mock.calls.length).toBe(winAdded);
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
