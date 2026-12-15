import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { SCREENSHOT_PADDING_PX } from '../core/constants';
import { buildPromptText, countTextCharacters } from '../core/prompt-builder';
import { computeCaptureRect, computeThumbnailSize } from '../entrypoints/content/screenshot/capture';
import { getScreenshotDisplaySize } from '../entrypoints/content/editor/components/ScreenshotThumb';

describe('computeCaptureRect', () => {
  const viewport = { width: 1000, height: 800 };

  it('四周扩展默认边距，包含元素周边上下文', () => {
    const rect = { left: 100, top: 120, right: 300, bottom: 220, width: 200, height: 100 };
    expect(computeCaptureRect(rect, viewport)).toEqual({
      x: 100 - SCREENSHOT_PADDING_PX,
      y: 120 - SCREENSHOT_PADDING_PX,
      width: 200 + SCREENSHOT_PADDING_PX * 2,
      height: 100 + SCREENSHOT_PADDING_PX * 2,
    });
  });

  it('靠近视口边缘时裁剪到可视区域内', () => {
    const rect = { left: 5, top: 10, right: 100, bottom: 60, width: 95, height: 50 };
    const crop = computeCaptureRect(rect, viewport, 24);
    expect(crop.x).toBe(0);
    expect(crop.y).toBe(0);
    expect(crop.width).toBe(124);
    expect(crop.height).toBe(84);

    const rightRect = { left: 900, top: 760, right: 995, bottom: 795, width: 95, height: 35 };
    const rightCrop = computeCaptureRect(rightRect, viewport, 24);
    expect(rightCrop.x + rightCrop.width).toBe(1000);
    expect(rightCrop.y + rightCrop.height).toBe(800);
    expect(rightCrop.width).toBeGreaterThan(0);
    expect(rightCrop.height).toBeGreaterThan(0);
  });

  it('支持自定义边距，并保证最小尺寸为 1', () => {
    const rect = { left: 500, top: 500, right: 500, bottom: 500, width: 0, height: 0 };
    const crop = computeCaptureRect(rect, viewport, 0);
    expect(crop).toEqual({ x: 500, y: 500, width: 1, height: 1 });
  });
});

describe('computeThumbnailSize', () => {
  it('按比例缩小到最大宽高内', () => {
    expect(computeThumbnailSize(800, 400, 320, 240)).toEqual({ width: 320, height: 160 });
    expect(computeThumbnailSize(100, 600, 320, 240)).toEqual({ width: 40, height: 240 });
  });

  it('小尺寸不放大', () => {
    expect(computeThumbnailSize(120, 80, 320, 240)).toEqual({ width: 120, height: 80 });
  });
});

describe('getScreenshotDisplaySize', () => {
  it('输入框内缩略图展示尺寸限制在最大宽高内', () => {
    expect(getScreenshotDisplaySize(120, 80)).toEqual({ width: 120, height: 80 });
    const big = getScreenshotDisplaySize(640, 480);
    expect(big.width).toBeLessThanOrEqual(180);
    expect(big.height).toBeLessThanOrEqual(112);
    expect(big.width / big.height).toBeCloseTo(640 / 480, 1);
  });
});

describe('截图节点不进入复制文本', () => {
  it('混排文字与截图时仅导出文字', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '参考 ' },
            {
              type: 'screenshotBlock',
              attrs: {
                blockId: 'shot-1',
                screenshot: {
                  id: 'shot-1',
                  dataUrl: 'data:image/jpeg;base64,AAAA',
                  width: 100,
                  height: 80,
                  tagName: 'button',
                  pageUrl: 'http://127.0.0.1/',
                  pageTitle: 'test',
                  timestamp: 1,
                },
              },
            },
            { type: 'text', text: ' 改成蓝色' },
          ],
        },
      ],
    };

    expect(buildPromptText(doc, 'compact')).toBe('参考  改成蓝色');
    expect(countTextCharacters(doc)).toBe('参考改成蓝色'.length);
  });
});
