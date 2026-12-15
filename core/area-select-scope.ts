import type { AreaSelectScope } from './types';

/** 默认范围选择策略：仅保留最外层父元素，避免把子孙元素重复加入提示词 */
export const DEFAULT_AREA_SELECT_SCOPE: AreaSelectScope = 'top-level';

export function isAreaSelectScope(value: unknown): value is AreaSelectScope {
  return value === 'top-level' || value === 'all';
}

/** 把任意存储值收敛为合法范围选择策略；非法或缺失时回退默认的「仅包含父元素」 */
export function normalizeAreaSelectScope(value: unknown): AreaSelectScope {
  return isAreaSelectScope(value) ? value : DEFAULT_AREA_SELECT_SCOPE;
}
