/**
 * 为一个 DOM 元素生成尽可能稳定且唯一的 CSS 选择器。
 * 优先级：唯一 id -> data-testid 等稳定属性 -> 语义 class -> 父级结构组合。
 */

const STABLE_ATTRIBUTES = [
  'data-testid',
  'data-test',
  'data-cy',
  'data-qa',
  'data-track',
  'data-gtm',
];

const NOISE_CLASS_PREFIXES = [
  'css-',
  'jsx-',
  'sc-',
  'svelte-',
  'ng-',
  'v-',
  'emotion-',
  'styled-',
];

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

function getQueryRoot(element: Element): ParentNode {
  const root = element.getRootNode();
  if (root && typeof (root as ParentNode).querySelectorAll === 'function') {
    return root as ParentNode;
  }
  return element.ownerDocument;
}

function isUnique(selector: string, root: ParentNode, element: Element): boolean {
  try {
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === element;
  } catch {
    return false;
  }
}

function getStableClasses(element: Element): string[] {
  const raw = element.getAttribute('class');
  if (!raw) return [];
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .filter(isStableClass)
    .slice(0, 3);
}

function isStableClass(name: string): boolean {
  if (!name || name.length > 40) return false;
  if (!/^[a-zA-Z_-][\w-]*$/.test(name)) return false;
  if (/^\d/.test(name)) return false;
  if (NOISE_CLASS_PREFIXES.some((prefix) => name.startsWith(prefix))) return false;
  // 形如 xxx-a1b2c3d4e5 的哈希后缀
  if (/(^|[-_])[a-f0-9]{8,}$/i.test(name)) return false;
  // 包含长数字串多为动态类
  if (/\d{4,}/.test(name)) return false;
  return true;
}

function describeElementPart(element: Element): string {
  let part = element.tagName.toLowerCase();
  const stableClass = getStableClasses(element)[0];
  if (stableClass) part += `.${cssEscape(stableClass)}`;

  const parent = element.parentElement;
  if (parent) {
    const sameTagSiblings = Array.from(parent.children).filter(
      (child) => child.tagName === element.tagName,
    );
    if (sameTagSiblings.length > 1) {
      part += `:nth-of-type(${sameTagSiblings.indexOf(element) + 1})`;
    }
  }
  return part;
}

/**
 * 从元素向上逐层组合，找到第一个全局唯一的最短路径。
 * 遇到在 root 范围内唯一的 id 时直接中断。
 */
function buildPath(element: Element, root: ParentNode): string {
  const parts: string[] = [];
  let current: Element | null = element;
  let depth = 0;
  const maxDepth = 12;

  while (current && depth < maxDepth) {
    if (current === root) break;
    if (current.tagName.toLowerCase() === 'html') break;

    const id = current.getAttribute('id');
    if (id) {
      const idSelector = `#${cssEscape(id)}`;
      if (isUnique(idSelector, root, current)) {
        parts.unshift(idSelector);
        break;
      }
    }

    parts.unshift(describeElementPart(current));
    if (depth >= 2) {
      const candidate = parts.join(' > ');
      if (isUnique(candidate, root, element)) return candidate;
    }

    current = current.parentElement;
    depth += 1;
  }

  return parts.join(' > ');
}

export function generateSelector(element: Element): string {
  const root = getQueryRoot(element);
  const tag = element.tagName.toLowerCase();

  // 1. 唯一 id
  const id = element.getAttribute('id');
  if (id) {
    const idSelector = `#${cssEscape(id)}`;
    if (isUnique(idSelector, root, element)) return idSelector;
  }

  // 2. 稳定 data 属性
  for (const attribute of STABLE_ATTRIBUTES) {
    const value = element.getAttribute(attribute);
    if (!value) continue;
    const selector = `${tag}[${attribute}="${value.replace(/"/g, '\\"')}"]`;
    if (isUnique(selector, root, element)) return selector;
  }

  // 3. 语义 class
  const [firstClass, secondClass] = getStableClasses(element);
  if (firstClass) {
    const single = `${tag}.${cssEscape(firstClass)}`;
    if (isUnique(single, root, element)) return single;

    if (secondClass) {
      const double = `${single}.${cssEscape(secondClass)}`;
      if (isUnique(double, root, element)) return double;
    }
  }

  // 4. 父级结构组合
  const path = buildPath(element, root);
  if (path) return path;

  // 兜底：标签本身
  return tag;
}
