import { AREA_SELECT_DRAG_THRESHOLD } from '../../../core/constants';
import { normalizeAreaSelectScope } from '../../../core/area-select-scope';
import type { AreaSelectScope } from '../../../core/types';
import {
  collectAreaCandidates,
  normalizeSelectionRect,
  selectAreaElementsFromCandidates,
  type AreaCandidate,
  type SelectionRect,
} from './area-selection';
import { AreaSelectOverlay } from './area-select-overlay';

export interface AreaPickerOptions {
  /** 返回插件在页面中的 shadow host，用于忽略插件自身元素 */
  getPluginRoot: () => Element | null;
  /** 判断元素是否已被选择，已选元素不会出现在框选结果中 */
  isElementSelected?: (element: Element) => boolean;
  /** 实时读取当前的范围选择层级策略（设置页改动后无需重启） */
  getScope?: () => AreaSelectScope;
  /** 有效拖拽框选结束并松开鼠标后回调；elements 可能为空数组 */
  onSelect: (elements: Element[], rect: SelectionRect) => void;
  /** 用户按 Esc 退出范围选择模式 */
  onCancel: () => void;
}

/** 插件自身覆盖层（选框/高亮/已选蒙版），不作为拖拽起点 */
const PLUGIN_OVERLAY_SELECTOR = [
  '[data-vpb-highlight]',
  '[data-vpb-selected]',
  '[data-vpb-area-box]',
  '[data-vpb-area-preview]',
].join(',');

/**
 * 范围选择模式（拖拽框选）交互控制器。
 * 按住左键在页面上拖拽出矩形选区，实时预览命中元素，松开后回调最终元素列表；
 * 期间拦截页面原生选择、拖拽与点击，防止误触链接/按钮。
 */
export class AreaPicker {
  private active = false;
  private dragging = false;
  private moved = false;
  private startX = 0;
  private startY = 0;
  private currentRect: SelectionRect | null = null;
  private candidates: AreaCandidate[] = [];
  private previewElements: Element[] = [];
  private suppressNextClick = false;
  private suppressClickTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly overlay: AreaSelectOverlay;
  private readonly options: AreaPickerOptions;
  private previousCursor: { value: string; priority: string } | null = null;

  constructor(options: AreaPickerOptions) {
    this.options = options;
    this.overlay = new AreaSelectOverlay();
  }

  get isActive(): boolean {
    return this.active;
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  start(): void {
    if (this.active) return;
    this.active = true;

    document.addEventListener('mousedown', this.handleMouseDown, true);
    document.addEventListener('mousemove', this.handleMouseMove, true);
    document.addEventListener('mouseup', this.handleMouseUp, true);
    document.addEventListener('click', this.handleClick, true);
    document.addEventListener('selectstart', this.blockPageEvent, true);
    document.addEventListener('dragstart', this.blockPageEvent, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('scroll', this.handleScrollOrResize, true);
    window.addEventListener('resize', this.handleScrollOrResize);
    this.applyCursor();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;

    document.removeEventListener('mousedown', this.handleMouseDown, true);
    document.removeEventListener('mousemove', this.handleMouseMove, true);
    document.removeEventListener('mouseup', this.handleMouseUp, true);
    document.removeEventListener('click', this.handleClick, true);
    document.removeEventListener('selectstart', this.blockPageEvent, true);
    document.removeEventListener('dragstart', this.blockPageEvent, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('scroll', this.handleScrollOrResize, true);
    window.removeEventListener('resize', this.handleScrollOrResize);

    this.cancelDrag();
    this.clearSuppressClick();
    this.restoreCursor();
  }

  destroy(): void {
    this.stop();
    this.clearSuppressClick();
    this.overlay.destroy();
  }

  private pathContainsPlugin(event: Event): boolean {
    const root = this.options.getPluginRoot();
    if (!root) return false;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    return path.includes(root);
  }

  private resolveEventElement(event: Event): Element | null {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const candidate = path[0] ?? event.target;
    return candidate instanceof Element ? candidate : null;
  }

  private isPluginOverlay(element: Element | null): boolean {
    return Boolean(element?.closest(PLUGIN_OVERLAY_SELECTOR));
  }

  private handleMouseDown = (event: MouseEvent): void => {
    if (!this.active) return;
    if (event.button !== 0) return;
    if (this.pathContainsPlugin(event)) return;

    // 在页面区域按下时阻止页面默认行为（文字选中、图片拖拽、焦点转移等）
    event.preventDefault();
    event.stopPropagation();

    const target = this.resolveEventElement(event);
    if (this.isPluginOverlay(target)) return;

    this.cancelDrag();
    this.clearSuppressClick();
    this.dragging = true;
    this.moved = false;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.candidates = collectAreaCandidates({
      doc: document,
      pluginRoot: this.options.getPluginRoot(),
    });
  };

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.active || !this.dragging) return;
    event.preventDefault();
    event.stopPropagation();

    if (!this.moved) {
      const distance = Math.max(
        Math.abs(event.clientX - this.startX),
        Math.abs(event.clientY - this.startY),
      );
      if (distance < AREA_SELECT_DRAG_THRESHOLD) return;
      this.moved = true;
    }

    this.currentRect = normalizeSelectionRect(
      this.startX,
      this.startY,
      event.clientX,
      event.clientY,
    );
    this.updateDragPreview();
  };

  private handleMouseUp = (event: MouseEvent): void => {
    if (!this.active || !this.dragging) return;
    event.preventDefault();
    event.stopPropagation();

    const rect = this.currentRect;
    const wasValidDrag = this.moved && rect !== null;
    this.dragging = false;
    this.moved = false;
    this.currentRect = null;
    this.previewElements = [];
    this.overlay.hide();
    this.scheduleSuppressClickReset();

    if (!wasValidDrag || !rect) return;

    // 松手时重新收集候选，避免拖拽期间页面 DOM 变化导致命中过期
    const candidates = collectAreaCandidates({
      doc: document,
      pluginRoot: this.options.getPluginRoot(),
    });
    const scope = normalizeAreaSelectScope(this.options.getScope?.());
    const elements = selectAreaElementsFromCandidates(candidates, rect, scope).filter(
      (element) => !this.options.isElementSelected?.(element),
    );
    this.options.onSelect(elements, rect);
  };

  private handleClick = (event: MouseEvent): void => {
    if (!this.active) return;
    const insidePlugin = this.pathContainsPlugin(event);
    if (insidePlugin && !this.suppressNextClick) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (this.suppressNextClick) {
      this.clearSuppressClick();
    }
  };

  private blockPageEvent = (event: Event): void => {
    if (!this.active) return;
    if (this.pathContainsPlugin(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.cancelDrag();
    this.stop();
    this.options.onCancel();
  };

  private handleWindowBlur = (): void => {
    if (!this.dragging) return;
    this.cancelDrag();
  };

  private handleScrollOrResize = (): void => {
    if (!this.dragging) return;
    // 拖拽期间页面滚动或缩放会让缓存坐标失效，直接取消本次拖拽，避免框选错位
    this.cancelDrag();
  };

  private updateDragPreview(): void {
    const rect = this.currentRect;
    if (!rect) return;
    const scope = normalizeAreaSelectScope(this.options.getScope?.());
    const elements = selectAreaElementsFromCandidates(this.candidates, rect, scope).filter(
      (element) => !this.options.isElementSelected?.(element),
    );

    if (!this.samePreview(elements)) {
      this.previewElements = elements;
      this.overlay.showPreview(elements);
    }
    this.overlay.showSelection(rect, this.previewElements.length);
  }

  private samePreview(elements: Element[]): boolean {
    if (elements.length !== this.previewElements.length) return false;
    for (let index = 0; index < elements.length; index += 1) {
      if (elements[index] !== this.previewElements[index]) return false;
    }
    return true;
  }

  private cancelDrag(): void {
    this.dragging = false;
    this.moved = false;
    this.currentRect = null;
    this.candidates = [];
    this.previewElements = [];
    this.overlay.hide();
  }

  private scheduleSuppressClickReset(): void {
    this.suppressNextClick = true;
    this.clearSuppressClickTimer();
    // 正常点击紧随 mouseup 同步派发；兜底定时器避免 mouseup 后没有 click 时误拦截下一次交互
    this.suppressClickTimer = setTimeout(() => {
      this.suppressNextClick = false;
      this.suppressClickTimer = null;
    }, 0);
  }

  private clearSuppressClickTimer(): void {
    if (this.suppressClickTimer !== null) {
      clearTimeout(this.suppressClickTimer);
      this.suppressClickTimer = null;
    }
  }

  private clearSuppressClick(): void {
    this.clearSuppressClickTimer();
    this.suppressNextClick = false;
  }

  private applyCursor(): void {
    try {
      const root = document.documentElement;
      this.previousCursor = {
        value: root.style.getPropertyValue('cursor'),
        priority: root.style.getPropertyPriority('cursor'),
      };
      root.style.setProperty('cursor', 'crosshair', 'important');
    } catch {
      this.previousCursor = null;
    }
  }

  private restoreCursor(): void {
    try {
      const root = document.documentElement;
      if (!this.previousCursor) {
        root.style.removeProperty('cursor');
      } else {
        root.style.setProperty(
          'cursor',
          this.previousCursor.value,
          this.previousCursor.priority,
        );
      }
    } catch {
      // ignore
    }
    this.previousCursor = null;
  }
}
