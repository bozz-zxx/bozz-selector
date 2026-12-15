/** 路径标签在输入框中展示的最大字符数（超出时保留尾部并以省略号开头） */
export const PAGE_PATH_MAX_DISPLAY_LENGTH = 20;

/**
 * 生成页面路径标签的缩略显示文本。
 * 完整路径仍保存在节点 attrs.path 中，复制/导出始终使用完整路径；
 * 这里只影响输入框内的视觉展示，优先保留更有信息量的路径尾部。
 */
export function formatPagePathLabel(
  path: string,
  maxLength: number = PAGE_PATH_MAX_DISPLAY_LENGTH,
): string {
  const trimmed = (path ?? '').trim();
  if (!trimmed) return '/';
  const limit = Math.max(1, Math.floor(maxLength));
  if (trimmed.length <= limit) return trimmed;
  if (limit === 1) return '…';
  return `…${trimmed.slice(-(limit - 1))}`;
}
