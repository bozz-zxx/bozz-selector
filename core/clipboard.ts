import { createLogger, describeError } from './logger';

const logger = createLogger('clipboard');

/**
 * 复制文本到剪贴板。
 * 优先使用 Clipboard API，失败时退回 execCommand 方案。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  logger.log('copyTextToClipboard 开始', { textLength: text.length });
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      logger.log('copyTextToClipboard 使用 Clipboard API 成功', { textLength: text.length });
      return true;
    }
  } catch (error) {
    logger.warn('Clipboard API 失败，回退 execCommand', {
      textLength: text.length,
      error: describeError(error),
    });
    // 权限被拒或页面未聚焦，继续尝试备用方案
  }

  const ok = legacyCopy(text);
  logger.log('copyTextToClipboard 备用方案结果', { textLength: text.length, ok });
  return ok;
}

export interface ClipboardImageSource {
  /** 可直接写入剪贴板的图像 Blob（仅 image/png 会直接写入，其他类型会转换为 PNG） */
  blob?: Blob;
  /** 图像 data URL（JPEG/WebP 等非 PNG 格式会经画布转为 PNG） */
  dataUrl?: string;
}

/**
 * 复制图片到剪贴板。
 * 优先使用 Clipboard API（Chromium 仅稳定支持 image/png，非 PNG 输入会先转为 PNG Blob）；
 * 在非安全上下文（如局域网 HTTP 页面）或 API 失败时，回退到选区 + execCommand('copy') 方案。
 */
export async function copyImageToClipboard(source: ClipboardImageSource): Promise<boolean> {
  logger.log('copyImageToClipboard 开始', {
    hasBlob: Boolean(source.blob),
    blobType: source.blob?.type ?? null,
    blobSize: source.blob?.size ?? null,
    hasDataUrl: Boolean(source.dataUrl),
    dataUrlLength: source.dataUrl?.length ?? 0,
  });

  const pngBlob = await resolvePngBlob(source);
  if (!pngBlob) {
    logger.warn('copyImageToClipboard 失败：未能生成 PNG Blob');
    return false;
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem === 'function'
  ) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      logger.log('copyImageToClipboard 使用 Clipboard API 成功', { size: pngBlob.size });
      return true;
    } catch (error) {
      logger.warn('Clipboard API 写入图片失败，回退 execCommand', {
        size: pngBlob.size,
        error: describeError(error),
      });
    }
  } else {
    logger.log('Clipboard API 不可用，回退 execCommand 复制图片');
  }

  const pngDataUrl =
    source.dataUrl && /^data:image\/png(?:;|$)/i.test(source.dataUrl)
      ? source.dataUrl
      : await blobToDataUrl(pngBlob);
  if (!pngDataUrl) {
    logger.warn('copyImageToClipboard 备用方案失败：未能生成 PNG data URL');
    return false;
  }
  const ok = await legacyCopyImage(pngDataUrl);
  logger.log('copyImageToClipboard 备用方案结果', { ok });
  return ok;
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  if (typeof FileReader === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

function waitForImageReady(img: HTMLImageElement, timeoutMs = 500): Promise<boolean> {
  if (img.complete && img.naturalWidth > 0) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(img.complete && img.naturalWidth > 0), timeoutMs);
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
  });
}

/**
 * 备用图片复制方案（适配局域网 HTTP 等非安全上下文）：
 * 临时在文档外侧挂载 contenteditable 容器与 PNG <img>，选中后执行 document.execCommand('copy')。
 * 不使用 display:none / visibility:hidden / opacity:0，避免浏览器跳过位图复制。
 */
async function legacyCopyImage(pngDataUrl: string): Promise<boolean> {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    typeof document.execCommand !== 'function' ||
    typeof window.getSelection !== 'function' ||
    typeof document.createRange !== 'function' ||
    !document.body
  ) {
    return false;
  }

  const selection = window.getSelection();
  if (!selection) return false;

  const savedRanges: Range[] = [];
  for (let i = 0; i < selection.rangeCount; i += 1) {
    savedRanges.push(selection.getRangeAt(i).cloneRange());
  }

  const container = document.createElement('div');
  container.setAttribute('contenteditable', 'true');
  container.setAttribute('data-vpb-copy-image-fallback', '');
  container.style.cssText =
    'position:fixed;left:-9999px;top:0;pointer-events:none;user-select:auto;-webkit-user-select:auto;';

  const img = document.createElement('img');
  img.alt = '';
  img.src = pngDataUrl;
  container.appendChild(img);
  document.body.appendChild(container);

  try {
    const ready = await waitForImageReady(img);
    if (!ready) {
      logger.warn('legacyCopyImage 图片加载失败或超时');
      return false;
    }
    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        // decode 不可用或被中断时仍继续尝试 execCommand
      }
    }

    const range = document.createRange();
    range.selectNode(img);
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand('copy');
  } catch (error) {
    logger.warn('legacyCopyImage 失败', { error: describeError(error) });
    return false;
  } finally {
    container.remove();
    selection.removeAllRanges();
    for (const saved of savedRanges) {
      try {
        selection.addRange(saved);
      } catch {
        // 原选区节点可能已断开，忽略恢复异常
      }
    }
  }
}

async function resolvePngBlob(source: ClipboardImageSource): Promise<Blob | null> {
  if (source.blob) {
    if (source.blob.type === 'image/png') {
      return source.blob;
    }
    const objectUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(source.blob)
        : null;
    if (objectUrl) {
      try {
        return await imageUrlToPngBlob(objectUrl);
      } finally {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(objectUrl);
        }
      }
    }
  }

  if (source.dataUrl) {
    if (/^data:image\/png(?:;|$)/i.test(source.dataUrl)) {
      return dataUrlToBlob(source.dataUrl, 'image/png');
    }
    return imageUrlToPngBlob(source.dataUrl);
  }

  return null;
}

/** 把 base64 或普通 data URL 解码为 Blob */
export function dataUrlToBlob(dataUrl: string, fallbackType = 'image/png'): Blob | null {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1) return null;
  const header = dataUrl.slice(5, commaIndex);
  const body = dataUrl.slice(commaIndex + 1);
  const mimeMatch = /^([^;,]+)/.exec(header);
  const mimeType = mimeMatch?.[1]?.trim() || fallbackType;

  try {
    if (/;base64(?:;|$)/i.test(header)) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeType });
    }
    return new Blob([decodeURIComponent(body)], { type: mimeType });
  } catch (error) {
    logger.warn('dataUrlToBlob 解码失败', { error: describeError(error) });
    return null;
  }
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    const fallback = () => {
      try {
        resolve(dataUrlToBlob(canvas.toDataURL('image/png'), 'image/png'));
      } catch {
        resolve(null);
      }
    };
    if (typeof canvas.toBlob !== 'function') {
      fallback();
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' }));
        } else {
          fallback();
        }
      }, 'image/png');
    } catch {
      fallback();
    }
  });
}

function imageUrlToPngBlob(url: string): Promise<Blob | null> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (width <= 0 || height <= 0) {
        resolve(null);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve(null);
        return;
      }
      context.drawImage(image, 0, 0, width, height);
      void canvasToPngBlob(canvas).then(resolve);
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function legacyCopy(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'readonly');
    textarea.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const succeeded = document.execCommand('copy');
    document.body.removeChild(textarea);
    return succeeded;
  } catch (error) {
    logger.warn('legacyCopy 失败', { textLength: text.length, error: describeError(error) });
    return false;
  }
}
