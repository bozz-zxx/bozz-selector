import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import {
  DEFAULT_WINDOW_STATE,
  EDITOR_BOTTOM_OFFSET,
  EDITOR_CONTENT_VERTICAL_PADDING,
  EDITOR_CORNER_RADIUS,
  EDITOR_MIN_HEIGHT,
  UI_Z_INDEX,
  WINDOW_SAVE_DEBOUNCE_MS,
} from '../../../core/constants';
import { createLogger } from '../../../core/logger';
import { loadWindowState, saveWindowState } from '../../../core/storage';
import type { EditorWindowState, ToastTone } from '../../../core/types';
import { clamp } from '../../../core/utils';
import type { AppController } from '../app-controller';
import { EditorWindow } from './Editor';
import { computeCapsuleHeight, computeMaxCapsuleHeight } from './height';
import { computeAnchoredPosition, type AnchoredPosition } from './positioning';

interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

const logger = createLogger('editor-window');

const toastToneClasses: Record<ToastTone, string> = {
  success: 'border-[#0f1419] bg-[#0f1419]/95 text-white',
  error: 'border-[#0f1419] bg-[#0f1419]/95 text-white',
  info: 'border-[#cfd9de] bg-white/95 text-[#0f1419]',
};

export function App({ controller }: { controller: AppController }) {
  const mode = useSyncExternalStore(
    controller.subscribe,
    controller.getModeSnapshot,
    controller.getModeSnapshot,
  );
  const editorVisible = useSyncExternalStore(
    controller.subscribe,
    controller.getEditorVisibleSnapshot,
    controller.getEditorVisibleSnapshot,
  );

  const [windowState, setWindowState] = useState<EditorWindowState>(DEFAULT_WINDOW_STATE);
  const [windowStateLoaded, setWindowStateLoaded] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const [toast, setToast] = useState<ToastState | null>(null);
  /** 选择元素后的自动定位；为空时回退到保存位置或默认底部居中 */
  const [anchorPosition, setAnchorPosition] = useState<AnchoredPosition | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  /** 渲染期间更新的最新尺寸，供锚点回调（异步）读取 */
  const geometryRef = useRef({ width: 0, height: 0, viewportWidth: 0, viewportHeight: 0 });

  // 恢复窗口位置与尺寸（已移除折叠功能，兼容旧数据时强制保持展开）
  useEffect(() => {
    let cancelled = false;
    logger.log('windowState 加载开始');
    void loadWindowState().then((stored) => {
      if (cancelled) {
        logger.log('windowState 加载结果已忽略（组件已卸载）', { found: Boolean(stored) });
        return;
      }
      logger.log('windowState 加载完成', {
        found: Boolean(stored),
        stored: stored ?? null,
      });
      if (stored) setWindowState({ ...stored, collapsed: false });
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
      logger.log('windowState 保存（防抖后）', {
        delayMs: WINDOW_SAVE_DEBOUNCE_MS,
        windowState,
      });
      void saveWindowState(windowState);
    }, WINDOW_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [windowState, windowStateLoaded]);

  const showToast = useCallback((message: string, tone: ToastTone) => {
    logger.log('显示 Toast', { tone, message });
    setToast({ id: Date.now(), message, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      logger.log('Toast 自动隐藏', { message });
      setToast(null);
    }, 2400);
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

  const handleContentHeightChange = useCallback((height: number) => {
    logger.log('收到 EditorWindow contentHeight', { height });
    setContentHeight(height);
  }, []);

  useEffect(() => {
    const handleViewportResize = () => {
      const previous = viewportHeight;
      const next = window.innerHeight;
      logger.log('viewport resize', {
        innerWidth: window.innerWidth,
        innerHeight: next,
        previousViewportHeight: previous,
      });
      setViewportHeight(next);
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, [viewportHeight]);

  // 选择元素后把输入框移动到该元素下方（空间不足时翻转到上方）
  useEffect(() => {
    return controller.onPickAnchor((rect) => {
      logger.log('收到 onPickAnchor', { rect });
      if (rect.width <= 0 && rect.height <= 0) {
        logger.log('onPickAnchor 忽略：宽高均为 0', { rect });
        return;
      }
      const apply = (stage: 'immediate' | 'raf' | 'timeout') => {
        const geometry = geometryRef.current;
        if (!geometry.width || !geometry.height) {
          logger.log('锚点定位跳过：geometry 尚未就绪', { stage, geometry });
          return;
        }
        const next = computeAnchoredPosition(rect, geometry);
        logger.log('锚点定位应用', { stage, rect, geometry, next });
        setAnchorPosition((previous) => {
          if (
            previous &&
            previous.left === next.left &&
            previous.top === next.top &&
            previous.bottom === next.bottom &&
            previous.placement === next.placement
          ) {
            logger.log('锚点定位去重：位置未变化', { stage, anchorPosition: previous });
            return previous;
          }
          logger.log('anchorPosition 更新', {
            stage,
            previous: previous ?? null,
            next,
          });
          return next;
        });
      };
      // 先同步定位一次，保证首次显示时直接落在目标元素下方不闪跳
      apply('immediate');
      // 延后一帧，读取插入标签后的最新高度再微调
      requestAnimationFrame((timestamp) => {
        logger.log('锚点定位 rAF 回调', { timestamp });
        apply('raf');
      });
      // 后台页面 rAF 可能被节流，定时器兜底（重复设置会被去重）
      setTimeout(() => apply('timeout'), 80);
    });
  }, [controller]);

  // 按住顶部三道横杠拖动条（或外框空白区域）移动编辑器
  const handleDragStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select, .ProseMirror, [data-vpb-page-path-row]')) {
      return;
    }

    const element = containerRef.current;
    if (!element) return;
    event.preventDefault();

    const rect = element.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    logger.log('开始拖拽窗口', {
      startX,
      startY,
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    });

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

    const handleUp = (upEvent: PointerEvent) => {
      logger.log('结束拖拽窗口', {
        clientX: upEvent.clientX,
        clientY: upEvent.clientY,
      });
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, []);

  // 浏览器窗口缩放时，确保编辑器仍在可视范围内
  useEffect(() => {
    const handleWindowResize = () => {
      logger.log('window resize：清除锚点并夹紧保存位置', {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      });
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

  // 显示高度完全随编辑区内容自动变化，不允许手动拖拽调整；
  // 达到视口 42.5% 上限后高度保持稳定，正文区域改为内部滚动（见 height.ts / style.css）
  const maxCapsuleHeight = computeMaxCapsuleHeight(viewportHeight);
  // contentHeight 由 EditorWindow 测量：正文输入区高度 + 底部工具栏高度
  const contentBasedHeight = contentHeight + EDITOR_CONTENT_VERTICAL_PADDING;
  const capsuleHeight = computeCapsuleHeight(contentHeight, viewportHeight);

  useEffect(() => {
    logger.log('窗口高度计算', {
      contentHeight,
      verticalPadding: EDITOR_CONTENT_VERTICAL_PADDING,
      contentBasedHeight,
      minHeight: EDITOR_MIN_HEIGHT,
      maxCapsuleHeight,
      capsuleHeight,
      viewportHeight,
      clamped: contentBasedHeight !== capsuleHeight,
      clampedByMax: contentBasedHeight > maxCapsuleHeight,
      clampedByMin: contentBasedHeight < EDITOR_MIN_HEIGHT,
    });
  }, [contentHeight, contentBasedHeight, maxCapsuleHeight, capsuleHeight, viewportHeight]);

  useEffect(() => {
    logger.log('窗口状态/锚点/可见性', {
      editorVisible,
      mode,
      windowStateLoaded,
      savedPosition: windowState.position,
      windowWidth: windowState.width,
      anchorPosition,
      capsuleHeight,
      viewportHeight,
    });
  }, [editorVisible, mode, windowStateLoaded, anchorPosition, capsuleHeight, viewportHeight]);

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
    transition: 'height 280ms cubic-bezier(0.34, 1.56, 0.64, 1)',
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

  if (!editorVisible) {
    containerStyle.display = 'none';
  }

  return (
    <>
      <div
        ref={containerRef}
        onPointerDown={handleDragStart}
        className="vpb-window fixed flex flex-col border border-[#cfd9de] bg-white/95 font-sans text-[#0f1419] shadow-[0_10px_36px_rgba(15,20,25,0.16)] backdrop-blur-md"
        style={containerStyle}
        data-vpb-window=""
      >
        {/* 顶部三道横杠拖动边框：清晰提示此处可按住拖动位置 */}
        <div
          onPointerDown={handleDragStart}
          title="按住拖动输入框"
          aria-label="拖动输入框位置"
          data-vpb-drag-handle=""
          className="group flex h-3.5 w-full shrink-0 cursor-grab select-none items-center justify-center rounded-t-[11px] border-b border-[#eff3f4] bg-[#f7f9f9] transition-colors hover:bg-[#eff3f4] active:cursor-grabbing"
        >
          <span className="flex flex-col gap-[2px]" aria-hidden="true">
            <span className="block h-[1px] w-7 rounded-full bg-[#b8c4ca] transition-colors group-hover:bg-[#536471]" />
            <span className="block h-[1px] w-7 rounded-full bg-[#b8c4ca] transition-colors group-hover:bg-[#536471]" />
            <span className="block h-[1px] w-7 rounded-full bg-[#b8c4ca] transition-colors group-hover:bg-[#536471]" />
          </span>
        </div>

        <div className="min-h-0 flex-1">
          <EditorWindow
            controller={controller}
            mode={mode}
            maxCapsuleHeight={maxCapsuleHeight}
            onContentHeightChange={handleContentHeightChange}
          />
        </div>

        {toast && editorVisible && (
          <div
            role="status"
            aria-live="polite"
            className={[
              'pointer-events-none absolute -top-9 left-1/2 z-40 max-w-[90%] -translate-x-1/2 truncate rounded-full border px-3 py-1 text-[11px] shadow-md',
              toastToneClasses[toast.tone],
            ].join(' ')}
          >
            {toast.message}
          </div>
        )}
      </div>

      {/* 输入框关闭后（如按回车复制并关闭），仍独立展示轻量 Toast 反馈 */}
      {toast && !editorVisible && (
        <div
          role="status"
          aria-live="polite"
          style={{ position: 'fixed', zIndex: UI_Z_INDEX }}
          className={[
            'pointer-events-none fixed left-1/2 top-5 max-w-[85vw] -translate-x-1/2 truncate rounded-full border px-3.5 py-1.5 font-sans text-[12px] font-medium shadow-[0_8px_24px_rgba(15,20,25,0.22)]',
            toastToneClasses[toast.tone],
          ].join(' ')}
        >
          {toast.message}
        </div>
      )}
    </>
  );
}
