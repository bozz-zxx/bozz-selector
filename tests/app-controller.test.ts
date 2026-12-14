import type { Editor, JSONContent } from '@tiptap/core';
import { Schema } from '@tiptap/pm/model';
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
  },
});

function createDoc(text = 'abc') {
  return testSchema.node('doc', null, [
    testSchema.node('paragraph', null, [testSchema.text(text)]),
  ]);
}

/** 轻量 editor stub：只实现 insertSnapshot / focus / copy 路径用到的方法 */
function createEditorStub(docJson?: JSONContent) {
  const calls: Array<{ type: string; args: unknown[] }> = [];
  let currentJson: JSONContent = docJson ?? {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'abc' }] }],
  };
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
    hasFocus: vi.fn(() => false),
    focus: vi.fn(),
    dom: document.createElement('div'),
  };
  const commands = {
    focus: vi.fn(),
    clearContent: vi.fn((_emitUpdate?: boolean) => {
      currentJson = { type: 'doc', content: [{ type: 'paragraph' }] };
      return true;
    }),
  };
  const editor = {
    isDestroyed: false,
    state: { doc: createDoc() },
    view,
    commands,
    chain: () => chain,
    getJSON: vi.fn(() => currentJson),
  } as unknown as Editor;
  return { editor, calls, view, commands };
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

  it('打开编辑器时自动聚焦，但输入法组合期间 60ms 兜底不调用 view.focus()', () => {
    vi.useFakeTimers();
    const controller = new AppController({ picker: createPickerStub() });
    const { editor, view, commands } = createEditorStub();
    try {
      controller.attachEditor(editor);
      controller.open();
      vi.advanceTimersByTime(0);
      expect(commands.focus).toHaveBeenCalledWith(null, { scrollIntoView: false });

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
      expect(copied.startsWith('页面路径: /checkout?step=2\n\n')).toBe(true);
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
        copyText: '页面路径: /dashboard?v=2\n\n优化导航栏样式',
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
