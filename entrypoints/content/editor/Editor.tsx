import type { JSONContent } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BrandZMark } from '../../../core/brand-logo';
import { SAVE_DEBOUNCE_MS } from '../../../core/constants';
import { collectElementBlockIds } from '../../../core/prompt-builder';
import { getPageKey, loadEditorContent, saveEditorContent } from '../../../core/storage';
import type { AppMode } from '../../../core/types';
import { debounce } from '../../../core/utils';
import type { AppController } from '../app-controller';
import { PagePathIcon } from './components/PathTag';
import { ElementBlock } from './extensions/ElementBlock';
import { ImeAnchor } from './extensions/ImeAnchor';
import { PagePathTag } from './extensions/PagePathTag';
import { ScreenshotBlock } from './extensions/ScreenshotBlock';
import { subscribePagePathChanges } from './page-path-sync';

export interface EditorWindowProps {
  controller: AppController;
  mode: AppMode;
  onContentHeightChange: (height: number) => void;
}

export function EditorWindow({
  controller,
  mode,
  onContentHeightChange,
}: EditorWindowProps) {
  const [pageKey] = useState(() => getPageKey(location.href));
  const [pagePath, setPagePath] = useState(() => controller.getCurrentPagePath());
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const hasScreenshotTarget = useSyncExternalStore(
    controller.subscribe,
    controller.getHasScreenshotTargetSnapshot,
    controller.getHasScreenshotTargetSnapshot,
  );
  const loadedRef = useRef(false);
  const pathRowRef = useRef<HTMLDivElement | null>(null);

  const saveDebounced = useMemo(
    () =>
      debounce((doc: JSONContent) => {
        void saveEditorContent(pageKey, doc);
      }, SAVE_DEBOUNCE_MS),
    [pageKey],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        horizontalRule: false,
        bold: false,
        italic: false,
        strike: false,
        code: false,
      }),
      Placeholder.configure({
        placeholder: '输入修改要求…',
      }),
      ElementBlock,
      PagePathTag,
      ScreenshotBlock,
      ImeAnchor,
    ],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: {
      attributes: {
        class: 'vpb-editor-content',
        spellcheck: 'false',
      },
      handleKeyDown: (view, event) => {
        // 按 Enter 直接复制提示词并关闭输入框；Shift+Enter 保留换行，输入法组合期不拦截
        if (
          event.key === 'Enter' &&
          !event.shiftKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.isComposing &&
          !view.composing &&
          event.keyCode !== 229
        ) {
          event.preventDefault();
          void controller.copyPrompt({ closeOnSuccess: true });
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: instance }) => {
      const json = instance.getJSON();
      controller.syncSelectedBlocks(collectElementBlockIds(json));
      if (loadedRef.current) {
        saveDebounced(json);
      }
    },
  });

  // 挂载编辑器实例并恢复当前页面的历史内容
  useEffect(() => {
    if (!editor) return;
    controller.attachEditor(editor);

    let cancelled = false;
    void (async () => {
      const stored = await loadEditorContent(pageKey);
      if (cancelled) return;
      if (stored) {
        editor.commands.setContent(stored.doc, false);
      }
      loadedRef.current = true;
    })();

    return () => {
      cancelled = true;
      saveDebounced.flush();
      controller.detachEditor(editor);
    };
  }, [editor, controller, pageKey, saveDebounced]);

  // 页面关闭/刷新前尽可能落盘
  useEffect(() => {
    const handlePageHide = () => saveDebounced.flush();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [saveDebounced]);

  // 当前页面路径随 SPA 导航更新（复制前缀与路径标签共用同一口径）
  useEffect(() => {
    return subscribePagePathChanges({
      getPath: () => controller.getCurrentPagePath(),
      onChange: setPagePath,
    });
  }, [controller]);

  // 测量编辑器内容与页面路径行高度之和，供外层窗口做动态高度与定位计算
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom as HTMLElement;
    const row = pathRowRef.current;
    let lastHeight = 0;
    const measure = () => {
      const editorHeight = Math.ceil(dom.getBoundingClientRect().height);
      const rowHeight = row ? Math.ceil(row.getBoundingClientRect().height) : 0;
      const height = editorHeight + rowHeight;
      if (height > 0 && height !== lastHeight) {
        lastHeight = height;
        onContentHeightChange(height);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dom);
    if (row) observer.observe(row);
    return () => observer.disconnect();
  }, [editor, onContentHeightChange, pagePath]);

  const handleInsertPagePath = useCallback(() => {
    const current = controller.getCurrentPagePath();
    setPagePath(current);
    controller.insertPagePath(current);
  }, [controller]);

  const handleCopy = useCallback(async () => {
    await controller.copyPrompt();
  }, [controller]);

  const handleSaveScreenshot = useCallback(async () => {
    if (capturingScreenshot || !controller.hasScreenshotTarget()) return;
    setCapturingScreenshot(true);
    try {
      await controller.captureScreenshotForLastSelected();
    } finally {
      setCapturingScreenshot(false);
    }
  }, [capturingScreenshot, controller]);

  const selectButton = (
    <button
      type="button"
      onClick={() => controller.togglePicking()}
      title={mode === 'selecting' ? '退出选择模式 (Esc)' : '选择页面元素'}
      aria-label={mode === 'selecting' ? '退出选择模式' : '选择页面元素'}
      aria-pressed={mode === 'selecting'}
      data-vpb-select-button=""
      className={[
        'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors',
        mode === 'selecting'
          ? 'border-[#0f1419] bg-[#0f1419] text-white shadow-[0_0_0_2px_rgba(15,20,25,0.14)] hover:bg-[#272c30]'
          : 'border-[#cfd9de] bg-white text-[#0f1419] hover:border-[#b8c4ca] hover:bg-[#f7f9f9] active:bg-[#eff3f4]',
      ].join(' ')}
    >
      <BrandZMark size={14} />
    </button>
  );

  const areaSelectActive = mode === 'area-selecting';
  const areaSelectButton = (
    <button
      type="button"
      onClick={() => controller.toggleAreaSelecting()}
      title={
        areaSelectActive
          ? '退出范围选择模式 (Esc)'
          : '范围选择模式（按住左键拖拽框选元素）'
      }
      aria-label={areaSelectActive ? '退出范围选择模式' : '范围选择模式（拖拽框选元素）'}
      aria-pressed={areaSelectActive}
      data-vpb-area-select-button=""
      className={[
        'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors',
        areaSelectActive
          ? 'border-[#0f1419] bg-[#0f1419] text-white shadow-[0_0_0_2px_rgba(15,20,25,0.14)] hover:bg-[#272c30]'
          : 'border-[#cfd9de] bg-white text-[#0f1419] hover:border-[#b8c4ca] hover:bg-[#f7f9f9] active:bg-[#eff3f4]',
      ].join(' ')}
    >
      <AreaSelectIcon />
    </button>
  );

  const screenshotDisabled = capturingScreenshot || !hasScreenshotTarget;
  const screenshotButton = (
    <button
      type="button"
      data-vpb-screenshot-button=""
      onClick={() => void handleSaveScreenshot()}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      disabled={screenshotDisabled}
      title={
        capturingScreenshot
          ? '正在保存截图…'
          : hasScreenshotTarget
            ? '保存所选元素截图'
            : '请先选择一个页面元素再截图'
      }
      aria-label="保存所选元素截图"
      className={[
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors',
        screenshotDisabled
          ? 'cursor-not-allowed border-[#eff3f4] bg-[#f7f9f9] text-[#b8c4ca]'
          : 'cursor-pointer border-[#cfd9de] bg-white text-[#0f1419] hover:border-[#b8c4ca] hover:bg-[#f7f9f9] active:bg-[#eff3f4]',
      ].join(' ')}
    >
      <ScreenshotIcon />
    </button>
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 items-center gap-1.5 px-2.5 py-1.5">
        <div className="flex shrink-0 items-center gap-1">
          {selectButton}
          {areaSelectButton}
          {screenshotButton}
        </div>

        <div className="vpb-editor-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-1">
          <EditorContent editor={editor} />
        </div>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="复制提示词（Enter 复制并关闭）"
            aria-label="复制提示词"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-[#0f1419] text-white transition-colors hover:bg-[#272c30] active:bg-[#3e4144]"
          >
            <CopyIcon />
          </button>
        </div>
      </div>

      {pagePath && (
        <div
          ref={pathRowRef}
          data-vpb-page-path-row=""
          className="flex shrink-0 items-center border-t border-[#eff3f4] bg-[#fafbfb] px-2.5 py-1"
        >
          <button
            type="button"
            data-vpb-page-path-button=""
            title={pagePath}
            aria-label={`插入当前页面路径 ${pagePath}`}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              handleInsertPagePath();
            }}
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-[#cfd9de] bg-white px-2 py-[4px] font-mono text-[11px] leading-none text-[#0f1419] transition-colors hover:border-[#0f1419] hover:bg-[#f7f9f9] active:bg-[#eff3f4]"
          >
            <PagePathIcon size={11} />
            <span className="min-w-0 truncate whitespace-nowrap">{pagePath}</span>
          </button>
        </div>
      )}
    </div>
  );
}

function CopyIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </svg>
  );
}

function AreaSelectIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 8V5a1 1 0 011-1h3" />
      <path d="M16 4h3a1 1 0 011 1v3" />
      <path d="M20 16v3a1 1 0 01-1 1h-3" />
      <path d="M8 20H5a1 1 0 01-1-1v-3" />
      <rect x="8" y="8" width="8" height="8" rx="1" strokeDasharray="2 2" />
    </svg>
  );
}

function ScreenshotIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 8a2 2 0 0 1 2-2h2l1.2-1.8h5.6L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Z" />
      <circle cx="12" cy="12.5" r="3.2" />
    </svg>
  );
}
