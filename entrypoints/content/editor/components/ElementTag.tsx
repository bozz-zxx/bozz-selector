import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import type { ElementSnapshot } from '../../../../core/types';
import { deleteInlineTagNode } from '../delete-tag';

/**
 * 行内元素标签（黑白极简配色）。
 * 编号由 CSS counter 自动生成（见 style.css），不在 React 中订阅 editor transaction，
 * 避免中文输入法 composition 期间重新渲染 NodeView、破坏 ProseMirror 的 DOM 选区。
 */
export function ElementTag({ editor, node, getPos, selected }: NodeViewProps) {
  const snapshot = node.attrs.snapshot as ElementSnapshot | null;
  const tagName = snapshot?.tagName ?? 'element';
  const blockId = (node.attrs.blockId as string | null) ?? snapshot?.id ?? '';

  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className={[
        'vpb-element-tag group relative mx-1 my-0.5 inline-flex select-none items-center rounded-md border border-[#cfd9de] bg-[#f7f9f9] px-1.5 py-[3px] align-middle font-mono text-[11px] leading-none text-[#0f1419]',
        selected ? 'ring-1 ring-[#0f1419]/60' : '',
      ].join(' ')}
      title={snapshot ? snapshot.text || '（无文本）' : undefined}
      data-element-block=""
      data-block-id={blockId}
      data-element-tag={tagName}
    >
      <span className="whitespace-nowrap">{tagName}</span>
      <button
        type="button"
        title="删除元素引用"
        aria-label="删除元素引用"
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteInlineTagNode(editor, getPos, node);
        }}
        className="absolute -right-1.5 -top-1.5 z-10 flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-full border border-[#cfd9de] bg-white text-[9px] leading-none text-[#536471] shadow-sm transition-colors hover:border-[#0f1419] hover:bg-[#0f1419] hover:text-white"
      >
        ×
      </button>
    </NodeViewWrapper>
  );
}
