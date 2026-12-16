import { HIGHLIGHT_Z_INDEX } from '../../../core/constants';
import { createLogger, describeElement, describeError } from '../../../core/logger';
import { clamp } from '../../../core/utils';

const logger = createLogger('highlight-layer');

/**
 * 元素选择模式下的高亮层。
 * 使用独立的 fixed 定位元素绘制，不会修改目标元素的任何样式。
 */
export class HighlightLayer {
  private box: HTMLElement | null = null;
  private label: HTMLElement | null = null;
  private target: Element | null = null;
  private readonly doc: Document;

  constructor(doc: Document = document) {
    this.doc = doc;
  }

  show(target: Element): void {
    if (!target || !target.isConnected) {
      logger.log('show 跳过：目标不存在或已移除', { target: describeElement(target) });
      this.hide();
      return;
    }
    if (target === this.doc.documentElement) {
      logger.log('show 跳过：目标为 documentElement');
      this.hide();
      return;
    }

    const rect = target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      logger.log('show 跳过：目标尺寸为 0', { target: describeElement(target) });
      this.hide();
      return;
    }

    this.ensureCreated();
    this.target = target;
    logger.log('show 渲染高亮', {
      target: describeElement(target),
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      boxConnected: Boolean(this.box?.isConnected),
    });
    this.render(rect, target);
  }

  /** 滚动、窗口缩放后重新计算位置 */
  refresh(): void {
    if (!this.target) return;
    if (!this.target.isConnected) {
      logger.log('refresh 目标已移除，隐藏高亮', { target: describeElement(this.target) });
      this.hide();
      return;
    }
    this.show(this.target);
  }

  hide(): void {
    if (this.target) {
      logger.log('hide 隐藏高亮', { target: describeElement(this.target) });
    }
    this.target = null;
    if (this.box) this.box.style.display = 'none';
    if (this.label) this.label.style.display = 'none';
  }

  destroy(): void {
    logger.log('destroy 销毁高亮层');
    this.target = null;
    this.box?.remove();
    this.label?.remove();
    this.box = null;
    this.label = null;
  }

  private ensureCreated(): void {
    if (this.box?.isConnected && this.label?.isConnected) return;

    const container = this.doc.body ?? this.doc.documentElement;
    if (!container) {
      logger.warn('ensureCreated 无可用容器');
      return;
    }

    this.box = this.doc.createElement('div');
    this.box.setAttribute('data-vpb-highlight', 'box');
    this.box.style.cssText = [
      'position: fixed',
      'pointer-events: none',
      'z-index: ' + HIGHLIGHT_Z_INDEX,
      'border: 1.5px solid #0f1419',
      'outline: 1px solid rgba(255, 255, 255, 0.85)',
      'background-color: rgba(15, 20, 25, 0.12)',
      'border-radius: 2px',
      'box-sizing: border-box',
      'display: none',
      'margin: 0',
      'padding: 0',
      'transition: left 40ms linear, top 40ms linear, width 40ms linear, height 40ms linear',
    ].join(';');

    this.label = this.doc.createElement('div');
    this.label.setAttribute('data-vpb-highlight', 'label');
    this.label.style.cssText = [
      'position: fixed',
      'pointer-events: none',
      'z-index: ' + (HIGHLIGHT_Z_INDEX + 1),
      'background-color: #000000',
      'color: #eff3f4',
      'border: 1px solid #2f3336',
      'font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      'font-size: 11px',
      'line-height: 16px',
      'padding: 1px 6px',
      'border-radius: 4px',
      'white-space: nowrap',
      'max-width: 320px',
      'overflow: hidden',
      'text-overflow: ellipsis',
      'display: none',
      'margin: 0',
      'box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35)',
    ].join(';');

    container.appendChild(this.box);
    container.appendChild(this.label);
  }

  private render(rect: DOMRect, target: Element): void {
    if (!this.box || !this.label) {
      logger.warn('render 缺少高亮 DOM 节点');
      return;
    }

    const box = this.box;
    const label = this.label;
    box.style.display = 'block';
    box.style.left = `${Math.round(rect.left)}px`;
    box.style.top = `${Math.round(rect.top)}px`;
    box.style.width = `${Math.max(Math.round(rect.width), 1)}px`;
    box.style.height = `${Math.max(Math.round(rect.height), 1)}px`;

    label.textContent = describeTarget(target);
    label.style.display = 'block';

    const viewportWidth = this.doc.defaultView?.innerWidth ?? 1024;
    const estimatedWidth = Math.min(label.textContent.length * 7 + 16, 320);
    const left = clamp(Math.round(rect.left), 4, Math.max(viewportWidth - estimatedWidth - 4, 4));
    const top = rect.top >= 22 ? Math.round(rect.top) - 20 : Math.round(rect.top) + 2;
    label.style.left = `${left}px`;
    label.style.top = `${top}px`;
  }
}

function describeTarget(target: Element): string {
  const tag = target.tagName.toLowerCase();
  const id = target.id ? `#${target.id}` : '';
  let className = '';
  const raw = (target as Element & { className?: unknown }).className;
  if (typeof raw === 'string' && raw.trim()) {
    className = `.${raw.trim().split(/\s+/).slice(0, 2).join('.')}`;
  }
  return `${tag}${id}${className}`;
}
