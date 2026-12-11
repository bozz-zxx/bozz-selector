import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import {
  DEFAULT_WINDOW_STATE,
  EDITOR_BOTTOM_OFFSET,
  EDITOR_COLLAPSED_HEIGHT,
  EDITOR_CONTENT_VERTICAL_PADDING,
  EDITOR_CORNER_RADIUS,
  EDITOR_MIN_HEIGHT,
  UI_Z_INDEX,
  WINDOW_SAVE_DEBOUNCE_MS,
} from '../../../core/constants';
import { loadWindowState, saveWindowState } from '../../../core/storage';
import type { EditorWindowState, ToastTone } from '../../../core/types';
import { clamp } from '../../../core/utils';
import type { AppController } from '../app-controller';
import { EditorWindow, type EditorStats } from './Editor';
import { StatusStrip } from './components/StatusStrip';
import { computeAnchoredPosition, type AnchoredPosition } from './positioning';

interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

const toastToneClasses: Record<ToastTone, string> = {
  success: 'border-emerald-500/40 bg-emerald-950/95 text-emerald-300',
  error: 'border-red-500/40 bg-red-950/95 text-red-300',
  info: 'border-neutral-600/60 bg-neutral-900/95 text-neutral-300',
};

export function App({ controller }: { controller: AppController }) {
  const mode = useSyncExternalStore(
    controller.subscribe,
    controller.getModeSnapshot,
    controller.getModeSnapshot,
  );

  const [windowState, setWindowState] = useState<EditorWindowState>(DEFAULT_WINDOW_STATE);
  const [windowStateLoaded, setWindowStateLoaded] = useState(false);
  const [stats, setStats] = useState<EditorStats>({ elements: 0, chars: 0 });
  const [contentHeight, setContentHeight] = useState(23);
  const [isResizing, setIsResizing] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const [toast, setToast] = useState<ToastState | null>(null);
  /** 选择元素后的自动定位；为空时回退到保存位置或默认底部居中 */
  const [anchorPosition, setAnchorPosition] = useState<AnchoredPosition | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  /** 渲染期间更新的最新尺寸，供锚点回调（异步）读取 */
  const geometryRef = useRef({ width: 0, height: 0, viewportWidth: 0, viewportHeight: 0 });

  // 恢复窗口位置、尺寸与折叠状态
  useEffect(() => {
    let cancelled = false;
    void loadWindowState().then((stored) => {
      if (cancelled) return;
      if (stored) setWindowState(stored);
      setWindowStateLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 窗口状态变化后防抖保存
  useEffect(() => {
    if (!windowStateLoaded) return;
    const timer = setTimeout(() => {
      void saveWindowState(windowState);
    }, WINDOW_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [windowState, windowStateLoaded]);

  const showToast = useCallback((message: string, tone: ToastTone) => {
    setToast({ id: Date.now(), message, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    const unsubscribe = controller.onToast(({ message, tone }) => showToast(message, tone));
    return unsubscribe;
  }, [controller, showToast]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleStatsChange = useCallback((next: EditorStats) => {
    setStats(next);
  }, []);

  const handleContentHeightChange = useCallback((height: number) => {
    setContentHeight(height);
  }, []);

  useEffect(() => {
    const handleViewportResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, []);

  // 选择元素后把输入框移动到该元素下方（空间不足时翻转到上方）
  useEffect(() => {
    return controller.onPickAnchor((rect) => {
      if (rect.width <= 0 && rect.height <= 0) return;
      const apply = () => {
        const geometry = geometryRef.current;
        if (!geometry.width || !geometry.height) return;
        const next = computeAnchoredPosition(rect, geometry);
        setAnchorPosition((previous) => {
          if (
            previous &&
            previous.left === next.left &&
            previous.top === next.top &&
            previous.bottom === next.bottom &&
            previous.placement === next.placement
          ) {
            return previous;
          }
          return next;
        });
      };
      // 延后一帧，读取插入标签后的最新高度
      requestAnimationFrame(apply);
      // 后台页面 rAF 可能被节流，定时器兜底（重复设置会被去重）
      setTimeout(apply, 80);
    });
  }, [controller]);

  // 拖动状态条移动编辑器
  const handleDragStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select')) return;

    const element = containerRef.current;
    if (!element) return;
    event.preventDefault();

    const rect = element.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;

    // 用户开始手动拖动后放弃自动锚定，并以当前实际位置作为拖动起点，
    // 避免切换到保存位置时发生跳变。
    setAnchorPosition(null);
    setWindowState((state) => ({ ...state, position: { left: rect.left, top: rect.top } }));

    const handleMove = (moveEvent: PointerEvent) => {
      const maxLeft = Math.max(window.innerWidth - rect.width - 8, 0);
      const maxTop = Math.max(window.innerHeight - 64, 0);
      setWindowState((state) => ({
        ...state,
        position: {
          left: clamp(rect.left + moveEvent.clientX - startX, 8, maxLeft),
          top: clamp(rect.top + moveEvent.clientY - startY, 8, maxTop),
        },
      }));
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, []);

  // 拖动胶囊顶部边缘调整高度
  const handleResizeStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const element = containerRef.current;
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();

    const rect = element.getBoundingClientRect();
    const startY = event.clientY;
    const bottom = rect.bottom;
    const maxHeight = Math.max(window.innerHeight * 0.85, EDITOR_MIN_HEIGHT);
    setIsResizing(true);

    const handleMove = (moveEvent: PointerEvent) => {
      const proposedTop = rect.top + (moveEvent.clientY - startY);
      const minTop = Math.max(bottom - maxHeight, 8);
      const maxTop = bottom - EDITOR_MIN_HEIGHT;
      const top = clamp(proposedTop, Math.min(minTop, maxTop), maxTop);
      const height = clamp(bottom - top, EDITOR_MIN_HEIGHT, maxHeight);
      setWindowState((state) => ({
        ...state,
        position: { left: rect.left, top },
        height,
        collapsed: false,
      }));
    };

    const handleUp = () => {
      setIsResizing(false);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, []);

  // 浏览器窗口缩放时，确保编辑器仍在可视范围内
  useEffect(() => {
    const handleWindowResize = () => {
      // 视口变化后旧锚点失效，回退到保存位置
      setAnchorPosition(null);
      setWindowState((state) => {
        if (!state.position) return state;
        return {
          ...state,
          position: {
            left: clamp(state.position.left, 0, Math.max(window.innerWidth - 120, 0)),
            top: clamp(state.position.top, 0, Math.max(window.innerHeight - 60, 0)),
          },
        };
      });
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  // 显示高度：内容越多越高，且不低于用户拖动设定的最小高度
  const maxCapsuleHeight = Math.max(Math.round(viewportHeight * 0.85), EDITOR_MIN_HEIGHT);
  const contentBasedHeight = contentHeight + EDITOR_CONTENT_VERTICAL_PADDING;
  const capsuleHeight = windowState.collapsed
    ? EDITOR_COLLAPSED_HEIGHT
    : clamp(Math.max(windowState.height, contentBasedHeight), EDITOR_MIN_HEIGHT, maxCapsuleHeight);

  geometryRef.current = {
    width: windowState.width,
    height: capsuleHeight,
    viewportWidth: window.innerWidth,
    viewportHeight,
  };

  const containerStyle: CSSProperties = {
    position: 'fixed',
    zIndex: UI_Z_INDEX,
    width: `${windowState.width}px`,
    maxWidth: 'calc(100vw - 24px)',
    height: `${capsuleHeight}px`,
    // 固定圆角的短矩形，不随高度变化
    borderRadius: `${EDITOR_CORNER_RADIUS}px`,
    pointerEvents: 'auto',
    // 高度变化使用带回弹的非线性过渡；拖动调整高度时关闭过渡，保证跟手
    transition: isResizing ? 'none' : 'height 280ms cubic-bezier(0.34, 1.56, 0.64, 1)',
  };

  if (anchorPosition) {
    // 自动锚定到所选元素：below 用 top 定位，above 用 bottom 定位（向上扩展）
    containerStyle.left = `${anchorPosition.left}px`;
    if (anchorPosition.bottom !== undefined) {
      containerStyle.bottom = `${anchorPosition.bottom}px`;
    } else if (anchorPosition.top !== undefined) {
      containerStyle.top = `${anchorPosition.top}px`;
    }
  } else if (windowState.position) {
    containerStyle.left = `${windowState.position.left}px`;
    containerStyle.top = `${windowState.position.top}px`;
  } else {
    containerStyle.left = '50%';
    containerStyle.bottom = `${EDITOR_BOTTOM_OFFSET}px`;
    containerStyle.transform = 'translateX(-50%)';
  }

  if (mode === 'hidden') {
    containerStyle.display = 'none';
  }

  return (
    <div
      ref={containerRef}
      className="vpb-window fixed border border-white/[0.08] bg-[#212327]/95 font-sans text-neutral-200 shadow-[0_16px_60px_rgba(0,0,0,0.5)] backdrop-blur-md"
      style={containerStyle}
      data-vpb-window=""
    >
      <StatusStrip
        mode={mode}
        collapsed={windowState.collapsed}
        elementCount={stats.elements}
        charCount={stats.chars}
        onDragStart={handleDragStart}
        onClear={() => controller.clear()}
        onToggleCollapse={() =>
          setWindowState((state) => ({ ...state, collapsed: !state.collapsed }))
        }
        onClose={() => controller.close()}
      />

      {!windowState.collapsed && (
        <div
          className="absolute inset-x-12 top-0 z-20 h-2 cursor-ns-resize rounded-full hover:bg-sky-500/30"
          onPointerDown={handleResizeStart}
          title="拖动调整高度"
          data-vpb-resize-handle=""
        />
      )}

      <EditorWindow
        controller={controller}
        mode={mode}
        collapsed={windowState.collapsed}
        onStatsChange={handleStatsChange}
        onContentHeightChange={handleContentHeightChange}
        onToast={showToast}
      />

      {toast && (
        <div
          className={[
            'pointer-events-none absolute -top-14 left-1/2 z-40 max-w-[80%] -translate-x-1/2 truncate rounded-full border px-3 py-1.5 text-[11px] shadow-lg',
            toastToneClasses[toast.tone],
          ].join(' ')}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
