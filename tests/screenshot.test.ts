import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { SCREENSHOT_PADDING_PX } from '../core/constants';
import { buildPromptText, countTextCharacters } from '../core/prompt-builder';
import {
  collectCaptureHideElements,
  computeCaptureRect,
  computePixelCrop,
  computeThumbnailSize,
} from '../entrypoints/content/screenshot/capture';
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

describe('computePixelCrop', () => {
  it('按高 DPI 比例换算截图像素坐标', () => {
    expect(
      computePixelCrop(
        { x: 10, y: 20, width: 100, height: 50 },
        { x: 2, y: 2 },
        { width: 1000, height: 800 },
      ),
    ).toEqual({ x: 20, y: 40, width: 200, height: 100 });
  });

  it('边缘取整越界时夹紧宽高，保证不超出图像边界', () => {
    const crop = computePixelCrop(
      { x: 995, y: 795, width: 5, height: 5 },
      { x: 1.5, y: 1.5 },
      { width: 1500, height: 1200 },
    );
    // sx=1493、sy=1193，原始宽高 8 会越界，应夹紧到剩余可裁剪像素
    expect(crop).toEqual({ x: 1493, y: 1193, width: 7, height: 7 });
    expect(crop.x + crop.width).toBeLessThanOrEqual(1500);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1200);
  });

  it('未知图像尺寸时使用缩放后的裁剪尺寸，且最小为 1', () => {
    expect(
      computePixelCrop(
        { x: 0, y: 0, width: 10, height: 4 },
        { x: 2, y: 2 },
        { width: 0, height: 0 },
      ),
    ).toEqual({ x: 0, y: 0, width: 20, height: 8 });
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

describe('collectCaptureHideElements', () => {
  it('截图隐藏目标同时覆盖已选蒙版、单选高亮与范围选择选框/预览框', () => {
    document.body.innerHTML = `
      <div id="selected" data-vpb-selected="box"></div>
      <div id="highlight" data-vpb-highlight="box"></div>
      <div id="area-box" data-vpb-area-box="box"></div>
      <div id="area-label" data-vpb-area-box="label"></div>
      <div id="area-preview" data-vpb-area-preview="box"></div>
      <div id="normal"></div>
    `;
    const pluginRoot = document.getElementById('normal')!;
    const elements = collectCaptureHideElements(document, [pluginRoot]);
    const ids = elements.map((element) => element.id);
    expect(ids).toEqual(
      expect.arrayContaining(['selected', 'highlight', 'area-box', 'area-label', 'area-preview']),
    );
    expect(ids).toContain('normal');
    document.body.innerHTML = '';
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
