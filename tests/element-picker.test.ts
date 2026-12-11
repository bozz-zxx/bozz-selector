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

      picker.stop();
      expect(picker.isActive).toBe(false);
      expect(removeSpy.mock.calls.length).toBe(addedCount);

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

  it('点击目标元素时阻止默认行为并回调 onPick', () => {
    document.body.innerHTML = '<button id="target">登录</button>';
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    const button = document.getElementById('target')!;
    try {
      picker.start();
      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
      button.dispatchEvent(clickEvent);

      expect(onPick).toHaveBeenCalledWith(button, { keepActive: false });
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(picker.isActive).toBe(false);
    } finally {
      picker.destroy();
    }
  });

  it('按住 Ctrl 点击保持选择模式，支持连续多选', () => {
    document.body.innerHTML = `
      <button id="first">登录</button>
      <button id="second">注册</button>
    `;
    const onPick = vi.fn();
    const picker = createPicker({ onPick });
    const first = document.getElementById('first')!;
    const second = document.getElementById('second')!;
    try {
      picker.start();
      first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
      expect(picker.isActive).toBe(true);
      expect(onPick).toHaveBeenLastCalledWith(first, { keepActive: true });

      second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
      expect(picker.isActive).toBe(true);
      expect(onPick).toHaveBeenCalledTimes(2);

      // 不按 Ctrl 点击最后一个元素，正常退出
      second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(picker.isActive).toBe(false);
      expect(onPick).toHaveBeenLastCalledWith(second, { keepActive: false });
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
    } finally {
      picker.destroy();
    }
  });
});
