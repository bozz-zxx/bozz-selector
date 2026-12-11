import { STYLE_PROPERTIES } from '../../../core/constants';

/**
 * 通过 getComputedStyle 提取关键渲染样式。
 * 返回 CSS 属性名（kebab-case）到计算值的映射。
 */
export function extractComputedStyles(element: Element): Record<string, string> {
  const styles: Record<string, string> = {};
  try {
    const view = element.ownerDocument?.defaultView ?? window;
    const computed = view.getComputedStyle(element);
    if (!computed) return styles;

    for (const property of STYLE_PROPERTIES) {
      let value = '';
      if (property === 'margin' || property === 'padding') {
        value = compactSides(
          computed.getPropertyValue(`${property}-top`),
          computed.getPropertyValue(`${property}-right`),
          computed.getPropertyValue(`${property}-bottom`),
          computed.getPropertyValue(`${property}-left`),
        );
      } else if (property === 'border') {
        value = describeBorder(computed);
      } else {
        value = computed.getPropertyValue(property);
      }
      value = (value ?? '').trim();
      if (value) styles[property] = value;
    }
  } catch {
    // getComputedStyle 可能因元素已脱离文档而抛错，返回已收集的内容
  }
  return styles;
}

/** 将四个方向的值按 CSS 简写规则压缩 */
function compactSides(top: string, right: string, bottom: string, left: string): string {
  const t = (top ?? '').trim();
  const r = (right ?? '').trim();
  const b = (bottom ?? '').trim();
  const l = (left ?? '').trim();
  if (t === r && r === b && b === l) return t;
  if (t === b && r === l) return `${t} ${r}`;
  if (r === l) return `${t} ${r} ${b}`;
  return `${t} ${r} ${b} ${l}`;
}

function describeBorder(computed: CSSStyleDeclaration): string {
  const width = computed.getPropertyValue('border-top-width').trim();
  const style = computed.getPropertyValue('border-top-style').trim();
  const color = computed.getPropertyValue('border-top-color').trim();
  if (!style || style === 'none') return 'none';
  return `${width} ${style} ${color}`;
}
