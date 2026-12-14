import type { CopyMode } from './types';

/** 默认复制模式：普通模式，保持与老版本复制内容兼容 */
export const DEFAULT_COPY_MODE: CopyMode = 'normal';

export function isCopyMode(value: unknown): value is CopyMode {
  return value === 'normal' || value === 'compact';
}

/** 把任意存储值收敛为合法复制模式；非法或缺失时回退普通模式 */
export function normalizeCopyMode(value: unknown): CopyMode {
  return isCopyMode(value) ? value : DEFAULT_COPY_MODE;
}
