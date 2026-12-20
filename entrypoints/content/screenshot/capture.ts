import { browser } from 'wxt/browser';
import {
  SCREENSHOT_PADDING_PX,
  SCREENSHOT_THUMBNAIL_MAX_HEIGHT,
  SCREENSHOT_THUMBNAIL_MAX_WIDTH,
} from '../../../core/constants';
import { canvasToPngBlob } from '../../../core/clipboard';
import { createLogger, describeElement, describeError } from '../../../core/logger';
import type { CaptureVisibleTabResponse } from '../../../core/types';

const logger = createLogger('screenshot');

export interface ViewportRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ThumbnailSize {
  width: number;
  height: number;
}

export interface PixelScale {
  x: number;
  y: number;
}

export interface ImagePixelSize {
  width: number;
  height: number;
}

export interface ScreenshotCaptureResult {
  dataUrl: string;
  width: number;
  height: number;
  /** 用于写入剪贴板的原始裁剪分辨率 PNG Blob（不持久化到文档） */
  clipboardBlob?: Blob;
}

export interface CaptureElementScreenshotOptions {
  /** 插件宿主等需要在截图期间隐藏的额外元素 */
  pluginRoot?: Element | null;
  /** 截图边距（px），默认包含四周上下文 */
  padding?: number;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 计算元素截图在视口内的裁剪区域（CSS 像素）：
 * 四周扩展 padding，并夹紧在视口边界内。
 */
export function computeCaptureRect(
  rect: ViewportRectLike,
  viewport: ViewportSize,
  padding: number = SCREENSHOT_PADDING_PX,
): CropRect {
  const viewportWidth = Math.max(1, Math.floor(viewport.width));
  const viewportHeight = Math.max(1, Math.floor(viewport.height));
  const left = clampNumber(Math.floor(rect.left - padding), 0, viewportWidth - 1);
  const top = clampNumber(Math.floor(rect.top - padding), 0, viewportHeight - 1);
  const right = clampNumber(Math.ceil(rect.right + padding), left + 1, viewportWidth);
  const bottom = clampNumber(Math.ceil(rect.bottom + padding), top + 1, viewportHeight);
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/**
 * 把 CSS 像素裁剪区域换算为截图像素坐标，并在已知图像尺寸时夹紧宽高，
 * 避免边缘四舍五入后 sx + sw 超出图像边界。
 */
export function computePixelCrop(
  crop: CropRect,
  scale: PixelScale,
  imageSize: ImagePixelSize,
): CropRect {
  const sx = Math.max(0, Math.round(crop.x * scale.x));
  const sy = Math.max(0, Math.round(crop.y * scale.y));
  const rawWidth = Math.round(crop.width * scale.x);
  const rawHeight = Math.round(crop.height * scale.y);
  const maxWidth = imageSize.width > 0 ? Math.max(1, imageSize.width - sx) : rawWidth;
  const maxHeight = imageSize.height > 0 ? Math.max(1, imageSize.height - sy) : rawHeight;
  return {
    x: sx,
    y: sy,
    width: Math.max(1, Math.min(maxWidth, rawWidth)),
    height: Math.max(1, Math.min(maxHeight, rawHeight)),
  };
}

/** 按最大宽高比例缩放，生成缩略图尺寸（不放大） */
export function computeThumbnailSize(
  width: number,
  height: number,
  maxWidth: number = SCREENSHOT_THUMBNAIL_MAX_WIDTH,
  maxHeight: number = SCREENSHOT_THUMBNAIL_MAX_HEIGHT,
): ThumbnailSize {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const safeMaxWidth = Math.max(1, maxWidth);
  const safeMaxHeight = Math.max(1, maxHeight);
  const scale = Math.min(1, safeMaxWidth / safeWidth, safeMaxHeight / safeHeight);
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  };
}

function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(finish));
    }
    setTimeout(finish, 120);
  });
}

function ensureElementInViewport(element: Element, padding: number): void {
  const rect = element.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const fullyVisible =
    rect.width > 0 &&
    rect.height > 0 &&
    rect.top >= padding &&
    rect.left >= padding &&
    rect.right <= viewportWidth - padding &&
    rect.bottom <= viewportHeight - padding;
  if (fullyVisible) return;
  try {
    element.scrollIntoView({
      block: 'center',
      inline: 'center',
      behavior: 'instant' as ScrollBehavior,
    });
  } catch {
    element.scrollIntoView({ block: 'center', inline: 'center' });
  }
}

/** 截图时需要隐藏的插件叠加层：已选蒙版、单选高亮、范围选择选框与预览框 */
const CAPTURE_HIDE_SELECTOR = [
  '[data-vpb-selected]',
  '[data-vpb-highlight]',
  '[data-vpb-area-box]',
  '[data-vpb-area-preview]',
].join(', ');

/** 收集截图期间需要临时隐藏的插件 UI 与叠加层元素 */
export function collectCaptureHideElements(
  doc: Document,
  extraElements: Iterable<Element> = [],
): Element[] {
  const elements = new Set<Element>(extraElements);
  doc.querySelectorAll(CAPTURE_HIDE_SELECTOR).forEach((element) => elements.add(element));
  return Array.from(elements);
}

/** 临时隐藏插件 UI 与已选/高亮/范围选择蒙版，避免它们出现在截图里 */
function hideUiForCapture(extraElements: Element[]): () => void {
  const elements = collectCaptureHideElements(document, extraElements);

  const saved: Array<{ element: HTMLElement; value: string; priority: string }> = [];
  for (const element of elements) {
    if (!(element instanceof HTMLElement)) continue;
    saved.push({
      element,
      value: element.style.getPropertyValue('visibility'),
      priority: element.style.getPropertyPriority('visibility'),
    });
    element.style.setProperty('visibility', 'hidden', 'important');
  }

  return () => {
    for (const entry of saved) {
      if (entry.value) {
        entry.element.style.setProperty('visibility', entry.value, entry.priority);
      } else {
        entry.element.style.removeProperty('visibility');
      }
    }
  };
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('截图图像加载失败'));
    image.src = dataUrl;
  });
}

/**
 * 截取指定元素所在区域（含四周上下文边距），裁剪并压缩为缩略图 data URL，
 * 同时导出原始裁剪分辨率的 PNG Blob 供写入系统剪贴板。
 * 通过 background 调用 tabs.captureVisibleTab，内容脚本内用 canvas 裁剪。
 */
export async function captureElementScreenshot(
  element: Element,
  options: CaptureElementScreenshotOptions = {},
): Promise<ScreenshotCaptureResult> {
  if (!element.isConnected) {
    throw new Error('目标元素已从页面中移除');
  }
  const padding = options.padding ?? SCREENSHOT_PADDING_PX;
  logger.log('captureElementScreenshot 开始', {
    target: describeElement(element),
    padding,
    pluginRoot: describeElement(options.pluginRoot),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    scroll: { x: window.scrollX, y: window.scrollY },
  });
  const rectBeforeScroll = element.getBoundingClientRect();
  ensureElementInViewport(element, padding);
  logger.log('ensureElementInViewport 完成', {
    rectBefore: {
      left: Math.round(rectBeforeScroll.left),
      top: Math.round(rectBeforeScroll.top),
      width: Math.round(rectBeforeScroll.width),
      height: Math.round(rectBeforeScroll.height),
    },
  });
  await waitForPaint();

  const restoreUi = hideUiForCapture(options.pluginRoot ? [options.pluginRoot] : []);
  try {
    await waitForPaint();
    const viewport: ViewportSize = { width: window.innerWidth, height: window.innerHeight };
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      logger.warn('captureElementScreenshot 目标元素不可见', {
        target: describeElement(element),
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      });
      throw new Error('目标元素当前不可见，无法截图');
    }

    logger.log('请求 background 捕获可见区域', { rect: { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } });
    const response = (await browser.runtime.sendMessage({
      type: 'vpb:capture-visible-tab',
    })) as CaptureVisibleTabResponse | undefined;
    if (!response?.ok || !response.dataUrl) {
      logger.warn('captureElementScreenshot 获取可见区域失败', {
        ok: response?.ok ?? null,
        error: response?.error ?? null,
      });
      throw new Error(response?.error || '无法获取当前标签页截图');
    }

    const image = await loadImage(response.dataUrl);
    const crop = computeCaptureRect(rect, viewport, padding);

    // 高 DPI 屏截图分辨率大于视口 CSS 像素，按实际图像比例换算裁剪坐标
    const fallbackScale = window.devicePixelRatio || 1;
    const scaleX =
      image.naturalWidth > 0 ? image.naturalWidth / Math.max(viewport.width, 1) : fallbackScale;
    const scaleY =
      image.naturalHeight > 0 ? image.naturalHeight / Math.max(viewport.height, 1) : fallbackScale;
    const pixelCrop = computePixelCrop(
      crop,
      { x: scaleX, y: scaleY },
      { width: image.naturalWidth, height: image.naturalHeight },
    );
    const { x: sx, y: sy, width: sw, height: sh } = pixelCrop;

    const thumbnail = computeThumbnailSize(crop.width, crop.height);
    logger.log('captureElementScreenshot 裁剪参数', {
      image: { naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight },
      viewport,
      crop,
      scale: { x: scaleX, y: scaleY },
      pixelCrop,
      thumbnail,
    });
    const canvas = document.createElement('canvas');
    canvas.width = thumbnail.width;
    canvas.height = thumbnail.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('当前浏览器不支持画布裁剪');
    }
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    // 剪贴板写入使用原始裁剪分辨率的 PNG，避免直接复制 320×240 缩略图导致模糊
    let clipboardBlob: Blob | undefined;
    try {
      const clipboardCanvas = document.createElement('canvas');
      clipboardCanvas.width = sw;
      clipboardCanvas.height = sh;
      const clipboardContext = clipboardCanvas.getContext('2d');
      if (clipboardContext) {
        clipboardContext.fillStyle = '#ffffff';
        clipboardContext.fillRect(0, 0, sw, sh);
        clipboardContext.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
        clipboardBlob = (await canvasToPngBlob(clipboardCanvas)) ?? undefined;
      }
    } catch (error) {
      logger.warn('captureElementScreenshot 生成剪贴板 PNG 失败', {
        error: describeError(error),
      });
    }
    logger.log('captureElementScreenshot 完成', {
      dataUrlLength: dataUrl.length,
      width: thumbnail.width,
      height: thumbnail.height,
      clipboardBlobSize: clipboardBlob?.size ?? null,
    });
    return {
      dataUrl,
      width: thumbnail.width,
      height: thumbnail.height,
      ...(clipboardBlob ? { clipboardBlob } : {}),
    };
  } catch (error) {
    logger.error('captureElementScreenshot 失败', {
      target: describeElement(element),
      error: describeError(error),
    });
    throw error;
  } finally {
    restoreUi();
    logger.log('captureElementScreenshot 恢复临时隐藏的 UI');
  }
}
