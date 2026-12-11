import type { PointerEvent as ReactPointerEvent } from 'react';

export interface StatusStripProps {
  collapsed: boolean;
  onDragStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onClear: () => void;
  onToggleCollapse: () => void;
  onClose: () => void;
}

/**
 * 悬浮在胶囊输入框上方的轻量操作条：
 * 仅保留清空 / 折叠 / 关闭按钮，整条区域可拖动窗口。
 */
export function StatusStrip({
  collapsed,
  onDragStart,
  onClear,
  onToggleCollapse,
  onClose,
}: StatusStripProps) {
  return (
    <div
      className="absolute -top-6 left-3 right-3 flex h-6 cursor-move select-none items-center justify-end gap-2"
      onPointerDown={onDragStart}
      title="按住拖动编辑器"
    >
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
