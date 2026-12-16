import { HIGHLIGHT_Z_INDEX } from '../../../core/constants';
import { createLogger, describeElement } from '../../../core/logger';

const logger = createLogger('selected-overlay');

interface OverlayEntry {
  box: HTMLElement;
  badge: HTMLElement;
}

/**
 * 已选元素的半透明黑色蒙版层。
 * 使用独立的 fixed 定位元素绘制，不修改目标元素自身的任何样式；
 * 随页面滚动与窗口缩放实时刷新位置。
 */
export class SelectedOverlayLayer {
  private readonly doc: Document;
  private readonly entries = new Map<Element, OverlayEntry>();
  private elements: Element[] = [];
  private visible = false;
  private listening = false;
  private rafId: number | null = null;

  constructor(doc: Document = document) {
    this.doc = doc;
  }

  /** 更新已选元素集合与显隐状态 */
  update(elements: Iterable<Element>, visible: boolean): void {
    const nextList = Array.from(new Set(elements)).filter((el) => el && el.isConnected);
    this.elements = nextList;
    this.visible = visible;
    logger.log('update', {
      inputCount: nextList.length,
      visible,
      previousEntries: this.entries.size,
    });

    const nextSet = new Set(nextList);
    for (const [element, entry] of Array.from(this.entries.entries())) {
      if (!nextSet.has(element)) {
        entry.box.remove();
        this.entries.delete(element);
      }
    }

    if (!visible || nextList.length === 0) {
      this.hideAll();
      this.stopListening();
      return;
    }

    this.startListening();
    this.refresh();
  }

  /** 重新计算所有已选元素蒙版的视口位置 */
  refresh(): void {
    if (!this.visible || this.elements.length === 0) {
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

    logger.log('refresh 刷新已选蒙版', {
      count: this.elements.length,
      viewportWidth,
      viewportHeight,
    });
    for (const element of this.elements) {
      if (!element.isConnected) {
        logger.log('refresh 移除已断开的元素蒙版', { target: describeElement(element) });
        const existing = this.entries.get(element);
        if (existing) {
          existing.box.remove();
          this.entries.delete(element);
        }
        continue;
      }

      const rect = element.getBoundingClientRect();
      const outOfView =
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.bottom <= 0 ||
        rect.right <= 0 ||
        rect.top >= viewportHeight ||
        rect.left >= viewportWidth;

      if (outOfView) {
        logger.log('refresh 元素在视口外，隐藏蒙版', {
          target: describeElement(element),
          rect: { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        });
        const existing = this.entries.get(element);
        if (existing) existing.box.style.display = 'none';
        continue;
      }

      const entry = this.ensureEntry(element, container);
      const { box, badge } = entry;
      box.style.display = 'block';
      box.style.left = `${Math.round(rect.left)}px`;
      box.style.top = `${Math.round(rect.top)}px`;
      box.style.width = `${Math.max(Math.round(rect.width), 1)}px`;
      box.style.height = `${Math.max(Math.round(rect.height), 1)}px`;

      // 元素足够大时在右上角展示小巧「已选」徽标，避免遮挡小图标
      badge.style.display = rect.width >= 44 && rect.height >= 22 ? 'inline-flex' : 'none';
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

  private ensureEntry(element: Element, container: HTMLElement): OverlayEntry {
    const existing = this.entries.get(element);
    if (existing && existing.box.isConnected) return existing;
    logger.log('ensureEntry 创建蒙版节点', { target: describeElement(element) });

    const box = this.doc.createElement('div');
    box.setAttribute('data-vpb-selected', 'box');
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
    badge.setAttribute('data-vpb-selected', 'badge');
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

    const entry: OverlayEntry = { box, badge };
    this.entries.set(element, entry);
    return entry;
  }

  private hideAll(): void {
    for (const entry of this.entries.values()) {
      entry.box.style.display = 'none';
    }
  }

  private scheduleRefresh = (): void => {
    if (this.rafId !== null) return;
    logger.log('scroll/resize 触发蒙版刷新');
    const win = this.doc.defaultView;
    if (win && typeof win.requestAnimationFrame === 'function') {
      this.rafId = win.requestAnimationFrame(() => {
        this.rafId = null;
        this.refresh();
      });
    } else {
      this.refresh();
    }
  };

  private startListening(): void {
    if (this.listening) return;
    const win = this.doc.defaultView;
    if (!win) return;
    this.listening = true;
    logger.log('startListening 监听滚动/缩放');
    win.addEventListener('scroll', this.scheduleRefresh, true);
    win.addEventListener('resize', this.scheduleRefresh);
  }

  private stopListening(): void {
    if (this.listening) logger.log('stopListening 取消滚动/缩放监听');
    const win = this.doc.defaultView;
    if (this.rafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (!this.listening || !win) return;
    this.listening = false;
    win.removeEventListener('scroll', this.scheduleRefresh, true);
    win.removeEventListener('resize', this.scheduleRefresh);
  }
}
