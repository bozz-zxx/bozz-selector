import type { PointerEvent as ReactPointerEvent } from 'react';
import { PRODUCT_NAME } from '../../../../core/constants';
import type { AppMode } from '../../../../core/types';

export interface StatusStripProps {
  mode: AppMode;
  collapsed: boolean;
  elementCount: number;
  charCount: number;
  onDragStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onClear: () => void;
  onToggleCollapse: () => void;
  onClose: () => void;
}

/**
 * 悬浮在胶囊输入框上方的轻量状态条：
 * 显示产品名、模式、统计，并提供清空 / 折叠 / 关闭操作。
 */
export function StatusStrip({
  mode,
  collapsed,
  elementCount,
  charCount,
  onDragStart,
  onClear,
  onToggleCollapse,
  onClose,
}: StatusStripProps) {
  const isSelecting = mode === 'selecting';

  return (
    <div
      className="absolute -top-6 left-3 right-3 flex h-6 cursor-move select-none items-center justify-between gap-2 text-[10.5px]"
      onPointerDown={onDragStart}
      title="按住拖动编辑器"
    >
      <div className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap [text-shadow:0_1px_2px_rgba(0,0,0,0.65)]">
        <span className="font-medium text-neutral-400">{PRODUCT_NAME}</span>
        {isSelecting ? (
          <span className="text-sky-400">选择中 · 按住 Ctrl 可多选 · Esc 退出</span>
        ) : (
          <>
            <span className="text-neutral-500">编辑</span>
            <span className="text-neutral-600">
              {elementCount} 个元素 · {charCount} 字
            </span>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <StripButton title="清空提示词" onClick={onClear}>
          <TrashIcon />
        </StripButton>
        <StripButton title={collapsed ? '展开编辑器' : '折叠编辑器'} onClick={onToggleCollapse}>
          {collapsed ? <ChevronUpIcon /> : <ChevronDownIcon />}
        </StripButton>
        <StripButton title="关闭编辑器" onClick={onClose}>
          <CloseIcon />
        </StripButton>
      </div>
    </div>
  );
}

function StripButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className="flex h-5 w-5 items-center justify-center rounded text-neutral-500 transition-colors hover:bg-white/10 hover:text-neutral-200"
    >
      {children}
    </button>
  );
}

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 14H6L5 6" />
      <path d="M10 11v5M14 11v5" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function ChevronUpIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 15l-6-6-6 6" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
