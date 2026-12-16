import { createLogger, describeElement, describeError } from '../../../core/logger';
import { HighlightLayer } from './highlight-layer';

const logger = createLogger('picker-element');

export interface ElementPickOptions {
  /** 选中元素后是否保持选择模式（现默认持续保持，直到用户主动退出或按 Esc） */
  keepActive: boolean;
}

export interface ElementPickerOptions {
  /** 返回插件在页面中的 shadow host，用于忽略插件自身元素 */
  getPluginRoot: () => Element | null;
  /** 判断目标元素是否已被选择过；已选元素不可再次选择 */
  isElementSelected?: (element: Element) => boolean;
  /** 用户点击已选择过的元素时的反馈回调 */
  onAlreadySelected?: (element: Element) => void;
  /** 用户点击选中了某个元素 */
  onPick: (element: Element, options: ElementPickOptions) => void;
  /** 用户按 Esc 取消选择 */
  onCancel: () => void;
}

/**
 * 元素选择器：类似 DevTools Inspect Element 的交互。
 * 选择模式会拦截页面上的鼠标事件，确保不会误触跳转、提交表单等行为。
 */
export class ElementPicker {
  private active = false;
  private target: Element | null = null;
  private overlay: HighlightLayer;
  private readonly options: ElementPickerOptions;
  private previousCursor: { value: string; priority: string } | null = null;

  constructor(options: ElementPickerOptions) {
    this.options = options;
    this.overlay = new HighlightLayer();
  }

  get isActive(): boolean {
    return this.active;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    logger.log('start 进入元素选择模式', {
      pluginRoot: describeElement(this.options.getPluginRoot()),
    });

    document.addEventListener('mousemove', this.handleMouseMove, true);
    document.addEventListener('mousedown', this.blockEvent, true);
    document.addEventListener('mouseup', this.blockEvent, true);
    document.addEventListener('pointerdown', this.blockEvent, true);
    document.addEventListener('pointerup', this.blockEvent, true);
    document.addEventListener('click', this.handleClick, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('scroll', this.handleReposition, true);
    window.addEventListener('resize', this.handleReposition);
    this.applyCursor();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    logger.log('stop 退出元素选择模式', { target: describeElement(this.target) });

    document.removeEventListener('mousemove', this.handleMouseMove, true);
    document.removeEventListener('mousedown', this.blockEvent, true);
    document.removeEventListener('mouseup', this.blockEvent, true);
    document.removeEventListener('pointerdown', this.blockEvent, true);
    document.removeEventListener('pointerup', this.blockEvent, true);
    document.removeEventListener('click', this.handleClick, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    window.removeEventListener('scroll', this.handleReposition, true);
    window.removeEventListener('resize', this.handleReposition);

    this.target = null;
    this.overlay.hide();
    this.restoreCursor();
  }

  destroy(): void {
    logger.log('destroy 销毁元素选择器');
    this.stop();
    this.overlay.destroy();
  }

  private pathContainsPlugin(event: Event): boolean {
    const root = this.options.getPluginRoot();
    if (!root) return false;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    return path.includes(root);
  }

  private resolveTarget(event: Event): Element | null {
    if (this.pathContainsPlugin(event)) return null;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const candidate = path[0] ?? event.target;
    if (!(candidate instanceof Element)) return null;
    if (candidate === document.documentElement) return null;
    if (candidate.closest('[data-vpb-highlight], [data-vpb-selected]')) return null;
    return candidate;
  }

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.active) return;
    const target = this.resolveTarget(event);
    if (!target) {
      if (this.target !== null) {
        logger.log('mousemove 目标为空（插件宿主/根元素/高亮层）', {
          rawTarget: describeElement(event.target as Element | null),
        });
      }
      this.setCursorStyle('crosshair');
      this.setTarget(null);
      return;
    }
    const alreadySelected = Boolean(this.options.isElementSelected?.(target));
    if (target !== this.target || alreadySelected) {
      logger.log('mousemove 命中目标', {
        target: describeElement(target),
        alreadySelected,
        previousTarget: describeElement(this.target),
        modifiers: {
          ctrl: event.ctrlKey,
          alt: event.altKey,
          shift: event.shiftKey,
          meta: event.metaKey,
        },
      });
    }
    if (alreadySelected) {
      this.setCursorStyle('not-allowed');
      this.setTarget(null);
      return;
    }
    this.setCursorStyle('crosshair');
    this.setTarget(target);
  };

  private setTarget(target: Element | null): void {
    this.target = target;
    if (!target) {
      this.overlay.hide();
      return;
    }
    this.overlay.show(target);
  }

  private handleReposition = (): void => {
    if (!this.active) return;
    this.overlay.refresh();
  };

  private blockEvent = (event: Event): void => {
    if (!this.active) return;
    if (this.pathContainsPlugin(event)) return;

    event.preventDefault();
    event.stopPropagation();
  };

  private handleClick = (event: MouseEvent): void => {
    if (!this.active) return;
    if (this.pathContainsPlugin(event)) return;

    const target = this.resolveTarget(event);
    logger.log('click 确认选择', {
      target: describeElement(target),
      modifiers: {
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        meta: event.metaKey,
      },
      button: event.button,
    });
    if (!target) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    // 已选择过的元素禁止重复选择，保持当前选择模式以便继续选其他元素
    if (this.options.isElementSelected?.(target)) {
      logger.log('click 目标已选过，忽略', { target: describeElement(target) });
      this.options.onAlreadySelected?.(target);
      return;
    }

    // 选中元素后不主动退出选择模式，仅在用户点击退出按钮或按 Esc 时退出
    this.options.onPick(target, { keepActive: true });
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    if (event.key !== 'Escape') return;
    logger.log('Esc 取消元素选择');
    event.preventDefault();
    event.stopPropagation();
    this.stop();
    this.options.onCancel();
  };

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

  private setCursorStyle(cursor: 'crosshair' | 'not-allowed'): void {
    try {
      document.documentElement.style.setProperty('cursor', cursor, 'important');
    } catch {
      // ignore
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
