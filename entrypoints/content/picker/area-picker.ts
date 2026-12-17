import { AREA_SELECT_DRAG_THRESHOLD } from '../../../core/constants';
import { normalizeAreaSelectScope } from '../../../core/area-select-scope';
import type { AreaSelectScope } from '../../../core/types';
import { createLogger, describeElement, describeError } from '../../../core/logger';
import { clamp } from '../../../core/utils';
import {
  collectAreaCandidates,
  computeAutoScrollSpeed,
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
const logger = createLogger('picker-area');

type DragSource = 'pointer' | 'mouse';

export class AreaPicker {
  private active = false;
  private dragging = false;
  private dragSource: DragSource | null = null;
  private pointerMouseUpPending = false;
  private pointerMouseUpTimer: ReturnType<typeof setTimeout> | null = null;
  private moved = false;
  private startClientX = 0;
  private startClientY = 0;
  private startPageX = 0;
  private startPageY = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private currentRect: SelectionRect | null = null;
  private candidates: AreaCandidate[] = [];
  private previewElements: Element[] = [];
  private autoScrollFrame: number | null = null;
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
    logger.log('start 进入范围选择模式', {
      pluginRoot: describeElement(this.options.getPluginRoot()),
      scope: this.options.getScope?.(),
    });

    document.addEventListener('pointerdown', this.handlePointerDown, true);
    document.addEventListener('pointermove', this.handlePointerMove, true);
    document.addEventListener('pointerup', this.handlePointerUp, true);
    document.addEventListener('pointercancel', this.handlePointerCancel, true);
    document.addEventListener('mousedown', this.handleMouseDown, true);
    document.addEventListener('mousemove', this.handleMouseMove, true);
    document.addEventListener('mouseup', this.handleMouseUp, true);
    document.addEventListener('click', this.handleClick, true);
    document.addEventListener('selectstart', this.blockPageEvent, true);
    document.addEventListener('dragstart', this.blockPageEvent, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('scroll', this.handleScroll, true);
    window.addEventListener('resize', this.handleResize);
    this.applyCursor();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    logger.log('stop 退出范围选择模式', { dragging: this.dragging, moved: this.moved });

    document.removeEventListener('pointerdown', this.handlePointerDown, true);
    document.removeEventListener('pointermove', this.handlePointerMove, true);
    document.removeEventListener('pointerup', this.handlePointerUp, true);
    document.removeEventListener('pointercancel', this.handlePointerCancel, true);
    document.removeEventListener('mousedown', this.handleMouseDown, true);
    document.removeEventListener('mousemove', this.handleMouseMove, true);
    document.removeEventListener('mouseup', this.handleMouseUp, true);
    document.removeEventListener('click', this.handleClick, true);
    document.removeEventListener('selectstart', this.blockPageEvent, true);
    document.removeEventListener('dragstart', this.blockPageEvent, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('scroll', this.handleScroll, true);
    window.removeEventListener('resize', this.handleResize);

    this.cancelDrag();
    this.clearSuppressClick();
    this.restoreCursor();
  }

  destroy(): void {
    logger.log('destroy 销毁范围选择器');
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

  private handlePointerDown = (event: PointerEvent): void => {
    if (!this.active) return;
    if (event.button !== 0) return;
    if (this.pathContainsPlugin(event)) return;

    // 在页面区域按下时阻止页面默认行为（文字选中、图片拖拽、焦点转移等）
    event.preventDefault();
    event.stopPropagation();

    if (this.dragging) {
      // 已有拖拽进行中（如重复按下），不重复启动
      logger.log('pointerdown 拖拽已在进行，忽略', { dragSource: this.dragSource });
      return;
    }

    const target = this.resolveEventElement(event);
    logger.log('pointerdown 开始拖拽', {
      target: describeElement(target),
      isPluginOverlay: this.isPluginOverlay(target),
      button: event.button,
      pointerType: event.pointerType,
      clientX: event.clientX,
      clientY: event.clientY,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    });
    if (this.isPluginOverlay(target)) return;

    this.startDrag(event, 'pointer');
  };

  private handleMouseDown = (event: MouseEvent): void => {
    if (!this.active) return;
    if (event.button !== 0) return;
    if (this.pathContainsPlugin(event)) return;

    // 在页面区域按下时阻止页面默认行为（文字选中、图片拖拽、焦点转移等）
    event.preventDefault();
    event.stopPropagation();

    // 真实浏览器中 pointerdown 先于 mousedown：同一次拖拽已由 pointer 启动，忽略兼容 mousedown
    if (this.dragging && this.dragSource === 'pointer') {
      logger.log('mousedown 与 pointerdown 重复，忽略');
      return;
    }

    const target = this.resolveEventElement(event);
    logger.log('mousedown 开始拖拽', {
      target: describeElement(target),
      isPluginOverlay: this.isPluginOverlay(target),
      button: event.button,
      clientX: event.clientX,
      clientY: event.clientY,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    });
    if (this.isPluginOverlay(target)) return;

    this.startDrag(event, 'mouse');
  };

  private startDrag(event: MouseEvent | PointerEvent, source: DragSource): void {
    this.cancelDrag();
    this.clearSuppressClick();
    this.dragging = true;
    this.dragSource = source;
    this.moved = false;
    this.startClientX = event.clientX;
    this.startClientY = event.clientY;
    this.startPageX = event.clientX + window.scrollX;
    this.startPageY = event.clientY + window.scrollY;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    // 候选元素缓存为文档坐标，后续滚动不会让已缓存坐标失效
    this.candidates = collectAreaCandidates({
      doc: document,
      pluginRoot: this.options.getPluginRoot(),
      scrollOffset: { x: window.scrollX, y: window.scrollY },
    });
    logger.log(`${source} 候选元素收集完成`, {
      candidateCount: this.candidates.length,
      startPageX: this.startPageX,
      startPageY: this.startPageY,
    });
  }

  private handlePointerMove = (event: PointerEvent): void => {
    this.handleDragMove(event);
  };

  private handleMouseMove = (event: MouseEvent): void => {
    this.handleDragMove(event);
  };

  private handleDragMove(event: MouseEvent | PointerEvent): void {
    if (!this.active || !this.dragging) return;
    event.preventDefault();
    event.stopPropagation();

    // pointermove 与兼容 mousemove 坐标一致时跳过重复更新
    if (this.moved && event.clientX === this.lastClientX && event.clientY === this.lastClientY) {
      return;
    }

    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;

    if (!this.moved) {
      const distance = Math.max(
        Math.abs(event.clientX - this.startClientX),
        Math.abs(event.clientY - this.startClientY),
      );
      if (distance < AREA_SELECT_DRAG_THRESHOLD) return;
      this.moved = true;
      logger.log('mousemove 超过拖拽阈值，进入框选', { distance, threshold: AREA_SELECT_DRAG_THRESHOLD });
    }

    this.recomputeRectFromPointer();
    this.updateDragPreview(true);
    this.syncAutoScrollSchedule();
  }

  private handlePointerUp = (event: PointerEvent): void => {
    if (!this.active || !this.dragging) return;
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    if (this.dragSource !== 'pointer') {
      logger.log('pointerup 与当前拖拽来源不匹配，忽略', { dragSource: this.dragSource });
      return;
    }

    this.finishDrag(event, 'pointerup');
    this.markPointerMouseUpPending();
  };

  private handleMouseUp = (event: MouseEvent): void => {
    if (!this.active) return;

    // 真实浏览器中 pointerup 后紧跟兼容 mouseup：只拦截，不重复完成框选
    if (this.pointerMouseUpPending) {
      if (!this.pathContainsPlugin(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
      logger.log('mouseup 与 pointerup 重复，忽略');
      this.clearPointerMouseUpPending();
      return;
    }

    if (!this.dragging) return;
    event.preventDefault();
    event.stopPropagation();

    if (this.dragSource !== 'mouse') return;
    this.finishDrag(event, 'mouseup');
  };

  private finishDrag(event: MouseEvent | PointerEvent, eventName: 'mouseup' | 'pointerup'): void {
    const rect = this.currentRect;
    const wasValidDrag = this.moved && rect !== null;
    logger.log(`${eventName} 结束拖拽`, {
      wasValidDrag,
      moved: this.moved,
      rect,
      candidates: this.candidates.length,
      clientX: event.clientX,
      clientY: event.clientY,
    });
    this.stopAutoScroll();
    this.dragging = false;
    this.dragSource = null;
    this.moved = false;
    this.currentRect = null;
    this.candidates = [];
    this.previewElements = [];
    this.overlay.hide();
    this.scheduleSuppressClickReset();

    if (!wasValidDrag || !rect) return;

    // 松手时重新收集候选，避免拖拽期间页面 DOM 变化导致命中过期
    const candidates = collectAreaCandidates({
      doc: document,
      pluginRoot: this.options.getPluginRoot(),
      scrollOffset: { x: window.scrollX, y: window.scrollY },
    });
    const scope = normalizeAreaSelectScope(this.options.getScope?.());
    const elements = selectAreaElementsFromCandidates(candidates, rect, scope).filter(
      (element) => !this.options.isElementSelected?.(element),
    );
    const viewportRect = this.toViewportRect(rect);
    logger.log(`${eventName} 框选确认`, {
      candidates: candidates.length,
      scope,
      elementCount: elements.length,
      elementLabels: elements.slice(0, 12).map((element) => describeElement(element)),
      rect,
      viewportRect,
    });
    // 回调给输入框锚定的矩形换算回当前视口坐标与有效可见范围
    this.options.onSelect(elements, viewportRect);
  }

  private markPointerMouseUpPending(): void {
    this.pointerMouseUpPending = true;
    this.clearPointerMouseUpTimer();
    // 兼容 mouseup 紧随 pointerup 同步派发，兜底定时器避免禁用元素等没有 mouseup 时残留状态
    this.pointerMouseUpTimer = setTimeout(() => {
      this.pointerMouseUpPending = false;
      this.pointerMouseUpTimer = null;
    }, 0);
  }

  private clearPointerMouseUpTimer(): void {
    if (this.pointerMouseUpTimer !== null) {
      clearTimeout(this.pointerMouseUpTimer);
      this.pointerMouseUpTimer = null;
    }
  }

  private clearPointerMouseUpPending(): void {
    this.pointerMouseUpPending = false;
    this.clearPointerMouseUpTimer();
  }

  private handlePointerCancel = (event: PointerEvent): void => {
    if (!this.active) return;
    if (this.pathContainsPlugin(event)) return;
    if (!this.dragging || this.dragSource !== 'pointer') return;

    event.preventDefault();
    event.stopPropagation();
    logger.log('pointercancel 取消拖拽', {
      dragging: this.dragging,
      moved: this.moved,
      candidates: this.candidates.length,
    });
    this.cancelDrag();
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
    logger.log('Esc 取消范围选择', { dragging: this.dragging, moved: this.moved });
    event.preventDefault();
    event.stopPropagation();
    this.cancelDrag();
    this.stop();
    this.options.onCancel();
  };

  private handleWindowBlur = (): void => {
    if (!this.dragging && !this.pointerMouseUpPending) return;
    logger.log('window blur 取消拖拽');
    this.cancelDrag();
  };

  private handleResize = (): void => {
    if (!this.dragging) return;
    // 视口尺寸变化会让缓存视口矩形/锚定失效，仅在这种情况下取消拖拽
    logger.log('window resize 取消拖拽', {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    });
    this.cancelDrag();
  };

  /**
   * 拖拽期间页面滚动不再取消拖拽：起点与候选均为文档坐标，
   * 只需根据最新滚动位置重算选区并刷新选框与预览层。
   */
  private handleScroll = (): void => {
    if (!this.active || !this.dragging || !this.moved) return;
    logger.log('页面滚动，重算选区与预览', {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      lastClientX: this.lastClientX,
      lastClientY: this.lastClientY,
    });
    this.recomputeRectFromPointer();
    this.updateDragPreview(true);
  };

  /** 根据文档坐标起点与最新鼠标视口坐标 + 当前滚动偏移重算文档选区 */
  private recomputeRectFromPointer(): void {
    this.currentRect = normalizeSelectionRect(
      this.startPageX,
      this.startPageY,
      this.lastClientX + window.scrollX,
      this.lastClientY + window.scrollY,
    );
  }

  /** 把文档选区矩形换算为夹紧在当前视口内的可见矩形，供输入框锚定 */
  private toViewportRect(rect: SelectionRect): SelectionRect {
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const viewportWidth = window.innerWidth || 0;
    const viewportHeight = window.innerHeight || 0;
    return {
      left: clamp(rect.left - scrollX, 0, viewportWidth),
      top: clamp(rect.top - scrollY, 0, viewportHeight),
      right: clamp(rect.right - scrollX, 0, viewportWidth),
      bottom: clamp(rect.bottom - scrollY, 0, viewportHeight),
    };
  }

  private getScrollWidth(): number {
    return Math.max(
      document.documentElement?.scrollWidth ?? 0,
      document.body?.scrollWidth ?? 0,
    );
  }

  private getScrollHeight(): number {
    return Math.max(
      document.documentElement?.scrollHeight ?? 0,
      document.body?.scrollHeight ?? 0,
    );
  }

  private getAutoScrollDelta(): { dx: number; dy: number } {
    let dy = computeAutoScrollSpeed(this.lastClientY, window.innerHeight);
    if (dy !== 0 && this.getScrollHeight() <= window.innerHeight + 1) dy = 0;
    let dx = computeAutoScrollSpeed(this.lastClientX, window.innerWidth);
    if (dx !== 0 && this.getScrollWidth() <= window.innerWidth + 1) dx = 0;
    return { dx, dy };
  }

  /** 到达文档顶部/底部/左右极限时停止该方向的无意义滚动 */
  private clampAutoScrollDelta(dx: number, dy: number): { dx: number; dy: number } {
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    if (dx !== 0) {
      const maxScrollX = Math.max(this.getScrollWidth() - window.innerWidth, 0);
      if ((dx < 0 && scrollX <= 0) || (dx > 0 && scrollX >= maxScrollX - 0.5)) dx = 0;
    }
    if (dy !== 0) {
      const maxScrollY = Math.max(this.getScrollHeight() - window.innerHeight, 0);
      if ((dy < 0 && scrollY <= 0) || (dy > 0 && scrollY >= maxScrollY - 0.5)) dy = 0;
    }
    return { dx, dy };
  }

  private syncAutoScrollSchedule(): void {
    if (!this.active || !this.dragging || !this.moved) {
      this.stopAutoScroll();
      return;
    }
    const { dx, dy } = this.getAutoScrollDelta();
    const clamped = this.clampAutoScrollDelta(dx, dy);
    if (clamped.dx === 0 && clamped.dy === 0) {
      this.stopAutoScroll();
      return;
    }
    if (this.autoScrollFrame !== null) return;
    logger.log('scheduleAutoScroll', { dx, dy, clamped });
    if (typeof window.requestAnimationFrame !== 'function') return;
    this.autoScrollFrame = window.requestAnimationFrame(this.handleAutoScrollFrame);
  }

  private handleAutoScrollFrame = (): void => {
    this.autoScrollFrame = null;
    if (!this.active || !this.dragging || !this.moved) return;
    const { dx, dy } = this.getAutoScrollDelta();
    const clamped = this.clampAutoScrollDelta(dx, dy);
    if (clamped.dx === 0 && clamped.dy === 0) return;

    const beforeX = window.scrollX;
    const beforeY = window.scrollY;
    window.scrollBy(clamped.dx, clamped.dy);
    logger.log('autoscroll 一帧', {
      dx: clamped.dx,
      dy: clamped.dy,
      beforeX,
      beforeY,
      afterX: window.scrollX,
      afterY: window.scrollY,
    });

    // 每次自动滚动后立即刷新选区与预览层，保证跨滚屏选区实时延伸
    this.recomputeRectFromPointer();
    this.updateDragPreview(true);

    const movedPage = window.scrollX !== beforeX || window.scrollY !== beforeY;
    if (!movedPage) return;
    this.syncAutoScrollSchedule();
  };

  private stopAutoScroll(): void {
    if (this.autoScrollFrame === null) return;
    if (typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.autoScrollFrame);
    }
    this.autoScrollFrame = null;
  }

  private updateDragPreview(forcePreview = false): void {
    const rect = this.currentRect;
    if (!rect) return;
    const scope = normalizeAreaSelectScope(this.options.getScope?.());
    const elements = selectAreaElementsFromCandidates(this.candidates, rect, scope).filter(
      (element) => !this.options.isElementSelected?.(element),
    );
    const previewChanged = forcePreview || !this.samePreview(elements);
    if (previewChanged) {
      logger.log('updateDragPreview 预览更新', {
        candidates: this.candidates.length,
        hitCount: elements.length,
        scope,
        rect,
        forcePreview,
        labels: elements.slice(0, 8).map((element) => describeElement(element)),
      });
      this.previewElements = elements;
      this.overlay.showPreview(elements);
    }
    this.overlay.showSelection(rect, elements.length);
  }

  private samePreview(elements: Element[]): boolean {
    if (elements.length !== this.previewElements.length) return false;
    for (let index = 0; index < elements.length; index += 1) {
      if (elements[index] !== this.previewElements[index]) return false;
    }
    return true;
  }

  private cancelDrag(): void {
    if (this.dragging || this.moved) {
      logger.log('cancelDrag 取消当前拖拽', {
        dragging: this.dragging,
        moved: this.moved,
        candidates: this.candidates.length,
      });
    }
    this.stopAutoScroll();
    this.dragging = false;
    this.dragSource = null;
    this.clearPointerMouseUpPending();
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
    } catch (error) {
      logger.warn('applyCursor 保存/设置光标失败', { error: describeError(error) });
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
    } catch (error) {
      logger.warn('restoreCursor 恢复光标失败', { error: describeError(error) });
    }
    this.previousCursor = null;
  }
}
