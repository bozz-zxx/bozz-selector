import { afterEach, describe, expect, it, vi } from 'vitest';
import { ElementPicker } from '../entrypoints/content/picker/element-picker';

function createPicker(overrides: Partial<ConstructorParameters<typeof ElementPicker>[0]> = {}) {
  return new ElementPicker({
    getPluginRoot: () => null,
    onPick: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  });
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

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.removeProperty('cursor');
});

describe('ElementPicker 生命周期', () => {
  it('start 与 stop 成对增删 document 事件监听', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const picker = createPicker();
    try {
      picker.start();
      expect(picker.isActive).toBe(true);
      const addedCount = addSpy.mock.calls.length;
      expect(addedCount).toBeGreaterThan(0);
      expect(addSpy.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(['pointerdown', 'pointerup']),
      );

      picker.stop();
      expect(picker.isActive).toBe(false);
      expect(removeSpy.mock.calls.length).toBe(addedCount);
      expect(removeSpy.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(['pointerdown', 'pointerup']),
      );

      // 重复 stop 不应重复移除
      picker.stop();
      expect(removeSpy.mock.calls.length).toBe(addedCount);
    } finally {
      picker.destroy();
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it('重复 start 不会重复注册监听', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const picker = createPicker();
    try {
      picker.start();
      const firstCount = addSpy.mock.calls.length;
      picker.start();
      expect(addSpy.mock.calls.length).toBe(firstCount);
    } finally {
      picker.destroy();
      addSpy.mockRestore();
    }
  });

  it('进入选择模式时设置 crosshair 光标，退出时恢复', () => {
    const picker = createPicker();
    try {
      picker.start();
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('crosshair');
      picker.stop();
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('');
    } finally {
      picker.destroy();
    }
  });
});

describe('ElementPicker 交互', () => {
  it('按 Esc 退出选择并触发 onCancel', () => {
    document.body.innerHTML = '<div>页面</div>';
    const onCancel = vi.fn();
    const picker = createPicker({ onCancel });
    try {
      picker.start();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(picker.isActive).toBe(false);
      expect(onCancel).toHaveBeenCalledTimes(1);
    } finally {
      picker.destroy();
    }
  });

  it('点击目标元素时阻止默认行为、回调 onPick 且保持选择模式不主动退出', () => {
    document.body.innerHTML = '<button id="target">登录</button>';
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    const button = document.getElementById('target')!;
    try {
      picker.start();
      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
      button.dispatchEvent(clickEvent);

      expect(onPick).toHaveBeenCalledWith(button, { keepActive: true });
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('无需按修饰键即可连续点选多个元素，直到按 Esc 才退出选择模式', () => {
    document.body.innerHTML = `
      <button id="first">登录</button>
      <button id="second">注册</button>
    `;
    const onPick = vi.fn();
    const onCancel = vi.fn();
    const picker = createPicker({ onPick, onCancel });
    const first = document.getElementById('first')!;
    const second = document.getElementById('second')!;
    try {
      picker.start();
      first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(picker.isActive).toBe(true);
      expect(onPick).toHaveBeenLastCalledWith(first, { keepActive: true });

      second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(picker.isActive).toBe(true);
      expect(onPick).toHaveBeenCalledTimes(2);
      expect(onPick).toHaveBeenLastCalledWith(second, { keepActive: true });

      // 只有按 Esc（或手动 stop）才退出选择模式
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(picker.isActive).toBe(false);
      expect(onCancel).toHaveBeenCalledTimes(1);
    } finally {
      picker.destroy();
    }
  });

  it('disabled button 仅派发 pointerdown/pointerup（无 click）时也能选中一次', () => {
    document.body.innerHTML = '<button id="disabled-btn" disabled>提交</button>';
    const button = document.getElementById('disabled-btn')!;
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    try {
      picker.start();
      const down = pointer(button, 'pointerdown', { clientX: 10, clientY: 10 });
      const up = pointer(button, 'pointerup', { clientX: 10, clientY: 10 });

      expect(down.defaultPrevented).toBe(true);
      expect(up.defaultPrevented).toBe(true);
      expect(onPick).toHaveBeenCalledTimes(1);
      expect(onPick).toHaveBeenCalledWith(button, { keepActive: true });
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('正常元素的 pointerdown/pointerup 后紧随 click 只选中一次且 click 被拦截', () => {
    document.body.innerHTML = '<button id="target">登录</button>';
    const button = document.getElementById('target')!;
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    try {
      picker.start();
      pointer(button, 'pointerdown', { clientX: 12, clientY: 16 });
      const up = pointer(button, 'pointerup', { clientX: 12, clientY: 16 });
      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
      button.dispatchEvent(clickEvent);

      expect(up.defaultPrevented).toBe(true);
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(onPick).toHaveBeenCalledTimes(1);
      expect(onPick).toHaveBeenCalledWith(button, { keepActive: true });
    } finally {
      picker.destroy();
    }
  });

  it('已选元素 pointerup 触发 onAlreadySelected 不触发 onPick，并去重后续 click', () => {
    document.body.innerHTML = '<button id="picked">已选按钮</button>';
    const picked = document.getElementById('picked')!;
    const onPick = vi.fn();
    const onAlreadySelected = vi.fn();
    const picker = createPicker({
      isElementSelected: (element) => element === picked,
      onAlreadySelected,
      onPick,
    });
    try {
      picker.start();
      pointer(picked, 'pointerdown');
      const up = pointer(picked, 'pointerup');
      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
      picked.dispatchEvent(clickEvent);

      expect(up.defaultPrevented).toBe(true);
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(onPick).not.toHaveBeenCalled();
      expect(onAlreadySelected).toHaveBeenCalledTimes(1);
      expect(onAlreadySelected).toHaveBeenCalledWith(picked);
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('非左键/主按钮的 pointerup 不会选中目标', () => {
    document.body.innerHTML = '<button id="target">登录</button>';
    const button = document.getElementById('target')!;
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    try {
      picker.start();
      pointer(button, 'pointerdown', { button: 2 });
      const up = pointer(button, 'pointerup', { button: 2 });
      expect(up.defaultPrevented).toBe(true);
      expect(onPick).not.toHaveBeenCalled();
    } finally {
      picker.destroy();
    }
  });

  it('pointerdown/pointerup 可连续选择，pointerdown 会重置上一次的 click 去重状态', () => {
    document.body.innerHTML = `
      <button id="first" disabled>禁用一</button>
      <button id="second" disabled>禁用二</button>
    `;
    const first = document.getElementById('first')!;
    const second = document.getElementById('second')!;
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    try {
      picker.start();
      pointer(first, 'pointerdown');
      pointer(first, 'pointerup');
      pointer(second, 'pointerdown');
      pointer(second, 'pointerup');
      expect(onPick).toHaveBeenCalledTimes(2);
      expect(onPick).toHaveBeenNthCalledWith(1, first, { keepActive: true });
      expect(onPick).toHaveBeenNthCalledWith(2, second, { keepActive: true });
    } finally {
      picker.destroy();
    }
  });

  it('选择模式下拦截页面元素的 mousedown', () => {
    document.body.innerHTML = '<a id="link" href="#next">链接</a>';
    const picker = createPicker();
    const link = document.getElementById('link')!;
    try {
      picker.start();
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('插件自身 Shadow Host 内的事件被忽略', () => {
    document.body.innerHTML = '<div id="page-element">页面</div>';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onPick = vi.fn();
    const picker = createPicker({ getPluginRoot: () => host, onPick });
    try {
      picker.start();
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      host.dispatchEvent(event);
      expect(onPick).not.toHaveBeenCalled();
      expect(picker.isActive).toBe(true);

      const down = pointer(host, 'pointerdown');
      const up = pointer(host, 'pointerup');
      expect(down.defaultPrevented).toBe(false);
      expect(up.defaultPrevented).toBe(false);
      expect(onPick).not.toHaveBeenCalled();
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });

  it('插件覆盖层上的 pointerup 不触发选择', () => {
    document.body.innerHTML = '<div id="page-element">页面</div>';
    const overlay = document.createElement('div');
    overlay.setAttribute('data-vpb-highlight', '');
    document.body.appendChild(overlay);
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    try {
      picker.start();
      pointer(overlay, 'pointerdown');
      const up = pointer(overlay, 'pointerup');
      expect(up.defaultPrevented).toBe(true);
      expect(onPick).not.toHaveBeenCalled();
    } finally {
      picker.destroy();
    }
  });

  it('已选择过的元素不可再次选择，悬停显示禁止光标且点击不退出选择模式', () => {
    document.body.innerHTML = `
      <button id="picked">已选按钮</button>
      <button id="fresh">未选按钮</button>
    `;
    const picked = document.getElementById('picked')!;
    const fresh = document.getElementById('fresh')!;
    const onPick = vi.fn();
    const onAlreadySelected = vi.fn();
    const picker = createPicker({
      isElementSelected: (el) => el === picked,
      onAlreadySelected,
      onPick,
    });
    try {
      picker.start();

      picked.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('not-allowed');

      const clickPicked = new MouseEvent('click', { bubbles: true, cancelable: true });
      picked.dispatchEvent(clickPicked);
      expect(clickPicked.defaultPrevented).toBe(true);
      expect(onPick).not.toHaveBeenCalled();
      expect(onAlreadySelected).toHaveBeenCalledWith(picked);
      expect(picker.isActive).toBe(true);

      // 移动到未选元素时恢复 crosshair，并可正常选中
      fresh.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      expect(document.documentElement.style.getPropertyValue('cursor')).toBe('crosshair');

      fresh.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(onPick).toHaveBeenCalledWith(fresh, { keepActive: true });
      expect(picker.isActive).toBe(true);
    } finally {
      picker.destroy();
    }
  });
});
