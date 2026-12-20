import type { JSONContent } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BrandZMark } from '../../../core/brand-logo';
import { EDITOR_CONTENT_VERTICAL_PADDING, SAVE_DEBOUNCE_MS } from '../../../core/constants';
import { createLogger } from '../../../core/logger';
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
import { clampContentHeightToMaxCapsule } from './height';
import { subscribePagePathChanges } from './page-path-sync';

const logger = createLogger('editor');

export interface EditorWindowProps {
  controller: AppController;
  mode: AppMode;
  /** 外层窗口最大总高度（px），用于收敛高度上报并让正文区域在超过后内部滚动 */
  maxCapsuleHeight: number;
  onContentHeightChange: (height: number) => void;
}

export function EditorWindow({
  controller,
  mode,
  maxCapsuleHeight,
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
  const contentRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  const saveDebounced = useMemo(
    () =>
      debounce((doc: JSONContent) => {
        logger.log('保存编辑器内容', {
          pageKey,
          topLevelNodes: Array.isArray(doc.content) ? doc.content.length : 0,
          jsonLength: JSON.stringify(doc).length,
        });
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
          logger.log('handleKeyDown Enter -> 复制并关闭', {
            shiftKey: event.shiftKey,
            isComposing: event.isComposing,
            composing: view.composing,
            keyCode: event.keyCode,
          });
          event.preventDefault();
          void controller.copyPrompt({ closeOnSuccess: true });
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: instance, transaction }) => {
      const json = instance.getJSON();
      const blockIds = collectElementBlockIds(json);
      logger.log('onUpdate', {
        docChanged: transaction?.docChanged ?? null,
        steps: transaction?.steps?.length ?? null,
        docSize: instance.state.doc.content.size,
        textLength: instance.state.doc.textContent.length,
        nodeCount: instance.state.doc.childCount,
        blockIdCount: blockIds.length,
        paragraphCount: Array.isArray(json.content) ? json.content.length : 0,
        selection: {
          from: instance.state.selection.from,
          to: instance.state.selection.to,
          empty: instance.state.selection.empty,
        },
        compositionMeta: transaction?.getMeta('composition') ?? null,
        uiEvent: transaction?.getMeta('uiEvent') ?? null,
        composing: instance.view.composing,
        hasFocus: instance.view.hasFocus(),
      });
      controller.syncSelectedBlocks(blockIds);
      if (loadedRef.current) {
        saveDebounced(json);
      } else {
        logger.log('onUpdate 跳过保存：历史内容尚未恢复完成', {
          docSize: instance.state.doc.content.size,
        });
      }
    },
    onSelectionUpdate: ({ editor: instance, transaction }) => {
      const selection = instance.state.selection;
      logger.log('onSelectionUpdate', {
        selectionType: selection.constructor.name,
        from: selection.from,
        to: selection.to,
        empty: selection.empty,
        docSize: instance.state.doc.content.size,
        composing: instance.view.composing,
        hasFocus: instance.view.hasFocus(),
        transactionDocChanged: transaction?.docChanged ?? null,
        transactionSelectionSet: transaction?.selectionSet ?? null,
      });
    },
    onTransaction: ({ editor: instance, transaction }) => {
      if (!transaction.docChanged && !transaction.selectionSet) return;
      logger.log('onTransaction', {
        docChanged: transaction.docChanged,
        selectionSet: transaction.selectionSet,
        steps: transaction.steps.length,
        docSizeBefore: transaction.before.content.size,
        docSizeAfter: instance.state.doc.content.size,
        selectionAfter: {
          from: instance.state.selection.from,
          to: instance.state.selection.to,
          empty: instance.state.selection.empty,
        },
        compositionMeta: transaction.getMeta('composition') ?? null,
        uiEvent: transaction.getMeta('uiEvent') ?? null,
        composing: instance.view.composing,
        hasFocus: instance.view.hasFocus(),
      });
    },
  });

  // 挂载编辑器实例并恢复当前页面的历史内容
  useEffect(() => {
    if (!editor) return;
    logger.log('编辑器挂载：attachEditor', {
      pageKey,
      docSize: editor.state.doc.content.size,
    });
    controller.attachEditor(editor);

    let cancelled = false;
    void (async () => {
      const stored = await loadEditorContent(pageKey);
      if (cancelled) {
        logger.log('恢复历史内容已取消（组件卸载）', { pageKey });
        return;
      }
      logger.log('加载页面历史内容结果', {
        pageKey,
        found: Boolean(stored),
        nodeCount: stored?.doc?.content?.length ?? 0,
      });
      if (stored) {
        editor.commands.setContent(stored.doc, false);
        logger.log('已恢复历史内容', {
          pageKey,
          docSize: editor.state.doc.content.size,
          selection: {
            from: editor.state.selection.from,
            to: editor.state.selection.to,
            empty: editor.state.selection.empty,
          },
        });
      }
      loadedRef.current = true;
      logger.log('loadedRef 置为 true，后续 onUpdate 将保存');
    })();

    return () => {
      logger.log('编辑器卸载：flush 并 detachEditor', { pageKey });
      cancelled = true;
      saveDebounced.flush();
      controller.detachEditor(editor);
    };
  }, [editor, controller, pageKey, saveDebounced]);

  // 页面关闭/刷新前尽可能落盘
  useEffect(() => {
    const handlePageHide = () => {
      logger.log('pagehide：flush 编辑器内容');
      saveDebounced.flush();
    };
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

  // 测量正文输入区与底部工具栏高度之和，供外层窗口做动态高度与定位计算
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom as HTMLElement;
    const content = contentRef.current;
    const toolbar = toolbarRef.current;
    logger.log('初始化高度 ResizeObserver', {
      pageKey,
      hasDom: Boolean(dom),
      hasContent: Boolean(content),
      hasToolbar: Boolean(toolbar),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    if (!content || !toolbar) {
      logger.warn('高度测量跳过：滚动容器或工具栏尚未挂载', {
        hasContent: Boolean(content),
        hasToolbar: Boolean(toolbar),
      });
      return;
    }
    let lastHeight = 0;
    let measureCount = 0;
    const measure = (source: string) => {
      measureCount += 1;
      // 正文滚动容器在高度受限时会收缩滚动，这里按编辑区自然高度 + 容器垂直内边距计算
      const contentStyle = getComputedStyle(content);
      const domStyle = getComputedStyle(dom);
      const paddingTop = parseFloat(contentStyle.paddingTop) || 0;
      const paddingBottom = parseFloat(contentStyle.paddingBottom) || 0;
      const paddingY = paddingTop + paddingBottom;
      const editorRect = dom.getBoundingClientRect();
      const toolbarRect = toolbar.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const editorHeight = editorRect.height;
      const toolbarHeight = Math.ceil(toolbarRect.height);
      const naturalHeight = Math.ceil(editorHeight + paddingY) + toolbarHeight;
      const height = clampContentHeightToMaxCapsule(naturalHeight, maxCapsuleHeight);
      const maxReportedHeight = Math.max(
        maxCapsuleHeight - EDITOR_CONTENT_VERTICAL_PADDING,
        0,
      );
      const heightClamped = naturalHeight > maxReportedHeight;
      const metrics = {
        source,
        measureCount,
        editorHeight,
        editorRectHeight: editorRect.height,
        editorRectWidth: editorRect.width,
        paddingTop,
        paddingBottom,
        paddingY,
        toolbarHeight,
        toolbarRectHeight: toolbarRect.height,
        naturalHeight,
        maxCapsuleHeight,
        maxReportedHeight,
        totalHeight: height,
        heightClamped,
        lastHeight,
        contentClientHeight: content.clientHeight,
        contentScrollHeight: content.scrollHeight,
        contentRectHeight: contentRect.height,
        contentRectWidth: contentRect.width,
        contentOverflowY: contentStyle.overflowY,
        contentMaxHeight: contentStyle.maxHeight,
        contentCanScroll: content.scrollHeight > content.clientHeight + 1,
        domClientHeight: dom.clientHeight,
        domScrollHeight: dom.scrollHeight,
        domLineHeight: domStyle.lineHeight,
        domFontSize: domStyle.fontSize,
        paragraphCount: editor.state.doc.childCount,
        docSize: editor.state.doc.content.size,
        windowHeight: window.innerHeight,
      };
      if (height > 0 && height !== lastHeight) {
        lastHeight = height;
        logger.log('measure 高度变化 -> 通知外层', metrics);
        onContentHeightChange(height);
      } else {
        logger.log('measure 跳过通知', {
          ...metrics,
          reason: height <= 0 ? '高度非正数' : heightClamped ? '已超过最大高度（正文内部滚动）' : '与 lastHeight 相同（去重）',
        });
      }
    };
    measure('initial');
    const observer = new ResizeObserver((entries) => {
      logger.log('ResizeObserver 触发', {
        entryCount: entries.length,
        targets: entries.map((entry) =>
          entry.target === dom
            ? 'editor-dom'
            : entry.target === toolbar
              ? 'toolbar'
              : 'other',
        ),
        contentBoxSizes: entries.map((entry) => {
          const box = Array.isArray(entry.contentBoxSize)
            ? entry.contentBoxSize[0]
            : entry.contentBoxSize;
          return box
            ? { inlineSize: box.inlineSize, blockSize: box.blockSize }
            : null;
        }),
      });
      measure('resize-observer');
    });
    observer.observe(dom);
    observer.observe(toolbar);
    return () => {
      logger.log('断开高度 ResizeObserver', { pageKey, lastHeight, measureCount });
      observer.disconnect();
    };
  }, [editor, onContentHeightChange, pageKey, maxCapsuleHeight]);

  const handleInsertPagePath = useCallback(() => {
    const current = controller.getCurrentPagePath();
    logger.log('点击插入页面路径', { path: current });
    setPagePath(current);
    controller.insertPagePath(current);
  }, [controller]);

  const handleCopy = useCallback(async () => {
    logger.log('点击复制按钮');
    const result = await controller.copyPrompt();
    logger.log('复制按钮结果', {
      ok: result.ok,
      errorCode: result.ok ? null : result.errorCode,
      charCount: result.ok ? result.charCount : null,
    });
  }, [controller]);

  const handleSaveScreenshot = useCallback(async () => {
    logger.log('点击保存截图按钮', {
      capturingScreenshot,
      hasScreenshotTarget: controller.hasScreenshotTarget(),
    });
    if (capturingScreenshot || !controller.hasScreenshotTarget()) return;
    setCapturingScreenshot(true);
    try {
      const ok = await controller.captureScreenshotForLastSelected();
      logger.log('保存截图按钮结果', { ok });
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
        'flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-colors',
        mode === 'selecting'
          ? 'bg-[#0f1419] text-white shadow-xs hover:bg-[#272c30]'
          : 'text-[#536471] hover:bg-white/80 hover:text-[#0f1419] active:bg-white',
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
        'flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-colors',
        areaSelectActive
          ? 'bg-[#0f1419] text-white shadow-xs hover:bg-[#272c30]'
          : 'text-[#536471] hover:bg-white/80 hover:text-[#0f1419] active:bg-white',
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
            ? '保存并复制所选元素截图'
            : '请先选择一个页面元素再截图'
      }
      aria-label="保存并复制所选元素截图"
      className={[
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors',
        screenshotDisabled
          ? 'cursor-not-allowed text-[#b8c4ca]'
          : 'cursor-pointer text-[#536471] hover:bg-[#eff3f4] hover:text-[#0f1419] active:bg-[#e2e8ec]',
      ].join(' ')}
    >
      <ScreenshotIcon />
    </button>
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div
        ref={contentRef}
        className="vpb-editor-scroll min-h-0 overflow-y-auto px-3 pt-2 pb-1.5"
      >
        <EditorContent editor={editor} />
      </div>

      <div
        ref={toolbarRef}
        className="mt-auto flex shrink-0 items-center justify-between gap-2 border-t border-[#eff3f4] bg-[#fafbfb]/90 px-2.5 py-1.5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div
            role="group"
            aria-label="选择模式"
            className="inline-flex shrink-0 items-center rounded-lg bg-[#eff3f4] p-[2px]"
          >
            {selectButton}
            {areaSelectButton}
          </div>
          {screenshotButton}
          {pagePath && (
            <div
              data-vpb-page-path-row=""
              className="flex min-w-0 flex-1 items-center gap-1.5"
            >
              <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-[#e2e8ec]" />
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
                className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-[3px] font-mono text-[11px] leading-none text-[#536471] transition-colors hover:bg-[#eff3f4] hover:text-[#0f1419] active:bg-[#e2e8ec]"
              >
                <PagePathIcon size={11} />
                <span className="min-w-0 truncate whitespace-nowrap">{pagePath}</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="复制提示词（Enter 复制并关闭）"
            aria-label="复制提示词"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[#0f1419] text-white shadow-xs transition-colors hover:bg-[#272c30] active:bg-[#3e4144]"
          >
            <CopyIcon />
          </button>
        </div>
      </div>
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
