import { createLogger, describeError } from './logger';

const logger = createLogger('style-extractor');

/**
 * 关键 CSS 样式提取：
 * 只从计算样式中挑选对排查/修改样式有价值的布局、盒模型、排版、配色、边框与视觉属性，
 * 过滤空值与典型默认值，输出单行紧凑 CSS 规则（不含任何换行符）。
 */

interface StyleSpec {
  name: string;
  /** 命中这些默认值时跳过；空字符串/空值始终跳过 */
  defaults?: string[];
  /** 额外判定：返回 false 表示跳过该属性 */
  keep?: (value: string, element: Element) => boolean;
}

const COLOR_DEFAULTS = ['transparent', 'rgba(0, 0, 0, 0)', 'rgb(0 0 0 / 0)'];
const BLACK_COLOR_DEFAULTS = [
  ...COLOR_DEFAULTS,
  'black',
  '#000',
  '#000000',
  'rgb(0, 0, 0)',
];

function isZeroLength(value: string): boolean {
  return value === '0' || value === '0px' || value === '0rem' || value === '0em';
}

function isDefault(value: string, defaults?: string[]): boolean {
  if (!defaults) return false;
  const normalized = value.toLowerCase();
  return defaults.some((item) => normalized === item.toLowerCase());
}

const BLOCK_DEFAULT_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'html',
  'legend',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'ul',
]);

const INLINE_DEFAULT_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'big',
  'br',
  'cite',
  'code',
  'dfn',
  'em',
  'i',
  'img',
  'kbd',
  'label',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'svg',
  'time',
  'tt',
  'u',
  'var',
]);

const INLINE_BLOCK_DEFAULT_TAGS = new Set(['button', 'input', 'select', 'textarea']);

const TABLE_DISPLAY_DEFAULTS: Record<string, string> = {
  caption: 'table-caption',
  col: 'table-column',
  colgroup: 'table-column-group',
  li: 'list-item',
  table: 'table',
  tbody: 'table-row-group',
  td: 'table-cell',
  tfoot: 'table-footer-group',
  th: 'table-cell',
  thead: 'table-header-group',
  tr: 'table-row',
};

/** 返回标签的常见 UA 默认 display，用于过滤无意义的默认布局声明 */
function getDefaultDisplayForTag(tag: string): string | undefined {
  if (TABLE_DISPLAY_DEFAULTS[tag]) return TABLE_DISPLAY_DEFAULTS[tag];
  if (BLOCK_DEFAULT_TAGS.has(tag)) return 'block';
  if (INLINE_DEFAULT_TAGS.has(tag)) return 'inline';
  if (INLINE_BLOCK_DEFAULT_TAGS.has(tag)) return 'inline-block';
  return undefined;
}

const STYLE_SPECS: StyleSpec[] = [
  // 布局与定位
  {
    name: 'display',
    keep: (value, element) => {
      const defaultDisplay = getDefaultDisplayForTag(element.tagName.toLowerCase());
      return !defaultDisplay || value.toLowerCase() !== defaultDisplay;
    },
  },
  { name: 'position', defaults: ['static'] },
  { name: 'top', defaults: ['auto'] },
  { name: 'right', defaults: ['auto'] },
  { name: 'bottom', defaults: ['auto'] },
  { name: 'left', defaults: ['auto'] },
  { name: 'flex-direction', defaults: ['row', 'normal'] },
  { name: 'flex-wrap', defaults: ['nowrap'] },
  { name: 'justify-content', defaults: ['normal', 'flex-start', 'start', 'stretch'] },
  { name: 'align-items', defaults: ['normal', 'stretch'] },
  { name: 'gap', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'grid-template-columns', defaults: ['none'] },
  { name: 'grid-template-rows', defaults: ['none'] },
  { name: 'overflow-x', defaults: ['visible'] },
  { name: 'overflow-y', defaults: ['visible'] },
  { name: 'z-index', defaults: ['auto'] },
  { name: 'box-sizing', defaults: ['content-box'] },

  // 盒模型
  { name: 'width', defaults: ['auto'] },
  { name: 'height', defaults: ['auto'] },
  { name: 'min-width', defaults: ['auto', 'none'], keep: (value) => !isZeroLength(value) },
  { name: 'min-height', defaults: ['auto', 'none'], keep: (value) => !isZeroLength(value) },
  { name: 'max-width', defaults: ['none'] },
  { name: 'max-height', defaults: ['none'] },
  { name: 'padding-top', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'padding-right', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'padding-bottom', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'padding-left', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'margin-top', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'margin-right', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'margin-bottom', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'margin-left', defaults: ['normal'], keep: (value) => !isZeroLength(value) },

  // 排版
  {
    name: 'font-size',
    defaults: ['medium', '16px', '1rem'],
  },
  { name: 'font-weight', defaults: ['normal', '400'] },
  { name: 'line-height', defaults: ['normal'] },
  { name: 'letter-spacing', defaults: ['normal'], keep: (value) => !isZeroLength(value) },
  { name: 'text-align', defaults: ['start', 'initial'] },
  {
    name: 'color',
    defaults: BLACK_COLOR_DEFAULTS,
  },
  { name: 'white-space', defaults: ['normal'] },
  { name: 'text-overflow', defaults: ['clip'] },
  { name: 'word-break', defaults: ['normal'] },
  { name: 'text-decoration-line', defaults: ['none'] },

  // 背景、边框与视觉
  {
    name: 'background-color',
    defaults: COLOR_DEFAULTS,
  },
  {
    name: 'background-image',
    defaults: ['none'],
    keep: (value) => !/url\(\s*["']?data:/i.test(value),
  },
  { name: 'border-radius', defaults: ['0px', '0'], keep: (value) => !isZeroLength(value) },
  { name: 'box-shadow', defaults: ['none'] },
  { name: 'opacity', defaults: ['1'] },
  { name: 'transform', defaults: ['none'] },
  { name: 'cursor', defaults: ['auto', 'default'] },
];

function sanitizeCssValue(value: string): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  if (compact.length <= 180) return compact;
  return `${compact.slice(0, 179)}…`;
}

function escapeCssAttributeValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ').trim();
}

/** 生成简洁可读的定位选择器：优先 tag#id，其次带 data-testid 的标签，最后仅标签名 */
export function buildElementSelector(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const id = (element.getAttribute('id') ?? '').trim();
  if (id) {
    if (/^[A-Za-z_][\w-]*$/.test(id)) return `${tag}#${id}`;
    return `${tag}[id="${escapeCssAttributeValue(id)}"]`;
  }
  const testId = (element.getAttribute('data-testid') ?? '').trim();
  if (testId) {
    return `${tag}[data-testid="${escapeCssAttributeValue(testId)}"]`;
  }
  return tag;
}

function getComputedStyleSafe(element: Element): CSSStyleDeclaration | null {
  try {
    const view = element.ownerDocument?.defaultView;
    if (view?.getComputedStyle) return view.getComputedStyle(element);
    if (typeof getComputedStyle === 'function') return getComputedStyle(element);
  } catch (error) {
    logger.warn('getComputedStyle 失败', {
      target: element?.tagName?.toLowerCase() ?? '(unknown)',
      error: describeError(error),
    });
  }
  return null;
}

/** 提取所选元素的关键有效样式，返回紧凑单行规则（如 `button#login { display: flex; ... }`） */
export function extractKeyStyles(element: Element): string {
  const style = getComputedStyleSafe(element);
  if (!style) {
    logger.log('extractKeyStyles 跳过：无法读取计算样式', {
      target: element?.tagName?.toLowerCase() ?? '(unknown)',
    });
    return '';
  }

  const declarations: string[] = [];
  for (const spec of STYLE_SPECS) {
    const raw = style.getPropertyValue(spec.name);
    if (!raw) continue;
    const value = sanitizeCssValue(raw);
    if (!value) continue;
    if (isDefault(value, spec.defaults)) continue;
    if (spec.keep && !spec.keep(value, element)) continue;
    declarations.push(`${spec.name}: ${value};`);
  }

  // 边框逐边检查：四边一致时输出简写 border，否则逐边输出实际存在的边框
  const borderSides: Array<{ side: string; value: string }> = [];
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const borderStyle = (style.getPropertyValue(`border-${side}-style`) || '').trim();
    const borderWidth = (style.getPropertyValue(`border-${side}-width`) || '').trim();
    if (!borderStyle || borderStyle === 'none' || borderStyle === 'hidden') continue;
    if (!borderWidth || isZeroLength(borderWidth)) continue;
    const borderColor = (style.getPropertyValue(`border-${side}-color`) || '').trim();
    const value = sanitizeCssValue(
      `${borderWidth} ${borderStyle}${borderColor ? ` ${borderColor}` : ''}`,
    );
    if (value) borderSides.push({ side, value });
  }
  if (borderSides.length === 4 && borderSides.every((item) => item.value === borderSides[0]?.value)) {
    declarations.push(`border: ${borderSides[0]!.value};`);
  } else {
    for (const item of borderSides) {
      declarations.push(`border-${item.side}: ${item.value};`);
    }
  }

  if (declarations.length === 0) return '';

  const selector = buildElementSelector(element);
  return `${selector} { ${declarations.join(' ')} }`;
}

/** 把任意 CSS 文本压成单行，去除换行/多余空行与连续空白 */
export function normalizeCssText(css: unknown): string {
  if (typeof css !== 'string') return '';
  return css.replace(/\s+/g, ' ').trim();
}
