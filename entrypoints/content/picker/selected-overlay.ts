import { HIGHLIGHT_Z_INDEX } from '../../../core/constants';
import { createLogger, describeElement, describeError } from '../../../core/logger';

const logger = createLogger('selected-overlay');

const OVERLAY_ATTRIBUTE = 'data-vpb-selected';
/** 可能影响元素位置/尺寸/显隐的页面属性变化；其余属性变化不触发刷新，避免高频噪音 */
const MUTATION_ATTRIBUTE_FILTER = [
  'style',
  'class',
  'hidden',
  'open',
  'width',
  'height',
  'src',
  'href',
];

export interface SelectedOverlayOptions {
  /**
   * 已选元素从页面断开（被移除/替换）时回调。
   * 供 controller 清理 selectedElements 中已断开的映射，不改动编辑器内容。
   */
  onElementsDisconnected?: (elements: Element[]) => void;
}

interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OverlayEntry {
  box: HTMLElement;
  badge: HTMLElement;
  /** 当前 box 是否处于显示状态（用于避免重复写样式） */
  shown: boolean;
  /** 当前徽标是否显示（用于避免重复写样式） */
  badgeShown: boolean;
  /** 上一次写入的位置尺寸，未变化时不重复写 style，避免抖动与自身观察循环 */
  rect: OverlayRect | null;
}

/**
 * 已选元素的半透明黑色蒙版层。
 * 使用独立的 fixed 定位元素绘制，不修改目标元素自身的任何样式；
 * 随页面滚动、缩放、DOM 变化、SPA 路由事件、页面可见性变化与 bfcache 恢复动态刷新，
 * 元素断开/隐藏/移出视口时隐藏或移除对应蒙版，恢复后重新显示。
 */
export class SelectedOverlayLayer {
  private readonly doc: Document;
  private readonly onElementsDisconnected?: (elements: Element[]) => void;
  private readonly entries = new Map<Element, OverlayEntry>();
  private elements: Element[] = [];
  private visible = false;
  private wakeListening = false;
  private runtimeListening = false;
  private mutationObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly observedResizeTargets = new Set<Element>();
  private rafId: number | null = null;

  constructor(doc: Document = document, options: SelectedOverlayOptions = {}) {
    this.doc = doc;
    this.onElementsDisconnected = options.onElementsDisconnected;
  }

  /** 更新已选元素集合与显隐状态 */
  update(elements: Iterable<Element>, visible: boolean): void {
    const input = Array.from(new Set(elements)).filter((element): element is Element =>
      Boolean(element),
    );
    const connected: Element[] = [];
    const disconnected: Element[] = [];
    for (const element of input) {
      if (element.isConnected) connected.push(element);
      else disconnected.push(element);
    }

    this.elements = connected;
    this.visible = visible;
    logger.log('update', {
      inputCount: input.length,
      connectedCount: connected.length,
      disconnectedCount: disconnected.length,
      visible,
      previousEntries: this.entries.size,
    });

    const nextSet = new Set(connected);
    for (const [element, entry] of Array.from(this.entries.entries())) {
      if (!nextSet.has(element)) {
        entry.box.remove();
        this.entries.delete(element);
      }
    }

    if (disconnected.length > 0) {
      this.notifyDisconnected(disconnected);
    }

    if (!visible || connected.length === 0) {
      this.hideAll();
      this.stopListening();
      return;
    }

    this.startListening();
    this.refresh();
  }

  /** 重新计算所有已选元素蒙版的视口位置；清理已断开元素并隐藏不可见元素 */
  refresh(): void {
    if (!this.visible || this.elements.length === 0) {
      this.hideAll();
      return;
    }
    if (this.isDocumentHidden()) {
      this.hideAll();
      return;
    }

    const container = this.doc.body ?? this.doc.documentElement;
    if (!container) {
      logger.warn('refresh 无可用容器');
      return;
    }

    const win = this.doc.defaultView;
    const viewportWidth = win?.innerWidth ?? 1024;
    const viewportHeight = win?.innerHeight ?? 768;

    const alive: Element[] = [];
    const disconnected: Element[] = [];

    for (const element of this.elements) {
      if (!element.isConnected) {
        disconnected.push(element);
        this.removeEntry(element);
        continue;
      }
      alive.push(element);

      const rect = element.getBoundingClientRect();
      if (!this.isElementVisible(element, rect, viewportWidth, viewportHeight)) {
        this.hideElement(element);
        continue;
      }
      this.renderEntry(element, container, rect);
    }

    if (disconnected.length > 0) {
      this.elements = alive;
      logger.log('refresh 已选元素已从页面移除，清理蒙版与选中映射', {
        removedCount: disconnected.length,
        removed: disconnected.map((element) => describeElement(element)),
        remaining: alive.length,
      });
      this.syncResizeObservation();
      this.notifyDisconnected(disconnected);

      if (this.elements.length === 0) {
        this.hideAll();
        this.stopListening();
      }
    }
  }

  destroy(): void {
    logger.log('destroy 销毁已选蒙版层', { entries: this.entries.size });
    this.stopListening();
    for (const entry of this.entries.values()) {
      entry.box.remove();
    }
    this.entries.clear();
    this.elements = [];
    this.visible = false;
  }

  private isActive(): boolean {
    return this.visible && this.elements.length > 0;
  }

  private isDocumentHidden(): boolean {
    return this.doc.visibilityState === 'hidden' || this.doc.hidden === true;
  }

  private isElementVisible(
    element: Element,
    rect: DOMRect,
    viewportWidth: number,
    viewportHeight: number,
  ): boolean {
    if (rect.width <= 0 || rect.height <= 0) return false;

    const win = this.doc.defaultView;
    if (win && typeof win.getComputedStyle === 'function') {
      try {
        const style = win.getComputedStyle(element);
        if (style) {
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.visibility === 'collapse'
          ) {
            return false;
          }
        }
      } catch {
        // 计算样式不可用时仅按矩形判断
      }
    }

    return !(
      rect.bottom <= 0 ||
      rect.right <= 0 ||
      rect.top >= viewportHeight ||
      rect.left >= viewportWidth
    );
  }

  private notifyDisconnected(elements: Element[]): void {
    if (elements.length === 0 || !this.onElementsDisconnected) return;
    try {
      this.onElementsDisconnected(elements);
    } catch (error) {
      logger.warn('onElementsDisconnected 回调异常', { error: describeError(error) });
    }
  }

  private removeEntry(element: Element): void {
    const entry = this.entries.get(element);
    if (!entry) return;
    entry.box.remove();
    this.entries.delete(element);
  }

  private hideElement(element: Element): void {
    const entry = this.entries.get(element);
    if (!entry || !entry.shown) return;
    entry.box.style.display = 'none';
    entry.shown = false;
  }

  private renderEntry(element: Element, container: HTMLElement, rect: DOMRect): void {
    const entry = this.ensureEntry(element, container);
    const { box, badge } = entry;
    const left = Math.round(rect.left);
    const top = Math.round(rect.top);
    const width = Math.max(Math.round(rect.width), 1);
    const height = Math.max(Math.round(rect.height), 1);

    if (!entry.shown) {
      box.style.display = 'block';
      entry.shown = true;
    }

    const previous = entry.rect;
    if (!previous || previous.left !== left) box.style.left = `${left}px`;
    if (!previous || previous.top !== top) box.style.top = `${top}px`;
    if (!previous || previous.width !== width) box.style.width = `${width}px`;
    if (!previous || previous.height !== height) box.style.height = `${height}px`;
    entry.rect = { left, top, width, height };

    // 元素足够大时在右上角展示小巧「已选」徽标，避免遮挡小图标
    const badgeVisible = rect.width >= 44 && rect.height >= 22;
    if (entry.badgeShown !== badgeVisible) {
      badge.style.display = badgeVisible ? 'inline-flex' : 'none';
      entry.badgeShown = badgeVisible;
    }
  }

  private ensureEntry(element: Element, container: HTMLElement): OverlayEntry {
    const existing = this.entries.get(element);
    if (existing && existing.box.isConnected) return existing;
    if (existing) this.entries.delete(element);
    logger.log('ensureEntry 创建蒙版节点', { target: describeElement(element) });

    const box = this.doc.createElement('div');
    box.setAttribute(OVERLAY_ATTRIBUTE, 'box');
    box.style.cssText = [
      'position: fixed',
      'pointer-events: none',
      `z-index: ${HIGHLIGHT_Z_INDEX - 1}`,
      'background-color: rgba(15, 20, 25, 0.24)',
      'border: 1.5px solid rgba(15, 20, 25, 0.78)',
      'box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75)',
      'border-radius: 4px',
      'box-sizing: border-box',
      'display: none',
      'margin: 0',
      'padding: 0',
    ].join(';');

    const badge = this.doc.createElement('span');
    badge.setAttribute(OVERLAY_ATTRIBUTE, 'badge');
    badge.textContent = '已选';
    badge.style.cssText = [
      'position: absolute',
      'top: 2px',
      'right: 2px',
      'display: none',
      'align-items: center',
      'justify-content: center',
      'padding: 0 5px',
      'height: 16px',
      'border-radius: 9999px',
      'background-color: rgba(15, 20, 25, 0.88)',
      'color: #ffffff',
      'font-family: ui-sans-serif, system-ui, -apple-system, sans-serif',
      'font-size: 10px',
      'font-weight: 600',
      'line-height: 16px',
      'white-space: nowrap',
      'pointer-events: none',
    ].join(';');

    box.appendChild(badge);
    container.appendChild(box);

    const entry: OverlayEntry = {
      box,
      badge,
      shown: false,
      badgeShown: false,
      rect: null,
    };
    this.entries.set(element, entry);
    return entry;
  }

  private hideAll(): void {
    for (const entry of this.entries.values()) {
      if (!entry.shown) continue;
      entry.box.style.display = 'none';
      entry.shown = false;
    }
  }

  private scheduleRefresh = (): void => {
    if (!this.isActive() || this.isDocumentHidden()) return;
    if (this.rafId !== null) return;
    const win = this.doc.defaultView;
    if (win && typeof win.requestAnimationFrame === 'function') {
      this.rafId = win.requestAnimationFrame(() => {
        this.rafId = null;
        if (!this.isActive() || this.isDocumentHidden()) return;
        this.refresh();
      });
    } else {
      this.refresh();
    }
  };

  private readonly handleScrollOrResize = (): void => {
    this.scheduleRefresh();
  };

  /** visibilitychange / pageshow / focus / popstate / hashchange 后立即校验并恢复监听 */
  private readonly handleLifecycleRefresh = (): void => {
    if (!this.isActive()) return;
    const win = this.doc.defaultView;
    if (this.isDocumentHidden()) {
      this.hideAll();
      this.detachRuntimeListeners(win);
      return;
    }
    this.attachRuntimeListeners(win);
    this.refresh();
  };

  private readonly handleVisibilityChange = (): void => {
    if (!this.isActive()) return;
    if (this.isDocumentHidden()) {
      logger.log('visibilitychange 页面隐藏，隐藏蒙版并暂停刷新');
      this.hideAll();
      this.detachRuntimeListeners();
      return;
    }
    logger.log('visibilitychange 页面恢复可见，校验蒙版');
    this.handleLifecycleRefresh();
  };

  private readonly handlePageShow = (event: Event): void => {
    if (!this.isActive()) return;
    logger.log('pageshow 页面恢复/bfcache，校验蒙版', {
      persisted: Boolean((event as PageTransitionEvent).persisted),
    });
    this.handleLifecycleRefresh();
  };

  private readonly handlePageHide = (): void => {
    if (!this.isActive()) return;
    logger.log('pagehide 页面隐藏/离开，隐藏蒙版并暂停刷新');
    this.hideAll();
    this.detachRuntimeListeners();
  };

  private readonly handleMutations = (records: MutationRecord[]): void => {
    if (!this.isActive() || this.isDocumentHidden()) return;
    for (const record of records) {
      if (this.isRelevantMutation(record)) {
        this.scheduleRefresh();
        return;
      }
    }
  };

  private readonly handleResizeObserved = (): void => {
    this.scheduleRefresh();
  };

  private isRelevantMutation(record: MutationRecord): boolean {
    if (this.isOwnOverlayNode(record.target)) return false;
    if (record.type === 'childList') {
      const nodes: Node[] = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
      if (nodes.length === 0) return false;
      return nodes.some((node) => !this.isOwnOverlayNode(node));
    }
    return true;
  }

  private isOwnOverlayNode(node: Node): boolean {
    if (!node || node.nodeType !== 1) return false;
    const element = node as Element;
    try {
      return (
        element.hasAttribute(OVERLAY_ATTRIBUTE) ||
        Boolean(element.closest?.(`[${OVERLAY_ATTRIBUTE}]`))
      );
    } catch {
      return false;
    }
  }

  private attachMutationObserver(win: Window): void {
    const winWithObservers = win as unknown as {
      MutationObserver?: typeof MutationObserver;
      ResizeObserver?: typeof ResizeObserver;
    };
    const Ctor =
      winWithObservers.MutationObserver ??
      (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined);
    const target = this.doc.documentElement ?? this.doc.body;
    if (typeof Ctor !== 'function' || !target) return;
    try {
      const observer = new Ctor(this.handleMutations);
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: MUTATION_ATTRIBUTE_FILTER,
        characterData: true,
      });
      this.mutationObserver = observer;
    } catch (error) {
      logger.warn('创建 MutationObserver 失败', { error: describeError(error) });
      this.mutationObserver = null;
    }
  }

  private attachResizeObserver(win: Window): void {
    const winWithObservers = win as unknown as {
      ResizeObserver?: typeof ResizeObserver;
    };
    const Ctor =
      winWithObservers.ResizeObserver ??
      (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
    if (typeof Ctor !== 'function') return;
    try {
      this.resizeObserver = new Ctor(this.handleResizeObserved);
    } catch (error) {
      logger.warn('创建 ResizeObserver 失败', { error: describeError(error) });
      this.resizeObserver = null;
    }
  }

  /** 让 ResizeObserver 只观察当前仍存在的已选元素，缺失 ResizeObserver 时静默降级 */
  private syncResizeObservation(): void {
    if (!this.runtimeListening || this.isDocumentHidden()) return;
    const observer = this.resizeObserver;
    if (!observer) return;

    const desired = new Set(this.elements);
    for (const target of Array.from(this.observedResizeTargets)) {
      if (desired.has(target)) continue;
      try {
        observer.unobserve(target);
      } catch {
        // 忽略浏览器卸载节点后的 unobserve 异常
      }
      this.observedResizeTargets.delete(target);
    }
    for (const target of desired) {
      if (this.observedResizeTargets.has(target)) continue;
      try {
        observer.observe(target);
        this.observedResizeTargets.add(target);
      } catch (error) {
        logger.warn('ResizeObserver.observe 失败', {
          target: describeElement(target),
          error: describeError(error),
        });
      }
    }
  }

  private startListening(): void {
    if (!this.isActive()) return;
    const win = this.doc.defaultView;
    if (!win) return;
    this.attachWakeListeners(win);
    if (this.isDocumentHidden()) {
      this.hideAll();
      this.detachRuntimeListeners(win);
      return;
    }
    this.attachRuntimeListeners(win);
  }

  private attachWakeListeners(win: Window): void {
    if (this.wakeListening) return;
    this.wakeListening = true;
    this.doc.addEventListener('visibilitychange', this.handleVisibilityChange);
    win.addEventListener('pageshow', this.handlePageShow);
    win.addEventListener('pagehide', this.handlePageHide);
  }

  private detachWakeListeners(win: Window | null = this.doc.defaultView): void {
    if (!this.wakeListening) return;
    this.wakeListening = false;
    this.doc.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (!win) return;
    win.removeEventListener('pageshow', this.handlePageShow);
    win.removeEventListener('pagehide', this.handlePageHide);
  }

  private attachRuntimeListeners(win: Window | null): void {
    if (!win || this.runtimeListening || this.isDocumentHidden()) return;
    this.runtimeListening = true;
    logger.log('startListening 监听 DOM/滚动/缩放与生命周期事件');
    win.addEventListener('scroll', this.handleScrollOrResize, true);
    win.addEventListener('resize', this.handleScrollOrResize);
    win.addEventListener('focus', this.handleLifecycleRefresh);
    win.addEventListener('popstate', this.handleLifecycleRefresh);
    win.addEventListener('hashchange', this.handleLifecycleRefresh);
    this.attachMutationObserver(win);
    this.attachResizeObserver(win);
    this.syncResizeObservation();
  }

  private detachRuntimeListeners(win: Window | null = this.doc.defaultView): void {
    if (this.rafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;

    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.observedResizeTargets.clear();

    if (!this.runtimeListening) return;
    this.runtimeListening = false;
    if (!win) return;
    logger.log('stopListening 取消页面监听并断开观察器');
    win.removeEventListener('scroll', this.handleScrollOrResize, true);
    win.removeEventListener('resize', this.handleScrollOrResize);
    win.removeEventListener('focus', this.handleLifecycleRefresh);
    win.removeEventListener('popstate', this.handleLifecycleRefresh);
    win.removeEventListener('hashchange', this.handleLifecycleRefresh);
  }

  private stopListening(): void {
    const win = this.doc.defaultView;
    this.detachRuntimeListeners(win);
    this.detachWakeListeners(win);
  }
}
