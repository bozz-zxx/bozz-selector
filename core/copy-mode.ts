import type { CopyMode } from './types';

/** 默认复制模式：简洁模式，降低复制内容的 Token 消耗 */
export const DEFAULT_COPY_MODE: CopyMode = 'compact';

export function isCopyMode(value: unknown): value is CopyMode {
  return value === 'normal' || value === 'compact';
}

/** 把任意存储值收敛为合法复制模式；非法或缺失时回退默认的简洁模式 */
export function normalizeCopyMode(value: unknown): CopyMode {
  return isCopyMode(value) ? value : DEFAULT_COPY_MODE;
}
