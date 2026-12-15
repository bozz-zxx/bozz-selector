import type { Editor } from '@tiptap/core';
import { Schema } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppController } from '../entrypoints/content/app-controller';
import { subscribePagePathChanges } from '../entrypoints/content/editor/page-path-sync';

const originalNavigation = Object.getOwnPropertyDescriptor(window, 'navigation');

function installNavigation(): EventTarget {
  const navigation = new EventTarget();
  Object.defineProperty(window, 'navigation', {
    value: navigation,
    configurable: true,
    writable: true,
  });
  return navigation;
}

function restoreNavigation(): void {
  if (originalNavigation) {
    Object.defineProperty(window, 'navigation', originalNavigation);
  } else {
    delete (window as Window & { navigation?: unknown }).navigation;
  }
}

afterEach(() => {
  restoreNavigation();
  vi.useRealTimers();
});

describe('subscribePagePathChanges', () => {
  it('Navigation API 导航后立即更新路径，不滞后一次', () => {
    const navigation = installNavigation();
    let currentPath = '/orders?tab=1';
    const changes: string[] = [];
    const unsubscribe = subscribePagePathChanges({
      getPath: () => currentPath,
      onChange: (path) => changes.push(path),
    });

    try {
      // 真实浏览器顺序：navigate 在 URL 更新前触发，currententrychange 在更新后触发
      navigation.dispatchEvent(new Event('navigate'));
      expect(changes).toEqual([]);
      currentPath = '/checkout?step=2';
      navigation.dispatchEvent(new Event('currententrychange'));
      expect(changes).toEqual(['/checkout?step=2']);

      // 连续切页每次都立即更新，不会累计滞后
      navigation.dispatchEvent(new Event('navigate'));
      currentPath = '/settings/profile';
      navigation.dispatchEvent(new Event('currententrychange'));
      expect(changes).toEqual(['/checkout?step=2', '/settings/profile']);
    } finally {
      unsubscribe();
    }
  });

  it('popstate / hashchange / focus / visibilitychange 都能刷新路径，并去重相同路径', () => {
    installNavigation();
    let currentPath = '/a';
    const onChange = vi.fn();
    const unsubscribe = subscribePagePathChanges({
      getPath: () => currentPath,
      onChange,
    });

    try {
      window.dispatchEvent(new Event('popstate'));
      expect(onChange).not.toHaveBeenCalled();

      currentPath = '/b';
      window.dispatchEvent(new Event('popstate'));
      expect(onChange).toHaveBeenLastCalledWith('/b');

      currentPath = '/c';
      window.dispatchEvent(new Event('hashchange'));
      expect(onChange).toHaveBeenLastCalledWith('/c');

      currentPath = '/d';
      window.dispatchEvent(new Event('focus'));
      expect(onChange).toHaveBeenLastCalledWith('/d');

      currentPath = '/e';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(onChange).toHaveBeenLastCalledWith('/e');

      currentPath = '/f';
      window.dispatchEvent(new Event('pageshow'));
      expect(onChange).toHaveBeenLastCalledWith('/f');

      expect(onChange).toHaveBeenCalledTimes(5);
    } finally {
      unsubscribe();
    }
  });

  it('取消订阅后不再响应导航事件', () => {
    const navigation = installNavigation();
    let currentPath = '/a';
    const onChange = vi.fn();
    const unsubscribe = subscribePagePathChanges({
      getPath: () => currentPath,
      onChange,
    });

    unsubscribe();
    currentPath = '/b';
    navigation.dispatchEvent(new Event('currententrychange'));
    window.dispatchEvent(new Event('popstate'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('不支持 Navigation API 时通过轮询兜底捕捉 pushState / replaceState', () => {
    vi.useFakeTimers();
    delete (window as Window & { navigation?: unknown }).navigation;
    let currentPath = '/a';
    const onChange = vi.fn();
    const unsubscribe = subscribePagePathChanges({
      getPath: () => currentPath,
      onChange,
      pollIntervalMs: 100,
    });

    try {
      vi.advanceTimersByTime(100);
      expect(onChange).not.toHaveBeenCalled();

      currentPath = '/b';
      vi.advanceTimersByTime(100);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith('/b');
    } finally {
      unsubscribe();
    }

    currentPath = '/c';
    vi.advanceTimersByTime(500);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
    pagePathTag: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { path: { default: '' } },
    },
  },
});

function createEditorStub() {
  const doc = testSchema.node('doc', null, [
    testSchema.node('paragraph', null, [testSchema.text('abc')]),
  ]);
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
      return true;
    },
  };
  const editor = {
    isDestroyed: false,
    state: { doc, selection: TextSelection.atEnd(doc) },
    view: {
      composing: false,
      hasFocus: () => false,
      focus: vi.fn(),
    },
    chain: () => chain,
  } as unknown as Editor;
  return { editor, calls };
}

describe('点击路径标签后的页面路径条', () => {
  it('点击插入路径 tag 后切页，路径条立即更新且已插入 tag 保持插入时的路径', () => {
    vi.useFakeTimers();
    const navigation = installNavigation();
    let currentPath = '/orders?tab=1';
    const controller = new AppController({
      picker: { start: vi.fn(), stop: vi.fn(), destroy: vi.fn() },
      getPagePath: () => currentPath,
    });
    const { editor, calls } = createEditorStub();
    let pathBar = controller.getCurrentPagePath();
    const unsubscribe = subscribePagePathChanges({
      getPath: () => controller.getCurrentPagePath(),
      onChange: (path) => {
        pathBar = path;
      },
    });

    try {
      controller.attachEditor(editor);

      // 点击路径条：把当前路径插入文档
      pathBar = controller.getCurrentPagePath();
      expect(controller.insertPagePath(pathBar)).toBe(true);
      const insertedNode = (
        calls[0]?.args[1] as Array<{ type: string; attrs?: { path?: string } }>
      )[0];
      expect(insertedNode).toMatchObject({
        type: 'pagePathTag',
        attrs: { path: '/orders?tab=1' },
      });

      // 切到下一个页面：路径条立即显示新路径
      navigation.dispatchEvent(new Event('navigate'));
      currentPath = '/checkout?step=2';
      navigation.dispatchEvent(new Event('currententrychange'));
      expect(pathBar).toBe('/checkout?step=2');

      // 已插入文档的路径 tag 不应随后续导航改变
      expect(insertedNode?.attrs?.path).toBe('/orders?tab=1');

      // 再次点击路径条插入的是当前页面的新路径
      expect(controller.insertPagePath(pathBar)).toBe(true);
      const secondNode = (
        calls[calls.length - 2]?.args[1] as Array<{ type: string; attrs?: { path?: string } }>
      )[0];
      expect(secondNode).toMatchObject({
        type: 'pagePathTag',
        attrs: { path: '/checkout?step=2' },
      });
      expect(insertedNode?.attrs?.path).toBe('/orders?tab=1');
    } finally {
      unsubscribe();
      controller.destroy();
    }
  });
});
