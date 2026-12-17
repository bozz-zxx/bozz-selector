import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import type { ScreenshotSnapshot } from '../../../../core/types';
import { deleteInlineTagNode } from '../delete-tag';

const DISPLAY_MAX_WIDTH = 180;
const DISPLAY_MAX_HEIGHT = 112;

export function getScreenshotDisplaySize(
  width: number,
  height: number,
): { width: number; height: number } {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const scale = Math.min(1, DISPLAY_MAX_WIDTH / safeWidth, DISPLAY_MAX_HEIGHT / safeHeight);
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  };
}

/**
 * 输入框中的元素截图缩略图：可删除，可与其他元素标签/文字混排共存。
 * 不参与元素编号 counter，避免与导出「【元素 N】」错位。
 */
export function ScreenshotThumb({ editor, node, getPos, selected }: NodeViewProps) {
  const screenshot = node.attrs.screenshot as ScreenshotSnapshot | null;
  const blockId = (node.attrs.blockId as string | null) ?? screenshot?.id ?? '';
  const tagName = screenshot?.tagName || '元素';

  if (!screenshot?.dataUrl) {
    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        className="mx-1 my-0.5 inline-flex select-none items-center rounded-md border border-[#cfd9de] bg-[#f7f9f9] px-1.5 py-[3px] align-middle font-mono text-[11px] leading-none text-[#536471]"
        data-screenshot-block=""
      >
        [元素截图]
      </NodeViewWrapper>
    );
  }

  const display = getScreenshotDisplaySize(screenshot.width, screenshot.height);

  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className={[
        'vpb-screenshot-thumb group relative mx-1 my-0.5 inline-flex select-none items-center align-middle',
        selected ? 'ring-1 ring-[#0f1419]/60' : '',
      ].join(' ')}
      title={`元素截图 · <${tagName}>`}
      data-vpb-screenshot-thumb=""
      data-screenshot-block=""
      data-block-id={blockId}
      data-screenshot-tag={tagName}
    >
      <img
        src={screenshot.dataUrl}
        alt={`${tagName} 元素截图`}
        draggable={false}
        className="block rounded-md border border-[#cfd9de] bg-white object-contain"
        style={{ width: `${display.width}px`, height: `${display.height}px` }}
      />
      <button
        type="button"
        title="删除元素截图"
        aria-label="删除元素截图"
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
