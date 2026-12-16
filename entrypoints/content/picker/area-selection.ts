import {
  AREA_SELECT_AUTOSCROLL_EDGE,
  AREA_SELECT_AUTOSCROLL_MAX_SPEED,
  AREA_SELECT_AUTOSCROLL_MIN_SPEED,
} from '../../../core/constants';
import { createLogger, describeElement } from '../../../core/logger';
import type { AreaSelectScope } from '../../../core/types';

/**
 * 矩形坐标（left/top/right/bottom）。
 * 选区与候选元素默认使用文档坐标系（视口坐标 + 滚动偏移），
 * 与视口无关，可在跨屏滚动拖拽时保持稳定；工具函数本身与坐标系无关。
 */
export interface SelectionRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface AreaCandidate {
  element: Element;
  rect: SelectionRect;
}

export interface CollectAreaCandidatesOptions {
  doc?: Document;
  /** 遍历范围容器，默认为 document.body（不包含容器自身） */
  root?: Element | null;
  /** 插件宿主（Shadow Host），其自身与内部元素全部忽略 */
  pluginRoot?: Element | null;
  /** 视口尺寸，默认读取 document.defaultView */
  viewport?: ViewportSize;
  /**
   * 滚动偏移（window.scrollX / window.scrollY）。
   * 提供时会把 getBoundingClientRect() 的视口矩形平移为文档矩形，
   * 页面根容器判定仍使用平移前的视口矩形与视口尺寸比较。
   */
  scrollOffset?: { x: number; y: number };
}

const logger = createLogger('area-selection');

/** 永远不参与框选的元数据 / 文档根元素 */
const IGNORED_TAGS = new Set([
  'html',
  'head',
  'title',
  'base',
  'body',
  'script',
  'style',
  'meta',
  'link',
  'noscript',
]);

/** 常见应用挂载容器 id（小写），避免把整页根容器当成顶级父元素吃掉全部内容 */
const APP_ROOT_IDS = new Set(['app', 'root', '__next', '__nuxt']);

/** 插件自身绘制的蒙版 / 高亮 / 选框层，不应被当作页面元素命中 */
const PLUGIN_OVERLAY_ATTRIBUTES = [
  'data-vpb-highlight',
  'data-vpb-selected',
  'data-vpb-area-box',
  'data-vpb-area-preview',
];

/** 判断选区是否完整包含元素时允许的亚像素误差（px） */
const CONTAIN_TOLERANCE = 0.5;

function getViewport(doc: Document): ViewportSize {
  const win = doc.defaultView;
  return {
    width: win?.innerWidth || 1024,
    height: win?.innerHeight || 768,
  };
}

function toSelectionRect(rect: DOMRect | DOMRectReadOnly): SelectionRect {
  const left = Number.isFinite(rect.left) ? rect.left : 0;
  const top = Number.isFinite(rect.top) ? rect.top : 0;
  const width = Number.isFinite(rect.width) ? rect.width : rect.right - rect.left;
  const height = Number.isFinite(rect.height) ? rect.height : rect.bottom - rect.top;
  return {
    left,
    top,
    right: Number.isFinite(rect.right) ? rect.right : left + width,
    bottom: Number.isFinite(rect.bottom) ? rect.bottom : top + height,
  };
}

/** 把任意两个拖拽端点归一化为 left <= right、top <= bottom 的矩形 */
export function normalizeSelectionRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): SelectionRect {
  return {
    left: Math.min(startX, endX),
    top: Math.min(startY, endY),
    right: Math.max(startX, endX),
    bottom: Math.max(startY, endY),
  };
}

/** 平移矩形（例如视口坐标 + 滚动偏移 => 文档坐标） */
export function translateRect(
  rect: SelectionRect,
  offsetX: number,
  offsetY: number,
): SelectionRect {
  return {
    left: rect.left + offsetX,
    top: rect.top + offsetY,
    right: rect.right + offsetX,
    bottom: rect.bottom + offsetY,
  };
}

/**
 * 根据鼠标在视口某一轴上的位置计算边缘自动滚动速度（px/帧）。
 * 中间安全区返回 0；靠近顶部/左侧返回负值，靠近底部/右侧返回正值；
 * 越贴近或超出边缘速度越快，线性映射在 minSpeed 与 maxSpeed 之间。
 */
export function computeAutoScrollSpeed(
  position: number,
  viewportSize: number,
  edgeZone: number = AREA_SELECT_AUTOSCROLL_EDGE,
  minSpeed: number = AREA_SELECT_AUTOSCROLL_MIN_SPEED,
  maxSpeed: number = AREA_SELECT_AUTOSCROLL_MAX_SPEED,
): number {
  if (viewportSize <= 0 || edgeZone <= 0) return 0;
  if (position <= edgeZone) {
    const depth = Math.min(Math.max((edgeZone - position) / edgeZone, 0), 1);
    return -Math.round(minSpeed + (maxSpeed - minSpeed) * depth);
  }
  const bottomStart = viewportSize - edgeZone;
  if (position >= bottomStart) {
    const depth = Math.min(Math.max((position - bottomStart) / edgeZone, 0), 1);
    return Math.round(minSpeed + (maxSpeed - minSpeed) * depth);
  }
  return 0;
}

export function rectWidth(rect: SelectionRect): number {
  return Math.max(rect.right - rect.left, 0);
}

export function rectHeight(rect: SelectionRect): number {
  return Math.max(rect.bottom - rect.top, 0);
}

/** outer 是否完整包含 inner（仅当四条边都未超出时命中，容忍 0.5px 亚像素误差） */
export function rectContains(outer: SelectionRect, inner: SelectionRect): boolean {
  return (
    inner.left >= outer.left - CONTAIN_TOLERANCE &&
    inner.top >= outer.top - CONTAIN_TOLERANCE &&
    inner.right <= outer.right + CONTAIN_TOLERANCE &&
    inner.bottom <= outer.bottom + CONTAIN_TOLERANCE
  );
}

function isPluginOverlayElement(element: Element): boolean {
  return PLUGIN_OVERLAY_ATTRIBUTES.some((attribute) => element.hasAttribute(attribute));
}

function isHiddenByStyle(element: Element): boolean {
  const view = element.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return false;
  try {
    const style = view.getComputedStyle(element);
    return (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    );
  } catch {
    return false;
  }
}

/** 页面级根容器：body/html、main 语义容器与常见应用挂载根节点 */
function isPageRootElement(element: Element, body: Element | null): boolean {
  if (!body) return false;
  const doc = element.ownerDocument;
  if (element === body || element === doc?.documentElement) return true;
  const tag = element.tagName.toLowerCase();
  if (tag === 'main') return true;
  if ((element.getAttribute('role') || '').toLowerCase() === 'main') return true;
  if (APP_ROOT_IDS.has(element.id.toLowerCase())) return true;
  return false;
}

function fillsViewport(rect: SelectionRect, viewport: ViewportSize): boolean {
  const width = Math.max(viewport.width, 1);
  const height = Math.max(viewport.height, 1);
  return rectWidth(rect) >= width * 0.9 && rectHeight(rect) >= height * 0.75;
}

/**
 * 判断元素是否是「包裹整个页面的布局容器」。
 * 这类元素永远不作为框选结果，否则一旦选区覆盖页面就会被它吃掉所有内容；
 * 过滤后其内部的真实内容区块仍然正常参与命中。
 */
function isPageLevelContainer(
  element: Element,
  rect: SelectionRect,
  viewport: ViewportSize,
  body: Element | null,
): boolean {
  if (isPageRootElement(element, body)) return true;
  if (!fillsViewport(rect, viewport) || !body) return false;
  // body 的直接子元素且铺满视口（典型如 #app 外层壳）视为页面根容器
  if (element.parentElement === body) return true;
  // 位于页面根容器内部、自身又铺满视口的布局壳（如 #app > .layout）同样排除
  let cursor = element.parentElement;
  while (cursor && cursor !== body) {
    if (isPageRootElement(cursor, body)) return true;
    if (cursor.parentElement === body) return true;
    cursor = cursor.parentElement;
  }
  return false;
}

function isIgnoredElement(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  if (IGNORED_TAGS.has(tag)) return true;
  return isPluginOverlayElement(element);
}

function compareDocumentOrder(a: Element, b: Element): number {
  if (a === b) return 0;
  const position = a.compareDocumentPosition(b);
  if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
  if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  return 0;
}

/** 去重并保持 DOM 文档顺序 */
export function dedupeInDocumentOrder(elements: Iterable<Element>): Element[] {
  return Array.from(new Set(elements)).sort(compareDocumentOrder);
}

/**
 * 祖先去重：若已命中元素 A 包含命中元素 B，则剔除 B，只保留最外层顶级父元素。
 * 返回结果保持 DOM 文档顺序。
 */
export function filterTopLevelElements(elements: Iterable<Element>): Element[] {
  const unique = dedupeInDocumentOrder(elements);
  const set = new Set(unique);
  return unique.filter((element) => {
    let parent = element.parentElement;
    while (parent) {
      if (set.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

/**
 * 收集页面上可参与框选的候选元素及其视口矩形。
 * 在拖拽开始时调用一次并缓存，拖拽过程中只做纯矩形比较，避免逐帧触发布局计算。
 */
export function collectAreaCandidates(
  options: CollectAreaCandidatesOptions = {},
): AreaCandidate[] {
  const doc = options.doc ?? document;
  const body = doc.body;
  const root = options.root ?? body;
  if (!root) {
    logger.warn('collectAreaCandidates 无可用根容器');
    return [];
  }
  const viewport = options.viewport ?? getViewport(doc);
  const pluginRoot = options.pluginRoot ?? null;
  const offsetX = options.scrollOffset?.x ?? 0;
  const offsetY = options.scrollOffset?.y ?? 0;
  const result: AreaCandidate[] = [];
  const elements = Array.from(root.querySelectorAll('*'));

  for (const element of elements) {
    if (isIgnoredElement(element)) continue;
    if (pluginRoot && (element === pluginRoot || pluginRoot.contains(element))) continue;
    if (isHiddenByStyle(element)) continue;
    // 视口矩形用于真实尺寸与可见性判定，文档矩形用于后续跨滚屏命中计算
    const viewportRect = toSelectionRect(element.getBoundingClientRect());
    if (rectWidth(viewportRect) <= 0 || rectHeight(viewportRect) <= 0) continue;
    if (isPageLevelContainer(element, viewportRect, viewport, body)) continue;
    const rect =
      offsetX !== 0 || offsetY !== 0
        ? translateRect(viewportRect, offsetX, offsetY)
        : viewportRect;
    result.push({ element, rect });
  }
  logger.log('collectAreaCandidates 完成', {
    root: describeElement(root),
    viewport,
    scrollOffset: { x: offsetX, y: offsetY },
    scanned: elements.length,
    candidates: result.length,
  });
  return result;
}

/**
 * 根据已收集的候选元素与选区矩形计算命中元素。
 *
 * 命中策略：
 * 1. 严格完整包裹：仅当选区矩形完整包含候选元素矩形（rectContains，保留 0.5px
 *    亚像素容差）时才命中；仅相交、擦边或部分覆盖的元素一律不命中；
 * 2. scope 为 top-level 时在命中集内部做祖先去重，只保留最外层父元素；为 all 时
 *    保留全部命中元素；
 * 3. 结果去重并保持 DOM 顺序。
 */
export function selectAreaElementsFromCandidates(
  candidates: readonly AreaCandidate[],
  selectionRect: SelectionRect,
  scope: AreaSelectScope,
): Element[] {
  const contained = candidates.filter((candidate) =>
    rectContains(selectionRect, candidate.rect),
  );
  const elements = contained.map((candidate) => candidate.element);
  const result = scope === 'all' ? dedupeInDocumentOrder(elements) : filterTopLevelElements(elements);
  logger.log('selectAreaElementsFromCandidates 结果', {
    candidates: candidates.length,
    contained: contained.length,
    scope,
    resultCount: result.length,
    selectionRect,
    resultLabels: result.slice(0, 12).map((element) => describeElement(element)),
  });
  return result;
}

export function selectAreaElements(
  selectionRect: SelectionRect,
  scope: AreaSelectScope,
  options: CollectAreaCandidatesOptions = {},
): Element[] {
  return selectAreaElementsFromCandidates(
    collectAreaCandidates(options),
    selectionRect,
    scope,
  );
}
