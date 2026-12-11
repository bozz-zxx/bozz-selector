import { HighlightLayer } from './highlight-layer';

export interface ElementPickOptions {
  /** 按住 Ctrl / Cmd 点击时为 true：保持选择模式，继续多选 */
  keepActive: boolean;
}

export interface ElementPickerOptions {
  /** 返回插件在页面中的 shadow host，用于忽略插件自身元素 */
  getPluginRoot: () => Element | null;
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
  /** 在按下阶段记录 Ctrl / Cmd 状态，避免个别环境下 click 事件丢失修饰键 */
  private modifierPressed = false;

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
    this.modifierPressed = false;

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
    return candidate;
  }

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.active) return;
    const target = this.resolveTarget(event);
    if (!target) {
      this.setTarget(null);
      return;
    }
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

    if (event.type === 'mousedown' || event.type === 'pointerdown') {
      const mouseEvent = event as MouseEvent;
      this.modifierPressed = Boolean(mouseEvent.ctrlKey || mouseEvent.metaKey);
    }

    event.preventDefault();
    event.stopPropagation();
  };

  private handleClick = (event: MouseEvent): void => {
    if (!this.active) return;
    if (this.pathContainsPlugin(event)) return;

    const target = this.resolveTarget(event);
    if (!target) return;

    // Ctrl / Cmd + 点击：多选，不退出选择模式
    const keepActive = event.ctrlKey || event.metaKey || this.modifierPressed;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (!keepActive) {
      this.stop();
    }
    this.options.onPick(target, { keepActive });
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    if (event.key !== 'Escape') return;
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
