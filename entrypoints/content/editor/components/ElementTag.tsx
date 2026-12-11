import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import type { ElementSnapshot } from '../../../../core/types';

/** 按 DOM 标签类型区分颜色 */
const TAG_COLORS: Record<string, string> = {
  button: 'border-blue-400/30 bg-blue-500/15 text-blue-300',
  a: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300',
  input: 'border-amber-400/30 bg-amber-500/15 text-amber-300',
  textarea: 'border-amber-400/30 bg-amber-500/15 text-amber-300',
  select: 'border-amber-400/30 bg-amber-500/15 text-amber-300',
  option: 'border-amber-400/30 bg-amber-500/15 text-amber-300',
  label: 'border-amber-400/25 bg-amber-500/10 text-amber-200',
  img: 'border-purple-400/30 bg-purple-500/15 text-purple-300',
  svg: 'border-purple-400/30 bg-purple-500/15 text-purple-300',
  video: 'border-purple-400/30 bg-purple-500/15 text-purple-300',
  canvas: 'border-purple-400/30 bg-purple-500/15 text-purple-300',
  picture: 'border-purple-400/30 bg-purple-500/15 text-purple-300',
  ul: 'border-pink-400/30 bg-pink-500/15 text-pink-300',
  ol: 'border-pink-400/30 bg-pink-500/15 text-pink-300',
  li: 'border-pink-400/30 bg-pink-500/15 text-pink-300',
  table: 'border-teal-400/30 bg-teal-500/15 text-teal-300',
  thead: 'border-teal-400/30 bg-teal-500/15 text-teal-300',
  tbody: 'border-teal-400/30 bg-teal-500/15 text-teal-300',
  tr: 'border-teal-400/30 bg-teal-500/15 text-teal-300',
  td: 'border-teal-400/30 bg-teal-500/15 text-teal-300',
  th: 'border-teal-400/30 bg-teal-500/15 text-teal-300',
  form: 'border-indigo-400/30 bg-indigo-500/15 text-indigo-300',
  span: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
  p: 'border-cyan-400/25 bg-cyan-500/10 text-cyan-200',
  h1: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
  h2: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
  h3: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
  h4: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
  h5: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
  h6: 'border-cyan-400/30 bg-cyan-500/15 text-cyan-300',
};

const DEFAULT_TAG_COLOR = 'border-neutral-400/25 bg-neutral-500/15 text-neutral-300';

function getTagColor(tagName: string): string {
  return TAG_COLORS[tagName] ?? DEFAULT_TAG_COLOR;
}

/**
 * 行内元素标签。
 * 编号由 CSS counter 自动生成（见 style.css），不在 React 中订阅 editor transaction，
 * 避免中文输入法 composition 期间重新渲染 NodeView、破坏 ProseMirror 的 DOM 选区。
 */
export function ElementTag({ node, deleteNode, selected }: NodeViewProps) {
  const snapshot = node.attrs.snapshot as ElementSnapshot | null;
  const tagName = snapshot?.tagName ?? 'element';
  const colorClass = getTagColor(tagName);

  return (
    <NodeViewWrapper
      as="span"
      className={[
        'vpb-element-tag group relative mx-0.5 my-0.5 inline-flex select-none items-center rounded-md border px-1.5 py-[3px] align-middle font-mono text-[11px] leading-none',
        colorClass,
        selected ? 'ring-1 ring-sky-400/70' : '',
      ].join(' ')}
      title={snapshot ? `${snapshot.selector}\n${snapshot.text || '（无文本）'}` : undefined}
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
          deleteNode();
        }}
        className="absolute -right-1.5 -top-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-neutral-600 bg-neutral-800 text-[9px] leading-none text-neutral-300 transition-colors hover:border-red-400/60 hover:bg-red-500 hover:text-white"
      >
        ×
      </button>
    </NodeViewWrapper>
  );
}
