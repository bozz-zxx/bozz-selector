import { afterEach, describe, expect, it, vi } from 'vitest';
import { SelectedOverlayLayer } from '../entrypoints/content/picker/selected-overlay';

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

function createTarget(id: string, left: number, top: number, width: number, height: number): HTMLElement {
  const element = document.createElement('button');
  element.id = id;
  element.textContent = '目标按钮';
  document.body.appendChild(element);
  setRect(element, left, top, width, height);
  return element;
}

function setRect(
  element: Element,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  const rect = makeRect(left, top, width, height);
  element.getBoundingClientRect = () => rect;
}

function installManualRaf() {
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextId;
    nextId += 1;
    callbacks.set(id, callback);
    return id;
  });
  const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    callbacks.delete(id);
  });
  return {
    rafSpy,
    cafSpy,
    pending: () => callbacks.size,
    flush: () => {
      const queued = Array.from(callbacks.values());
      callbacks.clear();
      for (const callback of queued) callback(performance.now());
    },
  };
}

async function flushMutationObservers(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function boxes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-vpb-selected="box"]'));
}

function boxForLeft(left: number): HTMLElement | undefined {
  return boxes().find((box) => box.style.left === `${left}px`);
}

function badgeOf(box: HTMLElement): HTMLElement | null {
  return box.querySelector<HTMLElement>('[data-vpb-selected="badge"]');
}

function setVisibilityState(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

function listenerCallKey(call: unknown[]): string {
  const type = String(call[0]);
  const options = call[2];
  const capture =
    typeof options === 'boolean'
      ? String(options)
      : options && typeof options === 'object' && 'capture' in options
        ? String((options as { capture?: unknown }).capture)
        : 'false';
  return `${type}:${capture}`;
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observed = new Set<Element>();
  readonly callback: ResizeObserverCallback;
  readonly observe = vi.fn((target: Element) => {
    this.observed.add(target);
  });
  readonly unobserve = vi.fn((target: Element) => {
    this.observed.delete(target);
  });
  readonly disconnect = vi.fn(() => {
    this.observed.clear();
  });

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

const originalResizeObserverDescriptor = Object.getOwnPropertyDescriptor(window, 'ResizeObserver');
const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');

afterEach(() => {
  for (const layer of activeLayers) layer.destroy();
  activeLayers = [];
  document.body.innerHTML = '';
  if (originalVisibilityDescriptor) {
    Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
  } else {
    delete (document as unknown as { visibilityState?: string }).visibilityState;
  }
  if (originalResizeObserverDescriptor) {
    Object.defineProperty(window, 'ResizeObserver', originalResizeObserverDescriptor);
  } else {
    delete (window as unknown as { ResizeObserver?: unknown }).ResizeObserver;
  }
  FakeResizeObserver.instances = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let activeLayers: SelectedOverlayLayer[] = [];

function track(layer: SelectedOverlayLayer): SelectedOverlayLayer {
  activeLayers.push(layer);
  return layer;
}

describe('SelectedOverlayLayer 动态刷新', () => {
  it('update 渲染蒙版位置尺寸与徽标，滚动后按最新 rect 更新且不重复创建节点', async () => {
    const raf = installManualRaf();
    const target = createTarget('target', 100, 50, 120, 40);
    const layer = track(new SelectedOverlayLayer(document));
    layer.update([target], true);

    expect(boxes()).toHaveLength(1);
    const box = boxes()[0]!;
    expect(box.style.display).toBe('block');
    expect(box.style.left).toBe('100px');
    expect(box.style.top).toBe('50px');
    expect(box.style.width).toBe('120px');
    expect(box.style.height).toBe('40px');
    expect(badgeOf(box)?.style.display).toBe('inline-flex');

    // 自身新增的蒙版节点/样式变更不应触发额外刷新
    await flushMutationObservers();
    expect(raf.pending()).toBe(0);

    // 位置与尺寸变化后通过滚动刷新，节点复用且更新到最新位置
    setRect(target, 130, 60, 50, 20);
    window.dispatchEvent(new Event('scroll'));
    expect(raf.pending()).toBe(1);
    raf.flush();

    expect(boxes()).toHaveLength(1);
    const updated = boxes()[0]!;
    expect(updated).toBe(box);
    expect(updated.style.left).toBe('130px');
    expect(updated.style.top).toBe('60px');
    expect(updated.style.width).toBe('50px');
    expect(updated.style.height).toBe('20px');
    expect(badgeOf(updated)?.style.display).toBe('none');
  });

  it('DOM 变化移除已选元素时清理蒙版与条目并通知回调，不残留旧位置', async () => {
    const raf = installManualRaf();
    const target = createTarget('removed-target', 40, 60, 120, 36);
    const onElementsDisconnected = vi.fn();
    const layer = track(new SelectedOverlayLayer(document, { onElementsDisconnected }));
    layer.update([target], true);
    expect(boxes()).toHaveLength(1);

    target.remove();
    await flushMutationObservers();
    expect(raf.pending()).toBe(1);
    raf.flush();

    expect(onElementsDisconnected).toHaveBeenCalledTimes(1);
    expect(onElementsDisconnected).toHaveBeenLastCalledWith([target]);
    expect(boxes()).toHaveLength(0);
    expect(document.querySelector('[data-vpb-selected]')).toBeNull();

    // 再次刷新不会重复通知或抛错
    layer.refresh();
    expect(onElementsDisconnected).toHaveBeenCalledTimes(1);
    expect(boxes()).toHaveLength(0);
  });

  it('元素被替换（父容器内容变化）时旧蒙版自动移除，新选择的元素可正常显示', async () => {
    const raf = installManualRaf();
    const target = createTarget('old', 20, 30, 100, 30);
    const layer = track(new SelectedOverlayLayer(document));
    layer.update([target], true);
    expect(boxes()).toHaveLength(1);

    document.body.innerHTML = '';
    const replacement = createTarget('new', 200, 80, 90, 28);
    await flushMutationObservers();
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(boxes()).toHaveLength(0);

    layer.update([replacement], true);
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]!.style.left).toBe('200px');
  });

  it('属性/DOM 变化经 MutationObserver 合并到 rAF 刷新位置，ResizeObserver 尺寸变化也触发刷新', async () => {
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: FakeResizeObserver,
    });
    const raf = installManualRaf();
    const target = createTarget('observed', 10, 20, 100, 32);
    const layer = track(new SelectedOverlayLayer(document));
    layer.update([target], true);

    expect(FakeResizeObserver.instances).toHaveLength(1);
    const resizeObserver = FakeResizeObserver.instances[0]!;
    expect(resizeObserver.observe).toHaveBeenCalledWith(target);

    // 页面属性变化（style/class）触发刷新
    setRect(target, 150, 70, 110, 34);
    target.style.left = '150px';
    await flushMutationObservers();
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(boxes()[0]!.style.left).toBe('150px');
    expect(boxes()[0]!.style.top).toBe('70px');

    // ResizeObserver 回调同样合并触发刷新
    setRect(target, 160, 75, 140, 48);
    resizeObserver.trigger();
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(boxes()[0]!.style.left).toBe('160px');
    expect(boxes()[0]!.style.top).toBe('75px');
    expect(boxes()[0]!.style.width).toBe('140px');
    expect(boxes()[0]!.style.height).toBe('48px');

    // 元素在 DOM 中被移动（childList 变化）后刷新到新位置
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);
    await flushMutationObservers();
    raf.flush();
    setRect(target, 240, 180, 140, 48);
    document.body.insertBefore(target, sibling);
    await flushMutationObservers();
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]!.style.left).toBe('240px');
    expect(boxes()[0]!.style.top).toBe('180px');
  });

  it('元素隐藏（display/visibility/零尺寸/移出视口）时隐藏蒙版，恢复可见后重新显示', () => {
    const raf = installManualRaf();
    const target = createTarget('visibility-target', 100, 100, 100, 40);
    const layer = track(new SelectedOverlayLayer(document));
    layer.update([target], true);
    const box = boxes()[0]!;
    expect(box.style.display).toBe('block');

    // display: none 隐藏（rect 仍非零，验证计算样式判断）
    target.style.display = 'none';
    layer.refresh();
    expect(box.style.display).toBe('none');
    target.style.display = 'block';
    layer.refresh();
    expect(box.style.display).toBe('block');

    // visibility: hidden 隐藏
    target.style.visibility = 'hidden';
    layer.refresh();
    expect(box.style.display).toBe('none');
    target.style.visibility = 'visible';
    layer.refresh();
    expect(box.style.display).toBe('block');

    // 尺寸为 0 隐藏
    setRect(target, 100, 100, 0, 40);
    layer.refresh();
    expect(box.style.display).toBe('none');
    setRect(target, 100, 100, 100, 40);
    layer.refresh();
    expect(box.style.display).toBe('block');

    // 移出视口隐藏但保留蒙版记录，滚回视口后恢复
    const viewportHeight = window.innerHeight;
    setRect(target, 100, viewportHeight + 20, 100, 40);
    layer.refresh();
    expect(box.style.display).toBe('none');
    expect(boxes()).toHaveLength(1);

    setRect(target, 100, 300, 100, 40);
    window.dispatchEvent(new Event('resize'));
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(box.style.display).toBe('block');
    expect(box.style.left).toBe('100px');
    expect(box.style.top).toBe('300px');
  });

  it('页面可见性隐藏时隐藏蒙版并暂停观察，切回后校验：仍在的元素恢复、已删除的元素清理', async () => {
    const raf = installManualRaf();
    const stay = createTarget('stay', 10, 20, 100, 30);
    const removed = createTarget('removed-while-hidden', 200, 40, 100, 30);
    const onElementsDisconnected = vi.fn();
    const layer = track(new SelectedOverlayLayer(document, { onElementsDisconnected }));
    const mutationDisconnectSpy = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const mutationObserveSpy = vi.spyOn(MutationObserver.prototype, 'observe');

    layer.update([stay, removed], true);
    expect(boxes()).toHaveLength(2);
    expect(boxForLeft(10)?.style.display).toBe('block');
    expect(boxForLeft(200)?.style.display).toBe('block');

    setVisibilityState('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    expect(boxes().every((box) => box.style.display === 'none')).toBe(true);
    expect(mutationDisconnectSpy).toHaveBeenCalled();
    const disconnectsAfterHidden = mutationDisconnectSpy.mock.calls.length;
    expect(disconnectsAfterHidden).toBeGreaterThan(0);

    // 隐藏期间移除元素且手动刷新不应显示蒙版；滚动不再调度刷新
    removed.remove();
    setRect(stay, 30, 50, 120, 32);
    window.dispatchEvent(new Event('scroll'));
    expect(raf.pending()).toBe(0);
    layer.refresh();
    expect(boxes().every((box) => box.style.display === 'none')).toBe(true);
    expect(onElementsDisconnected).not.toHaveBeenCalled();

    setVisibilityState('visible');
    document.dispatchEvent(new Event('visibilitychange'));

    expect(onElementsDisconnected).toHaveBeenCalledTimes(1);
    expect(onElementsDisconnected).toHaveBeenLastCalledWith([removed]);
    expect(boxes()).toHaveLength(1);
    const stayBox = boxes()[0]!;
    expect(stayBox.style.display).toBe('block');
    expect(stayBox.style.left).toBe('30px');
    expect(stayBox.style.top).toBe('50px');
    expect(stayBox.style.width).toBe('120px');
    expect(stayBox.style.height).toBe('32px');
    expect(mutationObserveSpy.mock.calls.length).toBeGreaterThan(1);

    // 恢复可见后观察器重新生效，DOM 属性变化仍会触发刷新
    setRect(stay, 45, 55, 120, 32);
    stay.className = 'moved-after-restore';
    await flushMutationObservers();
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(boxes()[0]!.style.left).toBe('45px');
    expect(boxes()[0]!.style.top).toBe('55px');
  });

  it('pagehide 隐藏并暂停刷新，pageshow（bfcache 恢复）后按最新 DOM 状态恢复或清理', () => {
    const raf = installManualRaf();
    const target = createTarget('bfcache-target', 40, 60, 100, 30);
    const onElementsDisconnected = vi.fn();
    const layer = track(new SelectedOverlayLayer(document, { onElementsDisconnected }));
    layer.update([target], true);
    const box = boxes()[0]!;
    expect(box.style.display).toBe('block');

    window.dispatchEvent(new Event('pagehide'));
    expect(box.style.display).toBe('none');

    // 恢复后仍存在则恢复显示并更新位置
    setRect(target, 80, 90, 130, 36);
    window.dispatchEvent(new Event('pageshow'));
    expect(box.style.display).toBe('block');
    expect(box.style.left).toBe('80px');
    expect(box.style.top).toBe('90px');

    // 再次离开期间元素被移除，恢复后不残留旧蒙版
    window.dispatchEvent(new Event('pagehide'));
    target.remove();
    window.dispatchEvent(new Event('pageshow'));
    expect(onElementsDisconnected).toHaveBeenCalledWith([target]);
    expect(boxes()).toHaveLength(0);
    expect(raf.pending()).toBe(0);
  });

  it('focus / popstate / hashchange 路由与焦点事件触发校验刷新', () => {
    installManualRaf();
    const target = createTarget('route-target', 10, 10, 100, 30);
    const layer = track(new SelectedOverlayLayer(document));
    layer.update([target], true);
    const box = boxes()[0]!;

    setRect(target, 20, 30, 100, 30);
    window.dispatchEvent(new Event('focus'));
    expect(box.style.left).toBe('20px');
    expect(box.style.top).toBe('30px');

    setRect(target, 40, 50, 100, 30);
    window.dispatchEvent(new Event('popstate'));
    expect(box.style.left).toBe('40px');
    expect(box.style.top).toBe('50px');

    setRect(target, 60, 70, 100, 30);
    window.dispatchEvent(new Event('hashchange'));
    expect(box.style.left).toBe('60px');
    expect(box.style.top).toBe('70px');
  });

  it('update(false) 与 update([]) 隐藏/移除蒙版并完整清理监听与观察器，重复 update 不重复注册', () => {
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: FakeResizeObserver,
    });
    const raf = installManualRaf();
    const target = createTarget('cleanup-target', 50, 60, 100, 30);
    const layer = track(new SelectedOverlayLayer(document));
    const winAddSpy = vi.spyOn(window, 'addEventListener');
    const winRemoveSpy = vi.spyOn(window, 'removeEventListener');
    const docAddSpy = vi.spyOn(document, 'addEventListener');
    const docRemoveSpy = vi.spyOn(document, 'removeEventListener');
    const mutationDisconnectSpy = vi.spyOn(MutationObserver.prototype, 'disconnect');

    layer.update([target], true);
    const addedWindowCount = winAddSpy.mock.calls.length;
    const addedDocumentCount = docAddSpy.mock.calls.length;
    expect(addedWindowCount).toBeGreaterThan(0);
    expect(addedDocumentCount).toBeGreaterThan(0);

    // 重复 update 且仍可见时不重复注册监听
    layer.update([target], true);
    expect(winAddSpy.mock.calls.length).toBe(addedWindowCount);
    expect(docAddSpy.mock.calls.length).toBe(addedDocumentCount);

    // update(false)：隐藏蒙版并移除全部监听、断开观察器、取消待执行 rAF
    setRect(target, 70, 80, 100, 30);
    window.dispatchEvent(new Event('scroll'));
    expect(raf.pending()).toBe(1);
    layer.update([target], false);
    expect(raf.pending()).toBe(0);
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]!.style.display).toBe('none');
    expect(winRemoveSpy.mock.calls.map(listenerCallKey).sort()).toEqual(
      winAddSpy.mock.calls.map(listenerCallKey).sort(),
    );
    expect(docRemoveSpy.mock.calls.map(listenerCallKey).sort()).toEqual(
      docAddSpy.mock.calls.map(listenerCallKey).sort(),
    );
    expect(mutationDisconnectSpy).toHaveBeenCalled();

    // 重新显示后恢复监听与蒙版
    layer.update([target], true);
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]!.style.display).toBe('block');
    expect(boxes()[0]!.style.left).toBe('70px');

    // update([]) 移除蒙版并清理监听
    layer.update([], true);
    expect(boxes()).toHaveLength(0);
    expect(winRemoveSpy.mock.calls.length).toBe(winAddSpy.mock.calls.length);
    expect(docRemoveSpy.mock.calls.length).toBe(docAddSpy.mock.calls.length);

    // destroy 移除蒙版、断开观察器且不再注册监听
    layer.update([target], true);
    const resizeDisconnectSpy = vi.spyOn(FakeResizeObserver.instances.at(-1)!, 'disconnect');
    layer.destroy();
    expect(boxes()).toHaveLength(0);
    expect(winRemoveSpy.mock.calls.length).toBe(winAddSpy.mock.calls.length);
    expect(docRemoveSpy.mock.calls.length).toBe(docAddSpy.mock.calls.length);
    expect(resizeDisconnectSpy).toHaveBeenCalled();

    const windowAddsAfterDestroy = winAddSpy.mock.calls.length;
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pageshow'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(winAddSpy.mock.calls.length).toBe(windowAddsAfterDestroy);
    expect(boxes()).toHaveLength(0);
  });

  it('环境缺少 ResizeObserver 时优雅降级，仍可渲染并通过滚动刷新蒙版', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const raf = installManualRaf();
    const target = createTarget('no-ro-target', 90, 100, 110, 36);
    const layer = track(new SelectedOverlayLayer(document));

    expect(() => layer.update([target], true)).not.toThrow();
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]!.style.left).toBe('90px');

    setRect(target, 120, 140, 110, 36);
    window.dispatchEvent(new Event('scroll'));
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(boxes()[0]!.style.left).toBe('120px');
    expect(boxes()[0]!.style.top).toBe('140px');

    expect(() => layer.destroy()).not.toThrow();
    expect(boxes()).toHaveLength(0);
  });
});
