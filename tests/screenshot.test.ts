import type { JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyImageToClipboard, dataUrlToBlob } from '../core/clipboard';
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

describe('copyImageToClipboard', () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');

  afterEach(() => {
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
    if (originalClipboardItem !== undefined) {
      (globalThis as { ClipboardItem?: unknown }).ClipboardItem = originalClipboardItem;
    } else {
      Reflect.deleteProperty(globalThis, 'ClipboardItem');
    }
    if (originalExecCommand) {
      Object.defineProperty(document, 'execCommand', originalExecCommand);
    } else {
      Reflect.deleteProperty(document, 'execCommand');
    }
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function stubClipboard(writeImpl: (items: unknown[]) => Promise<void> = async () => {}) {
    const write = vi.fn(writeImpl);
    class FakeClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {}
    }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write },
    });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = FakeClipboardItem;
    return { write, FakeClipboardItem };
  }

  function stubExecCommand(result: boolean) {
    const execCommand = vi.fn(() => result);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommand,
    });
    return execCommand;
  }

  function autoLoadCreatedImages(succeed = true) {
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string, options?: ElementCreationOptions) => {
      const element = realCreateElement(tagName, options);
      if (tagName.toLowerCase() === 'img') {
        const img = element as HTMLImageElement;
        queueMicrotask(() => {
          if (succeed) {
            Object.defineProperty(img, 'complete', { configurable: true, value: true });
            Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 120 });
            img.onload?.(new Event('load'));
          } else {
            img.onerror?.(new Event('error'));
          }
        });
      }
      return element;
    });
  }

  it('直接把 image/png Blob 写入 ClipboardItem', async () => {
    const { write, FakeClipboardItem } = stubClipboard();
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

    await expect(copyImageToClipboard({ blob: pngBlob })).resolves.toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    const items = write.mock.calls[0]?.[0] as Array<InstanceType<typeof FakeClipboardItem>>;
    expect(items).toHaveLength(1);
    expect(items[0]?.items['image/png']).toBe(pngBlob);
  });

  it('传入 PNG dataUrl 时解码为 image/png Blob 并写入剪贴板', async () => {
    const { write, FakeClipboardItem } = stubClipboard();
    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgo=';

    await expect(copyImageToClipboard({ dataUrl: pngDataUrl })).resolves.toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    const items = write.mock.calls[0]?.[0] as Array<InstanceType<typeof FakeClipboardItem>>;
    const writtenBlob = items[0]?.items['image/png'];
    expect(writtenBlob).toBeInstanceOf(Blob);
    expect(writtenBlob?.type).toBe('image/png');
    expect(writtenBlob?.size).toBeGreaterThan(0);
  });

  it('Clipboard API 不可用（如局域网 HTTP）时回退 execCommand 复制图片并恢复原选区', async () => {
    Reflect.deleteProperty(globalThis, 'ClipboardItem');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    autoLoadCreatedImages(true);

    document.body.innerHTML = '<p id="editor">原有文本</p>';
    const textNode = document.getElementById('editor')!.firstChild!;
    const selection = window.getSelection()!;
    const originalRange = document.createRange();
    originalRange.setStart(textNode, 0);
    originalRange.setEnd(textNode, 2);
    selection.removeAllRanges();
    selection.addRange(originalRange);

    const execCommand = stubExecCommand(true);
    let selectedTagInCopy = '';
    execCommand.mockImplementation(() => {
      const node = window.getSelection()?.getRangeAt(0)?.cloneContents().firstChild as Element | null;
      selectedTagInCopy = node?.tagName?.toLowerCase() ?? '';
      return true;
    });

    await expect(copyImageToClipboard({ dataUrl: 'data:image/png;base64,iVBORw0KGgo=' })).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(selectedTagInCopy).toBe('img');
    expect(document.querySelector('[data-vpb-copy-image-fallback]')).toBeNull();
    expect(selection.rangeCount).toBe(1);
    expect(selection.getRangeAt(0).toString()).toBe('原有');
  });

  it('Clipboard API 抛错时回退 execCommand 复制图片', async () => {
    stubClipboard(async () => {
      throw new Error('NotAllowedError');
    });
    autoLoadCreatedImages(true);
    const execCommand = stubExecCommand(true);

    const pngBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    await expect(copyImageToClipboard({ blob: pngBlob })).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('[data-vpb-copy-image-fallback]')).toBeNull();
  });

  it('Clipboard API 与 execCommand 均失败时返回 false', async () => {
    stubClipboard(async () => {
      throw new Error('NotAllowedError');
    });
    autoLoadCreatedImages(true);
    stubExecCommand(false);
    const pngBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    await expect(copyImageToClipboard({ blob: pngBlob })).resolves.toBe(false);

    Reflect.deleteProperty(globalThis, 'ClipboardItem');
    Reflect.deleteProperty(document, 'execCommand');
    await expect(copyImageToClipboard({ blob: pngBlob })).resolves.toBe(false);
  });

  it('dataUrlToBlob 正确解码 base64 与非法输入', () => {
    const blob = dataUrlToBlob('data:image/png;base64,AQID');
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe('image/png');
    expect(blob?.size).toBe(3);
    expect(dataUrlToBlob('invalid-data-url')).toBeNull();
  });
});
