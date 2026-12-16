import { HIGHLIGHT_Z_INDEX } from '../../../core/constants';
import { createLogger } from '../../../core/logger';
import { clamp } from '../../../core/utils';
import { rectHeight, rectWidth, type SelectionRect } from './area-selection';

const logger = createLogger('area-select-overlay');

/**
 * 范围选择模式（拖拽框选）的视觉层：
 * - 虚线边框 + 浅半透明遮罩的拖拽选框；
 * - 拖拽过程中实时显示命中元素的预览边框与命中数量标签。
 * 所有节点均为 fixed + pointer-events: none，不修改页面元素自身样式。
 */
export class AreaSelectOverlay {
  private readonly doc: Document;
  private box: HTMLElement | null = null;
  private label: HTMLElement | null = null;
  private readonly previewBoxes: HTMLElement[] = [];
  private previewElements: Element[] = [];
  private visible = false;

  constructor(doc: Document = document) {
    this.doc = doc;
  }

  /**
   * 显示拖拽选框与命中数量标签。
   * rect 为文档坐标，渲染时减去当前滚动偏移并夹紧到视口可见范围，
   * 使选框紧贴拖拽起点并在页面滚动时平滑延伸。
   */
  showSelection(rect: SelectionRect, count: number): void {
    this.ensureCreated();
    if (!this.box || !this.label) return;

    const viewportRect = this.toViewportRect(rect);
    if (!viewportRect) {
      logger.log('showSelection 选区不在视口内', { rect, count });
      this.box.style.display = 'none';
      this.label.style.display = 'none';
      return;
    }
    this.visible = true;

    const left = Math.round(viewportRect.left);
    const top = Math.round(viewportRect.top);
    const width = Math.max(Math.round(rectWidth(viewportRect)), 1);
    const height = Math.max(Math.round(rectHeight(viewportRect)), 1);
    logger.log('showSelection', { rect, viewportRect, count, left, top, width, height });

    this.box.style.display = 'block';
    this.box.style.left = `${left}px`;
    this.box.style.top = `${top}px`;
    this.box.style.width = `${width}px`;
    this.box.style.height = `${height}px`;

    this.label.textContent = `${count} 个元素`;
    this.label.style.display = 'block';
    const viewportWidth = this.doc.defaultView?.innerWidth ?? 1024;
    const viewportHeight = this.doc.defaultView?.innerHeight ?? 768;
    const estimatedWidth = Math.min(this.label.textContent.length * 10 + 16, 160);
    this.label.style.left = `${clamp(left, 4, Math.max(viewportWidth - estimatedWidth - 4, 4))}px`;
    const labelTop = top >= 22 ? top - 20 : top + 2;
    this.label.style.top = `${clamp(labelTop, 4, Math.max(viewportHeight - 20, 4))}px`;
  }

  /** 将文档坐标矩形转换为夹紧在视口内的可见矩形（无交集时返回 null） */
  private toViewportRect(rect: SelectionRect): SelectionRect | null {
    const view = this.doc.defaultView;
    const scrollX = view?.scrollX ?? 0;
    const scrollY = view?.scrollY ?? 0;
    const viewportWidth = view?.innerWidth ?? 1024;
    const viewportHeight = view?.innerHeight ?? 768;
    const left = clamp(rect.left - scrollX, 0, viewportWidth);
    const right = clamp(rect.right - scrollX, 0, viewportWidth);
    const top = clamp(rect.top - scrollY, 0, viewportHeight);
    const bottom = clamp(rect.bottom - scrollY, 0, viewportHeight);
    if (right <= left || bottom <= top) {
      logger.log('toViewportRect 与视口无交集', {
        rect,
        scrollX,
        scrollY,
        viewportWidth,
        viewportHeight,
      });
      return null;
    }
    return { left, top, right, bottom };
  }

  /** 实时显示/更新将被选中的元素预览框（按当前视口坐标刷新，滚出视口的元素跳过渲染） */
  showPreview(elements: Element[]): void {
    this.ensureCreated();
    this.previewElements = elements;
    logger.log('showPreview', { count: elements.length });
    const view = this.doc.defaultView;
    const viewportWidth = view?.innerWidth ?? 1024;
    const viewportHeight = view?.innerHeight ?? 768;
    let renderIndex = 0;

    for (const element of elements) {
      if (!element.isConnected) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (
        rect.right <= 0 ||
        rect.left >= viewportWidth ||
        rect.bottom <= 0 ||
        rect.top >= viewportHeight
      ) {
        continue;
      }
      // 命中父元素与其子孙在 all 策略下会重叠，都保留预览即可
      const preview = this.ensurePreviewBox(renderIndex);
      preview.style.display = 'block';
      preview.style.left = `${Math.round(rect.left)}px`;
      preview.style.top = `${Math.round(rect.top)}px`;
      preview.style.width = `${Math.max(Math.round(rect.width), 1)}px`;
      preview.style.height = `${Math.max(Math.round(rect.height), 1)}px`;
      renderIndex += 1;
    }

    for (let index = renderIndex; index < this.previewBoxes.length; index += 1) {
      const box = this.previewBoxes[index];
      if (box) box.style.display = 'none';
    }
  }

  get previewCount(): number {
    return this.previewElements.length;
  }

  hide(): void {
    if (this.visible || this.previewElements.length > 0) {
      logger.log('hide 隐藏范围选择层', { previewCount: this.previewElements.length });
    }
    this.visible = false;
    this.previewElements = [];
    if (this.box) this.box.style.display = 'none';
    if (this.label) this.label.style.display = 'none';
    for (const preview of this.previewBoxes) {
      preview.style.display = 'none';
    }
  }

  destroy(): void {
    logger.log('destroy 销毁范围选择层', { previewBoxes: this.previewBoxes.length });
    this.visible = false;
    this.previewElements = [];
    this.box?.remove();
    this.label?.remove();
    this.box = null;
    this.label = null;
    for (const preview of this.previewBoxes) {
      preview.remove();
    }
    this.previewBoxes.length = 0;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  private ensureContainer(): HTMLElement | null {
    return this.doc.body ?? this.doc.documentElement;
  }

  private ensureCreated(): void {
    if (this.box?.isConnected && this.label?.isConnected) return;
    const container = this.ensureContainer();
    if (!container) {
      logger.warn('ensureCreated 无可用容器');
      return;
    }

    this.box = this.doc.createElement('div');
    this.box.setAttribute('data-vpb-area-box', 'box');
    this.box.style.cssText = [
      'position: fixed',
      'pointer-events: none',
      `z-index: ${HIGHLIGHT_Z_INDEX}`,
      'border: 1.5px dashed #0f1419',
      'outline: 1px solid rgba(255, 255, 255, 0.9)',
      'background-color: rgba(15, 20, 25, 0.07)',
      'border-radius: 2px',
      'box-sizing: border-box',
      'display: none',
      'margin: 0',
      'padding: 0',
    ].join(';');

    this.label = this.doc.createElement('div');
    this.label.setAttribute('data-vpb-area-box', 'label');
    this.label.style.cssText = [
      'position: fixed',
      'pointer-events: none',
      `z-index: ${HIGHLIGHT_Z_INDEX + 1}`,
      'background-color: #000000',
      'color: #eff3f4',
      'border: 1px solid #2f3336',
      'font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      'font-size: 11px',
      'line-height: 16px',
      'padding: 1px 6px',
      'border-radius: 4px',
      'white-space: nowrap',
      'display: none',
      'margin: 0',
      'box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35)',
    ].join(';');

    container.appendChild(this.box);
    container.appendChild(this.label);
  }

  private ensurePreviewBox(index: number): HTMLElement {
    const existing = this.previewBoxes[index];
    if (existing?.isConnected) return existing;

    const container = this.ensureContainer();
    const box = this.doc.createElement('div');
    box.setAttribute('data-vpb-area-preview', 'box');
    box.style.cssText = [
      'position: fixed',
      'pointer-events: none',
      `z-index: ${HIGHLIGHT_Z_INDEX - 1}`,
      'border: 1px solid rgba(15, 20, 25, 0.82)',
      'box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.65)',
      'background-color: rgba(15, 20, 25, 0.1)',
      'border-radius: 2px',
      'box-sizing: border-box',
      'display: none',
      'margin: 0',
      'padding: 0',
    ].join(';');
    container?.appendChild(box);
    this.previewBoxes[index] = box;
    return box;
  }
}
