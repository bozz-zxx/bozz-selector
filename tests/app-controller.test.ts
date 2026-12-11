import type { Editor } from '@tiptap/core';
import { Schema } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it, vi } from 'vitest';
import { AppController, type PickAnchor } from '../entrypoints/content/app-controller';
import type { ElementSnapshot } from '../core/types';

function createPickerStub() {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    destroy: vi.fn(),
  };
}

const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
    elementBlock: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { blockId: { default: null }, snapshot: { default: null } },
    },
  },
});

function createDoc(text = 'abc') {
  return testSchema.node('doc', null, [
    testSchema.node('paragraph', null, [testSchema.text(text)]),
  ]);
}

/** 轻量 editor stub：只实现 insertSnapshot / focus 路径用到的方法 */
function createEditorStub() {
  const calls: Array<{ type: string; args: unknown[] }> = [];
  const chain = {
    insertContentAt(...args: unknown[]) {
      calls.push({ type: 'insertContentAt', args });
      return chain;
    },
    setTextSelection(...args: unknown[]) {
      calls.push({ type: 'setTextSelection', args });
      return chain;
    },
    run() {
      calls.push({ type: 'run', args: [] });
      return true;
    },
  };
  const view = {
    composing: false,
    hasFocus: vi.fn(() => false),
    focus: vi.fn(),
    dom: document.createElement('div'),
  };
  const commands = { focus: vi.fn() };
  const editor = {
    isDestroyed: false,
    state: { doc: createDoc() },
    view,
    commands,
    chain: () => chain,
  } as unknown as Editor;
  return { editor, calls, view, commands };
}

function createSnapshot(): ElementSnapshot {
  return {
    id: 'snap-1',
    tagName: 'button',
    elementId: '',
    className: 'login-btn',
    text: '登录',
    selector: 'button.login-btn',
    html: '<button class="login-btn">登录</button>',
    styles: {},
    parentInfo: 'section',
    pageUrl: 'http://127.0.0.1/test',
    pageTitle: 'test',
    timestamp: Date.now(),
  };
}

function pressShortcut(): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'X',
    code: 'KeyX',
    altKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  // 从 body 派发，模拟真实页面中用户按键的事件路径
  (document.body ?? document).dispatchEvent(event);
  return event;
}

describe('AppController 状态机', () => {
  it('按 hidden -> editing -> selecting -> editing -> hidden 转换，并同步 picker', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      expect(controller.mode).toBe('hidden');

      controller.open();
      expect(controller.mode).toBe('editing');

      controller.setMode('selecting');
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);

      controller.togglePicking();
      expect(controller.mode).toBe('editing');
      expect(picker.stop).toHaveBeenCalled();

      controller.close();
      expect(controller.mode).toBe('hidden');
    } finally {
      controller.destroy();
    }
  });

  it('重复设置相同模式不会重复启动 picker', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      controller.setMode('selecting');
      controller.setMode('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('从 hidden 直接进入选择模式', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      controller.startPicking();
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('订阅者在状态变化时收到通知，取消订阅后不再收到', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    const listener = vi.fn();
    try {
      const unsubscribe = controller.subscribe(listener);
      controller.open();
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();
      controller.close();
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('destroy 后移除键盘监听并清空订阅', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    controller.open();
    controller.destroy();

    expect(picker.destroy).toHaveBeenCalledTimes(1);
    // destroy 后快捷键不再影响状态
    const event = pressShortcut();
    expect(event.defaultPrevented).toBe(false);
    expect(controller.mode).toBe('editing');
  });
});

describe('AppController 快捷键', () => {
  it('hidden 状态下 Alt+Shift+X 不响应', () => {
    const controller = new AppController({ picker: createPickerStub() });
    try {
      const event = pressShortcut();
      expect(controller.mode).toBe('hidden');
      expect(event.defaultPrevented).toBe(false);
    } finally {
      controller.destroy();
    }
  });

  it('editing 状态下 Alt+Shift+X 切换到 selecting，再按回到 editing', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      controller.open();
      picker.stop.mockClear();

      const first = pressShortcut();
      expect(first.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);

      pressShortcut();
      expect(controller.mode).toBe('editing');
      expect(picker.stop).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });
});

describe('AppController 元素插入与聚焦', () => {
  it('insertSnapshot 始终追加到文档末尾，标签后带输入法锚点并移动光标', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, calls } = createEditorStub();
    try {
      controller.attachEditor(editor);
      const snapshot = createSnapshot();

      expect(controller.insertSnapshot(snapshot)).toBe(true);

      const expectedEnd = TextSelection.atEnd(editor.state.doc).from;
      expect(calls[0]).toMatchObject({
        type: 'insertContentAt',
        args: [
          expectedEnd,
          [
            { type: 'elementBlock', attrs: { blockId: 'snap-1', snapshot } },
            { type: 'text', text: '​' },
          ],
          { updateSelection: false },
        ],
      });
      expect(calls[1]).toMatchObject({
        type: 'setTextSelection',
        args: [expectedEnd + 2],
      });
    } finally {
      controller.destroy();
    }
  });

  it('点选元素后通知锚点位置，并在 Ctrl 多选时保持聚焦', () => {
    vi.useFakeTimers();
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, view, commands } = createEditorStub();
    try {
      document.body.innerHTML = '<button id="target">go</button>';
      const button = document.getElementById('target')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 60, bottom: 50, width: 50, height: 30, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      // 点选发生在选择模式下
      controller.setMode('selecting');
      commands.focus.mockClear();
      view.focus.mockClear();

      const anchors: PickAnchor[] = [];
      controller.onPickAnchor((anchor) => anchors.push(anchor));

      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });

      expect(anchors).toEqual([
        { left: 10, top: 20, right: 60, bottom: 50, width: 50, height: 30 },
      ]);

      vi.advanceTimersByTime(0);
      expect(commands.focus).toHaveBeenCalledWith(null, { scrollIntoView: false });
      vi.advanceTimersByTime(60);
      expect(view.focus).toHaveBeenCalled();
    } finally {
      controller.destroy();
      vi.useRealTimers();
    }
  });

  it('打开编辑器时自动聚焦', () => {
    vi.useFakeTimers();
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, commands } = createEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();
      vi.advanceTimersByTime(0);
      expect(commands.focus).toHaveBeenCalledWith(null, { scrollIntoView: false });
    } finally {
      controller.destroy();
      vi.useRealTimers();
    }
  });
});

describe('AppController toast', () => {
  it('emitToast 通知所有订阅者', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const listener = vi.fn();
    try {
      const unsubscribe = controller.onToast(listener);
      controller.emitToast('已插入元素', 'success');
      expect(listener).toHaveBeenCalledWith({ message: '已插入元素', tone: 'success' });

      unsubscribe();
      controller.emitToast('第二条', 'info');
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });
});
