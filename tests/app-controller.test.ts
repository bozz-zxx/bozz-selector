import type { Editor, JSONContent } from '@tiptap/core';
import { Schema, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it, vi } from 'vitest';
import { ZERO_WIDTH_SPACE } from '../core/constants';
import { AppController, type PickAnchor } from '../entrypoints/content/app-controller';
import type { ElementSnapshot, ShortcutConfig } from '../core/types';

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
    pagePathTag: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { path: { default: '' } },
    },
    screenshotBlock: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { blockId: { default: null }, screenshot: { default: null } },
    },
  },
});

function createDoc(text = 'abc') {
  return testSchema.node('doc', null, [
    testSchema.node('paragraph', null, [testSchema.text(text)]),
  ]);
}

/** 轻量 editor stub：只实现 insertSnapshot / focus / copy 路径用到的方法 */
interface EditorStubOptions {
  /** ProseMirror 文档，默认是只含文字 abc 的段落 */
  doc?: ProseMirrorNode;
  /** view.hasFocus() 的默认返回值 */
  focused?: boolean;
}

function createEditorStub(docJson?: JSONContent, options: EditorStubOptions = {}) {
  const calls: Array<{ type: string; args: unknown[] }> = [];
  let currentJson: JSONContent = docJson ?? {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'abc' }] }],
  };
  const doc = options.doc ?? createDoc();
  // 模拟 Shadow DOM 下的原生选区：默认折叠在段落开头（posAtDOM 返回 1）
  const caretNode = document.createTextNode(ZERO_WIDTH_SPACE);
  const nativeSelection = {
    anchorNode: caretNode,
    anchorOffset: 0,
    focusNode: caretNode,
    focusOffset: 0,
  } as unknown as Selection;
  const chain = {
    insertContentAt(...args: unknown[]) {
      calls.push({ type: 'insertContentAt', args });
      return chain;
    },
    setTextSelection(...args: unknown[]) {
      calls.push({ type: 'setTextSelection', args });
      return chain;
    },
    focus(...args: unknown[]) {
      calls.push({ type: 'focus', args });
      return chain;
    },
    clearContent(...args: unknown[]) {
      calls.push({ type: 'clearContent', args });
      currentJson = { type: 'doc', content: [{ type: 'paragraph' }] };
      return chain;
    },
    run() {
      calls.push({ type: 'run', args: [] });
      return true;
    },
  };
  const view = {
    composing: false,
    hasFocus: vi.fn(() => options.focused ?? false),
    focus: vi.fn(),
    // Shadow DOM 下 ProseMirror 通过 view.root 读取原生选区
    root: {
      getSelection: vi.fn(() => nativeSelection),
    },
    posAtDOM: vi.fn(() => 1),
    dom: document.createElement('div'),
  };
  const commands = {
    focus: vi.fn(),
    setTextSelection: vi.fn((_position: number) => {
      calls.push({ type: 'command:setTextSelection', args: [_position] });
      return true;
    }),
    clearContent: vi.fn((_emitUpdate?: boolean) => {
      currentJson = { type: 'doc', content: [{ type: 'paragraph' }] };
      return true;
    }),
  };
  const editor = {
    isDestroyed: false,
    state: { doc, selection: TextSelection.atEnd(doc) },
    view,
    commands,
    chain: () => chain,
    getJSON: vi.fn(() => currentJson),
  } as unknown as Editor;
  return { editor, calls, view, commands, doc };
}

function createSnapshot(): ElementSnapshot {
  return {
    id: 'snap-1',
    tagName: 'button',
    elementId: '',
    text: '登录',
    html: '<button>登录</button>',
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

function pressKeys(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  (document.body ?? document).dispatchEvent(event);
  return event;
}

function pressAreaShortcut(): KeyboardEvent {
  return pressKeys({ code: 'KeyZ', key: 'z', altKey: true, shiftKey: true });
}

function pressPanelShortcut(init: KeyboardEventInit = {}): KeyboardEvent {
  return pressKeys({ code: 'KeyE', key: 'e', altKey: true, shiftKey: true, ...init });
}

function createAreaPickerStub() {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    destroy: vi.fn(),
  };
}

const CUSTOM_SHORTCUT: ShortcutConfig = {
  code: 'KeyK',
  ctrl: true,
  alt: true,
  shift: false,
  meta: false,
};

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

  it('从 hidden 直接进入选择模式时先隐藏输入框，未选元素退出后回到 hidden', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      controller.startPicking();
      expect(controller.mode).toBe('selecting');
      expect(controller.editorVisible).toBe(false);
      expect(picker.start).toHaveBeenCalledTimes(1);

      controller.stopPicking();
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);
      expect(picker.stop).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('从 hidden 按快捷键进入选择后点选元素才显示输入框，且保持选择模式直到主动退出', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    const { editor } = createEditorStub();
    try {
      document.body.innerHTML = '<button id="pick-target">确认</button>';
      const button = document.getElementById('pick-target')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 20, top: 40, right: 100, bottom: 72, width: 80, height: 32, x: 20, y: 40, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      pressShortcut();
      expect(controller.mode).toBe('selecting');
      expect(controller.editorVisible).toBe(false);

      const anchors: PickAnchor[] = [];
      controller.onPickAnchor((anchor) => anchors.push(anchor));

      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });

      expect(controller.editorVisible).toBe(true);
      expect(controller.mode).toBe('selecting');
      expect(anchors).toHaveLength(1);

      // 点击退出按钮或按 Esc 才退出选择模式进入 editing
      controller.togglePicking();
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);
    } finally {
      controller.destroy();
    }
  });

  it('已选元素会绘制半透明黑色蒙版且禁止重复选择，删除标签或清空后恢复可选', async () => {
    const selectedOverlay = {
      update: vi.fn(),
      destroy: vi.fn(),
    };
    const copyText = vi.fn(async () => true);
    const controller = new AppController({
      picker: createPickerStub(),
      selectedOverlay,
      copyText,
    });
    const { editor, calls } = createEditorStub();
    const toastListener = vi.fn();
    try {
      document.body.innerHTML = '<button id="dup-target">提交</button>';
      const button = document.getElementById('dup-target')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      controller.onToast(toastListener);
      controller.startPicking();

      const pick = (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked.bind(controller);

      // 首次选择：加入已选集合并展示蒙版
      pick(button, { keepActive: true });
      expect(controller.isElementSelected(button)).toBe(true);
      expect(calls.filter((c) => c.type === 'insertContentAt')).toHaveLength(1);
      const lastOverlayCall = selectedOverlay.update.mock.calls.at(-1);
      expect(Array.from(lastOverlayCall?.[0] as Iterable<Element>)).toEqual([button]);
      expect(lastOverlayCall?.[1]).toBe(true);

      // 重复选择同一元素：被拦截，不重复插入
      pick(button, { keepActive: true });
      expect(calls.filter((c) => c.type === 'insertContentAt')).toHaveLength(1);
      expect(toastListener).toHaveBeenLastCalledWith(
        expect.objectContaining({ tone: 'info' }),
      );

      // 隐藏窗口时暂时隐藏蒙版，重新打开后恢复显示
      controller.close();
      expect(selectedOverlay.update.mock.calls.at(-1)?.[1]).toBe(false);
      controller.open();
      expect(selectedOverlay.update.mock.calls.at(-1)?.[1]).toBe(true);

      // 删除编辑器中的标签后，蒙版移除且允许重新选择
      controller.syncSelectedBlocks([]);
      expect(controller.isElementSelected(button)).toBe(false);
      expect(Array.from(selectedOverlay.update.mock.calls.at(-1)?.[0] as Iterable<Element>)).toEqual([]);

      pick(button, { keepActive: false });
      expect(controller.isElementSelected(button)).toBe(true);
      expect(calls.filter((c) => c.type === 'insertContentAt')).toHaveLength(2);

      // 复制清空后，清空所有蒙版
      await controller.copyPrompt();
      expect(controller.isElementSelected(button)).toBe(false);
      expect(Array.from(selectedOverlay.update.mock.calls.at(-1)?.[0] as Iterable<Element>)).toEqual([]);
    } finally {
      controller.destroy();
      expect(selectedOverlay.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('页面 DOM 移除已选元素后清理选中映射与蒙版，但保留编辑器内容', async () => {
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = nextRafId;
      nextRafId += 1;
      rafCallbacks.set(id, callback);
      return id;
    });
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafCallbacks.delete(id);
    });
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, calls } = createEditorStub();
    try {
      document.body.innerHTML = '<button id="removed-after-pick">提交</button>';
      const button = document.getElementById('removed-after-pick')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      controller.startPicking();
      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });

      expect(controller.isElementSelected(button)).toBe(true);
      expect(document.querySelector('[data-vpb-selected="box"]')).not.toBeNull();
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(1);

      button.remove();
      await Promise.resolve();
      await Promise.resolve();
      for (const callback of Array.from(rafCallbacks.values())) callback(performance.now());
      rafCallbacks.clear();

      expect(controller.isElementSelected(button)).toBe(false);
      expect(controller.hasScreenshotTarget()).toBe(false);
      expect(document.querySelector('[data-vpb-selected="box"]')).toBeNull();
      // 仅清理页面元素映射，编辑器标签/文本内容与已有插入调用不被改动
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(1);
      expect(calls.filter((call) => call.type === 'clearContent')).toHaveLength(0);
      expect(editor.getJSON()).toMatchObject({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'abc' }] }],
      });
    } finally {
      controller.destroy();
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });

  it('页面隐藏期间已选元素被移除，切回可见后 controller 同步清理映射且不残留蒙版', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, calls } = createEditorStub();
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    try {
      document.body.innerHTML = '<button id="hidden-removed-pick">提交</button>';
      const button = document.getElementById('hidden-removed-pick')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 20, top: 30, right: 100, bottom: 62, width: 80, height: 32, x: 20, y: 30, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      controller.startPicking();
      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });

      const box = document.querySelector<HTMLElement>('[data-vpb-selected="box"]');
      expect(box).not.toBeNull();
      expect(box?.style.display).toBe('block');

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(box?.style.display).toBe('none');

      button.remove();
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(controller.isElementSelected(button)).toBe(false);
      expect(document.querySelector('[data-vpb-selected="box"]')).toBeNull();
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(1);
      expect(calls.filter((call) => call.type === 'clearContent')).toHaveLength(0);
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, 'visibilityState', originalVisibility);
      } else {
        delete (document as unknown as { visibilityState?: string }).visibilityState;
      }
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
  it('hidden 状态下按下默认快捷键直接进入 selecting', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      const event = pressShortcut();
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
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

  it('使用传入的自定义快捷键，默认组合不再触发', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker, shortcut: CUSTOM_SHORTCUT });
    try {
      const defaultEvent = pressShortcut();
      expect(controller.mode).toBe('hidden');
      expect(defaultEvent.defaultPrevented).toBe(false);

      const customEvent = pressKeys({
        code: 'KeyK',
        key: 'k',
        ctrlKey: true,
        altKey: true,
      });
      expect(customEvent.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('setShortcut 后立即换用新快捷键', () => {
    const controller = new AppController({ picker: createPickerStub() });
    try {
      controller.setShortcut(CUSTOM_SHORTCUT);

      const oldEvent = pressShortcut();
      expect(controller.mode).toBe('hidden');
      expect(oldEvent.defaultPrevented).toBe(false);

      pressKeys({ code: 'KeyK', key: 'k', ctrlKey: true, altKey: true });
      expect(controller.mode).toBe('selecting');
    } finally {
      controller.destroy();
    }
  });

  it('hidden 状态下按 Alt+Shift+Z 进入范围选择模式，再按返回 hidden', () => {
    const picker = createPickerStub();
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker, areaPicker });
    try {
      const first = pressAreaShortcut();
      expect(first.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('area-selecting');
      expect(areaPicker.start).toHaveBeenCalledTimes(1);
      expect(picker.start).not.toHaveBeenCalled();

      pressAreaShortcut();
      expect(controller.mode).toBe('hidden');
      expect(areaPicker.stop).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('editing 下范围选择快捷键进入与退出之间切换，并与元素选择互斥', () => {
    const picker = createPickerStub();
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker, areaPicker });
    try {
      controller.open();
      picker.stop.mockClear();
      areaPicker.stop.mockClear();
      areaPicker.start.mockClear();
      picker.start.mockClear();
      pressAreaShortcut();
      expect(controller.mode).toBe('area-selecting');
      expect(picker.stop).toHaveBeenCalled();
      expect(areaPicker.start).toHaveBeenCalledTimes(1);

      // 范围选择模式中按元素选择快捷键，切换到单元素选择并停掉范围选择器
      pressShortcut();
      expect(controller.mode).toBe('selecting');
      expect(areaPicker.stop).toHaveBeenCalledTimes(1);
      expect(picker.start).toHaveBeenCalledTimes(1);

      // 单元素选择中按范围选择快捷键，切回范围选择
      pressAreaShortcut();
      expect(controller.mode).toBe('area-selecting');
      expect(areaPicker.start).toHaveBeenCalledTimes(2);

      pressAreaShortcut();
      expect(controller.mode).toBe('editing');
    } finally {
      controller.destroy();
    }
  });

  it('支持自定义范围选择快捷键，并通过 setter 热切换', () => {
    const areaPicker = createAreaPickerStub();
    const customArea: ShortcutConfig = {
      code: 'KeyY',
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    };
    const controller = new AppController({
      picker: createPickerStub(),
      areaPicker,
      areaShortcut: customArea,
    });
    try {
      const defaultEvent = pressAreaShortcut();
      expect(controller.mode).toBe('hidden');
      expect(defaultEvent.defaultPrevented).toBe(false);

      pressKeys({ code: 'KeyY', key: 'y', ctrlKey: true, altKey: true });
      expect(controller.mode).toBe('area-selecting');

      controller.setAreaShortcut({
        code: 'KeyU',
        ctrl: true,
        alt: true,
        shift: false,
        meta: false,
      });
      controller.stopAreaSelecting();
      const oldEvent = pressKeys({ code: 'KeyY', key: 'y', ctrlKey: true, altKey: true });
      expect(controller.mode).toBe('hidden');
      expect(oldEvent.defaultPrevented).toBe(false);

      pressKeys({ code: 'KeyU', key: 'u', ctrlKey: true, altKey: true });
      expect(controller.mode).toBe('area-selecting');
    } finally {
      controller.destroy();
    }
  });

  it('范围选择模式下按 Esc 退出并回到 editing', () => {
    const picker = createPickerStub();
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker, areaPicker });
    try {
      controller.setMode('area-selecting');
      const esc = pressKeys({ code: 'Escape', key: 'Escape' });
      expect(esc.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('hidden');
      expect(areaPicker.stop).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });

  it('长按重复事件不会反复切换模式', () => {
    const controller = new AppController({ picker: createPickerStub() });
    try {
      controller.open();
      const event = pressKeys({
        code: 'KeyX',
        key: 'X',
        altKey: true,
        shiftKey: true,
        repeat: true,
      });
      expect(controller.mode).toBe('editing');
      expect(event.defaultPrevented).toBe(false);
    } finally {
      controller.destroy();
    }
  });

  it('输入法组合期间不触发快捷键', () => {
    const controller = new AppController({ picker: createPickerStub() });
    try {
      controller.open();
      const event = pressKeys({
        code: 'KeyX',
        key: 'X',
        altKey: true,
        shiftKey: true,
        isComposing: true,
      });
      expect(controller.mode).toBe('editing');
      expect(event.defaultPrevented).toBe(false);
    } finally {
      controller.destroy();
    }
  });

  it('编辑器内聚焦时快捷键仍然生效', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('button');
    shadow.appendChild(inner);
    try {
      controller.attachPluginHost(host);
      controller.open();

      const event = new KeyboardEvent('keydown', {
        code: 'KeyX',
        key: 'X',
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      inner.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
      host.remove();
    }
  });

  it('Esc 在选择态退出选择模式，在普通编辑态关闭输入框，隐藏态不拦截', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      // hidden 态不拦截原网页 Esc
      const hiddenEsc = pressKeys({ code: 'Escape', key: 'Escape' });
      expect(hiddenEsc.defaultPrevented).toBe(false);
      expect(controller.mode).toBe('hidden');

      // 从 hidden 进入 selecting（未选元素），按 Esc 退出选择并回到 hidden
      controller.startPicking();
      const pickEsc = pressKeys({ code: 'Escape', key: 'Escape' });
      expect(pickEsc.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('hidden');

      // 打开编辑态后切入选择态，第一次 Esc 退出选择回到 editing，第二次 Esc 关闭输入框
      controller.open();
      controller.togglePicking();
      expect(controller.mode).toBe('selecting');

      const exitPickEsc = pressKeys({ code: 'Escape', key: 'Escape' });
      expect(exitPickEsc.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);

      const closeEsc = pressKeys({ code: 'Escape', key: 'Escape' });
      expect(closeEsc.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);
    } finally {
      controller.destroy();
    }
  });
});

describe('AppController 元素插入与聚焦', () => {
  it('insertSnapshot 始终追加到文档末尾，标签后带输入法锚点与自动空格并移动光标', () => {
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
            { type: 'text', text: `${ZERO_WIDTH_SPACE} ` },
          ],
          { updateSelection: false },
        ],
      });
      expect(calls[1]).toMatchObject({
        type: 'setTextSelection',
        args: [expectedEnd + 3],
      });
    } finally {
      controller.destroy();
    }
  });

  it('insertPagePath 追加页面路径标签、带输入法锚点、移动光标并保持聚焦', () => {
    vi.useFakeTimers();
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders?tab=1',
    });
    const { editor, calls, view, commands } = createEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();
      vi.advanceTimersByTime(0);
      commands.focus.mockClear();
      view.focus.mockClear();
      calls.length = 0;

      expect(controller.insertPagePath()).toBe(true);

      const expectedEnd = TextSelection.atEnd(editor.state.doc).from;
      expect(calls[0]).toMatchObject({
        type: 'insertContentAt',
        args: [
          expectedEnd,
          [
            { type: 'pagePathTag', attrs: { path: '/orders?tab=1' } },
            { type: 'text', text: ZERO_WIDTH_SPACE },
          ],
          { updateSelection: false },
        ],
      });
      expect(calls[1]).toMatchObject({
        type: 'setTextSelection',
        args: [expectedEnd + 2],
      });

      vi.advanceTimersByTime(0);
      expect(commands.focus).toHaveBeenCalledWith(null, { scrollIntoView: false });
      expect(view.focus).toHaveBeenCalled();
    } finally {
      controller.destroy();
      vi.useRealTimers();
    }
  });

  it('insertPagePath 使用当前页面路径且拒绝空路径', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/settings/profile?tab=avatar',
    });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.open();
      controller.onToast(toast);
      expect(controller.getCurrentPagePath()).toBe('/settings/profile?tab=avatar');

      expect(controller.insertPagePath()).toBe(true);
      expect(calls[0]).toMatchObject({
        type: 'insertContentAt',
        args: [
          expect.any(Number),
          [
            {
              type: 'pagePathTag',
              attrs: { path: '/settings/profile?tab=avatar' },
            },
            { type: 'text', text: ZERO_WIDTH_SPACE },
          ],
          { updateSelection: false },
        ],
      });

      calls.length = 0;
      expect(controller.insertPagePath('   ')).toBe(false);
      expect(calls).toHaveLength(0);
      expect(toast).toHaveBeenCalledWith({ message: '当前页面路径为空', tone: 'error' });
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

  it('打开编辑器时自动聚焦，但输入法组合期间 60ms 兜底不调用 view.focus()', () => {
    vi.useFakeTimers();
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, view, commands } = createEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();
      vi.advanceTimersByTime(0);
      expect(commands.focus).toHaveBeenCalledWith(null, { scrollIntoView: false });
      // 同步聚焦阶段已经把原生光标对齐过一次，这里只看 60ms 兜底的行为
      view.focus.mockClear();

      // 模拟用户在 60ms 兜底触发前已经开始中文输入法组合
      view.composing = true;
      vi.advanceTimersByTime(60);
      expect(view.focus).not.toHaveBeenCalled();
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

describe('AppController 复制与扩展指令', () => {
  it('编辑器未打开时 prepareCopy 返回 editor-closed 且不清空内容', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders?tab=1',
    });
    const { editor, commands } = createEditorStub();
    try {
      controller.attachEditor(editor);
      expect(controller.mode).toBe('hidden');

      const result = controller.prepareCopy();
      expect(result).toEqual({
        ok: false,
        errorCode: 'editor-closed',
        error: '当前页面未打开编辑器',
      });
      expect(commands.clearContent).not.toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });

  it('输入框为空或仅含零宽空格时 prepareCopy 返回 empty-content', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders',
    });
    const { editor } = createEditorStub({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: `${ZERO_WIDTH_SPACE}   ` }] }],
    });
    try {
      controller.attachEditor(editor);
      controller.open();

      expect(controller.prepareCopy()).toEqual({
        ok: false,
        errorCode: 'empty-content',
        error: '当前无可复制内容',
      });
    } finally {
      controller.destroy();
    }
  });

  it('copyPrompt 附带页面路径前缀，复制成功后清空输入框并弹出 Toast', async () => {
    const copyText = vi.fn(async () => true);
    const controller = new AppController({
      picker: createPickerStub(),
      copyText,
      getPagePath: () => '/checkout?step=2',
    });
    const snapshot = createSnapshot();
    const { editor, commands } = createEditorStub({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'elementBlock', attrs: { blockId: snapshot.id, snapshot } },
            { type: 'text', text: `${ZERO_WIDTH_SPACE}把按钮改为圆角` },
          ],
        },
      ],
    });
    const toastListener = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.open();
      controller.onToast(toastListener);

      const result = await controller.copyPrompt();
      expect(result.ok).toBe(true);
      expect(copyText).toHaveBeenCalledTimes(1);
      const copied = (copyText.mock.calls[0] as unknown as [string])[0];
      expect(copied.startsWith('页面路径: /checkout?step=2\n【元素 1】')).toBe(true);
      expect(copied).not.toContain('\n\n');
      expect(copied).toContain('【元素 1】');
      expect(copied).toContain('把按钮改为圆角');
      expect(copied).not.toContain(ZERO_WIDTH_SPACE);
      expect(commands.clearContent).toHaveBeenCalledWith(true);
      expect(toastListener).toHaveBeenCalledWith(
        expect.objectContaining({ tone: 'success' }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('元素标签后的自动空格与零宽空格不会进入复制内容或产生多余空行', () => {
    const snapshot = createSnapshot();
    const { editor } = createEditorStub({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'elementBlock', attrs: { blockId: snapshot.id, snapshot } },
            { type: 'text', text: `${ZERO_WIDTH_SPACE} 把按钮 改成红色` },
          ],
        },
      ],
    });
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders',
    });
    try {
      controller.attachEditor(editor);
      controller.open();
      const prepared = controller.prepareCopy();
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(prepared.promptText).toBe(
        '【元素 1】标签：button 文本：登录\nHTML：<button>登录</button>\n把按钮 改成红色',
      );
      expect(prepared.copyText).toBe(`页面路径: /orders\n${prepared.promptText}`);
      expect(prepared.copyText).not.toContain(ZERO_WIDTH_SPACE);
      expect(prepared.copyText.split('\n')).toHaveLength(4);
      expect(prepared.copyText).not.toContain('  ');
    } finally {
      controller.destroy();
    }
  });

  it('copyPrompt 传入 closeOnSuccess 时复制成功后自动关闭输入框并触发包含字符数的 Toast，失败时保持打开', async () => {
    const copyText = vi.fn(async () => true);
    const controller = new AppController({
      picker: createPickerStub(),
      copyText,
      getPagePath: () => '/checkout',
    });
    const { editor } = createEditorStub();
    const toastListener = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.onToast(toastListener);
      controller.open();

      const okResult = await controller.copyPrompt({ closeOnSuccess: true });
      expect(okResult.ok).toBe(true);
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);
      expect(toastListener).toHaveBeenCalledWith({
        message: '复制成功，已复制 3 个字符',
        tone: 'success',
      });

      // 内容已清空，再次回车复制返回 empty-content 且不关闭输入框
      controller.open();
      const emptyResult = await controller.copyPrompt({ closeOnSuccess: true });
      expect(emptyResult.ok).toBe(false);
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);
    } finally {
      controller.destroy();
    }
  });

  it('copyPrompt 写入剪贴板失败时不清空输入框', async () => {
    const copyText = vi.fn(async () => false);
    const controller = new AppController({
      picker: createPickerStub(),
      copyText,
      getPagePath: () => '/checkout',
    });
    const { editor, commands } = createEditorStub();
    const toastListener = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.open();
      controller.onToast(toastListener);

      const result = await controller.copyPrompt();
      expect(result.ok).toBe(false);
      expect(commands.clearContent).not.toHaveBeenCalled();
      expect(toastListener).toHaveBeenCalledWith(
        expect.objectContaining({ tone: 'error' }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('handleCommand 支持 get-state、start-picking、stop-picking、prepare-copy 与 complete-copy', () => {
    const picker = createPickerStub();
    const controller = new AppController({
      picker,
      getPagePath: () => '/dashboard?v=2',
    });
    const { editor, commands } = createEditorStub({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '优化导航栏样式' }] }],
    });
    try {
      controller.attachEditor(editor);

      // get-state 不改变当前模式
      expect(controller.handleCommand('get-state')).toEqual({ ok: true, mode: 'hidden' });
      expect(controller.mode).toBe('hidden');

      // hidden -> selecting（自动打开并进入选择模式）
      expect(controller.handleCommand('start-picking')).toEqual({ ok: true, mode: 'selecting' });
      expect(picker.start).toHaveBeenCalledTimes(1);

      // prepare-copy 返回带页面路径前缀的完整文本，此时尚未清空
      const prepared = controller.handleCommand('prepare-copy');
      expect(prepared).toMatchObject({
        ok: true,
        mode: 'selecting',
        copyText: '页面路径: /dashboard?v=2\n优化导航栏样式',
        charCount: 7,
      });
      expect(commands.clearContent).not.toHaveBeenCalled();

      // complete-copy 负责清空输入框
      expect(controller.handleCommand('complete-copy')).toEqual({ ok: true, mode: 'selecting' });
      expect(commands.clearContent).toHaveBeenCalledWith(true);

      // 未选元素直接 stop-picking 时回到 hidden
      expect(controller.handleCommand('stop-picking')).toEqual({ ok: true, mode: 'hidden' });
      expect(picker.stop).toHaveBeenCalledTimes(1);
    } finally {
      controller.destroy();
    }
  });
});

describe('选完元素后的原生光标守护', () => {
  /** 文档以元素标签开头：此时「光标在文档开头」就等于「光标跑到第一个标签之前」 */
  function createTaggedDoc(): ProseMirrorNode {
    return testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [
        testSchema.node('elementBlock', { blockId: 'snap-1' }),
        testSchema.text(ZERO_WIDTH_SPACE),
      ]),
    ]);
  }

  /** 搭好「刚选完一个元素」的控制器：输入框可见、编辑器已聚焦、光标守护已开启 */
  function setupAfterPick() {
    const controller = new AppController({ picker: createPickerStub() });
    const stub = createEditorStub(undefined, { doc: createTaggedDoc(), focused: true });
    document.body.innerHTML = '<button id="caret-target">确认</button>';
    const button = document.getElementById('caret-target')! as HTMLElement;
    button.getBoundingClientRect = () =>
      ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;

    controller.attachEditor(stub.editor);
    controller.setMode('selecting');
    (
      controller as unknown as {
        handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
      }
    ).handleElementPicked(button, { keepActive: true });

    const endPosition = TextSelection.atEnd(stub.editor.state.doc).from;
    return { controller, ...stub, endPosition };
  }

  /** 模拟浏览器把原生光标重置到段落开头后，ProseMirror 把状态选区也同步到了开头 */
  function simulateNativeCaretReset(editor: Editor) {
    (editor.state as unknown as { selection: TextSelection }).selection = TextSelection.create(
      editor.state.doc,
      1,
    );
    document.dispatchEvent(new Event('selectionchange'));
  }

  it('原生光标被重置到段落开头时，立即把状态选区与原生光标恢复到最后一个标签之后', () => {
    const { controller, editor, view, commands, endPosition } = setupAfterPick();
    try {
      expect(controller.editorVisible).toBe(true);
      commands.setTextSelection.mockClear();
      view.focus.mockClear();

      simulateNativeCaretReset(editor);

      expect(commands.setTextSelection).toHaveBeenCalledWith(endPosition);
      // view.focus() 负责把状态选区写回原生光标（已聚焦时是幂等操作）
      expect(view.focus).toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });

  it('用户主动点击输入框后停止守护，不再覆盖用户自己定位的光标', () => {
    const { controller, editor, view, commands, endPosition } = setupAfterPick();
    const pluginHost = document.createElement('visual-prompt-builder-root');
    document.body.appendChild(pluginHost);
    try {
      controller.attachPluginHost(pluginHost);
      // 用户在输入框内按下鼠标（真实点击会先触发 pointerdown，早于浏览器落点）
      pluginHost.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));

      commands.setTextSelection.mockClear();
      view.focus.mockClear();
      simulateNativeCaretReset(editor);

      expect(commands.setTextSelection).not.toHaveBeenCalledWith(endPosition);
      expect(view.focus).not.toHaveBeenCalled();
    } finally {
      pluginHost.remove();
      controller.destroy();
    }
  });

  it('输入法组合期间不纠正光标，避免打断组合输入', () => {
    const { controller, editor, view, commands, endPosition } = setupAfterPick();
    try {
      view.composing = true;
      commands.setTextSelection.mockClear();
      view.focus.mockClear();

      simulateNativeCaretReset(editor);

      expect(commands.setTextSelection).not.toHaveBeenCalledWith(endPosition);
      expect(view.focus).not.toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });

  it('文档开头是普通文字时不干预光标（位置 1 是正常落点）', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, view, commands } = createEditorStub(undefined, { focused: true });
    try {
      controller.attachEditor(editor);
      controller.open();
      commands.setTextSelection.mockClear();
      view.focus.mockClear();

      // 纯文字文档（createDoc 默认内容为 abc），光标回到开头属于正常操作
      (editor.state as unknown as { selection: TextSelection }).selection = TextSelection.create(
        editor.state.doc,
        1,
      );
      document.dispatchEvent(new Event('selectionchange'));

      expect(commands.setTextSelection).not.toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });

  it('insertSnapshot 在编辑器已聚焦时立即把状态选区同步到原生光标', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, view } = createEditorStub(undefined, { focused: true });
    try {
      controller.attachEditor(editor);
      view.focus.mockClear();

      expect(controller.insertSnapshot(createSnapshot())).toBe(true);

      expect(view.focus).toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });
});

describe('页面路径标签与复制去重', () => {
  function createPathTagDoc(mode: 'normal' | 'compact' | 'normal-doc' = 'normal') {
    return {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'pagePathTag', attrs: { path: '/orders?tab=1' } },
            { type: 'text', text: `${ZERO_WIDTH_SPACE}把按钮改为圆角` },
          ],
        },
      ],
    } as JSONContent;
  }

  it('已手动插入路径标签时，详细模式不再自动附带开头路径行且只出现一次', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders?tab=1',
      copyMode: 'normal',
    });
    const { editor } = createEditorStub(createPathTagDoc());
    try {
      controller.attachEditor(editor);
      controller.open();
      const prepared = controller.prepareCopy();
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(prepared.copyText).toBe('/orders?tab=1\n\n把按钮改为圆角');
      expect(prepared.copyText).not.toContain('页面路径:');
      expect(prepared.copyText.split('/orders?tab=1')).toHaveLength(2);
    } finally {
      controller.destroy();
    }
  });

  it('已手动插入路径标签时，简洁模式不再自动附带开头路径行且保持单行紧凑', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders?tab=1',
      copyMode: 'compact',
    });
    const { editor } = createEditorStub(createPathTagDoc());
    try {
      controller.attachEditor(editor);
      controller.open();
      const prepared = controller.prepareCopy();
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(prepared.copyText).toBe('/orders?tab=1\n把按钮改为圆角');
      expect(prepared.copyText).not.toContain('页面路径:');
      expect(prepared.copyText).not.toContain('\n\n');
      expect(prepared.copyText.split('/orders?tab=1')).toHaveLength(2);
    } finally {
      controller.destroy();
    }
  });

  it('仅插入路径标签也可复制，内容为路径文本', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/orders?tab=1',
    });
    const { editor } = createEditorStub({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'pagePathTag', attrs: { path: '/orders?tab=1' } },
            { type: 'text', text: ZERO_WIDTH_SPACE },
          ],
        },
      ],
    });
    try {
      controller.attachEditor(editor);
      controller.open();
      const prepared = controller.prepareCopy();
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(prepared.copyText).toBe('/orders?tab=1');
    } finally {
      controller.destroy();
    }
  });
});

describe('复制模式切换', () => {
  function createModeSnapshot(): ElementSnapshot {
    return {
      ...createSnapshot(),
      id: 'mode-snap',
      tagName: 'div',
      text: '卡片文本',
      html: '<div id="card" class="card" style="color: red"><div><span>深层文本</span></div></div>',
      cssStyles: 'div#card { display: flex; color: red; }',
      compactHtml: '<div id="card"><div>…</div></div>',
    };
  }

  function createModeEditorStub() {
    const snapshot = createModeSnapshot();
    return createEditorStub({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'elementBlock', attrs: { blockId: snapshot.id, snapshot } },
            { type: 'text', text: `${ZERO_WIDTH_SPACE}改一下样式` },
          ],
        },
      ],
    });
  }

  it('默认使用简洁模式，输出一层闭合 HTML 且不含 CSS', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/card',
    });
    const { editor } = createModeEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();

      expect(controller.getCopyMode()).toBe('compact');
      const prepared = controller.prepareCopy();
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(prepared.copyText.startsWith('页面路径: /card\n【元素 1】')).toBe(true);
      expect(prepared.copyText).not.toContain('\n\n');
      expect(prepared.copyText).toContain('HTML：<div id="card"><div>…</div></div>');
      expect(prepared.copyText).not.toContain('CSS：');
      expect(prepared.copyText).not.toContain('style=');
      expect(prepared.copyText).not.toContain('class=');
    } finally {
      controller.destroy();
    }
  });

  it('已保存的详细模式（normal）构造后仍输出 CSS 与默认层级 HTML', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/card',
      copyMode: 'normal',
    });
    const { editor } = createModeEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();

      expect(controller.getCopyMode()).toBe('normal');
      const prepared = controller.prepareCopy();
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      expect(prepared.copyText).toContain('页面路径: /card\n\n');
      expect(prepared.copyText).toContain('CSS：div#card { display: flex; color: red; }');
      expect(prepared.copyText).toContain('<span>深层文本</span>');
      expect(prepared.copyText).not.toContain('style=');
      expect(prepared.copyText).not.toContain('class=');
    } finally {
      controller.destroy();
    }
  });

  it('构造时可指定简洁模式，prepare-copy 与 copyPrompt 均走当前模式', async () => {
    const copyText = vi.fn(async () => true);
    const controller = new AppController({
      picker: createPickerStub(),
      copyText,
      getPagePath: () => '/card',
      copyMode: 'compact',
    });
    const { editor } = createModeEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();

      const response = controller.handleCommand('prepare-copy');
      expect(response.ok).toBe(true);
      expect(response.copyText).toBe(
        '页面路径: /card\n【元素 1】标签：div 文本：卡片文本\nHTML：<div id="card"><div>…</div></div>\n改一下样式',
      );
      expect(response.copyText).not.toContain('CSS：');
      expect(response.copyText).not.toContain('style=');
      expect(response.copyText).not.toContain('深层文本');
      expect(response.copyText).not.toContain('\n\n');

      await controller.copyPrompt();
      expect(copyText).toHaveBeenCalledTimes(1);
      const copied = (copyText.mock.calls[0] as unknown as [string])[0];
      expect(copied).toBe(response.copyText);
      expect(copied).not.toMatch(/\n\s*\n/);
    } finally {
      controller.destroy();
    }
  });

  it('setCopyMode 支持热切换并规范化非法值', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      getPagePath: () => '/card',
    });
    const { editor } = createModeEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();

      controller.setCopyMode('compact');
      expect(controller.getCopyMode()).toBe('compact');
      const compact = controller.prepareCopy();
      expect(compact.ok).toBe(true);
      if (compact.ok) {
        expect(compact.copyText).not.toContain('CSS：');
        expect(compact.copyText.startsWith('页面路径: /card\n【元素 1】')).toBe(true);
      }

      controller.setCopyMode('normal');
      expect(controller.getCopyMode()).toBe('normal');
      const normal = controller.prepareCopy();
      expect(normal.ok).toBe(true);
      if (normal.ok) {
        expect(normal.copyText).toContain('CSS：');
        expect(normal.copyText.startsWith('页面路径: /card\n\n【元素 1】')).toBe(true);
      }

      controller.setCopyMode('unknown' as never);
      expect(controller.getCopyMode()).toBe('compact');
    } finally {
      controller.destroy();
    }
  });
});

describe('AppController 元素截图', () => {
  it('未选择元素时截图返回 false 并提示，不写入内容', async () => {
    const captureScreenshot = vi.fn();
    const controller = new AppController({
      picker: createPickerStub(),
      captureScreenshot,
    });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.open();
      controller.onToast(toast);
      calls.length = 0;

      expect(controller.hasScreenshotTarget()).toBe(false);
      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(false);
      expect(captureScreenshot).not.toHaveBeenCalled();
      expect(calls).toHaveLength(0);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ message: '请先选择一个页面元素再截图' }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('选择元素后对最近选中元素截图，把缩略图节点追加到文档末尾并复制图片到剪贴板', async () => {
    const clipboardBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const captureScreenshot = vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      width: 160,
      height: 90,
      clipboardBlob,
    }));
    const copyImage = vi.fn(async () => true);
    const controller = new AppController({
      picker: createPickerStub(),
      captureScreenshot,
      copyImage,
    });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      document.body.innerHTML = '<button id="shot-target">截图目标</button>';
      const button = document.getElementById('shot-target')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
      controller.attachEditor(editor);
      controller.startPicking();
      controller.onToast(toast);

      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });
      expect(controller.hasScreenshotTarget()).toBe(true);
      expect(controller.getHasScreenshotTargetSnapshot()).toBe(true);
      calls.length = 0;

      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(true);
      expect(captureScreenshot).toHaveBeenCalledWith(button, { pluginRoot: null });

      const insertCalls = calls.filter((call) => call.type === 'insertContentAt');
      expect(insertCalls).toHaveLength(1);
      const expectedEnd = TextSelection.atEnd(editor.state.doc).from;
      expect(insertCalls[0]).toMatchObject({
        args: [
          expectedEnd,
          [
            {
              type: 'screenshotBlock',
              attrs: {
                screenshot: {
                  dataUrl: 'data:image/jpeg;base64,AAAA',
                  width: 160,
                  height: 90,
                  tagName: 'button',
                },
              },
            },
            { type: 'text', text: ZERO_WIDTH_SPACE },
          ],
          { updateSelection: false },
        ],
      });
      expect(copyImage).toHaveBeenCalledWith({
        blob: clipboardBlob,
        dataUrl: 'data:image/jpeg;base64,AAAA',
      });
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: '已保存 <button> 元素截图并复制到剪贴板',
          tone: 'success',
        }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('截图成功但复制图片到剪贴板失败时仍保留缩略图并给出明确提示', async () => {
    const captureScreenshot = vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      width: 160,
      height: 90,
    }));
    const copyImage = vi.fn(async () => false);
    const controller = new AppController({
      picker: createPickerStub(),
      captureScreenshot,
      copyImage,
    });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      document.body.innerHTML = '<button id="shot-copy-fail">截图目标</button>';
      const button = document.getElementById('shot-copy-fail')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
      controller.attachEditor(editor);
      controller.startPicking();
      controller.onToast(toast);

      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });
      calls.length = 0;

      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(true);
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(1);
      expect(copyImage).toHaveBeenCalledWith({
        blob: undefined,
        dataUrl: 'data:image/jpeg;base64,AAAA',
      });
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: '已保存 <button> 元素截图，但复制图片到剪贴板失败',
          tone: 'info',
        }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('截图失败时给出错误提示且不插入节点', async () => {
    const captureScreenshot = vi.fn(async () => {
      throw new Error('无法截取当前标签页');
    });
    const controller = new AppController({ picker: createPickerStub(), captureScreenshot });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      document.body.innerHTML = '<div id="shot-fail">目标</div>';
      const target = document.getElementById('shot-fail')!;
      target.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 40, bottom: 40, width: 30, height: 20, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
      controller.attachEditor(editor);
      controller.startPicking();
      controller.onToast(toast);
      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(target, { keepActive: true });
      calls.length = 0;

      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(false);
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(0);
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: '无法截取当前标签页', tone: 'error' }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('最近选中元素被移除后禁止截图并清理状态', async () => {
    const captureScreenshot = vi.fn();
    const controller = new AppController({ picker: createPickerStub(), captureScreenshot });
    const { editor } = createEditorStub();
    try {
      document.body.innerHTML = '<span id="shot-gone">消失</span>';
      const target = document.getElementById('shot-gone')!;
      target.getBoundingClientRect = () =>
        ({ left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      controller.attachEditor(editor);
      controller.startPicking();
      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(target, { keepActive: true });
      target.remove();

      expect(controller.hasScreenshotTarget()).toBe(false);
      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(false);
      expect(captureScreenshot).not.toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });

  it('删除编辑器中最后一个元素标签后清空截图目标并禁用截图，撤销后可恢复', async () => {
    const captureScreenshot = vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,CCCC',
      width: 120,
      height: 60,
    }));
    const copyImage = vi.fn(async () => true);
    const controller = new AppController({
      picker: createPickerStub(),
      captureScreenshot,
      copyImage,
    });
    const { editor } = createEditorStub();
    const toast = vi.fn();
    const subscriber = vi.fn();
    try {
      document.body.innerHTML = '<div id="el-a">A</div><div id="el-b">B</div>';
      const elA = document.getElementById('el-a')!;
      const elB = document.getElementById('el-b')!;
      const rect = () =>
        ({ left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      elA.getBoundingClientRect = rect;
      elB.getBoundingClientRect = rect;

      controller.attachEditor(editor);
      controller.startPicking();
      controller.onToast(toast);
      controller.subscribe(subscriber);

      const pick = (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked.bind(controller);
      pick(elA, { keepActive: true });
      pick(elB, { keepActive: true });
      const [idA, idB] = Array.from(
        (controller as unknown as { selectedElements: Map<string, Element> }).selectedElements.keys(),
      );
      expect(idA).toBeTruthy();
      expect(idB).toBeTruthy();

      // 删除最后一个元素 B 后，截图目标自动回退到剩余的 A
      subscriber.mockClear();
      controller.syncSelectedBlocks([idA!]);
      expect(controller.hasScreenshotTarget()).toBe(true);
      expect(subscriber).toHaveBeenCalled();
      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(true);
      expect(captureScreenshot).toHaveBeenLastCalledWith(elA, { pluginRoot: null });

      // 删除所有元素标签并退出选择模式后，截图目标清空并通知订阅者禁用按钮
      subscriber.mockClear();
      captureScreenshot.mockClear();
      controller.syncSelectedBlocks([]);
      controller.stopPicking();
      expect(controller.hasScreenshotTarget()).toBe(false);
      expect(controller.getHasScreenshotTargetSnapshot()).toBe(false);
      expect(subscriber).toHaveBeenCalled();
      await expect(controller.captureScreenshotForLastSelected()).resolves.toBe(false);
      expect(captureScreenshot).not.toHaveBeenCalled();
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: '请先选择一个页面元素再截图', tone: 'info' }),
      );

      // 撤销恢复元素标签后，截图目标自动恢复
      controller.syncSelectedBlocks([idA!]);
      expect(controller.hasScreenshotTarget()).toBe(true);
    } finally {
      controller.destroy();
    }
  });

  it('清空编辑器或完成复制后也会清空截图目标', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor } = createEditorStub();
    const subscriber = vi.fn();
    try {
      document.body.innerHTML = '<div id="el-clear">C</div>';
      const el = document.getElementById('el-clear')!;
      el.getBoundingClientRect = () =>
        ({ left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      controller.attachEditor(editor);
      controller.startPicking();
      controller.subscribe(subscriber);
      const pick = (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked.bind(controller);

      pick(el, { keepActive: false });
      expect(controller.hasScreenshotTarget()).toBe(true);
      subscriber.mockClear();
      controller.clear();
      expect(controller.hasScreenshotTarget()).toBe(false);
      expect(subscriber).toHaveBeenCalled();

      pick(el, { keepActive: false });
      expect(controller.hasScreenshotTarget()).toBe(true);
      subscriber.mockClear();
      controller.completeCopy(10);
      expect(controller.hasScreenshotTarget()).toBe(false);
      expect(subscriber).toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });
});

describe('AppController 清空与截图快捷键', () => {
  it('默认 Alt+Shift+C 在编辑器打开时清空内容并阻止默认行为', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.open();
      controller.onToast(toast);
      calls.length = 0;

      const event = pressKeys({ code: 'KeyC', key: 'c', altKey: true, shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(true);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('已清空编辑器') }),
      );
    } finally {
      controller.destroy();
    }
  });

  it('编辑器隐藏时清空快捷键仍拦截页面事件，并清空内容、已选元素与弹出 Toast', () => {
    const selectedOverlay = {
      update: vi.fn(),
      destroy: vi.fn(),
    };
    const controller = new AppController({ picker: createPickerStub(), selectedOverlay });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      document.body.innerHTML = '<button id="hidden-clear-target">提交</button>';
      const button = document.getElementById('hidden-clear-target')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      controller.onToast(toast);
      controller.startPicking();
      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });
      controller.close();
      expect(controller.mode).toBe('hidden');
      expect(controller.isElementSelected(button)).toBe(true);
      calls.length = 0;
      toast.mockClear();

      const event = pressKeys({ code: 'KeyC', key: 'c', altKey: true, shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(true);
      expect(controller.isElementSelected(button)).toBe(false);
      expect(Array.from(selectedOverlay.update.mock.calls.at(-1)?.[0] as Iterable<Element>)).toEqual([]);
      expect(selectedOverlay.update.mock.calls.at(-1)?.[1]).toBe(false);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('已清空编辑器') }),
      );
      expect(controller.mode).toBe('hidden');
    } finally {
      controller.destroy();
    }
  });

  it('selecting 且输入框尚未展开时清空快捷键仍生效并保持选择状态', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.onToast(toast);
      controller.startPicking();
      expect(controller.mode).toBe('selecting');
      expect(controller.editorVisible).toBe(false);
      calls.length = 0;

      const event = pressKeys({ code: 'KeyC', key: 'c', altKey: true, shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(true);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('已清空编辑器') }),
      );
      expect(controller.mode).toBe('selecting');
      expect(controller.editorVisible).toBe(false);
    } finally {
      controller.destroy();
    }
  });

  it('area-selecting 且输入框尚未展开时清空快捷键仍生效并保持范围选择状态', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      areaPicker: createAreaPickerStub(),
    });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.onToast(toast);
      controller.startAreaSelecting();
      expect(controller.mode).toBe('area-selecting');
      expect(controller.editorVisible).toBe(false);
      calls.length = 0;

      const event = pressKeys({ code: 'KeyC', key: 'c', altKey: true, shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(true);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('已清空编辑器') }),
      );
      expect(controller.mode).toBe('area-selecting');
      expect(controller.editorVisible).toBe(false);
    } finally {
      controller.destroy();
    }
  });

  it('默认 Alt+Shift+S 对上一个选中元素截图并加入输入框', async () => {
    const captureScreenshot = vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,BBBB',
      width: 140,
      height: 70,
    }));
    const controller = new AppController({ picker: createPickerStub(), captureScreenshot });
    const { editor, calls } = createEditorStub();
    try {
      document.body.innerHTML = '<button id="key-shot">快捷键截图</button>';
      const button = document.getElementById('key-shot')! as HTMLElement;
      button.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
      controller.attachEditor(editor);
      controller.startPicking();
      (
        controller as unknown as {
          handleElementPicked: (element: Element, options: { keepActive: boolean }) => void;
        }
      ).handleElementPicked(button, { keepActive: true });

      const event = pressKeys({ code: 'KeyS', key: 's', altKey: true, shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => {
        const inserts = calls.filter((call) => call.type === 'insertContentAt');
        expect(inserts).toHaveLength(2);
        expect(inserts[1]).toMatchObject({
          args: [
            expect.any(Number),
            [
              {
                type: 'screenshotBlock',
                attrs: {
                  screenshot: {
                    dataUrl: 'data:image/jpeg;base64,BBBB',
                    width: 140,
                    height: 70,
                    tagName: 'button',
                  },
                },
              },
              { type: 'text', text: ZERO_WIDTH_SPACE },
            ],
            { updateSelection: false },
          ],
        });
      });
      expect(captureScreenshot).toHaveBeenCalledWith(button, { pluginRoot: null });
    } finally {
      controller.destroy();
    }
  });

  it('未选择元素时按截图快捷键不插入节点并给出提示', async () => {
    const captureScreenshot = vi.fn();
    const controller = new AppController({ picker: createPickerStub(), captureScreenshot });
    const { editor, calls } = createEditorStub();
    const toast = vi.fn();
    try {
      controller.attachEditor(editor);
      controller.open();
      controller.onToast(toast);
      calls.length = 0;

      const event = pressKeys({ code: 'KeyS', key: 's', altKey: true, shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => {
        expect(toast).toHaveBeenCalledWith(
          expect.objectContaining({ message: '请先选择一个页面元素再截图' }),
        );
      });
      expect(captureScreenshot).not.toHaveBeenCalled();
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(0);
    } finally {
      controller.destroy();
    }
  });

  it('支持自定义清空与截图快捷键，并可通过 setter 热切换', () => {
    const customClear: ShortcutConfig = {
      code: 'KeyL',
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    };
    const customScreenshot: ShortcutConfig = {
      code: 'KeyP',
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    };
    const controller = new AppController({
      picker: createPickerStub(),
      clearShortcut: customClear,
      screenshotShortcut: customScreenshot,
    });
    const { editor, calls } = createEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();
      calls.length = 0;

      const defaultClear = pressKeys({ code: 'KeyC', key: 'c', altKey: true, shiftKey: true });
      expect(defaultClear.defaultPrevented).toBe(false);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(false);

      const customClearEvent = pressKeys({
        code: 'KeyL',
        key: 'l',
        ctrlKey: true,
        altKey: true,
      });
      expect(customClearEvent.defaultPrevented).toBe(true);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(true);

      controller.setClearShortcut({
        code: 'KeyU',
        ctrl: true,
        alt: true,
        shift: false,
        meta: false,
      });
      calls.length = 0;
      const oldCustom = pressKeys({ code: 'KeyL', key: 'l', ctrlKey: true, altKey: true });
      expect(oldCustom.defaultPrevented).toBe(false);
      const newCustom = pressKeys({ code: 'KeyU', key: 'u', ctrlKey: true, altKey: true });
      expect(newCustom.defaultPrevented).toBe(true);
      expect(calls.some((call) => call.type === 'clearContent')).toBe(true);

      controller.setScreenshotShortcut(customScreenshot);
      const customShot = pressKeys({ code: 'KeyP', key: 'p', ctrlKey: true, altKey: true });
      expect(customShot.defaultPrevented).toBe(true);
    } finally {
      controller.destroy();
    }
  });
});

describe('AppController 呼出/收起输入框面板快捷键', () => {
  it('hidden 状态下按 Alt+Shift+E 显示并聚焦输入框，进入普通编辑态而非选择模式', () => {
    vi.useFakeTimers();
    const picker = createPickerStub();
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker, areaPicker });
    const { editor, view, commands } = createEditorStub();
    try {
      controller.attachEditor(editor);
      const event = pressPanelShortcut();
      expect(event.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);
      expect(picker.start).not.toHaveBeenCalled();
      expect(areaPicker.start).not.toHaveBeenCalled();

      vi.advanceTimersByTime(0);
      expect(commands.focus).toHaveBeenCalledWith(null, { scrollIntoView: false });
      expect(view.focus).toHaveBeenCalled();
    } finally {
      controller.destroy();
      vi.useRealTimers();
    }
  });

  it('editing 已显示时再次按下收起为 hidden，编辑器聚焦时也可触发', () => {
    const controller = new AppController({ picker: createPickerStub() });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('button');
    shadow.appendChild(inner);
    try {
      controller.attachPluginHost(host);
      controller.open();
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);

      const closeEvent = new KeyboardEvent('keydown', {
        code: 'KeyE',
        key: 'e',
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      inner.dispatchEvent(closeEvent);
      expect(closeEvent.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);

      const openEvent = new KeyboardEvent('keydown', {
        code: 'KeyE',
        key: 'e',
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      inner.dispatchEvent(openEvent);
      expect(openEvent.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);
    } finally {
      controller.destroy();
      host.remove();
    }
  });

  it('选择与范围选择态按下：已显示时收起并退出选择，隐藏时切到普通编辑态', () => {
    const picker = createPickerStub();
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker, areaPicker });
    try {
      controller.open();
      controller.togglePicking();
      expect(controller.mode).toBe('selecting');
      expect(controller.editorVisible).toBe(true);
      picker.stop.mockClear();
      pressPanelShortcut();
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);
      expect(picker.stop).toHaveBeenCalled();

      controller.open();
      controller.toggleAreaSelecting();
      expect(controller.mode).toBe('area-selecting');
      expect(controller.editorVisible).toBe(true);
      areaPicker.stop.mockClear();
      pressPanelShortcut();
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);
      expect(areaPicker.stop).toHaveBeenCalled();

      // 从 hidden 直接进入选择模式时输入框尚未显示，按面板快捷键应显示并回到普通编辑态
      controller.startPicking();
      expect(controller.mode).toBe('selecting');
      expect(controller.editorVisible).toBe(false);
      picker.stop.mockClear();
      pressPanelShortcut();
      expect(controller.mode).toBe('editing');
      expect(controller.editorVisible).toBe(true);
      expect(picker.stop).toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });

  it('支持自定义面板快捷键与 setter 热切换，并忽略组合输入与长按重复事件', () => {
    const customPanel: ShortcutConfig = {
      code: 'KeyK',
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    };
    const controller = new AppController({
      picker: createPickerStub(),
      panelShortcut: customPanel,
    });
    try {
      const composingEvent = pressPanelShortcut({ isComposing: true });
      expect(composingEvent.defaultPrevented).toBe(false);
      expect(controller.mode).toBe('hidden');

      const repeatEvent = pressPanelShortcut({ repeat: true });
      expect(repeatEvent.defaultPrevented).toBe(false);
      expect(controller.mode).toBe('hidden');

      const defaultEvent = pressPanelShortcut();
      expect(defaultEvent.defaultPrevented).toBe(false);
      expect(controller.mode).toBe('hidden');

      const customEvent = pressKeys({ code: 'KeyK', key: 'k', ctrlKey: true, altKey: true });
      expect(customEvent.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('editing');

      controller.setPanelShortcut({
        code: 'KeyJ',
        ctrl: true,
        alt: true,
        shift: false,
        meta: false,
      });
      controller.close();
      const oldCustom = pressKeys({ code: 'KeyK', key: 'k', ctrlKey: true, altKey: true });
      expect(oldCustom.defaultPrevented).toBe(false);
      expect(controller.mode).toBe('hidden');

      const newCustom = pressKeys({ code: 'KeyJ', key: 'j', ctrlKey: true, altKey: true });
      expect(newCustom.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('editing');
    } finally {
      controller.destroy();
    }
  });

  it('不再改变现有 Alt+Shift+X 等快捷键的行为', () => {
    const picker = createPickerStub();
    const controller = new AppController({ picker });
    try {
      const pickEvent = pressShortcut();
      expect(pickEvent.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('selecting');
      expect(picker.start).toHaveBeenCalledTimes(1);

      const panelEvent = pressPanelShortcut();
      expect(panelEvent.defaultPrevented).toBe(true);
      // 隐藏面板的选择态按面板快捷键回到普通编辑态，同时停掉选择器
      expect(controller.mode).toBe('editing');
      expect(picker.stop).toHaveBeenCalled();
    } finally {
      controller.destroy();
    }
  });
});

describe('AppController 范围选择模式', () => {
  function createAreaPickerStub() {
    return {
      start: vi.fn(),
      stop: vi.fn(),
      destroy: vi.fn(),
    };
  }

  it('范围选择模式与单选模式互斥，可通过再次切换或 Esc 退出', () => {
    const picker = createPickerStub();
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker, areaPicker });
    try {
      controller.open();
      expect(controller.mode).toBe('editing');

      areaPicker.stop.mockClear();
      areaPicker.start.mockClear();
      picker.start.mockClear();
      picker.stop.mockClear();

      controller.toggleAreaSelecting();
      expect(controller.mode).toBe('area-selecting');
      expect(areaPicker.start).toHaveBeenCalledTimes(1);
      expect(picker.start).not.toHaveBeenCalled();
      expect(areaPicker.stop).not.toHaveBeenCalled();

      // 切到单选模式时自动关闭范围选择模式
      controller.togglePicking();
      expect(controller.mode).toBe('selecting');
      expect(areaPicker.stop).toHaveBeenCalledTimes(1);
      expect(picker.start).toHaveBeenCalledTimes(1);

      // 再切回范围模式时自动关闭单选模式
      picker.stop.mockClear();
      areaPicker.start.mockClear();
      controller.toggleAreaSelecting();
      expect(controller.mode).toBe('area-selecting');
      expect(picker.stop).toHaveBeenCalledTimes(1);
      expect(areaPicker.start).toHaveBeenCalledTimes(1);

      // Esc 退出范围选择模式，输入框可见时回到 editing
      areaPicker.stop.mockClear();
      const esc = pressKeys({ key: 'Escape', code: 'Escape' });
      expect(esc.defaultPrevented).toBe(true);
      expect(controller.mode).toBe('editing');
      expect(areaPicker.stop).toHaveBeenCalledTimes(1);

      // 从 hidden 直接进入范围模式，未选中元素退出后回到 hidden
      controller.close();
      controller.startAreaSelecting();
      expect(controller.mode).toBe('area-selecting');
      expect(controller.editorVisible).toBe(false);
      controller.stopAreaSelecting();
      expect(controller.mode).toBe('hidden');
      expect(controller.editorVisible).toBe(false);
    } finally {
      controller.destroy();
      expect(areaPicker.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('范围框选批量插入：逐个追加元素标签、统一锚点并保持范围选择模式', () => {
    const areaPicker = createAreaPickerStub();
    const controller = new AppController({ picker: createPickerStub(), areaPicker });
    const { editor, calls } = createEditorStub();
    try {
      document.body.innerHTML = `
        <div id="card-a"><button id="btn-a">A</button></div>
        <div id="card-b"><span id="txt-b">B</span></div>
      `;
      const cardA = document.getElementById('card-a')! as HTMLElement;
      const cardB = document.getElementById('card-b')! as HTMLElement;
      cardA.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
      cardB.getBoundingClientRect = () =>
        ({ left: 200, top: 30, right: 320, bottom: 80, width: 120, height: 50, x: 200, y: 30, toJSON: () => ({}) }) as DOMRect;

      controller.attachEditor(editor);
      const anchors: PickAnchor[] = [];
      controller.onPickAnchor((anchor) => anchors.push(anchor));
      const toast = vi.fn();
      controller.onToast(toast);

      controller.startAreaSelecting();
      expect(controller.editorVisible).toBe(false);

      (
        controller as unknown as {
          handleAreaSelected: (
            elements: Element[],
            rect: { left: number; top: number; right: number; bottom: number },
          ) => void;
        }
      ).handleAreaSelected([cardA, cardB], { left: 50, top: 50, right: 450, bottom: 350 });

      const inserts = calls.filter((call) => call.type === 'insertContentAt');
      expect(inserts).toHaveLength(2);
      const expectedEnd = TextSelection.atEnd(editor.state.doc).from;
      for (const insert of inserts) {
        expect(insert).toMatchObject({
          type: 'insertContentAt',
          args: [
            expectedEnd,
            [
              expect.objectContaining({ type: 'elementBlock' }),
              { type: 'text', text: `${ZERO_WIDTH_SPACE} ` },
            ],
            { updateSelection: false },
          ],
        });
      }
      const selections = calls.filter((call) => call.type === 'setTextSelection');
      expect(selections).toHaveLength(2);
      for (const selection of selections) {
        expect(selection).toMatchObject({
          type: 'setTextSelection',
          args: [expectedEnd + 3],
        });
      }
      expect(controller.isElementSelected(cardA)).toBe(true);
      expect(controller.isElementSelected(cardB)).toBe(true);
      expect(controller.editorVisible).toBe(true);
      expect(controller.mode).toBe('area-selecting');
      expect(anchors).toEqual([
        { left: 10, top: 20, right: 320, bottom: 80, width: 310, height: 60 },
      ]);
      expect(toast).toHaveBeenLastCalledWith({ message: '已插入 2 个元素', tone: 'success' });

      // 重复框选已选元素不会重复插入，给出轻量提示
      (
        controller as unknown as {
          handleAreaSelected: (
            elements: Element[],
            rect: { left: number; top: number; right: number; bottom: number },
          ) => void;
        }
      ).handleAreaSelected([cardA, cardB], { left: 50, top: 50, right: 450, bottom: 350 });
      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(2);
      expect(toast).toHaveBeenLastCalledWith({ message: '未选中任何元素', tone: 'info' });
    } finally {
      controller.destroy();
    }
  });

  it('范围框选未命中任何元素时不插入、不展示输入框，仅给出轻量提示', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      areaPicker: createAreaPickerStub(),
    });
    const { editor, calls } = createEditorStub();
    try {
      controller.attachEditor(editor);
      const toast = vi.fn();
      controller.onToast(toast);
      controller.startAreaSelecting();

      (
        controller as unknown as {
          handleAreaSelected: (
            elements: Element[],
            rect: { left: number; top: number; right: number; bottom: number },
          ) => void;
        }
      ).handleAreaSelected([], { left: 0, top: 0, right: 100, bottom: 100 });

      expect(calls.filter((call) => call.type === 'insertContentAt')).toHaveLength(0);
      expect(controller.editorVisible).toBe(false);
      expect(controller.mode).toBe('area-selecting');
      expect(toast).toHaveBeenLastCalledWith({ message: '未选中任何元素', tone: 'info' });
    } finally {
      controller.destroy();
    }
  });

  it('setAreaSelectScope 支持热切换并规范化非法值', () => {
    const controller = new AppController({
      picker: createPickerStub(),
      areaPicker: createAreaPickerStub(),
    });
    try {
      expect(controller.getAreaSelectScope()).toBe('top-level');
      controller.setAreaSelectScope('all');
      expect(controller.getAreaSelectScope()).toBe('all');
      controller.setAreaSelectScope('weird' as never);
      expect(controller.getAreaSelectScope()).toBe('top-level');
    } finally {
      controller.destroy();
    }
  });

  it('构造时可指定初始范围选择策略并规范化', () => {
    const allController = new AppController({
      picker: createPickerStub(),
      areaPicker: createAreaPickerStub(),
      areaSelectScope: 'all',
    });
    const invalidController = new AppController({
      picker: createPickerStub(),
      areaPicker: createAreaPickerStub(),
      areaSelectScope: 'unknown' as never,
    });
    try {
      expect(allController.getAreaSelectScope()).toBe('all');
      expect(invalidController.getAreaSelectScope()).toBe('top-level');
    } finally {
      allController.destroy();
      invalidController.destroy();
    }
  });
});
