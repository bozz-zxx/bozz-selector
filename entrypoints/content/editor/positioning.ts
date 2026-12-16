import {
  EDITOR_ANCHOR_GAP_ABOVE,
  EDITOR_ANCHOR_GAP_BELOW,
  EDITOR_ANCHOR_VIEWPORT_MARGIN,
} from '../../../core/constants';
import { createLogger } from '../../../core/logger';
import { clamp } from '../../../core/utils';

const logger = createLogger('positioning');

/** 所选元素在视口中的位置（DOMRect 的纯数据子集） */
export interface AnchorRect {
  left: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

/** 计算定位时需要的编辑器与视口尺寸 */
export interface EditorGeometry {
  /** 编辑器目标宽度（px） */
  width: number;
  /** 编辑器当前高度（px） */
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

/**
 * 编辑器的锚定位置。
 * - below / 夹紧时用 top 定位；above 时用 bottom 定位，
 *   这样内容增高时输入框向上扩展，不会遮挡所选元素。
 */
export interface AnchoredPosition {
  left: number;
  top?: number;
  bottom?: number;
  placement: 'below' | 'above';
}

/**
 * 计算输入框相对所选元素的位置：
 * 1. 水平居中于元素，并夹紧在视口内；
 * 2. 优先放在元素下方，下方空间不足时翻转到元素上方；
 * 3. 上下都放不下时夹紧到视口内。
 */
export function computeAnchoredPosition(
  rect: AnchorRect,
  geometry: EditorGeometry,
): AnchoredPosition {
  const margin = EDITOR_ANCHOR_VIEWPORT_MARGIN;
  const width = Math.min(
    geometry.width,
    Math.max(geometry.viewportWidth - margin * 2, 160),
  );
  const height = geometry.height;
  const maxLeft = Math.max(geometry.viewportWidth - width - margin, margin);
  const left = Math.round(clamp(rect.left + rect.width / 2 - width / 2, margin, maxLeft));

  const belowTop = rect.bottom + EDITOR_ANCHOR_GAP_BELOW;
  const aboveBottom = rect.top - EDITOR_ANCHOR_GAP_ABOVE;
  const aboveTop = aboveBottom - height;
  logger.log('computeAnchoredPosition 计算', {
    rect,
    geometry,
    margin,
    width,
    height,
    maxLeft,
    left,
    belowTop,
    aboveBottom,
    aboveTop,
    spaceBelow: geometry.viewportHeight - margin - belowTop,
    spaceAbove: rect.top - EDITOR_ANCHOR_GAP_ABOVE - margin,
  });
  if (belowTop + height <= geometry.viewportHeight - margin) {
    const result = { left, top: Math.round(belowTop), placement: 'below' as const };
    logger.log('computeAnchoredPosition 结果', { ...result, reason: '下方空间足够' });
    return result;
  }

  if (aboveTop >= margin) {
    const result = {
      left,
      bottom: Math.round(geometry.viewportHeight - aboveBottom),
      placement: 'above' as const,
    };
    logger.log('computeAnchoredPosition 结果', { ...result, reason: '下方空间不足，翻转到上方' });
    return result;
  }

  // 上下都放不下（元素几乎占满视口）：优先保证输入框完整可见
  const top = clamp(
    belowTop,
    margin,
    Math.max(geometry.viewportHeight - height - margin, margin),
  );
  const result = { left, top: Math.round(top), placement: 'below' as const };
  logger.log('computeAnchoredPosition 结果', { ...result, reason: '上下空间均不足，夹紧到视口内' });
  return result;
}
