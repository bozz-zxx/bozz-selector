import {
  EDITOR_CONTENT_VERTICAL_PADDING,
  EDITOR_MAX_VIEWPORT_RATIO,
  EDITOR_MIN_HEIGHT,
} from '../../../core/constants';
import { clamp } from '../../../core/utils';

/**
 * 计算当前视口允许的编辑器最大总高度（含顶部拖动栏、正文输入区与底部工具栏）。
 * 先按视口比例计算稳定上限，视口过矮时不低于最小高度，保证输入框仍可用。
 */
export function computeMaxCapsuleHeight(viewportHeight: number): number {
  const safeViewportHeight = Number.isFinite(viewportHeight)
    ? Math.max(viewportHeight, 0)
    : 0;
  return Math.max(
    Math.round(safeViewportHeight * EDITOR_MAX_VIEWPORT_RATIO),
    EDITOR_MIN_HEIGHT,
  );
}

/**
 * 计算编辑器最终显示高度：由内容高度驱动，限制在最小高度与视口最大高度之间。
 * 超过最大高度后返回值固定为上限，继续输入/换行不会再撑高窗口，正文区域改为内部滚动。
 */
export function computeCapsuleHeight(contentHeight: number, viewportHeight: number): number {
  const safeContentHeight = Number.isFinite(contentHeight)
    ? Math.max(contentHeight, 0)
    : 0;
  return clamp(
    safeContentHeight + EDITOR_CONTENT_VERTICAL_PADDING,
    EDITOR_MIN_HEIGHT,
    computeMaxCapsuleHeight(viewportHeight),
  );
}

/**
 * 将编辑器测量的自然内容高度（正文 + 滚动容器 padding + 工具栏）收敛到
 * 外层最大高度对应的上报上限，避免超过上限后仍持续触发外层高度状态更新。
 */
export function clampContentHeightToMaxCapsule(
  rawContentHeight: number,
  maxCapsuleHeight: number,
): number {
  const safeRawHeight = Number.isFinite(rawContentHeight)
    ? Math.max(Math.ceil(rawContentHeight), 0)
    : 0;
  const maxReportedHeight = Math.max(
    maxCapsuleHeight - EDITOR_CONTENT_VERTICAL_PADDING,
    0,
  );
  return Math.min(safeRawHeight, maxReportedHeight);
}
