import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { formatPagePathLabel } from '../../../../core/page-path';
import { deleteInlineTagNode } from '../delete-tag';

/** 页面路径图标：与元素标签的编号/标签名区分，保持黑白极简风格 */
export function PagePathIcon({ size = 11 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 opacity-60"
    >
      <path d="M9 6l-6 6 6 6" />
      <path d="M3 12h18" />
    </svg>
  );
}

/**
 * 页面路径标签：行内原子节点，可删除、可与其他文字/元素标签混排。
 * 不占用元素标签的 CSS counter 编号，避免与导出中的「【元素 N】」错位。
 */
export function PagePathTagView({ editor, node, getPos, selected }: NodeViewProps) {
  const path = typeof node.attrs.path === 'string' ? node.attrs.path : '';
  const label = formatPagePathLabel(path);

  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className={[
        'vpb-page-path-tag group relative mx-1 my-0.5 inline-flex max-w-[170px] select-none items-center gap-1 rounded-md border border-dashed border-[#0f1419]/45 bg-white px-1.5 py-[3px] align-middle font-mono text-[11px] leading-none text-[#0f1419]',
        selected ? 'ring-1 ring-[#0f1419]/60' : '',
      ].join(' ')}
      title={path ? `页面路径: ${path}` : '页面路径'}
      aria-label={path ? `页面路径: ${path}` : '页面路径'}
      data-page-path-tag=""
      data-path={path}
    >
      <PagePathIcon />
      <span className="min-w-0 truncate whitespace-nowrap">{label}</span>
      <button
        type="button"
        title="删除页面路径引用"
        aria-label="删除页面路径引用"
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteInlineTagNode(editor, getPos, node);
        }}
        className="absolute -right-1.5 -top-1.5 z-10 flex h-3.5 w-3.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#cfd9de] bg-white text-[9px] leading-none text-[#536471] shadow-sm transition-colors hover:border-[#0f1419] hover:bg-[#0f1419] hover:text-white"
      >
        ×
      </button>
    </NodeViewWrapper>
  );
}
